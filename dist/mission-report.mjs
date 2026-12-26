// The mission report's two verdicts: the grade of a won mission, with what each part of it gave and
// what would lift it, and what a lost one was lost to, how to beat that and how close it was. Both are
// plain data the canvas report draws (ui-bindings.mjs, ui-screens.mjs); the page keeps the words.
import { PATHOGENS } from './disease-guide.mjs';
import { LEVEL_BOSSES, levelBossStatus } from './level-bosses.mjs';
import { NANOBOT } from './nanobot-boss.mjs';
import { ORGAN_MISSIONS } from './organs.mjs';
import { versionQuery } from './asset-versions.mjs';
import { translate, verbatim } from './i18n.mjs';
import { gradeMission } from './score.mjs';

export const missionReport = { grade: null, downfall: null };

const NAMES = { tissue: 'Lowest tissue', time: 'Time', accuracy: 'Accuracy', chain: 'Best chain', downs: 'Retries' };
const TIPS = {
  tissue: 'Seal a node while its wound is small.',
  time: 'Meet pathogens where they come in, not at the tissue.',
  accuracy: 'Fire short bursts and aim down the sight.',
  chain: 'Let a group close in, then drop it without a pause.',
  downs: 'Finish it in one go.',
};
const percent = value => Math.floor(value) + '%';
const SHOWN = {
  tissue: percent, accuracy: value => percent(value * 100), chain: value => '×' + value, downs: String,
  time: value => Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0'),
};

// The grade of a won mission, in words.
export function gradeReport(sim, online) {
  const grade = gradeMission(sim);
  if (!grade) return null;
  const { letter, points, parts, improve } = grade;
  return { letter, points, note: '', tip: improve && TIPS[improve],
    parts: parts.map(({ id, value, points, most }) => ({ id, name: online && id === 'downs' ? 'Suits down' : NAMES[id], value: SHOWN[id](value), points, most })) };
}

// The guide says first what a pathogen does and then what beats it, a sentence each. Only the second is
// wanted here, but for these. Every translation keeps the sentences (server/mission-report.test.mjs).
const COUNSEL = { nanonaut: [0], colony: [0], 'rogue-bot': [0, 1], phage: [0, 1], filovirus: [0, 1] };
export const sentences = text => text.match(/[^.!?।。！？]+[.!?।。！？]*\s*/gu) ?? [text];
function counsel({ type, tactics }) {
  const said = sentences(translate(tactics));
  return verbatim((COUNSEL[type] ?? [1]).map(index => said[index] ?? '').join('').trim() || said.join(''));
}

const portrait = type => 'assets/enemies/portraits/' + type + '.webp' + versionQuery(type);
function culprit(by, area) {
  if (by?.startsWith('boss:')) {
    const design = [...Object.values(LEVEL_BOSSES), NANOBOT].find(boss => boss.id === by.slice(5));
    return design && { name: design.name, advice: design.hint, src: portrait(design.model) };
  }
  const hazard = by === 'hazard' && ORGAN_MISSIONS[area]?.hazard;
  if (hazard) return { name: hazard.name, advice: hazard.instruction };
  const entry = PATHOGENS.find(({ type }) => type === by);
  return entry && { name: entry.name, advice: counsel(entry), src: portrait(entry.type) };
}

// How much of the mission was left: the boss's health, or what still stood in the wave.
function closeness(sim) {
  const virus = sim.boss?.state !== 'defeated' && sim.boss;
  const boss = levelBossStatus(sim) ?? (virus && { ...virus, name: 'Mega Virus' });
  if (boss?.health > 0) return boss.name + ' had ' + Math.ceil(100 * boss.health / boss.maxHealth) + '% left.';
  if (sim.valve?.colonies) return sim.valve.colonies + ' of ' + sim.valve.colonyTotal + ' colonies left.';
  if (sim.endless || !(sim.remaining > 0)) return '';
  return sim.remaining === 1 ? '1 pathogen left in wave ' + sim.wave + ' of ' + sim.waves + '.'
    : sim.remaining + ' pathogens left in wave ' + sim.wave + ' of ' + sim.waves + '.';
}

export function downfallReport(sim) {
  const found = culprit(sim.downfall, sim.area);
  if (!found) return null;
  return { ...found, label: sim.failedNode ? sim.failedNode.name + ' lost to' : 'Suit lost to', close: closeness(sim) };
}
