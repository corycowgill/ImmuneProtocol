// First-person reloads, one choreography per kind of weapon, played over the simulation's
// reload progress (0..1; the reload times themselves are balance and live in weapon-mods.mjs).
// They are built the way modern shooters build them: a fast tilt in, the spent magazine
// dropping away under gravity, a fresh one swung up and slapped home with a kick through the
// whole gun, the action worked with a snap, and a quick, slightly overshooting return to the
// ready pose that lands a little before the reload completes, so the gun feels ready on time.
//
//   rifle     carbine and sniper: drop, fetch, seat, then the charging handle (sniper: the bolt)
//   pistol    drop, slap a magazine into the grip, thumb the slide release
//   shotgun   roll the loading port up, thumb shells in one after another, rack the pump
//   launcher  dip the muzzle, push a rocket into the tube, slap it, shoulder the tube again
//
// reloadPose() returns plain numbers; weapon-view.mjs applies them to the model, the magazine,
// the bolt and the support glove.

const clamp01 = value => value < 0 ? 0 : value > 1 ? 1 : value;
// Normalised time through [from, to].
const span = (t, from, to) => clamp01((t - from) / (to - from));
const outCubic = x => 1 - (1 - x) ** 3;
const inQuad = x => x * x;
const inOutCubic = x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
// Overshoots a little and settles: the snap of a part arriving.
const outBack = (x, s = 2.2) => 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2;
// 0 -> 1 -> 0 over [from, to], fast attack and soft release: a jolt.
const jolt = (t, from, to) => {
  const x = span(t, from, to);
  if (x <= 0 || x >= 1) return 0;
  return x < .2 ? outCubic(x / .2) : (1 - (x - .2) / .8) ** 2;
};
// In over [a, b], held, out over [c, d].
const hold = (t, a, b, c, d, easeIn = outCubic, easeOut = inOutCubic) => easeIn(span(t, a, b)) * (1 - easeOut(span(t, c, d)));

export const RELOAD_STYLES = Object.freeze({ carbine: 'rifle', sniper: 'rifle', pistol: 'pistol', shotgun: 'shotgun', launcher: 'launcher' });

function blank() {
  return {
    // Weapon offset from its ready pose (metres, radians).
    gun: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 },
    // Magazine offset from its seat; `away` hides it while it is off screen between magazines.
    mag: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, away: false, show: false },
    // Where the support glove goes: weights toward the magazine, the pouch below frame, the
    // action, and the loading port; `turn` is extra rotation for the glove. `bolt` is the trigger
    // hand's own: from the grip to a bolt handle.
    hand: { mag: 0, pouch: 0, action: 0, port: 0, bolt: 0, rx: 0, ry: 0, rz: 0 },
    // Bolt, slide, charging handle or pump travel (metres, backward is positive).
    bolt: 0,
  };
}

function rifle(t, pose, sniper) {
  const { gun, mag, hand } = pose;
  // Tilt in (0 - .1), back out with overshoot (.84 - .97).
  const tilt = outCubic(span(t, 0, .1)) * (1 - outBack(span(t, .84, .97), 1.6));
  // The magazine: released and dropping (.08 - .24), gone, then carried up (.36 - .52) and
  // slapped home (.52 - .57).
  const drop = inQuad(span(t, .08, .24));
  const carry = 1 - outCubic(span(t, .36, .52));
  const seat = span(t, .5, .56);
  const away = t > .24 && t < .36;
  const slap = jolt(t, .53, .66);
  const fetched = t >= .36;
  mag.y = fetched ? -.26 * carry - .02 * (1 - seat) : -.42 * drop;
  mag.x = fetched ? -.05 * carry : -.03 * drop;
  mag.z = fetched ? .05 * carry : .02 * drop;
  mag.rx = fetched ? .35 * carry : .25 * drop;
  mag.rz = fetched ? -.4 * carry : -.3 * drop;
  mag.away = away;
  // The glove: to the magazine (.04 - .1), down to the pouch (.2 - .34), back up with the new
  // one (.36 - .52), to the action (.6 - .7), home to the grip (.8 - .92).
  const onMag = hold(t, .04, .1, .15, .23) + hold(t, .34, .4, .56, .65);
  const pouch = hold(t, .18, .28, .34, .4);
  // A bolt is worked by the trigger hand instead: the off hand would have to reach through the scope.
  const work = hold(t, .6, .68, .8, .9), action = sniper ? 0 : work;
  hand.bolt = sniper ? work : 0;
  hand.mag = onMag;
  hand.pouch = pouch;
  hand.action = action;
  hand.rz = .5 * onMag - .3 * pouch;
  hand.rx = -.3 * pouch + .4 * action;
  // The gun rolls toward the off hand and lifts the magwell; the slap kicks it up and right.
  gun.x = -.1 * tilt + .012 * slap;
  gun.y = .07 * tilt + .03 * slap - .015 * drop * (1 - span(t, .24, .3));
  gun.z = .02 * tilt;
  gun.rx = .2 * tilt + .1 * slap;
  gun.ry = .12 * tilt;
  gun.rz = -.5 * tilt + .08 * slap;
  // The action: pulled back (.68 - .72), let fly (.74), the gun jolts as it closes.
  const pull = outCubic(span(t, .67, .72)) * (1 - span(t, .74, .76));
  const close = jolt(t, .74, .84);
  pose.bolt = (sniper ? .075 : .045) * pull;
  gun.rz -= .1 * pull - .06 * close;
  gun.rx += .05 * close;
  gun.x -= .02 * pull;
  if (sniper) gun.ry -= .08 * pull;
}

