// How pathogens look in the arena: a pooled 3D model per enemy, posed each frame from the
// simulation (drift, spin, attack wind-ups, latching tethers, nests and bosses), and the spore
// globules in flight. Called through World's methods of the same names.
import * as THREE from './vendor/three.module.js';
import { ARRIVAL, OBJECTIVE } from './simulation.mjs';
import { addHostileRim, addPathogenRim, animatePathogen, cloneEnemyModel, createGuardCarapace, pathogenMotion, reapplyMachineGrime } from './enemy-models.mjs';
import { healWounds, settleWounds, woundBody } from './wounds.mjs';
import { createNanonautRig, updateNanonautView } from './nanonaut-view.mjs';
import { useLods } from './mesh-lod.mjs';
import { RIFLE } from './nanonaut.mjs';
import { BOSS_FLOATS } from './level-bosses.mjs';
import { poseBoss, poseNanobot } from './boss-motion.mjs';
import { ELITES } from './elites.mjs';
import { dressNanobot, hideNanobot, releaseNanobot } from './nanobot-view.mjs';
import { membraneMaps } from './arena-textures.mjs';
import { TAU, UP, floorHeight, groundLevel, baseFloorHeight, addMesh } from './arena-scene.mjs';

const FORWARD = new THREE.Vector3(0, 0, 1);
const HIT_FLASH = new THREE.Color(0xfff0e0);
const WHITE_HOT = new THREE.Color(0xfff2d8);
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
// An angle as the same turn between -PI and PI. (Its trigonometric form cost more than the rest of a pose.)
const shortest = angle => angle > Math.PI || angle < -Math.PI ? angle - TAU * Math.round(angle / TAU) : angle;
// Scratch vectors for a machine's laser beam, reused every frame.
const LASER_FROM = new THREE.Vector3(), LASER_TO = new THREE.Vector3(), LASER_DIRECTION = new THREE.Vector3();

// Grounds a pathogen with a contact shadow on the floor beneath it. The shadow spreads and fades
// as the model rises, so height above the floor reads at a glance and hovering species no longer
// look composited in.
function placeShadow(world, enemy, view, spread, lift = .045) {
  const radius = enemy.radius || .9;
  const ground = groundLevel(enemy.x, enemy.z, world.clock);
  const height = Math.max(0, view.model.position.y - radius * .8 - ground);
  view.shadow.position.set(enemy.x, ground + lift, enemy.z);
  view.shadow.scale.setScalar(radius * spread * (1 + height * .16));
  view.shadow.material.opacity = world.shadowMaterial.opacity * Math.exp(-height / 3);
}

// A boss covers metres of floor and most are longer than they are wide, so its shadow takes the shape
// of its body: half its width and half its length at unit scale, turned with it.
const FOOTPRINT = { thrombus: [.8, .92], leech: [.56, 1], drill: [.62, .62], tapeworm: [.56, 1], colossus: [1, 1], macrophage: [.95, .95], bloom: [.95, .95], screamer: [.9, .9] };
function placeBossShadow(world, enemy, view) {
  const [wide, long] = FOOTPRINT[enemy.segmentOf ? 'tapeworm' : enemy.boss] ?? [.8, .8], reach = 1.45 * (enemy.scale ?? 1);
  placeShadow(world, enemy, view, BOSS_FLOATS.includes(enemy.boss) ? 1.3 : 1.8);
  const spread = BOSS_FLOATS.includes(enemy.boss) ? view.shadow.scale.x / (enemy.radius * 1.3) : 1;
  // It is as large as the body is drawn, which grows and shrinks.
  const { scale } = view.model, whole = enemy.scale ?? 1;
  view.shadow.scale.set(wide * reach * spread * scale.x / whole, long * reach * spread * scale.z / whole, 1);
  view.shadow.rotation.z = view.model.rotation.y;
  // It comes in with the body (boss-motion.mjs).
  view.shadow.material.opacity *= 1 - (view.bossMotion?.buried ?? 0);
}

// ----- Coming in -----
// A pathogen comes in over its first moments (simulation.mjs ARRIVAL). Out of the floor: the tissue
// bulges and splits (breach-fx.mjs), and the body pushes up through it, small and drawn in, springs past
// its size and opens its spikes. Out of an opening in the wall, or off a boss: the same, from inside it.
// A soldier or a machine is lowered by the simulation; it only kicks up dust as it lands. The holes are
// left out on Low, beyond `far` metres, and past `burst` in a frame, when a pack comes at once.
const COMING = Object.freeze({ far: 45, burst: 2, small: .3 });
const through = (enemy, from, to) => smoothstep(1 - enemy.arriving / ARRIVAL.time, from, to);
let opened = 0;
function comeIn(world, enemy, view, reduceMotion) {
  if (view.came === enemy.id || !(enemy.arriving > 0)) return;
  const near = Math.hypot(enemy.x - world.camera.position.x, enemy.z - world.camera.position.z) < COMING.far;
  if (enemy.way !== 'floor' || !near || world.quality === 'low' || enemy.arriving < ARRIVAL.time * .5) { view.came = enemy.id; return; }
  // One whose turn it is not yet waits for the next frame.
  if (opened >= COMING.burst) return;
  opened++;
  view.came = enemy.id;
  const radius = (enemy.radius ?? .8) * 1.15, { x, z } = enemy;
  if (!world.bossFx?.breaches.open(x, z, { radius, swell: .14, hold: .55, close: .6 }) || reduceMotion) return;
  const ground = groundLevel(x, z, world.clock);
  world.burst(x, ground + .3, z, 0xc8564a, 9, 2.6);
  world.impacts?.chars.lay(x, ground + .4, z, radius * 2.1, world.impacts.wound, world.clock, world.impacts.ground);
}
// The pose of a body `enemy.arriving` seconds from being through: how large, and how far under its place.
export function comingPose(enemy, reduceMotion = false) {
  const k = 1 - enemy.arriving / ARRIVAL.time, up = through(enemy, .12, .72);
  const spring = reduceMotion || enemy.way === 'above' ? 0 : Math.sin(clamp((k - .6) / .4, 0, 1) * Math.PI) * .16;
  return { size: lerp(COMING.small, 1, up) + spring, down: enemy.way === 'floor' ? 1 - up : 0 };
}

// A strike at tissue (world.mjs sets view.strike): how long it lasts and how far it reaches.
export const STRIKE_TIME = .23;
const LUNGE_REACH = .35;

const ATTACK_GLOW = {
  virus: new THREE.Color(0xde653b),
  bacillus: new THREE.Color(0xef9b46),
  spore: new THREE.Color(0xd681b9),
  guard: new THREE.Color(0x5fe0d4),
  splitter: new THREE.Color(0xe798f5),
  phage: new THREE.Color(0xb47cff),
  flagellate: new THREE.Color(0xc46cff),
  blister: new THREE.Color(0xff5c48),
  filovirus: new THREE.Color(0xff5136),
  amoeba: new THREE.Color(0x9f96ff),
  rogue: new THREE.Color(0xff4d3d),
  'rogue-bot': new THREE.Color(0xff5b35),
  crawler: new THREE.Color(0xff6a2a),
  latcher: new THREE.Color(0x9cff5a),
  colony: new THREE.Color(0xd8ff4a),
};

// Turns a machine toward a heading at a rate it could turn; returns how fast it is turning.
function turnBot(view, heading, dt, rate, limit) {
  view.facing ??= heading;
  const turn = clamp(shortest(heading - view.facing) * (1 - Math.exp(-rate * dt)), -limit * dt, limit * dt);
  view.facing = shortest(view.facing + turn);
  return dt > 0 ? turn / dt : 0;
}

