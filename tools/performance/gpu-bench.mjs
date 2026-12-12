// Measures the game's real GPU time in Chrome with vsync off, pass by pass, in every arena, and
// takes repeatable pictures of each view. Needs a graphics card, Chrome and `npm ci` (for ws).
//   node tools/performance/gpu-bench.mjs [--out folder] [--areas artery,brain] [--views ahead,back]
//     [--size 1920x1080] [--quality high|low] [--frames 60] [--no-pictures] [--headed] [--setup "js"]
// Pictures and results.json land in --out; compare two runs' pictures to see what a change did.
// CHROME points at another Chromium. --setup runs JavaScript in the page first (world = __bench.world).
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf('--' + name); return at < 0 ? fallback : args[at + 1]; };
const flag = name => args.includes('--' + name);
const out = option('out', null), frames = Number(option('frames', 60));
const areas = option('areas', 'artery,junction,heart,lungs,stomach,intestines,colon,lymph,ear,brain').split(',');
const VIEWS = { ahead: {}, back: { yaw: 180 }, side: { yaw: 90 }, floor: { pitch: -.6, crowd: 6 }, empty: { crowd: 0 }, crowd: { crowd: 40 }, boss: { boss: true }, horde: { crowd: 0, horde: 80 } };
const views = option('views', 'ahead,back').split(',');
const port = 8100 + Math.floor(Math.random() * 800), devtools = port + 900;
const chrome = process.env.CHROME ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
const server = spawn(process.execPath, [fileURLToPath(new URL('./serve.mjs', import.meta.url))], { env: { ...process.env, PORT: port }, stdio: 'ignore' });
const profile = await mkdtemp(join(tmpdir(), 'immune-bench-'));
const [width, height] = option('size', '1920x1080').split('x');
const browser = spawn(chrome, [...(flag('headed') ? [] : ['--headless=new']), `--remote-debugging-port=${devtools}`, `--user-data-dir=${profile}`,
  `--window-size=${width},${height}`, '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--disable-frame-rate-limit', '--disable-gpu-vsync', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion', 'about:blank'], { stdio: 'ignore' });
let socket, code = 0;
try {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    await new Promise(resolve => setTimeout(resolve, 200));
    target = await fetch(`http://127.0.0.1:${devtools}/json`).then(r => r.json()).then(list => list.find(page => page.type === 'page'), () => null);
  }
  if (!target) throw new Error('Chrome did not start');
  socket = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 1 << 28 });
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  let id = 0;
  const waiting = new Map();
  socket.on('message', text => {
    const message = JSON.parse(text);
    if (message.id) { waiting.get(message.id)?.(message); waiting.delete(message.id); }
    else if (message.method === 'Runtime.exceptionThrown') console.error('page error:', message.params.exceptionDetails.exception?.description);
    else if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) console.error('page', message.params.type + ':', message.params.args.map(arg => arg.value ?? arg.description).join(' ').slice(0, 1500));
  });
  const send = (method, params = {}) => new Promise(resolve => { waiting.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/__gpu?size=${width}x${height}&quality=${option('quality', 'high')}` });
  for (let i = 0; i < 600 && !await evaluate('!!window.__bench'); i++) await new Promise(resolve => setTimeout(resolve, 200));
  await evaluate('__bench.ready');
  console.log(await evaluate('__bench.gpu'), 'timer queries:', await evaluate('__bench.timer'));
  if (option('setup')) await evaluate(`(async world => { ${option('setup')} })(__bench.world)`);
  if (out) await mkdir(out, { recursive: true });
  const rows = [];
  for (const area of areas) for (const view of views) {
    const stage = await evaluate(`__bench.stage('${area}', ${JSON.stringify(VIEWS[view])})`);
    if (flag('ab')) {
      // The --setup variant against the game as it is, turn and turn about in one page, so the
      // graphics card's clock drifting between runs cannot pass for a difference.
      const sides = { now: [], variant: [] };
      for (let round = 0; round < 12; round++) for (const side of round % 2 ? ['variant', 'now'] : ['now', 'variant']) {
        await evaluate(`__bench.variant(${side === 'variant'})`);
        sides[side].push(await evaluate(`__bench.measure(${frames})`));
      }
      await evaluate('__bench.variant(false)');
      const middle = (list, key) => list.map(row => key(row)).sort((a, b) => a - b)[list.length >> 1].toFixed(2);
      for (const [side, list] of Object.entries(sides)) console.log(`${area.padEnd(10)} ${view.padEnd(6)} ${side.padEnd(8)} gpu ${middle(list, r => r.gpu)} scene ${middle(list, r => r.passes.scene)} cpu ${middle(list, r => r.cpu)} calls ${list[0].calls} tris ${list[0].triangles}`);
      continue;
    }
    const row = { view, ...await evaluate(`__bench.measure(${frames})`) };
    if (flag("wall")) Object.assign(row, await evaluate("__bench.wall()"));
    if (flag("draws")) console.log((await evaluate("__bench.draws()")).join("\n"));
    rows.push(row);
    console.log(`${area.padEnd(10)} ${view.padEnd(6)} ${stage.pixels} gpu ${row.gpu} (p95 ${row.gpu95}) cpu ${row.cpu} gap ${row.gap} calls ${row.calls} tris ${row.triangles} programs ${row.programs} | ${Object.entries(row.passes).map(([k, v]) => k + ' ' + v).join('  ')}${row.synced ? ` | wall synced ${row.synced} queued ${row.queued}` : ""}`);
    if (out && !flag('no-pictures')) {
      await evaluate(`__bench.stage('${area}', ${JSON.stringify(VIEWS[view])})`);
      const save = async (suffix = '') => {
        const image = await evaluate('__bench.capture()');
        await writeFile(join(out, `${area}-${view}${suffix}.png`), Buffer.from(image.split(',')[1], 'base64'));
      };
      await save();
      // --setup may define __bench.variant(on): the same frozen frame drawn another way, then back.
      if (await evaluate('!!__bench.variant')) {
        await evaluate('__bench.variant(true)');
        await save('.variant');
        await evaluate('__bench.variant(false)');
        await save('.again');
      }
    }
  }
  if (out) await writeFile(join(out, 'results.json'), JSON.stringify(rows, null, 1));
  if (!rows.length) rows.push({ gpu: 0, cpu: 0 });
  const mean = rows.reduce((sum, row) => sum + row.gpu, 0) / rows.length;
  console.log(`mean gpu ${mean.toFixed(2)} ms, mean cpu ${(rows.reduce((sum, row) => sum + row.cpu, 0) / rows.length).toFixed(2)} ms`);
} catch (error) {
  console.error(error);
  code = 1;
} finally {
  socket?.close();
  browser.kill();
  server.kill();
  await new Promise(resolve => setTimeout(resolve, 800));
  await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
process.exit(code);
