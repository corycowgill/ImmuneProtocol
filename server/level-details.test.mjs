import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createLevelProps } from '../dist/level-props.mjs';
import { arenaObstacles, TISSUE_NODES } from '../dist/simulation.mjs';
import { ORGAN_MISSIONS } from '../dist/organs.mjs';
import { chunkInstances, cullDecor, LOD_BACK, LOD_BEND, TAPER } from '../dist/decor-chunks.mjs';
import { presets } from '../dist/graphics-presets.mjs';
import { baseFloorHeight, floorHeight, wallMargin } from '../dist/arena-scene.mjs';
import { ROOTED_ORDER, colony, morphing, swell } from '../dist/ground-growth.mjs';
import { createOrganEnvironment } from '../dist/organ-world.mjs';
import { groundHeight, terrainFootprints, terrainFor } from '../dist/terrain.mjs';

const nodesOf = area => TISSUE_NODES[area] ?? ORGAN_MISSIONS[area]?.nodes ?? [];
const AREAS = ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain'];
// The small intestine's villus forest and the colon's microbiome (level-props.mjs) already carpet
// those floors, so they add fewer, larger pieces.
const STATIC_DETAILS = new Set(['ground-nodules', 'papilla-tufts', 'floor-grit', 'droplets', 'clinging-bubbles']);
const MINIMUM = { intestines: 15, colon: 50, artery: 300, junction: 300, heart: 300, lungs: 1000, stomach: 300, lymph: 200, ear: 300, brain: 20 };

test('every arena gets close-up dressing that leaves the tissue nodes clear', () => {
  const position = new THREE.Vector3(), matrix = new THREE.Matrix4(), piece = new THREE.Sphere();
  for (const area of AREAS) {
    const props = createLevelProps(area, { glow: new THREE.Texture(), floorHeight, nodes: nodesOf(area), obstacles: arenaObstacles(area) });
    const details = props.root.getObjectByName('level-details-' + area);
    assert.ok(details, area + ' has dressing');
    let instances = 0;
    details.traverse(object => {
      if (!object.isInstancedMesh) return;
      for (let i = 0; i < object.count; i++) {
        object.getMatrixAt(i, matrix);
        position.setFromMatrixPosition(matrix);
        instances++;
        if (STATIC_DETAILS.has(object.parent.name)) {
          const bounds = object.boundingSphere;
          assert.ok(bounds.containsPoint(position), 'the scale-to-zero endpoint must stay inside the patch');
          for (const geometry of [object.userData.lod.full, object.userData.lod.coarse]) {
            piece.copy(geometry.boundingSphere).applyMatrix4(matrix);
            assert.ok(piece.center.distanceTo(bounds.center) + piece.radius <= bounds.radius + 1e-5,
              area + ' ' + object.parent.name + ' needs larger culling bounds');
          }
        }
        // Floor scatter keeps a suit-wide gap around each node so repairs are never obstructed.
        if (position.y < 1.5) for (const node of nodesOf(area)) {
          assert.ok(Math.hypot(node.x - position.x, node.z - position.z) > 3.8, `${area} dressing sits on ${node.name}`);
        }
      }
    });
    assert.ok(instances >= MINIMUM[area], area + ' scatters plenty of detail (' + instances + ')');
    const crawlers = details.getObjectByName('crawlers');
    const cover = details.getObjectByName('ground-nodules');
    const count = group => group.children.reduce((total, patch) => total + patch.count, 0);
    const fullCount = count(cover);
    props.setQuality(true, presets.medium.detail);
    const mediumCount = count(cover);
    props.setQuality(true, presets.high.detail);
    assert.ok(mediumCount < count(cover) && count(cover) < fullCount, area);
    props.setQuality(true, presets.ultra.detail);
    assert.equal(count(cover), fullCount);
    assert.ok(crawlers.children.length > 1);
    const scene = new THREE.Scene();
    scene.add(props.root);
    scene.updateMatrixWorld();
    const camera = new THREE.PerspectiveCamera(80, 16 / 9, .063, 240);
    const special = { artery: 'activated-platelets', junction: 'activated-platelets', heart: 'activated-platelets',
      lungs: 'pollen', brain: 'vesicles', lymph: 'apoptotic-bodies' }[area];
    for (const group of special ? [crawlers, details.getObjectByName(special)] : [crawlers]) {
      const patch = group.children[0];
      const { full, coarse } = patch.userData.lod;
      const vertices = g => g.index?.count ?? g.attributes.position.count;
      assert.ok(vertices(coarse) < vertices(full));
      assert.deepEqual(Object.keys(coarse.attributes).sort(), Object.keys(full.attributes).sort());
      camera.position.set(0, 1, 500);
      cullDecor(camera, null);
      assert.equal(patch.geometry, coarse);
      camera.position.copy(patch.boundingSphere.center).applyMatrix4(patch.matrixWorld);
      cullDecor(camera, null);
      assert.equal(patch.geometry, full);
    }
    scene.remove(props.root);
    props.setQuality(false);
    assert.equal(crawlers.visible, false);
    assert.ok(count(cover) < mediumCount);
    props.update({}, 1, 1 / 60, false);
  }
});

