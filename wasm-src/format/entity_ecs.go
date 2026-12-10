package format

import (
	"encoding/binary"
	"hash/crc32"
)

const maxAnimSchemaN = 1 << 20

var zeroChunk4K [4096]byte

// ComputeAnimSchemaHash computes the Y9S1+ P-block schema hash formula:
// IEEE CRC-32 over 16*n zero bytes in O(1) memory. Matches all 14 Y11S4 P-block
// hashes and 7/9 historical player AnimSchemas (Y9S1-Y9S4 0x8827FBFF through
// Y11S4 0x1DA01F18). Returns 0 for negative or out-of-range n (> 2^20).
func ComputeAnimSchemaHash(n int) uint32 {
	if n < 0 || n > maxAnimSchemaN {
		return 0
	}
	rem := int64(n) * 16
	var crc uint32
	for rem > 0 {
		chunk := len(zeroChunk4K)
		if rem < int64(chunk) {
			chunk = int(rem)
		}
		crc = crc32.Update(crc, crc32.IEEETable, zeroChunk4K[:chunk])
		rem -= int64(chunk)
	}
	return crc
}

// ============================================================================
// Bomb & Defuser State Machine (EntityChannel component 0x2959F6D0)
// ============================================================================

// BombDefuserState holds the decoded state mask from EntityChannel component
// 0x2959F6D0, attached to the 8 map bombs (0xFE857362) and the Bomb Defuser
// (DefuserArchetype).
type BombDefuserState struct {
	Mask       byte
	HasActive  bool
	Active     bool // bit 0x01: bomb site active this round (2 of 8 map bombs)
	HasFlag1   bool
	Flag1      byte // bit 0x02: 0xFF during round, 0x00 at round end
	HasSite    bool
	SiteLabel  byte // bit 0x04: 1=Site A, 2=Site B
	HasGlobal  bool
	GlobalMask byte // bit 0x08: broadcast bitfield (0x01 discovered, 0x02 planted, 0x04 disabled, 0x08 dropped)
}

// SiteDiscovered reports bit 0x01 of GlobalMask (valid when HasGlobal is true).
func (b BombDefuserState) SiteDiscovered() bool { return b.HasGlobal && b.GlobalMask&0x01 != 0 }

// DefuserPlanted reports bit 0x02 of GlobalMask (valid when HasGlobal is true).
func (b BombDefuserState) DefuserPlanted() bool { return b.HasGlobal && b.GlobalMask&0x02 != 0 }

// DefuserDisabled reports bit 0x04 of GlobalMask (valid when HasGlobal is true).
func (b BombDefuserState) DefuserDisabled() bool { return b.HasGlobal && b.GlobalMask&0x04 != 0 }

// DefuserDropped reports bit 0x08 of GlobalMask (valid when HasGlobal is true).
func (b BombDefuserState) DefuserDropped() bool { return b.HasGlobal && b.GlobalMask&0x08 != 0 }

// DecodeBombDefuserState decodes an exact 0x2959F6D0 component body:
//
//	[u8 mask] (bits 0x0F only) + 1 B per set bit in order 0x01, 0x02, 0x04, 0x08 + [u8 tail == 0]
func DecodeBombDefuserState(body []byte) (BombDefuserState, bool) {
	if len(body) < 2 {
		return BombDefuserState{}, false
	}
	m := body[0]
	if m&^0x0F != 0 {
		return BombDefuserState{}, false
	}
	out := BombDefuserState{Mask: m}
	p := 1
	if m&0x01 != 0 {
		if p >= len(body) || body[p] > 1 {
			return BombDefuserState{}, false
		}
		out.HasActive = true
		out.Active = body[p] != 0
		p++
	}
	if m&0x02 != 0 {
		if p >= len(body) {
			return BombDefuserState{}, false
		}
		out.HasFlag1 = true
		out.Flag1 = body[p]
		p++
	}
	if m&0x04 != 0 {
		if p >= len(body) {
			return BombDefuserState{}, false
		}
		out.HasSite = true
		out.SiteLabel = body[p]
		p++
	}
	if m&0x08 != 0 {
		if p >= len(body) {
			return BombDefuserState{}, false
		}
		out.HasGlobal = true
		out.GlobalMask = body[p]
		p++
	}
	if p+1 != len(body) || body[p] != 0 {
		return BombDefuserState{}, false
	}
	return out, true
}

