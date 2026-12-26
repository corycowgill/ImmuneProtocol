import { RULES, Simulation } from './simulation.mjs';
import { magazineCapacity, normalizeWeaponLoadout, weaponStats } from './weapon-mods.mjs';
import { restockThrowables, settleOnTerrain, snapshotThrowables, throwItems, useMelee } from './abilities.mjs';
import { DIFFICULTIES } from './difficulty.mjs';
import { groundHeight } from './terrain.mjs';
import { companionOf, createDrone, snapshotDrone } from './companions.mjs';
import { boostDash, freshBoosts, offerBoosts } from './boosts.mjs';
import { COOP_MAX_PLAYERS, COOP_SUITS, DEFAULT_COOP_SUIT } from './coop-protocol.mjs';

const normalizeSuit = suit => COOP_SUITS.includes(suit) ? suit : DEFAULT_COOP_SUIT;

const RESPAWN_HEALTH = 50;
// Holding the sealer on a downed teammate brings them back where they fell, at a third of their health.
export const REVIVE = Object.freeze({ seconds: 5, radius: 2.5, health: Math.round(RULES.health / 3) });
// Lag compensation: a shot is traced against where the pathogens stood on the shooter's screen, up
// to this many ticks (about a quarter of a second) in the past. Older views get the oldest kept.
export const REWIND = Object.freeze({ ticks: 8 });
// A downed suit can call the squad for help (its Repair control), at most this often; the call
// marks it on teammates' radar for `marked` seconds.
export const HELP = Object.freeze({ cooldown: 4, marked: 6 });
// Pings: a player marks what is under their crosshair for the squad. Each player has one ping at a
// time (a new one replaces it); it lasts `seconds`, and a pinged pathogen is followed until it dies.
// A node within `nodeRadius` of the aimed point is pinged as that node.
export const PING = Object.freeze({ seconds: 8, cooldown: .6, range: 80, nodeRadius: 4.5 });

// State packets carry the build in hand and the names of both carried weapons, not every build.
// The sealer's cosmetics and the companion ride along so the sealer is painted and teammates know
// which companion each suit brought.
function snapshotLoadout({ arsenal, ...build }) {
  return { ...build, arsenal: { primary: arsenal.primary, secondary: arsenal.secondary, companion: arsenal.companion, sealer: arsenal.sealer } };
}

// What the server's AI keeps on an enemy that no client draws: encounter orders, attack origins and
// timers. The node it targets goes as nodeId, which the client resolves. The compact tactical
// decision stays for the AI debug overlay.
const SERVER_ONLY_ENEMY = ['node', 'encounterOrder', 'attackOrigin', 'perchLift', 'lungeCooldown'];

function snapshotEnemy(enemy) {
  const copy = { ...enemy, nodeId: enemy.node?.id ?? enemy.nodeId ?? null };
  for (const key of SERVER_ONLY_ENEMY) delete copy[key];
  // A Nanonaut's rig is posed from these; the rest of its combat state stays on the server.
  if (enemy.soldier) {
    const { state, stance, aimYaw, aimPitch, dodgeDir } = enemy.soldier;
    copy.soldier = { state, stance, aimYaw, aimPitch, dodgeDir };
  }
  return copy;
}

// Seconds the opening cards wait for everyone to arrive.
const SQUAD_WAIT = 12;

class CoopSuit {
  constructor({ id, name, weaponLoadout, suit }, spawn, repairAmount) {
    this.spawn = spawn;
    this.repairAmount = repairAmount;
    this.baseMagazineSize = RULES.magazine;
    Object.assign(this, freshBoosts());
    this.weaponLoadout = Object.freeze(normalizeWeaponLoadout({ ...weaponLoadout, slot: 'primary' }));
    this.configuredWeapon = weaponStats(this.weaponLoadout);
    this.player = { id, name, suit: normalizeSuit(suit), ammo: this.magazineSize, score: 0, kills: 0, bestChain: 0, linked: true };
    this.chain = null;
    this.resetPose(RULES.health);
  }

