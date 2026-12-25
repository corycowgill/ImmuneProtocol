// Wounds that stay on the body that was shot (dist/wounds.mjs), and what is never wounded.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { World } from '../dist/world.mjs';
import { ENEMY_MODELS, addHostileRim, addPathogenRim } from '../dist/enemy-models.mjs';
import { blockShot, turnsShot, woundView } from '../dist/pathogen-views.mjs';
import { DeathFX } from '../dist/death-fx.mjs';
import { WOUNDS, healWounds, openWounds, setWoundDetail, settleWounds, woundBody } from '../dist/wounds.mjs';

const paint = new Proxy({ createRadialGradient: () => ({ addColorStop() {} }) }, { get: (target, key) => target[key] ?? (() => {}), set: () => true });
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => paint }) };

const body = () => new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), addPathogenRim(new THREE.MeshStandardMaterial()));
const holes = mesh => mesh.material.wounds.woundState.value.x;
const hole = (mesh, i = 0) => mesh.material.wounds.woundAt.value[i];
// Where a hole is in the world now: the skin on its line, on the side it came in from.
const seen = (mesh, i = 0) => {
  const at = hole(mesh, i), way = mesh.material.wounds.woundWay.value[i];
  mesh.updateWorldMatrix(true, false);
  const off = Math.sqrt(Math.max(0, 1 - at.x ** 2 - at.y ** 2 - at.z ** 2));
  return new THREE.Vector3(at.x, at.y, at.z).addScaledVector(way, -off).applyMatrix4(mesh.matrixWorld);
};
const eye = { x: 0, y: 0, z: 10 };

test('rounds in one place open one hole and widen it; rounds elsewhere open another', () => {
  const mesh = body();
  woundBody(mesh, { point: { x: .3, y: .2, z: .9 }, eye, damage: 23 });
  const first = hole(mesh).w;
  for (let i = 0; i < 12; i++) woundBody(mesh, { point: { x: .3 + (i % 3) * .02, y: .2, z: .9 }, eye, damage: 23 });
  assert.equal(holes(mesh), 1);
  assert.ok(hole(mesh).w > first * 1.3 && hole(mesh).w <= .55, `a crater, but not the whole body: ${hole(mesh).w}`);
  woundBody(mesh, { point: { x: -.5, y: -.3, z: .8 }, eye, damage: 23 });
  assert.equal(holes(mesh), 2);
  // The same line from behind is another hole: it opens the side it came in by.
  woundBody(mesh, { point: { x: .3, y: .2, z: -.9 }, eye: { x: 0, y: 0, z: -10 }, damage: 23 });
  assert.equal(holes(mesh), 3);
});

test('a hole stays on the skin it was torn in, however the body turns, moves and swells', () => {
  const mesh = body(), model = new THREE.Group();
  model.add(mesh);
  mesh.scale.setScalar(.5);
  model.position.set(3, 1, -4);
  model.rotation.set(.2, 1.1, -.3);
  model.updateMatrixWorld(true);
  const point = new THREE.Vector3(3.1, 1.15, -3.6);
  woundBody(mesh, { point, eye: { x: 3.1, y: 1.15, z: 8 }, damage: 23 });
  const torn = seen(mesh);
  assert.ok(torn.distanceTo(point) < .1, `it opens under the crosshair: ${torn.toArray()}`);
  const local = model.worldToLocal(torn.clone());
  model.position.set(-6, 2, 5);
  model.rotation.set(0, -2, .4);
  model.scale.set(1.1, .9, 1.1);
  model.updateMatrixWorld(true);
  assert.ok(seen(mesh).distanceTo(model.localToWorld(local.clone())) < 1e-4);
});

test('a hole in a bent limb is kept where that limb has its skin at rest', () => {
  // An arm along +x, its forearm bent straight up.
  const geometry = new THREE.BoxGeometry(2, .2, .2, 8, 1, 1).translate(1, 0, 0), { position } = geometry.attributes;
  const index = [], weight = [];
  for (let i = 0; i < position.count; i++) { index.push(position.getX(i) > 1 ? 1 : 0, 0, 0, 0); weight.push(1, 0, 0, 0); }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
  const [upper, fore, hand] = [new THREE.Bone(), new THREE.Bone(), new THREE.Bone()];
  upper.add(fore); fore.add(hand);
  fore.position.x = hand.position.x = 1;
  const mesh = new THREE.SkinnedMesh(geometry, addHostileRim(new THREE.MeshStandardMaterial()));
  mesh.add(upper);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([upper, fore, hand]));
  fore.rotation.z = Math.PI / 2;
  mesh.updateMatrixWorld(true);
  woundBody(mesh, { point: { x: 1, y: .6, z: .1 }, eye: { x: 1, y: .6, z: 9 }, damage: 23, kind: 'suit', wide: .05 });
  const at = hole(mesh);
  assert.ok(Math.abs(at.x - 1.6) < .05 && Math.abs(at.y) < .05, `the middle of the forearm, stretched out: ${at.toArray()}`);
});

