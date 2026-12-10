package main

import (
	"fmt"
	"math"
	"sort"
	"strconv"

	"github.com/SorrowXXX/r6-rec-reverse/format"
)

// Deduced columns and tables. Nothing here is read from the file: each value is
// computed from other tables of the export by a rule written below, and its
// confidence is "deduced". The rules come from the round-map viewer and were
// measured on 79 Y11S1 rounds (11 for the hole causes); they can be wrong on
// another season.

const deduced = "deduced"

// isMagNet reports Wamai's Mag-NET (format.GadgetArchetypes): 811 of the 818
// objects of this type with an owner belong to Wamai in 725 Y11S1 to Y11S3 rounds.
func isMagNet(typeID uint64) bool { return format.GadgetArchetypes[typeID].Name == "Mag-NET" }

// gasCanisterType is a gas canister of the map (objects.type_id, no owner). The
// short fires (1.8 to 2 s) are their bursts: in 725 Y11S1 to Y11S3 rounds all 617
// of them start less than 1 m from one.
const gasCanisterType uint64 = 0x5EF8AE4EE0

// holeCauses gives the family of a RealBlast source (holes.csv source_id),
// found by matching holes with shots, objects and players nearby on 11 Y11S1
// rounds of Border. None of these is a name read in the file. The public UID
// list (holes.source) agrees with all of them except two, corrected here:
// "frame" is DestructionInput_Shotguns_Generic, written as "shotgun" in
// hits.csv (on 79 Y11S1 rounds, 14 816 of its 17 494 holes come with shotgun
// shells, 15 with bullets); 0x9BE7FE382 is DestructionInput_VaultLarge, a
// player jumping through a barricade, not a melee blow.
var holeCauses = map[uint64]string{
	0x930B0CE39: "bullet", 0x930B0CE3C: "bullet", 0x930B0CE3F: "bullet", 0x930B0CE42: "bullet",
	0x3BDC1E1EAD: "bullet", 0x7F1A5C23A: "bullet", 0x61D06C97A8: "bullet", 0x61D06C97FC: "bullet",
	0x92B315EB2: "shotgun", 0x92B315EA4: "shotgun", 0x92B315EA9: "shotgun", 0x92B315EB1: "shotgun",
	0x92B315E96: "shotgun", 0x92B31727D: "shotgun", 0x92B31727C: "shotgun", 0x92B31727B: "shotgun",
	0xA4C4F934C:  "shotgun",
	0x309B7854FB: "frame", // Shotguns_Generic: grouped with the holes of any cause
	0x42AA403174: "punch", // Aruni, Skopós
	0x9BE7FE382:  "vault",
	0x7F1A5C286:  "sledgehammer",
	0xA75AC52FE:  "impact_grenade",
	0x7F1A5C26E:  "frag_grenade",
	0x7F1A5C260:  "ash_charge",
	0x5C9F2F26CD: "bu_gi", // Ram
	0x94688197C:  "exothermic_charge",
	0x108F84DCB1: "ks79", // Zofia
	0xA376AA833:  "black_mirror",
	0x7F1A5C256:  "explosive", // C4, Ratero
	0xF55E49B50:  "blast",     // flash grenade, Grzmot mine: no breach
	0x9EABF0048:  "reinforcement", 0x54CBC72893: "reinforcement",
	0x4186FA2EF1: "selma",        // Ace: the cut of the first opening, under the strip
	0x38FD1CF6EE: "selma_charge", // Ace: the charge, given at the strip itself
}

// The replay gives the centre of these blasts (the same point on each panel it
// reaches), not one point per face: the breach is found from the panels.
var blastCauses = map[string]bool{"impact_grenade": true, "frag_grenade": true, "ash_charge": true, "bu_gi": true,
	"exothermic_charge": true, "ks79": true, "explosive": true, "black_mirror": true, "selma_charge": true}

// stepSounds are the footstep sounds (category 4) of a player: 87 % of the
// first one, 95 % of the second and 69 % of the third come while posture.csv
// gives that gait (33, 16 and 25 % with the same test 15 s later).
var stepSounds = map[string]string{
	strconv.FormatUint(0x61AC2AD309, 10): "step_walk_run",
	strconv.FormatUint(0x61AC2AD20B, 10): "step_sprint",
	strconv.FormatUint(0x617B8FCD70, 10): "step_crouch",
}

type dvec = vec

func fnum(s string) float64 {
	v, _ := strconv.ParseFloat(s, 64)
	return v
}

func rowVec(r []string, i int) dvec { return dvec{fnum(r[i]), fnum(r[i+1]), fnum(r[i+2])} }

func dot3(a, b dvec) float64 { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2] }
func sub3(a, b dvec) dvec    { return dvec{a[0] - b[0], a[1] - b[1], a[2] - b[2]} }

func (b *builder) deduce() {
	b.hits()
	b.effectSources()
	b.defuserStarts()
	b.damageCauses()
	b.healCauses()
	b.selmaStages()
	b.droppedGadgets()
	b.objectEnds()
	for i, s := range b.soundRows {
		if k := stepSounds[s.id]; k != "" && s.category == 4 {
			b.soundRows[i].kind = k
		}
	}
	if len(b.soundRows) > 0 {
		b.info.Confidence["sounds.kind"] = deduced
	}
}

// rawHole is a row of holes.csv.
type rawHole struct {
	row   int
	t     float64
	p, d  dvec
	sp, n dvec // panel position and normal (local Y axis), map holes only
	ref   string
	cause string
	on    string
	src   uint64
}

// hit is a row of hits.csv: the holes left by one shot, blow or blast.
type hit struct {
	t       float64
	p, d    dvec
	floor   bool
	through bool
	cause   string
	n       int
	width   float64
	on, obj string
	rows    []int
	src     uint64 // source_id of the hole that gives the cause
}

