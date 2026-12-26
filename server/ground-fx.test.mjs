import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { GROUND, GROUND_EXTENT, paintGround, patchGround, patchShell } from '../dist/ground-fx.mjs';

test('every arena has a ground palette and the ground covers the floor plane', () => {
  for (const area of ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain']) {
    const palette = GROUND[area];
    assert.ok(palette, area);
    assert.ok(palette.wet >= 0 && palette.wet <= 1);
    assert.ok([...palette.vein, ...palette.stain, ...palette.second].every(v => v > 0 && v < 1.3), area + ' colours are multipliers');
    // The light through the walls is a deep glow: seen from every side, never bright enough to bloom.
    assert.ok(palette.inner.length === 3 && Math.max(...palette.inner) > .1 && Math.max(...palette.inner) * 1.65 * (.86 + (palette.beat ?? .24)) < .8, area + ' walls are lit from within');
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
    // Wetness is a film with a shore now (fluid in the hollows of level ground), not one gloss over
    // everything: the film, not the raw wetness, sets the darkness, the roughness and the coat.
    ['fluid fills the hollows and runs off slopes', /groundFilm = smoothstep\(0\., \.2, groundWet - \.42 \+ \(\.5 - normalSharp\.a\) \* \.7\) \* smoothstep\(\.62, \.92, dot\(normal, viewMatrix\[1\]\.xyz\)\)/],
    ['wet roughness', /roughnessFactor = mix\(roughnessFactor, \.24, groundFilm\)/],
    ['the coat follows the relief until it pools', /clearcoatNormal = normalize\(mix\(clearcoatNormal, normal, mix\(\.7, \.06, groundFilm\)\)\)/],
    ['anti-tiled, band-limited normals with close detail', /textureNoTileWide\(normalMap, vNormalMapUv, normalIndex, normalSharp, normalWide\);\s*vec3 mapN = normalSharp\.xyz[\s\S]*detailFade/],
    ['crevice specular occlusion', /groundCrevice = normalSpread\(normalWide\)[\s\S]*material\.specularColor \*= 1\. - groundCrevice/],
    ['caustics', /causticTint \* web/],
    ['wet clear coat', /material\.clearcoat = mix\(material\.clearcoat, 1\., groundFilm\)/],
  ]) assert.match(fragment, pattern, what);
  for (const chunk of ['map_fragment', 'normal_fragment_maps', 'clearcoat_normal_fragment_begin', 'roughnessmap_fragment', 'emissivemap_fragment', 'lights_physical_fragment', 'fog_fragment']) {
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
      ['anti-tiled normals and crevices', /textureNoTileWide\(normalMap, vNormalMapUv, shellIndex, normalSharp, normalWide\)[\s\S]*shellCrevice = normalSpread\(normalWide\)/],
      ['vessels', /shellVesselMask = shellVessels\(vesselSpace\)/],
      ['wet streaks and the wall-foot shadow', /smoothstep\(-\.3, shellFoot, sw\.y\)/],
      ['wet gloss', /roughnessFactor = mix\(roughnessFactor, \.12, shellWet\)/],
      ['glowing vessels', /totalEmissiveRadiance \+= shellGlow/],
      ['light from within, behind the vessels', /totalEmissiveRadiance \+= shellInner \* shellThin [\s\S]*1\. - \.8 \* min\(1\., shellVesselMask\)/],
      ['no seam where the wall closes: the tiling index is read by place', /float shellIndex = shellNoise\(vShellWorld \* \.08\) \* 8\.;[\s\S]*float noTileMapIndex = shellIndex/],
      ['rim glow', /sheenTint \* pow\(1\.0 - facing, 2\.6\)/],
    ]) assert.match(fragment, pattern, kind + ': ' + what);
    assert.equal(shader.uniforms.shellWall.value, kind === 'wall' ? 1 : 0);
    // The height of the wall-foot shadow is given by the caller: the chamber's own wall keeps 3.2 m of
    // it, what stands on the floor (organ folds, hairs) asks for less or would be black to its tip.
    assert.equal(shader.uniforms.shellFoot.value, 3.2);
    const low = patchShell(new THREE.MeshPhysicalMaterial(), { area: 'brain', kind, detail: { value: 1 }, foot: .9 });
    assert.equal(low.userData.shell.shellFoot.value, .9);
    assert.equal(low.customProgramCacheKey(), material.customProgramCacheKey(), 'the height costs no extra program');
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
  assert.match(wall, /if \(sw\.y < 19\.\) {[\s\S]*\(1\. - smoothstep\(4\., 19\., sw\.y\)\)/);
  assert.match(wall, /if \(sw\.y < \.9\) {\s*float tide = \.5 \+ \.25 \* shellNoise/);
  assert.doesNotMatch(wall, /shellGlow \*/);
  assert.match(build(patchShell, { area: 'ear', kind: 'canopy', detail: { value: 1 } }), /totalEmissiveRadiance \+= shellGlow/);
});

test('floor caustics are traced only where they can add light', () => {
  const ground = build(patchGround, { time: { value: 0 }, area: 'stomach', maps: null, detail: { value: 1 } });
  // fwidth stays outside the branch (derivatives need every pixel of the quad).
  assert.match(ground, /float footprint = length\(fwidth\(p\)\);[\s\S]*if \(fade > 0\.0 && filaments > 0\.0\) {[\s\S]*if \(fine > 0\.0\) web \+= causticWeb[\s\S]*causticTint \* web \* causticStrength \* fade \* mix\(0\.35, 1\.0, up\);\s*}/);
  // On a steep side they would be drawn out into stripes: the web is gone there before it is traced.
  assert.match(ground, /filaments \*= smoothstep\(0\.6, 0\.9, up\);[\s\S]*if \(fade > 0\.0 && filaments > 0\.0\)/);
});

test('no shader asks smoothstep for a range written backwards, which GLSL leaves undefined', () => {
  const dist = new URL('../dist/', import.meta.url), number = String.raw`-?(?:\d+\.?\d*|\.\d+)`;
  for (const name of readdirSync(dist).filter(name => name.endsWith('.mjs'))) {
    const source = readFileSync(new URL(name, dist), 'utf8');
    for (const [call, from, to] of source.matchAll(new RegExp(`smoothstep\\(\\s*(${number})\\s*,\\s*(${number})\\s*,`, 'g'))) {
      assert.ok(Number(from) < Number(to), `${name}: ${call}`);
    }
    // The same where both edges are made from one name (half1 - .5), or are vec2s of one number.
    const edge = String.raw`vec2\([\d.]+\)|[\w.*+ -]*[a-z_][\w.*+ -]*`;
    for (const [call, ...edges] of source.matchAll(new RegExp(`smoothstep\\(\\s*(${edge})\\s*,\\s*(${edge})\\s*,`, 'gi'))) {
      const sums = edges.map(text => text.replace(/^vec2\((.*)\)$/, '$1'));
      const names = [...new Set(sums.flatMap(text => text.match(/\b[a-z_]\w*/gi) ?? []))];
      if (names.length > 1) continue;
      const [low, high] = sums.map(text => new Function(...names, 'return ' + text)(5));
      assert.ok(low < high, `${name}: ${call}`);
    }
  }
});
