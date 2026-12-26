import test from 'node:test';
import assert from 'node:assert/strict';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { Simulation } from '../dist/simulation.mjs';
import { applyDifficulty } from '../dist/difficulty.mjs';
import { applyEndless } from '../dist/endless.mjs';
import { WEAPON_CHARMS, WEAPON_TYPES, loadoutWithWeapon } from '../dist/weapon-mods.mjs';
import { BOOSTS, BOOST_BREAK, BOOST_POWER, PLAIN_BOOSTS, SPECIAL_BOOSTS, boostRepair, boostWorks, drawBoosts } from '../dist/boosts.mjs';

const DT = 1 / 30;
const AREAS = ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain'];
const mission = (area = 'artery', options = {}) => { const sim = new Simulation(area, { encounterSeed: 11, ...options }); sim.start(); return sim; };
const wait = (sim, seconds, input) => { for (let t = 0; t < seconds; t += DT) sim.step(DT, input); };
// A field with only the pathogens a test puts there, none of them arriving on their own.
function field(boosts, ...spots) {
  const sim = mission();
  sim.enemies = [];
  sim.encounterPlan = null;
  sim.spawnIndex = 0;
  sim.spawnCountdown = 1e6;
  Object.assign(sim.player, { x: 20, z: 40, yaw: 0, pitch: 0 });
  sim.boosts = boosts;
  sim.setWeaponLoadout(sim.weaponLoadout);
  sim.enemies = spots.map(([x, z, type = 'virus']) => Object.assign(sim.createEnemy(type, 20 + x, 40 + z), { health: 500, maxHealth: 500 }));
  sim.events = [];
  return sim;
}
const shown = (sim, id) => sim.events.filter(event => event.type === 'boost' && event.stage === 'trigger' && event.id === id);

test('every mission offers a choice at a pause, and three working cards with two specials among them', () => {
  for (const area of AREAS) {
    const sim = mission(area);
    if (!sim.boostOffer) {
      sim.enemies = [];
      sim.clearWave();
    }
    assert.equal(sim.boostOffer?.length, 3, area);
    assert.equal(new Set(sim.boostOffer).size, 3, area);
    assert.ok(sim.boostOffer.filter(id => BOOSTS[id].special).length >= 1, area);
    assert.ok(sim.boostOffer.some(id => !BOOSTS[id].special), area + ': a plain card too');
    for (const id of sim.boostOffer) assert.ok(boostWorks(sim, id), area + ' ' + id);
  }
});

test('nobody is offered boosts during the lesson, in practice against a boss, or after the last wave', () => {
  // The first mission of someone new to the game begins with a lesson, and offers boosts like any other after it.
  const first = mission('artery', { tutorial: true });
  assert.ok(first.tutorial);
  assert.equal(first.openBoosts(), false);
  assert.equal(first.boostOffer, null);
  first.tutorial = null;
  first.clearWave();
  assert.equal(first.boostOffer.length, 3);
  assert.equal(mission('brain', { bossPractice: true }).boostOffer, null);
  const last = mission();
  last.wave = last.waves;
  last.clearWave();
  assert.equal(last.phase, 'won');
  assert.equal(last.boostOffer, null);
  const off = mission('heart', { boosts: false });
  assert.equal(off.boostOffer, null);
  assert.equal(off.boostHold, 0);
});

test('no card comes back in the very next offer, and the same seed draws the same cards', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const sim = mission('artery', { encounterSeed: seed }), again = mission('artery', { encounterSeed: seed });
    let last = [];
    for (let wave = 1; wave <= 4; wave++) {
      for (const run of [sim, again]) { run.wave = wave; run.lastBoostOffer = last; }
      const cards = drawBoosts(sim, sim);
      assert.deepEqual(drawBoosts(again, again), cards);
      assert.equal(cards.filter(id => BOOSTS[id].special).length, 2);
      assert.ok(cards.every(id => !last.includes(id)), 'seed ' + seed + ' wave ' + wave);
      assert.ok(cards.every(id => !sim.boosts.includes(id) || !BOOSTS[id].special), 'a held special is not offered again');
      last = cards;
      for (const run of [sim, again]) run.boosts = [...run.boosts, cards[wave % 3]];
    }
  }
});

