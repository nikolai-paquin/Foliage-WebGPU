// Cheap bark: ring sides by on-screen thickness, rings along by Douglas-Peucker simplification, one-segment twigs as
// three-sided spikes, and twigs deep in a leafy crown left out. Bare trees keep every twig; leafy ones spend at most
// 30% of their triangles on bark; the same recipe still gives the same bytes.
import { describe, expect, it } from 'vitest';
// (the root-net trees, maple, plane, linden, chestnut, ancient oak, grow their root net from the add-on: T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import { growTreeWithInfo, SUMMER, type TreePlan } from '../src/tree';
import { createRandom } from '../src/random';

const load = (id: string) => normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants/tree', id, 'recipe.json'), 'utf8')) as Recipe);
const info = (id: string, detail = 1) => {
  const r = load(id);
  if (r.kind !== 'tree') throw new Error('not a tree');
  return { r, ...growTreeWithInfo(r.structure as TreePlan, r.foliage, detail, createRandom(r.seed).fork('tree'), r.season ?? SUMMER) };
};

describe('cheap bark', () => {
  it('sets ring sides by thickness: the trunk by its girth, finer orders fewer, every twig three', () => {
    const { info: i } = info('oak');
    for (const s of i.stems) {
      if (s.level === 0) expect(s.radial).toBeGreaterThanOrEqual(12);
      else if (s.level === 2) expect(s.radial).toBeLessThanOrEqual(4);
      else if (s.level >= 3) expect(s.radial).toBe(3);
    }
    // (side branches, the costliest order before, average under four length segments)
    expect(i.bark[2][3] / i.bark[2][1]).toBeLessThan(4);
  });

  for (const id of ['oak-winter', 'winter-beech', 'dead-snag']) {
    it(`${id}: a bare tree draws every one of its stems, so no twig is lost from its tracery`, () => {
      const { info: i } = info(id);
      const byLevel: number[] = [];
      for (const s of i.stems) byLevel[s.level] = (byLevel[s.level] ?? 0) + 1;
      byLevel.forEach((n, l) => expect(i.bark[l]?.[1], `level ${l}`).toBe(n));
    });
  }

  it('leaves at most a sliver of a leafy crown\'s twigs out (the deep core only)', () => {
    const { info: i } = info('oak');
    const all = i.stems.filter((s) => s.level >= 3).length, drawn = i.bark.slice(3).reduce((a, b) => a + (b?.[1] ?? 0), 0);
    expect(drawn / all).toBeGreaterThan(0.75);
    expect(drawn).toBeLessThanOrEqual(all);
  });

  for (const id of ['beech', 'poplar', 'aspen', 'birch', 'elm', 'oak', 'great-oak', 'ginkgo', 'maple-autumn', 'kapok']) {
    it(`${id}: bark is at most 30% of the triangles at full detail`, () => {
      const g = grow(load(id));
      expect(g.parts.bark!.indices.length / 3 / g.stats.triangles).toBeLessThanOrEqual(0.3);
    });
  }

  it('is deterministic: the same recipe twice gives the same bark bytes, at full and lower detail', () => {
    for (const id of ['oak-winter', 'beech']) for (const detail of [1, 0.5, 0.1]) {
      const a = grow({ ...load(id), detail }).parts.bark!, b = grow({ ...load(id), detail }).parts.bark!;
      expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
      expect(Buffer.from(a.indices.buffer).equals(Buffer.from(b.indices.buffer))).toBe(true);
    }
  });
});