  get weapon() {
    return this.configuredWeapon;
  }

  get magazineSize() {
    return magazineCapacity(this.weapon, this.baseMagazineSize);
  }

  get switchProgress() {
    return this.switching > 0 ? 1 - this.switching / this.weapon.switchSeconds : 0;
  }

  get reloadProgress() {
    return this.reloading > 0 ? 1 - this.reloading / this.weapon.reloadSeconds : 0;
  }

  resetPose(health) {
    Object.assign(this.player, this.spawn, { yaw: 0, pitch: 0, health, downed: false, aiming: false });
    this.clearActions();
    // Not back up the ledge it was climbing, nor at the height it hung at.
    if (this.ability) Object.assign(this.ability, { mantle: null, feet: 0, vy: 0, airborne: false });
  }

  clearActions() {
    // A bash, throw, dash or slide cut short is over, and so is the run-up; none of it goes on after a revive.
    if (this.ability) Object.assign(this.ability, { meleeStrike: 0, pendingThrow: null, dashTime: 0, slide: null, groundVX: 0, groundVZ: 0, wasAirborne: false });
    this.player.dashing = this.player.sliding = false;
    this.organNextDamage = 0;
    this.repairProgress = 0;
    this.repairing = false;
    this.repairTarget = null;
    this.reviveTarget = null;
    this.player.reviveProgress = 0;
    this.player.helpUntil = 0;
    this.nearNode = null;
    this.nearTissue = false;
    this.nearGash = false;
    this.nearGastricValve = null;
    this.canRepair = false;
    this.reloading = 0;
    this.reloadHeld = false;
    this.fireCooldown = 0;
    this.switching = 0;
  }
}

export class CoopSimulation extends Simulation {
  constructor(profiles, area = 'artery', options = {}) {
    super(area, options);
    // A squad forms with two or three, and carries on through the campaign if it shrinks to one.
    if (profiles.length < 1 || profiles.length > COOP_MAX_PLAYERS ||
        profiles.some(profile => typeof profile.id !== 'string' || !profile.id) ||
        new Set(profiles.map(profile => profile.id)).size !== profiles.length) {
      throw new Error('Co-op requires one to three distinct players');
    }
    // Keep authored organ routes and timed attacks intact.
    if (area === 'artery') {
      this.missions = this.reinforce(this.missions);
    }
    this.eventSequence = 0;
    // Steps taken, which the server sends as each state packet's tick, and where every pathogen
    // stood after each of the last few.
    this.frame = 0;
    this.history = [];
    this.pings = [];
    this.pingSequence = 0;
    this.createSquad(profiles);
  }

  // A squad meets one virus more for every three pathogens, arriving faster.
  reinforce(waves) {
    return waves.map(wave => ({
      ...wave,
      cadence: wave.cadence * .82,
      species: wave.species.flatMap((type, index) => index % 3 === 2 ? [type, 'virus'] : [type]),
    }));
  }

  createSquad(profiles) {
    this.suits = profiles.map((profile, index) => this.createSuit(profile, index));
    this.suitsById = new Map(this.suits.map(suit => [suit.player.id, suit]));
    this.players = this.suits.map(suit => suit.player);
    for (const suit of this.suits) this.equipSuit(suit);
  }

  // Insertion points for the three seats, beside the solo spawn.
  spawnFor(index) {
    return { x: this.player.x + (index === 0 ? -2.2 : index === 1 ? 2.2 : 0),
      y: this.player.y, z: this.player.z + (index === 2 ? 2.2 : 0) };
  }

  createSuit(profile, index) {
    return new CoopSuit(profile, this.spawnFor(index), this.repairAmount);
  }

