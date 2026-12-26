// Boosts: at a natural pause of a mission every suit is offered three cards, takes one (or none) and
// keeps it until the mission ends. Six specials each reward one thing a suit does - aim, spray, get
// close, reload, dash, repair - with something the player sees happen; the plain ones reuse the weapon
// charms' names, words and numbers. Pure simulation: the Simulation calls these with itself and the
// suit acting (in solo play the Simulation is its own suit), and what shows goes out as events.
import { WEAPON_CHARMS, magazineCapacity, weaponStats } from './weapon-mods.mjs';
import { ABILITIES, abilityState, interrupt, pushable, shove } from './abilities.mjs';

const charm = id => Object.freeze({ name: WEAPON_CHARMS[id].buff, detail: WEAPON_CHARMS[id].detail, color: WEAPON_CHARMS[id].color, buffs: WEAPON_CHARMS[id].buffs });
const special = (name, icon, color, detail) => Object.freeze({ name, icon, color, detail, special: true });

export const BOOSTS = Object.freeze({
  cytotoxic: special('Cytotoxic rounds', 'crit', '#ff8f5a', 'Critical kills burst and hurt what is near them.'),
  arc: special('Antibody arc', 'arc', '#7cddff', 'Every third hit arcs on to the nearest pathogen.'),
  phagocyte: special('Phagocyte', 'health', '#5ee08a', 'Kills at close range mend your suit.'),
  cytokine: special('Cytokine pulse', 'stun', '#b9a2ff', 'Reloading an empty magazine stuns everything around you.'),
  lysozyme: special('Lysozyme dash', 'dash', '#ffd24a', 'Dash through pathogens to burn them and throw them aside.'),
  complement: special('Complement cascade', 'repair', '#7dffd0', 'Each repair pulse strikes the pathogens nearest the tissue.'),
  luck: charm('clover'), strength: charm('fang'), reload: charm('hourglass'), capacity: charm('capsule'),
  accuracy: charm('eye'), fury: charm('skull'), endurance: charm('battery'), agility: charm('locket'),
});
const IDS = Object.keys(BOOSTS);
export const SPECIAL_BOOSTS = Object.freeze(IDS.filter(id => BOOSTS[id].special));
export const PLAIN_BOOSTS = Object.freeze(IDS.filter(id => !BOOSTS[id].special));

// Seconds. An offer stays `open` this long; a card taken shows its tick for `shown`; a press in the
// first `settle` is taken for one meant for the fight that just ended. Once every suit has chosen, a
// break between waves lasts no less than `least` after that and `usual` in all, as it did before boosts.
export const BOOST_BREAK = Object.freeze({ open: 8, shown: 1.1, settle: .35, least: 2, usual: 4.5 });

// What a special does at rank 1, 2 and 3. Only Endless lasts long enough to take one twice.
export const BOOST_POWER = Object.freeze({
  cytotoxic: Object.freeze([{ damage: 14, radius: 2.8 }, { damage: 22, radius: 3.4 }, { damage: 34, radius: 4 }]),
  arc: Object.freeze([{ targets: 1, share: .7 }, { targets: 2, share: .7 }, { targets: 3, share: .7 }]),
  phagocyte: Object.freeze([{ health: 1 }, { health: 1.5 }, { health: 2 }]),
  cytokine: Object.freeze([{ radius: 6, time: 1.3 }, { radius: 7.5, time: 1.7 }, { radius: 9, time: 2.1 }]),
  lysozyme: Object.freeze([{ damage: 70 }, { damage: 110 }, { damage: 160 }]),
  complement: Object.freeze([{ damage: 80, targets: 3 }, { damage: 100, targets: 4 }, { damage: 125, targets: 5 }]),
});
const ARC_HITS = 3, ARC_REACH = 7, CLOSE = 4.5, COMPLEMENT_REACH = 14, DASH_REACH = 1.1;
const MAX_RANK = 3;

// A list read back from a checkpoint or a packet: only what this build knows, in the order taken.
export const knownBoosts = list => (Array.isArray(list) ? list : []).filter(id => Object.hasOwn(BOOSTS, id));
export const boostRank = (suit, id) => Math.min(MAX_RANK, (suit?.boosts ?? []).filter(held => held === id).length);
const power = (suit, id) => BOOST_POWER[id][boostRank(suit, id) - 1];

// The plain boosts' effect on every weapon the suit carries, added up for weaponStats.
export function boostBuffs(boosts = []) {
  const buffs = {};
  for (const id of boosts) for (const [stat, amount] of Object.entries(BOOSTS[id]?.buffs ?? {})) buffs[stat] = (buffs[stat] ?? 0) + amount;
  return buffs;
}

