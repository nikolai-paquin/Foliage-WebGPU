// Epiphytes: growth on a host's own surface (recipe.epiphytes), grown after the host and added to its parts. Moss
// cushions and hanging moss (beard lichen) go into the leaf part as small atlas cards; a climber's stems go into the
// bark part (a tube, so the bark shader reads it as a young stem) and its leaves and blossom into the leaf part. So a
// host with epiphytes draws no more parts than it did.
//
// Climbers walk the host's actual surface, after the idea of Luft's ivy generator (T. Luft, "An Ivy Generator", 2007:
// a shoot that grows step by step, pulled up and toward light, held to the nearest surface) and Hädrich, Benes,
// Deussen and Pirk, "Interactive Modeling and Authoring of Climbing Plants" (Eurographics 2017: shoots that keep to
// a host, branch at intervals and stop at a length or height). Each step goes on in the shoot's direction, bent
// upward and by a seeded wander, flattened into the tangent plane, then is put back on the host by its nearest point
// (the closest point on a triangle, after Ericson, "Real-Time Collision Detection", 2005, §5.1.5), the triangles
// found through a uniform grid. Thin twigs are left out of the walk by the surface's radius of curvature. Lianas
// also hang between a limb and the ground, or between two limbs, as catenaries (the curve a hanging rope takes,
// y = a cosh(x / a), its parameter found from the rope's length by bisection). Every vertex takes the wind of the
// host vertex it grows from, so it bends with the trunk and limbs; leaves add their own flutter.
import { type MeshData, type PlantGeometry, MeshBuilder, assemble } from './geometry';
import { createRandom, type Random } from './random';
import type { Epiphyte, Recipe } from './recipe';
import { add, clamp, cross, dot, len, lerp, norm, perpendicular, rotate, scale, smooth, sub, tube, UP, LEAF_ATLAS_GRID, RAD, type V, type Wind } from './kit';
import { surfacePoints, waves } from './attach';
import { leafSeason } from './tree';
import { EPI_CELL, VINE } from './epicells';

export interface Hit { p: V; n: V; w: Wind; o: number }

/** The barycentric weights of the point of triangle abc nearest to p (Ericson 2005, §5.1.5, by Voronoi regions). */
function nearestOnTri(p: V, a: V, b: V, c: V): V {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [1 - v, v, 0]; }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [1 - w, 0, w]; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6); return [0, 1 - w, w]; }
  const k = 1 / (va + vb + vc), v = vb * k, w = vc * k;
  return [1 - v - w, v, w];
}

/** The host's surface for walking on: its triangles (those whose radius of curvature is at least `minR`, so not the
 * twigs) in a uniform grid of `h` m cells, and the nearest point on them to any point within reach. The grid is
 * filled lazily, one block of 8³ cells at a time when a search first reaches it (most of a big crown is never
 * walked), each cell listing every triangle that touches it in mesh order, as a full fill would. */
