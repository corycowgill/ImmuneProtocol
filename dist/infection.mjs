// The body shows who is winning. Patches of infection spread over the tissue: dark rot in the bruise
// colours of the arena it eats, islands of living tissue holding out in it, a torn, crusted edge, a
// stain running ahead of it, and thin veins under the skin that carry a slow pulse outward.
//   - A wave pours in from the inlets it arrives by and creeps down the lanes toward the nodes; every
//     pathogen killed drives it back a little, and with the last one it is where it began.
//   - Round each tissue node it grows as the node's integrity falls, and shrinks as it is sealed.
//   - Where a boss stands the ground dies under it.
//   - When a wave is cleared a front of light rolls out over the floor and up the walls, and leaves
//     healthy tissue behind it.
// All of it is read from what every suit knows (node health, pathogens left, bosses), so nothing is
// sent for it, and it is paint in shaders that were drawn anyway: no draw, no triangle, no program.
//
// A patch is one disc of the painted field (infection-field.mjs), turned its own way. A pixel first
// asks how far each patch is; only inside one does it read the field, once. Nothing here works out
// noise. The floor (ground-fx.mjs patchGround) and the walls and folds (patchShell) read it per
// pixel; whatever else stands in it (diseased(), below) once per corner.
import * as THREE from './vendor/three.module.js';
import { VEIN_REACH, paintInfection, veinHalf } from './infection-field.mjs';
import { offThread } from './off-thread.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { ENTRANCES, JUNCTION_INLETS, TISSUE_NODES } from './simulation.mjs';
import { HEART_VALVES } from './heart-chamber.mjs';
import { LOW_MEMORY } from './asset-loading.mjs';

export const SITES = 12;
// Metres the bruise and the first veins run ahead of the rot.
const AHEAD = 4.2;
// The furthest a patch reaches, as a part of its disc (past this its fingers would touch the rim).
const FULL = .74;
// Which blotches of tissue hold out inside the rot (lifeHeld in the shader).
const HOLD = ['-.015', '.004'];

// Each arena's disease. It is a bruise, not a coat of paint: what the tissue was still shows on its
// ridges and in the islands that hold out, so two arenas can be told apart by their dead ground alone.
// rot: the colour that settles in the hollows, against a grey as light as the tissue was. taint: the
// one it has where it is youngest, round the living islands. crust: the torn lip. bruise and stale:
// multipliers on healthy tissue just ahead of the edge and further out. vein: its light. heal: the
// light that ends it. dry: 0 is wet and glossy, 1 dull. fuzz: pale velvet over the scabs (mould).
// ember: light in the cracks near the edge. rate: how fast the pulse runs; spark: how short and sharp.
export const DISEASE = Object.freeze({
  // Sepsis: violet and wet on crimson, with dark threads under the skin ahead of it.
  artery: { rot: [.5, .2, .52], taint: [1.3, .4, 1.5], crust: [.86, .34, .26], bruise: [.62, .3, .72], stale: [.88, .68, .78], vein: [.85, .22, .62], heal: [.5, 1, .72], dry: 0, fuzz: [0, 0, 0], ember: .08, rate: 1, spark: 7 },
  // The same, colder: slate and blue lips.
  junction: { rot: [.32, .25, .55], taint: [.6, .8, 1.7], crust: [.74, .36, .46], bruise: [.54, .34, .78], stale: [.84, .68, .84], vein: [.5, .32, .95], heal: [.5, 1, .82], dry: 0, fuzz: [0, 0, 0], ember: .08, rate: 1, spark: 7 },
  // The yellow of an old bruise on wine.
  heart: { rot: [.55, .32, .14], taint: [2, 1.35, .2], crust: [.9, .46, .24], bruise: [.95, .68, .22], stale: [.95, .86, .55], vein: [.95, .34, .4], heal: [.62, 1, .66], dry: 0, fuzz: [0, 0, 0], ember: .12, rate: 1.4, spark: 5 },
  // Mould on rose: slate mauve, then grey-green under pale velvet, its threads hardly lit.
  lungs: { rot: [.27, .27, .37], taint: [.42, .62, .28], crust: [.84, .74, .6], bruise: [.68, .6, .7], stale: [.92, .92, .8], vein: [.4, .6, .36], heal: [.5, .95, 1], dry: 1, fuzz: [.2, .3, .17], ember: 0, rate: .6, spark: 4 },
  // Rot: umber and bile, soft and greasy, with something sour in the cracks.
  stomach: { rot: [.55, .3, .12], taint: [.85, .9, .15], crust: [.95, .58, .24], bruise: [.7, .5, .32], stale: [.86, .76, .42], vein: [.95, .4, .06], heal: [.56, 1, .62], dry: .1, fuzz: [0, 0, 0], ember: .22, rate: .7, spark: 6 },
  // Plum on coral, olive where it is young.
  intestines: { rot: [.5, .22, .42], taint: [.8, .78, .22], crust: [.9, .58, .36], bruise: [.68, .44, .6], stale: [.96, .84, .58], vein: [.6, .68, .14], heal: [.6, 1, .7], dry: 0, fuzz: [0, 0, 0], ember: .16, rate: .8, spark: 6 },
  // Bottle green on copper.
  colon: { rot: [.2, .46, .16], taint: [.56, .85, .18], crust: [.86, .62, .36], bruise: [.56, .56, .44], stale: [.86, .84, .6], vein: [.56, .34, .9], heal: [.62, 1, .8], dry: .1, fuzz: [0, 0, 0], ember: .15, rate: .7, spark: 6 },
  // Indigo on ivory, with straw-coloured rims.
  lymph: { rot: [.34, .32, .55], taint: [.82, .7, .3], crust: [.9, .78, .52], bruise: [.62, .6, .82], stale: [.92, .9, .74], vein: [.78, .62, .18], heal: [1, .9, .56], dry: .2, fuzz: [0, 0, 0], ember: .12, rate: .8, spark: 6 },
  // Nerves on fire: petrol ground gone to rust, cracked, with sparks that race along the threads.
  ear: { rot: [.2, .36, .5], taint: [.9, .52, .3], crust: [.95, .6, .42], bruise: [.6, .62, .74], stale: [.88, .86, .84], vein: [1.1, .44, .18], heal: [1, .86, .5], dry: .5, fuzz: [0, 0, 0], ember: .36, rate: 1.8, spark: 14 },
  brain: { rot: [.42, .2, .55], taint: [1.1, .4, .42], crust: [.95, .5, .46], bruise: [.64, .4, .72], stale: [.88, .74, .88], vein: [1.3, .5, .14], heal: [.5, .9, 1], dry: .5, fuzz: [0, 0, 0], ember: .5, rate: 2.6, spark: 22 },
});
// How light the floor's own picture is on the whole (the mean of its three channels, as light). What
// is lighter than that is a ridge, what is darker a hollow.
const TISSUE_LIGHT = { artery: .049, junction: .049, heart: .049, lungs: .57, stomach: .3, intestines: .3, colon: .12, lymph: .57, ear: .57, brain: .2 };
const diseaseOf = area => DISEASE[area] ?? DISEASE.artery;

