// Rocks: boulders, blocks, slabs, standing stones, sandstone outcrops, drystone walls, rubble heaps and pebble beds,
// one mesh each (the `bark` part, so a scanned stone pack loads as a bark pack does; tint about 1 marks it as stone).
//
// A rounded stone (`boulder`, and the pebbles of a `bed`) starts as an icosphere bent a little toward a cube (Barr's
// superquadric, "Superquadrics and Angle-Preserving Transformations", IEEE CG&A 1981), pushed in and out by a smooth
// noise, then lightly smoothed by Taubin's lambda/mu filter (Taubin, "A Signal Processing Approach to Fair Surface
// Design", SIGGRAPH 1995). An angular stone (`block`, `pillar`, `slab`, the blocks of an `outcrop` or `wall` and the
// rubble of a `heap`) starts as a box whose edges are rounded to `wear` of its least half-size. Both are then cut flat
// by seeded planes (fracture faces), and shaded with split normals across creases sharper than about 50 degrees, so a
// fracture's edge reads sharp and a weathered curve smooth.
//
// The forms follow a field geologist's description of sedimentary rock (Tucker, "Sedimentary Rocks in the Field",
// 4th ed., Wiley 2011; Twidale, "Granite Landforms", Elsevier 1982, for joint-bounded blocks): beds of varying
// thickness stacked into stepped ledges, softer beds weathered back into undercuts below harder ones, vertical joints
// cutting each bed into blocks, the whole tilted by its dip, rubble fallen at its foot; a slab is a bedded plate, its
// broken sides showing the layers. Stones in a heap or bed are dropped largest first onto a height field of those
// already down, so each one rests on the ground or on another and none floats; sizes in a bed follow a power law
// (Turcotte, "Fractals and Fragmentation", J. Geophys. Res. 1986), many small ones to a few large.
import { MeshBuilder, assemble, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { RockStructure } from './recipe';
import { clamp, dot, norm, rotate, smooth, RAD, type V } from './kit';
import { waves } from './attach';
import { growCrystals } from './crystal';

type Mesh = { P: V[]; t: number[]; N?: V[] };
interface Stone extends Mesh { shade: number; tint: number; soft?: boolean; hide?: boolean; uv?: (p: V) => number }

/** An icosphere of unit radius: `level` times subdivided (20 × 4^level triangles), vertices shared, with each
 * vertex's neighbours (for the smoothing). Cached by level. */
const icos = new Map<number, Mesh & { nb: Set<number>[] }>();
function icosphere(level: number) {
  const hit = icos.get(level);
  if (hit) return hit;
  const g = (1 + Math.sqrt(5)) / 2;
  const p: V[] = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map((v) => norm(v as V));
  let t = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let l = 0; l < level; l++) {
    const mid = new Map<number, number>(), next: number[] = [];
    const m = (a: number, b: number) => {
      const k = a < b ? a * 65536 + b : b * 65536 + a;
      let i = mid.get(k);
      if (i === undefined) { i = p.push(norm([(p[a][0] + p[b][0]) / 2, (p[a][1] + p[b][1]) / 2, (p[a][2] + p[b][2]) / 2])) - 1; mid.set(k, i); }
      return i;
    };
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i + 1], t[i + 2]], ab = m(a, b), bc = m(b, c), ca = m(c, a);
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    t = next;
  }
  const nb: Set<number>[] = p.map(() => new Set());
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { nb[t[i + k]].add(t[i + (k + 1) % 3]); nb[t[i + k]].add(t[i + (k + 2) % 3]); }
  const out = { P: p, t, nb };
  icos.set(level, out);
  return out;
}

/** A box of half-sizes A, its edges rounded to radius R (m), each face a grid of up to `s` segments a side (fewer
 * along its shorter sides) whose outer rows lie on the rounding's tangent lines (so a round edge spans two
 * segments); `ys`, if given, the inner lines of y. N: each vertex's outward direction. */
function box(A: V, R: number, s: number, ys?: number[]): Mesh {
  const big = Math.max(A[0], A[1], A[2]), L = [0, 1, 2].map((k) => {
    const e = clamp(R / A[k], 0.03, 0.45), band = 1 - e, sk = s < 3 ? s : Math.max(3, Math.round(s * Math.sqrt(A[k] / big)));
    if (k === 1 && ys) return [-1, -band, ...ys.filter((y) => Math.abs(y) < band - 0.01), band, 1];
    return sk < 3 ? (sk < 2 ? [-1, 1] : [-1, 0, 1]) : [-1, ...Array.from({ length: sk - 1 }, (_, i) => band * (2 * i / (sk - 2) - 1)), 1];
  });
  const P: V[] = [], N: V[] = [], t: number[] = [], ids = new Map<string, number>();
  const at = (k: number[]) => {
    let i = ids.get(k.join());
    if (i === undefined) {
      const C = k.map((j, a) => L[a][j] * A[a]), inner = C.map((c, a) => clamp(c, -(A[a] - R), A[a] - R)), d = C.map((c, a) => c - inner[a]), l = Math.hypot(d[0], d[1], d[2]);
      i = P.push(inner.map((c, a) => c + (l > 1e-9 ? d[a] * R / l : 0)) as V) - 1;
      N.push(norm(d as V, norm(C as V)));
      ids.set(k.join(), i);
    }
    return i;
  };
  for (let a = 0; a < 3; a++) for (const side of [0, L[a].length - 1]) {
    const b = (a + 1) % 3, c = (a + 2) % 3;
    for (let i = 0; i + 1 < L[b].length; i++) for (let j = 0; j + 1 < L[c].length; j++) {
      const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([u, v]) => { const k = [0, 0, 0]; k[a] = side; k[b] = u; k[c] = v; return at(k); });
      t.push(...(side ? [q[0], q[1], q[2], q[0], q[2], q[3]] : [q[0], q[2], q[1], q[0], q[3], q[2]]));
    }
  }
  return { P, t, N };
}

/** A column round the y axis (a lathe): rings at heights `ys`, `M` points a ring at radius rad(y, angle, ring), shut
 * at the top by a point `cap` m above the last ring's middle; open below, where it stands in the ground. Wound so
 * its faces look outward. */
