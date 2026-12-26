import test from 'node:test';
import assert from 'node:assert/strict';
import { CoopSimulation, REWIND } from '../dist/coop-simulation.mjs';
import { COOP_PROTOCOL_VERSION, COOP_TICK_RATE } from '../dist/coop-protocol.mjs';
import { CoopRooms } from './rooms.mjs';

// The client module reaches for the lobby's DOM when it is built; without one it skips the lobby.
globalThis.document ??= { getElementById: () => null };
const { CoopClient, INTERPOLATION_DELAY_MS } = await import('../dist/coop-client.mjs');

const TICK = 1 / COOP_TICK_RATE, TICK_MS = 1000 / COOP_TICK_RATE;

// A pathogen walking across the shooter's sights, one step per tick.
function crossing() {
  const sim = new CoopSimulation([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'artery');
  sim.start();
  sim.spawnIndex = 1e6;
  const shooter = sim.suits[0];
  Object.assign(shooter.player, { x: 0, z: 0, yaw: 0, pitch: 0 });
  sim.players[1].health = 0;
  const target = sim.createEnemy('virus', 0, -10, sim.nodes[0]);
  Object.assign(target, { y: shooter.player.y, speed: 0, health: 1e6, maxHealth: 1e6 });
  sim.enemies = [target];
  sim.history = [];
  return { sim, shooter, target };
}

test('lag compensation traces a shot against where the shooter saw the pathogen', () => {
  const { sim, shooter, target } = crossing();
  // Record where it stood, then move it well clear of the crosshair.
  for (let i = 0; i < 6; i++) {
    sim.frame++;
    sim.history.push({ frame: sim.frame, at: new Map([[target.id, [i < 3 ? 0 : 3, target.y, -10, 0]]]) });
  }
  target.x = 3;
  shooter.viewTick = sim.frame - 4.5;
  const health = target.health;
  sim.events = [];
  sim.shoot(true, shooter);
  assert.ok(target.health < health, 'the shot lands where the pathogen was on screen');
  assert.ok(Math.abs(target.x - 3) < .5, 'and the pathogen is back where it is now, knockback and all');
  assert.equal(sim.events.find(event => event.type === 'shot').hit, true);

  // A view older than the cap is pulled forward to the oldest kept, so it cannot reach back far.
  shooter.fireCooldown = 0;
  sim.history = [{ frame: sim.frame - REWIND.ticks, at: new Map([[target.id, [3, target.y, -10, 0]]]) }, { frame: sim.frame, at: new Map([[target.id, [3, target.y, -10, 0]]]) }];
  shooter.viewTick = sim.frame - 100;
  const before = target.health;
  sim.shoot(true, shooter);
  assert.equal(target.health, before, 'too old a view misses the pathogen that has moved on');
});

test('the room steps record history and read each player\'s view tick', () => {
  const { sim } = crossing();
  for (let i = 0; i < 20; i++) sim.step(TICK, { a: { view: sim.frame - 2 } });
  assert.equal(sim.frame, 20);
  assert.equal(sim.history.length, REWIND.ticks + 2);
  assert.equal(sim.history.at(-1).frame, 20);
  assert.equal(sim.suits[0].viewTick, 17);
});

function client() {
  const coop = new CoopClient('ws://127.0.0.1/coop');
  const sent = [];
  coop.socket = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: data => sent.push(JSON.parse(data)) };
  coop.receive({ type: 'session', code: 'ABCDEFGH', id: 'a', token: 't' });
  coop.receive({ type: 'room', phase: 'playing', players: [] });
  return { coop, sent };
}

function snapshot(sim, tick, ack = 0, events = []) {
  const state = sim.snapshotFor('a');
  delete state.events;
  return { type: 'state', tick, ack, state: JSON.parse(JSON.stringify(state)), events };
}