// The Crawler runs on eight legs. Each leg is its own node pivoted at the hip; two alternating
// sets of four (an insect's tetrapod gait) swing and lift with the distance it covers, and the
// body crouches and splays its legs while it locks its laser.
function updateCrawlerView(world, enemy, view, dt, reduceMotion, charge) {
  view.legs ??= view.model.getObjectByName('crawler-leg-L-0') ? Array.from({ length: 8 }, (_, i) => {
    const side = i < 4 ? -1 : 1, index = i % 4;
    return { node: view.model.getObjectByName(`crawler-leg-${side < 0 ? 'L' : 'R'}-${index}`), side, set: (index + (side > 0 ? 1 : 0)) % 2 };
  }).filter(leg => leg.node) : [];
  const last = view.lastPosition ??= new THREE.Vector3(enemy.x, 0, enemy.z);
  const dx = enemy.x - last.x, dz = enemy.z - last.z;
  const moved = Math.hypot(dx, dz);
  last.set(enemy.x, 0, enemy.z);
  // Face the way it runs; while it holds a laser lock, spin round to its aim.
  view.facing ??= enemy.heading ?? 0;
  if (enemy.laser || enemy.action?.startsWith('laser')) turnBot(view, enemy.heading ?? 0, dt, TURN.attackRate, TURN.attackLimit);
  else if (moved > .002 && moved < 2) turnBot(view, Math.atan2(dx, dz), dt, 12, TURN.attackLimit);
  const speed = dt > 0 ? moved / dt : 0;
  view.stride = THREE.MathUtils.damp(view.stride ?? 0, Math.min(1, speed / 4), 10, dt);
  view.gait = (view.gait ?? view.phase) + moved * 4.2;
  view.crouch = THREE.MathUtils.damp(view.crouch ?? 0, charge, 14, dt);
  // The simulation already lifts the crawler onto raised ground; add only the chamber floor.
  const ground = baseFloorHeight(enemy.x, enemy.z);
  const bob = reduceMotion ? 0 : Math.abs(Math.sin(view.gait)) * .05 * view.stride;
  view.model.position.y = enemy.y + ground - view.crouch * .14 + bob;
  view.model.rotation.set(reduceMotion ? 0 : -view.crouch * .12 + view.stride * .05, view.facing,
    reduceMotion ? 0 : Math.sin(view.gait) * .035 * view.stride);
  for (const leg of view.legs) {
    const phase = view.gait + leg.set * Math.PI;
    const idle = reduceMotion ? 0 : Math.sin(world.clock * 5 + leg.side * 1.3 + leg.node.position.z * 6) * .04 * (1 - view.stride);
    const swing = (reduceMotion ? 0 : Math.sin(phase) * .42 * view.stride) + idle;
    const lift = reduceMotion ? 0 : Math.max(0, Math.cos(phase)) * .38 * view.stride;
    leg.node.rotation.set(0, swing * leg.side, leg.side * (lift - view.crouch * .22));
  }
}

// Which way a scan points, as the turn from its own +Z to its front. A rod or a worm leads with an
// end but swims well aslant, so its length, which is all that tells it from a ball, shows head on.
const FRONT = { bacillus: .9 - .8, filovirus: .93 - .85, flagellate: -.55 };
// Round bodies have no front: they roll slowly as they drift.
const ROUND = new Set(['virus', 'splitter', 'spore', 'blister']);
const TURN = { rate: 6, limit: 4.5, attackRate: 14, attackLimit: 14, grabLimit: 9, shellRate: 30 };

// Swings a Shellback's plates round to its heading, within eight frames of any turn.
function turnShell(view, heading, dt) {
  view.shell ??= heading;
  view.shell = shortest(view.shell + clamp(shortest(heading - view.shell) * (1 - Math.exp(-TURN.shellRate * dt)), -TURN.attackLimit * dt, TURN.attackLimit * dt));
}

// Turns a body toward where it is going (or toward what it is attacking) at a rate a body of its
// size could turn, and leans it into its travel and its turns. `dt` runs slow while it is stunned.
export function steerBody(enemy, view, dt, frameDt) {
  const body = view.body ??= { x: enemy.x, z: enemy.z, vx: 0, vz: 0, yawRate: 0, sway: 0, roll: 0, tense: 0, pull: 0 };
  const dx = enemy.x - body.x, dz = enemy.z - body.z;
  body.x = enemy.x; body.z = enemy.z;
  // A jump of metres in one frame is a new place, not travel.
  const travelled = frameDt > 0 && Math.hypot(dx, dz) < 2;
  body.vx = damp(body.vx, travelled ? dx / frameDt : 0, 8, frameDt);
  body.vz = damp(body.vz, travelled ? dz / frameDt : 0, 8, frameDt);
  const speed = Math.hypot(body.vx, body.vz), attacking = enemy.action !== 'idle';
  const heading = enemy.heading ?? 0;
  const want = !attacking && speed > .3 ? Math.atan2(body.vx, body.vz) : heading;
  view.facing ??= want;
  const rate = attacking ? TURN.attackRate : TURN.rate, limit = attacking ? TURN.attackLimit : TURN.limit;
  const turn = clamp(shortest(want - view.facing) * (1 - Math.exp(-rate * dt)), -limit * dt, limit * dt);
  view.facing = shortest(view.facing + turn);
  if (dt > 0) body.yawRate = damp(body.yawRate, turn / dt, 6, dt);
  body.sway += dt * .9;
  // A round body squares up to its target before it strikes.
  if (ROUND.has(enemy.type)) body.roll = attacking ? damp(body.roll, 0, 9, dt) : shortest(body.roll + dt * .22);
  body.forward = body.vx * Math.sin(view.facing) + body.vz * Math.cos(view.facing);
  return body;
}

// A hit's weight: each hit's push (world.mjs adds it to view.knock) kicks a spring, so the body is
// driven back and tipped away from the shot, rocks past its rest and settles. Heavy bodies move less.
// Returns the offset; the tilt it brings is read from it in the body's own frame.
const REEL = { stiffness: 190, damping: 15, kick: 26, speed: 6 };
export function reelBody(enemy, view, dt) {
  const reel = view.reel ??= { offset: new THREE.Vector3(), velocity: new THREE.Vector3(), rest: true };
  if (view.knock) {
    const weight = clamp(95 / (45 + (enemy.maxHealth ?? 60)), .3, 1.1);
    reel.velocity.addScaledVector(view.knock, REEL.kick * weight).clampLength(0, REEL.speed);
    if (view.knock.lengthSq() > 0) reel.rest = false;
    view.knock.set(0, 0, 0);
  }
  const { offset, velocity } = reel;
  if (reel.rest) return offset;
  for (let left = Math.min(dt, .1); left > 1e-4; left -= 1 / 60) {
    const step = Math.min(left, 1 / 60);
    velocity.addScaledVector(offset, -REEL.stiffness * step).multiplyScalar(Math.exp(-REEL.damping * step));
    offset.addScaledVector(velocity, step);
  }
  if (velocity.lengthSq() + offset.lengthSq() < 1e-7) {
    reel.rest = true;
    velocity.set(0, 0, 0); offset.set(0, 0, 0);
  }
  return offset;
}

// A round turned by the Shellback's plates: a short, hard shove straight back from where it struck
// and a jolt of the shield. Not a strike: sustained fire rocks it in place.
export function blockShot(view, event, eye = null) {
  const body = view.model.position, dx = body.x - event.x, dz = body.z - event.z, length = Math.hypot(dx, dz) || 1;
  view.block = .22;
  // It chips the plate it glanced off, down to the pale chitin, and never opens it.
  if (eye) woundBody(view.guard?.children[0], { point: event, eye, damage: 0.1, kind: 'plate', wide: .075, blow: 0 });
  if ((view.reel?.velocity.length() ?? 0) < 1) (view.knock ??= new THREE.Vector3()).set(dx / length * .24, 0, dz / length * .24);
}

// How bright a wind-up burns, 0 to about 3, from how far through it is and how long it lasts: a slow
// smoulder that climbs steeply into the strike, with one beat, dark then bright, in its last moments
// (none under reduced motion). Bloom picks it up only near the end, so the brightest body on the
// screen is the one about to strike.
const WINDUPS = { 'virus-windup': .5, 'virus-coil': .3, 'spore-windup': .55, 'bacillus-windup': .45, 'laser-windup': .95 };
const BEAT = .18;
export function attackHeat(action, progress, reduceMotion = false) {
  const lasts = WINDUPS[action];
  if (lasts) {
    const heat = .5 * smoothstep(progress, 0, .3) + 2.5 * progress ** 3;
    const left = (1 - progress) * lasts, beat = Math.min(BEAT, lasts * .4);
    return reduceMotion || left > beat ? heat : heat * (.62 + .38 * Math.cos(left / beat * TAU));
  }
  switch (action) {
    case 'virus-dash': return 1.5;
    case 'virus-pounce': return 3 * (1 - smoothstep(progress, .3, 1));
    case 'spore-recover': return 2.2 * (1 - progress) ** 4;
    case 'bacillus-tear': return 2.4 * (1 - progress) ** 2;
    case 'laser-fire': return 2.4;
    default: return 0;
  }
}

// A light metres across that belongs to a body: an elite's halo, a wind-up's glow. A plain sprite of that
// size is cut in a line along the floor, and through the body it stands in, half of it in front and half
// behind. This one thins out as it nears the floor (`ground`) and lies `behind` metres past its middle.
export function bodyGlow(world) {
  const material = new THREE.SpriteMaterial({ map: world.glow, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const ground = { value: -1e3 }, behind = { value: 0 };
  Object.assign(material.userData, { ground, behind });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { glowGround: ground, glowBehind: behind });
    shader.vertexShader = 'uniform float glowGround, glowBehind;\nvarying float vGlowAbove;\n' + shader.vertexShader.replace('mvPosition.xy += rotatedPosition;', `mvPosition.xy += rotatedPosition;
      mvPosition.xyz *= 1.0 + glowBehind / max(.2, -mvPosition.z);
      vGlowAbove = cameraPosition.y + dot(viewMatrix[1].xyz, mvPosition.xyz) - glowGround;`);
    shader.fragmentShader = 'varying float vGlowAbove;\n' + shader.fragmentShader.replace('#include <alphamap_fragment>', `diffuseColor.a *= smoothstep(.05, 1.0, vGlowAbove);
      #include <alphamap_fragment>`);
  };
  material.customProgramCacheKey = () => 'body-glow';
  return new THREE.Sprite(material);
}

