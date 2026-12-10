package format

// TimelineChannel event kinds (H-334, H-414, validated on 49 Y11S4 rounds:
// 329/329 entries exact; 344/344 kills match PlayerLifeState -> 4, 89/89 DBNOs
// match PlayerLifeState -> 3, 49/49 phases match WorldChannel action start).
const (
	TimelineKill      byte = 0x01 // 62 bytes: kill with weapon, killer/victim accounts, headshot flag
	TimelineTeamKill  byte = 0x02 // 62 bytes: same layout as a kill (H-414, probable)
	TimelineSuicide   byte = 0x03 // 41 bytes: weapon, source, victim, no headshot byte (H-414, probable, never seen by the maintainer)
	TimelineDBNO      byte = 0x05 // 53 bytes: DBNO with attacker/victim accounts
	TimelineRevive    byte = 0x07 // 53 bytes: revive with reviver/victim accounts (H-414 and H-433, probable: 16 cases in Y11S3)
	TimelinePhase     byte = 0x09 // 9 bytes: phase marker (e.g. action phase start)
	TimelineObjective byte = 0x0A // 26 bytes: round / objective event with actor account
)

// TimelineEvent is one typed event from the cumulative TimelineChannel stream.
type TimelineEvent struct {
	Kind           byte
	Tick           uint32
	WeaponID       uint64 // TimelineKill
	ActorPawn      uint64 // TimelineKill / TimelineDBNO
	ActorAccount   uint64 // killer (Kill), attacker (DBNO), or actor (Objective)
	ActorOperator  uint64
	ActorTeam      uint32
	VictimAccount  uint64 // TimelineKill / TimelineDBNO
	VictimOperator uint64
	VictimTeam     uint32
	IsHeadshot     bool   // TimelineKill
	PhaseCode      uint32 // TimelinePhase
	Flag           byte   // TimelineObjective
}

const maxTimelineTick = 2_000_000 // ~2.3 hours at 240 Hz; rejects Y11S1 41-byte kill collisions

// parseTimelineTyped reads one Y11S3-Y11S4 typed TimelineChannel payload:
// [u32 n] + n typed events (exact or rejected).
func parseTimelineTyped(b []byte, p, e int) ([]TimelineEvent, bool) {
	c := &cursor{b: b, p: p, e: e}
	n := int(c.u32())
	if c.bad || n < 0 || n > (e-c.p)/9 {
		return nil, false
	}
	out := make([]TimelineEvent, 0, n)
	for i := 0; i < n && !c.bad; i++ {
		kind := byte(c.u8())
		ev := TimelineEvent{Kind: kind, Tick: c.u32()}
		if ev.Tick > maxTimelineTick {
			c.bad = true
			break
		}
		switch kind {
		case TimelineKill, TimelineTeamKill:
			ev.WeaponID = c.u64()
			ev.ActorPawn = c.u64()
			ev.ActorAccount = c.u64()
			ev.ActorOperator = c.u64()
			ev.ActorTeam = c.u32()
			ev.VictimAccount = c.u64()
			ev.VictimOperator = c.u64()
			ev.VictimTeam = c.u32()
			hs := c.u8()
			if ev.ActorTeam > 16 || ev.VictimTeam > 16 || hs > 1 {
				c.bad = true
			}
			ev.IsHeadshot = hs != 0
		case TimelineSuicide:
			ev.WeaponID = c.u64()
			ev.ActorPawn = c.u64()
			ev.VictimAccount = c.u64()
			ev.VictimOperator = c.u64()
			ev.VictimTeam = c.u32()
			if ev.VictimTeam > 16 {
				c.bad = true
			}
		case TimelineDBNO, TimelineRevive:
			ev.ActorPawn = c.u64()
			ev.ActorAccount = c.u64()
			ev.ActorOperator = c.u64()
			ev.ActorTeam = c.u32()
			ev.VictimAccount = c.u64()
			ev.VictimOperator = c.u64()
			ev.VictimTeam = c.u32()
			if ev.ActorTeam > 16 || ev.VictimTeam > 16 {
				c.bad = true
			}
		case TimelinePhase:
			ev.PhaseCode = c.u32()
			if ev.PhaseCode > 64 {
				c.bad = true
			}
		case TimelineObjective:
			ev.ActorAccount = c.u64()
			ev.ActorOperator = c.u64()
			ev.ActorTeam = c.u32()
			ev.Flag = byte(c.u8())
			if ev.ActorTeam > 16 || ev.Flag > 16 {
				c.bad = true
			}
		default:
			c.bad = true
		}
		if !c.bad {
			out = append(out, ev)
		}
	}
	if c.bad || c.p != e {
		return nil, false
	}
	return out, true
}

// TimelineEvents returns the typed events from the last non-empty
// TimelineChannel entry (the channel re-sends the full cumulative list on each
// update). Validates file-wide that every non-empty TimelineChannel entry uses
// the Y11S3+ typed layout so older Y11S1 (57/41 B) or Y11S2 (5-list) files are
// never mis-decoded as typed events.
func TimelineEvents(b []byte, f *File) []TimelineEvent {
	sc := f.Section(TimelineChannel)
	if sc == nil {
		return nil
	}
	var last []TimelineEvent
	for _, en := range sc.Entries {
		if en.Len == 0 {
			continue
		}
		evs, ok := parseTimelineTyped(b, en.Off, en.Off+en.Len)
		if !ok {
			return nil
		}
		last = evs
	}
	return last
}