test('a card that would do nothing for the weapon in hand is not offered', () => {
  const holding = weapon => mission('artery', { weaponLoadout: loadoutWithWeapon(undefined, 'primary', weapon) });
  for (const weapon of Object.keys(WEAPON_TYPES)) {
    for (const id of PLAIN_BOOSTS) {
      const sim = holding(weapon);
      if (!boostWorks(sim, id)) continue;
      const before = { ...sim.weapon, magazine: sim.magazineSize, magazineScale: 1 };
      sim.boosts = [id];
      sim.setWeaponLoadout(sim.weaponLoadout);
      assert.notDeepEqual({ ...sim.weapon, magazine: sim.magazineSize, magazineScale: 1 }, before, weapon + ' ' + id);
    }
  }
  assert.equal(boostWorks(holding('launcher'), 'cytotoxic'), false);
  assert.equal(boostWorks(holding('launcher'), 'luck'), false);
  assert.equal(boostWorks(holding('launcher'), 'accuracy'), false);
  assert.equal(boostWorks(holding('sniper'), 'accuracy'), false);
  assert.ok(SPECIAL_BOOSTS.every(id => boostWorks(holding('carbine'), id)));
  // Held as often as it counts: not offered a fourth time.
  const sim = holding('carbine');
  sim.boosts = ['arc', 'arc', 'arc'];
  assert.equal(boostWorks(sim, 'arc'), false);
});

test('taking a card strengthens the weapon in hand and the one on the back, and ends the pause early', () => {
  const sim = mission();
  sim.clearWave();
  assert.equal(sim.intermission, BOOST_BREAK.open);
  sim.boostOffer = ['strength', 'capacity', 'arc'];
  assert.equal(sim.takeBoost('strength'), false, 'a press still meant for the fight does not choose');
  wait(sim, 1);
  assert.equal(sim.takeBoost('fury'), false, 'not on offer');
  const { magazineSize } = sim, damage = sim.weapon.bodyDamage;
  assert.equal(sim.takeBoost('capacity'), true);
  assert.equal(sim.takeBoost('strength'), false, 'one each');
  assert.deepEqual(sim.boosts, ['capacity']);
  assert.ok(sim.magazineSize > magazineSize);
  assert.equal(sim.player.ammo, sim.magazineSize, 'a full magazine is still full');
  assert.equal(sim.weapon.bodyDamage, damage);
  sim.step(DT, {});
  assert.deepEqual(sim.events.filter(event => event.type === 'boost').map(event => [event.stage, event.id]), [['take', 'capacity']]);
  assert.equal(sim.boostTaken, 'capacity', 'its tick shows for a moment');
  wait(sim, BOOST_BREAK.shown);
  assert.equal(sim.boostOffer, null);
  let clock = 1 + BOOST_BREAK.shown;
  while (sim.phase === 'intermission') { sim.step(DT, {}); clock += DT; }
  assert.ok(Math.abs(clock - BOOST_BREAK.usual) < .15, 'no shorter than a break used to be: ' + clock);
  sim.step(DT, { swap: true });
  assert.equal(sim.magazineSize, Math.round(WEAPON_TYPES.pistol.stats.magazine * (1 + WEAPON_CHARMS.capsule.buffs.magazineScale)));
});

test('an offer that is ignored closes itself and costs nothing', () => {
  const sim = mission(), before = sim.weapon;
  sim.clearWave();
  wait(sim, BOOST_BREAK.open + .1);
  assert.equal(sim.phase, 'combat');
  assert.equal(sim.wave, 2);
  assert.equal(sim.boostOffer, null);
  assert.deepEqual(sim.boosts, []);
  assert.deepEqual(sim.weapon, before);
});

test('the junction and the heart hold their clocks while the cards are up', () => {
  const junction = mission('junction');
  const first = junction.junctionWave.surges[0].at;
  assert.ok(Math.abs(junction.junctionSurge.remaining - first - BOOST_BREAK.open) < 1e-6);
  wait(junction, BOOST_BREAK.open - .1);
  assert.equal(junction.enemies.length, 0);
  wait(junction, first + .3);
  assert.equal(junction.boostOffer, null);
  assert.ok(junction.enemies.length > 0);

  const heart = mission('heart');
  wait(heart, 1);
  assert.ok(heart.enemies.every(enemy => enemy.type === 'colony'));
  heart.takeBoost(heart.boostOffer[0]);
  let held = 0;
  while (heart.boostHold > 0) { heart.step(DT, {}); held += DT; }
  assert.ok(held <= BOOST_BREAK.shown + DT * 2);
  assert.equal(heart.valve.open, 0);
  wait(heart, 2.5);
  assert.ok(heart.enemies.some(enemy => enemy.type !== 'colony'), 'the patrols set out from here');
});

