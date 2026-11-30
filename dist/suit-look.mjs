// How the player suits respond to the arenas' light. The suits are TRELLIS scans baked to 2K
// maps (tools/nanonaut, tools/trellis); as plain PBR they misbehaved under the tissue lighting:
// white plating (Lifeline) clipped to flat white when lit or backlit, dark plating (Vanguard,
// Wraith) crushed to murk on its shadow side and sank into the dark floor, and up close (third
// person, the first-person forearms) the 2K bake looked soft. Every suit material gets:
//
//   highlight knee   albedo above .5 is compressed toward .7, as real white paint reflects
//   shadow lift      a little light scattered into the shadow side, with an albedo floor, so
//                    dark suits keep their shape
//   accent rim       a faint fresnel edge on the silhouette only, in the suit's accent colour (from
//                    the smooth surface, so it never speckles) that lifts it off the floor
//   ambient shape    the fill light is shaded in the scan's seams and cavities and falls off
//                    from shoulders to boots, so a back-lit suit keeps its form
//   character key   a soft light from above-left of the view, so the suit has form from any
//                    camera angle, with the flat fill trimmed to make room for it
//   detail normals   a fine tiling micro-surface (soft pitting) over the baked normal
//                    map, on rough surfaces more than smooth plating, fading out with distance
//   filtering        anisotropic filtering on its maps, so plating seen edge-on stays sharp
import * as THREE from './vendor/three.module.js';

export const SUIT_LOOK = Object.freeze({
  knee: .5, ceiling: .7, lift: .05, rim: .07, detail: .12, detailScale: 34, detailNear: 1.5, detailFar: 8, anisotropy: 8, cavity: .8, skyShade: .45, directCavity: .65, keyLight: .9, ambientTrim: .8, microShadow: .4,
});

const ACCENTS = { vanguard: 0xff9a35, wraith: 0xc86bff, lifeline: 0x5dffc8, bathysphere: 0x3fe6d6 };

let detailMap = null;
// A tiling micro-surface, as a tangent-space normal map: soft pitting and fine brushed grain.
// Kept subtle; it only adds relief, never shapes.
function suitDetail(size = 256) {
  if (detailMap) return detailMap;
  if (typeof document === 'undefined') return null;
  let seed = 9173;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const height = new Float32Array(size * size);
  const add = (x, y, value) => { height[((y + size) % size) * size + ((x + size) % size)] += value; };
  // Pitting: small soft dents.
  for (let i = 0; i < 900; i++) {
    const cx = random() * size, cy = random() * size, r = 1 + random() * 3, depth = .2 + random() * .5;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.hypot(dx, dy) / r;
      if (d < 1) add(Math.round(cx) + dx, Math.round(cy) + dy, -depth * (1 - d * d));
    }
  }
  // (No brushed grain: the repacked UV islands lie at every angle, so a directional grain turned
  // from island to island and read as paper.)
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const h = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (h(x - 1, y) - h(x + 1, y)) * 1.6, dy = (h(x, y + 1) - h(x, y - 1)) * 1.6;
    const length = Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    image.data[i] = 127.5 * (1 + dx / length);
    image.data[i + 1] = 127.5 * (1 + dy / length);
    image.data[i + 2] = 127.5 * (1 + 1 / length);
    image.data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  detailMap = new THREE.CanvasTexture(canvas);
  detailMap.wrapS = detailMap.wrapT = THREE.RepeatWrapping;
  detailMap.anisotropy = SUIT_LOOK.anisotropy;
  return detailMap;
}