function lathe(ys: number[], M: number, rad: (y: number, a: number, i: number) => number, cap: number): Mesh {
  const P: V[] = [], t: number[] = [];
  ys.forEach((y, i) => { for (let j = 0; j < M; j++) { const a = (j / M) * 6.283185, R = rad(y, a, i); P.push([Math.cos(a) * R, y, Math.sin(a) * R]); } });
  for (let i = 0; i + 1 < ys.length; i++) for (let j = 0; j < M; j++) {
    const a = i * M + j, b = i * M + ((j + 1) % M);
    t.push(a, a + M, b, b, a + M, b + M);
  }
  const last = (ys.length - 1) * M, mid: V = [0, ys[ys.length - 1] + cap, 0];
  for (let j = 0; j < M; j++) { mid[0] += P[last + j][0] / M; mid[2] += P[last + j][2] / M; }
  const top = P.push(mid) - 1;
  for (let j = 0; j < M; j++) t.push(last + j, top, last + ((j + 1) % M));
  return { P, t };
}

/** Cuts P flat by a plane of normal `dir` lying `depth` (m) in from its farthest point: a fracture face. */
function cut(P: V[], dir: V, depth: number) {
  let far = -Infinity;
  for (const p of P) far = Math.max(far, dot(p, dir));
  for (const p of P) {
    const e = dot(p, dir) - far + depth;
    if (e > 0) { p[0] -= dir[0] * e; p[1] -= dir[1] * e; p[2] -= dir[2] * e; }
  }
}

const extent = (P: V[], k: number) => { let lo = Infinity, hi = -Infinity; for (const p of P) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return [lo, hi]; };

