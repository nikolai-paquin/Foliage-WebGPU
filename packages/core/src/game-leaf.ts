// The game tier's 'leaf' near form (T-947, a test): the detailed plant itself, thinned to a triangle budget (20,000,
// 15,000 or 12,000 for the whole plant), in place of the baked cluster cards. It is drawn by the detailed tier's own
// materials (the same leaf atlas, light through the leaves, wind), so it needs no pictures of its own.
//   - The leaves (and petals, flowers and fruit): the detailed plant's own leaf cards, a share of them kept, the kept
//     ones enlarged so the crown covers as much as before. This is stochastic pruning, implemented from the paper:
//     Cook, Halstead, Planck and Ryu, "Stochastic Simplification of Aggregate Detail", SIGGRAPH 2007. An aggregate of
//     many small, alike elements is drawn with a random subset of them, each kept element's area scaled up by the
//     inverse of the share kept, so the aggregate's expected cover and colour stay what they were. The paper orders
//     the elements so that any prefix is spread evenly; here the order is stratified in space: the crown is cut into
//     cells, each cell's elements are ranked in a seeded random order, and an element's key is its rank's share of the
//     cell plus a seeded offset for the cell, so taking every element under a key keeps the same share of every cell
//     (no gaps where a plain random pick happens to thin one patch more than another). The scale starts from the
//     paper's formula and is then measured: the crown's projected cover is rasterised from five directions, detailed
//     and thinned, and the scale corrected until the two agree (overlap between leaves makes the plain inverse-area
//     scale cover a little less than the detailed crown does). A leaf is enlarged about its own base (its
//     least-fluttering corner, wind w), so it stays on its twig. Petals are thinned at the same share as leaves, so
//     flowers and fruit stay in proportion, and their scale is measured on the petals' own cover.
//   - The wood: the detailed generator's own reduced bark (its `detail` path: twigs and then side shoots left out by
//     tier, fewer sides and rings), at the highest detail whose bark fits the wood's share of the budget. Its skeleton
//     is the detailed tree's, so the full-detail leaves still sit on its limbs; the dropped twigs are implied by them.
// How this differs from the detailed generator's own lower details (grow with `detail` < 1, used by @foliage/export's
// levels): there the leaves are regrown fewer, flattened, clustered into cards and enlarged by a fixed rule (the
// square root of the share kept), so a lower detail is a different leaf set; here the full-detail leaf set is pruned
// in place and the enlargement measured, so every kept leaf is one the detailed plant draws, where it draws it.
// Pure and seeded, from its own fork of the seed ('game-leaf'): the same recipe and budget give byte-identical arrays.
// T-949: made cheaper (one projection of every vertex per view, kept for every measure; the scale from the paper's
// formula then two or three model-guided corrections, not a nine-step bisection; the bark's detail guessed from the
// generator's typical bark-by-detail curve, then corrected, not bisected; one to three grows, not five), and the leaf card's fill (the share of it
// the painted leaf covers) set per plant from measured atlas data, not one guess; petals, which have no picture, fill
// all of theirs.
// T-953: two rules for two kinds of crown the plain prune served badly (see thin and pruneKeys):
//   - a clipped shape (a bush with `shear`: hedge, box, ball, cone) is a closed skin of leaves over a sparse inside, so
//     its leaves are kept from the skin first (the leaves within SHELL of the envelope's surface, by the envelope's own
//     measure q, 1 on the surface), stratified over the skin as before, and the inside's only once the whole skin is
//     kept: the inside cannot be seen through the skin, and a thinned skin over a kept inside shows the dark inside
//     through its gaps. A form of visibility-driven simplification: the elements that make the silhouette and the
//     faces are kept over those hidden behind them (as in Luebke and Erikson, "View-Dependent Simplification of
//     Arbitrary Polygonal Environments", SIGGRAPH 1997, where what cannot be seen is simplified first), the
//     visibility here known in advance from the envelope. Its order comes from its own fork of the seed.
//   - a strap leaf in a rosette (a linear leaf on a tuft: dragon tree, joshua tree) is enlarged across, not along: a
//     tuft's outline is the reach of its straps, and lengthened straps made each tuft wider (T-951: a quarter more
//     cover drawn at every budget, where the measure, which stood each leaf in as a small square, saw no change). Its
//     stand-in in the cover measure is the strap itself, its full length and `fill` of the card's width.
import { assemble, createRandom, grow, isNeedle, leafShapeIndex, normalise, type MeshData, type PlantGeometry, type Recipe } from './index';
import { bushPlan } from './grow';
import { envelopeFits } from './tree';

export interface LeafNearOptions {
  /** The whole plant's triangle ceiling (wood and leaves); the form aims a little under it. */
  budget: number;
  /** The detailed plant already grown at detail 1 from the same recipe. */
  from?: PlantGeometry;
  /** The wood's share of the budget (default: woodShare(budget)). */
  wood?: number;
  /** The share of a leaf card the painted leaf covers (0..1), for the cover measure. Default leafFillOf(recipe), an
   * estimate from measured atlases; a caller holding the plant's own leaf atlas can pass leafCardFill's exact value. */
  leafFill?: number;
  /** T-955: the largest linear scale a kept leaf may take (default 3). The leaf far form, thinned to a few thousand
   * triangles, may need more to keep the detailed crown's cover. */
  maxScale?: number;
  /** T-955: the cover to aim at, as a share of the detailed plant's measured cover (default 1). The leaf far form aims
   * a little under: seen from 60 m its few large leaves covered 5 to 10% more than the near form's many (T-955 sheets),
   * where the raster measure, which sees each leaf whole, finds them equal. */
  coverAim?: number;
  /** T-956: the largest linear scale a kept petal, flower head or fruit may take (default: maxScale). The leaf far form
   * caps it at 2: enlarged 3 or 4 times a flower is a solid blot (rhododendron, hydrangea and rose-bush's heads in the
   * T-955 sweep), so more of the petals are kept, at the share whose inverse-area scale is the cap, and the leaves give
   * up the triangles (keep the count, not the size). */
  petalMaxScale?: number;
  /** T-956: every linear leaf (willow, bottlebrush), not only a rosette's, enlarged across and not along, as T-953's
   * strap rule: lengthened three or four times in the leaf far form, linear leaves read as long pale straws. */
  straps?: boolean | 'all';
  /** T-961: 'pruned', the wood built from the detailed bark stem by stem (pruneWood), where the generator's detail
   * steps would leave no twig: a bare crown's far form. Default 'detail', the generator's reduced bark (barkFor). */
  woodForm?: 'detail' | 'pruned';
  /** T-961: the prune's stratifying grid, cells across the crown (default 10). Finer, each cell about a rosette's
   * size, keeps about the same share of every head's straps, so no head is thinned to a few stray straps. */
  cells?: number;
  /** T-961: the largest widening of a rosette's strap leaves, widened only (default maxScale): a strap a twentieth as
   * wide as it is long stays a strap widened eight times. */
  strapMaxScale?: number;
  /** T-968: the least share of the foliage's triangles (after the wood) the petals keep, for a plant whose colour is its
   * flowers (lavender, heather: at 900 the plain rule left lavender's spikes 2.5% of its triangles and it read bleached). */
  petalFloor?: number;
}

/** What the leaf form did, for the caller's readout and the tests. */
export interface LeafNearStats {
  budget: number;
  /** The detail the bark was grown at, and its triangles. */
  wood: { detail: number; triangles: number; pruned?: { share: number; widen: number } };
  /** Per thinned part: the detailed part's triangles, the kept triangles, the share kept, the linear scale of each
   * kept element, and the projected cover (0..1 of the measuring square, mean of five views) detailed and thinned. */
  leaves?: LeafPartStats;
  petals?: LeafPartStats;
  /** T-949: the leaf card fill the cover was measured with (the card's fill times FILL_CAL). */
  fill?: number;
}
export interface LeafPartStats { of: number; kept: number; share: number; scale: number; cover: [number, number] }

