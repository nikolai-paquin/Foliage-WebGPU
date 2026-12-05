// T-961: the far form's fixes. A leafless crown's wood pruned from the detailed bark (woodForm 'pruned'): within its
// cap, deterministic, inside the detailed plant's bounds give or take the widened twigs, more twigs than the
// generator's lowest detail kept, every face wound outward; rosette straps widened only, in a finer prune grid; fruit
// held to its own cap.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type MeshData, type Recipe } from '../src/index';
import '../src/extras';
import { gameFarLeafOptions, growGameLeaf } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (kind: string, id: string) => normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => v === b[i]);
// (connected pieces of a mesh)
const pieces = (m: MeshData) => {
  const n = m.positions.length / 3, up = Int32Array.from({ length: n }, (_, i) => i), f = (x: number): number => (up[x] === x ? x : (up[x] = f(up[x])));
  for (let t = 0; t < m.indices.length; t += 3) { const a = f(m.indices[t]); up[f(m.indices[t + 1])] = a; up[f(m.indices[t + 2])] = a; }
  const s = new Set<number>(); for (let t = 0; t < m.indices.length; t++) s.add(f(m.indices[t])); return s.size;
};

describe('far form fixes (T-961)', () => {
  it.each(['winter-beech', 'winter-willow', 'oak-winter', 'persimmon-in-fruit'])('pruned wood: %s', (id) => {
    const r = recipe('tree', id), full = grow({ ...r, detail: 1 }), o = { ...gameFarLeafOptions(r, undefined, full), from: full };
    expect(o.woodForm).toBe('pruned');
    const a = growGameLeaf(r, o), b = growGameLeaf(r, o), bark = a.parts.bark!;
    expect(a.stats.triangles).toBeLessThanOrEqual(2000);
    expect(same(bark.positions, b.parts.bark!.positions) && same(bark.indices, b.parts.bark!.indices)).toBe(true);
    expect(a.leafForm.wood.pruned).toBeDefined();
    // (more stems than the lowest detail's bark: the twigs are back)
    const low = grow({ ...r, detail: 0.05 }).parts.bark!;
    expect(pieces(bark)).toBeGreaterThan(pieces(low));
    // (within the detailed bounds, a little room for the widened twigs)
    const B = full.bounds, pad = 0.05 * (B.max[1] - B.min[1]);
    for (let i = 0; i < bark.positions.length; i += 3) for (let k = 0; k < 3; k++) {
      expect(bark.positions[i + k]).toBeGreaterThanOrEqual(B.min[k] - pad);
      expect(bark.positions[i + k]).toBeLessThanOrEqual(B.max[k] + pad);
    }
    // (faces wound outward: each face's normal with its corners' normals)
    let out = 0, all = 0;
    const P = bark.positions, N = bark.normals, I = bark.indices;
    // (T-968: a fine stem is a two-faced ribbon whose normals lie in its plane, wound by its ring order: left out)
    const ribbon = new Uint8Array(P.length / 3);
    // (a ribbon's ring is three vertices, its third (the seam's repeat) at its first's place; a tube's repeat is three
    // or more vertices on)
    for (let i = 0; i + 2 < P.length / 3; i++) if (P[i * 3] === P[i * 3 + 6] && P[i * 3 + 1] === P[i * 3 + 7] && P[i * 3 + 2] === P[i * 3 + 8]) ribbon[i] = ribbon[i + 1] = ribbon[i + 2] = 1;
    for (let t = 0; t < I.length; t += 3) {
      const [p, q, s] = [I[t], I[t + 1], I[t + 2]], u = [0, 1, 2].map((k) => P[q * 3 + k] - P[p * 3 + k]), v = [0, 1, 2].map((k) => P[s * 3 + k] - P[p * 3 + k]);
      const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const d = [0, 1, 2].reduce((acc, k) => acc + c[k] * (N[p * 3 + k] + N[q * 3 + k] + N[s * 3 + k]), 0);
      if (Math.hypot(c[0], c[1], c[2]) > 1e-10 && !ribbon[p] && !ribbon[q] && !ribbon[s]) { all++; if (d > 0) out++; }
    }
    expect(out / all).toBeGreaterThan(0.99);
  }, 60000);

  // (the leaves' share never falls as the far budget rises: robinia and laburnum covered less at 3,000 than at 2,500)
  it.each(['robinia', 'laburnum'])('leaves keep their share as the budget rises: %s', (id) => {
    const r = recipe('tree', id), full = grow({ ...r, detail: 1 });
    const sh = [2000, 2500, 3000].map((b) => growGameLeaf(r, { ...gameFarLeafOptions(r, b, full), from: full }).leafForm.leaves!.share);
    expect(sh[1]).toBeGreaterThanOrEqual(sh[0]);
    expect(sh[2]).toBeGreaterThanOrEqual(sh[1]);
  }, 60000);

  it('a leafy crown keeps the generator wood; rosettes widen only, in a finer grid; fruit capped', () => {
    const oak = recipe('tree', 'oak');
    expect(gameFarLeafOptions(oak).woodForm).toBeUndefined();
    const d = recipe('tree', 'dragon-tree'), o = gameFarLeafOptions(d);
    expect(o.straps).toBe(true);
    expect(o.cells).toBeGreaterThan(10);
    const p = recipe('tree', 'persimmon-in-fruit'), g = growGameLeaf(p, gameFarLeafOptions(p)).leafForm;
    expect(g.petals!.scale).toBeLessThanOrEqual(1.5);
    expect(gameFarLeafOptions(recipe('tree', 'cherry-blossom')).petalMaxScale).toBe(3);
  }, 60000);
});