// hits groups holes.csv into hits.csv and fills holes.hit. Bullets and blows:
// holes of one cause within 0.06 s, 1.2 m and on aligned faces; through when two
// panels 0.14 to 0.5 m apart along the normal are hit together. Blasts: through
// when both faces of a wall (0.14 to 0.3 m apart) or both layers of a floor
// (0.3 to 0.45 m apart) are reached. On a barricade every hit goes through.
func (b *builder) hits() {
	holes := b.worldRows["holes.csv"]
	panels := map[string][2]dvec{}
	for _, r := range b.worldRows["panels.csv"] {
		panels[r[0]] = [2]dvec{rowVec(r, 1), rowVec(r, 4)}
	}
	var mapRaw, objRaw []rawHole
	for i, r := range holes {
		id, _ := strconv.ParseUint(r[9], 10, 64)
		h := rawHole{row: i, t: fnum(r[0]), p: rowVec(r, 1), d: rowVec(r, 4), cause: holeCauses[id], on: r[7], src: id}
		if r[7] == "map" {
			pn := panels[r[10]]
			h.sp, h.n, h.ref = pn[0], pn[1], r[10]
			mapRaw = append(mapRaw, h)
		} else {
			h.ref = r[8]
			objRaw = append(objRaw, h)
		}
	}
	var out []hit
	var shots, blasts []rawHole
	for _, h := range mapRaw {
		if blastCauses[h.cause] {
			blasts = append(blasts, h)
		} else {
			shots = append(shots, h)
		}
	}
	out = append(out, groupShots(shots)...)
	out = append(out, groupBlasts(blasts)...)
	out = append(out, groupObjects(objRaw)...)
	sort.SliceStable(out, func(i, j int) bool { return out[i].t < out[j].t })
	hitOf := make([]string, len(holes))
	rows := make([][]string, 0, len(out))
	for i, h := range out {
		label := fmt.Sprintf("H%d", i+1)
		for _, k := range h.rows {
			if hitOf[k] == "" {
				hitOf[k] = label
			}
		}
		surface := "wall"
		if h.floor {
			surface = "floor"
		}
		source := sourceName(h.src)
		cause := h.cause
		switch {
		case cause == "frame":
			cause = "shotgun"
		case cause == "":
			cause = familyOfSource(source)
		}
		rows = append(rows, append(append(append([]string{label, num(h.t)}, h.p.cells()...), h.d.cells()...),
			surface, strconv.FormatBool(h.through), cause, strconv.Itoa(h.n), num(roundTo(h.width, 100)), h.on, h.obj, source))
	}
	for i := range holes {
		id, _ := strconv.ParseUint(holes[i][9], 10, 64)
		holes[i] = append(holes[i], hitOf[i], sourceName(id))
	}
	b.worldRows["hits.csv"] = rows
	if len(holes) > 0 {
		b.info.Confidence["holes.hit"] = deduced
		b.info.Confidence["holes.source"] = probable // H-1100, public UID list
		b.info.Confidence["hits"] = deduced
	}
}

func groupShots(raw []rawHole) []hit {
	var out []hit
	used := make([]bool, len(raw))
	for i := range raw {
		if used[i] {
			continue
		}
		used[i] = true
		a := raw[i]
		g := []rawHole{a}
		for j := i + 1; j < len(raw) && raw[j].t-a.t < 0.06; j++ {
			c := raw[j]
			dn := math.Abs(dot3(sub3(c.p, a.p), a.d))
			al := math.Abs(dot3(a.d, c.d))
			same := c.cause == a.cause || c.cause == "frame" || a.cause == "frame"
			if !used[j] && same && al > 0.8 && dn < 0.5 && a.p.dist(c.p) < 1.2 {
				used[j] = true
				g = append(g, c)
			}
		}
		h := hit{t: a.t, d: a.d, n: len(g), cause: a.cause, floor: math.Abs(a.d[2]) > 0.7, on: "map", src: a.src}
		lo, hi := 0.0, 0.0
		for _, c := range g {
			h.rows = append(h.rows, c.row)
			for k := range h.p {
				h.p[k] += c.p[k] / float64(len(g))
			}
			s := (c.p[0]-a.p[0])*-a.d[1] + (c.p[1]-a.p[1])*a.d[0]
			lo, hi = math.Min(lo, s), math.Max(hi, s)
			if h.cause == "frame" && c.cause != "" {
				h.cause, h.src = c.cause, c.src
			}
			for _, e := range g {
				dn := math.Abs(dot3(sub3(c.p, e.p), a.d))
				if c.ref != e.ref && dn > 0.14 && dn < 0.5 {
					h.through = true
				}
			}
		}
		h.p, h.width = roundVec(h.p), hi-lo
		out = append(out, h)
	}
	return out
}

func roundVec(v dvec) dvec { return dvec{roundTo(v[0], 100), roundTo(v[1], 100), roundTo(v[2], 100)} }

func groupBlasts(raw []rawHole) []hit {
	var out []hit
	for len(raw) > 0 {
		a := raw[0]
		var g, rest []rawHole
		for _, c := range raw {
			if c.cause == a.cause && c.t-a.t < 0.06 && a.p.dist(c.p) < 0.3 {
				g = append(g, c)
			} else {
				rest = append(rest, c)
			}
		}
		raw = rest
		rowsOf := make([]int, len(g))
		for i, c := range g {
			rowsOf[i] = c.row
		}
		base := hit{t: a.t, cause: a.cause, p: a.p, d: a.d, n: len(g), floor: math.Abs(a.d[2]) > 0.7, on: "map", rows: rowsOf, src: a.src}
		found := len(out)
		add := func(h hit) {
			for _, o := range out[found:] {
				if o.floor == h.floor && o.p.dist(h.p) < 0.4 {
					return
				}
			}
			out = append(out, h)
		}
		for x := range g {
			for y := x + 1; y < len(g); y++ {
				v := sub3(g[y].sp, g[x].sp)
				if dz := math.Abs(v[2]); dz > 0.3 && dz < 0.45 && math.Abs(g[x].sp[2]-a.p[2]) < 1.2 {
					h := base
					h.through, h.floor, h.d = true, true, dvec{0, 0, 1}
					h.p[2] = (g[x].sp[2] + g[y].sp[2]) / 2
					h.p = roundVec(h.p)
					add(h)
				} else if off := math.Abs(dot3(v, g[x].n)); dz < 0.1 && off > 0.14 && off < 0.3 && math.Abs(dot3(g[x].n, g[y].n)) > 0.98 && math.Abs(g[x].n[2]) < 0.2 {
					k := dot3(sub3(a.p, g[x].sp), g[x].n) - dot3(v, g[x].n)/2 // distance to the middle of the wall
					if math.Abs(k) > 1.5 {
						continue
					}
					h := base
					h.through, h.floor, h.d = true, false, g[x].n
					for q := range h.p {
						h.p[q] = a.p[q] - k*g[x].n[q]
					}
					h.p = roundVec(h.p)
					add(h)
				}
			}
		}
		if len(out) == found {
			out = append(out, base)
		}
	}
	return out
}

