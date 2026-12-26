import { loadingScreen, paintLoading } from './loading-screen.mjs';
import { gameUi } from './ui-browser.mjs';

// The offline copy is made from this list, and a mission's files are more than the usual 250.
performance.setResourceTimingBufferSize?.(1500);
// This small entry point paints before downloading/evaluating the game's module graph.
loadingScreen.begin();
registerOfflineCache();
try {
  gameUi.start();
  await import('./intro/start.js');
  await paintLoading();
  await import('./game.mjs');
  // (The page's own watch for a line gone silent, in index.html.)
  globalThis.bootWatch = clearInterval(globalThis.bootWatch);
} catch (error) {
  console.error('Could not load Immune Protocol', error);
  // The first visit after a deploy can be answered by the worker of the deploy before, which mixes the two.
  if (error instanceof SyntaxError && navigator.serviceWorker?.controller && once('immune-protocol.reloaded')) await startOver();
  loadingScreen.fail('The lab lost its connection. Check your connection and retry loading.');
}

// The installed app's offline cache (sw.js). Not on a local development server, where a cached
// module would hide the edit just made; add ?sw=1 there to try it.
function registerOfflineCache() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (local && new URLSearchParams(location.search).get('sw') !== '1') return;
  // After the page has loaded, so the cache's own downloads never compete with the game's.
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Offline cache unavailable', error)), { once: true });
}

function once(key) {
  try { if (sessionStorage.getItem(key)) return false; sessionStorage.setItem(key, '1'); return true; } catch { return false; }
}
// Under this deploy's own worker, which asks the server for all of it.
async function startOver() {
  const worker = navigator.serviceWorker;
  const taken = new Promise(resolve => worker.addEventListener('controllerchange', resolve, { once: true }));
  worker.register('./sw.js').catch(() => {});
  await Promise.race([taken, new Promise(resolve => setTimeout(resolve, 8000))]);
  location.reload();
}
