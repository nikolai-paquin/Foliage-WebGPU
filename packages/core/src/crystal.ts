// Crystals for the rock kind's `crystals` (a quartz spray) and `druse` (an amethyst crust) forms: each crystal a
// convex solid bounded by its crystal faces, built by clipping a cube by one plane after another (each cut keeps the
// part behind the plane and closes the hole with a new face, as Sutherland and Hodgman clip a polygon by a plane,
// "Reentrant Polygon Clipping", CACM 1974), so every face is a dead-flat plane with straight, sharp edges. Each face
// gets its own vertices and its plane's normal (flat shading carried by the mesh itself, so the levels of detail and
// an exported GLB keep the hard facets without any shader help).
//
// The faces are those of quartz (Klein and Dutrow, "Manual of Mineral Science", 23rd ed., Wiley 2007; Frondel,
// "Dana's System of Mineralogy" vol. III, "Silica Minerals", 1962): six prism faces m {10-10}, slightly unequal in
// width, ended by the two rhombohedra r {10-11} and z {01-11}, each face 38.2 degrees off its prism face, so the
// point rises 1.27 times the half-width above the prism; r often larger than z (three big faces and three small, the
// apex off centre). Some points are truncated by a near-level face, some broken across at a slant; a few loose
// crystals are doubly terminated. A druse (amethyst) is a crust of short points, mostly the termination alone, each
// standing roughly square to its rind, as they grew from the cavity wall of a geode (Klein and Dutrow 2007, on
// amethyst geodes in basalt).
import type { MeshBuilder } from './geometry';
import type { Random } from './random';
import { add, clamp, cross, dot, norm, perpendicular, smooth, sub, type V } from './kit';

/** A half-space: the solid keeps the points with dot(n, p) <= d. `tag`: 0 prism, 1 point, 2 foot (buried, not drawn),
 * 3 a broken or truncated face. */
type Plane = { n: V; d: number; tag: number };
type Face = { n: V; tag: number; pts: V[] };

/** Points on one plane, duplicates dropped, ordered counter-clockwise seen from the side `n` points to. */
function ring(pts: V[], n: V): V[] {
  const u: V[] = [];
  for (const p of pts) if (!u.some((q) => Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]) + Math.abs(q[2] - p[2]) < 1e-11)) u.push(p);
  const c: V = [0, 0, 0];
  for (const p of u) { c[0] += p[0] / u.length; c[1] += p[1] / u.length; c[2] += p[2] / u.length; }
  const e1 = perpendicular(n), e2 = cross(n, e1);
  return u.map((p) => { const q = sub(p, c); return [Math.atan2(dot(q, e2), dot(q, e1)), p] as const; }).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** The convex solid inside every plane, as its faces, from a cube of half-size `big` that holds it. */
function hull(planes: Plane[], big: number): Face[] {
  let faces: Face[] = [];
  for (let k = 0; k < 3; k++) for (const s of [-1, 1]) {
    const n: V = [0, 0, 0], pts: V[] = [];
    n[k] = s;
    for (const a of [-1, 1]) for (const b of [-1, 1]) { const p: V = [0, 0, 0]; p[k] = s * big; p[(k + 1) % 3] = a * big; p[(k + 2) % 3] = b * big; pts.push(p); }
    faces.push({ n, tag: 2, pts: ring(pts, n) });
  }
  for (const pl of planes) {
    const next: Face[] = [], cap: V[] = [];
    for (const f of faces) {
      const out: V[] = [], m = f.pts.length;
      for (let i = 0; i < m; i++) {
        const a = f.pts[i], b = f.pts[(i + 1) % m], da = dot(pl.n, a) - pl.d, db = dot(pl.n, b) - pl.d;
        if (da <= 0) out.push(a);
        if (da === 0) cap.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
          const t = da / (da - db), p: V = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
          out.push(p); cap.push(p);
        }
      }
      if (out.length >= 3) next.push({ n: f.n, tag: f.tag, pts: out });
    }
    const c = ring(cap, pl.n);
    if (c.length >= 3) next.push({ n: pl.n, tag: pl.tag, pts: c });
    faces = next;
  }
  return faces;
}

const TAN = Math.tan(38.2 * Math.PI / 180), COS = Math.cos(38.2 * Math.PI / 180), SIN = Math.sin(38.2 * Math.PI / 180);

/** One crystal in its own frame (its axis +y, its foot at the origin): half-width `a` (across the flats), prism
 * `len` m long above the foot, buried `foot` m below it; `cut` 0 a whole point, 1 truncated, 2 broken; `both` a
 * second point at its foot instead (a doubly terminated crystal, its middle at the origin). Returns the faces and the
 * point's height. `three`: the small z faces left out, a three-faced point (a druse's smallest, to save triangles). */
