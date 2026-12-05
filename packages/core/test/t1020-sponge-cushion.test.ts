// T-1020, an encrusting sponge as a lobed cushion (aquatic.ts cushion, structure.lobes): the same twice; its triangles
// by detail (16 points round and three rings at the least); a low mat, its skirt under the rock and its top 1-3 cm up;
// the outline lobed (its radius varies round it); a recipe without lobes grows the older sheet, so the cold shore's
// dressing, which asks for lobes 0, is as before.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { type Recipe } from '../src/recipe';
import { TIDE_PLANTS } from '../src/tide';
import '../src/extras';

const sponge = JSON.parse(readFileSync(join(__dirname, '../../../plants/aquatic/encrusting-sponge/recipe.json'), 'utf8')) as Recipe;
const at = (d: number, lobes?: number) => grow({ ...sponge, detail: d, structure: { ...sponge.structure, ...(lobes === undefined ? {} : { lobes }) } } as Recipe);

describe('T-1020 encrusting sponge cushion', () => {
  it('is the same twice', () => {
    const a = at(0.2).parts.bark!, b = at(0.2).parts.bark!;
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    expect(Array.from(a.indices)).toEqual(Array.from(b.indices));
  });
  it('costs S (1 + 2M) triangles: 140 at 0.1, 261 at 0.2, 1,088 at full detail', () => {
    expect(at(0.1).stats.triangles).toBe(140);
    expect(at(0.2).stats.triangles).toBe(261);
    expect(at(1).stats.triangles).toBe(1088);
  });
  it('is a low mat: its top 1-3 cm up, its skirt below the rock, as wide as its spread', () => {
    const g = at(0.2);
    expect(g.bounds.max[1]).toBeGreaterThan(0.01);
    expect(g.bounds.max[1]).toBeLessThan(0.03);
    expect(g.bounds.min[1]).toBeLessThan(0);
    const w = g.bounds.max[0] - g.bounds.min[0];
    expect(w).toBeGreaterThan(0.15);
    expect(w).toBeLessThan(0.36);
  });
  it('has a lobed margin: its rim radius varies by more than a quarter round it', () => {
    const m = at(1).parts.bark!, P = m.positions, n = P.length / 3, S = 64, r: number[] = [];
    // (the margin ring: the S vertices before the skirt's S, the last ones laid)
    for (let v = n - 2 * S; v < n - S; v++) r.push(Math.hypot(P[v * 3], P[v * 3 + 2]));
    expect((Math.max(...r) - Math.min(...r)) / Math.max(...r)).toBeGreaterThan(0.25);
  });
  it('without lobes grows the older sheet, as the cold dressing asks', () => {
    expect(at(0.1, 0).stats.triangles).toBe(174);
    const cold = TIDE_PLANTS.cold.find((p) => p.id === 'encrusting-sponge')!;
    expect((cold.over?.structure as { lobes?: number }).lobes).toBe(0);
  });
});
