// The in-mission HUD: tissue node readouts, the wave and boss panels, objective-specific panels
// (valve, airway, gastric, junction), timed dangers, suit and ammo, the action prompt, the scoreboard,
// and the markers projected from the 3D world (nodes, gash, turret, nests, caches, bosses, inlets).
// It only reads the game (field-events.mjs and game.mjs change it) and writes plain data to
// hudFeed, which the canvas interface lays out and draws (ui-combat.mjs).
import { radarSnapshot } from './radar.mjs';
import { hudFeed, scoreSnapshot, keycap, hitMarks, LOW_SUIT } from './hud-feed.mjs';
import { callsign, language, translate } from './i18n.mjs';
import { grippedBy } from './grip-phage.mjs';
import './interface-setup.mjs';
import { JUNCTION_INLETS, RULES } from './simulation.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { drawWeaponHud, weaponName } from './arsenal-ui.mjs';
import { levelBossStatus } from './level-bosses.mjs';
import { ASSEMBLY, assembling } from './brain-boss.mjs';
import { compactHud, shortNodeName, importantNode, fieldTargets } from './hud-layout.mjs';
import { DANGER, LANE_COLORS, nodeColor } from './ui-theme.mjs';
import { clearSegment } from './ai-navigation.mjs';
import { session } from './session.mjs';
import { ABILITIES } from './abilities.mjs';
import { BOOSTS, BOOST_BREAK } from './boosts.mjs';
import { actionKey, padActionKey } from './keybinds.mjs';
import { byId, isTouch, pad, clamp, setText } from './dom.mjs';
import { missionName } from './mission-text.mjs';
import { SUITS } from './suits.mjs';
import { PATHOGENS } from './disease-guide.mjs';

// A pinged pathogen is named as the disease guide names it.
const PATHOGEN_NAMES = new Map(PATHOGENS.map(entry => [entry.type, entry.name]));

// The page keeps only the controls a menu or key acts on (supply buttons, turret, touch buttons).
// Writing an attribute the value it already has still queues a mutation record for the interface's
// observer, so these write only what changed.
function setHidden(element, hidden) {
  hidden = !!hidden;
  if (element.hidden !== hidden) element.hidden = hidden;
}
function setData(element, key, value) {
  const text = String(value);
  if (element.dataset[key] !== text) element.dataset[key] = text;
}
export const game = byId('game');
let compact = false, layoutKey = '';
function syncHudLayout() {
  const width = window.innerWidth, height = window.innerHeight;
  const key = `${width}:${height}:${isTouch}:${session.sim.nodes.length}:${!!session.sim.tutorial}`;
  if (key === layoutKey) return;
  layoutKey = key; compact = compactHud(width, height, isTouch);
  setData(game, 'hud', compact ? 'compact' : 'full');
}
// A phone shows the short form of a node's name in the player's language: "Arterial Core" is "Core",
// "Núcleo arterial" is "Arterial".
const shortNames = new Map();
function shortName(node, nodes) {
  const key = language() + session.sim.area + node.name;
  let name = shortNames.get(key);
  if (!name) {
    const named = nodes.map(entry => ({ name: translate(entry.name) }));
    shortNames.set(key, name = shortNodeName(named[nodes.indexOf(node)], named));
  }
  return name;
}
export const turretStatus = byId('turret-status');
const turretStatusValue = byId('turret-status-value');
export const touchTurret = byId('touch-turret');
export const junctionSupply = byId('junction-supply');
const junctionSupplyNote = byId('junction-supply-note');
export const supplyButtons = [...document.querySelectorAll('[data-junction-supply]')];
const supplyNames = supplyButtons.map(button => button.querySelector('span').textContent);
export const branches = { left: { name: 'AMBER' }, right: { name: 'TEAL' } };

let outroSecond = 0;

export const nodeHitUntil = new Map();

const seconds = value => Math.max(1, Math.ceil(value));

// How much of a countdown is left (0 to 1). The game only knows the time remaining, so the longest
// remaining time seen for each run of it is its full length.
const countdowns = new Map();
function drained(id, run, remaining) {
  let clock = countdowns.get(id);
  if (!clock) countdowns.set(id, clock = { run: null, full: 0 });
  if (clock.run !== run || remaining > clock.full) Object.assign(clock, { run, full: remaining });
  return clamp(remaining / Math.max(.01, clock.full), 0, 1);
}

function drawTraining() {
  const stage = session.sim.tutorial;
  if (!stage) hudFeed.training = null;
  else if (stage === 'observe') hudFeed.training = { title: 'Watch the tissue node', detail: 'A pathogen is approaching the membrane.' };
  else if (stage === 'intercept') hudFeed.training = { title: 'Shoot the attached pathogen',
    detail: session.usingGamepad ? 'Aim with the right stick and hold ' + padActionKey('fire') + '.'
      : isTouch ? 'Drag to aim and hold Fire.' : 'Aim at the attacker and fire.' };
  else hudFeed.training = { title: 'Seal the wound', detail: session.sim.nearTissue ? '' : 'Move to the tissue node to repair it.' };
}

// The valve whose wound is closest to the suit: the one the readout and prompts talk about.
function focusValve(valve) {
  const { player, nodes } = session.sim;
  let best = null;
  let distance = Infinity;
  for (const node of nodes) {
    const state = valve.valves?.[node.valveIndex];
    const gap = Math.hypot(node.x - player.x, node.z - player.z);
    if (state && gap < distance) {
      distance = gap;
      best = state;
    }
  }
  return best;
}

// A heart valve's state in a word: OPEN, OPENING, CLOSING or CLOSED.
function valveLabel(state) {
  if (state.phase !== 'open') return 'CLOSED';
  return state.exposed ? 'OPEN' : state.remaining > state.duration / 2 ? 'OPENING' : 'CLOSING';
}

