// The cluster forest's data as the graphics card reads it: every species' clustered plant (@foliage/core/cluster) put
// into shared arrays, the vertices packed to half their size, plus a small table per level that lets the culling pass
// skip the levels an instance cannot need at its distance. Pure TypeScript (no three.js), so it is tested in Node.
//
// Packed vertex, 8 words (32 bytes; core's format is 16 floats, 64 bytes):
//   0..2  position x, y, z (float)        3..4  uv (float: bark's v runs in metres, so it is not normalised)
//   5     normal: x, y, z as 10-bit unsigned (n * 0.5 + 0.5) * 1023, x in the low bits
//   6     wind x, y, z, w as 8-bit unsigned, x in the low byte: x (height) and z (phase) over 0..1; y (branch bend) and
//         w (flutter) over 0..2, as the solid leaves carry them a little past 1 (measured up to 1.14 on a spruce)
//   7     occlusion (low 16 bits, clamped to 1: it reaches 1.008) and tint (high 16 bits), each 0..1 as 16-bit unsigned
// Indices are made global (each species' vertex base added) and each cluster's first index made global too, so the
// shader reads one array whatever the species.
//
// Instanced leaves (core's LeafRecords, T-1132): the same array then goes on, in 8-word slots, with every species'
// leaf records, then the template vertices, then the template indices and the template table (one word each, 4 a
// template). A record cluster's info is (global record slot, triangles, level, part | (template + 1) << 8): the template
// its kind's variant 0, global; the record's own variant is added. Packed record, 8 words (32 bytes; core's is 96):
//   0  anchor x | y << 16, each 16-bit over the species' box        1  z (16 bits) | occlusion 7 | tint 7 | variant 2
//   2  along | normal << 16, each octahedral 8 + 8 bits (Meyer, Süßmuth, Sußner, Stamminger and Greiner, "On
//      Floating-Point Normal Vectors", EGSR 2010: the unit sphere folded onto an octahedron and flattened to a square)
//   3  metres a unit along | across << 16, each a 16-bit log2 (2^(q / 2048 - 20) metres: 0.03 % steps, 1 µm to 4 km)
//   4  wind, as a vertex's word 6      5  uv0, 16-bit unsigned each     6  D × grid / 2, 16-bit signed   7  W the same
// Template vertex: 8 floats (x, y, z, normal x, y, z in the leaf frame, leaf across, along). Template table: first
// vertex slot (global), vertex count, first index word (global), triangle count.
// (core's format constants, as packages/core/src/cluster.ts gives them; written out here so this entry does not import
// @foliage/core/cluster at run time, and the type is the part of core's ClusteredPlant this file reads)
const VERTEX_STRIDE = 16, CLUSTER_FLOATS = 20, CLUSTER_INTS = 8, ROOT_ERROR = 3e38;
/** The part of @foliage/core/cluster's ClusteredPlant the forest reads. */
export interface ClusteredPlant {
  vertices: Float32Array; indices: Uint32Array; clusters: Float32Array; clusterInfo: Uint32Array; levels: Uint32Array;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  leaves?: { records: Float32Array; tplVertices: Float32Array; tplIndices: Uint16Array; tpl: Uint32Array; variants: number };
}
/** Floats a core leaf record and template vertex (core's REC_FLOATS, TPL_FLOATS); the leaf atlas grid (core's LEAF_ATLAS_GRID). */
const REC = 24, TPLF = 8, ATLAS_GRID = 4;

/** Octahedral encoding of a unit vector, 8 bits a coordinate (Meyer et al. 2010). */
export function octEncode(x: number, y: number, z: number): number {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / s, v = y / s;
  if (z < 0) { const a = (1 - Math.abs(v)) * (u >= 0 ? 1 : -1), b = (1 - Math.abs(u)) * (v >= 0 ? 1 : -1); u = a; v = b; }
  return (unorm(u * 0.5 + 0.5, 8) | (unorm(v * 0.5 + 0.5, 8) << 8)) >>> 0;
}
export function octDecode(q: number): [number, number, number] {
  let u = ((q & 255) / 255) * 2 - 1, v = (((q >>> 8) & 255) / 255) * 2 - 1;
  const z = 1 - Math.abs(u) - Math.abs(v), t = Math.max(-z, 0);
  u += u >= 0 ? -t : t; v += v >= 0 ? -t : t;
  const l = Math.hypot(u, v, z);
  return [u / l, v / l, z / l];
}
const logQ = (m: number) => Math.max(0, Math.min(65535, Math.round((Math.log2(Math.max(m, 1e-9)) + 20) * 2048)));
const snorm16 = (x: number) => (Math.max(-32767, Math.min(32767, Math.round(x * 32767))) & 0xffff) >>> 0;

