package format

// ItemName is the gadget or ability behind a player-block ItemID (H-448).
type ItemName struct {
	Name     string
	Operator string // "" for items several operators carry
	Spawned  bool   // a SPAWN of this gadget's archetype followed at least one use (counts in H-448)
}

// ItemNames names the ItemIDs seen on 11 Y11S4 rounds (H-448, probable).
// Each operator-specific id is used by one operator only; Spawned marks ids
// for which a SPAWN of the named GadgetArchetypes entry followed some of the
// throws or deploys within 1.5 s. Shared grenades are named by the effect kind that
// follows the throw (effects.csv). The ids are shared with Y11S3 (ItemIcons).
// Shared deployables are named by their ItemIcons texture in the game's GUI
// textures and the side that uses them.
var ItemNames = map[uint32]ItemName{
	100: {"Frag Grenade", "", false},
	101: {"Stun Grenade", "", false},
	102: {"Smoke Grenade", "", false},
	104: {"Nitro Cell", "", false},
	112: {"Black Eye", "Valkyrie", false},
	115: {"Grzmot Mine", "Ela", true},
	116: {"Impact Grenade", "", false},
	121: {"Gu Mine", "Lesion", false},
	122: {"EE-ONE-D", "Lion", false},
	128: {"Proximity Alarm", "", false},
	129: {"Rtila Electroclaw", "Kaid", true},
	132: {"Mag-NET", "Wamai", true},
	200: {"Breach Charge", "", false},
	201: {"Deployable Shield", "", false},
	203: {"Signal Disruptor", "Mute", true},
	204: {"Claymore", "", false},
	205: {"Exothermic Charge", "Thermite", false},
	206: {"Barbed Wire", "", true},
	207: {"Reinforcement", "", false},
	209: {"Shock Wire", "Bandit", true},
	211: {"Entry Denial Device", "Kapkan", false},
	212: {"Active Defense System", "Jager", true},
	213: {"Defuser", "", false},
	215: {"Welcome Mat", "Frost", false},
	219: {"Black Mirror", "Mira", false},
	226: {"Bulletproof Camera", "", false},
	231: {"Observation Blocker", "", false},
	230: {"Volcan Canister", "Goyo", true},
	300: {"Drone", "", false},
	301: {"Shock Drone", "Twitch", false},
	504: {"Flash Shield", "Blitz", false},
	502: {"Rifle-mounted gadget (Airjab Launcher, Skeleton Key)", "", false},
	506: {"Electronics Detector", "IQ", false},
	520: {"Logic Bomb", "Dokkaebi", false},
	526: {"Glance Smart Glasses", "Warden", false},
	533: {"Banshee", "Melusi", false},
	535: {"S.E.L.M.A. Aqua Breacher", "Ace", true},
	541: {"Kona Station", "Thunderbird", true},
	543: {"Talon-8 Clear Shield", "Osa", false},
	544: {"Razorbloom Shell", "Thorn", true},
	545: {"Kiba Barrier", "Azami", true},
	554: {"R.O.U. Projector System", "Sens", false},
	562: {"BU-GI Auto Breacher", "Ram", true},
	565: {"DeathMARK Tracker", "Deimos", false},
	568: {"V10 Pantheon Shells", "Skopos", false},
	569: {"H.U.L.L. Adaptable Shield", "Blackbeard", false},
	573: {"Stim Pistol", "Doc", false},
	576: {"T.R.I.P. Connector", "Denari", true},
	578: {"Soliton Radar MK III", "Solid Snake", false},
}
