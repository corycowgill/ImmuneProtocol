// Finishes a regenerated suit build (dist/assets/suits/rigged/<suit>_v2.glb): exports its colour
// and metallic-roughness maps for tools/suits/material_pass.py, or writes the pass's ORM back and
// meshopt-compresses the file as the shipped suits are.
//
//   node tools/suits/finish_v2.mjs export <suit> <work_dir>
//   node tools/suits/finish_v2.mjs apply  <suit> <work_dir>
//   node tools/suits/finish_v2.mjs hd     <suit> <work_dir>   the High tier's 4K copy, rigged/hd/<suit>.glb:
//     the same file with <work_dir>/<suit>_v2-4k-albedo.webp, -4k-normal.webp and -4k-orm.webp (the
//     build's own 4K bakes; tools/suits/hd_v2.sh makes them) in place of its 2K maps.
import { readFile, writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [, , command, suit, work] = process.argv;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
// FILE= another model built the same way (the enemy soldier: dist/assets/enemies/nanonaut.glb).
const path = process.env.FILE ?? `dist/assets/suits/rigged/${suit}_v2.glb`;
const doc = await io.read(path);
const material = doc.getRoot().listMaterials()[0];
if (command === 'export') {
  await writeFile(`${work}/${suit}_v2-albedo.png`, material.getBaseColorTexture().getImage());
  await writeFile(`${work}/${suit}_v2-orm.png`, material.getMetallicRoughnessTexture().getImage());
  console.log('exported', suit, material.getBaseColorTexture().getMimeType());
} else if (command === 'hd') {
  const swap = async (texture, name) => texture.setImage(await readFile(`${work}/${suit}_v2-4k-${name}.webp`)).setMimeType('image/webp');
  await swap(material.getBaseColorTexture(), 'albedo');
  await swap(material.getNormalTexture(), 'normal');
  await swap(material.getMetallicRoughnessTexture(), 'orm');
  const out = `dist/assets/suits/rigged/hd/${suit}.glb`;
  await io.write(out, doc);
  console.log('wrote', out, (await readFile(out)).length);
} else {
  const orm = await readFile(`${work}/${suit}_v2-material-orm-hd.webp`);
  const texture = material.getMetallicRoughnessTexture();
  texture.setImage(orm).setMimeType('image/webp');
  // Occlusion reads the same map's red channel, as on the shipped suits.
  material.setOcclusionTexture(texture);
  material.setMetallicFactor(1).setRoughnessFactor(1);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  await io.write(path, doc);
  console.log('wrote', path, (await readFile(path)).length);
}
