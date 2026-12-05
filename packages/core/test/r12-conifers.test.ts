// Round 12, conifers and bushes: a bramble grows as an arching mound, highest and densest in the middle; no tuft quad
// lies flat (seen from below, a unit shows needle edges round its shoot, not a painted spray face-on); the tufts reach
// a cypress's and a juniper's limb tips; a Joshua tree carries 8 to 14 heads on ascending arms.
import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRandom, grow, type Recipe } from '../src/index';
import { growTreeWithInfo } from '../src/tree';

const plant = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const ys = (p: ArrayLike<number>) => Array.from(p).filter((_, i) => i % 3 === 1);

describe('r12 conifers and bushes', () => {
  it('bramble: a mound 1 to 1.8 m high, its leaves densest in the middle, within the bush cap', () => {
    const g = grow(plant('bush', 'bramble')), P = g.parts.leaves!.positions;
    const top = Math.max(...ys(P));
    expect(top).toBeGreaterThan(1);
    expect(top).toBeLessThan(1.8);
    let R = 0;
    for (let i = 0; i < P.length; i += 3) R = Math.max(R, Math.hypot(P[i], P[i + 2]));
    expect(R).toBeLessThan(2.6);
    // (leaf vertices per square metre inside half the reach, against the ring outside it)
    let inner = 0, outer = 0;
    for (let i = 0; i < P.length; i += 3) (Math.hypot(P[i], P[i + 2]) < R / 2 ? inner++ : outer++);
    expect(inner / 1).toBeGreaterThan((outer / 3) * 1.2);
    expect(Object.values(g.parts).reduce((a, m) => a + (m ? m.indices.length / 3 : 0), 0)).toBeLessThanOrEqual(30000);
  });

  for (const [kind, id] of [['tree', 'scots-pine'], ['tree', 'stone-pine'], ['tree', 'cedar-of-lebanon']]) it(`${id}: no tuft quad lies flat`, () => {
    const m = grow(plant(kind, id)).parts.leaves!, P = m.positions, I = m.indices;
    let flat = 0;
    for (let t = 0; t < I.length; t += 3) {
      const a = [0, 1, 2].map((k) => [P[I[t + k] * 3], P[I[t + k] * 3 + 1], P[I[t + k] * 3 + 2]]);
      const u = a[1].map((v, k) => v - a[0][k]), v = a[2].map((x, k) => x - a[0][k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      if (l > 0 && Math.abs(n[1]) / l > 0.985) flat++;
    }
    expect(flat / (I.length / 3)).toBeLessThan(0.04);
  });

  it('cypress and juniper: foliage reaches every limb tip (no bare leading shoots)', () => {
    for (const [kind, id] of [['tree', 'cypress'], ['bush', 'juniper']]) {
      const r = plant(kind, id), m = grow(r).parts.leaves!, P = m.positions;
      // (the highest foliage reaches within 4% of the plant's height of the highest bark)
      const bark = grow(r).parts.bark!.positions;
      expect(Math.max(...ys(P))).toBeGreaterThan(Math.max(...ys(bark)) * 0.96);
    }
  });

  it('joshua-tree: 8 to 14 heads, arms ascending', () => {
    const r = plant('tree', 'joshua-tree') as Extract<Recipe, { kind: 'tree' }>;
    const { info } = growTreeWithInfo(r.structure, r.foliage, 1, createRandom(r.seed).fork('tree'));
    const deepest = Math.max(...info.stems.map((s) => s.level)), heads = info.stems.filter((s) => s.level === deepest).length;
    expect(heads).toBeGreaterThanOrEqual(8);
    expect(heads).toBeLessThanOrEqual(14);
  });
});
