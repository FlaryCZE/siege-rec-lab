package format

import "encoding/binary"

// Actions read in the Y11S3 player block 0x2405010A (pass 6, H-420 to H-437).
// Discovery on 22 rounds, blind validation on 25 others, confirmation on 144
// rounds of 10 more matches (100 players), all recorded by a spectator.
// Other seasons use other offsets: do not read their blocks with this file.

const (
	y11s3PlayerBlockHash = 0x2405010A
	y11s3PlayerBlockLen  = 722 // hash included
)

// Item ids with a special role (H-420, H-423, H-427). The other ids are gadgets
// and abilities, see ItemIcons.
const (
	ItemReinforcement uint32 = 207
	ItemDefuser       uint32 = 213
	ItemDrone         uint32 = 300
)

// ReloadPhase values (H-424). 0 = not reloading.
const (
	ReloadEmpty    uint32 = 1 // the magazine is empty (probable)
	ReloadPartial  uint32 = 2 // rounds left in the magazine
	ReloadShell    uint32 = 3 // shell by shell, loop (name probable)
	ReloadShellEnd uint32 = 5 // end of the shell loop (name probable)
)

// LocomotionRevive is the Locomotion value of both players of a revive (H-433).
const LocomotionRevive uint32 = 14

// PlayerActions holds what a Y11S3 player is doing at one update. "Validated"
// means at least 99 % on the 144 rounds and agreement on the 25 others; the rest
// is probable.
type PlayerActions struct {
	ItemCategory uint32 // +64: 1 throw, 7 drone launch, 8 place or deploy, 0 none
	ItemPhase    uint32 // +68: 1 take out, 2 hold, 3 release, 12 placing, 13 put away (3 validated for categories 1 and 7)
	ItemID       uint32 // +72: gadget, ability or drone being handled, 0 = none (validated)
	PickupID     uint32 // +96: object being picked up, or ItemDefuser while disabling it

	ObservationPhase uint32 // +104: 2 = looking through a drone or a camera (validated in this direction only), 1 raising, 3 lowering
	Hands            uint32 // +112: 2 reloading, 11 something other than a firearm in hand

	ReloadPhase    uint32  // +648: not 0 while reloading (validated), see the Reload constants
	ActionDuration float32 // +584: seconds, action of the held weapon; stale when the weapon is idle
	ShotPhase      uint32  // +604: alternates between 1 and 2, shot after shot
	SwapPhase      uint32  // +128: weapon swap, 1 putting away, 2 drawing

	WeaponClass uint32 // +428: fixed per weapon model (validated); 4 pistols, 7 shotguns, 8 DMRs
	FireMode    uint32 // +608: fixed per weapon model (validated); 0 automatic, 3 semi-automatic or pump (the name is probable)

	HasRappelled bool   // +520: true from the first rappel to the end of the round
	RappelState  uint32 // +32: 1 on rappel, 2 not on rappel but it was earlier (2 validated against Locomotion 12)
	RappelPhase  uint32 // +176: 9 not on rappel, 3 moving on the rope (both validated), 1 still

	Locomotion uint32  // +60: 6 dead, 7 DBNO, 12 rappel, 14 revive
	ReviveRole uint32  // +200: while Locomotion is 14, 0 = reviver, 3 or 4 = revived player
	MoveDir    float32 // +48: degrees, body yaw - heading, 0 = forward
}

// DecodeY11S3PlayerActions reads the actions from a player block as returned by
// DetectAnimBlob. ok is false for any other block.
func DecodeY11S3PlayerActions(blob []byte) (a PlayerActions, ok bool) {
	if len(blob) != y11s3PlayerBlockLen || binary.LittleEndian.Uint32(blob) != y11s3PlayerBlockHash {
		return a, false
	}
	// The documented offsets start after the hash.
	w := func(off int) uint32 { return binary.LittleEndian.Uint32(blob[4+off:]) }
	return PlayerActions{
		ItemCategory:     w(64),
		ItemPhase:        w(68),
		ItemID:           w(72),
		PickupID:         w(96),
		ObservationPhase: w(104),
		Hands:            w(112),
		ReloadPhase:      w(648),
		ActionDuration:   f32(blob, 4+584),
		ShotPhase:        w(604),
		SwapPhase:        w(128),
		WeaponClass:      w(428),
		FireMode:         w(608),
		HasRappelled:     blob[4+520] != 0, // the 3 upper bytes are not initialised
		RappelState:      w(32),
		RappelPhase:      w(176),
		Locomotion:       w(60),
		ReviveRole:       w(200),
		MoveDir:          f32(blob, 4+48),
	}, true
}

// Planting reports whether the player is planting the defuser (H-423: 88/88
// starts, 45/45 completed plants).
func (a PlayerActions) Planting() bool {
	return a.ItemCategory == 8 && a.ItemPhase == 12 && a.ItemID == ItemDefuser
}

// Disabling reports whether the player is disabling the planted defuser (H-432,
// probable: 11 complete cases). Checked on Y11S3 only: no Y11S4 round of H-447
// has a disable.
func (a PlayerActions) Disabling() bool {
	return a.Locomotion == 1 && a.PickupID == ItemDefuser
}

