import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { baseFloorHeight, closedNormals, floorTint, roofGeometry, setTerrainArea, shadeRoofline, texturedLobe, wallGeometry, wallMargin, wallVessels } from '../dist/arena-scene.mjs';
import { roofHeight, roofScale } from '../dist/landmarks.mjs';
import { sleeve } from '../dist/heart-valve.mjs';
import { replaceTexture } from '../dist/arena-textures.mjs';
import { FLOOR_GLSL, FLOOR_PADS, GroundShadowMaterial, groundRing, layRing } from '../dist/ground-ring.mjs';
import { FORM_HEIGHT, NODE_CLEAR, PATH_CLEAR, floorLayout } from '../dist/floor-layout.mjs';
import { TISSUE_NODES, arenaObstacles } from '../dist/simulation.mjs';
import { STEP_HEIGHT, TERRAIN, edgeDistance, floorTerrainHeight, pieceTop, terrainFootprints, terrainFor } from '../dist/terrain.mjs';
import { createTerrainView } from '../dist/terrain-view.mjs';

test('a tissue tile that arrives late reaches every material that already wears it', () => {
  const drawn = image => Object.assign(new THREE.Texture(image), { wrapS: THREE.RepeatWrapping });
  const tile = drawn({ name: 'drawn stand-in' });
  const floor = new THREE.MeshPhysicalMaterial({ map: tile });
  const patched = floor.clone(); // The arena's own copy of the floor material, made before the photo arrives.
  const photo = { name: 'photo' };
  assert.equal(replaceTexture(tile, drawn(photo)), tile);
  assert.equal(floor.map, patched.map, 'one texture object, so nothing has to be found and changed');
  assert.equal(patched.map.image, photo);
  assert.ok(patched.map.version > 0, 'and it is uploaded again');
});

test('the wall closes on itself without a seam', () => {
  const { attributes: { position, normal, uv }, parameters } = wallGeometry();
  const columns = parameters.widthSegments + 1;
  assert.ok(Number.isInteger(+(uv.getX(columns - 1) - uv.getX(0)).toFixed(4)), 'a whole number of tiles goes round');
  for (let row = 0; row < position.count / columns; row++) {
    const a = row * columns, b = a + columns - 1;
    for (const axis of ['getX', 'getY', 'getZ']) {
      assert.ok(Math.abs(position[axis](a) - position[axis](b)) < 1e-3);
      assert.ok(Math.abs(normal[axis](a) - normal[axis](b)) < 1e-6);
    }
  }
});

// Vertices that stand in one place but carry different normals: where the light would break in a line.
function brokenJoins({ attributes: { position, normal } }) {
  const seen = new Map();
  let broken = 0;
  for (let i = 0; i < position.count; i++) {
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map(value => Math.round(value * 5e3)).join();
    if (!seen.has(key)) seen.set(key, i);
    else if (new THREE.Vector3().fromBufferAttribute(normal, i).dot(new THREE.Vector3().fromBufferAttribute(normal, seen.get(key))) < .9999) broken++;
  }
  return broken;
}

test('closed shapes carry no line of light where they join', () => {
  assert.equal(brokenJoins(sleeve()), 0, 'the heart valves\' sleeves');
  assert.equal(brokenJoins(texturedLobe(1, 24, 14, .17)), 0, 'lobes');
  assert.equal(brokenJoins(closedNormals(new THREE.TorusGeometry(4, .3, 16, 92), 92, true)), 0, 'rings');
});

