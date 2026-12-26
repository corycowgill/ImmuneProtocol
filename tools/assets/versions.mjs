// Keeps returning players from seeing an old file under a rebuilt one's address. The offline cache
// (dist/sw.js) keeps models, pictures and sounds under their address and seldom asks again, so what an
// address stands for must never change. versions.json records what each stood for when it was last
// agreed. After rebuilding a file, give it a new version in dist/asset-versions.mjs (or a new name),
// then run
//
//   node tools/assets/versions.mjs
//
// It refuses while a file has changed and its address has not. server/asset-versions.test.mjs says so too.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { versionQuery } from '../../dist/asset-versions.mjs';

const assets = new URL('../../dist/assets/', import.meta.url), record = new URL('versions.json', import.meta.url);

// How the game asks for a file (its loaders are held to this by the test).
export function address(file) {
  const [folder, name] = [file.split('/')[0], file.split('/').at(-1).split('.')[0]];
  const id = folder === 'enemies' ? name : file.startsWith('suits/rigged/') ? 'suits'
    : folder === 'weapons' ? (file.endsWith('.glb') ? 'weapons' : 'weathering') : file === 'companions/drone.glb' ? 'drone' : '';
  return file + versionQuery(id);
}

// Everything the offline cache keeps: films stream, and are not in it.
export const addresses = () => Object.fromEntries(readdirSync(assets, { recursive: true })
  .map(file => file.replaceAll('\\', '/')).filter(file => /\.(?:glb|webp|png|jpg|svg|woff2|mp3|flac|wav)$/.test(file)).sort()
  .map(file => [address(file), createHash('sha256').update(readFileSync(new URL(file, assets))).digest('hex').slice(0, 16)]));
export const recorded = () => JSON.parse(readFileSync(record, 'utf8'));

// The addresses that now stand for something else.
export const stale = (now, before) => Object.keys(now).filter(address => before[address] && before[address] !== now[address]);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const now = addresses(), changed = stale(now, recorded());
  if (changed.length) {
    console.error('Changed, but still at the address that players have the old one under:\n  ' + changed.join('\n  ')
      + '\nGive each a new version in dist/asset-versions.mjs, or a new name.');
    process.exitCode = 1;
  } else {
    writeFileSync(record, JSON.stringify(now, null, 1) + '\n');
    console.log(Object.keys(now).length + ' addresses recorded');
  }
}
