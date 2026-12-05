// The voxel far level, measured exactly (T-1122): a plant's real-triangle surface in a sparse grid of 8 × 8 × 8 bricks,
// in the VoxelBricks format of cluster.ts, with a per-cell occlusion beside it. It stands beside cluster.ts's
// voxelise() (which samples each triangle on a lattice) and differs from it in four ways:
//
//  1. Which cells a triangle touches is decided exactly, by the separating-axis test of Akenine-Möller, "Fast 3D
//     Triangle-Box Overlap Testing" (Journal of Graphics Tools, 2001): 13 axes (the box's 3 faces, the triangle's plane,
//     the 9 cross products of box and triangle edges). A twig thinner than a cell, or a leaf grazing a cell's corner,
//     is never missed.
//  2. How much of the triangle lies in each cell is its area clipped to the cell, by Sutherland and Hodgman,
//     "Reentrant Polygon Clipping" (Communications of the ACM, 1974), the clipped polygon's area by the cross-product
//     sum (Newell's method). So the area a cell holds is exact, not a count of samples.
//  3. Coverage is an opacity, not an area ratio. A crown is a turbid medium: the chance a ray crossing one cell's
//     length is stopped is 1 - exp(-G * A / h²), A the surface area in the cell, h the cell's edge, G the mean share
//     of a surface's area facing a random ray (Beer-Lambert extinction through a canopy, Monsi and Saeki, "On the
//     Factor Light in Plant Communities", 1953; G = 0.5 for leaves of every tilt, Ross, "The Radiation Regime and
//     Architecture of Plant Stands", 1981). Bark is not a cloud of small pieces but a wall larger than a cell, so it
//     covers its own share A / h² (capped at 1) as cluster.ts's voxelise() has it, and the two combine as independent
//     layers: 1 - (1 - min(1, A_bark / h²)) · exp(-0.5 · A_leaves / h²). (Found on the first picture: with bark taken
//     as a medium too, the trunk was see-through.) A renderer crossing a length L (in cells) of the cell uses 1 - (1 - coverage)^L, so a sparse crown lets light
//     and sight through at the rate its leaf area says.
//  4. Colour is the leaf's as the leaf shader colours it: the recipe's leaf colour, each leaf varied by its own random
//     (surface.leafVariation) and turned by the season the generator wrote into its tint (core's leafSeason code:
//     autumn turn, browning, spring freshness), translated from glsl/leaf.ts's season block. THE GAP: the painted
//     atlas (vein lines, mottle, the painted light and shade, a species' underside colour) lives in the three package
//     and is not read here; nor are the bark shader's furrow and accent colours. So a voxel's colour is the species'
//     flat colour. So that the three side can correct it part by part (voxel-pack.ts recolour, from the painted
//     atlas's mean), each cell also records the share of its colour weight that is bark (barkShare) and the flat
//     colours used (flat) (T-1129). Blossom (T-1129, second round): a flowering tree's flowers are leaf cards on the
//     single-leaf atlas cells the atlas painter makes flowers (three's atlas.ts: cell (cx, cy) of the 2 × 2 single
//     block blooms when (cy · 2 + cx + 0.5) / 4 < foliage.blossom; on the twig cluster cells each painted leaf is a
//     flower with chance foliage.blossom). A leaf triangle takes the recipe's petal colour by its cell's blossom share
//     (1 or 0 on a single cell, foliage.blossom on a cluster cell), as do the petals part's triangles wholly, and each
//     cell records its blossom share (petalShare) beside its bark share.
//
// Normal: the area-weighted mean of the unit normals, its length kept (a: 255 when all face one way, low for leaves
// facing every way: the spread, as Toksvig, "Mipmapping Normal Maps", 2005, reads a shortened mean normal). Leaves are
// two-sided, so before averaging each leaf's normal is turned to face out from the crown's centre (the area-weighted
// centre of the leaves): the side a far eye mostly sees, and the side a crown's leaf shader lights. Bark keeps its own.
// Occlusion: the area-weighted mean of the vertices' occlusion (1 open .. 0 deep inside), one byte a cell.
//
// Pure, deterministic (no randomness at all: the same plant gives byte-identical arrays), no three.js, no DOM.
import { normalise, type Recipe } from './recipe';
import { BRICK, CLUSTER_INTS, soupAt, type ClusteredPlant, type VoxelBricks } from './cluster';
import { PART_BARK, PART_LEAVES, PART_PETALS, VERTEX_FLOATS, type SolidPlant } from './cluster-solid';

