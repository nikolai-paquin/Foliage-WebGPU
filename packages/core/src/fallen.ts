// A windthrown tree (structure.fallen, T-933), in the add-on: the whole grown tree laid on the ground as one model,
// the trunk resting on the lower side of its crown, the root end lifted on an upturned root plate over a shallow pit.
//
// The fall is uprooting, the commonest way a tree goes over in a storm on shallow or wet soil: the root plate turns out
// of the ground as a rigid body about a hinge on its lee side, the trunk going down with it (Coutts, "Root architecture
// and tree stability", Plant and Soil, 1983; Nicoll and Ray, "Adaptive growth of tree root systems in response to wind
// action and site conditions", Tree Physiology, 1996; Mitchell, "Wind as a natural disturbance agent in forests: a
// synthesis", Forestry, 2013, on windthrow pits and mounds). Here the tree is turned about that hinge until the trunk
// is level, then a little further, until it is held at its clearance (its crown's support, fresh; the ground, settled)
// or would go below it. Each limb that would then go into the ground is either bent up at the node before (a twig, or
// a limb that bends far enough) or broken off there, its end splintered as structure.stubs' are (barkMesh); a limb's
// children beyond a break go with it. Wood that has been dead a while (structure.dieback) breaks more readily.
// Everything is done to the skeleton before it is drawn, in the standing tree's frame, so the bark, the leaves, the
// levels of detail and the leaf atlas are the plain tree's; the finished geometry is then turned over as one body.
import { add, clamp, cross, dot, len, lerp, norm, perpendicular, rotate, scale, smooth, sub, UP, type V } from './kit';
import { assemble, MeshBuilder, type MeshData, type PlantGeometry } from './geometry';
import type { Random } from './random';
import { waves } from './attach';
import { rootPlate } from './log';
import { lerpV, sample, type Stem, type TreePlan } from './tree';

