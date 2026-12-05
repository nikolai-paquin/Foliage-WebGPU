// Clipped shapes (bush.shear): the shell of leaf cards is a closed, evenly dense surface. Each plant is seen along the
// four sides and from above; a pixel inside the envelope's outline is a gap when no card covers it within 6 cm of the
// envelope's surface (so the dark inside would show). Cards are shrunk to 0.6 about their middles, as the painted
// twigs do not fill them. Also: deterministic, within the bush cap, and the foot of a box, hedge or cone meets the ground.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, type BushStructure, type Recipe } from '../src/index';
import { envelopeFits } from '../src/tree';
import { bushPlan } from '../src/grow';

// Gap fraction of a leaf mesh seen along an axis: each triangle shrunk by `k` about its centroid (painted twigs do not
// fill their cards), rasterized orthographically; the silhouette is the convex row-and-column span, eroded by a pixel.
function gaps(pos: ArrayLike<number>, idx: ArrayLike<number>, axis: number, sign: number, cell: number, k = 0.6, deep = 0.05, q?: (p: [number, number, number]) => number): number {
  const [a, b] = axis === 0 ? [2, 1] : axis === 1 ? [0, 2] : [0, 1];
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let v = 0; v < pos.length / 3; v++) for (const [j, c] of [[0, a], [1, b]]) { lo[j] = Math.min(lo[j], pos[v * 3 + c]); hi[j] = Math.max(hi[j], pos[v * 3 + c]); }
  const W = Math.ceil((hi[0] - lo[0]) / cell) + 1, H = Math.ceil((hi[1] - lo[1]) / cell) + 1, g = new Uint8Array(W * H), z = new Float64Array(W * H).fill(-Infinity);
  for (let t = 0; t < idx.length; t += 3) {
    const Z = [0, 1, 2].map((i) => sign * pos[idx[t + i] * 3 + axis]), P = [0, 1, 2].map((i) => [pos[idx[t + i] * 3 + a], pos[idx[t + i] * 3 + b]]), cx = (P[0][0] + P[1][0] + P[2][0]) / 3, cy = (P[0][1] + P[1][1] + P[2][1]) / 3;
    const Q = P.map(([x, y]) => [(cx + (x - cx) * k - lo[0]) / cell, (cy + (y - cy) * k - lo[1]) / cell]);
    const ar = (Q[1][0] - Q[0][0]) * (Q[2][1] - Q[0][1]) - (Q[2][0] - Q[0][0]) * (Q[1][1] - Q[0][1]);
    if (Math.abs(ar) < 1e-9) continue;
    for (let y = Math.floor(Math.min(Q[0][1], Q[1][1], Q[2][1])); y <= Math.ceil(Math.max(Q[0][1], Q[1][1], Q[2][1])); y++)
      for (let x = Math.floor(Math.min(Q[0][0], Q[1][0], Q[2][0])); x <= Math.ceil(Math.max(Q[0][0], Q[1][0], Q[2][0])); x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((Q[1][0] - px) * (Q[2][1] - py) - (Q[2][0] - px) * (Q[1][1] - py)) / ar, w1 = ((Q[2][0] - px) * (Q[0][1] - py) - (Q[0][0] - px) * (Q[2][1] - py)) / ar;
        if (w0 >= 0 && w1 >= 0 && w0 + w1 <= 1) { g[y * W + x] = 1; z[y * W + x] = Math.max(z[y * W + x], w0 * Z[0] + w1 * Z[1] + (1 - w0 - w1) * Z[2]); }
      }
  }
  // (the envelope's outer surface along each pixel's ray, by marching in from outside and bisecting)
  let n = 0, hole = 0;
  const L = Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 2;
  const front = (x: number, y: number): number | null => {
    const at = (d: number) => { const p: [number, number, number] = [0, 0, 0]; p[a] = lo[0] + (x + 0.5) * cell; p[b] = lo[1] + (y + 0.5) * cell; p[axis] = sign * d; return p; };
    const inside = (d: number) => { const p = at(d); return p[1] >= 0 && q!(p) <= 1; };
    let d = L, st = 2 * cell;
    while (d > -L && !inside(d)) d -= st;
    if (d <= -L) return null;
    let o = d + st; for (let i = 0; i < 12; i++) { const m = (o + d) / 2; if (inside(m)) d = m; else o = m; }
    return d;
  };
  const F = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) F[y * W + x] = front(x, y) ?? NaN;
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const s = F[y * W + x];
    if ([s, F[y * W + x - 2], F[y * W + x + 2], F[(y - 2) * W + x], F[(y + 2) * W + x]].some(Number.isNaN)) continue;
    n++;
    if (!g[y * W + x] || z[y * W + x] < s - deep) hole++;
  }
  return n ? hole / n : 1;
}