/** VoxelBricks plus one occlusion byte a cell (same order as colour, 512 a brick) and what the build cost. */
export interface VoxelBricksExact extends VoxelBricks {
  /** Per cell: the mean occlusion of its surface, 0..255 (255 open). */
  occlusion: Uint8Array;
  /** Per cell: the share of its colour weight (surface area) that is bark, 0..255. */
  barkShare: Uint8Array;
  /** Per cell: the share of its colour weight that is blossom (petals, or leaf cards on a blossom atlas cell), 0..255. */
  petalShare: Uint8Array;
  /** The flat linear colours the cells were coloured from (leaf: the recipe's leaf colour before per-leaf variation
   * and season; bark: the recipe's bark colour; petal: the recipe's petal colour). */
  flat: { leaf: [number, number, number]; bark: [number, number, number]; petal: [number, number, number] };
  stats: { triangles: number; cells: number; bricks: number; bytes: number };
}

/** The far level of a clustered plant's finest level, exactly (see the head of this file). `resolution`: cells along
 * the plant's longest side (64 to 128 intended). */
export function voxeliseExact(plant: ClusteredPlant, resolution = 96, recipe?: Recipe): VoxelBricksExact {
  // (instanced leaves have no stored triangles: the leaves come placed from their records, at the cut whose error is
  // half a cell (cluster.ts soupAt), finer than any cell can show)
  if (plant.leaves) {
    const { min, max } = plant.bounds, cell = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / resolution;
    const s = soupAt(plant, cell * 0.5);
    return voxelSoup(s.vertices, s.indices, s.part, resolution, recipe);
  }
  const n0 = plant.levels[0], info = plant.clusterInfo;
  const last = n0 > 0 ? info[(n0 - 1) * CLUSTER_INTS] + info[(n0 - 1) * CLUSTER_INTS + 1] * 3 : 0;
  const parts = new Uint8Array(last / 3);
  for (let c = 0; c < n0; c++) parts.fill(info[c * CLUSTER_INTS + 3], info[c * CLUSTER_INTS] / 3, info[c * CLUSTER_INTS] / 3 + info[c * CLUSTER_INTS + 1]);
  return voxelSoup(plant.vertices, plant.indices.subarray(0, last), parts, resolution, recipe);
}

/** The same from a solid plant (cluster-solid.ts), without building the cluster DAG: what a page wanting only the far
 * level uses (the DAG takes seconds on a big tree; this, a fraction of one). */
export function voxeliseSolid(solid: SolidPlant, resolution = 96, recipe?: Recipe): VoxelBricksExact {
  return voxelSoup(solid.vertices, solid.indices, solid.part, resolution, recipe);
}

// ---- colour ----

const hexLinear = (hex: string | undefined, fallback: number[]) => {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return fallback;
  return [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
};
const toSrgb = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const fract = (x: number) => x - Math.floor(x);

/** A leaf's colour (linear) from the species' colour and its tint: the tint's whole part is the season's code (core's
 * leafSeason: turn, brown and fresh, 0..31 each), its fraction the leaf's own random. Translated from the season block
 * of glsl/leaf.ts; the bough's own hue there (vClump) is taken from the leaf's random here, which a far cell blends
 * anyway. */
export function leafColour(base: readonly number[], autumn: readonly number[], tint: number, variation: number): [number, number, number] {
  const k = Math.floor(tint), own = tint - k;
  const turn0 = (k % 32) / 31, brown = (Math.floor(k / 32) % 32) / 31, fresh = (Math.floor(k / 1024) % 32) / 31;
  const v = 1 + variation * (own - 0.5);
  let c = [base[0] * v, base[1] * v, base[2] * v];
  const turn = Math.min(1, turn0 * (2 + 1.5 * fract(own * 5.13))), hue = Math.min(1, Math.max(0, fract(own * 3.7) * 1.3 - 0.15));
  c[2] *= 1 - 0.7 * smooth(0, 0.3, turn);
  const L = (c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1) * 6;
  const gold = [0.55, 0.32, 0.015], h = Math.sqrt(hue) * smooth(0.2, 1, turn);
  c = c.map((x, i) => x + ((gold[i] + (autumn[i] - gold[i]) * h) * L - x) * turn);
  const dead = [0.13, 0.05, 0.015];
  c = c.map((x, i) => x + (dead[i] * L - x) * brown);
  const spring = [0.5, 0.25, -0.3];
  return [c[0] * (1 + fresh * spring[0]), c[1] * (1 + fresh * spring[1]), c[2] * (1 + fresh * spring[2])];
}

// ---- the exact overlap test and the clip ----

/** Akenine-Möller's separating-axis test (2001) of a triangle (a, b, c, already relative to the box's centre) against
 * an axis-aligned box of half-size `hs`. True when they overlap. */
export function triangleBoxOverlap(a: readonly number[], b: readonly number[], c: readonly number[], hs: number): boolean {
  const e = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - b[0], c[1] - b[1], c[2] - b[2]], [a[0] - c[0], a[1] - c[1], a[2] - c[2]]];
  const v = [a, b, c];
  // (the 9 axes edge × box axis: axis = unit_j × e_i)
  for (const ed of e) for (let j = 0; j < 3; j++) {
    const ax = j === 0 ? [0, -ed[2], ed[1]] : j === 1 ? [ed[2], 0, -ed[0]] : [-ed[1], ed[0], 0];
    const p0 = ax[0] * v[0][0] + ax[1] * v[0][1] + ax[2] * v[0][2], p1 = ax[0] * v[1][0] + ax[1] * v[1][1] + ax[2] * v[1][2], p2 = ax[0] * v[2][0] + ax[1] * v[2][1] + ax[2] * v[2][2];
    const r = hs * (Math.abs(ax[0]) + Math.abs(ax[1]) + Math.abs(ax[2]));
    if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;
  }
  // (the box's own 3 axes: the triangle's box against the box)
  for (let k = 0; k < 3; k++) if (Math.min(a[k], b[k], c[k]) > hs || Math.max(a[k], b[k], c[k]) < -hs) return false;
  // (the triangle's plane: the box's projected radius on the normal against the plane's distance from the centre)
  const n = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]];
  const d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
  return Math.abs(d) <= hs * (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]));
}

