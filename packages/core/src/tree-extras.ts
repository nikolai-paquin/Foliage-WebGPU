// The tree features few plants use, in the add-on (T-922): the root net (structure.rootNet), stilt roots
// (structure.roots), leaf rosettes (foliage.rosette) and smoke plumes (foliage.haze). Moved here from tree.ts unchanged,
// so the base runtime does not carry them; tree.ts calls them through treeAddOn (registered by extras.ts). A plant
// using one needs the add-on, as needsAddOn says, and grows byte-identically with it to the same plant before the move.
import { add, atlasCell, atlasLeaf, cardHalfWidth, clamp, cross, dot, GOLDEN, len, lerp, norm, perpendicular, RAD, rotate, scale, smooth, sub, tube, UP, type V } from './kit';
import type { MeshBuilder } from './geometry';
import type { Random } from './random';
import type { Foliage } from './recipe';
import { bendAt, deepestOf, DOWN, leafTrianglesAt, lerpV, sample, type NetContext, type RootRow as Row, type Stem, type TreePlan } from './tree';

/**
 * A root net's main roots (structure.rootNet; see surfaceRoots): one to each flare lobe, weighted by it, then slighter
 * ones in the widest gaps between, off centre, six to eight in all: their angles round the foot and radii. The lobes'
 * roots heavy and the others slight, the heaviest at least 2.6 times the slightest (a strong range of girth, as in an
 * old maple's or plane's foot, T-869). The first draws of the 'root net' stream; shared with crossSection, which carves
 * the collar's creases between them.
 */
export function netMains(tr: Stem, lobes: number[][], rb: number) {
  const rn = tr.rng.fork('root net'), NET = tr.form!.net!;
  // (T-882b: four to six heavy roots, not many thin ones: the heaviest lobes when there are more, a slight one added in
  // the widest gap when there are fewer; each a third to a half of the bole's radius where it parts from it, as an old
  // maple's are, the heaviest at least 1.35 times the slightest)
  const want = clamp(Math.round(lerp(3.6, 4.6, NET)) + rn.int(0, 1), 4, 6);
  const ms = lobes.map((l) => ({ a: l[0], w: l[1] * l[3], lobe: true })).sort((x, y) => y.w - x.w).slice(0, want);
  while (ms.length < want) {
    ms.sort((x, y) => x.a - y.a);
    let gi = 0, gw = -1;
    ms.forEach((m, i) => { const g = (i + 1 < ms.length ? ms[i + 1].a : ms[0].a + Math.PI * 2) - m.a; if (g > gw) { gw = g; gi = i; } });
    ms.push({ a: ms[gi].a + gw * rn.range(0.35, 0.65), w: 0, lobe: false });
  }
  const wMax = Math.max(...ms.map((m) => m.w));
  const rhos = ms.map((m) => rb * clamp((m.lobe ? lerp(0.37, 0.5, m.w / wMax) : rn.range(0.34, 0.38)) * Math.exp(0.06 * rn.gaussian()), 0.34, 0.52));
  const hiI = rhos.indexOf(Math.max(...rhos)), loR = Math.min(...rhos);
  if (rhos[hiI] < 1.35 * loR) rhos[hiI] = 1.35 * loR;
  return { rn, ms, rhos, hiR: rhos[hiI] };
}

/** A root net's collar (see crossSection): its creases, [angle, half-width (rad), height (m), depth (share of the
 * radius), the angles of the two main roots either side], then a low swelling over each slight main root, which has no
 * flare lobe of its own, so every main root rises from a crown of the bole (the same, its depth negative). */
export function collarCreases(st: Stem, lobes: number[][], rb: number, step: number) {
  const ms = netMains(st, lobes, rb).ms.slice().sort((x, y) => x.a - y.a), cq = st.rng.fork('collar');
  const cr = ms.map((m, i) => { const b = i + 1 < ms.length ? ms[i + 1].a : ms[0].a + Math.PI * 2, g = b - m.a; return [m.a + g * cq.range(0.4, 0.6), Math.max(0.2 * g, 1.2 * step), rb * cq.range(1, 2), cq.range(0.2, 0.3), m.a, b]; });
  for (const m of ms) if (!m.lobe) cr.push([m.a, Math.max(0.3, 1.5 * step), rb * cq.range(0.8, 1.2), -cq.range(0.08, 0.12), m.a, m.a]);
  return cr;
}

