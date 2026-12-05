// The vine kind (vine-kind.ts): climbers on an invisible support of their own. Every plant in plants/vine/ grows
// within the kind's budget, twice to the same bytes, inside the box its structure asks for; a wall patch keeps
// nothing behind its wall; a vine with no epiphytes entry is bare stems; the five forms all grow.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaults, grow, normalise, validate, type PlantGeometry, type Recipe } from '../src/index';
import { useExtras } from '../src/extras';

useExtras();
const DIR = join(__dirname, '../../../plants/vine');
const plants = readdirSync(DIR).map((id) => JSON.parse(readFileSync(join(DIR, id, 'recipe.json'), 'utf8')) as Recipe);
const bytes = (g: PlantGeometry) => Buffer.concat(Object.values(g.parts).filter(Boolean).flatMap((m) => [m!.positions, m!.normals, m!.uvs, m!.wind, m!.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));

describe('the vine kind', () => {
  it('has a valid default, which grows bare stems only', () => {
    const r = defaults('vine');
    expect(validate(r)).toEqual([]);
    const g = grow(r);
    expect(g.parts.bark?.indices.length).toBeGreaterThan(0);
    expect(g.parts.leaves).toBeUndefined();
  });

  it('accepts an epiphytes entry as its climber, and grows every form', () => {
    for (const form of ['curtain', 'patch', 'drape', 'runner', 'trellis'] as const) {
      const r = { ...defaults('vine'), structure: { ...defaults('vine').structure, form, posts: 2, fruit: 2 }, epiphytes: [{ type: 'ivy', amount: 0.5, height: 2, seed: 1 }] } as Recipe;
      expect(validate(r), form).toEqual([]);
      const g = grow(r);
      expect(g.stats.triangles, form).toBeGreaterThan(100);
      expect(g.parts.leaves, form).toBeDefined();
    }
  });

  for (const r of plants) {
    describe(r.id, () => {
      it('is valid, under 2 KB, and within 20,000 triangles and 3 parts', () => {
        expect(validate(r)).toEqual([]);
        expect(JSON.stringify(r).length).toBeLessThan(2048);
        const g = grow(r);
        expect(g.stats.triangles).toBeLessThanOrEqual(20000);
        expect(Object.values(g.parts).filter(Boolean).length).toBeLessThanOrEqual(3);
      });

      it('grows byte-identical geometry twice', () => {
        expect(bytes(grow(r)).equals(bytes(grow(r)))).toBe(true);
      });

      it('stays in the box its structure asks for', () => {
        const s = normalise(r).structure as unknown as { form: string; width: number; height: number; heightB: number; spread: number };
        const { min, max } = grow(r).bounds;
        expect(min[1]).toBeGreaterThan(-0.1);
        if (s.form === 'runner') {
          expect(Math.max(-min[0], max[0], -min[2], max[2])).toBeLessThan(s.spread * 1.6 + 0.5);
          return;
        }
        expect(Math.max(-min[0], max[0])).toBeLessThan(s.width / 2 + 0.6);
        expect(max[1]).toBeLessThan(Math.max(s.height, s.form === 'drape' ? s.heightB : 0) + 0.5);
        if (s.form === 'patch') expect(min[2]).toBeGreaterThanOrEqual(0);
      });
    });
  }
});
