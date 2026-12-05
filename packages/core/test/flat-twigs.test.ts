// structure.flatTwigs: in a leafy crown a one-segment twig is one flat triangle facing out of the crown instead of a
// three-sided spike; the stems are the same, every twig is still built, bare crowns and recipes without it unchanged.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { growTreeWithInfo, SUMMER, type TreePlan } from '../src/tree';
import { createRandom } from '../src/random';

const oak = normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants/tree/oak/recipe.json'), 'utf8')) as Recipe);
const withFlat = (r: Recipe, flatTwigs: number, season = SUMMER) => ({ ...r, season, structure: { ...r.structure, flatTwigs } }) as Recipe;
const info = (r: Recipe) => growTreeWithInfo(r.structure as TreePlan, r.foliage, 1, createRandom(r.seed).fork('tree'), r.season ?? SUMMER).info;
const bytes = (r: Recipe) => Buffer.concat(Object.values(grow(r).parts).flatMap((m) => (m ? [m.positions, m.indices] : [])).map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));

describe('flat twigs', () => {
  it('is a valid whole 0 or 1', () => {
    expect(validate(withFlat(oak, 1))).toEqual([]);
    expect(validate(withFlat(oak, 0.5)).length).toBeGreaterThan(0);
  });

  it('builds the same twigs, each one-segment one in a single triangle', () => {
    const a = info(withFlat(oak, 0)), b = info(withFlat(oak, 1));
    expect(b.stems.length).toBe(a.stems.length);
    for (const l of [3, 4]) {
      expect(b.bark[l][1]).toBe(a.bark[l][1]);
      expect(b.bark[l][0]).toBeLessThan(a.bark[l][0]);
    }
    // (every level-4 sub-twig is one segment: one triangle each)
    expect(b.bark[4][0]).toBe(b.bark[4][1]);
    expect(bytes(withFlat(oak, 1))).toEqual(bytes(withFlat(oak, 1)));
  });

  it('leaves a bare crown and a recipe without it byte-identical', () => {
    expect(bytes(withFlat(oak, 1, 1))).toEqual(bytes(withFlat(oak, 0, 1)));
    const { flatTwigs: _, ...rest } = oak.structure as TreePlan & { flatTwigs?: number };
    expect(bytes({ ...oak, structure: { ...rest, flatTwigs: 0 } } as Recipe)).toEqual(bytes({ ...oak, structure: rest } as Recipe));
  });
});