// A spreading root net (form.net, structure.rootNet: a maple's, a plane's, a linden's foot; T-882). Six to eight main
// roots of strongly unequal girth leave the collar, each at its own height, run out two to five trunk widths and
// fork, the children forking again, each fork sharing its parent's cross-section between its two arms by the pipe
// model, r² = r₁² + r₂² (Shinozaki, Yoda, Hozumi and Kira, "A quantitative analysis of plant form: the pipe model
// theory", 1964), as roots do at their forks (Oppelt et al., "Structure and fractal dimensions of root systems of four
// co-occurring fruit tree species", 2001). Each root is a round tube (a generalised cylinder, Agin and Binford 1976),
// a little flattened, lying half sunk in the soil with the ground showing between it and the next. Where two roots'
// courses meet in plan one passes over the other: the upper arches up by the lower's radius and its own less a
// fusing depth, the lower stays down and swells a little, and the upper's underside hangs into it, so the two read as
// grafted where they touch (roots of one tree graft where they cross and press: Graham and Bormann, "Natural root
// grafts", Botanical Review, 1966). A root that can arch over neither way ends there, inside the other, fused. Every
// free end dives under the ground, steepening from about 28 to 57 degrees, while still over half its starting girth. The bark runs on from
// the bole into each root and from a root into its forks (the joint array, as on a limb's collar). All from its own
// stream ('root net'), so nothing else moves.
export function rootNet(c: NetContext) {
  const { F, d, tr, lobes, rb, nets, stems, c0, bin, R0, k, hiF, hv, deep, boleBark, fitDraw, draw } = c;
  const NET = F.net!, low = d < 0.5, most = 2, DIVE = 1.4;
  const { rn, ms, rhos } = netMains(tr, lobes, rb);
  if (nets) nets.main = rhos.slice();
  // (a root: its course in plan, points c at distances xs along; L long; radius by rho; its forks [x, the child's
  // share of the section, side]; its waviness in height (lam, ph), dive slope sl and start (xd), how high it leaves
  // the collar (e, in its radii, out to x0 + 5 radii); its ridge on the bole (xb, h0); where it is lifted over another
  // [x, plateau, ramp, rise] and held down under one [from, to, x, half-width of the graft]; the root it ends inside
  // and where; its parent and where on it)
  type Path = { c: V[]; xs: number[]; L: number; rho0: number; gen: number; r: Random; forks: number[][]; lam: number; ph: number; sl: number; ld: number; xd: number; e: number; x0: number; xf: number; xb?: number; h0?: number; up: number[][]; low: number[][]; into?: [Path, number]; pa?: Path; at: number; rows: Row[]; start: number; id?: number };
  // (its radius: tapering a little, by the pipe model at each fork, and to about half over its last five radii; never
  // under 0.45 of its start, so it goes into the ground thick)
  // (T-882b: a main root tapers fast near the bole, from its buttress shoulder to about 0.6 of it within two trunk radii,
  // then slowly; an arm evenly. Never under 0.45 of its start at a free end, so it goes into the ground thick)
  const rho = (P: Path, x: number) => { let f = P.rho0 * (P.gen ? lerp(1, 0.8, clamp(x / P.L, 0, 1)) * (P.into ? 1 : lerp(1, 0.75, smooth(P.L - 4 * P.rho0, P.L, x))) : lerp(0.55, 1, Math.exp(-x / (0.9 * rb)))); for (const [fx, q] of P.forks) f *= lerp(1, Math.sqrt(1 - q), smooth(fx, fx + 1.5 * P.rho0, x)); return P.into ? f : Math.max(f, (P.gen ? 0.55 : 0.45) * P.rho0); };
  // (where on its course a point x lies, and the course's direction there)
  const on = (P: Path, x: number): [V, V] => {
    let j = 0;
    while (j < P.xs.length - 2 && P.xs[j + 1] < x) j++;
    const t = clamp((x - P.xs[j]) / (P.xs[j + 1] - P.xs[j]), 0, 1);
    return [lerpV(P.c[j], P.c[j + 1], t), norm(sub(P.c[j + 1], P.c[j]), [1, 0, 0])];
  };
  // (its centre's height lying: 0.4 of its radius up, gently undulating, higher where it leaves the collar; an arm
  // starts at its parent's centre; a free end dives, a fused one meets its host's centre)
  const yb = (P: Path, x: number): number => {
    let y = rho(P, x) * (0.4 + 0.05 * Math.sin(P.ph + (2 * Math.PI * x) / P.lam)) + P.e * rho(P, x) * (1 - smooth(P.x0, P.x0 + 5 * P.rho0, x));
    // (pressed a third of its radius further into the soil where another root lies over it)
    y -= P.low.reduce((m, [, , xk, ws, pr]) => Math.max(m, (pr ?? 0) * rho(P, x) * (1 - smooth(ws, ws + P.rho0, Math.abs(x - xk)))), 0);
    // (an arm leaving a root where it is lifted rises with it, coming down over five of its radii)
    y += rise(P, x);
    return P.into ? lerp(y, Math.min(y, yOf(P.into[0], P.into[1])), smooth(P.L - 3 * P.rho0, P.L, x)) : y - dive(P, Math.max(0, x - P.xd));
  };
  // (a free end's dive, u past its start: from nearly level, so there is no knee, steepening evenly to about 54 degrees
  // at the floor and on, over two to three of its radii: the root seen bending down into the soil while still thick,
  // its top going under, not ending in a rounded cap on the ground (T-882b))
  const dive = (P: Path, u: number) => P.sl * u + (DIVE - P.sl) * u * u / (2 * P.ld);
  const rise = (P: Path, x: number): number => (P.pa ? (yOf(P.pa, P.at) - yb(P.pa, P.at)) * (1 - smooth(0, 5 * P.rho0, x)) : 0);
  const yOf = (P: Path, x: number) => yb(P, x) + P.up.reduce((m, [xk, pk, Rk, dy]) => Math.max(m, dy * (1 - smooth(pk, pk + Rk, Math.abs(x - xk)))), 0);
  // (a lower root swells by a tenth where another lies over it, as grafted roots do)
  const graft = (P: Path, x: number) => 1 + P.low.reduce((m, [, , xk, ws]) => Math.max(m, 0.1 * (1 - smooth(ws, ws + P.rho0, Math.abs(x - xk)))), 0);
  const plan = (p: V, head: number, L: number, rho0: number, gen: number, r: Random, o: { xb?: number; h0?: number; pa?: Path; at?: number; straight?: boolean; swing?: number; end?: boolean }): Path => {
    const forks: number[][] = [], nf = gen >= most || o.end ? 0 : gen === 0 ? (r.float() < 0.35 ? 1 : 2) : gen === 1 ? (r.float() < 0.85 ? 1 : 0) : r.float() < 0.5 ? 1 : 0;
    const x0 = o.xb ?? 0;
    for (let k = 0; k < nf; k++) {
      const fx = (nf === 2 ? (k ? r.range(0.5, 0.65) : r.range(0.22, 0.38)) : r.range(0.25, 0.55)) * (gen ? 1 : 0.7);
      // (T-882b: on a main root, short and thick now, its forks along its free part, past its ridge, and at least 1.5 of its
      // radii before its end)
      const at = gen ? Math.max(x0 + 2.5 * rho0, fx * L) : x0 + fx * (L - x0);
      if (gen ? fx * L > L - 3.2 * rho0 : at > L - 1.5 * rho0) continue;
      forks.push([at, gen ? r.range(0.4, 0.5) : r.range(0.25, 0.4), (k + (r.float() < 0.5 ? 0 : 1)) % 2 ? 1 : -1]);
    }
    const lam = Math.max(L / r.range(1.2, 2.2), 9 * rho0), ph = r.range(0, 6.3), amp = o.straight ? 0 : (o.swing ? 0.3 : 1) * r.range(0.3, 0.5) * (r.float() < 0.35 ? 1.5 : 1) * (gen ? 0.25 : Math.min(1, rho0 / (0.45 * rb)));
    const bend = o.swing ?? r.range(-0.4, 0.4), sl = Math.tan(r.range(0.05, 0.1)), e = gen ? 0 : r.range(0, 0.35);
    // (the course, a point every third of its radius, a radius past its end for the buried tip: its heading swinging a
    // quarter to two fifths of a radian either way, one to two times over its length, on a slow drift, kicked away from
    // each fork, and held straight over its last three radii, so it goes under along its own heading)
    const c: V[] = [p], xs = [0];
    let kick = 0, q = p;
    for (let x = 0; x < L + rho0; ) {
      const dx = 0.3 * rho0;
      kick -= forks.reduce((a, [fx, , sd]) => a + (x < fx && x + dx >= fx ? 0.12 * sd : 0), 0);
      const xh = Math.min(x + 0.5 * dx, L - 3 * rho0), h = o.straight ? head + kick : head + (bend * xh) / L + amp * (Math.sin(ph + (2 * Math.PI * xh) / lam) - Math.sin(ph)) + kick;
      q = add(q, [Math.cos(h), 0, Math.sin(h)], dx);
      x += dx;
      c.push(q);
      xs.push(x);
    }
    const P: Path = { c, xs, L, rho0, gen, r, forks, lam, ph, sl, ld: 1, xd: Infinity, e, x0, xf: x0 + 0.5 * rho0, xb: o.xb, h0: o.h0, up: [], low: [], pa: o.pa, at: o.at ?? 0, rows: [], start: -1 };
    P.ld = (2 * (yb(P, L) + 0.95 * rho(P, L))) / (sl + DIVE);
    P.xd = L - P.ld;
    return P;
  };
  // (every point where two roots' courses cross in plan, along the first: [x on a, x on b, sine of the angle])
  const meets = (a: Path, b: Path) => {
    const out: number[][] = [];
    for (let i = 0; i + 1 < a.c.length && a.xs[i] < a.L; i++) {
      const p = a.c[i], u = sub(a.c[i + 1], p);
      for (let j = 0; j + 1 < b.c.length && b.xs[j] < b.L; j++) {
        const q = b.c[j], v = sub(b.c[j + 1], q), den = u[0] * v[2] - u[2] * v[0];
        if (Math.abs(den) < 1e-12) continue;
        const w = sub(q, p), s = (w[0] * v[2] - w[2] * v[0]) / den, t = (w[0] * u[2] - w[2] * u[0]) / den;
        if (s >= 0 && s < 1 && t >= 0 && t < 1) out.push([a.xs[i] + s * (a.xs[i + 1] - a.xs[i]), b.xs[j] + t * (b.xs[j + 1] - b.xs[j]), Math.abs(den) / (len(u) * len(v))]);
      }
    }
    return out;
  };
  // (whether a root may be lifted over [a, b]: clear of its collar, its forks, its dive, its end and of where it is
  // held down; and whether it may be held down there: clear of its collar and dive and of where it is lifted)
  // (the ramps' outer halves may run over a graft; a fork under a lift is lifted too, its arm rising with it; a root
  // may be held down anywhere off its ridge)
  const canLift = (P: Path, x: number, pk: number, Rk: number) => { const a = x - pk - 0.5 * Rk, b = x + pk + 0.5 * Rk; return x - pk - Rk >= P.xf && x + pk + Rk <= Math.min(P.xd, P.L) - 0.5 * P.rho0 && !P.low.some(([l, h]) => h > a && l < b); };
  const canHold = (P: Path, a: number, b: number) => a >= P.x0 + 0.5 * P.rho0 && b <= P.L && !P.up.some(([x, pk, Rk]) => x + pk + 0.5 * Rk > a && x - pk - 0.5 * Rk < b);
  // (one root over the other at a crossing (xu along the upper, xl the lower, sn the sine of their angle), if both
  // have room: the upper's centre raised to the lower's top plus its own half-height less the fusing depth, on a
  // plateau over the lower's width, with ramps no steeper than about 24 degrees on average)
  const over = (U: Path, xu: number, D: Path, xl: number, sn: number) => {
    const ru = rho(U, xu), rl = rho(D, xl), fuse = 0.25 * Math.min(ru, rl);
    const pk = Math.min(rl / Math.max(sn, 0.4), 2.5 * rl) + 0.3 * ru, ws = Math.min(ru / Math.max(sn, 0.4), 2.5 * ru);
    const dy = yOf(D, xl) - 0.3 * rl + 1.07 * rl + 0.95 * ru - fuse - yb(U, xu), Rk = Math.max(2.2 * dy, 2 * ru);
    if (dy <= 0 || !canLift(U, xu, pk, Rk) || !canHold(D, xl - ws - 0.5 * ru, xl + ws + 0.5 * ru)) return false;
    U.up.push([xu, pk, Rk, dy]);
    D.low.push([xl - ws - 0.5 * ru, xl + ws + 0.5 * ru, xl, ws, 0.3]);
    crs.push([U, xu, D, xl, fuse]);
    return true;
  };
  // (a new root's crossings with every root already planned, taken in order along it; where it can go neither over nor
  // under, it ends there inside the other, fused, or, if it would be a stub, is not drawn)
  const all: Path[] = [], crs: [Path, number, Path, number, number][] = [];
  const settle = (N: Path) => {
    // (all of it undone if the root is not drawn after all, so nothing arches over a root that is not there)
    const snap = [...all, N].map((E) => [E.up.length, E.low.length]), nc = crs.length;
    const undo = () => { [...all, N].forEach((E, i) => { E.up.length = snap[i][0]; E.low.length = snap[i][1]; }); crs.length = nc; return false; };
    const xs = all.flatMap((E) => (E === N.into?.[0] ? [] : meets(N, E).filter(([xn, xe]) => !(E === N.pa && Math.abs(xe - N.at) < 3 * N.rho0 + rho(E, xe)) && !(N.pa && E.pa === N.pa && E.at === N.at && xn < 4 * N.rho0)).map((m) => [...m, all.indexOf(E)]))).sort((a, b) => a[0] - b[0]);
    for (const [xn, xe, sn, ei] of xs) {
      if (xn >= N.L) break;
      const E = all[ei], thin = rho(N, xn) < rho(E, xe);
      const first = N.r.float() < 0.7 === thin;
      if (first ? over(N, xn, E, xe, sn) || over(E, xe, N, xn, sn) : over(E, xe, N, xn, sn) || over(N, xn, E, xe, sn)) continue;
      // (two main roots meeting by the bole, on their ridges, merge into the collar; further out a main root ends in the
      // other, fused; an arm too short for that is not drawn)
      if (!N.gen && xn < N.x0 + 1.5 * N.rho0) continue;
      if (N.gen && (xn < 5 * N.rho0 || rise(N, 0) > 0.1 * N.rho0)) return undo();
      N.L = xn; N.into = [E, xe]; N.xd = Infinity;
      N.forks = N.forks.filter(([fx]) => fx < xn - 3 * N.rho0);
      break;
    }
    // (a fused end is held down in its host, which swells round it)
    // (T-882b: a main root ending in another by the bole, on its ridge, where it cannot be held down, is kept, ending in
    // it as it stands: two heavy roots joined near the trunk)
    if (N.into) { const [E, xe] = N.into; if (canHold(E, xe - 2 * N.rho0, xe + 2 * N.rho0)) E.low.push([xe - 2 * N.rho0, xe + 2 * N.rho0, xe, N.rho0]); else if (N.gen) return undo(); }
    all.push(N);
    return true;
  };
  // The main roots, each from its ridge on the bole.
  const mains: Path[] = [];
  // (the lightest main, two of six, swings round toward its nearest neighbour: its heading starts turned two fifths of the
  // way to it and turns on by 1.7 to 2.1 times the angle between them, so the two meet near the bole, where it ends in
  // the other, grafted, two thick roots joined, or arches over it if there is room)
  const dirs = ms.map((m) => add(scale(tr.ref[0], Math.cos(m.a)), bin, Math.sin(m.a))), hs = dirs.map((o) => Math.atan2(o[2], o[0]));
  const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI)), swing = rhos.map((_, i) => i).sort((a, b) => rhos[a] - rhos[b]).slice(0, ms.length >= 6 ? 2 : 1);
  // (T-882b: how far a main root reaches from the trunk's axis to where it goes under: at most 3.4 trunk radii, and
  // about a third of the crown's radius on a tree of small crown for its girth (an ancient oak's), though never under
  // 1.9 radii, so the roots are underground within 2 to 4 trunk radii as in a mature maple's foot)
  // (the crown's radius: the furthest any branch reaches from the trunk's foot in plan)
  let crownR = 0;
  for (const s of stems) if (s.level >= 1) for (const p of s.pos) crownR = Math.max(crownR, Math.hypot(p[0] - c0[0], p[2] - c0[2]) || 0);
  const cap = clamp(0.3 * crownR, 1.9 * rb, 3.4 * rb);
  ms.forEach((m, i) => {
    const r = rn.fork(`m${i}`), rho0 = rhos[i], lead = rho0 / Math.max(...rhos), o = dirs[i];
    let head = hs[i] + r.range(-0.15, 0.15), sw: number | undefined;
    if (swing.includes(i)) { const nb = hs.map((h, j) => (j === i ? 9 : wrap(h - hs[i]))).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a)), sd = Math.sign(nb); head += 0.4 * nb + 0.1 * sd; sw = nb * r.range(1.7, 2.1); }
    const X = Math.min(0.4 * R0 + rb * lerp(2, 2.9, 0.6 * lead + 0.4 * r.float()) * lerp(0.85, 1, NET) * Math.sqrt(k), cap - 0.6 * R0);
    // (the ridge, the buttress shoulder the bole flares into, ends about a trunk radius out and stands 1.2 to 1.8 radii
    // up the bole, the heavier root higher, so trunk and roots read as one mass)
    const xb = Math.min(0.3 * R0 + lerp(0.8, 1, hiF) * rb, 0.4 * X), h0 = Math.max(rb * lerp(1.2, 1.8, lead) * r.range(0.85, 1.15), m.lobe ? 1.8 * hv * lerp(0.8, 1.1, lead) : 0);
    const P = plan([c0[0] + o[0] * 0.6 * R0, 0, c0[2] + o[2] * 0.6 * R0], head, X, rho0, 0, r, { xb, h0, swing: sw });
    if (settle(P)) mains.push(P);
  });
  // Then their arms, generation by generation: about half of the first generation and a third of the second run
  // toward the neighbouring main root on their side, if one lies about where they would go, and on across it (the
  // first such arm of the tree ending inside it, fused), so the roots close round holes, a net.
  let queue = mains, nFuse = 0;
  const reach = Math.max(...mains.map((P) => { const e = on(P, P.L)[0]; return Math.hypot(e[0] - c0[0], e[2] - c0[2]); }));
  const arms: Path[] = [];
  while (queue.length) {
    const next: Path[] = [];
    for (const pa of queue) for (const [fx, q, sd] of pa.forks) {
      // (lower details: first arms only; at the lowest, where the GLB's smallest level must stay small, none)
      if ((low && pa.gen >= 1) || d < 0.3 || fx >= pa.L - (pa.gen ? 3 : 1.5) * pa.rho0) continue;
      const r = pa.r.fork(`f${fx.toFixed(4)}`), [pc, dir] = on(pa, fx), rp = rho(pa, fx);
      // (an arm thinner than about a ninth of the bole's radius stays under the soil: not drawn)
      const rc = rp * Math.sqrt(q);
      if (rc < 0.11 * rb) continue;
      const hd = Math.atan2(dir[2], dir[0]) + sd * r.range(0.3, 0.65);
      let Lc = Math.max(7 * rc, (pa.L - fx) * r.range(0.5, 0.85) + 0.2 * rb), head = hd, fuse: [Path, number] | undefined;
      let steered = false;
      // (the neighbour's point it heads for: on its side, 0.5 to 2 rad off its parent's heading, within two and a half
      // of its lengths (or three base radii), where the neighbour lies proud and far enough off for the arm to arch
      // over it: the nearest. The first such arm of the tree ends in it, fused, where the neighbour is the thicker)
      if (r.float() < (pa.gen === 0 ? 0.7 : pa.gen === 1 ? 0.2 : 0)) for (const fu of nFuse > 1 || pa.gen > 1 || yOf(pa, fx) - yb(pa, fx) > 0.1 * rp ? [false] : [true, false]) {
        let best: [Path, number] | undefined, bd = Infinity;
        for (const nb of [...mains, ...arms]) if (nb !== pa && nb.pa !== pa && nb !== pa.pa && !nb.into) nb.xs.forEach((x) => {
          const rl = rho(nb, x);
          if (x < nb.xf + 2 * rc || x > Math.min(nb.xd, nb.L) - 3 * rc || rl < (fu ? 1.1 : 0.7) * rc) return;
          const pt = on(nb, x)[0], dl = len(sub(pt, pc)), ta = sd * (Math.atan2(pt[2] - pc[2], pt[0] - pc[0]) - Math.atan2(dir[2], dir[0])), turn = ta - 2 * Math.PI * Math.round(ta / (2 * Math.PI));
          if (dl > Math.max(2.5 * Lc, 3 * rb) || dl < (fu ? 6 * rc : 2.3 * rc + 1.4 * rl + 2.2 * (1.2 * rl + 0.3 * rc)) || turn < 0.5 || turn > 2) return;
          if (dl < bd) { bd = dl; best = [nb, x]; }
        });
        if (!best) continue;
        const pt = on(best[0], best[1])[0];
        head = Math.atan2(pt[2] - pc[2], pt[0] - pc[0]);
        steered = true;
        if (fu) { nFuse++; Lc = bd; fuse = best; } else Lc = bd + rho(best[0], best[1]) + 3 * rc + r.range(6, 9) * rc;
        break;
      }
      // (T-882b: an arm reaches no further from the trunk than the furthest main root: shortened to end inside that, if
      // it can still be five of its radii long)
      if (!fuse) Lc = Math.min(Lc, 0.9 * (reach - Math.hypot(pc[0] - c0[0], pc[2] - c0[2])));
      if (Lc < (fuse ? 6 : 5) * rc) continue;
      const ch = plan(pc, head, Lc, rc, pa.gen + 1, r, { pa, at: fx, straight: steered, end: !!fuse });
      if (fuse) { ch.into = fuse; ch.xd = Infinity; }
      // (an arm whose end would come within three of its radii of another free end is not drawn: a claw of finger ends)
      const ce = on(ch, ch.L)[0];
      // (nor one reaching past the furthest main root's end: the lowest detail, mains only, keeps the foot's extent)
      if (Math.hypot(ce[0] - c0[0], ce[2] - c0[2]) > reach) continue;
      if (!ch.into && [...mains, ...arms].some((E) => !E.into && Math.hypot(on(E, E.L)[0][0] - ce[0], on(E, E.L)[0][2] - ce[2]) < 3 * rc)) continue;
      if (!settle(ch)) continue;
      arms.push(ch);
      next.push(ch);
    }
    queue = next;
  }
  // The rows of each root: its ridge's, one every 2.2 to 3.5 radii by detail (5 at the lowest), a row at each fork, either side of and on
  // each crossing and graft, and the dive's: where it starts, half-way, just before and at the floor (so the floor cuts
  // the tube on a row, a clean ring at soil level), its end, and one past it, buried.
  const rowsOf = (P: Path) => {
    const end = P.into ? P.L : P.L + 0.4 * rho(P, P.L), xd = Math.min(P.xd, P.L), fix: number[] = P.xb !== undefined ? (d >= 0.75 ? [0, 0.45 * P.xb, P.xb] : [0, P.xb]) : [0];
    // (the forced rows first; a regular row is dropped where a forced one lies within 0.6 of the spacing)
    const xs: number[] = [], sp = (x: number) => rho(P, x) * (d < 0.3 ? 5 : lerp(3.5, 2.2, d));
    for (const [fx] of P.forks) xs.push(fx);
    for (const [xk, pk, Rk] of P.up) for (const f of d < 0.3 ? [0, pk + Rk] : [0, pk, pk + 0.5 * Rk, pk + Rk]) for (const sd of [-1, 1]) xs.push(xk + sd * f);
    if (d >= 0.3) for (const [, , xk, ws] of P.low) for (const f of [-ws, 0, ws]) xs.push(xk + f);
    if (P.into) xs.push(P.L - 1.5 * P.rho0);
    else {
      let lo = xd, hi = P.L;
      for (let i = 0; i < 14; i++) { const m = 0.5 * (lo + hi); if (yb(P, m) + 0.9 * rho(P, m) > 0) lo = m; else hi = m; }
      xs.push(...(d < 0.3 ? [xd, lo] : [xd, lo - 0.3 * rho(P, lo), lo]));
    }
    const forced = xs.length;
    for (let x = fix[fix.length - 1]; ;) { x += sp(x); if (x >= xd - 0.3 * P.rho0) break; if (!xs.slice(0, forced).some((f) => Math.abs(f - x) < 0.6 * sp(x))) xs.push(x); }
    const keep = xs.filter((x) => x > (P.xb ?? 0) && x < end).sort((a, b) => a - b), out = fix.slice();
    // (a crossing's or a graft's centre row is kept over a neighbour too close to it)
    const key = new Set([...P.up.map((q) => q[0]), ...P.low.map((q) => q[2])]);
    for (const x of keep) if (x - out[out.length - 1] > 0.5 * rho(P, x)) out.push(x); else if (key.has(x) && out.length > fix.length && !key.has(out[out.length - 1])) out[out.length - 1] = x;
    out.push(end);
    const w0 = P.into ? rho(P.into[0], P.into[1]) * graft(P.into[0], P.into[1]) : 0;
    const ru = rho(P, P.L), pe = Math.asin(clamp((0.4 * ru + Math.min(0.3 * ru, 0.6 * deep)) / (0.9 * ru), -1, 1)), pf = Math.asin(clamp((0.4 * ru - 0.004) / (0.9 * ru), -1, 1));
    return out.map((x): Row => {
      const [c, dir] = on(P, x), s: V = [-dir[2], 0, dir[0]], rr = rho(P, x);
      if (P.xb !== undefined && x <= P.xb) {
        // (the ridge up the bole, as a plain surface root's (see root below), its flanks dark where it meets the soil
        // and the next root: the pockets where two roots part from the bole)
        const f = Math.max(0, 1 - x / P.xb), T = 1.45 * rr + (P.h0! - 1.45 * rr) * f * f, yc = lerp(0.36 * rr, -0.2 * rr, f);
        return { c, s, w: Math.max(rr * (1 + lerp(0.8, 1.1, hiF) * f), 0.5 * f * P.h0!), yc, hh: T - yc, f, x, dk: 0.85 * f };
      }
      let w = rr * graft(P, x);
      // (a fused end swells where it welds into its host, never past 0.8 of the host's half-width, so it ends inside it)
      if (P.into) w = Math.min(w * (1 + 0.45 * smooth(P.L - 3 * P.rho0, P.L, x)), lerp(2 * w, 0.8 * w0, smooth(0.5 * P.L, P.L, x)));
      const yc = yOf(P, x), lift = yc - yb(P, x) + rise(P, x), under = yc + 0.9 * w <= 0.05 * rr;
      // (over a crossing the underside hangs a quarter of its half-height lower and widens, into the root beneath)
      const sg = 0.25 * P.up.reduce((m, [xk, pk, Rk]) => Math.max(m, 1 - smooth(0.6 * pk, pk + 0.3 * Rk, Math.abs(x - xk))), 0);
      return { c, s, w, yc, hh: 0.9 * w, f: 0, x, pe: under ? pe : undefined, pf: under ? pf : undefined, lf: lift > 0.02 * rr, sg };
    });
  };
  // Drawn: the mains, each with its ridge fitted to the bole and the bole's bark on the ridge's upper part (by height,
  // fading over a root's thickness, so the change runs softly down the shoulder); the rest marked as root.
  for (const P of mains) {
    P.rows = rowsOf(P);
    boleBark(P.rows, P.rho0);
    P.rows.forEach((R) => { R.mk = !R.jt; });
    P.start = fitDraw(P.rows);
  }
  // (then each arm, its first rows wearing its parent's bark: u by the angle round the parent's section, v the parent's
  // along)
  for (const ch of arms) {
    const pa = ch.pa!, R0r = pa.rows;
    ch.rows = rowsOf(ch);
    let j = 0;
    while (j < R0r.length - 2 && R0r[j + 1].x! < ch.at) j++;
    const A = R0r[j], B = R0r[j + 1], t = clamp((ch.at - A.x!) / Math.max(B.x! - A.x!, 1e-9), 0, 1), ac = lerpV(A.c, B.c, t), ad = norm(sub(B.c, A.c), [1, 0, 0]);
    const ay = lerp(A.yc, B.yc, t), aw = lerp(A.w, B.w, t), ah = lerp(A.hh, B.hh, t), av = lerp(A.v ?? 0, B.v ?? 0, t), side: V = [-ad[2], 0, ad[0]];
    ch.rows.forEach((R, i) => {
      const share = 1 - smooth(0, 2 * ch.rho0, R.x!);
      if (share <= 0 && (!i || 1 - smooth(0, 2 * ch.rho0, ch.rows[i - 1].x!) <= 0)) { R.mk = true; return; }
      R.jt = (qq) => {
        const dd = sub(qq, ac), ds = dot(dd, side) / Math.max(aw, 1e-6), dy = (qq[1] - ay) / Math.max(ah, 1e-6);
        let ang = Math.atan2(dy, ds);
        if (ang < -0.5 * Math.PI - 0.3) ang += 2 * Math.PI;
        return [clamp((Math.PI + 0.5 - ang) / (Math.PI + 1), 0, 1), av + dot(dd, ad), share, pa.start + 1];
      };
    });
    ch.start = draw(ch.rows);
  }
  // (for tests: every root and arm, its crossings and its end)
  if (nets) {
    const seg = (P: Path) => P.rows.map((R) => [R.x!, R.c[0], R.yc, R.c[2], R.w, R.yc + R.hh, R.f, R.lf ? 1 : 0]);
    const order = [...mains, ...arms];
    order.forEach((P, i) => { P.id = i; });
    for (const P of order) {
      const e = P.rows[P.rows.length - 1];
      let into: number[] | undefined;
      if (P.into) { const [H, xh] = P.into, [hc] = on(H, xh), w = rho(H, xh) * graft(H, xh), y = yOf(H, xh); into = [hc[0], hc[2], w, y + 0.9 * w]; nets.fused++; } else nets.ends.push(e.yc + e.hh);
      nets.segs.push({ gen: P.gen, parent: P.pa ? P.pa.id! : -1, at: P.at, fused: !!P.into, rows: seg(P), ...(into ? { into } : {}) });
      if (P.pa) { const rp = rho(P.pa, P.at), q = P.pa.forks.find((f) => f[0] === P.at)![1]; nets.forks.push([rp, rp * Math.sqrt(1 - q), rp * Math.sqrt(q), P.gen]); nets.joins.push((yOf(P.pa, P.at) + 0.9 * rp) / rp); }
    }
    nets.cross = crs.map(([U, xu, D, xl, fu]) => [U.id!, xu, D.id!, xl, fu]);
  }
}