// groupObjects groups the pellets of one shot on one barricade or
// reinforcement. A reinforcement is not breached by these impacts: the breach of
// an exothermic charge is found on the wall panels (groupBlasts).
func groupObjects(raw []rawHole) []hit {
	var out []hit
	used := make([]bool, len(raw))
	for i, a := range raw {
		switch a.cause {
		case "reinforcement", "blast", "black_mirror", "exothermic_charge":
			continue
		}
		if used[i] {
			continue
		}
		h := hit{t: a.t, cause: a.cause, d: a.d, on: a.on, obj: a.ref, through: a.on == "barricade", src: a.src}
		lo, hi := 0.0, 0.0
		var sum dvec
		for j := i; j < len(raw); j++ {
			c := raw[j]
			if used[j] || c.ref != a.ref || c.cause != a.cause || c.t-a.t > 0.06 || a.p.dist(c.p) > 1.2 {
				continue
			}
			used[j] = true
			h.n++
			h.rows = append(h.rows, c.row)
			for q := range sum {
				sum[q] += c.p[q]
			}
			s := (c.p[0]-a.p[0])*-a.d[1] + (c.p[1]-a.p[1])*a.d[0]
			lo, hi = math.Min(lo, s), math.Max(hi, s)
		}
		for q := range sum {
			h.p[q] = sum[q] / float64(h.n)
		}
		h.p, h.width = roundVec(h.p), hi-lo
		out = append(out, h)
	}
	return out
}

// objectTrack holds the positions of an object in the world (object_states.csv).
type objectTrack struct {
	t    []float64
	p    []dvec
	end  float64 // time it leaves the world, else its last row in the world
	left bool
}

func (b *builder) objectTracks() map[string]*objectTrack {
	tr := map[string]*objectTrack{}
	for _, r := range b.worldRows["object_states.csv"] {
		o := tr[r[1]]
		if o == nil {
			o = &objectTrack{end: -1}
			tr[r[1]] = o
		}
		t := fnum(r[0])
		switch {
		case r[2] == inWorld && r[4] != "":
			o.t, o.p = append(o.t, t), append(o.p, rowVec(r, 4))
			o.end, o.left = t, false
		case len(o.t) > 0 && !o.left:
			o.end, o.left = t, true // the time it leaves the world
		}
	}
	return tr
}

// at returns the last position at or before t.
func (o *objectTrack) at(t float64) (dvec, bool) {
	i := sort.SearchFloat64s(o.t, t+1e-9) - 1
	if i < 0 {
		return dvec{}, false
	}
	return o.p[i], true
}

// effectSources fills effects.object and effects.player for the effects of a
// known kind: the object that leaves the world from 1.5 s before to 2.5 s after the
// start of the effect, less than 2 m from it (the grenade, the Volcan or the Shumikha
// that bursts; for a laser, the object it burns), the nearest if there are
// several, a Mag-NET last. The player is the owner of that object
// (objects.owner, read in the file).
func (b *builder) effectSources() {
	fx := b.worldRows["effects.csv"]
	if len(fx) == 0 {
		return
	}
	tracks := b.objectTracks()
	type cand struct {
		label, owner string
		typeID       uint64
		ends         []float64
		tr           *objectTrack
	}
	var objs []cand
	for _, o := range b.objectRows {
		switch o.kind {
		case "character", "dropped_weapon", "held_item", "map_camera", "defuser", "loot":
			continue
		}
		if tr := tracks[o.label]; tr != nil && len(tr.t) > 0 {
			// When it leaves the world, else its last move (Grim's capsule, stuck)
			// or its removal from the file (a Volcan shot where it was placed).
			ends := []float64{tr.end}
			if !tr.left && o.end != "" {
				ends = append(ends, fnum(o.end))
			}
			objs = append(objs, cand{o.label, o.owner, o.typeID, ends, tr})
		}
	}
	for i, r := range fx {
		if r[4] == "" { // an effect of unknown kind gets no source
			fx[i] = append(r, "", "")
			continue
		}
		t, p := fnum(r[0]), rowVec(r, 5)
		best, bd := -1, math.Inf(1)
		for k, o := range objs {
			near := false
			for _, e := range o.ends {
				near = near || e >= t-1.5 && e <= t+2.5 // Grim's capsule stops 1.9 to 2.1 s after its swarm starts
			}
			if !near {
				continue
			}
			q, ok := o.tr.at(o.tr.end) // its last position in the world
			if !ok || q.dist(p) >= 2 {
				continue
			}
			// The nearest wins, but an object with an owner comes first (Grim's
			// capsule before the swarm it releases), except a gas canister of the
			// map (its fire, not a drone near it), and a Mag-NET comes last: it
			// pulls a grenade or Grim's capsule to it and both leave the world
			// there, but the cause is the projectile.
			d := q.dist(p)
			if o.owner == "" && o.typeID != gasCanisterType {
				d += 10
			}
			if isMagNet(o.typeID) {
				d += 100
			}
			if d < bd {
				best, bd = k, d
			}
		}
		obj, who := "", ""
		if best >= 0 {
			obj, who = objs[best].label, objs[best].owner
		}
		fx[i] = append(r, obj, who)
	}
	b.info.Confidence["effects.object"] = deduced
	b.info.Confidence["effects.player"] = deduced
}