export interface LeafNearGeometry extends PlantGeometry { leafForm: LeafNearStats }

/** The wood's share of the whole budget: about a third at 20,000, a quarter at 12,000. Seen from 15 to 60 m the
 * crown's cover and colour are most of what the eye reads; the trunk and limbs keep their outline at a few thousand
 * triangles, and twigs under a few millimetres are under a pixel there. The smaller the budget, the more of it goes
 * to the leaves. */
export const woodShare = (budget: number) => Math.min(0.32, Math.max(0.22, 0.25 + (budget - 12000) * (0.07 / 8000)));

// The details tried for the bark, highest first (the bark's triangles fall with detail).
const DETAILS = [0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05];
// The bark's triangles at each of DETAILS as a share of its triangles at detail 1: the median of 24 trees and bushes
// measured on 2026-11-29 (T-949). It falls in steps (whole tiers of twigs and shoots dropped at 0.5, 0.4, 0.25 and
// 0.1), the same steps on every plant, so one plant's curve is about another's scaled; it gives the first guess.
const BARK_CURVE = [0.94, 0.92, 0.89, 0.84, 0.8, 0.73, 0.7, 0.69, 0.46, 0.45, 0.31, 0.3, 0.26, 0.26, 0.17, 0.16, 0.15, 0.05, 0.05];
// The measuring raster: RES pixels across the crown's ball (160: about 18 cm a pixel on a 20 m crown, a leaf
// cluster's width; T-949 measured 192 against 160 on five plants, the scales found within 0.01), from five directions
// (four round the side, one from 35 degrees up).
const RES = 160;
const VIEWS: [number, number][] = [[0, 0], [Math.PI / 4, 0], [Math.PI / 2, 0], [3 * Math.PI / 4, 0], [Math.PI / 8, 0.61]];

// The leaf card's fill (the share of the card the painted leaf covers), estimated from the recipe: a log-linear fit,
// by least squares, to the fill measured on every tree and bush with leaves (197 plants; T-949, 2026-11-29, scratch
// fillall.mjs and fit2.cjs): the mean alpha of @foliage/three's painted atlas over each card's uvs, weighted by the
// card's area. A factor per leaf shape (LEAF_SHAPES order; split, unmeasured, takes elliptic's), times the leaf's
// aspect to the power 0.62 and its cluster size to the power -0.24 (both but for needles), times e^(-1.18 petiole +
// 0.82 blossom + 0.35 for a spray): a longer stalk leaves less of the cell to the blade, flowers fill more, and a
// bigger cluster's leaves are drawn smaller in the cell. Its error is about 13% on the mean (a factor of up to 2.5 on
// a few: a weeping cherry, a broom), which moves the cover by about 1% (oak's measured fill 0.137 against 0.10 moved
// it by 1.6 to 2.3%).
const SHAPE_FILL = [0.58, 0.312, 0.595, 0.716, 0.367, 0.545, 0.501, 0.44, 0.566, 0.593, 0.447, 0.192, 0.592, 0.407, 0.278, 0.399, 0.556, 0.271, 0.211, 0.294, 0.344, 0.447];
// The measure's fill is the card's fill times this: calibrated on the rendered cover (@foliage/three's leaf material,
// the studio's game page, leafsheet, 2026-11-29) of seven trees (oak, golden-aspen, beech, norway-spruce, maple,
// scots-pine, willow) at 15, 30 and 60 m, where with the card's own fill the thinned crown covered a median 2.6% less
// than the detailed one at 15 m, 1.2% less at 30 m and 0.2% more at 60 m. The shrunken card is a stand-in for the
// painted leaf, which overlaps its neighbours less than a compact patch of the same area does; a little under the
// true fill makes up the difference. A fifth less moves the cover up by about 1%.
const FILL_CAL = 0.85;
/** The estimated share of a leaf card the painted leaf covers (see SHAPE_FILL). */
export function leafFillOf(recipe: Recipe): number {
  const fo = recipe.foliage, s = leafShapeIndex(fo?.leafShape ?? 0), needle = isNeedle(fo?.leafShape ?? 0);
  const f = (SHAPE_FILL[s] ?? 0.45) * (needle ? 1 : Math.pow(fo?.leafAspect ?? 0.7, 0.62) * Math.pow(Math.max(1, fo?.clusterSize ?? 7), -0.237))
    * Math.exp(-1.18 * (fo?.petiole ?? 0.15) + 0.82 * (fo?.blossom ?? 0) + (fo?.clusterForm === 'spray' ? 0.35 : 0));
  return Math.min(0.9, Math.max(0.02, Math.round(f * 1000) / 1000));
}

/**
 * A leaf mesh's exact card fill from its atlas's alpha: each triangle's uv footprint sampled at the atlas's pixel
 * centres, the mean alpha, weighted by the triangle's area in space (what the crown's cover sees). `alpha` is one byte
 * a pixel or RGBA (`stride` 4), row 0 at v = 0, `size` pixels square. For the caller that paints the atlas (the three.js
 * adapter) to pass as LeafNearOptions.leafFill.
 */
export function leafCardFill(m: MeshData, alpha: Uint8Array, size: number, stride = 1): number {
  const P = m.positions, U = m.uvs, I = m.indices;
  let wa = 0, wf = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2];
    const x0 = U[a * 2] * size, y0 = U[a * 2 + 1] * size, x1 = U[b * 2] * size, y1 = U[b * 2 + 1] * size, x2 = U[c * 2] * size, y2 = U[c * 2 + 1] * size;
    const ar = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (!ar) continue;
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const sg = ar > 0 ? 1 : -1;
    let s = 0, n = 0;
    const ya = Math.max(0, Math.floor(Math.min(y0, y1, y2))), yb = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)));
    const xa = Math.max(0, Math.floor(Math.min(x0, x1, x2))), xb = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const qx = x + 0.5, qy = y + 0.5;
      if (((x1 - x0) * (qy - y0) - (y1 - y0) * (qx - x0)) * sg < 0 || ((x2 - x1) * (qy - y1) - (y2 - y1) * (qx - x1)) * sg < 0 || ((x0 - x2) * (qy - y2) - (y0 - y2) * (qx - x2)) * sg < 0) continue;
      s += alpha[(y * size + x) * stride + stride - 1]; n++;
    }
    if (n) { wa += area; wf += (area * s) / (255 * n); }
  }
  return wa ? wf / wa : 1;
}

/** A mesh's elements (the connected groups of triangles: a leaf card, a petal), in the order the generator built
 * them (by their first triangle): each element's triangles and its sorted vertices, as offsets into flat lists. */
interface Elements { n: number; triAt: Int32Array; tris: Int32Array; vertAt: Int32Array; verts: Int32Array;
  /** Each element's base (its least-fluttering corners' mean) and middle, xyz. */
  anchor: Float64Array; mid: Float64Array;
  /** T-953, strap leaves only: each element's axis (unit, base to middle) and each vertex's distance along it from the
   * base, by vertex index. */
  axis?: Float64Array; along?: Float32Array;
  /** T-956: straps lengthened a little as well as widened (LeafForm strap 'half'). */
  half?: boolean }