/**
 * A smoke plume (foliage.haze): a smoke bush's fruiting panicle, Cotinus coggygria, whose sterile flower stalks lengthen
 * after flowering and clothe themselves in long spreading hairs, so the head is a loose cloud 15–20 cm long, pink to
 * buff, that reads from a distance as a puff of smoke (Bean, "Trees and Shrubs Hardy in the British Isles", 8th ed.,
 * vol. 1, 1970). Built as `n` hair-thin branchlets (one sliver triangle each, surface.centre) off the axis by the golden
 * angle (Vogel 1979) to an ovoid's surface, each carrying six hairs (sliver triangles in surface.petal, a few blended
 * toward the centre's colour) that spread out from it; slivers a millimetre or two wide are under a museum pixel, so
 * the screen's multisampling draws the cloud as a soft, see-through haze rather than a solid. `haze` sets how far the
 * hairs reach. Normals point out of the plume's middle, so it shades as one soft mass.
 */
export function smokePlume(b: MeshBuilder, r: Random, P: V, A: V, e1: V, e2: V, L: number, W: number, n: number, haze: number, phase: number, occ: (p: V) => number) {
  const mid = add(P, A, 0.45 * L), oc = occ(mid), hw = 0.0005 + 0.003 * L;
  const sliver = (S: V, T: V, w: number, tint: number, q: number) => {
    const d = sub(T, S), side = norm(rotate(perpendicular(norm(d)), norm(d), r.range(0, Math.PI)));
    const vs = [add(S, side, -w), add(S, side, w), T].map((p, i) => {
      const o = norm(add(sub(p, mid), A, -0.2 * dot(sub(p, mid), A))), v = b.vertex(p[0], p[1], p[2], o[0], o[1], o[2], i === 2 ? 0.5 : i, i === 2 ? 1 : 0, 0, 1, phase, 0.3 * q + (i === 2 ? 0.35 : 0.1));
      b.setOcclusion(v, oc); b.setTint(v, tint); return v;
    });
    b.triangle(vs[0], vs[1], vs[2]);
  };
  for (let i = 0; i < n; i++) {
    const q = (i + r.float()) / n, th = i * GOLDEN + r.range(-0.4, 0.4), o = add(scale(e1, Math.cos(th)), e2, Math.sin(th));
    // (an ovoid: widest a third of the way up, closing to the tip; the branchlets angled up along the axis)
    const R = W * (0.25 + 0.75 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.15 + q)), 0.7)) * r.range(0.6, 1);
    const B = add(P, A, L * q * 0.85), T = add(add(B, o, R), A, L * (0.05 + 0.15 * r.float()));
    sliver(B, T, hw * 1.4, 1, q);
    for (let j = 0; j < 6; j++) {
      const u = (j + r.float()) / 6, H0 = lerpV(B, T, 0.15 + 0.85 * u);
      const dir = norm(add(add(scale(o, 0.7), [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)], 0.9), A, 0.25));
      sliver(H0, add(H0, dir, L * (0.1 + 0.22 * haze) * r.range(0.6, 1.2)), hw, r.float() < 0.3 ? r.range(0.35, 0.6) : 0, q);
    }
  }
}