// defuserStarts adds the start of a plant or of a disabling when the file does
// not give it: the player of the right side, alive and less than 2 m from the
// defuser at the end, whose hand became empty (equipped.csv slot_code 0) 6 to
// 8 s before the end. On the 79 rounds: 6.9 to 7.0 s for the 6 plants, 7.05 s
// for the only disabling.
func (b *builder) defuserStarts() {
	var defuser *objectTrack
	tracks := b.objectTracks()
	for _, o := range b.objectRows {
		if o.kind == "defuser" && tracks[o.label] != nil && len(tracks[o.label].t) > 0 {
			defuser = tracks[o.label]
		}
	}
	if defuser == nil {
		return
	}
	read := false
	dead := map[string]float64{}
	for _, e := range b.events {
		if e.kind == "defuser" && e.target == "plant_started" {
			read = true
		}
		if e.kind == "death" {
			dead[e.player] = e.t
		}
	}
	side := map[string]string{}
	for _, p := range b.players {
		side[p.label] = p.side
	}
	hand := map[string][][2]float64{} // t, slot_code
	for _, r := range b.worldRows["equipped.csv"] {
		hand[r[1]] = append(hand[r[1]], [2]float64{fnum(r[0]), fnum(r[3])})
	}
	pos := map[string][]posRow{}
	for _, p := range b.positions {
		pos[p.label] = append(pos[p.label], p)
	}
	find := func(t1 float64, want string) (string, float64) {
		bp, ok := defuser.at(t1 + 0.5)
		if !ok {
			return "", 0
		}
		who, start, bd := "", 0.0, 2.0
		for label, s := range side {
			if s != want {
				continue
			}
			if d, ok := dead[label]; ok && d < t1 {
				continue
			}
			ps := pos[label]
			i := sort.Search(len(ps), func(i int) bool { return ps[i].t > t1 }) - 1
			if i < 0 {
				continue
			}
			d := dvec{ps[i].x, ps[i].y, ps[i].z}.dist(bp)
			var last [2]float64
			found := false
			for _, h := range hand[label] {
				if h[0] < t1-0.2 {
					last, found = h, true
				}
			}
			if found && last[1] == 0 && t1-last[0] > 6 && t1-last[0] < 8 && d < bd {
				who, start, bd = label, last[0], d
			}
		}
		return who, start
	}
	var add []event
	for _, e := range b.events {
		if e.kind != "defuser" {
			continue
		}
		switch {
		case e.target == "planted" && !read:
			if who, t0 := find(e.t, "attack"); who != "" {
				add = append(add, event{t: t0, kind: "defuser", player: who, target: "plant_started", confidence: deduced})
			}
		case e.target == "disabled":
			if who, t0 := find(e.t, "defense"); who != "" {
				add = append(add, event{t: t0, kind: "defuser", player: who, target: "disable_started", confidence: deduced})
			}
		}
	}
	b.events = append(b.events, add...)
}