export function hostSurface(m: MeshData, minR: number, h: number) {
  const P = m.positions, N = m.normals, I = m.indices, W = m.wind, O = m.occlusion, cells = new Map<number, number[]>();
  const blocks = new Map<number, number[]>(), filled = new Set<number>(), B = 8;
  const at = (i: number, a: Float32Array): V => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
  const key = (x: number, y: number, z: number) => ((x + 1024) * 2048 + y + 1024) * 2048 + z + 1024;
  const cellOf = (v: number) => Math.floor(v / h), corners = (t: number) => [0, 1, 2].map((k) => at(I[t * 3 + k], P));
  const box = (ps: V[]) => [[0, 1, 2].map((c) => cellOf(Math.min(ps[0][c], ps[1][c], ps[2][c]))), [0, 1, 2].map((c) => cellOf(Math.max(ps[0][c], ps[1][c], ps[2][c])))];
  for (let t = 0; t < I.length / 3; t++) {
    const ps = corners(t), ns = [0, 1, 2].map((k) => at(I[t * 3 + k], N));
    // (the radius of curvature across each edge: its length over the angle its ends' normals turn through)
    let r = Infinity;
    for (let k = 0; k < 3 && minR > 0; k++) {
      const a = Math.acos(clamp(dot(ns[k], ns[(k + 1) % 3]), -1, 1));
      if (a > 0.02) r = Math.min(r, len(sub(ps[k], ps[(k + 1) % 3])) / a);
    }
    if (r < minR || Math.max(ps[0][1], ps[1][1], ps[2][1]) < -0.01) continue;
    const [lo, hi] = box(ps);
    for (let x = Math.floor(lo[0] / B); x <= Math.floor(hi[0] / B); x++) for (let y = Math.floor(lo[1] / B); y <= Math.floor(hi[1] / B); y++) for (let z = Math.floor(lo[2] / B); z <= Math.floor(hi[2] / B); z++) {
      const k = key(x, y, z), list = blocks.get(k);
      if (list) list.push(t); else blocks.set(k, [t]);
    }
  }
  /** Lists a block's triangles in the cells they touch: the cells (of the block, within the triangle's box) whose
   * centre lies within a cell's half-diagonal of the triangle, in its plane and inside its edges; those along the
   * plane's steepest axis solved for, not searched (a long slanting limb's box holds thousands of cells, it a few). */
  const fill = (bx: number, by: number, bz: number) => {
    const bk = key(bx, by, bz), b0 = [bx * B, by * B, bz * B];
    if (filled.has(bk)) return;
    filled.add(bk);
    for (const t of blocks.get(bk) ?? []) {
      const ps = corners(t), [l0, h0] = box(ps), lo = l0.map((v, c) => Math.max(v, b0[c])), hi = h0.map((v, c) => Math.min(v, b0[c] + B - 1));
      const f = norm(cross(sub(ps[1], ps[0]), sub(ps[2], ps[0])), [0, 0, 0]), lim = 0.87 * h;
      const sides = [0, 1, 2].map((k) => norm(cross(f, sub(ps[(k + 1) % 3], ps[k])), [0, 0, 0]));
      const w = [0, 1, 2].reduce((a, c) => (Math.abs(f[c]) > Math.abs(f[a]) ? c : a), 0), u = (w + 1) % 3, v = (w + 2) % 3, c: V = [0, 0, 0], g = [0, 0, 0];
      for (let i = lo[u]; i <= hi[u]; i++) for (let j = lo[v]; j <= hi[v]; j++) {
        g[u] = i; g[v] = j; c[u] = (i + 0.5) * h; c[v] = (j + 0.5) * h;
        let a = lo[w], b = hi[w];
        if (f[w]) {
          const base = f[u] * (c[u] - ps[0][u]) + f[v] * (c[v] - ps[0][v]), e0 = ps[0][w] + (-lim - base) / f[w], e1 = ps[0][w] + (lim - base) / f[w];
          a = Math.max(a, Math.ceil(Math.min(e0, e1) / h - 0.5)); b = Math.min(b, Math.floor(Math.max(e0, e1) / h - 0.5));
        }
        for (let n = a; n <= b; n++) {
          g[w] = n; c[w] = (n + 0.5) * h;
          if (sides.some((e, k) => e[0] * (c[0] - ps[k][0]) + e[1] * (c[1] - ps[k][1]) + e[2] * (c[2] - ps[k][2]) < -lim)) continue;
          const k = key(g[0], g[1], g[2]), list = cells.get(k);
          if (list) list.push(t); else cells.set(k, [t]);
        }
      }
    }
  };
  /** The nearest kept surface point to p within `reach` m, or null. */
  const nearest = (p: V, reach: number): Hit | null => {
    const c = p.map(cellOf), s = Math.ceil(reach / h), seen = new Set<number>();
    let best = reach * reach, hit: Hit | null = null;
    for (let x = Math.floor((c[0] - s) / B); x <= Math.floor((c[0] + s) / B); x++) for (let y = Math.floor((c[1] - s) / B); y <= Math.floor((c[1] + s) / B); y++) for (let z = Math.floor((c[2] - s) / B); z <= Math.floor((c[2] + s) / B); z++) fill(x, y, z);
    for (let x = -s; x <= s; x++) for (let y = -s; y <= s; y++) for (let z = -s; z <= s; z++) {
      for (const t of cells.get(key(c[0] + x, c[1] + y, c[2] + z)) ?? []) {
        if (seen.has(t)) continue;
        seen.add(t);
        const ids = [I[t * 3], I[t * 3 + 1], I[t * 3 + 2]], ps = ids.map((i) => at(i, P)), b = nearestOnTri(p, ps[0], ps[1], ps[2]);
        const q: V = [0, 1, 2].map((k) => b[0] * ps[0][k] + b[1] * ps[1][k] + b[2] * ps[2][k]) as V, d = sub(q, p), d2 = dot(d, d);
        if (d2 >= best) continue;
        best = d2;
        const v = ids[b[0] >= b[1] && b[0] >= b[2] ? 0 : b[1] >= b[2] ? 1 : 2];
        const n = norm([0, 1, 2].map((k) => b[0] * N[ids[0] * 3 + k] + b[1] * N[ids[1] * 3 + k] + b[2] * N[ids[2] * 3 + k]) as V);
        hit = { p: q, n, w: [W[v * 4], W[v * 4 + 1], W[v * 4 + 2], 0], o: O[v] };
      }
    }
    return hit;
  };
  return { nearest, empty: blocks.size === 0 };
}
export type Surface = ReturnType<typeof hostSurface>;

