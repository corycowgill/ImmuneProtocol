import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { filesToKeep } from '../dist/offline-copy.mjs';

const dist = new URL('../dist/', import.meta.url);
const read = path => readFile(new URL(path, dist));

// Width and height from a PNG's IHDR chunk.
function pngSize(buffer) {
  assert.equal(buffer.toString('ascii', 1, 4), 'PNG');
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)];
}

test('the game installs as a full-screen landscape app with its icons', async () => {
  const manifest = JSON.parse(await read('manifest.webmanifest'));
  assert.equal(manifest.name, 'Immune Protocol');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './', 'relative, so it works under the GitHub Pages project path');
  assert.equal(manifest.display, 'fullscreen');
  assert.equal(manifest.orientation, 'landscape');
  const sizes = new Map();
  for (const icon of manifest.icons) {
    const [width, height] = pngSize(await read(icon.src));
    assert.equal(`${width}x${height}`, icon.sizes, icon.src);
    sizes.set(icon.purpose + icon.sizes, true);
  }
  assert.ok(sizes.has('any192x192') && sizes.has('any512x512') && sizes.has('maskable512x512'));
  assert.deepEqual(pngSize(await read('assets/app/apple-touch-icon.png')), [180, 180]);

  const html = (await read('index.html')).toString();
  for (const tag of ['rel="manifest" href="manifest.webmanifest"', 'rel="apple-touch-icon" href="assets/app/apple-touch-icon.png"',
    'name="apple-mobile-web-app-capable" content="yes"', 'name="apple-mobile-web-app-status-bar-style" content="black-translucent"']) {
    assert.ok(html.includes(tag), tag);
  }
  const boot = (await read('boot.mjs')).toString();
  assert.match(boot, /register\('\.\/sw\.js'\)/);
  assert.match(boot, /'localhost', '127\.0\.0\.1'/, 'no offline cache on a local development server');
});

// Runs sw.js against a fake worker scope and reports how it would answer each request.
async function worker() {
  const listeners = {};
  const scope = {
    location: new URL('https://example.test/ImmuneProtocol/sw.js'),
    addEventListener: (type, listener) => { listeners[type] = listener; },
    skipWaiting() {}, clients: { claim() {} },
  };
  scope.self = scope;
  Object.assign(scope, { URL, Headers, Response, Date, Promise, String, Number, setTimeout, caches: { open: async () => ({}) } });
  vm.runInNewContext((await read('sw.js')).toString(), scope);
  return (url, { method = 'GET', mode = 'cors', headers = {} } = {}) => {
    let handled = false;
    listeners.fetch({
      request: { url, method, mode, headers: new Headers(headers) },
      respondWith: answer => { handled = true; answer.catch?.(() => {}); },
    });
    return handled;
  };
}

test('the offline cache serves the game\'s code and assets, and leaves videos, ranges and other sites alone', async () => {
  const handles = await worker();
  const base = 'https://example.test/ImmuneProtocol/';
  assert.ok(handles(base, { mode: 'navigate' }), 'the page');
  for (const path of ['game.mjs', 'styles.css', 'locales/de.json', 'manifest.webmanifest', 'intro/start.js']) assert.ok(handles(base + path), path);
  for (const path of ['assets/enemies/virus.glb', 'assets/tissue.webp', 'assets/music/levels/lungs.mp3', 'vendor/inter-variable.woff2']) assert.ok(handles(base + path), path);
  assert.equal(handles(base + 'assets/story/campaign-intro.mp4'), false, 'videos stream from the network');
  assert.equal(handles(base + 'assets/music/levels/lungs.mp3', { headers: { range: 'bytes=0-' } }), false, 'range requests pass through');
  assert.equal(handles('https://fonts.example/font.woff2'), false, 'other sites pass through');
  assert.equal(handles(base + 'game.mjs', { method: 'POST' }), false);
});

