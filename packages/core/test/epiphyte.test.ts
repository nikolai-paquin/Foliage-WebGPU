// Epiphytes (vine.ts): growth on a host. A host without them is exactly what it was; with them it is deterministic,
// within its kind's cap, cheaper at lower detail, and a clinging climber keeps to the host's surface, never inside it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { catenary, hostSurface } from '../src/vine';
import type { V } from '../src/kit';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const get = (kind: string, id: string) => JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m)
  .flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const CAP: Record<string, number> = { tree: 70000, bush: 30000, rock: 6000, log: 8000 };
const HOSTS = [['tree', 'ivy-oak'], ['tree', 'mossy-oak'], ['tree', 'jungle-tree'], ['log', 'ivy-stump'], ['log', 'mossy-log'], ['rock', 'mossy-boulder'], ['rock', 'ivy-boulder'], ['rock', 'creeper-wall-rock']] as const;

describe('epiphytes', () => {
  it('leave a host byte-identical when there are none', () => {
    for (const [kind, id] of [['tree', 'oak'], ['rock', 'boulder'], ['log', 'old-stump']] as const) {
      const r = get(kind, id);
      expect(bytes(grow({ ...r, epiphytes: [] }))).toEqual(bytes(grow(r)));
      expect(bytes(grow({ ...r, epiphytes: [{ type: 'ivy', amount: 0, height: 3, seed: 1 }] }))).toEqual(bytes(grow(r)));
    }
  });

  it.each(HOSTS)('%s %s: valid, deterministic, within its cap and cheaper at lower detail', (kind, id) => {
    const r = get(kind, id), g = grow(r), host = grow({ ...r, epiphytes: undefined });
    expect(validate(r)).toEqual([]);
    expect(bytes(grow(r)).equals(bytes(g))).toBe(true);
    expect(g.stats.triangles).toBeGreaterThan(host.stats.triangles);
    expect(g.stats.triangles).toBeLessThanOrEqual(CAP[kind]);
    expect(Object.values(g.parts).filter(Boolean).length).toBeLessThanOrEqual(3);
    expect(grow({ ...r, detail: 0.4 }).stats.triangles).toBeLessThan(g.stats.triangles);
    for (const m of Object.values(g.parts)) if (m) expect(m.positions.every(Number.isFinite) && m.normals.every(Number.isFinite)).toBe(true);
  });

  it('ivy keeps to the trunk and limbs: every stem vertex within 4 cm of the bark, almost none inside it', () => {
    const r = get('tree', 'ivy-oak'), host = grow({ ...r, epiphytes: undefined }).parts.bark!, g = grow(r).parts.bark!;
    const S = hostSurface(host, 0, 0.09), P = g.positions;
    let inside = 0, n = 0, far = 0;
    for (let v = host.positions.length / 3; v < P.length / 3; v += 3) {
      const p: V = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], h = S.nearest(p, 0.2);
      n++;
      if (!h || Math.hypot(p[0] - h.p[0], p[1] - h.p[1], p[2] - h.p[2]) > 0.04) { far++; continue; }
      if ((p[0] - h.p[0]) * h.n[0] + (p[1] - h.p[1]) * h.n[1] + (p[2] - h.p[2]) * h.n[2] < -0.002) inside++;
    }
    expect(n).toBeGreaterThan(500);
    expect(far).toBe(0);
    expect(inside / n).toBeLessThan(0.01);
  });

  it('the lazily filled surface grid finds the same nearest point as a search of every triangle', () => {
    const host = grow({ ...get('tree', 'jungle-tree'), epiphytes: undefined }).parts.bark!, S = hostSurface(host, 0, 0.09);
    const P = host.positions, I = host.indices, at = (i: number): V => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
    let found = 0;
    for (let k = 0; k < 400; k++) {
      // (points just off the bark: a vertex pushed out along its normal by up to 6 cm)
      const v = I[(k * 7919) % I.length], s = (k % 13) / 13 * 0.06, p: V = [P[v * 3] + host.normals[v * 3] * s, P[v * 3 + 1] + host.normals[v * 3 + 1] * s, P[v * 3 + 2] + host.normals[v * 3 + 2] * s];
      let best = Infinity;
      for (let t = 0; t < I.length / 3; t++) {
        const a = at(I[t * 3]), b = at(I[t * 3 + 1]), c = at(I[t * 3 + 2]);
        // (a cheap lower bound first: the distance to the triangle's bounding box)
        const dx = Math.max(Math.min(a[0], b[0], c[0]) - p[0], 0, p[0] - Math.max(a[0], b[0], c[0])), dy = Math.max(Math.min(a[1], b[1], c[1]) - p[1], 0, p[1] - Math.max(a[1], b[1], c[1])), dz = Math.max(Math.min(a[2], b[2], c[2]) - p[2], 0, p[2] - Math.max(a[2], b[2], c[2]));
        if (dx * dx + dy * dy + dz * dz >= best || Math.max(a[1], b[1], c[1]) < -0.01) continue;
        const h = hostSurface({ ...host, indices: new Uint32Array([I[t * 3], I[t * 3 + 1], I[t * 3 + 2]]) }, 0, 1).nearest(p, 1);
        if (h) best = Math.min(best, (h.p[0] - p[0]) ** 2 + (h.p[1] - p[1]) ** 2 + (h.p[2] - p[2]) ** 2);
      }
      const h = S.nearest(p, 0.08);
      if (best >= 0.08 * 0.08) { expect(h).toBeNull(); continue; }
      found++;
      expect(Math.hypot(h!.p[0] - p[0], h!.p[1] - p[1], h!.p[2] - p[2])).toBeCloseTo(Math.sqrt(best), 6);
    }
    expect(found).toBeGreaterThan(300);
  });

  it('mass: a mantle clothes far more of the trunk in leaves, within the share, deterministic, nothing below ground', () => {
    const r = get('tree', 'ivy-oak'), e = r.epiphytes![0], host = grow({ ...r, epiphytes: undefined });
    const ivy = (m: number) => { const g = grow({ ...r, epiphytes: [{ ...e, mass: m }] }); return { g, leaves: (g.parts.leaves!.indices.length - host.parts.leaves!.indices.length) / 3, all: g.stats.triangles - host.stats.triangles }; };
    const thin = ivy(0), thick = ivy(1);
    expect(thick.leaves).toBeGreaterThan(2.5 * thin.leaves);
    expect(thick.all).toBeLessThanOrEqual(22500);
    expect(bytes(grow({ ...r, epiphytes: [{ ...e, mass: 1 }] }))).toEqual(bytes(thick.g));
    expect(Math.min(...thick.g.parts.leaves!.positions.filter((_, i) => i % 3 === 1))).toBeGreaterThan(-0.01);
    expect(validate({ ...r, epiphytes: [{ ...e, mass: 1.5 }] }).length).toBe(1);
    expect(normalise({ ...r, epiphytes: [{ type: 'ivy' }] }).epiphytes![0].mass).toBeUndefined();
  });

  it('grows more with more amount, and reaches no higher than its height', () => {
    const r = get('tree', 'oak');
    let last = 0;
    for (const amount of [0.1, 0.3, 0.5, 0.7]) {
      const t = grow({ ...r, epiphytes: [{ type: 'ivy', amount, height: 2, seed: 2 }] }).stats.triangles;
      expect(t).toBeGreaterThanOrEqual(last);
      last = t;
    }
    const host = grow(r).parts.bark!, g = grow({ ...r, epiphytes: [{ type: 'ivy', amount: 0.9, height: 2, seed: 2 }] }).parts.bark!;
    for (let i = host.positions.length + 1; i < g.positions.length; i += 3) expect(g.positions[i]).toBeLessThan(2.1);
  });

  it('every type grows on a tree; moss cushions only above detail 0.4; vine vertices take the host\'s wind', () => {
    const r = get('tree', 'oak'), host = grow(r);
    for (const type of ['moss', 'hanging-moss', 'ivy', 'liana', 'creeper', 'flowering'] as const) {
      const g = grow({ ...r, epiphytes: [{ type, amount: 0.7, height: 6, seed: 1 }] });
      expect(g.stats.triangles, type).toBeGreaterThan(host.stats.triangles);
    }
    const moss = (d: number) => grow({ ...r, detail: d, epiphytes: [{ type: 'moss', amount: 0.8, height: 3, seed: 1 }] }).stats.triangles - grow({ ...r, detail: d }).stats.triangles;
    expect(moss(1)).toBeGreaterThan(0);
    expect(moss(0.4)).toBe(0);
    const w = grow({ ...r, epiphytes: [{ type: 'liana', amount: 0.8, height: 6, seed: 1 }] }).parts.bark!.wind;
    let moving = 0;
    for (let i = host.parts.bark!.wind.length; i < w.length; i += 4) if (w[i + 1] > 0) moving++;
    expect(moving).toBeGreaterThan(0);
  });

  it('hangs a catenary between its ends, about as long as asked', () => {
    const A: V = [0, 0, 0], B: V = [3, 2, 1], pts = catenary(A, B, 1.15, 200);
    expect(pts[0][0]).toBeCloseTo(0, 5); expect(pts[199][1]).toBeCloseTo(2, 2);
    let L = 0;
    for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    expect(L / Math.hypot(3, 2, 1)).toBeCloseTo(1.15, 1);
  });

  it('validates and fills epiphyte entries', () => {
    const r = { version: 1, id: 'x', name: 'X', kind: 'tree', seed: 1 };
    expect(validate({ ...r, epiphytes: [{ type: 'ivy', amount: 0.5 }] })).toEqual([]);
    expect(validate({ ...r, epiphytes: [{ type: 'fern' }] }).length).toBe(1);
    expect(validate({ ...r, kind: 'grass', epiphytes: [] }).length).toBe(1);
    expect(normalise({ ...r, epiphytes: [{ type: 'liana' }] }).epiphytes).toEqual([{ type: 'liana', amount: 0.5, height: 4, seed: 1 }]);
    expect('epiphytes' in normalise(r)).toBe(false);
  });
});
