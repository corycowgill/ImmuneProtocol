// How an arena's floor is composed: the paths between the way in and the tissue nodes, which stay
// clear, and the sites beside them where the larger low forms grow. The painted ground
// (ground-fx.mjs) wears the paths into the tissue and shades the foot of every site; the dressing
// (level-details.mjs) grows the forms and scatters the small things round them. Both read the same
// layout, so it is worked out from the arena alone.
import { ARENA_GROWTH, grow } from './arena-scale.mjs';
import { HEART_ENTRY } from './heart-chamber.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';

const TAU = Math.PI * 2;
const FLOOR = [42 * ARENA_GROWTH, 59 * ARENA_GROWTH];
// Metres a site's edge keeps from a node's centre (its health ring is 3 m out) and from the middle
// of a path. Nothing stands higher than FORM_HEIGHT: well under a step, so nothing here can be
// taken for something that stops a suit.
export const NODE_CLEAR = 4.6, PATH_CLEAR = 1.5, FORM_HEIGHT = .3;

const OPENING = [[5.2, 3.1, 1.35], [3.4, 1.9, .55], [8.2, 4.6, 1.6], [7, 1.9, .7], [10.5, 2.2, 1.2], [12.5, 6.4, 1.8], [15, 3.4, 1.5]];

const cache = new Map();

export function floorLayout(area, { nodes = [], obstacles = [], keepOff = [] } = {}) {
  const key = area + JSON.stringify([nodes.map(({ x, z }) => [x, z]), obstacles, keepOff]);
  let layout = cache.get(key);
  if (!layout) cache.set(key, layout = compose(area, nodes, obstacles, keepOff));
  return layout;
}

function compose(area, nodes, obstacles, keepOff) {
  let seed = [...area].reduce((sum, char) => sum * 37 + char.charCodeAt(0), 7) >>> 0;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const entry = area === 'heart' ? [HEART_ENTRY.x, HEART_ENTRY.z] : ORGAN_MISSIONS[area]?.entry ?? [0, grow(area === 'junction' ? 20 : 26)];

  // Each path bows a little to one side and swings round whatever stands in its way.
  const paths = [];
  const lay = ([x1, z1], [x2, z2]) => {
    const length = Math.hypot(x2 - x1, z2 - z1), bow = (random() < .5 ? -1 : 1) * length * (.04 + random() * .08);
    const nx = -(z2 - z1) / length, nz = (x2 - x1) / length, count = Math.max(4, Math.round(length / 3));
    paths.push(Array.from({ length: count + 1 }, (_, i) => {
      const t = i / count, off = Math.sin(t * Math.PI) * bow;
      let x = x1 + (x2 - x1) * t + nx * off, z = z1 + (z2 - z1) * t + nz * off;
      for (const [ox, oz, radius] of [...obstacles, ...keepOff]) {
        const away = Math.hypot(x - ox, z - oz), reach = radius + 1.8;
        if (away >= reach) continue;
        // Out along the path's own side, so neighbouring points are pushed the same way.
        const side = Math.sign((x - ox) * nx + (z - oz) * nz) || 1;
        x += nx * side * (reach - away); z += nz * side * (reach - away);
      }
      return [x, z];
    }));
  };
  nodes.forEach(node => lay(entry, [node.x, node.z]));
  nodes.forEach((node, i) => { if (i) lay([nodes[i - 1].x, nodes[i - 1].z], [node.x, node.z]); });

  // Metres from a point to the middle of the nearest path.
  const pathDistance = (x, z) => {
    let nearest = Infinity;
    for (const points of paths) {
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], [bx, bz] = points[i], dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const ex = ax + dx * t - x, ez = az + dz * t - z;
        nearest = Math.min(nearest, ex * ex + ez * ez);
      }
    }
    return Math.sqrt(nearest);
  };

  const sites = [];
  const add = (x, z, r, big, gap) => {
    if ((x / FLOOR[0]) ** 2 + (z / FLOOR[1]) ** 2 > .9) return null;
    if (nodes.some(node => Math.hypot(node.x - x, node.z - z) < NODE_CLEAR + r)) return null;
    if ([...obstacles, ...keepOff].some(([ox, oz, radius]) => Math.hypot(ox - x, oz - z) < radius + .5 + r)) return null;
    if (Math.hypot(entry[0] - x, entry[1] - z) < 2.2 + r) return null;
    if (sites.some(site => Math.hypot(site.x - x, site.z - z) < site.r + r + (big && site.big ? gap : .15))) return null;
    if (pathDistance(x, z) < PATH_CLEAR + r * .9) return null;
    const site = { x, z, r, big, turn: random() * TAU, height: Math.min(FORM_HEIGHT, r * (big ? .15 + random() * .05 : .2 + random() * .08)) };
    sites.push(site);
    return site;
  };
  // Smaller forms bud off a large one, mostly on its far side from the path.
  const bud = site => {
    if (!site) return;
    const first = random() * TAU;
    for (let i = 0, n = 1 + Math.floor(random() * 3); i < n; i++) {
      const r = .5 + random() * .35, a = first + i * (1.1 + random() * .5), reach = site.r + r + .2 + random() * .35;
      add(site.x + Math.cos(a) * reach, site.z + Math.sin(a) * reach, r, false);
    }
  };
  // The first thing a player sees is the ground ahead of the start: large and medium forms frame it on
  // both sides, near to far, in the gaps between the paths. [metres ahead, metres aside, radius]
  const far = Math.hypot(...entry) || 1, ahead = [-entry[0] / far, -entry[1] / far];
  for (const [forward, aside, r] of OPENING) {
    for (const mirror of [-1, 1]) {
      // Where a path has the place, look on either side of it.
      for (let i = 0; i < 40; i++) {
        const f = forward + (random() - .4) * i * .12, size = r * (1 - i * .009);
        const a = mirror * Math.max(.7, aside + (i % 2 ? .16 : -.1) * i * random());
        const site = add(entry[0] + ahead[0] * f - ahead[1] * a, entry[1] + ahead[1] * f + ahead[0] * a, size, r > 1, .5);
        if (!site) continue;
        if (site.big) bud(site);
        break;
      }
    }
  }
  // Along the paths, a large one to the left, the next to the right: they frame the way.
  for (const points of paths) {
    let side = random() < .5 ? -1 : 1, walked = 0, next = 3.5;
    for (let i = 1; i < points.length; i++) {
      const [ax, az] = points[i - 1], [bx, bz] = points[i], step = Math.hypot(bx - ax, bz - az) || 1;
      walked += step;
      if (walked < next) continue;
      const r = 1.2 + random() * .7, off = side * (PATH_CLEAR + r + random() * .9);
      const site = add(bx - (bz - az) / step * off, bz + (bx - ax) / step * off, r, true, 1.5);
      if (site) { bud(site); next = walked + 5 + random() * 4; side = -side; }
    }
  }
  // The open ground between: large ones well apart, then a scatter of the smaller.
  const anywhere = () => {
    const angle = random() * TAU, reach = Math.sqrt(random()) * .95;
    return [Math.cos(angle) * FLOOR[0] * reach, Math.sin(angle) * FLOOR[1] * reach];
  };
  for (let i = 0; i < 700; i++) bud(add(...anywhere(), 1.1 + random() * .8, true, 3.6));
  for (let i = 0; i < 420; i++) add(...anywhere(), .45 + random() * .45, false);
  return { entry, paths, sites, pathDistance };
}
