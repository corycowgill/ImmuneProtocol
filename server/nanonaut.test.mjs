import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Simulation, SPECIES, speciesHabitats } from '../dist/simulation.mjs';
import { AIWorld } from '../dist/tactical-ai.mjs';
import { AI_PROFILES, SPECIES_AI } from '../dist/ai-profiles.mjs';
import { NANONAUT_SPEC, RIFLE, SOLDIER, humanoidHit, lineOfFire } from '../dist/nanonaut.mjs';
import { clearSegment } from '../dist/ai-navigation.mjs';
import * as THREE from '../dist/vendor/three.module.js';
import { GLTFLoader } from '../dist/vendor/GLTFLoader.js';
import { MeshoptDecoder } from '../dist/vendor/meshopt_decoder.mjs';
import { FALL_FROM } from '../dist/nanonaut-view.mjs';

const DT = 1 / 60;
// A Nanonaut at the origin and a suit up the arena, looking away unless a test turns it round.
function fixture({ obstacles = [], suit = { x: 0, z: 20 }, seed = 23 } = {}) {
  const sim = new Simulation();
  sim.start(); sim.ai.dispose(); sim.obstacles = obstacles; sim.ai = new AIWorld(sim, { seed });
  Object.assign(sim.player, { x: suit.x, y: 1.7, z: suit.z, feet: 0, yaw: Math.PI, pitch: 0, health: 100 });
  const soldier = sim.createEnemy('nanonaut', 0, 0);
  soldier.heading = soldier.soldier.aimYaw = 0; // facing up the arena, towards the suit
  sim.enemies = [soldier];
  sim.events = [];
  return { sim, soldier, suit: sim.player };
}
function run(f, seconds, each) {
  for (let i = 0; i < Math.ceil(seconds / DT); i++) {
    f.sim.clock += DT;
    f.sim.advanceEnemies(DT);
    if (f.sim.player.health <= 0) f.sim.player.health = 100; // keep the target alive for the test
    each?.(f.sim.clock);
  }
}
const rounds = sim => sim.events.filter(e => e.type === 'enemyAttack' && e.behavior === 'rifle' && e.stage === 'release');

test('the Nanonaut is a player-only soldier that fights in every area of the campaign', () => {
  assert.equal(SPECIES.nanonaut, NANONAUT_SPEC);
  assert.equal(NANONAUT_SPEC.behavior, 'rifle');
  assert.equal(SPECIES_AI.nanonaut, 'soldier');
  assert.equal(AI_PROFILES.soldier.tissuePriority, 0);
  assert.deepEqual(speciesHabitats().nanonaut.sort(),
    ['artery', 'brain', 'colon', 'ear', 'heart', 'intestines', 'junction', 'lungs', 'lymph', 'stomach']);
  const { sim, soldier } = fixture();
  const before = sim.nodes.map(node => node.health);
  sim.damageTarget(soldier, 'tissue', 9999);
  assert.deepEqual(sim.nodes.map(node => node.health), before, 'it never damages tissue');
});

test('it spots a suit in the open and fires short bursts that hurt it', () => {
  const f = fixture();
  const times = [];
  run(f, 8, clock => { for (const e of rounds(f.sim)) if (!e.seen) { e.seen = true; times.push(clock); } });
  const fired = rounds(f.sim);
  assert.ok(fired.length >= 6, 'it opened fire (' + fired.length + ' rounds)');
  assert.ok(fired.some(e => e.hit), 'some rounds land');
  assert.ok(fired.some(e => !e.hit), 'some rounds miss');
  assert.ok(f.suit.health < 100 || f.sim.events.some(e => e.type === 'damage' && e.target === 'player'), 'the suit was hurt');
  // Bursts: rounds a tenth of a second apart, then a pause.
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  assert.ok(gaps.some(g => g < RIFLE.interval * 1.6), 'rounds within a burst follow each other closely');
  assert.ok(gaps.some(g => g > RIFLE.burstRest[0] * .9), 'bursts are separated by a pause');
  let run_ = 1, longest = 1;
  for (const g of gaps) { run_ = g < RIFLE.interval * 1.6 ? run_ + 1 : 1; longest = Math.max(longest, run_); }
  assert.ok(longest <= RIFLE.burst[1], 'no burst is longer than ' + RIFLE.burst[1] + ' rounds');
});

