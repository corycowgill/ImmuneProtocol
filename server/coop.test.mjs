import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import WebSocket from 'ws';
import { hitBrainBoss } from '../dist/brain-boss.mjs';
import { CAMPAIGN_AREAS, COOP_CODE_ALPHABET, COOP_CODE_LENGTH, COOP_PROTOCOL_VERSION, DEFAULT_COOP_SETTINGS } from '../dist/coop-protocol.mjs';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { DIFFICULTIES, MISSION_TUNING, SOLO_RELIEF, applyDifficulty } from '../dist/difficulty.mjs';
import {
  DEFAULT_WEAPON_LOADOUT, loadoutWithBuild, loadoutWithWeapon, normalizeWeaponLoadout, weaponStats,
} from '../dist/weapon-mods.mjs';
import { ENDLESS_AREAS, applyEndless } from '../dist/endless.mjs';
import { JUNCTION_GASH_SITES, Simulation } from '../dist/simulation.mjs';
import { allowedOrigins, createCoopServer } from './index.mjs';

globalThis.document ??= { getElementById: () => null };
const { CoopClient, PUBLIC_COOP_ORIGIN, findCoopServer, publicCoopOrigin } = await import('../dist/coop-client.mjs');

async function localServer(t, options) {
  const server = createCoopServer(options);
  t.after(server.close);
  server.http.listen(0, '127.0.0.1');
  await once(server.http, 'listening');
  return 'http://127.0.0.1:' + server.http.address().port;
}

async function connect(t, httpOrigin) {
  const url = new URL('/coop', httpOrigin);
  url.protocol = 'ws:';
  const socket = new WebSocket(url, { origin: httpOrigin });
  t.after(() => socket.terminate());
  const inbox = [];
  let consumer;
  socket.on('message', payload => {
    const message = JSON.parse(payload.toString());
    if (consumer?.matches(message)) consumer.resolve(message);
    else inbox.push(message);
  });
  await once(socket, 'open');
  return {
    socket,
    send: message => socket.send(JSON.stringify({ protocol: COOP_PROTOCOL_VERSION, ...message })),
    take(matches) {
      const index = inbox.findIndex(matches);
      if (index >= 0) return Promise.resolve(inbox.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          consumer = null;
          reject(new Error('Timed out waiting for co-op message. Pending messages: ' + inbox.map(item => item.type).join(', ')));
        }, 3000);
        consumer = { matches, resolve: message => {
          clearTimeout(timeout);
          consumer = null;
          resolve(message);
        } };
      });
    },
  };
}

const tagged = type => message => message.type === type;
const roomPhase = phase => message => message.type === 'room' && message.phase === phase;

test('serves the game, health check and demo ranges on the same host', async t => {
  const origin = await localServer(t);
  const health = await fetch(origin + '/healthz');
  assert.deepEqual(await health.json(), { ok: true, service: 'immune-protocol-coop', protocol: COOP_PROTOCOL_VERSION });
  const game = await fetch(origin);
  assert.match(game.headers.get('content-type'), /^text\/html/);
  assert.match(await game.text(), /Immune Protocol/);
  const cached = await fetch(origin, { headers: { 'if-none-match': game.headers.get('etag') } });
  assert.equal(cached.status, 304);
  const demo = await fetch(origin + '/demo/immune-protocol-demo.mp4', { headers: { Range: 'bytes=0-31' } });
  assert.equal(demo.status, 206);
  assert.match(demo.headers.get('content-range'), /^bytes 0-31\//);
  assert.equal((await demo.arrayBuffer()).byteLength, 32);
  const escaped = await fetch(origin + '/..%2fpackage.json');
  assert.equal(escaped.status, 404);
  const forbidden = new WebSocket(new URL('/coop', origin.replace(/^http/, 'ws')), { origin: 'https://elsewhere.example' });
  t.after(() => forbidden.terminate());
  const [denial] = await once(forbidden, 'error');
  assert.match(denial.message, /403/);
});

test('the game on GitHub Pages plays co-op through this server without leaving its site', async t => {
  const origin = await localServer(t);
  const pages = 'https://corycowgill.github.io';
  const health = await fetch(origin + '/healthz', { headers: { origin: pages } });
  assert.equal(health.headers.get('access-control-allow-origin'), pages);
  const elsewhere = await fetch(origin + '/healthz', { headers: { origin: 'https://elsewhere.example' } });
  assert.equal(elsewhere.headers.get('access-control-allow-origin'), null);
  const socket = new WebSocket(new URL('/coop', origin.replace(/^http/, 'ws')), { origin: pages });
  t.after(() => socket.terminate());
  await once(socket, 'open');
  // More sites can be let in through COOP_ALLOWED_ORIGINS.
  assert.ok(allowedOrigins('https://mirror.example, http://bad url').has('https://mirror.example'));
});

test('a co-op client made before the server is found connects to the server, not to its own page', () => {
  // The lab is prepared while the game loads, before findCoopServer has answered.
  const client = new CoopClient('https://corycowgill.github.io/ImmuneProtocol/');
  assert.equal(client.url.href, 'wss://corycowgill.github.io/coop');
  client.useServer(PUBLIC_COOP_ORIGIN);
  assert.equal(client.url.href, PUBLIC_COOP_ORIGIN.replace('https:', 'wss:') + '/coop');
  assert.equal(new CoopClient('http://127.0.0.1:8017').url.href, 'ws://127.0.0.1:8017/coop');
});

test('any site can host the game files: Render sites, wildcards, and a page that names its server', () => {
  const origins = allowedOrigins('mirror.example, https://*.itch.zone');
  for (const origin of ['https://corycowgill.github.io', 'https://immune-protocol.onrender.com', 'https://mirror.example', 'https://html.itch.zone']) {
    assert.ok(origins.has(origin), origin);
  }
  for (const origin of ['https://elsewhere.example', 'http://immune-protocol.onrender.com', 'https://onrender.com.evil.example', 'null']) {
    assert.ok(!origins.has(origin), origin);
  }
  assert.ok(allowedOrigins('*').has('https://anywhere.example'));
  const page = server => ({ querySelector: () => (server ? { content: server } : null) });
  assert.equal(publicCoopOrigin(page('https://coop.example.com/path')), 'https://coop.example.com');
  assert.equal(publicCoopOrigin(page('javascript:alert(1)')), PUBLIC_COOP_ORIGIN);
  assert.equal(publicCoopOrigin(page(null)), PUBLIC_COOP_ORIGIN);
});

test('a co-op-only server sends browsers to the game on GitHub Pages, invite included', async t => {
  const origin = await localServer(t, { serveGame: false, clientUrl: 'https://corycowgill.github.io/ImmuneProtocol/' });
  const page = await fetch(origin + '/?room=ABCD2345', { redirect: 'manual' });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), 'https://corycowgill.github.io/ImmuneProtocol/?room=ABCD2345');
  const health = await fetch(origin + '/healthz');
  assert.equal(health.status, 200);
  const socket = new WebSocket(new URL('/coop', origin.replace(/^http/, 'ws')), { origin: 'https://corycowgill.github.io' });
  t.after(() => socket.terminate());
  await once(socket, 'open');
});

