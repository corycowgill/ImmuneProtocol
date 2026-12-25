import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { LOW_MEMORY, MAX_TEXTURE_SIZE, constrainedDevice, createAssetQueue, download, limitTextures, onTransfer, scheduleAsset, shareDownload, textureSize, transferShare } from '../dist/asset-loading.mjs';

test('mobile memory policy is selected before asset loading, including iPad desktop user agents', () => {
  assert.equal(constrainedDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }), true);
  assert.equal(constrainedDevice({ userAgent: 'Android' }), true);
  assert.equal(constrainedDevice({ platform: 'MacIntel', maxTouchPoints: 5 }), true);
  assert.equal(constrainedDevice({ deviceMemory: 4 }), false);
  assert.equal(constrainedDevice({ userAgent: 'Windows', deviceMemory: 16 }), false);
  assert.equal(constrainedDevice({}, '?memory=low', 'localhost'), true);
  assert.equal(constrainedDevice({}, '?memory=low', '127.0.0.1'), true);
  assert.equal(constrainedDevice({}, '?memory=low', '[::1]'), true);
  assert.equal(constrainedDevice(), false);
});

test('desktop PCs stay full quality regardless of RAM, touch input, or public URL parameters', () => {
  for (const userAgent of ['Windows NT 10.0', 'Macintosh; Intel Mac OS X', 'X11; Linux x86_64']) {
    for (const deviceMemory of [1, 2, 4, 8, 16]) {
      assert.equal(constrainedDevice({ userAgent, deviceMemory, maxTouchPoints: 10 }, '?memory=low', 'corycowgill.github.io'), false);
    }
  }
  assert.equal(constrainedDevice({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 }), false);
  assert.equal(constrainedDevice({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }), true); // iPad desktop mode.
});

test('desktop loader starts more than six pending assets immediately and retains full textures', async () => {
  assert.equal(LOW_MEMORY, false); assert.equal(MAX_TEXTURE_SIZE, Infinity);
  let started = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const jobs = Array.from({ length: 20 }, () => scheduleAsset(() => { started++; return gate; }));
  assert.equal(started, 20); release(); await Promise.all(jobs);
  const image = { width: 4096, height: 2048 }, texture = new THREE.Texture(image);
  await limitTextures([texture], undefined, () => { throw Error('Desktop texture must retain its source'); });
  assert.equal(texture.image, image);
});

test('texture budget preserves aspect ratio and never upscales smaller images', () => {
  assert.deepEqual(textureSize(2048, 2048, 512), { width: 512, height: 512 });
  assert.deepEqual(textureSize(4096, 2048, 512), { width: 512, height: 256 });
  assert.deepEqual(textureSize(256, 128, 512), { width: 256, height: 128 });
  assert.deepEqual(textureSize(2048, 1024, Infinity), { width: 2048, height: 1024 });
});

test('one decode holds its slot through resize and a failure does not block later assets', async () => {
  const stats = { active: 0, peak: 0 }, queue = createAssetQueue(1, stats), order = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const jobs = [queue(async () => { order.push('decode'); await gate; order.push('resize'); return 'model'; }),
    queue(() => { order.push('failed'); throw new Error('Missing asset'); }),
    queue(() => { order.push('next'); return 'texture'; })];
  const completed = Promise.allSettled(jobs);
  await Promise.resolve(); assert.deepEqual(order, ['decode']); assert.equal(stats.active, 1);
  release();
  const results = await completed;
  assert.deepEqual(order, ['decode', 'resize', 'failed', 'next']);
  assert.equal(results[0].value, 'model'); assert.equal(results[1].status, 'rejected'); assert.equal(results[2].value, 'texture');
  assert.equal(stats.peak, 1); assert.equal(stats.active, 0);
});

test('shared image references are replaced before the original bitmap closes exactly once', async () => {
  let closes = 0, resizes = 0;
  const image = { width: 2048, height: 1024, close() {
    closes++; assert.equal(a.image, replacement); assert.equal(b.image, replacement); assert.equal(c.image, replacement);
  } };
  const replacement = { width: 512, height: 256 };
  const a = new THREE.Texture(image), b = a.clone(), c = new THREE.Texture(image);
  a.flipY = false; a.colorSpace = THREE.SRGBColorSpace; c.wrapS = THREE.RepeatWrapping;
  await limitTextures([a, b, c], 512, async (source, width, height) => {
    resizes++; assert.equal(source, image); assert.equal(width, 512); assert.equal(height, 256); return replacement;
  });
  assert.equal(resizes, 1); assert.equal(closes, 1); assert.equal(a.flipY, false);
  assert.equal(a.colorSpace, THREE.SRGBColorSpace); assert.equal(c.wrapS, THREE.RepeatWrapping);
  assert.ok(a.version > 0 && b.version > 0 && c.version > 0);
});

