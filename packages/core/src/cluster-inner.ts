// Inner leaves (T-1139): which of a crown's leaves cannot be seen from outside it, so the coarser record levels can
// leave them out.
//
// A far crown is seen as a shell: a leaf deep inside is covered by the leaves round it from every side. Thinning
// (Cook, Halstead, Planck and Ryu, "Stochastic Simplification of Aggregate Detail", 2007) treats it like any other leaf
// and keeps its area by enlarging the survivors, so a far tree draws its hidden interior too. This file measures, per
// leaf, how much of it shows from outside the crown; cluster-dag.ts's buildRecordDag then drops the hidden ones,
// without enlarging the others for them, from a chosen level on.
//
// The measure. The crown is taken as a turbid medium (Beer-Lambert extinction through a canopy: Monsi and Saeki, "On
// the Factor Light in Plant Communities", 1953): the leaf area is put into a coarse grid of cells as a leaf area
// density (m² of leaf per m³), and the chance a straight line of sight of length s through it is not stopped is
// exp(-G · density · s), G = 0.5 the mean share of a leaf's area facing a ray for leaves of every tilt (Ross, "The
// Radiation Regime and Architecture of Plant Stands", 1981), as cluster-voxel.ts already uses for the far voxels.
// From each cell, rays in D fixed directions spread evenly over the sphere (the spherical Fibonacci lattice: Swinbank
// and Purser, "Fibonacci grids: A novel approach to global modelling", 2006) are marched out of the grid in half-cell
// steps, summing the optical depth; a leaf takes each direction's depth by trilinear interpolation between the cell
// centres round it, so the measure varies smoothly through the crown and does not follow the grid's planes.
// A leaf's visibility is then the largest over the directions of w(d) · exp(-depth(d)): the best view of it from
// outside, the directions weighted by how often a tree is seen from there (1 from above and the side down to about 20
// degrees below the horizon, falling to 0.25 from straight below: trees are seen from the side and above, rarely from
// below). A leaf is hidden when its visibility is under a threshold: no direction sees more than that share of it. The
// threshold is a depth of shell, not the first surface: at 0.05 a leaf is kept while some line of sight reaches it
// through less than 3 optical depths, so gaps in the outer layer still show leaves behind them.
//
// Pure and deterministic: no randomness at all (fixed directions, fixed order); the same records give byte-identical
// results.
import { REC_FLOATS, TPL_FLOATS, type LeafRecords } from './cluster-solid';

/** The default: drop hidden leaves from this record level on (0 whole leaves, 1 kites, 2 the first thinned level). */
export const INNER_FROM = 2;
/** The default visibility under which a leaf is hidden (see the head of the file). */
export const INNER_THRESHOLD = 0.05;
/** Cells along the leaves' longest side, and directions over the sphere. */
export const INNER_RESOLUTION = 32, INNER_DIRECTIONS = 48;
/** Mean share of a leaf's area facing a ray, leaves of every tilt (Ross 1981). */
const G = 0.5;

/** D unit directions spread evenly over the sphere (Swinbank and Purser 2006), x, y, z each; y up. */
export function sphereDirections(D = INNER_DIRECTIONS): Float64Array {
  const out = new Float64Array(D * 3), golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < D; i++) {
    const y = 1 - (2 * (i + 0.5)) / D, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * golden;
    out[i * 3] = Math.cos(a) * r; out[i * 3 + 1] = y; out[i * 3 + 2] = Math.sin(a) * r;
  }
  return out;
}

/** How much a view from direction d (pointing from the leaf toward the eye) counts: 1 from above and the side down
 * to y = -0.35 (about 20 degrees below the horizon), falling linearly to 0.25 at y = -0.7 and below. */
export const viewWeight = (dy: number) => (dy >= -0.35 ? 1 : dy <= -0.7 ? 0.25 : 1 - (0.75 * (-0.35 - dy)) / 0.35);

/** A record's leaf area in m²: the template's own area (variant 0, the full leaf, x across and y along) times the
 * record's metres along and across. */
