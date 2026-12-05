import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '@foliage/core/extras';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '@foliage/core';
import { barkAttributes } from '../src/bark';

// T-876: a tree's collar wears its bark at about the trunk's scale. Per collar triangle (all three corners on a collar
// skirt), the singular values of the map from the triangle (metres) to bark space in metres (the limb's: 2 pi girth u
// round, v along, where the pixel wears the limb's bark; the parent's, by its own coordinates and girth, where it wears
// the parent's) say how much the bark is stretched (under 1) or squeezed (over 1) each way. Before T-876 the limb's
// was squeezed about three times at the median (u drifting round from row to row, one v a row) and the parent's
// collapsed to nothing on some triangles (read off the parent's surface under a skirt standing away from it).
const plant = (id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/tree/${id}/recipe.json`, import.meta.url), 'utf8'));
const sv = (a: number, b: number, c: number, d: number) => {
  const s = a * a + b * b + c * c + d * d, det = Math.abs(a * d - b * c), r = Math.sqrt(Math.max(0, (s * s) / 4 - det * det));
  return [Math.sqrt(s / 2 + r), Math.sqrt(Math.max(0, s / 2 - r))];
};
function density(id: string) {
  const b = grow({ ...plant(id), detail: 1 }).parts.bark!, P = b.positions, U = b.uvs, J = b.joint!, I = b.indices;
  const { bark, joint } = barkAttributes(P, U, J);
  const flagged = (k: number) => J[k * 4 + 3] >= 1 && J[k * 4 + 3] % 1 === 0.5;
  const limb: number[][] = [[], []], par: number[][] = [[], []];
  for (let t = 0; t < I.length; t += 3) {
    const v = [I[t], I[t + 1], I[t + 2]];
    if (!v.every(flagged)) continue;
    const p = v.map((k) => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]]);
    const e1 = p[1].map((x, i) => x - p[0][i]), e2 = p[2].map((x, i) => x - p[0][i]), l1 = Math.hypot(e1[0], e1[1], e1[2]);
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], ln = Math.hypot(n[0], n[1], n[2]);
    if (l1 < 1e-7 || ln < 1e-10) continue;
    const x = e1.map((q) => q / l1), y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]].map((q) => q / ln);
    const a2 = [e2[0] * x[0] + e2[1] * x[1] + e2[2] * x[2], e2[0] * y[0] + e2[1] * y[1] + e2[2] * y[2]];
    const share = v.reduce((s, k) => s + joint[k * 4 + 3], 0) / 3, mine = share < 0.5;
    const m = v.map((k) => (mine ? [2 * Math.PI * bark[k * 4 + 3] * U[k * 2], U[k * 2 + 1]] : [2 * Math.PI * joint[k * 4 + 2] * joint[k * 4], joint[k * 4 + 1]]));
    const d1 = [m[1][0] - m[0][0], m[1][1] - m[0][1]], d2 = [m[2][0] - m[0][0], m[2][1] - m[0][1]];
    // (the map J with J [e1 e2] = [d1 d2], e1 = (l1, 0) and e2 = a2 in the triangle's own frame)
    const det = l1 * a2[1], i0 = a2[1] / det, i1 = -a2[0] / det, i3 = l1 / det;
    const [s1, s2] = sv(d1[0] * i0, d1[0] * i1 + d2[0] * i3, d1[1] * i0, d1[1] * i1 + d2[1] * i3), w = mine ? limb : par;
    w[0].push(s1); w[1].push(s2);
  }
  const at = (a: number[], f: number) => a.slice().sort((p, q) => p - q)[Math.floor(f * (a.length - 1))];
  const inside = (w: number[][]) => [...w[0], ...w[1]].filter((s) => s >= 0.7 && s <= 1.4).length / (2 * w[0].length);
  return { limbMax: at(limb[0], 0.5), limbMin: at(limb[1], 0.5), limbIn: inside(limb), parMin5: at(par[1], 0.05), parIn: inside(par) };
}

describe('collar bark scale (T-876)', () => {
  for (const id of ['oak', 'great-oak', 'beech', 'maple']) it(`keeps ${id}'s collar bark near the trunk's scale`, () => {
    const d = density(id);
    // (measured at T-876: oak 1.43 / 0.99 / 71%, great-oak 1.42 / 0.99 / 69%, beech 1.40 / 0.99 / 73%, maple 1.23 / 0.96 / 75%;
    // before it 3.29 / 0.64 / 22%, 3.26 / 0.62 / 21%, 2.87 / 0.64 / 22%, 2.89 / 0.69 / 30%)
    expect(d.limbMax).toBeLessThan(1.6);
    expect(d.limbMin).toBeGreaterThan(0.85);
    expect(d.limbIn).toBeGreaterThan(0.6);
    // (the parent's: no triangle collapsed; before, the lowest twentieth was at 0.00 to 0.12)
    expect(d.parMin5).toBeGreaterThan(0.12);
    expect(d.parIn).toBeGreaterThan(0.5);
  });
});
