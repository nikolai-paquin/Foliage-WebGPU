// Cacti and succulents: ribbed columns (saguaro, organ pipe), barrels and tubercled globes (Mammillaria), prickly-pear
// pads and rosettes of thick leaves (aloe, agave, echeveria), every part a solid, not a card.
//
// Method: each stem, pad and leaf is a generalised cylinder (a loft: a cross-section swept along a centre line,
// framed by rotation-minimising frames as in Bloomenthal, "Calculation of Reference Frames Along a Space Curve",
// Graphics Gems, 1990). A cactus stem's section is a star of N rounded ribs with narrow valleys, its areoles in
// rows along the rib crests, each a felt cushion with a central spine, radial spines and, on Opuntia, a tuft of
// glochids (Mauseth, "Structure-function relationships in highly modified shoots of Cactaceae", Annals of Botany 98,
// 2006; Anderson, "The Cactus Family", Timber Press, 2001). Areoles and tubercles follow crossing spirals: column k
// of N is shifted by k·m/N of the areole spacing, m ≈ N/φ², the parastichy lattice of Vogel, "A better way to
// construct the sunflower head", Mathematical Biosciences 44, 1979; tubercles are the bumps of that lattice. A
// saguaro's arms bud from the trunk and turn upright at an elbow. Prickly-pear pads (cladodes) are thick obovate
// discs, each budding new pads from areoles on its upper rim in planes of their own. Rosette leaves stand at the
// golden angle (Vogel 1979), the oldest outermost and lowest; offsets (pups) are packed touching round the mother.
// Parts: the skin (stems, pads, leaves, flower stalks, and the spines, glochids, felt and teeth as slim solid
// cones) is `bark`, worn with the skin material; flowers and fruit `petals` (tint 0 petal, 1 the centre colour,
// which colours the fruit). Cacti are stiff: every wind weight is 0. On the skin the tint is a rosette leaf's tip
// coordinate (0 at its foot to 1 at its tip; 0 on stems and pads), for the skin shader's reddened tips and margins;
// 2..2.5 marks a spine (drawn in `surface.leaf`), 3 felt; a rosette's teeth and tip spine carry 1, as the very tip
// of its leaf does, so that tip is drawn in the spine colour too.
import { assemble, MeshBuilder, type PlantGeometry } from './geometry';
import { leafTrianglesAt } from './tree';
import type { Random } from './random';
import type { Foliage, SucculentStructure } from './recipe';
import { add, clamp, cross, dot, GOLDEN, len, lerp, norm, perpendicular, RAD, rotate, scale, smooth, strip, sub, UP, type V, type Wind } from './kit';

const Z: Wind = [0, 0, 0, 0], TAU = 2 * Math.PI;
export interface Frames { c: V[]; t: V[]; r: V[]; b: V[]; s: number[] }

/**
 * A closed loft through centre points `pts`: each ring `sides` round, its shape `sec(i, a)` an offset (x along the
 * ring's reference, y along its binormal) for angle a; normals from the surface itself (central differences,
 * wrapping round), a point closing each end. u runs once round (0..1), v in metres along, as the bark expects.
 * `ref0` sets the first frame's reference (the section's x). Returns the frames, for things set on the surface.
 */
export function loft(b: MeshBuilder, pts: V[], sides: number, sec: (i: number, a: number) => [number, number], occ: (i: number, a: number) => number,
  wind: (i: number) => Wind = () => Z, ref0?: V, tint = 0): Frames {
  const n = pts.length, A = (j: number) => (j / sides) * 2 * Math.PI;
  const t = pts.map((_, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  const F: Frames = { c: pts, t, r: [], b: [], s: [] };
  let ref = ref0 ?? perpendicular(t[0]), s = 0;
  const P = pts.map((p, i) => {
    if (i) s += len(sub(p, pts[i - 1]));
    ref = norm(add(ref, t[i], -dot(ref, t[i])), perpendicular(t[i]));
    const bin = cross(t[i], ref);
    F.r.push(ref); F.b.push(bin); F.s.push(s);
    return Array.from({ length: sides }, (_, j) => { const [x, y] = sec(i, A(j)); return add(add(p, ref, x), bin, y); });
  });
  const start = b.vertexCount, row = sides + 1;
  const put = (p: V, nr: V, u: number, i: number, o: number) => { const v = b.vertex(p[0], p[1], p[2], nr[0], nr[1], nr[2], u, F.s[i], ...wind(i)); b.setOcclusion(v, o); b.setTint(v, tint); };
  for (let i = 0; i < n; i++) for (let j = 0; j <= sides; j++) {
    const k = j % sides, p = P[i][k], out = sub(p, pts[i]);
    let nr = norm(cross(sub(P[i][(k + 1) % sides], P[i][(k + sides - 1) % sides]), sub(P[Math.min(n - 1, i + 1)][k], P[Math.max(0, i - 1)][k])), out);
    if (dot(nr, out) < 0) nr = scale(nr, -1);
    put(p, nr, j / sides, i, occ(i, A(k)));
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
    const a = start + i * row + j;
    b.triangle(a, a + 1, a + row); b.triangle(a + 1, a + row + 1, a + row);
  }
  // (the two end points: the tip a little past the last ring, the foot on the first)
  const tip = b.vertexCount, last = start + (n - 1) * row;
  put(add(pts[n - 1], t[n - 1], len(sub(P[n - 1][0], pts[n - 1])) * 0.5), t[n - 1], 0.5, n - 1, occ(n - 1, 0));
  put(pts[0], scale(t[0], -1), 0.5, 0, occ(0, 0));
  for (let j = 0; j < sides; j++) { b.triangle(last + j, last + j + 1, tip); b.triangle(start + j + 1, start + j, tip + 1); }
  return F;
}

/** Points along a stem leaning `a(s)` off upright toward h, at the arc lengths `s` (integrated in small steps). */
export function march(base: V, h: V, a: (s: number) => number, s: number[]): V[] {
  let p = base, at = 0;
  return s.map((x) => {
    for (let k = 0; k < 4; k++) {
      const ds = (x - at) / (4 - k), al = a(at + ds / 2);
      p = add(add(p, UP, Math.cos(al) * ds), h, Math.sin(al) * ds); at += ds;
    }
    return p;
  });
}
/** A stem leaning a0 that turns upright over the arc length T. */
const path = (base: V, h: V, a0: number, T: number, s: number[]) => march(base, h, (m) => a0 * (1 - smooth(0, T, m)), s);
const mixV = (a: V, b: V, f: number) => add(scale(a, 1 - f), b, f);

interface Ctx { st: SucculentStructure; d: number; q: number; halo: number; sb: number; skin: MeshBuilder; petal: MeshBuilder }

/** A needle: a slim three-sided cone in the skin from S along d, L long, r wide at its foot; its tint marks it as
 * spine (2..2.5, or 1 on rosettes, shaded in `surface.leaf`) or felt (3) for the skin shader. */
function cone(c: Ctx, S: V, d: V, L: number, r: number, tint: number) {
  const b = c.skin, e = perpendicular(d), v0 = b.vertexCount, tip = add(S, d, L), o = [0, 1, 2].map((j) => rotate(e, d, j * TAU / 3));
  const put = (p: V, n: V) => { const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, 0, 0, 0, 0); b.setOcclusion(v, 1); b.setTint(v, tint); };
  for (const k of o) put(add(S, k, r), norm(add(k, d, r / L)));
  put(tip, d);
  for (let j = 0; j < 3; j++) b.triangleFacing(v0 + j, v0 + (j + 1) % 3, v0 + 3, add(o[j], o[(j + 1) % 3]));
}

/** A flat spine or lock of hair: one triangle from a base w wide at S, across `side`, to a point L along d, facing n
 * (a third of a cone's cost, for dense cover); its tint as a spine's. */
function flat(c: Ctx, S: V, d: V, side: V, L: number, w: number, n: V, tint: number) {
  const b = c.skin, v0 = b.vertexCount;
  for (const p of [add(S, side, -w / 2), add(S, side, w / 2), add(S, d, L)]) { const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, 0, 0, 0, 0); b.setOcclusion(v, 1); b.setTint(v, tint); }
  b.triangleFacing(v0, v0 + 1, v0 + 2, n);
}

