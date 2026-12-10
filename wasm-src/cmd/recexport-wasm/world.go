package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"sort"
	"strconv"

	"github.com/SorrowXXX/r6-rec-reverse/format"
)

// World tables: objects in the world, shots, holes, effects, pings, ammunition,
// posture. All of it is probable in the registry.

type vec [3]float64

func toVec(p [3]float32) vec { return vec{float64(p[0]), float64(p[1]), float64(p[2])} }

func (v vec) cells() []string {
	return []string{num(roundTo(v[0], 100)), num(roundTo(v[1], 100)), num(roundTo(v[2], 100))}
}

// place is the position, empty for the point where unused objects wait.
func (v vec) place() []string {
	if v[2] < reserveZ {
		return []string{"", "", ""}
	}
	return v.cells()
}

func (v vec) dist(w vec) float64 {
	return math.Sqrt((v[0]-w[0])*(v[0]-w[0]) + (v[1]-w[1])*(v[1]-w[1]) + (v[2]-w[2])*(v[2]-w[2]))
}

// rotate applies a quaternion (x, y, z, w).
func rotate(q [4]float32, p [3]float32) vec {
	x, y, z, w := float64(q[0]), float64(q[1]), float64(q[2]), float64(q[3])
	a, b, c := float64(p[0]), float64(p[1]), float64(p[2])
	tx, ty, tz := 2*(y*c-z*b), 2*(z*a-x*c), 2*(x*b-y*a)
	return vec{a + w*tx + y*tz - z*ty, b + w*ty + z*tx - x*tz, c + w*tz + x*ty - y*tx}
}

// yawX is the direction of the local +X axis (the width of walls and barricades).
func yawX(q [4]float32) float64 {
	v := rotate(q, [3]float32{1, 0, 0})
	return roundTo(math.Atan2(v[1], v[0])*180/math.Pi, 10)
}

const (
	// Objects that are not in play wait at (0, 0, -100) or below. An attached
	// object has a position relative to what carries it, near (0, 0, 0).
	reserveZ = -50
	// The traces of a weapon come every few frames while it fires.
	sameShot = 0.1
	// The origin of a shot is at the eyes: 1.3 m from the player position
	// (median), less than 2.2 m in 99.9 % of 14 088 Y11S3 shots.
	shooterRadius = 2.5
	// The first second carries the original damage of the map.
	originalDamage = 1.0
)

// Object states.
const (
	inReserve = "reserve"
	isHeld    = "attached"
	inWorld   = "world"
	isBroken  = "broken"
)

// entity is an entity during the walk.
type entity struct {
	label   string // objects.csv, "" for the entities of the map
	uid     uint64
	class   uint32
	base    format.SpawnHeader
	free    bool // created without a parent: its positions are world positions
	held    bool
	broken  bool
	pos     vec
	hasPos  bool
	quat    [4]float32
	placed  string
	word    int
	lastRay float64
	row     []string // last state, position included
	key     string   // state and placed of the last row written
	bin     int
	pending bool
	owner   string
	panel   string // panels.csv, for the entities of the map
	mapCam  *mapCamera
	from    float64 // creation and removal times
	to      float64
}

func (e *entity) state() string {
	switch {
	case e.broken:
		return isBroken
	case e.held:
		return isHeld
	case !e.hasPos || e.pos[2] < reserveZ:
		return inReserve
	}
	return inWorld
}

// A camera of the map has no content id and the single component CompObservable
// (the one a player can look through): 417 of 417 Y11S1 and 188 of 188 Y11S3
// map entities that a living player watched. One of them per round is not a
// camera of the map but the free camera of the spectator: it moves in rounds
// recorded by a spectator (Y11S3, up to 57 m from its start), nobody watches it,
// and only it lacks the model id below in its updates (79 of 79 Y11S1 rounds,
// 47 of 47 Y11S3 rounds). Same count and same positions in every round of a map.
const cameraModelID uint64 = 0x5E717ABA7C

type mapCamera struct {
	label  string // CAM1…, set after the walk
	real   bool   // an update carries cameraModelID
	states [][2]any
}

func isMapCamera(h format.SpawnHeader) bool {
	return h.ArchetypeUID == 0 && len(h.Components) == 1 && h.Components[0] == format.CompObservable
}