test('a fired shot shows at once, and the server\'s copy only confirms it', () => {
  const { sim } = crossing();
  const { coop, sent } = client();
  coop.receive(snapshot(sim, 2));
  const ammo = sim.suits[0].player.ammo;
  const first = coop.frame(TICK * 1.01, { fire: true, lookX: 0, lookY: 0 }, 1000);
  const shots = first.events.filter(event => event.type === 'shot');
  assert.equal(shots.length, 1, 'the tracer, flash and sound play this frame');
  assert.equal(shots[0].predicted, true);
  assert.equal(shots[0].hit, false, 'the hit marker waits for the server');
  assert.equal(first.player.ammo, ammo - 1);
  const packet = sent.find(message => message.type === 'input' && message.input.fire);

  // Held through the gun's cooldown, no second round is drawn before it could fire.
  const held = coop.frame(TICK * 1.01, { fire: true, lookX: 0, lookY: 0 }, 1033);
  assert.equal(held.events.filter(event => event.type === 'shot').length, 0);

  // The server fires that packet's shot: it comes back as an echo carrying the hit.
  sim.suits[0].player.ammo = ammo - 1;
  const confirm = { type: 'shot', playerId: 'a', weapon: 'carbine', pellet: 0, hit: true, crit: false, x: 0, y: 1, z: -10 };
  coop.receive(snapshot(sim, 4, packet.seq, [confirm]));
  const after = coop.frame(0, { lookX: 0, lookY: 0 }, 1066);
  const echoed = after.events.find(event => event.type === 'shot');
  assert.equal(echoed.echo, true);
  assert.equal(echoed.hit, true);
  assert.equal(after.player.ammo, ammo - 1, 'the round is not counted twice');

  // A teammate's shot is never treated as an echo.
  coop.receive(snapshot(sim, 6, packet.seq, [{ ...confirm, echo: undefined, playerId: 'b' }]));
  assert.equal(coop.frame(0, { lookX: 0, lookY: 0 }, 1100).events.find(event => event.type === 'shot').echo, undefined);
});

test('with the trigger held, the client and the server fire on the same commands', () => {
  const { sim } = crossing();
  sim.enemies = [];
  const { coop, sent } = client();
  coop.receive(snapshot(sim, 0));
  const drawn = [], fired = [];
  for (let tick = 1; tick <= 90; tick++) {
    const view = coop.frame(TICK * 1.0001, { fire: true, lookX: 0, lookY: 0 }, 1000 + tick * TICK_MS);
    const packet = sent.filter(message => message.type === 'input').at(-1);
    if (view.events.some(event => event.type === 'shot' && event.predicted)) drawn.push(packet.seq);
    sim.enemies = []; sim.suits[0].player.ammo = 30;
    sim.step(TICK, { a: packet.input });
    const shots = sim.events.filter(event => event.type === 'shot' && event.playerId === 'a');
    if (shots.length) fired.push(packet.seq);
    coop.receive(snapshot(sim, tick, packet.seq, JSON.parse(JSON.stringify(shots))));
  }
  assert.deepEqual(drawn, fired);
  assert.ok(Math.abs(fired.length - 90 * TICK / sim.suits[0].weapon.interval) <= 1.5, `${fired.length} shots in three seconds`);
});

test('a predicted shot the server never fired is dropped when its packet is acknowledged', () => {
  const { sim } = crossing();
  const { coop, sent } = client();
  coop.receive(snapshot(sim, 2));
  coop.frame(TICK * 1.01, { fire: true, lookX: 0, lookY: 0 }, 1000);
  const packet = sent.find(message => message.type === 'input' && message.input.fire);
  assert.equal(coop.predicted.length, 1);
  coop.receive(snapshot(sim, 4, packet.seq));
  assert.equal(coop.predicted.length, 0);
  assert.equal(coop.frame(0, { lookX: 0, lookY: 0 }, 1033).player.ammo, sim.suits[0].player.ammo);
});

test('no shot is predicted while reloading, switching, empty or with a rocket launcher', () => {
  const { sim } = crossing();
  for (const change of [
    state => { state.reloading = 1; },
    state => { state.switching = .3; },
    state => { state.player.ammo = 0; },
    state => { state.weapon.projectileSpeed = 30; },
    state => { state.player.downed = true; },
  ]) {
    const { coop } = client();
    const message = snapshot(sim, 2);
    change(message.state);
    coop.receive(message);
    const view = coop.frame(TICK * 1.01, { fire: true, lookX: 0, lookY: 0 }, 1000);
    assert.equal(view.events.filter(event => event.type === 'shot').length, 0);
  }
});

