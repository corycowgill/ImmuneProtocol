const gap = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Same circular solid footprints used by the simulation and existing boss LOS.
// Deliberately conservative for floating species: decorative visual gaps are not navigable.
// (Called for every sight line, step and shot: plain loops, nothing allocated.)
export function clearSegment(obstacles, from, to, clearance = 0) {
  const fx = from.x, fz = from.z, dx = to.x - fx, dz = to.z - fz, length = dx * dx + dz * dz;
  // A suit standing up on an obstacle (solids.mjs) is in plain view of everything around it.
  const toPerched = (to.feet ?? 0) > .3, fromPerched = (from.feet ?? 0) > .3;
  for (let i = 0; i < obstacles.length; i++) {
    const obstacle = obstacles[i], x = obstacle[0] - fx, z = obstacle[1] - fz, radius = obstacle[2];
    if ((toPerched && (dx - x) * (dx - x) + (dz - z) * (dz - z) < radius * radius) || (fromPerched && x * x + z * z < radius * radius)) continue;
    if (reaches(x, z, dx, dz, length, (radius + clearance) * (radius + clearance))) return false;
  }
  return true;
}
// Whether the segment from the origin to (dx, dz) comes within a circle centred on (x, z).
function reaches(x, z, dx, dz, length, radiusSquared) {
  const t = length ? Math.max(0, Math.min(1, (x * dx + z * dz) / length)) : 0;
  const ox = dx * t - x, oz = dz * t - z;
  return ox * ox + oz * oz < radiusSquared;
}

// The visibility graph over an arena's circles costs up to a third of a second to build and never
// changes in play, so every navigation system over the same circles shares one: a retry, the next
// co-op room and the loading screen's rehearsal all reuse it. Found by the circles themselves, so
// a fixture with its own obstacles gets its own.
const graphs = new Map();
const GRAPH_LIMIT = 48;
function graphFor(circles, bounds, clearance) {
  const key = `${clearance}/${bounds.x}/${bounds.z}/${circles.join()}`;
  let graph = graphs.get(key);
  if (!graph) {
    graph = buildGraph(circles, bounds, clearance);
    if (graphs.size >= GRAPH_LIMIT) graphs.delete(graphs.keys().next().value);
    graphs.set(key, graph);
  }
  return graph;
}

// A reusable visibility graph suits the small, static, circular obstacle sets: a ring of points
// round every circle, joined wherever a walker fits between them. Edges of point i are
// to[k], cost[k] for k from first[i] up to first[i + 1].
function buildGraph(circles, bounds, clearance) {
  const x = [], z = [], count = circles.length / 3;
  const reach = new Float64Array(count);
  for (let i = 0; i < count; i++) reach[i] = (circles[i * 3 + 2] + clearance) ** 2;
  let last = 0;
  const blocked = (ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az, length = dx * dx + dz * dz;
    // Whatever blocked the last pair is the likeliest to block this one.
    if (count && reaches(circles[last * 3] - ax, circles[last * 3 + 1] - az, dx, dz, length, reach[last])) return true;
    for (let i = 0; i < count; i++) {
      if (reaches(circles[i * 3] - ax, circles[i * 3 + 1] - az, dx, dz, length, reach[i])) { last = i; return true; }
    }
    return false;
  };
  for (let i = 0; i < count; i++) for (let corner = 0; corner < 12; corner++) {
    const angle = corner * Math.PI / 6, out = (circles[i * 3 + 2] + clearance + .15) / Math.cos(Math.PI / 12);
    const px = circles[i * 3] + Math.sin(angle) * out, pz = circles[i * 3 + 1] + Math.cos(angle) * out;
    if (insideRim(px, pz, bounds) && !blocked(px, pz, px, pz)) { x.push(px); z.push(pz); }
  }
  const pairs = [];
  const first = new Int32Array(x.length + 1);
  for (let a = 0; a < x.length; a++) for (let b = a + 1; b < x.length; b++) {
    if (blocked(x[a], z[a], x[b], z[b])) continue;
    pairs.push(a, b);
    first[a + 1]++; first[b + 1]++;
  }
  for (let i = 0; i < x.length; i++) first[i + 1] += first[i];
  const to = new Int32Array(pairs.length), cost = new Float64Array(pairs.length), next = first.slice();
  for (let i = 0; i < pairs.length; i += 2) {
    const a = pairs[i], b = pairs[i + 1], length = Math.hypot(x[a] - x[b], z[a] - z[b]);
    to[next[a]] = b; cost[next[a]++] = length;
    to[next[b]] = a; cost[next[b]++] = length;
  }
  const size = x.length;
  return { size, x: Float64Array.from(x), z: Float64Array.from(z), first, to, cost,
    // One search's working state, reused by the next.
    costs: new Float64Array(size), left: new Float64Array(size), parents: new Int32Array(size), closed: new Uint8Array(size) };
}

