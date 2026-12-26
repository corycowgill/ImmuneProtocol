import { ORGAN_MISSIONS } from './organs.mjs';
import { grow, growPoint } from './arena-scale.mjs';
import { arteryVesselFootprints } from './artery-vessels.mjs';
import { AIWorld } from './tactical-ai.mjs';
import { clearSegment } from './ai-navigation.mjs';
import { bossDamageThreat, bossNavigation, telegraph } from './boss-tactics.mjs';
import { planEncounters, stepEncounters, ENCOUNTER_RULES } from './encounters.mjs';
import { CRAWLER_SPEC, ROGUE_BOT_SPEC, startBotLaser, stepRogueBot } from './rogue-bot.mjs';
import { NANONAUT_SPEC, createSoldier, humanoidHit, stepNanonaut } from './nanonaut.mjs';
import { GRIP_SPEC, advanceCling, grippedBy, releaseCling, startCling } from './grip-phage.mjs';
import { maybeElite } from './elites.mjs';
import { NEST, advanceNest, dropCache, planFieldObjectives, stepFieldObjectives } from './field-objectives.mjs';
import { LEVEL_BOSSES, spawnLevelBoss, stepBossArrival, stepLevelBoss } from './level-bosses.mjs';
import { NANOBOT } from './nanobot-boss.mjs';
import { createBrainBoss, stepBrainBoss, traceBrainBoss, hitBrainBoss } from './brain-boss.mjs';
import { FIELD_UPGRADES } from './loadouts.mjs';
import { suitSolids, climbable, solidSpan, solidTopAt, raySolids } from './solids.mjs';
import { HAZARD_CLEARANCE, RESONANCE_CLEARANCE, groundHeight, onMovingGround, terrainFor, terrainFootprints } from './terrain.mjs';
import { companionOf, createDrone, stepDrones, toggleDrone } from './companions.mjs';
import { CROUCH, abilityState, dodges, knockBack, moveAbilities, settleOnTerrain, restockThrowables, throwItems, updateThrowables, useMelee } from './abilities.mjs';
import { causeOfLoss, chainKill, freshTally, knownTally, noteHarm } from './score.mjs';
import { BOOST_BREAK, boostBuffs, boostDash, boostHit, boostKill, boostReload, boostRepair, closeOffer, freshBoosts, knownBoosts, offerBoosts } from './boosts.mjs';
import {
  DEFAULT_WEAPON_STATS, WEAPON_SLOTS, TURRET_BASE, SEALER_BASE, legacyWeaponLoadout, normalizeTurretBuild, turretStats, loadoutInSlot, magazineCapacity, normalizeWeaponLoadout,
  otherSlot, weaponStats,
} from './weapon-mods.mjs';
import {
  GASTRIC_REPAIR_RADIUS, GASTRIC_SOLIDS, advanceGastric, createGastric, gastricValve, pendingGastricEnemies, repairGastricValve, shapeGastricHazard, startGastric,
} from './gastric.mjs';
import {
  HEART_ENTRY, HEART_NODES, HEART_OBSTACLES, HEART_PATROL_ENTRIES, HEART_VALVES, VALVE_CENTER_Y, VALVE_CLOSED_TIME, VALVE_LEAFLET_TIME,
  apertureRadius, insideSleeve, traceSleeve, valveBeat, valveFrame,
} from './heart-chamber.mjs';

export const OBJECTIVE = Object.freeze({ x: 0, y: 1.25, z: -8 });
// Every arena is an ellipse this many metres wide (x) and deep (z) from its centre.
export const ARENA = Object.freeze({ x: 55, z: 77 });
export const TISSUE_NODES = Object.freeze({
  artery: Object.freeze([
    Object.freeze({ id: 'artery-core', name: 'Arterial Core', x: 0, y: 1.25, z: grow(-16) }),
    Object.freeze({ id: 'artery-flank', name: 'Lateral Branch', x: grow(21), y: 1.25, z: grow(9) }),
    Object.freeze({ id: 'artery-venous', name: 'Venous Wall', x: grow(-20), y: 1.25, z: grow(12) }),
  ]),
  junction: Object.freeze([
    Object.freeze({ id: 'junction-amber', name: 'Amber Node', x: grow(-15), y: 1.25, z: grow(-9) }),
    Object.freeze({ id: 'junction-teal', name: 'Teal Node', x: grow(15), y: 1.25, z: grow(-9) }),
  ]),
  heart: HEART_NODES,
  ...Object.fromEntries(Object.entries(ORGAN_MISSIONS).map(([area, mission]) =>
    [area, Object.freeze(mission.nodes.map(node => Object.freeze(node)))],
  )),
});
// Clots that break up the open artery floor: cover between the nodes, a splitter in front of the
// main inlet, and blockers on the long flanks. The middle stays open, so a suit starts with the great
// mouth in full view. [x, z, radius], authored like the organ obstacles.
const ARTERY_OBSTACLES = [
  [-11, -4, 3.4], [11, -5, 3], [7, 10, 3.6], [-27, -11, 3.2], [28, -13, 3.2],
  [-9, 33, 3], [15, 35, 3.2], [0, -37, 3.4], [-30, 20, 2.8], [33, 20, 2.8],
].map(growPoint);

// Solid scenery a suit cannot walk through, for any arena.
export function arenaObstacles(area) {
  return ORGAN_MISSIONS[area]?.obstacles ?? (area === 'artery' ? ARTERY_OBSTACLES : area === 'heart' ? HEART_OBSTACLES : []);
}

// Scenery a suit cannot walk through that is not an obstacle for pathogens or the arena
// dressing: the stretches of the artery's great vessels that come down to the floor.
const ARTERY_VESSEL_FOOTPRINTS = Object.freeze(arteryVesselFootprints().map(Object.freeze));
export function suitScenery(area) {
  return area === 'artery' ? ARTERY_VESSEL_FOOTPRINTS : [];
}

export const JUNCTION_INLETS = Object.freeze({
  left: Object.freeze({ x: grow(-29), y: 1.42, z: grow(-33) }),
  right: Object.freeze({ x: grow(29), y: 1.42, z: grow(-33) }),
});
export const JUNCTION_GASH_SITES = Object.freeze({
  // Each gash opens on the inlet side of its node, at a fixed offset from it.
  left: Object.freeze({ x: grow(-15) - 3.4, y: 0.95, z: grow(-9) - 4.6 }),
  right: Object.freeze({ x: grow(15) + 3.4, y: 0.95, z: grow(-9) - 4.6 }),
});
// The solid core of a tissue node that stops player fire (its lobes are about this size).
export const TISSUE_BLOCK_RADIUS = 1.15;
// How close a suit's centre can come to a tissue node's: the node's body (about 1.4 m across its
// lobes and shell at waist height) plus the suit itself. The low roots around it stay walkable.
export const TISSUE_SOLID_RADIUS = 1.85;

// How near a tissue node's centre a pathogen strikes it from: any nearer and the node's core, which
// stops shots, would hide it from every side.
const TISSUE_STRIKE = 1.3;

// Puts whatever is inside a circle at the nearest place on its edge.
function keepOff(actor, x, z, radius) {
  const dx = actor.x - x;
  const dz = actor.z - z;
  const distance = Math.hypot(dx, dz);
  if (distance >= radius) return;
  // Dead centre has no direction to push along; back out the way the suit faces.
  const [nx, nz] = distance > 1e-6 ? [dx / distance, dz / distance] : [Math.sin(actor.yaw ?? 0), Math.cos(actor.yaw ?? 0)];
  actor.x = x + nx * radius;
  actor.z = z + nz * radius;
}

export const RULES = Object.freeze({
  health: 100,
  tissue: 100,
  magazine: 30,
  repairRadius: SEALER_BASE.reach,
  arenaX: ARENA.x,
  arenaZ: ARENA.z,
});

// Biological species lunge, latch or spit. The hacked medical drone has its own
// player-only laser state machine, and the Nanonaut (a human soldier, nanonaut.mjs) its own
// carbine and cover tactics. Variants retain their own authored statistics.
export const SPECIES = {
  virus: { radius: 0.92, y: 1.63, health: 54, speed: 3.2, suitDamage: 11, tissueDamage: 6, score: 100 },
  bacillus: { radius: 1.12, y: 1.13, health: 115, speed: 1.69, tissueDamage: 10, period: 1.75, score: 180 },
  spore: { radius: 0.73, y: 2.10, health: 36, speed: 4.26, suitDamage: 9, tissueDamage: 4, score: 130 },
  guard: { behavior: 'bacillus', radius: 1.32, y: 1.33, health: 144, speed: 1.86, tissueDamage: 12, period: 1.9, score: 260 },
  splitter: { behavior: 'virus', radius: 1.07, y: 1.75, health: 76, speed: 4.5, suitDamage: 13, tissueDamage: 7, score: 200 },
  // Rooted on the floor behind a heart valve; it spits through the aperture while the valve is open.
  colony: { radius: 1.15, y: 1.3, health: 340, suitDamage: 14, tissueDamage: 13, period: 1.6, score: 600 },
  phage: { behavior: 'virus', radius: 0.88, y: 1.85, health: 47, speed: 3.6, suitDamage: 10, tissueDamage: 5, score: 115 },
  flagellate: { behavior: 'virus', radius: 0.95, y: 1.5, health: 59, speed: 3.4, suitDamage: 12, tissueDamage: 6, score: 125 },
  blister: { behavior: 'spore', radius: 0.84, y: 2.2, health: 44, speed: 3.84, suitDamage: 10, tissueDamage: 5, score: 150 },
  filovirus: { behavior: 'bacillus', radius: 1.15, y: 1.2, health: 118, speed: 1.78, tissueDamage: 10, period: 1.7, score: 195 },
  amoeba: { behavior: 'bacillus', radius: 1.2, y: 1.25, health: 126, speed: 1.4, tissueDamage: 9, period: 1.95, score: 205 },
  rogue: { behavior: 'bacillus', radius: 1.2, y: 1.3, health: 128, speed: 1.73, tissueDamage: 11, period: 1.8, score: 225 },
  'rogue-bot': ROGUE_BOT_SPEC,
  crawler: CRAWLER_SPEC,
  nanonaut: NANONAUT_SPEC,
  // Clings to a suit's visor and drains it until bashed off (grip-phage.mjs).
  latcher: GRIP_SPEC,
};

const FRAGMENT = { radius: .55, y: 1.35, health: 22, speed: 5.5, suitDamage: 5, tissueDamage: 2, score: 55 };
const TUTORIAL_ATTACKER_HEALTH = 34;
const GUARD_FRONT_THRESHOLD = .55;

// Every wave fields five times its authored roster, so the field is nearly overrun; encounters can
// regroup ordinary arrivals. The first mission fields three: five made it the campaign's longest by far,
// and lost to it most of those who had never played.
export const WAVE_SCALE = 5;
export const FIRST_MISSION_SCALE = 3;
export const extendRoster = (roster, times = WAVE_SCALE) => Array.from({ length: times }, () => roster).flat();
// The Grip Phage is authored once per wave, but a wave fields its roster five times over: only
// the first GRIP_PER_WAVE stay Grip Phages and the rest are ordinary viruses, so a wave brings a
// couple of them rather than a swarm.
export const GRIP_PER_WAVE = 2;
export function thinGrips(species) {
  let grips = 0;
  return species.map(type => type === 'latcher' && ++grips > GRIP_PER_WAVE ? 'virus' : type);
}

const ARTERY_WAVES = [
  { cadence: 1.55, species: ['virus', 'virus', 'virus', 'spore', 'virus', 'virus', 'spore', 'virus', 'virus'] },
  { cadence: 1.30, species: ['virus', 'spore', 'virus', 'bacillus', 'virus', 'nanonaut', 'bacillus', 'virus', 'virus', 'spore', 'virus', 'bacillus', 'spore'] },
  { cadence: 1.05, species: ['spore', 'virus', 'bacillus', 'latcher', 'rogue-bot', 'nanonaut', 'bacillus', 'virus', 'bacillus', 'spore', 'virus', 'bacillus', 'virus', 'spore', 'virus', 'bacillus'] },
  { cadence: 0.90, species: ['virus', 'bacillus', 'nanonaut', 'spore', 'bacillus', 'crawler', 'phage', 'bacillus', 'spore', 'filovirus', 'spore', 'latcher', 'bacillus', 'spore', 'virus', 'phage', 'spore', 'bacillus', 'virus'] },
  { cadence: 0.76, species: ['bacillus', 'spore', 'virus', 'filovirus', 'nanonaut', 'phage', 'bacillus', 'rogue-bot', 'bacillus', 'latcher', 'spore', 'filovirus', 'spore', 'bacillus', 'phage', 'spore', 'crawler', 'bacillus', 'virus', 'blister', 'bacillus', 'virus'] },
];

// They arrive in surges with a breath between them (SURGES in encounters.mjs).
const MISSIONS = ARTERY_WAVES.map(wave => ({ ...wave, species: thinGrips(extendRoster(wave.species, FIRST_MISSION_SCALE)), surges: true }));
// Endless keeps the artery's full field, in one stream: a run there is meant to end in being overrun.
export const ENDLESS_ARTERY = ARTERY_WAVES.map(wave => ({ ...wave, species: thinGrips(extendRoster(wave.species)) }));

const SURGE_SPACING = .68;
const JUNCTION_NODE_INDEX = { left: 0, right: 1 };

function junctionMission(name, groups, bonus = 0) {
  const surges = [];
  const arrivals = [];
  for (const [at, branch, threat, species] of groups) {
    const nodeName = TISSUE_NODES.junction[JUNCTION_NODE_INDEX[branch]].name;
    const surge = { at, branch, nodeName, threat };
    surges.push(surge);
    for (const [index, type] of extendRoster(species).entries()) {
      arrivals.push({ at: at + index * SURGE_SPACING, type, branch, surge: index === 0 ? surge : null });
    }
  }
  return { name, lane: surges[0].branch, bonus, surges, arrivals };
}

const JUNCTION_MISSIONS = [
  junctionMission('Virus Rush', [
    [2, 'left', 'Virus rush', ['virus', 'virus', 'virus', 'virus']],
    [6.4, 'right', 'Virus rush', ['virus', 'virus']],
  ]),
  junctionMission('Spore Crossfire', [
    [1.2, 'left', 'Spore volley', ['spore', 'virus', 'spore']],
    [5.8, 'right', 'Spore volley', ['spore', 'virus', 'spore']],
  ]),
  junctionMission('Breach', [
    [1.2, 'left', 'Virus rush', ['virus', 'virus', 'virus']],
    [7.2, 'right', 'Bacillus breach', ['bacillus', 'spore']],
    [11.8, 'left', 'Nanonaut fireteam', ['nanonaut', 'spore']],
  ]),
];

const JUNCTION_OVERTIME = junctionMission('Overtime', [
  [2, 'right', 'Bacillus breach', ['bacillus', 'virus', 'virus']],
  [4.7, 'left', 'Spore volley', ['spore', 'spore', 'spore', 'spore']],
  [8.8, 'right', 'Bacillus breach', ['bacillus', 'virus']],
], 2000);

// The Heart Valve's one wave is its colonies, three behind each of the four valves.
const HEART_MISSIONS = [{ species: HEART_VALVES.flatMap(valve => valve.colonies.map(() => 'colony')) }];
// Flank patrols, nano drones and a Nanonaut fireteam among them, come in from the four quarters between the valves.
const HEART_PATROL = extendRoster(['virus', 'spore', 'bacillus', 'crawler', 'virus', 'rogue-bot', 'nanonaut', 'bacillus', 'crawler', 'virus', 'spore', 'rogue-bot']);
// Seconds between patrol arrivals.
const HEART_PATROL_PACE = 3;
// Colony spit: fast, straight, and aimed to fit through the open aperture.
const COLONY_SPIT_SPEED = 13;
const COLONY_SPIT_RADIUS = .26;
const COLONY_WINDUP = .55;
// A colony spits at a suit standing in front of its valve within this range, otherwise at the wound.
const COLONY_SUIT_RANGE = 30;
// Each time a valve opens on living colonies it spews a spore out into the chamber, up to this many alive.
const VALVE_SPEW_LIMIT = 8;
// Which areas each species attacks in, for the disease guide. Gastric
// counterattacks and Mega Virus broods only use species already in their waves.
export function speciesHabitats() {
  const rosters = {
    artery: MISSIONS.flatMap(wave => wave.species),
    junction: [...JUNCTION_MISSIONS, JUNCTION_OVERTIME].flatMap(wave => wave.arrivals.map(arrival => arrival.type)),
    heart: [...HEART_MISSIONS.flatMap(wave => wave.species), ...HEART_PATROL],
    ...Object.fromEntries(Object.entries(ORGAN_MISSIONS).map(([area, mission]) => [area, mission.waves.flatMap(wave => wave.species)])),
  };
  rosters.lungs.push(...AIRWAY_ATTACKS.flatMap(attack => attack.species));
  const habitats = Object.fromEntries(Object.keys(SPECIES).map(type => [type, []]));
  for (const [area, species] of Object.entries(rosters)) {
    for (const type of new Set(species)) habitats[type].push(area);
  }
  return habitats;
}

const AIRWAY_SEAL_POINTS = 36;
const AIRWAY_MINIMUM_INTEGRITY = 45;
const AIRWAY_ATTACK_WARNING = 2.4;
const AIRWAY_ATTACKS = [
  { lane: 1, delay: 4.6, species: ['spore'] },
  { lane: 0, delay: 3.4, species: ['bacillus', 'virus'] },
  { lane: 1, delay: 6.8, species: ['spore', 'virus'] },
];

// Spawn routes per tissue node, kept 20 m or more from the node they attack.
export const ENTRANCES = [
  [[-6, -54], [9, -53], [-20, -48], [20, -47]],
  [[38, -15], [40, -4], [30, 36], [30, 25]],
  [[-38, -14], [-40, -6], [-27, 40], [-34, 28]],
].map(route => route.map(growPoint));

