// Solid leaves: a grown tree's or bush's leaf cards replaced by real-triangle leaves (see cluster.ts for the format).
//
// How a card becomes leaves. Every card (a connected piece of the leaves mesh: a flat quad, a folded card of six
// vertices, a needle strip, a tuft quad) shows one cell of the leaf atlas, and its uvs say where each of its corners
// sits on that cell. So the card is read as a map from cell coordinates (x, y in 0..1, the stalk at the bottom centre)
// to the plant: a point is put through the card's triangle that holds it in uv space (or, outside the card, the one it
// is nearest to, extrapolated), and takes that triangle's interpolated position, normal, wind, occlusion and tint.
// Leaf outlines are drawn in the same cell coordinates (cluster-leaf.ts, the painter's own shape system), so:
//   - a card on a single-leaf cell becomes that one leaf, laid exactly where its painted picture was;
//   - a needle card (a narrow strip of the cell) becomes one needle, a thin blade of 2 triangles;
//   - a tufted conifer's card (foliage.tufts: a cluster cell painted as one row of needles along a twig) becomes every
//     needle of that painted row, each one triangle laid exactly on its painted needle (cluster-tuft.ts re-derives
//     the painter's row draw for draw): about 116 needles a card for a spruce, 56 for a pine, 300 for a larch. Above
//     the leaf budget each card keeps a random share of its needles, each widened to keep their area;
//   - a card on a cluster cell (a painted twig of many leaves, or for untufted conifers a spray of needles) becomes k
//     leaves set along the cell's midline, alternately left and right at 35 to 60 degrees and tilted out of the card's
//     plane by up to 30 degrees about the twig. k is the leaves the card stands for (clusterHolds in tree.ts), at most
//     `maxLeavesPerCard` and fewer when the plant would pass `leafTriangles`; when fewer, each is enlarged by
//     sqrt(holds / k) (the covered area kept), at most 4 times, the game tier's cap on enlarged leaves (game.ts,
//     gameFarLeafOptions maxScale). The painted cluster's own leaf layout is NOT re-derived: the leaves are placed by
//     this simpler rule, so a solid oak's twigs do not match its card picture leaf for leaf.
// Each leaf is folded along its midrib (a shallow V, the recipe's foliage.fold, at least 12 degrees) and curled
// (its tip lifted by a tenth of its length), so it is not flat; its normals are the folded surface's own, averaged
// over the leaf (not the card's crown-spread normals), and wound to face the card's front. Leaves are two-sided.
// The bark is carried over as it is; petals and grass blades too (as loose pieces).
import { createRandom } from './random';
import type { MeshData, PlantGeometry } from './geometry';
import { isNeedle, normalise, type Recipe } from './recipe';
import { clusterHolds, clusterLeafLength, hasTufts } from './tree';
import { clusterLeaves, tuftMode, tuftRow, type TuftNeedle } from './cluster-tuft';
import { LEAF_ATLAS_GRID, LEAF_SINGLE_GRID } from './kit';
import { bladeDetail, bladeMesh, bladeMeshes, shapeKind, shapeWidth, solidLeafBlades, type SolidBlade } from './cluster-leaf';
import { leafArrangement } from './tree';

/** Floats a vertex (see cluster.ts): position 3, normal 3, uv 2, wind 4, occlusion, tint, leaf across, leaf along. */
export const VERTEX_FLOATS = 16;
/** Part ids, one per material (cluster.ts: a cluster holds one part only). */
export const PART_BARK = 0, PART_LEAVES = 1, PART_PETALS = 2, PART_BLADES = 3;

/** The default leaf budget (triangles) and most leaves a cluster card becomes. Raised from 600,000 and 8 (T-1124) now
 * that the hierarchy thins all the way down: the finest level is only drawn close. */
export const DEFAULT_LEAF_TRIANGLES = 1500000, DEFAULT_LEAVES_PER_CARD = 32;

export interface SolidOptions {
  /** Aim for at most this many leaf triangles (default DEFAULT_LEAF_TRIANGLES): cluster cards get fewer, larger
   * leaves above it, and tufted conifers' cards fewer, wider needles. */
  leafTriangles?: number;
  /** The most leaves a cluster card becomes (default DEFAULT_LEAVES_PER_CARD; INSTANCED_LEAVES_PER_CARD instanced). */
  maxLeavesPerCard?: number;
  /** Leaves as instanced records (see LeafRecords) instead of triangles: every leaf a card stands for, at life size,
   * and every needle of a tuft; `leafTriangles` is then not applied. Default false (the triangle leaves). */
  instanced?: boolean;
  /** Instanced leaves: the error of a thinned level (Cook et al. 2007's fewer, larger leaves) as a share of the
   * largest leaf half-size it drops or enlarges (default 1); and the kite's least error as a share of the leaf's
   * length (default 0.25: forest5's floor). Both for measuring the cut against the picture (T-1134). */
  thinError?: number; kiteFloor?: number;
  /** Instanced leaves (T-1137): how long, in pixels per pixel of the renderer's cut, a thinned (enlarged) leaf may be
   * drawn. A thinned level's error is its largest leaf's length over this (its width, for needles thin enough to be
   * widened), so at a cut of c pixels no enlarged leaf is drawn longer than c x leafPx pixels. Default
   * LEAF_PX_PER_CUT (cluster-dag.ts). */
  leafPx?: number;
}

