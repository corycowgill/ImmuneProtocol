// The frame-rate governor. The arenas are fill-rate bound on modest graphics cards, so when the
// frame rate sags the canvas is drawn with fewer pixels and scaled back up, then restored once
// there is headroom again. Where fewer pixels alone would leave a soft picture for good, it also
// takes steps down a plan (graphics-presets.mjs): detail goes before sharpness does.
// Pure bookkeeping: the renderer asks for `scale` and `step` and applies them.
const WINDOW = .5; // Seconds of frames behind each decision.
// One missed frame in a window is a hiccup, at any rate. Two or more, window after window, is
// judder, and worth a few pixels: on a 60 Hz screen that is anything under 58 fps.
const LOW = 58 / 60, HIGH = 59.4 / 60;
const SEVERE = .8; // Below this share of the target there is no waiting for a second window.
const PROBATION = 40; // Windows in which a raise that costs frames is taken back.
const RETRY = 30; // Seconds before the first retry of a raise that failed; doubled each time.
// Shares of a frame's time the card was seen to need. Below SPARE it is not what holds the frames
// up (the screen's own beat, a battery saver or the processor is); above BUSY it is. In between
// the interface or another program may be sharing the card, so only a try will tell.
const SPARE = .4, BUSY = .85;
const STRAIN = 9; // Seconds of a soft picture, or a quarter as many of a slow one, that cost a step.
const SETTLED = 20; // Seconds without a change after which a setting is worth remembering.
const REST = 60; // Seconds between a step down and the first try at taking it back.
const LOADED = .75; // Share of a frame an empty arena may take: a fight needs the rest.
const ROOM = .8; // Share of a frame that the card may be seen to need after a raise.
const FIXED = [{ floor: .6 }];

export class RenderScale {
  // plan: the steps the picture may take, best first. Each has the lowest scale it may be drawn at
  // (`floor`); `soft`, the scale under which the next step is the better picture; `gain`, the share
  // of a frame that is left once it is taken; `swift`, for a screen faster than the target, the
  // scale above which the screen's own rate comes before more pixels.
  // start: the scale a mission begins at. onSettle(governor): a setting has held for a while.
  constructor({ plan = FIXED, start = 1, onSettle = null } = {}) {
    Object.assign(this, { plan, start, first: 0, target: 60, limit: Infinity, screen: 0, lid: 1, enabled: true, onSettle });
    this.reset();
  }

  // Another plan, begun at the given scale and step.
  configure({ plan = FIXED, start = 1, step = 0, lid = 1 } = {}) {
    Object.assign(this, { plan, start, lid, first: Math.min(step, plan.length - 1) });
    this.reset();
  }

  // limit: frames are not drawn faster than this, however fast the screen.
  setTarget(fps, limit = Infinity) {
    this.limit = limit;
    if (fps === this.target) return;
    this.target = fps;
    this.reset();
  }

  // How often the screen shows a new picture, measured while nothing else was going on.
  setScreen(fps) {
    this.screen = fps > 0 ? fps : 0;
  }

  get floor() { return this.plan[this.step].floor; }

  // The frame rate to hold at a scale. A 50 Hz screen or a battery saver's 30 is all there is to
  // reach; a faster screen than the target is only worth pixels where the plan says so.
  goal(scale = this.scale) {
    const { target, screen } = this;
    if (this.hold > 0) return this.pace;
    if (screen && screen < target * .95) return screen;
    const fast = Math.min(screen, this.limit);
    return fast > target && scale > (this.plan[this.step].swift ?? Infinity) ? fast : target;
  }
  get low() { return this.goal() * LOW; }
  get high() { return this.goal() * HIGH; }

  reset() {
    this.step = this.first;
    this.scale = Math.max(this.floor, Math.min(this.lid, this.start));
    this.rest = REST;
    this.sinceStep = Infinity;
    this.newScene(0);
  }

  // Nothing better to begin a mission with than the present setting.
  get atBest() { return !this.step && this.scale >= Math.min(this.lid, this.plan[0].cautious ? this.start : 1); }

