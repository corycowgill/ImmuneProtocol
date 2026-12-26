// How the scripted players decide what to do, and how well their hands do it: aiming, steering, dodging hazards and boss attacks,
// and going to objectives. Shared by the headless balance runs (balance-bot.mjs) and the browser
// playthrough check (tools/performance/soak.mjs), which is why it has no Node-only imports.
import { ARENA, TISSUE_SOLID_RADIUS, withinHazard } from '../../dist/simulation.mjs';
import { HAZARD_CLEARANCE, groundHeight, terrainFor } from '../../dist/terrain.mjs';
import { HEART_VALVES } from '../../dist/heart-chamber.mjs';
import { grippedBy } from '../../dist/grip-phage.mjs';
import { clearSegment } from '../../dist/ai-navigation.mjs';
import { ABILITIES, abilityState } from '../../dist/abilities.mjs';

// Solid scenery in the current arena; the bot walks around it instead of pushing into it.
let obstacles = [];
export function setObstacles(list) { obstacles = list; }

function steer(player, x, z, input, sprint, solids = obstacles) {
  let dx = x - player.x;
  let dz = z - player.z;
  const distance = Math.hypot(dx, dz);
  if (distance < .3) return;
  for (const [ox, oz, size] of solids) {
    const tx = ox - player.x;
    const tz = oz - player.z;
    const gap = Math.hypot(tx, tz);
    // Heading into an obstacle it is touching: turn along its surface, on the shorter side.
    if (gap > size + 1.4 || tx * dx + tz * dz <= 0 || Math.hypot(x - ox, z - oz) < size) continue;
    const side = tx * dz - tz * dx > 0 ? 1 : -1;
    dx = -tz * side + tx * -.25;
    dz = tx * side + tz * -.25;
    const length = Math.hypot(dx, dz);
    dx *= distance / length;
    dz *= distance / length;
    break;
  }
  const sin = Math.sin(player.yaw);
  const cos = Math.cos(player.yaw);
  input.moveX = dx / distance * cos - dz / distance * sin;
  input.moveZ = -(dx / distance * sin + dz / distance * cos);
  input.sprint = sprint;
}

function aim(player, target, jitter) {
  const dx = target.x - player.x;
  const dz = target.z - player.z;
  player.yaw = Math.atan2(-dx, -dz) + (Math.random() - .5) * jitter;
  player.pitch = Math.atan2((target.y ?? 1) - player.y, Math.hypot(dx, dz));
}

export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Raised ground high enough to ride out each arena's acid, contraction or squeeze, as points on
// a grid over the arena (found once per arena).
const refuges = new Map();
function highGround(area) {
  if (!refuges.has(area)) {
    const clearance = HAZARD_CLEARANCE[area], pieces = terrainFor(area), points = [];
    if (clearance != null) {
      for (let x = -ARENA.x; x <= ARENA.x; x += 1.25) for (let z = -ARENA.z; z <= ARENA.z; z += 1.25) {
        if (Math.hypot(x / ARENA.x, z / ARENA.z) < .97 && groundHeight(pieces, x, z) >= clearance + .05) points.push({ x, z });
      }
    }
    refuges.set(area, points);
  }
  return refuges.get(area);
}

