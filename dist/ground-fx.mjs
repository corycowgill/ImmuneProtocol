// The arena floor, made to read as one continuous living surface instead of a repeating tile.
//
// paintGround() paints two unique textures for each arena as it loads, stretched once over the
// whole floor so nothing in them repeats:
//   macro  RGB colour variation: broad blotches, stains and bruises, branching vein networks
//          (densest around the tissue nodes), worn tracks from the walls to every node, the paths
//          the dressing leaves clear (floor-layout.mjs), and healed scars along the walls. 0.5 is
//          neutral; the shader multiplies by twice it.
//   mask   R contact shadow (around obstacles, nodes and the wall base), G where the second
//          tissue material shows through, B wetness (low ground, puddles, around the nodes),
//          A a vein mask for the arenas whose vessels glow.
//
// patchGround() rewrites how the floor material samples its own textures:
//   - anti-tiling: each sample picks between two offsets of the tile by a slowly varying noise
//     index and blends them where they differ least, so the 4.6 m tile never lines up into a grid;
//   - a second tissue material, a different surface texture at its own scale and angle with the
//     arena's own tint, blended by height so it settles into the crevices rather than cross-fading;
//   - bump strength that varies across the floor, so smooth glossy sheets sit beside ridged tissue;
//   - the macro colour and contact shadow on top;
//   - wetness: darker, glossier, smoother tissue with a full clear coat in the puddles;
//   - a fine detail normal that fades in only within a few metres of the camera;
//   - the floor caustics (surface-fx.mjs) and, in the brain and inner ear, faintly glowing veins;
//   - the infection, where it has spread, and the light that washes it out (infection.mjs).
import * as THREE from './vendor/three.module.js';
import { allAtOnce, breath } from './background-work.mjs';
import { CAUSTIC_GLSL, causticTerm, causticUniforms } from './surface-fx.mjs';
import { floorHeight, baseFloorHeight, VESSEL_BEAT } from './arena-scene.mjs';
import { edgeDistance, terrainFootprints } from './terrain.mjs';
import { floorLayout } from './floor-layout.mjs';
import { ARENA_GROWTH } from './arena-scale.mjs';
import { bioTexture } from './bio-textures.mjs';
import { LIFE, LIFE_GLSL } from './infection.mjs';
import { keyDirection } from './tissue-light.mjs';

const TAU = Math.PI * 2;
// Metres of floor to one tile of its texture (arena-scene.mjs floorGeometry, terrain-view.mjs).
const FLOOR_TILE = 4.6;
// Half the floor plane's size (arena-scene.mjs builds it 8 m larger than the chamber).
export const GROUND_EXTENT = Object.freeze([Math.round(51 * ARENA_GROWTH) + 4, Math.round(71 * ARENA_GROWTH) + 4]);
const CHAMBER = [Math.round(51 * ARENA_GROWTH), Math.round(71 * ARENA_GROWTH)];

