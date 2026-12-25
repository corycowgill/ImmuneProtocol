import * as THREE from './vendor/three.module.js';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { createSuitArm, registerGloves, registerSuitHands } from './first-person-arms.mjs';
import { createMuzzleFlash, createHoloReticle } from './shot-fx.mjs';
import { DEFAULT_WEAPON_LOADOUT, WEAPON_ACCENTS, WEAPON_FINISHES, normalizeWeaponLoadout } from './weapon-mods.mjs';
import { fractalNoise, makeWeathered } from './weapon-skins.mjs';

export const FINISH_COLORS = {
  factory: { shell: 0xbeb6a3, steel: 0x7d8588, receiver: 0x4b5257, trim: 0xa4a9a5 },
  obsidian: { shell: 0x343836, steel: 0x61646a, receiver: 0x252628, trim: 0x96908a },
  arctic: { shell: 0xe3e7dc, steel: 0x8daab6, receiver: 0x3b505c, trim: 0xb9cdd0 },
  crimson: { shell: 0xa33a31, steel: 0x886f60, receiver: 0x472529, trim: 0xc09a69 },
  moss: { shell: 0x5d6951, steel: 0x767f72, receiver: 0x313931, trim: 0xaaa88f },
  desert: { shell: 0xd3aa75, steel: 0x8d7d69, receiver: 0x4d4033, trim: 0xc3aa8d },
};

export const ACCENT_COLORS = {
  factory: { cell: 0x4c9a60, emitter: 0x4ebf74, glass: 0x548d76, cover: 0x579879 },
  amber: { cell: 0xbf802e, emitter: 0xf7b548, glass: 0xa97843, cover: 0xbc8f55 },
  violet: { cell: 0x9363be, emitter: 0xc38ef0, glass: 0x83639f, cover: 0x9272ae },
  ice: { cell: 0x58a3bc, emitter: 0x6dd9ec, glass: 0x6899ae, cover: 0x6aa7bd },
};

// Finishes and accents without a hand-tuned palette above (the newer catalog colours and the
// achievement rewards) derive one from their catalog colour.
// The accent strips and cells glow enough to catch the bloom; each shot pulses them (arsenal-models update).
export const ACCENT_GLOW = 2.2;
const mixHex = (from, to, amount, scale = 1) => new THREE.Color(from).lerp(new THREE.Color(to), amount).multiplyScalar(scale).getHex();
const derived = new Map();
export function finishPalette(id) {
  if (FINISH_COLORS[id]) return FINISH_COLORS[id];
  if (!derived.has('finish:' + id)) {
    const color = WEAPON_FINISHES[id]?.color ?? '#beb6a3';
    derived.set('finish:' + id, {
      shell: new THREE.Color(color).getHex(), steel: mixHex(color, 0x7d8588, .55),
      receiver: mixHex(color, 0x2a2e31, .7, .9), trim: mixHex(color, 0xc4c6c2, .5),
    });
  }
  return derived.get('finish:' + id);
}
export function accentPalette(id) {
  if (ACCENT_COLORS[id]) return ACCENT_COLORS[id];
  if (!derived.has('accent:' + id)) {
    const color = WEAPON_ACCENTS[id]?.color ?? '#75f1b4';
    derived.set('accent:' + id, {
      cell: mixHex(color, 0x000000, 0, .68), emitter: mixHex(color, 0x000000, 0, .95),
      glass: mixHex(color, 0x557766, .4, .66), cover: mixHex(color, 0x808080, .2, .7),
    });
  }
  return derived.get('accent:' + id);
}

// The tiling surface of each kind of part: `finishTexture` is its colour (nearly even: a gun's
// metal is not blotchy), and `surfaceTexture` how it catches light, which is where machined steel,
// moulded polymer and paint differ. In that one, red is height (the bump map) and green roughness.
//   steel    long brushed streaks and a few bright handling scratches (the smudges, which must not
//            repeat with the tile, come from makeWeathered)
//   polymer  the pebble of a moulded grip, a little shinier on top of each grain
//   fabric   a woven glove back (colour only)
const tiles = new Map();
function tile(name, size, repeat, shade) {
  if (tiles.has(name)) return tiles.get(name);
  const pixels = new Uint8Array(size * size * 4);
  shade((x, y, r, g = r) => {
    const at = (y * size + x) * 4;
    pixels[at] = pixels[at + 2] = r; pixels[at + 1] = g; pixels[at + 3] = 255;
  }, pixels);
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.repeat.set(repeat, repeat);
  texture.needsUpdate = true;
  tiles.set(name, texture);
  return texture;
}
const randomFrom = seed => { let state = seed; return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296; };
const byte = value => Math.max(0, Math.min(255, value));

export function finishTexture(kind) {
  const size = kind === 'fabric' ? 256 : 128;
  return tile('finish:' + kind, size, kind === 'fabric' ? 1.5 : 4, put => {
    // Soft mottling without a rhythm: lattice noise, not crossed waves (they read as a woven grid).
    const mottle = fractalNoise(4409 + kind.length, 6, 2), random = randomFrom(8971 + kind.length);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let value = 236 + (random() - .5) * 8 + (mottle(x / size, y / size) - .5) * 10;
        if (kind === 'fabric') {
          const warp = Math.cos((x + y) * Math.PI / 4), weft = Math.cos((x - y) * Math.PI / 4);
          value += (warp * weft + (warp + weft) * .18) * 13 - 10;
        }
        put(x, y, byte(value));
      }
    }
  });
}

