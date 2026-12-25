// The hard-edged raised ground (terrain.mjs): shelves, ledges, terraces and low ridges, drawn as
// the floor itself swelling up. Each piece wears the arena's own floor material and lies on the
// floor's undulation; its foot flares out of the ground in uneven roots, its side leans in to a
// rounded lip, and its flat top sits exactly where a suit stands on it. The darkness and the wet
// line where it meets the floor are painted into the floor's own masks (ground-fx.mjs). Mounds
// need no mesh: they are part of the floor (arena-scene.mjs shapeFloor).
import * as THREE from './vendor/three.module.js';
import { pieceTop } from './terrain.mjs';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { LOW_MEMORY } from './asset-loading.mjs';

// The colour each arena's mounds take where the floor rises into them (arena-scene.mjs floorTint).
export const PLAQUE_TINTS = {
  artery: [.6, .42, .24], junction: [.6, .42, .24], heart: [.62, .3, .26], lungs: [.86, .5, .55], stomach: [.78, .38, .3],
  intestines: [.88, .5, .44], colon: [.58, .36, .3], lymph: [.88, .78, .58], ear: [.88, .85, .78], brain: [.78, .58, .62],
};

const FLOOR_UV = 4.6; // world metres per floor UV unit (arena-scene.mjs floorGeometry)
const TAU = Math.PI * 2;

function noise(x, y, z) {
  return Math.sin(x * 2.1 + z * 1.3) * Math.cos(z * 1.7 - y * 2.3) * .5 + Math.sin(x * 5.3 - z * 4.1 + y * 3.7) * .25 +
    Math.sin(x * 11.7 + y * 9.1 + z * 10.3) * .1;
}

// The edge of a piece as points [x, z, outward x, outward z]: a circle, or for a ridge the
// outline of its rounded bar. Also how far in from the edge its middle lies.
function outline(piece) {
  if (piece.kind === 'shelf') {
    const count = Math.round(THREE.MathUtils.clamp(TAU * piece.radius / (LOW_MEMORY ? .6 : .34), LOW_MEMORY ? 18 : 28, 52));
    return { depth: piece.radius, edge: Array.from({ length: count }, (_, i) => {
      const a = i / count * TAU, nx = Math.cos(a), nz = Math.sin(a);
      return [piece.x + nx * piece.radius, piece.z + nz * piece.radius, nx, nz];
    }) };
  }
  const half = piece.width / 2, length = Math.hypot(piece.x2 - piece.x1, piece.z2 - piece.z1);
  const along = [(piece.x2 - piece.x1) / length, (piece.z2 - piece.z1) / length];
  const across = [-along[1], along[0]];
  const steps = Math.max(2, Math.round(length / (LOW_MEMORY ? .8 : .45))), arc = LOW_MEMORY ? 5 : 9;
  const edge = [];
  // Down one side, round the far end, back up the other side and round the near end.
  for (const [x, z, way] of [[piece.x1, piece.z1, 1], [piece.x2, piece.z2, -1]]) {
    for (let i = 0; i < steps; i++) {
      const t = i / steps * length * way;
      edge.push([x + along[0] * t - across[0] * half * way, z + along[1] * t - across[1] * half * way, -across[0] * way, -across[1] * way]);
    }
    const [ex, ez] = way > 0 ? [piece.x2, piece.z2] : [piece.x1, piece.z1];
    for (let i = 0; i < arc; i++) {
      const a = -Math.PI / 2 + i / arc * Math.PI, c = Math.cos(a) * way, s = Math.sin(a) * way;
      const nx = along[0] * c + across[0] * s, nz = along[1] * c + across[1] * s;
      edge.push([ex + nx * half, ez + nz * half, nx, nz]);
    }
  }
  return { depth: half, edge };
}

// What a shelf stands on: the tier beneath it in a terrace, or null for the floor.
function support(piece, pieces) {
  let under = null;
  if (piece.kind !== 'shelf') return under;
  for (const other of pieces) {
    if (other === piece || other.kind !== 'shelf' || other.breathe || other.top >= piece.top || other.top <= (under?.top ?? 0)) continue;
    if (Math.hypot(other.x - piece.x, other.z - piece.z) + piece.radius < other.radius + .05) under = other;
  }
  return under;
}

