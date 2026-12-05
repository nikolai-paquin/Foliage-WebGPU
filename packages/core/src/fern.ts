// Ferns: a rosette of fronds from a central crown.
//
// Method: a parametric L-system in the sense of Przemyslaw Prusinkiewicz and Aristid Lindenmayer, "The Algorithmic
// Beauty of Plants", Springer 1990 (chapter 1.10, parametric L-systems, and chapter 5's compound leaves). Read as
// productions with parameters, a frond is
//   F(l, s)  → stipe(l·0.22) R(l, s)                          a stalk, then the leafy rachis
//   R(l, s)  → [ +P(p(q)·l) ] [ −P(p(q)·l) ] R(l, s + Δ)     pinnae left and right at every node, sub-opposite
//   P(m)     → leaf(m)                       once pinnate
//   P(m)     → costa(m) [ +leaf(m·c) ] [ −leaf(m·c) ] …     bipinnate: the pinna is itself a small rachis of pinnules
// where p(q) is the pinna length profile along the frond (shorter at the base, tapering to the tip), and every node
// turns the rachis a little further down (the arch: gravity on a lengthening lever, more on fronds that already
// lean out). Here the productions are expanded directly to their fixed depth instead of by string rewriting, which
// gives the same structure. A young frond's tip is rolled into a crozier (circinate vernation): past the share
// `unfurl` of its length the rachis turns ever more tightly, and the pinnae there stay small and tucked in.
// Fronds are set round the crown at the golden angle (H. Vogel, "A better way to construct the sunflower head",
// Mathematical Biosciences, 1979), the oldest outermost and lowest, the youngest upright in the middle.
// The species' forms (bracken's erect stipe and near-horizontal tripinnate blade rising singly from a rhizome, the
// royal fern's fertile tips, maidenhair's wiry costae and fan-shaped pinnules, hart's-tongue's undivided wavy strap,
// tree ferns' trunks and skirts of dead fronds) follow C. N. Page, "The Ferns of Britain and Ireland" (2nd ed.,
// Cambridge, 1997), and the fields are general: blade posture, pinna twist and droop, colony, dead, croziers,
// fertile share, wiry costae, wavy margins.
//
// Parts: the rachis is a thin tube in `bark`; pinnae and pinnules are leaf cards in `leaves` on the 2 × 2 leaf atlas,
// as tree leaves are (stem at the bottom centre of a cell, tip at the top centre).
// Wind (docs/RECIPE.md): x is the place along the frond from the crown (0) to its tip (1); y the same, carried a
// little further out along each pinna; z the frond's phase; w the flutter, rising to 1 at the pinna tips.
import { assemble, MeshBuilder, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { FernStructure, Foliage } from './recipe';
import { leafTrianglesAt } from './tree';
import {
  add, atlasCell, atlasDiamond, atlasLeaf, cardHalfWidth, clamp, cross, dot, GOLDEN, lerp, norm, perpendicular, RAD,
  rotate, scale, smooth, strip, sub, tube, UP, type LeafLook, type V, type Wind,
} from './kit';

/** The most triangles a fern may have (the gate allows 30,000). */
const TRIANGLE_CAP = 29000;

// (`code`: the season code added to its leaves' tint, browning a dead frond or a crozier's scales; see tree.ts leafSeason)
interface Frond { young: boolean; pts: V[]; tan: V[]; s: number[]; rad: number[]; side: V; length: number; unfurl: number; phase: number; rng: Random; code: number; dead: boolean }

/**
 * Jointed stems (`joints` above 0: horsetail, mare's-tail): `fronds` upright stems `frondLength` tall, each of
 * `joints` internodes with a dark ring at each node, and at every node a whorl of `pinnaePairs` thin branches
 * `pinnaLength` long at `pinnaAngle` from the stem, shorter up it by `taper`, bowed down by `arch`, each whorl turned
 * half a step from the last: monopodial whorled branching as in Prusinkiewicz and Lindenmayer, "The Algorithmic
 * Beauty of Plants" (1990), ch. 2, expanded directly. In `bark` (green stems); with `whorlCards` the whorls' members
 * are flat leaf cards in `leaves` instead (soft, leaf-coloured, a sixth of a tube's triangles, so the whorls can be
 * dense: a mare's-tail's bottle-brush). `colony` scatters the stems over a patch, as they rise from a creeping
 * rhizome; `fertile` is the share of stems that are fertile (Equisetum arvense's: unbranched, with a dark cone, the
 * strobilus, at the tip). Forms after C. Stace, "New Flora of the British Isles" (3rd ed., 2010), Equisetaceae and
 * Hippuridaceae.
 */
function jointed(st: FernStructure, fo: Foliage, d: number, rng: Random): PlantGeometry {
  const cards = !!st.whorlCards, b = new MeshBuilder(4096, 4096), N = st.joints, B = st.pinnaePairs, H = st.frondLength;
  // (with leaf cards the stems are most of the cost: at lower detail they lose sides and keep every second or fourth ring)
  const sides = cards ? (d >= 0.75 ? 5 : 3) : d >= 0.45 ? 5 : 3, stride = cards ? (d >= 0.75 ? 1 : d >= 0.3 ? 2 : 4) : 1;
  const colony = st.colony ?? 0, fertile = st.fertile ?? 0;
  const lv = cards ? new MeshBuilder(8192, 8192, { tint: true }) : null, half = cardHalfWidth(fo.leafShape, fo.leafAspect);
  // (branches past the budget, and a share at lower detail, are left off, spread evenly)
  const keep = cards
    ? Math.min(1, (TRIANGLE_CAP * 0.9 - st.fronds * (N + 1) * 2 * 5) / (st.fronds * N * B * 2)) * (d < 1 ? (d < 0.3 ? 0.6 : 0.9) * leafTrianglesAt(d) : 1)
    : Math.min(1, (TRIANGLE_CAP * 0.9 - st.fronds * N * 4 * sides) / (st.fronds * N * B * 12)) * (d < 1 ? 0.9 * leafTrianglesAt(d) : 1);
  let bi = 0;
  for (let k = 0; k < st.fronds; k++) {
    const fr = rng.fork(`j${k}`), az = k * GOLDEN, h: V = [Math.cos(az), 0, Math.sin(az)], ph = fr.float();
    const fert = fertile > 0 && rng.fork(`x${k}`).float() < fertile;
    const lean = fr.range(0, 14) * st.spread * RAD, L = H * fr.range(0.7, 1.1) * (fert ? 0.6 : 1), r0 = H * 0.006 * fr.range(0.8, 1.2) * (fert ? 1.6 : 1);
    let foot = scale(h, H * 0.08 * st.spread * Math.sqrt(k));
    if (colony > 0) { const c = rng.fork(`c${k}`), rr = colony * H * Math.sqrt(c.float()), ca = c.float() * 2 * Math.PI; foot = [Math.cos(ca) * rr, 0, Math.sin(ca) * rr]; }
    const dir = norm(add(scale(UP, Math.cos(lean)), h, Math.sin(lean)));
    const pts: V[] = [], rad: number[] = [], occ: number[] = [];
    for (let i = 0; i <= N; i++) for (const e of i < N && d >= 0.45 && !cards ? [0, 0.04] : [0]) {
      const s = (i + e) / N;
      pts.push(add(foot, dir, L * s)); rad.push(r0 * (1 - 0.5 * s) * (e ? 1 : 1.15)); occ.push(e ? 0.95 : cards ? 0.7 : 0.45);
      if (e || !i || i === N || fert) continue;
      const lb = st.pinnaLength * Math.max(0.15, 1 - st.taper * s ** 1.2), [e1, e2] = [perpendicular(dir), norm(cross(dir, perpendicular(dir)))];
      for (let j = 0; j < B; j++) {
        // (the lowest whorl keeps every other branch at any detail, so the outline holds)
        if (((bi++ * 0.618 + 0.29) % 1) >= keep && (i > 1 || (cards ? d < 0.3 || j % 4 : j % 2))) continue;
        const a = ((j + 0.5 * (i % 2)) * 2 * Math.PI) / B + fr.range(-0.1, 0.1), out = add(scale(e1, Math.cos(a)), e2, Math.sin(a));
        const t0 = norm(add(scale(dir, Math.cos(st.pinnaAngle * RAD)), out, Math.sin(st.pinnaAngle * RAD))), p = pts[pts.length - 1];
        if (lv) {
          // (a flat leaf, bowed by the arch, its upper face toward the stem)
          const ld = norm(add(t0, [0, -1, 0], st.arch * 0.6)), face = norm(sub(dir, scale(ld, dot(dir, ld))), out);
          atlasDiamond(lv, add(p, ld, r0 * 0.5), ld, face, lb * fr.range(0.85, 1.1), half, {
            ...atlasCell(fr.float(), fr.float()), tint: fr.float(),
            occ: (v) => 0.7 + 0.3 * v, wind: (v) => [s, s, ph, v * 0.6],
          });
          continue;
        }
        const m = add(p, t0, lb / 2), q = add(m, norm(add(t0, [0, -1, 0], st.arch)), lb / 2);
        tube(b, d >= 0.45 ? [p, m, q] : [p, q], [r0 * 0.3, r0 * 0.25, r0 * 0.2], 3, (n) => [s, s, ph, n * 0.4], () => 0.8);
      }
    }
    if (stride > 1) { const ks = pts.map((_, i) => i).filter((i) => i % stride === 0 || i === pts.length - 1); pts.splice(0, pts.length, ...ks.map((i) => pts[i])); rad.splice(0, rad.length, ...ks.map((i) => rad[i])); occ.splice(0, occ.length, ...ks.map((i) => occ[i])); }
    tube(b, pts, rad, sides, (i) => [i / (pts.length - 1), i / (pts.length - 1), ph, 0], (i) => occ[i]);
    if (fert) {
      // (the cone: a dark spindle on the stem's tip)
      const top = pts[pts.length - 1], cl = L * 0.16;
      tube(b, [top, add(top, dir, cl * 0.3), add(top, dir, cl * 0.75), add(top, dir, cl)], [r0 * 1.3, r0 * 2.2, r0 * 2, r0 * 1.1], sides, () => [1, 1, ph, 0], () => 0.3);
    }
  }
  const leaves = lv?.build();
  return assemble(leaves?.indices.length ? { bark: b.build(), leaves } : { bark: b.build() });
}

/** The rachis at s (0..1): point, tangent, radius. */
function at(f: Frond, s: number): { p: V; t: V; r: number } {
  const n = f.pts.length - 1, x = clamp(s, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), k = x - i;
  const p = add(scale(f.pts[i], 1 - k), f.pts[i + 1], k);
  return { p, t: norm(add(scale(f.tan[i], 1 - k), f.tan[i + 1], k)), r: lerp(f.rad[i], f.rad[i + 1], k) };
}

/** The frond's upper face at s: at right angles to the rachis, toward the sky once it arches over. */
const faceAt = (f: Frond, t: V): V => norm(cross(f.side, t));

/** Pinna length along the leafy part (q 0 at the lowest pinna, 1 at the tip), as a share of the longest. */
function pinnaProfile(q: number, st: FernStructure): number {
  // (an undivided strap, a hart's-tongue's: nearly even in width, narrowed at its foot, rounding off at the tip)
  if (st.simple) return (0.6 + 0.4 * smooth(0, 0.12, q)) * Math.max(0.08, 1 - st.taper * Math.pow(smooth(0.5, 1, q), 1.6));
  // (divided fronds narrow more toward their base, a lanceolate outline; long-stalked ones, as bracken and
  // maidenhair, are broadest at the base, a triangle)
  // (`waist`: the lower blade narrowed further and longer, widest above the middle, an ostrich fern's oblanceolate
  // plume: Page 1997)
  const base = Math.max((0.3 + 0.35 * st.bipinnate) * (1 - smooth(0.22, 0.5, st.stipe)), st.waist ?? 0);
  return (1 - base * (1 - smooth(0, 0.32 + 0.4 * (st.waist ?? 0), q))) * Math.max(0.07, 1 - st.taper * Math.pow(smooth(0.1, 1, q), 1.1));
}

/** Grows a fern (see the method at the top of this file). */
export function growFern(st: FernStructure, fo: Foliage, detail: number, rng: Random): PlantGeometry {
  const d = clamp(detail, 0, 1);
  if (st.joints > 0) return jointed(st, fo, d, rng);
  const F0 = st.fronds, C = st.crosiers ?? 0, F = F0 + C, P = st.pinnaePairs;
  const tilt = st.bladeTilt ?? 0, colony = st.colony ?? 0, deadN = Math.round((st.dead ?? 0) * F0), fertile = st.fertile ?? 0;
  // (a withered ground stand, autumn bracken's: the fronds still standing are browned too, each its own shade from straw
  // to russet, and every frond's pinnules close up along their costae and curl under as they dry: Page 1997)
  const sere = deadN > 0 && st.trunk <= 0;
  // (a tree fern's trunk: its radius at the top, where the fronds leave it)
  const trunkR = 0.08 + st.trunk * 0.05;
  // (many fronds of many pinnae: coarser rachis and pinnae, so the fern keeps its budget)
  const crowded = F * P * 2 * 8 > TRIANGLE_CAP * 0.55;
  const nodes0 = d >= 1 ? Math.round((18 + 12 * d) * (crowded ? 0.5 : 1)) : Math.max(4, Math.round(lerp(5, 30, d) * (crowded ? 0.5 : 1)));
  // (croziers need more nodes to coil smoothly)
  const nodes = (st.unfurl < 0.999 || C > 0) && d >= 1 ? Math.round(nodes0 * 1.6) : nodes0;
  const halfShare = cardHalfWidth(fo.leafShape, fo.leafAspect);

  // ---- the fronds' centre lines ----
  const fronds: Frond[] = [];
  // (T-889: a withered stand's fallen fronds dry to their own shades, tan to russet, browned less than a tree fern's
  // dead skirt (the darkest code, 1023), so the collapsed mat is warm and parted, not one dark heap: Page 1997; each
  // frond's shade on its own stream)
  const deadCode = (k: number) => 31 + 32 * (10 + Math.floor(rng.fork(`b${k}`).float() * 15));
  const crownR = st.frondLength * 0.025;
  for (let k = 0; k < F; k++) {
    const fr = rng.fork(`f${k}`);
    // (`crosiers` young fronds after the rest, in the middle, still rolled; the oldest `dead` share hangs or lies dead)
    const young = k >= F0, dead = k < deadN, dr = dead ? rng.fork(`d${k}`) : null;
    const age = young ? 0 : F0 > 1 ? 1 - k / (F0 - 1) : 0.5; // (1 the oldest, outermost)
    const az = k * GOLDEN + fr.range(-0.25, 0.25);
    const h: V = [Math.cos(az), 0, Math.sin(az)], side: V = [-Math.sin(az), 0, Math.cos(az)];
    let theta0 = (lerp(6, 10 + 62 * st.spread, Math.pow(age, 0.8)) + fr.range(-6, 6)) * RAD;
    // (dead fronds hang from a tree fern's trunk; from the ground they stand a little, then fold over and drape, as a
    // collapsed autumn bracken stand's do, so every one keeps the stalk that roots it)
    const drape = !!dr && st.trunk <= 0;
    if (dr) theta0 = (drape ? dr.range(4, 40) : 100 + 60 * st.arch + dr.range(-15, 15)) * RAD;
    // (croziers stand up round the middle, a little apart, so each coil shows)
    if (young) theta0 = (8 + 14 * fr.float()) * RAD;
    // (fronds off a creeping rhizome come up singly, at all heights; a crown's are even)
    const L = st.frondLength * fr.range(0.86, 1.08) * lerp(0.82, 1, age) * (young ? 0.9 : dr ? dr.range(0.7, 0.95) : C > F0 ? 0.95 : 1) * (colony > 0 ? rng.fork(`h${k}`).range(0.55, 1.3) : 1);
    // (a draped frond: the bend's angle, where it folds and how far its dry tip curls back on itself)
    const bend = drape ? [dr.range(120, 165) * RAD, dr.range(0.08, 0.4), dr.range(0.4, 1.3) * Math.PI] : null;
    // (among a stand of croziers, `crosiers` above `fronds`, an open frond is well on: tall, its tip still rolling)
    const unfurl = young ? fr.range(0.3, 0.55) : st.unfurl >= 0.999 ? 1 : clamp(Math.max(st.unfurl + (age - 0.5) * 0.45 + fr.range(-0.1, 0.1), C > F0 ? 0.7 : 0), 0.04, 1);
    // (the crozier: the more tightly rolled, the more turns)
    // (a stand of croziers, `crosiers` above `fronds`: the few open fronds are the earliest, smaller ones, and each
    // crozier is a big loose coil of a turn and a half, a hand's width across: Page 1997)
    const big = young && C > F0 && st.trunk <= 0;
    const coil = unfurl < 1 ? (big ? 1.7 + 1.2 * (1 - unfurl) : 2.6 + 2.6 * (1 - unfurl)) * Math.PI : 0;
    const droop = st.arch * 100 * RAD * (0.5 + 0.7 * Math.sin(theta0)) * (dr ? 0.3 : 1);
    // (`bladeTilt`: the stipe stands erect and the blade bends over at its top toward the horizontal, as bracken's)
    const stp = st.stipe, upright = theta0 * (1 - 0.7 * tilt), flat = lerp(theta0, 86 * RAD, tilt);
    const angle = bend
      ? (s: number) => lerp(theta0, bend[0], smooth(bend[1], bend[1] + 0.35, s)) + bend[2] * smooth(0.78, 1, s) ** 2
      : tilt > 0 && !young && !dr
      ? (s: number) => Math.min(lerp(upright, flat, smooth(stp - 0.05, stp + 0.08, s)) + droop * Math.pow(Math.max(0, s - stp) / (1 - stp), 1.5), 175 * RAD)
      : (s: number) => Math.min(theta0 + droop * Math.pow(s, 1.5), 175 * RAD) + (s > unfurl ? coil * Math.pow((s - unfurl) / (1 - unfurl), 1.8) : 0);
    // (the rolled part has not lengthened yet: its rachis is shorter, so the crozier is a tight coil)
    // (a crozier's coil is fat and long enough to make two clear turns, its top a hand's width across, as Matteuccia's
    // and Osmunda's fiddleheads: Page 1997)
    const stretch = (s: number) => (unfurl < 1 ? lerp(1, young && st.trunk <= 0 ? 0.8 : 0.22, smooth(unfurl - 0.03, unfurl + 0.12, s)) : 1);
    // (where it rises: the crown; a tree fern's trunk top, dead fronds a little lower round its rim; with `colony` its
    // own spot on the creeping rhizome, scattered over a patch)
    let foot: V = add(scale(h, crownR), UP, 0.015 + st.trunk);
    if (st.trunk > 0) foot = add(scale(h, trunkR * (dead ? 1.02 : young ? 0.2 : 0.6)), UP, st.trunk + (dead ? -0.1 : 0.015));
    else if (young) foot = add(scale(h, crownR * 4), UP, 0.015);
    if (colony > 0 && !young) { const c = rng.fork(`c${k}`), rr = colony * st.frondLength * 0.9 * Math.sqrt(c.float()), ca = c.float() * 2 * Math.PI; foot = [Math.cos(ca) * rr, 0.015, Math.sin(ca) * rr]; }
    // (a crozier's coil keeps most of its nodes at middle detail, so it stays a smooth spiral)
    // (and a big one, far off, a few less than the rest: its coil is a loose turn and a half)
    // (a withered stand's fallen fronds, flat on the ground, need half the nodes: the saving goes to the standing ones' pinnules)
    const nn = young && st.trunk <= 0 && d >= 0.45 && d < 1 ? Math.round((crowded ? 15 : 30) * 1.2) : big && d < 0.45 ? Math.max(5, nodes - 2) : sere && dead ? Math.max(4, nodes >> 1) : nodes;
    const pts: V[] = [foot], s: number[] = [0];
    const wob = fr.range(-1, 1) * 0.06;
    for (let i = 0; i < nn; i++) {
      const mid = (i + 0.5) / nn, a = angle(mid);
      const dir = add(add(scale(UP, Math.cos(a)), h, Math.sin(a)), side, wob * Math.sin(Math.PI * mid));
      const p = add(pts[i], norm(dir), (L / nn) * stretch(mid));
      // (a dead frond lies on the ground where it reaches it)
      if (dead && p[1] < 0.02) p[1] = 0.02 + 0.004 * i / nn;
      pts.push(p);
      s.push((i + 1) / nn);
    }
    const tan = pts.map((_, i) => norm(sub(pts[Math.min(nn, i + 1)], pts[Math.max(0, i - 1)])));
    const r0 = Math.max(0.0015, L * (big ? 0.0125 : young && st.trunk <= 0 ? 0.011 : 0.0065));
    // (a crozier is fleshy: the young rachis is stout, and thickest where it rolls, so the coil reads as a solid knob)
    const fat = (x: number) => (unfurl < 1 ? (1.15 + 2.4 * smooth(unfurl - 0.1, unfurl + 0.1, x) * (1 - 0.5 * smooth(unfurl + 0.1, 1, x))) * (1 - 0.3 * unfurl) : 1);
    fronds.push({ young, pts, tan, s, rad: s.map((x) => r0 * (1 - 0.72 * x) * fat(x)), side, length: L, unfurl, phase: fr.float(), rng: fr, code: dead ? (sere ? deadCode(k) : 1023) : young ? 32 * 14 + 6 : sere ? 31 + 32 * (16 + Math.floor(rng.fork(`s${k}`).float() * 15)) : 0, dead });
  }

  // ---- the budget: rachis tubes, pinnae, and as many pinnules as still fit ----
  const sides = d > 0.5 && !crowded ? 4 : 3;
  const fold = fo.fold > 0;
  const pinnaRows = crowded ? 2 : 3, pinnaTris = (pinnaRows - 1) * 4;
  const rachisTris = (F - (sere ? deadN / 2 : 0)) * (nodes * sides * 2 + sides) + 12 + (st.trunk > 0 ? 700 : 0) + (st.wiry ? F * P * 2 * 9 : 0);
  let pinnuleWant = 0;
  for (let i = 0; i < P; i++) {
    const q = (i + 0.5) / P;
    if (st.bipinnate > 0 && q <= st.bipinnate) pinnuleWant += 2 * 2 * Math.round(clamp(3 + 9 * pinnaProfile(q, st), 3, 12));
  }
  pinnuleWant *= F;
  const pinnaeTotal = F * P * 2 * pinnaTris;
  // (`fertileFronds`: their cost comes off the cap first; 0 when there are none, so the budget is as it was)
  const FF = st.fertileFronds ?? 0, ffPairs = Math.round(Math.min(P, 24) * (d >= 0.3 ? 1 : 0.5)), ffBeads = d >= 1 ? 5 : d >= 0.45 ? 3 : d >= 0.15 ? 2 : 1, fertCost = FF * (ffPairs * 2 * ffBeads * 2 + 9 * 2 * 4);
  const CAPF = TRIANGLE_CAP - fertCost;
  let pinnuleScale = pinnuleWant ? clamp((CAPF - rachisTris - pinnaeTotal) / (pinnuleWant * 2), 0, 1) * (0.45 + 0.55 * d) : 0;
  // (a withered stand spends its pinnules on the few fronds still standing, seen against the sky, up to twice the even
  // share, so their pinnules close up instead of parting into a lattice; the fallen mat takes what is left)
  const standShare = (sc: number) => (sere ? Math.min(2, 1 / Math.max(sc, 0.01)) : 1), deadShare = (sc: number) => (F - (F - deadN) * standShare(sc)) / Math.max(1, deadN);

  // ---- lower detail: a budget for the leafy parts, a share of full detail's as for trees (leafTrianglesAt) ----
  // While it allows every pinna a card of its own, pinnules are dropped first (a bipinnate pinna stays whole), then
  // the pinnae lose a row. Below that, the pinnae are merged: each frond carries `groups` cards along its rachis,
  // each a leaf picture with its midrib on the rachis and its two halves reaching to the pinnae's tips on either
  // side, down to a single card a frond (its two halves the frond's two sides). The rachis is then drawn only along
  // the bare stipe: on the leafy part the cards' painted midrib stands for it.
  let pinnaRowsAt = pinnaRows, groups = 0, groupRows = 2;
  if (d < 1) {
    const fullLeaf = pinnaeTotal + pinnuleWant * 2 * clamp((CAPF - (F * (crowded ? 93 : 244) + 12) - pinnaeTotal) / Math.max(1, pinnuleWant * 2), 0, 1);
    const budget = leafTrianglesAt(d) * fullLeaf;
    if (budget >= F * P * 2 * 4) {
      pinnaRowsAt = budget >= pinnaeTotal ? pinnaRows : 2;
      pinnuleScale = pinnuleWant ? Math.min(pinnuleScale, clamp((budget - F * P * 2 * (pinnaRowsAt - 1) * 4) / (pinnuleWant * 2), 0, 1)) : 0;
    } else {
      // (a group card costs (rows − 1) × 4 triangles; one card a frond keeps enough rows to follow the arch)
      const many = Math.floor(budget / (F * 4));
      if (many >= 3) { groups = Math.min(P, many); groupRows = 2; }
      else if (many >= 2 * 2) { groups = 2; groupRows = 3; }
      else { groups = 1; groupRows = st.unfurl < 0.999 ? 9 : 6; }
    }
  }
  // (undivided fronds, as a hart's-tongue's or an agave's leaves: one card a frond at every detail)
  if (st.simple) { groups = 1; groupRows = (st.wave ?? 0) > 0 ? (d >= 0.45 ? 20 : 8) : d >= 0.45 ? 8 : 4; }

  const bark = new MeshBuilder(8192, 8192), leaves = new MeshBuilder(16384, 16384, { tint: true });
  // The crown: the stubs of old stipes, a short thick tube.
  if (st.trunk > 0) {
    // A tree fern's trunk (Dicksonia, Cyathea): a stout column of matted roots, swollen at the foot and widening a
    // little toward the crown, studded with the cut-off bases of old fronds set round it at the golden angle, as
    // the fronds were; after the tree ferns in D. J. Mabberley, "Mabberley's Plant-Book" (4th ed., 2017).
    const T = st.trunk, rAt = (y: number) => trunkR * (1.3 - 0.45 * smooth(0, 0.25, y / T) + 0.15 * smooth(0.6, 1, y / T));
    const ys = [-0.01, 0.1, 0.3, 0.55, 0.8, 1].map((x) => x * T).concat([T + 0.04]);
    tube(bark, ys.map((y) => [0, y, 0] as V), ys.map((y, i) => (i === ys.length - 1 ? trunkR * 0.5 : rAt(y))), 8, (i) => [ys[i] / (T + 0.04) * 0.1, 0, 0, 0], (i) => 0.25 + 0.35 * (i / (ys.length - 1)));
    const sr = rng.fork('stubs'), nS = Math.round(T * 36 * (d >= 0.45 ? 1 : 0.4));
    for (let i = 0; i < nS; i++) {
      const y = T * (0.12 + 0.86 * (i + 0.5) / nS), a = i * GOLDEN + sr.range(-0.2, 0.2), out: V = [Math.cos(a), 0, Math.sin(a)];
      const p0 = add(scale(out, rAt(y) * 0.85), UP, y), tip = add(p0, norm(add(out, UP, 0.7 + sr.range(-0.2, 0.3))), trunkR * sr.range(0.35, 0.6));
      tube(bark, [p0, tip], [trunkR * 0.2, trunkR * 0.1], 3, () => [y / T * 0.1, 0, 0, 0], () => 0.3 + 0.3 * y / T);
    }
  } else if (colony <= 0) {
    tube(bark, [[0, -0.01, 0], [0, 0.02 + st.trunk, 0], [0, 0.035 + st.trunk, 0]], [crownR * 1.6 + st.trunk * 0.06, crownR * 1.3 + st.trunk * 0.04, crownR * 0.7], 6, () => [0, 0, 0, 0], () => 0.3);
  }

  for (const f of fronds) {
    const occAlong = (s: number) => 0.32 + 0.68 * smooth(0, 0.65, s);
    // (a crozier is its coiled rachis alone at every detail)
    if (groups && !(f.young && st.trunk <= 0)) {
      frondCards(f, st, groups, groupRows, halfShare, bark, leaves, occAlong);
      continue;
    }
    // (a crozier stands clear of the crown: lit along its length, not shaded to near black at its foot)
    const cro = f.young && st.trunk <= 0;
    tube(bark, f.pts, f.rad, sides, (i) => [f.s[i], f.s[i], f.phase, 0], (i) => (cro ? 0.62 + 0.38 * f.s[i] : occAlong(f.s[i])));
    // A crozier's papery brown scales (paleae), thickest on the coil: small cards pressed to the rachis, turned all
    // round it (Page 1997; ostrich fern and bracken croziers are scaly, brown over green).
    // Many and small, a fine fringe of flecks up the stalk and thickest round the coil, standing a little off it, not a
    // few big blotches (fewer at lower detail, none below middle detail: from afar the coil's colour carries them).
    const nSc = d >= 1 ? 48 : d >= 0.45 ? 14 : 0;
    if (cro) for (let j = 0, sc = f.rng.fork('scales'); j < nSc; j++) {
      const s = lerp(0.08, 0.98, Math.sqrt(j / Math.max(1, nSc - 1))), a = at(f, s), n = rotate(faceAt(f, a.t), a.t, sc.range(0, 6.28));
      atlasDiamond(leaves, add(a.p, n, a.r * 0.85), norm(add(a.t, n, 0.7)), n, a.r * sc.range(0.6, 1.1), halfShare * 0.6, {
        ...atlasCell(sc.float(), sc.float()), tint: 16 + 32 * 31 + sc.float() * 0.98, occ: () => 0.75, wind: () => [s, s, f.phase, 0],
      });
    }
    const pr = f.rng.fork('pinnae');
    for (let i = 0; i < P; i++) {
      for (const sgn of [-1, 1]) {
        // (sub-opposite: the right pinna a little above the left)
        const q = clamp((i + 0.5 + (sgn > 0 ? 0.28 : 0)) / P, 0, 1);
        const s = st.stipe + (0.985 - st.stipe) * q;
        const rolled = f.unfurl < 1 ? smooth(f.unfurl - 0.12, f.unfurl + 0.03, s) : 0;
        // (a crozier's stalk is bare and its pinnae are rolled inside the coil, unseen: the coil is the fat rachis alone)
        if (f.young && st.trunk <= 0) continue;
        // (a bent-over blade's lowest pair is the longest and stands up off the rachis, so the frond reads as three
        // parts, bracken's: Page 1997)
        const low = i === 0 && tilt > 0.3 && !f.dead ? 1 : 0;
        const Lp = st.pinnaLength * f.length * pinnaProfile(q, st) * pr.range(0.9, 1.08) * (1 - 0.65 * rolled) * (1 + 0.3 * low);
        if (Lp < 0.002) continue;
        const a = at(f, s), face = faceAt(f, a.t);
        const ang = st.pinnaAngle * RAD * (1 - 0.22 * q) * lerp(1, 0.4, rolled);
        // Pinna direction: out to its side in the frond's plane, lifted a little off it, and turned in with the crozier.
        let dir = norm(add(scale(a.t, Math.cos(ang)), f.side, sgn * Math.sin(ang)));
        // (a dead frond's pinnae fold down and curl under)
        dir = norm(add(dir, face, 0.1 + pr.range(-0.06, 0.06) + 0.6 * rolled - (f.dead ? (sere ? 0.45 : 0.8) : 0) + 0.45 * low));
        const S = add(a.p, dir, a.r);
        let pf = norm(sub(face, scale(dir, dot(face, dir))), perpendicular(dir));
        // (`pinnaDroop`: each pinna turned about its own axis, so the frond is no single plane, its tip hanging)
        const pd0 = (st.pinnaDroop ?? 0) * (f.dead ? 2 : 1);
        // (a withered frond's pinnae all turn alike: a turn that alternated pinna by pinna banded the blade light and dark)
        if (pd0 > 0) pf = rotate(pf, dir, sgn * pd0 * (0.35 + (sere ? 0 : 0.25 * Math.sin(i * 2.3 + f.phase * 6))));
        const sideP = norm(cross(dir, pf));
        const { u0, v0, cell } = atlasCell(pr.float(), pr.float());
        const fert = fertile > 0 && q > 1 - fertile;
        const tint = pr.float() + (fert && !f.code ? 24 + 32 * 27 : f.code), phase = f.phase;
        const wind = (v: number): Wind => [s, Math.min(1, s + 0.12 * v), phase, v];
        const occ = (v: number) => occAlong(s) * (0.85 + 0.15 * v);
        // (pinnules per side, as many as the budget allows; too few to read as a divided pinna, and it stays whole)
        const m = Math.floor(Math.round(clamp(3 + 9 * pinnaProfile(q, st), 3, 12)) * pinnuleScale * (sere ? (f.dead ? deadShare : standShare)(pinnuleScale) : 1) + 1e-9);
        const divided = !fert && st.bipinnate > 0 && (i + 0.5) / P <= st.bipinnate && Lp > 0.015 && m >= 2;
        if (fert) {
          // A fertile pinna (`fertile`, the blade's top share: a royal fern's): contracted to a narrow, rust-brown
          // spike of sporangia, held up along the rachis.
          const fd = norm(add(dir, a.t, 0.8));
          atlasLeaf(leaves, pinnaRowsAt, Lp * 0.75, halfShare * 0.45, 0, (v) => add(S, fd, Lp * 0.75 * v), () => pf, () => sideP, { u0, v0, cell, tint, occ, wind });
          continue;
        }
        if (!divided) {
          // A once-pinnate pinna: one leaf, arching down a touch toward its tip.
          const sag = pr.range(0.04, 0.12);
          atlasLeaf(leaves, pinnaRowsAt, Lp, halfShare, fold ? fo.fold * 0.35 : 0,
            (v) => add(add(S, dir, Lp * v), pf, -sag * Lp * v * v), () => pf, () => sideP,
            { u0, v0, cell, tint, occ, wind });
          continue;
        }
        // A bipinnate pinna: a slender costa (the middle of a leaf picture, a thin green line) bearing pinnules.
        const cw = Math.max(0.0007, Lp * 0.012), sagP = pd0 * 0.35;
        // (the costa, bowed down toward its tip by `pinnaDroop`)
        const along = (c: number): V => (sagP ? add(add(S, dir, Lp * c), pf, -sagP * Lp * c * c) : add(S, dir, Lp * c));
        // (`wiry`: the costa is a dark wire in the stipe's colour, a maidenhair's, not a green line)
        if (st.wiry && d >= 0.6) tube(bark, [S, along(0.5), along(1)], [cw * 0.8, cw * 0.6, cw * 0.4], 3, (n) => [s, Math.min(1, s + 0.06 * n), phase, 0.3 * n], () => occAlong(s));
        else atlasLeaf(leaves, 2, Lp, Math.min(0.5, cw / Lp), 0, sagP ? along : (v) => add(S, dir, Lp * v), () => pf, () => sideP, { u0, v0, cell, tint, occ, wind });
        // (wiry: up to eight wedge-shaped fans a side, each nearly touching the next along the costa, a maidenhair's
        // pinnules: Page 1997)
        const mm = st.wiry ? Math.min(m, 8) : m;
        for (let j = 0; j < mm; j++) {
          for (const sg2 of [-1, 1]) {
            const c = clamp((j + 0.5 + (sg2 > 0 ? 0.3 : 0)) / mm, 0, 1) * 0.9 + 0.03;
            // (a withered frond's pinnules close a little and curl under, but stay full enough that its pinnae do not part
            // into light stripes against the dark between them)
            // (a standing withered frond's pinnules are shrivelled, curled in toward the costa: shorter and narrower, so its
            // pinnae stay slim combs with dark between them instead of closing into broad leaves)
            const shr = sere && !f.dead, pl = Lp * 0.34 * (1 - 0.72 * Math.pow(c, 1.15)) * pr.range(0.88, 1.1) * (sere ? (shr ? 1 : 1.25) : 1);
            const b2 = (sere ? 46 : 58 + (st.wiry ? 14 : 0) + pr.range(-6, 6)) * RAD;
            // (a bent-over blade's pinna twists along its costa, so its pinnules turn from the light toward the tip and the
            // pinna reads as a bowed, turning spray, not a flat card; a dry one's pinnules curl under)
            const pfc = tilt > 0 ? rotate(pf, dir, sgn * 0.7 * c * (st.pinnaDroop ?? 0)) : pf;
            let pd = norm(add(scale(dir, Math.cos(b2)), sideP, sg2 * Math.sin(b2)));
            // (a fallen withered frond's pinnules curl under further and are narrower: shrivelled, so its pinnae read as
            // combs and not as flat broad triangles)
            pd = norm(add(pd, pfc, sere ? (f.dead ? -0.4 : -0.2) : 0.08));
            const cell2 = atlasCell(pr.float(), pr.float());
            (st.wiry ? fanCard : atlasDiamond)(leaves, along(c), pd, pfc, st.wiry ? pl * 0.9 : pl, shr ? halfShare * 0.55 : sere ? halfShare * 0.72 : halfShare, {
              ...cell2, tint: f.code || fert ? Math.min(0.99, clamp(tint % 1 + pr.range(-0.08, 0.08) * (sere ? 0.25 : 1), 0, 1)) + Math.floor(tint) : clamp(tint + pr.range(-0.08, 0.08), 0, 1),
              occ: (v) => occ(c) * (0.9 + 0.1 * v),
              wind: (v) => [s, Math.min(1, s + 0.12 * c), phase, Math.min(1, 0.55 * c + 0.45 * v)],
            });
          }
        }
      }
    }
  }
  if (FF > 0) fertileFronds(st, FF, ffPairs, ffBeads, halfShare, crownR, d, rng.fork('fertileFronds'), bark, leaves);
  const parts = { bark: bark.build(), leaves: leaves.build() };
  // (dead fronds lie on the ground: nothing of them dips below it)
  if (deadN > 0) for (const m of [parts.bark, parts.leaves]) for (let i = 1; i < m.positions.length; i += 3) m.positions[i] = Math.max(m.positions[i], 0.004);
  return assemble(parts.leaves.indices.length ? parts : { bark: parts.bark });
}

/**
 * Separate fertile fronds (`fertileFronds`), as the cinnamon fern's (Osmundastrum cinnamomeum; C. N. Page, "The Ferns
 * of Britain and Ireland", 1997, for Osmunda; and W. H. Wagner, "Ferns of North America", Flora of North America
 * vol. 2, 1993): stiff, upright fronds in the middle of the vase, shorter than the sterile ones, with no green blade:
 * the pinnae contracted to short, crowded clusters of sporangia, cinnamon-brown, held up close along the rachis, so
 * the frond reads as a narrow brown plume. Each is a straight, barely leaning rachis (a tube in `bark`) and up its
 * top two-thirds `pairs` pairs of short pinnae, each `beads` small cards in the fertile brown (the royal fern's
 * fertile code), alternating either side of it, so it reads as a beaded spike. Its own random stream.
 */
function fertileFronds(st: FernStructure, n: number, pairs: number, beads: number, halfShare: number, crownR: number, d: number, rng: Random, bark: MeshBuilder, leaves: MeshBuilder) {
  for (let k = 0; k < n; k++) {
    const fr = rng.fork(`ff${k}`), az = k * GOLDEN + fr.range(-0.3, 0.3), h: V = [Math.cos(az), 0, Math.sin(az)], phase = fr.float();
    const L = st.frondLength * fr.range(0.78, 0.95), lean = fr.range(3, 11) * RAD, foot = add(scale(h, crownR * 1.5), UP, 0.015);
    const dir = norm(add(scale(UP, Math.cos(lean)), h, Math.sin(lean))), bow = fr.range(0.02, 0.06);
    // (the rachis: nine nodes, leaning out a touch more toward the tip)
    const pts: V[] = [], rad: number[] = [];
    for (let i = 0; i <= 8; i++) { const s = i / 8; pts.push(add(add(foot, dir, L * s), h, L * bow * s * s)); rad.push(Math.max(0.0015, L * 0.008) * (1 - 0.6 * s)); }
    tube(bark, pts, rad, d >= 0.45 ? 4 : 3, (i) => [i / 8, i / 8, phase, 0], (i) => 0.35 + 0.65 * (i / 8));
    const at = (s: number): [V, V] => { const x = s * 8, i = Math.min(7, Math.floor(x)), f = x - i; return [add(scale(pts[i], 1 - f), pts[i + 1], f), norm(sub(pts[i + 1], pts[i]))]; };
    const side: V = [-Math.sin(az), 0, Math.cos(az)], s0 = 0.33;
    for (let i = 0; i < pairs; i++) for (const sg of [-1, 1]) {
      const q = (i + 0.5 + (sg > 0 ? 0.3 : 0)) / pairs, s = s0 + (0.98 - s0) * q, [p, T] = at(s);
      // (longest a third of the way up the fertile part, short at its foot and tip)
      const Lp = st.pinnaLength * L * 0.6 * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.15 + 0.95 * q))) * fr.range(0.85, 1.1);
      const pd = norm(add(scale(T, Math.cos(34 * RAD)), rotate(side, T, fr.range(-0.5, 0.5)), sg * Math.sin(34 * RAD))), face = norm(cross(pd, T), h);
      for (let j = 0; j < beads; j++) {
        // (each bead a short card turned out from the pinna, alternately either side, overlapping the next)
        const c = (j + 0.3) / beads, bd = norm(add(pd, cross(pd, face), (j % 2 ? 0.55 : -0.55))), cell = atlasCell(fr.float(), fr.float());
        atlasDiamond(leaves, add(p, pd, Lp * c * 0.85), bd, face, Lp * (beads > 1 ? 0.55 : 0.95), Math.min(0.5, halfShare * 1.5), {
          ...cell, tint: fr.float() * 0.98 + 24 + 32 * 27, occ: (v) => 0.6 + 0.3 * v + 0.1 * q, wind: (v) => [s, s, phase, 0.3 * v],
        });
      }
    }
  }
}