  // Another arena costs something else: what failed in the last one may work here. Its first
  // second is only watched.
  newScene(watch = 2) {
    this.settle = watch;
    this.time = this.frames = this.longest = this.gaps = this.steady = this.strain = this.quiet = 0;
    this.slow = this.busy = this.trial = null;
    // For `hold` seconds, `pace` is taken for all the frames there are to have: something other
    // than the card sets it.
    this.hold = this.pace = this.held = 0;
    this.backoff = 60;
    this.raise = null;
    this.ceiling = this.failed = 1;
    this.ceilingTime = 0;
    this.ceilingWait = RETRY;
  }

  // A few times a second: how long after a frame began the card was last seen still at work on it,
  // in seconds. 0 if it was done by the first look, as it is when it waits for the processor.
  probe(seconds) {
    const share = Math.min(2, seconds * this.goal());
    this.looks = this.busy == null ? 1 : this.looks + 1;
    this.busy = this.busy == null ? share : this.busy * .65 + share * .35;
  }

  // Feed the real time between two frames. Returns true when the scale or the step changed.
  // calm: nothing is attacking, so a change for the better will not be noticed.
  sample(seconds, calm = false) {
    if (!this.enabled) return false;
    // A pause, a debugger, a loading screen or a hidden tab says nothing about rendering speed, nor
    // do the first frames after it. A run of such frames does: that is a card far out of its depth.
    if (!(seconds > 0) || seconds > .25 && (seconds > 3 || ++this.gaps < 4)) {
      this.time = this.frames = this.longest = 0;
      this.slow = null;
      this.settle = Math.max(this.settle, 1);
      return false;
    }
    if (seconds <= .25) this.gaps = 0;
    this.time += seconds;
    this.frames++;
    this.longest = Math.max(this.longest, seconds);
    if (this.time < WINDOW) return false;
    const { time: elapsed, frames } = this;
    const fps = frames / elapsed;
    // The rate without the window's longest frame: one hitch must not pass for a collapse.
    const even = frames > 3 ? (frames - 1) / (elapsed - this.longest) : fps;
    this.time = this.frames = this.longest = 0;
    if (fps > (this.screen || this.target) * 1.05) this.screen = fps; // Faster than it was taken for.
    this.quiet += elapsed;
    this.sinceStep += elapsed;
    if (this.quiet >= SETTLED && this.quiet - elapsed < SETTLED) this.onSettle?.(this);
    if (this.ceilingTime > 0 && (this.ceilingTime -= elapsed) <= 0) this.ceiling = 1;
    // The window after a change includes reallocating the drawing buffer.
    if (this.settle > 0) {
      this.settle--;
      return false;
    }
    if (this.hold > 0) {
      this.hold -= elapsed;
      if (fps > this.pace * 1.05) this.pace = fps;
      if (this.pace > this.target * LOW) this.hold = 0;
    }
    // While something else sets the pace, which it does unevenly, only the card's own trouble counts.
    if (fps < this.low && elapsed * this.goal() - frames > 1.1 && (!(this.hold > 0) || this.bound || fps < this.pace * .7)) {
      this.steady = 0;
      if (this.spare(fps)) return this.excuse(fps);
      // One bad window may be a single hitch; a second in a row is the frame's real cost.
      const before = this.slow;
      this.slow = even;
      if (before == null && even >= this.goal() * SEVERE) return this.wear(elapsed, true);
      this.slow = null;
      return this.lower(before == null ? even : (even + before) / 2) || this.wear(elapsed, true);
    }
    this.held = Math.max(this.held, this.busy ?? 0);
    this.slow = this.trial = null;
    if (this.raise && --this.raise.windows <= 0) {
      // It held. If that was past the last failure, the load has changed: forget the failures.
      if (this.scale > this.failed) this.ceilingWait = RETRY;
      this.raise = null;
    }
    if (this.wear(elapsed, false)) return true;
    if (calm && this.recover()) return true;
    // A battery saver's screen is no reason to work harder than the start did.
    const top = Math.min(this.lid, this.ceiling, this.screen && this.screen < this.target * .95 ? Math.max(this.start, this.floor) : 1);
    if (this.scale >= top || this.hold > 0) {
      this.steady = 0;
      return false;
    }
    const next = Math.min(top, this.scale * 1.1), goal = this.goal(next);
    if (fps < goal * HIGH) {
      this.steady = 0;
      return false;
    }
    if ((this.steady += elapsed) < 4) return false;
    this.steady = 0;
    // The card is known to have no room for it, or none to spare for the next fight.
    if (this.busy * goal / this.goal() * (next / this.scale) ** 2 > (goal > this.target ? ROOM * .8 : ROOM)) return false;
    this.raise = { from: this.scale, windows: PROBATION };
    return this.change(next);
  }

