// Collision shapes for a grown plant: a few simple shapes, in metres in the plant's own space, that a game engine can
// use in place of the plant's mesh for physics. A character or vehicle hits the trunk and the stoutest limbs of a tree,
// the body of a rock or log; it walks through leaves, grass and flowers. Pure and deterministic: the same recipe and
// seed give the same shapes, worked out from the grown bark mesh (core does not hand out its skeleton).
//
// How each kind is covered (see docs/EXPORT.md, "Collision shapes"):
//   tree, palm, bamboo, column cacti, tree ferns over 1.5 m: tapered capsules fitted to the stoutest bark tubes.
//   rock, log: one convex hull per stone or log (pieces merged when there are more than the cap).
//   bush over 1 m tall, barrel, pad and rosette succulents over 0.5 m: one convex hull of the woody or fleshy body.
//   grass, flower, fungus, litter, smaller bushes, succulents and ferns: none.
//   aquatic (T-921): stony coral (branching, brain) one convex hull; kelp a hull of its holdfast (the bark below
//   HOLDFAST_HEIGHT); weed, sea fans and whips (soft, bending) none.
//   vine (T-921): a trellis's posts as capsules; a wall patch a thin box over the mantle; curtains, drapes and runners
//   none (walked or swum through).
import { grow, normalise, type MeshData, type PlantGeometry, type Recipe } from '@foliage/core';
import { glbContainer } from './glb';
import '@foliage/core/extras';

type V3 = [number, number, number];

/** A tapered capsule: the convex hull of a sphere of `radiusA` about `a` and one of `radiusB` about `b` (the union of
 * the spheres swept between them, the radius changing linearly). `radius` is the larger of the two, for engines whose
 * capsules have one radius (that capsule contains this one). */
export interface CapsuleCollider { type: 'capsule'; name: string; a: V3; b: V3; radiusA: number; radiusB: number; radius: number }
/** A convex hull: `vertices` x, y, z flat; `indices` three per triangle, counter-clockwise seen from outside. */
export interface HullCollider { type: 'hull'; name: string; vertices: number[]; indices: number[] }
export type Collider = CapsuleCollider | HullCollider;

/** What colliders() returns: JSON-serialisable as it is. */
export interface ColliderSet {
  id: string;
  kind: string;
  seed: number;
  /** How the shapes were chosen (the rule for this kind, in words). */
  rule: string;
  shapes: Collider[];
  /** For hulls, how far (m) the worst source vertex lies outside its hull's faces (0 for capsules, which cover their
   * source vertices by construction). */
  maxOutside: number;
}

export interface ColliderOptions {
  /** Grow with this seed instead of the recipe's (as ExportOptions.seed). */
  seed?: number;
  /** An already grown plant (at full detail), to save growing it again. It must be grown from the same recipe. */
  geometry?: PlantGeometry;
  /** Most shapes in all (default 8). */
  maxShapes?: number;
  /** Capsules per bark tube (default 3: a curved or leaning trunk gets a bent chain). */
  maxSegments?: number;
  /** Most vertices a hull keeps (default 32). */
  maxHullVertices?: number;
  /** Bark tubes thinner than this (m, mean radius) get no capsule (default 0.04). */
  minRadius?: number;
  /** A capsule is kept only if its mean radius is at least this share of the stoutest one's (default 0.2). */
  minShare?: number;
  /** Stones and logs whose largest side is under this (m) get no hull (default 0.12): gravel and pebbles are ground. */
  minPiece?: number;
  /** How trunks and limbs are fitted (default 'hug'): 'hug' follows the bark a character walks into (each ring's
   * median radius; flare tips, buttress fins and collars may stand out, and a low foot hull takes a wide flare);
   * 'contain' makes every capsule hold every vertex of its tube (flare and all: much fatter at the foot). */
  fit?: FitPolicy;
}

const DEFAULTS = { maxShapes: 8, maxSegments: 3, maxHullVertices: 32, minRadius: 0.04, minShare: 0.2, minPiece: 0.12 };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const addS = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const at = (p: Float32Array | Float64Array, i: number): V3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
// (positions in the output: to a tenth of a millimetre; radii rounded up, and a tenth of a millimetre added, so the
// rounding of the ends cannot uncover anything)
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;
const up4 = (x: number) => Math.ceil(x * 1e4) / 1e4 + 1e-4;

/** The mesh's pieces: its vertices grouped by the triangles that join them (union-find, Tarjan 1975), unused vertices
 * left out. Each piece is a list of vertex indices, in index order; pieces in order of their first vertex. */
function pieces(m: MeshData): number[][] {
  const n = m.positions.length / 3, parent = new Int32Array(n).map((_, i) => i), used = new Uint8Array(n);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const join = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2];
    used[a] = used[b] = used[c] = 1;
    join(a, b); join(a, c);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) if (used[i]) { const r = find(i); let g = groups.get(r); if (!g) groups.set(r, (g = [])); g.push(i); }
  return [...groups.values()];
}

/** The principal axis of a point set: the covariance matrix's largest eigenvector by power iteration (Pearson, "On
 * lines and planes of closest fit to systems of points in space", 1901), and the points' mean. */
function principal(p: Float32Array, ids: number[]): { mean: V3; axis: V3 } {
  const mean: V3 = [0, 0, 0];
  for (const i of ids) { mean[0] += p[i * 3]; mean[1] += p[i * 3 + 1]; mean[2] += p[i * 3 + 2]; }
  mean[0] /= ids.length; mean[1] /= ids.length; mean[2] /= ids.length;
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (const i of ids) {
    const x = p[i * 3] - mean[0], y = p[i * 3 + 1] - mean[1], z = p[i * 3 + 2] - mean[2];
    xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z;
  }
  let v: V3 = norm([0.31, 1, 0.17]);
  for (let k = 0; k < 64; k++) {
    const w: V3 = [xx * v[0] + xy * v[1] + xz * v[2], xy * v[0] + yy * v[1] + yz * v[2], xz * v[0] + yz * v[1] + zz * v[2]];
    if (len(w) < 1e-20) break;
    v = norm(w);
  }
  return { mean, axis: v };
}

/** Where along segment a-b (0..1, clamped) a point lies closest, and how far it is from there. */
function onSegment(q: V3, a: V3, b: V3): { s: number; d: number } {
  const ab = sub(b, a), l2 = dot(ab, ab);
  const s = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(q, a), ab) / l2)) : 0;
  return { s, d: len(sub(q, addS(a, ab, s))) };
}

interface Tube { a: V3; b: V3; ra: number; rb: number }
/** One ring (or slice) of a bark tube: its centre, its vertices, and their distances from the centre sorted. */
interface Ring { c: V3; ids: number[]; d: number[] }
/** How a capsule's radius is taken: 'hug' the bark a person walks into (each ring's median distance from its centre,
 * the flare left to a low foot shape), or 'contain' every vertex of the tube. */
export type FitPolicy = 'hug' | 'contain';

const median = (d: number[]) => (d.length ? (d.length % 2 ? d[d.length >> 1] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2) : 0);

/** A bark tube's rings: by its own along-coordinate v, which follows the tube round any bend (a tube built ring by
 * ring gives each ring one v, and then the rings are the slices); else 2..16 slices across v, or across the
 * principal axis where the piece has no v. Ordered along the tube. */