function crystal(r: Random, a: number, len: number, foot: number, cut: number, both: boolean, three = false): { faces: Face[]; tip: number } {
  const tw = r.float() * 1.0472, w = Array.from({ length: 6 }, () => a * r.range(0.9, 1.15)), off = [r.range(-0.25, 0.25) * a, r.range(-0.25, 0.25) * a];
  const small = r.range(0.1, 0.45) * a, planes: Plane[] = [];
  for (let i = 0; i < 6; i++) {
    const ph = tw + i * 1.0472, c = Math.cos(ph), s = Math.sin(ph), sh = (i % 2 ? small : 0) * COS + COS * (c * off[0] + s * off[1]);
    planes.push({ n: [c, 0, s], d: w[i], tag: 0 });
    if (!three || i % 2 === 0) planes.push({ n: [COS * c, SIN, COS * s], d: COS * w[i] + SIN * len + sh, tag: 1 });
    if (both) planes.push({ n: [COS * c, -SIN, COS * s], d: COS * w[i] + SIN * len + (i % 2 ? 0 : small) * COS, tag: 1 });
  }
  if (!both) planes.push({ n: [0, -1, 0], d: foot, tag: 2 });
  const tip = len + a / TAN;
  // (a cut's plane through the axis at the height asked, whatever its tilt)
  const level = (n: V, h: number) => planes.push({ n, d: n[1] * h, tag: 3 });
  if (cut === 1) level(norm([r.gaussian() * 0.12, 1, r.gaussian() * 0.12]), len + a / TAN * r.range(0.35, 0.75));
  if (cut === 2) level(norm([r.gaussian() * 0.7, 1, r.gaussian() * 0.7]), len * r.range(0.55, 0.9) + a * 0.3);
  return { faces: hull(planes, (len + 4 * a + foot) * 2), tip };
}

/** Writes a crystal's faces into the mesh, each face its own vertices and normal, turned so its axis is `d` and moved
 * to `o`. uv: u the height up the crystal (0 foot, 1 tip), v its own random plus 2 on a point face, 4 on a broken
 * one; tint 1.2 (the solid shader's crystal code); occlusion darker toward the foot by `deep`. Faces wholly under
 * `floor` are left out. */
function emit(b: MeshBuilder, faces: Face[], o: V, d: V, tip: number, look: number, deep: number, floor: number) {
  const e1 = perpendicular(d), e2 = cross(e1, d), to = (p: V): V => [o[0] + p[0] * e1[0] + p[1] * d[0] + p[2] * e2[0], o[1] + p[0] * e1[1] + p[1] * d[1] + p[2] * e2[1], o[2] + p[0] * e1[2] + p[1] * d[2] + p[2] * e2[2]];
  for (const f of faces) {
    if (f.tag === 2) continue;
    const W = f.pts.map(to);
    if (W.every((p) => p[1] <= floor)) continue;
    const n = to(f.n), nn: V = [n[0] - o[0], n[1] - o[1], n[2] - o[2]], ids = W.map((p, i) => {
      const u = clamp(Math.abs(f.pts[i][1]) / tip, 0, 1), id = b.vertex(p[0], Math.max(p[1], floor), p[2], nn[0], nn[1], nn[2], u, look + (f.tag === 1 ? 2 : f.tag === 3 ? 4 : 0), 0, 0, 0, 0);
      b.setOcclusion(id, clamp(1 - deep * (1 - smooth(-0.15, 0.85, u)), 0.2, 1));
      b.setTint(id, 1.2);
      return id;
    });
    for (let i = 1; i + 1 < ids.length; i++) b.triangle(ids[0], ids[i], ids[i + 1]);
  }
}

/** The crystals of a `crystals` or `druse` rock, written into the mesh after its matrix. `M`: the matrix stone's
 * points and triangles (already placed), `c` and `A` its centre and half-sizes, `yc` the lowest share of its height
 * (of the unit sphere's y) the crystals reach. */
