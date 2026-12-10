package format

import (
	"bytes"
	"encoding/binary"
	"math"
)

// AnimTableMarker is CRC32("Faction"), which precedes [len1 u16][schemaHash u32][len2 u16]
// only in full-state player P-packets carrying an S&0x02 tag vector (~0.5 % of blocks).
// DetectAnimBlob locates the schema signature directly and no longer requires this marker.
var AnimTableMarker = []byte{0x0C, 0xB2, 0xB9, 0x4C} // 0x4CB9B20C

// AnimSchema describes the verified variable offsets (relative to the start of
// the 4-byte schemaHash, i.e. 4 bytes ahead of rules.go's after-hash offsets)
// for one season's player animation blob.
type AnimSchema struct {
	Hash      uint32
	Seasons   string
	Len1      uint16 // total block length including the 4-byte hash
	Len2      uint16 // inner variable table length (Len1 - Len2 in {28, 52})
	Pitch     int    // f32 ground aim pitch (valid when Loco == 0)
	StanceU32 int    // u32 discrete stance: 0=stand, 1=crouch, 2=prone
	StanceF32 int    // f32 blended stance
	Loco      int    // u32 locomotion state: 0=ground, 2=ladder, 4=vault, 5=observed_entity, 6=dead, 7=dbno, 12=rappel, 14=revive
	LeanTgt   int    // f32 lean target angle (-90 / 0 / +90)
	ADSBlend  int    // f32 ADS blend in [0, 1]
	ADSBool   int    // u32 ADS boolean (-1 if absent in schema)
	Gait      int    // u32 gait: 0=idle, 1=slow, 2=walk, 3=run, 4=sprint, 5=airborne/dead
}

// AnimSchemas maps all 9 verified multi-season player animation blob hashes (Y8S1-Y11S4 TS).
// From Y9S1-Y9S4 (0x8827FBFF) onward, each schema hash equals CRC32(bytes(16*N));
// the two oldest Y8 schemas (0x1A0F3C42, 0x9FF38C8F) predate that formula.
var AnimSchemas = map[uint32]AnimSchema{
	0x1A0F3C42: {Hash: 0x1A0F3C42, Seasons: "Y8S1-Y8S2", Len1: 964, Len2: 912, Pitch: 556, StanceU32: 760, StanceF32: 248, Loco: 648, LeanTgt: 32, ADSBlend: 824, ADSBool: 16, Gait: 608},
	0x9FF38C8F: {Hash: 0x9FF38C8F, Seasons: "Y8S3-Y9S1", Len1: 996, Len2: 944, Pitch: 580, StanceU32: 796, StanceF32: 248, Loco: 672, LeanTgt: 32, ADSBlend: 860, ADSBool: 16, Gait: 632},
	0x8827FBFF: {Hash: 0x8827FBFF, Seasons: "Y9S1-Y9S4", Len1: 1032, Len2: 980, Pitch: 604, StanceU32: 832, StanceF32: 248, Loco: 696, LeanTgt: 32, ADSBlend: 896, ADSBool: 16, Gait: 656},
	0xDB309A6C: {Hash: 0xDB309A6C, Seasons: "Y9S4-Y10S1", Len1: 682, Len2: 654, Pitch: 216, StanceU32: 36, StanceF32: 228, Loco: 100, LeanTgt: 176, ADSBlend: 468, ADSBool: -1, Gait: 180},
	0x33F3D4A0: {Hash: 0x33F3D4A0, Seasons: "Y10S2-Y10S4", Len1: 709, Len2: 681, Pitch: 216, StanceU32: 32, StanceF32: 240, Loco: 100, LeanTgt: 132, ADSBlend: 460, ADSBool: 336, Gait: 128},
	0x42D554AB: {Hash: 0x42D554AB, Seasons: "Y10S4-Y11S1", Len1: 721, Len2: 693, Pitch: 216, StanceU32: 32, StanceF32: 236, Loco: 104, LeanTgt: 180, ADSBlend: 476, ADSBool: 344, Gait: 184},
	0x93FD52AC: {Hash: 0x93FD52AC, Seasons: "Y11S2", Len1: 717, Len2: 689, Pitch: 212, StanceU32: 28, StanceF32: 232, Loco: 68, LeanTgt: 184, ADSBlend: 464, ADSBool: 340, Gait: 188},
	0x2405010A: {Hash: 0x2405010A, Seasons: "Y11S3", Len1: 722, Len2: 694, Pitch: 224, StanceU32: 28, StanceF32: 248, Loco: 64, LeanTgt: 136, ADSBlend: 484, ADSBool: 348, Gait: 144},
	0x1DA01F18: {Hash: 0x1DA01F18, Seasons: "Y11S4 TS", Len1: 726, Len2: 698, Pitch: 232, StanceU32: 32, StanceF32: 264, Loco: 100, LeanTgt: 152, ADSBlend: 468, ADSBool: 352, Gait: 156},
}

// ActorPosture is the decoded posture and locomotion snapshot from a player animation blob.
type ActorPosture struct {
	SchemaHash  uint32
	Loco        uint32
	Stance      int // 0=stand, 1=crouch, 2=prone, 3=rappel, 4=dbno, -1=unknown
	StanceBlend float32
	Lean        int // -1=left, 0=center, +1=right
	ADSBlend    float32
	ADSBool     bool
	Gait        uint32
	HasPitch    bool
	PitchDeg    float32
}

// LocoName returns the human-readable locomotion state name.
func (p ActorPosture) LocoName() string {
	switch p.Loco {
	case 0:
		return "ground"
	case 2:
		return "ladder"
	case 4:
		return "vault"
	case 5:
		return "phone"
	case 6:
		return "dead"
	case 7:
		return "dbno"
	case 12:
		return "rappel"
	case 14:
		return "revive"
	default:
		return "other"
	}
}

// GaitName returns the human-readable movement gait label.
func (p ActorPosture) GaitName() string {
	switch p.Gait {
	case 0:
		return "idle"
	case 1:
		return "slow"
	case 2:
		return "walk"
	case 3:
		return "run"
	case 4:
		return "sprint"
	case 5:
		return "airborne"
	default:
		return "other"
	}
}