// damageCauses fills health.cause and health.by for a loss of health that no
// impact on the player (impacts.player_hit, 0.3 s around) explains:
//   - gas: a loss of exactly 15 less than 4 m from Smoke's gas, from its start to
//     0.5 s after its end; by is the player of the gas (effects.player). In the
//     gas the losses come every 0.6 s.
//   - fire: a loss of 12 or 14 less than 5 m from a fire (effects kind fire),
//     from its start to 0.5 s after its end; by is the player of the fire, empty
//     for a gas canister of the map. In a fire the losses come every 0.3 s.
//   - overheal: a loss of exactly 1 while the player has health above the
//     normal (state overheal before it), Finka's boost or another that goes down
//     by 1 every second; by is empty.
//   - barbed_wire: a loss of exactly 5 less than 2 m from a barbed wire on the
//     ground (format.GadgetArchetypes "Barbed Wire", and the ids Clash and
//     Sentry carry, see otherWires); by is its owner.
//   - phone: a loss of exactly 40 less than 2 m from a phone of Dokkaebi's call
//     that goes away 0.1 s before to 0.7 s after it: not reset in 7 s, it bursts;
//     by is Dokkaebi. A loss of 12 or 14 less than 4 m from it in the 5 s after
//     is fire, the fire it leaves.
//   - laser: a loss of exactly 20, the body (feet to 1.8 m above) less than
//     0.5 m from the line between two of Denari's T.R.I.P. Connectors on the
//     ground, less than 12 m apart; by is their owner.
//   - razorbloom: any other loss 0 to 0.5 s after one of Thorn's Razorblooms
//     bursts (effect razorbloomBurst), less than 6 m from it; by is the owner of
//     the Razorbloom Shell there. Its damage goes down with the distance: 20 at
//     the edge, 3 to 4.6 m away.
//   - frag: any other loss 0 to 0.2 s after a frag grenade bursts (effects kind
//     frag), less than 6 m from it; by is the player of the grenade.
//   - impact_grenade: the same, 0 to 0.15 s after an impact grenade (effects
//     kind impact).
//   - bullet: any other loss 0.3 s before to 0.05 s after a shot of the other
//     side (shots.csv) that ends less than 1 m from the body (feet to 1.6 m
//     above); by is the shooter. The file gives no impact for these hits: the
//     same test finds a shot for 74 % of the losses with an impact, and for 2 %
//     of the losses that have another cause.
//   - nitro_cell: any other loss 0.25 s before to 0.2 s after a thrown object
//     of a defender with no name in the catalogue goes away (the C4: its id
//     changes with the operator, and every owner of such a blast in the files
//     can carry it), less than 4.5 m from it; by is its owner. A
//     loss of all health there is up to 3.3 m away.
//   - impact_grenade: also any other loss 0.3 s before to 0.6 s after Zofia's
//     KS79 grenade goes away, less than 2.5 m from it.
//   - gu: a loss of exactly 3 less than 1 m from one of Lesion's Gu mines of
//     the other side, on the ground then or 0.6 s before (the damage when it
//     bites).
//   - evil_eye: a loss of exactly 5 less than 6 m from a camera of Maestro of
//     the other side (the laser of his Evil Eye).
//   - shock_drone: a loss of exactly 5 less than 3.5 m from a drone of Twitch of
//     the other side.
//   - airjab: a loss of exactly 5 0.3 s before to 0.6 s after one of Nomad's
//     Airjabs goes off, less than 4 m from it.
//   - trax: a loss of exactly 15 less than 2 m from a thrown object of
//     Gridlock of the other side (her Trax Stingers).
//   - surya_gate: a loss of exactly 30 less than 1.5 m from one of Aruni's Surya
//     gates of the other side.
//   - oryx_dash: a loss of exactly 5 of Oryx himself (his dash through a soft
//     wall); by is Oryx.
//   - bullet, last: any other loss 0.3 s before to 0.05 s after a shot of the
//     other side whose line (start to end) passes less than 0.5 m from the body
//     (feet to 1.8 m above): the shot went through the player. The same test
//     finds such a shot for 47 of the 3 042 losses that have a cause other than
//     bullet.
//   - fire also covers the flames of Noor's lances: a loss of 12 or 14 less
//     than 3 m from a thrown object of Noor of the other side, in the 10 s after
//     it lands.
//
// On 725 Y11S1 to Y11S3 rounds, 4 883 of the 5 466 losses without impact: 183
// gas (177 on the side that did not throw it), 520 fire (1 % of the other
// losses without impact are that near a fire), 1 430 overheal, 263 barbed_wire
// (4 % of the other such losses are that near a barbed wire), 72 phone (of 132
// losses of 40), 20 laser, 133 razorbloom (132 on attackers), 60 frag (53 on
// the other side), 97 impact_grenade, 1 815 bullet (813 of them by the line of
// the shot), 227 nitro_cell (the same test finds a charge for 4 of the 2 432
// losses that are bullet or overheal), 21 evil_eye, 11 shock_drone, 11 trax,
// 8 oryx_dash, 4 airjab, 4 gu, 3 surya_gate.
func (b *builder) damageCauses() {
	type area struct {
		t, end float64
		p      dvec
		by     string
	}
	var gas, fire, frag, bloom, impact []area
	for _, r := range b.worldRows["effects.csv"] {
		if (r[4] != "gas" && r[4] != "fire") || r[5] == "" {
			continue
		}
		end := math.Inf(1)
		if r[1] != "" {
			end = fnum(r[1])
		}
		a := area{fnum(r[0]), end, rowVec(r, 5), r[9]}
		if r[4] == "gas" {
			gas = append(gas, a)
		} else {
			fire = append(fire, a)
		}
	}
	for _, r := range b.worldRows["effects.csv"] {
		if r[4] == "frag" && r[5] != "" {
			frag = append(frag, area{fnum(r[0]), fnum(r[0]), rowVec(r, 5), r[9]})
		}
		if r[4] == "impact" && r[5] != "" {
			impact = append(impact, area{fnum(r[0]), fnum(r[0]), rowVec(r, 5), r[9]})
		}
		if r[3] == strconv.FormatUint(razorbloomBurst, 10) && r[5] != "" {
			bloom = append(bloom, area{fnum(r[0]), fnum(r[0]), rowVec(r, 5), ""})
		}
	}
	type wire struct {
		owner string
		tr    *objectTrack
	}
	var wires, trips, gus, traxes, eyes, shockDrones, gates []wire
	var phones, charges, ks79, airjabs, lances []area
	operator, side := map[string]string{}, map[string]string{}
	for _, p := range b.players {
		operator[p.label], side[p.label] = p.operator, p.side
	}
	tracks := b.objectTracks()
	for _, o := range b.objectRows {
		tr := tracks[o.label]
		if tr == nil || len(tr.t) == 0 {
			continue
		}
		name := format.GadgetArchetypes[o.typeID].Name
		end := math.NaN()
		switch {
		case tr.left:
			end = tr.end
		case o.end != "":
			end = fnum(o.end)
		}
		gone := area{end, end, tr.p[len(tr.p)-1], o.owner}
		switch {
		case name == "Gu Mine":
			gus = append(gus, wire{o.owner, tr})
		case name == "Surya Laser Gate":
			gates = append(gates, wire{o.owner, tr})
		case o.kind == "thrown" && operator[o.owner] == "GRIDLOCK":
			traxes = append(traxes, wire{o.owner, tr})
		case o.kind == "camera" && operator[o.owner] == "MAESTRO":
			eyes = append(eyes, wire{o.owner, tr})
		case o.kind == "thrown" && operator[o.owner] == "NOOR":
			lances = append(lances, gone)
			lances[len(lances)-1].t = tr.t[0]
		case o.kind == "drone" && operator[o.owner] == "TWITCH":
			shockDrones = append(shockDrones, wire{o.owner, tr})
		case math.IsNaN(end):
		case name == "KS79 LIFELINE":
			ks79 = append(ks79, gone)
		case name == "Airjab Launcher":
			airjabs = append(airjabs, gone)
		case o.kind == "thrown" && name == "" && side[o.owner] == "defense": // Noor's lances are above
			charges = append(charges, gone)
		}
		switch {
		case name == "Barbed Wire" || otherWires[o.typeID]:
			wires = append(wires, wire{o.owner, tr})
		case name == "T.R.I.P. Connector":
			trips = append(trips, wire{o.owner, tr})
		case name == "Razorbloom Shell":
			for i := range bloom {
				if bloom[i].by == "" && tr.p[len(tr.p)-1].dist(bloom[i].p) < 1 {
					bloom[i].by = o.owner
				}
			}
		case o.kind == "phone" && o.end != "":
			phones = append(phones, area{fnum(o.end), fnum(o.end), tr.p[len(tr.p)-1], ""})
		}
	}
	dokkaebi := map[string]string{} // side of the victim -> Dokkaebi of the other side
	for _, p := range b.players {
		if p.operator == "DOKKAEBI" {
			for _, q := range b.players {
				if q.side != p.side {
					dokkaebi[q.side] = p.label
				}
			}
		}
	}
	type shotLine struct {
		t    float64
		a, c dvec
		by   string
	}
	var shots []area
	var lines []shotLine // t, end of the shot, shooter
	for _, r := range b.worldRows["shots.csv"] {
		shots = append(shots, area{fnum(r[0]), fnum(r[0]), rowVec(r, 6), r[1]})
		lines = append(lines, shotLine{fnum(r[0]), rowVec(r, 3), rowVec(r, 6), r[1]})
	}
	sort.SliceStable(shots, func(i, j int) bool { return shots[i].t < shots[j].t })
	sort.SliceStable(lines, func(i, j int) bool { return lines[i].t < lines[j].t })
	onWorld := func(w wire, t float64) (dvec, bool) {
		if w.tr.t[0] > t || (w.tr.left && w.tr.end < t) {
			return dvec{}, false
		}
		return w.tr.at(t)
	}
	hitAt := map[string][]float64{}
	for _, r := range b.worldRows["impacts.csv"] {
		if r[4] != "" {
			hitAt[r[4]] = append(hitAt[r[4]], fnum(r[0]))
		}
	}
	pos := map[string][]posRow{}
	for _, p := range b.positions {
		pos[p.label] = append(pos[p.label], p)
	}
	near := func(as []area, at dvec, t, max, after float64) (string, bool) {
		by, ok := "", false
		for _, a := range as {
			if d := at.dist(a.p); a.t <= t && t <= a.end+after && d < max {
				by, ok, max = a.by, true, d
			}
		}
		return by, ok
	}
	// ended: the nearest object of as that went away dt = t - end before,
	// lo <= dt <= hi.
	ended := func(as []area, at dvec, t, max, lo, hi float64) (string, bool) {
		by, ok := "", false
		for _, a := range as {
			if d := at.dist(a.p); t-a.t >= lo && t-a.t <= hi && d < max {
				by, ok, max = a.by, true, d
			}
		}
		return by, ok
	}
	// enemyOn: the nearest object of ws of the other side on the ground at t.
	enemyOn := func(ws []wire, victim string, at dvec, t, max float64) (string, bool) {
		by, ok := "", false
		for _, w := range ws {
			if side[w.owner] == side[victim] {
				continue
			}
			if p, on := onWorld(w, t); on && p.dist(at) < max {
				by, ok, max = w.owner, true, p.dist(at)
			}
		}
		return by, ok
	}
	last := map[string]int{}
	for i := range b.healths {
		h := &b.healths[i]
		prev, ok := last[h.label]
		last[h.label] = i
		if !ok || h.health < 0 || b.healths[prev].health <= h.health {
			continue
		}
		loss := b.healths[prev].health - h.health
		shot := false
		for _, t := range hitAt[h.label] {
			if math.Abs(t-h.t) <= 0.3 {
				shot = true
			}
		}
		if shot {
			continue
		}
		if loss == 1 && b.healths[prev].state == "overheal" {
			h.cause = "overheal"
			continue
		}
		ps := pos[h.label]
		k := sort.Search(len(ps), func(k int) bool { return ps[k].t > h.t }) - 1
		if k < 0 {
			continue
		}
		at := dvec{ps[k].x, ps[k].y, ps[k].z}
		if loss == 15 {
			if by, ok := near(gas, at, h.t, 4, 0.5); ok {
				h.cause, h.by = "gas", by
			}
		}
		if loss == 12 || loss == 14 {
			if by, ok := near(fire, at, h.t, 5, 0.5); ok {
				h.cause, h.by = "fire", by
			}
		}
		if loss == 5 {
			best := 2.0
			for _, w := range wires {
				if p, ok := onWorld(w, h.t); ok && p.dist(at) < best {
					h.cause, h.by, best = "barbed_wire", w.owner, p.dist(at)
				}
			}
		}
		if loss == 40 {
			for _, ph := range phones {
				if dt := ph.t - h.t; dt >= -0.1 && dt <= 0.7 && ph.p.dist(at) < 2 {
					h.cause, h.by = "phone", dokkaebi[side[h.label]]
				}
			}
		}
		if (loss == 12 || loss == 14) && h.cause == "" {
			for _, l := range lances {
				if dt := h.t - l.t; dt >= 0 && dt <= 10 && l.p.dist(at) < 3 && side[l.by] != side[h.label] {
					h.cause, h.by = "fire", l.by
				}
			}
			for _, ph := range phones {
				if dt := h.t - ph.t; dt >= 0 && dt <= 5 && ph.p.dist(at) < 4 {
					h.cause, h.by = "fire", dokkaebi[side[h.label]]
				}
			}
		}
		if loss == 20 {
			for i, w := range trips {
				p, ok := onWorld(w, h.t)
				for _, v := range trips[i+1:] {
					q, ok2 := onWorld(v, h.t)
					if ok && ok2 && v.owner == w.owner && p.dist(q) < 12 && bodyDist(at, p, q) < 0.5 {
						h.cause, h.by = "laser", w.owner
					}
				}
			}
		}
		if h.cause == "" {
			if by, ok := near(bloom, at, h.t, 6, 0.5); ok {
				h.cause, h.by = "razorbloom", by
			}
		}
		if h.cause == "" {
			if by, ok := near(frag, at, h.t, 6, 0.2); ok {
				h.cause, h.by = "frag", by
			}
		}
		if h.cause == "" {
			if by, ok := near(impact, at, h.t, 6, 0.15); ok {
				h.cause, h.by = "impact_grenade", by
			}
		}
		if h.cause == "" {
			i := sort.Search(len(shots), func(i int) bool { return shots[i].t >= h.t-0.3 })
			for ; i < len(shots) && shots[i].t <= h.t+0.05; i++ {
				s := shots[i]
				if side[s.by] == "" || side[s.by] == side[h.label] {
					continue
				}
				for z := 0.0; z <= 1.6; z += 0.8 {
					if s.p.dist(dvec{at[0], at[1], at[2] + z}) < 1 {
						h.cause, h.by = "bullet", s.by
					}
				}
			}
		}
		if h.cause != "" {
			continue
		}
		if by, ok := ended(charges, at, h.t, 4.5, -0.25, 0.2); ok {
			h.cause, h.by = "nitro_cell", by
		} else if by, ok := ended(ks79, at, h.t, 2.5, -0.3, 0.6); ok {
			h.cause, h.by = "impact_grenade", by
		}
		switch loss {
		case 3:
			for _, dt := range []float64{0, 0.6} {
				if by, ok := enemyOn(gus, h.label, at, h.t-dt, 1); ok && h.cause == "" {
					h.cause, h.by = "gu", by
				}
			}
		case 5:
			if by, ok := enemyOn(eyes, h.label, at, h.t, 6); ok && h.cause == "" {
				h.cause, h.by = "evil_eye", by
			}
			if by, ok := enemyOn(shockDrones, h.label, at, h.t, 3.5); ok && h.cause == "" {
				h.cause, h.by = "shock_drone", by
			}
			if by, ok := ended(airjabs, at, h.t, 4, -0.3, 0.6); ok && h.cause == "" && side[by] != side[h.label] {
				h.cause, h.by = "airjab", by
			}
			if operator[h.label] == "ORYX" && h.cause == "" {
				h.cause, h.by = "oryx_dash", h.label
			}
		case 15:
			if by, ok := enemyOn(traxes, h.label, at, h.t, 2); ok && h.cause == "" {
				h.cause, h.by = "trax", by
			}
		case 30:
			if by, ok := enemyOn(gates, h.label, at, h.t, 1.5); ok && h.cause == "" {
				h.cause, h.by = "surya_gate", by
			}
		}
		if h.cause == "" {
			i := sort.Search(len(lines), func(i int) bool { return lines[i].t >= h.t-0.3 })
			for ; i < len(lines) && lines[i].t <= h.t+0.05; i++ {
				s := lines[i]
				if side[s.by] != "" && side[s.by] != side[h.label] && bodyDist(at, s.a, s.c) < 0.5 {
					h.cause, h.by = "bullet", s.by
				}
			}
		}
	}
	for _, h := range b.healths {
		if h.cause != "" {
			b.info.Confidence["health.cause"] = deduced
			b.info.Confidence["health.by"] = deduced
			break
		}
	}
}