test('small scattered pieces roughen and fade out as they shrink on screen instead of twinkling', async () => {
  const { steadySpecular } = await import('../dist/level-details.mjs');
  const material = new THREE.MeshPhysicalMaterial({ roughness: .05, clearcoat: 1 });
  material.onBeforeCompile = shader => { shader.fragmentShader += '\n// own patch'; };
  material.customProgramCacheKey = () => 'own';
  steadySpecular(material);
  steadySpecular(material);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /\/\/ own patch/, 'the material keeps its own patch');
  assert.equal((shader.vertexShader.match(/sparklePx =/g) ?? []).length, 1, 'patched once');
  // The shader and cullDecor must agree on the size at which a piece is gone (see TAPER).
  const [, gone, full] = shader.vertexShader.match(/transformed \*= smoothstep\(([\d.]+), ([\d.]+), sparklePx\)/);
  assert.deepEqual([+gone, +full], [TAPER.gone, TAPER.full]);
  assert.match(shader.fragmentShader, /material\.clearcoatRoughness = max\(material\.clearcoatRoughness, vSparkle/);
  assert.equal(material.customProgramCacheKey(), 'own|steady-specular');
});

test('a scattered batch gets coarser and then thinner with distance, and only loses pieces already shrunk to nothing', () => {
  const shapes = [16, 8, 4].map(segments => new THREE.SphereGeometry(1, segments, 6));
  const batch = new THREE.InstancedMesh(shapes[0], new THREE.MeshBasicMaterial(), 40);
  const place = new THREE.Object3D();
  for (let i = 0; i < 40; i++) {
    place.position.set(i % 7, 0, i % 5);
    place.scale.setScalar(.05 + (i * 7 % 40) / 40 * .5);
    place.updateMatrix();
    batch.setMatrixAt(i, place.matrix);
  }
  const scene = new THREE.Scene();
  scene.add(batch);
  const group = chunkInstances(batch, { cell: 100, pad: 0, taper: true, lod: [[shapes[0], 40], [shapes[1], 12], [shapes[2], 0]] });
  const [patch] = group.children, { sizes } = patch.userData;
  assert.ok(sizes.every((size, i) => !i || size <= sizes[i - 1]), 'largest pieces first');
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, .06, 400), seen = new Set();
  let before = Infinity, level = 0;
  for (let distance = 2; distance < 900; distance *= 1.03) {
    camera.position.set(3, 0, 4 + distance);
    camera.updateMatrixWorld(); scene.updateMatrixWorld();
    cullDecor(camera, null, 1080);
    const drawn = patch.visible ? patch.count : 0, now = shapes.indexOf(patch.geometry);
    assert.ok(drawn <= before && now >= level, 'only ever less, going away');
    if (drawn < sizes.length) {
      // The largest piece left out, at the nearest any of them can be, is under the shader's limit.
      const px = sizes[drawn] * camera.projectionMatrix.elements[5] * 540 / distance;
      assert.ok(px <= TAPER.gone * 1.001, `a piece ${px} pixels in radius was dropped at ${distance} m`);
    }
    before = drawn; level = now; seen.add(now);
  }
  assert.equal(seen.size, 3, 'every level is used');
  assert.equal(before, 0, 'and nothing is drawn once all have shrunk away');
  group.setFraction(.5);
  camera.position.set(3, 1, 4);
  cullDecor(camera, null, 1080);
  assert.equal(patch.count, 20, 'a quality setting still thins the patch');
});

