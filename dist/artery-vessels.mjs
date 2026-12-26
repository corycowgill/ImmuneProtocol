// The great vessels slung across the artery chamber, shared by the renderer (arena-scene.mjs
// builds their tubes) and the simulation (the parts that come down to the floor are solid).
// Pure data and maths: no three.js, so the co-op server can use it.
import { ARENA_GROWTH } from './arena-scale.mjs';

// Control points in the vessel group's own space, and each vessel's radius there. None has a cut end
// in sight: each rises out of the floor, the wall or a larger vessel, and runs on until it is lost in
// the wall, the roof (about y 17 to 21 here), another vessel or the lips of the great mouth. And none runs
// through the blood that pours over the chamber (ARTERY_STREAM): they pass over it, under it or stop short of it.
export const ARTERY_VESSELS = Object.freeze([
  { points: [[-21.9, -2.4, 27.4], [-21, 1, 25], [-19, 7, 19], [-16.5, 11, 12], [-10, 16.4, 6], [-1, 17.4, 2], [12, 15.4, -2], [20, 10.6, -10], [25.5, 8.6, -14], [30, 8.2, -17]], radius: .86, sunk: 5.4 },
  { points: [[-19, 6.8, 19], [-15, 7.7, 11], [-10, 9.4, 7], [-6.4, 12.8, 5], [-4.6, 17, 3.4]], radius: .46 },
  { points: [[-15.3, 12.2, 10.4], [-18.4, 10.6, 2], [-20, 8.3, -5], [-16, 5.4, -16], [-13.5, 4.3, -22.2]], radius: .47 },
  { points: [[19.2, -3.4, 19.4], [19, -.7, 17], [19, 3, 12], [18, 5.5, 6], [13, 8.4, .7], [4.6, 10.2, -4.4], [1.2, 12.4, -7.6], [-.6, 16.2, -8.8], [-1.1, 23.8, -8.5]], radius: 1.05, sunk: 2.2 },
  { points: [[19, 2.4, 12], [17, 3.8, 8], [13, 5.5, 7], [10, 5.9, 5.5], [8.4, 7.4, 2.2], [7.4, 9.8, -2.1]], radius: .39 },
  { points: [[18, 5.6, 5.5], [16.5, 6.7, -.5], [16.5, 7.7, -5], [15, 7.8, -11], [13, 7.2, -15.4], [15, 6.4, -18.6]], radius: .44 },
  { points: [[-17, -2.4, -24.6], [-16, 0, -24], [-13, 5, -22], [-11, 8, -20.6], [-6, 13, -23], [0, 15.2, -26], [6.6, 13, -28.4], [12, 9.8, -27.6], [16, 8.2, -25.6], [20.5, 6.8, -27.5], [25.5, 6.4, -31]], radius: .64, sunk: 6.9 },
  { points: [[-13, 5, -22], [-11.6, 3.4, -23.4], [-11.6, 2.5, -26.6], [-10.2, 3.4, -30.6], [-8.6, 5.6, -33.6], [-7.1, 7.6, -37.2]], radius: .4 },
  { points: [[12.3, -2.6, -29.6], [13, 1.5, -28], [15, 3.9, -25], [15, 6.2, -19], [19, 10, -13], [22.1, 9.7, -11.7]], radius: .58 },
  { points: [[11.7, -2.4, -30.2], [12, 1.3, -29], [11, 2.7, -27], [10, 3.4, -25], [8, 4.8, -24], [7.4, 8, -25.6], [8.6, 12, -28.4]], radius: .29 },
  { points: [[-10.6, -2.4, 29.6], [-11, 2.2, 28], [-13, 6, 25], [-13, 9.1, 20], [-8, 13, 17], [2, 15, 18], [6.6, 17.2, 19.6], [10, 21.5, 21]], radius: .57, sunk: 2.5 },
  { points: [[19, -2.6, 23.4], [18, 1, 23], [14.6, 3.5, 24.2], [11, 3.9, 24.6], [8, 5.6, 25.6], [6, 7.8, 28], [3, 9.4, 32], [1.2, 9.6, 37], [.6, 9.4, 44]], radius: .48, sunk: 4.8 },
].map(vessel => Object.freeze({ ...vessel, points: Object.freeze(vessel.points.map(point => Object.freeze(point))) })));
// Each tube narrows to this fraction of its radius at its far end.
const VESSEL_TIP = .37;
// One that comes up out of the floor spreads at its foot, over this many of the group's own units,
// and one that goes into the wall or the roof spreads to meet it: `sunk` is how much of its far end
// lies beyond that surface.
const FOOT_FLARE = .4, FOOT_REACH = 3.4, MOUTH_FLARE = 1.7, MOUTH_REACH = 1.3;
// A vessel's radius at a fraction of the way along it, given its length.
export function vesselRadius({ points, radius, sunk }, along, length) {
  const foot = points[0][1] < 0 ? 1 + FOOT_FLARE * Math.exp(-((along * length / FOOT_REACH) ** 2)) : 1;
  const mouth = sunk ? 1 + MOUTH_FLARE * Math.exp(Math.min(.5, (sunk - (1 - along) * length) / MOUTH_REACH)) : 1;
  return radius * (1 - Math.pow(along, 1.6) * (1 - VESSEL_TIP)) * foot * mouth;
}

