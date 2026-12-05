// The leaf-record rasteriser's CPU-side pieces (T-1140): the leaf-group table the split reads (templates and their
// reach), the id packing that leads a pixel back to its record and triangle, and the leaf-size rule.
import { describe, expect, it } from 'vitest';
import { packForest, PACKED_WORDS, type ClusteredPlant } from '../src/forest/pack';
import { fromRecordId, leafPixels, maxEntries, recordGroups, recordId, triBits } from '../src/forest/raster-record-table';

/** A plant with leaf records: one bark cluster, one record cluster of two records; two kinds (a 5-corner leaf of 3
 * triangles and its 4-corner kite of 2), one variant each. */
function withRecords(): ClusteredPlant {
  const v = new Float32Array(16 * 3);
  v.set([0, 0, 0, 0, 1, 0], 0); v.set([1, 0, 0, 0, 1, 0], 16); v.set([0, 2, 0, 0, 1, 0], 32);
  const clusters = new Float32Array(40);
  const REC = 24, records = new Float32Array(REC * 2);
  for (let r = 0; r < 2; r++) records.set([0.5, 1 + r, 0, 0, 1, 0, 0, 0, 1, 0.1, 0.05, 0.5, 0.5, 0.5, 0.5, 1, 0.5, 0, 0.25, 0.25, 0.1, 0, 0, 0.1], r * REC);
  const tv = (x: number, y: number, z = 0) => [x, y, z, 0, 0, 1, x, y];
  const leaf = [tv(-0.5, 0), tv(0.5, 0.2), tv(0.4, 0.8), tv(0, 1.1, 0.2), tv(-0.45, 0.6)].flat();
  const kite = [tv(-0.5, 0), tv(0.5, 0.2), tv(0, 1.1, 0.2), tv(-0.45, 0.6)].flat();
  return {
    vertices: v, indices: new Uint32Array([0, 1, 2]), clusters,
    clusterInfo: new Uint32Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 6, 0, 1, 0, 0, 0, 1]), levels: new Uint32Array([2, 7]),
    bounds: { min: [0, 0, 0], max: [1, 3, 1] },
    leaves: {
      records, tplVertices: Float32Array.from([...leaf, ...kite]), tplIndices: Uint16Array.from([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 1, 2, 0, 2, 3]),
      tpl: Uint32Array.from([0, 5, 0, 3, 5, 4, 9, 2]), variants: 1,
    },
  };
}

describe('leaf-record rasteriser, CPU side', () => {
  it('lists every leaf group with its template, size and reach', () => {
    const p = packForest([withRecords()]);
    const rows = recordGroups(p);
    expect(rows.length).toBe(2);
    expect(rows.map((r) => [r.nV, r.nT, r.species])).toEqual([[5, 3, 0], [4, 2, 0]]);
    expect(rows[0].maxX).toBeCloseTo(0.5, 6);
    expect(rows[0].maxY).toBeCloseTo(1.1, 6);
    expect(rows[0].maxZ).toBeCloseTo(0.2, 6);
    // the template table row the group names: its first vertex is the template's first, and holds its corners
    const t = p.leafRegions.tplTable + rows[1].tpl * 4;
    expect(p.vertices[t + 1]).toBe(4);
    const f = new Float32Array(p.vertices.buffer);
    expect(f[p.vertices[t] * PACKED_WORDS + 1]).toBeCloseTo(0, 6);
    expect(f[(p.vertices[t] + 2) * PACKED_WORDS + 1]).toBeCloseTo(1.1, 6);
    expect(rows[0].copies).toBe(Math.floor(256 / 5));
  });

  it('packs the visibility id losslessly, 0 meaning none', () => {
    const rows = recordGroups(packForest([withRecords()]));
    const bits = triBits(rows);
    expect(bits).toBe(2);
    expect(maxEntries(bits)).toBe(2 ** 30 - 1);
    for (const [e, t] of [[0, 0], [1, 3], [12_000_000, 2], [2 ** 30 - 2, 1]]) {
      const id = recordId(e, t, bits);
      expect(id).toBeGreaterThan(0);
      expect(id).toBeLessThan(2 ** 32);
      expect(fromRecordId(id, bits)).toEqual([e, t]);
    }
    // a 64-triangle whole leaf needs 6 bits: 26 bits of entries, 67 million
    expect(triBits([{ ...rows[0], nT: 64 }])).toBe(6);
    expect(triBits([{ ...rows[0], nT: 65 }])).toBe(7);
  });

  it('measures a leaf in pixels from its reach, nearer side first', () => {
    const row = recordGroups(packForest([withRecords()]))[0];
    // a 10 cm along, 5 cm across leaf at scale 1: reach max(0.1 x 1.1, 0.05 x 0.5) = 0.11 m
    const P = 800 / (2 * Math.tan((60 * Math.PI) / 360));
    expect(leafPixels(row, 0.1, 0.05, 1, 10, P)).toBeCloseTo((0.11 * P) / (10 - 0.11), 6);
    // twice as far: about half
    expect(leafPixels(row, 0.1, 0.05, 1, 20, P) / leafPixels(row, 0.1, 0.05, 1, 10, P)).toBeCloseTo((10 - 0.11) / (20 - 0.11), 6);
    // scale grows the reach
    expect(leafPixels(row, 0.1, 0.05, 2, 10, P)).toBeGreaterThan(leafPixels(row, 0.1, 0.05, 1, 10, P) * 2);
  });
});
