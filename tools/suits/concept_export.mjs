// Exports a rigged suit (4K copy) for tools/suits/concept_pass.py: its bind-pose positions and
// normals (metres, dequantised, the mesh node's transform applied), its UVs as the maps are laid
// out (texture transform applied, glTF V down), its triangles, and its colour, ORM and normal maps.
//
//   node tools/suits/concept_export.mjs <suit> <work_dir>
import { mkdir, writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';

const [, , suit, work] = process.argv;
await MeshoptDecoder.ready;
await mkdir(work, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(`dist/assets/suits/rigged/hd/${suit}.glb`);
await doc.transform(dequantize());
const node = doc.getRoot().listNodes().find(n => n.getMesh());
const prim = node.getMesh().listPrimitives()[0];
const material = prim.getMaterial();
const m = node.getWorldMatrix();
const pos = prim.getAttribute('POSITION').getArray(), nrm = prim.getAttribute('NORMAL').getArray();
const P = new Float32Array(pos.length), N = new Float32Array(pos.length);
for (let i = 0; i < pos.length; i += 3) {
  const [x, y, z] = [pos[i], pos[i + 1], pos[i + 2]];
  P[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; P[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; P[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  const [a, b, c] = [nrm[i], nrm[i + 1], nrm[i + 2]];
  const nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c, l = Math.hypot(nx, ny, nz) || 1;
  N[i] = nx / l; N[i + 1] = ny / l; N[i + 2] = nz / l;
}
const t = material.getBaseColorTextureInfo().getExtension('KHR_texture_transform');
const [sx, sy] = t ? t.getScale() : [1, 1], [ox, oy] = t ? t.getOffset() : [0, 0];
const uv = prim.getAttribute('TEXCOORD_0').getArray(), U = new Float32Array(uv.length);
for (let i = 0; i < uv.length; i += 2) { U[i] = uv[i] * sx + ox; U[i + 1] = uv[i + 1] * sy + oy; }
const save = (name, a) => writeFile(`${work}/${suit}-${name}`, Buffer.from(a.buffer, a.byteOffset, a.byteLength));
await save('pos.bin', P); await save('nrm.bin', N); await save('uvs.bin', U);
await save('idx.bin', Uint32Array.from(prim.getIndices().getArray()));
// The joints at rest (the bind pose), for aligning the arms.
const joints = {};
for (const joint of node.getSkin().listJoints()) joints[joint.getName()] = joint.getWorldTranslation();
await writeFile(`${work}/${suit}-joints.json`, JSON.stringify(joints));
await writeFile(`${work}/${suit}-albedo-hd.webp`, material.getBaseColorTexture().getImage());
await writeFile(`${work}/${suit}-orm-hd.webp`, material.getMetallicRoughnessTexture().getImage());
await writeFile(`${work}/${suit}-normal-hd.webp`, material.getNormalTexture().getImage());
console.log(suit, P.length / 3, 'vertices', prim.getIndices().getCount() / 3, 'triangles; transform', JSON.stringify({ sx, sy, ox, oy }));
