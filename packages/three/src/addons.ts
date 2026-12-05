// The add-on hooks: where @foliage/three/extras (extras.ts) puts the materials and scene layers of the add-on kinds
// and features, so the base runtime does not carry them. A plant or scene that needs one that is not loaded fails with
// an Error naming the import to add (see need below); nothing else changes.
import { needsExtras, needsAddOn } from '@foliage/core';
import type { createSolidMaterial, loadRockPack } from './solid';
import type { createSkinMaterial } from './skin';
import type { shoreOf } from './shore';
import type { Water } from './water';
import type { meshFor } from './mesh';
import type { surge, medium, caustics } from './underwater';
import type { createGameBarkMaterial } from './game-detailed-bark';
import type { dressScene } from './dress';

export interface AddOns {
  /** Stone, bare wood and mushrooms (solid.ts): the rock, log and fungus kinds. */
  solid?: typeof createSolidMaterial;
  /** A cactus's or bamboo culm's waxy skin (skin.ts). */
  skin?: typeof createSkinMaterial;
  /** Fallen leaves' lift in the wind (glsl/litter.ts), spliced into the leaf material. */
  litterVertex?: string;
  /** The scanned stone packs (solid.ts): their names, and their loader. */
  rockPacks?: Record<string, unknown>;
  loadRockPack?: typeof loadRockPack;
  /** A scene's pond: its outline (shore.ts) and its water layer (water.ts). */
  shoreOf?: typeof shoreOf;
  Water?: typeof Water;
  /** A recipe's shipped mesh (mesh.ts, T-919), if it names one among the loaded packs: a stand-in for its grown geometry. */
  mesh?: typeof meshFor;
  /** A log's own birch and charred bark (glsl/log-bark.ts, T-934), spliced into its bark shader. */
  logBark?: (f: string, type: string) => string;
  /** Under water (underwater.ts, T-937): kelp's surge in place of the wind, a scene medium's look, the floor's light patches. */
  surge?: typeof surge;
  medium?: typeof medium;
  caustics?: typeof caustics;
  /** The detailed plant's cheap bark for game use (game-detailed-bark.ts, T-962): `barkQuality: 'game'`. */
  gameBark?: typeof createGameBarkMaterial;
  /** A scene item's rocks dressed with sea life by their tide bands (dress.ts, T-984): an item's `dress`. */
  dress?: typeof dressScene;
}
/** Filled by @foliage/three/extras. */
export const addOns: AddOns = {};

/** An add-on hook, or an Error saying `what` needs the add-on import. */
export function need<K extends keyof AddOns>(key: K, what: string): NonNullable<AddOns[K]> {
  const hook = addOns[key];
  if (!hook) throw new Error(needsExtras(what));
  return hook as NonNullable<AddOns[K]>;
}

/** Whether a plant recipe or a scene (its items' recipes, through `resolve`, and its pond) needs the add-on and it is
 * not loaded yet: a page that shows only base kinds then never downloads it. */
export function needsExtrasFor(recipe: unknown, resolve?: (id: string) => unknown): boolean {
  const r = recipe as { kind?: string; water?: unknown; medium?: unknown; items?: { plant: unknown }[] } | null;
  if (!r || typeof r !== 'object') return false;
  if (Array.isArray(r.items)) {
    if (r.water && !addOns.Water || r.medium && !addOns.medium) return true;
    return r.items.some((i) => needsExtrasFor(typeof i.plant === 'string' ? resolve?.(i.plant) : i.plant));
  }
  return needsAddOn(r) || (!!r.kind && ['rock', 'log', 'fungus', 'litter', 'bamboo', 'succulent', 'aquatic'].includes(r.kind) && !addOns.solid);
}