/** A spine from S along dir; curved ones (`spineCurve`) are two cones, the outer bent down. */
function spike(c: Ctx, S: V, dir: V, L: number, rr: Random) {
  const k = c.st.spineCurve, tint = c.st.form === 'rosette' ? 1 : 2 + rr.float() * 0.5;
  let d = norm(dir);
  L *= rr.range(0.7, 1.15);
  if (k > 0) {
    cone(c, S, d, L * 0.55, L * 0.035, tint);
    S = add(S, d, L * 0.5); L *= 0.5;
    d = norm(add(d, [d[0] * d[1], d[1] * d[1] - 1, d[2] * d[1]], k * 1.5));
  }
  cone(c, S, d, L, L * (k > 0 ? 0.05 : 0.035), tint);
}

/** An areole at P (outward normal n, the stem's tangent t): a felt cushion, a tuft of glochids, a central spine and
 * radial spines spread from upright (`spineSpread` 0) to pressed flat (1); fewer spines at lower detail. */
function areole(c: Ctx, P: V, n: V, t: V, rr: Random) {
  const { st, d } = c, L = st.spineLength, e = lerp(1, 0.1, st.spineSpread);
  if (st.wool > 0) cone(c, add(P, n, -L * 0.05), n, L * 0.12, L * 0.2 * st.wool, 3);
  for (let g = Math.round(5 * st.glochids * Math.min(1, d * 2)); g-- > 0;) spike(c, P, add(n, rotate(t, n, rr.float() * TAU), 0.8), L * 0.15, rr);
  const m = st.spineCount, cv = st.cover ?? 0, hr = st.hair ?? 0;
  spike(c, P, add(n, t, -0.25), L, rr);
  // (`cover`: the radials as flat slivers pressed on the skin in a tidy star, a Mammillaria's comb, three for a cone's
  // cost, so the areoles can sit close enough to hide the body)
  for (let j = 1; j < m; j++) {
    const o = rotate(t, n, (j / (m - 1)) * TAU + rr.range(-0.3, 0.3));
    if (cv) { const l = L * rr.range(0.6, 0.9); flat(c, add(P, n, L * 0.03), norm(add(o, n, 0.3 * (1 - cv) + 0.08)), cross(o, n), l, l * 0.14, n, 2.3); } else spike(c, P, add(scale(n, e), o), L * rr.range(0.5, 0.8), rr);
  }
  // (`hair`: long soft locks hanging from each areole down over the stem, an old-man cactus's (Cephalocereus senilis)
  // white coat; flat triangles lying on the skin, fewer at lower detail)
  for (let k = hr ? Math.round(hr * 6 * Math.min(1, d * 2)) : 0; k-- > 0;) {
    const al = norm(add(add(scale(t, -1), n, rr.range(0.05, 0.2)), cross(t, n), rr.range(-0.4, 0.4)));
    // (no longer than the height left above the ground: the stage floor is see-through)
    const Lh = Math.min(L * 5 * rr.range(0.6, 1.2), P[1] / Math.max(0.05, -al[1]));
    if (Lh > L) flat(c, add(P, n, L * 0.1), al, norm(cross(al, n)), Lh, Lh * rr.range(0.12, 0.22), n, rr.range(2.3, 2.5));
  }
}

/** A flower, a fruit or a tubular flower at P on axis n: a cup of petals round a centre, a small egg in the centre
 * colour, or a narrow flaring tube in the petal colour. */
function bloom(c: Ctx, P: V, n: V, size: number, rr: Random, kind = 0) {
  const e = perpendicular(n), pr = c.d >= 0.75 ? 4 : c.d >= 0.45 ? 3 : 2;
  if (!kind) {
    const k = Math.max(3, Math.round((10 + rr.int(0, 6)) * c.q ** 0.8));
    for (let q = 0; q < k; q++) {
      const out = rotate(e, n, (q / k) * 2 * Math.PI + rr.range(-0.1, 0.1)), acr = cross(n, out), w = size * 0.32;
      strip(c.petal, pr, 3, (i, j) => { const v = i / (pr - 1); return add(add(add(P, out, size * (0.15 + 0.85 * v)), n, size * (0.25 + 0.6 * v - 0.2 * v * v)), acr, (j - 1) * w * Math.sin(Math.PI * (0.2 + 0.7 * v))); },
        () => add(n, out, -0.6), (i, j) => ({ u: j / 2, v: i / (pr - 1), wind: Z, occ: 0.75 + 0.25 * i / (pr - 1), tint: 0 }));
    }
  }
  const r = size * [0.22, 0.45, 0.13][kind], L = size * [0.4, 1.1, 1][kind];
  const ring = c.d >= 0.45 ? [0, 0.33, 0.66, 1] : [0, 0.5, 1];
  loft(c.petal, ring.map((x) => add(P, n, x * L)), c.d >= 0.75 ? 6 : 3, (i, a) => { const x = ring[i], k = (kind > 1 ? 0.6 + 0.6 * x * x : Math.sin(Math.PI * (0.15 + 0.7 * x))) * r; return [k * Math.cos(a), k * Math.sin(a)]; }, () => 0.9, undefined, e, kind > 1 ? 0 : 1);
}

