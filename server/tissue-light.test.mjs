import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { isTissue, tissueLight } from '../dist/tissue-light.mjs';

test('physical lighting gains the subsurface terms behind the TISSUE_SSS define', () => {
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  assert.match(chunk, /#ifdef TISSUE_SSS/);
  // The plain Lambert path survives for everything that does not opt in.
  assert.match(chunk, /#else\s+reflectedLight\.directDiffuse \+= irradiance \* BRDF_Lambert/);
});

test('only soft, opaque, non-metallic surfaces scatter light', () => {
  const flesh = new THREE.MeshPhysicalMaterial({ roughness: .5 });
  const metal = new THREE.MeshStandardMaterial({ metalness: .9 });
  const glass = new THREE.MeshPhysicalMaterial({ transmission: 1 });
  const veil = new THREE.MeshStandardMaterial({ transparent: true, opacity: .4 });
  const unlit = new THREE.MeshBasicMaterial();
  assert.equal(isTissue(flesh), true);
  for (const material of [metal, glass, veil, unlit]) assert.equal(isTissue(material), false);

  const root = new THREE.Group();
  for (const material of [flesh, metal, glass, veil, unlit]) root.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
  tissueLight(root);
  tissueLight(root);
  assert.ok('TISSUE_SSS' in flesh.defines);
  for (const material of [metal, glass, veil, unlit]) assert.ok(!material.defines || !('TISSUE_SSS' in material.defines));
});

test('every physical material filters its highlight by how much the normal varies in a pixel', () => {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  assert.match(chunk, /#ifdef STANDARD[\s\S]*dFdx\( normal \)[\s\S]*material\.roughness = sqrt/);
  assert.match(chunk, /#ifdef USE_CLEARCOAT[\s\S]*material\.clearcoatRoughness = sqrt/);
  // It must come after the material set-up it adjusts.
  const physical = THREE.ShaderLib.physical.fragmentShader;
  assert.ok(physical.indexOf('#include <lights_physical_fragment>') < physical.indexOf('#include <lights_fragment_begin>'));
});

test('lit surfaces never write an infinite or NaN colour, and smoothness keeps three.js floor', () => {
  assert.match(THREE.ShaderChunk.opaque_fragment, /isnan\( outgoingLight \)[\s\S]*isinf\( outgoingLight \)[\s\S]*gl_FragColor/);
  assert.match(THREE.ShaderChunk.lights_fragment_begin, /clamp\( material\.roughness \* material\.roughness \+ aaKernel, \.0525 \* \.0525/);
});

test('a light at or behind the horizon skips the highlight it cannot light', () => {
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  assert.match(chunk, /if \( dotNL > 0\.0 \) reflectedLight\.directSpecular \+= irradiance \* BRDF_GGX\(/);
  assert.match(chunk, /if \( dotNLcc > 0\.0 \) clearcoatSpecularDirect \+= ccIrradiance \* BRDF_GGX_Clearcoat\(/);
  // The skip is exact only because roughness keeps three.js's floor, so the lobe stays finite.
  assert.match(THREE.ShaderChunk.lights_physical_fragment, /0\.0525/);
});
