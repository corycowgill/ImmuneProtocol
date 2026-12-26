import assert from 'node:assert/strict';
import test from 'node:test';
import { GameLoading } from '../dist/game-loading.mjs';
import { enemyModelFile } from '../dist/enemy-models.mjs';
import { areaModels } from '../dist/world-preparation.mjs';

const soon = () => new Promise(resolve => setTimeout(resolve, 5));
const current = () => ({ quality: 'high', options: {} });

test('a mission\'s pathogens are asked for at once, not when the World is there to hold them', async () => {
  const { fetch } = globalThis, asked = new Set();
  globalThis.fetch = url => { asked.add(url); return new Promise(() => {}); };
  try {
    const loader = new GameLoading({ canvas: null, audio: { prepare: async () => [] }, idle: () => true, current });
    loader.worldReady = new Promise(() => {});
    loader.fetchMission({ area: 'lungs' }, 0);
    await soon();
    for (const type of areaModels('lungs')) assert.ok(asked.has(enemyModelFile(type)), type);
  } finally { globalThis.fetch = fetch; }
});

test('the arena is made ready while the pathogens come, and the rehearsal takes over as soon as they are in', async () => {
  const log = [];
  let arrived;
  const world = {
    textureReady: Promise.resolve(), needModels: () => new Promise(resolve => { arrived = resolve; }),
    async prepareGround({ area }, turn) {
      log.push('ground ' + area);
      try { for (;;) { await soon(); await turn(); } } finally { log.push('ground cut short'); }
    },
    async rehearseMission({ area }) { log.push('rehearsal ' + area); },
  };
  const loader = new GameLoading({ canvas: null, audio: { prepare: async () => [] }, idle: () => true, current });
  Object.assign(loader, { world, worldReady: Promise.resolve(world), dressed: null });
  const { fetch } = globalThis;
  // (No suit, no pathogens: the World says when they are in.)
  globalThis.fetch = async () => new Response('', { status: 404 });
  try {
    const fetched = GameLoading.prototype.fetchMission;
    loader.fetchMission = async (...given) => { fetched.apply(loader, given).catch(() => {}); await soon(); await soon(); await soon(); return world; };
    await loader.mission({ area: 'lungs' }, () => {});
    assert.deepEqual(log, ['ground lungs', 'ground cut short', 'rehearsal lungs']);
    // The same mission again: it is ready, and nothing takes the arena apart.
    arrived();
    loader.fetchMission = async (...given) => { loader.ground(...given); await soon(); return world; };
    await loader.mission({ area: 'lungs' }, () => {});
    assert.equal(log.length, 3);
  } finally { globalThis.fetch = fetch; }
});
