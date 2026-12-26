import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { COOP_MIN_PLAYERS, COOP_MAX_PLAYERS, CAMPAIGN_AREAS, COOP_MODES, COOP_SUITS, DEFAULT_COOP_SETTINGS, DEFAULT_COOP_SUIT, COOP_CODE_ALPHABET, COOP_CODE_LENGTH, COOP_NAME_LIMIT, COOP_PROTOCOL_VERSION, COOP_RECONNECT_MS, COOP_TICK_RATE as TICK_RATE } from '../dist/coop-protocol.mjs';
import { CoopSimulation } from '../dist/coop-simulation.mjs';
import { DEFAULT_DIFFICULTY, DIFFICULTIES, applyDifficulty } from '../dist/difficulty.mjs';
import { ENDLESS_AREAS, applyEndless } from '../dist/endless.mjs';
import { normalizeWeaponLoadout } from '../dist/weapon-mods.mjs';
import { gradeMission } from '../dist/score.mjs';

const INPUT_TIMEOUT = 750;
const TICK_MS = 1000 / TICK_RATE;
// A late tick is made up at once, but a stall longer than this is skipped rather than replayed.
const MAX_CATCH_UP = 5;
// Each player's commands wait in a queue and run one per tick, as the client predicted them.
// Past this many waiting, the oldest two are folded into one so input lag stays short.
const MAX_QUEUED = 3;
const SLOW_TICK_REPORT_MS = 60_000;
const LOBBY_IDLE_LIMIT = 20 * 60_000;
const RESULTS_IDLE_LIMIT = 20 * 60_000;
const MAX_ROOMS = 24;
const MAX_LOOK = 1200;
// A client this many snapshots behind (its line is slow, or this host is short of CPU to pack them)
// is sent no more until it catches up. The events it missed ride along with the next one it gets.
// After that many skipped in a row (six seconds of play) its line is taken for dead. Counted in
// ticks, not by the clock, so a host that stood still for a while does not blame the players.
const MAX_UNSENT = 8;
const MAX_SKIPPED = 6 * TICK_RATE;
const MAX_HELD_EVENTS = 800;
const EMPTY_INPUT = Object.freeze({});
// One-frame presses a slow tick must not drop.
const TAP_FLAGS = ['jump', 'dash', 'melee', 'grenade', 'stun', 'crouch', 'ping'];
// Presses that must survive two commands being folded into one.
const LATCHED_FLAGS = [...TAP_FLAGS, 'fire', 'reload', 'deploy', 'swap'];
const INPUT_FLAGS = ['fire', 'aim', 'sprint', 'repair', 'reload', 'deploy', 'carry', 'swap', 'jump', 'dash', 'melee', 'grenade', 'stun', 'crouch', 'ping'];
const INPUT_AXES = { moveX: 1, moveZ: 1, lookX: MAX_LOOK, lookY: MAX_LOOK };

function clampAxis(value, limit) {
  return Number.isFinite(value) ? Math.max(-limit, Math.min(limit, value)) : 0;
}

function readInput(value) {
  const input = {};
  for (const [axis, limit] of Object.entries(INPUT_AXES)) input[axis] = clampAxis(value[axis], limit);
  for (const flag of INPUT_FLAGS) input[flag] = value[flag] === true;
  // The tick the player's screen was showing, for lag-compensated shots (the simulation caps how
  // far back it reaches).
  if (Number.isFinite(value.view) && value.view >= 0) input.view = value.view;
  return input;
}

function readName(value) {
  if (typeof value !== 'string') return 'Nano soldier';
  const cleaned = value.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu, '').trim();
  return Array.from(cleaned).slice(0, COOP_NAME_LIMIT).join('') || 'Nano soldier';
}

function readSuit(value) {
  return COOP_SUITS.includes(value) ? value : DEFAULT_COOP_SUIT;
}

// The host's choices, each checked against what the game offers; anything else keeps the current value.
function readSettings(value, current) {
  return {
    mode: COOP_MODES.includes(value.mode) ? value.mode : current.mode,
    difficulty: Object.hasOwn(DIFFICULTIES, value.difficulty) ? value.difficulty : current.difficulty,
    arena: ENDLESS_AREAS.includes(value.arena) ? value.arena : current.arena,
  };
}

