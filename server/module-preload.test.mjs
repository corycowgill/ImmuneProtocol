import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { launchModules, listedModules } from '../tools/performance/module-preload.mjs';

test('the page asks for every module of a launch at once, and for no other', () => {
  const needed = launchModules(), listed = listedModules();
  const advice = 'run: node tools/performance/module-preload.mjs --write';
  assert.ok(needed.length > 100, 'the walk finds the game');
  for (const path of ['game.mjs', 'intro/start.js', 'vendor/three.module.js', 'vendor/BufferGeometryUtils.js']) assert.ok(needed.includes(path), path);
  assert.deepEqual(needed.filter(path => !listed.includes(path)), [], 'missing from the list; ' + advice);
  assert.deepEqual(listed.filter(path => !needed.includes(path)), [], 'no longer part of a launch; ' + advice);
  assert.equal(new Set(listed).size, listed.length, 'each once');
});

test('the loading screen waits for the interface alone, not for the game or its 3D', () => {
  // boot.mjs can only say that a file did not come once every module it imports itself is in.
  const first = launchModules({ whole: false });
  assert.ok(first.includes('loading-screen.mjs') && first.includes('ui-browser.mjs'));
  assert.ok(first.length <= 30, first.length + ' modules before the first line of boot.mjs: ' + first.join(' '));
  for (const path of ['vendor/three.module.js', 'simulation.mjs', 'world.mjs', 'game.mjs', 'audio.mjs']) assert.ok(!first.includes(path), path);
});

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');

test('nothing the page\'s markup waits for is asked for behind the module list', () => {
  const waited = [...html.matchAll(/<script src="[^"]+"><\/script>|<link rel="stylesheet"/g)].map(match => match.index);
  assert.ok(waited.length > 5);
  assert.ok(Math.max(...waited) < html.indexOf('<link rel="modulepreload"'));
});

// The page's own watch over its start (the script before boot.mjs), a second at a time.
function opening() {
  const [, source] = /<script>\n([\s\S]*?bootWatch[\s\S]*?)<\/script>/.exec(html);
  const parts = { 'startup-retry': { hidden: true }, 'startup-status': {}, 'startup-load': { setAttribute() {} } };
  const page = { document: { hidden: false, getElementById: id => parts[id] }, files: 5, SyntaxError, clock: 0,
    performance: { now: () => page.clock, getEntriesByType: () => Array(page.files) }, location: {},
    setInterval: tick => { page.tick = tick; return 1; }, clearInterval: () => { page.tick = () => {}; }, addEventListener: (type, listener) => { page[type] = listener; } };
  page.window = page;
  vm.runInNewContext(source, page);
  return { page, retry: () => !parts['startup-retry'].hidden, seconds(count) { for (let i = 0; i < count; i++) { page.clock += 1000; page.tick(); } } };
}

test('a page that gets no file any more offers to try again, a slow or an unwatched one is left alone', () => {
  const silent = opening();
  silent.seconds(25);
  assert.equal(silent.retry(), false);
  silent.seconds(10);
  assert.equal(silent.retry(), true);
  const slow = opening();
  for (let i = 0; i < 10; i++) { slow.seconds(25); slow.page.files++; }
  assert.equal(slow.retry(), false);
  // Opened in a background tab, where the start waits for the first animation frame.
  const behind = opening();
  behind.page.document.hidden = true;
  behind.seconds(300);
  behind.page.document.hidden = false;
  behind.seconds(2);
  assert.equal(behind.retry(), false);
  // The device slept.
  const slept = opening();
  slept.seconds(3);
  slept.page.clock += 3600e3;
  slept.seconds(2);
  assert.equal(slept.retry(), false);
});

test('boot.mjs itself mixed of two deploys says so at once, and nothing does once the game is in', () => {
  const mixed = opening();
  mixed.page.error({ error: new SyntaxError('no such export') });
  assert.equal(mixed.retry(), true);
  const going = opening();
  going.page.bootWatch = going.page.clearInterval(going.page.bootWatch);
  going.page.error({ error: new SyntaxError('later') });
  going.seconds(60);
  assert.equal(going.retry(), false);
});