// selmaStages fills objects.follows for Ace's S.E.L.M.A.: each step of it is a
// new strip (format.SubGadgetArchetypes "SelmaStrip"). The strip that follows
// another one has the same owner, the same place within 0.1 m, is 0.45 to
// 0.6 m lower and comes 3 to 4.5 s after it: the S.E.L.M.A. went down for its
// second opening. A strip that nothing follows made one opening at most, and a
// player cannot go through it. On 725 Y11S1 to Y11S3 rounds: 366 S.E.L.M.A.
// with two strips, 6 with three or four, 101 with one.
func (b *builder) selmaStages() {
	tracks := b.objectTracks()
	type strip struct {
		i int
		t float64
		p dvec
	}
	var ss []strip
	for i, o := range b.objectRows {
		if format.SubGadgetArchetypes[o.typeID] != "SelmaStrip" {
			continue
		}
		if tr := tracks[o.label]; tr != nil && len(tr.t) > 0 {
			ss = append(ss, strip{i, tr.t[0], tr.p[0]})
		}
	}
	sort.Slice(ss, func(a, c int) bool { return ss[a].t < ss[c].t })
	taken := map[int]bool{}
	for k, s := range ss {
		o := &b.objectRows[s.i]
		for j := k - 1; j >= 0; j-- {
			q := ss[j]
			dt, dz := s.t-q.t, s.p[2]-q.p[2]
			if taken[j] || dt < 3 || dt > 4.5 || dz < -0.6 || dz > -0.45 || o.owner != b.objectRows[q.i].owner ||
				math.Hypot(s.p[0]-q.p[0], s.p[1]-q.p[1]) > 0.1 {
				continue
			}
			o.follows, taken[j] = b.objectRows[q.i].label, true
			b.info.Confidence["objects.follows"] = deduced
			break
		}
	}
}

