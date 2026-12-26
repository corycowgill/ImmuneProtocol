// Where something breaks into the arena through the tissue. The floor swells into a wet bulge, splits,
// and folds back in torn flaps round a dark hole; when what came has gone the hole draws shut. The same
// hole opens in the roof for what drops out of it. Drawn for a boss (boss-fx.mjs) metres across, and
// for the pathogens that squeeze out of the floor (pathogen-views.mjs) at the size of each body.
// One geometry in two shapes, shut and open, blended in the vertex shader: every hole on screen is a
// single instanced draw, and none at all when there is none.
import * as THREE from './vendor/three.module.js';
import { floorTint, groundLevel } from './arena-scene.mjs';
import { ROOF_GLSL, roofHeight, roofScale } from './landmarks.mjs';
import { CAUSTICS } from './surface-fx.mjs';
import { SHEET, SHEET_GLSL } from './ground-sheet.mjs';

const HOLES = 14;
const AROUND = 30, FLAPS = 11, FLAP_ROWS = 6, ACROSS = [-1, -.5, 0, .5, 1];
const { clamp } = THREE.MathUtils;
const ease = t => t * t * (3 - 2 * t);
// The ground round the hole from its outer edge in: how far out (the lip at 1) and how high, shut and
// open, and what it looks like there: 0 whole skin, 1 raw tissue, 2 the dark inside.
const RINGS = [
  { shut: [1.8, -.12], open: [2.05, -.12], look: 0 }, { shut: [1.42, .02], open: [1.6, .05], look: 0 },
  { shut: [1.08, .2], open: [1.24, .24], look: .25 }, { shut: [.8, .36], open: [1.02, .36], look: 1 },
  { shut: [.52, .47], open: [.86, .2], look: 1.6 }, { shut: [.24, .53], open: [.55, .1], look: 2 }, { shut: [0, .55], open: [0, .09], look: 2 },
];
const SKIN = new THREE.Color(1, 1, 1), STRAINED = new THREE.Color(1.15, .96, .93), RAW = new THREE.Color(1.15, .42, .36), INSIDE = new THREE.Color(.03, .008, .012);

