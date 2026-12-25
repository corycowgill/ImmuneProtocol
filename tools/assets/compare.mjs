// Says how far one version of a model is from another: anything that differs in names, tree, places,
// materials, textures, skeleton or clips, and the largest shift of any corner of any triangle. The
// order of vertices and triangles, which the player never sees, may differ.
//
//   node tools/assets/compare.mjs <old.glb> <new.glb>
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
export const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

// How far a repacked model may be off: metres, degrees, shares of the texture, shares of one.
export const LIMITS = { POSITION: 3e-5, NORMAL: .1, TANGENT: .1, TEXCOORD: 3e-5, WEIGHTS: 2e-3, rotation: .02, translation: 3e-5, scale: 3e-5, weights: 1e-4 };

const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
function differ(a, b, path, found) {
  if (typeof a === 'number' && typeof b === 'number' ? close(a, b) : a === b) return;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
    found.push(`${path}: ${JSON.stringify(a)?.slice(0, 80)} is now ${JSON.stringify(b)?.slice(0, 80)}`);
    return;
  }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) differ(a[key], b[key], path + '/' + key, found);
}

const nodeTree = node => ({
  name: node.getName(), translation: node.getTranslation(), rotation: node.getRotation(), scale: node.getScale(), extras: node.getExtras(),
  mesh: node.getMesh() && {
    name: node.getMesh().getName(), extras: node.getMesh().getExtras(), weights: node.getMesh().getWeights(),
    parts: node.getMesh().listPrimitives().map(part => ({
      material: part.getMaterial()?.getName(), attributes: part.listSemantics().sort(), triangles: part.getIndices().getCount() / 3,
      targets: part.listTargets().map(target => target.listSemantics().sort()),
    })),
  },
  skin: node.getSkin() && { name: node.getSkin().getName(), joints: node.getSkin().listJoints().map(joint => joint.getName()),
    inverses: [...node.getSkin().getInverseBindMatrices().getArray()] },
  children: node.listChildren().map(nodeTree),
});
const clipList = root => root.listAnimations().map(clip => ({
  name: clip.getName(),
  seconds: Math.max(...clip.listChannels().map(channel => channel.getSampler().getInput().getArray().at(-1))),
  moves: clip.listChannels().map(channel => `${channel.getTargetNode().getName()}.${channel.getTargetPath()} ${channel.getSampler().getInterpolation()}`).sort(),
}));

const degrees = (dot, half = 1) => Math.acos(Math.min(1, Math.abs(dot))) * half * 180 / Math.PI;
const angle = (a, b) => {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return dot > 0 ? degrees(dot / Math.hypot(a[0], a[1], a[2]) / Math.hypot(b[0], b[1], b[2])) : 180;
};
const furthest = (a, b) => a.reduce((most, value, i) => Math.max(most, Math.abs(value - b[i])), 0);
const distance = (kind, a, b) => kind === 'NORMAL' || kind === 'TANGENT' ? angle(a, b) : furthest(a, b);

// Pairs every triangle with the one nearest to it, corner by corner, whichever corner each starts at.
function compareTriangles(before, after, worst) {
  const names = before.listSemantics();
  const read = part => {
    const index = part.getIndices().getArray(), corner = i => names.map(name => part.getAttribute(name).getElement(index[i], []));
    return Array.from({ length: index.length / 3 }, (_, i) => [corner(i * 3), corner(i * 3 + 1), corner(i * 3 + 2)]);
  };
  const at = names.indexOf('POSITION'), CELL = 2e-4;
  const cellOf = triangle => [0, 1, 2].map(axis => Math.floor((triangle[0][at][axis] + triangle[1][at][axis] + triangle[2][at][axis]) / 3 / CELL));
  const cells = new Map();
  for (const triangle of read(after)) {
    const key = cellOf(triangle).join();
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(triangle);
  }
  let lost = 0;
  for (const triangle of read(before)) {
    const [x, y, z] = cellOf(triangle);
    let best = null, least = Infinity;
    for (let i = 0; i < 27; i++) {
      const cell = cells.get([x + i % 3 - 1, y + Math.floor(i / 3) % 3 - 1, z + Math.floor(i / 9) - 1].join());
      for (const other of cell ?? []) for (let turn = 0; turn < 3; turn++) {
        let off = 0;
        for (let k = 0; k < 3 && off < least; k++) {
          names.forEach((name, n) => { off += distance(name.split('_')[0], triangle[k][n], other[(k + turn) % 3][n]) * (n === at ? 1e3 : 1); });
        }
        if (off < least) { least = off; best = { cell, other, turn }; }
      }
    }
    if (!best) { lost++; continue; }
    best.cell.splice(best.cell.indexOf(best.other), 1);
    names.forEach((name, n) => {
      const kind = name.split('_')[0];
      for (let k = 0; k < 3; k++) worst[kind] = Math.max(worst[kind] ?? 0, distance(kind, triangle[k][n], best.other[(k + best.turn) % 3][n]));
    });
  }
  return lost;
}