const NO_FIELD = new THREE.DataTexture(new Uint8Array([0, 0, 255, 128]), 1, 1);
NO_FIELD.needsUpdate = true;
const four = () => Array.from({ length: SITES }, () => new THREE.Vector4());
// Shared by every material that shows it: one arena is on screen at a time.
export const LIFE = {
  lifeMap: { value: NO_FIELD }, lifeCount: { value: 0 },
  lifeSite: { value: four() },  // x, z, reach of the rot in metres, how lively its veins are
  lifeTurn: { value: four() },  // cos and sin of its turn, the disc's radius; 1 where the healing front wipes it out, else 0
  lifeWave: { value: new THREE.Vector4() }, // the healing front: x, z, radius, strength
  lifeShow: { value: 1 }, lifeRoom: { value: 0 }, lifeTime: { value: 0 },
  lifeRot: { value: new THREE.Vector3() }, lifeTaint: { value: new THREE.Vector3() }, lifeCrust: { value: new THREE.Vector3() }, lifeBruise: { value: new THREE.Vector3() }, lifeStale: { value: new THREE.Vector3() },
  lifeVein: { value: new THREE.Vector3() }, lifeFuzz: { value: new THREE.Vector3() }, lifeHeal: { value: new THREE.Vector3() },
  lifeGrain: { value: 3 }, // 1 over how light the arena's tissue is as painted
  lifeWay: { value: new THREE.Vector4() }, // dry, ember, pulse rate, pulse sharpness
};

const COMMON = /* glsl */ `
  #define LIFE_SITES ${SITES}
  uniform sampler2D lifeMap;
  uniform vec4 lifeSite[LIFE_SITES], lifeTurn[LIFE_SITES], lifeWave;
  uniform int lifeCount;
  uniform float lifeShow;
`;
const DEAD = /* glsl */ `
  uniform vec3 lifeRot, lifeHeal;
  // Dead tissue: its old colour on the ridges, the bruise in the hollows. (Ground that lies in the dark
  // already is darkened less: where it lies has to stay readable.)
  vec3 lifeDead(vec3 albedo, vec3 bruise, float relief) {
    float light = dot(albedo, vec3(.4, .45, .15));
    return mix((light + .016) * bruise, albedo * .8, .25 + .45 * relief) * (.3 + .7 * relief) * mix(2.4, 1., smoothstep(.0, .12, light));
  }
`;

