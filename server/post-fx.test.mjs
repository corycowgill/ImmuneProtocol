import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { LOOKS, PostFX } from '../dist/post-fx.mjs';
import { CAUSTICS, addCaustics, addTissueSheen } from '../dist/surface-fx.mjs';

const AREAS = ['artery', 'junction', 'heart', 'lungs', 'stomach', 'intestines', 'colon', 'lymph', 'ear', 'brain'];

test('every arena has a colour grade and floor caustics in sane ranges', () => {
  for (const area of AREAS) {
    const look = LOOKS[area];
    assert.ok(look, area + ' has a look');
    assert.ok(look.bloom > 0 && look.bloom < 1.5, area + ' bloom');
    assert.ok(look.saturation > .7 && look.saturation < 1.3, area + ' saturation');
    assert.ok(look.mistDensity > 0 && look.mistDensity < .05, area + ' mist stays a haze, not a wall');
    assert.ok(look.aberration < .002, area + ' lens fringe stays subtle');
    assert.ok([...look.tint, ...look.gain].every(v => v > .8 && v < 1.2), area + ' grade stays near neutral');
    assert.ok(CAUSTICS[area], area + ' has caustics');
  }
});

// The surface patches splice into three.js's own shader chunks; if a three.js update renamed one,
// the patch would silently do nothing. Run each patch against the real physical shader.
test('floor caustics and tissue sheen patch the real physical-material shader', () => {
  const shader = () => ({
    uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  });
  const time = { value: 0 };
  const floor = addCaustics(new THREE.MeshPhysicalMaterial(), time, 'stomach');
  const patched = shader();
  floor.onBeforeCompile(patched);
  assert.match(patched.vertexShader, /vCausticWorld = \(modelMatrix/);
  assert.match(patched.fragmentShader, /totalEmissiveRadiance \+= diffuseColor\.rgb \* causticTint/);
  assert.equal(patched.uniforms.causticTime, time);
  const wall = addTissueSheen(new THREE.MeshPhysicalMaterial(), 0xffffff, .2, 'test');
  const sheen = shader();
  wall.onBeforeCompile(sheen);
  assert.match(sheen.fragmentShader, /totalEmissiveRadiance \+= diffuseColor\.rgb \* sheenTint/);
  assert.notEqual(floor.customProgramCacheKey(), wall.customProgramCacheKey());
});

// A stand-in renderer that records which target each pass draws into.
function fakeRenderer() {
  const draws = [];
  let target = null;
  return {
    getContext: () => ({ getInternalformatParameter: () => [4, 2] }),
    draws, capabilities: { isWebGL2: true }, autoClear: true, toneMappingExposure: 1,
    getDrawingBufferSize: size => size.set(320, 180),
    setRenderTarget(next) { target = next; },
    render() { draws.push(target); },
    clear() {}, getClearColor: color => color, getClearAlpha: () => 1, setClearColor() {},
  };
}

test('the reflection march uses one world-to-clip matrix, and switched-off bloom is not drawn', () => {
  const renderer = fakeRenderer();
  const fx = new PostFX(renderer);
  const camera = new THREE.PerspectiveCamera(61, 16 / 9, .1, 200);
  camera.position.set(3, 1.6, -2);
  camera.lookAt(0, 0, 10);
  camera.updateMatrixWorld();
  const scene = new THREE.Scene();
  fx.render(scene, camera, scene, camera, 1, false);
  const expected = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse);
  assert.deepEqual(fx.combine.uniforms.viewProjection.value.elements, expected.elements);
  assert.doesNotMatch(fx.combine.fragmentShader, /projection \* worldToView/);
  // Scene, weapon, air, half-size reflections, combine, seven bloom passes, finish.
  assert.equal(renderer.draws.length, 13);
  assert.equal(renderer.draws[3], fx.reflectionTarget);
  assert.equal(fx.reflectionTarget.width, 160);
  assert.equal(fx.reflectionTarget.height, 90);
  assert.ok(fx.finish.uniforms.bloom.value > 0);

  renderer.draws.length = 0;
  fx.options = { bloom: false, reflections: false };
  fx.render(scene, camera, scene, camera, 1, false);
  assert.deepEqual(renderer.draws, [fx.sceneTarget, fx.weaponTarget, fx.airTarget, fx.hdr, null]);
  assert.equal(fx.finish.uniforms.bloom.value, 0);
  // The finish pass reads neither the bloom nor the fringe's extra taps when they are off.
  assert.match(fx.finish.fragmentShader, /if \(bloom != 0\.\) color \+= textureLod\(tBloom, vUv, 0\.\)/);
  assert.match(fx.finish.fragmentShader, /if \(aberration != 0\.\) color = vec3\(textureLod\(tInput, vUv - shift, 0\.\)/);
});

test('switching presets restores sample counts and passes without a resize', () => {
  const renderer = fakeRenderer();
  const fx = new PostFX(renderer);
  const camera = new THREE.PerspectiveCamera(), scene = new THREE.Scene();
  for (const [quality, passes, samples, weapon] of [
    ['ultra', 16, 4, 4], ['medium', 10, 0, 0], ['high', 13, 2, 0],
  ]) {
    renderer.draws.length = 0;
    fx.setQuality(quality);
    fx.render(scene, camera, scene, camera, 0, false);
    assert.equal(renderer.draws.length, passes);
    assert.equal(fx.sceneTarget.samples, samples);
    assert.equal(fx.weaponTarget.samples, weapon);
    assert.equal(fx.finish.uniforms.dofSize.value > 0, quality !== 'medium');
    assert.equal(fx.finish.uniforms.blurSamples.value, quality === 'ultra' ? 16 : 8);
  }
  fx.dispose();
});

test('a hidden weapon skips its target and cannot leak the previous frame into the view', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer);
  const scene = new THREE.Scene(), weapon = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  for (const visible of [true, false, true]) {
    renderer.draws.length = 0;
    weapon.visible = visible;
    fx.render(scene, camera, weapon, camera, 1, false);
    assert.equal(renderer.draws.includes(fx.weaponTarget), visible);
    assert.equal(fx.combine.uniforms.showWeapon.value, visible);
    assert.equal(fx.combine.uniforms.tWeapon.value, visible ? fx.weaponTarget.texture : null);
  }
  fx.dispose();
});