  // Every suit brings its own companion: its own turret to place (two on Easy), or its own medic drone.
  equipSuit(suit) {
    suit.companion = companionOf(suit);
    suit.turretCharges = suit.companion === 'turret' ? DIFFICULTIES[this.difficulty]?.turrets ?? 1 : 0;
    suit.turret = null;
    suit.drone = createDrone(this, suit);
  }

  // A player joining a match in progress drops in at the insertion point with a fresh suit.
  joinSuit(profile) {
    if (this.suits.length >= COOP_MAX_PLAYERS || this.suitsById.has(profile.id)) return [];
    const taken = new Set(this.suits.map(({ spawn }) => spawn.x + ',' + spawn.z));
    const slot = [0, 1, 2].find(index => {
      const spawn = this.spawnFor(index);
      return !taken.has(spawn.x + ',' + spawn.z);
    }) ?? 0;
    const suit = this.createSuit(profile, slot);
    this.suits.push(suit);
    this.suitsById.set(suit.player.id, suit);
    this.players = this.suits.map(member => member.player);
    this.equipSuit(suit);
    restockThrowables(suit);
    if (this.boostOpened != null) offerBoosts(this, suit);
    return [this.squadEvent({ type: 'suit', stage: 'joined', playerId: suit.player.id, name: suit.player.name })];
  }

  start(checkpoint = null) {
    super.start(checkpoint);
    this.createSquad(this.suits.map(({ player, weaponLoadout }) => ({
      id: player.id, name: player.name, suit: player.suit, weaponLoadout,
    })));
    // Cards put out as the mission began went to the suits that were there before.
    if (this.boostOpened != null) for (const suit of this.suits) offerBoosts(this, suit);
    // The squad is rebuilt after the shared state is restored; bring each suit back too.
    if (checkpoint) {
      this.restoreSuits(checkpoint.suits);
      this.checkpoint = { ...this.checkpoint, suits: this.captureCheckpoint().suits };
    }
    this.eventSequence = 0;
    this.sequenceEvents();
  }

  setWeaponLoadoutFor(id, loadout) {
    const suit = this.suitsById.get(id);
    if (!suit || (this.phase !== 'ready' && this.phase !== 'intermission')) return false;
    // Armory edits never change which weapon the suit has in hand.
    this.setWeaponLoadout({ ...normalizeWeaponLoadout(loadout), slot: suit.weaponLoadout.slot }, suit);
    if (this.phase === 'ready') suit.player.ammo = suit.magazineSize;
    return true;
  }

  // Each player chooses for their own suit only.
  takeBoostFor(id, boost) {
    const suit = this.suitsById.get(id);
    return !!suit?.player.linked && this.takeBoost(boost, suit);
  }

  attackPlayer(id) {
    const player = this.suitsById.get(id)?.player;
    return player?.health > 0 && player.linked ? player : null;
  }

  chooseAttackPlayer(enemy) {
    let closest = null;
    let closestDistance = Infinity;
    for (const { player } of this.activeSuits()) {
      if (player.health <= 0) continue;
      const distance = (player.x - enemy.x) ** 2 + (player.z - enemy.z) ** 2;
      if (distance < closestDistance) {
        closest = player;
        closestDistance = distance;
      }
    }
    return closest;
  }

  restoreSuitHealthAfterWave(health) {
    for (const suit of this.suits) {
      if (suit.player.downed) {
        suit.resetPose(RESPAWN_HEALTH);
        this.events.push({ type: 'suit', stage: 'respawn', playerId: suit.player.id });
      } else {
        super.restoreSuitHealthAfterWave(health, suit.player);
      }
    }
  }

  // A suit whose player dropped stands out of the fight: pathogens, hazards, companions and the
  // wave rules ignore it until the player rejoins.
  activeSuits() {
    return this.suits.filter(suit => suit.player.linked);
  }

  squadSuits() {
    return this.suits;
  }

  get turrets() {
    return this.suits.map(suit => suit.turret).filter(Boolean);
  }