const tellColor = new THREE.Color(), away = new THREE.Vector3();
// One soft additive glow per attacking body, made the first time it winds up and reused with it.
function tellSprite(world, view) {
  view.tell = bodyGlow(world);
  view.tell.renderOrder = 1;
  world.scene.add(view.tell);
}

// A soldier's tell: its sight glints as it settles its aim on a suit, brightest as the burst is due.
// The rifle is a hand's breadth across at 20 m; the glint grows with distance so the eye finds
// it, and stays small up close, where it would cover the face behind it.
const GLINT = new THREE.Color(0xffd68a).multiplyScalar(2.4);
const FIRES_FROM = new Set(['strafe', 'peek', 'push', 'backoff', 'search', 'advance']);
export function aimGlint(soldier) {
  if (!soldier || soldier.targetId == null || soldier.burst > 0 || soldier.rest > .35 || !FIRES_FROM.has(soldier.state)) return 0;
  return clamp(soldier.aimTime / RIFLE.firstShotDelay, 0, 1) ** 2 * (1 - soldier.rest / .35);
}
function showGlint(world, enemy, view, reduceMotion) {
  const strength = aimGlint(enemy.soldier);
  if (strength > .02 && !view.tell) tellSprite(world, view);
  if (!view.tell) return;
  view.tell.visible = strength > .02 && view.model.visible && view.rig.gun.visible;
  if (!view.tell.visible) return;
  view.rig.muzzle.getWorldPosition(view.tell.position);
  away.copy(world.camera.position).sub(view.tell.position);
  const distance = away.length() || 1;
  view.tell.position.addScaledVector(away, .1 / distance);
  const flicker = reduceMotion ? 1 : .85 + .15 * Math.sin(world.clock * 31 + view.phase);
  view.tell.scale.setScalar((.13 + lerp(.014, .042, smoothstep(distance, 6, 18)) * distance) * (.5 + .5 * strength) * flicker);
  view.tell.material.color.copy(GLINT);
  view.tell.material.opacity = strength;
}

// The light a wind-up throws: the body's outline burns (the rim shader's attackHeat) and a glow
// builds behind it, so it stands out as a dark shape against its own light at any range and on every
// quality tier. The glow is drawn wider far off, where the body itself is only a few pixels.
function showHeat(world, enemy, view, heat) {
  if (!heat && !view.hot) return;
  view.hot = heat > 0;
  const membrane = view.attackMembrane, tint = ATTACK_GLOW[enemy.type] ?? WHITE_HOT;
  tellColor.copy(tint).lerp(WHITE_HOT, smoothstep(heat, .6, 2.6) * .6);
  membrane?.attackHeat?.value.copy(tellColor).multiplyScalar(heat);
  const strength = enemy.action === 'cling' ? 0 : smoothstep(heat, .3, 2.6);
  if (strength > .01 && !view.tell) tellSprite(world, view);
  if (!view.tell) return;
  view.tell.visible = strength > .01 && view.model.visible;
  if (!view.tell.visible) return;
  const radius = enemy.radius ?? 1;
  away.copy(view.model.position).sub(world.camera.position);
  const distance = away.length() || 1, far = smoothstep(distance, 5, 20);
  view.tell.position.copy(view.model.position).addScaledVector(away, radius * .7 / distance);
  view.tell.scale.setScalar(radius * lerp(3.1, 5.2, far) * (.55 + .45 * strength));
  view.tell.material.userData.ground.value = groundLevel(enemy.x, enemy.z, world.clock);
  view.tell.material.color.copy(tellColor);
  view.tell.material.opacity = lerp(.4, 1, far) * strength;
}

// Turns a body to a yaw, with its pitch and roll about the way it faces rather than about its scan's
// own axes (FRONT). The model's rotation order is yaw first.
function orient(model, yaw, pitch, roll, front = 0) {
  const cos = Math.cos(front), sin = Math.sin(front);
  model.rotation.set(pitch * cos + roll * sin, yaw - front, roll * cos - pitch * sin);
}

// Tips a body away from what pushed it, about its own axes.
function tipBack(view, push, yaw, amount) {
  const along = push.x * Math.sin(yaw) + push.z * Math.cos(yaw), across = push.x * Math.cos(yaw) - push.z * Math.sin(yaw);
  const { rotation } = view.model;
  rotation.set(rotation.x + clamp(along * amount, -.5, .5), rotation.y, rotation.z - clamp(across * amount, -.5, .5));
}

function updateBotView(world, enemy, view, dt, reduceMotion) {
  view.hit = Math.max(0, view.hit - dt * 7);
  const crawler = enemy.type === 'crawler';
  const push = reduceMotion ? null : reelBody(enemy, view, dt);
  if (!crawler) {
    view.model.rotation.order = 'YXZ';
    // Its route picks a new way every few steps, and a lock aims it at once: it swings round to
    // either, banking into the turn, and is on its aim long before the laser fires.
    const locked = enemy.action?.startsWith('laser');
    const turn = turnBot(view, enemy.heading || 0, dt, locked ? TURN.attackRate : TURN.rate, locked ? TURN.attackLimit : TURN.limit);
    view.bank = damp(view.bank ?? 0, clamp(-turn * .07, -.3, .3), 7, dt);
    view.model.rotation.set(0, view.facing, reduceMotion ? 0 : view.bank + Math.sin(world.clock * 1.7 + view.phase) * .025);
  }
  view.model.scale.setScalar(1 + view.hit * .025);
  const charge = enemy.action === 'laser-windup' ? enemy.actionProgress : enemy.action === 'laser-fire' ? 1 : 0;
  if (crawler) updateCrawlerView(world, enemy, view, dt, reduceMotion, charge);
  if (push) {
    view.model.position.add(push);
    tipBack(view, push, view.model.rotation.y, crawler ? .5 : 1.1);
  }
  if (enemy.action?.startsWith('laser') || view.tell?.visible) showHeat(world, enemy, view, attackHeat(enemy.action, charge, reduceMotion));
  if (!reduceMotion) animatePathogen(view.motion, dt, enemy.action === 'laser-fire' ? 1 : charge * .25);
  if (view.attackMembrane) view.attackMembrane.emissiveIntensity = view.membraneIntensity + charge * 1.6 + view.hit;
  if (!view.laser) {
    world.botLaserGeometry ??= new THREE.CylinderGeometry(1, 1, 1, 8);
    view.laser = new THREE.Group();
    for (const core of [false, true]) view.laser.add(new THREE.Mesh(world.botLaserGeometry,
      new THREE.MeshBasicMaterial({ color: core ? 0xffe7cb : 0xff2c18, transparent: true,
        opacity: core ? .9 : .32, depthWrite: false, toneMapped: false })));
    world.scene.add(view.laser);
  }
  const beam = enemy.laser;
  view.laser.visible = !!beam;
  if (beam) {
    const from = LASER_FROM.set(beam.from.x, beam.from.y, beam.from.z);
    const to = LASER_TO.set(beam.to.x, beam.to.y, beam.to.z), direction = LASER_DIRECTION.copy(to).sub(from);
    const length = direction.length();
    view.laser.position.copy(from).add(to).multiplyScalar(.5);
    if (length > .001) view.laser.quaternion.setFromUnitVectors(UP, direction.normalize());
    const firing = beam.stage === 'fire';
    const meshes = view.laser.children;
    for (let index = 0; index < meshes.length; index++) meshes[index].scale.set(firing ? index ? .026 : .075 : index ? .005 : .016,
      length, firing ? index ? .026 : .075 : index ? .005 : .016);
  }
  placeShadow(world, enemy, view, 1.4);
}

// The species' scanned model. If one failed to download, a plain membrane sphere keeps the
// pathogen visible and shootable.
export function enemyTemplate(world, type) {
  if (world.enemyModels.has(type)) return world.enemyModels.get(type);
  world.missingPathogen ??= (() => {
    const placeholder = new THREE.Mesh(new THREE.IcosahedronGeometry(.85, 3), new THREE.MeshStandardMaterial({
      color: 0x9a5a52, roughness: .5, emissive: 0x2a0d0a, emissiveIntensity: .5,
    }));
    placeholder.name = 'attack-membrane';
    return placeholder;
  })();
  return world.missingPathogen;
}

// Each Shellback's plates light up on their own when they turn a shot.
const PLATE_FLASH = new THREE.Color(0xc8fff6), BARE_BACK = new THREE.Color(0xff8a2a).multiplyScalar(1.7);
function ownPlates(model) {
  const mesh = model.getObjectByName('guard-carapace')?.children[0];
  if (!mesh?.isMesh) return null;
  const material = mesh.material.clone();
  material.userData.pathogenRim = false;
  mesh.material = addPathogenRim(material);
  material.emissive.copy(PLATE_FLASH);
  material.emissiveIntensity = 0;
  return material;
}

