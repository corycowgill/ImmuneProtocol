// The body shows who is winning. Patches of infection spread over the tissue: wet black rot with a
// torn, crusted edge, a bruise running ahead of it, and thin veins that carry a slow pulse outward.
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
import { paintInfection } from './infection-field.mjs';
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

// Each arena's disease. rot: what is left of the tissue's brightness, and its colour. crust: the torn
// lip. bruise and stale: multipliers on healthy tissue just ahead of the edge and further out. vein:
// its light. dry: 0 is wet and glossy, 1 dull. fuzz: pale velvet over the scabs (mould). ember: light
// in the cracks near the edge. rate: how fast the pulse runs; spark: how short and sharp it is.
export const DISEASE = Object.freeze({
  // Sepsis: violet-black, wet, with dark threads under the skin ahead of it.
  artery: { rot: [.5, .25, .44], crust: [.8, .36, .26], bruise: [.5, .24, .62], stale: [.84, .62, .7], vein: [.85, .2, .66], dry: 0, fuzz: [0, 0, 0], ember: .08, rate: 1, spark: 7 },
  junction: { rot: [.42, .24, .5], crust: [.74, .34, .36], bruise: [.46, .24, .66], stale: [.82, .62, .76], vein: [.55, .24, .95], dry: 0, fuzz: [0, 0, 0], ember: .08, rate: 1, spark: 7 },
  heart: { rot: [.5, .24, .34], crust: [.82, .4, .24], bruise: [.48, .24, .52], stale: [.84, .62, .62], vein: [.95, .3, .42], dry: 0, fuzz: [0, 0, 0], ember: .12, rate: 1.4, spark: 5 },
  // Mould: dull grey-green under pale velvet, its threads hardly lit.
  lungs: { rot: [.27, .3, .22], crust: [.72, .7, .5], bruise: [.56, .6, .48], stale: [.9, .92, .7], vein: [.42, .56, .34], dry: 1, fuzz: [.24, .28, .19], ember: 0, rate: .6, spark: 4 },
  // Rot: brown and olive, soft and greasy, with something sour in the cracks.
  stomach: { rot: [.4, .28, .2], crust: [.86, .5, .26], bruise: [.58, .36, .32], stale: [.82, .6, .42], vein: [.95, .36, .06], dry: .1, fuzz: [0, 0, 0], ember: .22, rate: .7, spark: 6 },
  intestines: { rot: [.36, .34, .2], crust: [.8, .58, .32], bruise: [.56, .46, .36], stale: [.96, .86, .5], vein: [.56, .68, .1], dry: 0, fuzz: [0, 0, 0], ember: .18, rate: .8, spark: 6 },
  colon: { rot: [.36, .28, .38], crust: [.76, .56, .44], bruise: [.52, .38, .52], stale: [.86, .76, .62], vein: [.58, .3, .95], dry: .1, fuzz: [0, 0, 0], ember: .15, rate: .7, spark: 6 },
  lymph: { rot: [.36, .32, .26], crust: [.84, .68, .42], bruise: [.62, .52, .46], stale: [.94, .9, .62], vein: [.8, .62, .12], dry: .2, fuzz: [0, 0, 0], ember: .12, rate: .8, spark: 6 },
  // Nerves on fire: charred, cracked, with sparks that race along the threads.
  ear: { rot: [.42, .3, .28], crust: [.9, .54, .4], bruise: [.62, .44, .48], stale: [.92, .78, .68], vein: [1.15, .42, .16], dry: .6, fuzz: [0, 0, 0], ember: .4, rate: 1.8, spark: 14 },
  brain: { rot: [.38, .26, .3], crust: [.9, .5, .4], bruise: [.52, .32, .5], stale: [.84, .64, .72], vein: [1.35, .5, .1], dry: .6, fuzz: [0, 0, 0], ember: .6, rate: 2.6, spark: 22 },
});
const diseaseOf = area => DISEASE[area] ?? DISEASE.artery;
const HEALING = [.5, 1, .74];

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
  lifeRot: { value: new THREE.Vector3() }, lifeCrust: { value: new THREE.Vector3() }, lifeBruise: { value: new THREE.Vector3() }, lifeStale: { value: new THREE.Vector3() },
  lifeVein: { value: new THREE.Vector3() }, lifeFuzz: { value: new THREE.Vector3() }, lifeHeal: { value: new THREE.Vector3(...HEALING) },
  lifeWay: { value: new THREE.Vector4() }, // dry, ember, pulse rate, pulse sharpness
};

