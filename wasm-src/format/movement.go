package format

import (
	"encoding/binary"
	"math"
)

// PlayerSample is one position and / or aim write of a player pawn.
type PlayerSample struct {
	Tick   int // -1 for the prelude
	Pawn   uint64
	HasPos bool
	Pos    [3]float32 // metres, world axes, Z up (H-201)
	HasAim bool
	Yaw    float64 // degrees, 0 = +X, counter-clockwise (H-209)
	Pitch  float64 // degrees, positive = up
}

// playerListItemSize is the payload size of each list item type (H-204).
var playerListItemSize = map[int]int{0x00: 36, 0x04: 36, 0x03: 18, 0x07: 18, 0x0B: 22}

// PlayerSamples returns, in file order, the positions (transform group, H-201 /
// H-202) and the aim quaternions (D group bit 1, H-209) written by the
// EntityChannel updates of the given pawns (see PawnsByAccount).
//
// A value is returned only when every group before it reads without error.
// Positions are raw and unfiltered. On 79 Y11S1 rounds (1 587 261 positions) no
// two consecutive positions of a pawn are more than 3 m apart and no placeholder
// position was seen: points near (0,0) are real.
func PlayerSamples(b []byte, f *File, pawns map[uint64]bool) []PlayerSample {
	var out []PlayerSample
	WalkEntities(b, f, func(r EntityRecord) {
		if r.Kind != 0x60 || !pawns[r.Ref] {
			return
		}
		if s, ok := playerUpdate(r.Payload, 4, len(r.Payload)); ok {
			s.Tick, s.Pawn = r.Tick, r.Ref
			out = append(out, s)
		}
	})
	return out
}

// playerUpdate reads an update body [M u8] + groups 0x80, 0x40, 0x20, 0x10, 0x08.
func playerUpdate(b []byte, p, e int) (s PlayerSample, ok bool) {
	c := &cursor{b: b, p: p, e: e}
	m := c.u8()
	if c.bad || m&0x03 != 0 {
		return s, false
	}
	if m&0x80 != 0 {
		t := readTransform(c)
		if c.bad {
			return s, false
		}
		s.Pos, s.HasPos = t.Pos, t.HasPos
	}
	if m&0x08 != 0 {
		if m&0x40 != 0 {
			c.bytes(12)
		}
		if m&0x20 != 0 {
			skipPlayerLists(c)
		}
		if m&0x10 != 0 {
			skipPlayerPacket(c)
		}
		if mask := c.u32(); !c.bad && mask&2 != 0 && c.need(16) {
			if q, unit := readUnitQuat(b, c.p); unit {
				s.Yaw, s.Pitch = quatAngles(q)
				s.HasAim = true
			}
		}
	}
	return s, s.HasPos || s.HasAim
}

// skipPlayerLists skips the list group (H-203).
func skipPlayerLists(c *cursor) {
	n := c.u8()
	for i := 0; i < n && !c.bad; i++ {
		c.bytes(3)
		k := c.u8()
		for j := 0; j < k && !c.bad; j++ {
			t := c.u8()
			c.u32()
			size, known := playerListItemSize[t]
			if !known {
				c.bad = true
				return
			}
			c.bytes(size)
		}
		c.bytes(2)
	}
}

// skipPlayerPacket skips the P packet (H-206, H-231, H-233).
func skipPlayerPacket(c *cursor) {
	s := c.u8()
	if s&^0x1F != 0 {
		c.bad = true
		return
	}
	if s&1 != 0 {
		c.u8()
	}
	if s&2 != 0 {
		c.bytes(8 * c.u8())
	}
	if s&4 != 0 {
		if v := c.bytes(2); v != nil {
			c.bytes(int(binary.LittleEndian.Uint16(v)))
		}
	}
	if s&8 != 0 {
		c.bytes(12 * c.u8())
	}
	if s&16 != 0 {
		c.bytes(15 * c.u8())
	}
}