test('other actors are drawn a moment behind, blended between the snapshots either side', () => {
  const { sim, target } = crossing();
  const { coop, sent } = client();
  const at = (tick, x) => { target.x = x; return snapshot(sim, tick); };
  // Packets arrive on time: tick n at n ticks' worth of milliseconds.
  for (const [tick, x] of [[10, 0], [12, 2], [14, 4]]) {
    const message = at(tick, x);
    coop.receive(message);
    coop.bufferSnapshot(tick, coop.latest.state, tick * TICK_MS);
  }
  coop.clockOffset = 0;
  // Drawn 100 ms (three ticks) behind tick 14.5: tick 11.5, between the first two snapshots.
  const now = 14.5 * TICK_MS;
  const view = coop.frame(0, { lookX: 0, lookY: 0 }, now);
  const drawn = view.enemies.find(enemy => enemy.id === target.id);
  assert.ok(Math.abs(drawn.x - 1.5) < 1e-6, 'x ' + drawn.x);
  assert.ok(Math.abs(coop.viewTick - (14.5 - INTERPOLATION_DELAY_MS / TICK_MS)) < 1e-9);

  // The next packet names that tick, for lag compensation.
  coop.frame(TICK * 1.01, { lookX: 0, lookY: 0 }, now);
  assert.equal(sent.at(-1).input.view, Math.round(coop.viewTick * 100) / 100);

  // A pathogen gone from the newest snapshot is not drawn from the older ones.
  sim.enemies = [];
  coop.receive(snapshot(sim, 16));
  coop.bufferSnapshot(16, coop.latest.state, 16 * TICK_MS);
  assert.equal(coop.frame(0, { lookX: 0, lookY: 0 }, now).enemies.length, 0);
});

test('the clock estimate follows early packets at once and late ones slowly', () => {
  const { coop } = client();
  const state = { players: [], enemies: [], projectiles: [], throwables: [], drones: [] };
  coop.bufferSnapshot(10, state, 10 * TICK_MS);
  assert.equal(coop.clockOffset, 0);
  coop.bufferSnapshot(12, state, 12 * TICK_MS + 60);
  assert.ok(coop.clockOffset > -60 * .05 && coop.clockOffset < 0, 'a late packet barely moves it');
  const late = coop.clockOffset;
  coop.bufferSnapshot(14, state, 14 * TICK_MS - 40);
  assert.ok(coop.clockOffset > late + 5, 'an early one pulls it forward');
  // A new match starts the ticks again: the buffer and the estimate start over.
  coop.bufferSnapshot(0, state, 99_000);
  assert.equal(coop.snapshots.length, 1);
  assert.equal(coop.clockOffset, -99_000);
});

test('letting go of fire stops the packets asking to fire (no firing or reloading on its own)', () => {
  const { sim } = crossing();
  const { coop, sent } = client();
  coop.receive(snapshot(sim, 2));
  const controls = { fire: true, lookX: 0, lookY: 0 };
  for (let frame = 0; frame < 4; frame++) coop.frame(TICK * 1.01, controls, 1000 + frame * 33);
  controls.fire = false;
  for (let frame = 0; frame < 6; frame++) coop.frame(TICK * 1.01, controls, 1200 + frame * 33);
  const inputs = sent.filter(message => message.type === 'input');
  assert.ok(inputs.slice(0, 4).every(message => message.input.fire), 'held fire is sent');
  assert.ok(inputs.slice(-4).every(message => !message.input.fire), 'released fire is not');
});

// A player seat as the room keeps it, for driving receiveInput and consumeInput directly.
function seat() {
  return { sequence: 0, ack: 0, input: {}, queue: [], lastInputAt: 0 };
}

test('commands arriving together each run on their own tick, and the ack names the one that ran', t => {
  const rooms = new CoopRooms();
  t.after(() => rooms.close());
  const room = { phase: 'playing' }, player = seat();
  rooms.receiveInput(room, player, { seq: 1, input: { moveZ: -1, fire: true } }, 1000);
  rooms.receiveInput(room, player, { seq: 2, input: { moveZ: -1, jump: true } }, 1000);
  const first = rooms.consumeInput(player, 1000);
  assert.deepEqual([first.seq, first.fire, first.jump, player.ack], [1, true, false, 1]);
  const second = rooms.consumeInput(player, 1000);
  assert.deepEqual([second.seq, second.fire, second.jump, player.ack], [2, false, true, 2]);
  // Nothing waiting: the suit holds still and the ack stays put until the next command arrives.
  const idle = rooms.consumeInput(player, 1000);
  assert.equal(idle.moveZ, undefined);
  assert.equal(idle.fire, undefined);
  assert.equal(player.ack, 2);
});

test('a backlog folds its oldest commands together, keeping their presses and look', t => {
  const rooms = new CoopRooms();
  t.after(() => rooms.close());
  const room = { phase: 'playing' }, player = seat();
  for (let seq = 1; seq <= 5; seq++) {
    rooms.receiveInput(room, player, { seq, input: { lookX: 10, melee: seq === 1, reload: seq === 2 } }, 1000);
  }
  assert.equal(player.queue.length, 3);
  const folded = rooms.consumeInput(player, 1000);
  assert.equal(folded.melee, true);
  assert.equal(folded.reload, true);
  assert.equal(folded.lookX, 30);
  assert.equal(player.ack, folded.seq);
});