// DecodeActorPosture decodes posture fields from a player animation blob slice
// starting at the 4-byte schemaHash (length == schema.Len1).
func DecodeActorPosture(blob []byte) (ActorPosture, bool) {
	if len(blob) < 6 {
		return ActorPosture{}, false
	}
	h := binary.LittleEndian.Uint32(blob[:4])
	sc, ok := AnimSchemas[h]
	if !ok || len(blob) < int(sc.Len1) {
		return ActorPosture{}, false
	}
	if binary.LittleEndian.Uint16(blob[4:6]) != sc.Len2 {
		return ActorPosture{}, false
	}
	out := ActorPosture{
		SchemaHash:  h,
		Loco:        binary.LittleEndian.Uint32(blob[sc.Loco:]),
		Stance:      -1,
		StanceBlend: f32(blob, sc.StanceF32),
		Gait:        binary.LittleEndian.Uint32(blob[sc.Gait:]),
	}
	switch out.Loco {
	case 7, 14:
		out.Stance = 4 // dbno
	case 12:
		out.Stance = 3 // rappel
	default:
		su := binary.LittleEndian.Uint32(blob[sc.StanceU32:])
		if su <= 2 {
			out.Stance = int(su)
		}
	}
	ln := f32(blob, sc.LeanTgt)
	if !math.IsNaN(float64(ln)) && !math.IsInf(float64(ln), 0) {
		if ln <= -45 {
			out.Lean = -1
		} else if ln >= 45 {
			out.Lean = 1
		}
	}
	av := f32(blob, sc.ADSBlend)
	if !math.IsNaN(float64(av)) && !math.IsInf(float64(av), 0) && av >= -0.05 && av <= 1.05 {
		if av < 0 {
			av = 0
		} else if av > 1 {
			av = 1
		}
		out.ADSBlend = av
	}
	if sc.ADSBool >= 0 && sc.ADSBool+4 <= len(blob) {
		out.ADSBool = binary.LittleEndian.Uint32(blob[sc.ADSBool:]) != 0
	}
	if out.Loco == 0 {
		bp := f32(blob, sc.Pitch)
		if !math.IsNaN(float64(bp)) && !math.IsInf(float64(bp), 0) && bp >= -90.5 && bp <= 90.5 {
			out.HasPitch = true
			out.PitchDeg = bp
		}
	}
	return out, true
}

// DetectAnimBlob locates a player animation blob inside a 0xFE857360 update
// payload and returns the slice starting at schemaHash. Scans for the 8-byte
// [len1 u16][schemaHash u32][len2 u16] signature directly rather than requiring
// the optional AnimTableMarker (0x4CB9B20C), which is absent from ~99.5 % of
// delta packets. Validates full 32-bit inner length n1 == Len2 and, for Y9S4+
// two-sub-block schemas (Len1 - Len2 == 28), the trailing n2 == 16 header.
func DetectAnimBlob(pay []byte) (blob []byte, schema AnimSchema, ok bool) {
	for p := 0; p+10 <= len(pay); p++ {
		l1 := binary.LittleEndian.Uint16(pay[p:])
		if l1 < 500 || l1 > 2000 || p+2+int(l1) > len(pay) {
			continue
		}
		h := binary.LittleEndian.Uint32(pay[p+2:])
		sc, found := AnimSchemas[h]
		if !found || sc.Len1 != l1 {
			continue
		}
		if binary.LittleEndian.Uint32(pay[p+6:]) != uint32(sc.Len2) {
			continue
		}
		if sc.Len1-sc.Len2 == 28 {
			n2Off := p + 2 + 4 + 4 + int(sc.Len2)
			if n2Off+4 > p+2+int(l1) || binary.LittleEndian.Uint32(pay[n2Off:]) != 16 {
				continue
			}
		}
		return pay[p+2 : p+2+int(l1)], sc, true
	}
	return nil, AnimSchema{}, false
}

// HitInfo holds the last-hit telemetry latched in a player animation blob on
// both non-lethal hits and fatal hits (Y11S1 0x42D554AB, Y11S3 0x2405010A,
// Y11S4 0x1DA01F18).
//
// DamageType: 0=ar, 1=smg, 2=lmg, 3=dmr, 4=pistol, 5=shotgun, 6=machine_pistol, 9=explosive.
// HitSide: 1=front, 2=back, 3=left, 4=right, 6=gadget_blast (verified against incoming bullet rays).
// HitZone: 1/17=head, 8=upper_torso, 9=lower_torso, 10=pelvis, 11/12=thighs, 13/14=lower_legs, 2..7=arms.
type HitInfo struct {
	DamageType uint32
	HitSide    uint32
	HitZone    uint32
}

// DamageTypeName returns the weapon-class label for DamageType.
func (h HitInfo) DamageTypeName() string {
	switch h.DamageType {
	case 0:
		return "ar"
	case 1:
		return "smg"
	case 2:
		return "lmg"
	case 3:
		return "dmr"
	case 4:
		return "pistol"
	case 5:
		return "shotgun"
	case 6:
		return "machine_pistol"
	case 9:
		return "explosive"
	default:
		return "other"
	}
}

// HitSideName returns the incoming-direction label for HitSide.
func (h HitInfo) HitSideName() string {
	switch h.HitSide {
	case 1:
		return "front"
	case 2:
		return "back"
	case 3:
		return "left"
	case 4:
		return "right"
	case 6:
		return "gadget_blast"
	default:
		return "unknown"
	}
}

// HitZoneRegion returns the coarse anatomical region of HitZone (probable;
// head {1, 17} matches TimelineChannel Headshot, body/limb regions come from
// 3D blood-VFX placement relative to standing victims).
func (h HitInfo) HitZoneRegion() string {
	switch h.HitZone {
	case 1, 17:
		return "head"
	case 2, 4, 7:
		return "left_arm"
	case 3, 5, 6:
		return "right_arm"
	case 8:
		return "upper_torso"
	case 9:
		return "lower_torso"
	case 10:
		return "pelvis"
	case 11:
		return "left_thigh"
	case 12:
		return "right_thigh"
	case 13:
		return "left_lower_leg"
	case 14:
		return "right_lower_leg"
	case 15:
		return "left_foot"
	case 16:
		return "right_foot"
	default:
		return "unknown"
	}
}

// IsHead reports whether HitZone is one of the headshot zones ({1, 17}).
func (h HitInfo) IsHead() bool { return h.HitZone == 1 || h.HitZone == 17 }

