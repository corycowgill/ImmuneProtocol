// A press made a moment too early is not lost. Jump just before the boots touch down, the next round
// while the bolt is still coming forward, a bash, a dash, a throw or a reload a touch soon: the press
// is kept for PRESS_MEMORY seconds and happens at the first moment it can. One press gives one action:
// a press the suit can act on now is delivered once, as ever, and never remembered; a remembered one
// is forgotten as soon as it is answered. Crouching and placing a turret are not remembered.
export const PRESS_MEMORY = .15;

const ACTIONS = ['jump', 'dash', 'melee', 'grenade', 'stun', 'fire', 'reload', 'swap'];
// The last kind of throw asked for is the one meant.
const RIVALS = { grenade: 'stun', stun: 'grenade' };

export class PressMemory {
  constructor() {
    this.left = Object.fromEntries(ACTIONS.map(action => [action, 0]));
    this.held = false;
    this.clear();
  }

  // Death, a pause, a menu, a new mission: whatever was pressed before counts no more.
  clear() {
    for (const action of ACTIONS) this.left[action] = 0;
    this.gun = this.cards = null;
    this.rising = false;
    this.landed = 0;
  }

  // Runs once a frame before the step. `input` holds this frame's controls, its presses included;
  // the ones being remembered are added to it. `online` is the co-op client's side of the match
  // (CoopClient.timing), null in solo play, where the simulation itself is at hand. `cards`: whether
  // the boost or supply cards are up, whose keys are also weapon keys.
  apply(input, pressed, sim, dt, { online = null, cards = false } = {}) {
    // A controller's trigger has no press of its own, only the frame it goes down in.
    const trigger = !!input.fire, press = { ...pressed, fire: pressed.fire || trigger && !this.held };
    this.held = trigger;
    const { player } = sim, gun = sim.weaponLoadout ? sim.weaponLoadout.slot + ':' + sim.weaponLoadout.weapon : '';
    if (this.cards !== cards || player.downed || !(player.health > 0) || !['combat', 'intermission'].includes(sim.phase)) this.clear();
    if (this.gun !== gun) this.left.fire = this.left.reload = 0;
    this.gun = gun;
    this.cards = cards;
    if (player.downed || !(player.health > 0)) return;
    this.landed = player.airborne ? online?.tick ?? 0 : this.landed - dt;
    for (const action of ACTIONS) {
      const waiting = (press[action] || this.left[action] > 0) && this.waits(action, input, sim, online);
      if (press[action]) {
        this.left[action] = waiting ? PRESS_MEMORY : 0;
        if (RIVALS[action]) this.left[RIVALS[action]] = 0;
        // Sent now it would only spoil the press that is to follow (see `once`).
        if (waiting && this.once(action, sim, online)) input[action] = action === 'fire' && trigger && !pressed.fire;
      } else if (this.left[action] > 0) {
        this.left[action] -= dt;
        if (this.left[action] < -1e-6) { this.left[action] = 0; continue; }
        const once = this.once(action, sim, online);
        if (once && waiting) { if (action === 'reload') input.reload = false; continue; }
        // With the trigger still down the gun fires by itself.
        if (once && action === 'fire' && trigger) { this.left.fire = 0; continue; }
        input[action] = true;
        if (once) this.left[action] = 0;
      }
    }
  }

  // Runs after the step: what it did answers the presses it was waiting for.
  answered(sim, online = false) {
    const { player } = sim, left = this.left;
    for (const event of sim.events ?? []) {
      if (event.playerId != null && event.playerId !== player.id) continue;
      if (event.type === 'jump' || event.type === 'mantle') left.jump = 0;
      else if (event.type === 'dash') left.dash = 0;
      else if (event.type === 'melee' && event.stage === 'swing') left.melee = 0;
      else if (event.type === 'throw' && event.stage !== 'release') left.grenade = left.stun = 0;
      // (The server's copy of a shot this screen drew long ago answers nothing.)
      else if (event.type === 'shot' && !event.echo) left.fire = 0;
      else if (event.type === 'reload' && event.stage === 'start') left.fire = left.reload = 0;
      else if (event.type === 'swap') left.swap = 0;
    }
    // Online the jump shows in the predicted suit long before the server's word of it.
    const rising = !!player.airborne && player.vy > 0;
    if (online && rising && !this.rising) left.jump = 0;
    this.rising = rising;
  }

  // Whether something stands in the way of an action right now, as far as this screen knows. Online the
  // server's timers are older than the commands on their way to it, so those are taken off.
  waits(action, input, sim, online) {
    const { player } = sim, ability = sim.ability ?? {}, lead = online?.lead ?? 0;
    switch (action) {
      case 'jump': return !!(player.airborne || player.mantling || player.sliding) || this.landed > 0;
      case 'dash': return ability.dashCooldown - lead > 0 || !!player.mantling;
      case 'melee': return ability.meleeCooldown - lead > 0;
      case 'grenade': return ability.grenades > 0 && ability.throwCooldown - lead > 0;
      case 'stun': return ability.stuns > 0 && ability.throwCooldown - lead > 0;
      case 'swap': return !!(input.repair && sim.repairing);
      case 'reload': return this.busy(sim, online, 'switching') || !!(input.repair && sim.repairing);
      case 'fire':
        if (this.busy(sim, online, 'switching') || this.busy(sim, online, 'reloading') || player.sprinting || player.mantling) return true;
        if (!online) return sim.fireCooldown > 0 || !!sim.repairing;
        // Rockets are the server's to fire and come more than PRESS_MEMORY apart.
        return online.fireCooldown > 0 || !!sim.weapon?.projectileSpeed;
    }
  }

  busy(sim, online, timer) {
    return sim[timer] > 0 && (!online || sim[timer] - online.lead + online.tick > 0);
  }

  // Whether a remembered press is held back until its moment and then given once. A reload needs a
  // fresh press, a swap would swap straight back; and a quick gun coming out of a reload or a swap
  // online is not fired by this screen first, so nothing would answer in time to stop a second round.
  once(action, sim, online) {
    if (action === 'reload' || action === 'swap') return true;
    return action === 'fire' && !!online && (sim.reloading > 0 || sim.switching > 0) && !(sim.weapon?.interval > PRESS_MEMORY);
  }
}
