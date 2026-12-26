// The installed app's offline cache. Installed from the home screen the game opens full screen
// and loads from here; anything it has fetched before keeps working without a connection.
//
//   Code and data (the page, modules, styles, translations): all from the server, so a new deploy is
//   picked up on the next launch, or all from the cache when offline or the network stalls: one
//   deploy's modules never meet another's. So the cached code is one deploy's too. The page names its
//   files when its menu is up (offline-copy.mjs), and only then are they copied, together, out of the
//   browser's own cache; what else an earlier visit left there is brought to the same deploy.
//   Assets (models, textures, music, sounds, fonts): served from the cache at once, and checked
//   with the server in the background at most once a day. A rebuilt one has a new address
//   (asset-versions.mjs), so code only gets the file it was written for; the old one goes when the
//   new one is in.
//   Story videos are left to the browser: they stream in ranges and would fill the cache.
const CODE = 'immune-protocol-code-v1';
const ASSETS = 'immune-protocol-assets-v1';
const KEEP = [CODE, ASSETS];
const NETWORK_WAIT = 4000;
// Marks that the server had another deploy to give when a launch had stopped waiting for it.
const LATE = new URL('late', self.location).href, WAITED = 'waited for ';
const RECHECK = 24 * 60 * 60 * 1000;
const FETCHED_AT = 'x-immune-cached-at';

const SHELL = ['./', 'index.html', 'boot.mjs', 'loading.css', 'styles.css'];
const CODE_TYPES = /\.(?:html|mjs|js|css|json|webmanifest)$/;
const ASSET_TYPES = /\.(?:glb|webp|png|jpg|svg|woff2|mp3|flac|wav)$/;

