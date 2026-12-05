// @foliage/core/cluster: a grown tree or bush as a hierarchy of small clusters with simplified levels (the Nanite
// family of ideas), for a renderer that picks, per frame, the clusters fine enough for the screen, and a sparse voxel
// stand-in for the far distance. Pure TypeScript, no three.js, no DOM; deterministic: the same recipe and seed give
// byte-identical arrays.
//
//   const solid = solidLeaves(recipe, grow(recipe));        // leaf cards -> real-triangle leaves (cluster-solid.ts)
//   const plant = buildClusters(solid);                       // clusters and their DAG (cluster-dag.ts)
//   const far = voxelise(plant, 96, recipe);                  // optional far level
//   const draw = selectCut(plant, eye, projScale, 1);         // the cut a frame draws (the renderer does this on the GPU)
//
// ===================================== THE FORMAT (a contract: keep it stable) =====================================
// ClusteredPlant, all typed arrays, little-endian as the platform's typed arrays are:
//
// vertices: Float32Array, VERTEX_STRIDE = 16 floats (64 bytes) a vertex, shared by every level:
//    0..2  position (metres, the plant's own space, y up, the foot of the trunk at the origin)
//    3..5  normal (unit). Bark: the generator's. Leaves: the folded leaf's own surface normal, facing the leaf's front;
//          leaves are TWO-SIDED (draw without back-face culling; flip the normal on back faces)
//    6..7  uv. Bark: the bark's own coordinates (as the generator's bark mesh: u round, v metres along). Leaves: atlas
//          uv on the leaf atlas (packages/three atlas.ts), on one of the single-leaf cells, laid so the solid leaf
//          covers its painted picture: sample colour and normal map there (no alpha test needed). Petals and blades:
//          their generator uvs
//    8..11 wind: x height 0..1, y branch bend weight, z branch phase, w leaf flutter (geometry.ts's convention)
//    12    occlusion 0..1 (1 open)
//    13    tint 0..1 (a leaf's random colour variation; 0 on bark)
//    14    leaf across: -1 left margin .. 0 midrib .. 1 right margin (0 on bark)
//    15    leaf along: 0 stalk end .. 1 tip (0 on bark)
//    (bark's joint attribute is not carried: the bark shader's collar blend is lost on clusters)
// indices: Uint32Array, 3 a triangle, counter-clockwise seen from the normal's side; each cluster's triangles are
//    contiguous, clusters in table order.
// clusters: Float32Array, CLUSTER_FLOATS = 20 a cluster:
//    0..3   bounds: sphere x, y, z, r round the cluster's own triangles (frustum and occlusion culling)
//    4..7   normal cone: axis x, y, z, cutoff. Back-facing (cull) when dot(C - eye, axis) >= cutoff * |C - eye| + r,
//           C and r the bounds sphere. cutoff = sin(cone half-angle); 2 (never culls) on leaves, petals and blades
//           (two-sided) and on bark clusters whose normals spread over a hemisphere or more
//    8      error: this cluster's simplification error in metres (0 at level 0)
//    9      parentError: the error of the group made from this cluster's group (ROOT_ERROR = 3e38 for a root)
//    10..13 lod sphere: the sphere the error is measured from (its group's: the same for every cluster made by one
//           group; at level 0, its bounds)
//    14..17 parent lod sphere: the lod sphere of the group made from it (zeros for a root)
//    18..19 reserved, 0
// clusterInfo: Uint32Array, CLUSTER_INTS = 8 a cluster:
//    0 first index (into indices; the triangle is index / 3)   1 triangle count (1..128)   2 level (0 finest)
//    3 part: 0 bark, 1 leaves, 2 petals, 3 grass blades (a cluster holds one part only: one material per cluster)
//    4 group that made it (NO_GROUP = 0xffffffff at level 0)   5 parent group (the group it went into; NO_GROUP for a root)
//    6..7 reserved, 0
// levels: Uint32Array, 2 a level: clusters on that level, triangles on that level.
// leaves (only when built with solidLeaves(..., { instanced: true })): the leaves as instanced records, no triangles
//    stored (cluster-solid.ts LeafRecords: records REC_FLOATS each, templates, the template table). A RECORD cluster
//    has clusterInfo 0 = its first record (not an index), 1 = records × the template's triangles, 6 = its record count,
//    7 = its template kind + 1 (1 the full leaf, 2 the kite: template = (7 - 1) × variants + the record's variant);
//    7 = 0 on every triangle cluster. Its triangles are the template's, placed by each record (expandRecord). The
//    voxeliser and anything else wanting triangles reads them through soupAt (a plain soup of the cut at an error).
//
// The cut (the standard rule, Karis 2021): with projected(e, S) = e * projScale / max(distance(eye, S.c) - S.r, 1e-6)
// (projScale = viewport height in pixels / (2 tan(vertical fov / 2)), so projected is pixels), draw a cluster when
//    projected(error, lod sphere) <= threshold  AND  projected(parentError, parent lod sphere) > threshold.
// Errors are monotonic (a parent's error is strictly above its children's) and lod spheres nest, so the test is
// consistent within a group and the cut has no gaps and no overlaps. At threshold 0 the cut is exactly level 0.
// All clusters of one group make the same choice, and a group's outer boundary was locked while it was simplified,
// so a cut mixing levels has no cracks in the bark. Leaves are loose pieces and cannot crack.
//
// voxelise() gives the far level, VoxelBricks:
//    cell: edge of one cell (metres); origin: x, y, z of the grid's corner (cells from the plant's box min);
//    dims: cells along x, y, z (the plant's box over cell, rounded up);
//    bricks: Int32Array, 3 a brick: the brick's corner in BRICK cells (BRICK = 8, so cells bx*8 .. bx*8+7); only
//      bricks holding surface are stored, in Morton-free x-fastest order of (bz, by, bx);
//    colour: Uint8Array, 4 a cell, 512 cells a brick (x fastest, then y, then z): r, g, b (sRGB) and coverage
//      (0..255: the surface area in the cell over the cell's face area, capped at 1; 0 = empty cell);
//    normal: Uint8Array, 4 a cell, same order: the area-weighted mean normal as (n * 0.5 + 0.5) * 255, and in a its
//      length (255: all the surface faces one way; low: leaves facing every way, as in a crown).
//
// What a reviewer should know: see the tops of cluster-solid.ts (how cards become leaves, and what is approximate)
// and cluster-dag.ts (clustering, simplification, and how leaves are thinned).
import type { PlantGeometry } from './geometry';
import { normalise, type Recipe } from './recipe';
import { buildDag, buildRecordDag, enclose, LEAF_PX_PER_CUT, MAX_TRIANGLES, ritter, type Sphere } from './cluster-dag';
import { PART_BARK, PART_BLADES, PART_LEAVES, PART_PETALS, REC_FLOATS, solidLeaves, TPL_FLOATS, VERTEX_FLOATS, type LeafRecords, type SolidOptions, type SolidPlant } from './cluster-solid';