export interface Shoot { nodes: Hit[]; depth: number }
export interface Climb { step: number; len: number; top: number; up: number; wander: number; every: number; branch: number; nodes: number; crowd?: number }

/** Shoots from `starts` walked over the surface (see the top of the file); each shoot and branch on its own seeded
 * stream, so a longer walk (more amount) only adds to what a shorter one grew. */
export function climb(S: Surface, starts: Hit[], o: Climb, rng: Random): Shoot[] {
  const out: Shoot[] = [], queue = starts.map((s, i) => ({ s, d: norm(sub(UP, scale(s.n, dot(UP, s.n))), perpendicular(s.n)), len: o.len, id: `s${i}`, depth: 0 }));
  let budget = o.nodes;
  // (`crowd`: a shoot stops on entering a step-sized cell that many shoots have already passed through, so shoots
  // caught in a dead end, a crotch or a twig's end, do not pile leaves on one spot)
  const seen = new Map<string, number>();
  while (queue.length && budget > 0) {
    const q = queue.shift()!, r = rng.fork(q.id), nodes = [q.s];
    let { p, n } = q.s, d = q.d, arc = 0, kids = 0;
    while (arc < q.len && budget > 0) {
      budget--;
      let want = add(add(scale(d, 1.4), UP, o.up), [r.gaussian(), r.gaussian(), r.gaussian()], o.wander);
      want = norm(sub(want, scale(n, dot(want, n))), perpendicular(n));
      // (stuck, as in a fork's crotch or against a twig left out of the walk: turned aside a little, then more)
      let h: Hit | null = null, m = 0, moved: V = [0, 0, 0];
      for (const turn of [0, 0.7, -0.7, 1.4, -1.4]) {
        h = S.nearest(add(p, rotate(want, n, turn), o.step), o.step * 1.6);
        if (!h) continue;
        moved = sub(h.p, p); m = len(moved);
        if (m >= o.step * 0.25) break;
        h = null;
      }
      if (!h || h.p[1] > o.top) break;
      d = scale(moved, 1 / m); p = h.p; n = h.n; arc += m;
      nodes.push(h);
      if (p[1] < 0.01 && d[1] < 0) break;
      if (o.crowd) { const k = p.map((v) => Math.floor(v / o.step)).join(), c = (seen.get(k) ?? 0) + 1; seen.set(k, c); if (c > o.crowd) break; }
      if (q.depth < 3 && nodes.length % o.every === 0 && r.chance(o.branch)) {
        queue.push({ s: h, d: rotate(d, n, (r.chance(0.5) ? 1 : -1) * r.range(0.5, 1.1)), len: (q.len - arc) * r.range(0.4, 0.8), id: `${q.id}.${kids++}`, depth: q.depth + 1 });
      }
    }
    if (nodes.length >= 3) out.push({ nodes, depth: q.depth });
  }
  return out;
}

/** A leaf (or blossom, or strand) card on one atlas cell: the stalk at its bottom centre, `dir` toward its tip,
 * `face` its upper side, `fold` raising its edges into a shallow V. */
export function card(b: MeshBuilder, S0: V, dir: V, face: V, L: number, W: number, cell: readonly [number, number], w: Wind, occ: number, tint: number, fold = 0.2, lean = false) {
  const side = norm(cross(dir, face), perpendicular(dir)), G = LEAF_ATLAS_GRID, ids: number[] = [], xs = lean ? [-1, 1] : [-1, 0, 1];
  const at = (row: number, x: number) => add(add(add(S0, dir, L * row), side, x * W * 0.5), face, fold * W * 0.5 * Math.abs(x));
  // (never into the ground)
  for (const row of [0, 1]) for (const x of [-1, 1]) if (at(row, x)[1] < 0.002) return;
  for (let row = 0; row < 2; row++) for (const x of xs) {
    const p = at(row, x), nn = norm(add(face, side, -x * fold));
    const v = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], (cell[0] + 0.5 + x * 0.5) / G, (cell[1] + row) / G, w[0], w[1], w[2], Math.min(1, 0.15 + 0.7 * row + 0.15 * Math.abs(x)));
    b.setOcclusion(v, occ); b.setTint(v, tint); ids.push(v);
  }
  const k = xs.length;
  for (let j = 0; j < k - 1; j++) { b.triangleFacing(ids[j], ids[j + 1], ids[j + 1 + k], face); b.triangleFacing(ids[j], ids[j + 1 + k], ids[j + k], face); }
}

