// Plays every solo mission headlessly with two scripted strategies and reports win rates per difficulty.
//
//   npm run balance                                     every mission, difficulty and strategy
//   npm run balance -- --difficulty hard --trials 20 stomach colon
//   npm run balance -- --companion drone             bring the medic drone instead of the turret
//   npm run balance -- --hands average --player rover   a person's hands (stock, good, average or novice)
//   npm run balance -- --seed 7                      the same dice every time
//   npm run balance -- --boosts none                 never take a boost between waves (random is the default)
//   npm run balance -- --boosts lysozyme             hold that one from the start and take no other
//   npm run balance -- --tries 3                     after a loss, try again from the wave it was lost in, as the
//                                                    report offers; prints how many were won by each try
//   npm run balance -- --json                        one line of JSON per run, then the table
//
// Both strategies aim with the same imperfect, range-dependent accuracy and only engage within 40 m.
// The anchor guards whichever node is weakest and keeps shooting its target even when a Shellback
// soaks the shots. The rover runs to the node under the most pressure and drops targets its shots
// can't reach. Both seal gastric valves, reopen bronchi and shoot the Mega Virus cores when exposed.
// In the heart, both go and stand in front of an open valve to shoot the colonies through it.
// Either jumps when something low (a ridge) stops it.
// Some arenas favour one strategy over the other; a mission counts as winnable on a difficulty
// when either strategy wins it. The script exits with an error if one never is.
import { Simulation } from '../../dist/simulation.mjs';
import { CAMPAIGN_AREAS } from '../../dist/coop-protocol.mjs';
import { DIFFICULTIES, applyDifficulty } from '../../dist/difficulty.mjs';
import { BOOSTS } from '../../dist/boosts.mjs';
import { loadoutWithCompanion, normalizeWeaponLoadout } from '../../dist/weapon-mods.mjs';
import { HANDS, distance, pickBoost, play as decide, setObstacles } from './bot-policy.mjs';

const STEP = 1 / 30;
const TIME_LIMIT = 2700;

function parse(argv) {
  const options = { difficulties: Object.keys(DIFFICULTIES), players: ['anchor', 'rover'], trials: 4, areas: [], companion: 'turret', hands: 'stock', seed: null, boosts: 'random', tries: 1, json: false };
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value === '--difficulty') options.difficulties = [argv[++index]];
    else if (value === '--player') options.players = [argv[++index]];
    else if (value === '--trials') options.trials = Number(argv[++index]);
    else if (value === '--companion') options.companion = argv[++index];
    else if (value === '--hands') options.hands = argv[++index];
    else if (value === '--seed') options.seed = Number(argv[++index]);
    else if (value === '--boosts') options.boosts = argv[++index];
    else if (value === '--tries') options.tries = Number(argv[++index]);
    else if (value === '--json') options.json = true;
    else options.areas.push(value);
  }
  if (!options.areas.length) options.areas = [...CAMPAIGN_AREAS];
  if (!Object.hasOwn(HANDS, options.hands)) throw new Error('--hands is one of ' + Object.keys(HANDS).join(', '));
  return options;
}

// With --seed, everything the game and the bot leave to chance (Math.random) is drawn from this instead,
// started afresh for every run from the seed, the mission and the trial.
function seeded(...parts) {
  let state = 2166136261;
  for (const char of parts.join(':')) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = state + 0x6d2b79f5 | 0;
    let mix = Math.imul(state ^ state >>> 15, 1 | state);
    mix = mix + Math.imul(mix ^ mix >>> 7, 61 | mix) ^ mix;
    return ((mix ^ mix >>> 14) >>> 0) / 4294967296;
  };
}

