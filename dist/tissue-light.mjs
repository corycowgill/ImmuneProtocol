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

// Each arena's key light: where it stands, seen from where the suit starts (degrees round to the
// right from straight ahead, and up from the horizon), and its strength against the arena's own. It
// stands low beyond the first tissue node, so its shine on the wet ground is a road from the
// player's feet to where the fight is, and what lies between stands dark against it. The shafts from
// the roof (level-props.mjs) fall from the same side.
export const KEY_LIGHT = Object.freeze({
  artery: [0, 14, 1.5], junction: [-27, 17, 1.05], heart: [-9, 21, 1.05], lungs: [-24, 26, 1.1], stomach: [-32, 16, 1.05],
  intestines: [-17, 19, 1.05], colon: [-27, 22, 1.15], lymph: [-40, 18, 1.25], ear: [-34, 18, 1.05], brain: [-29, 16, 1.05],
});
// The way to that light, as a unit vector.
export function keyDirection(area, out = new THREE.Vector3()) {
  const [round, up] = (KEY_LIGHT[area] ?? KEY_LIGHT.artery).map(angle => angle * Math.PI / 180);
  return out.set(Math.sin(round) * Math.cos(up), Math.sin(up), -Math.cos(round) * Math.cos(up));
}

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

// A light at or behind the horizon of a point (dotNL is 0) lights its highlight with zero
// irradiance: the GGX lobe is finite (roughness never drops below three.js's .0525), so the term
// it adds is exactly zero, and those lights skip working it out. The same holds for the clear coat
// with its own normal. Light behind thin tissue still reaches the subsurface terms above.
const SPECULAR = 'reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );';
const COAT = 'clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat( directLight.direction, geometryViewDir, geometryClearcoatNormal, material );';

// Specular anti-aliasing (Tokuyoshi & Kaplanyan's normal-variance filter). Wet tissue is very
// smooth, but its normal maps carry sharp grooves: where the normal turns faster than a pixel
// (cell borders at a grazing angle, the far floor) a tight highlight lands on one pixel this
// frame and its neighbour the next, and the ground glitters as the camera moves. The spread
// of the normal across the pixel is added to the squared roughness, so the highlight is only
// ever as sharp as the screen can hold. It runs at the start of the light loop, after any
// material's own roughness changes (the wet floor and walls set theirs after the usual ones).
export const SPECULAR_AA = /* glsl */ `
  #ifdef STANDARD
  {
    vec3 aaDx = dFdx( normal ), aaDy = dFdy( normal );
    float aaKernel = min( .5 * ( dot( aaDx, aaDx ) + dot( aaDy, aaDy ) ), .18 );
    // Material patches (the wet floor and walls) set their roughness after three.js's own floor
    // of .0525, and a mirror-smooth GGX lobe can overflow the half-float target to infinity.
    material.roughness = sqrt( clamp( material.roughness * material.roughness + aaKernel, .0525 * .0525, 1.0 ) );
    #ifdef USE_CLEARCOAT
      vec3 ccDx = dFdx( clearcoatNormal ), ccDy = dFdy( clearcoatNormal );
      float ccKernel = min( .5 * ( dot( ccDx, ccDx ) + dot( ccDy, ccDy ) ), .18 );
      material.clearcoatRoughness = sqrt( clamp( material.clearcoatRoughness * material.clearcoatRoughness + ccKernel, .0525 * .0525, 1.0 ) );
    #endif
  }
  #endif
`;

// A lamp mirrored in a film of fluid is thousands of times brighter than the tissue round it. Left
// alone, one unseen light burned whole stretches of floor to cream, as bright as an explosion, and
// a wider lobe only spread the same energy further. So each layer's direct highlight is squeezed
// toward a ceiling on wet tissue: a dim sheen passes through unchanged, a burning spot stays a
// glint, and only things that really glow bloom.
const GLINT_CEILING = '1.1';
export const TISSUE_GLINT = /* glsl */ `
  #ifdef TISSUE_SSS
    reflectedLight.directSpecular /= 1.0 + max( reflectedLight.directSpecular.r, max( reflectedLight.directSpecular.g, reflectedLight.directSpecular.b ) ) / ${GLINT_CEILING};
    clearcoatSpecularDirect /= 1.0 + max( clearcoatSpecularDirect.r, max( clearcoatSpecularDirect.g, clearcoatSpecularDirect.b ) ) / ${GLINT_CEILING};
  #endif
`;

// Every lit surface writes a finite colour: the scene's half-float target overflows to infinity
// past ~65000, and an infinite or NaN pixel turns into a black dot ringed by bloom.
export const FINITE_OUTPUT = /* glsl */ `
  outgoingLight = any( isnan( outgoingLight ) ) || any( isinf( outgoingLight ) ) ? vec3( 0.0 ) : min( outgoingLight, vec3( 2048.0 ) );
`;

let patched = false;
export function patchTissueLighting() {
  if (patched) return;
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  if (!chunk.includes(DIFFUSE)) return;
  THREE.ShaderChunk.lights_physical_pars_fragment = chunk.replace(DIFFUSE, SCATTER)
    .replace(SPECULAR, 'if ( dotNL > 0.0 ) ' + SPECULAR)
    .replace(COAT, 'if ( dotNLcc > 0.0 ) ' + COAT);
  THREE.ShaderChunk.lights_fragment_begin = SPECULAR_AA + THREE.ShaderChunk.lights_fragment_begin;
  THREE.ShaderChunk.lights_fragment_end += TISSUE_GLINT;
  THREE.ShaderChunk.opaque_fragment = FINITE_OUTPUT + THREE.ShaderChunk.opaque_fragment;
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