// The rim pathogens keep to, a metre inside the wall. The hair of tolerance is what lets a point
// that project() has just put on the rim count as inside it: rounding leaves nearly a third of
// them a hair over 1, which used to strand pathogens (and routes to a suit) at the wall.
const RIM = 1 + 1e-9;
function insideRim(x, z, bounds) {
  const u = x / (bounds.x - 1), v = z / (bounds.z - 1);
  return u * u + v * v <= RIM;
}

export class NavigationSystem {
  constructor(obstacles, area, bounds = { x: 55, z: 77 }, clearance = .85) {
    this.obstacles = obstacles;
    this.area = area;
    this.bounds = bounds;
    this.clearance = clearance;
    const circles = new Float64Array(obstacles.length * 3);
    for (let i = 0; i < obstacles.length; i++) circles.set(obstacles[i], i * 3);
    this.graph = graphFor(circles, bounds, clearance);
    this.searches = 0;
    this.failures = 0;
  }
  inside(p) { return insideRim(p.x, p.z, this.bounds); }
  clear(a, b, clearance = this.clearance) { return clearSegment(this.obstacles, a, b, clearance); }
  project(point) {
    const p = { x: point.x, z: point.z };
    const scale = Math.hypot(p.x / (this.bounds.x - 1), p.z / (this.bounds.z - 1));
    if (scale > 1) { p.x /= scale; p.z /= scale; }
    let pushed = null;
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < this.obstacles.length; i++) {
      const obstacle = this.obstacles[i], x = obstacle[0], z = obstacle[1], reach = obstacle[2] + this.clearance + .08;
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) >= reach || Math.abs(dz) >= reach) continue;
      const d = Math.hypot(dx, dz);
      if (d < reach) { p.x = x + (d ? dx / d : 1) * reach; p.z = z + (d ? dz / d : 0) * reach; pushed = obstacle; }
    }
    return pushed && !this.inside(p) ? this.roundTheRim(p, pushed) : p;
  }
  // An obstacle standing against the wall pushed the point out past the rim: come back round the
  // obstacle to the nearest side that is open, so a suit in that corner can still be reached.
  roundTheRim(p, [x, z, radius]) {
    const reach = radius + this.clearance + .08, facing = Math.atan2(p.x - x, p.z - z);
    for (let step = 1; step <= 24; step++) for (const side of [1, -1]) {
      const angle = facing + side * step * Math.PI / 24, spot = { x: x + Math.sin(angle) * reach, z: z + Math.cos(angle) * reach };
      if (this.inside(spot) && this.clear(spot, spot)) return spot;
    }
    return p;
  }
  path(from, destination) {
    this.searches++;
    const start = this.project(from), goal = this.project(destination);
    if (!this.inside(goal) || !this.clear(goal, goal)) { this.failures++; return null; }
    if (this.clear(start, goal)) return [goal];
    const { size, x, z, first, to, cost, costs, left, parents, closed } = this.graph, at = { x: 0, z: 0 };
    parents.fill(-1); closed.fill(0);
    for (let i = 0; i < size; i++) {
      at.x = x[i]; at.z = z[i];
      costs[i] = this.clear(start, at) ? gap(start, at) : Infinity;
      left[i] = gap(at, goal);
    }
    let best = -1;
    // Bounded A*: one expansion per static waypoint at most.
    for (let n = 0; n < size; n++) {
      let next = -1, value = Infinity;
      for (let i = 0; i < size; i++) {
        const score = costs[i] + left[i];
        if (score < value && !closed[i]) { value = score; next = i; }
      }
      if (next < 0) break;
      at.x = x[next]; at.z = z[next];
      if (this.clear(at, goal)) { best = next; break; }
      closed[next] = 1;
      for (let k = first[next]; k < first[next + 1]; k++) {
        const score = costs[next] + cost[k];
        if (score < costs[to[k]]) { costs[to[k]] = score; parents[to[k]] = next; }
      }
    }
    if (best < 0) { this.failures++; return null; }
    const result = [goal];
    for (let i = best; i >= 0; i = parents[i]) result.unshift({ x: x[i], z: z[i] });
    return result;
  }
}
