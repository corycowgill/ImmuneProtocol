import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PHONE_START, phone, plans, presets } from '../dist/graphics-presets.mjs';
import { FrameLimiter, RenderScale, readPicture, screenRate } from '../dist/render-scale.mjs';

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

// Whole machines, modelled, playing the policy the game uses. The card needs `fixed` milliseconds
// and `pixel` more at full scale; the processor `cpu`; frames come on the beat of a screen of `hz`,
// or of `cap` with a battery saver. queue: drivers differ in whether a late frame costs a whole
// beat at once or the next one is already on its way, so every case is played both ways. The fight
// costs a quarter more than its breaks, every frame a little more or less, and some much more.
const random = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const FIGHT = second => { const s = second % 60; return s < 15 ? 1 : s < 20 ? 1 + (s - 15) / 20 : s < 50 ? 1.25 : 1.25 - (s - 50) / 40; };
const GAINS = [1, .92, .82]; // What the steps of plans.automatic leave of a frame.
function mission(governor, { hz = 60, cap = hz, fixed = 3, pixel, cpu = 4, seconds = 240, load = FIGHT, gains = GAINS, other = 0 }, { queue = false, fence = true, measured = false, from = 0 } = {}) {
  const chance = random(7), beat = 1000 / hz, changes = [];
  let time = 0, frames = 0, owed = 0, late = 0, soon = 0;
  const card = weight => (fixed + pixel * governor.scale ** 2 * gains.slice(0, governor.step + 1).reduce((a, b) => a * b)) * weight;
  if (measured) {
    governor.setScreen(cap);
    for (let i = 0; i < 4 && governor.fit(card(1), card(1), i === 0); i++);
  }
  const begun = { scale: governor.scale, step: governor.step };
  while (time < seconds * 1000) {
    const weight = load(from + time / 1000) * (.96 + chance() * .08) * (chance() < .004 ? 1.8 : 1);
    const gpu = card(weight), need = Math.max(gpu + other, cpu * weight, 1000 / cap);
    let shown;
    if (queue) {
      owed += Math.max(need, beat);
      shown = Math.max(1, Math.round(owed / beat)) * beat;
      owed -= shown;
    } else shown = Math.max(1, Math.ceil(need / beat - .02)) * beat;
    time += shown;
    frames++;
    if (shown > 1000 / 60 + 1) {
      late += shown;
      if (time < 10000) soon += shown;
    }
    if (fence && frames % 8 === 0) governor.probe(gpu < cpu * weight + 3 ? 0 : (gpu - 2 * chance()) / 1000);
    const calm = load(from + time / 1000) <= 1;
    const { step } = governor;
    if (governor.sample(shown / 1000, calm)) changes.push({ time: time / 1000, scale: governor.scale, step: governor.step, rose: governor.step < step, calm });
  }
  return { fps: frames * 1000 / time, late: late / time, soon: soon / 10000, changes, begun };
}
const automatic = () => new RenderScale({ plan: plans.automatic });
const ways = [{ queue: false }, { queue: true }, { queue: false, fence: false }, { queue: true, fence: false }];
const each = play => { for (const way of ways) play(way, `${way.queue ? 'queued' : 'strict'}${way.fence === false ? ', no fence' : ''}`); };

test('a machine that is fast enough never sees a change', () => {
  for (const machine of [{ pixel: 5 }, { pixel: 8 }, { pixel: 8, cpu: 9 }, { pixel: 9, hz: 144 }]) each((way, name) => {
    for (const measured of [true, false]) {
      const governor = automatic(), { changes, late } = mission(governor, machine, { ...way, measured });
      // Above 60 a fast screen's extra frames are welcome, but nobody pays detail for them.
      if (machine.hz) assert.ok(governor.step === 0 && changes.every(change => change.step === 0), name);
      else assert.deepEqual(changes, [], `${name} ${JSON.stringify(machine)}`);
      assert.ok(late < .15, name);
    }
  });
});

test('a card too slow for High starts at a setting it holds, once the loading screen has timed it', () => {
  for (const [pixel, step] of [[15, 0], [40, 2], [52, 2]]) for (const queue of [false, true]) {
    const governor = automatic(), { fps, soon, changes, begun } = mission(governor, { pixel }, { queue, measured: true });
    assert.equal(begun.step, step, `${pixel} ms`);
    assert.ok(fps > 58.5, `${pixel} ms runs at ${fps.toFixed(1)} fps`);
    assert.ok(soon < .1, `${pixel} ms: ${Math.round(soon * 100)}% of the first ten seconds were slow`);
    assert.ok(!changes.some(change => change.time < 10 || change.step !== step), `${pixel} ms changed its detail in play`);
    // Resolution alone, as it was.
    if (step) assert.ok(fps > mission(new RenderScale({ plan: plans.chosen }), { pixel }, { queue }).fps + 5);
  }
});

