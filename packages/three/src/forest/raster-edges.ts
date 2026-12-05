// The cluster table the compute rasteriser's split reads (raster.ts): per cluster its bounds sphere and the length of
// its longest triangle edge, so the split can say, from the instance's distance, how many pixels a triangle of that
// cluster spans at most. Pure TypeScript (no three.js), tested in Node.
import { PACKED_WORDS, type PackedForest } from './pack';

/** Floats a row of the edge table: sphere x, y, z, r (the plant's own space), longest edge, mean edge (metres), 0, 0. */
export const EDGE_FLOATS = 8;

/** One row per cluster of the packed forest (in table order). */
export function edgeTable(packed: PackedForest): Float32Array {
  const nc = packed.info.length / 4, out = new Float32Array(nc * EDGE_FLOATS);
  const f = new Float32Array(packed.vertices.buffer, packed.vertices.byteOffset, packed.vertices.length);
  const at = (v: number, j: number) => f[v * PACKED_WORDS + j];
  const edge = (a: number, b: number) => Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2));
  for (let c = 0; c < nc; c++) {
    const first = packed.info[c * 4], tris = packed.info[c * 4 + 1];
    let longest = 0, sum = 0;
    for (let t = 0; t < tris; t++) {
      const a = packed.indices[first + t * 3], b = packed.indices[first + t * 3 + 1], d = packed.indices[first + t * 3 + 2];
      const e0 = edge(a, b), e1 = edge(b, d), e2 = edge(d, a);
      longest = Math.max(longest, e0, e1, e2);
      sum += e0 + e1 + e2;
    }
    const s = c * 20;
    out.set([packed.clusters[s], packed.clusters[s + 1], packed.clusters[s + 2], packed.clusters[s + 3], longest, tris ? sum / (3 * tris) : 0, 0, 0], c * EDGE_FLOATS);
  }
  return out;
}

/** The pixels a triangle edge of `metres` spans at `distance` metres (the near side of its cluster's sphere) for a
 * projection scale (viewport height / (2 tan(fov / 2))). The same formula as the split pass on the card. */
export const edgePixels = (metres: number, distance: number, projScale: number) => (metres * projScale) / Math.max(distance, 1e-3);

/** The coverage rule the compute rasteriser uses, written out on the CPU for the tests: the pixel centres (x + 0.5,
 * y + 0.5) inside or on the edges of a screen triangle (pixels, y down), by Pineda's edge functions (Pineda, "A Parallel
 * Algorithm for Polygon Rasterization", SIGGRAPH 1988). Inclusive on every edge, so two triangles sharing an edge leave
 * no pixel between them (a pixel exactly on the edge is written by both; the depth and id test picks one). */
export function coveredPixels(s: [number, number][], width: number, height: number): number[] {
  const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
  const [p0, p1, p2] = s, area = cross(p1[0] - p0[0], p1[1] - p0[1], p2[0] - p0[0], p2[1] - p0[1]);
  if (area === 0) return [];
  const sg = Math.sign(area), out: number[] = [];
  const x0 = Math.max(0, Math.ceil(Math.min(p0[0], p1[0], p2[0]) - 0.5)), x1 = Math.min(width - 1, Math.floor(Math.max(p0[0], p1[0], p2[0]) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(p0[1], p1[1], p2[1]) - 0.5)), y1 = Math.min(height - 1, Math.floor(Math.max(p0[1], p1[1], p2[1]) - 0.5));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    const e0 = cross(p2[0] - p1[0], p2[1] - p1[1], px - p1[0], py - p1[1]);
    const e1 = cross(p0[0] - p2[0], p0[1] - p2[1], px - p2[0], py - p2[1]);
    const e2 = cross(p1[0] - p0[0], p1[1] - p0[1], px - p0[0], py - p0[1]);
    if (e0 * sg >= 0 && e1 * sg >= 0 && e2 * sg >= 0) out.push(y * width + x);
  }
  return out;
}

/** The visibility id of a triangle: 1 + (entry in the small-cluster list) × 128 + triangle in its cluster (0 means no
 * triangle). 32 bits hold up to 33.5 million list entries. */
export const visId = (entry: number, tri: number) => (1 + entry * 128 + tri) >>> 0;
/** The inverse of visId. */
export const fromVisId = (id: number): [number, number] => [Math.floor((id - 1) / 128), (id - 1) % 128];
