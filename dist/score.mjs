// How a mission was played, beside the points it scored: the run of kills on the screen, what the
// report's grade is made of, and what it was that beat a squad. Plain data and rules with no page and
// no three.js; the Simulation keeps the counts, so a co-op server and a solo game grade alike.

// A kill this soon after the last one carries the run on.
export const CHAIN_SECONDS = 1.6;

// Counted while a mission runs: triggers pulled and how many of them hit, the lowest any node has
// been, suits lost, and when the mission could first have been left. It goes into checkpoints.
export const freshTally = () => ({ shots: 0, hits: 0, lowest: 100, downs: 0, from: 0, secured: null });
export function knownTally(saved) {
  const tally = freshTally();
  for (const key of Object.keys(tally)) if (Number.isFinite(saved?.[key])) tally[key] = Math.max(0, saved[key]);
  return tally;
}

// A kill the suit is credited with (never its turret's or drone's).
export function chainKill(suit, clock) {
  const chain = suit.chain ??= { count: 0, until: 0 };
  chain.count = clock <= chain.until ? chain.count + 1 : 1;
  chain.until = clock + CHAIN_SECONDS;
  suit.player.bestChain = Math.max(suit.player.bestChain ?? 0, chain.count);
  return chain.count;
}

// ---- what a lost mission was lost to

// Only the last seconds count: a rifleman who emptied into the suit just now, not what grazed it early on.
export const HARM_SECONDS = 10;
const culprit = (enemy, victim) => enemy === victim ? 'hazard' : enemy.boss ? 'boss:' + enemy.boss : enemy.segmentOf ? 'boss:tapeworm'
  : enemy.fragment ? 'splitter' : enemy.type;

// One hit on a suit (`node` null) or on a node, in the order they come.
export function noteHarm(ledger, enemy, { player = null, node = null, amount, clock }) {
  while (ledger.length && ledger[0].at < clock - HARM_SECONDS) ledger.shift();
  ledger.push({ at: clock, by: culprit(enemy, player), node: node?.id ?? null, amount });
}

// What did the most of the harm that ended the mission: a pathogen's type, 'boss:<id>', 'hazard' for the
// organ's own, or null where nothing struck (an open gash drains a node on its own).
export function causeOfLoss(ledger, nodeId, clock) {
  const sums = new Map();
  for (const { at, by, node, amount } of ledger) {
    if (node === nodeId && at >= clock - HARM_SECONDS) sums.set(by, (sums.get(by) ?? 0) + amount);
  }
  return [...sums].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// ---- the grade of a won mission

// What each part can give; together they make 100.
export const GRADE_PARTS = Object.freeze({ tissue: 30, time: 20, accuracy: 20, chain: 20, downs: 10 });
// The least a letter takes. Best first.
export const GRADE_LINES = Object.freeze([['S', 90], ['A', 75], ['B', 55], ['C', 0]]);
export const gradeLetter = points => GRADE_LINES.find(([, least]) => points >= least)[0];

// What a good run of each arena comes to: the tissue no node fell below (percent), its time (seconds)
// and its longest chain. Set from measured runs on Medium (tools/performance/difficulty-curve.txt), so
// that good hands reach an S in every arena and average ones seldom do. They are the same on every
// difficulty.
const PAR = Object.freeze({
  artery: [95, 415, 12], junction: [70, 120, 16], heart: [40, 245, 9], lungs: [60, 320, 15], stomach: [35, 265, 18],
  intestines: [30, 475, 20], colon: [25, 515, 23], lymph: [50, 395, 24], ear: [20, 325, 34], brain: [65, 290, 20],
});

// Time gives nothing once a mission takes this much longer than its par.
const SLOW = 1.1;
const share = (value, none, full) => Math.min(1, Math.max(0, (value - none) / (full - none)));

// Grades a finished mission from the Simulation, or a co-op client's view of it. In co-op it is the
// squad's grade: its tissue, its aim, its longest chain, its suits down. Null where the server was too
// old to send a tally.
export function gradeMission({ area, tally, clock, player, players }) {
  if (!tally || !PAR[area]) return null;
  const { shots, hits, lowest, downs, from, secured } = knownTally(tally), [kept, quick, long] = PAR[area];
  const seconds = (secured ?? clock) - from, accuracy = shots ? hits / shots : 0;
  const chain = Math.max(0, ...(players ?? [player]).map(suit => suit?.bestChain ?? 0));
  const given = {
    tissue: [lowest, share(lowest, 0, kept)],
    time: [seconds, share(seconds, quick * SLOW, quick)],
    accuracy: [accuracy, share(accuracy, .25, .65)],
    chain: [chain, share(chain, 3, long)],
    downs: [downs, share(downs, 3, 0)],
  };
  const parts = Object.entries(GRADE_PARTS).map(([id, most]) => ({ id, value: given[id][0], points: Math.round(most * given[id][1]), most }));
  const points = parts.reduce((sum, part) => sum + part.points, 0);
  // The part with the most still to give is the one worth advice. A clean sheet needs none.
  const open = parts.reduce((worst, part) => part.most - part.points > worst.most - worst.points ? part : worst);
  return { letter: gradeLetter(points), points, parts, improve: open.most > open.points ? open.id : null };
}

// The best grade in each arena at each difficulty: { artery: { medium: { letter, points } } }. Whatever
// cannot be read is left out, never guessed at.
export function parseGrades(raw, areas) {
  try {
    const saved = JSON.parse(raw ?? '{}'), grades = {};
    for (const area of areas) {
      for (const [difficulty, best] of Object.entries(saved?.[area] ?? {})) {
        if (!GRADE_LINES.some(([letter]) => letter === best?.letter) || !Number.isFinite(best.points)) continue;
        (grades[area] ??= {})[difficulty] = { letter: best.letter, points: Math.min(100, Math.max(0, Math.round(best.points))) };
      }
    }
    return grades;
  } catch {
    return {};
  }
}

// The records with this grade in them, whether it is the best yet, and the one it had to beat.
export function recordGrade(grades, { area, difficulty, letter, points }) {
  const previous = grades[area]?.[difficulty];
  if (previous && previous.points >= points) return { grades, best: false, previous };
  return { grades: { ...grades, [area]: { ...grades[area], [difficulty]: { letter, points } } }, best: true, previous };
}