// DecodeLastHit extracts the latched last-hit words (DamageType, HitSide, HitZone)
// from a player animation blob starting at schemaHash. Supports Y11S1 (0x42D554AB),
// Y11S3 (0x2405010A), and Y11S4 (0x1DA01F18). Returns ok=false when no hit has
// been recorded yet (HitZone == 0 && HitSide == 0).
func DecodeLastHit(blob []byte) (HitInfo, bool) {
	if len(blob) < 68 {
		return HitInfo{}, false
	}
	var offDmg, offSide, offZone int
	switch binary.LittleEndian.Uint32(blob[:4]) {
	case 0x42D554AB, 0x1DA01F18:
		offDmg, offSide, offZone = 48, 60, 64
	case 0x2405010A:
		offDmg, offSide, offZone = 44, 56, 60
	default:
		return HitInfo{}, false
	}
	hi := HitInfo{
		DamageType: binary.LittleEndian.Uint32(blob[offDmg:]),
		HitSide:    binary.LittleEndian.Uint32(blob[offSide:]),
		HitZone:    binary.LittleEndian.Uint32(blob[offZone:]),
	}
	if hi.HitZone == 0 && hi.HitSide == 0 {
		return HitInfo{}, false
	}
	return hi, true
}

// DeathReaction holds the death-graph inputs captured at the death tick.
// DamageType: 0=AR, 1=SMG, 2=LMG, 3=DMR, 4=pistol, 5=shotgun, 6=machine_pistol, 9=explosive.
// HitSide: 1=front, 2=back, 3=left, 4=right, 6=gadget_blast (probable: 251/275
// kills on 47 Y11S3 rounds, 218/275 with 2 and 3 swapped). HitZone: 1 or 17 = head
// (validated, 273/275).
type DeathReaction struct {
	DamageType uint32
	HitSide    uint32
	HitZone    uint32
	Posture    uint32 // stance/posture word at death (in Y11S3: 4=DBNO, 11=rappel)
}

// DecodeY11S3DeathReaction extracts death-graph hit inputs from a 0x2405010A blob
// when loco (+64) == 6 and death flag (+16) == 256.
func DecodeY11S3DeathReaction(blob []byte) (DeathReaction, bool) {
	if len(blob) < 68 || binary.LittleEndian.Uint32(blob[:4]) != 0x2405010A {
		return DeathReaction{}, false
	}
	if binary.LittleEndian.Uint32(blob[64:]) != 6 || binary.LittleEndian.Uint32(blob[16:]) != 256 {
		return DeathReaction{}, false
	}
	return DeathReaction{
		Posture:    binary.LittleEndian.Uint32(blob[32:]),
		DamageType: binary.LittleEndian.Uint32(blob[44:]),
		HitSide:    binary.LittleEndian.Uint32(blob[56:]),
		HitZone:    binary.LittleEndian.Uint32(blob[60:]),
	}, true
}

// DecodeDeathReaction extracts death-graph hit inputs across Y11S1 (0x42D554AB),
// Y11S3 (0x2405010A), and Y11S4 (0x1DA01F18) when the death marker is set.
func DecodeDeathReaction(blob []byte) (DeathReaction, bool) {
	if len(blob) < 68 {
		return DeathReaction{}, false
	}
	switch binary.LittleEndian.Uint32(blob[:4]) {
	case 0x2405010A:
		return DecodeY11S3DeathReaction(blob)
	case 0x42D554AB, 0x1DA01F18:
		if binary.LittleEndian.Uint32(blob[8:]) == 0 {
			return DeathReaction{}, false
		}
		return DeathReaction{
			Posture:    binary.LittleEndian.Uint32(blob[32:]),
			DamageType: binary.LittleEndian.Uint32(blob[48:]),
			HitSide:    binary.LittleEndian.Uint32(blob[60:]),
			HitZone:    binary.LittleEndian.Uint32(blob[64:]),
		}, true
	default:
		return DeathReaction{}, false
	}
}

// IsY11S3Reinforcing reports whether a 0x2405010A player animation blob carries
// the active wall-reinforcement deployment action (triple 8/12/207 at +68/+72/+76
// and action duration f32 at +376).
func IsY11S3Reinforcing(blob []byte) (durSec float32, ok bool) {
	if len(blob) < 380 || binary.LittleEndian.Uint32(blob[:4]) != 0x2405010A {
		return 0, false
	}
	if binary.LittleEndian.Uint32(blob[68:]) == 8 &&
		binary.LittleEndian.Uint32(blob[72:]) == 12 &&
		binary.LittleEndian.Uint32(blob[76:]) == 207 {
		d := f32(blob, 376)
		if d >= 0.2 && d <= 8.0 {
			return d, true
		}
	}
	return 0, false
}

// IsReinforcing reports whether a player animation blob carries an active
// wall/hatch reinforcement deployment action across Y11S3 (0x2405010A) and
// Y11S4 (0x1DA01F18: triple 207/8/12 at +72/+76/+88, duration f32 at +220).
func IsReinforcing(blob []byte) (durSec float32, ok bool) {
	if len(blob) < 224 {
		return 0, false
	}
	switch binary.LittleEndian.Uint32(blob[:4]) {
	case 0x2405010A:
		return IsY11S3Reinforcing(blob)
	case 0x1DA01F18:
		if binary.LittleEndian.Uint32(blob[72:]) == 207 &&
			binary.LittleEndian.Uint32(blob[76:]) == 8 &&
			binary.LittleEndian.Uint32(blob[88:]) == 12 {
			d := f32(blob, 220)
			if !math.IsNaN(float64(d)) && d >= 0.2 && d <= 8.0 {
				return d, true
			}
		}
	}
	return 0, false
}

// ============================================================================
// RealBlast Destruction Holes (EntityChannel 0xFE857360 on static entities)
// ============================================================================

// RealBlastHole is one 40-byte node-local destruction hole record inside a
// multi-group RealBlast update packet.
type RealBlastHole struct {
	SrcUID   uint64     // Forge destruction-input UID (+49 in group header)
	Pos      [3]float32 // node-local XYZ
	RBFlag   float32    // 0.0 or 1.0
	Dir      [3]float32 // unit ray / normal direction
	HoleType uint32     // low 10 bits (& 0x3FF) index attached decor piece
	Scale    float32
	HasRot   bool
	CutRot   [9]float32 // non-identity 3x3 cut orientation matrix (+65 in group header)
}