// cameraState reads the state byte of a map camera update: 0xC0 and 0x00 are a
// camera in working order (0x00 while someone looks through it), 0x40 a destroyed
// camera. 0x40 comes less than 1.5 s after a shot or an impact less than 1 m from
// the camera 329 times out of 336 (Y11S1) and 211 of 238 (Y11S3), never in the
// preparation phase. Other values (2 updates in 126 rounds) are not read.
func cameraState(pay []byte) (string, bool) {
	if len(pay) < 8 || pay[4]&0x80 == 0 || pay[5] != 0x08 || pay[6] != 0 {
		return "", false
	}
	switch pay[7] {
	case 0xC0, 0x00:
		return inWorld, true
	case 0x40:
		return isBroken, true
	}
	return "", false
}

// isPanelRemoved reports the update that removes a whole barricade: a single 0xFE group.
func isPanelRemoved(p []byte) bool {
	fe := []byte{1, 0, 0, 0, 0xFE}
	if len(p) == 10 && (p[4] == 0x20 || p[4] == 0x40) {
		return bytes.Equal(p[5:], fe)
	}
	return len(p) == 13 && (p[4] == 0xA0 || p[4] == 0xC0) && p[5] == 8 && bytes.Equal(p[8:], fe)
}

func (b *builder) world(hz float64) {
	byPawn := map[uint64]*player{}
	for _, p := range b.players {
		if p.pawn != 0 {
			byPawn[p.pawn] = p
		}
	}
	deadAt := map[string]float64{}
	for _, e := range b.events {
		if e.kind == "death" {
			deadAt[e.player] = e.t
		}
	}
	add := func(name string, row ...string) { b.table(name, row) }
	// The updates of an object hold the account of the player who placed, threw or
	// drives it. Its place depends on the components. Without the defuser, it changed
	// for 7 objects in 126 rounds: 4 drones captured by Mozzie, with a Pest less than
	// 1 m away, and 3 Banshees taken by Brava.
	var firstByte [256]bool
	for _, p := range b.players {
		if p.account != 0 {
			firstByte[byte(p.account)] = true
		}
	}
	findOwner := func(pay []byte) string {
		for k := 5; k+8 <= len(pay); k++ {
			if firstByte[pay[k]] {
				if v := binary.LittleEndian.Uint64(pay[k:]); v != 0 && b.labelOf(v) != "" {
					return b.labelOf(v)
				}
			}
		}
		return ""
	}
	// panelOf labels a fixed part of the map and writes it once.
	panels := 0
	panelOf := func(e *entity) string {
		if e.panel == "" {
			panels++
			// Not "M1": a team can have a name such as M1.
			e.panel = fmt.Sprintf("MAP%d", panels)
			n := rotate(e.base.Quat, [3]float32{0, 1, 0})
			add("panels.csv", append(append([]string{e.panel}, toVec(e.base.Pos).cells()...), num(roundTo(n[0], 1000)), num(roundTo(n[1], 1000)), num(roundTo(n[2], 1000)))...)
		}
		return e.panel
	}
	live := map[uint64]*entity{}
	history := map[uint64][]*entity{} // a reference can be used again
	var all []*entity
	playerPos := map[string]vec{}
	posture := map[string]string{}
	actions := map[string]string{}
	created := 0

	flush := func(e *entity) {
		if e.pending {
			add("object_states.csv", e.row...)
			e.pending = false
		}
	}
	// track writes a row at each change of state, and at most hz rows per second
	// for a move.
	track := func(e *entity, t float64) {
		if e.label == "" || !e.free {
			return
		}
		st := e.state()
		key := st + e.placed
		if e.key == "" && st != inWorld {
			return // never in the world yet
		}
		xyz, yaw := []string{"", "", ""}, ""
		if st == inWorld || st == isBroken && e.hasPos {
			xyz, yaw = e.pos.cells(), num(yawX(e.quat))
		}
		row := append([]string{num(t), e.label, st, e.placed}, append(xyz, yaw)...)
		bin := int(t * hz)
		if e.pending && (key != e.key || hz == 0 || bin != e.bin) {
			flush(e)
		}
		if key != e.key {
			e.key = key
			add("object_states.csv", row...)
			e.row, e.bin = row, bin
			return
		}
		if e.row != nil && fmt.Sprint(row[2:]) == fmt.Sprint(e.row[2:]) {
			return
		}
		e.row, e.bin, e.pending = row, bin, true
	}

	format.WalkEntities(b.r.Data, b.f, func(r format.EntityRecord) {
		t, ok := b.seconds(r.Tick)
		if !ok {
			return
		}
		e := live[r.Ref]
		switch r.Kind {
		case 0x61, 0x62:
			h, ok := format.DecodeSpawnHeader(r.Payload, 0)
			if !ok {
				return
			}
			e = &entity{uid: h.ArchetypeUID, base: h, free: r.Payload[44] == 0, word: -1, lastRay: -1, from: t, to: math.Inf(1)}
			if n := len(h.Components); n > 0 {
				e.class = h.Components[n-1]
			}
			if h.HasQuat {
				e.quat = h.Quat
			}
			e.pos, e.hasPos = toVec(h.Pos), h.HasPos && h.Pos != [3]float32{}
			live[r.Ref] = e
			history[r.Ref] = append(history[r.Ref], e)
			all = append(all, e)
			if isMapCamera(h) {
				e.mapCam = &mapCamera{states: [][2]any{{t, inWorld}}}
			}
			if p := byPawn[r.Ref]; p != nil {
				playerPos[p.label] = e.pos
				return
			}
			if contentID(e.uid) != "" {
				// Same order as objects().
				created++
				e.label = fmt.Sprintf("O%d", created)
			}
			track(e, t)
			return
		case 0x63:
			if e != nil {
				flush(e)
				e.to = t
				delete(live, r.Ref)
			}
			return
		}
		if r.Kind != 0x60 || len(r.Payload) < 6 || e == nil {
			return
		}
		if c := e.mapCam; c != nil {
			if !c.real {
				var id [8]byte
				binary.LittleEndian.PutUint64(id[:], cameraModelID)
				c.real = bytes.Contains(r.Payload, id[:])
			}
			if st, ok := cameraState(r.Payload); ok && st != c.states[len(c.states)-1][1] {
				c.states = append(c.states, [2]any{t, st})
			}
		}
		x, okX := format.DecodeEntityTransform(r.Payload)
		if p := byPawn[r.Ref]; p != nil {
			if okX && x.HasPos {
				playerPos[p.label] = toVec(x.Pos)
			}
			if a, ok := format.FindActorPosture(r.Payload); ok {
				row := []string{p.label, stanceName(a.Stance), strconv.Itoa(a.Lean), strconv.FormatBool(a.ADSBlend > 0.5), a.GaitName(), a.LocoName()}
				if k := fmt.Sprint(row); posture[p.label] != k {
					posture[p.label] = k
					add("posture.csv", append([]string{num(t)}, row...)...)
				}
			}
			if blob, _, ok := format.DetectAnimBlob(r.Payload); ok {
				if a, ok := format.DecodePlayerActions(blob); ok {
					row := actionRow(p.label, a)
					if k := fmt.Sprint(row); actions[p.label] != k {
						actions[p.label] = k
						add("actions.csv", append([]string{num(t)}, row...)...)
					}
				}
			}
			return
		}
		if okX {
			if x.Attach {
				e.held = true
			} else if x.Detach {
				e.held = false
			}
			if x.HasQuat {
				e.quat = x.Quat
			}
			if x.HasPos && !e.held && x.Pos != [3]float32{} {
				e.pos, e.hasPos = toVec(x.Pos), true
			}
			if x.HasFlag {
				e.placed = strconv.FormatBool(x.Flag == 1)
			}
			if e.uid == 0 && x.HasWord && int(x.Word) != e.word {
				e.word = int(x.Word)
				add("map_states.csv", append(append([]string{num(t)}, toVec(e.base.Pos).cells()...), num(yawX(e.base.Quat)), strconv.Itoa(e.word), panelOf(e))...)
			}
		}
		_, barricade := format.BarricadeArchetypeWidths[e.uid]
		if barricade && t > originalDamage && isPanelRemoved(r.Payload) {
			e.broken = true
		}
		if e.label != "" && e.uid != format.DefuserArchetype {
			if l := findOwner(r.Payload); l != "" && l != e.owner {
				e.owner = l
				add("owners.csv", num(t), e.label, l)
			}
		}
		if e.class == format.ClassWeapon {
			for _, ray := range format.DecodeBulletRays(r.Payload) {
				if e.lastRay >= 0 && t-e.lastRay < sameShot {
					break
				}
				o := toVec(ray.Origin)
				if o[2] < reserveZ {
					continue // a weapon that is not in play
				}
				e.lastRay = t
				end := o
				for i := range end {
					end[i] += float64(ray.DistM) * float64(ray.Dir[i])
				}
				who, best := "", shooterRadius
				for l, p := range playerPos {
					if d, dead := deadAt[l]; dead && t > d+0.3 {
						continue
					}
					if d := o.dist(p); d < best {
						who, best = l, d
					}
				}
				add("shots.csv", append(append([]string{num(t), who, e.label}, o.cells()...), end.cells()...)...)
			}
		}
		if t > originalDamage {
			on := ""
			switch {
			case e.uid == 0:
				on = "map"
			case barricade:
				on = "barricade"
			case format.ReinforcementArchetypes[e.uid]:
				on = "reinforcement"
			}
			if on != "" {
				// The positions are local to the entity (H-402).
				q, at := e.quat, e.pos
				if e.uid == 0 {
					q, at = e.base.Quat, toVec(e.base.Pos)
				}
				hs, _ := format.DecodeRealBlastHoles(r.Payload)
				panel := ""
				if e.uid == 0 && len(hs) > 0 {
					panel = panelOf(e)
				}
				for _, h := range hs {
					p, d := rotate(q, h.Pos), rotate(q, h.Dir)
					for i := range p {
						p[i] += at[i]
					}
					add("holes.csv", append(append(append([]string{num(t)}, p.cells()...), d.cells()...), on, e.label, contentID(h.SrcUID), panel)...)
				}
			}
		}
		track(e, t)
	})
	for _, e := range all {
		flush(e)
		if e.owner != "" {
			i, _ := strconv.Atoi(e.label[1:])
			b.objectRows[i-1].owner = e.owner
		}
	}
	cams := 0
	for _, e := range all {
		c := e.mapCam
		if c == nil || !c.real {
			continue
		}
		cams++
		c.label = fmt.Sprintf("CAM%d", cams)
		b.objectRows = append(b.objectRows, objectRow{t: c.states[0][0].(float64), label: c.label, kind: "map_camera"})
		where := append(toVec(e.base.Pos).cells(), num(yawX(e.base.Quat)))
		for _, s := range c.states {
			add("object_states.csv", append([]string{num(s[0].(float64)), c.label, s[1].(string), "true"}, where...)...)
		}
	}
	b.watching(history, byPawn, deadAt)
}