test('a page off the co-op server finds the public server, waiting while it wakes', async t => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const healthy = { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ ok: true, service: 'immune-protocol-coop', protocol: COOP_PROTOCOL_VERSION }) };
  let publicTries = 0;
  globalThis.fetch = async url => {
    if (String(url).startsWith(PUBLIC_COOP_ORIGIN) && ++publicTries > 1) return healthy;
    throw new TypeError('fetch failed');
  };
  globalThis.document ??= { getElementById: () => null };
  let waited = 0;
  const pages = { origin: 'https://corycowgill.github.io', hostname: 'corycowgill.github.io' };
  assert.equal(await findCoopServer(pages, { onWaiting: () => waited++ }), PUBLIC_COOP_ORIGIN);
  assert.equal(waited, 1, 'the lab says it is waking the server');
  // The co-op server's own page plays there; a local test page never reaches the public server.
  globalThis.fetch = async url => String(url).startsWith('http://127.0.0.1:8017') ? healthy : Promise.reject(new TypeError('no'));
  assert.equal(await findCoopServer({ origin: 'http://127.0.0.1:8017', hostname: '127.0.0.1' }), 'http://127.0.0.1:8017');
  assert.equal(await findCoopServer({ origin: 'http://localhost:9000', hostname: 'localhost' }), null);
  // A server that has moved on is told apart at once; one still on the version before is waited for.
  let version = COOP_PROTOCOL_VERSION + 1, newer = 0;
  waited = 0;
  globalThis.fetch = async url => {
    if (!String(url).startsWith(PUBLIC_COOP_ORIGIN)) throw new TypeError('no');
    const protocol = version;
    if (version < COOP_PROTOCOL_VERSION) version = COOP_PROTOCOL_VERSION;
    return { ...healthy, json: async () => ({ ok: true, service: 'immune-protocol-coop', protocol }) };
  };
  assert.equal(await findCoopServer(pages, { onWaiting: () => waited++, onNewer: () => newer++ }), null);
  assert.deepEqual([waited, newer], [0, 1], 'the lab asks for a reload without waiting');
  version = COOP_PROTOCOL_VERSION - 1;
  assert.equal(await findCoopServer(pages, { onWaiting: () => waited++, onNewer: () => newer++ }), PUBLIC_COOP_ORIGIN);
  assert.deepEqual([waited, newer], [1, 1]);
});

test('each of two players takes a boost for their own suit, over real sockets', async t => {
  let simulation;
  const origin = await localServer(t, { simulation: players => { simulation = new CoopSimulation(players); return simulation; } });
  const host = await connect(t, origin), guest = await connect(t, origin);
  host.send({ type: 'create', name: 'Alpha' });
  const hostSession = await host.take(tagged('session'));
  guest.send({ type: 'join', code: hostSession.code, name: 'Bravo' });
  const guestSession = await guest.take(tagged('session'));
  host.send({ type: 'ready', ready: true }); guest.send({ type: 'ready', ready: true });
  await Promise.all([host.take(roomPhase('playing')), guest.take(roomPhase('playing'))]);
  // A choice sent while nothing is offered is ignored.
  guest.send({ type: 'boost', id: 'cytotoxic' });
  simulation.clearWave();
  const offered = message => tagged('state')(message) && message.state.boostOffer?.length === 3;
  const [hostCards, guestCards] = (await Promise.all([host.take(offered), guest.take(offered)])).map(message => message.state.boostOffer);
  assert.deepEqual(simulation.suits.map(suit => suit.boosts), [[], []]);
  // The cards take a choice a moment after they open, so a key already on its way down picks nothing.
  await delay(500);
  const hostPick = hostCards[0], guestPick = guestCards.find(id => id !== hostPick);
  host.send({ type: 'boost', id: hostPick });
  // Another player cannot be named, and a card that was not dealt does nothing.
  guest.send({ type: 'boost', id: 'nonsense', playerId: hostSession.id });
  guest.send({ type: 'boost', id: guestPick });
  const holds = message => tagged('state')(message) && message.state.boosts.length === 1;
  const [mine, theirs] = await Promise.all([host.take(holds), guest.take(holds)]);
  assert.deepEqual([mine.state.boosts, theirs.state.boosts], [[hostPick], [guestPick]]);
  assert.deepEqual([mine.state.boostTaken, theirs.state.boostTaken], [hostPick, guestPick]);
  assert.deepEqual(simulation.suits.map(suit => [suit.player.id, suit.boosts]), [[hostSession.id, [hostPick]], [guestSession.id, [guestPick]]]);
  // Both have chosen: the rest of the break is short.
  assert.ok(mine.state.boostRemaining < 5 && theirs.state.boostRemaining < 5);
});