/** Packs one core leaf record (at `o` in `r`) into 8 words at `w`; `lo`/`size` the species' box. */
export function packRecord(r: Float32Array, o: number, lo: number[], size: number[], out: Uint32Array, w: number): void {
  const q = (k: number) => unorm((r[o + k] - lo[k]) / size[k], 16);
  out[w] = (q(0) | (q(1) << 16)) >>> 0;
  out[w + 1] = (q(2) | (unorm(r[o + 15], 7) << 16) | (unorm(r[o + 16], 7) << 23) | ((Math.round(r[o + 17]) & 3) << 30)) >>> 0;
  out[w + 2] = (octEncode(r[o + 3], r[o + 4], r[o + 5]) | (octEncode(r[o + 6], r[o + 7], r[o + 8]) << 16)) >>> 0;
  out[w + 3] = (logQ(r[o + 9]) | (logQ(r[o + 10]) << 16)) >>> 0;
  out[w + 4] = (unorm(r[o + 11], 8) | (unorm(r[o + 12] * 0.5, 8) << 8) | (unorm(r[o + 13], 8) << 16) | (unorm(r[o + 14] * 0.5, 8) << 24)) >>> 0;
  out[w + 5] = (unorm(r[o + 18], 16) | (unorm(r[o + 19], 16) << 16)) >>> 0;
  out[w + 6] = (snorm16(r[o + 20] * ATLAS_GRID / 2) | (snorm16(r[o + 21] * ATLAS_GRID / 2) << 16)) >>> 0;
  out[w + 7] = (snorm16(r[o + 22] * ATLAS_GRID / 2) | (snorm16(r[o + 23] * ATLAS_GRID / 2) << 16)) >>> 0;
}

/** Words a packed vertex. */
export const PACKED_WORDS = 8;
/** The most levels a species may have (the level table's width). */
export const MAX_LEVELS = 16;
/** Floats a level row in the level table: minError, maxParentError, reach, parentReach, first row, count, 0, 0. */
export const LEVEL_FLOATS = 8;

export interface PackedForest {
  /** PACKED_WORDS a vertex (see the top). */
  vertices: Uint32Array;
  /** Global vertex numbers, 3 a triangle. */
  indices: Uint32Array;
  /** CLUSTER_FLOATS a cluster, every species' rows one after another (core's layout, unchanged). */
  clusters: Float32Array;
  /** 4 a cluster: first index (global), triangle count, level, part. */
  info: Uint32Array;
  /** MAX_LEVELS × LEVEL_FLOATS a species (see levelTable). */
  levels: Float32Array;
  /** 8 a species: first cluster row, cluster count, levels, 0, then the plant's bounding sphere x, y, z, r. */
  species: Float32Array;
  /** The meshlet layout for the indexed draw (expand.ts): per cluster its own vertices, each global vertex number
   * once (local vertex l of cluster c is meshVerts[meshBase[c] + l]), and its triangles as local numbers, 16 bits
   * each, two a word, MESH_WORDS words a cluster (corners past the cluster's triangles are 0). */
  meshVerts: Uint32Array; meshBase: Uint32Array; meshLocal: Uint32Array;
  /** meshBase holds 2 words a cluster: its first entry in meshVerts and its block in meshLocal (MESH_WORDS words a
   * block; record clusters have none: 0xffffffff). */
  /** Where the instanced leaves' regions start in `vertices`: records and template vertices in 8-word slots, the
   * template indices and table in words; and per species its box (min x, y, z, size x, y, z) and first template
   * (-1 without records). */
  leafRegions: { records: number; tplVertices: number; tplIndices: number; tplTable: number };
  speciesBox: number[][]; speciesTemplate: number[];
  /** The instanced leaf draws (leafGroups). */
  leafGroups: { groups: LeafGroup[]; ofTemplate: number[] };
  /** Per species: clusters, finest triangles, bytes of its own (vertices packed). */
  stats: { clusters: number; triangles: number; bytes: number }[];
}

const unorm = (x: number, bits: number) => Math.max(0, Math.min((1 << bits) - 1, Math.round(x * ((1 << bits) - 1))));