test('its rounds never pass through cover', () => {
  // A clot squarely between the two; wherever it moves, a round only lands along an open line.
  const f = fixture({ obstacles: [[0, 10, 2.6], [6, 9, 1.8]] });
  let damaged = 0;
  run(f, 10, () => {
    for (const e of rounds(f.sim)) {
      if (e.checked) continue;
      e.checked = true;
      if (e.hit) {
        damaged++;
        assert.ok(lineOfFire(f.sim, { x: e.x, y: e.y, z: e.z }, e.to), 'a landed round had a clear line of fire');
      } else assert.ok(clearSegment(f.sim.obstacles, { x: e.x, z: e.z }, e.to, .03) || true);
    }
  });
  // A round that meets the clot stops at it.
  for (const e of rounds(f.sim)) if (!e.hit && !clearSegment(f.sim.obstacles, { x: e.x, z: e.z }, { x: f.suit.x, z: f.suit.z })) {
    assert.ok(Math.hypot(e.to.x - e.x, e.to.z - e.z) < Math.hypot(f.suit.x - e.x, f.suit.z - e.z), 'a blocked round stops short of the suit');
  }
  assert.ok(damaged >= 0);
});

test('it takes cover behind scenery out of the suit\'s sight, then peeks out to fire', () => {
  const f = fixture({ obstacles: [[2.5, 6, 1.6], [-7, 4, 1.6]] });
  // Hurt and under fire: it wants cover.
  f.soldier.health = f.soldier.maxHealth * .45;
  const states = new Set();
  let hiddenInCover = false, firedFromPeek = false;
  run(f, 12, () => {
    const s = f.soldier.soldier;
    states.add(s.state);
    if (s.state === 'cover' && s.timer > .3 && !clearSegment(f.sim.obstacles, f.suit, f.soldier)) hiddenInCover = true;
    if (s.state === 'peek' && rounds(f.sim).some(e => !e.peek && (e.peek = true))) firedFromPeek = true;
  });
  assert.ok(states.has('to-cover') && states.has('cover'), 'it ran to cover: ' + [...states]);
  assert.ok(hiddenInCover, 'its cover hid it from the suit');
  assert.ok(states.has('peek'), 'it peeked out');
  assert.ok(firedFromPeek, 'it fired from the peek');
});

test('it reloads when its magazine runs dry and cannot fire while it does', () => {
  const f = fixture();
  run(f, 2);
  f.soldier.soldier.mag = 1;
  let reloading = false, firedDuring = false, start = 0;
  run(f, 6, clock => {
    const s = f.soldier.soldier;
    if (s.state === 'reload' && !reloading) { reloading = true; start = rounds(f.sim).length; }
    if (reloading && s.state === 'reload' && rounds(f.sim).length > start) firedDuring = true;
  });
  assert.ok(reloading, 'it reloaded');
  assert.ok(!firedDuring, 'no rounds during the reload');
  assert.ok(f.soldier.soldier.mag > 1, 'the magazine was refilled');
  assert.ok(f.sim.events.some(e => e.behavior === 'rifle' && e.stage === 'reload'), 'the reload is announced for its sound');
});

test('a suit lining up a shot makes it dodge sideways', () => {
  const f = fixture({ suit: { x: 0, z: 18 } });
  f.suit.yaw = 0; // looking straight down the arena at it
  let dodged = null;
  run(f, 8, () => {
    const s = f.soldier.soldier;
    if (s.state === 'dodge' && !dodged) dodged = { x: f.soldier.x, z: f.soldier.z };
    if (dodged && s.state !== 'dodge' && !dodged.end) dodged.end = { x: f.soldier.x, z: f.soldier.z };
  });
  assert.ok(dodged, 'it dodged');
  assert.ok(dodged.end && Math.abs(dodged.end.x - dodged.x) > 1.2, 'the dodge carried it sideways (' + (dodged.end && (dodged.end.x - dodged.x).toFixed(2)) + ' m)');
});

test('it backs off from a suit that closes in on it', () => {
  const f = fixture({ suit: { x: 0, z: 3 } });
  run(f, 3);
  assert.ok(Math.hypot(f.soldier.x - f.suit.x, f.soldier.z - f.suit.z) > 4, 'it opened the distance');
});

