// The first-person arms wear the operator's suit: its own skinned arms, hands and fingers, posed
// by the suit's rig around the gun (registerSuitHands, at the end of this file), cut from the
// rigged suit (dist/assets/suits/rigged/<id>.glb). The posable procedural gloves (carbine.mjs)
// and sleeves stand in only until the rigged suit has loaded, or on a low-memory device that skips it;
// they are dressed in patches of the suit's textures (dressGloves) and the cut arm segments
// (createSuitArm) where those are available.
import * as THREE from './vendor/three.module.js';
import { allAtOnce, bitByBit, rest } from './background-work.mjs';
import { loadRiggedSuit, normalizeSuit, riggedSuit, savedSuit, SUIT_EVENT } from './suits.mjs';
import { skinOf } from './death-debris.mjs';

const arms = new Set();
const gloveSets = new Set();
let wornSuit = null, wornParts = null, request = 0;
const DOWN = new THREE.Vector3(0, -1, 0);
// Forearms are fitted to this width at the glove (view-space metres), whatever the suit's bulk.
const WRIST_WIDTH = .1;

const firstMesh = object => {
  let mesh = null;
  object?.traverse(part => { mesh ??= part.isMesh ? part : null; });
  return mesh;
};

// A texture window onto one patch of a suit atlas: the capsule and pad UVs (0-1) show that patch
// at about the suit's own texel density. `pick` chooses which sampled patch (deterministic).
function patchTexture(source, skin, worldSpan, pick) {
  if (!source) return null;
  const s = pick % (skin.centres.length / 2);
  const span = worldSpan / skin.scale * skin.density;
  const texture = source.clone();
  // The suit's own KHR_texture_transform (gltfpack's UV quantisation) maps raw UVs onto the atlas.
  const rx = source.repeat.x, ry = source.repeat.y;
  texture.repeat.set(span * rx, span * ry);
  texture.offset.set((skin.centres[s * 2] - span / 2) * rx + source.offset.x, (skin.centres[s * 2 + 1] - span / 2) * ry + source.offset.y);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

// Picks a patch whose texture is not at the edge of the atlas (UV islands sit inside it).
function innerPatch(skin, from) {
  const count = skin.centres.length / 2;
  for (let i = 0; i < count; i++) {
    const s = (from + i * 7) % count, u = skin.centres[s * 2], v = skin.centres[s * 2 + 1];
    if (u > .03 && u < .97 && v > .03 && v < .97) return s;
  }
  return from;
}

function dressMaterial(target, mesh, span, pick, { tint = 1, roughness } = {}) {
  const skin = skinOf(mesh);
  const source = mesh?.material;
  if (!skin || !source) return;
  const at = innerPatch(skin, pick);
  const saved = target.userData.suitOriginal ??= {
    map: target.map, bumpMap: target.bumpMap, normalMap: target.normalMap, roughnessMap: target.roughnessMap,
    metalnessMap: target.metalnessMap, color: target.color.clone(), roughness: target.roughness, metalness: target.metalness,
  };
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
    const previous = target[key];
    if (previous && previous !== saved[key] && previous.userData?.suitPatch) previous.dispose();
    const next = patchTexture(source[key], skin, span, at);
    if (next) next.userData.suitPatch = true;
    target[key] = next ?? (key === 'map' ? saved.map : null);
  }
  target.bumpMap = null;
  if (source.normalScale && target.normalScale) target.normalScale.copy(source.normalScale);
  target.color.copy(source.color).multiplyScalar(tint);
  target.roughness = roughness ?? source.roughness;
  target.metalness = source.metalness;
  target.needsUpdate = true;
}

function undressMaterial(target) {
  const saved = target.userData.suitOriginal;
  if (!saved) return;
  for (const key of ['map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap']) {
    if (target[key]?.userData?.suitPatch) target[key].dispose();
    target[key] = saved[key];
  }
  target.color.copy(saved.color);
  target.roughness = saved.roughness;
  target.metalness = saved.metalness;
  target.needsUpdate = true;
}

function dressGloves(set) {
  const glove = firstMesh(wornParts?.get('glove_R')), forearm = firstMesh(wornParts?.get('forearm_R'));
  if (!glove || !forearm) {
    for (const material of Object.values(set)) undressMaterial(material);
    return;
  }
  // Back of the hand: a palm-sized patch of the glove; palms and finger segments: a smaller,
  // slightly darker patch of the same glove; armour plates: the forearm's plating.
  dressMaterial(set.fabric, glove, .08, 11);
  dressMaterial(set.leather, glove, .05, 53, { tint: .86 });
  dressMaterial(set.armor, forearm, .07, 29);
}

// The procedural hands' materials (carbine.mjs) join the suit.
export function registerGloves(set) {
  gloveSets.add(set);
  if (wornParts) dressGloves(set);
}

