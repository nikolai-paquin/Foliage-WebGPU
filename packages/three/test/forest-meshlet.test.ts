// The meshlet layout the indexed cluster draw reads (pack.ts meshlets, expand.ts): every cluster's corners, taken back
// through its local numbers and its vertex list, give the same global vertices as the cluster's own index list.
import { describe, expect, it, test } from 'vitest';
import { meshlets, MESH_STRIDE, MESH_WORDS } from '../src/forest/pack';

describe('cluster meshlets', () => {
  it('round-trips every corner and keeps local numbers under the slot stride', () => {
    // three clusters: shared vertices inside a cluster, one of 128 triangles all distinct (384 local vertices)
    const idx: number[] = [], info: number[] = [];
    info.push(idx.length, 2, 0, 1); idx.push(5, 6, 7, 7, 6, 8);
    info.push(idx.length, 1, 0, 0); idx.push(9, 9, 10);
    info.push(idx.length, 128, 1, 1); for (let i = 0; i < 384; i++) idx.push(1000 + i);
    const indices = Uint32Array.from(idx), inf = Uint32Array.from(info);
    const m = meshlets(inf, indices);
    for (let c = 0; c < 3; c++) {
      const first = inf[c * 4], n = inf[c * 4 + 1];
      for (let k = 0; k < n * 3; k++) {
        const l = (m.meshLocal[m.meshBase[c * 2 + 1] * MESH_WORDS + (k >> 1)] >>> ((k & 1) * 16)) & 0xffff;
        expect(l).toBeLessThan(MESH_STRIDE);
        expect(m.meshVerts[m.meshBase[c * 2] + l]).toBe(indices[first + k]);
      }
    }
    // (shared vertices are listed once: 4 for the first cluster, 2 for the second)
    expect(m.meshBase[2] - m.meshBase[0]).toBe(4);
    expect(m.meshBase[4] - m.meshBase[2]).toBe(2);
    expect(m.meshVerts.length).toBe(4 + 2 + 384);
  });
});

// T-1132: a packed leaf record, decoded as the vertex shader decodes it (material.ts), lands where core's own
// expandRecord puts the template's vertices: within the packing's precision.
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '@foliage/core';
import { buildClusters, expandRecord, solidLeaves } from '@foliage/core/cluster';
import { octDecode, packForest, PACKED_WORDS } from '../src/forest/pack';

describe('instanced leaf records', () => {
  it('decode to core placement', () => {
    const r = JSON.parse(readFileSync(new URL('../../../plants/bush/hazel/recipe.json', import.meta.url), 'utf8')) as Recipe;
    const plant = buildClusters(solidLeaves(r, grow({ ...r, detail: 1 }), { instanced: true }));
    const P = packForest([plant]), V = P.vertices, F = new Float32Array(V.buffer), box = P.speciesBox[0], L = plant.leaves!;
    let worst = 0, scale = 0;
    for (const rec of [0, 7, 1234, 5000]) {
      const out: number[] = [], idx: number[] = [];
      expandRecord(L, rec, 0, out, idx, 0);
      const w = (P.leafRegions.records + rec) * PACKED_WORDS;
      const h = (x: number, s: number) => (x >>> s) & 65535;
      const anchor = [h(V[w], 0), h(V[w], 16), h(V[w + 1], 0)].map((q, k) => (q / 65535) * box[3 + k] + box[k]);
      const A0 = octDecode(V[w + 2] & 65535), N0 = octDecode(V[w + 2] >>> 16);
      const A = [A0[1] * N0[2] - A0[2] * N0[1], A0[2] * N0[0] - A0[0] * N0[2], A0[0] * N0[1] - A0[1] * N0[0]];
      const sAl = 2 ** (h(V[w + 3], 0) / 2048 - 20), sAc = 2 ** (h(V[w + 3], 16) / 2048 - 20);
      const variant = V[w + 1] >>> 30, t = P.leafRegions.tplTable + variant * 4, first = V[t], nv = V[t + 1];
      for (let v = 0; v < nv; v++) {
        const q = (first + v) * PACKED_WORDS, x = F[q], y = F[q + 1], z = F[q + 2];
        const p = [0, 1, 2].map((k) => anchor[k] + A[k] * x * sAc + A0[k] * y * sAl + N0[k] * z * sAl);
        worst = Math.max(worst, Math.hypot(p[0] - out[v * 16], p[1] - out[v * 16 + 1], p[2] - out[v * 16 + 2]));
        scale = Math.max(scale, sAl);
      }
    }
    expect(worst).toBeLessThan(0.03 * scale + 1e-3);
  });
});

// T-1134: leaf records drawn as merged instances, one draw a species' leaf kind
import { leafGroups, MERGE_VERTICES } from '../src/forest/pack';
describe('leaf groups', () => {
  const plant = (second: number[]) => ({ leaves: { records: new Float32Array(0), tplVertices: new Float32Array(16 * 8), variants: 2,
    tplIndices: Uint16Array.from([0, 1, 2, ...second, 0, 1, 2, 0, 1, 2]),
    tpl: Uint32Array.from([0, 3, 0, 1, 3, 3, 3, 1, 6, 3, 6, 1, 9, 3, 9, 1]) } }) as never;
  test('variants sharing an index list make one group a kind, the list copied with vertex offsets', () => {
    const { groups, ofTemplate } = leafGroups([plant([0, 1, 2])], [0]);
    expect(groups.length).toBe(2);
    expect(ofTemplate).toEqual([0, 0, 1, 1]);
    expect(groups[0].copies).toBe(Math.floor(MERGE_VERTICES / 3));
    expect(Array.from(groups[0].index.subarray(0, 6))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(groups[0].kite).toBe(1);
  });
  test('variants that do not share their list are refused', () => {
    expect(() => leafGroups([plant([0, 2, 1])], [0])).toThrow();
  });
});