// Applies the suit look to one material (once). `id` picks the accent colour of the rim.
export function dressSuitMaterial(material, id) {
  if (!material || material.userData.suitLook || !('emissive' in material)) return material;
  material.userData.suitLook = true;
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
    const texture = material[key];
    if (texture) { texture.anisotropy = Math.max(texture.anisotropy ?? 1, SUIT_LOOK.anisotropy); texture.needsUpdate = true; }
  }
  const detail = material.normalMap ? suitDetail() : null;
  const uniforms = {
    suitRim: { value: new THREE.Color(ACCENTS[id] ?? 0xbfe6ff).lerp(new THREE.Color(0xffffff), .08) },
    suitDetail: { value: detail },
  };
  const { knee, ceiling, lift, rim, detail: detailStrength, detailScale, detailNear, detailFar, cavity, skyShade, directCavity, keyLight, ambientTrim, microShadow } = SUIT_LOOK;
  const f = value => value.toFixed(4);
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    let fragment = shader.fragmentShader
      .replace('void main() {', `uniform vec3 suitRim;\n${detail ? 'uniform sampler2D suitDetail;\n' : ''}void main() {`)
      // No real material is part metal: the scan's in-between metalness is pushed to either side.
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = smoothstep(.3, .7, metalnessFactor);`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // Highlight knee: bright albedo eases toward the ceiling instead of clipping.
          vec3 over = max(diffuseColor.rgb - ${f(knee)}, 0.);
          diffuseColor.rgb = min(diffuseColor.rgb, vec3(${f(knee)})) + over * ${f((ceiling - knee) / (1 - knee))};
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          // From the smooth surface, not the scan's bumpy normal map: a clean silhouette edge
          // rather than a speckle of lit facets.
          float suitFacing = 1. - saturate(abs(dot(normalize(vNormal), normalize(vViewPosition))));
          // Steep, so only the true silhouette catches it, not the folds facing a little away.
          float suitEdge = suitFacing * suitFacing * suitFacing;
          totalEmissiveRadiance += suitRim * ${f(rim)} * suitEdge * suitEdge;
          // Shadow-side lift with an albedo floor, so dark plating keeps its form: neutral, so the
          // suit keeps its own colours (an accent-tinted lift turned white plating mint).
          totalEmissiveRadiance += max(diffuseColor.rgb, vec3(.05)) * ${f(lift)};
        }`);
    if (detail) {
      fragment = fragment.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #if defined( USE_NORMALMAP_TANGENTSPACE )
        // Cavities: where the baked normal map bends far from the surface (seams, straps, plate
        // edges) the ambient light is shaded, so a suit lit only by the fill (its back, from a
        // third-person camera) keeps its plates and gear instead of going flat.
        suitCavity = mix(1., smoothstep(.45, .98, mapN.z), ${f(cavity)});
        {
          // Fine relief over the baked normals, strongest up close.
          float suitNear = 1. - smoothstep(${f(detailNear)}, ${f(detailFar)}, length(vViewPosition));
          vec3 suitN = texture2D(suitDetail, vNormalMapUv * ${f(detailScale)}).xyz * 2. - 1.;
          // Rough surfaces (fabric, rubber, worn paint) carry the grain; smooth plating almost none.
          float suitGrain = ${f(detailStrength)} * suitNear * mix(.15, 1., smoothstep(.35, .85, roughnessFactor));
          normal = normalize(tbn * vec3(mapN.xy + suitN.xy * suitGrain, mapN.z));
        }
        // A degenerate tangent frame (a tiny UV triangle) must never shade a pixel black.
        if (any(isnan(normal)) || dot(normal, normal) < .25) normal = normalize(vNormal);
        #endif`);
    }
    // The ambient light also falls off gently from shoulders to boots.
    fragment = fragment
      .replace('void main() {', 'void main() {\n  float suitCavity = 1.;')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        {
          vec3 suitUp = inverseTransformDirection(normal, viewMatrix);
          float suitShade = suitCavity * (${f(1 - skyShade)} + ${f(skyShade)} * (suitUp.y * .5 + .5));
          reflectedLight.indirectDiffuse *= suitShade * ${f(ambientTrim)};
          reflectedLight.indirectSpecular *= mix(1., suitShade, .6);
          // The arena's fill shines from behind the player, which a third-person camera sees as
          // flat flash on the suit's back; its seams and cavities shade the direct light too.
          float suitDirect = mix(1., suitCavity, ${f(directCavity)});
          #ifdef USE_AOMAP
            // Micro-shadowing: the baked occlusion (tools/suits/refine_textures.py) also shades
            // the direct light, as AAA character shaders do, so contact shadows hold up under
            // the arena's strong direct lights and not only in the ambient fill.
            // Eased (pow .6) so the scan's deepest occlusion does not crush folds into blotches.
            suitDirect *= mix(1., pow(ambientOcclusion, .6), ${f(microShadow)});
          #endif
          reflectedLight.directDiffuse *= suitDirect;
          reflectedLight.directSpecular *= suitDirect;
          // Character key: a soft light from above and to the left of the view, whichever way the
          // suit faces, so its form reads even when the arena lights it flat from the camera side.
          float suitKey = saturate(dot(normal, normalize(vec3(-.55, .75, .45))));
          reflectedLight.directDiffuse += diffuseColor.rgb * suitKey * suitKey * ${f(keyLight)} * suitDirect;
        }`);
    shader.fragmentShader = fragment;
  };
  const key = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (key ? key() : '') + '|suit-look' + (detail ? '-detail' : '');
  material.needsUpdate = true;
  return material;
}

// Dresses every material in a suit model (a jointed part or the rigged body).
export function dressSuit(object, id) {
  object?.traverse(part => {
    if (part.isMesh) [part.material].flat().forEach(material => dressSuitMaterial(material, id));
  });
  return object;
}