export { solidLeaves, type SolidOptions, type SolidPlant, type LeafRecords, MAX_TRIANGLES, PART_BARK, PART_LEAVES, PART_PETALS, PART_BLADES, REC_FLOATS, TPL_FLOATS };
export { LEAF_VARIANTS, INSTANCED_LEAVES_PER_CARD } from './cluster-solid';
export { solidLeafBlades, solidOutline, bladeMesh, earClip } from './cluster-leaf';

export const VERTEX_STRIDE = VERTEX_FLOATS, CLUSTER_FLOATS = 20, CLUSTER_INTS = 8, ROOT_ERROR = 3e38, NO_GROUP = 0xffffffff, BRICK = 8;

export interface ClusteredPlant {
  vertices: Float32Array; indices: Uint32Array; clusters: Float32Array; clusterInfo: Uint32Array; levels: Uint32Array;
  /** Instanced leaves (see the format above), thinned copies included. */
  leaves?: LeafRecords;
  /** Box of the finest level. */
  bounds: { min: [number, number, number]; max: [number, number, number] };
  stats: { clusters: number; groups: number; levels: number; finestTriangles: number; bytes: number };
}

/** Clusters and their DAG from a solid plant (or straight from a recipe and its grown geometry). */
export function buildClusters(solid: SolidPlant): ClusteredPlant;
export function buildClusters(recipe: Recipe, geometry: PlantGeometry, options?: SolidOptions): ClusteredPlant;
export function buildClusters(a: SolidPlant | Recipe, geometry?: PlantGeometry, options?: SolidOptions): ClusteredPlant {
  const solid = geometry ? solidLeaves(a as Recipe, geometry, options) : (a as SolidPlant);
  const dag = buildDag(solid);
  const F = VERTEX_FLOATS, P = dag.vertices, C = dag.corners;
  const lr = solid.leafRecords && solid.leafRecords.records.length ? solid.leafRecords : null;
  const T = lr ? lr.tpl : null;
  const rd = lr ? buildRecordDag(lr, [T![3], T![lr.variants * 4 + 3]], dag.groups, 0, 16, options?.thinError ?? 1, options?.leafPx ?? LEAF_PX_PER_CUT) : null;
  const leaves: LeafRecords | undefined = lr && rd ? { ...lr, records: rd.records } : undefined;
  // (one list of both kinds; table order: by level, then as built (triangle clusters first), so a level is contiguous)
  const all: { tri: number; rec: number; level: number }[] = [];
  dag.clusters.forEach((c, i) => all.push({ tri: i, rec: -1, level: c.level }));
  rd?.clusters.forEach((c, i) => all.push({ tri: -1, rec: i, level: c.level }));
  const order = all.map((_, i) => i).sort((x, y) => all[x].level - all[y].level || x - y);
  const n = all.length;
  const tris = dag.clusters.reduce((s, c) => s + c.tris.length, 0);
  const indices = new Uint32Array(tris * 3), clusters = new Float32Array(n * CLUSTER_FLOATS), info = new Uint32Array(n * CLUSTER_INTS);
  const nLevels = Math.max(dag.levels, rd ? rd.levels : 0);
  const levels = new Uint32Array(nLevels * 2 + 2);
  let at = 0, maxLevel = 0;
  order.forEach((ai, row) => {
    const f = row * CLUSTER_FLOATS, o = row * CLUSTER_INTS, e = all[ai];
    if (e.rec >= 0) {
      const c = rd!.clusters[e.rec], tt = T![(c.kind * lr!.variants) * 4 + 3];
      info[o] = c.first; info[o + 1] = c.count * tt; info[o + 2] = c.level; info[o + 3] = PART_LEAVES;
      info[o + 4] = c.group < 0 ? NO_GROUP : c.group; info[o + 5] = c.parentGroup < 0 ? NO_GROUP : c.parentGroup;
      info[o + 6] = c.count; info[o + 7] = c.kind + 1;
      clusters.set(c.bounds, f); clusters.set([0, 1, 0, 2], f + 4);
      clusters[f + 8] = c.error; clusters[f + 9] = c.parentGroup < 0 ? ROOT_ERROR : c.parentError;
      clusters.set(c.lod, f + 10);
      if (c.parentGroup >= 0) clusters.set(c.parentLod, f + 14);
      levels[c.level * 2]++; levels[c.level * 2 + 1] += c.count * tt;
      maxLevel = Math.max(maxLevel, c.level);
      return;
    }
    const c = dag.clusters[e.tri];
    info[o] = at; info[o + 1] = c.tris.length; info[o + 2] = c.level; info[o + 3] = c.part;
    info[o + 4] = c.group < 0 ? NO_GROUP : c.group; info[o + 5] = c.parentGroup < 0 ? NO_GROUP : c.parentGroup;
    const vs: number[] = [];
    for (const t of c.tris) for (let k = 0; k < 3; k++) { indices[at++] = C[t * 3 + k]; vs.push(C[t * 3 + k]); }
    const b = ritter(vs, (v, k) => P[v * F + k]);
    clusters.set(b, f);
    clusters.set(cone(c.tris, c.part === PART_BARK), f + 4);
    clusters[f + 8] = c.error;
    clusters[f + 9] = c.parentGroup < 0 ? ROOT_ERROR : c.parentError;
    // (a level-0 lod sphere is its own bounds; others the group's, which encloses the children's)
    clusters.set(c.level === 0 ? b : c.lod, f + 10);
    if (c.parentGroup >= 0) clusters.set(c.parentLod, f + 14);
    levels[c.level * 2]++; levels[c.level * 2 + 1] += c.tris.length;
    maxLevel = Math.max(maxLevel, c.level);
  });
  // (level 0's parent lod spheres were taken from the group's spheres built from the children's lod spheres, which
  // for level 0 were their vertex spheres from the build: those enclose the Ritter bounds above, so nesting holds)
  const lv = levels.slice(0, (maxLevel + 1) * 2);
  const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let r = 0; r < lv[0]; r++) {
    const o = r * CLUSTER_INTS;
    if (info[o + 7]) {
      // (record clusters: their bounds spheres)
      const f = r * CLUSTER_FLOATS;
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], clusters[f + k] - clusters[f + 3]); hi[k] = Math.max(hi[k], clusters[f + k] + clusters[f + 3]); }
      continue;
    }
    for (let i = info[o]; i < info[o] + info[o + 1] * 3; i++) { const v = indices[i]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[v * F + k]); hi[k] = Math.max(hi[k], P[v * F + k]); } }
  }
  const bytes = P.byteLength + indices.byteLength + clusters.byteLength + info.byteLength + lv.byteLength + (leaves ? leaves.records.byteLength + leaves.tplVertices.byteLength : 0);
  return { vertices: P, indices, clusters, clusterInfo: info, levels: lv, ...(leaves ? { leaves } : {}), bounds: { min: lo, max: hi },
    stats: { clusters: n, groups: dag.groups + (rd ? rd.groups : 0), levels: maxLevel + 1, finestTriangles: lv[1], bytes } };

  /** The normal cone of a cluster's triangles: axis the area-weighted mean normal, cutoff sin(half-angle) (2: never
   * culled, for two-sided parts or a spread of 90 degrees or more). */
  function cone(ts: number[], oneSided: boolean): [number, number, number, number] {
    const ns: number[][] = [];
    const s = [0, 0, 0];
    for (const t of ts) {
      const a = C[t * 3] * F, b = C[t * 3 + 1] * F, c = C[t * 3 + 2] * F;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(f[0], f[1], f[2]);
      if (l < 1e-20) continue;
      for (let k = 0; k < 3; k++) s[k] += f[k];
      ns.push([f[0] / l, f[1] / l, f[2] / l]);
    }
    const l = Math.hypot(s[0], s[1], s[2]);
    if (!oneSided || l < 1e-20) return [0, 1, 0, 2];
    const ax = [s[0] / l, s[1] / l, s[2] / l];
    let minDot = 1;
    for (const m of ns) minDot = Math.min(minDot, m[0] * ax[0] + m[1] * ax[1] + m[2] * ax[2]);
    // (half-angle α = acos(minDot); cutoff sin α, or never culled at α ≥ 90°)
    return [ax[0], ax[1], ax[2], minDot <= 0.0 ? 2 : Math.sqrt(Math.max(0, 1 - minDot * minDot))];
  }
}