// BALANCE_WHY=1 totals where the suit's integrity went, per mission.
let why = null;
function play(area, difficulty, rover, trial) {
  if (options.seed != null) Math.random = seeded(options.seed, area, difficulty, rover, trial);
  let checkpoint = null;
  for (let attempt = 1; ; attempt++) {
    const result = attemptMission(area, difficulty, rover, trial, attempt, checkpoint);
    if (result.won || attempt >= options.tries) return { ...result, tries: attempt };
    checkpoint = result.checkpoint;
  }
}
function attemptMission(area, difficulty, rover, trial, attempt, checkpoint) {
  const weaponLoadout = loadoutWithCompanion(normalizeWeaponLoadout({}), options.companion);
  const fresh = new Simulation(area, { weaponLoadout });
  if (process.env.BALANCE_REPAIR) fresh.repairAmount = Number(process.env.BALANCE_REPAIR);
  const sim = applyDifficulty(fresh, difficulty);
  sim.start(checkpoint);
  if (held) { sim.boosts = [held]; sim.setWeaponLoadout(sim.weaponLoadout); }
  if (process.env.BALANCE_DRONE && sim.drone) {
    const [suitHeal, tissueHeal] = process.env.BALANCE_DRONE.split(',').map(Number);
    Object.assign(sim.drone.stats, { suitHeal, tissueHeal });
  }
  setObstacles(sim.obstacles);
  const memory = { misses: 0, blocked: new Map() };
  const hands = {}, choice = {}, boosts = [];
  let clock = 0;
  let peak = 0;
  let deployed = false;
  let lowest = 100;
  let last = { x: sim.player.x, z: sim.player.z, at: 0 };
  while ((sim.phase === 'combat' || sim.phase === 'intermission') && clock < TIME_LIMIT) {
    if (sim.extractionPending) {
      sim.chooseExtraction('extract');
      break;
    }
    const input = decide(sim, rover, memory, clock, STEP, HANDS[options.hands], hands, !process.env.BALANCE_NO_DODGE);
    const taken = options.boosts !== 'random' ? null : pickBoost(sim, choice, clock);
    if (taken) boosts.push(taken);
    // A turret goes down early; a drone just follows (the control would station it).
    if (!deployed && !sim.drone && sim.phase === 'combat' && clock > 3) input.deploy = deployed = true;
    // Barely moved for half a second while trying to: something low is in the way, so hop it.
    if (clock - last.at > .5) {
      const trying = Math.hypot(input.moveX ?? 0, input.moveZ ?? 0) > .5;
      if (trying && distance(last, sim.player) < .8) input.jump = true;
      last = { x: sim.player.x, z: sim.player.z, at: clock };
    }
    const before = sim.player.health;
    const kinds = why ? new Map(sim.enemies.map(enemy => [enemy.id, enemy.boss ? 'boss:' + enemy.boss : enemy.elite ? enemy.type + '*' : enemy.type])) : null;
    sim.step(STEP, input);
    clock += STEP;
    if (why) {
      // Where the suit's integrity went this step: each pathogen's damage events, the rest to the
      // organ hazard and anything else that does not raise one.
      const lost = Math.max(0, before - sim.player.health);
      let named = 0;
      for (const event of sim.events) {
        if (event.type !== 'damage' || event.target !== 'player') continue;
        const share = Math.min(lost - named, event.amount * (sim.player.health > 0 || lost ? 1 : 0));
        if (share <= 0) continue;
        const kind = kinds.get(event.id) ?? 'other';
        why.set(kind, (why.get(kind) ?? 0) + share);
        named += share;
      }
      if (lost - named > 1e-6) why.set('hazard/other', (why.get('hazard/other') ?? 0) + lost - named);
      // And what tore the tissue: each damage event against a node, by the pathogen behind it.
      for (const event of sim.events) {
        if (event.type !== 'damage' || event.target !== 'tissue') continue;
        const kind = 'tissue:' + (kinds.get(event.id) ?? 'other');
        why.set(kind, (why.get(kind) ?? 0) + event.amount);
      }
    }
    for (const event of sim.events) {
      if (event.type === 'shot') memory.misses = event.hit ? 0 : memory.misses + 1;
      if (event.type === 'guard' && event.stage === 'block') memory.misses++;
    }
    lowest = Math.min(lowest, ...sim.nodes.map(node => node.health));
    peak = Math.max(peak, sim.enemies.length);
  }
  if (process.env.BOT_DEBUG && sim.phase !== 'won' && clock >= TIME_LIMIT) console.log('  timeout state', JSON.stringify({ settling: sim.settling, gash: !!sim.gash, extraction: sim.extractionPending, intermission: sim.intermission, enemies: sim.enemies.map(e => e.boss ?? e.type), tissue: sim.tissue, player: [Math.round(sim.player.x), Math.round(sim.player.z)], near: !!sim.nearNode, nodes: sim.nodes.map(n => Math.round(n.health)) }));
  if (process.env.BOT_DEBUG && sim.phase !== 'won') console.log(area, difficulty, sim.phase, 'wave', sim.wave, 'failed', sim.failedNode?.name, 'hp', Math.round(sim.player.health), 't', Math.round(clock));
  const won = sim.phase === 'won';
  if (options.json) console.log(JSON.stringify({ area, difficulty, player: rover ? 'rover' : 'anchor', hands: options.hands, trial, attempt, won, minutes: +(clock / 60).toFixed(2),
    wave: sim.wave, lost: won ? '' : sim.failedNode?.name ?? (sim.phase === 'lost' ? 'suit' : 'time'), lowest: Math.round(lowest), kills: sim.kills, score: Math.round(sim.score), peak, boosts,
    chain: sim.player.bestChain, shots: sim.tally.shots, hits: sim.tally.hits, floor: +sim.tally.lowest.toFixed(1), clock: +(sim.tally.secured ?? sim.clock).toFixed(1) }));
  // The game offers the wave it was lost in, or the lungs' airway; a first wave starts the mission over.
  const saved = sim.checkpoint && (sim.checkpoint.wave > 1 || sim.checkpoint.stage === 'airway') ? sim.checkpoint : null;
  return { won, lowest, minutes: clock / 60, suitLost: sim.phase === 'lost' && !sim.failedNode, checkpoint: saved };
}