test('the larger forms are one relief at every detail: low, facing up, and run out level into the floor', () => {
  for (const relief of ['cushions', 'sacs', 'folds', 'crypts', 'follicle', 'crest', 'gyri']) {
    let finest = 0;
    for (const rings of [14, 9, 5, 3]) {
      const geometry = colony(relief, rings, 1.7), { position, normal, root } = geometry.attributes;
      assert.equal(geometry.index.count / 3, 6 * rings ** 2);
      let top = 0;
      for (let i = 0; i < position.count; i++) {
        const out = Math.hypot(position.getX(i), position.getZ(i));
        assert.ok(Number.isFinite(position.getY(i)) && normal.getY(i) > 0, `${relief}: nothing hangs over`);
        assert.ok(out < 1.16);
        assert.ok(root.getX(i) >= 0 && root.getX(i) <= 1);
        top = Math.max(top, position.getY(i));
      }
      // The rim is all floor and lies just under it.
      for (let i = position.count - rings * 6; i < position.count; i++) {
        assert.equal(root.getX(i), 1);
        assert.ok(position.getY(i) <= 0);
      }
      finest ||= top;
      assert.ok(top > .4 && top < 1.12 && top < finest + .12, `${relief} at ${rings} rings stands ${top.toFixed(2)}`);
    }
  }
});

test('no air sac hangs loose: each touches another on the way down to one that stands on the floor', () => {
  const props = createLevelProps('lungs', { glow: null, floorHeight, nodes: nodesOf('lungs'), obstacles: arenaObstacles('lungs') });
  const matrix = new THREE.Matrix4(), sacs = [];
  props.root.getObjectByName('alveoli').traverse(mesh => {
    for (let i = 0; mesh.isInstancedMesh && i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const { elements } = matrix;
      sacs.push({ at: new THREE.Vector3().setFromMatrixPosition(matrix), r: Math.hypot(elements[0], elements[1], elements[2]), held: false });
    }
  });
  assert.ok(sacs.length > 340);
  const held = sacs.filter(sac => sac.held = sac.at.y < sac.r * .9);
  // (Their skins bulge and dip by .07 of their size, so a hair's touch is not enough.)
  for (const sac of held) {
    for (const other of sacs) if (!other.held && other.at.distanceTo(sac.at) < (other.r + sac.r) * .86) { other.held = true; held.push(other); }
  }
  assert.equal(sacs.filter(sac => !sac.held).length, 0);
});

test('the folds along the stomach wall run out of the wall and back into it', () => {
  const { root } = createLevelProps('stomach', { glow: null, floorHeight });
  let folds;
  root.traverse(object => { if (object.material?.color?.getHex() === 0xd47a60) folds = object.geometry.attributes.position; });
  const size = folds.count / 16;
  for (let fold = 0; fold < 16; fold++) {
    // The tip's own vertices, at either end of the strand.
    for (let i = 0; i < 9; i++) for (const vertex of [fold * size + i, (fold + 1) * size - 1 - i]) {
      const margin = wallMargin(folds.getX(vertex), folds.getY(vertex), folds.getZ(vertex));
      assert.ok(margin < 0, `an end of fold ${fold} hangs ${(margin * 55).toFixed(1)} m short of the wall`);
    }
  }
});