// RealBlastUpdate holds all decoded holes and full-destruction collapse flags
// from a multi-group RealBlast update (both 104 B Y8S1-Y11S3 and 105 B Y11S4 headers).
type RealBlastUpdate struct {
	Holes      []RealBlastHole
	Collapsed  bool // true if any group carried full-collapse op 0xFE
	HeaderSize int  // 104 (Y8S1-Y11S3) or 105 (Y11S4, extra 0x00 at +104)
}

var identity3x3 = [9]float32{1, 0, 0, 0, 1, 0, 0, 0, 1}

// DecodeRealBlast parses a multi-group RealBlast destruction update from an
// EntityChannel 0xFE857360 payload (including the 4-byte 0xFE857360 archetype),
// supporting both the 104-byte Y8S1-Y11S3 group header and the 105-byte Y11S4
// group header (extra 0x00 byte after 0xFFFFFFFF before hole_count), as well
// as 0xFE full-destruction collapse groups.
func DecodeRealBlast(pay []byte) (RealBlastUpdate, bool) {
	if len(pay) < 10 || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857360 {
		return RealBlastUpdate{}, false
	}
	for _, hdrExtra := range [2]int{1, 0} {
		for _, off := range [3]int{5, 42, 8} {
			if off+5 > len(pay) {
				continue
			}
			groups := int(binary.LittleEndian.Uint32(pay[off:]))
			if groups <= 0 || groups >= 512 {
				continue
			}
			at := off + 4
			var holes []RealBlastHole
			collapsed := false
			sawHeader := false
			ok := true
			for g := 0; g < groups; g++ {
				if at >= len(pay) {
					ok = false
					break
				}
				op := pay[at]
				if op == 0xFE {
					collapsed = true
					at++
					continue
				}
				if op > 3 || at+109+hdrExtra > len(pay) {
					ok = false
					break
				}
				s := at + 101
				sent := binary.LittleEndian.Uint32(pay[s:])
				if (sent != 0xFFFFFFFF && sent > 1024) || (hdrExtra == 1 && pay[s+4] != 0) {
					ok = false
					break
				}
				sawHeader = true
				nU := binary.LittleEndian.Uint32(pay[s+4+hdrExtra:])
				base := s + 8 + hdrExtra
				if nU > 1024 || int(nU) > (len(pay)-base)/40 {
					ok = false
					break
				}
				n := int(nU)
				srcUID := binary.LittleEndian.Uint64(pay[s-52:])
				if srcUID < 0x10000 || srcUID >= (1<<40) {
					ok = false
					break
				}
				var rot [9]float32
				maxErr := 0.0
				allFin := true
				for i := 0; i < 9; i++ {
					v := f32(pay, s-36+i*4)
					if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
						allFin = false
						break
					}
					rot[i] = v
					if d := math.Abs(float64(v - identity3x3[i])); d > maxErr {
						maxErr = d
					}
				}
				hasRot := allFin && maxErr >= 1e-4
				for k := 0; k < n; k++ {
					hb := base + k*40
					hx, hy, hz := f32(pay, hb), f32(pay, hb+4), f32(pay, hb+8)
					rbFlag := f32(pay, hb+12)
					rdx, rdy, rdz := f32(pay, hb+16), f32(pay, hb+20), f32(pay, hb+24)
					rsv := binary.LittleEndian.Uint32(pay[hb+28:])
					htype := binary.LittleEndian.Uint32(pay[hb+32:])
					hscale := f32(pay, hb+36)
					normSq := float64(rdx)*float64(rdx) + float64(rdy)*float64(rdy) + float64(rdz)*float64(rdz)
					if !validWorldPos(hx, hy, hz) || (rbFlag != 0 && rbFlag != 1) ||
						!(normSq >= 0.99 && normSq <= 1.01) || rsv != 0 ||
						math.IsNaN(float64(hscale)) || hscale < 0 || hscale > 1.0 {
						ok = false
						break
					}
					if math.Abs(float64(hx)) <= 60 && math.Abs(float64(hy)) <= 60 && math.Abs(float64(hz)) <= 60 {
						h := RealBlastHole{
							SrcUID:   srcUID,
							Pos:      [3]float32{hx, hy, hz},
							RBFlag:   rbFlag,
							Dir:      [3]float32{rdx, rdy, rdz},
							HoleType: htype,
							Scale:    hscale,
							HasRot:   hasRot,
						}
						if hasRot {
							h.CutRot = rot
						}
						holes = append(holes, h)
					}
				}
				if !ok {
					break
				}
				at = base + n*40
			}
			if ok && at == len(pay) && (len(holes) > 0 || collapsed) {
				hdrSz := 0
				if sawHeader {
					hdrSz = 104 + hdrExtra
				}
				return RealBlastUpdate{Holes: holes, Collapsed: collapsed, HeaderSize: hdrSz}, true
			}
		}
	}
	return RealBlastUpdate{}, false
}

// DecodeRealBlastHoles parses all multi-group RealBlast destruction holes from
// an EntityChannel 0xFE857360 payload (including the 4-byte 0xFE857360 archetype).
// Supports both the Y11S1-Y11S3 4-byte header gap (n at s+4, holes at s+8) and
// the Y11S4 5-byte gap (extra 0x00 byte at s+4, n at s+5, holes at s+9).
func DecodeRealBlastHoles(pay []byte) ([]RealBlastHole, bool) {
	u, ok := DecodeRealBlast(pay)
	if !ok || len(u.Holes) == 0 {
		return nil, false
	}
	return u.Holes, true
}

// ============================================================================
// Weapon Bullet Rays (0xF8017953 D-group tag 0x06, 50 B and Y11S1+ 66 B)
// ============================================================================

var (
	rayPrefix  = []byte{0x06, 0x00, 0x00}
	rayTrailer = []byte{0x03, 0x10, 0x00} // next tag, often but not always present
)

// BulletRay is one decoded weapon shot trace (supports both the 50-byte V7/early-V8
// form and the 66-byte Y11S1+ form).
type BulletRay struct {
	Origin  [3]float32
	Dir     [3]float32
	DistM   float32 // distance to the impact: ImpactM when valid (Origin + DistM*Dir is < 0.3 m from a decal in 80 % of the traces), else RangeM
	RangeM  float32 // +35 ray/penetration range (m)
	ImpactM float32 // +39 primary impact distance (m)
	Wide66  bool    // true for the wide variant (62-byte tag 0x06 value, Y11S3+); exact from DecodeBulletRaysInDGroup, from the pattern scan only known when the trace is followed by tag 0x03
}