// ItemIcons gives the HUD SmallIcon id shown for an ItemID (H-420, 12 595/12 595
// actions). Two ids may share one icon.
var ItemIcons = map[uint32]uint64{
	100: 0x2687A303,
	101: 0x2687A308,
	102: 0x2687A328,
	104: 0x2687A30C,
	106: 0x2687A310,
	109: 0xEDD92EF5,
	112: 0x7A46018C1,
	115: 0x91D799F71,
	116: 0x58ABEFC5D,
	123: 0x91D799F05,
	128: 0xBA2D597C2,
	129: 0x258D9CFE5C,
	131: 0x2BDE20BF42,
	132: 0x1842301A48,
	133: 0x5A26C2A223,
	135: 0x5C50DC2CAD,
	200: 0x2687A31C,
	201: 0x2DC3BC7045,
	203: 0x2687A2FB,
	204: 0x58ABEFC39,
	205: 0x5376642ED0,
	206: 0x2687A2D7,
	209: 0x2687A2EF,
	212: 0x2687A330,
	219: 0x91D799EE1,
	223: 0x91D799F05,
	226: 0xBA2D59818,
	229: 0x3D3EE16B0D,
	230: 0x18423019DF,
	300: 0x78656C068,
	301: 0x2687A338,
	304: 0x431A1C3BCC,
	400: 0x2687A324,
	533: 0x1842301C1E,
	535: 0x1842301C5F,
	544: 0x55F7735C64,
	545: 0x577539D32B,
	554: 0x5997BC4C5E,
	562: 0x5C300C1BA1,
	563: 0x431A1C3EB0,
}

// OperatorSpawnAssets maps the asset id of a player SPAWN to the operator
// (H-421: 1 390/1 390 player-rounds for the 60 operators known before the last
// batch was read; the 10 marked ones come from that batch and are probable).
var OperatorSpawnAssets = map[uint64]string{
	0x37802D169C: "Kali",
	0x37802D169D: "Wamai",
	0x37802D16A0: "Amaru", // probable
	0x37802D16A1: "Ash",
	0x37802D16A2: "Bandit",
	0x37802D16A3: "Blackbeard",
	0x37802D16A4: "Blitz",
	0x37802D16A5: "Buck",
	0x37802D16A6: "Capitao",
	0x37802D16A7: "Castle",
	0x37802D16A9: "Clash",
	0x37802D16AB: "Dokkaebi",
	0x37802D16AC: "Echo", // probable
	0x37802D16AD: "Ela",
	0x37802D16AE: "Finka",
	0x37802D16B0: "Fuze",
	0x37802D16B1: "Glaz",
	0x37802D16B2: "Goyo",
	0x37802D16B3: "Gridlock",
	0x37802D16B4: "Hibana",
	0x37802D16B5: "IQ",
	0x37802D16B6: "Jackal", // probable
	0x37802D16B7: "Jager",
	0x37802D16B8: "Kaid",
	0x37802D16BA: "Lesion", // probable
	0x37802D16BB: "Lion",
	0x37802D16BC: "Maestro", // probable
	0x37802D16BD: "Maverick",
	0x37802D16BE: "Mira",
	0x37802D16BF: "Montagne",
	0x37802D16C0: "Mozzie",
	0x37802D16C1: "Mute",
	0x37802D16C2: "Nomad",
	0x37802D16C4: "Pulse",
	0x37802D16C5: "Striker",
	0x37802D16C6: "Sentry",
	0x37802D16D0: "Sledge",
	0x37802D16D1: "Smoke",
	0x37802D16D2: "Tachanka",
	0x37802D16D3: "Thatcher",
	0x37802D16D4: "Thermite",
	0x37802D16D5: "Twitch",
	0x37802D16D6: "Valkyrie",
	0x37802D16D7: "Vigil",
	0x37802D16D8: "Warden",
	0x37802D16D9: "Ying",
	0x37802D16DA: "Zofia",
	0x3B075FB191: "Iana", // probable
	0x3B075FFCB4: "Oryx",
	0x3D42207D30: "Melusi",
	0x3D42207D45: "Ace",
	0x40705E6CA7: "Zero",  // probable
	0x41BDCE4953: "Aruni", // probable
	0x4A684AE4ED: "Flores",
	0x532A0CB853: "Thunderbird", // probable
	0x53D5D2428C: "Thorn",
	0x56EC579678: "Azami",
	0x57A0ADDBC9: "Sens",
	0x59A6BD6E6E: "Grim",
	0x5A3639E8EE: "Solis",
	0x5B52EFAECC: "Brava",
	0x5BA42DBF7B: "Fenrir",
	0x5C6FE20207: "Ram",
	0x5D048CF355: "Tubarao",
	0x5DCA74D562: "Deimos",
	0x5F2472B3A5: "Skopos",
	0x6047CFC135: "Rauora",
	0x62BFAA45D7: "Denari", // probable
	0x64D62DB918: "Solid Snake",
	0x679C49B955: "Noor",
}