// Each arena's ground palette: vein and stain colours and the second material's tint are
// multipliers on the floor's own colour; wet is how much of the floor is glossy; inner is the light
// that comes through the walls and the canopy where they are thin (innerRoof: the canopy's own,
// where the roof is to stay darker than the walls), and beat how far a heartbeat swells it; shadow,
// where given, is what is left of the floor's colour outside the pools of light round the nodes,
// and road how far the film near the eye leans toward the key light (GROUND_ROAD).
export const GROUND = Object.freeze({
  artery: { shadow: [.5, .4, .62], inner: [.44, .038, .032], innerRoof: [.3, .03, .035], vein: [.5, .16, .18], stain: [.62, .32, .32], second: [.56, .23, .28], surface: 'leukocyte', wet: .5, veins: 80, road: .14 },
  junction: { shadow: [.42, .36, .6], inner: [.42, .04, .06], innerRoof: [.2, .025, .05], vein: [.5, .16, .18], stain: [.62, .32, .32], second: [.5, .22, .3], surface: 'leukocyte', wet: .45, veins: 70, road: .14 },
  heart: { shadow: [.44, .34, .54], inner: [.36, .026, .05], innerRoof: [.2, .018, .035], beat: .45, vein: [.46, .14, .16], stain: [.5, .22, .25], second: [.42, .16, .2], surface: 'leukocyte', wet: .5, veins: 60, road: .14 },
  lungs: { shadow: [.74, .6, .68], inner: [.105, .055, .1], innerRoof: [.065, .045, .085], vein: [.72, .3, .42], stain: [.92, .78, .84], second: [1.06, .88, .92], surface: 'neural', wet: .15, veins: 90 },
  stomach: { shadow: [1, .95, .62], inner: [.13, .035, .01], innerRoof: [.06, .03, .008], vein: [.6, .3, .2], stain: [.86, .72, .42], second: [1.1, 1, .7], surface: 'biofilm', wet: .65, veins: 50 },
  intestines: { shadow: [1, .82, .88], inner: [.12, .03, .09], innerRoof: [.075, .022, .07], vein: [.5, .17, .3], stain: [.72, .5, .6], second: [.78, .58, .7], surface: 'leukocyte', wet: .55, veins: 70 },
  colon: { shadow: [1, 1, .75], inner: [.1, .105, .03], innerRoof: [.06, .08, .024], vein: [.5, .34, .2], stain: [.62, .64, .36], second: [.86, .8, .56], surface: 'neural', wet: .55, veins: 50 },
  lymph: { inner: [.02, .055, .19], vein: [.55, .5, .76], stain: [.82, .82, .96], second: [1, 1, 1.08], surface: 'neural', wet: .3, veins: 60 },
  ear: { inner: [.014, .07, .11], vein: [.48, .58, .8], stain: [.82, .9, 1], second: [.96, 1, 1.1], surface: 'neural', wet: .3, veins: 60, glow: [.015, .12, .18] },
  brain: { inner: [.04, .035, .2], vein: [.46, .36, .86], stain: [.72, .72, 1], second: [.86, .8, 1], surface: 'leukocyte', wet: .35, veins: 90, glow: [.2, .06, .34] },
});

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Paints an arena's macro and mask textures. Returns null where there is no canvas (tests).
export const paintGround = (area, options) => allAtOnce(groundSteps(area, options));
// (In pieces: background-work.mjs.)
export function* groundSteps(area, { nodes = [], obstacles = [], pieces = [], size = 2048 } = {}) {
  if (typeof document === 'undefined') return null;
  const palette = GROUND[area] ?? GROUND.artery;
  const random = seeded([...area].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 101) >>> 0);
  const [hx, hz] = GROUND_EXTENT;
  const canvas = (width) => {
    const element = document.createElement('canvas');
    element.width = element.height = width;
    return [element, element.getContext('2d')];
  };
  // World metres to pixels on a canvas `width` wide.
  const px = (x, width) => (x + hx) / (2 * hx) * width;
  const pz = (z, width) => (z + hz) / (2 * hz) * width;
  const mx = width => width / (2 * hx);
  const rgb = (c, alpha) => `rgba(${Math.round(c[0] * 128)},${Math.round(c[1] * 128)},${Math.round(c[2] * 128)},${alpha})`;
  const blob = (ctx, width, x, z, radius, color, alpha) => {
    const cx = px(x, width), cz = pz(z, width), r = Math.max(1, radius * mx(width));
    const gradient = ctx.createRadialGradient(cx, cz, 0, cx, cz, r);
    gradient.addColorStop(0, typeof color === 'string' ? color : rgb(color, alpha));
    gradient.addColorStop(1, typeof color === 'string' ? color.replace(/[\d.]+\)$/, '0)') : rgb(color, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    // Squash by the floor's aspect so blobs stay round in metres.
    ctx.ellipse(cx, cz, r, r * hx / hz, 0, 0, TAU);
    ctx.fill();
  };
  // The same, but only round the foot of something: what grows on the floor takes its colour from the
  // paint beneath it (ground-growth.mjs), so the shade it casts must not lie under its body.
  const halo = (ctx, width, x, z, radius, color, alpha) => {
    const cx = px(x, width), cz = pz(z, width), r = Math.max(1, radius * 1.6 * mx(width));
    const gradient = ctx.createRadialGradient(cx, cz, r * .38, cx, cz, r);
    gradient.addColorStop(0, rgb(color, 0)); gradient.addColorStop(.36, rgb(color, alpha)); gradient.addColorStop(1, rgb(color, 0));
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.ellipse(cx, cz, r, r * hx / hz, 0, 0, TAU);
    ctx.fill();
  };
  const inFloor = () => {
    const a = random() * TAU, r = Math.sqrt(random()) * .97;
    return [Math.cos(a) * CHAMBER[0] * r, Math.sin(a) * CHAMBER[1] * r];
  };

  // ---- Colour ----
  const [colorCanvas, color] = canvas(size);
  color.fillStyle = 'rgb(128,128,128)';
  color.fillRect(0, 0, size, size);
  for (let i = 0; i < 240; i++) {
    const [x, z] = inFloor();
    const shade = .66 + random() * .66;
    const hue = [shade * (1 + (random() - .5) * .1), shade * (1 + (random() - .5) * .1), shade * (1 + (random() - .5) * .1)];
    blob(color, size, x, z, 3 + random() * 14, hue, .45);
    if (i % 40 === 39) yield breath();
  }
  // Stains and bruises: clusters of the stain colour.
  for (let i = 0; i < 46; i++) {
    const [x, z] = inFloor();
    for (let k = 0; k < 6; k++) {
      blob(color, size, x + (random() - .5) * 5, z + (random() - .5) * 5, 1 + random() * 3.5, palette.stain, .55);
    }
    if (i % 16 === 15) yield breath();
  }
  // Worn tracks from the wall toward every node, where the pathogens come in.
  color.lineCap = color.lineJoin = 'round';
  const tracks = [];
  for (const node of nodes) {
    for (let i = 0; i < 4; i++) {
      const a = random() * TAU;
      let x = Math.cos(a) * CHAMBER[0] * .95, z = Math.sin(a) * CHAMBER[1] * .95;
      const points = [[x, z]];
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        x += (node.x - x) * .18 + (random() - .5) * 3;
        z += (node.z - z) * .18 + (random() - .5) * 3;
        if (t > .92) break;
        points.push([x, z]);
      }
      tracks.push(points);
    }
  }
  for (const [width, alpha] of [[3.4, .16], [2.1, .2], [1.1, .22]]) {
    color.lineWidth = width * mx(size);
    color.strokeStyle = rgb([.74, .7, .7], alpha);
    for (const points of tracks) {
      color.beginPath();
      points.forEach(([x, z], index) => (index ? color.lineTo : color.moveTo).call(color, px(x, size), pz(z, size)));
      color.stroke();
    }
  }
  yield breath();
  // The ways between the mission's start and its nodes, trodden smooth and a little paler, between
  // the larger forms that grow beside them.
  const layout = floorLayout(area, { nodes, obstacles, keepOff: terrainFootprints(pieces) });
  for (const [width, alpha] of [[3.2, .1], [2.2, .14], [1.2, .14]]) {
    color.lineWidth = width * mx(size);
    color.strokeStyle = rgb([1.34, 1.26, 1.24], alpha);
    for (const points of layout.paths) {
      color.beginPath();
      points.forEach(([x, z], index) => (index ? color.lineTo : color.moveTo).call(color, px(x, size), pz(z, size)));
      color.stroke();
    }
  }
  for (const site of layout.sites) halo(color, size, site.x, site.z, site.r, palette.stain, .34);
  yield breath();
  // Vein networks: branching vessels, densest around the nodes.
  const [veinCanvas, veinMask] = canvas(size / 2);
  veinMask.fillStyle = '#000';
  veinMask.fillRect(0, 0, size / 2, size / 2);
  veinMask.lineCap = veinMask.lineJoin = 'round';
  const vein = (x, z, angle, width, length, depth) => {
    const points = [[x, z]];
    const steps = 7;
    for (let i = 0; i < steps; i++) {
      angle += (random() - .5) * .7;
      x += Math.cos(angle) * length / steps;
      z += Math.sin(angle) * length / steps;
      points.push([x, z]);
    }
    for (const [ctx, width2, style, spread] of [[color, size, rgb(palette.vein, .3), 2.8], [color, size, rgb(palette.vein, .8), 1.3], [veinMask, size / 2, 'rgba(255,255,255,.8)', .8]]) {
      ctx.lineWidth = Math.max(.7, width * mx(width2) * spread);
      ctx.strokeStyle = style;
      ctx.beginPath();
      points.forEach(([a, b], index) => (index ? ctx.lineTo : ctx.moveTo).call(ctx, px(a, width2), pz(b, width2)));
      ctx.stroke();
    }
    if (depth <= 0 || width < .03) return;
    const branches = 1 + (random() < .6 ? 1 : 0);
    for (let b = 0; b < branches; b++) {
      const [bx, bz] = points[2 + Math.floor(random() * (points.length - 3))];
      vein(bx, bz, angle + (random() < .5 ? -1 : 1) * (.4 + random() * .7), width * .62, length * .72, depth - 1);
    }
    vein(x, z, angle + (random() - .5) * .5, width * .7, length * .8, depth - 1);
  };
  for (const node of nodes) {
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * TAU + random() * .5;
      vein(node.x + Math.cos(a) * 3.5, node.z + Math.sin(a) * 3.5, a, .32, 9 + random() * 6, 4);
      yield breath();
    }
  }
  for (let i = 0; i < palette.veins; i++) {
    const [x, z] = inFloor();
    vein(x, z, random() * TAU, .12 + random() * .2, 4 + random() * 8, 3);
    if (i % 20 === 19) yield breath();
  }
  yield breath();
  // Healed scars along the wall base.
  for (let i = 0; i < 40; i++) {
    const a = random() * TAU, r = .9 + random() * .08;
    const x = Math.cos(a) * CHAMBER[0] * r, z = Math.sin(a) * CHAMBER[1] * r;
    color.lineWidth = (.25 + random() * .4) * mx(size);
    color.strokeStyle = rgb([1.2, 1.12, 1.1], .35);
    color.beginPath();
    color.moveTo(px(x, size), pz(z, size));
    const along = a + Math.PI / 2 + (random() - .5) * .6, length = 1.5 + random() * 3;
    color.quadraticCurveTo(px(x + Math.cos(along) * length * .5 + (random() - .5), size), pz(z + Math.sin(along) * length * .5 + (random() - .5), size),
      px(x + Math.cos(along) * length, size), pz(z + Math.sin(along) * length, size));
    color.stroke();
  }
  // Pools of light: the ground is bright round the nodes and in patches between them, and falls to
  // the arena's shadow colour elsewhere, so the floor is a lit stage instead of one even sheet.
  // Painted small and stretched: the light's edge is soft, and the shader pays nothing for it.
  if (palette.shadow) {
    const width = 256, [poolCanvas, pool] = canvas(width), spread = seeded(4177);
    pool.fillStyle = rgb(palette.shadow.map(value => value * 2), 1);
    pool.fillRect(0, 0, width, width);
    // (The last is the open ground the player starts on.)
    for (const { x, z } of [...nodes, { x: 0, z: 8 }]) for (const radius of [30, 19]) blob(pool, width, x, z, radius, 'rgba(255,255,255,.85)');
    for (let i = 0; i < 16; i++) {
      const a = spread() * TAU, r = Math.sqrt(spread()) * .9;
      blob(pool, width, Math.cos(a) * CHAMBER[0] * r, Math.sin(a) * CHAMBER[1] * r, 9 + spread() * 12, `rgba(255,255,255,${.45 + spread() * .4})`);
    }
    yield breath();
    color.globalCompositeOperation = 'multiply';
    color.drawImage(poolCanvas, 0, 0, size, size);
  }

  yield breath();
  // ---- Masks (half resolution) ----
  const half = size / 2;
  const [aoCanvas, ao] = canvas(half);
  ao.fillStyle = '#fff';
  ao.fillRect(0, 0, half, half);
  for (const [x, z, radius] of obstacles) {
    blob(ao, half, x, z, radius + 3.2, 'rgba(0,0,0,.55)');
    blob(ao, half, x, z, radius + 1.1, 'rgba(0,0,0,.5)');
  }
  for (const node of nodes) blob(ao, half, node.x, node.z, 4.2, 'rgba(0,0,0,.42)');
  // The larger forms on the floor sit in their own shade.
  for (const site of layout.sites) halo(ao, half, site.x, site.z, site.r, [0, 0, 0], .5);
  const [blendCanvas, blend] = canvas(half);
  blend.fillStyle = '#000';
  blend.fillRect(0, 0, half, half);
  for (let i = 0; i < 130; i++) {
    const [x, z] = inFloor();
    blob(blend, half, x, z, 4 + random() * 13, 'rgba(255,255,255,.45)');
  }
  for (const [x, z, radius] of obstacles) blob(blend, half, x, z, radius + 4, 'rgba(255,255,255,.5)');
  const [wetCanvas, wet] = canvas(half);
  wet.fillStyle = '#000';
  wet.fillRect(0, 0, half, half);
  for (let i = 0; i < 70; i++) {
    const [x, z] = inFloor();
    for (let k = 0; k < 3; k++) blob(wet, half, x + (random() - .5) * 3, z + (random() - .5) * 3, .8 + random() * 3.5, 'rgba(255,255,255,.7)');
  }
  for (const node of nodes) blob(wet, half, node.x, node.z, 6, 'rgba(255,255,255,.45)');

  yield breath();
  // Combine the masks, adding the wall's contact shadow and wetness that pools in low ground.
  const read = c => c.getContext('2d').getImageData(0, 0, half, half).data;
  const aoData = read(aoCanvas), blendData = read(blendCanvas);
  yield breath();
  const wetData = read(wetCanvas), veinData = read(veinCanvas);
  const data = new Uint8Array(half * half * 4);
  for (let j = 0; j < half; j++) {
    if (j % 128 === 0) yield;
    const z = (j + .5) / half * 2 * hz - hz;
    for (let i = 0; i < half; i++) {
      const x = (i + .5) / half * 2 * hx - hx;
      const o = (j * half + i) * 4;
      // Well inside the wall shadow's reach it is exactly 1; raised ground only ever adds to the
      // base floor, so where that is already above the wet line the pixel is not low ground.
      const rx = x / CHAMBER[0], rz = z / CHAMBER[1];
      const rim = rx * rx + rz * rz < .7 ? 0 : Math.hypot(rx, rz);
      const wallShadow = 1 - Math.min(1, Math.max(0, (rim - .86) / .12)) * .6;
      const low = baseFloorHeight(x, z) >= -.05 ? 0 : Math.min(1, Math.max(0, (-.05 - floorHeight(x, z)) / .15));
      data[o] = aoData[o] * wallShadow;
      data[o + 1] = blendData[o];
      data[o + 2] = Math.min(255, wetData[o] + (palette.wet * .35 + low * .55 * palette.wet) * 255);
      data[o + 3] = veinData[o];
    }
  }
  yield;
  // Where a shelf or ridge grows out of the floor: a dark crease round its foot, with fluid lying in
  // it. The raised ground wears this same material, so the crease runs up onto its flared side.
  for (const piece of pieces) {
    if (piece.kind === 'mound') continue;
    const reach = .5 + Math.min(1, piece.top) * .75, span = (piece.radius ?? piece.width / 2) + reach;
    const x1 = piece.x ?? Math.min(piece.x1, piece.x2), x2 = piece.x ?? Math.max(piece.x1, piece.x2);
    const z1 = piece.z ?? Math.min(piece.z1, piece.z2), z2 = piece.z ?? Math.max(piece.z1, piece.z2);
    for (let j = Math.max(0, Math.floor(pz(z1 - span, half))); j <= Math.min(half - 1, pz(z2 + span, half)); j++) {
      for (let i = Math.max(0, Math.floor(px(x1 - span, half))); i <= Math.min(half - 1, px(x2 + span, half)); i++) {
        const out = edgeDistance(piece, (i + .5) / half * 2 * hx - hx, (j + .5) / half * 2 * hz - hz);
        if (out < .06 || out > reach) continue;
        const near = (1 - out / reach) ** 1.5, o = (j * half + i) * 4;
        data[o] *= 1 - .55 * near;
        data[o + 2] = Math.min(255, data[o + 2] + near * 120);
      }
    }
  }
  const macro = new THREE.CanvasTexture(colorCanvas);
  const mask = new THREE.DataTexture(data, half, half);
  // Both are laid out with row 0 at the floor's -z edge, as the shader reads them.
  macro.flipY = false;
  for (const texture of [macro, mask]) {
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
  }
  // The second tissue's own surface texture (bio-textures.mjs), tiled like the first.
  const second = bioTexture(palette.surface ?? 'neural', [1, 1]);
  second.wrapS = second.wrapT = THREE.RepeatWrapping;
  return { macro, mask, second };
}

