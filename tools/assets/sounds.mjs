// Packs every sound effect (dist/assets/sfx/**.wav) as FLAC beside it: the same samples in 60% of the
// bytes, which the web host does not save by itself. The .wav stays, for browsers that cannot read
// FLAC (audio.mjs). Needs ffmpeg. server/sounds.test.mjs fails when a .wav changed and this was not run.
//
//   node tools/assets/sounds.mjs
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const folder = fileURLToPath(new URL('../../dist/assets/sfx/', import.meta.url));
let before = 0, after = 0;
for (const name of readdirSync(folder, { recursive: true }).filter(name => name.endsWith('.wav'))) {
  const wav = folder + name, flac = wav.replace(/wav$/, 'flac');
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-i', wav, '-map_metadata', '-1', '-fflags', '+bitexact',
    '-flags:a', '+bitexact', '-c:a', 'flac', '-compression_level', '12', flac], { stdio: 'inherit' });
  before += statSync(wav).size;
  after += statSync(flac).size;
}
console.log(`${(before / 1e6).toFixed(1)} MB of WAV, ${(after / 1e6).toFixed(1)} MB of FLAC`);
