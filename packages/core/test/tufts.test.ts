// Conifer tufts (foliage.tufts): crossed needle quads about each shoot's axis. The unit's quads hold the shoot's axis
// and are spread evenly round it; the crown is deterministic, its normals unit length, its triangles fall with detail
// and stay within the caps; and a recipe without tufts grows as before (the needle cards).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, hasTufts, isClusterCell, LEAF_ATLAS_GRID, tuftQuads, validate, type Recipe } from '../src/index';

const plant = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const TEN: [string, string][] = [['tree', 'conifer'], ['tree', 'scots-pine'], ['tree', 'stone-pine'], ['tree', 'larch'], ['tree', 'cypress'], ['tree', 'redwood'],
  ['tree', 'young-pine'], ['tree', 'cedar-of-lebanon'], ['bush', 'mugo-pine'], ['bush', 'juniper']];
const tris = (r: Recipe, detail: number) => { const g = grow({ ...r, detail }); return Object.values(g.parts).reduce((a, m) => a + (m ? m.indices.length / 3 : 0), 0); };
const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: number[]) => { const l = Math.hypot(...a); return a.map((v) => v / l) as [number, number, number]; };

describe('tuftQuads', () => {
  const P: [number, number, number] = [1, 2, 3], A = unit([0.6, -0.3, 0.74]) as [number, number, number];
  for (const nq of [1, 2, 3, 4]) it(`${nq} quads each hold the shoot's axis, spread evenly round it`, () => {
    const qs = tuftQuads(P, A, 0.3, 0.1, nq, 0.2);
    expect(qs.length).toBe(nq);
    for (const q of qs) {
      const n = unit(cross(sub(q.c[1], q.c[0]), sub(q.c[2], q.c[0])));
      // (the quad's plane holds A: its normal is square to the axis, and the axis runs through its middle)
      expect(Math.abs(dot(n, A))).toBeLessThan(1e-6);
      const mid = q.c.reduce<number[]>((m, c) => m.map((v, i) => v + c[i] / 4), [0, 0, 0]), onAxis = [P[0] + A[0] * 0.15, P[1] + A[1] * 0.15, P[2] + A[2] * 0.15];
      expect(Math.hypot(...sub(mid, onAxis))).toBeLessThan(1e-9);
      expect(Math.hypot(...sub(q.c[2], q.c[0]))).toBeCloseTo(0.3, 9);
      expect(Math.hypot(...sub(q.c[1], q.c[0]))).toBeCloseTo(0.2, 9);
    }
    for (let k = 1; k < nq; k++) expect(Math.abs(dot(qs[k].w, qs[0].w))).toBeCloseTo(Math.abs(Math.cos((k * Math.PI) / nq)), 6);
  });
  it('turn 0 lies flat', () => { expect(Math.abs(tuftQuads(P, A, 1, 1, 1, 0)[0].w[1])).toBeLessThan(1e-9); });
});

describe('tuft crowns', () => {
  for (const [kind, id] of TEN) it(`${id}: tufted, valid, deterministic, unit normals, cluster cells, within its caps, thinning with detail`, () => {
    const r = plant(kind, id);
    expect(validate(r)).toEqual([]);
    expect(hasTufts(r.foliage)).toBe(true);
    const a = grow(r).parts.leaves!, b = grow(r).parts.leaves!;
    const bytes = (x: Float32Array) => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
    expect(bytes(a.positions).equals(bytes(b.positions))).toBe(true);
    expect(bytes(a.normals).equals(bytes(b.normals))).toBe(true);
    for (let i = 0; i < a.normals.length; i += 3) expect(Math.abs(Math.hypot(a.normals[i], a.normals[i + 1], a.normals[i + 2]) - 1)).toBeLessThan(1e-3);
    // (every tuft vertex maps into a cluster cell)
    const c = 1 / LEAF_ATLAS_GRID;
    for (let t = 0; t < a.indices.length; t += 3 * 5) {
      let u = 0, w = 0;
      for (let k = 0; k < 3; k++) { u += a.uvs[a.indices[t + k] * 2] / 3; w += a.uvs[a.indices[t + k] * 2 + 1] / 3; }
      expect(isClusterCell(Math.floor(u / c), Math.floor(w / c))).toBe(true);
    }
    const cap = id.startsWith('young-') ? 6000 : kind === 'bush' ? 30000 : 70000;
    const t = [1, 0.6, 0.4, 0.2, 0.1].map((d) => tris(r, d));
    expect(t[0]).toBeLessThanOrEqual(cap);
    for (let i = 1; i < t.length; i++) expect(t[i]).toBeLessThan(t[i - 1]);
  });
  it('a needle recipe without tufts keeps its cards', () => {
    const r = plant('tree', 'conifer'), off = { ...r, foliage: { ...r.foliage, tufts: 0 } };
    expect(hasTufts(off.foliage)).toBe(false);
    expect(grow(off).parts.leaves!.indices.length).not.toBe(grow(r).parts.leaves!.indices.length);
  });
});