function ringsOf(p: Float32Array, uv: Float32Array, ids: number[]): Ring[] {
  const { mean, axis } = principal(p, ids);
  let lo = Infinity, hi = -Infinity;
  for (const i of ids) { lo = Math.min(lo, uv[i * 2 + 1]); hi = Math.max(hi, uv[i * 2 + 1]); }
  const alongV = hi - lo > 1e-4;
  const keys = new Map<number, number>();
  if (alongV) for (const i of ids) if (!keys.has(uv[i * 2 + 1])) keys.set(uv[i * 2 + 1], keys.size);
  // (rings only where nearly every vertex shares its v with three or more others: a collar or a joint whose bark
  // coordinates are per vertex gives rings of one or two, whose centres and radii mean nothing)
  const count = new Map<number, number>();
  if (alongV) for (const i of ids) count.set(uv[i * 2 + 1], (count.get(uv[i * 2 + 1]) ?? 0) + 1);
  let inRings = 0; for (const c of count.values()) if (c >= 4) inRings += c;
  const byRing = alongV && keys.size >= 2 && inRings >= 0.9 * ids.length;
  const order = byRing ? [...keys.keys()].sort((x, y) => x - y) : [];
  order.forEach((v, k) => keys.set(v, k));
  lo = Infinity; hi = -Infinity;
  const t = ids.map((i) => { const v = alongV ? uv[i * 2 + 1] : dot(sub(at(p, i), mean), axis); lo = Math.min(lo, v); hi = Math.max(hi, v); return v; });
  const K = byRing ? order.length : Math.max(2, Math.min(16, Math.floor(ids.length / 12)));
  const bin = byRing ? ids.map((i) => keys.get(uv[i * 2 + 1])!) : t.map((v) => Math.min(K - 1, Math.floor(((v - lo) / (hi - lo || 1)) * K)));
  const groups: number[][] = Array.from({ length: K }, () => []);
  ids.forEach((i, k) => groups[bin[k]].push(i));
  return groups.filter((g) => g.length >= (byRing ? 3 : 1)).map((g) => {
    const c: V3 = [0, 0, 0];
    for (const i of g) { c[0] += p[i * 3] / g.length; c[1] += p[i * 3 + 1] / g.length; c[2] += p[i * 3 + 2] / g.length; }
    return { c, ids: g, d: g.map((i) => len(sub(at(p, i), c))).sort((x, y) => x - y) };
  });
}

/**
 * Capsules for one bark tube (a trunk, limb, culm or cactus stem) from its rings: the rings' centres simplified to at
 * most `maxSeg` segments by splitting at the farthest ring, as Douglas and Peucker do ("Algorithms for the reduction of
 * the number of points required to represent a digitized line or its caricature", 1973; Ramer 1972), counting a
 * ring's distance off the line plus its radius's distance off the segment's linear radius (so a bend, a lean or a
 * swelling each earn a joint); the ends carried out to the tube's farthest vertices. Radii by `fit`: 'hug', a least-
 * squares line (Gauss) through the median radii of the rings nearest each segment, the median a robust measure of a
 * ring whose bark has ridges, fins or a collar; 'contain', the least linear radius that holds every vertex nearest
 * that segment (and every one of `extra`, covered but not used for the line).
 */
function fitTube(p: Float32Array, rings: Ring[], all: number[], maxSeg: number, fit: FitPolicy, extra: number[] = []): Tube[] {
  const centres = rings.map((r) => r.c), radii = rings.map((r) => median(r.d));
  const typical = [...radii].sort((x, y) => x - y)[radii.length >> 1];
  const keep = [0, centres.length - 1];
  while (keep.length - 1 < maxSeg) {
    // (a ring departing more than a third of the typical radius earns a joint under 'contain'; under 'hug', a tenth
    // (at least 3 cm), since there the departure is all gap or overhang)
    let best = -1, far = fit === 'hug' ? Math.max(0.03, typical / 10) : typical / 3;
    for (let s = 0; s + 1 < keep.length; s++) for (let k = keep[s] + 1; k < keep[s + 1]; k++) {
      const h = onSegment(centres[k], centres[keep[s]], centres[keep[s + 1]]);
      const d = h.d + Math.abs(radii[k] - (radii[keep[s]] + (radii[keep[s + 1]] - radii[keep[s]]) * h.s));
      if (d > far) { far = d; best = k; }
    }
    if (best < 0) break;
    keep.push(best); keep.sort((x, y) => x - y);
  }
  const line = keep.map((k) => centres[k]);
  if (line.length < 2 || len(sub(line[line.length - 1], line[0])) < 1e-6) {
    // (a blob, not a tube: one sphere about its centre)
    const c = centres[0];
    let r = 0; for (const i of all) r = Math.max(r, len(sub(at(p, i), c)));
    const ra = fit === 'hug' ? radii[0] : r;
    return [{ a: c, b: c, ra, rb: ra }];
  }
  // (each end carried out along its segment to the farthest vertex beyond it, so the end ring is met at its own
  // radius: the cap stands out past a flat tube end, into the ground at a trunk's foot)
  const ends: [number, number, number][] = [[0, 1, 0], [line.length - 1, line.length - 2, 0]];
  for (const e of ends) {
    const o = line[e[0]], dir = norm(sub(o, line[e[1]])), seg = len(sub(o, line[e[1]]));
    let far = -Infinity; for (const i of all) far = Math.max(far, dot(sub(at(p, i), o), dir));
    e[2] = Math.max(-seg / 2, far);
  }
  for (const e of ends) { const o = line[e[0]]; line[e[0]] = addS(o, norm(sub(o, line[e[1]])), e[2]); }
  const segs = line.length - 1;
  const nearest = (q: V3) => {
    let best = 0, hit = onSegment(q, line[0], line[1]);
    for (let s = 1; s < segs; s++) { const h = onSegment(q, line[s], line[s + 1]); if (h.d < hit.d) { hit = h; best = s; } }
    return { seg: best, ...hit };
  };
  const out: Tube[] = [];
  if (fit === 'hug') {
    const pts: { s: number; r: number }[][] = Array.from({ length: segs }, () => []);
    rings.forEach((ring, k) => { const h = nearest(ring.c); pts[h.seg].push({ s: h.s, r: radii[k] }); });
    for (let s = 0; s < segs; s++) {
      const q = pts[s];
      if (!q.length) continue;
      const n = q.length, ms = q.reduce((a, x) => a + x.s, 0) / n, mr = q.reduce((a, x) => a + x.r, 0) / n;
      const vs = q.reduce((a, x) => a + (x.s - ms) ** 2, 0), slope = vs > 1e-9 ? q.reduce((a, x) => a + (x.s - ms) * (x.r - mr), 0) / vs : 0;
      // (the line's ends kept within the rings' own range: a short fit must not run off to a fat or a zero end)
      const lo = Math.min(...q.map((x) => x.r)) * 0.8, hi = Math.max(...q.map((x) => x.r));
      const ra = Math.min(hi, Math.max(lo, mr - slope * ms)), rb = Math.min(hi, Math.max(lo, mr + slope * (1 - ms)));
      out.push({ a: line[s], b: line[s + 1], ra, rb });
    }
    return out;
  }
  const near: { s: number; d: number }[][] = Array.from({ length: segs }, () => []);
  for (const i of all.concat(extra)) { const h = nearest(at(p, i)); near[h.seg].push(h); }
  for (let s = 0; s < segs; s++) {
    const pts = near[s];
    if (!pts.length) continue;
    let ra = 0, rb = 0;
    for (const h of pts) if (h.s < 0.5) ra = Math.max(ra, h.d); else rb = Math.max(rb, h.d);
    if (!ra) ra = rb; if (!rb) rb = ra;
    let short = 0;
    for (const h of pts) short = Math.max(short, h.d - (ra + (rb - ra) * h.s));
    out.push({ a: line[s], b: line[s + 1], ra: ra + short, rb: rb + short });
  }
  return out;
}

