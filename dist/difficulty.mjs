// Solo difficulty modes. Medium is the tuned baseline; Easy and Hard scale it per mission when it starts.
// In online co-op the server applies the host's choice, except that Medium leaves the waves as written.

export const DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    name: 'Easy',
    summary: 'Learn the arenas. Fewer, weaker pathogens arrive more slowly and tissue holds out longer.',
    changes: [
      'One in three pathogens removed from each wave, the rest arriving 30% more slowly',
      'Pathogens and the Mega Virus have 25% less health',
      'Tissue takes 35% less damage, your suit 40% less (hazards included)',
      'Repair pulses restore 30% more tissue',
      'Place your auto-turret twice per mission, so you can move it once',
      'Slower pathogen reactions, less information sharing and at most four ordinary high-pressure attacks',
    ],
    enemyHealth: .75, tissueDamage: .65, suitDamage: .6, cadence: 1.3, drop: 3, extra: 0, repair: 1.3, turrets: 2,
  }),
  medium: Object.freeze({
    name: 'Medium',
    summary: 'The standard campaign balance. Every mission is tuned around this setting.',
    changes: [
      'Standard wave sizes and spawn timing',
      'Standard pathogen health and damage',
      'Standard tactical reactions and at most six ordinary high-pressure attacks',
      'One auto-turret placement per mission',
    ],
    enemyHealth: 1, tissueDamage: 1, suitDamage: 1, cadence: 1, drop: 0, extra: 0, repair: 1, turrets: 1,
  }),
  hard: Object.freeze({
    name: 'Hard',
    summary: 'For veterans. Bigger, tougher waves hit harder, and repairs are slower.',
    changes: [
      'More pathogens in most missions (half as many again in the first), and faster waves in some',
      'Pathogens and the Mega Virus have 15% more health',
      'Tissue and your suit take up to 20% more damage (hazards included)',
      'Repair pulses restore 15% less tissue',
      'Faster tactical reactions, stronger colony coordination and at most seven ordinary high-pressure attacks',
      'One auto-turret placement per mission',
    ],
    enemyHealth: 1.15, tissueDamage: 1.1, suitDamage: 1.15, cadence: .9, drop: 0, extra: 7, repair: .85, turrets: 1,
  }),
});

export const DEFAULT_DIFFICULTY = 'medium';

// Per-mission exceptions layered on a mode, checked with tools/balance/balance-bot.mjs. Three-node
// arenas already stretch one suit thin, so applyDifficulty never raises their tissue damage.
export const MISSION_TUNING = Object.freeze({
  // Medium is tuned with the balance bot (npm run balance) so the campaign climbs toward its finale:
  // the opening missions are the easiest, the middle ones no longer spike, and the finale is among
  // the hardest. Measured win rates are in tools/performance/difficulty-curve.txt.
  medium: Object.freeze({
    // The longest final wave in the campaign, three nodes far apart, and the Biofilm Colossus at
    // the end of it: the campaign's spike, eased to sit below the last missions.
    // Its nodes took six times the tissue damage of the cortex's, so its waves are also thinned.
    colon: Object.freeze({ cadence: 1.5, tissueDamage: .55, suitDamage: .85, drop: 5 }),
    // Pressure waves sweep the bend while the five-fold waves pile onto its nodes.
    intestines: Object.freeze({ cadence: 1.3, tissueDamage: .62, drop: 6 }),
    // Two nodes far apart. Faster swarmers and scenery that stops shots cost both arenas a suit's
    // margin, so what reaches the tissue tears it a little less.
    lungs: Object.freeze({ tissueDamage: .85 }),
    stomach: Object.freeze({ tissueDamage: .8 }),
    // The Screamer's pulses land now that it fights in the open; the rest of the ear eases for it.
    ear: Object.freeze({ tissueDamage: .9, suitDamage: .85 }),
    // The finale should be the hardest, not among the easiest: faster waves that hit tissue harder,
    // with a few more pathogens.
    brain: Object.freeze({ cadence: .75, tissueDamage: 1.1, enemyHealth: 1.15, extra: 5 }),
  }),
  hard: Object.freeze({
    // The drained basin already sends six flankers and two counterattacks into the final wave.
    // The opening arena's surges give a suit time to recover on Medium. Hard keeps more of its pathogens,
    // one more for every two, and leaves less than half the breath between their surges.
    artery: Object.freeze({ extra: 2, pause: .4 }),
    stomach: Object.freeze({ extra: 0, tissueDamage: 1, cadence: 1.15 }),
    // Pressure waves sweep the bend while the five-fold waves pile onto its nodes.
    intestines: Object.freeze({ extra: 0, tissueDamage: .78, cadence: 1.2, suitDamage: 1 }),
    // The Rogue Macrophage punishes a suit that is caught; Hard's extra suit damage made it a one-mistake fight.
    lymph: Object.freeze({ suitDamage: 1, extra: 0, tissueDamage: 1 }),
    // Three nodes more than fifty metres apart and a squeeze that sweeps the whole chamber.
    // Still harder than Medium (full waves, faster), but its tissue damage is eased so it can be won.
    colon: Object.freeze({ extra: 0, cadence: 1.35, suitDamage: 1, tissueDamage: .72 }),
    // The Screamer's pulse alone takes most of a suit.
    ear: Object.freeze({ suitDamage: .9, extra: 0, cadence: 1.1 }),
    // The finale is pushed on Medium, so Hard pushes it further rather than less.
    brain: Object.freeze({ extra: 4, enemyHealth: 1.2, cadence: .7, tissueDamage: 1.2 }),
  }),
});