test('without that timing it gets there in play, detail only after sustained trouble', () => {
  for (const pixel of [40, 52]) each((way, name) => {
    const governor = automatic(), { changes } = mission(governor, { pixel }, way);
    const first = changes.find(change => change.step > 0);
    assert.ok(first && first.time > 4 && first.time < 20, `${name}: first step at ${first?.time}`);
    assert.equal(governor.step, 2, name);
    assert.ok(mission(governor, { pixel, seconds: 120 }, way).fps > 57, name);
  });
  // A few bad seconds, such as a boss dying, are met with pixels and not with detail.
  const governor = automatic();
  const { changes } = mission(governor, { pixel: 11, load: second => second > 20 && second < 22 ? 2.6 : 1 }, { queue: true });
  assert.ok(changes.length && changes.every(change => change.step === 0));
  assert.equal(governor.scale, 1);
});

test('a slow screen, a battery saver or a busy processor costs the picture nothing', () => {
  for (const machine of [{ pixel: 8, hz: 50 }, { pixel: 6, cap: 30 }, { pixel: 14, cap: 30 }, { pixel: 6, cpu: 20 }, { pixel: 10, cpu: 18 }]) each((way, name) => {
    const label = `${name} ${JSON.stringify(machine)}`;
    // Known from the loading screen, or by the fence: not one change.
    const known = mission(automatic(), machine, { ...way, measured: true });
    if (way.fence !== false) assert.equal(known.changes.length, 0, label);
    // Unknown, it takes a try to find out, repeated ever more rarely; nothing is kept.
    const governor = automatic(), { changes } = mission(governor, machine, way);
    assert.ok(changes.every(change => change.step === 0), label);
    assert.ok(changes.length <= 9 && changes.filter(change => change.time < 60).length <= 3, `${label}: ${changes.length} changes`);
    assert.equal(governor.scale, 1, label);
  });
});

test('detail comes back only in a break of the fight, after a minute, and not for a moment', () => {
  // Half the load for good, as after another program let go of the card.
  each((way, name) => {
    const governor = automatic();
    mission(governor, { pixel: 40 }, way);
    assert.equal(governor.step, 2);
    // No break: nothing comes back.
    assert.ok(!mission(governor, { pixel: 11, load: () => 1.25, seconds: 200 }, way).changes.some(change => change.rose), name);
    const { changes } = mission(governor, { pixel: 11 }, { ...way, from: 20 }), rises = changes.filter(change => change.rose);
    assert.equal(governor.step, 0, name);
    assert.ok(rises.length === 2 && rises.every(change => change.calm), name);
    assert.ok(rises[1].time - rises[0].time > 55, name);
  });
});

test('a hidden tab, a debugger, one slow frame or a loading screen changes nothing', () => {
  for (const queue of [false, true]) {
    const governor = automatic(), before = () => [governor.scale, governor.step, governor.strain];
    mission(governor, { pixel: 8, seconds: 30 }, { queue });
    for (const gap of [.09, .3, .9, 2.9, 40, 3600]) {
      governor.sample(gap);
      // The frames after it catch up: shaders, textures and timers were asleep too.
      for (const frame of [.06, .05, .05, .04]) governor.sample(frame);
      mission(governor, { pixel: 8, seconds: 7 }, { queue });
      assert.deepEqual(before(), [1, 0, 0], `${gap} s`);
    }
    // A tab in the background gets a frame a second.
    for (let i = 0; i < 3; i++) governor.sample(1);
    mission(governor, { pixel: 8, seconds: 7 }, { queue });
    assert.deepEqual(before(), [1, 0, 0]);
  }
});

test('a quality chosen by hand keeps its detail, whatever happens', () => {
  each((way, name) => {
    const governor = new RenderScale({ plan: plans.chosen });
    for (const pixel of [15, 40, 90]) mission(governor, { pixel, seconds: 120 }, { ...way, measured: true });
    assert.equal(governor.step, 0, name);
    assert.equal(governor.scale, .6, name);
  });
});

// A phone's card: `today` milliseconds went into the picture as it was, .87 of a CSS pixel without
// edge smoothing. Smoothing is taken to cost four tenths more until the last step drops it.
const TODAY = presets.low.dpr;
const handset = today => ({ pixel: today * (phone.dpr / TODAY) ** 2 * 1.4, gains: [1, 1 / 1.4] });
const pocket = () => new RenderScale({ plan: plans.phone(phone.dpr), start: PHONE_START });
const size = governor => (governor.scale * phone.dpr / TODAY) ** 2; // In pictures of today.

