import * as THREE from './vendor/three.module.js';
import { versionQuery } from './asset-versions.mjs';
import { loadModel } from './asset-loading.mjs';
import { cloneSkinned, createNanonautDisplay } from './nanonaut-view.mjs';
import { buildLodsGently, lodsReady } from './mesh-lod.mjs';
import { rest } from './background-work.mjs';
import { bioTexture, prepareBioTextures } from './bio-textures.mjs';
import { openWounds, WOUND_VERTEX, WOUND_DENT, WOUND_FRAGMENT, WOUND_COLOR, WOUND_ROUGHNESS, WOUND_METALNESS, WOUND_NORMAL, WOUND_EMISSIVE } from './wounds.mjs';

// Photoreal pathogen models. Each one is a 3D scan that tools/enemies/process.py
// refines, retopologises, texture-bakes and animates in Blender
// (dist/assets/enemies/<species>.glb). The mesh is named attack-membrane so the
// renderer's attack glow lights the whole organism through its emissive map.
// Its Idle clip loops the Breathe and SwayA-C morph targets; the renderer
// drives the Clench target from each attack windup. Until a model arrives, or
// if it fails to load, world.mjs shows a plain placeholder.
// `flare`: how far Clench may be driven backwards (1 when not given). Thin parts flared past it turn
// inside out and show the dark or white backs of their skin. `closed`: a body whose skin has a second
// wall inside, drawn from the front only so that wall never shows through. `kin`: the colour its
// outline takes with distance (addPathogenRim), by which a species is known at twenty metres. `hide`:
// a boss's finer skin, close to: the tissue it is made of (bio-textures.mjs), its repeats and strength.
// Only two are better for it; hard, dark or crystal shells looked the same or wrong.
export const ENEMY_MODELS = Object.freeze({
  virus: { kin: 0xff7a55, size: .9, glow: 0x4a160c },
  spore: { kin: 0xc4deff, size: .82, glow: 0x3c1240 },
  // Brightened so its gold body holds up under the arenas' cooler fill and split toning.
  bacillus: { kin: 0xffc83c, size: 1, glow: 0x4a3a0c, brighten: 1.45, flare: .4 },
  splitter: { kin: 0xd65cff, size: 1, glow: 0x5a1a6a, brighten: 1.7 },
  guard: { kin: 0x6cfff0, size: 1.05, glow: 0x0c3434 },
  colony: { kin: 0xc8ff60, size: 1.4, glow: 0x1c2a0c, flare: .2 },
  phage: { kin: 0xb48cff, size: .98, glow: 0x2c1648, flare: .4 },
  // The Grip Phage wears the phage's scan, stained a sickly green with longer, splayed fibres.
  latcher: { kin: 0xb4ff6c, size: .92, glow: 0x1e3a0c, file: 'phage', tint: 0x9fe07a, flare: .4 },
  flagellate: { kin: 0xcfb0ff, size: 1, glow: 0x24103c, flare: .4 },
  blister: { kin: 0xffcaa8, size: .92, glow: 0x461410, flare: .5 },
  filovirus: { kin: 0xff7440, size: 1.2, glow: 0x46100a },
  amoeba: { kin: 0xa79cff, size: 1.12, glow: 0x24204a, flare: .3, closed: true },
  rogue: { kin: 0xff6a5a, size: 1.15, glow: 0x46120e, flare: .5 },
  // Hard-surface medical drone, built and texture-baked in Blender.
  'rogue-bot': { size: 1, glow: 0xffffff },
  // Its eight-legged ground sibling (tools/enemies/build_crawler.py); legs are separate nodes.
  crawler: { size: 1, glow: 0xffffff },
  // A human soldier: a skinned, motion-captured TRELLIS scan (tools/nanonaut/build_nanonaut.py), not
  // a morphing membrane, animated by nanonaut-view.mjs.
  nanonaut: { size: 1, glow: 0xffffff, humanoid: true },
  // The brood nest (field-objectives.mjs) is modelled in Blender by tools/enemies/build_nest.py.
  nest: { size: 1, glow: 0x4a1608 },
  // Level bosses (level-bosses.mjs), sculpted by tools/enemies/build_bosses.py.
  // Bodies whose feet the scan leaves above or below the floor are lifted onto it (in body lengths).
  'boss-thrombus': { size: .87, glow: 0x4a0c0a, lift: .077, flare: .3 },
  'boss-leech': { size: 1, glow: 0x3a2206, flare: .1 },
  'boss-bloom': { size: 1, glow: 0x0c3a30 },
  // Dark and cold against the stomach, which is every shade of red and orange, its tip in the floor.
  'boss-drill': { size: 1, glow: 0x2a1a3a, tint: 0x74688c, lift: -.09 },
  'boss-tapeworm': { size: 1, glow: 0x4a3a18, tint: 0xf0cf9c, flare: .3 },
  'boss-colossus': { hide: ['biofilm', 13, .3], size: 1, glow: 0x343a08, flare: .15 },
  'boss-macrophage': { hide: ['leukocyte', 13, .5], size: 1, glow: 0x34204a, lift: -.06, flare: .3 },
  'boss-screamer': { size: 1, glow: 0x1c2e4a, flare: .3 },
  // The finale's second boss, a war machine built in Blender by tools/enemies/build_nanobot.py.
  'boss-nanobot': { size: 1, glow: 0xffffff },
});

