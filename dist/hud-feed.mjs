import { callsign } from './i18n.mjs';
import { CHAIN_SECONDS } from './score.mjs';

// Plain HUD data the game hands straight to the canvas interface, without going through the
// page's hidden HTML. New HUD readouts belong here, so the interface carries over to platforms
// with no DOM. The game writes it each frame (hud.mjs drawHud); ui-bindings.mjs reads it.
export const hudFeed = {
  score: null,
  weaponKeys: ['', ''],
  reloadKey: '',
  swapOnly: false,
  // The motion tracker (radar.mjs radarSnapshot), plus the camera's horizontal field of view.
  radar: null,
  // Set while a Grip Phage clings to the suit: { key } names the bash control (null on touch,
  // where the bash button itself pulses).
  grip: null,
  // Set for a moment after this suit's shot bounces off a shielded boss: { text }.
  shielded: null,
  // Settings > Reduce motion: nothing in the HUD pulses, slides or eases.
  still: false,
  // Tissue nodes: [{ name, value, state, tone, color }]; tone is '', 'warn' or 'danger'.
  nodes: [],
  // Co-op: the other suits, [{ id, name, health, downed, revived, color }], and what the squad needs to
  // know beyond them (someone reconnecting, waiting to rejoin).
  squad: [],
  squadNote: '',
  // Everything marked in the world, most important first (hud.mjs drawMarkers). The layout decides
  // which show in view and which become screen-edge tags.
  markers: [],
  // The wave panel: { mode, value, threats, fill, notes: [text], lanes: [{ text, color, hot, held }] }.
  wave: { mode: '', value: '', threats: '', notes: [], lanes: [] },
  // The objective panel that replaces it: a boss, the lungs' airway or the stomach's drainage.
  special: null,
  // Timed dangers under the wave panel, most urgent first:
  // [{ id, label, detail, seconds, fraction, color, urgent, quiet }].
  threats: [],
  // The centre announcement: { title, detail, tone, duration, fall }; session.announcementTimer runs it.
  // `fall`: it tells of a boss's fall, worth this much, and a countdown that starts meanwhile waits for it.
  banner: null,
  // Announcements that wait for the one on screen to run out: [{ title, detail, tone, duration, sound }].
  bannersNext: [],
  // The countdown after a wave: { title, detail, seconds, fraction, tone }.
  outro: null,
  // What to do right now, over the ammo: { text, progress, tone }; key names in it are keycaps.
  prompt: null,
  training: null,
  // A first-time prompt for one of the suit's moves (ability-hints.mjs): { title, detail }.
  hint: null,
  // Junction supply: what the next wave holds { name, plan }.
  forecast: null,
  // The boosts on offer (boosts.mjs), one card for each of the page's three choice buttons, and how much
  // of the time to choose is left (0 to 1): { cards: [{ detail, icon, color, special }], taken, left }.
  boost: null,
  // The specials this suit holds: [{ id, name, icon, color, rank, pulse }]; pulse fades from 1 to 0
  // after one went off (boostPulses: when each last did).
  boosts: [],
  boostPulses: new Map(),
  suit: { value: 100, critical: false },
  // { label, count, size, hidden, state: ready | low | empty | reloading, message, reload }.
  ammo: { label: '', count: 0, size: 0, hidden: false, state: 'ready', message: '', reload: 0 },
  // { grenades, stuns, dash, bash, keys }, the last two as recharge from 0 to 1.
  abilities: null,
  // The touch button that should call for a tap: 'reload', 'repair' or null.
  call: null,
  aiming: false,
  shoulder: false,
  // The hit marker: strength and kill fade from 1 to 0.
  hit: { strength: 0, kill: 0, crit: false },
  // This suit's kills in quick succession, by any means of its own (noteKill): how many, what they were
  // worth, and the seconds left to carry the run on. At nought it is over. `pop` falls from 1 with each kill.
  run: { count: 0, points: 0, left: 0, pop: 0 },
  flash: 0,
  // The last hits on this suit, newest first: [{ x, z, amount, until }] (see noteHit), and the
  // marks they draw.
  hits: [],
  hitMarks: [],
};

