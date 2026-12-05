// Flowers: a small clump of stems, each with its leaves and a flower head.
//
// Heads are built by type:
//   daisy  a capitulum: a low dome of disc florets and a ring of ray petals round it. Florets and rays are placed by
//          H. Vogel's model of the sunflower head ("A better way to construct the sunflower head", Mathematical
//          Biosciences, 1979): floret k sits at angle k·137.5° and radius c·√k, and the rays are simply the
//          outermost florets of the same spiral, so they come out evenly spread and slightly staggered in two rings.
//   cup    a tulip-like flower: tepals in whorls of three, each whorl turned 60° from the last, cupped across and
//          curving in toward the axis at the top; a pistil in the middle.
//   umbel  many rays from one point, each ending in a small flower or (umbellets) a secondary umbel of them: the
//          simple and compound umbels of Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants" (1990),
//          ch. 4; their ends set equal-area on a spherical cap (flat-topped .. a full sphere, as an allium's), Vogel's
//          golden angle round it.
//   bell   a bluebell-like raceme: the stem's top nods over, and bells hang along one side of it on short stalks,
//          smaller toward the tip (younger); each bell is a ring of tepals joined into a tube that flares and curls
//          back at the mouth.
// Options on any head: `nod` bends the stem's top over so the flower faces sideways or down; `corona` a trumpet or cup
// of the centre's colour inside a cup's tepals (Narcissus: a corona of joined tepal appendages, its rim flared and
// frilled); `whorls` a double flower (any head type), built from the centre out as a rose's or peony's petals stand:
// Vogel's spiral again (petal k at k·137.5°, radius ∝ √k), the inner petals small, cupped and incurved over the
// middle, each ring further out longer and laid further back, the outermost reflexed by `petalCurl`; `fill` from an
// open bowl to a closed ball, `quill` rolls the petals into tubes (a cactus dahlia), `ruffle` jitters their length,
// lean and twist (a peony's or marigold's ruffled petals).
// `falls` curls a cup's outer whorl of tepals down and holds the inner whorl up (an iris: three falls, three
// standards; Stace 2010, Iris germanica); `cone` raises a daisy's disc into a tall cone (echinacea's receptacle).
// Petals are curved strips (6 or 7 segments along, 5 or 9 points across: cupped, channelled, a little twisted, their
// tips rounded or notched) whose normals come from their own shape.
// Plant structure (Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants" (1990), ch. 1 and 4: phyllotaxis
// and the branching of inflorescences): `branches` side shoots fork off each stem at falling heights, each ending in
// its own head (a corymb, a raceme of lilies, umbels at several heights); `stemLeaves` cauline leaves climb every stem
// by the foliage's phyllotaxis (divergence, leaves per node), smaller toward the top by `leafTaper`, on stalks of
// `foliage.petiole`; `bend` bows stems in a gentle S; `buds` and `seedHeads` are the share of heads still closed or
// gone to seed (a bell raceme's top and bottom bells), so a clump is not all open flowers; `stamens` a ring round the
// pistil, `blotch` a dark base to each petal (tint 0.31 on the rest, so a mixed clump's colour codes are never
// crossed); `clock` a spent head's ball of seeds on their pappus (a dandelion's clock), cones on a Fibonacci sphere
// (Á. González, "Measurement of areas on a sphere using Fibonacci and latitude-longitude lattices", 2010).
// `leafDivide` cuts each leaf into a rachis with that many pairs of leaflet cards (the compound leaves of
// Prusinkiewicz and Lindenmayer, 1990, ch. 5), tipped alternately up and down so fennel's or cow parsley's leaves
// read as a feathery mass from every side at a few triangles a leaflet.
// Leaves: a basal rosette of strap leaves for daisy and bell; for cup, broad leaves set alternately (180° apart) up
// the lower stem. Leaves are cards on the 2 × 2 leaf atlas, as tree leaves are.
//
// Parts: stems in `bark`, leaves in `leaves`, petals and the flowers' centres in `petals` (tint 0 on petals, 1 on the
// centre, so one material can colour both). Wind (docs/RECIPE.md): x height over the plant (0 at the ground),
// y bend along a stem (0 at its foot, 1 at the head; petals 1), z the stem's phase, w flutter on petals and leaves.
import { assemble, MeshBuilder, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { FlowerStructure, Foliage } from './recipe';
import { leafArrangement, leafTrianglesAt } from './tree';
import { kept, shareAt, tallier, withinBudget } from './budget';
import {
  add, atlasCell, atlasLeaf, cardHalfWidth, clamp, cross, dot, GOLDEN, lerp, norm, perpendicular, RAD, rotate, scale,
  smooth, strip, sub, tube, UP, type V, type Wind,
} from './kit';

const DOWN: V = [0, -1, 0];
/** The petals' tint on the stem being built: 0, or 0.1 and 0.2 for a mixed clump's second and third colours. */
let petalTint = 0, blot = 0;

/** lo: where it forks from its parent (0 a main stem); b, w: 1 if its head is a bud, a spent head. */
interface Stem { pts: V[]; rad: number[]; out: V; phase: number; rng: Random; lo: number; b: number; w: number; cls: number }

/** A stem's point and tangent at s (0..1). */
function along(st: Stem, s: number): { p: V; t: V } {
  const n = st.pts.length - 1, x = clamp(s, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), k = x - i;
  return { p: add(scale(st.pts[i], 1 - k), st.pts[i + 1], k), t: norm(sub(st.pts[i + 1], st.pts[i])) };
}

/** Two unit vectors at right angles to a and to each other. */
function basis(a: V): [V, V] {
  const e1 = perpendicular(a);
  return [e1, norm(cross(a, e1))];
}

/** The value at t (0..1) of a profile given at evenly spaced points, straight between them. */
const prof = (a: number[], t: number) => { const x = clamp(t, 0, 1) * (a.length - 1), i = Math.min(a.length - 2, Math.floor(x)); return lerp(a[i], a[i + 1], x - i); };

/**
 * One petal: a strip from `base`, its midline turning in the plane of `axis` and `out`, at angle `tilt(t)` from
 * `axis` toward `out`. `half(t)` its half-width; `cup` how far its edges bend toward `-face` and `groove` the V of its
 * midrib channel, both as shares of the half-width; `twist` its turn about the midline at the tip (radians);
 * `round` and `notch` how far its tip's outer edges and its middle stop short (shares of its length), so the outline
 * closes in a rounded or a two-lobed tip. Normals come from the surface itself (central differences in kit's strip),
 * so the shading runs smoothly across and along the petal. The shape follows the ray and tepal forms described in
 * Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants" (1990), ch. 5 (petals as bent, cupped surfaces
 * along a curved midline); written for this project.
 */
function petal(b: MeshBuilder, rows: number, cols: number, base: V, axis: V, out: V, length: number, tilt: (t: number) => number, half: (t: number) => number,
  cup: number, wind: (t: number) => Wind, occ: number, groove = 0, twist = 0, round = 0.12, notch = 0) {
  const side0 = norm(cross(out, axis), perpendicular(axis));
  const dirAt = (t: number) => norm(add(scale(axis, Math.cos(tilt(t))), out, Math.sin(tilt(t))));
  // (the outer face: at right angles to the midline, in the petal's plane)
  const faceAt = (t: number) => norm(add(scale(out, Math.cos(tilt(t))), axis, -Math.sin(tilt(t))));
  // (the midline, integrated finely so any t can be read off it)
  const M = 16, mid: V[] = [base];
  for (let i = 1; i <= M; i++) mid.push(add(mid[i - 1], dirAt((i - 0.5) / M), length / M));
  strip(b, rows, cols, (i, j) => {
    const x = cols > 1 ? (2 * j) / (cols - 1) - 1 : 0, ti = i / (rows - 1), ax = Math.abs(x);
    const t = ti * (1 - ti ** 3 * (round * x * x + notch * Math.max(0, 1 - 2 * ax))), h = half(t);
    const k = t * M, m = Math.min(M - 1, Math.floor(k)), c = add(scale(mid[m], 1 + m - k), mid[m + 1], k - m);
    const f = faceAt(t), a = twist * t, side = add(scale(side0, Math.cos(a)), f, Math.sin(a)), face = add(scale(f, Math.cos(a)), side0, -Math.sin(a));
    return add(add(c, side, x * h), face, -h * (cup * x * x + groove * ax));
  }, (i) => faceAt(i / (rows - 1)), (i, j) => ({ u: j / (cols - 1), v: i / (rows - 1), wind: wind(i / (rows - 1)), occ: occ * (0.8 + 0.2 * smooth(0, 0.6, i / (rows - 1))), tint: blot ? (i / (rows - 1) < blot ? 1 : 0.31) : petalTint }));
}

/** A ring of `n` strips round the axis `A` from `P`, a bell's tepals, or a trumpet's joined wall. At t
 * (0..1) along, a strip is `depth(t)` down the axis and `radius(t, angle)` out, spanning ±`span(t)` round its own
 * angle; `skip(q)` leaves strip q off. */
function ring(b: MeshBuilder, rows: number, cols: number, P: V, A: V, n: number, a0: number, radius: (t: number, a: number) => number, depth: (t: number) => number,
  span: (t: number) => number, wind: (t: number) => Wind, occ: (t: number) => number, tint: number, skip?: (q: number) => boolean) {
  const [e1, e2] = basis(A);
  for (let q = 0; q < n; q++) {
    if (skip?.(q)) continue;
    const ac = a0 + (q * 2 * Math.PI) / n;
    strip(b, rows, cols, (i, c) => {
      const t = i / (rows - 1), a = ac + ((2 * c) / (cols - 1) - 1) * span(t);
      return add(add(P, A, depth(t)), add(scale(e1, Math.cos(a)), e2, Math.sin(a)), radius(t, a));
    }, () => norm(add(scale(e1, Math.cos(ac)), e2, Math.sin(ac)), A), (i, c) => ({ u: c / (cols - 1), v: i / (rows - 1), wind: wind(i / (rows - 1)), occ: occ(i / (rows - 1)), tint }));
  }
}

/**
 * A tubular bell (foxglove, bluebell, campanula, a hollyhock's funnel): a closed tube lofted along its axis `A` from
 * `P`, the generalized cylinder of J. Bloomenthal, "Modeling the mighty maple" (SIGGRAPH 1985): a cross-section swept
 * along a gently curved axis (bowing toward `low`, the side facing the ground), its radius narrow at the foot and
 * widening to the mouth. The last `tz` of it splits into `n` lobes that flare and curl back by `curl`. Each lobe is
 * one strip of the tube; neighbouring strips meet edge to edge, so the tube is closed below the lobes. `inner` adds a
 * wall just inside in the centre's colour (the paler throat). `bud` 0..1 closes it to a pointed spindle. Written for
 * this project.
 */
function tubeBell(b: MeshBuilder, rows: number, cols: number, P: V, A: V, n: number, a0: number, L: number, rB: number, rM: number, tz: number,
  curl: number, bud: number, wind: (t: number) => Wind, occ: number, tint: number, inner: boolean, wide: number) {
  const [e1, e2] = basis(A), g = sub(DOWN, scale(A, dot(DOWN, A))), low = dot(g, g) > 1e-6 ? norm(g) : e1;
  const body = Math.max(1, rows - 3), lobe = rows - 1 - body, ob = 1 - bud;
  // (the body's rows spread over the tube, the rest over the lobes, so the flare and curl bend smoothly)
  const tAt = (i: number) => i <= body ? (i / body) * (1 - tz) : 1 - tz + (tz * (i - body)) / lobe;
  const radial = (a: number) => add(scale(e1, Math.cos(a)), e2, Math.sin(a));
  const R = (t: number) => {
    const u = Math.max(0, (t - 1 + tz) / tz);
    const open = rB * (0.55 + 0.45 * smooth(0, 0.3, t)) + (rM - rB) * t ** 1.5, shut = rB * 0.8 * Math.sqrt(Math.max(0, Math.sin(Math.PI * (0.12 + 0.88 * t))));
    return [lerp(open, shut, bud) + ob * L * u * u * (0.5 * curl), L * t - ob * L * (0.25 * curl * u * u)];
  };
  const at = (t: number, a: number, f = 1): V => { const [r, z] = R(t); return add(add(add(P, A, z), low, 0.15 * L * t * t), radial(a), r * f); };
  // (lobes narrow toward their tips, pointed for a bluebell; a wide funnel's (`wide`) overlap into a round rim)
  const span = (t: number) => (Math.PI / n) * (1 - ob * 0.6 * (1 - wide) * Math.max(0, (t - 1 + tz) / tz) ** 2);
  for (let q = 0; q < n; q++) {
    const ac = a0 + (q * 2 * Math.PI) / n;
    // (a wide funnel's throat, a hollyhock's: the centre's pale colour at the foot, clearing into the petal's by mid-
    // length, a soft gradient through the tint, in place of an inner wall whose rim drew a hard ring)
    // (it runs 0.33 to 0.63, clear of 0.3: the petal shader reads 0.05..0.3 as a mixed clump's other colours, so a gradient from 0
    // would band blue and white on its way)
    const throat = (t: number) => (wide > 0 && bud < 0.5 && tint < 0.05 ? 0.33 + 0.3 * (1 - smooth(0.05, 0.6, t)) : tint);
    strip(b, rows, cols, (i, c) => at(tAt(i), ac + ((2 * c) / (cols - 1) - 1) * span(tAt(i))), () => radial(ac),
      (i, c) => ({ u: c / (cols - 1), v: tAt(i), wind: wind(tAt(i)), occ: wide > 0 ? occ * (0.45 + 0.55 * smooth(0, 0.7, tAt(i))) : occ, tint: throat(tAt(i)) }));
    // (a funnel shaded deeper toward its foot, so it reads as a cup with depth and not a flat disc)
    if (inner && bud < 0.5 && !wide) strip(b, 3, cols, (i, c) => at(lerp(0.25, 1 - tz, i / 2), ac + ((2 * c) / (cols - 1) - 1) * Math.PI / n, 0.9), () => scale(radial(ac), -1),
      (i, c) => ({ u: c / (cols - 1), v: lerp(0.45, 1, i / 2), wind: wind(0.6), occ, tint: 1 }));
  }
}

/**
 * A foxglove's corolla (Digitalis purpurea, 40-55 mm, tubular and bell-shaped, the mouth oblique, the upper lip short,
 * the lower longer, projecting and spotted within: C. Stace, "New Flora of the British Isles", 2010) as a closed solid
 * of revolution lofted along its axis `A` from `P`, the generalized cylinder of J. Bloomenthal, "Modeling the mighty
 * maple" (SIGGRAPH 1985): `S` sides round at the rows `T` (0 foot .. 1 mouth), a thimble that swells from a rounded
 * foot to a broad tube by mid-length and flares a little at the mouth by `curl`; its side facing the ground drawn out
 * and down into the lip by `lip`, the upper side cut back. Normals by central differences round the closed loop, so
 * it shades as one smooth bell. The mouth's last half is lined in the centre's colour (tint 1, the paler throat) with
 * `spots` dark marks on its floor (single triangles, their occlusion lowered so the petal shader darkens them). `bud`
 * 1 closes it to a pointed egg. Written for this project.
 */
function thimble(b: MeshBuilder, P: V, A: V, S: number, T: number[], L: number, rB: number, rM: number, curl: number, lip: number, bud: number,
  wind: (t: number) => Wind, occ: number, tint: number, inner: boolean, spots: number) {
  const [e1, e2] = basis(A), g = sub(DOWN, scale(A, dot(DOWN, A))), low = dot(g, g) > 1e-6 ? norm(g) : e1;
  const rad = (a: number) => add(scale(e1, Math.cos(a)), e2, Math.sin(a));
  const at = (t: number, a: number, f = 1): V => {
    const c = dot(rad(a), low), l = Math.max(0, c) ** 2, u = smooth(0.55, 1, t) * (1 - bud);
    const open = rB * 0.6 + (rM - rB * 0.6) * Math.sin(Math.PI / 2 * Math.min(1, t / 0.6)) + L * curl * 0.3 * u * u;
    const r = lerp(open, rB * 1.2 * Math.sqrt(Math.max(0, Math.sin(Math.PI * (0.1 + 0.9 * t)))), bud) + L * lip * 0.45 * l * u;
    return add(add(add(P, A, L * t * (1 - 0.3 * lip * Math.max(0, -c) * u) + L * lip * 0.4 * l * u), low, 0.1 * L * t * t), rad(a), r * f);
  };
  const nrm = (t: number, a: number, f: number) => {
    const e = 1e-3, q = Math.min(t, 0.97), x = norm(cross(sub(at(q, a + e, f), at(q, a - e, f)), sub(at(q + e, a, f), at(q - e, a, f))));
    return dot(x, rad(a)) < 0 ? scale(x, -1) : x;
  };
  // (a wall: the outside facing out; the throat's lining just inside it, facing in)
  const wall = (T: number[], f: number, sg: number, tn: number) => {
    const v0 = b.vertexCount;
    for (const t of T) for (let j = 0; j < S; j++) {
      const a = (j * 2 * Math.PI) / S, p = at(t, a, f), m = scale(nrm(t, a, f), sg);
      const i = b.vertex(p[0], p[1], p[2], m[0], m[1], m[2], j / S, t, ...wind(t)); b.setTint(i, tn); b.setOcclusion(i, occ * (sg > 0 ? 0.6 + 0.4 * smooth(0, 0.5, t) : 0.75));
    }
    for (let i = 0; i + 1 < T.length; i++) for (let j = 0; j < S; j++) {
      const a = v0 + i * S + j, c = v0 + i * S + (j + 1) % S, m = scale(rad(((j + 0.5) * 2 * Math.PI) / S), sg);
      b.triangleFacing(a, c, c + S, m); b.triangleFacing(a, c + S, a + S, m);
    }
  };
  wall(T, 1, 1, tint);
  if (!inner || bud > 0.5) return;
  wall([0.5, 0.8, 1], 0.92, -1, 1);
  const aLow = Math.atan2(dot(low, e2), dot(low, e1));
  for (let k = 0; k < spots; k++) {
    const t = lerp(0.55, 0.95, (k * 0.618 + 0.2) % 1), a = aLow + ((k * 0.382) % 1 - 0.5) * 1.6, nr = scale(rad(a), -1);
    const c = at(t, a, 0.88), sd = norm(cross(A, nr)), z = rB * 0.16;
    const ids = [add(c, sd, z), add(add(c, sd, -0.5 * z), A, z), add(add(c, sd, -0.5 * z), A, -z)].map((p) => {
      const i = b.vertex(p[0], p[1], p[2], nr[0], nr[1], nr[2], 0.5, 0.8, ...wind(t)); b.setTint(i, 0); b.setOcclusion(i, 0.08); return i;
    });
    b.triangleFacing(ids[0], ids[1], ids[2], nr);
  }
}

/** A small cone (pyramid of three faces) for a disc floret. */
function floret(b: MeshBuilder, p: V, n: V, r: number, h: number, w: Wind, occ = 1, tint = 1) {
  const [e1, e2] = basis(n);
  const apex = add(p, n, h);
  const ring = [0, 1, 2].map((k) => add(p, add(scale(e1, Math.cos((k * 2 * Math.PI) / 3)), e2, Math.sin((k * 2 * Math.PI) / 3)), r));
  for (let k = 0; k < 3; k++) {
    const a = ring[k], c = ring[(k + 1) % 3];
    const fn = norm(cross(sub(c, a), sub(apex, a)));
    const f: V = dot(fn, n) < 0 ? scale(fn, -1) : fn;
    const ids = [a, c, apex].map((q, m) => { const i = b.vertex(q[0], q[1], q[2], f[0], f[1], f[2], m / 2, 0, ...w); b.setTint(i, tint); b.setOcclusion(i, occ); return i; });
    b.triangleFacing(ids[0], ids[1], ids[2], f);
  }
}

/**
 * One tiny floret of a dense head (`florets`): `np` single-triangle petals round `ax` from `P`. Flat (`spiky` 0) each
 * petal is a wedge whose broad end is its tip, so the florets read as small round stars; spiky (1) each is a sliver
 * standing close to the axis, so the floret is a pointed spike (a globe thistle's). np triangles a floret: cheap enough
 * for hundreds to a head.
 */
function star(b: MeshBuilder, P: V, ax: V, np: number, L: number, spiky: number, w: Wind, occ: number, tint: number, a0: number) {
  const [e1, e2] = basis(ax), tl = lerp(78, 10, spiky) * RAD, hw = L * lerp(0.8 * Math.tan(Math.PI / np), 0.14, spiky);
  for (let q = 0; q < np; q++) {
    const a = a0 + (q * 2 * Math.PI) / np, o = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), dir = add(scale(ax, Math.cos(tl)), o, Math.sin(tl)), sd = norm(cross(ax, o));
    const tip = add(P, dir, L), pts = spiky < 0.5 ? [P, add(tip, sd, hw), add(tip, sd, -hw)] : [add(P, sd, hw), add(P, sd, -hw), tip];
    let f = norm(cross(dir, sd)); if (dot(f, ax) < 0) f = scale(f, -1);
    const ids = pts.map((p, m) => { const i = b.vertex(p[0], p[1], p[2], f[0], f[1], f[2], m / 2, m ? 1 : 0, ...w); b.setTint(i, tint); b.setOcclusion(i, occ * (m ? 1 : 0.75)); return i; });
    b.triangleFacing(ids[0], ids[1], ids[2], f);
  }
}