  // The match carries on without a dropped player. Their suit keeps its health, ammo and score
  // for when they come back. These happen between steps, so the events are handed back for the
  // room to send rather than added to the step's own list.
  setLinked(id, linked) {
    const suit = this.suitsById.get(id);
    if (!suit || suit.player.linked === linked) return [];
    const events = [];
    if (!linked) {
      if (suit.repairing) events.push(this.squadEvent({ type: 'repairStop', playerId: id }));
      this.releaseSuit(suit);
    }
    suit.player.linked = linked;
    events.push(this.squadEvent({ type: 'suit', stage: linked ? 'rejoined' : 'disconnected', playerId: id, name: suit.player.name }));
    return events;
  }

  // A player who leaves takes their suit, turret and drone with them; the squad plays on.
  removeSuit(id) {
    const suit = this.suitsById.get(id);
    if (!suit) return [];
    this.releaseSuit(suit);
    this.suits = this.suits.filter(member => member !== suit);
    this.suitsById.delete(id);
    this.players = this.suits.map(member => member.player);
    return [this.squadEvent({ type: 'suit', stage: 'left', playerId: id, name: suit.player.name })];
  }

  squadEvent(event) {
    event.sequence = ++this.eventSequence;
    return event;
  }

  releaseSuit(suit) {
    // A turret on the suit's back is set down where it stands.
    this.carryTurret(false, suit);
    this.stopRevive(suit);
    for (const member of this.suits) if (member.reviveTarget === suit) this.stopRevive(member);
    suit.clearActions();
    suit.player.aiming = false;
  }

  moveSuits(dt, inputsById) {
    for (const suit of this.activeSuits()) {
      if (suit.player.health <= 0) {
        // Down in the middle of a jump or a climb: it still comes to rest on the ground.
        settleOnTerrain(this, suit, suit.player.x, suit.player.z, dt);
        continue;
      }
      this.movePlayer(dt, inputsById[suit.player.id] ?? {}, suit);
      if (this.organ?.phase === 'active') this.applyOrganHazard(dt, suit);
    }
  }

  actSuits(dt, inputsById) {
    for (const suit of this.activeSuits()) this.act(dt, suit, inputsById[suit.player.id] ?? {});
  }

  act(dt, suit, input) {
    const { player } = suit;
    if (player.downed) this.callForHelp(suit, input);
    if (input.ping) this.placePing(suit);
    if (player.health <= 0) return;
    // The tick the shooter's screen showed when they fired (interpolated, so fractional).
    suit.viewTick = Number.isFinite(input.view) ? input.view : null;
    const eventStart = this.events.length;
    if (input.deploy) this.useCompanion(suit);
    this.carryTurret(!!input.carry, suit);
    useMelee(this, suit, input, dt);
    throwItems(this, suit, input, dt);
    boostDash(this, suit);
    const repairing = this.updateRepair(dt, input.repair, suit);
    this.updateRifle(dt, input, repairing, suit);
    player.aiming = Boolean(input.aim && !repairing && !suit.reloading);
    for (let index = eventStart; index < this.events.length; index++) {
      const event = this.events[index];
      event.playerId = player.id;
      if (event.type === 'shot') event.origin = { x: player.x, y: player.y, z: player.z };
    }
  }

