// The cinematic image: the arena is drawn into an HDR target and finished here instead of going
// straight to the screen. Each frame:
//   1. air       at half resolution, from the scene's depth: ambient occlusion in creases, the
//                drifting ground mist and the lamp haze;
//      reflection  at half resolution too: wet ground mirrors what stands on it (High, Ultra);
//      combine   the scene with those brought back to full resolution along depth edges, and the
//                first-person weapon (drawn into its own target so it never picks up mist);
//   2. halve     the picture at half size, which feeds both the lens blur of a staged shot
//                (High, Ultra; in play only a trace of this copy is mixed into the farthest
//                scenery) and the bloom: a soft-knee cut, then a chain of smaller copies and back up
//                (13-tap down, tent up), so glows spread naturally around lit tissue, muzzle
//                flashes and hazards;
//   3. finish    edge antialiasing, lens blur, bloom, a gentle chromatic fringe toward the edges,
//                the arena's tint, a shoulder that keeps the colour of highlights, the arena's
//                contrast, ACES tone mapping at the renderer's exposure times the arena's, then the
//                rest of its grade (lift, gain, saturation, split tone), vignette and fine film
//                grain, written in sRGB.
// Medium and above use it; Low draws straight to the screen as before.
//
// Reads per pixel are what this costs: about 25 on High (33 before occlusion, mist and bloom were
// reworked), counting half-size passes as a quarter.
//
// Every texture read below names its mip level (textureLod, texelFetch). None of these targets has
// mips, so the picture is the same, but it matters a great deal for speed on Windows: a plain
// texture2D works out its mip from the neighbouring pixels, so Direct3D's compiler must run it on
// every pixel and flattens the branches and loops around it. With texture2D the reflection march
// ran for the whole screen, even with reflections switched off: 5.4 ms of a 10.7 ms frame on an
// RTX 4060 at 1080p, 1.8 ms without.
import { presets } from './graphics-presets.mjs';
import * as THREE from './vendor/three.module.js';

const FLOOR = /* glsl */ `
  float floorH(vec2 p) {
    return .115 * sin(p.x * .67 + p.y * .16) * cos(p.y * .46) + .075 * cos(p.y * .98 - p.x * .24) + .035 * sin(p.x * 2.8 + p.y * 1.7);
  }
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
    return mix(mix(hash12(i), hash12(i + vec2(1., 0.)), u.x), mix(hash12(i + vec2(0., 1.)), hash12(i + vec2(1., 1.)), u.x), u.y);
  }
`;

// Positions from the depth buffer. View space: x right, y up, the camera looks down -z.
const VIEW = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 cameraWorld;
  uniform vec2 resolution, frustum;
  uniform vec3 cameraPos;
  uniform float cameraNear, cameraFar;
  float viewDepth(float d) { return cameraNear * cameraFar / (cameraFar - d * (cameraFar - cameraNear)); }
  vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2. - 1.) * frustum * z, -z); }
  vec3 viewAt(vec2 uv) { return viewPos(uv, viewDepth(textureLod(tDepth, uv, 0.).x)); }
`;

// The scene and weapon are drawn to half-float targets, which overflow to infinity past ~65000. A
// pixel that did (a mirror-smooth highlight), or a NaN, would come out of tone mapping black with
// a bloom halo around it, so everything read from them is made finite first.
const FINITE = /* glsl */ `
  vec3 finite(vec3 c) { return any(isnan(c)) || any(isinf(c)) ? vec3(0.) : min(c, vec3(256.)); }
