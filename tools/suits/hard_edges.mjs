// Hard edges for a rigged suit: auto-smooth shading. Where two faces meet at more than ANGLE, the
// corners on each side keep their own normal (the shared vertex is split), so a plate's edge
// catches a crisp highlight; shallower joins stay smooth. Each corner's normal is the area-weighted
// average of the faces around its point that are within ANGLE of its own face. Tangents are then
// rebuilt for the new normals (tangents.mjs), and unused arrays pruned. Skin, UVs and clips are
// copied with each split vertex.
//
//   node tools/suits/hard_edges.mjs [--dry] [--angle 40] <suit.glb> [<suit.glb> ...]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { addTangents } from './tangents.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const angleAt = args.indexOf('--angle');
const ANGLE = angleAt >= 0 ? Number(args[angleAt + 1]) : 40;
const files = args.filter((a, i) => !a.startsWith('--') && (angleAt < 0 || i !== angleAt + 1));
const COS = Math.cos(ANGLE * Math.PI / 180);
// A plate edge: a chain of sharp edges at least this many long, spanning at least this far (metres).
const MIN_CHAIN = 10, MIN_LENGTH = .08;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

for (const path of files) {
  const doc = await io.read(path);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const pos = prim.getAttribute('POSITION').getArray();
  const idx = prim.getIndices().getArray();
  const tris = idx.length / 3;
  // Welded points (quantised positions: equal integers are the same point).
  const ids = new Map(), point = new Uint32Array(pos.length / 3);
  for (let v = 0; v < point.length; v++) {
    const key = pos[3 * v] + ',' + pos[3 * v + 1] + ',' + pos[3 * v + 2];
    if (!ids.has(key)) ids.set(key, ids.size);
    point[v] = ids.get(key);
  }
  // Face normals (area-weighted, unnormalised) and unit normals.
  const fn = new Float64Array(tris * 3), fu = new Float64Array(tris * 3);
  for (let t = 0; t < tris; t++) {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    fn.set([nx, ny, nz], 3 * t); fu.set([nx / l, ny / l, nz / l], 3 * t);
  }
  // The faces around each point.
  const around = Array.from({ length: ids.size }, () => []);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) around[point[idx[3 * t + k]]].push(t);
  // Dihedral angles over shared edges, for the report.
  const edges = new Map(), sharpPairs = [];
  const firstVertex = new Uint32Array(ids.size);
  for (let v = point.length - 1; v >= 0; v--) firstVertex[point[v]] = v;
  let sharp = 0, total = 0;
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) {
    const p = point[idx[3 * t + k]], q = point[idx[3 * t + (k + 1) % 3]];
    const key = p < q ? p + ':' + q : q + ':' + p;
    const other = edges.get(key);
    if (other === undefined) { edges.set(key, t); continue; }
    const dot = fu[3 * t] * fu[3 * other] + fu[3 * t + 1] * fu[3 * other + 1] + fu[3 * t + 2] * fu[3 * other + 2];
    total++;
    if (dot < COS) { sharp++; sharpPairs.push([p, q]); }
  }
  // Only long runs of sharp edges are plate edges: the scan's scattered jagged facets are not, and
  // splitting at them would make the surface faceted. Sharp edges are joined into chains through
  // their points; a chain counts if it has MIN_CHAIN edges and spans MIN_LENGTH metres.
  const parent = new Int32Array(ids.size).map((_, i) => i);
  const find = a => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (const [p, q] of sharpPairs) { const a = find(p), b = find(q); if (a !== b) parent[b] = a; }
  const chainEdges = new Map(), chainBox = new Map();
  const node = doc.getRoot().listNodes().find(n => n.getMesh());
  const metre = Math.hypot(...node.getWorldMatrix().slice(0, 3));
  const where = p => { const v = firstVertex[p]; return [pos[3 * v] * metre, pos[3 * v + 1] * metre, pos[3 * v + 2] * metre]; };
  for (const [p, q] of sharpPairs) {
    const r = find(p);
    chainEdges.set(r, (chainEdges.get(r) ?? 0) + 1);
    const box = chainBox.get(r) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const c of [where(p), where(q)]) for (let i = 0; i < 3; i++) { box[i] = Math.min(box[i], c[i]); box[i + 3] = Math.max(box[i + 3], c[i]); }
    chainBox.set(r, box);
  }
  const kept = new Uint8Array(ids.size);
  let keptEdges = 0;
  for (const [p, q] of sharpPairs) {
    const r = find(p), box = chainBox.get(r);
    const span = Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]);
    if (chainEdges.get(r) >= MIN_CHAIN && span >= MIN_LENGTH) { kept[p] = kept[q] = 1; keptEdges++; }
  }
  // Each corner's normal: smooth (every face around its point) unless the point lies on a plate
  // edge, where only the faces within ANGLE of its own face count.
  const cornerN = new Float32Array(idx.length * 3);
  for (let t = 0; t < tris; t++) for (let k = 0; k < 3; k++) {
    let x = 0, y = 0, z = 0;
    const p = point[idx[3 * t + k]];
    for (const f of around[p]) {
      const dot = fu[3 * t] * fu[3 * f] + fu[3 * t + 1] * fu[3 * f + 1] + fu[3 * t + 2] * fu[3 * f + 2];
      if (!kept[p] || dot >= COS) { x += fn[3 * f]; y += fn[3 * f + 1]; z += fn[3 * f + 2]; }
    }
    const l = Math.hypot(x, y, z) || 1;
    cornerN.set([x / l, y / l, z / l], 3 * (3 * t + k));
  }
  // Split vertices whose corners now disagree.
  const seen = new Map(), origin = [], normals = [], out = new Uint32Array(idx.length);
  for (let c = 0; c < idx.length; c++) {
    const v = idx[c], n = cornerN.subarray(3 * c, 3 * c + 3);
    const key = v + ':' + Math.round(n[0] * 127) + ':' + Math.round(n[1] * 127) + ':' + Math.round(n[2] * 127);
    let at = seen.get(key);
    if (at === undefined) { at = origin.length; seen.set(key, at); origin.push(v); normals.push(n[0], n[1], n[2]); }
    out[c] = at;
  }
  const before = new Set(idx).size;
  console.log(path.split('/').slice(-2).join('/'), `${(sharp / total * 100).toFixed(1)}% of ${total} edges sharper than ${ANGLE} deg, ${keptEdges} on plate-edge chains;`,
    `${origin.length - before} vertices split (${before} -> ${origin.length})`);
  if (dry) continue;
  const copy = accessor => {
    const size = accessor.getElementSize(), src = accessor.getArray(), dst = new src.constructor(origin.length * size);
    origin.forEach((v, i) => { for (let k = 0; k < size; k++) dst[i * size + k] = src[v * size + k]; });
    return accessor.clone().setArray(dst);
  };
  for (const semantic of prim.listSemantics()) {
    if (semantic === 'TANGENT') continue;
    const copied = copy(prim.getAttribute(semantic));
    if (semantic === 'NORMAL') copied.setArray(Int8Array.from(normals, n => Math.round(Math.max(-1, Math.min(1, n)) * 127)));
    prim.setAttribute(semantic, copied);
  }
  prim.setAttribute('TANGENT', null);
  prim.setIndices(prim.getIndices().clone().setArray(origin.length > 65535 ? out : new Uint16Array(out)));
  addTangents(prim);
  await doc.transform(prune({ keepAttributes: true, keepLeaves: true }));
  await io.write(path, doc);
}
