// T-1142 measurement, not a check: what the view-dependent mask (cluster-inner.ts directionMasks) skips, for the
// forest's four species, by level, from the side, from 30 degrees above and from the sun's height, and what that costs
// the picture: each level drawn alone orthographically with a depth buffer, the pixels whose front leaf belonged to a
// skipped cluster (they change) and the pixels left uncovered (sky through). Runs only with MASK_MEASURE=1.
import { describe, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { buildClusters, CLUSTER_INTS, REC_FLOATS, TPL_FLOATS, type ClusteredPlant } from '../src/cluster';
import { directionMasks, maskBin, maskHas } from '../src/cluster-inner';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const IDS = (process.env.MASK_IDS ?? 'tree/oak,tree/birch,tree/norway-spruce,bush/hazel').split(',');
const deg = Math.PI / 180;
const dirAt = (elev: number, az: number) => [Math.cos(elev * deg) * Math.cos(az * deg), Math.sin(elev * deg), Math.cos(elev * deg) * Math.sin(az * deg)];

/** Z-buffered orthographic raster of the given clusters' records/triangles along `dir` (toward the eye): per pixel the
 * cluster in front (or -1). Half-space fill at pixel centres (Pineda 1988). */
function front(p: ClusteredPlant, rows: number[], dir: number[], px: number): Int32Array {
  const l = Math.hypot(dir[0], dir[1], dir[2]), D = dir.map((x) => x / l);
  const up = Math.abs(D[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let U = [up[1] * D[2] - up[2] * D[1], up[2] * D[0] - up[0] * D[2], up[0] * D[1] - up[1] * D[0]];
  const ul = Math.hypot(U[0], U[1], U[2]); U = U.map((x) => x / ul);
  const V = [D[1] * U[2] - D[2] * U[1], D[2] * U[0] - D[0] * U[2], D[0] * U[1] - D[1] * U[0]];
  const { min, max } = p.bounds, c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2), r = Math.hypot(max[0] - c[0], max[1] - c[1], max[2] - c[2]);
  const s = px / (2 * r), id = new Int32Array(px * px).fill(-1), z = new Float32Array(px * px).fill(-Infinity);
  const proj = (q: number[]): number[] => { const d = [q[0] - c[0], q[1] - c[1], q[2] - c[2]]; return [(d[0] * U[0] + d[1] * U[1] + d[2] * U[2]) * s + px / 2, (d[0] * V[0] + d[1] * V[1] + d[2] * V[2]) * s + px / 2, d[0] * D[0] + d[1] * D[1] + d[2] * D[2]]; };
  const tri = (a: number[], b: number[], e: number[], who: number) => {
    const ar = (b[0] - a[0]) * (e[1] - a[1]) - (b[1] - a[1]) * (e[0] - a[0]);
    if (Math.abs(ar) < 1e-12) return;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], e[0]))), x1 = Math.min(px - 1, Math.ceil(Math.max(a[0], b[0], e[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], e[1]))), y1 = Math.min(px - 1, Math.ceil(Math.max(a[1], b[1], e[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const w0 = ((b[0] - X) * (e[1] - Y) - (b[1] - Y) * (e[0] - X)) / ar, w1 = ((e[0] - X) * (a[1] - Y) - (e[1] - Y) * (a[0] - X)) / ar, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const zz = w0 * a[2] + w1 * b[2] + w2 * e[2], i = y * px + x;
      if (zz > z[i]) { z[i] = zz; id[i] = who; }
    }
  };
  const L = p.leaves, I = p.clusterInfo, P = p.vertices;
  for (const cr of rows) {
    const o = cr * CLUSTER_INTS;
    if (I[o + 7] && L) {
      const kind = I[o + 7] - 1;
      for (let rr = I[o]; rr < I[o] + I[o + 6]; rr++) {
        const q = rr * REC_FLOATS, R = L.records, t = (kind * L.variants + Math.round(R[q + 17])) * 4;
        const v0 = L.tpl[t], nv = L.tpl[t + 1], i0 = L.tpl[t + 2], nt = L.tpl[t + 3];
        const A = [R[q + 4] * R[q + 8] - R[q + 5] * R[q + 7], R[q + 5] * R[q + 6] - R[q + 3] * R[q + 8], R[q + 3] * R[q + 7] - R[q + 4] * R[q + 6]];
        const pts: number[][] = [];
        for (let v = 0; v < nv; v++) { const g = (v0 + v) * TPL_FLOATS, T = L.tplVertices; pts.push(proj([0, 1, 2].map((k) => R[q + k] + A[k] * T[g] * R[q + 10] + R[q + 3 + k] * T[g + 1] * R[q + 9] + R[q + 6 + k] * T[g + 2] * R[q + 9]))); }
        for (let k = 0; k < nt; k++) tri(pts[L.tplIndices[i0 + k * 3]], pts[L.tplIndices[i0 + k * 3 + 1]], pts[L.tplIndices[i0 + k * 3 + 2]], cr);
      }
      continue;
    }
    for (let i = I[o]; i < I[o] + I[o + 1] * 3; i += 3) {
      const g = (k: number) => { const v = p.indices[i + k] * 16; return proj([P[v], P[v + 1], P[v + 2]]); };
      tri(g(0), g(1), g(2), cr);
    }
  }
  return id;
}

describe.skipIf(!process.env.MASK_MEASURE)('view-dependent mask: safe share skipped', () => {
  for (const id of IDS) test(id, () => {
    const r = recipe(id);
    const plant = buildClusters(r, grow({ ...r, detail: 1 }), { instanced: true });
    const opt = { directions: Number(process.env.MASK_D ?? 192), margin: Number(process.env.MASK_M ?? 6), resolution: Number(process.env.MASK_RES ?? 24), threshold: Number(process.env.MASK_TH ?? 0.05), ...(process.env.MASK_RHO ? { rho: Number(process.env.MASK_RHO) } : {}), ...(process.env.MASK_NEAREST ? { nearest: true } : {}) };
    const t0 = performance.now();
    const m = directionMasks(plant, opt);
    const ms = performance.now() - t0;
    const I = plant.clusterInfo, n = I.length / CLUSTER_INTS;
    const lines = [`${id}: ${n} clusters, mask ${ms.toFixed(0)} ms (${JSON.stringify(opt)})`];
    const sets: [string, number[][]][] = [
      ['side', Array.from({ length: 24 }, (_, k) => dirAt(0, k * 15))],
      ['10 below', Array.from({ length: 24 }, (_, k) => dirAt(-10, k * 15))],
      ['30 above', Array.from({ length: 24 }, (_, k) => dirAt(30, k * 15))],
      ['sun 47', Array.from({ length: 24 }, (_, k) => dirAt(47, k * 15))],
    ];
    const tris = (c: number) => I[c * CLUSTER_INTS + 1];
    lines.push('  level clusters   tris(k) | skipped: clusters% / tris%  for ' + sets.map((s) => s[0]).join(' | '));
    for (let lv = 0; lv < Math.min(10, plant.levels.length / 2); lv++) {
      const rows = [...Array(n).keys()].filter((c) => I[c * CLUSTER_INTS + 2] === lv);
      const T = rows.reduce((s, c) => s + tris(c), 0);
      const cols = sets.map(([, ds]) => {
        let sc = 0, st = 0;
        for (const d of ds) { const b = maskBin(d[0], d[1], d[2]); for (const c of rows) if (!maskHas(m[c * 2], m[c * 2 + 1], b)) { sc++; st += tris(c); } }
        return `${(100 * sc / ds.length / rows.length).toFixed(1).padStart(5)} / ${(100 * st / ds.length / T).toFixed(1).padStart(5)}`;
      });
      lines.push(`  L${lv} ${String(rows.length).padStart(7)} ${(T / 1000).toFixed(0).padStart(8)}  | ${cols.join(' | ')}`);
    }
    // (the picture: levels 2, 3, 5 drawn alone, the pixels that change and the pixels uncovered, worst of 8 azimuths)
    const PX = Number(process.env.MASK_PX ?? 384);
    for (const lv of [2, 3, 5]) {
      const rows = [...Array(n).keys()].filter((c) => I[c * CLUSTER_INTS + 2] === lv);
      if (!rows.length) continue;
      const out: string[] = [];
      for (const [name, el] of [['side', 0], ['30 above', 30], ['sun 47', 47], ['top', 89]] as [string, number][]) {
        let worstCh = 0, worstUn = 0;
        for (let az = 0; az < 360; az += 45) {
          const d = dirAt(el, az + 7), b = maskBin(d[0], d[1], d[2]);
          const all = front(plant, rows, d, PX), kept = front(plant, rows.filter((c) => maskHas(m[c * 2], m[c * 2 + 1], b)), d, PX);
          let cov = 0, ch = 0, un = 0;
          for (let i = 0; i < all.length; i++) { if (all[i] >= 0) { cov++; if (all[i] !== kept[i]) ch++; if (kept[i] < 0) un++; } }
          worstCh = Math.max(worstCh, ch / cov); worstUn = Math.max(worstUn, un / cov);
        }
        out.push(`${name} changed ${(100 * worstCh).toFixed(2)}% uncovered ${(100 * worstUn).toFixed(3)}%`);
      }
      lines.push(`  picture L${lv} (worst of 8 azimuths, of covered pixels): ${out.join(' | ')}`);
    }
    console.log(lines.join('\n'));
  }, 1200000);
});