// How a pathogen takes the light, shared by every pathogen material. world.mjs sets the colours per
// arena (setPathogenRim).
//   - The outline burns where the arena's back light comes round the body and all but dies on the
//     other side, as it does on anything lit. (An even pale line round the whole body turned every
//     species into the same chalk drawing.)
//   - Thin edges and spikes let that light through, in the body's own colour deepened.
//   - At 20 m a body is a few dozen pixels of dark red on dark red, so with distance it is raised out
//     of the shade by its own colour and its outline grows, on every side, more than half in its kin's. The
//     colour tells it from the next species; the pale part keeps it lighter than the tissue, which is
//     all that a player who cannot tell red from green has to go by.
const RIM = {
  pathogenRim: { value: new THREE.Color(0x9fd8ff) }, pathogenRimStrength: { value: .9 }, rimShare: { value: .58 },
  backLight: { value: new THREE.Vector3(-.54, .45, -.72) }, backColor: { value: new THREE.Color(0xffbd9e) },
};
// A boss is several times their size: it fills as much of the view at 40 m as they do at 12, so it
// needs far less of a rim, and too much of one turns it to glass.
export const PATHOGEN_RIM = Object.freeze({ range: [4, 18], far: 3.3, lift: [.12, .74], machine: .85, rot: .6, boss: Object.freeze({ strength: .4, size: 3.2 }) });
// `share`: how much of the outline at a distance is the species' own colour. Less where the tissue is
// as warm, or as cold, as half of them.
export function setPathogenRim(color, strength, back = null, share = .58) {
  RIM.rimShare.value = share;
  RIM.pathogenRim.value.setHex(color);
  RIM.pathogenRimStrength.value = strength;
  if (!back) return;
  RIM.backLight.value.copy(back.position).normalize();
  // Its hue more than its tint: a blue lamp through a red body would come out black.
  const { r, g, b } = back.color, grey = .3 * r + .55 * g + .15 * b;
  RIM.backColor.value.setRGB(r, g, b).lerp(WHITE.setRGB(grey, grey, grey), .5).multiplyScalar(Math.min(1.4, back.intensity));
}
const WHITE = new THREE.Color();
// Rot is darker than the tissue it has eaten, and a body's shaded side would sink into it: the outline
// of one that stands there burns brighter. `rot`: 0 to 1 (infection.mjs rottenAt). Not for a boss,
// which kills the ground under it wherever it goes.
export function rimOnRot(material, rot) {
  const body = material?.rimBody;
  if (body && !material.userData.bossRim) body.value.x = (material.userData.kin == null ? PATHOGEN_RIM.machine : 1) * (1 + PATHOGEN_RIM.rot * rot);
}
export function addPathogenRim(material, boss = material?.userData.bossRim) {
  if (!material || material.userData.pathogenRim || !('emissive' in material)) return material;
  material.userData.pathogenRim = true;
  // The attack glow (pathogen-views.mjs), each body's own: light along its outline, so a wind-up
  // reads as a burning edge whatever the body's own colour.
  const attackHeat = material.attackHeat = { value: new THREE.Color(0, 0, 0) };
  // The heat inside it (boss-motion.mjs), seen down its deepest clefts, where no light reaches (the
  // baked occlusion), and through the splits sculpted to its core (the ORM map's spare blue channel).
  const coreHeat = material.coreHeat = { value: new THREE.Color(0, 0, 0) };
  const wounds = openWounds(material);
  material.userData.bossRim = !!boss;
  // Without a kin's colour (machines, bosses) the outline stays the arena's; white hulls need less of it.
  const { kin } = material.userData;
  const rimBody = material.rimBody = { value: new THREE.Vector2(...(boss ? [PATHOGEN_RIM.boss.strength, 1 / PATHOGEN_RIM.boss.size] : [kin == null ? PATHOGEN_RIM.machine : 1, 1])) };
  const rimKin = kin == null ? RIM.pathogenRim : { value: new THREE.Color(kin) };
  const { range, far, lift } = PATHOGEN_RIM;
  // A boss is walked up to, and its scan's finest detail is a hand across.
  const hide = material.userData.hide, skin = material.bossSkin = hide && { bossSkin: { value: bioTexture(hide[0], [1, 1], true) }, bossSkinScale: { value: new THREE.Vector2(hide[1], hide[2]) } };
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, RIM, wounds, skin, { attackHeat, coreHeat, rimBody, rimKin });
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', WOUND_VERTEX + '\nvoid main() {')
      .replace('#include <skinning_vertex>', WOUND_DENT + '\n#include <skinning_vertex>');
    shader.fragmentShader = lean(shader.fragmentShader
      .replace('void main() {', WOUND_FRAGMENT + (hide ? SKIN_FRAGMENT : '') + '\nuniform vec3 pathogenRim, rimKin, attackHeat, coreHeat, backLight, backColor;\nuniform vec2 rimBody;\nuniform float pathogenRimStrength, rimShare;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (hide ? SKIN_COLOR : '') + WOUND_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + (hide ? SKIN_ROUGHNESS : '') + WOUND_ROUGHNESS)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + WOUND_METALNESS)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + (hide ? SKIN_NORMAL : '') + WOUND_NORMAL)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${WOUND_EMISSIVE}
        vec3 rimNormal = normalize(normal), rimUp = viewMatrix[1].xyz;
        float rimFacing = 1. - saturate(dot(rimNormal, normalize(vViewPosition)));
        float rimFar = smoothstep(${range[0].toFixed(1)}, ${range[1].toFixed(1)}, length(vViewPosition) * rimBody.y);
        // Its own hollows are out of the light.
        float rimOpen = 1.;
        #ifdef USE_ROUGHNESSMAP
          rimOpen = smoothstep(.1, .9, texelRoughness.r);
        #endif
        float rimAbove = dot(rimNormal, rimUp);
        float rimLit = smoothstep(-.3, .8, dot(rimNormal, (viewMatrix * vec4(backLight, 0.)).xyz) * .75 + rimAbove * .4) * rimOpen;
        totalEmissiveRadiance += mix(pathogenRim, rimKin, rimFar * rimShare) * pathogenRimStrength * rimBody.x * mix(1., ${far.toFixed(2)}, rimFar) * mix(mix(.07, .5, rimFar), 1.6, rimLit) * rimFacing * rimFacing * rimFacing * (1. - .7 * rawFlesh);
        // Its own colour, deepened by the way through it. Dark shells are raised further than bright
        // ones: an even share would leave the first black and make a lamp of the second.
        float rimMost = max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, .03));
        vec3 rimOwn = max(diffuseColor.rgb, vec3(.012)) * max(diffuseColor.rgb, vec3(.012)) / (rimMost * (.45 + rimMost));
        totalEmissiveRadiance += rimOwn * backColor * rimFacing * rimFacing * (.12 + .7 * rimLit) * mix(1., .5, step(rimBody.x, .5));
        // A shell too dark to have a colour of its own out there takes its kin's; a hole in it stays dark.
        rimOwn = mix(rimOwn, max(rimOwn, rimKin * .3), rimFar * (1. - smoothstep(.02, .3, rimMost)));
        rimOwn *= 1. - .85 * max(rawFlesh, tornLip * .8);
        totalEmissiveRadiance += rimOwn * mix(${lift[0].toFixed(2)}, ${lift[1].toFixed(2)}, rimFar) * (.6 + .4 * rimAbove) * (.35 + .65 * rimOpen);
        totalEmissiveRadiance += attackHeat * (.06 + rimFacing * rimFacing);
        #if defined(USE_ROUGHNESSMAP) && defined(USE_METALNESSMAP)
          float core = max(texelMetalness.b, .8 * smoothstep(.45, .85, 1. - texelRoughness.r));
          totalEmissiveRadiance += coreHeat * core * core;
        #endif`)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n reflectedLight.directDiffuse *= .5 + .5 * rimOpen;'), material);
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|pathogen-rim' + (hide ? '|hide' : '') + spared(material);
  return material;
}