function pistol(t, pose) {
  const { gun, mag, hand } = pose;
  const tilt = outCubic(span(t, 0, .14)) * (1 - outBack(span(t, .8, .95), 1.8));
  const drop = inQuad(span(t, .1, .28));
  const fetched = t >= .38;
  const carry = 1 - outCubic(span(t, .38, .56));
  const seat = span(t, .54, .6);
  const slap = jolt(t, .56, .72);
  mag.y = fetched ? -.22 * carry - .015 * (1 - seat) : -.34 * drop;
  mag.z = fetched ? .03 * carry : .015 * drop;
  mag.rx = fetched ? -.3 * carry : -.15 * drop;
  mag.away = t > .28 && t < .38;
  hand.pouch = hold(t, .08, .24, .3, .46);
  hand.mag = hold(t, .32, .48, .6, .76);
  hand.rx = -.3 * hand.pouch;
  // The pistol turns its grip out to the off hand, and kicks up as the magazine seats.
  gun.x = -.04 * tilt;
  gun.y = .05 * tilt + .035 * slap;
  gun.z = -.04 * tilt;
  gun.rx = .2 * tilt + .16 * slap;
  gun.ry = .25 * tilt;
  gun.rz = -.4 * tilt;
  // Slide release: it snaps forward from the locked-back position (held open while empty).
  const release = span(t, .68, .72);
  pose.bolt = .03 * (1 - release) * (t < .72 ? 1 : 0);
  const snap = jolt(t, .7, .82);
  gun.rx += .07 * snap;
  gun.y += .012 * snap;
}

function shotgun(t, pose) {
  const { gun, mag, hand } = pose;
  // Rolled over to the off side with the loading port up.
  const roll = outCubic(span(t, 0, .1)) * (1 - outBack(span(t, .74, .86), 1.7));
  gun.x = -.09 * roll;
  gun.y = .05 * roll;
  gun.z = -.05 * roll;
  gun.rx = .1 * roll;
  gun.ry = .15 * roll;
  gun.rz = -.75 * roll;
  // Four shells, each fetched from below and thumbed into the port with a push of the gun.
  const shells = 4, from = .1, to = .7, each = (to - from) / shells;
  let push = 0, fetch = 0, load = 0;
  if (t >= from && t < to) {
    const k = (t - from) / each, i = Math.floor(k), x = k - i;
    fetch = hold(x, 0, .3, .55, .75);
    load = outCubic(span(x, .45, .7)) * (1 - span(x, .8, 1));
    push = jolt(x, .55, .95);
    mag.show = x > .1 && x < .75;
  }
  // The shell rises from the pouch to the port, then disappears into it.
  mag.y = -.22 * (1 - outCubic(span(fetch, 0, 1))) + .02 * load;
  mag.x = -.03 * (1 - fetch);
  mag.z = -.02 * load;
  mag.rx = .5 * (1 - fetch);
  mag.away = !mag.show && t > from && t < to;
  hand.mag = Math.max(fetch, load);
  // Between shells the glove dips toward the pouch; it eases out of that rhythm after the last.
  hand.pouch = t > from && t < to ? (1 - fetch) * (1 - load) * .8 * outCubic(span(t, from, from + .05)) * (1 - inOutCubic(span(t, to - .07, to))) : 0;
  hand.port = load;
  hand.rz = .4 * load;
  gun.y -= .012 * push;
  gun.rz += .05 * push;
  // Rack: the pump slides back and slams forward, the gun bucking with it.
  const back = outCubic(span(t, .76, .81));
  const forward = outBack(span(t, .82, .875), 2.5);
  pose.bolt = .09 * back * (1 - forward);
  const slam = jolt(t, .82, .94);
  hand.action = hold(t, .72, .77, .88, .95);
  gun.z += .02 * pose.bolt / .09;
  gun.rx += .06 * slam;
  gun.y += .02 * slam;
}