export const TURN_SENSITIVITY = 0.00225;
const RIFLE_RANGE = 68;
// Rockets fly no farther than this before they burst.
const ROCKET_RANGE = 60;
const REPAIR_TIME = SEALER_BASE.interval;
const REPAIR_PER_CYCLE = SEALER_BASE.repair;
const INTERMISSION_TIME = 4.5;
const SPRINT_BURST = { seconds: 2.5, recharge: 4, boost: 1.18 };
// The sprint-to-fire time: how long the weapon takes to come up out of the sprint pose.
export const SPRINT_OUT = .14;
// Pause between the final kill of a wave and the wave-clear / armory screen.
export const WAVE_OUTRO_TIME = 4;
// Nodes sit much farther apart in the enlarged arenas, so each one soaks a little more punishment.
// Waves field five times the pathogens and arrive close together, so the arena fills up and the
// pressure comes from numbers. Each strike on tissue or suit takes less so a swarm is survivable
// when it is fought, and lethal when it is ignored.
export const WAVE_CADENCE = 1;
const WAVE_SUIT_DAMAGE = .22;
const WAVE_TISSUE_DAMAGE = .13;
// Bosses and their segments are not multiplied, so they keep the strike scale they were tuned with.
const BOSS_SUIT_DAMAGE = .4;
const BOSS_TISSUE_DAMAGE = .25;
const THREE_NODE_TISSUE_DAMAGE = .5;
const ORGAN_TISSUE_DAMAGE = .72;
const JUNCTION_BREAK_TIME = 6;
const JUNCTION_REPAIR_TIME = 9;
const JUNCTION_EXTRACT_DELAY = 1.25;
const JUNCTION_GASH_REPAIR_RADIUS = 2.4;
const JUNCTION_GASH_SEAL_POINTS = 36;
const JUNCTION_GASH_DRAIN = .85;
const REINFORCEMENT_TIME = 12;
const REINFORCEMENT_HOLD = 2;
const REINFORCED_SPEED = .6;
const LATCH_RANGE = 1.9;
const LATCH_WINDUP = 0.45;
const LATCH_TEAR = 0.27;
const VIRUS_WINDUP = 0.5;
const VIRUS_POUNCE = 0.22;
const VIRUS_RECOVERY = 0.42;
// Seconds between the Mega Virus's collapse and the Mega Nano Bot's arrival.
const FINALE_DELAY = 4;
const FINALE_CACHE = Object.freeze({ x: 0, z: -17, apart: 6 });
const VIRUS_RANGE = 3.6;
// A pounce at a suit strikes `reach` metres short of its middle, but the pouncer's skin stays `clear`
// of the visor, and then it bounces `rebound` metres back out before it gathers itself again: at arm's
// length it can be seen and shot, where a body on top of the suit filled the view from the inside.
const POUNCE = Object.freeze({ reach: .44, clear: .6, rebound: 1, ease: 8 });
// Flying pathogens gain pace each wave, so the last wave is frantic.
const WAVE_PACE = .3;
// A swarmer closing on a suit coils (the pounce's warning), then darts in to pouncing range.
const LUNGE = { range: 7.5, coil: .3, dash: .6, speed: 9, cooldown: 3.5, max: 2 };
// How quickly a floating pathogen's height follows the ground under it (rates per second up and
// down, and a top speed in m/s), and how far ahead it looks for the next rise (m).
const HOVER = Object.freeze({ rise: 7, sink: 3.5, speed: 6, ahead: .8 });
const AHEAD = { x: 0, z: 0 };
function ahead(enemy) {
  AHEAD.x = enemy.x + Math.sin(enemy.heading) * HOVER.ahead;
  AHEAD.z = enemy.z + Math.cos(enemy.heading) * HOVER.ahead;
  return AHEAD;
}
// How fast steering in the air bends a jump's momentum (per second).
const AIR_CONTROL = 2.6;
// Ground acceleration and deceleration (exponential rates, per second): see movePlayer.
const GROUND = Object.freeze({ accel: 15, decel: 20 });
const SPORE_WINDUP = 0.55;
const SPORE_RECOVERY = 0.55;
const SPORE_RANGE = 8.2;
const SPORE_SPEED = 7.3;
const SPORE_RADIUS = 0.21;
const SPORE_ARM_TIME = 0.12;
// Lobbed spit (over raised ground, or at a suit up on it) falls under this gravity.
const SPORE_GRAVITY = 9;
// The auto-turret is a carbine on a tripod: carbine damage at a third of the Needle Carbine's rate
// of fire, out to 20 m, so a placed turret helps hold an approach without carrying the fight.
export const TURRET_RANGE = TURRET_BASE.range;
export const TURRET_INTERVAL = TURRET_BASE.interval;
export const TURRET_DAMAGE = TURRET_BASE.damage;
const DEFAULT_TURRET_STATS = Object.freeze(turretStats());
// Its slow refreshes on every hit, but it can only interrupt a given pathogen's attack every
// `stagger` seconds (turretStats).
const TURRET_SLOW_TIME = TURRET_BASE.slow;
const TURRET_SLOW_FACTOR = .48;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Counts a gun's pause between shots down by a step. The step that ends it leaves the part it did
// not need as a negative remainder, which the next shot's pause starts from (Math.min(0, cooldown)
// + interval): held down, a gun keeps its rated fire at any frame rate. A step later it is plain
// zero, so letting go or waiting earns nothing.
export const cooled = (cooldown, dt) => cooldown > 0 ? cooldown - dt : 0;

export function chamberRadius(x, z) {
  return Math.hypot(x / RULES.arenaX, z / RULES.arenaZ);
}

function confineToChamber(player, obstacles) {
  const radius = chamberRadius(player.x, player.z);
  if (radius > 1) {
    player.x /= radius;
    player.z /= radius;
  }
  if (obstacles) pushOutOf(player, obstacles);
}

// What client-side prediction moves a suit with (coop-client.mjs): a stand-in Simulation holding
// only what movePlayer reads, from a co-op snapshot: the real methods it calls (confineToArena,
// keepOffNodes) over the snapshot's nodes and pathogens (a Grip Phage holding the suit slows it)
// and the arena's scenery, so the prediction meets what the server does.
const STAND_IN_SCENERY = new Map();
function standInScenery(area) {
  if (!STAND_IN_SCENERY.has(area)) {
    const obstacles = arenaObstacles(area);
    const solids = suitSolids(area, obstacles);
    STAND_IN_SCENERY.set(area, {
      obstacles, suitScenery: suitScenery(area), solids,
      suitWalls: solids.filter(solid => !climbable(solid)).map(solid => [solid.x, solid.z, solid.r]),
    });
  }
  return STAND_IN_SCENERY.get(area);
}
// The scenery a stand-in's shots stop on, worked out once per arena (aim assist asks every frame).
const SHOT_SCENERY = new Map();
export function movementStandIn(state, player = { ...state.player }) {
  standInScenery(state.area);
  const { weapon, valve, organ, organMission } = state;
  return {
    confineToArena: Simulation.prototype.confineToArena, keepOffNodes: Simulation.prototype.keepOffNodes,
    player, weapon, valve, organ, organMission, events: [], clock: state.clock, terrain: terrainFor(state.area),
    area: state.area, nodes: state.nodes ?? [], enemies: state.enemies ?? [], airway: state.airway ?? null, tutorial: null,
    ...STAND_IN_SCENERY.get(state.area),
    ability: state.ability ? { ...state.ability } : undefined,
  };
}

// What a predicted shot is traced with (coop-client.mjs): the pathogens the player sees and the
// snapshot's nodes, valves and boss, behind the same scenery the server's shots stop on.
export function shotStandIn(state, enemies = state.enemies) {
  if (!SHOT_SCENERY.has(state.area)) {
    const { solids } = standInScenery(state.area);
    SHOT_SCENERY.set(state.area, Object.freeze(state.area === 'heart' ? solids.filter(climbable) : solids));
  }
  return {
    enemies: enemies ?? [], nodes: state.nodes ?? [], valve: state.valve ?? null, boss: state.boss ?? null, tutorial: null,
    shotSolids: SHOT_SCENERY.get(state.area),
  };
}

// Moves an actor out of any of the circles [x, z, radius] it stands in.
function pushOutOf(actor, circles) {
  for (let i = 0; i < circles.length; i++) {
    const x = circles[i][0], z = circles[i][1], size = circles[i][2];
    const dx = actor.x - x;
    const dz = actor.z - z;
    const distance = Math.hypot(dx, dz);
    if (distance >= size || distance < 1e-6) continue;
    actor.x = x + dx / distance * size;
    actor.z = z + dz / distance * size;
  }
}

// Whether an actor stands inside an organ hazard's zone (exported for the balance bot).
export function withinHazard(actor, hazard) {
  const dx = actor.x - hazard.x;
  const dz = actor.z - hazard.z;
  return hazard.radius ? Math.hypot(dx, dz) <= hazard.radius
    : Math.abs(dx) <= hazard.width / 2 && Math.abs(dz) <= hazard.depth / 2;
}

function guardFaces(enemy, source) {
  const dx = source.x - enemy.x;
  const dz = source.z - enemy.z;
  return dx * Math.sin(enemy.heading) + dz * Math.cos(enemy.heading) > GUARD_FRONT_THRESHOLD * Math.hypot(dx, dz);
}

// Low scenery bucketed on a coarse floor grid, so overLowScenery tests only the solids near a
// point instead of all of them (the artery has well over a hundred). A cell lists every solid
// whose square footprint reaches within a cell of it, and solidTopAt still applies its own exact
// footprint test, so the answer is the same as testing every solid. Solids are frozen data.
const LOW_SCENERY_CELL = 4;
// Tactical actions in which a pathogen holds off its attack (advanceEnemies), kept out of the
// per-pathogen loop.
const BACILLUS_DEFENSIVE = ['retreat', 'cover', 'regroup', 'protect'];
const DRIFTER_DEFENSIVE = ['retreat', 'cover', 'evade', 'regroup', 'investigate', 'idle'];
const CIRCLING = ['flank', 'strafe'];
const CLIMBS = ['virus', 'spore', 'laser', 'bacillus'];
// Nothing is simply there. A pathogen takes `time` seconds to come in: it squeezes up through the floor
// or out of an opening in the wall, and a soldier or a machine drops in from `height` metres up. It can
// be hit from the first moment, but neither moves nor attacks until it is through. enemy.arriving is the
// time it has left and enemy.way how it comes: 'floor', 'mouth' or 'above' (pathogen-views.mjs draws it).
export const ARRIVAL = Object.freeze({ time: .6, height: 8 });
const DROPS_IN = ['laser', 'rifle'];
// How many viruses are coiling for or darting into a lunge.
function lunging(enemies) {
  let count = 0;
  for (const other of enemies) if (other.action === 'virus-coil' || other.action === 'virus-dash') count++;
  return count;
}
const NO_SOLIDS = Object.freeze([]);
const lowSceneryGrids = new WeakMap();
function lowSceneryGrid(solids) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const spans = solids.map(solid => {
    const span = [Math.floor((solid.x - solid.r) / LOW_SCENERY_CELL) - 1, Math.floor((solid.x + solid.r) / LOW_SCENERY_CELL) + 1,
      Math.floor((solid.z - solid.r) / LOW_SCENERY_CELL) - 1, Math.floor((solid.z + solid.r) / LOW_SCENERY_CELL) + 1];
    x0 = Math.min(x0, span[0]); x1 = Math.max(x1, span[1]); z0 = Math.min(z0, span[2]); z1 = Math.max(z1, span[3]);
    return span;
  });
  const nx = x1 - x0 + 1, nz = z1 - z0 + 1;
  // Anything odd (a non-finite or enormous footprint) keeps the plain list.
  if (!(nx > 0 && nz > 0 && nx * nz <= 1 << 16)) return { count: solids.length, all: solids };
  const cells = new Array(nx * nz).fill(NO_SOLIDS);
  solids.forEach((solid, index) => {
    const [ax, bx, az, bz] = spans[index];
    for (let ix = ax; ix <= bx; ix++) for (let iz = az; iz <= bz; iz++) {
      const cell = (ix - x0) * nz + (iz - z0);
      if (cells[cell] === NO_SOLIDS) cells[cell] = [];
      cells[cell].push(solid);
    }
  });
  return { count: solids.length, x0, z0, nx, nz, cells };
}
function lowSceneryNear(solids, x, z) {
  let grid = lowSceneryGrids.get(solids);
  if (!grid || grid.count !== solids.length) lowSceneryGrids.set(solids, grid = lowSceneryGrid(solids));
  if (grid.all) return grid.all;
  const ix = Math.floor(x / LOW_SCENERY_CELL) - grid.x0, iz = Math.floor(z / LOW_SCENERY_CELL) - grid.z0;
  return ix >= 0 && ix < grid.nx && iz >= 0 && iz < grid.nz ? grid.cells[ix * grid.nz + iz] : NO_SOLIDS;
}

export class Simulation {
  constructor(area = 'artery', {
    tutorial = false, upgrades = [], bossPractice = false, weaponLoadout, weaponMod = 'standard', ai = {}, encounterSeed, boosts = true,
  } = {}) {
    this.organMission = Object.hasOwn(ORGAN_MISSIONS, area) ? ORGAN_MISSIONS[area] : null;
    this.area = this.organMission || area === 'heart' || area === 'junction' ? area : 'artery';
    this.obstacles = arenaObstacles(this.area);
    this.suitScenery = suitScenery(this.area);
    // The same obstacles with height (solids.mjs): suits stand on and climb the low ones, and
    // only the pillars stop them flat.
    this.solids = suitSolids(this.area, this.obstacles);
    this.suitWalls = this.solids.filter(solid => !climbable(solid)).map(solid => [solid.x, solid.z, solid.r]);
    // What stops shots and beams in 3D (the heart's obstacles are its valve sleeves, which keep
    // their own aperture rules).
    this.shotSolids = this.area === 'heart' ? this.solids.filter(climbable) : this.solids;
    // The obstacles that are low scenery (clots, mounds), met in 3D rather than as footprints.
    this.lowObstacles = new Set(this.obstacles.filter((_, index) => climbable(this.solids[index])));
    this.obstacleOf = new Map(this.obstacles.map((obstacle, index) => [this.solids[index], obstacle]));
    // Raised ground (terrain.mjs): the suit stands on it, crawlers go round it.
    this.terrain = terrainFor(this.area);
    this.terrainFootprints = terrainFootprints(this.terrain);
    this.missions = this.organMission?.waves ?? (this.area === 'heart' ? HEART_MISSIONS : this.area === 'junction' ? JUNCTION_MISSIONS : MISSIONS);
    this.hasTutorial = tutorial && this.area === 'artery';
    this.bossPractice = bossPractice && this.area === 'brain';
    // Whether suits are offered boosts (boosts.mjs). Not in practice against one boss.
    this.boostsOn = boosts && !this.bossPractice;
    const activeUpgrades = !this.hasTutorial && Array.isArray(upgrades) ? upgrades : [];
    this.baseMagazineSize = activeUpgrades.includes('deep-magazine') ? FIELD_UPGRADES['deep-magazine'].magazineSize : RULES.magazine;
    this.repairAmount = activeUpgrades.includes('fast-sealer') ? FIELD_UPGRADES['fast-sealer'].repairAmount : REPAIR_PER_CYCLE;
    this.hazardDamageMultiplier = activeUpgrades.includes('insulated-suit') ? FIELD_UPGRADES['insulated-suit'].damageMultiplier : 1;
    this.turretSlowDuration = activeUpgrades.includes('turret-stabilizer') ? FIELD_UPGRADES['turret-stabilizer'].slowDuration : TURRET_SLOW_TIME;
    this.weaponLoadout = Object.freeze(normalizeWeaponLoadout(weaponLoadout ?? legacyWeaponLoadout(weaponMod)));
    this.configuredWeapon = weaponStats(this.weaponLoadout);
    this.aiOptions = ai;
    this.encounterSeed = (encounterSeed ?? ai.seed ?? Math.floor(Math.random() * 4294967296)) >>> 0;
    this.reset();
  }

  setWeaponLoadout(value, suit = this) {
    const previous = suit.weaponLoadout;
    const previousReload = suit.weapon.reloadSeconds;
    suit.weaponLoadout = Object.freeze(normalizeWeaponLoadout(value));
    suit.configuredWeapon = weaponStats(suit.weaponLoadout, boostBuffs(suit.boosts));
    const { player, magazineSize } = suit;
    suit.slotAmmo ??= {};
    if (previous.slot !== suit.weaponLoadout.slot || previous.weapon !== suit.weaponLoadout.weapon) {
      // Each carried weapon keeps its own magazine; a reload in progress is abandoned.
      suit.slotAmmo[previous.slot] = { weapon: previous.weapon, ammo: player.ammo };
      const stored = suit.slotAmmo[suit.weaponLoadout.slot];
      player.ammo = stored?.weapon === suit.weaponLoadout.weapon ? Math.min(stored.ammo, magazineSize) : magazineSize;
      suit.reloading = 0;
      return;
    }
    player.ammo = Math.min(player.ammo, magazineSize);
    if (player.ammo === magazineSize) suit.reloading = 0;
    else if (suit.reloading > 0) suit.reloading *= suit.weapon.reloadSeconds / previousReload;
  }

  // A suit picks one of the cards in front of it (boosts.mjs): it counts for every weapon the suit
  // carries, from now to the end of the mission. A full magazine stays full if it just grew.
  takeBoost(id, suit = this) {
    if (!suit.boostOffer?.includes(id) || suit.boostTaken || this.clock - suit.boostSince < BOOST_BREAK.settle) return false;
    const { player } = suit, full = player.ammo >= suit.magazineSize;
    suit.boosts = [...suit.boosts, id];
    suit.boostTaken = id;
    suit.boostCloses = this.clock + BOOST_BREAK.shown;
    this.setWeaponLoadout(suit.weaponLoadout, suit);
    if (full) player.ammo = suit.magazineSize;
    const { x, y, z } = player;
    // The choice comes in between two steps: the next one sends it out with its own events.
    this.waiting.push({ type: 'boost', stage: 'take', id, x, y, z, ...(player.id != null ? { playerId: player.id } : {}) });
    return true;
  }

  // Opens the cards for every suit. `hold` is a pause made for them at the start of a mission that has
  // no other: its clocks wait (see stepBoosts) until the cards are closed.
  openBoosts(hold = false) {
    if (!this.boostsOn || this.tutorial) return false;
    for (const suit of this.squadSuits()) offerBoosts(this, suit);
    this.boostOpened = this.clock;
    this.boostHold = hold ? BOOST_BREAK.open : 0;
    return true;
  }

  // Alone, nobody else is still loading (see CoopSimulation).
  squadOnItsWay() { return false; }

  closeBoosts() {
    this.boostOpened = null;
    this.boostHold = 0;
    for (const suit of this.squadSuits()) closeOffer(suit);
  }

  // Seconds the cards may still take, wherever the pause they are in comes from.
  get boostRemaining() {
    return this.boostOpened == null ? 0 : this.phase === 'intermission' ? this.intermission : this.boostHold;
  }

