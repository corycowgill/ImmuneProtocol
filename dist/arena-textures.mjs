// Procedural textures for the arenas: the soft glow sprite, cloud and tissue tiles, normal maps
// derived from a tile, membrane maps for organ tissue, and the reflection environment.
import * as THREE from './vendor/three.module.js';
import { allAtOnce } from './background-work.mjs';

const TAU = Math.PI * 2;

export function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvasTexture(size, draw) {
  const surface = document.createElement('canvas');
  surface.width = surface.height = size;
  const context = surface.getContext('2d');
  draw(context, size);
  return new THREE.CanvasTexture(surface);
}

export function configureTile(texture, anisotropy, color = false) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Puts another picture into a texture that is already in use, at whatever size it has: every
// material that wears it, clones included, then shows the new one, with nothing to recompile.
export function replaceTexture(texture, next) {
  texture.dispose();
  texture.copy(next);
  next.dispose();
  return texture;
}

export function glowTexture() {
  return canvasTexture(128, (context, size) => {
    const middle = size / 2;
    const gradient = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.13, 'rgba(255,255,255,.75)');
    gradient.addColorStop(0.37, 'rgba(255,255,255,.27)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  });
}

// A soft contact shadow: a broad dark disc that only fades out over its outer half, so the shadow
// under a hovering pathogen reads as a pool rather than a pinpoint.
export function contactShadowTexture() {
  return canvasTexture(128, (context, size) => {
    const middle = size / 2;
    const gradient = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.3, 'rgba(255,255,255,.86)');
    gradient.addColorStop(0.62, 'rgba(255,255,255,.4)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  });
}

// Periodic value noise on an n by n lattice, read at (x, y) in tile units (0..1).
function tileNoise(random, n) {
  const lattice = Float32Array.from({ length: n * n }, () => random());
  return (x, y) => {
    const fx = (x - Math.floor(x)) * n, fy = (y - Math.floor(y)) * n;
    const x0 = Math.floor(fx) % n, y0 = Math.floor(fy) % n, x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
    let tx = fx - Math.floor(fx), ty = fy - Math.floor(fy);
    tx *= tx * (3 - 2 * tx);
    ty *= ty * (3 - 2 * ty);
    const top = lattice[y0 * n + x0] * (1 - tx) + lattice[y0 * n + x1] * tx;
    return top * (1 - ty) + (lattice[y1 * n + x0] * (1 - tx) + lattice[y1 * n + x1] * tx) * ty;
  };
}

// Stands in until the photographed tissue has loaded (and if it never does): matted, folded
// fibre in the photograph's own colours. The noise is bent by itself, so nothing lines up into
// rows (a plain sine here once read as wood grain).
export function fallbackTissue() {
  return canvasTexture(256, (context, size) => {
    const random = randomSource(146);
    const [bend, sway, body, strand, fine, grain] = [4, 4, 5, 13, 29, 61].map(n => tileNoise(random, n));
    const data = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        const du = (bend(u, v) - .5) * .34, dv = (sway(u, v) - .5) * .34;
        const folds = body(u + du, v + dv);
        const crest = 1 - Math.abs(strand(u + dv * 1.6, v + du * 1.6) * 2 - 1);
        const hairs = 1 - Math.abs(fine(u + du * 2.2, v + dv * 2.2) * 2 - 1);
        const value = folds * .42 + crest * crest * .3 + hairs * hairs * .16 + grain(u, v) * .12;
        const offset = (y * size + x) * 4;
        data.data[offset] = 42 + value * 124;
        data.data[offset + 1] = 6 + value * value * 74;
        data.data[offset + 2] = 9 + value * value * 68;
        data.data[offset + 3] = 255;
      }
    }
    context.putImageData(data, 0, 0);
  });
}

// A tangent-space normal map worked out from a picture's brightness, with the height it was
// worked out from kept in alpha (the ground reads it as how deep in a crevice a point lies).
// `size`: 1024 keeps the fibres of the photographed tissue; the generated tile needs only 512.
export const normalFromImage = (...args) => allAtOnce(normalSteps(...args));
export function* normalSteps(image, anisotropy, size = 512) {
  const source = document.createElement('canvas');
  source.width = source.height = size;
  const context = source.getContext('2d', { willReadFrequently: true });
  // Row 0 of a data texture is its bottom edge; a picture's is its top.
  context.translate(0, size);
  context.scale(1, -1);
  context.drawImage(image, 0, 0, size, size);
  const data = context.getImageData(0, 0, size, size).data;
  yield;
  const height = new Float32Array(size * size);
  let mean = 0;
  for (let i = 0; i < height.length; i++) {
    height[i] = (data[i * 4] * .55 + data[i * 4 + 1] * .32 + data[i * 4 + 2] * .13) / 255;
    mean += height[i] / height.length;
  }
  const mask = size - 1;
  // The slope over the same stretch of tissue whatever the size, half of it from close
  // neighbours so a larger map also holds finer relief.
  const wide = size / 256, near = Math.max(1, wide / 4), spread = 3.8 / 2, close = spread * wide / near;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    if (y % 128 === 0) yield;
    const row = y * size, up = ((y + wide) & mask) * size, down = ((y - wide) & mask) * size;
    const nearUp = ((y + near) & mask) * size, nearDown = ((y - near) & mask) * size;
    for (let x = 0; x < size; x++) {
      const left = (x - wide) & mask, right = (x + wide) & mask, nearLeft = (x - near) & mask, nearRight = (x + near) & mask;
      const dx = (height[row + left] - height[row + right]) * spread + (height[row + nearLeft] - height[row + nearRight]) * close;
      const dy = (height[down + x] - height[up + x]) * spread + (height[nearDown + x] - height[nearUp + x]) * close;
      const length = Math.sqrt(dx * dx + dy * dy + 1);
      const index = (row + x) * 4;
      pixels[index] = 127.5 * (1 + dx / length);
      pixels[index + 1] = 127.5 * (1 + dy / length);
      pixels[index + 2] = 127.5 * (1 + 1 / length);
      pixels[index + 3] = Math.min(255, Math.max(0, 127.5 + (height[row + x] - mean) * 510));
    }
  }
  const texture = configureTile(new THREE.DataTexture(pixels, size, size), anisotropy);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function membraneMaps(seed, tint) {
  const size = 128;
  const lattice = 8;
  const random = randomSource(seed);
  const grains = Array.from({ length: lattice ** 2 }, () => [random(), random(), random()]);
  const cellMask = lattice - 1;
  const texelMask = size - 1;
  const height = new Float32Array(size * size);
  const pigment = new Uint8Array(height.length * 4);
  const roughness = new Uint8Array(pigment.length);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = x * lattice / size;
      const gy = y * lattice / size;
      const cellX = Math.floor(gx);
      const cellY = Math.floor(gy);
      let first = Infinity;
      let second = Infinity;
      let tone = .5;
      for (let cy = cellY - 1; cy <= cellY + 1; cy++) {
        for (let cx = cellX - 1; cx <= cellX + 1; cx++) {
          const cell = grains[(cy & cellMask) * lattice + (cx & cellMask)];
          const dx = cx + .2 + cell[0] * .6 - gx, dy = cy + .2 + cell[1] * .6 - gy;
          const distance = Math.sqrt(dx * dx + dy * dy);
          if (distance < first) {
            second = first;
            first = distance;
            tone = cell[2];
          } else {
            second = Math.min(second, distance);
          }
        }
      }
      const groove = Math.min(1, (second - first) * 3);
      const fibril = Math.sin((y + Math.sin(x * TAU / size * 3) * 7) * TAU / size * 27);
      const grain = random();
      const detail = (.47 + groove * .31) + tone * .17 + fibril * .035 + grain * .04;
      const index = y * size + x;
      height[index] = groove * .68 + tone * .22 + fibril * .07 + grain * .06;
      pigment[index * 4] = tint[0] * detail;
      pigment[index * 4 + 1] = tint[1] * detail * (.83 + tone * .17);
      pigment[index * 4 + 2] = tint[2] * detail;
      pigment[index * 4 + 3] = 255;
      const rough = 123 + groove * 71 + grain * 34;
      roughness[index * 4] = roughness[index * 4 + 1] = roughness[index * 4 + 2] = rough;
      roughness[index * 4 + 3] = 255;
    }
  }

  const normals = new Uint8Array(pigment.length);
  const h = (x, y) => height[(y & texelMask) * size + (x & texelMask)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x - 1, y) - h(x + 1, y)) * 1.45;
      const dy = (h(x, y - 1) - h(x, y + 1)) * 1.45;
      const length = Math.hypot(dx, dy, 1);
      const index = (y * size + x) * 4;
      normals[index] = 127.5 * (1 + dx / length);
      normals[index + 1] = 127.5 * (1 + dy / length);
      normals[index + 2] = 127.5 * (1 + 1 / length);
      normals[index + 3] = Math.min(255, height[index / 4] * 235);
    }
  }

  const texture = (data, color = false) => {
    const map = configureTile(new THREE.DataTexture(data, size, size), 4, color);
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
  };
  return { map: texture(pigment, true), normalMap: texture(normals), roughnessMap: texture(roughness) };
}

// 512 wide, so its prefiltered copy has the same face size (128) as the captured arenas (world.mjs)
// and swapping one for the other never recompiles a shader.
export function reflectionTexture() {
  const texture = canvasTexture(512, (context, size) => {
    context.fillStyle = '#251a23';
    context.fillRect(0, 0, size, size);
    context.scale(size / 256, size / 256);
    const softBox = (x, y, radius, width, color) => {
      context.save();
      context.translate(x, y);
      context.scale(width, 1);
      const gradient = context.createRadialGradient(0, 0, 0, 0, 0, radius);
      gradient.addColorStop(0, color);
      gradient.addColorStop(.28, color);
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      context.fillStyle = gradient;
      context.fillRect(-radius, -radius, radius * 2, radius * 2);
      context.restore();
    };
    softBox(110, 57, 30, 1.65, '#ffe1b3');
    softBox(211, 91, 47, .58, '#7dbcc4');
    softBox(51, 84, 21, .53, '#e68a6f');
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  return texture;
}
