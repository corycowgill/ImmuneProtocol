import assert from 'node:assert/strict';
import test from 'node:test';
import { GameAudio, ROOMS, ceilingCurve, heardFrom, samplesOf } from '../dist/audio.mjs';
import { campaignAreas } from '../dist/mission-text.mjs';

// A context that only remembers what was made and wired to what.
class FakeContext {
  constructor() { this.state = 'running'; this.currentTime = 1; this.sampleRate = 48000; this.destination = this.node('destination'); }
  param(value) {
    return { value, setTargetAtTime(to) { this.value = to; }, setValueAtTime(to) { this.value = to; }, linearRampToValueAtTime(to) { this.value = to; }, exponentialRampToValueAtTime(to) { this.value = to; }, cancelScheduledValues() {} };
  }
  node(kind) {
    return { kind, to: [], gain: this.param(1), frequency: this.param(350), Q: this.param(1), pan: this.param(0), playbackRate: this.param(1), threshold: this.param(0), ratio: this.param(0),
      connect(next) { this.to.push(next); return next; }, disconnect() { this.to = []; }, start() {}, stop() { this.stopped = true; }, addEventListener() {} };
  }
  createGain() { return this.node('gain'); }
  createBiquadFilter() { return this.node('filter'); }
  createConvolver() { return this.node('convolver'); }
  createWaveShaper() { return this.node('shaper'); }
  createDynamicsCompressor() { return this.node('compressor'); }
  createStereoPanner() { return this.node('panner'); }
  createBufferSource() { return this.node('source'); }
  createBuffer(channels, length) { const data = Array.from({ length: channels }, () => new Float32Array(length)); return { numberOfChannels: channels, length, getChannelData: i => data[i] }; }
  async resume() {}
}

async function stage(area = 'heart', small = false) {
  const saved = globalThis.AudioContext; let context;
  globalThis.AudioContext = function () { return context = new FakeContext(); };
  const audio = new GameAudio(), played = [];
  audio.prepare = async () => [];
  audio.startMusic = audio.syncRoom = () => {};
  audio.samples = { has: () => true, get: () => ({ duration: 1 }) };
  try { await audio.unlock(); } finally { if (saved) globalThis.AudioContext = saved; else delete globalThis.AudioContext; }
  const { createBufferSource } = context;
  const playSample = audio.playSample.bind(audio);
  audio.playSample = (name, volume, options = {}) => { const voice = playSample(name, volume, options); played.push({ name, volume, ...options, voice }); return voice; };
  assert.ok(createBufferSource);
  audio.setActive(true);
  await audio.setRoom(area, small);
  return { audio, context, played };
}
// Every way from a node to the speakers.
const paths = (node, seen = []) => node.kind === 'destination' ? [[...seen, node]] : node.to.flatMap(next => paths(next, [...seen, node]));
const attack = (distance, behind = false) => ({ type: 'enemyAttack', enemyType: 'virus', stage: 'windup', distance, pan: 0, behind });

test('a sound is placed by distance, side and whether it is at the player\'s back', () => {
  const at = (x, z, yaw = 0) => heardFrom({ x, z }, { x: 0, z: 0, yaw });
  assert.deepEqual(at(0, -10), { distance: 10, pan: 0, behind: false }); // Yaw 0 looks along -z.
  assert.equal(at(0, 10).behind, true);
  assert.equal(at(10, 0).pan, 1);
  assert.equal(at(-10, 0).pan, -1);
  assert.equal(at(10, 0).behind, false, 'a sound at the side is not behind');
  assert.equal(at(0, 10, Math.PI).behind, false, 'turned round, it is in front');
  assert.equal(at(0, .5).behind, false, 'nor is one at the player\'s own feet');
});

test('every arena has a chamber of its own; Low and phones share one short echo, the same in both ears', () => {
  for (const area of [...campaignAreas, 'brain']) assert.ok(ROOMS[area], area + ' has no room');
  const rate = 24000;
  for (const area of [...Object.keys(ROOMS), 'small']) {
    const data = samplesOf(`room/${area}/${rate}`), ears = area === 'small' ? 1 : 2, length = data.length / ears;
    assert.ok(data.every(Number.isFinite), area);
    assert.ok(length / rate < (area === 'small' ? .4 : 1.9), `${area}: ${length / rate} s`);
    for (let ear = 0; ear < ears; ear++) {
      const side = data.subarray(ear * length, (ear + 1) * length), energy = part => part.reduce((sum, v) => sum + v * v, 0);
      assert.ok(Math.abs(energy(side) - 1) < .08, `${area}: every room is as loud as the next, ${energy(side)}`);
      assert.ok(energy(side.subarray(0, 120)) === 0, area + ': the echo comes after the sound');
      assert.ok(energy(side.subarray(-240)) < 1e-4, area + ': it dies away and is not cut off');
    }
    if (ears === 2) assert.ok(data.subarray(0, length).some((v, i) => Math.abs(v - data[length + i]) > .01), area + ' is wide');
  }
});