  // Shuts each suit's cards a moment after its choice, and the pause once every suit has made one. A
  // suit whose player has dropped holds nobody up.
  stepBoosts(dt) {
    if (this.boostOpened == null) return;
    for (const suit of this.squadSuits()) if (suit.boostTaken && this.clock >= suit.boostCloses) closeOffer(suit);
    const choosing = this.activeSuits().some(suit => suit.boostOffer && !suit.boostTaken);
    if (this.phase === 'intermission') {
      if (!choosing) this.intermission = Math.min(this.intermission, Math.max(BOOST_BREAK.least, BOOST_BREAK.usual - (this.clock - this.boostOpened)));
      return;
    }
    if (!(this.boostHold > 0)) return;
    // Online the cards wait for a squad member still on the loading screen (coop-simulation.mjs).
    const waiting = this.squadOnItsWay();
    if (!choosing && !waiting) this.boostHold = Math.min(this.boostHold, BOOST_BREAK.shown);
    if (!waiting) this.boostHold = Math.max(0, this.boostHold - dt);
    // The junction's surges and the heart's valves and patrols keep their distance from "now".
    this.waveStartedAt += dt;
    this.heldTime += dt;
    if (this.boostHold === 0) this.closeBoosts();
  }

  // Brings out the other carried weapon. It can't fire until the swap finishes.
  swapWeapon(suit = this) {
    if (this.tutorial || suit.repairing) return false;
    this.setWeaponLoadout(loadoutInSlot(suit.weaponLoadout, otherSlot(suit.weaponLoadout.slot)), suit);
    suit.switching = suit.weapon.switchSeconds;
    suit.fireCooldown = Math.max(suit.fireCooldown, suit.switching);
    const event = { type: 'swap', weapon: suit.weaponLoadout.weapon, slot: suit.weaponLoadout.slot };
    if (suit.player.id != null) event.playerId = suit.player.id;
    this.events.push(event);
    return true;
  }

  get switchProgress() {
    return this.switching > 0 ? 1 - this.switching / this.weapon.switchSeconds : 0;
  }

  setWeaponMod(id) {
    const loadout = legacyWeaponLoadout(id, this.weaponLoadout.finish);
    if (!Object.keys(WEAPON_SLOTS).some(slot => loadout[slot] === id)) return false;
    this.setWeaponLoadout({ ...loadout, accent: this.weaponLoadout.accent });
    return true;
  }

  get weapon() {
    return this.tutorial || (this.phase === 'ready' && this.hasTutorial) ? DEFAULT_WEAPON_STATS : this.configuredWeapon;
  }

  get magazineSize() {
    return magazineCapacity(this.weapon, this.baseMagazineSize);
  }

  get reloadProgress() {
    return this.reloading > 0 ? 1 - this.reloading / this.weapon.reloadSeconds : 0;
  }

  get organWave() {
    return this.organMission?.waves[this.wave - 1]?.name ?? null;
  }

  get tissue() {
    return this.nodes.reduce((sum, node) => sum + node.health, 0) / this.nodes.length;
  }

  get turretPlacement() {
    return this.turretPlacementFor(this.player);
  }

  turretPlacementFor(player, suit = this) {
    if ((!suit.turretCharges && !this.canRedeployTurret) || this.tutorial || this.extractionPending ||
      (this.phase !== 'combat' && this.phase !== 'intermission')) return null;
    return this.turretGround(player);
  }

  // The clear ground 2.2 m in front of a suit, or null when it is blocked.
  turretGround(player) {
    const { x, z, yaw } = player;
    const point = { x: x - Math.sin(yaw) * 2.2, y: 0, z: z - Math.cos(yaw) * 2.2 };
    // It stands on raised ground too, but only where its tripod sits level (not across an edge).
    const pieces = this.terrain ?? [];
    // Not on a breathing platform: the tripod needs ground that stays put.
    if (onMovingGround(pieces, point.x, point.z)) return null;
    point.y = groundHeight(pieces, point.x, point.z, this.clock);
    for (const [dx, dz] of [[.7, 0], [-.7, 0], [0, .7], [0, -.7]]) {
      if (Math.abs(groundHeight(pieces, point.x + dx, point.z + dz, this.clock) - point.y) > .2) return null;
    }
    if (chamberRadius(point.x, point.z) > .975) return null;
    if (this.obstacles.some(([x, z, size]) => Math.hypot(point.x - x, point.z - z) < size)) return null;
    // Nor inside a great vessel or the valve's ring, where it could neither be seen nor see out.
    if (this.solids.some(solid => {
      const span = solid.kind === 'tube' && solidSpan(solid, point.x, point.z, .45);
      return span && span[0] < point.y + 1.5 && span[1] > point.y + .15;
    })) return null;
    if (this.nodes.some(node => Math.hypot(point.x - node.x, point.z - node.z) < 1.9)) return null;
    if (this.gash && Math.hypot(point.x - this.gash.x, point.z - this.gash.z) < 1.6) return null;
    // Nor inside what a suit walks up to and stops at (keepOffNodes): a brood nest, which would hide
    // it, or the stomach's valves and lower passage.
    if (this.enemies.some(enemy => enemy.nest && Math.hypot(point.x - enemy.x, point.z - enemy.z) < NEST.solid)) return null;
    if (this.area === 'stomach' && GASTRIC_SOLIDS.some(([x, z, size]) => Math.hypot(point.x - x, point.z - z) < size)) return null;
    return point;
  }

  get junctionWave() {
    return this.area === 'junction' ? this.missions[this.wave - 1] ?? null : null;
  }

  get junctionForecast() {
    return this.area === 'junction' ? this.missions[this.wave] ?? null : null;
  }

  get junctionSurge() {
    if (this.phase === 'intermission' && !this.settling) {
      const surge = this.junctionForecast?.surges[0];
      return surge ? { ...surge, remaining: this.intermission + surge.at } : null;
    }
    if (this.phase !== 'combat') return null;
    const surge = this.junctionWave?.surges[this.junctionSurgeIndex];
    return surge ? { ...surge, remaining: Math.max(0, surge.at - (this.clock - this.waveStartedAt)) + this.boostHold } : null;
  }

  get overtimeForecast() {
    return this.area === 'junction' && !this.overtime ? JUNCTION_OVERTIME : null;
  }

  get canRedeployTurret() {
    return !!this.turret && this.junctionSupply === 'turret' && !this.junctionSupplyLocked &&
      this.phase === 'intermission' && !!this.junctionForecast;
  }

  selectJunctionSupply(choice) {
    if (this.phase !== 'intermission' || !this.junctionForecast || this.junctionSupplyLocked ||
      !['left', 'right', 'ammo'].includes(choice)) return false;
    this.junctionSupply = choice;
    return true;
  }

  chooseExtraction(choice) {
    if (!this.extractionPending || (choice !== 'extract' && choice !== 'stay')) return false;
    this.extractionPending = false;
    this.events = [];
    if (choice === 'extract') {
      this.endMission('won');
    } else {
      // Overtime is a dare: it costs the grade no time.
      this.tally.secured ??= this.clock;
      this.overtime = true;
      this.settling = false;
      this.junctionGashOpened = false;
      this.missions = [...JUNCTION_MISSIONS, JUNCTION_OVERTIME];
      this.waves = this.missions.length;
      this.beginWave();
    }
    return true;
  }

  // One suit meets the waves as written; a squad's are larger (see CoopSimulation).
  reinforce(waves) { return waves; }

  reset() {
    this.ai?.dispose();
    if (this.overtime) this.missions = JUNCTION_MISSIONS;
    this.valve = this.area === 'heart' ? {
      colonyDefeated: false, colonies: 0, colonyTotal: 0, open: 0,
      valves: HEART_VALVES.map(({ id, name, index }) => ({
        id, name, index, phase: 'closed', duration: VALVE_CLOSED_TIME, remaining: VALVE_CLOSED_TIME,
        openness: 0, exposed: false, colonies: 0,
      })),
    } : null;
    this.phase = 'ready';
    this.tutorial = null;
    Object.assign(this, freshBoosts());
    this.boostOpened = null;
    this.boostHold = 0;
    // Time the mission's own clocks have waited for a choice at its start.
    this.heldTime = 0;
    this.configuredWeapon = weaponStats(this.weaponLoadout);
    this.player = {
      x: this.valve ? HEART_ENTRY.x : 0, y: 1.7, z: this.valve ? HEART_ENTRY.z : grow(this.area === 'junction' ? 20 : 26), yaw: 0, pitch: 0,
      health: RULES.health, ammo: this.magazineSize, score: 0, kills: 0, bestChain: 0,
    };
    this.chain = null;
    this.tally = freshTally();
    // Recent harm, and once the mission is lost, what did it.
    this.harm = [];
    this.downfall = null;
    if (this.organMission) [this.player.x, this.player.z] = this.organMission.entry;
    this.nodes = TISSUE_NODES[this.area].map(node => ({ ...node, health: RULES.tissue, underAttack: false }));
    this.objective = this.nodes[0];
    this.failedNode = null;
    this.wave = 0;
    this.waves = this.missions.length;
    this.clock = 0;
    this.score = 0;
    this.kills = 0;
    this.pickups = [];
    this.field = null;
    this.encounter = this.lull = null;
    this.encounterPlan = null;
    this.nextPickupId = 1;
    this.bossArrived = false;
    this.bossTrail = null;
    this.checkpoint = null;
    this.remaining = 0;
    this.repairProgress = 0;
    this.repairing = false;
    this.repairTarget = null;
    this.nearTissue = false;
    this.nearNode = null;
    this.nearGash = false;
    this.nearGastricValve = null;
    this.canRepair = false;
    this.gash = null;
    this.junctionGashOpened = false;
    this.junctionSupply = null;
    this.junctionSupplyLocked = false;
    this.junctionSurgeIndex = 0;
    this.waveStartedAt = 0;
    this.reinforcement = null;
    this.intermission = 0;
    this.settling = false;
    this.extractionPending = false;
    this.overtime = false;
    this.overtimeBonus = 0;
    this.outro = null;
    this.reloading = 0;
    this.fireCooldown = 0;
    this.reloadHeld = false;
    this.switching = 0;
    this.slotAmmo = {};
    this.rockets = [];
    this.spawnIndex = 0;
    this.spawnCountdown = 0;
    this.nextEnemyId = 1;
    this.enemies = [];
    this.nextProjectileId = 1;
    this.projectiles = [];
    this.throwables = [];
    // The suit's nano companion: a turret to place once, or a medic drone that follows it.
    this.companion = companionOf(this);
    this.turretCharges = this.companion === 'turret' ? 1 : 0;
    this.turret = null;
    this.drone = createDrone(this, this);
    this.patrolIndex = 0;
    this.colony = null;
    this.spewed = new Set();
    this.events = [];
    this.waiting = [];
    this.organCycle = 0;
    this.organNextDamage = 0;
    this.nanonautCover = null;
    this.boss = null;
    this.finale = null;
    this.airway = null;
    this.gastric = this.area === 'stomach' ? createGastric() : null;
    this.organ = this.organMission ? this.createOrganPhase('recovery') : null;
    this.ai = new AIWorld(this, this.aiOptions);
  }

  // checkpoint: resume at the start of a wave recorded by an earlier run of this mission
  // (see captureCheckpoint) instead of from the beginning.
  start(checkpoint = null) {
    this.reset();
    if (checkpoint) {
      this.restoreCheckpoint(checkpoint);
      return;
    }
    if (this.bossPractice) this.wave = this.missions.findIndex(mission => mission.boss);
    this.beginWave();
    // Neither mission has a break of its own to choose in: the heart is one long wave, and the
    // junction's breaks go to its own support options.
    if (this.valve || this.area === 'junction') this.openBoosts(true);
    if (this.valve) {
      this.startHeart();
      return;
    }
    if (this.hasTutorial) {
      this.tutorial = 'observe';
      this.player.z = this.objective.z + 10.5;
      const attacker = this.createEnemy('bacillus', this.objective.x - 3.25, this.objective.z + 5.6, this.objective);
      attacker.tutorial = true;
      attacker.health = attacker.maxHealth = TUTORIAL_ATTACKER_HEALTH;
      this.enemies.push(attacker);
      this.spawnIndex = 1;
    }
  }

  beginWave() {
    this.closeBoosts();
    this.checkpoint = this.captureCheckpoint();
    this.wave += 1;
    this.phase = 'combat';
    this.intermission = 0;
    this.spawnIndex = 0;
    this.junctionSurgeIndex = 0;
    this.outro = null;
    this.waveStartedAt = this.clock;
    if (this.organ) {
      this.organCycle = this.wave - 1;
      this.organ = this.createOrganPhase('recovery');
    }
    this.spawnCountdown = this.wave === 1 ? 0.8 : 0.65;
    const mission = this.missions[this.wave - 1];
    if (mission.boss) createBrainBoss(this);
    this.remaining = mission.boss ? 1 : (mission.arrivals ?? mission.species).length;
    planFieldObjectives(this);
    planEncounters(this);
    this.applyJunctionSupply();
    for (const suit of this.activeSuits()) restockThrowables(suit);
    this.events.push({ type: 'wave', wave: this.wave, stage: 'start' });
  }

  applyJunctionSupply() {
    const choice = this.junctionSupply;
    const movedTurret = this.junctionSupplyLocked;
    this.junctionSupply = null;
    this.junctionSupplyLocked = false;
    this.reinforcement = null;
    if (choice === 'ammo') {
      for (const suit of this.activeSuits()) {
        suit.player.ammo = suit.magazineSize;
        suit.reloading = 0;
      }
      this.events.push({ type: 'junctionSupply', choice });
    } else if (choice === 'left' || choice === 'right') {
      this.reinforcement = { branch: choice, remaining: REINFORCEMENT_TIME, duration: REINFORCEMENT_TIME, started: false };
      this.events.push({ type: 'junctionSupply', choice, ...JUNCTION_INLETS[choice] });
    } else if (movedTurret) {
      this.events.push({ type: 'junctionSupply', choice });
    }
  }

  clearWave() {
    this.encounter = this.lull = null;
    this.encounterPlan = null;
    this.projectiles.length = 0;
    this.pickups = [];
    this.reinforcement = null;
    this.score += 250 * this.wave;
    this.events.push({ type: 'wave', wave: this.wave, stage: 'clear' });
    if (this.wave === this.waves) {
      if (this.area === 'junction') {
        this.settling = true;
        this.phase = 'intermission';
        this.intermission = JUNCTION_REPAIR_TIME;
      } else if (this.area === 'lungs') {
        this.startAirwayObjective();
      } else {
        this.endMission('won');
      }
      return;
    }
    this.phase = 'intermission';
    if (this.organ) {
      this.organCycle = this.wave;
      this.organ = this.createOrganPhase('recovery');
    }
    const junction = this.area === 'junction';
    this.intermission = junction ? JUNCTION_BREAK_TIME : INTERMISSION_TIME;
    this.restoreSuitHealthAfterWave(junction ? 12 : 18);
    if (!junction && this.openBoosts()) this.intermission = BOOST_BREAK.open;
    else if (this.gastric) startGastric(this);
  }

  // Everything a retry needs to resume at the start of the wave about to begin (or of the
  // lungs' final airway objective): what carries from wave to wave. Pathogens, shots and the
  // suits' positions start fresh. Plain data, so the co-op server can keep it between matches.
  captureCheckpoint(stage = 'wave') {
    return {
      stage,
      wave: stage === 'airway' ? this.wave : this.wave + 1,
      clock: this.clock,
      encounterSeed: this.encounterSeed,
      score: this.score,
      kills: this.kills,
      tally: { ...this.tally },
      nodes: Object.fromEntries(this.nodes.map(node => [node.id, node.health])),
      suits: this.squadSuits().map(({ player, turret, turretCharges, boosts, lastBoostOffer }) => ({
        id: player.id ?? null, health: player.health, score: player.score ?? 0, kills: player.kills ?? 0, bestChain: player.bestChain ?? 0,
        boosts: [...boosts], lastBoostOffer: lastBoostOffer && [...lastBoostOffer],
        turretCharges, turret: turret ? { x: turret.x, y: turret.y, z: turret.z, yaw: turret.yaw, pitch: turret.pitch, build: turret.build } : null,
      })),
      turretCharges: this.turretCharges,
      turret: this.turret ? { x: this.turret.x, y: this.turret.y, z: this.turret.z, yaw: this.turret.yaw, pitch: this.turret.pitch, build: this.turret.build } : null,
      junctionSupply: this.junctionSupply,
      junctionSupplyLocked: this.junctionSupplyLocked,
      overtime: this.overtime,
      hazard: !!this.organ,
      gastric: this.gastric ? structuredClone(this.gastric) : null,
    };
  }

  restoreCheckpoint(checkpoint) {
    if (Number.isInteger(checkpoint.encounterSeed)) this.encounterSeed = checkpoint.encounterSeed >>> 0;
    this.clock = checkpoint.clock;
    this.score = checkpoint.score;
    this.kills = checkpoint.kills;
    // A retry is a suit lost, whatever ended the attempt.
    this.tally = knownTally(checkpoint.tally);
    this.tally.downs += 1;
    for (const node of this.nodes) node.health = checkpoint.nodes[node.id] ?? node.health;
    this.turretCharges = checkpoint.turretCharges;
    // The turret keeps the build it was placed with (older checkpoints fall back to the loadout's).
    const turretBuild = normalizeTurretBuild(checkpoint.turret?.build ?? this.weaponLoadout?.arsenal?.turret);
    this.turret = checkpoint.turret ? { ...checkpoint.turret, build: turretBuild, stats: turretStats(turretBuild), cooldown: .6, targetId: null } : null;
    this.throwables = [];
    for (const suit of this.activeSuits()) restockThrowables(suit);
    this.junctionSupply = checkpoint.junctionSupply;
    this.junctionSupplyLocked = checkpoint.junctionSupplyLocked;
    if (checkpoint.overtime) {
      this.overtime = true;
      this.missions = [...JUNCTION_MISSIONS, JUNCTION_OVERTIME];
      this.waves = this.missions.length;
    }
    if (checkpoint.gastric) this.gastric = structuredClone(checkpoint.gastric);
    if (!checkpoint.hazard) this.organ = null;
    this.restoreSuits(checkpoint.suits);
    if (checkpoint.stage === 'airway') {
      this.wave = this.waves;
      this.phase = 'combat';
      // The last wave is already beaten: its roster and its boss have come and gone, so the mission
      // can end once the airway and what it sends are dealt with.
      const { arrivals, species } = this.missions[this.wave - 1];
      this.spawnIndex = (arrivals ?? species).length;
      this.bossArrived = true;
      this.startAirwayObjective();
    } else {
      this.wave = checkpoint.wave - 1;
      this.beginWave();
    }
    if (this.gastric) shapeGastricHazard(this);
    this.events.push({ type: 'checkpoint', stage: 'restored', wave: checkpoint.wave, airway: checkpoint.stage === 'airway' });
  }