// The pores and wrinkles of a boss's hide: one fetch, gone by 20 m, where it would only sparkle, and
// absent on Low (woundFine). Its raised parts are worn paler and drier.
const SKIN_FRAGMENT = '\nuniform sampler2D bossSkin;\nuniform vec2 bossSkinScale;\n';
const SKIN_COLOR = `
        vec4 hide = vec4(.5);
        if (woundFine > 0. && bossSkinScale.y > 0.) hide = mix(vec4(.5), texture2D(bossSkin, vNormalMapUv * bossSkinScale.x), bossSkinScale.y * (1. - smoothstep(9., 20., length(vViewPosition))));
        diffuseColor.rgb *= .8 + .4 * hide.a;
`;
const SKIN_ROUGHNESS = 'roughnessFactor = clamp(roughnessFactor + (hide.a - .5) * .25, .05, 1.);\n';
const SKIN_NORMAL = 'normal = normalize(normal + tbn * vec3(hide.xy * 2. - 1., 0.));\n';

// What pays for it. A body's roughness, metalness and occlusion are three channels of one picture and
// its glow is its colour, which three.js reads five times over for the two; and of the thirty lamps in
// an arena most are dark, or too far off to reach this body, and still have every highlight worked out.
const samePicture = (a, b) => a === b || a.source === b.source && a.channel === b.channel && a.rotation === b.rotation && a.repeat.equals(b.repeat) && a.offset.equals(b.offset);
const spares = ({ map, emissiveMap, roughnessMap, metalnessMap, aoMap }) => [
  roughnessMap && metalnessMap && samePicture(roughnessMap, metalnessMap) && ['metalnessmap_fragment', 'texture2D( metalnessMap, vMetalnessMapUv )', 'texelRoughness'],
  roughnessMap && aoMap && samePicture(roughnessMap, aoMap) && ['aomap_fragment', 'texture2D( aoMap, vAoMapUv )', 'texelRoughness'],
  map && emissiveMap && samePicture(map, emissiveMap) && ['emissivemap_fragment', 'texture2D( emissiveMap, vEmissiveMapUv )', 'sampledDiffuseColor'],
].filter(Boolean);
const spared = material => spares(material).map(([chunk]) => '|' + chunk).join('');
function lean(fragment, material) {
  for (const [chunk, read, known] of spares(material)) fragment = fragment.replace(`#include <${chunk}>`, THREE.ShaderChunk[chunk].replace(read, known));
  return fragment.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(/(?<!\) )RE_Direct\( directLight/g, 'if ( directLight.visible ) RE_Direct( directLight'));
}

