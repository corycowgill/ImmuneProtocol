import { quiet } from './background-work.mjs';

// The offline cache (sw.js) only sees what is fetched after it takes over, which on a first visit is
// nearly nothing. Once the game is idle this names the files the page has already fetched, and the
// worker copies them out of the browser's own cache: without a connection, or on the next visit,
// they are there. Films are left out: they stream.
const KEPT = /\.(?:html|mjs|js|css|json|webmanifest|glb|webp|png|jpg|svg|woff2|mp3|flac|wav)$/;

// The page's own files among these addresses, without those named before.
export function filesToKeep(addresses, { base, origin }, named = new Set()) {
  const files = [];
  for (const address of [base, ...addresses]) {
    const url = new URL(address, base);
    url.hash = '';
    if (url.protocol === 'blob:' || url.origin !== origin || named.has(url.href) || !(KEPT.test(url.pathname) || url.pathname.endsWith('/'))) continue;
    named.add(url.href);
    files.push(url.href);
  }
  return files;
}

const named = new Set();
export async function keepForOffline() {
  const worker = globalThis.navigator?.serviceWorker;
  if (!worker) return;
  const { active } = await worker.ready; // Never on a local server, which has no offline cache.
  await quiet();
  const page = { base: new URL('./', location.href).href, origin: location.origin };
  const files = filesToKeep(performance.getEntriesByType('resource').map(entry => entry.name), page, named);
  if (files.length) active.postMessage({ keep: files });
}
