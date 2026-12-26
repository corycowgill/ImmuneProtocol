// The far end of the artery, and the first thing a player sees of it: the aortic valve from the vessel's
// side, with the light of the heart behind it. Folded lips of muscle grow out of the chamber's wall round
// an opening some thirty metres across; three leaflets hang in it, thin enough to shine through; behind
// them a lit passage runs on into the depth; and at every beat the leaflets open and red cells pour out
// over the chamber. Where it stands and how wide it is, is in artery-vessels.mjs.
//
// It is the brightest thing in the arena, and pathogens come from in front of it. So its light has no more
// than it needs, and sinks towards the lower lip, which is what stands behind them from most of the floor.
import * as THREE from './vendor/three.module.js';
import { ARTERY_MOUTH, ARTERY_STREAM, curvePoint, mouthPlace, mouthRadius } from './artery-vessels.mjs';
import { ROOFLINE, VESSEL_BEAT, closedNormals, wallMargin, wallTint, wallVein } from './arena-scene.mjs';
import { patchShell } from './ground-fx.mjs';
import { bioMaterial, mergeGeometries, redCellGeometry, seeded } from './level-props.mjs';
import { roofHeight } from './landmarks.mjs';

const TAU = Math.PI * 2;
const { posts: POSTS, reach: REACH } = ARTERY_MOUTH;
const turnBetween = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

// The light of the heart, from its middle outwards, as linear light: gold, orange, and the red it leaves
// in flesh it has to come through. And the same once the core is dying: what the infection makes of it.
const WELL = { hot: [1.3, .78, .34], warm: [1.05, .3, .07], deep: [.5, .032, .026] };
const ILL = { hot: [.5, .2, .42], warm: [.36, .05, .2], deep: [.16, .012, .07] };
const HEALTHY_LIGHT = new THREE.Color(0xffa060), SICK_LIGHT = new THREE.Color(0xa04a90);

// ---------------------------------------------------------------- the lips

// Three folds lie one outside the other, round on top and sharp where they meet, each with its own swell
// round the opening; the posts run out across them like roots.
const soft = (a, b, k = 5) => Math.log(Math.exp(a * k) + Math.exp(b * k)) / k;
const FOLDS = [
  { at: () => .85, wide: .95, high: angle => .5 + .3 * Math.sin(3 * angle + 1) },
  { at: angle => 2.75 + .35 * Math.sin(3 * angle + 2.2), wide: 1.05, high: angle => 1.25 + .7 * Math.sin(2 * angle + .3) + .3 * Math.sin(5 * angle) },
  { at: angle => 4.95 + .6 * Math.sin(2 * angle + 4) + .3 * Math.sin(5 * angle), wide: 1.5, high: angle => .95 + .8 * Math.sin(2 * angle + 2.4) + .4 * Math.sin(3 * angle) },
];
function lipHeight(out, angle) {
  let front = -2;
  for (const { at, wide, high } of FOLDS) front = soft(front, high(angle) - 1.35 * ((out - at(angle)) / wide) ** 2);
  // Bundles of muscle, winding outwards, never two of a width.
  const winding = angle + .05 * Math.sin(out * .75 + angle * 5) * Math.min(1, out / 5);
  const bundle = Math.sin(winding * 23 + out * .55 + 2.2 * Math.sin(angle * 4)) * (.6 + .4 * Math.sin(angle * 7 + 1.3)) + .7 * Math.sin(winding * 41 - out * .8 + 3 * Math.sin(angle * 3)) * (.5 + .5 * Math.sin(angle * 5 + 2));
  front += .17 * bundle * Math.min(1, .3 + out * .35) * (1 - .75 * THREE.MathUtils.smoothstep(out, 5.5, 7.5));
  for (const post of POSTS) {
    const off = turnBetween(angle + .035 * out * Math.sin(out * .6 + post), post) / .12;
    front += (2.1 - out * .16) * Math.exp(-off * off) * Math.min(1, .35 + out * .5) * (1 + .14 * Math.sin(off * 9));
  }
  return front;
}

// The surface is a grid: columns round the opening, and rows from deep in the throat out over the lips
// and into the chamber's wall, floor or roof. [metres outside the edge, how far down the throat (1..0)].
const COLUMNS = 288, DEPTH = 5.6;
const THROAT = [1, .82, .62, .42, .24, .1].map(down => [0, down]);
const LIPS = [.12, .34, .58, .82, 1.06, 1.3, 1.52, 1.74, 1.98, 2.26, 2.56, 2.86, 3.16, 3.46, 3.74, 3.98, 4.26, 4.6, 5, 5.45, 5.95, 6.5, 7.1, 7.9, 9, 10.4].map(out => [out, 0]);
const ROWS = [...THROAT, ...LIPS], FIRST = THROAT.length;
// Within this many metres of the opening's edge the chamber's own wall is cut away.
const CUT = 4.5;

// In the arena, from the mouth's frame.
const C = Math.cos(ARTERY_MOUTH.tilt), S = Math.sin(ARTERY_MOUTH.tilt);
const toArena = (x, y, z, out) => out.set(ARTERY_MOUTH.x + x, ARTERY_MOUTH.y + y * C - z * S, ARTERY_MOUTH.z + y * S + z * C);
const outside = ({ x, y, z }) => y < -.3 || y > roofHeight(x, z, 1) || wallMargin(x, y, z) < 0;