export function surfaceTexture(kind) {
  const size = 256;
  return tile('surface:' + kind, size, 4, (put, pixels) => {
    const random = randomFrom(5113 + kind.length), smear = fractalNoise(271 + kind.length, 5, 1);
    if (kind === 'steel') {
      // Each row is its own streak, broken up along its length.
      const rows = Float32Array.from({ length: size }, () => random() - .5), breaks = fractalNoise(739, 9, 1);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const streak = (rows[y] * .65 + rows[(y + 1) % size] * .35) * (.5 + breaks(x / size, y / size * 3));
          put(x, y, byte(128 + streak * 46 + (random() - .5) * 10), byte(180 + streak * 44 + (smear(x / size, y / size) - .5) * 24));
        }
      }
      for (let n = 0; n < 20; n++) {
        const x0 = Math.floor(random() * size), y0 = Math.floor(random() * size), length = 12 + Math.floor(random() * 60), slope = (random() - .5) * .5;
        for (let i = 0; i < length; i++) {
          const x = (x0 + i) % size, y = (y0 + Math.round(i * slope) + size) % size, at = (y * size + x) * 4, deep = Math.sin(Math.PI * i / length);
          put(x, y, byte(pixels[at] - deep * 46), byte(pixels[at + 1] - deep * 48));
        }
      }
      return;
    }
    // One grain per cell of a jittered grid; the height is a rounded bump about its centre.
    const cells = 48, step = size / cells;
    const centres = Float32Array.from({ length: cells * cells * 2 }, () => .5 + (random() - .5) * .75);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cx = Math.floor(x / step), cy = Math.floor(y / step);
        let near = 9, second = 9;
        for (let j = -1; j <= 1; j++) {
          for (let i = -1; i <= 1; i++) {
            const at = ((cy + j + cells) % cells * cells + (cx + i + cells) % cells) * 2;
            const dx = cx + i + centres[at] - x / step, dy = cy + j + centres[at + 1] - y / step, d = dx * dx + dy * dy;
            if (d < near) { second = near; near = d; } else if (d < second) second = d;
          }
        }
        const grain = Math.min(1, (Math.sqrt(second) - Math.sqrt(near)) * 2.2);
        put(x, y, byte(96 + grain * 96 + (random() - .5) * 8), byte(226 - grain * 34 + (smear(x / size, y / size) - .5) * 24));
      }
    }
  });
}

// The coated glass of a riflescope: a dark violet mirror until the eye is behind it.
export const scopeLens = () => new THREE.MeshPhysicalMaterial({
  color: 0x150f26, transparent: true, opacity: .95, metalness: .25, roughness: .06, clearcoat: 1, clearcoatRoughness: .03,
  envMapIntensity: 1.7, depthWrite: false,
});

// Joins a slot part's small fixed meshes into one mesh per material: the same picture for a few draw
// calls instead of dozens. Glass, lenses and reticles stay apart (they are blended, moved or faded),
// and so does any group marked `userData.apart`.
export function joinParts(group) {
  const sets = new Map(), at = new THREE.Matrix4();
  const collect = (parent, matrix) => {
    for (const part of [...parent.children]) {
      if (part.userData.apart) continue;
      part.updateMatrix();
      const place = matrix.clone().multiply(part.matrix);
      collect(part, place);
      if (!part.isMesh || part.material.transparent || part.children.length) continue;
      const geometry = part.geometry.clone().applyMatrix4(place);
      for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal', 'uv'].includes(name)) geometry.deleteAttribute(name);
      if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
      if (!sets.has(part.material)) sets.set(part.material, []);
      sets.get(part.material).push(geometry);
      part.removeFromParent();
    }
  };
  collect(group, at);
  for (const [material, geometries] of sets) {
    group.add(new THREE.Mesh(mergeGeometries(geometries), material));
    for (const geometry of geometries) geometry.dispose();
  }
  return group;
}

// The open window of a reflex sight, facing along z and centred on its opening: a rounded frame
// with a rim only a few millimetres thick, so that aimed, close to the eye, it outlines the target
// instead of covering it. `corner` rounds the top corners, `foot` thickens the lower rim.
export function sightFrame(width, height, { rim = .0045, depth = .016, corner = .012, foot = 0, bevel = .0012 } = {}) {
  const outline = (path, w, top, bottom, upper, lower) => {
    path.moveTo(-w + lower, bottom);
    path.lineTo(w - lower, bottom);
    path.absarc(w - lower, bottom + lower, lower, -Math.PI / 2, 0, false);
    path.lineTo(w, top - upper);
    path.absarc(w - upper, top - upper, upper, 0, Math.PI / 2, false);
    path.lineTo(-w + upper, top);
    path.absarc(-w + upper, top - upper, upper, Math.PI / 2, Math.PI, false);
    path.lineTo(-w, bottom + lower);
    path.absarc(-w + lower, bottom + lower, lower, Math.PI, Math.PI * 1.5, false);
    return path;
  };
  const edge = rim - bevel, small = Math.min(corner, .004);
  const shape = outline(new THREE.Shape(), width / 2 + edge, height / 2 + edge, -height / 2 - edge - foot, corner + edge, small + edge);
  shape.holes.push(outline(new THREE.Path(), width / 2 + bevel, height / 2 + bevel, -height / 2 - bevel, corner + bevel, small + bevel));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 6,
  });
  return geometry.translate(0, 0, -depth / 2 + bevel);
}

// The coated pane inside such a frame, cut to its opening.
export function sightPane(width, height, corner = .012) {
  const w = width / 2, h = height / 2, r = corner, pane = new THREE.Shape();
  pane.moveTo(-w, -h);
  pane.lineTo(w, -h);
  pane.lineTo(w, h - r);
  pane.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  pane.lineTo(-w + r, h);
  pane.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false);
  return new THREE.ShapeGeometry(pane, 6);
}