// Repetition-free sampling shared by the floor and the walls (after Inigo Quilez, "texture
// repetition"): each lookup picks one of eight offsets of the tile by a slowly varying index and
// blends the two nearest where they differ least.
const NO_TILE_GLSL = /* glsl */ `
  float groundHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float groundNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3. - 2. * f);
    return mix(mix(groundHash(i), groundHash(i + vec2(1., 0.)), u.x), mix(groundHash(i + vec2(0., 1.)), groundHash(i + vec2(1., 1.)), u.x), u.y);
  }
  // The offset index at uv. Lookups at the same uv (the colour and normal maps usually share
  // one) work it out once and pass it on.
  float noTileIndex(vec2 uv) { return groundNoise(uv * .35) * 8.; }
  vec4 textureNoTileAt(sampler2D samp, vec2 uv, float l) {
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    float f = fract(l);
    float ia = floor(l), ib = ia + 1.;
    vec4 a = textureGrad(samp, uv + sin(vec2(3., 7.) * ia), dx, dy);
    vec4 b = textureGrad(samp, uv + sin(vec2(3., 7.) * ib), dx, dy);
    return mix(a, b, smoothstep(.2, .8, f - .1 * dot(a - b, vec4(1.))));
  }
  vec4 textureNoTile(sampler2D samp, vec2 uv) { return textureNoTileAt(samp, uv, noTileIndex(uv)); }
  // The same lookup filtered over 2 pixels (sharp) and over 4 (wide: the average a pixel's
  // neighbourhood sees, for judging how much the surface varies inside it). Both share the
  // index, the offsets and the choice between them.
  void textureNoTileWide(sampler2D samp, vec2 uv, float l, out vec4 sharp, out vec4 wide) {
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    vec2 dx2 = dx * 2., dy2 = dy * 2., dx4 = dx * 4., dy4 = dy * 4.;
    float ia = floor(l);
    vec2 uvA = uv + sin(vec2(3., 7.) * ia), uvB = uv + sin(vec2(3., 7.) * (ia + 1.));
    // Most pixels lie wholly on one offset; those skip the second fetches (same result).
    float w = smoothstep(.3, .7, fract(l));
    if (w <= 0.) {
      sharp = textureGrad(samp, uvA, dx2, dy2);
      wide = textureGrad(samp, uvA, dx4, dy4);
    } else if (w >= 1.) {
      sharp = textureGrad(samp, uvB, dx2, dy2);
      wide = textureGrad(samp, uvB, dx4, dy4);
    } else {
      sharp = mix(textureGrad(samp, uvA, dx2, dy2), textureGrad(samp, uvB, dx2, dy2), w);
      wide = mix(textureGrad(samp, uvA, dx4, dy4), textureGrad(samp, uvB, dx4, dy4), w);
    }
  }
  // Toksvig: unit normals averaged over a few pixels come out shorter where they disagree (the
  // grooves between cells). That spread is how much rougher the highlight there must be.
  float normalSpread(vec4 wide) {
    float len = length(wide.xyz * 2. - 1.);
    return clamp((1. - len) / max(len, .05) * 5., 0., 1.);
  }
`;