// droppedGadgets fills objects.dropped_by for the gadgets an eliminated player
// leaves on the ground (kind loot), which other players can pick up: the player
// whose death (events.csv) is less than 1 s from the moment the object appears,
// less than 0.5 m from it. On 725 Y11S1 to Y11S3 rounds, 1 335 of the 1 345
// placed ones appear at a death, 0.10 m from the player (0.22 m for 90 %);
// objects.owner is empty for 556 of them.
func (b *builder) droppedGadgets() {
	tracks := b.objectTracks()
	pos := map[string][]posRow{}
	for _, p := range b.positions {
		pos[p.label] = append(pos[p.label], p)
	}
	for i := range b.objectRows {
		o := &b.objectRows[i]
		tr := tracks[o.label]
		if o.kind != "loot" || tr == nil || len(tr.t) == 0 {
			continue
		}
		best := 0.5
		for _, e := range b.events {
			if e.kind != "death" || math.Abs(e.t-tr.t[0]) > 1 {
				continue
			}
			ps := pos[e.player]
			k := sort.Search(len(ps), func(k int) bool { return ps[k].t > e.t }) - 1
			if k < 0 {
				continue
			}
			if d := (dvec{ps[k].x, ps[k].y, ps[k].z}).dist(tr.p[0]); d < best {
				o.droppedBy, best = e.player, d
			}
		}
		if o.droppedBy != "" {
			b.info.Confidence["objects.dropped_by"] = deduced
		}
	}
}

// otherWires are barbed wires under the ids of a loadout: Clash's secondary
// gadget and Sentry's first one. Near them, 16 of 22 and 21 of 25 losses
// without impact are of exactly 5, as near the barbed wire of the catalogue
// (91 of 118).
var otherWires = map[uint64]bool{0x37802D1979: true, 0x37802D1EFF: true}

// bodyDist is the distance from a player standing at p (the feet) to the
// segment ac, taken from the feet to 1.8 m above them.
func bodyDist(p, a, c dvec) float64 {
	best := math.Inf(1)
	for h := 0.0; h <= 1.8; h += 0.3 {
		best = math.Min(best, segDist(dvec{p[0], p[1], p[2] + h}, a, c))
	}
	return best
}

// segDist is the distance from p to the segment ab.
func segDist(p, a, c dvec) float64 {
	ab := sub3(c, a)
	l := dot3(ab, ab)
	if l == 0 {
		return p.dist(a)
	}
	t := math.Max(0, math.Min(1, dot3(sub3(p, a), ab)/l))
	return p.dist(dvec{a[0] + t*ab[0], a[1] + t*ab[1], a[2] + t*ab[2]})
}

// razorbloomBurst is the effect of a Razorbloom that bursts (effects.effect_id):
// on 725 Y11S1 to Y11S3 rounds its 303 effects are all in rounds with Thorn,
// 0.2 m from a Razorbloom Shell that leaves the world 3.0 to 3.1 s later.
const razorbloomBurst uint64 = 0x577C5B714E