// The great mouth at the head of the chamber, where the heart's blood comes in (artery-mouth.mjs draws
// it): the aortic valve seen from the vessel's side. Its centre in the arena, how far it leans over the
// floor, half its width and height, the posts the three leaflets hang between (angles from the right,
// counted upwards), and how far the closed leaflets reach in. All of it stands beyond the edge of the
// floor a suit can walk, by more than its lips are thick, so nothing here has to stop one.
export const ARTERY_MOUTH = Object.freeze({
  x: .6, y: 9.9, z: -80.5, tilt: .6, width: 15.4, height: 8.9, posts: Object.freeze([.42, 2.45, 4.5]), reach: Object.freeze([.64, .58, .66]),
});
// How far the opening's edge is from its centre at an angle, in metres. It bulges behind each leaflet
// and draws in at the posts; no two of its three bays are alike.
export function mouthRadius(angle) {
  const { width, height, posts } = ARTERY_MOUTH;
  let shape = 1 + .035 * Math.sin(2 * angle + 1) + .022 * Math.sin(5 * angle + .6);
  for (const post of posts) shape -= .16 * Math.exp(-((Math.atan2(Math.sin(angle - post), Math.cos(angle - post)) / .3) ** 2));
  return shape / Math.hypot(Math.cos(angle) / width, Math.sin(angle) / height);
}
// The course of the blood that pours out of it, from inside the mouth up over the chamber and the place
// the suit starts at, and into the wall behind it. The great vessels keep clear of it by its radius.
export const ARTERY_STREAM = Object.freeze({
  radius: 3.4,
  points: Object.freeze([[.6, 8.6, -85], [.2, 10.4, -73], [-3, 12.6, -56], [-12, 13.4, -31], [-11, 13.8, 2], [2, 13.4, 30], [26, 11, 58], [46.8, 8, 85.8]]),
});
// A point of the arena in the mouth's own frame: { angle, out (metres outside the opening's edge,
// negative within it), front (metres in front of the plane it lies in) }.
export function mouthPlace(x, y, z, place = {}) {
  const across = x - ARTERY_MOUTH.x, up = y - ARTERY_MOUTH.y, ahead = z - ARTERY_MOUTH.z, c = Math.cos(ARTERY_MOUTH.tilt), s = Math.sin(ARTERY_MOUTH.tilt);
  const rise = up * c + ahead * s;
  place.angle = Math.atan2(rise, across);
  place.out = Math.hypot(across, rise) - mouthRadius(place.angle);
  place.front = ahead * c - up * s;
  return place;
}

// The vein that comes down to the floor beside each of the junction's two tunnels (arena-scene.mjs
// makeJunction): the right-hand one, in the arena; the other is its mirror image. It rises out of the
// floor, leans over the outside of the tunnel and thins out as it goes. A suit is stopped by its foot
// (solids.mjs).
export const JUNCTION_VEIN = Object.freeze({
  radius: .75, tip: .02,
  points: Object.freeze([[48.7, -1.4, -14.3], [48.4, 0, -16.3], [47.4, 4.3, -21.3], [45.4, 6.2, -26.3], [42.4, 6.9, -33.3],
    [39, 6.5, -39.3], [37.9, 6.05, -43.3], [38.7, 5.55, -46.5], [40.3, 4.95, -48.7], [41.5, 4.2, -49.8]]),
});
// The lungs' two main bronchi (the right-hand one; the other is its mirror image), in the anatomy's own
// units (organ-world.mjs draws them): out of the wall, together over the middle of the chamber and up
// through the roof as one. Nothing that comes through the roof may come down behind them.
export const LUNG_BRONCHUS = Object.freeze({
  radius: 1.05, widens: .35,
  points: Object.freeze([[21.5, 7.6, -42], [16, 9, -32], [11, 11.5, -25], [5, 10.5, -12], [.8, 11.2, 1], [.5, 14, 9], [.3, 19, 13]]),
});
export function lungBronchusFootprints() {
  const scale = 1.45 * ARENA_GROWTH, { points, radius, widens } = LUNG_BRONCHUS;
  return [-1, 1].flatMap(side => Array.from({ length: 61 }, (_, i) => {
    const [x, , z] = curvePoint(points, i / 60);
    return [side * x * scale, z * scale, (radius + widens * i / 60) * scale];
  }));
}
// The vessel group's scale in the arena (arena-scene.mjs LAYOUT_SCALE, then x, y, z).
const LAYOUT_SCALE = 1.45 * ARENA_GROWTH;
export const ARTERY_VESSEL_SCALE = Object.freeze([1.25 * LAYOUT_SCALE, 1.18, 1.22 * LAYOUT_SCALE]);

