// T-948: what each piece of the detailed leaf material costs, for the game page's field (game-view.ts, &lv=<name> in a
// variant). Each variant is a fresh copy of the detailed leaf material (createLeafMaterial, as the leaf form wears it)
// whose shader text is patched after its own onBeforeCompile has run, under a program key of its own: the detailed
// material itself, and the shader text the detailed tier compiles, are never touched.
//   base     the detailed leaf material as it is
//   light    without the leaf's own direct light (wrapped diffuse, light through, forward glow, rim, far glints):
//            three's plain physical light only
//   noise    every value-noise lookup (fwNoise: clump colour, mottle, speckle, roughness grit, normal grit) a constant
//   normal   without the normal map (no relief, no thickness channel: a fixed thinness)
//   spec     without the direct specular (GGX) term
//   recv     the leaves receive no shadow (the shadow map's 5 PCF taps a fragment are not taken)
//   cast     the leaf form casts no shadow (its depth pass not drawn)
//   alpha    no cut-out: no discard (shows what alpha testing costs in lost early depth rejection)
//   prepass  a depth pre-pass: the leaves drawn first into depth only (alpha-tested), then shaded with depth test
//            LessEqual and no depth write, so each pixel is shaded about once
//   lambert  three's Lambert material with the same atlas, cut-out and wind (no leaf terms at all): a floor
//   basic    an unlit atlas with cut-out and wind: the lowest floor
//   lite     the game tier's own leaf material for the leaf form (@foliage/three/game createLeafLiteMaterial)
import * as THREE from 'three';
import type { Recipe } from '@foliage/core';
import { addWind, createDepthMaterial, createLeafMaterial, windSettingsOf, type Plant } from '@foliage/three';
import type { PlantGeometry } from '@foliage/core';

export const LEAF_VARIANTS = ['base', 'light', 'noise', 'normal', 'spec', 'recv', 'cast', 'alpha', 'prepass', 'lambert', 'basic', 'lite'] as const;
export type LeafVariant = (typeof LEAF_VARIANTS)[number];
export interface VariantSet { material: THREE.Material; receive: boolean; cast: boolean; prepass?: THREE.Material }

/** The variant's material and flags for one leaf-form plant (made once, then kept by the caller). */
export function leafVariant(name: string, recipe: Recipe, plant: Plant, geometry: PlantGeometry, lite?: (m: THREE.MeshStandardMaterial) => THREE.Material): VariantSet {
  const own = plant.parts.leaves!.material as THREE.MeshStandardMaterial, settings = windSettingsOf(geometry, recipe);
  if (name === 'base' || name === 'recv' || name === 'cast') return { material: own, receive: name !== 'recv', cast: name !== 'cast' };
  if (name === 'lite' && lite) return { material: lite(own), receive: true, cast: true };
  if (name === 'lambert' || name === 'basic') {
    const opts = { map: own.map, alphaTest: 0.5, side: THREE.DoubleSide };
    const m = addWind(name === 'lambert' ? new THREE.MeshLambertMaterial(opts) : new THREE.MeshBasicMaterial(opts), plant.wind, settings);
    m.customProgramCacheKey = () => `t948-${name}`;
    return { material: m, receive: true, cast: true };
  }
  const m = createLeafMaterial(recipe, plant.wind, settings, true);
  if (name === 'normal') m.normalMap = null;
  if (name === 'alpha') m.alphaTest = 0;
  const ob = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    ob.call(m, sh, r);
    let f = sh.fragmentShader;
    if (name === 'light') f = f.replace('#define RE_Direct RE_Direct_Leaf', '');
    if (name === 'noise') f = f.replace('float fwNoise(vec3 x) {', 'float fwNoise(vec3 x) { return 0.5; }\nfloat fwNoiseOff(vec3 x) {');
    if (name === 'spec') f = f.replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace('vec3 specularBRDF = BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );', 'vec3 specularBRDF = vec3( 0.0 );'));
    if (name === 'alpha') f = f.replace(/if \(diffuseColor\.a < 0\.(02|5)\) discard;/g, '');
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `${key()}-t948-${name}`;
  if (name === 'prepass') {
    m.depthWrite = false;
    m.depthFunc = THREE.LessEqualDepth;
    const d = createDepthMaterial(plant.wind, settings);
    Object.assign(d, { map: own.map, alphaTest: 0.5, side: THREE.DoubleSide, colorWrite: false });
    return { material: m, receive: true, cast: true, prepass: d };
  }
  return { material: m, receive: true, cast: true };
}