// A suit arm for one side ('L' on the left of the view, 'R' on the right). place() puts the
// shoulder end at `shoulder` and the hand end at `wrist` (in the parent's space); `bend` is the
// direction the elbow drops toward. Returns false while no suit arm is available, so the caller
// keeps its procedural sleeve.
export function createSuitArm(parent, side, { bend = new THREE.Vector3(side === 'L' ? -1 : 1, -1.2, .2), onChange } = {}) {
  const root = new THREE.Group();
  root.name = 'suit arm ' + side;
  root.visible = false;
  parent.add(root);
  const arm = {
    root, side, bend: bend.clone().normalize(), onChange, upper: null, lower: null, lengths: [0, 0],
    shoulder: new THREE.Vector3(), wrist: new THREE.Vector3(), placed: false,
    thickness: 1,
    get ready() { return !!this.lower; },
  };
  const elbow = new THREE.Vector3(), axis = new THREE.Vector3(), side3 = new THREE.Vector3(), roll = new THREE.Quaternion();
  const orient = (part, from, to) => {
    axis.subVectors(to, from);
    const reach = axis.length();
    axis.normalize();
    part.position.copy(from);
    part.quaternion.setFromUnitVectors(DOWN, axis);
    // Roll each segment so the outer face of the plating turns toward the elbow's bend side.
    side3.copy(arm.bend).addScaledVector(axis, -arm.bend.dot(axis));
    if (side3.lengthSq() > 1e-6) {
      const local = side3.normalize().applyQuaternion(roll.copy(part.quaternion).invert());
      const angle = Math.atan2(local.z, local.x) - (arm.side === 'L' ? Math.PI : 0);
      part.quaternion.multiply(roll.setFromAxisAngle(DOWN, -angle));
    }
    // Arm segments are authored at unit length (the teammate rig scales them to its bones);
    // thickness is as scanned, trimmed a little to meet the first-person gloves at the wrist.
    part.scale.set(arm.thickness, reach, arm.thickness);
  };
  arm.place = (shoulder, wrist) => {
    arm.shoulder.copy(shoulder);
    arm.wrist.copy(wrist);
    arm.placed = true;
    if (!arm.lower) return false;
    const [a, b] = arm.lengths;
    // The arm keeps its scanned length: a shoulder further off than the arm reaches (off screen)
    // is drawn in along the same line, so the forearm is never stretched.
    let distance = shoulder.distanceTo(wrist);
    const longest = (a + b) * .97;
    if (distance > longest) {
      shoulder = side3.subVectors(shoulder, wrist).setLength(longest).add(wrist).clone();
      distance = longest;
    }
    // Two-bone reach: the elbow sits where both segments meet, dropped toward the bend side.
    const along = THREE.MathUtils.clamp((distance * distance + a * a - b * b) / (2 * Math.max(distance, 1e-4)), 0, Math.min(a, distance));
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    axis.subVectors(wrist, shoulder).normalize();
    side3.copy(arm.bend).addScaledVector(axis, -arm.bend.dot(axis)).normalize();
    elbow.copy(shoulder).addScaledVector(axis, along).addScaledVector(side3, out);
    if (arm.upper) orient(arm.upper, shoulder, elbow);
    orient(arm.lower, arm.upper ? elbow : shoulder, wrist);
    root.visible = true;
    return true;
  };
  arm.wear = parts => {
    for (const part of [arm.upper, arm.lower]) if (part) root.remove(part);
    arm.upper = arm.lower = null;
    root.visible = false;
    const rig = parts?.rig;
    const upper = parts?.get('bicep_' + side), lower = parts?.get('forearm_' + side);
    if (upper && lower && rig) {
      arm.upper = upper.clone();
      arm.lower = lower.clone();
      arm.lengths = [rig['bicep_' + side].y - rig['forearm_' + side].y, rig['forearm_' + side].y - rig['glove_' + side].y];
      for (const part of [arm.upper, arm.lower]) {
        part.traverse(mesh => { if (mesh.isMesh) { mesh.castShadow = false; mesh.receiveShadow = true; mesh.frustumCulled = false; } });
        root.add(part);
      }
      const size = new THREE.Box3().setFromObject(lower).getSize(new THREE.Vector3());
      arm.thickness = THREE.MathUtils.clamp(WRIST_WIDTH / Math.max(.01, Math.min(size.x, size.z)), .4, 1);
    }
    if (arm.placed) arm.place(arm.shoulder, arm.wrist);
    arm.onChange?.(arm.ready);
  };
  arms.add(arm);
  if (wornParts) arm.wear(wornParts);
  return arm;
}

