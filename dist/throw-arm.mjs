// The first-person throw: the off hand comes up into view with the grenade (or stun charge), cocks
// it back beside the visor and whips it forward, letting go as the game's projectile leaves
// (abilities.mjs THROW_WINDUP), then drops out of view while the weapon (weapon-view.mjs) comes
// back. The arm wears the operator's suit (first-person-arms.mjs), as the weapon arms do.
import * as THREE from './vendor/three.module.js';
import { createSuitArm, wornArmParts } from './first-person-arms.mjs';
import { grenadeModel, stunModel } from './ability-fx.mjs';

// The throw's length (world.mjs feel.throw runs 1 to 0 over it) and where in it the hand opens.
const THROW = { time: .5, release: .42 };
// The wrist's path in the weapon camera's space (metres; the camera looks down -Z): up from below
// the view, cocked back beside the visor, whipped forward and high, then down and away.
const KEYS = [
  [0, new THREE.Vector3(-.34, -.5, -.3)],
  [.34, new THREE.Vector3(-.24, .02, -.34)],
  [.5, new THREE.Vector3(-.04, .1, -.62)],
  [.72, new THREE.Vector3(.04, -.12, -.6)],
  [1, new THREE.Vector3(.1, -.55, -.45)],
];
const SHOULDER = new THREE.Vector3(-.26, -.32, .12);

export function createThrowArm(scene) {
  const root = new THREE.Group();
  root.name = 'throwing arm';
  root.visible = false;
  scene.add(root);
  const arm = createSuitArm(root, 'L', { bend: new THREE.Vector3(-1, -.6, .4) });
  const hand = new THREE.Group();
  root.add(hand);
  const items = { grenade: grenadeModel(), stun: stunModel() };
  for (const item of Object.values(items)) {
    // The world-sized models, scaled to the hand at first-person distance.
    item.scale.setScalar(.38);
    item.position.set(0, -.085, -.025);
    item.traverse(part => { part.frustumCulled = false; });
    hand.add(item);
  }
  let glove = null, gloveParts = null;
  const wrist = new THREE.Vector3(), a = new THREE.Vector3(), along = new THREE.Vector3();
  const smooth = x => x * x * (3 - 2 * x);

  function wearGlove() {
    const parts = wornArmParts();
    if (parts === gloveParts) return;
    gloveParts = parts;
    if (glove) hand.remove(glove);
    glove = parts?.get('glove_L')?.clone() ?? null;
    if (glove) {
      glove.traverse(mesh => { if (mesh.isMesh) { mesh.frustumCulled = false; mesh.castShadow = false; } });
      hand.add(glove);
    }
  }

  return {
    // feel: world.feel (throw: 1 at the wind-up, down to 0; throwKind: 'grenade' or 'stun').
    update(feel, reduceMotion) {
      const k = feel && feel.throw > 0 ? 1 - feel.throw : null;
      root.visible = k != null && !reduceMotion;
      if (!root.visible) return;
      wearGlove();
      // The wrist along its keys, eased within each stretch.
      let i = 0;
      while (i < KEYS.length - 2 && k > KEYS[i + 1][0]) i++;
      const [t0, p0] = KEYS[i], [t1, p1] = KEYS[i + 1];
      wrist.lerpVectors(p0, p1, smooth(THREE.MathUtils.clamp((k - t0) / (t1 - t0), 0, 1)));
      arm.place(SHOULDER, wrist);
      // The hand sits at the wrist, along the forearm, its palm toward the throw.
      along.subVectors(wrist, arm.lower?.position ?? SHOULDER).normalize();
      hand.position.copy(wrist);
      hand.quaternion.setFromUnitVectors(a.set(0, -1, 0), along);
      if (glove) glove.scale.setScalar(arm.thickness);
      const held = k < THROW.release;
      items.grenade.visible = held && feel.throwKind !== 'stun';
      items.stun.visible = held && feel.throwKind === 'stun';
    },
  };
}