function generateCode() {
  return Array.from({ length: COOP_CODE_LENGTH }, () => COOP_CODE_ALPHABET[randomInt(COOP_CODE_ALPHABET.length)]).join('');
}

function readCode(value) {
  if (typeof value !== 'string') return '';
  const code = value.trim().toUpperCase();
  return code.length === COOP_CODE_LENGTH && Array.from(code).every(char => COOP_CODE_ALPHABET.includes(char)) ? code : '';
}

function send(client, message, replacer, sent) {
  if (client?.readyState !== WebSocket.OPEN) return;
  if (client.bufferedAmount > 1_000_000) client.terminate();
  else client.send(JSON.stringify(message, replacer), sent);
}

// Positions to the millimetre and timers to the millisecond are finer than anything drawn, and the
// shorter numbers compress far better. The player's own suit, dash state and the clock stay exact
// because the client predicts its own movement from them.
export function roundedState(state) {
  const exact = new Set([state.player, state.ability].filter(Boolean));
  return function (key, value) {
    if (typeof value !== 'number' || Number.isInteger(value) || exact.has(this) || (this === state && key === 'clock')) return value;
    return Math.round(value * 1000) / 1000;
  };
}

function error(client, code, message) {
  send(client, { type: 'error', code, message });
}

function resetInput(player) {
  player.input = EMPTY_INPUT;
  player.queue = [];
  player.lastInputAt = 0;
}

// Two commands run as one: the newer one's held controls, both commands' look and presses.
function foldInput(older, newer) {
  const folded = { ...newer };
  folded.lookX = clampAxis(older.lookX + newer.lookX, MAX_LOOK);
  folded.lookY = clampAxis(older.lookY + newer.lookY, MAX_LOOK);
  for (const flag of LATCHED_FLAGS) folded[flag] = older[flag] || newer[flag];
  return folded;
}

// A tick with no command waiting: the suit holds Aim, Repair and Carry, but neither moves nor
// fires, so the command still on its way is not run on top of a step the client never predicted.
function idleInput(input) {
  // `idle`: no command arrived for this tick; the suit holds still on the ground rather than
  // coasting on its momentum, so where it ends depends only on the commands (as the client predicts).
  return { aim: !!input.aim, repair: !!input.repair, carry: !!input.carry, idle: true };
}

export class CoopRooms {
  constructor({ simulation = (players, area) => new CoopSimulation(players, area), graceMs = COOP_RECONNECT_MS } = {}) {
    this.rooms = new Map();
    this.createSimulation = simulation;
    this.graceMs = graceMs;
    this.slowTicks = { count: 0, slowest: 0, skipped: 0, since: Date.now() };
    // A fixed step: setInterval drifts and runs late (about 21 Hz on Windows), and a late tick
    // left unmade slows the match and throws off every client's estimate of the server clock.
    this.nextTick = performance.now();
    this.schedule();
  }

  schedule() {
    this.timer = setTimeout(() => this.run(), Math.max(0, this.nextTick - performance.now())).unref();
  }

  run() {
    let ticks = 0;
    while (performance.now() >= this.nextTick && ticks < MAX_CATCH_UP) {
      const started = performance.now();
      this.tick(Date.now());
      this.noteTick(performance.now() - started);
      this.nextTick += TICK_MS;
      ticks++;
    }
    if (performance.now() - this.nextTick > TICK_MS * MAX_CATCH_UP) {
      this.slowTicks.skipped++;
      this.nextTick = performance.now();
    }
    if (this.timer) this.schedule();
  }

  // Ticks that took longer than their slot are logged once a minute, so a stutter in a live
  // match can be told apart from the server falling behind.
  noteTick(duration) {
    const stats = this.slowTicks;
    if (duration > TICK_MS) {
      stats.count++;
      stats.slowest = Math.max(stats.slowest, duration);
    }
    const now = Date.now();
    if (now - stats.since < SLOW_TICK_REPORT_MS) return;
    if (stats.count || stats.skipped) {
      console.warn(`Co-op server: ${stats.count} slow ticks (slowest ${stats.slowest.toFixed(1)} ms), ${stats.skipped} stalls skipped in the last minute across ${this.rooms.size} rooms`);
    }
    this.slowTicks = { count: 0, slowest: 0, skipped: 0, since: now };
  }

