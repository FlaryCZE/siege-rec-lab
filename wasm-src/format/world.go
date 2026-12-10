package format

// Round phase bitmask values carried by WorldChannel (H-335, validated on 79
// Y11S1 rounds + 11 Y11S4 rounds: PhaseAction matches HUD Clock.ActionStart at
// exact 0-tick offset). Phase 0 also occurs rarely (2 cases in Y11S1).
const (
	PhasePrep   uint16 = 0x0004 // preparation phase (45 000 ms)
	PhaseAction uint16 = 0x0008 // action phase (180 000 ms)
	PhaseEnd    uint16 = 0x0010 // round end / outro (3 000 ms; 12 000 ms also observed)
)

// WorldEvent is one WorldChannel (0x1C78F6E3) entry (H-335):
//
//	[u8 mask]
//	+ [u32 duration_ms]  if mask&0x01
//	+ [u8 round_index]   if mask&0x02 (0-based round index, prelude: 79/79 Y11S1, 11/11 Y11S4)
//	+ [u16 phase]        if mask&0x04 (PhasePrep / PhaseAction / PhaseEnd)
type WorldEvent struct {
	Tick          int // -1 for a prelude block
	Mask          byte
	DurationMs    uint32
	HasDuration   bool
	RoundIndex    byte
	HasRoundIndex bool
	Phase         uint16
	HasPhase      bool
}

func parseWorld(b []byte, p, e, tick int) (WorldEvent, bool) {
	c := &cursor{b: b, p: p, e: e}
	m := byte(c.u8())
	if c.bad || m&^0x07 != 0 || m == 0 {
		return WorldEvent{}, false
	}
	ev := WorldEvent{Tick: tick, Mask: m}
	if m&0x01 != 0 {
		ev.DurationMs = c.u32()
		ev.HasDuration = true
	}
	if m&0x02 != 0 {
		ev.RoundIndex = byte(c.u8())
		ev.HasRoundIndex = true
	}
	if m&0x04 != 0 {
		if !c.need(2) {
			return WorldEvent{}, false
		}
		ev.Phase = uint16(b[c.p]) | uint16(b[c.p+1])<<8
		c.p += 2
		ev.HasPhase = true
	}
	if c.bad || c.p != e {
		return WorldEvent{}, false
	}
	return ev, true
}

// WorldEvents returns every WorldChannel section entry that reads exactly.
func WorldEvents(b []byte, f *File) []WorldEvent {
	sc := f.Section(WorldChannel)
	if sc == nil {
		return nil
	}
	var out []WorldEvent
	for _, en := range sc.Entries {
		if en.Len == 0 {
			continue
		}
		if ev, ok := parseWorld(b, en.Off, en.Off+en.Len, en.Tick); ok {
			out = append(out, ev)
		}
	}
	return out
}