  // A suit brought back at a checkpoint has at least half its integrity, so a retry is not lost
  // before it starts. Score and kills are as they were.
  restoreSuits(saved = []) {
    this.squadSuits().forEach((suit, index) => {
      const { player } = suit;
      const record = saved.find(entry => entry.id !== null && entry.id === (player.id ?? null)) ?? (player.id == null ? saved[index] : null);
      if (!record) return;
      player.health = Math.max(RULES.health / 2, record.health);
      player.score = record.score;
      player.kills = record.kills;
      player.bestChain = record.bestChain ?? 0;
      // Boosts earned up to here come back with it (checkpoints from before there were any have none).
      suit.boosts = knownBoosts(record.boosts);
      suit.lastBoostOffer = knownBoosts(record.lastBoostOffer);
      if (suit.boosts.length) {
        this.setWeaponLoadout(suit.weaponLoadout, suit);
        player.ammo = suit.magazineSize;
      }
      // Each suit's own turret comes back where it stood (solo keeps its copy on the mission too).
      if (Number.isFinite(record.turretCharges)) suit.turretCharges = record.turretCharges;
      if (record.turret !== undefined && player.id != null) {
        const build = normalizeTurretBuild(record.turret?.build ?? suit.weaponLoadout?.arsenal?.turret);
        suit.turret = record.turret ? { ...record.turret, ownerId: player.id, build, stats: turretStats(build), cooldown: .6, targetId: null } : null;
      }
    });
  }

  // Holds the wave open for a short countdown after the last pathogen dies, then runs finish().
  advanceOutro(dt, ready, finish) {
    if (!ready) {
      this.outro = null;
      return;
    }
    if (!this.outro) {
      this.outro = { remaining: WAVE_OUTRO_TIME, duration: WAVE_OUTRO_TIME, final: this.wave >= this.waves };
      this.events.push({ type: 'outro', stage: 'start', wave: this.wave, final: this.outro.final });
      return;
    }
    this.outro.remaining = Math.max(0, this.outro.remaining - dt);
    if (this.outro.remaining > 1e-9) return;
    this.outro = null;
    finish();
  }

  restoreSuitHealthAfterWave(health, player = this.player) {
    player.health = Math.min(RULES.health, player.health + health);
  }

  endMission(outcome, reason) {
    this.encounter = this.lull = null;
    this.encounterPlan = null;
    if (outcome === 'won' && this.overtime && !this.overtimeBonus) {
      this.overtimeBonus = JUNCTION_OVERTIME.bonus;
      this.score += this.overtimeBonus;
    }
    if (outcome === 'lost') this.downfall = causeOfLoss(this.harm, this.failedNode?.id ?? null, this.clock);
    this.phase = outcome;
    this.projectiles.length = 0;
    this.events.push({ type: 'mission', outcome, reason, nodeId: this.failedNode?.id });
  }

  // Builds the routes this arena's pathogens will ask for (tactical-ai.mjs, boss-tactics.mjs),
  // which every later mission here reuses. The loading screen and the co-op server call it, so no
  // fight stops to work them out.
  prepareRoutes() {
    const boss = LEVEL_BOSSES[this.area];
    if (boss) bossNavigation(this, boss.radius);
    return [this.ai.groundNavigation, this.ai.airNavigation];
  }

  activeSuits() {
    return [this];
  }

  // Every suit in the squad, including any whose player has dropped and may rejoin.
  squadSuits() {
    return this.activeSuits();
  }

  moveSuits(dt, input) {
    this.movePlayer(dt, input);
    if (this.organ?.phase === 'active') this.applyOrganHazard(dt);
  }

  actSuits(dt, input) {
    if (input.deploy) this.useCompanion();
    this.carryTurret(!!input.carry);
    useMelee(this, this, input, dt);
    throwItems(this, this, input, dt);
    boostDash(this, this);
    const repairing = this.updateRepair(dt, input.repair);
    this.updateRifle(dt, input, repairing);
  }

  updateSuitStatus() {}

  suitsDefeated() {
    return this.player.health === 0;
  }

  step(dt, input = {}) {
    this.events = this.waiting;
    this.waiting = [];
    if (this.extractionPending || (this.phase !== 'combat' && this.phase !== 'intermission')) return;
    dt = clamp(dt, 0, 0.1);
    this.clock += dt;
    this.stepBoosts(dt);
    for (const node of this.nodes) node.underAttack = false;
    if (this.valve) {
      this.updateValves();
      this.advanceColonies(dt);
      this.spawnHeartPatrol();
    }
    if (this.boss) stepBrainBoss(this, dt);
    else if (this.organ) this.updateOrgan(dt);
    this.stepFinale(dt);
    this.moveSuits(dt, input);
    if (this.gash) {
      this.damageNode(this.gash.node, this.gash.drainPerSecond * dt);
    }
    if (this.failedNode) {
      this.endMission('lost', 'tissue');
      return;
    }
    this.updateSuitStatus();
    if ((this.organ || this.gastric) && this.suitsDefeated()) {
      this.endMission('lost', 'suit');
      return;
    }
    this.actSuits(dt, input);
    this.updateTurret(dt);
    stepDrones(this, dt);
    updateThrowables(this, dt);

    if (this.valve) {
      this.advanceEnemies(dt);
      this.advanceProjectiles(dt);
      this.updateSuitStatus();
      this.remaining = this.enemies.length + Math.max(0, HEART_PATROL.length - this.patrolIndex);
      this.settling = this.valve.colonyDefeated;
      if (this.failedNode) this.endMission('lost', 'tissue');
      else if (this.suitsDefeated()) this.endMission('lost', 'suit');
      else {
        this.advanceOutro(dt, this.settling && this.remaining === 0 && this.projectiles.length === 0 && this.tissue === RULES.tissue, () => {
          this.score += 250;
          this.endMission('won');
        });
      }
      return;
    }

    if (this.tutorial) {
      this.advanceEnemies(dt);
      this.remaining = this.missions[0].species.length - this.spawnIndex + this.enemies.length;
      if (this.tutorial === 'repair' && this.tissue === RULES.tissue) {
        this.tutorial = null;
        this.player.ammo = this.magazineSize;
        this.reloading = 0;
        this.spawnCountdown = 1.35;
        // The lesson costs the grade no time.
        this.tally.from = this.clock;
        this.events.push({ type: 'tutorial', stage: 'complete' });
      }
      return;
    }

    // The stomach goes on into its next stage without a break; it gets one while there are cards to choose.
    if (this.phase === 'intermission' && (!this.gastric || this.boostOpened != null)) {
      if (this.settling && this.gash) return;
      if (this.settling && this.tissue === RULES.tissue) {
        this.intermission = Math.min(this.intermission, JUNCTION_EXTRACT_DELAY);
      }
      this.intermission = Math.max(0, this.intermission - dt);
      if (this.intermission === 0) {
        if (this.gastric) {
          this.closeBoosts();
          this.intermission = INTERMISSION_TIME;
          startGastric(this);
        } else if (!this.settling) this.beginWave();
        else if (this.overtime) this.endMission('won');
        else this.openExtractionChoice();
      }
      return;
    }

    if (this.gastric && this.gastric.stage !== 'flooded') advanceGastric(this, dt);
    const mission = this.missions[this.wave - 1];
    if (this.reinforcement?.started) {
      this.reinforcement.remaining = Math.max(0, this.reinforcement.remaining - dt);
      if (this.reinforcement.remaining === 0) this.reinforcement = null;
    }
    if (this.airway) {
      this.advanceAirwayAttacks();
    } else if (mission.arrivals) {
      const elapsed = this.clock - this.waveStartedAt;
      let arrival = mission.arrivals[this.spawnIndex];
      while (arrival && arrival.at <= elapsed + 1e-9) {
        this.spawnJunctionEnemy(arrival);
        arrival = mission.arrivals[this.spawnIndex];
      }
    } else if (this.phase === 'combat') {
      if (!stepEncounters(this, dt)) {
        this.spawnCountdown -= dt;
        if (this.spawnIndex < mission.species.length && this.spawnCountdown <= 0) {
          this.spawn(mission.species[this.spawnIndex]);
          this.spawnCountdown += mission.cadence * WAVE_CADENCE;
        }
      }
      stepFieldObjectives(this, dt, ARENA);
    }
    if (this.phase === 'combat' && !this.airway) stepBossArrival(this);
    this.advanceEnemies(dt);
    this.advanceProjectiles(dt);
    this.updateSuitStatus();
    this.remaining = (mission.arrivals ?? mission.species).length - this.spawnIndex + this.enemies.length +
      pendingGastricEnemies(this.gastric) +
      Number(!!this.boss && this.boss.state !== 'defeated') + Number((this.finale?.pending ?? 0) > 0);

    if (this.failedNode) {
      this.endMission('lost', 'tissue');
    } else if (this.suitsDefeated()) {
      this.endMission('lost', 'suit');
    } else if (this.airway) {
      this.advanceAirwayObjective(dt);
    } else if (this.phase === 'combat') {
      this.advanceOutro(dt, this.remaining === 0 && this.projectiles.length === 0 && !(this.boss?.remaining > 0), () => this.clearWave());
    }
  }

  // The finale's second act: once the Mega Virus has collapsed, the Mega Nano Bot descends. What is
  // left of the first boss is an antibody cache for each suit, under where it hung, so the second is
  // not fought on whatever integrity the first one spared.
  stepFinale(dt) {
    if (this.area !== 'brain' || !this.boss) return;
    if (!this.finale && this.boss.state === 'defeated') {
      this.finale = { pending: FINALE_DELAY };
      const suits = Math.max(1, this.activeSuits().length);
      for (let i = 0; i < suits; i++) dropCache(this, FINALE_CACHE.x + (i - (suits - 1) / 2) * FINALE_CACHE.apart, FINALE_CACHE.z);
      this.events.push({ type: 'levelBoss', stage: 'incoming', boss: NANOBOT.id, name: NANOBOT.name, x: 0, y: NANOBOT.y, z: 0 });
    }
    if (!(this.finale?.pending > 0)) return;
    this.finale.pending = Math.max(0, this.finale.pending - dt);
    if (this.finale.pending === 0) spawnLevelBoss(this, NANOBOT);
  }

  startAirwayObjective() {
    const { recovery, warning, active } = this.organMission.hazard;
    const duration = recovery + warning + active;
    this.checkpoint = this.captureCheckpoint('airway');
    this.airway = {
      state: 'reopen', duration, remaining: duration, sealPoints: AIRWAY_SEAL_POINTS,
      minimumIntegrity: AIRWAY_MINIMUM_INTEGRITY, exhaled: false, incoming: null,
      ports: this.nodes.map((node, index) => ({
        nodeId: node.id, name: index === 0 ? 'Left bronchus' : 'Right bronchus', open: false, progress: 0,
      })),
      arrivals: AIRWAY_ATTACKS.map((attack, index) => ({
        ...attack, at: index === 0 ? this.clock + attack.delay : null, warned: false, spawned: false,
      })),
    };
    this.events.push({ type: 'airway', stage: 'start' });
  }

  emitAirwayPort(stage, lane) {
    const { name, nodeId } = this.airway.ports[lane];
    const { x, y, z } = this.nodes[lane];
    this.events.push({ type: 'airway', stage, nodeId, name, x, y, z });
  }

  sealAirwayPort(node) {
    const port = this.airway?.ports.find(item => item.nodeId === node.id);
    if (!port || port.open) return;
    port.progress = Math.min(1, port.progress + this.repairAmount / this.airway.sealPoints);
    if (port.progress === 1 && node.health >= this.airway.minimumIntegrity) {
      port.open = true;
      this.emitAirwayPort('opened', this.nodes.indexOf(node));
    }
  }

  advanceAirwayAttacks() {
    const { airway, clock } = this;
    airway.incoming = null;
    for (const attack of airway.arrivals) {
      if (attack.at === null || attack.spawned) continue;
      const remaining = attack.at - clock;
      if (remaining <= AIRWAY_ATTACK_WARNING && !attack.warned) {
        attack.warned = true;
        this.emitAirwayPort('incoming', attack.lane);
      }
      if (remaining <= 0) {
        attack.spawned = true;
        const node = this.nodes[attack.lane];
        const direction = Math.sign(node.x);
        for (const [index, type] of attack.species.entries()) {
          this.arrive(this.createEnemy(type, node.x + direction * (3.5 + index), node.z - 12 + index * 2, node));
        }
        this.emitAirwayPort('reinforcements', attack.lane);
      } else if (attack.warned && (!airway.incoming || remaining < airway.incoming.remaining)) {
        const { nodeId, name } = airway.ports[attack.lane];
        airway.incoming = { remaining, nodeIds: [nodeId], names: [name] };
      }
    }
  }

  advanceAirwayObjective(dt = 0) {
    const { airway } = this;
    for (const [lane, port] of airway.ports.entries()) {
      if (port.open && this.nodes[lane].health < airway.minimumIntegrity) {
        port.open = false;
        port.progress = 0;
        this.emitAirwayPort('blocked', lane);
      }
    }
    if (airway.ports.some(port => !port.open)) {
      airway.state = 'reopen';
      airway.remaining = airway.duration;
      return;
    }
    if (airway.state === 'reopen') {
      airway.state = 'holding';
      airway.exhaled = false;
      this.organ = this.createOrganPhase('recovery');
      for (const attack of airway.arrivals) {
        if (attack.at === null) attack.at = this.clock + attack.delay;
      }
      this.events.push({ type: 'airway', stage: 'hold' });
    } else if (airway.state === 'holding') {
      const { phase, remaining } = this.organ;
      const { warning, active } = this.organMission.hazard;
      if (phase === 'active') airway.exhaled = true;
      if (phase === 'recovery' && airway.exhaled) {
        airway.state = 'secured';
        airway.remaining = 0;
        this.events.push({ type: 'airway', stage: 'secured' });
      } else {
        airway.remaining = remaining + (phase === 'recovery' ? warning + active : phase === 'warning' ? active : 0);
      }
    }
    if (airway.state === 'secured') {
      this.advanceOutro(dt, this.remaining === 0 && this.projectiles.length === 0, () => {
        this.score += 600;
        this.endMission('won');
      });
    }
  }

  openExtractionChoice() {
    this.extractionPending = true;
    this.canRepair = false;
    this.repairProgress = 0;
    this.repairTarget = null;
    if (this.repairing) {
      this.repairing = false;
      this.events.push({ type: 'repairStop' });
    }
    this.events.push({ type: 'extraction', stage: 'ready' });
  }

  createOrganPhase(phase) {
    const { hazard } = this.organMission;
    const node = hazard.alternateNodes ? this.nodes[this.organCycle % this.nodes.length] : null;
    const stop = hazard.patrol?.[this.organCycle % hazard.patrol.length];
    const target = node ? ' · ' + node.name : stop ? ' · ' + stop[2] : '';
    return {
      phase,
      label: phase === 'recovery' ? hazard.name + ' incoming' : hazard.name + target,
      detail: phase === 'active' ? hazard.effect : hazard.instruction + (phase === 'recovery' ? target : ''),
      remaining: hazard[phase],
      x: node?.x ?? stop?.[0] ?? hazard.x,
      z: node?.z ?? stop?.[1] ?? hazard.z,
      nodeId: node?.id ?? null,
      repairBlocked: phase === 'active' && Boolean(hazard.repairBlocked),
      width: hazard.width,
      depth: hazard.depth,
      radius: hazard.radius,
    };
  }

  updateOrgan(dt) {
    if (this.phase !== 'combat' && (!this.gastric || this.boostOpened != null)) {
      this.organ.remaining = this.intermission + this.organMission.hazard.recovery;
      return;
    }
    let state = this.organ;
    state.remaining = Math.max(0, state.remaining - dt);
    if (state.remaining <= 1e-9) {
      if (state.phase === 'active') this.organCycle += 1;
      const next = state.phase === 'recovery' ? 'warning' : state.phase === 'warning' ? 'active' : 'recovery';
      state = this.organ = this.createOrganPhase(next);
      shapeGastricHazard(this);
      for (const suit of this.activeSuits()) suit.organNextDamage = this.clock;
      this.events.push({ type: 'organ', stage: next, area: this.area, x: state.x, y: .8, z: state.z });
    }
    const { hazard } = this.organMission;
    if (state.phase === 'active' && hazard.endZ !== undefined) {
      state.z = hazard.z + (hazard.endZ - hazard.z) * (1 - state.remaining / hazard.active);
    }
    if (state.phase === 'active' && hazard.endX !== undefined) {
      const direction = this.organCycle % 2 ? -1 : 1;
      state.x = direction * (hazard.x + (hazard.endX - hazard.x) * (1 - state.remaining / hazard.active));
    }
    if (state.phase === 'active' && hazard.engulf) this.engulfPathogens(dt, state, hazard.engulf);
  }

  // Patrolling immune cells digest any pathogen caught inside the hazard zone.
  engulfPathogens(dt, zone, damagePerSecond) {
    for (const enemy of [...this.enemies]) {
      if (enemy.type === 'colony' || enemy.hidden || !withinHazard(enemy, zone)) continue;
      enemy.health -= damagePerSecond * dt;
      if (enemy.health <= 0) {
        enemy.health = .001;
        this.hitEnemy(enemy, 1, false, { x: enemy.x, y: enemy.y, z: enemy.z }, 'immune');
      }
    }
  }

  applyOrganHazard(dt, suit = this) {
    const { player } = suit;
    const { organ } = this;
    if (!withinHazard(player, organ)) return;
    // High enough on raised ground, the acid, contraction or squeeze passes beneath the suit.
    const clearance = HAZARD_CLEARANCE[this.area];
    if (clearance != null && (player.feet ?? 0) >= clearance) return;
    const { push, pushX, damage } = this.organMission.hazard;
    if (push) {
      player.z += push * dt;
      this.confineToArena(player, true);
    }
    if (pushX) {
      player.x += Math.sign(player.x - organ.x || 1) * pushX * dt;
      this.confineToArena(player, true);
    }
    if (damage && this.clock >= suit.organNextDamage) {
      suit.organNextDamage = this.clock + .65;
      const insulated = this.area === 'stomach' || this.area === 'intestines' || this.area === 'colon';
      this.damageTarget(player, 'player', insulated ? damage * this.hazardDamageMultiplier : damage, player, player.id);
    }
  }

  // Roots three colonies behind each valve and leaves every wound part-torn, so the squad has
  // somewhere to be from the first second.
  startHeart() {
    for (const node of this.nodes) node.health = RULES.tissue - REPAIR_PER_CYCLE;
    for (const valve of HEART_VALVES) {
      const node = this.nodes[valve.index];
      valve.colonies.forEach((spot, index) => {
        const colony = this.createEnemy('colony', spot.x, spot.z, node);
        colony.valveIndex = valve.index;
        // Each colony faces out through the mouth and keeps its own rhythm.
        colony.heading = Math.atan2(valve.x - spot.x, valve.z - spot.z);
        colony.attackCooldown = .5 + index * .38;
        colony.shots = index;
        this.enemies.push(colony);
      });
    }
    this.colony = this.enemies.find(enemy => enemy.type === 'colony') ?? null;
    this.countColonies();
  }