// rayLen is the length of the part common to both variants: tag, u16, origin,
// 1.0, unit direction, 0, two distances and a u32.
const rayLen = 47

// weaponDTagSizes is the value size per tag of the weapon D group
// (H-212, H-229; wide sizes H-236). It mirrors class266DTag and
// class266DTagY11S4 in the coverage grammar (cmd/coverage/rules.go,
// gD266). Tags 0x02 and 0x0A have longer forms, see
// DecodeBulletRaysInDGroup.
var weaponDTagSizes = map[byte]int{0x02: 2, 0x03: 2, 0x04: 6, 0x06: 46, 0x07: 18, 0x08: 6, 0x09: 10, 0x0A: 14}

// weaponDTagSizesWide holds the sizes used from Y11S3 on: tag 0x06 grows
// to 62 bytes and tag 0x09 to 18.
var weaponDTagSizesWide = map[byte]int{0x02: 2, 0x03: 2, 0x04: 6, 0x06: 62, 0x07: 18, 0x08: 6, 0x09: 18, 0x0A: 14}

// DecodeBulletRaysInDGroup reads the shot traces of a weapon D group by
// walking its tags in order: [u8 n] n x [u8 tag][value]. Unlike
// DecodeBulletRays it never pattern-matches, so ray-like bytes inside
// another tag's value are not reported, and the wide (62-byte) form of
// tag 0x06 is recognised from the tag size itself instead of from the
// tag that happens to follow the trace (the failure behind the up to
// 0.2 % false traces of the pattern scan, docs/STATUS.md). The walk
// stops at the first unknown tag or overrun and returns the traces read
// so far. codeVer is the header code version: values >= CodeY11S3 select
// the wide sizes, anything lower (including 0) the older ones.
func DecodeBulletRaysInDGroup(d []byte, codeVer int) []BulletRay {
	if len(d) < 1 {
		return nil
	}
	sizes := weaponDTagSizes
	if codeVer >= CodeY11S3 {
		sizes = weaponDTagSizesWide
	}
	n := int(d[0])
	p := 1
	var out []BulletRay
	for i := 0; i < n; i++ {
		if p >= len(d) {
			break
		}
		tag := d[p]
		sz, ok := sizes[tag]
		if !ok {
			break
		}
		v := p + 1 // value start
		// Longer forms (H-229, probable): bit 0x1000 of the leading u16
		// adds 4 x id64 to tags 0x02 and 0x0A, and a tag 0x0A whose u32
		// after that is 8 carries 8 more bytes.
		if (tag == 0x02 || tag == 0x0A) && v+2 <= len(d) && binary.LittleEndian.Uint16(d[v:])&0x1000 != 0 {
			sz += 32
		}
		if tag == 0x0A {
			sub := v + sz - 12 // the u32 follows the u16 and the optional id64s
			if sub+4 <= len(d) && binary.LittleEndian.Uint32(d[sub:]) == 8 {
				sz += 8
			}
		}
		if v+sz > len(d) {
			break
		}
		if tag == 0x06 {
			if r, ok := parseBulletRayValue(d[v : v+sz]); ok {
				r.Wide66 = sz == 62
				out = append(out, r)
			}
		}
		p = v + sz
	}
	return out
}

// parseBulletRayValue decodes one tag 0x06 value: u16, origin XYZ, f32 1.0,
// unit direction, f32 0, f32 (longer distance, meaning unknown), f32
// distance to the impact, u32, then any season padding (H-229).
func parseBulletRayValue(v []byte) (BulletRay, bool) {
	if len(v) < 46 || binary.LittleEndian.Uint32(v[14:]) != 0x3F800000 || binary.LittleEndian.Uint32(v[30:]) != 0 {
		return BulletRay{}, false
	}
	ox, oy, oz := f32(v, 2), f32(v, 6), f32(v, 10)
	dx, dy, dz := f32(v, 18), f32(v, 22), f32(v, 26)
	da, db := f32(v, 34), f32(v, 38)
	mag := math.Sqrt(float64(dx)*float64(dx) + float64(dy)*float64(dy) + float64(dz)*float64(dz))
	if !validWorldPos(ox, oy, oz) || !(mag >= 0.95 && mag <= 1.05) || !(da > 0.01 && da <= 300) {
		return BulletRay{}, false
	}
	inv := float32(1.0 / mag)
	// The second distance ends on the impact decal (80 % within 0.3 m in
	// Y11S1 and Y11S3); the first one, usually longer, does not (12-14 %).
	dist := da
	if db > 0 && db <= 300 {
		dist = db
	}
	return BulletRay{
		Origin:  [3]float32{ox, oy, oz},
		Dir:     [3]float32{dx * inv, dy * inv, dz * inv},
		DistM:   dist,
		RangeM:  da,
		ImpactM: db,
	}, true
}

// DecodeBulletRays scans a weapon 0xFE857360 update payload for valid shot traces.
// Both variants start with the same 47 bytes. The tag that usually follows is
// not required: about 12 % of the Y11S3 traces are last or followed by another tag.
//
// This is a best-effort pattern scan over the whole payload: ray-like bytes
// inside another group's data can be reported, and Wide66 is only known when
// the trace is followed by tag 0x03. Prefer DecodeBulletRaysInDGroup when the
// D group itself is available.
func DecodeBulletRays(pay []byte) []BulletRay {
	if len(pay) < 6+rayLen || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857360 {
		return nil
	}
	var out []BulletRay
	p := 6
	for p+rayLen <= len(pay) {
		idx := bytes.Index(pay[p:], rayPrefix)
		if idx < 0 {
			break
		}
		p += idx
		if p+rayLen > len(pay) {
			break
		}
		if binary.LittleEndian.Uint32(pay[p+15:]) != 0x3F800000 || binary.LittleEndian.Uint32(pay[p+31:]) != 0 {
			p++
			continue
		}
		ox, oy, oz := f32(pay, p+3), f32(pay, p+7), f32(pay, p+11)
		dx, dy, dz := f32(pay, p+19), f32(pay, p+23), f32(pay, p+27)
		da, db := f32(pay, p+35), f32(pay, p+39)
		mag := math.Sqrt(float64(dx)*float64(dx) + float64(dy)*float64(dy) + float64(dz)*float64(dz))
		if !validWorldPos(ox, oy, oz) || !(mag >= 0.95 && mag <= 1.05) || !(da > 0.01 && da <= 300) {
			p++
			continue
		}
		has50 := p+50 <= len(pay) && bytes.Equal(pay[p+47:p+50], rayTrailer)
		has66 := !has50 && p+66 <= len(pay) && bytes.Equal(pay[p+63:p+66], rayTrailer)
		inv := float32(1.0 / mag)
		// The second distance ends on the impact decal (80 % within 0.3 m in
		// Y11S1 and Y11S3); the first one, usually longer, does not (12-14 %).
		dist := da
		if db > 0 && db <= 300 {
			dist = db
		}
		out = append(out, BulletRay{
			Origin:  [3]float32{ox, oy, oz},
			Dir:     [3]float32{dx * inv, dy * inv, dz * inv},
			DistM:   dist,
			RangeM:  da,
			ImpactM: db,
			Wide66:  has66,
		})
		p += rayLen
	}
	return out
}