const VEIN = VEIN_REACH.toFixed(4), HALF = [veinHalf(0), veinHalf(1) - veinHalf(0)].map(part => part.toFixed(3));
// lifeEdge: metres inside the edge of the rot (negative outside it, -9 far from any).
export const LIFE_GLSL = COMMON + DEAD + /* glsl */ `
  uniform float lifeRoom, lifeTime;
  uniform vec3 lifeCrust, lifeTaint, lifeBruise, lifeStale, lifeVein, lifeFuzz;
  uniform vec4 lifeWay;
  uniform float lifeGrain;
  float lifeEdge = -9., lifeScab = .5, lifeRotten = 0., lifeLip = 0.;
  // The blotches: above 0 where the tissue holds out longest, below it where it went first.
  float lifeBlotch = 0.;
  // The nearest vein: 0 on its middle, 1 where it has sunk into the skin; how plainly it is seen.
  float lifeVeinAt = 2., lifeVeined = 0.;
  int lifePatch = -1, lifeVeinPatch = -1;
  vec3 lifeGlow = vec3(0.);
  // How high a point of the tissue lies, 0 in the hollows to 1, from how light its picture is there.
  float lifeRelief(float light) { return smoothstep(.6, 1.4, light * lifeGrain); }
  // at: the place on the ground; dx and dy its change over a pixel (taken outside any branch); far:
  // metres from the eye.
  void lifeRead(vec2 at, vec2 dx, vec2 dy, float far, bool sharp) {
    float pixel = (length(dx) + length(dy)) * .28, thick = 0., outward = 0., beside = -9., lively = 0.;
    // Close by they are finer: a rope across the player's feet is not under any skin.
    float slim = mix(.5, 1., smoothstep(2., 14., far));
    for (int i = 0; i < LIFE_SITES; i++) {
      if (i >= lifeCount) break;
      vec4 site = lifeSite[i], turn = lifeTurn[i];
      vec2 d = at - site.xy;
      float span = min(turn.z, site.z + turn.z * .3 + ${AHEAD.toFixed(1)}), away = dot(d, d);
      if (away > span * span) continue;
      away = sqrt(away) / turn.z;
      mat2 spin = mat2(turn.x, -turn.y, turn.y, turn.x) * (.5 / turn.z);
      vec4 field = sharp ? textureGrad(lifeMap, spin * d + .5, spin * dx, spin * dy)
        : textureLod(lifeMap, spin * d + .5, log2(max(1., pixel * float(textureSize(lifeMap, 0).x) / turn.z)));
      float edge = site.z - field.b * turn.z, over = min(1., site.z * .25) * (1. - smoothstep(.7, .92, away));
      // The healing front takes the rot with it.
      if (lifeWave.w > 0. && turn.w > .5) { float ahead = distance(at, lifeWave.xy) - lifeWave.z; edge = min(edge, ahead); over *= step(0., ahead); }
      // The blotches are the field's own unevenness. (One patch's run into the next one's toward its
      // rim: cut off there, they would show where it ends.)
      lifeBlotch = mix(lifeBlotch, field.b - away, over);
      if (field.r > 0.) {
        // How far off its middle, against its own half width; thinner than a pixel it fades instead.
        // The veins grow finer the further they run ahead of the rot, and are gone before the bruise is.
        float wide = (${HALF[0]} + ${HALF[1]} * field.g) * slim * (.1 + .9 * smoothstep(-${AHEAD.toFixed(1)}, -.6, edge)), soft = wide + pixel / (${VEIN} * turn.z);
        float beyond = (1. - field.r) / soft;
        if (beyond < lifeVeinAt) { lifeVeinAt = beyond; lifeVeinPatch = i; lifeVeined = wide / soft * smoothstep(.04, .3, field.g); thick = field.g; outward = away; beside = edge; lively = site.w; }
      }
      if (edge > lifeEdge) { lifeEdge = edge; lifeScab = field.a; lifePatch = i; }
    }
    lifeVeined *= lifeShow;
    if (lifeVeined > 0. && lifeVeinAt < 1.) {
      // The light in it: a thread along the middle of the thicker ones, where nothing has grown over
      // it; a slow pulse runs outward, and it is awake where the rot is eating.
      float thread = exp(-9. * lifeVeinAt * lifeVeinAt) * smoothstep(.1, .5, thick) * lifeVeined * mix(1., smoothstep(.2, .5, lifeScab), smoothstep(0., 1.2, beside));
      float pulse = pow(.5 + .5 * sin(outward * 30. + thick * 3. - lifeTime * lifeWay.z), lifeWay.w), front = exp(-.16 * (beside + .8) * (beside + .8));
      // Its colour drifts along the way, and is whiter where the pulse is.
      vec3 tint = mix(lifeVein, lifeVein.gbr * .3 + lifeTaint * .5, .3 + .3 * sin(outward * 19. + lifeBlotch * 30.)) + pulse * .12;
      lifeGlow = tint * thread * (.05 + .34 * front + .55 * pulse * exp(-max(0., beside) * .1)) * lively;
    }
  }
  // How the torn lip and the veins tilt the ground, close by: the lip stands up and the ground behind
  // it has sunk, and the veins lie under the skin like cords. The way it slopes comes from the field
  // itself: from one pixel to the next the edge would be a cliff.
  vec2 lifeSlope(vec2 at) {
    float rise = smoothstep(-.35, .05, lifeEdge) * (1. - smoothstep(.05, .35, lifeEdge)), fall = smoothstep(.2, .55, lifeEdge) * (1. - smoothstep(.6, 1.3, lifeEdge));
    float lip = .55 * rise - .8 * fall, cord = lifeVeinAt < 1.2 ? 2.2 * lifeVeinAt * max(0., 1. - lifeVeinAt * lifeVeinAt * .7) * lifeVeined : 0.;
    bool torn = abs(lip) > .01;
    if (!torn && cord < .02) return vec2(0.);
    int i = cord < .02 ? lifePatch : lifeVeinPatch;
    vec4 turn = lifeTurn[i];
    vec2 d = at - lifeSite[i].xy;
    mat2 spin = mat2(turn.x, -turn.y, turn.y, turn.x) * (.5 / turn.z);
    vec2 slope = vec2(textureLod(lifeMap, spin * (d + vec2(.07, 0.)) + .5, 0.).rb - textureLod(lifeMap, spin * (d - vec2(.07, 0.)) + .5, 0.).rb);
    vec2 other = vec2(textureLod(lifeMap, spin * (d + vec2(0., .07)) + .5, 0.).rb - textureLod(lifeMap, spin * (d - vec2(0., .07)) + .5, 0.).rb);
    vec2 inward = -vec2(slope.y, other.y) * turn.z / .14, up = vec2(slope.x, other.x);
    return (inward / max(1., length(inward)) * lip * step(.01, abs(lip)) + up / max(.12, length(up)) * cord) * lifeShow;
  }
  // Blotches past this still live, so many metres inside the edge: about half of them where the
  // rot has just arrived, and hardly any deep in the ground round a node that is all but lost.
  float lifeHeld(float edge) { return ${HOLD[0]} + ${HOLD[1]} * max(0., edge); }
  // What the rot does to a surface's colour. relief: its height there, 0 in the hollows to 1.
  vec3 lifeStained(vec3 albedo, float relief, float edge) {
    // The edge follows the tissue: it creeps along the hollows and tears round the scabs. And it goes
    // round what holds out: islands of living tissue are left standing in it.
    edge = min(edge + (.5 - relief) * 1.1 + (lifeScab - .5) * .5, (lifeHeld(edge) - lifeBlotch) * 40. + (.5 - relief) * .5);
    lifeRotten = smoothstep(0., .5, edge) * lifeShow;
    lifeLip = smoothstep(-.12, .1, edge) * (1. - smoothstep(.25, .8, edge)) * lifeShow;
    vec3 own = albedo;
    float light = dot(albedo, vec3(.4, .45, .15));
    // Ahead of it healthy tissue goes stale, then bruises, in blotches.
    float sour = smoothstep(-${AHEAD.toFixed(1)}, -1.6, edge + (relief - .5) * 2.) * lifeShow, sore = smoothstep(-2.4, -.1, edge + (relief - .5) * 1.4) * lifeShow;
    albedo *= mix(vec3(1.), lifeStale, sour);
    albedo = mix(albedo, mix(albedo, vec3(light), .3) * lifeBruise, sore);
    // Inside: what the tissue was, on its ridges, and the bruise in its hollows, yellow where it is
    // young and dark where it is old; darkest in the cracks between the scabs.
    float crack = smoothstep(.55, .95, lifeScab), young = smoothstep(-.09, .05, lifeBlotch + (relief - .5) * .06);
    vec3 rot = lifeDead(own, mix(lifeRot, lifeTaint, young), relief) * (1. - .6 * crack);
    rot += lifeFuzz * light * (1. - smoothstep(.1, .6, lifeScab)) * smoothstep(.3, 1.6, edge);
    vec3 lip = mix(lifeCrust * light, own, .3) * (.45 + 1.1 * relief);
    albedo = mix(albedo, mix(rot, lip, lifeLip * .8), lifeRotten);
    // A vein is a cord in a groove: dark down both sides, the bruise's own colour along its back.
    float groove = smoothstep(.45, .8, lifeVeinAt) * (1. - smoothstep(.9, 1.5, lifeVeinAt)), back = 1. - smoothstep(.2, .75, lifeVeinAt);
    albedo *= 1. - .5 * lifeVeined * groove;
    return mix(albedo, (light * .7 + .01) * (lifeVein * .5 + .3), .45 * back * lifeVeined);
  }
  // Light down in the cracks where the rot is still eating.
  vec3 lifeEmber(float relief) { return lifeVein * lifeWay.y * smoothstep(.8, 1., lifeScab) * (1. - relief) * (1. - relief) * 1.4 * exp(-.35 * (lifeEdge - .9) * (lifeEdge - .9)) * lifeRotten; }
  // The healing front as light on a surface: one thin bright line, sharp in front and gone within a
  // hand's breadth behind it, a breath of its colour on what it is about to reach, and then the tissue
  // glowing in its own colours (vessels most of all) until it has settled. pixel: metres to one.
  vec3 lifeMended(float away, float pixel, float relief, vec3 albedo, float vessels) {
    float behind = lifeWave.z - away + (relief - .5) * .16, soft = .04 + pixel;
    float line = smoothstep(-soft, soft, behind) * exp(-max(0., behind) / (.12 + .4 * pixel)), before = exp(min(0., behind) * 1.1) * (1. - line);
    float after = smoothstep(-.1, 1., behind) * exp(-max(0., behind) * .24);
    vec3 rich = albedo * albedo / (max(albedo.r, max(albedo.g, albedo.b)) + .04);
    return lifeWave.w * (lifeHeal * lifeHeal * line * (.5 + .5 * relief) + albedo * lifeHeal * .3 * before * step(behind, 0.)
      + (rich * vec3(1., .84, .62) * min(2.4, .6 + lifeGrain * .09) + lifeHeal * (.02 + .16 * vessels)) * after);
  }
`;