/** The ArrayBuffers of a clustered plant, for postMessage from a Web Worker without a copy:
 * `worker.postMessage(plant, transferables(plant))`. The build is plain TypeScript with no DOM, so it runs in a
 * worker as it is; after the transfer the worker's copy is detached. Each array owns its whole buffer. */
export function transferables(plant: ClusteredPlant): ArrayBuffer[] {
  const l = plant.leaves;
  return [plant.vertices, plant.indices, plant.clusters, plant.clusterInfo, plant.levels, ...(l ? [l.records, l.tplVertices, l.tplIndices, l.tpl] : [])].map((a) => a.buffer as ArrayBuffer);
}

/** One record's template placed (see LeafRecords): its vertices in core's 16-float format appended to `out`, and its
 * triangles (indices from `base`, the first of them) appended to `idx`. `kind` 0 the full leaf, 1 the kite. */
export function expandRecord(l: LeafRecords, r: number, kind: number, out: number[], idx: number[], base: number): void {
  const R = l.records, o = r * REC_FLOATS, t = (kind * l.variants + Math.round(R[o + 17])) * 4;
  const v0 = l.tpl[t], nv = l.tpl[t + 1], i0 = l.tpl[t + 2], nt = l.tpl[t + 3];
  const L = [R[o + 3], R[o + 4], R[o + 5]], N = [R[o + 6], R[o + 7], R[o + 8]];
  const A = [L[1] * N[2] - L[2] * N[1], L[2] * N[0] - L[0] * N[2], L[0] * N[1] - L[1] * N[0]];
  for (let v = 0; v < nv; v++) {
    const q = (v0 + v) * TPL_FLOATS, T = l.tplVertices, x = T[q] * R[o + 10], y = T[q + 1] * R[o + 9], z = T[q + 2] * R[o + 9];
    for (let k = 0; k < 3; k++) out.push(R[o + k] + A[k] * x + L[k] * y + N[k] * z);
    const nx = T[q + 3], ny = T[q + 4], nz = T[q + 5];
    for (let k = 0; k < 3; k++) out.push(A[k] * nx + L[k] * ny + N[k] * nz);
    out.push(R[o + 18] + T[q + 1] * R[o + 20] + T[q] * R[o + 22], R[o + 19] + T[q + 1] * R[o + 21] + T[q] * R[o + 23]);
    out.push(R[o + 11], R[o + 12], R[o + 13], R[o + 14], R[o + 15], R[o + 16], T[q + 6], T[q + 7]);
  }
  for (let i = 0; i < nt * 3; i++) idx.push(base + l.tplIndices[i0 + i]);
}