// healCauses fills health.cause and health.by for a gain of health:
//   - revive: the first row after a down (state dbno before); by is the
//     nearest living teammate less than 2 m away, or else Finka of that side,
//     who can revive from afar. The event revive gives no reviver.
//   - finka: Finka's boost, a gain of more than 1 on two players or more of
//     Finka's side less than 0.1 s apart; by is Finka.
//   - kona: a gain of 20 less than 2.5 m from a Kona Station on the ground, then
//     the gains of 1 that follow it every 0.5 s at most; by is its owner.
//   - doc: a gain up to max_health + 20 that is none of these, with Doc in the
//     player's side; by is Doc. His stim before Y11S4.
//
// On 725 Y11S1 to Y11S3 rounds, 693 of the 724 gains: 54 revive (51 with a
// teammate 0.7 m away in the middle), 128 finka, 509 kona, 2 doc.
func (b *builder) healCauses() {
	side := map[string]string{}
	byOp := map[string]map[string]string{} // side -> operator -> player
	for _, p := range b.players {
		side[p.label] = p.side
		if byOp[p.side] == nil {
			byOp[p.side] = map[string]string{}
		}
		byOp[p.side][p.operator] = p.label
	}
	dead := map[string]float64{}
	for _, e := range b.events {
		if e.kind == "death" {
			dead[e.player] = e.t
		}
	}
	pos := map[string][]posRow{}
	for _, p := range b.positions {
		pos[p.label] = append(pos[p.label], p)
	}
	at := func(label string, t float64) (dvec, bool) {
		ps := pos[label]
		k := sort.Search(len(ps), func(k int) bool { return ps[k].t > t }) - 1
		if k < 0 {
			return dvec{}, false
		}
		return dvec{ps[k].x, ps[k].y, ps[k].z}, true
	}
	tracks := b.objectTracks()
	type station struct {
		p     dvec
		t     float64
		owner string
	}
	var konas []station
	for _, o := range b.objectRows {
		if tr := tracks[o.label]; tr != nil && len(tr.t) > 0 && format.GadgetArchetypes[o.typeID].Name == "Kona Station" {
			konas = append(konas, station{tr.p[0], tr.t[0], o.owner})
		}
	}
	type gain struct {
		i    int
		g    int
		prev *healthRow
	}
	var gains []gain
	last := map[string]int{}
	for i := range b.healths {
		h := &b.healths[i]
		prev, ok := last[h.label]
		last[h.label] = i
		if ok && h.health >= 0 && b.healths[prev].health >= 0 && h.health > b.healths[prev].health {
			gains = append(gains, gain{i, h.health - b.healths[prev].health, &b.healths[prev]})
		}
	}
	konaAt := map[string]float64{} // last kona gain of a player
	for _, x := range gains {
		h := &b.healths[x.i]
		s := side[h.label]
		switch {
		case x.prev.state == "dbno":
			h.cause = "revive"
			best := 2.0
			if p, ok := at(h.label, h.t); ok {
				for q, qs := range side {
					if q == h.label || qs != s {
						continue
					}
					if d, ok := dead[q]; ok && d < h.t {
						continue
					}
					if c, ok := at(q, h.t); ok && c.dist(p) < best {
						h.by, best = q, c.dist(p)
					}
				}
			}
			if h.by == "" {
				h.by = byOp[s]["FINKA"]
			}
		case x.g > 1 && byOp[s]["FINKA"] != "" && func() bool {
			n := 0
			for _, y := range gains {
				if y.g > 1 && y.prev.state != "dbno" && side[b.healths[y.i].label] == s && math.Abs(b.healths[y.i].t-h.t) < 0.1 {
					n++
				}
			}
			return n >= 2
		}():
			h.cause, h.by = "finka", byOp[s]["FINKA"]
		case x.g == 20:
			if p, ok := at(h.label, h.t); ok {
				for _, k := range konas {
					if k.t <= h.t && k.p.dist(p) < 2.5 {
						h.cause, h.by = "kona", k.owner
						konaAt[h.label] = h.t
					}
				}
			}
		case x.g == 1:
			if t, ok := konaAt[h.label]; ok && h.t-t <= 0.5 {
				h.cause, h.by = "kona", byOp[s]["THUNDERBIRD"]
				konaAt[h.label] = h.t
			}
		}
		if h.cause == "" && h.max > 0 && h.health == h.max+20 && byOp[s]["DOC"] != "" {
			h.cause, h.by = "doc", byOp[s]["DOC"]
		}
		if h.cause != "" {
			b.info.Confidence["health.cause"] = deduced
			b.info.Confidence["health.by"] = deduced
		}
	}
}

// objectEnds fills objects.end_cause and objects.ended_by for a gadget or a
// camera that goes away while it is on the ground (t_end, or a state other
// than world), in this order:
//   - shot: a shot (shots.csv) that ends less than 0.6 m from it, 0.6 s before
//     to 0.05 s after; ended_by is the shooter, of either side (Goyo's team
//     sets off its own Volcan by shooting it).
//   - frag, impact, ...: an effect of a known kind less than 4 m from it, 0.6 s
//     before to 0.1 s after; ended_by is the player of the effect.
//   - picked_up: it goes back to reserve with its owner less than 2 m away.
//
// Only the last time it goes away counts: a gadget picked up and put down again
// is judged on its last end. On 725 Y11S1 to Y11S3 rounds, of the 1 458
// defender gadgets that go away: 542 shot (339 by an attacker), 124 by an
// explosion (115 frag), 12 picked up. The attackers' gadgets mostly go away
// when used (a charge set off), and get no cause.
func (b *builder) objectEnds() {
	tracks := b.objectTracks()
	type shot struct {
		t  float64
		p  dvec
		by string
	}
	var shots []shot
	for _, r := range b.worldRows["shots.csv"] {
		shots = append(shots, shot{fnum(r[0]), rowVec(r, 6), r[1]})
	}
	sort.SliceStable(shots, func(i, j int) bool { return shots[i].t < shots[j].t })
	type blast struct {
		t        float64
		p        dvec
		kind, by string
	}
	var blasts []blast
	for _, r := range b.worldRows["effects.csv"] {
		if r[4] != "" && r[5] != "" {
			blasts = append(blasts, blast{fnum(r[0]), rowVec(r, 5), r[4], r[9]})
		}
	}
	reserve := map[string]float64{}
	for _, r := range b.worldRows["object_states.csv"] {
		if r[2] == "reserve" {
			if tr := tracks[r[1]]; tr != nil && tr.left && math.Abs(tr.end-fnum(r[0])) < 1e-6 {
				reserve[r[1]] = fnum(r[0])
			}
		}
	}
	pos := map[string][]posRow{}
	for _, p := range b.positions {
		pos[p.label] = append(pos[p.label], p)
	}
	for i := range b.objectRows {
		o := &b.objectRows[i]
		tr := tracks[o.label]
		if (o.kind != "gadget" && o.kind != "camera") || tr == nil || len(tr.t) == 0 {
			continue
		}
		end := math.NaN()
		switch {
		case tr.left:
			end = tr.end
		case o.end != "":
			end = fnum(o.end)
		}
		if math.IsNaN(end) {
			continue
		}
		p := tr.p[len(tr.p)-1]
		best := 0.6
		k := sort.Search(len(shots), func(k int) bool { return shots[k].t >= end-0.6 })
		for ; k < len(shots) && shots[k].t <= end+0.05; k++ {
			if d := shots[k].p.dist(p); d < best {
				o.endCause, o.endedBy, best = "shot", shots[k].by, d
			}
		}
		if o.endCause == "" {
			best = 4
			for _, x := range blasts {
				if d := x.p.dist(p); x.t >= end-0.6 && x.t <= end+0.1 && d < best {
					o.endCause, o.endedBy, best = x.kind, x.by, d
				}
			}
		}
		if _, ok := reserve[o.label]; ok && o.endCause == "" && o.owner != "" {
			ps := pos[o.owner]
			k := sort.Search(len(ps), func(k int) bool { return ps[k].t > end }) - 1
			if k >= 0 && (dvec{ps[k].x, ps[k].y, ps[k].z}).dist(p) < 2 {
				o.endCause, o.endedBy = "picked_up", o.owner
			}
		}
		if o.endCause != "" {
			b.info.Confidence["objects.end_cause"] = deduced
			b.info.Confidence["objects.ended_by"] = deduced
		}
	}
}