test('shares authoritative combat, reload-safe reconnect, and an unattended wave countdown', async t => {
  let simulation;
  const origin = await localServer(t, {
    simulation: players => { simulation = new CoopSimulation(players); return simulation; },
  });
  const host = await connect(t, origin);
  const guest = await connect(t, origin);
  const extra = await connect(t, origin);
  host.send({ type: 'create', name: '  Alpha  ', loadout: { optic: 'marksman-optic' } });
  const hostSession = await host.take(tagged('session'));
  assert.equal(hostSession.code.length, COOP_CODE_LENGTH);
  assert.ok([...hostSession.code].every(char => COOP_CODE_ALPHABET.includes(char)));
  guest.send({ type: 'join', code: hostSession.code.toLowerCase(), name: 'Bravo' });
  const guestSession = await guest.take(tagged('session'));
  assert.notEqual(guestSession.id, hostSession.id);
  assert.notEqual(guestSession.token, hostSession.token);
  const lobby = await host.take(message => roomPhase('lobby')(message) && message.players.length === 2);
  assert.equal(lobby.ownerId, hostSession.id);
  assert.deepEqual(lobby.players.map(player => [player.name, player.ready, player.connected]), [
    ['Alpha', false, true], ['Bravo', false, true],
  ]);
  assert.doesNotMatch(JSON.stringify(lobby), new RegExp(hostSession.token));
  extra.send({ type: 'resume', code: guestSession.code, token: 'invalid' });
  assert.equal((await extra.take(tagged('error'))).code, 'SESSION_EXPIRED');

  host.send({ type: 'ready', ready: true });
  await host.take(message => roomPhase('lobby')(message) && message.players[0].ready);
  assert.equal(simulation, undefined);
  guest.send({ type: 'ready', ready: true });
  await Promise.all([host.take(roomPhase('playing')), guest.take(roomPhase('playing'))]);
  const [firstHost, firstGuest] = await Promise.all([host.take(tagged('state')), guest.take(tagged('state'))]);
  assert.equal(firstHost.tick, 0);
  assert.equal(firstHost.state.localPlayerId, hostSession.id);
  assert.equal(firstGuest.state.localPlayerId, guestSession.id);
  assert.notEqual(firstHost.state.player.x, firstGuest.state.player.x);
  assert.equal(firstHost.state.weaponLoadout.optic, 'marksman-optic');
  assert.deepEqual(firstHost.state.nodes, firstGuest.state.nodes);
  assert.equal(firstHost.state.events, undefined);
  assert.deepEqual(firstHost.events, firstGuest.events);
  assert.ok(firstHost.events.some(event => event.type === 'wave' && event.stage === 'start'));

  host.send({ type: 'input', seq: 1, input: { moveX: 1, fire: true } });
  host.send({ type: 'input', seq: 2, input: { moveX: 1, fire: false } });
  const shot = message => tagged('state')(message) && message.events.some(event => event.type === 'shot' && event.playerId === hostSession.id);
  const [fired, sawShot] = await Promise.all([host.take(shot), guest.take(shot)]);
  assert.equal(fired.state.player.ammo, firstHost.state.player.ammo - 1);
  assert.equal(sawShot.state.player.ammo, firstGuest.state.player.ammo);
  assert.equal(fired.events.find(event => event.type === 'shot').sequence, sawShot.events.find(event => event.type === 'shot').sequence);
  assert.ok(fired.state.player.x > firstHost.state.player.x);
  host.send({ type: 'input', seq: 3, input: { fire: true } });
  await host.take(message => tagged('state')(message) && message.ack === 3);

  guest.socket.terminate();
  const dropped = await host.take(message => roomPhase('playing')(message) && !message.players[1].connected);
  assert.ok(dropped.reconnectDeadline > Date.now());
  // The host plays on: the clock runs and their shots still land while the guest's seat is held.
  const droppedClock = simulation.clock;
  const notice = await host.take(message => tagged('state')(message) && message.events.some(event => event.type === 'suit' && event.stage === 'disconnected'));
  assert.equal(notice.events.find(event => event.stage === 'disconnected').playerId, guestSession.id);
  assert.equal(notice.state.players.find(player => player.id === guestSession.id).linked, false);
  host.send({ type: 'input', seq: 4, input: { fire: true } });
  host.send({ type: 'input', seq: 5, input: { fire: false } });
  await host.take(message => tagged('state')(message) && message.ack === 5);
  await delay(100);
  assert.ok(simulation.clock > droppedClock);
  const ammoWhileAway = simulation.snapshotFor(hostSession.id).player.ammo;
  const connectedAgain = await connect(t, origin);
  connectedAgain.send({ type: 'resume', code: guestSession.code, token: guestSession.token });
  const resumed = await connectedAgain.take(tagged('session'));
  assert.equal(resumed.id, guestSession.id);
  await connectedAgain.take(roomPhase('playing'));
  assert.deepEqual(await host.take(message => roomPhase('playing')(message) && message.reconnectDeadline === undefined && message.players.every(player => player.connected)), {
    type: 'room', code: hostSession.code, phase: 'playing', ownerId: hostSession.id,
    players: lobby.players, missionIndex: 0, results: [], settings: DEFAULT_COOP_SETTINGS,
  });
  const resumeView = await connectedAgain.take(tagged('state'));
  assert.equal(resumeView.state.player.ammo, sawShot.state.player.ammo);
  assert.equal(resumeView.state.player.linked, true);
  assert.equal(resumeView.ack, 0);
  assert.deepEqual(resumeView.events, []);
  await host.take(message => tagged('state')(message) && message.events.some(event => event.stage === 'rejoined' && event.playerId === guestSession.id));
  await delay(180);
  assert.equal(simulation.snapshotFor(hostSession.id).player.ammo, ammoWhileAway);

  simulation.spawnIndex = simulation.missions[0].species.length;
  simulation.enemies = [];
  simulation.projectiles = [];
  // Skip the post-wave banner. The countdown to the next wave then runs on its own: the room
  // stays in play with no ready-up and no armory stop.
  simulation.outro = { remaining: 0, duration: 0 };
  const countdown = await host.take(message => tagged('state')(message) && message.state.phase === 'intermission');
  assert.equal(countdown.state.wave, 1);
  simulation.intermission = .1;
  const nextWave = await host.take(message => tagged('state')(message) && message.state.wave === 2);
  assert.equal(nextWave.state.phase, 'combat');
  assert.ok(nextWave.state.clock > countdown.state.clock);

  // A teammate leaving takes only their suit out; the host finishes the mission alone.
  connectedAgain.send({ type: 'leave' });
  const alone = await host.take(message => roomPhase('playing')(message) && message.players.length === 1);
  assert.equal(alone.players[0].id, hostSession.id);
  const left = await host.take(message => tagged('state')(message) && message.events.some(event => event.stage === 'left'));
  assert.deepEqual(left.state.players.map(player => player.id), [hostSession.id]);
  simulation.endMission('won');
  await host.take(message => roomPhase('finished')(message) && message.results.length === 1);
  // A squad of one carries the campaign on to the next mission.
  host.send({ type: 'ready', ready: true });
  const next = await host.take(roomPhase('playing'));
  assert.equal(next.missionIndex, 1);
  assert.equal((await host.take(message => tagged('state')(message) && message.tick === 0)).state.players.length, 1);
  host.send({ type: 'leave' });
  host.send({ type: 'create' });
  assert.notEqual((await host.take(tagged('session'))).code, hostSession.code);
});

test('frees a detached seat that runs out of reconnect time and plays on without it', async t => {
  const origin = await localServer(t, { graceMs: 100 });
  const first = await connect(t, origin);
  const second = await connect(t, origin);
  first.send({ type: 'create' });
  const firstSession = await first.take(tagged('session'));
  second.send({ type: 'join', code: firstSession.code });
  const formerGuest = await second.take(tagged('session'));
  first.send({ type: 'ready', ready: true });
  second.send({ type: 'ready', ready: true });
  await first.take(roomPhase('playing'));
  second.socket.terminate();
  const solo = await first.take(message => roomPhase('playing')(message) && message.players.length === 1);
  assert.equal(solo.reconnectDeadline, undefined);
  const returning = await connect(t, origin);
  returning.send({ type: 'resume', code: formerGuest.code, token: formerGuest.token });
  assert.equal((await returning.take(tagged('error'))).code, 'SESSION_EXPIRED');
});

