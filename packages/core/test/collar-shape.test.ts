import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow } from '../src/grow';
import { collarRings } from '../src/tree';
import type { Recipe } from '../src/recipe';

// T-875 round 3: the shape of a tree's limb joints. A side branch's collar takes two rows at full detail (one row gave
// a flat fin, a mitred stub); and a collar's edge lies on its parent's drawn triangles with the normal they are shaded
// by there, so no outline of it shows in the shading.
const plant = (kind: string, id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url), 'utf8'));

describe('collar rows', () => {
  // (a side branch 4 museum pixels across: radius 0.02 m at 0.01 m a pixel)
  const side = (bushy: boolean) => ({ joint: {}, fine: false, rad: [0.02], level: 2, tier: 2, bushy }) as never;
  it("gives a tree's side branch two rows at full detail, one skirt vertex to a side", () => {
    expect(collarRings(side(false), 4, 0.01, 1)).toEqual([2, 1]);
  });
  it("keeps a bush's side branch, and a tree's at lower detail, to one", () => {
    expect(collarRings(side(true), 4, 0.01, 1)[0]).toBe(1);
    expect(collarRings(side(false), 4, 0.01, 0.5)[0]).toBeLessThanOrEqual(1);
  });
});

describe('collar edge', () => {
  it("oak: the collars' edge vertices lie on the parent's triangles, with the parent's shading normal", () => {
    const m = grow(plant('tree', 'oak')).parts.bark!, P = m.positions, N = m.normals, I = m.indices, J = m.joint!;
    const skirt = (v: number) => J[4 * v + 3] >= 1;
    const tris: number[] = [];
    for (let t = 0; t < I.length / 3; t++) if (![0, 1, 2].some((c) => skirt(I[3 * t + c]))) tris.push(t);
    const V = (v: number) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    const sub = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);
    const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let n = 0, on = 0;
    for (let v = 0; v < P.length / 3; v++) {
      if (!skirt(v) || J[4 * v + 2] !== 1) continue;
      n++;
      // (the line through the vertex along its normal, crossed with the parent's triangles: Moller and Trumbore, 1997)
      const Q = V(v), d = [N[3 * v], N[3 * v + 1], N[3 * v + 2]];
      let best = 0.0025, nd = 0;
      for (const t of tris) {
        const a = I[3 * t], A = V(a);
        if (Math.abs(A[0] - Q[0]) > 3 || Math.abs(A[1] - Q[1]) > 3 || Math.abs(A[2] - Q[2]) > 3) continue;
        const e1 = sub(V(I[3 * t + 1]), A), e2 = sub(V(I[3 * t + 2]), A), h = cross(d, e2), det = dot(e1, h);
        if (Math.abs(det) < 1e-12) continue;
        const s = sub(Q, A), u = dot(s, h) / det, q = cross(s, e1), w = dot(d, q) / det, k = dot(e2, q) / det;
        if (u < -1e-4 || w < -1e-4 || u + w > 1 + 1e-4 || Math.abs(k) > best) continue;
        best = Math.abs(k);
        const mix = [0, 1, 2].map((c) => (1 - u - w) * N[3 * a + c] + u * N[3 * I[3 * t + 1] + c] + w * N[3 * I[3 * t + 2] + c]);
        nd = dot(mix, d) / Math.hypot(...mix);
      }
      if (best < 0.0025 && nd > 0.995) on++;
    }
    expect(n).toBeGreaterThan(300);
    expect(on / n).toBeGreaterThan(0.65);
  });
});
