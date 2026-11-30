// Writes the concept pass's maps (tools/suits/concept_pass.py) into a rigged suit: the colour and
// ORM maps are replaced, and an emissive map is added (the suit's lights), sharing the colour map's
// UVs and texture transform; the 4K maps go into rigged/hd, the 2K into rigged.
//
//   node tools/suits/concept_apply.mjs <suit> <work_dir>
import { readFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [, , suit, work] = process.argv;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
for (const [path, suffix] of [[`dist/assets/suits/rigged/${suit}.glb`, ''], [`dist/assets/suits/rigged/hd/${suit}.glb`, '-hd']]) {
  const doc = await io.read(path);
  const material = doc.getRoot().listMaterials()[0];
  const image = name => readFile(`${work}/${suit}-concept-${name}${suffix}.webp`);
  material.getBaseColorTexture().setImage(await image('albedo')).setMimeType('image/webp');
  // The material pass's ORM (tools/suits/material_pass.py: per-material roughness and metal) when
  // it has been run, the concept pass's otherwise.
  const orm = await readFile(`${work}/${suit}-material-orm${suffix}.webp`).catch(() => image('orm'));
  material.getMetallicRoughnessTexture().setImage(orm).setMimeType('image/webp');
  let emissive = material.getEmissiveTexture();
  if (!emissive) {
    emissive = doc.createTexture(`${suit}-emissive`).setMimeType('image/webp');
    material.setEmissiveTexture(emissive);
    const from = material.getBaseColorTextureInfo(), to = material.getEmissiveTextureInfo();
    to.setTexCoord(from.getTexCoord());
    to.setMinFilter(from.getMinFilter()).setMagFilter(from.getMagFilter()).setWrapS(from.getWrapS()).setWrapT(from.getWrapT());
    const t = from.getExtension('KHR_texture_transform');
    if (t) to.setExtension('KHR_texture_transform', t.clone());
  }
  emissive.setImage(await image('emissive'));
  material.setEmissiveFactor([1, 1, 1]);
  await io.write(path, doc);
  console.log('wrote', path, (await readFile(path)).length);
}
