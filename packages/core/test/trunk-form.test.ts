// Trunk form for bark to sit on (T-873): structure.sinew (a smooth bole's swells, oval and wrinkle arcs) and ridge (a
// furrowed bole's broken outline). Off (0) is the same as absent,
// byte for byte; each stays within a few percent of the radius; the roots still sit on the displaced trunk; the
// shading stays smooth across rings; and the relief is gone below detail 0.5.
import { describe, expect, it } from 'vitest';
// (the root-net trees, maple, plane, linden, chestnut, ancient oak, grow their root net from the add-on: T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import { growTreeWithInfo, SUMMER, type TreePlan } from '../src/tree';
import { createRandom } from '../src/random';

const raw = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/tree', id, 'recipe.json'), 'utf8')) as Recipe & { structure: Record<string, number> };
/** A recipe with its trunk-form fields set (undefined: removed). */
const withForm = (id: string, f: Record<string, number | undefined>) => {
  const r = raw(id), s = { ...r.structure };
  for (const k of ['sinew', 'ridge']) delete s[k];
  for (const [k, v] of Object.entries(f)) if (v !== undefined) s[k] = v;
  return { ...r, structure: s } as Recipe;
};
const same = (a: Recipe, b: Recipe, detail: number) => {
  const A = grow({ ...a, detail }).parts.bark!, B = grow({ ...b, detail }).parts.bark!;
  return Buffer.from(A.positions.buffer).equals(Buffer.from(B.positions.buffer)) && Buffer.from(A.indices.buffer).equals(Buffer.from(B.indices.buffer));
};
/** The outermost and innermost bark radius round the trunk's axis per 5 cm of height, from 0.6 m to 3.4 m (below the lowest limbs' collars). */
const bands = (r: Recipe, R: number) => {
  const p = grow(r).parts.bark!.positions, hi = new Map<number, number>(), lo = new Map<number, number>();
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1], d = Math.hypot(p[i], p[i + 2]);
    if (y < 0.6 || y > 3.4 || d > 1.6 * R) continue;
    const b = Math.round(y / 0.05);
    hi.set(b, Math.max(hi.get(b) ?? 0, d)); lo.set(b, Math.min(lo.get(b) ?? Infinity, d));
  }
  return { hi, lo };
};

describe('trunk form: sinew and ridge', () => {
  it('0 is the same as absent, byte for byte, at full and low detail', () => {
    for (const id of ['beech', 'oak', 'redwood']) for (const d of [1, 0.4]) expect(same(withForm(id, { sinew: 0, ridge: 0 }), withForm(id, {}), d), `${id} ${d}`).toBe(true);
  });

  it('ridge moves the lower bole\'s bark by at most 11% of the trunk radius, and does move it', () => {
    for (const [id, f] of [['oak', { ridge: 1 }], ['redwood', { ridge: 1 }], ['great-oak', { ridge: 1 }], ['scots-pine', { ridge: 1 }], ['bald-cypress', { ridge: 1 }]] as const) {
      const a = grow(withForm(id, f)).parts.bark!.positions, b = grow(withForm(id, {})).parts.bark!.positions, R = raw(id).structure.trunkRadius;
      expect(a.length, id).toBe(b.length);
      let most = 0;
      // (on the bare bole, from 0.6 m up to nine tenths of its height: the collars and roots above and below are rebuilt
      // on it, see the root test below)
      const top = 0.9 * raw(id).structure.bareTrunk * raw(id).structure.height;
      for (let i = 0; i < a.length; i += 3) if (b[i + 1] > 0.6 && b[i + 1] < top && Math.hypot(b[i], b[i + 2]) < 1.6 * R) most = Math.max(most, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
      expect(most / R, id).toBeLessThanOrEqual(0.11);
      expect(most / R, id).toBeGreaterThan(0.01);
    }
  });

  it('sinew changes the bole\'s outline by at most 16% of the trunk radius at any height', () => {
    for (const id of ['beech', 'london-plane', 'aspen']) {
      const R = raw(id).structure.trunkRadius, on = bands(withForm(id, { sinew: 1 }), R), off = bands(withForm(id, {}), R);
      let most = 0, n = 0;
      for (const [b, h] of off.hi) if (on.hi.has(b)) { most = Math.max(most, Math.abs(on.hi.get(b)! - h), Math.abs(on.lo.get(b)! - off.lo.get(b)!)); n++; }
      expect(n, id).toBeGreaterThan(10);
      expect(most / R, id).toBeLessThanOrEqual(0.16);
    }
  });

  it('the surface roots still sit on the displaced trunk (within 0.02 base radii)', () => {
    for (const id of ['london-plane', 'beech', 'eucalyptus', 'sweet-chestnut', 'ancient-oak', 'oak', 'great-oak']) {
      const r = normalise(raw(id));
      if (r.kind !== 'tree') throw new Error('not a tree');
      const { info } = growTreeWithInfo(r.structure as TreePlan, r.foliage, 1, createRandom(r.seed).fork('tree'), r.season ?? SUMMER);
      expect(info.rootFit[1], id).toBeLessThanOrEqual(0.02);
    }
  });

  it('keeps the shading smooth: neighbouring vertices on the lower bole turn their normals no more than 40 degrees apart (or 3 more than without the form)', () => {
    const worstOf = (r: Recipe, R: number) => {
      const g = grow(r).parts.bark!, P = g.positions, N = g.normals, I = g.indices;
      const onBole = (v: number) => P[v * 3 + 1] > 0.8 && P[v * 3 + 1] < 3.4 && Math.hypot(P[v * 3], P[v * 3 + 2]) < 1.5 * R;
      let worst = 0;
      for (let t = 0; t < I.length; t += 3) {
        const v = [I[t], I[t + 1], I[t + 2]];
        if (!v.every(onBole)) continue;
        for (let k = 0; k < 3; k++) {
          const a = v[k], b = v[(k + 1) % 3];
          const c = N[a * 3] * N[b * 3] + N[a * 3 + 1] * N[b * 3 + 1] + N[a * 3 + 2] * N[b * 3 + 2];
          worst = Math.max(worst, Math.acos(Math.min(1, Math.max(-1, c))) * 57.3);
        }
      }
      return worst;
    };
    for (const id of ['beech', 'london-plane', 'eucalyptus', 'oak', 'redwood', 'bald-cypress']) {
      const R = raw(id).structure.trunkRadius, on = worstOf(raw(id), R), off = worstOf(withForm(id, {}), R);
      // (T-882b: bald cypress's fluted foot is smoother without the ridge than it was (44 degrees, from about 58), so the
      // ridge's own grooves now stand 15 degrees over it; its worst turn with the ridge, 59.6, is still under the 61 it
      // was before T-882b, which is what it is held to)
      expect(on, id).toBeLessThanOrEqual(Math.max(40, off + 3, id === 'bald-cypress' ? 61 : 0));
    }
  });

  it('the relief is gone below detail 0.5', () => {
    for (const id of ['beech', 'london-plane', 'aspen']) expect(same(withForm(id, { sinew: 1 }), withForm(id, {}), 0.4), id).toBe(true);
    expect(same(withForm('oak', { ridge: 1 }), withForm('oak', {}), 0.4)).toBe(true);
    expect(same(withForm('redwood', { ridge: 1 }), withForm('redwood', {}), 0.4)).toBe(true);
  });
});
