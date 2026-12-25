// How much larger the arenas are than the layouts were first authored at. Positions in the
// layout tables (tissue nodes, inlets, obstacles, hazard zones) and the scenery that was built
// around them are all multiplied by this, so a level keeps its shape and simply gets bigger.
// The Heart Valve is laid out directly at the full size (heart-chamber.mjs).
export const ARENA_GROWTH = 1.3;
export const grow = value => Math.round(value * ARENA_GROWTH * 100) / 100;
export const growPoint = ([x, z, ...rest]) => [grow(x), grow(z), ...rest];

// The edge of the floor a suit can walk (simulation.mjs ARENA), an ellipse of these half-axes.
export const RIM = Object.freeze({ x: 55, z: 77 });
// A point moved straight out, if it must be, to `gap` metres beyond that edge: where scenery that
// is not solid may stand without a suit ever stepping inside it. The gap is the piece's own
// thickness and a little more.
export function beyondRim(x, z, gap) {
  const u = x / RIM.x, v = z / RIM.z, k = Math.hypot(u, v) || 1, length = Math.hypot(u / RIM.x, v / RIM.z) || 1;
  const nx = u / RIM.x / length, nz = v / RIM.z / length;
  // The edge curves away from its tangent, so what lies this far past the tangent is at least as far past it.
  const short = gap - (x - x / k) * nx - (z - z / k) * nz;
  return short > 0 ? [x + nx * short, z + nz * short] : [x, z];
}
