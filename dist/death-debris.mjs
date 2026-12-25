// Debris that is visibly part of the pathogen that died. A torn fragment is a curved, jagged
// piece of body wall: its outer face wears the species' own baked skin (colour, normal,
// roughness and glow maps sampled from a random patch of the model's texture atlas at the
// body's own texel density) and its inner face and torn edges are raw, wet tissue. Wet gore
// chunks and puddles get a procedural flesh texture with veins, mottling and clotted rims, so
// nothing that flies out of a pathogen is a flat-coloured shape.
import * as THREE from './vendor/three.module.js';

const TAU = Math.PI * 2;
const SAMPLES = 160;

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function canvas(size) {
  const element = document.createElement('canvas');
  element.width = element.height = size;
  return element;
}

// A tangent-space normal map from a canvas's luminance (wraps, so tiles stay seamless).
function normalFrom(source, strength, wrap = true) {
  const size = source.width;
  const data = source.getContext('2d').getImageData(0, 0, size, size).data;
  const out = canvas(size);
  const context = out.getContext('2d');
  const image = context.createImageData(size, size);
  const at = (x, y) => {
    if (wrap) { x = (x + size) % size; y = (y + size) % size; } else { x = Math.max(0, Math.min(size - 1, x)); y = Math.max(0, Math.min(size - 1, y)); }
    const i = (y * size + x) * 4;
    return (data[i] * .4 + data[i + 1] * .4 + data[i + 2] * .2) / 255 * (data[i + 3] / 255);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const length = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      image.data[i] = 127.5 * (1 + dx / length);
      image.data[i + 1] = 127.5 * (1 + dy / length);
      image.data[i + 2] = 127.5 * (1 + 1 / length);
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return out;
}

function texture(element, color = true, repeat = true) {
  const map = new THREE.CanvasTexture(element);
  if (color) map.colorSpace = THREE.SRGBColorSpace;
  if (repeat) map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

// Raw tissue, near white so each chunk is tinted by its species' gore colour: lumpy cells,
// dark branching vessels and pale fat flecks. Tiles seamlessly.
let flesh = null, splat = null;
export const fleshTextures = () => flesh ??= paintFlesh();
export const splatTextures = () => splat ??= paintSplat();
// Paints both ahead of the first use, one at a time.
export function* prepareDebris() {
  fleshTextures();
  yield;
  splatTextures();
  yield;
}
function paintFlesh(size = 256) {
  const element = canvas(size);
  const context = element.getContext('2d');
  const random = seeded(90211);
  context.fillStyle = '#d9d2cf';
  context.fillRect(0, 0, size, size);
  const wrapped = draw => { for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) draw(ox, oy); };
  // Cells: soft light and dark lumps.
  for (let i = 0; i < 260; i++) {
    const x = random() * size, y = random() * size, r = size * (.02 + random() * .07);
    const light = random() < .55;
    const shade = light ? 255 : 120 + random() * 60;
    wrapped((ox, oy) => {
      const gradient = context.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gradient.addColorStop(0, `rgba(${shade},${shade * .94},${shade * .92},${light ? .35 : .3})`);
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      context.fillStyle = gradient;
      context.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    });
  }
  // Vessels: thin dark branching lines.
  context.lineCap = 'round';
  for (let v = 0; v < 9; v++) {
    let x = random() * size, y = random() * size, angle = random() * TAU, width = 1.6 + random() * 2.2;
    const path = [[x, y]];
    for (let step = 0; step < 24 && width > .3; step++) {
      angle += (random() - .5) * .9;
      x += Math.cos(angle) * size * .03; y += Math.sin(angle) * size * .03;
      path.push([x, y]);
      width *= .95;
    }
    wrapped((ox, oy) => {
      context.strokeStyle = 'rgba(70,24,30,.55)';
      context.lineWidth = 1.4 + v % 3;
      context.beginPath();
      path.forEach(([px, py], i) => (i ? context.lineTo(px + ox, py + oy) : context.moveTo(px + ox, py + oy)));
      context.stroke();
    });
  }
  // Fat and membrane flecks.
  for (let i = 0; i < 70; i++) {
    const x = random() * size, y = random() * size, r = 1 + random() * 2.5;
    context.fillStyle = `rgba(255,250,235,${.4 + random() * .4})`;
    context.beginPath(); context.arc(x, y, r, 0, TAU); context.fill();
  }
  const map = texture(element);
  const normalMap = texture(normalFrom(element, 5), false);
  return { map, normalMap };
}

// A wet puddle: irregular body, satellite droplets, a streak or two, mottled clots inside and a
// darker dried rim. White and grey only, so each puddle is tinted by its gore. Its normal map
// gives the pool a raised, glistening edge.
function paintSplat(size = 256) {
  const element = canvas(size);
  const context = element.getContext('2d');
  const random = seeded(4711);
  const c = size / 2;
  const blob = (x, y, radius, alpha, shade = 255) => {
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, `rgba(${shade},${shade},${shade},${alpha})`);
    gradient.addColorStop(.72, `rgba(${shade},${shade},${shade},${alpha * .88})`);
    gradient.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    context.fillStyle = gradient;
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  };
  // Body: a ring of overlapping lobes gives an irregular edge.
  blob(c, c, size * .28, .95);
  for (let i = 0; i < 12; i++) {
    const angle = i / 12 * TAU + random() * .4, reach = size * (.1 + random() * .12);
    blob(c + Math.cos(angle) * reach, c + Math.sin(angle) * reach, size * (.1 + random() * .08), .92);
  }
  // Streaks thrown outward, ending in a drop.
  for (let i = 0; i < 5; i++) {
    const angle = random() * TAU, from = size * .22, to = size * (.33 + random() * .13);
    context.strokeStyle = 'rgba(235,235,235,.85)';
    context.lineCap = 'round';
    context.lineWidth = size * (.012 + random() * .02);
    context.beginPath();
    context.moveTo(c + Math.cos(angle) * from, c + Math.sin(angle) * from);
    context.lineTo(c + Math.cos(angle) * to, c + Math.sin(angle) * to);
    context.stroke();
    blob(c + Math.cos(angle) * to, c + Math.sin(angle) * to, size * (.02 + random() * .02), .9);
  }
  // Satellite droplets.
  for (let i = 0; i < 22; i++) {
    const angle = random() * TAU, reach = size * (.25 + random() * .2);
    blob(c + Math.cos(angle) * reach, c + Math.sin(angle) * reach, size * (.008 + random() * .03), .88);
  }
  // Clots: darker lumps inside the pool (keep alpha, darken colour).
  context.globalCompositeOperation = 'source-atop';
  for (let i = 0; i < 40; i++) {
    const angle = random() * TAU, reach = random() * size * .26;
    const x = c + Math.cos(angle) * reach, y = c + Math.sin(angle) * reach, r = size * (.012 + random() * .04);
    const gradient = context.createRadialGradient(x, y, 0, x, y, r);
    const shade = random() < .7 ? 120 + random() * 50 : 255;
    gradient.addColorStop(0, `rgba(${shade},${shade},${shade},.55)`);
    gradient.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    context.fillStyle = gradient;
    context.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Dried rim: the pool darkens where it thins out.
  const rim = context.createRadialGradient(c, c, size * .18, c, c, size * .42);
  rim.addColorStop(0, 'rgba(0,0,0,0)');
  rim.addColorStop(.7, 'rgba(40,40,40,.28)');
  rim.addColorStop(1, 'rgba(20,20,20,.55)');
  context.fillStyle = rim;
  context.fillRect(0, 0, size, size);
  context.globalCompositeOperation = 'source-over';
  const map = texture(element, true, false);
  const normalMap = texture(normalFrom(element, 3.5, false), false, false);
  return { map, normalMap };
}

// A lumpy wet chunk of tissue instead of a faceted gem.
export function lumpGeometry(seed = 17) {
  const random = seeded(seed);
  const geometry = new THREE.IcosahedronGeometry(.5, 1);
  const position = geometry.attributes.position;
  const offsets = new Map();
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    if (!offsets.has(key)) offsets.set(key, .78 + random() * .4);
    v.multiplyScalar(offsets.get(key));
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.deleteAttribute('normal');
  const merged = mergeByPosition(geometry);
  merged.computeVertexNormals();
  return merged;
}

function mergeByPosition(geometry) {
  const position = geometry.attributes.position, uv = geometry.attributes.uv;
  const keys = new Map(), positions = [], uvs = [], index = [];
  for (let i = 0; i < position.count; i++) {
    const key = `${position.getX(i).toFixed(4)},${position.getY(i).toFixed(4)},${position.getZ(i).toFixed(4)}`;
    let at = keys.get(key);
    if (at === undefined) {
      at = positions.length / 3;
      keys.set(key, at);
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      uvs.push(uv.getX(i), uv.getY(i));
    }
    index.push(at);
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.setIndex(index);
  return merged;
}

// A torn piece of body wall: a domed, jagged plate (+z faces out of the body) with thickness.
// Group 0 is the outer skin, group 1 the raw inner face and torn edge. The first `outer`
// vertices are the skin; `base` holds their planar coordinates so each spawn can map them onto
// a fresh patch of the species' atlas.
export function fragmentGeometry(seed, { aspect = 1, curl = .45, thick = .2, segments = 11, rings = 3 } = {}) {
  const random = seeded(seed);
  const edge = Array.from({ length: segments }, (_, i) => .5 * (.62 + random() * .38) * (i % 2 ? .82 : 1));
  const positions = [], uvs = [], base = [], index = [];
  const vertex = (x, y, z, u, v) => { positions.push(x, y, z); uvs.push(u, v); return positions.length / 3 - 1; };
  const surface = (sign, shrink, depth) => {
    const ids = [];
    const point = (x, y) => {
      const lump = (random() - .5) * .05;
      const z = -curl * (x * x + y * y) * 2 + lump - depth;
      return vertex(x * shrink, y * shrink, z, x * 1.8 + .5, y * 1.8 + .5);
    };
    ids.push([point(0, 0)]);
    for (let r = 1; r <= rings; r++) {
      const ring = [];
      for (let s = 0; s < segments; s++) {
        const angle = s / segments * TAU;
        const reach = edge[s] * r / rings;
        ring.push(point(Math.cos(angle) * reach * aspect, Math.sin(angle) * reach));
      }
      ids.push(ring);
    }
    const tri = (a, b, c) => (sign > 0 ? index.push(a, b, c) : index.push(a, c, b));
    for (let s = 0; s < segments; s++) tri(ids[0][0], ids[1][s], ids[1][(s + 1) % segments]);
    for (let r = 1; r < rings; r++) {
      for (let s = 0; s < segments; s++) {
        const n = (s + 1) % segments;
        tri(ids[r][s], ids[r + 1][s], ids[r + 1][n]);
        tri(ids[r][s], ids[r + 1][n], ids[r][n]);
      }
    }
    return ids[rings];
  };
  const outerRim = surface(1, 1, 0);
  const outer = positions.length / 3;
  for (let i = 0; i < outer; i++) base.push(positions[i * 3], positions[i * 3 + 1]);
  const outerCount = index.length;
  const innerRim = surface(-1, .88, thick);
  // Torn edge: its own vertices so it shades crisply against both faces.
  for (let s = 0; s < segments; s++) {
    const n = (s + 1) % segments;
    const copy = id => vertex(positions[id * 3], positions[id * 3 + 1], positions[id * 3 + 2], s / segments * 2, positions[id * 3 + 2] < -thick * .5 ? 0 : .25);
    const a = copy(outerRim[s]), b = copy(outerRim[n]), c = copy(innerRim[n]), d = copy(innerRim[s]);
    index.push(a, d, c, a, c, b);
  }
  // Centre the plate on its own volume.
  let mz = 0;
  for (let i = 2; i < positions.length; i += 3) mz += positions[i];
  mz /= positions.length / 3;
  for (let i = 2; i < positions.length; i += 3) positions[i] -= mz;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  geometry.addGroup(0, outerCount, 0);
  geometry.addGroup(outerCount, index.length - outerCount, 1);
  geometry.userData = { outer, base: new Float32Array(base), aspect };
  return geometry;
}

// Where on a species' atlas its skin lives, and how much atlas a unit of body covers.
const skins = new WeakMap();
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
export function skinOf(mesh) {
  const geometry = mesh?.geometry, material = Array.isArray(mesh?.material) ? mesh.material[0] : mesh?.material;
  if (!geometry?.attributes.uv || !material?.map) return null;
  let skin = skins.get(geometry);
  if (!skin) {
    const position = geometry.attributes.position, uv = geometry.attributes.uv, index = geometry.index;
    const triangles = (index ? index.count : position.count) / 3;
    const corner = (t, k) => (index ? index.getX(t * 3 + k) : t * 3 + k);
    const weights = new Float32Array(triangles);
    let world = 0, atlas = 0;
    for (let t = 0; t < triangles; t++) {
      const i = corner(t, 0), j = corner(t, 1), k = corner(t, 2);
      a.fromBufferAttribute(position, i); b.fromBufferAttribute(position, j); c.fromBufferAttribute(position, k);
      const area = b.sub(a).cross(c.sub(a)).length() / 2;
      const ux = uv.getX(j) - uv.getX(i), uy = uv.getY(j) - uv.getY(i), vx = uv.getX(k) - uv.getX(i), vy = uv.getY(k) - uv.getY(i);
      const uvArea = Math.abs(ux * vy - uy * vx) / 2;
      world += area; atlas += uvArea;
      // Favour triangles whose texel density is typical: they sit inside a UV island, not on a seam.
      weights[t] = (t ? weights[t - 1] : 0) + area;
    }
    const random = seeded(geometry.id * 7919 + 13);
    const centres = new Float32Array(SAMPLES * 2);
    for (let s = 0; s < SAMPLES; s++) {
      const pick = random() * weights[triangles - 1];
      let lo = 0, hi = triangles - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (weights[mid] < pick) lo = mid + 1; else hi = mid; }
      let r1 = random(), r2 = random();
      if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
      const i = corner(lo, 0), j = corner(lo, 1), k = corner(lo, 2);
      centres[s * 2] = uv.getX(i) + (uv.getX(j) - uv.getX(i)) * r1 + (uv.getX(k) - uv.getX(i)) * r2;
      centres[s * 2 + 1] = uv.getY(i) + (uv.getY(j) - uv.getY(i)) * r1 + (uv.getY(k) - uv.getY(i)) * r2;
    }
    skin = { centres: rankByDetail(centres, material.map), density: Math.sqrt(atlas / Math.max(1e-9, world)) };
    skins.set(geometry, skin);
  }
  const scale = new THREE.Vector3();
  mesh.getWorldScale(scale);
  return { material, centres: skin.centres, density: skin.density, scale: Math.max(1e-4, (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3) };
}

// Reorders the sampled patch centres so the ones with the most surface detail come first, and
// keeps only the more detailed half: a boss whose hide is mostly one smooth colour (the
// thrombus's pale fibrin) still sheds pieces showing its veins, ridges and mottling, and no
// fragment lands on an empty corner of the atlas. Reads the texture once, small, per species.
const DETAIL_SIZE = 96;
function rankByDetail(centres, map) {
  const image = map?.image;
  if (!image || typeof document === 'undefined') return centres;
  let data;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = DETAIL_SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, DETAIL_SIZE, DETAIL_SIZE);
    data = context.getImageData(0, 0, DETAIL_SIZE, DETAIL_SIZE).data;
  } catch {
    return centres;
  }
  const luma = (x, y) => {
    const i = (Math.min(DETAIL_SIZE - 1, Math.max(0, y)) * DETAIL_SIZE + Math.min(DETAIL_SIZE - 1, Math.max(0, x))) * 4;
    return (data[i] * .3 + data[i + 1] * .55 + data[i + 2] * .15) / 255;
  };
  const count = centres.length / 2, scored = [];
  for (let s = 0; s < count; s++) {
    // The atlas position the material shows for this raw UV (gltfpack's texture transform).
    const u = centres[s * 2] * map.repeat.x + map.offset.x, v = centres[s * 2 + 1] * map.repeat.y + map.offset.y;
    const px = Math.round(u * (DETAIL_SIZE - 1)), py = Math.round((map.flipY ? 1 - v : v) * (DETAIL_SIZE - 1));
    let sum = 0, square = 0, n = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const l = luma(px + dx, py + dy); sum += l; square += l * l; n++; }
    const mean = sum / n, spread = Math.sqrt(Math.max(0, square / n - mean * mean));
    // Near-black texels are padding between UV islands, not skin.
    scored.push({ s, score: mean < .04 ? -1 : spread });
  }
  scored.sort((a, b) => b.score - a.score);
  const kept = scored.slice(0, Math.max(8, Math.ceil(count / 2)));
  const ranked = new Float32Array(kept.length * 2);
  kept.forEach(({ s }, i) => { ranked[i * 2] = centres[s * 2]; ranked[i * 2 + 1] = centres[s * 2 + 1]; });
  return ranked;
}