// One piece, built in the arena's own space. `floorTint(color, x, z)` is the floor's vertex colour.
function raisedGeometry(piece, pieces, area, baseFloor, floorTint) {
  const { depth, edge } = outline(piece);
  const under = support(piece, pieces), from = under?.top ?? 0, rise = piece.top - from;
  // One swelling curve: a hollow foot that rises out of the floor, then a round shoulder. At the
  // edge a suit can stand on, the shoulder is already nearly at the top.
  const flare = Math.min(.62, .2 + rise * .3), shoulder = Math.min(.42, rise * .46, depth * .5), beyond = shoulder * .42;
  const foot = rise * .4, crown = rise - foot;
  // A tier's roots end on the level part of the ledge it stands on: any further and they would hang
  // out over the step below (its toe is the furthest out, at 1.2 of the flare and .1 more).
  const ledge = under ? under.radius - piece.radius - Math.hypot(under.x - piece.x, under.z - piece.z) : Infinity;
  const spread = Math.min(.8, Math.max(.02, (ledge - beyond - .22) / 1.2));
  // Rings from the buried toe up to the middle of the top: [outward from the edge, height, how much
  // of the flare it takes, whether it belongs to the top].
  const rings = [[beyond + .1, from - .14, 1.2, 0], [beyond, from - .02, 1, 0]];
  for (const a of LOW_MEMORY ? [.8] : [.45, .9, 1.25]) rings.push([beyond, from + foot * (1 - Math.cos(a)), 1 - Math.sin(a), 0]);
  for (const a of LOW_MEMORY ? [.1, .8] : rise > 1.3 ? [.05, .3, .55, .85, 1.2] : [.05, .45, .85, 1.2]) {
    rings.push([beyond - shoulder * (1 - Math.cos(a)), from + foot + crown * Math.sin(a), 0, 0]);
  }
  const inside = beyond - shoulder;
  for (const f of depth < 1 ? [.96, .5, 0] : LOW_MEMORY ? [.97, .5, 0] : [.97, .78, .42, 0]) rings.push([inside - (depth + inside) * (1 - f), piece.top, 0, 1]);

  const columns = edge.length, count = columns * rings.length;
  const positions = new Float32Array(count * 3), uvs = new Float32Array(count * 2), colors = new Float32Array(count * 3), lifts = new Float32Array(count);
  const color = new THREE.Color();
  // Gastric rugae: parallel folds across the top that wander a little.
  const rugae = area === 'stomach' ? (piece.x * 12.9898 + piece.z * 78.233) % Math.PI : null;
  for (let i = 0; i < columns; i++) {
    const [ex, ez, nx, nz] = edge[i];
    // Uneven roots round the foot; a different draw for every tier, so a terrace's do not line up.
    const root = Math.max(.35, 1 + 1.1 * noise(ex * .9 + piece.top * 7, piece.top * 3, ez * .9));
    const pleat = noise(ex * 1.7 - piece.top * 5, 1.3, ez * 1.7);
    let run = 0, lastOut = 0, lastHeight = piece.top;
    // From the lip outward the tissue is unrolled over the side, so it neither stretches nor breaks.
    const unrolled = new Float32Array(rings.length);
    const place = rings.map(([out, height, share, top]) => {
      const up = (height - from) / rise;
      return [out + Math.min(spread, flare * root) * share + (top ? 0 : pleat * .16 * Math.min(1, rise) * Math.max(0, 1 - up) * Math.max(0, Math.min(1, up * 4))), height];
    });
    for (let r = rings.length - 1; r >= 0; r--) {
      const [out, height] = place[r];
      if (!rings[r][3]) run += Math.hypot(out - lastOut, height - lastHeight); else run = out;
      unrolled[r] = run;
      lastOut = out;
      lastHeight = height;
    }
    for (let r = 0; r < rings.length; r++) {
      const top = rings[r][3], k = r * columns + i;
      let [out, height] = place[r];
      const x = ex + nx * out, z = ez + nz * out;
      if (top) {
        height += noise(x * .8, 0, z * .8) * .03;
        if (rugae !== null) {
          const dx = Math.cos(rugae), dz = Math.sin(rugae);
          height += .07 * Math.sin((x * dx + z * dz + Math.sin((x * dz - z * dx) * 1.3) * .35) * 3.4);
        }
      }
      positions[k * 3] = x;
      positions[k * 3 + 1] = baseFloor(x, z) + height;
      positions[k * 3 + 2] = z;
      uvs[k * 2] = (ex + nx * unrolled[r]) / FLOOR_UV;
      uvs[k * 2 + 1] = (ez + nz * unrolled[r]) / FLOOR_UV;
      lifts[k] = Math.min(1, Math.max(0, height / piece.top));
      // The floor's own colour, deep and red at the foot, streaked down the side, catching light on the lip.
      const climb = top ? 1 : THREE.MathUtils.smoothstep((height - from) / Math.min(.9, rise), 0, .9);
      floorTint(color, x, z, .5 * climb);
      // At the toe it is the floor itself; the hollow just above is the deepest.
      const hollow = Math.sin(Math.min(1, Math.max(0, climb * 1.6)) * Math.PI);
      let shade = top ? 1 : 1 - .34 * hollow - .2 * Math.max(0, pleat + .1) * Math.min(1, climb * 4) * (1 - climb) + .06 * climb;
      // The stomach's acid leaves a dark band where it stands.
      if (area === 'stomach') shade *= 1 - .45 * Math.exp(-(((height - .34) / .12) ** 2));
      color.r *= shade;
      color.g *= shade * (1 - .16 * hollow);
      color.b *= shade * (1 - .14 * hollow);
      color.toArray(colors, k * 3);
    }
  }
  const index = [];
  for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < columns; i++) {
    const a = r * columns + i, b = r * columns + (i + 1) % columns, c = a + columns, d = b + columns;
    index.push(a, c, b);
    // The innermost ring is a single point (or a ridge's spine): its triangles have no area.
    if (r + 2 < rings.length || piece.kind === 'ridge') index.push(b, c, d);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Neighbouring points on the innermost ring share a place but not a normal; the top is level there.
  // The toe takes the floor's own normal, so the light runs from the one onto the other unbroken.
  const normal = geometry.attributes.normal;
  for (let i = 0; i < columns; i++) {
    normal.setXYZ((rings.length - 1) * columns + i, 0, 1, 0);
    for (const ring of [0, 1]) normal.setXYZ(ring * columns + i, 0, 1, 0);
  }
  geometry.userData.lifts = lifts;
  return geometry;
}