// The same for whatever stands in it, once per corner: how rotten it is, and the healing light on it.
const CORNER = COMMON + /* glsl */ `
  varying vec2 vLife;
  vec2 lifeCorner(vec3 at) {
    float edge = -9.;
    for (int i = 0; i < LIFE_SITES; i++) {
      if (i >= lifeCount) break;
      vec4 site = lifeSite[i], turn = lifeTurn[i];
      vec2 d = at.xz - site.xy;
      float span = min(turn.z, site.z + turn.z * .3);
      if (dot(d, d) > span * span) continue;
      float here = site.z - textureLod(lifeMap, mat2(turn.x, -turn.y, turn.y, turn.x) * d * (.5 / turn.z) + .5, 3.).b * turn.z;
      if (lifeWave.w > 0. && turn.w > .5) here = min(here, distance(at.xz, lifeWave.xy) - lifeWave.z);
      edge = max(edge, here);
    }
    float heal = 0.;
    if (lifeWave.w > 0.) { float behind = lifeWave.z - distance(at.xz, lifeWave.xy) - max(0., at.y) * .5; heal = lifeWave.w * exp(-behind * behind * .3); }
    // It climbs what it has stood round for a while.
    return vec2(smoothstep(-.3, 1.4, edge - max(0., at.y - .3) * .8) * lifeShow, heal);
  }
`;

