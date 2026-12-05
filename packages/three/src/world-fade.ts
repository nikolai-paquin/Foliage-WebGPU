// A dithered cross-fade for any material, per instance, added from outside: the material's own shader text is left as
// it is and the fade is spliced in through onBeforeCompile (after whatever the material already does there: wind,
// bark relief, leaf light), with its own program cache key, so a material that is not faded compiles to exactly the
// program it did before.
//
// The screen door: each pixel has a threshold r in [0, 1) from interleaved gradient noise (Jorge Jimenez, "Next
// Generation Post Processing in Call of Duty: Advanced Warfare", SIGGRAPH 2014 course: r = fract(52.9829189 ·
// fract(0.06711056 x + 0.00583715 y)) of the pixel's position), and an instance's float attribute `fwFade` says which
// pixels it keeps: 0 all of them; a > 0 those with r ≥ a (a level handing over, a share a gone); a < 0 those with
// r < −a (the level taking over). Two levels of one instance given a and −a keep exactly complementary pixels, so the
// pair never shows a gap or a pixel twice, and nothing is blended: no sorting, no extra pass. The shadow pass's
// depth material is faded the same way, so the shadow map hands over as the picture does (its pixels are shadow-map
// texels, the same rule). Written for this project from that description; no code copied.
import * as THREE from 'three';
import { gpuHooks } from './index';

/** The GLSL of the screen door: `fwKeep(fade)` is false for a pixel the instance leaves out. */
export const fadeGlsl = /* glsl */ `
flat varying float vFwFade;
bool fwKeep(float a) {
  float r = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return a == 0.0 || (a > 0.0 ? r >= a : r < -a);
}
`;

/** The name of the per-instance float attribute a faded material reads. */
export const FADE_ATTRIBUTE = 'fwFade';

const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;

interface Faded { before: THREE.Material['onBeforeCompile']; key: THREE.Material['customProgramCacheKey'] }

/** Patches a material, in place, to keep only its share of each instance's fade (read from the instanced float
 * attribute `fwFade`, see FADE_ATTRIBUTE). Returns the same material. Every mesh that draws it must carry that
 * attribute (createForest gives each of its meshes one); a material shared with meshes that do not should be left
 * alone, or cloned first. Its look is otherwise unchanged; done twice it is done once. */
export function withFade<M extends THREE.Material>(material: M): M {
  // (under WebGPU: tsl/world.ts, the same screen door as nodes, the fade read by instance index, not as an attribute)
  if (gpuHooks.fade) return gpuHooks.fade(material) as M;
  if (material.userData.fwFade) return material;
  const before = material.onBeforeCompile, key = material.customProgramCacheKey;
  material.userData.fwFade = { before, key } satisfies Faded;
  material.onBeforeCompile = function (this: M, shader, renderer) {
    before.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader.replace(MAIN, `attribute float ${FADE_ATTRIBUTE};\nflat varying float vFwFade;\nvoid main() {\n  vFwFade = ${FADE_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader.replace(MAIN, `${fadeGlsl}\nvoid main() {\n  if (!fwKeep(vFwFade)) discard;`);
  };
  material.customProgramCacheKey = function (this: M) { return `${key.call(material)}-fwfade1`; };
  material.needsUpdate = true;
  return material;
}

/** Takes withFade's patch off a material again (its program goes back to the one it had). */
export function withoutFade(material: THREE.Material) {
  if (gpuHooks.unfade) return void gpuHooks.unfade(material);
  const f = material.userData.fwFade as Faded | undefined;
  if (!f) return;
  material.onBeforeCompile = f.before;
  material.customProgramCacheKey = f.key;
  delete material.userData.fwFade;
  material.needsUpdate = true;
}

/** True when withFade has patched the material. */
export const isFaded = (material: THREE.Material) => !!material.userData.fwFade;

/** The shadow pass's material for a mesh, faded: its own customDepthMaterial if it has one (patched in place), else a
 * new depth material that cuts the same alpha as the mesh's material (its map or alphaMap at its alphaTest), as
 * three's own shadow pass would. */
export function fadedDepthMaterial(mesh: THREE.Mesh): THREE.Material {
  if (gpuHooks.fadedDepth) return gpuHooks.fadedDepth(mesh) as THREE.Material;
  if (mesh.customDepthMaterial) return withFade(mesh.customDepthMaterial);
  const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: m.alphaTest > 0 ? m.map ?? null : null, alphaMap: m.alphaTest > 0 ? m.alphaMap ?? null : null, alphaTest: m.alphaTest, side: m.side });
  return withFade(d);
}