function drawValve(valve) {
  const state = focusValve(valve), { wave } = hudFeed;
  if (!state) return;
  const adds = session.sim.enemies.filter(enemy => enemy.type !== 'colony').length;
  wave.mode = state.name.toUpperCase() + ' VALVE';
  wave.value = valveLabel(state);
  const left = Math.ceil(state.remaining);
  wave.threats = (state.phase === 'open' ? 'CLOSES IN ' + left + 's' : 'OPENS IN ' + left + 's') +
    (valve.open ? ' · ' + valve.open + ' OF 4 OPEN' : '');
  wave.fill = clamp(state.remaining / state.duration, 0, 1);
  wave.notes = [valve.colonyDefeated ? 'COLONIES NEUTRALIZED'
    : valve.colonies + ' / ' + valve.colonyTotal + ' COLONIES · ' + state.colonies + ' BEHIND THIS VALVE'];
  if (adds) wave.notes.push(adds + ' FLANK ' + (adds === 1 ? 'THREAT' : 'THREATS'));
}

// The boosts on offer take the same three buttons as the junction's support options, so its keys, the
// D-pad and touch choose them too. Returns whether there are any.
const BOOST_PULSE = .6;
function drawBoosts() {
  const { boostOffer: offer, boostTaken: taken, boostRemaining, boosts, clock } = session.sim;
  hudFeed.boosts = [...new Set(boosts ?? [])].filter(id => BOOSTS[id]?.special).map(id => ({ id, name: BOOSTS[id].name, icon: BOOSTS[id].icon, color: BOOSTS[id].color,
    rank: boosts.filter(held => held === id).length, pulse: clamp(1 - (clock - (hudFeed.boostPulses.get(id) ?? -Infinity)) / BOOST_PULSE, 0, 1) }));
  // Cards from a newer server that this build does not know are left out.
  const cards = offer?.every(id => BOOSTS[id]) ? offer.map(id => BOOSTS[id]) : null;
  hudFeed.boost = cards?.length ? { cards, taken: taken != null, left: clamp(boostRemaining / BOOST_BREAK.open, 0, 1) } : null;
  if (!hudFeed.boost) return false;
  supplyButtons.forEach((button, i) => {
    const card = cards[i];
    setHidden(button, !card);
    if (!card) return;
    setText(button.querySelector('span'), card.name);
    const pressed = String(taken === offer[i]);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    const disabled = taken != null && taken !== offer[i];
    if (button.disabled !== disabled) button.disabled = disabled;
  });
  setText(junctionSupplyNote, 'Lasts until the mission ends.');
  hudFeed.forecast = null;
  setHidden(junctionSupply, false);
  return true;
}

// The junction's supply choice between waves, and what the next wave brings.
export function drawJunctionStatus() {
  if (drawBoosts()) return;
  const { area, phase, settling, junctionForecast: forecast } = session.sim;
  const planning = area === 'junction' && phase === 'intermission' && !settling && !!forecast;
  setHidden(junctionSupply, !planning);
  hudFeed.forecast = planning ? { name: 'NEXT WAVE · ' + forecast.name, plan: forecast.surges.slice(0, 2).map(group =>
    translate(group.branch === 'left' ? 'Amber' : 'Teal') + ': ' + translate(group.threat)).join('  →  ') } : null;
  if (!planning) return;
  const choice = session.sim.junctionSupply;
  for (const [i, button] of supplyButtons.entries()) {
    const option = button.dataset.junctionSupply;
    setHidden(button, false);
    setText(button.querySelector('span'), supplyNames[i]);
    const pressed = String(option === choice);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    const disabled = session.sim.junctionSupplyLocked;
    if (button.disabled !== disabled) button.disabled = disabled;
  }
  let note = 'Choose one support option.';
  if (choice === 'ammo') note = 'Magazines will be loaded at the start of the next wave.';
  else if (choice) note = branches[choice].name + ' inlet reinforcement selected.';
  setText(junctionSupplyNote, note);
}

function nodeStatus(node) {
  if (node.health <= 0) return 'FAILED';
  if (session.sim.gash?.nodeId === node.id) return 'GASH';
  if (node.underAttack || nodeHitUntil.get(node.id) > session.sim.clock) return 'UNDER ATTACK';
  if (session.sim.repairTarget === node) return 'REPAIRING';
  if (node.health <= 32) return 'CRITICAL';
  if (session.restoredNode?.id === node.id && session.restoredNode.until > session.sim.clock && node.health === 100) return 'RESTORED';
  return '';
}
const DANGERS = new Set(['FAILED', 'GASH', 'UNDER ATTACK', 'CRITICAL']);
const inDanger = state => DANGERS.has(state);

// Shown between the last kill of a wave and the break after it, or the mission report.
function drawWaveOutro() {
  const { outro, phase, valve, airway, wave } = session.sim;
  if (!outro || (phase !== 'combat' && !valve && !airway)) {
    outroSecond = 0;
    hudFeed.outro = null;
    return;
  }
  const count = seconds(outro.remaining), final = outro.final || !!valve || !!airway;
  // A boss that fell last has the first half of the countdown (field-events.mjs startCountdown).
  hudFeed.outro = hudFeed.banner?.fall && outro.remaining > outro.duration / 2 ? null : {
    title: final ? 'AREA SECURED' : 'WAVE ' + pad(wave) + ' CLEARED',
    detail: final ? 'Mission report in' : 'Regroup in',
    seconds: count, fraction: clamp(outro.remaining / outro.duration, 0, 1), tone: 'good',
  };
  if (count !== outroSecond) {
    if (outroSecond) session.audio.play({ type: 'outroTick', final });
    outroSecond = count;
  }
}

function drawNodes() {
  const { nodes, tutorial, area } = session.sim, list = hudFeed.nodes;
  list.length = tutorial ? 1 : nodes.length;
  for (let index = 0; index < list.length; index++) {
    const node = nodes[index], view = list[index] ??= {}, state = nodeStatus(node);
    view.name = compact ? shortName(node, nodes) : node.name;
    view.value = Math.ceil(node.health);
    view.state = state;
    view.tone = inDanger(state) ? 'danger' : state ? 'good' : '';
    view.critical = node.health <= 32;
    view.color = nodeColor(area, index);
  }
}

