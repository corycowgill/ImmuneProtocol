// How the mission bosses move. Each boss is one morph-animated scan (its Idle clip breathes and
// sways; the Clench target coils it for an attack), so the body language is layered on top here,
// procedurally, from what the simulation already says about it:
//   - travel: it leans into where it is going and its bulk bobs with a heavy gait (floaters hover);
//   - anticipation: through an attack's warning it rears back, coils and shudders harder and its
//     glow throbs faster as the strike nears (the telegraph's own countdown);
//   - the strike: when a warning runs out the body slams forward and squashes on a spring;
//   - states: a charge stretches it low and forward, a stun droops it and sets it wobbling, a
//     pull swells it as it inhales, a volley pumps it with each shot, an eruption throws it up out
//     of the floor;
//   - events: arrival rises it out of nothing, a new phase or enrage makes it rear up and roar
//     with a red flare, a stunning impact recoils it, being knocked loose rocks it;
//   - hits: every hit flashes its membrane and tips it away from the shot.
// The Mega Nano Bot is a machine with its own rig (nanobot-view.mjs) and does not use this.
import * as THREE from './vendor/three.module.js';
import { floorHeight } from './arena-scene.mjs';
import { BOSS_FLOATS } from './level-bosses.mjs';

const HIT_FLASH = new THREE.Color(0xfff0e0);
const ROAR = new THREE.Color(0xff3a1c), WINDUP = new THREE.Color(0xff9a48);
// The heat at a boss's core, seen through its clefts (enemy-models.mjs coreHeat): barely there while
// it is sealed, stoked through a wind-up, and pouring out of every split while it is open to fire.
const CORE = new THREE.Color(0xff7a22), OPEN = new THREE.Color(0xffc04a);
// Gold is lost on the Colossus, which is that colour already: it opens red-hot.
const OPEN_ON = Object.freeze({ colossus: new THREE.Color(0xff3a1a) });
const EMBER = Object.freeze({ thrombus: .55 });
const { clamp, damp } = THREE.MathUtils;

// The warnings whose end is a blow landing on the floor in front of (or under) the boss.
export const SMASHES = new Set(['crush', 'slam', 'eruption', 'bite', 'latch', 'swipe']);

// How far each scan's coil (its Clench target) may be driven. The target draws every limb into the
// body, and the White Cell's long pseudopods turn inside out on the way there: dark hoops open round
// each of them past a third, and round the Colossus's folds of slime. The Titan's fibrin and horns
// swell into its hull past the same point. The rest of their wind-up is carried by stance and glow.
export const CLENCH_LIMIT = Object.freeze({ macrophage: .3, thrombus: .3, colossus: .3 });

// The Tapeworm crawls: half the height of its scan (at unit scale), less what beds into the floor.
// Its segments shrink toward the tail, and at one height the last of them hung half a metre up.
const WORM = .47;

// What a boss event does to the body, and for how long (seconds).
const ACTS = {
  arrive: 1.6, phase: 1.5, enrage: 1.5, stunned: 1, knocked: .8, broken: .8, devour: .7, pulse: .9,
  'pulse-warning': 1.2, split: .8, smash: .6, volley: .35, seed: .6, latch: .5,
};

// The simulation points a boss where it is going, or at what it is about to strike, from one step to
// the next. What is drawn swings its weight round to that: it gathers speed and settles, briskly
// enough (half a turn in about .7 s) to be on its mark well before any wind-up runs out.
const TURN = Object.freeze({ spring: 10, limit: 7 });
const FULL_TURN = Math.PI * 2;
// A blow throws the body from reared back to flung forward: hard, but over two or three frames that
// show it on the way (radians, and lengths of its own size, a second), not between one and the next.
const SNAP = Object.freeze({ tilt: 12, size: 7 });
const toward = (from, to, most) => from + clamp(to - from, -most, most);
function turnToward(motion, heading, dt) {
  motion.yaw ??= heading;
  const off = heading - motion.yaw, turn = off - FULL_TURN * Math.round(off / FULL_TURN), { spring, limit } = TURN;
  motion.turning = clamp((motion.turning + spring * spring * turn * dt) / (1 + 2 * spring * dt + spring * spring * dt * dt), -limit, limit);
  return motion.yaw += motion.turning * dt;
}

