import test from 'node:test';
import assert from 'node:assert/strict';
import { paintLoading } from '../dist/loading-screen.mjs';
import { Dropped, URGENT, WorkLane, allAtOnce, bitByBit, playIs, quiet, rest } from '../dist/background-work.mjs';
import { WEAPON_SKINS } from '../dist/weapon-mods.mjs';
import { drawSkin, skinPixels } from '../dist/weapon-skins.mjs';

const moment = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

test('work written in pieces gives the same result at once and with rests', async () => {
  function* work() { let sum = 0; for (let i = 1; i <= 4; i++) { sum += i; yield; } return sum; }
  let rests = 0;
  assert.equal(allAtOnce(work()), 10);
  assert.equal(await bitByBit(work(), async () => { rests++; }), 10);
  assert.equal(rests, 4);
});

test('the lane runs one job at a time, the most urgent first', async () => {
  const lane = new WorkLane({ pause: () => moment() }), log = [];
  let running = 0;
  const job = name => async turn => {
    assert.equal(++running, 1, 'only one job uses the renderer');
    for (let i = 0; i < 3; i++) await turn();
    log.push(name);
    running--;
  };
  const first = lane.add('first', job('first'), { keep: true });
  await Promise.all([first, lane.add('low', job('low'), { rank: 1 }), lane.add('high', job('high'), { rank: 5 })]);
  assert.deepEqual(log, ['first', 'high', 'low']);
});

test('something urgent stops a job at its next turn, and the job starts over afterwards', async () => {
  const lane = new WorkLane({ pause: () => moment() }), log = [];
  const slow = lane.add('slow', async turn => {
    log.push('slow starts');
    for (let i = 0; i < 20; i++) await turn();
    log.push('slow ends');
  });
  await moment(5);
  await lane.add('deploy', async () => { log.push('deploy'); }, { rank: URGENT });
  await slow;
  assert.deepEqual(log, ['slow starts', 'deploy', 'slow starts', 'slow ends']);
});

test('asking again for a waiting job joins it, and makes it as urgent as the last to ask', async () => {
  const lane = new WorkLane({ idle: () => false, pause: () => moment() });
  let runs = 0;
  const job = async () => ++runs;
  const behind = lane.add('mission', job, { rank: 3 });
  await moment(120);
  assert.equal(runs, 0, 'nobody waits for it, and the player is busy');
  const wanted = lane.add('mission', job, { rank: URGENT });
  assert.equal(await wanted, 1);
  assert.equal(await behind, 1);
});

test('a cancelled job ends as dropped; one that must not be cut short is kept', async () => {
  const lane = new WorkLane({ pause: () => moment() });
  const forever = lane.add('rehearse:a', async turn => { for (;;) await turn(); });
  const kept = lane.add('world', async turn => { await turn(); return 'whole'; }, { keep: true });
  await moment(5);
  lane.cancel(() => true);
  await assert.rejects(forever, Dropped);
  assert.equal(await kept, 'whole');
});

test('a job asked for again while its cancelled run is still stopping is done anew', async () => {
  const lane = new WorkLane({ pause: () => moment() });
  let runs = 0;
  const rehearse = async turn => { runs++; await moment(20); await turn(); return 'ready'; };
  const first = lane.add('rehearse:a', rehearse);
  await moment(5);
  lane.cancel(() => true);
  const again = lane.add('rehearse:a', rehearse, { rank: URGENT });
  await assert.rejects(first, Dropped);
  assert.equal(await again, 'ready');
  assert.equal(runs, 2);
});

test('a job that fails tells whoever asked, and the lane goes on', async () => {
  const lane = new WorkLane({ pause: () => moment() });
  await assert.rejects(lane.add('broken', async () => { throw new Error('lost'); }), /lost/);
  assert.equal(await lane.add('next', async () => 'fine'), 'fine');
});

test('nothing is worked on while a mission is played', async () => {
  let playing = true, went = false;
  playIs(() => playing);
  try {
    const waiting = rest().then(() => quiet(5)).then(() => { went = true; });
    await moment(40);
    assert.equal(went, false);
    playing = false;
    await waiting;
    assert.equal(went, true);
  } finally {
    playIs(() => false);
  }
});

test('the worker\'s finishes are the ones the page would paint, and the quick ones are left to it', () => {
  const made = Object.keys(WEAPON_SKINS).map(id => [id, skinPixels(id, 32)]);
  assert.ok(made.filter(([, pixels]) => pixels).length >= 8, 'most are worked out pixel by pixel');
  for (const [id, pixels] of made) if (pixels) {
    let here = null;
    drawSkin({ createImageData: () => ({ data: new Uint8ClampedArray(32 * 32 * 4) }), putImageData: image => { here = image.data; } }, 32, id);
    assert.deepEqual(pixels, here, id);
    assert.ok(new Set(pixels).size > 4, id + ' is a picture');
  }
});

test('loading goes on in a background tab, which gets no animation frame', { timeout: 5000 }, async () => {
  const { requestAnimationFrame } = globalThis;
  globalThis.requestAnimationFrame = () => 0;
  try { await paintLoading(); } finally { globalThis.requestAnimationFrame = requestAnimationFrame; }
});
