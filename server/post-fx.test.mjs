import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../dist/vendor/three.module.js';
import { leavesCover, LOOKS, PostFX } from '../dist/post-fx.mjs';
import { createHazardFX, HAZARD_AREAS } from '../dist/hazard-fx.mjs';
import { createLevelProps } from '../dist/level-props.mjs';
import { makeHealthRing } from '../dist/arena-scene.mjs';
import { GroundShadowMaterial } from '../dist/ground-ring.mjs';
import { Simulation } from '../dist/simulation.mjs';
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
    fx.lens = 1; // as in a staged shot, the only time the far blur is drawn
    fx.render(scene, camera, scene, camera, 0, false);
    assert.equal(renderer.draws.length, passes);
    assert.equal(fx.sceneTarget.samples, samples);
    assert.equal(fx.weaponTarget.samples, weapon);
    assert.equal(fx.finish.uniforms.dofSize.value > 0, quality !== 'medium');
    // The edge filter covers whatever is not multisampled: the weapon, below Ultra.
    assert.equal(fx.finish.uniforms.smoothEdges.value, quality !== 'ultra');
    // The walk along an edge averages two rows, and only light averages: judged as the tone curve
    // shows it, the bright rims of the weapon came out beaded.
    assert.match(fx.finish.fragmentShader, /endLeft = lightAt\(seam - along \* left\) - level/);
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
  // (The far blur reads the half-size picture too, so that goes only when both are off.)
  fx.options = { bloom: false, reflections: false, dof: false };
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

test('switching bloom off never frees the half-size copy that the same frame still reads', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const draw = () => fx.render(scene, camera, scene, camera, 0, false);
  draw(); draw();
  let freed = 0;
  fx.down[0].addEventListener('dispose', () => freed++);
  fx.options = { bloom: false };
  draw();
  assert.equal(fx.finish.uniforms.tBlur.value, fx.down[0].texture);
  assert.equal(freed, 0);
  fx.options = { bloom: false, dof: false };
  draw();
  assert.equal(freed, 1, 'and it is given back once nothing reads it');
});

test('the far blur is drawn only while something is blurred, and never read stale', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const { tBlur, dofSize } = fx.finish.uniforms;
  // Nothing is blurred in play; the first frame only runs the pass so that its program exists.
  const draw = () => { renderer.draws.length = 0; fx.render(scene, camera, scene, camera, 0, false); return renderer.draws.includes(fx.blurTarget); };
  assert.ok(draw(), 'built with the first frame, behind the loading screen');
  // In play a trace of the half-size copy keeps far fibres from crawling: less than a pixel of it.
  const trace = () => dofSize.value > 0 && dofSize.value < 1 && tBlur.value === fx.down[0].texture && fx.combine.uniforms.focusFar.value > 25;
  assert.ok(!draw() && trace(), 'and not drawn in play');
  fx.lens = 1; // a staged shot
  assert.ok(draw() && dofSize.value > 1 && tBlur.value === fx.blurTarget.texture);
  // Bloom and blur share the half-size picture: it is drawn once, and also without bloom.
  assert.equal(renderer.draws.filter(target => target === fx.down[0]).length, 1);
  fx.options = { bloom: false };
  assert.ok(draw() && renderer.draws.includes(fx.down[0]));
  fx.options = {};
  fx.lens = 0;
  assert.ok(!draw() && trace());
  fx.lens = 1;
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

test('what lies on the floor or grows out of it is never taken for smoke, and draws the same colours', () => {
  const marks = material => material.blendSrcAlpha !== THREE.ZeroFactor || material.blendDstAlpha !== THREE.OneFactor || material.blending !== THREE.CustomBlending;
  const paint = leavesCover(new THREE.MeshBasicMaterial({ transparent: true }));
  assert.deepEqual([paint.blendSrc, paint.blendDst, paint.blendEquation], [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor, THREE.AddEquation]);
  const light = leavesCover(new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending }));
  assert.deepEqual([light.blendSrc, light.blendDst], [THREE.SrcAlphaFactor, THREE.OneFactor]);
  const own = leavesCover(new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
  assert.deepEqual([own.blendSrc, own.blendDst], [THREE.OneFactor, THREE.OneMinusSrcAlphaFactor]);
  for (const material of [paint, light, own, new GroundShadowMaterial().clone(), makeHealthRing().mesh.material]) assert.ok(!marks(material));
  // Solid dressing (it has a `root` and hides what is behind it) and everything offset onto the surface below it.
  const wrong = new Set();
  for (const area of AREAS) {
    const { obstacles, nodes } = new Simulation(area), scene = new THREE.Scene();
    scene.add(createLevelProps(area, { glow: null, floorHeight: () => 0, obstacles, nodes }).root);
    if (HAZARD_AREAS.includes(area)) createHazardFX(area, scene, () => 0);
    scene.traverse(({ name, parent, geometry, material }) => {
      if (material?.transparent && (geometry.attributes.root && material.depthWrite || material.polygonOffset) && marks(material)) wrong.add(area + ' ' + (name || parent.name));
    });
  }
  assert.deepEqual([...wrong], []);
});

