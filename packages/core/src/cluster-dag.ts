// The cluster hierarchy: from a solid plant (cluster-solid.ts) to clusters of at most 128 triangles and their
// simplified levels, joined as a directed acyclic graph (the format is documented in cluster.ts). The hierarchy goes
// all the way down: each part (bark, leaves, petals, blades) is halved level after level until it is one cluster, so a
// whole tree's root is one bark cluster and one leaf cluster (a few more only if a part's simplification stalls).
//
// Method, after Karis, Stubbe and Wihlidal, "Nanite: A Deep Dive" (SIGGRAPH 2021, Advances in Real-Time Rendering
// course):
//   1. The finest triangles are split into clusters of at most 128, spatially coherent: bark triangles in Morton
//      order of their centroids (Morton, "A Computer Oriented Geodetic Data Base and a New Technique in File
//      Sequencing", IBM, 1966: the bits of the three quantised coordinates interleaved, so nearby points get nearby
//      codes), cut every 128; loose pieces (leaves, petals) whole, in Morton order of their centres, packed greedily.
//   2. A level's clusters are put in groups of about 4, each group merged, simplified to half its triangles, and the
//      result split into clusters of 128 again by recursive median bisection of the triangles' (or pieces') centres,
//      so the new clusters are compact. Repeated on the new clusters until each part is one cluster.
//   3. Grouping. Karis groups with a graph partitioner (METIS) over the clusters' shared edges, which puts last
//      level's locked group boundaries (still dense, as they were not simplified) inside a group at the next level,
//      so they unlock. The stand-in here is greedy: for bark, clusters in Morton order seed groups, and each group
//      takes the ungrouped cluster sharing the most boundary vertices with it (the nearest one when none touches).
//      Leaves have no boundaries to unlock and are grouped 4 at a time in Morton order of their lod spheres.
//      A group that will not simplify to 85% is not made a root: its clusters stay in the frontier and are regrouped
//      with other neighbours at the next level; only a part that stalls twice running ends in roots.
//   4. Bark is simplified by quadric error metrics (Garland and Heckbert, "Surface Simplification Using Quadric Error
//      Metrics", SIGGRAPH 1997), by half-edge collapse onto a neighbour, so no vertex is made. Collapses act on
//      position classes (every vertex at one position): a class moves onto a neighbouring class and each of its
//      copies onto the copy of the target it shares a triangle with, so a uv seam collapses along itself and stays
//      closed (as meshoptimizer treats attribute seams; Kapoulkine, meshoptimizer, 2016-); a collapse that would
//      leave a copy with no partner is refused. Locked, never moved: classes used by another group or a root at this
//      level (so neighbouring groups stay watertight whichever levels a cut takes them from) and classes on an open
//      edge. Refused too: fold-overs (a face turned by more than about 78 degrees) and breaks of the link condition
//      (Dey, Edelsbrunner, Guha and Nekhayev, "Topology Preserving Edge Contraction", 1999). Quadrics are weighted by
//      area, and the cost divided by the summed weight, so its square root is a distance in metres (the root mean
//      square distance of the new vertex from the old faces round it). Done in passes: all candidates costed and
//      sorted, then taken cheapest first, skipping any that touch a vertex already changed in the pass.
//   5. Thin branches are closed: a group may drop whole bark pieces (connected components: the generator builds each
//      twig and branch as its own tube) that lie entirely inside it, thinnest first, as a tree seen from far loses its
//      twigs. The error of a dropped piece is its tube radius (its area over 2π times its length). Pieces no thicker
//      than the error the group already carries are dropped for free; then QEM is run, capped at the radius it would
//      take to reach the target by dropping pieces, then pieces are dropped, then QEM uncapped. A group keeps at least
//      one piece. Bark errors add up the levels (the child's error plus this level's), an honest bound.
//   6. Leaves and other loose pieces, after Cook, Halstead, Planck and Ryu, "Stochastic Simplification of Aggregate
//      Detail" (SIGGRAPH 2007): first each piece is replaced by its kite, 2 triangles on four of its own vertices (the
//      stalk end, the tip, the farthest point either side; the error the farthest any vertex lies from the kite);
//      then, while above the target, whole pieces are removed in a fixed random order (each piece has a priority
//      drawn once, so the survivors of a coarser level are a subset of the finer one's, as the paper prescribes), and
//      the survivors are enlarged about their centres so the group keeps the leaf area its pieces stand for (the
//      paper's area-preserving scale, sqrt(n / kept)), with no cap: at the top a crown is a few dozen large quads.
//      A thin piece (a needle, a blade: narrower than 0.3 of its length) is widened about its own axis first, up to
//      that share, and its stand-in size is half its width: a removed needle seen far off is a sub-pixel line whose
//      coverage the widened survivors make up, so its width, not its length, is what the eye can miss. (This is a
//      choice made here: the paper scales elements whole.)
//      Contrast is corrected as the paper prescribes: averaging fewer, larger elements raises the colour's variance,
//      so each survivor's colour variation (the tint) is pulled toward the plant's mean by 1 / scale (variance kept).
//      The error of a loose group is the size of its stand-ins: half the length (half the width for a thin piece) of
//      its largest enlarged or removed piece, at least its children's error. An enlarged piece is a new copy of its vertices.
//   7. Errors are monotonic (a group's error is at least every child's, and a little more) and each group's sphere
//      encloses its children's, so the projected error only grows toward the root and a cut is consistent.
import { PART_BARK, REC_FLOATS, VERTEX_FLOATS, type LeafRecords, type SolidPlant } from './cluster-solid';

export const MAX_TRIANGLES = 128;
const GROUP = 4;
/** Floats a piece in the build's piece table: centre x, y, z, length, scale against its first size, priority 0..1,
 * the leaf area it stands for, its mean width (area over length). */
const PC = 8;
/** A piece narrower than this share of its length is thin (a needle, a grass blade): it is widened before it is
 * lengthened. */
const THIN = 0.3;
/** How long a thinned leaf may be drawn, in pixels per pixel of the cut (T-1137). Cook, Halstead, Planck and Ryu,
 * "Stochastic Simplification of Aggregate Detail" (SIGGRAPH 2007), thin a crowd of small elements until each
 * survivor, enlarged to keep the area, projects to a set size on screen: past that the eye sees coverage noise at the
 * scale of the enlarged leaf, not an outline moved. So a thinned level's error is its largest leaf's length (its width
 * for a widened needle: a needle is a pixel wide long before it is a pixel long) divided by this, and a renderer
 * cutting at c pixels draws no enlarged leaf longer than c x LEAF_PX_PER_CUT pixels (the median about 2/3 of that
 * where a level starts, half of it where the next takes over). Before T-1137 it was 2 (half the length: 8 px at the
 * forest's cut of 4). Chosen as 3 (12 px at cut 4) from 1:1 crops of the forest at the overview and on foot, drawn at
 * 6, 8, 11, 12 and 16 px: 11 and 12 could not be told from 8 at normal size, 16 showed larger flakes on near crowns
 * (forest9 report). Leaves drawn whole or as kites (levels 0 and 1) are at their true size and not ruled by this. */
export const LEAF_PX_PER_CUT = 3;

/** One cluster as built (cluster.ts packs these into typed arrays). */
export interface BuiltCluster {
  tris: number[]; // triangle ids into the build's triangle store
  part: number; level: number;
  error: number; lod: Sphere; group: number; // the group that made it (-1 at level 0)
  parentError: number; parentLod: Sphere; parentGroup: number; // the group that consumed it (-1 for a root)
}
export type Sphere = [number, number, number, number];

