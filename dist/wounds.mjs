// Wounds that stay. Every shot tears a hole in the body where it landed: a drawn-back, scorched lip,
// wet raw flesh inside and a real dent in the surface, there until the body is gone. Shots close
// together merge, so held fire opens a crater. Drawn by the body's own material (enemy-models.mjs):
// no decal, no draw, no triangle, and nothing at all to pay on a body that has not been hit.
//
// A wound is kept in the skin's rest pose, so it rides along with everything the body does (morphs,
// bones, squash and stretch), and as the line of the shot rather than a point: the simulation tests
// shots against spheres, and whatever skin is drawn on that line on the near side is what was hit.
//
// Raw flesh never glows. A boss's weak spot does, and that is how the two are told apart. What is
// sealed or armoured is chipped or throws sparks (world.mjs); a machine is scorched, and glows only
// for the moment the metal takes to cool.
import * as THREE from './vendor/three.module.js';

// As many as one body can wear; on Low quality it wears fewer (world.mjs setQuality). Every one is
// paid for on each of the body's pixels, and past six a body is all hole.
export const WOUNDS = 6;
export const WOUND_LIMIT = { most: WOUNDS };
// Raw tissue (death-debris.mjs), seen in the hole. World's DeathFX makes it and hands it over.
const RAW = { woundMeat: { value: null }, woundFine: { value: 1 } };
export function setRawFlesh(texture) { RAW.woundMeat.value = texture; }
export function setWoundDetail(fine) {
  RAW.woundFine.value = fine ? 1 : 0;
  WOUND_LIMIT.most = fine ? WOUNDS : 3;
}

// What a hole shows. core: the colour inside; `own` how much of the body's own fluid is in it.
// lip: the colour the edge is drawn to, and how far. coat: roughness and metalness inside, how much
// of the raw-flesh picture shows, and how rough and bare the lip is. dent: its depth in radii.
// most: how far fire in one place widens it (a soldier has to go on looking like one).
const KINDS = {
  flesh: { core: 0x7a0d08, own: .62, lip: 0x140504, drawn: .88, coat: [.16, 0, 1, .3], dent: .42 },
  boss: { core: 0x8c1008, own: .12, lip: 0x120404, drawn: .9, coat: [.14, 0, 1, .3], dent: .42 },
  suit: { core: 0x260504, own: 0, lip: 0x0a0706, drawn: .85, coat: [.55, 0, .6, .7], dent: .1, most: 1.5 },
  machine: { core: 0x060505, own: 0, lip: 0x9aa0a8, drawn: .7, coat: [.8, .3, .25, .34], dent: .2, hot: 0xff6a1c },
  plate: { core: 0xe6e0cc, own: 0, lip: 0x0c1412, drawn: .75, coat: [.7, 0, .35, .8], dent: .1 },
};

export const WOUND_VERTEX = /* glsl */ `
uniform vec4 woundAt[${WOUNDS}];
uniform vec3 woundWay[${WOUNDS}];
uniform vec4 woundState, blowAt;
uniform vec3 blowWay;
uniform float woundScale;
varying vec4 vWound;
varying vec2 vMeat;`;
// After the morphs and before the bones: the skin's own space.
export const WOUND_DENT = /* glsl */ `
  // How far into a wound this point is: 1 on the shot's line, 0 at the lip, less than 0 outside.
  vWound = vec4(0., 0., 0., -1.);
  vMeat = vec2(0.);
  if (woundState.x > 0.) {
    vec3 sunk = vec3(0.);
    for (int i = 0; i < ${WOUNDS}; i++) {
      if (float(i) >= woundState.x) break;
      vec3 way = woundWay[i], from = position - woundAt[i].xyz;
      float size = woundAt[i].w, along = dot(from, way);
      vec3 off = from - along * way;
      // Most of a body is nowhere near the hole, or is its far side, which the shot never met.
      if (along > blowAt.w * .45 || dot(off, off) > size * size * 2.7) continue;
      // Torn, not drilled: the edge wanders in and out on its way round.
      vec3 n = position * woundScale * 5.;
      float ragged = .17 * sin(n.x * 2.3 + 1.7 * sin(n.y * 3.1)) * sin(n.y * 2.9 + 1.4 * sin(n.z * 2.7)) + .05 * sin(n.z * 6. + n.x * 4.);
      float out_ = length(off) / size, dig = 1. - out_ + ragged * smoothstep(.1, .6, out_);
      dig -= 2. * smoothstep(0., .5, along / blowAt.w - .15);
      if (dig < -.4) continue;
      sunk += way * size * smoothstep(-.05, .9, dig);
      if (dig > vWound.w) {
        vWound = vec4(-off / max(length(off), 1e-6), dig);
        vec3 side = normalize(cross(way, vec3(.31, .9, .27)));
        vMeat = vec2(dot(position, side), dot(position, cross(side, way))) * woundScale;
      }
    }
    vWound.xyz = (modelViewMatrix * vec4(vWound.xyz, 0.)).xyz;
    vWound.xyz /= max(length(vWound.xyz), 1e-6);
    transformed += sunk * woundState.w;
    if (woundState.y > 0.) {
      // The blow itself: the skin is driven in for a tenth of a second and a ring of it runs outward.
      vec3 from = position - blowAt.xyz;
      float d = length(from - dot(from, blowWay) * blowWay) / blowAt.w;
      transformed += blowWay * blowAt.w * woundState.y * exp(-d * d * 7.);
      transformed += objectNormal * blowAt.w * .2 * woundState.y * exp(-d * 1.6) * sin(d * 9. - woundState.z);
    }
  }`;