// Whether a card would do something for this suit: no critical zones on a launcher, no spread worth
// tightening on a scoped rifle, no magazine too small to grow, no fourth rank.
export function boostWorks(suit, id) {
  const { weapon } = suit, held = suit.boosts ?? [];
  if (BOOSTS[id].special) return boostRank(suit, id) < MAX_RANK && !(id === 'cytotoxic' && !weapon.aimCritical);
  const before = weaponStats(suit.weaponLoadout, boostBuffs(held)), after = weaponStats(suit.weaponLoadout, boostBuffs([...held, id]));
  const base = suit.baseMagazineSize;
  return Object.keys(BOOSTS[id].buffs).every(stat => ({
    critScale: after.aimCritical > before.aimCritical * 1.02,
    magazineScale: magazineCapacity(after, base) > magazineCapacity(before, base),
    reloadScale: after.reloadSeconds < before.reloadSeconds * .98,
    // Fury's wider spread is its price, not its point.
    spreadScale: BOOSTS[id].buffs.spreadScale > 0 || (!weapon.scope && !weapon.projectileSpeed && after.hipSpread < before.hipSpread * .98),
  })[stat] ?? true);
}

const roll = (...values) => {
  let mix = 2166136261;
  for (const value of values) mix = Math.imul(mix ^ (value >>> 0), 16777619) ^ (mix >>> 13);
  return (mix >>> 0) / 4294967296;
};
const textSeed = text => { let sum = 7; for (const char of String(text ?? '')) sum = Math.imul(sum, 31) + char.charCodeAt(0) | 0; return sum; };

// Three cards: two specials the suit does not hold and a plain one. The same mission seed, wave and
// suit are always offered the same cards, and no card comes back in the very next offer.
export function drawBoosts(sim, suit) {
  const held = suit.boosts ?? [], last = suit.lastBoostOffer ?? [];
  const working = pool => pool.filter(id => boostWorks(suit, id));
  const cards = [], seed = textSeed(suit.player.id);
  const draw = pools => {
    for (const pool of pools) {
      const left = pool.filter(id => !cards.includes(id));
      if (left.length) { cards.push(left[Math.floor(roll(sim.encounterSeed, sim.wave, seed, cards.length, 91) * left.length)]); return; }
    }
  };
  const fresh = list => list.filter(id => !last.includes(id));
  const specials = working(SPECIAL_BOOSTS), unheld = specials.filter(id => !held.includes(id)), plain = working(PLAIN_BOOSTS);
  for (let i = 0; i < 2; i++) draw([fresh(unheld), unheld, fresh(specials), specials, fresh(plain), plain]);
  draw([fresh(plain), plain, fresh(specials), specials]);
  return cards;
}

// Puts an offer in front of a suit.
export function offerBoosts(sim, suit) {
  const cards = drawBoosts(sim, suit);
  if (!cards.length) return;
  Object.assign(suit, { boostOffer: cards, lastBoostOffer: cards, boostTaken: null, boostSince: sim.clock, boostCloses: null });
}

export function closeOffer(suit) {
  suit.boostOffer = suit.boostTaken = suit.boostCloses = null;
}

// Nothing held, nothing offered, every count at nought.
export const freshBoosts = () => ({
  boosts: [], boostOffer: null, boostTaken: null, boostCloses: null, lastBoostOffer: null, boostSince: 0, arcHits: 0, emptyReload: false, dashHits: null,
});

function show(sim, suit, id, at, more) {
  const { x, y, z } = at;
  sim.events.push({ type: 'boost', stage: 'trigger', id, x, y, z, ...more, ...(suit.player.id != null ? { playerId: suit.player.id } : {}) });
}

// What a boost may strike: a pathogen in the open, not a boss or one of its parts (they are fights of
// their own), and not one a shut heart valve covers.
const open = (sim, enemy, from) => !enemy.hidden && !enemy.boss && enemy.segmentOf == null && enemy.partOf == null && enemy.relayTo == null && enemy.pylonOf == null &&
  !(sim.valve && sim.shielded(enemy, from));
const spot = ({ x, y, z }) => ({ x, y, z });
const nearest = (sim, from, reach, count, skip = null) => sim.enemies
  .filter(enemy => enemy !== skip && open(sim, enemy, from))
  .map(enemy => ({ enemy, gap: Math.hypot(enemy.x - from.x, enemy.y - from.y, enemy.z - from.z) - enemy.radius }))
  .filter(({ gap }) => gap < reach).sort((a, b) => a.gap - b.gap).slice(0, count).map(({ enemy }) => enemy);