/** Floats a leaf record (LeafRecords.records):
 *    0..2  anchor: the leaf's stalk end (a needle's base middle), metres, the plant's space
 *    3..5  along: unit, stalk to tip          6..8  normal: unit, the leaf's front (across = along × normal)
 *    9     metres a template unit along       10    metres a template unit across (a needle's half-width)
 *    11..14 wind (as the vertex's 8..11)     15 occlusion   16 tint   17 variant (which template shape, 0..)
 *    18..19 uv0: atlas uv of the template's origin   20..21 D: atlas uv a template unit along   22..23 W: across
 * A template vertex (x across, y along, z lift, in template units) lies at anchor + 10·x·across + 9·y·along +
 * 9·z·normal, its atlas uv at uv0 + y·D + x·W. */
export const REC_FLOATS = 24;
/** Floats a template vertex: x across, y along, z lift (template units), normal in the leaf's frame (across, along,
 * normal), leaf across (-1 .. 1), leaf along (0 .. 1). */
export const TPL_FLOATS = 8;
/** Leaf shapes made a species (each record takes one): a little of the painter's per-leaf variety (lean, skew, lobes). */
export const LEAF_VARIANTS = 4;
/** Most leaves a cluster card becomes when instanced (an oak's painted cluster holds about 29). */
export const INSTANCED_LEAVES_PER_CARD = 64;

/** Instanced leaves: one small mesh (a template) per leaf shape and level, and a record per leaf placing it. The
 * templates: variants 0..V-1 the full leaf, then V..2V-1 their kites (2 triangles; for needles the same needle). */
export interface LeafRecords {
  records: Float32Array;
  tplVertices: Float32Array;
  tplIndices: Uint16Array;
  /** 4 a template: first vertex, vertex count, first index (into tplIndices), triangle count. */
  tpl: Uint32Array;
  variants: number;
  needles: boolean;
  /** In template units (times a record's metres along): the kites' largest error, the full leaf's length and width,
   * and a sphere round every variant (centre along y, radius). */
  kiteError: number; length: number; width: number; centreY: number; radius: number;
}

/** A plant as one triangle soup with its pieces: what clusters are built from. */
export interface SolidPlant {
  /** VERTEX_FLOATS a vertex. */
  vertices: Float32Array;
  /** 3 a triangle. */
  indices: Uint32Array;
  /** Per triangle: its part (PART_*). */
  part: Uint8Array;
  /** Per triangle: its loose piece (a leaf, a petal's piece) plus one, 0 on bark (connected, never removed whole). */
  piece: Uint32Array;
  /** Per piece: anchor x, y, z (a leaf's stalk end: what it is enlarged about) and its length in metres. */
  pieces: Float32Array;
  /** Instanced leaves (options.instanced): then the leaves part has no triangles here. */
  leafRecords?: LeafRecords;
  /** Leaf triangles, leaves, and how many leaves each kind of card became. */
  stats: { leafTriangles: number; leaves: number; cards: number; perClusterCard: number; leafScale: number };
}

type Attr = Float32Array; // one vertex's 16 floats

