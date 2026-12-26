import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { LANGUAGES, callsign, preferredLanguage, translate, upper, useLocale } from '../dist/i18n.mjs';
import { lines } from '../dist/ui-core.mjs';

const SAMPLE = {
  strings: {
    'Wave contained': 'Oleada contenida',
    'WAVE CONTAINED': 'OLEADA CONTENIDA',
    'Lymph Node': 'Ganglio linfático',
    'Start campaign': 'Iniciar campaña',
    'Reload and repair tissue.': 'Recarga y repara el tejido.',
    'Your suit failed.': 'Tu traje ha fallado.',
    'Endless': 'Sin fin',
  },
  templates: {
    'Mission {0} of {1}': 'Misión {0} de {1}',
    '{0} tissue failed under pathogen attack.': 'El tejido de {0} cayó ante los patógenos.',
    'Best: wave {0}': 'Récord: oleada {0}',
  },
};

test('English needs no table and passes everything through', () => {
  useLocale('en', null);
  assert.equal(translate('Start campaign'), 'Start campaign');
  assert.equal(translate(''), '');
  assert.equal(translate(null), null);
});

test('exact text, capitals, templates, separators and sentences', () => {
  useLocale('es', SAMPLE);
  assert.equal(translate('Start campaign'), 'Iniciar campaña');
  assert.equal(translate('  Start campaign '), '  Iniciar campaña ');
  // Upper-cased in code: an all-caps entry wins, otherwise the translation is capitalised.
  assert.equal(translate('WAVE CONTAINED'), 'OLEADA CONTENIDA');
  assert.equal(translate('LYMPH NODE'), 'GANGLIO LINFÁTICO');
  // Template slots are translated on their own.
  assert.equal(translate('Mission 8 of 10'), 'Misión 8 de 10');
  assert.equal(translate('Lymph Node tissue failed under pathogen attack.'), 'El tejido de Ganglio linfático cayó ante los patógenos.');
  assert.equal(translate('MISSION 3 OF 10'), 'MISIÓN 3 DE 10');
  assert.equal(translate('Endless · Best: wave 4'), 'Sin fin · Récord: oleada 4');
  assert.equal(translate('Your suit failed. Reload and repair tissue.'), 'Tu traje ha fallado. Recarga y repara el tejido.');
  // Unknown text stays English; translated text passed back in is left alone.
  assert.equal(translate('Unheard of phrase'), 'Unheard of phrase');
  assert.equal(translate('Iniciar campaña'), 'Iniciar campaña');
  assert.equal(translate(1234), '1234');
  useLocale('en', null);
});

test('a part of a list is found with its separator on it, as the code adds it', () => {
  useLocale('de', { strings: { 'SILVER': 'SILBER', 'Endless': 'Endlos' }, templates: { '· +{0} MORE': '· +{0} WEITERE', 'Best {0} ·': 'Rekord {0} ·' } });
  assert.equal(translate('SILVER  ·  +3 MORE'), 'SILBER  ·  +3 WEITERE');
  assert.equal(translate('Best 12 · Endless'), 'Rekord 12 · Endlos');
  assert.equal(translate('SILVER · +3 LESS'), 'SILBER · +3 LESS');
  useLocale('en', null);
});

test('a sentence round a known name is translated as a whole, not word by word', () => {
  useLocale('de', { strings: { 'Enter': 'Eingabe', 'Gastric Chamber': 'Magenkammer', 'close intake valve': 'Zulaufventil schließen' }, templates: { 'Enter {0}': '{0} betreten', '{0} valve': '{0}-Ventil' } });
  assert.equal(translate('Enter Gastric Chamber'), 'Magenkammer betreten');
  assert.equal(translate('ENTER GASTRIC CHAMBER'), 'MAGENKAMMER BETRETEN');
  assert.equal(translate('Enter'), 'Eingabe', 'the key on its own keeps its name');
  assert.equal(translate('Now close intake valve'), 'Now Zulaufventil schließen', 'a loose template still gives way to a longer phrase');
  useLocale('en', null);
});

test('Chinese wraps between characters; other scripts between words', () => {
  useLocale('zh', { strings: { 'Start campaign': '开始战役，从血液到大脑' }, templates: {} });
  const measure = text => [...text].length * 10;
  const wrapped = lines('Start campaign', 50, measure);
  assert.ok(wrapped.length > 1, 'it wraps without spaces');
  assert.equal(wrapped.join(''), '开始战役，从血液到大脑');
  assert.ok(wrapped.every(line => !line.startsWith('，')), 'punctuation stays with the character before it');
  useLocale('en', null);
  assert.deepEqual(lines('one two three', 70, measure), ['one two', 'three']);
});

