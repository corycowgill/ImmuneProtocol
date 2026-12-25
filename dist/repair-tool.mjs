import * as THREE from './vendor/three.module.js';
import { normalizeSealerBuild } from './weapon-mods.mjs';
import { GRIP_REST, SUPPORT_REST, accentPalette, finishPalette } from './carbine.mjs';
import { decalTexture, dressShell, makeSkinnable } from './weapon-skins.mjs';
import { createCharms, stickerTexture } from './arsenal-models.mjs';
import { createSuitArm, registerSuitHands } from './first-person-arms.mjs';

function bevelledBlock(width, height, length, bevel) {
  const halfWidth = width * .5 - bevel;
  const halfHeight = height * .5 - bevel;
  const face = new THREE.Shape();
  face.moveTo(-halfWidth, -halfHeight);
  face.lineTo(halfWidth, -halfHeight);
  face.lineTo(halfWidth, halfHeight);
  face.lineTo(-halfWidth, halfHeight);
  face.closePath();
  const geometry = new THREE.ExtrudeGeometry(face, {
    depth: length - 2 * bevel,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
  });
  geometry.translate(0, 0, -length * .5 + bevel);
  return geometry;
}

// The tissue sealer. It takes the guns' finishes, accents, skins, decals, stickers and charms
// (setBuild); on the sealer they only change its look. `hands: false` leaves the gloves off, for
// the armory bench.
export function createRepairTool(supportGlove, { hands = true } = {}) {
  const model = new THREE.Group();
  const frame = new THREE.MeshStandardMaterial({ color: 0x545a58, metalness: .66, roughness: .52 });
  const hardware = new THREE.MeshStandardMaterial({ color: 0xb4a997, metalness: .83, roughness: .39 });
  const shell = new THREE.MeshPhysicalMaterial({
    color: 0xb9ad94, metalness: .16, roughness: .56, clearcoat: .15, clearcoatRoughness: .41,
  });
  const grip = new THREE.MeshStandardMaterial({ color: 0x212423, roughness: .84 });
  const hose = new THREE.MeshStandardMaterial({ color: 0x294844, roughness: .59 });
  const reagent = new THREE.MeshPhysicalMaterial({
    color: 0x78ad88, emissive: 0x387457, emissiveIntensity: .42,
    clearcoat: .85, roughness: .18, metalness: .14,
  });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x9ac1a8, roughness: .16, metalness: .11, clearcoat: 1,
    transparent: true, opacity: .37, depthWrite: false,
  });
  const indicator = new THREE.MeshStandardMaterial({
    color: 0x91c8a0, emissive: 0x65ce91, emissiveIntensity: .52, roughness: .34,
  });

  function part(geometry, material, x, y, z, parent = model) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = !material.transparent;
    mesh.receiveShadow = !material.transparent;
    parent.add(mesh);
    return mesh;
  }

  function block(width, height, length, bevel, material, x, y, z) {
    return part(bevelledBlock(width, height, length, bevel), material, x, y, z);
  }

  function collar(radius, length, material, x, y, z) {
    const mesh = part(new THREE.CylinderGeometry(radius, radius, length, 20), material, x, y, z);
    mesh.rotation.x = Math.PI * .5;
    return mesh;
  }

  block(.199, .132, .281, .014, frame, 0, 0, .032);
  block(.226, .092, .236, .012, shell, 0, .027, .032);
  block(.074, .160, .084, .012, grip, .047, -.104, .104).rotation.x = -.26;
  block(.106, .013, .116, .004, grip, -.027, .079, .041);
  block(.065, .003, .025, .001, indicator, -.028, .086, .067);
  for (let i = 0; i < 3; i++) {
    block(.066, .004, .006, .001, hardware, -.028, .086, .026 - i * .014);
  }

  const steelRing = new THREE.TorusGeometry(.051, .005, 8, 30);
  for (const z of [-.11, -.289]) {
    collar(.054, .025, frame, 0, .012, z);
    part(steelRing, hardware, 0, .012, z - .011);
  }
  collar(.034, .158, reagent, 0, .012, -.201);
  collar(.044, .169, glass, 0, .012, -.201);
  for (const x of [-.068, .068]) {
    block(.036, .048, .236, .008, shell, x, .007, -.197);
    block(.017, .015, .186, .004, hardware, x, .035, -.197);
    block(.029, .032, .066, .006, frame, x * .76, -.008, -.344).rotation.y = x * 2;
  }

  collar(.038, .052, frame, 0, .012, -.325);
  collar(.027, .052, hardware, 0, .012, -.372);
  collar(.021, .042, frame, 0, .012, -.413);
  collar(.013, .007, grip, 0, .012, -.435);
  for (const x of [-.015, .015]) {
    collar(.0055, .029, hardware, x, .018, -.432);
  }
  const nozzle = new THREE.Object3D();
  nozzle.position.set(0, .012, -.446);
  model.add(nozzle);

  for (const x of [-.1, .10]) {
    const path = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x * .72, -.019, .131),
      new THREE.Vector3(x * 1.21, -.048, .086),
      new THREE.Vector3(x * 1.24, -.063, -.064),
      new THREE.Vector3(x * .91, -.026, -.264),
    ]);
    part(new THREE.TubeGeometry(path, 24, .0115, 8, false), hose, 0, 0, 0);
  }
  for (const x of [-.085, .085]) {
    for (const z of [.101, -.049]) {
      const head = part(new THREE.CylinderGeometry(.012, .013, .004, 6), hardware, x, .075, z);
      head.rotation.y = .19;
    }
  }

  // The operator's own hands (first-person-arms.mjs): one round the pistol grip, one cupped under the
  // front housing. The gloves and sleeves below stand in until the suit is loaded.
  const gloves = new THREE.Group();
  model.add(gloves);
  if (hands) {
    const gripHand = new THREE.Group(), supportHand = new THREE.Group();
    gripHand.position.copy(GRIP_REST).add(new THREE.Vector3(.008, .004, .030));
    supportHand.position.copy(SUPPORT_REST).add(new THREE.Vector3(-.020, -.016, .180));
    supportHand.rotation.set(0, .35, -.35);
    model.add(gripHand, supportHand);
    registerSuitHands({ model, gripHand, supportHand, gripRest: GRIP_REST, supportRest: SUPPORT_REST,
      useModelHands: on => { gloves.visible = !on; } });
  }

  const cloth = hands ? supportGlove.children[0].material : null;
  const up = new THREE.Vector3(0, 1, 0);
  function hold(x, y, z, mirrored, shoulder) {
    const hand = supportGlove.clone();
    hand.position.set(x, y, z);
    hand.rotation.set(mirrored ? -.48 : .11, mirrored ? -.13 : -.26, mirrored ? -.76 : .17);
    if (mirrored) hand.scale.x = -1;
    hand.traverse(mesh => {
      if (mesh.isMesh) mesh.castShadow = mesh.receiveShadow = true;
    });
    gloves.add(hand);
    const wrist = new THREE.Vector3(x + (mirrored ? .034 : -.026), y - .039, z + .088);
    const arm = wrist.clone().sub(shoulder);
    const center = shoulder.clone().lerp(wrist, .5);
    const sleeve = part(new THREE.CylinderGeometry(.046, .073, arm.length(), 18),
      cloth, center.x, center.y, center.z, gloves);
    sleeve.quaternion.setFromUnitVectors(up, arm.normalize());
    const cuff = part(new THREE.CylinderGeometry(.049, .053, .052, 18),
      grip, wrist.x, wrist.y, wrist.z, gloves);
    cuff.quaternion.copy(sleeve.quaternion);
    // The operator's suit arm takes the sleeve's place once its model is in.
    const suitArm = createSuitArm(gloves, mirrored ? 'R' : 'L', {
      onChange: suited => { sleeve.visible = !suited; },
    });
    suitArm.place(shoulder, wrist);
  }
  if (hands) {
    hold(-.075, -.078, -.159, false, new THREE.Vector3(-.36, -.32, .35));
    hold(.078, -.114, .075, true, new THREE.Vector3(.28, -.34, .43));
  }

  // Cosmetics: decals along both sides of the main housing, a sticker on its top deck, a charm
  // hanging from the front collar.
  const decalMaterial = new THREE.MeshStandardMaterial({ transparent: true, roughness: .55, metalness: .1, polygonOffset: true, polygonOffsetFactor: -4 });
  const decals = [-1, 1].map(side => {
    const decal = part(new THREE.PlaneGeometry(.205, .052), decalMaterial, side * .1135, .028, .032);
    decal.rotation.y = side * Math.PI / 2;
    decal.castShadow = decal.receiveShadow = false;
    decal.visible = false;
    return decal;
  });
  const stickerMaterial = new THREE.MeshStandardMaterial({ transparent: true, roughness: .5, polygonOffset: true, polygonOffsetFactor: -4 });
  const sticker = part(new THREE.PlaneGeometry(.052, .052), stickerMaterial, .066, .0734, -.052);
  sticker.rotation.x = -Math.PI / 2;
  sticker.castShadow = sticker.receiveShadow = false;
  sticker.visible = false;
  const { pivot: charmPivot, charms } = createCharms();
  // On the left of the front collar: the side that faces the view in hand and on the bench.
  charmPivot.position.set(-.064, -.004, -.31);
  model.add(charmPivot);

  makeSkinnable(shell);
  const factory = { shell: shell.color.getHex(), frame: frame.color.getHex(), hardware: hardware.color.getHex(),
    roughness: shell.roughness, metalness: shell.metalness };
  const factoryAccent = { reagent: reagent.color.getHex(), glow: reagent.emissive.getHex(), indicator: indicator.color.getHex(),
    lit: indicator.emissive.getHex(), glass: glass.color.getHex() };
  let dressed = '';
  function setBuild(value) {
    const build = normalizeSealerBuild(value);
    const key = Object.values(build).join('|');
    if (key === dressed) return;
    dressed = key;
    const palette = build.finish === 'factory' ? null : finishPalette(build.finish);
    dressShell(shell, build.skin, palette?.shell ?? factory.shell, null);
    if (build.skin === 'none' && !palette) {
      shell.roughness = factory.roughness;
      shell.metalness = factory.metalness;
    }
    frame.color.setHex(palette?.receiver ?? factory.frame);
    hardware.color.setHex(palette?.trim ?? factory.hardware);
    if (build.accent === 'factory') {
      reagent.color.setHex(factoryAccent.reagent);
      reagent.emissive.setHex(factoryAccent.glow);
      indicator.color.setHex(factoryAccent.indicator);
      indicator.emissive.setHex(factoryAccent.lit);
      glass.color.setHex(factoryAccent.glass);
    } else {
      const accent = accentPalette(build.accent);
      reagent.color.setHex(accent.cell);
      reagent.emissive.setHex(accent.emitter);
      indicator.color.setHex(accent.cell);
      indicator.emissive.setHex(accent.emitter);
      glass.color.setHex(accent.glass);
    }
    for (const decal of decals) decal.visible = build.decal !== 'none';
    if (build.decal !== 'none') decalMaterial.map = decalTexture(build.decal);
    decalMaterial.needsUpdate = true;
    sticker.visible = build.sticker !== 'none';
    if (sticker.visible) stickerMaterial.map = stickerTexture(build.sticker);
    stickerMaterial.needsUpdate = true;
    for (const [id, charm] of Object.entries(charms)) charm.visible = id === build.charm;
    charmPivot.visible = build.charm !== 'none';
  }
  setBuild(null);
  let swing = 0;
  // The charm swings from the collar; `motion` is how hard the sealer is moving this frame.
  function swingCharm(dt, motion = 0, reduceMotion = false) {
    swing += dt;
    charmPivot.rotation.z = reduceMotion ? 0 : Math.sin(swing * 2.6) * (.1 + motion * .4);
    charmPivot.rotation.x = reduceMotion ? 0 : Math.cos(swing * 1.9) * .06;
  }

  model.visible = false;
  return { model, nozzle, indicator, reagent, setBuild, swingCharm };
}