/** A growable typed array of floats. */
class Floats {
  a: Float32Array; n = 0;
  constructor(from: Float32Array) { this.a = new Float32Array(Math.max(16, Math.ceil(from.length * 1.25))); this.a.set(from); this.n = from.length; }
  grow(k: number) { if (this.n + k > this.a.length) { const b = new Float32Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a.subarray(0, this.n)); this.a = b; } }
  done() { return this.a.slice(0, this.n); }
}
/** A growable typed array of ints (or doubles), for the triangle and piece stores. */
class Ints {
  a: Int32Array; n = 0;
  constructor(from: ArrayLike<number>, extra = 1.5) { this.a = new Int32Array(Math.max(16, Math.ceil(from.length * extra))); this.a.set(from); this.n = from.length; }
  push(x: number) { if (this.n === this.a.length) { const b = new Int32Array(this.a.length * 2); b.set(this.a); this.a = b; } this.a[this.n++] = x; }
}
class Doubles {
  a: Float64Array; n = 0;
  constructor(size: number) { this.a = new Float64Array(Math.max(16, size)); }
  grow(k: number) { if (this.n + k > this.a.length) { const b = new Float64Array(Math.max(this.a.length * 2, this.n + k)); b.set(this.a); this.a = b; } }
}

export interface Dag { vertices: Float32Array; corners: Uint32Array; clusters: BuiltCluster[]; groups: number; levels: number }

/** PCG hash (Jarzynski and Olano, "Hash Functions for GPU Rendering", JCGT 2020): a piece's fixed random priority. */
function pcg(v: number) {
  const s = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const w = Math.imul(((s >>> ((s >>> 28) + 4)) ^ s) >>> 0, 277803737) >>> 0;
  return ((w >>> 22) ^ w) >>> 0;
}