  countColonies() {
    const { valve } = this;
    for (const state of valve.valves) state.colonies = 0;
    let total = 0;
    for (const enemy of this.enemies) {
      if (enemy.type !== 'colony') continue;
      valve.valves[enemy.valveIndex].colonies += 1;
      total += 1;
    }
    valve.colonies = total;
    valve.colonyTotal = Math.max(valve.colonyTotal, total);
    valve.colonyDefeated = total === 0;
    this.colony = this.enemies.find(enemy => enemy.type === 'colony') ?? null;
  }

  // Whether a colony sits behind a valve that is open far enough to shoot through.
  colonyExposed(enemy) {
    return enemy.type !== 'colony' || !!this.valve?.valves[enemy.valveIndex]?.exposed;
  }

  // Whether blast damage at `point` is kept off this pathogen by the valve it hides behind.
  shielded(enemy, point) {
    return enemy.type === 'colony' && !insideSleeve(HEART_VALVES[enemy.valveIndex], point);
  }

  updateValves() {
    let open = 0;
    for (const valve of this.valve.valves) {
      const layout = HEART_VALVES[valve.index];
      const { open: opened, elapsed, remaining, duration } = valveBeat(layout, this.clock - this.heldTime);
      const phase = opened ? 'open' : 'closed';
      const transition = opened ? clamp(Math.min(elapsed, remaining) / VALVE_LEAFLET_TIME, 0, 1) : 0;
      valve.remaining = remaining;
      valve.duration = duration;
      valve.openness = transition * transition * (3 - 2 * transition);
      valve.exposed = opened && valve.openness >= .72;
      if (opened) open += 1;
      if (phase === valve.phase) continue;
      valve.phase = phase;
      this.events.push({ type: 'valve', stage: phase, valveId: valve.id, x: layout.x, y: VALVE_CENTER_Y, z: layout.z });
      if (opened && valve.colonies > 0) this.spewSpore(layout);
    }
    this.valve.open = open;
  }

  // An opening valve with living colonies behind it spews a spore out into the chamber.
  spewSpore(layout) {
    for (const id of this.spewed) if (!this.enemies.some(enemy => enemy.id === id)) this.spewed.delete(id);
    if (this.spewed.size >= VALVE_SPEW_LIMIT) return;
    const node = this.nodes[layout.index];
    const spore = this.createEnemy('spore', layout.x - layout.ox * 2.6, layout.z - layout.oz * 2.6, node);
    this.spewed.add(spore.id);
    this.arrive(spore, 'mouth');
    this.events.push({ type: 'valve', stage: 'spew', valveId: layout.id, x: spore.x, y: VALVE_CENTER_Y, z: spore.z });
  }

  advanceColonies(dt) {
    for (const colony of this.enemies) {
      if (colony.type !== 'colony') continue;
      const valve = this.valve.valves[colony.valveIndex];
      colony.attackingTissue = valve.exposed;
      if (!valve.exposed) {
        // A closing valve smothers a spit before it leaves.
        if (colony.charging) this.attackEvent(colony, 'cancel', 'tissue');
        colony.charging = false;
        colony.warning = '';
        colony.attackCooldown = Math.max(colony.attackCooldown, .35 + (colony.shots % 3) * .3);
        this.setEnemyAction(colony, 'idle');
        continue;
      }
      colony.node.underAttack = true;
      colony.attackCooldown = Math.max(0, colony.attackCooldown - dt);
      if (colony.attackCooldown <= COLONY_WINDUP && !colony.charging) {
        colony.charging = true;
        colony.warning = 'COLONY SPIT · FIRE THROUGH THE OPEN VALVE';
        this.setEnemyAction(colony, 'windup');
        this.attackEvent(colony, 'windup', 'tissue');
      }
      if (colony.attackCooldown > 0) continue;
      colony.charging = false;
      colony.warning = '';
      colony.attackCooldown = SPECIES.colony.period * (.85 + .1 * (colony.shots % 4));
      this.setEnemyAction(colony, 'idle');
      this.colonySpit(colony, valve);
    }
  }

  // Spits a glob out through the aperture: at a suit standing in front of the valve every other
  // time if one is in reach and in line, otherwise at the wound in front of it.
  colonySpit(colony, valve) {
    const layout = HEART_VALVES[colony.valveIndex];
    const muzzle = { x: colony.x, y: colony.y + .7, z: colony.z };
    const aperture = apertureRadius(valve.openness) * .95;
    const through = point => {
      const from = valveFrame(layout, muzzle.x, muzzle.z);
      const to = valveFrame(layout, point.x, point.z);
      if (to.u > -.5) return false;
      const t = from.u / (from.u - to.u);
      const y = muzzle.y + (point.y - muzzle.y) * t;
      return Math.hypot(from.v + (to.v - from.v) * t, y - VALVE_CENTER_Y) <= aperture;
    };
    colony.shots += 1;
    let target = 'tissue';
    let aim = { x: colony.node.x, y: colony.node.y + .2, z: colony.node.z };
    let playerId = null;
    if (colony.shots % 2 === 0) {
      let best = COLONY_SUIT_RANGE;
      for (const { player } of this.activeSuits()) {
        if (player.health <= 0 || player.downed) continue;
        const point = { x: player.x, y: player.y - .25, z: player.z };
        const distance = Math.hypot(point.x - layout.x, point.z - layout.z);
        if (distance < best && through(point)) {
          best = distance;
          target = 'player';
          aim = point;
          playerId = player.id ?? null;
        }
      }
    }
    if (target === 'tissue' && !through(aim)) return;
    const dx = aim.x - muzzle.x;
    const dy = aim.y - muzzle.y;
    const dz = aim.z - muzzle.z;
    const distance = Math.hypot(dx, dy, dz);
    const scale = COLONY_SPIT_SPEED / Math.max(.01, distance);
    this.projectiles.push({
      id: this.nextProjectileId++, owner: colony, colony: true,
      target, targetPlayerId: playerId, targetNodeId: colony.nodeId,
      ...muzzle, vx: dx * scale, vy: dy * scale, vz: dz * scale, radius: COLONY_SPIT_RADIUS,
      arming: SPORE_ARM_TIME, lifetime: distance / COLONY_SPIT_SPEED + .45,
    });
    colony.actionPlayerId = playerId;
    this.attackEvent(colony, 'release', target, muzzle, playerId);
  }

  spawnHeartPatrol() {
    if (this.patrolIndex >= HEART_PATROL.length || this.clock - this.heldTime < 2.3 + this.patrolIndex * HEART_PATROL_PACE) return;
    const index = this.patrolIndex++;
    // Patrols rotate round the four wounds, each from a quarter that is not right beside it.
    const node = this.nodes[index % this.nodes.length];
    const entries = [...HEART_PATROL_ENTRIES].sort((a, b) =>
      Math.hypot(b.x - node.x, b.z - node.z) - Math.hypot(a.x - node.x, a.z - node.z));
    const entry = entries[Math.floor(index / this.nodes.length) % 3];
    this.arrive(this.createEnemy(HEART_PATROL[index], entry.x, entry.z, node));
  }

  movePlayer(dt, input, suit = this) {
    const { player, weapon } = suit;
    const sensitivity = input.aim ? TURN_SENSITIVITY * weapon.aimSensitivity : TURN_SENSITIVITY;
    player.yaw -= (input.lookX || 0) * sensitivity;
    player.pitch = clamp(player.pitch - (input.lookY || 0) * sensitivity, -1.46, 1.46);

    // A dash carries the suit on its own; it still cannot pass through scenery.
    const fromX = player.x;
    const fromZ = player.z;
    player.sprinting = player.tacSprint = false;
    if (moveAbilities(this, suit, input, dt)) {
      // A slide, dash or climb moves the suit itself; its speed carries on when it ends.
      const moved = abilityState(suit);
      if (dt > 0) {
        // No faster than a sprint, so a dash's burst does not slide on past its distance.
        const vx = (player.x - fromX) / dt, vz = (player.z - fromZ) / dt, v = Math.hypot(vx, vz), cap = 10.8 * SPRINT_BURST.boost;
        moved.groundVX = v > cap ? vx * cap / v : vx; moved.groundVZ = v > cap ? vz * cap / v : vz;
      }
      this.confineToArena(player, true);
      settleOnTerrain(this, suit, fromX, fromZ, dt);
      return;
    }
    const strafe = input.moveX || 0;
    const forward = input.moveZ || 0;
    const diagonal = Math.max(1, Math.hypot(strafe, forward));
    // The arenas grew by a third, so suits cover ground a little faster than they used to.
    // A sprint is a forward move, as in Call of Duty: sideways or backward the suit runs.
    let speed = (input.aim ? 3.6 : input.sprint && !input.fire && forward > .3 ? 10.8 : 6.9) * (weapon.moveSpeed ?? 1);
    if (this.organ?.phase === 'active' && this.organMission.hazard.slow && withinHazard(player, this.organ)) {
      speed *= this.organMission.hazard.slow;
    }
    // A tactical sprint: each sprint opens with a burst of extra speed, which recharges while the suit
    // is not sprinting (as Call of Duty's tactical sprint, without its double tap).
    const burstState = abilityState(suit);
    const sprintingForward = input.sprint && !input.fire && !input.aim && forward > .3;
    burstState.sprintBurst ??= SPRINT_BURST.seconds;
    burstState.sprintBurst = sprintingForward ? Math.max(0, burstState.sprintBurst - dt)
      : Math.min(SPRINT_BURST.seconds, burstState.sprintBurst + dt * SPRINT_BURST.seconds / SPRINT_BURST.recharge);
    if (sprintingForward && burstState.sprintBurst > 0) speed *= SPRINT_BURST.boost;
    // Out of a sprint the weapon has to come back up before it fires (the sprint-to-fire time).
    const sprinting = sprintingForward && Math.hypot(strafe, forward) > .1 && !abilityState(suit).crouched;
    if (burstState.sprinting && !sprinting) suit.fireCooldown = Math.max(suit.fireCooldown, SPRINT_OUT);
    burstState.sprinting = sprinting;
    player.sprinting = sprinting;
    player.tacSprint = sprinting && burstState.sprintBurst > 0;
    // A Grip Phage on the visor drags the suit down.
    if (grippedBy(this, player)) speed *= GRIP_SPEC.grip.slow;
    if (abilityState(suit).crouched) speed = Math.min(speed, 6.9 * (weapon.moveSpeed ?? 1)) * CROUCH.speed;
    const state = abilityState(suit);
    const travel = speed * dt / diagonal;
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    let stepX = (strafe * cos - forward * sin) * travel;
    let stepZ = -(strafe * sin + forward * cos) * travel;
    if (state.airborne) {
      // In the air the suit keeps the speed it took off with; steering only bends it.
      const blend = 1 - Math.exp(-dt * AIR_CONTROL);
      state.airVX = (state.airVX ?? stepX / dt) + (stepX / dt - (state.airVX ?? stepX / dt)) * blend;
      state.airVZ = (state.airVZ ?? stepZ / dt) + (stepZ / dt - (state.airVZ ?? stepZ / dt)) * blend;
      stepX = state.airVX * dt;
      stepZ = state.airVZ * dt;
    } else if (dt > 0) {
      // On the ground the suit's speed builds up and bleeds off over a few frames, as in Call of
      // Duty, instead of jumping straight to the input's: about 0.2 s to full speed, 0.15 s to a
      // stop. Landing carries the air speed in; turning is unaffected (the view is not damped).
      const targetX = stepX / dt, targetZ = stepZ / dt;
      state.groundVX ??= targetX; state.groundVZ ??= targetZ;
      // A co-op tick with no command from the client (server/rooms.mjs idleInput) neither moves the
      // suit nor changes its speed, so jittery packets cannot make it drift from the prediction.
      if (input.idle) { state.wasAirborne = false; this.confineToArena(player, true); settleOnTerrain(this, suit, fromX, fromZ, dt); return; }
      if (state.wasAirborne) { state.groundVX = state.airVX ?? targetX; state.groundVZ = state.airVZ ?? targetZ; }
      const stopping = targetX * targetX + targetZ * targetZ < state.groundVX * state.groundVX + state.groundVZ * state.groundVZ;
      const follow = 1 - Math.exp(-dt * (stopping ? GROUND.decel : GROUND.accel));
      state.groundVX += (targetX - state.groundVX) * follow;
      state.groundVZ += (targetZ - state.groundVZ) * follow;
      stepX = state.groundVX * dt;
      stepZ = state.groundVZ * dt;
      // Its ground speed, which a jump carries into the air.
      state.airVX = state.groundVX;
      state.airVZ = state.groundVZ;
    }
    state.wasAirborne = !!state.airborne;
    player.x += stepX;
    player.z += stepZ;
    this.confineToArena(player, true);
    settleOnTerrain(this, suit, fromX, fromZ, dt);
  }

  confineToArena(actor, solid = false) {
    if (solid) {
      this.keepOffNodes(actor);
      // Clots, mounds and vessels are met with height in settleOnTerrain; pillars are walls.
      confineToChamber(actor, this.suitWalls ?? this.obstacles);
      return;
    }
    confineToChamber(actor, null);
  }

  // Pathogens keep to the navigation rim, a metre inside the wall a suit can touch: whatever moves
  // one outside its own steering (a bash, a split) leaves it where it can carry on from.
  confineToRim(enemy) {
    const radius = Math.hypot(enemy.x / (RULES.arenaX - 1), enemy.z / (RULES.arenaZ - 1));
    if (radius > 1) { enemy.x /= radius; enemy.z /= radius; }
  }

  // Tissue nodes are solid: a suit walks or dashes around one, not through it. Only the nodes the
  // arena is showing count (the world hides them during the airway objective, and all but the
  // first during training).
  keepOffNodes(actor) {
    if (this.airway) return;
    for (let i = 0; i < this.nodes.length; i++) {
      if (this.tutorial && i > 0) break;
      keepOff(actor, this.nodes[i].x, this.nodes[i].z, TISSUE_SOLID_RADIUS);
    }
    // A brood nest is a mound as wide as a node and taller than a suit: inside it there is only the
    // back of its skin to see.
    for (const nest of this.enemies ?? []) if (nest.nest) keepOff(actor, nest.x, nest.z, NEST.solid);
    // The stomach's valves and its lower passage are solid too.
    if (this.area !== 'stomach') return;
    for (let i = 0; i < GASTRIC_SOLIDS.length; i++) keepOff(actor, ...GASTRIC_SOLIDS[i]);
  }

  updateRepair(dt, held, suit = this) {
    const { player } = suit;
    suit.nearNode = null;
    let target = null;
    let nearestDistance = RULES.repairRadius;
    let repairDistance = RULES.repairRadius;
    for (const node of this.nodes) {
      const distance = Math.hypot(player.x - node.x, player.z - node.z);
      if (distance <= nearestDistance) {
        suit.nearNode = node;
        nearestDistance = distance;
      }
      const overloaded = this.organ?.repairBlocked && this.organ.nodeId === node.id;
      const port = this.airway?.ports.find(item => item.nodeId === node.id);
      if ((node.health < RULES.tissue || port?.open === false) && distance <= repairDistance && !overloaded &&
        (node.valveIndex == null || this.valve?.valves[node.valveIndex].phase === 'closed')) {
        target = node;
        repairDistance = distance;
      }
    }
    suit.nearTissue = Boolean(suit.nearNode);
    const gash = this.gash;
    suit.nearGash = !!gash && Math.hypot(player.x - gash.x, player.z - gash.z) <= JUNCTION_GASH_REPAIR_RADIUS;
    if (suit.nearGash) target = gash;
    if (this.gastric) {
      const { intake, drain } = this.gastric;
      const { x, z } = player;
      suit.nearGastricValve = [intake, drain].find(valve =>
        Math.hypot(x - valve.x, z - valve.z) <= GASTRIC_REPAIR_RADIUS) ?? null;
      const valve = gastricValve(this.gastric);
      if (valve && valve === suit.nearGastricValve) target = valve;
    }
    const mayRepair = !this.tutorial || this.tutorial === 'repair';
    suit.canRepair = mayRepair && !!target;

    const active = Boolean(held && suit.canRepair);
    if (!active || suit.repairTarget !== target) suit.repairProgress = 0;
    suit.repairTarget = active ? target : null;
    if (active !== suit.repairing) {
      suit.repairing = active;
      this.events.push({ type: active ? 'repairStart' : 'repairStop' });
    }
    if (!active) return false;

    suit.repairProgress += dt / REPAIR_TIME;
    if (suit.repairProgress >= 1) {
      if (target === suit.nearGastricValve) {
        const complete = repairGastricValve(this, target);
        suit.repairProgress -= 1;
        suit.canRepair = !complete;
        this.events.push({ type: 'repair', valveId: target.id, complete, x: target.x, y: target.y, z: target.z });
        boostRepair(this, suit, target);
        return true;
      }
      const sealing = target === gash;
      const node = sealing ? gash.node : target;
      const amount = Math.min(suit.repairAmount, RULES.tissue - node.health);
      node.health += amount;
      this.sealAirwayPort(node);
      if (!this.tutorial) {
        this.score += amount * 8;
        this.creditPlayer(suit, amount * 8);
      }
      suit.repairProgress -= 1;
      if (sealing) {
        gash.sealRemaining = Math.max(0, gash.sealRemaining - suit.repairAmount);
        if (gash.sealRemaining === 0) {
          this.gash = null;
          this.events.push({ type: 'gash', stage: 'closed', branch: gash.branch, nodeId: node.id, x: gash.x, y: gash.y, z: gash.z });
        }
      }
      const port = this.airway?.ports.find(item => item.nodeId === node.id);
      const needsRepair = node.health < RULES.tissue || port?.open === false;
      const complete = this.gash?.node !== node && !needsRepair;
      suit.canRepair = sealing ? !!this.gash : needsRepair;
      this.events.push({ type: 'repair', amount, complete, gash: sealing, nodeId: node.id, x: target.x, y: target.y, z: target.z });
      boostRepair(this, suit, target);
    }
    return true;
  }