test('a body wears so many holes and no more, fewer on Low, and the newest is among them', () => {
  const pepper = mesh => { for (let i = 0; i < 30; i++) { const a = i * 2.4; woundBody(mesh, { point: { x: Math.sin(a) * .95, y: ((i * 7) % 13) / 8 - .8, z: Math.cos(a) * .95 }, eye: { x: Math.sin(a) * 9, y: 0, z: Math.cos(a) * 9 }, damage: 10 }); } };
  const high = body(), low = body();
  pepper(high);
  assert.equal(holes(high), WOUNDS);
  woundBody(high, { point: { x: .1, y: .05, z: .99 }, eye: { x: .1, y: .05, z: 9 }, damage: 30 });
  assert.ok(Array.from({ length: WOUNDS }, (x, i) => seen(high, i)).some(at => at.distanceTo({ x: .1, y: .05, z: .99 }) < .12), 'the last shot shows');
  setWoundDetail(false);
  try { pepper(low); assert.equal(holes(low), 3); } finally { setWoundDetail(true); }
  assert.equal(low.material.wounds.woundAt.value.length, WOUNDS, 'the shader is the same on every quality');
});

test('a hole is this body\'s alone, and a body from the pool is whole', () => {
  const material = () => addPathogenRim(new THREE.MeshStandardMaterial());
  const world = Object.assign(Object.create(World.prototype), {
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), enemyViews: new Map(), enemyPool: new Map(), clock: 0, random: () => .5,
    shadowGeometry: new THREE.PlaneGeometry(2, 2), shadowMaterial: new THREE.MeshBasicMaterial(),
  });
  world.camera.position.set(0, 1, 80);
  const template = new THREE.Group(), membrane = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), material());
  membrane.name = 'attack-membrane';
  template.add(membrane);
  world.enemyModels = new Map([['virus', template]]);
  const virus = id => ({ id, type: 'virus', x: id * 4, y: 1, z: 0, heading: 0, radius: 1, maxHealth: 60, action: 'idle', actionProgress: 0 });
  const wave = [virus(1), virus(2)];
  world.updateEnemies(wave, 1 / 60);
  const [hurt, whole] = [1, 2].map(id => world.enemyViews.get(id));
  assert.ok(woundView(hurt, { damage: 23, source: 'player' }, { x: 4, y: 1, z: .9 }, { x: 4, y: 1, z: 9 }, 0xff3020));
  assert.equal(holes(hurt.skin), 1);
  assert.equal(holes(whole.skin), 0);
  assert.equal(holes(membrane), 0, 'nor the one all others are copied from');
  // Fifteen more, killed and born again.
  world.updateEnemies([], 1 / 60);
  for (let round = 0; round < 15; round++) {
    const next = [virus(10 + round * 2), virus(11 + round * 2)];
    world.updateEnemies(next, 1 / 60);
    for (const { id } of next) {
      const view = world.enemyViews.get(id);
      assert.equal(holes(view.skin), 0, 'a newcomer is whole');
      woundView(view, { damage: 23, source: 'player' }, { x: id * 4, y: 1, z: .9 }, { x: id * 4, y: 1, z: 9 }, 0xff3020);
    }
    world.updateEnemies([], 1 / 60);
  }
});

test('a sealed boss, a shield and the body\'s own small bites are never torn open', () => {
  const view = enemy => ({ skin: body(), type: 'x', enemy });
  const shot = { damage: 23, source: 'player' }, at = { x: 0, y: 0, z: .9 };
  const sealed = view({ boss: 'leech', damageScale: .4 }), open = view({ boss: 'leech', damageScale: 1.7 });
  assert.ok(turnsShot(sealed, shot) && !woundView(sealed, shot, at, eye));
  assert.ok(!turnsShot(open, shot) && woundView(open, shot, at, eye));
  assert.ok(turnsShot(open, { ...shot, damage: 0, blocked: 'shield' }));
  // An armoured elite is only tougher, and the machine's hull lets a tenth through: both are marked.
  assert.ok(!turnsShot(view({ elite: 'armoured', damageScale: .72 }), shot));
  const hull = view({ boss: 'nanobot', damageScale: .1 });
  assert.ok(!turnsShot(hull, shot) && woundView(hull, { ...shot, damage: 2.3 }, at, eye));
  for (const source of ['stun', 'immune']) { const one = view({}); assert.ok(!woundView(one, { damage: 23, source }, at, eye)); assert.equal(holes(one.skin), 0); }
});