function motionOf(view) {
  return view.bossMotion ??= {
    lean: 0, roll: 0, speed: 0, gait: 0, last: null, act: null, actTime: 0, tell: null, emerge: 0,
    hidden: false, yaw: null, turning: 0, shudder: new THREE.Vector3(), tip: new THREE.Vector2(), state: null, pump: 0,
    tilt: new THREE.Vector2(), size: new THREE.Vector3(1, 1, 1), rise: 0, breath: 0, beat: 0,
  };
}

// A boss event reaches its view (world.mjs processEvents).
export function noteBossEvent(view, event) {
  if (!view || event.type !== 'levelBoss' || event.boss === 'nanobot') return;
  const motion = motionOf(view);
  const kind = event.stage === 'ability' ? event.ability : event.stage;
  if (kind in ACTS) start(motion, kind);
  // It rises out of nothing: not from the size its view was made at, nor drawn at that for the frame
  // that brought the news.
  if (kind === 'arrive') { motion.size.setScalar(0); view.model.scale.setScalar(.001); }
}

function start(motion, kind) {
  motion.act = kind;
  motion.actTime = 0;
}

// A spring that kicks to 1 and rings down: the body's response to a blow.
const ring = (t, rate = 7, frequency = 20) => Math.exp(-t * rate) * Math.cos(t * frequency);
// Rises over `attack` seconds, holds, and falls away over the last `release` of `length`.
const envelope = (t, attack, length, release) =>
  clamp(t / attack, 0, 1) * clamp((length - t) / release, 0, 1);
const ease = t => t * t * (3 - 2 * t);

