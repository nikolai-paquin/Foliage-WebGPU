// T-955: the leaf far form, growGameLeaf at a far budget with a larger leaf scale and a cover aim under the detailed
// plant's. Its budget holds, it is deterministic, the scale stays within its own ceiling, the cover aim lowers the
// measured cover by about what it asks, and without the new options the leaf form is byte-identical to before.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import '../src/extras';
import { growGameLeaf } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (kind: string, id: string) => normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => v === b[i]);

describe('leaf far form (T-955)', () => {
  it.each([['tree', 'ancient-oak'], ['tree', 'weeping-spruce'], ['tree', 'copper-beech'], ['tree', 'norway-spruce']] as const)('%s %s', (kind, id) => {
    const r = recipe(kind, id), full = grow({ ...r, detail: 1 });
    for (const budget of [2000, 3000]) {
      const o = { budget, from: full, maxScale: 4, coverAim: 0.93 }, a = growGameLeaf(r, o), b = growGameLeaf(r, o);
      expect(a.stats.triangles).toBeLessThanOrEqual(budget);
      expect(same(a.parts.leaves!.positions, b.parts.leaves!.positions)).toBe(true);
      expect(same(a.parts.bark!.positions, b.parts.bark!.positions)).toBe(true);
      // (the measured cover against the detailed plant's, which a run aiming at 1 reports as its target)
      const L = a.leafForm.leaves!, full1 = growGameLeaf(r, { ...o, coverAim: 1 }).leafForm.leaves!;
      expect(L.scale).toBeLessThanOrEqual(4);
      expect(L.cover[1] / full1.cover[0]).toBeGreaterThan(0.88);
      expect(L.cover[1] / full1.cover[0]).toBeLessThan(0.98);
    }
    // (the options left out: the form as before, scale at most 3 and cover aimed at the detailed plant's)
    const p = growGameLeaf(r, { budget: 12000, from: full }), q = growGameLeaf(r, { budget: 12000, from: full, maxScale: 3, coverAim: 1 });
    expect(same(p.parts.leaves!.positions, q.parts.leaves!.positions)).toBe(true);
  }, 60000);

  // (a budget below the wood's lowest detail: the lowest detail, not the full bark; linden's far at 2,000 was 15,604
  // triangles of bark and no leaves before T-955)
  it('takes the lowest wood when none fits', () => {
    const r = recipe('tree', 'linden'), g = growGameLeaf(r, { budget: 2000, maxScale: 4, coverAim: 0.93 });
    expect(g.stats.triangles).toBeLessThanOrEqual(2000);
    expect(g.leafForm.wood.detail).toBe(0.05);
    expect(g.leafForm.leaves!.kept).toBeGreaterThan(1000);
  }, 60000);
});