// The arm segments cut from a rigged suit (the refined, motion-captured model with the AAA texture
// pass, tools/suits/refine_textures.py): each triangle goes to the upper arm, forearm or hand by
// its vertices' strongest bone, and is laid out the way the jointed parts are (from the joint down
// -Y, the arm segments at unit length), so the first-person arms wear exactly the suit the third-
// person body does. Returns a part map with a `rig` of joint heights, as suitParts does.
const ARM_BONES = { bicep: 'Arm', forearm: 'ForeArm', glove: 'Hand' };
const cutCache = new WeakMap();
export const armPartsFromRigged = template => allAtOnce(armPartSteps(template));
function* armPartSteps(template) {
  if (!template) return null;
  if (cutCache.has(template)) return cutCache.get(template);
  let skinned = null;
  template.traverse(o => { if (o.isSkinnedMesh && !skinned) skinned = o; });
  if (!skinned) return null;
  template.updateMatrixWorld(true);
  const { skeleton, geometry } = skinned;
  const bone = name => skeleton.bones.findIndex(b => b.name === name || b.name.endsWith(name) && b.name.length - name.length <= 9);
  const bindPosition = index => new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[index].clone().invert());
  const position = geometry.attributes.position, normal = geometry.attributes.normal, uv = geometry.attributes.uv;
  const joints = geometry.attributes.skinIndex, weights = geometry.attributes.skinWeight;
  const index = geometry.index;
  if (!position || !uv || !joints || !weights || !index) return null;
  const bind = skinned.bindMatrix;
  const normalBind = new THREE.Matrix3().getNormalMatrix(bind);
  // Each vertex's strongest bone.
  const strongest = new Int32Array(position.count);
  for (let v = 0; v < position.count; v++) {
    let best = -1, weight = -1;
    for (let k = 0; k < 4; k++) {
      const w = weights.getComponent(v, k);
      if (w > weight) { weight = w; best = joints.getComponent(v, k); }
    }
    strongest[v] = best;
  }
  yield;
  const parts = new Map(), rig = {};
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (const side of ['Left', 'Right']) {
    const tag = side === 'Left' ? '_L' : '_R';
    const arm = bone(side + 'Arm'), fore = bone(side + 'ForeArm'), hand = bone(side + 'Hand');
    if (arm < 0 || fore < 0 || hand < 0) return null;
    // Bind space is gltfpack's quantised units; the skeleton's real bone length gives metres.
    const metres = skeleton.bones[arm].getWorldPosition(new THREE.Vector3()).distanceTo(skeleton.bones[fore].getWorldPosition(new THREE.Vector3()))
      / Math.max(1e-9, bindPosition(arm).distanceTo(bindPosition(fore)));
    const shoulder = bindPosition(arm).multiplyScalar(metres), elbow = bindPosition(fore).multiplyScalar(metres), wrist = bindPosition(hand).multiplyScalar(metres);
    const fingers = new Set(skeleton.bones.map((b, i) => b.name.includes(side + 'Hand') ? i : -1).filter(i => i >= 0));
    const segments = {
      bicep: { bones: new Set([arm]), top: shoulder, bottom: elbow, unit: true },
      forearm: { bones: new Set([fore]), top: elbow, bottom: wrist, unit: true },
      glove: { bones: fingers, top: wrist, bottom: wrist.clone().add(wrist.clone().sub(elbow).setLength(.18)), unit: false },
    };
    for (const [name, segment] of Object.entries(segments)) {
      yield;
      const axis = segment.bottom.clone().sub(segment.top);
      const length = axis.length();
      const down = axis.normalize();
      // The segment's frame: -Y along the bone, X across it (outward), Z forward.
      const y = down.clone().negate();
      const x = new THREE.Vector3(0, 0, 1).cross(y).normalize();
      const z = x.clone().cross(y);
      const scaleY = segment.unit ? 1 / Math.max(length, 1e-4) : 1;
      const out = { position: [], normal: [], uv: [], index: [] };
      const remap = new Map();
      for (let t = 0; t < index.count; t += 3) {
        const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
        if (corners.filter(c => segment.bones.has(strongest[c])).length < 2) continue;
        for (const c of corners) {
          let at = remap.get(c);
          if (at === undefined) {
            at = remap.size;
            remap.set(c, at);
            p.fromBufferAttribute(position, c).applyMatrix4(bind).multiplyScalar(metres).sub(segment.top);
            out.position.push(p.dot(x), p.dot(y) * scaleY, p.dot(z));
            n.fromBufferAttribute(normal, c).applyMatrix3(normalBind).normalize();
            const local = new THREE.Vector3(n.dot(x), n.dot(y) / scaleY, n.dot(z)).normalize();
            out.normal.push(local.x, local.y, local.z);
            out.uv.push(uv.getX(c), uv.getY(c));
          }
          out.index.push(at);
        }
      }
      if (!out.index.length) return null;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(out.position, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(out.normal, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(out.uv, 2));
      g.setIndex(out.index);
      const group = new THREE.Group();
      group.name = name + tag + ' (cut from the rigged suit)';
      group.add(new THREE.Mesh(g, firstPersonMaterial(skinned.material)));
      parts.set(name + tag, group);
    }
    // Joint heights whose differences are the segment lengths, as the jointed rig's pivots give.
    const upper = shoulder.distanceTo(elbow), lower = elbow.distanceTo(wrist);
    rig['bicep' + tag] = new THREE.Vector3(0, upper + lower, 0);
    rig['forearm' + tag] = new THREE.Vector3(0, lower, 0);
    rig['glove' + tag] = new THREE.Vector3(0, 0, 0);
  }
  parts.rig = rig;
  parts.cut = true;
  cutCache.set(template, parts);
  return parts;
}

