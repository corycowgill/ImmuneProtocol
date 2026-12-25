import test from 'node:test';
import assert from 'node:assert/strict';
import { PressMemory, PRESS_MEMORY } from '../dist/press-memory.mjs';
import { Simulation } from '../dist/simulation.mjs';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { COOP_TICK_RATE } from '../dist/coop-protocol.mjs';
import { loadoutWithWeapon, normalizeWeaponLoadout } from '../dist/weapon-mods.mjs';

globalThis.document ??= { getElementById: () => null };
const { CoopClient } = await import('../dist/coop-client.mjs');

const FRAME = 1 / 60;
const loadout = weapon => loadoutWithWeapon(normalizeWeaponLoadout({}), 'primary', weapon);
const count = (events, type, stage) => events.filter(event => event.type === type && (!stage || event.stage === stage) && !event.pellet).length;

// A quiet arena, played the way game.mjs plays a frame.
function solo(weapon = 'carbine', options = {}) {
  const sim = new Simulation('artery', { weaponLoadout: loadout(weapon) });
  sim.start();
  sim.tutorial = null;
  sim.spawnIndex = 1e6;
  const memory = new PressMemory(), heard = [];
  const frame = (pressed = {}, held = {}) => {
    sim.enemies.length = 0;
    const input = { moveX: 0, moveZ: 0, lookX: 0, lookY: 0, ...held, ...Object.fromEntries(Object.entries(pressed).map(([key, down]) => [key, down || !!held[key]])) };
    memory.apply(input, pressed, sim, FRAME, options);
    sim.step(FRAME, input);
    memory.answered(sim);
    heard.push(...sim.events);
    return sim.events;
  };
  const run = (seconds, held) => { for (let i = 0; i < Math.round(seconds / FRAME); i++) frame({}, held); };
  run(.5);
  heard.length = 0;
  return { sim, memory, heard, frame, run };
}
// Under a tenth of a second from the ground.
const falling = player => player.vy < 0 && player.lift < -player.vy * .09;

const CASES = {
  jump: { start: g => g.frame({ jump: true }), ready: sim => !sim.player.airborne, press: { jump: true }, answer: ['jump'] },
  dash: { start: g => g.frame({ dash: true }), ready: sim => sim.ability.dashCooldown <= 0, press: { dash: true }, answer: ['dash'] },
  bash: { start: g => g.frame({ melee: true }), ready: sim => sim.ability.meleeCooldown <= 0, press: { melee: true }, answer: ['melee', 'swing'] },
  grenade: { start: g => g.frame({ grenade: true }), ready: sim => sim.ability.throwCooldown <= 0, press: { grenade: true }, answer: ['throw', 'windup'] },
  'sniper shot': { weapon: 'sniper', start: g => g.frame({ fire: true }), ready: sim => sim.fireCooldown <= 0, press: { fire: true }, answer: ['shot'] },
  'shotgun shot': { weapon: 'shotgun', start: g => g.frame({ fire: true }), ready: sim => sim.fireCooldown <= 0, press: { fire: true }, answer: ['shot'] },
  'rocket': { weapon: 'launcher', start: g => g.frame({ fire: true }), ready: sim => sim.fireCooldown <= 0, press: { fire: true }, answer: ['shot'] },
  'reload out of a swap': { start: g => { g.sim.player.ammo = 5; g.frame({ swap: true }); g.sim.player.ammo = 5; }, ready: sim => sim.switching <= 0, press: { reload: true }, answer: ['reload', 'start'] },
  'shot out of a reload': { start: g => { g.sim.player.ammo = 5; g.frame({ reload: true }); }, ready: sim => sim.reloading <= 0, press: { fire: true }, answer: ['shot'] },
};

for (const [name, { weapon, start, ready, press, answer }] of Object.entries(CASES)) {
  test(`${name}: pressed 100 ms early it happens once, 200 ms early not at all`, () => {
    const setUp = () => { const game = solo(weapon); start(game); return game; };
    const probe = setUp();
    let frames = 0;
    while (!ready(probe.sim)) { probe.run(FRAME); frames++; }
    assert.ok(frames > 13, `takes ${frames} frames to be ready`);
    for (const [early, times] of [[.1, 1], [.033, 1], [0, 1], [.2, 0]]) {
      const game = setUp();
      game.run((frames - Math.round(early / FRAME)) * FRAME);
      game.heard.length = 0;
      game.frame(press);
      game.run(.6);
      assert.equal(count(game.heard, ...answer), times, `${early * 1000} ms early`);
    }
  });
}

test('a tap of fire out of a sprint fires one round', () => {
  const game = solo();
  game.run(.5, { sprint: true, moveZ: 1 });
  assert.equal(game.sim.player.sprinting, true);
  game.heard.length = 0;
  game.frame({ fire: true }, { sprint: true, moveZ: 1 });
  game.run(.5, { sprint: true, moveZ: 1 });
  assert.equal(count(game.heard, 'shot'), 1);
  assert.equal(game.sim.player.sprinting, true, 'and the sprint goes on');
});

