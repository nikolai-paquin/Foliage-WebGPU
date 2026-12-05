// Near-field needle shoots (foliage.needleShoots): real needle triangles on the crown's outer shoots at detail 0.6
// and up, mapped onto the swatch cell NEEDLE_CELL; off below that (so scenes, at 0.12 to 0.25, carry none), off by
// default, deterministic, and within the tree's budget.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, hasNeedleShoots, LEAF_ATLAS_GRID, NEEDLE_CELL, validate, type Recipe } from '../src/index';

const plant = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
// (the leaf triangles whose first corner lies in the swatch cell)
const nearTriangles = (r: Recipe) => {
  const L = grow(r).parts.leaves!, c = 1 / LEAF_ATLAS_GRID;
  let n = 0;
  for (let t = 0; t < L.indices.length; t += 3) {
    const v = L.indices[t], u = L.uvs[v * 2], w = L.uvs[v * 2 + 1];
    if (u > NEEDLE_CELL[0] * c && u < (NEEDLE_CELL[0] + 1) * c && w > NEEDLE_CELL[1] * c && w < (NEEDLE_CELL[1] + 1) * c) n++;
  }
  return n;
};

// (the conifers now grow tufts, foliage.tufts, and leave the near-field needles off; the field is tested on them as
// they were, the needle cards with near-field shoots)
const asBefore = (r: Recipe, needleShoots: number, needleLength: number) => ({ ...r, foliage: { ...r.foliage, tufts: 0, needleShoots, needleLength } }) as Recipe;
describe('near-field needle shoots', () => {
  const spruce = asBefore(plant('tree', 'conifer'), 0.5, 0.05);
  it('the field validates and is on for the conifers that ask for it', () => {
    expect(validate(spruce)).toEqual([]);
    expect(hasNeedleShoots(spruce.foliage as never)).toBe(true);
    expect(hasNeedleShoots({ leafShape: 'ovate', needleShoots: 1 })).toBe(false);
    expect(hasNeedleShoots({ leafShape: 'scale', needleShoots: 1 })).toBe(false); // (scale fans stay cards)
  });
  it('builds needles at full detail, none at 0.5 or at scene details', () => {
    expect(nearTriangles(spruce)).toBeGreaterThan(2000);
    for (const detail of [0.5, 0.25, 0.12]) expect(nearTriangles({ ...spruce, detail })).toBe(0);
  });
  it('keeps them within a third of the tree budget, and the tree within its cap', () => {
    for (const id of ['conifer', 'scots-pine', 'stone-pine', 'cedar-of-lebanon', 'larch', 'redwood']) {
      const r = asBefore(plant('tree', id), 0.25, 0), g = grow(r);
      expect(nearTriangles(r)).toBeLessThanOrEqual(24500);
      // (the cap holds for this combination too; the recipes as they ship, with tufts, are tested in tufts.test.ts)
      expect(g.stats.triangles).toBeLessThanOrEqual(70000);
    }
  });
  it('is deterministic and changes nothing when off', () => {
    const a = grow(spruce).parts.leaves!, b = grow(spruce).parts.leaves!;
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    const off = { ...spruce, foliage: { ...spruce.foliage, needleShoots: 0 } };
    expect(nearTriangles(off)).toBe(0);
  });
  it('young-pine: a small tree of whorled branches with needle brushes, under the young plants cap', () => {
    const r = asBefore(plant('tree', 'young-pine'), 1, 0.09), g = grow(r);
    expect(g.bounds.max[1]).toBeGreaterThan(3);
    expect(g.stats.triangles).toBeLessThanOrEqual(6000);
    expect(nearTriangles(r)).toBeGreaterThan(500);
  });
});