/** Solid leaves for a grown tree or bush (any plant works: its non-leaf parts are carried over). */
export function solidLeaves(recipe: Recipe, geometry: PlantGeometry, options: SolidOptions = {}): SolidPlant {
  const r = normalise(recipe), fo = r.foliage;
  const verts: number[] = [], idx: number[] = [], part: number[] = [], piece: number[] = [], pieces: number[] = [];
  let leafTris = 0, leaves = 0;
  const pushVertex = (a: ArrayLike<number>) => { for (let k = 0; k < VERTEX_FLOATS; k++) verts.push(a[k]); return verts.length / VERTEX_FLOATS - 1; };
  const meshVertex = (m: MeshData, i: number): Attr => {
    const a = new Float32Array(VERTEX_FLOATS);
    a.set(m.positions.subarray(i * 3, i * 3 + 3), 0); a.set(m.normals.subarray(i * 3, i * 3 + 3), 3); a.set(m.uvs.subarray(i * 2, i * 2 + 2), 6);
    a.set(m.wind.subarray(i * 4, i * 4 + 4), 8); a[12] = m.occlusion[i]; a[13] = m.tint?.[i] ?? 0;
    return a;
  };
  // (bark: as it is, one connected part; petals and blades: each connected piece a loose piece)
  const carry = (m: MeshData | undefined, p: number, loose: boolean) => {
    if (!m) return;
    const base = verts.length / VERTEX_FLOATS, n = m.positions.length / 3;
    for (let i = 0; i < n; i++) pushVertex(meshVertex(m, i));
    const comp = loose ? components(m) : null, first = pieces.length / 4;
    if (comp) for (let c = 0; c < comp.count; c++) pieces.push(0, 0, 0, 0);
    if (comp) {
      // (a piece's anchor is its lowest vertex, its length its box's diagonal)
      const lo = new Float64Array(comp.count * 3).fill(Infinity), hi = new Float64Array(comp.count * 3).fill(-Infinity);
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const c = comp.of[i]; lo[c * 3 + k] = Math.min(lo[c * 3 + k], m.positions[i * 3 + k]); hi[c * 3 + k] = Math.max(hi[c * 3 + k], m.positions[i * 3 + k]); }
      for (let c = 0; c < comp.count; c++) {
        const o = (first + c) * 4;
        pieces[o] = (lo[c * 3] + hi[c * 3]) / 2; pieces[o + 1] = lo[c * 3 + 1]; pieces[o + 2] = (lo[c * 3 + 2] + hi[c * 3 + 2]) / 2;
        pieces[o + 3] = Math.hypot(hi[c * 3] - lo[c * 3], hi[c * 3 + 1] - lo[c * 3 + 1], hi[c * 3 + 2] - lo[c * 3 + 2]);
      }
    }
    for (let t = 0; t < m.indices.length; t += 3) {
      idx.push(base + m.indices[t], base + m.indices[t + 1], base + m.indices[t + 2]);
      part.push(p); piece.push(comp ? first + comp.of[m.indices[t]] + 1 : 0);
    }
  };
  carry(geometry.parts.bark, PART_BARK, false);

  const L = geometry.parts.leaves;
  let perCluster = 0, leafScale = 1, cards = 0;
  let leafRecords: LeafRecords | undefined;
  if (L && fo) {
    const comp = components(L);
    cards = comp.count;
    const shape = fo.leafShape, needles = isNeedle(shape), cs = Math.max(1, Math.round(fo.clusterSize ?? 7));
    const rand0 = createRandom(r.seed, 'solid-leaves');
    const probe = solidLeafBlades(shape, fo.leafAspect, fo.serration ?? 0, fo.lobes ?? 0, rand0.fork('probe'), fo);
    const [perSide, mids] = bladeDetail(shape, probe.length);
    const trisPerLeaf = probe.length * 2 * (perSide - 1 + mids);
    // (cards on cluster cells, and how many leaves each can afford)
    const cellOf = new Int32Array(comp.count * 2);
    let clusterCards = 0;
    for (let c = 0; c < comp.count; c++) {
      // (the card's cell from the mean of its corners' uvs: every corner lies on the cell's edge or inside it)
      let su = 0, sw = 0, n = 0;
      for (const i of comp.verts(c)) { su += L.uvs[i * 2]; sw += L.uvs[i * 2 + 1]; n++; }
      const cx = Math.floor((su / n) * LEAF_ATLAS_GRID), cy = Math.floor((sw / n) * LEAF_ATLAS_GRID);
      cellOf[c * 2] = cx; cellOf[c * 2 + 1] = cy;
      if (cx >= LEAF_SINGLE_GRID || cy >= LEAF_SINGLE_GRID) clusterCards++;
    }
    const inst = !!options.instanced;
    const holds = clusterHolds(shape, cs), budget = inst ? Infinity : options.leafTriangles ?? DEFAULT_LEAF_TRIANGLES, cap = options.maxLeavesPerCard ?? (inst ? INSTANCED_LEAVES_PER_CARD : DEFAULT_LEAVES_PER_CARD);
    const singles = comp.count - clusterCards;
    const afford = !clusterCards ? 0 : inst ? Infinity : Math.floor((budget / trisPerLeaf - singles) / clusterCards);
    // (tufted conifers: a cluster card is a painted row of needles (cluster-tuft.ts), each made a solid needle; when
    // the plant would pass the budget, each card keeps a share of them, each widened to keep the needles' area)
    const mode = hasTufts(fo) ? tuftMode(shape) : -1, K = Math.max(0.2, fo.leafAspect);
    const rows = new Map<number, TuftNeedle[]>();
    const rowOf = (cx: number, cy: number) => { const cell = cy * LEAF_ATLAS_GRID + cx; let l = rows.get(cell); if (!l) rows.set(cell, (l = tuftRow(r.seed, cell, mode, fo.leafAspect))); return l; };
    let keepNeedle = 1;
    if (mode >= 0) {
      let total = 0;
      for (let c = 0; c < comp.count; c++) if (cellOf[c * 2] >= LEAF_SINGLE_GRID || cellOf[c * 2 + 1] >= LEAF_SINGLE_GRID) total += rowOf(cellOf[c * 2], cellOf[c * 2 + 1]).length;
      keepNeedle = Math.min(1, Math.max(0.02, (budget - singles * trisPerLeaf) / Math.max(1, total)));
    }
    perCluster = mode >= 0 ? 0 : Math.max(1, Math.min(cap, Math.round(holds), afford));
    leafScale = mode >= 0 ? 1 / Math.sqrt(keepNeedle) : inst ? 1 : Math.min(4, Math.sqrt(Math.max(1, holds / perCluster)));
    const lam = clusterLeafLength(shape, cs) * leafScale;
    const fold = Math.tan(Math.max(fo.fold * 50, 12) * (Math.PI / 180)), curl = 0.1;
    const recs: number[] = [];
    const cellLeaves = new Map<number, ReturnType<typeof clusterLeaves>>();
    const arr = leafArrangement(fo);
    const look = { shape, aspect: fo.leafAspect, clusterSize: fo.clusterSize ?? 7, petiole: fo.petiole, divergence: arr.div ?? 137.5, leavesPerNode: arr.perNode ?? 1,
      bunch: (r.kind === 'tree' || r.kind === 'bush') && fo.clusterForm === 'bunch', spray: (r.kind === 'tree' || r.kind === 'bush') && fo.clusterForm === 'spray', blossom: fo.blossom ?? 0, width: shapeWidth(shape) };
    if (inst) {
      leafRecords = mode >= 0 || needles ? needleTemplate() : leafTemplates(Array.from({ length: LEAF_VARIANTS }, (_, v) => solidLeafBlades(shape, fo.leafAspect, fo.serration ?? 0, fo.lobes ?? 0, rand0.fork(`variant${v}`), fo)), perSide, mids, fold, curl, options.kiteFloor ?? 0.25);
      if (needles && mode < 0) leafRecords = leafTemplates([probe], perSide, mids, fold, curl);
    }

    for (let c = 0; c < comp.count; c++) {
      const cx = cellOf[c * 2], cy = cellOf[c * 2 + 1], cluster = cx >= LEAF_SINGLE_GRID || cy >= LEAF_SINGLE_GRID;
      const map = cardMap(L, comp.tris(c), cx, cy);
      if (!map) continue;
      const rr = rand0.fork(`card${c}`);
      if (cluster && mode >= 0) {
        for (const nd of rowOf(cx, cy)) {
          if (inst) { if (needleRecord(nd, map, cx, cy, K, recs)) { leafTris++; leaves++; } continue; }
          if (keepNeedle < 1 && rr.float() >= keepNeedle) continue;
          const n = emitNeedle(nd, map, cx, cy, K, 1 / keepNeedle, idx, verts, pieces);
          if (!n) continue;
          const id = pieces.length / 4;
          for (let t = 0; t < n; t++) { part.push(PART_LEAVES); piece.push(id); }
          leafTris += n; leaves++;
        }
        continue;
      }
      // (one placement a leaf: from the leaf's own cell (its blades) to the card's cell: the stalk end at (ax, ay),
      // turned by ang, scaled by s, lifted out of the card's plane by tilt per cell unit off the twig; and which
      // single-leaf atlas cell its uvs take)
      const place: { ax: number; ay: number; ang: number; s: number; tilt: number; ux: number; uy: number; wide?: number }[] = [];
      if (!cluster) place.push({ ax: 0.5, ay: 0, ang: 0, s: 1, tilt: 0, ux: cx, uy: cy });
      else if (inst && !needles) {
        // (instanced: the painted cluster's own leaves, where and as large as the painter drew them (cluster-tuft.ts
        // clusterLeaves); a leaf in front of the twig rises toward the card's front, one behind sinks, so the twig
        // has depth; uvs on a single-leaf cell, the leaf's own picture at full resolution)
        const cell = cy * LEAF_ATLAS_GRID + cx;
        let ls = cellLeaves.get(cell);
        if (!ls) cellLeaves.set(cell, (ls = clusterLeaves(r.seed, cell, look, clusterLeafLength)));
        for (const L of ls) place.push({ ax: L.bx, ay: L.by, ang: L.ang, s: L.len, wide: L.wide, tilt: 0.45 * L.z, ux: rr.int(0, LEAF_SINGLE_GRID - 1), uy: rr.int(0, LEAF_SINGLE_GRID - 1) });
      } else for (let j = 0; j < perCluster; j++) {
        const side = j % 2 ? -1 : 1;
        const ang = side * rr.range(35, 60) * (Math.PI / 180) * (needles ? 0.8 : 1);
        place.push({ ax: 0.5, ay: 0.08 + 0.82 * (j + rr.range(0.2, 0.8)) / perCluster * (1 - 0.5 * lam), ang, s: lam, tilt: rr.range(-0.55, 0.55), ux: rr.int(0, LEAF_SINGLE_GRID - 1), uy: rr.int(0, LEAF_SINGLE_GRID - 1) });
      }
      for (const pl of place) {
        if (inst) { leafRecord(pl.wide === undefined ? { ...pl, tilt: pl.tilt * Math.abs(Math.sin(pl.ang)) } : pl, map, rr.int(0, leafRecords!.variants - 1), recs); leafTris += leafRecords!.tpl[3]; leaves++; continue; }
        const blades = solidLeafBlades(shape, fo.leafAspect, fo.serration ?? 0, fo.lobes ?? 0, rr.fork('leaf'), fo);
        const n = emitLeaf(blades, pl, map, perSide, mids, fold, curl, pushVertex, idx, verts, pieces);
        const id = pieces.length / 4; // (emitLeaf pushed this leaf's piece entry last)
        for (let t = 0; t < n; t++) { part.push(PART_LEAVES); piece.push(id); }
        leafTris += n; leaves++;
      }
    }
    if (leafRecords) leafRecords.records = Float32Array.from(recs);
  }
  carry(geometry.parts.petals, PART_PETALS, true);
  carry(geometry.parts.blades, PART_BLADES, true);
  return {
    vertices: Float32Array.from(verts), indices: Uint32Array.from(idx), part: Uint8Array.from(part), piece: Uint32Array.from(piece), pieces: Float32Array.from(pieces),
    ...(leafRecords ? { leafRecords } : {}),
    stats: { leafTriangles: leafTris, leaves, cards, perClusterCard: perCluster, leafScale },
  };
}

