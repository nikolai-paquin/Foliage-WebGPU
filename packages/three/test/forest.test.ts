// The cluster forest's CPU side (packages/three/src/forest/pack.ts): the packed vertices keep what the shader reads,
// packing is deterministic, and the level bound the culling pass uses never skips a level the cut needs (checked
// against core's selectCut, the reference for the cut, at many eyes).
import { describe, expect, it } from 'vitest';
import { grow, normalise, type Recipe } from '@foliage/core';
import { buildClusters, selectCut, CLUSTER_FLOATS, type ClusteredPlant } from '@foliage/core/cluster';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LEVEL_FLOATS, packForest, unpackVertex, PACKED_WORDS } from '../src/forest/pack';

const recipe = (id: string, kind = 'bush') => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
let hazel: ClusteredPlant | null = null;
const plant = () => (hazel ??= buildClusters(recipe('hazel'), grow({ ...recipe('hazel'), detail: 0.5 }), { leafTriangles: 40000 }));

describe('cluster forest packing', () => {
  it('packs vertices to 8 words and keeps position, uv, normal, wind, occlusion and tint', () => {
    const p = plant(), f = packForest([p]);
    expect(f.vertices.length).toBe((p.vertices.length / 16) * PACKED_WORDS);
    for (let i = 0; i < p.vertices.length / 16; i += 97) {
      const u = unpackVertex(f.vertices, i * PACKED_WORDS), o = i * 16;
      for (let k = 0; k < 3; k++) expect(u[k]).toBe(p.vertices[o + k]);
      expect(u[6]).toBe(p.vertices[o + 6]); expect(u[7]).toBe(p.vertices[o + 7]);
      for (let k = 0; k < 3; k++) expect(Math.abs(u[3 + k] - p.vertices[o + 3 + k])).toBeLessThan(2.5e-3);
      for (let k = 0; k < 4; k++) expect(Math.abs(u[8 + k] - p.vertices[o + 8 + k])).toBeLessThan(k % 2 ? 4.5e-3 : 2.5e-3);
      expect(Math.abs(u[12] - Math.min(1, p.vertices[o + 12]))).toBeLessThan(1e-4); expect(Math.abs(u[13] - p.vertices[o + 13])).toBeLessThan(1e-4);
    }
  });

  it('is deterministic and makes indices and cluster starts global across species', () => {
    const p = plant(), a = packForest([p, p]), b = packForest([p, p]);
    expect(Buffer.from(a.vertices.buffer).equals(Buffer.from(b.vertices.buffer))).toBe(true);
    expect(Buffer.from(a.indices.buffer).equals(Buffer.from(b.indices.buffer))).toBe(true);
    const nv = p.vertices.length / 16, nc = p.clusterInfo.length / 8;
    expect(a.indices[p.indices.length]).toBe(p.indices[0] + nv);
    expect(a.info[nc * 4]).toBe(p.clusterInfo[0] + p.indices.length);
    expect(a.species[8]).toBe(nc);
  });

  it('the level bound never skips a level the cut draws', () => {
    const p = plant(), f = packForest([p]), L = p.levels.length / 2, P = 700;
    let checked = 0;
    for (const T of [0.5, 1, 4, 16]) for (const d of [0.5, 3, 10, 30, 80, 200, 600]) for (const a of [0, 2, 4]) {
      const eye: [number, number, number] = [Math.cos(a) * d, 1.5, Math.sin(a) * d], dO = Math.hypot(...eye);
      const rows = selectCut(p, eye, P, T);
      // (as cull.ts: a level is skipped when too coarse or too fine for every cluster on it)
      const kept = new Set<number>();
      for (let l = 0; l < L; l++) {
        const o = l * LEVEL_FLOATS, minE = f.levels[o], maxP = f.levels[o + 1], reach = f.levels[o + 2], preach = f.levels[o + 3];
        const tooCoarse = (minE * P) / (dO + reach) > T, near = dO - preach, tooFine = near > 1e-6 && (maxP * P) / near <= T;
        if (!tooCoarse && !tooFine) kept.add(l);
      }
      for (const r of rows) { expect(kept.has(p.clusterInfo[r * 8 + 2])).toBe(true); checked++; }
      // (and every cut row's error makes sense: finite parent above own)
      for (const r of rows.slice(0, 5)) expect(p.clusters[r * CLUSTER_FLOATS + 9]).toBeGreaterThan(p.clusters[r * CLUSTER_FLOATS + 8]);
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
