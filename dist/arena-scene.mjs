// Builds the shared arena: the tissue floor and walls, vessels and growths, the drifting
// atmosphere, the Capillary Junction inlets and the Heart Valve chamber's dressing, and the tissue nodes with
// their wounds. World (world.mjs) creates these once and shows the parts each mission needs.
import * as THREE from './vendor/three.module.js';
import { JUNCTION_GASH_SITES, JUNCTION_INLETS, TISSUE_NODES } from './simulation.mjs';
import { HEART_OBSTACLES, HEART_VALVES } from './heart-chamber.mjs';
import { ARENA_GROWTH } from './arena-scale.mjs';
import { ARTERY_VESSELS, ARTERY_VESSEL_SCALE, JUNCTION_VEIN, vesselRadius } from './artery-vessels.mjs';
import { membraneMaps } from './arena-textures.mjs';
import { floorTerrainHeight, groundHeight, terrainFor } from './terrain.mjs';
import { PLAQUE_TINTS } from './terrain-view.mjs';
import { LOW_MEMORY } from './asset-loading.mjs';
import { seeded, strand, thinUpClose } from './level-props.mjs';
import { roofHeight, roofScale } from './landmarks.mjs';
import { FLOOR_PADS, GroundShadowMaterial, PAD_INNER, PAD_OUTER, groundRing, layRing, shadowGrid } from './ground-ring.mjs';
import { leavesCover } from './post-fx.mjs';

// A full turn, and the world's up axis.
export const TAU = Math.PI * 2;
export const UP = new THREE.Vector3(0, 1, 0);

// The tissue shell sits a little outside the playable ellipse (ARENA in simulation.mjs).
const CHAMBER_WIDTH = Math.round(51 * ARENA_GROWTH);
const CHAMBER_DEPTH = Math.round(71 * ARENA_GROWTH);

// Horizontal stretch applied to anatomy that was laid out for the original, smaller arenas.
const LAYOUT_SCALE = 1.45 * ARENA_GROWTH;
const WALL_HEIGHT = 22;
const WALL_COLUMNS = LOW_MEMORY ? 220 : 364, WALL_ROWS = LOW_MEMORY ? 32 : 40;

// The gentle undulation of the tissue floor itself.
function floorSwell(x, z) {
  return .115 * Math.sin(x * .67 + z * .16) * Math.cos(z * .46)
    + .075 * Math.cos(z * .98 - x * .24) + .035 * Math.sin(x * 2.8 + z * 1.7);
}

// The same, settling into a level pad under each of the current arena's tissue nodes
// (ground-ring.mjs FLOOR_GLSL is this formula for shaders).
let pads = [];
export function baseFloorHeight(x, z) {
  let level = floorSwell(x, z);
  for (const pad of pads) {
    const dx = x - pad.x, dz = z - pad.z, square = dx * dx + dz * dz;
    if (square >= PAD_OUTER * PAD_OUTER) continue;
    const t = Math.max(0, (Math.sqrt(square) - PAD_INNER) / (PAD_OUTER - PAD_INNER));
    level += (pad.y - level) * (1 - t * t * (3 - 2 * t));
  }
  return level;
}

// The arena whose raised ground (terrain.mjs) the floor currently carries.
let activeTerrain = [];
let plaqueTint = PLAQUE_TINTS.artery;
export function setTerrainArea(area) {
  activeTerrain = terrainFor(area);
  pads = (TISSUE_NODES[area] ?? []).map(({ x, z }) => ({ x, z, y: floorSwell(x, z) }));
  FLOOR_PADS.value.forEach((pad, i) => (pads[i] ? pad.set(pads[i].x, pads[i].y, pads[i].z, 1) : pad.set(0, 0, 0, 0)));
  plaqueTint = PLAQUE_TINTS[area] ?? PLAQUE_TINTS.artery;
}

// The visible floor: the undulation plus the current arena's plaque mounds.
export function floorHeight(x, z) {
  return baseFloorHeight(x, z) + (activeTerrain.length ? floorTerrainHeight(activeTerrain, x, z) : 0);
}

// The top of whatever is underfoot, shelves and steps included: where a shadow or a walker lands.
export function groundLevel(x, z, time = 0) {
  return baseFloorHeight(x, z) + (activeTerrain.length ? groundHeight(activeTerrain, x, z, time) : 0);
}

// How far inside the chamber wall a point is, as a fraction of the wall's reach at that angle and
// height (positive inside, negative beyond the wall). Used to land shots on the wall.
export function wallMargin(x, y, z) {
  const angle = Math.atan2(z / CHAMBER_DEPTH, x / CHAMBER_WIDTH);
  const reach = wallPosition(angle, y);
  return Math.hypot(reach.x / CHAMBER_WIDTH, reach.z / CHAMBER_DEPTH) - Math.hypot(x / CHAMBER_WIDTH, z / CHAMBER_DEPTH);
}

// The wall's muscle columns: rounded bulges some ten metres across that lean into the chamber,
// parted by creases (0 in a crease, 1 on a crest).
function wallColumn(angle, height) {
  return Math.abs(Math.sin(angle * 26 + 1.1 * Math.sin(height * .21 + angle * 5) + .5 * Math.sin(angle * 11)));
}

function wallPosition(angle, height) {
  const ripple = 1 + Math.sin(angle * 7 + height * .23) * .044
    + Math.cos(angle * 13 - height * .28) * .018
    + Math.sin(angle * 3 + height * .18) * .023
    - wallColumn(angle, height) * .02;
  // (Any swell that runs level round the wall reads as a blurred stripe at eye level from across
  // the chamber, so the wall's own unevenness runs aslant and stays shallow.)
  const arch = 1 - .22 * (height / 20) ** 3 - .007 * Math.cos(height * .55 + angle * 17 + 2 * Math.sin(angle * 5));
  return new THREE.Vector3(Math.cos(angle) * CHAMBER_WIDTH * ripple * arch, height,
    Math.sin(angle) * CHAMBER_DEPTH * ripple * arch);
}

// Normals for a shape made as a grid of vertices, `columns` quads to a row, whose first and last
// columns (and, `ring`, rows) are the same places stored twice. Each copy sees only the faces on
// its own side, so left as they come the light breaks along the join in a ruled line.
export function closedNormals(geometry, columns, ring = false) {
  geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes, width = columns + 1, rows = position.count / width;
  const share = (count, at) => {
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < count; i++) { x += normal.getX(at(i)); y += normal.getY(at(i)); z += normal.getZ(at(i)); }
    const length = Math.hypot(x, y, z) || 1;
    for (let i = 0; i < count; i++) normal.setXYZ(at(i), x / length, y / length, z / length);
  };
  for (let row = 0; row < rows; row++) share(2, i => row * width + i * columns);
  if (ring) for (let column = 0; column < width; column++) share(2, i => i * (rows - 1) * width + column);
  // A row drawn together to a point (a ball's pole) is one place too.
  else for (const row of [0, rows - 1]) {
    const a = row * width, b = a + (columns >> 1);
    if (Math.hypot(position.getX(a) - position.getX(b), position.getY(a) - position.getY(b), position.getZ(a) - position.getZ(b)) < 1e-4) share(width, i => a + i);
  }
  return geometry;
}

function colorGeometry(geometry, paint) {
  const vertices = geometry.attributes.position;
  const colors = new Float32Array(vertices.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < vertices.count; i++) {
    paint(color, vertices.getX(i), vertices.getY(i), vertices.getZ(i));
    color.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function* floorGeometry() {
  const geometry = new THREE.PlaneGeometry(2 * CHAMBER_WIDTH + 8, 2 * CHAMBER_DEPTH + 8, 190, 240);
  geometry.rotateX(-Math.PI / 2);
  const vertices = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < vertices.count; i++) uv.setXY(i, vertices.getX(i) / 4.6, vertices.getZ(i) / 4.6);
  yield* floorSteps(geometry);
  yield;
  return geometry;
}

// Lifts the shared floor to the current arena's ground (see setTerrainArea) and tints raised
// plaque a fatty yellow so the rises read from across the chamber.
export const shapeFloor = geometry => { for (const _ of floorSteps(geometry)); };
export function* floorSteps(geometry) {
  const vertices = geometry.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    const z = vertices.getZ(i);
    const edge = Math.max(0, Math.hypot(x / CHAMBER_WIDTH, z / CHAMBER_DEPTH) - .86);
    vertices.setY(i, floorHeight(x, z) + edge * edge * 5);
  }
  vertices.needsUpdate = true;
  yield;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  yield;
  colorGeometry(geometry, (color, x, y, z) => floorTint(color, x, z));
}
const PLAQUE = new THREE.Color();