/** A stem through surface points, lifted off the surface by its own radius and a little more. */
export function stem(b: MeshBuilder, nodes: Hit[], r0: number, r1: number, sides: number, tint: number, sway = (_t: number) => 0) {
  const n = nodes.length, start = b.vertexCount, rad = nodes.map((_, i) => lerp(r0, r1, i / (n - 1)));
  const pts = nodes.map((h, i) => add(h.p, h.n, rad[i] + 0.0025));
  tube(b, pts, rad, sides, (i) => { const w = nodes[i].w; return [w[0], w[1] + sway(i / (n - 1)), w[2], 0]; }, (i) => nodes[i].o);
  for (let v = start; v < b.vertexCount; v++) b.setTint(v, tint);
}

/** Points along a hanging rope from A to B of `slack` times their distance (a catenary; a straight line when the ends
 * are nearly one above the other). */
export function catenary(A: V, B: V, slack: number, n: number): V[] {
  const dx = B[0] - A[0], dz = B[2] - A[2], dv = B[1] - A[1], h = Math.hypot(dx, dz), L = slack * Math.hypot(h, dv);
  if (h < 0.05) return Array.from({ length: n }, (_, i) => add(A, sub(B, A), i / (n - 1)));
  // (2a sinh(h / 2a) is the rope's length less its rise, falling as a grows: halve the range in log a)
  const s = Math.sqrt(Math.max(L * L - dv * dv, h * h * 1.0001));
  let lo = Math.log(h / 60), hi = Math.log(h * 1e3);
  for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2, a = Math.exp(m); if (2 * a * Math.sinh(h / (2 * a)) > s) lo = m; else hi = m; }
  const a = Math.exp((lo + hi) / 2), x0 = h / 2 - a * Math.atanh(clamp(dv / L, -0.999, 0.999));
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1), x = h * t;
    return [A[0] + dx * t, Math.max(0.015, A[1] + a * (Math.cosh((x - x0) / a) - Math.cosh(x0 / a))), A[2] + dz * t] as V;
  });
}

/** One wind value between two. */
export const mixW = (a: Wind, b: Wind, t: number): Wind => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), t < 0.5 ? a[2] : b[2], 0];

/**
 * Grows a host's epiphytes onto it (see the top of the file). `detail` thins them (moss cushions only above 0.4),
 * `season` turns and drops a deciduous creeper's leaves as the host's own. The host's parts are kept, the epiphytes
 * appended: its cluster cards on the atlas's right-hand column move one column left (that column is the epiphytes').
 */