  // The card, not the processor or the screen, is what holds the frames up.
  get bound() { return this.busy != null && this.looks > 1 && this.busy > BUSY; }

  // It cannot be: it is done long before the next frame is due, or the rate has halved (a battery
  // saver) with the card no busier than when the frames came in time.
  spare(fps) {
    const { busy, looks, held } = this;
    return busy != null && looks > 1 && (busy < SPARE || busy < .75 && busy <= held * 1.05 && fps < this.goal() * .6);
  }

  // Frames that are late through no fault of the card: their rate is the one to hold for now, and
  // pixels given up for nothing are given back.
  excuse(fps, seconds = 5) {
    const { trial } = this;
    Object.assign(this, { pace: fps, hold: seconds, slow: null, trial: null, strain: 0 });
    return !!trial && this.useless(trial, fps) && this.change(trial.from);
  }

  // Close to the target a drop that works gains only a few frames, so it is judged by how much of
  // the gap it closed.
  useless(trial, fps) {
    return fps - trial.fps < Math.min(trial.fps * .12, (trial.goal - trial.fps) * .4);
  }

  lower(fps) {
    // A raise that costs frames straight away goes back to where it came from, and waits longer
    // before each new try: every one is a visible stumble.
    if (this.raise) {
      const { from } = this.raise;
      this.raise = null;
      this.ceiling = this.failed = from;
      this.ceilingTime = this.ceilingWait;
      this.ceilingWait = Math.min(480, this.ceilingWait * 2);
      return this.change(from);
    }
    // Fewer pixels did not help: the display is capped below the target or the CPU is the limit,
    // so give the sharpness back and stop trying for a while.
    const { trial, floor } = this, goal = this.goal();
    if (trial && !this.bound && (trial.drops >= 2 || this.scale <= floor) && this.useless(trial, fps)) {
      this.excuse(fps, this.backoff);
      this.backoff = Math.min(480, this.backoff * 2);
      return true;
    }
    if (this.scale <= floor) return false;
    this.trial ??= { from: this.scale, fps, goal, drops: 0 };
    this.trial.drops++;
    // Frame time follows the pixel count, which follows the square of the scale.
    const share = Math.min(.93, Math.max(.8, Math.sqrt(fps / goal)));
    // A fast screen's extra frames are not worth going below the size they were promised at.
    const least = Math.max(floor, goal > this.target ? this.plan[this.step].swift : 0);
    return this.change(Math.max(least, this.scale * share));
  }

  // A picture that stays soft, or stays slow with no pixels left to give, loses detail instead.
  wear(elapsed, slow) {
    const { floor, soft = 0 } = this.plan[this.step];
    const stuck = slow && this.scale <= floor;
    if (this.step >= this.plan.length - 1 || !stuck && this.scale >= soft) {
      this.strain = 0;
      return false;
    }
    if ((this.strain += stuck ? elapsed * 4 : elapsed) < STRAIN) return false;
    // A step that was only just taken back waits longer before the next try.
    if (this.sinceStep < 120 && this.recovered) this.rest = Math.min(960, this.rest * 2);
    this.recovered = false;
    this.step++;
    // What the step saves goes into pixels, unless the frames need it.
    return this.stepped(slow ? this.scale : this.scale / Math.sqrt(this.plan[this.step].gain));
  }

  // The step before is paid for with a few pixels, so it must leave the picture sharp enough to stay.
  recover() {
    if (!this.step || this.sinceStep < this.rest || this.quiet < 10 || this.raise) return false;
    const scale = this.scale * Math.sqrt(this.plan[this.step].gain), { floor, soft = floor } = this.plan[this.step - 1];
    if (scale < soft * 1.12) return false;
    this.step--;
    this.recovered = true;
    return this.stepped(scale);
  }