  updateRifle(dt, input, repairing, suit = this) {
    this.advanceRockets(suit);
    if (input.swap) this.swapWeapon(suit);
    const { player, magazineSize, weapon } = suit;
    suit.fireCooldown = cooled(suit.fireCooldown, dt);
    if (suit.switching > 0) {
      suit.switching = Math.max(0, suit.switching - dt);
      suit.reloadHeld = Boolean(input.reload);
      return;
    }
    if (suit.reloading > 0) {
      suit.reloading = Math.max(0, suit.reloading - dt);
      if (suit.reloading === 0) {
        player.ammo = magazineSize;
        this.events.push({ type: 'reload', stage: 'complete' });
        boostReload(this, suit);
      }
    }

    const reloadPressed = input.reload && !suit.reloadHeld;
    suit.reloadHeld = Boolean(input.reload);
    if (repairing || suit.reloading > 0) return;
    if (player.ammo < magazineSize && (reloadPressed || (input.fire && player.ammo === 0))) {
      suit.reloading = weapon.reloadSeconds;
      suit.emptyReload = player.ammo === 0;
      this.events.push({ type: 'reload', stage: 'start' });
      return;
    }
    // Both hands are on the ledge while the suit climbs.
    if (!input.fire || suit.fireCooldown > 0 || player.mantling) return;
    this.shoot(input.aim, suit);
  }

  // The turret control: places a turret-carrying suit's turret, or stations / recalls a drone.
  useCompanion(suit = this) {
    if (suit.drone) return toggleDrone(this, suit);
    return this.deployTurret(suit);
  }

  deployTurret(suit = this) {
    if (this.tutorial || suit.drone) return false;
    const redeploying = this.canRedeployTurret;
    const { player } = suit;
    const point = this.turretPlacementFor(player, suit);
    if (!point) {
      const { x, y, z } = player;
      this.events.push({ type: 'turret', stage: suit.turretCharges || redeploying ? 'invalid' : 'empty', x, y, z });
      return false;
    }
    // The placing suit's turret build sets its numbers and its look. Each suit owns its turret.
    const build = normalizeTurretBuild(suit.weaponLoadout?.arsenal?.turret);
    suit.turret = { ...point, yaw: Math.PI + player.yaw, pitch: 0, cooldown: .6, targetId: null, build, stats: turretStats(build), ownerId: player.id ?? null };
    if (redeploying) this.junctionSupplyLocked = true;
    else suit.turretCharges -= 1;
    this.events.push({ type: 'turret', stage: redeploying ? 'redeployed' : 'deployed', ...point });
    return true;
  }

  // A placed turret can be picked up and dragged at any time: while the deploy control is held it
  // slides along the clear ground in front of the carrier, holding fire, and it sets down where it
  // last found clear ground when the control is released.
  carryTurret(held, suit = this) {
    const turret = suit.turret;
    if (!turret) return false;
    const carrierId = suit.player.id ?? 'solo';
    if (held && !this.tutorial && !this.extractionPending && suit.player.health > 0 &&
      (!turret.carried || turret.carrierId === carrierId)) {
      if (!turret.carried) {
        turret.carried = true;
        turret.carrierId = carrierId;
        this.events.push({ type: 'turret', stage: 'lifted', x: turret.x, y: turret.y, z: turret.z });
      }
      const point = this.turretGround(suit.player);
      if (point) Object.assign(turret, point);
      turret.yaw = Math.PI + suit.player.yaw;
      turret.pitch = 0;
      turret.targetId = null;
      return true;
    }
    if (turret.carried && (turret.carrierId === carrierId || !held)) {
      turret.carried = false;
      turret.carrierId = null;
      turret.cooldown = Math.max(turret.cooldown, .4);
      this.events.push({ type: 'turret', stage: 'moved', x: turret.x, y: turret.y, z: turret.z });
    }
    return false;
  }

  updateTurret(dt) {
    for (const suit of this.activeSuits()) if (suit.turret) this.fireTurret(suit.turret, dt);
  }

  // Every placed turret, and every medic drone, across the squad.
  get turrets() {
    return this.activeSuits().map(suit => suit.turret).filter(Boolean);
  }

  get drones() {
    return this.activeSuits().map(suit => suit.drone).filter(Boolean);
  }

  fireTurret(turret, dt) {
    turret.cooldown = cooled(turret.cooldown, dt);
    if (turret.carried) return;
    // An EMP (the Mega Nano Bot's) knocks it offline for a while.
    const knocked = (turret.empUntil ?? 0) > this.clock;
    if (this.area === 'ear' || knocked) {
      // The cochlea's perch stands above the resonance.
      turret.jammed = knocked || (this.organ.phase === 'active' && withinHazard(turret, this.organ) && (turret.y ?? 0) < RESONANCE_CLEARANCE);
      if (turret.jammed) {
        turret.targetId = null;
        return;
      }
    }
    const origin = { x: turret.x, y: turret.y + 1.18, z: turret.z };
    const stats = turret.stats ?? DEFAULT_TURRET_STATS;
    // High ground lets it see further: +12% range per metre of height.
    const range = stats.range * (1 + .12 * (turret.y ?? 0));
    let target = null;
    let targetScore = -Infinity;
    for (const enemy of this.enemies) {
      if (enemy.type === 'colony' || enemy.tutorial || enemy.hidden) continue;
      const distance = Math.hypot(enemy.x - origin.x, enemy.y - origin.y, enemy.z - origin.z);
      if (distance > range || !clearSegment(this.obstacles, origin, enemy)) continue;
      const score = range - distance + (enemy.latched ? 6 : enemy.attackingTissue ? 3 : 0) + (enemy.id === turret.targetId ? 2 : 0);
      if (score > targetScore) {
        targetScore = score;
        target = enemy;
      }
    }
    turret.targetId = target?.id ?? null;
    if (!target) return;
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dz = target.z - origin.z;
    turret.yaw = Math.atan2(dx, dz);
    turret.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    if (turret.cooldown > 0) return;

    turret.cooldown = Math.min(0, turret.cooldown) + stats.interval;
    target.slowRemaining = this.turretSlowDuration * stats.slow / TURRET_SLOW_TIME;
    const stagger = this.clock >= (target.turretStaggerAt ?? -Infinity);
    if (target.boss || target.segmentOf || !stagger) {
      // A boss is too big to stagger; the turret only chips at it.
    } else if (!target.latched && target.action.endsWith('-windup')) {
      this.setEnemyAction(target, 'idle');
      target.attackCooldown = TURRET_SLOW_TIME * .6;
      target.turretStaggerAt = this.clock + stats.stagger;
    } else if (target.latched) {
      this.setEnemyAction(target, 'idle');
      target.attackCooldown = Math.max(target.attackCooldown, .85);
      target.turretStaggerAt = this.clock + stats.stagger;
    }
    const impact = { x: target.x, y: target.y, z: target.z };
    this.events.push({ type: 'turret', stage: 'fire', id: target.id, ...origin, impact, ownerId: turret.ownerId ?? null });
    if (target.type === 'guard' && guardFaces(target, origin)) this.blockGuardHit(target, impact, 'turret');
    else {
      const before = this.events.length;
      this.hitEnemy(target, stats.damage, false, impact, 'turret');
      // Whose turret it was. (Not `playerId`: nobody's own kill, only the squad's.)
      for (const event of this.events.slice(before)) if (event.type === 'kill') event.ownerId = turret.ownerId ?? null;
    }
  }

  shoot(aiming, suit = this) {
    const { player, weapon } = suit;
    this.ai.emit('gunfire', player, { key: 'player:' + (player.id ?? 'solo'), radius: 38 });
    player.ammo -= 1;
    suit.fireCooldown = Math.min(0, suit.fireCooldown) + weapon.interval;
    const spread = aiming ? weapon.aimSpread : weapon.hipSpread;
    let hit = false;
    for (let pellet = 0; pellet < weapon.pellets; pellet++) {
      const ray = this.aimRay(player, this.tutorial ? 0 : spread);
      if (weapon.projectileSpeed) this.launchRocket(suit, ray);
      else if (this.fireRay(suit, ray, aiming, pellet)) hit = true;
    }
    // Training shots are not marked.
    if (!this.tutorial) { this.tally.shots++; if (hit) this.tally.hits++; }
  }

  // A direction inside a cone of `spread` radians around the crosshair.
  aimRay(player, spread) {
    const angle = Math.random() * Math.PI * 2;
    const offset = spread * Math.sqrt(Math.random());
    const yaw = player.yaw + Math.cos(angle) * offset / Math.max(.25, Math.cos(player.pitch));
    const pitch = player.pitch + Math.sin(angle) * offset;
    const pitchCos = Math.cos(pitch);
    return { x: -Math.sin(yaw) * pitchCos, y: Math.sin(pitch), z: -Math.cos(yaw) * pitchCos };
  }

  // Finds what a ray from the player meets first: a pathogen, the closed heart valve or the boss.
  traceRay(player, ray, aiming, weapon, range = RIFLE_RANGE) {
    const { x: dx, y: dy, z: dz } = ray;
    let distance = range;
    let target;
    let critical = false;
    let blocked = false;
    // A boss's parts (the Mega Nano Bot's pylons and brain) sit inside its hull's hit sphere: a
    // shot that passes through one hits it, not the hull around it.
    let part = null, partDistance = range, partCritical = false;
    for (const enemy of this.enemies) {
      if ((enemy.tutorial && this.tutorial === 'observe') || enemy.hidden) continue;
      // A human is a body and a head, not a sphere: a head hit is critical.
      if (enemy.humanoid) {
        const hit = humanoidHit(enemy, player, ray, distance);
        if (hit && hit.entry < distance) { distance = hit.entry; target = enemy; critical = hit.head; }
        continue;
      }
      const x = enemy.x - player.x;
      const y = enemy.y - player.y;
      const z = enemy.z - player.z;
      const forward = x * dx + y * dy + z * dz;
      const offsetSquared = x * x + y * y + z * z - forward * forward;
      const radiusSquared = enemy.radius * enemy.radius;
      if (forward <= 0 || offsetSquared > radiusSquared) continue;
      const entry = Math.max(0, forward - Math.sqrt(radiusSquared - offsetSquared));
      if (enemy.partOf != null) {
        if (entry < partDistance) { part = enemy; partDistance = entry; partCritical = offsetSquared <= radiusSquared * (aiming ? weapon.aimCritical : weapon.hipCritical); }
        continue;
      }
      if (entry >= distance) continue;
      distance = entry;
      target = enemy;
      critical = offsetSquared <= radiusSquared * (aiming ? weapon.aimCritical : weapon.hipCritical);
    }
    if (part && (partDistance < distance || target?.id === part.partOf)) {
      target = part; distance = partDistance; critical = partCritical;
    }

    // Tissue nodes are solid: a pathogen behind one needs a clear shot around it.
    for (const node of this.nodes ?? []) {
      const x = node.x - player.x;
      const y = node.y - player.y;
      const z = node.z - player.z;
      const forward = x * dx + y * dy + z * dz;
      const centerSquared = x * x + y * y + z * z;
      const radiusSquared = TISSUE_BLOCK_RADIUS * TISSUE_BLOCK_RADIUS;
      // A suit pressed into a node (repairing it) still shoots outward.
      if (forward <= 0 || centerSquared <= radiusSquared) continue;
      const offsetSquared = centerSquared - forward * forward;
      if (offsetSquared > radiusSquared) continue;
      const entry = forward - Math.sqrt(radiusSquared - offsetSquared);
      if (entry >= distance) continue;
      distance = entry;
      target = undefined;
      critical = false;
    }

    // Heart valves: a shot gets into a sleeve only through an open aperture; the muscle stops it.
    if (this.valve) {
      for (const layout of HEART_VALVES) {
        const hit = traceSleeve(layout, player, ray);
        if (!hit || hit.distance >= distance) continue;
        const valve = this.valve.valves[layout.index];
        if (hit.mouth && valve.exposed && hit.offset <= apertureRadius(valve.openness)) {
          // Through the aperture: whatever it meets inside, or the far wall of the sleeve.
          if (hit.exit < distance) {
            distance = hit.exit;
            target = undefined;
            critical = false;
          }
          continue;
        }
        distance = hit.distance;
        target = undefined;
        critical = false;
        blocked = hit.mouth;
      }
    }

    // Scenery stops a shot: clots, mounds, the artery's vessels and every wall.
    const scenery = raySolids(this.shotSolids, player, ray, distance);
    if (scenery < distance) {
      distance = scenery;
      target = undefined;
      critical = false;
    }

    const bossHit = traceBrainBoss(this.boss, player, ray, distance);
    if (bossHit) distance = bossHit.distance;
    const impact = { x: player.x + dx * distance, y: player.y + dy * distance, z: player.z + dz * distance };
    return { target, critical, distance, impact, bossHit, blocked };
  }

  // Returns whether it hit something it can hurt.
  fireRay(suit, ray, aiming, pellet) {
    const { player, weapon } = suit;
    const { target, critical, distance, impact, bossHit, blocked } = this.traceRay(player, ray, aiming, weapon);
    const kind = weapon.weapon ?? 'carbine';
    // Shotgun pellets lose punch with range.
    const span = weapon.falloffEnd - weapon.falloffStart;
    const reach = distance <= weapon.falloffStart ? 1 : distance >= weapon.falloffEnd ? 0 : 1 - (distance - weapon.falloffStart) / span;
    const falloff = weapon.falloffMinimum + (1 - weapon.falloffMinimum) * reach;
    if (blocked) this.events.push({ type: 'valve', stage: 'blocked', ...impact });
    if (bossHit) {
      if (bossHit.vulnerable) {
        // Preserve multiple core openings even with the fastest receiver.
        suit.fireCooldown = Math.max(suit.fireCooldown, DEFAULT_WEAPON_STATS.interval);
      }
      this.events.push({ type: 'shot', weapon: kind, pellet, hit: bossHit.vulnerable, crit: bossHit.vulnerable, ...impact });
      hitBrainBoss(this, bossHit, impact, weapon.bodyDamage * falloff / DEFAULT_WEAPON_STATS.bodyDamage, suit);
      return bossHit.vulnerable;
    }
    if (target?.type === 'guard' && guardFaces(target, player)) {
      this.events.push({ type: 'shot', weapon: kind, pellet, hit: false, crit: false, ...impact });
      this.blockGuardHit(target, impact, 'player');
      return false;
    }
    this.events.push({ type: 'shot', weapon: kind, pellet, hit: Boolean(target), crit: critical, ...impact });
    if (target) this.hitEnemy(target, (critical ? weapon.criticalDamage : weapon.bodyDamage) * falloff, critical, impact, 'player', suit);
    return Boolean(target);
  }

  // Rockets travel visibly and burst where the ray ends; damage lands when they arrive.
  launchRocket(suit, ray) {
    const { player, weapon } = suit;
    const { target, distance, impact, bossHit } = this.traceRay(player, ray, true, weapon, ROCKET_RANGE);
    const travel = distance / weapon.projectileSpeed;
    this.rockets.push({ owner: suit, target, bossHit, impact, at: this.clock + travel, weapon });
    this.events.push({
      type: 'shot', weapon: 'launcher', rocket: true, travel, hit: false, crit: false, ...impact,
    });
  }

  advanceRockets(suit) {
    if (!this.rockets?.length) return;
    let count = 0;
    for (const rocket of this.rockets) {
      if (rocket.owner === suit && rocket.at <= this.clock + 1e-9) this.detonate(rocket);
      else this.rockets[count++] = rocket;
    }
    this.rockets.length = count;
  }

  detonate({ owner, target, bossHit, impact, weapon }) {
    this.ai.emit('explosion', impact, { radius: 46 });
    const radius = weapon.splashRadius;
    let hit = false;
    this.events.push({ type: 'explosion', radius, ...impact });
    if (bossHit?.vulnerable && this.boss) {
      const accepted = hitBrainBoss(this, bossHit, impact, (weapon.bodyDamage + weapon.splashDamage) / DEFAULT_WEAPON_STATS.bodyDamage, owner);
      if (accepted) this.events.push({ type: 'shot', weapon: 'launcher', blast: true, hit: true, crit: true, ...impact });
      hit = !!accepted;
    }
    // Splash ignores Shellback armour; the pathogen it struck takes the direct hit too.
    for (const enemy of [...this.enemies]) {
      if (!this.enemies.includes(enemy) || enemy.hidden || (enemy.tutorial && this.tutorial === 'observe')) continue;
      if (this.valve && this.shielded(enemy, impact)) continue;
      const gap = Math.max(0, Math.hypot(enemy.x - impact.x, enemy.y - impact.y, enemy.z - impact.z) - enemy.radius);
      const direct = enemy === target;
      if (gap > radius && !direct) continue;
      const splash = gap > radius ? 0 : weapon.splashDamage * (1 - .55 * gap / radius);
      const point = { x: enemy.x, y: enemy.y, z: enemy.z };
      this.hitEnemy(enemy, splash + (direct ? weapon.bodyDamage : 0), direct, point, 'player', owner);
      hit = true;
    }
    if (hit && !this.tutorial) this.tally.hits++;
  }

  blockGuardHit(guard, impact, source) {
    this.events.push({ type: 'guard', stage: 'block', id: guard.id, source, ...impact });
  }

  // Kills and repairs count toward the player who made them; wave bonuses and turret kills
  // only count toward the team score.
  creditPlayer(suit, points, kill = false) {
    const player = suit?.player;
    if (!player) return;
    player.score = (player.score ?? 0) + points;
    if (!kill) return;
    player.kills = (player.kills ?? 0) + 1;
    chainKill(suit, this.clock);
  }