// Reads a boss's telegraphed attack the way a player would: sidesteps a charge lane (dashing
// when it is close), backs out of a slam, crush, swipe or bite, gets a pillar between it and the
// Screamer's pulse, and shoots the Rogue Macrophage while it pulls the suit in, which is how a pull
// is broken.
export function dodgeBoss(sim, input) {
  const player = sim.player;
  for (const boss of sim.enemies) {
    if (!boss.boss) continue;
    if (boss.boss === 'macrophage' && (boss.state === 'pull' || boss.state === 'pull-windup') && (boss.victim ?? null) === (player.id ?? null)) {
      aim(player, boss, .03); input.fire = true; input.repair = false;
      continue;
    }
    // The Mega Nano Bot's sweep: jump the beam as it comes across the suit.
    if (boss.laser?.stage === 'fire') {
      const bearing = Math.atan2(player.x - boss.x, player.z - boss.z);
      const gap = Math.abs(Math.atan2(Math.sin(bearing - boss.laser.bearing), Math.cos(bearing - boss.laser.bearing)));
      if (gap < .3 && Math.hypot(player.x - boss.x, player.z - boss.z) < 46) input.jump = true;
    }
    const sign = boss.telegraph;
    if (!sign) continue;
    // A salvo's circles: step out of whichever one the suit stands in.
    if (sign.rings) {
      const ring = sign.rings.find(item => Math.hypot(player.x - item.x, player.z - item.z) < item.radius + 1.2);
      if (ring) {
        const gap = Math.hypot(player.x - ring.x, player.z - ring.z) || .01;
        steer(player, player.x + (player.x - ring.x) / gap * 7 + .5, player.z + (player.z - ring.z) / gap * 7, input, true);
        input.repair = false;
        if (sign.remaining < .35) input.dash = true;
      }
      continue;
    }
    if (sign.kind === 'sweep') continue;
    if (sign.kind === 'pulse') {
      input.repair = false;
      if (!clearSegment(obstacles, boss, player)) { delete input.moveX; delete input.moveZ; continue; }
      let cover = null;
      for (const [x, z, size] of obstacles) {
        const gap = Math.hypot(x - boss.x, z - boss.z) || 1, reach = size + 1.2;
        const spot = { x: x + (x - boss.x) / gap * reach, z: z + (z - boss.z) / gap * reach };
        if (Math.hypot(spot.x / ARENA.x, spot.z / ARENA.z) < .97 && !(cover && distance(cover, player) <= distance(spot, player))) cover = spot;
      }
      if (cover) steer(player, cover.x, cover.z, input, true);
      continue;
    }
    if (sign.kind === 'charge') {
      const dx = sign.toX - sign.x, dz = sign.toZ - sign.z, length = Math.hypot(dx, dz) || 1;
      const ux = dx / length, uz = dz / length;
      const along = (player.x - sign.x) * ux + (player.z - sign.z) * uz;
      const across = (player.x - sign.x) * -uz + (player.z - sign.z) * ux;
      if (along < -2 || along > (sign.length ?? length) + 4 || Math.abs(across) > sign.radius + 2.5) continue;
      const side = across >= 0 ? 1 : -1;
      steer(player, player.x - uz * side * 6, player.z + ux * side * 6, input, true);
      input.repair = false;
      if (sign.remaining < .45) input.dash = true;
      continue;
    }
    const cx = sign.kind === 'volley' ? sign.x : sign.x, cz = sign.z;
    const gap = Math.hypot(player.x - cx, player.z - cz);
    if (gap > sign.radius + 1.5) continue;
    const away = gap > .01 ? 1 / gap : 1;
    steer(player, player.x + (player.x - cx) * away * 8, player.z + (player.z - cz) * away * 8, input, true);
    input.repair = false;
    if (sign.remaining < .35) input.dash = true;
  }
}

// Takes cover from the organ hazard the way a player would once warned: onto raised ground high
// enough to clear it where the arena has some, otherwise out of the hazard's zone, still shooting.
export function dodgeHazard(sim, input, memory) {
  let organ = sim.organ;
  const player = sim.player;
  if (!organ || !['warning', 'active'].includes(organ.phase)) { memory.refuge = null; return; }
  const clearance = HAZARD_CLEARANCE[sim.area];
  const spots = highGround(sim.area);
  if (globalThis.process?.env.HAZARD_DEBUG && Math.round(sim.clock * 10) % 5 === 0) console.log('hz', organ.phase, sim.clock.toFixed(1), 'feet', (player.feet ?? 0).toFixed(2), 'refuge', memory.refuge ? distance(memory.refuge, player).toFixed(1) : '-', 'pos', player.x.toFixed(1), player.z.toFixed(1), 'hp', player.health.toFixed(0));
  if (clearance != null && spots.length) {
    // Safe once standing on ground high enough (not merely in the air above the acid).
    const ground = groundHeight(terrainFor(sim.area), player.x, player.z);
    const airborne = (player.feet ?? 0) - ground > .05;
    if (ground >= clearance && !airborne) {
      delete input.moveX; delete input.moveZ;
      input.repair = false;
      return;
    }
    memory.refuge ??= spots.reduce((best, spot) => distance(spot, player) < distance(best, player) ? spot : best);
    // Keep moving onto it while in the air, and jump the sheer edge of a shelf or fold from the floor.
    steer(player, memory.refuge.x, memory.refuge.z, input, true);
    input.repair = false;
    if (distance(memory.refuge, player) < 3 && !airborne) input.jump = true;
    return;
  }
  // Stay a couple of metres clear of the zone while it is coming or active: chasing a target
  // back into the airway or the resonance is how the bot used to get caught.
  const margin = 2.5;
  const wide = organ.radius ? { ...organ, radius: organ.radius + margin } : { ...organ, width: organ.width + margin * 2, depth: organ.depth + margin * 2 };
  if (!withinHazard(player, wide)) { memory.refuge = null; return; }
  organ = wide;
  if (!memory.refuge || withinHazard(memory.refuge, organ)) {
    memory.refuge = null;
    for (let radius = 3; radius <= 30 && !memory.refuge; radius += 1.5) {
      for (let k = 0; k < 16; k++) {
        const angle = k / 16 * Math.PI * 2;
        const spot = { x: player.x + Math.cos(angle) * radius, z: player.z + Math.sin(angle) * radius };
        if (Math.hypot(spot.x / ARENA.x, spot.z / ARENA.z) < .95 && !withinHazard(spot, organ)) { memory.refuge = spot; break; }
      }
    }
  }
  if (memory.refuge) {
    steer(player, memory.refuge.x, memory.refuge.z, input, true);
    input.repair = false;
  }
}

