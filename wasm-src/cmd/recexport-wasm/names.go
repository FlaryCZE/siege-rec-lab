package main

import (
	"regexp"
	"strings"

	"github.com/SorrowXXX/r6-rec-reverse/format"
)

// Names of game content from the public UID list (format.LookupUID, H-1100 to
// H-1104). The list is from 2024 and keeps only objects seen in at least two
// matches, so newer weapons and gadgets have no name: the column is then empty.

var versionSuffix = regexp.MustCompile(` V\d+\b`)

// uidName returns the name of a game object id when the list gives it one of
// the types asked, cleaned for reading: "InstanceOf-NITRO CELL V2 (MIRA)" gives
// "NITRO CELL (MIRA)", "i_SCOPE_15x_TA26SR" gives "SCOPE_15x_TA26SR".
func uidName(v uint64, types ...string) string {
	info, ok := format.LookupUID(v)
	if !ok {
		return ""
	}
	match := false
	for _, t := range types {
		if info.Type == t || strings.HasSuffix(t, "*") && strings.HasPrefix(info.Type, strings.TrimSuffix(t, "*")) {
			match = true
		}
	}
	if !match {
		return ""
	}
	n := info.Name
	for strings.HasPrefix(n, "InstanceOf-") {
		n = strings.TrimPrefix(n, "InstanceOf-")
	}
	n = strings.TrimPrefix(n, "i_")
	return strings.TrimSpace(versionSuffix.ReplaceAllString(n, ""))
}

// contentTypes are the types named in players.csv and objects.csv: the ones
// whose ids were checked against the loadout, the kill feed and the attachment
// slots (H-1101 to H-1103).
var contentTypes = []string{"Weapon", "Gadget", "WeaponAttachment*"}

// sourceName names the source of a hole (holes.source_id), without the common
// prefix: "DestructionInput_Shell_MidRadius_2m" gives "Shell_MidRadius_2m".
func sourceName(v uint64) string {
	info, ok := format.LookupUID(v)
	if !ok || info.Type != "DestructionInputs" {
		return ""
	}
	return strings.TrimPrefix(info.Name, "DestructionInput_")
}

// sourceFamilies gives the cause of a hit whose source is not in holeCauses,
// from the first word of its name. Only names that say it plainly are used;
// the others leave the cause empty and keep their name in the source column.
var sourceFamilies = []struct{ prefix, cause string }{
	{"Bullet_", "bullet"},
	{"Shell_", "shotgun"},
	{"Shotguns_", "shotgun"},
	{"Melee", "melee"},
	{"Falling", "falling"},
	{"Vault", "vault"},
	{"FragGrenade", "frag_grenade"},
	{"ImpactGrenade", "impact_grenade"},
	{"Gadget_BlowTorch", "blowtorch"},
	{"BlowTorch", "blowtorch"},
	{"PropDestructionInput_BlowTorch", "blowtorch"},
	{"SledgeHammer", "sledgehammer"},
}

func familyOfSource(name string) string {
	for _, f := range sourceFamilies {
		if strings.HasPrefix(name, f.prefix) {
			return f.cause
		}
	}
	return ""
}
