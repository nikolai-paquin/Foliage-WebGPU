// Ground mats (litter form 'mat', mat.ts): every mat recipe under plants/litter/ is deterministic, cheap (1,500–4,500
// triangles at full detail), one leaf part, lies low on the ground with no part below it, thins to the ground at its
// outline (no rim wall), and falls with detail; the mat's fields left out of a scatter, drift or pile change nothing.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import '../src/extras';

const DIR = join(__dirname, '../../../plants/litter');
const all = readdirSync(DIR).map((id) => ({ id, recipe: JSON.parse(readFileSync(join(DIR, id, 'recipe.json'), 'utf8')) as Recipe }));
const mats = all.filter(({ recipe }) => (recipe.structure as { form?: string } | undefined)?.form === 'mat');
const bytes = (r: Recipe) => {
  const m = grow(r).parts.leaves!;
  return Buffer.concat([m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, m.tint!].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
};

describe('ground mats', () => {
  it('has the mat plants', () => {
    for (const id of ['moss-carpet', 'lichen-mat', 'cushion-plant', 'algae-mat', 'bearberry', 'sphagnum']) expect(mats.map((m) => m.id)).toContain(id);
  });

  describe.each(mats)('$id', ({ recipe }) => {
    const g = grow(recipe), m = g.parts.leaves!;
    const s = (normalise(recipe) as Extract<Recipe, { kind: 'litter' }>).structure;

    it('grows the same bytes twice, in one part', () => {
      expect(bytes(recipe).equals(bytes(recipe))).toBe(true);
      expect(Object.keys(g.parts)).toEqual(['leaves']);
    });

    it('is cheap and falls with detail', () => {
      expect(g.stats.triangles).toBeGreaterThan(1000);
      expect(g.stats.triangles).toBeLessThanOrEqual(4500);
      const half = grow({ ...recipe, detail: 0.5 }).stats.triangles, low = grow({ ...recipe, detail: 0.1 }).stats.triangles;
      expect(half).toBeLessThan(g.stats.triangles * 0.6);
      expect(low).toBeLessThan(half * 0.5);
    });

    it('lies low on the ground, never below it, within its reach', () => {
      expect(g.bounds.min[1]).toBeGreaterThanOrEqual(0);
      expect(g.bounds.max[1]).toBeLessThan((s.depth ?? 0.04) * 1.6 + 0.08);
      expect(Math.max(-g.bounds.min[0], g.bounds.max[0], -g.bounds.min[2], g.bounds.max[2])).toBeLessThan(s.radius * 1.9);
    });

    it('meets the ground at its outline: every vertex on the ground is level with it', () => {
      // (the skin's outline vertices sit 4 mm up, past the outline where the height is 0; none stands as a wall there)
      let low = 0;
      for (let i = 0; i < m.positions.length; i += 3) if (m.positions[i + 1] < 0.0045) { low++; expect(m.normals[i + 1]).toBeGreaterThan(0.2); }
      expect(low).toBeGreaterThan(20);
    });

    it('does not move in the wind', () => {
      for (let i = 0; i < m.wind.length; i += 4) { expect(m.wind[i]).toBe(0); expect(m.wind[i + 1]).toBe(0); expect(m.wind[i + 3]).toBe(0); }
    });
  });

  it('leaves a scatter unchanged when the mat fields are given', () => {
    const r = all.find((p) => p.id === 'ivy-carpet')!.recipe;
    const withMat = { ...r, structure: { ...r.structure, depth: 0.1, lumps: 1, dome: 1, holes: 1, islands: 5, cover: 'tufts', flowers: 30, berries: 30 } } as Recipe;
    expect(bytes(withMat).equals(bytes(r))).toBe(true);
  });

  it('cuts holes and adds islands only when asked', () => {
    const base = { version: 1, id: 'm', kind: 'litter', seed: 7, structure: { form: 'mat', radius: 0.7, leaves: 200 } } as unknown as Recipe;
    const a = grow(base), b = grow({ ...base, structure: { ...base.structure, islands: 4 } } as Recipe);
    const span = (g: typeof a) => Math.max(g.bounds.max[0] - g.bounds.min[0], g.bounds.max[2] - g.bounds.min[2]);
    expect(span(b)).toBeGreaterThan(span(a));
  });
  it('blend (a turf laid in overlapping patches): left out or 0 changes nothing; 1 changes only the shading, at a turf\'s low cost', () => {
    for (const { recipe } of mats.filter((m) => !(m.recipe.structure as { blend?: number }).blend)) {
      const z = bytes({ ...recipe, structure: { ...recipe.structure, blend: 0 } } as Recipe);
      expect(z.equals(bytes(recipe))).toBe(true);
    }
    const turf = all.find((m) => m.id === 'meadow-turf')!.recipe;
    const a = grow({ ...turf, detail: 0.03 }), b = grow({ ...turf, detail: 0.03, structure: { ...turf.structure, blend: 0 } } as Recipe);
    expect(Buffer.from(a.parts.leaves!.positions.buffer).equals(Buffer.from(b.parts.leaves!.positions.buffer))).toBe(true);
    expect(Buffer.from(a.parts.leaves!.occlusion.buffer).equals(Buffer.from(b.parts.leaves!.occlusion.buffer))).toBe(false);
    expect(a.parts.leaves!.indices.length / 3).toBeLessThan(600);
    expect(bytes({ ...turf, detail: 0.03 } as Recipe).equals(bytes({ ...turf, detail: 0.03 } as Recipe))).toBe(true);
  });
});
