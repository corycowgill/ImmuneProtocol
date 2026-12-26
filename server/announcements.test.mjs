// What the centre of the screen says, and in what order: field-events.mjs over the plain hudFeed.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// The modules that draw menus and weapons build a page as they load, and nothing here needs one: they
// load as stubs, and the few elements hud.mjs looks up are plain objects.
const STUBS = {
  'interface-setup.mjs': '',
  'arsenal-ui.mjs': 'export const drawWeaponHud = () => {}, weaponName = () => "";',
  'achievement-system.mjs': 'export const achievements = { observe() {} };',
};
registerHooks({
  resolve(specifier, context, next) {
    const name = specifier.split('/').at(-1);
    return name in STUBS && context.parentURL?.includes('/dist/') ? { url: 'stub:' + name, format: 'module', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    return url.startsWith('stub:') ? { format: 'module', source: STUBS[url.slice(5)], shortCircuit: true } : next(url, context);
  },
});
const element = () => ({ dataset: {}, style: {}, hidden: false, textContent: '', setAttribute() {}, addEventListener() {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, querySelector: () => element(), querySelectorAll: () => [] });
globalThis.document ??= { getElementById: element, querySelector: element, querySelectorAll: () => [], addEventListener() {} };
globalThis.window ??= Object.assign(globalThis, { innerWidth: 1280, innerHeight: 720 });
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });

const { applyEvents, clearAnnouncement, nextAnnouncement } = await import('../dist/field-events.mjs');
const { drawHud, resetHud } = await import('../dist/hud.mjs');
const { session } = await import('../dist/session.mjs');
const { hudFeed } = await import('../dist/hud-feed.mjs');
const { Simulation, WAVE_OUTRO_TIME } = await import('../dist/simulation.mjs');
const { spawnLevelBoss } = await import('../dist/level-bosses.mjs');
const { NANOBOT } = await import('../dist/nanobot-boss.mjs');

const DT = 1 / 30;
const title = () => hudFeed.outro?.title ?? hudFeed.banner?.title ?? '';
const detail = () => hudFeed.outro ? 'countdown' : hudFeed.banner?.detail ?? '';
function play(sim, online = false) {
  sim.player.id ??= online ? 1 : undefined;
  sim.players ??= [sim.player];
  Object.assign(session, { sim, onlineRun: online, audio: { play() {} }, world: null, running: true });
  hudFeed.outro = null;
  clearAnnouncement();
  return sim;
}
// A frame, as game.mjs runs one: the announcement's time, the field's step, what it tells, the HUD.
function frame(sim) {
  if (session.announcementTimer > 0 && (session.announcementTimer -= DT) <= 0) nextAnnouncement();
  sim.step(DT);
  applyEvents();
  drawHud();
}
// The mission's last wave with only its boss left in the field.
function lastStand(area, design) {
  const sim = play(new Simulation(area, { ai: { seed: 3 }, encounterSeed: 3 }));
  sim.start();
  sim.tutorial = sim.encounter = sim.encounterPlan = sim.field = null;
  sim.wave = sim.waves;
  const mission = sim.missions[sim.wave - 1];
  sim.spawnIndex = (mission.arrivals ?? mission.species).length;
  sim.bossArrived = true;
  sim.enemies = [];
  if (area === 'brain') { sim.boss = null; sim.finale = { pending: 0 }; }
  const boss = spawnLevelBoss(sim, design);
  // (Its entrance over: nothing reaches a boss still under the floor.)
  if (boss.arrival != null) Object.assign(boss, { arrival: null, hidden: false, damageScale: 1 });
  sim.player.health = 1e9;
  frame(sim);
  clearAnnouncement();
  return { sim, boss };
}
const fell = (sim, boss) => sim.hitEnemy(boss, 1e6, false, { x: boss.x, y: boss.y, z: boss.z }, 'player', sim, true);

for (const [area, design, name, score] of [['artery', undefined, 'THROMBUS TITAN', '+2,500 SCORE'], ['brain', NANOBOT, 'MEGA NANO BOT', '+5,000 SCORE']]) {
  test(`${name}: a boss that falls last has two seconds before the countdown takes the screen`, () => {
    const { sim, boss } = lastStand(area, design);
    const step = sim.step.bind(sim);
    sim.step = dt => { step(dt); if (boss.health > 0) fell(sim, boss); };
    const said = new Map();
    for (let t = 0; t < WAVE_OUTRO_TIME + 1 && sim.phase === 'combat'; t += DT) { frame(sim); said.set(title(), (said.get(title()) ?? 0) + DT); if (title() === name + ' DOWN') assert.equal(detail(), score); }
    assert.deepEqual([...said.keys()].filter(Boolean), [name + ' DOWN', 'AREA SECURED']);
    assert.ok(Math.abs(said.get(name + ' DOWN') - 2) < .2 && said.get('AREA SECURED') > 1.7, JSON.stringify([...said]));
  });
}