func stanceName(s int) string {
	names := []string{"standing", "crouching", "prone", "rappel", "dbno"}
	if s < 0 || s >= len(names) {
		return ""
	}
	return names[s]
}

// watching adds the camera or drone a living player looks at (H-326).
func (b *builder) watching(history map[uint64][]*entity, byPawn map[uint64]*player, deadAt map[string]float64) {
	last := map[string]string{}
	for _, c := range b.ctrl {
		l := b.labelOf(c.AccountID)
		if !c.HasObserved() || c.Tick < 0 || l == "" {
			continue
		}
		t, ok := b.seconds(c.Tick)
		if !ok {
			continue
		}
		row := []string{"", "", "", ""}
		if d, dead := deadAt[l]; byPawn[c.Observed] == nil && !(dead && t > d) {
			for _, e := range history[c.Observed] {
				if t < e.from-0.5 || t > e.to+0.5 {
					continue
				}
				row = []string{e.label, "", "", ""}
				if e.mapCam != nil && e.mapCam.label != "" {
					row[0] = e.mapCam.label
				}
				if e.label == "" {
					copy(row[1:], toVec(e.base.Pos).cells())
				}
			}
		}
		if k := fmt.Sprint(row); k != last[l] && (last[l] != "" || row[0]+row[1] != "") {
			last[l] = k
			b.table("watching.csv", append([]string{num(t), l}, row...))
		}
	}
}