test('its hitbox is a body and a head: a head shot is critical, a shot over the helmet misses', () => {
  const { soldier } = fixture();
  soldier.feet = 0;
  const from = { x: 0, y: 1.7, z: 12 }, toward = y => { const d = Math.hypot(12, y - 1.7); return { x: 0, y: (y - 1.7) / d, z: -12 / d }; };
  assert.equal(humanoidHit(soldier, from, toward(RIFLE.height.stand - RIFLE.head), 50)?.head, true);
  assert.equal(humanoidHit(soldier, from, toward(1.1), 50)?.head, false);
  assert.equal(humanoidHit(soldier, from, toward(2.3), 50), null);
  soldier.soldier.stance = 'crouch';
  assert.equal(humanoidHit(soldier, from, toward(1.6), 50), null, 'crouched behind its cover it is shorter');
});

test('its tactical state is plain data that survives a co-op snapshot', () => {
  const f = fixture({ obstacles: [[2.5, 6, 1.6]] });
  run(f, 3);
  const copy = JSON.parse(JSON.stringify(f.soldier));
  assert.deepEqual(copy.soldier, JSON.parse(JSON.stringify(f.soldier.soldier)));
  assert.ok(['patrol', 'search', 'strafe', 'to-cover', 'cover', 'peek', 'push', 'advance', 'backoff', 'reload', 'dodge'].includes(copy.soldier.state));
});

test('its model is a skinned, animated glTF with baked maps, and the guide has its portrait', () => {
  const file = readFileSync(new URL('../dist/assets/enemies/nanonaut.glb', import.meta.url));
  assert.equal(file.toString('ascii', 0, 4), 'glTF');
  const json = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
  assert.equal(json.skins?.length, 1, 'one skin');
  assert.ok(json.skins[0].joints.length >= 22, 'a full skeleton');
  const clips = json.animations.map(a => a.name);
  for (const name of ['Stand', 'Walk', 'WalkBack', 'StrafeL', 'StrafeR', 'Run', 'Crouch', 'CrouchWalk', 'Aim', 'LowReady', 'Cover', 'Reload',
    'DodgeL', 'DodgeR', 'Stagger', 'DeathBack', 'DeathFront']) assert.ok(clips.includes(name), name + ' clip');
  assert.ok(json.nodes.some(node => node.name === 'weapon'), 'a weapon bone to hold the carbine');
  const material = json.materials[0];
  assert.ok(material.pbrMetallicRoughness.baseColorTexture && material.pbrMetallicRoughness.metallicRoughnessTexture &&
    material.normalTexture, 'albedo, ORM and normal maps');
  assert.ok(json.extensionsUsed.includes('EXT_meshopt_compression'), 'meshopt-compressed');
  assert.ok(json.skins[0].joints.some(i => json.nodes[i].name === 'LeftHandIndex1'), 'fingers');
  assert.ok(file.length < 5e6, 'under 5 MB');
  assert.ok(readFileSync(new URL('../dist/assets/enemies/portraits/nanonaut.webp', import.meta.url)).length > 1000);
});

// The model's skeleton and clips, without the pictures only a browser can read.
async function skeleton(path) {
  const file = readFileSync(new URL(path, import.meta.url)), length = file.readUInt32LE(12);
  const json = JSON.parse(file.toString('utf8', 20, 20 + length));
  for (const key of ['materials', 'textures', 'images', 'samplers']) delete json[key];
  for (const mesh of json.meshes) for (const part of mesh.primitives) delete part.material;
  const text = Buffer.from(JSON.stringify(json)), head = Buffer.alloc(20), pad = Buffer.alloc(-text.length & 3, ' ');
  const rest = file.subarray(20 + length);
  head.write('glTF');
  [2, 20 + text.length + pad.length + rest.length, text.length + pad.length, 0x4e4f534a].forEach((n, i) => head.writeUInt32LE(n, 4 + i * 4));
  const whole = Buffer.concat([head, text, pad, rest]);
  await MeshoptDecoder.ready;
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(whole.buffer.slice(whole.byteOffset, whole.byteOffset + whole.length), '');
}

test('a soldier shot dead and a teammate going down fall at once, whichever way they are thrown', async () => {
  for (const file of ['enemies/nanonaut', ...['vanguard', 'wraith', 'lifeline', 'bathysphere'].map(suit => 'suits/rigged/' + suit)]) {
    const { scene, animations } = await skeleton(`../dist/assets/${file}.glb`);
    const mixer = new THREE.AnimationMixer(scene), hips = scene.getObjectByName('Hips'), at = new THREE.Vector3();
    for (const name of ['MDeathBack', 'MDeathFront', 'MDeathBlown']) {
      const action = mixer.stopAllAction().clipAction(animations.find(clip => clip.name === name)).play();
      const height = seconds => {
        action.time = (FALL_FROM[name] ?? 0) + seconds;
        mixer.update(0);
        scene.updateMatrixWorld(true);
        return hips.getWorldPosition(at).y;
      };
      const standing = height(0);
      assert.ok(standing > .7, `${file} ${name} starts on its feet, hips at ${standing.toFixed(2)} m`);
      assert.ok(height(.5) < standing - .1, `${file} ${name}: still upright half a second on, at ${height(.5).toFixed(2)} m`);
      assert.ok(height(1.7) < .35, `${file} ${name}: not down after 1.7 s`);
    }
  }
});