// Gives a material the infection of the ground it stands on. Wraps whatever patch it already wears.
const infected = new WeakSet();
export function diseased(material) {
  if (!material?.isMeshStandardMaterial || infected.has(material) || material.userData.shell || material.userData.ground || material.userData.healthy) return material;
  infected.add(material);
  const previous = material.onBeforeCompile, own = Object.hasOwn(material, 'customProgramCacheKey') ? material.customProgramCacheKey : null, plain = String(previous ?? '');
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <emissivemap_fragment>')) return;
    Object.assign(shader.uniforms, LIFE);
    shader.vertexShader = CORNER + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vLife = vec2(0.);
      if (lifeCount > 0 || lifeWave.w > 0.) {
        vec4 lifePlace = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          lifePlace = instanceMatrix * lifePlace;
        #endif
        vLife = lifeCorner((modelMatrix * lifePlace).xyz);
      }`);
    shader.fragmentShader = 'varying vec2 vLife;\n' + DEAD + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, lifeDead(diffuseColor.rgb, lifeRot, .5), vLife.x * .94);
      totalEmissiveRadiance = totalEmissiveRadiance * (1. - .85 * vLife.x) + (lifeHeal * .05 + vec3(1., .84, .62) * diffuseColor.rgb) * vLife.y;`);
  };
  material.customProgramCacheKey = function () { return (own ? own.call(this) : plain) + '|diseased'; };
  material.needsUpdate = true;
  return material;
}
// Everything solid under these roots that no other patch covers. (Glass and jelly keep their own light.)
export function infect(...roots) {
  for (const root of roots) root?.traverse(({ material }) => {
    for (const one of Array.isArray(material) ? material : [material]) {
      if (one && !(one.transparent && !one.userData.rooted) && !(one.transmission > 0)) diseased(one);
    }
  });
}