  // Detail fades over a second or two (World.fadeDetail), so its effect is judged after that.
  stepped(scale) {
    this.strain = this.sinceStep = 0;
    this.trial = this.raise = this.slow = null;
    return this.change(Math.max(this.floor, Math.min(this.lid, scale)), 3);
  }

  change(scale, settle = 1) {
    this.scale = scale;
    this.settle = settle;
    this.busy = null;
    this.held = this.quiet = 0;
    return true;
  }

  // The loading screen timed the arena on the card at the present setting: `least` and `most`
  // are the milliseconds it can have taken (they differ where the processor was the slower of the
  // two). Returns true if it chose another setting, which should then be timed in turn.
  // rise: it may also go up from here, to no more than `start` on a plan that starts low.
  fit(least, most, rise = true) {
    const { plan, scale: from, step: before, limit, screen } = this;
    const room = 1000 / Math.min(60, this.target, screen || Infinity) * LOADED, soft = step => plan[step].soft ?? plan[step].floor;
    if (least > room) {
      this.scale *= Math.sqrt(room / least);
      while (this.step < plan.length - 1 && this.scale < soft(this.step)) this.scale /= Math.sqrt(plan[++this.step].gain);
    } else if (rise && most < room * .6) {
      this.scale *= Math.sqrt(room * .85 / most);
      while (this.step && this.scale * Math.sqrt(plan[this.step].gain) >= soft(this.step - 1) * 1.12) this.scale *= Math.sqrt(plan[this.step--].gain);
    }
    // The rate of a fast screen comes before pixels, down to the size where the plan says it does.
    const { swift = 1 } = plan[this.step], fast = 1000 / Math.min(screen, limit) * LOADED;
    if (this.scale > swift && fast < room) this.scale = Math.max(swift, Math.min(this.scale, from * Math.sqrt(fast / most)));
    const top = Math.min(this.lid, plan[0].cautious ? this.start : 1);
    this.scale = Math.max(this.floor, Math.min(top, this.scale));
    if (this.step === before && Math.abs(this.scale / from - 1) < .03) {
      this.scale = from;
      return false;
    }
    this.newScene();
    return true;
  }
}

// The screen's own rate, from the times between frames while nothing else was going on; 0 if they
// are too uneven to say.
export function screenRate(gaps) {
  const sorted = [...gaps].sort((a, b) => a - b), beat = sorted[sorted.length >> 1];
  const steady = sorted.filter(gap => Math.abs(gap - beat) < beat * .12).length;
  return sorted.length >= 6 && steady >= sorted.length * .75 && beat < 60 ? 1000 / beat : 0;
}

// What a device was found to hold, as saved between visits: { pixels, step } of the canvas, and on
// a phone the largest canvas it is known to have carried (`proven`), one it was only trying when
// the page died (`trying`) and the size not to go beyond since then (`lid`). null if unreadable.
export function readPicture(text) {
  try {
    const saved = JSON.parse(text), size = value => value > 1e4 && value < 1e8 ? Math.round(value) : 0;
    if (!saved || !size(saved.pixels)) return null;
    const picture = { pixels: size(saved.pixels), step: Number.isInteger(saved.step) && saved.step > 0 ? Math.min(9, saved.step) : 0 };
    for (const key of ['proven', 'lid']) if (size(saved[key])) picture[key] = size(saved[key]);
    for (const key of ['trying', 'low']) if (saved[key] === true) picture[key] = true;
    return picture;
  } catch { return null; }
}

// Keep the deadline independent of the actual simulation timestamp. For example,
// at 90 FPS on a 120 Hz display, carry the fractional refresh into the next frame.
export class FrameLimiter {
  due(now, limit, lastFrame) {
    if (!limit || !lastFrame || limit !== this.limit) {
      this.limit = limit;
      this.next = now;
    }
    if (!limit) return true;
    if (now + 1 < this.next) return false;
    const interval = 1000 / limit;
    this.next = (now - this.next >= interval ? now : this.next) + interval;
    return true;
  }
}
