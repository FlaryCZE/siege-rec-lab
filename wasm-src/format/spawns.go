package format

// Component hashes of a SPAWN (H-235). The meaning is deduced from the entities
// that have them in 79 Y11S1 and 47 Y11S3 rounds.
const (
	ClassPlayer    uint32 = 0x8FC28A7A // characters, and everything a player drives
	ClassWeapon    uint32 = 0xF8017953 // last component of the weapons in hand
	CompDriven     uint32 = 0x00F6E547 // drones and other driven machines
	CompObservable uint32 = 0x725A7F58 // has a camera a player can look through
	CompThrown     uint32 = 0x16F69084 // thrown or launched
	CompPlaced     uint32 = 0x9A86604C // put down by a player
	CompHeld       uint32 = 0xF7D56BD9 // carried by a character
)

// Loadout keys of a player SPAWN (H-101, H-210): CRC32 of the slot name.
const (
	SlotPrimaryWeapon   uint32 = 0xC2CFDC64
	SlotSecondaryWeapon uint32 = 0x70D8A5B4
	SlotPrimaryGadget   uint32 = 0x1DA32C08
	SlotSecondaryGadget uint32 = 0xAFB455D8
)

// EntitySpawn is one entity created by EntityChannel (0x61, or 0x62 for the
// entities that are part of the map, which have no archetype).
type EntitySpawn struct {
	Tick         int // -1 for the prelude
	EndTick      int // tick of the removal (0x63), only if Removed
	Removed      bool
	Ref          uint64
	ArchetypeUID uint64
	Class        uint32            // last component, 0 if none
	Components   []uint32          // in file order
	Attached     bool              // created with a parent: its positions are relative
	Slots        map[uint32]uint64 // key -> value table (H-210), nil if not read exactly
}

// EntitySpawns returns the entities in order of creation.
func EntitySpawns(b []byte, f *File) []EntitySpawn {
	var out []EntitySpawn
	live := map[uint64]int{}
	WalkEntities(b, f, func(r EntityRecord) {
		switch r.Kind {
		case 0x61, 0x62:
			if h, ok := DecodeSpawnHeader(r.Payload, 0); ok {
				s := EntitySpawn{Tick: r.Tick, Ref: r.Ref, ArchetypeUID: h.ArchetypeUID, Components: h.Components, Attached: r.Payload[44] != 0, Slots: spawnSlots(r.Payload)}
				if k := len(h.Components); k > 0 {
					s.Class = h.Components[k-1]
				}
				live[r.Ref] = len(out)
				out = append(out, s)
			}
		case 0x63:
			if i, ok := live[r.Ref]; ok {
				out[i].EndTick, out[i].Removed = r.Tick, true
				delete(live, r.Ref)
			}
		}
	})
	return out
}

// spawnSlots reads the key table of a SPAWN, exact to the last byte (H-210):
// [u32 n][n x hash][u64 asset][u32 0][u32 m][m x (u64 value, u32 key, u32 category)][17 B].
func spawnSlots(pay []byte) map[uint32]uint64 {
	c := &cursor{b: pay, p: 53, e: len(pay)}
	n := int(c.u32())
	if c.bad || n > 24 {
		return nil
	}
	c.bytes(4*n + 12)
	m := int(c.u32())
	if c.bad || m == 0 || c.p+16*m+17 != len(pay) {
		return nil
	}
	out := make(map[uint32]uint64, m)
	for i := 0; i < m; i++ {
		v := c.u64()
		k := c.u32()
		c.u32()
		if _, dup := out[k]; !dup {
			out[k] = v
		}
	}
	return out
}
