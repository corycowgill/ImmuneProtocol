// Work done outside play: unpacking models, building arenas, compiling shaders, photographing the
// arsenal. It shares the page's one main thread and the one WebGL renderer with the menu and with
// the game, so there are two rules, kept here:
//   - it is done in short pieces with a rest() between them, so the menu stays smooth;
//   - it never touches a running mission: a piece due while one is played waits until it is over.

// A piece should stay near one frame.
const SLICE_MS = 12;
let playing = () => false;
let sliceStart = 0;
// Timers of a page in a background tab run once a second at most, which would stretch loading into many
// minutes there; a message to itself is not held back.
export const nextTask = () => new Promise(resolve => {
  if (!globalThis.document?.hidden) { setTimeout(resolve, 0); return; }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});

// game.mjs says when a mission is being played.
export function playIs(test) { playing = test; }

// Resolves at once outside play, and otherwise when the mission is over.
export async function quiet(poll = 300) {
  while (playing()) await new Promise(resolve => setTimeout(resolve, poll));
}

// Hands the main thread back if this piece has gone on long enough.
export async function rest() {
  if (performance.now() - sliceStart >= SLICE_MS || playing()) await breath();
}
// The same however short the piece was. For drawing on a canvas: that only notes what to paint, and
// does the painting when the task ends.
export async function breath() {
  await nextTask();
  await quiet();
  sliceStart = performance.now();
}

// Long building work is written as a generator that yields between its pieces, so the same code can
// run straight through (tools, tests) or with rests between the pieces (the game). It may yield a
// promise of something that saves it work; run straight through, it does without.
export function allAtOnce(work) {
  let step;
  do step = work.next(); while (!step.done);
  return step.value;
}
export async function bitByBit(work, pause = rest) {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (step.value) await step.value;
    await pause();
  }
}

// What a dropped piece of work ends with (see WorkLane).
export class Dropped extends Error {}

// One job at a time for everything that needs the renderer, the most urgent first. A job runs
// `run(turn)` and awaits turn() wherever it can safely be interrupted: something more urgent makes
// it end there and start over later. A job that must not be cut short is added with `keep`.
// Jobs ranked below URGENT are nobody's wait, and start only while `idle()` holds.
export const URGENT = 10;
export class WorkLane {
  constructor({ idle = () => true, pause = rest } = {}) {
    Object.assign(this, { idle, pause, jobs: [], current: null });
  }

  // Queues a job, or makes the one already waiting under that name more urgent. Resolves to what
  // the job returns.
  add(name, run, { rank = 0, keep = false } = {}) {
    // A cancelled job still in the list is running to its next turn and can only end in Dropped.
    let job = this.jobs.find(other => other.name === name && !other.cancelled);
    if (job) job.rank = Math.max(job.rank, rank);
    else {
      job = { name, run, rank, keep, dropped: false, cancelled: false };
      job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
      // Nobody has to listen to background work.
      job.promise.catch(() => {});
      this.jobs.push(job);
    }
    const { current } = this;
    if (current && current !== job && !current.keep && current.rank < job.rank) current.dropped = true;
    this.pump();
    return job.promise;
  }

  // Takes jobs off the list, stopping one that is running at its next turn.
  cancel(test) {
    for (const job of [...this.jobs]) {
      if (job.keep || !test(job.name)) continue;
      job.cancelled = job.dropped = true;
      if (job !== this.current) this.end(job, 'reject', new Dropped(job.name));
    }
  }

  end(job, how, value) {
    this.jobs.splice(this.jobs.indexOf(job), 1);
    job[how](value);
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    while (this.jobs.length) {
      const job = this.jobs.reduce((best, other) => other.rank > best.rank ? other : best);
      if (job.rank < URGENT && !this.idle()) {
        await new Promise(resolve => setTimeout(resolve, 100));
        continue;
      }
      this.current = job;
      job.dropped = job.cancelled;
      try {
        const value = await job.run(async () => {
          await this.pause();
          if (job.dropped) throw new Dropped(job.name);
        });
        this.end(job, 'resolve', value);
      } catch (error) {
        if (!(error instanceof Dropped) || job.cancelled) this.end(job, 'reject', error);
      }
      this.current = null;
    }
    this.pumping = false;
  }
}