test('a boss that falls before the last pathogen: the countdown waits only for what is left of its two seconds', () => {
  for (const [later, left] of [[1, 1], [2.4, 0]]) {
    const { sim, boss } = lastStand('artery');
    const last = sim.createEnemy('bacillus', 0, 60);
    last.health = 1e9;
    sim.enemies.push(last);
    fell(sim, boss);
    applyEvents();
    assert.equal(detail(), 'CLEAR WHAT IS LEFT');
    for (let t = 0; t < later; t += DT) frame(sim);
    sim.enemies = [];
    let shown = 0;
    for (let t = 0; t < 3 && title() !== 'AREA SECURED'; t += DT) { frame(sim); if (title() === 'THROMBUS TITAN DOWN') { shown += DT; assert.equal(detail(), '+2,500 SCORE', 'nothing is left to clear'); } }
    assert.ok(Math.abs(shown - left) < .15, `${shown.toFixed(2)} s after ${later} s`);
  }
});

test('a mission lost or left while a boss is still falling leaves nothing of it on the next one', () => {
  const { sim, boss } = lastStand('artery');
  fell(sim, boss);
  applyEvents();
  frame(sim);
  assert.equal(title(), 'THROMBUS TITAN DOWN');
  sim.failedNode = sim.nodes[0];
  sim.nodes[0].health = 0;
  frame(sim);
  assert.equal(sim.phase, 'lost');
  assert.equal(hudFeed.outro, null, 'no countdown to a report that says the mission was won');
  resetHud();
  const next = play(new Simulation('artery', { ai: { seed: 3 } }));
  next.start();
  drawHud();
  assert.deepEqual([hudFeed.banner, hudFeed.outro, session.announcementTimer], [null, null, 0]);
});

test('the Mega Virus asks for survivors to be cleared only when there are some', () => {
  const sim = play(new Simulation('brain', { ai: { seed: 3 } }));
  sim.start();
  sim.events = [{ type: 'boss', stage: 'defeated', x: 0, y: 0, z: 0 }];
  sim.enemies = [sim.createEnemy('virus', 0, 20)];
  applyEvents();
  assert.equal(detail(), 'CLEAR SURVIVING PATHOGENS');
  sim.enemies = [];
  applyEvents();
  assert.deepEqual([title(), detail()], ['MEGA VIRUS DOWN', '']);
});

test('back from a menu in co-op, the player reads the newest boss message at once and no older one', () => {
  const news = [
    { type: 'boss', stage: 'defeated' },
    { type: 'levelBoss', stage: 'incoming', boss: 'nanobot', name: NANOBOT.name },
    { type: 'levelBoss', stage: 'arrive', boss: 'nanobot', name: NANOBOT.name, hint: NANOBOT.hint },
  ];
  const sim = play(new Simulation('brain', { ai: { seed: 3 } }), true);
  sim.start();
  sim.player.id = 1;
  // Seen as it happens, each waits its turn.
  for (const event of news) { sim.events = [event]; applyEvents(); }
  assert.equal(title(), 'MEGA VIRUS DOWN');
  assert.equal(hudFeed.bannersNext.length, 2);
  // Missed, only the last is worth telling.
  play(sim, true);
  sim.missed = news.map((event, i) => ({ clock: i, events: [event] }));
  sim.events = [];
  applyEvents();
  assert.deepEqual([title(), hudFeed.bannersNext.length], [NANOBOT.name.toUpperCase(), 0]);
  assert.equal(session.announcementTimer, hudFeed.banner.duration, 'for its whole time');
});

test('only your own turret reports to you', () => {
  const sim = play(new Simulation('artery', { ai: { seed: 3 } }), true);
  sim.start();
  sim.player.id = 1;
  for (const stage of ['deployed', 'moved', 'invalid']) {
    clearAnnouncement();
    sim.events = [{ type: 'turret', stage, playerId: 2, x: 0, y: 0, z: 0 }];
    applyEvents();
    assert.equal(title(), '', 'a teammate\'s: ' + stage);
    sim.events = [{ type: 'turret', stage, playerId: 1, x: 0, y: 0, z: 0 }];
    applyEvents();
    assert.notEqual(title(), '', 'yours: ' + stage);
  }
});

test('the crosshair marks what this suit hits and fells by any means, and nobody else\'s', () => {
  const sim = play(new Simulation('artery', { ai: { seed: 3 }, encounterSeed: 3 }), true);
  const tell = (...events) => { Object.assign(session, { hitTimer: 0, killTimer: 0 }); sim.events = events; applyEvents(); return [session.hitTimer > 0, session.killTimer > 0, hudFeed.run.count]; };
  const at = { x: 0, y: 1, z: 0 }, fresh = () => { hudFeed.run = { count: 0, points: 0, left: 0, pop: 0 }; };
  for (const source of ['player', 'melee', 'grenade']) {
    fresh();
    assert.deepEqual(tell({ type: 'hit', source, damage: 20, playerId: 1, ...at }), [true, false, 0], source);
    assert.deepEqual(tell({ type: 'kill', enemyType: 'virus', source, points: 100, playerId: 1, ...at }), [false, true, 1], source);
    assert.equal(hudFeed.run.points, 100);
  }
  fresh();
  assert.deepEqual(tell({ type: 'kill', enemyType: 'virus', source: 'grenade', points: 100, playerId: 2, ...at }), [false, false, 0], 'a teammate\'s');
  assert.deepEqual(tell({ type: 'kill', enemyType: 'virus', source: 'turret', points: 100, playerId: 1, ...at }), [false, false, 0], 'a turret\'s');
  assert.deepEqual(tell({ type: 'hit', source: 'player', damage: 0, blocked: 'shield', playerId: 1, ...at }).slice(0, 1), [false], 'a blocked shot');
  resetHud();
  assert.equal(hudFeed.run.left, 0);
});