export function templateArea(L: LeafRecords): number {
  if (L.needles) return 1; // (base corners at x = ±1, tip at y = 1: area 1)
  // (template indices count from the template's first vertex, as expandRecord reads them)
  const v0 = L.tpl[0], i0 = L.tpl[2], nt = L.tpl[3], T = L.tplVertices, I = L.tplIndices;
  let a = 0;
  for (let t = 0; t < nt; t++) {
    const A = (v0 + I[i0 + t * 3]) * TPL_FLOATS, B = (v0 + I[i0 + t * 3 + 1]) * TPL_FLOATS, C = (v0 + I[i0 + t * 3 + 2]) * TPL_FLOATS;
    a += Math.abs((T[B] - T[A]) * (T[C + 1] - T[A + 1]) - (T[B + 1] - T[A + 1]) * (T[C] - T[A])) / 2;
  }
  return a;
}

export interface LeafVisibility {
  /** Per record: its best weighted view from outside (0 .. 1; see the head of the file). */
  visible: Float32Array;
  /** Per record: the weighted mean over the directions of exp(-depth): the share of views that see it. */
  mean: Float32Array;
  /** Only when asked (masks > 0): per record, two words of direction bits, bit d set when exp(-depth(d)) is at least
   * `masks` (seen from direction d, unweighted): for measuring a view-dependent cull. */
  seen?: Uint32Array;
  /** The grid used: cell edge (metres), its corner, cells along x, y, z. */
  cell: number; origin: [number, number, number]; dims: [number, number, number];
}

/** A record's middle: its anchor moved along by its length times the template's centre (the sphere's centre). */
const centreOf = (R: Float32Array, o: number, cy: number, k: number) => R[o + k] + R[o + 3 + k] * R[o + 9] * cy;

/** Each record's visibility from outside the crown, measured in the leaf area of `records` (by default the leaves'
 * own: level 0). */