export function buildDag(solid: SolidPlant): Dag {
  const F = VERTEX_FLOATS, V = new Floats(solid.vertices);
  const T = new Ints(solid.indices), tPart = new Ints(solid.part), tPiece = new Ints(solid.piece);
  const nt0 = solid.indices.length / 3, nv0 = solid.vertices.length / F;
  const px = (v: number, k: number) => V.a[v * F + k];

  // Pieces: centre (area-weighted centroid at level 0), length, scale 1, priority, area. Plus the mean tint of the
  // loose parts' vertices, what the contrast correction pulls toward.
  const np0 = solid.pieces.length / 4, PCS = new Doubles((np0 + 1) * PC * 2);
  PCS.n = np0 * PC;
  let tintSum = 0, tintN = 0;
  {
    const P = PCS.a;
    for (let t = 0; t < nt0; t++) {
      const p = solid.piece[t];
      if (!p) continue;
      const a = solid.indices[t * 3], b = solid.indices[t * 3 + 1], c = solid.indices[t * 3 + 2], ar = areaOf(a, b, c), o = (p - 1) * PC;
      for (let k = 0; k < 3; k++) P[o + k] += ar * (px(a, k) + px(b, k) + px(c, k)) / 3;
      P[o + 6] += ar;
      tintSum += px(a, 13) + px(b, 13) + px(c, 13); tintN += 3;
    }
    for (let p = 0; p < np0; p++) {
      const o = p * PC, ar = P[o + 6];
      if (ar > 0) for (let k = 0; k < 3; k++) P[o + k] /= ar;
      else for (let k = 0; k < 3; k++) P[o + k] = solid.pieces[p * 4 + k];
      P[o + 3] = solid.pieces[p * 4 + 3]; P[o + 4] = 1; P[o + 5] = pcg(p + 1) / 4294967296; P[o + 7] = ar / Math.max(1e-9, P[o + 3]);
    }
  }
  const tintMean = tintN ? tintSum / tintN : 0.5;

  // Morton codes over the plant's box, 10 bits an axis.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < nv0; v++) for (let k = 0; k < 3; k++) { const x = px(v, k); if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
  const spread = (x: number) => { let r = 0; for (let b = 0; b < 10; b++) r |= ((x >> b) & 1) << (3 * b); return r >>> 0; };
  const morton = (x: number, y: number, z: number) => {
    const q = (p: number, k: number) => Math.max(0, Math.min(1023, Math.floor(((p - lo[k]) / Math.max(1e-9, hi[k] - lo[k])) * 1024)));
    return (spread(q(x, 0)) | (spread(q(y, 1)) << 1) | (spread(q(z, 2)) << 2)) >>> 0;
  };
  const isLoose = (part: number) => part !== PART_BARK;
  /** Ids sorted by Morton code (ties by id), packed into doubles so the sort is a plain numeric one. */
  const mortonOrder = (n: number, code: (i: number) => number) => {
    const key = new Float64Array(n);
    for (let i = 0; i < n; i++) key[i] = code(i) * 8388608 + i;
    key.sort();
    const out = new Int32Array(n);
    for (let i = 0; i < n; i++) out[i] = key[i] % 8388608;
    return out;
  };

  // Position classes for the bark (every vertex at one position): the smallest vertex id at that position.
  const cls = new Int32Array(nv0).fill(-1);
  {
    const used: number[] = [];
    for (let t = 0; t < nt0; t++) if (solid.part[t] === PART_BARK) for (let k = 0; k < 3; k++) used.push(solid.indices[t * 3 + k]);
    const vs = Int32Array.from(new Set(used)).sort();
    const ord = Array.from(vs).sort((a, b) => px(a, 0) - px(b, 0) || px(a, 1) - px(b, 1) || px(a, 2) - px(b, 2) || a - b);
    for (let i = 0; i < ord.length; i++) {
      const v = ord[i], u = i ? ord[i - 1] : -1;
      cls[v] = u >= 0 && px(u, 0) === px(v, 0) && px(u, 1) === px(v, 1) && px(u, 2) === px(v, 2) ? cls[u] : v;
    }
  }

  const clusters: BuiltCluster[] = [];
  const NONE: Sphere = [0, 0, 0, 0];
  const make = (tris: number[], part: number, level: number, error: number, lod: Sphere | null, group: number) => {
    clusters.push({ tris, part, level, error, lod: lod ?? sphereOf(tris), group, parentError: Infinity, parentLod: NONE, parentGroup: -1 });
    return clusters.length - 1;
  };
  const sphereOf = (tris: number[]): Sphere => {
    const vs: number[] = [];
    for (const t of tris) vs.push(T.a[t * 3], T.a[t * 3 + 1], T.a[t * 3 + 2]);
    return ritter(vs, px);
  };

  // Level 0: each part's triangles in Morton order (loose pieces whole, by their centres), cut into clusters.
  const partsSet = new Set<number>();
  for (let t = 0; t < nt0; t++) partsSet.add(solid.part[t]);
  const parts = [...partsSet].sort((a, b) => a - b);
  let frontier: number[] = [];
  for (const p of parts) {
    const tris: number[] = [];
    for (let t = 0; t < nt0; t++) if (solid.part[t] === p) tris.push(t);
    if (!isLoose(p)) {
      const ord = mortonOrder(tris.length, (i) => { const t = tris[i]; return morton(...centroid(t)); });
      for (let i = 0; i < ord.length; i += MAX_TRIANGLES) frontier.push(make(Array.from(ord.subarray(i, Math.min(ord.length, i + MAX_TRIANGLES)), (j) => tris[j]), p, 0, 0, null, -1));
    } else {
      const by = byPiece(tris), keys = [...by.keys()];
      const ord = mortonOrder(keys.length, (i) => { const o = (keys[i] - 1) * PC; return keys[i] ? morton(PCS.a[o], PCS.a[o + 1], PCS.a[o + 2]) : 0; });
      let cur: number[] = [];
      for (const i of ord) {
        const l = by.get(keys[i])!;
        if (cur.length + l.length > MAX_TRIANGLES && cur.length) { frontier.push(make(cur, p, 0, 0, null, -1)); cur = []; }
        for (const t of l) { cur.push(t); if (cur.length === MAX_TRIANGLES) { frontier.push(make(cur, p, 0, 0, null, -1)); cur = []; } }
      }
      if (cur.length) frontier.push(make(cur, p, 0, 0, null, -1));
    }
  }

  const roots: number[] = [];
  const stall = new Map<number, number>();
  let groups = 0, level = 0;
  while (frontier.length) {
    const next: number[] = [];
    const groupsOf: number[][] = [];
    for (const p of parts) {
      const mine = frontier.filter((c) => clusters[c].part === p);
      if (!mine.length) continue;
      if (mine.length === 1) { roots.push(mine[0]); continue; }
      groupsOf.push(...(isLoose(p) ? groupLoose(mine) : groupBark(mine)));
    }
    const { locked, shared } = barkLocks(groupsOf, roots);
    const progress = new Map<number, boolean>(), deferred: number[] = [];
    for (const g of groupsOf) {
      const part = clusters[g[0]].part, tris: number[] = [];
      for (const c of g) for (const t of clusters[c].tris) tris.push(t);
      let errBase = 0;
      for (const c of g) errBase = Math.max(errBase, clusters[c].error);
      const target = Math.floor(tris.length / 2);
      const res = isLoose(part) ? thinPieces(tris, target, errBase) : simplifyBark(tris, target, locked, shared, errBase);
      if (!res.tris.length || res.tris.length > 0.85 * tris.length) { deferred.push(...g); continue; }
      progress.set(part, true);
      // (monotonic: at least every child's error, and a little more, so a parent never ties a child)
      let err = res.error, lod: Sphere = [...clusters[g[0]].lod] as Sphere;
      for (const c of g) { err = Math.max(err, clusters[c].error); lod = enclose(lod, clusters[c].lod); }
      err = err * (1 + 1e-6) + 1e-7;
      const gid = groups++;
      for (const c of g) { clusters[c].parentError = err; clusters[c].parentLod = lod; clusters[c].parentGroup = gid; }
      for (const l of bisect(res.tris, part)) next.push(make(l, part, level + 1, err, lod, gid));
    }
    // (a part none of whose groups simplified this level tries once more with new groups; then its clusters are roots)
    for (const c of deferred) {
      const p = clusters[c].part;
      if (progress.get(p)) { next.push(c); continue; }
      const s = (stall.get(p) ?? 0);
      if (s >= 1) roots.push(c); else next.push(c);
    }
    for (const p of parts) stall.set(p, progress.get(p) ? 0 : (stall.get(p) ?? 0) + 1);
    frontier = next;
    level++;
  }
  return { vertices: V.done(), corners: Uint32Array.from(T.a.subarray(0, T.n)), clusters, groups, levels: level };

  function centroid(t: number): [number, number, number] {
    const a = T.a[t * 3], b = T.a[t * 3 + 1], c = T.a[t * 3 + 2];
    return [(px(a, 0) + px(b, 0) + px(c, 0)) / 3, (px(a, 1) + px(b, 1) + px(c, 1)) / 3, (px(a, 2) + px(b, 2) + px(c, 2)) / 3];
  }
  function areaOf(a: number, b: number, c: number) {
    const ux = px(b, 0) - px(a, 0), uy = px(b, 1) - px(a, 1), uz = px(b, 2) - px(a, 2), vx = px(c, 0) - px(a, 0), vy = px(c, 1) - px(a, 1), vz = px(c, 2) - px(a, 2);
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  function byPiece(tris: number[]) {
    const by = new Map<number, number[]>();
    for (const t of tris) { const p = tPiece.a[t]; let l = by.get(p); if (!l) by.set(p, (l = [])); l.push(t); }
    return by;
  }

  /** Loose clusters in groups of GROUP, consecutive in Morton order of their lod spheres (a last group of one joins
   * the one before it). */
  function groupLoose(mine: number[]): number[][] {
    const ord = mortonOrder(mine.length, (i) => { const s = clusters[mine[i]].lod; return morton(s[0], s[1], s[2]); });
    const out: number[][] = [];
    for (let i = 0; i < ord.length; i += GROUP) {
      const g = Array.from(ord.subarray(i, i + GROUP), (j) => mine[j]);
      if (g.length === 1 && out.length) out[out.length - 1].push(g[0]); else out.push(g);
    }
    return out;
  }

  /** Bark clusters in groups of GROUP by shared boundary (see the top of the file, 3). */
  function groupBark(mine: number[]): number[][] {
    const n = mine.length, users = new Map<number, number[]>();
    mine.forEach((c, i) => {
      const seen = new Set<number>();
      for (const t of clusters[c].tris) for (let k = 0; k < 3; k++) seen.add(cls[T.a[t * 3 + k]]);
      for (const k of seen) { let l = users.get(k); if (!l) users.set(k, (l = [])); l.push(i); }
    });
    const adj: Map<number, number>[] = Array.from({ length: n }, () => new Map());
    for (const l of users.values()) if (l.length > 1) for (const a of l) for (const b of l) if (a !== b) adj[a].set(b, (adj[a].get(b) ?? 0) + 1);
    const ord = mortonOrder(n, (i) => { const s = clusters[mine[i]].lod; return morton(s[0], s[1], s[2]); });
    const taken = new Uint8Array(n), out: number[][] = [];
    for (const seed of ord) {
      if (taken[seed]) continue;
      const g = [seed]; taken[seed] = 1;
      while (g.length < GROUP) {
        const score = new Map<number, number>();
        for (const a of g) for (const [b, w] of adj[a]) if (!taken[b]) score.set(b, (score.get(b) ?? 0) + w);
        let best = -1, bw = 0;
        for (const [b, w] of score) if (w > bw || (w === bw && b < best)) { best = b; bw = w; }
        if (best < 0) {
          // (nothing touches the group: the nearest ungrouped cluster, by its lod sphere's centre)
          const s = clusters[mine[seed]].lod;
          let bd = Infinity;
          for (let b = 0; b < n; b++) if (!taken[b]) { const q = clusters[mine[b]].lod, d = (q[0] - s[0]) ** 2 + (q[1] - s[1]) ** 2 + (q[2] - s[2]) ** 2; if (d < bd) { bd = d; best = b; } }
        }
        if (best < 0) break;
        g.push(best); taken[best] = 1;
      }
      out.push(g.map((i) => mine[i]));
    }
    return out;
  }

  /** The bark classes to lock at this level: `shared`, used by two groups (or a group and a root); `locked`, those
   * and the classes on an open edge. Typed by class id (a class id is a vertex id). */
  function barkLocks(groupsOf: number[][], rootList: number[]) {
    const owner = new Int32Array(nv0).fill(-1), shared = new Uint8Array(nv0), edges = new Map<number, number>();
    const visit = (c: number, id: number) => {
      if (clusters[c].part !== PART_BARK) return;
      for (const t of clusters[c].tris) {
        const a = cls[T.a[t * 3]], b = cls[T.a[t * 3 + 1]], d = cls[T.a[t * 3 + 2]];
        for (const k of [a, b, d]) { const o = owner[k]; if (o === -1) owner[k] = id; else if (o !== id) shared[k] = 1; }
        for (const [x, y] of [[a, b], [b, d], [d, a]]) { const key = Math.min(x, y) * nv0 + Math.max(x, y); edges.set(key, (edges.get(key) ?? 0) + 1); }
      }
    };
    groupsOf.forEach((g, i) => g.forEach((c) => visit(c, i)));
    rootList.forEach((c, i) => visit(c, groupsOf.length + i));
    const locked = shared.slice();
    for (const [key, n] of edges) if (n === 1) { locked[Math.floor(key / nv0)] = 1; locked[key % nv0] = 1; }
    return { locked, shared };
  }

  /** A group's result split into clusters of at most MAX_TRIANGLES by recursive median bisection along the longest
   * axis of the centres (triangles' for bark, pieces' for loose parts, kept whole). */
  function bisect(tris: number[], part: number): number[][] {
    const items: { c: [number, number, number]; tris: number[] }[] = [];
    if (isLoose(part)) for (const [p, l] of byPiece(tris)) { const o = (p - 1) * PC; items.push({ c: p ? [PCS.a[o], PCS.a[o + 1], PCS.a[o + 2]] : centroid(l[0]), tris: l }); }
    else for (const t of tris) items.push({ c: centroid(t), tris: [t] });
    const out: number[][] = [];
    const rec = (list: typeof items) => {
      const total = list.reduce((s, x) => s + x.tris.length, 0);
      if (total <= MAX_TRIANGLES || list.length === 1) {
        const all = list.flatMap((x) => x.tris);
        for (let i = 0; i < all.length; i += MAX_TRIANGLES) out.push(all.slice(i, i + MAX_TRIANGLES));
        return;
      }
      const l = [Infinity, Infinity, Infinity], h = [-Infinity, -Infinity, -Infinity];
      for (const x of list) for (let k = 0; k < 3; k++) { l[k] = Math.min(l[k], x.c[k]); h[k] = Math.max(h[k], x.c[k]); }
      const ax = h[0] - l[0] >= h[1] - l[1] && h[0] - l[0] >= h[2] - l[2] ? 0 : h[1] - l[1] >= h[2] - l[2] ? 1 : 2;
      const sorted = list.map((x, i) => ({ x, i })).sort((a, b) => a.x.c[ax] - b.x.c[ax] || a.i - b.i).map((e) => e.x);
      // (the left side takes whole clusters' worth, so the clusters come out full)
      const want = Math.ceil(Math.ceil(total / MAX_TRIANGLES) / 2) * MAX_TRIANGLES;
      let k = 0, s = 0;
      while (k < sorted.length - 1 && s + sorted[k].tris.length <= want) s += sorted[k++].tris.length;
      if (k === 0) k = 1;
      rec(sorted.slice(0, k)); rec(sorted.slice(k));
    };
    rec(items);
    return out;
  }

  /** Appends a triangle to the store (its part and piece from `like`), returning its id. */
  function addTri(a: number, b: number, c: number, part: number, piece: number) {
    T.push(a); T.push(b); T.push(c); tPart.push(part); tPiece.push(piece);
    return tPart.n - 1;
  }

  /** Bark: drop thin pieces and collapse by quadrics to `target` (see the top of the file, 4 and 5). */
  function simplifyBark(tris: number[], target: number, locked: Uint8Array, shared: Uint8Array, errBase: number): { tris: number[]; error: number } {
    const n = tris.length;
    // (bark pieces in this group by union-find on classes: their triangle counts, areas, lengths and whether they lie
    // wholly inside the group)
    const up = new Map<number, number>();
    const find = (x: number) => { let r = x; while (up.get(r)! !== r) r = up.get(r)!; let y = x; while (y !== r) { const z = up.get(y)!; up.set(y, r); y = z; } return r; };
    for (const t of tris) for (let k = 0; k < 3; k++) { const c = cls[T.a[t * 3 + k]]; if (!up.has(c)) up.set(c, c); }
    for (const t of tris) { const a = find(cls[T.a[t * 3]]); up.set(find(cls[T.a[t * 3 + 1]]), a); up.set(find(cls[T.a[t * 3 + 2]]), find(a)); }
    const compOf = new Int32Array(n), compId = new Map<number, number>();
    const cTris: number[] = [], cArea: number[] = [], cLo: number[][] = [], cHi: number[][] = [], cInside: boolean[] = [];
    tris.forEach((t, i) => {
      const r = find(cls[T.a[t * 3]]);
      let c = compId.get(r);
      if (c === undefined) { c = cTris.length; compId.set(r, c); cTris.push(0); cArea.push(0); cLo.push([Infinity, Infinity, Infinity]); cHi.push([-Infinity, -Infinity, -Infinity]); cInside.push(true); }
      compOf[i] = c; cTris[c]++; cArea[c] += areaOf(T.a[t * 3], T.a[t * 3 + 1], T.a[t * 3 + 2]);
      for (let k = 0; k < 3; k++) {
        const v = T.a[t * 3 + k];
        if (shared[cls[v]]) cInside[c] = false;
        for (let j = 0; j < 3; j++) { cLo[c][j] = Math.min(cLo[c][j], px(v, j)); cHi[c][j] = Math.max(cHi[c][j], px(v, j)); }
      }
    });
    const nc = cTris.length, radius = new Float64Array(nc);
    let biggest = 0;
    for (let c = 0; c < nc; c++) {
      const len = Math.max(1e-6, Math.hypot(cHi[c][0] - cLo[c][0], cHi[c][1] - cLo[c][1], cHi[c][2] - cLo[c][2]));
      radius[c] = cArea[c] / (2 * Math.PI * len);
      if (cTris[c] > cTris[biggest] || (cTris[c] === cTris[biggest] && radius[c] > radius[biggest])) biggest = c;
    }
    const removable = [...Array(nc).keys()].filter((c) => cInside[c] && c !== biggest).sort((a, b) => radius[a] - radius[b] || a - b);
    const gone = new Uint8Array(nc);
    let count = n, rGone = 0, ri = 0;
    const drop = (c: number) => { gone[c] = 1; count -= cTris[c]; rGone = Math.max(rGone, radius[c]); };
    // (free: pieces no thicker than the error already carried)
    while (ri < removable.length && radius[removable[ri]] <= errBase) drop(removable[ri++]);
    // (the radius dropping alone would need to reach the target: QEM is capped there first)
    let cap = Infinity, c2 = count;
    for (let j = ri; j < removable.length && c2 > target; j++) { c2 -= cTris[removable[j]]; if (c2 <= target) cap = radius[removable[j]]; }
    let cur = tris.filter((_, i) => !gone[compOf[i]]);
    let qe = 0;
    if (count > target) {
      const r = collapse(cur, target, locked, cap);
      qe = r.error; cur = r.tris; count = cur.length;
    }
    if (count > target) {
      // (pieces dropped thinnest first; triangles keep their piece through the collapse by their classes)
      const pieceOf = (t: number) => compId.get(find(cls[T.a[t * 3]]))!;
      const left = new Int32Array(nc);
      for (const t of cur) left[pieceOf(t)]++;
      for (; ri < removable.length && count > target; ri++) { const c = removable[ri]; if (left[c]) { gone[c] = 1; count -= left[c]; rGone = Math.max(rGone, radius[c]); } }
      cur = cur.filter((t) => !gone[pieceOf(t)]);
    }
    if (count > target) { const r = collapse(cur, target, locked, Infinity); qe = Math.max(qe, r.error); cur = r.tris; }
    return { tris: cur, error: Math.max(errBase + qe, rGone) };
  }

  /** Half-edge collapse of position classes by area-weighted quadrics (see the top of the file, 4) of the triangles
   * `tris` to `target`, no collapse costing more than maxErr metres. Returns the surviving triangles (changed ones
   * appended to the store) and the largest error. */
  function collapse(tris: number[], target: number, locked: Uint8Array, maxErr: number): { tris: number[]; error: number } {
    const n = tris.length, C = new Int32Array(n * 3), alive = new Uint8Array(n).fill(1), changed = new Uint8Array(n);
    // (local class numbers 0..m-1)
    const local = new Map<number, number>(), rep: number[] = [];
    const K = new Int32Array(n * 3);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
      const v = T.a[tris[i] * 3 + k], c = cls[v];
      let l = local.get(c); if (l === undefined) { l = rep.length; local.set(c, l); rep.push(c); }
      C[i * 3 + k] = v; K[i * 3 + k] = l;
    }
    const m = rep.length, Q = new Float64Array(m * 10), W = new Float64Array(m), lockL = new Uint8Array(m), pos = new Float64Array(m * 3);
    for (let l = 0; l < m; l++) { lockL[l] = locked[rep[l]]; for (let k = 0; k < 3; k++) pos[l * 3 + k] = px(rep[l], k); }
    const inc: number[][] = Array.from({ length: m }, () => []);
    const fn = new Float64Array(3);
    const faceN = (i: number, sub = -1, to = -1) => {
      const a = K[i * 3] === sub ? to : K[i * 3], b = K[i * 3 + 1] === sub ? to : K[i * 3 + 1], c = K[i * 3 + 2] === sub ? to : K[i * 3 + 2];
      const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2];
      const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2];
      fn[0] = uy * vz - uz * vy; fn[1] = uz * vx - ux * vz; fn[2] = ux * vy - uy * vx;
      return fn;
    };
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) inc[K[i * 3 + k]].push(i);
      const f = faceN(i), l = Math.hypot(f[0], f[1], f[2]);
      if (l < 1e-20) continue;
      const a = K[i * 3], nx = f[0] / l, ny = f[1] / l, nz = f[2] / l, d = -(nx * pos[a * 3] + ny * pos[a * 3 + 1] + nz * pos[a * 3 + 2]), w = l / 2;
      for (let k = 0; k < 3; k++) {
        const q = K[i * 3 + k] * 10;
        Q[q] += w * nx * nx; Q[q + 1] += w * nx * ny; Q[q + 2] += w * nx * nz; Q[q + 3] += w * nx * d; Q[q + 4] += w * ny * ny;
        Q[q + 5] += w * ny * nz; Q[q + 6] += w * ny * d; Q[q + 7] += w * nz * nz; Q[q + 8] += w * nz * d; Q[q + 9] += w * d * d;
        W[K[i * 3 + k]] += w;
      }
    }
    const cost = (u: number, v: number) => {
      const a = u * 10, b = v * 10, x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      const q = (k: number) => Q[a + k] + Q[b + k];
      const e = q(0) * x * x + 2 * q(1) * x * y + 2 * q(2) * x * z + 2 * q(3) * x + q(4) * y * y + 2 * q(5) * y * z + 2 * q(6) * y + q(7) * z * z + 2 * q(8) * z + q(9);
      return Math.max(0, e) / Math.max(1e-30, W[u] + W[v]);
    };
    let count = n, worst = 0;
    const stamp = new Int32Array(m).fill(-1), mark = new Int32Array(m).fill(-1);
    let markId = 0;
    for (let pass = 0; pass < 48 && count > target; pass++) {
      const cu: number[] = [], cv: number[] = [], cc: number[] = [];
      for (let i = 0; i < n; i++) if (alive[i]) for (let k = 0; k < 3; k++) {
        const a = K[i * 3 + k], b = K[i * 3 + (k + 1) % 3];
        if (!lockL[a]) { cu.push(a); cv.push(b); cc.push(cost(a, b)); }
        if (!lockL[b]) { cu.push(b); cv.push(a); cc.push(cost(b, a)); }
      }
      const ord = Int32Array.from(cc.keys()).sort((x, y) => cc[x] - cc[y] || cu[x] - cu[y] || cv[x] - cv[y]);
      let done = 0;
      for (const j of ord) {
        if (count <= target) break;
        const u = cu[j], v = cv[j], c = cc[j];
        if (Math.sqrt(c) > maxErr) break;
        if (stamp[u] === pass || stamp[v] === pass) continue;
        const tu = inc[u].filter((i) => alive[i]);
        inc[u] = tu;
        const shared: number[] = [], other: number[] = [];
        for (const i of tu) (K[i * 3] === v || K[i * 3 + 1] === v || K[i * 3 + 2] === v ? shared : other).push(i);
        if (!shared.length) continue;
        // (link condition, on classes)
        markId++;
        for (const i of tu) for (let k = 0; k < 3; k++) mark[K[i * 3 + k]] = markId;
        let common = 0;
        const seen = new Set<number>();
        for (const i of inc[v]) if (alive[i]) for (let k = 0; k < 3; k++) { const w = K[i * 3 + k]; if (w !== u && w !== v && mark[w] === markId && !seen.has(w)) { seen.add(w); common++; } }
        if (common !== shared.length) continue;
        // (each copy of u has its partner copy of v: the one it shares an edge with)
        const pairs = new Map<number, number>();
        for (const i of shared) {
          let cuv = -1, cvv = -1;
          for (let k = 0; k < 3; k++) { if (K[i * 3 + k] === u) cuv = C[i * 3 + k]; if (K[i * 3 + k] === v) cvv = C[i * 3 + k]; }
          const had = pairs.get(cuv);
          if (had !== undefined && had !== cvv) { pairs.set(cuv, -1); } else pairs.set(cuv, cvv);
        }
        let ok = true;
        for (const i of other) {
          const k = K[i * 3] === u ? 0 : K[i * 3 + 1] === u ? 1 : 2, to = pairs.get(C[i * 3 + k]);
          if (to === undefined || to < 0) { ok = false; break; }
          // (no fold-over: every moved triangle keeps its facing)
          const b0 = faceN(i), bx = b0[0], by = b0[1], bz = b0[2], a0 = faceN(i, u, v);
          const bl = Math.hypot(bx, by, bz), al = Math.hypot(a0[0], a0[1], a0[2]);
          if (al < 1e-14 || bx * a0[0] + by * a0[1] + bz * a0[2] < 0.2 * bl * al) { ok = false; break; }
        }
        if (!ok) continue;
        for (const i of shared) { alive[i] = 0; count--; }
        for (const i of other) {
          for (let k = 0; k < 3; k++) if (K[i * 3 + k] === u) { C[i * 3 + k] = pairs.get(C[i * 3 + k])!; K[i * 3 + k] = v; }
          changed[i] = 1; inc[v].push(i);
        }
        inc[u] = [];
        for (let k = 0; k < 10; k++) Q[v * 10 + k] += Q[u * 10 + k];
        W[v] += W[u];
        stamp[u] = pass; stamp[v] = pass;
        for (const i of tu) for (let k = 0; k < 3; k++) stamp[K[i * 3 + k]] = pass;
        worst = Math.max(worst, Math.sqrt(c));
        done++;
      }
      if (!done) break;
    }
    const out: number[] = [];
    for (let i = 0; i < n; i++) if (alive[i]) {
      if (K[i * 3] === K[i * 3 + 1] || K[i * 3 + 1] === K[i * 3 + 2] || K[i * 3] === K[i * 3 + 2]) continue;
      out.push(changed[i] ? addTri(C[i * 3], C[i * 3 + 1], C[i * 3 + 2], tPart.a[tris[i]], tPiece.a[tris[i]]) : tris[i]);
    }
    return { tris: out, error: worst };
  }

  /** Loose pieces to `target` triangles: kites, then removal in random priority order with the survivors enlarged
   * (see the top of the file, 6). */
  function thinPieces(tris: number[], target: number, errBase: number): { tris: number[]; error: number } {
    const by = byPiece(tris);
    let error = errBase, count = tris.length;
    const cur = new Map<number, number[]>();
    for (const [p, l] of by) {
      if (!p || l.length <= 2 || count <= target) { cur.set(p, l); continue; }
      const k = kite(p, l);
      cur.set(p, k.tris); count += k.tris.length - l.length; error = Math.max(error, k.error);
    }
    if (count <= target) return { tris: [...cur.values()].flat(), error };
    const P = PCS.a;
    const order = [...cur.keys()].sort((a, b) => (a && b ? P[(b - 1) * PC + 5] - P[(a - 1) * PC + 5] : a ? -1 : b ? 1 : 0) || a - b);
    let keep = 0, kept = 0;
    while (keep < order.length && (keep === 0 || kept + cur.get(order[keep])!.length <= target)) kept += cur.get(order[keep++])!.length;
    // (the stand-in size: half the length of a piece, or half the width of a thin one; the largest removed or made)
    const size = (o: number) => { const A = PCS.a; return 0.5 * (A[o + 7] < THIN * A[o + 3] ? A[o + 7] : A[o + 3]); };
    let rep = 0, area = 0, sizeMax = 0;
    for (const p of order) if (p) rep += P[(p - 1) * PC + 6];
    for (let i = 0; i < keep; i++) { const p = order[i]; if (p) for (const t of cur.get(p)!) area += areaOf(T.a[t * 3], T.a[t * 3 + 1], T.a[t * 3 + 2]); }
    for (let i = keep; i < order.length; i++) { const p = order[i]; if (p) sizeMax = Math.max(sizeMax, size((p - 1) * PC)); }
    const s2 = area > 1e-20 ? rep / area : 1;
    const out: number[] = [];
    for (let i = 0; i < keep; i++) {
      const p = order[i], l = cur.get(p)!;
      if (!p || s2 <= 1 + 1e-6) { out.push(...l); if (p) sizeMax = Math.max(sizeMax, size((p - 1) * PC)); continue; }
      // (the enlarged copy: new vertices, tint pulled toward the mean; a new piece. A thin piece is first widened
      // about its own axis (stalk end to tip), up to THIN of its length; what area is still owed, by scaling the
      // whole piece about its centre)
      const o = (p - 1) * PC, cx = P[o], cy = P[o + 1], cz = P[o + 2], len = P[o + 3], wid = P[o + 7];
      const sw = wid < THIN * len ? Math.min(s2, (THIN * len) / Math.max(1e-9, wid)) : 1, su = Math.sqrt(s2 / sw), sc = Math.sqrt(s2);
      let ax = 0, ay = 0, az = 0, dx = 0, dy = 1, dz = 0;
      if (sw > 1) {
        // (the axis: from the vertices at the piece's stalk end (leaf along 0) to its tip (along 1))
        let b = -1, t2 = -1;
        for (const t of l) for (let k = 0; k < 3; k++) { const v = T.a[t * 3 + k]; if (b < 0 || px(v, 15) < px(b, 15)) b = v; if (t2 < 0 || px(v, 15) > px(t2, 15)) t2 = v; }
        let bx = 0, by = 0, bz = 0, nb = 0;
        for (const t of l) for (let k = 0; k < 3; k++) { const v = T.a[t * 3 + k]; if (px(v, 15) === px(b, 15)) { bx += px(v, 0); by += px(v, 1); bz += px(v, 2); nb++; } }
        ax = bx / nb; ay = by / nb; az = bz / nb;
        dx = px(t2, 0) - ax; dy = px(t2, 1) - ay; dz = px(t2, 2) - az;
        const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
      }
      PCS.grow(PC);
      const Q = PCS.a, no = PCS.n;
      Q[no] = cx; Q[no + 1] = cy; Q[no + 2] = cz; Q[no + 3] = len * su; Q[no + 4] = Q[o + 4] * sc; Q[no + 5] = Q[o + 5]; Q[no + 6] = 0; Q[no + 7] = wid * sw * su;
      PCS.n += PC;
      const np = PCS.n / PC;
      sizeMax = Math.max(sizeMax, size(no));
      const map = new Map<number, number>();
      let a2 = 0;
      for (const t of l) {
        const nc = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          const v = T.a[t * 3 + k];
          let w = map.get(v);
          if (w === undefined) {
            V.grow(F);
            w = V.n / F;
            V.a.copyWithin(V.n, v * F, v * F + F);
            const b = V.n;
            let x = V.a[b], y = V.a[b + 1], z = V.a[b + 2];
            if (sw > 1) {
              const along = (x - ax) * dx + (y - ay) * dy + (z - az) * dz, qx = ax + dx * along, qy = ay + dy * along, qz = az + dz * along;
              x = qx + (x - qx) * sw; y = qy + (y - qy) * sw; z = qz + (z - qz) * sw;
            }
            V.a[b] = cx + (x - cx) * su; V.a[b + 1] = cy + (y - cy) * su; V.a[b + 2] = cz + (z - cz) * su;
            V.a[b + 13] = tintMean + (V.a[b + 13] - tintMean) / sc;
            V.n += F; map.set(v, w);
          }
          nc[k] = w;
        }
        out.push(addTri(nc[0], nc[1], nc[2], tPart.a[t], np));
        a2 += areaOf(nc[0], nc[1], nc[2]);
      }
      PCS.a[no + 6] = a2;
    }
    return { tris: out, error: Math.max(error, sizeMax) };
  }

  /** A piece's kite: 2 triangles on four of its own vertices (the one nearest its stalk end, the farthest from that,
   * the farthest either side of the line between), facing as the piece faces; its error the farthest any of its
   * vertices lies from the kite (closest point on a triangle: Ericson, "Real-Time Collision Detection", 2005, 5.1.5). */
  function kite(p: number, l: number[]): { tris: number[]; error: number } {
    const vs = [...new Set(l.flatMap((t) => [T.a[t * 3], T.a[t * 3 + 1], T.a[t * 3 + 2]]))];
    const nrm = [0, 0, 0];
    for (const t of l) {
      const a = T.a[t * 3], b = T.a[t * 3 + 1], c = T.a[t * 3 + 2];
      const u = [px(b, 0) - px(a, 0), px(b, 1) - px(a, 1), px(b, 2) - px(a, 2)], w = [px(c, 0) - px(a, 0), px(c, 1) - px(a, 1), px(c, 2) - px(a, 2)];
      nrm[0] += u[1] * w[2] - u[2] * w[1]; nrm[1] += u[2] * w[0] - u[0] * w[2]; nrm[2] += u[0] * w[1] - u[1] * w[0];
    }
    const at = (v: number): V3 => [px(v, 0), px(v, 1), px(v, 2)];
    // (the stalk end: the vertex at leaf along 0 and across 0 if the piece carries them, else the lowest)
    let base = vs[0];
    for (const v of vs) { const a = px(v, 15) + Math.abs(px(v, 14)), b = px(base, 15) + Math.abs(px(base, 14)); if (a < b || (a === b && px(v, 1) < px(base, 1))) base = v; }
    let tip = base, td = -1;
    for (const v of vs) { const d = dist2(at(v), at(base)); if (d > td) { td = d; tip = v; } }
    const B = at(base), ax = sub3(at(tip), B), side = cross3(nrm as V3, ax);
    let left = -1, right = -1, lmin = 0, rmax = 0;
    for (const v of vs) { const d = dot3(sub3(at(v), B), side); if (d > rmax) { rmax = d; right = v; } if (d < lmin) { lmin = d; left = v; } }
    const out: number[][] = [];
    const face = (a: number, b: number, c: number) => {
      const f = cross3(sub3(at(b), at(a)), sub3(at(c), at(a)));
      out.push(dot3(f, nrm as V3) >= 0 ? [a, b, c] : [a, c, b]);
    };
    if (right >= 0) face(base, right, tip);
    if (left >= 0) face(base, tip, left);
    if (!out.length) return { tris: l, error: 0 };
    let err = 0;
    for (const v of vs) {
      let d = Infinity;
      for (const [a, b, c] of out) d = Math.min(d, Math.sqrt(dist2(at(v), closestOnTriangle(at(v), at(a), at(b), at(c)))));
      err = Math.max(err, d);
    }
    const part = tPart.a[l[0]];
    return { tris: out.map(([a, b, c]) => addTri(a, b, c, part, p)), error: err };
  }
}