/** Connected pieces of a mesh by shared vertex indices (union-find, path halving): each vertex's piece, numbered in
 * the order their first vertex appears, and each piece's vertices and triangles. */
export function components(m: MeshData) {
  const n = m.positions.length / 3, up = new Int32Array(n);
  for (let i = 0; i < n; i++) up[i] = i;
  const find = (x: number) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  const I = m.indices;
  for (let t = 0; t < I.length; t += 3) { const a = find(I[t]); up[find(I[t + 1])] = a; up[find(I[t + 2])] = find(I[t]); }
  const of = new Int32Array(n).fill(-1), first: number[] = [], rootId = new Map<number, number>();
  for (let i = 0; i < n; i++) { const r = find(i); let c = rootId.get(r); if (c === undefined) { c = first.length; rootId.set(r, c); first.push(i); } of[i] = c; }
  const vertsOf: number[][] = first.map(() => []), trisOf: number[][] = first.map(() => []);
  for (let i = 0; i < n; i++) vertsOf[of[i]].push(i);
  for (let t = 0; t < I.length; t += 3) trisOf[of[I[t]]].push(I[t], I[t + 1], I[t + 2]);
  return { count: first.length, of, first, verts: (c: number) => vertsOf[c], tris: (c: number) => trisOf[c] };
}

interface CardMap { at(x: number, y: number): Float64Array; normal: [number, number, number]; metres: number }

