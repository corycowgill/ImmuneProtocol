import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { GROUND, GROUND_EXTENT, paintGround, patchGround, patchShell } from '../dist/ground-fx.mjs';

test('every arena has a ground palette and the ground covers the floor plane', () => {
  for (const area of ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain']) {
    const palette = GROUND[area];
    assert.ok(palette, area);
    assert.ok(palette.wet >= 0 && palette.wet <= 1);
    assert.ok([...palette.vein, ...palette.stain, ...palette.second].every(v => v > 0 && v < 1.3), area + ' colours are multipliers');
  }
  assert.ok(GROUND_EXTENT[0] > 60 && GROUND_EXTENT[1] > 85);
  // Painting needs a canvas; headless it declines instead of throwing.
  assert.equal(paintGround('artery'), null);
});

// Each replacement must find its anchor in three.js's real physical shader, or that part of the
// ground silently disappears.
test('the ground patch rewrites map sampling, roughness, normals, emissive and clear coat', () => {
  const material = new THREE.MeshPhysicalMaterial({ clearcoat: .5 });
  patchGround(material, { time: { value: 0 }, area: 'stomach', maps: null, detail: { value: 1 } });
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader);
  const fragment = shader.fragmentShader;
  for (const [what, pattern] of [
    ['anti-tiled albedo', /vec4 baseTex = textureNoTileAt\(map, vMapUv, noTileMapIndex\)/],
    ['wet roughness', /roughnessFactor = mix\(roughnessFactor, \.1, groundWet\)/],
    ['anti-tiled, band-limited normals with close detail', /textureNoTileWide\(normalMap, vNormalMapUv, normalIndex, normalSharp, normalWide\);\s*vec3 mapN = normalSharp\.xyz[\s\S]*detailFade/],
    ['crevice specular occlusion', /groundCrevice = normalSpread\(normalWide\)[\s\S]*material\.specularColor \*= 1\. - groundCrevice/],
    ['caustics', /causticTint \* web/],
    ['wet clear coat', /material\.clearcoat = mix\(material\.clearcoat, 1\., groundWet\)/],
  ]) assert.match(fragment, pattern, what);
  for (const chunk of ['map_fragment', 'normal_fragment_maps', 'roughnessmap_fragment', 'emissivemap_fragment', 'lights_physical_fragment']) {
    assert.ok(THREE.ShaderLib.physical.fragmentShader.includes(`#include <${chunk}>`), chunk + ' still exists in three.js');
  }
  assert.match(shader.vertexShader, /vGroundWorld = \(modelMatrix/);
  assert.equal(shader.uniforms.groundOn.value, 0, 'without painted maps the ground falls back to neutral');
});

test('walls and canopy get anti-tiled tissue, vessels, wet streaks, contact shade and rim glow', () => {
  for (const kind of ['wall', 'canopy']) {
    const material = new THREE.MeshPhysicalMaterial({ clearcoat: .4 });
    patchShell(material, { area: 'brain', kind, detail: { value: 1 } });
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    material.onBeforeCompile(shader);
    const fragment = shader.fragmentShader;
    for (const [what, pattern] of [
      ['anti-tiled albedo', /vec4 baseTex = textureNoTileAt\(map, vMapUv, noTileMapIndex\)/],
      ['anti-tiled normals and crevices', /textureNoTileWide\(normalMap, vNormalMapUv, normalIndex, normalSharp, normalWide\)[\s\S]*shellCrevice = normalSpread\(normalWide\)/],
      ['vessels', /shellVesselMask = shellVessels\(vesselSpace\)/],
      ['wet streaks and the wall-foot shadow', /smoothstep\(-\.3, 3\.2, sw\.y\)/],
      ['wet gloss', /roughnessFactor = mix\(roughnessFactor, \.12, shellWet\)/],
      ['glowing vessels', /totalEmissiveRadiance \+= shellGlow/],
      ['rim glow', /sheenTint \* pow\(1\.0 - facing, 2\.6\)/],
    ]) assert.match(fragment, pattern, kind + ': ' + what);
    assert.equal(shader.uniforms.shellWall.value, kind === 'wall' ? 1 : 0);
    assert.match(material.customProgramCacheKey(), new RegExp('shell-' + kind + '-brain'));
  }
});

const build = (patch, options) => {
  const material = patch(new THREE.MeshPhysicalMaterial({ clearcoat: .4 }), options);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  material.onBeforeCompile(shader);
  return shader.fragmentShader;
};

// Work that would add exactly nothing is left out or skipped; these keep the skips in place
// (and keep each one tied to the condition that makes it exact).
test('the ground and shell shaders share their anti-tiling work and skip terms that add nothing', () => {
  const ground = build(patchGround, { time: { value: 0 }, area: 'artery', maps: null, detail: { value: 1 } });
  // One noise index for the colour and normal maps when they share a uv transform, one set of
  // offsets for the 2- and 4-pixel normal lookups.
  assert.match(ground, /float noTileMapIndex = noTileIndex\(vMapUv\)/);
  assert.match(ground, /float normalIndex = noTileMapIndex;\s*if \(vNormalMapUv != vMapUv\) normalIndex = noTileIndex\(vNormalMapUv\)/);
  assert.equal(ground.match(/textureNoTileWide\(normalMap/g).length, 1);
  assert.doesNotMatch(ground, /groundGlow \*/, 'arenas without glowing veins leave the glow out');
  assert.match(build(patchGround, { time: { value: 0 }, area: 'brain', maps: null, detail: { value: 1 } }), /totalEmissiveRadiance \+= groundGlow \* groundMaskValue\.a/);

  const wall = build(patchShell, { area: 'artery', kind: 'wall', detail: { value: 1 } });
  assert.match(wall, /float present = smoothstep\(\.42, \.62, shellNoise\(p \* \.23 \+ 41\.\)\);\s*if \(present <= 0\.\) return 0\.;\s*vec3 warp/);
  assert.match(wall, /if \(shellDetail >= \.5\) shellBlend = smoothstep/);
  assert.match(wall, /if \(sw\.y < 19\.\) {[\s\S]*smoothstep\(19\., 4\., sw\.y\)/);
  assert.match(wall, /if \(sw\.y < \.9\) {\s*float tide = \.5 \+ \.25 \* shellNoise/);
  assert.doesNotMatch(wall, /shellGlow \*/);
  assert.match(build(patchShell, { area: 'ear', kind: 'canopy', detail: { value: 1 } }), /totalEmissiveRadiance \+= shellGlow/);
});

test('floor caustics are traced only where they can add light', () => {
  const ground = build(patchGround, { time: { value: 0 }, area: 'stomach', maps: null, detail: { value: 1 } });
  // fwidth stays outside the branch (derivatives need every pixel of the quad).
  assert.match(ground, /float footprint = length\(fwidth\(p\)\);[\s\S]*if \(fade > 0\.0 && filaments > 0\.0\) {[\s\S]*if \(fine > 0\.0\) web \+= causticWeb[\s\S]*causticTint \* web \* causticStrength \* fade;\s*}/);
});