function elementsOf(m: MeshData): Elements {
  const P = m.positions, W = m.wind, I = m.indices, nv = P.length / 3, nt = I.length / 3, up = new Int32Array(nv);
  for (let i = 0; i < nv; i++) up[i] = i;
  const root = (x: number) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  for (let t = 0; t < I.length; t += 3) { const a = root(I[t]); up[root(I[t + 1])] = a; up[root(I[t + 2])] = a; }
  // (each triangle's element, numbered by first appearance)
  const id = new Int32Array(nv).fill(-1), of = new Int32Array(nt);
  let n = 0;
  for (let t = 0; t < nt; t++) { const r = root(I[t * 3]); if (id[r] < 0) id[r] = n++; of[t] = id[r]; }
  const triAt = new Int32Array(n + 1), tris = new Int32Array(nt);
  for (let t = 0; t < nt; t++) triAt[of[t] + 1]++;
  for (let e = 0; e < n; e++) triAt[e + 1] += triAt[e];
  const fillT = triAt.slice(0, n);
  for (let t = 0; t < nt; t++) tris[fillT[of[t]]++] = t;
  // (each element's vertices, once each, ascending)
  const seen = new Int32Array(nv).fill(-1), vertAt = new Int32Array(n + 1), list: number[] = [];
  const anchor = new Float64Array(n * 3), mid = new Float64Array(n * 3);
  for (let e = 0; e < n; e++) {
    const start = list.length;
    for (let k = triAt[e]; k < triAt[e + 1]; k++) for (let j = 0; j < 3; j++) { const v = I[tris[k] * 3 + j]; if (seen[v] !== e) { seen[v] = e; list.push(v); } }
    const vs = list.slice(start).sort((a, b) => a - b);
    for (let i = 0; i < vs.length; i++) list[start + i] = vs[i];
    vertAt[e + 1] = list.length;
    let lo = Infinity;
    for (const v of vs) lo = Math.min(lo, W[v * 4 + 3]);
    let na = 0;
    for (const v of vs) {
      for (let k = 0; k < 3; k++) mid[e * 3 + k] += P[v * 3 + k] / vs.length;
      // (its base: the corners that flutter least, the stem end of a leaf; all of them where none flutters)
      if (W[v * 4 + 3] <= lo + 0.02) { for (let k = 0; k < 3; k++) anchor[e * 3 + k] += P[v * 3 + k]; na++; }
    }
    for (let k = 0; k < 3; k++) anchor[e * 3 + k] /= na;
  }
  return { n, triAt, tris, vertAt, verts: Int32Array.from(list), anchor, mid };
}

/** Every vertex, anchor and middle projected once into each view's raster (pixel units), for every later measure:
 * the projection is linear, so a leaf scaled about its anchor in space is the same leaf scaled about its projected
 * anchor on the raster. Orthographic, a RES-square of side 2R about `c`. */
interface Projected { X: Float32Array[]; Y: Float32Array[]; AX: Float32Array[]; AY: Float32Array[]; MX: Float32Array[]; MY: Float32Array[];
  /** T-953, strap leaves: each element's axis on the raster (pixels a metre). */
  UX?: Float32Array[]; UY?: Float32Array[] }

function project(m: MeshData, E: Elements, c: number[], R: number): Projected {
  const P = m.positions, nv = P.length / 3, k = RES / (2 * R), o: Projected = { X: [], Y: [], AX: [], AY: [], MX: [], MY: [] };
  for (const [az, el] of VIEWS) {
    const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
    // (screen x across the view, y up it, for an eye looking in along -(sa ce, se, ca ce))
    const rx = [ca, 0, -sa], ry = [-sa * se, ce, -ca * se];
    const to = (src: ArrayLike<number>, n: number) => {
      const X = new Float32Array(n), Y = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = src[i * 3] - c[0], y = src[i * 3 + 1] - c[1], z = src[i * 3 + 2] - c[2];
        X[i] = (x * rx[0] + z * rx[2]) * k + RES / 2; Y[i] = (x * ry[0] + y * ry[1] + z * ry[2]) * k + RES / 2;
      }
      return [X, Y];
    };
    const [X, Y] = to(P, nv), [AX, AY] = to(E.anchor, E.n), [MX, MY] = to(E.mid, E.n);
    o.X.push(X); o.Y.push(Y); o.AX.push(AX); o.AY.push(AY); o.MX.push(MX); o.MY.push(MY);
    if (E.axis) {
      // (a direction: turned, not moved)
      const UX = new Float32Array(E.n), UY = new Float32Array(E.n), A = E.axis;
      for (let i = 0; i < E.n; i++) { UX[i] = (A[i * 3] * rx[0] + A[i * 3 + 2] * rx[2]) * k; UY[i] = (A[i * 3] * ry[0] + A[i * 3 + 1] * ry[1] + A[i * 3 + 2] * ry[2]) * k; }
      (o.UX ??= []).push(UX); (o.UY ??= []).push(UY);
    }
  }
  return o;
}

/** One triangle into a raster: every pixel whose centre is inside it, by edge functions (Pineda, "A Parallel
 * Algorithm for Polygon Rasterization", 1988). */
function fillTri(img: Uint8Array, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (area === 0) return;
  const xa = Math.max(0, Math.floor(Math.min(x0, x1, x2))), xb = Math.min(RES - 1, Math.ceil(Math.max(x0, x1, x2)));
  const ya = Math.max(0, Math.floor(Math.min(y0, y1, y2))), yb = Math.min(RES - 1, Math.ceil(Math.max(y0, y1, y2)));
  const sg = area > 0 ? 1 : -1;
  for (let yy = ya; yy <= yb; yy++) {
    const qy = yy + 0.5;
    for (let xx = xa; xx <= xb; xx++) {
      const qx = xx + 0.5;
      if (((x1 - x0) * (qy - y0) - (y1 - y0) * (qx - x0)) * sg >= 0 && ((x2 - x1) * (qy - y1) - (y2 - y1) * (qx - x1)) * sg >= 0 && ((x0 - x2) * (qy - y2) - (y0 - y2) * (qx - x2)) * sg >= 0) img[yy * RES + xx] = 1;
    }
  }
}

/** The wood's own cover in each view, the raster a leaf measure starts from: so the twigs a reduced bark leaves out
 * (which cover pixels between the leaves of the detailed plant, most seen near) are made up by the kept leaves. */
function woodImages(b: MeshData | undefined, c: number[], R: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  if (!b) return VIEWS.map(() => new Uint8Array(RES * RES));
  const none: Elements = { n: 0, triAt: new Int32Array(1), tris: new Int32Array(0), vertAt: new Int32Array(1), verts: new Int32Array(0), anchor: new Float64Array(0), mid: new Float64Array(0) };
  const pr = project(b, none, c, R), I = b.indices;
  for (let w = 0; w < VIEWS.length; w++) {
    const img = new Uint8Array(RES * RES), X = pr.X[w], Y = pr.Y[w];
    for (let t = 0; t < I.length; t += 3) fillTri(img, X[I[t]], Y[I[t]], X[I[t + 1]], Y[I[t + 1]], X[I[t + 2]], Y[I[t + 2]]);
    out.push(img);
  }
  return out;
}

/** The crown's projected cover, measured: each listed element's triangles, scaled by `s` about its anchor and shrunk
 * to `fill` of their area about the element's (scaled) middle, so overlap is judged on leaf, not card, rasterised
 * (fillTri) in each of VIEWS over the wood's own raster `base`; the mean share of covered pixels. */
function coverOf(m: MeshData, E: Elements, pr: Projected, list: Int32Array, s: number, fill: number, img: Uint8Array, base: Uint8Array[]): number {
  const I = m.indices, f = Math.sqrt(fill), g = f * s;
  let sum = 0;
  for (let w = 0; w < VIEWS.length; w++) {
    img.set(base[w]);
    const X = pr.X[w], Y = pr.Y[w], AX = pr.AX[w], AY = pr.AY[w], MX = pr.MX[w], MY = pr.MY[w];
    if (E.along && pr.UX && pr.UY) {
      // (T-953, strap leaves: each corner kept at its place along the strap, its offset across scaled by s, and shrunk
      // across to `fill` of the card for the stand-in)
      // (T-956, `half`: lengthened by the square root of s and widened by s to the 1.5, the leaf's area s squared)
      const UX = pr.UX[w], UY = pr.UY[w], T = E.along, sa = E.half ? Math.sqrt(s) : 1, h = fill * (E.half ? s * Math.sqrt(s) : s);
      for (let li = 0; li < list.length; li++) {
        const e = list[li], ax = AX[e], ay = AY[e], ux = UX[e], uy = UY[e];
        const at = (v: number): [number, number] => { const t = T[v], bx = ax + t * ux, by = ay + t * uy, cx = ax + t * sa * ux, cy = ay + t * sa * uy; return [cx + h * (X[v] - bx), cy + h * (Y[v] - by)]; };
        for (let k = E.triAt[e]; k < E.triAt[e + 1]; k++) {
          const t = E.tris[k] * 3, a = at(I[t]), b = at(I[t + 1]), cc = at(I[t + 2]);
          fillTri(img, a[0], a[1], b[0], b[1], cc[0], cc[1]);
        }
      }
    } else
    for (let li = 0; li < list.length; li++) {
      const e = list[li], ax = AX[e], ay = AY[e];
      // (a corner's place: out from the anchor by s, then in toward the scaled middle by f; as one gain and offset)
      const mx = ax + (MX[e] - ax) * s, my = ay + (MY[e] - ay) * s, ox = mx * (1 - f) + f * ax - g * ax, oy = my * (1 - f) + f * ay - g * ay;
      for (let k = E.triAt[e]; k < E.triAt[e + 1]; k++) {
        const t = E.tris[k] * 3, a = I[t], b = I[t + 1], cc = I[t + 2];
        fillTri(img, ox + g * X[a], oy + g * Y[a], ox + g * X[b], oy + g * Y[b], ox + g * X[cc], oy + g * Y[cc]);
      }
    }
    let n = 0;
    for (let i = 0; i < img.length; i++) n += img[i];
    sum += n / img.length;
  }
  return sum / VIEWS.length;
}