/** Stilt (prop) roots: arches from the lower trunk out to the ground, quadratic Béziers, as a mangrove's (Rhizophora;
 * Tomlinson, "The Botany of Mangroves", 1986). Bark tubes, still in the wind. With `rootLimbs`, that share instead
 * drop plumb from points along the main limbs and thicken into pillars at the ground, a banyan's (Ficus benghalensis;
 * Zhekun and Gilbert, "Moraceae", Flora of China 5, 2003). */
export function stilts(b: MeshBuilder, stems: Stem[], st: TreePlan, d: number, rng: Random) {
  const H = st.height, sides = d >= 0.5 ? 6 : d >= 0.15 ? 4 : 3, tr = stems[0], limbs = stems.filter((s) => s.level === 1);
  for (let k = 0; k < st.roots!; k++) {
    const r = rng.fork(`${k}`), az = k * GOLDEN + r.range(-0.3, 0.3), out: V = [Math.cos(az), 0, Math.sin(az)];
    const h = H * (st.rootHeight ?? 0.15) * r.range(0.45, 1.1), s = clamp(h / tr.length, 0, 1), p = sample(tr, s).p, R = tr.radAt(s) * (1 + tr.flareAt(s));
    const D = H * (st.rootSpread ?? 0.3) * r.range(0.7, 1.2);
    let P0 = add(p, out, R * 0.6), P2: V = [p[0] + out[0] * D, -0.05, p[2] + out[2] * D], P1 = add(add(P0, out, D * 0.5), UP, h * 0.35);
    // (a limb root runs from the ground up, so the tube's thick end is its foot)
    if (st.rootLimbs && limbs.length && r.float() < st.rootLimbs) { P2 = sample(limbs[k % limbs.length], r.range(0.3, 0.8)).p; P0 = [P2[0], -0.05, P2[2]]; P1 = lerpV(P0, P2, 0.5); }
    const N = d >= 0.4 ? 8 : 3, pts = Array.from({ length: N + 1 }, (_, i) => { const u = i / N; return add(add(scale(P0, (1 - u) ** 2), P1, 2 * u * (1 - u)), P2, u * u); });
    tube(b, pts, pts.map((_, i) => R * 0.22 * (1 - (0.32 * i) / N)), sides, () => [0, 0, 0, 0], () => 1);
  }
}

