// The pure parts of <foliage-plant>: reading its attributes and completing its recipe. No DOM and no three.js,
// so they run (and are tested) in Node.
import { normalise, validate, type Recipe } from '@foliage/core';

/** Lighting presets, as the stage knows them (element.ts checks the two lists agree). */
export const LIGHTS = ['studio', 'raking', 'backlit', 'daylight'] as const;
export type Light = (typeof LIGHTS)[number];
export const BACKGROUNDS = ['transparent', 'black'] as const;
export type Background = (typeof BACKGROUNDS)[number];

/** Attributes that change how the plant is shown, not which plant it is. */
export const LIVE_ATTRIBUTES = ['wind', 'light', 'interactive', 'turn', 'background'] as const;
/** Attributes that choose the plant: a change grows it again. */
export const PLANT_ATTRIBUTES = ['recipe', 'src', 'seed', 'detail', 'bark-src', 'mesh-src'] as const;

export interface Settings {
  wind: number;
  light: Light;
  interactive: boolean;
  /** Radians a second the plant turns by itself; 0 (the default) leaves it still. */
  turn: number;
  background: Background;
}
export const DEFAULTS: Settings = { wind: 0.35, light: 'studio', interactive: true, turn: 0, background: 'transparent' };

/** A number in [min, max]; anything else (missing, not a number) is the fallback. Out-of-range values are clamped. */
export function parseNumber(value: string | null | undefined, fallback: number, min: number, max: number): number {
  if (value === null || value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

/** A yes/no attribute: present or empty means yes; "false", "0", "off" and "no" mean no; missing is the fallback. */
export function parseFlag(value: string | null | undefined, fallback: boolean): boolean {
  if (value === null || value === undefined) return fallback;
  return !/^(false|0|off|no)$/i.test(value.trim());
}

/** One of the allowed words (any letter case); anything else is the fallback. */
export function parseChoice<T extends string>(value: string | null | undefined, allowed: readonly T[], fallback: T): T {
  const v = value?.trim().toLowerCase();
  return allowed.find((a) => a === v) ?? fallback;
}

/** A seed: a whole number 0 to 4294967295, or null when the attribute is missing or not one. */
export function parseSeed(value: string | null | undefined): number | null {
  if (value === null || value === undefined || !/^\s*\d+\s*$/.test(value)) return null;
  const n = Number(value);
  return n <= 4294967295 ? n : null;
}

/** A level of detail 0..1, or null when missing or not a number. */
export function parseDetail(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : null;
}

/** Every setting from a function that reads attributes by name. */
export function readSettings(get: (name: string) => string | null): Settings {
  return {
    wind: parseNumber(get('wind'), DEFAULTS.wind, 0, 1),
    light: parseChoice(get('light'), LIGHTS, DEFAULTS.light),
    interactive: parseFlag(get('interactive'), DEFAULTS.interactive),
    turn: parseNumber(get('turn'), DEFAULTS.turn, -2, 2),
    background: parseChoice(get('background'), BACKGROUNDS, DEFAULTS.background),
  };
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Recipe JSON text to a value; objects pass through. The shape is checked later, by completeRecipe. */
export function parseRecipeText(input: unknown): Parsed<unknown> {
  if (typeof input === 'string') {
    try { return { ok: true, value: JSON.parse(input) }; } catch (err) { return { ok: false, error: `The recipe is not valid JSON (${(err as Error).message}).` }; }
  }
  if (input && typeof input === 'object') return { ok: true, value: input };
  return { ok: false, error: 'The recipe is not a JSON object.' };
}

/** The mesh a recipe names (`structure.mesh`, a log's shipped model), or '' for none: what `mesh-src` is asked for. */
export function meshName(recipe: Recipe): string {
  const m = (recipe.structure as { mesh?: string }).mesh;
  return m && m !== 'none' ? m : '';
}

/** A recipe a page author wrote by hand, made whole: a missing version, id, name or seed are filled in (a page needs
 * only `kind` and what differs), the `seed` and `detail` attributes override the recipe's own, the result is
 * checked with core's validate() and filled with every default by normalise(). */
export function completeRecipe(raw: unknown, over: { seed?: number | null; detail?: number | null } = {}): Parsed<Recipe> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'The recipe is not a JSON object.' };
  const r = raw as Record<string, unknown>;
  const merged: Record<string, unknown> = { version: 1, id: 'plant', name: 'Plant', seed: 1, ...r };
  if (over.seed !== null && over.seed !== undefined) merged.seed = over.seed;
  if (over.detail !== null && over.detail !== undefined) merged.detail = over.detail;
  const problems = validate(merged);
  if (problems.length) return { ok: false, error: problems.slice(0, 3).join(' ') };
  return { ok: true, value: normalise(merged) };
}