// The Shellback's shield: seven overlapping scutes over exactly the front that turns shots
// (GUARD_FRONT_THRESHOLD in simulation.mjs, a cone of 57 degrees about +Z), so what is covered and
// what is not is plain from any side. One mesh: its skin is also what the dying body sheds.
const SHIELD = { radius: 1.13, ring: .6, scutes: 6 };
export function createGuardCarapace(membraneMaps) {
  // Rings from its middle out, and how far each lies below it: two terraces, as it has grown, and the rim.
  const RINGS = [[0, 0], [.25, .02], [.44, .05], [.49, .12], [.7, .16], [.75, .23], [.94, .29], [1, .36], [1, .36], [.97, .48]], AROUND = 24, EDGE = 7;
  const positions = [], uvs = [], index = [];
  const axis = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), point = new THREE.Vector3();
  const scute = (away, turn, width, height, lift, tip) => {
    // The scute's middle on the sphere, and its keel running outward from the shield's own middle.
    const cos = Math.cos(turn), sin = Math.sin(turn);
    axis.set(Math.sin(away) * cos, Math.sin(away) * sin, Math.cos(away));
    up.set(Math.cos(away) * cos, Math.cos(away) * sin, -Math.sin(away));
    side.crossVectors(up, axis);
    const first = positions.length / 3;
    for (const [r, sunk] of RINGS) {
      for (let k = 0; k < AROUND; k++) {
        const angle = k / AROUND * Math.PI * 2, x = Math.sin(angle), y = Math.cos(angle);
        // A rounded hexagon, drawn out to a blunt point at its outer end.
        const hexagon = 1 - .07 * Math.cos(angle * 6), out = Math.max(0, y) ** 3 * tip;
        const u = r * x * width * hexagon * (1 - out * .5), v = r * y * height * (hexagon + out), d = Math.hypot(u, v);
        // Domed, with a keel down its length, its outer end lifted clear.
        const keel = .055 * Math.max(0, 1 - Math.abs(r * x) / .3) * (1 - r * r);
        const rise = lift + .07 * (1 - r * r) + keel - sunk * .28 + .13 * tip * Math.max(0, r * y) ** 2;
        point.copy(axis).multiplyScalar(Math.cos(d));
        if (d > 0) point.addScaledVector(side, Math.sin(d) * u / d).addScaledVector(up, Math.sin(d) * v / d);
        point.multiplyScalar(SHIELD.radius + rise);
        positions.push(point.x, point.y, point.z);
        uvs.push(.5 + r * x * .16 + away, .5 + r * y * .16 + turn);
      }
    }
    for (let ring = 0; ring < RINGS.length - 1; ring++) {
      if (ring === EDGE) continue; // a hard edge: its normals are not shared
      for (let k = 0; k < AROUND; k++) {
        const a = first + ring * AROUND + k, b = first + ring * AROUND + (k + 1) % AROUND, c = a + AROUND, d = b + AROUND;
        index.push(a, b, c, b, d, c);
      }
    }
  };
  // One reaches out to either side on the level, where the player goes round it.
  for (let i = 0; i < SHIELD.scutes; i++) scute(SHIELD.ring, i / SHIELD.scutes * Math.PI * 2, .345, .32, i % 2 ? .012 : 0, .55);
  scute(0, Math.PI / 2, .4, .4, .075, 0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const plates = new THREE.Mesh(geometry, addPathogenRim(new THREE.MeshPhysicalMaterial({
    ...membraneMaps(57183, [218, 214, 190]), color: 0xb4d6c8, roughness: .56, clearcoat: .35, clearcoatRoughness: .4,
    normalScale: new THREE.Vector2(.5, .5), side: THREE.DoubleSide,
  })));
  const shield = new THREE.Group();
  shield.name = 'guard-carapace';
  shield.add(plates);
  return shield;
}