test('a valve\'s sleeve is closed at its far end and stays inside its walls', () => {
  const { attributes: { position }, index } = sleeve(), edges = new Map(), key = i => [position.getX(i), position.getY(i), position.getZ(i)].map(value => Math.round(value * 5e3)).join();
  for (let i = 0; i < index.count; i += 3) {
    const corner = [0, 1, 2].map(k => key(index.getX(i + k)));
    if (new Set(corner).size < 3) continue;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const edge = [corner[a], corner[b]].sort().join('|');
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  const open = [...edges].filter(([, faces]) => faces === 1).map(([edge]) => edge.split('|')[0].split(',')[2] / 5e3);
  assert.ok(open.length > 0 && open.every(z => z > .7), 'open only at the mouth');
});

test('the wall\'s own vessels lie on the wall, not in front of it', () => {
  const { attributes: { position }, index } = wallVessels();
  let out = 0;
  for (let i = 0; i < position.count; i++) out = Math.max(out, wallMargin(position.getX(i), position.getY(i), position.getZ(i)) * 78);
  assert.ok(out < 1.6, `the farthest stands ${out.toFixed(2)} m off the wall`);
  assert.ok(index.count / 3 < 18000);
});

test('wall and roof sink into one shade along the line where they meet, in every arena', () => {
  const wall = wallGeometry(), roof = roofGeometry();
  const lit = wall.attributes.color.array.slice();
  for (const area of ['artery', 'heart', 'junction', 'ear']) {
    shadeRoofline(wall, roof, roofScale(area));
    const { position, color, normal } = wall.attributes;
    let met = 0, open = 0;
    for (let i = 0; i < position.count; i++) {
      const below = roofHeight(position.getX(i), position.getZ(i), roofScale(area)) - position.getY(i), kept = color.getX(i) / lit[i * 3];
      if (Math.abs(below) < .3) { met++; assert.ok(kept < .14, area); assert.ok(normal.getY(i) < -.3, `${area}: and faces down into it`); }
      if (below > 6) { open++; assert.ok(Math.abs(kept - 1) < 1e-5, `${area}: the wall below is as it was`); }
    }
    assert.ok(met > 100 && open > 1000, area);
    // The roof, where it reaches the wall and over the middle of the chamber.
    for (let i = 0; i < roof.attributes.position.count; i++) {
      const x = roof.attributes.position.getX(i), y = roof.attributes.position.getY(i) * roofScale(area), z = roof.attributes.position.getZ(i), margin = wallMargin(x, y, z);
      if (Math.abs(margin) < .004) assert.ok(roof.attributes.color.getX(i) < .16, area);
      if (margin > .2) assert.ok(Math.abs(roof.attributes.color.getX(i) - 1) < 1e-5, area);
    }
  }
});

test('contact shadows and node rings follow the floor the suit walks on', () => {
  // The shader's own formula, run as JavaScript, against the one the simulation and the floor use.
  const body = FLOOR_GLSL.match(/return ([^;]+);/)[1].replace(/p\.y/g, 'z').replace(/p\.x/g, 'x').replace(/sin|cos/g, 'Math.$&');
  const layFloor = new Function('x', 'z', `return ${body}`);
  for (let i = 0; i < 40; i++) {
    const x = -60 + i * 3.1, z = 80 - i * 4.3;
    assert.ok(Math.abs(layFloor(x, z) - baseFloorHeight(x, z)) < 1e-9);
  }
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.basic.vertexShader };
  new GroundShadowMaterial({}).clone().onBeforeCompile(shader);
  assert.equal(shader.uniforms.floorPads, FLOOR_PADS);
  assert.match(shader.vertexShader, /laid\.y \+= layFloor\(laid\.xz\) - layFloor\(modelMatrix\[3\]\.xz\)/);

  const ring = groundRing([[.9, 1], [1, 1]]), position = ring.attributes.position;
  layRing(ring, 12, -30, 2.4, .05, baseFloorHeight);
  for (let i = 0; i < position.count; i++) {
    assert.ok(Math.abs(position.getY(i) - baseFloorHeight(position.getX(i), position.getZ(i)) - .05) < 1e-5);
  }
});

test('the floor lies level under every tissue node, for the shaders as for the simulation, and runs back into its swells', () => {
  for (const area of Object.keys(TISSUE_NODES)) {
    setTerrainArea(area);
    const pads = FLOOR_PADS.value.filter(pad => pad.w > 0);
    assert.equal(pads.length, TISSUE_NODES[area].length, area);
    TISSUE_NODES[area].forEach(({ x, z }, n) => {
      const level = baseFloorHeight(x, z);
      assert.deepEqual([pads[n].x, pads[n].z], [x, z]);
      assert.equal(pads[n].y, level);
      let last = level;
      for (let i = 0; i < 48; i++) {
        const angle = i / 48 * Math.PI * 2;
        // The health ring, and the node's roots inside it.
        for (const reach of [1, 2.5, 3.05, 3.5]) assert.ok(Math.abs(baseFloorHeight(x + Math.cos(angle) * reach, z + Math.sin(angle) * reach) - level) < 1e-9);
        assert.ok(floorTerrainHeight(terrainFor(area), x + Math.cos(angle) * 3.5, z + Math.sin(angle) * 3.5) < 1e-9, `${area}: no raised ground under the ring`);
      }
      // No step anywhere on the way out.
      for (let reach = 0; reach < 9; reach += .1) {
        const here = baseFloorHeight(x + reach, z);
        assert.ok(Math.abs(here - last) < .035, `${area}: a step ${reach.toFixed(1)} m from the node`);
        last = here;
      }
    });
  }
  setTerrainArea('artery');
});

