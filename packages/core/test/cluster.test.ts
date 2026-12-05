// @foliage/core/cluster: solid leaves, the cluster DAG, the cut and the voxel far level.
import { beforeAll, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRandom, grow, type Recipe } from '../src/index';
import {
  buildClusters, selectCut, solidLeaves, solidLeafBlades, solidOutline, voxelise, CLUSTER_FLOATS, CLUSTER_INTS, MAX_TRIANGLES, NO_GROUP, PART_BARK, ROOT_ERROR, VERTEX_STRIDE,
  type ClusteredPlant, type SolidPlant,
} from '../src/cluster';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;

describe('leaf outline agrees with the atlas painter', () => {
  test('five shapes, point for point, against atlas.ts leafOutline / leafPolys', async () => {
    // (atlas.ts is the three.js adapter's; it imports only @foliage/core and ./bark, plain maths, so it loads in Node)
    const atlas = await import('../../three/src/atlas');
    for (const shape of ['ovate', 'white-oak', 'birch', 'palmate', 'pinnate'] as const) {
      const form = atlas.leafForm(shape, 0.8, 0.4, 0, createRandom(7, 'x'), { edge: 'serrate' });
      const mine = solidLeafBlades(shape, 0.8, 0.4, 0, createRandom(7, 'x'), { edge: 'serrate' });
      expect(mine.length).toBe(form.blades.length);
      expect(solidOutline(mine[0], 160)).toEqual(atlas.leafOutline(form, 160));
      const polys = atlas.leafPolys(form, 160), per = mine.length > 1 ? 80 : 160;
      mine.forEach((b, i) => expect(solidOutline(b, per)).toEqual(polys[i]));
    }
  });
});

describe('solid leaves: triangles a leaf by shape', () => {
  // (oak: white-oak lobed, 22 a leaf; birch: 12; a tufted conifer's needles: 1; a bush (hazel, round): 12)
  for (const [id, lo, hi] of [['tree/oak', 22, 22], ['tree/birch', 12, 12], ['tree/norway-spruce', 1, 1], ['bush/hazel', 12, 12]] as const) {
    test(id, () => {
      const r = recipe(id), s = solidLeaves(r, grow(r));
      const per = s.stats.leafTriangles / s.stats.leaves;
      expect(per).toBeGreaterThanOrEqual(lo); expect(per).toBeLessThanOrEqual(hi);
      // (each leaf one piece, its stalk end and length recorded; vertices finite)
      expect(s.pieces.length / 4).toBeGreaterThanOrEqual(s.stats.leaves);
      let finite = true;
      for (let i = 0; i < s.vertices.length; i++) if (!Number.isFinite(s.vertices[i])) finite = false;
      expect(finite).toBe(true);
    });
  }
});

