// Copies clips authored by tools/nanonaut/add_clips.py into a shipped suit, by bone name, leaving
// its mesh, maps, skin and existing clips as they were.
//
//   node tools/nanonaut/merge_clips.mjs <anims.glb> <suit.glb> [<suit.glb> ...]
//
// The skeleton add_clips.py exported must sit where the suit's does at rest (the same bones, at
// the same places): rotations and the hips' travel are local to each bone's parent, so a mismatch
// would bend every clip. That is checked first and the merge refused if it fails. A clip of the
// same name already in the suit is replaced.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [, , animsPath, ...suits] = process.argv;
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const anims = await io.read(animsPath);
const clips = anims.getRoot().listAnimations();

for (const path of suits) {
  const doc = await io.read(path);
  const byName = new Map(doc.getRoot().listNodes().map(n => [n.getName(), n]));
  // The rest check: every animated bone exists, and sits where it does in the suit.
  let worst = 0, missing = new Set();
  for (const node of anims.getRoot().listNodes()) {
    const mine = byName.get(node.getName());
    if (!mine) { if (clips.some(c => c.listChannels().some(ch => ch.getTargetNode() === node))) missing.add(node.getName()); continue; }
    const a = node.getTranslation(), b = mine.getTranslation();
    worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  }
  if (missing.size) throw new Error(`${path}: animated bones missing from the suit: ${[...missing].join(', ')}`);
  if (worst > .002) throw new Error(`${path}: the exported skeleton's rest differs from the suit's by ${worst.toFixed(4)} m`);
  const buffer = doc.getRoot().listBuffers()[0];
  for (const clip of clips) {
    doc.getRoot().listAnimations().filter(a => a.getName() === clip.getName()).forEach(a => a.dispose());
    const out = doc.createAnimation(clip.getName());
    for (const channel of clip.listChannels()) {
      const target = byName.get(channel.getTargetNode().getName());
      if (!target) continue;
      const sampler = channel.getSampler();
      const input = doc.createAccessor().setType('SCALAR').setArray(sampler.getInput().getArray().slice()).setBuffer(buffer);
      const output = doc.createAccessor().setType(sampler.getOutput().getType()).setArray(sampler.getOutput().getArray().slice()).setBuffer(buffer);
      const s = doc.createAnimationSampler().setInput(input).setOutput(output).setInterpolation(sampler.getInterpolation());
      out.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(target).setTargetPath(channel.getTargetPath()).setSampler(s));
    }
    console.log(path.split('/').slice(-2).join('/'), '+', clip.getName(), out.listChannels().length, 'channels');
  }
  await io.write(path, doc);
  console.log(path.split('/').slice(-2).join('/'), 'rest check worst', (worst * 1000).toFixed(2), 'mm; clips', doc.getRoot().listAnimations().map(a => a.getName()).join(' '));
}