// ---- Where it is

const TAU = Math.PI * 2;
// The lanes a wave comes down: for every node, the openings it is attacked from.
function lanes(area) {
  const nodes = TISSUE_NODES[area] ?? [];
  if (area === 'junction') return nodes.map((_, i) => [[JUNCTION_INLETS[i ? 'right' : 'left'].x, JUNCTION_INLETS[i ? 'right' : 'left'].z]]);
  if (area === 'heart') return nodes.map(node => { const valve = HEART_VALVES[node.valveIndex]; return [[valve.x, valve.z]]; });
  return ORGAN_MISSIONS[area]?.inlets ?? ENTRANCES;
}

// The patches a wave brings: { x, z, size (its disc's radius), start (metres of the lane behind it) }.
// One at the opening, one halfway in, and where there are few nodes a second opening each.
export function waveSites(area, wave) {
  const nodes = TISSUE_NODES[area] ?? [], routes = lanes(area), room = SITES - nodes.length - 2, sites = [];
  const lay = (lane, opening, share) => {
    const node = nodes[lane], route = routes[lane], [x, z] = route[((wave - 1 + opening) % route.length + route.length) % route.length];
    const length = Math.hypot(x - node.x, z - node.z), ux = (x - node.x) / length, uz = (z - node.z) / length;
    const long = Math.max(1, length - 6);
    if (share === 0) sites.push({ x, z, size: 18, start: 0, long });
    // Short lanes are covered from the opening alone.
    else if (length > 24) sites.push({ x: node.x + ux * 15 - uz * 3, z: node.z + uz * 15 + ux * 3, size: 16, start: length - 26, long });
  };
  for (let i = 0; i < nodes.length; i++) lay(i, 0, 0);
  for (let i = 0; i < nodes.length && sites.length < room; i++) lay(i, 0, 1);
  for (let i = 0; i < nodes.length && sites.length < room; i++) if (routes[i].length > 1) lay(i, 1, 0);
  return sites;
}

// How far from a node the rot has spread at a given integrity (0 to 100).
export const nodeReach = health => health >= 98 ? 0 : 2.6 + 11.4 * Math.min(1, 1 - Math.max(0, health) / 100);

const NODE_SIZE = 18, BOSS_SIZE = 13, BOSS_REACH = 7;
// Seconds the healing front takes to cross the chamber, and how far it has rolled after `t` of them.
const HEALING_TIME = 3.2;
const rolled = t => 7 * t + 9.5 * t * t;

const FIELD_SIZE = LOW_MEMORY ? 512 : 1024;
let field = null;
// Paints the disc ahead in a worker (off-thread.mjs): it takes a third of a second here.
export async function prepareInfection() {
  if (LIFE.lifeMap.value === NO_FIELD) field ??= await offThread('infection', FIELD_SIZE).catch(() => null);
}

export class Infection {
  constructor() {
    this.patches = [];
    this.setArea('artery');
  }

  setArea(area) {
    this.area = area; this.wave = 0; this.peak = 0; this.press = 0; this.healing = null; this.healed = this.cured = false; this.fade = 1; this.room = 0;
    this.nodes = (TISSUE_NODES[area] ?? []).map((node, i) => ({ x: node.x, z: node.z, size: NODE_SIZE, turn: 1.3 + i * 2.4, reach: 0, heat: 0 }));
    this.front = [];
    this.steps = [0, 1].map(i => ({ x: 0, z: 0, size: BOSS_SIZE, turn: i * 2, reach: 0, heat: 0, swept: true, boss: true }));
    this.step = 0;
    const own = diseaseOf(area), set = (name, value) => LIFE[name].value.set(...value);
    set('lifeRot', own.rot); set('lifeTaint', own.taint); set('lifeHeal', own.heal); set('lifeCrust', own.crust); set('lifeBruise', own.bruise); set('lifeStale', own.stale); set('lifeVein', own.vein); set('lifeFuzz', own.fuzz);
    this.healColor = new THREE.Color(...own.heal).getHex();
    LIFE.lifeGrain.value = 1 / (TISSUE_LIGHT[area] ?? TISSUE_LIGHT.artery);
    LIFE.lifeWay.value.set(own.dry, own.ember, own.rate, own.spark);
    this.write();
  }

