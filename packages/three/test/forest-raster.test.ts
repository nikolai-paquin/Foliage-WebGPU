// The compute rasteriser's CPU-side pieces (T-1126): the edge table the split reads, the coverage rule, the id packing
// and the depth ordering by float bits.
import { describe, expect, it } from 'vitest';
import { packForest, type ClusteredPlant } from '../src/forest/pack';
import { coveredPixels, edgePixels, edgeTable, EDGE_FLOATS, fromVisId, visId } from '../src/forest/raster-edges';

/** A tiny clustered plant: two clusters, one of two triangles, one of one. */
function tiny(): ClusteredPlant {
  const v = new Float32Array(16 * 5);
  const put = (i: number, x: number, y: number, z: number) => v.set([x, y, z, 0, 1, 0], i * 16);
  put(0, 0, 0, 0); put(1, 1, 0, 0); put(2, 0, 2, 0); put(3, 3, 0, 0); put(4, 0, 0, 0.5);
  const clusters = new Float32Array(40);
  clusters.set([0.5, 1, 0, 1.2], 0); clusters.set([1.5, 0, 0.25, 1.6], 20);
  return {
    vertices: v, indices: new Uint32Array([0, 1, 2, 1, 3, 2, 0, 3, 4]), clusters,
    clusterInfo: new Uint32Array([0, 2, 0, 0, 0, 0, 0, 0, 6, 1, 0, 1, 0, 0, 0, 0]), levels: new Uint32Array([2, 3]),
    bounds: { min: [0, 0, 0], max: [3, 2, 0.5] },
  };
}

describe('compute rasteriser, CPU side', () => {
  it('edge table holds each cluster sphere and its longest and mean edge', () => {
    const p = packForest([tiny()]);
    const t = edgeTable(p);
    expect(t.length).toBe(2 * EDGE_FLOATS);
    expect([...t.subarray(0, 4)].map((x) => +x.toFixed(4))).toEqual([0.5, 1, 0, 1.2]);
    // cluster 0: edges 1, sqrt 5, 2 and 2, sqrt 13, sqrt 5: longest sqrt 13
    expect(t[4]).toBeCloseTo(Math.sqrt(13), 5);
    expect(t[5]).toBeCloseTo((1 + Math.sqrt(5) + 2 + 2 + Math.sqrt(13) + Math.sqrt(5)) / 6, 5);
    // cluster 1: edges 3, sqrt(9.25), 0.5
    expect(t[EDGE_FLOATS + 4]).toBeCloseTo(Math.sqrt(9.25), 5);
    expect(edgePixels(0.1, 10, 693)).toBeCloseTo(6.93, 5);
  });

  it('covers every pixel centre of a square split in two, each by at least one of the halves, none outside', () => {
    const W = 16, H = 12;
    for (const [ox, oy, s] of [[1.3, 2.7, 6.1], [0.5, 0.5, 4], [3.01, 1.99, 0.7], [-2, -3, 9]]) {
      const a: [number, number] = [ox, oy], b: [number, number] = [ox + s, oy], c: [number, number] = [ox + s, oy + s], d: [number, number] = [ox, oy + s];
      const got = new Set([...coveredPixels([a, b, c], W, H), ...coveredPixels([a, c, d], W, H)]);
      const want = new Set<number>();
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x + 0.5 >= ox && x + 0.5 <= ox + s && y + 0.5 >= oy && y + 0.5 <= oy + s) want.add(y * W + x);
      expect([...got].sort((p, q) => p - q)).toEqual([...want].sort((p, q) => p - q));
    }
    // either winding covers the same pixels; a triangle between pixel centres covers none
    expect(coveredPixels([[1, 1], [5, 1], [1, 5]], W, H)).toEqual(coveredPixels([[1, 1], [1, 5], [5, 1]], W, H));
    expect(coveredPixels([[1.1, 1.1], [1.4, 1.1], [1.1, 1.4]], W, H)).toEqual([]);
  });

  it('packs ids and orders depth by float bits', () => {
    for (const [e, t] of [[0, 0], [1, 127], [262143, 5], [33554430, 127]]) expect(fromVisId(visId(e, t))).toEqual([e, t]);
    expect(visId(0, 0)).toBe(1);
    // positive floats compare as unsigned integers in the same order: 1/w, larger is nearer
    const bits = (x: number) => new Uint32Array(new Float32Array([x]).buffer)[0];
    const ws = [0.1, 0.5, 1, 7.3, 120, 499.9, 2999];
    for (let i = 1; i < ws.length; i++) expect(bits(1 / ws[i - 1]) > bits(1 / ws[i])).toBe(true);
  });
});
