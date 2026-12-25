// The first-person throw: the off hand comes up into view with the grenade (or stun charge), cocks
// it back beside the visor and whips it forward, letting go as the game's projectile leaves
// (abilities.mjs THROW_WINDUP), then drops out of view while the weapon (weapon-view.mjs) comes
// back. The arm wears the operator's suit (first-person-arms.mjs), as the weapon arms do.
import * as THREE from './vendor/three.module.js';
import { createSuitArm, registerSuitHands, turnHand, wornArmParts } from './first-person-arms.mjs';
import { SUPPORT_REST } from './carbine.mjs';
import { grenadeModel, stunModel } from './ability-fx.mjs';

// The throw's length (world.mjs feel.throw runs 1 to 0 over it) and where in it the hand opens.
const THROW = { time: .5, release: .42 };
// The wrist's path in the weapon camera's space (metres; the camera looks down -Z): up from below
// the view, cocked back beside the visor, whipped forward and high, then down and away.
const KEYS = [
  [0, new THREE.Vector3(-.34, -.5, -.3)],
  [.3, new THREE.Vector3(-.34, -.07, -.5)],
  [.46, new THREE.Vector3(-.12, .02, -.7)],
  [.7, new THREE.Vector3(-.02, -.15, -.72)],
  [1, new THREE.Vector3(.02, -.6, -.5)],
];
// How the hand is turned at each key: which way the fingers point, and which way the palm faces.
const HANDS = [
  [[.2, .8, -.5], [.8, .1, .3]],
  [[.25, .9, -.1], [.85, -.2, -.2]],
  [[.3, .6, -.75], [.35, -.55, -.6]],
  [[.4, .05, -.9], [.3, -.9, -.1]],
  [[.35, -.2, -.9], [.3, -.9, .2]],
].map(pair => pair.map(v => new THREE.Vector3(...v).normalize()));
const SHOULDER = new THREE.Vector3(-.26, -.32, .12);

export function createThrowArm(scene) {
  const root = new THREE.Group();
  root.name = 'throwing arm';
  root.visible = false;
  scene.add(root);
  const cutArm = new THREE.Group();
  root.add(cutArm);
  const arm = createSuitArm(cutArm, 'L', { bend: new THREE.Vector3(-1, -.6, .4) });
  const hand = new THREE.Group();
  root.add(hand);
  // The suit's own skinned arm (first-person-arms.mjs): one unbroken sleeve and a hand that closes
  // round what it throws. The jointed parts above stand in where the suit has no rig.
  const anchor = new THREE.Group();
  root.add(anchor);
  let skinned = false;
  const suit = {
    model: root, supportHand: anchor, supportRest: SUPPORT_REST,
    shoulders: { Left: { at: SHOULDER, bend: new THREE.Vector3(-.8, -.6, .1).normalize() } },
    useModelHands: on => { skinned = on; cutArm.visible = !on; if (glove) glove.visible = !on; },
  };
  const items = { grenade: grenadeModel(), stun: stunModel() };
  for (const item of Object.values(items)) {
    // The world-sized models, scaled to the hand at first-person distance.
    item.scale.setScalar(.38);
    item.traverse(part => { part.frustumCulled = false; });
    hand.add(item);
  }
  let glove = null, gloveParts = null;
  const wrist = new THREE.Vector3(), a = new THREE.Vector3(), along = new THREE.Vector3();
  const smooth = x => x * x * (3 - 2 * x);
  registerSuitHands(suit);

  // Holds the item in the palm and turns the whole hand through the throw.
  const turns = HANDS.map(() => new THREE.Quaternion()), hold = new THREE.Vector3(), turn = new THREE.Quaternion();
  let turned = null;
  function poseSkinned(i, t) {
    const frame = suit.frames.Left;
    if (turned !== frame) {
      turned = frame;
      HANDS.forEach(([finger, palm], n) => turnHand(frame, finger, palm, turns[n]));
    }
    turn.slerpQuaternions(turns[i], turns[i + 1], t);
    anchor.quaternion.copy(turn);
    anchor.position.copy(SUPPORT_REST).add(wrist).sub(frame.wrist);
    // The palm's middle, a little off the skin.
    hold.copy(frame.finger).multiplyScalar(.082).addScaledVector(frame.palm, .046).applyQuaternion(turn);
    hand.position.copy(wrist).add(hold);
    hand.quaternion.copy(turn);
  }

  function wearGlove() {
    const parts = wornArmParts();
    if (parts === gloveParts) return;
    gloveParts = parts;
    if (glove) hand.remove(glove);
    glove = parts?.get('glove_L')?.clone() ?? null;
    if (glove) {
      glove.traverse(mesh => { if (mesh.isMesh) { mesh.frustumCulled = false; mesh.castShadow = false; } });
      glove.visible = !skinned;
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
      const t = smooth(THREE.MathUtils.clamp((k - t0) / (t1 - t0), 0, 1));
      wrist.lerpVectors(p0, p1, t);
      if (skinned) poseSkinned(i, t);
      else {
        arm.place(SHOULDER, wrist);
        // The hand sits at the wrist, along the forearm, its palm toward the throw.
        along.subVectors(wrist, arm.lower?.position ?? SHOULDER).normalize();
        hand.position.copy(wrist);
        hand.quaternion.setFromUnitVectors(a.set(0, -1, 0), along);
        if (glove) glove.scale.setScalar(arm.thickness);
      }
      const held = k < THROW.release, reach = skinned ? 0 : 1;
      for (const item of Object.values(items)) item.position.set(0, -.085 * reach, -.025 * reach);
      items.grenade.visible = held && feel.throwKind !== 'stun';
      items.stun.visible = held && feel.throwKind === 'stun';
    },
  };
}