/** Packs one vertex of core's 16-float format (at `o` in `v`) into 8 words at `w` in `out`. */
export function packVertex(v: Float32Array, o: number, out: Uint32Array, w: number): void {
  const f = new Float32Array(out.buffer, out.byteOffset + w * 4, 5);
  f[0] = v[o]; f[1] = v[o + 1]; f[2] = v[o + 2]; f[3] = v[o + 6]; f[4] = v[o + 7];
  out[w + 5] = (unorm(v[o + 3] * 0.5 + 0.5, 10) | (unorm(v[o + 4] * 0.5 + 0.5, 10) << 10) | (unorm(v[o + 5] * 0.5 + 0.5, 10) << 20)) >>> 0;
  out[w + 6] = (unorm(v[o + 8], 8) | (unorm(v[o + 9] * 0.5, 8) << 8) | (unorm(v[o + 10], 8) << 16) | (unorm(v[o + 11] * 0.5, 8) << 24)) >>> 0;
  out[w + 7] = (unorm(v[o + 12], 16) | (unorm(v[o + 13], 16) << 16)) >>> 0;
}

/** The inverse of packVertex for the fields the shader reads (for tests): position, uv, normal, wind, occlusion, tint. */
export function unpackVertex(p: Uint32Array, w: number): number[] {
  const f = new Float32Array(p.buffer, p.byteOffset + w * 4, 5), n = p[w + 5], d = p[w + 6], e = p[w + 7];
  const ten = (s: number) => (((n >>> s) & 1023) / 1023) * 2 - 1, byte = (s: number) => ((d >>> s) & 255) / 255;
  return [f[0], f[1], f[2], ten(0), ten(10), ten(20), f[3], f[4], byte(0), byte(8) * 2, byte(16), byte(24) * 2, (e & 65535) / 65535, (e >>> 16) / 65535];
}

/** Per level of one plant: the least error of its clusters, the greatest parent error, and how far from the plant's
 * origin its lod spheres' centres (reach) and its parent lod spheres' near sides (parentReach) can lie. The culling
 * pass uses them to bound the levels an instance at a distance can draw (see cull.ts), so it tests only those. */
export function levelTable(plant: ClusteredPlant): Float32Array {
  const L = plant.levels.length / 2, out = new Float32Array(MAX_LEVELS * LEVEL_FLOATS), C = plant.clusters;
  if (L > MAX_LEVELS) throw new Error(`a plant of ${L} levels: the cluster forest takes ${MAX_LEVELS}`);
  let row = 0;
  for (let l = 0; l < L; l++) {
    const n = plant.levels[l * 2];
    let minE = Infinity, maxP = 0, reach = 0, preach = 0;
    for (let i = row; i < row + n; i++) {
      const f = i * CLUSTER_FLOATS;
      minE = Math.min(minE, C[f + 8]);
      maxP = Math.max(maxP, C[f + 9]);
      reach = Math.max(reach, Math.hypot(C[f + 10], C[f + 11], C[f + 12]));
      // (a root has no parent sphere: its parent error is ROOT_ERROR and always passes, so its reach does not matter)
      if (C[f + 9] < ROOT_ERROR) preach = Math.max(preach, Math.hypot(C[f + 14], C[f + 15], C[f + 16]) + C[f + 17]);
    }
    out.set([n ? minE : 0, n ? maxP : 0, reach, preach, row, n, 0, 0], l * LEVEL_FLOATS);
    row += n;
  }
  return out;
}

/** Local corners a cluster: 128 triangles × 3. */
export const MESH_CORNERS = 384;
/** Words a cluster's local triangle list takes (two 16-bit corners a word). */
export const MESH_WORDS = MESH_CORNERS / 2;
/** Local vertices a cluster may have at most (every corner its own vertex); the indexed draw's slot stride. */
export const MESH_STRIDE = 512;

/** The meshlet layout (the usual one: a cluster's unique vertices and its triangles as small local numbers, as in
 * Kapoulkine's meshoptimizer and Wihlidal, "Optimizing the Graphics Pipeline with Compute", GDC 2016): what lets an
 * indexed draw name a corner by (slot, local vertex), so a vertex shared by several triangles of a cluster is shaded
 * once by the hardware's vertex reuse instead of once a corner. */