// Damage a boost deals never sets off another, so one shot cannot run through a whole wave.
function strike(sim, suit, enemies, damage) {
  sim.boosting = true;
  for (const enemy of enemies) if (sim.enemies.includes(enemy)) sim.hitEnemy(enemy, damage, false, spot(enemy), 'boost', suit);
  sim.boosting = false;
}

// After each hit by the suit's own gun.
export function boostHit(sim, suit, target, damage) {
  const rank = boostRank(suit, 'arc');
  if (!rank || sim.boosting) return;
  // With nothing in reach the arc waits, charged, for the next hit that has company.
  suit.arcHits = Math.min(ARC_HITS, (suit.arcHits ?? 0) + 1);
  if (suit.arcHits < ARC_HITS) return;
  const targets = nearest(sim, target, ARC_REACH, power(suit, 'arc').targets, target);
  if (!targets.length) return;
  suit.arcHits = 0;
  show(sim, suit, 'arc', target, { targets: targets.map(spot) });
  strike(sim, suit, targets, damage * power(suit, 'arc').share);
}

// After each kill the suit is credited with.
export function boostKill(sim, suit, target, critical, source) {
  const { player } = suit;
  if (boostRank(suit, 'phagocyte') && player.health > 0 && player.health < 100 && Math.hypot(target.x - player.x, target.z - player.z) <= CLOSE) {
    const before = player.health;
    player.health = Math.min(100, before + power(suit, 'phagocyte').health);
    show(sim, suit, 'phagocyte', target, { health: player.health - before, targets: [{ x: player.x, y: player.y - .35, z: player.z }] });
  }
  if (critical && source === 'player' && !sim.boosting && boostRank(suit, 'cytotoxic')) {
    const { damage, radius } = power(suit, 'cytotoxic'), caught = nearest(sim, target, radius, 12, target);
    show(sim, suit, 'cytotoxic', target, { radius, targets: caught.map(spot) });
    strike(sim, suit, caught, damage);
  }
}

// When a reload finishes.
export function boostReload(sim, suit) {
  const empty = suit.emptyReload;
  suit.emptyReload = false;
  if (!empty || !boostRank(suit, 'cytokine')) return;
  const { radius, time } = power(suit, 'cytokine'), { player } = suit, caught = [];
  for (const enemy of sim.enemies) {
    if (enemy.hidden || enemy.type === 'colony' || Math.hypot(enemy.x - player.x, enemy.z - player.z) - enemy.radius > radius) continue;
    if (pushable(enemy)) { interrupt(sim, enemy, time); enemy.stunRemaining = Math.max(enemy.stunRemaining ?? 0, time); }
    else enemy.slowRemaining = Math.max(enemy.slowRemaining ?? 0, time);
    caught.push(spot(enemy));
  }
  show(sim, suit, 'cytokine', player, { radius, targets: caught });
}

// Every step after the suit has moved: whatever it dashes through is burned once a dash.
export function boostDash(sim, suit) {
  const { player } = suit;
  if (!player.dashing || !boostRank(suit, 'lysozyme')) { suit.dashHits = null; return; }
  suit.dashHits ??= [];
  const { dashX, dashZ } = abilityState(suit);
  for (const enemy of [...sim.enemies]) {
    if (suit.dashHits.includes(enemy.id) || !open(sim, enemy, player)) continue;
    const dx = enemy.x - player.x, dz = enemy.z - player.z;
    if (Math.hypot(dx, dz) > enemy.radius + DASH_REACH || Math.abs(enemy.y - player.y) > enemy.radius + 1.5) continue;
    suit.dashHits.push(enemy.id);
    // Aside, to whichever side of the dash it is on, and a little forward.
    const side = dx * -dashZ + dz * dashX < 0 ? -1 : 1;
    interrupt(sim, enemy, ABILITIES.melee.stagger);
    shove(enemy, dashX * .5 - dashZ * side, dashZ * .5 + dashX * side, ABILITIES.melee.push);
    show(sim, suit, 'lysozyme', enemy);
    strike(sim, suit, [enemy], power(suit, 'lysozyme').damage);
  }
}

// Each pulse of the sealer on tissue.
export function boostRepair(sim, suit, target) {
  if (!boostRank(suit, 'complement')) return;
  const { damage, targets } = power(suit, 'complement'), from = { x: target.x, y: (target.y ?? 1.25) + .6, z: target.z };
  const caught = nearest(sim, from, COMPLEMENT_REACH, targets);
  if (!caught.length) return;
  show(sim, suit, 'complement', from, { targets: caught.map(spot) });
  strike(sim, suit, caught, damage);
}