// A point on the centripetal Catmull-Rom curve through `points` (as three.js CatmullRomCurve3
// draws it), at parameter t in 0..1.
export function curvePoint(points, t) {
  const l = points.length;
  const p = (l - 1) * t;
  let index = Math.floor(p);
  let weight = p - index;
  if (index >= l - 1) { index = l - 2; weight = 1; }
  const p1 = points[index], p2 = points[index + 1];
  const p0 = index > 0 ? points[index - 1] : p1.map((v, k) => 2 * v - p2[k]);
  const p3 = index + 2 < l ? points[index + 2] : p2.map((v, k) => 2 * v - p1[k]);
  const span = (a, b) => Math.pow((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2, .25);
  let dt0 = span(p0, p1), dt1 = span(p1, p2), dt2 = span(p2, p3);
  if (dt1 < 1e-4) dt1 = 1;
  if (dt0 < 1e-4) dt0 = dt1;
  if (dt2 < 1e-4) dt2 = dt1;
  return [0, 1, 2].map(k => {
    const x0 = p0[k], x1 = p1[k], x2 = p2[k], x3 = p3[k];
    const t1 = ((x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1) * dt1;
    const t2 = ((x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2) * dt1;
    const w = weight;
    return x1 + t1 * w + (-3 * x1 + 3 * x2 - 2 * t1 - t2) * w * w + (2 * x1 - 2 * x2 + t1 + t2) * w * w * w;
  });
}

// How tall a suit stands, and how low a tube may pass over the floor before it blocks one.
const SUIT_HEIGHT = 2;
const STEP_OVER = .4;
// The suit's own radius, so it stops at the vessel's skin rather than its centre line.
const SUIT_RADIUS = .45;

// Circles [x, z, radius] in arena space covering every stretch of vessel that comes down
// between the floor and a suit's head: a suit cannot walk through those. (With another `head` and
// `margin`, the ground under every stretch that low, for what must not grow up through one.)
export function arteryVesselFootprints(head = SUIT_HEIGHT, margin = SUIT_RADIUS) {
  const [sx, sy, sz] = ARTERY_VESSEL_SCALE;
  const across = Math.max(sx, sz);
  const circles = [];
  for (const vessel of ARTERY_VESSELS) {
    // Sample finely and measure the length along the curve, as the tube's taper does.
    const samples = Array.from({ length: 241 }, (_, i) => curvePoint(vessel.points, i / 240));
    const lengths = [0];
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1], samples[i]];
      lengths.push(lengths[i - 1] + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    const total = lengths[lengths.length - 1];
    let last = null;
    samples.forEach((point, i) => {
      const along = lengths[i] / total;
      const r = vesselRadius(vessel, along, total) * 1.045;
      // The tube's width at the height in the suit's band (floor to head) nearest its centre:
      // full width where the centre line passes through the band, narrower where only its
      // upper or lower edge dips into it, nothing where it clears the band.
      const centre = point[1] * sy, half = r * sy;
      const nearest = Math.min(head, Math.max(STEP_OVER, centre));
      const offset = (nearest - centre) / half;
      if (Math.abs(offset) >= 1) return;
      const x = point[0] * sx, z = point[2] * sz;
      const footprint = r * across * Math.sqrt(1 - offset * offset) + margin;
      // Keep the chain light: a new circle once the last one is well behind.
      if (last && Math.hypot(last[0] - x, last[1] - z) < footprint * .35 && Math.abs(last[2] - footprint) < .2) return;
      last = [x, z, footprint];
      circles.push([Math.round(x * 100) / 100, Math.round(z * 100) / 100, Math.round(footprint * 100) / 100]);
    });
  }
  return circles;
}

// Where each rooted vessel comes up through the floor, and how wide it is there: [x, z, radius].
export function arteryVesselFeet() {
  const [sx, sy, sz] = ARTERY_VESSEL_SCALE, feet = [];
  for (const vessel of ARTERY_VESSELS) {
    if (vessel.points[0][1] >= 0) continue;
    for (let i = 0; i <= 240; i++) {
      const [x, y, z] = curvePoint(vessel.points, i / 240);
      if (y * sy < 0) continue;
      feet.push([x * sx, z * sz, vesselRadius(vessel, 0, 1e3) * Math.max(sx, sz)]);
      break;
    }
  }
  return feet;
}