// Dresses every first-person arm in a suit (by default the active operator's saved suit). The arms
// are cut from the rigged suit (on the High tier, its 4K copy); the jointed suit stands in where
// the rigged one is unavailable (low-memory devices skip it). Resolves once the hands are on, which
// the loading screen waits for: a mission must not open on the stand-in gloves and swap them in view.
let dressing = Promise.resolve();
export function wearSuit(id = savedSuit()) {
  dressing = dressArms(id);
  return dressing;
}
// Resolves once the arms wear what was last asked for (the operator can change while it loads).
export async function armsReady() {
  for (let seen = null; seen !== dressing;) await (seen = dressing);
}

async function dressArms(id) {
  const suit = normalizeSuit(id);
  const ticket = ++request;
  let parts = null;
  let rigged = riggedSuit(suit) ?? await loadRiggedSuit(suit);
  if (ticket !== request) return;
  try { parts = await bitByBit(armPartSteps(rigged)); } catch (error) { console.warn('Could not cut the first-person arms from the rigged suit', error); }
  // The 4K copy, if it is in (game-loading.mjs dresses again once it has fetched one).
  const sharp = parts?.cut ? riggedSuit(suit, true) : rigged;
  if (sharp !== rigged) {
    await rest();
    const cut = await bitByBit(armPartSteps(sharp));
    if (cut) { parts = cut; rigged = sharp; }
  }
  await rest();
  if (ticket !== request) return;
  wornSuit = parts ? suit : null;
  wornParts = parts;
  wornTemplate = rigged ?? null;
  for (const set of gloveSets) dressGloves(set);
  for (const arm of arms) arm.wear(parts);
  if (!wornTemplate) for (const set of handSets) set.useModelHands(false);
  else for (const set of handSets) {
    await rest();
    if (ticket !== request) return;
    await dressHands(set, wornTemplate);
  }
}

export const wornFirstPersonSuit = () => wornSuit;
// The worn suit's arm parts (bicep, forearm and glove per side), for the throwing arm (throw-arm.mjs).
export const wornArmParts = () => wornParts;

if (typeof addEventListener === 'function') {
  addEventListener(SUIT_EVENT, () => wearSuit());
  addEventListener('immune-protocol:profile', () => wearSuit());
}

// ---------------------------------------------------------------------------------------------
// The suit's own hands. The weapon's first-person view (carbine.mjs) registers its two hand
// anchors (gripHand on the pistol grip, supportHand on the handguard, both in the gun model's
// space). The worn suit is posed once by its own rig (nanonaut-view.mjs) aiming the very same gun
// model, the way a teammate holds it: every bone is recorded in the gun's space, so the suit's
// real arms, hands and motion-captured finger grips can be drawn in first person, skinned, fixed
// to the gun as the rig holds it. Each frame the hand follows its anchor (the reload moves the
// support hand to the magazine and back), the elbow bends by two-bone IK from the body's shoulder,
// and the fingers keep their grip. The procedural gloves and sleeves stand in only until the suit
// has loaded, or where it has no rig.
//
// The tissue sealer (repair-tool.mjs) and the throwing arm (throw-arm.mjs) wear the same hands. A set:
//   model                    the tool's group, drawn in the weapon camera's space
//   gripHand, supportHand    the anchors the right and left hand follow; without one, no such arm
//   gripRest, supportRest    where those anchors sit when the hands lie as the rig poses them
//   shoulders                where the arms hang from, if not from the rifle stance's SHOULDERS
//   useModelHands(on)        told when the suit's hands take over from the procedural ones
// and once dressed `frames` tells how each hand lies at that rest: its wrist, the way its fingers
// point from it, how far off its knuckles are, and the way its palm faces (turnHand turns one to
// face as asked, palmTo closes it on something).
const handSets = new Set();
let wornTemplate = null;
const posesByTemplate = new WeakMap(), armCuts = new WeakMap();

export function registerSuitHands(set) {
  handSets.add(set);
  if (wornTemplate) dressHands(set, wornTemplate);
}

// The turn that points a hand's fingers along `finger` and faces its palm toward `palm`.
const basis = (finger, palm, out) => {
  const x = new THREE.Vector3().crossVectors(finger, palm).normalize();
  return out.makeBasis(x, new THREE.Vector3().crossVectors(palm, x).normalize(), new THREE.Vector3().copy(palm).normalize());
};
export function turnHand(frame, finger, palm, out = new THREE.Quaternion()) {
  const from = basis(frame.finger, frame.palm, new THREE.Matrix4()), to = basis(finger, palm, new THREE.Matrix4());
  return out.setFromRotationMatrix(to.multiply(from.transpose()));
}

