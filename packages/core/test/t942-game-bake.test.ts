// T-942: the bake plan of growGame's 'high' quality (`bake`): the cards laid out for pictures baked from the detailed
// plant. Over a deterministic sample of about forty trees and bushes (every sixth by id, plus the hard ones): the
// ceilings hold, every detailed leaf and petal triangle belongs to exactly one near card's cluster and one far card's,
// each far cluster is a union of whole near clusters, every frame is orthonormal, and the plan is deterministic.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import '../src/extras';
import { gameBudget, gameCellRect, growGame } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const all = ['tree', 'bush'].flatMap((k) => readdirSync(root + k).sort().map((id) => [k, id] as const));
const hard = ['oak', 'norway-spruce', 'winter-beech', 'dead-snag', 'willow', 'privet-hedge', 'cherry-blossom', 'banyan', 'lavender', 'japanese-quince'];
const sample = all.filter(([, id], i) => i % 6 === 0 || hard.includes(id));
const recipe = (kind: string, id: string) => normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);

describe('game tier, baked cards: the bake plan (T-942)', () => {
  it('samples about forty plants', () => expect(sample.length).toBeGreaterThanOrEqual(38));
  it.each(sample)('%s %s: ceilings, membership, frames', (kind, id) => {
    const r = recipe(kind, id), full = grow({ ...r, detail: 1 }), cap = gameBudget(r), fallen = !!(r.structure as { fallen?: number }).fallen;
    const near = growGame(r, { level: 'near', quality: 'high', from: full, bake: {} }), far = growGame(r, { level: 'far', quality: 'high', from: full, bake: {} });
    for (const g of [near, far]) {
      expect(g.stats.triangles).toBeLessThanOrEqual(cap[g.level]);
      const p = g.bake!;
      expect(p.cluster.length * 2).toBe(g.parts.leaves.indices.length / 3);
      expect(g.parts.leaves.tangent!.length).toBe(g.parts.leaves.positions.length / 3 * 4);
      for (let q = 0; q < p.cluster.length; q++) {
        const Q = p.quads.subarray(q * 14, q * 14 + 14), v = [Q.subarray(3, 6), Q.subarray(6, 9), Q.subarray(9, 12)];
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) expect(Math.abs(v[a][0] * v[b][0] + v[a][1] * v[b][1] + v[a][2] * v[b][2] - (a === b ? 1 : 0))).toBeLessThan(1e-4);
        expect(p.picture[q]).toBeGreaterThanOrEqual(0); expect(p.picture[q]).toBeLessThan(p.pictures.length);
      }
      expect(p.pictures.length).toBeLessThanOrEqual(p.grid * p.grid);
      // (every leaf and petal triangle in exactly one cluster: the arrays hold one cluster a triangle, none unassigned)
      for (const part of (fallen ? ['leaves'] : ['leaves', 'petals']) as ('leaves' | 'petals')[]) {
        const m = full.parts[part], of = p.members[part];
        if (!m) continue;
        expect(of!.length).toBe(m.indices.length / 3);
        expect(of!.every((k) => k >= 0)).toBe(true);
      }
    }
    // (each far cluster the union of whole near clusters)
    for (const part of ['leaves', 'petals'] as const) {
      const a = near.bake!.members[part], b = far.bake!.members[part];
      if (!a || !b) continue;
      const to = new Map<number, number>();
      for (let t = 0; t < a.length; t++) { if (a[t] < 0) continue; const was = to.get(a[t]); if (was === undefined) to.set(a[t], b[t]); else expect(b[t]).toBe(was); }
    }
  });

  it('is deterministic, and leaves the painted layout as it was', () => {
    const r = recipe('tree', 'winter-beech'), full = grow({ ...r, detail: 1 });
    const a = growGame(r, { level: 'far', quality: 'high', from: full, bake: {} }), b = growGame(r, { level: 'far', quality: 'high', from: full, bake: {} });
    expect(Buffer.from(a.bake!.quads.buffer).equals(Buffer.from(b.bake!.quads.buffer))).toBe(true);
    expect(Buffer.from(a.parts.leaves.positions.buffer).equals(Buffer.from(b.parts.leaves.positions.buffer))).toBe(true);
    expect(Buffer.from(a.bake!.members.bark!.buffer).equals(Buffer.from(b.bake!.members.bark!.buffer))).toBe(true);
    expect(growGame(r, { level: 'far', quality: 'high', from: full }).bake).toBeUndefined();
  });

  it('lays the atlas out in cells that do not overlap', () => {
    const seen: number[][] = [];
    for (let i = 0; i < 64; i++) {
      const [u0, v0, u1, v1] = gameCellRect(8, 1 / 16, i);
      expect(u0).toBeGreaterThan(0); expect(v1).toBeLessThan(1); expect(u1 - u0).toBeCloseTo(7 / 64);
      for (const [a, b, c, d] of seen) expect(u1 <= a || u0 >= c || v1 <= b || v0 >= d).toBe(true);
      seen.push([u0, v0, u1, v1]);
    }
  });
});