// The floor's vertex colour at a point; the raised ground (terrain-view.mjs) starts from it too,
// taking on the plaque's colour by how far it is `raised`.
export function floorTint(color, x, z, raised = 0) {
  const p = Math.sin(x * .35 + z * .5) * .5 + Math.cos(z * .26 - x * .61) * .5;
  const rim = Math.max(0, Math.hypot(x / CHAMBER_WIDTH, z / CHAMBER_DEPTH) - .45);
  color.setRGB(.92 + p * .12 - rim * .23, .74 + p * .12 - rim * .2, .69 + p * .12 - rim * .13);
  const plaque = activeTerrain.length ? Math.min(1, Math.max(raised, floorTerrainHeight(activeTerrain, x, z) / .9)) : 0;
  return plaque > 0 ? color.lerp(PLAQUE.setRGB(...plaqueTint).multiplyScalar(1.45 + p * .08), plaque * .55) : color;
}

export function wallGeometry() {
  const geometry = new THREE.PlaneGeometry(1, 1, WALL_COLUMNS, WALL_ROWS);
  const vertices = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const colors = new Float32Array(vertices.count * 3);
  // The tissue tile goes round a whole number of times, at the floor's own scale.
  const tiles = Math.round(Math.PI * (CHAMBER_WIDTH + CHAMBER_DEPTH) / 4.6);
  for (let i = 0; i < vertices.count; i++) {
    const turn = uv.getX(i), angle = turn * TAU;
    const height = uv.getY(i) * WALL_HEIGHT - .5;
    const { x, y, z } = wallPosition(angle, height);
    vertices.setXYZ(i, x, y, z);
    uv.setXY(i, turn * tiles, height / 4.6);
    // Light reaches the crests and dies in the creases between the columns, which gives the far
    // wall its depth without a light or a shadow map: pale crests, deep red creases.
    const crest = wallColumn(angle, height), depth = .3 + .7 * Math.min(1, crest * 1.5);
    const mottling = Math.sin(x * .47 + z * .26 - y * .9) * .1 + Math.cos(z * .71 + x * .12 + y * .62) * .08;
    colors[i * 3] = (.9 + mottling) * (.55 + .45 * depth) + .12 * crest;
    colors[i * 3 + 1] = (.7 + mottling) * depth + .1 * crest;
    colors[i * 3 + 2] = (.66 + mottling * .7) * depth + .08 * crest;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return closedNormals(geometry, WALL_COLUMNS);
}

export function roofGeometry() {
  const roof = new THREE.PlaneGeometry(CHAMBER_WIDTH * 2, CHAMBER_DEPTH * 2, 54, 76);
  roof.rotateX(Math.PI / 2);
  const vertices = roof.attributes.position, uv = roof.attributes.uv;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), z = vertices.getZ(i);
    vertices.setY(i, roofHeight(x, z, 1));
    uv.setXY(i, x / 3.7, z / 3.7);
  }
  roof.computeVertexNormals();
  roof.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vertices.count * 3).fill(1), 3));
  return roof;
}

// The wall and the roof are two meshes of different tissue that cut into each other some 12 to 20 m
// up, which drew a hard edge round the whole chamber. Both sink into the same shade along that line,
// and turn their faces to meet in it, so it reads as the hollow where the one folds into the other.
// Where it runs depends on how far the arena squashes its roof, so it is laid afresh for each.
const ROOFLINE = { wall: 5, roof: 8, shade: .1 };
export function shadeRoofline(wall, roof, scale) {
  const point = new THREE.Vector3(), turned = new THREE.Vector3();
  const lay = (geometry, reach, below) => {
    const { position, normal, color } = geometry.attributes;
    const own = geometry.userData.unshaded ??= { normal: normal.array.slice(), color: color.array.slice() };
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      const open = THREE.MathUtils.smoothstep(below(point), 0, reach), shade = THREE.MathUtils.lerp(ROOFLINE.shade, 1, open);
      color.setXYZ(i, own.color[i * 3] * shade, own.color[i * 3 + 1] * shade, own.color[i * 3 + 2] * shade);
      // Halfway between the wall's face and the roof's: in and down.
      point.setY(0).normalize().multiplyScalar(-1).setY(-1.2).normalize();
      turned.fromArray(own.normal, i * 3).multiplyScalar(open).addScaledVector(point, 1.02 - open).normalize().toArray(normal.array, i * 3);
    }
    normal.needsUpdate = color.needsUpdate = true;
  };
  lay(wall, ROOFLINE.wall, ({ x, y, z }) => roofHeight(x, z, scale) - y);
  lay(roof, ROOFLINE.roof, ({ x, z }) => {
    const angle = Math.atan2(z / CHAMBER_DEPTH, x / CHAMBER_WIDTH), reach = wallPosition(angle, roofHeight(x, z, scale));
    return Math.hypot(reach.x, reach.z) - Math.hypot(x, z);
  });
}

export function texturedLobe(radius, segments = 24, rings = 16, strength = .16) {
  const geometry = new THREE.SphereGeometry(radius, segments, rings);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) / radius;
    const y = positions.getY(i) / radius;
    const z = positions.getZ(i) / radius;
    const density = 1 + strength * (.5 * Math.sin(x * 7.2 + y * 3) * Math.sin(z * 7 + y * 1.3)
      + .33 * Math.cos(y * 12 - z * 4) + .2 * Math.sin(x * 17 + z * 4));
    positions.setXYZ(i, x * radius * density, y * radius * density, z * radius * density);
  }
  return closedNormals(geometry, segments);
}

// `tip`: the fraction of its radius left at the far end, or a function of (how far along, length).
function tubeGeometry(points, radius, tip = .24, lengthSegments = 28, radialSegments = 8) {
  const path = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(path, lengthSegments, radius, radialSegments, false);
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let ring = 0; ring <= lengthSegments; ring++) {
    const along = ring / lengthSegments;
    const center = path.getPointAt(along);
    const taper = typeof tip === 'function' ? tip(along, path.getLength()) : 1 - Math.pow(along, 1.6) * (1 - tip);
    for (let index = 0; index <= radialSegments; index++) {
      const i = ring * (radialSegments + 1) + index;
      const angle = TAU * index / radialSegments;
      const r = taper * (1 + Math.sin(along * 45 + angle * 3) * .043);
      position.setXYZ(i,
        center.x + (position.getX(i) - center.x) * r,
        center.y + (position.getY(i) - center.y) * r,
        center.z + (position.getZ(i) - center.z) * r);
      uv.setXY(i, uv.getX(i) * Math.max(1, path.getLength() / 2.2), uv.getY(i));
    }
  }
  return closedNormals(geometry, radialSegments);
}

export function redCellGeometry() {
  const profile = [[0, -.089], [.19, -.091], [.38, -.12], [.55, -.17],
    [.72, -.21], [.85, -.185], [.96, -.119], [1, 0],
    [.96, .119], [.85, .185], [.72, .21], [.55, .17], [.38, .12], [.19, .091], [0, .089]];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 16);
  colorGeometry(geometry, (color, x, y, z) => {
    const ring = Math.hypot(x, z);
    const tone = .64 + ring * .3 + Math.sin(x * 13 + z * 7) * .055;
    color.setRGB(tone, tone * .61, tone * .63);
  });
  return geometry;
}

export function sprite(texture, color, scale, opacity, blend = THREE.AdditiveBlending) {
  const object = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture,
    color,
    opacity,
    depthWrite: false,
    transparent: true,
    blending: blend,
  }));
  object.scale.set(scale, scale, 1);
  return object;
}