// The suit's throwables and how soon its dash and bash are ready.
// The other suits still in the match.
const allies = sim => session.onlineRun ? (sim.players ?? []).filter(player => player.id !== sim.player.id && player.linked !== false) : [];
const allyColor = ally => SUITS[ally.suit]?.accent ?? '#b2e8ff';
const allyName = ally => callsign(ally.name) || 'Teammate';
function drawSquad() {
  hudFeed.squad = allies(session.sim).map(ally => ({ id: ally.id, name: allyName(ally), health: ally.downed ? 0 : Math.ceil(ally.health),
    downed: !!ally.downed, revived: ally.downed ? ally.reviveProgress ?? 0 : 0, color: allyColor(ally) }));
}

function drawAbilities() {
  const state = session.sim.ability;
  if (!state || session.sim.tutorial) { hudFeed.abilities = null; return; }
  const view = hudFeed.abilities ??= { keys: [] };
  view.grenades = state.grenades;
  view.stuns = state.stuns;
  view.dash = 1 - state.dashCooldown / ABILITIES.dash.cooldown;
  view.bash = 1 - state.meleeCooldown / ABILITIES.melee.cooldown;
  ['grenade', 'stun', 'dash', 'melee'].forEach((action, i) => { view.keys[i] = session.usingGamepad ? padActionKey(action) : isTouch ? '' : actionKey(action); });
}

export function drawTurretHud() {
  setHidden(turretStatus, !!session.sim.tutorial);
  const drone = session.sim.drone;
  if (drone) {
    // The medic drone shares the turret's readout and control: what it is doing, and Station / Recall.
    setHidden(touchTurret, !!session.sim.tutorial);
    touchTurret.disabled = false;
    const mode = drone.jammed ? 'jammed' : drone.targetKind ? 'engaging' : 'online';
    setData(turretStatus, 'state', mode);
    setData(touchTurret, 'state', mode);
    setText(touchTurret, drone.mode === 'station' ? 'Recall' : 'Station');
    setData(touchTurret, 'icon', drone.mode === 'station' ? 'recall' : 'station');
    const where = drone.mode === 'station' ? 'STATIONED' : 'FOLLOWING';
    setText(turretStatusValue, drone.jammed ? 'DRONE JAMMED' : drone.targetKind === 'suit' ? 'DRONE MENDING SUIT'
      : drone.targetKind === 'node' ? 'DRONE MENDING TISSUE' : 'DRONE ' + where);
    return;
  }
  const turret = session.sim.turret;
  const ready = !turret && session.sim.turretCharges > 0 && !session.sim.tutorial;
  setHidden(touchTurret, !!session.sim.tutorial);
  touchTurret.disabled = !ready && !turret;
  const state = ready ? (session.sim.turretPlacement ? 'ready' : 'blocked') : turret?.carried ? 'moving' :
    turret?.jammed ? 'jammed' : turret?.targetId == null ? 'online' : 'engaging';
  setData(turretStatus, 'state', state);
  setData(touchTurret, 'state', state);
  setText(touchTurret, compact && turret ? state === 'jammed' ? 'Jammed' : 'Move' : 'Turret');
  // The touch button draws an icon for what a tap does, not the word (ui-renderer.mjs touchIcon).
  setData(touchTurret, 'icon', compact && turret ? state === 'jammed' ? 'jammed' : 'move' : 'turret');
  setText(turretStatusValue, {
    online: 'TURRET ONLINE', engaging: 'TURRET ENGAGING', jammed: 'TURRET JAMMED', moving: 'MOVING TURRET',
    ready: 'TURRET READY', blocked: 'FIND CLEAR GROUND',
  }[state]);
}

// Timed dangers, most urgent first: the organ's own hazard and the junction's next surge.
function drawThreats() {
  const { organ, boss, phase, junctionSurge: surge, area, boostOffer, lull } = session.sim, list = hudFeed.threats = [];
  // Their clocks wait while there is a boost to choose, and the panel needs the room.
  if (boostOffer) return;
  if (organ && boss?.state !== 'defeated' && (phase === 'combat' || phase === 'intermission')) {
    // During the lull it counts down to the hazard itself, through its warning.
    const quiet = organ.phase === 'recovery', lead = quiet && !boss ? ORGAN_MISSIONS[area].hazard.warning : 0;
    const left = organ.remaining + lead;
    list.push({ id: 'hazard', label: organ.label, detail: organ.detail, seconds: boss ? null : seconds(left),
      fraction: boss ? 1 : drained('hazard', organ.phase, left), color: organ.phase === 'active' ? DANGER : '#ffca96', quiet, urgent: organ.phase === 'warning' && !boss && left <= 3 });
  }
  if (surge) list.push({ id: 'surge', label: surge.nodeName, detail: surge.threat, seconds: seconds(surge.remaining),
    fraction: drained('surge', surge.at + surge.branch, surge.remaining), color: LANE_COLORS[surge.branch], quiet: surge.remaining > 8, urgent: surge.remaining <= 3 });
  // The breath between two surges of the first mission, which is the time to reload and repair.
  if (lull != null) list.push({ id: 'lull', label: 'Next surge', detail: 'Reload and repair', seconds: seconds(lull), fraction: drained('lull', session.sim.wave, lull), color: '#ffca96', quiet: true, urgent: false });
  if (list.length > 1) list.sort((a, b) => a.quiet - b.quiet);
}

// What the "shielded" cue says: which weak point to shoot instead.
function shieldedHint() {
  const status = levelBossStatus(session.sim);
  const kind = status?.targets?.[0]?.kind;
  if (kind === 'pylon') return session.shieldedBy === 'shield' ? 'Shielded · shoot the pylons' : 'Armoured · shoot the pylons';
  return kind === 'brain' ? 'Armoured · shoot the brain' : 'Shielded';
}