// The normal map's anti-tiling index: the colour map's when both maps share a uv transform (the
// usual case, so the noise is not worked out twice), its own otherwise.
const NORMAL_INDEX = /* glsl */ `
    #ifdef USE_MAP
      float normalIndex = noTileMapIndex;
      if (vNormalMapUv != vMapUv) normalIndex = noTileIndex(vNormalMapUv);
    #else
      float normalIndex = noTileIndex(vNormalMapUv);
    #endif
    vec4 normalSharp, normalWide;
    textureNoTileWide(normalMap, vNormalMapUv, normalIndex, normalSharp, normalWide);`;

const GROUND_GLSL = NO_TILE_GLSL + LIFE_GLSL + /* glsl */ `
  varying vec3 vGroundWorld;
  uniform sampler2D groundMacro, groundMask, groundSecondMap;
  uniform vec2 groundExtent;
  uniform vec3 groundSecond, groundGlow, groundRoad;
  uniform float groundOn, groundDetail;
`;

const MAP_FRAGMENT = /* glsl */ `
  float groundWet = 0., groundShade = 1., groundBlend = 0., groundFilm = 0., groundRelief = .5;
  vec2 lifeAt = vGroundWorld.xz;
  vec4 groundMaskValue = vec4(1., 0., 0., 0.);
  #ifdef USE_MAP
    // On the side of raised ground the paint is laid outward with height: straight down, one line of
    // it would be drawn out into stripes from the lip to the foot.
    vec2 macroAt = vGroundWorld.xz + inverseTransformDirection(normalize(vNormal), viewMatrix).xz * vGroundWorld.y;
    vec2 macroUv = (macroAt + groundExtent) / (2. * groundExtent);
    vec4 macroValue = groundOn > .5 ? texture2D(groundMacro, macroUv) : vec4(.5);
    groundMaskValue = groundOn > .5 ? texture2D(groundMask, macroUv) : vec4(1., 0., 0., 0.);
    float noTileMapIndex = noTileIndex(vMapUv);
    vec4 baseTex = textureNoTileAt(map, vMapUv, noTileMapIndex);
    // The second tissue is a different surface altogether, at its own scale and angle.
    vec4 secondTex = textureNoTile(groundSecondMap, mat2(.8, -.6, .6, .8) * vMapUv * .62 + vec2(.37, .11));
    // Height-aware blend: the second tissue settles into the low parts of the first.
    float baseHeight = dot(baseTex.rgb, vec3(.333)), secondHeight = dot(secondTex.rgb, vec3(.333));
    float blendWeight = smoothstep(.0, .22, groundMaskValue.g + (secondHeight - baseHeight) * .9 - .3);
    groundBlend = blendWeight;
    vec3 albedo = mix(baseTex.rgb, secondTex.rgb * groundSecond, blendWeight);
    albedo *= macroValue.rgb * 2.;
    groundWet = groundMaskValue.b;
    groundShade = groundMaskValue.r;
    albedo *= .4 + .6 * groundShade;
    diffuseColor *= vec4(albedo, baseTex.a);
    groundRelief = lifeRelief(baseHeight);
    // The infection lies on the ground as the tissue's own texture does, which is rolled out over the
    // sides of raised ground (terrain-view.mjs), so its veins are no wider there. (Gradients outside
    // the branch, see below.)
    lifeAt = vMapUv * ${FLOOR_TILE.toFixed(1)};
    vec2 lifeDx = dFdx(lifeAt), lifeDy = dFdy(lifeAt);
    if (lifeCount > 0) {
      lifeRead(lifeAt, lifeDx, lifeDy, length(vViewPosition), groundDetail > .5);
      if (lifeEdge > -4.5) {
        diffuseColor.rgb = lifeStained(diffuseColor.rgb, groundRelief, lifeEdge);
        groundWet = mix(groundWet, mix(.5, 0., lifeWay.x), lifeRotten * (1. - lifeLip));
      }
    }
  #endif
`;