test('a Shellback\'s plate is chipped where it turned the round, and its body is untouched', () => {
  const guard = new THREE.Group(), plate = body(), skin = body();
  guard.add(plate);
  const view = { guard, plates: plate.material, skin, enemy: {}, model: { position: new THREE.Vector3() }, block: 0 };
  blockShot(view, { x: 0, y: .2, z: .95 }, eye);
  assert.equal(holes(plate), 1);
  assert.equal(holes(skin), 0);
  healWounds(view.plates);
  assert.equal(holes(plate), 0);
});

test('raw flesh gives no light; a machine\'s hole glows only while it cools', () => {
  const glow = mesh => mesh.material.wounds.woundHot.value.r;
  const flesh = body(), machine = body();
  for (const kind of ['flesh', 'boss', 'suit', 'plate']) { woundBody(flesh, { point: { x: 0, y: 0, z: 1 }, eye, kind, fluid: 0xffe000 }); assert.equal(glow(flesh), 0, kind); }
  woundBody(machine, { point: { x: 0, y: 0, z: 1 }, eye, kind: 'machine' });
  assert.ok(glow(machine) > .4);
  for (let i = 0; i < 180; i++) settleWounds(machine.material, 1 / 60);
  assert.equal(glow(machine), 0);
  assert.equal(holes(machine), 1, 'the hole itself stays');
});

test('the blow rings out through the skin, and not at all with reduced motion', () => {
  const mesh = body(), { woundState } = mesh.material.wounds;
  woundBody(mesh, { point: { x: 0, y: 0, z: 1 }, eye });
  assert.ok(woundState.value.y > 0);
  settleWounds(mesh.material, 1 / 60, true);
  assert.equal(woundState.value.y, 0);
  woundBody(mesh, { point: { x: 0, y: 0, z: 1 }, eye });
  for (let i = 0; i < 90; i++) settleWounds(mesh.material, 1 / 60);
  assert.equal(woundState.value.y, 0);
});

test('the shot that kills rings out through the corpse too, and its hole stays on it', () => {
  const mesh = body(), { woundState } = mesh.material.wounds;
  woundBody(mesh, { point: { x: 0, y: 0, z: 1 }, eye, kind: 'machine' });
  const deaths = Object.assign(Object.create(DeathFX.prototype), {
    clock: 0, killed: new Map(), push: new THREE.Vector3(), pose: () => true, updateChunks() {}, updateSplats() {},
    corpses: [{ view: { skin: mesh }, dir: new THREE.Vector3(), delay: 0, t: 0, duration: 9 }],
  });
  for (let i = 0; i < 120; i++) deaths.update(1 / 60);
  assert.equal(woundState.value.y, 0);
  assert.equal(mesh.material.wounds.woundHot.value.r, 0);
  assert.equal(holes(mesh), 1);
});

test('a hit is torn open from where it was fired: a teammate, a turret or a blast', () => {
  const world = Object.assign(Object.create(World.prototype), {
    camera: { position: { x: 0, y: 1.6, z: 5 } }, deaths: { viewer: null }, drawnSuits: [{ id: 'b', x: 9, y: 1.6, z: 0 }],
    enemyViews: new Map([[7, { enemy: { x: 0, y: 1, z: -4, radius: 1 } }]]),
  });
  const hit = { id: 7, x: 0, y: 1, z: -3.2, source: 'player' }, blast = { x: 2, y: 0, z: -4, radius: 5 }, turret = { x: 1, y: .8, z: 1 };
  assert.equal(world.firedFrom({ ...hit, playerId: 'b' }, null, null, 'a').x, 9);
  assert.equal(world.firedFrom({ ...hit, playerId: 'a' }, null, null, 'a'), world.camera.position);
  assert.equal(world.firedFrom({ ...hit, source: 'turret' }, null, turret, 'a'), turret);
  assert.equal(world.firedFrom({ ...hit, z: -4, source: 'grenade' }, blast, null, 'a'), blast, 'caught by the blast, at its middle');
  assert.equal(world.firedFrom(hit, blast, null, 'a'), world.camera.position, 'a round on its skin in the same step is still a round');
});