test('both seats advance through the full campaign, retry a mission, and restart together', async t => {
  let sim;
  const origin = await localServer(t, {
    simulation(players, area) {
      sim = new CoopSimulation(players, area);
      return sim;
    },
  });
  const host = await connect(t, origin);
  let guest = await connect(t, origin);
  host.send({ type: 'create', loadout: { optic: 'marksman-optic' } });
  const { code, id: hostId } = await host.take(tagged('session'));
  guest.send({ type: 'join', code });
  const { id: guestId, token } = await guest.take(tagged('session'));
  const ready = { type: 'ready', ready: true };
  const checkpoint = message => roomPhase('finished')(message) && message.players.every(player => !player.ready);

  async function deploy(area, index) {
    host.send(ready);
    await host.take(message => message.type === 'room' && message.players[0].ready && !message.players[1].ready);
    guest.send(ready);
    for (const side of [host, guest]) {
      const room = await side.take(roomPhase('playing'));
      assert.equal(room.code, code);
      assert.equal(room.missionIndex, index);
      assert.deepEqual(room.players.map(player => player.id), [hostId, guestId]);
      const { state } = await side.take(message => tagged('state')(message) && message.tick === 0);
      assert.equal(state.area, area);
      assert.equal(state.players[0].weaponLoadout.optic, 'marksman-optic');
    }
  }

  for (const [index, area] of CAMPAIGN_AREAS.entries()) {
    await deploy(area, index);
    if (area === 'heart') {
      sim.endMission('lost', 'tissue');
      for (const side of [host, guest]) {
        const room = await side.take(message => checkpoint(message) && message.missionIndex === index);
        assert.equal(room.nextArea, undefined);
        assert.equal(room.results.length, index);
      }
      await deploy(area, index);
    }
    sim.endMission('won');
    for (const side of [host, guest]) {
      const room = await side.take(message => checkpoint(message) && message.missionIndex === index);
      assert.equal(room.nextArea, CAMPAIGN_AREAS[index + 1] ?? null);
      assert.deepEqual(room.results.map(result => result.area), CAMPAIGN_AREAS.slice(0, index + 1));
    }
    if (area === 'stomach') {
      guest.socket.terminate();
      await host.take(message => roomPhase('finished')(message) && !message.players[1].connected);
      guest = await connect(t, origin);
      guest.send({ type: 'resume', code, token });
      assert.equal((await guest.take(tagged('session'))).id, guestId);
      const resumed = await guest.take(checkpoint);
      assert.equal(resumed.nextArea, 'intestines');
      assert.equal(resumed.results.length, 5);
      await guest.take(tagged('state'));
    }
  }
  await deploy('artery', 0);
});

test('both co-op suits can complete organ-specific objectives', () => {
  const profiles = [{ id: 'alpha' }, { id: 'bravo' }];
  const deploy = area => {
    const sim = new CoopSimulation(profiles, area);
    sim.start();
    return sim;
  };
  function repair(sim, index, point, seconds = 3) {
    const player = sim.players[index];
    Object.assign(player, { x: point.x, z: point.z });
    for (let tick = 0; tick < seconds * 30; tick++) {
      sim.step(1 / 30, { [player.id]: { repair: true } });
    }
  }

  const junction = deploy('junction');
  junction.wave = junction.waves;
  junction.clearWave();
  const node = junction.nodes[0];
  junction.gash = { ...JUNCTION_GASH_SITES.left, id: 'test-gash', node, nodeId: node.id,
    drainPerSecond: 1, sealRemaining: 10 };
  repair(junction, 1, junction.gash);
  assert.equal(junction.gash, null);
  for (let tick = 0; tick < 300 && junction.phase !== 'won'; tick++) junction.step(1 / 30);
  assert.equal(junction.phase, 'won');

  const heart = deploy('heart');
  for (let tick = 0; tick < 420 && !heart.valve.valves[0].exposed; tick++) heart.step(1 / 30);
  assert.ok(heart.valve.valves[0].exposed);
  for (const colony of heart.enemies.filter(enemy => enemy.type === 'colony')) {
    heart.hitEnemy(colony, colony.health, true, colony, 'player');
  }
  assert.ok(heart.valve.colonyDefeated);
  heart.patrolIndex = Infinity;
  heart.enemies.length = 0;
  // Each wound is sealed while its own valve is closed; one suit takes two, the other two.
  for (let tick = 0; tick < 30 * 40 && heart.phase !== 'won'; tick++) {
    const input = {};
    for (const [index, player] of heart.players.entries()) {
      const node = heart.nodes.filter((_, n) => n % 2 === index).find(item => item.health < 100) ?? heart.nodes[index];
      Object.assign(player, { x: node.x, z: node.z + 2 });
      input[player.id] = { repair: true };
    }
    heart.step(1 / 30, input);
  }
  assert.equal(heart.phase, 'won');

  const lungs = deploy('lungs');
  lungs.wave = lungs.waves;
  lungs.spawnIndex = lungs.missions.at(-1).species.length;
  lungs.clearWave();
  repair(lungs, 0, lungs.nodes[0]);
  repair(lungs, 1, lungs.nodes[1]);
  assert.deepEqual(lungs.airway.ports.map(port => port.open), [true, true]);
  for (let tick = 0; tick < 900 && lungs.phase !== 'won'; tick++) {
    lungs.enemies.length = 0;
    lungs.step(1 / 30);
  }
  assert.equal(lungs.phase, 'won');

  const stomach = deploy('stomach');
  stomach.spawnIndex = stomach.missions[0].species.length;
  stomach.clearWave();
  // Nobody picks a boost: the basin's next stage starts when the cards close.
  for (let tick = 0; tick < 300 && stomach.boostOpened != null; tick++) stomach.step(1 / 30);
  assert.equal(stomach.gastric.stage, 'intake');
  repair(stomach, 0, stomach.gastric.intake);
  assert.equal(stomach.gastric.stage, 'drain');
  repair(stomach, 1, stomach.gastric.drain, 6);
  assert.equal(stomach.gastric.stage, 'drained');
  assert.equal(stomach.wave, 2);

  const acid = deploy('stomach');
  acid.organ = acid.createOrganPhase('active');
  for (const player of acid.players) Object.assign(player, { x: acid.organ.x, z: acid.organ.z });
  acid.step(1 / 30);
  assert.deepEqual(acid.events.filter(event => event.type === 'damage').map(event => event.playerId), ['alpha', 'bravo']);

  const brain = deploy('brain');
  brain.wave = brain.waves - 1;
  brain.beginWave();
  for (let phase = 1; phase <= 3; phase++) {
    for (let tick = 0; tick < 300 && (brain.boss.state !== 'exposed' || brain.boss.openness <= .36); tick++) {
      brain.enemies.length = 0;
      brain.step(1 / 30);
    }
    assert.equal(brain.boss.state, 'exposed');
    assert.equal(brain.boss.phase, phase);
    while (brain.boss.phase === phase && brain.boss.state === 'exposed') {
      hitBrainBoss(brain, { vulnerable: true }, brain.boss.weakPoint);
    }
  }
  // The finale's second act: the Mega Nano Bot descends, and the mission is won when it falls.
  brain.enemies.length = 0;
  let nanobot = null;
  for (let tick = 0; tick < 300 && !nanobot; tick++) {
    brain.step(1 / 30);
    nanobot = brain.enemies.find(enemy => enemy.boss === 'nanobot');
  }
  assert.ok(nanobot, 'the Mega Nano Bot arrives after the Mega Virus');
  assert.equal(brain.phase, 'combat');
  nanobot.damageScale = 1;
  brain.hitEnemy(nanobot, 1e9, false, nanobot, 'carbine', brain.suits[0]);
  brain.enemies.length = 0;
  for (let tick = 0; tick < 200 && brain.phase !== 'won'; tick++) brain.step(1 / 30);
  assert.equal(brain.phase, 'won');
});

