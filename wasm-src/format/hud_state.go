package format

import (
	"encoding/binary"
	"sort"
)

// Additional HUDChannel property hashes used by HUD state-machine extractors.
const (
	PropIsReloading      uint32 = 0xD55F88F8 // WeaponViewModel: bool (true while reloading; distinct from IsAmmoCritical 0x653E26DD)
	PropIsDefuserStarted uint32 = 0x08F439FF // GameMode objective VM: bool (1 while bomb defuser is planted)
	PropDefuserTimerRat  uint32 = 0x1227E7A1 // MatchTimerViewModel: f32 0..1 (~DefuserTimerRatio)
	PropTimerState       uint32 = 0xD34F09BB // MatchTimerViewModel: u32 (0 running, 1 last 10s, 3 stopped)
	PropTickerIndex      uint32 = 0x41B24805 // HudTickerItemViewModel: u32 slot index (0 = newly pushed line)
	PropTickerLogType    uint32 = 0x37BF3E90 // HudTickerItemViewModel: u32 (1 = kill, 2 = system message)
	PropStartFadeOut     uint32 = 0x4C7ECCFE // HudTickerItemViewModel: bool (1 when pooled entry fades out)
	PropTickerMessage    uint32 = 0x790009E3 // HudTickerItemViewModel: u64 loc id or string param
)

// TickerEntry is one deduplicated HUD ticker message (kill or system line)
// recovered from the pooled HudTickerItemViewModel entities.
type TickerEntry struct {
	Tick       int
	Obj        uint64
	LogType    uint32 // 1=kill, 2=system
	KillerName string
	VictimName string
	IsHeadshot bool
	WeaponIcon uint64
	MessageID  uint64
}

// TickerMessages extracts deduplicated killfeed / system ticker messages from
// HUDChannel channel 1 using the pooled-entry rule: a new line occurs when a
// pooled entity is written at Index == 0 with content different from its last
// emitted line (or after StartFadeOut has fired for that entity).
func TickerMessages(ops []Op) []TickerEntry {
	type tickObj struct {
		tick int
		obj  uint64
	}
	type snap struct {
		hasIndex bool
		index    uint32
		hasType  bool
		logType  uint32
		fadeOut  bool
		killer   string
		victim   string
		hs       bool
		weapon   uint64
		msgID    uint64
	}
	byKey := map[tickObj]*snap{}
	var order []tickObj
	get := func(k tickObj) *snap {
		s := byKey[k]
		if s == nil {
			s = &snap{}
			byKey[k] = s
			order = append(order, k)
		}
		return s
	}
	for i := range ops {
		op := &ops[i]
		if op.Chan != 1 || op.Tick <= 0 || !op.IsSet() {
			continue
		}
		s := get(tickObj{op.Tick, op.Obj})
		switch op.Hash {
		case PropTickerIndex:
			if v, ok := op.U32(); ok {
				s.hasIndex, s.index = true, v
			}
		case PropTickerLogType:
			if v, ok := op.U32(); ok {
				s.hasType, s.logType = true, v
			}
		case PropStartFadeOut:
			if len(op.Val) == 1 && op.Val[0] != 0 {
				s.fadeOut = true
			}
		case PropKillerName:
			s.killer = string(op.Val)
		case PropVictimName:
			s.victim = string(op.Val)
		case PropIsHeadshot:
			s.hs = len(op.Val) > 0 && op.Val[0] != 0
		case 0x65DD6CF8: // WeaponIcon
			if v, ok := op.U64(); ok {
				s.weapon = v
			}
		case PropTickerMessage:
			if v, ok := op.U64(); ok {
				s.msgID = v
			}
		}
	}
	sort.Slice(order, func(i, j int) bool {
		if order[i].tick != order[j].tick {
			return order[i].tick < order[j].tick
		}
		return order[i].obj < order[j].obj
	})
	type sig struct {
		logType uint32
		killer  string
		victim  string
		msgID   uint64
	}
	lastSig := map[uint64]sig{}
	faded := map[uint64]bool{}
	var out []TickerEntry
	for _, k := range order {
		s := byKey[k]
		if s.fadeOut {
			faded[k.obj] = true
		}
		if !s.hasIndex || s.index != 0 || !s.hasType {
			continue
		}
		cur := sig{s.logType, s.killer, s.victim, s.msgID}
		if !faded[k.obj] {
			if prev, ok := lastSig[k.obj]; ok && prev == cur {
				continue
			}
		}
		faded[k.obj] = false
		lastSig[k.obj] = cur
		out = append(out, TickerEntry{
			Tick:       k.tick,
			Obj:        k.obj,
			LogType:    s.logType,
			KillerName: s.killer,
			VictimName: s.victim,
			IsHeadshot: s.hs,
			WeaponIcon: s.weapon,
			MessageID:  s.msgID,
		})
	}
	return out
}