test('the stomach waits for the choice, then goes on to its intake', () => {
  const sim = mission('stomach');
  sim.enemies = [];
  sim.clearWave();
  assert.equal(sim.gastric.stage, 'flooded');
  wait(sim, 5);
  assert.equal(sim.gastric.stage, 'flooded');
  assert.equal(sim.organ.phase, 'recovery', 'no surge while choosing');
  wait(sim, BOOST_BREAK.open - 4.9);
  assert.equal(sim.gastric.stage, 'intake');
  assert.equal(sim.enemies.length, 0);
  assert.equal(sim.boostOffer, null);
});

test('a retry from a checkpoint keeps the boosts earned up to it', () => {
  const sim = applyDifficulty(new Simulation('lungs', { encounterSeed: 5 }), 'hard');
  sim.start();
  sim.enemies = [];
  sim.clearWave();
  wait(sim, 1);
  sim.boostOffer = ['capacity', 'arc', 'luck'];
  sim.takeBoost('capacity');
  while (sim.phase === 'intermission') sim.step(DT, {});
  const checkpoint = JSON.parse(JSON.stringify(sim.checkpoint));
  sim.enemies = [];
  sim.clearWave();
  wait(sim, 1);
  sim.takeBoost(sim.boostOffer[0]);
  assert.equal(sim.boosts.length, 2);
  const offered = checkpoint.suits[0].lastBoostOffer;

  const retry = applyDifficulty(new Simulation('lungs', {}), 'hard');
  retry.start(checkpoint);
  assert.deepEqual(retry.boosts, ['capacity'], 'the one earned after it is not kept');
  assert.equal(retry.player.ammo, retry.magazineSize);
  assert.ok(retry.magazineSize > new Simulation('lungs').magazineSize);
  assert.deepEqual(retry.lastBoostOffer, offered);
  // One kept from before there were boosts, or holding one this build does not know, still loads.
  delete checkpoint.suits[0].boosts;
  retry.start(checkpoint);
  assert.deepEqual(retry.boosts, []);
  checkpoint.suits[0].boosts = ['arc', 'later-version', 7];
  retry.start(checkpoint);
  assert.deepEqual(retry.boosts, ['arc']);
  retry.start();
  assert.deepEqual(retry.boosts, [], 'a fresh start has none');
});

test('cytotoxic rounds: a critical kill hurts what is beside it, and sets nothing else off', () => {
  const sim = field(['cytotoxic'], [0, -10], [2, -10], [0, -30]);
  const [first, beside, far] = sim.enemies, { damage } = BOOST_POWER.cytotoxic[0];
  beside.health = damage - 1;
  sim.hitEnemy(first, 1e4, true, first, 'player', sim);
  assert.deepEqual(sim.enemies, [far], 'the burst killed its neighbour');
  assert.equal(shown(sim, 'cytotoxic').length, 1);
  assert.equal(shown(sim, 'cytotoxic')[0].targets.length, 1);
  assert.equal(far.health, 500);
  assert.equal(sim.kills, 2, 'and the kill counts');
  const plain = field(['cytotoxic'], [0, -10], [2, -10]);
  plain.hitEnemy(plain.enemies[0], 1e4, false, plain.enemies[0], 'player', plain);
  assert.equal(plain.enemies[0].health, 500, 'not a critical');
});

test('antibody arc: every third hit jumps on, and waits charged for company', () => {
  const sim = field(['arc'], [0, -10], [4, -10], [0, -25]);
  const [target, near, far] = sim.enemies;
  for (let i = 0; i < 2; i++) sim.hitEnemy(target, 20, false, target, 'player', sim);
  assert.equal(near.health, 500);
  sim.hitEnemy(target, 20, false, target, 'player', sim);
  const arc = 20 * BOOST_POWER.arc[0].share;
  assert.equal(near.health, 500 - arc);
  assert.equal(far.health, 500);
  assert.equal(shown(sim, 'arc').length, 1);
  sim.enemies = [target];
  for (let i = 0; i < 6; i++) sim.hitEnemy(target, 20, false, target, 'player', sim);
  sim.enemies = [target, near];
  sim.hitEnemy(target, 20, false, target, 'player', sim);
  assert.equal(near.health, 500 - arc * 2, 'the next hit with company arcs at once');
  sim.hitEnemy(target, 20, false, target, 'turret');
  assert.equal(sim.arcHits, 0, "a turret's hits are not the suit's");
});

