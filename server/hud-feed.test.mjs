import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreSnapshot } from '../dist/hud-feed.mjs';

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
  assert.match(updated.text, /JO 8/);
  assert.match(read(updated, 'es').text, /EQUIPO 5/);
  sim.players.pop();
  assert.equal(read(updated).rows.length, 2);
});