// Human soldiers wear red and yellow in arenas of red tissue, so they carry their own edge light
// in place of the pathogen rim. Up close it all but vanishes and the suit's baked materials and the
// arena's lights do the work; with distance it strengthens so a soldier can still be picked out.
// near/far: strength at those ends of `range` (metres). lift: the suit's own colour raised out of
// shadow at the far end, where a soldier is only a few pixels tall.
export const HOSTILE_RIM = Object.freeze({ color: 0xffe2b0, near: .1, far: 1.6, range: [7, 22], lift: 1.1 });
const HOSTILE = { hostileRim: { value: new THREE.Color(HOSTILE_RIM.color) } };
export function addHostileRim(material) {
  if (!material || material.userData.hostileRim || !('emissive' in material)) return material;
  material.userData.hostileRim = true;
  const { near, far, range, lift } = HOSTILE_RIM;
  const wounds = openWounds(material);
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, HOSTILE, wounds);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', WOUND_VERTEX + '\nvoid main() {')
      .replace('#include <skinning_vertex>', WOUND_DENT + '\n#include <skinning_vertex>');
    shader.fragmentShader = lean(shader.fragmentShader
      .replace('void main() {', WOUND_FRAGMENT + '\nuniform vec3 hostileRim;\nvoid main() {')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + WOUND_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + WOUND_ROUGHNESS)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + WOUND_METALNESS)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + WOUND_NORMAL)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${WOUND_EMISSIVE}
        // The unmapped normal: the body's outline, not every stitch and buckle of the normal map.
        vec3 hostileNormal = normalize(nonPerturbedNormal);
        float hostileFar = smoothstep(${range[0].toFixed(1)}, ${range[1].toFixed(1)}, length(vViewPosition));
        // A thin edge up close, broader at range.
        float hostileEdge = pow(1. - saturate(dot(hostileNormal, normalize(vViewPosition))), mix(3., 1.7, hostileFar));
        // Lit from above, like the arena, so it falls on shoulders and helmet more than on legs.
        float hostileSky = .6 + .4 * dot(hostileNormal, normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz));
        totalEmissiveRadiance += hostileRim * mix(diffuseColor.rgb, vec3(1.), .25 + .35 * hostileFar)
          * hostileEdge * hostileSky * mix(${near.toFixed(2)}, ${far.toFixed(2)}, hostileFar);
        totalEmissiveRadiance += diffuseColor.rgb * mix(.04, ${lift.toFixed(2)}, hostileFar);`), material);
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|hostile-rim' + spared(material);
  return material;
}

// The medical drones have been inside the host a while: biofilm and dried fluid build up from
// their undersides and run down in streaks, worn wet and glossy, in a colour taken from the arena
// (setMachineGrime). Bounds map the model's own coordinates (often quantized) to a 0..1 box.
const GRIME = { grimeColor: { value: new THREE.Color(0x4a1012) } };
export function setMachineGrime(color) { GRIME.grimeColor.value.setHex(color); }
export function reapplyMachineGrime(clone) {
  const args = clone?.userData.grimeArgs;
  if (!args) return clone;
  clone.userData.machineGrime = false;
  return addMachineGrime(clone, new THREE.Box3(new THREE.Vector3(...args[0]), new THREE.Vector3(...args[1])), args[2]);
}
export function addMachineGrime(material, bounds, amount = 1) {
  if (!material || material.userData.machineGrime) return material;
  material.userData.machineGrime = true;
  // Plain numbers survive Material.clone(), which drops onBeforeCompile (see reapplyMachineGrime).
  material.userData.grimeArgs = [bounds.min.toArray(), bounds.max.toArray(), amount];
  const uniforms = { grimeMin: { value: bounds.min.clone() }, grimeSize: { value: bounds.getSize(new THREE.Vector3()).max(new THREE.Vector3(1e-4, 1e-4, 1e-4)) }, grimeAmount: { value: amount } };
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, GRIME, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vGrimePos;\nvoid main() {')
      .replace('#include <project_vertex>', 'vGrimePos = transformed;\n#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `varying vec3 vGrimePos;