// quatAngles returns the yaw and pitch of the forward vector rotate((0,1,0), q).
func quatAngles(q [4]float32) (yaw, pitch float64) {
	x, y, z, w := float64(q[0]), float64(q[1]), float64(q[2]), float64(q[3])
	fx := 2 * (x*y - w*z)
	fy := 1 - 2*(x*x+z*z)
	fz := math.Max(-1, math.Min(1, 2*(y*z+w*x)))
	if math.Abs(fx)+math.Abs(fy) > 1e-4 {
		yaw = math.Atan2(fy, fx) * 180 / math.Pi
	}
	return yaw, math.Asin(fz) * 180 / math.Pi
}

// EntityChannel record archetypes (u32 0xFE8573xx).
const (
	ArchUpdate  uint32 = 0xFE857360 // FC-UPDATE: [M u8] + groups
	ArchSpawn   uint32 = 0xFE857361 // SPAWN entity creation
	ArchObj62   uint32 = 0xFE857362 // SPAWN-like body + trailing transform
	ArchDestroy uint32 = 0xFE857363 // entity destruction (no body)
)

// Entity class hashes (final hash of the SPAWN class chain, H-210).
const (
	ClassPlayerHash uint32 = 0x8FC28A7A // player pawn (SPAWN 494 Y11S1 / 478 Y11S4)
	ClassWeaponHash uint32 = 0xF8017953 // weapon (SPAWN 266/262 Y11S1 / 250/234 Y11S4)
	ClassDroneHash  uint32 = 0x16F69084 // drone (SPAWN 154)
	ClassHeldHash   uint32 = 0x24A9CE56 // held weapon / prop carrier (SPAWN 98)
)

const (
	spawnSizePlayerY11S1 = 494
	spawnSizePlayerY11S4 = 478
)

// SpawnTransform describes one EntityChannel creation record (0xFE857361 or 0xFE857362).
type SpawnTransform struct {
	Tick         int // -1 for prelude block, otherwise section entry tick
	EntityRef    uint64
	ParentRef    uint64
	ArchetypeUID uint64
	ClassHash    uint32 // last hash in the SPAWN class chain (0 if empty)
	BodySize     int    // record size field (includes 4-byte 0xFE85736x archetype)
	HasPos       bool
	Pos          [3]float32
	HasQuat      bool
	Quat         [4]float32
}

// MovementSample is one decoded transform, aim, and/or posture update for an
// EntityChannel entity at Tick (-1 for prelude creation).
type MovementSample struct {
	Tick       int
	EntityRef  uint64
	IsSpawn    bool
	HasPos     bool
	Pos        [3]float32
	HasQuat    bool
	Quat       [4]float32
	HasAim     bool
	Aim        AimOrientation // world-space aim quaternion + YawDeg + PitchDeg
	HasPosture bool
	Posture    ActorPosture // decoded stance, locomotion, lean, ADS, gait, pitch
	HasDead    bool
	Dead       bool // player anim-blob death marker (0 -> 1 at death)
	HasHit     bool
	LastHit    HitInfo // latched last-hit telemetry (non-lethal and lethal hits)
}

// QuatAim normalizes a unit quaternion (x, y, z, w) and projects R6 Siege's
// local +Y forward axis into world-space yaw and pitch (degrees).
func QuatAim(q [4]float32) (AimOrientation, bool) {
	qx, qy, qz, qw := float64(q[0]), float64(q[1]), float64(q[2]), float64(q[3])
	for _, v := range [4]float64{qx, qy, qz, qw} {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return AimOrientation{}, false
		}
	}
	m2 := qx*qx + qy*qy + qz*qz + qw*qw
	if m2 < 0.90 || m2 > 1.10 {
		return AimOrientation{}, false
	}
	inv := 1.0 / math.Sqrt(m2)
	qx, qy, qz, qw = qx*inv, qy*inv, qz*inv, qw*inv
	fx := 2.0 * (qx*qy - qw*qz)
	fy := 1.0 - 2.0*(qx*qx+qz*qz)
	fz := 2.0 * (qy*qz + qw*qx)
	if fz < -1 {
		fz = -1
	} else if fz > 1 {
		fz = 1
	}
	pitch := math.Asin(fz) * 180.0 / math.Pi
	yaw := 0.0
	if math.Abs(fx)+math.Abs(fy) > 1e-4 {
		yaw = math.Atan2(fy, fx) * 180.0 / math.Pi
	}
	return AimOrientation{
		Quat:     [4]float32{float32(qx), float32(qy), float32(qz), float32(qw)},
		YawDeg:   yaw,
		PitchDeg: pitch,
	}, true
}

