// The cinematic image: the arena is drawn into an HDR target and finished here instead of going
// straight to the screen. Each frame:
//   1. air       at half resolution, from the scene's depth: ambient occlusion in creases, and a
//                short ray marched through the air for the drifting ground mist and lamp haze;
//      combine   the scene (its occlusion and mist brought back to full resolution along depth
//                edges), reflections on wet ground, and the first-person weapon (drawn into its
//                own target so it never picks up mist);
//   2. bloom     a soft-knee bright pass, then a mip chain down and back up (13-tap down, tent
//                up), so glows spread naturally around lit tissue, muzzle flashes and hazards;
//   3. finish    bloom, a gentle chromatic fringe toward the edges, ACES tone mapping at the
//                renderer's exposure, then a per-arena colour grade (tint, lift, gain,
//                saturation, contrast), vignette and fine film grain, written in sRGB.
// Medium and above use it; Low draws straight to the screen as before.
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

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

// Each arena's look. Tint, lift and gain are linear multipliers; mist is in metres.
const BASE = {
  bloom: .7, threshold: .95, knee: .6, saturation: 1.08, contrast: 1.06, tint: [1, 1, 1], lift: [0, 0, 0], gain: [1, 1, 1],
  // Split toning: added to the shadows (cool) and highlights (warm) after tone mapping.
  shadowTone: [0, .008, .022], highlightTone: [.012, .006, -.008],
  ao: .65, dof: 7, focusFar: 30, lampHaze: .35, reflect: .7, reflectTint: [.9, .82, .82], vignette: .3, aberration: .00014, grain: .03, mist: [.55, .32, .3], mistDensity: 0.005, mistHeight: 1.1, mistReach: 45,
};
export const LOOKS = Object.freeze({
  artery: { ...BASE, saturation: .93, contrast: 1.08, tint: [.99, .99, 1], lift: [.006, .006, .012], gain: [1.04, .98, .96], mist: [.55, .25, .25], mistDensity: 0.019, shadowTone: [0, .008, .02] },
  junction: { ...BASE, saturation: .93, contrast: 1.08, tint: [.98, .99, 1], lift: [.006, .005, .012], mist: [.52, .24, .25], mistDensity: 0.016, shadowTone: [0, .008, .02] },
  heart: { ...BASE, bloom: .62, saturation: .95, tint: [1, .99, 1], lift: [.016, .002, .004], gain: [1.04, .95, .94], mist: [.6, .18, .2], mistDensity: 0.019 },
  lungs: { ...BASE, saturation: .98, contrast: 1.07, tint: [1, .99, 1.02], lift: [.004, .003, .008], gain: [1.03, 1.01, 1.03], mist: [.78, .6, .66], mistDensity: 0.012, mistHeight: 1.7, mistReach: 36 },
  stomach: { ...BASE, saturation: .97, tint: [1.03, 1.01, .93], lift: [.01, .008, 0], gain: [1.04, 1.02, .92], mist: [.62, .5, .26], mistDensity: 0.019 },
  intestines: { ...BASE, saturation: .92, tint: [.98, .99, 1.01], lift: [.012, .004, .006], mist: [.72, .4, .38], mistDensity: 0.017 },
  colon: { ...BASE, saturation: .97, tint: [1.02, 1, .92], lift: [.008, .008, 0], gain: [1.02, 1.02, .9], mist: [.5, .44, .26], mistDensity: 0.020, mistHeight: 1.1 },
  lymph: { ...BASE, saturation: 1.04, tint: [.97, .99, 1.05], lift: [.002, .006, .014], gain: [.98, 1, 1.06], mist: [.5, .56, .7], mistDensity: 0.016, mistHeight: 1.6 },
  ear: { ...BASE, tint: [.98, 1, 1.05], lift: [.004, .008, .014], gain: [.98, 1.01, 1.05], mist: [.48, .56, .68], mistDensity: 0.016 },
  brain: { ...BASE, bloom: .68, saturation: 1.1, tint: [1, .96, 1.06], lift: [.01, .002, .02], gain: [1.02, .96, 1.06], mist: [.48, .34, .64], mistDensity: 0.017 },
});

