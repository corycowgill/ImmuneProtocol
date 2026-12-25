// Settings > Video > Performance overlay (or ?perf in the address): the frame rate and where each
// frame's time goes, to find what makes play stutter on a given machine. It only measures; with
// the overlay off every hook returns at once.
//
// CPU is the main thread's time for one frame of play, split into the simulation and input
// ("sim"), the world's scene update ("scene"), handing the frame to the GPU ("draw"), the HUD's
// page elements ("hud") and drawing the interface canvas ("ui"). GPU is the graphics card's time for the world, read back a few frames late
// through EXT_disjoint_timer_query_webgl2 where the browser offers it.
const REFRESH_MS = 250;
const WINDOW_MS = 1000;
// A frame this long reads as a stutter; the count covers the last ten seconds.
const HITCH_MS = 50;
const HITCH_SPAN_MS = 10000;
const MAX_PENDING = 6;

const fixed = (value, digits = 1) => Number.isFinite(value) ? value.toFixed(digits) : '--';
const count = value => value >= 1e6 ? (value / 1e6).toFixed(2) + 'M' : value >= 1e4 ? Math.round(value / 1e3) + 'k' : String(value);

const emptySum = () => ({ frames: 0, intervals: 0, interval: 0, worst: 0, cpu: 0, sim: 0, scene: 0, draw: 0, hud: 0, ui: 0, gpu: 0, gpuFrames: 0 });

export function perfRequested(search = globalThis.location?.search ?? '') {
  return new URLSearchParams(search).has('perf');
}

export class PerfOverlay {
  constructor(element) {
    this.element = element;
    this.enabled = false;
    this.renderer = null;
    this.timer = null;
    this.gl = null;
    this.free = [];
    this.pending = [];
    this.active = null;
    this.hitches = [];
    this.clear();
  }

  clear() {
    this.sum = emptySum();
    this.window = [];
    this.since = 0;
    this.previous = 0;
  }

  setEnabled(on) {
    on = !!on;
    if (on === this.enabled) return;
    this.enabled = on;
    this.clear();
    this.hitches.length = 0;
    if (!on) {
      clearTimeout(this.idle);
      this.element.hidden = true;
      this.release();
    }
  }

  // Start of a frame of play; `now` is the animation frame's time.
  begin(now) {
    if (!this.enabled) return;
    this.interval = this.previous ? now - this.previous : 0;
    this.previous = now;
    this.since ||= now;
    this.started = performance.now();
    this.rendered = false;
    this.uiStart = 0;
  }

  // Around World.render: the simulation is done, the world is about to update and draw.
  beforeRender(world) {
    if (!this.enabled || !this.started) return;
    this.attach(world.renderer);
    const at = performance.now();
    this.sum.sim += at - this.started;
    this.renderStart = at;
    this.renderer.info.reset();
    this.gpuBegin();
  }

  afterRender(world) {
    if (!this.enabled || !this.renderStart) return;
    this.gpuEnd();
    const at = performance.now(), whole = at - this.renderStart;
    const draw = Math.min(whole, world.drawTime ?? 0);
    this.sum.draw += draw;
    this.sum.scene += whole - draw;
    this.hudStart = at;
    this.renderStart = 0;
    this.rendered = true;
    this.world = world;
  }

  // The HUD's page elements are written; the interface canvas is drawn next.
  beforeUi() {
    if (!this.enabled || !this.rendered) return;
    const at = performance.now();
    this.sum.hud += at - this.hudStart;
    this.uiStart = at;
  }

  // End of the frame, after the interface is drawn.
  end(now) {
    if (!this.enabled || !this.started) return;
    const at = performance.now(), start = this.started;
    this.started = 0;
    if (!this.rendered) return;
    const { sum, interval } = this;
    if (interval) {
      sum.interval += interval;
      sum.intervals++;
      sum.worst = Math.max(sum.worst, interval);
      if (interval > HITCH_MS) this.hitches.push(now);
    }
    if (this.uiStart) sum.ui += at - this.uiStart;
    else sum.hud += at - this.hudStart;
    this.uiStart = 0;
    sum.cpu += at - start;
    sum.frames++;
    // The renderer's counts for this frame, kept from beforeRender on (see attach()).
    this.calls = this.renderer.info.render.calls;
    this.triangles = this.renderer.info.render.triangles;
    this.gpuCollect();
    if (now - this.since >= REFRESH_MS) this.show(now);
  }