/** A card as a map from its cell's coordinates to the plant (see the top of the file): at(x, y) gives the 16 vertex
 * floats interpolated (position, normal, uv, wind, occlusion, tint) by the barycentric coordinates of the card's
 * triangle that holds (x, y) in uv space, or failing that the one whose smallest coordinate is largest (extrapolated).
 * normal: the card's mean facing; metres: metres per cell unit along the card. Null for a card with no area in uv. */
function cardMap(m: MeshData, tris: number[], cx: number, cy: number): CardMap | null {
  const G = LEAF_ATLAS_GRID, cu = (i: number) => m.uvs[i * 2] * G - cx, cv = (i: number) => m.uvs[i * 2 + 1] * G - cy;
  const good: number[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const d = (cu(b) - cu(a)) * (cv(c) - cv(a)) - (cv(b) - cv(a)) * (cu(c) - cu(a));
    if (Math.abs(d) > 1e-9) good.push(a, b, c);
  }
  if (!good.length) return null;
  const bary = (t: number, x: number, y: number) => {
    const a = good[t], b = good[t + 1], c = good[t + 2];
    const x0 = cu(a), y0 = cv(a), d = (cu(b) - x0) * (cv(c) - y0) - (cv(b) - y0) * (cu(c) - x0);
    const l1 = ((x - x0) * (cv(c) - y0) - (y - y0) * (cu(c) - x0)) / d, l2 = ((cu(b) - x0) * (y - y0) - (cv(b) - y0) * (x - x0)) / d;
    return [1 - l1 - l2, l1, l2];
  };
  const at = (x: number, y: number) => {
    let best = 0, bw = -Infinity, bl = [1, 0, 0];
    for (let t = 0; t < good.length; t += 3) { const l = bary(t, x, y), w = Math.min(l[0], l[1], l[2]); if (w > bw + 1e-12) { bw = w; best = t; bl = l; } }
    const out = new Float64Array(VERTEX_FLOATS);
    for (let k = 0; k < 3; k++) {
      const i = good[best + k], w = bl[k];
      for (let j = 0; j < 3; j++) { out[j] += w * m.positions[i * 3 + j]; out[3 + j] += w * m.normals[i * 3 + j]; }
      for (let j = 0; j < 4; j++) out[8 + j] += w * m.wind[i * 4 + j];
      out[12] += w * m.occlusion[i]; out[13] += w * (m.tint?.[i] ?? 0);
    }
    return out;
  };
  const n: [number, number, number] = [0, 0, 0];
  for (const i of tris) for (let j = 0; j < 3; j++) n[j] += m.normals[i * 3 + j];
  const nl = Math.hypot(n[0], n[1], n[2]) || 1;
  const p0 = at(0.5, 0), p1 = at(0.5, 1);
  return { at, normal: [n[0] / nl, n[1] / nl, n[2] / nl], metres: Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) };
}

/** Lays one leaf (its blades, cut along their midribs) on a card through its map, folded and curled; pushes its
 * vertices and triangles and its piece entry (anchor and length). Returns its triangle count. */
function emitLeaf(blades: SolidBlade[], pl: { ax: number; ay: number; ang: number; s: number; tilt: number; ux: number; uy: number }, map: CardMap,
  perSide: number, mids: number, fold: number, curl: number, pushVertex: (a: ArrayLike<number>) => number, idx: number[], verts: number[], pieces: number[]): number {
  const cs = Math.cos(pl.ang), sn = Math.sin(pl.ang), N = map.normal, M = map.metres, G = LEAF_ATLAS_GRID;
  // (from the leaf's own cell to the card's: about the leaf cell's stalk end (0.5, 0))
  const toCard = (x: number, y: number): [number, number] => { const dx = (x - 0.5) * pl.s, dy = y * pl.s; return [pl.ax + dx * cs + dy * sn, pl.ay - dx * sn + dy * cs]; };
  const first = verts.length / VERTEX_FLOATS, tris: number[] = [];
  const top = blades[0];
  for (const b of blades) {
    const { pts, tris: bt } = bladeMesh(b, perSide, mids);
    const base = verts.length / VERTEX_FLOATS;
    for (let p = 0; p < pts.length; p += 4) {
      const [x, y] = toCard(pts[p], pts[p + 1]);
      const a = map.at(x, y);
      // (lift off the card: the fold, by the margin's distance from the midrib; the curl, by how far along; the
      // tilt about the twig of a cluster card's leaf, by its distance from the twig; all in cell units, then metres)
      const across = Math.abs(pts[p + 2]) * b.half(pts[p + 3], pts[p + 2] >= 0 ? 1 : -1, false) * pl.s;
      const lift = (fold * across + curl * pts[p + 3] * pts[p + 3] * b.len * pl.s + pl.tilt * Math.abs(x - 0.5)) * M;
      for (let j = 0; j < 3; j++) a[j] += N[j] * lift;
      a[6] = (pl.ux + pts[p]) / G; a[7] = (pl.uy + pts[p + 1]) / G;
      a[14] = pts[p + 2]; a[15] = pts[p + 3];
      pushVertex(a);
    }
    for (const t of bt) tris.push(base + t);
  }
  // (faces wound to the card's front; normals the folded surface's own, area-weighted over each vertex's triangles)
  const P = (i: number, j: number) => verts[i * VERTEX_FLOATS + j];
  const acc = new Float64Array((verts.length / VERTEX_FLOATS - first) * 3);
  for (let t = 0; t < tris.length; t += 3) {
    let [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
    const ux = P(b, 0) - P(a, 0), uy = P(b, 1) - P(a, 1), uz = P(b, 2) - P(a, 2), vx = P(c, 0) - P(a, 0), vy = P(c, 1) - P(a, 1), vz = P(c, 2) - P(a, 2);
    let fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * N[0] + fy * N[1] + fz * N[2] < 0) { [b, c] = [c, b]; fx = -fx; fy = -fy; fz = -fz; }
    idx.push(a, b, c);
    for (const v of [a, b, c]) { acc[(v - first) * 3] += fx; acc[(v - first) * 3 + 1] += fy; acc[(v - first) * 3 + 2] += fz; }
  }
  for (let v = 0; v < acc.length / 3; v++) {
    let x = acc[v * 3], y = acc[v * 3 + 1], z = acc[v * 3 + 2], l = Math.hypot(x, y, z);
    if (l < 1e-20) { [x, y, z] = N; l = 1; }
    const o = (first + v) * VERTEX_FLOATS;
    verts[o + 3] = x / l; verts[o + 4] = y / l; verts[o + 5] = z / l;
  }
  // (the piece: anchored at the main blade's stalk end, its length the blade's in metres)
  const [sx, sy] = toCard(0.5, 0.085), anchor = map.at(sx, sy);
  pieces.push(anchor[0], anchor[1], anchor[2], top.len * pl.s * M);
  return tris.length / 3;
}