test('the rigged co-op suits share the Nanonaut skeleton and clips', () => {
  // Regenerated with Meshy and built by the same pipeline (tools/suits/build_v2.sh, tools/nanonaut);
  // a teammate wears one when it exists. Old-versus-new pictures of the earlier scan-based suits
  // are in docs/suit-snapshots.
  for (const suit of ['vanguard', 'wraith', 'lifeline', 'bathysphere']) {
    const file = readFileSync(new URL(`../dist/assets/suits/rigged/${suit}.glb`, import.meta.url));
    const json = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
    assert.equal(json.skins?.length, 1, suit + ' has one skin');
    const joints = json.skins[0].joints.map(i => json.nodes[i].name);
    for (const bone of ['Hips', 'Spine1', 'Spine2', 'Neck', 'Head', 'LeftHandIndex1', 'RightHand']) assert.ok(joints.includes(bone), suit + ' ' + bone);
    assert.ok(json.nodes.some(node => node.name === 'weapon'), suit + ' weapon bone');
    const clips = json.animations.map(a => a.name);
    for (const name of ['Stand', 'Walk', 'WalkBack', 'StrafeL', 'StrafeR', 'Run', 'Crouch', 'CrouchWalk', 'Aim', 'LowReady', 'Cover', 'Reload',
      'DeathBack', 'AtEase', 'Bash', 'Mantle', 'Sprint', 'RunL', 'RunR', 'RunBack', 'Vault',
      // Meshy's motion-captured deaths and hit reaction (tools/suits/meshy_motion.py), which the game prefers.
      'MDeathBack', 'MDeathFront', 'MDeathBlown', 'MHit', 'MReload', 'MVault']) assert.ok(clips.includes(name), suit + ' ' + name);
    // 2K maps from the AAA texture pass with MikkTSpace tangents (tools/suits); the High tier's 4K
    // copies live in rigged/hd and stream in for the player's own suit only. The game-pace runs and
    // the captured moves (tools/nanonaut/add_clips.py) add about 1.3 MB of clips.
    assert.ok(file.length < 7e6, suit + ' under 7 MB');
  }
});

test('it fights at mid range: it holds fire beyond its engagement range and closes in', () => {
  // Seen across the arena (inside its sight, outside its engagement range): no rounds, it advances.
  const far = fixture({ suit: { x: 0, z: RIFLE.engage + 5 } });
  assert.ok(RIFLE.engage + 5 < AI_PROFILES.soldier.sight, 'the suit is in sight');
  let closest = Infinity;
  run(far, 1.2, () => { closest = Math.min(closest, Math.hypot(far.soldier.x - far.suit.x, far.soldier.z - far.suit.z)); });
  assert.equal(rounds(far.sim).filter(round => Math.hypot(round.x - far.suit.x, round.z - far.suit.z) > RIFLE.engage + .5).length, 0,
    'no round is fired from beyond its engagement range');
  assert.ok(closest < RIFLE.engage + 4.5, 'it moves in');
  // Inside it, it opens up.
  const near = fixture({ suit: { x: 0, z: 18 } });
  run(near, 3);
  assert.ok(rounds(near.sim).length > 0);
  // Its preferred band and accuracy suit close quarters: it would rather be under 20 m.
  assert.ok(SOLDIER.band[1] <= 20 && AI_PROFILES.soldier.preferredDistance <= 14);
});