test('a controller trigger pulled early and let go counts like a click', () => {
  const game = solo('sniper');
  game.frame({}, { fire: true });
  while (game.sim.fireCooldown > .1) game.frame({});
  game.heard.length = 0;
  for (let i = 0; i < 2; i++) game.frame({}, { fire: true });
  game.run(.4);
  assert.equal(count(game.heard, 'shot'), 1);
});

test('a tap of a quick gun is one round, however it lands between two', () => {
  for (const weapon of ['carbine', 'pistol']) for (let wait = 0; wait < 10; wait++) {
    const game = solo(weapon);
    game.frame({ fire: true });
    game.run(wait * FRAME);
    game.heard.length = 0;
    game.frame({ fire: true });
    game.run(.5);
    assert.equal(count(game.heard, 'shot'), 1, `${weapon}, ${wait} frames after the first`);
  }
});

test('a press is not carried over death, a pause, another gun or the boost cards', () => {
  const early = (then, press = { jump: true }, answer = ['jump'], weapon) => {
    const game = solo(weapon), options = {};
    if (press.jump) { game.frame({ jump: true }); while (!falling(game.sim.player)) game.frame({}); }
    else { game.frame(press); while (game.sim.fireCooldown > .1) game.frame({}); }
    game.heard.length = 0;
    game.frame(press);
    assert.ok(Object.values(game.memory.left).some(left => left > 0), 'it is being remembered');
    then(game, options);
    game.run(.5);
    return count(game.heard, ...answer);
  };
  assert.equal(early(() => {}), 1, 'left alone, it happens');
  assert.equal(early(game => game.memory.clear()), 0, 'a pause or a menu');
  assert.equal(early(game => { game.sim.player.health = 0; game.frame({}); game.sim.player.health = 100; }), 0, 'death');
  assert.equal(early(game => game.sim.setWeaponLoadout(loadout('carbine')), { fire: true }, ['shot'], 'sniper'), 0, 'the gun it was meant for is gone');
  // The boost cards come up between the press and its moment.
  const game = solo();
  game.frame({ jump: true });
  while (!falling(game.sim.player)) game.frame({});
  const input = { jump: true };
  game.memory.apply(input, input, game.sim, FRAME, {});
  game.memory.apply({}, {}, game.sim, FRAME, { cards: true });
  assert.ok(Object.values(game.memory.left).every(left => left === 0));
});

test('a swap or a reload pressed under the sealer waits for the sealer, not longer', () => {
  const game = solo();
  Object.assign(game.sim.player, { x: game.sim.nodes[0].x + 2.4, z: game.sim.nodes[0].z, ammo: 5 });
  game.sim.nodes[0].health = 40;
  for (let i = 0; i < 20; i++) game.frame({}, { repair: true });
  assert.equal(game.sim.repairing, true);
  game.heard.length = 0;
  game.frame({ swap: true }, { repair: true });
  for (let i = 0; i < 4; i++) game.frame({}, { repair: true });
  assert.equal(count(game.heard, 'swap'), 0);
  game.run(.3);
  assert.equal(count(game.heard, 'swap'), 1);
});

// Co-op: the same frame against a server a delay away, with commands and snapshots under way both ways.
function online(delay, weapon = 'carbine', jitter = 0) {
  const sim = new CoopSimulation([{ id: 'a', name: 'A', weaponLoadout: loadout(weapon) }, { id: 'b', name: 'B' }], 'artery');
  sim.start();
  sim.spawnIndex = 1e6;
  const TICK = 1 / COOP_TICK_RATE, suit = sim.suits[0], coop = new CoopClient('ws://127.0.0.1/coop'), memory = new PressMemory();
  suit.setWeaponLoadout?.(loadout(weapon));
  let seed = 9, clock = 0, tick = 0, due = 0, ack = 0;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const up = [], down = [], queue = [], heard = [], drawn = [];
  const later = (list, message) => list.push({ at: Math.max(list.at(-1)?.at ?? 0, clock + delay / 2 + random() * jitter), message });
  coop.socket = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: data => { const message = JSON.parse(data); if (message.type === 'input') later(up, message); } };
  coop.receive({ type: 'session', code: 'ABCDEFGH', id: 'a', token: 't' });
  coop.receive({ type: 'room', phase: 'playing', players: [] });
  const send = events => { const state = sim.snapshotFor('a'); delete state.events; later(down, JSON.stringify({ type: 'state', tick, ack, state, events })); };
  const frame = (pressed = {}, held = {}) => {
    clock += FRAME;
    while (due <= clock) {
      due += TICK;
      while (up.length && up[0].at <= due) queue.push(up.shift().message);
      const packet = queue.shift();
      if (packet) ack = packet.seq;
      sim.enemies.length = 0;
      sim.step(TICK, { a: packet?.input ?? { idle: true } });
      tick++;
      const own = sim.events.filter(event => event.playerId === 'a');
      heard.push(...own);
      send(own);
    }
    while (down.length && down[0].at <= clock) coop.receive(JSON.parse(down.shift().message));
    const view = coop.view;
    if (!view) return null;
    const input = { moveX: 0, moveZ: 0, lookX: 0, lookY: 0, fire: false, reload: false, repair: false, sprint: false, ...held };
    for (const key in pressed) input[key] = pressed[key] || !!held[key];
    memory.apply(input, pressed, view, FRAME, { online: coop.timing });
    const next = coop.frame(FRAME, input, clock * 1000);
    memory.answered(next, true);
    drawn.push(...next.events);
    return next;
  };
  const run = (seconds, held) => { for (let i = 0; i < Math.round(seconds / FRAME); i++) frame({}, held); };
  run(.6);
  heard.length = drawn.length = 0;
  return { sim, suit, coop, memory, heard, drawn, frame, run };
}