// Poses one boss (or a Tapeworm segment) for this frame.
export function poseBoss(world, enemy, view, dt, reduceMotion) {
  const motion = motionOf(view);
  const scale = enemy.scale ?? 1;
  const floats = BOSS_FLOATS.includes(enemy.boss);
  const head = !enemy.segmentOf;
  view.model.visible = view.shadow.visible = !enemy.hidden;
  view.model.rotation.order = 'YXZ';
  view.hit = Math.max(0, view.hit - dt * 7);

  // Travel: speed along and across its heading, from how far it moved this frame.
  let forward = 0, side = 0;
  // Out of sight in its burrow it can turn as it likes.
  if (enemy.hidden) motion.yaw = null, motion.turning = 0;
  const heading = turnToward(motion, enemy.heading || 0, dt);
  if (motion.last && dt > 0) {
    const dx = enemy.x - motion.last.x, dz = enemy.z - motion.last.z;
    // A jump of several metres is a teleport (a burrow and resurface), not travel.
    if (Math.hypot(dx, dz) < 3) {
      forward = (dx * Math.sin(heading) + dz * Math.cos(heading)) / dt;
      side = (dx * Math.cos(heading) - dz * Math.sin(heading)) / dt;
    }
  }
  motion.last = { x: enemy.x, z: enemy.z };
  motion.speed = damp(motion.speed, Math.hypot(forward, side), 5, dt);
  motion.lean = damp(motion.lean, clamp(forward / 40, -.08, .16), 4, dt);
  motion.roll = damp(motion.roll, clamp(-side / 50, -.1, .1), 4, dt);
  motion.gait += dt * (1.1 + motion.speed * .45);

  // Out of the floor: going from burrowed to seen throws it up out of the ground.
  if (motion.hidden && !enemy.hidden) start(motion, 'erupt'), motion.emerge = 1;
  motion.hidden = !!enemy.hidden;
  motion.emerge = Math.max(0, motion.emerge - dt / .55);

  // A warning that runs its course ends in the blow it warned of.
  const tell = enemy.telegraph?.remaining > 0 ? enemy.telegraph : null;
  if (motion.tell && motion.tell !== tell && motion.tellLeft < .12) {
    if (SMASHES.has(motion.tell.kind) && motion.act !== 'erupt') start(motion, 'smash');
  }
  motion.tell = tell;
  motion.tellLeft = tell ? tell.remaining : 0;
  const windup = tell ? clamp(1 - tell.remaining / (tell.duration || 1), 0, 1) : enemy.warning ? .5 : 0;
  const limit = CLENCH_LIMIT[enemy.boss] ?? 1, held = 1 - limit;
  view.clench = damp(view.clench, enemy.warning ? limit : 0, 6, dt);

  // States.
  if (enemy.state !== motion.state) {
    if (enemy.state === 'volley') motion.pump = 1;
    motion.state = enemy.state;
  }
  const charging = enemy.state === 'charge' ? 1 : 0;
  const stunned = enemy.state === 'stunned' ? 1 : 0;
  const pulling = enemy.state === 'pull' || enemy.state === 'pull-windup' ? 1 : 0;
  const clock = world.clock, phase = view.phase;

  let pitch = motion.lean, roll = motion.roll, lift = 0;
  let sx = 1, sy = 1, sz = 1, glow = 0, roar = 0;

  if (!reduceMotion) {
    // Gait and hover.
    if (floats) {
      lift += Math.sin(clock * .9 + phase) * .06 * scale;
      roll += Math.sin(clock * .7 + phase) * .06;
      pitch += Math.sin(clock * .55 + phase * 1.7) * .035;
    } else {
      const stride = Math.min(1, motion.speed / 3);
      lift += Math.abs(Math.sin(motion.gait * Math.PI)) * .03 * scale * stride;
      roll += Math.sin(motion.gait * Math.PI) * .035 * stride;
      const settle = Math.cos(motion.gait * Math.PI * 2) * .025 * stride;
      sy -= settle; sx += settle * .5; sz += settle * .5;
    }
    // Breathing scale throb (faster through a warning).
    // (Its rate changes, so its phase is run up: the clock times a changing rate would strobe.)
    motion.breath += dt * (2 + windup * 7);
    const breathe = Math.sin(motion.breath + phase) * (.014 + windup * .02);
    sx += breathe; sz += breathe; sy -= breathe;

    // Anticipation: rear back, rise and coil; a shudder that builds to the release.
    if (head && windup > 0) {
      const k = windup ** 1.4;
      pitch -= (.17 + .1 * held) * k;
      lift += .05 * scale * k;
      sy += (.05 + .06 * held) * k; sx -= (.03 + .05 * held) * k; sz -= (.03 + .05 * held) * k;
      const amount = .014 * scale * windup ** 2;
      motion.shudder.set((Math.random() - .5) * amount, (Math.random() - .5) * amount * .5, (Math.random() - .5) * amount);
      motion.beat += dt * (8 + windup * 22);
      glow += windup * 1.1 * (.65 + .35 * Math.sin(motion.beat));
    } else motion.beat = 0, motion.shudder.set(0, 0, 0);

    // A charge: low, long and forward; a stun: slumped and wobbling.
    pitch += charging * .22;
    sz += charging * .1; sy -= charging * .07;
    if (stunned) {
      pitch += .16;
      roll += Math.sin(clock * 5.5 + phase) * .09;
      sy -= .07; sx += .04; sz += .04;
      lift -= .08 * scale;
    }
    // Inhaling as it pulls.
    if (pulling) {
      const draw = .06 + Math.sin(clock * 4.2) * .025;
      sx += draw; sz += draw; sy += draw * .5;
      pitch -= .06;
      glow += .4;
    }
    // A volley pumps the body with each shot.
    if (enemy.state === 'volley') {
      const beat = Math.max(0, Math.sin(clock * 11));
      sy -= beat * .05; sx += beat * .03; sz += beat * .03;
      glow += beat * .5;
    }
  }

  // Acts.
  if (motion.act) {
    motion.actTime += dt;
    const t = motion.actTime, length = ACTS[motion.act] ?? .6;
    if (t >= length && motion.act !== 'erupt') motion.act = null;
    else if (!reduceMotion) switch (motion.act) {
      case 'smash': {
        // The blow: thrown forward and flattened, then springing back.
        const s = ring(t, 6.5, 17);
        pitch += .3 * Math.max(0, s);
        sy -= .2 * s; sx += .12 * s; sz += .12 * s;
        lift -= .06 * scale * Math.max(0, s);
        glow += 1.4 * Math.exp(-t * 6);
        break;
      }
      case 'arrive': {
        // Rising out of nothing with an overshoot, then a shake-off.
        const grow = 1 - Math.exp(-t * 4.5) * Math.cos(t * 7);
        const g = clamp(grow, 0, 1.15);
        sx *= g; sy *= g; sz *= g;
        pitch -= .2 * envelope(t, .3, length, .7);
        glow += 2 * Math.exp(-t * 2);
        roar = .6 * envelope(t, .2, length, .9);
        break;
      }
      case 'phase': case 'enrage': case 'pulse-warning': {
        // Rearing up to roar: lifted, swollen, shaking, flaring red.
        const e = envelope(t, .25, length, .55);
        pitch -= .26 * e;
        lift += .12 * scale * e;
        sy += .1 * e; sx += .06 * e; sz += .06 * e;
        const amount = .03 * scale * e;
        motion.shudder.set((Math.random() - .5) * amount, (Math.random() - .5) * amount * .5, (Math.random() - .5) * amount);
        roar = motion.act === 'pulse-warning' ? .5 * e : e;
        glow += 1.6 * e;
        break;
      }
      case 'pulse': {
        // The sonic pulse leaves it in one hard expansion.
        const s = ring(t, 5, 14);
        sx += .2 * s; sy += .2 * s; sz += .2 * s;
        glow += 2.2 * Math.exp(-t * 5);
        break;
      }
      case 'stunned': {
        // Slamming into the wall: recoiled back, squashed against the impact.
        const s = ring(t, 5, 16);
        pitch -= .3 * s;
        sz -= .16 * s; sy += .08 * s;
        glow += 1.2 * Math.exp(-t * 4);
        break;
      }
      case 'knocked': case 'broken': {
        const s = ring(t, 5.5, 18);
        roll += .2 * s; pitch -= .14 * s;
        glow += .8 * Math.exp(-t * 5);
        break;
      }
      case 'devour': case 'seed': case 'split': {
        // A gulp (or a budding): a swell that runs through it.
        const e = Math.sin(clamp(t / length, 0, 1) * Math.PI);
        sx += .12 * e; sz += .12 * e; sy -= .06 * e;
        glow += .7 * e;
        break;
      }
      case 'volley': {
        const s = ring(t, 9, 22);
        sy -= .08 * s; pitch -= .06 * s;
        break;
      }
      case 'latch': {
        pitch += .22 * envelope(t, .12, length, .3);
        sz += .08 * envelope(t, .12, length, .3);
        break;
      }
      case 'erupt': {
        // Bursting up out of the floor and settling with a wobble.
        const up = motion.emerge;
        lift -= 1.6 * scale * up * up;
        const s = ring(t, 4.5, 13);
        sy += .16 * s; sx -= .06 * s; sz -= .06 * s;
        pitch -= .2 * Math.max(0, s);
        glow += 1.4 * Math.exp(-t * 3);
        if (t > 1.4) motion.act = null;
        break;
      }
    }
  }

  // Hits: the shot's push (world.mjs) tips it away from the shooter and decays.
  if (view.knock) {
    const kx = view.knock.x, kz = view.knock.z;
    const along = kx * Math.sin(heading) + kz * Math.cos(heading);
    const across = kx * Math.cos(heading) - kz * Math.sin(heading);
    motion.tip.x = damp(motion.tip.x, clamp(along * 5, -.12, .12), 18, dt);
    motion.tip.y = damp(motion.tip.y, clamp(-across * 5, -.12, .12), 18, dt);
    view.knock.multiplyScalar(Math.exp(-dt * 10));
  }
  if (!reduceMotion) { pitch += motion.tip.x; roll += motion.tip.y; }
  const flinch = reduceMotion ? 0 : view.hit;
  sx += flinch * .025; sz += flinch * .025; sy -= flinch * .035;

  const height = enemy.boss === 'tapeworm' || enemy.segmentOf ? Math.min(enemy.y, WORM * scale) : enemy.y;
  view.model.position.set(enemy.x, height + (floats ? 0 : floorHeight(enemy.x, enemy.z)) + lift, enemy.z).add(motion.shudder);
  const { tilt, size } = motion, most = enemy.hidden || reduceMotion ? Infinity : dt;
  tilt.set(toward(tilt.x, pitch, SNAP.tilt * most), toward(tilt.y, roll, SNAP.tilt * most));
  size.set(toward(size.x, sx, SNAP.size * most), toward(size.y, sy, SNAP.size * most), toward(size.z, sz, SNAP.size * most));
  view.model.rotation.set(tilt.x, heading, tilt.y);
  view.model.scale.copy(size).multiplyScalar(scale);

  // The membrane: hotter through a warning, white on a hit, red as it roars, pulsing when exposed.
  const membrane = view.attackMembrane;
  if (membrane) {
    const beat = reduceMotion ? .5 : .5 + .5 * Math.sin(clock * 9);
    motion.open = damp(motion.open ?? 0, enemy.damageScale > 1 ? 1 : 0, 7, dt);
    const exposed = motion.open * (.25 + .35 * beat), bared = OPEN_ON[enemy.boss] ?? OPEN;
    if (view.membraneGlow) membrane.emissive.copy(view.membraneGlow);
    if (roar > 0) membrane.emissive.lerp(ROAR, Math.min(.85, roar * .8));
    if (view.hit > 0) membrane.emissive.lerp(HIT_FLASH, view.hit * .55);
    membrane.emissiveIntensity = (view.membraneIntensity ?? 1) + view.clench / limit * .9 + exposed + glow + view.hit * 1.4 + roar * 1.2;
    // Its outline burns as the blow nears, as the smaller pathogens' does (pathogen-views.mjs), and
    // beats gold while it is open to fire, which reads on the bodies with no cleft to glow from. Its
    // skin dulls under that light, or the pale ones (the White Cell, the Tapeworm) would hide it.
    const rim = motion.open * (.35 + .8 * beat);
    if (view.membraneColor) membrane.color.copy(view.membraneColor).multiplyScalar(1 - .55 * motion.open);
    const heat = head ? windup ** 3 : 0;
    membrane.attackHeat?.value.setRGB(WINDUP.r * heat + bared.r * rim, WINDUP.g * heat + bared.g * rim, WINDUP.b * heat + bared.b * rim);
    if (membrane.coreHeat) {
      const ember = (EMBER[enemy.boss] ?? 0) * (reduceMotion ? 1 : 1 + .3 * Math.sin(clock * 2.1 + phase));
      membrane.coreHeat.value.copy(CORE).lerp(bared, motion.open)
        .multiplyScalar(ember + (head ? 3 * windup ** 2 : 0) + roar + motion.open * (2.4 + 1.8 * beat));
    }
  }
}