/** A living stone (Lithops) at o, H tall: two fat lobes, each a half-cylinder whose flat face meets the other's
 * across a narrow slit, widening a little to a flat, softly rounded top, standing barely above the ground (Cole
 * and Cole, "Lithops: Flowering Stones", 2005, on the plant body: a pair of fused leaves, the windowed top showing). */
function lobePair(c: Ctx, o: V, H: number, rr: Random) {
  const R = H * 0.95, ax = rr.float() * Math.PI, h: V = [Math.cos(ax), 0, Math.sin(ax)], tl = rr.range(-0.06, 0.06);
  // (the rings' heights as shares of H, from just under the ground line (the stage floor is see-through, so nothing
  // is sunk deeper), and their radii: the top flat with a rounded rim)
  const ys = [-0.05, 0.35, 0.62, 0.8, 0.91, 0.97, 1, 1.01], rad = [0.86, 0.95, 1, 0.99, 0.92, 0.72, 0.4, 0.12], sides = Math.max(8, Math.round(20 * Math.sqrt(c.q)));
  for (const sg of [-1, 1]) {
    const e = scale(h, sg), r0 = R * rr.range(0.9, 1.05);
    const v0 = c.skin.vertexCount, pts = ys.map((y): V => add(add(o, UP, y * H), e, R * 0.06 + y * H * tl * sg));
    loft(c.skin, pts, sides, (i, a) => { const x = Math.cos(a), r = r0 * rad[i]; return [r * (x < 0 ? x * 0.1 : x), r * 0.85 * Math.sin(a)]; },
      (i) => (i > 4 ? 0.45 : 1) * lerp(0.6, 1, i / 7), undefined, e);
    // (the tip coordinate in the tint, as a rosette leaf's, with the skin's conventions: 1 at the point closing the top,
    // 0.02 at the one closing the foot; along the sides it rises only to 0.15, below the skin's reddened margins, so
    // only the middle of the flat top, the window, darkens; the sides are flecked by `spots`)
    for (let v = v0, nr = ys.length * (sides + 1); v < c.skin.vertexCount; v++) c.skin.setTint(v, v - v0 < nr ? 0.15 * (Math.floor((v - v0) / (sides + 1)) / (ys.length - 1)) : v - v0 === nr ? 1 : 0.02);
  }
}

/** A fat succulent leaf (a jade's) from P along dir, its blade across `side`: obovate, widest two thirds out, thick
 * as a lens, curving a little upward; the tint its tip coordinate, so the skin reddens its rim and tip. */
function fatLeaf(c: Ctx, P: V, dir: V, side: V, L: number, W: number, Tk: number) {
  const n = c.d >= 0.75 ? 4 : 3, sd = c.d >= 0.75 ? 6 : 4, ts = Array.from({ length: n }, (_, i) => 0.985 * i / (n - 1));
  const wd = (t: number) => W * (0.35 + 0.65 * t ** 0.6) * Math.sqrt(1 - clamp((t - 0.62) / 0.38, 0, 1) ** 2), v0 = c.skin.vertexCount;
  loft(c.skin, ts.map((t) => add(add(P, dir, t * L), UP, t * t * L * 0.2)), sd, (i, a) => [wd(ts[i]) * Math.cos(a), Tk * (0.75 + 0.25 * (1 - ts[i])) * Math.sin(a)], (i) => lerp(0.75, 1, ts[i]), undefined, side);
  for (let v = v0; v < c.skin.vertexCount; v++) c.skin.setTint(v, Math.min(0.98, v - v0 < n * (sd + 1) ? ts[Math.floor((v - v0) / (sd + 1))] : 0.98));
}

/** Forking stems: a pencil cactus's (Euphorbia tirucalli) bushy mass of green sticks, or a jade's (Crassula ovata)
 * thick trunk and branches with pairs of fat leaves at the tips. Each stem forks `arms` times, into two and now and
 * then three, the branches leaving at 20 to 40 degrees and bending back toward the light, each shorter and thinner
 * than its parent: the dichotomous branching model of Honda, "Description of the form of trees by the parameters of
 * the tree-like body", Journal of Theoretical Biology 31, 1971, with the width of each child from its parent's by a
 * constant ratio (`taper` 0: hardly thinner, a pencil's; 1: about 0.72, nearer Leonardo's rule of equal areas). */
function forks(c: Ctx, rng: Random) {
  const { st, d, q } = c, G = st.arms, fk = st.fork ?? 0, wy = st.woody ?? 0, nl = st.tipLeaves ?? 0, ratio = 0.8;
  // (a woody plant's later branches nearly as long as its first, so the trunk is short and the crown broad)
  const rt = wy ? lerp(ratio, 0.95, wy) : ratio, L0 = st.height / ((1 - rt ** (G + 1)) / (1 - rt)), kr = lerp(0.92, 0.72, st.taper);
  // (at lower detail the last two or three generations go, the last kept one lengthened by what they added, so the
  // outline keeps its size while the count of sticks halves for each)
  const top = Math.max(1, G - (d < 0.15 ? (nl ? 1 : 3) : d < 0.3 ? (nl ? 1 : 2) : 0)), nk = nl && Math.max(1, Math.round(nl * q ** (d < 0.15 ? 0.6 : 0.3)));
  let count = 0;
  const seg = (base: V, dir: V, L: number, r: number, g: number, rr: Random) => {
    count++;
    if (g === top && top < G) L *= (1 - rt ** (G - top + 1)) / (1 - rt);
    const rows = d >= 0.75 ? 3 : 2, sides = Math.max(3, Math.round((g < 2 ? 8 : 5) * Math.sqrt(q))), fs = Array.from({ length: rows }, (_, i) => i / (rows - 1));
    const pts = fs.map((f) => add(add(base, dir, f * L), UP, f * f * L * 0.12)), r1 = r * lerp(1, kr, 0.6), end = pts[rows - 1], T = norm(sub(end, pts[rows - 2]));
    loft(c.skin, pts, sides, (i, a) => { const x = lerp(r, r1, fs[i]); return [x * Math.cos(a), x * Math.sin(a)]; }, (i) => lerp(0.6, 1, (g + fs[i]) / (G + 1)), undefined, undefined, g < wy * (G + 1) ? 4 : 0);
    if (g < top) {
      // (two children, now and then three while the plant is small enough, spread evenly round the parent's axis)
      const k = 2 + (count < 220 && rr.chance(0.3 * fk) ? 1 : 0), ph = rr.float() * TAU, e = perpendicular(T);
      for (let j = 0; j < k; j++) {
        const th = rr.range(20, 25 + 15 * fk) * RAD, cd = norm(add(rotate(rotate(T, e, th), T, ph + j * TAU / k), UP, wy ? 0.25 - 0.2 * wy : 0.25));
        seg(add(end, T, -r1 * 0.5), cd, L * rt * rr.range(0.8, 1.1), r1 * kr, g + 1, rr.fork(`f${j}`));
      }
    } else for (let i = 0; i < nk; i++) {
      // (leaf pairs at the tip, each pair a right angle from the last, the lower ones more open)
      const at = add(end, T, -L * Math.min(0.6, i * 0.15)), al = lerp(25, 65, nk > 1 ? i / (nk - 1) : 0) * RAD;
      for (const sg of [-1, 1]) {
        const o = rotate(perpendicular(T), T, i * Math.PI / 2 + (sg > 0 ? 0 : Math.PI)), ld = norm(add(scale(T, Math.cos(al)), o, Math.sin(al))), Ll = st.spineLength * rr.range(0.85, 1.1);
        fatLeaf(c, add(at, o, r1 * 0.6), ld, norm(cross(ld, o)), Ll, Ll * st.leafWidth, Ll * st.leafWidth * st.leafThick);
      }
    }
  };
  for (let k = 0; k < st.stems; k++) {
    const rr = rng.fork(`k${k}`), a = k * GOLDEN + rr.range(-0.4, 0.4), h: V = [Math.cos(a), 0, Math.sin(a)], lean = (k ? rr.range(10, 25) : rr.range(0, 6)) * RAD;
    const at = st.radius * 3 * Math.sqrt(k / Math.max(1, st.stems));
    seg([h[0] * at, -0.01, h[2] * at], norm(add(scale(UP, Math.cos(lean)), h, Math.sin(lean))), L0 * (k ? rr.range(0.75, 0.95) : 1), st.radius * (k ? 0.8 : 1), 0, rr);
  }
}

