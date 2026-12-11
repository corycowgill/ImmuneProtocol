import test from 'node:test';
import assert from 'node:assert/strict';
import { PerfOverlay, perfRequested } from '../dist/perf-overlay.mjs';

function fakeWorld() {
  const info = { autoReset: true, render: { calls: 0, triangles: 0 }, programs: [1, 2, 3], memory: { textures: 4, geometries: 5 }, reset() { this.render.calls = this.render.triangles = 0; } };
  const gl = { drawingBufferWidth: 1600, drawingBufferHeight: 900, getExtension: () => null };
  const renderer = { info, getContext: () => gl, getPixelRatio: () => 1 };
  return { renderer, quality: 'high', renderScale: { enabled: true }, drawTime: 0 };
}

// Drives frames through the hooks in the order game.mjs calls them.
function frames(overlay, world, count, start = 0, step = 16) {
  let now = start;
  for (let i = 0; i < count; i++, now += step) {
    overlay.begin(now);
    overlay.beforeRender(world);
    world.renderer.info.render.calls += 300;
    world.renderer.info.render.calls += 133;
    world.renderer.info.render.triangles += 2_440_000;
    overlay.afterRender(world);
    overlay.beforeUi();
    overlay.end(now);
  }
  return now;
}

test('?perf in the address turns the overlay on', () => {
  assert.equal(perfRequested('?perf'), true);
  assert.equal(perfRequested('?debug&perf'), true);
  assert.equal(perfRequested('?debug'), false);
  assert.equal(perfRequested(''), false);
});

test('switched off, the hooks touch nothing', () => {
  const element = { hidden: true, textContent: '' };
  const overlay = new PerfOverlay(element), world = fakeWorld();
  frames(overlay, world, 40);
  assert.equal(element.hidden, true);
  assert.equal(element.textContent, '');
  assert.equal(world.renderer.info.autoReset, true);
});

test('switched on, it shows the frame rate and the whole frame\'s draw calls', () => {
  const element = { hidden: true, textContent: '' };
  const overlay = new PerfOverlay(element), world = fakeWorld();
  overlay.setEnabled(true);
  frames(overlay, world, 40);
  clearTimeout(overlay.idle);
  assert.equal(element.hidden, false);
  const [rate, cpu, gpu, draws, memory] = element.textContent.split('\n');
  assert.match(rate, /^63 FPS {2}16\.0 ms/);
  assert.match(cpu, /^CPU [\d.]+ ms {2}sim [\d.]+ scene [\d.]+ draw [\d.]+ hud [\d.]+ ui [\d.]+$/);
  assert.match(gpu, /^GPU n\/a {2}1600×900 100% dynamic High$/);
  // Counts add up over every pass of the frame instead of showing only the last one.
  assert.match(draws, /^433 draws {2}2\.44M tris {2}3 shaders$/);
  assert.match(memory, /^4 textures {2}5 geometries/);
  assert.equal(world.renderer.info.autoReset, false);
  overlay.setEnabled(false);
  assert.equal(element.hidden, true);
  assert.equal(world.renderer.info.autoReset, true, 'the renderer goes back to clearing its counts per pass');
});

test('a long frame counts as a stutter', () => {
  const element = { hidden: true, textContent: '' };
  const overlay = new PerfOverlay(element), world = fakeWorld();
  overlay.setEnabled(true);
  let now = frames(overlay, world, 20);
  now = frames(overlay, world, 1, now + 90);
  frames(overlay, world, 20, now + 16);
  clearTimeout(overlay.idle);
  assert.match(element.textContent, /stutters 1\/10 s/);
  overlay.setEnabled(false);
});
