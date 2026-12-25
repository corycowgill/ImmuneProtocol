// Every soft volume the effects draw (fire, smoke, dust, mist, glows and white-hot cores) in one
// instanced draw: a camera-facing disc per puff, back to front, blended so that fire, which adds
// light, and smoke, which hides what is behind it, sort together.
//
// A puff is not a painted sprite. Its outline and folds come from a billowing noise texture bent
// along its own swirl, and as it ages the noise eats it away from the thin parts inwards, so it
// tears into licks and wisps instead of fading like a decal. A puff with heat burns: white and
// yellow while it is young, then orange down in its creases while its crests turn to soot, then
// smoke. Smoke is shaded as a round, folded body, by the arena from above and by the nearest
// blast from whatever side that is on, which is what lights a smoke column from inside.
import * as THREE from './vendor/three.module.js';
import { allAtOnce } from './background-work.mjs';

// What a sprite is: a soft light, a small hard white-hot light, or a puff of fire or smoke.
export const GLOW = 0, CORE = 1, PUFF = 2;

const SIZE = 256;

// Tiling noise. Red: rounded billows with sharp creases between them (Worley noise in three
// octaves); green and blue: the slope of those billows, for shading; alpha: soft cloudy noise.
export const billowTexture = size => allAtOnce(billowSteps(size));
let painted = null;
// Paints it ahead of the first batch, in pieces.
export function* prepareSprites() { painted ??= yield* billowSteps(); }
function* billowSteps(size = SIZE) {
  let seed = 5153;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const height = new Float32Array(size * size), cloud = new Float32Array(size * size);
  for (const [cells, weight] of [[5, .56], [10, .29], [21, .15]]) {
    yield;
    const points = Float32Array.from({ length: cells * cells * 2 }, random);
    for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
      const x = px / size * cells, y = py / size * cells, cx = Math.floor(x), cy = Math.floor(y);
      let nearest = 4;
      for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
        const at = (((j + cells) % cells) * cells + (i + cells) % cells) * 2;
        const dx = i + points[at] - x, dy = j + points[at + 1] - y;
        nearest = Math.min(nearest, dx * dx + dy * dy);
      }
      height[py * size + px] += (1 - Math.min(1, Math.sqrt(nearest))) * weight;
    }
  }
  for (const [cells, weight] of [[4, .5], [9, .3], [19, .2]]) {
    yield;
    const lattice = Float32Array.from({ length: cells * cells }, random);
    const at = (i, j) => lattice[(j % cells) * cells + i % cells];
    for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
      const x = px / size * cells, y = py / size * cells, i = Math.floor(x), j = Math.floor(y);
      const u = (x - i) ** 2 * (3 - 2 * (x - i)), v = (y - j) ** 2 * (3 - 2 * (y - j));
      cloud[py * size + px] += ((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v) * weight;
    }
  }
  yield;
  const data = new Uint8Array(size * size * 4), wrap = (x, y) => height[((y + size) % size) * size + (x + size) % size];
  const byte = value => Math.max(0, Math.min(255, Math.round(value * 255)));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const at = y * size + x;
    // Stretched so the billows use the whole range (they lie between about .35 and .95).
    data[at * 4] = byte((height[at] - .35) / .6);
    data[at * 4 + 1] = byte(.5 + (wrap(x + 1, y) - wrap(x - 1, y)) * 8);
    data[at * 4 + 2] = byte(.5 + (wrap(x, y + 1) - wrap(x, y - 1)) * 8);
    data[at * 4 + 3] = byte((cloud[at] - .2) / .6);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const VERTEX = /* glsl */ `
  attribute vec4 place;  // centre, radius
  attribute vec4 tint;   // smoke's own colour (or a light's, past 1), opacity
  attribute vec4 form;   // turn, heat, kind, seed
  attribute vec4 lit;    // the blast's light falling on it (direction times strength), floor height
  attribute vec4 ember;  // the colour it burns, or is lit, with; age 0 to 1
  varying vec2 vAt;
  varying vec4 vTint, vForm;
  varying vec3 vLit, vEmber;
  varying vec2 vUp;
  varying vec2 vAge;     // age, height above the floor over how softly it meets it
  varying float vDepth;
  void main() {
    vec3 centre = (viewMatrix * vec4(place.xyz, 1.)).xyz;
    float depth = -centre.z, radius = place.w;
    // Up against the visor a puff thins out and never fills the view: it is a veil the player
    // would have to shoot through, and the costliest thing this effect could draw.
    float near = smoothstep(radius * .3, radius * 1.15, depth);
    radius = min(radius, depth * .72);
    float c = cos(form.x), s = sin(form.x);
    vec2 corner = vec2(c * position.x - s * position.y, s * position.x + c * position.y) * radius;
    // Drawn from its near side, so it is not cut in a straight line by what stands inside it.
    float pull = min(radius * .3, depth * .3);
    vec3 at = vec3(centre.xy + corner, centre.z);
    gl_Position = projectionMatrix * vec4(at * (depth - pull) / depth, 1.);
    if (near * tint.a <= .002) gl_Position = vec4(2., 2., 2., 1.);
    float above = place.y + viewMatrix[1][0] * corner.x + viewMatrix[1][1] * corner.y - lit.w;
    vAt = position.xy;
    vTint = vec4(tint.rgb, tint.a * near);
    vForm = form;
    vEmber = ember.rgb;
    vAge = vec2(ember.a, above / min(.45, place.w * .45));
    vDepth = depth;
    // The light and the way up, turned with the disc so the fragment shader need not turn its normal.
    vec3 light = mat3(viewMatrix) * lit.xyz;
    vLit = vec3(c * light.x + s * light.y, -s * light.x + c * light.y, light.z);
    vec2 up = vec2(viewMatrix[1][0], viewMatrix[1][1]);
    vUp = vec2(c * up.x + s * up.y, -s * up.x + c * up.y);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D noise;
  uniform vec3 ambient, fogColor;
  uniform float fogDensity;
  varying vec2 vAt;
  varying vec4 vTint, vForm;
  varying vec3 vLit, vEmber;
  varying vec2 vUp;
  varying vec2 vAge;
  varying float vDepth;
  // Dying ember, orange body, yellow crease, white heart, in the effect's own colour (orange fire,
  // jade plasma). All but the last stay near 1: a whole fireball past that is one white blob once
  // bloom has added its glow up, with no folds left in it.
  vec3 burn(float heat) {
    return vEmber * vEmber * .3 * smoothstep(0., .2, heat) + vEmber * .5 * smoothstep(.1, .5, heat)
      + sqrt(vEmber) * .55 * smoothstep(.45, .95, heat) + pow(vEmber, vec3(.22)) * 2.6 * smoothstep(1., 1.35, heat);
  }
  void main() {
    // Read outside any branch: how much noise one pixel spans, for the mip level named below.
    vec2 across = dFdx(vAt), down = dFdy(vAt);
    float level = .5 * log2(max(dot(across, across), dot(down, down)) + 1e-8) + 6.;
    float inside = 1. - dot(vAt, vAt);
    if (inside <= 0.) discard;
    vec3 color;
    float cover, solid;
    if (vForm.z < 1.5) {
      // A light: gone by half its radius, so it never shows a rim. A core is all but solid white.
      float fall = vForm.z < .5 ? 6. : 13.;
      cover = max(0., exp((inside - 1.) * fall) - exp(-fall)) * vTint.a;
      color = mix(vTint.rgb, vec3(max(vTint.r, max(vTint.g, vTint.b))), vForm.z < .5 ? 0. : .75 * smoothstep(.75, 1., inside));
      solid = .2;
    } else {
      float age = vAge.x, heat = vForm.y;
      vec2 at = vAt * .25 + vForm.w * vec2(7.31, 3.77);
      vec4 broad = textureLod(noise, at * .5 - vec2(0., age * .06), max(0., level - 1.));
      // Bent along the billows' contours, the folds curl over like rolling smoke.
      vec4 fold = textureLod(noise, at + vec2(.5 - broad.b, broad.g - .5) * (.12 + .16 * age), max(0., level));
      float body = inside * 1.2 + (fold.r - .5) * .95 + (broad.a - .5) * .7;
      float cut = mix(.28, 1.2, smoothstep(.25, 1., age));
      cover = smoothstep(cut, cut + mix(.3, .55, age), body) * smoothstep(0., .3, inside) * vTint.a * min(1., (1. - age) * 5.);
      if (cover <= .003) discard;
      vec3 normal = normalize(vec3(vAt * 1.15 - (fold.gb - .5) * 1.7, .3 + sqrt(inside)));
      float crease = .4 + .6 * fold.r;
      float sky = dot(normal.xy, vUp) * .5 + .5;
      color = vTint.rgb * ambient * (.22 + .78 * sky * sky) * crease * 1.25;
      float strength = length(vLit) + 1e-4;
      vec3 toward = vLit / strength;
      float facing = max(0., (dot(normal, toward) + .4) / 1.4), behind = max(0., -toward.z);
      color += (vTint.rgb * .7 + .1) * vEmber * strength * (facing * facing * crease + .5 * behind * behind * (1. - cover));
      // Fire: hottest in the middle and down in the creases. The crests cool to soot first, in
      // patches from the very start, so a fireball has dark folds rolling over it while it burns.
      float fire = heat * (1.2 + (inside - .6) * .5) - fold.r - max(0., broad.a - .5) * .9;
      float lit = smoothstep(0., .28, fire);
      color = mix(color, burn(fire), lit);
      solid = mix(1., .72, lit);
    }
    // Sinks softly into the floor instead of being sliced by it.
    cover *= smoothstep(0., 1., vAge.y);
    color = mix(color, fogColor * solid, 1. - exp(-fogDensity * fogDensity * vDepth * vDepth));
    gl_FragColor = vec4(color, cover);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor = vec4(gl_FragColor.rgb * cover, cover * solid);
  }
`;