// A riflescope along z about (0, y, z): tube, bells, turrets and lenses. Its inside is left open:
// at the hip a dark coated lens closes the eyepiece, and as the weapon comes up to the eye that
// lens clears and the front half, which the eyepiece then covers, is put away (`aimed`, driven by
// weapon-view.mjs), so the aimed view is one thin ring around the target and not a tunnel.
// Returns the parts that change with the aim.
export function scopeParts({ mesh, y, z, scale = 1, materials, lens, parent, color }) {
  const { steel, edge, dark, rubber } = materials;
  const lathe = (points, material, group, segments = 40) => {
    const part = mesh(new THREE.LatheGeometry(points.map(([r, at]) => new THREE.Vector2(r * scale, at * scale)), segments), material, 0, y, z, group);
    part.rotation.x = Math.PI / 2;
    return part;
  };
  const front = new THREE.Group();
  front.userData.apart = true;
  parent.add(front);
  // Objective bell and tube, then the eyepiece with its rubber ring and zoom collar.
  lathe([[.0335, -.107], [.0375, -.107], [.0395, -.103], [.0395, -.080], [.0385, -.074], [.0275, -.052], [.0275, .004]], steel, front);
  lathe([[.0400, -.100], [.0408, -.099], [.0408, -.092], [.0400, -.091]], edge, front);
  lathe([[.0300, .004], [.0300, .034], [.0345, .046], [.0345, .058]], steel, parent);
  lathe([[.0290, .012], [.0318, .013], [.0318, .026], [.0290, .027]], dark, parent);
  lathe([[.0352, .058], [.0362, .060], [.0362, .076], [.0350, .079], [.0322, .079], [.0316, .074]], rubber, parent, 48);
  mesh(new THREE.TorusGeometry(.0316 * scale, .0009 * scale, 6, 48), edge, 0, y, z + .0745 * scale, parent);
  const objective = mesh(new THREE.CircleGeometry(.0335 * scale, 36), lens, 0, y, z - .101 * scale, front);
  objective.rotation.y = Math.PI;
  const eyepiece = mesh(new THREE.CircleGeometry(.0316 * scale, 40), lens, 0, y, z + .073 * scale, parent);
  // Elevation and windage turrets.
  for (const [x, up] of [[0, 1], [.0275, 0]]) {
    const cap = mesh(new THREE.CylinderGeometry(.0105 * scale, .0115 * scale, .014 * scale, 20), dark, x * scale + (up ? 0 : .006 * scale), y + up * .034 * scale, z - .012 * scale, parent);
    const band = mesh(new THREE.CylinderGeometry(.0112 * scale, .0112 * scale, .0025 * scale, 20), edge, x * scale + (up ? 0 : .004 * scale), y + up * .0305 * scale, z - .012 * scale, parent);
    if (!up) cap.rotation.z = band.rotation.z = -Math.PI / 2;
  }
  const reticle = createHoloReticle(.058 * scale, color, { x: .0316 * scale, y: .0316 * scale, round: true }, 'cross');
  reticle.position.set(0, y, z + .071 * scale);
  parent.add(reticle);
  joinParts(front);
  return { lens: eyepiece, front, reticle };
}

// Where the gloves' anchors sit on this rifle: the grip the suits' rig is posed on
// (first-person-arms.mjs), so every other tool places its hands relative to it.
export const GRIP_REST = Object.freeze(new THREE.Vector3(.038, -.114, .075));
export const SUPPORT_REST = Object.freeze(new THREE.Vector3(-.075, -.074, -.378));

// The materials every weapon is built from (the carbine here, the others in arsenal-models.mjs). The
// roughness map averages about .7 to .8, so these roughnesses are set above what is seen: steel
// about .32, the blued dark parts .4, bare edges .24, polymer .6 and rubber .8.
export function kitMaterials() {
  const brushed = finishTexture('steel'), brushedSurface = surfaceTexture('steel');
  const molded = finishTexture('polymer'), moldedSurface = surfaceTexture('polymer');
  return {
    shell: new THREE.MeshStandardMaterial({
      color: 0xbeb6a3, metalness: .10, roughness: .70, map: molded, roughnessMap: moldedSurface, bumpMap: moldedSurface, bumpScale: .55,
    }),
    steel: new THREE.MeshPhysicalMaterial({
      color: 0x7d8588, metalness: .86, roughness: .47, map: brushed, roughnessMap: brushedSurface,
      bumpMap: brushedSurface, bumpScale: .5, clearcoat: .09, clearcoatRoughness: .5,
    }),
    dark: new THREE.MeshPhysicalMaterial({
      color: 0x4b5257, metalness: .52, roughness: .58, map: brushed, roughnessMap: brushedSurface,
      bumpMap: brushedSurface, bumpScale: .4, clearcoat: .10, clearcoatRoughness: .49,
    }),
    edge: new THREE.MeshStandardMaterial({ color: 0xa4a9a5, metalness: .9, roughness: .34, map: brushed, roughnessMap: brushedSurface }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x383c41, roughness: .92, map: molded, roughnessMap: moldedSurface, bumpMap: moldedSurface, bumpScale: 1.2 }),
  };
}

// Paints the shared surfaces above one at a time, ahead of the first weapon (arsenal-models.mjs).
export function* kitSurfaceSteps() {
  for (const kind of ['steel', 'polymer', 'fabric']) {
    finishTexture(kind);
    yield;
    if (kind !== 'fabric') surfaceTexture(kind);
    yield;
  }
}