test('the language list and the browser default', () => {
  assert.deepEqual(LANGUAGES.map(item => item.id), ['en', 'es', 'de', 'fr', 'zh', 'zh-TW', 'hi']);
  assert.equal(preferredLanguage(['de-AT', 'en-US']), 'de');
  assert.equal(preferredLanguage(['zh-CN']), 'zh');
  assert.equal(preferredLanguage(['zh-TW']), 'zh-TW');
  assert.equal(preferredLanguage(['zh-HK']), 'zh-TW');
  assert.equal(preferredLanguage(['zh-Hant-SG']), 'zh-TW');
  assert.equal(preferredLanguage(['zh-Hans-TW']), 'zh');
  assert.equal(preferredLanguage(['zh']), 'zh');
  assert.equal(preferredLanguage(['ja-JP']), 'en');
});

test('every shipped locale covers the catalog with matching slots', () => {
  const catalog = JSON.parse(readFileSync(new URL('../dist/locales/catalog.json', import.meta.url)));
  const slots = text => [...text.matchAll(/\{(\d+)\}/g)].map(match => match[1]).sort().join(',');
  for (const { id } of LANGUAGES.filter(item => item.id !== 'en')) {
    let data;
    try { data = JSON.parse(readFileSync(new URL('../dist/locales/' + id + '.json', import.meta.url))); } catch { continue; }
    for (const section of ['strings', 'templates']) {
      for (const english of Object.keys(catalog[section])) {
        const value = data[section]?.[english];
        assert.ok(typeof value === 'string' && value.trim(), `${id} translates ${english}`);
        assert.equal(slots(value), slots(english), `${id} keeps the slots of ${english}`);
      }
    }
  }
});