// Each soldier's suit is its own, so what tears one leaves the rest whole.
function ownSuit(model) {
  let suit = null;
  model.traverse(part => { suit ??= part.isSkinnedMesh && !Array.isArray(part.material) ? part : null; });
  if (!suit) return null;
  const material = suit.material.clone();
  material.userData.hostileRim = false;
  suit.material = addHostileRim(material);
  return suit;
}

// ----- Wounds -----
// A shot that did harm opens the body it hit (wounds.mjs). Drawn from the hit events every client is
// sent, so a squad sees each other's work; one who joins late finds the bodies whole. `eye`: where it was
// fired from. Blows without a place on the skin (an arc of current, the body's own defences) leave no hole.
const MACHINES = new Set(['rogue-bot', 'crawler']);
const NO_HOLE = new Set(['stun', 'immune']);
const struck = new THREE.Vector3();
// A shield, or a boss closed up in its armour, turns a shot: sparks and chips, no hole. (The Mega Nano
// Bot's hull always lets a tenth through. It is metal, and scorches.)
export const turnsShot = (view, event) => !!event.blocked
  || !!view?.enemy?.boss && view.enemy.boss !== 'nanobot' && view.enemy.damageScale < 1;
export function woundView(view, event, point, eye, fluid) {
  const { enemy } = view, damage = event.damage ?? 20;
  if (!view.skin || turnsShot(view, event) || NO_HOLE.has(event.source) || damage < 2) return false;
  // A turret's rounds are all reported at the middle of the body: they land about it.
  const stray = event.source === 'turret' ? (enemy?.radius ?? .8) * .7 : 0;
  point = struck.set(point.x + (Math.random() - .5) * stray, point.y + (Math.random() - .5) * stray, point.z + (Math.random() - .5) * stray);
  const boss = enemy?.boss || enemy?.nest || enemy?.segmentOf, machine = MACHINES.has(view.type) || enemy?.boss === 'nanobot';
  return woundBody(view.skin, { point, eye, damage: Math.min(damage, 90), kind: machine ? 'machine' : view.rig ? 'suit' : boss ? 'boss' : 'flesh',
    fluid, wide: boss ? .24 : view.rig ? .036 : machine ? .07 : .145, blow: boss ? .35 : view.rig ? 0 : 1 });
}

// The Shellback's armoured front is a gameplay tell, so the scanned capsid wears plates on the side
// that blocks shots.
export function dressGuardModel(world) {
  world.enemyModels.get('guard')?.add(createGuardCarapace(membraneMaps));
}

// How far the Valve Colony scan's roots reach below its centre at its rendered size (the scan spans
// ±0.945 m, scaled 1.4 in enemy-models.mjs), less a little so the roots bed into the floor.
const COLONY_ROOT = .945 * 1.4 - .1;

// ----- Arm's length -----
// Nothing in the simulation keeps a body off a suit: a boss's charge runs through it, a pathogen on
// its way to the tissue crosses it, a suit walks into one. Drawn there, the eye would be inside the
// body and see nothing but the back of its skin. So a body that comes that close is drawn pushed out,
// level, along the line from the eye to where it really is: it stays in sight, and a shot at what is
// drawn still goes through what the simulation shoots at. One that crosses from one side to the other
// is swung round the eye instead of jumping across. Suits that are drawn keep bodies out of theirs
// the same way.
const ROOM = Object.freeze({ eye: .3, suit: .2, rate: 16, limit: 10, pace: 32, settle: 5, grip: 12 });
// A soldier stands on its origin, and its rest pose holds its arms out.
const SOLDIER = Object.freeze({ x: .4, y: .95, z: .4, middle: .92 });
const footing = { x: 0, z: 0 }, bodies = new WeakMap(), bodyBox = new THREE.Box3(), bodyPoint = new THREE.Vector3(), toModel = new THREE.Matrix4();
// The ellipsoid about a model's middle that holds its body (all but a hundredth of it, the tips of
// its hairs), at the model's own unit size.
export function bodyShape(view) {
  if (view.rig) return SOLDIER;
  const { model } = view, key = model.getObjectByName('attack-membrane')?.geometry ?? model;
  let shape = bodies.get(key);
  if (shape) return shape;
  const meshes = [], points = [];
  model.updateWorldMatrix(true, true);
  toModel.copy(model.matrixWorld).invert();
  bodyBox.makeEmpty();
  let count = 0;
  model.traverse(part => { if (part.isMesh) meshes.push(part), count += part.geometry.attributes.position.count; });
  const stride = Math.max(1, Math.floor(count / 2000));
  for (const mesh of meshes) {
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += stride) {
      const at = bodyPoint.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(toModel).clone();
      points.push(at);
      bodyBox.expandByPoint(at);
    }
  }
  const { min, max } = bodyBox, middle = (min.y + max.y) / 2 || 0;
  const x = Math.max(-min.x, max.x, .1), y = Math.max((max.y - min.y) / 2, .1), z = Math.max(-min.z, max.z, .1);
  const out = points.map(at => Math.hypot(at.x / x, (at.y - middle) / y, at.z / z)).sort((a, b) => a - b);
  const reach = out[Math.floor((out.length - 1) * .99)] ?? 1;
  shape = { x: x * reach, y: y * reach, z: z * reach, middle };
  bodies.set(key, shape);
  return shape;
}

// Draws one body clear of one point (the eye, or a drawn suit at the body's own height). It goes out
// along the line to where it stands, not to where a lunge, a recoil or a shudder has it this frame:
// from a hand's breadth off, those cross from one side of the eye to the other.
function keepClear(view, slot, x, y, z, margin, dt, held, stands) {
  const { position, rotation, scale } = view.model, shape = bodyShape(view);
  const dx = position.x - x, dz = position.z - z, d = Math.hypot(dx, dz);
  const X = shape.x * scale.x + margin, Y = shape.y * scale.y + margin, Z = shape.z * scale.z + margin;
  let hold = view.room[slot];
  if (!hold && d > Math.max(X, Z)) return;
  const high = (y - position.y - shape.middle * scale.y) / Y, slice = held ? 0 : Math.sqrt(Math.max(0, 1 - high * high));
  const need = bearing => slice / Math.hypot(Math.sin(bearing - rotation.y) / X, Math.cos(bearing - rotation.y) / Z);
  // From right on top of the point it goes out the way it faces away from it.
  const drawn = d > .02 ? Math.atan2(dx, dz) : hold?.bearing ?? rotation.y + Math.PI;
  if (!hold) {
    const reach = need(drawn);
    if (d >= reach) return;
    hold = view.room[slot] = { bearing: drawn, reach };
  }
  // Well clear again it is drawn where it is at once, or it would trail its place for as long as it circles.
  const free = clamp((d / hold.reach - 1) * 2, 0, 1), tx = lerp(stands.x, position.x, free) - x, tz = lerp(stands.z, position.z, free) - z;
  const turn = Math.hypot(tx, tz) > .02 ? shortest(Math.atan2(tx, tz) - hold.bearing) : 0;
  const most = Math.min(ROOM.limit, ROOM.pace / Math.max(d, hold.reach)) * dt;
  hold.bearing += clamp(turn * (1 - Math.exp(-ROOM.rate * dt) * (1 - free)), -most, most);
  const reach = need(hold.bearing);
  // Out at once, back in gently, so a body that breathes or turns does not pump to and fro.
  hold.reach = reach > hold.reach ? reach : damp(hold.reach, reach, held ? ROOM.grip : ROOM.settle, dt);
  if (d >= hold.reach && Math.abs(shortest(drawn - hold.bearing)) < .02) { view.room[slot] = null; return; }
  const out = Math.max(d, hold.reach);
  position.x = x + Math.sin(hold.bearing) * out;
  position.z = z + Math.cos(hold.bearing) * out;
}

// Keeps a posed body, living or bursting (death-fx.mjs), at arm's length from the eye and out of the
// suits on screen (world.drawnSuits), and brings what is drawn with it along: its shadow, its glow, its glyph, its hold on the tissue.
export function keepArmsLength(world, enemy, view, dt) {
  const { model } = view, { position } = model, eye = world.camera?.position;
  // The Mega Nano Bot flies over every head, until it falls; what is rooted to the spot stays there.
  if ((enemy.boss === 'nanobot' && !view.dying) || enemy.nest || enemy.type === 'colony' || !model.visible || !eye) { view.room = null; return; }
  const near = 9 + (enemy.scale ?? 1), x = position.x, z = position.z;
  view.room ??= [];
  const held = enemy.action === 'cling' && !view.dying;
  // Where it stands, moved with each push. A dying body is thrown about: that is where it is.
  const stands = view.dying ? position : footing;
  footing.x = enemy.x; footing.z = enemy.z;
  let slot = 1;
  if (!held) for (const suit of world.drawnSuits ?? []) {
    const index = slot++;
    if (Math.abs(suit.x - x) > near || Math.abs(suit.z - z) > near) { view.room[index] = null; continue; }
    const wasX = position.x, wasZ = position.z;
    keepClear(view, index, suit.x, clamp(position.y, suit.y - 1.5, suit.y + .1), suit.z, ROOM.suit, dt, false, stands);
    footing.x += position.x - wasX; footing.z += position.z - wasZ;
  }
  if (Math.abs(eye.x - x) > near || Math.abs(eye.z - z) > near) view.room[0] = null;
  else keepClear(view, 0, eye.x, eye.y, eye.z, ROOM.eye, dt, held, stands);
  const mx = position.x - x, mz = position.z - z;
  if (!mx && !mz) return;
  // Over the floor's swells as it would have stood there.
  const rise = BOSS_FLOATS.includes(enemy.boss) ? 0 : baseFloorHeight(position.x, position.z) - baseFloorHeight(x, z);
  position.y += rise;
  for (const part of [view.shadow, view.tell, view.eliteMark]) {
    if (!part) continue;
    part.position.x += mx; part.position.y += rise; part.position.z += mz;
  }
  if (enemy.latched && view.tethers && !view.dying) placeTethers(world, enemy, view);
}

