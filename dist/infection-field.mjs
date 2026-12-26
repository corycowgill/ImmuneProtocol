// The shape of an infection, painted once and worn by every patch of it (infection.mjs): a disc of
// diseased tissue seen from above, its middle at the texture's middle. Four channels:
//   R  how near the middle of a vein is: 1 on it, 0 from VEIN_REACH away. With
//   G  how thick that vein is, 0 to 1 (0 far from any), a shader can draw it at any width, as smooth
//      as an edge can be, with its flanks and its middle treated apart. They taper to nothing.
//   B  when the rot gets there, from 0 in the middle to 1 at the rim: a torn, fingered edge with
//      islands running ahead of it. Less the distance from the middle, it is also the blotches: where
//      tissue holds out, and where it was the first to go.
//   A  the crust: 0 in the middle of each scab, 1 in the cracks between them.
// The veins are grown, not drawn: branches reach for free ground and never meet (space
// colonization, the way the vessels of a leaf form), so there are no closed loops.
const TAU = Math.PI * 2;
// How far to the side a vein is felt, as a part of the disc's radius.
export const VEIN_REACH = .0115;
// How wide one is drawn, from its middle to where it has sunk into the skin, against VEIN_REACH.
export const veinHalf = thick => .09 + .5 * thick;

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// The branches: { x, y, up (the branch it grew from, or -1), thick 0..1 }, in the unit disc.
export function growVeins({ seed = 7, reach = .12, step = .0095, free = .0135, targets = 5200, trunks = 9 } = {}) {
  const random = seeded(seed), x = [], y = [], up = [];
  // Free ground, sparser toward the rim, in cells as wide as a branch can feel for it.
  const wide = Math.ceil(2 / reach), cells = Array.from({ length: wide * wide }, () => []), cell = v => Math.min(wide - 1, Math.max(0, Math.floor((v + 1) / reach)));
  for (let i = 0; i < targets; i++) {
    const a = random() * TAU, r = .06 + .92 * random() ** .62, tx = Math.cos(a) * r, ty = Math.sin(a) * r;
    cells[cell(ty) * wide + cell(tx)].push({ x: tx, y: ty, near: -1, gap: reach * reach, used: false });
  }
  const add = (px, py, parent) => {
    const i = x.length;
    x.push(px); y.push(py); up.push(parent);
    for (let q = Math.max(0, cell(py) - 1); q <= Math.min(wide - 1, cell(py) + 1); q++) for (let p = Math.max(0, cell(px) - 1); p <= Math.min(wide - 1, cell(px) + 1); p++) {
      for (const spot of cells[q * wide + p]) {
        const dx = px - spot.x, dy = py - spot.y, gap = dx * dx + dy * dy;
        if (gap >= spot.gap) continue;
        spot.gap = gap; spot.near = i;
        if (gap < free * free) spot.used = true;
      }
    }
  };
  for (let i = 0; i < trunks; i++) {
    const a = (i + random() * .8) / trunks * TAU, r = .03 + random() * .05;
    add(Math.cos(a) * r, Math.sin(a) * r, -1);
  }
  const pull = new Map();
  for (let round = 0; round < 170; round++) {
    pull.clear();
    for (const spots of cells) for (const spot of spots) {
      if (spot.used || spot.near < 0) continue;
      const i = spot.near, d = Math.sqrt(spot.gap) || 1;
      let sum = pull.get(i);
      if (!sum) pull.set(i, sum = [0, 0]);
      sum[0] += (spot.x - x[i]) / d; sum[1] += (spot.y - y[i]) / d;
    }
    const before = x.length;
    for (const [i, [px, py]] of pull) {
      // Never quite straight: each step strays a little, and leans on in the way it was going.
      const parent = up[i], l = Math.hypot(px, py) || 1;
      let gx = px / l, gy = py / l;
      if (parent >= 0) { gx += (x[i] - x[parent]) / step * .3; gy += (y[i] - y[parent]) / step * .3; }
      const way = Math.atan2(gy, gx) + (random() - .5) * 1.3, nx = x[i] + Math.cos(way) * step, ny = y[i] + Math.sin(way) * step;
      if (nx * nx + ny * ny < .98) add(nx, ny, i);
    }
    if (x.length === before) break;
  }
  // Every branch carries what its own branches carry (Murray's law): thick at the root, hair at the tips.
  const flow = new Float32Array(x.length);
  for (let i = x.length - 1; i >= 0; i--) {
    flow[i] += .55;
    if (up[i] >= 0) flow[up[i]] += flow[i];
  }
  const most = flow.reduce((a, b) => Math.max(a, b), 1);
  return x.map((px, i) => ({ x: px, y: y[i], up: up[i], thick: Math.min(1, (flow[i] / most) ** .4) }));
}