/** A branched flower mast (`mast` side branches on a rosette's stalk), at(y) the stalk's point y of the way up, Ls
 * its length, rs its radius, nf the flowers of each branch. With `spire` 0 an agave's: the branches leave nearly
 * level up the top half, the lower ones longer, so the outline is a narrow pyramid, each ending in a flat cluster of
 * upright florets (a panicle of umbel-like heads: Gentry, "Agaves of Continental North America", 1982). With
 * `spire` 1 a flowering aloe's candelabra: a few branches from the middle turn upright, each, and the stalk's own
 * tip, a dense conical raceme of hanging tubular flowers, buds pointing up at the top (Reynolds, "The Aloes of South
 * Africa", 1950). */
function mast(c: Ctx, at: (y: number) => V, Ls: number, rs: number, nb: number, nf: number, H: number, rr: Random) {
  const sp = c.st.spire ?? 0, d = c.d;
  // (fewer flowers at lower detail, spread over the same length of stalk)
  nf = Math.max(2, Math.round(nf * c.q ** (sp ? 0.75 : 1.2)));
  // (a raceme from s0 to s1 along the curve p(s): tubular flowers round it, the lower open and hanging)
  const raceme = (p: (s: number) => V, s0: number, s1: number, sz: number) => {
    for (let j = 0; j < nf; j++) {
      const u = j / Math.max(1, nf - 1), a = j * GOLDEN, out: V = [Math.cos(a), 0, Math.sin(a)];
      bloom(c, add(p(lerp(s0, s1, u)), out, sz * 0.25), norm(add(out, UP, lerp(-1.5, 1.5, u))), sz * lerp(1, 0.6, u), rr, 2);
    }
  };
  // (a flat-topped cluster of florets at P: a shallow dome of upright tubes on a sunflower spiral, Vogel 1979)
  const cluster = (P: V, rc: number) => {
    for (let j = 0; j < nf; j++) {
      const r = rc * Math.sqrt((j + 0.5) / nf), a = j * GOLDEN, Q = add(P, [r * Math.cos(a), rc * 0.25 * (1 - (r / rc) ** 2), r * Math.sin(a)]), n = norm(add(UP, [Math.cos(a), 0, Math.sin(a)], r / rc * 0.6));
      loft(c.petal, [Q, add(Q, n, rc * 0.35)], 3, (i, an) => { const r = rc * (0.07 + 0.1 * i); return [r * Math.cos(an), r * Math.sin(an)]; }, () => 0.9, undefined, undefined, 1);
    }
  };
  for (let j = 0; j < nb; j++) {
    const u = nb > 1 ? j / (nb - 1) : 0, a = j * (sp ? TAU / nb : GOLDEN) + rr.range(-0.3, 0.3), out: V = [Math.cos(a), 0, Math.sin(a)], base = at(sp ? lerp(0.38, 0.68, u) : lerp(0.5, 0.95, u));
    const Lb = Ls * (sp ? 0.42 * (1 - 0.35 * u) : lerp(0.17, 0.06, u)) * rr.range(0.85, 1.1);
    const ang = (m: number) => (sp ? lerp(88, 4, smooth(0, Lb * 0.4, m)) : lerp(80, 65, m / Lb)) * RAD, p = (s: number) => march(base, out, ang, [s])[0];
    const ss = (d >= 0.3 ? [0, 0.33, 0.66, 1] : [0, 1]).map((f) => f * Lb);
    // (a bare branch of the stalk, tinted 0.02 as an aeonium's bare stems are: no leaf tip coordinate on it)
    loft(c.skin, march(base, out, ang, ss), d >= 0.45 ? 5 : 3, (i, an) => { const r = rs * (sp ? 0.6 : 0.35) * (1 - 0.15 * i); return [r * Math.cos(an), r * Math.sin(an)]; }, () => 0.85, undefined, undefined, 0.02);
    if (sp) raceme(p, Lb * 0.5, Lb, H * 0.08); else cluster(p(Lb), Lb * 0.45);
  }
  if (sp) raceme((s) => at(s), 0.78, 1, H * 0.08); else cluster(at(1), Ls * 0.05);
}

/** A ribbed (or tubercled) stem from `base`, leaning a0 toward h and straightening over T, L long, R its radius,
 * prof(t) the radius along (0 foot .. 1 tip) as a share of R. Areoles sit on the rib crests or tubercle tips; a
 * flower may sit on the tip. Returns the frames and each ring's radius. */