function* lipGeometry() {
  const width = COLUMNS + 1, count = ROWS.length * width, scratch = new THREE.Vector3();
  const fronts = ROWS.map(() => new Float32Array(COLUMNS));
  for (let row = 0; row < ROWS.length; row++) {
    const [out, down] = ROWS[row];
    for (let column = 0; column < COLUMNS; column++) {
      const angle = column / COLUMNS * TAU, edge = lipHeight(out, angle);
      fronts[row][column] = down ? THREE.MathUtils.lerp(edge, -DEPTH, down) : edge;
    }
    if (row % 8 === 7) yield;
  }
  yield;
  // How far in front of the mouth's plane the chamber's wall stands, at each outer row: there the lips
  // rise to meet it, and past them it takes them in.
  for (let row = FIRST; row < ROWS.length; row++) {
    const [out] = ROWS[row], meet = THREE.MathUtils.smoothstep(out, 1.1, 3.3), sink = THREE.MathUtils.smoothstep(out, 6.2, 9);
    if (!meet) continue;
    const wall = new Float32Array(COLUMNS);
    for (let column = 0; column < COLUMNS; column++) {
      const angle = column / COLUMNS * TAU, r = mouthRadius(angle) + out;
      // (Low down the line starts beneath the floor, and comes up out of it on its way to the wall.)
      let front = 9;
      while (front > -26 && toArena(Math.cos(angle) * r, Math.sin(angle) * r, front, scratch).y < -.3) front -= .5;
      while (front > -26 && !outside(toArena(Math.cos(angle) * r, Math.sin(angle) * r, front, scratch))) front -= .5;
      wall[column] = front;
    }
    for (let column = 0; column < COLUMNS; column++) {
      // (Smoothly, but never behind the most forward of it close by.)
      let mean = 0, most = -Infinity;
      for (let step = -5; step <= 5; step++) { const front = wall[(column + step + COLUMNS) % COLUMNS]; mean += front / 11; most = Math.max(most, front); }
      mean = (mean + most) / 2;
      const own = fronts[row][column];
      // (It keeps its folds as it rises.)
      fronts[row][column] = THREE.MathUtils.lerp(own + meet * Math.max(0, mean + .9 - own * .6), mean - .9, sink);
    }
    yield;
  }
  const position = new Float32Array(count * 3), uv = new Float32Array(count * 2), index = [];
  let round = 0;
  for (let column = 0; column <= COLUMNS; column++) {
    const angle = column / COLUMNS * TAU, c = Math.cos(angle), s = Math.sin(angle), edge = mouthRadius(angle);
    let along = 0;
    for (let row = 0; row < ROWS.length; row++) {
      const [out, down] = ROWS[row], i = row * width + column, front = fronts[row][column % COLUMNS];
      // The throat widens a little behind the edge, so the edge overhangs it.
      const r = edge + out + .5 * Math.sin(Math.min(1, down * 1.4) * Math.PI * .5) * (down ? 1 : 0);
      position.set([c * r, s * r, front], i * 3);
      if (row) along += Math.hypot(r - Math.hypot(position[(i - width) * 3], position[(i - width) * 3 + 1]), front - position[(i - width) * 3 + 2]);
      uv[i * 2 + 1] = along / 4.6;
      if (row && column) index.push(i - width - 1, i - 1, i - width, i - width, i - 1, i);
    }
    round += edge * TAU / COLUMNS;
    if (column % 72 === 71) yield;
  }
  // A whole number of tiles round it, at about the scale of the wall's own.
  const tiles = Math.round(round / 4.6);
  for (let i = 0; i < count; i++) uv[i * 2] = (i % width) / COLUMNS * tiles;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(index);
  yield;
  closedNormals(geometry, COLUMNS, false);
  yield;
  // Where they run out on the wall they are lit as it is, so that no line shows where they meet.
  const { normal } = geometry.attributes, own = new THREE.Vector3(), wall = new THREE.Vector3(), e = .3;
  for (let row = FIRST; row < ROWS.length; row++) {
    const blend = THREE.MathUtils.smoothstep(ROWS[row][0], 5, 7.4);
    if (row % 3 === 0) yield;
    if (blend) for (let i = row * width; i < (row + 1) * width; i++) {
      const { x, y, z } = toArena(position[i * 3], position[i * 3 + 1], position[i * 3 + 2], scratch);
      if (y < .8) wall.set(0, 1, 0);
      else wall.set(wallMargin(x + e, y, z) - wallMargin(x - e, y, z), wallMargin(x, y + e, z) - wallMargin(x, y - e, z), wallMargin(x, y, z + e) - wallMargin(x, y, z - e)).normalize();
      own.fromBufferAttribute(normal, i).lerp(wall.set(wall.x, wall.y * C + wall.z * S, wall.z * C - wall.y * S), blend).normalize();
      normal.setXYZ(i, own.x, own.y, own.z);
    }
  }
  yield;
  return { geometry, fronts };
}

// Roots of the same muscle that run out from the lips over the wall, and fine vessels between them.
function* rootGeometry(random) {
  const roots = [], at = new THREE.Vector3(), toMouth = new THREE.Matrix4().makeRotationX(ARTERY_MOUTH.tilt).setPosition(ARTERY_MOUTH.x, ARTERY_MOUTH.y, ARTERY_MOUTH.z).invert();
  const back = [[-1.25, -.9], [-1, .25], [-.58, .84], [0, 1.05], [.58, .84], [1, .25], [1.25, -.9]];
  for (let i = 0; i < 22; i++) {
    const strong = i < 11, turn = (i % 11 + random() * .6) / 11 * TAU, r = mouthRadius(turn) + 6 + random() * 1.2;
    toArena(Math.cos(turn) * r, Math.sin(turn) * r, 0, at);
    if (at.y < 1.5 || at.y > 15) continue;
    // Out from the opening: along the wall that way is round the chamber one way or the other, or up it.
    const heading = Math.atan2(Math.cos(turn), Math.sin(turn)) + (random() - .5) * .5;
    const angle = Math.atan2(at.z / 92, at.x / 66);
    roots.push(wallVein({ angle, height: at.y, heading, length: strong ? 10 + random() * 8 : 7 + random() * 6, radius: strong ? .55 + random() * .4 : .2 + random() * .12, step: strong ? .9 : .7, back }, random).geometry.applyMatrix4(toMouth));
    yield;
  }
  return mergeGeometries(roots);
}