// The picture itself, `size` texels square, as RGBA bytes.
export function paintInfection(size = 1024) {
  const data = new Uint8Array(size * size * 4), scale = size / 2, pad = VEIN_REACH * scale;
  // How deep inside a vein each texel lies: the vein that covers it the most is the one it belongs to.
  const deep = new Float32Array(size * size).fill(-1e9), ridge = new Float32Array(size * size);
  const veins = growVeins();
  for (const vein of veins) {
    if (vein.up < 0) continue;
    const from = veins[vein.up];
    const ax = (from.x + 1) * scale, ay = (from.y + 1) * scale, bx = (vein.x + 1) * scale, by = (vein.y + 1) * scale;
    const dx = bx - ax, dy = by - ay, ll = dx * dx + dy * dy || 1;
    const x1 = Math.max(0, Math.floor(Math.min(ax, bx) - pad)), x2 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + pad));
    const y1 = Math.max(0, Math.floor(Math.min(ay, by) - pad)), y2 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + pad));
    for (let j = y1; j <= y2; j++) for (let i = x1; i <= x2; i++) {
      const px = i + .5 - ax, py = j + .5 - ay, t = Math.max(0, Math.min(1, (px * dx + py * dy) / ll));
      const ox = px - dx * t, oy = py - dy * t, near = 1 - Math.sqrt(ox * ox + oy * oy) / pad;
      const thick = from.thick + (vein.thick - from.thick) * t, inside = -(1 - near) / veinHalf(thick), at = j * size + i;
      if (near <= 0 || inside <= deep[at]) continue;
      deep[at] = inside; ridge[at] = near;
      data[at * 4 + 1] = thick * 255;
    }
  }
  // The slower fields are worked out at a quarter of the texels and stretched.
  const half = size >> 1, slow = new Float32Array(half * half), crust = new Float32Array(half * half);
  const random = seeded(4021), lattice = Float32Array.from({ length: 4096 }, random);
  const hash = (i, j) => lattice[(i & 63) * 64 + (j & 63)];
  const noise = (u, v) => {
    const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
    return a + (b - a) * s + (c - a) * t + (a - b - c + d) * s * t;
  };
  const cells = 36;
  for (let j = 0; j < half; j++) for (let i = 0; i < half; i++) {
    const u = (i + .5) / half * 2 - 1, v = (j + .5) / half * 2 - 1, r = Math.hypot(u, v), at = j * half + i;
    if (r > 1.02) { slow[at] = 1; crust[at] = .5; continue; }
    // Tongues, then teeth, then crumbs.
    const bend = noise(u * 7 + 30, v * 7 + 30) - .5, tongue = noise(u * 4.5 + bend + 2.6, v * 4.5 - bend + 37.8) - .5;
    const tooth = noise(u * 14 + bend * 2 + 3, v * 14 + 40) - .5, crumb = noise(u * 38 + 11, v * 38 + 5) - .5;
    const loose = Math.min(1, .15 + r * 4);
    // (Round its very middle, which is a node or the mouth of an inlet, nothing holds out; and no
    // tongue gets as far as the rim, where it would be cut off.)
    slow[at] = r + (tongue * .42 + tooth * .2 + crumb * .1) * loose - .14 * Math.max(0, 1 - r * 3.6) + Math.max(0, r - .85);
    // The distance to the nearest scab's middle against the next one's: its cracks.
    const cu = u * cells / 2 + bend * 1.6 + crumb * .5, cv = v * cells / 2 + tooth * 1.6 - crumb * .5, ci = Math.floor(cu), cj = Math.floor(cv);
    let one = 9, two = 9;
    for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
      const ox = ci + p + hash(ci + p + 5, cj + q) - cu, oy = cj + q + hash(ci + p, cj + q + 9) - cv, d = ox * ox + oy * oy;
      if (d < one) { two = one; one = d; } else if (d < two) two = d;
    }
    // They are deep in some places and closed in others, or it would be a pavement.
    const open = Math.min(1, Math.max(0, (noise(u * 9 + 50, v * 9 + 12) - .3) * 2.6)), split = 1 - Math.min(1, (Math.sqrt(two) - Math.sqrt(one)) * (2.2 - open));
    crust[at] = .35 + (split - .35) * open;
  }
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const u = Math.min(half - 1.001, Math.max(0, (i + .5) / 2 - .5)), v = Math.min(half - 1.001, Math.max(0, (j + .5) / 2 - .5));
    const a = u | 0, b = v | 0, f = u - a, g = v - b, at = b * half + a, o = (j * size + i) * 4;
    const read = field => (field[at] * (1 - f) + field[at + 1] * f) * (1 - g) + (field[at + half] * (1 - f) + field[at + half + 1] * f) * g;
    data[o] = ridge[j * size + i] * 255;
    data[o + 2] = Math.max(0, Math.min(1, read(slow))) * 255;
    data[o + 3] = read(crust) * 255;
  }
  return data;
}