test('disabled effects release their targets once and Low releases the remaining HDR storage', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const draw = () => fx.render(scene, camera, scene, camera, 0, false);
  draw();
  const disposed = [];
  for (const target of [fx.reflectionTarget, fx.up[0], fx.down[0], fx.sceneTarget, fx.weaponTarget, fx.hdr, fx.airTarget]) {
    target.addEventListener('dispose', () => disposed.push(target));
  }
  fx.options = { bloom: false, reflections: false };
  draw();
  draw();
  assert.equal(disposed.length, 3);
  assert.equal(fx.finish.uniforms.tBloom.value, null);
  assert.equal(fx.combine.uniforms.tReflection.value, null);
  fx.setQuality('low');
  assert.equal(new Set(disposed).size, 7);
  fx.setQuality('high');
  fx.options = {};
  draw();
  assert.equal(fx.finish.uniforms.tBloom.value, fx.up[0].texture);
  assert.equal(fx.combine.uniforms.tReflection.value, fx.reflectionTarget.texture);
  fx.dispose();
});

test('High never rounds unsupported 2x multisampling up to 4x', () => {
  const renderer = fakeRenderer();
  renderer.getContext = () => ({ getInternalformatParameter: () => new Int32Array([4]) });
  const fx = new PostFX(renderer);
  assert.equal(fx.sceneTarget.samples, 0);
  fx.setQuality('ultra');
  assert.equal(fx.sceneTarget.samples, 4);
  fx.setQuality('high');
  assert.equal(fx.sceneTarget.samples, 0);
  assert.equal(fx.weaponTarget.samples, 0);
  fx.dispose();
});