function target(width, height, options = {}) {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, ...options,
  });
}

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
    this.airTarget = target(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.hdr = target(1, 1);
    this.down = Array.from({ length: 6 }, () => target(1, 1));
    this.up = Array.from({ length: 6 }, () => target(1, 1));
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.screen = new THREE.Scene();
    this.screen.add(this.quad);
    this.look = { ...LOOKS.artery };
    this.width = this.height = 0;
    this.options = {};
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
    this.finish.uniforms.blurSamples.value = quality === 'ultra' ? 16 : 8;
    this.air.uniforms.aoSamples.value = quality === 'medium' ? 4 : 8;
    if (quality !== 'high') this.reflectionTarget.dispose();
    this.releaseBloom(this.levels);
  }

  releaseBloom(levels = 0) {
    for (let i = levels; i < this.down.length; i++) this.down[i].dispose();
    // The upsample chain starts one level above the smallest downsample.
    for (let i = Math.max(0, levels - 1); i < this.up.length; i++) this.up[i].dispose();
  }

  makeMaterials() {
    const shader = (fragmentShader, uniforms) => new THREE.ShaderMaterial({
      uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false,
    });
    // Occlusion and air, at half resolution: each texel stands for a 2x2 block of the screen and
    // carries the occlusion (r), the mist's cover (g), the lamp haze (b) and the depth it was
    // worked out at (a), which is how the combine pass keeps it inside its own surface's edges.
    this.air = shader(/* glsl */ `
      uniform int aoSamples;
      uniform sampler2D tDepth;
      uniform mat4 projectionInverse, cameraWorld;
      uniform vec2 resolution;
      uniform vec3 cameraPos;
      uniform float time, mistDensity, mistHeight, mistReach, cameraNear, cameraFar, projectionScale, aspect, aoStrength;
      ${FLOOR}
      float viewDepth(float d) { return cameraNear * cameraFar / (cameraFar - d * (cameraFar - cameraNear)); }
      void main() {
        ivec2 block = ivec2(gl_FragCoord.xy) * 2;
        vec2 uv = (vec2(block) + .5) / resolution;
        float depth = texelFetch(tDepth, block, 0).x;
        float z = viewDepth(depth);
        float lit = 1.;
        // Ambient occlusion from the depth buffer: nearby surfaces in front of this one darken
        // creases, contacts and folds; the range cutoff keeps far objects from haloing.
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        if (aoStrength > 0. && depth < 1.) {
          float radius = .55 * projectionScale / z;
          float occlusion = 0.;
          for (int i = 0; i < aoSamples; i++) {
            float a = (float(i) + jitter) * 2.39996;
            float r = radius * (float(i) + 1.) / float(aoSamples);
            vec2 offset = vec2(cos(a) / aspect, sin(a)) * r;
            float d = viewDepth(textureLod(tDepth, uv + offset, 0.).x);
            float closer = z - d;
            occlusion += smoothstep(.04, .3, closer) * (1. - smoothstep(.9, 1.8, closer));
          }
          // A wider, softer ring: the broad darkness down in big folds, under overhangs and
          // between lobes that the tight ring is too small to see.
          float broad = 0.;
          float wide = 2.4 * projectionScale / z;
          for (int i = 0; i < 6; i++) {
            float a = (float(i) + jitter) * 2.39996 + 1.1;
            float r = wide * (float(i) + 1.5) / 6.;
            float d = viewDepth(textureLod(tDepth, uv + vec2(cos(a) / aspect, sin(a)) * r, 0.).x);
            float closer = z - d;
            broad += smoothstep(.15, 1.2, closer) * (1. - smoothstep(3.5, 7., closer));
          }
          lit = (1. - aoStrength * occlusion / float(aoSamples)) * (1. - aoStrength * .55 * broad / 6.);
        }
        vec4 view = projectionInverse * vec4(uv * 2. - 1., depth * 2. - 1., 1.);
        vec3 ray = (cameraWorld * vec4(view.xyz / view.w, 1.)).xyz - cameraPos;
        float dist = length(ray);
        vec3 dir = ray / max(dist, 1e-4);
        float reach = min(dist, mistReach);
        // The same interleaved-gradient jitter hides the mist march's steps.
        float amount = 0., lampHaze = 0.;
        // The helmet lamp lights the haze it passes through, most strongly close to the visor
        // and along the middle of its cone, so the beam shows in the murk and dies at a wall.
        float lampReach = min(dist, 24.);
        float cone = smoothstep(.6, 1., dot(dir, -normalize(cameraWorld[2].xyz)));
        cone *= cone * cone;
        for (int i = 0; i < 6; i++) {
          vec3 p = cameraPos + dir * ((float(i) + jitter) / 6. * reach);
          float height = max(0., p.y - floorH(p.xz));
          float drift = vnoise(p.xz * .085 + vec2(time * .05, time * .03)) * .75 + vnoise(p.xz * .26 - vec2(time * .09, -time * .04)) * .45;
          amount += exp(-height / mistHeight) * (.25 + drift);
          float t = (float(i) + jitter) / 6. * lampReach;
          vec3 q = cameraPos + dir * t;
          float lampDensity = .35 + vnoise(q.xz * .3 + q.y * .2 + vec2(time * .07, -time * .05));
          lampHaze += lampDensity / (1. + t * t * .045);
        }
        float mist = 1. - exp(-amount * reach / 6. * mistDensity);
        gl_FragColor = vec4(lit, mist, cone * lampHaze * lampReach / 6. * mistDensity, z);
      }
    `, {
      tDepth: { value: null }, resolution: { value: new THREE.Vector2(1, 1) },
      projectionInverse: { value: new THREE.Matrix4() }, cameraWorld: { value: new THREE.Matrix4() },
      cameraPos: { value: new THREE.Vector3() },
      aoSamples: { value: 8 }, time: { value: 0 }, mistDensity: { value: 0 }, mistHeight: { value: 1 }, mistReach: { value: 50 },
      cameraNear: { value: .1 }, cameraFar: { value: 100 }, projectionScale: { value: 1 }, aspect: { value: 1 }, aoStrength: { value: .6 },
    });
    this.combine = shader(/* glsl */ `
      uniform sampler2D tScene, tDepth, tWeapon, tAir;
      uniform mat4 projectionInverse, cameraWorld, viewProjection;
      uniform float reflectStrength;
      uniform vec2 resolution;
      uniform vec3 reflectTint;
      uniform vec3 cameraPos, mistColor, lampTint;
      uniform float lampHazeStrength;
      uniform float cameraNear, cameraFar, focusFar;
      varying vec2 vUv;
      ${FLOOR}
      float viewDepth(float d) { return cameraNear * cameraFar / (cameraFar - d * (cameraFar - cameraNear)); }
      // The scene is drawn to a half-float target, which overflows to infinity past ~65000. A
      // pixel that did (a mirror-smooth highlight), or a NaN, would come out of tone mapping
      // black with a bloom halo around it, so every read of the scene is made finite here.
      vec3 sceneColor(vec2 uv) {
        vec3 c = textureLod(tScene, uv, 0.).rgb;
        if (any(isnan(c)) || any(isinf(c))) return vec3(0.);
        return min(c, vec3(256.));
      }
      vec3 worldAt(vec2 uv) {
        vec4 v = projectionInverse * vec4(uv * 2. - 1., textureLod(tDepth, uv, 0.).x * 2. - 1., 1.);
        return (cameraWorld * vec4(v.xyz / v.w, 1.)).xyz;
      }
      uniform sampler2D tReflection;
      uniform bool halfSize, showWeapon;
      vec4 traceReflection(float depth) {
        // Interleaved-gradient noise, to hide the reflection march's steps.
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        vec3 world = worldAt(vUv);
        // Wet ground mirrors what stands above it. The surface normal comes from the depth
        // buffer, so any floor, puddle or flat shelf reflects (with its own bumps), and the
        // reflected ray is marched through the depth buffer until it passes behind the scene.
        // Fresnel keeps it to grazing angles: strong looking ahead, nearly gone looking down.
        if (reflectStrength > 0. && depth < 1.) {
          // The normal from depth a few pixels either side: smooth across the frame, where
          // screen derivatives change in 2x2 blocks and broke the reflection into tiles.
          vec2 px = 3. / resolution;
          vec3 surfaceN = normalize(cross(worldAt(vUv + vec2(px.x, 0.)) - worldAt(vUv - vec2(px.x, 0.)),
                                          worldAt(vUv + vec2(0., px.y)) - worldAt(vUv - vec2(0., px.y))));
          if (surfaceN.y < 0.) surfaceN = -surfaceN;
          vec3 toSurface = normalize(world - cameraPos);
          float level = smoothstep(.82, .96, surfaceN.y);
          float facing = max(0., dot(-toSurface, surfaceN));
          // A film of fluid over the tissue: a gentler curve than bare water, so the floor a few
          // metres ahead already mirrors, as it does in a wet street at night.
          float fresnel = .12 + .88 * pow(1. - facing, 3.);
          float wetness = .55 + .45 * vnoise(world.xz * .21 + 3.7);
          float weight = level * fresnel * wetness * reflectStrength;
          if (weight > .01) {
            // A film of fluid levels itself: reflect about the vertical, with a hint of the bumps.
            vec3 bent = normalize(vec3(surfaceN.x * .2, 1., surfaceN.z * .2));
            vec3 reflected = reflect(toSurface, bent);
            float t = .4 + jitter * .3;
            vec3 hit = vec3(0.);
            float found = 0.;
            for (int i = 0; i < STEPS; i++) {
              vec3 q = world + reflected * t;
              vec4 clip = viewProjection * vec4(q, 1.);
              if (clip.w <= 0.) break;
              vec2 uv = clip.xy / clip.w * .5 + .5;
              if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) break;
              float sceneZ = viewDepth(textureLod(tDepth, uv, 0.).x);
              float behind = clip.w - sceneZ;
              // Only once the ray has climbed clear of the bumpy ground it left from.
              if (q.y - world.y > .35 && behind > 0. && behind < .6 + t * .3) {
                // Narrow down between the last step in front and this one behind, so the
                // reflection lands on the surface instead of in coarse stair-stepped bands.
                float near = t / STEP_RATIO, far = t;
                for (int k = 0; k < REFINEMENTS; k++) {
                  float mid = (near + far) * .5;
                  vec4 c = viewProjection * vec4(world + reflected * mid, 1.);
                  vec2 u = c.xy / c.w * .5 + .5;
                  if (c.w - viewDepth(textureLod(tDepth, u, 0.).x) > 0.) far = mid; else near = mid;
                }
                vec4 c = viewProjection * vec4(world + reflected * far, 1.);
                uv = c.xy / c.w * .5 + .5;
                vec2 edge = smoothstep(vec2(0.), vec2(.12), uv) * smoothstep(vec2(1.), vec2(.88), uv);
                hit = sceneColor(uv);
                found = edge.x * edge.y * (1. - smoothstep(30., 55., t));
                break;
              }
              t *= STEP_RATIO;
            }
            return vec4(hit * reflectTint, 1.) * (weight * found);
          }
        }
        return vec4(0.);
      }
      void main() {
        #ifdef TRACE_ONLY
        gl_FragColor = traceReflection(textureLod(tDepth, vUv, 0.).x);
        #else
        // The weapon in hand covers a good part of the screen: nothing behind it needs working out.
        vec4 weapon = showWeapon ? textureLod(tWeapon, vUv, 0.) : vec4(0.);
        if (weapon.a >= 1.) {
          gl_FragColor = vec4(weapon.rgb, 0.);
          return;
        }
        vec3 color = sceneColor(vUv);
        float depth = textureLod(tDepth, vUv, 0.).x;
        // The half-resolution air and occlusion, from the nine texels around this pixel (a smooth
        // kernel, which also averages the dither out of them), weighted by how near their depth
        // is to this pixel's so neither bleeds across an object's edge.
        vec2 low = gl_FragCoord.xy * .5;
        ivec2 middle = ivec2(low), lowLast = textureSize(tAir, 0) - 1;
        vec2 f = fract(low);
        vec2 spline[3];
        spline[0] = .5 * (1. - f) * (1. - f);
        spline[1] = .75 - (f - .5) * (f - .5);
        spline[2] = .5 * f * f;
        float z = viewDepth(depth);
        vec3 air = vec3(0.);
        float weights = 0.;
        for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) {
          vec4 texel = texelFetch(tAir, clamp(middle + ivec2(x, y) - 1, ivec2(0), lowLast), 0);
          float w = spline[x].x * spline[y].y / (.004 + abs(texel.a - z) / z);
          air += texel.rgb * w;
          weights += w;
        }
        air /= weights;
        color *= air.r;
        if (reflectStrength > 0.) {
          vec4 reflection = halfSize ? textureLod(tReflection, vUv, 0.) : traceReflection(depth);
          color = color * (1. - reflection.a) + reflection.rgb;
        }
        vec3 world = worldAt(vUv);
        vec3 ray = world - cameraPos;
        float dist = length(ray);
        color = mix(color, mistColor * (.45 + .55 * min(1., length(color) * 1.5)), air.g * .7);
        color += lampTint * air.b * lampHazeStrength;
        color = color * (1. - weapon.a) + weapon.rgb;
        // Depth of field: the far side of the chamber softens like a lens focused on the fight.
        // Alpha carries the blur size to the finish pass; the weapon in hand stays sharp.
        float coc = depth < 1. ? smoothstep(focusFar, focusFar * 2.6, dist) : 1.;
        gl_FragColor = vec4(color, coc * (1. - weapon.a));
        #endif
      }
    `, {
      halfSize: { value: false }, showWeapon: { value: true }, tReflection: { value: null },
      tScene: { value: null }, tDepth: { value: null }, tWeapon: { value: null }, tAir: { value: null },
      projectionInverse: { value: new THREE.Matrix4() }, cameraWorld: { value: new THREE.Matrix4() },
      // The reflection march's world-to-clip transform, multiplied once here rather than per step.
      viewProjection: { value: new THREE.Matrix4() },
      reflectStrength: { value: 0 }, resolution: { value: new THREE.Vector2(1, 1) }, reflectTint: { value: new THREE.Vector3(1, 1, 1) },
      cameraPos: { value: new THREE.Vector3() }, mistColor: { value: new THREE.Color() },
      cameraNear: { value: .1 }, cameraFar: { value: 100 }, focusFar: { value: 30 }, lampTint: { value: new THREE.Vector3(1, .93, .85) }, lampHazeStrength: { value: 0 },
    });
    this.combine.defines = { STEPS: 16, REFINEMENTS: 5, STEP_RATIO: 1.38 };
    this.reflection = shader(this.combine.fragmentShader, this.combine.uniforms);
    this.reflection.defines = { TRACE_ONLY: 1, STEPS: 12, REFINEMENTS: 3, STEP_RATIO: 1.53 };
    this.prefilter = shader(/* glsl */ `
      uniform sampler2D tInput; uniform vec2 texel; uniform float threshold, knee;
      varying vec2 vUv;
      vec3 tap(vec2 o) {
        vec3 c = texture2D(tInput, vUv + o * texel).rgb;
        return any(isnan(c)) || any(isinf(c)) ? vec3(0.) : min(c, vec3(256.));
      }
      void main() {
        vec3 c = (tap(vec2(-1., -1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1., 1.))) * .25;
        float bright = max(c.r, max(c.g, c.b));
        float soft = clamp(bright - threshold + knee, 0., 2. * knee);
        soft = soft * soft / (4. * knee + 1e-4);
        float weight = max(soft, bright - threshold) / max(bright, 1e-4);
        // Clamp fireflies so a single hot pixel cannot bloom across the screen.
        gl_FragColor = vec4(min(c * weight, vec3(24.)), 1.);
      }
    `, { tInput: { value: null }, texel: { value: new THREE.Vector2() }, threshold: { value: 1 }, knee: { value: .5 } });
    this.downsample = shader(/* glsl */ `
      uniform sampler2D tInput; uniform vec2 texel;
      varying vec2 vUv;
      vec3 tap(vec2 o) { return texture2D(tInput, vUv + o * texel).rgb; }
      void main() {
        vec3 a = tap(vec2(-2., -2.)), b = tap(vec2(0., -2.)), c = tap(vec2(2., -2.));
        vec3 d = tap(vec2(-1., -1.)), e = tap(vec2(1., -1.));
        vec3 f = tap(vec2(-2., 0.)), g = tap(vec2(0., 0.)), h = tap(vec2(2., 0.));
        vec3 i = tap(vec2(-1., 1.)), j = tap(vec2(1., 1.));
        vec3 k = tap(vec2(-2., 2.)), l = tap(vec2(0., 2.)), m = tap(vec2(2., 2.));
        vec3 color = (d + e + i + j) * .125 + (a + b + g + f) * .03125 + (b + c + h + g) * .03125 + (f + g + l + k) * .03125 + (g + h + m + l) * .03125;
        gl_FragColor = vec4(color, 1.);
      }
    `, { tInput: { value: null }, texel: { value: new THREE.Vector2() } });
    this.upsample = shader(/* glsl */ `
      uniform sampler2D tInput, tBase; uniform vec2 texel; uniform float radius;
      varying vec2 vUv;
      vec3 tap(vec2 o) { return texture2D(tInput, vUv + o * texel * radius).rgb; }
      void main() {
        vec3 tent = tap(vec2(0.)) * 4. + (tap(vec2(-1., 0.)) + tap(vec2(1., 0.)) + tap(vec2(0., -1.)) + tap(vec2(0., 1.))) * 2.
          + tap(vec2(-1., -1.)) + tap(vec2(1., -1.)) + tap(vec2(-1., 1.)) + tap(vec2(1., 1.));
        gl_FragColor = vec4(texture2D(tBase, vUv).rgb + tent / 16., 1.);
      }
    `, { tInput: { value: null }, tBase: { value: null }, texel: { value: new THREE.Vector2() }, radius: { value: 1 } });
    this.finish = shader(/* glsl */ `
      uniform sampler2D tInput, tBloom;
      uniform vec2 resolution;
      uniform int blurSamples;
      uniform float time, exposure, bloom, saturation, contrast, vignette, aberration, grain, rush, focus, dofSize;
      uniform vec3 tint, lift, gain, shadowTone, highlightTone;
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
      void main() {
        vec2 centered = vUv - .5;
        float edge = dot(centered, centered);
        // A faint lens fringe that grows toward the corners.
        vec2 shift = centered * edge * aberration * 40.;
        vec4 centre = textureLod(tInput, vUv, 0.);
        vec3 color = centre.rgb;
        // Without the fringe both shifted reads land on the centre: no need to make them.
        if (aberration != 0.) color = vec3(textureLod(tInput, vUv - shift, 0.).r, centre.g, textureLod(tInput, vUv + shift, 0.).b);
        // Lens blur, a golden-angle disc gathered from neighbours at least as far out of focus
        // (so sharp foreground never smears into the blurred background behind it).
        float coc = centre.a * dofSize;
        if (coc > .25) {
          vec3 sum = color;
          float total = 1.;
          for (int i = 0; i < blurSamples; i++) {
            float r = sqrt((float(i) + .5) / float(blurSamples)) * coc;
            float a = float(i) * 2.39996;
            vec4 tap = textureLod(tInput, vUv + vec2(cos(a), sin(a)) * r / resolution, 0.);
            float w = smoothstep(0., 1., tap.a * dofSize - r + 1.);
            sum += tap.rgb * w;
            total += w;
          }
          color = sum / total;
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
        color = aces(color);
        color = lift + color * (gain - lift);
        float luma = dot(color, vec3(.2126, .7152, .0722));
        color = mix(vec3(luma), color, saturation);
        color = (color - .5) * contrast + .5;
        // Cool shadows and warm highlights keep a one-hue arena from collapsing into a single tone.
        color += shadowTone * (1. - smoothstep(0., .45, luma)) + highlightTone * smoothstep(.55, 1., luma);
        // A dodged hit: the world drains toward cold steel for a moment, the centre stays sharp.
        color = mix(color, vec3(luma) * vec3(.82, .96, 1.12), focus * .7 * smoothstep(.0, .25, edge));
        color *= 1. - (vignette + focus * .35) * smoothstep(.12, .62, edge * 1.6);
        color = clamp(color, 0., 1.);
        vec3 display = toSRGB(color);
        display += (hash(gl_FragCoord.xy + fract(time * 37.) * 311.) - .5) * grain;
        gl_FragColor = vec4(display, 1.);
      }
    `, {
      tInput: { value: null }, tBloom: { value: null }, resolution: { value: new THREE.Vector2() },
      time: { value: 0 }, exposure: { value: 1 }, bloom: { value: .5 }, saturation: { value: 1 }, contrast: { value: 1 },
      blurSamples: { value: 8 }, vignette: { value: .3 }, aberration: { value: 0 }, grain: { value: 0 }, rush: { value: 0 }, focus: { value: 0 }, dofSize: { value: 0 },
      tint: { value: new THREE.Vector3(1, 1, 1) }, lift: { value: new THREE.Vector3() }, gain: { value: new THREE.Vector3(1, 1, 1) },
      shadowTone: { value: new THREE.Vector3() }, highlightTone: { value: new THREE.Vector3() },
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

    const look = this.look;
    const options = this.options;
    const air = this.air.uniforms;
    air.tDepth.value = this.sceneTarget.depthTexture;
    air.resolution.value.set(this.width, this.height);
    air.projectionInverse.value.copy(camera.projectionMatrixInverse);
    air.cameraWorld.value.copy(camera.matrixWorld);
    camera.getWorldPosition(air.cameraPos.value);
    air.time.value = reduceMotion ? 0 : time;
    air.mistDensity.value = look.mistDensity;
    air.mistHeight.value = look.mistHeight;
    air.mistReach.value = look.mistReach;
    air.cameraNear.value = camera.near;
    air.cameraFar.value = camera.far;
    air.projectionScale.value = camera.projectionMatrix.elements[5] * .5;
    air.aspect.value = camera.aspect;
    air.aoStrength.value = options.ao === false ? 0 : look.ao;
    this.pass(this.air, this.airTarget);

    const combine = this.combine.uniforms;
    combine.tScene.value = this.sceneTarget.texture;
    combine.tDepth.value = this.sceneTarget.depthTexture;
    combine.showWeapon.value = weaponScene.visible;
    combine.tWeapon.value = weaponScene.visible ? this.weaponTarget.texture : null;
    combine.projectionInverse.value.copy(camera.projectionMatrixInverse);
    combine.cameraWorld.value.copy(camera.matrixWorld);
    combine.viewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    combine.resolution.value.set(this.width, this.height);
    combine.tAir.value = this.airTarget.texture;
    combine.cameraPos.value.copy(air.cameraPos.value);
    combine.mistColor.value.setRGB(...look.mist);
    combine.cameraNear.value = camera.near;
    combine.cameraFar.value = camera.far;
    combine.focusFar.value = look.focusFar ?? 30;
    combine.lampHazeStrength.value = look.lampHaze ?? 0;
    combine.reflectStrength.value = this.quality === 'medium' || options.reflections === false ? 0 : look.reflect ?? 0;
    combine.reflectTint.value.set(...(look.reflectTint ?? [1, 1, 1]));
    combine.halfSize.value = this.quality === 'high' && combine.reflectStrength.value > 0;
    if (!combine.halfSize.value && combine.tReflection.value) this.reflectionTarget.dispose();
    combine.tReflection.value = null;
    if (combine.halfSize.value) {
      this.pass(this.reflection, this.reflectionTarget);
      combine.tReflection.value = this.reflectionTarget.texture;
    }
    this.pass(this.combine, this.hdr);

    // With bloom switched off the finish pass adds none of it, so the chain is not run at all.
    const bloom = options.bloom === false ? 0 : look.bloom / this.levels;
    if (bloom !== 0) this.renderBloom(look);

    const finish = this.finish.uniforms;
    finish.tInput.value = this.hdr.texture;
    if (!bloom && finish.tBloom.value) this.releaseBloom();
    finish.tBloom.value = bloom ? this.up[0].texture : null;
    finish.resolution.value.set(this.width, this.height);
    finish.time.value = reduceMotion ? 0 : time;
    finish.exposure.value = renderer.toneMappingExposure;
    finish.bloom.value = bloom;
    finish.saturation.value = look.saturation;
    finish.contrast.value = look.contrast;
    finish.vignette.value = options.vignette === false ? 0 : look.vignette;
    finish.aberration.value = reduceMotion || options.aberration === false ? 0 : look.aberration;
    finish.grain.value = reduceMotion || options.grain === false ? 0 : look.grain;
    finish.rush.value = reduceMotion ? 0 : this.rush ?? 0;
    finish.focus.value = this.focus ?? 0;
    // Blur radius in pixels, scaled with the frame so it looks the same at any resolution.
    finish.dofSize.value = this.quality === 'medium' || options.dof === false ? 0 : (look.dof ?? 0) * this.height / 1080 * (1 - (this.sharpen ?? 0));
    finish.tint.value.set(...look.tint);
    finish.lift.value.set(...look.lift);
    finish.gain.value.set(...look.gain);
    finish.shadowTone.value.set(...look.shadowTone);
    finish.highlightTone.value.set(...look.highlightTone);
    this.pass(this.finish, null);
    renderer.autoClear = autoClear;
  }

  // The bright pass, then the mip chain down and back up into up[0].
  renderBloom(look) {
    const pre = this.prefilter.uniforms;
    pre.tInput.value = this.hdr.texture;
    pre.texel.value.set(1 / this.width, 1 / this.height);
    pre.threshold.value = look.threshold;
    pre.knee.value = look.knee;
    this.pass(this.prefilter, this.down[0]);
    for (let i = 1; i < this.levels; i++) {
      const source = this.down[i - 1];
      this.downsample.uniforms.tInput.value = source.texture;
      this.downsample.uniforms.texel.value.set(1 / source.width, 1 / source.height);
      this.pass(this.downsample, this.down[i]);
    }
    let previous = this.down[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) {
      const up = this.upsample.uniforms;
      up.tInput.value = previous.texture;
      up.tBase.value = this.down[i].texture;
      up.texel.value.set(1 / previous.width, 1 / previous.height);
      this.pass(this.upsample, this.up[i]);
      previous = this.up[i];
    }
  }

  releaseTargets() {
    this.finish.uniforms.tBloom.value = null;
    this.combine.uniforms.tReflection.value = null;
    this.releaseBloom();
    for (const item of [this.sceneTarget, this.weaponTarget, this.reflectionTarget, this.airTarget, this.hdr]) item.dispose();
  }

  dispose() {
    this.releaseTargets();
    for (const material of [this.air, this.reflection, this.combine, this.prefilter, this.downsample, this.upsample, this.finish]) material.dispose();
  }
}