/** Whether a tapered capsule lies wholly inside another (both its end spheres do; the second is convex). */
function capsuleInside(x: Tube, y: Tube): boolean {
  for (const [c, r] of [[x.a, x.ra], [x.b, x.rb]] as [V3, number][]) {
    const h = onSegment(c, y.a, y.b);
    if (h.d + r > y.ra + (y.rb - y.ra) * h.s + 1e-9) return false;
  }
  return true;
}

const tubeVolume = (x: Tube) => (Math.PI / 3) * len(sub(x.b, x.a)) * (x.ra * x.ra + x.ra * x.rb + x.rb * x.rb) + (2 / 3) * Math.PI * (x.ra ** 3 + x.rb ** 3);

/** The height (m) of the foot hull: the flare and surface roots below it are a step, not a wall. */
export const FOOT_HEIGHT = 0.4;
/** A foot hull is made where the flare or roots below FOOT_HEIGHT reach more than this many trunk radii from the
 * trunk's axis. */
export const FOOT_REACH = 1.5;
/** A strongly flared foot (T-921): the lower trunk capsule reaches this high (m), holds this share of the flare's
 * vertices, and is made only where the flare stands more than FLARE_GAP (m) outside the trunk's capsule. */
export const FLARE_TOP = 2, FLARE_SHARE = 0.8, FLARE_GAP = 0.3;
/** Kelp (T-921): the holdfast is the bark below this height (m); the stipes above it bend out of the way. */
export const HOLDFAST_HEIGHT = 0.2;

/**
 * The shapes for a plant's bark tubes, spent by importance within `maxShapes`: the standing trunks first (wind phase
 * 0, from the ground to over 1.5 m), then under 'hug' a foot hull where the flare or roots spread wide, then the
 * trunk's forks, then limbs by girth, each weighed down the higher it starts (full weight up to 2.5 m, about a
 * character's reach, falling to a third by 8 m) and by its length up to 1 m. Thin tubes (under `minRadius`, or a
 * `minShare` of the stoutest) and capsules wholly inside another get none. Returns the capsules and the feet's
 * vertices (for hulls).
 */