const COMMON = /* glsl */ `
  #define LIFE_SITES ${SITES}
  uniform sampler2D lifeMap;
  uniform vec4 lifeSite[LIFE_SITES], lifeTurn[LIFE_SITES], lifeWave;
  uniform int lifeCount;
  uniform float lifeShow;
  uniform vec3 lifeRot, lifeHeal;
`;

// lifeEdge: metres inside the edge of the rot (negative outside it, -9 far from any).
export const LIFE_GLSL = COMMON + /* glsl */ `
  uniform float lifeRoom, lifeTime;
  uniform vec3 lifeCrust, lifeBruise, lifeStale, lifeVein, lifeFuzz;
  uniform vec4 lifeWay;
  float lifeEdge = -9., lifeScab = .5, lifeRotten = 0., lifeLip = 0., lifeThread = 0.;
  vec3 lifeGlow = vec3(0.);
  vec2 lifeLean = vec2(0.); // how the torn edge tilts the ground, close by
  // at: the place on the floor; dx and dy its change over a pixel (taken outside any branch).
  void lifeRead(vec2 at, vec2 dx, vec2 dy, bool sharp) {
    float glow = 0.;
    int nearest = -1;
    for (int i = 0; i < LIFE_SITES; i++) {
      if (i >= lifeCount) break;
      vec4 site = lifeSite[i], turn = lifeTurn[i];
      vec2 d = at - site.xy;
      float span = min(turn.z, site.z + turn.z * .3 + ${AHEAD.toFixed(1)}), far = dot(d, d);
      if (far > span * span) continue;
      mat2 spin = mat2(turn.x, -turn.y, turn.y, turn.x) * (.5 / turn.z);
      vec4 field = sharp ? textureGrad(lifeMap, spin * d + .5, spin * dx, spin * dy)
        : textureLod(lifeMap, spin * d + .5, log2(max(1., (length(dx) + length(dy)) * .28 * float(textureSize(lifeMap, 0).x) / turn.z)));
      float edge = site.z - field.b * turn.z;
      // The healing front takes the rot with it.
      if (lifeWave.w > 0. && turn.w > .5) edge = min(edge, distance(at, lifeWave.xy) - lifeWave.z);
      // The veins: thinner the further they run ahead, gone before the bruise is.
      float ridge = field.r - .5 * smoothstep(-.4, -${AHEAD.toFixed(1)}, edge);
      float line = smoothstep(.03, .24, ridge) * min(1., .2 + ridge * 1.7);
      if (line > 0.) {
        lifeThread = max(lifeThread, line);
        float pulse = pow(.5 + .5 * sin(field.g * 30. - lifeTime * lifeWay.z), lifeWay.w);
        float front = exp(-.16 * (edge + .8) * (edge + .8));
        glow = max(glow, line * (.04 + .42 * front + .6 * pulse * exp(-max(0., edge) * .1)) * site.w);
      }
      if (edge > lifeEdge) { lifeEdge = edge; lifeScab = field.a; nearest = i; }
    }
    // The torn lip stands up and the ground behind it has sunk. The way it slopes comes from the
    // field itself: from one pixel to the next the edge would be a cliff.
    if (sharp && nearest >= 0 && lifeEdge > -.35 && lifeEdge < 1.3) {
      vec4 turn = lifeTurn[nearest];
      vec2 d = at - lifeSite[nearest].xy;
      mat2 spin = mat2(turn.x, -turn.y, turn.y, turn.x) * (.5 / turn.z);
      float east = textureLod(lifeMap, spin * (d + vec2(.12, 0.)) + .5, 1.).b - textureLod(lifeMap, spin * (d - vec2(.12, 0.)) + .5, 1.).b;
      float south = textureLod(lifeMap, spin * (d + vec2(0., .12)) + .5, 1.).b - textureLod(lifeMap, spin * (d - vec2(0., .12)) + .5, 1.).b;
      vec2 inward = -vec2(east, south) * turn.z / .24;
      float rise = smoothstep(-.35, .05, lifeEdge) * (1. - smoothstep(.05, .35, lifeEdge)), fall = smoothstep(.2, .55, lifeEdge) * (1. - smoothstep(.6, 1.3, lifeEdge));
      lifeLean = inward / max(1., length(inward)) * (.55 * rise - .8 * fall) * lifeShow;
    }
    lifeGlow = lifeVein * glow * lifeShow;
  }
  // What the rot does to a surface's colour. relief: its height there, 0 in the hollows to 1.
  vec3 lifeStained(vec3 albedo, float relief, float edge) {
    // The edge follows the tissue: it creeps along the hollows and tears round the scabs.
    edge += (.5 - relief) * 1.1 + (lifeScab - .5) * .5;
    lifeRotten = smoothstep(0., .3, edge) * lifeShow;
    lifeLip = smoothstep(-.12, .1, edge) * (1. - smoothstep(.25, .8, edge)) * lifeShow;
    float light = dot(albedo, vec3(.4, .45, .15));
    // Ahead of it healthy tissue goes stale, then bruises, in blotches.
    float sour = smoothstep(-${AHEAD.toFixed(1)}, -1.6, edge + (relief - .5) * 2.) * lifeShow, sore = smoothstep(-2.8, -.1, edge + (relief - .5) * 1.4) * lifeShow;
    albedo *= mix(vec3(1.), lifeStale, sour);
    albedo = mix(albedo, mix(albedo, vec3(light), .35) * lifeBruise, sore);
    // Ahead of the rot the veins are dark threads under the skin, as in a poisoned limb.
    albedo *= 1. - .6 * lifeThread * lifeShow;
    // Inside: what is left of the tissue is dark, darker still in the cracks between the scabs.
    float crack = smoothstep(.55, .95, lifeScab);
    // (Never quite black: where the ground lies has to stay readable.)
    vec3 rot = lifeRot * (mix(vec3(light), albedo, .35) + .014) * (.55 + relief) * (1. - .55 * crack);
    rot += lifeFuzz * light * (1. - smoothstep(.1, .6, lifeScab)) * smoothstep(.3, 1.6, edge);
    vec3 lip = lifeCrust * light * (.5 + 1.2 * relief);
    return mix(albedo, mix(rot, lip, lifeLip), lifeRotten);
  }
  // Light in the cracks where the rot is still eating.
  vec3 lifeEmber() { return lifeVein * lifeWay.y * smoothstep(.72, 1., lifeScab) * exp(-.35 * (lifeEdge - .9) * (lifeEdge - .9)) * lifeRotten; }
  // The healing front as light on a surface: a thin bright line, a breath of colour round it, and behind
  // it the tissue glowing warm in its own colours (vessels most of all) until it has settled.
  vec3 lifeMended(float away, float relief, vec3 albedo, float vessels) {
    float behind = lifeWave.z - away + (relief - .5) * 1.8;
    float line = exp(-behind * behind * 7.), halo = exp(-behind * behind * .35), after = smoothstep(-.4, 1.2, behind) * exp(-max(0., behind) * .13);
    vec3 warm = vec3(1., .8, .52);
    return lifeWave.w * ((warm * .42 + lifeHeal * .26) * line + (warm * albedo * .8 + lifeHeal * .02) * halo + warm * (albedo * 1.1 + .09 * vessels) * after);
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
    shader.fragmentShader = 'varying vec2 vLife;\nuniform vec3 lifeRot, lifeHeal;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, lifeRot * (dot(diffuseColor.rgb, vec3(.4, .45, .15)) + .03) * 1.15, vLife.x * .94);
      totalEmissiveRadiance = totalEmissiveRadiance * (1. - .85 * vLife.x) + (lifeHeal * .12 + vec3(1., .8, .52) * diffuseColor.rgb * 2.4) * vLife.y;`);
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
    set('lifeRot', own.rot); set('lifeCrust', own.crust); set('lifeBruise', own.bruise); set('lifeStale', own.stale); set('lifeVein', own.vein); set('lifeFuzz', own.fuzz);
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