// What a lone suit on a mission is spared on top of that, measured with a person's hands (--hands average
// and good) and boost cards. Endless keeps the numbers its records were set with, and a squad, which
// has two or three suits for the same waves, keeps the tuning above.
export const SOLO_RELIEF = Object.freeze({
  // Medium spares a suit more here than Easy spares it everywhere, so Easy goes further still.
  easy: Object.freeze({
    intestines: Object.freeze({ cadence: 1.5, tissueDamage: .45 }),
    colon: Object.freeze({ cadence: 1.7, tissueDamage: .45 }),
  }),
  medium: Object.freeze({
    stomach: Object.freeze({ tissueDamage: .75 }),
    intestines: Object.freeze({ tissueDamage: .56, suitDamage: .9 }),
    // The Rogue Macrophage has half again the health it had before boosts: this is for whoever takes none.
    lymph: Object.freeze({ tissueDamage: .9, suitDamage: .9 }),
    // Still the hardest mission, but one a person wins in two or three tries.
    brain: Object.freeze({ cadence: .78, tissueDamage: 1.05 }),
  }),
  hard: Object.freeze({
    lungs: Object.freeze({ cadence: 1.05, tissueDamage: .95, suitDamage: 1.05 }),
    stomach: Object.freeze({ cadence: 1.2, tissueDamage: .9, suitDamage: 1 }),
    // Three soldiers at once wear the suit down here long before the tissue gives.
    intestines: Object.freeze({ cadence: 1.35, tissueDamage: .64, suitDamage: .7 }),
    colon: Object.freeze({ cadence: 1.5, tissueDamage: .52, suitDamage: .9 }),
    brain: Object.freeze({ cadence: .78, tissueDamage: 1.1, suitDamage: .95 }),
  }),
});

// Endless in the artery plays the full, unbroken stream rather than the first mission's surges, so it
// keeps the tuning made for that stream.
export const ENDLESS_TUNING = Object.freeze({
  hard: Object.freeze({ artery: Object.freeze({ suitDamage: 1 }) }),
});

// Gap between a Hard reinforcement and the pathogen it follows in a Capillary Junction surge.
const EXTRA_ARRIVAL_GAP = .34;

export function normalizeDifficulty(id) {
  return Object.hasOwn(DIFFICULTIES, id) ? id : DEFAULT_DIFFICULTY;
}

const reinforcement = type => type === 'guard' ? 'virus' : type;

// Thins out (Easy) or reinforces (Hard) a spawn list, keeping each pathogen's lane letter with it.
function reshapeWave(wave, { cadence, drop, extra, pause }) {
  const species = [];
  let lanes = wave.lanes === undefined ? undefined : '';
  wave.species.forEach((type, index) => {
    const lane = wave.lanes?.[index];
    if (drop && index % drop === drop - 1) return;
    species.push(type);
    if (lanes !== undefined) lanes += lane;
    if (extra && index % extra === extra - 1) {
      species.push(reinforcement(type));
      if (lanes !== undefined) lanes += lane;
    }
  });
  return { ...wave, ...(pause === undefined ? {} : { pause }), cadence: wave.cadence * cadence, species, ...(lanes === undefined ? {} : { lanes }) };
}