test('phagocyte: close kills mend the suit, distant ones do not', () => {
  const sim = field(['phagocyte'], [0, -3], [0, -8]);
  const [close, far] = sim.enemies;
  sim.player.health = 50;
  sim.hitEnemy(far, 1e4, false, far, 'player', sim);
  assert.equal(sim.player.health, 50);
  sim.hitEnemy(close, 1e4, false, close, 'melee', sim);
  assert.equal(sim.player.health, 50 + BOOST_POWER.phagocyte[0].health);
  assert.equal(shown(sim, 'phagocyte')[0].health, BOOST_POWER.phagocyte[0].health);
});

test('cytokine pulse: only a reload from empty stuns, and only what is near', () => {
  const sim = field(['cytokine'], [0, -5], [0, -25]);
  const [near, far] = sim.enemies;
  const reload = () => { const seen = []; for (let t = 0; t < 2; t += DT) { sim.step(DT, { reload: t === 0 }); seen.push(...shown(sim, 'cytokine')); } return seen; };
  sim.player.ammo = 5;
  assert.equal(reload().length, 0, 'rounds were left');
  sim.player.ammo = 0;
  let stunned = 0;
  for (let t = 0; t < 1.6; t += DT) {
    Object.assign(near, { x: 20, z: 35 });
    Object.assign(far, { x: 20, z: 15 });
    sim.step(DT, { reload: t === 0 });
    if (shown(sim, 'cytokine').length) stunned = near.stunRemaining;
  }
  assert.ok(stunned > 1, 'stunned for ' + stunned);
  assert.ok(!(far.stunRemaining > 0));
});

test('lysozyme dash: burns and throws aside whatever it passes through, once a dash', () => {
  const sim = field(['lysozyme'], [.5, -2.5], [6, -2.5]);
  const [inTheWay, beside] = sim.enemies;
  for (const enemy of sim.enemies) { enemy.y = sim.player.y; enemy.stunRemaining = 5; }
  let burns = 0;
  for (let i = 0; i < 12; i++) { sim.step(DT, { dash: i === 0, moveZ: 1 }); burns += shown(sim, 'lysozyme').length; }
  assert.equal(burns, 1);
  assert.equal(inTheWay.health, 500 - BOOST_POWER.lysozyme[0].damage);
  assert.ok(inTheWay.x > 20.8, 'thrown to its own side: ' + inTheWay.x);
  assert.equal(beside.health, 500);
});

test('complement cascade: a repair pulse strikes the pathogens nearest the tissue, as many as its rank reaches', () => {
  const sim = field(['complement']);
  const node = sim.nodes[0];
  node.health = 40;
  Object.assign(sim.player, { x: node.x, z: node.z + 2.2 });
  sim.enemies = [6, 8, 10, 12].map(gap => Object.assign(sim.createEnemy('virus', node.x + gap, node.z), { health: 500, maxHealth: 500, stunRemaining: 99 }));
  const order = [...sim.enemies];
  let pulses = 0;
  for (let t = 0; t < 1.5 && !pulses; t += DT) { sim.step(DT, { repair: true }); pulses += shown(sim, 'complement').length; }
  assert.equal(pulses, 1);
  const { damage, targets } = BOOST_POWER.complement[0];
  assert.equal(targets, 3);
  assert.deepEqual(order.map(enemy => 500 - enemy.health), [damage, damage, damage, 0]);
});

test('boosts leave bosses, and colonies behind a shut valve, alone', () => {
  const sim = field(['cytotoxic', 'arc', 'complement'], [0, -10], [2, -10]);
  const [first, boss] = sim.enemies;
  Object.assign(boss, { boss: 'test', damageTaken: 0 });
  for (let i = 0; i < 3; i++) sim.hitEnemy(first, 5, false, first, 'player', sim);
  sim.hitEnemy(first, 1e4, true, first, 'player', sim);
  assert.equal(boss.health, 500);

  // Nor a segment of the Tapeworm: not the arc, a burst or a repair pulse.
  const gut = field(['cytotoxic', 'arc', 'complement'], [0, -10], [2, -10]);
  const [prey, segment] = gut.enemies;
  Object.assign(segment, { segmentOf: 99, order: 1 });
  for (let i = 0; i < 3; i++) gut.hitEnemy(prey, 5, false, prey, 'player', gut);
  gut.hitEnemy(prey, 1e4, true, prey, 'player', gut);
  boostRepair(gut, gut, segment);
  assert.equal(segment.health, 500);

  const heart = mission('heart');
  heart.boosts = ['cytotoxic'];
  const colonies = heart.enemies.map(({ health }) => health), colony = heart.enemies[0];
  const mouth = heart.createEnemy('virus', heart.nodes[colony.valveIndex].x, heart.nodes[colony.valveIndex].z);
  Object.assign(mouth, { x: colony.x + 1.5, z: colony.z + 40 });
  heart.enemies.push(mouth);
  heart.hitEnemy(mouth, 1e4, true, mouth, 'player', heart);
  assert.deepEqual(heart.enemies.map(({ health }) => health), colonies);
});