/** Lays one needle of a tuft row (cluster-tuft.ts) on a card through its map: one triangle, its base 2 r0 wide (times
 * `widen`) and its tip a point (the painted needle tapers to a quarter), uvs on the painted needle (widened needles
 * reach past it). Normals are the card's own interpolated ones (the generator bends them out from the shoot and the
 * crown). Pushes its piece entry (the base, its length) and returns its triangle count (0 for a needle of no length). */
function emitNeedle(nd: TuftNeedle, map: CardMap, cx: number, cy: number, K: number, widen: number, idx: number[], verts: number[], pieces: number[]): number {
  const dx = nd.x1 - nd.x0, dy = nd.y1 - nd.y0, l = Math.hypot(dx, dy);
  if (l < 1e-6) return 0;
  const qx = -dy / l, qy = dx / l, G = LEAF_ATLAS_GRID, first = verts.length / VERTEX_FLOATS, P: Float64Array[] = [];
  for (const [x, y, r, across, along] of [[nd.x0, nd.y0, -nd.r0, -1, 0], [nd.x0, nd.y0, nd.r0, 1, 0], [nd.x1, nd.y1, 0, 0, 1]]) {
    const X = x + qx * r * widen, Y = y + qy * r * widen, u = 0.5 + X / K, v = Y, a = map.at(u, v);
    const nl = Math.hypot(a[3], a[4], a[5]) || 1;
    a[3] /= nl; a[4] /= nl; a[5] /= nl;
    a[6] = (cx + u) / G; a[7] = (cy + v) / G; a[14] = across; a[15] = along;
    for (let k = 0; k < VERTEX_FLOATS; k++) verts.push(a[k]);
    P.push(a);
  }
  const N = map.normal;
  const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], uz = P[1][2] - P[0][2], vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1], vz = P[2][2] - P[0][2];
  const f = (uy * vz - uz * vy) * N[0] + (uz * vx - ux * vz) * N[1] + (ux * vy - uy * vx) * N[2];
  if (f >= 0) idx.push(first, first + 1, first + 2); else idx.push(first, first + 2, first + 1);
  pieces.push(P[0][0] / 2 + P[1][0] / 2, P[0][1] / 2 + P[1][1] / 2, P[0][2] / 2 + P[1][2] / 2, Math.hypot(P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]));
  return 1;
}

// ---- instanced leaves ----

/** The leaf's frame from three points of the card map (stalk end p0, a template unit along pL, one across pA) and the
 * card's facing, tilted out of the card about the twig by `lift` (rise a unit along): along, the front normal (turned
 * so across = along × normal points the way the template's x does), metres a unit along and across. */
function frame(p0: ArrayLike<number>, pL: ArrayLike<number>, pA: ArrayLike<number>, N: readonly number[], lift: number) {
  const lr = [pL[0] - p0[0], pL[1] - p0[1], pL[2] - p0[2]], ar = [pA[0] - p0[0], pA[1] - p0[1], pA[2] - p0[2]];
  const sAlong = Math.hypot(lr[0], lr[1], lr[2]), sAcross = Math.hypot(ar[0], ar[1], ar[2]);
  let L = [lr[0] + N[0] * lift * sAlong, lr[1] + N[1] * lift * sAlong, lr[2] + N[2] * lift * sAlong];
  let l = Math.hypot(L[0], L[1], L[2]) || 1; L = L.map((x) => x / l);
  const d = N[0] * L[0] + N[1] * L[1] + N[2] * L[2];
  let n = [N[0] - L[0] * d, N[1] - L[1] * d, N[2] - L[2] * d];
  l = Math.hypot(n[0], n[1], n[2]);
  if (l < 1e-9) { n = Math.abs(L[1]) < 0.9 ? [L[2], 0, -L[0]] : [0, -L[2], L[1]]; l = Math.hypot(n[0], n[1], n[2]); }
  n = n.map((x) => x / l);
  const A = [L[1] * n[2] - L[2] * n[1], L[2] * n[0] - L[0] * n[2], L[0] * n[1] - L[1] * n[0]];
  if (A[0] * ar[0] + A[1] * ar[1] + A[2] * ar[2] < 0) n = n.map((x) => -x);
  return { L, n, sAlong, sAcross };
}