// Where a shot lands on a body drawn at arm's length: the shot itself started inside the body it
// hit, so it is reported at the eye. `out` is the point to write.
export function skinPoint(view, event, eye, out) {
  out.set(event.x, event.y, event.z);
  if (!view?.room?.[0] || out.distanceTo(eye) > view.room[0].reach) return out;
  const shape = bodyShape(view), { position, scale } = view.model;
  out.set(position.x - eye.x, position.y + shape.middle * scale.y - eye.y, position.z - eye.z);
  const d = out.length() || 1;
  return out.multiplyScalar(Math.max(.4, d - Math.min(shape.x * scale.x, shape.z * scale.z) * .8) / d).add(eye);
}

export function updateEnemies(world, enemies, dt, reduceMotion = false) {
  for (const view of world.enemyViews.values()) view.present = false;
  const frameDt = dt;
  opened = 0;
  for (const enemy of enemies) {
    // Parts of a boss (the Mega Nano Bot's pylons and brain) are drawn by the boss's own model.
    if (enemy.noView) continue;
    // A stunned pathogen's own motion all but stops while it twitches in place.
    const stunned = enemy.stunRemaining > 0;
    dt = stunned ? frameDt * .07 : frameDt;
    let view = world.enemyViews.get(enemy.id);
    // A fresh simulation restarts its ids: a view left from another species is not reused.
    if (view && view.type !== enemy.type) {
      world.enemyViews.delete(enemy.id);
      releaseEnemyView(world, view);
      view = null;
    }
    if (!view) {
      view = world.enemyPool.get(enemy.type)?.pop();
      if (view) {
        view.model.visible = view.shadow.visible = true;
        view.hit = view.strike = view.clench = 0;
        view.bossMotion = null;
        view.lastPosition = view.facing = view.body = view.reel = view.shell = null;
        view.block = view.heat = view.bank = 0;
        healWounds(view.skin?.material); healWounds(view.plates);
        view.room = view.hold = view.came = null;
        view.model.scale.setScalar(1);
        view.knock?.set(0, 0, 0);
        view.phase = world.random() * TAU;
        view.motion?.mixer?.setTime(0);
        if (view.rig) Object.assign(view.rig, { lastPosition: null, facing: null, full: null, recoil: 0, flashTime: 0, vx: 0, vz: 0, owed: 0, turnTaken: 9 });
        world.enemyViews.set(enemy.id, view);
      }
    }
    if (!view && world.enemyTemplate(enemy.type).userData.humanoid) {
      // A Nanonaut: its own skeleton, carbine and animation layers (nanonaut-view.mjs).
      const model = cloneEnemyModel(world.enemyTemplate(enemy.type));
      useLods(model);
      world.scene.add(model);
      const shadow = new THREE.Mesh(world.shadowGeometry, world.shadowMaterial.clone());
      shadow.rotation.x = -Math.PI / 2;
      world.scene.add(shadow);
      const suit = ownSuit(model);
      view = { model, shadow, type: enemy.type, present: true, hit: 0, strike: 0, phase: world.random() * TAU, rig: createNanonautRig(model), clench: 0, sacs: [], skin: suit, clonedMembrane: suit?.material };
      world.enemyViews.set(enemy.id, view);
    }
    if (!view) {
      const model = world.enemyTemplate(enemy.type).clone();
      useLods(model);
      const membrane = model.getObjectByName('attack-membrane');
      const clonedMembrane = membrane ? membrane.material.clone() : null;
      if (clonedMembrane) {
        clonedMembrane.userData.pathogenRim = false;
        membrane.material = addPathogenRim(reapplyMachineGrime(clonedMembrane));
      }
      world.scene.add(model);
      const shadow = new THREE.Mesh(world.shadowGeometry, world.shadowMaterial.clone());
      shadow.rotation.x = -Math.PI / 2;
      world.scene.add(shadow);
      view = {
        model, shadow, type: enemy.type, present: true, hit: 0, strike: 0, phase: world.random() * TAU,
        attackMembrane: membrane?.material,
        skin: membrane,
        clonedMembrane,
        membraneGlow: membrane?.material.emissive.clone(),
        membraneColor: membrane?.material.color.clone(),
        membraneIntensity: membrane?.material.emissiveIntensity,
        spikes: model.getObjectByName('virus-spikes'),
        fringe: model.getObjectByName('spore-fringe'),
        guard: model.getObjectByName('guard-carapace'),
        plates: ownPlates(model),
        sacs: model.children.filter(part => part.name === 'splitter-sac'),
        motion: pathogenMotion(model),
        clench: 0,
      };
      world.enemyViews.set(enemy.id, view);
    }
    view.present = true;
    view.enemy = enemy;
    // A soldier or a machine that has just come down kicks up the dust it lands in.
    if (view.landing && !(enemy.arriving > 0) && enemy.health > 0 && !reduceMotion && world.quality !== 'low') world.bossFx?.dust(enemy.x, enemy.z, .5, 3, 1.1, .7);
    view.landing = enemy.arriving > 0 && enemy.way === 'above';
    comeIn(world, enemy, view, reduceMotion);
    settleWounds(view.skin?.material, frameDt, reduceMotion);
    view.shadow.visible = true;
    if (view.tethers) for (const tether of view.tethers) tether.visible = !!enemy.latched;
    view.model.position.set(enemy.x, enemy.y, enemy.z);
    if (stunned && !reduceMotion) {
      view.model.position.x += (world.random() - .5) * .07;
      view.model.position.y += (world.random() - .5) * .05;
      view.model.position.z += (world.random() - .5) * .07;
    }
    if (enemy.type === 'rogue-bot' || enemy.type === 'crawler') { updateBotView(world, enemy, view, dt, reduceMotion); dressElite(world, enemy, view, reduceMotion); continue; }
    if (view.rig) {
      updateNanonautView(world, enemy, view, frameDt, reduceMotion, baseFloorHeight(enemy.x, enemy.z));
      showGlint(world, enemy, view, reduceMotion);
      dressElite(world, enemy, view, reduceMotion);
      placeShadow(world, enemy, view, 1.05);
      continue;
    }
    if (enemy.type === 'colony') {
      // Rooted on the floor of its valve sleeve: the scan's roots (its lowest point, COLONY_ROOT below
      // the model's centre) sit just into the ground, and it rears up as it readies a spit.
      view.hit = Math.max(0, view.hit - dt * 7);
      view.clench = THREE.MathUtils.damp(view.clench, enemy.charging ? 1 : 0, 9, dt);
      const throb = reduceMotion ? 0 : Math.sin(world.clock * 3.1 + view.phase) * .025;
      const stretch = 1 - throb - view.hit * .06 + view.clench * .07;
      view.model.position.y = groundLevel(enemy.x, enemy.z, world.clock) + COLONY_ROOT * stretch;
      view.model.rotation.set(0, enemy.heading ?? 0, 0);
      view.model.scale.set(1 + throb + view.hit * .07 - view.clench * .03, stretch, 1 + throb + view.hit * .07 - view.clench * .03);
      if (view.attackMembrane) view.attackMembrane.emissiveIntensity = view.membraneIntensity + view.clench * .9 + view.hit * .5;
      if (!reduceMotion) animatePathogen(view.motion, dt, view.clench);
      showHeat(world, enemy, view, view.clench * 1.8);
      placeShadow(world, enemy, view, 1.6);
      continue;
    }
    if ((enemy.boss || enemy.segmentOf) && enemy.boss !== 'nanobot') {
      // A mission boss (or a Tapeworm segment): its body language is boss-motion.mjs's.
      poseBoss(world, enemy, view, dt, reduceMotion);
      if (!reduceMotion) animatePathogen(view.motion, dt, view.clench);
      placeBossShadow(world, enemy, view);
      continue;
    }
    if (enemy.boss === 'nanobot') {
      // The Mega Nano Bot: machine motion (boss-motion.mjs), then its parts (nanobot-view.mjs).
      poseNanobot(world, enemy, view, dt, reduceMotion);
      if (!reduceMotion) animatePathogen(view.motion, dt, 0);
      dressNanobot(world, enemy, view, dt, reduceMotion, enemies);
      placeShadow(world, enemy, view, 1.3);
      continue;
    }
    if (enemy.nest) {
      // A brood nest sits rooted to the floor, swollen, and throbs faster as it is shot.
      view.hit = Math.max(0, view.hit - dt * 7);
      const throb = reduceMotion ? 0 : Math.sin(world.clock * 2.4 + view.phase) * .04;
      // Rooted: it follows the floor, turned at a fixed angle, and swells without leaving it.
      view.model.position.y = floorHeight(enemy.x, enemy.z) + enemy.y * (1 + throb * .5 - view.hit * .04) - .06;
      view.model.rotation.set(0, view.phase, 0);
      view.model.scale.set(1 + view.hit * .03, 1 + throb * .5 - view.hit * .04, 1 + view.hit * .03).multiplyScalar(enemy.scale);
      if (view.attackMembrane) {
        view.attackMembrane.emissiveIntensity = view.membraneIntensity + .15 + throb * 4 + view.hit * .5;
      }
      if (!reduceMotion) animatePathogen(view.motion, dt, throb * 8);
      placeShadow(world, enemy, view, 1.9);
      continue;
    }
    const body = steerBody(enemy, view, dt, frameDt);
    const angle = view.phase + body.sway;
    const swim = reduceMotion ? 0 : Math.min(1, Math.abs(body.forward) / 3);
    // Yaw last, so pitch and roll are about the body's own axes whichever way it faces.
    if (view.model.rotation.order !== 'YXZ') view.model.rotation.order = 'YXZ';
    orient(view.model, view.facing + (reduceMotion ? 0 : body.roll + Math.sin(angle * 3.1) * .18 * swim),
      reduceMotion ? 0 : clamp(body.forward * .05, -.1, .22) + Math.sin(angle * .74) * .09,
      reduceMotion ? 0 : clamp(-body.yawRate * .12, -.35, .35) + Math.sin(angle * .66) * .1, FRONT[enemy.type]);
    view.hit = Math.max(0, view.hit - frameDt * 7);
    const pulse = 1 + (reduceMotion ? 0 : Math.sin(angle * 3) * .045 + view.hit * .13);
    view.model.scale.set(pulse, pulse - view.hit * .18, pulse);
    // The Shellback's plates face where the simulation blocks shots from: exactly, but for the few frames
    // they take to swing round when its route turns it about in one step.
    if (view.guard) {
      turnShell(view, enemy.heading ?? 0, frameDt);
      view.model.rotation.set(reduceMotion ? 0 : Math.sin(angle * 3) * .042, view.shell, 0);
    }
    world.poseEnemyAttack(enemy, view, reduceMotion, dt);
    // Drawn in to squeeze through, its spikes and tendrils flare as it comes free.
    if (enemy.arriving > 0) view.clench = Math.max(view.clench, 1 - through(enemy, .45, 1));
    // A hit flashes the membrane white-hot for an instant.
    if (view.hit > 0 && view.attackMembrane) {
      view.attackMembrane.emissive.lerp(HIT_FLASH, view.hit * .45);
      view.attackMembrane.emissiveIntensity += view.hit * 1.3;
    }
    // It balls up around the wound as it is hit.
    if (!reduceMotion) animatePathogen(view.motion, dt, clamp(view.clench + view.hit * .5, -1, 1));
    if (enemy.latched) world.updateTethers(enemy, view, angle, reduceMotion, dt);
    else if (view.hold) view.hold.lean = null;
    // Tearing at tissue, it lunges at the node: a short thrust, however far off the node is.
    view.strike = Math.max(0, view.strike - frameDt);
    if (view.strike > 0 && !enemy.latched && !reduceMotion) {
      const node = enemy.node ?? OBJECTIVE, thrust = Math.sin(view.strike / STRIKE_TIME * Math.PI);
      const dx = node.x - enemy.x, dz = node.z - enemy.z, distance = Math.hypot(dx, dz);
      const reach = Math.min(LUNGE_REACH, distance * .1) * thrust / Math.max(.01, distance);
      view.model.position.x += dx * reach; view.model.position.z += dz * reach;
      view.model.rotation.x += thrust * .15;
    }
    view.block = Math.max(0, (view.block ?? 0) - frameDt);
    if (view.guard) {
      view.guard.rotation.x = view.block > 0 && !reduceMotion ? Math.sin(view.block / .22 * Math.PI) * .12 : 0;
      if (view.plates) {
        const flash = (reduceMotion ? .4 : 1) * (view.block / .22) ** 2;
        view.plates.emissiveIntensity = .16 * flash;
        view.plates.attackHeat.value.copy(PLATE_FLASH).multiplyScalar(1.1 * flash);
      }
    }
    // Winding up it draws back from its target.
    if (Math.abs(body.pull) > .002) {
      view.model.position.x -= Math.sin(enemy.heading) * body.pull;
      view.model.position.z -= Math.cos(enemy.heading) * body.pull;
    }
    if (!reduceMotion && view.sacs.length) {
      view.sacs.forEach((sac, index) => {
        const swell = 1 + Math.sin(angle * 7 + index * Math.PI) * .085;
        sac.scale.set(.54 * swell, .66 / swell, .78 * swell);
      });
    }
    if (enemy.fragment) view.model.scale.multiplyScalar(.62);
    if (!reduceMotion && enemy.action !== 'cling') {
      const push = reelBody(enemy, view, frameDt);
      if (!view.reel.rest) {
        view.model.position.add(push);
        tipBack(view, push, view.model.rotation.y, 1.5);
      }
    } else view.knock?.set(0, 0, 0);
    showHeat(world, enemy, view, view.heat);
    // The Shellback's bare back smoulders behind its cool plates: that is the side to shoot.
    if (view.guard && !view.hot) view.attackMembrane?.attackHeat?.value.setRGB(0, 0, 0);
    if (view.guard) view.attackMembrane?.attackHeat?.value.lerp(BARE_BACK, .5 + (reduceMotion ? 0 : .2 * Math.sin(world.clock * 2.6 + view.phase)));
    if (enemy.arriving > 0) {
      const { size, down } = comingPose(enemy, reduceMotion), ground = groundLevel(enemy.x, enemy.z, world.clock);
      view.model.scale.multiplyScalar(size);
      view.model.position.y -= Math.max(0, view.model.position.y - ground + (enemy.radius ?? .8) * .7) * down;
    }
    dressElite(world, enemy, view, reduceMotion);
    placeShadow(world, enemy, view, 1.6);
    if (enemy.arriving > 0) view.shadow.material.opacity *= through(enemy, .1, .7);
  }
  for (const [id, view] of world.enemyViews) {
    if (view.present) { keepArmsLength(world, view.enemy, view, frameDt); continue; }
    if (view.eliteMark) view.eliteMark.visible = false;
    if (view.tell) view.tell.visible = false;
    view.attackMembrane?.attackHeat?.value.setRGB(0, 0, 0);
    hideNanobot(view);
    world.enemyViews.delete(id);
    // A pathogen that was killed plays its death before its model goes back to the pool.
    if (!world.deaths?.claim(id, view)) releaseEnemyView(world, view);
  }
}

