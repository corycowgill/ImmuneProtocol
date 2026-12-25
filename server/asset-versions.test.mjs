import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import test from 'node:test';
import { ASSET_VERSIONS } from '../dist/asset-versions.mjs';
import { address, addresses, recorded, stale } from '../tools/assets/versions.mjs';

const dist = new URL('../dist/', import.meta.url);

test('a rebuilt model, picture or sound has an address no player has the old one under', () => {
  const now = addresses(), before = recorded();
  assert.deepEqual(stale(now, before), [], 'give it a new version in dist/asset-versions.mjs, then run node tools/assets/versions.mjs');
  assert.deepEqual(now, before, 'run node tools/assets/versions.mjs');
  // What it is there to catch.
  assert.deepEqual(stale({ ...now, 'tissue.webp': 'repainted' }, before), ['tissue.webp']);
});

test('the game asks for every model under the address that is kept for it', async () => {
  const [{ ENEMY_MODELS, enemyModelFile }, { weaponFiles }, { droneFiles }, { COOP_SUITS, suitFile, hdSuitFile }] = await Promise.all(
    ['enemy-models', 'arsenal-models', 'drone', 'suits'].map(name => import('../dist/' + name + '.mjs')));
  const asked = [...Object.keys(ENEMY_MODELS).map(enemyModelFile), ...weaponFiles(), ...droneFiles(), ...COOP_SUITS.flatMap(id => [suitFile(id), hdSuitFile(id)])]
    .map(url => url.split('/dist/assets/')[1]);
  const kept = recorded();
  for (const file of asked) assert.ok(kept[file], file);
  const models = (await readdir(new URL('assets/', dist), { recursive: true })).filter(file => file.endsWith('.glb') && !file.startsWith('lobby'));
  assert.deepEqual([...new Set(asked.filter(file => file.includes('.glb')))].sort(), models.map(address).sort());
  for (const [id, version] of Object.entries(ASSET_VERSIONS)) assert.ok(Object.keys(kept).some(file => file.endsWith('?v=' + version)), id + ' is for no file');
});