const NORMAL_FRAGMENT = /* glsl */ `
  float groundCrevice = 0.;
  #ifdef USE_NORMALMAP_TANGENTSPACE
    // Sampled pre-blurred over about two pixels (band-limited to what the screen can show), so no
    // groove is ever thinner than a pixel and no highlight can flicker between neighbours.
    ${NORMAL_INDEX}
    vec3 mapN = normalSharp.xyz * 2. - 1.;
    // Fluid lies in the low ground and fills the tissue's own hollows (the normal map keeps the
    // height in alpha), so a puddle has a crisp shore that follows the relief: a flat, dark, clear
    // film with matt tissue standing out of it, not one varnish over everything. It runs off
    // slopes, so the sides of the raised ground stay tissue.
    groundFilm = smoothstep(0., .2, groundWet - .42 + (.5 - normalSharp.a) * .7) * smoothstep(.62, .92, dot(normal, viewMatrix[1].xyz));
    float detailFade = groundDetail * (1. - smoothstep(3., 14., length(vViewPosition)));
    // (The gradients are taken outside the branch: inside, Direct3D would run it everywhere.)
    vec2 detailDx = dFdx(vNormalMapUv) * 9.4, detailDy = dFdy(vNormalMapUv) * 9.4;
    if (detailFade > .01) {
      vec2 detailUv = vNormalMapUv * 4.7 + .31;
      vec4 detail = textureGrad(normalMap, detailUv, detailDx, detailDy);
      detailFade *= 1. - .7 * groundFilm;
      mapN.xy += (detail.xy * 2. - 1.) * .7 * detailFade;
      // The same sample's height (alpha): fine crevices are darker and rougher than the crests, so
      // the ground stays sharp at the player's feet, where the colour map alone runs out of detail.
      diffuseColor.rgb *= mix(1., .62 + .76 * detail.a, detailFade);
      roughnessFactor = clamp(roughnessFactor + (.5 - detail.a) * .22 * detailFade, .05, 1.);
    }
    // Relief varies across the floor (smooth glossy sheets beside rough ridged tissue), and the
    // second tissue and puddles are smoother than the first, so no stretch reads as one pattern.
    float relief = mix(.35, 1.25, groundNoise(vGroundWorld.xz * .045 + 17.)) * mix(1., .45, groundBlend) * mix(1., .3, groundFilm);
    mapN.xy *= normalScale * relief;
    // Where the normal varies inside the pixel: the grooves between cells.
    groundCrevice = normalSpread(normalWide) * min(1., relief * 1.5);
    normal = normalize(tbn * mapN);
  #else
    #include <normal_fragment_maps>
    groundFilm = smoothstep(.36, .6, groundWet);
  #endif
  {
    // The torn lip of the rot stands up, and what it has eaten has sunk below the tissue round it.
    float close = groundDetail * (1. - smoothstep(8., 16., length(vViewPosition)));
    if (close > 0. && lifeCount > 0) {
      vec2 lean = lifeSlope(lifeAt);
      normal = normalize(normal - (viewMatrix * vec4(lean.x, 0., lean.y, 0.)).xyz * close);
    }
    roughnessFactor = mix(roughnessFactor, mix(.56, .85, max(lifeWay.x, lifeLip)), lifeRotten);
  }
  // (A film in a bruise in the shade would be black: it darkens less what is dark already.)
  diffuseColor.rgb *= mix(vec3(1.), vec3(.62, .52, .52), groundFilm * groundShade * smoothstep(.0, .12, dot(diffuseColor.rgb, vec3(.6, .3, .1))));
  roughnessFactor = mix(roughnessFactor, .24, groundFilm);
`;

// The coat of fluid. Where it only wets the tissue it follows the relief, so its highlight breaks up
// into the texture; where it pools it levels out into a clear mirror.
const COAT = film => /* glsl */ `#include <clearcoat_normal_fragment_begin>
  #ifdef USE_CLEARCOAT
    clearcoatNormal = normalize(mix(clearcoatNormal, normal, mix(.7, .06, ${film})));
  #endif`;

// The key light stands low beyond the first node, so on level fluid its shine would end some way off
// and leave the ground at the player's feet dull. Near the eye the film leans toward the light by a
// hair, which draws the road of light on up to where the player stands.
const GROUND_ROAD = /* glsl */ `
  #ifdef USE_CLEARCOAT
    clearcoatNormal = normalize(clearcoatNormal + (viewMatrix * vec4(groundRoad, 0.)).xyz * (1. - smoothstep(3., 16., length(vViewPosition))));
  #endif`;

// The grooves between cells are crevices: rougher inside, and with most of the surroundings
// hidden from them, so their reflection is spread and dimmed (specular occlusion).
const CREVICE = name => /* glsl */ `
  material.roughness = max(material.roughness, ${name} * .3);
  material.specularColor *= 1. - ${name} * .5;
  material.specularF90 *= 1. - ${name} * .5;`;

