const byId = id => document.getElementById(id);
// (A background tab paints nothing and gets no frame until it is looked at: its loading goes on without.)
export const paintLoading = () => new Promise(resolve => {
  requestAnimationFrame(() => setTimeout(resolve, 0));
  setTimeout(resolve, 1000);
});
const quotes = [
  'Please keep all arms and legs inside the bloodstream.',
  'You are now smaller than the fine print in your insurance policy.',
  'The host has 37 trillion cells. Try to leave most of them intact.',
  'Friendly reminder: the bacteria did not book this appointment.',
  'Loading tiny weapons. They still count as carry-on luggage.',
  'Your mission is internal. Your screaming can be external.',
  'Do not feed the pathogens. Especially after mitosis.',
  'The immune system called for backup. Apparently, that is you.',
  'If you can read this, the miniaturizer has not hit your glasses yet.',
  'Please wash your hands before entering the hands.',
  'Warning: the stomach does not validate parking.',
  'Tiny soldier. Full-sized attitude problem.',
];
let quote = Math.floor(Math.random() * quotes.length);
let rotation;
let percent = 0;
// How long each status stayed on screen, for profiling load times. A finished load logs its
// breakdown to the console and keeps the latest one in window.__loadTimings.
let timing = null;
function markStage(status) {
  if (!timing || !status || status === timing.status) return;
  const now = performance.now();
  if (timing.status) timing.stages.push({ stage: timing.status, ms: Math.round(now - timing.since) });
  timing.status = status;
  timing.since = now;
}
function turnQuotes() {
  clearInterval(rotation);
  const change = () => { byId('loading-quote').textContent = quotes[quote++ % quotes.length]; };
  change();
  rotation = setInterval(change, 6500);
}

export const loadingScreen = {
  begin(title = 'Small soldier. Big problems.', detail = 'Preparing your microscopic arsenal and the world inside the host.', mode = 'SYSTEM INITIALIZATION') {
    clearInterval(rotation);
    const screen = byId('startup-load');
    screen.hidden = false;
    screen.setAttribute('aria-busy', 'true');
    byId('app').inert = true;
    // The default two-line heading is authored in HTML; mission names stay plain text.
    if (mode !== 'SYSTEM INITIALIZATION') byId('loading-title').textContent = title;
    byId('loading-detail').textContent = detail;
    byId('loading-mode').textContent = mode;
    byId('startup-retry').hidden = true;
    byId('startup-progress').hidden = byId('startup-percent').hidden = false;
    percent = 0;
    timing = { mode, start: performance.now(), since: performance.now(), status: null, stages: [] };
    this.progress(0, 'Checking the injection manifest');
    turnQuotes();
  },
  progress(value, status) {
    percent = Math.max(percent, Math.min(100, Math.round(value)));
    byId('startup-progress').value = percent;
    byId('startup-percent').textContent = percent + '%';
    if (status) byId('startup-status').textContent = status;
    markStage(status);
    const thresholds = [15, 75, 95, 100];
    document.querySelectorAll('.loading-stages li').forEach((stage, i) => stage.toggleAttribute('data-complete', percent >= thresholds[i]));
  },
  async finish() {
    this.progress(100, 'All systems ready. Stay microscopic.');
    await paintLoading();
    if (timing) {
      markStage('done');
      const total = Math.round(performance.now() - timing.start);
      const sincePageLoad = Math.round(performance.now());
      globalThis.__loadTimings = { mode: timing.mode, total, sincePageLoad, stages: timing.stages };
      console.info('[load] ' + timing.mode + ': ' + total + ' ms (' + sincePageLoad + ' ms since the page opened)');
      console.table(timing.stages);
      timing = null;
    }
    clearInterval(rotation);
    byId('startup-load').hidden = true;
    byId('startup-load').setAttribute('aria-busy', 'false');
    byId('app').inert = false;
  },
  // `retry`: what the button does; by default the page starts over.
  fail(message, retry = () => location.reload()) {
    clearInterval(rotation);
    byId('startup-status').textContent = message;
    byId('startup-load').setAttribute('aria-busy', 'false');
    byId('startup-retry').hidden = false;
    byId('startup-retry').onclick = retry;
    byId('startup-retry').focus();
  },
  // The same in place: resolves when the player asks to try again, with the bar where it was.
  askRetry(message) {
    return new Promise(resolve => this.fail(message, () => {
      byId('startup-retry').hidden = true;
      byId('startup-load').setAttribute('aria-busy', 'true');
      turnQuotes();
      resolve();
    }));
  },
};