export const WOUND_FRAGMENT = /* glsl */ `
uniform sampler2D woundMeat;
uniform vec4 woundState, woundCoat, woundLip;
uniform vec3 woundCore, woundHot;
uniform float woundFine;
varying vec4 vWound;
varying vec2 vMeat;`;
// After the body's own colour is known.
export const WOUND_COLOR = /* glsl */ `
  float rawFlesh = 0., tornLip = 0.;
  if (vWound.w > -.4) {
    // Dark pits in the skin give way first.
    float dig = vWound.w + (.3 - min(.6, dot(diffuseColor.rgb, vec3(.33)))) * .22;
    vec3 meat = vec3(.62);
    if (woundFine > 0.) meat = mix(meat, textureLod(woundMeat, vMeat, log2(max(1., length(vViewPosition) * .55))).rgb, woundCoat.z);
    rawFlesh = smoothstep(.16, .36, dig);
    tornLip = smoothstep(-.3, .1, dig);
    // The edge is drawn dark and thin; the hole is lightest just inside it, where the skin was pulled
    // off, and darkens toward its bottom.
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * .22, woundLip.rgb, woundLip.a), tornLip * .94);
    diffuseColor.rgb = mix(diffuseColor.rgb, woundCore * meat * meat * mix(2.7, .55, smoothstep(.25, .95, dig)), rawFlesh);
  }`;
export const WOUND_ROUGHNESS = /* glsl */ `
  roughnessFactor = mix(mix(roughnessFactor, woundCoat.w, tornLip), woundCoat.x, rawFlesh);`;
export const WOUND_METALNESS = /* glsl */ `
  metalnessFactor = mix(metalnessFactor, woundCoat.y * mix(3., 1., rawFlesh), max(tornLip, rawFlesh));`;
// The sides of the hole lean in toward its middle; the wet film over it follows them.
export const WOUND_NORMAL = /* glsl */ `
  if (tornLip > 0.) {
    float steep = smoothstep(-.1, .3, vWound.w) * (1. - .85 * smoothstep(.45, .95, vWound.w)) * min(1., woundState.w * 4.);
    normal = normalize(normal + vWound.xyz * steep * .85);
    nonPerturbedNormal = mix(nonPerturbedNormal, normal, tornLip);
  }`;
// Before anything glows: a hole in the skin does not carry the skin's light.
export const WOUND_EMISSIVE = /* glsl */ `
  totalEmissiveRadiance *= 1. - .9 * max(rawFlesh, tornLip * .6);
  totalEmissiveRadiance += woundHot * rawFlesh * smoothstep(.2, .8, vWound.w);`;

// Gives a material wounds of its own; returns its uniforms for onBeforeCompile.
export function openWounds(material) {
  const wounds = material.wounds = {
    woundAt: { value: Array.from({ length: WOUNDS }, () => new THREE.Vector4()) },
    woundWay: { value: Array.from({ length: WOUNDS }, () => new THREE.Vector3()) },
    // How many; how hard the last blow still drives the skin, and where its ring has got to; the depth of a dent.
    woundState: { value: new THREE.Vector4() },
    blowAt: { value: new THREE.Vector4(0, 0, 0, 1) }, blowWay: { value: new THREE.Vector3(0, 0, 1) },
    woundScale: { value: 1 }, // metres to a unit of the model's own space
    woundCoat: { value: new THREE.Vector4(.15, 0, 1, .3) }, woundLip: { value: new THREE.Vector4() },
    woundCore: { value: new THREE.Color() }, woundHot: { value: new THREE.Color(0, 0, 0) },
  };
  return { ...wounds, ...RAW };
}

const at = new THREE.Vector3(), way = new THREE.Vector3(), toSkin = new THREE.Matrix4(), bend = new THREE.Matrix4(), scale = new THREE.Vector3();
const joint = new THREE.Vector3(), end = new THREE.Vector3(), own = new THREE.Color();

// The bone a shot went through: of the body's thick parts, the one its line passes closest to.
function struckBone(mesh, from, along) {
  const { bones } = mesh.skeleton;
  let best = 0, least = Infinity;
  for (let i = 0; i < bones.length; i++) {
    const bone = bones[i], next = bone.children.find(child => child.isBone);
    if (!next || /Finger|Thumb|Index|Middle|Ring|Pinky|weapon|Toe/i.test(bone.name)) continue;
    joint.setFromMatrixPosition(bone.matrixWorld);
    end.setFromMatrixPosition(next.matrixWorld).add(joint).multiplyScalar(.5).sub(from);
    const off = Math.sqrt(Math.max(0, end.lengthSq() - end.dot(along) ** 2));
    if (off < least) { least = off; best = i; }
  }
  return best;
}