// The Mega Nano Bot: a machine, so no squash and stretch. It hovers on its thrusters with a fine
// vibration, banks into its turns and pitches into its travel; its salvo kicks it back, its laser
// tips it nose-down and rattles it while it burns, an EMP lifts it as it charges and drops it when
// it fires, losing its shield sets it reeling, a new phase jolts it, and hits knock it about.
// Its pylons and brain are small targets (nanobot-boss.mjs) that the simulation holds level with its
// hull, so it may never sway far enough to carry one off its hit sphere: SWAY caps the whole pose.
export const SWAY = Object.freeze({ tilt: .11, lift: .3 });
// How fast it may be thrown about within that (radians and metres a second).
const JOLT = Object.freeze({ tilt: 4, lift: 6 });
const jitter = (vector, amount) => vector.set(
  vector.x + (Math.random() - .5) * amount, vector.y + (Math.random() - .5) * amount, vector.z + (Math.random() - .5) * amount);
const NANOBOT_ACTS = { salvo: .7, 'emp': .9, 'shield-down': 1.6, phase: 1.2, 'shield-up': .8, drones: .7 };

export function noteNanobotEvent(view, event) {
  if (!view || event.type !== 'levelBoss' || event.boss !== 'nanobot') return;
  const motion = motionOf(view);
  const kind = event.stage === 'ability' ? event.ability : event.stage;
  if (kind in NANOBOT_ACTS) start(motion, kind);
}