// What the shell's shader and the light in the flesh need at each corner: `color` as the wall has it (pale
// on the crests, dark in the creases), and `mouthLit`: how much of the light gets there, and how far the
// beat moves it.
function* lightLips(geometry, rows, width) {
  const { position, normal } = geometry.attributes, color = new Float32Array(position.count * 3), at = new THREE.Vector3(), tint = new THREE.Color(), lit = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    if (i % 900 === 899) yield;
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), row = rows ? Math.floor(i / width) : -1;
    const [out, down] = row < 0 ? [Math.hypot(x, y) - mouthRadius(Math.atan2(y, x)), 0] : rows[row];
    // Straight from the opening on to whatever faces it, and through the thin edge.
    const far = Math.hypot(x, y, z - 3) || 1, facing = Math.max(0, -(normal.getX(i) * x + normal.getY(i) * y + normal.getZ(i) * (z - 3)) / far);
    const post = Math.max(...POSTS.map(place => Math.exp(-((turnBetween(Math.atan2(y, x), place) / .16) ** 2))));
    lit[i * 2] = down ? (.6 - .22 * down) * (1 - .7 * post) : Math.min(.76, .46 * (1 - .45 * post) * Math.exp(-out / .55) + .75 * facing * Math.exp(-out / 2.6));
    lit[i * 2 + 1] = Math.exp(-(((out - 1.5) / 2.4) ** 2)) * (1 - down);
    // The creases: lower than the folds on either side of them, along the grid's rows or across them.
    let low = 0;
    if (row > 1 && row < rows.length - 2) for (const step of [1, 2]) low = Math.max(low, (position.getZ(i - step * width) + position.getZ(i + step * width)) * .5 - z);
    if (row >= 0) { const column = i % width, start = i - column, near = step => position.getZ(start + (column + step + width - 1) % (width - 1)); low = Math.max(low, ((near(-3) + near(3)) * .5 - z) * 1.4); }
    // And the further out, the less light finds its way there.
    const shade = THREE.MathUtils.clamp(1 - low * 2.6, .04, 1) * (1 - .55 * THREE.MathUtils.smoothstep(out, 1.5, 5.6));
    // Where they run out on the wall they have its own colour, and its shade under the roof.
    toArena(x, y, z, at);
    wallTint(tint, Math.atan2(at.z / 92, at.x / 66), at.y, at.x, at.y, at.z).multiplyScalar(THREE.MathUtils.lerp(ROOFLINE.shade, 1, THREE.MathUtils.smoothstep(roofHeight(at.x, at.z, 1) - at.y, 0, ROOFLINE.wall)));
    const wall = row < 0 ? 1 : THREE.MathUtils.smoothstep(out, 5, 7.4), own = [.08 + .82 * shade, .03 + .74 * shade, .03 + .7 * shade];
    color.set([tint.r, tint.g, tint.b].map((value, k) => THREE.MathUtils.lerp(own[k], value, wall)), i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute('mouthLit', new THREE.BufferAttribute(lit, 2));
  return geometry;
}

const LIGHT_GLSL = /* glsl */ `
  uniform vec3 mouthHot, mouthWarm, mouthDeep;
  uniform float mouthBeat;
  // The light after some of it has been lost in flesh: 1 is none lost.
  vec3 mouthLight(float share) {
    vec3 light = mix(mouthDeep, mouthWarm, smoothstep(.28, .8, share));
    return mix(light, mouthHot, smoothstep(.78, 1.05, share)) * share * (.76 + .26 * mouthBeat);
  }`;
// Lit flesh is seen through the haze better than what the haze lies in front of.
const CLEAR_GLSL = /* glsl */ `
  #ifdef USE_FOG
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, (1. - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth)) * (.86 - .6 * mouthClear));
  #endif`;

function lipSkin(uniforms, shell) {
  const skin = shell?.skin.clone() ?? bioMaterial('mucosa', [1, 1], { color: 0xc48890, vertexColors: true });
  skin.side = THREE.FrontSide;
  if (shell) patchShell(skin, { area: 'artery', kind: 'wall', detail: shell.detail, sheenStrength: .25 });
  const { onBeforeCompile } = skin, key = skin.customProgramCacheKey;
  skin.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(skin, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute vec2 mouthLit; varying float vMouthLit; uniform float mouthBeat;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vMouthLit = mouthLit.x;
      transformed += objectNormal * mouthLit.y * .3 * (mouthBeat - .2);`);
    shader.fragmentShader = `varying float vMouthLit;\n${LIGHT_GLSL}\n` + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float mouthGrain = ${shell ? '(.35 + 1.1 * shellHeight) * (1. - .6 * min(1., shellVesselMask))' : '1.'};
        // The light comes from behind: what turns its side to the eye is thinnest that way.
        float mouthTurned = 1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
        float mouthClear = clamp(vMouthLit * (.75 + .5 * mouthTurned), 0., 1.);
        totalEmissiveRadiance += mouthLight(clamp(vMouthLit * mouthGrain * (.75 + .5 * mouthTurned), 0., .86));`);
    const fog = /#ifdef USE_FOG\s+gl_FragColor\.rgb = mix\(gl_FragColor\.rgb, fogColor[\s\S]*?#endif/;
    shader.fragmentShader = fog.test(shader.fragmentShader) ? shader.fragmentShader.replace(fog, CLEAR_GLSL) : shader.fragmentShader.replace('#include <fog_fragment>', CLEAR_GLSL);
  };
  skin.customProgramCacheKey = () => (shell ? key.call(skin) : '') + '|mouth-lips';
  return skin;
}

