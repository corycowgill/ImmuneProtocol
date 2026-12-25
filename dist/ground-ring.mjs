// A ring laid over the ground, for shockwaves (stun charges, grenades, rockets). A flat disc at one
// height is cut into dashes wherever uneven ground rises through it, and a hard-edged additive ring
// blows out to a white band under bloom; this one follows the floor under every vertex and fades
// to nothing at both edges (its brightness is a vertex colour, for additive blending).
import * as THREE from './vendor/three.module.js';
import { leavesCover } from './post-fx.mjs';

const SEGMENTS = 64;

// rows: [radius fraction, brightness] from the inner edge out, e.g. [[.78, 0], [.93, 1], [1, 0]].
export function groundRing(rows = [[.78, 0], [.93, 1], [1, 0]]) {
  const geometry = new THREE.BufferGeometry();
  const count = (SEGMENTS + 1) * rows.length;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage));
  const colors = new Float32Array(count * 3);
  for (let i = 0; i <= SEGMENTS; i++) rows.forEach(([, brightness], r) => colors.fill(brightness, (i * rows.length + r) * 3, (i * rows.length + r) * 3 + 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const index = [];
  for (let i = 0; i < SEGMENTS; i++) for (let r = 0; r < rows.length - 1; r++) {
    const a = i * rows.length + r, b = a + rows.length;
    index.push(a, b, a + 1, a + 1, b, b + 1);
  }
  geometry.setIndex(index);
  geometry.userData.rows = rows.map(([fraction]) => fraction);
  return geometry;
}

// Places the ring around (x, z) at `radius`, `lift` above the floor everywhere along it.
export function layRing(geometry, x, z, radius, lift, floorHeight) {
  const position = geometry.attributes.position, rows = geometry.userData.rows;
  for (let i = 0; i <= SEGMENTS; i++) {
    const a = i / SEGMENTS * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    rows.forEach((fraction, r) => {
      const px = x + c * radius * fraction, pz = z + s * radius * fraction;
      position.setXYZ(i * rows.length + r, px, floorHeight(px, pz) + lift, pz);
    });
  }
  position.needsUpdate = true;
  geometry.computeBoundingSphere();
}

// Around each tissue node the floor settles into a level pad (arena-scene.mjs setTerrainArea): the
// swells would otherwise dent the node's health ring into a wavy line. x, z: the node; y: the pad's
// height; w: 1 where there is a node.
export const PAD_INNER = 3.6, PAD_OUTER = 6.4;
export const FLOOR_PADS = { value: Array.from({ length: 4 }, () => new THREE.Vector4()) };

// The floor's own undulation and its pads (arena-scene.mjs baseFloorHeight) for a vertex shader.
export const FLOOR_GLSL = /* glsl */ `
  uniform vec4 floorPads[4];
  float floorSwell(vec2 p) {
    return .115 * sin(p.x * .67 + p.y * .16) * cos(p.y * .46) + .075 * cos(p.y * .98 - p.x * .24) + .035 * sin(p.x * 2.8 + p.y * 1.7);
  }
  float layFloor(vec2 p) {
    float level = floorSwell(p);
    for (int i = 0; i < 4; i++) {
      vec4 pad = floorPads[i];
      level = mix(level, pad.y, pad.w * (1. - smoothstep(${PAD_INNER.toFixed(2)}, ${PAD_OUTER.toFixed(2)}, distance(p, pad.xz))));
    }
    return level;
  }
`;

// A blob of shadow or stain that lies on the floor wherever its mesh goes: every vertex of its
// grid follows the floor's rises and dips from the height the mesh was placed at, so no part of
// it is cut off by a swell or left hanging over a hollow. A class, so clones keep the shader.
export class GroundShadowMaterial extends THREE.MeshBasicMaterial {
  constructor(options) {
    super({ color: 0x070103, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, ...options });
    leavesCover(this);
  }
  onBeforeCompile(shader) {
    shader.uniforms.floorPads = FLOOR_PADS;
    shader.vertexShader = FLOOR_GLSL + shader.vertexShader.replace('#include <project_vertex>', `
      vec4 laid = modelMatrix * vec4(transformed, 1.);
      laid.y += layFloor(laid.xz) - layFloor(modelMatrix[3].xz);
      vec4 mvPosition = viewMatrix * laid;
      gl_Position = projectionMatrix * mvPosition;`);
  }
  customProgramCacheKey() { return 'ground-shadow'; }
}
// The grid it is drawn on, in the XY plane like the quad it replaces (turn it flat with rotation.x).
export const shadowGrid = (size, cells = 10) => new THREE.PlaneGeometry(size, size, cells, cells);

// The same soft ring standing up (in the XY plane, unit radius), for rings that face the camera.
export function softRing(rows = [[.72, 0], [.9, 1], [1, 0]]) {
  const geometry = groundRing(rows);
  const position = geometry.attributes.position, fractions = geometry.userData.rows;
  for (let i = 0; i <= SEGMENTS; i++) {
    const a = i / SEGMENTS * Math.PI * 2;
    fractions.forEach((fraction, r) => position.setXYZ(i * fractions.length + r, Math.cos(a) * fraction, Math.sin(a) * fraction, 0));
  }
  position.needsUpdate = true;
  geometry.computeBoundingSphere();
  return geometry;
}
