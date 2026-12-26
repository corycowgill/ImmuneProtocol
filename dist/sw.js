// The installed app's offline cache. Installed from the home screen the game opens full screen
// and loads from here; anything it has fetched before keeps working without a connection.
//
//   Code and data (the page, modules, styles, translations): all from the server, so a new deploy is
//   picked up on the next launch, or all from the cache when offline or the network stalls: one
//   deploy's modules never meet another's. So the cached code is one deploy's too. The page names its
//   files when its menu is up (offline-copy.mjs), and only then are they copied, together, out of the
//   browser's own cache.
//   Assets (models, textures, music, sounds, fonts): served from the cache at once, and checked
//   with the server in the background at most once a day. A rebuilt one has a new address
//   (asset-versions.mjs), so code only gets the file it was written for; the old one goes when the
//   new one is in.
//   Story videos are left to the browser: they stream in ranges and would fill the cache.
const CODE = 'immune-protocol-code-v1';
const ASSETS = 'immune-protocol-assets-v1';
const KEEP = [CODE, ASSETS];
const NETWORK_WAIT = 4000;
const RECHECK = 24 * 60 * 60 * 1000;
const FETCHED_AT = 'x-immune-cached-at';

const CODE_TYPES = /\.(?:html|mjs|js|css|json|webmanifest)$/;
const ASSET_TYPES = /\.(?:glb|webp|png|jpg|svg|woff2|mp3|flac|wav)$/;

self.addEventListener('install', event => {
  // The shell, so a launch with no connection still reaches the loading screen. (Not into the copy an
  // earlier worker made: that is whole, and of another deploy.)
  event.waitUntil(caches.open(CODE)
    .then(async cache => { if (!await cache.match('./')) await cache.addAll(['./', 'index.html', 'boot.mjs', 'loading.css', 'styles.css']); })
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
  if (Array.isArray(event.data?.keep)) event.waitUntil(keep(event.data.keep, event.source?.id));
});

// Which code each open page (or worker of one) runs: 'cached', 'served', or 'kept' for served code that
// has been copied into the cache. Not known of a page opened before this worker was last started, or
// before it was installed.
const running = new Map();

// 'force-cache' takes the browser's copy, the very version the page is running, without asking the server.
const browserCopy = async url => {
  const response = await fetch(url, { cache: 'force-cache' });
  return response.ok && response.type === 'basic' ? response : null;
};

async function keep(addresses, page) {
  const runs = running.get(page), served = runs === 'served' || runs === 'kept';
  const urls = addresses.map(address => new URL(address, self.location)).filter(url => url.origin === self.location.origin);
  try {
    // All of the code or none.
    const cache = await caches.open(CODE), copies = [];
    for (const { href, pathname } of urls) {
      if (!pathname.endsWith('/') && !CODE_TYPES.test(pathname)) continue;
      if (!served && await cache.match(href)) continue;
      const response = await browserCopy(href);
      if (response) copies.push([href, new Response(await response.blob(), response)]);
    }
    for (const [href, copy] of copies) await cache.put(href, copy);
    if (served) running.set(page, 'kept');
    await keepAssets(urls.filter(({ pathname }) => ASSET_TYPES.test(pathname)), served);
  } catch { /* Offline again, or no room left: the rest is tried on another visit. */ }
}

// One at a time, and only what is missing. `tidy`: without their earlier versions.
async function keepAssets(urls, tidy) {
  const cache = await caches.open(ASSETS), held = tidy ? (await cache.keys()).map(request => new URL(request.url)) : [];
  for (const { href, pathname } of urls) {
    if (!await cache.match(href)) {
      const response = await browserCopy(href);
      if (!response) continue;
      await store(cache, href, response);
    }
    for (const other of held) if (other.pathname === pathname && other.href !== href) await cache.delete(other.href);
  }
}

async function code(request, event) {
  const cache = await caches.open(CODE), launch = request.mode === 'navigate';
  const copy = () => cache.match(request, { ignoreSearch: launch });
  // The page this opens, or the worker that a page starts.
  const opens = how => { if (event.resultingClientId) running.set(event.resultingClientId, how); };
  const runs = launch ? undefined : running.get(event.clientId);
  if (runs) opens(runs);
  if (runs === 'cached') return await copy() ?? fetch(request);
  // 'no-cache': asks the server whether its copy is still good, which the browser would not for ten minutes.
  // (A page's own request takes no options in some browsers, so it is asked for by its address.)
  const network = launch ? fetch(request.url, { cache: 'no-cache', credentials: 'include', redirect: 'manual' }) : fetch(request, { cache: 'no-cache' });
  network.catch(() => {});
  try {
    // A stalled network falls back to the cached copy rather than leaving the launch hanging; once
    // launched from the server, the rest comes from there too.
    const first = await (runs ? network : Promise.race([network, new Promise(resolve => setTimeout(resolve, NETWORK_WAIT))]));
    if (first) {
      if (launch) opens('served');
      return first;
    }
  } catch (error) {
    const cached = runs === 'served' ? null : await copy();
    if (!cached) throw error;
    if (launch) opens('cached');
    return cached;
  }
  const cached = await copy();
  if (launch) opens(cached ? 'cached' : 'served');
  return cached ?? network;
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
    if (response.ok && response.type === 'basic') return store(cache, request, response.clone()).then(() => response);
    return response;
  });
  if (!cached) return refresh();
  const age = Date.now() - Number(cached.headers.get(FETCHED_AT) || 0);
  if (age > RECHECK) event.waitUntil(refresh().catch(() => {}));
  return cached;
}