test('the game server serves the translation files', async () => {
  const { createServer } = await import('node:http');
  const { serveStatic } = await import('./static.mjs');
  const root = new URL('../dist/', import.meta.url).pathname;
  const server = createServer((request, response) => serveStatic(request, response, root, new URL(request.url, 'http://local')));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/locales/de.json`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.ok((await response.json()).strings['Start campaign']);
  } finally {
    server.close();
  }
});

test('a capitalised label run into a sentence, and verbatim text', async () => {
  const { verbatim } = await import('../dist/i18n.mjs');
  useLocale('es', { strings: { ASSAULT: 'ASALTO', 'Accurate automatic fire.': 'Fuego automático preciso.', Equipped: 'Equipado', IMMUNE: 'INMUNE' }, templates: {} });
  assert.equal(translate('ASSAULT Accurate automatic fire.'), 'ASALTO Fuego automático preciso.');
  assert.equal(translate('ASSAULT Accurate automatic fire. Equipped'), 'ASALTO Fuego automático preciso. Equipado');
  assert.equal(translate(verbatim('IMMUNE')), verbatim('IMMUNE'));
  useLocale('en', null);
});

test('a known phrase after a prefix built in code', () => {
  useLocale('de', { strings: { 'TO CLOSE INTAKE VALVE': 'UM DAS ZULAUFVENTIL ZU SCHLIESSEN', HOLD: 'HALTE' },
    templates: { 'HOLD {0}': 'HALTE {0}', '{0} VALVE': '{0}-KLAPPE' } });
  // The loose '{0} VALVE' template loses to the longer known phrase.
  assert.equal(translate('HOLD E TO CLOSE INTAKE VALVE'), 'HALTE E UM DAS ZULAUFVENTIL ZU SCHLIESSEN');
  assert.equal(translate('MITRAL VALVE'), 'MITRAL-KLAPPE');
  useLocale('en', null);
});

test('a template slot does not swallow a list of parts', () => {
  useLocale('de', { strings: { 'Armory opens in': 'Waffenkammer öffnet in' }, templates: { 'WAVE {0}': 'WELLE {0}', 'WAVE {0} CLEARED': 'WELLE {0} GESCHAFFT' } });
  assert.equal(translate('WAVE 01 CLEARED · 4 · Armory opens in'), 'WELLE 01 GESCHAFFT · 4 · Waffenkammer öffnet in');
  useLocale('en', null);
});

test('a named value ("Reload: R") translates by its name', () => {
  useLocale('fr', { strings: { 'Move forward': 'Avancer', 'press a key…': 'appuie sur une touche…' }, templates: {} });
  assert.equal(translate('Move forward: W'), 'Avancer\u00a0: W');
  assert.equal(translate('MOVE FORWARD: W'), 'AVANCER\u00a0: W');
  assert.equal(translate('Move forward: press a key…'), 'Avancer\u00a0: appuie sur une touche…');
  assert.equal(translate('Someone: W'), 'Someone: W');
  useLocale('en', null);
});

test('a callsign keeps its spelling and only the remark after it is translated', () => {
  useLocale('de', { strings: { '(you)': '(du)', Ready: 'Bereit' }, templates: {} });
  assert.equal(translate('Bertram (you)'), 'Bertram (du)');
  assert.equal(translate('Ready (you)'), 'Ready (du)');
  assert.equal(translate('Bertram (away)'), 'Bertram (away)');
  useLocale('en', null);
});

test('a callsign made of a word the game knows stays as typed, alone and inside a longer line', () => {
  useLocale('es', { strings: { Tiger: 'Tigre', 'BLUE VALVE': 'VÁLVULA AZUL' }, templates: { 'REVIVING {0}': 'REANIMANDO A {0}', '{0} VALVE': 'VÁLVULA {0}' } });
  const plain = text => text.replaceAll('\u2060', '');
  assert.equal(translate('Tiger'), 'Tigre', 'the weapon finish');
  assert.equal(plain(translate(callsign('Tiger'))), 'Tiger');
  assert.equal(plain(upper(callsign('Tiger'))), 'TIGER');
  assert.equal(plain(translate('REVIVING ' + callsign('Tiger').toUpperCase())), 'REANIMANDO A TIGER');
  assert.equal(plain(translate('REVIVING ' + callsign('Blue Valve').toUpperCase())), 'REANIMANDO A BLUE VALVE');
  assert.equal(callsign(undefined) || 'Teammate', 'Teammate');
  // A line that begins with one is translated round it.
  useLocale('es', { strings: { Tiger: 'Tigre', Moss: 'Musgo', 'IS RECONNECTING': 'SE ESTÁ RECONECTANDO' }, templates: { '{0} reconnecting · {1}s': '{0} reconectando · {1} s', '{0} IS RECONNECTING': '{0} SE ESTÁ RECONECTANDO', 'This removes {0}’s progress': 'Esto elimina el progreso de {0}' } });
  assert.equal(plain(translate(callsign('Tiger') + ' reconnecting · 23s')), 'Tiger reconectando · 23 s');
  assert.equal(plain(translate(callsign('Tiger') + ' / ' + callsign('Moss') + ' reconnecting · 23s')), 'Tiger / Moss reconectando · 23 s');
  assert.equal(plain(translate(callsign('Tiger').toUpperCase() + ' IS RECONNECTING')), 'TIGER SE ESTÁ RECONECTANDO');
  assert.equal(plain(translate('This removes ' + callsign('Tiger') + '’s progress')), 'Esto elimina el progreso de Tiger');
  // The names the game gives itself are in the player's language.
  useLocale('es', { strings: { Operator: 'Operador' }, templates: { 'Operator {0}': 'Operador {0}', '{0} reconnecting · {1}s': '{0} reconectando · {1} s' } });
  assert.equal(translate(callsign('Operator 2')), 'Operador 2');
  assert.equal(translate(callsign('Operator 2') + ' reconnecting · 23s'), 'Operador 2 reconectando · 23 s');
  useLocale('en', null);
});

test('the count over a category of achievements is told in every language', () => {
  const source = readFileSync(new URL('../dist/achievement-ui.mjs', import.meta.url), 'utf8');
  assert.match(source, /' of ' \+ items\.length \+ ' unlocked'/);
  for (const id of ['es', 'de', 'fr', 'zh', 'zh-TW', 'hi']) {
    useLocale(id, JSON.parse(readFileSync(new URL('../dist/locales/' + id + '.json', import.meta.url))));
    for (const name of ['Campaign', 'Combat', 'Bosses', 'Support', 'Mastery']) {
      const text = translate(name + ' · 0 of 9 unlocked');
      assert.doesNotMatch(text, /\b(of|unlocked)\b/, `${id}: ${text}`);
      assert.match(text, /0.*9|9.*0/);
    }
  }
  useLocale('en', null);
});
