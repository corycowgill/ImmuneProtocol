// Controller and touch aim assist, after the parts Call of Duty uses:
//  - Slowdown: the right stick turns more slowly while the crosshair is over or near a pathogen,
//    so it is easier to stop on one instead of sweeping past it.
//  - Rotational assist: while the player is steering (either stick), the view carries along with
//    a pathogen's movement across the screen, so strafing fights and darting spores stay
//    trackable. It never moves the view on its own: no input, no help.
//  - Aim snap (Standard only): pressing aim pulls the crosshair most of the way onto a visible
//    target near it, over a fifth of a second.
// Slowdown and rotation fade with angular distance and range and are stronger when aiming down
// sights. Only targets the player can see count (`canSee`): never one behind scenery or a node.
// A human soldier is helped onto its chest, not the middle of its hitbox.

const RANGE = 70;
const BUBBLE = { hip: .055, ads: .085 };    // Radians around a target's outline where help starts.
const SLOWDOWN = { hip: .32, ads: .5 };     // How much of the stick speed is held back at the centre.
const ROTATION = { hip: .35, ads: .6 };     // Share of the target's angular motion carried along.
const MAX_FOLLOW = .045;                    // Radians per frame rotation may add.
const SNAP = { margin: .12, seconds: .2, rate: 13 }; // Snap cone around the outline; how long and how fast it pulls.

// Where on a target the help aims: a soldier's chest, a pathogen's centre.
export function aimPoint(enemy) {
  return enemy.humanoid ? { x: enemy.x, y: (enemy.feet ?? 0) + 1.3, z: enemy.z } : enemy;
}

const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));

// Direction from the eye to a point, as the yaw and pitch the view would need to face it.
export function bearing(player, point) {
  const dx = point.x - player.x, dy = (point.y ?? player.y) - player.y, dz = point.z - player.z;
  const flat = Math.hypot(dx, dz);
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, flat), distance: Math.hypot(flat, dy) };
}

export class AimAssist {
  constructor() {
    this.reset();
  }

  reset() {
    this.targetId = null;
    this.last = null;
    this.snap = null;
  }

  // The pathogen the help is about: the one nearest the crosshair inside its bubble, or null.
  pick(player, enemies, aiming, canSee = null, margin = aiming ? BUBBLE.ads : BUBBLE.hip) {
    let best = null;
    for (const enemy of enemies ?? []) {
      if (enemy.hidden || enemy.health <= 0) continue;
      const point = aimPoint(enemy);
      const aim = bearing(player, point);
      if (aim.distance > RANGE || aim.distance < .5) continue;
      const dYaw = wrap(aim.yaw - player.yaw) * Math.cos(player.pitch);
      const dPitch = aim.pitch - player.pitch;
      const offset = Math.hypot(dYaw, dPitch);
      const outline = Math.atan((enemy.humanoid ? .45 : enemy.radius ?? 1) / aim.distance);
      const bubble = outline + margin;
      if (offset > bubble) continue;
      // Sight is checked last: only the few targets near the crosshair pay for it.
      if (canSee && !canSee(point)) continue;
      // 1 over the outline's centre, 0 at the bubble's edge; distant targets get a little less.
      const closeness = Math.min(1, (bubble - offset) / Math.max(.001, bubble - outline * .35));
      const strength = closeness * (1 - .4 * aim.distance / RANGE);
      if (!best || strength > best.strength) best = { enemy, aim, strength };
    }
    return best;
  }

  // Adjusts this frame's controller look (in the simulation's look units) and returns it.
  // `turn` converts look units to radians (the simulation's turn sensitivity for this frame).
  // `aimPressed` is true on the frame aim goes down; `dt` paces the snap.
  apply({ mode = 'standard', player, enemies, lookX, lookY, moving = false, aiming = false, turn, canSee = null, aimPressed = false, dt = 1 / 60 }) {
    if (mode === 'off' || !player || !(turn > 0)) {
      this.reset();
      return { lookX, lookY };
    }
    if (mode === 'standard' && aimPressed) {
      const snap = this.pick(player, enemies, true, canSee, SNAP.margin);
      this.snap = snap ? { key: snap.enemy.id ?? snap.enemy, left: SNAP.seconds } : null;
    }
    const snapped = this.applySnap(player, enemies, aiming, canSee, turn, dt);
    const target = this.pick(player, enemies, aiming, canSee);
    if (!target) {
      this.targetId = null;
      this.last = null;
      return { lookX: lookX + snapped.lookX, lookY: lookY + snapped.lookY };
    }
    const steering = moving || Math.hypot(lookX, lookY) > 0;
    const slow = 1 - (aiming ? SLOWDOWN.ads : SLOWDOWN.hip) * target.strength;
    lookX *= slow;
    lookY *= slow;

    const key = target.enemy.id ?? target.enemy;
    const same = this.targetId === key && this.last;
    if (mode === 'standard' && same && steering) {
      const share = (aiming ? ROTATION.ads : ROTATION.hip) * target.strength;
      const clampTurn = value => Math.max(-MAX_FOLLOW, Math.min(MAX_FOLLOW, value));
      const followYaw = clampTurn(wrap(target.aim.yaw - this.last.yaw) * share);
      const followPitch = clampTurn((target.aim.pitch - this.last.pitch) * share);
      // The simulation turns by yaw -= lookX * turn and pitch -= lookY * turn.
      lookX -= followYaw / turn;
      lookY -= followPitch / turn;
    }
    this.targetId = key;
    this.last = { yaw: target.aim.yaw, pitch: target.aim.pitch };
    return { lookX: lookX + snapped.lookX, lookY: lookY + snapped.lookY };
  }

  // The look the snap adds this frame: a share of the remaining angle to the target, until the
  // snap runs out, aim is let go, or the target dies or goes out of sight.
  applySnap(player, enemies, aiming, canSee, turn, dt) {
    const none = { lookX: 0, lookY: 0 };
    if (!this.snap) return none;
    const enemy = aiming && this.snap.left > 0 ? (enemies ?? []).find(entry => (entry.id ?? entry) === this.snap.key) : null;
    const point = enemy && !enemy.hidden && enemy.health > 0 ? aimPoint(enemy) : null;
    if (!point || (canSee && !canSee(point))) {
      this.snap = null;
      return none;
    }
    this.snap.left -= dt;
    const aim = bearing(player, point), share = 1 - Math.exp(-SNAP.rate * dt);
    return { lookX: -wrap(aim.yaw - player.yaw) * share / turn, lookY: -(aim.pitch - player.pitch) * share / turn };
  }
}
