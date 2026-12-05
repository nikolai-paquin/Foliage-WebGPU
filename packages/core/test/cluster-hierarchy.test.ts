// @foliage/core/cluster (T-1124): the hierarchy goes all the way down, far cuts stay small, tufted conifers carry
// their painted needles, and a build hands its buffers to a worker.
import { beforeAll, describe, expect, test } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { buildClusters, selectCut, solidLeaves, soupAt, transferables, CLUSTER_INTS, CLUSTER_FLOATS, LEAF_PX_PER_CUT, NO_GROUP, REC_FLOATS, ROOT_ERROR, type ClusteredPlant } from '../src/cluster';
import { tuftMode, tuftRow } from '../src/cluster-tuft';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
// (a 1280 × 800 view at 50 degrees vertical field of view)
const PROJ = 800 / (2 * Math.tan((25 * Math.PI) / 180));
const cutTriangles = (p: ClusteredPlant, d: number, px: number) => {
  const eye: [number, number, number] = [d, p.bounds.max[1] / 2, 0];
  return selectCut(p, eye, PROJ, px).reduce((s, i) => s + p.clusterInfo[i * CLUSTER_INTS + 1], 0);
};
const roots = (p: ClusteredPlant) => {
  let n = 0, tris = 0;
  for (let i = 0; i < p.clusterInfo.length / CLUSTER_INTS; i++) if (p.clusters[i * 20 + 9] >= Math.fround(ROOT_ERROR)) { n++; tris += p.clusterInfo[i * CLUSTER_INTS + 1]; }
  return { n, tris };
};

describe('hazel: the hierarchy goes all the way down', () => {
  let plant: ClusteredPlant;
  const r = recipe('bush/hazel');
  beforeAll(() => { plant = buildClusters(solidLeaves(r, grow(r))); });

  test('a handful of root clusters, a few hundred triangles', () => {
    const { n, tris } = roots(plant);
    expect(n).toBeLessThanOrEqual(4);
    expect(tris).toBeLessThanOrEqual(400);
  });

  test('cut sizes stay under their bounds (measured 2026-12-01, about 1.25 times over)', () => {
    // (4 px: 39,645 at 10 m, 5,677 at 30 m, 1,056 at 60 m, 350 at 120 m, 232 beyond; 1 px at 500 m: 232)
    const bound4: [number, number][] = [[10, 50000], [30, 7500], [60, 1400], [120, 450], [250, 300], [500, 300]];
    for (const [d, b] of bound4) expect(cutTriangles(plant, d, 4)).toBeLessThanOrEqual(b);
    expect(cutTriangles(plant, 500, 1)).toBeLessThanOrEqual(300);
    // (and the cut thins as the plant goes away)
    expect(cutTriangles(plant, 250, 4)).toBeLessThan(cutTriangles(plant, 30, 4));
  });

  test('transferables: the five arrays, each its own whole buffer', () => {
    const t = transferables(plant);
    expect(t.length).toBe(5);
    expect(new Set(t).size).toBe(5);
    for (const [a, b] of [[plant.vertices, t[0]], [plant.indices, t[1]], [plant.clusters, t[2]], [plant.clusterInfo, t[3]], [plant.levels, t[4]]] as const) expect(a.byteLength).toBe(b.byteLength);
  });
});

describe('tufted conifers carry their painted needles', () => {
  test('tuft rows: spruce about 116 needles a row, pine 56', () => {
    const spruce = tuftRow(1, 2, tuftMode('needle'), 0.6), pine = tuftRow(1, 2, tuftMode('pine'), 0.8);
    expect(spruce.length).toBeGreaterThan(90); expect(spruce.length).toBeLessThan(140);
    expect(pine.length).toBe(56);
    expect(tuftMode('scale')).toBe(-1);
  });

  test('norway spruce: every needle of every tuft card at the default budget, thinned and widened under a small one', () => {
    const r = recipe('tree/norway-spruce'), g = grow(r);
    const full = solidLeaves(r, g);
    // (8,343 tuft cards; at least 100 needles each on average, one triangle each)
    expect(full.stats.leaves / full.stats.cards).toBeGreaterThan(100);
    expect(full.stats.leafTriangles).toBe(full.stats.leaves);
    const small = solidLeaves(r, g, { leafTriangles: 200000 });
    expect(small.stats.leafTriangles).toBeLessThanOrEqual(200000 * 1.05);
    expect(small.stats.leafTriangles).toBeGreaterThan(200000 * 0.9);
    expect(small.stats.leafScale).toBeGreaterThan(2);
  });

  test('a small spruce build still ends in a handful of roots, and its far cut is small', () => {
    const r = recipe('tree/norway-spruce'), p = buildClusters(solidLeaves(r, grow(r), { leafTriangles: 200000 }));
    const { n, tris } = roots(p);
    expect(n).toBeLessThanOrEqual(4);
    expect(tris).toBeLessThanOrEqual(512);
    expect(cutTriangles(p, 500, 4)).toBeLessThanOrEqual(2000);
  });
});