// Glowing veins, in the arenas whose palette has a glow (elsewhere it would add exactly zero, so
// the shader leaves it out; the arena is part of the program's cache key).
const GROUND_GLOW = /* glsl */ `
  totalEmissiveRadiance += groundGlow * groundMaskValue.a * (.55 + .45 * sin(causticTime * 1.3 + vGroundWorld.x * .2 + vGroundWorld.z * .13));`;

// The infection's own light: its veins lie in the hollows, so the crests stand dark against them. And
// the healing front, a bright line that leaves the floor's own vessels full of light for a moment.
const GROUND_LIFE = /* glsl */ `
  totalEmissiveRadiance *= 1. - .85 * lifeRotten;
  totalEmissiveRadiance += lifeGlow * (1.35 - groundRelief) + lifeEmber(groundRelief);
  if (lifeWave.w > 0.) totalEmissiveRadiance += lifeMended(distance(lifeAt, lifeWave.xy), length(lifeDx) + length(lifeDy), groundRelief, diffuseColor.rgb, groundMaskValue.a);`;

// Patches a floor material in place with the ground treatment and the floor caustics.
// `time` and `detail` are shared { value } uniforms; `maps` comes from paintGround (or null).
export function patchGround(material, { time, area, maps, detail }) {
  const palette = GROUND[area] ?? GROUND.artery;
  const [hx, hz] = GROUND_EXTENT;
  const uniforms = {
    ...LIFE, ...causticUniforms(time, area),
    groundMacro: { value: maps?.macro ?? null }, groundMask: { value: maps?.mask ?? null },
    groundSecondMap: { value: maps?.second ?? null },
    groundOn: { value: maps ? 1 : 0 }, groundDetail: detail,
    groundExtent: { value: new THREE.Vector2(hx, hz) },
    groundSecond: { value: new THREE.Vector3(...palette.second) },
    groundGlow: { value: new THREE.Vector3(...(palette.glow ?? [0, 0, 0])) },
    groundRoad: { value: keyDirection(area).setY(0).normalize().multiplyScalar(palette.road ?? 0) },
  };
  material.userData.ground = uniforms;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vGroundWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vGroundWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = GROUND_GLSL + CAUSTIC_GLSL + shader.fragmentShader
      .replace('#include <map_fragment>', MAP_FRAGMENT)
      .replace('#include <normal_fragment_maps>', NORMAL_FRAGMENT)
      .replace('#include <clearcoat_normal_fragment_begin>', COAT('groundFilm') + GROUND_ROAD)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${causticTerm('vGroundWorld')}
        ${palette.glow ? GROUND_GLOW : ''}
        ${GROUND_LIFE}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        ${CREVICE('groundCrevice')}
        #ifdef USE_CLEARCOAT
          material.clearcoat = mix(material.clearcoat, 1., groundFilm);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, .06, groundFilm);
          // Dead tissue glistens, but it is no mirror: a road of light over it would read as tar.
          material.clearcoat *= 1. - .9 * lifeRotten;
        #endif
        // And its shine is its own colour: under a white one every arena's rot is the same leather.
        material.specularColor *= mix(vec3(1.), diffuseColor.rgb / (max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) + .02) * 1.1 + .08, lifeRotten);
        material.specularF90 *= 1. - .75 * lifeRotten;`);
  };
  material.customProgramCacheKey = () => 'ground-' + area;
  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------- walls and canopy

// The curved walls and the canopy overhead get the same treatment as the floor, worked out in 3D
// world space (no painted map, so no seam where the wall closes on itself): repetition-free
// sampling, a second tissue blended in by height, broad colour variation, relief that changes
// across the surface, vessels climbing the walls and crossing the canopy (glowing in the brain and
// inner ear), wet streaks running down the walls, a contact shadow where the walls meet the floor,
// and the translucent-tissue rim glow (surface-fx.mjs addTissueSheen) on top.
// The lattice the shell's 3D noise reads: shellHash's random value at every point of a 64-point
// cube that then repeats. Walls and canopy take about a dozen octaves of noise per pixel, so
// looking these values up instead of hashing them afresh is most of what they used to cost.
// The graphics card fills it in itself (bakeShellNoise): the hash turns on the last bits of its
// own arithmetic, so only the card's values put the vessels and blotches where they were.
const NOISE_SIZE = 64;
const SHELL_HASH = /* glsl */ `
  float shellHash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
`;
let noiseTarget = null;
export function bakeShellNoise(renderer) {
  noiseTarget = new THREE.WebGL3DRenderTarget(NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, { depthBuffer: false });
  // Set on the texture itself: three.js (r169) ignores a 3D target's texture options.
  Object.assign(noiseTarget.texture, {
    format: THREE.RedFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, generateMipmaps: false,
  });
  const material = new THREE.ShaderMaterial({
    uniforms: { layer: { value: 0 } }, depthTest: false, depthWrite: false,
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
    // Points 64 apart share a value, worked out for -16 to 47: the range the shader's broad
    // octaves and their offsets (+41 chooses where vessels run) fall in.
    fragmentShader: `uniform float layer; ${SHELL_HASH}
      void main() {
        vec3 point = vec3(floor(gl_FragCoord.xy), layer);
        gl_FragColor = vec4(shellHash(point - 64. * step(48., point)));
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene(), camera = new THREE.Camera();
  scene.add(quad);
  const previous = renderer.getRenderTarget();
  for (let layer = 0; layer < NOISE_SIZE; layer++) {
    material.uniforms.layer.value = layer;
    renderer.setRenderTarget(noiseTarget, layer);
    renderer.render(scene, camera);
  }
  renderer.setRenderTarget(previous);
  quad.geometry.dispose();
  material.dispose();
}

const SHELL_GLSL = NO_TILE_GLSL + LIFE_GLSL + /* glsl */ `
  varying vec3 vShellWorld;
  uniform sampler2D shellSecondMap;
  uniform highp sampler3D shellNoiseMap;
  #define NOISE_SIZE ${NOISE_SIZE.toFixed(1)}
  uniform vec3 shellSecond, shellVein, shellGlow, shellInner, sheenTint;
  uniform float shellWall, shellFoot, shellDetail, sheenStrength, shellTime, shellBeat;
  ${SHELL_HASH}
  // Value noise from a baked lattice (bakeShellNoise): one filtered read in place of eight hashes.
  // The smoothstep between lattice points is applied to the coordinate before the hardware blends.
  float shellNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    return textureLod(shellNoiseMap, (i + f * f * (3. - 2. * f) + .5) / NOISE_SIZE, 0.).r;
  }
  float shellFbm(vec3 p) {
    vec3 shift = vec3(13.1, 7.3, 3.7), q = p * 2.07 + shift;
    float v = .5 * shellNoise(p) + .25 * shellNoise(q);
    // Low detail stops at the two broad octaves, brought up to the same range.
    if (shellDetail < .5) return v * 1.25;
    q = q * 2.07 + shift;
    return v + .125 * shellNoise(q) + .0625 * shellNoise(q * 2.07 + shift);
  }
  // Branching vessels: the crest lines of warped noise, kept to some stretches of the surface.
  float shellVessels(vec3 p) {
    // Most of the surface carries none: there the warped crests need not be found at all.
    float present = smoothstep(.42, .62, shellNoise(p * .23 + 41.));
    if (present <= 0.) return 0.;
    vec3 warp = vec3(shellNoise(p * .5), shellNoise(p * .5 + 17.), shellNoise(p * .5 + 31.)) - .5;
    float ridge = 1. - abs(shellNoise(p + warp * 2.2) * 2. - 1.);
    if (shellDetail < .5) return smoothstep(.93, .985, ridge) * present; // Low detail: the main branches.
    float fine = 1. - abs(shellNoise(p * 2.3 + warp * 3. + 5.) * 2. - 1.);
    return (smoothstep(.93, .985, ridge) + smoothstep(.95, .99, fine) * .55) * present;
  }
`;

