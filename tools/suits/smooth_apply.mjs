// Writes the surface pass (tools/suits/smooth_pass.py) into a rigged suit, 2K and 4K: the smoothed
// positions (re-quantised in place, under the mesh node's transform), their normals, the cleaned
// normal map, and fresh MikkTSpace tangents for the new surface. Skin, UVs, clips and the other
// maps are unchanged.
//
//   node tools/suits/smooth_apply.mjs <suit> <work_dir>
import { readFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { prune } from '@gltf-transform/functions';
import { addTangents } from './tangents.mjs';

const [, , suit, work] = process.argv;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const floats = async name => { const b = await readFile(`${work}/${suit}-${name}`); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };
const P = await floats('smooth-pos.bin'), N = await floats('smooth-nrm.bin');

function invert(m) {
  // A rotation-free, uniformly scaled transform (the quantisation's): x = s * raw + t.
  const s = Math.hypot(m[0], m[1], m[2]);
  if (Math.abs(m[1]) + Math.abs(m[2]) + Math.abs(m[4]) + Math.abs(m[6]) + Math.abs(m[8]) + Math.abs(m[9]) > 1e-9 * s) throw new Error('the mesh node is rotated');
  return { s, t: [m[12], m[13], m[14]] };
}

for (const [path, suffix] of [[`dist/assets/suits/rigged/${suit}.glb`, ''], [`dist/assets/suits/rigged/hd/${suit}.glb`, '-hd']]) {
  const doc = await io.read(path);
  const node = doc.getRoot().listNodes().find(n => n.getMesh());
  const prim = node.getMesh().listPrimitives()[0];
  const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL');
  if (pos.getCount() * 3 !== P.length) throw new Error(`${path}: ${pos.getCount()} vertices, the pass has ${P.length / 3}`);
  const { s, t } = invert(node.getWorldMatrix());
  const raw = pos.getArray().slice(), max = raw.constructor === Uint16Array ? 65535 : raw.constructor === Int16Array ? 32767 : Infinity;
  for (let i = 0; i < P.length; i++) raw[i] = Math.max(0, Math.min(max, Math.round((P[i] - t[i % 3]) / s)));
  pos.setArray(raw);
  const n8 = nrm.getArray().slice();
  for (let i = 0; i < N.length; i++) n8[i] = Math.round(Math.max(-1, Math.min(1, N[i])) * 127);
  nrm.setArray(n8);
  prim.setAttribute('TANGENT', null);
  addTangents(prim);
  const material = prim.getMaterial();
  material.getNormalTexture().setImage(await readFile(`${work}/${suit}-smooth-normal${suffix}.webp`)).setMimeType('image/webp');
  // The arrays the tangent pass replaced are no longer used.
  await doc.transform(prune({ keepAttributes: true, keepLeaves: true }));
  await io.write(path, doc);
  console.log('wrote', path, (await readFile(path)).length);
}