// ReloadInterval is one rising-to-falling IsReloading (0xD55F88F8) interval on
// a WeaponViewModel object.
type ReloadInterval struct {
	WeaponObj uint64
	StartTick int
	EndTick   int // -1 if still reloading at end of stream
}

// ReloadEvents extracts reload intervals from IsReloading (0xD55F88F8) rising
// and falling edges (ignoring prelude tick -1).
func ReloadEvents(ops []Op) []ReloadInterval {
	prev := map[uint64]bool{}
	openIdx := map[uint64]int{}
	var out []ReloadInterval
	for i := range ops {
		op := &ops[i]
		if !op.IsSet() || op.Hash != PropIsReloading || len(op.Val) == 0 {
			continue
		}
		b := op.Val[0] != 0
		if op.Tick <= 0 {
			prev[op.Obj] = b
			continue
		}
		was := prev[op.Obj]
		if b && !was {
			openIdx[op.Obj] = len(out)
			out = append(out, ReloadInterval{WeaponObj: op.Obj, StartTick: op.Tick, EndTick: -1})
		} else if !b && was {
			if idx, ok := openIdx[op.Obj]; ok {
				out[idx].EndTick = op.Tick
				delete(openIdx, op.Obj)
			}
		}
		prev[op.Obj] = b
	}
	return out
}

// DefuserState summarizes the bomb defuser plant/end ticks and countdown ratios
// from HUDChannel (IsDefuserStarted 0x08F439FF + DefuserTimerRatio 0x1227E7A1).
type DefuserState struct {
	Planted        bool
	PlantTick      int
	EndTick        int // IsDefuserStarted back to 0 after the plant, -1 if never written (it misses some disables, see DisabledTick)
	LastRatioTick  int // last tick where DefuserTimerRatio was written after the plant, -1 if none
	RatioSamples   [][2]float64
	LastTimerState int // -1 if never seen
}

// DisabledTick returns the tick where the planted defuser was disabled, or -1.
// endPhaseTick is the tick of the WorldChannel phase 0x10 (round end).
//
// EndTick is used when it exists, but the game does not always write it (1 of 6
// disables missed on 47 Y11S3 rounds). In that case the countdown stops before
// the end phase when the defuser is disabled, and goes on after it otherwise.
// Probable: this rule was found on the 14 Y11S3 plants and agrees with the 6
// Y11S1 plants. No plant in these rounds reached the end of the countdown, so
// a ratio of 0.99 or more is never reported as a disable.
func (s DefuserState) DisabledTick(endPhaseTick int) int {
	if !s.Planted {
		return -1
	}
	if s.EndTick >= 0 {
		return s.EndTick
	}
	if endPhaseTick < 0 || s.LastRatioTick < 0 || s.LastRatioTick >= endPhaseTick {
		return -1
	}
	if n := len(s.RatioSamples); n > 0 && s.RatioSamples[n-1][1] >= 0.99 {
		return -1
	}
	return s.LastRatioTick
}

// DefuserTimeline derives the defuser plant/end ticks and countdown progress.
func DefuserTimeline(ops []Op) DefuserState {
	st := DefuserState{PlantTick: -1, EndTick: -1, LastRatioTick: -1, LastTimerState: -1}
	prevByObj := map[uint64]bool{}
	var plantObj uint64
	for i := range ops {
		op := &ops[i]
		if !op.IsSet() {
			continue
		}
		switch op.Hash {
		case PropIsDefuserStarted:
			if len(op.Val) == 0 {
				continue
			}
			b := op.Val[0] != 0
			was := prevByObj[op.Obj]
			prevByObj[op.Obj] = b
			if op.Tick > 0 && b && !was && !st.Planted {
				st.Planted = true
				st.PlantTick = op.Tick
				plantObj = op.Obj
			} else if st.Planted && op.Obj == plantObj && op.Tick > st.PlantTick && !b && st.EndTick < 0 {
				st.EndTick = op.Tick
			}
		case PropDefuserTimerRat:
			if op.Tick > 0 {
				if f, ok := op.F32(); ok {
					st.RatioSamples = append(st.RatioSamples, [2]float64{float64(op.Tick), float64(f)})
					if st.Planted {
						st.LastRatioTick = op.Tick
					}
				}
			}
		case PropTimerState:
			if len(op.Val) == 4 {
				st.LastTimerState = int(binary.LittleEndian.Uint32(op.Val))
			}
		}
	}
	return st
}
