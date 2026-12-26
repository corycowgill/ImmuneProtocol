import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { PATHOGENS } from '../dist/disease-guide.mjs';
import { LANGUAGES } from '../dist/i18n.mjs';
import { LEVEL_BOSSES } from '../dist/level-bosses.mjs';
import { NANOBOT } from '../dist/nanobot-boss.mjs';
import { ORGAN_MISSIONS } from '../dist/organs.mjs';
import { downfallReport, gradeReport, sentences } from '../dist/mission-report.mjs';
import { freshTally } from '../dist/score.mjs';

const lost = extra => downfallReport({ area: 'lungs', enemies: [], wave: 2, waves: 4, remaining: 5, ...extra });
const picture = src => existsSync(new URL('../dist/' + src.split('?')[0], import.meta.url));

test('every pathogen, boss and hazard a mission can be lost to has a name, a picture and advice', () => {
  for (const { type, name } of PATHOGENS) {
    const report = lost({ downfall: type });
    assert.equal(report.name, name);
    assert.ok(report.advice.length > 20 && report.advice.length < 135, type + ': ' + report.advice);
    assert.ok(picture(report.src), type);
  }
  for (const boss of [...Object.values(LEVEL_BOSSES), NANOBOT]) {
    const report = lost({ downfall: 'boss:' + boss.id });
    assert.deepEqual([report.name, report.advice], [boss.name, boss.hint]);
    assert.ok(picture(report.src), boss.id);
  }
  for (const [area, { hazard }] of Object.entries(ORGAN_MISSIONS)) {
    const report = lost({ area, downfall: 'hazard' });
    assert.deepEqual([report.name, report.advice, report.src], [hazard.name, hazard.instruction, undefined]);
  }
  // Nothing to name: the report keeps its plain sentence.
  for (const by of [null, undefined, 'hazard', 'something new', 'boss:unheard']) assert.equal(lost({ area: 'artery', downfall: by }), null);
});

test('the advice is the same sentence of the guide in every language', () => {
  for (const { id } of LANGUAGES.filter(language => language.id !== 'en')) {
    const { strings } = JSON.parse(readFileSync(new URL('../dist/locales/' + id + '.json', import.meta.url)));
    for (const { type, tactics } of PATHOGENS) assert.equal(sentences(strings[tactics]).length, sentences(tactics).length, id + ' ' + type);
  }
});

test('how close it was: the boss, the colonies, or what was left of the wave', () => {
  const close = extra => lost({ downfall: 'virus', ...extra }).close;
  assert.equal(close({}), '5 pathogens left in wave 2 of 4.');
  assert.equal(close({ remaining: 1 }), '1 pathogen left in wave 2 of 4.');
  assert.equal(close({ remaining: 0 }), '');
  assert.equal(close({ endless: true }), '', 'an endless wave has no end to be near');
  assert.equal(close({ enemies: [{ id: 9, boss: 'bloom', name: 'Mold Crown', health: 451, maxHealth: 3000 }] }), 'Mold Crown had 16% left.');
  assert.equal(close({ boss: { state: 'exposed', health: 300, maxHealth: 1000 } }), 'Mega Virus had 30% left.');
  assert.equal(close({ boss: { state: 'defeated', health: 0, maxHealth: 1000 } }), '5 pathogens left in wave 2 of 4.');
  assert.equal(close({ valve: { colonies: 4, colonyTotal: 12 } }), '4 of 12 colonies left.');
  assert.equal(lost({ downfall: 'virus' }).label, 'Suit lost to');
  assert.equal(lost({ downfall: 'virus', failedNode: { name: 'Left Alveoli' } }).label, 'Left Alveoli lost to');
});

test('a grade is told part by part, with advice until there is nothing to gain', () => {
  const sim = { area: 'lungs', clock: 345, player: { bestChain: 9 }, tally: { ...freshTally(), shots: 200, hits: 121, lowest: 44.6 } };
  const report = gradeReport(sim, false);
  assert.deepEqual(report.parts.map(part => part.value), ['44%', '5:45', '60%', '×9', '0']);
  assert.ok(report.tip);
  assert.equal(report.parts.at(-1).name, 'Retries');
  assert.equal(gradeReport({ ...sim, players: [{ bestChain: 9 }] }, true).parts.at(-1).name, 'Suits down');
  assert.equal(gradeReport({ ...sim, clock: 60, player: { bestChain: 99 }, tally: { ...freshTally(), shots: 9, hits: 9 } }, false).tip, null);
  assert.equal(gradeReport({ ...sim, tally: undefined }, true), null);
});
