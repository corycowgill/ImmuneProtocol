// Deterministic camera sweep for arena props only. Counts triangles submitted
// after LOD, fog and frustum culling, without needing WebGL or a GPU timer.
import * as THREE from '../../dist/vendor/three.module.js';
import { createLevelProps } from '../../dist/level-props.mjs';
import { cullDecor } from '../../dist/decor-chunks.mjs';
import { TISSUE_NODES, arenaObstacles } from '../../dist/simulation.mjs';
import { floorHeight } from '../../dist/arena-scene.mjs';
import { terrainFor, terrainFootprints } from '../../dist/terrain.mjs';
import { organProfile } from '../../dist/organ-world.mjs';
import { presets } from '../../dist/graphics-presets.mjs';

const quality = process.env.QUALITY ?? 'high';
if (!Object.hasOwn(presets, quality)) throw Error('Unknown QUALITY preset');
const preset = presets[quality];
const height = Math.floor(Math.min(1080 * Math.min(preset.dpr, 1), Math.sqrt(preset.pixels * 9 / 16)));
const areas = process.argv.slice(2);
for (const area of areas.length ? areas : ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain']) {
  const props = createLevelProps(area, { glow: new THREE.Texture(), floorHeight, nodes: TISSUE_NODES[area],
    obstacles: arenaObstacles(area), keepOff: terrainFootprints(terrainFor(area)) });
  const scene = new THREE.Scene();
  scene.add(props.root);
  const fog = new THREE.FogExp2(0, (organProfile(area)?.density ?? (area === 'heart' ? .024 : area === 'junction' ? .029 : .030)) * .64);
  const camera = new THREE.PerspectiveCamera(80, 16 / 9, .063, 240);
  const frustum = new THREE.Frustum();
  const totals = new Map();
  const views = 8;
  props.setQuality(quality !== 'low', preset.detail);
  props.update({}, 1, 1 / 60, false);
  scene.updateMatrixWorld();
  for (let i = 0; i < views; i++) {
    camera.position.set(0, 1.7, i < 4 ? 18 : -18);
    camera.rotation.y = i * Math.PI / 2;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    cullDecor(camera, fog, height);
    scene.traverseVisible(mesh => {
      if (!mesh.isMesh || mesh.count === 0 || mesh.material.visible === false || (mesh.frustumCulled && !frustum.intersectsObject(mesh))) return;
      const g = mesh.geometry;
      const faces = Math.min(g.drawRange.count, g.index?.count ?? g.attributes.position.count) / 3;
      const name = mesh.name || mesh.parent.name || g.type + '/' + faces;
      const row = totals.get(name) ?? { name, triangles: 0, meshes: 0 };
      row.triangles += faces * (mesh.isInstancedMesh ? mesh.count : 1);
      row.meshes++;
      totals.set(name, row);
    });
  }
  const rows = [...totals.values()].sort((a, b) => b.triangles - a.triangles);
  console.log(area, Math.round(rows.reduce((sum, row) => sum + row.triangles, 0) / views), 'mean prop triangles', rows.reduce((sum, row) => sum + row.meshes, 0) / views, 'mean visible meshes');
  console.table(rows.slice(0, 8).map(row => ({ name: row.name, triangles: Math.round(row.triangles / views), meshes: row.meshes / views })));
  scene.remove(props.root);
}