const palmOff = new THREE.Vector3();
// Where a set's hand anchor belongs so that, turned by `turn`, the hand closes on `at`: in its palm,
// or `along` further toward the fingertips. In the tool's space, like the anchors.
export function palmTo({ frames, supportRest, gripRest }, side, at, turn, along = 0, out = new THREE.Vector3()) {
  const { wrist, finger, palm, size } = frames[side];
  palmOff.copy(finger).multiplyScalar(size * (.8 + along)).addScaledVector(palm, size * .32).applyQuaternion(turn);
  return out.copy(at).sub(palmOff).sub(wrist).add(side === 'Left' ? supportRest : gripRest);
}

async function gripPose(template, support) {
  if (posesByTemplate.has(template)) return posesByTemplate.get(template);
  const pose = (async () => {
    const { cloneSkinned, createNanonautRig, poseNanonaut } = await import('./nanonaut-view.mjs');
    const model = Object.assign(cloneSkinned(template), { userData: template.userData });
    const gun = new THREE.Group();
    const rig = createNanonautRig(model, { gun, muzzle: new THREE.Vector3(), support: () => support });
    const state = { local: { forward: 0, right: 0, speed: 0 }, stance: 'stand', aiming: true, aimYaw: 0, aimPitch: 0 };
    for (let i = 0; i < 40; i++) poseNanonaut(rig, model, state, 1 / 30, true);
    model.updateMatrixWorld(true);
    let skinned = null;
    model.traverse(o => { if (o.isSkinnedMesh && !skinned) skinned = o; });
    if (!skinned) return null;
    const toGun = gun.matrixWorld.clone().invert();
    const bones = skinned.skeleton.bones;
    return {
      skinned: template.getObjectByName(skinned.name) ?? null,
      names: bones.map(b => b.name),
      matrices: bones.map(b => toGun.clone().multiply(b.matrixWorld)),
    };
  })().catch(error => { console.warn('Could not pose the suit hands', error); return null; });
  posesByTemplate.set(template, pose);
  return pose;
}

// The suits' automatic rigging tied a few fingertips to the wrong finger (part of each little finger
// follows the thumb), which pulls spikes out of a closed hand. Finds those vertices, by which
// finger's bones they lie along in the bind pose, and the bone each belongs to.
function strayFingers(vertices, geometry, bones, boneInverses, bindMatrix, side, strongest) {
  const strays = new Map(), little = [], segments = [], fingerOf = new Map(), p = new THREE.Vector3(), q = new THREE.Vector3();
  const index = name => bones.findIndex(b => b.name.replace(/^mixamorig:/, '') === name);
  const joint = i => new THREE.Vector3().setFromMatrixPosition(boneInverses[i].clone().invert());
  for (const finger of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    const chain = [1, 2, 3, 4].map(n => index(side + 'Hand' + finger + n)).filter(i => i >= 0);
    chain.forEach((bone, n) => {
      fingerOf.set(bone, finger);
      const from = joint(bone), to = n + 1 < chain.length ? joint(chain[n + 1]) : from.clone().multiplyScalar(2).sub(joint(chain[Math.max(0, n - 1)]));
      segments.push({ finger, bone, from, along: to.sub(from) });
    });
  }
  const palm = index(side + 'Hand'), knuckle = index(side + 'HandMiddle1'), pinky = index(side + 'HandPinky1');
  if (palm < 0 || knuckle < 0 || pinky < 0) return { strays, pinky: null };
  const size = joint(palm).distanceTo(joint(knuckle));
  for (const v of vertices) {
    const finger = fingerOf.get(strongest[v]);
    if (!finger) continue;
    p.fromBufferAttribute(geometry.attributes.position, v).applyMatrix4(bindMatrix);
    let near = Infinity, own = Infinity, bone = -1;
    for (const { finger: other, bone: b, from, along } of segments) {
      const t = THREE.MathUtils.clamp(q.subVectors(p, from).dot(along) / Math.max(along.lengthSq(), 1e-12), 0, 1);
      const distance = q.copy(from).addScaledVector(along, t).distanceTo(p);
      if (other === finger) own = Math.min(own, distance);
      if (distance < near) { near = distance; bone = b; }
    }
    const stray = own > size * .4 && own > near * 1.8;
    if (stray) strays.set(v, bone);
    if ((stray ? fingerOf.get(bone) : finger) === 'Pinky') little.push({ v, at: p.clone(), far: p.distanceTo(joint(pinky)) });
  }
  // The little finger itself may lie nowhere near its own joints (modelled curled aside, rigged
  // straight): the grip then swings it out of the hand. dressHands lays it beside the ring finger
  // instead, as two segments: the half nearer the knuckle on its first bone, the rest on its second.
  little.sort((a, b) => b.far - a.far);
  const outer = little.slice(0, Math.ceil(little.length / 3)), second = index(side + 'HandPinky2');
  if (outer.length < 3 || second < 0) return { strays, pinky: null };
  const root = joint(pinky), tip = outer.reduce((sum, { at }) => sum.add(at), new THREE.Vector3()).divideScalar(outer.length);
  const along = tip.sub(root), length = along.length();
  if (along.normalize().dot(joint(second).sub(root).normalize()) > .8) return { strays, pinky: null };
  for (const { v, at } of little) strays.set(v, q.subVectors(at, root).dot(along) < length * .5 ? pinky : second);
  return { strays, pinky: { root, along, middle: root.clone().addScaledVector(along, length * .5) } };
}