  connect(client) {
    const connection = { client, room: null, player: null, rateStarted: 0, messages: 0, unsent: 0, skipped: 0, held: [] };
    client.alive = true;
    client.on('pong', () => { client.alive = true; });
    client.on('message', (data, isBinary) => {
      try {
        this.message(connection, data, isBinary, Date.now());
      } catch (cause) {
        console.error('Co-op message failed', cause);
        if (connection.room?.simulation) this.endRoom(connection.room, 'MATCH_ERROR', 'The match could not continue. Create a new room to play again.');
        else error(client, 'SERVER_ERROR', 'The server could not complete that request. Try again.');
      }
    });
    client.on('close', () => this.disconnect(connection, Date.now()));
    client.on('error', () => client.terminate());
  }

  message(connection, data, isBinary, now) {
    const { client, room, player } = connection;
    if (now - connection.rateStarted >= 1000) {
      connection.rateStarted = now;
      connection.messages = 0;
    }
    if (++connection.messages > 140) {
      client.close(1008, 'Message rate exceeded');
      return;
    }
    let message;
    try { message = isBinary ? null : JSON.parse(data.toString()); } catch { /* Invalid JSON is a protocol error. */ }
    if (!message || typeof message.type !== 'string') {
      error(client, 'BAD_MESSAGE', 'The game sent an invalid message. Reload and try again.');
      return;
    }
    if (!room) {
      // A page opened before this server was updated asks for its version of the match, not this one. It
      // checked the version once, when it found the server. ('SESSION_EXPIRED' ends the seat on every page out there.)
      if (['create', 'join', 'resume'].includes(message.type) && message.protocol !== COOP_PROTOCOL_VERSION) {
        error(client, 'SESSION_EXPIRED', 'A newer version of the game is out. Reload this page to play online co-op.');
        return;
      }
      if (message.type === 'create') this.createRoom(connection, message, now);
      else if (message.type === 'join') this.joinRoom(connection, message, now);
      else if (message.type === 'resume') this.resumeRoom(connection, message, now);
      else if (message.type !== 'leave') error(client, 'NO_ROOM', 'Create or join a room first.');
      return;
    }
    switch (message.type) {
      case 'input':
        this.receiveInput(room, player, message, now);
        break;
      case 'ready':
        this.setReady(room, player, message, now);
        break;
      case 'suit':
        this.setSuit(room, player, message, now);
        break;
      case 'settings':
        this.setSettings(room, player, message, now);
        break;
      case 'supply':
        if (room.phase === 'playing') room.simulation.selectJunctionSupply(message.choice);
        break;
      // A player's pick of the boosts their own suit is offered.
      case 'boost':
        if (room.phase === 'playing' && typeof message.id === 'string') room.simulation.takeBoostFor(player.id, message.id);
        break;
      case 'leave':
        this.leave(connection, now);
        break;
      default:
        error(client, 'ALREADY_IN_ROOM', 'Leave this room before joining another one.');
    }
  }

  createRoom(connection, message, now) {
    if (this.rooms.size >= MAX_ROOMS) {
      error(connection.client, 'SERVER_FULL', 'The co-op server is full. Try again in a moment.');
      return;
    }
    let code;
    do { code = generateCode(); } while (this.rooms.has(code));
    const room = {
      code, ownerId: '', players: [], phase: 'lobby', simulation: null, tick: 0, events: [],
      missionIndex: 0, results: [], settings: { ...DEFAULT_COOP_SETTINGS },
      touchedAt: now,
    };
    this.rooms.set(code, room);
    this.addPlayer(room, connection, message, now);
    room.ownerId = room.players[0].id;
    this.publishRoom(room);
  }

