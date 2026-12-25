// The floor as it is drawn, for whatever has to meet it. The floor is a mesh of metre-wide cells,
// so between its vertices it can lie up to 4 cm off the formula it was shaped by: enough to cut a
// flat effect into shapes, bury a droplet or leave a pebble hovering. It is also painted (its own
// texture, blended tissues, stains, wet patches), and a piece in one flat colour looks dropped on
// it. This keeps one small texture of the current arena's floor (its paint and its height at every
// vertex) and hands the floor's maps on, so the dressing can take the floor's own colour where it
// touches it (level-details.mjs) and the hazards can lie on it exactly (hazard-fx.mjs).
import * as THREE from './vendor/three.module.js';

// Stand-ins until a floor is laid (tests, and shaders compiled before the first arena).
function flat(value) {
  const texture = new THREE.DataTexture(new Uint8Array(value), 1, 1);
  texture.needsUpdate = true;
  return texture;
}
const GREY = flat([128, 128, 128, 255]), DRY = flat([255, 0, 0, 0]);
const NO_SHEET = new THREE.DataTexture(new Float32Array(16), 2, 2, THREE.RGBAFormat, THREE.FloatType);
NO_SHEET.needsUpdate = true;

// Shared by every material that reads the floor: one arena is shown at a time.
export const SHEET = {
  groundSheet: { value: NO_SHEET }, sheetHalf: { value: new THREE.Vector2(1, 1) }, sheetOn: { value: 0 },
  sheetColor: { value: new THREE.Color(1, 1, 1) }, sheetMap: { value: GREY }, sheetSecondMap: { value: GREY },
  sheetMacro: { value: GREY }, sheetMask: { value: DRY }, sheetExtent: { value: new THREE.Vector2(1, 1) },
  sheetSecond: { value: new THREE.Vector3(1, 1, 1) },
};

// The current arena's floor mesh itself, for an effect as wide as the arena (hazard-fx.mjs).
export const SHEET_FLOOR = { geometry: null };

// drawnGround(p): the floor's vertex paint (rgb) and height (a) at a point, across the same two
// triangles the mesh draws in each cell. floorTone(p): the floor's average colour there and, in
// a, how wet it is; its texture's grain is left out, so it can be read per vertex.
export const SHEET_GLSL = /* glsl */ `
  uniform sampler2D groundSheet, sheetMap, sheetSecondMap, sheetMacro, sheetMask;
  uniform vec2 sheetHalf, sheetExtent;
  uniform vec3 sheetColor, sheetSecond;
  uniform float sheetOn;
  vec4 drawnGround(vec2 p) {
    ivec2 cells = textureSize(groundSheet, 0) - 1;
    vec2 g = clamp(p / sheetHalf * .5 + .5, 0., 1.) * vec2(cells);
    vec2 i = min(floor(g), vec2(cells - 1)), f = g - i;
    ivec2 c = ivec2(i);
    vec4 b = texelFetch(groundSheet, c + ivec2(0, 1), 0), d = texelFetch(groundSheet, c + ivec2(1, 0), 0);
    if (f.x + f.y < 1.) {
      vec4 a = texelFetch(groundSheet, c, 0);
      return a + f.x * (d - a) + f.y * (b - a);
    }
    vec4 e = texelFetch(groundSheet, c + 1, 0);
    return e + (1. - f.x) * (b - e) + (1. - f.y) * (d - e);
  }
  vec4 floorTone(vec2 p) {
    vec2 uv = (p + sheetExtent) / (2. * sheetExtent);
    vec4 mask = textureLod(sheetMask, uv, 0.);
    // The smallest mip level is the texture's average.
    vec3 first = textureLod(sheetMap, vec2(.5), 16.).rgb, second = textureLod(sheetSecondMap, vec2(.5), 16.).rgb;
    float blend = smoothstep(0., .22, mask.g + dot(second - first, vec3(.3)) - .3);
    vec3 tone = mix(first, second * sheetSecond, blend) * textureLod(sheetMacro, uv, 2.).rgb * 2.;
    tone *= mix(1., .7, mask.b) * (.3 + .7 * mask.r);
    return vec4(tone * sheetColor * drawnGround(p).rgb, mask.b);
  }
`;

// The height of the drawn floor at a point, read off its mesh; `beyond` answers outside it.
export function drawnFloor(geometry, beyond = () => 0) {
  const { width, height, widthSegments: columns, heightSegments: rows } = geometry.parameters;
  const { array } = geometry.attributes.position;
  const at = (i, j) => array[(j * (columns + 1) + i) * 3 + 1];
  return (x, z) => {
    const gx = (x / width + .5) * columns, gz = (z / height + .5) * rows;
    if (!(gx >= 0 && gx <= columns && gz >= 0 && gz <= rows)) return beyond(x, z);
    const i = Math.min(columns - 1, Math.floor(gx)), j = Math.min(rows - 1, Math.floor(gz));
    const u = gx - i, v = gz - j, b = at(i, j + 1), d = at(i + 1, j);
    if (u + v < 1) {
      const a = at(i, j);
      return a + u * (d - a) + v * (b - a);
    }
    const e = at(i + 1, j + 1);
    return e + (1 - u) * (b - e) + (1 - v) * (d - e);
  };
}

// Takes up the current arena's floor: its shape and vertex paint into the sheet, its material's
// maps and palette (ground-fx.mjs patchGround) by reference.
export function layGround(floor) {
  const { geometry, material } = floor;
  const { width, height, widthSegments, heightSegments } = geometry.parameters;
  const { position, color } = geometry.attributes;
  const [columns, rows] = [widthSegments + 1, heightSegments + 1];
  let sheet = SHEET.groundSheet.value;
  if (sheet.image.width !== columns || sheet.image.height !== rows) {
    sheet = new THREE.DataTexture(new Float32Array(columns * rows * 4), columns, rows, THREE.RGBAFormat, THREE.FloatType);
    SHEET.groundSheet.value = sheet;
  }
  const data = sheet.image.data;
  for (let i = 0, o = 0; i < position.count; i++, o += 4) {
    data[o] = color ? color.array[i * 3] : 1;
    data[o + 1] = color ? color.array[i * 3 + 1] : 1;
    data[o + 2] = color ? color.array[i * 3 + 2] : 1;
    data[o + 3] = position.array[i * 3 + 1];
  }
  sheet.needsUpdate = true;
  SHEET.sheetHalf.value.set(width / 2, height / 2);
  SHEET.sheetOn.value = 1;
  SHEET_FLOOR.geometry = geometry;
  const ground = material.userData.ground ?? {};
  SHEET.sheetColor.value.copy(material.color);
  SHEET.sheetMap.value = material.map ?? GREY;
  SHEET.sheetMacro.value = ground.groundMacro?.value ?? GREY;
  SHEET.sheetMask.value = ground.groundMask?.value ?? DRY;
  SHEET.sheetSecondMap.value = ground.groundSecondMap?.value ?? SHEET.sheetMap.value;
  if (ground.groundSecond) SHEET.sheetSecond.value.copy(ground.groundSecond.value);
  if (ground.groundExtent) SHEET.sheetExtent.value.copy(ground.groundExtent.value);
}