// walkEntityRecords visits every record of an EntityChannel payload (or prelude
// block) that parses strictly as [u16 n] + n x [ref u64][size u32][0xFE8573xx][body].
func walkEntityRecords(b []byte, p, e int, fn func(ref uint64, arch uint32, pay []byte)) bool {
	if p+2 > e {
		return false
	}
	n := int(binary.LittleEndian.Uint16(b[p:]))
	q := p + 2
	// Validate framing before invoking callbacks so non-EntityChannel prelude blocks are ignored cleanly.
	check := q
	for i := 0; i < n; i++ {
		if check+16 > e {
			return false
		}
		size := int(binary.LittleEndian.Uint32(b[check+8:]))
		arch := binary.LittleEndian.Uint32(b[check+12:])
		if arch&0xFFFFFF00 != 0xFE857300 || size < 4 || check+12+size > e {
			return false
		}
		check += 12 + size
	}
	if check != e {
		return false
	}
	for i := 0; i < n; i++ {
		ref := binary.LittleEndian.Uint64(b[q:])
		size := int(binary.LittleEndian.Uint32(b[q+8:]))
		arch := binary.LittleEndian.Uint32(b[q+12:])
		fn(ref, arch, b[q+12:q+12+size])
		q += 12 + size
	}
	return true
}

// parseSpawnSummary extracts parent ref, class hash, archetype UID, pos, quat
// from a 0xFE857361 or 0xFE857362 payload (starting at the 4-byte archetype).
func parseSpawnSummary(pay []byte, tick int, ref uint64) (SpawnTransform, bool) {
	hdr, ok := DecodeSpawnHeader(pay, 0)
	if !ok {
		return SpawnTransform{}, false
	}
	sp := SpawnTransform{
		Tick:         tick,
		EntityRef:    ref,
		ArchetypeUID: hdr.ArchetypeUID,
		BodySize:     len(pay),
		HasPos:       hdr.HasPos,
		Pos:          hdr.Pos,
		HasQuat:      hdr.HasQuat,
		Quat:         hdr.Quat,
	}
	if len(hdr.Components) > 0 {
		sp.ClassHash = hdr.Components[len(hdr.Components)-1]
	}
	// Parent ref sits at pay[45:53] in Y10S4+ (body +41..+49) when components count is at pay[53:57].
	if len(pay) >= 57 {
		cc := int(binary.LittleEndian.Uint32(pay[53:]))
		if cc == len(hdr.Components) && 57+cc*4+8 <= len(pay) &&
			binary.LittleEndian.Uint64(pay[57+cc*4:]) == hdr.ArchetypeUID {
			sp.ParentRef = binary.LittleEndian.Uint64(pay[45:])
		}
	}
	// Archetype 0xFE857362 appends a trailing Transform group after the 17-byte tail.
	if binary.LittleEndian.Uint32(pay[:4]) == ArchObj62 {
		if tailOff, ok := spawnTailEnd(pay); ok && tailOff < len(pay) {
			if tp, tq, hasP, hasQ, _, ok := parseTransformGroup(pay, tailOff); ok {
				if hasP {
					sp.HasPos, sp.Pos = true, tp
				}
				if hasQ {
					sp.HasQuat, sp.Quat = true, tq
				}
			}
		}
	}
	return sp, true
}

