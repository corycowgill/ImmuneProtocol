// Pure number work (simplifying a model, painting a tissue texture or a weapon's finish, a synthesised
// sound) handed to a worker, so that the page does not wait for it. offThread() rejects where there
// is no such worker; every caller can do the same work here instead, in pieces.
const IDLE_MS = 15000;
let worker = null, broken = typeof Worker === 'undefined', asked = 0, idle = 0;
const waiting = new Map();

function stop(error) {
  worker?.terminate();
  worker = null;
  for (const { reject } of waiting.values()) reject(error);
  waiting.clear();
}

export function offThread(task, given) {
  return new Promise((resolve, reject) => {
    if (broken) { reject(new Error('No worker')); return; }
    try {
      worker ??= Object.assign(new Worker(new URL('./loading-worker.mjs', import.meta.url), { type: 'module' }), {
        onmessage({ data: { id, made, error } }) {
          const asker = waiting.get(id);
          waiting.delete(id);
          if (error) asker?.reject(new Error(error)); else asker?.resolve(made);
          // Its memory goes back once nothing more comes.
          clearTimeout(idle);
          if (!waiting.size) idle = setTimeout(() => stop(), IDLE_MS);
        },
        // An old browser without module workers, or a file that did not arrive.
        onerror() { broken = true; stop(new Error('The worker did not start')); },
      });
      clearTimeout(idle);
      const id = ++asked;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, task, given });
    } catch (error) {
      broken = true;
      reject(error);
    }
  });
}