  // The field is painted when the first arena is dressed, for all of them (nothing to paint on in tests).
  paint(anisotropy = 4) {
    if (LIFE.lifeMap.value !== NO_FIELD) return;
    const size = FIELD_SIZE, map = new THREE.DataTexture(field ?? paintInfection(size), size, size);
    field = null;
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true; map.anisotropy = anisotropy; map.needsUpdate = true;
    LIFE.lifeMap.value = map;
  }

  // Reads how the fight stands. `sim` is the game's own or the state a co-op server sent.
  update(sim, dt, reduceMotion = false) {
    const nodes = sim.nodes ?? [], lost = sim.phase === 'lost', fighting = sim.phase === 'combat' && !sim.tutorial;
    // The last pathogen of a wave is down: the light rolls out from the node nearest the suit.
    const over = fighting && !!sim.outro || sim.phase === 'won';
    if (over && !this.healed && this.wave) {
      this.healed = true;
      const { player } = sim, near = nodes.reduce((best, node) => !best || Math.hypot(node.x - player.x, node.z - player.z) < Math.hypot(best.x - player.x, best.z - player.z) ? node : best, null) ?? player;
      this.healing = { t: 0, x: near.x, z: near.z, final: sim.phase === 'won' || !!sim.outro?.final };
    } else if (!over && fighting) this.healed = this.cured = false;
    if (fighting && sim.wave !== this.wave) {
      this.wave = sim.wave; this.peak = 0;
      this.front = waveSites(this.area, sim.wave).map((site, i) => ({ ...site, turn: i * 1.7 + sim.wave * .9, reach: 0, heat: 0, swept: true }));
    }
    // How much of the wave is still to be fought, of the most there was.
    this.peak = Math.max(this.peak, sim.remaining ?? 0);
    if (!lost) this.press = !fighting || over || !this.peak ? 0 : sim.remaining / this.peak;

    const t = this.healing ? this.healing.t += dt : 0;
    const ease = (site, reach, grow, shrink) => {
      const before = site.reach, gap = reach - before;
      // In at a creep, never faster than a run; out as fast as it is driven.
      site.reach += gap > 0 ? Math.min(gap * Math.min(1, dt * 1.6), grow * dt) : Math.max(gap * Math.min(1, dt * 2.4), -shrink * dt);
      if (site.reach < .05 && !reach) site.reach = 0;
      const lively = Math.min(1, .5 + Math.max(0, site.reach - before) / Math.max(dt, 1e-3) * .4);
      site.heat += (lively - site.heat) * Math.min(1, dt * 1.5);
    };
    const swept = site => this.healing && !reduceMotion && rolled(t) > Math.hypot(site.x - this.healing.x, site.z - this.healing.z) + site.size;
    for (const site of this.front) {
      if (swept(site)) { site.reach = 0; continue; }
      // While the front rolls the rot waits for it; it is what wipes it away.
      if (this.healing) continue;
      ease(site, Math.min(site.size * FULL, Math.max(0, (site.long + 9) * this.press - site.start)), 7, 9);
    }
    for (let i = 0; i < this.nodes.length; i++) {
      const site = this.nodes[i], node = nodes[i];
      const hurt = !node || sim.airway && !node.health ? 100 : node.health;
      site.swept = !!this.healing?.final;
      if (swept(site) && this.healing.final) { site.reach = 0; continue; }
      if (this.healing?.final) continue;
      // (After a victory nothing grows back, however badly a node was hurt.)
      ease(site, this.cured ? 0 : nodeReach(hurt), 5, 9);
    }
    this.underBoss(sim, dt, ease, swept);
    if (this.healing) {
      // Without motion the whole of it simply fades, and what is still hurt fades in again.
      this.fade = reduceMotion ? Math.abs(1 - t / (HEALING_TIME / 2)) : 1;
      const done = t >= HEALING_TIME || !reduceMotion && rolled(t) > 210;
      if (done || reduceMotion && t >= HEALING_TIME / 2) {
        for (const site of [...this.front, ...this.steps, ...this.healing.final ? this.nodes : []]) site.reach = 0;
        this.cured = this.healing.final;
      }
      if (done) { this.healing = null; this.fade = 1; }
    }
    const worst = nodes.reduce((sum, node) => sum + 1 - Math.max(0, Math.min(1, node.health / 100)), 0) / Math.max(1, nodes.length);
    this.room += ((over ? 0 : Math.max(worst, this.press * .22)) - this.room) * Math.min(1, dt * .8);
    LIFE.lifeTime.value = reduceMotion ? 0 : (LIFE.lifeTime.value + dt) % 3600;
    this.write(reduceMotion);
  }

