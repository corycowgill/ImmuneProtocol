import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreSnapshot, noteHit, hitMarks, bannerEase, noteKill, fadeRun } from '../dist/hud-feed.mjs';
import { CHAIN_SECONDS } from '../dist/score.mjs';

test('unchanged solo scores reuse formatted text and refresh on visible changes', () => {
  const sim = { score: 10, kills: 1 };
  const snapshot = scoreSnapshot(null, sim, false, 'en', text => text);
  assert.equal(snapshot.text, 'SCORE 10  ·  1 KILL');
  sim.score = 10.2;
  assert.equal(scoreSnapshot(snapshot, sim, false, 'en', assert.fail), snapshot);
  sim.score = 10.6;
  sim.kills++;
  assert.equal(scoreSnapshot(snapshot, sim, false, 'en', text => text).text, 'SCORE 11  ·  2 KILLS');
});

test('co-op scores follow player mutations, local identity, roster and language', () => {
  const sim = { score: 5, kills: 2, player: { id: 1 }, players: [
    { id: 1, name: 'Lee', score: 5, kills: 2 }, { id: 2, name: 'Jo' },
  ] };
  const read = (last, lang = 'en') => scoreSnapshot(last, sim, true, lang,
    text => lang === 'es' && text === 'Team' ? 'Equipo' : text);
  const initial = read(null);
  assert.equal(read(initial), initial);
  assert.equal(initial.rows[0].self, true);
  sim.player.id = 2;
  const swapped = read(initial);
  assert.equal(swapped.rows[1].self, true);
  sim.players[1].score = 8;
  const updated = read(swapped);
  assert.match(updated.text.replaceAll('\u2060', ''), /JO 8/); // (Without the marks round a name.)
  assert.match(read(updated, 'es').text, /EQUIPO 5/);
  sim.players.pop();
  assert.equal(read(updated).rows.length, 2);
});

// At yaw 0 the suit faces -z and its right is +x.
const suit = { x: 0, z: 0, yaw: 0 };

test('damage marks point to where each hit came from, whichever way the suit turns', () => {
  const hits = [];
  noteHit(hits, { x: 10, z: 0, amount: 12 }, suit, 5);
  noteHit(hits, { x: 0, z: 10, amount: 30 }, suit, 5);
  const [behind, right] = hitMarks(hits, suit, 5);
  assert.ok(Math.abs(Math.abs(behind.bearing) - Math.PI) < 1e-9);
  assert.ok(Math.abs(right.bearing - Math.PI / 2) < 1e-9);
  assert.ok(behind.weight > right.weight, 'a heavier hit draws a heavier mark');
  // Turned to face +x: that attacker is now straight ahead.
  const turned = hitMarks(hits, { ...suit, yaw: -Math.PI / 2 }, 5);
  assert.ok(Math.abs(turned[1].bearing) < 1e-9);
});

test('a burst from one side grows one mark, three sides show at once, and marks run out', () => {
  const hits = [];
  for (let i = 0; i < 5; i++) noteHit(hits, { x: 10, z: i * .2, amount: 4 }, suit, 1 + i * .05);
  assert.equal(hits.length, 1);
  assert.ok(hits[0].amount > 10);
  for (const [x, z] of [[-10, 0], [0, 10], [0, -10]]) noteHit(hits, { x, z }, suit, 1.3);
  assert.equal(hits.length, 3);
  assert.equal(hitMarks(hits, suit, 1.4).length, 3);
  assert.equal(hitMarks(hits, suit, 9).length, 0);
  noteHit(hits, { x: 1, z: 1 }, suit, 9);
  assert.equal(hits.length, 1, 'old marks are dropped with the next hit');
});

test('a banner eases in and out, and with reduced motion is simply there', () => {
  assert.equal(bannerEase(3, 3), 0);
  assert.ok(bannerEase(2.95, 3) > 0 && bannerEase(2.95, 3) < 1);
  assert.equal(bannerEase(1.5, 3), 1);
  assert.ok(bannerEase(.05, 3) < 1);
  assert.equal(bannerEase(0, 3), 0);
  assert.equal(bannerEase(2.99, 3, true), 1);
  assert.equal(bannerEase(0, 3, true), 0);
});

test('a run of kills counts and adds up while each comes soon enough, and then starts over', () => {
  const run = { count: 0, points: 0, left: 0, pop: 0 };
  noteKill(run, 100);
  fadeRun(run, CHAIN_SECONDS - .1);
  noteKill(run, 135);
  assert.deepEqual([run.count, run.points, run.left, run.pop], [2, 235, CHAIN_SECONDS, 1]);
  fadeRun(run, CHAIN_SECONDS + .1);
  assert.deepEqual([run.left, run.pop], [0, 0]);
  noteKill(run, 55);
  assert.deepEqual([run.count, run.points], [1, 55]);
});
