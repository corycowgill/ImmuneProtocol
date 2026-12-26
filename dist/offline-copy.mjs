import { quiet } from './background-work.mjs';

// What the offline cache (sw.js) should hold: the files this page has fetched, which the worker copies
// out of the browser's own cache. Named once the menu is up, when all of the code is in, so that a
// launch without a connection finds one deploy's code and not parts of two; and again when everything
// else is, for a first visit, whose files the worker did not see. Films are left out: they stream.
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