test('the effects slider, mute and a pause govern every sound and its echo', async () => {
  const { audio, played } = await stage();
  for (const event of [attack(3), attack(40, true), { type: 'shot', weapon: 'carbine' }, { type: 'shot', weapon: 'shotgun' }, { type: 'shot', teammate: true, weapon: 'sniper', distance: 30 },
    { type: 'explosion', distance: 20 }, { type: 'kill', enemyType: 'virus', source: 'player', distance: 9, run: 3 }, { type: 'boss', stage: 'warning', distance: 30 }]) {
    audio.enemyCueAt.clear();
    audio.play(event);
  }
  assert.ok(played.length > 9);
  for (const { name, voice } of played) {
    const ways = paths(voice.source);
    assert.ok(ways.length, name + ' is heard');
    for (const way of ways) assert.ok(way.includes(audio.effectsBus) && way.includes(audio.master), name + ' goes round the effects bus');
    for (const way of ways) assert.ok(!way.includes(audio.musicTone), name + ' is never muffled with the music');
  }
  assert.ok(paths(audio.room).every(way => way.includes(audio.effectsBus)));
  audio.setActive(false);
  assert.equal(audio.effectsBus.gain.value, 0, 'a pause closes the echo with the rest');
});

test('a threat reaches the ear at its whole level and treble from any distance', async () => {
  const { audio } = await stage();
  for (const distance of [0, 5, 10, 20, 35, 60]) for (const behind of [false, true]) {
    const way = audio.wayOf({ distance, behind }, audio.threatWays);
    const direct = way.to.find(node => node.to.includes(audio.effectsBus)), echo = way.to.find(node => node !== direct);
    assert.ok(direct.gain.value >= 1, `${distance} m: ${direct.gain.value}`);
    assert.ok(echo.gain.value < direct.gain.value * .4, 'its echo stays well under it');
    assert.equal(way.kind, behind ? 'filter' : 'gain', 'nothing dulls one in front');
    // Behind it is darker, but the level it gains makes up most of the treble it loses.
    if (behind) assert.ok(direct.gain.value * 10 ** (way.gain.value / 20) > .8);
  }
  // What does not threaten grows duller with distance, and more echo than sound.
  const tones = [3, 12, 20, 40].map(distance => audio.wayOf({ distance }).frequency.value);
  assert.ok(tones[1] > tones[2] && tones[2] > tones[3]);
});

test('the heart is heard near the end only, and stops at once on healing, in a pause and in death', async () => {
  const { audio, context, played } = await stage(), beats = () => played.filter(({ name }) => name === 'suit/heartbeat');
  const live = health => { context.currentTime += 1 / 60; audio.vitals({ health, maxHealth: 100, alive: health > 0 }); };
  for (let i = 0; i < 300; i++) live(40);
  assert.equal(beats().length, 0);
  assert.ok(audio.musicTone.frequency.value > 3000, 'and the music is clear');
  for (let i = 0; i < 300; i++) live(20);
  const slow = beats().length;
  assert.ok(slow >= 4 && slow <= 7, slow + ' beats in five seconds');
  assert.ok(beats().every(({ volume }) => volume < .5));
  assert.ok(audio.musicTone.frequency.value < 3000);
  for (let i = 0; i < 300; i++) live(5);
  assert.ok(beats().length - slow > slow, 'faster toward the end');
  const last = beats().at(-1).voice.source;
  live(60);
  assert.ok(last.stopped, 'healed: the beat under way is cut');
  assert.ok(audio.musicTone.frequency.value > 3000);
  for (const quiet of [() => audio.setActive(false), () => live(0)]) {
    audio.setActive(true);
    context.currentTime += 3; live(20);
    const beat = beats().at(-1).voice.source, count = beats().length;
    assert.ok(!beat.stopped);
    quiet();
    assert.ok(beat.stopped);
    assert.ok(audio.musicTone.frequency.value > 3000, 'the music of a menu is not muffled');
    context.currentTime += 3;
    audio.vitals({ health: audio.active ? 0 : 20, maxHealth: 100, alive: false });
    assert.equal(beats().length, count);
  }
});

test('kills in quick succession climb a scale; a lone kill sounds as it always did', async () => {
  const { audio, played } = await stage();
  const note = run => { played.length = 0; audio.play({ type: 'kill', source: 'player', enemyType: 'virus', distance: 9, pan: 0, run }); return played.find(({ name }) => name === 'weapon/kill-note'); };
  assert.equal(note(1), undefined);
  assert.ok(played.some(({ name }) => name === 'weapon/kill'));
  let before = 0;
  for (let run = 2; run <= 9; run++) { const { rate, volume } = note(run); assert.ok(rate > before, `kill ${run}`); assert.ok(volume < .25); before = rate; }
  assert.equal(note(40).rate, before, 'the scale has a top');
  assert.equal(note(undefined), undefined, 'a turret\'s or a teammate\'s kill has no note');
});

test('nothing clips: loud peaks are bent under full scale and everything else is left alone', () => {
  const curve = ceilingCurve(), at = x => { const i = (x / 4 + 1) / 2 * (curve.length - 1), k = Math.min(curve.length - 2, Math.floor(i)); return curve[k] + (curve[k + 1] - curve[k]) * (i - k); };
  for (let x = -.67; x <= .67; x += .01) assert.ok(Math.abs(at(x) - x) < 1e-5);
  assert.ok(curve.every((v, i) => Math.abs(v) < .9 && (!i || v >= curve[i - 1])), 'a decibel under full scale');
});