// Whether the Mega Virus's successor in the finale has had the bar.
let succeeded = false;
function bossPanel() {
  // In the finale the Mega Virus stays as sim.boss once it is down; the Mega Nano Bot that
  // follows it takes over the bar, and gives it back to nobody.
  const levelBoss = levelBossStatus(session.sim), virusDown = session.sim.boss?.state === 'defeated';
  if (!virusDown) succeeded = false;
  else if (levelBoss) succeeded = true;
  else if (succeeded) return null;
  const boss = session.sim.boss && !(levelBoss && virusDown) ? session.sim.boss : null;
  if (levelBoss && !boss) {
    // The same bar serves every level boss: its name and health. What it is doing shows only in
    // the boss itself, except for a boss with weak points, which says where to shoot.
    const says = levelBoss.instruction;
    return { kind: 'boss', title: levelBoss.name, health: Math.ceil(levelBoss.health * 100 / levelBoss.maxHealth),
      phase: says ? levelBoss.phase : 0, phases: says ? levelBoss.phaseCount : 0, state: says ? levelBoss.state : 'warning',
      status: says || '', detail: '', seconds: says && levelBoss.remaining > 0 ? seconds(levelBoss.remaining) : null };
  }
  if (!boss) return null;
  const { state, phase, health, maxHealth, weakPoint } = boss;
  const [status, detail] = {
    sealed: ['Shell sealed', 'Clear the swarm or repair'],
    warning: ['Core pulsing', weakPoint?.label + ' opens next'],
    exposed: ['Core exposed', 'Shoot the ' + weakPoint?.label?.toLowerCase()],
    defeated: ['Mega Virus down', session.sim.enemies.length ? 'Clear surviving pathogens' : 'Both tissue nodes secure'],
  }[state];
  // Its bar fills as it puts itself together.
  const whole = clamp((assembling(boss) - ASSEMBLY.left) / (ASSEMBLY.whole - ASSEMBLY.left), 0, 1);
  return { kind: 'boss', title: 'Mega Virus', health: Math.ceil(health * whole * 100 / maxHealth), phase, phases: 3, state,
    status, detail, seconds: state === 'defeated' ? null : seconds(boss.remaining) };
}

function airwayPanel() {
  const airway = session.sim.airway;
  if (!airway) return null;
  const { state, remaining, duration, ports, minimumIntegrity, incoming } = airway;
  const holding = state === 'holding';
  const secured = state === 'secured';
  const target = incoming?.names.length === 1 ? incoming.names[0] : 'Both bronchi';
  const detail = secured ? 'Clear remaining pathogens' : holding ?
    'Keep both nodes at ' + minimumIntegrity + '% or higher' : 'Repair each blocked bronchus';
  return {
    kind: 'airway', title: 'Airway recovery',
    status: secured ? 'Airflow restored' : holding ? 'Maintain both airways' : 'Reopen both bronchi',
    detail: incoming ? 'Attack on ' + target.toLowerCase() + ' in ' + seconds(incoming.remaining) + 's' : detail,
    seconds: holding ? seconds(remaining) : null,
    hold: state === 'reopen' ? null : secured ? 100 : Math.floor(100 * (1 - remaining / duration)),
    rows: ports.map(({ name, nodeId, open, progress }) => ({ name, value: open ? 100 : Math.floor(progress * 100),
      state: open ? 'Open' : progress > 0 ? 'Blocked · ' + Math.floor(progress * 100) + '% cleared' : 'Blocked',
      tone: open ? 'good' : session.sim.repairTarget?.id === nodeId ? 'work' : 'danger' })),
  };
}

function currentGastricValve() {
  const gastric = session.sim.gastric;
  return gastric?.stage === 'intake' || gastric?.stage === 'drain' ? gastric[gastric.stage] : null;
}

function gastricProgress(valve) {
  const partial = session.sim.repairTarget === valve ? session.sim.repairProgress * session.sim.repairAmount / session.sim.gastric.sealPoints : 0;
  return valve.progress >= 1 ? 100 : Math.min(99, Math.floor((valve.progress + partial) * 100));
}

function gastricPanel() {
  const gastric = session.sim.gastric;
  if (!gastric || gastric.stage === 'flooded') return null;
  const { stage, remaining, flankRemaining, incoming } = gastric;
  const target = currentGastricValve();
  const notes = {
    intake: ['Close the intake', 'Head to the west bank', 'Acid in the central basin'],
    drain: ['Open the drain', 'Cross to the east bank', 'Acid rerouted to the drain channel'],
    draining: ['Basin draining', 'Watch the lower passage', 'Acid level falling'],
    drained: ['Lower passage open', 'Defend both tissue nodes', 'Basin drained'],
  }[stage];
  const imminent = stage === 'drained' && flankRemaining > 0;
  const timer = stage === 'draining' ? remaining : imminent ? flankRemaining : incoming?.remaining;
  return {
    kind: 'gastric', title: 'Basin drainage', note: notes[2], status: notes[0],
    detail: imminent ? 'Flank attack from the lower passage' : incoming ? 'Attack on ' + incoming.name : notes[1],
    seconds: timer > 0 ? Math.ceil(timer) : null, hold: null,
    rows: ['intake', 'drain'].map(id => {
      const valve = gastric[id], done = valve.progress >= 1, active = valve === target, working = active && session.sim.repairTarget === valve;
      return { name: id === 'intake' ? 'Intake valve' : 'Drain valve', value: gastricProgress(valve),
        state: done ? (id === 'intake' ? 'Closed' : 'Open') : working ? 'Working' : active ? 'Ready' : 'Locked',
        tone: done ? 'good' : active ? 'work' : 'idle' };
    }),
  };
}

// Clears what the HUD remembers between frames, for a fresh mission.
export function resetHud() {
  succeeded = false;
  hudFeed.bannersNext.length = 0;
  Object.assign(hudFeed, { score: null, banner: null, outro: null, prompt: null, special: null, training: null, hint: null, forecast: null, boost: null });
  hudFeed.boostPulses.clear();
  hudFeed.hits.length = 0;
  Object.assign(hudFeed.run, { count: 0, points: 0, left: 0, pop: 0 });
  outroSecond = 0;
  nodeHitUntil.clear();
  countdowns.clear();
}