function stem(c: Ctx, base: V, h: V, a0: number, T: number, L: number, R: number, prof: (t: number) => number, rr: Random, flower: boolean, occ0 = 0.55) {
  const { st, d, q } = c, N = st.ribs, tub = N ? st.tubercles : 0, K = Math.max(N, 6), m = Math.round(K * 0.382);
  // (the areole spacing along a rib, which is also the tubercles' period)
  const g0 = lerp(0.14, 0.022, st.spines) * Math.max(0.5, R / 0.15) ** 0.5 * Math.max(1, st.stems / 3) ** 0.5;
  const rows = Math.min(44, Math.max(7, Math.round(clamp(L / R * 0.3, 10, 16) * Math.sqrt(q)), tub ? Math.ceil(2.6 * L / g0 * Math.sqrt(q)) : 0));
  const ts = Array.from({ length: rows }, (_, i) => Math.min(0.985, 1 - Math.pow(1 - i / (rows - 1), 1.6)));
  const pts = path(base, h, a0, T, ts.map((x) => x * L));
  const sides = Math.max(8, Math.round((N ? N * (d < 0.2 || st.stems > 6 ? 2 : N > 15 || st.stems > 3 ? 3 : 4) : 16) * Math.sqrt(q)));
  const D = 0.3 * st.ribDepth * (N ? 1 : 0), sw = rr.range(0, 6);
  const rib = (i: number, a: number) => (0.5 + 0.5 * Math.cos(N * a)) * lerp(1, 0.5 + 0.5 * Math.cos(TAU * ts[i] * L / g0 + m * a), tub);
  // (a slight irregular swelling along the stem)
  const rad = ts.map((t) => R * prof(t) * (1 + 0.03 * Math.sin(t * L * 2.3 + sw)));
  const F = loft(c.skin, pts, sides, (i, a) => { const r = (rad[i] + c.halo * Math.min(1, 3 * prof(ts[i]))) * (1 - D * (1 - rib(i, a)) ** 2); return [r * Math.cos(a), r * Math.sin(a)]; },
    (i, a) => (0.6 + 0.4 * rib(i, a)) * lerp(occ0, 1, smooth(0, 0.2, ts[i] * L / Math.max(R, 0.2))), undefined, h);
  // (a point on the surface s metres along at angle a: where, its outward normal, the tangent, and whether it is on
  // the body rather than the rounded foot or tip)
  const on = (s: number, a: number): [V, V, V, boolean, number] => {
    const i = Math.max(1, F.s.findIndex((x) => x >= s)), f = clamp((s - F.s[i - 1]) / Math.max(1e-6, F.s[i] - F.s[i - 1]), 0, 1), r = lerp(rad[i - 1], rad[i], f);
    const n = add(scale(norm(mixV(F.r[i - 1], F.r[i], f)), Math.cos(a)), norm(mixV(F.b[i - 1], F.b[i], f)), Math.sin(a));
    return [add(mixV(F.c[i - 1], F.c[i], f), n, r * 1.01), n, norm(mixV(F.t[i - 1], F.t[i], f)), lerp(ts[i - 1], ts[i], f) >= 0.03 && r >= R * 0.15, (rad[i] - rad[i - 1]) / Math.max(1e-6, F.s[i] - F.s[i - 1])];
  };
  if (st.spines > 0 && d >= 0.15) {
    // (areoles: on each crest every g0 metres, column k shifted by k·m/K of that, the spiral lattice; at lower detail,
    // or where the stem's share of the spine budget runs out, whole areoles are skipped; none at the lowest detail)
    const cost = 3 * (1 + Math.round(5 * st.glochids) + st.spineCount * (st.spineCurve > 0 ? 2 : 1)) - (st.cover ? 2 * (st.spineCount - 1) * (st.spineCurve > 0 ? 1.5 : 1) : 0) + (st.hair ? Math.round(st.hair * 6) : 0);
    const f = Math.max(1, K * L * cost / (c.sb * g0)) / q, step = g0 * (tub ? Math.ceil(f - 1e-6) : f), ar = rr.fork('a');
    for (let k = 0; k < K; k++) for (let s = g0 * (1 - ((m * k / K) % 1)); s < F.s[rows - 1]; s += step) {
      const [P, n, t, ok, sl] = on(s, (k / K) * TAU);
      // (`cover` lays its spines on the skin, so they take the surface's own tilt where the stem narrows to its crown)
      if (ok) areole(c, P, st.cover ? norm(add(n, t, -sl)) : n, st.cover ? norm(add(t, n, sl)) : t, ar);
    }
  }
  if (flower) bloom(c, add(pts[rows - 1], F.t[rows - 1], R * 0.05), F.t[rows - 1], Math.max(0.03, R * 0.5), rr);
  return Object.assign(F, { rad });
}