function capsules(m: MeshData, o: typeof DEFAULTS, fit: FitPolicy, stillOnly: boolean, stems = false): { tubes: Tube[]; feet: number[][] } {
  type Cand = { tube: Tube; tier: number; score: number };
  const cands: Cand[] = [], feet: number[][] = [], roots: number[] = [];
  const P = m.positions, skirt = (i: number) => !!m.joint && m.joint[i * 4 + 3] > 0;
  const trunks: { ids: number[]; tubes: Tube[] }[] = [], standing: { all0: number[]; ids: number[]; rings: Ring[]; ref: number }[] = [];
  for (const all0 of pieces(m)) {
    const still = all0.every((i) => m.wind[i * 4 + 2] === 0);
    // (palms and tree ferns: only the trunk, whose wind phase is 0; fronds sway with phases of their own)
    if (stillOnly && !still) continue;
    let lo = Infinity, hi = -Infinity;
    for (const i of all0) { lo = Math.min(lo, P[i * 3 + 1]); hi = Math.max(hi, P[i * 3 + 1]); }
    // (bamboo: every culm from the ground stands as a trunk, whatever its wind phase)
    const trunk = (still || stems) && lo < 0.3 && hi > 1.5, fork = still && lo >= 0.3;
    // (surface roots, phase 0 and low: under 'hug' only the foot covers them)
    if (fit === 'hug' && still && lo < 0.3 && hi <= 1.5) { roots.push(...all0); continue; }
    // (a limb's collar, the skirt of its bark laid over its parent, is left out: it is the parent's girth, not the
    // limb's. Under 'contain' a fork of the trunk still has its skirt covered, though not used for its centre line)
    const ids = all0.filter((i) => !skirt(i));
    if (ids.length < 16) continue; // (spines, stubs and tiny caps)
    let rings = ringsOf(P, m.uvs, ids);
    if (trunk && fit === 'hug') {
      // (the flare: the rings at the foot wider than 1.2 times the trunk at its reference height, a tenth of its
      // height or 1.3 m (breast height) if more, are left to the foot; the trunk's capsule is fitted above them and
      // carried down to the ground)
      const at0 = Math.max(1.3, lo + 0.1 * (hi - lo));
      const ref = rings.reduce((b, r) => (Math.abs(r.c[1] - at0) < Math.abs(b.c[1] - at0) ? r : b), rings[0]);
      const rr = median(ref.d), k0 = rings.indexOf(ref);
      let top = 0;
      for (let k = k0; k >= 0; k--) if (median(rings[k].d) > 1.2 * rr) { top = k + 1; break; }
      standing.push({ all0, ids, rings: rings.length - top >= 2 ? rings.slice(top) : rings, ref: rr });
      continue;
    }
    for (const tube of fitTube(P, rings, ids, o.maxSegments, fit, fork && fit === 'contain' ? all0.filter(skirt) : [])) {
      const r = (tube.ra + tube.rb) / 2, low = Math.min(tube.a[1], tube.b[1]);
      const weight = Math.min(1, Math.max(1 / 3, 1 - ((low - 2.5) / 5.5) * (2 / 3)));
      cands.push({ tube, tier: trunk ? 0 : fork ? 2 : 3, score: trunk ? tubeVolume(tube) : r * weight * Math.min(1, len(sub(tube.b, tube.a))) });
    }
  }
  // (a standing piece is a trunk if its girth at the reference height is at least half the stoutest one's (a clump of
  // palm trunks, a forked foot); thinner ones are roots that arch above 1.5 m, left to the foot)
  const girth = Math.max(0, ...standing.map((x) => x.ref));
  for (const x of standing) {
    if (x.ref < 0.5 * girth) { roots.push(...x.all0); continue; }
    const tubes = fitTube(P, x.rings, x.ids, o.maxSegments, fit);
    trunks.push({ ids: x.all0, tubes });
    for (const tube of tubes) cands.push({ tube, tier: 0, score: tubeVolume(tube) });
  }
  // (the foot: the trunk's and the nearby roots' vertices below FOOT_HEIGHT, as one hull, where they reach more than
  // FOOT_REACH trunk radii out from the trunk's axis)
  for (const t of trunks) {
    const base = t.tubes.reduce<Tube | null>((b, x) => (!b || Math.min(x.a[1], x.b[1]) < Math.min(b.a[1], b.b[1]) ? x : b), null);
    if (!base) continue;
    const foot = base.a[1] < base.b[1] ? base.a : base.b, r = base.a[1] < base.b[1] ? base.ra : base.rb;
    const out = (i: number) => Math.hypot(P[i * 3] - foot[0], P[i * 3 + 2] - foot[2]);
    const low = t.ids.concat(roots.filter((i) => out(i) < 15 * r)).filter((i) => P[i * 3 + 1] <= FOOT_HEIGHT);
    let reach = 0;
    for (const i of low) reach = Math.max(reach, out(i));
    if (low.length >= 4 && reach > FOOT_REACH * r) feet.push(low.sort((x, y) => x - y));
    // (T-921, the strongly flared foot (a redwood's, a bald cypress's): between the foot hull's top and FLARE_TOP the
    // flare stands far outside the trunk's capsule, fitted above it. There a second, tapered capsule is added along
    // the trunk's axis from the ground to FLARE_TOP, its radii taken (radius linear in height) so that FLARE_SHARE of
    // the flare's vertices in that band lie inside: the fins' outer tips may still stand out, as 'hug' allows. Only
    // where the band's 95th-percentile gap is over FLARE_GAP, so a tree with a modest flare keeps exactly its shapes)
    if (fit !== 'hug') continue;
    const top = base.a[1] < base.b[1] ? base.b : base.a, k = Math.min(1, Math.max(0, (FLARE_TOP - foot[1]) / Math.max(1e-6, top[1] - foot[1])));
    const upper0 = addS(foot, sub(top, foot), k), band0 = t.ids.filter((i) => P[i * 3 + 1] > FOOT_HEIGHT && P[i * 3 + 1] < upper0[1]);
    if (band0.length < 16) continue;
    const over = (i: number) => onSegment(at(P, i), foot, upper0).d - (base.ra + (base.rb - base.ra) * onSegment(at(P, i), base.a, base.b).s);
    const gap = band0.map(over).sort((x, y) => x - y);
    if (gap[Math.floor(0.95 * (gap.length - 1))] <= FLARE_GAP) continue;
    // (the capsule stops where the flare does: the 95th percentile of the heights of the vertices standing out more
    // than FLARE_GAP, so a flare that is over by 1 m does not fatten the trunk above it)
    const tall = band0.filter((i) => over(i) > FLARE_GAP).map((i) => P[i * 3 + 1]).sort((x, y) => x - y);
    const kk = Math.min(1, Math.max(0, (Math.max(FOOT_HEIGHT + 0.3, tall[Math.floor(0.95 * (tall.length - 1))]) - foot[1]) / Math.max(1e-6, upper0[1] - foot[1])));
    const upper = addS(foot, sub(upper0, foot), kk), band = band0.filter((i) => P[i * 3 + 1] < upper[1]);
    if (band.length < 16) continue;
    // (rb from the band's top fifth; ra the share's quantile of what each vertex needs at the foot given rb)
    const pick = (v: number[]) => v.sort((x, y) => x - y)[Math.floor(FLARE_SHARE * (v.length - 1))];
    const s = (i: number) => onSegment(at(P, i), foot, upper);
    const hiBand = band.filter((i) => s(i).s >= 0.8);
    const rb = Math.max(r, hiBand.length ? pick(hiBand.map((i) => s(i).d)) : r);
    const ra = Math.max(rb, pick(band.map((i) => { const q = s(i); return q.s < 0.999 ? (q.d - rb * q.s) / (1 - q.s) : rb; })));
    cands.push({ tube: { a: foot, b: upper, ra, rb }, tier: 1, score: 0 });
  }
  cands.sort((x, y) => x.tier - y.tier || y.score - x.score);
  const stout = Math.max(0, ...cands.map((x) => (x.tube.ra + x.tube.rb) / 2));
  const kept: Tube[] = [], trunkCount = cands.filter((x) => x.tier === 0).length;
  // (the feet come after the trunk's own capsules and before anything else)
  const room = Math.max(Math.min(trunkCount, o.maxShapes), o.maxShapes - feet.length);
  for (const { tube, tier } of cands) {
    if (kept.length >= room) break;
    const r = (tube.ra + tube.rb) / 2;
    if (tier > 0 && (r < o.minRadius || r < o.minShare * stout)) continue;
    if (kept.some((k) => capsuleInside(tube, k))) continue;
    kept.push(tube);
  }
  return { tubes: kept, feet: feet.slice(0, Math.max(0, o.maxShapes - kept.length)) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Convex hulls.

interface Face { v: [number, number, number]; n: V3; d: number; out: number[]; far: number; farD: number; alive: boolean }

/**
 * The convex hull of points (flat xyz) by Quickhull (Barber, Dobkin and Huhdanpaa, "The Quickhull Algorithm for Convex
 * Hulls", 1996): a first tetrahedron, each face holding the points above it; the farthest such point of all is added,
 * the faces it sees removed and the horizon joined to it, until no point is outside or the hull has `maxVerts`
 * vertices (taking the farthest point first, the hull so far is the best that number of points gives, greedily).
 * Returns the faces (indices into the points, counter-clockwise from outside), or null for flat or too few points.
 */
export function quickhull(pts: Float64Array, maxVerts = Infinity): [number, number, number][] | null {
  const n = pts.length / 3;
  if (n < 4) return null;
  const P = (i: number) => at(pts, i);
  let lo: V3 = [Infinity, Infinity, Infinity], hiB: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pts[i * 3 + k]); hiB[k] = Math.max(hiB[k], pts[i * 3 + k]); }
  const eps = 1e-6 * (len(sub(hiB, lo)) || 1);
  // (the first tetrahedron: the farthest pair of the six extreme points, the point farthest from their line, and the
  // point farthest from that plane)
  const ext: number[] = [];
  for (let k = 0; k < 3; k++) {
    let a = 0, b = 0;
    for (let i = 1; i < n; i++) { if (pts[i * 3 + k] < pts[a * 3 + k]) a = i; if (pts[i * 3 + k] > pts[b * 3 + k]) b = i; }
    ext.push(a, b);
  }
  let i0 = ext[0], i1 = ext[1], best = -1;
  for (const a of ext) for (const b of ext) { const d = len(sub(P(a), P(b))); if (d > best) { best = d; i0 = a; i1 = b; } }
  if (best < eps) return null;
  let i2 = -1; best = eps;
  for (let i = 0; i < n; i++) { const d = onLine(P(i), P(i0), P(i1)); if (d > best) { best = d; i2 = i; } }
  if (i2 < 0) return null;
  const pn = norm(cross(sub(P(i1), P(i0)), sub(P(i2), P(i0))));
  let i3 = -1; best = eps;
  for (let i = 0; i < n; i++) { const d = Math.abs(dot(sub(P(i), P(i0)), pn)); if (d > best) { best = d; i3 = i; } }
  if (i3 < 0) return null;
  const inside = [0, 1, 2].map((k) => (pts[i0 * 3 + k] + pts[i1 * 3 + k] + pts[i2 * 3 + k] + pts[i3 * 3 + k]) / 4) as V3;
  const faces: Face[] = [];
  const make = (a: number, b: number, c: number): Face => {
    let nn = cross(sub(P(b), P(a)), sub(P(c), P(a)));
    if (dot(nn, sub(inside, P(a))) > 0) { [b, c] = [c, b]; nn = cross(sub(P(b), P(a)), sub(P(c), P(a))); }
    nn = norm(nn);
    const f: Face = { v: [a, b, c], n: nn, d: dot(nn, P(a)), out: [], far: -1, farD: eps, alive: true };
    faces.push(f);
    return f;
  };
  const first = [make(i0, i1, i2), make(i0, i1, i3), make(i0, i2, i3), make(i1, i2, i3)];
  const assign = (i: number, among: Face[]) => {
    let f: Face | null = null, bd = eps;
    for (const g of among) { const d = dot(g.n, P(i)) - g.d; if (d > bd) { bd = d; f = g; } }
    if (f) { f.out.push(i); if (bd > f.farD) { f.farD = bd; f.far = i; } }
  };
  for (let i = 0; i < n; i++) if (i !== i0 && i !== i1 && i !== i2 && i !== i3) assign(i, first);
  // (each face by its directed edges, so the faces the new point sees are found by walking from the one it is above,
  // never by testing every face: a face that only seems visible through rounding, cut off from the rest, would leave
  // the horizon broken)
  const byEdge = new Map<number, Face>();
  const key = (a: number, b: number) => a * n + b;
  const link = (f: Face) => { for (let k = 0; k < 3; k++) byEdge.set(key(f.v[k], f.v[(k + 1) % 3]), f); };
  first.forEach(link);
  let verts = 4, live = first.slice();
  while (verts < maxVerts) {
    let face: Face | null = null;
    for (const f of live) if (f.far >= 0 && (!face || f.farD > face.farD)) face = f;
    if (!face) break;
    const eye = face.far, E = P(eye);
    const visible: Face[] = [face], horizon: [number, number][] = [];
    face.alive = false;
    for (let q = 0; q < visible.length; q++) {
      const f = visible[q];
      for (let k = 0; k < 3; k++) {
        const a = f.v[k], b = f.v[(k + 1) % 3], g = byEdge.get(key(b, a))!;
        if (!g.alive) continue; // (already taken into the visible set)
        if (dot(g.n, E) - g.d > eps) { g.alive = false; visible.push(g); } else horizon.push([a, b]);
      }
    }
    // (a horizon edge whose far face was taken in after it was met is not on the horizon after all)
    const edges = horizon.filter(([a, b]) => byEdge.get(key(b, a))!.alive);
    const made: Face[] = [], orphans: number[] = [];
    for (const f of visible) {
      for (let k = 0; k < 3; k++) byEdge.delete(key(f.v[k], f.v[(k + 1) % 3]));
      for (const i of f.out) if (i !== eye) orphans.push(i);
    }
    for (const [a, b] of edges) {
      // (the new face keeps the horizon edge's direction, so it winds outward as the old face did)
      const nn = norm(cross(sub(P(b), P(a)), sub(E, P(a))));
      const g: Face = { v: [a, b, eye], n: nn, d: dot(nn, P(a)), out: [], far: -1, farD: eps, alive: true };
      made.push(g); link(g);
    }
    for (const i of orphans) assign(i, made);
    live = live.filter((f) => f.alive).concat(made);
    verts++;
  }
  return live.map((f) => f.v);
}