export class SpriteBatch {
  constructor(scene, capacity) {
    this.capacity = capacity;
    // An octagon hugs the round puff closer than a square: a sixth fewer pixels to shade.
    const corner = 1 / Math.cos(Math.PI / 8), positions = [0, 0, 0], index = [];
    for (let i = 0; i < 8; i++) {
      const a = (i + .5) / 8 * Math.PI * 2;
      positions.push(Math.cos(a) * corner, Math.sin(a) * corner, 0);
      index.push(0, i + 1, (i + 1) % 8 + 1);
    }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(index);
    this.attributes = ['place', 'tint', 'form', 'lit', 'ember'].map(name => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
      return attribute;
    });
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    geometry.instanceCount = 0;
    this.uniforms = { noise: { value: painted ??= billowTexture() }, ambient: { value: new THREE.Vector3(1, 1, 1) }, fogColor: { value: new THREE.Color(0) }, fogDensity: { value: 0 } };
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      transparent: true, premultipliedAlpha: true, depthWrite: false,
    }));
    this.mesh.name = 'effect-sprites';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.scene = scene;
    this.forward = new THREE.Vector3(0, 0, -1);
  }

  // Writes the live sprites (see ExplosionFX.sprite for their fields), farthest first. `lights`
  // are the blasts' own: { position, userData: { strength, ember } }.
  write(items, camera, lights = []) {
    const { mesh, forward } = this, { geometry } = mesh;
    if (camera) camera.getWorldDirection(forward);
    let shown = 0, x = 0, y = 0, z = 0;
    for (const item of items) {
      item.depth = item.delay > 0 ? -Infinity : item.x * forward.x + item.y * forward.y + item.z * forward.z;
    }
    // Nearly in order already from the frame before, which an insertion sort makes the most of.
    for (let i = 1; i < items.length; i++) {
      const item = items[i];
      let j = i - 1;
      while (j >= 0 && items[j].depth < item.depth) { items[j + 1] = items[j]; j--; }
      items[j + 1] = item;
    }
    const [place, tint, form, lit, ember] = this.attributes.map(attribute => attribute.array);
    for (const item of items) {
      if (item.depth === -Infinity) break;
      const at = shown * 4;
      x += item.x; y += item.y; z += item.z;
      place[at] = item.x; place[at + 1] = item.y; place[at + 2] = item.z; place[at + 3] = item.radius;
      tint[at] = item.r; tint[at + 1] = item.g; tint[at + 2] = item.b; tint[at + 3] = item.alpha;
      form[at] = item.turn; form[at + 1] = item.heat; form[at + 2] = item.kind; form[at + 3] = item.seed;
      let lx = 0, ly = 0, lz = 0, from = item.ember;
      if (item.kind === PUFF) {
        let most = .01;
        for (const light of lights) {
          const { strength, ember: colour } = light.userData;
          if (!(strength > .01)) continue;
          const dx = light.position.x - item.x, dy = light.position.y - item.y, dz = light.position.z - item.z;
          const square = dx * dx + dy * dy + dz * dz, falls = strength / (square + .5);
          if (falls <= most) continue;
          most = falls;
          const each = falls / Math.sqrt(square + .01);
          lx = dx * each; ly = dy * each; lz = dz * each;
          if (!(item.fuel > 0)) from = colour;
        }
      }
      lit[at] = lx; lit[at + 1] = ly; lit[at + 2] = lz; lit[at + 3] = item.floor;
      ember[at] = from[0]; ember[at + 1] = from[1]; ember[at + 2] = from[2]; ember[at + 3] = item.age;
      shown++;
    }
    geometry.instanceCount = shown;
    mesh.visible = shown > 0;
    if (!shown) return;
    // The batch sorts against the scene's other glass and glows by where its middle is.
    mesh.position.set(x / shown, y / shown, z / shown);
    for (const attribute of this.attributes) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, shown * 4);
      attribute.needsUpdate = true;
    }
    const { fog } = this.scene;
    if (!fog) return;
    // Smoke takes a little of the arena's own colour.
    const { r, g, b } = fog.color, peak = Math.max(r, g, b, 1e-3);
    this.uniforms.ambient.value.set(.6 + .4 * r / peak, .6 + .4 * g / peak, .6 + .4 * b / peak);
    this.uniforms.fogColor.value.copy(fog.color);
    this.uniforms.fogDensity.value = fog.density ?? 0;
  }
}