uniform vec3 grimeColor, grimeMin, grimeSize;
uniform float grimeAmount;
float grimeHash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float grimeNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(grimeHash(i), grimeHash(i + vec3(1, 0, 0)), f.x), mix(grimeHash(i + vec3(0, 1, 0)), grimeHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(grimeHash(i + vec3(0, 0, 1)), grimeHash(i + vec3(1, 0, 1)), f.x), mix(grimeHash(i + vec3(0, 1, 1)), grimeHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float grimeFbm(vec3 p) { return grimeNoise(p) * .55 + grimeNoise(p * 2.13) * .3 + grimeNoise(p * 4.37) * .15; }
void main() {`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  vec3 grimeBox = (vGrimePos - grimeMin) / grimeSize;
  float grimeSpread = grimeFbm(grimeBox * 6.);
  float grimeLow = 1. - smoothstep(.0, .42, grimeBox.y + (grimeSpread - .5) * .3);
  float grimeRun = smoothstep(.58, .74, grimeFbm(vec3(grimeBox.x * 14., grimeBox.y * 1.6, grimeBox.z * 14.))) * (1. - smoothstep(.45, .8, grimeBox.y));
  float grimeSpots = smoothstep(.7, .8, grimeFbm(grimeBox * 11. + 3.1)) * .55;
  float grime = clamp(grimeLow * .9 + grimeRun * .7 + grimeSpots, 0., 1.) * grimeAmount;
  diffuseColor.rgb = mix(diffuseColor.rgb, grimeColor * (.5 + .8 * grimeSpread), grime * .85);
  diffuseColor.rgb *= 1. - grimeSpots * .25 * grimeAmount;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, .28, grime * .7);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = mix(metalnessFactor, 0., grime * .8);');
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|machine-grime';
  return material;
}

// glTF clips keyed by the shared morph geometry, so every clone of a template finds its clip.
const clips = new WeakMap();
const loads = new Map();

// The Nanonaut's model: a skinned mesh and its clips. Its suit material keeps its baked PBR maps;
// it gets the soldiers' edge light (addHostileRim) so it reads against the tissue behind it at range.
function prepareHumanoid(type, gltf) {
  const root = new THREE.Group();
  root.name = type;
  gltf.scene.traverse(part => {
    if (!part.isMesh) return;
    part.castShadow = true;
    part.frustumCulled = false; // skinned: its bounds move with the pose
    [part.material].flat().forEach(material => {
      material.emissiveIntensity = 1.8;
      material.envMapIntensity = 1.1;
      addHostileRim(material);
    });
  });
  root.add(gltf.scene);
  root.userData.humanoid = true;
  root.userData.clips = gltf.animations;
  return root;
}

// A placed copy of a template: skinned models need their own skeleton.
export function cloneEnemyModel(template) {
  return template?.userData.humanoid ? cloneSkinned(template) : template.clone();
}

function prepare(type, gltf) {
  if (ENEMY_MODELS[type].humanoid) return prepareHumanoid(type, gltf);
  const { size, glow, brighten = 1, tint, lift = 0, flare = 1, closed, kin, hide } = ENEMY_MODELS[type];
  // gltfpack keeps the named node as a dequantisation wrapper around the mesh,
  // so the name and the clip's track targets move onto the mesh itself.
  const node = gltf.scene.getObjectByName('attack-membrane');
  let mesh = node?.isMesh ? node : null;
  node?.traverse(part => { mesh ??= part.isMesh ? part : null; });
  if (!mesh) throw new Error('The ' + type + ' model has no attack-membrane mesh');
  const meshName = mesh.name;
  if (node !== mesh) node.name = 'attack-membrane-dequantize';
  mesh.name = 'attack-membrane';
  mesh.material.emissive.setHex(glow);
  mesh.material.emissiveIntensity = .7;
  if (closed) mesh.material.side = THREE.FrontSide;
  if (brighten !== 1) mesh.material.color.multiplyScalar(brighten);
  if (tint != null) {
    mesh.material = mesh.material.clone();
    mesh.material.color.multiply(new THREE.Color(tint));
  }
  // The Mega Nano Bot's baked optics, thruster rings and seams glow at full strength too.
  if (type === 'boss-nanobot') mesh.material.emissiveIntensity = 1.3;
  if (type === 'rogue-bot' || type === 'crawler') {
    // HDR optics and telemetry so the red eyes bloom, and grime on body and legs.
    mesh.material.emissiveIntensity = 1.3;
    gltf.scene.traverse(part => {
      if (!part.isMesh) return;
      part.geometry.computeBoundingBox();
      // Legs share the body's box would put them all "low"; they get their own lighter coat.
      [part.material].flat().forEach(material => addMachineGrime(material, part.geometry.boundingBox, part === mesh ? 1 : .55));
    });
  }
  const clip = gltf.animations.find(animation => animation.name === 'Idle') ?? gltf.animations[0];
  for (const track of clip?.tracks ?? []) {
    if (track.name.startsWith(meshName + '.')) track.name = 'attack-membrane' + track.name.slice(meshName.length);
  }
  if (clip && mesh.morphTargetDictionary) clips.set(mesh.geometry, clip);
  const boss = type.startsWith('boss-');
  // The scans carry a full white sheen: a chalky veil over every colour, and a third of the work of
  // each lamp. What it stood for, light caught in the skin at the edges, addPathogenRim does in the
  // body's own colour.
  if (mesh.material.sheen) mesh.material.sheen = 0;
  // Flesh is no metal: a boss's metalness channel holds its heat mask instead (addPathogenRim).
  if (boss && type !== 'boss-nanobot') mesh.material.metalness = 0;
  if (kin != null) mesh.material.userData.kin = kin;
  if (hide) mesh.material.userData.hide = hide;
  gltf.scene.traverse(part => { if (part.isMesh) [part.material].flat().forEach(material => addPathogenRim(material, boss)); });
  const root = new THREE.Group();
  root.name = type + ' pathogen';
  root.userData.flare = flare;
  gltf.scene.scale.setScalar(size);
  gltf.scene.position.y += lift;
  root.add(gltf.scene);
  return root;
}

// A rebuilt model's version makes it a new file to the offline cache (asset-versions.mjs).
export const enemyModelFile = type => {
  const file = ENEMY_MODELS[type].file ?? type;
  return new URL('./assets/enemies/' + file + '.glb' + versionQuery(file), import.meta.url).href;
};

// Resolves to a species' template Group. Throws when its file cannot be fetched, and tries afresh
// the next time it is asked.
export function needEnemyModel(type) {
  if (!loads.has(type)) {
    loads.set(type, loadModel(enemyModelFile(type)).then(async gltf => {
      await lodsReady;
      const parts = [];
      gltf.scene.traverse(part => { if (part.isMesh) parts.push(part); });
      for (const part of parts) await buildLodsGently(part.geometry, rest);
      // Its hide is one of the tissues (addPathogenRim): painted here it would hold the page up.
      if (ENEMY_MODELS[type].hide) await prepareBioTextures();
      return prepare(type, gltf);
    }).catch(error => { loads.delete(type); throw error; }));
  }
  return loads.get(type);
}

// The same, or null when the file is unavailable.
export function loadEnemyModel(type) {
  if (!Object.hasOwn(ENEMY_MODELS, type)) return Promise.resolve(null);
  return needEnemyModel(type).catch(error => {
    console.warn('Could not load the ' + type + ' model', error);
    return null;
  });
}

// Starts the looping idle animation on one placed copy of a template, at a random
// point in the loop. Returns null for models without morph animation.
export function pathogenMotion(model) {
  if (model.userData.humanoid) return createNanonautDisplay(model);
  const mesh = model.getObjectByName('attack-membrane');
  const clip = mesh?.geometry && clips.get(mesh.geometry);
  if (!clip) return null;
  const mixer = new THREE.AnimationMixer(model);
  const action = mixer.clipAction(clip).play();
  action.time = Math.random() * clip.duration;
  return { mixer, influences: mesh.morphTargetInfluences, clench: mesh.morphTargetDictionary.Clench, flare: model.userData.flare ?? 1 };
}

// Advances the idle loop and applies the attack clench (-1 flared to 1 coiled).
export function animatePathogen(motion, dt, clench = 0) {
  if (!motion) return;
  if (motion.humanoid) { motion.update(dt); return; }
  motion.mixer.update(dt * (1 + Math.abs(clench) * 1.6));
  setClench(motion, clench);
}

export function setClench(motion, clench) {
  if (motion?.clench !== undefined) motion.influences[motion.clench] = Math.max(-motion.flare, Math.min(1, clench));
}