// Where a clip has a bone at a time, as the game works it out.
function pose(sampler, time, path) {
  const times = sampler.getInput().getArray(), output = sampler.getOutput(), wide = output.getCount() / times.length;
  const value = key => path !== 'weights' ? output.getElement(key, [])
    : Array.from({ length: wide }, (_, i) => output.getElement(key * wide + i, [])[0]);
  if (time <= times[0]) return value(0);
  if (time >= times.at(-1)) return value(times.length - 1);
  let next = 1;
  while (times[next] < time) next++;
  if (sampler.getInterpolation() === 'STEP') return value(times[next] === time ? next : next - 1);
  const share = (time - times[next - 1]) / (times[next] - times[next - 1]), a = value(next - 1), b = value(next);
  return path === 'rotation' ? slerp(a, b, share) : a.map((from, i) => from + (b[i] - from) * share);
}
function slerp(a, b, share) {
  let dot = a.reduce((sum, value, i) => sum + value * b[i], 0);
  const sign = dot < 0 ? -1 : 1, turn = Math.acos(Math.min(1, dot * sign));
  const [from, to] = turn < 1e-3 ? [1 - share, share] : [Math.sin((1 - share) * turn), Math.sin(share * turn)];
  return a.map((value, i) => value * from + sign * b[i] * to);
}
function compareClip(before, after, worst) {
  const key = channel => channel.getTargetNode().getName() + channel.getTargetPath();
  const others = new Map(after.listChannels().map(channel => [key(channel), channel.getSampler()]));
  for (const channel of before.listChannels()) {
    const path = channel.getTargetPath(), sampler = channel.getSampler(), other = others.get(key(channel));
    const times = sampler.getInput().getArray();
    for (const time of times) for (const late of [0, 1 / 120]) {
      const a = pose(sampler, time + late, path), b = pose(other, time + late, path);
      const off = path === 'rotation'
        ? degrees(a.reduce((sum, value, i) => sum + value * b[i], 0) / Math.hypot(...a) / Math.hypot(...b), 2) : furthest(a, b);
      worst[path] = Math.max(worst[path] ?? 0, off);
    }
  }
}

// { found: what is different, worst: the largest shift of each kind }. Shifts over LIMITS are in `found` too.
export function compare(before, after) {
  const a = before.getRoot(), b = after.getRoot(), found = [], worst = {};
  const scenes = root => root.listScenes().map(scene => ({ name: scene.getName(), nodes: scene.listChildren().map(nodeTree) }));
  differ(scenes(a), scenes(b), 'scene', found);
  differ(clipList(a), clipList(b), 'clip', found);
  const [ours, theirs] = [a, b].map(root => new Map(root.listMaterials().map(material => [material.getName(), material])));
  differ([...ours.keys()].sort(), [...theirs.keys()].sort(), 'material', found);
  for (const [name, material] of ours) if (theirs.has(name) && !material.equals(theirs.get(name))) found.push(`material ${name} is not the same`);
  if (found.length) return { found, worst };
  const meshes = root => root.listNodes().filter(node => node.getMesh()).map(node => node.getMesh().listPrimitives());
  const others = meshes(b);
  meshes(a).forEach((parts, i) => parts.forEach((part, k) => {
    const lost = compareTriangles(part, others[i][k], worst);
    if (lost) found.push(`${lost} triangles have no like`);
  }));
  const clips = b.listAnimations();
  a.listAnimations().forEach((clip, i) => compareClip(clip, clips[i], worst));
  for (const [kind, off] of Object.entries(worst)) if (off > LIMITS[kind]) found.push(`${kind} is off by ${off.toPrecision(2)}`);
  return { found, worst };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [before, after] = await Promise.all(process.argv.slice(2, 4).map(file => io.read(file)));
  const { found, worst } = compare(before, after);
  console.log(found.length ? found.join('\n') : 'the same', worst);
  process.exitCode = found.length ? 1 : 0;
}
