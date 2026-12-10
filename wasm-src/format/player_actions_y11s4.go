package format

import "encoding/binary"

// Actions read in the Y11S4 player block 0x1DA01F18 (H-447, probable). The
// fields are the pass-6 Y11S3 fields (H-420 to H-437) found again at new
// offsets: Y11S4 reorders the first 200 bytes and inserts 4 bytes before the
// weapon words. Measured on 11 Y11S4 rounds (3 matches, 350 175 player
// blocks, recorded by a player); see data/HYPOTHESES.md for the evidence.

const (
	y11s4PlayerBlockHash = 0x1DA01F18
	y11s4PlayerBlockLen  = 726 // hash included
)

// DecodeY11S4PlayerActions reads the actions from a Y11S4 player block as
// returned by DetectAnimBlob. ok is false for any other block.
//
// SwapPhase is given in the Y11S3 convention (1 putting away, 2 drawing): the
// Y11S4 word +140 holds 2 on the last block with the old weapon and 1 on the
// first block with the new one, so the two values are exchanged here.
//
// Not mapped in Y11S4, left at 0: ReviveRole (no revive in the measured rounds)
// and ActionDuration (+588 was tested and rejected).
func DecodeY11S4PlayerActions(blob []byte) (a PlayerActions, ok bool) {
	if len(blob) != y11s4PlayerBlockLen || binary.LittleEndian.Uint32(blob) != y11s4PlayerBlockHash {
		return a, false
	}
	// Offsets start after the hash, as in DecodeY11S3PlayerActions.
	w := func(off int) uint32 { return binary.LittleEndian.Uint32(blob[4+off:]) }
	swap := w(140)
	switch swap {
	case 1:
		swap = 2
	case 2:
		swap = 1
	}
	return PlayerActions{
		SwapPhase:        swap,
		MoveDir:          f32(blob, 4+52),
		ItemCategory:     w(72),
		ItemPhase:        w(84),
		ItemID:           w(68),
		PickupID:         w(64),
		ObservationPhase: w(100),
		Hands:            w(112),
		ReloadPhase:      w(652),
		ShotPhase:        w(608),
		WeaponClass:      w(428),
		FireMode:         w(612),
		HasRappelled:     blob[4+564] != 0,
		RappelState:      w(36),
		RappelPhase:      w(176),
		Locomotion:       w(96),
	}, true
}

// DecodePlayerActions reads the actions of a Y11S3 or Y11S4 player block.
func DecodePlayerActions(blob []byte) (PlayerActions, bool) {
	if a, ok := DecodeY11S3PlayerActions(blob); ok {
		return a, true
	}
	return DecodeY11S4PlayerActions(blob)
}
