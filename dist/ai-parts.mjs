// AI-generated attachment models (tools/weapons/ai_part_generate.py, fitted by ai_part.py) in place of
// the procedural ones that arsenal-models.mjs and carbine.mjs build. Each file holds one part option
// (assets/weapons/parts/<slot>-<id>.glb), in the carbine's part-group space, its faces in the weapon
// kit's material roles. It is fitted into every weapon's group for that option, stretched to the
// bounds of the procedural shape there (so it sits on that weapon's mount, around its sight line or
// bore), and drawn with that weapon's own kit, so finishes and accents recolour it as before. The
// procedural shape is hidden; its see-through glass, the lit reticle, the sight point and the muzzle point
// stay the game's own.
// Until a file loads, or where it does not, the procedural part stays.
import * as THREE from './vendor/three.module.js';
import { loadModel } from './asset-loading.mjs';
import { ensureWeathering } from './weapon-skins.mjs';
import { versionQuery } from './asset-versions.mjs';

// Part option -> the weapons it applies to (null: every weapon). The standard optic stays procedural:
// it is each weapon's own sight (iron sights on most), and the carbine's holographic hood came out of
// image-to-3D as a closed box (its window only on one face), worse through the sight than the original.
export const AI_PARTS = Object.freeze({
  'optic:reflex-sight': null,
  'optic:marksman-optic': null,
  'muzzle:standard': null,
  'muzzle:compensator': null,
  'muzzle:flash-hider': null,
});

let loads = null;
export function loadAiParts() {
  loads ??= Promise.all(Object.keys(AI_PARTS).map(key => {
    const file = key.replace(':', '-');
    const url = new URL('./assets/weapons/parts/' + file + '.glb' + versionQuery('weapon-parts'), import.meta.url).href;
    return loadModel(url).then(gltf => [key, gltf.scene]).catch(() => [key, null]);
  })).then(entries => new Map(entries.filter(([, scene]) => scene)));
  return loads;
}

const isReticle = object => object.renderOrder === 3;
const box = new THREE.Box3(), part = new THREE.Box3(), m = new THREE.Matrix4(), inverse = new THREE.Matrix4();

// The procedural shape's bounds in the group's own space (the reticle left out).
function shapeBounds(group) {
  group.updateWorldMatrix(true, true);
  inverse.copy(group.matrixWorld).invert();
  box.makeEmpty();
  group.traverse(object => {
    if (!object.isMesh || isReticle(object) || object.userData.aiPart) return;
    object.geometry.computeBoundingBox();
    part.copy(object.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inverse, object.matrixWorld));
    box.union(part);
  });
  return box.isEmpty() ? null : box.clone();
}

// Puts the AI part into one option group, drawn with `materials` (role name -> the weapon's material).
export function dressPart(group, scene, materials) {
  if (group.userData.aiPartNode) return;
  const target = shapeBounds(group);
  if (!target) return;
  const node = scene.clone();
  node.updateMatrixWorld(true);
  const own = new THREE.Box3().setFromObject(node);
  const size = own.getSize(new THREE.Vector3()), want = target.getSize(new THREE.Vector3());
  const holder = new THREE.Group();
  holder.name = group.name + ' (AI model)';
  holder.scale.set(want.x / Math.max(size.x, 1e-6), want.y / Math.max(size.y, 1e-6), want.z / Math.max(size.z, 1e-6));
  holder.position.copy(target.min).sub(own.min.clone().multiply(holder.scale));
  holder.add(node);
  node.traverse(object => {
    if (!object.isMesh) return;
    object.material = materials[object.material.name] ?? materials.dark;
    object.userData.aiPart = true;
    object.userData.weapon = group.userData.weapon;
    object.castShadow = true;
    object.receiveShadow = true;
  });
  ensureWeathering(node);
  const hide = [];
  // The procedural glass stays: the AI optics are carved open along the sight line (ai_part.py).
  group.traverse(object => { if (object.isMesh && !isReticle(object) && !object.material.transparent) hide.push(object); });
  for (const object of hide) object.visible = false;
  group.add(holder);
  group.userData.aiPartNode = holder;
}