const SHELL_MAP = /* glsl */ `
  float shellWet = 0., shellBlend = 0., shellVesselMask = 0., shellThin = 0., shellHeight = .5;
  // The anti-tiling index comes from the place in the chamber, not from the map's own coordinates:
  // those start again where the wall closes on itself, which would leave a seam up the wall.
  float shellIndex = shellNoise(vShellWorld * .08) * 8.;
  #ifdef USE_MAP
    vec3 sw = vShellWorld;
    float noTileMapIndex = shellIndex;
    vec4 baseTex = textureNoTileAt(map, vMapUv, noTileMapIndex);
    vec4 secondTex = shellDetail > .5 ? textureNoTile(shellSecondMap, mat2(.8, -.6, .6, .8) * vMapUv * .7 + vec2(.2, .53)) : baseTex;
    float baseHeight = dot(baseTex.rgb, vec3(.333)), secondHeight = dot(secondTex.rgb, vec3(.333));
    // Low detail keeps to the first tissue, without working out where the second would lie.
    if (shellDetail >= .5) shellBlend = smoothstep(.0, .22, shellFbm(sw * .045) + (secondHeight - baseHeight) * .9 - .42) * min(1., shellDetail * 2. - 1.); // (eased out by World.fadeDetail)
    vec3 albedo = mix(baseTex.rgb, secondTex.rgb * shellSecond, shellBlend);
    // Broad blotches of lighter and darker tissue; the lighter ones are thin, and let light through.
    float broad = shellFbm(sw * .028 + 3.);
    albedo *= .68 + .62 * broad;
    shellThin = .16 + .84 * smoothstep(.36, .62, broad);
    // Vessels: on the walls they run mostly upward; on the canopy they spread across it.
    vec3 vesselSpace = shellWall > .5 ? sw * vec3(.16, .07, .16) : sw * vec3(.14, .3, .14);
    shellVesselMask = shellVessels(vesselSpace);
    albedo = mix(albedo, albedo * shellVein, min(1., shellVesselMask) * .85);
    if (shellWall > .5) {
      // Wet streaks running down the walls: long in height, narrow around the chamber. They end
      // 19 m up (above that they are exactly dry, so the noise is not worked out there).
      if (sw.y < 19.) {
        float streak = shellNoise(vec3(sw.x * .55, sw.y * .035, sw.z * .55)) * .7 + shellNoise(vec3(sw.x * 1.6, sw.y * .09, sw.z * 1.6)) * .3;
        shellWet = smoothstep(.56, .78, streak) * smoothstep(19., 4., sw.y);
      }
      // Fluid gathered along the foot of the wall, its edge wavering as it laps. The tide line
      // never rises past .83 m, so higher up it adds nothing.
      if (sw.y < .9) {
        float tide = .5 + .25 * shellNoise(vec3(sw.x * .7, shellTime * .25, sw.z * .7));
        shellWet = max(shellWet, 1. - smoothstep(tide - .12, tide + .08, sw.y));
      }
      // Fluid running down the wall: thin rivulets, each in its own lane around the chamber,
      // a bead at the front sliding down and a glossy trail drying behind it.
      float lane = atan(sw.z, sw.x) * 70.;
      float laneId = floor(lane);
      float laneRandom = shellHash(vec3(laneId, 3.1, 7.7));
      if (laneRandom > .55) {
        float across = abs(fract(lane) - .5 - (laneRandom - .75) * .6);
        float speed = .55 + laneRandom * 1.1;
        float travel = 13.;
        float head = 15.5 - fract(shellTime * speed / travel + laneRandom * 7.) * travel;
        float behind = sw.y - head;
        float rivulet = (1. - smoothstep(.03, .09, across)) * step(0., behind) * exp(-behind * .32) * smoothstep(-.2, .1, behind + .05);
        float bead = (1. - smoothstep(.05, .14, length(vec2(across, (sw.y - head) * 2.2))));
        shellWet = max(shellWet, min(1., rivulet + bead) * smoothstep(-.5, 2.5, sw.y));
      }
      // Where it meets the floor it sits in shadow, over a height of shellFoot metres.
      albedo *= mix(.45, 1., smoothstep(-.3, shellFoot, sw.y));
      shellThin *= smoothstep(.06, 1.9, sw.y / shellFoot) * mix(1., .4, smoothstep(9., 20., sw.y));
    } else {
      // Moisture gathers in drips across the canopy.
      shellWet = smoothstep(.62, .82, shellNoise(sw * vec3(.3, .3, .3) + 9.)) * .8;
    }
    albedo *= mix(1., .7, shellWet);
    diffuseColor *= vec4(albedo, baseTex.a);
    // The infection climbs the foot of the wall: the floor's own pattern goes on up it, as if that
    // lay folded out flat behind its foot. (Outward from the middle, not along the wall's own relief,
    // which would crease the pattern; and no higher than where the wall leans in to become the roof.)
    vec2 lifeOn = sw.xz * (1. + max(0., sw.y) / max(1., length(sw.xz)));
    vec2 lifeDx = dFdx(lifeOn), lifeDy = dFdy(lifeOn);
    if (lifeCount > 0 && shellWall > .5 && sw.y < 6.) {
      lifeRead(lifeOn, lifeDx, lifeDy, 14., shellDetail > .5);
      lifeEdge -= max(0., sw.y) * .22;
      float fading = 1. - smoothstep(2.5, 6., sw.y);
      lifeGlow *= fading;
      if (lifeEdge > -4.5) {
        diffuseColor.rgb = mix(diffuseColor.rgb, lifeStained(diffuseColor.rgb, lifeRelief(baseHeight), lifeEdge), fading);
        lifeRotten *= fading;
        shellWet = mix(shellWet, .5 - .5 * lifeWay.x, lifeRotten);
      }
    }
    // As the nodes fail the whole chamber sickens, wall by wall: its vessels blacken and its light goes.
    float lifeSeep = lifeRoom <= .02 ? 0. : smoothstep(-.05, .1, lifeRoom * 1.1 - broad);
    diffuseColor.rgb = mix(diffuseColor.rgb, lifeDead(diffuseColor.rgb, lifeRot, lifeRelief(baseHeight)), lifeSeep * .8);
    shellThin *= (1. - .75 * lifeRotten) * (1. - .7 * lifeSeep);
    diffuseColor.rgb *= 1. - .6 * lifeSeep * min(1., shellVesselMask);
  #endif
`;

