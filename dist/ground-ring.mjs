// A ring laid over the ground, for shockwaves (stun charges, grenades, rockets). A flat disc at one
// height is cut into dashes wherever uneven ground rises through it, and a hard-edged additive ring
// blows out to a white band under bloom; this one follows the floor under every vertex and fades
// to nothing at both edges (its brightness is a vertex colour, for additive blending).
import * as THREE from './vendor/three.module.js';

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