/** The area of a triangle's part inside the unit cell [x, x+1] × [y, y+1] × [z, z+1] (cell units), by clipping it to
 * the cell's six planes in turn (Sutherland and Hodgman 1974) and summing the cross products round the polygon. */
export function clippedArea(tri: readonly number[][], cell: readonly number[]): number {
  let poly: number[][] = tri.map((p) => [p[0], p[1], p[2]]);
  for (let k = 0; k < 3 && poly.length; k++) for (const side of [0, 1]) {
    const lim = cell[k] + side, inside = (p: number[]) => (side ? p[k] <= lim : p[k] >= lim);
    const out: number[][] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], pin = inside(p), qin = inside(q);
      if (pin) out.push(p);
      if (pin !== qin) { const t = (lim - p[k]) / (q[k] - p[k]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]); }
    }
    poly = out;
  }
  if (poly.length < 3) return 0;
  let sx = 0, sy = 0, sz = 0;
  for (let i = 1; i + 1 < poly.length; i++) {
    const u = [poly[i][0] - poly[0][0], poly[i][1] - poly[0][1], poly[i][2] - poly[0][2]], w = [poly[i + 1][0] - poly[0][0], poly[i + 1][1] - poly[0][1], poly[i + 1][2] - poly[0][2]];
    sx += u[1] * w[2] - u[2] * w[1]; sy += u[2] * w[0] - u[0] * w[2]; sz += u[0] * w[1] - u[1] * w[0];
  }
  return Math.hypot(sx, sy, sz) / 2;
}

// ---- the build ----

const ACC = 12; // area, normal x3, colour x3, occlusion, leaves' optical depth, bark's area, bark's colour weight, petal weight

/** The share of a leaf card with this mean uv that the atlas paints as flowers (see the head of this file): a single
 * cell is wholly flower or wholly leaf, a twig cluster cell flowers by the blossom share. */
export function blossomCell(u: number, v: number, blossom: number): number {
  if (!(blossom > 0)) return 0;
  const cx = Math.min(3, Math.max(0, Math.floor(u * 4))), cy = Math.min(3, Math.max(0, Math.floor(v * 4)));
  if (cx >= 2 || cy >= 2) return Math.min(1, blossom);
  return (cy * 2 + cx + 0.5) / 4 < blossom ? 1 : 0;
}