// effectKinds names the effects whose asset matches a known event on Y11S1
// rounds. It is a deduction, not a name read in the file.
var effectKinds = map[uint64]string{
	0x2D0283DA:   "frag",
	0x9163F39F:   "stun",
	0x94C0C2C86:  "impact",
	0x64A0CF417:  "smoke",
	0x3409CC27C9: "fire",
	0x453DE44DE3: "gas",
	0x585C924FEE: "swarm",
	0x4449DADF5D: "laser",
}

func (b *builder) effects() {
	fx, unreadable := format.Effects(b.r.Data, b.f)
	if unreadable > 0 {
		b.warn("%d parts of the effect list are not readable: effects can be missing", unreadable)
	}
	for i, e := range fx {
		t, ok := b.seconds(e.Tick)
		if !ok {
			continue
		}
		end, xyz := "", []string{"", "", ""}
		if e.EndTick >= 0 {
			if s, ok := b.seconds(e.EndTick); ok {
				end = num(s)
			}
		}
		if e.HasPos {
			xyz = toVec(e.Pos).place()
		}
		label := fmt.Sprintf("E%d", i+1)
		b.table("effects.csv", append([]string{num(t), end, label, contentID(e.AssetID), effectKinds[e.AssetID]}, xyz...))
		for _, p := range e.Points {
			if t, ok := b.seconds(p.Tick); ok {
				b.table("effect_points.csv", append([]string{num(t), label}, toVec(p.Pos).cells()...))
			}
		}
	}
}