// Mission points and kills per player, with the campaign total so far beside them in co-op.
export function drawPlayerScores(results, complete) {
  const section = byId('result-players');
  setHidden(section, !session.onlineRun);
  if (!session.onlineRun) return;
  const totals = new Map();
  for (const result of results) {
    for (const player of result.players ?? []) {
      const total = totals.get(player.id) ?? { name: player.name, score: 0, kills: 0 };
      total.score += player.score ?? 0;
      total.kills += player.kills ?? 0;
      totals.set(player.id, total);
    }
  }
  setText(byId('result-players-title'), complete ? 'Campaign score by player' : 'Score by player');
  setText(byId('result-players-caption'), complete ? results.length + ' missions' : missionName(session.sim.area));
  const squad = complete ? [...totals].map(([id, total]) => ({ id, ...total })) : session.sim.players ?? [];
  const ranked = [...squad].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  byId('result-player-list').replaceChildren(...ranked.map(player => {
    const row = document.createElement('div');
    const name = document.createElement('dt');
    const score = document.createElement('dd');
    const kills = player.kills ?? 0;
    name.textContent = (callsign(player.name) || 'Player') + (player.id === session.sim.player.id ? ' ' + translate('(you)') : '');
    const detail = document.createElement('small');
    detail.className = 'campaign-node-detail';
    const campaignTotal = totals.get(player.id);
    // Whole phrases per count, so each language can translate them.
    detail.textContent = (kills === 1 ? '1 pathogen neutralized' : kills + ' pathogens neutralized') +
      (!complete && player.bestChain > 1 ? ' · Best chain ×' + player.bestChain : '') +
      (!complete && campaignTotal && results.length > 1 ? ' · Campaign ' + Math.round(campaignTotal.score).toLocaleString() : '');
    name.append(detail);
    score.textContent = Math.round(player.score ?? 0).toLocaleString();
    row.append(name, score);
    return row;
  }));
}

export function drawHud() {
  syncHudLayout();
  const { sim } = session, { player } = sim;
  hudFeed.still = !!session.reduceMotion;
  // The motion tracker goes to the canvas HUD as data (hud-feed.mjs), not through the page.
  const radar = radarSnapshot(sim, { reduceMotion: session.reduceMotion });
  const camera = session.world?.camera;
  if (radar && camera) radar.fov = 2 * Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect);
  if (radar) radar.area = sim.area;
  hudFeed.radar = radar;
  // A Grip Phage on the visor: the prompt names the suit's own bash control.
  const held = player && grippedBy(sim, player);
  hudFeed.grip = held ? { key: session.usingGamepad ? padActionKey('melee') : isTouch ? null : actionKey('melee') } : null;
  hudFeed.shielded = session.shieldedTimer > 0 ? { text: shieldedHint() } : null;
  hudFeed.suit.value = Math.ceil(player.health);
  hudFeed.suit.critical = hudFeed.suit.value <= LOW_SUIT;
  hudFeed.score = scoreSnapshot(hudFeed.score, sim, session.onlineRun, language(), translate);
  drawNodes();
  drawSquad();
  drawWaveOutro();
  drawTurretHud();
  drawAbilities();
  drawThreats();
  hudFeed.special = bossPanel() ?? airwayPanel() ?? gastricPanel();
  drawAmmo();
  drawWave();
  drawPrompt();
  drawTraining();
  drawJunctionStatus();
}

function drawAmmo() {
  const { sim } = session, { player } = sim, view = hudFeed.ammo;
  view.label = sim.repairing ? 'TISSUE SEALER' : sim.switching > 0 ? 'DRAWING ' + weaponName(sim) : weaponName(sim);
  view.count = player.ammo;
  view.size = sim.magazineSize || 0;
  view.hidden = !!sim.repairing;
  view.state = sim.repairing ? 'ready' : sim.reloading > 0 ? 'reloading' : player.ammo === 0 ? 'empty'
    : player.ammo <= Math.ceil(sim.magazineSize / 5) ? 'low' : 'ready';
  view.message = view.state === 'ready' ? '' : compact ? { reloading: 'RELOAD', empty: 'EMPTY', low: 'LOW' }[view.state]
    : { reloading: 'RELOADING', empty: 'MAGAZINE EMPTY', low: 'MAGAZINE LOW' }[view.state];
  view.reload = view.state === 'reloading' ? Math.floor(sim.reloadProgress * 100) : 0;
  hudFeed.weaponKeys[0] = session.usingGamepad ? padActionKey('swap') : actionKey('primary');
  hudFeed.weaponKeys[1] = session.usingGamepad ? padActionKey('swap') : actionKey('secondary');
  hudFeed.swapOnly = session.usingGamepad;
  hudFeed.reloadKey = view.state === 'low' || view.state === 'empty'
    ? session.usingGamepad ? padActionKey('reload') : isTouch ? '' : actionKey('reload')
    : '';
}

function drawWave() {
  const { sim } = session, { wave, waves, remaining, phase, intermission, valve } = sim, view = hudFeed.wave;
  view.fill = null;
  view.notes = [];
  if (valve) { drawValve(valve); return; }
  // The junction's waves are named for how they attack.
  view.mode = sim.junctionWave && phase === 'combat' ? sim.junctionWave.name.toUpperCase()
    : sim.area === 'junction' || sim.organMission ? missionName(sim.area).toUpperCase() : 'INFECTION WAVE';
  view.value = pad(wave) + ' / ' + (sim.endless ? '∞' : pad(waves));
  const enemies = sim.enemies.length;
  let status = remaining + (remaining === 1 ? ' THREAT LEFT' : ' THREATS LEFT');
  if (sim.boss || sim.airway || currentGastricValve() || sim.gastric?.stage === 'draining') status = enemies ? enemies + (enemies === 1 ? ' PATHOGEN ACTIVE' : ' PATHOGENS ACTIVE') : '';
  else if (sim.tutorial) status = 'FIELD TRAINING';
  else if (sim.extractionPending) status = 'EXTRACTION READY';
  else if (phase === 'intermission') {
    status = sim.settling && sim.gash ? 'SEAL GASH TO EXTRACT'
      : sim.settling ? 'EXTRACT IN ' + Math.ceil(intermission) + 's' : 'NEXT WAVE IN ' + Math.ceil(intermission) + 's';
  }
  else if (remaining === 0 && sim.projectiles.length) status = 'SPORE SHOTS IN FLIGHT';
  else if (remaining > 0 && enemies === remaining && sim.enemies.every(enemy => enemy.nest)) status = remaining === 1 ? 'DESTROY THE BROOD NEST' : 'DESTROY THE BROOD NESTS';
  else if (sim.outro) status = 'AREA CLEAR';
  view.threats = status;
}