export function growCrystals(b: MeshBuilder, s: { form: string; count: number; size: number; sizeVary: number; height: number; lean: number; broken?: number; matrix?: number }, detail: number, rng: Random,
  M: { P: V[]; t: number[] }, c: V, A: V, yc: number, floor: number) {
  const druse = s.form === 'druse', r = rng.fork('crystals'), n = Math.max(1, s.count);
  // (each matrix point's normal, summed from its faces, to stand a druse's points square to the rind)
  const N: V[] = M.P.map(() => [0, 0, 0]);
  for (let i = 0; i < M.t.length; i += 3) {
    const [p, q, w] = [M.P[M.t[i]], M.P[M.t[i + 1]], M.P[M.t[i + 2]]], f = cross(sub(q, p), sub(w, p));
    for (let k = 0; k < 3; k++) N[M.t[i + k]] = add(N[M.t[i + k]], f);
  }
  const U = M.P.map((p) => norm([(p[0] - c[0]) / A[0], (p[1] - c[1]) / A[1], (p[2] - c[2]) / A[2]]));
  // (the matrix point most nearly in a direction from its centre: where a crystal stands)
  const at = (dir: V) => { let best = 0, bd = -2; for (let i = 0; i < U.length; i++) { const q = dot(U[i], dir); if (q > bd) { bd = q; best = i; } } return best; };
  type C = { k: number; w: number; dir: V };
  // (w: each crystal's length; its width is `height` of that)
  const list: C[] = [];
  const lo = 1 - 0.88 * s.sizeVary, big = druse ? 0 : Math.max(1, Math.round(n * 0.2));
  for (let k = 0; k < n; k++) {
    const rk = r.fork(`c${k}`);
    // (a spray: a few big crystals 2–4 times the rest, near the middle; a druse: sizes many small to a few large)
    const w = druse ? s.size * Math.pow(Math.max(0.05, lo), Math.pow(rk.float(), 0.7)) : s.size * (k < big ? rk.range(0.8, 1) : rk.range(0.24, 0.5) * (1.2 - 0.4 * s.sizeVary));
    // (spread evenly over the cap of the matrix above yc by the golden angle, a spray's big crystals at its crown)
    const t = druse ? (k + rk.range(0.1, 0.9)) / n : k < big ? rk.range(0, 0.25) : rk.range(0.05, 1), y = 1 - (1 - yc) * t, ph = k * 2.39996 + rk.range(-0.3, 0.3), q = Math.sqrt(Math.max(0, 1 - y * y));
    list.push({ k, w, dir: [q * Math.cos(ph), y, q * Math.sin(ph)] });
  }
  // (fewer crystals at a lower detail, the largest kept, so the outline holds)
  const keep = detail >= 1 ? n : Math.max(Math.min(n, druse ? 4 : 8), Math.round(n * detail * 0.85));
  const kept = [...list].sort((p, q) => q.w - p.w).slice(0, keep).sort((p, q) => p.k - q.k);
  for (const { k, w, dir } of kept) {
    const rk = r.fork(`c${k}`).fork('shape'), a = w * s.height * rk.range(0.8, 1.2) / 2, i = at(dir), foot = M.P[i], nrm = norm(N[i], [0, 1, 0]);
    let d: V;
    if (druse) d = norm(add(nrm, [rk.gaussian() * 0.2, rk.gaussian() * 0.2, rk.gaussian() * 0.2]));
    else {
      // (leaning out from the middle, more toward the rim, the big ones nearer upright)
      const h = Math.hypot(dir[0], dir[2]), ln = (s.lean * Math.PI / 180) * (0.2 + 0.9 * h / Math.max(0.2, Math.sqrt(1 - yc * yc))) * (w > s.size * 0.6 ? 0.6 : 1) + rk.range(-0.12, 0.12);
      const out = norm([dir[0] + rk.gaussian() * 0.25, 0, dir[2] + rk.gaussian() * 0.25], [1, 0, 0]);
      d = norm([out[0] * Math.sin(ln), Math.cos(ln), out[2] * Math.sin(ln)]);
    }
    const len = Math.max(druse ? 0 : a, (w - a / TAN) * (druse ? rk.range(0.2, 1) : rk.range(0.85, 1.15)));
    const cut = rk.chance(s.broken ?? 0) ? (rk.chance(0.5) ? 1 : 2) : 0, sunk = a * (druse ? 0.5 : 0.8);
    const { faces, tip } = crystal(rk, a, len + sunk, a * 0.9, cut, false, druse && w < s.size * 0.45);
    emit(b, faces, [foot[0] - d[0] * sunk, foot[1] - d[1] * sunk, foot[2] - d[2] * sunk], d, tip, rk.float(), druse ? 0.6 : 0.45, floor);
  }
  // (a spray's loose crystals: two small doubly terminated ones lying on the matrix's shoulder, across its slope)
  if (!druse && n >= 8) for (let k = 0; k < 2; k++) {
    const rk = r.fork(`loose${k}`), L = s.size * rk.range(0.2, 0.3), a = L * s.height * 0.6, ph = rk.float() * 6.283, i = at([Math.cos(ph) * 0.9, 0.1, Math.sin(ph) * 0.9]), nrm = norm(N[i], [0, 1, 0]);
    const { faces, tip } = crystal(rk, a, L / 2, 0, 0, true), d = norm(cross(nrm, [Math.cos(ph), 0, Math.sin(ph)]), [1, 0, 0]);
    emit(b, faces, add(M.P[i], nrm, a * 0.7), d, tip, rk.float(), 0.2, floor);
  }
}
