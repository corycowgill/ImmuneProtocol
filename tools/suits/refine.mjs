// The co-op suit texture refinement, around tools/suits/refine_textures.py (Blender):
//
//   node tools/suits/refine.mjs decode <suit> <work_dir>   game GLB -> <suit>-plain.glb for Blender
//   node tools/suits/refine.mjs apply  <suit> <work_dir>   Blender's maps -> the game GLB
//
// decode removes meshopt compression and quantisation and folds the (shared) texture transform
// into the UVs, so Blender bakes into the atlas as the textures are laid out. apply swaps the
// refined albedo and ORM (occlusion in red) into dist/assets/suits/rigged/<suit>.glb, points the
// material's occlusion at the ORM map with the same texture transform, and writes it back with
// meshopt compression; the mesh, skin and animation clips are left exactly as they were.
// Needs @gltf-transform/core, /extensions, /functions and meshoptimizer (npm).
import { readFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [, , command, suit, work] = process.argv;
const game = new URL(`../../dist/assets/suits/rigged/${suit}.glb`, import.meta.url).pathname;
// How strongly the baked occlusion darkens the ambient light (glTF occlusion strength).
const OCCLUSION_STRENGTH = Number(process.env.OCCLUSION_STRENGTH ?? .85);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(game);
const material = doc.getRoot().listMaterials()[0];

if (command === 'decode') {
  await doc.transform(dequantize());
  for (const name of ['EXT_meshopt_compression', 'KHR_mesh_quantization']) doc.getRoot().listExtensionsUsed().find(e => e.extensionName === name)?.dispose();
  let fold = null;
  for (const info of [material.getBaseColorTextureInfo(), material.getMetallicRoughnessTextureInfo(), material.getNormalTextureInfo(), material.getOcclusionTextureInfo()]) {
    const t = info?.getExtension('KHR_texture_transform');
    if (!t) continue;
    fold ??= { scale: t.getScale(), offset: t.getOffset() };
    info.setExtension('KHR_texture_transform', null);
  }
  if (fold) for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
    const uv = prim.getAttribute('TEXCOORD_0'), a = uv.getArray().slice();
    for (let i = 0; i < a.length; i += 2) { a[i] = a[i] * fold.scale[0] + fold.offset[0]; a[i + 1] = a[i + 1] * fold.scale[1] + fold.offset[1]; }
    uv.setArray(a);
  }
  await io.write(`${work}/${suit}-plain.glb`, doc);
  console.log('decoded', suit, fold ? 'folded ' + JSON.stringify(fold) : '');
} else if (command === 'apply') {
  const albedo = material.getBaseColorTexture(), mr = material.getMetallicRoughnessTexture();
  albedo.setImage(await readFile(`${work}/${suit}-albedo.webp`)).setMimeType('image/webp');
  mr.setImage(await readFile(`${work}/${suit}-orm.webp`)).setMimeType('image/webp');
  // Occlusion reads the ORM map's red channel, through the same UV transform as the others.
  material.setOcclusionTexture(mr).setOcclusionStrength(OCCLUSION_STRENGTH);
  const source = material.getMetallicRoughnessTextureInfo(), target = material.getOcclusionTextureInfo();
  target.setTexCoord(source.getTexCoord());
  const transform = source.getExtension('KHR_texture_transform');
  if (transform) {
    const ext = doc.createExtension(ALL_EXTENSIONS.find(e => e.EXTENSION_NAME === 'KHR_texture_transform'));
    target.setExtension('KHR_texture_transform', ext.createTransform().setScale(transform.getScale()).setOffset(transform.getOffset()));
  }
  await io.write(game, doc);
  console.log('applied', suit, (await readFile(game)).length, 'bytes');
} else {
  console.error('usage: node tools/suits/refine.mjs decode|apply <suit> <work_dir>');
  process.exit(1);
}