const SHELL_NORMAL = /* glsl */ `
  float shellCrevice = 0.;
  #ifdef USE_NORMALMAP_TANGENTSPACE
    // (Sampled like the floor's, see above.)
    vec4 normalSharp, normalWide;
    textureNoTileWide(normalMap, vNormalMapUv, shellIndex, normalSharp, normalWide);
    vec3 mapN = normalSharp.xyz * 2. - 1.;
    shellHeight = normalSharp.a;
    // Up close the wall breaks into finer pores and creases, fading out before it can shimmer.
    float shellNear = shellDetail * (1. - smoothstep(3., 12., length(vViewPosition)));
    // (The gradients are taken outside the branch: inside, Direct3D would run it everywhere.)
    vec2 detailDx = dFdx(vNormalMapUv) * 10.6, detailDy = dFdy(vNormalMapUv) * 10.6;
    if (shellNear > .01) {
      vec2 detailUv = vNormalMapUv * 5.3 + .47;
      vec4 detail = textureGrad(normalMap, detailUv, detailDx, detailDy);
      mapN.xy += (detail.xy * 2. - 1.) * .6 * shellNear;
      diffuseColor.rgb *= mix(1., .62 + .76 * detail.a, shellNear);
    }
    float relief = mix(.35, 1.3, shellNoise(vShellWorld * .05 + 7.)) * mix(1., .5, shellBlend) * mix(1., .45, shellWet);
    mapN.xy *= normalScale * relief;
    shellCrevice = normalSpread(normalWide) * min(1., relief * 1.5);
    normal = normalize(tbn * mapN);
  #else
    #include <normal_fragment_maps>
  #endif
`;

// Lit from within: behind the chamber lies more living tissue, and where the wall is thin its light
// comes through, deep and saturated, with the fibres and the vessels in the wall dark against it.
// It swells a little with each heartbeat (in the heart itself, a lot: GROUND's beat). Without it the far side of the chamber is a black hole.
const SHELL_LIGHT = beat => /* glsl */ `
  #if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
    shellThin *= vColor.r; // Dark in the creases between the wall's muscle columns.
  #endif
  totalEmissiveRadiance += shellInner * shellThin * (.35 + 1.3 * shellHeight) * (1. - .8 * min(1., shellVesselMask)) * (.86 + ${beat.toFixed(2)} * shellBeat);`;
// The walls stand behind everything, so a little less of the haze is laid over them: the chamber's
// shape still reads from its far end.
const SHELL_FOG = /* glsl */ `
  #ifdef USE_FOG
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, (1. - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth)) * .82);
  #endif`;

// Patches a wall ('wall') or canopy ('canopy') material in place. `detail` is a shared { value }.
// Shared clock for the running fluid on every wall (world.mjs advances it).
export const SHELL_TIME = { value: 0 };

// `foot`: how high the floor's shadow climbs. The chamber's own wall stands in it to head height;
// a fold or a hair standing on the floor would be black from end to end.
export function patchShell(material, { area, kind, detail, sheenTint = 0xffc4b4, sheenStrength = .2, foot = 3.2 }) {
  const palette = GROUND[area] ?? GROUND.artery;
  const second = typeof document === 'undefined' ? null : bioTexture(palette.surface ?? 'neural', [1, 1]);
  if (second) second.wrapS = second.wrapT = THREE.RepeatWrapping;
  const uniforms = {
    ...LIFE, shellSecondMap: { value: second }, shellNoiseMap: { value: noiseTarget?.texture ?? null }, shellDetail: detail,
    shellWall: { value: kind === 'wall' ? 1 : 0 }, shellFoot: { value: foot }, shellTime: SHELL_TIME,
    shellSecond: { value: new THREE.Vector3(...palette.second) },
    shellVein: { value: new THREE.Vector3(...palette.vein) },
    shellGlow: { value: new THREE.Vector3(...(palette.glow ?? [0, 0, 0])) },
    shellInner: { value: new THREE.Vector3(...(kind === 'canopy' && palette.innerRoof || palette.inner)) }, shellBeat: VESSEL_BEAT,
    sheenTint: { value: new THREE.Color(sheenTint) }, sheenStrength: { value: sheenStrength },
  };
  material.userData.shell = uniforms;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vShellWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_INSTANCING
        vShellWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vShellWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #endif`);
    shader.fragmentShader = SHELL_GLSL + shader.fragmentShader
      .replace('#include <map_fragment>', SHELL_MAP)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .12, shellWet);`)
      .replace('#include <normal_fragment_maps>', SHELL_NORMAL)
      .replace('#include <clearcoat_normal_fragment_begin>', COAT('shellWet'))
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${palette.glow ? 'totalEmissiveRadiance += shellGlow * min(1., shellVesselMask);' : ''}
        ${SHELL_LIGHT(palette.beat ?? .22)}
        totalEmissiveRadiance += lifeGlow * (1.35 - shellHeight);
        if (lifeWave.w > 0.) totalEmissiveRadiance += .6 * lifeMended(distance(vShellWorld.xz, lifeWave.xy) + max(0., vShellWorld.y) * .7, .05, shellHeight, diffuseColor.rgb, min(1., shellVesselMask));`)
      .replace('#include <fog_fragment>', SHELL_FOG)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        ${CREVICE('shellCrevice')}
        #ifdef USE_CLEARCOAT
          material.clearcoat = mix(material.clearcoat, 1., shellWet);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, .05, shellWet);
        #endif`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        {
          // Translucent tissue: light scattering through thin membranes glows along turned edges.
          float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          totalEmissiveRadiance += diffuseColor.rgb * sheenTint * pow(1.0 - facing, 2.6) * sheenStrength;
        }`);
  };
  material.customProgramCacheKey = () => 'shell-' + kind + '-' + area;
  material.needsUpdate = true;
  return material;
}