export function meshlets(info: Uint32Array, indices: Uint32Array): { meshVerts: Uint32Array; meshBase: Uint32Array; meshLocal: Uint32Array } {
  const nc = info.length / 4, base = new Uint32Array(nc * 2), verts: number[] = [];
  let blocks = 0;
  for (let c = 0; c < nc; c++) if (!(info[c * 4 + 3] >>> 8)) blocks++;
  const local = new Uint32Array(Math.max(1, blocks) * MESH_WORDS);
  const seen = new Map<number, number>();
  let b = 0;
  for (let c = 0; c < nc; c++) {
    if (info[c * 4 + 3] >>> 8) { base[c * 2] = 0; base[c * 2 + 1] = 0xffffffff; continue; }
    const first = info[c * 4], n = Math.min(info[c * 4 + 1], 128);
    base[c * 2] = verts.length; base[c * 2 + 1] = b; seen.clear();
    for (let k = 0; k < n * 3; k++) {
      const v = indices[first + k];
      let l = seen.get(v);
      if (l === undefined) { l = seen.size; seen.set(v, l); verts.push(v); }
      local[b * MESH_WORDS + (k >> 1)] |= l << ((k & 1) * 16);
    }
    b++;
  }
  return { meshVerts: Uint32Array.from(verts), meshBase: base, meshLocal: local };
}

/** All species in one set of arrays (the order given is the species number the instances name). */
export function packForest(plants: ClusteredPlant[]): PackedForest {
  const nv = plants.reduce((s, p) => s + p.vertices.length / VERTEX_STRIDE, 0);
  const nr = plants.reduce((s, p) => s + (p.leaves ? p.leaves.records.length / REC : 0), 0);
  const ntv = plants.reduce((s, p) => s + (p.leaves ? p.leaves.tplVertices.length / TPLF : 0), 0);
  const nti = plants.reduce((s, p) => s + (p.leaves ? p.leaves.tplIndices.length : 0), 0);
  const ntt = plants.reduce((s, p) => s + (p.leaves ? p.leaves.tpl.length / 4 : 0), 0);
  const ni = plants.reduce((s, p) => s + p.indices.length, 0);
  const nc = plants.reduce((s, p) => s + p.clusterInfo.length / CLUSTER_INTS, 0);
  const regions = { records: nv, tplVertices: nv + nr, tplIndices: (nv + nr + ntv) * PACKED_WORDS, tplTable: (nv + nr + ntv) * PACKED_WORDS + nti };
  const vertices = new Uint32Array(Math.ceil((regions.tplTable + ntt * 4) / PACKED_WORDS) * PACKED_WORDS), indices = new Uint32Array(ni), clusters = new Float32Array(nc * CLUSTER_FLOATS);
  const vf = new Float32Array(vertices.buffer);
  const info = new Uint32Array(nc * 4), levels = new Float32Array(plants.length * MAX_LEVELS * LEVEL_FLOATS), species = new Float32Array(plants.length * 8);
  const stats: PackedForest['stats'] = [], speciesBox: number[][] = [], speciesTemplate: number[] = [];
  let vb = 0, ib = 0, cb = 0, rb = 0, tvb = 0, tib = 0, ttb = 0;
  plants.forEach((p, s) => {
    const n = p.vertices.length / VERTEX_STRIDE, c = p.clusterInfo.length / CLUSTER_INTS, L = p.leaves;
    for (let i = 0; i < n; i++) packVertex(p.vertices, i * VERTEX_STRIDE, vertices, (vb + i) * PACKED_WORDS);
    for (let i = 0; i < p.indices.length; i++) indices[ib + i] = p.indices[i] + vb;
    clusters.set(p.clusters, cb * CLUSTER_FLOATS);
    const lo = p.bounds.min, size = [0, 1, 2].map((k) => Math.max(1e-6, p.bounds.max[k] - lo[k]));
    speciesBox.push([...lo, ...size]);
    speciesTemplate.push(L ? ttb : -1);
    let nrS = 0;
    if (L) {
      nrS = L.records.length / REC;
      for (let i = 0; i < nrS; i++) packRecord(L.records, i * REC, lo, size, vertices, (regions.records + rb + i) * PACKED_WORDS);
      vf.set(L.tplVertices, (regions.tplVertices + tvb) * PACKED_WORDS);
      vertices.set(L.tplIndices, regions.tplIndices + tib);
      for (let t = 0; t < L.tpl.length / 4; t++) vertices.set([regions.tplVertices + tvb + L.tpl[t * 4], L.tpl[t * 4 + 1], regions.tplIndices + tib + L.tpl[t * 4 + 2], L.tpl[t * 4 + 3]], regions.tplTable + (ttb + t) * 4);
    }
    for (let i = 0; i < c; i++) {
      const o = i * CLUSTER_INTS, kind = p.clusterInfo[o + 7];
      if (kind && L) info.set([regions.records + rb + p.clusterInfo[o], p.clusterInfo[o + 1], p.clusterInfo[o + 2], (p.clusterInfo[o + 3] | ((ttb + (kind - 1) * L.variants + 1) << 8)) >>> 0], (cb + i) * 4);
      else info.set([p.clusterInfo[o] + ib, p.clusterInfo[o + 1], p.clusterInfo[o + 2], p.clusterInfo[o + 3]], (cb + i) * 4);
    }
    // (the level table's rows made global)
    const lt = levelTable(p);
    for (let l = 0; l < MAX_LEVELS; l++) lt[l * LEVEL_FLOATS + 4] += cb;
    levels.set(lt, s * MAX_LEVELS * LEVEL_FLOATS);
    // (the bounding sphere round the finest level's box)
    const { min, max } = p.bounds, cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
    species.set([cb, c, p.levels.length / 2, 0, cx, cy, cz, Math.hypot(max[0] - cx, max[1] - cy, max[2] - cz)], s * 8);
    stats.push({ clusters: c, triangles: p.levels[1], bytes: (n + nrS) * PACKED_WORDS * 4 + p.indices.byteLength + p.clusters.byteLength + c * 16 });
    vb += n; ib += p.indices.length; cb += c;
    if (L) { rb += nrS; tvb += L.tplVertices.length / TPLF; tib += L.tplIndices.length; ttb += L.tpl.length / 4; }
  });
  return { vertices, indices, clusters, info, levels, species, stats, leafRegions: regions, speciesBox, speciesTemplate, leafGroups: leafGroups(plants, speciesTemplate), ...meshlets(info, indices) };
}

