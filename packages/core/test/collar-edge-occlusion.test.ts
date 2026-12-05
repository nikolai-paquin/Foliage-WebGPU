import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';

// T-876b: limb joints on smooth-barked trees. A collar's edge row takes the occlusion its parent's triangles show at
// that point (it started part-dark with its own joint band, which the parent carries only at its few triangle corners,
// so a dark polygonal line ran round every collar).
const plant = (id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/tree/${id}/recipe.json`, import.meta.url), 'utf8'));

describe('collar edge occlusion', () => {
  it("beech: each collar's edge vertex has the occlusion of the parent's triangle it lies on", () => {
    const b = grow(plant('beech')).parts.bark!, P = b.positions, U = b.uvs, J = b.joint!, O = b.occlusion!, I = b.indices, n = U.length / 2;
    // (a tree collar's skirt flags its parent figure with a half; its first row runs to the vertex at u = 1)
    const skirt = (k: number) => J[k * 4 + 3] >= 1 && J[k * 4 + 3] % 1 === 0.5;
    const edge: number[] = [];
    for (let k = 0; k < n; k++) if (skirt(k) && (k === 0 || !skirt(k - 1) || Math.floor(J[k * 4 + 3]) !== Math.floor(J[(k - 1) * 4 + 3]))) { let e = k; while (e < n && U[e * 2] !== 1) edge.push(e++); }
    const tris: number[] = [];
    for (let t = 0; t < I.length; t += 3) if (!skirt(I[t]) && !skirt(I[t + 1]) && !skirt(I[t + 2])) tris.push(t);
    const v = (i: number) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    let checked = 0, worst = 0;
    for (const e of edge) {
      const p = v(e);
      let best = 2e-3, occ = -1;
      for (const t of tris) {
        // (the point's barycentric weights in the triangle's plane, and its distance off it)
        const a = v(I[t]), b1 = v(I[t + 1]), c = v(I[t + 2]);
        const e1 = [b1[0] - a[0], b1[1] - a[1], b1[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
        const d = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
        const d00 = d(e1, e1), d01 = d(e1, e2), d11 = d(e2, e2), d20 = d(w, e1), d21 = d(w, e2), den = d00 * d11 - d01 * d01;
        if (den < 1e-14) continue;
        const bv = (d11 * d20 - d01 * d21) / den, bw = (d00 * d21 - d01 * d20) / den, bu = 1 - bv - bw;
        if (bu < -1e-4 || bv < -1e-4 || bw < -1e-4) continue;
        const q = [a[0] + bv * e1[0] + bw * e2[0], a[1] + bv * e1[1] + bw * e2[1], a[2] + bv * e1[2] + bw * e2[2]], off = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        if (off < best) { best = off; occ = bu * O[I[t]] + bv * O[I[t + 1]] + bw * O[I[t + 2]]; }
      }
      if (occ < 0) continue;
      checked++;
      worst = Math.max(worst, Math.abs(O[e] - occ));
    }
    expect(checked).toBeGreaterThan(100);
    expect(worst).toBeLessThan(0.01);
  });
});