func spawnTailEnd(pay []byte) (int, bool) {
	if len(pay) < 57 {
		return 0, false
	}
	n := int(binary.LittleEndian.Uint32(pay[53:]))
	if n < 0 || n > 64 {
		return 0, false
	}
	q := 57 + 4*n + 8 + 4
	if q+4 > len(pay) {
		return 0, false
	}
	m := int(binary.LittleEndian.Uint32(pay[q:]))
	if m < 0 || m > (len(pay)-(q+4))/16 {
		return 0, false
	}
	end := q + 4 + 16*m + 17
	if end > len(pay) {
		return 0, false
	}
	return end, true
}

// SpawnTransforms returns every 0xFE857361 / 0xFE857362 creation record across
// the prelude blocks (Tick == -1) and EntityChannel section entries, with the
// spawn position, quaternion and parent. EntitySpawns (spawns.go) gives the
// component list, slots and removal tick of the same records.
func SpawnTransforms(b []byte, f *File) []SpawnTransform {
	if f == nil || f.Section(EntityChannel) == nil {
		return nil
	}
	var out []SpawnTransform
	visit := func(tick int, p, e int) {
		walkEntityRecords(b, p, e, func(ref uint64, arch uint32, pay []byte) {
			if arch != ArchSpawn && arch != ArchObj62 {
				return
			}
			if sp, ok := parseSpawnSummary(pay, tick, ref); ok {
				out = append(out, sp)
			}
		})
	}
	for _, bl := range f.Blocks {
		if bl.Len > 0 {
			visit(preludeTick, bl.Off, bl.Off+bl.Len)
		}
	}
	sc := f.Section(EntityChannel)
	for _, en := range sc.Entries {
		if en.Len > 0 {
			visit(en.Tick, en.Off, en.Off+en.Len)
		}
	}
	return out
}

// PlayerMovement returns time-ordered movement, aim, and posture trajectories
// for every player pawn in the round, keyed by pawn EntityRef (matching
// HUDPlayer.Pawn from Players).
func PlayerMovement(b []byte, f *File) map[uint64][]MovementSample {
	if f == nil || f.Section(EntityChannel) == nil {
		return nil
	}
	playerSet := map[uint64]bool{}
	for _, sp := range SpawnTransforms(b, f) {
		if sp.ClassHash == ClassPlayerHash || sp.BodySize == spawnSizePlayerY11S1 || sp.BodySize == spawnSizePlayerY11S4 {
			playerSet[sp.EntityRef] = true
		}
	}
	// Also catch any player pawn whose SPAWN was not present (e.g. truncated prelude)
	// by checking for a recognized player animation blob in EntityChannel updates.
	if sc := f.Section(EntityChannel); sc != nil {
		for _, en := range sc.Entries {
			if en.Len == 0 {
				continue
			}
			walkEntityRecords(b, en.Off, en.Off+en.Len, func(ref uint64, arch uint32, pay []byte) {
				if arch != ArchUpdate || playerSet[ref] || len(pay) < 502 {
					return
				}
				if _, _, ok := DetectAnimBlob(pay); ok {
					playerSet[ref] = true
				}
			})
		}
	}
	if len(playerSet) == 0 {
		return nil
	}
	refs := make([]uint64, 0, len(playerSet))
	for ref := range playerSet {
		refs = append(refs, ref)
	}
	return EntityMovement(b, f, refs)
}

