// T-1021: a tube sponge one colour from foot to lip, its lip paler and its hollow drawn dark (tint 2, surface.leaf);
// giant kelp's surface blades lying flat on the water (their normals near vertical); the four kelps the same twice and
// inside 20,000 triangles at full detail.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { type Recipe } from '../src/recipe';
import '../src/extras';

const read = (id: string) => JSON.parse(readFileSync(join(__dirname, `../../../plants/aquatic/${id}/recipe.json`), 'utf8')) as Recipe;
const tris = (g: ReturnType<typeof grow>) => Object.values(g.parts).reduce((n, p: any) => n + (p ? p.indices.length / 3 : 0), 0);

describe('T-1021 tube sponge and kelp canopy', () => {
  it('tube sponge: body untinted, lip accent, inside in the leaf colour', () => {
    const t = (grow({ ...read('tube-sponge'), detail: 1 }).parts.bark as any).tint as Float32Array;
    let zero = 0, rim = 0, inside = 0;
    for (const v of t) { if (v === 0) zero++; else if (v === 1) rim++; else if (v === 2) inside++; }
    expect(zero).toBeGreaterThan(t.length * 0.4);
    expect(rim).toBeGreaterThan(0);
    expect(inside).toBeGreaterThan(t.length * 0.1);
  });
  it('giant kelp: the canopy blades lie flat', () => {
    for (const d of [1, 0.3]) {
      const r = read('giant-kelp'), H = (r.structure as any).height, l = grow({ ...r, detail: d }).parts.leaves!;
      let n = 0, flat = 0;
      for (let i = 0; i < l.positions.length; i += 3) if (l.positions[i + 1] > H * 0.93) { n++; if (Math.abs(l.normals[i + 1]) > 0.8) flat++; }
      expect(n).toBeGreaterThan(20);
      expect(flat / n).toBeGreaterThan(0.6);
    }
  });
  it('kelps: the same twice, under 20,000 triangles', () => {
    for (const id of ['giant-kelp', 'bull-kelp', 'sugar-kelp', 'oarweed']) {
      const a = grow({ ...read(id), detail: 1 }), b = grow({ ...read(id), detail: 1 });
      expect(Buffer.from(a.parts.leaves!.positions.buffer).equals(Buffer.from(b.parts.leaves!.positions.buffer))).toBe(true);
      expect(tris(a)).toBeLessThanOrEqual(20000);
    }
  });
});