  attach(renderer) {
    if (renderer === this.renderer) return;
    this.release();
    this.renderer = renderer;
    // Several passes draw one frame (scene, weapon, effects), so counts are kept for the whole
    // frame instead of being cleared by every pass.
    renderer.info.autoReset = false;
    const gl = renderer.getContext();
    this.gl = gl;
    this.timer = gl.getExtension?.('EXT_disjoint_timer_query_webgl2') ?? null;
  }

  release() {
    if (this.renderer) this.renderer.info.autoReset = true;
    if (this.gl) {
      if (this.active) this.gl.endQuery(this.timer.TIME_ELAPSED_EXT);
      for (const query of [...this.free, ...this.pending, ...(this.active ? [this.active] : [])]) this.gl.deleteQuery(query);
    }
    this.renderer = this.gl = this.timer = this.active = null;
    this.free.length = this.pending.length = 0;
  }

  gpuBegin() {
    const { gl, timer } = this;
    if (!timer || this.active || this.pending.length >= MAX_PENDING) return;
    const query = this.free.pop() ?? gl.createQuery();
    gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    this.active = query;
  }

  gpuEnd() {
    if (!this.active) return;
    this.gl.endQuery(this.timer.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  gpuCollect() {
    const { gl, timer } = this;
    if (!timer || !this.pending.length) return;
    // A disjoint event (power state change, context switch) spoils every timing in flight.
    const disjoint = gl.getParameter(timer.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const query = this.pending[0];
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      if (!disjoint) {
        this.sum.gpu += gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        this.sum.gpuFrames++;
      }
      this.free.push(query);
    }
  }

  show(now) {
    const s = this.sum, frames = Math.max(1, s.frames);
    const elapsed = now - this.since;
    // Averages over about a second, refreshed four times a second.
    const parts = this.window;
    parts.push({ ...s, elapsed });
    let total = parts.reduce((sum, part) => sum + part.elapsed, 0);
    while (parts.length > 1 && total - parts[0].elapsed >= WINDOW_MS) total -= parts.shift().elapsed;
    const add = key => parts.reduce((sum, part) => sum + part[key], 0);
    const n = Math.max(1, add('frames')), gaps = add('intervals'), intervals = add('interval');
    const fps = intervals > 0 ? 1000 * gaps / intervals : 0;
    const worst = Math.max(...parts.map(part => part.worst));
    const gpuFrames = add('gpuFrames');
    while (this.hitches.length && now - this.hitches[0] > HITCH_SPAN_MS) this.hitches.shift();

    const renderer = this.renderer, world = this.world, info = renderer?.info;
    const avg = key => fixed(add(key) / n);
    const lines = [
      `${fps < 10 ? fixed(fps) : Math.round(fps)} FPS  ${fixed(gaps ? intervals / gaps : NaN)} ms  worst ${fixed(worst)}  stutters ${this.hitches.length}/10 s`,
      `CPU ${avg('cpu')} ms  sim ${avg('sim')} scene ${avg('scene')} draw ${avg('draw')} hud ${avg('hud')} ui ${avg('ui')}`,
    ];
    let gpu = this.timer ? `GPU ${gpuFrames ? fixed(add('gpu') / gpuFrames) + ' ms' : '--'}` : 'GPU n/a';
    if (renderer && world) {
      const gl = this.gl, ratio = renderer.getPixelRatio() / (globalThis.devicePixelRatio || 1);
      const dynamic = world.fixedScale == null && world.renderScale?.enabled !== false;
      // After the quality, the steps of detail the governor has taken from it.
      const lean = world.renderScale?.step ? ' -' + world.renderScale.step : '';
      gpu += `  ${gl.drawingBufferWidth}×${gl.drawingBufferHeight} ${Math.round(ratio * 100)}% ${dynamic ? 'dynamic' : 'fixed'} ${world.quality[0].toUpperCase() + world.quality.slice(1)}${lean}`;
      lines.push(gpu, `${count(this.calls ?? 0)} draws  ${count(this.triangles ?? 0)} tris  ${info.programs?.length ?? 0} shaders`);
      const heap = globalThis.performance?.memory?.usedJSHeapSize;
      lines.push(`${info.memory.textures} textures  ${info.memory.geometries} geometries${heap ? `  ${Math.round(heap / 1048576)} MB heap` : ''}`);
    } else lines.push(gpu);
    const text = lines.join('\n');
    if (this.element.textContent !== text) this.element.textContent = text;
    this.element.hidden = false;
    // No frames of play (paused, menus): the numbers would go stale, so the overlay steps aside.
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { this.element.hidden = true; this.previous = 0; }, 1000);
    this.sum = emptySum();
    this.since = now;
  }
}