// EntityMovement returns time-ordered MovementSamples for the specified entity
// refs (or every entity that emits movement, aim, or posture when refs is empty).
//
// Samples come from SPAWN (0xFE857361 / 0xFE857362) initial transforms and
// FC-UPDATE (0xFE857360) transform (M&0x80), animation posture (M&0x10 S&0x04),
// player aim quaternion (M&0x08 bit 1), and drone camera orientation (M&0x20 bit 0).
func EntityMovement(b []byte, f *File, refs []uint64) map[uint64][]MovementSample {
	if f == nil || f.Section(EntityChannel) == nil {
		return nil
	}
	var filter map[uint64]bool
	if len(refs) > 0 {
		filter = make(map[uint64]bool, len(refs))
		for _, r := range refs {
			if r != 0 {
				filter[r] = true
			}
		}
		if len(filter) == 0 {
			return nil
		}
	}

	classByRef := map[uint64]uint32{}
	sizeByRef := map[uint64]int{}
	out := map[uint64][]MovementSample{}

	process := func(tick int, p, e int) {
		walkEntityRecords(b, p, e, func(ref uint64, arch uint32, pay []byte) {
			switch arch {
			case ArchSpawn, ArchObj62:
				sp, ok := parseSpawnSummary(pay, tick, ref)
				if !ok {
					return
				}
				if sp.ClassHash != 0 {
					classByRef[ref] = sp.ClassHash
				}
				sizeByRef[ref] = sp.BodySize
				if filter != nil && !filter[ref] {
					return
				}
				if sp.HasPos || sp.HasQuat {
					out[ref] = append(out[ref], MovementSample{
						Tick:      tick,
						EntityRef: ref,
						IsSpawn:   true,
						HasPos:    sp.HasPos,
						Pos:       sp.Pos,
						HasQuat:   sp.HasQuat,
						Quat:      sp.Quat,
					})
				}
			case ArchUpdate:
				if filter != nil && !filter[ref] {
					return
				}
				cls := classByRef[ref]
				sz := sizeByRef[ref]
				isPlayer := cls == ClassPlayerHash || sz == spawnSizePlayerY11S1 || sz == spawnSizePlayerY11S4
				isDrone := cls == ClassDroneHash
				if smp, ok := parseUpdateMovement(pay, tick, ref, isPlayer, isDrone); ok {
					out[ref] = append(out[ref], smp)
				}
			}
		})
	}

	for _, bl := range f.Blocks {
		if bl.Len > 0 {
			process(preludeTick, bl.Off, bl.Off+bl.Len)
		}
	}
	sc := f.Section(EntityChannel)
	for _, en := range sc.Entries {
		if en.Len > 0 {
			process(en.Tick, en.Off, en.Off+en.Len)
		}
	}
	return out
}

func parseTransformGroup(pay []byte, p int) (pos [3]float32, quat [4]float32, hasPos, hasQuat bool, next int, ok bool) {
	end := len(pay)
	if p >= end {
		return [3]float32{}, [4]float32{}, false, false, 0, false
	}
	sb := pay[p]
	p++
	if sb&0xE0 != 0 {
		return [3]float32{}, [4]float32{}, false, false, 0, false
	}
	if sb&1 != 0 {
		if p+16 > end {
			return [3]float32{}, [4]float32{}, false, false, 0, false
		}
		x, y, z := f32(pay, p), f32(pay, p+4), f32(pay, p+8)
		if validWorldPos(x, y, z) {
			pos = [3]float32{x, y, z}
			hasPos = true
		}
		p += 16
	}
	if sb&2 != 0 {
		if p+16 > end {
			return [3]float32{}, [4]float32{}, false, false, 0, false
		}
		if q, qok := readUnitQuat(pay, p); qok {
			quat = q
			hasQuat = true
		}
		p += 16
	}
	if sb&4 != 0 {
		if p+1 > end {
			return [3]float32{}, [4]float32{}, false, false, 0, false
		}
		p++
	}
	if sb&8 != 0 {
		if p+2 > end {
			return [3]float32{}, [4]float32{}, false, false, 0, false
		}
		p += 2
	}
	if sb&0x10 != 0 {
		if p >= end {
			return [3]float32{}, [4]float32{}, false, false, 0, false
		}
		cnt := int(pay[p])
		p++
		for i := 0; i < cnt; i++ {
			if p+4 > end {
				return [3]float32{}, [4]float32{}, false, false, 0, false
			}
			kind := binary.LittleEndian.Uint32(pay[p:])
			p += 4
			switch kind {
			case 0:
				if p+34 > end {
					return [3]float32{}, [4]float32{}, false, false, 0, false
				}
				a, b := pay[p+32], pay[p+33]
				p += 34
				if a == 1 && b == 0 {
					if p+64 > end {
						return [3]float32{}, [4]float32{}, false, false, 0, false
					}
					p += 64
				}
			case 1:
				if p+80 > end {
					return [3]float32{}, [4]float32{}, false, false, 0, false
				}
				p += 80
			case 2, 3:
			default:
				return [3]float32{}, [4]float32{}, false, false, 0, false
			}
		}
	}
	return pos, quat, hasPos, hasQuat, p, true
}