// Raggedness of a box's or hedge's outline seen along a horizontal axis: covered pixels (cards shrunk as in gaps)
// whose ray misses the envelope grown by `give` (in q, about 2 cm on boxwood), over the covered pixels inside it. Cards
// standing out past a clipped edge (boxwood's ragged top and bottom, round 12) raise it.
function ragged(pos: ArrayLike<number>, idx: ArrayLike<number>, axis: number, cell: number, q: (p: [number, number, number]) => number, give: number): number {
  const [a, b] = axis === 0 ? [2, 1] : axis === 1 ? [0, 2] : [0, 1];
  const lo=[-2,-0.5], hit = new Set<number>(); let out = 0, inn = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const P = [0,1,2].map((i) => [pos[idx[t+i]*3+a], pos[idx[t+i]*3+b]]), cx=(P[0][0]+P[1][0]+P[2][0])/3, cy=(P[0][1]+P[1][1]+P[2][1])/3;
    const Q = P.map(([x,y]) => [(cx+(x-cx)*0.6-lo[0])/cell, (cy+(y-cy)*0.6-lo[1])/cell]);
    const ar=(Q[1][0]-Q[0][0])*(Q[2][1]-Q[0][1])-(Q[2][0]-Q[0][0])*(Q[1][1]-Q[0][1]); if (Math.abs(ar)<1e-9) continue;
    for (let y=Math.floor(Math.min(Q[0][1],Q[1][1],Q[2][1])); y<=Math.ceil(Math.max(Q[0][1],Q[1][1],Q[2][1])); y++) for (let x=Math.floor(Math.min(Q[0][0],Q[1][0],Q[2][0])); x<=Math.ceil(Math.max(Q[0][0],Q[1][0],Q[2][0])); x++) {
      const px=x+0.5, py=y+0.5, w0=((Q[1][0]-px)*(Q[2][1]-py)-(Q[2][0]-px)*(Q[1][1]-py))/ar, w1=((Q[2][0]-px)*(Q[0][1]-py)-(Q[0][0]-px)*(Q[2][1]-py))/ar;
      if (w0>=0&&w1>=0&&w0+w1<=1) hit.add(y*100000+x);
    } }
  for (const k of hit) { const x=k%100000, y=Math.floor(k/100000); let inside=false;
    for (let d=-2; d<=2 && !inside; d+=cell) { const p: [number, number, number] = [0, 0, 0]; p[a]=lo[0]+(x+0.5)*cell; p[b]=lo[1]+(y+0.5)*cell; p[axis]=d; if (p[1] >= -0.01 && q(p) <= give) inside = true; }
    if (inside) inn++; else out++; }
  return out / Math.max(1, inn);
}

const plant = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/bush', id, 'recipe.json'), 'utf8')) as Recipe;
describe('clipped shells', () => {
  for (const id of ['boxwood', 'topiary-ball', 'privet-hedge', 'box-cone']) it(`${id}: closed from every side, deterministic, within the cap`, () => {
    const r = plant(id), bs = r.structure as unknown as BushStructure, pl = bushPlan(bs), q = envelopeFits(pl.bush!, pl.height).q!;
    for (const [d, most] of [[1, 0.05], [0.5, 0.08]]) {
      const g = grow({ ...r, detail: d }), m = g.parts.leaves!;
      for (const [ax, s] of [[0, 1], [0, -1], [2, 1], [2, -1], [1, 1]]) expect(gaps(m.positions, m.indices, ax, s, 0.015, 0.6, 0.06, q)).toBeLessThan(most);
      expect(Object.values(g.parts).reduce((a, p) => a + (p ? p.indices.length / 3 : 0), 0)).toBeLessThanOrEqual(30000);
    }
    expect(grow(r).parts.leaves!.positions).toEqual(grow(r).parts.leaves!.positions);
    // (a footed shape's cards reach down to within 2 cm of the ground)
    if (bs.envelope !== 'ball') expect(Math.min(...grow(r).parts.leaves!.positions.filter((_, i) => i % 3 === 1))).toBeLessThan(0.02);
  });
  // (a box's and a hedge's faces are flat and their edges crisp: fewer holes where the dark inside shows, measured
  // stricter than above, cards shrunk to half and 3 cm deep, and no cards standing out past the outline; boxwood
  // before round 13 gave 0.108 holes and 0.082 ragged, which these catch)
  for (const id of ['boxwood', 'privet-hedge']) it(`${id}: flat faces closed and edges crisp`, () => {
    const r = plant(id), pl = bushPlan(r.structure as unknown as BushStructure), q = envelopeFits(pl.bush!, pl.height).q!;
    const m = grow({ ...r, detail: 1 }).parts.leaves!;
    for (const [ax, s] of [[0, 1], [2, 1], [1, 1]]) expect(gaps(m.positions, m.indices, ax, s, 0.015, 0.5, 0.03, q)).toBeLessThan(0.07);
    for (const ax of [0, 2]) expect(ragged(m.positions, m.indices, ax, 0.01, q, 1.05)).toBeLessThan(0.06);
  });
});