  hitEnemy(target, damage, critical, impact, source, suit = null, direct = false) {
    if (target.health <= 0 || target.hidden) return;
    // Whose work it is: a grenade bursts long after the step its thrower acted in.
    const by = suit?.player?.id != null ? { playerId: suit.player.id } : {};
    // A part that relays its hits (the Mega Nano Bot's brain) passes them to its host, or turns
    // them while it is shielded.
    if (target.relayTo != null) {
      const host = this.enemies.find(enemy => enemy.id === target.relayTo);
      if (!host || !(target.relayScale > 0)) {
        this.events.push({ type: 'hit', id: target.id, damage: 0, blocked: 'shield', source, ...impact, ...by });
        return;
      }
      // The weak point is not armoured: its hits skip the hull's damage scale.
      return this.hitEnemy(host, damage * target.relayScale, critical, impact, source, suit, true);
    }
    // Bosses shrug off or soak up fire depending on what they are doing.
    if (!direct) damage *= target.damageScale ?? 1;
    // A boss that takes nothing (the Mega Nano Bot behind its shield) says so, for the HUD.
    if (target.boss && damage <= 0) {
      this.events.push({ type: 'hit', id: target.id, damage: 0, blocked: 'armour', source, ...impact, ...by });
      return;
    }
    if (target.boss) target.damageTaken += damage;
    if (target.boss) bossDamageThreat(target, suit?.player, damage, this.clock);
    target.health -= damage;
    this.ai.damage(target, suit?.player);
    const lethal = target.health <= 0;
    if (lethal && target.action === 'cling') releaseCling(this, target, 'killed');
    this.events.push({ type: 'hit', id: target.id, damage, crit: critical, lethal, source, ...impact, ...by });
    if (suit && source === 'player' && !lethal) boostHit(this, suit, target, damage);
    if (!lethal) return;

    this.ai.emit('death', target, { owner: target.id, radius: 22 });
    this.ai.remove(target.id);
    this.enemies.splice(this.enemies.indexOf(target), 1);
    this.kills += 1;
    const score = Math.round((target.score ?? (target.fragment ? FRAGMENT.score : target.tutorial ? SPECIES.virus.score : SPECIES[target.type].score)) * (target.scoreScale ?? 1));
    const points = score + (critical ? 35 : 0);
    this.score += points;
    this.creditPlayer(suit, points, true);
    this.events.push({
      type: 'kill', id: target.id, enemyType: target.type, source, points, x: target.x, y: target.y, z: target.z, ...by,
      ...(target.boss ? { boss: target.boss } : target.pylonOf != null ? { pylon: true } : target.segmentOf ? { segment: true } : target.nest ? { nest: true } : {}),
      ...(target.elite ? { elite: target.elite } : {}),
    });
    if (target.boss) {
      this.events.push({ type: 'levelBoss', stage: 'defeated', boss: target.boss, name: target.name, id: target.id, x: target.x, y: target.y, z: target.z });
      // A chain dies with its head.
      this.enemies = this.enemies.filter(enemy => enemy.segmentOf !== target.id);
    }
    if (target.nest) this.events.push({ type: 'nest', stage: 'destroyed', id: target.id, x: target.x, y: target.y, z: target.z });
    if (target.type === 'colony' && this.valve) {
      this.countColonies();
      const layout = HEART_VALVES[target.valveIndex];
      const left = this.valve.valves[target.valveIndex].colonies;
      this.events.push({ type: 'valve', stage: left ? 'colony' : 'cleared', valveId: layout.id, remaining: this.valve.colonies, x: target.x, y: target.y, z: target.z });
    }
    if (target.type === 'splitter' || target.elite === 'splitting') this.splitEnemy(target);
    if (suit) {
      if (source === 'player') boostHit(this, suit, target, damage);
      boostKill(this, suit, target, critical, source);
    }
    if (target.tutorial) {
      this.tutorial = 'repair';
      this.events.push({ type: 'tutorial', stage: 'repair' });
    }
  }

  splitEnemy(enemy) {
    for (const direction of [-1, 1]) {
      const fragment = this.createEnemy('virus', enemy.x + direction * Math.cos(enemy.heading) * .85,
        enemy.z - direction * Math.sin(enemy.heading) * .85, enemy.node, FRAGMENT);
      fragment.fragment = true;
      fragment.y = enemy.y;
      if (enemy.encounterOrder) fragment.encounterOrder = { ...enemy.encounterOrder,
        approach: { ...enemy.encounterOrder.approach }, reached: true, fragment: true };
      this.confineToRim(fragment);
      // A splitter dies with its body against the tissue: neither half may be left inside, where no shot
      // could reach it and the wave could not end.
      for (const node of this.nodes) keepOff(fragment, node.x, node.z, TISSUE_STRIKE);
      this.enemies.push(fragment);
    }
  }

  // Puts a pathogen into the arena by its way in.
  arrive(enemy, way = 'floor') {
    const drops = DROPS_IN.includes(enemy.behavior) && way === 'floor';
    Object.assign(enemy, { arriving: ARRIVAL.time, way: drops ? 'above' : way });
    this.enemies.push(enemy);
    if (drops) this.comeIn(enemy, 0);
  }

  // One step of that.
  comeIn(enemy, dt) {
    const before = enemy.arriving / ARRIVAL.time;
    enemy.arriving = Math.max(0, enemy.arriving - dt);
    if (enemy.way !== 'above') return;
    // A soldier falls; a machine lets itself down and catches itself at its height.
    const left = enemy.arriving / ARRIVAL.time, soldier = enemy.behavior === 'rifle';
    const high = share => ARRIVAL.height * (soldier ? 1 - (1 - share) ** 2 : share * share);
    if (soldier) {
      enemy.feet = this.groundUnder(enemy) + high(left);
      enemy.y = enemy.feet + 1.05;
    } else enemy.y += high(left) - (dt > 0 ? high(before) : 0);
  }

  spawn(type, encounter = null) {
    const index = this.spawnIndex++;
    const lane = encounter?.nodeIndex ?? (this.organMission ? Math.min(this.nodes.length - 1, 'LRC'.indexOf(this.missions[this.wave - 1].lanes[index]))
      : (index + this.wave - 1) % this.nodes.length);
    const route = (this.organMission?.inlets ?? ENTRANCES)[lane];
    const [x, z] = route[(Math.floor(index / this.nodes.length) + this.wave - 1) % route.length];
    const spawnX = index === 0 ? x : x + Math.sin(index * 2.4 + this.wave) * 1.35;
    const spawnZ = z + Math.cos(index * 1.9 + this.wave) * 0.85;
    const enemy = this.createEnemy(type, encounter?.x ?? spawnX, encounter?.z ?? spawnZ, this.nodes[lane]);
    // Now and then a pathogen arrives as an elite (elites.mjs).
    maybeElite(this, enemy, index);
    if (encounter?.packId) enemy.encounterOrder = {
      id: encounter.packId, role: encounter.role, until: this.clock + ENCOUNTER_RULES.orderSeconds,
      approach: encounter.approach, reached: false,
    };
    this.arrive(enemy);
  }

  spawnJunctionEnemy({ type, branch, surge }) {
    const index = this.spawnIndex++;
    const inlet = JUNCTION_INLETS[branch];
    const node = this.nodes[JUNCTION_NODE_INDEX[branch]];
    const spawnX = inlet.x + Math.sign(inlet.x) * (3.1 + Math.sin(index * 1.7) * .47);
    const spawnZ = inlet.z - 3.4 + Math.cos(index * 2.2) * .47;
    const enemy = this.createEnemy(type, spawnX, spawnZ, node);
    enemy.branch = branch;
    if (type === 'bacillus') enemy.attackAnchor = JUNCTION_GASH_SITES[branch];
    if (this.reinforcement?.branch === branch) {
      this.reinforcement.started = true;
      enemy.inletHold = REINFORCEMENT_HOLD;
    }
    if (surge) {
      this.junctionSurgeIndex += 1;
      this.events.push({ type: 'surge', stage: 'arrival', ...surge, ...inlet });
    }
    this.events.push({ type: 'branch', branch, x: enemy.x, y: enemy.y, z: enemy.z });
    this.arrive(enemy, 'mouth');
  }

  createEnemy(type, x, z, node = this.objective, spec = SPECIES[type]) {
    const enemy = {
      id: this.nextEnemyId++,
      type, behavior: spec.behavior ?? type, x, z, node, nodeId: node.id,
      // Whatever floats or climbs starts above raised ground, not inside it.
      y: spec.y + (CLIMBS.includes(spec.behavior ?? type) ? this.groundUnder({ x, z }) : 0),
      radius: spec.radius,
      health: spec.health,
      maxHealth: spec.health,
      attackCooldown: 0.65,
      attackingTissue: false,
      latched: false,
      heading: Math.atan2(node.x - x, node.z - z),
      action: 'idle',
      actionProgress: 0,
      actionElapsed: 0,
      actionTarget: null,
      slowRemaining: 0,
    };
    if (spec.humanoid) { enemy.humanoid = true; createSoldier(enemy); }
    return enemy;
  }

  setEnemyAction(enemy, action) {
    enemy.action = action;
    enemy.actionProgress = 0;
    enemy.actionElapsed = 0;
    if (action === 'idle') {
      enemy.actionTarget = null;
      enemy.actionPlayerId = null;
    }
  }

  advanceAction(enemy, dt, duration) {
    enemy.actionElapsed += dt;
    enemy.actionProgress = Math.min(1, enemy.actionElapsed / duration);
    return enemy.actionProgress === 1;
  }

  attackEvent(enemy, stage, target, origin = enemy, playerId = enemy.actionPlayerId) {
    const event = {
      type: 'enemyAttack', enemyType: enemy.type, behavior: enemy.behavior, id: enemy.id, stage, target,
      x: origin.x, y: origin.y, z: origin.z,
    };
    if (target === 'tissue') event.nodeId = enemy.nodeId;
    if (target === 'player' && playerId != null) event.targetPlayerId = playerId;
    if (enemy.branch) event.branch = enemy.branch;
    this.events.push(event);
  }