export function poseNanobot(world, enemy, view, dt, reduceMotion) {
  const motion = motionOf(view);
  const scale = enemy.scale ?? 1;
  view.model.visible = view.shadow.visible = !enemy.hidden;
  view.model.rotation.order = 'YXZ';
  view.hit = Math.max(0, view.hit - dt * 7);
  const heading = enemy.heading || 0;
  let forward = 0, side = 0;
  if (motion.last && dt > 0) {
    const dx = enemy.x - motion.last.x, dz = enemy.z - motion.last.z;
    if (Math.hypot(dx, dz) < 3) {
      forward = (dx * Math.sin(heading) + dz * Math.cos(heading)) / dt;
      side = (dx * Math.cos(heading) - dz * Math.sin(heading)) / dt;
    }
  }
  motion.last = { x: enemy.x, z: enemy.z };
  motion.lean = damp(motion.lean, clamp(forward / 25, -.12, .12), 3, dt);
  motion.roll = damp(motion.roll, clamp(-side / 18, -.2, .2), 3, dt);
  const clock = world.clock, phase = view.phase;
  const tell = enemy.telegraph?.remaining > 0 ? enemy.telegraph : null;
  const windup = tell ? clamp(1 - tell.remaining / (tell.duration || 1), 0, 1) : 0;
  let pitch = motion.lean, roll = motion.roll, lift = 0;

  if (!reduceMotion) {
    // Hover: a slow float on its thrusters and a fine engine buzz.
    lift += Math.sin(clock * 1.1 + phase) * .09 * scale + Math.sin(clock * 2.7 + phase) * .025 * scale;
    roll += Math.sin(clock * .8 + phase) * .03;
    pitch += Math.sin(clock * .65 + phase * 1.3) * .02;
    const buzz = .004 * scale;
    motion.shudder.set((Math.random() - .5) * buzz, (Math.random() - .5) * buzz, (Math.random() - .5) * buzz);
    if (tell?.kind === 'salvo') pitch -= .1 * windup;            // pods raised to fire
    if (tell?.kind === 'sweep' || enemy.state === 'sweep') pitch += .1 + (tell ? 0 : .02); // nose down to the cannon
    if (enemy.laser?.stage === 'fire') {
      const rattle = .02 * scale;
      jitter(motion.shudder, rattle);
    }
    if (tell?.kind === 'emp') {
      // Charging: rising, shaking harder toward the discharge.
      lift += .1 * scale * ease(windup);
      const amount = .035 * scale * windup * windup;
      jitter(motion.shudder, amount);
    }
    if (enemy.state === 'drones') pitch += .06;
  } else motion.shudder.set(0, 0, 0);

  if (motion.act) {
    motion.actTime += dt;
    const t = motion.actTime, length = NANOBOT_ACTS[motion.act] ?? .6;
    if (t >= length) motion.act = null;
    else if (!reduceMotion) switch (motion.act) {
      case 'salvo': pitch -= .14 * ring(t, 6, 18); lift -= .1 * scale * Math.max(0, ring(t, 6, 18)); break;
      case 'emp': lift -= .12 * scale * Math.exp(-t * 4); pitch += .1 * ring(t, 5, 22); roll += .12 * ring(t, 5, 17); break;
      case 'shield-down': {
        // Knocked reeling: a big lurch that rings down, and a dip.
        const s = ring(t, 2.6, 9);
        roll += .3 * s; pitch -= .14 * s;
        lift -= .12 * scale * Math.sin(clamp(t / length, 0, 1) * Math.PI);
        jitter(motion.shudder, .05 * scale * Math.exp(-t * 3));
        break;
      }
      case 'phase': {
        const s = ring(t, 3.5, 24);
        roll += .1 * s; pitch += .08 * s;
        const amount = .06 * scale * Math.exp(-t * 2.5);
        jitter(motion.shudder, amount);
        break;
      }
      case 'shield-up': lift += .15 * scale * Math.sin(clamp(t / length, 0, 1) * Math.PI); break;
      case 'drones': pitch += .08 * ring(t, 6, 14); break;
    }
  }

  // Hits knock it about a little.
  if (view.knock) {
    const kx = view.knock.x, kz = view.knock.z;
    const along = kx * Math.sin(heading) + kz * Math.cos(heading);
    const across = kx * Math.cos(heading) - kz * Math.sin(heading);
    motion.tip.x = damp(motion.tip.x, clamp(along * 4, -.08, .08), 18, dt);
    motion.tip.y = damp(motion.tip.y, clamp(-across * 4, -.08, .08), 18, dt);
    view.knock.multiplyScalar(Math.exp(-dt * 10));
  }
  if (!reduceMotion) { pitch += motion.tip.x; roll += motion.tip.y; }

  // One act cuts another short, and a kick is at its full at once: seven metres of machine take two to
  // four frames over it.
  const { tilt } = motion, most = reduceMotion ? Infinity : dt;
  motion.rise = toward(motion.rise, clamp(lift, -SWAY.lift, SWAY.lift), JOLT.lift * most);
  tilt.set(toward(tilt.x, clamp(pitch, -SWAY.tilt, SWAY.tilt), JOLT.tilt * most), toward(tilt.y, clamp(roll, -SWAY.tilt, SWAY.tilt), JOLT.tilt * most));
  view.model.position.set(enemy.x, enemy.y + motion.rise, enemy.z).add(motion.shudder);
  view.model.rotation.set(tilt.x, heading, tilt.y);
  view.model.scale.setScalar(scale);
}