  // A downed teammate in reach takes the sealer before tissue does.
  updateRepair(dt, held, suit = this) {
    if (!this.suits) return super.updateRepair(dt, held, suit);
    const { player } = suit;
    let ally = null;
    let nearest = REVIVE.radius;
    for (const member of this.suits) {
      if (member === suit || !member.player.downed || !member.player.linked) continue;
      const distance = Math.hypot(member.player.x - player.x, member.player.z - player.z);
      if (distance <= nearest) {
        ally = member;
        nearest = distance;
      }
    }
    if (!ally) {
      if (suit.reviveTarget) this.stopRevive(suit);
      return super.updateRepair(dt, held, suit);
    }
    suit.nearNode = null;
    suit.nearTissue = suit.nearGash = false;
    suit.nearGastricValve = null;
    suit.canRepair = true;
    if (suit.reviveTarget !== ally) {
      if (suit.reviveTarget) this.stopRevive(suit);
      suit.reviveTarget = ally;
    }
    suit.repairTarget = ally.player;
    if (!held) {
      if (suit.repairing) this.events.push({ type: 'repairStop' });
      suit.repairing = false;
      suit.repairProgress = ally.player.reviveProgress = 0;
      return false;
    }
    if (!suit.repairing) {
      suit.repairing = true;
      this.events.push({ type: 'repairStart' });
    }
    suit.repairProgress = ally.player.reviveProgress = Math.min(1, suit.repairProgress + dt / REVIVE.seconds);
    if (suit.repairProgress >= 1) {
      ally.clearActions();
      Object.assign(ally.player, { health: REVIVE.health, downed: false });
      suit.repairProgress = 0;
      suit.reviveTarget = suit.repairTarget = null;
      this.creditPlayer(suit, 250);
      this.events.push({ type: 'suit', stage: 'revive', targetId: ally.player.id,
        x: ally.player.x, y: ally.player.y, z: ally.player.z });
    }
    return true;
  }

  // Marks what the suit is looking at: a pathogen, a tissue node, or a spot on the ground.
  placePing(suit) {
    const { player } = suit;
    if (this.clock < (suit.pingReady ?? 0) || !(player.health > 0 || player.downed)) return;
    suit.pingReady = this.clock + PING.cooldown;
    const ray = this.aimRay(player, 0);
    const { target, distance } = this.traceRay(player, ray, false, suit.weapon, PING.range);
    let ping;
    if (target) {
      ping = { kind: 'enemy', enemyId: target.id, enemyType: target.type, enemyName: target.boss ? target.name : undefined, x: target.x, y: target.y, z: target.z };
    } else {
      // Where the aim meets the floor, or what it hit first.
      const reach = ray.y < -.01 ? Math.min(distance, (player.y - .05) / -ray.y) : distance;
      if (reach >= PING.range - 1e-6 && ray.y >= -.01) return;
      const at = { x: player.x + ray.x * reach, z: player.z + ray.z * reach };
      const node = this.nodes.find(entry => Math.hypot(entry.x - at.x, entry.z - at.z) <= PING.nodeRadius);
      ping = node ? { kind: 'node', nodeId: node.id, x: node.x, y: node.y, z: node.z }
        : { kind: 'location', ...at, y: groundHeight(this.terrain ?? [], at.x, at.z, this.clock) };
    }
    ping = { id: ++this.pingSequence, playerId: player.id, name: player.name, suit: player.suit, until: this.clock + PING.seconds, ...ping };
    this.pings = [...this.pings.filter(entry => entry.playerId !== player.id), ping];
    this.events.push({ type: 'ping', ...ping });
  }

  // Pinged pathogens are followed; a ping ends when it runs out or its pathogen dies.
  updatePings() {
    if (!this.pings.length) return;
    const enemies = new Map(this.enemies.map(enemy => [enemy.id, enemy]));
    this.pings = this.pings.filter(ping => ping.until > this.clock && (ping.kind !== 'enemy' || enemies.has(ping.enemyId)) &&
      this.suitsById.has(ping.playerId));
    for (const ping of this.pings) {
      const enemy = ping.kind === 'enemy' && enemies.get(ping.enemyId);
      if (enemy) Object.assign(ping, { x: enemy.x, y: enemy.y, z: enemy.z });
    }
  }

  callForHelp(suit, input) {
    const { player } = suit;
    const pressed = input.repair && !suit.helpHeld;
    suit.helpHeld = !!input.repair;
    if (!pressed || this.clock < (suit.helpReady ?? 0)) return;
    suit.helpReady = this.clock + HELP.cooldown;
    player.helpUntil = this.clock + HELP.marked;
    this.events.push({ type: 'suit', stage: 'help', playerId: player.id, name: player.name, x: player.x, y: player.y, z: player.z });
  }