const options = parse(process.argv.slice(2));
// The one card every run holds from the start, or none.
const held = Object.hasOwn(BOOSTS, options.boosts) ? options.boosts : null;
if (!held && !['random', 'none'].includes(options.boosts)) throw new Error('--boosts is random, none or one of ' + Object.keys(BOOSTS).join(', '));
// BALANCE_REPAIR=11 or BALANCE_DRONE=1,1 try other sealer or drone numbers without editing the game.
if (process.env.BALANCE_REPAIR || process.env.BALANCE_DRONE) {
  console.log('Experimental numbers:', JSON.stringify({ repair: process.env.BALANCE_REPAIR, drone: process.env.BALANCE_DRONE }));
}
let suitLosses = 0;
let losses = 0;
const columns = options.difficulties.flatMap(difficulty => options.players.map(player => `${difficulty}/${player}`));
console.log(['mission'.padEnd(11), ...columns.map(column => column.padStart(15))].join(''));
const unwinnable = [];
for (const area of options.areas) {
  const cells = [];
  for (const difficulty of options.difficulties) {
    let winners = 0;
    for (const player of options.players) {
      let lowest = 0;
      const wonBy = Array(options.tries).fill(0);
      for (let trial = 0; trial < options.trials; trial++) {
        if (process.env.BALANCE_WHY) why ??= new Map();
        const result = play(area, difficulty, player === 'rover', trial);
        for (let attempt = result.tries; result.won && attempt <= options.tries; attempt++) wonBy[attempt - 1]++;
        losses += Number(!result.won);
        suitLosses += Number(result.suitLost);
        lowest += result.lowest / options.trials;
      }
      winners += wonBy.at(-1);
      cells.push(`${wonBy.join(' ')}/${options.trials} ${String(Math.round(lowest)).padStart(3)}%`.padStart(15));
    }
    if (!winners) unwinnable.push(`${area} on ${difficulty}`);
  }
  console.log([area.padEnd(11), ...cells].join(''));
  if (why) {
    // The suit damage each run took, by source, averaged over this mission's runs.
    const runs = options.trials * options.players.length * options.difficulties.length;
    for (const tissue of [false, true]) {
      const rows = [...why].filter(([kind]) => kind.startsWith('tissue:') === tissue);
      const total = rows.reduce((sum, [, value]) => sum + value, 0);
      console.log(`    ${tissue ? 'tissue' : 'suit'} damage per run ` + Math.round(total / runs) + ': ' + rows.sort((a, b) => b[1] - a[1]).slice(0, 7)
        .map(([kind, value]) => `${kind.replace('tissue:', '')} ${Math.round(100 * value / total)}%`).join(', '));
    }
    why = null;
  }
}
console.log('\nWins per trials, then the average of each run\'s lowest tissue node integrity.');
console.log(`Hands: ${options.hands}. Companion: ${options.companion}. Losses: ${losses}, ${suitLosses} of them to the suit failing.`);
if (unwinnable.length) {
  console.error('Never won: ' + unwinnable.join(', '));
  process.exitCode = 1;
}