function hiddenByTissue(sim, player, enemy) {
  const dx = enemy.x - player.x, dy = enemy.y - player.y, dz = enemy.z - player.z, length = Math.hypot(dx, dy, dz) || 1;
  return sim.traceRay(player, { x: dx / length, y: dy / length, z: dz / length }, true, sim.weapon).target !== enemy;
}

// The rules in think() weigh each moment afresh, so the last few pathogens can pull a bot back and
// forth for good: towards a Shellback's back, off to the node under more pressure, and back again.
// A player would pick one and finish it. After STALL seconds in which nothing in the field was hurt,
// the bot does that: it walks to the nearest spot from which one pathogen can be hit, whatever the
// other rules say, and stays on it until it is dead (or HUNT seconds have not been enough).
const STALL = 15, HUNT = 25;
const hittable = enemy => enemy.boss !== 'nanobot' && !(enemy.relayTo != null && !(enemy.relayScale > 0));
const facedBy = (guard, spot) => guard.type === 'guard' &&
  (spot.x - guard.x) * Math.sin(guard.heading) + (spot.z - guard.z) * Math.cos(guard.heading) > .5 * distance(guard, spot);
const open = (sim, spot, enemy) => !facedBy(enemy, spot) && (enemy.boss ? clearSegment(obstacles, spot, enemy) : !hiddenByTissue(sim, spot, enemy));
function hunt(sim, enemies, memory, clock, input) {
  const { player } = sim;
  // The heart's valves and the Mega Virus open on their own clock; think() waits for them.
  if (sim.valve || (sim.boss && sim.boss.state !== 'defeated')) return false;
  let sum = 0;
  for (const enemy of sim.enemies) sum += enemy.health + 1000;
  // Mending tissue is progress too, and there is nothing to finish while nothing is in the field.
  if (sum !== memory.field || !enemies.length || sim.repairing) { memory.field = sum; memory.movedAt = clock; }
  if (memory.hunted && (!sim.enemies.includes(memory.hunted) || memory.hunted.hidden || clock > memory.huntUntil)) memory.hunted = null;
  if (!memory.hunted) {
    if (clock - (memory.movedAt ??= clock) < STALL) return false;
    const rested = enemies.filter(enemy => hittable(enemy) && enemy !== memory.lastHunted);
    memory.hunted = memory.lastHunted = rested.sort((a, b) => distance(a, player) - distance(b, player))[0] ?? null;
    if (!memory.hunted) return false;
    memory.huntUntil = clock + HUNT;
    memory.movedAt = clock;
  }
  const prey = memory.hunted, clear = open(sim, player, prey);
  aim(player, prey, .03 + distance(prey, player) * .0012);
  input.fire = clear && distance(prey, player) < 40;
  if (clear && distance(prey, player) < 14) return true;
  const reach = (prey.radius ?? 1) + 4, solids = [...obstacles, ...sim.nodes.map(node => [node.x, node.z, TISSUE_SOLID_RADIUS])];
  let goal = null;
  for (let k = 0; k < 16; k++) {
    const angle = k / 16 * Math.PI * 2;
    const spot = { x: prey.x + Math.cos(angle) * reach, y: player.y, z: prey.z + Math.sin(angle) * reach };
    if (Math.hypot(spot.x / ARENA.x, spot.z / ARENA.z) > .97 || solids.some(([x, z, size]) => Math.hypot(spot.x - x, spot.z - z) < size + .3)) continue;
    if (open(sim, spot, prey) && !(goal && distance(goal, player) <= distance(spot, player))) goal = spot;
  }
  goal ??= prey;
  steer(player, goal.x, goal.z, input, distance(goal, player) > 8, solids);
  return true;
}