// ============================================================================
// Rappel Rope Entity Updates (archetype 0x005A2312A2FC)
// ============================================================================

// RappelRopeArchetype is the SPAWN archetype UID of the attacker rappel rope entity.
const RappelRopeArchetype uint64 = 0x005A2312A2FC

// RopePoint is one physics sub-step vertex from a rappel rope 0x40 / 0xC0 polyline.
// W encodes the vertex role: 0=roof anchor, 1=roof lip (rope top), 3=operator harness
// (rope bottom), 2/4=rope released.
type RopePoint struct {
	Pos [3]float32
	W   float32
}

// RoleName returns the semantic role of RopePoint.W.
func (r RopePoint) RoleName() string {
	switch int(math.Round(float64(r.W))) {
	case 0:
		return "anchor"
	case 1:
		return "roof_lip"
	case 3:
		return "harness"
	case 2, 4:
		return "released"
	default:
		return "unknown"
	}
}

// DecodeRopeUpdate decodes either a roof anchor (M=0x80, S=0x01) or physics polyline
// (M=0x40 / M=0xC0) from a rappel rope entity's 0xFE857360 update payload.
func DecodeRopeUpdate(pay []byte) (isAnchor bool, anchor [3]float32, pts []RopePoint, ok bool) {
	if len(pay) < 18 || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857360 {
		return false, [3]float32{}, nil, false
	}
	if pay[4] == 0x80 && pay[5] == 0x01 && len(pay) >= 18 {
		x, y, z := f32(pay, 6), f32(pay, 10), f32(pay, 14)
		if validWorldPos(x, y, z) {
			return true, [3]float32{x, y, z}, nil, true
		}
		return false, [3]float32{}, nil, false
	}
	var p int
	switch pay[4] {
	case 0x40:
		p = 5
	case 0xC0:
		// Transform group before 0x40 polyline.
		if len(pay) < 6 {
			return false, [3]float32{}, nil, false
		}
		sb := pay[5]
		p = 6
		if sb&1 != 0 {
			p += 16
		}
		if sb&2 != 0 {
			p += 16
		}
		if sb&4 != 0 {
			p++
		}
		if sb&8 != 0 {
			p += 2
		}
	default:
		return false, [3]float32{}, nil, false
	}
	if p+4 > len(pay) {
		return false, [3]float32{}, nil, false
	}
	n := int(binary.LittleEndian.Uint32(pay[p:]))
	p += 4
	if n <= 0 || n > 64 || p+n*16 != len(pay) {
		return false, [3]float32{}, nil, false
	}
	pts = make([]RopePoint, n)
	for i := 0; i < n; i++ {
		pts[i] = RopePoint{
			Pos: [3]float32{f32(pay, p), f32(pay, p+4), f32(pay, p+8)},
			W:   f32(pay, p+12),
		}
		p += 16
	}
	return false, [3]float32{}, pts, true
}

// Season code-version thresholds (header "code" integer) for cross-season layout shifts.
const (
	CodeY8S2  = 7600000
	CodeY8S4  = 7950000
	CodeY9S1  = 8200000
	CodeY9S4  = 8700000
	CodeY10S1 = 8900000
	CodeY10S4 = 9400000
	CodeY11S2 = 9700000
	CodeY11S3 = 9870000
	CodeY11S4 = 10035000
)

var postA5Marker = []byte{0x01, 0xA5, 0xF3, 0xB2, 0xA5, 0x01, 0x00, 0x00, 0x00}

func readUnitQuat(b []byte, off int) ([4]float32, bool) {
	if off < 0 || off+16 > len(b) {
		return [4]float32{}, false
	}
	qx, qy, qz, qw := f32(b, off), f32(b, off+4), f32(b, off+8), f32(b, off+12)
	for _, v := range [4]float32{qx, qy, qz, qw} {
		if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
			return [4]float32{}, false
		}
	}
	m2 := float64(qx)*float64(qx) + float64(qy)*float64(qy) + float64(qz)*float64(qz) + float64(qw)*float64(qw)
	if m2 < 0.90 || m2 > 1.10 {
		return [4]float32{}, false
	}
	inv := float32(1.0 / math.Sqrt(m2))
	return [4]float32{qx * inv, qy * inv, qz * inv, qw * inv}, true
}

// AimOrientation is the world-space aim quaternion and projected yaw/pitch (deg)
// extracted from a player 0xFE857360 update across Y8S1-Y11S4 layouts.
type AimOrientation struct {
	Quat     [4]float32
	YawDeg   float64
	PitchDeg float64
}