function instanceMesh(group, geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  group.add(mesh);
  return mesh;
}

export function setInstance(mesh, index, transform, position, scale) {
  transform.position.copy(position);
  transform.scale.set(...scale);
  transform.updateMatrix();
  mesh.setMatrixAt(index, transform.matrix);
}

export function addMesh(group, geometry, material, position, scale) {
  const mesh = new THREE.Mesh(geometry, material);
  if (position) mesh.position.copy(position);
  if (scale) mesh.scale.set(...scale);
  group.add(mesh);
  return mesh;
}

// One great vessel (artery-vessels.mjs), before the group's stretch. Cut finely enough for its
// size that a bend runs smoothly and the section reads round, with the tissue laid round it at
// the floor's own scale.
function greatVessel(vessel) {
  const { points, radius } = vessel;
  const across = Math.max(ARTERY_VESSEL_SCALE[0], ARTERY_VESSEL_SCALE[2]);
  const path = points.map(point => new THREE.Vector3(...point));
  const length = path.reduce((sum, point, i) => sum + (i ? point.distanceTo(path[i - 1]) : 0), 0);
  const geometry = tubeGeometry(path, radius, (along, total) => vesselRadius(vessel, along, total) / radius, THREE.MathUtils.clamp(Math.ceil(length / (radius * (vessel.sunk ? .55 : 1.2))), 28, 160), radius > .5 ? 16 : 12);
  const uv = geometry.attributes.uv;
  const around = Math.max(1, Math.round(TAU * radius * across / 5.2));
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * around);
  return geometry;
}

// The drawn wall at an angle round the chamber and a height (its mesh is coarser than wallPosition).
function drawnWall(angle, height, out = new THREE.Vector3()) {
  const u = ((angle / TAU) % 1 + 1) % 1 * WALL_COLUMNS, v = THREE.MathUtils.clamp((height + .5) / WALL_HEIGHT, 0, 1) * WALL_ROWS;
  const column = Math.floor(u), row = Math.min(WALL_ROWS - 1, Math.floor(v));
  const corner = (i, j) => wallPosition((column + i) / WALL_COLUMNS * TAU, (row + j) / WALL_ROWS * WALL_HEIGHT - .5);
  const low = corner(0, 0).lerp(corner(1, 0), u - column), high = corner(0, 1).lerp(corner(1, 1), u - column);
  return out.copy(low).lerp(high, v - row);
}

// The vessels of the chamber's own wall: trees of them that climb out of its foot, bulging half their
// thickness from the surface they follow, fork, thin and sink back into the tissue. Only the side
// that shows is made: a rounded back whose edges go into the wall.
const VEIN_BACK = [[-1.25, -.9], [-1, .25], [-.58, .84], [0, 1.05], [.58, .84], [1, .25], [1.25, -.9]];
const TWIG_BACK = [[-1.25, -.8], [-.8, .6], [0, 1], [.8, .6], [1.25, -.8]];
function wallVein({ angle, height, heading, length, radius, step, back, foot }, random) {
  const rings = Math.max(4, Math.ceil(length / step)), width = back.length;
  const position = new Float32Array((rings + 1) * width * 3), uv = new Float32Array((rings + 1) * width * 2), index = [];
  const at = new THREE.Vector3(), here = new THREE.Vector3(), ahead = new THREE.Vector3(), aside = new THREE.Vector3(), out = new THREE.Vector3();
  const course = [], bend = random() * TAU, beads = random() * TAU, sway = .45 + random() * .4;
  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings;
    course.push({ angle, height, t, heading });
    // It wanders as it goes, but keeps to the way it set out.
    const way = heading + sway * (Math.sin(t * length * .62 + bend) + .5 * Math.sin(t * length * 1.37 + bend * 2));
    const wide = Math.hypot(Math.sin(angle) * CHAMBER_WIDTH, Math.cos(angle) * CHAMBER_DEPTH);
    height += Math.cos(way) * length / rings;
    angle += Math.sin(way) * length / rings / wide;
  }
  course.forEach(({ angle, height, t }, ring) => {
    drawnWall(angle, height, at);
    const before = course[Math.max(0, ring - 1)], after = course[Math.min(rings, ring + 1)];
    ahead.copy(drawnWall(after.angle, after.height, here)).sub(drawnWall(before.angle, before.height, aside)).normalize();
    // The surface's own normal, into the chamber.
    out.copy(drawnWall(angle + .004, height, here)).sub(drawnWall(angle - .004, height, aside)).cross(aside.copy(drawnWall(angle, height + .25)).sub(drawnWall(angle, height - .25))).normalize();
    if (out.x * at.x + out.z * at.z > 0) out.negate();
    aside.crossVectors(ahead, out).normalize();
    const r = radius * (1 - .62 * t ** 1.4) * (1 + .09 * Math.sin(t * length * 2.3 + beads)) * (foot ? 1 + .5 * Math.exp(-t * length / .9) : 1);
    // Rooted in what it springs from, and lost in the wall at its tip.
    const sunk = r * (foot ? 0 : 1.1 * Math.exp(-t * length / (radius * 2))) + r * 1.5 * THREE.MathUtils.smoothstep(t, .76, 1);
    for (let k = 0; k < width; k++) {
      const i = ring * width + k, [across, rise] = back[k];
      here.copy(at).addScaledVector(aside, across * r).addScaledVector(out, rise * r - sunk).toArray(position, i * 3);
      uv[i * 2] = t * length / 1.6; uv[i * 2 + 1] = k / (width - 1) * Math.max(.5, radius * 2);
      if (ring && k) index.push(i - width - 1, i - width, i - 1, i - 1, i - width, i);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return { geometry, course };
}

export function wallVessels(random = seeded(5519)) {
  const veins = [], TREES = 24;
  // Nothing may cross the mouths of the junction's two tunnels, which run out through this wall.
  const tunnels = [-1, 1].map(side => Math.atan2(-55.6 / CHAMBER_DEPTH, side * 54.2 / CHAMBER_WIDTH));
  const clear = angle => tunnels.every(tunnel => Math.abs(Math.atan2(Math.sin(angle - tunnel), Math.cos(angle - tunnel))) > .17);
  const grow = (from, share, spec) => {
    const start = from.course[Math.round(share * (from.course.length - 1))];
    const vein = wallVein({ ...spec, angle: start.angle, height: start.height }, random);
    veins.push(vein.geometry);
    return vein;
  };
  for (let tree = 0; tree < TREES; tree++) {
    const angle = (tree + random() * .7) / TREES * TAU, radius = .24 + random() * .2, length = 10 + random() * 7;
    const lean = (random() - .5) * 1.5, side = random() < .5 ? -1 : 1, forks = 3 + (random() < .5 ? 1 : 0);
    if (!clear(angle)) continue;
    const trunk = wallVein({ angle, height: -.45, heading: lean, length, radius, step: .75, back: VEIN_BACK, foot: true }, random);
    veins.push(trunk.geometry);
    for (let fork = 0; fork < forks; fork++) {
      const share = .16 + (fork + random() * .6) / forks * .66, turn = side * (fork % 2 ? -1 : 1);
      const limb = grow(trunk, share, { heading: lean + turn * (.5 + random() * .45), length: (4.5 + random() * 5) * (1.1 - share * .5),
        radius: radius * (.72 - share * .28), step: .7, back: VEIN_BACK });
      if (random() < .75) grow(limb, .3 + random() * .35, { heading: lean + turn * (random() < .5 ? .1 : 1.35), length: 2 + random() * 2.4, radius: radius * .3, step: .6, back: TWIG_BACK });
    }
  }
  return joinTubes(veins);
}

function capillaryTunnel(side, offset) {
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * 12.3, 1.42, -15.6),
    new THREE.Vector3(side * 15.6, 1.51, -18.9),
    new THREE.Vector3(side * 18.6, 1.62, -23.6),
    new THREE.Vector3(side * 23.7, 2.08, -27.7),
    new THREE.Vector3(side * 28.8, 2.54, -28.3),
  ].map(point => point.add(offset)));
  const crossSection = (along) => {
    const center = path.getPointAt(along);
    const tangent = path.getTangentAt(along);
    const lateral = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
    const flare = (1 - along) ** 2;
    const width = 2.63 + 2.25 * flare;
    const height = 2.33 + 1.74 * flare;
    const folds = 1 + .077 * Math.cos(along * 63) + .045 * Math.sin(along * 93);
    return (angle) => {
      const shape = folds + .044 * Math.sin(angle * 7 + along * 15) + .055 * Math.cos(angle * 3 - along * 8);
      const point = center.clone().addScaledVector(lateral, Math.cos(angle) * width * shape);
      point.y += Math.sin(angle) * height * shape;
      return point;
    };
  };
  const angleAt = (t) => -.53 + t * (Math.PI + 1.06);
  const geometry = new THREE.PlaneGeometry(1, 1, 44, 32);
  const positions = geometry.attributes.position;
  const uvs = geometry.attributes.uv;
  const sections = Array.from({ length: 45 }, (_, i) => crossSection(i / 44));

  for (let i = 0; i < positions.count; i++) {
    const along = uvs.getX(i);
    const point = sections[Math.round(along * 44)](angleAt(uvs.getY(i)));
    positions.setXYZ(i, point.x, point.y, point.z);
    uvs.setXY(i, along * 5.1, uvs.getY(i) * 3.35);
  }
  geometry.computeVertexNormals();
  colorGeometry(geometry, (color, x, y, z) => {
    const pigment = Math.cos(x * 1.24 + y * 1.11 - z * .76) * .09
      + Math.sin(z * 1.64 + x * .31) * .07;
    color.setRGB(.91 + pigment, .68 + pigment, .61 + pigment * .76);
  });
  // The lips run along rings of the lining's own vertices, or they would dip in and out of it.
  const lips = [0, 6, 12].map((ring, i) => {
    const points = Array.from({ length: 33 }, (_, j) => sections[ring](angleAt(j / 32)));
    return tubeGeometry(points, .31 - i * .03, .63, 64, 9);
  });
  return { geometry, lips };
}

