// @foliage/three/extras: the materials and scene layers of the add-on kinds and features, kept out of the base
// runtime so a page that shows a tree does not download them. The solid material (stone, bare wood, mushrooms;
// solid.ts) and its stone packs, the waxy skin of cacti and bamboo (skin.ts), fallen leaves' lift (glsl/litter.ts),
// and a scene's pond (shore.ts, water.ts). It loads @foliage/core/extras too, so this one import enables every kind.
// Importing it registers them (a side effect, done once however often it is imported); useExtras() does the same on
// purpose.
import { useExtras as useCoreExtras } from '@foliage/core/extras';
import { addOns } from './index';
import { createSolidMaterial, loadRockPack, ROCK_PACK } from './solid';
import { createSkinMaterial } from './skin';
import { litterVertex } from './glsl/litter';
import { shoreOf } from './shore';
import { Water } from './water';
import { meshFor } from './mesh';
import { logBark } from './glsl/log-bark';
import { surge, medium, caustics } from './underwater';
import { dressScene } from './dress';

export { ROCK_PACK, createSolidMaterial, loadRockPack } from './solid';
export { createSkinMaterial } from './skin';
export { shoreOf, type Shore, type SceneWater } from './shore';
export { Water } from './water';
export { loadMeshPack, parseMeshGlb, meshFor, type MeshPack, type MeshFile, type MeshLevel } from './mesh';
// (sea life laid on a rock by its tide bands, T-981)
export { dressMesh, Dressing, validateDress, type DressSettings, type SceneDress } from './dress';
// (biome packs and fillBiome: a pure function, here so it costs the base runtime nothing)
export { fillBiome, validateBiome, BIOME_LAYERS, type Biome, type BiomeLayer, type BiomeLayerName, type BiomePlant, type BiomeFill, type FillChoice, type FillOptions, type PlantCost } from './biome';

/** Registers the add-on materials and scene layers with @foliage/three, and the add-on kinds with @foliage/core.
 * Harmless to call more than once. */
export function useExtras() {
  useCoreExtras();
  Object.assign(addOns, { solid: createSolidMaterial, skin: createSkinMaterial, litterVertex, rockPacks: ROCK_PACK, loadRockPack, shoreOf, Water, mesh: meshFor, logBark, surge, medium, caustics, dress: dressScene });
}

useExtras();