/** One instanced draw of leaf records (T-1134): a species' leaf kind (full leaf, or its kite), every variant drawn
 * with variant 0's index list, which they share (core bladeMeshes): `tpl` the kind's variant-0 template (global),
 * `nV`/`nT` its vertices and triangles, `index` its local index list, `kite` the group the sun's pass draws this one's
 * records with (the species' kite kind). */
export interface LeafGroup { species: number; kind: number; tpl: number; nV: number; nT: number; index: Uint32Array; kite: number; copies: number }

/** Merge-instancing (Persson, "Merge-Instancing", SIGGRAPH 2012 Advances in Real-Time Rendering): a leaf template is
 * a handful of vertices (a kite 4, a needle 3), and a GPU drawing instances that small runs its vertex stage nearly
 * empty, one instance a wave. So each group's index buffer holds `copies` copies of the template (vertex numbers
 * offset by nV a copy), about this many vertices in all, and one draw instance places that many records. */
export const MERGE_VERTICES = 256;

/** The leaf groups, species after species, kind after kind; the template table's global template → group number. */
export function leafGroups(plants: ClusteredPlant[], speciesTemplate: number[]): { groups: LeafGroup[]; ofTemplate: number[] } {
  const groups: LeafGroup[] = [], ofTemplate: number[] = [];
  plants.forEach((p, s) => {
    const L = p.leaves;
    if (!L) return;
    const V = L.variants, K = L.tpl.length / 4 / V, g0 = groups.length;
    for (let k = 0; k < K; k++) {
      const t = k * V, at = L.tpl[t * 4 + 2], nT = L.tpl[t * 4 + 3];
      for (let v = 1; v < V; v++) {
        const u = t + v, b = L.tpl[u * 4 + 2];
        if (L.tpl[u * 4 + 1] !== L.tpl[t * 4 + 1] || L.tpl[u * 4 + 3] !== nT || L.tplIndices.subarray(b, b + nT * 3).some((x, i) => x !== L.tplIndices[at + i])) throw new Error('leaf variants do not share an index list (core bladeMeshes)');
      }
      const nV = L.tpl[t * 4 + 1], copies = Math.max(1, Math.floor(MERGE_VERTICES / nV)), one = L.tplIndices.subarray(at, at + nT * 3);
      const index = new Uint32Array(copies * nT * 3);
      for (let c = 0; c < copies; c++) for (let i = 0; i < one.length; i++) index[c * one.length + i] = one[i] + c * nV;
      groups.push({ species: s, kind: k, tpl: speciesTemplate[s] + t, nV, nT, index, kite: g0 + K - 1, copies });
      for (let v = 0; v < V; v++) ofTemplate[speciesTemplate[s] + t + v] = groups.length - 1;
    }
  });
  return { groups, ofTemplate };
}
