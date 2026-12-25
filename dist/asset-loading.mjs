import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/meshopt_decoder.mjs';
import { quiet } from './background-work.mjs';

// This budget is selected before the first model request, not after the menu loads.
// The override is useful for checking the same path in a desktop browser.
export function constrainedDevice(nav = {}, search = '', hostname = '') {
  if (['localhost', '127.0.0.1', '[::1]'].includes(hostname) && new URLSearchParams(search).get('memory') === 'low') return true;
  return /iPhone|iPad|iPod|Android/i.test(nav.userAgent ?? '') ||
    (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

export const LOW_MEMORY = constrainedDevice(globalThis.navigator, globalThis.location?.search, globalThis.location?.hostname);
export const MAX_TEXTURE_SIZE = LOW_MEMORY ? 512 : Infinity;
export const assetLoadingStats = { active: 0, peak: 0, reducedImages: 0, sourceBytes: 0, retainedBytes: 0 };

// Keep a decode/resize inside its slot so pending GLBs cannot all expand at once.
export function createAssetQueue(limit = 1, stats = { active: 0, peak: 0 }) {
  const pending = [];
  const pump = () => {
    while (stats.active < limit && pending.length) {
      const { task, resolve, reject } = pending.shift();
      stats.active++; stats.peak = Math.max(stats.peak, stats.active);
      const finish = () => { stats.active--; pump(); };
      Promise.resolve().then(task).then(value => { finish(); resolve(value); }, error => { finish(); reject(error); });
    }
  };
  return task => new Promise((resolve, reject) => { pending.push({ task, resolve, reject }); pump(); });
}
const mobileQueue = LOW_MEMORY ? createAssetQueue(1, assetLoadingStats) : null;
// Desktop starts requests immediately, preserving the original parallel loader.
export const scheduleAsset = task => mobileQueue ? mobileQueue(task) : task();

export function textureSize(width, height, maximum = MAX_TEXTURE_SIZE) {
  const scale = Math.min(1, maximum / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function smallerImage(image, width, height) {
  // Keep HTML/canvas sources as canvases: WebGL honors texture.flipY for these,
  // whereas ImageBitmap orientation is fixed at decode time (glTF uses flipY=false).
  if (typeof image.close === 'function' && typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(image, { resizeWidth: width, resizeHeight: height,
        resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    } catch { /* Older image decoders can use a small canvas instead. */ }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The device could not resize a game texture');
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

// Sources can be shared by several maps/materials. Replace every reference before closing
// the original ImageBitmap; never close a bitmap still used by another colour-space view.
export async function limitTextures(textures, maximum = MAX_TEXTURE_SIZE, resize = smallerImage) {
  const images = new Map();
  for (const texture of textures) {
    const image = texture.image;
    if (!image?.width || !image?.height || texture.isDataTexture || texture.isCompressedTexture ||
        Math.max(image.width, image.height) <= maximum) continue;
    if (!images.has(image)) images.set(image, []);
    images.get(image).push(texture);
  }
  for (const [image, maps] of images) {
    const { width, height } = textureSize(image.width, image.height, maximum);
    const replacement = await resize(image, width, height);
    for (const texture of maps) { texture.image = replacement; texture.needsUpdate = true; }
    assetLoadingStats.reducedImages++;
    assetLoadingStats.sourceBytes += image.width * image.height * 4;
    assetLoadingStats.retainedBytes += width * height * 4;
    image.close?.();
  }
}

// ----- Downloads -----
// Every file a mission needs comes through download(), which counts the bytes as they arrive (the
// loading bar moves with them), gives up on a connection that has gone silent, and tries again
// before it reports the file as missing.
const STALL_MS = 20000;
const RETRY_AFTER = [600, 2500];
// A file's size until the server has said: only for the loading bar's share.
const USUAL_SIZE = [[/rigged\/hd/, 5e6], [/rigged/, 3e6], [/\/boss-|enemies/, 1e6], [/weapons|companions|lobby/, 5e5], [/music/, 1.5e6], [/sfx/, 8e4]];
const usualSize = url => USUAL_SIZE.find(([pattern]) => pattern.test(url))?.[1] ?? 2e5;
const transfers = new Map(); // url -> { received, total, done }
const listeners = new Set();
const moved = () => { for (const listener of listeners) listener(); };
const absolute = url => new URL(url, globalThis.location?.href ?? import.meta.url).href;

// A game file that could not be fetched. The loading screen offers to try again.
export class MissingAsset extends Error {
  constructor(url, cause) {
    super('Could not load ' + url, { cause });
    this.name = 'MissingAsset';
    this.url = url;
  }
}

// What share (0 to 1) of these files' bytes has arrived.
export function transferShare(urls) {
  let received = 0, total = 0;
  for (const url of urls) {
    const transfer = transfers.get(absolute(url));
    const size = transfer?.total || usualSize(url);
    total += size;
    received += transfer?.done ? size : Math.min(size * .99, transfer?.received ?? 0);
  }
  return total ? received / total : 1;
}
export function onTransfer(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function note(url, change) {
  const transfer = transfers.get(absolute(url)) ?? { received: 0, total: 0, done: false };
  transfers.set(absolute(url), Object.assign(transfer, change));
  moved();
  return transfer;
}

async function fetchOnce(url, transfer) {
  const abort = new AbortController();
  let stalled;
  const alive = () => { clearTimeout(stalled); stalled = setTimeout(() => abort.abort(), STALL_MS); };
  alive();
  try {
    const response = await fetch(url, { signal: abort.signal });
    if (!response.ok) throw Object.assign(new Error(response.status + ' ' + url), { final: response.status >= 400 && response.status < 500 });
    transfer.received = 0;
    transfer.total = Number(response.headers.get('content-length')) || usualSize(url);
    if (!response.body || typeof TransformStream !== 'function') return await response.arrayBuffer();
    // The browser gathers the file itself; this only watches it go by, so no second copy is held.
    const watched = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        alive();
        transfer.received += chunk.byteLength;
        moved();
        controller.enqueue(chunk);
      },
    }));
    return await new Response(watched).arrayBuffer();
  } finally {
    clearTimeout(stalled);
  }
}

export async function download(url, { waits = RETRY_AFTER } = {}) {
  const transfer = note(url, { received: 0, done: false });
  for (let attempt = 0; ; attempt++) {
    try {
      const bytes = await fetchOnce(url, transfer);
      note(url, { received: bytes.byteLength, total: bytes.byteLength, done: true });
      return bytes;
    } catch (error) {
      note(url, { received: 0 });
      if (error.final || attempt >= waits.length) throw new MissingAsset(url, error);
      await new Promise(resolve => setTimeout(resolve, waits[attempt]));
    }
  }
}

// Two pathogens can wear one model: asked for at the same time, its file comes once. (Not for sounds:
// decoding one empties the bytes it is given.)
const underway = new Map();
export function shareDownload(url, options) {
  const key = absolute(url);
  if (!underway.has(key)) underway.set(key, download(url, options).finally(() => underway.delete(key)));
  return underway.get(key);
}

export function loadModel(url) {
  return scheduleAsset(async () => {
    const bytes = await shareDownload(url);
    // Unpacking takes tens of milliseconds, which must not land in the middle of a fight.
    await quiet();
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, THREE.LoaderUtils.extractUrlBase(url));
    if (LOW_MEMORY) {
      const textures = new Set();
      for (const scene of gltf.scenes) scene.traverse(object => {
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          for (const value of Object.values(material ?? {})) if (value?.isTexture) textures.add(value);
        }
      });
      await limitTextures(textures);
    }
    return gltf;
  });
}

async function fetchTexture(url) {
  note(url, { done: false });
  for (let attempt = 0; ; attempt++) {
    try {
      const texture = await new THREE.TextureLoader().loadAsync(url);
      note(url, { done: true });
      return texture;
    } catch (error) {
      if (attempt >= RETRY_AFTER.length) throw new MissingAsset(url, error);
      await new Promise(resolve => setTimeout(resolve, RETRY_AFTER[attempt]));
    }
  }
}

export function loadTexture(url) {
  if (!LOW_MEMORY) return fetchTexture(url);
  return scheduleAsset(async () => {
    const texture = await fetchTexture(url);
    await limitTextures([texture]);
    return texture;
  });
}