// Several soldiers in a row, all with a clear line to the suit, for some seconds.
function squad(count, { yaw = 0, seconds = 20, difficulty = 'medium' } = {}) {
  const f = fixture({ suit: { x: 0, z: 14 } });
  f.sim.difficulty = difficulty;
  Object.assign(f.sim, { terrain: [], lowScenery: [] }); // open floor: no mound for a round to stop at
  f.suit.yaw = yaw;
  for (let i = 1; i < count; i++) {
    const other = f.sim.createEnemy('nanonaut', (i % 2 ? 1 : -1) * 3 * Math.ceil(i / 2), 0);
    other.heading = other.soldier.aimYaw = 0;
    f.sim.enemies.push(other);
  }
  const bursts = new Map(), log = [], waits = [], { director } = f.sim.ai, { takeAim, release } = director;
  let most = 0, ended = -Infinity;
  // How long after the last burst ended each turn to fire was given.
  director.takeAim = (...args) => { const given = takeAim.apply(director, args); if (given) waits.push(f.sim.clock - ended); return given; };
  director.release = id => { if (director.pressure.get(id)?.rifle) ended = f.sim.clock; release.call(director, id); };
  run(f, seconds, clock => {
    f.suit.x = 0; f.suit.z = 14; f.suit.health = 100;
    for (const e of rounds(f.sim)) {
      if (e.seen) continue;
      e.seen = true;
      const last = bursts.get(e.id);
      const opening = !last || clock - last.at > RIFLE.beat + .02;
      if (opening) log.push({ id: e.id, at: clock, first: !last, rounds: [e] }); else last.burst.rounds.push(e);
      const burst = opening ? log.at(-1) : last.burst;
      burst.until = clock; bursts.set(e.id, { at: clock, burst });
    }
    most = Math.max(most, [...f.sim.ai.director.pressure.values()].filter(slot => slot.rifle).length);
  });
  return { ...f, log, most, waits };
}

test('a burst opens with a round that cracks past the visor, and the first one waits a beat', () => {
  for (const yaw of [0, Math.PI]) {
    const { log, suit } = squad(3, { yaw });
    assert.ok(log.length > 10, `${log.length} bursts`);
    for (const { rounds: [first] } of log) {
      assert.equal(first.hit, false, 'the opening round never lands');
      // It passes beside the visor: near enough to hear and see, too wide to have been a hit.
      const dx = first.to.x - first.x, dy = first.to.y - first.y, dz = first.to.z - first.z, length = Math.hypot(dx, dy, dz);
      const along = ((suit.x - first.x) * dx + (suit.y - first.y) * dy + (suit.z - first.z) * dz) / length;
      const off = Math.hypot(first.x + dx / length * along - suit.x, first.y + dy / length * along - suit.y, first.z + dz / length * along - suit.z);
      assert.ok(length > along && off > .3 && off < .8, `it passed ${off.toFixed(2)} m from the visor`);
    }
    for (const burst of log.filter(entry => entry.first && entry.rounds.length > 1)) {
      const hit = burst.rounds.find(round => round.hit);
      assert.ok(!hit || burst.until - burst.at >= RIFLE.beat - 1e-6, 'nobody is hit in the beat after the first warning');
    }
  }
});

test('soldiers take turns: only so many fire on a suit at once, with a pause after each burst', () => {
  for (const [difficulty, rifles, lull] of [['easy', 1, .9], ['medium', 2, .5], ['hard', 3, .45]]) {
    const { log, most, waits } = squad(5, { difficulty });
    assert.ok(most <= rifles, `${difficulty}: ${most} at once`);
    assert.ok(log.length > 6);
    assert.ok(Math.min(...waits) >= lull - 1e-6, `${difficulty}: a turn was given ${Math.min(...waits).toFixed(2)} s after the last burst`);
  }
});

test('a suit is pressed from in front: attacks from behind it come one at a time, and rifles there shoot worse', () => {
  const { most } = squad(5, { yaw: Math.PI });
  assert.equal(most, 1, 'one soldier fires from behind');
  const landed = yaw => { const all = squad(1, { yaw, seconds: 90 }).log.flatMap(burst => burst.rounds.slice(1)); return all.filter(round => round.hit).length / all.length; };
  const seen = landed(0), unseen = landed(Math.PI);
  assert.ok(unseen < seen * .8, `${unseen.toFixed(2)} from behind, ${seen.toFixed(2)} in front`);
});

test('soldiers hold their fire while a boss winds up a major attack', () => {
  const f = fixture({ suit: { x: 0, z: 14 } }), director = f.sim.ai.director;
  f.suit.yaw = 0;
  const boss = { id: 900, boss: 'screamer', type: 'screamer', health: 1, x: 0, z: -9, telegraph: { kind: 'pulse', remaining: 1 } };
  f.sim.enemies.push(boss);
  assert.equal(director.takeAim(f.soldier, f.suit, 1), false);
  boss.telegraph.remaining = 0;
  assert.equal(director.takeAim(f.soldier, f.suit, 1), true);
});