  advanceBacillus(enemy, dt, spec, speedFactor, controller = null) {
    const anchor = enemy.attackAnchor ?? enemy.node;
    if (enemy.node.health <= 0) { enemy.latched = false; this.setEnemyAction(enemy, 'idle'); return; }
    if (!enemy.latched) {
      const dx = anchor.x - enemy.x;
      const dz = anchor.z - enemy.z;
      const distance = Math.hypot(dx, dz);
      enemy.heading = Math.atan2(dx, dz);
      const speed = enemy.tutorial ? 2.7 : spec.speed + (this.wave - 1) * 0.13;
      const travel = Math.min(Math.max(0, distance - LATCH_RANGE), speed * speedFactor * dt);
      if (distance > LATCH_RANGE) {
        if (controller) controller.move(dt, speed * speedFactor, 0);
        else {
          enemy.x += dx * travel / distance;
          enemy.z += dz * travel / distance;
          this.skirtObstacles(enemy);
        }
      }
      if (Math.hypot(anchor.x - enemy.x, anchor.z - enemy.z) > LATCH_RANGE + .04 ||
          !clearSegment(this.obstacles, enemy, anchor)) {
        this.hover(enemy, spec.y, 3.2, enemy.id * 1.7, .08, dt, this.groundAhead(enemy));
        return;
      }
      enemy.latched = true;
      enemy.attackingTissue = true;
      enemy.node.underAttack = true;
      enemy.attackCooldown = LATCH_WINDUP;
      if (controller && !this.ai.director.acquire(enemy, 'tissue', spec.period + .7)) {
        this.setEnemyAction(enemy, 'idle');
        return;
      }
      enemy.actionTarget = 'tissue';
      this.setEnemyAction(enemy, 'bacillus-windup');
      this.attackEvent(enemy, 'windup', 'tissue');
      return;
    }

    // It settles onto the tissue as it takes hold.
    enemy.y += (anchor.y + .13 - enemy.y) * (1 - Math.exp(-12 * dt));
    if (enemy.action === 'bacillus-tear' && this.advanceAction(enemy, dt, LATCH_TEAR)) {
      this.setEnemyAction(enemy, 'idle');
    }
    enemy.node.underAttack = true;
    if (enemy.tutorial && this.tutorial !== 'observe') return;
    enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt);
    if (enemy.action === 'bacillus-windup') {
      enemy.actionProgress = 1 - enemy.attackCooldown / LATCH_WINDUP;
    } else if (enemy.attackCooldown <= LATCH_WINDUP) {
      if (controller && !this.ai.director.acquire(enemy, 'tissue', spec.period + .7)) {
        enemy.attackCooldown = LATCH_WINDUP;
        return;
      }
      enemy.attackCooldown = LATCH_WINDUP;
      enemy.actionTarget = 'tissue';
      this.setEnemyAction(enemy, 'bacillus-windup');
      this.attackEvent(enemy, 'windup', 'tissue');
    }
    if (enemy.attackCooldown > 0) return;
    enemy.attackCooldown = spec.period;
    this.setEnemyAction(enemy, 'bacillus-tear');
    this.damageTarget(enemy, 'tissue', enemy.tutorial ? REPAIR_PER_CYCLE : spec.tissueDamage, enemy.attackAnchor ?? enemy);
    this.attackEvent(enemy, 'impact', 'tissue', enemy.attackAnchor ?? enemy);
    if (enemy.attackAnchor && !this.junctionGashOpened && !this.failedNode) {
      this.junctionGashOpened = true;
      // The id is how a co-op client recognises it as what its suit is repairing.
      this.gash = {
        id: 'gash', ...anchor, branch: enemy.branch, node: enemy.node, nodeId: enemy.nodeId, drainPerSecond: JUNCTION_GASH_DRAIN,
        sealRemaining: JUNCTION_GASH_SEAL_POINTS, sealRequired: JUNCTION_GASH_SEAL_POINTS,
      };
      this.events.push({ type: 'gash', stage: 'open', branch: enemy.branch, nodeId: enemy.nodeId, ...anchor });
    }
    if (enemy.tutorial) {
      this.tutorial = 'intercept';
      this.events.push({ type: 'tutorial', stage: 'intercept' });
    }
  }

  damageNode(node, amount) {
    this.ai.emit('biological', node, { radius: 18 });
    node.underAttack = true;
    node.health = Math.max(0, node.health - amount);
    this.tally.lowest = Math.min(this.tally.lowest, node.health);
    if (node.health === 0) this.failedNode ??= node;
  }

  damageTarget(enemy, target, amount, origin = enemy, playerId = enemy.actionPlayerId, node = enemy.node) {
    if ((enemy.behavior === 'laser' || enemy.behavior === 'rifle') && target !== 'player') return;
    const player = target === 'player' ? this.attackPlayer(playerId) : null;
    const boss = !!(enemy.boss || enemy.segmentOf);
    if (target === 'player') {
      if (!player || player.health <= 0) return;
      // A dash's guard window turns the hit into a dodge.
      if (dodges(this, player, origin)) return;
      const scale = boss ? BOSS_SUIT_DAMAGE : WAVE_SUIT_DAMAGE;
      player.health = Math.max(0, player.health - amount * scale);
      this.ai.director.recentDamage += amount * scale;
      noteHarm(this.harm, enemy, { player, amount: amount * scale, clock: this.clock });
    } else {
      if (!node || node.health <= 0) return;
      if (this.organ?.phase === 'active' && this.organ.nodeId === node.id) {
        amount *= this.organMission.hazard.tissueDamage ?? 1;
      }
      amount *= this.nodes.length > 2 ? THREE_NODE_TISSUE_DAMAGE : this.organMission ? ORGAN_TISSUE_DAMAGE : 1;
      amount *= boss ? BOSS_TISSUE_DAMAGE : WAVE_TISSUE_DAMAGE;
      this.damageNode(node, amount);
      noteHarm(this.harm, enemy, { node, amount, clock: this.clock });
    }
    const impact = { type: 'damage', target, amount, id: enemy.id, x: origin.x, y: origin.y, z: origin.z };
    if (player?.id != null) impact.playerId = player.id;
    if (target === 'tissue') impact.nodeId = node.id;
    if (enemy.boss) impact.boss = enemy.boss;
    if (enemy.branch) impact.branch = enemy.branch;
    if (enemy.attackAnchor === origin) impact.anchor = 'gash';
    this.events.push(impact);
    this.ai.emit('combat', origin, { owner: enemy.id, radius: 16 });
  }

  attackPlayer() {
    return this.player;
  }

  chooseAttackPlayer() {
    return this.player;
  }

  advanceEnemies(dt) {
    this.ai.begin(dt);
    for (const enemy of this.enemies) {
      if (enemy.type === 'colony') continue;
      if (enemy.nest) { advanceNest(this, enemy, dt, FRAGMENT); continue; }
      if (enemy.boss || enemy.segmentOf) { stepLevelBoss(this, enemy, dt); continue; }
      if (enemy.arriving > 0) { this.comeIn(enemy, dt); continue; }
      // Stunned (stun charge, a bash) pathogens hang in place and do nothing until it wears off.
      if (enemy.stunRemaining > 0) {
        knockBack(this, enemy, dt);
        enemy.stunRemaining = Math.max(0, enemy.stunRemaining - dt);
        enemy.slowRemaining = Math.max(0, (enemy.slowRemaining ?? 0) - dt);
        continue;
      }
      const spec = enemy.fragment ? FRAGMENT : SPECIES[enemy.type];
      const reinforced = !!this.reinforcement && this.reinforcement.branch === enemy.branch;
      const speedFactor = (reinforced ? REINFORCED_SPEED : 1) * (enemy.slowRemaining > 0 ? TURRET_SLOW_FACTOR : 1) * (enemy.speedScale ?? 1);
      enemy.slowRemaining = Math.max(0, enemy.slowRemaining - dt);
      if (reinforced && enemy.inletHold > 0) { enemy.inletHold -= dt; continue; }
      // The guided first breach retains its authored, guaranteed demonstration.
      if (enemy.tutorial) { this.advanceBacillus(enemy, dt, spec, speedFactor); continue; }
      const controller = this.ai.controllers.get(enemy.id);
      if (!controller) continue;
      controller.tick(dt);
      if (enemy.behavior === 'laser') { stepRogueBot(this, enemy, dt, spec, speedFactor, controller); continue; }
      if (enemy.behavior === 'rifle') { stepNanonaut(this, enemy, dt, spec, speedFactor, controller); continue; }
      if (enemy.behavior === 'bacillus') {
        const defensive = BACILLUS_DEFENSIVE.includes(controller.action) && !enemy.attackAnchor;
        if (defensive) {
          enemy.latched = false; enemy.attackingTissue = false;
          this.setEnemyAction(enemy, 'idle');
          controller.move(dt, spec.speed * speedFactor);
        } else this.advanceBacillus(enemy, dt, spec, speedFactor, controller);
        continue;
      }
      if (enemy.action !== 'idle') {
        enemy.node.underAttack ||= enemy.attackingTissue;
        if (enemy.behavior === 'virus') this.advanceVirusAttack(enemy, dt, spec);
        else this.advanceSporeAttack(enemy, dt);
        continue;
      }
      // A swift elite recovers from its attacks sooner.
      enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt / (enemy.cooldownScale ?? 1));
      this.hover(enemy, spec.y, 3.2, enemy.id * 1.7, .24, dt);
      const target = controller.attackTarget();
      const attacksSuit = controller.targetKey?.startsWith('player:');
      const distance = target ? Math.hypot(target.x - enemy.x, target.z - enemy.z) : Infinity;
      const range = enemy.behavior === 'virus' ? (attacksSuit ? VIRUS_RANGE : 2.7) : (attacksSuit ? SPORE_RANGE : 3.4);
      if (target && distance <= range + .04) enemy.heading = Math.atan2(target.x - enemy.x, target.z - enemy.z);
      const defensive = DRIFTER_DEFENSIVE.includes(controller.action);
      const tooClose = attacksSuit && enemy.behavior === 'spore' && distance < controller.profile.preferredDistance * .65;
      enemy.lungeCooldown = Math.max(0, (enemy.lungeCooldown ?? LUNGE.cooldown * Math.random()) - dt);
      if (enemy.behavior === 'virus' && attacksSuit && !defensive && enemy.attackCooldown === 0 && enemy.lungeCooldown === 0 &&
          distance > VIRUS_RANGE + .8 && distance < LUNGE.range && clearSegment(this.obstacles, enemy, target) &&
          lunging(this.enemies) < LUNGE.max) {
        enemy.lungeCooldown = LUNGE.cooldown;
        this.setEnemyAction(enemy, 'virus-coil');
        enemy.actionTarget = 'player';
        enemy.actionPlayerId = target.id;
        this.attackEvent(enemy, 'windup', 'player');
        continue;
      }
      enemy.attackingTissue = !defensive && !attacksSuit && distance <= range + .04;
      enemy.node.underAttack ||= enemy.attackingTissue;
      if (!defensive && !tooClose && target && distance <= range + .04 && enemy.attackCooldown === 0 &&
          clearSegment(this.obstacles, enemy, target) && this.ai.director.acquire(enemy, attacksSuit ? 'player' : 'tissue', enemy.behavior === 'spore' ? 3 : 1.6, attacksSuit ? target : null)) {
        this.startEnemyAttack(enemy, target, attacksSuit ? 'player' : 'tissue');
      } else {
        const stop = !defensive && !tooClose && target && !CIRCLING.includes(controller.action) ? Math.max(0, range - .2) : 0;
        controller.move(dt, (spec.speed + (this.wave - 1) * WAVE_PACE) * speedFactor, stop);
      }
    }
    this.ai.end();
  }

  // Pathogens flow around solid scenery instead of drifting through it.
  skirtObstacles(enemy) {
    const base = (enemy.y ?? 0) - (SPECIES[enemy.type]?.y ?? 0);
    for (let index = 0; index < this.obstacles.length; index++) {
      const obstacle = this.obstacles[index], x = obstacle[0], z = obstacle[1];
      const dx = enemy.x - x;
      const dz = enemy.z - z;
      const gap = Math.hypot(dx, dz);
      const reach = obstacle[2] + enemy.radius * .5;
      if (gap >= reach || gap < 1e-4) continue;
      // A pathogen up on (or floating over) a low obstacle, a clot or a mound, moves across it:
      // crawlers walk its surface and floating pathogens drift over the top.
      const solid = this.solids?.[index];
      if (solid && climbable(solid) && base >= solidTopAt([solid], enemy.x, enemy.z) - .3) continue;
      // Slide along the surface on the side it was already heading for.
      const side = dx * Math.cos(enemy.heading) - dz * Math.sin(enemy.heading) >= 0 ? -1 : 1;
      enemy.x = x + dx / gap * reach + dz / gap * side * .04;
      enemy.z = z + dz / gap * reach - dx / gap * side * .04;
    }
  }

  startEnemyAttack(enemy, target, targetName) {
    if (enemy.behavior === 'laser') return startBotLaser(this, enemy, target, targetName);
    enemy.actionTarget = targetName;
    enemy.actionPlayerId = targetName === 'player' ? target.id : null;
    enemy.attackOrigin = { x: enemy.x, y: enemy.y, z: enemy.z };
    enemy.attackPoint = { x: target.x, y: target.y, z: target.z };
    const controller = this.ai.controllers.get(enemy.id);
    if (controller && enemy.behavior === 'spore') enemy.attackPoint = controller.aim(target, SPORE_SPEED);
    // Aimed at a suit up on a clot or mound: its line of attack runs over the obstacle.
    if ((target.feet ?? 0) > .3) enemy.attackPoint.feet = target.feet;
    if (enemy.behavior === 'virus') {
      // Leave the virus on the near side of what it strikes so it stays shootable.
      const dx = enemy.x - target.x;
      const dz = enemy.z - target.z;
      const distance = Math.max(0.01, Math.hypot(dx, dz));
      // One already inside the tissue comes back out to strike.
      const offset = targetName === 'tissue' ? TISSUE_STRIKE : Math.min(distance, POUNCE.reach);
      enemy.attackPoint.x += dx * offset / distance;
      enemy.attackPoint.z += dz * offset / distance;
    }
    this.setEnemyAction(enemy, enemy.behavior + '-windup');
    this.attackEvent(enemy, 'windup', targetName);
  }

  advanceVirusAttack(enemy, dt, spec) {
    if (enemy.action === 'cling') { advanceCling(this, enemy, dt); return; }
    if (enemy.action === 'virus-coil') {
      if (this.advanceAction(enemy, dt, LUNGE.coil)) this.setEnemyAction(enemy, 'virus-dash');
      return;
    }
    if (enemy.action === 'virus-dash') {
      // Straight at the suit, until pouncing range; then the usual pounce follows.
      const player = this.attackPlayer(enemy.actionPlayerId);
      const done = this.advanceAction(enemy, dt, LUNGE.dash);
      if (player && player.health > 0) {
        const dx = player.x - enemy.x, dz = player.z - enemy.z, gap = Math.hypot(dx, dz);
        const slow = (enemy.slowRemaining > 0 ? TURRET_SLOW_FACTOR : 1) * (enemy.speedScale ?? 1);
        const step = Math.min(LUNGE.speed * slow * dt, Math.max(0, gap - (VIRUS_RANGE - .4)));
        if (gap > 1e-3) { enemy.x += dx / gap * step; enemy.z += dz / gap * step; enemy.heading = Math.atan2(dx, dz); }
        this.skirtObstacles(enemy);
        if (gap - step <= VIRUS_RANGE - .3) { this.setEnemyAction(enemy, 'idle'); return; }
      }
      if (done || !player || player.health <= 0) this.setEnemyAction(enemy, 'idle');
      return;
    }
    if (enemy.action === 'virus-windup') {
      if (this.advanceAction(enemy, dt, VIRUS_WINDUP)) {
        const target = enemy.actionTarget === 'player' ? this.attackPlayer(enemy.actionPlayerId) : enemy.node;
        if (!target || target.health <= 0 || !clearSegment(this.obstacles, enemy.attackOrigin, enemy.attackPoint, enemy.radius * .5)) {
          this.ai.controllers.get(enemy.id)?.memory.fail('attack obstructed or target destroyed', this.clock);
          this.ai.director.release(enemy.id);
          enemy.attackCooldown = .4;
          this.setEnemyAction(enemy, 'idle');
          return;
        }
        this.setEnemyAction(enemy, 'virus-pounce');
        this.attackEvent(enemy, 'release', enemy.actionTarget);
      }
      return;
    }
    if (enemy.action === 'virus-pounce') {
      const landed = this.advanceAction(enemy, dt, VIRUS_POUNCE);
      const progress = enemy.actionProgress;
      const from = enemy.attackOrigin;
      const to = enemy.attackPoint;
      // The blow lands on the visor (the attack point), but the body behind it stops short of it. A
      // Grip Phage goes all the way in: it holds on there.
      const run = Math.max(.01, Math.hypot(to.x - from.x, to.z - from.z));
      const short = enemy.actionTarget === 'player' && !spec.grip ? enemy.radius + POUNCE.clear - POUNCE.reach : 0;
      const travel = progress * Math.max(0, 1 - short / run);
      enemy.x = from.x + (to.x - from.x) * travel;
      enemy.y = from.y + (to.y - from.y) * progress + 0.52 * Math.sin(Math.PI * progress);
      enemy.z = from.z + (to.z - from.z) * travel;
      if (!landed) return;

      const player = enemy.actionTarget === 'player' ? this.attackPlayer(enemy.actionPlayerId) : null;
      const hitsSuit = !!player && player.health > 0 && Math.hypot(to.x - player.x, to.z - player.z) < 1.06 && clearSegment(this.obstacles, enemy.attackOrigin, player);
      const hitsTissue = enemy.actionTarget === 'tissue' && enemy.node.health > 0;
      if (hitsSuit || hitsTissue) this.damageTarget(enemy, enemy.actionTarget, hitsSuit ? spec.suitDamage : spec.tissueDamage);
      this.attackEvent(enemy, hitsSuit || hitsTissue ? 'impact' : 'miss', enemy.actionTarget);
      // A Grip Phage that lands on a living, undodged suit holds on (grip-phage.mjs).
      if (hitsSuit && spec.grip && player.health > 0 && !(player.guardUntil > this.clock) && startCling(this, enemy, player)) return;
      this.setEnemyAction(enemy, 'virus-recover');
      return;
    }
    const recovered = this.advanceAction(enemy, dt, VIRUS_RECOVERY);
    if (enemy.actionTarget === 'player') this.rebound(enemy, dt);
    if (recovered) {
      enemy.attackCooldown = enemy.actionTarget === 'tissue' ? 0.12 : 0.34;
      this.setEnemyAction(enemy, 'idle');
      this.ai.director.release(enemy.id);
    }
  }

  // Having struck a suit, it bounces back off it the way it came, so the next pounce has a run-up and
  // the suit can see what is on it.
  rebound(enemy, dt) {
    const player = this.attackPlayer(enemy.actionPlayerId);
    if (!player) return;
    const dx = enemy.x - player.x, dz = enemy.z - player.z, gap = Math.hypot(dx, dz);
    const room = enemy.radius + POUNCE.clear + POUNCE.rebound - gap;
    if (room <= 0) return;
    // Fast off the suit, easing to a stop.
    const step = room * (1 - Math.exp(-dt * POUNCE.ease));
    const x = gap > .05 ? dx / gap : -Math.sin(enemy.heading), z = gap > .05 ? dz / gap : -Math.cos(enemy.heading);
    const to = { x: enemy.x + x * step, z: enemy.z + z * step };
    if (!clearSegment(this.obstacles, enemy, to, enemy.radius * .5)) return;
    enemy.x = to.x; enemy.z = to.z;
    this.confineToRim(enemy);
  }

  advanceSporeAttack(enemy, dt) {
    if (enemy.action === 'spore-windup') {
      if (this.advanceAction(enemy, dt, SPORE_WINDUP)) {
        this.launchSpore(enemy);
        this.setEnemyAction(enemy, 'spore-recover');
      }
      return;
    }
    if (this.advanceAction(enemy, dt, SPORE_RECOVERY)) {
      enemy.attackCooldown = enemy.actionTarget === 'tissue' ? 0.12 : 0.38;
      const controller = this.ai.controllers.get(enemy.id);
      if (controller && enemy.actionTarget === 'player') {
        controller.cooldowns.pursue = this.clock + .8;
        controller.nextDecision = this.clock;
      }
      this.setEnemyAction(enemy, 'idle');
    }
  }

  // True if raised ground stands above the straight line between two points.
  terrainBlocks(from, to) {
    if (!this.terrain?.length) return false;
    for (let i = 1; i < 12; i++) {
      const t = i / 12;
      const y = from.y + (to.y - from.y) * t;
      if (groundHeight(this.terrain, from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t, this.clock) > y - .1) return true;
    }
    return false;
  }

  // Floating pathogens rise toward a suit standing up on raised ground nearby, so a perch is an
  // advantage, not a hiding place.
  perchLift(enemy, dt) {
    let lift = 0;
    for (const { player } of this.activeSuits()) {
      if (player.health <= 0 || !((player.feet ?? 0) > .3)) continue;
      const distance = Math.hypot(player.x - enemy.x, player.z - enemy.z);
      if (distance < 12) lift = Math.max(lift, player.feet * (1 - Math.max(0, distance - 5) / 7));
    }
    enemy.perchLift = (enemy.perchLift ?? 0) + (lift - (enemy.perchLift ?? 0)) * Math.min(1, dt * 2.5);
    return enemy.perchLift;
  }

  // Raised ground and low scenery under a point: a crawler walks on both, so one that climbs a
  // clot after a suit rides up its surface.
  groundUnder(point) {
    const terrain = this.terrain?.length ? groundHeight(this.terrain, point.x, point.z, this.clock) : 0;
    return Math.max(terrain, this.overLowScenery(point));
  }

  // How far a hovering pathogen wants to sit above its usual height: over raised ground it floats
  // clear of the top instead of sinking into it, and near a perched suit it rises to meet it. It
  // looks a little way ahead too, so it starts to climb before it reaches a shelf's edge.
  hoverLift(enemy, dt) {
    const top = Math.max(this.overLowScenery(enemy), this.overLowScenery(ahead(enemy)));
    // Over a clot or mound it floats clear of the top.
    const clear = top ? top + (enemy.radius ?? .6) * .7 + .15 - (SPECIES[enemy.type]?.y ?? 1.4) : 0;
    return Math.max(this.perchLift(enemy, dt), this.groundAhead(enemy), top, clear);
  }

  // The higher of the raised ground under a pathogen and that just ahead of it.
  groundAhead(enemy) {
    if (!this.terrain?.length) return 0;
    const next = ahead(enemy);
    return Math.max(groundHeight(this.terrain, enemy.x, enemy.z, this.clock), groundHeight(this.terrain, next.x, next.z, this.clock));
  }

  // Floats a pathogen at `rest` metres, bobbing `sway` metres either way, above whatever is under
  // it. Its height is only ever eased, from wherever it is now: over a shelf's sheer edge, off a
  // pounce that ended at a suit's visor or out of a stun, it drifts to its place and never snaps.
  hover(enemy, rest, pace, phase, sway, dt, lift = this.hoverLift(enemy, dt)) {
    const now = enemy.y - rest - Math.sin((this.clock - dt) * pace + phase) * sway;
    const step = (lift - now) * (1 - Math.exp(-dt * (lift > now ? HOVER.rise : HOVER.sink)));
    enemy.y = rest + Math.sin(this.clock * pace + phase) * sway + now + clamp(step, -HOVER.speed * dt, HOVER.speed * dt);
  }

  // The top of the low scenery (a clot, a mound) under a point, or 0.
  overLowScenery(point) {
    this.lowScenery ??= (this.solids ?? []).filter(climbable);
    return this.lowScenery.length ? solidTopAt(lowSceneryNear(this.lowScenery, point.x, point.z), point.x, point.z) : 0;
  }

  launchSpore(enemy) {
    const aim = enemy.attackPoint;
    const controller = this.ai.controllers.get(enemy.id);
    const target = enemy.actionTarget === 'player' ? this.attackPlayer(enemy.actionPlayerId) : enemy.node;
    if (controller && (!target || target.health <= 0 || !clearSegment(this.obstacles, enemy, aim))) {
      controller.memory.fail('spit obstructed or target destroyed', this.clock);
      this.ai.director.release(enemy.id);
      this.attackEvent(enemy, 'miss', enemy.actionTarget);
      return;
    }
    const dx = aim.x - enemy.x;
    const dy = aim.y - enemy.y;
    const dz = aim.z - enemy.z;
    const distance = Math.hypot(dx, dy, dz);
    const scale = SPORE_SPEED / Math.max(0.01, distance);
    const shot = {
      id: this.nextProjectileId++, owner: enemy,
      target: enemy.actionTarget, targetPlayerId: enemy.actionPlayerId,
      targetNodeId: enemy.nodeId,
      x: enemy.x, y: enemy.y, z: enemy.z,
      vx: dx * scale, vy: dy * scale, vz: dz * scale, radius: SPORE_RADIUS,
      arming: SPORE_ARM_TIME,
      lifetime: Math.max(0.4, distance / SPORE_SPEED + 0.32),
    };
    // A suit up on raised ground, or raised ground in the way, gets a lobbed spit that arcs over.
    const perched = target === this.attackPlayer(enemy.actionPlayerId) && (target?.feet ?? 0) > .35;
    if (perched || this.terrainBlocks(enemy, aim)) {
      const flat = Math.hypot(dx, dz);
      const time = Math.max(.6, flat / (SPORE_SPEED * .85));
      Object.assign(shot, {
        vx: dx / time, vz: dz / time, vy: (dy + .5 * SPORE_GRAVITY * time * time) / time,
        gravity: SPORE_GRAVITY, lob: true, lifetime: time + .4,
      });
    }
    this.projectiles.push(shot);
    this.attackEvent(enemy, 'release', enemy.actionTarget);
  }

  advanceProjectiles(dt) {
    let active = 0;
    for (const projectile of this.projectiles) {
      const { owner, target, vx, vy, vz } = projectile;
      const from = { x: projectile.x, y: projectile.y, z: projectile.z };
      const travel = Math.min(dt, projectile.lifetime);
      const dx = vx * travel;
      const dy = vy * travel - .5 * (projectile.gravity ?? 0) * travel * travel;
      const dz = vz * travel;
      if (projectile.gravity) projectile.vy -= projectile.gravity * travel;
      // Spit splashes against raised ground it runs into.
      if (this.terrain?.length && groundHeight(this.terrain, from.x + dx, from.z + dz, this.clock) > from.y + dy) {
        this.attackEvent(owner, 'miss', target, { x: from.x + dx, y: from.y + dy, z: from.z + dz }, projectile.targetPlayerId);
        continue;
      }
      // Colony spit starts inside a valve sleeve and leaves through the aperture. Other spit
      // splashes on scenery taller than it where it is (it passes over a low clot or mound).
      if (!projectile.colony && solidTopAt(this.solids ?? [], from.x + dx, from.z + dz) > from.y + dy) {
        this.attackEvent(owner, 'miss', target, from, projectile.targetPlayerId);
        continue;
      }
      const objective = target === 'player' ? this.attackPlayer(projectile.targetPlayerId)
        : this.nodes.find(node => node.id === projectile.targetNodeId) ?? owner.node;
      if (objective?.health > 0 && projectile.arming <= travel) {
        const tx = objective.x - from.x;
        const ty = objective.y - from.y;
        const tz = objective.z - from.z;
        const lengthSquared = dx * dx + dy * dy + dz * dz;
        const armedStart = travel > 0 ? Math.min(1, projectile.arming / travel) : 0;
        const nearest = lengthSquared ? clamp((tx * dx + ty * dy + tz * dz) / lengthSquared, armedStart, 1) : 0;
        const radius = projectile.radius + (target === 'player' ? 0.61 : 1.08);
        if (Math.hypot(tx - dx * nearest, ty - dy * nearest, tz - dz * nearest) <= radius) {
          const impact = { x: from.x + dx * nearest, y: from.y + dy * nearest, z: from.z + dz * nearest };
          const spec = projectile.colony ? SPECIES.colony : SPECIES.spore;
          this.damageTarget(owner, target, target === 'player' ? spec.suitDamage : spec.tissueDamage, impact, projectile.targetPlayerId, objective);
          this.attackEvent(owner, 'impact', target, impact, projectile.targetPlayerId);
          continue;
        }
      }

      projectile.x += dx;
      projectile.y += dy;
      projectile.z += dz;
      projectile.arming = Math.max(0, projectile.arming - travel);
      projectile.lifetime -= travel;
      if (projectile.lifetime <= 0) {
        this.attackEvent(owner, 'miss', target, projectile, projectile.targetPlayerId);
      } else {
        this.projectiles[active++] = projectile;
      }
    }
    this.projectiles.length = active;
  }
}

// Layout the boss code needs without importing this module back.
Object.assign(Simulation, { arena: ARENA, entrances: ENTRANCES, junctionInlets: JUNCTION_INLETS, fragment: FRAGMENT });