test('co-op: every player chooses for their own suit, and the pause waits for all of them', () => {
  const sim = new CoopSimulation([{ id: 'alpha' }, { id: 'bravo' }], 'lungs', { encounterSeed: 3 });
  sim.start();
  sim.enemies = [];
  sim.clearWave();
  const [a, b] = ['alpha', 'bravo'].map(id => sim.snapshotFor(id));
  assert.equal(a.boostOffer.length, 3);
  assert.equal(b.boostOffer.length, 3);
  assert.notDeepEqual(a.boostOffer, b.boostOffer, 'their own cards');
  wait(sim, 1);
  sim.suits[0].boostOffer = ['strength', 'arc', 'luck'];
  sim.suits[1].boostOffer = ['reload', 'arc', 'luck'];
  assert.equal(sim.takeBoostFor('alpha', 'reload'), false, "not from bravo's cards");
  assert.equal(sim.takeBoostFor('alpha', 'strength'), true);
  assert.ok(sim.suits[0].weapon.bodyDamage > sim.suits[1].weapon.bodyDamage);
  sim.step(DT, {});
  const taken = sim.events.find(event => event.type === 'boost');
  assert.equal(taken.playerId, 'alpha');
  assert.ok(taken.sequence > 0);
  wait(sim, 4);
  assert.equal(sim.phase, 'intermission', 'bravo has not chosen');
  assert.equal(sim.snapshotFor('alpha').boostOffer, null);
  assert.equal(sim.snapshotFor('bravo').boostOffer.length, 3);
  // A player who drops holds nobody up.
  sim.setLinked('bravo', false);
  let left = 0;
  while (sim.phase === 'intermission') { sim.step(DT, {}); left += DT; }
  assert.ok(left <= BOOST_BREAK.least + .1, 'left ' + left);
  assert.deepEqual(sim.snapshotFor('alpha').boosts, ['strength']);
  assert.deepEqual(sim.suits[1].boosts, []);

  const retry = new CoopSimulation([{ id: 'bravo' }, { id: 'alpha' }], 'lungs');
  retry.start(JSON.parse(JSON.stringify(sim.checkpoint)));
  assert.deepEqual(retry.suits.map(suit => suit.boosts), [[], ['strength']]);
  assert.ok(retry.suits[1].weapon.bodyDamage > retry.suits[0].weapon.bodyDamage);
  assert.deepEqual(retry.checkpoint.suits.map(suit => suit.boosts), [[], ['strength']], 'and a second retry keeps them too');
});

test('co-op: cards at the start of a mission, and for a player who drops in while they are up', () => {
  const sim = new CoopSimulation([{ id: 'alpha' }, { id: 'bravo' }], 'junction');
  sim.start();
  assert.ok(sim.suits.every(suit => suit.boostOffer.length === 3));
  sim.joinSuit({ id: 'charlie', name: 'C' });
  assert.equal(sim.snapshotFor('charlie').boostOffer.length, 3);
  assert.ok(sim.snapshotFor('charlie').boostRemaining > 7);
  wait(sim, BOOST_BREAK.open + .1);
  assert.ok(sim.suits.every(suit => suit.boostOffer === null));
  assert.equal(sim.snapshotFor('charlie').boostRemaining, 0);
});

test('Endless offers a choice after every wave, and lets a special be taken again once all are held', () => {
  const sim = applyEndless(applyDifficulty(new Simulation('artery', { encounterSeed: 4 }), 'medium'));
  sim.start();
  for (let wave = 1; wave <= 14; wave++) {
    sim.enemies = [];
    sim.clearWave();
    assert.equal(sim.boostOffer.length, 3, 'wave ' + wave);
    wait(sim, .5);
    assert.ok(sim.takeBoost(sim.boostOffer.find(id => BOOSTS[id].special) ?? sim.boostOffer[0]));
    while (sim.phase === 'intermission') sim.step(DT, {});
  }
  assert.ok(SPECIAL_BOOSTS.every(id => sim.boosts.includes(id)));
  assert.ok(sim.boosts.some((id, index) => sim.boosts.indexOf(id) !== index));
  assert.ok(sim.weapon.reloadSeconds > 0 && sim.weapon.aimCritical <= .7);
});
