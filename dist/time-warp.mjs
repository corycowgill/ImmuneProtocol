import { clearSegment } from './ai-navigation.mjs';

// The kill that just ended a wave, if it was the player's own and in their sight, near enough to be
// watched: a turret's at the far end of the arena, or one behind their back, is no moment to stop time.
const SIGHT = { near: 45, cone: Math.cos(.8) };
const BY_HAND = new Set(['player', 'melee', 'grenade', 'stun', 'boost']);
export function lastKill(events, sim) {
  // (The countdown waits for the last enemy round in the air to land; the kill does not.)
  const over = events.some(event => event.type === 'outro' && event.stage === 'start') ||
    sim.phase === 'combat' && sim.remaining === 0 && !sim.outro && !sim.tutorial && !sim.valve && !sim.airway && !(sim.boss?.remaining > 0);
  if (!over) return null;
  const { player } = sim, forward = { x: -Math.sin(player.yaw), z: -Math.cos(player.yaw) };
  return events.findLast(event => {
    if (event.type !== 'kill' || !BY_HAND.has(event.source)) return false;
    const dx = event.x - player.x, dz = event.z - player.z, distance = Math.hypot(dx, dz);
    if (distance > SIGHT.near || distance > 2 && dx * forward.x + dz * forward.z < distance * SIGHT.cone) return false;
    return clearSegment(sim.obstacles ?? [], player, event);
  }) ?? null;
}

// When solo play slows down: for a beat on a perfect dodge, for a few frames when a bash connects, and
// for the kill that ends a wave, which eases back to full speed. Never in co-op, where everybody shares
// one clock, and never with reduced motion (game.mjs).
const DODGE = { slow: .3, hold: 380, ease: 0 }, BASH = { slow: .08, hold: 60, ease: 0 };
const LAST = { slow: .24, hold: 350, ease: 260 }, LAST_OF_ALL = { slow: .2, hold: 480, ease: 340 };

export class TimeWarp {
  constructor() {
    this.kind = null;
    this.from = -Infinity;
  }

  start(kind, now) {
    this.kind = kind;
    this.from = now;
  }

  // One step's events; `last` is the kill that ended the wave, if that is what happened (lastKill), and
  // `final` whether it was the mission's last wave. `now` in milliseconds.
  note(events, last, now, final = false) {
    for (const event of events) {
      if (event.type === 'dodge') this.start(DODGE, now);
      else if (event.type === 'melee' && event.hits && this.scale(now) === 1) this.start(BASH, now);
    }
    if (last) this.start(final ? LAST_OF_ALL : LAST, now);
  }

  // How fast the simulation runs right now, from 0 to 1.
  scale(now) {
    if (!this.kind) return 1;
    const { slow, hold, ease } = this.kind, past = now - this.from - hold;
    if (past < 0) return slow;
    if (past >= ease) { this.kind = null; return 1; }
    const k = past / ease;
    return slow + (1 - slow) * k * k * (3 - 2 * k);
  }
}