function voxelSoup(P: Float32Array, idx: Uint32Array, parts: Uint8Array, resolution: number, recipe?: Recipe): VoxelBricksExact {
  const F = VERTEX_FLOATS, tris = idx.length / 3;
  const r = recipe ? normalise(recipe) : null;
  const su = (r?.surface ?? {}) as { bark?: string; leaf?: string; petal?: string; leafVariation?: number; autumn?: string };
  const bark = hexLinear(su.bark, [0.1, 0.08, 0.06]), leaf = hexLinear(su.leaf, [0.1, 0.2, 0.04]), petal = hexLinear(su.petal, [0.8, 0.8, 0.8]);
  const autumn = hexLinear(su.autumn, hexLinear('#c8641e', [0.5, 0.13, 0.01])), vary = su.leafVariation ?? 0.35;
  const blossom = r && (r.kind === 'tree' || r.kind === 'bush') ? ((r.foliage as { blossom?: number } | undefined)?.blossom ?? 0) : 0;
  // (the box of the triangles used, and the leaves' area-weighted centre that two-sided normals are turned out from)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], ctr = [0, 0, 0];
  let leafArea = 0;
  for (let t = 0; t < tris; t++) {
    for (let k = 0; k < 3; k++) { const v = idx[t * 3 + k] * F; for (let j = 0; j < 3; j++) { lo[j] = Math.min(lo[j], P[v + j]); hi[j] = Math.max(hi[j], P[v + j]); } }
    if (parts[t] !== PART_BARK) {
      const a = idx[t * 3] * F, b = idx[t * 3 + 1] * F, c = idx[t * 3 + 2] * F, ar = triArea(P, a, b, c);
      for (let j = 0; j < 3; j++) ctr[j] += ((P[a + j] + P[b + j] + P[c + j]) / 3) * ar;
      leafArea += ar;
    }
  }
  if (!tris) for (let j = 0; j < 3; j++) { lo[j] = 0; hi[j] = 0; }
  if (leafArea > 0) for (let j = 0; j < 3; j++) ctr[j] /= leafArea; else for (let j = 0; j < 3; j++) ctr[j] = (lo[j] + hi[j]) / 2;
  const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6), h = ext / resolution;
  const dims = [0, 1, 2].map((k) => Math.max(1, Math.ceil((hi[k] - lo[k]) / h - 1e-6))) as [number, number, number];
  const acc = new Map<number, Float64Array>();
  const key = (x: number, y: number, z: number) => (z * dims[1] + y) * dims[0] + x;
  const q = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rel = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < tris; t++) {
    const vs = [idx[t * 3] * F, idx[t * 3 + 1] * F, idx[t * 3 + 2] * F];
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) q[i][k] = (P[vs[i] + k] - lo[k]) / h;
    const u = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]], w = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], nl = Math.hypot(n[0], n[1], n[2]);
    if (nl < 1e-12) continue;
    for (let k = 0; k < 3; k++) n[k] /= nl;
    const part = parts[t], twoSided = part !== PART_BARK;
    if (twoSided) {
      // (turned to face out from the crown's centre)
      let s = 0;
      for (let k = 0; k < 3; k++) s += n[k] * ((P[vs[0] + k] + P[vs[1] + k] + P[vs[2] + k]) / 3 - ctr[k]);
      if (s < 0) for (let k = 0; k < 3; k++) n[k] = -n[k];
    }
    const tint = P[vs[0] + 13], occ = (P[vs[0] + 12] + P[vs[1] + 12] + P[vs[2] + 12]) / 3;
    const bloom = part === PART_PETALS ? 1 : part === PART_LEAVES ? blossomCell((P[vs[0] + 6] + P[vs[1] + 6] + P[vs[2] + 6]) / 3, (P[vs[0] + 7] + P[vs[1] + 7] + P[vs[2] + 7]) / 3, blossom) : 0;
    const lc = part === PART_BARK || bloom >= 1 ? bark : leafColour(leaf, autumn, tint, vary);
    const col = part === PART_BARK ? bark : bloom > 0 ? [0, 1, 2].map((k) => lc[k] + (petal[k] - lc[k]) * bloom) : lc;
    const x0 = Math.max(0, Math.floor(Math.min(q[0][0], q[1][0], q[2][0]))), x1 = Math.min(dims[0] - 1, Math.floor(Math.max(q[0][0], q[1][0], q[2][0])));
    const y0 = Math.max(0, Math.floor(Math.min(q[0][1], q[1][1], q[2][1]))), y1 = Math.min(dims[1] - 1, Math.floor(Math.max(q[0][1], q[1][1], q[2][1])));
    const z0 = Math.max(0, Math.floor(Math.min(q[0][2], q[1][2], q[2][2]))), z1 = Math.min(dims[2] - 1, Math.floor(Math.max(q[0][2], q[1][2], q[2][2])));
    const one = x0 === x1 && y0 === y1 && z0 === z1;
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let area: number;
      if (one) area = nl / 2;
      else {
        for (let i = 0; i < 3; i++) { rel[i][0] = q[i][0] - x - 0.5; rel[i][1] = q[i][1] - y - 0.5; rel[i][2] = q[i][2] - z - 0.5; }
        if (!triangleBoxOverlap(rel[0], rel[1], rel[2], 0.5 + 1e-9)) continue;
        area = clippedArea(q, [x, y, z]);
      }
      // (a grazing touch keeps a token weight, so the cell is filled and takes this surface's colour if it has none)
      const wgt = Math.max(area, 1e-6), id = key(x, y, z);
      let e = acc.get(id); if (!e) acc.set(id, (e = new Float64Array(ACC)));
      e[0] += wgt; e[1] += n[0] * wgt; e[2] += n[1] * wgt; e[3] += n[2] * wgt;
      e[4] += col[0] * wgt; e[5] += col[1] * wgt; e[6] += col[2] * wgt; e[7] += occ * wgt; if (twoSided) e[8] += 0.5 * area; else { e[9] += area; e[10] += wgt; }
      e[11] += bloom * wgt;
    }
  }
  // (bricks holding any filled cell, in order of their corner: z, then y, then x, as voxelise())
  const bd = dims.map((d) => Math.ceil(d / BRICK));
  const ids = new Set<number>();
  for (const id of acc.keys()) { const x = id % dims[0], y = Math.floor(id / dims[0]) % dims[1], z = Math.floor(id / (dims[0] * dims[1])); ids.add((Math.floor(z / BRICK) * bd[1] + Math.floor(y / BRICK)) * bd[0] + Math.floor(x / BRICK)); }
  const brickIds = [...ids].sort((a, b) => a - b);
  const C = BRICK ** 3, bricks = new Int32Array(brickIds.length * 3), colour = new Uint8Array(brickIds.length * C * 4), normal = new Uint8Array(brickIds.length * C * 4), occlusion = new Uint8Array(brickIds.length * C), barkShare = new Uint8Array(brickIds.length * C), petalShare = new Uint8Array(brickIds.length * C);
  brickIds.forEach((bid, bi) => {
    const bx = bid % bd[0], by = Math.floor(bid / bd[0]) % bd[1], bz = Math.floor(bid / (bd[0] * bd[1]));
    bricks[bi * 3] = bx; bricks[bi * 3 + 1] = by; bricks[bi * 3 + 2] = bz;
    for (let z = 0; z < BRICK; z++) for (let y = 0; y < BRICK; y++) for (let x = 0; x < BRICK; x++) {
      const gx = bx * BRICK + x, gy = by * BRICK + y, gz = bz * BRICK + z;
      if (gx >= dims[0] || gy >= dims[1] || gz >= dims[2]) continue;
      const e = acc.get(key(gx, gy, gz));
      if (!e) continue;
      const c = bi * C + (z * BRICK + y) * BRICK + x, o = c * 4;
      colour[o] = toSrgb(Math.min(1, e[4] / e[0])); colour[o + 1] = toSrgb(Math.min(1, e[5] / e[0])); colour[o + 2] = toSrgb(Math.min(1, e[6] / e[0]));
      colour[o + 3] = Math.max(1, Math.round(255 * (1 - (1 - Math.min(1, e[9])) * Math.exp(-e[8]))));
      const ml = Math.hypot(e[1], e[2], e[3]), nn = ml > 1e-20 ? [e[1] / ml, e[2] / ml, e[3] / ml] : [0, 1, 0];
      for (let k = 0; k < 3; k++) normal[o + k] = Math.round((nn[k] * 0.5 + 0.5) * 255);
      normal[o + 3] = Math.round(255 * Math.min(1, ml / e[0]));
      occlusion[c] = Math.round(255 * Math.min(1, Math.max(0, e[7] / e[0])));
      barkShare[c] = Math.round(255 * Math.min(1, e[10] / e[0]));
      petalShare[c] = Math.round(255 * Math.min(1, e[11] / e[0]));
    }
  });
  return { cell: h, origin: [lo[0], lo[1], lo[2]], dims, bricks, colour, normal, occlusion, barkShare, petalShare,
    flat: { leaf: [leaf[0], leaf[1], leaf[2]], bark: [bark[0], bark[1], bark[2]], petal: [petal[0], petal[1], petal[2]] },
    stats: { triangles: tris, cells: acc.size, bricks: brickIds.length, bytes: bricks.byteLength + colour.byteLength + normal.byteLength + occlusion.byteLength + barkShare.byteLength + petalShare.byteLength } };
}

function triArea(P: Float32Array, a: number, b: number, c: number) {
  const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
}