function onLine(q: V3, a: V3, b: V3) { const ab = norm(sub(b, a)); const w = sub(q, a); return len(sub(w, addS([0, 0, 0], ab, dot(w, ab)))); }

/** The planes of a hull's faces (unit normal, offset). */
function planes(pts: Float64Array, faces: [number, number, number][]): { n: V3; d: number }[] {
  return faces.map(([a, b, c]) => { const n = norm(cross(sub(at(pts, b), at(pts, a)), sub(at(pts, c), at(pts, a)))); return { n, d: dot(n, at(pts, a)) }; });
}

/** How far the farthest of the points lies beyond any face of a hull (0 if all are inside). */
function outside(src: Float64Array, hullPts: Float64Array, faces: [number, number, number][]): number {
  let worst = 0;
  const pl = planes(hullPts, faces);
  for (let i = 0; i < src.length / 3; i++) {
    const q = at(src, i);
    let w = -Infinity; for (const p of pl) w = Math.max(w, dot(p.n, q) - p.d);
    worst = Math.max(worst, w);
  }
  return worst;
}

/** A closed triangle mesh's volume (the divergence theorem over its faces). */
export function hullVolume(pts: ArrayLike<number>, indices: ArrayLike<number>): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
    v += pts[a] * (pts[b + 1] * pts[c + 2] - pts[b + 2] * pts[c + 1]) - pts[a + 1] * (pts[b] * pts[c + 2] - pts[b + 2] * pts[c]) + pts[a + 2] * (pts[b] * pts[c + 1] - pts[b + 1] * pts[c]);
  }
  return v / 6;
}

/** A hull's used points, renumbered: vertices flat, triangle indices. */
function compact(pts: Float64Array, faces: [number, number, number][]): { vertices: Float64Array; indices: number[] } {
  const map = new Map<number, number>(), vs: number[] = [], idx: number[] = [];
  for (const f of faces) for (const i of f) {
    let j = map.get(i);
    if (j === undefined) { j = map.size; map.set(i, j); vs.push(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]); }
    idx.push(j);
  }
  return { vertices: Float64Array.from(vs), indices: idx };
}

/**
 * A convex hull of at most `maxVerts` vertices that holds the points: Quickhull stopped at that many vertices (the
 * farthest points first), then each vertex pushed out along its mean face normal far enough that every face would
 * clear the points beyond it (or the least share of that push that does), and the hull of the pushed vertices taken
 * again; repeated (at most 6 times) until no point is more than `tolerance` outside. Returns the hull and how far the worst point still lies outside.
 */