function pushRecord(out: number[], p: ArrayLike<number>, f: ReturnType<typeof frame>, mid: ArrayLike<number>, variant: number, uv: number[]) {
  out.push(p[0], p[1], p[2], f.L[0], f.L[1], f.L[2], f.n[0], f.n[1], f.n[2], f.sAlong, f.sAcross,
    mid[8], mid[9], mid[10], mid[11], mid[12], mid[13], variant, ...uv);
}

/** One leaf of a card as a record (the same placement emitLeaf lays triangles by): its frame from the card map at
 * its stalk end, the twig tilt as a rise along the leaf, wind, occlusion and tint from the map at the leaf's middle. */
function leafRecord(pl: { ax: number; ay: number; ang: number; s: number; tilt: number; ux: number; uy: number; wide?: number }, map: CardMap, variant: number, out: number[]) {
  const cs = Math.cos(pl.ang), sn = Math.sin(pl.ang), G = LEAF_ATLAS_GRID, wd = pl.wide ?? 1;
  const toCard = (x: number, y: number): [number, number] => { const dx = x * pl.s * wd, dy = y * pl.s; return [pl.ax + dx * cs + dy * sn, pl.ay - dx * sn + dy * cs]; };
  const p0 = map.at(...toCard(0, 0)), pL = map.at(...toCard(0, 1)), pA = map.at(...toCard(1, 0)), mid = map.at(...toCard(0, 0.5));
  const f = frame(p0, pL, pA, map.normal, pl.tilt);
  pushRecord(out, p0, f, mid, variant, [(pl.ux + 0.5) / G, pl.uy / G, 0, 1 / G, 1 / G, 0]);
}

/** One needle of a tuft row as a record: base middle, along to the tip, half its (painted) base width across; uvs on
 * the painted needle (uv0 its base middle, D to the tip, W to the right base corner). */
function needleRecord(nd: TuftNeedle, map: CardMap, cx: number, cy: number, K: number, out: number[]): boolean {
  const dx = nd.x1 - nd.x0, dy = nd.y1 - nd.y0, l = Math.hypot(dx, dy);
  if (l < 1e-6) return false;
  const qx = -dy / l, qy = dx / l, G = LEAF_ATLAS_GRID;
  const cell = (x: number, y: number): [number, number] => [0.5 + x / K, y];
  const b = cell(nd.x0, nd.y0), t = cell(nd.x1, nd.y1), r = cell(nd.x0 + qx * nd.r0, nd.y0 + qy * nd.r0);
  const p0 = map.at(...b), pL = map.at(...t), pA = map.at(...r);
  const nl = Math.hypot(p0[3], p0[4], p0[5]) || 1;
  const f = frame(p0, pL, pA, [p0[3] / nl, p0[4] / nl, p0[5] / nl], 0);
  pushRecord(out, p0, f, map.at((b[0] + t[0]) / 2, (b[1] + t[1]) / 2), 0, [(cx + b[0]) / G, (cy + b[1]) / G, (t[0] - b[0]) / G, (t[1] - b[1]) / G, (r[0] - b[0]) / G, (r[1] - b[1]) / G]);
  return true;
}

/** A needle's template: one triangle, base corners at x = -1 and 1, the tip at y = 1; its kite is itself. */
function needleTemplate(): LeafRecords {
  const v = [-1, 0, 0, 0, 0, 1, -1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1];
  return { records: new Float32Array(0), tplVertices: Float32Array.from([...v, ...v]), tplIndices: Uint16Array.from([0, 1, 2, 0, 1, 2]),
    tpl: Uint32Array.from([0, 3, 0, 1, 3, 3, 3, 1]), variants: 1, needles: true, kiteError: 0, length: 1, width: 2, centreY: 0.5, radius: Math.hypot(1, 0.5) };
}

/** The leaf templates: each variant's blades cut along their midribs (bladeMesh), in template units (x across from
 * the stalk, y along: the leaf's own cell, so uv = cell), folded and curled as emitLeaf does, wound to face +z with
 * normals the folded surface's own; then each variant's kite (cluster-dag.ts's rule: stalk end, tip, farthest either
 * side) and its error, the farthest any full vertex lies from it. */