/** The stratified prune order (see the file's head): each element's key in [0, 1); keeping those under a share keeps
 * about that share of every cell of the crown. */
function pruneKeys(E: Elements, c: number[], R: number, seed: number, part: string, inner?: Uint8Array, G = 10): Float64Array {
  // (T-953: a clipped shape's order, with its skin and inside apart, from its own stream)
  const rng = (inner ? createRandom(seed, 'game-leaf-shell') : createRandom(seed, 'game-leaf')).fork(part), cells = new Map<number, number[]>(), cell = (2 * R) / G;
  const g = (v: number, k: number) => Math.min(G - 1, Math.max(0, Math.floor((v - c[k] + R) / cell)));
  for (let i = 0; i < E.n; i++) {
    // (the inside's cells after every cell of the skin)
    const key = (g(E.mid[i * 3], 0) * G + g(E.mid[i * 3 + 1], 1)) * G + g(E.mid[i * 3 + 2], 2) + (inner?.[i] ? G * G * G : 0);
    let l = cells.get(key); if (!l) cells.set(key, l = []); l.push(i);
  }
  const keys = new Float64Array(E.n);
  // (cells in a fixed order, so the stream is drawn the same way every time)
  for (const key of [...cells.keys()].sort((a, b) => a - b)) {
    const l = cells.get(key)!;
    // (a seeded shuffle of the cell, Fisher and Yates, "Statistical Tables", 1938, in Durstenfeld's form, 1964)
    for (let i = l.length - 1; i > 0; i--) { const j = rng.int(0, i); [l[i], l[j]] = [l[j], l[i]]; }
    const off = rng.float();
    // (an inside leaf's key past every skin leaf's: kept only once the whole skin is)
    l.forEach((e, r) => { keys[e] = ((r + off) / l.length) % 1 + (inner?.[e] ?? 0); });
  }
  return keys;
}

// The largest enlargement tried (a leaf three times as long is a different plant's leaf).
const SMAX = 3;
// T-953: how far in from a clipped shape's surface, by its envelope's measure q (1 on the surface, 0 at its middle),
// a leaf still counts as the skin: the shell's cards lie on it (q about 0.95 to 1), the outer twigs' leaves crowd
// just inside it (shadeOcclusion darkens from 0.1 to 1.1 of q, so a leaf at 0.8 is already two thirds in shade).
const SHELL = 0.8;
// T-953: a clipped shape's wood's share of the budget (its stems are inside the skin; see growGameLeaf).
const SHELL_WOOD = 0.1;

/** T-953: the two crown forms thin treats apart (see the file's head): `shell`, a clipped shape's envelope measure;
 * `strap`, strap leaves widened, not lengthened. */
interface LeafForm { shell?: (p: [number, number, number]) => number; strap?: boolean | 'half' }

/** T-953: a strap leaf's axis (its base to its middle) and each vertex's distance along it. */
function strapAxes(m: MeshData, E: Elements) {
  const P = m.positions, axis = new Float64Array(E.n * 3), along = new Float32Array(P.length / 3);
  for (let e = 0; e < E.n; e++) {
    let x = E.mid[e * 3] - E.anchor[e * 3], y = E.mid[e * 3 + 1] - E.anchor[e * 3 + 1], z = E.mid[e * 3 + 2] - E.anchor[e * 3 + 2];
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
    axis[e * 3] = x; axis[e * 3 + 1] = y; axis[e * 3 + 2] = z;
    for (let q = E.vertAt[e]; q < E.vertAt[e + 1]; q++) { const v = E.verts[q]; along[v] = (P[v * 3] - E.anchor[e * 3]) * x + (P[v * 3 + 1] - E.anchor[e * 3 + 1]) * y + (P[v * 3 + 2] - E.anchor[e * 3 + 2]) * z; }
  }
  E.axis = axis; E.along = along;
}

/** T-953: the crown form of a recipe (see the file's head): a clipped bush's envelope measure, and whether its leaves
 * are rosette straps. */