// Capillary Junction waves are timed surges. The first pathogen of each surge carries its forecast,
// so it always stays; the rest are thinned or reinforced like any other wave.
function reshapeArrivals(wave, { cadence, drop, extra }) {
  const surges = wave.surges.map(surge => ({ ...surge, at: surge.at * cadence }));
  const arrivals = [];
  wave.arrivals.forEach((arrival, index) => {
    const surge = arrival.surge ? surges[wave.surges.indexOf(arrival.surge)] : null;
    const at = arrival.at * cadence;
    if (drop && !surge && index % drop === drop - 1) return;
    arrivals.push({ ...arrival, at, surge });
    if (extra && index % extra === extra - 1) {
      arrivals.push({ ...arrival, at: at + EXTRA_ARRIVAL_GAP * cadence, type: reinforcement(arrival.type), surge: null });
    }
  });
  arrivals.sort((a, b) => a.at - b.at);
  return { ...wave, arrivals, surges };
}

function reshapeMission(wave, level) {
  if (wave.boss) return wave;
  if (wave.arrivals) return reshapeArrivals(wave, level);
  // The heart's wave is its rooted colonies, one set per valve; only their health and damage scale.
  if (wave.species.every(type => type === 'colony')) return wave;
  return reshapeWave(wave, level);
}

// Applies a difficulty to a freshly constructed solo Simulation before it starts.
export function applyDifficulty(sim, id) {
  sim.difficulty = normalizeDifficulty(id);
  // Medium is the baseline and changes nothing, except in the missions that carry their own
  // Medium relief (MISSION_TUNING.medium), which used to be skipped here by mistake.
  if (sim.difficulty === DEFAULT_DIFFICULTY && !MISSION_TUNING.medium[sim.area] && !SOLO_RELIEF.medium[sim.area]) return sim;
  const tuning = (sim.endless && ENDLESS_TUNING[sim.difficulty]?.[sim.area]) || MISSION_TUNING[sim.difficulty]?.[sim.area];
  const relief = sim.endless || sim.players ? null : SOLO_RELIEF[sim.difficulty]?.[sim.area];
  const level = { ...DIFFICULTIES[sim.difficulty], ...tuning, ...relief };

  // Reshaped waves are cached so the Capillary Junction overtime wave, appended mid-mission,
  // gets the same treatment when it begins.
  const reshaped = new WeakMap();
  const outputs = new WeakSet();
  const shape = wave => {
    if (outputs.has(wave)) return wave;
    if (!reshaped.has(wave)) {
      const result = reshapeMission(wave, level);
      outputs.add(result);
      reshaped.set(wave, result);
    }
    return reshaped.get(wave);
  };
  const shapeMissions = () => {
    sim.missions = sim.missions.map(shape);
    sim.waves = sim.missions.length;
  };
  shapeMissions();
  const beginWave = sim.beginWave.bind(sim);
  sim.beginWave = () => {
    shapeMissions();
    return beginWave();
  };

  const tissueDamage = sim.nodes.length > 2 ? Math.min(1, level.tissueDamage) : level.tissueDamage;
  sim.repairAmount = Math.round(sim.repairAmount * level.repair);
  // The Mega Virus loses a fixed amount per hit, so its health scales through the hit size.
  sim.enemyHealthScale = level.enemyHealth;

  const createEnemy = sim.createEnemy.bind(sim);
  sim.createEnemy = (...args) => {
    const enemy = createEnemy(...args);
    enemy.health = enemy.maxHealth = Math.max(1, Math.round(enemy.maxHealth * level.enemyHealth));
    return enemy;
  };
  // Every tissue loss, including the Capillary Junction gash drain, goes through damageNode.
  const damageNode = sim.damageNode.bind(sim);
  sim.damageNode = (node, amount) => damageNode(node, amount * tissueDamage);
  const damageTarget = sim.damageTarget.bind(sim);
  sim.damageTarget = (enemy, target, amount, ...rest) =>
    damageTarget(enemy, target, target === 'player' ? amount * level.suitDamage : amount, ...rest);
  // A suit that brings the medic drone has no turret to place.
  const turrets = () => sim.companion === 'drone' ? 0 : level.turrets;
  const reset = sim.reset.bind(sim);
  sim.reset = () => {
    reset();
    sim.turretCharges = turrets();
  };
  sim.turretCharges = turrets();
  return sim;
}