export function think(sim, rover, memory, clock) {
  const { player } = sim;
  const input = {};
  // A Grip Phage on the visor: bash it off first, as a player would (held after a beat to react).
  const grip = grippedBy(sim, player);
  if (grip) {
    memory.grippedAt ??= clock;
    if (clock - memory.grippedAt > .45) input.melee = true;
  } else memory.grippedAt = null;
  const enemies = sim.enemies.filter(enemy => !enemy.hidden && sim.colonyExposed?.(enemy) !== false);
  // With nothing left to fight, a hurt suit walks to a cache it can see (the finale leaves one
  // between its two bosses).
  const cache = !enemies.length && player.health < 90 ? sim.pickups?.[0] : null;
  if (cache) { steer(player, cache.x, cache.z, input, true); return input; }
  if (hunt(sim, enemies, memory, clock, input)) return input;
  const pressure = node => enemies.filter(enemy => enemy.node === node && distance(enemy, node) < 14).length *
    (1 + (100 - node.health) / 50);
  const node = [...sim.nodes].sort(rover
    ? (a, b) => pressure(b) - pressure(a) || a.health - b.health
    : (a, b) => a.health - b.health)[0];
  // After a run of misses the rover gives up on that target for a moment.
  if (rover && memory.misses >= 8 && memory.target) {
    memory.blocked.set(memory.target, clock + 1.5);
    memory.misses = 0;
  }
  let target = null;
  let best = Infinity;
  for (const enemy of enemies) {
    if ((memory.blocked.get(enemy) ?? 0) > clock) continue;
    // The Mega Nano Bot: its shielded hull and a shielded brain turn every shot; its pylons, then
    // its exposed brain, are what to shoot.
    if (enemy.boss === 'nanobot' || (enemy.relayTo != null && !(enemy.relayScale > 0))) continue;
    // Tissue nodes stop shots: a pathogen behind one waits until a clear line opens.
    const covered = !enemy.boss && !enemy.nest && hiddenByTissue(sim, player, enemy);
    const part = enemy.partOf != null ? -25 : 0;
    const score = distance(enemy, player) * .35 + distance(enemy, enemy.node) * (enemy.node === node ? .7 : 1) + (covered ? 30 : 0) + part;
    if (score < best && distance(enemy, player) < 40) {
      best = score;
      target = enemy;
    }
  }
  // With nothing closer to deal with, cross the arena to the nearest brood nest or the boss.
  if (!target) {
    target = enemies.filter(enemy => (enemy.nest || enemy.boss || enemy.segmentOf) && enemy.boss !== 'nanobot' && !(enemy.relayTo != null && !(enemy.relayScale > 0))).sort((a, b) => distance(a, player) - distance(b, player))[0] ?? null;
  }
  if (target !== memory.target) memory.misses = 0;
  memory.target = target;

  const boss = sim.boss?.state === 'defeated' ? null : sim.boss;
  const urgent = target && distance(target, target.node) < 7;
  if (boss && (boss.state === 'exposed' || (boss.state === 'warning' && !urgent))) {
    const core = boss.weakPoint;
    steer(player, core.x, core.z + 9, input, boss.state === 'warning');
    aim(player, core, .03);
    input.fire = boss.state === 'exposed' && boss.openness > .4;
    if (!input.fire && target && distance(target, player) < 18) {
      aim(player, target, .05);
      input.fire = true;
    }
    return input;
  }

  if (target) {
    aim(player, target, .03 + distance(target, player) * .0012);
    input.fire = Math.random() < .8;
  }
  let goal = target && distance(target, node) < 12 ? node : target ?? node;
  // A heart colony is shot from in front of its valve, never walked up to.
  if (target?.type === 'colony') {
    const valve = HEART_VALVES[target.valveIndex];
    goal = { x: valve.x - valve.ox * 11 + valve.lx * 1.5, z: valve.z - valve.oz * 11 + valve.lz * 1.5 };
    if (distance(goal, player) > 3) steer(player, goal.x, goal.z, input, true);
  }
  if (target?.type === 'guard') {
    goal = { x: target.x - Math.sin(target.heading) * 4, z: target.z - Math.cos(target.heading) * 4 };
  }
  if (rover && pressure(node) > 0 && distance(node, player) > 16) goal = node;
  if (distance(goal, player) > (target?.type === 'guard' ? 1 : 6)) steer(player, goal.x, goal.z, input, !target);
  if (!target && node.health < 100 && distance(node, player) > 3) steer(player, node.x, node.z, input, true);

  // A pathogen hidden behind a tissue node (nodes are solid): walk round the node to its side.
  if (target && !target.boss && !target.nest && target.node && distance(target, target.node) < 6 && hiddenByTissue(sim, player, target)) {
    const n = target.node, dx = target.x - n.x, dz = target.z - n.z, d = Math.hypot(dx, dz) || 1;
    // Beside it, a little round the node from where it latched, so the suit does not walk into it.
    const turn = .55, cos = Math.cos(turn), sin = Math.sin(turn);
    const ux = (dx * cos - dz * sin) / d, uz = (dx * sin + dz * cos) / d;
    steer(player, n.x + ux * 4.4, n.z + uz * 4.4, input, false);
  }
  // Objectives wait for a quiet moment.
  const quiet = !target || (distance(target, player) > 16 && !urgent);
  // An open gash drains its node until someone stands on it and seals it.
  if (sim.gash && quiet) {
    delete input.moveX;
    delete input.moveZ;
    if (sim.nearGash) {
      input.repair = true;
      input.fire = false;
    } else steer(player, sim.gash.x, sim.gash.z, input, true);
    return input;
  }
  const valve = sim.gastric?.stage === 'intake' ? sim.gastric.intake : sim.gastric?.stage === 'drain' ? sim.gastric.drain : null;
  if (valve && quiet) {
    delete input.moveX;
    delete input.moveZ;
    if (sim.nearGastricValve === valve) {
      input.repair = true;
      input.fire = false;
    } else steer(player, valve.x, valve.z, input, true);
  }
  const port = sim.airway?.ports.find(item => !item.open);
  if (port && quiet) {
    const blocked = sim.nodes.find(item => item.id === port.nodeId);
    delete input.moveX;
    delete input.moveZ;
    if (distance(blocked, player) < 3.5) {
      input.repair = true;
      input.fire = false;
    } else steer(player, blocked.x, blocked.z, input, true);
  }
  const wounded = sim.nodes.find(item => distance(item, player) < 5 && item.health < 100);
  if (wounded && (!target || distance(target, player) > 14)) {
    input.repair = true;
    input.fire = false;
  }
  return input;
}

