import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { GameAudio } from '../dist/audio.mjs';

const dist = new URL('../dist/', import.meta.url);

// FLAC keeps a checksum of the samples it was made from.
test('every sound is packed from the recording beside it, sample for sample', async () => {
  const folder = new URL('assets/sfx/', dist);
  const sounds = (await readdir(folder, { recursive: true })).filter(name => name.endsWith('.wav'));
  assert.ok(sounds.length > 50);
  for (const name of sounds) {
    const wav = await readFile(new URL(name, folder)), flac = await readFile(new URL(name.replace(/wav$/, 'flac'), folder));
    let at = 12;
    while (wav.toString('latin1', at, at + 4) !== 'data') at += 8 + wav.readUInt32LE(at + 4) + wav.readUInt32LE(at + 4) % 2;
    const samples = wav.subarray(at + 8, at + 8 + wav.readUInt32LE(at + 4));
    assert.equal(flac.toString('latin1', 0, 4), 'fLaC');
    assert.equal(flac.subarray(26, 42).toString('hex'), createHash('md5').update(samples).digest('hex'), name + ' changed: run node tools/assets/sounds.mjs');
  }
});

// The game's sounds as a browser would get them: `reads(name, bytes)` says what it can decode.
async function prepared(reads, audio = new GameAudio()) {
  const saved = { fetch: globalThis.fetch, OfflineAudioContext: globalThis.OfflineAudioContext }, asked = [];
  globalThis.fetch = async url => { asked.push(url.split('/assets/')[1]); return new Response(await readFile(new URL(url))); };
  globalThis.OfflineAudioContext = class {
    createBuffer(channels, length) { const data = new Float32Array(length); return { length, getChannelData: () => data }; }
    async decodeAudioData(bytes) {
      const kind = Buffer.from(bytes, 0, 4).toString('latin1');
      if (!reads(kind)) throw new DOMException('Unable to decode audio data', 'EncodingError');
      return { kind };
    }
  };
  try { return { audio, asked, music: await audio.prepare() }; } finally { Object.assign(globalThis, saved); }
}

test('a browser that cannot read FLAC plays the WAV of every sound, and one that can never fetches it', async () => {
  const recordings = (await readdir(new URL('assets/sfx/', dist), { recursive: true })).filter(name => name.endsWith('.wav')).map(name => name.slice(0, -4)).sort();
  const heard = audio => [...audio.samples].filter(([, buffer]) => buffer.kind);
  const usual = await prepared(() => true);
  assert.deepEqual([...new Set(heard(usual.audio).map(([name]) => name))].sort(), recordings);
  assert.ok(heard(usual.audio).every(([, { kind }]) => kind === 'fLaC') && !usual.asked.some(name => name.endsWith('.wav')));

  const old = await prepared(kind => kind !== 'fLaC');
  assert.deepEqual([...new Set(heard(old.audio).map(([name]) => name))].sort(), recordings);
  assert.ok(heard(old.audio).every(([, { kind }]) => kind === 'RIFF'));
  assert.equal(old.music.filter(Boolean).length, 2);
  assert.ok(old.audio.assetsReady, 'nothing is missing, so the next mission does not ask again');

  const deaf = await prepared(() => false);
  assert.equal(heard(deaf.audio).length, 0);
  assert.equal(deaf.audio.assetsReady, null, 'and what cannot be had is asked for again');
});