/** The cut at an error in metres (no eye: every cluster whose error is at most maxError and whose parent's is above
 * it), as a plain triangle soup in core's 16-float vertex format with each triangle's part: what the voxeliser reads.
 * At maxError 0 it is the finest level (every leaf record placed as its full template). */
export function soupAt(plant: ClusteredPlant, maxError = 0): { vertices: Float32Array; indices: Uint32Array; part: Uint8Array } {
  const C = plant.clusters, I = plant.clusterInfo, n = I.length / CLUSTER_INTS;
  const idx: number[] = [], part: number[] = [], extra: number[] = [];
  const nv = plant.vertices.length / VERTEX_FLOATS;
  for (let c = 0; c < n; c++) {
    const f = c * CLUSTER_FLOATS, o = c * CLUSTER_INTS;
    if (!(C[f + 8] <= maxError && C[f + 9] > maxError)) continue;
    if (I[o + 7] && plant.leaves) {
      const before = idx.length;
      for (let r = I[o]; r < I[o] + I[o + 6]; r++) expandRecord(plant.leaves, r, I[o + 7] - 1, extra, idx, nv + (extra.length / VERTEX_FLOATS));
      for (let i = before; i < idx.length; i += 3) part.push(I[o + 3]);
      continue;
    }
    for (let i = I[o]; i < I[o] + I[o + 1] * 3; i++) idx.push(plant.indices[i]);
    for (let t = 0; t < I[o + 1]; t++) part.push(I[o + 3]);
  }
  const vertices = new Float32Array(plant.vertices.length + extra.length);
  vertices.set(plant.vertices); vertices.set(extra, plant.vertices.length);
  return { vertices, indices: Uint32Array.from(idx), part: Uint8Array.from(part) };
}