func (b *builder) pingsAndImpacts() {
	byPawn := map[uint64]string{}
	for _, p := range b.players {
		if p.pawn != 0 {
			byPawn[p.pawn] = p.label
		}
	}
	bad := 0
	if s := b.f.Section(format.MarkerChannel); s != nil {
		type key struct {
			owner uint64
			pos   [3]float32
		}
		seen := map[key]bool{}
		for _, en := range s.Entries {
			if en.Len == 0 {
				continue
			}
			m, err := format.DecodeMarkerChannel(b.r.Data[en.Off : en.Off+en.Len])
			t, ok := b.seconds(en.Tick)
			if err != nil || !ok {
				bad++
				continue
			}
			for _, p := range m.Pings { // the list is sent again at each change
				if k := (key{p.OwnerID, p.Pos}); !p.Cleared && !seen[k] {
					seen[k] = true
					b.table("pings.csv", append([]string{num(t), b.labelOf(p.OwnerID), p.KindName()}, toVec(p.Pos).cells()...))
				}
			}
		}
	}
	if s := b.f.Section(format.DecalChannel); s != nil {
		for _, en := range s.Entries {
			if en.Len == 0 {
				continue
			}
			d, err := format.DecodeDecalChannel(b.r.Data[en.Off : en.Off+en.Len])
			t, ok := b.seconds(en.Tick)
			if err != nil || !ok {
				bad++
				continue
			}
			if t <= originalDamage {
				continue
			}
			for _, x := range d.Decals {
				b.table("impacts.csv", append(append([]string{num(t)}, toVec(x.Pos).cells()...), byPawn[x.SurfaceUID]))
			}
		}
	}
	if bad > 0 {
		b.warn("%d parts of the ping and impact lists are not readable", bad)
	}
}

func (b *builder) inventory() {
	account := map[uint64]uint64{}
	var order []uint64
	for i := range b.ops {
		if op := &b.ops[i]; op.IsSet() && op.Hash == format.PropAccountID && account[op.Obj] == 0 {
			account[op.Obj], _ = op.U64()
			order = append(order, op.Obj)
		}
	}
	count := func(v int) string {
		if v < 0 {
			return ""
		}
		return strconv.Itoa(v)
	}
	inv := format.Inventories(b.ops)
	slots := map[int]string{2: "primary_weapon", 3: "secondary_weapon", 4: "gadget_launcher"}
	found := 0
	for _, vm := range order {
		l := b.labelOf(account[vm])
		v, ok := inv[vm]
		if !ok || l == "" {
			continue
		}
		found++
		for _, s := range v.Stocks {
			if t, ok := b.seconds(s.Tick); ok {
				b.table("inventory.csv", []string{num(t), l, s.Slot, count(s.Count), count(s.Reserve), count(s.Max)})
			}
		}
		for _, r := range v.Reloads {
			t0, ok0 := b.seconds(r.StartTick)
			t1, ok1 := b.seconds(r.EndTick)
			if ok0 && ok1 {
				b.table("reloads.csv", []string{num(t0), num(t1), l, r.Slot})
			}
		}
		for _, e := range v.Equipped {
			if t, ok := b.seconds(e.Tick); ok {
				b.table("equipped.csv", []string{num(t), l, slots[e.Slot], strconv.Itoa(e.Slot)})
			}
		}
	}
	if found == 0 {
		b.warn("no ammunition found")
	}
}