test('the hue deep shadow turns to changes its colour, never its brightness', () => {
  const fx = new PostFX(fakeRenderer());
  const scene = new THREE.Scene(), weapon = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  for (const area of AREAS) {
    fx.setArea(area);
    fx.render(scene, camera, weapon, camera, 0, false);
    const { x, y, z, w } = fx.finish.uniforms.shade.value;
    assert.ok(Math.abs(.2126 * x + .7152 * y + .0722 * z - 1) < 1e-9 && w >= 0 && w <= 1, area);
    if (['artery', 'junction', 'heart'].includes(area)) assert.ok(w > 0, area + ' is one hue without it');
  }
  fx.dispose();
});

// The finish pass's tone curve, as in the shader, for a grey of brightness `v` in the scene.
function shown(look, v) {
  const mat = (m, c) => m.map(row => row[0] * c[0] + row[1] * c[1] + row[2] * c[2]);
  const peak = v * Math.max(...look.tint), over = Math.max(0, peak - .4), held = Math.min(peak, .4) + over / (1 + over / 2.2);
  const burnt = .35 * THREE.MathUtils.smoothstep(held, 1.2, 2.6);
  let c = look.tint.map(tint => THREE.MathUtils.lerp(v * tint * held / peak, held, burnt))
    .map(x => .12 * Math.pow(x / .12, 1 + (look.contrast - 1) * (x < .12 ? 1 : .4)) * 1.14 * look.exposure / .6);
  c = mat([[.59719, .35458, .04823], [.076, .90834, .01566], [.0284, .13383, .83777]], c)
    .map(x => (x * (x + .0245786) - .000090537) / (x * (.983729 * x + .432951) + .238081));
  c = mat([[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]], c).map(x => Math.min(1, Math.max(0, x)));
  c = c.map((x, i) => look.lift[i] + x * (look.gain[i] - look.lift[i]));
  const luma = .2126 * c[0] + .7152 * c[1] + .0722 * c[2], dark = 1 - THREE.MathUtils.smoothstep(luma, 0, .45);
  const light = luma + dark * (.2126 * look.shadowTone[0] + .7152 * look.shadowTone[1] + .0722 * look.shadowTone[2]);
  return 255 * (light < .0031308 ? light * 12.92 : 1.055 * Math.pow(light, 1 / 2.4) - .055);
}

test('every arena keeps detail in its shadows and room in its highlights', () => {
  const fx = new PostFX(fakeRenderer());
  assert.match(fx.finish.fragmentShader, /color = \.12 \* pow\(color \/ \.12, 1\. \+ \(contrast - 1\.\) \* mix\(vec3\(1\.\), vec3\(\.4\), step\(\.12, color\)\)\);\s*color = aces\(color\);/);
  assert.match(fx.finish.fragmentShader, /over \/ \(1\. \+ over \/ 2\.2\)/);
  fx.dispose();
  for (const area of AREAS) {
    const look = LOOKS[area];
    // Contrast once cut everything below .037 off at pure black: two thirds of some frames.
    // (The darkest half percent of the arenas' own frames lies around .006 to .015.)
    const dark = [.008, .016, .032, .064].map(v => shown(look, v));
    assert.ok(dark[0] > 2 && dark[0] < 24, `${area}: the darkest tissue shows at ${dark[0].toFixed(1)}`);
    for (let i = 1; i < dark.length; i++) assert.ok(dark[i] > dark[i - 1] + 2, area + ' tells dark from darker');
    const grey = shown(look, .12);
    assert.ok(grey > 75 && grey < 125, `${area}: middle grey shows at ${grey.toFixed(0)}`);
    // Wet ground under a lamp (about 1), beside a blast (about 4) and a blast's core.
    const lit = [1, 4, 20].map(v => shown(look, v));
    assert.ok(lit[0] < 236 && lit[1] > lit[0] + 4 && lit[1] < 248 && lit[2] > lit[1], `${area}: light shows at ${lit.map(Math.round)}`);
    assert.ok(Math.max(...look.lift, ...look.shadowTone) <= .008, area + ' shadows are not washed with colour');
  }
});

test('a stretched picture is sharpened, a picture at the screen\'s own size is not', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), { crisp } = fx.finish.uniforms;
  const at = stretch => { fx.stretch = stretch; fx.render(scene, camera, scene, camera, 0, false); return crisp.value; };
  assert.equal(at(1), 0);
  assert.equal(at(.8), 0); // A canvas finer than the screen.
  assert.ok(at(1.25) > .2 && at(1.25) < .4);
  // All of it at 60 % resolution, and no more below that.
  assert.ok(Math.abs(at(1 / .6) - .6) < 1e-9);
  assert.equal(at(4), .6);
  fx.dispose();
});

test('a slow card\'s detail fades to exactly what the leaner pipeline draws', () => {
  const renderer = fakeRenderer(), fx = new PostFX(renderer);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const seen = () => { fx.render(scene, camera, scene, camera, 0, false); return [fx.combine.uniforms.reflections.value ? fx.reflection.uniforms.reflectStrength.value : 0, fx.finish.uniforms.dofSize.value, fx.air.uniforms.aoStrength.value]; };
  const [reflect, dof, contact] = seen();
  assert.ok(reflect > 0 && dof > 0 && contact > 0);
  fx.finery = .5;
  const half = seen();
  assert.ok(half[0] < reflect && half[0] > 0 && half[2] === contact);
  fx.finery = 0;
  const bare = seen();
  fx.setQuality('medium');
  assert.deepEqual(seen(), bare);
  assert.deepEqual(bare.slice(0, 2), [0, 0]);
  fx.contact = 0;
  assert.equal(seen()[2], 0);
  fx.dispose();
});