  joinRoom(connection, message, now) {
    const room = this.rooms.get(readCode(message.code));
    if (!room) {
      error(connection.client, 'ROOM_NOT_FOUND', 'Room not found. Check the code or ask your friend for a new invite.');
    } else if (room.players.length >= COOP_MAX_PLAYERS) {
      error(connection.client, 'ROOM_FULL', 'That room already has three players.');
    } else {
      // A seat opens at any point: in the lobby, at the checkpoint between missions, or mid-match,
      // where the new suit drops in at the insertion point.
      const player = this.addPlayer(room, connection, message, now);
      if (room.phase === 'playing') {
        const { id, name, weaponLoadout, suit } = player;
        room.events.push(...room.simulation.joinSuit({ id, name, weaponLoadout, suit }));
      }
      this.publishRoom(room);
      if (room.phase === 'playing') this.publishState(room, player, []);
    }
  }

  addPlayer(room, connection, message, now) {
    const player = {
      id: randomUUID(),
      token: randomBytes(24).toString('base64url'),
      name: readName(message.name),
      weaponLoadout: normalizeWeaponLoadout(message.loadout),
      suit: readSuit(message.suit),
      ready: false,
    };
    room.players.push(player);
    this.bind(room, player, connection, now);
    return player;
  }

  bind(room, player, connection, now) {
    if (player.connection) {
      player.connection.room = null;
      player.connection.player = null;
      player.connection.client.close(4000, 'Session opened elsewhere');
    }
    player.connection = connection;
    player.disconnectedAt = null;
    player.sequence = 0;
    player.ack = 0;
    resetInput(player);
    connection.room = room;
    connection.player = player;
    connection.held.length = 0;
    // A player rejoining a live match drops straight back into their suit.
    if (room.phase === 'playing') room.events.push(...room.simulation.setLinked(player.id, true));
    room.touchedAt = now;
    send(connection.client, { type: 'session', code: room.code, id: player.id, token: player.token });
  }

  resumeRoom(connection, message, now) {
    const room = this.rooms.get(readCode(message.code));
    const player = room?.players.find(entry => entry.token === message.token);
    if (!player || (player.disconnectedAt !== null && now - player.disconnectedAt >= this.graceMs)) {
      error(connection.client, 'SESSION_EXPIRED', 'That seat expired. Ask for a new invite.');
      return;
    }
    this.bind(room, player, connection, now);
    this.publishRoom(room);
    if (room.simulation) this.publishState(room, player, []);
  }

  leave(connection, now) {
    this.removePlayer(connection.room, connection.player, now);
  }

  disconnect(connection, now) {
    const { room, player } = connection;
    if (!room || player.connection !== connection) return;
    connection.room = null;
    connection.player = null;
    player.connection = null;
    player.disconnectedAt = now;
    player.ready = false;
    resetInput(player);
    // The rest of the squad plays on while the seat is held for a rejoin.
    if (room.phase === 'playing') room.events.push(...room.simulation.setLinked(player.id, false));
    this.publishRoom(room);
  }

  removePlayer(room, player, now) {
    if (player.connection) {
      player.connection.room = null;
      player.connection.player = null;
      player.connection = null;
    }
    room.players.splice(room.players.indexOf(player), 1);
    if (!room.players.length) {
      this.rooms.delete(room.code);
      return;
    }
    room.touchedAt = now;
    if (room.ownerId === player.id) room.ownerId = room.players[0].id;
    if (room.phase === 'playing') {
      // A player leaving mid-match takes only their own suit out; the squad finishes the mission.
      room.events.push(...room.simulation.removeSuit(player.id));
      this.publishRoom(room);
      return;
    }
    // Between missions the campaign carries on with whoever is left, even a single suit.
    for (const remaining of room.players) remaining.ready = false;
    this.publishRoom(room);
  }

  setSuit(room, player, message, now) {
    // Suits are chosen in the lobby or at the mission checkpoint, never mid-deployment.
    if (room.phase !== 'lobby' && room.phase !== 'finished') return;
    if (!COOP_SUITS.includes(message.suit) || message.suit === player.suit) return;
    player.suit = message.suit;
    room.touchedAt = now;
    this.publishRoom(room);
  }