// Returns a view's model to its species pool, or frees it when the pool is full.
export function releaseEnemyView(world, view) {
  let pool = world.enemyPool.get(view.type);
  if (!pool) world.enemyPool.set(view.type, pool = []);
  if (pool.length < 12) {
    view.model.visible = view.shadow.visible = false;
    if (view.laser) view.laser.visible = false;
    if (view.tethers) for (const tether of view.tethers) tether.visible = false;
    pool.push(view);
  } else {
    world.scene.remove(view.model, view.shadow);
    view.shadow.material.dispose();
    if (view.tethers) world.scene.remove(...view.tethers);
    view.clonedMembrane?.dispose();
    view.plates?.dispose();
    view.eliteHalo?.material.dispose();
    if (view.tell) { world.scene.remove(view.tell); view.tell.material.dispose(); }
    releaseNanobot(world, view);
    if (view.eliteMark) { world.scene.remove(view.eliteMark); view.eliteMark.material.dispose(); }
    view.motion?.mixer?.uncacheRoot(view.model);
    if (view.laser) {
      world.scene.remove(view.laser);
      for (const mesh of view.laser.children) mesh.material.dispose();
    }
  }
}

// The body language of an attack: each action says how the body is pitched, how far it draws back
// from its target, its proportions, and how its spikes and tendrils coil (positive) or flare
// (negative). The body eases into the pose from however it was drifting, and out of it again.
// How fast a body may tip (radians) and change shape (lengths of itself) a second.
const FLING = Object.freeze({ tilt: 18, size: 10 });
// And how fast a Latcher may turn into its grip and draw itself in: radians and lengths of itself a
// second, and at most in one frame.
const CLASP = Object.freeze({ rate: 16, frame: .3, size: 5, shrink: .12 });
const toward = (from, to, most) => from + clamp(to - from, -most, most);
export function poseEnemyAttack(world, enemy, view, reduceMotion, dt = 1 / 60) {
  const { model, attackMembrane, spikes, fringe } = view;
  const progress = enemy.actionProgress ?? 0;
  const motion = reduceMotion ? .55 : 1;
  const body = view.body ??= { pull: 0, tense: 0, sway: 0 };
  let glow = 0, pitch = null, pull = 0, tremble = 0;
  view.clench = 0;
  if (spikes) spikes.scale.setScalar(1);
  if (fringe) fringe.scale.set(1, 1, 1);
  // Anticipation: quickly into the coil, then held and trembling, deepening again just before it goes.
  const coil = 1 - (1 - Math.min(1, progress / .55)) ** 3, brace = coil * .85 + progress ** 4 * .15;
  switch (enemy.action) {
    case 'virus-coil': // a lunge's warning: the same coil, quicker
    case 'virus-windup':
      pitch = -.42 * brace;
      pull = .34 * brace;
      tremble = progress ** 2;
      model.scale.x *= 1 + .2 * brace * motion;
      model.scale.y *= 1 - .3 * brace * motion;
      model.scale.z *= 1 - .3 * brace * motion;
      spikes?.scale.setScalar(1 - .22 * brace * motion);
      view.clench = brace * motion;
      glow = .32 + .68 * progress;
      break;
    case 'virus-dash': // darting in to pouncing range, stretched along its run
      pitch = .3;
      model.scale.set(1 - .14 * motion, 1 - .12 * motion, 1 + .4 * motion);
      view.clench = -.5 * motion;
      glow = .9;
      break;
    case 'virus-pounce': {
      const thrust = Math.sin(progress * Math.PI);
      pitch = .42 - progress * .84;
      model.scale.set(1 - .17 * thrust * motion, 1 - .16 * thrust * motion, 1 + .52 * thrust * motion);
      spikes?.scale.setScalar(1 + .11 * thrust * motion);
      view.clench = -.8 * thrust * motion;
      glow = 1;
      break;
    }
    case 'cling': {
      // Clamped onto the visor: legs splayed and gripping, the body heaving as it drains the suit,
      // with a quick shudder each time it feeds.
      const feed = reduceMotion ? 0 : Math.sin(world.clock * 9 + view.phase);
      view.facing = enemy.heading;
      model.rotation.set(-.55 + feed * .05, enemy.heading, feed * .08);
      body.clasp = 1;
      // Drawn smaller than it is out in the arena so the near side stays in front of the lens.
      model.scale.set(.62 + feed * .03, .52 - feed * .03, .62 + feed * .03);
      view.clench = .75 + feed * .25;
      glow = .7 + .3 * Math.max(0, feed);
      break;
    }
    case 'virus-recover': {
      const recoil = Math.sin(progress * Math.PI) * motion;
      pitch = -.46 * Math.sin(progress * Math.PI);
      model.scale.set(1 + .23 * recoil, 1 - .34 * recoil, 1 + .18 * recoil);
      view.clench = .4 * recoil;
      glow = (1 - progress) * .42;
      break;
    }
    case 'spore-windup':
      pitch = -.34 * brace;
      pull = .22 * brace;
      tremble = progress ** 2 * .8;
      model.scale.x *= 1 + .3 * brace * motion;
      model.scale.y *= 1 - .23 * brace * motion;
      model.scale.z *= 1 + .3 * brace * motion;
      fringe?.scale.set(1 - .20 * brace * motion, 1 - .36 * brace * motion, 1 - .20 * brace * motion);
      view.clench = brace * motion;
      glow = .34 + .66 * progress;
      break;
    case 'spore-recover': {
      const expel = Math.pow(1 - progress, 3) * motion;
      pitch = .4 * (1 - progress) ** 3;
      pull = .2 * (1 - progress) ** 3;
      model.scale.set(1 - .28 * expel, 1 + .35 * expel, 1 - .28 * expel);
      fringe?.scale.set(1 + .29 * expel, 1 + .27 * expel, 1 + .29 * expel);
      view.clench = -expel;
      glow = (1 - progress) * .48;
      break;
    }
    // Latched onto tissue: updateTethers leans it back and drives it in.
    case 'bacillus-windup':
      tremble = progress ** 2 * .7;
      model.scale.y *= 1 + .29 * brace * motion;
      view.clench = brace * motion;
      glow = .23 + .65 * progress;
      break;
    case 'bacillus-tear':
      model.scale.y *= 1 - .23 * Math.sin(progress * Math.PI) * motion;
      view.clench = -.7 * Math.sin(progress * Math.PI) * motion;
      glow = .76 * (1 - progress);
      break;
  }
  // Into the pose fast, out of it slower; the strike itself snaps forward out of the pull-back.
  body.tense = damp(body.tense, pitch == null ? 0 : 1, pitch == null ? 9 : 18, dt);
  // From coiled to flung out is a matter of two or three frames, each of them drawn, not none.
  if (pitch != null) body.pitch = body.pitch == null ? pitch * motion : toward(body.pitch, pitch * motion, FLING.tilt * dt);
  const { size } = body;
  if (size) model.scale.set(toward(size.x, model.scale.x, FLING.size * dt), toward(size.y, model.scale.y, FLING.size * dt), toward(size.z, model.scale.z, FLING.size * dt));
  (body.size ??= new THREE.Vector3()).copy(model.scale);
  if (body.tense > .001 && enemy.action !== 'cling') {
    const { rotation } = model;
    rotation.set(lerp(rotation.x, body.pitch ?? 0, body.tense), rotation.y, rotation.z * (1 - body.tense));
  }
  // It swings round into its grip on the visor, and out of it again, over a few frames that show it.
  const { rotation, scale } = model;
  if (body.clasp > 0 && body.held) {
    const { held, wide } = body, most = Math.min(CLASP.frame, CLASP.rate * dt), step = Math.min(CLASP.shrink, CLASP.size * dt);
    for (const axis of ['x', 'y', 'z']) {
      rotation[axis] = held[axis] + clamp(shortest(rotation[axis] - held[axis]), -most, most);
      scale[axis] = toward(wide[axis], scale[axis], step);
    }
    if (enemy.action !== 'cling') body.clasp = Math.max(0, body.clasp - dt * 4);
  }
  (body.held ??= new THREE.Vector3()).set(rotation.x, rotation.y, rotation.z);
  (body.wide ??= new THREE.Vector3()).copy(scale);
  body.pull = damp(body.pull, pull * motion, pull * motion < body.pull ? 26 : 16, dt);
  if (tremble > .01 && !reduceMotion) {
    const amount = .035 * tremble * (enemy.radius ?? 1);
    model.position.x += (world.random() - .5) * amount * 2;
    model.position.y += (world.random() - .5) * amount;
    model.position.z += (world.random() - .5) * amount * 2;
  }
  view.heat = attackHeat(enemy.action, progress, reduceMotion);
  if (attackMembrane) {
    attackMembrane.emissive.copy(view.membraneGlow).lerp(ATTACK_GLOW[enemy.type], Math.min(1, glow * .58 + view.heat * .25));
    attackMembrane.emissiveIntensity = view.membraneIntensity + glow * .66 + view.heat * .2;
    // An elite's membrane burns in its mutation's colour, until it is about to strike.
    if (view.eliteColor) {
      const calm = 1 - Math.min(1, view.heat * .5);
      attackMembrane.emissive.lerp(view.eliteColor, .65 * calm);
      attackMembrane.emissiveIntensity += (.55 + .25 * Math.sin(world.clock * 4 + view.phase)) * calm;
    }
  }
}