// T-1132: instanced leaves. Every leaf a card stands for at life size, as records placing one template a shape.
describe('instanced leaves (records)', () => {
  const build = (id: string) => { const r = recipe(id); const solid = solidLeaves(r, grow({ ...r, detail: 1 }), { instanced: true }); return { solid, plant: buildClusters(solid) }; };
  let hazel: ReturnType<typeof build>;
  beforeAll(() => { hazel = build('bush/hazel'); });
  test('no leaf triangles stored; records at life size; byte-identical twice', () => {
    const { solid, plant } = hazel, l = plant.leaves!;
    expect(l).toBeTruthy();
    expect(solid.stats.leafScale).toBe(1);
    expect(solid.leafRecords!.records.length / REC_FLOATS).toBe(solid.stats.leaves);
    const again = build('bush/hazel').plant;
    for (const k of ['vertices', 'indices', 'clusters', 'clusterInfo', 'levels'] as const) expect(Buffer.from(again[k].buffer).equals(Buffer.from(plant[k].buffer))).toBe(true);
    expect(Buffer.from(again.leaves!.records.buffer).equals(Buffer.from(l.records.buffer))).toBe(true);
  });
  // T-1134: the forest draws all variants of a leaf kind with one instanced draw of ONE index list
  test('every variant of a leaf kind shares one index list, each triangle facing up in every variant', () => {
    for (const id of ['bush/hazel', 'tree/oak', 'tree/birch']) {
      const r = recipe(id), L = solidLeaves(r, grow({ ...r, detail: 1 }), { instanced: true, leavesPerCard: 1 } as never).leafRecords!;
      const V = L.variants, T = L.tpl.length / 4;
      for (let k = 0; k < T / V; k++) {
        const t0 = k * V, list = (t: number) => Array.from(L.tplIndices.subarray(L.tpl[t * 4 + 2], L.tpl[t * 4 + 2] + L.tpl[t * 4 + 3] * 3));
        for (let v = 1; v < V; v++) { expect(L.tpl[(t0 + v) * 4 + 1]).toBe(L.tpl[t0 * 4 + 1]); expect(list(t0 + v)).toEqual(list(t0)); }
        if (k > 0) continue;
        for (let v = 0; v < V; v++) {
          const p = L.tplVertices, b = L.tpl[(t0 + v) * 4] * 8, ix = list(t0 + v);
          for (let i = 0; i < ix.length; i += 3) {
            const [a, c, d] = [ix[i], ix[i + 1], ix[i + 2]].map((j) => b + j * 8);
            expect((p[c] - p[a]) * (p[d + 1] - p[a + 1]) - (p[c + 1] - p[a + 1]) * (p[d] - p[a])).toBeGreaterThanOrEqual(-1e-9);
          }
        }
      }
    }
  });
  test('the cut at threshold 0 is level 0 and holds every record once, full template', () => {
    const { solid, plant } = hazel, I = plant.clusterInfo;
    const seen = new Uint8Array(solid.stats.leaves);
    for (const c of selectCut(plant, [3, 2, 0], PROJ, 0)) {
      const o = c * CLUSTER_INTS;
      expect(I[o + 2]).toBe(0);
      if (!I[o + 7]) continue;
      expect(I[o + 7]).toBe(1);
      for (let r = I[o]; r < I[o] + I[o + 6]; r++) seen[r]++;
    }
    expect(seen.every((x) => x === 1)).toBe(true);
  });
  test('record clusters: 1..128 triangles; errors monotonic; lod spheres nest; a handful of roots', () => {
    const { plant } = hazel, C = plant.clusters, I = plant.clusterInfo, n = I.length / CLUSTER_INTS;
    const byGroup = new Map<number, number>();
    for (let i = 0; i < n; i++) if (I[i * CLUSTER_INTS + 4] !== NO_GROUP) byGroup.set(I[i * CLUSTER_INTS + 4], i);
    for (let i = 0; i < n; i++) {
      const o = i * CLUSTER_INTS, f = i * CLUSTER_FLOATS;
      expect(I[o + 1]).toBeGreaterThan(0); expect(I[o + 1]).toBeLessThanOrEqual(128);
      if (I[o + 5] === NO_GROUP) continue;
      expect(C[f + 9]).toBeGreaterThan(C[f + 8]);
      const pf = byGroup.get(I[o + 5])! * CLUSTER_FLOATS;
      expect(C[pf + 8]).toBe(C[f + 9]);
      const d = Math.hypot(C[f + 10] - C[f + 14], C[f + 11] - C[f + 15], C[f + 12] - C[f + 16]);
      expect(d + C[f + 13]).toBeLessThanOrEqual(C[f + 17] * (1 + 1e-5) + 1e-5);
    }
    expect(roots(plant).n).toBeLessThanOrEqual(4);
    expect(cutTriangles(plant, 500, 4)).toBeLessThanOrEqual(2000);
  });
  test('soupAt places the records: finite, and the finest soup has every leaf triangle', () => {
    const { solid, plant } = hazel, s = soupAt(plant, 0);
    expect(s.part.length).toBe(plant.levels[1]);
    let finite = true;
    for (const x of s.vertices) if (!Number.isFinite(x)) { finite = false; break; }
    expect(finite).toBe(true);
    expect(solid.stats.leafTriangles).toBe(solid.stats.leaves * plant.leaves!.tpl[3]);
  });
  // T-1137: a thinned level's error is its largest leaf's length over LEAF_PX_PER_CUT (Cook et al. 2007: thin until
  // the enlarged leaf reaches a set size on screen), so at a cut of c px no enlarged leaf is drawn longer than
  // c x LEAF_PX_PER_CUT px; and the cuts are smaller than the old model's (half the length, leafPx 2) at every distance
  test('thinned leaves: drawn no longer than the cut times LEAF_PX_PER_CUT; cuts below the old model', () => {
    const { plant } = hazel, C = plant.clusters, I = plant.clusterInfo, l = plant.leaves!, n = I.length / CLUSTER_INTS;
    expect(LEAF_PX_PER_CUT).toBe(3);
    for (let i = 0; i < n; i++) {
      const o = i * CLUSTER_INTS;
      if (I[o + 7] !== 2 || I[o + 2] < 2) continue;
      let len = 0;
      for (let r = I[o]; r < I[o] + I[o + 6]; r++) len = Math.max(len, l.records[r * REC_FLOATS + 9] * l.length);
      expect(len).toBeLessThanOrEqual(C[i * CLUSTER_FLOATS + 8] * LEAF_PX_PER_CUT * (1 + 1e-4));
    }
    const r = recipe('bush/hazel'), old = buildClusters(r, grow({ ...r, detail: 1 }), { instanced: true, leafPx: 2 });
    for (const d of [10, 30, 60, 120]) expect(cutTriangles(plant, d, 4)).toBeLessThanOrEqual(cutTriangles(old, d, 4));
    // (levels are steps of two, so one distance may not move; summed over 10 to 120 m the cut is smaller)
    const sum = (p: ClusteredPlant) => [10, 15, 20, 30, 45, 60, 90, 120].reduce((t, d) => t + cutTriangles(p, d, 4), 0);
    expect(sum(plant)).toBeLessThan(sum(old) * 0.85);
  });
  // (figures for the report: FOLIAGE_MEASURE=1 npx vitest run packages/core/test/cluster-hierarchy)
  test.runIf(!!process.env.FOLIAGE_MEASURE)('measure four species', () => {
    for (const id of (process.env.FOLIAGE_IDS ?? 'tree/oak,tree/birch,bush/hazel,tree/norway-spruce,tree/scots-pine').split(',')) {
      const t0 = performance.now(), b = build(id), t1 = performance.now(), l = b.plant.leaves!;
      const lv = Array.from({ length: b.plant.levels.length / 2 }, (_, i) => b.plant.levels[i * 2 + 1]);
      (globalThis as any).__m = ((globalThis as any).__m ?? '') + id + ' ' + JSON.stringify({ leaves: b.solid.stats.leaves, perCard: b.solid.stats.perClusterCard, tplTris: l.tpl[3], records: l.records.length / REC_FLOATS, finest: b.plant.levels[1], levels: lv.length, perLevel: lv.join('/'),
        clusters: b.plant.clusterInfo.length / 8, roots: roots(b.plant), ms: Math.round(t1 - t0), MB: (b.plant.stats.bytes / 1e6).toFixed(1),
        err: lv.map((_, L) => { let lo = Infinity, hi = 0; for (let i = 0; i < b.plant.clusterInfo.length / 8; i++) if (b.plant.clusterInfo[i * 8 + 2] === L && b.plant.clusterInfo[i * 8 + 7]) { lo = Math.min(lo, b.plant.clusters[i * 20 + 8]); hi = Math.max(hi, b.plant.clusters[i * 20 + 8]); } return lo.toFixed(3) + '-' + hi.toFixed(3); }).join(' '),
        sizes: (() => { const R = l.records; let a = 0, c = 0; const n = b.solid.stats.leaves; for (let i = 0; i < n; i++) { a += R[i * 24 + 9]; c += R[i * 24 + 10]; } return [a / n, c / n, l.length, l.width, l.kiteError]; })(),
        cut4: [3, 10, 30, 60, 120, 250].map((d) => cutTriangles(b.plant, d, 4)).join('/') }) + '\n';
      writeFileSync(process.env.FOLIAGE_MEASURE!, (globalThis as any).__m);
    }
  }, 600000);
});