/** A closed loft (a bird-of-paradise's beak bract): `S` points round each of `rows` rings, `at(i, j)` placing them,
 * `mid(i)` the ring's centre so each normal points out from it; for the stems' material, which shows one side. */
function hull(b: MeshBuilder, rows: number, S: number, at: (i: number, j: number) => V, mid: (i: number) => V, w: (i: number) => Wind, occ: (i: number, j: number) => number) {
  const v0 = b.vertexCount;
  for (let i = 0; i < rows; i++) for (let j = 0; j < S; j++) {
    const p = at(i, j), n = norm(sub(p, mid(i)), UP), id = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], j / S, i / (rows - 1), ...w(i)); b.setOcclusion(id, occ(i, j));
  }
  for (let i = 0; i + 1 < rows; i++) for (let j = 0; j < S; j++) {
    const a = v0 + i * S + j, c = v0 + i * S + (j + 1) % S, m = norm(sub(add(at(i, j), at(i + 1, j), 1), scale(add(mid(i), mid(i + 1), 1), 1)), UP);
    b.triangleFacing(a, c, c + S, m); b.triangleFacing(a, c + S, a + S, m);
  }
}

/** Grows a clump of flowers (see the method at the top of this file). */
/** `bud` 0..1: closed, upright, wrapped in green sepals; `wilt` 0..1: petals droop, curl and brown (their occlusion
 * lowered: the petal shader browns below 0.5) and the head nods; `drop` 0..1: the share of petals fallen (a daisy
 * keeps its bare, domed seed head). All 0 is the open flower, built exactly as without them. */