// ---- instanced leaves (records) ----
//
// The same hierarchy for leaves given as records (cluster-solid.ts LeafRecords: one small mesh a leaf shape and a
// record placing each leaf), so no leaf triangle is stored. A record cluster is a contiguous run of records drawn
// with one template (full or kite); its triangles are its records times the template's.
//   Level 0: the records in Morton order of their anchors, as many a cluster as fit in 128 triangles (5 oak leaves
//     of 22; 128 needles of 1).
//   Level 1 (not for needles): runs of level-0 clusters drawn as kites, the SAME records (no copy), as many as fit
//     (64 kites); error the kite's (template units) times the largest record's metres along.
//   Then thinning, Cook, Halstead, Planck and Ryu 2007, as for triangle leaves (see 6 at the top): groups of 4
//     consecutive clusters (their records contiguous), the half with the highest fixed priority kept (survivors nest),
//     enlarged to keep the group's leaf area (needles widened about their axis first, up to THIN of their length),
//     their tint pulled toward the mean by 1 / scale; the enlarged copies are new records, appended in group order,
//     so the next level's clusters are again contiguous runs. Error: the length (the width for needles) of the
//     largest stand-in made or record removed over LEAF_PX_PER_CUT (or the build's leafPx), at least the children's. When the levels would pass `maxLevels`,
//     a group keeps a quarter instead.
// Spheres: a record's is its template's sphere (centre along, radius) in its own size; a cluster's encloses its
// records'; a group's lod sphere encloses its children's.

