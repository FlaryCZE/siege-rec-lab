//go:build js && wasm

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"syscall/js"

	"github.com/SorrowXXX/r6-rec-reverse/format"
	"github.com/SorrowXXX/r6-rec-reverse/rec"
)

// Minimal stubs for unused writeRound references in export.go so we don't need
// to ship xlsx.go inside the WASM binary.
const xlsxMaxRows = 1 << 20

type sheet struct {
	name string
	rows [][]string
}

func writeXLSX(path string, sheets []sheet) error { return nil }

var matchLabelers = map[string]*labeler{}

func getLabeler(matchKey string) *labeler {
	if matchKey == "" {
		return newLabeler()
	}
	lb, ok := matchLabelers[matchKey]
	if !ok {
		lb = newLabeler()
		matchLabelers[matchKey] = lb
	}
	return lb
}

type decodeResult struct {
	OK        bool                  `json:"ok"`
	Error     string                `json:"error,omitempty"`
	MatchID   string                `json:"matchId,omitempty"`
	RoundInfo *roundInfo            `json:"roundInfo,omitempty"`
	Identity  *identity             `json:"identity,omitempty"`
	Tables    map[string][][]string `json:"tables,omitempty"`
}

type peekResult struct {
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
	MatchID string `json:"matchId,omitempty"`
	Round   int    `json:"round,omitempty"`
	Map     string `json:"map,omitempty"`
	Season  string `json:"season,omitempty"`
}

func jsToBytes(v js.Value) []byte {
	n := v.Get("byteLength").Int()
	buf := make([]byte, n)
	js.CopyBytesToGo(buf, v)
	return buf
}

func marshalJSON(v any) string {
	var sb strings.Builder
	enc := json.NewEncoder(&sb)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
	}
	return sb.String()
}

func roundToTables(r *round) map[string][][]string {
	tables := map[string][][]string{}

	evRows := [][]string{{"t", "type", "player", "target", "weapon", "weapon_id", "headshot", "confidence"}}
	for _, e := range r.events {
		evRows = append(evRows, []string{num(e.t), e.kind, e.player, e.target, e.weapon, e.weaponID, e.headshot, e.confidence})
	}
	tables["events"] = evRows

	plRows := [][]string{{
		"player", "team", "side", "operator", "portrait_id",
		"primary_weapon_id", "secondary_weapon_id", "primary_gadget_id", "secondary_gadget_id",
		"primary_weapon", "secondary_weapon", "primary_gadget", "secondary_gadget",
	}}
	for _, p := range r.players {
		row := []string{p.label, p.team, p.side, p.operator, p.portrait}
		row = append(row, p.loadout[:]...)
		row = append(row, p.loadoutNames[:]...)
		plRows = append(plRows, row)
	}
	tables["players"] = plRows

	posRows := [][]string{{"t", "player", "x", "y", "z", "yaw", "pitch"}}
	for _, p := range r.positions {
		yaw, pitch := "", ""
		if p.hasAim {
			yaw, pitch = num(p.yaw), num(p.pitch)
		}
		posRows = append(posRows, []string{num(p.t), p.label, num(p.x), num(p.y), num(p.z), yaw, pitch})
	}
	tables["positions"] = posRows

	for name, rows := range r.extraTables() {
		key := strings.TrimSuffix(name, ".csv")
		tables[key] = rows
	}
	return tables
}

func decodeRecBytes(raw []byte, matchKey string, hz float64, withIdentity bool) (res decodeResult) {
	defer func() {
		if p := recover(); p != nil {
			res = decodeResult{OK: false, Error: fmt.Sprintf("unreadable data (%v)", p)}
		}
	}()
	rep, err := rec.Decode(bytes.NewReader(raw))
	if err != nil {
		return decodeResult{OK: false, Error: err.Error()}
	}
	lb := getLabeler(matchKey)
	rnd, err := buildRound(rep, lb, hz, withIdentity)
	if err != nil {
		return decodeResult{OK: false, Error: err.Error()}
	}
	return decodeResult{
		OK:        true,
		MatchID:   rep.Header.Get("id"),
		RoundInfo: &rnd.info,
		Identity:  rnd.personal,
		Tables:    roundToTables(rnd),
	}
}

func peekRecBytes(raw []byte) (res peekResult) {
	defer func() {
		if p := recover(); p != nil {
			res = peekResult{OK: false, Error: fmt.Sprintf("unreadable header (%v)", p)}
		}
	}()
	rep, err := rec.Decode(bytes.NewReader(raw))
	if err != nil {
		return peekResult{OK: false, Error: err.Error()}
	}
	rn := 0
	if n, err := strconv.Atoi(rep.Header.Get("roundnumber")); err == nil && n >= 0 {
		rn = n + 1
	}
	mapName := ""
	if wid, err := strconv.ParseUint(rep.Header.Get("worldid"), 10, 64); err == nil {
		mapName = format.Worlds[wid]
	}
	return peekResult{
		OK:      true,
		MatchID: rep.Header.Get("id"),
		Round:   rn,
		Map:     mapName,
		Season:  seasonRe.FindString(rep.Header.GameVersion()),
	}
}

func main() {
	g := js.Global()

	g.Set("recExportVersion", js.FuncOf(func(this js.Value, args []js.Value) any {
		return "recexport-wasm-v0.1.2"
	}))

	g.Set("recExportResetMatch", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) == 0 || args[0].String() == "*" {
			matchLabelers = map[string]*labeler{}
			return true
		}
		delete(matchLabelers, args[0].String())
		return true
	}))

	g.Set("recExportPeek", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) < 1 {
			return `{"ok":false,"error":"missing Uint8Array argument"}`
		}
		return marshalJSON(peekRecBytes(jsToBytes(args[0])))
	}))

	g.Set("recExportDecode", js.FuncOf(func(this js.Value, args []js.Value) any {
		if len(args) < 1 {
			return `{"ok":false,"error":"missing Uint8Array argument"}`
		}
		raw := jsToBytes(args[0])
		matchKey := ""
		if len(args) >= 2 && args[1].Type() == js.TypeString {
			matchKey = args[1].String()
		}
		hz := 10.0
		if len(args) >= 3 && args[2].Type() == js.TypeNumber {
			hz = args[2].Float()
		}
		withIdentity := false
		if len(args) >= 4 && args[3].Type() == js.TypeBoolean {
			withIdentity = args[3].Bool()
		}
		return marshalJSON(decodeRecBytes(raw, matchKey, hz, withIdentity))
	}))

	// Notify JS bridge if it registered a ready hook
	if cb := g.Get("__onRecExportWasmReady"); cb.Type() == js.TypeFunction {
		cb.Invoke()
	}

	// Keep WASM runtime alive
	select {}
}