export function growEpiphytes(host: PlantGeometry, r: Recipe, detail: number, season: number): PlantGeometry {
  const bark = host.parts.bark, list = r.epiphytes ?? [];
  // (a vine kind's entries name the climber it grows itself, on its own invisible support: vine-kind.ts)
  if (r.kind === 'vine') return host;
  if (!bark || !list.length) return host;
  const stems = new MeshBuilder(1024, 1024, { tint: true }), lb = new MeshBuilder(1024, 1024, { tint: true });
  const H = Math.max(0.05, host.bounds.max[1]), su = r.surface, tree = r.kind === 'tree' || r.kind === 'bush', rock = r.kind === 'rock';
  // (lower detail: fewer, larger leaves, two triangles each below 0.5; stems through fewer of their points, thinner
  // branches left out below 0.3)
  const keep = detail >= 1 ? 1 : clamp(detail, 0.16, 1), sides = detail >= 0.45 ? 4 : 3, skip = Math.max(1, Math.round(0.75 / Math.max(0.05, detail))), lean = detail < 0.5;
  // (the epiphytes' share of the host kind's triangle cap)
  const cap = tree ? 22000 : rock ? 4400 : 4500;
  const used = () => stems.triangleCount + lb.triangleCount;
  const surfaces = new Map<string, Surface>();
  const surface = (minR: number, h = 0.09) => { const k = `${minR} ${h}`; let s = surfaces.get(k); if (!s) surfaces.set(k, (s = hostSurface(bark, minR, h))); return s; };
  const mossDir: V = [Math.sin((su.mossSide ?? 0) * RAD), 0, -Math.cos((su.mossSide ?? 0) * RAD)];
  list.forEach((e: Epiphyte, k) => {
    const rng = createRandom((Math.imul(r.seed, 2654435761) + Math.imul(e.seed, 40503) + k) >>> 0, 'epiphyte').fork(e.type), a = e.amount;
    if (a <= 0) return;
    if (e.type === 'moss') {
      // Cushions: low domes of two offset layers on the moss cell, where moss would gather (upper faces, the moss
      // side, low down, in seeded patches).
      if (detail <= 0.4) return;
      const patch = waves(rng.fork('patch'), 6, 2), hgt = su.mossHeight ?? e.height;
      const want = Math.round(a * (tree ? 420 : 220) * detail);
      const at = surfacePoints(bark, rng.next(), want, (p, n) => a * 1.8 - 1.05 + 0.5 * n[1] + 0.4 * dot(n, mossDir) + 0.4 * (1 - smooth(0, hgt, p[1])) + 0.5 * patch(p[0] * 1.5, p[1] * 1.5, p[2] * 1.5) > 0.45 && p[1] > 0.01 && p[1] < Math.max(e.height, hgt) && n[1] > 0.3);
      const S = surface(0);
      for (const s of at) {
        if (used() > cap) break;
        const h = S.nearest(s.p, 0.05), w = h?.w ?? [0, 0, 0, 0], o = h?.o ?? 1, n = s.n, t1 = perpendicular(n), t2 = cross(n, t1);
        const R = rng.range(0.012, 0.032) * clamp(H / 3, 0.6, 1.4);
        if (s.p[1] < R * 1.2) continue;
        const rot = rng.float() * 6.283, tint = rng.float(), G = LEAF_ATLAS_GRID, [cx, cy] = EPI_CELL.tuft;
        for (const [rr, top, rim] of [[R, 0.14 * R, 0.002], [0.65 * R, 0.3 * R, 0.12 * R]]) {
          const c0 = add(s.p, n, top), centre = lb.vertex(c0[0], c0[1], c0[2], n[0], n[1], n[2], (cx + 0.5) / G, (cy + 0.5) / G, w[0], w[1], w[2], 0);
          lb.setOcclusion(centre, o); lb.setTint(centre, tint);
          const ring: number[] = [];
          for (let j = 0; j < 7; j++) {
            const an = rot + (j / 7) * 6.283, dir = add(scale(t1, Math.cos(an)), t2, Math.sin(an)), q = add(add(s.p, dir, rr * rng.range(0.85, 1.15)), n, rim), nn = norm(add(n, dir, 0.25));
            const v = lb.vertex(q[0], q[1], q[2], nn[0], nn[1], nn[2], (cx + 0.5 + 0.47 * Math.cos(an)) / G, (cy + 0.5 + 0.47 * Math.sin(an)) / G, w[0], w[1], w[2], 0);
            lb.setOcclusion(v, o * 0.85); lb.setTint(v, tint); ring.push(v);
          }
          for (let j = 0; j < 7; j++) lb.triangleFacing(centre, ring[j], ring[(j + 1) % 7], n);
        }
      }
      return;
    }
    if (e.type === 'hanging-moss') {
      // Beard lichen: crossed strand cards hanging from the undersides of limbs, swaying more toward their ends.
      if (!tree) return;
      const want = Math.round(a * 220 * detail), S = surface(0);
      const at = surfacePoints(bark, rng.next(), want * 3, (p, n) => n[1] < 0.25 && p[1] > Math.min(1.5, H * 0.3) && p[1] < Math.max(e.height, 1));
      let made = 0;
      for (const s of at) {
        if (made >= want || used() > cap) break;
        const h = S.nearest(s.p, 0.05);
        if (!h || h.w[1] < 0.12) continue;
        made++;
        const L = rng.range(0.15, 0.55) * (0.6 + 0.6 * a) * clamp(H / 6, 0.8, 2), yaw = rng.float() * 3.1416, tint = rng.float(), bend = rng.range(-0.15, 0.15);
        strandCard(lb, s.p, L, yaw, tint, bend, h, lean);
      }
      return;
    }
    // Climbers.
    // (`mass`: a mantle. Longer steps over a coarser grid, three-sided stems through every third point, as the leaves
    // hide them, and on every point a few two-triangle leaves standing off the bark on short shoots, as old ivy's
    // flowering shoots stand out from a trunk; so the same triangles clothe several times the bark. At lower detail
    // the leaves thin as the square of the detail kept: a mantle seen from afar is mostly hidden by the crown.)
    const mass = e.mass ?? 0, wide = 1 + mass, liana = e.type === 'liana', S = surface(liana ? 0.05 : 0.025, 0.09 * wide);
    if (S.empty) return;
    const shoots = liana ? Math.round(1 + 2 * a) : Math.round((2 + 9 * a) * (1 + 2 * mass)), top = Math.min(e.height, H * 0.98);
    const ground = surfacePoints(bark, rng.next(), 12 + Math.round(24 * mass), (p, n) => p[1] > (liana ? 0.05 : 0.02) && p[1] < (rock ? Math.max(0.06, H * 0.25) : 0.35) && Math.abs(n[1]) < 0.7);
    // (a liana's thick stem starts 5 cm up, so on a tree's surface roots its foot does not dip under the floor)
    const starts = ground.slice(0, shoots).map((g) => S.nearest(g.p, 0.1)).filter((h): h is Hit => !!h);
    const step = (rock ? 0.04 : 0.05) * wide, per = mass ? 1 + Math.round(2 * mass) : 0, nodeCap = Math.floor((cap - used()) / (mass ? 2 + 2 * per : 11));
    const walked = climb(S, starts, { step, len: e.height * (rock ? 2.2 : 1.5) * lerp(0.35, 1, a), top, up: (rock ? 0.55 : 0.9) * (1 - 0.45 * mass), wander: 0.35, every: 5, branch: liana ? 0.1 : 0.2 + 0.4 * a, nodes: nodeCap, crowd: mass ? 3 : 0 }, rng.fork('walk'));
    // (a split leaf is an aroid's, a monstera's: four times the size, 45 to 75 cm cards on a liana's stout stem)
    const lr = rng.fork('leaves'), Lb = (liana ? 0.15 : e.type === 'creeper' ? 0.1 : 0.09) * (e.leaf === 'round' ? 0.75 : e.leaf === 'split' ? 4 : 1);
    // (`always`: a main shoot's tip keeps its leaf at every detail, so the outline holds)
    const leafAt = leafMaker(lb, e, lr, keep, season, lean);
    clothe(walked, stems, lb, e, lr, leafAt, { mass, skip, keep, sides, detail, Lb, wide, season });
    // (an aroid hugs its host's trunk: no ropes slung between limbs)
    if (!liana || !tree || e.leaf === 'split') return;
    // Drapes: woody ropes slung between two limbs, sagging well below both, swaying most at their middle. (A rope
    // from a limb straight down to the ground hung as a taut vertical wire well out from the trunk, so none is drawn:
    // a real liana reaches the ground along the trunk, which the climbing stems above already are.)
    const SL = surface(0.03), limbs = surfacePoints(bark, rng.next(), 120, (p, n) => p[1] > 0.35 * H && p[1] < 0.9 * H && n[1] < 0.2).map((s) => SL.nearest(s.p, 0.06)).filter((h): h is Hit => !!h && h.w[1] > 0.08);
    const drapes = Math.round(2 + 7 * a), dr = rng.fork('drapes');
    for (let i = 0, made = 0; i < limbs.length && made < drapes && used() < cap; i++) {
      const A = limbs[i], segs = Math.max(5, Math.round(22 * detail));
      const G = limbs.find((B, j) => { const d = Math.hypot(B.p[0] - A.p[0], B.p[2] - A.p[2]); return j > i && d > 1.2 && d < 5 && Math.abs(B.p[1] - A.p[1]) < 0.6 * d; });
      if (!G) continue;
      made++;
      const pts = catenary(G.p, add(A.p, A.n, 0.02), dr.range(1.12, 1.4), segs);
      const nodes: Hit[] = pts.map((p, j) => { const t = j / (segs - 1); return { p, n: [0, 0, 0], w: mixW(G.w, A.w, t), o: lerp(G.o, A.o, t) }; });
      stem(stems, nodes, dr.range(0.02, 0.04), 0.014, sides + 1, 0.5, (t) => 0.55 * Math.sin(Math.PI * t));
      for (let j = 2; j < segs - 1; j += 3) {
        const h = nodes[j], t = norm(sub(nodes[j + 1].p, nodes[j - 1].p), UP), out = norm(cross(t, [dr.gaussian(), dr.gaussian(), dr.gaussian()]));
        h.n = out; h.w = [h.w[0], h.w[1] + 0.55 * Math.sin(Math.PI * j / (segs - 1)), h.w[2], 0];
        leafAt(h, t, j % 2 ? 1 : -1, Lb * 1.1);
      }
    }
  });
  if (!stems.vertexCount && !lb.vertexCount) return host;
  const parts = { ...host.parts };
  if (stems.vertexCount) parts.bark = join(bark, stems.build());
  if (lb.vertexCount) parts.leaves = join(host.parts.leaves && shiftCells(host.parts.leaves), lb.build());
  return assemble(parts);
}

