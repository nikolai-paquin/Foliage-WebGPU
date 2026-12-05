import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow } from '@foliage/core';
import { barkAttributes } from '../src/bark';

// T-875: a tree limb's bark cells round at its foot (2πR / K, K = round(2π girth / cell)) are about as wide as its
// parent's where the collar meets it, so the limb's bark is not printed coarser or finer than the trunk's at the joint.
describe('limb bark scale at the joint', () => {
  it('matches the parent cell width at the joint on most scaffold limbs', () => {
    const r = JSON.parse(readFileSync(new URL('../../../plants/tree/oak/recipe.json', import.meta.url), 'utf8'));
    const m = grow(r).parts.bark!, j = m.joint!, at = barkAttributes(m.positions, m.uvs, j), cs = r.surface.barkScale as number, n = m.uvs.length / 2;
    const K = (g: number) => Math.max(1, Math.round((2 * Math.PI * g) / cs)), cell = (k: number) => (2 * Math.PI * at.bark[k * 4]) / K(at.bark[k * 4 + 3]);
    const P = (k: number) => [m.positions[k * 3], m.positions[k * 3 + 1], m.positions[k * 3 + 2]];
    const ratios: number[] = [];
    for (let k = 1; k < n; k++) {
      // (a flagged collar's last vertex before its limb's own rings: the limb's foot is the next vertex)
      if (!(j[(k - 1) * 4 + 3] % 1 === 0.5 && j[k * 4 + 3] === 0) || at.bark[k * 4 + 3] < 0.08) continue;
      // (the parent's vertex nearest the collar's first one, on the parent's own stem: same random)
      let c0 = k - 1;
      while (c0 > 0 && j[(c0 - 1) * 4 + 3] % 1 === 0.5) c0--;
      const p0 = Math.floor(j[c0 * 4 + 3]) - 1, rnd = at.bark[p0 * 4 + 2], q = P(c0);
      let best = Infinity, bi = -1;
      for (let x = p0; x < n && at.bark[x * 4 + 2] === rnd; x++) { const d = Math.hypot(...P(x).map((v, i) => v - q[i])); if (d < best) { best = d; bi = x; } }
      if (bi >= 0 && at.bark[bi * 4] > 0) ratios.push(cell(k) / cell(bi));
    }
    ratios.sort((a, b) => a - b);
    expect(ratios.length).toBeGreaterThan(5);
    const med = ratios[Math.floor(ratios.length / 2)];
    expect(med).toBeGreaterThan(0.7);
    expect(med).toBeLessThan(1.4);
  });
});
