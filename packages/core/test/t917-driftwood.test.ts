// T-917, rebuilt in T-918: the driftwood form of the log kind, a distance field meshed by surface nets (driftwood.ts).
// Deterministic; each plant within the log budget (8,000) and near the 4,000 to 7,000 aimed at; one draw (the petals
// part, the solid material's code 14); its faces wound outward; resting on the ground, not in it; its fields (flutes,
// twist, knots, checks, loops) change only the driftwood form, and each of them changes it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import type { PlantGeometry } from '../src/geometry';
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const load = (id: string) => JSON.parse(readFileSync(join(PLANTS, 'log', id, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).map((m) => (m ? Buffer.concat([Buffer.from(m.positions.buffer), Buffer.from(m.normals.buffer), Buffer.from(m.indices.buffer)]).toString('base64') : '')).join('|');
const ys = (g: PlantGeometry) => Array.from(g.parts.petals!.positions.filter((_, i) => i % 3 === 1));
const with_ = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;
const IDS = ['driftwood', 'driftwood-branch', 'driftwood-root', 'driftwood-pile'];

describe('T-917 driftwood', () => {
  for (const id of IDS) {
    it(`${id}: deterministic, within budget, one part, resting on the ground`, () => {
      const r = load(id), g = grow(r);
      expect(bytes(grow(r))).toBe(bytes(g));
      expect(g.stats.triangles).toBeGreaterThan(3000);
      expect(g.stats.triangles).toBeLessThan(8000);
      expect(Object.keys(g.parts)).toEqual(['petals']);
      const m = g.parts.petals!;
      expect(m.tint!.every((t) => Math.round(t * 10) === 14)).toBe(true);
      // (wound outward: the face normal agrees with the field's normal at its corners on nearly every triangle)
      let out = 0;
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => m.indices[t + k] * 3), P = m.positions, N = m.normals;
        const e1 = [0, 1, 2].map((k) => P[b + k] - P[a + k]), e2 = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
        const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        if (f[0] * (N[a] + N[b] + N[c]) + f[1] * (N[a + 1] + N[b + 1] + N[c + 1]) + f[2] * (N[a + 2] + N[b + 2] + N[c + 2]) > 0) out++;
      }
      expect(out / (m.indices.length / 3)).toBeGreaterThan(0.9);
      const y = ys(g), lo = Math.min(...y);
      expect(lo).toBeGreaterThan(-0.01);
      expect(lo).toBeLessThan(0.01);
      // (it touches down at more than one place: vertices within 3 cm of the ground in at least three cells 10 cm apart)
      const p = g.parts.petals!.positions, cells = new Set<string>();
      for (let i = 0; i < p.length; i += 3) if (p[i + 1] < lo + 0.03) cells.add(`${Math.round(p[i] / 0.1)},${Math.round(p[i + 2] / 0.1)}`);
      expect(cells.size).toBeGreaterThanOrEqual(3);
      for (const k of [0, 1, 2]) expect(g.bounds.max[k]).toBeLessThan(2);
    });
  }
  it('each new field changes the driftwood form', () => {
    const r = with_(load('driftwood-branch'), { flutes: 0.5, twist: 0.3, knots: 1, checks: 1, loops: 1 }), base = bytes(grow(r));
    for (const st of [{ flutes: 0.9 }, { twist: 0.8 }, { knots: 4 }, { checks: 3 }, { loops: 0 }]) expect(bytes(grow(with_(r, st)))).not.toBe(base);
  });
  it('the new fields leave the other log forms alone', () => {
    for (const id of ['fallen-log', 'fallen-limb', 'stump']) {
      const r = load(id);
      expect(bytes(grow(with_(r, { flutes: 1, twist: 1, knots: 8, checks: 4, loops: 3 })))).toBe(bytes(grow(r)));
    }
  });
});