// Thick muscle is not black in its own shade: blood behind the surface lets a deep red through, as in
// the walls round it (ground-fx.mjs SHELL_LIGHT). World.setArea gives `flesh` that wall shader too.
const living = (skin, options) => {
  const material = skin({ emissive: 0x30080a, ...options });
  material.userData.flesh = true;
  return material;
};

function makeJunction(scene, skin, glow) {
  const junction = new THREE.Group();
  scene.add(junction);
  const lining = skin({
    color: 0xe1bdb3, side: THREE.DoubleSide, vertexColors: true, roughness: .48,
    clearcoat: .66, clearcoatRoughness: .37, normalScale: new THREE.Vector2(.9, .9),
  });
  const lip = living(skin, { color: 0xd8a094, roughness: .43, clearcoat: .61 });
  const vein = living(skin, { color: 0xcf7a72, roughness: .41, clearcoat: .69 });
  const veins = [];

  const entrances = [
    { side: -1, light: 0xffa258, haze: 0xffa66c },
    { side: 1, light: 0x70d8d1, haze: 0x78d6d8 },
  ];
  for (const { side, light, haze } of entrances) {
    const inlet = JUNCTION_INLETS[side < 0 ? 'left' : 'right'];
    const offset = new THREE.Vector3(inlet.x - side * 12.3, inlet.y - 1.42, inlet.z + 15.6);
    const tunnel = capillaryTunnel(side, offset);
    addMesh(junction, tunnel.geometry, lining);
    addMesh(junction, joinTubes(tunnel.lips), lip);
    const points = (coordinates) => coordinates.map(([x, y, z]) => new THREE.Vector3(x * side, y, z).add(offset));
    veins.push(
      // Each runs out of the floor, over the outside of the tunnel, and is lost in its lining or its
      // lip, in its neighbour or in the floor again: none of them has a cut end in sight.
      tubeGeometry(JUNCTION_VEIN.points.map(([x, y, z]) => new THREE.Vector3(x * side, y, z)), JUNCTION_VEIN.radius, JUNCTION_VEIN.tip, 40, 10),
      tubeGeometry(points([[17.5, 6.6, -4.9], [15.5, 6.5, -7.6], [12.8, 6.1, -10.2],
        [10.1, 5.7, -13.4], [9.1, 5.2, -16.4], [9.47, 4.25, -18.42]]), .39, .3, 24, 8),
      tubeGeometry(points([[21.6, -1, -11.9], [21, 0, -12], [19.7, 2.1, -12.3], [18, 3.9, -13.5],
        [16.2, 5.05, -14.9], [14.5, 5.75, -16], [12.7, 5.95, -16.3]]), .48, .4, 28, 8),
      tubeGeometry(points([[10.6, -.7, -16.2], [9.3, .08, -17.1], [7.7, .21, -18.4], [5.7, .31, -19.6],
        [3.7, .3, -21.7], [2, .15, -26.6], [1.4, -.7, -28.8]]), .39, .49, 22, 8),
    );

    const branchLight = new THREE.PointLight(light, 198, 26, 2);
    branchLight.position.set(side * 16.8, 2.65, -20.7).add(offset);
    junction.add(branchLight);

    const entranceHaze = sprite(glow, haze, 6.9, .43);
    entranceHaze.position.set(side * 16.7, 2.4, -20.4).add(offset);
    entranceHaze.scale.y *= .87;
    junction.add(entranceHaze);
    const farHaze = sprite(glow, haze, 3.35, .64);
    farHaze.position.set(side * 20.2, 2.75, -23.1).add(offset);
    farHaze.scale.y *= 1.28;
    junction.add(farHaze);
  }

  // The great vein crosses the whole chamber and spreads into the wall on either side, below the
  // shade under the roof, where it can be seen to.
  const intoWall = side => wallPosition(Math.atan2(-29 / CHAMBER_DEPTH, side), 7.6).multiply(new THREE.Vector3(1.04, 1, 1.04));
  const spread = (way, length) => Math.exp(-((way * length / 5) ** 2));
  veins.push(
    tubeGeometry([intoWall(-1), ...[[-34, 9.3, -27.5], [-22.5, 8.9, -24.2], [-14.6, 7.9, -20.4], [-6.4, 7.45, -22.9], [-1.1, 6.17, -25.7],
      [2.7, 6.57, -25.1], [11.9, 7.58, -21.5], [19.1, 7.66, -22.6], [24.5, 8.3, -25.6], [36, 9.1, -28.4]].map((point) => new THREE.Vector3(...point)), intoWall(1)],
    .91, (along, length) => 1 - .46 * along ** 1.6 + .7 * spread(along, length) + 1.1 * spread(1 - along, length), 72, 10),
  );
  addMesh(junction, joinTubes(veins), vein);

  const ridge = addMesh(junction, texturedLobe(1, 56, 40, .12), lip,
    new THREE.Vector3(.35, 9.4, -25.3), [5.4, 5.8, 4.4]);
  ridge.rotation.set(.11, -.23, -.17);
  return junction;
}