/** Leaf rosettes (foliage.rosette): long leaves fanned round each finest stem's tip, the inner ones upright and the
 * outer ones out past level and drooping, set by the golden angle: a dragon tree's or a Joshua tree's tufts. */
export function rosettes(b: MeshBuilder, stems: Stem[], fo: Foliage, d: number, rng: Random) {
  const deepest = deepestOf(stems), n = Math.max(4, Math.round(fo.rosette! * Math.min(1, leafTrianglesAt(d) * 1.3))), L = fo.leafSize, half = cardHalfWidth(fo.leafShape, fo.leafAspect);
  const dead = fo.deadLeaves ?? 0, rows = d >= 0.6 ? 4 : 2;
  const leaf = (st: Stem, P: V, dir: V, t: V, sz: number, cell: ReturnType<typeof atlasCell>, tint: number, occ: number, s: number, droop: number) => {
    const side = norm(cross(dir, t), perpendicular(t)), face = norm(cross(side, dir));
    atlasLeaf(b, rows, sz, half, fo.fold, (v) => add(add(P, dir, sz * v), DOWN, droop * v * v), () => face, () => side,
      { ...cell, tint, occ: () => occ, wind: (v) => [0, bendAt(st, s), st.phase, v] });
  };
  stems.filter((s) => s.level === deepest && !s.fine).forEach((st, q) => {
    const r = rng.fork(`${q}`), t = st.tan[st.tan.length - 1], P = st.pos[st.pos.length - 1], e1 = perpendicular(t), e2 = cross(t, e1);
    // (with dead leaves below, the live head closes into a ball, its outer leaves reaching back past level: a Joshua
    // tree's or a yucca's pom-pom (Gucker, "Yucca brevifolia", Fire Effects Information System, USDA, 2006))
    const back = lerp(115, 150, Math.min(1, dead * 3));
    for (let k = 0; k < n; k++) {
      const ph = lerp(12, back, Math.sqrt((k + 0.5) / n)) * RAD * r.range(0.9, 1.1), az = k * GOLDEN, sz = L * r.range(0.8, 1.1);
      const dir = add(scale(t, Math.cos(ph)), add(scale(e1, Math.cos(az)), e2, Math.sin(az)), Math.sin(ph));
      const cell = atlasCell(r.float(), r.float());
      leaf(st, P, dir, t, sz, cell, r.float() * 0.98, 1, 1, sz * fo.leafDroop * 0.4 * ph);
    }
    // Dead leaves (foliage.deadLeaves): last years' leaves stay on, turned down and lying back along the stem below the
    // head, a thatch that thins further down; their tint carries the season code for fully browned (as a palm's skirt).
    if (!dead) return;
    const rd = r.fork('dead'), m = Math.round(n * 1.6 * Math.min(3, (dead * st.length) / L));
    for (let k = 0; k < m; k++) {
      const u = (k + rd.float()) / m, s = 1 - dead * u * 0.97 - (0.25 * L) / Math.max(L, st.length), at = sample(st, clamp(s, 0, 1)), az = k * GOLDEN + rd.range(-0.3, 0.3);
      const rad = norm(add(scale(at.r, Math.cos(az)), cross(at.t, at.r), Math.sin(az))), a = rd.range(15, 45) * RAD, sz = L * rd.range(0.7, 1);
      if (rd.float() < u * 0.5) continue;
      leaf(st, add(at.p, rad, at.rad * 0.8), norm(add(scale(at.t, -Math.cos(a)), rad, Math.sin(a))), at.t, sz, atlasCell(rd.float(), rd.float()), 1023 + rd.float() * 0.98, 0.75 - 0.3 * u, s, 0);
    }
  });
}

