// Broadleaf crowns (round r11-crowns): cluster cards as crossed pairs varied in orientation, so no side or top view
// sees most of them edge-on; every blossom card hangs from a twig; clipped boxes, hedges and cones meet the ground all
// round; the finest twigs keep a minimum width in a leafy crown.
import { describe, expect, it } from 'vitest';
// (the root-net trees, maple, plane, linden, chestnut, ancient oak, grow their root net from the add-on: T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, normalise } from '../src/index';
import type { PlantGeometry } from '../src/geometry';

const load = (kind: string, id: string) => normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')));
const tris = (g: PlantGeometry, part: 'leaves' | 'bark') => {
  const m = g.parts[part]!, P = m.positions, I = m.indices, out: { c: number[]; n: number[]; a: number; e: number }[] = [];
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]);
    const w = [P[c] - P[b], P[c + 1] - P[b + 1], P[c + 2] - P[b + 2]];
    if (l > 0) out.push({ c: [0, 1, 2].map((k) => (P[a + k] + P[b + k] + P[c + k]) / 3), n: n.map((x) => x / l), a: l / 2, e: Math.min(Math.hypot(...u), Math.hypot(...v), Math.hypot(...w)) });
  }
  return out;
};

describe('broadleaf crowns', () => {
  for (const id of ['aspen', 'birch', 'maple-autumn', 'beech']) {
    it(`${id}: no side or top view sees most of the leaf cards edge-on`, () => {
      const t = tris(grow(load('tree', id)), 'leaves'), total = t.reduce((s, x) => s + x.a, 0);
      for (let k = 0; k <= 8; k++) {
        const v = k === 8 ? [0, 1, 0] : [Math.cos(k * 0.785), 0, Math.sin(k * 0.785)];
        const edge = t.reduce((s, x) => s + (Math.abs(x.n[0] * v[0] + x.n[1] * v[1] + x.n[2] * v[2]) < 0.25 ? x.a : 0), 0);
        // (a hanging birch's cards are upright, so from straight above a share of them is edge-on: still not most)
        expect(edge / total).toBeLessThan(k === 8 ? 0.45 : 0.3);
      }
    });
  }

  it('aspen: the finest twigs of a leafy crown are at least half a museum pixel across', () => {
    const g = grow(load('tree', 'aspen')), px = g.bounds.max[1] / 700;
    // (a twig's ring has sides of r·√3 at least, r a quarter of a pixel or more: hardly any bark edge is shorter)
    const t = tris(g, 'bark');
    expect(t.filter((x) => x.e < 0.25 * px * Math.sqrt(3) * 0.95).length / t.length).toBeLessThan(0.1);
  });

  for (const id of ['cherry-blossom', 'weeping-cherry']) {
    it(`${id}: every blossom card starts at a twig`, () => {
      const g = grow(load('tree', id)), B = g.parts.bark!.positions, L = g.parts.leaves!, P = L.positions;
      // (bark vertices hashed in 5 cm cells; each leaf triangle's nearest corner must lie within 35 cm of a bark vertex, which sit only at its rings)
      const cell = 0.05, grid = new Map<string, number[]>(), key = (x: number, y: number, z: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
      for (let i = 0; i < B.length; i += 3) { const k = key(B[i], B[i + 1], B[i + 2]); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); }
      const near = (x: number, y: number, z: number) => {
        let best = Infinity;
        const [cx, cy, cz] = [x, y, z].map((v) => Math.floor(v / cell));
        for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) for (let k = -5; k <= 5; k++) for (const b of grid.get(`${cx + i},${cy + j},${cz + k}`) ?? []) best = Math.min(best, Math.hypot(B[b] - x, B[b + 1] - y, B[b + 2] - z));
        return best;
      };
      let far = 0;
      for (let t = 0; t < L.indices.length; t += 3) {
        const d = Math.min(...[0, 1, 2].map((j) => { const v = L.indices[t + j] * 3; return near(P[v], P[v + 1], P[v + 2]); }));
        if (d > 0.35) far++;
      }
      expect(far).toBe(0);
    });
  }

  for (const id of ['boxwood', 'privet-hedge', 'box-cone']) {
    it(`${id}: the clipped shell meets the ground all round`, () => {
      const g = grow(load('bush', id)), P = g.parts.leaves!.positions, H = g.bounds.max[1];
      const cx = (g.bounds.max[0] + g.bounds.min[0]) / 2, cz = (g.bounds.max[2] + g.bounds.min[2]) / 2, ax = (g.bounds.max[0] - g.bounds.min[0]) / 2, az = (g.bounds.max[2] - g.bounds.min[2]) / 2;
      // (in each of 24 directions round the foot, some leaf within 8% of the height of the ground reaches 75% of the
      // way out to the shape's side)
      const reach = new Array(24).fill(0);
      for (let i = 0; i < P.length; i += 3) {
        if (P[i + 1] > 0.08 * H) continue;
        const x = (P[i] - cx) / ax, z = (P[i + 2] - cz) / az, s = Math.floor(((Math.atan2(z, x) / (2 * Math.PI)) + 1) * 24) % 24;
        reach[s] = Math.max(reach[s], Math.max(Math.abs(x), Math.abs(z)));
      }
      expect(Math.min(...reach)).toBeGreaterThan(0.75);
    });
  }
});