// sw.js again: with caches that remember, a browser's own cache, and a server whose files a deploy
// changes. `slow`: addresses it never answers. `delay`: how many milliseconds it takes over a file.
async function installed() {
  const base = 'https://example.test/ImmuneProtocol/', listeners = {}, stores = new Map(), browser = new Map(), asked = [];
  const world = { base, asked, slow: new Set(), delay: {}, online: true, site: {}, stores, reopened: [] };
  const name = target => new URL(target.url ?? target, base).href;
  // (With the headers GitHub Pages sends.)
  const answer = body => Object.defineProperty(new Response(body, { headers: { etag: `"${String(body).slice(0, 9)}"`, 'cache-control': 'max-age=600' } }), 'type', { value: 'basic' });
  let open = 0;
  world.most = 0;
  async function fetch(target, { cache = 'default' } = {}) {
    const url = name(target);
    asked.push([url, cache]);
    world.most = Math.max(world.most, ++open);
    try {
      await new Promise(resolve => setTimeout(resolve, 1));
      if (cache === 'force-cache' && browser.has(url)) return answer(browser.get(url));
      if (world.slow.has(url)) await new Promise(() => {});
      if (world.delay[url.slice(base.length)]) await new Promise(resolve => setTimeout(resolve, world.delay[url.slice(base.length)]));
      if (!world.online) throw new TypeError('offline');
      browser.set(url, world.site[url.slice(base.length)] ?? 'missing');
      return answer(browser.get(url));
    } finally { open--; }
  }
  const openStore = async which => {
    if (!stores.has(which)) stores.set(which, new Map());
    const held = stores.get(which);
    return { match: async target => held.get(name(target))?.clone(), put: async (target, response) => { held.set(name(target), response); },
      delete: async target => held.delete(name(target)), keys: async (target, { ignoreSearch = false } = {}) => [...held.keys()].filter(url => !target || url === name(target) || ignoreSearch && url.split('?')[0] === name(target).split('?')[0]).map(url => ({ url })),
      addAll: async targets => { for (const target of targets) held.set(name(target), await fetch(target)); } };
  };
  const scope = { location: new URL(base + 'sw.js'), addEventListener: (type, listener) => { listeners[type] = listener; }, skipWaiting() {}, fetch,
    clients: { claim() {}, get: async id => ({ id, url: base, navigate: async () => { world.reopened.push(id); } }) } };
  // Two seconds pass in 30 ms, by the clock as well.
  const began = Date.now(), clock = { now: () => began + (Date.now() - began) * 2000 / 30 };
  Object.assign(scope, { URL, Headers, Response, Date: clock, Promise, Array, String, Number, Map, clearTimeout, setTimeout: (work, wait) => setTimeout(work, wait * 30 / 2000), caches: { open: openStore } });
  world.start = async () => {
    const fresh = { ...scope };
    fresh.self = fresh;
    vm.runInNewContext((await read('sw.js')).toString(), fresh);
  };
  const during = (type, event) => new Promise((resolve, reject) => listeners[type]({ ...event, waitUntil: work => { work.then(resolve, reject); } }));
  world.install = () => during('install', {});
  world.keep = (page, files) => during('message', { data: { keep: files.map(file => new URL(file, base).href) }, source: { id: page } });
  world.get = async (page, file, launch = false) => {
    let answered;
    listeners.fetch({ request: { url: base + file, method: 'GET', mode: launch ? 'navigate' : 'cors', headers: new Headers() },
      clientId: launch ? '' : page, resultingClientId: launch ? page : '', respondWith: work => { answered = work; }, waitUntil() {} });
    const response = await answered;
    world.control = response.headers.get('cache-control');
    return response.text();
  };
  // A page opens, runs its code, and once its menu is up names what it fetched.
  world.visit = async (page, { menu = true } = {}) => {
    const got = [await world.get(page, '', true)];
    for (const file of CODE_FILES) got.push(await world.get(page, file).catch(() => 'failed'));
    if (menu) await world.keep(page, ['', ...CODE_FILES]);
    return got;
  };
  world.deploy = version => { for (const file of ['', 'index.html', 'boot.mjs', 'loading.css', 'styles.css', ...CODE_FILES]) world.site[file] = version; };
  world.held = (which = 'immune-protocol-code-v1') => Promise.all([...stores.get(which) ?? []].map(async ([url, response]) => [url.slice(base.length), await response.clone().text()])).then(Object.fromEntries);
  world.deploy('first');
  await world.start();
  await world.install();
  return world;
}
const CODE_FILES = ['boot.mjs', 'game.mjs', 'world.mjs'];
const every = version => [version, ...CODE_FILES.map(() => version)];