/** One cluster of records as built. */
export interface RecordCluster {
  first: number; count: number; kind: 0 | 1; level: number; error: number; lod: Sphere; bounds: Sphere; group: number;
  parentError: number; parentLod: Sphere; parentGroup: number;
}

/** Inner leaves (cluster-inner.ts, T-1139): per record of L.records (level 0), 1 when hidden from outside the crown;
 * from level `from` on, thinning drops the hidden records without enlarging the kept ones for them. */
export interface InnerDrop { hidden: Uint8Array; from: number }

export function buildRecordDag(L: LeafRecords, tris: [number, number], groupBase: number, levelBase = 0, maxLevels = 16, thinScale = 1, leafPx = LEAF_PX_PER_CUT, inner?: InnerDrop): { records: Float32Array; clusters: RecordCluster[]; groups: number; levels: number; source: Int32Array } {
  const R = REC_FLOATS, n0 = L.records.length / R;
  // (Morton order of the anchors)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n0; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], L.records[i * R + k]); hi[k] = Math.max(hi[k], L.records[i * R + k]); }
  const spread = (x: number) => { let r = 0; for (let b = 0; b < 10; b++) r |= ((x >> b) & 1) << (3 * b); return r >>> 0; };
  const q = (p: number, k: number) => Math.max(0, Math.min(1023, Math.floor(((p - lo[k]) / Math.max(1e-9, hi[k] - lo[k])) * 1024)));
  const key = new Float64Array(n0);
  for (let i = 0; i < n0; i++) { const o = i * R; key[i] = ((spread(q(L.records[o], 0)) | (spread(q(L.records[o + 1], 1)) << 1) | (spread(q(L.records[o + 2], 2)) << 2)) >>> 0) * 8388608 + i; }
  key.sort();
  let cap = Math.max(16, n0 * 2.2) * R;
  let rec = new Float32Array(cap);
  let prio = new Float64Array(cap / R);
  // (each record's level-0 record, so a thinned copy knows which leaf it stands for: its hidden flag, and a measure)
  let src = new Int32Array(cap / R);
  let tintSum = 0;
  for (let j = 0; j < n0; j++) { const i = key[j] % 8388608; rec.set(L.records.subarray(i * R, i * R + R), j * R); prio[j] = pcg(i + 1) / 4294967296; src[j] = i; tintSum += L.records[i * R + 16]; }
  const tintMean = n0 ? tintSum / n0 : 0.5;
  let nr = n0;
  const grow = (k: number) => {
    if ((nr + k) * R <= cap) return;
    cap = Math.max(cap * 2, (nr + k) * R);
    const a = new Float32Array(cap); a.set(rec); rec = a;
    const b = new Float64Array(cap / R); b.set(prio); prio = b;
    const c = new Int32Array(cap / R); c.set(src); src = c;
  };
  const recSphere = (i: number): Sphere => {
    const o = i * R, s = Math.max(rec[o + 9], rec[o + 10]);
    return [rec[o] + rec[o + 3] * rec[o + 9] * L.centreY, rec[o + 1] + rec[o + 4] * rec[o + 9] * L.centreY, rec[o + 2] + rec[o + 5] * rec[o + 9] * L.centreY, L.radius * s * (1 + 1e-5) + 1e-6];
  };
  const rangeSphere = (a: number, n: number): Sphere => {
    // (Ritter's sweep over the centres, then grown to take in every record's sphere)
    const cs: Sphere[] = [];
    for (let i = a; i < a + n; i++) cs.push(recSphere(i));
    const c = ritter(cs.map((_, i) => i), (v, k) => cs[v][k]);
    let r = c[3];
    for (const s of cs) r = Math.max(r, Math.hypot(s[0] - c[0], s[1] - c[1], s[2] - c[2]) + s[3]);
    return [c[0], c[1], c[2], r * (1 + 1e-6) + 1e-6];
  };
  const clusters: RecordCluster[] = [];
  const NONE: Sphere = [0, 0, 0, 0];
  const make = (first: number, count: number, kind: 0 | 1, level: number, error: number, lod: Sphere | null, group: number) => {
    const b = rangeSphere(first, count);
    clusters.push({ first, count, kind, level, error, lod: lod ?? b, bounds: b, group, parentError: Infinity, parentLod: NONE, parentGroup: -1 });
    return clusters.length - 1;
  };
  const per = (kind: 0 | 1) => Math.max(1, Math.floor(MAX_TRIANGLES / tris[kind]));
  let frontier: number[] = [];
  for (let i = 0; i < n0; i += per(0)) frontier.push(make(i, Math.min(per(0), n0 - i), 0, levelBase, 0, null, -1));
  let groups = 0, level = levelBase;
  const close = (g: number[], err: number, lod: Sphere) => {
    let e = err;
    for (const c of g) { e = Math.max(e, clusters[c].error); lod = enclose(lod, clusters[c].lod); }
    e = e * (1 + 1e-6) + 1e-7;
    const gid = groupBase + groups++;
    for (const c of g) { clusters[c].parentError = e; clusters[c].parentLod = lod; clusters[c].parentGroup = gid; }
    return { e, lod, gid };
  };
  // level 1: kites over the same records
  if (!L.needles && frontier.length > 1) {
    const take = Math.max(1, Math.floor(per(1) / per(0))), next: number[] = [];
    for (let i = 0; i < frontier.length; i += take) {
      const g = frontier.slice(i, i + take), a = clusters[g[0]].first, last = clusters[g[g.length - 1]];
      let big = 0;
      for (let r = a; r < last.first + last.count; r++) big = Math.max(big, rec[r * R + 9]);
      const { e, lod, gid } = close(g, L.kiteError * big, [...clusters[g[0]].lod] as Sphere);
      next.push(make(a, last.first + last.count - a, 1, level + 1, e, lod, gid));
    }
    frontier = next; level++;
  }
  const kind: 0 | 1 = L.needles ? 0 : 1;
  const thin = (o: number) => 2 * rec[o + 10] * (L.width / 2) < THIN * rec[o + 9] * L.length;
  const size = (o: number) => (thin(o) ? rec[o + 10] * L.width : rec[o + 9] * L.length) / leafPx;
  while (frontier.length > 1) {
    const need = Math.ceil(Math.log2(frontier.length)), quarter = need > maxLevels - 1 - (level + 1);
    const gs: number[][] = [];
    for (let i = 0; i < frontier.length; i += GROUP) { const g = frontier.slice(i, i + GROUP); if (g.length === 1 && gs.length) gs[gs.length - 1].push(g[0]); else gs.push(g); }
    const next: number[] = [];
    for (const g of gs) {
      const a = clusters[g[0]].first, last = clusters[g[g.length - 1]], b = last.first + last.count, n = b - a;
      const ord = Array.from({ length: n }, (_, i) => a + i).sort((x, y) => prio[y] - prio[x] || x - y);
      // (inner leaves, from inner.from on: the hidden records are dropped and their area is NOT given to the kept
      // ones (that would spend the saving on larger leaves); the exposed ones are thinned as usual, keeping their own
      // area, so the kept leaves are as large as without the drop and the level holds fewer records. A group with no
      // exposed record keeps its first one, unenlarged.)
      const drop = !!inner && level + 1 >= inner.from;
      const pool = drop ? ord.filter((r) => !inner!.hidden[src[r]]) : ord;
      const keep = drop && !pool.length ? 1 : Math.max(1, Math.floor(pool.length / (quarter ? 4 : 2)));
      const kept = (pool.length ? pool : ord).slice(0, keep).sort((x, y) => x - y);
      let all = 0, mine = 0, err = 0;
      if (drop) { if (pool.length) for (const r of pool) all += rec[r * R + 9] * rec[r * R + 10]; else all = rec[kept[0] * R + 9] * rec[kept[0] * R + 10]; }
      else for (let r = a; r < b; r++) all += rec[r * R + 9] * rec[r * R + 10];
      for (const r of kept) mine += rec[r * R + 9] * rec[r * R + 10];
      if (!drop) for (const r of ord.slice(keep)) err = Math.max(err, size(r * R));
      else { const k = new Set(kept); for (const r of ord) if (!k.has(r)) err = Math.max(err, size(r * R)); }
      const s2 = mine > 1e-30 ? all / mine : 1;
      grow(keep);
      const first = nr;
      for (const r of kept) {
        const o = nr * R;
        rec.copyWithin(o, r * R, r * R + R); prio[nr] = prio[r]; src[nr] = src[r];
        const sw = thin(o) ? Math.min(s2, (THIN * rec[o + 9] * L.length) / Math.max(1e-12, rec[o + 10] * L.width)) : 1, su = Math.sqrt(s2 / sw);
        rec[o + 10] *= sw * su; rec[o + 9] *= su;
        rec[o + 16] = tintMean + (rec[o + 16] - tintMean) / Math.sqrt(s2);
        err = Math.max(err, size(o));
        nr++;
      }
      // (thinScale (SolidOptions.thinError, T-1134): the thinned level's error as a share of the largest leaf's half
      // size; close() still keeps it at least its children's, so the cut stays monotonic)
      const { e, lod, gid } = close(g, err * thinScale, [...clusters[g[0]].lod] as Sphere);
      for (let i = first; i < nr; i += per(kind)) next.push(make(i, Math.min(per(kind), nr - i), kind, level + 1, e, lod, gid));
    }
    frontier = next; level++;
  }
  return { records: rec.slice(0, nr * R), clusters, groups, levels: level + 1 - levelBase, source: src.slice(0, nr) };
}

