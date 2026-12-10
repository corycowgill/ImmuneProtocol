// Living tissue is not a painted surface: light goes into it, scatters, and comes back out
// redder and softer. Lit with plain Lambert, flesh reads as plastic or wax, with a hard grey
// terminator where the light turns away. This patches three.js's physical lighting, for
// materials that opt in with the TISSUE_SSS define, with two cheap subsurface terms:
//   wrap         diffuse light wraps past the terminator further in red than in green and blue,
//                so shadow edges glow warm the way skin and organ walls do;
//   transmission light behind thin tissue (a fold, a lobe edge, a vessel) shines through toward
//                the viewer, tinted by the tissue's own colour.
// tissueLight(root) turns it on for the soft, non-metallic surfaces under an environment root.
import * as THREE from './vendor/three.module.js';

const DIFFUSE = 'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );';
const SCATTER = /* glsl */ `
  #ifdef TISSUE_SSS
  {
    // Wrapped, energy-normalised diffuse per channel (red reaches deepest).
    float nl = dot( geometryNormal, directLight.direction );
    vec3 wrap = vec3( .55, .26, .17 );
    vec3 scattered = clamp( ( vec3( nl ) + wrap ) / ( ( 1.0 + wrap ) * ( 1.0 + wrap ) ), 0.0, 1.0 );
    reflectedLight.directDiffuse += scattered * directLight.color * BRDF_Lambert( material.diffuseColor );
    // Back-light through thin tissue, strongest looking straight into the light.
    vec3 through = normalize( directLight.direction + geometryNormal * .45 );
    float back = pow( saturate( dot( geometryViewDir, -through ) ), 5.0 ) * .3;
    reflectedLight.directDiffuse += back * directLight.color * sqrt( material.diffuseColor ) * vec3( 1.0, .42, .3 );
  }
  #else
    ${DIFFUSE}
  #endif`;

let patched = false;
export function patchTissueLighting() {
  if (patched) return;
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  if (!chunk.includes(DIFFUSE)) return;
  THREE.ShaderChunk.lights_physical_pars_fragment = chunk.replace(DIFFUSE, SCATTER);
  patched = true;
}
patchTissueLighting();

// Glass, metal, see-through and unlit materials keep their ordinary lighting.
export function isTissue(material) {
  if (!material?.isMeshStandardMaterial) return false;
  if (material.metalness > .3 || material.transmission > 0 || material.wireframe) return false;
  if (material.userData.noScatter) return false;
  if (material.transparent && material.opacity < .9) return false;
  return true;
}

const done = new WeakSet();
export function tissueLight(root) {
  root?.traverse(object => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material || done.has(material)) continue;
      done.add(material);
      if (!isTissue(material)) continue;
      material.defines = { ...material.defines, TISSUE_SSS: '' };
      material.needsUpdate = true;
    }
  });
}