func skipListsGroup(pay []byte, p int) (int, bool) {
	end := len(pay)
	if p >= end {
		return 0, false
	}
	nl := int(pay[p])
	p++
	for i := 0; i < nl; i++ {
		if p+4 > end {
			return 0, false
		}
		cnt := int(pay[p+3])
		p += 4
		for k := 0; k < cnt; k++ {
			if p+5 > end {
				return 0, false
			}
			t := pay[p]
			p += 5
			var sz int
			switch t {
			case 0x00, 0x04:
				sz = 36
			case 0x03, 0x07:
				sz = 18
			case 0x0B:
				sz = 22
			default:
				return 0, false
			}
			if p+sz > end {
				return 0, false
			}
			p += sz
		}
		if p+2 > end {
			return 0, false
		}
		p += 2
	}
	return p, true
}

func parsePacketGroup(pay []byte, p int) (blob []byte, next int, ok bool) {
	end := len(pay)
	if p >= end {
		return nil, 0, false
	}
	sb := pay[p]
	p++
	// Normal P-packets use bits 0..4; initial full-snapshot packets set sb == 0xFF
	// with the same 5 payload subfields.
	if sb&^0x1F != 0 && sb != 0xFF {
		return nil, 0, false
	}
	if sb&1 != 0 {
		if p+1 > end {
			return nil, 0, false
		}
		p++
	}
	if sb&2 != 0 {
		if p >= end {
			return nil, 0, false
		}
		n := int(pay[p])
		p++
		if p+8*n > end {
			return nil, 0, false
		}
		p += 8 * n
	}
	if sb&4 != 0 {
		if p+2 > end {
			return nil, 0, false
		}
		l := int(binary.LittleEndian.Uint16(pay[p:]))
		p += 2
		if l != 0 {
			if l < 4 || p+l > end {
				return nil, 0, false
			}
			blob = pay[p : p+l]
			p += l
		}
	}
	if sb&8 != 0 {
		if p >= end {
			return nil, 0, false
		}
		n := int(pay[p])
		p++
		for i := 0; i < n; i++ {
			if p+12 > end || binary.LittleEndian.Uint32(pay[p+4:]) != 1 {
				return nil, 0, false
			}
			p += 12
		}
	}
	if sb&0x10 != 0 {
		if p >= end {
			return nil, 0, false
		}
		n := int(pay[p])
		p++
		if p+15*n > end {
			return nil, 0, false
		}
		p += 15 * n
	}
	return blob, p, true
}

func applyAnimBlob(smp *MovementSample, blob []byte) {
	pos, ok := DecodeActorPosture(blob)
	if !ok {
		return
	}
	smp.HasPosture = true
	smp.Posture = pos
	switch pos.SchemaHash {
	case 0x42D554AB, 0x1DA01F18:
		if len(blob) >= 12 {
			smp.HasDead = true
			smp.Dead = binary.LittleEndian.Uint32(blob[8:]) != 0
		}
	case 0x2405010A:
		if len(blob) >= 68 {
			smp.HasDead = true
			smp.Dead = binary.LittleEndian.Uint32(blob[64:]) == 6 && binary.LittleEndian.Uint32(blob[16:]) == 256
		}
	}
	if hi, hok := DecodeLastHit(blob); hok {
		smp.HasHit = true
		smp.LastHit = hi
	}
}