// Two cards ask for something the rules above never do, and whoever takes one does it: a dash through
// pathogens that are close together, and mending the tissue while pathogens are at it.
const LANE = ABILITIES.dash.speed * ABILITIES.dash.time;
function playCards(sim, input) {
  const { player, boosts } = sim, clear = sim.enemies.filter(enemy => !enemy.hidden && enemy.type !== 'colony');
  if (boosts?.includes('lysozyme') && !input.repair && abilityState(sim).dashCooldown === 0) {
    const through = to => {
      const reach = distance(to, player) || 1, ux = (to.x - player.x) / reach, uz = (to.z - player.z) / reach;
      return clear.filter(enemy => {
        const along = (enemy.x - player.x) * ux + (enemy.z - player.z) * uz;
        return along > 0 && along < LANE && Math.abs((enemy.x - player.x) * uz - (enemy.z - player.z) * ux) < enemy.radius + .8;
      }).length;
    };
    const lane = clear.filter(enemy => distance(enemy, player) < LANE).map(to => ({ to, met: through(to) })).sort((a, b) => b.met - a.met)[0];
    if (lane?.met >= 2) { steer(player, lane.to.x, lane.to.z, input, true, []); input.dash = true; }
  }
  if (boosts?.includes('complement') && !input.dash) {
    const torn = sim.nodes.find(node => node.health < 100 && distance(node, player) < 5);
    if (torn && clear.filter(enemy => distance(enemy, torn) < 12).length >= 2 && !clear.some(enemy => distance(enemy, player) < 3.5)) {
      input.repair = true;
      input.fire = false;
    }
  }
}