export function leafVisibility(L: LeafRecords, records: Float32Array = L.records, resolution = INNER_RESOLUTION, D = INNER_DIRECTIONS, masks = 0): LeafVisibility {
  const R = REC_FLOATS, n = records.length / R, cy = L.centreY, area = templateArea(L);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const c = centreOf(records, i * R, cy, k); lo[k] = Math.min(lo[k], c); hi[k] = Math.max(hi[k], c); }
  if (!n) for (let k = 0; k < 3; k++) { lo[k] = 0; hi[k] = 0; }
  const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-3), h = ext / resolution;
  // (one empty cell of margin all round, so every leaf's eight interpolation cells exist)
  const origin: [number, number, number] = [lo[0] - h, lo[1] - h, lo[2] - h];
  const dims = [0, 1, 2].map((k) => Math.max(1, Math.ceil((hi[k] - lo[k]) / h)) + 2) as [number, number, number];
  const nx = dims[0], ny = dims[1], nz = dims[2], cells = nx * ny * nz;
  const at = (x: number, y: number, z: number) => (z * ny + y) * nx + x;
  // (leaf area density: each record's area into the cell holding its middle, over the cell's volume)
  const dens = new Float64Array(cells);
  for (let i = 0; i < n; i++) {
    const o = i * R, q = [0, 1, 2].map((k) => Math.min(dims[k] - 1, Math.max(0, Math.floor((centreOf(records, o, cy, k) - origin[k]) / h))));
    dens[at(q[0], q[1], q[2])] += area * records[o + 9] * records[o + 10];
  }
  for (let c = 0; c < cells; c++) dens[c] *= G / (h * h * h);
  // (the cells a leaf interpolates between: for a point at p, the cell centres at floor(p / h - 0.5) and one more)
  const lower = (i: number, k: number) => (centreOf(records, i * R, cy, k) - origin[k]) / h - 0.5;
  const need = new Int32Array(cells).fill(-1);
  let nNeed = 0;
  for (let i = 0; i < n; i++) {
    const b = [0, 1, 2].map((k) => Math.min(dims[k] - 2, Math.max(0, Math.floor(lower(i, k)))));
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const c = at(b[0] + dx, b[1] + dy, b[2] + dz); if (need[c] < 0) need[c] = nNeed++; }
  }
  // (optical depth from each needed cell's centre out of the grid, per direction, in half-cell steps sampled at their
  // middles: the first step lies in the cell itself, the mean depth of a leaf inside it)
  const dirs = sphereDirections(D), depth = new Float32Array(nNeed * D), ds = 0.5;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const id = need[at(x, y, z)];
    if (id < 0) continue;
    for (let d = 0; d < D; d++) {
      const ux = dirs[d * 3], uy = dirs[d * 3 + 1], uz = dirs[d * 3 + 2];
      let px = x + 0.5 + ux * ds * 0.5, py = y + 0.5 + uy * ds * 0.5, pz = z + 0.5 + uz * ds * 0.5, tau = 0;
      while (px >= 0 && py >= 0 && pz >= 0 && px < nx && py < ny && pz < nz) {
        tau += dens[at(px | 0, py | 0, pz | 0)];
        px += ux * ds; py += uy * ds; pz += uz * ds;
      }
      depth[id * D + d] = tau * ds * h;
    }
  }
  const w = new Float64Array(D);
  let wsum = 0;
  for (let d = 0; d < D; d++) { w[d] = viewWeight(dirs[d * 3 + 1]); wsum += w[d]; }
  const visible = new Float32Array(n), mean = new Float32Array(n), seen = masks > 0 ? new Uint32Array(n * 2) : undefined;
  const tau = new Float64Array(D);
  for (let i = 0; i < n; i++) {
    const f = [0, 1, 2].map((k) => lower(i, k)), b = f.map((v, k) => Math.min(dims[k] - 2, Math.max(0, Math.floor(v))));
    const t = f.map((v, k) => Math.min(1, Math.max(0, v - b[k])));
    tau.fill(0);
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const wt = (dx ? t[0] : 1 - t[0]) * (dy ? t[1] : 1 - t[1]) * (dz ? t[2] : 1 - t[2]);
      if (wt === 0) continue;
      const id = need[at(b[0] + dx, b[1] + dy, b[2] + dz)] * D;
      for (let d = 0; d < D; d++) tau[d] += wt * depth[id + d];
    }
    let best = 0, sum = 0;
    for (let d = 0; d < D; d++) {
      const e = Math.exp(-tau[d]), s = w[d] * e;
      if (s > best) best = s;
      sum += s;
      if (seen && e >= masks && d < 64) seen[i * 2 + (d >> 5)] |= 1 << (d & 31);
    }
    visible[i] = best; mean[i] = sum / wsum;
  }
  return { visible, mean, ...(seen ? { seen } : {}), cell: h, origin, dims };
}

/** Per record of `L.records` (level 0): 1 when hidden (visibility under `threshold`), else 0. */
export function hiddenLeaves(L: LeafRecords, threshold = INNER_THRESHOLD, resolution = INNER_RESOLUTION): Uint8Array {
  const v = leafVisibility(L, L.records, resolution).visible, out = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] < threshold ? 1 : 0;
  return out;
}

// ---- the coverage check ----

/** A crown's silhouette coverage seen along a direction, rasterised in core: the records of `rows` (record indices with
 * their template kind, 0 full, 1 kite) drawn as their templates' triangles, projected orthographically onto a square
 * of `px` × `px` pixels that frames the given sphere; returns the covered pixels. Triangles are filled by the
 * top-left-free half-space test at pixel centres (Pineda, "A Parallel Algorithm for Polygon Rasterization", 1988). */