// Opens a wound in a drawn body, or widens the one the shot landed in. `point`: where it struck;
// `eye`: where it came from; `kind`: KINDS; `fluid`: the body's own colour inside.
export function woundBody(mesh, { point, eye, damage = 20, kind = 'flesh', fluid = null, wide = .13, blow = 1 }) {
  const { wounds } = [mesh?.material].flat()[0] ?? {};
  if (!wounds || !(damage > 0)) return false;
  const look = KINDS[kind] ?? KINDS.flesh;
  way.set(point.x - eye.x, point.y - eye.y, point.z - eye.z);
  if (way.lengthSq() < 1e-8) way.set(0, -1, 0);
  way.normalize();
  at.set(point.x, point.y, point.z);
  mesh.updateWorldMatrix(true, false);
  toSkin.copy(mesh.matrixWorld);
  if (mesh.isSkinnedMesh) {
    // Into the pose the skin was bound in, by way of the bone that was hit.
    const { skeleton } = mesh, index = struckBone(mesh, at, way);
    bend.multiplyMatrices(skeleton.bones[index].matrixWorld, skeleton.boneInverses[index]);
    toSkin.copy(bend).multiply(mesh.bindMatrix);
  }
  const metres = scale.setFromMatrixScale(toSkin).x || 1;
  toSkin.invert();
  at.applyMatrix4(toSkin);
  way.transformDirection(toSkin);
  const { geometry } = mesh;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const { center, radius } = geometry.boundingSphere;
  // Kept as the point on the shot's line nearest the body's middle, so holes compare like with like.
  const slide = (center.x - at.x) * way.x + (center.y - at.y) * way.y + (center.z - at.z) * way.z;
  at.addScaledVector(way, slide);
  const size = Math.min(wide * (1 + damage * .0215) / metres, radius * .42), most = Math.min(size * (look.most ?? 2.6), radius * .55);
  const holes = wounds.woundAt.value, ways = wounds.woundWay.value, state = wounds.woundState.value;
  let slot = -1, small = 0;
  for (let i = 0; i < state.x; i++) {
    if (ways[i].dot(way) > .6 && Math.hypot(holes[i].x - at.x, holes[i].y - at.y, holes[i].z - at.z) < Math.max(holes[i].w, size) * .8) { slot = i; break; }
    if (holes[i].w < holes[small].w) small = i;
  }
  if (slot >= 0) {
    const hole = holes[slot];
    hole.set(hole.x + (at.x - hole.x) * .3, hole.y + (at.y - hole.y) * .3, hole.z + (at.z - hole.z) * .3, Math.max(hole.w, Math.min(most, Math.hypot(hole.w, size * .45))));
  } else {
    if (state.x < WOUND_LIMIT.most) small = state.x++;
    holes[small].set(at.x, at.y, at.z, size);
    ways[small].copy(way);
  }
  wounds.woundScale.value = metres;
  state.w = look.dent;
  wounds.woundCoat.value.fromArray(look.coat);
  own.setHex(look.lip);
  wounds.woundLip.value.set(own.r, own.g, own.b, look.drawn);
  wounds.woundCore.value.setHex(look.core);
  // Its own fluid, deepened: a pale gore colour in a hole reads as a sticker, not as an inside.
  if (fluid != null && look.own) {
    own.setHex(fluid);
    const top = Math.max(own.r, own.g, own.b, .05);
    own.setRGB(own.r * own.r / top, own.g * own.g / top, own.b * own.b / top).multiplyScalar(1.1);
    wounds.woundCore.value.lerp(own, look.own);
  }
  if (look.hot) wounds.woundHot.value.setHex(look.hot).multiplyScalar(.7);
  wounds.blowAt.value.set(at.x, at.y, at.z, radius);
  wounds.blowWay.value.copy(way);
  if (blow > 0) { state.y = .2 * blow * Math.min(1, .35 + damage / 90); state.z = 0; }
  wounds.fresh = true;
  return true;
}

// The blow rings out, and hot metal cools.
export function settleWounds(material, dt, reduceMotion = false) {
  const { wounds } = material ?? {};
  if (!wounds?.fresh) return;
  const state = wounds.woundState.value, hot = wounds.woundHot.value;
  state.z += dt * 34;
  state.y = reduceMotion ? 0 : state.y * Math.exp(-dt * 7);
  if (state.y < .002) state.y = 0;
  hot.multiplyScalar(Math.exp(-dt * 4));
  if (hot.r < .004) hot.setRGB(0, 0, 0);
  wounds.fresh = state.y > 0 || hot.r > 0;
}

// A body from the pool is whole again.
export function healWounds(material) {
  const { wounds } = material ?? {};
  if (!wounds) return;
  wounds.woundState.value.set(0, 0, 0, 0);
  wounds.woundHot.value.setRGB(0, 0, 0);
  wounds.fresh = false;
}
