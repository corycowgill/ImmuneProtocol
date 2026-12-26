// How the Nanonaut looks in motion: its skinned, motion-captured model (tools/nanonaut), the
// game's own carbine in its hands, and an animation system in two layers. The legs choose between
// standing, walking, strafing, backing off, running and crouching from how it actually moves,
// played at the speed that keeps its boots planted; the upper body chooses between aiming, the
// low-ready carry, hiding behind cover and reloading. On top, the spine is turned each frame so
// the barrel points exactly where the simulation aims it, and shots kick it back.
import * as THREE from './vendor/three.module.js';
import { arsenalSteps, weaponModelsReady } from './arsenal-models.mjs';
import { allAtOnce, bitByBit, rest } from './background-work.mjs';
import { buildLodsGently, fuseSteps, lodSteps, useLods } from './mesh-lod.mjs';

// Bones that belong to the legs' layer; everything else is the upper body's.
const LOWER = new Set(['root', 'Hips', 'LeftUpLeg', 'RightUpLeg', 'LeftLeg', 'RightLeg', 'LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase']);
const LOWER_CLIPS = ['Stand', 'Walk', 'WalkBack', 'StrafeL', 'StrafeR', 'Run', 'Sprint', 'RunL', 'RunR', 'RunBack', 'Crouch', 'CrouchWalk'];
// The clips that travel, blended by direction and pace.
const LOCOMOTION = ['Walk', 'WalkBack', 'StrafeL', 'StrafeR', 'Run', 'Sprint', 'RunL', 'RunR', 'RunBack'];
const UPPER_CLIPS = ['Aim', 'LowReady', 'Cover', 'Reload'];
// Moving with a weapon, as shooters build it: the arms keep the carry (the rifle across the chest in
// both hands) and the torso is driven from the legs' own captured stride: it counter-rotates against
// the hips' twist, leans into the pace and the head stays level (torsoFromStride).
// The carbine's support-hand point (carbine.mjs supportHand, at carbine scale) for a rig without
// its own arsenal; the wrist sits a little below and behind the palm.
const DEFAULT_SUPPORT = new THREE.Vector3(-.075, -.074, -.378);
const WRIST_FROM_PALM = new THREE.Vector3(.005, -.045, .07);
// The part of the captured mantle the game's climb covers (fractions of the take): hands on the
// ledge, the pull and the knee up; the walk-in and the standing-up after are left out.
const MANTLE_SPAN = [.18, .78];
// The take's run-up is left out: from the last stride into the jump (0.5) to the landing (0.82).
const VAULT_SPAN = [.5, .82];
// Meshy's vault: the take is the hurdle itself, from take-off to landing.
const MVAULT_SPAN = [0, .85];
// The bash plays a little faster than captured: the game's swing lands within a fifth of a second.
const BASH_SPEED = 1.35;
const FULL_CLIPS = ['DodgeL', 'DodgeR', 'Stagger', 'DeathBack', 'DeathFront', 'MDeathBack', 'MDeathFront', 'MDeathBlown', 'MHit'];
// The motion-captured deaths and hit reaction from Meshy's library (the regenerated suits carry
// them, tools/suits/meshy_motion.py), each falling back to the Kimodo clip on a rig without them.
const prefer = (actions, ...names) => names.find(name => actions[name]) ?? names[names.length - 1];
// Seconds into a captured fall at which the body gives way: until then its actor is on his feet, and
// whoever was shot or went down stood with his arms out for as long.
export const FALL_FROM = { MDeathBack: 1.35, MDeathBlown: .75 };
// The speed each locomotion clip was captured at (tools/nanonaut/reports/clips.json): playback
// is scaled to the real speed so feet do not slide.
const CLIP_SPEED = { Walk: 1.78, WalkBack: 1.38, StrafeL: 1.65, StrafeR: 1.16, Run: 2.78, CrouchWalk: .61, Sprint: 3.18, RunBack: 3.07, RunL: 2.9, RunR: 2.91 };
// The carbine at a teammate's scale, its pistol grip (the first-person grip hand, carbine.mjs) in
// the weapon bone's origin, which the build puts in the right palm.
const CARBINE_SCALE = .68;
const CARBINE_OFFSET = new THREE.Vector3(-.026, .051, .078);
const UP = new THREE.Vector3(0, 1, 0);

// Clones a skinned template with its own skeleton (Object3D.clone shares the original's bones). The
// copy shares the template's userData: Object3D.copy would pass every keyframe of every clip in it
// through JSON, some 50 ms in the middle of a fight.
export function cloneSkinned(source) {
  const { userData } = source;
  source.userData = {};
  let clone;
  try { clone = source.clone(); } finally { source.userData = userData; }
  clone.userData = userData;
  const sources = new Map(), clones = new Map();
  (function walk(a, b) {
    sources.set(b, a); clones.set(a, b);
    for (let i = 0; i < a.children.length; i++) walk(a.children[i], b.children[i]);
  })(source, clone);
  clone.traverse(node => {
    if (!node.isSkinnedMesh) return;
    const original = sources.get(node);
    node.skeleton = original.skeleton.clone();
    node.skeleton.bones = original.skeleton.bones.map(bone => clones.get(bone));
    node.bind(node.skeleton, original.bindMatrix);
  });
  return clone;
}

// Which tracks of a clip each layer plays. A cut clip is made once and shared by every rig: mixers
// only read clips, and a mission fields a new soldier in the middle of a fight.
const LAYERS = {
  lower: name => LOWER.has(name.split('.')[0]),
  upper: name => !LOWER.has(name.split('.')[0]),
  still: name => name !== 'Hips.position',
};
const cuts = new WeakMap();
function split(clip, layer, name = clip.name) {
  if (!cuts.has(clip)) cuts.set(clip, new Map());
  const made = cuts.get(clip), key = layer + ':' + name;
  if (!made.has(key)) made.set(key, new THREE.AnimationClip(name, clip.duration, clip.tracks.filter(track => LAYERS[layer](track.name))));
  return made.get(key);
}

// The soldiers' carbine: one arsenal view builds it, and its shown parts are fused into a mesh per
// material that every Nanonaut shares. The arsenal itself carries every optional part (hundreds of
// hidden objects), which no soldier needs. Until the weapon models have loaded a soldier
// carries what is there, and the next one built gets the finished gun.
let carbineTemplate = null, modelled = false, preparing = null;
weaponModelsReady.then(() => { modelled = true; carbineTemplate = preparing = null; });
const carbine = () => carbineTemplate ?? allAtOnce(carbineSteps());
// `simplify(geometry)`: how each part gets its coarser versions.
function* carbineSteps(simplify = lodSteps) {
  if (carbineTemplate) return carbineTemplate;
  const finished = modelled, arsenal = yield* arsenalSteps({ showHands: false, only: 'carbine' });
  yield;
  arsenal.setLoadout();
  const model = new THREE.Group();
  model.name = 'soldier-carbine';
  model.add(...yield* fuseSteps(arsenal.model));
  if (finished) for (const part of model.children) { yield; yield* simplify(part.geometry); }
  const made = { model, muzzle: arsenal.muzzle.position.clone() };
  // (Not if the models came in meanwhile.)
  if (finished === modelled) carbineTemplate = made;
  return made;
}
// Builds that carbine ahead of the first soldier, in pieces (world.mjs needModels).
export const prepareSoldierCarbine = () => (preparing ??= bitByBit(carbineSteps(function* (geometry) { yield buildLodsGently(geometry, rest); })));

// The animated rig for one placed copy of the model: its mixer, both layers and the carbine. A co-op
// suit passes its own weapon (`gun`, built at carbine scale, with its `muzzle` point) to carry instead.
// The built suits' captured clips were exported at twice their real rate: Kimodo's 30 fps takes
// landed in half their length (the run's loop is 0.37 s against the 0.70 s captured; see
// tools/nanonaut/reports/clips.json), so every step, breath and sway played double-time. The
// loops are put back to their captured length once per clip, when the run's loop shows it.
// The one-shots (dodges, stagger, deaths) stay as they are: they were timed to the game's moves
// at this rate, and the reload is retimed to the weapon anyway.
const TRUE_TIME = ['Stand', 'Walk', 'WalkBack', 'StrafeL', 'StrafeR', 'Run', 'Crouch', 'CrouchWalk', 'Aim', 'LowReady', 'Cover', 'AtEase'];
const retimed = new WeakSet();
export function retime(clips) {
  const run = clips.get('Run');
  if (!run || run.duration > .5) return;
  for (const name of TRUE_TIME) {
    const clip = clips.get(name);
    if (!clip || retimed.has(clip)) continue;
    retimed.add(clip);
    for (const track of clip.tracks) track.times = track.times.map(t => t * 2);
    clip.duration *= 2;
  }
}