  // How rotten the ground is at a place, 0 to 1, but for the raggedness of its edge.
  rottenAt(x, z) {
    let most = 0;
    for (const list of [this.nodes, this.front, this.steps]) for (const site of list)
      if (site.reach > .05) most = Math.max(most, (site.reach - Math.hypot(x - site.x, z - site.z) + .5) / 2.5);
    return Math.min(1, most) * this.fade;
  }
  // The front shakes droplets off the tissue it frees, where it passes near the eye: `lift(x, z)` for each.
  shed(eye, dt, random, lift) {
    const { healing } = this;
    if (!healing || !LIFE.lifeWave.value.w) return;
    const front = rolled(healing.t), away = Math.hypot(eye.x - healing.x, eye.z - healing.z);
    if (front < 2 || Math.abs(away - front) > 15) return;
    this.drops = Math.min(6, (this.drops ?? 0) + dt * 60);
    const toward = Math.atan2(eye.x - healing.x, eye.z - healing.z), wide = Math.min(Math.PI, 13 / front);
    for (; this.drops >= 1; this.drops--) {
      const way = toward + (random() * 2 - 1) * wide;
      lift(healing.x + Math.sin(way) * front, healing.z + Math.cos(way) * front);
    }
  }

  // A boss leaves dead ground where it stands. It moves on, so there are two patches: a new one grows
  // under its feet while the one it left closes.
  underBoss(sim, dt, ease, swept) {
    // (One still on its way in has not touched the ground: the rot spreads from the hole it makes.)
    const boss = sim.enemies?.find(enemy => enemy.boss && enemy.health > 0 && !(enemy.arrival != null && enemy.hidden));
    let under = this.steps[this.step];
    if (boss && !this.healing) {
      if (!under.reach || Math.hypot(boss.x - under.x, boss.z - under.z) > 5.5) {
        const next = this.steps[1 - this.step];
        if (!under.reach) Object.assign(under, { x: boss.x, z: boss.z });
        else if (next.reach < 1.5) { Object.assign(next, { x: boss.x, z: boss.z, reach: 0, turn: next.turn + 1.9 }); this.step = 1 - this.step; under = next; }
      }
    }
    for (const site of this.steps) {
      if (swept(site)) site.reach = 0;
      else if (!this.healing) ease(site, boss && site === under ? BOSS_REACH : 0, 6, 5);
    }
  }

  write(reduceMotion = false) {
    let count = 0;
    for (const list of [this.nodes, this.front, this.steps]) for (const site of list) {
      if (site.reach <= .05 || count >= SITES) continue;
      LIFE.lifeSite.value[count].set(site.x, site.z, site.reach, site.heat);
      LIFE.lifeTurn.value[count].set(Math.cos(site.turn), Math.sin(site.turn), site.size, site.swept ? 1 : 0);
      count++;
    }
    LIFE.lifeCount.value = count;
    const { healing } = this;
    if (healing && !reduceMotion) LIFE.lifeWave.value.set(healing.x, healing.z, rolled(healing.t), Math.min(1, healing.t * 4) * Math.min(1, (HEALING_TIME - healing.t) * 1.6));
    else LIFE.lifeWave.value.set(0, 0, 0, 0);
    LIFE.lifeShow.value = this.fade;
    LIFE.lifeRoom.value = this.room * this.fade;
  }

  // The colour a node's own tissue is dying toward.
  deaden(color, hurt) {
    const [r, g, b] = diseaseOf(this.area).rot, light = (color.r * .4 + color.g * .45 + color.b * .15) * .9;
    return color.setRGB(color.r + (light * r - color.r) * hurt, color.g + (light * g - color.g) * hurt, color.b + (light * b - color.b) * hurt);
  }

  // Straight to where it is heading: for a fight joined halfway, and for pictures.
  settle(sim, reduceMotion = false) { for (let i = 0; i < 160; i++) this.update(sim, .1, reduceMotion); }
}