test('solo and co-op can repeatedly reload full magazines after the old reserve would be spent', () => {
  const solo = new Simulation('artery');
  const coop = new CoopSimulation([
    { id: 'alpha', weaponLoadout: { magazine: 'extended-magazine' } },
    { id: 'bravo' },
  ]);
  for (const sim of [solo, coop]) {
    sim.start();
    for (const suit of sim.activeSuits()) {
      const { player, magazineSize, weapon } = suit;
      for (let magazine = 0; magazine < 10; magazine++) {
        for (let round = 0; round < magazineSize; round++) {
          sim.updateRifle(weapon.interval, { fire: true }, false, suit);
        }
        assert.equal(player.ammo, 0);
        sim.updateRifle(0, magazine % 2 === 0 ? { reload: true } : { fire: true }, false, suit);
        assert.equal(suit.reloading, weapon.reloadSeconds);
        sim.updateRifle(weapon.reloadSeconds / 2, { fire: true }, false, suit);
        assert.equal(player.ammo, 0);
        sim.updateRifle(weapon.reloadSeconds / 2, {}, false, suit);
        assert.equal(player.ammo, magazineSize);
      }
    }
  }
});

test('three-node arenas, the macrophage sweep and the post-wave countdown', () => {
  const lymph = new Simulation('lymph');
  lymph.start();
  assert.equal(lymph.nodes.length, 3);
  lymph.nodes[2].health = 40;
  assert.equal(Math.round(lymph.tissue), 80);
  lymph.organCycle = 0;
  lymph.organ = lymph.createOrganPhase('active');
  lymph.organ.remaining = 30;
  for (let index = 0; index < 3; index++) {
    lymph.enemies.push(lymph.createEnemy('virus', lymph.organ.x + index, lymph.organ.z, lymph.nodes[0]));
  }
  for (let tick = 0; tick < 60; tick++) lymph.step(1 / 30);
  assert.equal(lymph.kills, 3);

  const artery = new Simulation('artery');
  artery.start();
  artery.spawnIndex = artery.missions[0].species.length;
  artery.enemies.length = 0;
  artery.step(1 / 30);
  assert.equal(artery.phase, 'combat');
  assert.ok(artery.outro);
  for (let tick = 0; tick < 3.5 * 30; tick++) artery.step(1 / 30);
  assert.equal(artery.phase, 'combat');
  for (let tick = 0; tick < 30; tick++) artery.step(1 / 30);
  assert.equal(artery.phase, 'intermission');
  assert.equal(artery.outro, null);
});

test('difficulty reshapes solo missions and leaves scripted encounters intact', () => {
  const deploy = (area, level) => {
    const sim = applyDifficulty(new Simulation(area), level);
    sim.start();
    return sim;
  };
  const pathogens = sim => sim.missions.reduce((sum, wave) => sum + (wave.arrivals ?? wave.species).length, 0);
  for (const area of CAMPAIGN_AREAS) {
    const [easy, medium, hard] = ['easy', 'medium', 'hard'].map(level => deploy(area, level));
    // Medium is the authored campaign, apart from the missions with their own Medium relief.
    if (MISSION_TUNING.medium[area]) assert.equal(medium.missions.length, new Simulation(area).missions.length, area);
    else assert.deepEqual(medium.missions, new Simulation(area).missions, area);
    assert.equal(easy.missions.length, medium.missions.length, area);
    assert.equal(hard.missions.length, medium.missions.length, area);
    // The heart's only wave is its rooted colonies.
    if (area === 'heart') assert.equal(pathogens(easy), pathogens(medium));
    else assert.ok(pathogens(easy) < pathogens(medium), area);
    assert.ok(pathogens(hard) >= pathogens(medium), area);
    assert.equal(easy.turretCharges, 2);
    assert.equal(medium.turretCharges, 1);
    assert.equal(hard.turretCharges, 1);
    assert.ok(easy.repairAmount > medium.repairAmount && hard.repairAmount < medium.repairAmount, area);
    const virus = [easy, medium, hard].map(sim => sim.createEnemy('virus', 0, 0, sim.nodes[0]).maxHealth);
    assert.ok(virus[0] < virus[1] && virus[1] < virus[2], area);
  }

  // Lanes stay attached to their pathogens, and Hard keeps the Gastric Chamber's wave sizes.
  const lungs = deploy('lungs', 'easy');
  for (const wave of lungs.missions) assert.equal(wave.lanes.length, wave.species.length);
  assert.deepEqual(deploy('stomach', 'hard').missions.map(wave => wave.species), new Simulation('stomach').missions.map(wave => wave.species));

  // Capillary Junction surges keep the arrival that carries their forecast, including Overtime.
  const junction = deploy('junction', 'easy');
  for (const wave of junction.missions) {
    for (const surge of wave.surges) assert.equal(wave.arrivals.filter(arrival => arrival.surge === surge).length, 1);
  }
  junction.wave = junction.missions.length;
  junction.extractionPending = true;
  junction.chooseExtraction('stay');
  const overtime = junction.missions.at(-1);
  assert.equal(overtime.name, 'Overtime');
  assert.ok(overtime.arrivals.length < 45);
  assert.equal(junction.spawnIndex, 0);

  // The heart colony and Mega Virus waves are untouched; the boss scales through its hit size.
  assert.deepEqual(deploy('heart', 'easy').missions[0].species, Array(12).fill('colony'));
  const brain = deploy('brain', 'hard');
  assert.ok(brain.missions.at(-1).boss);
  brain.wave = brain.missions.length - 1;
  brain.beginWave();
  brain.boss.state = 'exposed'; brain.boss.openness = 1;
  const health = brain.boss.health;
  hitBrainBoss(brain, { vulnerable: true }, brain.boss.weakPoint);
  assert.equal(health - brain.boss.health, Math.round(28 / (MISSION_TUNING.hard.brain?.enemyHealth ?? DIFFICULTIES.hard.enemyHealth)));

  // Hard raises tissue damage only where two nodes are defended; suits always take more.
  const tissueLoss = (area, level) => {
    const sim = deploy(area, level);
    const node = sim.nodes[0];
    sim.damageNode(node, 10);
    return 100 - node.health;
  };
  assert.equal(tissueLoss('junction', 'hard'), 10 * DIFFICULTIES.hard.tissueDamage);
  assert.equal(tissueLoss('artery', 'hard'), 10);
  assert.equal(tissueLoss('artery', 'easy'), 10 * DIFFICULTIES.easy.tissueDamage);
  // Capillary Junction has no per-mission suit exception on Hard.
  const suit = deploy('junction', 'hard');
  const attacker = suit.createEnemy('virus', 0, 0, suit.nodes[0]);
  suit.damageTarget(attacker, 'player', 10);
  // Each strike is scaled down for the five-fold waves before difficulty applies.
  assert.ok(Math.abs(100 - suit.player.health - 10 * .22 * DIFFICULTIES.hard.suitDamage) < 1e-9);
});