// The heart chamber: a full-size ventricle. Trabeculae (muscle ridges) line the walls, four
// papillary muscles stand between the valves with chordae tendineae fanning up into the roof,
// and two low clots give cover in the middle. The valves themselves are heart-valve.mjs.
function makeHeartChamber(scene, skin, glow, random) {
  const chamber = new THREE.Group();
  scene.add(chamber);
  const muscle = living(skin, { color: 0xc88890, roughness: .52, clearcoat: .66, sheen: .42, sheenColor: 0xed8c87 });
  const papillary = living(skin, { color: 0xd08e94, roughness: .5, clearcoat: .66, sheen: .4, sheenColor: 0xf09a92 });
  const tendon = skin({ color: 0xe6b0a8, roughness: .44, clearcoat: .72 });
  const clot = living(skin, { color: 0xa04650, roughness: .38, clearcoat: .82, clearcoatRoughness: .2 });
  const lobe = texturedLobe(1, 56, 34, .20);
  const valveAngles = HEART_VALVES.map(valve => Math.atan2(valve.z / CHAMBER_DEPTH, valve.x / CHAMBER_WIDTH));
  const nearValve = (angle, reach = .2) => valveAngles.some(a => Math.abs(Math.atan2(Math.sin(angle - a), Math.cos(angle - a))) < reach);

  // Trabeculae: ridges of muscle that rise out of the floor at the foot of the wall, lean into it
  // and are lost in it higher up, tied to their neighbours by shorter bridges. Just outside the
  // playable floor.
  const ridges = [];
  const onWall = (angle, height, inset) => {
    const point = wallPosition(angle, Math.max(0, height));
    return new THREE.Vector3(point.x * inset, height, point.z * inset);
  };
  const columns = Array.from({ length: 46 }, (_, i) => ({ angle: (i + (random() - .5) * .5) / 46 * TAU, tall: 6 + random() * 7, foot: 1 + random() * .9, lean: (random() - .5) * .09 }));
  const columnAt = ({ angle, tall, lean }, t) => onWall(angle + lean * t * t + .006 * Math.sin(t * 6 + angle * 9), -1.4 + (tall + 1.4) * t, .945 + .055 * t ** .6 + (t > .85 ? .03 : 0));
  columns.forEach((column, i) => {
    if (nearValve(column.angle)) return;
    ridges.push(strand([0, .16, .33, .52, .72, .9, 1].map(t => columnAt(column, t)), {
      radius: t => column.foot * (1.25 - .85 * t) * (1 + .1 * Math.sin(t * 11 + i)), segments: 18, radial: 10, ends: [0, .8], tile: 4.6 }));
    const next = columns[(i + 1) % columns.length];
    if (nearValve(next.angle) || random() < .35) return;
    const from = .28 + random() * .4, to = Math.min(.9, Math.max(.2, from + (random() - .5) * .5));
    const a = columnAt(column, from), b = columnAt(next, to), middle = a.clone().lerp(b, .5);
    middle.multiplyScalar(.985).setY(Math.min(a.y, b.y) * .55 + Math.max(a.y, b.y) * .45);
    ridges.push(strand([a, middle, b], { radius: t => .34 + .5 * Math.abs(t - .5) ** 1.5, segments: 9, radial: 8, tile: 4.6 }));
  });
  addMesh(chamber, joinTubes(ridges), muscle);

  // Papillary muscles: thick fleshy pillars (solid in the simulation) with chordae to the roof.
  const chordae = [], intoRoof = (x, z) => new THREE.Vector3(x, roofHeight(x, z, roofScale('heart')) + .1 + random() * .4, z);
  for (const [x, z, radius] of HEART_OBSTACLES.slice(HEART_VALVES.length * 4, HEART_VALVES.length * 4 + 4)) {
    // (Its widest bulge stays inside what stops a suit, or the eye could get in behind its skin.)
    addMesh(chamber, lobe, papillary, new THREE.Vector3(x, 1.6, z), [radius * .94, 3.4, radius * .94]);
    addMesh(chamber, lobe, papillary, new THREE.Vector3(x * .99, 4.4, z * .99), [radius * .78, 2.3, radius * .78])
      .rotation.set(.1, random() * TAU, .08);
    addMesh(chamber, lobe, muscle, new THREE.Vector3(x, .2, z), [radius * 1.5, .9, radius * 1.5]);
    const fans = 7;
    for (let i = 0; i < fans; i++) {
      const angle = i / fans * TAU + random() * .4;
      const spread = 4 + random() * 5;
      const top = intoRoof(x + Math.cos(angle) * spread, z + Math.sin(angle) * spread);
      const start = new THREE.Vector3(x + Math.cos(angle) * .5, 5.6, z + Math.sin(angle) * .5);
      const mid = start.clone().lerp(top, .5);
      mid.y -= .6;
      chordae.push(tubeGeometry([start, mid, top], .1 + random() * .07, .55, 14, 6));
    }
  }
  // Long chordae slung across the roof between the pillars.
  for (let i = 0; i < 10; i++) {
    const angle = random() * TAU;
    const reach = 18 + random() * 18;
    const a = intoRoof(Math.cos(angle) * reach, Math.sin(angle) * reach * 1.3);
    const b = intoRoof(-a.x * (.4 + random() * .4), -a.z * (.4 + random() * .4));
    const mid = a.clone().lerp(b, .5);
    mid.y -= 2 + random() * 2.5;
    chordae.push(tubeGeometry([a, mid, b], .09 + random() * .08, .7, 30, 6));
  }
  addMesh(chamber, joinTubes(chordae), tendon);

  // The two clots that give cover in the middle of the floor.
  for (const [x, z, radius] of HEART_OBSTACLES.slice(HEART_VALVES.length * 4 + 4)) {
    addMesh(chamber, lobe, clot, new THREE.Vector3(x, .3, z), [radius, 1.4, radius * .9]).rotation.y = random() * TAU;
    addMesh(chamber, lobe, clot, new THREE.Vector3(x + radius * .5, .9, z - radius * .3), [radius * .55, 1, radius * .5]);
  }

  const light = new THREE.PointLight(0xf09a86, 70, 42, 2);
  light.position.set(0, 9, 0);
  chamber.add(light);
  for (const [x, z] of [[0, 0], [-24, -22], [24, 24]]) {
    const haze = sprite(glow, 0x8a2c44, 22, .14);
    haze.position.set(x, 3.4, z);
    chamber.add(haze);
  }
  return chamber;
}

// (In pieces: background-work.mjs.)
export function* roomSteps(scene, tile, normal, glow, random) {
  const arteryDetails = new THREE.Group();
  scene.add(arteryDetails);
  const skin = options => new THREE.MeshPhysicalMaterial({
    map: tile,
    normalMap: normal,
    normalScale: new THREE.Vector2(1.1, 1.1),
    color: 0xffffff,
    roughness: .47,
    clearcoat: .54,
    clearcoatRoughness: .33,
    ...options,
  });

  // A rougher coat on the floor breaks the bulb's reflection into wet sheen instead of a white pool.
  const floor = addMesh(scene, yield* floorGeometry(), skin({ vertexColors: true, roughness: .56, clearcoatRoughness: .52 }));
  yield;
  const wall = addMesh(scene, wallGeometry(), skin({ vertexColors: true, side: THREE.DoubleSide, roughness: .56 }));

  yield;
  const canopy = addMesh(scene, roofGeometry(), skin({ color: 0x9e6768, vertexColors: true, side: THREE.DoubleSide, roughness: .66 }));

  yield;
  const vesselMaterial = addVesselRim(skin({ color: 0xdb7f82, roughness: .4, clearcoat: .78, clearcoatRoughness: .45 }));
  const tinyVesselMaterial = addVesselRim(skin({ color: 0xc8565c, emissive: 0x5c0c10, roughness: .32, clearcoat: .8, clearcoatRoughness: .22 }));
  // The great vessels (artery-vessels.mjs, shared with the simulation, which makes the stretches
  // that come down to the floor solid).
  addMesh(arteryDetails, joinTubes(ARTERY_VESSELS.map(greatVessel)), vesselMaterial);

  yield;
  const tinyVesselMesh = addMesh(scene, wallVessels(), tinyVesselMaterial);
  // (The wall's vessels used to draw this many numbers: what follows keeps its places.)
  for (let i = 0; i < 1330; i++) random();

  const bulb = new THREE.PointLight(0xffb07c, 200, 34, 2);
  bulb.position.set(3.5, 3.8, -30.5);
  arteryDetails.add(bulb);
  const backGlow = thinUpClose(sprite(glow, 0xffae65, 18, .75), 9, 24);
  backGlow.position.set(3.4, 3.6, -32);
  arteryDetails.add(backGlow);
  const filament = sprite(glow, 0xffe5aa, 3.5, .82);
  filament.position.set(3.5, 3.8, -31.2);
  filament.scale.y *= 2.25;
  arteryDetails.add(filament);
  arteryDetails.scale.set(...ARTERY_VESSEL_SCALE);

  yield;
  const junctionDetails = makeJunction(scene, skin, glow);
  yield;
  const heartDetails = makeHeartChamber(scene, skin, glow, random);
  return { arteryDetails, junctionDetails, heartDetails, floor, wall, canopy,
    tinyVessels: tinyVesselMesh };
}