test('the server suit ends where the client predicted it, however its packets bunch up', t => {
  const rooms = new CoopRooms();
  t.after(() => rooms.close());
  const predicted = crossing().sim, served = crossing().sim;
  const packets = Array.from({ length: 8 }, (_, index) => ({ seq: index + 1, input: { moveZ: -1, moveX: index % 2 ? .5 : 0 } }));
  for (const { input } of packets) predicted.step(TICK, { a: input });
  // Packets land two at a time, then none, as jitter delivers them.
  const room = { phase: 'playing' }, player = seat();
  for (let tick = 0; tick < 12; tick++) {
    if (tick % 2 === 0) for (const packet of packets.slice(tick, tick + 2)) rooms.receiveInput(room, player, packet, 1000);
    served.step(TICK, { a: rooms.consumeInput(player, 1000) });
  }
  assert.equal(player.ack, 8);
  const [a, b] = [predicted.suits[0].player, served.suits[0].player];
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 1e-6, `server ${b.x},${b.z} vs client ${a.x},${a.z}`);
});

test('the room clock ticks at its rate on a fixed step, not however late its timer fires', async t => {
  const rooms = new CoopRooms();
  t.after(() => rooms.close());
  let ticks = 0;
  rooms.tick = () => { ticks++; };
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.ok(ticks >= COOP_TICK_RATE - 2 && ticks <= COOP_TICK_RATE + 2, `${ticks} ticks in a second`);
});

test('a client that falls behind skips snapshots, keeps every event, and is let go only if it stays behind', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  let sim;
  const rooms = new CoopRooms({ simulation: players => (sim = new CoopSimulation(players)) });
  t.after(() => rooms.close());
  const seats = ['quick', 'slow'].map(name => {
    const handlers = {}, seat = { got: [], waiting: [], cut: 0, stuck: false };
    const client = { readyState: WebSocket.OPEN, bufferedAmount: 0, on: (type, handler) => { handlers[type] = handler; }, close() {}, terminate() { seat.cut++; },
      send(data, sent) { seat.got.push(JSON.parse(data)); if (seat.stuck) seat.waiting.push(sent); else sent?.(); } };
    rooms.connect(client);
    seat.say = message => handlers.message(Buffer.from(JSON.stringify({ protocol: COOP_PROTOCOL_VERSION, ...message })), false);
    seat.name = name;
    return seat;
  });
  const [quick, slow] = seats;
  quick.say({ type: 'create' });
  slow.say({ type: 'join', code: quick.got[0].code });
  for (const seat of seats) seat.say({ type: 'ready', ready: true });
  const room = [...rooms.rooms.values()][0], states = seat => seat.got.filter(message => message.type === 'state');
  const tick = () => { t.mock.timers.tick(1000 / COOP_TICK_RATE); rooms.advance(room, Date.now()); };
  slow.stuck = true;
  quick.say({ type: 'input', seq: 1, input: { melee: true } });
  for (let i = 0; i < 60; i++) tick();
  assert.ok(states(quick).length > 60);
  assert.ok(states(slow).length <= 10, `${states(slow).length} snapshots queued for a client that takes none`);
  assert.equal(slow.cut, 0, 'two seconds behind is a hiccup');
  slow.stuck = false;
  for (const sent of slow.waiting.splice(0)) sent();
  tick();
  const sequences = seat => states(seat).flatMap(message => message.events.map(event => event.sequence));
  assert.deepEqual(sequences(slow), sequences(quick), 'both saw the same events, in order');
  assert.ok(states(slow).some(message => message.events.some(event => event.type === 'melee' && event.stage === 'swing')));
  slow.stuck = true;
  for (let i = 0; i < 7 * COOP_TICK_RATE; i++) tick();
  assert.ok(slow.cut > 0, 'a line that stays dead is dropped');
  assert.equal(quick.cut, 0);
});

