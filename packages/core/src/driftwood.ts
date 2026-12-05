// Driftwood (T-918): a piece of old water-worn wood, grown as a solid and meshed, not swept as tubes.
//
// The piece is a signed distance field (Hart, "Sphere Tracing: A Geometric Method for the Antialiased Ray Tracing of
// Implicit Surfaces", The Visual Computer, 1996, for distance fields as a modelling medium): a crooked skeleton of
// limbs, each the union of round cones along its polyline (an elliptical section, turned along the limb as spiral
// grain), the limbs joined by a polynomial smooth minimum (Quilez, "Smooth minimum", 2013) so a fork swells like
// wood; then cut and eroded the way the sea and rivers wear dead wood: the soft earlywood worn back along the grain
// into long uneven flutes (Feist and Hon, "Chemistry of Weathering and Protection", in Rowell, "The Chemistry of Solid
// Wood", 1984), so the erosion is noise in each limb's own frame stretched about ten to one along it; each broken end
// a fracture whose position differs fibre by fibre (wood breaks along its fibres, leaving splinters of very different
// lengths: Mattheck and Kubler, "Wood - The Internal Optimization of Trees", 1995); knot hollows, worm tunnels, long
// splits and a rotted core taken out. It is meshed by surface nets (Gibson, "Constrained Elastic Surface Nets",
// MICCAI 1998: one vertex per grid cell the surface crosses, at the mean of its edge crossings, a quad across each
// grid edge with a sign change), each vertex then moved onto the surface by one Newton step along the gradient. The
// grid is sized to the triangle budget, so centimetre relief is not in the mesh: each vertex carries its limb's
// cross-section coordinates (u, v in metres, across the grain) so the solid material draws the fine flutes and fibres
// along the grain, its occlusion from the field (Evans, "Fast Approximations for Global Illumination on Dynamic
// Scenes", SIGGRAPH 2006 course: the field sampled out along the normal), and its convexity in the tint (1.4 plus up
// to 0.04 on a ridge), for pale ridges and dark hollows.
import { MeshBuilder, assemble, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { LogStructure } from './recipe';
import { add, cross, dot, lerp, norm, perpendicular, rotate, sub, type V } from './kit';

/** One segment of a limb: start, axis, its two frame vectors, length, radii, arc length at its start, limb, end flags
 * (1 its far end is a break, 2 its near end is, 4 a sawn far end), and the break's own seed. */
interface Seg { a: V; e: V; s1: V; s2: V; ln: number; ra: number; rb: number; t0: number; li: number; cap: number; sd: number }
interface Limb { flat: number; tw: number; r: number; piece: number }

// (value noise on the integer lattice, smoothly interpolated, -1..1; Perlin, "An Image Synthesizer", SIGGRAPH 1985)
const hash = (x: number, y: number, z: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) & 0xffff) / 32767.5 - 1;
};
function vn(x: number, y: number, z: number) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  let fx = x - X, fy = y - Y, fz = z - Z;
  fx *= fx * (3 - 2 * fx); fy *= fy * (3 - 2 * fy); fz *= fz * (3 - 2 * fz);
  const a = hash(X, Y, Z), b = hash(X + 1, Y, Z), c = hash(X, Y + 1, Z), d = hash(X + 1, Y + 1, Z);
  const e = hash(X, Y, Z + 1), f = hash(X + 1, Y, Z + 1), g = hash(X, Y + 1, Z + 1), h = hash(X + 1, Y + 1, Z + 1);
  const p = a + (b - a) * fx, q = c + (d - c) * fx, r = e + (f - e) * fx, t = g + (h - g) * fx, u = p + (q - p) * fy;
  return u + (r + (t - r) * fy - u) * fz;
}
const fbm = (x: number, y: number, z: number) => (vn(x, y, z) * 2 + vn(x * 2.03 + 17, y * 2.03, z * 2.03)) / 3;
const smin = (a: number, b: number, k: number) => { const h = Math.max(0, Math.min(1, 0.5 + (0.5 * (b - a)) / k)); return b + (a - b) * h - k * h * (1 - h); };

