import test from 'node:test';
import assert from 'node:assert/strict';
import { RenderScale, FrameLimiter } from '../dist/render-scale.mjs';

// Feeds whole seconds of frames at a rate that can depend on the current scale.
function run(governor, seconds, fpsAt) {
  for (let second = 0; second < seconds; second++) {
    const fps = fpsAt(governor.scale);
    for (let frame = 0; frame < fps; frame++) governor.sample(1 / fps);
  }
}

test('holds full resolution while the frame rate is healthy', () => {
  const governor = new RenderScale();
  run(governor, 30, () => 60);
  assert.equal(governor.scale, 1);
});

test('sheds pixels when fill-bound and settles without oscillating', () => {
  const governor = new RenderScale();
  // 38 fps at full resolution, frame time proportional to pixel count, capped by vsync.
  const fill = scale => Math.min(60, 38 / (scale * scale));
  run(governor, 20, fill);
  assert.ok(governor.scale < 1 && governor.scale >= governor.floor);
  assert.ok(fill(governor.scale) >= governor.low);
  const settled = [];
  for (let i = 0; i < 60; i++) { run(governor, 1, fill); settled.push(governor.scale); }
  assert.ok(new Set(settled.slice(30)).size <= 2, 'scale keeps changing');
});

test('restores resolution once the load passes', () => {
  const governor = new RenderScale();
  run(governor, 12, scale => Math.min(60, 30 / (scale * scale)));
  assert.ok(governor.scale < 1);
  run(governor, 60, () => 60);
  assert.equal(governor.scale, 1);
});

test('gives the sharpness back when fewer pixels do not help', () => {
  const governor = new RenderScale();
  run(governor, 12, () => 30); // A 30 Hz cap or a CPU limit.
  assert.equal(governor.scale, 1);
  assert.ok(governor.hold > 0);
});

// Plays `seconds` on a 60 Hz screen: 3 ms of fixed cost plus pixels that take the rest of `full` ms.
function play(governor, seconds, full) {
  let resizes = 0, time = 0, frames = 0;
  while (time < seconds) {
    const frame = Math.max(1000 / 60, 3 + ((typeof full === 'function' ? full(time) : full) - 3) * governor.scale ** 2) / 1000;
    time += frame;
    frames++;
    if (governor.sample(frame)) resizes++;
  }
  return { resizes, fps: frames / time };
}

test('a frame just too slow for the screen is brought up to its full rate, and stays there', () => {
  for (const full of [17.5, 18, 18.3, 19, 20]) {
    const governor = new RenderScale();
    play(governor, 10, full);
    // These used to stay at 55-59 fps for good, or change resolution every ten seconds.
    const { resizes, fps } = play(governor, 230, full);
    assert.ok(fps > 58, `${full} ms runs at ${fps.toFixed(1)} fps`);
    assert.ok(governor.scale > .85 && governor.scale < 1, `${full} ms settles at ${governor.scale}`);
    assert.ok(resizes <= 6, `${full} ms changed resolution ${resizes} times`);
  }
});

test('a small drop that closes the gap to the target is kept', () => {
  const governor = new RenderScale();
  play(governor, 3, 18.3); // From 54.6 fps to 60 is only a 10% gain, yet all there is to gain.
  assert.ok(governor.scale < 1);
  assert.equal(governor.hold, 0);
});

test('one hitch is not a trend, a collapse is acted on at once', () => {
  const governor = new RenderScale();
  for (let second = 0; second < 20; second++) {
    // One frame in thirty missed, every other half second.
    for (let i = 0; i < 27; i++) governor.sample(1 / 60);
    governor.sample(4 / 60);
    for (let i = 0; i < 31; i++) governor.sample(1 / 60);
  }
  assert.equal(governor.scale, 1);
  run(governor, 1, () => 30);
  assert.ok(governor.scale < 1);
});

test('a raise that fails waits longer each time, and a new arena starts afresh', () => {
  const governor = new RenderScale();
  const { resizes } = play(governor, 25, 18.3);
  assert.equal(resizes, 3); // Down, one try at full resolution, and back.
  assert.ok(governor.ceiling < 1);
  const { resizes: later } = play(governor, 600, 18.3);
  assert.ok(later <= 10, `${later} changes in ten minutes`);
  governor.newScene();
  assert.equal(governor.ceiling, 1);
  play(governor, 6, 12);
  assert.equal(governor.scale, 1);
});

test('ignores pauses and never leaves its bounds', () => {
  const governor = new RenderScale();
  assert.equal(governor.sample(4), false);
  run(governor, 40, () => 12);
  assert.ok(governor.scale >= governor.floor && governor.scale <= 1);
  governor.enabled = false;
  const before = governor.scale;
  run(governor, 5, () => 12);
  assert.equal(governor.scale, before);
});

test('matches the selected cap and reacts within a half-second window', () => {
  const governor = new RenderScale();
  for (const target of [30, 90, 120, 144, 60]) {
    governor.setTarget(target);
    run(governor, 2, () => target);
    assert.equal(governor.scale, 1);
    governor.reset();
    for (let i = 0; i < Math.ceil(target / 4) + 1; i++) governor.sample(2 / target);
    assert.ok(governor.scale < 1);
  }
});

test('frame caps retain fractional refresh intervals and reset after pauses', () => {
  const limiter = new FrameLimiter();
  let last = 0, draws = 0;
  for (let i = 0; i < 120; i++) {
    const now = 100 + i * 1000 / 120;
    if (limiter.due(now, 90, last)) { last = now; draws++; }
  }
  assert.equal(draws, 90);
  assert.ok(limiter.due(5000, 90, last));
  assert.ok(!limiter.due(5005, 90, 5000));
  assert.ok(limiter.due(5006, 30, 0));
});