  stopRevive(suit) {
    if (suit.reviveTarget) suit.reviveTarget.player.reviveProgress = 0;
    suit.reviveTarget = null;
    suit.repairProgress = 0;
  }

  updateSuitStatus() {
    for (const suit of this.suits) {
      if (suit.player.health > 0 || suit.player.downed) continue;
      const playerId = suit.player.id;
      if (suit.repairing) this.events.push({ type: 'repairStop', playerId });
      this.stopRevive(suit);
      for (const member of this.suits) if (member.reviveTarget === suit) this.stopRevive(member);
      suit.clearActions();
      suit.player.downed = true;
      this.tally.downs++;
      suit.player.aiming = false;
      this.events.push({ type: 'suit', stage: 'down', playerId });
    }
  }

  suitsDefeated() {
    return this.activeSuits().every(({ player }) => player.health === 0);
  }

  openExtractionChoice() {
    this.endMission('won');
  }

  // Whether a player's first command has yet to come: their screen is still loading the arena. Waited
  // for only so long.
  squadOnItsWay() {
    return this.clock - this.boostOpened < SQUAD_WAIT && this.activeSuits().some(suit => suit.loading);
  }

  step(dt, inputsById = {}) {
    for (const suit of this.suits) suit.loading = !!inputsById[suit.player.id]?.idle && suit.loading !== false;
    super.step(dt, inputsById);
    this.sequenceEvents();
    this.updatePings();
    this.frame++;
    this.history.push({ frame: this.frame, at: new Map(this.enemies.map(enemy => [enemy.id, [enemy.x, enemy.y, enemy.z, enemy.feet ?? 0]])) });
    if (this.history.length > REWIND.ticks + 2) this.history.shift();
  }

  // Hitscan shots are traced with the pathogens put back where the shooter saw them. Anything the
  // shot itself moves them by (knockback) is kept when they are returned to the present.
  shoot(aiming, suit = this) {
    const rewound = this.suits && !suit.weapon.projectileSpeed ? this.rewindTo(suit.viewTick) : null;
    try {
      super.shoot(aiming, suit);
    } finally {
      if (rewound) for (const [enemy, present, past] of rewound) {
        enemy.x = present[0] + enemy.x - past[0];
        enemy.y = present[1] + enemy.y - past[1];
        enemy.z = present[2] + enemy.z - past[2];
        enemy.feet = present[3] + (enemy.feet ?? 0) - past[3];
      }
    }
  }

  rewindTo(tick) {
    if (tick == null || !this.history.length) return null;
    const target = Math.min(this.frame, Math.max(this.frame - REWIND.ticks, tick));
    if (target >= this.frame) return null;
    const after = this.history.findIndex(entry => entry.frame >= target);
    if (after < 0) return null;
    const later = this.history[after], earlier = this.history[Math.max(0, after - 1)];
    const span = later.frame - earlier.frame, ratio = span > 0 ? (target - earlier.frame) / span : 1;
    const rewound = [];
    for (const enemy of this.enemies) {
      const a = earlier.at.get(enemy.id), b = later.at.get(enemy.id) ?? a;
      if (!a && !b) continue;
      const from = a ?? b;
      const past = from.map((value, index) => value + (b[index] - value) * ratio);
      rewound.push([enemy, [enemy.x, enemy.y, enemy.z, enemy.feet ?? 0], past]);
      [enemy.x, enemy.y, enemy.z, enemy.feet] = past;
    }
    return rewound;
  }

  sequenceEvents() {
    for (const event of this.events) event.sequence = ++this.eventSequence;
  }

