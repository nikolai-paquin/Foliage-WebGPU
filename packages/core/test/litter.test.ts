// Every leaf litter recipe under plants/litter/: valid, deterministic, within the kind's cap (a pile within 12,000),
// cheaper yet still a carpet at the lower details a scene uses, lying low (a pile heaped), with a tint per leaf, wind
// weights only where leaves are loose, and occlusion filled.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { LITTER_TRIANGLES } from '../src/litter';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const DIR = join(__dirname, '../../../plants/litter');
const recipes = readdirSync(DIR).map((id) => ({ id, recipe: JSON.parse(readFileSync(join(DIR, id, 'recipe.json'), 'utf8')) as Recipe }));
const leavesOf = (r: Recipe) => grow(r).parts.leaves!;
const bytes = (r: Recipe) => { const m = leavesOf(r); return Buffer.concat([m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, m.tint!].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))); };

describe.each(recipes)('litter $id', ({ recipe }) => {
  const g = grow(recipe), m = g.parts.leaves!;
  const tris = (d: number) => grow({ ...recipe, detail: d }).stats.triangles;

  it('is valid, small and grows the same bytes twice', () => {
    expect(validate(recipe)).toEqual([]);
    expect(JSON.stringify(recipe).length).toBeLessThan(2048);
    expect(bytes(recipe).equals(bytes(recipe))).toBe(true);
    expect(Object.keys(g.parts)).toEqual(['leaves']);
  });

  it('keeps within the cap and scales down with detail', () => {
    const pile = (normalise(recipe) as Extract<Recipe, { kind: 'litter' }>).structure.form === 'pile';
    expect(g.stats.triangles).toBeLessThanOrEqual(pile ? 12000 : LITTER_TRIANGLES);
    const mid = tris(0.4), low = tris(0.1);
    expect(mid).toBeLessThan(g.stats.triangles * 0.6);
    expect(low).toBeLessThan(mid * 0.5);
    expect(low).toBeGreaterThan(30);
  });

  it('lies on the ground within its radius (a pile heaped)', () => {
    const s = (normalise(recipe) as Extract<Recipe, { kind: 'litter' }>).structure;
    const R = s.radius * 1.6 + 0.2;
    expect(g.bounds.min[1]).toBeGreaterThanOrEqual(-0.05);
    expect(Math.max(-g.bounds.min[0], g.bounds.max[0], -g.bounds.min[2], g.bounds.max[2])).toBeLessThan(R);
    if (s.form === 'pile') expect(g.bounds.max[1]).toBeGreaterThan(s.height * 0.7);
    else expect(g.bounds.max[1]).toBeLessThan(0.25);
  });

  it('has a tint per leaf, occlusion, and wind only on loose leaves', () => {
    expect(m.tint!.length).toBe(m.positions.length / 3);
    for (let i = 0; i < m.occlusion.length; i++) expect(m.occlusion[i]).toBeGreaterThan(0.2);
    for (let i = 0; i < m.wind.length; i += 4) {
      expect(m.wind[i]).toBe(0);
      if (m.wind[i + 1] === 0) expect(m.wind[i + 3]).toBe(0);
    }
  });
});