/** Grows a rock recipe's stones into one mesh. */
export function growRock(s: RockStructure, detail: number, rng: Random): PlantGeometry {
  const form = s.form ?? 'boulder', layered = form === 'outcrop' || form === 'wall', bed = form === 'bed', arranged = ['slabs', 'steps', 'scree', 'tower', 'mound'].includes(form);
  const lod = (detail < 0.7 ? 1 : 0) + (detail < 0.25 ? 1 : 0), many = !layered && (s.count > 1 || form === 'heap' || bed);
  // (a big scatter of the cheapest stones keeps a share of them, the largest, at lower detail)
  let n = many ? Math.max(1, s.count) : 1;
  let level = s.subdiv;
  while (level > 0 && (n + (s.split ? 1 : 0)) * 20 * Math.pow(4, level) > 5200) level--;
  // (the largest kept)
  const keep = level === 0 && detail < 1 ? Math.max(1, Math.ceil(n * Math.min(1, detail * 0.95))) : n;
  level = Math.max(Math.min(level, n > 12 ? 0 : 1), level - lod);
  const segs = (count: number, most: number, budget = 5000) => Math.max(1, Math.min(most, Math.floor(Math.sqrt(budget / (12 * count)))) - lod);
  const pr = s.prism ?? 0, pt = s.point ?? 0, stones: Stone[] = [], vary = (r: Random) => ({ shade: 1 - s.tintVary * 0.45 * Math.pow(r.float(), 1.5), tint: 1 + (r.float() - 0.5) * 0.09 * s.tintVary });

  /** One stone of half-sizes A, centred on the origin: rounded or angular, roughened, cut, terraced, smoothed. */
  const shape = (r: Random, A: V, angular: boolean, seg: number, facets: number): Mesh => {
    const noise = waves(r.fork('noise')), fine = waves(r.fork('fine'), 7, 2), mn = Math.min(A[0], A[1], A[2]);
    let m: Mesh;
    if (angular) {
      // (a slab's broken sides show its beds: rows of y at each bed's top and bottom, each bed set in or out a little)
      const beds = form === 'slab' ? Math.max(2, s.beds) : 0, ys: number[] = [], inset = Array.from({ length: beds }, () => r.float());
      for (let k = 1; k < beds; k++) ys.push(-1 + 2 * k / beds - 0.05, -1 + 2 * k / beds + 0.05);
      m = box(A, s.wear * mn * 0.9, seg, beds ? ys : undefined);
      // (pushed along its outward direction by noise of a wavelength set by its middle size, so a tall stone gets
      // several bumps up its height and a thin one is not blown up)
      const sc = Math.cbrt(A[0] * A[1] * A[2]), amp = s.roughness * Math.min(mn * 0.5, sc * 0.16);
      m.P.forEach((p, i) => {
        const nn = m.N![i], d = amp * (noise(p[0] / sc, p[1] / sc, p[2] / sc) + 0.4 * (0.35 - Math.abs(fine(p[0] * 3 / sc, p[1] * 3 / sc, p[2] * 3 / sc))));
        // (a standing stone narrows toward its top, a stalagmite (`point` without `prism`) further; the height share
        // kept from going below 0, as rounding can put a foot vertex a hair under -A[1] and a negative power is NaN)
        let w = form === 'pillar' ? 1 - 0.38 * Math.pow(Math.max(0, p[1] / A[1] + 1) / 2, 1.5) * (1 - pr) * (1 + 1.5 * pt) : 1;
        // (a slab is no sawn plate: its thickness swells and thins over its length by a broad noise, and its outline
        // bulges and bays, as a bed's broken edge does (Tucker 2011))
        if (form === 'slab') { p[1] *= 1 + 0.6 * noise(p[0] / A[0] * 0.8 + 5, 0.5, p[2] / A[2] * 0.8); w *= 1 + 0.14 * noise(p[0] / A[0] * 1.3, 7.5, p[2] / A[2] * 1.3); }
        if (beds && Math.abs(p[1]) < A[1] * 0.999) w *= 1 - s.strata * 0.07 * mn / Math.max(A[0], A[2]) * inset[clamp(Math.floor((p[1] / A[1] + 1) / 2 * beds), 0, beds - 1)];
        p[0] = p[0] * w + nn[0] * d; p[1] += nn[1] * d; p[2] = p[2] * w + nn[2] * d;
      });
    } else {
      const ico = icosphere(level), e = form === 'boulder' ? 0.8 : 1;
      m = { P: ico.P.map((v) => {
        const d = 1 + s.roughness * (0.3 * noise(v[0] * 1.4, v[1] * 1.4, v[2] * 1.4) + 0.12 * (0.35 - Math.abs(fine(v[0] * 4, v[1] * 4, v[2] * 4))));
        const q = norm(v.map((x) => Math.sign(x) * Math.pow(Math.abs(x), e)) as V);
        return [q[0] * d * A[0], q[1] * d * A[1], q[2] * d * A[2]] as V;
      }), t: ico.t };
    }
    const P = m.P;
    // (fracture faces, never from below; a slab's round its outline only, a standing stone's top weathered aslant)
    for (let c = 0; c < facets; c++) {
      const dir = norm([r.gaussian(), form === 'slab' ? r.range(-0.15, 0.15) : r.range(-0.25, 1), r.gaussian()]);
      let far = 0;
      for (const p of P) far = Math.max(far, dot(p, dir));
      cut(P, dir, far * s.cutDepth * r.range(0.35, 1));
    }
    if (form === 'pillar') cut(P, norm([r.gaussian() * 0.6, 1, r.gaussian() * 0.6]), A[1] * r.range(0.08, 0.2) * (1 - 0.8 * pr));
    // (`prism`: a basalt column, cut to a hexagon by six vertical joint planes, as the joints of a cooling lava flow
    // meet at about 120 degrees (Goehring and Morris, "Scaling of columnar joints in basalt", J. Geophys. Res. 113, 2008))
    for (let c = 0; c < (pr ? 6 : 0); c++) {
      const dir: V = [Math.cos(c * 1.0472 + 0.5236), 0, Math.sin(c * 1.0472 + 0.5236)];
      let far = 0;
      for (const p of P) far = Math.max(far, dot(p, dir));
      cut(P, dir, far - mn);
    }
    // (`point`: a quartz crystal's termination, six faces over the prism's six meeting in a point at its top (Klein
    // and Dutrow, "Manual of Mineral Science", 2007))
    for (let c = 0; c < (pt ? 6 : 0); c++) {
      const dir = norm([Math.cos(c * 1.0472 + 0.5236), 0.75, Math.sin(c * 1.0472 + 0.5236)]);
      let far = -Infinity;
      for (const p of P) far = Math.max(far, dot(p, dir));
      cut(P, dir, far - A[1] * dir[1]);
    }
    // (strata on a rounded stone: the height pulled toward ledges a third of the half-height apart, the sides ridged)
    if (s.strata > 0 && !angular) {
      const step = A[1] * 0.76, ph = r.float();
      for (const p of P) {
        const t = p[1] / step + ph, f = t - Math.floor(t);
        p[1] += s.strata * step * 0.45 * (smooth(0.15, 0.85, f) - f);
        const w = 1 + s.strata * 0.05 * Math.cos(t * 6.283);
        p[0] *= w; p[2] *= w;
      }
    }
    // (Taubin smoothing on a rounded stone: a shrinking step then an inflating one, `smoothing` × 4 pairs; not on a
    // bare icosahedron, whose twelve corners it would only pull in, so a far bed keeps its stones' size)
    if (!angular && level > 0) {
      const nb = icosphere(level).nb;
      for (let it = 0; it < Math.round(s.smoothing * 4) * 2; it++) {
        const lam = it % 2 ? -0.53 : 0.5, avg = P.map((_, i) => {
          const a: V = [0, 0, 0];
          for (const j of nb[i]) { a[0] += P[j][0]; a[1] += P[j][1]; a[2] += P[j][2]; }
          return a.map((x) => x / nb[i].size) as V;
        });
        for (let i = 0; i < P.length; i++) for (let c = 0; c < 3; c++) P[i][c] += lam * (avg[i][c] - P[i][c]);
      }
    }
    // (`fracture`: a few large broken faces cut after the smoothing, so they stay flat with sharp edges while the rest
    // of the stone keeps its weathered round, as a glacial erratic's joint faces (Benn and Evans, "Glaciers and
    // Glaciation", 2nd ed., 2010); spread round the stone by the golden angle, none from below. `conch` hollows each
    // into a shallow shell, deepest in its middle, the conchoidal fracture of glass and flint)
    const nf = s.fracture ?? 0, fr = nf ? r.fork('fracture') : r, a0 = nf ? fr.float() * 6.283 : 0;
    for (let c = 0; c < nf; c++) {
      const az = a0 + c * 2.39996, el = fr.range(-0.15, 0.8), dir: V = [Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)];
      let far = 0, rim = 0;
      for (const p of P) far = Math.max(far, dot(p, dir));
      const lv = far * (1 - fr.range(0.2, 0.42) * (0.6 + s.cutDepth * 2)), off = (p: V) => Math.hypot(p[0] - dir[0] * dot(p, dir), p[1] - dir[1] * dot(p, dir), p[2] - dir[2] * dot(p, dir));
      for (const p of P) if (dot(p, dir) > lv) rim = Math.max(rim, off(p));
      const bow = (s.conch ?? 0) * 0.14 * rim;
      for (const p of P) {
        const q = off(p), e = dot(p, dir) - lv + (q < rim ? bow * (1 - (q / rim) ** 2) : 0);
        if (e > 0) { p[0] -= dir[0] * e; p[1] -= dir[1] * e; p[2] -= dir[2] * e; }
      }
    }
    return m;
  };
  const turn = (P: V[], axis: V, lean: number, yaw: number) => { for (const p of P) { const q = rotate(rotate(p, axis, lean), [0, 1, 0], yaw); p[0] = q[0]; p[1] = q[1]; p[2] = q[2]; } };
  const move = (P: V[], o: V) => { for (const p of P) { p[0] += o[0]; p[1] += o[1]; p[2] += o[2]; } };

  // Round 25's arrangements, each its own seeded stream (rng.fork(form)), so no other form's draws move.
  function arrange() {
    const r = rng.fork(form), lump = waves(r.fork('noise'));
    if (form === 'slabs' || form === 'steps') {
      // `slabs`: `count` thin plates laid level one on another, each turned and shifted a little (`spread` m), a
      // stack of slates; `steps`: `count` thick slabs, each `size` m less deep than the one under it and all flush
      // at the back, so each rests wholly on the one below and its front edge is a level tread rising away from the
      // viewer (−z), a flight of stone steps. Each is set down on the last with its underside a quarter of its
      // thickness into the last one's top, so they touch with no gap; their outlines are broken by upright fracture
      // faces only, so no top is cut aslant.
      const steps = form === 'steps', nk = Math.max(1, Math.min(s.count, 12)), sg = segs(nk, 2 + s.subdiv), d = s.size;
      let top = 0;
      for (let k = 0; k < nk; k++) {
        const rk = r.fork(`s${k}`), th = s.size * s.height * (steps ? rk.range(0.9, 1.1) : rk.range(0.6, 1.4)), f = 1 - s.sizeVary * 0.5 * rk.float();
        const A: V = steps ? [s.size * s.elongation * rk.range(0.46, 0.52), th / 2, (d * (nk - k) + d * 0.2) / 2] : [s.size * Math.sqrt(s.elongation) * f / 2, th / 2, s.size / Math.sqrt(s.elongation) * f / 2];
        const st = shape(rk, A, true, sg, 0);
        for (let c = 0; c < s.facets; c++) {
          const a = steps ? (rk.chance(0.5) ? 0 : Math.PI) + rk.range(-0.5, 0.5) : rk.float() * 6.283, dir: V = [Math.cos(a), 0, Math.sin(a)];
          let far = 0;
          for (const p of st.P) far = Math.max(far, dot(p, dir));
          cut(st.P, dir, far * s.cutDepth * rk.range(0.35, 1));
        }
        turn(st.P, [0, 1, 0], 0, steps ? rk.range(-0.03, 0.03) : rk.range(-0.35, 0.35));
        const yc = k ? top + A[1] * 0.75 : A[1] * (1 - 2 * s.sink);
        move(st.P, steps ? [rk.range(-0.02, 0.02) * A[0], yc, nk * d / 2 - k * d - A[2]] : [rk.gaussian() * s.spread, yc, rk.gaussian() * s.spread]);
        top = yc + A[1];
        stones.push({ ...st, ...vary(rk), hide: steps && k > 0 });
      }
    } else if (form === 'scree') {
      // Scree: a talus cone of fines, its slope `dip` degrees (33, about the angle of repose, if 0), from an apex at
      // the back down to its foot `spread` m in front, concave toward the foot; on it `count` angular fragments sorted
      // by size down the slope, small at the top and large at the foot, as falling stones sort (Kirkby and Statham,
      // "Surface stone movement and scree formation", J. Geology 83, 1975), a few rolled out past the foot. Largest
      // first, each laid along the slope and set on the cone or on the fragments already there (a height field).
      const Rf = Math.max(0.3, s.spread), tn = Math.tan((s.dip || 33) * RAD), za = -Rf * 0.75, z0 = za - Rf / 2.5;
      const cone = (x: number, z: number) => { const dz = z - za, q = Math.hypot(x, dz < 0 ? dz * 2.5 : dz) / Rf; return q >= 1 ? 0 : tn * Rf * Math.pow(1 - q, 1.25) * (1 + 0.1 * lump(x * 2, 0, z * 2)); };
      const gc = 18 - 4 * lod, P: V[] = [], t: number[] = [], up: boolean[] = [];
      for (let i = 0; i <= gc; i++) for (let j = 0; j <= gc; j++) { const x = -Rf + (2 * Rf * i) / gc, z = z0 + ((Rf - z0) * j) / gc, h = cone(x, z); P.push([x, h > 0 ? h : -0.005, z]); up.push(h > 0); }
      for (let i = 0; i < gc; i++) for (let j = 0; j < gc; j++) {
        const a = i * (gc + 1) + j, b = a + gc + 1;
        if (up[a] || up[a + 1] || up[b] || up[b + 1]) t.push(a, a + 1, b, b, a + 1, b + 1);
      }
      stones.push({ P, t, shade: 0.55, tint: 1, soft: true });
      // (the field: the cone's height under each cell, raised by each fragment's top as it lands)
      const at = (x: number, z: number) => clamp(Math.floor((x + E) / cell), 0, G - 1) * G + clamp(Math.floor((z + E) / cell), 0, G - 1);
      for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) field[i * G + j] = cone((i + 0.5) * cell - E, (j + 0.5) * cell - E);
      const n = Math.min(s.count, Math.floor((5800 - t.length / 3) / (20 * Math.pow(4, level)))), frags: { x: number; z: number; sz: number; rf: Random }[] = [];
      for (let k = 0, tries = 0; k < n && tries < n * 30; tries++) {
        const rf = r.fork(`f${tries}`), x = rf.range(-1, 1) * Rf, z = za + rf.range(0.05, 1.12) * Rf, q = Math.hypot(x, z - za) / Rf;
        if (q > 1.12 || (q > 1 && !rf.chance(0.3))) continue;
        frags.push({ x, z, sz: s.size * (0.3 + 0.7 * Math.pow(Math.min(1, q), 1.4)) * rf.range(0.6, 1.25), rf });
        k++;
      }
      frags.sort((p, q) => q.sz - p.sz);
      const kept = detail < 1 ? Math.ceil(frags.length * Math.max(0.3, detail)) : frags.length;
      for (const { x, z, sz, rf } of frags.slice(0, kept)) {
        const el = rf.range(1, 1.7), A: V = [(sz / 2) * Math.sqrt(el), (sz / 2) * s.height * rf.range(0.6, 1.2), sz / 2 / Math.sqrt(el)];
        const st = shape(rf, A, false, 1, 3 + rf.int(0, 3));
        const e = 0.03, gx = (cone(x + e, z) - cone(x - e, z)) / (2 * e), gz = (cone(x, z + e) - cone(x, z - e)) / (2 * e), nn = norm([-gx, 1, -gz]);
        turn(st.P, [0, 1, 0], 0, rf.float() * 6.283);
        turn(st.P, norm([nn[2], 0, -nn[0]], [1, 0, 0]), Math.acos(nn[1]) + rf.range(-0.15, 0.15), 0);
        // (resting on what is under it: the most any spot of its footprint stands above the cone's own slope)
        const R0 = Math.max(A[0], A[2]) * 0.6, base = cone(x, z);
        let over = 0;
        for (const [u, v] of [[0, 0], [R0, 0], [-R0, 0], [0, R0], [0, -R0]]) over = Math.max(over, field[at(x + u, z + v)] - (base + gx * u + gz * v));
        const yc = base + Math.min(over, A[1] * 1.2) + A[1] * 0.65;
        move(st.P, [x, yc, z]);
        for (let i = Math.floor((x - R0 + E) / cell); i <= Math.floor((x + R0 + E) / cell); i++) for (let j = Math.floor((z - R0 + E) / cell); j <= Math.floor((z + R0 + E) / cell); j++) {
          if (i < 0 || j < 0 || i >= G || j >= G) continue;
          const u = (i + 0.5) * cell - E - x, v = (j + 0.5) * cell - E - z, q = 1 - (u * u + v * v) / (R0 * R0);
          if (q > 0) field[i * G + j] = Math.max(field[i * G + j], yc + gx * u + gz * v + A[1] * 0.8 * Math.sqrt(q));
        }
        stones.push({ ...st, ...vary(rf) });
      }
    } else if (form === 'tower') {
      // A sea stack: a column `size` m across and `height` × `size` tall of `beds` horizontal beds, the harder ones
      // standing out as ledges and the softer ones weathered back (by `strata`), narrowing upward, with a wave-cut
      // notch near its foot (Trenhaile, "The Geomorphology of Rock Coasts", 1987); `joints` upright joint faces cut
      // the whole height at once, so its sides are flat in places, as a stack is bounded by the joints it parted on.
      const nb = Math.max(2, s.beds), Ht = s.size * s.height, th = Array.from({ length: nb }, () => r.range(0.55, 1.45)), sum = th.reduce((a, b) => a + b, 0);
      const ys0: number[] = [0];
      for (const h of th) ys0.push(ys0[ys0.length - 1] + (h / sum) * Ht);
      const wid = th.map((_, k) => 1 + (k === 0 || r.chance(0.55) ? 1 : -1) * s.strata * r.range(0.05, 0.14)), hx = (s.size * Math.sqrt(s.elongation)) / 2, hz = s.size / Math.sqrt(s.elongation) / 2;
      const off = th.map(() => [r.range(-0.05, 0.05) * s.size, r.range(-0.05, 0.05) * s.size]), ys: number[] = [], bed: number[] = [], eps = Ht * 0.008, step = Ht / (34 - 10 * lod);
      for (let k = 0; k < nb; k++) {
        const a = ys0[k] + (k ? eps : -0.01 * Ht), b = ys0[k + 1] - (k < nb - 1 ? eps : 0), m = Math.max(1, Math.round((b - a) / step));
        for (let i = 0; i <= m; i++) { ys.push(a + ((b - a) * i) / m); bed.push(k); }
      }
      const M = 32 - 8 * lod;
      const st = lathe(ys, M, (y, a, i) => {
        const k = bed[i], c = Math.cos(a), sn = Math.sin(a), R = 1 / Math.hypot(c / hx, sn / hz), v = y / Ht;
        const notch = 1 - 0.35 * Math.exp(-(((Math.max(v, 0.06) - 0.06) / 0.05) ** 2));
        return off[k][0] * c + off[k][1] * sn + R * wid[k] * (1 - 0.22 * v) * notch * (1 + s.roughness * (0.22 * lump(c * 1.5, y / s.size * 0.8, sn * 1.5) + 0.12 * lump(c * 2 + 9, k * 2.3, sn * 2)));
      }, Ht * 0.03);
      for (let c = 0; c < s.joints; c++) {
        const a = r.float() * 6.283, dir: V = [Math.cos(a), 0, Math.sin(a)];
        let far = 0;
        for (const p of st.P) far = Math.max(far, dot(p, dir));
        cut(st.P, dir, far * s.cutDepth * r.range(0.4, 1));
      }
      stones.push({ ...st, ...vary(r) });
    } else {
      // A cathedral termite mound (Nasutitermes triodiae of northern Australia; Korb, "Termite mound architecture,
      // from function to construction", in Bignell et al., "Biology of Termites", 2011): a main spire `size` × `height`
      // m tall and `count` − 1 lower turrets fused round it on a broad earthen apron, each tapering to a blunt top,
      // its sides fluted by many shallow upright grooves and a few deep buttresses that die out upward.
      const ns = Math.max(1, Math.min(s.count, 7)), Ht = s.size * s.height, rb = s.size / 2;
      const spire = (rs: Random, h: number, r0: number, M: number, rings: number) => {
        const nb = 3 + rs.int(0, 2), pb = rs.float() * 6.283, nf = 6 + rs.int(0, 3), pf = rs.float() * 6.283, tw = rs.range(-0.6, 0.6), o = rs.range(0, 50);
        const ys = Array.from({ length: rings }, (_, i) => -0.05 * h + 1.05 * h * Math.pow(i / (rings - 1), 0.85));
        return lathe(ys, M, (y, a) => {
          const t = clamp(y / h, 0, 1), fall = 1 - t;
          const prof = Math.pow(fall, 0.42) * (1 + 0.4 * Math.pow(fall, 6));
          const but = 0.45 * Math.pow(Math.max(0, Math.cos(nb * (a - pb) / 2) ** 2 * 2 - 1), 3) * Math.sqrt(fall), flute = 0.1 * Math.cos(nf * a + pf + tw * t * 6) * (0.4 + 0.6 * fall);
          return r0 * prof * (1 + but + flute + s.roughness * 0.12 * lump(Math.cos(a) * 1.3 + o, y / Ht * 3, Math.sin(a) * 1.3));
        }, r0 * 0.04);
      };
      const ra = rb * 1.25, ha = Ht * 0.06, ma = 28 - 8 * lod;
      const apron = lathe(Array.from({ length: 6 }, (_, i) => -0.02 + (ha * i) / 6), ma, (y, a) => ra * Math.pow(Math.max(0.02, 1 - y / ha), 0.6) * (1 + 0.12 * lump(Math.cos(a) * 2, 3, Math.sin(a) * 2)), ha * 0.05);
      stones.push({ ...apron, ...vary(r), soft: true });
      for (let k = 0; k < ns; k++) {
        const rs = r.fork(`spire${k}`), main = k === 0, h = main ? Ht : Ht * rs.range(0.35, 0.75), r0 = main ? rb * 0.7 : rb * rs.range(0.35, 0.5);
        const st = spire(rs, h, r0, (main ? 42 : 28) - (main ? 14 : 10) * lod, (main ? 24 : 12) - (main ? 8 : 4) * lod);
        if (!main) {
          const a = k * 2.39996 + rs.range(-0.4, 0.4), d = rb * rs.range(0.3, 0.55);
          turn(st.P, [Math.sin(a), 0, -Math.cos(a)], rs.range(4, 12) * RAD, 0);
          move(st.P, [Math.cos(a) * d, 0, Math.sin(a) * d]);
        }
        stones.push({ ...st, ...vary(rs), soft: true });
      }
    }
  }

  // A height field of the stones already down (heaps, beds, an outcrop's rubble): each new one is lowered until its
  // half-ellipsoid underside (over a slightly shrunk footprint) meets the field or, sunk a little, the ground; then its
  // top, taken as a half-ellipsoid over a slightly shrunk footprint, is written in.
  const E = s.spread + s.size * Math.max(1, s.elongation) + 0.1, G = 96, field = new Float32Array(G * G), cell = 2 * E / G;
  // (`spots`: places to try, the lowest rest kept, as a stone dropped on a heap rolls off a peak into a hollow)
  const settle = (P: V[], spots: [number, number][], sink: number) => {
    const [x1, x2] = extent(P, 0), [y1, y2] = extent(P, 1), [z1, z2] = extent(P, 2), hx = (x2 - x1) / 2, hz = (z2 - z1) / 2;
    const rest = (x0: number, z0: number, write: boolean) => {
      let y0 = -y1 * (1 - sink);
      const cells: [number, number][] = [];
      for (let i = Math.max(0, Math.floor((x0 - hx + E) / cell)); i <= Math.min(G - 1, Math.floor((x0 + hx + E) / cell)); i++)
        for (let j = Math.max(0, Math.floor((z0 - hz + E) / cell)); j <= Math.min(G - 1, Math.floor((z0 + hz + E) / cell)); j++) {
          const dx = ((i + 0.5) * cell - E - x0) / hx / 0.8, dz = ((j + 0.5) * cell - E - z0) / hz / 0.8, q = 1 - dx * dx - dz * dz;
          if (q <= 0) continue;
          const pr = Math.sqrt(q);
          cells.push([i * G + j, pr]);
          y0 = Math.max(y0, field[i * G + j] - y1 * pr * 0.9);
        }
      if (write) for (const [c, pr] of cells) field[c] = Math.max(field[c], y0 + y2 * pr * 0.92);
      return y0;
    };
    let best = spots[0], low = Infinity;
    for (const sp of spots) { const y = rest(sp[0], sp[1], false) + 0.3 * y2 * Math.hypot(sp[0] - spots[0][0], sp[1] - spots[0][1]) / Math.max(hx, hz); if (y < low) { low = y; best = sp; } }
    move(P, [best[0] - (x1 + x2) / 2, rest(best[0], best[1], true), best[1] - (z1 + z2) / 2]);
  };

  // (`crystals` and `druse`: a lumpy matrix stone, a rounded stone of half-sizes `spread` by `matrix` × `spread`, its
  // own stream; the crystals stand on it after the mesh is built, crystal.ts. Its u: how far down from where the
  // crystals end (0 there, up to 1 lower), the white quartz rind grading to the host rock in the shader)
  const gem = form === 'crystals' || form === 'druse', yc = 1 - 1.6 * (s.cover ?? 0.5), gA: V = [s.spread * Math.sqrt(s.elongation), s.spread * Math.max(0.05, s.matrix ?? 0.4), s.spread / Math.sqrt(s.elongation)], gc: V = [0, gA[1] * (1 - 2 * s.sink), 0];
  if (gem) {
    level = Math.max(1, Math.min(s.subdiv, 3) - lod);
    const st = shape(rng.fork('matrix'), gA, false, 1, s.facets);
    move(st.P, gc);
    stones.push({ ...st, shade: 1, tint: 1.3, uv: (p) => clamp((yc - (p[1] - gc[1]) / gA[1]) / 1.2 + (form === 'druse' ? 0 : 0.3), 0, 1) });
  } else if (arranged) arrange();
  else if (layered) {
    // An outcrop or a drystone wall: beds (courses) of blocks, `joints` vertical joints a bed, stepped back and
    // undercut (outcrop), or staggered and set in and out a little (wall); tilted by `dip`; rubble at its foot.
    const wall = form === 'wall', r = rng.fork('beds'), nb = Math.max(1, s.beds), Ht = s.size * s.height, Lt = s.size * s.elongation, D = s.size * (wall ? 0.55 : 1);
    const th = Array.from({ length: nb }, () => r.range(0.55, 1.45)), sum = th.reduce((a, b) => a + b, 0), gap = s.size * 0.012;
    // (a wall is a climber's host: it keeps to about 1,900 triangles, leaving the rest of the rock cap to the climber)
    const seg = segs(nb * (s.joints + 1) + Math.max(0, s.count - 1) * 0.5, 2 + s.subdiv, wall ? 1900 : 5000);
    let y = 0, back = 0, xa = -Lt / 2, xb = Lt / 2, under = false;
    for (let k = 0; k < nb; k++) {
      const t = th[k] / sum * Ht, soft = !wall && k > 0 && k < nb - 1 && r.float() < 0.45, look = vary(r);
      const za = -D / 2 + back * 0.3, zb = D / 2 - back, inset = soft ? D * r.range(0.05, 0.1) : 0, m = s.joints + 1;
      const xs = [xa];
      for (let j = 1; j < m; j++) xs.push(xa + (xb - xa) * (j + (wall && k % 2 ? 0.5 : 0) + r.range(-0.3, 0.3)) / m);
      xs.push(xb);
      for (let j = 0; j + 1 < xs.length; j++) {
        // (each block its own height, front and wear; an outcrop's upper beds broken, some blocks gone)
        const rb = r.fork(`b${k}.${j}`), h = t * (wall ? rb.range(0.9, 1) : rb.range(0.82, 1)), dz = wall ? rb.range(-0.03, 0.03) * D : -rb.range(0, 0.12) * D;
        if (!wall && k > 0 && k >= nb - 2 && rb.float() < 0.3) continue;
        // (reaching down into the bed below by as much as a block there may fall short of its bed, so none hangs)
        const dn = 0.2 * Math.max(t, k ? th[k - 1] / sum * Ht : 0), A: V = [Math.max(gap, (xs[j + 1] - xs[j]) / 2 - gap), (h + dn) / 2, Math.max(gap, (zb - za + dz) / 2 - inset)];
        const st = shape(rb, A, true, seg, Math.round(s.facets * rb.range(0.3, 1)));
        turn(st.P, [0, 1, 0], 0, rb.range(-0.05, 0.05));
        move(st.P, [(xs[j] + xs[j + 1]) / 2, y + (h - dn) / 2, (za + zb + dz) / 2]);
        stones.push({ ...st, ...look, shade: look.shade * (soft ? 0.8 : 1), hide: k > 0 && !under });
      }
      y += t; under = soft;
      if (!wall) { back += D * r.range(0.05, 0.16) * (0.5 + s.strata); xa += Lt * r.range(0, 0.1); xb -= Lt * r.range(0, 0.1); }
    }
    // (the dip: the beds tilted about the length's far end; then sunk so the lowest bed's underside is all buried)
    const dip = s.dip * RAD, low = -Math.max(Lt / 2 * Math.sin(dip), -Lt / 2 * Math.sin(dip)) - s.sink * Ht * 0.5;
    for (const st of stones) { turn(st.P, [0, 0, 1], dip, 0); move(st.P, [0, low, 0]); }
    // (rubble fallen at the foot, in front of the beds)
    for (let k = 1; k < s.count; k++) {
      const rr = r.fork(`rubble${k}`), sz = s.size * 0.3 * Math.pow(rr.range(0.25, 1), 1.3), A: V = [sz / 2, sz * rr.range(0.2, 0.4), sz * rr.range(0.3, 0.5)];
      const st = shape(rr, A, true, Math.min(seg, 4), 3);
      turn(st.P, norm([rr.gaussian(), 0, rr.gaussian()], [1, 0, 0]), rr.range(0, 30) * RAD, rr.float() * 6.283);
      settle(st.P, [[rr.range(-0.5, 0.5) * Lt, D / 2 + sz * 0.3 + rr.range(0, 0.25) * s.size]], 0.2);
      stones.push({ ...st, ...vary(rr) });
    }
  } else {
    // One stone, or a heap or bed of `count`: sizes largest first, so the big ones go down first and the small ones
    // settle round and on them; a bed's sizes span `sizeVary` of an order of magnitude and more, many small to a few big.
    const lo = 1 - s.sizeVary * (bed ? 0.92 : 1);
    const sizes = Array.from({ length: n }, () => {
      const u = rng.float();
      return bed ? s.size * Math.pow(Math.max(0.05, lo), Math.pow(u, 0.6)) : s.size * (1 - s.sizeVary * Math.pow(u, 1.5) * (n > 1 ? 1 : 0.4));
    }).sort((x, y) => (n === 2 && s.stack === 1 ? x - y : y - x));
    // (two stones fully `stack`ed: the smaller goes down first and the larger is perched on it, a balanced rock)
    const seg = segs(n, 2 * s.subdiv), hex = Array.from({ length: 81 }, (_, i) => [(i % 9 - 4) * 0.866, Math.floor(i / 9) - 4 + (i % 9 - 4) * 0.5]).sort((p, q) => Math.hypot(p[0], p[1]) - Math.hypot(q[0], q[1]));
    for (let k = 0; k < keep; k++) {
      const r = rng.fork(`stone${k}`), size = sizes[k];
      let A: V = [size * Math.sqrt(s.elongation) / 2, size * s.height / 2, size / Math.sqrt(s.elongation) / 2], angular = form === 'block' || form === 'slab' || form === 'pillar' || form === 'heap', facets = s.facets;
      if (many) {
        // (each stone its own proportions: a bed's mostly flat ovals, some rounder, a few angular; a heap's broken blocks)
        const el = pr ? (r.float(), 1.334) : r.range(1, 1.8), h = bed ? r.range(0.3, 0.85) : r.range(0.45, 0.9);
        A = [size / 2 * Math.sqrt(el), size / 2 * h * s.height / 0.65, size / 2 / Math.sqrt(el)];
        if (bed && r.float() < 0.18) facets = 2 + r.int(0, 2);
        else if (bed) facets = 0;
      }
      // (a `pillar` of two `stack`ed stones: the perched one a squat cap, wider than the shaft and darker, a hoodoo's
      // harder caprock that shields the softer column under it (Twidale and Campbell, "Australian Landforms", 2005))
      const cap = k && form === 'pillar' && s.stack === 1 && n === 2;
      if (cap) A = [size * 0.75, size * 0.3, size * 0.65];
      const soft = bed && !facets;
      const st = shape(r, A, angular, many ? seg : Math.max(2, 3 * s.subdiv + 3 - 3 * lod), facets);
      const axis = norm([r.gaussian(), 0, r.gaussian()], [1, 0, 0]), yaw = r.float() * 6.283;
      if (many) {
        // (a stalagmite, `point` without `prism`, grows plumb under its drip: its random lean shrinks with `point`)
        turn(st.P, axis, (s.lean + r.range(0, bed ? 10 : 18) * (1 - 0.85 * pr) * (1 - pt * (1 - pr))) * RAD, yaw * (1 - pr));
        // (a bed is densest in the middle and thins to a scatter at its edge; a heap's big blocks keep to its middle)
        const ring = s.spread * (bed ? Math.pow(r.float(), k < n / 8 ? 0.45 : 0.8) : Math.sqrt((k + r.float()) / n)), at = r.float() * 6.283;
        let x0 = Math.cos(at) * ring, z0 = Math.sin(at) * ring;
        // (`path`: the stones laid in a line along x, `spread` either side of the middle, bowed into a gentle curve by
        // `path`, evenly spaced: stepping stones)
        const u = (k + 0.5) / n - 0.5, pa = s.path ?? 0;
        if (pa) { x0 = 2 * s.spread * u + 0.05 * x0; z0 = s.spread * pa * (0.6 - 2.4 * u * u) + 0.05 * z0; }
        // (`prism`: the columns packed face to face on a hexagonal grid, the nearest the middle first, as a basalt
        // flow's joints part it; with `point` drawn a little closer, each crystal leaning out from the middle)
        if (pr) { const g = hex[k % 81], w = sizes[0] * 0.866 * (1 - 0.3 * pt); x0 = g[0] * w; z0 = g[1] * w; }
        if (pt * pr) turn(st.P, norm([z0, 0, -x0], [1, 0, 0]), pt * (0.2 + 0.7 * Math.min(1, Math.hypot(x0, z0) / sizes[0] / 2)), 0);
        // (`stack`: the spots it may settle on drawn in toward the middle, so each stone lands on the last, a cairn)
        const k7 = 1 - (s.stack ?? 0);
        const spots = [[x0, z0], ...Array.from({ length: 4 }, () => [x0 + r.gaussian() * size * 0.7 * k7 * (1 - pr), z0 + r.gaussian() * size * 0.7 * k7 * (1 - pr)] as [number, number])] as [number, number][];
        if (pt) move(st.P, [x0, -extent(st.P, 1)[0] - s.sink * size, z0]);
        else settle(st.P, spots, s.sink);
      } else {
        turn(st.P, axis, s.lean * RAD, yaw);
        const [y1, y2] = extent(st.P, 1);
        move(st.P, [0, -y1 - (0.08 + 0.85 * s.sink) * (y2 - y1) / 2, 0]);
        // (`split`: the stone cracked through by one near-upright plane, as frost wedging splits a boulder along a
        // joint (Matsuoka and Murton, "Frost weathering", Permafrost and Periglacial Processes 19, 2008): each half
        // flattened to the plane, so the two broken faces match, then drawn apart by `split` of its size and leant
        // a few degrees away from the other, each resting again on the ground)
        if (s.split) {
          const rs = r.fork('split'), ay = rs.float() * 6.283, nn: V = norm([Math.cos(ay), rs.range(-0.12, 0.12), Math.sin(ay)]), c0 = rs.range(-0.04, 0.04) * size, whole = st.P.map((p) => [...p] as V);
          const cx = (extent(st.P, 0)[0] + extent(st.P, 0)[1]) / 2, cz = (extent(st.P, 2)[0] + extent(st.P, 2)[1]) / 2;
          const v = vary(rs);
          for (const side of [1, -1]) {
            const P = whole.map((p) => [...p] as V), d: V = [nn[0] * side, nn[1] * side, nn[2] * side];
            for (const p of P) { const e = (p[0] - cx) * d[0] + p[1] * d[1] + (p[2] - cz) * d[2] - c0 * side; if (e > 0) { p[0] -= d[0] * e; p[1] -= d[1] * e; p[2] -= d[2] * e; } }
            const [b1] = extent(P, 1);
            for (const p of P) { const q = rotate([p[0] - cx, p[1] - b1, p[2] - cz], norm([-d[2], 0, d[0]]), rs.range(2, 5) * RAD); p[0] = q[0] + cx - d[0] * s.split * size / 2; p[1] = q[1] + b1; p[2] = q[2] + cz - d[2] * s.split * size / 2; }
            const [z1, z2] = extent(P, 1);
            move(P, [0, -z1 - (0.08 + 0.85 * s.sink) * (z2 - z1) / 2, 0]);
            stones.push({ P, t: st.t, ...v });
          }
          continue;
        }
      }
      const v = vary(r);
      stones.push({ ...st, ...v, shade: v.shade * (cap ? 0.6 : 1), soft });
    }
  }

  // Each stone into the mesh: its bottom flattened just under the ground (the triangles wholly under it dropped),
  // normals split across creases sharper than about 50 degrees, darker toward the ground, toward where it rests on
  // another stone, under overhangs and in undercut beds.
  // (only a centimetre at most below the ground, as the stage's floor is see-through and a deeper foot shows under
  // it; beds and walls, buried deeper by their sink, keep two hundredths of their size)
  const b = new MeshBuilder(1024, 1024, { tint: true }), floor = layered ? -0.02 * s.size : -Math.min(0.01, 0.02 * s.size);
  for (const st of stones) {
    const { P, t } = st, [low, high] = extent(P, 1), hy = (high - Math.max(low, 0)) / 2;
    for (const p of P) p[1] = Math.max(p[1], floor);
    const F: V[] = [], U: V[] = [], inc: number[][] = P.map(() => []);
    for (let i = 0; i < t.length; i += 3) {
      const [a, bb, c] = [P[t[i]], P[t[i + 1]], P[t[i + 2]]];
      const u: V = [bb[0] - a[0], bb[1] - a[1], bb[2] - a[2]], v: V = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const f: V = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      F.push(f); U.push(norm(f));
      for (let k = 0; k < 3; k++) inc[t[i + k]].push(i / 3);
    }
    const made = new Map<string, number>();
    for (let f = 0; f < F.length; f++) {
      const ids = [t[f * 3], t[f * 3 + 1], t[f * 3 + 2]];
      // (dropped: what is under the ground, and a block's underside where it sits on the bed below)
      if (ids.every((i) => P[i][1] <= floor) || (st.hide && U[f][1] < -0.9)) continue;
      const out = ids.map((i) => {
        const g = inc[i].filter((h) => st.soft || dot(U[h], U[f]) > 0.64), key = `${i}:${g.join()}`;
        let id = made.get(key);
        if (id === undefined) {
          const sum: V = [0, 0, 0];
          for (const h of g) { sum[0] += F[h][0]; sum[1] += F[h][1]; sum[2] += F[h][2]; }
          const nn = norm(sum, U[f]), p = P[i];
          id = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], st.uv ? st.uv(p) : p[0] + p[2] * 0.5, p[1] + p[2] * 0.5, 0, 0, 0, 0);
          const rest = smooth(-0.02, 0.4 * hy + 0.05, p[1] - Math.max(0, low)), ground = smooth(-0.02, 0.25, p[1]);
          b.setOcclusion(id, clamp((0.45 + 0.55 * rest * (0.6 + 0.4 * ground) + 0.1 * nn[1]) * st.shade, 0.25, 1));
          b.setTint(id, st.tint);
          made.set(key, id);
        }
        return id;
      });
      b.triangle(out[0], out[1], out[2]);
    }
  }
  if (gem) growCrystals(b, s, detail, rng, stones[0], gc, gA, yc, floor);
  return assemble({ bark: b.build() });
}