test('a phone starts near its screen\'s sharpness, climbs in play, and is never slower than it was', () => {
  for (const queue of [false, true]) {
    const strong = pocket(), began = strong.scale;
    const { late, changes, begun } = mission(strong, handset(1.5), { queue, measured: true });
    assert.equal(begun.scale, began); // Never above the start before the first fight.
    assert.ok(size(strong) > 2.5 && strong.step === 0);
    assert.ok(late < .02 && changes.length < 9);
    for (const today of [6, 11, 18, 24]) {
      const weak = pocket(), { fps, soon } = mission(weak, handset(today), { queue, measured: true });
      const was = mission(new RenderScale({ plan: plans.chosen }), { pixel: today, gains: [1] }, { queue });
      assert.ok(fps > was.fps - 1, `${today} ms: ${fps.toFixed(1)} fps, was ${was.fps.toFixed(1)}`);
      assert.ok(soon <= was.soon + .03, `${today} ms begins slower`);
    }
  }
});

test('the smallest picture of a phone is no larger and no heavier than the old one', () => {
  for (const top of [1.6, 1.45, 1.2, 1, .87, .6]) {
    const plan = plans.phone(top), old = Math.min(1, TODAY / top);
    assert.ok(plan.at(-1).floor <= old * .6 + 1e-9);
    // Four samples at most where they are still paid for by pixels.
    assert.ok(plan[0].floor ** 2 * 1.4 < old ** 2);
    assert.ok(plan[0].swift >= plan[0].floor && plan[0].swift <= old);
  }
});

test('a fast phone screen keeps its frames before it gets more pixels', () => {
  for (const hz of [90, 120]) for (const today of [1.5, 2.5, 4]) {
    const governor = pocket(), machine = { ...handset(today), hz };
    const { fps } = mission(governor, machine, { queue: true, measured: true });
    const was = mission(new RenderScale({ plan: plans.chosen }), { pixel: today, gains: [1], hz }, { queue: true });
    assert.ok(fps > was.fps * .96, `${hz} Hz, ${today} ms: ${fps.toFixed(1)} fps, was ${was.fps.toFixed(1)}`);
  }
});

test('the timing of the loading screen is read with care', () => {
  const governor = automatic();
  assert.equal(governor.fit(5, 5), false);
  assert.ok(governor.atBest);
  // The processor was slower: the card may have needed anything up to that, so nothing is certain.
  assert.equal(governor.fit(2, 30), false);
  assert.equal(governor.scale, 1);
  // The same card on a 30 Hz screen has twice the time.
  governor.setScreen(30);
  assert.equal(governor.fit(20, 20), false);
  governor.setScreen(60);
  assert.equal(governor.fit(20, 20), true);
  assert.ok(governor.scale < .85 && !governor.step);
  governor.fit(60, 60);
  assert.ok(governor.step === 2 && governor.scale >= plans.automatic[2].floor);
  // Found faster at the next arena, it goes up again, but only on the first reading.
  assert.equal(governor.fit(3, 3, false), false);
  assert.equal(governor.fit(3, 3), true);
  assert.ok(governor.step < 2);

  const beat = hz => Array.from({ length: 9 }, () => 1000 / hz);
  for (const hz of [30, 50, 60, 120]) assert.ok(Math.abs(screenRate(beat(hz)) - hz) < .01);
  assert.ok(Math.abs(screenRate([16.7, 16.6, 33.4, 16.7, 16.6, 16.8, 16.7, 16.6, 16.7]) - 60) < .5);
  assert.equal(screenRate([16, 33, 18, 50, 25, 16, 40, 33, 20]), 0);
  assert.equal(screenRate([16.7, 16.7]), 0);
  assert.equal(screenRate(beat(2)), 0);
});

test('what was saved about the picture is read tolerantly', () => {
  for (const text of [null, '', 'high', '{', '[]', 'null', '7', '{}', '{"pixels":"many"}', '{"pixels":-4}', '{"pixels":1e99}']) assert.equal(readPicture(text), null, String(text));
  assert.deepEqual(readPicture('{"pixels":512000.4,"step":2}'), { pixels: 512000, step: 2 });
  assert.deepEqual(readPicture('{"pixels":512000,"step":"2","proven":null,"trying":1,"later":{}}'), { pixels: 512000, step: 0 });
  assert.deepEqual(readPicture('{"pixels":512000,"step":0,"proven":600000,"lid":700000,"trying":true,"low":true}'),
    { pixels: 512000, step: 0, proven: 600000, lid: 700000, trying: true, low: true });
  // A step this version does not have.
  const governor = automatic();
  governor.configure({ plan: plans.automatic, start: .3, step: readPicture('{"pixels":512000,"step":7}').step });
  assert.equal(governor.step, 2);
  assert.equal(governor.scale, plans.automatic[2].floor);
});

