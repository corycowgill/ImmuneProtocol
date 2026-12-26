// The modules a launch needs, those of the loading screen first and then in the order they are found, for the
// <link rel="modulepreload"> list in dist/index.html: with it the browser asks for them all at once
// instead of a level of imports at a time. After adding or removing a module:
//   node tools/performance/module-preload.mjs --write
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dist = new URL('../../dist/', import.meta.url);
const page = new URL('index.html', dist);
const START = 'boot.mjs';
const LINK = /^ *<link rel="modulepreload" href="([^"]+)">\n/gm;
const IMPORTS = /^\s*(?:import|export)\s(?:[^'";]*?\sfrom\s*)?['"](\.[^'"]+)['"]/gm;
const SMALL = /(?:^|[;}])\s*(?:import|export)\s*(?:[\w*${},\s]*from\s*)?['"](\.[^'"]+)['"]/g; // Minified vendor files.

// `whole`: with what the start-up file fetches once the loading screen is up. Without, only what has to
// be in before its first line can run.
export function launchModules({ whole = true } = {}) {
  const found = new Set(whole ? launchModules({ whole: false }) : [START]);
  for (const path of found) {
    const source = readFileSync(new URL(path, dist), 'utf8');
    const paths = [...source.matchAll(path.startsWith('vendor/') ? SMALL : IMPORTS)].map(match => match[1]);
    if (whole && path === START) paths.push(...[...source.matchAll(/await import\('([^']+)'\)/g)].map(match => match[1]));
    for (const next of paths) found.add(new URL(next, new URL(path, dist)).href.slice(dist.href.length));
  }
  return [...found];
}

export const listedModules = () => [...readFileSync(page, 'utf8').matchAll(LINK)].map(match => match[1]);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const modules = launchModules();
  if (process.argv.includes('--write')) {
    const html = readFileSync(page, 'utf8');
    const links = modules.map(path => `  <link rel="modulepreload" href="${path}">\n`).join('');
    const bare = html.replace(LINK, '');
    // After the styles, which the loading screen needs first.
    const place = bare.indexOf('\n', bare.lastIndexOf('<link rel="stylesheet"')) + 1;
    writeFileSync(page, bare.slice(0, place) + links + bare.slice(place));
  }
  console.log(modules.length + ' modules');
}