// A skinned body's bounds move with its pose, and working them out per pose costs more than drawing
// it, so it gets one sphere that holds every clip, a fall that carries it two metres included, and is
// culled by that when it is behind the camera.
const REACH = 3.2;
function boundBody(model) {
  model.updateWorldMatrix(true, true);
  model.traverse(part => {
    if (!part.isSkinnedMesh) return;
    const toLocal = temp.m.copy(part.matrixWorld).invert().multiply(model.matrixWorld);
    part.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), REACH).applyMatrix4(toLocal);
    part.frustumCulled = true;
  });
}

export function createNanonautRig(model, { gun: ownGun = null, muzzle: ownMuzzle = null, support = null } = {}) {
  const clips = new Map((model.userData.clips ?? []).map(clip => [clip.name, clip]));
  retime(clips);
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  const add = (name, clip, loop = true) => {
    if (!clip) return;
    const action = mixer.clipAction(clip);
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = !loop;
    action.enabled = true;
    action.weight = 0;
    action.play();
    actions[name] = action;
  };
  for (const name of LOWER_CLIPS) add(name, clips.get(name) && split(clips.get(name), 'lower'));
  // The reload is Meshy's captured magazine change (MReload, rifle lowered, the left hand at the
  // magazine well) where the rig has it, else the Kimodo take.
  const upperSource = name => name === 'Reload' ? clips.get('MReload') ?? clips.get('Reload') : clips.get(name);
  for (const name of UPPER_CLIPS) add(name, upperSource(name) && split(upperSource(name), 'upper'), name !== 'Reload');
  // A second copy of the crouch-walk's legs, held at one frame: both knees deeply bent, the shape of
  // a tuck in the air and of a landing squat.
  add('Tuck', clips.get('CrouchWalk') && split(clips.get('CrouchWalk'), 'lower', 'Tuck'));
  if (actions.Tuck) { actions.Tuck.timeScale = 0; actions.Tuck.time = clips.get('CrouchWalk').duration * .25; }
  // The rifle-butt bash (motion capture), on the upper body so the legs keep moving through it.
  add('BashUpper', clips.get('Bash') && split(clips.get('Bash'), 'upper'), false);
  actions.BashUpper?.stop();
  // The dash's lunge on the legs (the rifle stays up), each clip scrubbed through its burst.
  for (const name of Object.keys(DASH_SPAN)) {
    add(name, clips.get(name) && split(clips.get(name), 'lower'), false);
    if (actions[name]) { actions[name].stop(); actions[name].timeScale = 0; }
  }
  // A sprint's arms: the rifle carried low in the right hand, the left arm pumping (the Sprint
  // clip's upper body, kept in step with its legs).
  add('SprintUpper', clips.get('Sprint') && split(clips.get('Sprint'), 'upper'));
  // The captured climb, whole body, scrubbed by the mantle's own progress (MANTLE_SPAN of the take).
  // The game lifts the body up the ledge itself, so the take's own hip travel is left out.
  const mantle = clips.get('Mantle');
  add('Mantle', mantle && split(mantle, 'still', 'Mantle'), false);
  if (actions.Mantle) { actions.Mantle.timeScale = 0; }
  // The captured vault (hand planted, legs swung over), scrubbed the same way through VAULT_SPAN.
  // Meshy's vault with the rifle kept shouldered (MVault, the whole take) where the rig has it.
  const vault = clips.get('MVault') ?? clips.get('Vault');
  const vaultSpan = clips.has('MVault') ? MVAULT_SPAN : VAULT_SPAN;
  add('Vault', vault && split(vault, 'still', 'Vault'), false);
  if (actions.Vault) { actions.Vault.timeScale = 0; }
  for (const name of FULL_CLIPS) add(name, clips.get(name), false);
  for (const name of FULL_CLIPS) actions[name]?.stop();
  // At ease (the co-op lobby): standing relaxed, rifle held low; the whole body, looping.
  add('AtEase', clips.get('AtEase'));
  const bone = name => model.getObjectByName(name);
  const bones = { spine: bone('Spine1'), chest: bone('Spine2'), neck: bone('Neck'), head: bone('Head'), weapon: bone('weapon'),
    hips: bone('Hips'), armL: bone('LeftArm'), foreL: bone('LeftForeArm'), handL: bone('LeftHand'),
    upLegL: bone('LeftUpLeg'), legL: bone('LeftLeg'), footL: bone('LeftFoot'), toeL: bone('LeftToeBase'),
    upLegR: bone('RightUpLeg'), legR: bone('RightLeg'), footR: bone('RightFoot'), toeR: bone('RightToeBase'),
    armR: bone('RightArm'), foreR: bone('RightForeArm'), handR: bone('RightHand') };
  // The carbine.
  const { model: gunTemplate, muzzle: muzzlePoint } = ownGun ? { model: ownGun, muzzle: ownMuzzle } : carbine();
  const gun = ownGun ?? gunTemplate.clone();
  gun.scale.setScalar(CARBINE_SCALE);
  // Carbine forward is -Z and up +Y; the bone's barrel axis is +Y and up +Z.
  gun.rotation.x = Math.PI / 2;
  gun.position.copy(CARBINE_OFFSET);
  gun.traverse(part => { if (part.isMesh) part.castShadow = true; });
  if (!ownGun) useLods(gun);
  bones.weapon?.add(gun);
  const muzzle = new THREE.Object3D();
  muzzle.position.copy(muzzlePoint);
  gun.add(muzzle);
  // A big, bright muzzle flash: a firing soldier should be easy to pick out at range.
  const flash = new THREE.Mesh(new THREE.ConeGeometry(.13, .55, 7), new THREE.MeshBasicMaterial({
    color: 0xffd08a, transparent: true, opacity: .9, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  flash.rotation.x = -Math.PI / 2;
  flash.position.z = -.24;
  flash.visible = false;
  muzzle.add(flash);
  boundBody(model);
  const weights = Object.fromEntries(Object.keys(actions).map(name => [name, 0]));
  return { mixer, actions, weights, bones, gun, muzzle, flash, recoil: 0, flashTime: 0, flinch: new THREE.Vector3(), phase: Math.random(), vaultSpan,
    lastPosition: null, full: null, facing: null, lean: 0,
    support: typeof support === 'function' ? support : () => support ?? DEFAULT_SUPPORT,
    // Airtime and landing (procedural over the clips): how tucked the legs are, the landing's squat.
    tuck: 0, squat: 0, wasAirborne: false, fallSpeed: 0, tuckLift: null, ik: 1, slide: 0, air: 0, legs: null };
}

const temp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Quaternion(), v: new THREE.Vector3(), w: new THREE.Vector3(), d: new THREE.Vector3() };

// Turns a bone by a world-space rotation, keeping its children with it.
function turnWorld(bone, axis, angle) {
  if (!bone || Math.abs(angle) < 1e-5) return;
  bone.parent.getWorldQuaternion(temp.p);
  temp.v.copy(axis).applyQuaternion(temp.p.invert());
  temp.q.setFromAxisAngle(temp.v.normalize(), angle);
  bone.quaternion.premultiply(temp.q);
}

// Blends each layer's weights toward their targets (crossfading at `rate` per second).
function blend(rig, targets, dt, rate = 9) {
  for (const [name, action] of Object.entries(rig.actions)) {
    if (FULL_CLIPS.includes(name) && rig.full !== name) { rig.weights[name] = 0; action.weight = 0; continue; }
    const want = targets[name] ?? 0;
    rig.weights[name] += (want - rig.weights[name]) * Math.min(1, dt * (SNAP_IN[name] && want > rig.weights[name] ? SNAP_IN[name] : rate));
    action.weight = rig.weights[name];
  }
}

// The torso from the legs' stride: the hips twist and roll with the captured gait; the chest turns
// back against that twist (overshooting a little, as a runner's shoulders do), leans into the pace,
// and the head is held level and on its line. Strong at a run, gentle at a walk, off while aiming
// down the sights (the aim correction owns the spine then) and in the air.
const stride = { f: new THREE.Vector3(), h: new THREE.Vector3(), q: new THREE.Quaternion() };
function torsoFromStride(rig, model, state, local, dt) {
  const { hips, spine, chest, head } = rig.bones;
  if (!hips || !spine || !chest) return;
  const pace = THREE.MathUtils.smoothstep(local.speed, .3, 3.2);
  const amount = pace * (state.aiming ? .25 : 1) * (state.airborne ? 0 : 1);
  rig.strideAmount = (rig.strideAmount ?? 0) + (amount - (rig.strideAmount ?? 0)) * Math.min(1, dt * 8);
  if (rig.strideAmount < .01) return;
  // The hips' twist: their side-to-side line against the body's facing, about the vertical.
  model.getWorldDirection(stride.f).setY(0).normalize();
  hips.getWorldQuaternion(stride.q);
  stride.h.set(1, 0, 0).applyQuaternion(stride.q).setY(0).normalize();
  const side = stride.f.clone().cross(UP).normalize();   // the body's right
  // The hips' side axis may point either way along the body; a line has no direction, so the twist
  // is folded into a quarter turn either side, and a real stride's twist is small.
  let twist = Math.atan2(stride.h.dot(stride.f), stride.h.dot(side));
  if (twist > Math.PI / 2) twist -= Math.PI;
  if (twist < -Math.PI / 2) twist += Math.PI;
  // Measured against the rest stance so only the stride's swing counts, not how the rig stands.
  rig.twistRest ??= twist;
  if (local.speed < .2) rig.twistRest += (twist - rig.twistRest) * Math.min(1, dt * 2);
  twist = THREE.MathUtils.clamp(twist - rig.twistRest, -.45, .45);
  const w = rig.strideAmount;
  turnWorld(spine, UP, -twist * .65 * w);
  turnWorld(chest, UP, -twist * .55 * w);
  // Lean into the pace (about the body's right axis), a touch more at a sprint.
  const lean = .16 * THREE.MathUtils.smoothstep(local.speed, 1.5, 4.5) * Math.sign(local.forward || 1);
  turnWorld(spine, side, lean * w);
  // The head stays level and looking down the line of travel.
  if (head) {
    turnWorld(head, UP, twist * .5 * w);
    turnWorld(head, side, -lean * .7 * w);
  }
}

// A grenade or stun charge thrown overhand with the left hand, and the lean of a dash; both from
// the game's events on this suit (state.throw, state.dash = { side, forward }).
// Started on the throw's wind-up (abilities.mjs THROW_WINDUP, .2 s): the whip forward reaches the
// release (about k = .42) as the grenade leaves the hand.
const THROW_TIME = .48;
// The dash (a 0.2 s thruster burst, abilities.mjs): which part of each captured lunge plays, from the
// push-off through the drive to the start of the recovery, over DASH_TIME.
const DASH_SPAN = { DashF: [.22, .61], DashB: [.39, .78], DashL: [.47, .86], DashR: [.47, .86] };
const DASH_TIME = .42;
// Moments that must land at once take the body faster than the usual blend.
const SNAP_IN = { DashF: 30, DashB: 30, DashL: 30, DashR: 30 };
const tw = { f: new THREE.Vector3(), r: new THREE.Vector3(), s: new THREE.Vector3(), p: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3() };
function throwAndDash(rig, model, state, dt) {
  if (state.throw) rig.throwT = 0;
  if (state.dash) { rig.dash = { side: state.dash.side ?? 0, forward: state.dash.forward ?? 0, t: 0 }; }
  const { chest, spine, armL } = rig.bones;
  model.getWorldDirection(tw.f).setY(0).normalize();
  tw.r.crossVectors(tw.f, UP).normalize();            // the body's right
  if (rig.throwT != null && armL && chest && !rig.full) {
    rig.throwT += dt;
    const k = rig.throwT / THROW_TIME;
    if (k >= 1) rig.throwT = null;
    else {
      // Wind up behind the shoulder, whip through to a high release in front, then back to the gun.
      armL.getWorldPosition(tw.s);
      const smooth = x => x * x * (3 - 2 * x);
      const wind = tw.a.copy(tw.s).addScaledVector(UP, .22).addScaledVector(tw.f, -.28).addScaledVector(tw.r, -.12);
      const release = tw.b.copy(tw.s).addScaledVector(UP, .2).addScaledVector(tw.f, .5).addScaledVector(tw.r, .05);
      let weight, coil;
      if (k < .3) { tw.p.copy(wind); weight = smooth(k / .3); coil = smooth(k / .3); }
      else if (k < .55) { const t = smooth((k - .3) / .25); tw.p.copy(wind).lerp(release, t); weight = 1; coil = 1 - 2 * t; }
      else { tw.p.copy(release); weight = 1 - smooth((k - .55) / .45); coil = -(1 - smooth((k - .55) / .45)); }
      // The chest coils away from the throw and uncoils through it.
      turnWorld(spine, UP, .25 * coil);
      turnWorld(chest, UP, .3 * coil);
      armIK(rig, tw.p, weight);
    }
  }
  if (rig.dash && spine) {
    rig.dash.t += dt;
    const k = rig.dash.t / .45;
    if (k >= 1) rig.dash = null;
    else {
      // Into the dash and back: sideways a roll, forward a lean.
      const amount = Math.sin(Math.PI * Math.min(1, k * 1.4)) * (1 - k * .3);
      const roll = -rig.dash.side * .32 * amount, pitch = Math.max(0, rig.dash.forward) * .22 * amount - Math.max(0, -rig.dash.forward) * .15 * amount;
      turnWorld(spine, tw.f, roll);
      turnWorld(spine, tw.r, pitch);
    }
  }
}

// How far the hips drop in the tuck pose below standing: lifting the hips by this (times the tuck)
// in the air brings the feet up under the body. Measured once per rig from its own clips.
function measureTuck(rig, model) {
  const { actions, mixer, bones } = rig;
  const saved = Object.fromEntries(Object.entries(actions).map(([n, a]) => [n, a.weight]));
  const height = name => {
    for (const a of Object.values(actions)) a.weight = 0;
    if (!actions[name]) return null;
    actions[name].weight = 1;
    mixer.update(0);
    model.updateMatrixWorld(true);
    return bones.hips.getWorldPosition(new THREE.Vector3()).y;
  };
  const stand = height('Stand'), tuck = height('Tuck');
  for (const [n, w] of Object.entries(saved)) actions[n].weight = w;
  mixer.update(0);
  model.updateMatrixWorld(true);
  return stand != null && tuck != null ? THREE.MathUtils.clamp(stand - tuck, 0, .6) : .3;
}

// Two-bone IK for the left arm: the wrist goes to the rifle's support point (the handguard), the
// elbow staying on the side it was animated toward, blended by `weight`. Run after everything that
// moves the rifle (aim correction, recoil), so the hand stays on the gun.
const ik = { s: new THREE.Vector3(), e: new THREE.Vector3(), w: new THREE.Vector3(), t: new THREE.Vector3(), pole: new THREE.Vector3(),
  a: new THREE.Vector3(), b: new THREE.Vector3(), d: new THREE.Vector3(), q: new THREE.Quaternion(), qp: new THREE.Quaternion(), qb: new THREE.Quaternion() };
function aimBone(bone, from, to, weight) {
  // Turns `bone` (in world terms) so the direction `from` becomes `to`.
  ik.q.setFromUnitVectors(from, to);
  if (weight < 1) ik.q.slerp(ik.qb.identity(), 1 - weight);
  bone.getWorldQuaternion(ik.qb);
  bone.parent.getWorldQuaternion(ik.qp);
  bone.quaternion.copy(ik.qp.invert().multiply(ik.q).multiply(ik.qb));
}
function supportHandIK(rig, weight) {
  if (!rig.gun.parent) return;
  // Its ancestors (the hand, the arm) may have turned since: bring the chain up to date.
  rig.gun.updateWorldMatrix(true, false);
  const target = ik.t.copy(rig.support()).add(WRIST_FROM_PALM);
  rig.gun.localToWorld(target);
  armIK(rig, target, weight);
}
// Two-bone IK: `end` (the wrist or ankle) to a world point (ik.t), the middle joint bending toward
// `pole` (a world direction across the root-to-target line), or toward the side it was animated
// on when no pole is given.
function limbIK(top, mid, end, target, weight, pole = null) {
  if (!top || !mid || !end) return;
  if (target !== ik.t) ik.t.copy(target);
  top.getWorldPosition(ik.s); mid.getWorldPosition(ik.e); end.getWorldPosition(ik.w);
  const upper = ik.s.distanceTo(ik.e), lower = ik.e.distanceTo(ik.w);
  if (upper < 1e-4 || lower < 1e-4) return;
  const toTarget = ik.a.subVectors(ik.t, ik.s);
  const reach = THREE.MathUtils.clamp(toTarget.length(), Math.abs(upper - lower) + 1e-3, upper + lower - 1e-3);
  const dir = toTarget.normalize();
  // Where the end goes: the target, or as far toward it as the limb reaches.
  const endTarget = ik.d.copy(ik.s).addScaledVector(dir, reach);
  // The bend's side, made perpendicular to the root-to-target line.
  if (pole) ik.pole.copy(pole); else ik.pole.subVectors(ik.e, ik.s);
  ik.pole.addScaledVector(dir, -ik.pole.dot(dir));
  if (ik.pole.lengthSq() < 1e-8) ik.pole.set(0, -1, 0);
  ik.pole.normalize();
  const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
  const out = Math.sqrt(Math.max(0, upper * upper - along * along));
  const joint = ik.b.copy(ik.s).addScaledVector(dir, along).addScaledVector(ik.pole, out);
  // Upper bone: point at the new joint; lower bone: point at the target.
  aimBone(top, ik.pole.subVectors(ik.e, ik.s).normalize(), joint.sub(ik.s).normalize(), weight);
  mid.getWorldPosition(ik.e); end.getWorldPosition(ik.w);
  aimBone(mid, ik.pole.subVectors(ik.w, ik.e).normalize(), endTarget.sub(ik.e).normalize(), weight);
}

// The left wrist to a world point, the elbow kept on its animated side.
function armIK(rig, target, weight) {
  const { armL, foreL, handL } = rig.bones;
  limbIK(armL, foreL, handL, target, weight);
}

// The slide, over the clips: hips dropped low, the right leg driven out ahead with the heel on the
// floor, the left folded under with its knee out to the side, the body leaning back over them,
// as a sprint slide is done. Eased in fast and out slower, so dropping into it has impact and
// coming up does not snap. The legs' lengths and the ankles' standing height are measured once
// from the rig's own Stand pose, so every suit slides on its own proportions.
const slideTemp = { f: new THREE.Vector3(), r: new THREE.Vector3(), o: new THREE.Vector3(), h: new THREE.Vector3(), t: new THREE.Vector3(),
  p: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3() };
function slidePose(rig, model, state, dt) {
  const want = state.sliding ? 1 : 0;
  rig.slide += (want - rig.slide) * Math.min(1, dt * (want ? 16 : 7));
  const w = rig.slide * rig.slide * (3 - 2 * rig.slide);
  if (w < .005) return;
  const b = rig.bones, legs = rig.legs ??= measureLegs(rig, model);
  if (!b.hips || !legs) return;
  const { f, r, o, h, t, p } = slideTemp;
  f.set(Math.sin(state.aimYaw), 0, Math.cos(state.aimYaw));
  r.set(Math.cos(state.aimYaw), 0, -Math.sin(state.aimYaw));
  const ground = model.getWorldPosition(o).y;
  // Hips: down until the hip joints sit at about a third of a leg above the ankles, a little back.
  b.upLegR.getWorldPosition(h); b.upLegL.getWorldPosition(t);
  const hipY = (h.y + t.y) / 2, wantY = ground + legs.ankle + legs.length * .36;
  const hips = b.hips.getWorldPosition(p);
  hips.y += (wantY - hipY) * w;
  hips.addScaledVector(f, -.06 * w);
  b.hips.parent.updateWorldMatrix(true, false);
  b.hips.parent.worldToLocal(hips);
  b.hips.position.copy(hips);
  // The pelvis turns a little toward the tucked leg's side, opening the lead leg ahead.
  turnWorld(b.hips, UP, -.22 * w);
  // Lead leg: nearly straight, the heel on the floor ahead.
  b.upLegR.getWorldPosition(h);
  const ahead = Math.sqrt(Math.max(0, (legs.length * .97) ** 2 - (h.y - ground - legs.ankle) ** 2));
  t.copy(h).addScaledVector(f, ahead).addScaledVector(r, .05);
  t.y = ground + legs.ankle * .8;
  limbIK(b.upLegR, b.legR, b.footR, t, w, slideTemp.a.copy(UP).addScaledVector(f, .3));
  // Trailing leg: folded under the hips, knee out to the side and forward, the shin on the floor.
  b.upLegL.getWorldPosition(h);
  t.copy(h).addScaledVector(f, -.12).addScaledVector(r, .12);
  t.y = ground + legs.ankle * .9;
  limbIK(b.upLegL, b.legL, b.footL, t, w, slideTemp.a.copy(r).multiplyScalar(-.75).addScaledVector(f, .65).addScaledVector(UP, -.15));
  // Feet: the lead toes up off the floor, the trailing foot laid along the floor behind.
  if (b.toeR) {
    b.footR.getWorldPosition(h); b.toeR.getWorldPosition(t);
    aimBone(b.footR, slideTemp.b.subVectors(t, h).normalize(), slideTemp.a.copy(f).addScaledVector(UP, .8).normalize(), w);
  }
  if (b.toeL) {
    b.footL.getWorldPosition(h); b.toeL.getWorldPosition(t);
    aimBone(b.footL, slideTemp.b.subVectors(t, h).normalize(), slideTemp.a.copy(f).multiplyScalar(-1).addScaledVector(r, .3).addScaledVector(UP, -.25).normalize(), w);
  }
  // The body leans back over the legs, the head kept up to look ahead.
  turnWorld(b.spine, r, .2 * w);
  turnWorld(b.chest, r, .06 * w);
  turnWorld(b.head, r, -.25 * w);
}

// Airtime, over the clips: a running jump's legs, by the suit's vertical speed. Taking off, the
// right knee drives up and the left leg trails from the push; over the top both gather under the
// body; falling, they reach down for the floor, one a little ahead of the other. The feet are
// placed relative to the hip joints (two-bone IK, knees bending forward), on the suit's own
// proportions; the landing's squat follows from the clips (rig.squat).
const JUMP_LEGS = {
  // [right forward, right down, left forward, left down], in leg lengths from the hip joint.
  rise: [.3, .5, -.3, .9], top: [.16, .58, -.02, .64], fall: [.14, .9, -.1, .84],
};
const jumpTemp = { k: [0, 0, 0, 0] };
function jumpLegs(rig, model, state, dt) {
  const airborne = !!state.airborne && !state.sliding && state.mantleProgress == null;
  rig.air += ((airborne ? 1 : 0) - rig.air) * Math.min(1, dt * (airborne ? 12 : 20));
  const w = rig.air * rig.air * (3 - 2 * rig.air);
  if (w < .005) return;
  const b = rig.bones, legs = rig.legs ??= measureLegs(rig, model);
  if (!legs) return;
  const vy = state.vy ?? 0;
  const from = JUMP_LEGS.top, to = vy > 0 ? JUMP_LEGS.rise : JUMP_LEGS.fall;
  const k = vy > 0 ? THREE.MathUtils.smoothstep(vy, .5, 5) : THREE.MathUtils.smoothstep(-vy, .5, 6);
  for (let i = 0; i < 4; i++) jumpTemp.k[i] = from[i] + (to[i] - from[i]) * k;
  const { f, r, h, t, a } = slideTemp;
  f.set(Math.sin(state.aimYaw), 0, Math.cos(state.aimYaw));
  r.set(Math.cos(state.aimYaw), 0, -Math.sin(state.aimYaw));
  // Each knee bends forward and a little out over its own foot, so they never cave in together.
  const legsOf = [[b.upLegR, b.legR, b.footR, b.toeR, 0, 1], [b.upLegL, b.legL, b.footL, b.toeL, 2, -1]];
  for (const [top, mid, end, toe, i, side] of legsOf) {
    if (!top) continue;
    top.getWorldPosition(h);
    t.copy(h).addScaledVector(f, jumpTemp.k[i] * legs.length);
    t.y -= jumpTemp.k[i + 1] * legs.length;
    limbIK(top, mid, end, t, w, a.copy(f).addScaledVector(UP, .2).addScaledVector(r, side * .35));
    if (toe) {
      // Toes pointed down a little from the push, flatter as the foot reaches for the floor.
      end.getWorldPosition(h); toe.getWorldPosition(t);
      const point = vy > 0 ? .7 : .3;
      aimBone(end, slideTemp.b.subVectors(t, h).normalize(), a.copy(f).addScaledVector(UP, -point).normalize(), w * .8);
    }
  }
}

// The game moves a suit much faster than the clips were captured at (a 6.9 m/s run, a 10.8 m/s
// sprint, against a 2.8 m/s captured run). Playing a clip fast enough to keep its feet planted
// would churn the legs at four times a real cadence. A runner speeds up mostly by lengthening the
// stride and only partly by quickening it, so the clips do the same: the cadence rises by under a
// third of the extra speed (capped), and the rest goes into a longer stride (strideSwing).
const CADENCE = { share: .3, cap: 1.6, swing: .32, swingCap: 1.45 };
function cadence(speed, clipSpeed, cap = CADENCE.cap) {
  const ratio = speed / clipSpeed;
  return ratio <= 1 ? Math.max(.4, ratio) : Math.min(cap, 1 + (ratio - 1) * CADENCE.share);
}
// How much longer the stride must be at this speed, for the cadence above.
function strideLength(speed, clipSpeed) {
  const ratio = speed / clipSpeed;
  return ratio <= 1 ? 1 : ratio / cadence(speed, clipSpeed);
}
// Swings the thighs (and less, the knees) further from the standing pose than the clip does: a
// longer, more powerful stride. Each bone's turn away from its Stand rotation is scaled.
const swingTemp = { d: new THREE.Quaternion(), r: new THREE.Quaternion(), v: new THREE.Vector3() };
function strideSwing(rig, model, amount) {
  if (amount < .005) return;
  const legs = rig.legs ??= measureLegs(rig, model);
  if (!legs?.rest) return;
  for (const [name, gain] of [['upLegL', 1], ['upLegR', 1], ['legL', .55], ['legR', .55]]) {
    const bone = rig.bones[name], rest = legs.rest[name];
    if (!bone || !rest) continue;
    // The clip's turn from rest, in the parent's frame: animated = delta * rest.
    const d = swingTemp.d.copy(bone.quaternion).multiply(swingTemp.r.copy(rest).invert());
    if (d.w < 0) { d.x = -d.x; d.y = -d.y; d.z = -d.z; d.w = -d.w; }
    const half = Math.acos(Math.min(1, d.w)), sin = Math.sin(half);
    if (sin < 1e-5) continue;
    const angle = 2 * half * (1 + amount * gain);
    d.setFromAxisAngle(swingTemp.v.set(d.x / sin, d.y / sin, d.z / sin), angle);
    bone.quaternion.copy(d.multiply(rest));
  }
}

// Turning on the spot: the legs hold their facing while the body turns above them (the hips
// twisted back, the spine and chest carrying the turn up to the rifle), as a standing soldier
// turns from the waist; past TURN.start the feet step round to catch up, at TURN.rate, with a
// short shuffle of the side-step clip, and the twist never exceeds TURN.max. Moving, the legs
// ease back under the body. Without it a standing suit spun on its heels, feet sliding.
const TURN = { start: .75, max: 1.1, rate: 5.5, settle: .06 };
function legTurn(rig, model, standing, dt) {
  model.getWorldDirection(temp.d);
  const facing = Math.atan2(temp.d.x, temp.d.z);
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  if (rig.legYaw == null) rig.legYaw = facing;
  let d = wrap(facing - rig.legYaw);
  if (!standing) {
    rig.turning = 0;
    rig.legYaw = wrap(rig.legYaw + d * Math.min(1, dt * 10));
  } else {
    if (!rig.turning && Math.abs(d) > TURN.start) rig.turning = Math.sign(d);
    if (rig.turning) {
      rig.legYaw = wrap(rig.legYaw + Math.sign(d) * Math.min(Math.abs(d), TURN.rate * dt));
      if (Math.abs(wrap(facing - rig.legYaw)) < TURN.settle) rig.turning = 0;
    }
    // A fast spin drags the legs with it rather than wringing the waist.
    d = wrap(facing - rig.legYaw);
    if (Math.abs(d) > TURN.max) rig.legYaw = wrap(facing - Math.sign(d) * TURN.max);
  }
  return wrap(facing - rig.legYaw);
}
function twistLegs(rig, model, d) {
  const { hips, spine, chest } = rig.bones;
  if (!hips || !spine || Math.abs(d) < 1e-3) return;
  turnWorld(hips, UP, -d);
  turnWorld(spine, UP, d * .55);
  turnWorld(chest ?? spine, UP, d * .45);
}

// Hands on the ledge, over the captured climb: a mantle reaches both hands to the lip as it
// starts, holds them there through the pull and lets go as the suit tops out (the rifle, in the
// right hand, comes with it); a vault plants the left hand on the top as the legs swing over.
// The lip and the direction of the climb come from the game (abilities.mjs startMantle).
const ledgeTemp = { t: new THREE.Vector3(), r: new THREE.Vector3(), f: new THREE.Vector3(), p: new THREE.Vector3() };
function handsOnLedge(rig, model, state) {
  const lip = state.mantleLip, k = state.mantleProgress;
  if (!lip || k == null) return;
  const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
  const w = state.vaulting ? smooth(.05, .2, k) * (1 - smooth(.45, .65, k)) : smooth(0, .14, k) * (1 - smooth(.5, .74, k));
  if (w < .01) return;
  const { t, r, f, p } = ledgeTemp, b = rig.bones;
  f.set(lip.dx, 0, lip.dz).normalize();
  r.set(lip.dz, 0, -lip.dx);                    // the climb's right
  // On the edge's top, a little back from where the ledge was found, shoulder width apart.
  p.set(lip.x, lip.y + .03, lip.z).addScaledVector(f, -.06);
  const hands = state.vaulting ? [[b.armL, b.foreL, b.handL, -.08]] : [[b.armL, b.foreL, b.handL, -.24], [b.armR, b.foreR, b.handR, .24]];
  for (const [top, mid, end, side] of hands) {
    if (!top) continue;
    t.copy(p).addScaledVector(r, side);
    // Elbows bend down, out and back, as when pushing up off a ledge.
    limbIK(top, mid, end, t, w, slideTemp.a.set(0, -1, 0).addScaledVector(r, Math.sign(side) * .6).addScaledVector(f, -.3));
  }
}

// Planted feet, standing: each foot stays where it was put down while the body turns and sways
// above it, and steps (lifted in a little arc, one foot at a time) once the pose wants it more
// than PLANT.reach away. A turn on the spot is then taken in pivot steps rather than with the feet
// sliding round under it; moving off releases them at once.
const PLANT = { reach: .1, step: .24, lift: .07 };
const plantTemp = { d: new THREE.Vector3(), t: new THREE.Vector3(), f: new THREE.Vector3() };
function plantFeet(rig, model, state, standing, dt) {
  rig.plant = (rig.plant ?? 0) + ((standing ? 1 : 0) - (rig.plant ?? 0)) * Math.min(1, dt * (standing ? 8 : 24));
  if (rig.plant < .01) { rig.planted = null; return; }
  const b = rig.bones;
  const feet = rig.planted ??= { L: { at: null, step: null }, R: { at: null, step: null } };
  const legs = { L: [b.upLegL, b.legL, b.footL], R: [b.upLegR, b.legR, b.footR] };
  const want = {};
  for (const side of ['L', 'R']) {
    const [, , foot] = legs[side];
    if (!foot) return;
    want[side] = foot.getWorldPosition(new THREE.Vector3());
    feet[side].at ??= want[side].clone();
  }
  // One foot steps at a time: the one furthest from where the pose wants it.
  if (!feet.L.step && !feet.R.step) {
    const gap = side => Math.hypot(want[side].x - feet[side].at.x, want[side].z - feet[side].at.z);
    const side = gap('L') > gap('R') ? 'L' : 'R';
    if (gap(side) > PLANT.reach) feet[side].step = { from: feet[side].at.clone(), t: 0 };
  }
  const { t, f } = plantTemp;
  f.set(Math.sin(state.aimYaw), 0, Math.cos(state.aimYaw));
  for (const side of ['L', 'R']) {
    const foot = feet[side];
    if (foot.step) {
      foot.step.t = Math.min(1, foot.step.t + dt / PLANT.step);
      const k = foot.step.t * foot.step.t * (3 - 2 * foot.step.t);
      t.lerpVectors(foot.step.from, want[side], k);
      t.y += Math.sin(Math.PI * foot.step.t) * PLANT.lift;
      if (foot.step.t >= 1) { foot.at.copy(want[side]); foot.step = null; }
    } else t.copy(foot.at);
    const [top, mid, end] = legs[side];
    limbIK(top, mid, end, t, rig.plant, plantTemp.d.copy(f).addScaledVector(UP, .2));
  }
}

// The legs' length (hip joint to ankle) and the ankles' height when standing, from the Stand clip.
function measureLegs(rig, model) {
  const { actions, mixer, bones: b } = rig;
  if (!actions.Stand || !b.upLegL || !b.legL || !b.footL) return null;
  const saved = Object.fromEntries(Object.entries(actions).map(([n, a]) => [n, a.weight]));
  for (const a of Object.values(actions)) a.weight = 0;
  actions.Stand.weight = 1;
  mixer.update(0);
  model.updateMatrixWorld(true);
  const at = bone => bone.getWorldPosition(new THREE.Vector3());
  const hip = at(b.upLegL), knee = at(b.legL), ankle = at(b.footL);
  const legs = { length: hip.distanceTo(knee) + knee.distanceTo(ankle), ankle: Math.max(.03, ankle.y - model.getWorldPosition(new THREE.Vector3()).y) };
  legs.rest = Object.fromEntries(['upLegL', 'upLegR', 'legL', 'legR'].filter(n => b[n]).map(n => [n, b[n].quaternion.clone()]));
  for (const [n, w] of Object.entries(saved)) actions[n].weight = w;
  mixer.update(0);
  model.updateMatrixWorld(true);
  return legs;
}

function playFull(rig, name) {
  if (rig.full === name) return;
  rig.full = name;
  const action = rig.actions[name];
  if (!action) return;
  action.reset().play();
  action.time = FALL_FROM[name] ?? 0;
  rig.weights[name] = 0;
}

// Poses the rig from the soldier's state for this frame. `state` is the simulation's
// enemy.soldier plus how fast and which way the body moved.
export function poseNanonaut(rig, model, state, dt, reduceMotion) {
  const { actions } = rig;
  const targets = {};
  const local = state.local ?? { forward: 0, right: 0, speed: 0 };
  const crouch = state.stance === 'crouch';
  const aiming = state.aiming;
  let strideLen = 1;
  // Full-body moments (a dodge, a stagger) take over both layers until they finish. A downed co-op
  // suit falls as a death does and stays down until revived.
  const downClip = prefer(actions, 'MDeathBack', 'DeathBack');
  if (state.downed) { if (rig.full !== downClip) { rig.full = null; playFull(rig, downClip); } }
  else if (rig.full) {
    const action = actions[rig.full];
    if (!action || !action.isRunning() || action.time >= action.getClip().duration - .02 || rig.full === downClip) rig.full = null;
  }
  if (state.dodge && !rig.full) playFull(rig, state.dodgeDir > 0 ? 'DodgeL' : 'DodgeR');
  if (state.stagger && !rig.full) playFull(rig, 'Stagger');
  // A heavy hit (flinchNanonaut): the captured hit reaction, where the rig has it.
  if (rig.hitReact) { rig.hitReact = false; if (!rig.full && actions.MHit && !state.downed) playFull(rig, 'MHit'); }
  // A mantle or vault: the captured climb, scrubbed by its progress, takes the whole body.
  const climbing = state.mantleProgress != null && actions.Mantle && !rig.full;
  if (state.bash && actions.BashUpper && !rig.full) {
    actions.BashUpper.reset().play();
    actions.BashUpper.timeScale = BASH_SPEED;
    rig.bashTime = 0;
  }
  if (state.dash && !rig.full && !reduceMotion) {
    const { side = 0, forward = 1 } = state.dash;
    const name = Math.abs(forward) >= Math.abs(side) ? (forward >= 0 ? 'DashF' : 'DashB') : (side > 0 ? 'DashR' : 'DashL');
    if (actions[name]) { rig.dashClip = name; rig.dashTime = 0; actions[name].reset().play(); actions[name].timeScale = 0; }
  }
  if (rig.dashClip) {
    rig.dashTime += dt;
    const [from, to] = DASH_SPAN[rig.dashClip], k = Math.min(1, rig.dashTime / DASH_TIME);
    // Fast through the push, easing into the recovery.
    actions[rig.dashClip].time = actions[rig.dashClip].getClip().duration * (from + (to - from) * (1 - (1 - k) * (1 - k)));
    if (k >= 1 || rig.full) rig.dashClip = null;
  }
  if (rig.bashTime != null) {
    rig.bashTime += dt;
    if (rig.bashTime * BASH_SPEED >= actions.BashUpper.getClip().duration - .02) rig.bashTime = null;
  }
  if (rig.full) targets[rig.full] = 1;
  else if (climbing) {
    const clip = state.vaulting && actions.Vault ? 'Vault' : 'Mantle';
    const [from, to] = clip === 'Vault' ? rig.vaultSpan : MANTLE_SPAN, d = actions[clip].getClip().duration;
    actions[clip].time = d * (from + (to - from) * THREE.MathUtils.clamp(state.mantleProgress, 0, 1));
    targets[clip] = 1;
  } else if (state.atEase && actions.AtEase) targets.AtEase = 1;
  else {
    // Legs.
    const speed = local.speed;
    strideLen = 1;
    if (crouch) {
      if (speed < .18) targets.Crouch = 1;
      else { targets.CrouchWalk = 1; actions.CrouchWalk.timeScale = Math.max(.5, cadence(speed, CLIP_SPEED.CrouchWalk, 1.8)) * Math.sign(local.forward || 1); strideLen = strideLength(speed, CLIP_SPEED.CrouchWalk); }
    } else if (speed < .15) {
      targets.Stand = 1;
      // A turn on the spot is stepped round by the planted feet (plantFeet).
    }
    else {
      // A directional blend by the direction of travel, from the walks into the runs as the pace
      // passes a jog (never while aiming, which keeps the walks), and from the run into the sprint.
      // A clip a suit lacks falls back to its slower counterpart.
      const f = local.forward / Math.max(speed, 1e-3), r = local.right / Math.max(speed, 1e-3);
      const run = aiming ? 0 : THREE.MathUtils.smoothstep(speed, 2.4, 4.4);
      const sprint = THREE.MathUtils.smoothstep(speed, 7.5, 10);
      const have = (name, fallback) => (actions[name] ? name : fallback);
      const parts = [
        ['Walk', Math.max(0, f) * (1 - run)], ['WalkBack', Math.max(0, -f) * (1 - run)],
        ['StrafeL', Math.max(0, -r) * (1 - run)], ['StrafeR', Math.max(0, r) * (1 - run)],
        ['Run', Math.max(0, f) * run * (actions.Sprint ? 1 - sprint : 1)], [have('Sprint', 'Run'), actions.Sprint ? Math.max(0, f) * run * sprint : 0],
        [have('RunBack', 'WalkBack'), Math.max(0, -f) * run], [have('RunL', 'StrafeL'), Math.max(0, -r) * run], [have('RunR', 'StrafeR'), Math.max(0, r) * run],
      ];
      const sum = parts.reduce((total, [, w]) => total + w, 0) || 1;
      for (const [name, w] of parts) {
        if (!w || !actions[name]) continue;
        targets[name] = (targets[name] ?? 0) + w / sum;
      }
      for (const name of LOCOMOTION) {
        if (!targets[name] || !actions[name]) continue;
        actions[name].timeScale = cadence(speed, CLIP_SPEED[name]);
        strideLen += targets[name] * (strideLength(speed, CLIP_SPEED[name]) - 1);
      }
    }
    // A dash's lunge takes the legs while it plays, handing back over its last fifth.
    if (rig.dashClip) {
      const k = rig.dashTime / DASH_TIME, w = k < .8 ? 1 : 1 - (k - .8) / .2;
      for (const name of LOWER_CLIPS) if (targets[name]) targets[name] *= 1 - w;
      targets[rig.dashClip] = w;
    }
    // Airtime and landings, over the legs: tucked toward the top of a jump and reaching for the
    // floor as the suit falls faster, then a squat on landing as deep as the fall was fast.
    const airborne = !!state.airborne;
    if (airborne) rig.fallSpeed = Math.max(0, -(state.vy ?? 0));
    if (rig.wasAirborne && !airborne && !reduceMotion) rig.squat = Math.max(rig.squat, THREE.MathUtils.clamp(rig.fallSpeed / 9, .22, .85));
    rig.wasAirborne = airborne;
    const tuckTarget = airborne && !reduceMotion ? THREE.MathUtils.clamp(1 - Math.max(0, -(state.vy ?? 0)) / 7, .3, 1) * .9 : 0;
    rig.tuck += (tuckTarget - rig.tuck) * Math.min(1, dt * (airborne ? 9 : 16));
    rig.squat *= Math.exp(-dt * 5.5);
    // A slide drops low on bent legs.
    const slide = state.sliding ? .95 : 0;
    const override = Math.min(1, Math.max(rig.tuck, rig.squat, slide));
    if (override > .001 && actions.Tuck) {
      for (const name of LOWER_CLIPS) if (targets[name]) targets[name] *= 1 - override;
      targets.Tuck = override;
    }
    // Upper body.
    if (state.reloading) {
      targets.Reload = 1;
      if (!rig.reloading) { actions.Reload.reset().play(); actions.Reload.timeScale = actions.Reload.getClip().duration / Math.max(.5, state.reloadTime); }
    } else if (state.hidden) targets.Cover = 1;
    // Sliding, the rifle comes up ready to fire, as it can.
    else if (aiming || state.sliding) targets.Aim = 1;
    else targets.LowReady = 1;
    // Sprinting, the arms pump with the stride instead of holding the rifle up.
    rig.sprintArms = (rig.sprintArms ?? 0) + ((state.sprinting && !aiming && !state.reloading && actions.SprintUpper ? 1 : 0) - (rig.sprintArms ?? 0)) * Math.min(1, dt * (state.sprinting ? 8 : 16));
    if (rig.sprintArms > .01 && actions.SprintUpper && actions.Sprint) {
      for (const name of UPPER_CLIPS) if (targets[name]) targets[name] *= 1 - rig.sprintArms;
      targets.SprintUpper = rig.sprintArms;
      actions.SprintUpper.timeScale = actions.Sprint.timeScale;
      actions.SprintUpper.time = actions.Sprint.time;
    }
    // The bash takes the upper body while it plays.
    if (rig.bashTime != null) {
      for (const name of UPPER_CLIPS) if (targets[name]) targets[name] = 0;
      targets.BashUpper = 1;
    }
    rig.reloading = state.reloading;
  }
  blend(rig, targets, dt, rig.full ? 14 : 9);
  rig.mixer.update(reduceMotion ? dt * .9 : dt);
  // The longer stride of a fast run (see CADENCE), not over the tuck, the landing or a slide.
  const swingWant = rig.full || state.mantleProgress != null || reduceMotion ? 0
    : Math.min(CADENCE.swingCap - 1, (strideLen - 1) * CADENCE.swing) * (1 - Math.min(1, rig.tuck + rig.squat + rig.slide));
  rig.swing = (rig.swing ?? 0) + (swingWant - (rig.swing ?? 0)) * Math.min(1, dt * 6);
  strideSwing(rig, model, rig.swing);
  // In the air the tucked legs come up under the body rather than the body sinking onto them.
  if (rig.tuck > .01 && rig.bones.hips && !rig.full) {
    rig.tuckLift ??= measureTuck(rig, model);
    const hips = rig.bones.hips;
    const at = hips.getWorldPosition(temp.v);
    at.y += rig.tuck * rig.tuckLift;
    hips.parent.updateWorldMatrix(true, false);
    hips.parent.worldToLocal(at);
    hips.position.copy(at);
  }
  if (!rig.full && !state.atEase && !reduceMotion && state.mantleProgress == null && rig.bashTime == null) torsoFromStride(rig, model, state, local, dt);
  // The legs' own facing on a turn on the spot (not in the air, a slide, a climb or a full-body move).
  const planted = !rig.full && !reduceMotion && !state.airborne && !state.sliding && state.mantleProgress == null && !state.atEase;
  const legTwist = planted ? legTurn(rig, model, local.speed < .3, dt) : (rig.legYaw = null, rig.turning = 0, 0);
  rig.legTwist = (rig.legTwist ?? 0) + (legTwist - (rig.legTwist ?? 0)) * Math.min(1, dt * 20);
  twistLegs(rig, model, rig.legTwist);
  plantFeet(rig, model, state, planted && local.speed < .3 && state.stance !== 'crouch', dt);
  if (!rig.full && !reduceMotion) { slidePose(rig, model, state, dt); jumpLegs(rig, model, state, dt); }
  if (!rig.full && !reduceMotion && state.mantleProgress != null) handsOnLedge(rig, model, state);
  // Aim correction: turn the spine and chest so the barrel points where the simulation aims.
  const aimWeight = rig.full ? 0 : (rig.weights.Aim ?? 0) * (1 - (rig.weights.Reload ?? 0));
  if (aimWeight > .01 && rig.bones.weapon) {
    for (let pass = 0; pass < 2; pass++) {
      rig.bones.weapon.getWorldQuaternion(temp.q);
      const barrel = temp.v.set(0, 1, 0).applyQuaternion(temp.q);
      const want = temp.d.set(Math.sin(state.aimYaw) * Math.cos(state.aimPitch), Math.sin(state.aimPitch), Math.cos(state.aimYaw) * Math.cos(state.aimPitch));
      const yawError = Math.atan2(barrel.x * want.z - barrel.z * want.x, barrel.x * want.x + barrel.z * want.z);
      const pitchError = Math.asin(THREE.MathUtils.clamp(want.y, -1, 1)) - Math.asin(THREE.MathUtils.clamp(barrel.y, -1, 1));
      const yaw = -THREE.MathUtils.clamp(yawError, -1, 1) * aimWeight, pitch = THREE.MathUtils.clamp(pitchError, -.9, .9) * aimWeight;
      const right = temp.w.set(Math.cos(state.aimYaw), 0, -Math.sin(state.aimYaw));
      turnWorld(rig.bones.spine, UP, yaw * .55);
      turnWorld(rig.bones.chest, UP, yaw * .45);
      turnWorld(rig.bones.spine, right, -pitch * .45);
      turnWorld(rig.bones.chest, right, -pitch * .55);
    }
  }
  // Recoil and hit flinches on top.
  rig.recoil *= Math.exp(-dt * 16);
  if (rig.recoil > .01 && !reduceMotion) {
    const right = temp.w.set(Math.cos(state.aimYaw), 0, -Math.sin(state.aimYaw));
    turnWorld(rig.bones.chest, right, rig.recoil * .07);
    turnWorld(rig.bones.head, right, rig.recoil * .03);
  }
  if (rig.flinch.lengthSq() > 1e-5 && !reduceMotion) {
    // About the body's own axes: back about its right, aside about its forward (the world's X and Z
    // were only right for a suit facing one way).
    turnWorld(rig.bones.spine, temp.w.set(Math.cos(state.aimYaw), 0, -Math.sin(state.aimYaw)), rig.flinch.x);
    turnWorld(rig.bones.chest, temp.w.set(Math.sin(state.aimYaw), 0, Math.cos(state.aimYaw)), rig.flinch.z);
    rig.flinch.multiplyScalar(Math.exp(-dt * 10));
  }
  // The support hand on the handguard, through everything that holds the rifle with both hands.
  const free = rig.full || state.downed || state.atEase || state.mantleProgress != null;
  const reload = rig.weights.Reload ?? 0;
  const ikWant = free || !rig.gun.visible ? 0 : (1 - reload) * (1 - (rig.sprintArms ?? 0));
  rig.ik += (ikWant - rig.ik) * Math.min(1, dt * 12);
  if (rig.ik > .01) supportHandIK(rig, rig.ik);
  if (!reduceMotion) throwAndDash(rig, model, state, dt);
  // The layers above turn bones without updating everything under them each time (reading a
  // bone's world position or rotation brings its own ancestors up to date, as three.js does):
  // one full update here leaves the finished pose for whatever reads it next.
  model.updateMatrixWorld(true);
  rig.flashTime = Math.max(0, rig.flashTime - dt);
  rig.flash.visible = !reduceMotion && rig.flashTime > 0;
  if (rig.flash.visible) rig.flash.rotation.z = Math.random() * Math.PI;
}

export function fireNanonaut(rig, reduceMotion, out) {
  rig.recoil = 1;
  rig.flashTime = reduceMotion ? 0 : .065;
  rig.flash.scale.setScalar(.8 + Math.random() * .5);
  return rig.muzzle.getWorldPosition(out);
}

export function flinchNanonaut(rig, from, model, heavy) {
  // Rocked away from the shot: more by heavy rounds.
  const dx = model.position.x - from.x, dz = model.position.z - from.z, d = Math.hypot(dx, dz) || 1;
  const facing = model.rotation.y;
  const back = (dx / d) * Math.sin(facing) + (dz / d) * Math.cos(facing);
  const side = (dx / d) * Math.cos(facing) - (dz / d) * Math.sin(facing);
  const kick = heavy ? .28 : .12;
  if (heavy) rig.hitReact = true;
  rig.flinch.x -= back * kick;
  rig.flinch.z += side * kick;
}

// The game's view of one Nanonaut, each frame (called from pathogen-views.mjs). Its scale is set too:
// an armoured elite is drawn larger on top of it.
export function updateNanonautView(world, enemy, view, dt, reduceMotion, floor) {
  const rig = view.rig;
  const s = enemy.soldier ?? {};
  const last = rig.lastPosition ??= new THREE.Vector3(enemy.x, 0, enemy.z);
  const dx = enemy.x - last.x, dz = enemy.z - last.z;
  last.set(enemy.x, 0, enemy.z);
  const moved = Math.hypot(dx, dz);
  // Velocity, smoothed, in the body's own frame.
  const vx = moved < 2 && dt > 0 ? dx / dt : 0, vz = moved < 2 && dt > 0 ? dz / dt : 0;
  rig.vx = THREE.MathUtils.damp(rig.vx ?? 0, vx, 10, dt);
  rig.vz = THREE.MathUtils.damp(rig.vz ?? 0, vz, 10, dt);
  const yaw = s.aimYaw ?? enemy.heading ?? 0;
  let turn = yaw - (rig.facing ?? yaw);
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  rig.facing = (rig.facing ?? yaw) + turn * Math.min(1, dt * 10);
  const forward = rig.vx * Math.sin(rig.facing) + rig.vz * Math.cos(rig.facing);
  const right = -(rig.vx * Math.cos(rig.facing) - rig.vz * Math.sin(rig.facing));
  const speed = Math.hypot(rig.vx, rig.vz);
  view.model.position.set(enemy.x, (enemy.feet ?? 0) + floor, enemy.z);
  view.model.rotation.set(0, rig.facing, 0);
  view.model.scale.setScalar(1);
  view.hit = Math.max(0, view.hit - dt * 7);
  // A soldier far off is posed every second or fourth frame, with the time it missed: it is a few
  // dozen pixels tall there. Seen through a scope it is as near as it looks.
  rig.owed = (rig.owed ?? 0) + dt;
  rig.turnTaken = (rig.turnTaken ?? 0) + 1;
  if (rig.turnTaken < posePeriod(world.camera, view.model.position) && rig.flashTime <= 0) return;
  dt = rig.owed;
  rig.owed = rig.turnTaken = 0;
  poseNanonaut(rig, view.model, {
    local: { forward, right, speed }, stance: s.stance, aiming: AIMING_STATES.has(s.state) || (s.state === 'advance' && speed < 2.6),
    hidden: s.state === 'cover' || s.state === 'to-cover' && speed < 1, reloading: s.state === 'reload', reloadTime: 2.2,
    dodge: s.state === 'dodge', dodgeDir: s.dodgeDir, stagger: enemy.stunRemaining > 0,
    aimYaw: rig.facing, aimPitch: s.aimPitch ?? 0,
  }, dt, reduceMotion);
}

const AIMING_STATES = new Set(['strafe', 'peek', 'push', 'backoff', 'search']);
const REST_ZOOM = Math.tan(THREE.MathUtils.degToRad(40));
export function posePeriod(camera, position) {
  if (!camera) return 1;
  const seen = camera.position.distanceTo(position) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / REST_ZOOM;
  return seen > 38 ? 4 : seen > 20 ? 2 : 1;
}

// The guide's turntable: it stands aiming, and "provoke" plays its reload.
export function createNanonautDisplay(model) {
  const rig = createNanonautRig(model);
  let provoke = 0;
  return {
    rig, humanoid: true,
    provoke() { provoke = 2.2; },
    update(dt) {
      provoke = Math.max(0, provoke - dt);
      poseNanonaut(rig, model, { local: { forward: 0, right: 0, speed: 0 }, stance: 'stand', aiming: provoke === 0, reloading: provoke > 0,
        reloadTime: 2.2, aimYaw: model.rotation.y, aimPitch: 0 }, dt, false);
    },
  };
}

// A death: the soldier falls the way the shot that killed it pushed it, and lies there. `floorAt(x, z)`
// is the ground's height. The captured falls carry the body up to two metres from where it stood and
// end lying a hand's breadth in the air, so as the fall ends the body is let down until its lowest
// joint rests on the ground under it. Returns where the body lies: { x, z, yaw, still } for its
// shadow and the pool it leaves (death-fx.mjs).
const JOINT_DEPTH = { hips: .13, head: .11, chest: .13, footL: .06, footR: .06, handL: .04, handR: .04, legL: .06, legR: .06 };
const lying = { x: 0, z: 0, yaw: 0, still: false };
export function dieNanonaut(rig, model, corpse, dt, floorAt = () => 0) {
  if (!corpse.humanDeath) {
    const facing = model.rotation.y;
    const along = corpse.dir.x * Math.sin(facing) + corpse.dir.z * Math.cos(facing);
    // Pushed forward: falls on its face; a shot from the front knocks it back, blown off its feet
    // when the push is square.
    corpse.humanDeath = along > .2 ? prefer(rig.actions, 'MDeathFront', 'DeathFront')
      : along < -.75 ? prefer(rig.actions, 'MDeathBlown', 'MDeathBack', 'DeathBack') : prefer(rig.actions, 'MDeathBack', 'DeathBack');
    rig.full = null;
    playFull(rig, corpse.humanDeath);
    rig.flash.visible = false;
  }
  blend(rig, { [corpse.humanDeath]: 1 }, dt, 18);
  rig.mixer.update(dt);
  const { hips, head } = rig.bones, action = rig.actions[corpse.humanDeath];
  model.position.y = corpse.position.y;
  if (!hips || !head || !action) return Object.assign(lying, { x: model.position.x, z: model.position.z, yaw: model.rotation.y, still: true });
  model.updateMatrixWorld(true);
  const at = hips.getWorldPosition(temp.v), { x, z } = at, y = at.y;
  head.getWorldPosition(temp.w);
  const yaw = Math.hypot(temp.w.x - x, temp.w.z - z) > .15 ? Math.atan2(temp.w.x - x, temp.w.z - z) : lying.yaw;
  const part = action.time / Math.max(.01, action.getClip().duration);
  // Knocked off a clot or ledge it stays at the height it stood at.
  const ground = floorAt(x, z), floor = corpse.position.y - ground < .8 ? ground : corpse.position.y;
  let lowest = Infinity;
  for (const [name, depth] of Object.entries(JOINT_DEPTH)) {
    if (rig.bones[name]) lowest = Math.min(lowest, rig.bones[name].getWorldPosition(temp.w).y - depth);
  }
  const drop = THREE.MathUtils.clamp(lowest - floor, -.3, .6) * THREE.MathUtils.smoothstep(part, .45, .8);
  model.position.y -= drop;
  // Down once its hips are near the ground and have stopped falling.
  corpse.hipsY ??= y;
  const falling = dt > 0 ? Math.abs(y - corpse.hipsY) / dt : 0;
  corpse.hipsY = y;
  return Object.assign(lying, { x, z, yaw, still: y - floor < .5 && falling < .3 });
}