// The triangles of one arm (upper arm, forearm, hand and fingers), by each vertex's strongest bone.
// The vertices are shared with the suit; only the index and the bone weights are its own.
function armGeometry(source, side) {
  const { geometry, bindMatrix } = source, { bones, boneInverses } = source.skeleton;
  if (!armCuts.has(geometry)) armCuts.set(geometry, {});
  const cuts = armCuts.get(geometry);
  if (cuts[side]) return cuts[side];
  const chain = new Set(bones.map((b, i) => [b.name, i]).filter(([name]) => {
    const n = name.replace(/^mixamorig:/, '');
    return n === side + 'Arm' || n === side + 'ForeArm' || n.startsWith(side + 'Hand');
  }).map(([, i]) => i));
  const joints = geometry.attributes.skinIndex, weights = geometry.attributes.skinWeight, index = geometry.index;
  const strongest = new Int32Array(joints.count);
  for (let v = 0; v < joints.count; v++) {
    let best = -1, weight = -1;
    for (let k = 0; k < 4; k++) { const w = weights.getComponent(v, k); if (w > weight) { weight = w; best = joints.getComponent(v, k); } }
    strongest[v] = best;
  }
  const kept = [];
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    if (chain.has(strongest[a]) + chain.has(strongest[b]) + chain.has(strongest[c]) >= 2) kept.push(a, b, c);
  }
  // A vertex may lean a little on a bone of the body (the thigh a hand hung beside): here only the
  // arm moves, and that pull would draw a spike out of the hand. The arm's own bones take it all.
  const own = new Uint8Array(joints.count * 4), ownJoints = joints.clone();
  const { strays, pinky } = strayFingers(new Set(kept), geometry, bones, boneInverses, bindMatrix, side, strongest);
  for (const v of new Set(kept)) {
    if (strays.has(v)) {
      ownJoints.setXYZW(v, strays.get(v), 0, 0, 0);
      own[v * 4] = 255;
      continue;
    }
    let sum = 0;
    for (let k = 0; k < 4; k++) if (chain.has(joints.getComponent(v, k))) sum += weights.getComponent(v, k);
    for (let k = 0; k < 4; k++) if (chain.has(joints.getComponent(v, k))) own[v * 4 + k] = Math.round(255 * weights.getComponent(v, k) / (sum || 1));
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) out.setAttribute(name, attribute);
  out.setAttribute('skinIndex', ownJoints);
  out.setAttribute('skinWeight', new THREE.BufferAttribute(own, 4, true));
  out.boundingBox = geometry.boundingBox;
  out.boundingSphere = geometry.boundingSphere;
  out.setIndex(kept);
  out.userData.pinky = pinky;
  return (cuts[side] = out);
}

// The suits' textures are graded for a figure metres away in the arena's light. Centimetres from the
// eye, under the weapon's own lights, their near-black gloves lose every finger and their white
// sleeves burn out: the first-person copy lifts the one and holds the other back.
const viewMaterials = new WeakMap();
export function firstPersonMaterial(source) {
  if (viewMaterials.has(source)) return viewMaterials.get(source);
  const material = source.clone();
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float armTone = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
        diffuseColor.rgb += vec3(.074, .080, .083) * (1. - smoothstep(.02, .30, armTone));
        diffuseColor.rgb *= mix(1., .56 / max(armTone, .001), smoothstep(.40, .75, armTone));`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = max(roughnessFactor, .52);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor *= .35;`);
  };
  material.customProgramCacheKey = () => 'first-person-arm';
  viewMaterials.set(source, material);
  return material;
}

const [v1, v2, v3, v4, v5, v6, v7, v8, v9] = Array.from({ length: 9 }, () => new THREE.Vector3());
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4(), m3 = new THREE.Matrix4();
const still = new THREE.Vector3();

// The body's shoulders in the weapon camera's space (x right, y up, -z ahead) and the way each
// elbow drops: where the rig has them with the rifle at the hip, both well below the frame.
const SHOULDERS = {
  Left: { at: new THREE.Vector3(.046, -.546, -.367), bend: new THREE.Vector3(-.045, -.26, -.965) },
  Right: { at: new THREE.Vector3(.554, -.569, -.179), bend: new THREE.Vector3(.294, -.581, -.759) },
};