test('Easy is easier than Medium for a lone suit in every arena, in every way', () => {
  for (const area of CAMPAIGN_AREAS) {
    const [easy, medium] = ['easy', 'medium'].map(level => ({ ...DIFFICULTIES[level], ...MISSION_TUNING[level]?.[area], ...SOLO_RELIEF[level]?.[area] }));
    for (const part of ['tissueDamage', 'suitDamage', 'enemyHealth']) assert.ok(easy[part] < medium[part], area + ' ' + part);
    assert.ok(easy.cadence > medium.cadence && easy.repair > medium.repair && easy.turrets > medium.turrets, area);
  }
});

test('the Hard card promises no more than Hard does', () => {
  const { summary, changes } = DIFFICULTIES.hard;
  assert.equal(changes[0], 'More pathogens in most missions (half as many again in the first), and faster waves in some');
  assert.doesNotMatch(summary, /faster/);
  const arrivals = sim => sim.missions.reduce((sum, wave) => sum + (wave.arrivals ?? wave.species ?? []).length, 0);
  const pace = sim => sim.missions[0].cadence;
  const against = CAMPAIGN_AREAS.map(area => {
    const [medium, hard] = ['medium', 'hard'].map(level => applyDifficulty(new Simulation(area), level));
    return { area, more: arrivals(hard) / arrivals(medium), pace: pace(hard) / pace(medium) };
  });
  const more = against.filter(mission => mission.more > 1.01), faster = against.filter(mission => mission.pace < .99);
  assert.ok(more.length > against.length / 2, 'most: ' + more.length);
  assert.ok(faster.length >= 2 && faster.length < against.length / 2, 'some: ' + faster.length);
  assert.ok(Math.abs(against.find(mission => mission.area === 'artery').more - 1.5) < .05);
  assert.match(changes[2], /up to 20% more damage/);
  for (const area of CAMPAIGN_AREAS) {
    const cap = new Simulation(area).nodes.length > 2 ? 1 : Infinity;
    const [medium, hard] = ['medium', 'hard'].map(level => ({ ...DIFFICULTIES[level], ...MISSION_TUNING[level][area], ...SOLO_RELIEF[level][area] }));
    assert.ok(Math.min(cap, hard.tissueDamage) / Math.min(cap, medium.tissueDamage) < 1.201 && hard.suitDamage / medium.suitDamage < 1.201, area);
  }
});

test('a lone suit is spared a little in the hardest missions; Endless and squads keep their numbers', () => {
  // What ten points against a node and against a suit come to, and how fast the first wave arrives.
  const toll = (sim, level) => {
    applyDifficulty(sim, level);
    sim.start();
    const [node] = sim.nodes, player = sim.suits?.[0].player ?? sim.player;
    sim.damageNode(node, 10);
    sim.damageTarget(sim.createEnemy('virus', 0, 0, node), 'player', 10, undefined, player.id);
    return { tissue: 100 - node.health, suit: 100 - player.health, cadence: sim.missions[0].cadence };
  };
  const squad = area => new CoopSimulation([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], area);
  const near = (value, wanted, what) => assert.ok(Math.abs(value - wanted) < 1e-9, `${what}: ${value} for ${wanted}`);
  for (const [level, missions] of Object.entries(SOLO_RELIEF)) for (const [area, relief] of Object.entries(missions)) {
    const before = { ...DIFFICULTIES[level], ...MISSION_TUNING[level]?.[area] }, now = { ...before, ...relief }, name = level + ' ' + area;
    assert.ok(now.tissueDamage <= before.tissueDamage && now.suitDamage <= before.suitDamage && now.cadence >= before.cadence, name + ' only ever eases');
    assert.deepEqual([now.enemyHealth, now.extra, now.drop], [before.enemyHealth, before.extra, before.drop], name);
    // As much again as on Medium at the least, so Hard stays the harder of the two.
    if (level === 'hard') {
      const medium = { ...DIFFICULTIES.medium, ...MISSION_TUNING.medium[area], ...SOLO_RELIEF.medium[area] };
      assert.ok(now.enemyHealth > medium.enemyHealth && now.repair < medium.repair, name);
    }
    const authored = new Simulation(area).missions[0].cadence, cap = new Simulation(area).nodes.length > 2 ? 1 : Infinity;
    const wanted = toll(new Simulation(area), level);
    near(wanted.tissue, 10 * Math.min(cap, now.tissueDamage), name + ' tissue');
    near(wanted.suit, 10 * .22 * now.suitDamage, name + ' suit');
    near(wanted.cadence, authored * now.cadence, name + ' cadence');
    const kept = { tissue: 10 * Math.min(cap, before.tissueDamage), suit: 10 * .22 * before.suitDamage, cadence: authored * before.cadence };
    const others = { squad: toll(squad(area), level), ...(ENDLESS_AREAS.includes(area) ? { endless: toll(applyEndless(new Simulation(area)), level) } : {}) };
    for (const [who, got] of Object.entries(others)) for (const [part, value] of Object.entries(kept)) near(got[part], value, `${name}, ${who}, ${part}`);
  }
});