/**
 * A frond at low detail: its stipe as a short three-sided tube, then `groups` cards along the leafy part, each a leaf
 * picture whose midrib lies on the rachis and whose halves reach the pinnae's tips on either side (pinna length,
 * angle and the crozier's roll as in growFern, without the per-pinna randomness). The picture is stretched across to
 * the card's edges, so its own outline narrows the frond toward both ends.
 */
function frondCards(f: Frond, st: FernStructure, groups: number, rows: number, halfShare: number, bark: MeshBuilder, leaves: MeshBuilder, occAlong: (s: number) => number) {
  // (the stipe: from the crown to just past the first pinnae)
  const k = Math.max(1, f.s.findIndex((x) => x >= st.stipe + 0.03));
  const stipe = [0, Math.floor(k / 2), k].filter((x, i, a) => i === 0 || x !== a[i - 1]);
  tube(bark, stipe.map((i) => f.pts[i]), stipe.map((i) => f.rad[i]), 3, (i) => [f.s[stipe[i]], f.s[stipe[i]], f.phase, 0], (i) => occAlong(f.s[stipe[i]]));
  const cr = f.rng.fork('cards');
  for (let g = 0; g < groups; g++) {
    const { u0, v0, cell } = atlasCell(cr.float(), cr.float());
    const tint = cr.float() + f.code, wave = st.simple ? st.wave ?? 0 : 0;
    const qa = g / groups, qb = (g + 1) / groups;
    // (each row: the rachis point and the two pinna tips at q)
    const row = Array.from({ length: rows }, (_, i) => {
      const q = lerp(qa, qb, i / (rows - 1)), s = st.stipe + (0.985 - st.stipe) * q;
      const rolled = f.unfurl < 1 ? smooth(f.unfurl - 0.12, f.unfurl + 0.03, s) : 0;
      const Lp = st.pinnaLength * f.length * pinnaProfile(q, st) * (1 - 0.65 * rolled);
      const a = at(f, s), face = faceAt(f, a.t);
      const ang = st.pinnaAngle * RAD * (1 - 0.22 * q) * lerp(1, 0.4, rolled);
      let tip = (sgn: number) => add(a.p, norm(add(add(scale(a.t, Math.cos(ang)), f.side, sgn * Math.sin(ang)), face, 0.1 + 0.6 * rolled)), a.r + Lp);
      // (`wave`: an undulating margin, a hart's-tongue's, the edges rising and falling out of step)
      if (wave > 0) { const flat = tip; tip = (sgn: number) => add(flat(sgn), face, wave * Lp * 0.5 * Math.sin(q * Math.PI * 13 + (sgn > 0 ? 0 : 2.1))); }
      return { s, face, pts: [tip(-1), a.p, tip(1)] };
    });
    strip(leaves, rows, 3, (i, j) => row[i].pts[j], (i) => row[i].face, (i, j) => ({
      u: u0 + cell * (0.5 + (j - 1) * halfShare), v: v0 + cell * (i / (rows - 1)),
      wind: [row[i].s, Math.min(1, row[i].s + (j === 1 ? 0 : 0.12)), f.phase, j === 1 ? 0 : 1],
      occ: occAlong(row[i].s) * (j === 1 ? 0.85 : 1), tint,
    }));
  }
}

/** A fan-shaped pinnule (a maidenhair's, ginkgo-like): a wedge from a point at the stalk to a broad top, three
 * triangles, its UVs one to one on its atlas cell as atlasDiamond's (the cell's width is the card's length). */
function fanCard(b: MeshBuilder, S: V, dir: V, face: V, length: number, _half: number, look: LeafLook) {
  const side = norm(cross(dir, face), perpendicular(dir)), n = norm(cross(side, dir)), f: V = dot(n, face) < 0 ? scale(n, -1) : n;
  const ids = ([[0.5, 0], [0.12, 0.5], [0.88, 0.5], [0.02, 1], [0.98, 1]] as const).map(([u, v]) => {
    const p = add(add(S, dir, length * v), side, length * (u - 0.5));
    const i = b.vertex(p[0], p[1], p[2], f[0], f[1], f[2], look.u0 + look.cell * u, look.v0 + look.cell * v, ...look.wind(v));
    b.setOcclusion(i, look.occ(v)); b.setTint(i, look.tint);
    return i;
  });
  b.triangleFacing(ids[0], ids[2], ids[1], f); b.triangleFacing(ids[1], ids[2], ids[4], f); b.triangleFacing(ids[1], ids[4], ids[3], f);
}
