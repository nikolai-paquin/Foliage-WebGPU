import { useEffect, useMemo, useState } from 'react';
import { grow, type PlantGeometry } from '@foliage/core';
import { createPlant, loadBarkPack, type BarkTextures, type Plant } from '@foliage/three';
import { barkRequest, meshRequest, plantRecipe, recipeKey, type RecipeInput } from './recipe';
import { loadMesh, suspendForExtras } from './extras';

export interface UsePlant {
  /** The plant's meshes, or null for the first render (they are made in an effect, so a disposed plant is never reused). */
  object: Plant | null;
  geometry: PlantGeometry;
  stats: PlantGeometry['stats'];
}

/** Grows a recipe and builds its meshes. Grown again only when the normalised recipe changes; the meshes are freed on
 * change and on unmount. Bark: `bark` (loaded textures) or `barkSrc` (the folder your page serves assets/bark from; the
 * recipe's pack is fetched from it, once per page) puts on the scanned bark; the procedural bark shows until it arrives. `meshSrc` (the folder serving assets/mesh) draws a log's shipped model the same way. Place `object` yourself and call `object.update(seconds, wind)` each frame. */
export function usePlant(recipe: RecipeInput, seed?: number, detail?: number, bark?: BarkTextures | null, barkSrc?: string, meshSrc?: string): UsePlant {
  // (an add-on kind: suspend until its chunk is in, see extras.ts)
  suspendForExtras(recipe);
  const key = recipeKey(recipe, seed, detail);
  // (the key is the dependency: a new object with the same contents grows nothing)
  const parsed = useMemo(() => plantRecipe(recipe, seed, detail), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => grow(parsed), [parsed]);
  const [object, setObject] = useState<Plant | null>(null);
  // (meshSrc: a log's shipped model, fetched once from there; the grown fallback shows until it arrives)
  const [mesh, setMesh] = useState<unknown>(undefined);
  useEffect(() => {
    const name = meshRequest(parsed, meshSrc);
    let alive = true;
    setMesh(undefined);
    if (meshSrc && name) loadMesh(meshSrc, name).then((p) => { if (alive && p) setMesh(p); });
    return () => { alive = false; };
  }, [parsed, meshSrc]);
  useEffect(() => {
    const plant = createPlant(geometry, parsed, { bark, mesh });
    setObject(plant);
    let alive = true;
    const pack = barkRequest(parsed.surface.barkPack, bark, barkSrc);
    if (barkSrc && pack) loadBarkPack(barkSrc, pack).then((b) => { if (alive && b) plant.setBark(b); }).catch(() => {});
    return () => { alive = false; plant.dispose(); setObject(null); };
  }, [geometry, parsed, bark, barkSrc, mesh]);
  return { object, geometry, stats: geometry.stats };
}

/** The recipe a hook call grew, for the component's own use. */
export { plantRecipe };