func parseUpdateMovement(pay []byte, tick int, ref uint64, isPlayer, isDrone bool) (MovementSample, bool) {
	if len(pay) < 5 || binary.LittleEndian.Uint32(pay[:4]) != ArchUpdate {
		return MovementSample{}, false
	}
	m := pay[4]
	if m&0x03 != 0 {
		return MovementSample{}, false
	}
	smp := MovementSample{Tick: tick, EntityRef: ref}
	p := 5
	end := len(pay)

	// M&0x80: Transform (common to every entity class).
	if m&0x80 != 0 {
		tp, tq, hasP, hasQ, next, ok := parseTransformGroup(pay, p)
		if !ok {
			return MovementSample{}, false
		}
		if hasP {
			smp.HasPos, smp.Pos = true, tp
		}
		if hasQ {
			smp.HasQuat, smp.Quat = true, tq
		}
		p = next
	}

	if isDrone {
		// M&0x40: 120-byte drone block (f32 60.0 at +9, XYZ at +95..+107).
		if m&0x40 != 0 {
			if p+120 <= end && binary.LittleEndian.Uint32(pay[p+9:]) == 0x42700000 {
				if !smp.HasPos {
					x, y, z := f32(pay, p+95), f32(pay, p+99), f32(pay, p+103)
					if validWorldPos(x, y, z) {
						smp.HasPos, smp.Pos = true, [3]float32{x, y, z}
					}
				}
				p += 120
			} else if _, next, ok := parsePacketGroup(pay, p); ok {
				p = next
			} else {
				return smp, smp.HasPos || smp.HasQuat
			}
		}
		// M&0x20: drone camera orientation quaternion at bit 0x01.
		if m&0x20 != 0 && p < end {
			dm := pay[p]
			if dm != 0 && dm&^0x2F == 0 && dm&0x01 != 0 && p+17 <= end {
				if q, qok := readUnitQuat(pay, p+1); qok {
					if ao, aok := QuatAim(q); aok {
						smp.HasAim, smp.Aim = true, ao
					}
				}
			}
		}
		return smp, smp.HasPos || smp.HasQuat || smp.HasAim
	}

	if !isPlayer {
		// Still check for a player anim blob in case this pawn's SPAWN was absent.
		if len(pay) >= 502 {
			if blob, _, ok := DetectAnimBlob(pay); ok {
				isPlayer = true
				applyAnimBlob(&smp, blob)
			}
		}
		if !isPlayer {
			return smp, smp.HasPos || smp.HasQuat
		}
	}

	// Player groups after M&0x80: M&0x40 (12 B), M&0x20 (Lists L), M&0x10 (P-packet), M&0x08 (Player D).
	walkOK := true
	if m&0x40 != 0 {
		if p+12 > end {
			walkOK = false
		} else {
			p += 12
		}
	}
	if walkOK && m&0x20 != 0 {
		next, ok := skipListsGroup(pay, p)
		if !ok {
			walkOK = false
		} else {
			p = next
		}
	}
	if walkOK && m&0x10 != 0 {
		blob, next, ok := parsePacketGroup(pay, p)
		if !ok {
			walkOK = false
		} else {
			if len(blob) > 0 && !smp.HasPosture {
				applyAnimBlob(&smp, blob)
			}
			p = next
		}
	}
	if walkOK && m&0x08 != 0 && p+4 <= end {
		mask := binary.LittleEndian.Uint32(pay[p:])
		dp := p + 4
		// Initial snapshot packets (e.g. mask=0x0004FFFF) carry bit 0 = [u16 n][n x u64] before bit 1.
		if mask&0x01 != 0 {
			if dp+2 <= end {
				n := int(binary.LittleEndian.Uint16(pay[dp:]))
				dp += 2 + 8*n
			} else {
				dp = end + 1
			}
		}
		if mask&0x02 != 0 && dp+16 <= end {
			if q, qok := readUnitQuat(pay, dp); qok {
				if ao, aok := QuatAim(q); aok {
					smp.HasAim, smp.Aim = true, ao
				}
			}
		}
	}
	if !smp.HasPosture && len(pay) >= 502 {
		if blob, _, ok := DetectAnimBlob(pay); ok {
			applyAnimBlob(&smp, blob)
		}
	}
	return smp, smp.HasPos || smp.HasQuat || smp.HasAim || smp.HasPosture
}