function drawPrompt() {
  const { sim } = session, { player, phase, tissue, valve, gash, revive, gastric } = sim;
  const nearby = sim.nearNode;
  const repairingNode = sim.repairTarget;
  const restoringHere = !!nearby && session.restoredNode?.id === nearby.id && session.restoredNode.until > sim.clock && nearby.health === 100;
  // Key names go in as keycaps and follow the player's own bindings.
  const press = action => keycap((session.usingGamepad ? padActionKey(action) : actionKey(action)).toUpperCase());
  const repairKey = isTouch && !session.usingGamepad ? 'HOLD REPAIR' : 'HOLD ' + press('repair');
  const blockedPort = sim.airway?.ports.find(port => port.nodeId === nearby?.id && !port.open);
  const nearValve = sim.nearGastricValve;
  const valveTarget = currentGastricValve();
  const workingValve = !!valveTarget && repairingNode === valveTarget;
  const repairing = sim.repairing && (!restoringHere || !!blockedPort || workingValve);
  let prompt = '', tone = '';
  const reviveProgress = player.downed ? player.reviveProgress ?? 0 : 0;
  // Downed: the Repair control calls the squad for help, and the view may be following a teammate.
  const callKey = isTouch && !session.usingGamepad ? 'TAP REPAIR' : 'PRESS ' + press('repair');
  const watching = session.world?.spectate && sim.players?.find(other => other.id === session.world.spectate);
  if (player.downed) prompt = reviveProgress > 0 ? 'BEING REVIVED · ' + Math.floor(reviveProgress * 100) + '%'
    : watching ? 'WATCHING ' + allyName(watching).toUpperCase() + ' · ' + callKey + ' TO CALL FOR HELP'
      : 'DOWN · ' + callKey + ' TO CALL FOR HELP';
  else if (revive) prompt = sim.repairing ? 'REVIVING ' + allyName(revive).toUpperCase() : repairKey + ' TO REVIVE ' + allyName(revive).toUpperCase();
  else if (repairing && gash && repairingNode === gash) prompt = 'SEALING GASH';
  else if (gash && sim.nearGash) {
    const sealed = Math.floor(100 * (1 - gash.sealRemaining / gash.sealRequired));
    prompt = repairKey + ' TO SEAL GASH' + (sealed ? ' · ' + sealed + '%' : '');
  }
  else if (gash && sim.settling) prompt = 'MOVE TO THE GASH TO SEAL IT';
  else if (workingValve || (valveTarget && nearValve === valveTarget)) {
    const intake = valveTarget === gastric.intake;
    prompt = repairing && workingValve
      ? (intake ? 'CLOSING INTAKE VALVE' : 'OPENING DRAIN VALVE')
      : repairKey + (intake ? ' TO CLOSE INTAKE VALVE' : ' TO OPEN DRAIN VALVE');
  }
  else if (blockedPort && sim.canRepair) prompt = repairing ?
    'REOPENING ' + blockedPort.name.toUpperCase() : repairKey + ' TO REOPEN ' + blockedPort.name.toUpperCase();
  else if (restoringHere) [prompt, tone] = [nearby.name.toUpperCase() + ' RESTORED · 100%', 'good'];
  // For one step after a gash closes, the suit is still repairing something that is gone.
  else if (repairing && repairingNode?.name) prompt = 'REPAIRING ' + repairingNode.name.toUpperCase();
  else if (sim.canRepair && nearby) prompt = repairKey + ' TO REPAIR ' + nearby.name.toUpperCase();
  else if (gastric?.stage === 'intake' && nearValve === gastric.drain) [prompt, tone] = ['CLOSE THE INTAKE FIRST', 'warn'];
  else if (sim.organ?.repairBlocked && nearby?.id === sim.organ.nodeId && nearby.health < 100) {
    [prompt, tone] = [nearby.name.toUpperCase() + ' REPAIRS BLOCKED DURING OVERLOAD', 'warn'];
  }
  else if (valve && nearby?.valveIndex != null && nearby.health < 100 && valve.valves[nearby.valveIndex].phase !== 'closed') {
    [prompt, tone] = ['REPAIR ' + nearby.name.toUpperCase() + ' WHEN THE VALVE CLOSES', 'warn'];
  }
  else if (valve && player.ammo > 0 && focusValve(valve)?.exposed && focusValve(valve).colonies > 0) prompt = 'SHOOT THE EXPOSED COLONIES';
  else if (sim.settling && tissue < 100) prompt = 'MOVE TO A DAMAGED NODE TO REPAIR';
  else if (player.ammo === 0 && !(sim.reloading > 0)) {
    // On touch the Reload button itself calls for a tap (ui-combat.mjs).
    if (session.usingGamepad || !isTouch) [prompt, tone] = ['PRESS ' + press('reload') + ' TO RELOAD', 'warn'];
  } else if (phase === 'intermission' && tissue < 100) prompt = 'MOVE TO A DAMAGED NODE TO REPAIR';
  let progress = null;
  if (reviveProgress || (repairing && revive)) progress = Math.floor(100 * (reviveProgress || sim.repairProgress));
  else if (repairing) {
    const sealing = repairingNode === gash && gash;
    const port = sim.airway?.ports.find(item => item.nodeId === repairingNode?.id && !item.open);
    progress = sealing ? Math.floor(100 * clamp((gash.sealRequired - gash.sealRemaining + sim.repairProgress * sim.repairAmount) / gash.sealRequired, 0, 1))
      : workingValve ? gastricProgress(valveTarget)
        : port ? Math.min(99, Math.floor(100 * (port.progress + sim.repairProgress * sim.repairAmount / sim.airway.sealPoints)))
          : Math.floor(sim.repairProgress * 100);
  }
  hudFeed.prompt = prompt ? { text: prompt, progress, tone } : null;
  hudFeed.call = isTouch && !session.usingGamepad ? player.ammo === 0 && !(sim.reloading > 0) && !sim.repairing ? 'reload' : sim.canRepair && !sim.repairing ? 'repair' : null : null;
}