test('a first visit is copied into the offline cache from the browser\'s own, one file at a time', async () => {
  const world = await installed(), { base } = world;
  // It was open before the worker was there.
  world.asked.length = world.most = 0;
  Object.assign(world.site, { 'assets/enemies/virus.glb': 'virus', 'assets/story/campaign-intro.mp4': 'film' });
  await world.keep('page', ['', 'game.mjs', 'styles.css', 'assets/enemies/virus.glb', 'assets/story/campaign-intro.mp4', 'https://other.test/a.mjs']);
  assert.deepEqual(world.asked, [[base + 'game.mjs', 'force-cache'], [base + 'assets/enemies/virus.glb', 'force-cache']],
    'not what is there already, no film, nothing of another site, and never the server\'s newer version');
  assert.equal(world.most, 1);
  const [virus] = [...world.stores.get('immune-protocol-assets-v1').values()];
  assert.ok(virus.headers.get('x-immune-cached-at'), 'with its age, for the daily check');
});

test('a returning player gets one deploy\'s code, never parts of two', async () => {
  const world = await installed(), { base } = world;
  assert.deepEqual(await world.visit('a'), every('first'));
  world.deploy('second');
  // The server is slow with one module: the launch waits for it rather than take the old one.
  world.slow.add(base + 'world.mjs');
  const launch = world.visit('b', { menu: false });
  setTimeout(() => world.slow.clear(), 60);
  assert.equal((await Promise.race([launch, new Promise(resolve => setTimeout(resolve, 200, ['still waiting']))])).includes('first'), false);
  // And the browser is told to ask whether its own copies are still good.
  assert.ok(world.asked.filter(([url]) => url.endsWith('.mjs')).slice(-2).every(([, cache]) => cache === 'no-cache'));
  // That launch never reached its menu, so the copy is still the first deploy's, whole.
  world.online = false;
  assert.deepEqual(await world.visit('c'), every('first'));
  world.online = true;
  world.slow.clear();
  assert.deepEqual(await world.visit('d'), every('second'));
  world.online = false;
  assert.deepEqual(await world.visit('e'), every('second'));
});

test('a launch that began offline or on a stalled network keeps to the cached code when the network is back', async () => {
  const world = await installed(), { base } = world;
  await world.visit('a');
  world.deploy('second');
  world.slow.add(base);
  assert.equal(await world.get('b', '', true), 'first');
  world.slow.clear();
  assert.deepEqual(await Promise.all(CODE_FILES.map(file => world.get('b', file))), CODE_FILES.map(() => 'first'));
  // Naming its files does not put the second deploy's in with them.
  await world.keep('b', ['', ...CODE_FILES]);
  assert.deepEqual(new Set(Object.values(await world.held())), new Set(['first']));
});

test('a launch that loses the connection before its menu fails, to be tried again, rather than mix', async () => {
  const world = await installed();
  await world.visit('a');
  world.deploy('second');
  assert.equal(await world.get('b', '', true), 'second');
  assert.equal(await world.get('b', 'boot.mjs'), 'second');
  world.online = false;
  await assert.rejects(world.get('b', 'game.mjs'));
  assert.deepEqual(await world.visit('c'), every('first'), 'and the next try runs the copy');
  // After its menu a page runs what the cache holds, and gets it offline.
  world.online = true;
  await world.visit('d');
  world.online = false;
  assert.equal(await world.get('d', 'world.mjs'), 'second');
});