/** Grows driftwood: one piece, or `count` heaped by `heap`. One mesh (the `petals` part, the solid material). */
export function growDriftwood(s: LogStructure, detail: number, rng: Random): PlantGeometry {
  const segs: Seg[] = [], limbs: Limb[] = [], holes: number[][] = [], n = Math.max(1, s.count), cr = s.crook ?? 0.5, fl = s.flutes ?? 0.6;
  const placed: [V, number][] = [];
  for (let k = 0; k < n; k++) {
    const r = n > 1 ? rng.fork(`p${k}`) : rng.fork('p');
    const L = s.length * (n > 1 ? r.range(0.6, 1.1) : 1), R = s.radius * (n > 1 ? r.range(0.6, 1.1) : 1);
    const pts: [V[], number[], number, number, number][] = [];
    // A limb from p along d: straight runs of 2.5 to 4 radii broken at kinks (sharper and more often with crook),
    // its girth falling by taper, about half of them necking abruptly, wandering up off the ground; its children
    // after it. ends: [near, far], 0 inside its parent, 1 broken, 2 worn round, 3 sawn.
    const grow = (p: V, d: V, len: number, r0: number, lv: number, ends: [number, number], flat: number, rr: Random) => {
      const P: V[] = [p], Rr = [r0], step = Math.max(0.03, Math.min(0.1, r0 * 1.3)), m = Math.max(3, Math.round(len / step)), neck = rr.chance(0.5) ? rr.range(0.35, 0.8) : 2;
      let x = p;
      for (let i = 1; i <= m; i++) {
        const f = i / m;
        d = norm(rotate(d, norm(add(rotate(perpendicular(d), d, rr.float() * 6.283), [0, 1, 0], 0.8)), rr.chance(0.16 * cr + 0.04) ? rr.range(0.3, 0.75) * (0.4 + cr) : rr.range(0, 0.15) * (0.3 + cr)));
        d = norm([d[0], d[1] * 0.75 + (x[1] < r0 * 0.9 ? 0.12 : x[1] > r0 * 4 ? -0.08 : 0), d[2]]);
        x = add(x, d, step);
        P.push(x);
        Rr.push(r0 * (1 - (1 - (s.taper ?? 0.3)) * f) * (f > neck ? 0.65 : 1) * rr.range(0.95, 1.05));
      }
      pts.push([P, Rr, flat, lv ? 1 : 0, ends[0] + ends[1] * 4]);
      const kids = lv === 0 ? s.stubs : lv <= (s.forks ?? 1) ? rr.int(s.flare > 0.5 ? 1 : 0, s.flare > 0.5 ? 2 : 1) : 0;
      for (let c = 0; c < kids; c++) {
        const i = Math.max(1, Math.min(m - 1, Math.round(m * rr.range(0.15, 0.85)))), dc = norm(rotate(d, rotate(perpendicular(d), d, rr.float() * 6.283), rr.range(0.5, 1.1)));
        grow(P[i], dc, len * rr.range(0.25, 0.55), Rr[i] * rr.range(0.4, 0.7), lv + 1, [0, rr.chance(0.75) ? 1 : 2], rr.range(1, 1.8), rr.fork(`c${lv}${c}`));
      }
    };
    const eA = s.endA === 'broken' ? 1 : s.endA === 'worn' ? 2 : 3, eB = s.endB === 'broken' ? 1 : s.endB === 'worn' ? 2 : 3;
    if (s.flare > 0.5) {
      // (a root crown: a short broken stem standing on `stubs` roots spread all round from a raised knot)
      const c: V = [0, R * 1.4, 0];
      grow(c, norm([r.range(-0.3, 0.3), 1, r.range(-0.3, 0.3)]), L * 0.35, R * 1.1, 1, [0, eA], 1.2, r.fork('stem'));
      for (let j = 0; j < s.stubs; j++) {
        const a = ((j + r.range(-0.3, 0.3)) / s.stubs) * 6.283;
        grow(c, norm([Math.cos(a), j < 3 ? r.range(-0.7, -0.35) : r.range(-0.45, 0.3), Math.sin(a)]), L * r.range(0.6, 1), R * r.range(0.6, 0.85), 1, [0, eB], r.range(1, 1.7), r.fork(`r${j}`));
      }
    } else {
      grow([-L / 2, R, 0], norm([1, 0, r.range(-0.2, 0.2)]), L, R, 0, [eA, eB], lerp(1, 1.6, r.float()), r.fork('main'));
    }
    // (`loops`: a limb that parts from the body and grows back into it further on, a hole through the piece between)
    const [M, MR] = pts[0];
    for (let j = 0; j < (s.loops ?? 0); j++) {
      const i0 = Math.round(M.length * r.range(0.15, 0.4)), i1 = Math.min(M.length - 1, i0 + Math.max(3, Math.round(M.length * 0.35))), ax = norm(sub(M[i1], M[i0]));
      const o = rotate(perpendicular(ax), ax, r.float() * 6.283), mid = add(lerp3(M[i0], M[i1], 0.5), o, MR[i0] * r.range(2.2, 3)), B: V[] = [], BR: number[] = [];
      for (let t = 0; t <= 8; t++) { const u = t / 8; B.push(lerp3(lerp3(M[i0], mid, u), lerp3(mid, M[i1], u), u)); BR.push(MR[i0] * 0.4); }
      pts.push([B, BR, 1.3, 1, 0]);
    }
    // A heap's piece: tilted, turned, and dropped onto those already down (its capsules on theirs) or the ground.
    const yaw = r.float() * 6.283, tilt = n > 1 ? r.range(-0.5, 0.5) * (s.heap ?? 0.5) : 0, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const tf = (p: V): V => { const q = rotate(p, [0, 0, 1], tilt); return [q[0] * cy - q[2] * sy, q[1], q[0] * sy + q[2] * cy]; };
    const off: V = n > 1 ? [r.range(-1, 1) * s.length * 0.25 * (1 - k / n), 0, r.range(-1, 1) * s.length * 0.25 * (1 - k / n)] : [0, 0, 0];
    const all = pts.flatMap(([P, Rr]) => P.map((p, i) => [add(tf(p), off), Rr[i]] as [V, number]));
    let lift = -Infinity;
    for (const [p, q] of all) {
      lift = Math.max(lift, q * (1 - 0.5 * s.sink) - p[1]);
      for (const [o, qo] of placed) { const h = Math.hypot(p[0] - o[0], p[2] - o[2]), D = (q + qo) * 0.85; if (h < D) lift = Math.max(lift, o[1] + Math.sqrt(D * D - h * h) - p[1]); }
    }
    for (const [P, Rr, flat, lv, ends] of pts) {
      const li = limbs.length, w = P.map((p) => add(add(tf(p), off), [0, lift, 0]));
      limbs.push({ flat, tw: (s.twist ?? 0) * r.range(2, 7) * (r.chance(0.5) ? 1 : -1), r: Rr[0], piece: k });
      let s1 = perpendicular(norm(sub(w[1], w[0]))), t0 = 0;
      for (let i = 0; i < w.length - 1; i++) {
        const e0 = sub(w[i + 1], w[i]), ln = Math.hypot(...e0), e = norm(e0);
        // (frames carried along the limb by parallel transport, so the grain does not jump between segments; Bishop,
        // "There is more than one way to frame a curve", American Mathematical Monthly, 1975)
        s1 = norm(sub(s1, [e[0] * dot(s1, e), e[1] * dot(s1, e), e[2] * dot(s1, e)]));
        const en = ends & 3, ef = ends >> 2, last = i === w.length - 2;
        const cap = (last && ef === 1 ? 1 : 0) | (i === 0 && en === 1 ? 2 : 0) | (last && ef === 3 ? 4 : 0) | (i === 0 && en === 3 ? 8 : 0);
        segs.push({ a: w[i], e, s1, s2: cross(e, s1), ln, ra: Rr[i] * (i === 0 && lv && !en ? 1.05 : 1), rb: Rr[i + 1] * (last && ef === 2 ? 0.6 : 1), t0, li, cap, sd: r.float() * 50 });
        t0 += ln;
      }
      for (const p of w) placed.push([p, Rr[0]]);
      // (knot hollows, worm tunnels along the grain and long splits, each on a thick limb; a rotted core opening at
      // the main limb's ends by `hollow`)
      const rh = r.fork(`h${li}`), nh = (lv ? 0 : (s.knots ?? 2)) + (Rr[0] > R * 0.5 ? rh.int(0, 1) : 0);
      for (let j = 0; j < nh + (lv ? 0 : s.checks ?? 0); j++) {
        const i = rh.int(0, w.length - 2), sg = segs[segs.length - w.length + 1 + i], a = rh.float() * 6.283, nr = add(scale3(sg.s1, Math.cos(a)), scale3(sg.s2, Math.sin(a)));
        const c = add(add(sg.a, sg.e, sg.ln * rh.float()), nr, sg.ra * rh.range(0.7, 1)), rad = sg.ra * rh.range(0.2, 0.45);
        holes.push(j >= nh ? [2, ...c, ...sg.e, ...nr, sg.ra * rh.range(1.5, 3), sg.ra * 0.5] : rh.chance(0.3) ? [1, ...c, ...sg.e, rad * 0.6, rad * 3] : [0, ...c, rad]);
      }
      if (!lv && s.hollow > 0) holes.push([1, ...w[0], ...norm(sub(w[w.length - 1], w[0])), Rr[0] * s.hollow * 0.7, L * 0.45]);
    }
  }

  // ---- the field ----
  const NL = limbs.length, LD = new Float64Array(NL), rmax = Math.max(...limbs.map((l) => l.r));
  // (each limb's bounding sphere and its run of segments, so a point far from a limb skips it)
  const LB = limbs.map((_, li) => {
    const own = segs.filter((g) => g.li === li), ps = own.flatMap((g) => [g.a, add(g.a, g.e, g.ln)]), c = lerp3(ps[0], ps[ps.length - 1], 0.5);
    return [c, Math.max(...ps.map((p) => Math.hypot(...sub(p, c)))) + Math.max(...own.map((g) => Math.max(g.ra, g.rb))) * 3.5, own] as [V, number, Seg[]];
  });
  // (each hole's bounding sphere: centre and radius)
  const HB = holes.map((H) => [H[1], H[2], H[3], H[0] === 0 ? H[4] : H[0] === 1 ? H[8] + H[7] : H[10] + H[11] + 0.05]);
  let nu = 0, nv = 0, nr = 0, nt = 0;
  // (how far the fibres at (u, v) of a break stand past it, in radii: a low torn rim and a few long thin splinters)
  const ragged = (u: number, v: number, sd: number, rr: number) => 0.1 + 0.6 * (fbm(u * 18 + sd, v * 18, sd) + 1) * 0.5 + Math.max(0, (vn(u * rr + sd, v * rr, 3) - 0.15) / 0.85) ** 2 * 3.2;
  let spike = 100, cell = 0.02;
  const field = (x: number, y: number, z: number, carve = true) => {
    LD.fill(1e3);
    let best = 1e3;
    for (const [lc, lr, own] of LB) {
      const cx = x - lc[0], cy = y - lc[1], cz = z - lc[2], m = lr + best + 0.05;
      if (m < 0 || cx * cx + cy * cy + cz * cz > m * m) continue;
      for (const g of own) {
      const ox = x - g.a[0], oy = y - g.a[1], oz = z - g.a[2], h0 = (ox * g.e[0] + oy * g.e[1] + oz * g.e[2]) / g.ln;
      const h = g.cap & 5 && h0 > 1 ? h0 : g.cap & 10 && h0 < 0 ? h0 : Math.max(0, Math.min(1, h0)), hc = Math.max(0, Math.min(1, h0));
      const qx = ox - g.e[0] * h * g.ln, qy = oy - g.e[1] * h * g.ln, qz = oz - g.e[2] * h * g.ln, w = (h0 - h) * g.ln;
      const pre = Math.sqrt(qx * qx + qy * qy + qz * qz + w * w) / 1.35 - Math.max(g.ra, g.rb);
      if (pre > LD[g.li] && pre > best + 0.05) continue;
      const lb = limbs[g.li], tw = lb.tw * (g.t0 + h * g.ln), c = Math.cos(tw), sn = Math.sin(tw);
      const u0 = qx * g.s1[0] + qy * g.s1[1] + qz * g.s1[2], v0 = qx * g.s2[0] + qy * g.s2[1] + qz * g.s2[2], u = u0 * c - v0 * sn, v = u0 * sn + v0 * c;
      // (no thinner than about a cell, so a coarse level keeps the fine limbs' reach)
      const r = Math.max(g.ra + (g.rb - g.ra) * hc, 0.7 * cell);
      let d = Math.sqrt((u * u + v * v * lb.flat * lb.flat) / lb.flat + w * w) - r;
      if (g.cap & 1 && (h0 - 1) * g.ln > d) d = Math.max(d, (h0 - 1) * g.ln - r * ragged(u, v, g.sd, spike));
      if (g.cap & 2 && -h0 * g.ln > d) d = Math.max(d, -h0 * g.ln - r * ragged(u, v, g.sd + 9, spike));
      if (g.cap & 4) d = Math.max(d, (h0 - 1) * g.ln + 0.1 * u);
      if (g.cap & 8) d = Math.max(d, -h0 * g.ln + 0.1 * v);
      if (d < LD[g.li]) LD[g.li] = d;
      if (d < best) { best = d; nu = u; nv = v; nr = r; nt = g.t0 + h * g.ln; }
      }
    }
    let d = 1e3;
    for (let i = 0; i < NL; i++) d = i && limbs[i].piece === limbs[i - 1].piece ? smin(d, LD[i], limbs[i].r * 0.45 + 0.004) : Math.min(d, LD[i]);
    if (!carve || d > 0.25 * nr + 0.04 + cell) return Math.max(d, -y);
    if (d > -0.25 * nr - 0.04 - cell) {
    // (the grain worn into broad uneven flutes, stretched along the limb, starting and stopping; lumps; the holes)
    const F = 1 / Math.max(0.025, nr * 0.55), g = 1 - Math.min(1, Math.abs(fbm(nu * F, nv * F, nt * F * 0.1)) / 0.3);
    d += fl * g * g * Math.min(0.35 * nr, 0.03) * Math.max(0, Math.min(1, 0.5 + 1.5 * vn(nu * 6, nv * 6, nt * 2 + 5))) + 0.2 * nr * fbm(x * 8, y * 8, z * 8);
    }
    for (let i = 0; i < holes.length; i++) {
      const H = holes[i], B = HB[i];
      const bx = x - B[0], by = y - B[1], bz = z - B[2], br = B[3] + 0.01;
      if (bx * bx + by * by + bz * bz > br * br) continue;
      const px = x - H[1], py = y - H[2], pz = z - H[3], t = px * H[4] + py * H[5] + pz * H[6];
      let dh = Math.sqrt(px * px + py * py + pz * pz) - H[4];
      if (H[0] === 1) {
        // (a worm tunnel or rotted core: a capsule along the grain)
        const tc = Math.max(-H[8], Math.min(H[8], t));
        const ax = px - H[4] * tc, ay = py - H[5] * tc, az = pz - H[6] * tc;
        dh = Math.sqrt(ax * ax + ay * ay + az * az) - H[7];
      } else if (H[0] === 2) {
        // (a split: a thin wedge into the wood along the grain, deepest and widest in its middle)
        const tc = Math.max(-H[10], Math.min(H[10], t)), m = 1 - (tc / H[10]) ** 2, bx = px - H[4] * tc, by = py - H[5] * tc, bz = pz - H[6] * tc;
        const dep = bx * H[7] + by * H[8] + bz * H[9], side = Math.sqrt(Math.max(0, bx * bx + by * by + bz * bz - dep * dep));
        dh = Math.max(side - 0.25 * cell - 0.012 * m, -dep - H[11] * m, Math.abs(t) - H[10]);
      }
      d = Math.max(d, -dh);
    }
    return Math.max(d, -y);
  };

  // ---- the grid, sized to the budget ----
  const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  for (const g of segs) {
    const ext = Math.max(g.ra, g.rb) * (g.cap & 3 ? 3.2 : 1.6);
    for (const p of [g.a, add(g.a, g.e, g.ln)]) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i] - ext); hi[i] = Math.max(hi[i], p[i] + ext); }
    area += 6.283 * (g.ra + g.rb) * 0.5 * g.ln;
  }
  // (and the inside walls the holes open)
  for (const H of holes) area += H[0] === 0 ? 12.57 * H[4] * H[4] : H[0] === 1 ? 12.57 * H[7] * H[8] : 4 * H[10] * H[11];
  lo[1] = Math.max(lo[1], -0.01);
  const target = Math.min(7000, 6000 * (n > 1 ? 1.15 : 1)) * Math.max(0.05, detail) * (detail < 1 ? (detail > 0.3 ? 0.9 : 0.72) : 1);
  // (the splinters' width from the full-detail grid, so every level breaks the same fibres)
  spike = 0.45 / Math.sqrt((2.9 * area) / Math.min(7000, 6000 * (n > 1 ? 1.15 : 1)));
  cell = Math.sqrt((2.9 * area) / target);
  let out = mesh();
  // (the area is only an estimate: if the mesh came out over the budget, again with cells as much larger as it needs)
  if (out.tri > target * 1.15) { cell *= Math.sqrt(out.tri / target) * 1.03; out = mesh(); }
  return out.geo;

  function mesh() {
    const nx = Math.ceil((hi[0] - lo[0]) / cell) + 1, ny = Math.ceil((hi[1] - lo[1]) / cell) + 1, nz = Math.ceil((hi[2] - lo[2]) / cell) + 1;
    const F = new Float32Array(nx * ny * nz), at = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
    // (in blocks of four cells: a block whose middle is further from the surface than its corners can reach, by the
    // uncarved distance and clear of every hole, takes that one value; only the blocks near the surface are sampled)
    const X = (i: number, j: number, k: number) => field(lo[0] + i * cell, lo[1] + j * cell, lo[2] + k * cell);
    for (let I = 0; I < nx; I += 4) for (let J = 0; J < ny; J += 4) for (let K = 0; K < nz; K += 4) {
      const cx = lo[0] + (I + 1.5) * cell, cy = lo[1] + (J + 1.5) * cell, cz = lo[2] + (K + 1.5) * cell, d0 = field(cx, cy, cz, false), reach = 2.7 * cell + 0.2 * rmax + 0.035;
      const far = Math.abs(d0) > reach && Math.abs(cy) > reach && HB.every((B) => Math.hypot(cx - B[0], cy - B[1], cz - B[2]) > B[3] + reach);
      for (let i = I; i < Math.min(nx, I + 4); i++) for (let j = J; j < Math.min(ny, J + 4); j++) for (let k = K; k < Math.min(nz, K + 4); k++) F[at(i, j, k)] = far ? d0 : X(i, j, k);
    }
    const cellV = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1), cv = (i: number, j: number, k: number) => (i * (ny - 1) + j) * (nz - 1) + k;
    const b = new MeshBuilder(4096, 8192, { tint: true }), V: V[] = [];
    for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) for (let k = 0; k < nz - 1; k++) {
      let ins = 0, sx = 0, sy = 0, sz = 0, cnt = 0;
      const c = [0, 1, 2, 3, 4, 5, 6, 7].map((q) => F[at(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]);
      for (const x of c) if (x < 0) ins++;
      if (!ins || ins === 8) continue;
      for (const [p, q] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) {
        if (c[p] < 0 === c[q] < 0) continue;
        const t = c[p] / (c[p] - c[q]);
        sx += lerp(p & 1, q & 1, t); sy += lerp((p >> 1) & 1, (q >> 1) & 1, t); sz += lerp(p >> 2, q >> 2, t); cnt++;
      }
      cellV[cv(i, j, k)] = V.length;
      V.push([lo[0] + (i + sx / cnt) * cell, lo[1] + (j + sy / cnt) * cell, lo[2] + (k + sz / cnt) * cell]);
    }
    // Each vertex: one Newton step onto the surface, the normal from the field's gradient, then what the shader needs.
    const e = cell * 0.3;
    for (const p0 of V) {
      const f0 = field(...p0), g0: V = [field(p0[0] + e, p0[1], p0[2]) - f0, field(p0[0], p0[1] + e, p0[2]) - f0, field(p0[0], p0[1], p0[2] + e) - f0];
      const nrm = norm(g0, [0, 1, 0]), st = Math.max(-cell * 0.5, Math.min(cell * 0.5, f0 / Math.max(0.2, Math.hypot(...g0) / e)));
      const p = add(p0, nrm, -st);
      field(...p);
      const [u, v, rr] = [nu, nv, nr];
      // (occlusion and convexity: the field's distance at three steps out along the normal against the step)
      let ao = 0;
      for (const [x, wt] of [[1.2, 0.5], [2.5, 0.3], [5, 0.2]]) { const h = x * Math.max(cell, rr * 0.4); ao += (wt * field(...add(p, nrm, h), x < 2)) / h; }
      const vi = b.vertex(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], u, v, 0, 0, 0, 0);
      b.setOcclusion(vi, Math.max(0.35, Math.min(1, ao * 1.15)) * lerp(0.6, 1, Math.min(1, p[1] / 0.15 + 0.3)));
      b.setTint(vi, 1.4 + 0.04 * Math.max(0, Math.min(0.99, (ao - 0.9) * 2.5)));
    }
    // (a quad across every grid edge with a sign change, between the four cells round it; wound to face out)
    const axes = [[0, 1, 2], [1, 2, 0], [2, 0, 1]], dims = [nx, ny, nz];
    for (const [a0, a1, a2] of axes) {
      const g: number[] = [0, 0, 0];
      for (g[a0] = 0; g[a0] < dims[a0] - 1; g[a0]++) for (g[a1] = 1; g[a1] < dims[a1] - 1; g[a1]++) for (g[a2] = 1; g[a2] < dims[a2] - 1; g[a2]++) {
        const f0 = F[at(g[0], g[1], g[2])], o = [...g]; o[a0]++;
        if (f0 < 0 === F[at(o[0], o[1], o[2])] < 0) continue;
        const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([s, t]) => { const c = [...g]; c[a1] -= s; c[a2] -= t; return cellV[cv(c[0], c[1], c[2])]; });
        if (q.some((x) => x < 0)) continue;
        if (f0 >= 0) q.reverse();
        b.triangle(q[0], q[1], q[2]); b.triangle(q[0], q[2], q[3]);
      }
    }
    // (set down so its lowest point is on the ground)
    const m = b.build();
    let y0 = Infinity;
    for (let i = 1; i < m.positions.length; i += 3) y0 = Math.min(y0, m.positions[i]);
    for (let i = 1; i < m.positions.length; i += 3) m.positions[i] -= y0;
    return { tri: b.triangleCount, geo: assemble({ petals: m }) };
  }
}

const lerp3 = (a: V, b: V, t: number): V => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const scale3 = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