export function leafFormOf(r: Recipe): LeafForm {
  const out: LeafForm = {}, fo = r.foliage;
  if (r.kind === 'bush' && ((r.structure as { shear?: number }).shear ?? 0) > 0) {
    const plan = bushPlan(r.structure as Parameters<typeof bushPlan>[0]), q = plan.bush && envelopeFits(plan.bush, plan.height).q;
    if (q) out.shell = (p) => q([p[0], p[1], p[2]]);
  }
  if (fo && leafShapeIndex(fo.leafShape ?? 0) === leafShapeIndex('linear') && ((fo as { rosette?: number }).rosette ?? 0) > 0) out.strap = true;
  return out;
}
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Thins one foliage part to `share` of its triangles (see the file's head) and returns the new mesh and its stats. */
function thin(m: MeshData, share: number, seed: number, part: string, fill: number, wood?: [MeshData | undefined, MeshData | undefined], form: LeafForm = {}, smax = SMAX, aim = 1, G = 10): { mesh: MeshData; stats: LeafPartStats } {
  const E = elementsOf(m), of = m.indices.length / 3;
  if (form.strap) { strapAxes(m, E); if (form.strap === 'half') E.half = true; }
  // (the measuring ball: the part's middle and reach)
  const c = [0, 0, 0];
  for (let e = 0; e < E.n; e++) for (let k = 0; k < 3; k++) c[k] += E.mid[e * 3 + k] / E.n;
  let R = 0.01;
  for (let i = 0; i < m.positions.length; i += 3) R = Math.max(R, Math.hypot(m.positions[i] - c[0], m.positions[i + 1] - c[1], m.positions[i + 2] - c[2]));
  R *= 1.15; // (room for the enlarged leaves at the edge)
  if (share >= 1) return { mesh: m, stats: { of, kept: of, share: 1, scale: 1, cover: [0, 0] } };
  let inner: Uint8Array | undefined;
  if (form.shell) { const q = form.shell; inner = new Uint8Array(E.n); for (let e = 0; e < E.n; e++) inner[e] = q([E.mid[e * 3], E.mid[e * 3 + 1], E.mid[e * 3 + 2]]) < SHELL ? 1 : 0; }
  const keys = pruneKeys(E, c, R, seed, part, inner, G);
  // (the kept elements: lowest keys first until the triangle budget is spent, then put back in build order)
  const order = Array.from({ length: E.n }, (_, i) => i).sort((a, b) => keys[a] - keys[b] || a - b), want = Math.floor(of * share);
  const keep: number[] = [];
  let n = 0;
  for (const i of order) { const k = E.triAt[i + 1] - E.triAt[i]; if (n + k > want) continue; keep.push(i); n += k; }
  keep.sort((a, b) => a - b);
  const kept = Int32Array.from(keep), all = Int32Array.from({ length: E.n }, (_, i) => i);
  const pr = project(m, E, c, R), img = new Uint8Array(RES * RES);
  // (the leaves are measured over the wood, the detailed plant's over its own bark, the thinned one's over the reduced)
  const base0 = woodImages(wood?.[0], c, R), base1 = wood ? woodImages(wood[1], c, R) : base0;
  // (the scale: first the paper's inverse-area scale, then corrected on the measured cover. Seen as a depth of
  // leaves, -ln(1 - cover) (Beer and Lambert's law, as in Monsi and Saeki, "Über den Lichtfaktor in den
  // Pflanzengesellschaften", 1953), the cover goes about as a power of the scale: one measure fixes the power at 2, the
  // area's; two or more fit it, and the next guess is where the fit meets the detailed cover. Kept within the scales
  // already found too small and too large, and at most four measures; the closest measured is kept.)
  const target = coverOf(m, E, pr, all, 1, fill, img, base0) * aim, depth = (x: number) => -Math.log(Math.max(1e-6, 1 - Math.min(0.999, x)));
  const yT = depth(target);
  const tried: [number, number][] = [];
  let lo = 1, hi = smax, s = Math.min(smax, Math.max(1, round3(1 / Math.sqrt(Math.max(0.01, n / of)))));
  for (let it = 0; it < 4; it++) {
    const cv = coverOf(m, E, pr, kept, s, fill, img, base1);
    tried.push([s, cv]);
    if (Math.abs(cv - target) <= 0.004 * target) break;
    if (cv < target) lo = Math.max(lo, s); else hi = Math.min(hi, s);
    // (the power: from the two measures nearest the target, else 2)
    const near = [...tried].sort((a, b) => Math.abs(a[1] - target) - Math.abs(b[1] - target));
    let p = 2;
    if (near.length > 1 && near[0][0] !== near[1][0]) {
      const q = (Math.log(depth(near[0][1])) - Math.log(depth(near[1][1]))) / (Math.log(near[0][0]) - Math.log(near[1][0]));
      if (q > 0.3 && q < 6) p = q;
    }
    let next = round3(near[0][0] * Math.pow(yT / Math.max(1e-6, depth(near[0][1])), 1 / p));
    // (inside the bracket; halfway across it where the guess falls outside or repeats)
    if (!(next > lo && next < hi) || tried.some((x) => x[0] === next)) next = round3((lo + hi) / 2);
    if (next <= lo || next >= hi || tried.some((x) => x[0] === next)) break;
    s = next;
  }
  const [sBest, cover] = tried.reduce((a, b) => (Math.abs(b[1] - target) < Math.abs(a[1] - target) ? b : a));
  s = sBest;
  // (the thinned mesh: the kept elements' vertices, every attribute copied, positions scaled about each anchor)
  const nv = keep.reduce((a, e) => a + E.vertAt[e + 1] - E.vertAt[e], 0), nt = n;
  const out: MeshData = { positions: new Float32Array(nv * 3), normals: new Float32Array(nv * 3), uvs: new Float32Array(nv * 2), wind: new Float32Array(nv * 4), occlusion: new Float32Array(nv), indices: new Uint32Array(nt * 3) };
  if (m.tint) out.tint = new Float32Array(nv);
  const map = new Int32Array(m.positions.length / 3);
  // (T-953: a clipped shape's enlarged leaves kept above its lowest leaf: the foot's row hangs from its top corners,
  // and enlarged about them it would reach into the ground)
  let floor = -Infinity;
  if (form.shell) { floor = Infinity; for (let i = 1; i < m.positions.length; i += 3) floor = Math.min(floor, m.positions[i]); }
  let v = 0, t = 0;
  for (const e of keep) {
    for (let q = E.vertAt[e]; q < E.vertAt[e + 1]; q++) {
      const o = E.verts[q];
      map[o] = v;
      if (E.along && E.axis) {
        // (a strap: widened about its own axis, its length kept; T-956 'half': lengthened by the square root of s,
        // widened by s to the 1.5)
        const t = E.along[o], sa = E.half ? Math.sqrt(s) : 1, sc = E.half ? s * Math.sqrt(s) : s;
        for (let k = 0; k < 3; k++) { const b = E.anchor[e * 3 + k] + t * E.axis[e * 3 + k]; out.positions[v * 3 + k] = E.anchor[e * 3 + k] + t * sa * E.axis[e * 3 + k] + (m.positions[o * 3 + k] - b) * sc; }
      } else
      for (let k = 0; k < 3; k++) out.positions[v * 3 + k] = E.anchor[e * 3 + k] + (m.positions[o * 3 + k] - E.anchor[e * 3 + k]) * s;
      if (out.positions[v * 3 + 1] < floor) out.positions[v * 3 + 1] = floor;
      out.normals.set(m.normals.subarray(o * 3, o * 3 + 3), v * 3);
      out.uvs.set(m.uvs.subarray(o * 2, o * 2 + 2), v * 2);
      out.wind.set(m.wind.subarray(o * 4, o * 4 + 4), v * 4);
      out.occlusion[v] = m.occlusion[o];
      if (m.tint && out.tint) out.tint[v] = m.tint[o];
      v++;
    }
    for (let k = E.triAt[e]; k < E.triAt[e + 1]; k++) for (let j = 0; j < 3; j++) out.indices[t++] = map[m.indices[E.tris[k] * 3 + j]];
  }
  return { mesh: out, stats: { of, kept: nt, share: Math.round((nt / of) * 10000) / 10000, scale: s, cover: [Math.round(target * 10000) / 10000, Math.round(cover * 10000) / 10000] } };
}

/** How many connected pieces a mesh is in (union-find, Tarjan, "Efficiency of a Good But Not Linear Set Union
 * Algorithm", 1975). */
function pieces(m: MeshData): number {
  const nv = m.positions.length / 3, up = new Int32Array(nv), I = m.indices, used = new Uint8Array(nv);
  for (let i = 0; i < nv; i++) up[i] = i;
  const root = (x: number) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  for (let t = 0; t < I.length; t += 3) { const a = root(I[t]); up[root(I[t + 1])] = a; up[root(I[t + 2])] = a; used[I[t]] = used[I[t + 1]] = used[I[t + 2]] = 1; }
  let n = 0;
  for (let i = 0; i < nv; i++) if (used[i] && root(i) === i) n++;
  return n;
}

/** The bark at the highest of DETAILS whose triangles are at most `cap`: a first guess from BARK_CURVE scaled to this
 * plant's own bark at detail 1, then corrected by the curve scaled to what the guesses measured; at most three grows
 * where the curve's guesses hold, more (a bisection over what is left) only where they do not. If none fits, the
 * lowest detail, the smallest bark there is. */
function barkFor(r: Recipe, wood0: number, cap: number): { bark: MeshData | undefined; detail: number } {
  const got = new Map<number, MeshData | undefined>();
  const at = (i: number) => { if (!got.has(i)) got.set(i, grow({ ...r, detail: DETAILS[i] }).parts.bark); return got.get(i); };
  const tris = (i: number) => (at(i)?.indices.length ?? 0) / 3;
  // (the guess: the highest detail the curve, scaled by q, puts within the cap)
  const guess = (q: number) => { const i = BARK_CURVE.findIndex((x) => x * q <= cap); return i < 0 ? DETAILS.length - 1 : i; };
  let fit = DETAILS.length, over = -1; // (the highest-detail index known to fit; the lowest-detail one known not to)
  let i = guess(wood0);
  for (let n = 0; n < 3 && !got.has(i); n++) {
    const tr = tris(i), q = (tr || 1) / BARK_CURVE[i];
    if (tr <= cap) fit = Math.min(fit, i); else over = Math.max(over, i);
    if (fit === over + 1) break;
    if (tr <= cap) {
      // (a fit: a higher detail is tried only where the corrected curve puts it well within the cap, a tenth under;
      // a bark one step of detail lower than the most that would fit costs the wood little, the leaves take the rest)
      const j = BARK_CURVE.findIndex((x) => x * q <= 0.9 * cap);
      if (j < 0 || j >= fit || j <= over) break;
      i = j;
    } else { i = guess(q); if (i <= over) i = over + 1; if (i >= fit || i >= DETAILS.length) break; }
  }
  // (T-955: no detail fits, the lowest is known not to: the lowest is the wood. A step past the last detail read as
  // detail undefined, the full bark, and left no room for a single leaf: linden's far at 2,000 was 15,604 triangles
  // of bark. Only a budget below the lowest bark reaches here; every near form fits before)
  if (over >= DETAILS.length - 1) return { bark: at(DETAILS.length - 1), detail: DETAILS[DETAILS.length - 1] };
  // (the curve's guesses not settled: bisection between what is known)
  if (fit === DETAILS.length) { let a = over + 1, b = DETAILS.length - 1; while (a < b) { const mid = (a + b) >> 1; if (tris(mid) <= cap) b = mid; else a = mid + 1; } fit = a; }
  return { bark: at(fit), detail: DETAILS[fit] };
}

// T-961: the pruned wood (LeafNearOptions.woodForm 'pruned'), for a bare crown's far form. The generator's own lower
// details fall in whole tiers (winter-beech's bark: 474 triangles at detail 0.05, about 3,000 at the next step), so at a
// far budget of 2,000 they leave the trunk and main limbs and not one twig, and the bare limbs show where the near form
// has a haze of twigs. This builds the wood from the detailed bark instead, stem by stem:
//   - each stem (a run of the generator's rings: a swept tube, its vertices laid ring after ring, the bark's u climbing
//     round each ring) is resampled: its rings kept at even steps (both ends), the vertices round each ring at even
//     steps (the seam kept), and the quads between them rebuilt. The reduced tube is the generalised cylinder's own
//     level of detail, as in Weber and Penn, "Creation and Rendering of Realistic Trees", SIGGRAPH 1995, where a stem's
//     curve resolution and sides fall with its size on screen. Every kept vertex is a detailed one, its uv, wind,
//     occlusion and joint copied, so the bark picture and the wind hold;
//   - the trunk and the stout limbs are always drawn (six, four or three sides by girth); the fine stems, thousands of
//     them, are an aggregate and are thinned by Cook et al.'s stochastic pruning (2007) as the leaves are, stratified
//     through the crown (pruneKeys, from its own stream 'wood'), each drawn at three sides and two or three rings, and
//     each kept one widened about its own axis by the inverse of the share kept (capped at TWIG_MAX), a thin stem's
//     projected area being its length times its width, so the twigs' haze keeps its cover.
//   - T-968: a fine stem is a flat ribbon of two faces (10 triangles at three rings and 6 at two, where the three-sided
//     tube took 15 and 9), so a long one keeps its curve (three rings: the base, the middle, the last, and its point) and
//     more of them are kept; widened at most 2.5 times, not three (widened three times, straight, at two rings, they read
//     as bright thorns on winter-beech's stage view).
/** The widest a pruned twig is drawn, as a multiple of its own width. */
const TWIG_MAX = 2.5;
function pruneWood(b: MeshData, cap: number, seed: number, H: number): { mesh: MeshData; share: number; widen: number } {
  const P = b.positions, U = b.uvs, nv = P.length / 3, I = b.indices, up = new Int32Array(nv);
  for (let i = 0; i < nv; i++) up[i] = i;
  const root = (x: number) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  for (let t = 0; t < I.length; t += 3) { const a = root(I[t]); up[root(I[t + 1])] = a; up[root(I[t + 2])] = a; }
  // (the rings, as barkStems in game.ts reads them: a run of vertices of one piece whose u rises, three or more)
  type Ring = { a: number; n: number; c: [number, number, number]; r: number };
  type Stem = { rings: Ring[]; tip: number; r0: number; len: number; mid: [number, number, number]; minY: number };
  const ringOf = new Int32Array(nv).fill(-1), rings: Ring[] = [], stems: Stem[] = [];
  let cur: Stem | null = null, lastV = -Infinity, lastRoot = -1;
  for (let i = 0; i < nv;) {
    let j = i + 1;
    while (j < nv && U[j * 2] > U[(j - 1) * 2] - 1e-6 && root(j) === root(i)) j++;
    if (j - i >= 3) {
      const c: [number, number, number] = [0, 0, 0];
      let v = 0, r = 0;
      // (the centre from the ring's own corners, the seam's repeat left out: on a three-sided twig it would pull the
      // centre a third of the way to the seam, and the widened twig would be a fin)
      const e = j - 1, nn = j - i - 1;
      for (let k = i; k < e; k++) { for (let q = 0; q < 3; q++) c[q] += P[k * 3 + q] / nn; v += U[k * 2 + 1] / nn; }
      for (let k = i; k < e; k++) r += Math.hypot(P[k * 3] - c[0], P[k * 3 + 1] - c[1], P[k * 3 + 2] - c[2]) / nn;
      const g: Ring = { a: i, n: j - i, c, r }, rt = root(i);
      for (let k = i; k < j; k++) ringOf[k] = rings.length;
      rings.push(g);
      // (a new stem where the piece changes or the bark's v falls back)
      if (!cur || rt !== lastRoot || v < lastV - 1e-3) stems.push(cur = { rings: [], tip: -1, r0: 0, len: 0, mid: [0, 0, 0], minY: Infinity });
      cur.rings.push(g); cur.minY = Math.min(cur.minY, c[1]);
      lastV = v; lastRoot = rt;
    }
    i = j;
  }
  // (a stem's tip: the one vertex off the rings its last ring's triangles close on, a twig's point)
  const lastOf = new Map<Ring, Stem>();
  for (const s of stems) lastOf.set(s.rings[s.rings.length - 1], s);
  for (let t = 0; t < I.length; t += 3) {
    const off = [I[t], I[t + 1], I[t + 2]].filter((v) => ringOf[v] < 0), on = [I[t], I[t + 1], I[t + 2]].find((v) => ringOf[v] >= 0);
    if (off.length === 1 && on !== undefined) { const s = lastOf.get(rings[ringOf[on]]); if (s && s.tip < 0) s.tip = off[0]; }
  }
  for (const s of stems) {
    const R = s.rings;
    s.r0 = Math.max(R[0].r, R[1]?.r ?? 0);
    for (let k = 1; k < R.length; k++) s.len += Math.hypot(R[k].c[0] - R[k - 1].c[0], R[k].c[1] - R[k - 1].c[1], R[k].c[2] - R[k - 1].c[2]);
    if (s.tip >= 0) { const l = R[R.length - 1].c; s.len += Math.hypot(P[s.tip * 3] - l[0], P[s.tip * 3 + 1] - l[1], P[s.tip * 3 + 2] - l[2]); }
    const m = R[R.length >> 1].c; s.mid = [m[0], m[1], m[2]];
  }
  // (most visible first, girth times length; the trunk the first)
  const order = stems.map((_, i) => i).sort((p, q) => stems[q].r0 * stems[q].len - stems[p].r0 * stems[p].len || p - q);
  const R0 = stems[order[0]]?.r0 ?? 0.1, groundY = (stems[order[0]]?.minY ?? 0) + 0.03 * H;
  // (each stem's drawn form: sides by girth, rings by length; a fine stem a two-faced ribbon at three rings, T-968)
  // (q > 1: a richer form, for a crown whose every stem fits the budget at the plain one)
  let q = 1;
  const plan = (s: Stem, fine: boolean, trunk: boolean) => {
    const most = Math.min(...s.rings.map((g) => g.n - 1));
    const root = !fine && !trunk && s.minY < groundY;
    // (T-968: a fine stem a flat two-faced ribbon, `sides` 2: its two ring points opposite, the seam's repeat closing it
    // back on itself, so each ring is still a run of three rising u (the bark bake's chart reader takes it as a stem))
    const sides = fine ? 2 : Math.min(most, Math.round(q * (trunk ? 6 : root ? 4 : s.r0 > 0.3 * R0 ? 5 : s.r0 > 0.15 * R0 ? 4 : 3)));
    // (a stout stem on the ground, a root, four rings at four sides: cut to its two ends, a root's wide base ring and its
    // tip made a flat wedge, and the roots round the foot a skirt)
    const m = Math.min(s.rings.length, fine ? (s.len > 0.06 * H ? 3 : 2) : Math.round(q * (root ? 4 : Math.max(2, Math.min(trunk ? 10 : 6, 2 + Math.round((s.len / H) * 10))))));
    // (T-968: the trunk's cost counts the up to three rings its flare adds (below), which ran dead-spruce to 2,035)
    return { sides, m, cost: 2 * sides * (m - 1 + (trunk && m > 2 ? 3 : 0)) + (s.tip >= 0 ? sides : 0) };
  };
  // (the stout stems: the trunk always, then those over a tenth of its girth, and the roots round its foot, while they
  // fit two fifths of the budget)
  // (every stem at the plain form within the budget: the richest of the forms at 2, 1.5, 1.25 times that fits, so a
  // small dead tree's budget goes to rounder stems, not left unspent)
  let whole = 0;
  order.forEach((i, k) => { whole += plan(stems[i], false, k === 0).cost; });
  if (whole <= cap) for (const t of [2, 1.5, 1.25]) {
    q = t; let c = 0;
    order.forEach((i, k) => { c += plan(stems[i], false, k === 0).cost; });
    if (c <= cap) break;
    q = 1;
  }
  const drawn: { s: Stem; sides: number; m: number; w: number }[] = [];
  let used = 0;
  const fine: number[] = [];
  // (the roots round the foot straight after the trunk: they are short, and by girth times length the limbs had spent
  // the stout stems' share before them, so winter-beech's foot kept one root of its five and stood on a bare post)
  const isRoot = (i: number) => stems[i].minY < groundY && stems[i].r0 >= 0.03 * R0;
  const order2 = [order[0], ...order.slice(1).filter(isRoot), ...order.slice(1).filter((i) => !isRoot(i))];
  order2.forEach((i, k) => {
    const s = stems[i], p = plan(s, false, k === 0);
    if (k === 0 || ((s.r0 >= 0.1 * R0 || (s.minY < groundY && s.r0 >= 0.03 * R0)) && used + p.cost <= 0.4 * cap)) { drawn.push({ s, sides: p.sides, m: p.m, w: 1 }); used += p.cost; } else fine.push(i);
  });
  // (the fine stems, stratified through the crown, lowest keys first until the budget is spent)
  const fineE = { n: fine.length, mid: Float64Array.from(fine.flatMap((i) => stems[i].mid)) } as unknown as Elements;
  let lo: number[] = [Infinity, Infinity, Infinity], hi: number[] = [-Infinity, -Infinity, -Infinity];
  for (const i of fine) for (let q = 0; q < 3; q++) { lo[q] = Math.min(lo[q], stems[i].mid[q]); hi[q] = Math.max(hi[q], stems[i].mid[q]); }
  const cc = lo.map((x, q) => (x + hi[q]) / 2), rad = Math.max(0.01, ...hi.map((x, q) => (x - lo[q]) / 2)) * 1.01;
  const keys = fine.length ? pruneKeys(fineE, cc, rad, seed, 'wood') : new Float64Array(0);
  // (the longer fine stems (a twentyfifth of the height and more: side shoots, a willow's hanging strands) before the
  // short twig points: they carry the crown's outline; a short point is kept only once every long one is, as the
  // shell's inside is)
  fine.forEach((i, k) => { if (stems[i].len < 0.04 * H) keys[k] += 1; });
  const fo = fine.map((_, k) => k).sort((p, q) => keys[p] - keys[q] || p - q), keptFine: Stem[] = [];
  let all = 0, kept = 0;
  for (const i of fine) all += stems[i].r0 * stems[i].len;
  for (const k of fo) { const s = stems[fine[k]], p = plan(s, true, false); if (used + p.cost > cap) continue; keptFine.push(s); used += p.cost; kept += s.r0 * s.len; }
  const share = all ? kept / all : 1, widen = Math.min(TWIG_MAX, Math.max(1, 1 / Math.max(1e-6, share)));
  // (a fine stem on the ground, a rootlet, not widened: it would reach under the ground)
  for (const s of keptFine) { const p = plan(s, true, false); drawn.push({ s, sides: p.sides, m: p.m, w: s.minY < groundY ? 1 : widen }); }
  // (the mesh: the drawn stems in the bark's own order, so the output does not hang on the sort)
  drawn.sort((p, q) => p.s.rings[0].a - q.s.rings[0].a);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], wi: number[] = [], oc: number[] = [], jo: number[] = [], idx: number[] = [];
  const put = (o: number, c?: [number, number, number], w = 1) => {
    for (let q = 0; q < 3; q++) pos.push(c ? c[q] + (P[o * 3 + q] - c[q]) * w : P[o * 3 + q]);
    for (let q = 0; q < 3; q++) nor.push(b.normals[o * 3 + q]);
    uv.push(U[o * 2], U[o * 2 + 1]);
    for (let q = 0; q < 4; q++) wi.push(b.wind[o * 4 + q]);
    oc.push(b.occlusion[o]);
    if (b.joint) for (let q = 0; q < 4; q++) jo.push(b.joint[o * 4 + q]);
    return pos.length / 3 - 1;
  };
  for (const { s, sides, m, w } of drawn) {
    const R = s.rings, pick = Array.from({ length: m }, (_, k) => Math.round((k * (R.length - 1)) / Math.max(1, m - 1)));
    // (the trunk's second ring where its root flare ends (the first ring under 1.15 of the bole's median girth), so the
    // flare stays at the foot: carried up to the next even ring, the buttressed foot ring drew a skirt)
    if (s === stems[order[0]] && m > 2) {
      const med = [...R.map((g) => g.r)].sort((a, b) => a - b)[R.length >> 1], f = R.findIndex((g, k) => k > 0 && g.r < 1.15 * med);
      if (f > 0 && f < R.length - 1) {
        for (let k = 1; k < m; k++) pick[k] = f + Math.round(((k - 1) * (R.length - 1 - f)) / (m - 2));
        // (and up to three rings inside the flare, evenly, so its curve is kept and not one straight cone)
        const inner = Math.min(3, f - 1);
        pick.splice(1, 0, ...Array.from({ length: inner }, (_, k) => Math.round(((k + 1) * f) / (inner + 1))));
      }
    }
    const first = pos.length / 3, mm = pick.length;
    for (const k of pick) { const g = R[k]; for (let j = 0; j <= sides; j++) put(g.a + Math.round((j * (g.n - 1)) / sides), g.c, w); }
    const tip = s.tip >= 0 ? put(s.tip) : -1;
    // (the winding the generator used: a face's normal against its first corner's)
    const tri = (a: number, c: number, d: number) => {
      // (a ribbon's two faces are wound apart by the ring's order itself; its normals lie in its plane and say nothing)
      if (sides === 2) { idx.push(a, c, d); return; }
      const ux = pos[c * 3] - pos[a * 3], uy = pos[c * 3 + 1] - pos[a * 3 + 1], uz = pos[c * 3 + 2] - pos[a * 3 + 2];
      const vx = pos[d * 3] - pos[a * 3], vy = pos[d * 3 + 1] - pos[a * 3 + 1], vz = pos[d * 3 + 2] - pos[a * 3 + 2];
      const dot = (uy * vz - uz * vy) * (nor[a * 3] + nor[c * 3] + nor[d * 3]) + (uz * vx - ux * vz) * (nor[a * 3 + 1] + nor[c * 3 + 1] + nor[d * 3 + 1]) + (ux * vy - uy * vx) * (nor[a * 3 + 2] + nor[c * 3 + 2] + nor[d * 3 + 2]);
      if (dot >= 0) idx.push(a, c, d); else idx.push(a, d, c);
    };
    for (let i = 0; i + 1 < mm; i++) for (let j = 0; j < sides; j++) {
      const a = first + i * (sides + 1) + j, c = a + sides + 1;
      tri(a, a + 1, c + 1); tri(a, c + 1, c);
    }
    if (tip >= 0) { const l = first + (mm - 1) * (sides + 1); for (let j = 0; j < sides; j++) tri(l + j, l + j + 1, tip); }
  }
  const mesh: MeshData = { positions: Float32Array.from(pos), normals: Float32Array.from(nor), uvs: Float32Array.from(uv), wind: Float32Array.from(wi), occlusion: Float32Array.from(oc), indices: Uint32Array.from(idx) };
  if (b.joint) mesh.joint = Float32Array.from(jo);
  return { mesh, share: round3(share), widen: round3(widen) };
}