`;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

// Each arena's look. Exposure, tint and gain are multipliers; mist is in metres. Exposure and
// contrast (a power curve through middle grey, applied to the scene's light before the film curve)
// set how deep the shadows sit; lift and the split tones only colour them, and need to stay tiny:
// .003 is already a visible haze over the darkest tissue.
const BASE = {
  exposure: 1, bloom: .7, threshold: .7, knee: .4, saturation: 1.08, contrast: 1.25, tint: [1, 1, 1], lift: [0, 0, 0], gain: [1, 1, 1],
  // Split toning: added to the shadows (cool) and highlights (warm) after tone mapping.
  shadowTone: [0, .0016, .0044], highlightTone: [.012, .006, -.008],
  // The hue deep shadow turns to, at the brightness it already has, and how far it goes (0: not at
  // all). Unlike the split tone it adds no light, so black stays black.
  shade: [1, 1, 1, 0],
  ao: .65, dof: 7, focusFar: 13, lampHaze: .35, reflect: .7, reflectTint: [.9, .82, .82], vignette: .3, aberration: .00014, grain: .03, mist: [.55, .32, .3], mistDensity: 0.005, mistHeight: 1.1, mistReach: 45,
};
export const LOOKS = Object.freeze({
  // The bloodstream: crimson light in violet-black depths. Their mist is dim, so it veils without
  // whitening, and their deep shadow turns violet.
  artery: { ...BASE, exposure: 1.05, saturation: 1, contrast: 1.45, tint: [.99, .99, 1], lift: [.001, .001, .002], gain: [1.04, .98, .96], shade: [.45, .2, .8, .6], mist: [.2, .08, .17], mistDensity: 0.019, lampHaze: .15, shadowTone: [0, .0008, .002] },
  // The darkest: the stent's cyan and the nerves' orange carry the picture.
  junction: { ...BASE, exposure: 1.02, saturation: 1.02, contrast: 1.45, tint: [.98, .99, 1], lift: [.001, .001, .002], shade: [.4, .2, .85, .65], mist: [.14, .07, .18], mistDensity: 0.016, lampHaze: .12, shadowTone: [0, .0008, .002] },
  // A burgundy cathedral: wine where the artery is crimson.
  heart: { ...BASE, exposure: 1.05, bloom: .62, saturation: 1, contrast: 1.45, tint: [.97, .98, 1.14], lift: [.0015, .0005, .0015], gain: [1.02, .95, 1.02], shade: [.5, .2, .6, .6], mist: [.17, .055, .12], mistDensity: 0.019, lampHaze: .15, shadowTone: [0, .0008, .0016] },
  // Airy rose with cool breath in it: a pale floor under a warm lamp, and blue air in the depths.
  lungs: { ...BASE, exposure: 1.05, bloom: .55, saturation: .98, contrast: 1.66, tint: [1.02, .99, 1], lift: [0, 0, .002], gain: [.967, .953, .972], shade: [.35, .42, .9, .5], mist: [.22, .33, .5], mistDensity: .01, mistHeight: 1.7, mistReach: 36, lampHaze: .22, shadowTone: [0, .001, .003], highlightTone: [.02, .01, -.004] },
  // Bile: a golden floor under amber light, red walls, and olive dark behind them.
  stomach: { ...BASE, exposure: 1.02, saturation: .92, contrast: 1.6, tint: [1, 1.02, .9], lift: [.001, .001, 0], gain: [.967, .967, .913], shade: [.45, .5, .1, .5], mist: [.3, .28, .08], mistDensity: .013, lampHaze: .25, shadowTone: [.0002, .0014, 0] },
  // Coral in the light, plum between the villi.
  intestines: { ...BASE, exposure: 1.04, saturation: .9, contrast: 1.62, tint: [1, 1.03, 1], lift: [.001, .0005, .001], gain: [.967, .953, .962], shade: [.5, .15, .75, .5], mist: [.34, .16, .42], mistDensity: .011, lampHaze: .22, shadowTone: [0, .0008, .002] },
  // Copper ground, murky olive behind it, and mint lights.
  colon: { ...BASE, exposure: 1.05, saturation: .96, contrast: 1.62, tint: [1, 1.02, .93], lift: [.001, .001, 0], gain: [.962, .962, .913], shade: [.3, .5, .25, .5], mist: [.2, .25, .09], mistDensity: .012, lampHaze: .25, shadowTone: [.0002, .0012, .0004] },
  // Navy and ivory: a pale floor under warm light in a night-blue chamber.
  lymph: { ...BASE, exposure: 1, saturation: 1.02, contrast: 1.45, tint: [.97, 1, 1.04], lift: [0, 0, .0015], gain: [1, 1, 1.02], mist: [.12, .18, .36], mistDensity: .013, mistHeight: 1.6, lampHaze: .25, shadowTone: [0, .0006, .004], highlightTone: [.014, .007, -.01] },
  // Cold teal and slate: a deep-sea cave with one pale pool of light.
  ear: { ...BASE, exposure: .9, saturation: 1.08, contrast: 1.5, tint: [.92, 1.02, 1.04], lift: [0, .0005, .001], gain: [.98, 1.01, .92], mist: [.09, .22, .28], mistDensity: .013, lampHaze: .25, shadowTone: [0, .0014, .003], highlightTone: [.014, .007, -.01] },
  // Deep violet and blue, lit warm: the floor is the bright stage, the far side sinks into night.
  brain: { ...BASE, exposure: 1.05, contrast: 1.45, bloom: .68, saturation: 1, tint: [.96, .98, 1.06], lift: [0, 0, .001], gain: [1.02, .98, 1.05], mist: [.14, .15, .4], mistDensity: .012, lampHaze: .25, shadowTone: [0, .0005, .004], highlightTone: [.02, .008, -.012] },
});

// How strongly a stretched picture is sharpened, at most. Past .7 grain and aliased specks stand out.
const CRISP = .6;
// The reflection march: Ultra takes finer steps.
const REFLECTION_STEPS = {
  high: { STEPS: 13, REFINEMENTS: 3, STEP_RATIO: 1.4 },
  ultra: { STEPS: 16, REFINEMENTS: 5, STEP_RATIO: 1.28 },
};

function target(width, height, options = {}) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, ...options,
  });
}

// On the levels with lens blur the scene target's alpha is cleared after the solid things, and what
// the see-through things then write there says how much smoke, glass and sparks stand before what the
// depth buffer knows: the picture gets neither contact shading nor blur behind them. That is wrong
// for a piece that is drawn with them only so its edge can fade into the floor, and for paint, rings
// and pools of light lying on the floor. Such a material goes through here: it draws the same colours,
// but leaves the target's alpha as it found it.
export function leavesCover(material) {
  const own = material.blending === THREE.CustomBlending;
  if (!own) {
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = material.blending === THREE.AdditiveBlending ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  }
  material.blending = THREE.CustomBlending;
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
  return material;
}

// The softness kept in play (High, Ultra): how much, as a blur size in pixels, and from how many
// metres on it begins to come in. Nothing shows of it short of about 40 m.
const TRACE = .9, TRACE_FROM = 26;

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.size = new THREE.Vector2();
    this.clear = new THREE.Color();
    this.reflectionTarget = target(1, 1);
    this.sceneTarget = target(1, 1, { depthBuffer: true });
    this.sceneTarget.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    // Nothing reads the weapon's depth, so it is not resolved out of the multisampled buffer.
    this.weaponTarget = target(1, 1, { depthBuffer: true, resolveDepthBuffer: false });
    this.airTarget = target(1, 1);
    this.hdr = target(1, 1);
    this.blurTarget = target(1, 1);
    this.down = Array.from({ length: 6 }, () => target(1, 1));
    this.up = Array.from({ length: 6 }, () => target(1, 1));
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // One triangle that covers the screen: two would work the pixels along their seam out twice.
    this.quad = new THREE.Mesh(new THREE.BufferGeometry()
      .setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
      .setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2)));
    this.quad.frustumCulled = false;
    this.screen = new THREE.Scene();
    this.screen.add(this.quad);
    this.coverage = new THREE.Mesh(this.quad.geometry, new THREE.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.); }',
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false,
      blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.ZeroFactor,
    }));
    Object.assign(this.coverage, { frustumCulled: false, renderOrder: -1e6, matrixAutoUpdate: false, visible: false, raycast() {} });
    this.look = { ...LOOKS.artery };
    this.width = this.height = 0;
    this.options = {};
    // Set by the World: how much of the reflections and lens blur, and of the contact shading, is
    // shown while a slow card's detail fades, and by how much the canvas is stretched to the screen.
    this.finery = this.contact = this.stretch = 1;
    this.makeMaterials();
    this.setQuality('high');
  }

  setQuality(quality) {
    if (quality === this.quality) return;
    this.quality = quality;
    const preset = presets[quality];
    this.levels = preset.bloom;
    // Low bypasses this pipeline. Let Three release the underlying GPU storage
    // while retaining the descriptors for a later switch back at the same size.
    if (!this.levels) {
      this.coverage.visible = false;
      this.releaseTargets();
      return;
    }
    // Some drivers round a request for two samples up to four. Use single
    // sampling on those devices, and only multisample the weapon on Ultra.
    const gl = this.renderer.getContext();
    const supported = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
    const samples = supported?.includes(preset.samples) ? preset.samples : 0;
    for (const buffer of [this.sceneTarget, this.weaponTarget]) {
      const count = buffer === this.weaponTarget && quality !== 'ultra' ? 0 : samples;
      if (buffer.samples !== count) {
        buffer.dispose();
        buffer.samples = count;
      }
    }
    // With both buffers multisampled every edge is smooth already.
    this.finish.uniforms.smoothEdges.value = !this.weaponTarget.samples || !this.sceneTarget.samples;
    this.air.uniforms.aoSamples.value = quality === 'medium' ? 8 : 12;
    if (quality === 'medium') this.reflectionTarget.dispose();
    else if (this.reflection.defines !== REFLECTION_STEPS[quality]) {
      this.reflection.defines = REFLECTION_STEPS[quality];
      this.reflection.needsUpdate = true;
    }
    this.releaseBloom(this.levels);
  }

  releaseBloom(levels = 0) {
    for (let i = levels; i < this.down.length; i++) this.down[i].dispose();
    // The upsample chain starts one level above the smallest downsample.
    for (let i = Math.max(0, levels - 1); i < this.up.length; i++) this.up[i].dispose();
  }

  makeMaterials() {
    const shader = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({
      uniforms, vertexShader: VERTEX, fragmentShader, defines, depthTest: false, depthWrite: false, toneMapped: false,
    });
    // What the passes that read the scene's depth share: one set of uniforms, filled in once a frame.
    const camera = {
      tDepth: { value: null }, resolution: { value: new THREE.Vector2(1, 1) }, frustum: { value: new THREE.Vector2(1, 1) },
      cameraWorld: { value: new THREE.Matrix4() }, cameraPos: { value: new THREE.Vector3() },
      cameraNear: { value: .1 }, cameraFar: { value: 100 },
    };
    // Occlusion and air, at half resolution: each texel stands for a 2x2 block of the screen and
    // carries the occlusion (r), the mist's cover (g), the lamp haze (b) and one over the depth it
    // was worked out at (a), which is how the combine pass keeps it inside its own surface's edges.
    // (One over depth runs straight across a flat surface, so it can be read between texels.)
    this.air = shader(/* glsl */ `
      ${VIEW}
      uniform int aoSamples;
      uniform float time, mistDensity, mistHeight, mistReach, projectionScale, aspect, aoStrength;
      ${FLOOR}
      void main() {
        ivec2 block = ivec2(gl_FragCoord.xy) * 2;
        vec2 uv = (vec2(block) + .5) / resolution;
        float depth = texelFetch(tDepth, block, 0).x;
        float z = viewDepth(depth);
        vec3 P = viewPos(uv, z);
        float lit = 1.;
        // Ambient occlusion from the depth buffer: whatever rises above this surface's own plane
        // nearby darkens creases, contacts and folds. (Asking only what is nearer to the camera
        // shades every floor and wall seen at a slant.) Fog hides it in the distance.
        if (aoStrength > 0. && z < 45.) {
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          // The surface's normal, from whichever neighbour on each side lies on the same surface.
          vec2 px = 2. / resolution;
          vec3 right = viewAt(uv + vec2(px.x, 0.)) - P, left = P - viewAt(uv - vec2(px.x, 0.));
          vec3 up = viewAt(uv + vec2(0., px.y)) - P, down = P - viewAt(uv - vec2(0., px.y));
          vec3 n = normalize(cross(abs(right.z) < abs(left.z) ? right : left, abs(up.z) < abs(down.z) ? up : down));
          float occlusion = 0.;
          // One spiral: dense close in for contacts, reaching 2 m for overhangs and deep folds.
          for (int i = 0; i < aoSamples; i++) {
            float a = (float(i) + jitter) * 2.39996;
            float f = (float(i) + 1.) / float(aoSamples);
            float r = min(.25, mix(.35, 2.2, f * f) * projectionScale / z) * (.3 + .7 * f);
            vec3 v = viewAt(uv + vec2(cos(a) / aspect, sin(a)) * r) - P;
            float reach = length(v);
            occlusion += max(0., dot(v, n) / (reach + .02) - .08 - .004 * z) * (1. - smoothstep(1.5, 5., reach));
          }
          lit = 1. - min(.85, aoStrength * 3. * occlusion / float(aoSamples)) * (1. - smoothstep(30., 45., z));
        }
        vec3 dir = mat3(cameraWorld) * P;
        float dist = length(dir);
        dir /= max(dist, 1e-4);
        // Ground mist thins out exponentially with height, so what a ray gathers has an exact
        // answer; marching it in a few jittered steps left a woven pattern over everything.
        float reach = min(dist, mistReach);
        float base = exp(-max(0., cameraPos.y - floorH(cameraPos.xz)) / mistHeight);
        float k = dir.y / mistHeight * reach;
        k = abs(k) < .001 ? .001 : k;
        float full = 1. - exp(-k);
        // Its drifting banks, read at three points that each stand for a third of the mist.
        float drift = 0.;
        for (int i = 0; i < 3; i++) {
          vec2 p = cameraPos.xz + dir.xz * (-log(1. - (float(i) + .5) / 3. * full) / k * reach);
          drift += vnoise(p * .085 + vec2(time * .05, time * .03)) * .75 + vnoise(p * .26 - vec2(time * .09, -time * .04)) * .45;
        }
        float mist = 1. - exp(-base * full / k * (.25 + drift / 3.) * reach * mistDensity);
        // The helmet lamp lights the haze it passes through, most strongly close to the visor
        // and along the middle of its cone, so the beam shows in the murk and dies at a wall.
        // Its falloff, 1 / (1 + .045 t^2), also has an exact sum.
        float lampReach = min(dist, 24.);
        float cone = smoothstep(.6, 1., dot(dir, -normalize(cameraWorld[2].xyz)));
        cone *= cone * cone;
        vec3 q = cameraPos + dir * min(lampReach * .5, 3.);
        float haze = (.35 + vnoise(q.xz * .3 + q.y * .2 + vec2(time * .07, -time * .05))) * atan(.2121 * lampReach) / .2121;
        gl_FragColor = vec4(lit, mist, cone * haze * mistDensity, 1. / z);
      }
    `, {
      ...camera,
      aoSamples: { value: 12 }, time: { value: 0 }, mistDensity: { value: 0 }, mistHeight: { value: 1 }, mistReach: { value: 50 },
      projectionScale: { value: 1 }, aspect: { value: 1 }, aoStrength: { value: .6 },
    });
    // Wet ground mirrors what stands above it, also at half resolution. The surface normal comes
    // from the depth buffer, so any floor, puddle or flat shelf reflects (with its own bumps), and
    // the reflected ray is marched through the depth buffer until it passes behind the scene.
    // Fresnel keeps it to grazing angles: strong looking ahead, nearly gone looking down.
    this.reflection = shader(/* glsl */ `
      ${VIEW}
      uniform sampler2D tScene;
      uniform mat4 viewProjection;
      uniform float reflectStrength;
      uniform vec3 reflectTint;
      ${FLOOR}
      ${FINITE}
      vec4 trace() {
        ivec2 block = ivec2(gl_FragCoord.xy) * 2;
        vec2 uv = (vec2(block) + .5) / resolution;
        // Level ground above eye height shows its underside: walls and roof stop here, unread.
        vec3 dir = mat3(cameraWorld) * viewPos(uv, 1.);
        if (dir.y > 0.) return vec4(0.);
        float z = viewDepth(texelFetch(tDepth, block, 0).x);
        if (z > 50.) return vec4(0.);
        // The normal from depth a few pixels either side: smooth across the frame, where
        // screen derivatives change in 2x2 blocks and broke the reflection into tiles.
        vec2 px = 3. / resolution;
        vec3 surfaceN = normalize(mat3(cameraWorld) * cross(viewAt(uv + vec2(px.x, 0.)) - viewAt(uv - vec2(px.x, 0.)),
                                                             viewAt(uv + vec2(0., px.y)) - viewAt(uv - vec2(0., px.y))));
        vec3 world = cameraPos + dir * z;
        vec3 toSurface = normalize(dir);
        float level = smoothstep(.86, .97, surfaceN.y);
        float facing = clamp(dot(-toSurface, surfaceN), 0., 1.);
        // A film of fluid over the tissue: a gentler curve than bare water, so the floor a few
        // metres ahead already mirrors, as it does in a wet street at night.
        float fresnel = .12 + .88 * pow(1. - facing, 3.);
        float wetness = .55 + .45 * vnoise(world.xz * .21 + 3.7);
        float weight = level * fresnel * wetness * reflectStrength * (1. - smoothstep(35., 50., z));
        if (weight < .01) return vec4(0.);
        // A film of fluid levels itself: reflect about the vertical, with a hint of the bumps.
        vec3 reflected = reflect(toSurface, normalize(vec3(surfaceN.x * .2, 1., surfaceN.z * .2)));
        // Interleaved-gradient noise spreads the steps; the combine pass averages it out again.
        float t = .4 + fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * .3;
        for (int i = 0; i < STEPS; i++) {
          vec3 q = world + reflected * t;
          vec4 clip = viewProjection * vec4(q, 1.);
          if (clip.w <= 0.) break;
          uv = clip.xy / clip.w * .5 + .5;
          if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) break;
          float behind = clip.w - viewDepth(textureLod(tDepth, uv, 0.).x);
          // Only once the ray has climbed clear of the bumpy ground it left from.
          if (q.y - world.y > .35 && behind > 0. && behind < .6 + t * .3) {
            // Narrow down between the last step in front and this one behind, so the
            // reflection lands on the surface instead of in coarse stair-stepped bands.
            float near = t / STEP_RATIO, far = t, gap = behind;
            vec2 landed = uv;
            for (int k = 0; k < REFINEMENTS; k++) {
              float mid = (near + far) * .5;
              clip = viewProjection * vec4(world + reflected * mid, 1.);
              uv = clip.xy / clip.w * .5 + .5;
              float over = clip.w - viewDepth(textureLod(tDepth, uv, 0.).x);
              if (over > 0.) { far = mid; gap = over; landed = uv; } else near = mid;
            }
            // Still well behind what it met: the ray passed behind a thin thing, it did not land on it.
            float found = 1. - smoothstep(.1 + far * .015, .25 + far * .04, gap);
            vec2 edge = smoothstep(vec2(0.), vec2(.12), landed) * (1. - smoothstep(vec2(.88), vec2(1.), landed));
            vec3 hit = finite(textureLod(tScene, landed, 0.).rgb);
            // A speck of glowing tissue must not own the whole reflection.
            hit /= 1. + .2 * max(hit.r, max(hit.g, hit.b));
            return vec4(hit * reflectTint, 1.) * (weight * found * edge.x * edge.y * (1. - smoothstep(6., 30., far)));
          }
          t *= STEP_RATIO;
          if (t > 32.) break;
        }
        return vec4(0.);
      }
      void main() { gl_FragColor = trace(); }
    `, {
      ...camera, tScene: { value: null },
      // The march's world-to-clip transform, multiplied once here rather than per step.
      viewProjection: { value: new THREE.Matrix4() },
      reflectStrength: { value: 0 }, reflectTint: { value: new THREE.Vector3(1, 1, 1) },
    }, REFLECTION_STEPS.high);
    this.combine = shader(/* glsl */ `
      ${VIEW}
      uniform sampler2D tScene, tWeapon, tAir, tReflection;
      uniform bool reflections, showWeapon, coverage;
      uniform vec3 mistColor, lampTint;
      uniform float lampHazeStrength, focusFar;
      varying vec2 vUv;
      ${FINITE}
      void main() {
        // The weapon in hand covers a good part of the screen: nothing behind it needs working out.
        vec4 weapon = showWeapon ? textureLod(tWeapon, vUv, 0.) : vec4(0.);
        weapon.rgb = finite(weapon.rgb);
        if (weapon.a >= 1.) {
          gl_FragColor = vec4(weapon.rgb, 0.);
          return;
        }
        vec4 scene = textureLod(tScene, vUv, 0.);
        vec3 color = finite(scene.rgb);
        // How much of this pixel is smoke, sparks or glass, which the depth buffer knows nothing
        // of: it must not take on the occlusion and the blur of the wall behind it.
        float cover = coverage ? clamp(scene.a, 0., 1.) : 0.;
        float z = viewDepth(textureLod(tDepth, vUv, 0.).x);
        // The half-resolution air, occlusion and reflections, from four reads between texels that
        // together take in the 3x3 texels around this pixel (enough to average the dither out),
        // weighted by how near their depth is to this pixel's so none bleeds across an object's edge.
        vec2 low = gl_FragCoord.xy * .5 + .25, lowTexel = 1. / vec2(textureSize(tAir, 0));
        vec3 air = vec3(0.);
        vec4 reflection = vec4(0.);
        // Only what lies below eye height can be ground that mirrors.
        bool mirror = reflections && (mat3(cameraWorld) * viewPos(vUv, 1.)).y < 0.;
        float weights = 0.;
        for (int i = 0; i < 4; i++) {
          vec2 side = vec2(i % 2 == 0 ? -.7 : .7, i < 2 ? -.7 : .7);
          vec4 texel = textureLod(tAir, (low + side) * lowTexel, 0.);
          float off = texel.a * z - 1.;
          float w = 1. / (.0006 + off * off);
          air += texel.rgb * w;
          // Taller than wide, as a wet floor draws its reflections out.
          if (mirror) reflection += textureLod(tReflection, (low + side * vec2(1., 2.6)) * lowTexel, 0.) * w;
          weights += w;
        }
        air /= weights;
        reflection /= weights;
        // Tissue that glows of its own accord is not darkened by its neighbours.
        color *= mix(air.r, 1., max(cover, smoothstep(1., 2.5, max(color.r, max(color.g, color.b)))));
        color = color * (1. - reflection.a) + reflection.rgb;
        color = mix(color, mistColor * (.45 + .55 * min(1., length(color) * 1.5)), air.g * .7);
        color += lampTint * air.b * lampHazeStrength;
        color = color * (1. - weapon.a) + weapon.rgb;
        // Depth of field, for staged shots: the far side of the chamber softens behind the subject.
        // Alpha carries the blur size to the finish pass; the weapon in hand stays sharp.
        float coc = smoothstep(focusFar, focusFar * 2.6, z * length(viewPos(vUv, 1.)));
        gl_FragColor = vec4(color, coc * max(0., 1. - 2. * cover) * (1. - weapon.a)); // half covered already looks near
      }
    `, {
      ...camera,
      showWeapon: { value: true }, reflections: { value: false }, coverage: { value: false },
      tScene: { value: null }, tWeapon: { value: null }, tAir: { value: null }, tReflection: { value: null },
      mistColor: { value: new THREE.Color() }, focusFar: { value: 13 },
      lampTint: { value: new THREE.Vector3(1, .93, .85) }, lampHazeStrength: { value: 0 },
    });
    // The finished picture at half size, with the blur size still in alpha: what the lens blur
    // gathers from, and the bottom step of the bloom.
    this.halve = shader(/* glsl */ `
      uniform sampler2D tInput; uniform vec2 texel;
      varying vec2 vUv;
      void main() {
        vec3 sum = vec3(0.);
        float weights = 0., coc = 0.;
        for (int i = 0; i < 4; i++) {
          vec4 tap = textureLod(tInput, vUv + vec2(i % 2 == 0 ? -1. : 1., i < 2 ? -1. : 1.) * texel, 0.);
          // Each read weighs less the brighter it is, so a pinprick of wet glare cannot outshine a
          // whole lit surface in the average, nor flicker as it slides between pixels.
          float w = 1. / (1. + max(tap.r, max(tap.g, tap.b)));
          sum += tap.rgb * w;
          weights += w;
          coc += tap.a * .25;
        }
        gl_FragColor = vec4(sum / weights, coc);
      }
    `, { tInput: { value: null }, texel: { value: new THREE.Vector2() } });
    // Lens blur at half size: a golden-angle disc gathered from neighbours at least as far out of
    // focus (so sharp foreground never smears into the blurred background behind it). The reads
    // cover the whole disc between them; eight reads of the full picture left gaps, and a bright
    // bubble turned into a ring of eight little copies of itself.
    this.blur = shader(/* glsl */ `
      uniform sampler2D tInput; uniform vec2 texel; uniform float radius;
      varying vec2 vUv;
      void main() {
        vec4 centre = textureLod(tInput, vUv, 0.);
        vec3 sum = centre.rgb;
        float total = 1., coc = centre.a * radius;
        if (coc > .1) for (int i = 0; i < 9; i++) {
          float r = sqrt((float(i) + .5) / 9.) * coc, a = float(i) * 2.39996;
          vec4 tap = textureLod(tInput, vUv + vec2(cos(a), sin(a)) * r * texel, 0.);
          float w = smoothstep(0., 1., (tap.a * radius - r) * 2. + 1.);
          sum += tap.rgb * w;
          total += w;
        }
        gl_FragColor = vec4(sum / total, 1.);
      }
    `, { tInput: { value: null }, texel: { value: new THREE.Vector2() }, radius: { value: 0 } });
    // What of a colour is bright enough to glow: all of it past the threshold, easing in over the
    // knee. Coloured light counts for more than white: glowing tissue, plasma and fire should
    // bloom, the lamp's glare on a wet floor much less. Past a point more light does not glow more,
    // or glare a hundred times brighter than a nerve would drown it.
    // The first step down and the last step up see the half-size picture, and cut it.
    const GLOW = /* glsl */ `
      uniform bool cut; uniform float threshold, knee;
      vec3 glow(vec3 c) {
        if (!cut) return c;
        float peak = max(c.r, max(c.g, c.b)) + 1e-4;
        float bright = peak * (1. - .6 * min(c.r, min(c.g, c.b)) / peak);
        float soft = clamp(bright - threshold + knee, 0., 2. * knee);
        soft = soft * soft / (4. * knee + 1e-4);
        return c * min(max(soft, bright - threshold) / bright, 3. / peak);
      }
    `;
    this.downsample = shader(/* glsl */ `
      uniform sampler2D tInput; uniform vec2 texel;
      varying vec2 vUv;
      ${GLOW}
      vec3 tap(vec2 o) { return glow(textureLod(tInput, vUv + o * texel, 0.).rgb); }
      void main() {
        vec3 a = tap(vec2(-2., -2.)), b = tap(vec2(0., -2.)), c = tap(vec2(2., -2.));
        vec3 d = tap(vec2(-1., -1.)), e = tap(vec2(1., -1.));
        vec3 f = tap(vec2(-2., 0.)), g = tap(vec2(0., 0.)), h = tap(vec2(2., 0.));
        vec3 i = tap(vec2(-1., 1.)), j = tap(vec2(1., 1.));
        vec3 k = tap(vec2(-2., 2.)), l = tap(vec2(0., 2.)), m = tap(vec2(2., 2.));
        vec3 color = (d + e + i + j) * .125 + (a + b + g + f) * .03125 + (b + c + h + g) * .03125 + (f + g + l + k) * .03125 + (g + h + m + l) * .03125;
        gl_FragColor = vec4(color, 1.);
      }
    `, { tInput: { value: null }, texel: { value: new THREE.Vector2() }, cut: { value: false }, threshold: { value: 1 }, knee: { value: .5 } });
    // The glow widens as it climbs back up. Four reads between texels are the same tent that nine
    // reads on them make. Each wider ring is a little warmer: light scattered back through film
    // (and through tissue) comes out red.
    this.upsample = shader(/* glsl */ `
      uniform sampler2D tInput, tBase; uniform vec2 texel;
      varying vec2 vUv;
      ${GLOW}
      vec3 tap(vec2 o) { return textureLod(tInput, vUv + o * texel, 0.).rgb; }
      void main() {
        vec3 wide = tap(vec2(-.5, -.5)) + tap(vec2(.5, -.5)) + tap(vec2(-.5, .5)) + tap(vec2(.5, .5));
        gl_FragColor = vec4(glow(textureLod(tBase, vUv, 0.).rgb) + wide * .25 * vec3(1.06, .97, .92), 1.);
      }
    `, { tInput: { value: null }, tBase: { value: null }, texel: { value: new THREE.Vector2() }, cut: { value: false }, threshold: { value: 1 }, knee: { value: .5 } });
    this.finish = shader(/* glsl */ `
      uniform sampler2D tInput, tBloom, tBlur;
      uniform vec2 resolution;
      uniform bool smoothEdges;
      uniform float crisp;
      uniform float time, exposure, bloom, saturation, contrast, vignette, aberration, grain, rush, focus, dofSize;
      uniform vec3 tint, lift, gain, shadowTone, highlightTone;
      uniform vec4 shade;
      varying vec2 vUv;
      vec3 RRTAndODTFit(vec3 v) {
        vec3 a = v * (v + .0245786) - .000090537;
        vec3 b = v * (.983729 * v + .4329510) + .238081;
        return a / b;
      }
      vec3 aces(vec3 color) {
        const mat3 inputMat = mat3(vec3(.59719, .07600, .02840), vec3(.35458, .90834, .13383), vec3(.04823, .01566, .83777));
        const mat3 outputMat = mat3(vec3(1.60475, -.10208, -.00327), vec3(-.53108, 1.10813, -.07276), vec3(-.07367, -.00605, 1.07602));
        color *= exposure / .6;
        return clamp(outputMat * RRTAndODTFit(inputMat * color), 0., 1.);
      }
      vec3 toSRGB(vec3 c) {
        return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(vec3(.0031308), c));
      }
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      // Roughly how bright a colour will look once finished: edges are judged, and blended, as
      // they will be seen, or one glowing pixel would keep its whole outline jagged.
      float light(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
      float lightAt(vec2 uv) { return light(textureLod(tInput, uv, 0.).rgb); }
      float shown(float l) { return sqrt(l / (l + .35)); }
      float shownAt(vec2 uv) { return shown(lightAt(uv)); }
      // Edge antialiasing after FXAA 3.11 (Timothy Lottes), for the weapon and wherever the scene
      // is not multisampled: find the stair step this pixel sits on, walk along it both ways to
      // see how long it is, and blend across it in proportion. Flat pixels leave after four reads.
      vec3 smoothEdge(vec3 middle) {
        vec2 px = 1. / resolution;
        float m = shown(light(middle));
        float n = shownAt(vUv + vec2(0., px.y)), s = shownAt(vUv - vec2(0., px.y));
        float e = shownAt(vUv + vec2(px.x, 0.)), w = shownAt(vUv - vec2(px.x, 0.));
        float high = max(m, max(max(n, s), max(e, w))), range = high - min(m, min(min(n, s), min(e, w)));
        // A picture drawn smaller than the screen goes soft when it is stretched over it, so it is
        // sharpened against the same four neighbours, by no more than their contrast has room for
        // (after AMD's CAS). At one pixel to one there is nothing to win back.
        float gain = 1.;
        if (crisp > 0.) {
          float low = high - range, room = min(low, 1. - high) / max(max(high, 1. - low), 1e-3);
          float lobe = -crisp * min(.2, .22 * sqrt(max(0., room)));
          float sharp = clamp((m + lobe * (n + s + e + w)) / (1. + 4. * lobe), 0., .995);
          gain = clamp((sharp * sharp / (1. - sharp * sharp)) / max(m * m / (1. - m * m), 1e-4), .4, 2.5);
        }
        if (range < max(.06, high * .16)) return middle * gain;
        float ne = shownAt(vUv + px), sw = shownAt(vUv - px);
        float nw = shownAt(vUv + vec2(-px.x, px.y)), se = shownAt(vUv + vec2(px.x, -px.y));
        bool flat_ = abs(nw + sw - 2. * w) + 2. * abs(n + s - 2. * m) + abs(ne + se - 2. * e)
          >= abs(nw + ne - 2. * n) + 2. * abs(w + e - 2. * m) + abs(sw + se - 2. * s);
        // The two pixels across the edge; the steeper side is the edge itself.
        float ahead = flat_ ? n : e, back = flat_ ? s : w;
        bool toAhead = abs(ahead - m) >= abs(back - m);
        float far = toAhead ? ahead : back;
        vec2 across = (flat_ ? vec2(0., px.y) : vec2(px.x, 0.)) * (toAhead ? 1. : -1.);
        vec2 along = flat_ ? vec2(px.x, 0.) : vec2(0., px.y);
        // The walk reads between the two rows, which averages their light, so it is measured in
        // light as well: judged as shown, a glowing line would end the walk at random and bead.
        float near = light(middle), over = .35 * far * far / (1. - far * far);
        float level = .5 * (near + over), steep = .25 * abs(over - near);
        vec2 seam = vUv + across * .5;
        float left = 0., right = 0., endLeft = 0., endRight = 0.;
        bool doneLeft = false, doneRight = false;
        for (int i = 0; i < 6; i++) {
          float stride = i < 3 ? 1. : i < 5 ? 2. : 4.;
          if (!doneLeft) { left += stride; endLeft = lightAt(seam - along * left) - level; doneLeft = abs(endLeft) >= steep; }
          if (!doneRight) { right += stride; endRight = lightAt(seam + along * right) - level; doneRight = abs(endRight) >= steep; }
          if (doneLeft && doneRight) break;
        }
        bool nearLeft = left < right;
        // Only the half of the step whose far end turns away from this pixel is blended.
        float shift = (nearLeft ? endLeft : endRight) < 0. == near < level ? 0. : .5 - min(left, right) / (left + right);
        // Single bright or dark pixels and hairlines, softened a little by their neighbourhood.
        float speck = clamp(abs((2. * (n + s + e + w) + ne + nw + se + sw) / 12. - m) / range, 0., 1.);
        speck = speck * speck * (3. - 2. * speck);
        shift = max(shift, speck * speck * .5);
        vec3 other = textureLod(tInput, vUv + across, 0.).rgb;
        float a = (1. - shift) / (1. + max(middle.r, max(middle.g, middle.b))), b = shift / (1. + max(other.r, max(other.g, other.b)));
        vec3 smoothed = (middle * a + other * b) / (a + b);
        // A stair step that has just been blended away is not cut back out of the picture.
        return crisp > 0. ? smoothed * mix(gain, 1., min(1., shift * 2.)) : smoothed;
      }
      void main() {
        vec2 centered = vUv - .5;
        float edge = dot(centered, centered);
        vec4 centre = textureLod(tInput, vUv, 0.);
        vec3 color = centre.rgb;
        // Out of focus, the half-size blur; in focus, clean edges.
        float coc = centre.a * dofSize;
        if (smoothEdges && coc < 1.5) color = smoothEdge(color);
        if (coc > .25) color = mix(color, textureLod(tBlur, vUv, 0.).rgb, smoothstep(.25, 1.5, coc));
        // A faint lens fringe in the outer part of the frame. The middle, where it would be a
        // fraction of a pixel, and whatever is out of focus are left alone and cost nothing.
        float fringe = coc < .5 ? max(0., edge - .1) * aberration * 50. : 0.;
        if (fringe > 0.) {
          color.r += textureLod(tInput, vUv - centered * fringe, 0.).r - centre.r;
          color.b += textureLod(tInput, vUv + centered * fringe, 0.).b - centre.b;
          color = max(color, 0.);
        }
        // A dash smears the frame outward from the centre: a short radial blur that spares the middle.
        if (rush > .001) {
          vec3 streak = color;
          float reach = rush * .055 * smoothstep(.02, .3, edge);
          for (int i = 1; i <= 6; i++) streak += textureLod(tInput, vUv - centered * reach * float(i) / 6., 0.).rgb;
          color = streak / 7.;
        }
        if (bloom != 0.) color += textureLod(tBloom, vUv, 0.).rgb * bloom;
        color *= tint;
        // A film shoulder on the brightest channel, so hue survives: ground lit by a blast keeps its
        // colour and ripples, and only the hottest cores burn out towards white.
        float peak = max(color.r, max(color.g, color.b)), over = max(0., peak - .4);
        float held = min(peak, .4) + over / (1. + over / 2.2);
        color = mix(color * (held / max(peak, 1e-4)), vec3(held), .35 * smoothstep(1.2, 2.6, held));
        // Contrast turns on middle grey along a power curve: shadows deepen towards black without
        // ever being cut off at it. Above grey it is gentler, so wet, lamp-lit ground keeps its
        // texture on the way to the film curve's shoulder.
        color = .12 * pow(color / .12, 1. + (contrast - 1.) * mix(vec3(1.), vec3(.4), step(.12, color)));
        color = aces(color);
        color = lift + color * (gain - lift);
        float luma = dot(color, vec3(.2126, .7152, .0722));
        color = max(mix(vec3(luma), color, saturation), 0.);
        // Red tissue stays red however dimly it is lit, and a chamber of one hue reads as flat: its
        // deep shadow turns to the arena's second hue instead.
        color = mix(color, luma * shade.rgb, shade.a * (1. - smoothstep(0., .025, luma)));
        // Cool shadows and warm highlights keep a one-hue arena from collapsing into a single tone.
        color += shadowTone * (1. - smoothstep(0., .45, luma)) + highlightTone * smoothstep(.55, 1., luma);
        // A dodged hit: the world drains toward cold steel for a moment, the centre stays sharp.
        color = mix(color, vec3(luma) * vec3(.82, .96, 1.12), focus * .7 * smoothstep(.0, .25, edge));
        color *= 1. - (vignette + focus * .35) * smoothstep(.12, .62, edge * 1.6);
        color = clamp(color, 0., 1.);
        vec3 display = toSRGB(color);
        // Grain sits in the mid-tones, as in film; in the dark just enough stays to hide banding.
        display += (hash(gl_FragCoord.xy + fract(time * 37.) * 311.) - .5) * grain * (.4 + .6 * smoothstep(0., .2, luma));
        gl_FragColor = vec4(display, 1.);
      }
    `, {
      tInput: { value: null }, tBloom: { value: null }, tBlur: { value: null }, resolution: { value: new THREE.Vector2() },
      time: { value: 0 }, exposure: { value: 1 }, bloom: { value: .5 }, saturation: { value: 1 }, contrast: { value: 1 },
      smoothEdges: { value: true }, crisp: { value: 0 }, vignette: { value: .3 }, aberration: { value: 0 }, grain: { value: 0 }, rush: { value: 0 }, focus: { value: 0 }, dofSize: { value: 0 },
      tint: { value: new THREE.Vector3(1, 1, 1) }, lift: { value: new THREE.Vector3() }, gain: { value: new THREE.Vector3(1, 1, 1) },
      shadowTone: { value: new THREE.Vector3() }, highlightTone: { value: new THREE.Vector3() }, shade: { value: new THREE.Vector4() },
    });
  }

  setArea(area) {
    this.look = { ...(LOOKS[area] ?? LOOKS.artery) };
  }

  setSize(width, height) {
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.sceneTarget.setSize(width, height);
    this.weaponTarget.setSize(width, height);
    this.reflectionTarget.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.airTarget.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.hdr.setSize(width, height);
    this.blurTarget.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    let w = width, h = height;
    for (let i = 0; i < this.down.length; i++) {
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
      this.down[i].setSize(w, h);
      this.up[i].setSize(w, h);
    }
  }

  pass(material, output) {
    this.quad.material = material;
    this.renderer.setRenderTarget(output);
    this.renderer.render(this.screen, this.camera);
  }

  // Draws the arena and weapon through the pipeline to the screen.
  render(scene, camera, weaponScene, weaponCamera, time, reduceMotion) {
    const { renderer } = this;
    const size = renderer.getDrawingBufferSize(this.size);
    this.setSize(size.x, size.y);
    const look = this.look;
    const options = this.options;
    const lensBlur = this.quality !== 'medium' && options.dof !== false;
    // The lens blur needs to know where smoke, sparks and glass cover the picture. The depth
    // buffer cannot tell, but the scene's alpha can: a triangle drawn between the solid and the
    // see-through objects clears it, and whatever blends over it adds it back.
    if (this.coverage.parent !== scene) scene.add(this.coverage);
    this.coverage.visible = lensBlur;
    const autoClear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(this.sceneTarget);
    renderer.render(scene, camera);
    // The weapon: its own target, cleared transparent, so it is laid over the misted arena.
    if (weaponScene.visible) {
      const clear = renderer.getClearColor(this.clear);
      const alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(this.weaponTarget);
      renderer.render(weaponScene, weaponCamera);
      renderer.setClearColor(clear, alpha);
    }

    // Shared by the air, reflection and combine passes.
    const air = this.air.uniforms;
    air.tDepth.value = this.sceneTarget.depthTexture;
    air.resolution.value.set(this.width, this.height);
    const lens = camera.projectionMatrixInverse.elements;
    air.frustum.value.set(lens[0], lens[5]);
    air.cameraWorld.value.copy(camera.matrixWorld);
    camera.getWorldPosition(air.cameraPos.value);
    air.cameraNear.value = camera.near;
    air.cameraFar.value = camera.far;
    air.time.value = reduceMotion ? 0 : time;
    air.mistDensity.value = look.mistDensity;
    air.mistHeight.value = look.mistHeight;
    air.mistReach.value = look.mistReach;
    air.projectionScale.value = camera.projectionMatrix.elements[5] * .5;
    air.aspect.value = camera.aspect;
    air.aoStrength.value = options.ao === false ? 0 : look.ao * this.contact;
    this.pass(this.air, this.airTarget);

    const reflect = this.quality === 'medium' || options.reflections === false ? 0 : (look.reflect ?? 0) * this.finery;
    const combine = this.combine.uniforms;
    if (reflect > 0) {
      const mirror = this.reflection.uniforms;
      mirror.tScene.value = this.sceneTarget.texture;
      mirror.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      mirror.reflectStrength.value = reflect;
      mirror.reflectTint.value.set(...(look.reflectTint ?? [1, 1, 1]));
      this.pass(this.reflection, this.reflectionTarget);
    } else if (combine.tReflection.value) this.reflectionTarget.dispose();
    combine.reflections.value = reflect > 0;
    combine.tReflection.value = reflect > 0 ? this.reflectionTarget.texture : null;
    combine.tScene.value = this.sceneTarget.texture;
    combine.showWeapon.value = weaponScene.visible;
    combine.tWeapon.value = weaponScene.visible ? this.weaponTarget.texture : null;
    combine.tAir.value = this.airTarget.texture;
    combine.mistColor.value.setRGB(...look.mist);
    // `lens` (0 to 1) is raised for a shot that is staged, and brings the soft distance nearer.
    const staged = lensBlur ? this.lens ?? 0 : 0;
    combine.focusFar.value = TRACE_FROM + ((look.focusFar ?? 13) - TRACE_FROM) * staged;
    combine.lampHazeStrength.value = look.lampHaze ?? 0;
    combine.coverage.value = this.coverage.visible;
    // Blur radius in pixels, scaled with the frame so it looks the same at any resolution. In play
    // there is none: the far side of the arena is where the next fight is. Under a quarter of a
    // pixel there is nothing to see.
    let dof = lensBlur ? (look.dof ?? 0) * this.height / 1080 * staged * this.finery : 0;
    if (dof < .25) dof = 0;
    // Its program is built with the first frame, behind the loading screen, not when it is wanted.
    const rehearse = lensBlur && !this.blurReady;
    if (rehearse) this.blurReady = true;
    this.pass(this.combine, this.hdr);

    // With bloom switched off the finish pass adds none of it, so the chain is not run at all.
    const bloom = options.bloom === false ? 0 : look.bloom * 2.8 / this.levels;
    if (bloom || lensBlur) {
      this.halve.uniforms.tInput.value = this.hdr.texture;
      this.halve.uniforms.texel.value.set(1 / this.width, 1 / this.height);
      this.pass(this.halve, this.down[0]);
    }
    if (dof || rehearse) {
      const blur = this.blur.uniforms;
      blur.tInput.value = this.down[0].texture;
      blur.texel.value.set(1 / this.down[0].width, 1 / this.down[0].height);
      blur.radius.value = dof / 2;
      this.pass(this.blur, this.blurTarget);
    }
    if (bloom) this.renderBloom(look);

    const finish = this.finish.uniforms;
    finish.tInput.value = this.hdr.texture;
    // What is switched off gives its targets back, once. (The half-size copy serves both.)
    const unlit = !bloom && finish.tBloom.value;
    if (unlit) this.releaseBloom(lensBlur ? 1 : 0);
    if (!lensBlur && finish.tBlur.value) {
      this.blurTarget.dispose();
      if (!bloom && !unlit) this.down[0].dispose();
    }
    finish.tBloom.value = bloom ? this.up[0].texture : null;
    // In play the farthest scenery takes a little of the half-size copy instead, or fibres thinner
    // than a pixel break into beads that crawl as the view turns. No pass is drawn for it.
    finish.tBlur.value = !lensBlur ? null : dof > TRACE ? this.blurTarget.texture : this.down[0].texture;
    finish.resolution.value.set(this.width, this.height);
    // Nothing at one canvas pixel to one of the screen, all of it at 60 % resolution and below.
    finish.crisp.value = CRISP * Math.min(1, Math.max(0, (1 - 1 / this.stretch) / .4));
    finish.time.value = reduceMotion ? 0 : time;
    finish.exposure.value = renderer.toneMappingExposure * look.exposure;
    finish.bloom.value = bloom;
    finish.saturation.value = look.saturation;
    finish.contrast.value = look.contrast;
    finish.vignette.value = options.vignette === false ? 0 : look.vignette;
    finish.aberration.value = reduceMotion || options.aberration === false ? 0 : look.aberration;
    finish.grain.value = reduceMotion || options.grain === false ? 0 : look.grain;
    finish.rush.value = reduceMotion ? 0 : this.rush ?? 0;
    finish.focus.value = this.focus ?? 0;
    finish.dofSize.value = lensBlur ? Math.max(dof, TRACE * this.finery) : 0;
    finish.tint.value.set(...look.tint);
    finish.lift.value.set(...look.lift);
    finish.gain.value.set(...look.gain);
    finish.shadowTone.value.set(...look.shadowTone);
    finish.highlightTone.value.set(...look.highlightTone);
    const [r, g, b, amount] = look.shade, luma = .2126 * r + .7152 * g + .0722 * b;
    finish.shade.value.set(r / luma, g / luma, b / luma, amount);
    this.pass(this.finish, null);
    renderer.autoClear = autoClear;
  }

  // Down the chain from the half-size picture and back up into up[0].
  renderBloom(look) {
    const down = this.downsample.uniforms, up = this.upsample.uniforms;
    for (const uniforms of [down, up]) {
      uniforms.threshold.value = look.threshold;
      uniforms.knee.value = look.knee;
    }
    for (let i = 1; i < this.levels; i++) {
      const source = this.down[i - 1];
      down.tInput.value = source.texture;
      down.texel.value.set(1 / source.width, 1 / source.height);
      down.cut.value = i === 1;
      this.pass(this.downsample, this.down[i]);
    }
    let previous = this.down[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) {
      up.tInput.value = previous.texture;
      up.tBase.value = this.down[i].texture;
      up.texel.value.set(1 / previous.width, 1 / previous.height);
      up.cut.value = i === 0;
      this.pass(this.upsample, this.up[i]);
      previous = this.up[i];
    }
  }

  releaseTargets() {
    this.finish.uniforms.tBloom.value = this.finish.uniforms.tBlur.value = null;
    this.combine.uniforms.tReflection.value = null;
    this.releaseBloom();
    for (const item of [this.sceneTarget, this.weaponTarget, this.reflectionTarget, this.airTarget, this.hdr, this.blurTarget]) item.dispose();
  }

  dispose() {
    this.releaseTargets();
    this.coverage.removeFromParent();
    this.quad.geometry.dispose();
    for (const material of [this.coverage.material, this.air, this.reflection, this.combine, this.halve, this.blur, this.downsample, this.upsample, this.finish]) material.dispose();
  }
}