/** A climber's leaf placer: `leafAt(h, t, side, L0, always, up)` sets one leaf (and, on a flowering climber, now and
 * then a blossom cluster) at surface point `h`, the stem running along `t`, on side `side` (±1), about `L0` long; a
 * share is skipped by `keep` and the season may drop or turn it. `up` is the way the blade points and the light it
 * turns to (straight up on a host's bark; down along a hanging strand). */
export function leafMaker(lb: MeshBuilder, e: Epiphyte, lr: Random, keep: number, season: number, lean: boolean) {
  const look = VINE[e.type] ?? VINE.ivy, [lx, ly] = EPI_CELL.leaf;
  return (h: Hit, t: V, side: number, L0: number, always = false, up: V = UP) => {
    if (!lr.chance(keep) && !always) return;
    const sv = scale(norm(cross(h.n, t), perpendicular(h.n)), side), face = norm(add(add(h.n, up, -0.25), sv, lr.range(-0.3, 0.3)));
    let dir = add(add(sv, up, 0.9), t, 0.3);
    dir = norm(sub(dir, scale(face, dot(dir, face))));
    const [ks, tint] = leafSeason(season, look.mode, lr.float(), 0.85);
    if (!ks) return;
    const L = L0 * lr.range(0.75, 1.25) * ks * Math.min(1.35, 1 / Math.sqrt(keep));
    card(lb, add(add(h.p, h.n, 0.012), sv, L * 0.25), dir, face, L, L * (e.leaf === 'round' ? 0.9 : 1), [lx, ly], h.w, h.o, tint, lean ? 0 : 0.2, lean);
    if (e.type === 'flowering' && lr.chance(0.22)) {
      // (a blossom cluster: three or four small flowers fanned out at the node)
      for (let f = 0; f < 3 + lr.int(0, 1); f++) {
        const fd = norm(rotate(dir, face, lr.range(-1.2, 1.2)));
        card(lb, add(add(h.p, h.n, 0.02), fd, 0.01), fd, norm(add(face, fd, 0.4)), L * 0.45, L * 0.45, EPI_CELL.flower, h.w, h.o, lr.float(), 0.1, true);
      }
    }
  };
}