  // Only the host sets the mode, arena and difficulty, and only in the lobby; everyone readies again.
  setSettings(room, player, message, now) {
    if (room.phase !== 'lobby' || player.id !== room.ownerId) return;
    const settings = readSettings(message, room.settings);
    if (Object.keys(settings).every(key => settings[key] === room.settings[key])) return;
    room.settings = settings;
    room.touchedAt = now;
    for (const entry of room.players) entry.ready = false;
    this.publishRoom(room);
  }

  setReady(room, player, message, now) {
    if (room.phase === 'playing' || typeof message.ready !== 'boolean') return;
    if (message.loadout && typeof message.loadout === 'object') {
      player.weaponLoadout = normalizeWeaponLoadout(message.loadout);
    }
    room.touchedAt = now;
    player.ready = message.ready;
    // A squad forms with two or three in the lobby; once deployed, it carries on as it shrinks.
    const minimum = room.phase === 'finished' ? 1 : COOP_MIN_PLAYERS;
    if (room.players.length >= minimum && room.players.length <= COOP_MAX_PLAYERS && room.players.every(entry => entry.connection && entry.ready)) {
      this.startMatch(room);
    } else {
      this.publishRoom(room);
    }
  }

  startMatch(room) {
    // After a loss the squad retries from the start of the wave it lost, not the whole mission.
    const lost = room.phase === 'finished' && room.simulation?.phase === 'lost' ? room.simulation.checkpoint : null;
    const checkpoint = lost && (lost.wave > 1 || lost.stage === 'airway') ? lost : null;
    const { mode, difficulty, arena } = room.settings;
    if (mode === 'campaign' && room.phase === 'finished' && room.simulation.phase === 'won') {
      room.missionIndex = (room.missionIndex + 1) % CAMPAIGN_AREAS.length;
      if (room.missionIndex === 0) room.results = [];
    }
    const participants = room.players.map(({ id, name, weaponLoadout, suit }) => ({ id, name, weaponLoadout, suit }));
    const sim = this.createSimulation(participants, mode === 'endless' ? arena : CAMPAIGN_AREAS[room.missionIndex]);
    if (mode === 'endless') applyEndless(sim);
    // Medium keeps co-op's own tuning; Easy and Hard reshape waves as they do in solo.
    if (difficulty === DEFAULT_DIFFICULTY) sim.difficulty = DEFAULT_DIFFICULTY;
    else applyDifficulty(sim, difficulty);
    room.simulation = sim;
    sim.start(checkpoint);
    room.tick = 0;
    room.events = [...room.simulation.events];
    this.continueMatch(room);
  }

  continueMatch(room) {
    room.phase = 'playing';
    for (const player of room.players) {
      player.ready = false;
      player.ack = player.sequence;
      resetInput(player);
    }
    this.publishRoom(room);
    this.publishStates(room);
  }

  receiveInput(room, player, message, now) {
    if (room.phase !== 'playing' || !Number.isSafeInteger(message.seq) || message.seq <= player.sequence ||
        !message.input || typeof message.input !== 'object' || Array.isArray(message.input)) return;
    const input = readInput(message.input);
    input.seq = message.seq;
    player.sequence = message.seq;
    player.lastInputAt = now;
    player.queue.push(input);
    while (player.queue.length > MAX_QUEUED) player.queue.splice(0, 2, foldInput(player.queue[0], player.queue[1]));
  }

  // One command a tick, the way the client stepped it, and the ack names the command that ran:
  // packets arriving together then never cost the suit a step its screen already took.
  consumeInput(player, now) {
    if (now - player.lastInputAt > INPUT_TIMEOUT) resetInput(player);
    const command = player.queue.shift();
    if (!command) return idleInput(player.input);
    player.input = command;
    player.ack = command.seq;
    return command;
  }

  tick(now) {
    for (const room of this.rooms.values()) {
      try {
        this.advance(room, now);
      } catch (cause) {
        console.error('Co-op match failed', cause);
        this.endRoom(room, 'MATCH_ERROR', 'The match could not continue. Create a new room to play again.');
      }
    }
  }