const moment = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a page on a line gone silent before its menu is opened again from the copy, once', async () => {
  const world = await installed(), { base } = world;
  await world.visit('a');
  world.deploy('second');
  for (const file of CODE_FILES) world.slow.add(base + file);
  await world.get('b', '', true);
  for (const file of CODE_FILES) world.get('b', file).catch(() => {});
  await moment(60);
  assert.deepEqual(world.reopened, [], 'not before it has waited');
  for (let i = 0; i < 100 && !world.reopened.length; i++) await moment(20);
  await moment(60);
  assert.deepEqual(world.reopened, ['b']);
  assert.deepEqual(await world.visit('c'), every('first'), 'and that one runs the copy');
  await moment(200);
  assert.deepEqual(world.reopened, ['b'], 'which has nothing to wait for');
});

test('a page of the copy asks for its code apart from what the server sent the page before it', async () => {
  // A browser hands the last page's modules to the next one from memory, unless they are asked for another way.
  const world = await installed(), page = (await read('index.html')).toString();
  world.site[''] = page;
  await world.visit('a');
  assert.equal(await world.get('b', '', true), page, 'the server\'s own is passed on as it is');
  world.online = false;
  const copy = await world.get('c', '', true), asked = copy.match(/<(?:script (?:.* )?(?:src|type="module")|link (?:.* )?rel="(?:modulepreload|stylesheet)")[^>]*>/g);
  assert.ok(asked.length > 170);
  assert.deepEqual(asked.filter(tag => !tag.includes(' crossorigin="use-credentials" ')), []);
  assert.equal(copy.replaceAll('crossorigin="use-credentials" ', ''), page, 'and nothing else is changed');
});

test('a page is told to ask for its code each time, or the next one would get this deploy\'s out of the browser\'s memory', async () => {
  const world = await installed();
  await world.visit('a');
  await world.get('b', '', true);
  assert.equal(await world.get('b', 'game.mjs'), 'first');
  assert.equal(world.control, 'no-cache', 'from the server');
  world.online = false;
  await world.get('c', '', true);
  assert.equal(await world.get('c', 'game.mjs'), 'first');
  assert.equal(world.control, 'no-cache', 'and from the copy');
  world.online = true;
  world.site['viewer.mjs'] = 'first';
  assert.equal(await world.get('c', 'viewer.mjs'), 'first');
  assert.equal(world.control, 'no-cache', 'and what the copy does not hold');
});

test('a deploy that comes out while a page loads does not get into the copy of the one before', async () => {
  const world = await installed();
  await world.visit('a');
  world.deploy('second');
  assert.deepEqual(await world.visit('b', { menu: false }), every('second'));
  world.deploy('third');
  await world.get('b-worker', 'world.mjs'); // As the loading worker does, a moment after the page.
  await world.get('b', 'game.mjs');
  await world.keep('b', ['', ...CODE_FILES]);
  assert.deepEqual([...new Set(Object.values(await world.held()))], ['first'], 'whole, if old');
  world.online = false;
  assert.deepEqual(await world.visit('c'), every('first'));
  world.online = true;
  assert.deepEqual(await world.visit('d'), every('third'));
  assert.deepEqual([...new Set(Object.values(await world.held()))], ['third']);
});

test('a player on a slow line gets the new deploy with the launch after the one that did not wait for it', async () => {
  const world = await installed(), late = new Promise(resolve => setTimeout(resolve, 200));
  await world.visit('a');
  world.delay[''] = 100; // Nearly seven seconds by the worker's clock.
  assert.deepEqual(await world.visit('b'), every('first'));
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(!Object.hasOwn(await world.held(), 'late'), 'nothing new was missed');
  world.deploy('second');
  assert.deepEqual(await world.visit('c'), every('first'), 'not waited for');
  await late;
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(await world.visit('d'), every('second'));
  const held = await world.held();
  assert.equal(held['game.mjs'], 'second');
  assert.ok(!Object.hasOwn(held, 'late'));
});

