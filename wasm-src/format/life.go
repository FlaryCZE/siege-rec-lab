package format

import "sort"

// TimerAnchor is one TimerInSeconds write: the countdown shown from Tick on.
type TimerAnchor struct {
	Tick    int
	Seconds int
}

// Clock converts section ticks to the round clock using the TimerInSeconds
// writes of the HUD stream (prelude excluded).
type Clock struct {
	Anchors []TimerAnchor
	// ActionStart is the tick of the first write of the action phase: the last
	// jump of the countdown from <= 100 to a value > 100 (and > previous + 5).
	// It is the first anchor when no such jump exists, -1 without anchors.
	ActionStart int
}

// NewClock builds the clock from the HUD operations.
func NewClock(ops []Op) *Clock {
	c := &Clock{ActionStart: -1}
	for i := range ops {
		op := &ops[i]
		if op.Tick < 0 || !op.IsSet() || op.Hash != PropTimerInSeconds {
			continue
		}
		v, ok := op.U32()
		if !ok || v > 600 {
			continue
		}
		c.Anchors = append(c.Anchors, TimerAnchor{op.Tick, int(v)})
	}
	sort.SliceStable(c.Anchors, func(i, j int) bool { return c.Anchors[i].Tick < c.Anchors[j].Tick })
	if len(c.Anchors) == 0 {
		return c
	}
	start := 0
	for i := 1; i < len(c.Anchors); i++ {
		a, p := c.Anchors[i].Seconds, c.Anchors[i-1].Seconds
		if a > 100 && p <= 100 && a > p+5 {
			start = i
		}
	}
	c.ActionStart = c.Anchors[start].Tick
	return c
}

// Countdown returns the countdown (whole seconds) shown at tick.
func (c *Clock) Countdown(tick int) (int, bool) {
	i := sort.Search(len(c.Anchors), func(i int) bool { return c.Anchors[i].Tick > tick }) - 1
	if i < 0 {
		return 0, false
	}
	return c.Anchors[i].Seconds, true
}

// Elapsed returns the elapsed round time (s) at tick, on the same clock as the
// analyzer's other timeSecs fields (analysis.BuildTickElapsedMap): the sum of
// the countdown decrements since the first non-zero write, jumps up of more
// than 5 s counting 0, rescaled to totalDuration when the sum exceeds it, and
// interpolated linearly between writes (here on ticks instead of offsets).
func (c *Clock) Elapsed(tick int, totalDuration float64) float64 {
	type pt struct {
		tick int
		el   float64
	}
	var pts []pt
	cum := 0.0
	prev := -1
	for _, a := range c.Anchors {
		if a.Seconds <= 0 {
			continue
		}
		if prev >= 0 {
			d := float64(prev - a.Seconds)
			if d < 0 {
				d = -d
			}
			if a.Seconds > prev+5 {
				d = 0
			}
			cum += d
		}
		prev = a.Seconds
		pts = append(pts, pt{a.Tick, cum})
	}
	if len(pts) < 2 {
		return 0
	}
	if totalDuration > 0 && cum > totalDuration {
		s := totalDuration / cum
		for i := range pts {
			pts[i].el *= s
		}
	}
	if tick <= pts[0].tick {
		return 0
	}
	last := pts[len(pts)-1]
	if tick >= last.tick {
		return last.el
	}
	i := sort.Search(len(pts), func(i int) bool { return pts[i].tick >= tick })
	a0, a1 := pts[i-1], pts[i]
	if a1.tick == a0.tick {
		return a1.el
	}
	f := float64(tick-a0.tick) / float64(a1.tick-a0.tick)
	return a0.el + f*(a1.el-a0.el)
}

// LifeSample is the state of a PlayerLifeViewModel object after a tick.
type LifeSample struct {
	Tick      int
	Off       int // offset of the last op of the tick (0 for the action-start sample)
	Health    int
	MaxHealth int
	State     int // PlayerLifeState (H-321), -1 if never written
}

// LifeEvent is a PlayerLifeState transition after the action start.
type LifeEvent struct {
	Tick int
	Off  int
	// State reached: LifeDBNO (3, probable meaning H-322) or LifeDead (4,
	// validated H-323: 171/173 killfeed messages within 10 ticks).
	State int
}

// LifeTimeline returns the health series and the DBNO / death transitions of
// one PlayerLifeViewModel object.
//
// The prelude and the preparation phase carry the end state of the previous
// round and its reset (H-322), so the series starts with one sample at the
// action start (the state after every write up to that tick, normally
// PlayerLifeState 0 and Health = MaxHealth, 236/236), then one sample per later
// tick where Health, MaxHealth or PlayerLifeState changes. Events are counted
// only after the action start.
func LifeTimeline(ops []Op, lifeObj uint64, actionStart int) ([]LifeSample, []LifeEvent) {
	if lifeObj == 0 {
		return nil, nil
	}
	cur := LifeSample{Health: -1, MaxHealth: -1, State: -1}
	written := false
	var samples []LifeSample
	var events []LifeEvent
	emitted := false
	lastTick := -2
	flush := func() {
		if !written {
			return
		}
		if len(samples) > 0 {
			p := samples[len(samples)-1]
			if p.Health == cur.Health && p.MaxHealth == cur.MaxHealth && p.State == cur.State {
				return
			}
		}
		samples = append(samples, cur)
	}
	for i := range ops {
		op := &ops[i]
		if op.Obj != lifeObj || !op.IsSet() {
			continue
		}
		if op.Hash != PropHealth && op.Hash != PropMaxHealth && op.Hash != PropPlayerLifeState {
			continue
		}
		v, ok := op.U32()
		if !ok {
			continue
		}
		if op.Tick > actionStart && !emitted {
			// Action-start sample: state after every write up to actionStart.
			start := cur
			start.Tick, start.Off = actionStart, 0
			if written {
				samples = append(samples, start)
			}
			emitted = true
		}
		if emitted && op.Tick != lastTick && lastTick > actionStart {
			flush()
		}
		if op.Hash == PropPlayerLifeState && emitted {
			s := int(v)
			if (s == LifeDBNO || s == LifeDead) && s != cur.State {
				events = append(events, LifeEvent{Tick: op.Tick, Off: op.Off, State: s})
			}
		}
		switch op.Hash {
		case PropHealth:
			cur.Health = int(v)
		case PropMaxHealth:
			cur.MaxHealth = int(v)
		case PropPlayerLifeState:
			cur.State = int(v)
		}
		cur.Tick, cur.Off = op.Tick, op.Off
		written = true
		lastTick = op.Tick
	}
	if !emitted && written && actionStart >= 0 {
		start := cur
		start.Tick, start.Off = actionStart, 0
		samples = append(samples, start)
		emitted = true
	}
	if emitted && lastTick > actionStart {
		flush()
	}
	return samples, events
}