let plain = null;
function white() {
  if (!plain) {
    plain = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    plain.needsUpdate = true;
  }
  return plain;
}

// Dresses a pooled fragment's skin material in a species' maps.
export function wearSkin(target, source) {
  target.map = source.map ?? null;
  target.normalMap = source.normalMap ?? null;
  if (source.normalScale) target.normalScale.copy(source.normalScale);
  // A shader is built for the maps a material had when it was first drawn, and fragments change
  // skins, so a skin without one of these (the Shellback's shield) gets a plain white one: one
  // shader serves them all, and is ready before the first kill.
  target.roughnessMap = source.roughnessMap ?? white();
  target.metalnessMap = source.metalnessMap ?? white();
  target.emissiveMap = source.emissiveMap ?? white();
  target.color.copy(source.color ?? target.color);
  target.roughness = source.roughness ?? .5;
  target.metalness = source.metalness ?? 0;
  target.side = THREE.FrontSide;
}

// Maps a fragment's skin onto a random patch of the atlas, matched to the body's texel density.
export function mapPatch(item, skin, worldSize, random) {
  const geometry = item.mesh.geometry;
  const { outer, base } = geometry.userData;
  const uv = geometry.attributes.uv;
  const s = (random() * skin.centres.length / 2) | 0;
  const cu = skin.centres[s * 2], cv = skin.centres[s * 2 + 1];
  const span = worldSize / skin.scale * skin.density;
  const angle = random() * TAU, cos = Math.cos(angle) * span, sin = Math.sin(angle) * span;
  for (let i = 0; i < outer; i++) {
    const x = base[i * 2], y = base[i * 2 + 1];
    uv.setXY(i, cu + x * cos - y * sin, cv + x * sin + y * cos);
  }
  uv.needsUpdate = true;
}
