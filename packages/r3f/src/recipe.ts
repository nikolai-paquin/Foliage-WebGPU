// The pure parts of the wrapper: turning props into a recipe and a recipe into a cache key. No React, no three.js.
import { normalise, type Recipe } from '@foliage/core';
import type { SceneRecipe } from '@foliage/three';

/** What a component takes as a recipe: a parsed recipe.json, or part of one (anything left out takes the default). */
export type RecipeInput = Record<string, unknown> | Recipe;

/** A recipe made whole, with the `seed` and `detail` props laid over it when given. */
export function plantRecipe(input: RecipeInput, seed?: number, detail?: number): Recipe {
  const raw: Record<string, unknown> = { ...input };
  if (seed !== undefined) raw.seed = seed;
  if (detail !== undefined) raw.detail = detail;
  return normalise(raw);
}

/** The cache key of a recipe: its normalised JSON, so the same plant written two ways is grown once. */
export function recipeKey(input: RecipeInput, seed?: number, detail?: number): string {
  return JSON.stringify(plantRecipe(input, seed, detail));
}

/** A scatter of recipes as a scene recipe: `count` plants shared out evenly (the first recipes take the remainder)
 * over a disc of `radius` metres, with no lawn unless asked for. */
export function scatterRecipe(recipes: RecipeInput[], count: number, radius: number, seed: number, ground = false): SceneRecipe {
  const n = Math.max(0, Math.round(count)), k = Math.max(1, recipes.length);
  return {
    version: 1, id: 'scatter', name: 'Scatter', kind: 'scene', seed, radius,
    items: recipes.map((r, i) => ({ plant: { ...r }, count: Math.floor(n / k) + (i < n % k ? 1 : 0) })).filter((it) => it.count > 0),
    ground: ground ? {} : false,
  };
}

/** The push a pointer at `dx`, `dz` metres from a plant's root asks of it: a share of the plant's height, at most
 * half a bend (the stage's own limit). */
export function pushFor(dx: number, dz: number, height: number): [number, number] {
  const h = Math.max(1e-6, height), x = dx / h, z = dz / h, len = Math.hypot(x, z), cap = 0.55;
  return len > cap ? [(x / len) * cap, (z / len) * cap] : [x, z];
}

/** The bark pack a plant should fetch, or null. `bark` (textures the caller loaded) wins over `barkSrc`, and nothing is
 * fetched without a `barkSrc`, a pack named by the recipe, or for a recipe whose pack is 'none'. */
export function barkRequest(pack: string | undefined, bark: unknown, barkSrc: string | undefined): string | null {
  return !bark && barkSrc && pack && pack !== 'none' ? pack : null;
}

/** The mesh a plant should fetch, or null: its recipe's `structure.mesh` ('driftwood/driftwood-root'), only when a
 * `meshSrc` is given and the recipe names one. */
export function meshRequest(recipe: Recipe, meshSrc: string | undefined): string | null {
  const m = (recipe.structure as { mesh?: string }).mesh;
  return meshSrc && m && m !== 'none' ? m : null;
}
