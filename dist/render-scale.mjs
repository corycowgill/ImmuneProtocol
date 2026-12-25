// Dynamic resolution. The arenas are fill-rate bound on modest GPUs, so when the frame rate
// sags the canvas is drawn with fewer pixels and scaled back up, then restored once there is
// headroom again. Pure bookkeeping: the renderer asks for the scale and applies it.
const WINDOW = .5; // Seconds of frames behind each decision.
// On a 60 Hz screen one missed frame in a window still reads 58.06 fps: that is a hiccup. Two or
// more, window after window, is judder, and worth a few pixels.
const LOW = 58 / 60, HIGH = 59.4 / 60;
const SEVERE = .8; // Below this share of the target there is no waiting for a second window.
const PROBATION = 4; // Windows in which a raise that costs frames is taken back.
const RETRY = 30; // Seconds before the first retry of a raise that failed; doubled each time.

export class RenderScale {
  constructor({ floor = .6, low = LOW * 60, high = HIGH * 60 } = {}) {
    Object.assign(this, { floor, low, high, target: 60, enabled: true });
    this.reset();
  }

  setTarget(fps) {
    if (fps === this.target) return;
    this.target = fps;
    this.low = fps * LOW;
    this.high = fps * HIGH;
    this.reset();
  }

  reset() {
    this.scale = 1;
    this.settle = this.hold = 0;
    this.trial = null;
    this.newScene();
  }

  // Another arena costs something else: what failed in the last one may work here.
  newScene() {
    this.time = this.frames = this.steady = 0;
    this.slow = null;
    this.backoff = 30;
    this.raise = null;
    this.ceiling = this.failed = 1;
    this.ceilingTime = 0;
    this.ceilingWait = RETRY;
  }

  // Feed the real time between two frames. Returns true when the scale changed.
  sample(seconds) {
    if (!this.enabled) return false;
    // A pause, a loading screen or a hidden tab says nothing about rendering speed.
    if (!(seconds > 0) || seconds > .25) {
      this.time = this.frames = 0;
      this.slow = null;
      return false;
    }
    this.time += seconds;
    this.frames++;
    if (this.time < WINDOW) return false;
    const fps = this.frames / this.time;
    const elapsed = this.time;
    this.time = this.frames = 0;
    if (this.ceilingTime > 0 && (this.ceilingTime -= elapsed) <= 0) this.ceiling = 1;
    // The window after a change includes reallocating the drawing buffer.
    if (this.settle > 0) {
      this.settle--;
      return false;
    }
    if (this.hold > 0) {
      this.hold -= elapsed;
      return false;
    }
    if (fps < this.low) {
      this.steady = 0;
      // One bad window may be a single hitch; a second in a row is the frame's real cost.
      const { slow } = this;
      this.slow = fps;
      if (slow == null && fps >= this.target * SEVERE) return false;
      this.slow = null;
      return this.lower(slow == null ? fps : (fps + slow) / 2);
    }
    this.slow = this.trial = null;
    if (this.raise && --this.raise.windows <= 0) {
      // It held. If that was past the last failure, the load has changed: forget the failures.
      if (this.scale > this.failed) this.ceilingWait = RETRY;
      this.raise = null;
    }
    if (fps < this.high || this.scale >= this.ceiling) {
      this.steady = 0;
      return false;
    }
    if ((this.steady += elapsed) < 4) return false;
    this.steady = 0;
    this.raise = { from: this.scale, windows: PROBATION };
    return this.change(Math.min(this.ceiling, this.scale * 1.1));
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
    // so give the sharpness back and stop trying for a while. Close to the target a drop that
    // works gains only a few frames, so it is judged by how much of the gap it closed.
    const { trial } = this;
    if (trial && (trial.drops >= 2 || this.scale <= this.floor)
      && fps - trial.fps < Math.min(trial.fps * .12, (this.target - trial.fps) * .4)) {
      this.trial = null;
      this.hold = this.backoff;
      this.backoff = Math.min(240, this.backoff * 2);
      return this.change(trial.from);
    }
    if (this.scale <= this.floor) return false;
    this.trial ??= { from: this.scale, fps, drops: 0 };
    this.trial.drops++;
    // Frame time follows the pixel count, which follows the square of the scale.
    const step = Math.min(.93, Math.max(.8, Math.sqrt(fps / this.target)));
    return this.change(Math.max(this.floor, this.scale * step));
  }

  change(scale) {
    this.scale = scale;
    this.settle = 1;
    return true;
  }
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