// ============================================================================
// Weapon Animation P-Block (0x3D215B63 Y11S3+ 88 B & 0xAA075363 Y11S1 72 B)
// ============================================================================

// WeaponAnimState holds the decoded state and clip resource UIDs from a weapon
// P-packet S&0x04 animation block (starting at the 4-byte schema hash).
type WeaponAnimState struct {
	SchemaHash   uint32
	State        uint32    // 0=idle, 4<->5=alternating fire states, 2/3/7/8/9/30/31=reload substates
	DurationSec  float32   // active state duration in seconds
	HasProgress  bool      // true in Y11S3+ 0x3D215B63
	Progress     float32   // normalized action progress [0, 1] (bit-exact match with Player +0x280)
	Param1C      float32   // sparse action duration parameter (mirrored to Player +0x290)
	HasReloadDur bool      // true in Y11S3+ 0x3D215B63
	ReloadDurSec float32   // retained reload duration in seconds
	ClipUIDs     [6]uint64 // weapon prop animation clip UIDs (n2 = 48 B)
}

// DecodeWeaponAnimState decodes a Y11S3+ (0x3D215B63, 92 B including hash) or
// Y11S1 (0xAA075363, 76 B including hash) weapon animation P-block.
func DecodeWeaponAnimState(blob []byte) (WeaponAnimState, bool) {
	if len(blob) < 76 {
		return WeaponAnimState{}, false
	}
	h := binary.LittleEndian.Uint32(blob[:4])
	switch h {
	case 0x3D215B63:
		if len(blob) < 92 {
			return WeaponAnimState{}, false
		}
		if binary.LittleEndian.Uint32(blob[4:8]) != 32 || binary.LittleEndian.Uint32(blob[40:44]) != 48 {
			return WeaponAnimState{}, false
		}
		out := WeaponAnimState{
			SchemaHash:   h,
			State:        binary.LittleEndian.Uint32(blob[8:12]),
			DurationSec:  f32(blob, 16),
			HasProgress:  true,
			Progress:     f32(blob, 28),
			Param1C:      f32(blob, 32),
			HasReloadDur: true,
			ReloadDurSec: f32(blob, 36),
		}
		for i := 0; i < 6; i++ {
			out.ClipUIDs[i] = binary.LittleEndian.Uint64(blob[44+i*8:])
		}
		return out, true
	case 0xAA075363:
		if binary.LittleEndian.Uint32(blob[4:8]) != 16 || binary.LittleEndian.Uint32(blob[24:28]) != 48 {
			return WeaponAnimState{}, false
		}
		out := WeaponAnimState{
			SchemaHash:  h,
			State:       binary.LittleEndian.Uint32(blob[8:12]),
			DurationSec: f32(blob, 12),
			Param1C:     f32(blob, 20),
		}
		for i := 0; i < 6; i++ {
			out.ClipUIDs[i] = binary.LittleEndian.Uint64(blob[28+i*8:])
		}
		return out, true
	default:
		return WeaponAnimState{}, false
	}
}

// ============================================================================
// Player Animation P-Block Deep State (Y11S4 0x1DA01F18, 726 B incl. hash)
// ============================================================================