// The glyph floating over an elite, one per mutation: a shield (armoured), chevrons (swift) and a
// circle split in two (splitting). Drawn once in white and tinted by the sprite.
const ELITE_GLYPHS = new Map();
function eliteGlyph(kind) {
  if (ELITE_GLYPHS.has(kind)) return ELITE_GLYPHS.get(kind);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d');
  c.translate(64, 64); c.lineCap = c.lineJoin = 'round';
  const glyph = () => {
    c.beginPath();
    if (kind === 'armoured') { c.moveTo(0, -38); c.lineTo(32, -26); c.lineTo(28, 8); c.quadraticCurveTo(20, 30, 0, 40); c.quadraticCurveTo(-20, 30, -28, 8); c.lineTo(-32, -26); c.closePath(); }
    else if (kind === 'swift') { for (const dx of [-18, 10]) { c.moveTo(dx - 12, -28); c.lineTo(dx + 14, 0); c.lineTo(dx - 12, 28); } }
    else { c.arc(0, 0, 32, 0, Math.PI * 2); c.moveTo(-8, -36); c.lineTo(8, 36); }
  };
  // A dark outline so the glyph reads over bright tissue, then the white mark the sprite tints.
  c.strokeStyle = 'rgba(0,0,0,.65)'; c.lineWidth = 20; glyph(); c.stroke();
  c.strokeStyle = '#ffffff'; c.lineWidth = 10; glyph(); c.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  ELITE_GLYPHS.set(kind, texture);
  return texture;
}