// ---------------------------------------------------------------- the leaflets

// Each hangs from the opening's edge between two posts, sagging behind it like a pocket, and ends in a
// thicker cord that hangs free. `open` 0: at rest, reaching well in; 1: thrown back by the blood.
const ACROSS = 30, INWARD = 15, CORD = [[.5, .55], [1, .9], [.86, 1.7], [.2, 2.05], [-.5, 1.75]];
function leafletPose(open) {
  const position = [], point = new THREE.Vector3(), ahead = new THREE.Vector3();
  for (let leaf = 0; leaf < 3; leaf++) {
    const from = POSTS[leaf], span = (POSTS[(leaf + 1) % 3] - from + TAU) % TAU, reach = THREE.MathUtils.lerp(REACH[leaf], .26 + .06 * leaf, open);
    const at = (u, v, out) => {
      const angle = from + span * v, hang = Math.sin(Math.PI * v), r = mouthRadius(angle) * (1 - u * reach * hang ** .75) + .25 * (1 - u);
      const ripple = Math.sin(v * 19 + leaf * 2) * .22 * u * hang;
      return out.set(Math.cos(angle) * r, Math.sin(angle) * r, -1.1 - 2.2 * hang * (1 - u) - 1.5 * hang * Math.sin(Math.PI * u) * (1 - .55 * open) + (1.1 + 2.1 * open) * hang * u ** 1.5 + ripple);
    };
    for (let row = 0; row <= INWARD + CORD.length; row++) for (let column = 0; column <= ACROSS; column++) {
      const v = column / ACROSS, u = Math.min(1, row / INWARD);
      at(u, v, point);
      if (row > INWARD) {
        // The cord: the sheet's edge rolled up, thickest in its middle.
        const [inwards, behind] = CORD[row - INWARD - 1], thick = .1 + .2 * Math.sin(Math.PI * v) + .14 * Math.exp(-(((v - .5) / .06) ** 2));
        at(.96, v, ahead).sub(point).normalize();
        point.addScaledVector(ahead, -inwards * thick);
        point.z -= (behind - .5) * thick;
      }
      position.push(point.x, point.y, point.z);
    }
  }
  return position;
}

function* leafletGeometry() {
  const rows = INWARD + CORD.length, index = [], sheet = [], uv = [];
  for (let leaf = 0; leaf < 3; leaf++) for (let row = 0; row <= rows; row++) for (let column = 0; column <= ACROSS; column++) {
    const v = column / ACROSS, u = Math.min(1, row / INWARD);
    uv.push(v * 2.2 + leaf * .37, u * 3.1);
    sheet.push(u, v, Math.max(0, row - INWARD) / CORD.length);
    if (row && column) {
      const i = (leaf * (rows + 1) + row) * (ACROSS + 1) + column, before = i - ACROSS - 1;
      index.push(before - 1, before, i - 1, before, i, i - 1);
    }
  }
  const pose = open => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(leafletPose(open), 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
  };
  const rest = pose(0);
  yield;
  const { position, normal } = pose(1).attributes;
  rest.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  rest.setAttribute('sheet', new THREE.Float32BufferAttribute(sheet, 3));
  rest.morphAttributes = { position: [position], normal: [normal] };
  return rest;
}