  advance(room, now) {
    const expired = room.players.filter(player => !player.connection && now - player.disconnectedAt >= this.graceMs);
    if (room.phase === 'lobby' || room.phase === 'finished') {
      const idleLimit = room.phase === 'lobby' ? LOBBY_IDLE_LIMIT : RESULTS_IDLE_LIMIT;
      if (now - room.touchedAt >= idleLimit) this.endRoom(room, 'ROOM_EXPIRED', 'The room expired. Create a new room to play again.');
      else for (const player of expired) this.removePlayer(room, player, now);
      return;
    }
    for (const player of expired) this.removePlayer(room, player, now);
    if (!this.rooms.has(room.code)) return;
    // With nobody connected the match holds still until someone rejoins or the seats expire.
    if (!room.players.some(player => player.connection)) return;

    const sim = room.simulation;
    const inputs = Object.fromEntries(room.players.map(player => [player.id, this.consumeInput(player, now)]));
    sim.step(1 / TICK_RATE, inputs);
    room.tick = sim.frame ?? room.tick + 1;
    room.events.push(...sim.events);
    if (sim.phase === 'won' || sim.phase === 'lost') {
      if (sim.phase === 'won') {
        const { area, tissue, score, kills } = sim;
        const nodes = sim.nodes.map(({ name, health }) => ({ name, health }));
        const players = sim.players.map(({ id, name, score, kills }) => ({ id, name, score, kills }));
        room.results.push({ area, tissue, score, kills, nodes, players, grade: gradeMission(sim)?.letter });
      }
      room.phase = 'finished';
      room.touchedAt = now;
      this.publishRoom(room);
      this.publishStates(room);
    } else {
      // A snapshot every tick (30 a second): the clients' 100 ms interpolation delay then holds
      // three snapshots, so one late packet no longer leaves teammates and pathogens frozen.
      this.publishStates(room);
    }
  }

  publishRoom(room) {
    const disconnected = room.players.filter(player => !player.connection);
    const message = {
      type: 'room', code: room.code, phase: room.phase, ownerId: room.ownerId,
      players: room.players.map(({ id, name, ready, connection, suit, weaponLoadout }) => ({
        id, name, ready, connected: !!connection, suit, weaponLoadout,
      })),
      missionIndex: room.missionIndex,
      results: room.results,
      settings: room.settings,
    };
    if (room.phase === 'finished' && room.simulation.phase === 'won' && room.settings.mode === 'campaign') {
      message.nextArea = CAMPAIGN_AREAS[room.missionIndex + 1] ?? null;
    }
    if (disconnected.length) message.reconnectDeadline = Math.min(...disconnected.map(player => player.disconnectedAt + this.graceMs));
    for (const player of room.players) send(player.connection?.client, message);
  }

  publishStates(room) {
    const events = room.events.splice(0);
    for (const player of room.players) if (player.connection) this.publishState(room, player, events);
  }

  publishState(room, player, events) {
    const { connection } = player;
    if (connection.unsent >= MAX_UNSENT && room.phase === 'playing') {
      connection.held.push(...events);
      if (connection.held.length > MAX_HELD_EVENTS) connection.held.splice(0, connection.held.length - MAX_HELD_EVENTS);
      if (++connection.skipped > MAX_SKIPPED) connection.client.terminate();
      return;
    }
    connection.skipped = 0;
    const state = room.simulation.snapshotFor(player.id);
    // Someone who joined at the checkpoint has no suit in the match that just ended.
    if (!state) return;
    delete state.events;
    if (connection.held.length) events = [...connection.held.splice(0), ...events];
    connection.unsent++;
    send(connection.client, { type: 'state', tick: room.tick, ack: player.ack, state, events }, roundedState(state), () => { connection.unsent--; });
  }

  endRoom(room, code, message) {
    this.rooms.delete(room.code);
    for (const player of room.players) {
      const connection = player.connection;
      if (!connection) continue;
      connection.room = null;
      connection.player = null;
      player.connection = null;
      error(connection.client, code, message);
    }
  }

  close() {
    clearTimeout(this.timer);
    this.timer = 0;
    this.rooms.clear();
  }
}