/** A rigid motion p -> m p + t (m a 3 by 3 rotation, by rows). */
interface Rig { m: number[]; t: V }
const ID: Rig = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
const rv = (g: Rig, v: V): V => [g.m[0] * v[0] + g.m[1] * v[1] + g.m[2] * v[2], g.m[3] * v[0] + g.m[4] * v[1] + g.m[5] * v[2], g.m[6] * v[0] + g.m[7] * v[1] + g.m[8] * v[2]];
const rp = (g: Rig, p: V): V => add(rv(g, p), g.t);
/** a, then b. */
const then = (a: Rig, b: Rig): Rig => {
  const m: number[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m.push(b.m[i * 3] * a.m[j] + b.m[i * 3 + 1] * a.m[3 + j] + b.m[i * 3 + 2] * a.m[6 + j]);
  return { m, t: rp(b, a.t) };
};
/** A turn by `a` about the unit axis k through o. */
const turn = (k: V, a: number, o: V): Rig => {
  const X = rotate([1, 0, 0], k, a), Y = rotate([0, 1, 0], k, a), Z = rotate([0, 0, 1], k, a), m = [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
  return { m, t: sub(o, rv({ m, t: [0, 0, 0] }, o)) };
};

/** Two meshes as one (b's indices after a's vertices; tint and joint kept if either has them, 0 where missing). */
function merge(a: MeshData, b: MeshData): MeshData {
  const na = a.positions.length / 3, nb = b.positions.length / 3;
  const cat = (x: Float32Array | undefined, y: Float32Array | undefined, k: number) => { const o = new Float32Array((na + nb) * k); if (x) o.set(x); if (y) o.set(y, na * k); return o; };
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices);
  for (let i = 0; i < b.indices.length; i++) indices[a.indices.length + i] = b.indices[i] + na;
  const m: MeshData = { positions: cat(a.positions, b.positions, 3), normals: cat(a.normals, b.normals, 3), uvs: cat(a.uvs, b.uvs, 2), wind: cat(a.wind, b.wind, 4), occlusion: cat(a.occlusion, b.occlusion, 1), indices };
  if (a.tint || b.tint) m.tint = cat(a.tint, b.tint, 1);
  if (a.joint || b.joint) m.joint = cat(a.joint, b.joint, 4);
  return m;
}

/**
 * Lays a tree down (structure.fallen; see the method above). Bends and breaks `stems` in place, in the standing
 * tree's frame, and returns what turns the grown geometry over: the root plate (log.ts's rootPlate: soil into the
 * petals part, shaded by the solid material, its roots into the bark) and the pit, the wind cut to a slight stir.
 */
export function fallen(stems: Stem[], st: TreePlan, rng: Random, d: number): (g: PlantGeometry) => PlantGeometry {
  const tr = stems[0], R0 = tr.rad[0], u = clamp(st.fallen ?? 0, 0, 1), old = clamp(st.dieback ?? 0, 0, 1);
  // (which way it went, and the plate: a spruce's or a fir's (whorled) wide and shallow, as on wet ground, a
  // broadleaf's or pine's deeper; an old fall's plate smaller and lower, its soil washed off)
  const az = rng.float() * Math.PI * 2, f: V = [Math.cos(az), 0, Math.sin(az)], k = norm(cross(UP, f)), flat = (st.whorl ?? 0) > 0;
  const D = clamp(R0 * (flat ? 12 : 9), 0.9, 5) * lerp(1, 0.85, old), T = clamp(D * (flat ? 0.11 : 0.18), 0.2, 0.6) * lerp(1, 0.75, old);
  const hinge = scale(f, D * 0.45);
  // (the crown's support: about a quarter of its reach when fresh, nothing once settled)
  let reach = 0;
  for (const s of stems) if (s.level === 1) { const p = s.pos[s.pos.length - 1]; reach = Math.max(reach, Math.hypot(p[0], p[2])); }
  const gap = (1 - u) * clamp(0.28 * reach, 0, 1.6), rise = clamp(0.12 * (tr.pos[tr.pos.length - 1][1]), 1, 2.5);
  const fall = (a: number) => turn(k, Math.PI / 2 + a, hinge);
  let al = 0;
  for (let a = 0; a <= 0.6; a += 0.004) { const g = fall(a); if (tr.pos.every((p, i) => rp(g, p)[1] - tr.rad[i] >= gap)) al = a; else break; }
  const W = fall(al), back = (v: V) => rotate(v, k, -(Math.PI / 2 + al));
  // Where each stem leaves its parent, on the parent's centre line as grown: the segment and the share along it.
  const at = new Map<Stem, [number, number]>();
  for (const x of stems) {
    const P = x.joint?.parent;
    if (!P) continue;
    let best = Infinity, i0 = 0, t0 = 0;
    for (let i = 0; i + 1 < P.pos.length; i++) {
      const e = sub(P.pos[i + 1], P.pos[i]), t = clamp(dot(sub(x.joint!.c, P.pos[i]), e) / Math.max(1e-9, dot(e, e)), 0, 1), q = add(P.pos[i], e, t), dd = len(sub(q, x.joint!.c));
      if (dd < best) { best = dd; i0 = i; t0 = t; }
    }
    at.set(x, [i0, t0]);
  }
  // Each stem's motion node by node (parents come before their children in `stems`), and where a limb breaks.
  const T_ = new Map<Stem, Rig[]>(), cut = new Map<Stem, number>(), gone = new Set<Stem>(), br = rng.fork('bend');
  for (const x of stems) {
    const n = x.pos.length, P = x.joint?.parent;
    let base = ID;
    if (x !== tr && P) {
      const [i0, t] = at.get(x)!, TP = T_.get(P);
      if (!TP || gone.has(P) || lerp(P.s[i0], P.s[i0 + 1], t) > (cut.get(P) ?? 2)) { gone.add(x); continue; }
      // (the nearest node's turn, about the point it leaves from, carried to where that point went)
      const c2 = lerpV(rp(TP[i0], P.pos[i0]), rp(TP[i0 + 1], P.pos[i0 + 1]), t), nd = TP[t < 0.5 ? i0 : i0 + 1];
      base = { m: nd.m, t: sub(c2, rv(nd, x.joint!.c)) };
    }
    const Ts = x.pos.map(() => base);
    T_.set(x, Ts);
    if (x === tr) continue;
    const Q = (j: number) => rp(W, rp(Ts[j], x.pos[j])), twig = x.tier >= 3 || !!x.fine;
    // (a limb standing up off the lying trunk sags toward the ground under its own weight and the crown's: turned down
    // about its foot to under a third of its rise above 12 degrees, its tip at most `rise` over its foot, so a broad crown
    // lies low and does not stand its own width high)
    if (x.level <= 2 && !twig) {
      const dv = sub(Q(n - 1), Q(0)), e = Math.asin(clamp(dv[1] / Math.max(1e-6, len(dv)), -1, 1));
      const to = Math.min(e, 0.2 + 0.3 * (e - 0.2), Math.asin(clamp(rise / len(dv), 0, 1)));
      if (e > to && len(cross(dv, UP)) > 1e-4) { const B = turn(back(norm(cross(dv, UP))), to - e, rp(Ts[0], x.pos[0])); for (let j = 1; j < n; j++) Ts[j] = then(Ts[j], B); }
    }
    if (Q(0)[1] < -x.rad[0]) { gone.add(x); continue; }
    let bent = 0;
    for (let i = 1; i < n; i++) {
      const q = Q(i);
      if (q[1] - x.rad[i] >= -0.005) continue;
      const b = i - 1, qb = Q(b), dv = sub(q, qb), L = Math.max(1e-6, len(dv));
      // (the turn up that clears the ground, and a little more: a sprung limb lifts off it)
      const need = Math.asin(clamp((x.rad[i] + 0.01 - qb[1]) / L, -1, 1)), now = Math.asin(clamp(dv[1] / L, -1, 1));
      const dl = need - now + br.range(0.03, 0.2) * (twig ? 1 : 0.5), snap = br.float();
      if (!twig && (x.rad[b] > lerp(0.04, 0.018, old) || bent + dl > 1.5 || snap < lerp(0.3, 0.75, old))) {
        // (broken at the ground line: where the surface of the stem meets it)
        const yb = qb[1] - x.rad[b], yi = q[1] - x.rad[i], s = lerp(x.s[b], x.s[i], clamp(yb / Math.max(1e-6, yb - yi), 0, 1));
        if (s * x.length < 3 * x.rad[0]) gone.add(x);
        else cut.set(x, s);
        break;
      }
      if (bent + dl > 2.2) { gone.add(x); break; }
      const ax = len(cross(dv, UP)) > 1e-4 ? norm(cross(dv, UP)) : perpendicular(UP), B = turn(back(ax), dl, rp(Ts[b], x.pos[b]));
      for (let j = i; j < n; j++) Ts[j] = then(Ts[j], B);
      bent += dl;
    }
  }
  // Applied: positions, frames (at a bend the frame halfway between the two sides), joints, and the breaks.
  for (const x of stems) {
    if (gone.has(x)) continue;
    const Ts = T_.get(x)!, n = x.pos.length;
    if (x.joint) x.joint = { ...x.joint, c: rp(Ts[0], x.joint.c), t: norm(rv(Ts[0], x.joint.t)) };
    x.tan = x.tan.map((t, j) => norm(add(rv(Ts[j], t), rv(Ts[Math.min(n - 1, j + 1)], t))));
    x.ref = x.ref.map((r, j) => { const q = rv(Ts[j], r), t = x.tan[j]; return norm(add(q, t, -dot(q, t)), perpendicular(t)); });
    x.pos = x.pos.map((p, j) => rp(Ts[j], p));
    const c = cut.get(x);
    if (c !== undefined) {
      // (as skeleton's stubs: the arrays end at the break, s kept, the end splintered)
      const i = x.s.findIndex((v) => v >= c), g = sample(x, c), o = x as unknown as Record<string, unknown[]>;
      for (const [key, v] of [['pos', g.p], ['tan', g.t], ['ref', g.r], ['rad', x.radAt(c)], ['arc', c * x.length], ['s', c]] as const) o[key] = [...o[key].slice(0, i), v];
      x.end = 2;
    }
  }
  const keep = stems.filter((x) => !gone.has(x));
  stems.length = 0;
  stems.push(...keep);

  return (g) => {
    const q = Math.max(0.1, d), pq = d >= 1 ? 1 : Math.max(0.1, d * 0.4), pb = new MeshBuilder(512, 512), sb = new MeshBuilder(512, 512, { tint: true }), wy = (p: V) => rp(W, p)[1];
    // (the plate under the standing tree, its trunk face at the ground, then turned over with it)
    // (below detail 0.25 the plate's roots, a few pixels across at that distance, are left out: soil only)
    rootPlate(d >= 0.25 ? pb : new MeshBuilder(64, 64), sb, D, R0, T, pq, rng.fork('plate'), UP, f, norm(cross(UP, f)), () => [0, -T * 0.45, 0], wy, (p) => p);
    // (and the roots the plate tore out with it, over its underground face, the one that looks back over the pit: the
    // same helper's forked roots, run once more with the frame turned over; its second soil sheet is left out)
    // (full detail only: the lower levels keep their share of the triangles)
    if (d >= 1) rootPlate(pb, new MeshBuilder(64, 64, { tint: true }), D * 0.92, R0 * 0.8, T, q, rng.fork('under'), [0, -1, 0], f, norm(cross(f, UP)), () => [0, -T * 0.45, 0], wy, (p) => p);
    const parts = g.parts, laid = (m: MeshData, lo: number, dark: boolean) => {
      const P = m.positions, N = m.normals;
      for (let v = 0; v < P.length / 3; v++) {
        const p = rp(W, [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]), nn = rv(W, [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]]);
        P.set([p[0], Math.max(lo, p[1]), p[2]], v * 3); N.set(nn, v * 3);
        // (a fallen tree barely stirs: no lean, the limbs and leaves a quarter and two fifths as free)
        m.wind[v * 4] = 0; m.wind[v * 4 + 1] *= 0.25; m.wind[v * 4 + 3] *= 0.4;
        if (dark) m.occlusion[v] *= lerp(0.6, 1, smooth(0, 0.5, p[1]));
      }
      return m;
    };
    parts.bark = laid(merge(parts.bark!, pb.build()), -0.03, true);
    if (parts.leaves) laid(parts.leaves, 0.005, true);
    // The pit the plate came out of, on the ground where the tree stood: dark earth inside a low lumpy lip, a little
    // wider than the plate (the soil it tore loose spilled over the edge).
    const pit = new MeshBuilder(256, 256, { tint: true }), w = waves(rng.fork('pit'), 6, 3), rows = Math.max(3, Math.round(6 * pq)), sides = Math.max(10, Math.round(28 * pq)), Rp = D * 0.5;
    const y = (x: number, z: number) => { const r = Math.hypot(x, z) / Rp; return Math.max(-0.07, -0.06 * smooth(1.15, 0.3, r) * (1 + 0.4 * w(x * 1.3, 0, z * 1.3)) + 0.02 * Math.exp(-(((r - 1.05) / 0.15) ** 2)) + 0.015 * w(x * 4, 1, z * 4) * smooth(1.35, 0.8, r)); };
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2, r = Rp * 1.35 * (i / rows) ** 0.8 * (1 + 0.22 * w(Math.cos(a) * 2, 2, Math.sin(a) * 2) + 0.08 * w(Math.cos(a) * 9, 4, Math.sin(a) * 9)), x = Math.cos(a) * r, z = Math.sin(a) * r, e = 0.05;
      const n = norm([y(x - e, z) - y(x + e, z), 2 * e, y(x, z - e) - y(x, z + e)]), v = pit.vertex(x, i === rows ? 0.002 : y(x, z), z, n[0], n[1], n[2], x * 0.03, z * 0.03, 0, 0, 0, 0);
      pit.setOcclusion(v, lerp(0.3, 0.65, smooth(0.3, 1.1, r / Rp))); pit.setTint(v, 0.3);
    }
    for (let i = 0; i < rows; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, c = a + sides + 1; pit.triangleFacing(a, c, a + 1, UP); pit.triangleFacing(a + 1, c, c + 1, UP); }
    parts.petals = merge(laid(sb.build(), -0.02, false), pit.build());
    return assemble(parts);
  };
}