function holeGeometry() {
  const shapes = [{ position: [], color: [] }, { position: [], color: [] }], index = [], color = new THREE.Color();
  const put = (shape, x, y, z, tint) => { shapes[shape].position.push(x, y, z); shapes[shape].color.push(tint.r, tint.g, tint.b); };
  const uneven = angle => 1 + .1 * Math.sin(angle * 3 + .7) + .07 * Math.sin(angle * 5 + 2.1) + .04 * Math.sin(angle * 11);
  RINGS.forEach(({ shut, open, look }, row) => {
    for (let i = 0; i <= AROUND; i++) {
      const angle = i / AROUND * Math.PI * 2, wide = uneven(angle), high = 1 + .28 * Math.sin(angle * 4 + 1.3) + .16 * Math.sin(angle * 7);
      put(0, Math.cos(angle) * shut[0] * wide, shut[1] * (shut[1] > 0 ? .85 + high * .15 : 1), Math.sin(angle) * shut[0] * wide, color.copy(SKIN).lerp(STRAINED, clamp(1.1 - shut[0], 0, 1)));
      color.copy(SKIN);
      if (look <= 1) color.lerp(RAW, look); else color.copy(RAW).lerp(INSIDE, look - 1);
      put(1, Math.cos(angle) * open[0] * wide, open[1] * (open[1] > 0 ? high : 1), Math.sin(angle) * open[0] * wide, color);
      if (row && i < AROUND) {
        const a = (row - 1) * (AROUND + 1) + i, b = a + AROUND + 1;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  });
  // The torn skin: flaps that meet over the bulge while it is shut and curl back from the lip.
  for (let flap = 0; flap < FLAPS; flap++) {
    const angle = (flap + .3 * Math.sin(flap * 5.1)) / FLAPS * Math.PI * 2, wide = uneven(angle), long = .72 + .3 * Math.abs(Math.sin(flap * 2.7)), broad = .36 + .08 * Math.sin(flap * 3.9);
    const first = shapes[0].position.length / 3;
    let out = 1 * wide, up = .3;
    for (let row = 0; row <= FLAP_ROWS; row++) {
      const v = row / FLAP_ROWS, taper = Math.max(.04, (1 - v) ** .75);
      const lean = 1.35 - 2.1 * v;
      if (row) { out += Math.cos(lean) * long / FLAP_ROWS; up += Math.sin(lean) * long / FLAP_ROWS; }
      const flat = 1.02 * wide * (1 - v * .96), arch = .24 + .35 * Math.sin(Math.min(1, v * 1.05) * Math.PI / 2);
      for (const side of ACROSS) {
        // Its edges are ragged, and curl up as it dries.
        const across = side * broad * taper * (1 + .16 * Math.sin(row * 2.6 + flap * 1.9 + side * 2)), curl = side * side * (.05 + .1 * v);
        const spread = (reach, half) => [Math.cos(angle) * reach - Math.sin(angle) * half, Math.sin(angle) * reach + Math.cos(angle) * half];
        const [sx, sz] = spread(flat, across * (1 - v * .7)), [ox, oz] = spread(out, across);
        put(0, sx, arch + .02, sz, color.copy(SKIN).lerp(STRAINED, v));
        put(1, ox, up + curl, oz, color.copy(SKIN).lerp(RAW, .4 + .5 * v).multiplyScalar(1.05 - .3 * side * side));
      }
      if (row) for (let side = 0; side < ACROSS.length - 1; side++) {
        const a = first + (row - 1) * ACROSS.length + side, b = a + ACROSS.length;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(index);
  shapes.forEach(({ position, color: colors }, shape) => {
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.computeVertexNormals();
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    if (shape) return;
    geometry.setAttribute('shutPosition', geometry.attributes.position);
    geometry.setAttribute('shutNormal', geometry.attributes.normal);
    geometry.setAttribute('shutColor', geometry.attributes.color);
    geometry.deleteAttribute('normal');
  });
  return geometry;
}

// The skin wears the arena's own floor: its tissue, laid by where in the world it is (as the floor's own
// is, arena-scene.mjs), as dark or pale as the paint is there, and lying on the ground as it is drawn
// (ground-sheet.mjs). It dies as the rot comes out of the hole.
const FLOOR_UV = 4.6, DEAD = .42;
const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
blank.colorSpace = THREE.SRGBColorSpace;
blank.needsUpdate = true;
const tint = new THREE.Color(), matrix = new THREE.Matrix4(), place = new THREE.Vector3(), size = new THREE.Vector3(), turn = new THREE.Quaternion(), euler = new THREE.Euler();

export class BreachFX {
  constructor(world) {
    this.world = world;
    this.holes = [];
    const geometry = holeGeometry();
    this.roof = { value: 1 };
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(HOLES), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('gape', this.state);
    this.material = new THREE.MeshStandardMaterial({ map: blank, vertexColors: true, roughness: .72, metalness: 0, side: THREE.DoubleSide });
    this.material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, SHEET, { breachRoof: this.roof });
      shader.vertexShader = SHEET_GLSL + ROOF_GLSL + 'uniform float breachRoof;\nattribute vec3 shutPosition, shutNormal, shutColor;\nattribute float gape;\nvarying vec3 vBreachTone;\n' + shader.vertexShader
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(mix(shutNormal, normal, clamp(gape, 0.0, 1.0)));')
        .replace('#include <begin_vertex>', `vec3 transformed = mix(shutPosition, position, gape);
          mat4 breachPlace = modelMatrix * instanceMatrix;
          vec3 breachWorld = (breachPlace * vec4(transformed, 1.0)).xyz;
          // It stops nobody, so what stands tall at arm's length lies down: it never closes over a suit's eye.
          // (What is no higher than a boot stays as it is, or the floor would come up through the hole.)
          float breachScale = max(length(breachPlace[1].xyz), .001), breachTall = transformed.y * breachScale;
          if (breachTall > .4) transformed.y = mix(.4 + (breachTall - .4) * .08, breachTall, smoothstep(1.6, 4.2, distance(breachWorld, cameraPosition))) / breachScale;
          // In the floor it lies on the ground as that is drawn, and is as dark or pale as the ground there;
          // in the roof it follows the roof's swells, which would hang through it.
          vBreachTone = vec3(1.0);
          if (breachPlace[1].y > 0.0) {
            transformed.y += (drawnGround(breachWorld.xz).a - drawnGround(breachPlace[3].xz).a) / breachScale;
            vBreachTone = min(vec3(4.0), floorTone(breachWorld.xz).rgb / max(sheetColor * textureLod(sheetMap, vec2(.5), 16.0).rgb, vec3(.01)));
          } else transformed.y -= (roofHeight(breachWorld.xz, breachRoof) - roofHeight(breachPlace[3].xz, breachRoof)) / breachScale; // (it hangs upside down)`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
          vMapUv = (mapTransform * vec3((modelMatrix * instanceMatrix * vec4(mix(shutPosition, position, gape), 1.0)).xz / ${FLOOR_UV}, 1.0)).xy;`)
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= mix(shutColor, color, clamp(gape, 0.0, 1.0)) / max(color, vec3(.001));');
      shader.fragmentShader = 'varying vec3 vBreachTone;\n' + shader.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vBreachTone;')
        // The dark inside shines no more than it is lit, or the arena's key light paints it white.
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        float breachShine = min(1., 1.6 * max(vColor.r, max(vColor.g, vColor.b)));
        material.specularColor *= breachShine;
        material.specularF90 *= breachShine;`)
        // The light that ripples over the floor falls on its torn skin too, as on any raised ground:
        // spread out, and dimmer with the slope (surface-fx.mjs causticTerm).
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= diffuseColor.rgb * mix(.35, 1., max(0., inverseTransformDirection(normalize(vNormal), viewMatrix).y));');
    };
    // Lit as the living floor is: light goes into the torn skin and through it (tissue-light.mjs).
    this.material.defines.TISSUE_SSS = '';
    this.material.customProgramCacheKey = () => 'breach';
    this.mesh = new THREE.InstancedMesh(geometry, this.material, HOLES);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.setColorAt(0, tint.set(1, 1, 1));
    this.mesh.count = 0;
    this.mesh.visible = false;
    world.scene.add(this.mesh);
  }

  reset() {
    this.holes.length = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  wearFloor() {
    const floor = this.world.room?.floor.material;
    if (!floor?.color) return;
    this.material.color.copy(floor.color);
    this.material.map = floor.map ?? blank;
    const [strength, light] = CAUSTICS[this.world.area] ?? CAUSTICS.artery;
    this.roof.value = roofScale(this.world.area);
    this.material.emissive.setHex(light).multiplyScalar(strength);
  }

  // A hole `radius` metres to its lip, which bulges for `swell` seconds, splits, stands open for `hold`
  // and takes `close` to draw shut. In the roof overhead when `roof` is set.
  open(x, z, { radius, swell = .35, hold = 4, close = 3, roof = false }) {
    // A pack takes turns; a boss's own hole always has a place.
    if (this.holes.length >= (radius > 1.8 ? HOLES : HOLES - 2)) { if (radius > 1.8) this.holes.shift(); else return false; }
    const y = roof ? roofHeight(x, z, roofScale(this.world.area)) - .05 : groundLevel(x, z, this.world.clock ?? 0);
    if (!this.holes.length) this.wearFloor();
    this.holes.push({ x, y, z, radius, swell, hold, close, roof, age: 0, yaw: Math.random() * Math.PI * 2 });
    return true;
  }

  update(dt, reduceMotion = false) {
    let count = 0;
    for (let i = this.holes.length - 1; i >= 0; i--) {
      const hole = this.holes[i];
      hole.age += dt;
      if (hole.age > hole.swell + hole.hold + hole.close) this.holes.splice(i, 1);
    }
    for (const { x, y, z, radius, swell, hold, close, roof, age, yaw } of this.holes) {
      const rising = clamp(age / swell, 0, 1), t = age - swell, shut = ease(clamp((t - hold) / close, 0, 1));
      // Up in a rush, straining; it tears open past its rest and settles back.
      let high = Math.sin(rising * Math.PI / 2), gape = t > 0 ? 1 : 0;
      if (!reduceMotion) {
        if (t <= 0) high *= 1 + .14 * Math.sin(age * 46) * rising;
        else {
          gape = 1 - Math.exp(-t * 11) * Math.cos(t * 17);
          high *= 1 + .5 * Math.exp(-t * 9);
        }
      }
      const wide = radius * (1 - .45 * shut) * (.3 + .7 * Math.min(1, rising * 1.5));
      size.set(wide, radius * high * (1 - shut), wide);
      euler.set(roof ? Math.PI : 0, yaw, 0);
      this.mesh.setMatrixAt(count, matrix.compose(place.set(x, y - (roof ? -.3 : .3) * radius * shut, z), turn.setFromEuler(euler), size));
      this.mesh.setColorAt(count, roof ? floorTint(tint, x, z).multiplyScalar(.7) : tint.setScalar(1 - DEAD * ease(clamp(t / 1.8, 0, 1)) * (radius > 1.8 ? 1 : .4)));
      this.state.array[count++] = gape * (1 - .6 * shut);
    }
    this.mesh.visible = count > 0;
    this.mesh.count = count;
    if (!count) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
    this.state.needsUpdate = true;
  }

  // Shown while the arena loads, so its shader is ready before the first hole opens.
  warm(on, at) {
    this.holes.length = 0;
    if (on) this.open(at.x, at.z, { radius: 1 });
    this.update(on ? .6 : 0);
  }
}