// What a heart wound's marker says about its valve: open now, or how long until it opens.
function valveTimer(state) {
  if (state.colonies === 0) return 'Clear';
  return state.phase === 'open' ? 'Open ' + Math.ceil(state.remaining) + 's' : 'Opens ' + Math.ceil(state.remaining) + 's';
}

// Marker records are reused from frame to frame.
const markerPool = [];
let marked = 0;

// Queues one label for something in the world: where its pin falls on screen, which way it lies
// when it is out of view, and what stands in front of it. Where the label goes, and whether it is
// a pin in view or a tag at the screen edge, is decided in the layout, which knows the panels.
function mark(kind, id, target, height, name, note, { priority = 0, color, danger = false, pulse = false, quiet = false, pin = true, tag = true } = {}) {
  const { player } = session.sim, dx = target.x - player.x, dz = target.z - player.z;
  const point = session.world.project(target.x, height, target.z);
  const view = markerPool[marked] ??= {};
  marked++;
  const s = Math.sin(player.yaw), c = Math.cos(player.yaw);
  view.id = id; view.kind = kind; view.name = name; view.note = note;
  view.x = point.x; view.y = point.y; view.visible = point.visible;
  view.side = dx * c - dz * s; view.forward = -dx * s - dz * c;
  view.priority = priority; view.color = color; view.danger = danger; view.pulse = pulse; view.quiet = quiet;
  view.pin = pin; view.tag = tag;
  // A boss is named above its body or not at all: the bar at the top has its name as well.
  view.above = kind === 'boss';
  view.covered = pin && point.visible && covered(kind, target);
  return view;
}

// A pillar, or a boss that is not itself the target, stands between the suit and the marker.
const bossBlock = [[0, 0, 0]];
function covered(kind, target) {
  const { player, suitWalls, enemies } = session.sim;
  if (suitWalls?.length && !clearSegment(suitWalls, player, target)) return true;
  if (kind === 'boss' || kind === 'weak-point') return false;
  const boss = enemies.find(enemy => enemy.boss && !enemy.hidden);
  if (!boss) return false;
  bossBlock[0][0] = boss.x; bossBlock[0][1] = boss.z; bossBlock[0][2] = boss.radius ?? 2;
  return !clearSegment(bossBlock, player, target);
}

const metres = target => Math.round(Math.hypot(target.x - session.sim.player.x, target.z - session.sim.player.z));
const join = (...parts) => parts.filter(Boolean).join(' · ');

export function drawMarkers() {
  marked = 0;
  markNodes();
  markGash();
  markGastricValve();
  markField();
  markBossTargets();
  markSquad();
  markInlets();
  const { boss, turret } = session.sim;
  if (turret && metres(turret) >= 4) mark('turret', 'turret', turret, turret.y + 1.75, 'AUTO TURRET', metres(turret) + ' m', { priority: 5, color: LANE_COLORS.right, tag: false });
  const weakPoint = boss?.state === 'exposed' ? boss.weakPoint : null;
  if (weakPoint) mark('weak-point', 'core', weakPoint, weakPoint.y + weakPoint.radius + .24, weakPoint.label, '', { priority: 95, color: '#ff8ad8', tag: false });
  hudFeed.markers = markerPool.slice(0, marked).sort((a, b) => b.priority - a.priority);
}

function markNodes() {
  const { sim } = session;
  for (const [index, node] of sim.nodes.entries()) {
    if (index > 0 && sim.tutorial) break;
    if (sim.gash?.nodeId === node.id) continue;
    const valveState = node.valveIndex != null ? sim.valve?.valves[node.valveIndex] : null;
    const distance = metres(node), port = sim.airway?.ports[index], danger = inDanger(nodeStatus(node));
    if (distance <= RULES.repairRadius && !danger) continue;
    const important = importantNode(node, sim);
    mark('node', 'node' + index, node, node.y + (valveState ? .96 : 1.65), port?.name ?? (compact ? shortName(node, sim.nodes) : node.name),
      join(port && !port.open && 'Blocked', valveState && valveTimer(valveState), danger && Math.ceil(node.health) + '%', distance + ' m'), {
        priority: danger ? 101 - node.health / 100 : 50, color: danger ? DANGER : nodeColor(sim.area, index), danger, pulse: node.health <= 32,
        quiet: compact && !important, tag: !compact || important,
        // An open valve's marker steps aside so it does not sit over the colonies behind it.
        pin: !(distance < 26 && valveState?.exposed && valveState.colonies > 0),
      });
  }
}

function markGash() {
  const { gash, nearGash } = session.sim;
  if (gash && !nearGash) mark('gash', 'gash', gash, gash.y + 1.25, branches[gash.branch].name + ' GASH', metres(gash) + ' m', { priority: 98, color: DANGER, danger: true, pulse: true });
}

function markGastricValve() {
  const target = currentGastricValve();
  if (!target || session.sim.nearGastricValve === target) return;
  mark('gastric', 'gastric', target, target.y + 1.8, target === session.sim.gastric.intake ? 'Close intake' : 'Open drain', metres(target) + ' m', { priority: 90, color: '#ffd58a' });
}

// Teammates carry their name; one who is down is a call for help, with an arrow when out of view.
function markSquad() {
  for (const ally of allies(session.sim)) {
    // Within reach, the prompt names them.
    if (ally.downed && session.sim.revive?.id === ally.id) continue;
    const distance = metres(ally), floor = ally.feet ?? (ally.y ?? 1.25) - 1.25;
    mark('ally', 'ally' + ally.id, ally, floor + (ally.downed ? .95 : 2.2), allyName(ally), join(ally.downed && 'Down', distance + ' m'), {
      priority: ally.downed ? 97 : 45, color: ally.downed ? DANGER : allyColor(ally), danger: ally.downed, pulse: ally.downed, tag: ally.downed });
  }
}