// Marks a key or button name inside a line of text, so it is drawn as a keycap while the line still
// translates as a whole. The mark is an invisible separator: it reads as nothing to a screen reader.
export const KEYCAP = '\u2063';
export const keycap = name => KEYCAP + name + KEYCAP;

export const LOW_SUIT = 30;
const HIT_SECONDS = 1.1, MAX_HITS = 3;

export function noteKill(run, points = 0) {
  if (!(run.left > 0)) run.count = run.points = 0;
  run.count++;
  run.points += points;
  run.left = CHAIN_SECONDS;
  run.pop = 1;
}
export function fadeRun(run, dt) {
  run.left = Math.max(0, run.left - dt);
  run.pop = Math.max(0, run.pop - dt / .14);
}

// Remembers a hit for the direction indicator. Hits from nearly the same bearing join one mark that
// grows with the damage; otherwise the three newest bearings show at once.
export function noteHit(hits, { x, z, amount = 8 }, player, clock) {
  const bearing = Math.atan2(x - player.x, z - player.z);
  for (let i = hits.length - 1; i >= 0; i--) {
    const old = hits[i], turn = Math.atan2(old.x - player.x, old.z - player.z) - bearing;
    if (old.until <= clock) hits.splice(i, 1);
    else if (Math.cos(turn) > .9) { amount += old.amount * (old.until - clock) / HIT_SECONDS; hits.splice(i, 1); }
  }
  hits.unshift({ x, z, amount, until: clock + HIT_SECONDS });
  hits.length = Math.min(MAX_HITS, hits.length);
}

// The marks to draw now: bearing relative to where the suit faces (0 ahead, positive to the right),
// how fresh the hit is, and how heavy (0 to 1).
export function hitMarks(hits, player, clock) {
  const s = Math.sin(player.yaw), c = Math.cos(player.yaw), marks = [];
  for (const hit of hits) {
    const strength = (hit.until - clock) / HIT_SECONDS;
    if (strength <= 0) continue;
    const dx = hit.x - player.x, dz = hit.z - player.z;
    marks.push({ bearing: Math.atan2(dx * c - dz * s, -dx * s - dz * c), strength: Math.min(1, strength), weight: Math.min(1, hit.amount / 30) });
  }
  return marks;
}

const EASE_SECONDS = .18;
// How far a banner has eased in (0 to 1) from the time left and its full length; with reduced
// motion it is simply there or not.
export function bannerEase(remaining, duration, still = false) {
  if (!(remaining > 0)) return 0;
  if (still) return 1;
  const open = Math.min(1, Math.max(0, duration - remaining) / EASE_SECONDS, remaining / EASE_SECONDS);
  return 1 - (1 - open) ** 3;
}

// Keep a snapshot of displayed values. Simulation player objects change in place,
// so retaining their references would miss score updates and team changes.
export function scoreSnapshot(previous, sim, online, language, translate) {
  const squad = online ? sim.players : null;
  const count = squad?.length ?? 0;
  if (previous?.language === language && previous.rows.length === count + 1) {
    let unchanged = true;
    for (let i = 0; i <= count; i++) {
      const player = i < count ? squad[i] : sim;
      const row = previous.rows[i];
      if (row.score !== Math.round(player.score ?? 0) || row.kills !== (player.kills ?? 0) ||
          (i < count && (row.name !== (callsign(player.name) || 'Player') || row.self !== (player.id === sim.player.id)))) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return previous;
  }
  const rows = [];
  for (let i = 0; i <= count; i++) {
    const player = i < count ? squad[i] : sim;
    const name = i < count ? callsign(player.name) || 'Player' : count ? 'Team' : 'Score';
    const score = Math.round(player.score ?? 0), kills = player.kills ?? 0;
    rows.push({ name, score, kills, points: score.toLocaleString(),
      killLabel: kills === 1 ? '1 kill' : kills + ' kills',
      self: i < count && player.id === sim.player.id, team: i === count && count > 0 });
  }
  const text = rows.map(row => {
    const label = translate(row.name.replace(/\s+/g, ' ').trim());
    return (label + ' ' + row.points + '  ·  ' + translate(row.killLabel)).toUpperCase();
  }).join('     ');
  return { language, rows, text };
}