/** A root net's pocket (moved from barkMesh in tree.ts, T-922): a dark hollow low on the bole between two roots that
 * part from it, deepest midway between them and at the ground, more where the two are close: the light the
 * neighbouring roots take, an accessibility term (Miller, "Efficient algorithms for local and global accessibility
 * shading", 1994). Sets the bark vertex id's occlusion. */
export function netPocket(b: MeshBuilder, id: number, lob: { rb: number }, la: number[], j: number, radial: number, p: V, onGround: boolean, g: { rad: number }) {
  const a = (j / radial) * 6.2832;
  let k0 = la.length - 1;
  for (let i = 0; i < la.length; i++) if (la[i] <= a) k0 = i;
  const a0 = la[k0], gp = ((la[(k0 + 1) % la.length] - a0 + 6.2832) % 6.2832) || 6.2832, t = ((a - a0 + 6.2832) % 6.2832) / gp;
  const pk = (1 - smooth(0, lob.rb, p[1])) * Math.pow(Math.sin(Math.PI * t), 0.7) * clamp(1.6 - gp / 1.3, 0.35, 1);
  b.setOcclusion(id, (onGround && p[1] < 0.5 * g.rad ? 0.9 + 0.1 * smooth(0, 0.5 * g.rad, p[1]) : 1) * (1 - 0.55 * pk));
}