// The Mega Nano Bot's weak points.
const TARGET_LABELS = { pylon: 'Pylon', brain: 'Shoot the brain' };
function markBossTargets() {
  const status = levelBossStatus(session.sim);
  const boss = status && session.sim.enemies.find(enemy => enemy.boss && enemy.name === status.name);
  const player = session.sim.player;
  for (const [index, target] of (status?.targets ?? []).entries()) {
    // A pylon on the far side of the hull is not marked through it.
    if (boss && target.kind === 'pylon' && (target.x - boss.x) * (player.x - boss.x) + (target.z - boss.z) * (player.z - boss.z) < -1) continue;
    mark('weak-point', target.kind + index, target, target.y + (target.kind === 'brain' ? .2 : .9), TARGET_LABELS[target.kind], '',
      { priority: 95, color: target.kind === 'brain' ? '#ff8ad8' : '#6fe8ff', tag: false });
  }
}

const INLET_LABELS = { left: 'AMBER INLET', right: 'TEAL INLET' };
function markInlets() {
  if (session.sim.area !== 'junction') return;
  for (const side of ['left', 'right']) {
    const inlet = JUNCTION_INLETS[side];
    mark('inlet', 'inlet-' + side, inlet, inlet.y + 1.8, INLET_LABELS[side], '', { priority: 10, color: LANE_COLORS[side], tag: false });
  }
}

// How far the Tapeworm's head stands over its place as it rears out of its hole (boss-motion.mjs).
const reared = enemy => enemy.boss === 'tapeworm' && enemy.arrival != null ? 4 * clamp((2.3 - enemy.arrival) / .5, 0, 1) : 0;
const FIELD_COLORS = { nest: '#ffa25a', boss: '#ff8fae', cache: '#9dffb8' };
// Bosses, brood nests, antibody caches and pings: marked in view, with an arrow at the screen edge
// otherwise, so they can be found from across the arena.
function markField() {
  const { sim } = session, targets = [];
  for (const enemy of sim.enemies) {
    if (enemy.nest) targets.push({ kind: 'nest', id: 'nest' + enemy.id, x: enemy.x, y: enemy.y + enemy.radius + .5, z: enemy.z, label: 'BROOD NEST', detail: Math.ceil(100 * enemy.health / enemy.maxHealth) + '%', priority: 60 });
    // Its health is on the bar at the top.
    else if (enemy.boss) targets.push({ kind: 'boss', id: 'boss' + enemy.id, x: enemy.x, y: enemy.y + enemy.radius + .8 + reared(enemy), z: enemy.z, label: enemy.name.toUpperCase(), detail: enemy.hidden ? 'burrowed' : '', priority: 80 });
  }
  for (const pickup of sim.pickups ?? []) {
    targets.push({ kind: 'cache', id: 'cache' + pickup.id, x: pickup.x, y: pickup.y + 1.1, z: pickup.z, label: 'ANTIBODY CACHE', detail: Math.ceil(pickup.remaining) + 's', priority: 40 });
  }
  // Co-op pings, in the colour of the suit that placed them. A pinged pathogen's marker rides on
  // the pathogen as it is drawn.
  for (const ping of sim.pings ?? []) {
    const enemy = ping.kind === 'enemy' ? sim.enemies.find(entry => entry.id === ping.enemyId) : null;
    const node = ping.kind === 'node' ? sim.nodes.find(entry => entry.id === ping.nodeId) : null;
    const at = enemy ?? ping;
    const label = enemy || ping.kind === 'enemy' ? (ping.enemyName || PATHOGEN_NAMES.get(ping.enemyType) || 'Enemy').toUpperCase()
      : node ? 'DEFEND ' + node.name.toUpperCase() : 'GO HERE';
    targets.push({ kind: 'ping', id: 'ping' + ping.id, x: at.x, y: (at.y ?? 0) + (enemy ? (enemy.radius ?? 1) + .7 : node ? 1.9 : 1.1), z: at.z, label,
      detail: ping.playerId === sim.player.id ? 'YOUR PING' : allyName(ping).toUpperCase(), color: SUITS[ping.suit]?.accent, priority: 75 });
  }
  for (const target of fieldTargets(targets, sim.player, compact)) {
    const distance = metres(target);
    mark(target.kind, target.id, target, target.y, target.label, join(target.detail, distance + ' m'), {
      priority: target.priority - distance / 1000, color: target.color ?? FIELD_COLORS[target.kind], quiet: compact && target.kind === 'cache' && distance > 14 });
  }
}

// The junction's inlets in the wave panel: how many pathogens came through each, and whether they
// are at the tissue yet.
export function drawBranches() {
  const { lanes } = hudFeed.wave;
  if (session.sim.area !== 'junction') { lanes.length = 0; return; }
  for (const [index, side] of ['left', 'right'].entries()) {
    const lane = lanes[index] ??= {};
    let count = 0;
    lane.hot = false;
    for (const enemy of session.sim.enemies) {
      if (enemy.branch !== side) continue;
      count++;
      lane.hot ||= !!enemy.attackingTissue;
    }
    lane.text = index ? 'TEAL ' + count : 'AMBER ' + count;
    lane.count = count;
    lane.color = LANE_COLORS[side];
    lane.held = session.sim.reinforcement?.branch === side;
  }
}

export function drawCombatFeedback(aiming) {
  const { sim } = session, { hit } = hudFeed;
  hudFeed.aiming = !!aiming;
  // Over the shoulder there is no sight to look through, so aiming keeps the crosshair.
  hudFeed.shoulder = !!session.world.thirdPerson;
  drawWeaponHud(sim, aiming, session.world.weaponPose.aim > .86);
  hit.strength = clamp(Math.max(session.hitTimer * 7, session.killTimer * 4), 0, 1);
  hit.kill = session.killTimer > 0 ? clamp(session.killTimer / .34, 0, 1) : 0;
  // How strongly the last hit colours the screen edges, scaled by Settings > Damage flash.
  hudFeed.flash = session.damageTimer * (session.reduceMotion ? .42 : 1.6) * (session.options?.['damage-flash'] ?? 1);
  hudFeed.hitMarks = hitMarks(hudFeed.hits, sim.player, sim.clock);
}
