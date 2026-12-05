// The succulent generator's own fields: prickly-pear pads that never cut through each other, spines that thin out
// with detail, tubercles, flower stalks and rosette offsets, every new field validated within its range.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import '../src/extras';

const load = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/succulent', id, 'recipe.json'), 'utf8')) as Recipe;
const tris = (r: Recipe, part: 'bark' | 'petals', detail = 1) => (grow({ ...r, detail }).parts[part]?.indices.length ?? 0) / 3;
type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

describe('succulent fields', () => {
  it('rejects new fields out of range', () => {
    const r = load('saguaro');
    for (const [k, v] of [['spineCount', 0], ['spineSpread', 2], ['spineCurve', -1], ['glochids', 3], ['wool', 2], ['tubercles', 2], ['spoon', -0.5], ['spots', 2], ['stalk', 9]] as const)
      expect(validate({ ...r, structure: { ...r.structure, [k]: v } } as Recipe).length, k).toBeGreaterThan(0);
  });

  it('lays prickly-pear pads that do not cut through each other', () => {
    for (const seed of [63, 1, 2, 3, 4]) {
      // (the pads' own vertices: the skin's with tint 0, spines and felt marked 2 or more)
      const g = grow({ ...load('prickly-pear'), seed, detail: 1 }), b = g.parts.bark!, p = b.positions.filter((_, k) => b.tint![Math.floor(k / 3)] < 1.5);
      // (each pad is one loft of 8 rings of 16 sides plus its two end points; the middle ring's rim and face
      // vertices give its plane)
      const rows = 8, sides = 16, per = rows * (sides + 1) + 2, n = p.length / 3 / per, at = (k: number): V => [p[3 * k], p[3 * k + 1], p[3 * k + 2]];
      expect(Number.isInteger(n) && n >= 3).toBe(true);
      const pads = Array.from({ length: n }, (_, j) => {
        const m = j * per + 4 * (sides + 1), r0 = at(m), r1 = at(m + sides / 2), f = at(m + sides / 4);
        const c: V = [(r0[0] + r1[0]) / 2, (r0[1] + r1[1]) / 2, (r0[2] + r1[2]) / 2];
        return { c, side: unit(sub(r1, r0)), w: Math.hypot(...sub(r1, r0)) / 2, face: unit(sub(f, c)), th: Math.hypot(...sub(f, c)) };
      });
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) {
        const P = pads[j];
        let inside = 0;
        // (the other pad's middle rings only: a pad's foot is sunk into its parent's rim on purpose)
        for (let k = i * per + 3 * (sides + 1); k < i * per + 6 * (sides + 1); k++) {
          const v = sub(at(k), P.c), x = dot(v, P.side), z = dot(v, P.face), y = Math.hypot(...sub(v, [P.side[0] * x + P.face[0] * z, P.side[1] * x + P.face[1] * z, P.side[2] * x + P.face[2] * z]));
          if (Math.abs(z) < P.th * 0.8 && Math.abs(x) < P.w * 0.7 && y < P.w * 0.7) inside++;
        }
        expect(inside, `seed ${seed}: pad ${i} in pad ${j}`).toBe(0);
      }
    }
  });

  it('thins the spines out with detail, and drops them at the lowest', () => {
    for (const id of ['saguaro', 'organ-pipe', 'barrel-cactus', 'flowering-cactus', 'prickly-pear']) {
      // (spine and felt vertices are the skin's with a tint of 2 or more)
      const r = load(id), spines = (d: number) => grow({ ...r, detail: d }).parts.bark!.tint!.filter((t) => t >= 1.5).length;
      expect(spines(0.4), id).toBeLessThan(spines(1));
      expect(spines(0.4), id).toBeGreaterThan(0);
      expect(spines(0.1), id).toBe(0);
    }
  });

  it('keeps the spines within their budget however many per areole, and tubercles change the skin', () => {
    const r = load('barrel-cactus'), s = r.structure as unknown as Record<string, unknown>;
    expect(tris({ ...r, structure: { ...s, spineCount: 30, glochids: 1, spines: 1 } } as Recipe, 'bark')).toBeLessThan(18000);
    const t = grow({ ...r, structure: { ...s, tubercles: 1 } } as Recipe), b = grow(r);
    expect(t.parts.bark!.positions.slice(0, 3000)).not.toEqual(b.parts.bark!.positions.slice(0, 3000));
    expect(t.stats.triangles).toBeLessThanOrEqual(20000);
  });

  it('raises an aloe flower stalk well above its leaves, and packs echeveria offsets close round the mother', () => {
    const a = load('aloe'), plain = grow({ ...a, structure: { ...a.structure, stalk: 0 } } as Recipe), tall = grow(a);
    expect(tall.bounds.max[1]).toBeGreaterThan(plain.bounds.max[1] * 1.4);
    const e = grow(load('echeveria-cluster'));
    expect(Math.max(e.bounds.max[0] - e.bounds.min[0], e.bounds.max[2] - e.bounds.min[2])).toBeLessThan(0.07 * 9);
  });
});