/** Grows a cactus or succulent (see the method at the top of this file). */
export function growSucculent(st: SucculentStructure, _fo: Foliage, detail: number, rng: Random): PlantGeometry {
  const d = clamp(detail, 0, 1), q = leafTrianglesAt(d);
  // (below detail 0.15 the spines go: the stems swell by their reach, so the silhouette keeps its size)
  const c: Ctx = { st, d, q, sb: 11000 / (st.stems + (st.form === 'column' ? st.arms * (1 + Math.round(st.reach ?? 0)) : 0)), halo: d < 0.15 && st.spines > 0 ? st.spineLength : 0, skin: new MeshBuilder(4096, 4096, { tint: true }), petal: new MeshBuilder(256, 256, { tint: true }) };
  const H = st.height, R = st.radius, S = st.stems;
  let fl = st.flowers;
  const wantFlower = () => fl-- > 0;
  // (where the stems stand: a sunflower spiral round the middle, wider for more and larger stems)
  const spot = (k: number, w: number): V => { const r = w * Math.sqrt(k / Math.max(1, S)), a = k * GOLDEN; return [r * Math.cos(a), -0.02, r * Math.sin(a)]; };
  const az = (k: number, rr: Random): V => { const a = k * GOLDEN + rr.range(-0.4, 0.4); return [Math.cos(a), 0, Math.sin(a)]; };
  // (`fork`: stems that fork again and again instead of columns with arms)
  if (st.form === 'column' && st.fork) forks(c, rng);
  else if (st.form === 'column') {
    // (columns: a rounded tip over the last 1.3 radii, a slightly narrower foot)
    const tipOf = (L: number, r: number) => (t: number) => (0.86 + 0.14 * smooth(0, 0.15, t)) * Math.sqrt(1 - clamp((t - 1 + Math.min(0.5, 1.3 * r / L)) / Math.min(0.5, 1.3 * r / L), 0, 1) ** 2);
    for (let k = 0; k < S; k++) {
      const rr = rng.fork(`c${k}`), h = az(k, rr), L = H * (k ? rr.range(0.55, 0.95) : 1), Rk = R * (k ? rr.range(0.8, 1) : 1);
      const lean = S > 1 ? (k ? rr.range(12, 26) + 30 * (st.flare ?? 0) : 3) * RAD : rr.range(0, 4) * RAD;
      const F = stem(c, spot(k, R * 2.2 * Math.sqrt(S)), h, lean, L * (0.45 + 2 * (st.flare ?? 0)), L, Rk, tipOf(L, Rk), rr, wantFlower());
      // (`flare` leans the outer stems further out, an ocotillo's vase of wands)
      // (saguaro arms: from the middle of the trunk, level at first, then an elbow turning them upright)
      for (let m = 0; m < (k ? 0 : st.arms * (1 + Math.round(st.reach ?? 0))); m++) {
        // (`reach`: the arms leave lower on a shorter trunk, longer, and run further out before they turn up, a
        // candelabra euphorbia's dense crown of upright branches; past 0.5 a second, inner ring of as many arms runs
        // out a third as far and stands taller, so the crown is a rounded dome of columns)
        const e = st.reach ?? 0, o = m < st.arms ? 1 : 0.35, ar = rr.fork(`m${m}`), ha = az(m * 2 + 1, ar), at = ar.range(0.4, 0.66) * (1 - 0.5 * e) * F.s[F.s.length - 1];
        const i = Math.max(1, F.s.findIndex((x) => x >= at)), base = add(F.c[i], ha, -Rk * 0.3), La = L * ar.range(0.35, 0.55) * (1 + 0.5 * e) * (1.5 - o / 2), Ra = Rk * ar.range(0.75, 0.9);
        stem(c, base, ha, ar.range(86, 94) * RAD, (Rk * 5 + e * La * 0.9) * o, La, Ra, tipOf(La, Ra), ar, wantFlower(), 1);
      }
    }
  } else if (st.form === 'barrel') {
    for (let k = 0; k < S; k++) {
      const rr = rng.fork(`b${k}`), Rk = R * (k ? rr.range(0.55, 0.9) : 1), Hk = H * Rk / R;
      const F = stem(c, spot(k, R * 1.4 * Math.sqrt(S)), az(k, rr), (k ? rr.range(8, 25) : 2) * RAD, Hk * 2, Hk, Rk, (t) => Math.sqrt(Math.sin(Math.PI * (0.12 + 0.88 * t))), rr, false);
      // (flowers, then fruit, in a ring round the crown: the ring as wide as the flowers need, so many small flowers
      // sit low on the shoulder and a few large ones near the top)
      for (const fr of [0, 1]) {
        const kf = fr ? Math.round(st.fruit / S) : Math.ceil(fl / (S - k)), size = Math.max(0.012, Rk * (kf > 6 ? 0.16 : 0.35) * (fr ? 0.5 : 1));
        let i = F.rad.length - 1;
        while (i > 1 && F.rad[i] < kf * size / Math.PI) i--;
        for (let j = 0; j < kf; j++) {
          const a = (j / kf + fr * 0.5 / kf) * TAU + rr.range(-0.1, 0.1), o = add(scale(F.r[i], Math.cos(a)), F.b[i], Math.sin(a));
          bloom(c, add(F.c[i], o, F.rad[i] * 0.92), norm(add(F.t[i], o, 0.6)), size * rr.range(0.85, 1.1), rr, fr);
        }
        if (!fr) fl -= kf;
      }
    }
  } else if (st.form === 'pads') {
    // (prickly pear: thick obovate pads (cladodes), the first rooted in the soil, each budding one to three more from
    // its upper rim, turned into planes of their own; a new pad that would cut through one already there is turned
    // again, up to six tries, or left out. A pad: foot, along, side, face, scale)
    type Pad = [V, V, V, V, number];
    const rows = Math.max(3, Math.round(8 * Math.sqrt(q))), sides = 4 * Math.max(2, Math.round(4 * Math.sqrt(q)));
    const ts = Array.from({ length: rows }, (_, i) => 0.02 + 0.96 * i / (rows - 1)), pads: Pad[] = [];
    const sn = (t: number) => Math.sqrt(Math.sin(Math.PI * clamp(t, 0, 1)));
    // (the outline: obovate, widest about two-thirds up at nearly the full `radius`, narrowing to a short neck at the
    // foot; Benson, "The Cacti of the United States and Canada", 1982: Opuntia pads broadly obovate to round. Before
    // T-884 it peaked at 0.78 of the radius and tapered from low down, so pads read as narrow spatulas)
    const w = (t: number) => R * sn(t) ** 0.8 * (0.6 + 0.45 * t) * 1.1, th = (t: number) => R * st.leafThick * 0.3 * (0.5 + 0.5 * sn(t));
    const at = (P: Pad, t: number, x: number, z = 0) => add(add(add(P[0], P[1], t * H * P[4]), P[2], x * w(t) * P[4]), P[3], z * th(t) * P[4]);
    const clash = (P: Pad, skip: number) => [0.35, 0.65, 0.95].some((t) => [-0.7, 0, 0.7].some((x) => {
      const p = at(P, t, x);
      return p[1] < 0 || pads.some((Q, j) => {
        if (j === skip) return false;
        const v = sub(p, Q[0]), y = dot(v, Q[1]) / (H * Q[4]);
        return y > -0.1 && y < 1.1 && Math.abs(dot(v, Q[2])) < (w(y) + R * 0.2) * Q[4] && Math.abs(dot(v, Q[3])) < (th(0.5) * 2 + R * 0.15) * Q[4];
      });
    }));
    let fruit = st.fruit;
    const pad = (P: Pad, depth: number, rr: Random) => {
      const me = pads.push(P) - 1, sc = P[4], ar = rr.fork('s');
      // (the section: flat faces and a rounded rim, a superellipse)
      loft(c.skin, ts.map((t) => at(P, t, 0)), sides, (i, a) => { const C = Math.cos(a), Sn = Math.sin(a); return [w(ts[i]) * sc * Math.sign(C) * Math.abs(C) ** 0.75, th(ts[i]) * sc * Math.sign(Sn) * Math.abs(Sn) ** 0.6]; },
        (i) => lerp(0.6, 1, ts[i]) * (me < S ? 0.85 : 1), undefined, P[2]);
      // (areoles in a diagonal lattice on both faces)
      if (st.spines > 0 && d >= 0.15) {
        const gap = lerp(0.09, 0.03, st.spines) * Math.sqrt(sc * H / 0.25) / Math.sqrt(q) * 1.08; // (1.08: the broader pads of T-884 keep the areole count, and the cap, they had)
        for (let y = gap * 0.6, row = 0; y < H * sc * 0.95; y += gap * 0.8, row++) for (let j = -6; j <= 6; j++) {
          const t = y / (H * sc), X = (j + (row % 2) * 0.5) * gap, x = X / (w(t) * sc);
          if (Math.abs(x) > 0.85) continue;
          for (const sg of [-1, 1]) areole(c, at(P, t, x, sg * 1.02 * Math.sqrt(1 - Math.abs(x) ** (8 / 3)) ** 0.6), norm(add(scale(P[3], sg), P[2], x * 0.5)), P[1], ar);
        }
      }
      let made = 0;
      // (two or three from each pad, fanned out sideways across its rim, the clump spreading wider than tall)
      for (let k = depth > 0 && pads.length < 26 ? 2 + rr.int(0, 1) : 0; k > 0; k--) for (let tr = 0; tr < 10; tr++) {
        // (from the upper rim, within about 55 degrees of the pad's own tip, as new cladodes bud from the top areoles;
        // until T-884 out to 77 degrees, so many left from the sides and stood out level as sticks)
        const a = rr.range(-0.95, 0.95), x = Math.sin(a) * 0.85, dn = norm(add(rotate(P[1], P[3], a), UP, rr.range(-0.15, 0.25)));
        const sd = rotate(norm(sub(P[2], scale(dn, dot(P[2], dn)))), dn, rr.range(-1.4, 1.4)), Q: Pad = [add(at(P, 1 - 0.3 * x * x - 0.03, x), dn, -R * sc * 0.15), dn, sd, cross(dn, sd), sc * rr.range(0.75, 0.95)];
        if (!clash(Q, me)) { pad(Q, depth - 1, rr.fork(`p${k}`)); made++; break; }
      }
      // (fruit, the tunas, and flowers on the rims of the top pads)
      if (!made) {
        for (let j = 0, nf = Math.min(fruit, rr.int(2, 4)); j < nf; j++, fruit--) {
          const a = (j / Math.max(1, nf - 1) - 0.5) * 1.5, x = Math.sin(a) * 0.8;
          bloom(c, at(P, 1 - 0.3 * x * x - 0.02, x), norm(rotate(P[1], P[3], a * 0.9)), R * sc * 0.4, ar, 1);
        }
        if (fl > 0) { fl--; bloom(c, at(P, 0.97, 0.3), P[1], R * sc * 0.55, ar); }
      }
    };
    for (let k = 0; k < S; k++) {
      // (the rooted pads from one clump, a pad's width apart, the first upright and the rest leaning out, their feet
      // only a little in the ground: the stage's floor is see-through)
      // (packed tight, about half a pad's width apart, as old pads at the foot of one plant; until T-884 nearly a whole
      // pad apart and leaning further, so the outer ones stood loose on the floor apart from the plant)
      const rr = rng.fork(`p${k}`), h = az(k, rr), tilt = (k ? rr.range(14, 32) : rr.range(0, 12)) * RAD, dir = norm(add(scale(UP, Math.cos(tilt)), h, Math.sin(tilt))), sd = rotate([h[2], 0, -h[0]], dir, rr.range(-0.6, 0.6));
      const P: Pad = [add(spot(k, R * 0.55 * Math.sqrt(S)), UP, -H * 0.03), dir, sd, cross(dir, sd), k ? rr.range(0.8, 0.95) : rr.range(0.95, 1.05)];
      if (!k || !clash(P, -1)) pad(P, st.arms, rr);
    }
  } else {
    // (rosettes: thick leaves at the golden angle, outer ones longer, lower and laid further open; a leaf's share of
    // about 13,000 triangles sets its fineness, so a cluster of many small rosettes stays light: a loft of r rings
    // of s sides costs 2·r·s)
    const n = st.leaves, sizes = Array.from({ length: S }, (_, k) => k ? rng.fork(`z${k}`).range(0.4, 0.85) : 1);
    const total = sizes.reduce((a, s) => a + Math.max(3, Math.round(n * s)), 0), C = clamp(13000 / total, 24, 140) * q;
    // (a loft of r rings of s sides costs 2·r·s; below 12 triangles a leaf, the leaves of the heart, hidden by the
    // older ones round them, are left out, more the lower the detail; the oldest, outermost and the youngest,
    // tallest, stay for the outline)
    const sides = C < 18 ? 3 : clamp(2 * Math.round(Math.sqrt(C) / 2), 4, 12), rows = C < 18 ? (C < 12 ? 2 : 3) : clamp(Math.round(C / (2 * sides)), 3, 8), keep = clamp(C / 12, 0.25, 1);
    const placed: [V, number][] = [], up = st.upright ?? 0, pd = st.paddle ?? 0, fg = st.finger ?? 0, lb = st.lobes ?? 0;
    for (let k = 0; k < S; k++) {
      const rr = rng.fork(`r${k}`), sz = sizes[k], rk = H * sz * (lb ? 1.1 : lerp(0.55, 1, st.spread) * (up ? lerp(1, 0.2, up) : 1)), m = Math.max(3, Math.round(n * sz)), tr = rr.fork('t');
      // (offsets: each pup set touching the rosettes already placed, as near the middle as it will go)
      let o: V = [0, 0, 0], best = 1e9;
      for (let t = 0; k && t < 40; t++) {
        const [c0, r0] = placed[rr.int(0, k - 1)], a = rr.float() * TAU, p = add(c0, [Math.cos(a), 0, Math.sin(a)], (r0 + rk) * 0.8);
        if (len(p) < best && placed.every(([cj, rj]) => len(sub(p, cj)) >= (rj + rk) * 0.78)) { best = len(p); o = p; }
      }
      placed.push([o, rk]);
      // (`reach` on rosettes: each held up on a bare stem from one foot, the rosettes spread apart and the larger
      // higher, as an aeonium's branched shrub of flat rosettes)
      const ro = st.reach ?? 0;
      if (ro) { o = [o[0] * (1 + 2 * ro), H * ro * (2 + 3 * sz), o[2] * (1 + 2 * ro)]; const v0 = c.skin.vertexCount; loft(c.skin, [0, 0.35, 0.7, 1].map((t): V => [o[0] * t * t, o[1] * t - 0.01, o[2] * t * t]), d >= 0.4 ? 5 : 3, (_, an) => [H * 0.1 * Math.cos(an), H * 0.1 * Math.sin(an)], () => 0.6); for (let v = v0; v < c.skin.vertexCount; v++) c.skin.setTint(v, 0.02); }
      if (lb) { lobePair(c, o, H * sz, rr.fork('l')); continue; }
      for (let j = 0; j < m; j++) {
        const age = m > 1 ? 1 - j / (m - 1) : 1, jit = rr.range(-0.1, 0.1), a = pd ? Math.floor(j / 2) * Math.PI / 2 + (j % 2) * Math.PI + jit + k : j * GOLDEN + jit, h: V = [Math.cos(a), 0, Math.sin(a)];
        // (`paddle`: the leaves in opposite pairs, each pair turned a right angle from the last (decussate), so the
        // discs face each other; `upright`: every leaf held near vertical, the older ones a little further out)
        const a00 = lerp(8, 30 + 55 * st.spread, age ** 0.8) + 25 * st.incurve * age;
        const L = H * sz * lerp(0.45, 1, age) * rr.range(0.9, 1.05), W = L * st.leafWidth, a0 = (up ? lerp(a00, lerp(2, 6 + 14 * st.spread, age), up) : a00) * RAD;
        // (far off, the middle-aged leaves of the heart, hidden by the older ones round them, are left out; the few
        // youngest stay, as they stand tallest)
        if (age > 0.1 && age < Math.min(0.85, 1.1 - keep)) continue;
        const ts = Array.from({ length: rows }, (_, i) => Math.min(0.985, i / (rows - 1)));
        // (each leaf bends further open toward its tip; with `incurve` the older ones leave the stem wider and curve
        // back up toward the tip instead, so the rosette closes into a tight, rounded head, as Echeveria agavoides')
        const bend = ((20 + 45 * st.spread * age) * (1 - st.incurve) - 55 * st.incurve * Math.sqrt(age)) * RAD * (up ? 1 - up : 1);
        const pts: V[] = [];
        // (the outer, older leaves' feet sunk by about their own thickness, so the blunt foot of each lies in the ground
        // or under the leaf below it rather than showing its flat end at the rosette's base)
        let p = add(o, UP, (1 - age) * L * (pd ? 0.18 + 0.3 * pd : 0.18) + 0.01 - age * W * Math.min(0.5, st.leafThick) * 0.6);
        for (const [i, t] of ts.entries()) { if (i) { const al = a0 + bend * ((t + ts[i - 1]) / 2) ** 1.5; p = add(add(p, UP, Math.cos(al) * L / (rows - 1)), h, Math.sin(al) * L / (rows - 1)); } pts.push(p); }
        // (plump: a lens of a section, its upper face gently domed and its underside a full keel, the margin
        // rounded, its points set closer together there, where the section turns fastest; the outline narrowing to a
        // short point at the tip, or with `spoon` widest near the tip, as an echeveria's)
        const wd0 = (t: number) => W * lerp(lerp(Math.cos(t * Math.PI / 2) ** 0.8, 1 - t, st.taper) * (0.45 + 0.55 * smooth(0, 0.35, t)),
          (0.35 + 0.65 * Math.sin(Math.min(1, t / 0.72) * Math.PI / 2)) * (t > 0.72 ? Math.cos((t - 0.72) / 0.28 * Math.PI / 2) ** lerp(0.5, 1.2, st.taper) : 1), st.spoon);
        // (`paddle`: a round disc on a short clasping foot; `finger`: a blunt cylinder, as wide as it is thick, with a
        // round end, its section a circle)
        const wd1 = pd ? (t: number) => lerp(wd0(t), W * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, 0.08 + t)) ** 0.5), pd) : wd0;
        const wd = fg ? (t: number) => lerp(wd1(t), W * (0.8 + 0.2 * smooth(0, 0.3, t)) * Math.sqrt(1 - clamp((t - 0.75) / 0.25, 0, 0.98) ** 2), fg) : wd1;
        const tk0 = (t: number) => W * st.leafThick * (1 - 0.6 * t) * Math.cos(t * Math.PI / 2) ** 0.4;
        // (a paddle is a disc of even thickness, so seen edge on it is a blunt slab, not a spike)
        const tk = fg ? (t: number) => lerp(tk0(t), wd(t), fg) : pd ? (t: number) => lerp(tk0(t), W * st.leafThick * (0.6 + 0.4 * Math.sin(Math.PI * t)), pd) : tk0;
        // (the thin flat blades of `upright` and `paddle` leaves turn round their margins in a smaller radius, so they
        // take eight more sides, packed a little closer still at the margins, to keep that turn smooth)
        const thin = (up || pd) && sides >= 8, sl = thin ? sides + 8 : sides, ek = thin ? 0.46 : 0.4;
        const v0 = c.skin.vertexCount, e = (an: number) => an - ek * Math.sin(2 * an);
        const F = loft(c.skin, pts, sl, (i, an) => [wd(ts[i]) * Math.cos(e(an)), tk(ts[i]) * Math.sin(e(an)) * (Math.sin(an) > 0 ? 0.85 : 1)], (i) => lerp(0.45, 1, age) * lerp(0.7, 1, ts[i]), undefined, [h[2], 0, -h[0]]);
        for (let v = v0; v < c.skin.vertexCount; v++) c.skin.setTint(v, v - v0 < rows * (sl + 1) ? ts[Math.floor((v - v0) / (sl + 1))] : v - v0 === rows * (sl + 1) ? 1 : 0.02);
        // (teeth all along both margins, more for more `spines`, a spine at the tip)
        if (st.spines > 0 && d >= 0.15) {
          for (let j = 0, nt = Math.round(st.spines * 18 * q); j < nt; j++) {
            const u = (0.1 + 0.8 * j / Math.max(1, nt - 1)) * (rows - 1), i = Math.min(rows - 2, Math.floor(u)), f = u - i, r = norm(mixV(F.r[i], F.r[i + 1], f));
            for (const sg of [-1, 1]) spike(c, add(mixV(F.c[i], F.c[i + 1], f), r, sg * lerp(wd(ts[i]), wd(ts[i + 1]), f) * 0.97), add(scale(r, sg), F.t[i], 0.6), st.spineLength * 0.4, tr);
          }
          spike(c, add(F.c[rows - 1], F.t[rows - 1], wd(0.985) * 0.3), F.t[rows - 1], st.spineLength, tr);
        }
      }
      // (flowers: a cup in the heart, or with `stalk` a raceme of tubular flowers on a tall stalk, the lower ones
      // open and hanging, the buds at the top pointing up)
      if (fl > 0 && st.stalk > 0) {
        const nf = Math.min(fl, 16), Ls = H * sz * st.stalk, h = az(k, rr), lean = rr.range(0, 8) * RAD, at = (y: number) => march(o, h, () => lean, [y * Ls])[0];
        fl -= nf;
        const nb = st.mast ?? 0, rs = nb ? H * 0.022 * (1 + nb / 8) : H * 0.022;
        loft(c.skin, [0, 0.25, 0.5, 0.75, 1].map(at), d >= 0.45 ? 6 : 3, (i, a) => { const r = rs * (1 - 0.15 * i); return [r * Math.cos(a), r * Math.sin(a)]; }, () => 0.85);
        if (nb) mast(c, at, Ls, rs, nb, st.flowers, H, rr.fork('mast'));
        else for (let j = 0; j < nf; j++) {
          const u = j / Math.max(1, nf - 1), a = j * GOLDEN, out: V = [Math.cos(a), 0, Math.sin(a)];
          bloom(c, add(at(lerp(0.62, 1, u)), out, H * 0.02), norm(add(out, UP, lerp(-1.5, 1.5, u))), H * 0.08 * lerp(1, 0.6, u), rr, 2);
        }
      } else if (fl > 0) { fl--; bloom(c, add(o, UP, H * sz * 0.25), UP, H * sz * 0.25, rr); }
    }
  }
  const skin = c.skin.build(), petal = c.petal.build();
  return assemble({ bark: skin, ...(petal.indices.length ? { petals: petal } : {}) });
}
