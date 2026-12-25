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
  assert.deepEqual(fx.reflection.uniforms.viewProjection.value.elements, expected.elements);
  // Scene, weapon, air, half-size reflections, combine, half-size picture, lens blur, six bloom passes, finish.
  assert.equal(renderer.draws.length, 14);
  assert.equal(renderer.draws[3], fx.reflectionTarget);
  assert.equal(fx.reflectionTarget.width, 160);
  assert.equal(fx.reflectionTarget.height, 90);
  assert.ok(fx.finish.uniforms.bloom.value > 0);

  renderer.draws.length = 0;
  fx.options = { bloom: false, reflections: false, dof: false };
  fx.render(scene, camera, scene, camera, 1, false);
  assert.deepEqual(renderer.draws, [fx.sceneTarget, fx.weaponTarget, fx.airTarget, fx.hdr, null]);
  assert.equal(fx.finish.uniforms.bloom.value, 0);
  // The finish pass reads neither the bloom nor the fringe's extra taps when they are off.
  assert.match(fx.finish.fragmentShader, /if \(bloom != 0\.\) color \+= textureLod\(tBloom, vUv, 0\.\)/);
  assert.match(fx.finish.fragmentShader, /if \(fringe > 0\.\) \{\s*color\.r \+= textureLod\(tInput, vUv - centered \* fringe, 0\.\)/);
});

test('switching presets restores sample counts and passes without a resize', () => {
  const renderer = fakeRenderer();
  const fx = new PostFX(renderer);
  const camera = new THREE.PerspectiveCamera(), scene = new THREE.Scene();
  for (const [quality, passes, samples, weapon] of [
    // Ultra traces its reflections in their own half-size pass too, with finer steps, and both
    // High and Ultra blur the distance in one.
    ['ultra', 18, 4, 4], ['medium', 10, 0, 0], ['high', 14, 2, 0],
  ]) {
    renderer.draws.length = 0;
    fx.setQuality(quality);
    fx.render(scene, camera, scene, camera, 0, false);
    assert.equal(renderer.draws.length, passes);
    assert.equal(fx.sceneTarget.samples, samples);
    assert.equal(fx.weaponTarget.samples, weapon);
    assert.equal(fx.finish.uniforms.dofSize.value > 0, quality !== 'medium');
    // The edge filter covers whatever is not multisampled: the weapon, below Ultra.
    assert.equal(fx.finish.uniforms.smoothEdges.value, quality !== 'ultra');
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

test('full-screen passes never leave the mip level to the driver', () => {
  const fx = new PostFX(fakeRenderer());
  for (const name of ['air', 'reflection', 'combine', 'halve', 'blur', 'downsample', 'upsample', 'finish']) {
    // See the note at the top of post-fx.mjs: texture2D here cost 3.7 ms a frame on Direct3D.
    assert.doesNotMatch(fx[name].fragmentShader, /\btexture(2D)?\(/, name);
  }
  fx.dispose();
});

test('the far blur is drawn only while something is blurred, and never read stale', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const { tBlur, dofSize } = fx.finish.uniforms;
  const draw = () => { renderer.draws.length = 0; fx.render(scene, camera, scene, camera, 0, false); return renderer.draws.includes(fx.blurTarget); };
  assert.ok(draw() && dofSize.value > 0 && tBlur.value === fx.blurTarget.texture);
  // Bloom and blur share the half-size picture: it is drawn once, and also without bloom.
  assert.equal(renderer.draws.filter(target => target === fx.down[0]).length, 1);
  fx.options = { bloom: false };
  assert.ok(draw() && renderer.draws.includes(fx.down[0]));
  fx.options = {};
  // Aiming takes the blur away, and with it the pass.
  fx.sharpen = 1;
  assert.ok(!draw() && dofSize.value === 0);
  fx.sharpen = 0;
  let released = 0;
  fx.blurTarget.addEventListener('dispose', () => released++);
  fx.options = { dof: false };
  assert.ok(!draw() && dofSize.value === 0 && tBlur.value === null);
  draw();
  assert.equal(released, 1);
  fx.dispose();
});

test('see-through effects are marked in the scene, once, between the solid and the blended objects', () => {
  const fx = new PostFX(fakeRenderer());
  const scene = new THREE.Scene(), weapon = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  fx.render(scene, camera, weapon, camera, 0, false);
  fx.render(scene, camera, weapon, camera, 0, false);
  assert.equal(scene.children.filter(child => child === fx.coverage).length, 1);
  const { material } = fx.coverage;
  // Sorted with the blended objects, ahead of all of them; it touches alpha only.
  assert.ok(material.transparent && fx.coverage.renderOrder < -1000 && !material.depthWrite);
  assert.deepEqual([material.blendSrc, material.blendDst, material.blendSrcAlpha, material.blendDstAlpha],
    [THREE.ZeroFactor, THREE.OneFactor, THREE.ZeroFactor, THREE.ZeroFactor]);
  assert.ok(fx.coverage.visible && fx.combine.uniforms.coverage.value);
  fx.setQuality('medium');
  fx.render(scene, camera, weapon, camera, 0, false);
  assert.ok(!fx.coverage.visible && !fx.combine.uniforms.coverage.value);
  fx.setQuality('low');
  assert.ok(!fx.coverage.visible);
  fx.dispose();
  assert.equal(scene.children.length, 0);
});

// The finish pass's curve, as in the shader: contrast must never cut the shadows off at black.
test('the contrast curve deepens shadows without crushing them and keeps middle grey', () => {
  const fx = new PostFX(fakeRenderer());
  assert.match(fx.finish.fragmentShader, /color = \.18 \* pow\(color \/ \.18, vec3\(contrast\)\);/);
  fx.dispose();
  for (const area of AREAS) {
    const { contrast, lift, shadowTone } = LOOKS[area];
    const curve = v => .18 * Math.pow(v / .18, contrast);
    assert.ok(Math.abs(curve(.18) - .18) < 1e-9);
    assert.ok(curve(.01) > .002, area + ' keeps detail in the dark');
    assert.ok(contrast >= 1 && contrast < 1.5, area + ' contrast');
    // The old values were tuned against the crush; at that size they turn every shadow navy.
    assert.ok(Math.max(...lift) <= .008 && Math.max(...shadowTone) <= .008, area + ' shadows stay dark');
  }
});
