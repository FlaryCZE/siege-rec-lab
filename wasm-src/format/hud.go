package format

import (
	"encoding/binary"
	"math"
)

// HUDChannel operation codes (H-302, H-304, H-305).
const (
	OpSet         byte = 0x22 // 22 hash u8len val            : set a property of the current object
	OpSetObj      byte = 0x23 // 23 ref8 hash u8len val       : same, on an explicit object (becomes current)
	OpRef         byte = 0x1A // 1A hash ref8 hash2           : reference property (hash2 = class of the target)
	OpRefObj      byte = 0x1B // 1B ref8 hash ref8 hash2      : same, on an explicit object (becomes current)
	OpArraySet    byte = 0x26 // 26 hash u32idx u8len val     : array element value
	OpArrayRef    byte = 0x1E // 1E hash u32idx ref8 hash2    : array element reference
	lotMarker     byte = 0x18 // 18 ref8root u32class u32n    : lot header (implicit receiver)
	lotMarkerRecv byte = 0x19 // 19 ref8recv ref8root u32class u32n : lot header (explicit receiver)
	preludeTick        = -1
)

// Op is one property operation of the HUDChannel stream (prelude block or
// section entry), attributed to its object with the "current object" rule
// (H-303): the lot root, then the last explicit object of 0x23 / 0x1B.
type Op struct {
	Tick  int    // section entry tick; -1 for the prelude block (end state of the previous round, H-322)
	Chan  int    // channel index inside the payload (0 match, 1 killfeed, 3 other; H-301)
	Obj   uint64 // object the op applies to
	Code  byte   // OpSet, OpSetObj, ...
	Hash  uint32 // property hash
	Val   []byte // value (set ops)
	Ref2  uint64 // target object (reference ops)
	Hash2 uint32 // class of the target (reference ops)
	Idx   uint32 // array index (0x26 / 0x1E)
	Off   int    // offset of the op byte in the decompressed buffer
}

// IsSet reports a value op (0x22 / 0x23).
func (o *Op) IsSet() bool { return o.Code == OpSet || o.Code == OpSetObj }

// IsRef reports a reference op (0x1A / 0x1B).
func (o *Op) IsRef() bool { return o.Code == OpRef || o.Code == OpRefObj }

// U32 returns a 4-byte value as u32 (ok=false otherwise).
func (o *Op) U32() (uint32, bool) {
	if len(o.Val) != 4 {
		return 0, false
	}
	return binary.LittleEndian.Uint32(o.Val), true
}

// F32 returns a 4-byte value as f32 (ok=false otherwise).
func (o *Op) F32() (float32, bool) {
	v, ok := o.U32()
	return math.Float32frombits(v), ok
}

// U64 returns an 8-byte value as u64 (ok=false otherwise).
func (o *Op) U64() (uint64, bool) {
	if len(o.Val) != 8 {
		return 0, false
	}
	return binary.LittleEndian.Uint64(o.Val), true
}

// parseOps reads one HUDChannel payload: [u8 K] K x ([u32 len] lots) (H-301).
// It appends to out and returns the extended slice, or the original slice and
// false when the payload does not read exactly.
func parseOps(b []byte, p, e, tick int, out []Op) ([]Op, bool) {
	n0 := len(out)
	c := &cursor{b: b, p: p, e: e}
	k := c.u8()
	for ch := 0; ch < k && !c.bad; ch++ {
		l := int(c.u32())
		if !c.need(l) {
			break
		}
		end := c.p + l
		for c.p < end && !c.bad {
			out = parseLot(c, end, tick, ch, out)
		}
		if c.p != end {
			c.bad = true
		}
	}
	if c.bad || c.p != e {
		return out[:n0], false
	}
	return out, true
}

func parseLot(c *cursor, end, tick, ch int, out []Op) []Op {
	save := c.e
	c.e = end
	defer func() { c.e = save }()
	hdr := byte(c.u8())
	switch hdr {
	case lotMarker:
	case lotMarkerRecv:
		c.u64() // explicit header receiver (does not seed property ops)
	default:
		c.bad = true
		return out
	}
	// Note: engine disassembly resets the property-command receiver cache before op 0
	// (distinct from the header target), while retail replays always set bit 0x01 on
	// op 0 (0x23/0x1B) and never emit lotMarkerRecv (0x19). Keeping cur seeded to
	// header_target preserves backward compatibility with synthetic tests (H-303).
	cur := c.u64()
	c.u32() // class of the root (obfuscated descriptor type_raw)
	n := int(c.u32())
	for i := 0; i < n && !c.bad; i++ {
		op := Op{Tick: tick, Chan: ch, Off: c.p}
		op.Code = byte(c.u8())
		switch op.Code {
		case OpSet:
			op.Hash = c.u32()
			op.Val = c.bytes(c.u8())
		case OpSetObj:
			cur = c.u64()
			op.Hash = c.u32()
			op.Val = c.bytes(c.u8())
		case OpArraySet:
			op.Hash = c.u32()
			op.Idx = c.u32()
			op.Val = c.bytes(c.u8())
		case OpRef:
			op.Hash = c.u32()
			op.Ref2 = c.u64()
			op.Hash2 = c.u32()
		case OpRefObj:
			cur = c.u64()
			op.Hash = c.u32()
			op.Ref2 = c.u64()
			op.Hash2 = c.u32()
		case OpArrayRef:
			op.Hash = c.u32()
			op.Idx = c.u32()
			op.Ref2 = c.u64()
			op.Hash2 = c.u32()
		default:
			c.bad = true
		}
		if c.bad {
			return out
		}
		op.Obj = cur
		out = append(out, op)
	}
	return out
}

// HUDOps returns every operation of the HUDChannel stream in file order: the
// prelude block(s) that read as an operation payload (Tick = -1), then the
// section entries. Entries that do not read exactly are skipped.
func HUDOps(b []byte, f *File) []Op {
	var ops []Op
	if f.Section(HUDChannel) == nil {
		return nil
	}
	for _, bl := range f.Blocks {
		if bl.Len == 0 {
			continue
		}
		ops, _ = parseOps(b, bl.Off, bl.Off+bl.Len, preludeTick, ops)
	}
	sc := f.Section(HUDChannel)
	for _, en := range sc.Entries {
		if en.Len == 0 {
			continue
		}
		ops, _ = parseOps(b, en.Off, en.Off+en.Len, en.Tick, ops)
	}
	return ops
}