// (In pieces: background-work.mjs.)
export function* carbineSteps({ showHands = true } = {}) {
  const model = new THREE.Group();
  const molded = finishTexture('polymer');
  const woven = finishTexture('fabric');
  const { shell: ivory, steel: metal, dark, edge, rubber } = kitMaterials();
  // Tactical gloves: olive-grey woven backs, worn leather palms and armoured knuckles, light
  // enough to hold their folds under the arena's light instead of reading as black mittens.
  const fabric = new THREE.MeshStandardMaterial({
    color: 0x4a4f4a, roughness: .9, map: woven, bumpMap: woven, bumpScale: .004,
  });
  const leather = new THREE.MeshPhysicalMaterial({
    color: 0x5a5146, roughness: .58, map: molded, bumpMap: molded, bumpScale: .003,
    clearcoat: .22, clearcoatRoughness: .6, sheen: .35, sheenColor: 0x8a7a66, sheenRoughness: .6,
  });
  const armor = makeWeathered(new THREE.MeshPhysicalMaterial({
    color: 0xb9b19c, metalness: .12, roughness: .48, map: molded, bumpMap: molded, bumpScale: .002,
    clearcoat: .35, clearcoatRoughness: .45,
  }), 'shell');
  for (const [material, role] of [[metal, 'steel'], [dark, 'dark'], [edge, 'edge'], [rubber, 'rubber'], [ivory, 'shell']]) makeWeathered(material, role);
  const green = new THREE.MeshStandardMaterial({ color: 0x4c9a60, emissive: 0x4ebf74, emissiveIntensity: ACCENT_GLOW, metalness: .33, roughness: .22 });
  // Thin tinted glass with a clearcoat so the window catches a highlight instead of reading as a hole.
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x548d76, transparent: true, opacity: .18, metalness: .18, roughness: .08, clearcoat: 1, clearcoatRoughness: .04, envMapIntensity: 1.5, specularIntensity: 1, depthWrite: false });
  const lens = scopeLens();
  const cellGlass = new THREE.MeshPhysicalMaterial({
    color: 0x579879, metalness: .11, roughness: .18, transparent: true, opacity: .44,
    clearcoat: .75, depthWrite: false,
  });

  function mesh(geometry, material, x, y, z, parent = model) {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x,y,z);
    parent.add(part);
    return part;
  }

  function panel(width, height, length, radius, material, x, y, z, parent) {
    const hw = width / 2 - radius;
    const hh = height / 2 - radius;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();
    const body = new THREE.ExtrudeGeometry(shape, {
      depth: length - 2 * radius, bevelEnabled: true, bevelThickness: radius,
      bevelSize: radius, bevelSegments: 3, steps: 1,
    });
    body.translate(0, 0, -length / 2 + radius);
    return mesh(body,material,x,y,z,parent);
  }

  function tube(radius, length, material, x, y, z, parent) {
    const part = mesh(new THREE.CylinderGeometry(radius,radius,length,18),material,x,y,z,parent);
    part.rotation.x = Math.PI / 2;
    return part;
  }

  function contour(path, points) {
    path.moveTo(...points[0]);
    for (const point of points.slice(1)) path.lineTo(...point);
    path.closePath();
    return path;
  }

  function sidePlate(points, thickness, material, x, cutouts = [], parent = model) {
    const shape = contour(new THREE.Shape(), points);
    for (const cutout of cutouts) shape.holes.push(contour(new THREE.Path(), cutout));
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: thickness, bevelEnabled: true, bevelThickness: .002, bevelSize: .002, bevelSegments: 2,
    });
    const part = mesh(geometry, material, x, 0, 0, parent);
    part.rotation.y = -Math.PI / 2;
    return part;
  }

  const slotParts = { barrel: {}, muzzle: {}, optic: {}, receiver: {}, magazine: {} };
  const barrelSockets = { standard: -.707, 'heavy-barrel': -.797, 'short-barrel': -.612 };
  const muzzleTips = { standard: -.080, compensator: -.076, 'flash-hider': -.089 };

  function attachment(slot, id, parent = model) {
    const group = new THREE.Group();
    group.name = slot + ':' + id;
    group.visible = id === 'standard';
    parent.add(group);
    slotParts[slot][id] = group;
    return group;
  }

  const factoryBarrel = attachment('barrel', 'standard');
  tube(.023,.336,metal,0,.025,-.539,factoryBarrel);
  const muzzleMount = new THREE.Group();
  muzzleMount.position.z = barrelSockets.standard;
  model.add(muzzleMount);
  const factoryMuzzle = attachment('muzzle', 'standard', muzzleMount);
  const crown = new THREE.LatheGeometry([
    [.017,-.079],[.032,-.079],[.036,-.072],[.036,-.049],[.031,-.042],
    [.031,-.008],[.037,.002],[.037,.031],[.029,.044],[.021,.044],[.017,-.079],
  ].map(([radius,z]) => new THREE.Vector2(radius,z)),32);
  mesh(crown,metal,0,.025,0,factoryMuzzle).rotation.x = Math.PI / 2;
  const aperture = mesh(new THREE.TorusGeometry(.024,.0025,6,28),dark,0,.025,-.080,factoryMuzzle);
  aperture.scale.z = .6;
  for (let i = 0; i < 4; i++) tube(.032,.004,dark,0,.025,-.020+i*.009,factoryMuzzle);

  // The body and the moving bolt are the Blender model (dist/assets/weapons/carbine.glb),
  // swapped in by arsenal-models.mjs; this file builds the slot parts, mounts and gloves.
  const bolt = new THREE.Group();
  model.add(bolt);

  const screw = new THREE.CylinderGeometry(.010,.010,.009,12);
  const factoryReceiver = attachment('receiver', 'standard');
  for (const sign of [-1,1]) {
    sidePlate([[-.097, -.011], [-.047, -.027], [.098, -.027], [.142, -.006], [.124, .04], [-.077, .046]],
      .01, ivory, sign < 0 ? -.078 : .088, [], factoryReceiver);
  }

  // The factory holographic sight: a wide, thin-rimmed window on a narrow riser. Aimed, the eye is
  // .25 m behind it, so everything here is as slim as the part it depicts allows, and the window
  // stands high enough (SIGHT_Y) that the receiver starts well below the middle of the view.
  const SIGHT_Y = .170;
  yield;
  const factorySight = attachment('optic', 'standard');
  panel(.052,.013,.076,.003,dark,0,.0955,-.128,factorySight);
  panel(.030,.030,.046,.003,metal,0,.1145,-.128,factorySight);
  panel(.046,.012,.034,.0028,dark,0,.1295,-.131,factorySight);
  mesh(sightFrame(.092,.062,{ rim: .0045, depth: .018, corner: .013 }), metal, 0, SIGHT_Y, -.139, factorySight);
  mesh(sightPane(.092,.062,.013), glass, 0, SIGHT_Y, -.141, factorySight);
  // The lit reticle sits just behind the glass; weapon-view.mjs keeps it on the aim ray.
  const factoryReticle = createHoloReticle(.032, undefined, { x: .046, y: .031 });
  factoryReticle.position.set(0,SIGHT_Y,-.138);
  factorySight.add(factoryReticle);
  // Clamp screw and nut, the emitter hood in front of the window, brightness keys at the back.
  for (const x of [-.0275, .0275]) mesh(new THREE.CylinderGeometry(.0052,.0052,.004,14),edge,x,.0955,-.128,factorySight).rotation.z = Math.PI/2;
  panel(.024,.0055,.012,.0015,dark,0,.1335,-.112,factorySight);
  for (const x of [-.009, 0, .009]) panel(.0052,.0036,.002,.0008,rubber,x,.1215,-.104,factorySight);
  panel(.0045,.0022,.0016,.0006,green,.0115,.1272,-.1045,factorySight);
  for (const x of [-.016, .016]) {
    const wheel = mesh(new THREE.CylinderGeometry(.0062,.0062,.005,16),edge,x,.1135,-.140,factorySight);
    wheel.rotation.z = Math.PI/2;
  }
  const sight = new THREE.Object3D();
  sight.position.set(0,SIGHT_Y,-.115);
  model.add(sight);

  function bore(radius, y, z, parent) {
    const rim = mesh(new THREE.TorusGeometry(radius, .004, 10, 32), edge, 0, y, z, parent);
    const inner = mesh(new THREE.CircleGeometry(radius - .001, 32), rubber, 0, y, z + .003, parent);
    inner.rotation.y = Math.PI;
    return rim;
  }

  yield;
  const heavyBarrel = attachment('barrel', 'heavy-barrel');
  tube(.031,.269,metal,0,.025,-.662,heavyBarrel);
  tube(.043,.049,dark,0,.025,-.608,heavyBarrel);
  for (let i = 0; i < 4; i++) tube(.038,.006,edge,0,.025,-.653+i*.014,heavyBarrel);
  panel(.084,.067,.094,.011,dark,0,.025,-.716,heavyBarrel);
  tube(.034,.027,metal,0,.025,-.783,heavyBarrel);
  for (const x of [-.045, .045]) {
    for (let i = 0; i < 3; i++) {
      panel(.004,.023,.020,.0014,rubber,x*.94,.036,-.688-i*.024,heavyBarrel).rotation.x = -.14;
      panel(.004,.004,.019,.0011,edge,x*.94,.049,-.688-i*.024,heavyBarrel);
    }
  }

  const shortBarrel = attachment('barrel', 'short-barrel');
  tube(.022,.261,metal,0,.025,-.482,shortBarrel);
  tube(.031,.053,dark,0,.025,-.577,shortBarrel);
  for (const z of [-.559,-.575,-.591]) tube(.032,.004,edge,0,.025,z,shortBarrel);

  yield;
  const compensator = attachment('muzzle', 'compensator', muzzleMount);
  tube(.032,.038,metal,0,.025,.006,compensator);
  panel(.097,.068,.089,.009,metal,0,.026,-.029,compensator);
  panel(.075,.016,.052,.003,dark,0,.061,-.030,compensator);
  for (let i = 0; i < 3; i++) {
    panel(.051,.003,.008,.0007,rubber,0,.070,-.011-i*.019,compensator);
  }
  for (const x of [-.049, .049]) {
    panel(.004,.023,.051,.0018,dark,x,.026,-.028,compensator);
    panel(.005,.006,.025,.0013,ivory,x,.043,-.023,compensator);
  }
  bore(.018,.025,-.075,compensator);

  const flashHider = attachment('muzzle', 'flash-hider', muzzleMount);
  tube(.034,.037,dark,0,.025,.002,flashHider);
  tube(.041,.013,metal,0,.025,-.021,flashHider);
  bore(.018,.025,-.029,flashHider);
  for (let i = 0; i < 4; i++) {
    const angle = (i+.5)*Math.PI/2;
    const x = Math.cos(angle)*.033;
    const y = .025+Math.sin(angle)*.033;
    const prong = panel(.026,.017,.071,.004,metal,x,y,-.053,flashHider);
    prong.rotation.z = angle-Math.PI/2;
    const band = panel(.022,.019,.010,.003,edge,x,y,-.072,flashHider);
    band.rotation.z = prong.rotation.z;
  }

  // Each optic's own sight height (the aim point), used by sightFor below.
  const sightHeights = { standard: SIGHT_Y, 'marksman-optic': .167, 'reflex-sight': .160 };
  yield;
  const marksmanOptic = attachment('optic', 'marksman-optic');
  const opticY = sightHeights['marksman-optic'];
  panel(.060,.012,.150,.003,dark,0,.095,-.135,marksmanOptic);
  const scope = scopeParts({ mesh, y: opticY, z: -.126, materials: { steel: metal, edge, dark, rubber }, lens, parent: marksmanOptic });
  for (const z of [-.178,-.092]) {
    panel(.026,opticY-.030-.099,.014,.003,dark,0,(opticY-.030+.099)/2,z,marksmanOptic);
    mesh(new THREE.TorusGeometry(.0302,.0034,8,32),dark,0,opticY,z,marksmanOptic).scale.z = 2;
    for (const x of [-.0325,.0325]) mesh(new THREE.CylinderGeometry(.0034,.0034,.006,10),edge,x,opticY,z,marksmanOptic).rotation.z = Math.PI/2;
  }

  yield;
  const reflexSight = attachment('optic', 'reflex-sight');
  const reflexY = sightHeights['reflex-sight'];
  panel(.050,.013,.060,.003,dark,0,.0955,-.126,reflexSight);
  panel(.034,.026,.040,.003,ivory,0,.1145,-.126,reflexSight);
  mesh(sightFrame(.070,.058,{ rim: .0042, depth: .013, corner: .026, foot: .003 }), ivory, 0, reflexY, -.131, reflexSight);
  mesh(sightPane(.070,.058,.026), glass, 0, reflexY, -.133, reflexSight);
  const reflexReticle = createHoloReticle(.027, 0xff6a52, { x: .035, y: .029 });
  reflexReticle.position.set(0,reflexY,-.130);
  reflexSight.add(reflexReticle);
  for (const x of [-.0265,.0265]) mesh(new THREE.CylinderGeometry(.0052,.0052,.004,14),edge,x,.0955,-.126,reflexSight).rotation.z = Math.PI/2;
  for (const x of [-.007,.007]) panel(.0064,.0042,.002,.0008,rubber,x,.1165,-.1052,reflexSight);

  // What changes as each optic comes up to the eye (arsenal-models.mjs aimSight).
  const aimParts = { standard: { reticle: factoryReticle }, 'marksman-optic': scope, 'reflex-sight': { reticle: reflexReticle } };

  yield;
  const rapidReceiver = attachment('receiver', 'rapid-receiver');
  panel(.166,.032,.189,.007,dark,0,.061,-.033,rapidReceiver);
  for (const side of [-1,1]) {
    panel(.027,.071,.182,.007,ivory,side*.081,.028,-.035,rapidReceiver);
    for (let i = 0; i < 4; i++) {
      const louver = panel(.007,.040,.011,.0022,dark,side*.096,.030,-.083+i*.025,rapidReceiver);
      louver.rotation.x = -.36;
    }
    panel(.008,.009,.044,.0017,green,side*.097,.053,.021,rapidReceiver);
    for (const x of [-.075,-.048,-.021]) {
      panel(.007,.004,.013,.0011,edge,side*.100,-.003,x,rapidReceiver);
    }
  }

  const precisionReceiver = attachment('receiver', 'precision-receiver');
  for (const side of [-1,1]) {
    panel(.023,.061,.179,.006,dark,side*.082,.025,-.037,precisionReceiver);
    panel(.008,.025,.138,.004,metal,side*.097,.027,-.038,precisionReceiver);
    panel(.006,.007,.066,.002,edge,side*.102,.042,-.045,precisionReceiver);
    for (const z of [-.103,.028]) {
      const screwHead = mesh(screw,edge,side*.101,.027,z,precisionReceiver);
      screwHead.rotation.z = Math.PI/2;
    }
    panel(.006,.008,.028,.0018,green,side*.102,.016,-.016,precisionReceiver);
  }

  yield;
  const magazine = new THREE.Group();
  magazine.position.set(0,-.085,-.235);
  model.add(magazine);
  const factoryMagazine = attachment('magazine', 'standard', magazine);
  panel(.083,.145,.127,.009,dark,0,-.06,0,factoryMagazine).rotation.x=.16;
  panel(.09,.026,.139,.006,metal,0,-.132,-.013,factoryMagazine);
  for(let i=0;i<5;i++) panel(.087,.009,.090,.003,metal,0,-.027-i*.02,-.008,factoryMagazine);

  const extendedMagazine = attachment('magazine', 'extended-magazine', magazine);
  sidePlate([
    [-.066,.012],[.063,.012],[.062,-.068],[.044,-.131],[.014,-.197],
    [-.106,-.161],[-.087,-.107],[-.074,-.049],
  ],.083,dark,-.0415,[],extendedMagazine);
  const extendedBase = panel(.092,.024,.130,.006,metal,0,-.181,-.045,extendedMagazine);
  extendedBase.rotation.x = .29;
  for (const x of [-.043,.043]) {
    panel(.005,.162,.019,.002,metal,x,-.074,-.040,extendedMagazine).rotation.x = .24;
    panel(.005,.159,.014,.002,edge,x,-.087,.002,extendedMagazine).rotation.x = .24;
    panel(.006,.038,.006,.0013,green,x,-.059,.023,extendedMagazine);
  }

  const quickMagazine = attachment('magazine', 'quick-magazine', magazine);
  panel(.079,.089,.124,.009,dark,0,-.035,-.004,quickMagazine).rotation.x = .11;
  panel(.092,.024,.138,.006,ivory,0,-.084,-.013,quickMagazine);
  for (const x of [-.043,.043]) {
    panel(.007,.043,.073,.002,metal,x,-.037,-.014,quickMagazine);
    panel(.009,.014,.014,.003,rubber,x,-.099,-.033,quickMagazine).rotation.x = .22;
  }
  panel(.088,.011,.012,.003,rubber,0,-.108,-.035,quickMagazine);
  yield;
  model.updateMatrixWorld(true);
  const magazineGrips = {};
  for (const [id, group] of Object.entries(slotParts.magazine)) {
    const bounds = new THREE.Box3().setFromObject(group);
    const grip = bounds.getCenter(new THREE.Vector3()).sub(magazine.position);
    grip.x = bounds.min.x - magazine.position.x + .007;
    grip.z -= .019;
    magazineGrips[id] = grip;
  }
  const magazineGrip = magazineGrips.standard.clone();
  for (const variants of Object.values(slotParts)) for (const part of Object.values(variants)) {
    yield;
    joinParts(part);
  }

  // Everything added so far belongs to the carbine; the gloves, sleeves and muzzle follow.
  const bodyParts = [...model.children];

  const gloveGeometry = new THREE.SphereGeometry(1,22,16);
  const up = new THREE.Vector3(0,1,0);
  const direction = new THREE.Vector3();
  const wrist = new THREE.Vector3();

  function glovePad(parent, position, scale, material) {
    const pad = mesh(gloveGeometry,material,...position,parent);
    pad.scale.set(...scale);
    return pad;
  }

  function finger(hand, origin, joints, radius) {
    const group = new THREE.Group();
    group.position.set(...origin);
    hand.add(group);
    const path = [[0,0,0], ...joints].map(point => new THREE.Vector3(...point));
    for (let index = 1; index < path.length; index++) {
      const start = path[index - 1];
      const end = path[index];
      const width = radius * (1 - (index - 1) * .11);
      direction.subVectors(end,start);
      const center = start.clone().lerp(end,.5);
      const segment = mesh(new THREE.CapsuleGeometry(width, Math.max(.001,direction.length() - width),5,12),
        index === 1 ? fabric : leather,center.x,center.y,center.z,group);
      segment.quaternion.setFromUnitVectors(up,direction.normalize());
    }
    return group;
  }

  // The procedural gloves and sleeves stand in until the suit's own hands are on.
  let modelHands = false;
  function sleeve(shoulder, hand, wristOffset) {
    const cuff = new THREE.Group();
    const origin = new THREE.Vector3(...shoulder);
    const offset = new THREE.Vector3(...wristOffset);
    mesh(new THREE.CylinderGeometry(.044,.072,1,20,1),fabric,0,0,0,cuff);
    mesh(new THREE.CylinderGeometry(.048,.054,.11,20,1),rubber,0,.449,0,cuff);
    panel(.072,.34,.030,.009,dark,-.031,.091,.013,cuff).rotation.y = .36;
    panel(.039,.19,.023,.007,metal,-.048,.14,.022,cuff).rotation.y = .36;
    model.add(cuff);
    cuff.visible = showHands;
    // The operator's suit arm replaces the plain sleeve once its model is in (first-person-arms.mjs);
    // a wrist cuff in the suit's armour closes the join between its forearm and the glove.
    const wristCuff = mesh(new THREE.CylinderGeometry(.043,.05,.05,20,1),armor,0,0,0,model);
    wristCuff.visible = false;
    let update = null;
    const arm = showHands ? createSuitArm(model, origin.x < 0 ? 'L' : 'R', { onChange: () => update?.() }) : null;
    update = () => {
      wrist.copy(offset).applyQuaternion(hand.quaternion).add(hand.position);
      // The suit's own skinned arms and hands (first-person-arms.mjs registerSuitHands) replace
      // every procedural part once they are in.
      const suited = !modelHands && arm?.place(origin, wrist);
      cuff.visible = showHands && !suited && !modelHands;
      if (arm) arm.root.visible = !!suited && hand.visible;
      direction.subVectors(wrist,origin);
      wristCuff.visible = !!suited && hand.visible;
      if (suited) {
        wristCuff.quaternion.setFromUnitVectors(up,direction.clone().normalize());
        wristCuff.position.copy(wrist).addScaledVector(direction.clone().normalize(), -.012);
      }
      cuff.position.copy(origin).lerp(wrist,.5);
      cuff.scale.y = direction.length();
      cuff.quaternion.setFromUnitVectors(up,direction.normalize());
    };
    return update;
  }

  yield;
  const supportHand = new THREE.Group();
  supportHand.visible = showHands;
  supportHand.position.copy(SUPPORT_REST);
  model.add(supportHand);
  glovePad(supportHand,[-.024,-.021,.038],[.035,.043,.069],fabric).rotation.x = .26;
  glovePad(supportHand,[-.05,-.009,.043],[.012,.027,.048],leather).rotation.x = .2;
  const supportingFingers = [];
  for (let i = 0; i < 4; i++) {
    const z = -.04 + i * .023;
    const rise = .035 - Math.abs(i - 1.5) * .003;
    supportingFingers.push(finger(supportHand,[-.046,.004,z],
      [[.005,rise * .63,-.004],[.026,rise,-.009],[.044,rise * .77,-.007]],.0104));
    glovePad(supportHand,[-.047,.017,z],[.010,.014,.012],leather);
  }
  finger(supportHand,[-.043,-.004,.080],[[.004,.020,.008],[.017,.041,.003],[.024,.043,-.012]],.013);
  // A moulded armour plate over the back of the support hand and a knuckle bar across the fingers.
  glovePad(supportHand,[-.03,-.03,.03],[.026,.012,.05],armor).rotation.set(.26,0,-.5);
  glovePad(supportHand,[-.05,.006,-.006],[.009,.012,.05],armor);
  const updateSupportSleeve = sleeve([-.29,-.35,.23],supportHand,[-.022,-.046,.090]);

  yield;
  const gripHand = new THREE.Group();
  gripHand.visible = showHands;
  gripHand.position.copy(GRIP_REST);
  model.add(gripHand);
  glovePad(gripHand,[.008,-.032,.017],[.040,.058,.058],fabric).rotation.x = .37;
  glovePad(gripHand,[-.023,-.045,.035],[.019,.041,.039],leather).rotation.x = .43;
  for (let i = 0; i < 3; i++) {
    finger(gripHand,[.015,-.030-i*.021,-.019+i*.005],
      [[-.007,-.001,-.036],[-.028,.005,-.047],[-.054,.009,-.036]],.011);
  }
  // Knuckle guard and back-of-hand plate on the trigger hand.
  glovePad(gripHand,[.026,-.02,.014],[.03,.05,.014],armor).rotation.set(.37,.3,0);
  glovePad(gripHand,[.019,-.044,-.019],[.009,.036,.011],armor).rotation.x = .2;
  const indexFinger = finger(gripHand,[.004,.004,-.015],
    [[-.019,.014,-.057],[-.039,.013,-.094],[-.049,.019,-.088]],.0097);
  finger(gripHand,[.030,-.004,.029],[[.017,.022,-.010],[.013,.035,-.043],[-.011,.038,-.053]],.012);
  const updateGripSleeve = sleeve([.19,-.39,.49],gripHand,[.010,-.067,.061]);

  // Moves the trigger hand to another weapon's grip (arsenal-models.mjs), its sleeve with it. The
  // suit's own hand, once worn, may hold that weapon in its own way (`suited`: position and turn).
  let grip = { position: GRIP_REST, suited: null };
  function placeGrip(position, suited = null) {
    grip = { position, suited };
    const held = modelHands && suited;
    gripHand.position.copy(held ? suited.position : position);
    if (held) gripHand.rotation.copy(suited.turn); else gripHand.rotation.set(0, 0, 0);
    updateGripSleeve();
  }

  function poseHands(reach, recoil) {
    for (const gloveFinger of supportingFingers) gloveFinger.rotation.z = -.22 * Math.sin(reach * Math.PI);
    indexFinger.rotation.x = -recoil * .11;
    updateSupportSleeve();
  }

  // The gloves take on the operator's suit too.
  if (showHands) registerGloves({ fabric, leather, armor });
  // Then the suit's own hands take over from the procedural ones.
  const suitHands = {
    model, gripHand, supportHand, gripRest: GRIP_REST, supportRest: SUPPORT_REST,
    useModelHands(on) {
      modelHands = on;
      for (const hand of [gripHand, supportHand]) for (const part of hand.children) part.visible = !on;
      placeGrip(grip.position, grip.suited);
      updateSupportSleeve();
    },
  };
  if (showHands) registerSuitHands(suitHands);
  updateGripSleeve();
  poseHands(0,0);

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0,.025,barrelSockets.standard+muzzleTips.standard);
  model.add(muzzle);
  // A layered star, petal and core flash (shot-fx.mjs), re-rolled every shot.
  const flash = createMuzzleFlash();
  muzzle.add(flash);

  let currentLoadout = DEFAULT_WEAPON_LOADOUT;

  function setLoadout(loadout = DEFAULT_WEAPON_LOADOUT) {
    const next = normalizeWeaponLoadout(loadout);
    for (const [slot, variants] of Object.entries(slotParts)) {
      if (next[slot] === currentLoadout[slot]) continue;
      const previous = variants[currentLoadout[slot]];
      const active = variants[next[slot]];
      if (previous) previous.visible = false;
      if (active) active.visible = true;
    }
    sight.position.y = sightHeights[next.optic];
    if (next.barrel !== currentLoadout.barrel || next.muzzle !== currentLoadout.muzzle) {
      muzzleMount.position.z = barrelSockets[next.barrel];
      muzzle.position.z = muzzleMount.position.z+muzzleTips[next.muzzle];
    }
    if (next.magazine !== currentLoadout.magazine) magazineGrip.copy(magazineGrips[next.magazine]);
    if (next.finish !== currentLoadout.finish) {
      const palette = finishPalette(next.finish);
      ivory.color.setHex(palette.shell);
      metal.color.setHex(palette.steel);
      dark.color.setHex(palette.receiver);
      edge.color.setHex(palette.trim);
    }
    if (next.accent !== currentLoadout.accent) {
      const accent = accentPalette(next.accent);
      green.color.setHex(accent.cell);
      green.emissive.setHex(accent.emitter);
      glass.color.setHex(accent.glass);
      cellGlass.color.setHex(accent.cover);
    }
    currentLoadout = next;
  }

  // Other weapons reuse the gloves and muzzle flash and hide the carbine body.
  function setBodyVisible(visible) {
    for (const part of bodyParts) part.visible = visible && !part.userData.replaced && (!part.name || slotVisible(part));
  }

  // Adds the modelled body and bolt around the slot parts, sights and gloves.
  function replaceBody(modelled, modelledBolt) {
    for (const part of bodyParts) {
      if (!part.isMesh) continue;
      part.visible = false;
      part.userData.replaced = true;
    }
    model.add(modelled);
    bodyParts.push(modelled);
    if (modelledBolt) {
      for (const part of bolt.children) part.visible = false;
      bolt.add(modelledBolt);
    }
  }

  function slotVisible(part) {
    const [slot, id] = part.name.split(':');
    return !Object.hasOwn(slotParts, slot) || currentLoadout[slot] === id;
  }

  return {
    model, muzzle, flash, sight, aimParts, magazine, magazineGrip, supportHand, gripHand, bolt, poseHands, placeGrip, setLoadout, setBodyVisible,
    restGrip() { placeGrip(grip.position, grip.suited); },
    replaceBody, shell: ivory,
    get suited() { return modelHands; },
    // The suit's own hands on it (first-person-arms.mjs), once they have taken over.
    get suitHands() { return modelHands && suitHands.frames ? suitHands : null; },
    materials: { shell: ivory, steel: metal, dark, edge, rubber, accent: green, glass, cellGlass },
  };
}