/** Grows a tree's or bush's 'leaf' near form at a triangle budget (see the file's head). */
export function growGameLeaf(recipe: Recipe, options: LeafNearOptions): LeafNearGeometry {
  const r = normalise(recipe), budget = options.budget;
  const full = options.from ?? grow({ ...r, detail: 1 });
  const P = full.parts, foliage = (P.leaves?.indices.length ?? 0) / 3 + (P.petals?.indices.length ?? 0) / 3, wood0 = (P.bark?.indices.length ?? 0) / 3;
  // (a plant already within the budget is drawn as it is: the detailed plant itself)
  if (full.stats.triangles <= budget) return { ...full, leafForm: { budget, wood: { detail: 1, triangles: wood0 } } };
  // (the wood: the highest detail whose bark fits its share; a bare crown gives the wood all of it)
  // (T-953: a clipped shape's wood is inside its skin, seen only at its foot: a tenth of the budget, the rest to the skin)
  const form = leafFormOf(r);
  if (options.straps && (!form.strap || options.straps === 'all') && r.foliage && leafShapeIndex(r.foliage.leafShape ?? 0) === leafShapeIndex('linear')) form.strap = 'half';
  const woodCap = foliage ? Math.max(budget - foliage, Math.floor(budget * (options.wood ?? (form.shell ? SHELL_WOOD : woodShare(budget))))) : budget;
  let bark = P.bark, detail = 1, pruned: { share: number; widen: number } | undefined;
  if (wood0 > woodCap) {
    // (a tenth over the share is let through where there are leaves, the leaves taking the difference, so a bark just
    // over its share is not swapped for one at a far lower detail: golden-aspen's at 12,000 would fall from 3,012
    // triangles to 477; a bare crown's wood is the whole plant, held to the budget itself)
    if (options.woodForm === 'pruned' && P.bark) {
      // (T-961: the detailed bark resampled and its fine stems pruned, to the cap itself: no detail step to fall short of)
      // (T-968: less any part kept whole (see `whole` below), which is drawn whatever is left: dead-spruce's far at a
      // 0.9 wood share came to 2,035)
      const kept = (['leaves', 'petals'] as const).reduce((a, k) => a + (P[k] && pieces(P[k]!) < 16 ? P[k]!.indices.length / 3 : 0), 0);
      const H = full.bounds.max[1] - full.bounds.min[1], pw = pruneWood(P.bark, Math.min(foliage ? woodCap : budget, budget - kept), r.seed, Math.max(0.1, H));
      bark = pw.mesh; pruned = { share: pw.share, widen: pw.widen };
    } else ({ bark, detail } = barkFor(r, wood0, foliage ? Math.min(budget, woodCap * 1.1) : budget));
  }
  const woodTris = (bark?.indices.length ?? 0) / 3;
  // (a part of a few large pieces is not an aggregate of small alike elements and is kept whole, as a fallen tree's
  // two root-plate pieces drawn as petals: thinned, the one or two kept would be pieces of it, not a sample of many)
  const whole = (m?: MeshData) => !!m && pieces(m) < 16;
  const fixed = (['leaves', 'petals'] as const).reduce((a, k) => a + (whole(P[k]) ? (P[k]!.indices.length / 3) : 0), 0);
  // (the foliage: leaves and petals thinned at one share, so flowers and fruit stay in proportion)
  const share = Math.min(1, Math.max(0, budget - woodTris - fixed) / Math.max(1, foliage - fixed));
  // (T-956: petals held to a smaller cap than the leaves keep more of their count: their share k times the leaves',
  // k the square of the caps' ratio, so their inverse-area scale stands to the leaves' as the caps do; the leaves
  // give up the triangles)
  const pc = options.petalMaxScale, petTris = P.petals && !whole(P.petals) ? P.petals.indices.length / 3 : 0, leafTris = P.leaves && !whole(P.leaves) ? P.leaves.indices.length / 3 : 0;
  let shareOf = { leaves: share, petals: share };
  if (pc && petTris && leafTris && share < 1) {
    const avail = Math.max(0, budget - woodTris - fixed), k = Math.max(1, ((options.maxScale ?? SMAX) / pc) ** 2);
    const sl = avail / (k * petTris + leafTris);
    // (T-958: not where it would push the leaves past their own cap: at a share under the floor below
    // the leaves cannot keep their cover (robinia, laburnum, holly-tree, rowan at 2,000, all at scale 4 and 0.55 to
    // 0.8 of their cover), and the leaves are most of the crown's cover; there the petals keep the leaves' share)
    // (T-961: and the leaves keep at least that floor: the petals take only what is over it. T-958's switch gave the
    // petals their whole k-fold share as soon as the leaves' would-be share crossed the floor, so a larger budget could
    // cover less (robinia, laburnum and bottlebrush-tree at 3,000 under 2,500, their leaves dropped to the 4x cap);
    // now the leaves' share never falls as the budget rises)
    // (the floor at the leaves' own cap squared, the share whose inverse-area scale is the cap: at T-958's lower floor,
    // 0.7 of that scale (its LEAF_REACH), the leaves sat at the cap and covered two thirds (robinia 0.66 at 2,000))
    const floor = (1 / (options.maxScale ?? SMAX)) ** 2;
    if (share >= floor) {
      const lv = Math.min(1, Math.max(sl, floor)), pt = Math.min(1, Math.max(0, avail - lv * leafTris) / petTris);
      shareOf = k * sl <= 1 || lv > sl ? { petals: pt, leaves: lv } : { petals: 1, leaves: Math.min(1, Math.max(0, avail - petTris) / leafTris) };
    }
  }
  // (T-968: the petals' floor, the leaves giving up what it takes)
  if (options.petalFloor && petTris && leafTris && share < 1) {
    const avail = Math.max(0, budget - woodTris - fixed), pt = Math.min(1, Math.max(shareOf.petals, (options.petalFloor * avail) / petTris));
    if (pt > shareOf.petals) shareOf = { petals: pt, leaves: Math.min(shareOf.leaves, Math.max(0, avail - pt * petTris) / leafTris) };
  }
  const fill = Math.round((options.leafFill ?? leafFillOf(r)) * FILL_CAL * 1000) / 1000;
  const stats: LeafNearStats = { budget, wood: { detail, triangles: woodTris, ...(pruned ? { pruned } : {}) }, fill };
  const parts: PlantGeometry['parts'] = { ...P, bark };
  for (const part of ['leaves', 'petals'] as const) {
    const m = P[part];
    if (!m || whole(m)) continue;
    // (petals, flowers and fruit have no picture: solid, they fill all of their triangles)
    const sm = options.maxScale ?? SMAX;
    const t = part === 'petals' ? thin(m, shareOf.petals, r.seed, part, 1, undefined, {}, pc ?? sm, options.coverAim ?? 1) : thin(m, shareOf.leaves, r.seed, part, fill, [P.bark, bark], form, form.strap === true ? options.strapMaxScale ?? sm : sm, options.coverAim ?? 1, options.cells ?? 10);
    parts[part] = t.mesh;
    stats[part] = t.stats;
  }
  return { ...assemble(parts), leafForm: stats };
}