const ONLINE = {
  jump: [{ jump: true }, ['jump'], game => game.coop.view.player.airborne],
  dash: [{ dash: true }, ['dash'], game => game.coop.view.ability.dashCooldown - game.coop.timing.lead > 0],
  bash: [{ melee: true }, ['melee', 'swing'], game => game.coop.view.ability.meleeCooldown - game.coop.timing.lead > 0],
  grenade: [{ grenade: true }, ['throw', 'windup'], game => game.coop.view.ability.throwCooldown - game.coop.timing.lead > 0],
  'sniper shot': [{ fire: true }, ['shot'], game => game.coop.timing.fireCooldown > 0, 'sniper'],
  'carbine shot': [{ fire: true }, ['shot'], game => game.coop.timing.fireCooldown > 0],
};
for (const [name, [press, answer, busy, weapon]] of Object.entries(ONLINE)) {
  test(`co-op ${name}: one press, one action, whatever the delay`, () => {
    for (const [delay, jitter] of [[0, 0], [.08, .03], [.25, 0]]) {
      const opened = online(delay, weapon, jitter);
      opened.frame(press);
      opened.run(.4);
      let frames = Math.round(.4 / FRAME) ;
      while (busy(opened) && frames < 200) { opened.frame(); frames++; }
      const label = `${delay * 1000} ms, jitter ${jitter * 1000} ms`;
      assert.equal(count(opened.heard, ...answer), 1, 'the first press alone, ' + label);
      const quick = name === 'carbine shot';
      for (const early of quick ? [.05, .1] : [.05, .14]) {
        const game = online(delay, weapon, jitter);
        game.frame(press);
        game.run(quick ? .118 - early : frames * FRAME - early);
        game.frame(press);
        game.run(.5);
        assert.equal(count(game.heard, ...answer), 2, `pressed again ${early * 1000} ms early, ${label}`);
      }
    }
  });
}

test('co-op: fire or reload pressed at the end of a reload or a swap happens once', () => {
  for (const delay of [0, .06, .15]) for (const [first, press, answer] of [
    [{ reload: true }, { fire: true }, ['shot']], [{ swap: true }, { fire: true }, ['shot']], [{ swap: true }, { reload: true }, ['reload', 'start']],
  ]) {
    const game = online(delay);
    game.suit.player.ammo = 5;
    game.run(.5);
    game.frame(first);
    // Until this screen reckons there are 100 ms to go.
    let left = 9, frames = 0;
    while ((left > .1 || frames < 40) && frames++ < 200) {
      const view = game.frame(), timer = first.reload ? view.reloading : view.switching;
      left = timer > 0 ? timer - game.coop.timing.lead : frames > 40 ? 0 : 9;
      if (frames > 8 && timer > 0 && left <= .1) break;
    }
    game.suit.player.ammo = Math.min(game.suit.player.ammo, 12);
    game.heard.length = 0;
    game.frame(press);
    game.run(.6);
    assert.equal(count(game.heard, ...answer), 1, `${Object.keys(first)} then ${Object.keys(press)}, ${delay * 1000} ms`);
  }
});

test('co-op: a tap of fire out of a sprint is drawn once and fired once', () => {
  for (const delay of [0, .1]) {
    const game = online(delay);
    game.run(.8, { sprint: true, moveZ: 1 });
    game.heard.length = game.drawn.length = 0;
    game.frame({ fire: true }, { sprint: true, moveZ: 1 });
    game.run(.6, { sprint: true, moveZ: 1 });
    assert.equal(count(game.heard, 'shot'), 1, delay * 1000 + ' ms');
    assert.equal(game.drawn.filter(event => event.type === 'shot' && !event.echo).length, 1, 'no ghost round');
  }
});

test('it lasts 150 ms', () => assert.equal(PRESS_MEMORY, .15));