test('a launch waits longer for a new deploy once, not every time', async () => {
  const world = await installed(), launch = async page => {
    const began = performance.now(), got = await world.get(page, '', true), took = performance.now() - began;
    await new Promise(resolve => setTimeout(resolve, 500 - took));
    return [got, took > 150];
  };
  await world.visit('a');
  world.deploy('second');
  world.delay[''] = 400; // Longer than the patient launch waits as well.
  assert.deepEqual([await launch('b'), await launch('c'), await launch('d'), await launch('e')], [['first', false], ['first', true], ['first', false], ['first', false]]);
  world.deploy('third');
  assert.deepEqual([await launch('f'), await launch('g'), await launch('h')], [['first', false], ['first', true], ['first', false]]);
});

test('a page on a slow line is waited for as long as anything still comes', async () => {
  const world = await installed(), { base } = world;
  await world.visit('a');
  world.deploy('second');
  for (const file of CODE_FILES) world.slow.add(base + file);
  await world.get('b', '', true);
  world.get('b', 'world.mjs').catch(() => {});
  for (let i = 0; i < 6; i++) {
    await moment(70);
    await world.get('b', 'viewer.mjs?' + i);
  }
  assert.deepEqual(world.reopened, []);
});

test('a page whose menu is up is never taken away, whatever does not come', async () => {
  const world = await installed(), { base } = world;
  world.site['viewer.mjs'] = 'first viewer';
  await world.visit('a');
  await world.get('a', 'viewer.mjs');
  await world.keep('a', ['viewer.mjs']);
  world.deploy('second');
  await world.visit('b', { menu: false });
  // Its files cannot all be copied: the line is gone just then.
  world.slow.add(base + 'viewer.mjs').add(base + 'loading-worker.mjs');
  world.keep('b', ['', ...CODE_FILES]);
  await moment(150);
  world.get('b', 'loading-worker.mjs').catch(() => {});
  await moment(300);
  assert.deepEqual(world.reopened, []);
  // One refused later is no reason to give the next launch the old code.
  world.online = false;
  await world.get('b', 'levels.mjs').catch(() => {});
  world.online = true;
  assert.equal(await world.get('c', '', true), 'second');
});

test('a new worker leaves the copy an earlier one made whole', async () => {
  const world = await installed();
  await world.visit('a');
  world.deploy('second');
  await world.start();
  await world.install();
  world.online = false;
  assert.deepEqual(await world.visit('b'), every('first'));
});

test('new code asks for the rebuilt model under its new address, and the old one is let go once it is in', async () => {
  const world = await installed(), assets = 'immune-protocol-assets-v1';
  world.site['assets/suit.glb?v=1'] = 'old suit';
  world.site['assets/tissue.webp'] = 'tissue';
  await world.visit('a');
  for (const file of ['assets/suit.glb?v=1', 'assets/tissue.webp']) await world.get('a', file);
  world.site['assets/suit.glb?v=1'] = world.site['assets/suit.glb?v=2'] = 'new suit';
  world.deploy('second');
  // Code of the first deploy still gets the model it was written for.
  world.online = false;
  await world.visit('b');
  assert.equal(await world.get('b', 'assets/suit.glb?v=1'), 'old suit');
  world.online = true;
  await world.keep('b', ['assets/suit.glb?v=2']);
  assert.ok((await world.held(assets))['assets/suit.glb?v=1'], 'cached code still needs it');
  await world.visit('c');
  assert.equal(await world.get('c', 'assets/suit.glb?v=2'), 'new suit');
  await world.keep('c', ['assets/suit.glb?v=2', 'assets/tissue.webp']);
  assert.deepEqual(await world.held(assets), { 'assets/suit.glb?v=2': 'new suit', 'assets/tissue.webp': 'tissue' });
});