describe('a bush (hazel): clusters and DAG', () => {
  let solid: SolidPlant, plant: ClusteredPlant;
  const r = recipe('bush/hazel');
  beforeAll(() => { solid = solidLeaves(r, grow(r)); plant = buildClusters(solid); });
  const rows = () => plant.clusterInfo.length / CLUSTER_INTS;

  test('deterministic: two builds are byte-identical', () => {
    const again = buildClusters(solidLeaves(r, grow(r)));
    for (const k of ['vertices', 'indices', 'clusters', 'clusterInfo', 'levels'] as const) expect(Buffer.from(again[k].buffer).equals(Buffer.from(plant[k].buffer))).toBe(true);
    const v = voxelise(plant, 64, r), w = voxelise(again, 64, r);
    expect(Buffer.from(v.colour).equals(Buffer.from(w.colour))).toBe(true);
    expect(Buffer.from(v.normal).equals(Buffer.from(w.normal))).toBe(true);
  });

  test('every cluster holds 1 to 128 triangles of one part; leaves are real triangles', () => {
    for (let i = 0; i < rows(); i++) { const n = plant.clusterInfo[i * CLUSTER_INTS + 1]; expect(n).toBeGreaterThan(0); expect(n).toBeLessThanOrEqual(MAX_TRIANGLES); }
    expect(solid.stats.leaves).toBeGreaterThan(solid.stats.cards);
    expect(solid.stats.leafTriangles / solid.stats.leaves).toBeGreaterThanOrEqual(8);
    expect(solid.stats.leafTriangles / solid.stats.leaves).toBeLessThanOrEqual(24);
    // (each level about half the one below, down to a few roots)
    const L = plant.levels;
    expect(L.length / 2).toBeGreaterThan(5);
    for (let l = 1; l < L.length / 2; l++) expect(L[l * 2 + 1]).toBeLessThan(0.75 * L[l * 2 - 1]);
  });

  test('errors are monotonic and lod spheres nest', () => {
    const C = plant.clusters, I = plant.clusterInfo, byGroup = new Map<number, number>();
    for (let i = 0; i < rows(); i++) if (I[i * CLUSTER_INTS + 4] !== NO_GROUP) byGroup.set(I[i * CLUSTER_INTS + 4], i);
    for (let i = 0; i < rows(); i++) {
      const f = i * CLUSTER_FLOATS, pg = I[i * CLUSTER_INTS + 5];
      if (pg === NO_GROUP) { expect(C[f + 9]).toBe(Math.fround(ROOT_ERROR)); continue; }
      expect(C[f + 9]).toBeGreaterThan(C[f + 8]);
      const p = byGroup.get(pg)!, pf = p * CLUSTER_FLOATS;
      expect(C[pf + 8]).toBe(C[f + 9]);
      for (let k = 0; k < 4; k++) expect(C[pf + 10 + k]).toBe(C[f + 14 + k]);
      const d = Math.hypot(C[f + 14] - C[f + 10], C[f + 15] - C[f + 11], C[f + 16] - C[f + 12]);
      expect(d + C[f + 13]).toBeLessThanOrEqual(C[f + 17] * (1 + 1e-5) + 1e-5);
    }
  });

  test('the cut at threshold 0 is every finest triangle exactly once', () => {
    const cut = selectCut(plant, [0, 1, 6], 1000, 0);
    const key = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y).join(',');
    const want: string[] = [];
    for (let t = 0; t < solid.indices.length; t += 3) want.push(key(solid.indices[t], solid.indices[t + 1], solid.indices[t + 2]));
    const got: string[] = [];
    for (const i of cut) {
      expect(plant.clusterInfo[i * CLUSTER_INTS + 2]).toBe(0);
      const f = plant.clusterInfo[i * CLUSTER_INTS], n = plant.clusterInfo[i * CLUSTER_INTS + 1];
      for (let t = 0; t < n; t++) got.push(key(plant.indices[f + t * 3], plant.indices[f + t * 3 + 1], plant.indices[f + t * 3 + 2]));
    }
    expect(got.sort()).toEqual(want.sort());
  });

  test('coarse cuts mix levels without cracks in the bark', () => {
    const P = plant.vertices, S = VERTEX_STRIDE;
    const pos = (v: number) => `${P[v * S]},${P[v * S + 1]},${P[v * S + 2]}`;
    // (open edges, by position, of the bark a cut draws)
    const open = (cut: number[]) => {
      const n = new Map<string, number>();
      for (const i of cut) {
        if (plant.clusterInfo[i * CLUSTER_INTS + 3] !== PART_BARK) continue;
        const f = plant.clusterInfo[i * CLUSTER_INTS], c = plant.clusterInfo[i * CLUSTER_INTS + 1];
        for (let t = 0; t < c; t++) for (let e = 0; e < 3; e++) {
          const a = pos(plant.indices[f + t * 3 + e]), b = pos(plant.indices[f + t * 3 + (e + 1) % 3]), k = a < b ? `${a}|${b}` : `${b}|${a}`;
          n.set(k, (n.get(k) ?? 0) + 1);
        }
      }
      return new Set([...n].filter(([, c]) => c === 1).map(([k]) => k));
    };
    const fine = open(selectCut(plant, [0, 1, 6], 1000, 0));
    let mixed = 0;
    for (const [eye, thr] of [[[0, 1.5, 4], 1], [[3, 1, 3], 4], [[0, 1, 12], 2], [[1, 2, 2.5], 8]] as const) {
      const cut = selectCut(plant, eye as [number, number, number], 1000, thr);
      const levels = new Set(cut.map((i) => plant.clusterInfo[i * CLUSTER_INTS + 2]));
      if (levels.size > 1) mixed++;
      const cracks = [...open(cut)].filter((k) => !fine.has(k));
      expect(cracks.length).toBe(0);
    }
    expect(mixed).toBeGreaterThan(0);
  });

  test('voxel far level: sparse 8³ bricks round the surface', () => {
    const v = voxelise(plant, 96, r);
    expect(v.bricks.length / 3).toBeGreaterThan(10);
    expect(v.colour.length).toBe((v.bricks.length / 3) * 512 * 4);
    expect(Math.max(...v.dims)).toBe(96);
    let filled = 0;
    for (let i = 3; i < v.colour.length; i += 4) if (v.colour[i]) filled++;
    // (every stored brick holds surface; the surface is a thin share of the box)
    expect(filled).toBeGreaterThanOrEqual(v.bricks.length / 3);
    expect(filled).toBeLessThan(0.5 * v.dims[0] * v.dims[1] * v.dims[2]);
  });
});