/** The clusters a frame draws (see the cut rule above): cluster rows, in table order. */
export function selectCut(plant: ClusteredPlant, eye: readonly [number, number, number], projScale: number, threshold: number): number[] {
  const out: number[] = [], C = plant.clusters, n = plant.clusterInfo.length / CLUSTER_INTS;
  const projected = (e: number, o: number) => {
    const d = Math.hypot(C[o] - eye[0], C[o + 1] - eye[1], C[o + 2] - eye[2]) - C[o + 3];
    return (e * projScale) / Math.max(d, 1e-6);
  };
  for (let i = 0; i < n; i++) {
    const f = i * CLUSTER_FLOATS;
    if (projected(C[f + 8], f + 10) <= threshold && (C[f + 9] >= ROOT_ERROR || projected(C[f + 9], f + 14) > threshold)) out.push(i);
  }
  return out;
}

export interface VoxelBricks {
  cell: number; origin: [number, number, number]; dims: [number, number, number];
  bricks: Int32Array; colour: Uint8Array; normal: Uint8Array;
}

const hexLinear = (hex: string | undefined, fallback: number[]) => {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  return [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
};
const toSrgb = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));

/** The far level: the finest level's surface in a sparse grid of 8 × 8 × 8 bricks, `resolution` cells along the
 * plant's longest side (64 to 128 is the intended range). Each triangle is sampled on a barycentric lattice at
 * under half a cell's spacing and each sample adds its share of the triangle's area, area-weighted normal and colour
 * to the cell it falls in. This is sampling, not an exact triangle-box overlap test (Akenine-Möller, "Fast 3D
 * Triangle-Box Overlap Testing", 2001, would be exact): a cell grazed by less than half a cell of a triangle may be
 * missed, which for a far stand-in at most loses a faint edge. Colour: the recipe's surface colours (bark, leaf,
 * petal) varied by each leaf's tint by surface.leafVariation; the painted atlas is not read (core has no pictures). */