export function boundedHull(src: Float64Array, maxVerts: number, tolerance: number): { vertices: Float64Array; indices: number[]; outside: number } | null {
  const faces = quickhull(src, Infinity);
  if (!faces) return null;
  let h = compact(src, faces);
  if (h.vertices.length / 3 <= maxVerts) return { ...h, outside: Math.max(0, outside(src, h.vertices, compactFaces(h.indices))) };
  // (the exact hull's vertices are all that matter from here: any point inside it is inside anything holding them)
  const corners = h.vertices;
  const greedy = quickhull(corners, maxVerts);
  if (!greedy) return null;
  h = compact(corners, greedy);
  for (let round = 0; round < 6; round++) {
    const f = compactFaces(h.indices), pl = planes(h.vertices, f);
    // (each point outside counts against the one face it is farthest beyond, the face that must move to take it in;
    // a face's plane reaches far past its own triangle, and every point beyond it there belongs to a neighbour)
    const beyond = pl.map(() => 0);
    for (let i = 0; i < corners.length / 3; i++) {
      const q = at(corners, i);
      let k = -1, e = 0;
      pl.forEach((p, j) => { const d = dot(p.n, q) - p.d; if (d > e) { e = d; k = j; } });
      if (k >= 0) beyond[k] = Math.max(beyond[k], e);
    }
    if (Math.max(...beyond) <= tolerance) break;
    const nv = h.vertices.length / 3, vn: V3[] = Array.from({ length: nv }, () => [0, 0, 0]), push = new Float64Array(nv);
    f.forEach((tri, k) => { for (const v of tri) vn[v] = addS(vn[v], pl[k].n, 1); });
    for (let v = 0; v < nv; v++) vn[v] = norm(vn[v]);
    f.forEach((tri, k) => { if (beyond[k] > 0) for (const v of tri) push[v] = Math.max(push[v], beyond[k] / Math.max(0.3, dot(vn[v], pl[k].n))); });
    // (the full push overshoots where many faces meet at a vertex: the least share of it, found by halving, that
    // leaves no point more than the tolerance outside is taken; if even all of it does not, all of it, and again)
    const pushed = (share: number) => {
      const moved = new Float64Array(nv * 3);
      for (let v = 0; v < nv; v++) moved.set(addS(at(h.vertices, v), vn[v], push[v] * share), v * 3);
      const again = quickhull(moved, Infinity);
      return again ? compact(moved, again) : null;
    };
    const full = pushed(1);
    if (!full) break;
    const left = (x: ReturnType<typeof pushed>) => (x ? outside(corners, x.vertices, compactFaces(x.indices)) : Infinity);
    if (left(full) > tolerance) { h = full; continue; }
    let lo = 0, hi = 1, best = full;
    for (let k = 0; k < 10; k++) {
      const mid = (lo + hi) / 2, x = pushed(mid);
      if (x && left(x) <= tolerance) { hi = mid; best = x; } else lo = mid;
    }
    h = best;
    break;
  }
  return { ...h, outside: Math.max(0, outside(src, h.vertices, compactFaces(h.indices))) };
}

const compactFaces = (idx: number[]): [number, number, number][] => { const f: [number, number, number][] = []; for (let t = 0; t < idx.length; t += 3) f.push([idx[t], idx[t + 1], idx[t + 2]]); return f; };

interface Piece { ids: number[]; lo: V3; hi: V3 }
const boxVol = (lo: V3, hi: V3) => Math.max(0, hi[0] - lo[0]) * Math.max(0, hi[1] - lo[1]) * Math.max(0, hi[2] - lo[2]);

/**
 * The pieces of a mesh grouped for hulls: a piece mostly inside another's box (a hollow log's inner wall, a stone's
 * split half) joins it; while there are more than `cap`, the pair whose joined box grows least over their own two is
 * joined (agglomerative clustering, as Ward, "Hierarchical grouping to optimize an objective function", 1963, with box
 * volume as the cost). Pieces whose largest side is under `minPiece` are left out first.
 */
function hullGroups(m: MeshData, cap: number, minPiece: number): number[][] {
  const p = m.positions;
  const size = (x: Piece) => Math.max(x.hi[0] - x.lo[0], x.hi[1] - x.lo[1], x.hi[2] - x.lo[2]);
  let g: Piece[] = pieces(m).map((ids) => {
    const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (const i of ids) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i * 3 + k]); hi[k] = Math.max(hi[k], p[i * 3 + k]); }
    return { ids, lo, hi };
  }).filter((x) => x.ids.length >= 4 && size(x) >= minPiece);
  const join = (a: Piece, b: Piece): Piece => ({ ids: [...a.ids, ...b.ids].sort((x, y) => x - y), lo: [0, 1, 2].map((k) => Math.min(a.lo[k], b.lo[k])) as V3, hi: [0, 1, 2].map((k) => Math.max(a.hi[k], b.hi[k])) as V3 });
  for (;;) {
    let bi = -1, bj = -1, bc = Infinity, inside = false;
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i], b = g[j];
      const ilo = [0, 1, 2].map((k) => Math.max(a.lo[k], b.lo[k])) as V3, ihi = [0, 1, 2].map((k) => Math.min(a.hi[k], b.hi[k])) as V3;
      const small = Math.min(boxVol(a.lo, a.hi), boxVol(b.lo, b.hi));
      const held = small > 0 && boxVol(ilo, ihi) >= 0.8 * small;
      const u = join({ ids: [], lo: a.lo, hi: a.hi }, { ids: [], lo: b.lo, hi: b.hi });
      const cost = boxVol(u.lo, u.hi) - boxVol(a.lo, a.hi) - boxVol(b.lo, b.hi);
      if (held && (!inside || cost < bc)) { inside = true; bc = cost; bi = i; bj = j; }
      else if (!inside && cost < bc) { bc = cost; bi = i; bj = j; }
    }
    if (bi < 0 || (!inside && g.length <= cap)) break;
    g = [...g.slice(0, bi), join(g[bi], g[bj]), ...g.slice(bi + 1, bj), ...g.slice(bj + 1)];
  }
  return g.sort((x, y) => boxVol(y.lo, y.hi) - boxVol(x.lo, x.hi)).map((x) => x.ids);
}