test('failed resizing keeps the original image usable and does not close it', async () => {
  let closed = false;
  const image = { width: 2048, height: 2048, close() { closed = true; } }, texture = new THREE.Texture(image);
  await assert.rejects(limitTextures([texture], 512, async () => { throw new Error('Decode failed'); }), /Decode failed/);
  assert.equal(texture.image, image); assert.equal(closed, false);
});

test('small images and typed pixel textures bypass the image decoder', async () => {
  const small = new THREE.Texture({ width: 256, height: 256 });
  const data = new THREE.DataTexture(new Uint8Array(4), 1024, 1024);
  await limitTextures([small, data], 512, () => { throw new Error('Should not decode'); });
  assert.equal(small.image.width, 256); assert.equal(data.image.width, 1024);
});

test('HTML images keep canvas orientation so WebGL can honor flipY on external textures', async () => {
  const originalDocument = globalThis.document, originalBitmap = globalThis.createImageBitmap;
  let draw = null;
  const surface = { getContext: () => ({ drawImage: (...args) => { draw = args; } }) };
  globalThis.document = { createElement: () => surface };
  globalThis.createImageBitmap = () => { throw new Error('HTML image orientation must stay under WebGL control'); };
  try {
    const image = { width: 2048, height: 1024 }, texture = new THREE.Texture(image);
    await limitTextures([texture], 512);
    assert.equal(texture.image, surface); assert.equal(texture.flipY, true);
    assert.equal(surface.width, 512); assert.equal(surface.height, 256);
    assert.deepEqual(draw, [image, 0, 0, 512, 256]);
  } finally { globalThis.document = originalDocument; globalThis.createImageBitmap = originalBitmap; }
});

// A server that sends each file in pieces and can fail first.
function served(files) {
  const asked = [], { fetch } = globalThis;
  globalThis.fetch = async url => {
    asked.push(url);
    const file = files[url], answer = file.answers?.shift() ?? 'whole';
    if (answer === 'refused') throw new TypeError('no connection');
    if (typeof answer === 'number') return new Response('', { status: answer });
    const pieces = answer === 'cut' ? file.pieces.slice(0, 1) : file.pieces;
    return new Response(new ReadableStream({
      async start(controller) {
        for (const size of pieces) { await new Promise(resolve => setTimeout(resolve, 2)); controller.enqueue(new Uint8Array(size)); }
        if (answer === 'cut') controller.error(new TypeError('connection lost')); else controller.close();
      },
    }), { headers: { 'content-length': String(file.pieces.reduce((a, b) => a + b, 0)) } });
  };
  return { asked, restore: () => { globalThis.fetch = fetch; } };
}

test('the loading bar\'s share moves with the bytes of a mission\'s files', async () => {
  const urls = ['https://a.test/one.glb', 'https://a.test/two.glb'];
  const server = served({ [urls[0]]: { pieces: [3000, 3000, 3000] }, [urls[1]]: { pieces: [500, 500] } });
  const seen = [], stop = onTransfer(() => seen.push(transferShare(urls)));
  try {
    const [one, two] = await Promise.all(urls.map(url => download(url)));
    assert.deepEqual([one.byteLength, two.byteLength], [9000, 1000]);
  } finally { stop(); server.restore(); }
  const inside = seen.filter(share => share > .05 && share < .98);
  assert.ok(new Set(inside).size >= 3, 'it moves within a file, not only at its end: ' + seen.map(share => share.toFixed(2)));
  assert.ok(seen.every(share => share >= 0 && share <= 1));
  assert.equal(transferShare(urls), 1);
  assert.equal(transferShare([]), 1, 'nothing to fetch is done');
});

test('a file is asked for again after a lost or cut connection, and reported missing only then', async () => {
  const url = 'https://a.test/boss.glb', waits = [1, 1];
  let server = served({ [url]: { pieces: [400, 400], answers: ['refused', 'cut'] } });
  try {
    const both = await Promise.all([shareDownload(url, { waits }), shareDownload(url, { waits })]);
    assert.equal(both[0].byteLength, 800, 'no half file');
    assert.equal(server.asked.length, 3, 'two that need the same file at once share it');
  } finally { server.restore(); }
  server = served({ [url]: { pieces: [400], answers: ['refused', 'refused', 'refused'] } });
  try {
    await assert.rejects(download(url, { waits }), { name: 'MissingAsset', url });
    assert.ok(transferShare([url]) < 1, 'and its share of the bar is taken back');
    assert.equal((await download(url, { waits })).byteLength, 400, 'trying again later works');
  } finally { server.restore(); }
  server = served({ [url]: { pieces: [400], answers: [404] } });
  try {
    await assert.rejects(download(url, { waits }), { name: 'MissingAsset' });
    assert.equal(server.asked.length, 1, 'a file that is not there is not asked for again');
  } finally { server.restore(); }
});