export function voxelise(plant: ClusteredPlant, resolution = 96, recipe?: Recipe): VoxelBricks {
  const r = recipe ? normalise(recipe) : null, su = (r?.surface ?? {}) as { bark?: string; leaf?: string; petal?: string; leafVariation?: number };
  const colours = [hexLinear(su.bark, [0.1, 0.08, 0.06]), hexLinear(su.leaf, [0.1, 0.2, 0.04]), hexLinear(su.petal, [0.8, 0.8, 0.8]), hexLinear(su.leaf, [0.1, 0.2, 0.04])];
  const vary = su.leafVariation ?? 0.35;
  const { min, max } = plant.bounds, ext = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-6);
  const h = ext / resolution, F = VERTEX_FLOATS, P = plant.vertices;
  const dims: [number, number, number] = [0, 1, 2].map((k) => Math.max(1, Math.ceil((max[k] - min[k]) / h - 1e-6))) as [number, number, number];
  // (accumulators per filled cell: area, normal x3, colour x3)
  const acc = new Map<number, Float64Array>();
  const key = (x: number, y: number, z: number) => (z * dims[1] + y) * dims[0] + x;
  const n0 = plant.levels[0], info = plant.clusterInfo;
  for (let c = 0; c < n0; c++) {
    const first = info[c * CLUSTER_INTS], count = info[c * CLUSTER_INTS + 1], part = info[c * CLUSTER_INTS + 3];
    for (let t = 0; t < count; t++) {
      const a = plant.indices[first + t * 3] * F, b = plant.indices[first + t * 3 + 1] * F, d = plant.indices[first + t * 3 + 2] * F;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[d] - P[a], P[d + 1] - P[a + 1], P[d + 2] - P[a + 2]];
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], area = Math.hypot(f[0], f[1], f[2]) / 2;
      if (area < 1e-14) continue;
      const edge = Math.max(Math.hypot(u[0], u[1], u[2]), Math.hypot(v[0], v[1], v[2]), Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]));
      const m = Math.max(1, Math.ceil(edge / (0.5 * h))), samples = ((m + 1) * (m + 2)) / 2, w = area / samples;
      const tint = (P[a + 13] + P[b + 13] + P[d + 13]) / 3, k = part === PART_BARK ? 1 : 1 + vary * (tint - 0.5);
      const col = colours[part] ?? colours[1];
      for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) {
        const s = i / m, q = j / m;
        const x = Math.min(dims[0] - 1, Math.floor((P[a] + s * u[0] + q * v[0] - min[0]) / h)), y = Math.min(dims[1] - 1, Math.floor((P[a + 1] + s * u[1] + q * v[1] - min[1]) / h)), z = Math.min(dims[2] - 1, Math.floor((P[a + 2] + s * u[2] + q * v[2] - min[2]) / h));
        const id = key(Math.max(0, x), Math.max(0, y), Math.max(0, z));
        let e = acc.get(id); if (!e) acc.set(id, (e = new Float64Array(7)));
        e[0] += w; e[1] += (f[0] / (2 * area)) * w; e[2] += (f[1] / (2 * area)) * w; e[3] += (f[2] / (2 * area)) * w;
        e[4] += col[0] * k * w; e[5] += col[1] * k * w; e[6] += col[2] * k * w;
      }
    }
  }
  // (bricks holding any filled cell, in order of their corner (z, then y, then x))
  const bd = dims.map((d) => Math.ceil(d / BRICK));
  const brickIds = [...new Set([...acc.keys()].map((id) => { const x = id % dims[0], y = Math.floor(id / dims[0]) % dims[1], z = Math.floor(id / (dims[0] * dims[1])); return (Math.floor(z / BRICK) * bd[1] + Math.floor(y / BRICK)) * bd[0] + Math.floor(x / BRICK); }))].sort((p, q) => p - q);
  const bricks = new Int32Array(brickIds.length * 3), colour = new Uint8Array(brickIds.length * 512 * 4), normal = new Uint8Array(brickIds.length * 512 * 4);
  brickIds.forEach((bid, bi) => {
    const bx = bid % bd[0], by = Math.floor(bid / bd[0]) % bd[1], bz = Math.floor(bid / (bd[0] * bd[1]));
    bricks[bi * 3] = bx; bricks[bi * 3 + 1] = by; bricks[bi * 3 + 2] = bz;
    for (let z = 0; z < BRICK; z++) for (let y = 0; y < BRICK; y++) for (let x = 0; x < BRICK; x++) {
      const gx = bx * BRICK + x, gy = by * BRICK + y, gz = bz * BRICK + z;
      if (gx >= dims[0] || gy >= dims[1] || gz >= dims[2]) continue;
      const e = acc.get(key(gx, gy, gz));
      if (!e) continue;
      const o = (bi * 512 + (z * BRICK + y) * BRICK + x) * 4;
      colour[o] = toSrgb(Math.min(1, e[4] / e[0])); colour[o + 1] = toSrgb(Math.min(1, e[5] / e[0])); colour[o + 2] = toSrgb(Math.min(1, e[6] / e[0]));
      colour[o + 3] = Math.max(1, Math.round(255 * Math.min(1, e[0] / (h * h))));
      const nl = Math.hypot(e[1], e[2], e[3]), len = nl / e[0];
      const nn = nl > 1e-20 ? [e[1] / nl, e[2] / nl, e[3] / nl] : [0, 1, 0];
      normal[o] = Math.round((nn[0] * 0.5 + 0.5) * 255); normal[o + 1] = Math.round((nn[1] * 0.5 + 0.5) * 255); normal[o + 2] = Math.round((nn[2] * 0.5 + 0.5) * 255);
      normal[o + 3] = Math.round(255 * Math.min(1, len));
    }
  });
  return { cell: h, origin: [min[0], min[1], min[2]], dims, bricks, colour, normal };
}

export type { Sphere };
export { enclose, LEAF_PX_PER_CUT };
export * from './cluster-voxel';