test('files that a launch does not name follow the deploy too, and the page has one address in the copy', async () => {
  const world = await installed(), code = await world.stores.get('immune-protocol-code-v1');
  world.site['viewer.mjs'] = 'first viewer';
  await world.visit('a');
  await world.get('a', 'viewer.mjs');
  await world.keep('a', ['viewer.mjs']);
  assert.equal((await world.held())['viewer.mjs'], 'first viewer');
  // An earlier worker kept the page under every address it was opened with.
  code.set(world.base + '?join=AB12', new Response('an old page'));
  world.deploy('second');
  world.site['viewer.mjs'] = 'second viewer';
  await world.visit('b');
  assert.deepEqual(Object.values(await world.held()).filter(body => !body.startsWith('second')), []);
  assert.ok(!('?join=AB12' in await world.held()) && !('index.html' in await world.held()));
  world.online = false;
  for (const address of ['', '?join=AB12', 'index.html', 'index.html?join=AB12']) assert.equal(await world.get('c', address, true), 'second', address);
  assert.equal(await world.get('c', 'viewer.mjs'), 'second viewer');
  // Opened by an invitation: the browser's own copy of the bare address is the second deploy's still.
  world.online = true;
  world.deploy('third');
  world.site['?join=AB12'] = 'third';
  assert.equal(await world.get('d', '?join=AB12', true), 'third');
  for (const file of CODE_FILES) await world.get('d', file);
  await world.keep('d', ['', ...CODE_FILES]);
  assert.equal((await world.held())[''], 'third');
});

test('nothing is added to a copy that may be of another deploy', async () => {
  const world = await installed();
  await world.visit('a');
  const whole = await world.held();
  world.deploy('second');
  world.site['viewer.mjs'] = 'second viewer';
  // The worker was stopped and started again while the page was open: it no longer knows what that runs.
  await world.start();
  await world.get('b', 'viewer.mjs');
  await world.keep('b', ['', ...CODE_FILES, 'viewer.mjs']);
  assert.deepEqual(await world.held(), whole);
  // A page of the cached code that needed one more file from the server.
  world.online = false;
  await world.get('c', '', true);
  world.online = true;
  assert.equal(await world.get('c', 'viewer.mjs'), 'second viewer');
  await world.keep('c', ['', ...CODE_FILES, 'viewer.mjs']);
  assert.deepEqual(await world.held(), whole);
});

test('a page whose code is kept lets go of a model\'s earlier version as soon as it has the new one', async () => {
  const world = await installed(), assets = 'immune-protocol-assets-v1';
  world.site['assets/drone.glb'] = 'old drone';
  world.site['assets/drone.glb?v=2'] = 'new drone';
  await world.visit('a');
  await world.get('a', 'assets/drone.glb');
  world.deploy('second');
  // Until its menu is up the cached code is still the first deploy's, which needs the old one.
  await world.get('b', '', true);
  await world.get('b', 'assets/drone.glb?v=2');
  assert.deepEqual(Object.keys(await world.held(assets)), ['assets/drone.glb', 'assets/drone.glb?v=2']);
  await world.visit('c');
  world.stores.get(assets).delete(world.base + 'assets/drone.glb?v=2');
  await world.get('c', 'assets/drone.glb?v=2');
  assert.deepEqual(Object.keys(await world.held(assets)), ['assets/drone.glb?v=2']);
});

test('the page names its own files once, without films or addresses\' extras', () => {
  const page = { base: 'https://example.test/ImmuneProtocol/', origin: 'https://example.test' }, named = new Set();
  const files = filesToKeep([page.base + 'game.mjs', page.base + 'assets/a.webp?v=2', page.base + 'assets/story/x.mp4', 'https://other.test/a.mjs', 'blob:https://example.test/1', page.base + 'game.mjs'], page, named);
  assert.deepEqual(files, [page.base, page.base + 'game.mjs', page.base + 'assets/a.webp?v=2']);
  assert.deepEqual(filesToKeep([page.base + 'game.mjs', page.base + 'assets/b.webp'], page, named), [page.base + 'assets/b.webp']);
});