test('a setting that has held is reported once, and a lid is never passed', () => {
  let settled = 0;
  const governor = new RenderScale({ plan: plans.phone(phone.dpr), start: PHONE_START, onSettle: () => settled++ });
  mission(governor, { pixel: 5, seconds: 60, load: () => 1 });
  assert.equal(governor.scale, 1);
  assert.equal(settled, 1);
  governor.configure({ plan: plans.phone(phone.dpr), start: PHONE_START, lid: .8 });
  mission(governor, { pixel: 5, seconds: 60 });
  assert.equal(governor.scale, .8);
});

// The same policy on frame times recorded in a browser (frame-traces.json says how).
const recorded = JSON.parse(readFileSync(new URL('./frame-traces.json', import.meta.url), 'utf8'));
const frames = name => recorded[name].split(' ').map(frame => frame.split('/').map(Number));
function replay(governor, list, times = 1) {
  const changes = [];
  for (let i = 0; i < list.length * times; i++) {
    const [gap, card] = list[i % list.length];
    if (card !== undefined) governor.probe(card / 1000);
    if (governor.sample(gap / 1000)) changes.push([governor.scale, governor.step]);
  }
  return changes;
}

test('recorded: an idle card, hitches, a debugger pause and a busy processor change nothing', () => {
  for (const name of ['idle', 'hitches', 'away', 'processor']) {
    assert.deepEqual(replay(automatic(), frames(name), 5), [], name);
    const phoneFrames = pocket();
    replay(phoneFrames, frames(name), 5);
    assert.ok(phoneFrames.scale >= PHONE_START && phoneFrames.step === 0, name);
  }
});

test('recorded: a slow card is brought to its screen\'s rate, and a hopeless one goes down within seconds', () => {
  const sizes = [1, .9, .8, .7, .6, .5], lists = sizes.map(at => frames(`card ${at}`)), place = sizes.map(() => 0);
  const governor = automatic(), changes = [];
  let time = 0, late = 0;
  while (time < 120) {
    // The recording nearest to what the governor asks for now.
    const wanted = governor.scale * Math.sqrt(GAINS.slice(0, governor.step + 1).reduce((a, b) => a * b));
    const at = sizes.reduce((best, size, i) => Math.abs(size - wanted) < Math.abs(sizes[best] - wanted) ? i : best, 0);
    const [gap, card] = lists[at][place[at]++ % lists[at].length];
    if (card !== undefined) governor.probe(card / 1000);
    time += gap / 1000;
    if (time > 60 && gap > 20) late += gap / 1000;
    if (governor.sample(gap / 1000)) changes.push(time);
  }
  assert.ok(governor.step === 2 && governor.scale < .75, `ends at ${governor.scale}, step ${governor.step}`);
  assert.ok(late / 60 < .12, `${Math.round(late / .6)}% of the second minute was slow`);
  assert.ok(changes.length < 10 && changes.filter(change => change > 60).length <= 3, `${changes.length} changes`);

  // Frames of half a second are no pause once there are four in a row.
  const sinking = automatic(), [first] = replay(sinking, frames('drowning').slice(0, 6));
  assert.ok(first?.[0] <= .8, `${first}`);
});

test('a computer once found too slow leaves Low as soon as its graphics card has time to spare, and does not swing', async () => {
  const kept = new Map();
  globalThis.localStorage = { get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null, getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: key => { kept.delete(key); } };
  const { World } = await import('../dist/world.mjs'), { pictureKey } = await import('../dist/settings-store.mjs');
  // The marks one timing leaves: `least` is the card's own part of a frame, `most` the whole of it.
  const judged = (low, quality, least, most, renderScale = { step: 1, plan: [{}, {}], scale: .5, floor: .5 }) => {
    kept.set(pictureKey, JSON.stringify({ pixels: 921600, step: 0, low }));
    World.prototype.judgeCard.call({ quality, renderScale, canvas: { width: 1280, height: 720 } }, least, most);
    return readPicture(kept.get(pictureKey))?.low;
  };
  assert.ok(!judged(true, 'low', .2, 4.5), 'a fast card, though the processor takes its usual share');
  assert.ok(judged(true, 'low', 5, 6), 'a card that only just draws Low stays there');
  assert.ok(judged(true, 'low', 3, 14), 'and so does a computer whose processor is the slow part');
  assert.ok(judged(false, 'high', 26, 28), 'the leanest plan at twice its time: Low from the next visit on');
  for (const least of [2, 4, 12, 24]) assert.ok(!judged(false, 'high', least, least + 4), 'anything faster keeps the full picture: ' + least);
  assert.ok(!judged(false, 'high', 26, 28, { step: 0, plan: [{}, {}], scale: 1, floor: .5 }), 'with leaner plans still to try');
  delete globalThis.localStorage;
});