  snapshotFor(id) {
    const suit = this.suitsById.get(id);
    if (!suit) return null;
    const nodes = this.nodes.map(node => ({ ...node }));
    const nodeById = new Map(nodes.map(node => [node.id, node]));
    const nodeCopy = node => nodeById.get(node?.id) ?? null;
    const { player, weapon, baseMagazineSize, magazineSize, switching, switchProgress,
      reloading, reloadProgress, repairAmount, repairing, repairProgress, canRepair, nearTissue } = suit;
    const weaponLoadout = snapshotLoadout(suit.weaponLoadout);
    return {
      area: this.area, difficulty: this.difficulty ?? 'medium', endless: this.endless ? { wave: this.wave } : null,
      phase: this.phase, clock: this.clock, wave: this.wave, waves: this.waves, remaining: this.remaining,
      intermission: this.intermission, score: this.score, kills: this.kills, tissue: this.tissue,
      // For the report only, so nothing is sent for them while the match runs.
      ...(this.phase === 'won' ? { tally: { ...this.tally } } : this.phase === 'lost' ? { downfall: this.downfall } : {}),
      checkpoint: this.checkpoint ? { stage: this.checkpoint.stage, wave: this.checkpoint.wave } : null,
      localPlayerId: id,
      player: { ...player },
      players: this.suits.map(member => ({
        ...member.player, weaponLoadout: snapshotLoadout(member.weaponLoadout), repairing: member.repairing, reloadProgress: member.reloadProgress,
      })),
      weaponLoadout, weapon, baseMagazineSize, magazineSize, reloading, reloadProgress, switching, switchProgress,
      repairAmount, repairing, repairProgress, canRepair, nearTissue,
      repairTargetId: suit.repairTarget?.id ?? null, nearGash: suit.nearGash,
      revive: suit.reviveTarget ? { id: suit.reviveTarget.player.id, name: suit.reviveTarget.player.name } : null,
      nearGastricValveId: suit.nearGastricValve?.id ?? null,
      nearNode: nodeCopy(suit.nearNode), nearNodeId: suit.nearNode?.id ?? null,
      objective: nodeCopy(this.objective), objectiveId: this.objective.id,
      failedNode: nodeCopy(this.failedNode), failedNodeId: this.failedNode?.id ?? null,
      // Your own turret and drone drive the HUD; every one of them is drawn.
      turret: suit.turret ? { ...suit.turret } : null,
      turrets: this.turrets.map(turret => ({ ...turret })),
      companion: suit.companion,
      drone: snapshotDrone(suit.drone),
      drones: this.drones.map(drone => ({ ...snapshotDrone(drone), id: 'drone:' + drone.ownerId })),
      ability: suit.ability ? { ...suit.ability } : null,
      throwables: snapshotThrowables(this),
      pings: this.pings.map(ping => ({ ...ping })),
      turretPlacement: player.downed ? null : this.turretPlacementFor(player, suit),
      turretCharges: suit.turretCharges, canRedeployTurret: false,
      boosts: [...suit.boosts], boostOffer: suit.boostOffer && [...suit.boostOffer], boostTaken: suit.boostTaken, boostRemaining: this.boostRemaining,
      nodes,
      enemies: this.enemies.map(snapshotEnemy),
      projectiles: this.projectiles.map(({ owner, ...projectile }) => ({ ...projectile, ownerId: owner.id })),
      pickups: this.pickups.map(pickup => ({ ...pickup })),
      encounter: this.encounter ? { ...this.encounter, approaches: this.encounter.approaches.map(p => ({ ...p })) } : null,
      lull: this.lull, events: this.events,
      tutorial: null, settling: this.settling,
      valve: this.valve, boss: this.boss, airway: this.airway, gastric: this.gastric,
      organ: this.organ, organWave: this.organWave, outro: this.outro,
      gash: this.gash, reinforcement: this.reinforcement, junctionWave: this.junctionWave,
      junctionSupply: this.junctionSupply, junctionSupplyLocked: this.junctionSupplyLocked,
      junctionForecast: this.junctionForecast, junctionSurge: this.junctionSurge,
    };
  }
}