test('what happens while nothing is drawn is kept, dated and set apart from what to play now', () => {
  const { sim } = crossing();
  const { coop } = client();
  const still = { lookX: 0, lookY: 0 }, names = steps => (steps ?? []).flatMap(step => step.events.map(event => event.n));
  coop.receive(snapshot(sim, 0));
  assert.equal(coop.frame(0, still, 1000).missed, null);
  // Twenty seconds behind the pause menu (or in a hidden tab), one event a step.
  const start = sim.clock;
  for (let tick = 1; tick <= 600; tick++) { sim.clock = start + tick * TICK; coop.receive(snapshot(sim, tick, 0, [{ type: tick % 90 ? 'shot' : 'wave', n: tick }])); }
  const back = coop.frame(0, still, 1000 + 600 * TICK_MS);
  assert.ok(back.events.length <= 15, back.events.length + ' events in one frame');
  assert.deepEqual([...names(back.missed), ...back.events.map(event => event.n)], Array.from({ length: 600 }, (_, i) => i + 1), 'all of them, once and in order');
  for (const step of back.missed) assert.ok(Math.abs(step.clock - (start + step.events[0].n * TICK)) < 1e-6, 'each at its own time');
  assert.equal(coop.frame(0, still, 1000 + 601 * TICK_MS).missed, null, 'and handed over once');

  // The server held three seconds of events for a line that was stuck, and sends them with the next state.
  sim.clock = start + 690 * TICK;
  coop.receive(snapshot(sim, 690, 0, Array.from({ length: 180 }, (_, i) => ({ type: 'shot', n: i }))));
  const held = coop.frame(0, still, 1000 + 690 * TICK_MS);
  assert.ok(held.events.length > 0 && held.events.length <= 30, held.events.length + ' events in one frame');
  assert.deepEqual([...names(held.missed), ...held.events.map(event => event.n)], Array.from({ length: 180 }, (_, i) => i));
  assert.ok(Math.abs(held.missed[0].clock - (sim.clock - 3)) < .1, 'the oldest happened three seconds ago');

  // A slow frame is no pause.
  for (let tick = 691; tick <= 700; tick++) coop.receive(snapshot(sim, tick, 0, [{ type: 'shot', n: tick }]));
  const slow = coop.frame(0, still, 1000 + 700 * TICK_MS);
  assert.equal(slow.events.length, 10);
  assert.equal(slow.missed, null);

  // Back after a lost connection: the server keeps nothing for a player who is away, so this is news.
  coop.receive({ type: 'session', code: 'ABCDEFGH', id: 'a', token: 't' });
  coop.receive(snapshot(sim, 1200, 0, [{ type: 'suit', n: 1 }, { type: 'wave', n: 2 }]));
  assert.equal(coop.frame(0, still, 1000 + 1200 * TICK_MS).events.length, 2);
});

test('a correction from the server blends in over a few frames, and a big jump is taken at once', () => {
  const { sim } = crossing();
  const { coop } = client();
  const still = { lookX: 0, lookY: 0 };
  coop.receive(snapshot(sim, 2));
  const shown = coop.frame(0, still, 1000).player.x;
  sim.suits[0].player.x += .5;
  coop.receive(snapshot(sim, 4));
  assert.ok(Math.abs(coop.frame(0, still, 1010).player.x - shown) < 1e-9, 'no snap on arrival');
  const partway = coop.frame(TICK, still, 1043).player.x - shown;
  assert.ok(partway > .1 && partway < .45, 'part of the way after a frame');
  let x;
  for (let frame = 0; frame < 30; frame++) x = coop.frame(TICK, still, 1076 + frame * TICK_MS).player.x;
  assert.ok(Math.abs(x - shown - .5) < .01, 'all of the way after a second');

  sim.suits[0].player.x += 5;
  coop.receive(snapshot(sim, 6, coop.seq));
  assert.ok(Math.abs(coop.frame(0, still, 2200).player.x - (shown + 5.5)) < .05, 'a respawn-sized jump is not blended');
});

test('a machine that lets itself down is drawn coming down only, and smoothly', () => {
  const { sim } = crossing();
  const { coop } = client();
  sim.enemies = [];
  const machine = sim.createEnemy('rogue-bot', 4, -10, sim.nodes[0]);
  const receive = tick => {
    coop.receive(snapshot(sim, tick));
    coop.bufferSnapshot(tick, coop.latest.state, tick * TICK_MS);
    coop.clockOffset = 0;
  };
  for (let tick = 0; tick < 6; tick++) receive(tick);
  sim.arrive(machine);
  const heights = [], arriving = [];
  for (let tick = 6; tick < 30; tick++) {
    receive(tick);
    sim.comeIn(machine, TICK);
    for (const part of [0, .5]) {
      const drawn = coop.frame(0, { lookX: 0, lookY: 0 }, (tick + part) * TICK_MS).enemies.find(enemy => enemy.id === machine.id);
      heights.push(drawn.y);
      arriving.push(drawn.arriving);
    }
  }
  assert.ok(heights[0] - heights.at(-1) > 7, 'it came down');
  for (let i = 1; i < heights.length; i++) {
    assert.ok(heights[i] <= heights[i - 1] + 1e-9, `frame ${i} rises from ${heights[i - 1]} to ${heights[i]}`);
  }
  const moving = arriving.filter(left => left > 0 && left < arriving[0]);
  assert.equal(new Set(moving).size, moving.length, 'its entrance moves on in every frame');
});
