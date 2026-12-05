import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { grow } from '../src/grow';
import { collarRings } from '../src/tree';
import type { Recipe } from '../src/recipe';

// T-878: tree bark geometry. (A) triangles freed where they cannot be seen: side branches no longer forced to a third
// segment by the wind's ring spacing, and limb and side-branch tips closed flat (or left open under a museum pixel)
// instead of by a cone; leaves untouched. (B) collars: six rows and sixteen columns on a stout limb of a smooth-barked
// or heavy tree, three rows and two vertices a side on a smooth-barked tree's slim limb; a steep limb's crotch no
// longer folded under itself. (C) structure.plates, the smooth trunk's outline.
const plant = (id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/tree/${id}/recipe.json`, import.meta.url), 'utf8'));
const barkTris = (r: Recipe) => grow(r).parts.bark!.indices.length / 3;

describe('T-878 cheaper bark', () => {
  // (before T-878: great-oak 17,229 bark triangles, poplar 17,475; at least 6% fewer each)
  it('great-oak and poplar spend at least 6% fewer triangles on bark than before', () => {
    expect(barkTris(plant('great-oak'))).toBeLessThanOrEqual(0.94 * 17229);
    expect(barkTris(plant('poplar'))).toBeLessThanOrEqual(0.94 * 17475);
  });
  it('moves no leaf: birch, oak and poplar leaves byte-identical to before T-878', () => {
    // (the leaves' wind height scale is the highest bark or leaf point, and still counts the tips' cone points left out)
    const sha = (a: ArrayBufferView) => createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
    const leafHash = (id: string) => createHash('sha1').update(Object.values(grow({ ...plant(id), detail: 1 }).parts.leaves!).filter((x) => (x as ArrayBufferView)?.buffer).map((x) => sha(x as ArrayBufferView)).join()).digest('hex').slice(0, 16);
    expect(leafHash('birch')).toBe('ecfca291240a89bc');
    expect(leafHash('oak')).toBe('49efb72927394ea0');
    expect(leafHash('poplar')).toBe('a860639d3862b6ca');
  });
});

describe('T-878 collars', () => {
  // (a limb 12 museum pixels across, radius 0.06 m at 0.01 m a pixel, a third of its parent's radius)
  const limb = (sleek: number, r = 0.06, pr = 0.18) => ({ joint: { parent: { sleek, rad: [pr] }, pr }, fine: false, rad: [r], level: 1, tier: 1, bushy: false }) as never;
  it('gives a stout limb on a smooth-barked trunk six rows and two skirt vertices a side', () => {
    expect(collarRings(limb(1), 8, 0.01, 1)).toEqual([6, 2]);
    expect(collarRings(limb(0), 8, 0.01, 1)[1]).toBe(1);
  });
  it("gives a smooth-barked tree's slim limb three rows and two vertices a side", () => {
    expect(collarRings(limb(1, 0.02, 0.2), 6, 0.01, 1)).toEqual([3, 2]);
    expect(collarRings(limb(0, 0.02, 0.2), 6, 0.01, 1)).toEqual([2, 1]);
  });
  it('eucalyptus: next to no collar edge is shaded facing into the bark beside it (22 of 216 before T-878)', () => {
    const m = grow(plant('eucalyptus')).parts.bark!, P = m.positions, N = m.normals, J = m.joint!, I = m.indices;
    const skirt = (v: number) => J[4 * v + 3] >= 1;
    // (the bark's own faces round the collars, not the skirts': centre and unit normal)
    const F: number[][] = [];
    for (let t = 0; t < I.length / 3; t++) {
      const [a, b, c] = [I[3 * t], I[3 * t + 1], I[3 * t + 2]];
      if (skirt(a) || skirt(b) || skirt(c)) continue;
      const e1 = [0, 1, 2].map((k) => P[3 * b + k] - P[3 * a + k]), e2 = [0, 1, 2].map((k) => P[3 * c + k] - P[3 * a + k]);
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], l = Math.hypot(n[0], n[1], n[2]);
      if (l > 1e-12) F.push([0, 1, 2].map((k) => (P[3 * a + k] + P[3 * b + k] + P[3 * c + k]) / 3).concat(n.map((x) => x / l)));
    }
    let n = 0, bad = 0;
    for (let v = 0; v < P.length / 3; v++) {
      if (!skirt(v) || J[4 * v + 2] !== 1) continue;
      let best = 0.25, f: number[] | null = null;
      for (const x of F) { const d = Math.hypot(x[0] - P[3 * v], x[1] - P[3 * v + 1], x[2] - P[3 * v + 2]); if (d < best) { best = d; f = x; } }
      if (!f) continue;
      n++;
      if (N[3 * v] * f[3] + N[3 * v + 1] * f[4] + N[3 * v + 2] * f[5] < -0.2) bad++;
    }
    expect(n).toBeGreaterThan(100);
    expect(bad).toBeLessThanOrEqual(3);
  });
});

describe('T-878 structure.plates', () => {
  const beech = plant('beech'), plated = (p: number) => ({ ...beech, structure: { ...beech.structure, plates: p } }) as unknown as Recipe;
  it('is opt-in: 0 gives the same bytes as leaving it out, and it moves no leaf', () => {
    const a = grow(plated(0)), { plates: _p, ...rest } = beech.structure as unknown as Record<string, unknown>, b = grow({ ...beech, structure: rest } as unknown as Recipe);
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(b.parts.bark!.positions.buffer))).toBe(true);
    expect(Buffer.from(grow(plated(1)).parts.leaves!.positions.buffer).equals(Buffer.from(a.parts.leaves!.positions.buffer))).toBe(true);
  });
  it('breaks the bole outline by a few percent of its radius without raising the triangles by more than 1%', () => {
    const a = grow(plated(0)), b = grow(plated(1));
    expect(b.stats.triangles).toBeLessThanOrEqual(1.01 * a.stats.triangles);
    // (the trunk is the bark's first ring grid, each row its sides plus a seam vertex at the first one's place: round each
    // ring between 1.5 and 4 m up, its radius's departure from its first three harmonics (RMS, in radii))
    const rough = (g: ReturnType<typeof grow>) => {
      const P = g.parts.bark!.positions, at = (v: number) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
      let row = 1;
      while (at(row).some((x, k) => x !== at(0)[k])) row++;
      const n = row, R = row + 1;
      let sum = 0, cnt = 0;
      for (let k = 0; (k + 1) * R <= P.length / 3; k++) {
        const y = P[3 * k * R + 1];
        if (y < 1.5 || y > 4) { if (y > 4) break; continue; }
        const c = [0, 0, 0];
        for (let j = 0; j < n; j++) for (let q = 0; q < 3; q++) c[q] += at(k * R + j)[q] / n;
        const r = Array.from({ length: n }, (_, j) => Math.hypot(at(k * R + j)[0] - c[0], at(k * R + j)[2] - c[2]));
        const m = r.reduce((x, z) => x + z, 0) / n;
        // (less its first three harmonics, the trunk's lean, oval and broad swells: what is left is the finer form)
        const fit = r.map(() => m);
        for (let h = 1; h <= 3; h++) {
          let a = 0, b = 0;
          for (let j = 0; j < n; j++) { a += (2 / n) * r[j] * Math.cos((2 * Math.PI * h * j) / n); b += (2 / n) * r[j] * Math.sin((2 * Math.PI * h * j) / n); }
          for (let j = 0; j < n; j++) fit[j] += a * Math.cos((2 * Math.PI * h * j) / n) + b * Math.sin((2 * Math.PI * h * j) / n);
        }
        for (let j = 0; j < n; j++) { sum += ((r[j] - fit[j]) / m) ** 2; cnt++; }
      }
      return Math.sqrt(sum / cnt);
    };
    // (about 0.7% of the radius RMS added to the sinewy bole's 2.3%: peaks of 2 to 4%)
    expect(rough(b)).toBeGreaterThan(rough(a) + 0.0008);
  });
});