test('the folds over a gastric mound lie on its body all the way across', () => {
  const obstacles = arenaObstacles('stomach'), { root } = createLevelProps('stomach', { glow: null, floorHeight, obstacles });
  const wearing = colour => root.children.filter(child => child.isMesh && child.material.color?.getHex() === colour);
  const bodies = wearing(0xe0a080), coats = wearing(0xc87a62), sides = 8, folds = 7;
  assert.deepEqual([bodies.length, coats.length], [obstacles.length, obstacles.length]);
  const point = new THREE.Vector3(), middle = new THREE.Vector3();
  obstacles.forEach(([x, z, size], index) => {
    const body = bodies[index].geometry.attributes.position, coat = coats[index].geometry.attributes.position, length = coat.count / folds;
    for (let fold = 0; fold < folds; fold++) for (let ring = fold * length + sides + 1; ring + sides < (fold + 1) * length - sides; ring += (sides + 1) * 5) {
      middle.set(0, 0, 0);
      for (let i = 0; i < sides; i++) middle.addScaledVector(point.fromBufferAttribute(coat, ring + i), 1 / sides);
      if (middle.y < 0) continue;
      middle.set((middle.x - x) / size, (middle.y + .2) / (size * .75), (middle.z - z) / size);
      const away = middle.length();
      let nearest = -1, reach = 1;
      for (let v = 0; v < body.count; v++) {
        const r = point.fromBufferAttribute(body, v).length(), facing = point.dot(middle) / r / away;
        if (facing > nearest) { nearest = facing; reach = r; }
      }
      // A fold is at least .09 of the mound's size thick.
      assert.ok(away - reach < .09, `a fold on the mound at ${x}, ${z} stands ${((away - reach) * size).toFixed(2)} m off it`);
    }
  });
});

test('a patch reaches the next mesh before it changes to it, and never jumps on the way', () => {
  const levels = morphing([[swell(8), 130], [swell(4), 34], [swell(2), 0]]);
  const batch = new THREE.InstancedMesh(levels[0][0], new THREE.MeshBasicMaterial(), 1);
  batch.setMatrixAt(0, new THREE.Matrix4());
  const scene = new THREE.Scene();
  scene.add(batch);
  const [patch] = chunkInstances(batch, { pad: 0, lod: levels }).children;
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, .06, 400);
  // How bent the patch is, counted in levels: 1 is the second mesh, whichever of the two draws it.
  const way = distance => {
    camera.position.set(0, 0, distance);
    camera.updateMatrixWorld(); scene.updateMatrixWorld();
    cullDecor(camera, null, 1080);
    return levels.findIndex(([geometry]) => geometry === patch.geometry) + patch.morphTargetInfluences[0];
  };
  const trip = [];
  for (let distance = 1.5; distance < 90; distance *= 1.005) trip.push(distance);
  let before = 0;
  for (const distance of trip) { const now = way(distance); assert.ok(now >= before && now - before < .02, `${distance} m out: ${before} to ${now}`); before = now; }
  assert.equal(before, 2);
  for (const distance of trip.reverse()) { const now = way(distance); assert.ok(now <= before && before - now < .02, `${distance} m back: ${before} to ${now}`); before = now; }
  assert.equal(before, 0);
});

test('no form within reach changes its mesh without being bent onto it first', () => {
  // Cells and bodies whose levels were compared on screen and show no change (a sway that hides it, or
  // a finer first mesh) need no bend.
  const alike = new Set(['alveoli', 'lymphocytes', 'crawlers', 'hair-bundles', 'clinging-bubbles', 'floor-grit']);
  const still = [];
  for (const area of AREAS) {
    const props = createLevelProps(area, { glow: new THREE.Texture(), floorHeight, nodes: nodesOf(area), obstacles: arenaObstacles(area) });
    props.root.traverse(object => {
      const { lod } = object.userData;
      if (!lod) return;
      const bends = lod.levels.every(({ geometry }) => geometry.morphAttributes.position);
      lod.levels.forEach(({ px }, k) => {
        if (!px) return;
        if (bends) assert.ok(px >= lod.levels[k + 1].px * LOD_BEND, `${area} ${object.parent.name}: ${px} pixels leaves no room for the bend to ${lod.levels[k + 1].px}`);
        // A piece this small is a speck: under 20 pixels in radius.
        else if (px > 20 && !alike.has(object.parent.name)) still.push(`${area} ${object.parent.name} at ${px} pixels`);
      });
    });
  }
  assert.deepEqual([...new Set(still)], []);
  assert.ok(LOD_BEND > LOD_BACK);
});