test('two carried weapons: loadouts, swapping, spread, pellets, rockets and charms', () => {
  // Saves from before weapons existed become the carbine build, with the pistol as secondary.
  const legacy = normalizeWeaponLoadout({ optic: 'marksman-optic', finish: 'crimson' });
  assert.equal(legacy.weapon, 'carbine');
  assert.equal(legacy.optic, 'marksman-optic');
  assert.deepEqual([legacy.arsenal.primary, legacy.arsenal.secondary], ['carbine', 'pistol']);
  const swapped = loadoutWithWeapon(legacy, 'secondary', 'carbine');
  assert.deepEqual([swapped.arsenal.primary, swapped.arsenal.secondary], ['pistol', 'carbine']);
  assert.equal(swapped.arsenal.builds.carbine.optic, 'marksman-optic');

  const arm = (primary, secondary = 'pistol', build = {}) => {
    const loadout = loadoutWithBuild(loadoutWithWeapon(loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', primary), 'secondary', secondary), primary, build);
    const sim = new Simulation('artery', { weaponLoadout: loadout });
    sim.start();
    sim.tutorial = null;
    sim.enemies.length = 0;
    return sim;
  };
  const target = (sim, type, distance) => {
    const enemy = sim.createEnemy(type, sim.player.x, sim.player.z - distance, sim.nodes[0]);
    sim.enemies.push(enemy);
    sim.player.yaw = 0;
    sim.player.pitch = Math.atan2(enemy.y - sim.player.y, distance);
    return enemy;
  };

  // Each weapon keeps its own magazine across swaps and can't fire mid-swap.
  const sniper = arm('sniper');
  assert.equal(sniper.magazineSize, 5);
  sniper.updateRifle(1 / 30, { fire: true, aim: true }, false);
  assert.equal(sniper.player.ammo, 4);
  sniper.updateRifle(1 / 30, { swap: true }, false);
  assert.equal(sniper.weaponLoadout.weapon, 'pistol');
  assert.equal(sniper.player.ammo, 16);
  assert.ok(sniper.switching > 0);
  sniper.updateRifle(1 / 30, { fire: true }, false);
  assert.equal(sniper.player.ammo, 16);
  for (let tick = 0; tick < 30; tick++) sniper.updateRifle(1 / 30, {}, false);
  sniper.updateRifle(1 / 30, { swap: true }, false);
  assert.equal(sniper.weaponLoadout.weapon, 'sniper');
  assert.equal(sniper.player.ammo, 4);

  // Aiming tightens spread; the scope is far more accurate than the hip.
  const stats = weaponStats(loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', 'sniper'));
  assert.ok(stats.aimSpread < stats.hipSpread / 50);

  // Shotgun pellets lose damage with range.
  const damage = distance => {
    const sim = arm('shotgun', 'pistol', { charm: 'eye' });
    const enemy = target(sim, 'guard', distance);
    enemy.heading = Math.PI;
    enemy.health = enemy.maxHealth = 10000;
    sim.updateRifle(1 / 30, { fire: true, aim: true }, false);
    return 10000 - enemy.health;
  };
  assert.ok(damage(5) > damage(30) * 2.5);

  // Rockets burst on arrival and splash nearby pathogens.
  const rocket = arm('launcher');
  const struck = target(rocket, 'bacillus', 12);
  const neighbour = rocket.createEnemy('virus', rocket.player.x + 2.5, rocket.player.z - 12, rocket.nodes[0]);
  rocket.enemies.push(neighbour);
  rocket.updateRifle(1 / 30, { fire: true }, false);
  assert.ok(rocket.enemies.includes(struck));
  for (let tick = 0; tick < 20; tick++) {
    rocket.clock += 1 / 30;
    rocket.updateRifle(1 / 30, {}, false);
  }
  assert.ok(!rocket.enemies.includes(struck) && !rocket.enemies.includes(neighbour));
  assert.equal(rocket.player.ammo, 1);

  // Charms buff the weapon they hang on.
  const plain = weaponStats(DEFAULT_WEAPON_LOADOUT);
  const lucky = weaponStats(loadoutWithBuild(DEFAULT_WEAPON_LOADOUT, 'carbine', { charm: 'clover' }));
  const swift = weaponStats(loadoutWithBuild(DEFAULT_WEAPON_LOADOUT, 'carbine', { charm: 'feather' }));
  assert.ok(lucky.aimCritical > plain.aimCritical);
  assert.ok(swift.moveSpeed > plain.moveSpeed);

  // Co-op suits swap through the same input flag.
  const coop = new CoopSimulation([{ id: 'alpha', weaponLoadout: loadoutWithWeapon(DEFAULT_WEAPON_LOADOUT, 'primary', 'shotgun') }, { id: 'bravo' }]);
  coop.start();
  coop.step(1 / 30, { alpha: { swap: true } });
  assert.equal(coop.snapshotFor('alpha').weaponLoadout.weapon, 'pistol');
  assert.equal(coop.snapshotFor('bravo').weaponLoadout.weapon, 'carbine');
  assert.equal(coop.snapshotFor('alpha').weaponLoadout.arsenal.builds, undefined);
});

test('waves field five times their roster, the first mission three, and score is kept per player', () => {
  const artery = new Simulation('artery');
  assert.deepEqual(artery.missions.map(wave => wave.species.length), [27, 39, 48, 57, 66]);
  assert.equal(artery.missions[0].species.slice(0, 9).join(), artery.missions[0].species.slice(9, 18).join());
  const lungs = new Simulation('lungs');
  assert.equal(lungs.missions[0].species.length, 55);
  for (const wave of lungs.missions) assert.equal(wave.lanes.length, wave.species.length);
  assert.equal(new Simulation('junction').missions[0].arrivals.length, 30);
  assert.deepEqual(new Simulation('heart').missions[0].species, Array(12).fill('colony'));

  const sim = new CoopSimulation([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Bravo' }]);
  sim.start();
  const [alpha, bravo] = sim.suits;
  const spawn = () => { const enemy = sim.createEnemy('virus', 0, 0, sim.nodes[0]); sim.enemies.push(enemy); return enemy; };
  const at = { x: 0, y: 1, z: 0 };
  sim.hitEnemy(spawn(), 1e4, true, at, 'player', alpha);
  sim.hitEnemy(spawn(), 1e4, false, at, 'player', bravo);
  sim.hitEnemy(spawn(), 1e4, false, at, 'player', bravo);
  sim.hitEnemy(spawn(), 1e4, false, at, 'turret');
  assert.deepEqual([alpha.player.score, alpha.player.kills], [135, 1]);
  assert.deepEqual([bravo.player.score, bravo.player.kills], [200, 2]);
  // Turret kills and wave bonuses count for the team only.
  assert.equal(sim.score, 435);
  assert.equal(sim.kills, 4);
  const view = sim.snapshotFor('a');
  assert.deepEqual(view.players.map(player => [player.name, player.score, player.kills]), [['Alpha', 135, 1], ['Bravo', 200, 2]]);
  // A respawn keeps the score; a new mission starts from zero.
  alpha.resetPose(50);
  assert.equal(alpha.player.score, 135);
  sim.start();
  assert.deepEqual(sim.players.map(player => player.score), [0, 0]);

  const solo = new Simulation('artery');
  solo.start();
  const target = solo.createEnemy('spore', 0, 0, solo.nodes[0]);
  solo.enemies.push(target);
  solo.hitEnemy(target, 1e4, false, at, 'player', solo);
  assert.deepEqual([solo.player.score, solo.player.kills, solo.score], [130, 1, 130]);
});

test('client prediction moves a suit from a real snapshot without throwing, near a Grip Phage and up a clot', async () => {
  const { movementStandIn, Simulation: Sim } = await import('../dist/simulation.mjs');
  const { CoopSimulation: Coop } = await import('../dist/coop-simulation.mjs');
  const sim = new Coop([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'artery');
  sim.start();
  for (let i = 0; i < 30; i++) sim.step(1 / 30, {});
  const state = sim.snapshotFor('a');
  // A Grip Phage clinging to the suit: prediction must see it (it slows the suit).
  const phage = { ...sim.createEnemy('latcher', state.player.x, state.player.z, sim.nodes[0]), action: 'cling', actionPlayerId: 'a', health: 50 };
  const movement = movementStandIn({ ...state, enemies: [...state.enemies, phage] });
  assert.doesNotThrow(() => {
    for (let i = 0; i < 20; i++) Sim.prototype.movePlayer.call(movement, 1 / 30, { moveZ: 1, jump: i === 5 });
  });
  // And it climbs the same scenery as the server.
  const clot = sim.solids[2];
  const stand = movementStandIn({ ...state, ability: undefined });
  Object.assign(stand.player, { x: clot.x, z: clot.z + clot.r + 1.5, yaw: 0 });
  for (let i = 0; i < 40; i++) Sim.prototype.movePlayer.call(stand, 1 / 30, { moveZ: 1, jump: i === 3 });
  assert.ok(stand.player.feet > 1, 'the predicted suit climbed the clot');
});

test('state packets drop server-only enemy fields and round everything but the local suit', async () => {
  const { roundedState } = await import('./rooms.mjs');
  const sim = new CoopSimulation([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], 'artery');
  sim.start();
  const soldier = sim.createEnemy('nanonaut', 3.123456, 4.987654, sim.nodes[0]);
  const virus = sim.createEnemy('virus', -2.5, 6, sim.nodes[1]);
  sim.enemies = [soldier, virus];
  for (let i = 0; i < 20; i++) sim.step(1 / 30, {});
  sim.players[0].x += 1e-7;
  const state = sim.snapshotFor('a');
  delete state.events;
  for (const enemy of state.enemies) {
    for (const key of ['node', 'encounterOrder', 'attackOrigin', 'perchLift', 'lungeCooldown']) assert.equal(enemy[key], undefined, key);
    const live = sim.enemies.find(entry => entry.id === enemy.id);
    assert.equal(enemy.nodeId, live.node?.id ?? null);
    // What the views, HUD, aim assist and prediction read is all still there.
    for (const key of ['x', 'y', 'z', 'heading', 'type', 'behavior', 'action', 'actionProgress', 'health', 'maxHealth', 'radius']) {
      assert.deepEqual(enemy[key], live[key], key);
    }
  }
  const drawn = state.enemies.find(enemy => enemy.id === soldier.id).soldier;
  assert.deepEqual(Object.keys(drawn).sort(), ['aimPitch', 'aimYaw', 'dodgeDir', 'stance', 'state']);
  assert.equal(drawn.state, soldier.soldier.state);

  const sent = JSON.parse(JSON.stringify({ state }, roundedState(state))).state;
  assert.equal(sent.player.x, sim.players[0].x, 'the local suit is exact for prediction');
  assert.equal(sent.clock, sim.clock);
  const fractions = sent.enemies.flatMap(enemy => [enemy.x, enemy.z]).map(value => String(value).split('.')[1] ?? '');
  assert.ok(fractions.every(digits => digits.length <= 3));
  assert.ok(Math.abs(sent.enemies[0].x - state.enemies[0].x) <= 5e-4);
  assert.equal(sim.enemies[0].x, soldier.x, 'rounding never touches the live simulation');
});

test('a device that cannot draw the miniaturization lab still gets its room, as a plain list', async t => {
  const element = () => ({
    dataset: {}, style: { setProperty() {} }, rows: [], names: new Set(), append() {}, prepend() {}, before() {}, setAttribute() {}, addEventListener() {},
    get classList() { return { add: name => this.names.add(name), remove: name => this.names.delete(name), toggle: (name, on) => on ? this.names.add(name) : this.names.delete(name) }; },
    replaceChildren(...rows) { this.rows = rows; },
  });
  const page = Object.fromEntries(['coop-lobby', 'coop-dialog', 'coop-roster', 'coop-title', 'coop-intro'].map(id => [id, element()])), made = [];
  Object.assign(page['coop-dialog'], { open: true });
  Object.assign(page['coop-lobby'], { hidden: false });
  const { document: previous, MutationObserver: observer } = globalThis;
  t.after(() => Object.assign(globalThis, { document: previous, MutationObserver: observer }));
  t.mock.method(console, 'warn', () => {});
  globalThis.document = { getElementById: id => page[id] ?? null, createElement: tag => { const node = element(); made.push(node); return Object.assign(node, { tag }); } };
  globalThis.MutationObserver = class { observe() {} };
  const { attachLobby } = await import('../dist/coop-lobby.mjs');
  const player = { id: 'a', name: 'Ana', connected: true, ready: false, suit: 'wraith' };
  const lobby = attachLobby(Object.assign(new EventTarget(), {
    connected: true, session: { id: 'a' }, localPlayer: player, room: { phase: 'lobby', ownerId: 'a', players: [player] },
  }));
  await lobby.prepare();
  assert.equal(page['coop-roster'].names.has('coop-roster-replaced'), false, 'the list the lab replaces is back');
  assert.equal(made.find(node => node.className === 'coop-bay-roster').rows[0].dataset.name, 'Ana');
});