test('a material without wounds of its own is left alone', () => {
  const plain = new THREE.Mesh(new THREE.SphereGeometry(1, 6, 4), new THREE.MeshStandardMaterial());
  assert.equal(woundBody(plain, { point: { x: 0, y: 0, z: 1 }, eye }), false);
  assert.equal(woundBody(null, { point: { x: 0, y: 0, z: 1 }, eye }), false);
  healWounds(plain.material); settleWounds(plain.material, .1); healWounds(undefined);
  assert.ok(Object.keys(openWounds(plain.material)).includes('woundMeat'));
});

// Runs a material's own changes over three.js's shader, as the renderer would.
function shaderOf(material) {
  const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
  const shader = { uniforms: {}, vertexShader, fragmentShader };
  material.onBeforeCompile(shader);
  const whole = text => { let last; do { last = text; text = text.replace(/#include <(\w+)>/g, (line, name) => THREE.ShaderChunk[name]); } while (text !== last); return text; };
  return { vertex: whole(shader.vertexShader), fragment: whole(shader.fragmentShader), uniforms: shader.uniforms };
}
const count = (text, piece) => text.split(piece).length - 1;

test('every change to the creatures\' shader finds its place in it', () => {
  for (const material of [addPathogenRim(new THREE.MeshPhysicalMaterial()), addHostileRim(new THREE.MeshStandardMaterial())]) {
    const { vertex, fragment, uniforms } = shaderOf(material);
    assert.ok(vertex.indexOf('transformed += sunk') > vertex.indexOf('vec3 transformed = vec3( position )'), 'the dent is made in the skin\'s own space');
    assert.ok(vertex.indexOf('transformed += sunk') < vertex.indexOf('vec4 skinVertex'), 'and before the bones move it');
    // In this order: its colour, how wet it is, which way it faces, and then what glows.
    const places = ['rawFlesh = smoothstep', 'mix(mix(roughnessFactor', 'metalnessFactor = mix(metalnessFactor, woundCoat', 'float steep', 'totalEmissiveRadiance *= 1.'].map(piece => fragment.indexOf(piece));
    assert.ok(places.every((at, i) => at > (places[i - 1] ?? 0)), `${places}`);
    assert.equal(count(fragment, 'RE_Direct( directLight'), count(fragment, 'if ( directLight.visible ) RE_Direct( directLight'), 'no lamp is worked out that does not reach the body');
    for (const name of ['woundAt', 'woundWay', 'woundState', 'woundMeat', 'woundFine']) assert.equal(uniforms[name], material.wounds[name] ?? uniforms[name], name);
    assert.ok(uniforms.woundMeat && uniforms.woundFine);
  }
});

test('a picture used twice is read once, though the loader hands out copies of it', () => {
  const picture = () => new THREE.DataTexture(new Uint8Array(4), 1, 1), colour = picture(), orm = picture();
  const maps = { map: colour, emissiveMap: colour.clone(), roughnessMap: orm, metalnessMap: orm.clone(), aoMap: orm.clone() };
  const thrifty = addPathogenRim(new THREE.MeshPhysicalMaterial(maps)), plain = addPathogenRim(new THREE.MeshPhysicalMaterial({ ...maps, emissiveMap: picture(), metalnessMap: picture(), aoMap: picture() }));
  const reads = material => ['emissiveMap', 'metalnessMap', 'aoMap'].map(name => count(shaderOf(material).fragment, `texture2D( ${name},`));
  assert.deepEqual(reads(thrifty), [0, 0, 0]);
  assert.deepEqual(reads(plain), [1, 1, 1], 'pictures of their own are still read');
  assert.notEqual(thrifty.customProgramCacheKey(), plain.customProgramCacheKey(), 'and the two never share a program');
});

test('every organic species has a colour of its own at a distance', () => {
  const kin = Object.entries(ENEMY_MODELS).filter(([, model]) => model.kin != null).map(([type, model]) => [type, new THREE.Color(model.kin)]);
  assert.ok(kin.length >= 13);
  for (const [type, colour] of kin) {
    const { l } = colour.getHSL({}, THREE.SRGBColorSpace);
    assert.ok(l > .6, `${type}'s is lighter than the tissue behind it: ${l.toFixed(2)}`);
  }
  // The two that are otherwise one scan, and the two dark ones that swim together.
  const apart = (a, b) => { const [x, y] = [a, b].map(type => kin.find(([name]) => name === type)[1]); return Math.hypot(x.r - y.r, x.g - y.g, x.b - y.b); };
  assert.ok(apart('phage', 'latcher') > .5);
  assert.ok(apart('spore', 'splitter') > .5);
});
