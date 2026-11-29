// The first-person arms wear the operator's suit. The posable gloves (carbine.mjs: woven backs,
// palms and finger segments, knuckle plates) are re-dressed in patches of the suit model's own
// baked textures, the glove's for the hand and the forearm's for the armour, and each plain
// sleeve is replaced by the suit's scanned upper arm and forearm (dist/assets/suits/<id>.glb),
// bent at the elbow and reaching to the wrist of whichever hand holds the gun or the sealer.
// Until the suit's model has loaded (or on a low-memory device that skips it) the procedural
// gloves and sleeves stay as they are.
import * as THREE from './vendor/three.module.js';
import { loadSuitModel, normalizeSuit, savedSuit, suitParts, SUIT_EVENT } from './suits.mjs';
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

// Dresses every first-person arm in a suit (by default the active operator's saved suit).
export async function wearSuit(id = savedSuit()) {
  const suit = normalizeSuit(id);
  const ticket = ++request;
  const parts = suitParts(suit) ?? await loadSuitModel(suit);
  if (ticket !== request) return;
  wornSuit = parts ? suit : null;
  wornParts = parts;
  for (const set of gloveSets) dressGloves(set);
  for (const arm of arms) arm.wear(parts);
}

export const wornFirstPersonSuit = () => wornSuit;

if (typeof addEventListener === 'function') {
  addEventListener(SUIT_EVENT, () => wearSuit());
  addEventListener('immune-protocol:profile', () => wearSuit());
}