// worldHeaders lists the tables of this file. Each one is written even if empty.
var worldHeaders = map[string][]string{
	"object_states.csv": {"t", "object", "state", "placed", "x", "y", "z", "yaw"},
	"shots.csv":         {"t", "player", "weapon_object", "x", "y", "z", "end_x", "end_y", "end_z"},
	"holes.csv":         {"t", "x", "y", "z", "dir_x", "dir_y", "dir_z", "on", "object", "source_id", "panel", "hit", "source"},
	"hits.csv":          {"hit", "t", "x", "y", "z", "dir_x", "dir_y", "dir_z", "surface", "through", "cause", "holes", "width", "on", "object", "source"},
	"owners.csv":        {"t", "object", "player"},
	"panels.csv":        {"panel", "x", "y", "z", "normal_x", "normal_y", "normal_z"},
	"map_states.csv":    {"t", "x", "y", "z", "yaw", "state", "panel"},
	"posture.csv":       {"t", "player", "stance", "lean", "ads", "gait", "movement"},
	"actions.csv":       {"t", "player", "action", "phase", "item_id", "item"},
	"watching.csv":      {"t", "player", "object", "x", "y", "z"},
	"effects.csv":       {"t", "t_end", "effect", "effect_id", "kind", "x", "y", "z", "object", "player"},
	"effect_points.csv": {"t", "effect", "x", "y", "z"},
	"pings.csv":         {"t", "player", "kind", "x", "y", "z"},
	"impacts.csv":       {"t", "x", "y", "z", "player_hit"},
	"inventory.csv":     {"t", "player", "slot", "count", "reserve", "max"},
	"reloads.csv":       {"t", "t_end", "player", "slot"},
	"equipped.csv":      {"t", "player", "slot", "slot_code"},
}

// table adds a row to a table of worldHeaders.
func (b *builder) table(name string, row []string) {
	if b.worldRows == nil {
		b.worldRows = map[string][][]string{}
	}
	b.worldRows[name] = append(b.worldRows[name], row)
}

func (b *builder) worldConfidence() {
	for name := range worldHeaders {
		rows := b.worldRows[name]
		if worldHeaders[name][0] == "t" {
			sort.SliceStable(rows, func(i, j int) bool {
				x, _ := strconv.ParseFloat(rows[i][0], 64)
				y, _ := strconv.ParseFloat(rows[j][0], 64)
				return x < y
			})
		}
		if len(b.worldRows[name]) > 0 {
			b.info.Confidence[name[:len(name)-len(".csv")]] = probable
		}
	}
}

// actionRow is one actions.csv row without the time: what the player is doing
// with an item (H-420, H-422, H-447), named through format.ItemNames (H-448).
func actionRow(player string, a format.PlayerActions) []string {
	action := map[uint32]string{0: "none", 1: "throw", 7: "drone", 8: "deploy", 11: "ability"}[a.ItemCategory]
	if action == "" {
		action = strconv.Itoa(int(a.ItemCategory))
	}
	phase := map[uint32]string{0: "", 1: "take_out", 2: "hold", 3: "release", 12: "placing", 13: "put_away"}[a.ItemPhase]
	if phase == "" && a.ItemPhase != 0 {
		phase = strconv.Itoa(int(a.ItemPhase))
	}
	id := ""
	if a.ItemID != 0 {
		id = strconv.Itoa(int(a.ItemID))
	}
	return []string{player, action, phase, id, format.ItemNames[a.ItemID].Name}
}
