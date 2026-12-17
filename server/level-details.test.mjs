import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { createLevelProps } from '../dist/level-props.mjs';
import { arenaObstacles, TISSUE_NODES } from '../dist/simulation.mjs';
import { ORGAN_MISSIONS } from '../dist/organs.mjs';
import { cullDecor } from '../dist/decor-chunks.mjs';
import { presets } from '../dist/graphics-presets.mjs';
import { floorHeight } from '../dist/arena-scene.mjs';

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
  assert.match(shader.vertexShader, /transformed \*= smoothstep\(\.45, 1\.4, sparklePx\)/);
  assert.match(shader.fragmentShader, /material\.clearcoatRoughness = max\(material\.clearcoatRoughness, vSparkle/);
  assert.equal(material.customProgramCacheKey(), 'own|steady-specular');
});