test('the larger forms leave the paths, the node rings and everything solid clear, and are too low to be cover', () => {
  for (const area of Object.keys(TISSUE_NODES)) {
    const nodes = TISSUE_NODES[area], obstacles = arenaObstacles(area), keepOff = terrainFootprints(terrainFor(area));
    const { entry, sites, paths, pathDistance } = floorLayout(area, { nodes, obstacles, keepOff });
    assert.ok(paths.length >= nodes.length);
    assert.ok(sites.filter(site => site.big).length > 60, `${area}: large forms`);
    assert.ok(sites.filter(site => !site.big).length > 200, `${area}: smaller ones`);
    assert.ok(sites.some(site => site.big && Math.hypot(site.x - entry[0], site.z - entry[1]) < 9), `${area}: something large near the start`);
    for (const { x, z, r, height } of sites) {
      assert.ok(height <= FORM_HEIGHT && FORM_HEIGHT < STEP_HEIGHT, 'lower than a step');
      assert.ok(pathDistance(x, z) >= PATH_CLEAR, `${area}: a form on a path`);
      for (const node of nodes) assert.ok(Math.hypot(node.x - x, node.z - z) >= NODE_CLEAR + r);
      for (const [ox, oz, radius] of [...obstacles, ...keepOff]) assert.ok(Math.hypot(ox - x, oz - z) >= radius + r);
    }
  }
});

test('raised ground is seen where it is stood on, and grows out of the floor', () => {
  let most = 0;
  for (const area of Object.keys(TERRAIN)) {
    setTerrainArea(area);
    const pieces = terrainFor(area).filter(piece => piece.kind !== 'mound');
    const floor = new THREE.MeshPhysicalMaterial();
    const view = createTerrainView(terrainFor(area), baseFloorHeight, area, floor, floorTint);
    let triangles = 0;
    for (const mesh of view.children) {
      assert.equal(mesh.material, floor, `${area}: it wears the floor's own material`);
      triangles += mesh.geometry.index.count / 3;
    }
    most = Math.max(most, triangles);
    // Look down on every piece: its top is at the height the simulation stands a suit on.
    const caster = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    view.updateMatrixWorld(true);
    floor.side = THREE.DoubleSide;
    for (const piece of pieces) {
      const middle = piece.kind === 'ridge' ? [(piece.x1 + piece.x2) / 2, (piece.z1 + piece.z2) / 2] : [piece.x, piece.z];
      const reach = piece.radius ?? piece.width / 2;
      for (const [share, slack] of [[.05, .12], [.55, .12], [.94, .2]]) {
        const angle = piece.kind === 'ridge' ? Math.atan2(-(piece.x2 - piece.x1), piece.z2 - piece.z1) : 1.1;
        const x = middle[0] + Math.cos(angle) * reach * share, z = middle[1] + Math.sin(angle) * reach * share;
        // Where another piece stands taller, the taller one is what is seen and stood on.
        const top = Math.max(...pieces.filter(p => edgeDistance(p, x, z) < .02).map(p => p.top));
        if (pieces.some(p => p.top > top && edgeDistance(p, x, z) < .6)) continue;
        caster.ray.origin.set(x, 20, z);
        const hit = caster.intersectObject(view, true)[0];
        assert.ok(hit, `${area}: a top at ${x.toFixed(1)}, ${z.toFixed(1)}`);
        const off = hit.point.y - baseFloorHeight(x, z) - top;
        assert.ok(Math.abs(off) < slack, `${area}: ${piece.kind} top is off by ${off.toFixed(3)} at ${share}`);
      }
    }
    // Nothing reaches far beyond the edge a suit collides with, and every foot goes into the ground.
    const position = view.children[0].geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      assert.ok(Number.isFinite(x + y + z));
      assert.ok(Math.min(...pieces.map(p => edgeDistance(p, x, z))) < (y > baseFloorHeight(x, z) ? 1 : 1.3), `${area}: the foot stays near its piece`);
    }
    floor.dispose();
  }
  assert.ok(most < 66000, `no dearer than the shapes it replaced (${most} triangles)`);
  setTerrainArea('artery');
});

test('a breathing platform rises from a foot that stays rooted', () => {
  const pieces = terrainFor('lungs'), piece = pieces.find(p => p.breathe);
  assert.ok(piece);
  const view = createTerrainView([piece], () => 0, 'lungs'), mesh = view.children[0], position = mesh.geometry.attributes.position;
  const rest = position.array.slice();
  const time = Array.from({ length: 200 }, (_, i) => i / 4).reduce((best, t) => pieceTop(piece, t) > pieceTop(piece, best) ? t : best, 0);
  view.userData.update(time);
  const rise = pieceTop(piece, time) - piece.top;
  assert.ok(rise > .1);
  for (let i = 0; i < position.count; i++) {
    const lifted = position.getY(i) - rest[i * 3 + 1];
    if (rest[i * 3 + 1] <= 0) assert.equal(lifted, 0, 'the foot');
    if (rest[i * 3 + 1] >= piece.top) assert.ok(Math.abs(lifted - rise) < 1e-5, 'the top');
  }
});