// Turns a gun-space bone matrix by rotation `q` about the point `about`, then moves it by `shift`.
function turned(matrix, q, about, shift, out) {
  m1.makeTranslation(-about.x, -about.y, -about.z);
  m2.makeRotationFromQuaternion(q);
  out.copy(m1).premultiply(m2);
  m1.makeTranslation(about.x + shift.x, about.y + shift.y, about.z + shift.z);
  return out.premultiply(m1).multiply(matrix);
}

// Lays a little finger that its own joints do not fit (strayFingers) beside the ring finger of the
// pose: each half turned to the direction of the ring finger's bone next to it.
function layPinky(pose, boneInverses, at, side, { root, along, middle }) {
  const bone = name => at(side + 'Hand' + name), palm = bone('');
  const ring = [1, 2, 3].map(n => bone('Ring' + n)).map(i => i < 0 ? null : new THREE.Vector3().setFromMatrixPosition(pose.matrices[i]));
  if (ring.includes(null)) return;
  // Bind space to the gun's, carried by the palm.
  const carried = pose.matrices[palm].clone().multiply(boneInverses[palm]);
  const lies = along.clone().transformDirection(carried), hinge = root.clone().applyMatrix4(carried);
  const place = (name, target, pivot, to) => {
    const i = bone(name);
    turned(carried, new THREE.Quaternion().setFromUnitVectors(lies, target.normalize()), pivot, to.sub(pivot), pose.matrices[i]);
    pose.matrices[i].multiply(boneInverses[i].clone().invert());
    return i;
  };
  const first = ring[1].clone().sub(ring[0]), then = ring[2].clone().sub(ring[1]);
  const one = place('Pinky1', first, hinge, hinge.clone());
  // The second half hangs on the end of the first.
  const joint = middle.clone().applyMatrix4(boneInverses[one]).applyMatrix4(pose.matrices[one]);
  place('Pinky2', then, middle.clone().applyMatrix4(carried), joint);
}