/** One hanging-moss strand from `top`: crossed cards (one when `lean`) `L` long on the strand cell, turned `yaw`,
 * bowed by `bend`, `wide` × L each side of its middle at the top, swaying more toward their ends from the wind of `h`. */
export function strandCard(lb: MeshBuilder, top: V, L: number, yaw: number, tint: number, bend: number, h: Hit, lean: boolean, wide = 0.3) {
  for (let c = 0; c < (lean ? 1 : 2); c++) {
    const across: V = [Math.cos(yaw + c * 1.5708), 0, Math.sin(yaw + c * 1.5708)], face = cross(across, UP), ids: number[] = [];
    for (let i = 0; i < 4; i++) {
      const t = i / 3, centre = add(add(top, UP, -L * t), face, L * bend * t * t), half = L * wide * (1 - 0.45 * t);
      for (const x of [-1, 1]) {
        const p = add(centre, across, x * half), [cx, cy] = EPI_CELL.strand, G = LEAF_ATLAS_GRID;
        const v = lb.vertex(p[0], p[1], p[2], face[0], face[1], face[2], (cx + 0.5 + x * 0.5 * (1 - 0.45 * t)) / G, (cy + 1 - t) / G, h.w[0], h.w[1] + 0.35 * t, h.w[2], t);
        lb.setOcclusion(v, h.o * lerp(1, 0.8, t)); lb.setTint(v, tint); ids.push(v);
      }
    }
    for (let i = 0; i < 3; i++) { const q = i * 2; lb.triangleFacing(ids[q], ids[q + 1], ids[q + 3], face); lb.triangleFacing(ids[q], ids[q + 3], ids[q + 2], face); }
  }
}

/** Options for clothing walked shoots: see growEpiphytes. */
export interface Clothe { mass: number; skip: number; keep: number; sides: number; detail: number; Lb: number; wide: number; season: number }

/** A climber's walked shoots as stems (into `stems`) and leaves (into `lb`): a line of alternate leaves, or with
 * `mass` a mantle of leaves on short shoots (see growEpiphytes). */
