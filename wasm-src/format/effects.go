package format

import "encoding/binary"

// Effect is one visual effect instance of FXChannel.
type Effect struct {
	AssetID    uint64
	InstanceID uint32
	Tick       int
	EndTick    int // -1 if the end was never seen
	HasPos     bool
	Pos        [3]float32
	Points     []EffectPoint // cloud (gas, fire, swarm): each point once, with its first tick
}

// EffectPoint is one point of a cloud.
type EffectPoint struct {
	Tick int
	Pos  [3]float32
}

// Effects reads the life of every effect. The lists of an entry come in the order
// 0, 2, 3, 4, 5, 1, 6, 7. unreadable counts the entries that do not fit.
func Effects(b []byte, f *File) (out []*Effect, unreadable int) {
	s := f.Section(FXChannel)
	if s == nil {
		return nil, 0
	}
	live := map[uint32]*Effect{}
	seen := map[*Effect]map[[3]float32]bool{}
	for _, en := range s.Entries {
		if en.Len == 0 {
			continue
		}
		c := &cursor{b: b, p: en.Off, e: en.Off + en.Len}
		mask := c.u8()
		for _, bit := range []int{0, 2, 3, 4, 5, 1, 6} {
			if mask&(1<<bit) == 0 {
				continue
			}
			n := int(c.u32())
			for i := 0; i < n && !c.bad; i++ {
				switch bit {
				case 0: // [u64 asset][8 B][u32 instance][16 B]
					if v := c.bytes(36); v != nil {
						e := &Effect{AssetID: binary.LittleEndian.Uint64(v), InstanceID: binary.LittleEndian.Uint32(v[16:]), Tick: en.Tick, EndTick: -1}
						live[e.InstanceID] = e
						out = append(out, e)
					}
				case 1: // end
					if v := c.bytes(7); v != nil {
						id := binary.LittleEndian.Uint32(v)
						if e := live[id]; e != nil {
							e.EndTick = en.Tick
							delete(live, id)
						}
					}
				case 2, 3:
					c.bytes(12)
				case 4, 5: // [u32 instance][u32 parameter][XYZW]
					v := c.bytes(24)
					if v == nil || bit == 5 || binary.LittleEndian.Uint32(v[4:]) != VFXWorldPosHash {
						continue
					}
					x, y, z := f32(v, 8), f32(v, 12), f32(v, 16)
					if e := live[binary.LittleEndian.Uint32(v)]; e != nil && !e.HasPos && validWorldPos(x, y, z) {
						e.Pos, e.HasPos = [3]float32{x, y, z}, true
					}
				case 6: // [u32 instance][u32][u32 k] k x [XYZW]: every update sends all the points again
					e := live[c.u32()]
					c.u32()
					k := int(c.u32())
					for j := 0; j < k && !c.bad; j++ {
						v := c.bytes(16)
						if v == nil || e == nil {
							continue
						}
						p := [3]float32{f32(v, 0), f32(v, 4), f32(v, 8)}
						if !validWorldPos(p[0], p[1], p[2]) || seen[e][p] {
							continue
						}
						if seen[e] == nil {
							seen[e] = map[[3]float32]bool{}
						}
						seen[e][p] = true
						e.Points = append(e.Points, EffectPoint{en.Tick, p})
					}
				}
			}
		}
		if c.bad {
			unreadable++
		}
	}
	return out, unreadable
}