test('the hair-fine lines on the floor know how thick they are, so none is drawn thinner than a pixel', () => {
  const { root } = createLevelProps('artery', { glow: null, floorHeight: () => 0, obstacles: [], nodes: [] });
  const patches = root.getObjectByName('filaments').children;
  assert.ok(patches.length);
  for (const { geometry, material } of patches) {
    assert.ok(geometry.attributes.hair.array.every(radius => radius >= .003 && radius < .009));
    const shader = { uniforms: {}, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <color_fragment>' };
    material.onBeforeCompile(shader);
    assert.match(shader.vertexShader, /transformed \+= normal/);
    cullDecor(new THREE.PerspectiveCamera(74, 16 / 9, .05, 220), null, 720);
    assert.equal(shader.uniforms.pictureRows.value, 720);
  }
});

test('no air sac stands in the mouth of a bronchus', () => {
  const nodes = nodesOf('lungs'), obstacles = arenaObstacles('lungs');
  const organ = createOrganEnvironment('lungs', { membraneMaps: () => ({}), floorHeight, glow: null, nodes });
  const props = createLevelProps('lungs', { glow: null, floorHeight, nodes, obstacles });
  organ.root.updateMatrixWorld(true);
  const rings = [], matrix = new THREE.Matrix4();
  organ.root.traverse(({ isMesh, isInstancedMesh, geometry, matrixWorld }) => {
    // The eight rings of cartilage of each mouth, 9 round by 45 along.
    if (!isMesh || isInstancedMesh || geometry.attributes.position.count !== 8 * 10 * 46) return;
    const { position } = geometry.attributes;
    for (let i = 0; i < position.count; i++) rings.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(matrixWorld));
  });
  assert.equal(rings.length, 2 * 3680);
  props.root.getObjectByName('alveoli').traverse(mesh => {
    for (let i = 0; mesh.isInstancedMesh && i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      const at = new THREE.Vector3().setFromMatrixPosition(matrix), r = Math.hypot(...matrix.elements.slice(0, 3));
      assert.ok(rings.every(point => point.y < 0 || point.distanceTo(at) > r), `a sac at ${at.toArray().map(value => value.toFixed(1))} cuts through a ring`);
    }
  });
});

test('what grows from the floor is drawn before everything else seen through, and never through raised ground', () => {
  for (const area of ['artery', 'junction', 'intestines']) {
    const raised = terrainFor(area).filter(piece => piece.kind !== 'mound');
    const { root } = createLevelProps(area, { glow: null, floorHeight, nodes: nodesOf(area), obstacles: arenaObstacles(area), keepOff: terrainFootprints(terrainFor(area)) });
    const matrix = new THREE.Matrix4(), box = new THREE.Box3();
    let rooted = 0;
    root.traverse(mesh => {
      if (mesh.material?.userData.rooted) { rooted++; assert.equal(mesh.renderOrder, ROOTED_ORDER, mesh.name); }
      else if (mesh.isMesh && mesh.material.transparent && mesh.renderOrder !== -1) assert.ok(mesh.renderOrder > ROOTED_ORDER, mesh.name);
      if (!mesh.isInstancedMesh) return;
      mesh.geometry.computeBoundingBox();
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        const [x, y, z] = matrix.elements.slice(12), up = groundHeight(raised, x, z);
        if (up < .2 || y - baseFloorHeight(x, z) > up - .15) continue;
        const over = box.copy(mesh.geometry.boundingBox).applyMatrix4(matrix).max.y - baseFloorHeight(x, z) - up;
        assert.ok(over < .03, `${area}: ${mesh.name} comes ${over.toFixed(2)} m up through the ground at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      }
    });
    assert.ok(rooted > 10, `${area}: ${rooted}`);
  }
});