// Dresses a view for its pathogen's elite mutation (elites.mjs), or undresses a pooled one: a
// halo in the mutation's colour around the body, a glyph floating over it, and the membrane tint
// applied in poseEnemyAttack.
function dressElite(world, enemy, view, reduceMotion) {
  const kind = enemy.elite ?? null;
  if (view.eliteKind !== kind) {
    view.eliteKind = kind;
    view.eliteColor = kind ? new THREE.Color(ELITES[kind].color) : null;
    if (kind && !view.eliteHalo) {
      view.eliteHalo = bodyGlow(world);
      view.model.add(view.eliteHalo);
    }
    if (view.eliteHalo) {
      view.eliteHalo.visible = !!kind;
      if (kind) view.eliteHalo.material.color.setHex(ELITES[kind].color);
    }
    if (kind && !view.eliteMark) {
      view.eliteMark = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
      view.eliteMark.renderOrder = 4;
      world.scene.add(view.eliteMark);
    }
    if (view.eliteMark) {
      view.eliteMark.visible = !!kind;
      if (kind) { view.eliteMark.material.map = eliteGlyph(kind); view.eliteMark.material.color.setHex(ELITES[kind].color); view.eliteMark.material.needsUpdate = true; }
    }
  }
  if (!kind || !view.eliteHalo) return;
  // The glyph bobs over the body, upright whatever the body is doing; not over one on a visor.
  const bob = reduceMotion ? 0 : Math.sin(world.clock * 2.4 + view.phase) * .08;
  view.eliteMark.visible = enemy.action !== 'cling';
  // A soldier's origin is at its feet, not its middle: the glyph rides over its head, through every
  // crouch and dodge, and the halo wraps the whole body.
  if (view.rig?.bones.head) view.rig.bones.head.getWorldPosition(view.eliteMark.position).y += .55 + bob;
  else view.eliteMark.position.set(view.model.position.x, view.model.position.y + (enemy.radius ?? 1) * 1.5 + .25 + bob, view.model.position.z);
  view.eliteMark.scale.setScalar(.62);
  // The model's own scale already carries the species' size; the halo wraps its body.
  const breathe = reduceMotion ? 1 : 1 + .08 * Math.sin(world.clock * 3 + view.phase);
  if (view.rig) {
    view.eliteHalo.position.y = 1;
    view.eliteHalo.scale.set(2.2 * breathe, 3.2 * breathe, 1);
  } else view.eliteHalo.scale.setScalar((enemy.radius ?? 1) * 4.6 * breathe / Math.max(.2, view.model.scale.x));
  view.eliteHalo.material.opacity = .6 + (reduceMotion ? 0 : .12 * Math.sin(world.clock * 5 + view.phase));
  const { ground, behind } = view.eliteHalo.material.userData;
  ground.value = groundLevel(enemy.x, enemy.z, world.clock);
  behind.value = (enemy.radius ?? 1) * 1.1;
  // An armoured elite is visibly bulkier.
  if (kind === 'armoured') view.model.scale.multiplyScalar(1.12);
}

export function updateTethers(world, enemy, view, angle, reduceMotion, dt = 1 / 60) {
  if (!view.tethers) {
    view.tethers = [-1, 1].map(() => addMesh(world.scene, world.tetherGeometry, world.tetherMaterial));
  }
  const anchor = enemy.attackAnchor ?? enemy.node ?? OBJECTIVE;
  const dx = anchor.x - enemy.x;
  const dz = anchor.z - enemy.z;
  const distance = Math.max(.01, Math.hypot(dx, dz));
  const x = dx / distance;
  const z = dz / distance;
  const progress = enemy.actionProgress ?? 0;
  const windup = enemy.action === 'bacillus-windup' ? progress : 0;
  const tear = enemy.action === 'bacillus-tear' ? Math.sin(progress * Math.PI) : 0;
  const motion = reduceMotion ? .55 : 1;
  const lean = view.guard ? .65 : 1;
  const pull = (.58 + (reduceMotion ? 0 : Math.sin(angle * 3) * .06) - windup * .44 * motion + tear * .69 * motion) * lean;
  const hold = Object.assign(view.hold ??= { lean: null, yaw: 0, draw: 0 }, { anchor, x, z, windup, tear });
  // It swings into its hold from however it swam up, and flings itself in out of each pull-back.
  if (hold.lean == null) hold.lean = view.model.rotation.x, hold.yaw = view.facing ?? enemy.heading ?? 0, hold.draw = 0;
  hold.lean = toward(hold.lean, pull, FLING.tilt * .5 * dt);
  hold.draw = toward(hold.draw, (windup * .23 - tear * .18) * motion, FLING.size * .6 * dt);
  hold.yaw += clamp(shortest(Math.atan2(x, z) - hold.yaw) * (1 - Math.exp(-TURN.attackRate * dt)), -TURN.grabLimit * dt, TURN.grabLimit * dt);
  // Leaning in toward what it holds, about its own right axis (the order is yaw first).
  view.facing = shortest(hold.yaw);
  if (view.guard) view.model.rotation.set(hold.lean, view.shell ?? enemy.heading, 0);
  else orient(view.model, hold.yaw, hold.lean, 0, FRONT[enemy.type]);
  view.model.position.x -= x * hold.draw;
  view.model.position.z -= z * hold.draw;
  placeTethers(world, enemy, view);
}

function placeTethers(world, enemy, view) {
  const { anchor, x, z, windup, tear } = view.hold;
  view.tethers.forEach((tether, index) => {
    const spread = index === 0 ? -.15 : .15;
    world.tetherStart.set(view.model.position.x + x * .20 + z * spread,
      view.model.position.y + .04, view.model.position.z + z * .20 - x * spread);
    const radius = enemy.attackAnchor ? .45 : .89;
    world.tetherEnd.set(anchor.x - x * radius + z * spread * 1.45,
      anchor.y + spread * 1.4, anchor.z - z * radius - x * spread * 1.45);
    world.tetherDirection.subVectors(world.tetherEnd, world.tetherStart);
    const width = 1 + windup * .4 + tear * .2;
    tether.scale.set(width, world.tetherDirection.length(), width);
    tether.position.copy(world.tetherStart).lerp(world.tetherEnd, .5);
    tether.quaternion.setFromUnitVectors(UP, world.tetherDirection.normalize());
  });
}

// Spore globules in flight whose meshes are kept for reuse once they land.
const PROJECTILE_POOL = 24;

export function updateProjectiles(world, projectiles, reduceMotion) {
  for (const view of world.projectileViews.values()) view.present = false;
  for (const projectile of projectiles) {
    let view = world.projectileViews.get(projectile.id);
    if (!view && world.projectilePool?.length) {
      view = world.projectilePool.pop();
      view.model.visible = view.halo.visible = true;
      // As a new mesh would be: a globule with no velocity keeps no old heading.
      view.model.quaternion.identity();
      world.projectileViews.set(projectile.id, view);
    }
    if (!view) {
      view = {
        model: addMesh(world.scene, world.sporeDroplet, world.sporeDropletMaterial),
        trail: addMesh(world.scene, world.sporeTrail, world.sporeTrailMaterial),
        // A hot halo so the spit reads as a glowing threat, not a matte ball.
        halo: new THREE.Sprite(world.sporeHaloMaterial),
      };
      world.scene.add(view.halo);
      world.projectileViews.set(projectile.id, view);
    }
    view.present = true;
    const radius = projectile.radius;
    const direction = world.projectileDirection.set(projectile.vx, projectile.vy, projectile.vz).normalize();
    view.model.position.set(projectile.x, projectile.y, projectile.z);
    view.model.scale.set(radius * .88, radius * .88, radius * 1.35);
    if (direction.lengthSq() > 0) view.model.quaternion.setFromUnitVectors(FORWARD, direction);
    view.halo.position.copy(view.model.position);
    view.halo.scale.setScalar(radius * (3.4 + (reduceMotion ? 0 : Math.sin(world.clock * 31 + projectile.id) * .4)));
    view.trail.visible = world.quality !== 'low' && !reduceMotion;
    if (view.trail.visible) {
      view.trail.position.copy(view.model.position).addScaledVector(direction, -radius * 1.48);
      view.trail.quaternion.copy(view.model.quaternion);
      view.trail.scale.set(radius * .41, radius * .41, radius * 2.3);
    }
  }
  // A spent globule's meshes wait, hidden, for the next one: steady spitting then adds and
  // removes nothing in the scene and leaves no garbage.
  const pool = world.projectilePool ??= [];
  for (const [id, view] of world.projectileViews) {
    if (view.present) continue;
    world.projectileViews.delete(id);
    if (pool.length < PROJECTILE_POOL) {
      view.model.visible = view.trail.visible = view.halo.visible = false;
      pool.push(view);
    } else world.scene.remove(view.model, view.trail, view.halo);
  }
}
