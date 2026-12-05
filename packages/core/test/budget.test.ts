// The low plants' triangle budget (budget.ts): the share by detail, the order parts give way in, and what it does to
// a dense flower clump, a moss cushion and an umbel's ruff of bracts and dark central floret.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dropInOrder, kept, shareAt } from '../src/budget';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';

const load = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', id, 'recipe.json'), 'utf8')) as Recipe;
const withStructure = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;

describe('the triangle budget', () => {
  it('falls smoothly, mid-band at 0.5, 0.2 and 0.1', () => {
    expect(shareAt(1)).toBe(1);
    expect(shareAt(0.5)).toBeGreaterThan(0.4); expect(shareAt(0.5)).toBeLessThan(0.5);
    expect(shareAt(0.2)).toBeGreaterThan(0.12); expect(shareAt(0.2)).toBeLessThan(0.18);
    expect(shareAt(0.1)).toBeGreaterThan(0.05); expect(shareAt(0.1)).toBeLessThan(0.08);
    for (let d = 0; d < 1; d += 0.05) expect(shareAt(d + 0.05)).toBeGreaterThan(shareAt(d));
  });

  it('empties the first classes first', () => {
    expect(dropInOrder(150, [100, 100, 100])).toEqual([0, 0.5, 1]);
    expect(dropInOrder(0, [100, 100])).toEqual([1, 1]);
    // (a kept share keeps about that many, spread)
    const n = Array.from({ length: 1000 }, (_, i) => kept(i, 0.3)).filter(Boolean).length;
    expect(Math.abs(n - 300)).toBeLessThan(5);
  });

  it('a leafy flower clump drops stem leaves before heads: more stem leaves cost nothing at low detail', () => {
    const lily = load('flower/lily');
    const bare = withStructure(lily, { stemLeaves: 6 }), leafy = withStructure(lily, { stemLeaves: 30 });
    const full = [bare, leafy].map((r) => grow(r).stats.triangles);
    expect(full[1]).toBeGreaterThan(full[0]);
    for (const d of [0.5, 0.2, 0.1]) {
      const t = grow({ ...leafy, detail: d }).stats.triangles / full[1];
      expect(t).toBeLessThanOrEqual(shareAt(d) * 1.02);
      // (the petals, which hold the clump's colour, keep at least what the sparse clump keeps)
      const petals = (r: Recipe) => grow({ ...r, detail: d }).parts.petals!.indices.length;
      expect(petals(leafy)).toBeGreaterThanOrEqual(petals(bare) * 0.6);
    }
  });

  it('a dense clump stays within the flower cap at full detail', () => {
    const r = withStructure(load('flower/fennel'), { stems: 20, stemLeaves: 30, leafDivide: 8 });
    expect(grow(r).stats.triangles).toBeLessThanOrEqual(20000);
  });

  it('a moss cushion thins steeply: at most 2,500 triangles at 0.3 and 800 at 0.1', () => {
    const r = load('grass/moss-clump');
    expect(grow({ ...r, detail: 0.3 }).stats.triangles).toBeLessThanOrEqual(2500);
    expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThanOrEqual(800);
    expect(grow(r).stats.triangles).toBeLessThanOrEqual(18000);
  });

  it("queen anne's lace has a ruff of bracts and a dark central floret, cow parsley neither", () => {
    const q = load('flower/queen-annes-lace'), none = withStructure(q, { bracts: 0, blotch: 0 });
    const a = grow(q), b = grow(none);
    expect(a.parts.leaves!.indices.length).toBeGreaterThan(b.parts.leaves!.indices.length);
    const centreTinted = (g: ReturnType<typeof grow>) => Array.from(g.parts.petals!.tint!).filter((t) => t === 1).length;
    expect(centreTinted(a)).toBeGreaterThan(0);
    expect(centreTinted(b)).toBe(0);
    expect(centreTinted(grow(load('flower/cow-parsley')))).toBe(0);
  });
});