async function dressHands(set, template) {
  const ticket = set.ticket = (set.ticket ?? 0) + 1;
  const pose = await gripPose(template, set.supportRest);
  if (ticket !== set.ticket) return;
  set.root?.removeFromParent();
  set.root = null;
  let source = null;
  template.traverse(o => { if (o.isSkinnedMesh && !source) source = o; });
  if (!pose || !source || !source.geometry.attributes.skinIndex) { set.useModelHands(false); return; }
  const bones = pose.names.map(name => {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.matrixAutoUpdate = false;
    bone.matrixWorldAutoUpdate = false;
    return bone;
  });
  const skeleton = new THREE.Skeleton(bones, source.skeleton.boneInverses);
  const root = new THREE.Group();
  root.name = 'suit hands (skinned)';
  const anchors = { Left: set.supportHand, Right: set.gripHand };
  const sides = ['Left', 'Right'].filter(side => anchors[side]);
  const meshes = {};
  for (const side of sides) {
    const mesh = new THREE.SkinnedMesh(armGeometry(source, side), firstPersonMaterial(source.material));
    mesh.bind(skeleton, source.bindMatrix);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    root.add(mesh);
    meshes[side] = mesh;
  }
  const at = name => pose.names.findIndex(n => n.replace(/^mixamorig:/, '') === name);
  const chains = {};
  for (const side of sides) {
    const hand = pose.names.map((n, i) => n.replace(/^mixamorig:/, '').startsWith(side + 'Hand') ? i : -1).filter(i => i >= 0);
    chains[side] = { arm: at(side + 'Arm'), fore: at(side + 'ForeArm'), wrist: at(side + 'Hand'), hand,
      anchor: anchors[side], rest: side === 'Left' ? set.supportRest : set.gripRest };
  }
  if (Object.values(chains).some(c => c.arm < 0 || c.fore < 0 || c.wrist < 0)) { set.useModelHands(false); return; }
  const position = (matrix, out) => out.setFromMatrixPosition(matrix);
  // The captured trigger finger reaches straight across: on a body narrower than the rifle's its tip
  // comes out of the far side. Laid along the near side and bent back at the middle joint, it stays
  // on the trigger.
  if (sides.includes('Right') && !pose.triggerBent) {
    pose.triggerBent = true;
    for (const [joint, bones, angle] of [['RightHandIndex1', /RightHandIndex[1-9]/, -.6], ['RightHandIndex2', /RightHandIndex[2-9]/, 1.7]]) {
      const from = at(joint);
      if (from < 0) continue;
      position(pose.matrices[from], v1);
      q1.setFromAxisAngle(v2.set(0, 1, 0), angle);
      pose.names.forEach((name, i) => { if (bones.test(name)) turned(m3.copy(pose.matrices[i]), q1, v1, still, pose.matrices[i]); });
    }
  }
  for (const side of sides) if (meshes[side].geometry.userData.pinky && !pose['pinky' + side]) {
    pose['pinky' + side] = true;
    layPinky(pose, source.skeleton.boneInverses, at, side, meshes[side].geometry.userData.pinky);
  }
  const local = pose.matrices.map(m => m.clone());
  set.frames = {};
  for (const side of sides) {
    const c = chains[side], shoulder = position(pose.matrices[c.arm], v1), elbow = position(pose.matrices[c.fore], v2), wrist = position(pose.matrices[c.wrist], v3);
    const knuckle = finger => position(pose.matrices[at(side + 'Hand' + finger + '1')], new THREE.Vector3());
    const finger = knuckle('Middle').sub(wrist), across = knuckle('Index').sub(knuckle('Pinky'));
    const size = finger.length();
    finger.divideScalar(size);
    set.frames[side] = { wrist: wrist.clone(), finger, size, palm: across.cross(finger).multiplyScalar(side === 'Left' ? -1 : 1).normalize() };
    c.upper = shoulder.distanceTo(elbow);
    c.lower = elbow.distanceTo(wrist);
    c.upperDir = elbow.clone().sub(shoulder).normalize();
    c.lowerDir = wrist.clone().sub(elbow).normalize();
  }
  // How far a bone has turned the skin from the suit's bind pose.
  const bindTurn = source.skeleton.boneInverses.map(m => { const q = new THREE.Quaternion(); m.decompose(v1, q, v2); return q; });
  const skinTurn = (i, out) => { local[i].decompose(v6, out, v7); return out.multiply(bindTurn[i]); };
  // Rolls bone `i` about `axis` through `about` by as much as bone `lead` is rolled against it.
  function follow(lead, i, about, axis) {
    const roll = skinTurn(lead, q1).multiply(skinTurn(i, q2).invert());
    const along = roll.x * axis.x + roll.y * axis.y + roll.z * axis.z;
    const size = Math.hypot(along, roll.w);
    if (size < 1e-4) return;
    roll.set(axis.x * along / size, axis.y * along / size, axis.z * along / size, roll.w / size);
    m3.copy(local[i]);
    turned(m3, roll, about, still, local[i]);
  }
  const toGun = new THREE.Matrix4();
  function solve(gun) {
    toGun.copy(gun).invert();
    for (const side of sides) {
      const c = chains[side], body = set.shoulders?.[side] ?? SHOULDERS[side];
      meshes[side].visible = c.anchor.visible;
      if (!c.anchor.visible) continue;
      // The anchor's move from where the rig held the hand, and its turn.
      const shift = v1.subVectors(c.anchor.position, c.rest);
      const turn = q1.copy(c.anchor.quaternion);
      const wrist0 = position(pose.matrices[c.wrist], v2);
      for (const i of c.hand) turned(pose.matrices[i], turn, wrist0, shift, local[i]);
      // Two-bone reach to the hand from the shoulder, which stays with the body while the gun
      // swings. A hand further off than the arm reaches draws the shoulder in, below the frame.
      const w = v5.copy(wrist0).add(shift), s = v3.copy(body.at).applyMatrix4(toGun);
      const dir = v6.subVectors(w, s);
      const reach = THREE.MathUtils.clamp(dir.length(), Math.abs(c.upper - c.lower) + 1e-3, (c.upper + c.lower) * .985);
      dir.normalize();
      s.copy(w).addScaledVector(dir, -reach);
      const pole = v7.copy(body.bend).transformDirection(toGun);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const along = (c.upper * c.upper - c.lower * c.lower + reach * reach) / (2 * reach);
      const e = v8.copy(s).addScaledVector(dir, along).addScaledVector(pole, Math.sqrt(Math.max(0, c.upper * c.upper - along * along)));
      // Upper arm: moved to the shoulder and swung onto the new elbow; forearm: moved to the elbow
      // and swung onto the wrist. Each keeps the rig's own twist.
      const s0 = position(pose.matrices[c.arm], v4);
      turned(pose.matrices[c.arm], q1.setFromUnitVectors(c.upperDir, v9.subVectors(e, s).normalize()), s0, v9.subVectors(s, s0), local[c.arm]);
      const e0 = position(pose.matrices[c.fore], v4);
      turned(pose.matrices[c.fore], q1.setFromUnitVectors(c.lowerDir, v9.subVectors(w, e).normalize()), e0, v9.subVectors(e, e0), local[c.fore]);
      // The forearm rolls with the hand, and the upper arm with the forearm: without it the whole
      // roll of the hand falls on the wrist, and the skin there pinches to a point.
      follow(c.wrist, c.fore, e, v9.subVectors(w, e).normalize());
      follow(c.fore, c.arm, s, v9.subVectors(e, s).normalize());
    }
  }
  // Every frame, once the gun's world matrix is known: each bone's world matrix from its pose.
  const update = root.updateMatrixWorld.bind(root);
  root.updateMatrixWorld = force => {
    if (!set.model.visible) return;
    update(force);
    const gun = set.model.matrixWorld;
    solve(gun);
    for (let i = 0; i < bones.length; i++) bones[i].matrixWorld.multiplyMatrices(gun, local[i]);
  };
  set.model.add(root);
  set.root = root;
  set.useModelHands(true);
}
