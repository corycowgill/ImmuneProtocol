// The co-op suit texture pass, around tools/suits/refine_textures.py (Blender). Run decode on the
// suit as shipped from the scan pipeline (the pass is not meant to run twice on its own output):
//
//   node tools/suits/refine.mjs decode <suit> <work_dir>   game GLB -> <suit>-plain.glb for Blender
//   node tools/suits/refine.mjs apply  <suit> <work_dir>   Blender's maps -> the game GLB
//
// decode removes meshopt compression and quantisation and folds the (shared) texture transform
// into the UVs, so Blender bakes into the atlas as the textures are laid out. apply swaps the
// refined albedo, ORM (occlusion in red) and repaired normal map, and the repacked UVs when the pass
// relaid them, into dist/assets/suits/rigged/<suit>.glb, points the
// material's occlusion at the ORM map with the same texture transform, and writes it back with
// meshopt compression; the mesh, skin and animation clips are left exactly as they were.
// Needs @gltf-transform/core, /extensions, /functions and meshoptimizer (npm).
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, prune } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [, , command, suit, work] = process.argv;
// KIND=parts works on the jointed suit (dist/assets/suits/<suit>.glb: the first-person arms and
// the fallback body) instead of the rigged one.
const PARTS = process.env.KIND === 'parts';
const folder = PARTS ? '' : 'rigged/';
const game = new URL(`../../dist/assets/suits/${folder}${suit}.glb`, import.meta.url).pathname;
// HD=1 writes the High tier's copy (4K maps, same mesh and layout) to rigged/hd/<suit>.glb, reading
// the shipped suit; run it before the standard apply, which overwrites that suit in place.
const HD = process.env.HD === '1';
const suffix = HD ? '-hd' : '';
const output = HD ? new URL(`../../dist/assets/suits/${folder}hd/${suit}.glb`, import.meta.url).pathname : game;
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
  await io.write(`${work}/${suit}${PARTS ? '-parts' : ''}-plain.glb`, doc);
  console.log('decoded', suit, fold ? 'folded ' + JSON.stringify(fold) : '');
} else if (command === 'apply') {
  const albedo = material.getBaseColorTexture(), mr = material.getMetallicRoughnessTexture();
  albedo.setImage(await readFile(`${work}/${suit}${PARTS ? '-parts' : ''}-albedo${suffix}.webp`)).setMimeType('image/webp');
  mr.setImage(await readFile(`${work}/${suit}${PARTS ? '-parts' : ''}-orm${suffix}.webp`)).setMimeType('image/webp');
  // The repaired normal map, where the pass wrote one.
  const normal = await readFile(`${work}/${suit}${PARTS ? '-parts' : ''}-normal${suffix}.webp`).catch(() => null);
  if (normal) material.getNormalTexture().setImage(normal).setMimeType('image/webp');
  // Occlusion reads the ORM map's red channel.
  material.setOcclusionTexture(mr).setOcclusionStrength(OCCLUSION_STRENGTH);
  const source = material.getMetallicRoughnessTextureInfo(), target = material.getOcclusionTextureInfo();
  target.setTexCoord(source.getTexCoord());
  const infos = [material.getBaseColorTextureInfo(), source, material.getNormalTextureInfo(), target];
  const base = `${work}/${suit}${PARTS ? '-parts' : ''}`;
  const uv = await readFile(`${base}-uv.bin`).catch(() => null);
  if (uv) {
    // The repacked layout (refine_textures.py): a UV per triangle corner. Corners are matched to
    // the GLB's triangles by their vertices; a vertex whose corners now sit on different islands
    // is split, the copy carrying every attribute (position, normal, skin weights, morphs) of the
    // original, so skinning and clips are unchanged. The old quantisation transform goes away.
    const tri = await readFile(`${base}-tri.bin`);
    // A jointed suit was baked as one joined mesh: each part's vertices are a range of it.
    const ranges = PARTS ? JSON.parse(await readFile(`${base}-parts.json`, 'utf8')) : null;
    const corners = new Uint32Array(tri.buffer, tri.byteOffset, tri.byteLength / 4);
    const cornerUv = new Float32Array(uv.buffer, uv.byteOffset, uv.byteLength / 4);
    const byFace = new Map();
    const partOf = v => ranges ? ranges.find(r => v >= r.start && v < r.start + r.count) : { joint: '', start: 0 };
    for (let t = 0; t < corners.length / 3; t++) {
      const range = partOf(corners[t * 3]);
      const face = [corners[t * 3], corners[t * 3 + 1], corners[t * 3 + 2]].map(v => v - range.start);
      const key = range.joint + '|' + [...face].sort((a, b) => a - b).join(',');
      if (!byFace.has(key)) byFace.set(key, []);
      byFace.get(key).push(face.map((v, k) => [v, cornerUv[(t * 3 + k) * 2], cornerUv[(t * 3 + k) * 2 + 1]]));
    }
    const jointOf = mesh => {
      if (!ranges) return '';
      for (const node of doc.getRoot().listNodes()) {
        if (node.getMesh() !== mesh) continue;
        for (let p = node; p; p = p.listParents().find(x => x.propertyType === 'Node')) {
          const name = p.getName().split('.')[0];
          if (ranges.some(r => r.joint === name)) return name;
        }
      }
      throw new Error('a mesh with no joint');
    };
    for (const mesh of doc.getRoot().listMeshes()) for (const prim of mesh.listPrimitives()) {
      const joint = jointOf(mesh);
      const indices = prim.getIndices().getArray();
      const count = prim.getAttribute('POSITION').getCount();
      const origin = [], newUv = [], seen = new Map(), out = new Uint32Array(indices.length);
      const firstUv = new Map();
      let missing = 0;
      for (let t = 0; t < indices.length / 3; t++) {
        const face = [indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]];
        const list = byFace.get(joint + '|' + [...face].sort((a, b) => a - b).join(','));
        const match = list?.shift();
        if (!match) missing++;
        for (let k = 0; k < 3; k++) {
          const v = face[k];
          const hit = match?.find(c => c[0] === v);
          const [u, w] = hit ? [hit[1], hit[2]] : firstUv.get(v) ?? [0, 0];
          if (!firstUv.has(v)) firstUv.set(v, [u, w]);
          const key = v + ':' + Math.round(u * 65536) + ':' + Math.round(w * 65536);
          let index = seen.get(key);
          if (index === undefined) { index = origin.length; seen.set(key, index); origin.push(v); newUv.push(u, w); }
          out[t * 3 + k] = index;
        }
      }
      const copy = accessor => {
        const size = accessor.getElementSize(), src = accessor.getArray();
        const dst = new src.constructor(origin.length * size);
        origin.forEach((v, i) => { for (let c = 0; c < size; c++) dst[i * size + c] = src[v * size + c]; });
        return doc.createAccessor().setType(accessor.getType()).setArray(dst).setNormalized(accessor.getNormalized()).setBuffer(accessor.getBuffer());
      };
      for (const semantic of prim.listSemantics()) {
        if (semantic === 'TEXCOORD_0') continue;
        prim.setAttribute(semantic, copy(prim.getAttribute(semantic)));
      }
      for (const target of prim.listTargets()) for (const semantic of target.listSemantics()) target.setAttribute(semantic, copy(target.getAttribute(semantic)));
      prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(newUv)).setBuffer(prim.getAttribute('POSITION').getBuffer()));
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(origin.length > 65535 ? out : new Uint16Array(out)).setBuffer(prim.getIndices().getBuffer()));
      console.log('repacked UVs' + (joint ? ' ' + joint : '') + ':', count, '->', origin.length, 'vertices (', origin.length - count, 'split at new seams );', missing, 'triangles without a match');
    }
    for (const info of infos) info?.setExtension('KHR_texture_transform', null);
    await doc.transform(prune());
  } else {
    // Same layout: occlusion goes through the same UV transform as the others.
    const transform = source.getExtension('KHR_texture_transform');
    if (transform) {
      const ext = doc.createExtension(ALL_EXTENSIONS.find(e => e.EXTENSION_NAME === 'KHR_texture_transform'));
      target.setExtension('KHR_texture_transform', ext.createTransform().setScale(transform.getScale()).setOffset(transform.getOffset()));
    }
  }
  await mkdir(dirname(output), { recursive: true });
  await io.write(output, doc);
  console.log('applied', suit, HD ? '(HD)' : '', (await readFile(output)).length, 'bytes');
} else {
  console.error('usage: node tools/suits/refine.mjs decode|apply <suit> <work_dir>');
  process.exit(1);
}