// DecodeAimQuat extracts the player aim quaternion across Y8 (<Y9S1), Y9S1-Y9S3,
// Y9S4, and Y10S1+ (with optional 0xA5B2F3A5 camera-item prefix).
// xformEnd is the byte offset immediately after the transform group (6 if absent),
// and animEnd is the byte offset immediately after the animation blob (-1 if absent).
func DecodeAimQuat(pay []byte, codeVer, xformEnd, animEnd int) (AimOrientation, bool) {
	if len(pay) < 6 || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857360 {
		return AimOrientation{}, false
	}
	fl := binary.LittleEndian.Uint16(pay[4:6])
	var q [4]float32
	var ok bool
	switch {
	case codeVer > 0 && codeVer < CodeY9S1:
		if fl&0x0080 != 0 {
			if xformEnd+18 <= len(pay) && binary.LittleEndian.Uint16(pay[xformEnd:])&0x0002 != 0 {
				q, ok = readUnitQuat(pay, xformEnd+2)
			}
		} else if xformEnd+17 <= len(pay) && pay[xformEnd] == 0 {
			q, ok = readUnitQuat(pay, xformEnd+1)
		}
	case codeVer > 0 && codeVer < CodeY9S4:
		if fl&0x0080 != 0 {
			if xformEnd+20 <= len(pay) && binary.LittleEndian.Uint32(pay[xformEnd:])&0x0002 != 0 {
				q, ok = readUnitQuat(pay, xformEnd+4)
			}
		} else if xformEnd+19 <= len(pay) && pay[xformEnd] == 0 && pay[xformEnd+1] == 0 && pay[xformEnd+2] == 0 {
			q, ok = readUnitQuat(pay, xformEnd+3)
		}
	case codeVer > 0 && codeVer < CodeY10S1:
		if animEnd >= 0 && animEnd+21 <= len(pay) && pay[animEnd] == 0 {
			if binary.LittleEndian.Uint32(pay[animEnd+1:])&0x0002 != 0 {
				q, ok = readUnitQuat(pay, animEnd+5)
			}
		}
	default:
		if animEnd >= 0 && animEnd < len(pay) {
			post := pay[animEnd:]
			po := 0
			if len(post) >= 13 && bytes.Equal(post[:9], postA5Marker) {
				po = 13
			}
			if po+20 <= len(post) {
				sf := binary.LittleEndian.Uint32(post[po:])
				if sf&0x0002 != 0 && sf&0x0001 == 0 {
					q, ok = readUnitQuat(pay, animEnd+po+4)
				}
			}
		}
	}
	if !ok {
		return AimOrientation{}, false
	}
	return QuatAim(q)
}

// SpawnHeader holds the cross-season header fields decoded from an EntityChannel
// 0xFE857361 or 0xFE857362 creation payload (including the 4-byte archetype).
type SpawnHeader struct {
	HasPos       bool
	Pos          [3]float32
	HasQuat      bool
	Quat         [4]float32
	Components   []uint32
	ArchetypeUID uint64
}

// DecodeSpawnHeader parses a SPAWN (0xFE857361 / 0xFE857362) header across
// Y8 (<Y9S1), Y9S1-Y10S3, and Y10S4+ offset layouts.
func DecodeSpawnHeader(pay []byte, codeVer int) (SpawnHeader, bool) {
	if len(pay) < 65 {
		return SpawnHeader{}, false
	}
	mg := binary.LittleEndian.Uint32(pay[:4])
	if mg != 0xFE857361 && mg != 0xFE857362 {
		return SpawnHeader{}, false
	}
	if codeVer > 0 && codeVer < CodeY9S1 {
		if pay[48] > 1 {
			return SpawnHeader{}, false
		}
		q, ok := readUnitQuat(pay, 32)
		if !ok {
			return SpawnHeader{}, false
		}
		px, py, pz := f32(pay, 20), f32(pay, 24), f32(pay, 28)
		subCnt := int(binary.LittleEndian.Uint32(pay[57:]))
		if subCnt < 0 || subCnt > 32 {
			return SpawnHeader{}, false
		}
		off := 61 + subCnt*8
		if off+4 > len(pay) {
			return SpawnHeader{}, false
		}
		cc := int(binary.LittleEndian.Uint32(pay[off:]))
		off += 4
		if cc < 0 || cc > 24 || off+cc*4+8 > len(pay) {
			return SpawnHeader{}, false
		}
		comps := make([]uint32, cc)
		for i := 0; i < cc; i++ {
			comps[i] = binary.LittleEndian.Uint32(pay[off+i*4:])
		}
		return SpawnHeader{
			HasPos:       validWorldPos(px, py, pz),
			Pos:          [3]float32{px, py, pz},
			HasQuat:      true,
			Quat:         q,
			Components:   comps,
			ArchetypeUID: binary.LittleEndian.Uint64(pay[off+cc*4:]),
		}, true
	}

	px, py, pz := f32(pay, 16), f32(pay, 20), f32(pay, 24)
	qOff1, qOff2 := 28, 32
	pOffs := [2]int{44, 48}
	if codeVer > 0 && codeVer < CodeY10S4 {
		qOff1, qOff2 = 32, 28
		pOffs = [2]int{48, 44}
	}
	q, hasQ := readUnitQuat(pay, qOff1)
	if !hasQ {
		q, hasQ = readUnitQuat(pay, qOff2)
	}
	for _, poff := range pOffs {
		coff := poff + 9
		if coff+4 > len(pay) {
			continue
		}
		cc := int(binary.LittleEndian.Uint32(pay[coff:]))
		off := coff + 4
		if cc >= 0 && cc <= 24 && off+cc*4+8 <= len(pay) {
			comps := make([]uint32, cc)
			for i := 0; i < cc; i++ {
				comps[i] = binary.LittleEndian.Uint32(pay[off+i*4:])
			}
			return SpawnHeader{
				HasPos:       validWorldPos(px, py, pz),
				Pos:          [3]float32{px, py, pz},
				HasQuat:      hasQ,
				Quat:         q,
				Components:   comps,
				ArchetypeUID: binary.LittleEndian.Uint64(pay[off+cc*4:]),
			}, true
		}
	}
	return SpawnHeader{}, false
}

// WeaponAttachments holds the attachment and finish UIDs extracted from a Y10S4+
// weapon SPAWN (0xFE857361) loadout pair table.
type WeaponAttachments struct {
	WeaponRowUID        uint64
	SightUID            uint64
	BarrelUID           uint64
	GripUID             uint64
	UnderbarrelUID      uint64
	MagazineUID         uint64
	WeaponSkinUID       uint64
	AttachmentFinishUID uint64 // slot key 0x33E7DDEF
	CharmUID            uint64
	ParametersUID       uint64
	WeaponSetUID        uint64
	RawSlots            map[uint32]uint64
}