type V3 = [number, number, number];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist2 = (a: V3, b: V3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const mad = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

/** The closest point to p on triangle abc, by its Voronoi regions (Ericson 2005, 5.1.5). */
function closestOnTriangle(p: V3, a: V3, b: V3, c: V3): V3 {
  const ab = sub3(b, a), ac = sub3(c, a), ap = sub3(p, a);
  const d1 = dot3(ab, ap), d2 = dot3(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub3(p, b), d3 = dot3(ab, bp), d4 = dot3(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return mad(a, ab, d1 / (d1 - d3));
  const cp = sub3(p, c), d5 = dot3(ab, cp), d6 = dot3(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return mad(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return mad(b, sub3(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
  const den = 1 / (va + vb + vc);
  return mad(mad(a, ab, vb * den), ac, vc * den);
}

/** A bounding sphere of the given vertices (Ritter, "An Efficient Bounding Sphere", Graphics Gems, 1990): from the
 * farthest pair found by two sweeps, grown to take in every point outside it. About 5% larger than the least. */
export function ritter(vs: number[], p: (v: number, k: number) => number): Sphere {
  if (!vs.length) return [0, 0, 0, 0];
  const far = (from: number) => { let b = vs[0], bd = -1; for (const v of vs) { const d = (p(v, 0) - p(from, 0)) ** 2 + (p(v, 1) - p(from, 1)) ** 2 + (p(v, 2) - p(from, 2)) ** 2; if (d > bd) { bd = d; b = v; } } return b; };
  const a = far(vs[0]), b = far(a);
  let cx = (p(a, 0) + p(b, 0)) / 2, cy = (p(a, 1) + p(b, 1)) / 2, cz = (p(a, 2) + p(b, 2)) / 2;
  let r = Math.hypot(p(a, 0) - cx, p(a, 1) - cy, p(a, 2) - cz);
  for (const v of vs) {
    const dx = p(v, 0) - cx, dy = p(v, 1) - cy, dz = p(v, 2) - cz, d = Math.hypot(dx, dy, dz);
    if (d > r) { const nr = (r + d) / 2, k = (nr - r) / d; cx += dx * k; cy += dy * k; cz += dz * k; r = nr; }
  }
  // (a hair larger, so float rounding never leaves a vertex outside)
  return [cx, cy, cz, r * (1 + 1e-5) + 1e-6];
}

/** The smallest sphere holding two spheres. */
export function enclose(a: Sphere, b: Sphere): Sphere {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], d = Math.hypot(dx, dy, dz);
  if (d + b[3] <= a[3]) return a;
  if (d + a[3] <= b[3]) return [...b] as Sphere;
  const r = (d + a[3] + b[3]) / 2, k = (r - a[3]) / d;
  return [a[0] + dx * k, a[1] + dy * k, a[2] + dz * k, r * (1 + 1e-6)];
}