function leafletSkin(uniforms) {
  const skin = bioMaterial('neural', [1, 1], { color: 0xb8525a, roughness: .36, clearcoat: .8, clearcoatRoughness: .2, side: THREE.DoubleSide });
  skin.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'attribute vec3 sheet; varying vec3 vSheet; varying vec2 vMouthAt;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSheet = sheet; vMouthAt = position.xy;');
    shader.fragmentShader = `varying vec3 vSheet; varying vec2 vMouthAt;\n${LIGHT_GLSL}\n` + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Fibres from post to post, close together, and a few strong ones; the sheet thins towards its cord.
        float fibre = dot(texture2D(map, vMapUv).rgb, vec3(.45)), strong = dot(texture2D(map, vMapUv * vec2(.31, .43) + .2).rgb, vec3(.45));
        float thick = mix(.62, .14, smoothstep(0., .92, vSheet.x)) + .34 * smoothstep(.0, .3, vSheet.z);
        thick += .5 * (1. - smoothstep(.0, .05, vSheet.y * (1. - vSheet.y)));
        float mouthShare = clamp((1. - thick) * mix(.62, 1.12, smoothstep(.12, .5, fibre)) * mix(.72, 1.08, smoothstep(.15, .42, strong)), 0., 1.);
        // Brightest where the light stands right behind it, and it sinks towards the lower lip.
        mouthShare *= mix(.78, 1.04, exp(-dot(vMouthAt * vec2(.09, .15), vMouthAt * vec2(.09, .15)))) * mix(.66, 1., smoothstep(-7., 1.5, vMouthAt.y));
        totalEmissiveRadiance += mouthLight(mouthShare) * .8;
        float mouthClear = .75;`)
      .replace('#include <fog_fragment>', CLEAR_GLSL);
  };
  skin.customProgramCacheKey = () => 'mouth-leaflets';
  return skin;
}

// ---------------------------------------------------------------- what is behind them

// The passage beyond, drawn on one sheet at the back of the throat: each pixel follows its own line of
// sight on down a tube with ribbed walls, towards the light at its far end, past cells carried this way.
function passage(uniforms, rich) {
  const across = 48, rings = [0, .5, 1], position = [], index = [];
  rings.forEach((share, ring) => {
    for (let i = 0; i <= across; i++) {
      const angle = i / across * TAU, r = (mouthRadius(angle) + .9) * share;
      position.push(Math.cos(angle) * r, Math.sin(angle) * r, -DEPTH + .1);
      if (ring && i) { const at = ring * (across + 1) + i; index.push(at - across - 2, at - 1, at - across - 1, at - across - 1, at - 1, at); }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, rich },
    vertexShader: /* glsl */ `
      varying vec3 vAt, vWay;
      void main() {
        vAt = position;
        vWay = position - (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vAt, vWay;
      uniform float mouthClock, rich;
      ${LIGHT_GLSL}
      float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
      float noise(vec2 p, float wrap) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        float a = mod(i.x, wrap), b = mod(i.x + 1., wrap);
        return mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), f.x), mix(hash(vec2(a, i.y + 1.)), hash(vec2(b, i.y + 1.)), f.x), f.y);
      }
      // Where a line from p along d (per metre of depth) meets a tube of this radius round the axis.
      float meets(vec2 p, vec2 d, float radius) {
        float a = dot(d, d) + 1e-6, b = dot(p, d), c = dot(p, p) - radius * radius;
        return (-b + sqrt(max(0., b * b - a * c))) / a;
      }
      void main() {
        const vec2 SIZE = vec2(15.8, 9.8);
        vec3 way = normalize(vWay);
        vec2 p = vAt.xy / SIZE, d = way.xy / max(.12, -way.z) / SIZE;
        // The passage runs on level, not square to the leaning mouth, so its light shows from the floor.
        d.y += .038;
        float depth = min(90., meets(p, d, 1.06));
        vec2 end = p + d * depth;
        float turn = atan(end.y, end.x) / 6.28318;
        float surge = mouthClock * 5. + mouthBeat * 1.5;
        // Its ribs, and folds that wander along it.
        float relief = noise(vec2(turn * 24., depth * .22 + 3.), 24.) * .6 + noise(vec2(turn * 9. + 40., depth * .5), 90.) * .4;
        relief *= .3 + .7 * pow(abs(sin(depth * .42 + 2.5 * noise(vec2(turn * 6., depth * .1), 6.))), .7);
        float thick = exp(-depth * .036);
        relief *= .7 + .6 * noise(vec2(turn * 70., depth * .12), 70.);
        vec3 wall = mouthDeep * (.1 + 2.2 * relief * relief) + mouthWarm * relief * relief * 1.1 * (1. - .75 * thick);
        // The light at the far end, and the plasma it hangs in: streaks that open out towards the eye.
        vec2 off = p + d * 15.;
        float r = length(off), around = atan(off.y, off.x) / 6.28318;
        float glow = exp(-r * r * 2.1);
        float rays = noise(vec2(around * 34., mouthClock * .5), 34.) * .5 + noise(vec2(around * 13. + 60., mouthClock * .31 + r * 1.6), 13.) * .5;
        float drift = log(r + .06) * 2.4 - mouthClock * .9;
        float cloud = noise(vec2(around * 8., drift), 8.) * .6 + (rich > .5 ? noise(vec2(around * 17., drift * 2.3 + 9.), 17.) * .4 : .2);
        float plasma = clamp(glow * (.5 + .8 * cloud) + (.2 + .5 * glow) * smoothstep(.4, .9, rays) * .6, 0., 1.);
        vec3 light = mix(mouthDeep * .8, mouthWarm, smoothstep(.12, .5, plasma));
        light = mix(light, mouthHot, smoothstep(.42, .92, plasma)) * (.55 + .6 * plasma);
        vec3 color = mix(light, wall, thick * (1. - .8 * glow)) * (.8 + .26 * mouthBeat);
        // Cells on their way up the passage, dark against the light, in sheets that come one after another.
        if (rich > .5) for (int sheet = 0; sheet < 5; sheet++) {
          float way = surge * .055 + float(sheet) * .2, near = fract(way), at = mix(38., .4, near);
          vec2 q = (p + d * at) * SIZE / 4.4 + float(sheet) * 5.7 + floor(way) * 3.1, id = floor(q);
          float seed = hash(id);
          if (seed < .5) continue;
          vec2 lean = vec2(cos(seed * 40.), sin(seed * 40.)), f = fract(q) - .5 - (vec2(seed, fract(seed * 7.)) - .55) * .45;
          float body = length(vec2(dot(f, lean), dot(f, vec2(-lean.y, lean.x)) * (1. + 1.8 * fract(seed * 13.)))), size = .07 + .17 * fract(seed * 5.) * fract(seed * 5.), soft = .02 + fwidth(q.x);
          float cover = (1. - smoothstep(size - soft, size + soft, body)) * smoothstep(0., .3, near) * (1. - smoothstep(.86, 1., near));
          color = mix(color, mouthDeep * (.06 + .5 * smoothstep(size * .4, size, body)) * (.5 + plasma), cover * mix(.6, .96, near));
        }
        // It sinks towards the lower lip, where pathogens stand before it.
        color *= mix(.42, 1., smoothstep(-6.5, 2., vAt.y));
        gl_FragColor = vec4(color, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(geometry, material);
}

// ---------------------------------------------------------------- the light in the air

// Sheets across the light's way: one close to the mouth that carries its halo in the haze, and the rest
// further and further out, each showing where the light that has passed between the leaflets crosses it.
// They fade as the eye comes up to them, and to one that looks away from the light.
const SHEETS = [[1.5, 1], [6, 0], [12, 0], [20, 0], [30, 0]], SOURCE = [ARTERY_MOUTH.x, ARTERY_MOUTH.y + 5, ARTERY_MOUTH.z - 17];
function lightShafts(uniforms) {
  const position = [], index = [];
  SHEETS.forEach(([ahead, halo], sheet) => {
    const grown = 1 + ahead / 17, wide = halo ? 46 : 20 * grown, high = halo ? 28 : 12 * grown, y = halo ? ARTERY_MOUTH.y : SOURCE[1] - 5 * grown;
    for (const [x, up] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) position.push(x * wide + ARTERY_MOUTH.x, y + up * high, ARTERY_MOUTH.z + 5 + ahead);
    const i = sheet * 4;
    index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  const material = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, source: { value: new THREE.Vector3(...SOURCE) }, centre: { value: new THREE.Vector3(ARTERY_MOUTH.x, ARTERY_MOUTH.y, ARTERY_MOUTH.z) }, posts: { value: new THREE.Vector3(...POSTS) } },
    vertexShader: /* glsl */ `
      varying vec3 vAir; varying float vNear; uniform vec3 centre;
      void main() {
        vAir = position;
        // (The halo's sheet stands close to the wall, and would show where it runs into it. From the far end
        // of the chamber there is more haze to shine on.)
        vNear = position.z < centre.z + 8. ? smoothstep(8., 40., cameraPosition.z - position.z) * (1. + .8 * smoothstep(55., 105., cameraPosition.z - position.z)) : smoothstep(4., 22., cameraPosition.z - position.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vAir; varying float vNear;
      uniform vec3 source, centre, posts, mouthWarm, mouthDeep; uniform float mouthClock, mouthBeat;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float ahead = vAir.z - centre.z, light;
        vec3 tint;
        if (ahead < 8.) {
          vec2 off = (vAir.xy - centre.xy) / vec2(22., 13.);
          float r = length(off);
          light = (exp(-r * r * 1.9) * .26 + exp(-r * r * .75) * .1) * (1. - smoothstep(1.2, 2.05, r)) * (1. - smoothstep(10., 18.5, vAir.y));
          // (Low down is where pathogens stand before it.)
          light *= mix(.35, 1., smoothstep(2., 11., vAir.y));
          tint = mix(mouthDeep * 1.4, mouthWarm, .45);
        } else {
          // Back along the light to the opening, and where between the leaflets it came through.
          vec3 ray = source + (vAir - source) * ((centre.z - source.z) / (vAir.z - source.z));
          vec2 through = (ray.xy - centre.xy) / vec2(16.5, 8.4);
          float r = length(through), turn = atan(through.y, through.x);
          vec3 away = abs(mod(vec3(turn) - posts + 3.14159, 6.28318) - 3.14159);
          float post = min(away.x, min(away.y, away.z));
          float edge = mix(1., mix(.46, .8, mouthBeat), smoothstep(0., 1.05, post));
          float rays = noise(vec2(turn * 5., mouthClock * .16)) * .6 + noise(vec2(turn * 13. + 5., mouthClock * .23)) * .4;
          // (They all start from one point, which is not to be seen.)
          rays = mix(.55, rays, smoothstep(.15, .6, r));
          light = (1. - smoothstep(edge * .35, edge * 1.12, r)) * (.3 + 1.1 * smoothstep(.3, .75, rays));
          light *= .13 * exp(-(ahead - 8.) / 26.) * (.7 + .5 * noise(vAir.xy * .3 + vec2(ahead, -mouthClock * .3))) * smoothstep(2.5, 9., vAir.y);
          tint = mouthWarm;
        }
        gl_FragColor = vec4(tint, light * vNear * (.7 + .55 * mouthBeat));
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 3;
  return mesh;
}

// ---------------------------------------------------------------- the blood

// Every cell finds its own place from the clock alone: it leaves with one of the beats, a slug of them
// at a time, is swept along ARTERY_STREAM and strung out on the way. Half of them are lost from sight
// over the chamber's middle, so the flood at the mouth thins to a stream over the player's head.
// Two drawings of them, so that a player who looks away from the mouth does not pay for its flood:
// [how many, how many on Low, how far along the course they last at most].
const KNOTS = 24, FLOOD = [210, 50, .55], STREAM = [170, 40, 1], BEAT = 1 / 1.2;
function bloodStream(uniforms, random) {
  const steps = Array.from({ length: 481 }, (_, i) => new THREE.Vector3(...curvePoint(ARTERY_STREAM.points, i / 480)));
  const metres = [0];
  for (let i = 1; i <= 480; i++) metres.push(metres[i - 1] + steps[i].distanceTo(steps[i - 1]));
  const length = metres[480], knots = [];
  for (let knot = 0, i = 0; knot <= KNOTS; knot++) {
    while (i < 479 && metres[i + 1] < length * knot / KNOTS) i++;
    knots.push(steps[i].clone().lerp(steps[i + 1], THREE.MathUtils.clamp((length * knot / KNOTS - metres[i]) / (metres[i + 1] - metres[i]), 0, 1)));
  }
  const body = redCellGeometry(16, [[0, -.09], [.5, -.15], [.8, -.2], [1, 0], [.8, .2], [.5, .15], [0, .09]]);
  const speed = 14, beats = Math.ceil(length / speed / BEAT);
  const skin = bioMaterial('red-cell', [1, 1], { color: 0xd89490, roughness: .34, clearcoat: .55, clearcoatRoughness: .3, emissive: 0x3a0306, emissiveIntensity: .3 });
  skin.defines = { ...skin.defines, KNOTS };
  skin.userData.healthy = true; // Far over any infected ground.
  skin.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, { knots: { value: knots }, course: { value: new THREE.Vector4(length, speed, BEAT, beats) } });
    shader.vertexShader = /* glsl */ `
      attribute vec4 seed, more; uniform vec3 knots[KNOTS + 1]; uniform vec4 course; uniform float mouthClock; varying float vFromMouth;
      vec3 onCourse(float metres, out vec3 along) {
        float at = clamp(metres / course.x, 0., .9999) * float(KNOTS);
        int i = int(at); float t = at - float(i);
        vec3 b = knots[i], c = knots[i + 1], a = i > 0 ? knots[i - 1] : 2. * b - c, d = i + 2 <= KNOTS ? knots[i + 2] : 2. * c - b;
        along = normalize(.5 * (c - a + 2. * t * (2. * a - 5. * b + 4. * c - d) + 3. * t * t * (3. * b - a - 3. * c + d)));
        return .5 * (2. * b + t * (c - a + t * (2. * a - 5. * b + 4. * c - d + t * (3. * b - a - 3. * c + d))));
      }
      mat3 tumble(vec3 axis, float angle) {
        float s = sin(angle), c = cos(angle), k = 1. - c; axis = normalize(axis);
        return mat3(c + axis.x * axis.x * k, axis.y * axis.x * k + axis.z * s, axis.z * axis.x * k - axis.y * s,
          axis.x * axis.y * k - axis.z * s, c + axis.y * axis.y * k, axis.z * axis.y * k + axis.x * s,
          axis.x * axis.z * k + axis.y * s, axis.y * axis.z * k - axis.x * s, c + axis.z * axis.z * k);
      }
      mat3 cellTurn; vec3 cellAt; float cellSize;
      void placeCell() {
        float age = mod(mouthClock - seed.x * course.z, course.z * course.w);
        // Thrown out hard, then carried; the slug pulls apart as it goes.
        float metres = course.y * age + 6. * (1. - exp(-age * 2.2)) + (more.y - .5) * 1.6 * min(age, 6.);
        vec3 along, middle = onCourse(metres, along);
        vec3 side = normalize(cross(along, vec3(0., 1., 0.))), up = cross(side, along);
        float swirl = seed.z * 6.28318 + mouthClock * (.25 + .5 * seed.w), wide = mix(4.6, ${ARTERY_STREAM.radius.toFixed(1)}, smoothstep(4., 60., metres)) * mix(.75, 1., smoothstep(0., 14., metres));
        cellAt = middle + (side * cos(swirl) * (metres < 20. ? 1.35 : 1.) + up * sin(swirl)) * seed.y * wide;
        float life = course.x * more.w;
        cellSize = more.x * smoothstep(0., 5., metres) * (1. - smoothstep(life * .72, life, metres)) * (metres < course.x ? 1. : 0.);
        // One that comes at the eye shrinks away instead of filling the frame.
        cellSize *= smoothstep(1.5, 4., distance(cellAt, cameraPosition));
        cellTurn = tumble(vec3(seed.z - .5, seed.w - .5, more.y - .5), mouthClock * (.6 + 2. * more.z) + seed.x * 5.);
        vFromMouth = metres;
      }\n` + shader.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n placeCell(); objectNormal = cellTurn * objectNormal;')
      .replace('#include <begin_vertex>', 'vec3 transformed = cellAt + cellTurn * (position * cellSize);');
    shader.fragmentShader = `varying float vFromMouth;\n${LIGHT_GLSL}\n` + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // Close to the mouth the light shines through its thin middle and round its rim.
        float cellFacing = abs(dot(normal, normalize(vViewPosition)));
        totalEmissiveRadiance += (mouthDeep * .12 + mouthWarm * .5 * pow(1. - cellFacing, 3.)) * exp(-vFromMouth * .03);`);
  };
  skin.customProgramCacheKey = () => 'mouth-blood';
  const group = new THREE.Group(), drawn = [FLOOD, STREAM].map(([count, few, reach]) => {
    const geometry = new THREE.InstancedBufferGeometry().copy(body), seeds = new Float32Array(count * 4), more = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      seeds.set([Math.floor(random() * beats) + random() ** 1.7 * .62, Math.sqrt(random()), random(), random()], i * 4);
      more.set([.42 + random() ** 2 * .62, random(), random(), reach - (reach < 1 ? random() * .25 : 0)], i * 4);
    }
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
    geometry.setAttribute('more', new THREE.InstancedBufferAttribute(more, 4));
    geometry.boundingSphere = new THREE.Box3().setFromPoints(knots.slice(0, Math.ceil(KNOTS * reach) + 1)).getBoundingSphere(new THREE.Sphere());
    geometry.boundingSphere.radius += 6;
    group.add(new THREE.Mesh(geometry, skin));
    return high => { geometry.instanceCount = high ? count : few; };
  });
  group.name = 'blood-stream';
  return { group, setQuality(high) { for (const draw of drawn) draw(high); } };
}