function launcher(t, pose) {
  const { gun, mag, hand } = pose;
  const dip = inOutCubic(span(t, 0, .16)) * (1 - outBack(span(t, .74, .9), 1.4));
  // The tube swings its muzzle across toward the off hand, so the open front end is in view.
  gun.x = -.14 * dip;
  gun.y = .02 * dip;
  gun.z = .16 * dip;
  gun.rx = -.12 * dip;
  gun.ry = .62 * dip;
  gun.rz = -.15 * dip;
  // The rocket comes up from below, lines up with the tube, and is pushed home.
  const rise = outCubic(span(t, .2, .42));
  const insert = outCubic(span(t, .44, .6));
  const shove = jolt(t, .58, .72);
  mag.show = t >= .2;
  mag.away = t < .2;
  mag.y = -.34 * (1 - rise);
  mag.x = -.08 * (1 - rise);
  mag.z = -.24 * (1 - insert);
  mag.rx = .7 * (1 - rise);
  hand.pouch = hold(t, .08, .18, .2, .26);
  hand.mag = hold(t, .2, .26, .62, .7);
  hand.rx = -.3 * hand.pouch;
  gun.z += .03 * shove;
  gun.rx += .08 * shove;
  // A slap on the tube to lock it, then it is shouldered again.
  const lock = jolt(t, .66, .76);
  gun.y += .015 * lock;
}

const BUILDERS = { rifle, pistol, shotgun, launcher };

// Between shots the shotgun's pump and the sniper's bolt are worked by hand, `t` seconds after the
// shot: open just as the spent case leaves (CASES' delay in shot-fx.mjs), and shut well before the
// next shot is ready. The gun tips and jolts with it.
export function cyclePose(weapon, t, out) {
  out.bolt = out.hand = out.rx = out.rz = out.y = 0;
  if (weapon === 'shotgun') {
    out.bolt = .09 * outCubic(span(t, .12, .24)) * (1 - outCubic(span(t, .29, .39)));
    const shut = jolt(t, .37, .56);
    out.rx = .3 * out.bolt + .035 * shut;
    out.y = .008 * shut;
  } else if (weapon === 'sniper') {
    out.hand = hold(t, .06, .2, .52, .7);
    out.bolt = .075 * outCubic(span(t, .22, .34)) * (1 - outCubic(span(t, .4, .5)));
    const shut = jolt(t, .48, .66);
    out.rz = -.09 * out.hand + .03 * shut;
    out.rx = .3 * out.bolt + .02 * shut;
  }
  return out;
}

// The reload pose for a weapon at progress `t` (0..1).
export function reloadPose(weapon, t) {
  const pose = blank();
  if (!(t > 0 && t < 1)) return pose;
  const style = RELOAD_STYLES[weapon] ?? 'rifle';
  BUILDERS[style](t, pose, weapon === 'sniper');
  return pose;
}

// Scales every offset in a pose (used to blend a reload in and out when it starts or is cut off).
export function scalePose(pose, weight) {
  for (const group of [pose.gun, pose.mag, pose.hand]) {
    for (const key of Object.keys(group)) if (typeof group[key] === 'number') group[key] *= weight;
  }
  pose.bolt *= weight;
  return pose;
}