export function coverage(L: LeafRecords, records: Float32Array, rows: ArrayLike<number>, kinds: ArrayLike<number>, dir: readonly number[], frame: readonly number[], px: number): { covered: number; mask: Uint8Array } {
  // (an image plane basis: u, v perpendicular to dir)
  const dl = Math.hypot(dir[0], dir[1], dir[2]), D = [dir[0] / dl, dir[1] / dl, dir[2] / dl];
  const up = Math.abs(D[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
  let U = [up[1] * D[2] - up[2] * D[1], up[2] * D[0] - up[0] * D[2], up[0] * D[1] - up[1] * D[0]];
  const ul = Math.hypot(U[0], U[1], U[2]); U = U.map((x) => x / ul);
  const V = [D[1] * U[2] - D[2] * U[1], D[2] * U[0] - D[0] * U[2], D[0] * U[1] - D[1] * U[0]];
  const s = px / (2 * frame[3]), mask = new Uint8Array(px * px);
  const toPx = (p: number[]): [number, number] => {
    const q = [p[0] - frame[0], p[1] - frame[1], p[2] - frame[2]];
    return [(q[0] * U[0] + q[1] * U[1] + q[2] * U[2]) * s + px / 2, (q[0] * V[0] + q[1] * V[1] + q[2] * V[2]) * s + px / 2];
  };
  const T = L.tplVertices, I = L.tplIndices, F = TPL_FLOATS, Rf = REC_FLOATS;
  for (let j = 0; j < rows.length; j++) {
    const r = rows[j], o = r * Rf, t = (kinds[j] * L.variants + Math.round(records[o + 17])) * 4;
    const v0 = L.tpl[t], nv = L.tpl[t + 1], i0 = L.tpl[t + 2], nt = L.tpl[t + 3];
    const A = [records[o + 4] * records[o + 8] - records[o + 5] * records[o + 7], records[o + 5] * records[o + 6] - records[o + 3] * records[o + 8], records[o + 3] * records[o + 7] - records[o + 4] * records[o + 6]];
    const P: [number, number][] = [];
    for (let v = 0; v < nv; v++) {
      const q = (v0 + v) * F, x = T[q] * records[o + 10], y = T[q + 1] * records[o + 9], z = T[q + 2] * records[o + 9];
      P.push(toPx([0, 1, 2].map((k) => records[o + k] + A[k] * x + records[o + 3 + k] * y + records[o + 6 + k] * z)));
    }
    for (let k = 0; k < nt; k++) fillTriangle(P[I[i0 + k * 3]], P[I[i0 + k * 3 + 1]], P[I[i0 + k * 3 + 2]], mask, px);
  }
  let covered = 0;
  for (let i = 0; i < mask.length; i++) covered += mask[i];
  return { covered, mask };
}

function fillTriangle(a: [number, number], b: [number, number], c: [number, number], mask: Uint8Array, px: number) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-12) return;
  const sg = area > 0 ? 1 : -1;
  const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(px - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(px - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
  const e = (p: [number, number], q: [number, number], x: number, y: number) => sg * ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const cx = x + 0.5, cyy = y + 0.5;
    if (e(a, b, cx, cyy) >= 0 && e(b, c, cx, cyy) >= 0 && e(c, a, cx, cyy) >= 0) mask[y * px + x] = 1;
  }
}

// ---- the view-dependent mask (T-1142) ----
//
// A cluster deep in a crown is hidden from most sides but not from all: the inner report (T-1139) found half an oak's
// clusters hidden from any one side at its middle levels, though almost none from every side. So each cluster carries
// the directions it can be SEEN from, as bits, and the renderer skips it when the direction from it to the eye (or to
// the sun) falls in a bin whose bit is clear. Bins: MASK_BANDS bands of equal area (equal steps of y, as Archimedes'
// hat-box theorem gives equal areas for equal heights on the sphere) times MASK_SECTORS sectors of azimuth: 48 bins of
// 4π/48 sr, about 30 degrees across at the horizon, which a shader finds from a direction with one atan2.
//
// The measure is the one above (Beer-Lambert through a turbid crown, Monsi and Saeki 1953, G = 0.5 after Ross 1981),
// marched from every grid cell a cluster touches in a finer set of directions (the spherical Fibonacci lattice,
// Swinbank and Purser 2006). A direction is seen from a cell when exp(-depth) >= threshold: at the default 0.05, a line
// of sight is counted as blocked only past 3 optical depths, where 95 % of such lines are stopped by a leaf.
// THE SAFE RULE: a bin's bit is set when the cluster is seen from ANY fine direction lying within `rho` of the bin (the
// bin's cell grown by rho), rho = the fine set's covering radius (so every direction inside the bin has a measured
// direction within it) plus a margin for what the bin cannot know: the perspective spread over a cluster seen from a
// finite distance, the wind's sway, and the trilinear smoothing. A cluster is skipped only where every measured
// direction in and round the bin is hidden. Its points look up the eight cells round them, and a point is seen when any
// of the eight is (more conservative than interpolating). Instances turned about y or scaled do not change it: the
// renderer takes the eye's direction into the plant's own frame first.
//
// Deterministic: no randomness, fixed directions and order.

export const MASK_BANDS = 4, MASK_SECTORS = 12, MASK_BINS = MASK_BANDS * MASK_SECTORS;
/** Fine directions measured, the margin added to their covering radius (degrees), the grid, the threshold. */
export const MASK_DIRECTIONS = 192, MASK_MARGIN = 6, MASK_RESOLUTION = 24, MASK_THRESHOLD = 0.05;
/** Bits a mask word holds: 24, so each word is an integer a float32 stores exactly (the cluster table is floats). */
export const MASK_WORD_BITS = 24;

/** The bin of a direction (plant's own frame, y up; need not be unit). The shader does the same sum. */
export function maskBin(x: number, y: number, z: number): number {
  const l = Math.hypot(x, y, z) || 1;
  const band = Math.min(MASK_BANDS - 1, Math.max(0, Math.floor(((y / l + 1) / 2) * MASK_BANDS)));
  let a = Math.atan2(z, x) / (2 * Math.PI);
  a -= Math.floor(a);
  return band * MASK_SECTORS + Math.min(MASK_SECTORS - 1, Math.floor(a * MASK_SECTORS));
}

/** Is bin `b` set in a mask's two words? */
export const maskHas = (m0: number, m1: number, b: number) => (b < MASK_WORD_BITS ? (m0 >>> b) & 1 : (m1 >>> (b - MASK_WORD_BITS)) & 1) === 1;

/** The largest angle (radians) from any direction to the nearest of a Fibonacci set of D: measured on a denser set. */
export function coveringRadius(D: number): number {
  const f = sphereDirections(D), t = sphereDirections(Math.max(4000, D * 20));
  let worst = 0;
  for (let i = 0; i < t.length / 3; i++) {
    let best = -1;
    for (let d = 0; d < D; d++) best = Math.max(best, t[i * 3] * f[d * 3] + t[i * 3 + 1] * f[d * 3 + 1] + t[i * 3 + 2] * f[d * 3 + 2]);
    worst = Math.max(worst, Math.acos(Math.min(1, best)));
  }
  return worst;
}

/** Per fine direction: the bins within `rho` radians of it (two words), found by sampling rings round it. */
function binsNear(dirs: Float64Array, rho: number): Uint32Array {
  const D = dirs.length / 3, out = new Uint32Array(D * 2);
  const set = (d: number, b: number) => { out[d * 2 + (b < MASK_WORD_BITS ? 0 : 1)] |= 1 << (b % MASK_WORD_BITS); };
  for (let d = 0; d < D; d++) {
    const v = [dirs[d * 3], dirs[d * 3 + 1], dirs[d * 3 + 2]];
    const up = Math.abs(v[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let a = [up[1] * v[2] - up[2] * v[1], up[2] * v[0] - up[0] * v[2], up[0] * v[1] - up[1] * v[0]];
    const al = Math.hypot(a[0], a[1], a[2]); a = a.map((x) => x / al);
    const b = [v[1] * a[2] - v[2] * a[1], v[2] * a[0] - v[0] * a[2], v[0] * a[1] - v[1] * a[0]];
    set(d, maskBin(v[0], v[1], v[2]));
    if (rho <= 0) continue;
    // (rings at a quarter, half, three quarters and all of rho, 48 points a ring: a 30-degree bin narrows to a few
    // degrees only near the poles, where the rings round a pole direction cross every sector)
    for (const s of [0.25, 0.5, 0.75, 1]) for (let k = 0; k < 48; k++) {
      const t = (k / 48) * 2 * Math.PI, c = Math.cos(rho * s), sn = Math.sin(rho * s);
      const w = [0, 1, 2].map((j) => v[j] * c + (a[j] * Math.cos(t) + b[j] * Math.sin(t)) * sn);
      set(d, maskBin(w[0], w[1], w[2]));
    }
  }
  return out;
}

/** The part of a ClusteredPlant (cluster.ts) the mask reads. */
export interface MaskPlant {
  vertices: Float32Array; indices: Uint32Array; clusters: Float32Array; clusterInfo: Uint32Array; levels: Uint32Array;
  leaves?: LeafRecords; bounds: { min: [number, number, number]; max: [number, number, number] };
}
export interface MaskOptions { directions?: number; margin?: number; resolution?: number; threshold?: number; /** (measuring) the angle round a fine direction, radians, instead of its covering radius plus the margin; 0: each direction marks only its own bin (the unsafe rule) */ rho?: number; /** (measuring) a point looks up only the cell it lies in, not the eight round it */ nearest?: boolean }

/** Per cluster (table order), two words of MASK_WORD_BITS bits: the bins it can be seen from (see above). Leaf area:
 * the level-0 leaf records, or the level-0 leaf, petal and blade triangles when the leaves are not records. Bark adds no
 * leaf area (so a trunk never hides anything: conservative). */
export function directionMasks(plant: MaskPlant, opt: MaskOptions = {}): Uint32Array {
  const D = opt.directions ?? MASK_DIRECTIONS, res = opt.resolution ?? MASK_RESOLUTION, th = opt.threshold ?? MASK_THRESHOLD;
  const rho = opt.rho ?? coveringRadius(D) + ((opt.margin ?? MASK_MARGIN) * Math.PI) / 180;
  const I = plant.clusterInfo, C8 = 8, nc = I.length / C8, L = plant.leaves, R = REC_FLOATS, P = plant.vertices, VF = 16;
  const { min, max } = plant.bounds;
  const ext = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1e-3), h = ext / res;
  const origin = [min[0] - h, min[1] - h, min[2] - h];
  const dims = [0, 1, 2].map((k) => Math.max(1, Math.ceil((max[k] - min[k]) / h)) + 2), nx = dims[0], ny = dims[1], nz = dims[2];
  const at = (x: number, y: number, z: number) => (z * ny + y) * nx + x;
  const dens = new Float64Array(nx * ny * nz);
  const cell = (p: number, k: number) => Math.min(dims[k] - 1, Math.max(0, Math.floor((p - origin[k]) / h)));
  const addArea = (x: number, y: number, z: number, a: number) => { dens[at(cell(x, 0), cell(y, 1), cell(z, 2))] += a; };
  const cy = L ? L.centreY : 0, area = L ? templateArea(L) : 0;
  // (each cluster's points: a record's middle, or a triangle cluster's vertices)
  const points = (c: number, f: (x: number, y: number, z: number) => void) => {
    const o = c * C8;
    if (I[o + 7] && L) { for (let r = I[o]; r < I[o] + I[o + 6]; r++) { const q = r * R; f(centreOf(L.records, q, cy, 0), centreOf(L.records, q, cy, 1), centreOf(L.records, q, cy, 2)); } return; }
    for (let i = I[o]; i < I[o] + I[o + 1] * 3; i++) { const v = plant.indices[i] * VF; f(P[v], P[v + 1], P[v + 2]); }
  };
  for (let c = 0; c < plant.levels[0]; c++) {
    const o = c * C8;
    if (I[o + 3] === 0) continue; // (bark)
    if (I[o + 7] && L) { for (let r = I[o]; r < I[o] + I[o + 6]; r++) { const q = r * R; addArea(centreOf(L.records, q, cy, 0), centreOf(L.records, q, cy, 1), centreOf(L.records, q, cy, 2), area * L.records[q + 9] * L.records[q + 10]); } continue; }
    for (let t = I[o] / 3; t < I[o] / 3 + I[o + 1]; t++) {
      const a = plant.indices[t * 3] * VF, b = plant.indices[t * 3 + 1] * VF, d = plant.indices[t * 3 + 2] * VF;
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[d] - P[a], P[d + 1] - P[a + 1], P[d + 2] - P[a + 2]];
      const ta = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      addArea((P[a] + P[b] + P[d]) / 3, (P[a + 1] + P[b + 1] + P[d + 1]) / 3, (P[a + 2] + P[b + 2] + P[d + 2]) / 3, ta);
    }
  }
  for (let i = 0; i < dens.length; i++) dens[i] *= G / (h * h * h);
  // (the cells any cluster's point looks up: the eight cell centres round it)
  const lowCell = (p: number, k: number) => Math.min(dims[k] - 2, Math.max(0, Math.floor((p - origin[k]) / h - 0.5)));
  const need = new Uint8Array(dens.length);
  for (let c = 0; c < nc; c++) points(c, (x, y, z) => {
    need[at(cell(x, 0), cell(y, 1), cell(z, 2))] = 1;
    const bx = lowCell(x, 0), by = lowCell(y, 1), bz = lowCell(z, 2);
    for (let k = 0; k < 8; k++) need[at(bx + (k & 1), by + ((k >> 1) & 1), bz + (k >> 2))] = 1;
  });
  // (per needed cell, the bins it is seen from: march each fine direction out of the grid, stopping once blocked)
  const dirs = sphereDirections(D), near = binsNear(dirs, rho), limit = -Math.log(th), ds = 0.5;
  const seen = new Uint32Array(dens.length * 2);
  const full0 = (1 << MASK_WORD_BITS) - 1, full1 = (1 << (MASK_BINS - MASK_WORD_BITS)) - 1;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const id = at(x, y, z);
    if (!need[id]) continue;
    let m0 = 0, m1 = 0;
    for (let d = 0; d < D; d++) {
      if ((m0 | near[d * 2]) === m0 && (m1 | near[d * 2 + 1]) === m1) continue; // (adds nothing new)
      const ux = dirs[d * 3] * ds, uy = dirs[d * 3 + 1] * ds, uz = dirs[d * 3 + 2] * ds;
      let px = x + 0.5 + ux * 0.5, py = y + 0.5 + uy * 0.5, pz = z + 0.5 + uz * 0.5, tau = 0;
      const lim = limit / (ds * h);
      while (px >= 0 && py >= 0 && pz >= 0 && px < nx && py < ny && pz < nz && tau <= lim) {
        tau += dens[at(px | 0, py | 0, pz | 0)];
        px += ux; py += uy; pz += uz;
      }
      if (tau <= lim) { m0 |= near[d * 2]; m1 |= near[d * 2 + 1]; if (m0 === full0 && m1 === full1) break; }
    }
    seen[id * 2] = m0; seen[id * 2 + 1] = m1;
  }
  const out = new Uint32Array(nc * 2);
  for (let c = 0; c < nc; c++) {
    let m0 = 0, m1 = 0;
    points(c, (x, y, z) => {
      if (opt.nearest) { const id = at(cell(x, 0), cell(y, 1), cell(z, 2)) * 2; m0 |= seen[id]; m1 |= seen[id + 1]; return; }
      const bx = lowCell(x, 0), by = lowCell(y, 1), bz = lowCell(z, 2);
      for (let k = 0; k < 8; k++) { const id = at(bx + (k & 1), by + ((k >> 1) & 1), bz + (k >> 2)) * 2; m0 |= seen[id]; m1 |= seen[id + 1]; }
    });
    out[c * 2] = m0; out[c * 2 + 1] = m1;
  }
  return out;
}