// PlayerAnimStateY11S4 holds the extended verified animation state fields of a
// Y11S4 player P-block (0x1DA01F18, 726 B starting at schemaHash).
type PlayerAnimStateY11S4 struct {
	Dead           bool    // +0x004 after hash (100% equivalent to Loco == 6)
	StanceU32      uint32  // +0x01C: 0=stand, 1=crouch, 2=prone
	HitDamageType  uint32  // +0x02C
	TargetSpeed    float32 // +0x030
	MoveDirDeg     float32 // +0x034: clockwise relative heading
	HitSide        uint32  // +0x038: 1=front, 2=back, 3=left, 4=right, 6=gadget_blast
	HitZone        uint32  // +0x03C: 1 or 17 = head
	Loco           uint32  // +0x060: 0=ground, 5=observed_entity, 6=dead, 7=dbno, 12=rappel
	WeaponAction   uint32  // +0x070: 2=reload, 3=fire
	LeanDeg        float32 // +0x094: -90, 0, +90
	Gait           uint32  // +0x098
	PitchDeg       float32 // +0x0E4: ground aim pitch (valid when Loco == 0)
	StanceBlend    float32 // +0x104: 1.0 - StanceU32 when stable
	Leaning        bool    // +0x108: LeanDeg != 0
	ADSDurSec      float32 // +0x114
	ADSMirror      float32 // +0x118: 0.0 / 1.0 mirror of ADSFlag
	HorizSpeed     float32 // +0x148: horizontal speed (m/s)
	ADSState       uint32  // +0x158: 1=ADS, 2=hip
	ADSFlag        bool    // +0x15C: 1=ADS, 0=hip
	YawRateDeg     float32 // +0x1A0: opposite-sign yaw rate
	ADSBlend       float32 // +0x1D0: ADS blend in [0, 1]
	WeaponPhase    float32 // +0x280: bit-exact mirror of held WeaponAnimState.Progress
	ReloadSubstate uint32  // +0x28C: 0=inactive, 1..5=active reload substates
}

// DecodePlayerAnimStateY11S4 decodes the verified Y11S4 player P-block fields
// from a slice starting at the 4-byte schemaHash (length >= 726).
func DecodePlayerAnimStateY11S4(blob []byte) (PlayerAnimStateY11S4, bool) {
	if len(blob) < 726 || binary.LittleEndian.Uint32(blob[:4]) != 0x1DA01F18 {
		return PlayerAnimStateY11S4{}, false
	}
	if binary.LittleEndian.Uint32(blob[4:8]) != 698 || binary.LittleEndian.Uint32(blob[706:710]) != 16 {
		return PlayerAnimStateY11S4{}, false
	}
	return PlayerAnimStateY11S4{
		Dead:           binary.LittleEndian.Uint32(blob[0x004+4:]) != 0,
		StanceU32:      binary.LittleEndian.Uint32(blob[0x01C+4:]),
		HitDamageType:  binary.LittleEndian.Uint32(blob[0x02C+4:]),
		TargetSpeed:    f32(blob, 0x030+4),
		MoveDirDeg:     f32(blob, 0x034+4),
		HitSide:        binary.LittleEndian.Uint32(blob[0x038+4:]),
		HitZone:        binary.LittleEndian.Uint32(blob[0x03C+4:]),
		Loco:           binary.LittleEndian.Uint32(blob[0x060+4:]),
		WeaponAction:   binary.LittleEndian.Uint32(blob[0x070+4:]),
		LeanDeg:        f32(blob, 0x094+4),
		Gait:           binary.LittleEndian.Uint32(blob[0x098+4:]),
		PitchDeg:       f32(blob, 0x0E4+4),
		StanceBlend:    f32(blob, 0x104+4),
		Leaning:        binary.LittleEndian.Uint32(blob[0x108+4:]) != 0,
		ADSDurSec:      f32(blob, 0x114+4),
		ADSMirror:      f32(blob, 0x118+4),
		HorizSpeed:     f32(blob, 0x148+4),
		ADSState:       binary.LittleEndian.Uint32(blob[0x158+4:]),
		ADSFlag:        binary.LittleEndian.Uint32(blob[0x15C+4:]) != 0,
		YawRateDeg:     f32(blob, 0x1A0+4),
		ADSBlend:       f32(blob, 0x1D0+4),
		WeaponPhase:    f32(blob, 0x280+4),
		ReloadSubstate: binary.LittleEndian.Uint32(blob[0x28C+4:]),
	}, true
}
