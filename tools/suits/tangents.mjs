// MikkTSpace tangents for a suit's primitive (shared by the suit tools; the same as refine.mjs's).
import { generateTangents } from 'mikktspace';

// MikkTSpace tangents for an indexed (and quantised) primitive: the triangles are expanded to float
// corners, MikkTSpace runs on them, and each corner's tangent is folded back onto its vertex; a
// vertex whose corners disagree (a tangent seam) is split, the copy carrying every attribute.
export function addTangents(prim) {
  if (!prim.getAttribute('NORMAL') || !prim.getAttribute('TEXCOORD_0') || !prim.getIndices()) return;
  const indices = prim.getIndices().getArray();
  const element = (accessor, i, size) => accessor.getElement(i, new Array(size));
  const pos = prim.getAttribute('POSITION'), nrm = prim.getAttribute('NORMAL'), uvs = prim.getAttribute('TEXCOORD_0');
  const n = indices.length;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
  for (let c = 0; c < n; c++) {
    const v = indices[c];
    P.set(element(pos, v, 3), c * 3);
    const nn = element(nrm, v, 3), l = Math.hypot(...nn) || 1;
    N.set(nn.map(x => x / l), c * 3);
    const uv = element(uvs, v, 2);
    U.set([uv[0], 1 - uv[1]], c * 2);   // MikkTSpace and Blender use V up
  }
  const T = generateTangents(P, N, U);
  const origin = [], tangent = [], seen = new Map(), out = new Uint32Array(n);
  for (let c = 0; c < n; c++) {
    const v = indices[c];
    let x = T[c * 4], y = T[c * 4 + 1], z = T[c * 4 + 2];
    const w = T[c * 4 + 3] < 0 ? -1 : 1;   // flipped V turns the handedness
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    const key = v + ':' + Math.round(x * 64) + ':' + Math.round(y * 64) + ':' + Math.round(z * 64) + ':' + w;
    let at = seen.get(key);
    if (at === undefined) { at = origin.length; seen.set(key, at); origin.push(v); tangent.push(x, y, z, (process.env.TSIGN === '+' ? 1 : -1) * w); }
    out[c] = at;
  }
  const doc = prim.getAttribute('POSITION').listParents().find(p => p.propertyType === 'Root')?.listParents?.()[0];
  const copy = accessor => {
    const size = accessor.getElementSize(), src = accessor.getArray(), dst = new src.constructor(origin.length * size);
    origin.forEach((v, i) => { for (let k = 0; k < size; k++) dst[i * size + k] = src[v * size + k]; });
    return accessor.clone().setArray(dst);
  };
  for (const semantic of prim.listSemantics()) if (semantic !== 'TANGENT') prim.setAttribute(semantic, copy(prim.getAttribute(semantic)));
  for (const target of prim.listTargets()) for (const semantic of target.listSemantics()) target.setAttribute(semantic, copy(target.getAttribute(semantic)));
  // Stored as normalised bytes (KHR_mesh_quantization), as the normals are.
  const t = prim.getAttribute('POSITION').clone().setType('VEC4').setArray(Int8Array.from(tangent, v => Math.round(Math.max(-1, Math.min(1, v)) * 127))).setNormalized(true);
  prim.setAttribute('TANGENT', t);
  prim.setIndices(prim.getIndices().clone().setArray(origin.length > 65535 ? out : new Uint16Array(out)));
  console.log('tangents:', indices.length / 3, 'triangles;', origin.length - new Set(indices).size, 'vertices split at tangent seams');
}