function leafTemplates(variants: SolidBlade[][], perSide: number, mids: number, fold: number, curl: number, kiteFloor = 0.25): LeafRecords {
  // (each blade cut ONCE for all the variants (bladeMeshes, T-1134), so every variant of the leaf has the same
  // triangle list: the forest draws the variants of a kind with one instanced draw of it; faceUp then only turns a
  // triangle that folding tipped over, the same in every variant only if the folds agree, which the test checks)
  const blades = variants[0].length;
  if (variants.some((v) => v.length !== blades)) throw new Error('leaf variants differ in blades');
  const cut = Array.from({ length: blades }, (_, j) => bladeMeshes(variants.map((v) => v[j]), perSide, mids));
  const meshes = variants.map((bv, v) => {
    const p: number[] = [], t: number[] = [];
    bv.forEach((b, j) => {
      const pts = cut[j].pts[v], base = p.length / TPL_FLOATS;
      for (let i = 0; i < pts.length; i += 4) {
        const across = Math.abs(pts[i + 2]) * b.half(pts[i + 3], pts[i + 2] >= 0 ? 1 : -1, false);
        p.push(pts[i] - 0.5, pts[i + 1], fold * across + curl * pts[i + 3] * pts[i + 3] * b.len, 0, 0, 0, pts[i + 2], pts[i + 3]);
      }
      for (const k of cut[j].tris) t.push(base + k);
    });
    faceUp(p, t);
    return { p, t };
  });
  const nv = meshes[0].p.length, nt = meshes[0].t.length;
  for (const m of meshes) if (m.p.length !== nv || m.t.length !== nt) throw new Error('leaf variants differ in size');
  const kites = meshes.map((m) => kiteOf(m.p));
  const V = variants.length, verts: number[] = [], idx: number[] = [], tpl: number[] = [];
  for (const m of [...meshes, ...kites]) { tpl.push(verts.length / TPL_FLOATS, m.p.length / TPL_FLOATS, idx.length, m.t.length / 3); verts.push(...m.p); idx.push(...m.t); }
  let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
  for (const m of meshes) for (let i = 0; i < m.p.length; i += TPL_FLOATS) { y0 = Math.min(y0, m.p[i + 1]); y1 = Math.max(y1, m.p[i + 1]); x0 = Math.min(x0, m.p[i]); x1 = Math.max(x1, m.p[i]); }
  const cy = (y0 + y1) / 2;
  let rad = 0;
  for (const m of meshes) for (let i = 0; i < m.p.length; i += TPL_FLOATS) rad = Math.max(rad, Math.hypot(m.p[i], m.p[i + 1] - cy, m.p[i + 2]));
  return { records: new Float32Array(0), tplVertices: Float32Array.from(verts), tplIndices: Uint16Array.from(idx), tpl: Uint32Array.from(tpl), variants: V, needles: false,
    // (the kite's error: the farthest a vertex lies from it, but at least a quarter of the leaf's length: what the kite
    // loses is the outline (lobes, teeth, the round of the blade), which the eye reads as shape, not as depth, so a
    // leaf keeps its outline until it is about 4 × the cut's pixels long. A choice made here, not the paper's.)
    kiteError: Math.max(kiteFloor * (y1 - y0), ...kites.map((k) => k.error)), length: y1 - y0, width: x1 - x0, centreY: cy, radius: rad * 1.001 };
}

/** Winds a template's triangles to face +z and sets its vertex normals (area-weighted face normals). */
function faceUp(p: number[], t: number[]) {
  const F = TPL_FLOATS;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * F, t[i + 1] * F, t[i + 2] * F];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    let fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fz < 0) { [t[i + 1], t[i + 2]] = [t[i + 2], t[i + 1]]; fx = -fx; fy = -fy; fz = -fz; }
    for (const v of [t[i], t[i + 1], t[i + 2]]) { p[v * F + 3] += fx; p[v * F + 4] += fy; p[v * F + 5] += fz; }
  }
  for (let v = 0; v < p.length; v += F) { const l = Math.hypot(p[v + 3], p[v + 4], p[v + 5]); if (l < 1e-20) { p[v + 3] = 0; p[v + 4] = 0; p[v + 5] = 1; } else { p[v + 3] /= l; p[v + 4] /= l; p[v + 5] /= l; } }
}

/** A template's kite: 2 triangles on four of its vertices (the stalk end, the farthest from it, the farthest either
 * side of the line between), and its error: the farthest any vertex lies from the kite (Ericson, "Real-Time Collision
 * Detection", 2005, 5.1.5, the closest point on a triangle). */
function kiteOf(p: number[]): { p: number[]; t: number[]; error: number } {
  const F = TPL_FLOATS, n = p.length / F, at = (v: number) => [p[v * F], p[v * F + 1], p[v * F + 2]];
  let base = 0;
  for (let v = 0; v < n; v++) if (p[v * F + 7] + Math.abs(p[v * F + 6]) < p[base * F + 7] + Math.abs(p[base * F + 6])) base = v;
  let tip = base, td = -1;
  for (let v = 0; v < n; v++) { const d = (p[v * F] - p[base * F]) ** 2 + (p[v * F + 1] - p[base * F + 1]) ** 2; if (d > td) { td = d; tip = v; } }
  const ax = p[tip * F] - p[base * F], ay = p[tip * F + 1] - p[base * F + 1];
  let left = base, right = base, lmin = 0, rmax = 0;
  for (let v = 0; v < n; v++) { const d = (p[v * F] - p[base * F]) * ay - (p[v * F + 1] - p[base * F + 1]) * ax; if (d > rmax) { rmax = d; right = v; } if (d < lmin) { lmin = d; left = v; } }
  const four = [base, right, tip, left], kp: number[] = [];
  for (const v of four) kp.push(...p.slice(v * F, v * F + F));
  const kt = [0, 1, 2, 0, 2, 3];
  faceUp(kp, kt);
  let err = 0;
  for (let v = 0; v < n; v++) {
    let d = Infinity;
    for (let i = 0; i < 6; i += 3) d = Math.min(d, distToTriangle(at(v), at(four[kt[i]]), at(four[kt[i + 1]]), at(four[kt[i + 2]])));
    err = Math.max(err, d);
  }
  return { p: kp, t: kt, error: err };
}

/** Distance from p to triangle abc (closest point by Voronoi regions, Ericson 2005, 5.1.5). */
function distToTriangle(p: number[], a: number[], b: number[], c: number[]): number {
  const sub = (x: number[], y: number[]) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]], dot = (x: number[], y: number[]) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const at = (q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return at(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return at(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const k = d1 / (d1 - d3); return at([a[0] + ab[0] * k, a[1] + ab[1] * k, a[2] + ab[2] * k]); }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return at(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const k = d2 / (d2 - d6); return at([a[0] + ac[0] * k, a[1] + ac[1] * k, a[2] + ac[2] * k]); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const k = (d4 - d3) / (d4 - d3 + (d5 - d6)), bc = sub(c, b); return at([b[0] + bc[0] * k, b[1] + bc[1] * k, b[2] + bc[2] * k]); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  return at([a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]);
}

export { shapeKind };