export function growFlower(st: FlowerStructure, fo: Foliage, detail: number, rng: Random, bud0 = 0, wilt0 = 0, drop0 = 0): PlantGeometry {
  // The budget (budget.ts): full detail within the cap, a lower detail within its share of what full detail came to.
  // Droppable classes, first to go first: 0 stem leaves, 1 leaflets, 2 stamens and a clock's seeds, 3 extra stems.
  const b = (d: number, target: number) => { goal = target; return withinBudget(4, target, (keep, cost) => buildFlower(st, fo, d, rng, bud0, wilt0, drop0, keep, cost)); };
  const full = b(1, FLOWER_CAP);
  return detail >= 1 ? full : b(detail, shareAt(detail) * full.stats.triangles);
}

/** A flower's triangle cap (the gate's is 20,000). */
const FLOWER_CAP = 19800;
/** The triangles the build in hand is aimed at (the cap, or a lower detail's share): dense heads fill what is left. */
let goal = FLOWER_CAP;

function buildFlower(st: FlowerStructure, fo: Foliage, detail: number, rng: Random, bud0: number, wilt0: number, drop0: number, keep: number[], cost: number[]): PlantGeometry {
  // (a double's `blotch` is its eye: the innermost petals in the centre's colour, below)
  blot = st.whorls || st.headType === 'umbel' ? 0 : st.blotch;
  const d = clamp(detail, 0, 1);
  const H = st.stemHeight, W = st.whorls, kind = W && st.headType === 'daisy' ? 'cup' : st.headType;
  const bark = new MeshBuilder(4096, 4096), leaves = new MeshBuilder(2048, 2048, { tint: true }), petals = new MeshBuilder(8192, 8192, { tint: true });
  const halfShare = cardHalfWidth(fo.leafShape, fo.leafAspect);
  const tally = tallier(() => bark.triangleCount + leaves.triangleCount + petals.triangleCount, cost), seen = [0, 0, 0, 0];
  const take = (c: number) => kept(seen[c]++, keep[c]);

  // ---- the budget: the full build if it fits; else coarser petals, leaves and stems; else fewer petals or bells ----
  const CAP = 19500, N = 12;
  const nbMost = st.flowers || clamp(Math.round(4 + 14 * H + 1), 3, 14);
  // (lv 0 the full build, 1 a middle step: petals of 5 × 5 points, so a dense spike or a packed double keeps every
  // petal with fewer segments; 2 the coarsest)
  const plan = (lv: number, dd = d) => ({
    sides: !lv && dd > 0.5 ? 5 : 3, petalRows: lv > 1 ? 3 : lv ? (kind === 'bell' ? 4 : 5) : kind === 'bell' ? 5 : kind === 'cup' ? 8 : 7, petalCols: lv > 1 ? 3 : lv ? 5 : kind === 'cup' ? 9 : 5, leafRows: lv > 1 ? 3 : lv ? 4 : 6,
    nDisc: lv > 1 ? 14 : Math.round(lerp(14, 48, dd) * (1 + 30 * Math.max(0, st.headSize - 0.02)) * (lv ? 0.6 : 1)), sectors: !lv && dd > 0.5 ? 14 : 8,
  });
  const costs = (p: ReturnType<typeof plan>) => {
    const fixed = N * p.sides * 2 + p.sides + st.basalLeaves * (p.leafRows - 1) * 4 + st.clock * 3 + st.stamens * 3 + (kind === 'daisy' ? 4 * p.sectors * 2 + p.nDisc * 3 : kind === 'cup' ? 25 : 0);
    // (a dense head, `florets`, is budgeted on its own below: its petals cost nothing here)
    const perPetal = (p.petalRows - 1) * (kind === 'bell' ? 4 : (p.petalCols - 1) * 2) * (st.florets ? 0 : 1);
    // (a tubular bell: its inner wall half again, spots, calyx and column)
    // (a fuchsia's skirt: its ring of petals, a little shorter, and its stamens)
    return { fixed, perPetal, perHead: kind === 'bell' ? st.petalCount * perPetal * (st.tube ? 1.5 : 1) + 15 + (st.tube ? Math.round(st.blotch * 20) + 12 : 0) + (st.skirt ? st.petalCount * 12 + st.stamens * 3 + 3 : 0) : 0 };
  };
  // (the step is chosen at full detail, so every lower detail starts from the same build and only falls from it)
  const full = plan(0), fc = costs(plan(0, 1)), mid = plan(1);
  // (the heads and stems are planned within the cap without the stem leaves and leaflets, which the budget drops if
  // they do not fit, so leaves never coarsen the flowers)
  const ns = st.stems * (1 + st.branches), headCap = CAP;
  const fits = (c: ReturnType<typeof costs>) => ns * (c.fixed + (kind === 'bell' ? nbMost * c.perHead : st.petalCount * c.perPetal)) <= headCap;
  const built = fits(fc) ? full : fits(costs(plan(1, 1))) ? mid : plan(2), uc = costs(built);
  const room = headCap / ns - uc.fixed;
  const petalCap = kind === 'bell' ? st.petalCount : Math.max(3, Math.min(st.petalCount, Math.floor(room / uc.perPetal)));
  const bellCap = kind === 'bell' ? Math.max(1, Math.min(nbMost, Math.floor(room / uc.perHead))) : 0;
  // Lower detail: the same flowers with fewer segments (petals and leaves down to a single row, stems to a few
  // segments, the daisy's dome to one ring and its florets painted by the dome's centre colour instead), then below
  // LOW the pistils and the bells' stalks go, a bell is three broad tepals instead of six narrow ones and a daisy
  // keeps every other ray, each twice as broad, so the head keeps its size and colour from a distance.
  const LOW = 0.15;
  // (a clump already on the middle step drops one level further at each detail, so its share still halves)
  const e = Math.min(2, (d >= 0.45 ? 0 : d >= LOW ? 1 : 2) + (built === mid ? 1 : 0));
  const use = d >= 1 ? built : {
    ...built,
    // (a cup's tepals curve in at the top and a bluebell's leaves arch over: they keep three rows, to bend once)
    petalRows: Math.min(built.petalRows, !e ? (kind === 'bell' ? 3 : kind === 'cup' ? 5 : 4) : kind === 'cup' || (e === 1 && kind !== 'bell') ? 3 : 2), petalCols: Math.min(built.petalCols, !e ? (kind === 'cup' ? 7 : 5) : e === 1 ? (kind === 'cup' || (kind === 'daisy' && d >= 0.45) ? 5 : 3) : 2), leafRows: Math.min(built.leafRows, !e ? 4 : e === 1 || kind === 'bell' ? 3 : 2),
    nDisc: d >= 0.45 ? Math.round(lerp(10, built.nDisc, (d - 0.45) / 0.55)) : d >= LOW ? 5 : 0, sectors: d >= 0.45 ? built.sectors : 6,
  };
  const stemSegs = d >= 1 ? N : d >= 0.45 ? 6 : kind === 'bell' ? 4 : 2, rings = d >= 1 ? 4 : d >= 0.45 ? 2 : 1;
  const thin = d < LOW;
  const sides = use.sides;

  // ---- stems: from the clump's feet, leaning out a little and straightening toward the light; a bell's nods over ----
  const stems: Stem[] = [];
  const spacing = st.spacing || 0.006 + 0.04 * H;
  // (a head's stage, by a golden-ratio sequence over the stems: a bud, a spent head or open; bells take it per bell)
  const stage = (x: number) => kind === 'bell' ? [0, 0] : [+(x < st.buds), +(x >= st.buds && x < st.buds + st.seedHeads)];
  // (a stem from `foot`, `L` long, leaning out along `out` and straightening toward the light; a bell's nods over;
  // `bend` bows it in an S and swings it sideways; a bud's top hangs by budNod)
  const mk = (foot: V, out: V, L: number, lean: number, wig: number, r0: number, sr: Random, phase: number, lo: number, x: number) => {
    const [b, w] = stage(x), bv = st.bend * sr.fork('bend').range(-0.6, 1) * 40 * RAD;
    const side: V = [-out[2], 0, out[0]], nodN = kind === 'bell' ? 0.5 : 0;
    const pts: V[] = [foot];
    for (let i = 0; i < N; i++) {
      const s = (i + 0.5) / N;
      const a = lean * (1 - 0.55 * s) + (kind === 'bell' ? smooth(nodN, 1, s) * 80 * RAD * Math.max(0, 1 - 2 * st.spire) : 0) + (kind === 'bell' ? 0 : wilt0 * smooth(0.55, 1, s) * 75 * RAD) + st.nod * RAD * smooth(0.72, 1, s)
        + bv * Math.sin(2 * Math.PI * s) + b * st.budNod * RAD * smooth(0.45, 1, s);
      const dir = add(add(scale(UP, Math.cos(a)), out, Math.sin(a)), side, wig * (1 + 3 * st.bend) * Math.sin(Math.PI * s * 2));
      pts.push(add(pts[i], norm(dir), L / N));
    }
    stems.push({ pts, rad: pts.map((_, i) => r0 * (1 - 0.35 * (i / N))), out, phase, rng: sr, lo, b, w, cls: -1 });
  };
  for (let k = 0; k < st.stems; k++) {
    const sr = rng.fork(`s${k}`);
    const az = k * GOLDEN + st.facing * RAD + sr.range(-0.3, 0.3), out: V = [Math.cos(az), 0, Math.sin(az)];
    const foot = scale(out, spacing * Math.sqrt(k + (st.stems > 1 ? 0.35 : 0)) * sr.range(0.8, 1.1));
    const L = H * sr.range(0.72, 1.12) * (k === 0 ? 1.05 : 1);
    const lean = (sr.range(3, 12) + 4 * Math.min(1, k / 4)) * RAD;
    const wig = sr.range(-1, 1) * 0.05, r0 = st.stemRadius || Math.max(0.0012, H * 0.0085), phase = sr.float(), main = stems.length;
    mk(foot, out, L, lean, wig, r0, sr, phase, 0, (k * 0.618 + 0.5) % 1);
    // Side shoots: forking off at falling heights, turned by the golden angle, shorter the higher they start.
    for (let j = 0; j < st.branches; j++) {
      const br = sr.fork(`b${j}`), lo = 0.88 - (0.5 * (j + br.float() * 0.6)) / st.branches, a = az + (j + 1) * GOLDEN;
      mk(along(stems[main], lo).p, [Math.cos(a), 0, Math.sin(a)], L * (0.2 + 0.7 * (1 - lo)) * br.range(0.85, 1.1), br.range(25, 45) * RAD, wig, r0 * 0.6, br, phase, lo, (k + j * 0.37 + 0.7) * 0.618 % 1);
    }
  }

  // The extra stems, class 3: side shoots and main stems past the third, except those that reach furthest up, out or
  // round (the outline: the stems holding the clump's box), which stay with the first three.
  const outline = new Set<Stem>();
  for (let k = 0; k < 3; k++) for (const sg of [1, -1]) {
    let best = stems[0];
    for (const s of stems) if (Math.max(...s.pts.map((p) => sg * p[k])) > Math.max(...best.pts.map((p) => sg * p[k]))) best = s;
    outline.add(best);
  }
  stems.forEach((s, i) => { if ((s.lo > 0 || i > 2) && !outline.has(s)) s.cls = take(3) ? 3 : -2; });
  const windStem = (st0: Stem, s: number): Wind => [0, st0.lo + (1 - st0.lo) * s, st0.phase, 0];
  for (const s of stems) if (s.cls > -2) tally(s.cls, () => {
    if (stemSegs >= N) tube(bark, s.pts, s.rad, sides, (i) => windStem(s, i / (s.pts.length - 1)), (i) => 0.45 + 0.55 * smooth(0, 0.5, i / (s.pts.length - 1)));
    else {
      // (every few points of the centre line, ends kept)
      const pick = Array.from({ length: stemSegs + 1 }, (_, i) => Math.round((i * N) / stemSegs));
      tube(bark, pick.map((i) => s.pts[i]), pick.map((i) => s.rad[i]), sides, (k) => windStem(s, pick[k] / N), (k) => 0.45 + 0.55 * smooth(0, 0.5, pick[k] / N));
    }
  });

  // ---- leaves ----
  const arr = leafArrangement(fo);
  for (const s of stems) if (s.cls > -2) tally(s.cls, () => {
    const lr = s.rng.fork('leaves');
    // (basal leaves on the main stems; stem leaves up every stem, a quarter as many on side shoots)
    const n = s.lo ? 0 : st.basalLeaves, nc = s.lo ? st.stemLeaves >> 2 : st.stemLeaves;
    for (let k = 0; k < n + nc; k++) {
      const { u0, v0, cell } = atlasCell(lr.float(), lr.float());
      const tint = lr.float(), c = k - n;
      // (a stem leaf, class 0, is the first part to go, its leaflets with it; the lowest node's on a main stem, the
      // largest and widest spread, stay for the outline)
      const sl = c >= 0 && (s.lo > 0 || c >= arr.perNode);
      if (sl && !take(0)) continue;
      tally(sl ? 0 : -1, () => {
      let base: V, out: V, lift: number, L: number, arch: number, widthK: number, sw: number, wy = kind === 'cup' ? 0.1 : 0;
      if (c >= 0) {
        // A stem leaf: nodes up the stem, `perNode` a node spread evenly round it, each node turned by the divergence;
        // set out at an angle from leafUp, bowed by leafDroop, smaller up the plant by leafTaper, on a stalk.
        const t = (c + 0.5) / nc, at = along(s, lerp(0.08, 0.85, t)), az = Math.atan2(s.out[2], s.out[0]) + Math.floor(c / arr.perNode) * arr.div * RAD + ((c % arr.perNode) * 2 * Math.PI) / arr.perNode + lr.range(-0.2, 0.2);
        out = [Math.cos(az), 0, Math.sin(az)]; base = add(at.p, out, s.rad[0] * 0.8);
        lift = lerp(80, 25, arr.up) * RAD; arch = arr.droop * lr.range(0.7, 1.3); widthK = 1; sw = 0.2; wy = s.lo + (1 - s.lo) * lerp(0.08, 0.85, t);
        L = fo.leafSize * (1 - st.leafTaper * (s.lo + (1 - s.lo) * t)) * (1 + (fo.sizeVary ?? 0.2) * lr.range(-1, 1));
        if (fo.petiole) {
          const e = add(base, add(scale(UP, Math.cos(lift)), out, Math.sin(lift)), fo.petiole * L);
          if (d >= 0.45) tube(bark, [base, e], [s.rad[0] * 0.35, s.rad[0] * 0.25], 3, () => [0, wy, s.phase, 0], () => 0.7);
          base = e;
        }
      } else if (kind === 'cup' && !st.leafDivide) {
        // Alternate stem leaves on the lower stem, clasping it, broad and rising, the lowest the largest.
        const at = along(s, 0.04 + 0.12 * k);
        const az = Math.atan2(s.out[2], s.out[0]) + (k % 2 ? Math.PI : 0) + lr.range(-0.3, 0.3);
        out = [Math.cos(az), 0, Math.sin(az)];
        base = add(at.p, out, s.rad[0]);
        lift = lr.range(14, 26) * RAD; L = H * lr.range(0.5, 0.65) * (1 - 0.18 * k); arch = lr.range(0.25, 0.5); widthK = 1.25; sw = 0.25;
      } else {
        // A basal rosette: leaves round the stem's foot at the golden angle.
        const az = Math.atan2(s.out[2], s.out[0]) + k * GOLDEN + lr.range(-0.3, 0.3);
        out = [Math.cos(az), 0, Math.sin(az)];
        base = add(s.pts[0], out, s.rad[0] * 1.5);
        // (a tall spike's rosette leaves stop growing at a forearm's length, a foxglove's 15-35 cm: C. Stace, "New
        // Flora of the British Isles", 3rd ed., 2010, so a 2 m stem has no 1.5 m leaves)
        if (kind === 'bell') { lift = lr.range(14, 32) * RAD; L = Math.min(H * lr.range(0.6, 0.9), 0.3 * (1 + 0.25 * Math.sin(k * 2.4))); arch = lr.range(0.4, 0.8); widthK = 0.75; sw = 0.3; }
        else if (kind === 'cup') {
          // A cut-leaved cup's (a buttercup's) basal clump: small divided leaves held up on long stalks round the
          // stem's foot, `leafSize` long (Stace 2010, Ranunculus acris and repens)
          lift = lr.range(40, 62) * RAD; L = fo.leafSize * lr.range(0.75, 1.25); arch = lr.range(0.3, 0.6); widthK = 1; sw = 0.12;
          const pl = L * (1 + 2 * fo.petiole) * lr.range(0.6, 1.2), e = add(add(base, out, pl * 0.45), UP, pl);
          if (d >= 0.45) tube(bark, [base, add(add(base, out, pl * 0.1), UP, pl * 0.6), e], [s.rad[0] * 0.45, s.rad[0] * 0.35, s.rad[0] * 0.25], 3, () => [0, 0.1, s.phase, 0], () => 0.6);
          base = e;
        } else { lift = lr.range(55, 72) * RAD; L = H * lr.range(0.32, 0.45); arch = lr.range(0.15, 0.35); widthK = 1; sw = 0.15; }
      }
      // (leafRise: below 0 the leaves lie down toward the ground, a floating pad at −1; above 0 they climb the stem,
      // set out flatter)
      const f = st.leafRise;
      if (c < 0) {
        lift += Math.abs(f) * (88 * RAD - lift) * (f < 0 ? 1 : 0.6);
        if (f < 0) arch *= 1 + f;
        else if (f > 0) base = add(along(s, (f * (k + 0.5)) / n).p, out, s.rad[0]);
        L *= st.leafScale;
        // (`leafStalk`: a basal leaf held up on a bare stalk that share of its blade's length, the blade then standing
        // more upright, as a bird-of-paradise's paddle leaves stand on their long petioles)
        if (st.leafStalk && kind !== 'cup') {
          const pl = L * st.leafStalk, e = add(add(base, out, pl * Math.sin(lift * 0.45)), UP, pl * Math.cos(lift * 0.45));
          const sp = [base, add(add(base, out, pl * 0.1 * Math.sin(lift)), UP, pl * 0.3), add(add(base, out, pl * 0.3 * Math.sin(lift)), UP, pl * 0.65), e], sr = [s.rad[0] * 0.6, s.rad[0] * 0.53, s.rad[0] * 0.46, s.rad[0] * 0.4];
          tube(bark, d >= 1 ? sp : d >= 0.45 ? [sp[0], sp[2], e] : [base, e], d >= 1 ? sr : d >= 0.45 ? [sr[0], sr[2], sr[3]] : [sr[0], sr[3]], d >= 1 ? 6 : d >= 0.45 ? 4 : 3, () => [0, 0.2, s.phase, 0], () => 0.6);
          base = e; lift *= 0.55; wy = 0.3;
        }
      }
      const side: V = [-out[2], 0, out[0]];
      // (the leaf's angle from upright rises along it as its weight bends it over)
      const ang = (v: number) => Math.min(lift + arch * 95 * RAD * Math.pow(v, 1.4), 170 * RAD);
      const rows = use.leafRows, mid: V[] = [base];
      for (let i = 1; i < rows; i++) { const a = ang((i - 0.5) / (rows - 1)); mid.push(add(mid[i - 1], add(scale(UP, Math.cos(a)), out, Math.sin(a)), L / (rows - 1))); }
      const centre = (v: number) => { const x = v * (rows - 1), i = Math.min(rows - 2, Math.floor(x)); return add(scale(mid[i], 1 - (x - i)), mid[i + 1], x - i); };
      const face = (v: number): V => { const a = ang(v); return norm(add(scale(out, -Math.cos(a)), UP, Math.sin(a))); };
      const look = { u0, v0, cell, tint, occ: (v: number) => 0.4 + 0.6 * smooth(0, 0.8, v), wind: (v: number): Wind => [0, wy + 0.5 * v, s.phase, v] }, hw = Math.min(0.5, halfShare * widthK);
      atlasLeaf(leaves, rows, L, hw, sw, centre, face, () => side, look);
      // (a divided leaf: leaflet pairs up the rachis, shorter toward its tip, angled forward, tipped up and down;
      // fewer far off)
      for (let j = 0; j < st.leafDivide * 2; j++) {
        if (c < 0 && !take(1)) continue;
        const v = 0.9 * (1 + (j >> 1)) / (st.leafDivide + 1), P = centre(v), Ll = L * 0.6 * (1 - 0.6 * v), f = face(v);
        const dir = norm(add(add(scale(side, j % 2 ? 1 : -1), sub(centre(v + 0.1), P), 6 / L), f, j & 2 || P[1] < Ll ? 0.5 : -0.5)), sd = norm(cross(f, dir));
        tally(c < 0 ? 1 : -1, () => atlasLeaf(leaves, 2, Ll, hw, 0, (u) => add(P, dir, Ll * u), () => cross(dir, sd), () => sd, look));
      }
      });
    }
  });

  // A bud's sepals: five green leaf cards round the head's foot, pressed up along it, hiding all but its tip.
  const sepals = (A: V, C: V, r: number, L: number) => {
    const [e1, e2] = basis(A);
    for (let k = 0; k < 5; k++) {
      const a = (k * 2 * Math.PI) / 5, out = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), side = norm(cross(A, out));
      const dir = (v: number) => norm(add(A, out, 0.25 - 0.6 * v));
      atlasLeaf(leaves, 3, L, Math.min(0.5, halfShare * 2), 0.3, (v) => add(add(C, out, r), dir(v), L * v), () => out, () => side,
        { u0: 0, v0: 0, cell: 0.25, tint: 0.2, occ: () => 0.8, wind: () => [0, 1, 0, 0.2] });
    }
  };

  // ---- heads ----
  let fLeft = -1;
  for (const s of stems) if (s.cls > -2) tally(s.cls, () => {
    const hr = s.rng.fork('head');
    // (this head's stage: the season's, or its own as a bud or a spent head, its petals fallen)
    const bud = Math.max(bud0, s.b), wilt = Math.max(wilt0, s.w * 0.3), drop = Math.max(drop0, s.w), pOcc = 1 - wilt, gone = (k: number) => drop > 0 && ((k * 0.618 + 0.29) % 1) < drop;
    // (a mixed clump: stems take the colours in turn: the petal colour, it paled, it with red and blue swapped)
    petalTint = [0, 0.2, 0.1][stems.indexOf(s) % st.colours];
    const top = along(s, 1);
    const wP = (t: number): Wind => [0, 1, s.phase, 0.25 + 0.75 * t];
    if (st.irregular === 'beak') {
      // A bird-of-paradise (Strelitzia reginae; the floral morphology after Kronestedt and Walles, "Anatomy of the
      // Strelitzia reginae flower", Nordic Journal of Botany, 1986): a stiff boat-shaped spathe, the beak, held near
      // level at the top of the stalk, its tip pointed and lifted; from its upper slit a fan of three upright pointed
      // sepals in the petal colour and, pointing forward between them, the arrow-shaped tongue of two fused petals in
      // the centre's colour. `headSize` is the beak's length, `petalLength` the sepals'; `flowers` (0: 2) flowers
      // stand one behind another out of the slit.
      const Ls = st.headSize, D0 = norm([top.t[0] + s.out[0], 0, top.t[2] + s.out[2]], s.out), D = norm(add(D0, UP, 0.22));
      const Sd = norm(cross(UP, D)), Dn = norm(cross(D, Sd)), B = add(top.p, D, -Ls * 0.12);
      const wd = (x: number) => Ls * 0.1 * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, x * 1.4)) ** 0.6) * (1 - x ** 2.5);
      const ctr = (i: number, R: number) => { const x = i / (R - 1); return add(add(B, D, Ls * x), UP, Ls * 0.1 * x * x); };
      const R = d >= 1 ? 12 : d >= 0.45 ? 8 : thin ? 3 : 4, S = d >= 1 ? 10 : d >= 0.45 ? 8 : 4;
      // (the hull: a deep keel below, a low ridge above, so it reads as a closed boat from any side)
      hull(bark, R, S, (i, j) => { const x = i / (R - 1), f = (j / S) * 2 * Math.PI, w = wd(x); return add(add(ctr(i, R), Sd, w * Math.cos(f)), Dn, -w * Math.sin(f) * (Math.sin(f) < 0 ? 1.9 : 0.35)); },
        (i) => ctr(i, R), (i) => [0, 1, s.phase, 0.1 * i / (R - 1)], (_, j) => 0.55 + 0.45 * Math.max(0, Math.sin((j / S) * 2 * Math.PI)));
      // (far off, the first flower alone)
      const nf = thin ? 1 : st.flowers || 2;
      for (let m = 0; m < nf; m++) {
        const x = 0.3 + 0.14 * m, P = add(ctr(Math.round(x * (R - 1)), R), Dn, -wd(x) * 0.3), up = norm(add(add(UP, D, 0.25 - 0.35 * m), Sd, 0.15 * (m % 2 ? 1 : -1))), k = 1 - 0.22 * m;
        const [f1] = basis(up), Lp = st.petalLength * k;
        // (three sepals fanned in the plane of the beak, standing up and leaning back, narrow and pointed)
        for (let q = 0; q < 3; q++) {
          const o = norm(add(scale(D, (q - 1) * 0.9 - 0.4), Sd, (q - 1) * 0.35 + 0.01), f1);
          petal(petals, use.petalRows, Math.min(5, use.petalCols), P, up, o, Lp * (q === 1 ? 1 : 0.9), (t) => (6 + 12 * Math.abs(q - 1) + 10 * t) * RAD,
            (t) => 0.5 * st.petalWidth * prof([0.45, 0.85, 1, 0.8, 0.45, 0.05], t), 0.45, wP, pOcc, 0.15, 0, 0, 0);
        }
        // (the tongue: forward and up, an arrowhead with its point ahead)
        const pt = petalTint; petalTint = 1;
        petal(petals, use.petalRows, Math.min(5, use.petalCols), add(P, up, Lp * 0.05), up, D, Lp * 0.85, (t) => (42 - 8 * t) * RAD,
          (t) => 0.5 * st.petalWidth * 0.8 * prof([0.3, 0.5, 0.7, 1.1, 0.9, 0.05], t), 0.5, wP, pOcc, 0.2, 0, 0, 0);
        petalTint = pt;
      }
      return;
    }
    if (st.florets && (kind === 'bell' || kind === 'umbel')) {
      // A dense head of tiny florets, `florets` of them, each a star of single-triangle petals (see `star`), set
      // equal-area by Vogel's golden-angle spiral (H. Vogel, "A better way to construct the sunflower head",
      // Mathematical Biosciences, 1979), on a cylinder for a spike (bell: a foxtail lily's bottlebrush, tapering to its
      // tip) or on a spherical cap for an umbel (`spire` 0 a broad dome, a sedum's or verbena's flat-topped cluster, 1 a
      // full ball, a globe thistle's). A core in the centre's colour under them keeps the head solid where they part.
      // The florets are laid out afresh for the count each detail keeps (the budget's share), each grown to cover, so
      // the head keeps its size and colour from a distance.
      // (each head's florets take an even share of the triangles still free under the goal, its core drawn first, so
      // a dense clump fills its budget at every detail and never runs over it)
      if (fLeft < 0) fLeft = stems.filter((x) => x.cls > -2).length;
      const np = clamp(st.petalCount, 3, 6), free = () => (goal * 0.97 - bark.triangleCount - leaves.triangleCount - petals.triangleCount) / Math.max(1, fLeft--);
      const a0 = hr.range(0, 2 * Math.PI), wF: Wind = [0, 1, s.phase, 0.3], small = 1 - 0.4 * bud;
      const coreTint = (v: number) => { const i = petals.vertexCount; return () => { for (let x = i; x < petals.vertexCount; x++) { petals.setTint(x, 1); petals.setOcclusion(x, v); } }; };
      if (kind === 'bell') {
        const s0 = 0.55 - 0.15 * st.spire + 0.3 * st.ombre, rAt = (u: number) => st.headSize * (1 - 0.8 * u ** 2) * small;
        const pts = [0, 0.25, 0.5, 0.75, 0.92, 1].map((u) => ({ u, ...along(s, lerp(s0, 1, u)) }));
        const done = coreTint(0.45);
        tube(petals, pts.map((x) => x.p), pts.map((x) => Math.max(s.rad[0] * 0.6, rAt(x.u) * 0.55)), d >= 0.45 ? 5 : 3, () => wF, () => 0.45);
        done();
        const n = Math.max(12, Math.min(st.florets, Math.round(free() / np))), g = Math.sqrt(st.florets / n);
        for (let k = 0; k < n; k++) {
          const u = (k + 0.5) / n, at = along(s, lerp(s0, 0.995, u)), [e1, e2] = basis(at.t), a = a0 + k * GOLDEN;
          const o = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), r = rAt(u), ax = norm(add(o, at.t, 0.45));
          // (the lowest share `seedHeads` spent: green-brown, the topmost `buds` closed and small)
          const spent = u < st.seedHeads, b0 = u > 1 - st.buds;
          star(petals, add(at.p, o, r), ax, np, st.petalLength * g * (1 - 0.45 * u * u) * (b0 ? 0.5 : 1), b0 ? 1 : st.spiky, wF, spent ? 0.3 : pOcc,
            u > 1 - st.inner ? 1 : spent ? 0.33 : petalTint, a + k);
        }
      } else {
        const R = st.headSize * small, cm = Math.cos(lerp(70, 180, st.spire) * RAD), Rs = cm > 0 ? R / Math.sqrt(1 - cm * cm) : R, f = lerp(0.55, 1, st.spire);
        const A = top.t, [e1, e2] = basis(A), at = (ct: number, a: number, k = 1): V => add(add(top.p, A, Rs * (ct - cm) * f * k), add(scale(e1, Math.cos(a)), e2, Math.sin(a)), Rs * Math.sqrt(1 - ct * ct) * k);
        // (the core: a lens or ball just inside the florets; a dome's rays under it, its corymb's branches)
        const done = coreTint(0.4), rows = d >= 0.45 ? 5 : 3, sec = d >= 0.45 ? 10 : 6;
        strip(petals, rows, sec + 1, (i, j) => at(lerp(1, cm, i / (rows - 1)), (j / sec) * 2 * Math.PI, 0.85), () => A, (i, j) => ({ u: j / sec, v: i / (rows - 1), wind: wF, occ: 0.4, tint: 1 }));
        done();
        // (a dome's underside, the green of its many short branches, in the stems' material)
        if (st.spire < 0.75) strip(bark, 2, sec + 1, (i, j) => i ? add(top.p, A, -R * 0.2) : at(cm, (j / sec) * 2 * Math.PI, 0.85), () => scale(A, -1), (i, j) => ({ u: j / sec, v: i, wind: wF, occ: 0.5, tint: 0 }));
        const n = Math.max(12, Math.min(st.florets, Math.round(free() / np))), g = Math.sqrt(st.florets / n);
        if (st.spire < 0.75 && !thin) for (let j = 0; j < 6; j++) tube(bark, [add(top.p, A, -R * 0.3), at(lerp(cm, 1, 0.3), a0 + j * 1.05, 0.8)], [s.rad[0] * 0.5, s.rad[0] * 0.3], 3, () => wF, () => 0.6);
        for (let k = 0; k < n; k++) {
          const v = (k + 0.5) / n, ct = 1 - v * (1 - cm), a = a0 + k * GOLDEN, p = at(ct, a), o = add(scale(e1, Math.cos(a)), e2, Math.sin(a));
          const ax = norm(add(scale(A, ct / f), o, Math.sqrt(1 - ct * ct) * f));
          star(petals, p, ax, np, st.petalLength * g, st.spiky, wF, pOcc * (0.8 + 0.2 * v), v < st.inner ? 1 : petalTint, a + k);
        }
      }
      return;
    }
    if (kind === 'daisy') {
      // (a daisy head turns up to the sky and a little out from the clump)
      // (a big head, as a sunflower's, is heavy: it turns out to face sideways)
      const A = norm(add(add(top.t, UP, 0.45 + 2 * bud - 0.9 * wilt), s.out, 0.55 + 10 * Math.max(0, st.headSize - 0.02))), [e1, e2] = basis(A);
      const R = st.headSize * hr.range(0.9, 1.1) * lerp(1, 0.6, bud), dome = R * (0.5 + 0.7 * drop + st.cone);
      const C = add(top.p, A, s.rad[s.rad.length - 1] * 0.5);
      const onDome = (rho: number, a: number): V => add(add(C, add(scale(e1, Math.cos(a)), e2, Math.sin(a)), rho), A, dome * (1 - (rho / R) ** 2));
      // The receptacle: a low dome (rings out from the middle).
      const sectors = use.sectors, BT = st.buttons;
      if (!BT) strip(petals, rings + 1, sectors + 1, (i, j) => onDome((R * i) / rings, (j / sectors) * Math.PI * 2), () => A,
        (i, j) => ({ u: j / sectors, v: i / rings, wind: [0, 1, s.phase, 0], occ: 0.85 * (1 - 0.9 * wilt), tint: 1 }));
      // Disc florets by Vogel's spiral, and the rays as the outermost florets of the same spiral.
      const nDisc = use.nDisc, nRay = petalCap, total = (d >= 1 ? nDisc : built.nDisc) + nRay;
      const a0 = hr.range(0, Math.PI * 2);
      // (`buttons`: an edelweiss's few small capitula, packed in the middle of its star of bracts, in place of one
      // disc: a domed button each, a central one raised and the rest in a ring round it, a few florets on each)
      // (far off, one dome as wide as the cluster)
      for (let q = 0; q < (thin ? Math.min(1, BT) : BT); q++) {
        const a = a0 + (q * 2 * Math.PI) / Math.max(1, BT - 1), o = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), rb = R * (q ? 0.3 : thin ? 0.75 : 0.36), P = add(add(C, o, q ? R * 0.52 : 0), A, q ? 0 : R * 0.18), sc = d >= 1 ? 8 : d >= 0.45 ? 6 : 4;
        strip(petals, 3, sc + 1, (i, j) => { const f = (i / 2) * (Math.PI / 2), b = (j / sc) * 2 * Math.PI; return add(add(P, add(scale(e1, Math.cos(b)), e2, Math.sin(b)), rb * Math.sin(f)), A, rb * 0.7 * Math.cos(f)); }, () => A,
          (i, j) => ({ u: j / sc, v: i / 2, wind: [0, 1, s.phase, 0], occ: 0.95 - 0.25 * i, tint: 1 }));
        if (d >= 0.45) for (let m = 0; m < 5; m++) { const b = a + m * GOLDEN, r = rb * 0.75 * Math.sqrt((m + 0.5) / 5), f = Math.asin(Math.min(1, r / rb)); floret(petals, add(add(P, add(scale(e1, Math.cos(b)), e2, Math.sin(b)), r), A, rb * 0.7 * Math.cos(f)), A, rb * 0.16, rb * 0.22, [0, 1, s.phase, 0], 0.7); }
      }
      for (let k = 0; k < (BT ? 0 : nDisc); k++) {
        const rho = R * 0.92 * Math.sqrt((k + 0.5) / nDisc), a = a0 + k * GOLDEN;
        const p = onDome(rho, a), n = norm(add(A, add(scale(e1, Math.cos(a)), e2, Math.sin(a)), (2 * dome * rho) / (R * R)));
        floret(petals, p, n, R * 0.11, R * 0.14, [0, 1, s.phase, 0], 1 - 0.9 * wilt);
      }
      for (let k = 0; k < nRay; k++) {
        const kk = (d >= 1 ? nDisc : built.nDisc) + k, a = a0 + kk * GOLDEN, rho = R * Math.sqrt((kk + 0.5) / total);
        const out = add(scale(e1, Math.cos(a)), e2, Math.sin(a));
        const base = add(C, out, rho * (k % 2 ? 0.86 : 0.95));
        const lift = (8 + 10 * ((k % 2) ? 1 : 0) + hr.range(-6, 6)) * RAD;
        const curl = st.petalCurl * hr.range(0.6, 1.3);
        // (rays overlap in two rows: every other one a little shorter, set further in and more raised, as the inner
        // whorl of a real capitulum)
        // (`bowl`: a protea's bracts, the inner ones longest, and `buttons`: an edelweiss's bracts, of uneven lengths)
        const q = k / Math.max(1, nRay - 1), pointy = st.bowl || BT, Lp = st.petalLength * hr.range(0.88, 1.1) * (k % 2 ? 0.88 : 1) * (pointy ? lerp(1, 0.4, st.bowl * q) * (BT ? 0.6 + 0.55 * ((k * 0.618 + 0.1) % 1) : 1) : 1);
        // (from the head's plane: start a little raised, then curl down toward the stem)
        // (a bud's rays stand closed up round the disc; wilting ones hang down past the stem)
        // (and the last quarter of an open ray curls down a little further, as the blade's tip rolls under)
        const tilt0 = (t: number) => lerp(Math.PI / 2 - lift + curl * 85 * RAD * Math.pow(t, 1.3) + 22 * RAD * smooth(0.7, 1, t) + wilt * 2.2 * Math.pow(t, 0.7), -0.2 - 0.45 * t, bud);
        // (a ray: narrow at its foot, broadest past its middle, clearly cupped about a keeled midline (strong enough that
        // the surface normals turn some 25-40 degrees across the width, so the light shades it), its tip blunt with two
        // shallow lobes; the finer lengthwise grooves are drawn by the petal shader)
        const tw = hr.range(-0.35, 0.35);
        if ((thin && k % 2) || gone(k)) continue;
        const broad = thin ? 2 : 1;
        // (a bowl's bracts stand up round the centre, the inner nearly upright and the outer opening out, their tips
        // turning a little in; stiff, cupped and pointed)
        const tilt = st.bowl ? (t: number) => lerp(tilt0(t), (lerp(10, 58, q) - 12 * t) * RAD, st.bowl) : tilt0;
        petal(petals, use.petalRows, use.petalCols, base, A, out, Lp, tilt, (t) => 0.5 * broad * st.petalWidth * prof(pointy ? [0.5, 0.9, 1, 0.85, 0.5, 0.06] : [0.35, 0.8, 1, 1, 0.9, 0.75], t) * (1 - 0.5 * wilt),
          0.32 + 0.55 * wilt + 0.2 * st.bowl, wP, pOcc, 0.18, tw, pointy ? 0 : 0.22, pointy ? 0 : 0.05);
      }
      if (bud > 0.01) sepals(A, C, R, st.petalLength * 1.1);
    } else if (kind === 'cup') {
      const A = top.t, [e1, e2] = basis(A);
      const C = add(top.p, A, s.rad[s.rad.length - 1]);
      // (whorls of three; four petals as two crossed pairs, as a poppy's; another odd count in one whorl)
      const n = petalCap, a0 = hr.range(0, Math.PI * 2), m = st.petalCount % 3 ? (st.petalCount % 2 ? st.petalCount : 2) : 3, R = st.headSize, rf = st.ruffle;
      for (let k = 0; k < n; k++) {
        const whorl = Math.floor(k / m), inner = !W && whorl % 2 === 1;
        // (a double: q 0 at the centre .. 1 the rim, in `whorls` steps (1: smoothly), each ring longer and laid back)
        const q0 = (k + 0.5) / n, q = W > 1 ? Math.min(1, Math.floor(q0 * W) / (W - 1)) : q0;
        const a = a0 + (W ? k * GOLDEN : (k % m) * ((2 * Math.PI) / m) + whorl * (Math.PI / m)) + hr.range(-0.08, 0.08);
        const out = add(scale(e1, Math.cos(a)), e2, Math.sin(a));
        const base = add(C, out, W ? 0.5 * R * Math.sqrt(q0) : R * (inner ? 0.35 : 0.55));
        // (a double: the petals' tips tile a sphere from the axis to `fill`'s 57..120° at the rim, equal-area, so each
        // petal is as long as its ray from the foot to the sphere, raised by fill above the centre; along it the inner
        // incurve, all cup in when open, the rim reflexes by petalCurl)
        const th = W ? Math.acos(1 - q * (1 - Math.cos(lerp(1, 2.1, st.fill)))) + rf * hr.range(-0.25, 0.25) : 0, bend = st.petalCurl * q * q * 1.2 - 0.5 * (1 - q) * st.fill - 0.6 * (1 - st.fill), h0 = 0.5 * st.fill;
        const Lp = st.petalLength * (W ? (h0 * Math.cos(th) + Math.sqrt(1 - (h0 * Math.sin(th)) ** 2)) * (1 + rf * hr.range(-0.3, 0.2)) : (inner ? 0.95 : 1) * hr.range(0.95, 1.05)) * (1 - 0.4 * s.b);
        // (a trumpet's tepals spread flat round it, as a daffodil's)
        const open = st.corona ? 75 * RAD : (inner ? 20 : 28) * RAD + Math.max(0, st.petalCurl - 1) * 45 * RAD, curl = st.petalCurl * hr.range(0.8, 1.2) * (inner ? 1 - st.falls : 1 + st.falls);
        // (out from the axis at the base, up the side of the cup, then in toward the axis at the top unless it opens;
        // a bud's tepals close in over the top to a point; wilting ones flop open)
        // (a globe: the outer rings set out no flatter than 95° and curving up and in along their length, so the
        // rim closes over the middle in a ball, a peony's or marigold's; the inner ones already incurve)
        const g = st.globe * q, tilt = (t: number) => lerp((W ? (g ? Math.min(th, lerp(th, 1.66, st.globe)) + (bend - 1.75 * g) * t : th + bend * t) : open - 46 * RAD * Math.pow(t, 0.8) + curl * 80 * RAD * t * t) + wilt * 1.7 * t * t, 0.3 - 0.55 * t, bud);
        // (a tepal: broad and rounded at the top, cupped, a soft keel down the middle; a quilled one narrow, rolled, pointed)
        const tw = W ? rf * hr.range(-0.8, 0.8) : hr.range(-0.12, 0.12);
        // (far off, a double too dense for the full build keeps every other petal)
        // (a hanging bud, a poppy's, is all sepals: its petals stay hidden inside, Stace 2010)
        if (gone(k) || (thin && built !== full && k % 2) || s.b * st.budNod > 90) continue;
        const pt = petalTint;
        if (W && q0 < st.blotch) petalTint = 1;
        petal(petals, use.petalRows, use.petalCols, base, A, out, Lp, st.corona ? (t) => open + curl * 0.3 * t : tilt,
          (t) => 0.5 * st.petalWidth * prof([0.35, 0.7, 0.92, 1, 0.95, 0.8], t) * (1 - 0.6 * s.b) * (W ? lerp(0.6, 1, q) * (1 - 0.55 * st.quill) : 1),
          W ? lerp(0.9, 0.35, q) + 0.8 * st.quill : 0.5, wP, W ? pOcc * (0.8 + 0.2 * q) : pOcc, 0.06, tw, 0.2 + 0.25 * st.quill);
        petalTint = pt;
      }
      // The corona: a ring of strips closed into a tube of the centre's colour, flaring to a frilled rim.
      if (st.corona) {
        const Lc = st.corona * st.petalLength, rB = st.headSize * 0.9, rM = rB * (1 + 2 * st.tubeFlare);
        ring(petals, d >= 0.45 ? 5 : 3, d >= 1 ? 5 : 3, C, A, n || 6, a0,
          (t, a) => rB + (rM - rB) * t ** 1.5 + st.frill * rM * smooth(0.6, 1, t) * (0.3 + 0.12 * Math.cos(2 * (n || 6) * (a - a0))), (t) => Lc * t, () => Math.PI / (n || 6), (t) => [0, 1, s.phase, 0.3 * t], (t) => pOcc * (0.5 + 0.5 * t), 1);
      }
      if (bud > 0.01) sepals(A, C, st.headSize, st.petalLength * (st.budNod > 90 ? 0.45 : 0.75));
      // A spent head's clock: seeds on stalks out from the middle, each ending in its pappus (a pale cone).
      if (drop > 0.5) for (let k = 0; k < st.clock; k++) if (take(2)) tally(2, () => {
        const y = 1 - (2 * k + 1) / st.clock, a = k * GOLDEN, dir = add(scale(A, y), add(scale(e1, Math.cos(a)), e2, Math.sin(a)), Math.sqrt(1 - y * y)), Rc = st.petalLength * 1.2;
        // (a fine filament, the beak, and at its tip the pappus: a shallow open star of hairs facing out)
        floret(petals, add(C, dir, Rc), scale(dir, -1), Rc * 0.025, Rc, [0, 1, s.phase, 0.4], 1, 0.2);
        // (the pappus: fine hairs splayed out from the beak's tip like an umbrella's ribs, each a long sliver)
        const tip = add(C, dir, Rc * 0.98), [f1, f2] = basis(dir);
        for (let m = 0; m < 3; m++) {
          const o = add(scale(f1, Math.cos(a + m * 2.09)), f2, Math.sin(a + m * 2.09)), e = add(tip, norm(add(dir, o, 2)), Rc * 0.32), w = scale(norm(cross(o, dir)), Rc * 0.01);
          const ids = [tip, add(e, w, 1), add(e, w, -1)].map((q) => { const i = petals.vertex(q[0], q[1], q[2], dir[0], dir[1], dir[2], 0.5, 0, 0, 1, s.phase, 0.5); petals.setTint(i, 0.2); petals.setOcclusion(i, 1); return i; });
          petals.triangleFacing(ids[0], ids[1], ids[2], dir);
        }
      });
      if (thin) return;
      // The pistil: a short column in the middle.
      const pist = [C, add(C, A, st.petalLength * 0.35), add(C, A, st.petalLength * 0.45)];
      const before = petals.vertexCount;
      tube(petals, pist, [st.headSize * 0.25, st.headSize * 0.2, st.headSize * 0.3], d >= 1 ? 5 : 3, () => [0, 1, s.phase, 0], () => 0.6);
      for (let v = before; v < petals.vertexCount; v++) petals.setTint(v, 1);
      // Stamens: filaments fanning up and out round the pistil, each a slim cone from its anther down to the centre.
      for (let k = 0; k < st.stamens * (1 - bud) * (1 - drop); k++) if (take(2)) tally(2, () => {
        const a = a0 + k * GOLDEN, f = (k * 0.618) % 1, dir = norm(add(A, add(scale(e1, Math.cos(a)), e2, Math.sin(a)), 0.5 + 0.7 * f));
        floret(petals, add(add(C, dir, st.headSize * 0.4), dir, st.petalLength * (0.3 + 0.15 * f)), scale(dir, -1), Math.max(8e-4, st.petalLength * 0.025), st.petalLength * (0.3 + 0.15 * f), [0, 1, s.phase, 0.2]);
      });
    } else if (kind === 'umbel') {
      // Rays from the stem's top, `flowers` of them (12 when 0), `headSize` long, their ends on a cap of the sphere
      // round the top: `spire` 0 a flat-topped umbel, 1 a ball; `petalCurl` bows them down under their weight.
      // (florets past the budget, and a share at lower detail, are left off spread evenly; the rest grow to cover)
      const nu = st.umbellets, nr = st.flowers || 12, est = ns * nr * (nu || 1) * (st.petalCount * 4 + 12);
      const keep = Math.max(0.05, Math.min(1, (CAP * 0.8 - (ns - st.stems) * (uc.fixed + nr * 12) - ns * st.stemLeaves * (30 + 8 * st.leafDivide) - st.stems * st.basalLeaves * 8 * st.leafDivide) / est)) * (d < 1 ? (st.branches ? 0.75 : 0.95) * leafTrianglesAt(d) : 1), grow = 1 / Math.sqrt(keep);
      let fi = 0;
      const umb = (P: V, A: V, R: number, n: number, lv: number, r0: number) => {
        const [e1, e2] = basis(A), cmax = Math.cos(lerp(55, 180, st.spire) * RAD), flat = Math.max(0, 1 - 4 * st.spire);
        for (let j = 0; j < n; j++) {
          const ct = 1 - ((j + 0.5) / n) * (1 - cmax), sn = Math.sqrt(1 - ct * ct), a = j * GOLDEN + hr.range(-0.2, 0.2);
          const leaf = !lv || !nu;
          // (a simple umbel always keeps its three outermost rays, so its outline holds at low detail)
          if (leaf && ((fi++ * 0.618 + 0.29) % 1) >= keep && (nu || j < n - 3)) continue;
          const dir = norm(add(scale(A, ct), add(scale(e1, Math.cos(a)), e2, Math.sin(a)), sn));
          const L = R * lerp(1, cmax / ct, flat) * hr.range(0.9, 1.1), m = add(P, dir, L / 2), d2 = norm(add(dir, DOWN, st.petalCurl * 0.8));
          const Q = add(m, d2, L / 2);
          // (far off, every other main ray of a compound umbel is left undrawn, its umbellet kept)
          if ((!leaf || !nu || d >= 0.45) && !(thin && s.lo) && (leaf || d >= 0.45 || j % 2 === 0)) tube(bark, d >= (nu ? 1 : 0.45) ? [P, m, Q] : [P, Q], [r0, r0 * 0.8, r0 * 0.6].map((r) => r * Math.sqrt(grow)), 3, () => [0, 1, s.phase, 0.2], () => 0.8);
          const fa = norm(add(d2, A, 1 - st.spire));
          if (lv && nu) { umb(Q, fa, R * 0.22, nu, 0, r0 * 0.5); continue; }
          const [f1, f2] = basis(fa);
          for (let q = 0; q < st.petalCount; q++) {
            const pa = (q * 2 * Math.PI) / st.petalCount;
            petal(petals, 2, 3, Q, fa, add(scale(f1, Math.cos(pa)), f2, Math.sin(pa)), st.petalLength * grow, (t) => (50 + 35 * t) * RAD, (t) => 0.5 * st.petalWidth * grow * prof([0.5, 1, 0.7], t), 0.3, wP, pOcc);
          }
        }
      };
      umb(top.p, top.t, st.headSize, thin && s.lo ? nr >> 1 : nr, 1, Math.min(s.rad[s.rad.length - 1] * 0.45, st.headSize * 0.012));
      if (s.lo || bud > 0.5) return;
      // The involucre (Stace, "New Flora of the British Isles", 2010, on Daucus carota): `bracts` narrow bracts in a
      // ruff round the umbel's foot, spreading and curving down, each forked once near its tip into two lobes.
      const [e1, e2] = basis(top.t);
      for (let k = 0; k < st.bracts; k++) {
        const a = k * GOLDEN + hr.range(-0.2, 0.2), out = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), side = norm(cross(top.t, out));
        const Lb = st.headSize * hr.range(0.5, 0.75), dir = (v: number) => norm(add(add(scale(top.t, 0.35 - 1.3 * v), out, 1), DOWN, 0.2 * v));
        const P0 = add(top.p, out, s.rad[s.rad.length - 1]), look = { u0: 0, v0: 0, cell: 0.25, tint: 0.6, occ: () => 0.75, wind: (): Wind => [0, 1, s.phase, 0.3] };
        let P = P0;
        const pts = [0, 0.33, 0.66].map((v) => { const q = P; P = add(P, dir(v), Lb * 0.33); return q; });
        atlasLeaf(leaves, 3, Lb * 0.66, 0.08, 0, (v) => add(pts[0], add(scale(dir(0), 1 - v), dir(0.5), v), Lb * 0.66 * v), () => norm(cross(dir(0.3), side)), () => side, look);
        for (const sg of [-1, 1]) { const fd = norm(add(dir(0.8), side, 0.45 * sg)); atlasLeaf(leaves, 2, Lb * 0.4, 0.1, 0, (v) => add(pts[2], fd, Lb * 0.4 * v), () => norm(cross(fd, side)), () => side, look); }
      }
      // The central floret: in a wild carrot's flat umbel the one floret at the centre is dark red-purple, larger.
      if (st.blotch > 0) {
        const flat = Math.max(0, 1 - 4 * st.spire), cm = Math.cos(lerp(55, 180, st.spire) * RAD), C = add(top.p, top.t, st.headSize * lerp(1, cm, flat) * (1 + (st.umbellets ? 0.22 : 0)) + st.petalLength);
        const pt = petalTint; petalTint = 1;
        for (let q = 0; q < st.petalCount; q++) { const pa = (q * 2 * Math.PI) / st.petalCount; petal(petals, 2, 3, C, top.t, add(scale(e1, Math.cos(pa)), e2, Math.sin(pa)), st.petalLength * 2.2, (t) => (60 + 25 * t) * RAD, (t) => st.petalWidth * 1.1 * prof([0.5, 1, 0.7], t), 0.3, wP, 0.8); }
        petalTint = pt;
      }
    } else {
      // A one-sided raceme of nodding bells along the arching top of the stem.
      const nb = Math.min(bellCap, st.flowers || clamp(Math.round(4 + 14 * H + hr.range(-1, 1)), 3, 14));
      for (let j = 0; j < nb; j++) {
        // (the lowest bells gone to seed, the top ones still buds)
        if (j < nb * st.seedHeads) continue;
        // (a spike too dense for the full build loses bells evenly below full detail, as a tree its leaves)
        // (and below full detail the bells are droppable parts of class 2, as stamens are)
        if (d < 1 && !take(2)) continue;
        tally(2, () => {
        const bud = Math.max(bud0, +(j >= nb * (1 - st.buds)));
        // (`ombre`: the spike's colour runs from the centre's at its foot to the petal's at its tip, through the petal
        // shader's 0.3..0.7 blend, as a red-hot poker's flowers turn from red in bud to yellow when open)
        if (st.ombre) petalTint = 0.3 + 0.4 * st.ombre * (1 - j / Math.max(1, nb - 1));
        // (a spire's flowers face all round it, by the golden angle)
        // (a foxglove's, lipped, swing to and fro either side of its one side, so the spike reads full from the front)
        const nod = st.spire > 0.5 ? rotate(s.out, UP, j * GOLDEN) : st.lip ? rotate(s.out, UP, 1.1 * Math.sin(j * GOLDEN)) : s.out;
        // (open saucers, a hollyhock's, flower from low on the spike to its top)
        const sAt = lerp(0.55 - 0.15 * st.spire - 0.02 * st.fill + 0.3 * st.ombre, 0.985, nb > 1 ? j / (nb - 1) : 1);
        const at = along(s, sAt);
        const k = 1 - (st.lip ? 0.3 : 0.45) * Math.pow(j / Math.max(1, nb - 1), 1.5); // (younger, smaller bells toward the tip)
        const ped = norm(add(add(scale(nod, 0.75), DOWN, 0.25), cross(at.t, nod), hr.range(-0.4, 0.4)));
        const pedL = st.petalLength * 0.45 * k * (st.lip ? 0.5 : 1);
        const pEnd = add(at.p, ped, pedL);
        if (!thin) tube(bark, d >= 1 ? [at.p, add(at.p, ped, pedL * 0.6), pEnd] : [at.p, pEnd], d >= 1 ? [s.rad[0] * 0.45, s.rad[0] * 0.35, s.rad[0] * 0.3] : [s.rad[0] * 0.45, s.rad[0] * 0.3], 3, () => [0, sAt, s.phase, 0.1], () => 0.8);
        // (`fill` opens a bell out flat to a saucer that faces outward, a hollyhock's or a mallow's, its petals broad to
        // the rim so they overlap into a round disc instead of a star)
        const Ab = norm(add(add(scale(DOWN, 1 - st.fill), nod, 0.35 + st.spire), ped, 0.2 + hr.range(-0.15, 0.15)));
        const Lb = st.petalLength * k, rTop = st.headSize * k, rMouth = rTop * (1.35 - 0.45 * bud) * (1 + 3 * st.fill * (1 - bud));
        const n0 = st.petalCount, n = thin ? Math.min(3, n0) : n0, a0 = hr.range(0, Math.PI * 2), curl = st.petalCurl * (1 - bud) + 0.6 * wilt;
        const radius = (t: number) => rTop + (rMouth - rTop) * Math.pow(t, 1.4) + (t > 0.72 ? curl * Lb * 0.55 * ((t - 0.72) / 0.28) ** 2 : 0);
        if (st.irregular === 'orchid') {
          // A moth orchid's flower (Phalaenopsis; the orchid flower's plan as in P. J. Rudall and R. M. Bateman, "Roles
          // of synorganisation, zygomorphy and heterotopy in floral evolution: the gynostemium and labellum of
          // orchids", Biological Reviews, 2002): bilaterally symmetric, held flat and facing out to one side of the
          // arching spike, a dorsal sepal up, two lateral sepals down and out, two broad round petals across, and the
          // small lip below, cupped forward, in the centre's colour round a short column. Buds are closed eggs.
          // (its face turned to the clump's front, `facing`, whichever way its spike arches, as a pot is set on a sill)
          const sd0: V = [-s.out[2], 0, s.out[0]], fz = st.facing * RAD, side = scale(sd0, sd0[0] * Math.sin(fz) + sd0[2] * Math.cos(fz) < 0 ? -1 : 1), F = norm(add(add(side, s.out, 0.35), DOWN, 0.15)), U = norm(sub(UP, scale(F, dot(UP, F)))), Rt = cross(F, U);
          if (bud) { tube(petals, [pEnd, add(pEnd, F, Lb * 0.2), add(pEnd, F, Lb * 0.42)], [Lb * 0.08, Lb * 0.2, Lb * 0.04], d >= 0.45 ? 5 : 3, () => [0, 1, s.phase, 0.3], () => 0.8); return; }
          const parts: [number, number, number, number[], number, number][] = [
            // (angle from up, length, width, outline, cup, tint)
            [0, 0.85, 0.5, [0.35, 0.8, 1, 0.95, 0.75, 0.3], 0.12, petalTint], [148, 0.85, 0.48, [0.35, 0.8, 1, 0.95, 0.75, 0.3], 0.12, petalTint], [-148, 0.85, 0.48, [0.35, 0.8, 1, 0.95, 0.75, 0.3], 0.12, petalTint],
            [78, 0.95, 1, [0.2, 0.6, 0.9, 1, 0.95, 0.6], 0.1, petalTint], [-78, 0.95, 1, [0.2, 0.6, 0.9, 1, 0.95, 0.6], 0.1, petalTint], [180, 0.55, 0.42, [0.5, 0.9, 0.6, 0.9, 1, 0.5], 0.9, 1],
          ];
          parts.forEach(([ang, l, w, pr, cp, tn], q) => {
            if (thin && q > 4) return;
            const o = add(scale(U, Math.cos(ang * RAD)), Rt, Math.sin(ang * RAD)), lip = q === 5, pt = petalTint; petalTint = tn;
            petal(petals, use.petalRows, Math.max(3, use.petalCols), add(pEnd, F, lip ? Lb * 0.06 : 0), F, o, Lb * l, (t) => (lip ? 55 + 30 * t : 84 + 8 * t) * RAD,
              (t) => 0.5 * st.petalWidth * w * prof(pr, t), cp, wP, pOcc, 0.04, 0, lip ? 0.1 : 0.28, 0);
            petalTint = pt;
          });
          if (!thin) floret(petals, pEnd, F, Lb * 0.06, Lb * 0.16, [0, 1, s.phase, 0.3], 0.9, 1);
          return;
        }
        if (st.tube) {
          // A tubular bell, hanging `hang` below the horizontal on its one side of the spike (a foxglove's 30-45°,
          // a bluebell's near vertical), a wide funnel (`fill`) facing straight out; the youngest buds green.
          // (a lipped bell on a one-sided spike, a foxglove's, hangs about 45 degrees down (Stace 2010: the flowers
          // drooping, their mouths out and down). Until T-884 its lip added a full 30 degrees, so the bells hung at 68
          // degrees, nearly plumb against the stalk, and showed only their flat sides: pink ribbons either side of the
          // stalk. A lipped bell on an all-round spire (a snapdragon) keeps the old angle.)
          const hang = ((80 - 84 * Math.min(st.spire, 0.5)) * (1 - st.fill) + hr.range(-6, 6) + 60 * st.lip * (st.spire > 0.5 ? 1 : 0.15)) * RAD, At = norm(add(scale(nod, Math.cos(hang)), DOWN, Math.sin(hang)));
          const rB = st.headSize * k, wT = (t: number): Wind => [0, 1, s.phase, 0.3 + 0.7 * t];
          // (a foxglove's buds are pink thimbles to the last one or two, so its spike flowers to the tip)
          if (bud && j >= (st.lip ? nb - 1.5 : nb * (1 - st.buds * 0.5))) { tube(bark, [pEnd, add(pEnd, At, Lb * 0.3), add(pEnd, At, Lb * 0.55)], [rB * 0.5, rB * 0.7, rB * 0.1], d >= 0.45 ? 4 : 3, () => [0, 1, s.phase, 0.3], () => 0.8); return; }
          if (st.lip) thimble(petals, pEnd, At, d >= 0.45 ? 8 : 5, d >= 1 ? [0, 0.12, 0.3, 0.5, 0.7, 0.88, 1] : d >= 0.45 ? [0, 0.25, 0.55, 0.85, 1] : [0, 0.5, 1], Lb * (1 - 0.3 * bud), rB, rB * (1 + 2 * st.tubeFlare), curl, st.lip, bud, wT, pOcc, petalTint, d >= 0.75, d >= 0.75 ? Math.round(st.blotch * 20) : 0);
          else tubeBell(petals, use.petalRows, d >= 0.45 ? 3 : 2, pEnd, At, n0, a0, Lb * (1 - 0.3 * bud), rB, rB * (1 + 2 * st.tubeFlare) * (1 - 0.5 * bud), st.tube, curl, bud, wT, pOcc, petalTint, d >= 0.75, st.fill);
          if (thin) return;
          // (the calyx: a short green cup round the bell's foot, behind a funnel's so it does not show in its throat as
          // a green dot; a funnel's column of stamens in its throat, broad at its foot so it fills the funnel's base)
          tube(bark, [add(pEnd, At, -Lb * (st.fill ? 0.1 : 0.04)), add(pEnd, At, Lb * (st.fill ? 0.01 : 0.12))], [rB * 0.4, rB * (st.fill ? 0.5 : 0.85)], 3, () => [0, 1, s.phase, 0.2], () => 0.8);
          if (st.fill && !bud) { const v0 = petals.vertexCount; tube(petals, [add(pEnd, At, -Lb * 0.02), add(pEnd, At, Lb * 0.75)], [rB * 0.62, rB * 0.12], 3, wT, () => 0.7); for (let v = v0; v < petals.vertexCount; v++) petals.setTint(v, 1); }
          return;
        }
        ring(petals, use.petalRows, d >= 0.45 ? 3 : 2, pEnd, Ab, n, a0, radius, (t) => Lb * t - (t > 0.72 ? curl * Lb * 0.28 * ((t - 0.72) / 0.28) ** 2 : 0),
          (t) => Math.min((Math.PI / n) * 1.12, (0.5 * st.petalWidth * (n0 / n)) / Math.max(1e-4, radius(t))) * lerp([1, 1, 1, 0.85, 0.45][Math.round(t * 4)], 1, 0.8 * st.fill),
          (t) => [0, 1, s.phase, 0.3 + 0.7 * t], () => pOcc, petalTint, (q) => gone(j * n + q));
        if (st.skirt && bud < 0.5) {
          // A fuchsia's two colours (Fuchsia magellanica; C. Stace, "New Flora of the British Isles", 2010): the
          // tepals above, in the petal colour, are its sepals flaring out from the floral tube; under them hangs the
          // corolla, a skirt of overlapping petals in the centre's colour, `skirt` × the sepals' length; and below it
          // `stamens` long stamens and the style.
          const Lk = Lb * st.skirt, z0 = Lb * 0.5, Ps = add(pEnd, Ab, z0);
          ring(petals, d >= 0.45 ? 4 : 2, d >= 0.45 ? 3 : 2, Ps, Ab, n, a0 + Math.PI / n, (t) => rTop * (1.1 + 1.1 * t ** 1.3), (t) => Lk * t, () => (Math.PI / n) * 1.25,
            (t) => [0, 1, s.phase, 0.4 + 0.6 * t], (t) => pOcc * (0.6 + 0.4 * t), 1);
          if (!thin) for (let m = 0; m <= st.stamens; m++) {
            const a = a0 + m * GOLDEN, [e1, e2] = basis(Ab), Ls = z0 + Lk * (m ? 1.55 : 1.9) + Lb * 0.1 * Math.sin(m * 2.1);
            const tip = add(add(pEnd, Ab, Ls), add(scale(e1, Math.cos(a)), e2, Math.sin(a)), rTop * (m ? 1.1 : 0.2));
            // (in the stems' material, a fuchsia's red: fine cones are faceted, which the petals' smooth shading is not)
            floret(bark, tip, norm(sub(pEnd, tip)), Lb * 0.025, Ls * 0.9, [0, 1, s.phase, 0.6], pOcc);
          }
        }
        });
      }
    }
  });

  // Height in the wind attribute: 0 at the ground, 1 at the plant's highest point.
  const parts = { bark: bark.build(), leaves: leaves.build(), petals: petals.build() };
  let maxY = 1e-6;
  for (const m of Object.values(parts)) for (let i = 1; i < m.positions.length; i += 3) maxY = Math.max(maxY, m.positions[i]);
  for (const m of Object.values(parts)) for (let v = 0; v < m.positions.length / 3; v++) m.wind[v * 4] = clamp(m.positions[v * 3 + 1] / maxY, 0, 1);
  return assemble({ bark: parts.bark, ...(parts.leaves.indices.length ? { leaves: parts.leaves } : {}), petals: parts.petals });
}
