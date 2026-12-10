package format

import (
	_ "embed"
	"strconv"
	"strings"
	"sync"
)

// Object UIDs (H-1100..H-1103).
//
// Many 64-bit values of the replay streams are UIDs of game objects (weapons,
// gadgets, weapon attachments, FX, decals, animations…). uids.csv names the
// UIDs seen in at least two matches of the reference corpora. The names come
// from the public list uidToName.txt of ArtemisDevGroup/Chisel (MIT License,
// Copyright (c) 2024 Artemis Group; see THIRD_PARTY_NOTICES.md).
//
// A name says which object the value designates. It does not say what the
// field holding the value is for: that is decided field by field
// (data/HYPOTHESES.md).

//go:embed uids.csv
var uidsCSV string

// UIDInfo is one named object UID.
type UIDInfo struct {
	Name string // object name, e.g. "InstanceOf-MP7"
	Type string // object type, e.g. "Weapon", "WeaponAttachmentSight", "FX"
}

var (
	uidOnce  sync.Once
	uidTable map[uint64]UIDInfo
)

func loadUIDs() {
	uidTable = make(map[uint64]UIDInfo, 4096)
	for _, line := range strings.Split(uidsCSV, "\n") {
		line = strings.TrimRight(line, "\r")
		if line == "" || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "uid,") {
			continue
		}
		// uid,type,name — the name is last and may contain commas.
		parts := strings.SplitN(line, ",", 3)
		if len(parts) != 3 {
			continue
		}
		u, err := strconv.ParseUint(strings.TrimPrefix(parts[0], "0x"), 16, 64)
		if err != nil {
			continue
		}
		uidTable[u] = UIDInfo{Name: parts[2], Type: parts[1]}
	}
}

// LookupUID returns the object designated by a 64-bit UID, if it is in the
// table.
func LookupUID(u uint64) (UIDInfo, bool) {
	uidOnce.Do(loadUIDs)
	i, ok := uidTable[u]
	return i, ok
}

// UIDCount is the number of named UIDs.
func UIDCount() int {
	uidOnce.Do(loadUIDs)
	return len(uidTable)
}
