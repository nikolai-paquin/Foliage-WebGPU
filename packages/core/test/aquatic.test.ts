// The aquatic kind (aquatic.ts): every plant in plants/aquatic grows the same twice, within its triangle budget and
// draw calls, standing on the ground; stony coral is still and kelp sways; a left-out field is its default; each form
// and variant grows something.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import '../src/extras';

const DIR = join(__dirname, '../../../plants/aquatic');
// (the first brief's nine; the sea plants T-973 added, with forms of their own, are checked in t973-sea.test.ts)
const FIRST = ['bladderwrack', 'brain-coral', 'bull-kelp', 'giant-kelp', 'sea-fan', 'sea-whip', 'staghorn-coral', 'table-coral', 'water-milfoil'];
const plants = readdirSync(DIR).filter((id) => FIRST.includes(id)).map((id) => JSON.parse(readFileSync(join(DIR, id, 'recipe.json'), 'utf8')) as Recipe);
const base = { version: 1, id: 'a', name: 'A', kind: 'aquatic', seed: 3 };
const st = (r: Recipe) => r.structure as unknown as Record<string, number | string>;

describe('aquatic plants', () => {
  it('has the ten plants of the brief', () => {
    expect(plants.map((p) => p.id).sort()).toEqual(['bladderwrack', 'brain-coral', 'bull-kelp', 'giant-kelp', 'sea-fan', 'sea-whip', 'staghorn-coral', 'table-coral', 'water-milfoil']);
  });
  for (const r of plants) describe(r.id, () => {
    const g = grow(r);
    it('is valid and deterministic', () => {
      expect(validate(r)).toEqual([]);
      const h = grow(r);
      for (const [k, m] of Object.entries(g.parts)) expect(Buffer.from(h.parts[k as 'bark']!.positions.buffer).equals(Buffer.from(m!.positions.buffer))).toBe(true);
    });
    it('keeps to the budgets: 20,000 triangles hard, under 12,500 (kelp) or 9,000, at most 3 draw calls', () => {
      expect(g.stats.triangles).toBeLessThan(20000);
      expect(g.stats.triangles).toBeLessThan(st(r).form === 'kelp' ? 12500 : 9000);
      expect(Object.keys(g.parts).length).toBeLessThanOrEqual(3);
      for (const m of Object.values(g.parts)) for (const v of m!.positions) expect(Number.isFinite(v)).toBe(true);
    });
    it('stands on the ground, about its height tall', () => {
      expect(g.bounds.min[1]).toBeGreaterThan(-0.1);
      const h = g.bounds.max[1] - g.bounds.min[1], H = st(r).height as number;
      // (a sea lettuce's height is its sheets' length: they lie low, well under it)
      expect(h).toBeGreaterThan(st(r).variant === 'lettuce' ? H * 0.2 : H * 0.7);
      expect(h).toBeLessThan(H * 1.25);
    });
    it('sways only if not stony coral', () => {
      const moving = Object.values(g.parts).some((m) => m!.wind.some((w) => w !== 0));
      expect(moving).toBe(st(r).form !== 'coral-branch' && st(r).form !== 'coral-brain');
    });
  });

  it('fills a left-out field with its default, and grows every form and variant', () => {
    expect(grow({ ...base, structure: { form: 'kelp' } } as unknown as Recipe).stats).toEqual(grow({ ...base, structure: { form: 'kelp', variant: 'giant', current: 0.3 } } as unknown as Recipe).stats);
    for (const [form, variant] of [['kelp', 'giant'], ['kelp', 'bull'], ['weed', 'wrack'], ['weed', 'dulse'], ['weed', 'lettuce'], ['weed', 'milfoil'], ['coral-branch', 'giant'], ['coral-brain', 'giant'], ['coral-fan', 'fan'], ['coral-fan', 'whip']]) {
      const r = normalise({ ...base, structure: { form, variant, height: 1, spread: 0.5 } });
      expect(grow(r).stats.triangles, `${form} ${variant}`).toBeGreaterThan(100);
    }
    expect(grow(normalise({ ...base, structure: { form: 'coral-branch', plate: 1, height: 0.5, spread: 1 } })).stats.triangles).toBeGreaterThan(100);
  });

  it('a young plant is shorter, and lower detail has fewer triangles', () => {
    const r = plants.find((p) => p.id === 'giant-kelp')!;
    expect(grow({ ...r, age: 0.3 }).bounds.max[1]).toBeLessThan(grow(r).bounds.max[1]);
    expect(grow({ ...r, detail: 0.3 }).stats.triangles).toBeLessThan(grow(r).stats.triangles);
  });
});
