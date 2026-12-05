// The CPU-side tables the compute rasteriser for leaf records (raster-records.ts, T-1140) reads: per leaf group (pack.ts
// leafGroups: one species' leaf kind, whole leaf or kite/needle) its template and how far its template reaches from
// the record's anchor, so the split pass can say from a record's own scales how many pixels its leaf spans; and the
// visibility id's packing (record entry and triangle in one 32-bit word). Pure TypeScript (no three.js), tested in Node.
import { PACKED_WORDS, type PackedForest } from './pack';

/** One leaf group as the rasteriser reads it. `tpl` its variant-0 template (global), `nV`/`nT` the template's vertices
 * and triangles (every variant of a kind shares them), `copies` the hardware draw's merge-instancing factor (the
 * indirect arguments' instance count is the records over it), `species`, and the template's reach: the largest |x|
 * (across, metres per `across` unit of a record) and |y|, |z| (along, metres per `along` unit) over every variant. */
export interface RecordGroupRow { tpl: number; nV: number; nT: number; copies: number; species: number; maxX: number; maxY: number; maxZ: number }

/** The rows, in leaf-group order. */
export function recordGroups(packed: PackedForest): RecordGroupRow[] {
  const { groups, ofTemplate } = packed.leafGroups, R = packed.leafRegions;
  const f = new Float32Array(packed.vertices.buffer, packed.vertices.byteOffset, packed.vertices.length);
  return groups.map((g, gi) => {
    let maxX = 0, maxY = 0, maxZ = 0;
    ofTemplate.forEach((owner, t) => {
      if (owner !== gi) return;
      const row = R.tplTable + t * 4, first = packed.vertices[row], n = packed.vertices[row + 1];
      for (let v = 0; v < n; v++) {
        const o = (first + v) * PACKED_WORDS;
        maxX = Math.max(maxX, Math.abs(f[o])); maxY = Math.max(maxY, Math.abs(f[o + 1])); maxZ = Math.max(maxZ, Math.abs(f[o + 2]));
      }
    });
    return { tpl: g.tpl, nV: g.nV, nT: g.nT, copies: g.copies, species: g.species, maxX, maxY, maxZ };
  });
}

/** Bits the visibility id gives the triangle within its record: enough for the largest template. */
export const triBits = (rows: RecordGroupRow[]) => Math.max(1, Math.ceil(Math.log2(Math.max(2, ...rows.map((r) => r.nT)))));
/** The most record entries an id can name with `bits` triangle bits (0 is "no record"). */
export const maxEntries = (bits: number) => 2 ** (32 - bits) - 1;
/** A record's visibility id: 1 + (entry in the compute list << bits | triangle). */
export const recordId = (entry: number, tri: number, bits: number) => (1 + entry * 2 ** bits + tri) >>> 0;
/** The inverse of recordId. */
export const fromRecordId = (id: number, bits: number): [number, number] => [Math.floor((id - 1) / 2 ** bits), (id - 1) % 2 ** bits];

/** The pixels a leaf spans on screen: its longest reach from the anchor (metres: the template's reach times the
 * record's scales times the instance's), at `distance` metres from the eye less that reach, for a projection scale
 * (viewport height / (2 tan(fov / 2))). The same formula as the split pass on the card. */
export function leafPixels(row: RecordGroupRow, along: number, across: number, scale: number, distance: number, projScale: number): number {
  const reach = scale * Math.max(along * Math.max(row.maxY, row.maxZ), across * row.maxX);
  return (reach * projScale) / Math.max(distance - reach, 1e-3);
}