function pointsOf(p: Float32Array, ids: number[]): Float64Array {
  const out = new Float64Array(ids.length * 3);
  ids.forEach((i, k) => { out[k * 3] = p[i * 3]; out[k * 3 + 1] = p[i * 3 + 1]; out[k * 3 + 2] = p[i * 3 + 2]; });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------

/** The plant's shapes for physics (see the top of this file and docs/EXPORT.md). Grows the recipe at full detail
 * unless `geometry` is given. */
export function colliders(input: Recipe, options: ColliderOptions = {}): ColliderSet {
  const recipe = normalise(input);
  if (options.seed !== undefined) recipe.seed = Math.trunc(Math.abs(options.seed)) % 4294967296;
  const o = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]) if (typeof options[k] === 'number') o[k] = options[k]!;
  const g = options.geometry ?? grow({ ...recipe, detail: 1 });
  const bark = g.parts.bark, height = g.bounds.max[1], kind = recipe.kind as string;
  const set: ColliderSet = { id: recipe.id, kind, seed: recipe.seed, rule: '', shapes: [], maxOutside: 0 };
  const form = (recipe.structure as { form?: string }).form;
  const fit: FitPolicy = options.fit === 'contain' ? 'contain' : 'hug';
  const hullOf = (src: Float64Array, maxY = Infinity) => {
    const scale = Math.max(...[0, 1, 2].map((k) => { let a = Infinity, b = -Infinity; for (let i = k; i < src.length; i += 3) { a = Math.min(a, src[i]); b = Math.max(b, src[i]); } return b - a; }));
    const h = boundedHull(src, o.maxHullVertices, Math.max(0.002, 0.01 * scale));
    if (!h) return null;
    // (rounded to a tenth of a millimetre, then the hull of the rounded points taken again: rounding moves a vertex
    // off the planes of the long thin faces it shares, which left the old faces bent inward by up to 1.6 mm across a
    // log; the hull of the rounded points is convex as they stand)
    // (a foot hull's top is held at FOOT_HEIGHT: the push may lift it a few millimetres)
    const r = Float64Array.from(h.vertices, (x, i) => round4(i % 3 === 1 ? Math.min(maxY, x) : x)), f = quickhull(r);
    const c = f ? compact(r, f) : { vertices: r, indices: h.indices };
    return { vertices: Array.from(c.vertices), indices: c.indices, outside: Math.max(0, outside(src, c.vertices, compactFaces(c.indices))) };
  };
  const tubes = (rule: string, stillOnly = false) => {
    set.rule = `${rule} (fit: ${fit})`;
    if (!bark) return;
    const { tubes: ts, feet } = capsules(bark, o, fit, stillOnly, kind === 'bamboo');
    ts.forEach((t) => set.shapes.push({
      type: 'capsule', name: `${recipe.id}_collider_${set.shapes.length}`, a: t.a.map(round4) as V3, b: t.b.map(round4) as V3,
      radiusA: up4(t.ra), radiusB: up4(t.rb), radius: up4(Math.max(t.ra, t.rb)),
    }));
    // (the foot hull holds the flare's vertices below FOOT_HEIGHT; maxOutside speaks of solid pieces' hulls only)
    for (const ids of feet) {
      const h = hullOf(pointsOf(bark.positions, ids), FOOT_HEIGHT);
      if (h) set.shapes.push({ type: 'hull', name: `${recipe.id}_collider_${set.shapes.length}`, vertices: h.vertices, indices: h.indices });
    }
  };
  const hulls = (rule: string, groups: number[][]) => {
    set.rule = rule;
    for (const ids of groups) {
      if (set.shapes.length >= o.maxShapes) break;
      const h = hullOf(pointsOf(bark!.positions, ids));
      if (!h) continue;
      set.maxOutside = Math.max(set.maxOutside, h.outside);
      set.shapes.push({ type: 'hull', name: `${recipe.id}_collider_${set.shapes.length}`, vertices: h.vertices, indices: h.indices });
    }
    set.maxOutside = round4(Math.max(0, set.maxOutside));
  };
  const whole = () => (bark ? [pieces(bark).filter((ids) => ids.length >= 16).flat().sort((x, y) => x - y)] : []);
  // (T-921: a trellis's posts, the still (wind 0) bark pieces standing from the ground at least 0.5 m and under 0.2 m
  // across, each a capsule along its axis: the centres of its lowest and highest vertices, the radius the farthest
  // vertex's distance from that segment, so it holds the post)
  const posts = () => {
    set.rule = 'capsules along the trellis posts (the vines on them are walked through)';
    if (!bark) return;
    const P = bark.positions;
    for (const ids of pieces(bark)) {
      if (set.shapes.length >= o.maxShapes) break;
      if (!ids.every((i) => bark.wind[i * 4] === 0 && bark.wind[i * 4 + 1] === 0 && bark.wind[i * 4 + 2] === 0)) continue;
      const blo: V3 = [Infinity, Infinity, Infinity], bhi: V3 = [-Infinity, -Infinity, -Infinity];
      for (const i of ids) for (let k = 0; k < 3; k++) { blo[k] = Math.min(blo[k], P[i * 3 + k]); bhi[k] = Math.max(bhi[k], P[i * 3 + k]); }
      const lo = blo[1], hi = bhi[1];
      if (lo > 0.1 || hi - lo < 0.5 || Math.max(bhi[0] - blo[0], bhi[2] - blo[2]) > 0.2) continue;
      const end = (top: boolean): V3 => {
        const c: V3 = [0, 0, 0];
        let n = 0;
        for (const i of ids) if (top ? P[i * 3 + 1] >= hi - 0.01 : P[i * 3 + 1] <= lo + 0.01) { c[0] += P[i * 3]; c[1] += P[i * 3 + 1]; c[2] += P[i * 3 + 2]; n++; }
        return [c[0] / n, c[1] / n, c[2] / n];
      };
      const a = end(false), b = end(true);
      let r = 0;
      for (const i of ids) r = Math.max(r, onSegment(at(P, i), a, b).d);
      set.shapes.push({ type: 'capsule', name: `${recipe.id}_collider_${set.shapes.length}`, a: a.map(round4) as V3, b: b.map(round4) as V3, radiusA: up4(r), radiusB: up4(r), radius: up4(r) });
    }
  };
  // (T-921: a wall patch, a box over the whole mantle (every part), from the ground and from the wall's face at z = 0
  // out to the leaves' reach: the vine is soft, but a player standing in front of a wall should not sink into it)
  const box = () => {
    set.rule = 'a thin box over the wall patch, from z = 0 out to the leaves';
    const lo: V3 = [Infinity, 0, 0], hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (const m of Object.values(g.parts)) {
      if (!m) continue;
      const P = (m as MeshData).positions;
      for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { if (k === 0) lo[0] = Math.min(lo[0], P[i]); hi[k] = Math.max(hi[k], P[i + k]); }
    }
    if (!(hi[0] > lo[0] && hi[1] > 0 && hi[2] > 0)) return;
    const v: number[] = [];
    for (let c = 0; c < 8; c++) v.push(round4(c & 1 ? hi[0] : lo[0]), round4(c & 2 ? hi[1] : lo[1]), round4(c & 4 ? hi[2] : lo[2]));
    // (twelve triangles, counter-clockwise from outside; corner c has x from bit 1, y from bit 2, z from bit 4)
    const indices = [0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5];
    set.shapes.push({ type: 'hull', name: `${recipe.id}_collider_0`, vertices: v, indices });
  };
  if (kind === 'tree') tubes('capsules along the trunk and the stoutest limbs');
  else if (kind === 'palm') tubes('capsules along the trunk or trunks (not the fronds)', true);
  else if (kind === 'bamboo') tubes('capsules along the stoutest culms');
  else if (kind === 'rock' || kind === 'log') { if (bark) hulls('one convex hull per stone or log', hullGroups(bark, o.maxShapes, o.minPiece)); else set.rule = 'none: no solid part'; }
  else if (kind === 'bush') { if (height > 1 && bark) hulls('one convex hull of the woody stems (bushes over 1 m tall)', whole()); else set.rule = 'none: bushes up to 1 m tall'; }
  else if (kind === 'succulent') {
    if (height < 0.5 || !bark) set.rule = 'none: succulents under 0.5 m tall';
    else if (form === 'column') tubes('capsules along the stoutest stems (column cacti 0.5 m tall or more)');
    else hulls('one convex hull of the body (succulents 0.5 m tall or more)', whole());
  } else if (kind === 'aquatic' && (form === 'coral-branch' || form === 'coral-brain')) { if (bark) hulls('one convex hull of the stony coral', whole()); else set.rule = 'none: no solid part'; }
  else if (kind === 'aquatic' && (form ?? 'kelp') === 'kelp' && bark) {
    const P = bark.positions, ids: number[] = [];
    for (let i = 0; i < P.length / 3; i++) if (P[i * 3 + 1] <= HOLDFAST_HEIGHT) ids.push(i);
    hulls(`one convex hull of the holdfast (the bark below ${HOLDFAST_HEIGHT} m; the stipes bend away)`, ids.length >= 4 ? [ids] : []);
  } else if (kind === 'aquatic') set.rule = 'none: weed, sea fans and whips bend (swum through)';
  else if (kind === 'vine' && form === 'trellis') posts();
  else if (kind === 'vine' && form === 'patch') box();
  else if (kind === 'vine') set.rule = 'none: curtains, drapes and runners are walked through';
  else if (kind === 'fern' && height >= 1.5) tubes('capsules along the trunk (ferns 1.5 m tall or more: a tree fern\'s trunk, not its fronds)', true);
  else set.rule = `none: ${kind} plants are walked through`;
  return set;
}