// `floor`: the arena's floor material, which the raised ground wears; `floorTint`: the colour the
// floor's own vertices carry at a point.
export function createTerrainView(pieces, baseFloor, area = 'artery', floor = null, floorTint = color => color.setRGB(1, 1, 1)) {
  const group = new THREE.Group();
  group.name = 'terrain';
  const material = floor ?? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5 });
  const raised = pieces.filter(piece => piece.kind !== 'mound');
  const build = piece => raisedGeometry(piece, raised, area, baseFloor, floorTint);
  // Everything that stays put is one mesh, so an arena of islands or terraces is a single draw.
  const still = raised.filter(piece => !piece.breathe).map(build);
  if (still.length) {
    const geometry = mergeGeometries(still);
    for (const part of still) part.dispose();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'terrain-static';
    group.add(mesh);
  }
  const breathing = raised.filter(piece => piece.breathe).map(piece => {
    const mesh = new THREE.Mesh(build(piece), material);
    const position = mesh.geometry.attributes.position;
    position.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.computeBoundingSphere();
    mesh.geometry.boundingSphere.radius += piece.breathe.amp;
    group.add(mesh);
    return { piece, position, rest: position.array.slice(), lifts: mesh.geometry.userData.lifts, height: 0 };
  });
  // Breathing platforms swell with the simulation's clock, so they match where the suit stands:
  // the foot stays rooted in the floor and the top rises and falls.
  group.userData.update = time => {
    for (const breath of breathing) {
      const height = pieceTop(breath.piece, time) - breath.piece.top;
      if (height === breath.height) continue;
      breath.height = height;
      for (let i = 0; i < breath.lifts.length; i++) breath.position.array[i * 3 + 1] = breath.rest[i * 3 + 1] + height * breath.lifts[i];
      breath.position.needsUpdate = true;
    }
  };
  return group;
}