// ---------------------------------------------------------------- the whole of it

// `shell`: { skin: the chamber wall's own material, detail } so that the lips are made of the wall.
export function* arteryMouthSteps(root, { shell = null, random = seeded(7411) } = {}) {
  const uniforms = { mouthBeat: VESSEL_BEAT, mouthClock: { value: 0 }, mouthHot: { value: new THREE.Vector3(...WELL.hot) }, mouthWarm: { value: new THREE.Vector3(...WELL.warm) }, mouthDeep: { value: new THREE.Vector3(...WELL.deep) } };
  const rich = { value: 1 }, mouth = new THREE.Group();
  mouth.name = 'artery-mouth';
  mouth.position.set(ARTERY_MOUTH.x, ARTERY_MOUTH.y, ARTERY_MOUTH.z);
  mouth.rotation.x = ARTERY_MOUTH.tilt;
  root.add(mouth);
  const { geometry: lips, fronts } = yield* lipGeometry();
  yield* lightLips(lips, ROWS, COLUMNS + 1);
  yield;
  const roots = yield* rootGeometry(random);
  yield;
  yield* lightLips(roots, null, 0);
  yield;
  const flesh = new THREE.Mesh(mergeGeometries([lips, roots]), lipSkin(uniforms, shell));
  flesh.name = 'mouth-lips';
  yield;
  const leaflets = new THREE.Mesh(yield* leafletGeometry(), leafletSkin(uniforms));
  leaflets.name = 'mouth-leaflets';
  const beyond = passage(uniforms, rich);
  beyond.name = 'mouth-passage';
  mouth.add(flesh, leaflets, beyond);
  yield;
  const shafts = lightShafts(uniforms);
  yield;
  const blood = bloodStream(uniforms, random);
  shafts.name = 'mouth-shafts';
  root.add(shafts, blood.group);
  const light = new THREE.PointLight(HEALTHY_LIGHT, 0, 62, 1.6);
  // Close before the opening, so it rakes across the folds of the lips instead of falling flat on them.
  light.position.copy(toArena(0, .5, 4.5, new THREE.Vector3()));
  root.add(light);
  let illness = 0;
  const shades = [[uniforms.mouthHot.value, WELL.hot, ILL.hot], [uniforms.mouthWarm.value, WELL.warm, ILL.warm], [uniforms.mouthDeep.value, WELL.deep, ILL.deep]].map(([value, well, ill]) => [value, new THREE.Vector3(...well), new THREE.Vector3(...ill)]);
  return {
    // `health`: the arterial core's, 0 to 100. Below half the light sickens with it.
    update(clock, dt, health = 100) {
      uniforms.mouthClock.value = clock;
      const ill = 1 - THREE.MathUtils.smoothstep(health, 8, 55);
      illness = dt ? THREE.MathUtils.damp(illness, ill, .8, dt) : ill;
      for (const [value, healthy, sick] of shades) value.lerpVectors(healthy, sick, illness);
      const beat = VESSEL_BEAT.value;
      leaflets.morphTargetInfluences[0] = Math.min(1, beat * 1.05) * (1 - .4 * illness);
      light.color.lerpColors(HEALTHY_LIGHT, SICK_LIGHT, illness);
      light.intensity = (130 + 80 * beat) * (1 - .55 * illness);
    },
    setQuality(high) {
      rich.value = high ? 1 : 0;
      shafts.visible = high;
      blood.setQuality(high);
    },
    // What a point of the arena is in, for a shot's mark: 'flesh', 'light' (through the opening), 'clear'
    // (where the chamber's wall is cut away for it), or null, which is none of its business.
    at(x, y, z) {
      if (z > -58) return null; // Most shots never come near it.
      const { angle, out, front } = mouthPlace(x, y, z, at);
      if (out > ROWS.at(-1)[0] || front > 14 || front < -26) return null;
      if (out < 0) return front < -.6 ? 'light' : 'clear';
      return front < surface(fronts, out, angle) ? 'flesh' : out < CUT ? 'clear' : null;
    },
    // The way the lips face there.
    facing(point, normal) {
      const height = (x, y) => { const angle = Math.atan2(y, x); return surface(fronts, Math.max(0, Math.hypot(x, y) - mouthRadius(angle)), angle); };
      const { angle, out } = mouthPlace(point.x, point.y, point.z, at), r = mouthRadius(angle) + out, x = Math.cos(angle) * r, y = Math.sin(angle) * r, e = .2;
      const across = height(x - e, y) - height(x + e, y), up = height(x, y - e) - height(x, y + e);
      return normal.set(across, up * C - 2 * e * S, up * S + 2 * e * C).normalize();
    },
  };
}
const at = {};
// The lips' height at a place on them, from the drawn grid.
function surface(fronts, out, angle) {
  let row = FIRST;
  while (row < ROWS.length - 2 && ROWS[row + 1][0] < out) row++;
  const share = THREE.MathUtils.clamp((out - ROWS[row][0]) / (ROWS[row + 1][0] - ROWS[row][0]), 0, 1);
  const turn = ((angle / TAU % 1) + 1) % 1 * COLUMNS, column = Math.floor(turn) % COLUMNS, next = (column + 1) % COLUMNS, part = turn - Math.floor(turn);
  const low = THREE.MathUtils.lerp(fronts[row][column], fronts[row][next], part), high = THREE.MathUtils.lerp(fronts[row + 1][column], fronts[row + 1][next], part);
  return THREE.MathUtils.lerp(low, high, share);
}

// The chamber's wall, roof and wall vessels are shared by the bloodstream's arenas, and have no hole
// where the mouth stands: in the artery they are drawn without the faces that would hang in it.
export function openWall(meshes, open) {
  const point = new THREE.Vector3(), place = {};
  for (const mesh of meshes) {
    const { geometry } = mesh, whole = geometry.userData.whole ??= geometry.index;
    if (open && !geometry.userData.cut) {
      const { position } = geometry.attributes, within = new Uint8Array(position.count), kept = [], index = whole.array;
      for (let i = 0; i < position.count; i++) {
        if (position.getZ(i) > -60) continue;
        point.fromBufferAttribute(position, i);
        mouthPlace(point.x, point.y, point.z, place);
        within[i] = place.out < CUT && place.front > -16 && place.front < 14 ? 1 : 0;
      }
      for (let i = 0; i < index.length; i += 3) if (!(within[index[i]] && within[index[i + 1]] && within[index[i + 2]])) kept.push(index[i], index[i + 1], index[i + 2]);
      geometry.userData.cut = new THREE.BufferAttribute(new index.constructor(kept), 1);
    }
    geometry.setIndex(open ? geometry.userData.cut : whole);
  }
}