// ---------------------------------------------------------------------------------------------------------------------
// The shapes as a small GLB of plain triangle meshes.

export interface ColliderGLBOptions {
  /** Added to every node's and mesh's name: `-convcolonly` (or `-colonly`) makes Godot's importer turn each node into a
   * collision shape (see docs/EXPORT.md). Default none. */
  suffix?: string;
  /** Put before every name (default none). */
  prefix?: string;
  /** Sides round a capsule (default 12) and rings on each cap (default 3). */
  sides?: number;
  rings?: number;
}

/**
 * A tapered capsule as a closed convex triangle mesh. The latitudes of the two spheres meet where the cone tangent to
 * both touches them (sin φ = (rA − rB) / length); every vertex sits the same distance outside the true surface,
 * r · (1 / (cos(π/sides) · cos(Δφ/2)) − 1) for the larger radius r, so the flat faces between them stay outside it. Returns flat positions and indices.
 */
export function capsuleMesh(c: CapsuleCollider, sides = 12, rings = 3): { positions: number[]; indices: number[] } {
  const ab = sub(c.b, c.a), L = len(ab);
  const axis: V3 = L > 1e-9 ? norm(ab) : [0, 1, 0];
  const helper: V3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(axis, helper)), v = cross(axis, u);
  const phiT = L > 1e-9 ? Math.asin(Math.max(-1, Math.min(1, (c.radiusA - c.radiusB) / L))) : 0;
  // (latitude rows: sphere A from its pole (−90°) up to the tangent latitude, sphere B from there to its pole (+90°))
  const rowsA = Array.from({ length: rings + 1 }, (_, k) => -Math.PI / 2 + ((phiT + Math.PI / 2) * k) / rings);
  const rowsB = Array.from({ length: rings + 1 }, (_, k) => phiT + ((Math.PI / 2 - phiT) * k) / rings);
  const stepA = (phiT + Math.PI / 2) / rings, stepB = (Math.PI / 2 - phiT) / rings;
  // (one offset for both spheres, so the cone between them stays tangent to both and the mesh convex)
  const out = Math.max(c.radiusA, c.radiusB) * (1 / (Math.cos(Math.PI / sides) * Math.cos(Math.max(stepA, stepB) / 2)) - 1);
  const positions: number[] = [], indices: number[] = [];
  const rows: { centre: V3; r: number; phi: number }[] = [
    ...rowsA.slice(1).map((phi) => ({ centre: c.a, r: c.radiusA, phi })),
    ...rowsB.slice(0, -1).map((phi) => ({ centre: c.b, r: c.radiusB, phi })),
  ];
  const bottom = 0;
  positions.push(...addS(c.a, axis, -(c.radiusA + out)));
  for (const row of rows) for (let j = 0; j < sides; j++) {
    const th = (2 * Math.PI * j) / sides, ring = addS(addS([0, 0, 0], u, Math.cos(th)), v, Math.sin(th));
    const dir = addS(addS([0, 0, 0], ring, Math.cos(row.phi)), axis, Math.sin(row.phi));
    positions.push(...addS(row.centre, dir, row.r + out));
  }
  const top = positions.length / 3;
  positions.push(...addS(c.b, axis, c.radiusB + out));
  const id = (r: number, j: number) => 1 + r * sides + (j % sides);
  for (let j = 0; j < sides; j++) indices.push(bottom, id(0, j + 1), id(0, j));
  for (let r = 0; r + 1 < rows.length; r++) for (let j = 0; j < sides; j++) {
    indices.push(id(r, j), id(r, j + 1), id(r + 1, j + 1), id(r, j), id(r + 1, j + 1), id(r + 1, j));
  }
  const last = rows.length - 1;
  for (let j = 0; j < sides; j++) indices.push(id(last, j), id(last, j + 1), top);
  return { positions, indices };
}

/**
 * The shapes as a GLB: a root node `<id>_colliders` with one child node per shape, each with its own mesh (one
 * primitive, POSITION and indices only, no material) named as the shape plus the suffix. Each node's `extras.collider`
 * holds the shape's own description (a capsule's ends and radii), for engines that would rather make a true capsule.
 */
export function collidersGLB(set: ColliderSet, options: ColliderGLBOptions = {}): Uint8Array {
  const pre = options.prefix ?? '', suf = options.suffix ?? '';
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const bufferViews: object[] = [], accessors: object[] = [], meshes: object[] = [], nodes: object[] = [];
  const put = (bytes: Uint8Array, target: number) => {
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target });
    chunks.push(bytes);
    const pad = (4 - (bytes.length % 4)) % 4;
    if (pad) chunks.push(new Uint8Array(pad));
    offset += bytes.length + pad;
    return bufferViews.length - 1;
  };
  set.shapes.forEach((s, k) => {
    const mesh = s.type === 'capsule' ? capsuleMesh(s, options.sides ?? 12, options.rings ?? 3) : { positions: s.vertices, indices: s.indices };
    const pos = Float32Array.from(mesh.positions), count = pos.length / 3;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], pos[i * 3 + c]); hi[c] = Math.max(hi[c], pos[i * 3 + c]); }
    const pv = put(new Uint8Array(pos.buffer), 34962);
    accessors.push({ bufferView: pv, componentType: 5126, count, type: 'VEC3', min: lo, max: hi });
    const idx = count < 65535 ? Uint16Array.from(mesh.indices) : Uint32Array.from(mesh.indices);
    const iv = put(new Uint8Array(idx.buffer), 34963);
    accessors.push({ bufferView: iv, componentType: count < 65535 ? 5123 : 5125, count: idx.length, type: 'SCALAR' });
    const name = `${pre}${s.name}${suf}`;
    meshes.push({ name, primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1, mode: 4 }] });
    const about = s.type === 'capsule' ? { type: s.type, a: s.a, b: s.b, radiusA: s.radiusA, radiusB: s.radiusB, radius: s.radius } : { type: s.type };
    nodes.push({ name, mesh: k, extras: { collider: about } });
  });
  const bin = new Uint8Array(offset);
  let p = 0; for (const c of chunks) { bin.set(c, p); p += c.length; }
  const root = { name: `${pre}${set.id}_colliders`, children: set.shapes.map((_, k) => k + 1), extras: { foliage: { colliders: set.shapes.length, rule: set.rule, units: 'metres, the plant\'s own space (root at the origin, y up)', seed: set.seed } } };
  const gltf: Record<string, unknown> = { asset: { version: '2.0', generator: 'Foliage @foliage/export 0.0.0 (colliders)' }, scene: 0, scenes: [{ name: `${set.id}_colliders`, nodes: [0] }], nodes: [root, ...nodes] };
  if (meshes.length) Object.assign(gltf, { meshes, accessors, bufferViews, buffers: [{ byteLength: bin.length }] });
  return glbContainer(gltf, bin);
}