export function makeAtmosphere(scene, glow, random) {
  const cells = instanceMesh(scene, redCellGeometry(), new THREE.MeshPhysicalMaterial({
    color: 0xe8646a,
    vertexColors: true,
    clearcoat: .54,
    clearcoatRoughness: .22,
    roughness: .37,
    sheen: .38,
    sheenColor: 0xffa997,
  }), 170);
  cells.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cells.frustumCulled = false;
  const cellPath = [];
  for (let i = 0; i < cells.count; i++) {
    const angle = random() * TAU;
    const radial = Math.sqrt(random()) * .89 + .11;
    const x = Math.cos(angle) * radial * (CHAMBER_WIDTH - 3);
    const z = Math.sin(angle) * radial * (CHAMBER_DEPTH - 3);
    const y = .72 + random() * 15 + (Math.abs(x) < 6 ? 1.7 : 0);
    const radius = .11 + random() ** 2 * .98;
    cellPath.push({ x, y, z, radius, phase: random() * TAU, spin: (random() - .5) * .45 });
    cells.setColorAt(i, new THREE.Color().setRGB(.55 + random() * .45, .45 + random() * .55, .39 + random() * .48));
  }

  const positions = new Float32Array(1900 * 3);
  const colors = new Float32Array(positions.length);
  for (let index = 0; index < positions.length; index += 3) {
    const angle = random() * TAU;
    const radial = Math.sqrt(random());
    positions[index] = Math.cos(angle) * radial * (CHAMBER_WIDTH - 2);
    positions[index + 1] = .05 + random() ** 1.45 * 18;
    positions[index + 2] = Math.sin(angle) * radial * (CHAMBER_DEPTH - 2);
    const value = .23 + random() * .77;
    colors[index] = value;
    colors[index + 1] = value * (.48 + random() * .38);
    colors[index + 2] = value * (.35 + random() * .42);
  }
  const fieldGeometry = new THREE.BufferGeometry();
  fieldGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  fieldGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const motes = new THREE.Points(fieldGeometry, new THREE.PointsMaterial({
    map: glow,
    vertexColors: true,
    size: .083,
    opacity: .82,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  // Specks drifting through the helmet lamp's beam catch it, like dust in a torch beam: brightest
  // close in and along the middle of the cone (the lamp rides the camera, so view space will do).
  motes.material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', `#include <fog_vertex>
      {
        vec3 toMote = mvPosition.xyz;
        float reach = length(toMote);
        float inBeam = smoothstep(.82, .98, -toMote.z / max(reach, 1e-3));
        vColor *= 1. + 5. * inBeam / (1. + reach * reach * .03);
      }`);
  };
  motes.material.customProgramCacheKey = () => 'motes-lamp';
  scene.add(motes);

  return { cells, cellPath, motes };
}

function woundGeometry() {
  const rows = 28;
  const shellColumns = 36;
  const channelColumns = 10;
  function surface(columns) {
    const geometry = new THREE.BufferGeometry();
    const size = (rows + 1) * (columns + 1);
    const uv = new Float32Array(size * 2);
    const indices = [];
    for (let row = 0; row <= rows; row++) {
      for (let column = 0; column <= columns; column++) {
        const i = row * (columns + 1) + column;
        uv[i * 2] = column / columns;
        uv[i * 2 + 1] = row / rows;
        if (row < rows && column < columns) {
          const next = i + columns + 1;
          indices.push(i, i + 1, next, i + 1, next + 1, next);
        }
      }
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.55);
    return geometry;
  }

  const shell = surface(shellColumns);
  const channel = surface(channelColumns);
  const pigments = new Float32Array(channel.attributes.position.count * 3);
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= channelColumns; column++) {
      const edge = Math.abs(column / channelColumns * 2 - 1) ** 4;
      const detail = Math.sin(row * 2.7 + column * 1.7) * .09 + Math.cos(row * 4.2 - column * .74) * .06;
      const i = (row * (channelColumns + 1) + column) * 3;
      pigments[i] = .26 + edge * .61 + detail;
      pigments[i + 1] = .087 + edge * .47 + detail * .55;
      pigments[i + 2] = .093 + edge * .38 + detail * .5;
    }
  }
  channel.setAttribute('color', new THREE.BufferAttribute(pigments, 3));

  function setPoint(positions, index, angle, y, radial, depth) {
    const x = Math.sin(angle) * radial;
    const z = Math.cos(angle) * radial;
    const swell = 1 + .09 * Math.sin(x * 6 + y * 5 + z * 3) + .055 * Math.cos(z * 8 - y * 7);
    const profile = swell * (1 + .13 * y);
    positions.setXYZ(index, x * (profile - depth) + .09 * y * y, y * swell, z * (profile - depth) + .07 * y);
  }

  let previous = -1;
  function reshape(amount) {
    if (Math.abs(previous - amount) < .004 && amount !== 0) return;
    if (previous === amount) return;
    previous = amount;
    const gapHeight = .37 + .50 * amount;
    for (let row = 0; row <= rows; row++) {
      const latitude = (row / rows - .5) * Math.PI;
      const y = Math.sin(latitude);
      const radial = Math.cos(latitude);
      const taper = Math.max(0, 1 - Math.abs((y - .04) / gapHeight)) ** .68;
      const center = y * .54 + .10 * Math.sin(y * 8.8);
      const width = amount * taper * (.54 + Math.sin(y * 49) * .06 + Math.cos(y * 22) * .06);
      for (let column = 0; column <= shellColumns; column++) {
        const angle = center + width + (TAU - width * 2) * column / shellColumns;
        setPoint(shell.attributes.position, row * (shellColumns + 1) + column, angle, y, radial, 0);
      }
      for (let column = 0; column <= channelColumns; column++) {
        const across = column / channelColumns;
        const angle = center + (across * 2 - 1) * width;
        const depth = Math.sin(across * Math.PI) ** .68 * taper * amount
          * (.41 + Math.sin(y * 41 - across * 10) * .08);
        setPoint(channel.attributes.position, row * (channelColumns + 1) + column, angle, y, radial, depth);
      }
    }
    for (const geometry of [shell, channel]) {
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
    }
  }
  reshape(0);
  return { shell, channel, reshape };
}

// Vessels slung across the chamber catch a fresnel rim in the arena's backlight that swells with
// each heartbeat, so they separate from the fog behind them instead of reading as flat tubes.
// world.mjs sets the colour per arena (setVesselRim) and the beat each frame (setVesselBeat).
const VESSEL_RIM = { vesselRim: { value: new THREE.Color(0xffbd9e) }, vesselRimStrength: { value: .42 }, vesselBeat: { value: 0 } };
export const VESSEL_BEAT = VESSEL_RIM.vesselBeat;
export function setVesselRim(color, strength = .42) {
  VESSEL_RIM.vesselRim.value.copy(color);
  VESSEL_RIM.vesselRimStrength.value = strength;
}
export function setVesselBeat(time) {
  // A heartbeat: a sharp systolic peak, a smaller echo, then rest, at about 72 beats a minute.
  const phase = (time * 1.2) % 1;
  const pulse = (centre, width) => Math.exp(-(((phase - centre) / width) ** 2));
  VESSEL_RIM.vesselBeat.value = pulse(.08, .06) + .45 * pulse(.3, .07);
}
function addVesselRim(material) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, VESSEL_RIM);
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 vesselRim;\nuniform float vesselRimStrength, vesselBeat;\nvoid main() {')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float vesselFacing = 1. - saturate(dot(normalize(normal), normalize(vViewPosition)));
        // On a vessel only a few pixels across the rim would be a bright dotted line: it fades out.
        float vesselTurn = dot(normalize(vNormal), normalize(vViewPosition));
        float vesselThin = 1. - smoothstep(.16, .5, fwidth(vesselTurn));
        totalEmissiveRadiance += vesselRim * vesselRimStrength * vesselThin * (.7 + .5 * vesselBeat) * vesselFacing * vesselFacing * vesselFacing;`);
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|vessel-rim';
  return material;
}

export function makeTissue(scene, glow, floorNormal, random, secondary = false) {
  const root = new THREE.Group();
  scene.add(root);
  const maps = secondary ? membraneMaps(64939, [224, 189, 180]) : membraneMaps(42618, [235, 182, 165]);
  const lobe = texturedLobe(1, 28, 20, .14);
  const membrane = new THREE.MeshPhysicalMaterial({
    ...maps, color: secondary ? 0xb98489 : 0xbf8175, emissive: 0x5c1e1c, emissiveIntensity: .17,
    roughness: .61, clearcoat: .63, clearcoatRoughness: .28,
    sheen: .42, sheenColor: 0xefb5a1, normalScale: new THREE.Vector2(.74, .74),
  });
  const shell = new THREE.MeshPhysicalMaterial({
    ...maps, color: secondary ? 0x8e4c5a : 0x9b504e, roughness: .67, clearcoat: .61, clearcoatRoughness: .31,
    normalMap: floorNormal, normalScale: new THREE.Vector2(.9, .9),
  });
  const fiber = new THREE.MeshPhysicalMaterial({
    color: 0x9b524e, emissive: 0x5a2420, emissiveIntensity: .23,
    roughness: .47, clearcoat: .58, clearcoatRoughness: .29,
  });
  const coreMaterial = new THREE.MeshPhysicalMaterial({
    ...maps, color: secondary ? 0xb3717d : 0xb87363, emissive: 0x4a110d, emissiveIntensity: .095,
    clearcoat: .63, clearcoatRoughness: .30, roughness: .61, sheen: .38, sheenColor: 0xe59484,
    normalScale: new THREE.Vector2(.58, .58),
  });
  const channelMaterial = new THREE.MeshPhysicalMaterial({
    ...maps, color: 0xc43e38, vertexColors: true, roughness: .47,
    clearcoat: .84, clearcoatRoughness: .24, emissive: 0x2f0504, emissiveIntensity: .28,
    normalScale: new THREE.Vector2(.68, .68),
  });
  const organ = new THREE.Group();
  root.add(organ);
  const wound = woundGeometry();
  const core = addMesh(organ, wound.shell, coreMaterial,
    new THREE.Vector3(-.08, -.02, .06), [1.02, .92, .91]);
  core.rotation.set(-.18, -.09, secondary ? .23 : -.13);
  const channel = addMesh(core, wound.channel, channelMaterial);
  channel.visible = false;
  // Nothing moves a single lobe, so each node's sacs are one mesh and its scutes and roots another.
  const place = new THREE.Object3D();
  const placed = (position, scale) => {
    place.position.copy(position);
    place.scale.set(...scale);
    place.updateMatrix();
    return lobe.clone().applyMatrix4(place.matrix);
  };
  place.rotation.set(.18, .2, -.55);
  const sacs = [placed(new THREE.Vector3(.51, -.08, -.27), [.57, .71, .49])];
  const glowOrb = sprite(glow, 0x66ffb5, 2.45, .09);
  glowOrb.position.set(-.04, .2, -.25);
  organ.add(glowOrb);

  const roots = [];
  const capillaries = [];
  const glowingVeins = [];
  for (let i = 0; i < 9; i++) {
    const angle = i / 9 * TAU + random() * .34;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    const spread = .58 + random() * .25;
    place.quaternion.setFromUnitVectors(UP, new THREE.Vector3(x * .8 + z * .19, .67, z * .8 - x * .19).normalize());
    sacs.push(placed(new THREE.Vector3(x * spread, -.44 + random() * .31, z * spread),
      [.26 + random() * .18, .42 + random() * .32, .27 + random() * .16]));
    place.rotation.set(0, -angle, 0);
    roots.push(placed(new THREE.Vector3(x * 1.04, -.98 + random() * .12, z * 1.04),
      [.52 + random() * .27, .22 + random() * .17, .51 + random() * .21]));
    const bend = (random() - .5) * .41;
    const reach = 2.04 + random() * .87;
    roots.push(tubeGeometry([
      new THREE.Vector3(x * .66, -.64, z * .66),
      new THREE.Vector3(x * 1.29 + z * bend, -.84, z * 1.29 - x * bend),
      new THREE.Vector3(x * 1.73 - z * bend, -1.12, z * 1.73 + x * bend),
      new THREE.Vector3(x * reach, -1.24, z * reach),
    ], .16 + random() * .13, .13, 20, 9));
    for (const side of [-1, 1]) {
      capillaries.push(tubeGeometry([
        new THREE.Vector3(x * 1.16 + z * bend, -.9, z * 1.16 - x * bend),
        new THREE.Vector3(x * 1.58 + z * .32 * side, -1.13, z * 1.58 - x * .32 * side),
        new THREE.Vector3(x * reach + z * .42 * side, -1.23, z * reach - x * .42 * side),
      ], .043 + random() * .035, .13, 10, 6));
    }
    const vertex = new THREE.Vector3(x * .52 - z * .2, .65 + random() * .17, z * .49 + x * .2);
    const fork = new THREE.Vector3(x * .84 - z * .12, -.12 + random() * .14, z * .84 + x * .12);
    glowingVeins.push(tubeGeometry([
      new THREE.Vector3(x * 1.19, -.83, z * 1.19), fork,
      new THREE.Vector3(x * .76 - z * .23, .29, z * .72 + x * .23), vertex,
    ], .026 + random() * .015, .22, 15, 7));
    glowingVeins.push(tubeGeometry([
      fork, new THREE.Vector3(x * .92 + z * .06, .04, z * .88 - x * .06),
      new THREE.Vector3(x * .82 + z * .22, .27, z * .79 - x * .22),
    ], .016, .12, 8, 5));
  }
  addMesh(root, joinTubes(roots), shell);
  addMesh(root, joinTubes(capillaries), membrane);
  addMesh(organ, joinTubes(glowingVeins), fiber);
  addMesh(organ, joinTubes(sacs), membrane);
  lobe.dispose();

  const polyps = instanceMesh(organ, texturedLobe(1, 8, 6, .27), membrane, 49);
  const transform = new THREE.Object3D();
  for (let i = 0; i < polyps.count; i++) {
    const angle = random() * TAU;
    const y = (random() * 1.6 - .81) * .8;
    const radial = Math.sqrt(1 - (y / .87) ** 2);
    const size = .024 + random() ** 1.4 * .089;
    const x = Math.cos(angle) * radial * .78;
    const z = Math.sin(angle) * radial * .64;
    transform.rotation.set(random() * .7, angle, random() * .75);
    setInstance(polyps, i, transform, new THREE.Vector3(x - .1, y, z - .05), [size, size * .65, size * .76]);
    polyps.setColorAt(i, new THREE.Color().setRGB(.69 + random() * .27, .56 + random() * .27, .5 + random() * .24));
  }

  const light = new THREE.PointLight(0xffc7aa, 6.3, 7, 2);
  light.position.set(-.8, 1.48, 1.48);
  root.add(light);

  const contact = new THREE.Mesh(shadowGrid(5.3, 8), new GroundShadowMaterial({ map: glow, opacity: .76 }));
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = -1.13;
  root.add(contact);
  const ring = makeHealthRing();
  root.add(ring.mesh);

  return { root, organ, core, shell, membrane, fiber, glowOrb, light, channel, wound, ring, opening: 0 };
}

// A segmented ring on the floor around a tissue node, lit in the node's HUD colour for the share
// of integrity it has left, so a node's health reads in the world, not only in the HUD panel.
// world.mjs updateTissue sets the colour, fill and critical pulse, and `lay` (setArea) drapes the
// ring over the ground where the node stands: a buried arc would give a wrong reading.
const RING_RADIUS = 3.05;
const RING_WIDTH = .16, RING_HALO = .5;
export function makeHealthRing() {
  const uniforms = {
    ringColor: { value: new THREE.Color(0xc8f794) },
    ringFill: { value: 1 },
    ringStrength: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    vertexShader: `varying vec2 vPlane;
void main() {
  vPlane = vec2(position.x, -position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
}`,
    fragmentShader: `uniform vec3 ringColor;
uniform float ringFill, ringStrength;
varying vec2 vPlane;
const float RADIUS = ${RING_RADIUS.toFixed(3)}, WIDTH = ${RING_WIDTH.toFixed(3)}, HALO = ${RING_HALO.toFixed(3)}, CELLS = 40.;
void main() {
  float distanceOut = abs(length(vPlane) - RADIUS);
  float edge = fwidth(distanceOut) * 1.5;
  float band = 1. - smoothstep(WIDTH * .5 - edge, WIDTH * .5 + edge, distanceOut);
  // Clockwise from the far side of the node, in forty cells like the HUD meters.
  float turn = fract(atan(vPlane.x, vPlane.y) / 6.2831853 + .5);
  float cell = fract(turn * CELLS);
  float cellEdge = fwidth(turn * CELLS) * 1.5;
  float gap = smoothstep(.0, cellEdge + .06, cell) * (1. - smoothstep(.94 - cellEdge, 1., cell));
  float lit = step(turn, ringFill);
  float glow = mix(.13, 1.35, lit) * ringStrength;
  // A soft spill of its light on the tissue either side.
  float spill = max(0., 1. - distanceOut / HALO);
  gl_FragColor = vec4(ringColor * glow * (band * gap + .15 * spill * spill), 1.);
}`,
  });
  leavesCover(material);
  const outer = RING_RADIUS + RING_HALO, inner = (RING_RADIUS - RING_HALO) / outer;
  const mesh = new THREE.Mesh(groundRing([[inner, 1], [(1 + inner) / 2, 1], [1, 1]]), material);
  mesh.renderOrder = 1;
  // `root`: the node's group, already placed and turned.
  const lay = root => {
    const c = Math.cos(root.rotation.y), s = Math.sin(root.rotation.y), { x, y, z } = root.position;
    layRing(mesh.geometry, 0, 0, outer, .04, (px, pz) => floorHeight(x + px * c + pz * s, z - px * s + pz * c) - y);
  };
  return { mesh, uniforms, lay };
}

export function makeJunctionField(group, tissue, glow) {
  const membrane = tissue.membrane.clone();
  membrane.color.setHex(0xbd665a);
  membrane.emissiveIntensity = .07;
  membrane.clearcoat = .82;
  const clot = tissue.channel.material.clone();
  clot.color.setHex(0xd63f29);
  clot.emissive.setHex(0x5a0e06);
  clot.emissiveIntensity = .55;
  const vessel = tissue.fiber.clone();
  vessel.color.setHex(0x743435);
  const lobe = texturedLobe(1, 24, 14, .17);
  const contact = new GroundShadowMaterial({ color: 0x100204, map: glow, opacity: .59 });
  const anchor = new THREE.MeshStandardMaterial({ color: 0x486462, metalness: .58, roughness: .46 });
  const meshWire = new THREE.MeshStandardMaterial({
    color: 0x82b9a4, emissive: 0x4ea58b, emissiveIntensity: .36, metalness: .36, roughness: .49,
  });
  const meshGlow = new THREE.MeshBasicMaterial({
    color: 0x7bf4cc, opacity: .21, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const gashes = {};
  const supports = {};

  for (const branch of ['left', 'right']) {
    const side = branch === 'left' ? -1 : 1;
    const site = JUNCTION_GASH_SITES[branch];
    const root = new THREE.Group();
    root.position.copy(site);
    root.rotation.y = side * .84;
    group.add(root);
    const wound = woundGeometry();
    const bank = addMesh(root, wound.shell, membrane,
      new THREE.Vector3(0, -.04, 0), [1.18, .83, .55]);
    bank.rotation.z = -side * .82;
    const tear = addMesh(bank, wound.channel, clot);
    tear.visible = false;
    const sheen = sprite(glow, 0xff4d2b, 1.25, .0);
    sheen.position.set(.03, .01, .49);
    root.add(sheen);
    const dark = addMesh(root, new THREE.PlaneGeometry(3.3, 2.55, 6, 5), contact,
      new THREE.Vector3(0, floorHeight(site.x, site.z) - site.y + .03, 0));
    dark.rotation.x = -Math.PI / 2;

    // The smaller wound bed runs toward the defended node on its side of the chamber.
    const roots = [0, 1, 2].map(index => {
      const z = (index - 1) * .46;
      return tubeGeometry([
        new THREE.Vector3(-side * .52, -.38, z * .44),
        new THREE.Vector3(-side * 1.05, -.68, z),
        new THREE.Vector3(-side * 1.88, -.84, z * 1.42 - .22),
        new THREE.Vector3(-side * 3.35, -.83, z * 1.2 + .20),
      ], .23 - index * .035, .54, 15, 7);
    });
    addMesh(root, joinTubes(roots), vessel);
    for (const [x, y, z, w, h] of [[-.58, -.48, .06, .73, .28], [.56, -.51, -.09, .72, .31], [.24, -.58, .38, .85, .23]]) {
      const foot = addMesh(root, lobe, vessel, new THREE.Vector3(x * side, y, z), [w, h, .49]);
      foot.rotation.z = x * side * -.2;
    }
    gashes[branch] = { root, wound, tear, sheen, opening: 0 };

    const inlet = JUNCTION_INLETS[branch];
    const support = new THREE.Group();
    support.position.copy(inlet);
    support.rotation.y = -side * .72;
    support.visible = false;
    group.add(support);

    const frame = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-3.3, -1.37, .12), new THREE.Vector3(-3.05, .55, .07),
      new THREE.Vector3(-1.87, 2.25, -.05), new THREE.Vector3(0, 2.83, -.25),
      new THREE.Vector3(1.87, 2.25, -.05), new THREE.Vector3(3.05, .55, .07),
      new THREE.Vector3(3.3, -1.37, .12),
    ]);
    addMesh(support, new THREE.TubeGeometry(frame, 38, .069, 8, false), anchor);
    const strands = [];
    for (const slope of [-1, 1]) {
      for (let index = -3; index <= 3; index++) {
        const points = [];
        for (let step = 0; step <= 24; step++) {
          const y = -1.25 + step / 24 * 3.95;
          const x = index * .93 + slope * (y - .42) * .82;
          const section = 1 - ((y - .27) / 2.51) ** 2;
          if (x ** 2 > 10.2 * section) continue;
          points.push(new THREE.Vector3(x, y, -.32 + (x / 3.2) ** 2 * .31 + slope * .032));
        }
        if (points.length > 1) strands.push(tubeGeometry(points, .022, .79, 14, 5));
      }
    }
    addMesh(support, joinTubes(strands), meshWire);
    const edge = addMesh(support, new THREE.TubeGeometry(frame, 32, .089, 6, false), meshGlow.clone());
    supports[branch] = { support, edge };
  }
  return { gashes, supports, meshWire };
}

// Merges tubes into one indexed geometry (position, normal, uv).
function joinTubes(tubes) {
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const size = name === 'uv' ? 2 : 3;
    const data = new Float32Array(tubes.reduce((sum, tube) => sum + tube.attributes[name].array.length, 0));
    let offset = 0;
    for (const tube of tubes) {
      data.set(tube.attributes[name].array, offset);
      offset += tube.attributes[name].array.length;
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(data, size));
  }
  const vertices = tubes.reduce((sum, tube) => sum + tube.attributes.position.count, 0);
  const index = [];
  let base = 0;
  for (const tube of tubes) {
    if (tube.index) for (const i of tube.index.array) index.push(base + i);
    else for (let i = 0; i < tube.attributes.position.count; i++) index.push(base + i);
    base += tube.attributes.position.count;
  }
  geometry.setIndex(new THREE.BufferAttribute(vertices > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1));
  for (const tube of tubes) tube.dispose();
  return geometry;
}

export function biologicalMaterial(color, normal, options = {}) {
  return new THREE.MeshPhysicalMaterial({
    color,
    normalMap: normal,
    normalScale: new THREE.Vector2(.48, .48),
    roughness: .38,
    clearcoat: .53,
    clearcoatRoughness: .22,
    ...options,
  });
}