export function clothe(walked: Shoot[], stems: MeshBuilder, lb: MeshBuilder, e: Epiphyte, lr: Random, leafAt: ReturnType<typeof leafMaker>, o: Clothe) {
  const { mass, skip, keep, sides, detail, Lb, wide, season } = o, liana = e.type === 'liana', look = VINE[e.type] ?? VINE.ivy, [lx, ly] = EPI_CELL.leaf;
  const per = mass ? 1 + Math.round(2 * mass) : 0;
  for (const sh of walked) {
    const n = sh.nodes.length, nodes = sh.nodes.filter((_, i) => i % (mass ? skip * 3 : skip) === 0 || i === n - 1);
    if (nodes.length >= 2 && (detail >= 0.3 || sh.depth < (detail > 0.15 ? 2 : 1))) stem(stems, nodes, (liana ? 0.022 : 0.0045) * Math.pow(0.75, sh.depth), liana ? 0.008 : 0.002, liana ? sides + 1 : mass ? 3 : sides, 0.5);
    if (mass) for (let i = 1; i < n; i++) {
      const h = sh.nodes[i], t = norm(sub(sh.nodes[Math.min(n - 1, i + 1)].p, sh.nodes[i - 1].p), UP), side = norm(cross(h.n, t), perpendicular(h.n));
      for (let c = 0; c < per; c++) {
        if (!lr.chance(keep * keep)) continue;
        const [ks, tint] = leafSeason(season, look.mode, lr.float(), 0.85), off = lr.float() ** 2 * 0.5 * mass, sv = lr.range(-1, 1);
        if (!ks) continue;
        const face = norm(add(add(h.n, UP, lr.range(-0.5, 0.3)), side, lr.range(-0.6, 0.6)));
        let dir = add(add(add(scale(side, sv), UP, lr.range(-0.6, 0.9)), h.n, off * 3), t, 0.3);
        dir = norm(sub(dir, scale(face, dot(dir, face))), UP);
        const L = Lb * wide * lr.range(0.75, 1.25) * ks * Math.min(1.35, 1 / Math.sqrt(keep));
        card(lb, add(add(h.p, h.n, 0.012 + off), side, sv * L * 0.4), dir, face, L, L * (e.leaf === 'round' ? 0.9 : 1), [lx, ly], h.w, Math.min(1, h.o * (1 + off)), tint, 0, true);
      }
    }
    else for (let i = 1; i < n; i++) {
      const front = i / (n - 1), t = norm(sub(sh.nodes[Math.min(n - 1, i + 1)].p, sh.nodes[i - 1].p), UP);
      // (leaves alternate; denser toward the growing front, smaller at the very tip; a liana's few and big, an aroid's
      // three times as big and as far apart)
      if (lr.float() > lerp(0.5, 1, smooth(0.5, 1, front)) * (liana ? (e.leaf === 'split' ? 0.08 : 0.25) : 1)) continue;
      leafAt(sh.nodes[i], t, i % 2 ? 1 : -1, Lb * lerp(1, 0.6, smooth(0.8, 1, front)), i === n - 1);
    }
  }
}

/** A copy of a host's leaves with every card on the atlas's right-hand column moved one column left. */
function shiftCells(m: MeshData): MeshData {
  const uv = m.uvs.slice(), I = m.indices, edge = 1 - 1 / LEAF_ATLAS_GRID - 1e-6, moved = new Uint8Array(uv.length / 2);
  for (let t = 0; t < I.length; t += 3) if (uv[I[t] * 2] >= edge && uv[I[t + 1] * 2] >= edge && uv[I[t + 2] * 2] >= edge) moved[I[t]] = moved[I[t + 1]] = moved[I[t + 2]] = 1;
  for (let v = 0; v < moved.length; v++) if (moved[v]) uv[v * 2] -= 1 / LEAF_ATLAS_GRID;
  return { ...m, uvs: uv };
}

/** Two meshes as one (b's indices moved past a's vertices; a's tint kept only if both have it, else b's dropped). */
function join(a: MeshData | undefined, b: MeshData): MeshData {
  if (!a) return b;
  const nv = a.positions.length / 3, cat = <T extends Float32Array | Uint32Array>(x: T, y: T, C: new (n: number) => T) => { const o = new C(x.length + y.length); o.set(x); o.set(y, x.length); return o; };
  const idx = b.indices.map((i) => i + nv);
  const m: MeshData = {
    positions: cat(a.positions, b.positions, Float32Array), normals: cat(a.normals, b.normals, Float32Array), uvs: cat(a.uvs, b.uvs, Float32Array),
    wind: cat(a.wind, b.wind, Float32Array), occlusion: cat(a.occlusion, b.occlusion, Float32Array), indices: cat(a.indices, idx, Uint32Array),
  };
  if (a.tint && b.tint) m.tint = cat(a.tint, b.tint, Float32Array);
  // (the host bark's joint array kept, zeros for b's vertices: the bark shader's collar cross-fade, see geometry.ts)
  if (a.joint) m.joint = cat(a.joint, b.joint ?? new Float32Array(b.positions.length / 3 * 4), Float32Array);
  return m;
}
