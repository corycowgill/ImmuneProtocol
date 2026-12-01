// The first-person arms wear the operator's suit: its own skinned arms, hands and fingers, posed
// by the suit's rig around the gun (registerSuitHands, at the end of this file). Before those are
// in, and where the suit has no rig, the fallback follows. The posable gloves (carbine.mjs: woven backs,
// palms and finger segments, knuckle plates) are re-dressed in patches of the suit model's own
// baked textures, the glove's for the hand and the forearm's for the armour, and each plain
// sleeve is replaced by the suit's scanned upper arm and forearm (dist/assets/suits/<id>.glb),
// bent at the elbow and reaching to the wrist of whichever hand holds the gun or the sealer.
// Until the suit's model has loaded (or on a low-memory device that skips it) the procedural
// gloves and sleeves stay as they are.
import * as THREE from './vendor/three.module.js';
import { hdSuitsAllowed, loadHdSuit, loadRiggedSuit, loadSuitModel, normalizeSuit, riggedSuit, savedSuit, suitParts, SUIT_EVENT } from './suits.mjs';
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
export function armPartsFromRigged(template) {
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
      group.add(new THREE.Mesh(g, skinned.material));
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
// the rigged one is unavailable (low-memory devices skip it).
export async function wearSuit(id = savedSuit()) {
  const suit = normalizeSuit(id);
  const ticket = ++request;
  let parts = null;
  const rigged = riggedSuit(suit) ?? await loadRiggedSuit(suit);
  if (ticket !== request) return;
  try { parts = armPartsFromRigged(rigged); } catch (error) { console.warn('Could not cut the first-person arms from the rigged suit', error); }
  if (!parts) parts = suitParts(suit) ?? await loadSuitModel(suit);
  if (ticket !== request) return;
  if (parts?.cut && hdSuitsAllowed()) {
    // The 4K copy replaces it once it has streamed in.
    loadHdSuit(suit).then(hd => {
      if (!hd || ticket !== request) return;
      const sharp = armPartsFromRigged(hd);
      if (!sharp) return;
      wornParts = sharp;
      wornTemplate = hd;
      for (const set of handSets) dressHands(set, hd);
      for (const set of gloveSets) dressGloves(set);
      for (const arm of arms) arm.wear(sharp);
    });
  }
  wornSuit = parts ? suit : null;
  wornParts = parts;
  wornTemplate = rigged ?? null;
  for (const set of handSets) wornTemplate ? dressHands(set, wornTemplate) : set.useModelHands(false);
  for (const set of gloveSets) dressGloves(set);
  for (const arm of arms) arm.wear(parts);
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
// support hand to the magazine and back), the elbow bends by two-bone IK from the rig's shoulder,
// and the fingers keep their grip. The procedural gloves and sleeves stand in only until the suit
// has loaded, or where it has no rig.
const handSets = new Set();
let wornTemplate = null;
const posesByTemplate = new WeakMap();

export function registerSuitHands(set) {
  handSets.add(set);
  if (wornTemplate) dressHands(set, wornTemplate);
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

// The triangles of one arm (upper arm, forearm, hand and fingers), by each vertex's strongest bone.
function armGeometry(geometry, bones, side) {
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
  const out = geometry.clone();
  out.setIndex(kept);
  return out;
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();

// Turns a gun-space bone matrix by rotation `q` about the point `about`, then moves it by `shift`.
function turned(matrix, q, about, shift, out) {
  m1.makeTranslation(-about.x, -about.y, -about.z);
  m2.makeRotationFromQuaternion(q);
  out.copy(m1).premultiply(m2);
  m1.makeTranslation(about.x + shift.x, about.y + shift.y, about.z + shift.z);
  return out.premultiply(m1).multiply(matrix);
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
  const meshes = {};
  for (const side of ['Left', 'Right']) {
    const mesh = new THREE.SkinnedMesh(armGeometry(source.geometry, source.skeleton.bones, side), source.material);
    mesh.bind(skeleton, source.bindMatrix);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    root.add(mesh);
    meshes[side] = mesh;
  }
  const at = name => pose.names.findIndex(n => n.replace(/^mixamorig:/, '') === name);
  const chains = {};
  for (const [side, anchor] of [['Left', set.supportHand], ['Right', set.gripHand]]) {
    const hand = pose.names.map((n, i) => n.replace(/^mixamorig:/, '').startsWith(side + 'Hand') ? i : -1).filter(i => i >= 0);
    chains[side] = { arm: at(side + 'Arm'), fore: at(side + 'ForeArm'), wrist: at(side + 'Hand'), hand, anchor,
      rest: anchor.position.clone(), restQ: anchor.quaternion.clone() };
  }
  if (Object.values(chains).some(c => c.arm < 0 || c.fore < 0 || c.wrist < 0)) { set.useModelHands(false); return; }
  if (set.supportRest) chains.Left.rest.copy(set.supportRest);
  const local = pose.matrices.map(m => m.clone());
  const position = (matrix, out) => out.setFromMatrixPosition(matrix);
  function solve() {
    for (let i = 0; i < local.length; i++) local[i].copy(pose.matrices[i]);
    for (const side of ['Left', 'Right']) {
      const c = chains[side];
      // The anchor's move from where the rig held the hand, and its turn.
      const shift = v1.subVectors(c.anchor.position, c.rest);
      const turn = q1.copy(c.anchor.quaternion).multiply(q2.copy(c.restQ).invert());
      const wrist0 = position(pose.matrices[c.wrist], v2);
      for (const i of c.hand) turned(pose.matrices[i], turn, wrist0, shift, local[i]);
      // Two-bone reach from the rig's shoulder to the moved wrist, bending as the rig bent.
      const s = position(pose.matrices[c.arm], v3), e0 = position(pose.matrices[c.fore], v4);
      const w = v5.copy(wrist0).add(shift);
      const upper = s.distanceTo(e0), lower = e0.distanceTo(wrist0);
      const toW = new THREE.Vector3().subVectors(w, s);
      const reach = THREE.MathUtils.clamp(toW.length(), Math.abs(upper - lower) + 1e-4, upper + lower - 1e-4);
      const dir = toW.normalize();
      const pole = new THREE.Vector3().subVectors(e0, s);
      pole.addScaledVector(dir, -pole.dot(dir));
      if (pole.lengthSq() < 1e-10) pole.set(0, -1, 0);
      pole.normalize();
      const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
      const e = new THREE.Vector3().copy(s).addScaledVector(dir, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
      const wEnd = new THREE.Vector3().copy(s).addScaledVector(dir, reach);
      // Upper arm: swung about the shoulder onto the new elbow; forearm: moved to the elbow and
      // swung onto the wrist. Each keeps the rig's own twist.
      turned(pose.matrices[c.arm], new THREE.Quaternion().setFromUnitVectors(e0.clone().sub(s).normalize(), e.clone().sub(s).normalize()), s, new THREE.Vector3(), local[c.arm]);
      turned(pose.matrices[c.fore], new THREE.Quaternion().setFromUnitVectors(wrist0.clone().sub(e0).normalize(), wEnd.clone().sub(e).normalize()), e0, e.clone().sub(e0), local[c.fore]);
      meshes[side].visible = c.anchor.visible;
    }
  }
  // Every frame, once the gun's world matrix is known: each bone's world matrix from its pose.
  const update = root.updateMatrixWorld.bind(root);
  root.updateMatrixWorld = force => {
    update(force);
    const gun = set.model.matrixWorld;
    solve();
    for (let i = 0; i < bones.length; i++) bones[i].matrixWorld.multiplyMatrices(gun, local[i]);
  };
  set.model.add(root);
  set.root = root;
  set.useModelHands(true);
}