// How well a scripted player's hands follow what think() decides. `stock` hands are perfect: they snap
// onto a target in one step and react at once, which hides most of what a person finds hard. The others
// turn at a limited rate (radians a second), take `react` seconds to start toward a new target, hold an
// aim that wanders off it, fire only when nearly on target (`window` radians), and miss some of the
// warnings (`miss`, a share of them).
export const HANDS = Object.freeze({
  stock: null,
  good: Object.freeze({ turn: 8, react: .18, wander: .008, window: .06, miss: 0 }),
  average: Object.freeze({ turn: 4.5, react: .28, wander: .016, window: .07, miss: .1 }),
  novice: Object.freeze({ turn: 2.6, react: .5, wander: .03, window: .09, miss: .35 }),
});

const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// One decision for a player with the given hands: think(), the dodges, then what the hands make of it.
// `state` is theirs to keep between steps (start with {}), `dodge: false` leaves warnings unheeded.
export function play(sim, rover, memory, clock, step, hands = null, state = {}, dodge = true) {
  const { player } = sim, { yaw, pitch } = player;
  if (!hands) {
    const input = think(sim, rover, memory, clock);
    playCards(sim, input);
    if (dodge) { dodgeHazard(sim, input, memory); dodgeBoss(sim, input); }
    return input;
  }
  // A person shoots back at whoever is shooting at them: a soldier that has just hit this suit.
  for (const event of sim.events ?? []) {
    if (event.type !== 'damage' || event.target !== 'player') continue;
    if (sim.enemies.some(enemy => enemy.id === event.id && enemy.type === 'nanonaut')) { state.shotBy = event.id; state.shotUntil = clock + 2.5; }
  }
  const everyone = sim.enemies, shooter = clock < (state.shotUntil ?? 0) ? everyone.find(enemy => enemy.id === state.shotBy) : null;
  if (shooter && distance(shooter, player) < 30) sim.enemies = [shooter];
  const input = think(sim, rover, memory, clock);
  sim.enemies = everyone;
  playCards(sim, input);
  // A warning is noticed or not once, when it starts.
  if (sim.organ?.phase !== state.phase) {
    state.phase = sim.organ?.phase;
    if (state.phase === 'warning') state.missed = Math.random() < hands.miss;
  }
  if (dodge && !state.missed) dodgeHazard(sim, input, memory);
  if (dodge && Math.random() > hands.miss) dodgeBoss(sim, input);

  const drift = scale => (Math.random() - .5) * hands.wander * scale * Math.sqrt(step) * 6;
  state.offYaw = (state.offYaw ?? 0) * (1 - 1.5 * step) + drift(1);
  state.offPitch = (state.offPitch ?? 0) * (1 - 1.5 * step) + drift(.6);
  const turn = wrap(player.yaw + state.offYaw - yaw), most = hands.turn * step;
  if (Math.abs(turn) > .4 && !state.turning) { state.turning = true; state.wait = hands.react * (.7 + Math.random() * .6); }
  if (Math.abs(turn) < .1) state.turning = false;
  state.wait = Math.max(0, (state.wait ?? 0) - step);
  const turned = state.wait > 0 ? 0 : Math.max(-most, Math.min(most, turn)), left = turn - turned;
  // The feet still go where they were meant to, whichever way the suit faces.
  if (input.moveX !== undefined) {
    const { moveX, moveZ } = input, cos = Math.cos(left), sin = Math.sin(left);
    input.moveX = moveX * cos - moveZ * sin;
    input.moveZ = moveX * sin + moveZ * cos;
  }
  player.pitch = pitch + Math.max(-most, Math.min(most, player.pitch + state.offPitch - pitch));
  player.yaw = yaw + turned;
  if (Math.abs(left) > hands.window) input.fire = false;
  return input;
}

// Picks one of the boosts on offer between waves (boosts.mjs), at random, a couple of seconds after they
// appear. Returns the id it took, or null.
export function pickBoost(sim, state, clock) {
  if (!sim.boostOffer?.length) { state.offeredAt = null; return null; }
  state.offeredAt ??= clock;
  if (clock - state.offeredAt < 2) return null;
  const id = sim.boostOffer[Math.floor(Math.random() * sim.boostOffer.length)];
  return sim.takeBoost(id) ? id : null;
}