// DecodeWeaponAttachments reads the Y10S4+ weapon-create (0xFE857361) attachment table.
func DecodeWeaponAttachments(pay []byte) (WeaponAttachments, bool) {
	if len(pay) < 73 || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857361 {
		return WeaponAttachments{}, false
	}
	comps := int(binary.LittleEndian.Uint32(pay[53:]))
	if comps < 0 || comps > 32 {
		return WeaponAttachments{}, false
	}
	archOff := 57 + 4*comps
	if archOff+16 > len(pay) {
		return WeaponAttachments{}, false
	}
	cnt := int(binary.LittleEndian.Uint32(pay[archOff+12:]))
	start := archOff + 16
	if cnt <= 0 || cnt > (len(pay)-start)/16 {
		return WeaponAttachments{}, false
	}
	out := WeaponAttachments{
		WeaponRowUID: binary.LittleEndian.Uint64(pay[archOff:]),
		RawSlots:     make(map[uint32]uint64, cnt),
	}
	found := false
	for i := 0; i < cnt; i++ {
		off := start + i*16
		uid := binary.LittleEndian.Uint64(pay[off:])
		tag := binary.LittleEndian.Uint32(pay[off+8:])
		out.RawSlots[tag] = uid
		switch tag {
		case 0x486B73A0:
			out.SightUID, found = uid, true
		case 0x9DCD3281:
			out.BarrelUID, found = uid, true
		case 0x94C8A274:
			out.GripUID, found = uid, true
		case 0x6490DD28:
			out.UnderbarrelUID, found = uid, true
		case 0xCEFA4DB2:
			out.MagazineUID, found = uid, true
		case 0x02302D3D:
			out.WeaponSkinUID, found = uid, true
		case 0x33E7DDEF:
			out.AttachmentFinishUID, found = uid, true
		case 0x40FCADEE:
			out.CharmUID, found = uid, true
		case 0x49CE4B2E:
			out.ParametersUID, found = uid, true
		case 0xAF5106DC:
			out.WeaponSetUID, found = uid, true
		}
	}
	if !found {
		return WeaponAttachments{}, false
	}
	return out, true
}

// CharacterCosmetics holds the cosmetic slot UIDs extracted from a Y10S4+
// character SPAWN (0xFE857361) loadout pair table.
type CharacterCosmetics struct {
	OperatorUID       uint64
	HeadgearUID       uint64 // 0xC3CEE486 (Headgear)
	UniformUID        uint64 // 0x3991402B (Uniform)
	GadgetSkinUID     uint64 // 0x57606B10 (elite gadget skin)
	CardBackgroundUID uint64 // 0x4EEE953C (OperatorCardBackground)
	CelebrationUID    uint64 // 0x76F16CA7 (MVPData)
	CardPortraitUID   uint64 // 0xBAAD6C77 (OperatorCardPortrait)
	RawSlots          map[uint32]uint64
}

// DecodeCharacterCosmetics reads the Y10S4+ character-create (0xFE857361) cosmetic slots.
func DecodeCharacterCosmetics(pay []byte) (CharacterCosmetics, bool) {
	if len(pay) < 73 || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857361 {
		return CharacterCosmetics{}, false
	}
	comps := int(binary.LittleEndian.Uint32(pay[53:]))
	if comps < 0 || comps > 32 {
		return CharacterCosmetics{}, false
	}
	archOff := 57 + 4*comps
	if archOff+16 > len(pay) {
		return CharacterCosmetics{}, false
	}
	cnt := int(binary.LittleEndian.Uint32(pay[archOff+12:]))
	start := archOff + 16
	if cnt <= 0 || cnt > 64 || cnt > (len(pay)-start)/16 {
		return CharacterCosmetics{}, false
	}
	out := CharacterCosmetics{
		OperatorUID: binary.LittleEndian.Uint64(pay[archOff:]),
		RawSlots:    make(map[uint32]uint64, cnt),
	}
	hasHead, hasUni := false, false
	for i := 0; i < cnt; i++ {
		off := start + i*16
		uid := binary.LittleEndian.Uint64(pay[off:])
		tag := binary.LittleEndian.Uint32(pay[off+8:])
		out.RawSlots[tag] = uid
		switch tag {
		case 0xC3CEE486:
			out.HeadgearUID, hasHead = uid, true
		case 0x3991402B:
			out.UniformUID, hasUni = uid, true
		case 0x57606B10:
			out.GadgetSkinUID = uid
		case 0x4EEE953C:
			out.CardBackgroundUID = uid
		case 0x76F16CA7:
			out.CelebrationUID = uid
		case 0xBAAD6C77:
			out.CardPortraitUID = uid
		}
	}
	if !hasHead || !hasUni {
		return CharacterCosmetics{}, false
	}
	return out, true
}

// DecodeRealBlastHolesLegacy handles older Y8/Y9 single-group RealBlast updates
// delimited by 0xFFFFFFFF followed by [u32 count][count x 40 B].
func DecodeRealBlastHolesLegacy(pay []byte) ([]RealBlastHole, bool) {
	if len(pay) < 150 || binary.LittleEndian.Uint32(pay[:4]) != 0xFE857360 {
		return nil, false
	}
	endSearch := 185
	if len(pay)-8 < endSearch {
		endSearch = len(pay) - 8
	}
	if endSearch <= 90 {
		return nil, false
	}
	rel := bytes.Index(pay[90:endSearch], []byte{0xFF, 0xFF, 0xFF, 0xFF})
	if rel < 0 {
		return nil, false
	}
	posFF := 90 + rel
	hcnt := int(binary.LittleEndian.Uint32(pay[posFF+4:]))
	if hcnt <= 0 || hcnt > 128 || posFF+8+hcnt*40 != len(pay) {
		return nil, false
	}
	base := posFF + 8
	holes := make([]RealBlastHole, 0, hcnt)
	for k := 0; k < hcnt; k++ {
		hb := base + k*40
		hx, hy, hz := f32(pay, hb), f32(pay, hb+4), f32(pay, hb+8)
		rbFlag := f32(pay, hb+12)
		rdx, rdy, rdz := f32(pay, hb+16), f32(pay, hb+20), f32(pay, hb+24)
		htype := binary.LittleEndian.Uint32(pay[hb+32:])
		hscale := f32(pay, hb+36)
		if !validWorldPos(hx, hy, hz) || math.Abs(float64(hx)) > 60 || math.Abs(float64(hy)) > 60 || math.Abs(float64(hz)) > 60 {
			continue
		}
		if math.IsNaN(float64(hscale)) || hscale < 0 || hscale > 10 {
			hscale = 0
		}
		holes = append(holes, RealBlastHole{
			Pos:      [3]float32{hx, hy, hz},
			RBFlag:   rbFlag,
			Dir:      [3]float32{rdx, rdy, rdz},
			HoleType: htype,
			Scale:    hscale,
		})
	}
	return holes, len(holes) > 0
}
