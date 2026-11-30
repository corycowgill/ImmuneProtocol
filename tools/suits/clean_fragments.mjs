// Removes the scan's floating debris from the rigged suits: the small loose pieces (a handful of
// triangles each, hundreds per suit) that the TRELLIS scan left around the body and that read as
// shards and specks off the armour. Only the triangle list changes: every loose piece (connected
// by shared corner positions) under MIN_TRIS triangles is dropped; the body, its UVs, skin, maps
// and clips are untouched.
//
//   node tools/suits/clean_fragments.mjs <suit.glb> [<suit.glb> ...]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const MIN_TRIS = 24;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

for (const path of process.argv.slice(2)) {
  const doc = await io.read(path);
  for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION').getArray(), indices = prim.getIndices(), idx = indices.getArray();
    // Corners at the same place are one point (UV seams split vertices but not the surface).
    const ids = new Map(), point = new Uint32Array(pos.length / 3);
    for (let i = 0; i < point.length; i++) {
      const key = `${pos[3 * i]},${pos[3 * i + 1]},${pos[3 * i + 2]}`;
      if (!ids.has(key)) ids.set(key, ids.size);
      point[i] = ids.get(key);
    }
    const parent = new Int32Array(ids.size).map((_, i) => i);
    const find = a => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
    for (let t = 0; t < idx.length; t += 3) { join(point[idx[t]], point[idx[t + 1]]); join(point[idx[t]], point[idx[t + 2]]); }
    const size = new Map();
    for (let t = 0; t < idx.length; t += 3) { const r = find(point[idx[t]]); size.set(r, (size.get(r) ?? 0) + 1); }
    const keep = [];
    let dropped = 0, pieces = 0;
    for (const [, n] of size) if (n < MIN_TRIS) pieces++;
    for (let t = 0; t < idx.length; t += 3) {
      if (size.get(find(point[idx[t]])) < MIN_TRIS) { dropped++; continue; }
      keep.push(idx[t], idx[t + 1], idx[t + 2]);
    }
    if (!dropped) continue;
    indices.setArray(new idx.constructor(keep));
    console.log(path.split('/').slice(-2).join('/'), mesh.getName(), `dropped ${pieces} loose pieces (${dropped} triangles), kept ${keep.length / 3}`);
  }
  await io.write(path, doc);
}
