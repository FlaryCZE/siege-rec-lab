package format

import "encoding/binary"

// The EntityChannel record header before Y10: a u16 size field.
//
// The H-001 header was only known in its Y11 form, [ref u64][size
// u32][archetype u32][body: size-4 bytes]. Older replays use the
// narrower [ref u64][size u16][archetype u32][body: size-4 bytes].
// Measured on the nine public test replays of redraskal/r6-dissect
// (dissect/test/data): the u16 layout reads every non-empty
// EntityChannel stream entry exactly — 17,943/17,943 entries of the
// Y8S1 files and 22,097/22,097 of the Y8S2 files (V7 containers),
// 5,014/5,014 of the Y9S1 file (V8 container), 993,623 records in
// total — where the u32 layout reads none of them. On the Y9S1
// file's section entries the u16 walk is exact on 5,014/5,016 (the
// 2 others are empty specials the container stream table also
// skips).
//
// The width switch is bracketed by measurement: u16 is confirmed
// at code 7958800 (Y8S4, 169,179 records) and 8211379 (Y9S1), u32
// at code 8365666 (a Y9S2 beta build, 121,468 records), 9319182
// (Y10S3, 135,182 records) and 9540659 (Y11S1). The exact switch
// code inside (8211379, 8365666] is not yet measured, so callers
// either pick a layout explicitly or use the ForCode selection,
// which falls back to per-entry exactness inside the unmeasured
// window instead of guessing.

// WalkEntitiesU16 is WalkEntities for a file whose EntityChannel
// records use the pre-Y10 (u16 size) layout.
func WalkEntitiesU16(b []byte, f *File, fn func(EntityRecord)) {
	scan := func(p, e, tick int) {
		if p+2 > e {
			return
		}
		n := int(binary.LittleEndian.Uint16(b[p:]))
		q := p + 2
		for i := 0; i < n && q+14 <= e; i++ {
			size := int(binary.LittleEndian.Uint16(b[q+8:]))
			arch := binary.LittleEndian.Uint32(b[q+10:])
			end := q + 10 + size
			if arch&0xFFFFFF00 != 0xFE857300 || size < 4 || end > e {
				return
			}
			fn(EntityRecord{Tick: tick, Ref: binary.LittleEndian.Uint64(b[q:]), Kind: byte(arch), Payload: b[q+10 : end]})
			q = end
		}
	}
	for _, bl := range f.Blocks {
		scan(bl.Off, bl.Off+bl.Len, preludeTick)
	}
	if sc := f.Section(EntityChannel); sc != nil {
		for _, en := range sc.Entries {
			scan(en.Off, en.Off+en.Len, en.Tick)
		}
	}
}

// EntityRecordsInEntry frames one EntityChannel entry payload
// exactly in the current (Y11, u32 size) layout: ok is false when
// the payload does not read to its last byte. Unlike WalkEntities,
// which stops an entry at the first record it cannot read, this is
// the exactness-checked form the coverage grammar uses — an entry
// is framed whole or not at all.
func EntityRecordsInEntry(payload []byte, tick int) ([]EntityRecord, bool) {
	return entityRecordsInEntry(payload, tick, false)
}

// EntityRecordsInEntryU16 is EntityRecordsInEntry in the pre-Y10
// (u16 size) layout.
func EntityRecordsInEntryU16(payload []byte, tick int) ([]EntityRecord, bool) {
	return entityRecordsInEntry(payload, tick, true)
}

// EntityRecordsInEntryAuto frames one entry payload in whichever of
// the two known layouts reads it exactly, trying the current u32
// layout first. Exactness is the discriminator: a payload that
// frames under the wrong width does not read to its last byte (the
// two layouts reject each other's entries on every real entry
// measured so far).
func EntityRecordsInEntryAuto(payload []byte, tick int) ([]EntityRecord, bool) {
	if recs, ok := EntityRecordsInEntry(payload, tick); ok {
		return recs, true
	}
	return EntityRecordsInEntryU16(payload, tick)
}

// Measured layout bounds, by header code: the u16 layout is
// confirmed up to codeY9S1 and the u32 layout from the Y9S2 beta
// code on. The window between them is unmeasured.
const (
	codeLastU16  = 8211379 // Y9S1
	codeFirstU32 = 8365666 // Y9S2 beta
)

// EntityRecordsInEntryForCode frames one entry payload in the
// layout measured for the given header code: u16 up to
// codeLastU16, u32 from codeFirstU32. Inside the unmeasured
// window — and for an unknown code (0) — it falls back to
// EntityRecordsInEntryAuto, where per-entry exactness decides.
func EntityRecordsInEntryForCode(payload []byte, tick int, codeVer int) ([]EntityRecord, bool) {
	switch {
	case codeVer > 0 && codeVer <= codeLastU16:
		return EntityRecordsInEntryU16(payload, tick)
	case codeVer >= codeFirstU32:
		return EntityRecordsInEntry(payload, tick)
	default:
		return EntityRecordsInEntryAuto(payload, tick)
	}
}

func entityRecordsInEntry(payload []byte, tick int, u16Size bool) ([]EntityRecord, bool) {
	if len(payload) < 2 {
		return nil, false
	}
	hdr := 12 // [ref u64][size u32][archetype u32]
	if u16Size {
		hdr = 10 // [ref u64][size u16][archetype u32]
	}
	n := int(binary.LittleEndian.Uint16(payload))
	q := 2
	var recs []EntityRecord
	for q+hdr+4 <= len(payload) {
		var size int
		var arch uint32
		if u16Size {
			size = int(binary.LittleEndian.Uint16(payload[q+8:]))
			arch = binary.LittleEndian.Uint32(payload[q+10:])
		} else {
			size = int(binary.LittleEndian.Uint32(payload[q+8:]))
			arch = binary.LittleEndian.Uint32(payload[q+12:])
		}
		if arch&0xFFFFFF00 != 0xFE857300 || size < 4 || q+hdr+size > len(payload) {
			return nil, false
		}
		recs = append(recs, EntityRecord{
			Tick:    tick,
			Ref:     binary.LittleEndian.Uint64(payload[q:]),
			Kind:    byte(arch),
			Payload: payload[q+hdr : q+hdr+size],
		})
		q += hdr + size
	}
	if q != len(payload) || len(recs) != n {
		return nil, false
	}
	return recs, true
}
