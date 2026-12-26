// Makes a finished model smaller to download without changing how it looks, moves or is named. The
// last step of the suit, soldier, weapon, machine and drone pipelines; the other pathogens come out of
// gltfpack, which does as much.
//
//   node tools/assets/repack.mjs [--check] [model.glb ...]     (all of FILES when none is named)
//
// Vertices are put in the order that packs best, equal data is stored once, the bits of a number that
// nobody can see are rounded away (BITS), and the whole is packed with meshopt. Vertices stay 32-bit
// floats, so the code that cuts, joins and tears them reads what it always did. (Eight-bit normals,
// gltf-transform's own choice, are a degree off, on weapons held at the eye.) Each file is then read
// back and compared with what it was made from (compare.mjs), and only written if nothing moved further
// than LIMITS allow, and if it saves anything: a packed file is left alone. After it, run
// `node tools/assets/versions.mjs`: a changed file needs a new version.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { PropertyType } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { compare, io } from './compare.mjs';

const assets = new URL('../../dist/assets/', import.meta.url);
const SUITS = ['bathysphere', 'lifeline', 'vanguard', 'wraith'];
export const FILES = [
  ...SUITS.map(id => `suits/rigged/${id}.glb`), ...SUITS.map(id => `suits/rigged/hd/${id}.glb`),
  ...['nanonaut', 'boss-nanobot', 'rogue-bot', 'crawler'].map(id => `enemies/${id}.glb`),
  ...['carbine', 'launcher', 'pistol', 'shotgun', 'sniper'].map(id => `weapons/${id}.glb`),
  'companions/drone.glb',
];

// Binary places kept after the point: a thirtieth of a millimetre, a twentieth of a degree, a
// sixteenth of a texel on a 2K map.
const BITS = { POSITION: 15, NORMAL: 10, TANGENT: 10, TEXCOORD: 15, WEIGHTS: 10, translation: 16, scale: 16, weights: 16 };

function round(accessor, bits) {
  const values = accessor.getArray();
  if (!(values instanceof Float32Array)) return;
  accessor.setArray(values.map(value => Math.round(value * 2 ** bits) / 2 ** bits));
}
const roundVertices = document => {
  const seen = new Set();
  for (const primitive of document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives())) {
    for (const part of [primitive, ...primitive.listTargets()]) for (const name of part.listSemantics()) {
      const accessor = part.getAttribute(name), bits = BITS[name.split('_')[0]];
      if (!bits || seen.has(accessor)) continue;
      seen.add(accessor);
      round(accessor, bits);
    }
  }
};
// A turn is four shares of one: 16 bits each hold it to a hundredth of a degree in half the bytes.
const roundClips = document => {
  const seen = new Set();
  for (const channel of document.getRoot().listAnimations().flatMap(clip => clip.listChannels())) {
    const output = channel.getSampler().getOutput(), path = channel.getTargetPath();
    if (seen.has(output) || !(output.getArray() instanceof Float32Array)) continue;
    seen.add(output);
    if (path === 'rotation') output.setArray(Int16Array.from(output.getArray(), value => Math.round(value * 32767))).setNormalized(true);
    else if (BITS[path]) round(output, BITS[path]);
  }
};

export async function repack(bytes) {
  const document = await io.readBinary(bytes);
  await document.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }),
    prune({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.BUFFER], keepAttributes: true, keepLeaves: true, keepSolidTextures: true }),
    reorder({ encoder: MeshoptEncoder, target: 'size' }), roundVertices, roundClips,
    dedup({ propertyTypes: [PropertyType.ACCESSOR] }),
  );
  document.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  return io.writeBinary(document);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const named = process.argv.slice(2).filter(name => name !== '--check');
  for (const name of named.length ? named : FILES) {
    const file = named.length ? name : fileURLToPath(new URL(name, assets));
    const before = readFileSync(file), after = await repack(before);
    const { found, worst } = compare(await io.readBinary(before), await io.readBinary(after));
    // As the web host sends it.
    const [was, now] = [before, after].map(bytes => Math.round(gzipSync(bytes).length / 1024));
    console.log(`${name.padEnd(34)} ${was} KB sent, now ${now} KB  ${Object.entries(worst).map(([kind, off]) => `${kind} ${off.toPrecision(2)}`).join(', ')}`);
    if (found.length) {
      console.error('  NOT WRITTEN: ' + found.slice(0, 8).join('\n  '));
      process.exitCode = 1;
    } else if (now > was * .98) console.log('  Left as it is: it is packed already.');
    else if (!process.argv.includes('--check')) writeFileSync(file, after);
  }
}