self.addEventListener('install', event => {
  // The shell, so a launch with no connection still reaches the loading screen. (Not into the copy an
  // earlier worker made: that is whole, and of another deploy.)
  event.waitUntil(caches.open(CODE)
    .then(async cache => { if (!await cache.match('./')) await cache.addAll(SHELL); })
    .catch(() => {})
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(name => name.startsWith('immune-protocol-') && !KEEP.includes(name)).map(name => caches.delete(name))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/__')) return;
  if (request.mode === 'navigate' || CODE_TYPES.test(url.pathname)) event.respondWith(code(request, event));
  else if (ASSET_TYPES.test(url.pathname)) event.respondWith(cacheFirst(request, event));
});

self.addEventListener('message', event => {
  if (!Array.isArray(event.data?.keep)) return;
  // Its menu is up.
  opening.delete(event.source?.id);
  event.waitUntil(keep(event.data.keep, event.source?.id));
});

// The one address a page is kept under, whatever it was opened with ('?join=...', 'index.html').
const pageAddress = href => href.replace(/[?#].*/, '').replace(/\/index\.html$/, '/');

// Which code each open page (or worker of one) runs: 'cached', 'served', or 'kept' for served code that
// has been copied into the cache. Not known of a page opened before this worker was last started, or
// before it was installed.
const running = new Map();
// The page itself as it was served: the browser may hold an older one under the address it is kept by.
const opened = new Map();
// And which version of each code file it was sent (`given`): a deploy that comes out while the page loads
// may leave newer ones in the browser's cache.
const given = new Map();
const version = response => response.headers.get('etag')?.replace(/^W\//, '') ?? null;
// A server that goes silent after it served the page never fails, and its page may still be blank. Once
// nothing at all has come for this long, the page is opened again from the copy, if there is one. Only while
// it is being opened: later there is a menu, or a mission, to lose.
const SILENCE = 8000;
const opening = new Set();
let heard = 0, lost = false;
async function orFromTheCopy(network, page) {
  let here = false;
  network.catch(() => {}).then(() => { here = true; heard++; });
  // (In steps, since the clock also runs while the device sleeps.)
  for (let last = heard, still = 0; still < 4; still++) {
    await new Promise(resolve => setTimeout(resolve, SILENCE / 4));
    if (here || lost || !opening.has(page)) return;
    if (heard !== last) { last = heard; still = -1; }
  }
  try {
    // (Whole, and not just the shell.)
    const client = await self.clients.get(page);
    if (!client || !await (await caches.open(CODE)).match('game.mjs')) return;
    // (Once: every file that did not come waits here.)
    if (!opening.delete(page)) return;
    lost = true;
    await client.navigate(client.url);
  } catch { /* The page says so itself (index.html). */ }
}

// 'force-cache' takes the browser's copy, the very version the page is running, without asking the server.
const browserCopy = async url => {
  const response = await fetch(url, { cache: 'force-cache' });
  return response.ok && response.type === 'basic' ? response : null;
};

async function keep(addresses, page) {
  const runs = running.get(page), served = runs === 'served' || runs === 'kept';
  const urls = addresses.map(address => new URL(address, self.location)).filter(url => url.origin === self.location.origin);
  try {
    const cache = await caches.open(CODE);
    if (served) await cache.delete(LATE);
    const held = (await cache.keys()).map(request => request.url), copies = [], gone = [];
    const shell = SHELL.map(address => new URL(address, self.location).href), first = !runs && held.every(href => shell.includes(href));
    // All of the code or none; and none beside a copy that may be of another deploy.
    if (served || first) {
      const named = urls.filter(({ pathname }) => pathname.endsWith('/') || CODE_TYPES.test(pathname)).map(url => url.href);
      const take = async (href, response) => { if (response) copies.push([href, new Response(await response.blob(), response)]); };
      for (const href of named) if (served || !held.includes(href)) {
        const response = href.endsWith('/') && opened.get(page)?.clone() || await browserCopy(href), sent = given.get(page);
        // Not the one the page is running: the copy stays as it is, whole.
        if (response && sent?.has(href) && sent.get(href) !== version(response)) return;
        await take(href, response);
      }
      // What an earlier visit used and this one has not: of this deploy as well, or not at all.
      if (runs === 'served') for (const href of held) {
        if (named.includes(href)) continue;
        const response = pageAddress(href) !== href ? null : await fetch(href, { cache: 'no-cache' });
        if (response?.ok) await take(href, response);
        else gone.push(href);
      }
      for (const [href, copy] of copies) await cache.put(href, copy);
      for (const href of gone) await cache.delete(href);
      running.set(page, 'kept');
      opened.delete(page);
      given.delete(page);
    }
    await keepAssets(urls.filter(({ pathname }) => ASSET_TYPES.test(pathname)), served);
  } catch { /* Offline again, or no room left: the rest is tried on another visit. */ }
}

// One at a time, and only what is missing. `tidy`: without their earlier versions.
async function keepAssets(urls, tidy) {
  const cache = await caches.open(ASSETS);
  for (const { href } of urls) {
    if (!await cache.match(href)) {
      const response = await browserCopy(href);
      if (!response) continue;
      await store(cache, href, response);
    }
    if (tidy) await dropEarlier(cache, href);
  }
}

async function dropEarlier(cache, href) {
  for (const { url } of await cache.keys(href, { ignoreSearch: true })) if (url !== href) await cache.delete(url);
}

// A browser keeps the code of the last page in memory and hands it to the next in the same tab without
// asking here, for as long as the server's headers allow: ten minutes in which a page would run the code of
// the deploy before it, whatever is reloaded. So it is told to ask each time.
function askAgain(response) {
  if (!response?.ok) return response;
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
// Nor may it take the copy's code for what the server sent a moment ago, or the other way round. Code asked
// for with credentials is a file of its own to it, so a page of the copy asks for all of its that way.
const APART = /<script (?=src=|type="module")|<link (?=rel="(?:modulepreload|stylesheet)")/g;
async function apart(page) {
  return new Response((await page.text()).replace(APART, '$&crossorigin="use-credentials" '), { headers: page.headers });
}

async function code(request, event) {
  const cache = await caches.open(CODE), launch = request.mode === 'navigate';
  const copy = async () => {
    const held = await cache.match(launch ? pageAddress(request.url) : request);
    return launch && held ? apart(held) : askAgain(held);
  };
  // The page this opens, or the worker that a page starts.
  const opens = how => { if (event.resultingClientId) running.set(event.resultingClientId, how); };
  const served = response => {
    if (launch) { opens('served'); opening.add(event.resultingClientId); given.set(event.resultingClientId, new Map()); }
    else if (response.ok) {
      const sent = given.get(event.clientId);
      if (sent && !sent.has(request.url)) sent.set(request.url, version(response));
    }
    if (launch && response.ok) opened.set(event.resultingClientId, response.clone());
    return launch ? response : askAgain(response);
  };
  const runs = launch ? undefined : running.get(event.clientId);
  if (runs) opens(runs);
  // (A page that is 'kept' has the very code it runs in the cache.)
  if (runs === 'cached' || runs === 'kept') return await copy() ?? askAgain(await fetch(request, { cache: 'no-cache' }));
  if (launch && lost) {
    lost = false;
    const cached = await copy();
    if (cached) { opens('cached'); return cached; }
  }
  // 'no-cache': asks the server whether its copy is still good, which the browser would not for ten minutes.
  // (A page's own request takes no options in some browsers, so it is asked for by its address.)
  const network = launch ? fetch(request.url, { cache: 'no-cache', credentials: 'include', redirect: 'manual' }) : fetch(request, { cache: 'no-cache' });
  network.catch(() => {});
  if (opening.has(event.clientId)) orFromTheCopy(network, event.clientId);
  try {
    // A stalled network falls back to the cached copy rather than leaving the launch hanging; once
    // launched from the server, the rest comes from there too. (After a launch that gave up on a new deploy
    // too soon the next is patient, or a player on a slow line would stay on the old one for good. Once for
    // each deploy: on a line slower than that, every launch would only take longer.)
    const late = launch && await (await cache.match(LATE))?.text(), patient = late && !late.startsWith(WAITED);
    if (patient) await cache.put(LATE, new Response(WAITED + late));
    const wait = patient ? 4 * NETWORK_WAIT : NETWORK_WAIT;
    const first = await (runs ? network : Promise.race([network, new Promise(resolve => setTimeout(resolve, wait))]));
    if (first) return served(first);
  } catch (error) {
    // (The next launch runs the copy: this one's code did not all come.)
    if (opening.has(event.clientId)) lost = true;
    const cached = runs === 'served' ? null : await copy();
    if (!cached) throw error;
    if (launch) opens('cached');
    return cached;
  }
  const cached = await copy();
  if (!cached) return served(await network);
  if (launch) {
    opens('cached');
    event.waitUntil(network.then(async late => {
      const missed = version(late), known = await (await cache.match(LATE))?.text();
      if (late.ok && missed && missed !== version(cached) && known !== WAITED + missed) await cache.put(LATE, new Response(missed));
    }).catch(() => {}));
  }
  return cached;
}

// Stores a response stamped with when it was fetched, so the daily recheck knows its age.
async function store(cache, request, response) {
  const headers = new Headers(response.headers);
  headers.set(FETCHED_AT, String(Date.now()));
  const body = await response.blob();
  await cache.put(request, new Response(body, { status: response.status, statusText: response.statusText, headers }));
}

async function cacheFirst(request, event) {
  const cache = await caches.open(ASSETS);
  const cached = await cache.match(request);
  const refresh = () => fetch(request, { cache: 'no-cache' }).then(response => {
    if (!response.ok || response.type !== 'basic') return response;
    // (Its earlier version may go once the cached code is this page's, and asks for this one too.)
    return store(cache, request, response.clone()).then(() => running.get(event.clientId) === 'kept' && dropEarlier(cache, request.url)).then(() => response);
  });
  if (!cached) return refresh();
  const age = Date.now() - Number(cached.headers.get(FETCHED_AT) || 0);
  if (age > RECHECK) event.waitUntil(refresh().catch(() => {}));
  return cached;
}
