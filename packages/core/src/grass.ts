// Grass: a patch of curved blades, one merged mesh (the `blades` part, one draw call).
//
// Blades: Klemens Jahrmann and Michael Wimmer, "Responsive Real-Time Grass Rendering for General 3D Scenes", I3D 2017.
// Each blade is a quadratic Bézier curve from its root v0 through a control point v1 to its tip v2, with a width that
// tapers to the tip and a facing direction. As in the paper, v1 sits above the root at a height that falls as the
// tip leans out (v1 = v0 + up·h·max(1 − l/h, 0.05·max(l/h, 1)), l the tip's horizontal reach), and v1 and v2 are then
// scaled about the root so the curve's length stays the blade's height (the paper's length correction, from
// Gravesen's estimate of a Bézier curve's length: L = (2·L0 + L1)/3 for a quadratic, L0 the chord, L1 the control
// polygon). The paper tessellates blades on the GPU; here each is built once as real triangles: 3 to 5 segments,
// two vertices per row and one at the tip (5 to 9 triangles), with the normals tipped toward the midrib on either
// side, a shallow fold along it.
//
// Placement: a jittered grid (Robert L. Cook, "Stochastic Sampling in Computer Graphics", ACM TOG 1986), thinned by
// a density that is full in the middle and falls off to a soft, irregular edge (a few low sine waves round the
// rim), then drawn toward clump centres (another jittered grid, coarser), so blades stand in tufts that lean out
// from their centre and sway together. Written here from those descriptions; nothing is copied.
//
// Wind (see docs/RECIPE.md): x and y are the place along the blade, 0 at the root and 1 at the tip, so roots stay
// planted; z is the clump's phase; w the flutter, rising toward the tip. Tint: one random 0..1 per blade; dry
// blades take 0.86..1 and green ones 0..0.8, so a shader that turns high tint toward straw shows them dry; a seed
// head's spikelets take the band between, 0.8..0.85.
import { assemble, MeshBuilder, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { GrassStructure } from './recipe';
import { leafTrianglesAt } from './tree';
import { add, clamp, cross, dot, GOLDEN, lerp, norm, perpendicular, RAD, rotate, scale, smooth, sub, UP, type V, len } from './kit';

/** The most triangles a patch may have (the gate allows 40,000 for grass). */
const TRIANGLE_CAP = 38000;
/** Triangles in one seed head: the stalk (6 segments) and its spikelets (2 crossed diamonds each). */
const SPIKELETS = 8;

/** A cheap integer hash to 0..1, for clump properties by grid cell (no stream to fork per cell). */
function hash01(i: number, j: number, k: number, seed: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul((k + seed) | 0, 0x9e3779b1);
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** One blade's curve: its three Bézier points. */
interface Curve { v0: V; v1: V; v2: V }
const bez = (c: Curve, t: number): V => {
  const a = (1 - t) * (1 - t), b = 2 * t * (1 - t), d = t * t;
  return [a * c.v0[0] + b * c.v1[0] + d * c.v2[0], a * c.v0[1] + b * c.v1[1] + d * c.v2[1], a * c.v0[2] + b * c.v1[2] + d * c.v2[2]];
};
const bezTangent = (c: Curve, t: number): V => norm(add(scale(sub(c.v1, c.v0), 2 * (1 - t)), sub(c.v2, c.v1), 2 * t));

/** Jahrmann and Wimmer's blade: root, height, lean direction (unit, level), tip angle from upright, and curl. */
function bladeCurve(root: V, h: number, dir: V, tilt: number, curl: number): Curve {
  const a = Math.min(tilt, 85 * RAD);
  const reach = Math.sin(a) * (1 + curl * 0.35), rise = Math.max(0.05, Math.cos(a) - curl * 0.6);
  let v2 = add(add(root, dir, h * reach), UP, h * rise);
  const l = Math.hypot(v2[0] - root[0], v2[2] - root[2]);
  // (v1 above the root, lower as the tip leans out; a curling blade arches higher before it falls over)
  let v1 = add(add(root, UP, h * (Math.max(1 - l / h, 0.05 * Math.max(l / h, 1)) + curl * 0.3)), dir, h * 0.08 * curl);
  // Length correction: scale the control polygon so the curve is h long.
  const L0 = len(sub(v2, root)), L1 = len(sub(v1, root)) + len(sub(v2, v1));
  const r = h / ((2 * L0 + L1) / 3);
  const v1c = add(root, sub(v1, root), r);
  v2 = add(v1c, sub(v2, v1), r);
  v1 = v1c;
  return { v0: root, v1, v2 };
}

/** (`v0`, T-1005: where along the blade's root-to-tip colour its foot starts, so a leaf high on a stalk is not given
 * the dark, shaded foot of a blade standing in its tuft) */
interface BladeLook { width: number; phase: number; tint: number; flutter: number; occBase: number; w0?: number; w1?: number; wx?: number; broad?: boolean; v0?: number }

/** Builds one blade on its curve: `segs` rows of two vertices and a tip vertex. */
function blade(b: MeshBuilder, c: Curve, side0: V, segs: number, look: BladeLook) {
  const start = b.vertexCount;
  const fold = 0.38;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, p = bez(c, t), T = bezTangent(c, t);
    // (the width direction kept at right angles to the curve; the face normal from it, turned to the blade's back
    // at the root and the sky at the tip as the blade bends over)
    // (at the root the width stays level, so the blade's foot sits flat on the ground)
    const side = i === 0 ? side0 : norm(sub(side0, scale(T, dot(side0, T))), side0);
    const n = norm(cross(T, side));
    const occ = lerp(look.occBase, 1, Math.pow(t, 0.7));
    // (w0..w1: the bend weight along a leaf set partway up a stalk, so it moves with the stalk where it joins it;
    // wx scales it down, 0 for a moss shoot that does not sway)
    const wb = (look.w0 ?? 0) + ((look.w1 ?? 1) - (look.w0 ?? 0)) * t, wx = wb * (look.wx ?? 1);
    const wy = t, ww = Math.min(1, Math.pow(t, 1.4) * look.flutter) * (look.wx ?? 1);
    if (i === segs) {
      const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0.5, 1, wx, wy, look.phase, ww);
      b.setOcclusion(v, occ); b.setTint(v, look.tint);
      continue;
    }
    // (`broad`: a cereal's leaf, narrowed at its foot where it leaves the sheath, widest a third of the way along)
    const half = 0.5 * look.width * Math.pow(Math.max(0, 1 - Math.pow(t, 2.2)), 0.6) * (look.broad ? 0.45 + 0.55 * smooth(0, 0.3, t) : 1);
    for (const s of [-1, 1]) {
      const q = add(p, side, s * half), nn = norm(add(n, side, -s * fold));
      const v = b.vertex(q[0], q[1], q[2], nn[0], nn[1], nn[2], s < 0 ? 0 : 1, look.v0 ? lerp(look.v0, 1, t) : t, wx, wy, look.phase, ww);
      b.setOcclusion(v, occ); b.setTint(v, look.tint);
    }
  }
  const L = (i: number) => start + i * 2, R = (i: number) => start + i * 2 + 1, tip = start + segs * 2;
  for (let i = 0; i < segs - 1; i++) {
    const n = bladeNormal(b, L(i), R(i + 1));
    b.triangleFacing(L(i), R(i), R(i + 1), n);
    b.triangleFacing(L(i), R(i + 1), L(i + 1), n);
  }
  b.triangleFacing(L(segs - 1), R(segs - 1), tip, bladeNormal(b, L(segs - 1), tip));
}
/** The mean of two vertices' normals (the side the triangles between them face). */
function bladeNormal(b: MeshBuilder, i: number, j: number): V {
  const a = b.normalOf(i), c = b.normalOf(j);
  return norm(add(a, c));
}

/** How a seed head is built: stalk segments, spikelets, and whether each is two crossed diamonds or one. */
interface HeadPlan { segs: number; spikelets: number; crossed: boolean }
const FULL_HEAD: HeadPlan = { segs: 6, spikelets: SPIKELETS, crossed: true };

/** A flowering stalk with a loose panicle of spikelets at its top (seed heads, as on fescues and meadow grasses).
 * With fewer or single spikelets (lower detail) each is larger, so the head keeps its size and weight. */
/** `spike` 0..1 draws the panicle in to a dense spike (more spikelets, close along the stalk, an ear as on wheat or a
 * cattail's head; ripening to straw) and `size` scales the spikelets (a plume, a cattail). */
/** `plume` 0..1 arches the stalk out and over (a curl of the same Bézier blade) and hangs the head from the bend, its
 * spikelets along the last half of the stalk following its curve down: fountain grass's bottlebrush, feather grass,
 * a barley ear nodding (the inflorescence forms of C. E. Hubbard, "Grasses", 1954). */
function seedHead(b: MeshBuilder, root: V, h: number, dir: V, rng: Random, phase: number, tint: number, plan: HeadPlan, spike: number, size: number, plume: number, more: HeadMore = PANICLE) {
  if (more.form !== 'panicle' || more.culmLeaves) return otherHead(b, root, h, dir, rng, phase, tint, plan, spike, size, plume, more);
  const c = bladeCurve(root, h, dir, rng.range(4, 16) * RAD * (1 - 0.6 * spike) + plume * 0.7, rng.range(0.05, 0.25) * (1 - spike) + plume * 0.4);
  const side = norm(cross(UP, dir), [1, 0, 0]);
  blade(b, c, side, plan.segs, { width: Math.max(0.0012, h * 0.0035), phase, tint, flutter: 0.6, occBase: 0.3 });
  const n = Math.round(plan.spikelets * (1 + 2 * spike)), grow = plan === FULL_HEAD ? 1 : Math.sqrt((SPIKELETS * 2) / (plan.spikelets * (plan.crossed ? 2 : 1)));
  const sl = (0.012 + 0.025 * Math.min(1, h)) * grow * size, t0 = lerp(0.7 + (0.18 * spike) / size, 0.5, plume);
  let turn = rng.range(0, Math.PI * 2);
  for (let k = 0; k < n; k++) {
    const t = lerp(t0, 0.99, k / Math.max(1, n - 1));
    // (the curve's tip turns over, so a spike's axis is drawn back up toward the sky)
    const p = bez(c, t), T0 = bezTangent(c, t), T = spike ? norm(add(T0, UP, 2 * spike * (1 - plume))) : T0;
    turn += GOLDEN;
    const out = norm(rotate(perpendicular(T), T, turn));
    // (spikelets angle out from the stalk and hang a little: the lower ones on longer, laxer branches)
    const sq = 1 - 0.8 * spike;
    let d = norm(add(scale(T, Math.cos(rng.range(25, 50) * RAD * sq)), out, Math.sin(rng.range(25, 50) * RAD * sq)));
    d = norm(add(d, [0, -1, 0], rng.range(0.2, 0.6) * (1 - spike) + plume * 0.6));
    const l = sl * lerp(1, 0.6 + 0.4 * spike, (t - t0) / 0.3) * rng.range(0.8, 1.15);
    const base = add(p, d, l * 0.15), tipP = add(base, d, l), mid = add(base, d, l * 0.45);
    const across = norm(cross(d, out), perpendicular(d));
    for (const ax of plan.crossed ? [across, norm(cross(d, across))] : [across]) {
      const nrm = norm(cross(d, ax));
      const wB = b.vertex(base[0], base[1], base[2], nrm[0], nrm[1], nrm[2], 0.5, t, t, t, phase, 0.8);
      const wL = add(mid, ax, -l * 0.075), wR = add(mid, ax, l * 0.075);
      const iL = b.vertex(wL[0], wL[1], wL[2], nrm[0], nrm[1], nrm[2], 0, t, t, t, phase, 1);
      const iR = b.vertex(wR[0], wR[1], wR[2], nrm[0], nrm[1], nrm[2], 1, t, t, t, phase, 1);
      const iT = b.vertex(tipP[0], tipP[1], tipP[2], nrm[0], nrm[1], nrm[2], 0.5, 1, t, t, phase, 1);
      // (a spikelet's tint lies in 0.8..0.85, the band no blade takes (green 0..0.8, dry 0.86..1), so the shader can
      // tell the seed head from the blades)
      for (const v of [wB, iL, iR, iT]) { b.setTint(v, 0.8 + 0.05 * ((tint * 7.3) % 1)); b.setOcclusion(v, 0.95); }
      b.triangleFacing(wB, iR, iT, nrm);
      b.triangleFacing(wB, iT, iL, nrm);
    }
  }
}

/** The seed head's form and the leaves up its stalk (GrassStructure: head, awns, culmLeaves). */
interface HeadMore { form: GrassStructure['head']; awns: number; culmLeaves: number; sweep: number; locket?: number; silk?: number; velvet?: number; archLeaf?: number; clusterHead?: number }
const PANICLE: HeadMore = { form: 'panicle', awns: 0, culmLeaves: 0, sweep: 0 };
/** Spikelets in an ear, two grains to each (the two ranks of a wheat or barley ear seen from the side read as four
 * rows of grain), and the fine hairs in a feathery plume, at a head plan. */
const earSpikelets = (plan: HeadPlan) => Math.round(plan.spikelets * 1.75);
const plumeHairs = (plan: HeadPlan, size: number) => Math.round(clamp(70 * size, 40, 300) * plan.spikelets / SPIKELETS);
/** An ear with awns under 0.5 is a bread wheat's (see otherHead), its spikelets in each of two ranks at a head plan. */
const wheatEar = (m: HeadMore) => m.form === 'ear' && m.awns < 0.5;
const wheatRank = (plan: HeadPlan) => Math.round(plan.spikelets * 1.5);
/** A short-awned wheat ear's bristles: one to each spikelet above the ear's lowest third, only near enough to see them. */
const wheatAwns = (plan: HeadPlan, more: HeadMore) => { const m2 = 2 * wheatRank(plan); return more.awns > 0 && plan.crossed ? m2 - Math.round(m2 / 3) : 0; };
const culmSegs = (plan: HeadPlan) => Math.max(1, Math.min(3, plan.segs - 3));
/** A club's sides round and its rings along (see otherHead). */
const clubSides = (plan: HeadPlan) => (plan.crossed ? 8 : 5), clubRings = (plan: HeadPlan) => Math.max(2, plan.segs);
/** T-1005, `velvet`: a cattail's round head (10 or 6 sides, at least 4 rings at every detail), its round stalk and
 * the thin spike above it, in triangles. */
const velvetCost = (p: HeadPlan) => 2 * (p.crossed ? 10 : 6) * Math.max(4, p.segs) + 2 * stalkSides(p) * stalkRings(p) + 2 * 4 * 2;
/** T-1008, `clusterHead`: a club-rush's spikelets (7, or 5, then 3 under detail 0.45 and 2 under 0.15), each a closed round spindle
 * of 5 sides and 3 rings (2 under 0.45), on a round stem of at least 5 sides and 3, 2 or 1 rings running on above them
 * as the bract, in triangles. */
const clusterSpk = (p: HeadPlan) => (p.segs >= 6 ? 7 : p.crossed ? 5 : p.segs >= 2 ? 3 : 2), clusterRings = (p: HeadPlan) => (p.segs >= 6 ? 3 : p.crossed ? 2 : 1), clusterStem = (p: HeadPlan) => (p.crossed ? 6 : 5);
const spkRings = (p: HeadPlan) => (p.crossed ? 3 : 2), clusterCost = (p: HeadPlan) => clusterSpk(p) * 2 * 5 * spkRings(p) + 2 * clusterStem(p) * clusterRings(p);
/** T-1005, T-1013, `silk`: a reed panicle's branches, each a feather of `barbs` hairs of one triangle, by head plan. */
const silkBranches = (p: HeadPlan) => (p.segs >= 6 ? 22 : p.segs >= 3 ? 16 : p.segs >= 2 ? 10 : 7), barbs = (p: HeadPlan) => (p.segs >= 6 ? 9 : p.segs >= 3 ? 7 : 3);
/** The triangles of one seed head at a plan (the stalk, its head, the leaves up it), exactly as built. */
function headCost(plan: HeadPlan, spike: number, size: number, more: HeadMore): number {
  const stalk = 2 * plan.segs - 1, leaves = more.culmLeaves * (2 * culmSegs(plan) - 1);
  if (wheatEar(more)) return stalk + leaves + wheatRank(plan) * 2 * (plan.crossed ? 4 : 2) + wheatAwns(plan, more);
  if (more.form === 'ear') return stalk + leaves + earSpikelets(plan) * 2 * ((plan.crossed ? 4 : 2) + (more.awns > 0 ? 1 : 0));
  if (more.form === 'feathery' && more.silk) return stalk + leaves + silkBranches(plan) * barbs(plan);
  if (more.form === 'feathery') return stalk + leaves + plumeHairs(plan, size);
  if (more.form === 'club' && more.clusterHead) return leaves + clusterCost(plan);
  if (more.form === 'club' && more.velvet) return leaves + velvetCost(plan);
  if (more.form === 'club') return stalk + leaves + 2 * clubSides(plan) * clubRings(plan);
  if (CROP_HEADS.includes(more.form)) return cropCost(plan, more);
  return stalk + leaves + Math.round(plan.spikelets * (1 + 2 * spike)) * (plan.crossed ? 4 : 2);
}

/** A seed head of another form, or any head with leaves up its stalk.
 * - `ear`: a cereal's spike (C. E. Hubbard, "Grasses", 1954; A. Arber, "The Gramineae", 1934): spikelets set
 *   alternately in two ranks on the rachis, each of two plump grains splayed apart, so the ear has four rows of grain
 *   and volume from every side (each grain two crossed diamonds); `awns` gives each grain a fine bristle along the
 *   ear, as long as that share of the ear (barley's long beard, a bearded wheat's shorter one).
 * - `feathery`: a silky plume (pampas, fountain grass, feather grass, reed): many fine hairs in tufts all round the
 *   rachis, the tufts spiralled by the golden angle, longest a third of the way up so the plume is a soft spindle,
 *   angled out more the looser the head (`spike` 0) and hanging with `plume`; each hair a narrow triangle turned its
 *   own way, darker at its foot (occlusion), so the plume has a dense, shaded core and a pale, soft outline.
 * - `culmLeaves`: leaves up the flowering stalk (a reed's cane, a cereal's straw), alternate, two-ranked, shorter
 *   toward the top, each arching out from its node and bending with the stalk there. */
function otherHead(b: MeshBuilder, root: V, h: number, dir: V, rng: Random, phase: number, tint: number, plan: HeadPlan, spike: number, size: number, plume: number, more: HeadMore) {
  if (CROP_HEADS.includes(more.form)) return cropHead(b, root, h, dir, rng, phase, tint, plan, size, plume, more);
  let c =bladeCurve(root, h, dir, rng.range(4, 16) * RAD * (1 - 0.6 * spike) + plume * 0.7, rng.range(0.05, 0.25) * (1 - spike) + plume * 0.4);
  // (a wheat straw is stiff: straight along the blade's lean to under the ear, bowing over a little at its top)
  const Le = 0.09 * size;
  // (a feather grass's flowering stalk, with `sweep`: up steeply out of the tuft, then arching over, its tip out and
  // down, so the awns hang from a fountain)
  if (more.sweep && more.form === 'feathery') { const rf = 0.45 + Math.hypot(c.v2[0] - root[0], c.v2[2] - root[2]) / h * 0.3; c = { v0: root, v1: add(add(root, UP, h * 0.95), dir, h * 0.1), v2: add(add(root, UP, h * (1 - rf) * 1.1), dir, h * rf) }; }
  const club = more.form === 'club';
  if (wheatEar(more) || club) { const top = add(root, norm(sub(c.v2, root)), club ? h : h - Le); c = { v0: root, v1: add(root, UP, (top[1] - root[1]) * 0.35), v2: top }; }
  const side = norm(cross(UP, dir), [1, 0, 0]);
  // (T-889: a wheat straw and its ear take no flick: the shader's flick is phased by each vertex's place, so on a slim
  // ear it rippled the grains into a wavy flame; straw and ear sway together, rigid, on the tuft's lean alone)
  const rigid = wheatEar(more), cluster = club && (more.clusterHead ?? 0) > 0, velvet = club && !cluster && (more.velvet ?? 0) > 0;
  if (!velvet && !cluster) blade(b, c, side, plan.segs, { width: Math.max(0.0012, h * 0.0035), phase, tint, flutter: rigid ? 0 : 0.6, occBase: 0.3 });
  const htint = () => 0.8 + 0.05 * rng.float();
  // (one flat piece of the head: a diamond or a triangle from `base` along `d`, `w` across along `ax`; its u is 2..3,
  // which tells the shader it is a grain or hair, shaded from a dark foot to a pale, glowing tip)
  const piece = (base: V, d: V, l: number, w: number, ax: V, t: number, occ0: number, diamond: boolean, tn: number, fw?: number) => {
    const nrm = norm(cross(d, ax));
    const mid = add(base, d, l * 0.45), tip = add(base, d, l);
    const B = diamond ? base : add(base, ax, -w), R0 = diamond ? add(mid, ax, w) : add(base, ax, w);
    const iB = b.vertex(B[0], B[1], B[2], nrm[0], nrm[1], nrm[2], diamond ? 2.5 : 2, 0, t, t, phase, fw ?? 0.8);
    const iR = b.vertex(R0[0], R0[1], R0[2], nrm[0], nrm[1], nrm[2], 3, diamond ? 0.45 : 0, t, t, phase, fw ?? 1);
    const iT = b.vertex(tip[0], tip[1], tip[2], nrm[0], nrm[1], nrm[2], 2.5, 1, t, t, phase, fw ?? 1);
    const ids = [iB, iR, iT];
    if (diamond) {
      const L0 = add(mid, ax, -w), iL = b.vertex(L0[0], L0[1], L0[2], nrm[0], nrm[1], nrm[2], 2, 0.45, t, t, phase, fw ?? 1);
      ids.push(iL);
      b.triangleFacing(iB, iR, iT, nrm); b.triangleFacing(iB, iT, iL, nrm);
    } else b.triangleFacing(iB, iR, iT, nrm);
    for (const v of ids) { b.setTint(v, tn); b.setOcclusion(v, v === iT ? 1 : occ0); }
  };
  const grow = Math.sqrt(SPIKELETS / plan.spikelets);
  if (wheatEar(more)) {
    // A bread wheat's ear (Triticum aestivum; Hubbard 1954, Arber 1934): a slim, straight spindle about 9 cm ×
    // `spikeletSize` long and a seventh of that wide, carried on the tip of the straw along its last direction. Its
    // spikelets sit alternately on the two sides of the flat rachis, two ranks of `wheatRank` each, every one a plump
    // pointed piece angled 22° off the axis and two spacings long, so they overlap in a tidy plait (the herringbone
    // seen on the ear's face); a second piece across each gives the ear its depth seen edge on. Longest in the middle,
    // shorter at the foot and the tip, so the outline is a spindle. Beardless or short-awned (awns under 0.5). The ear
    // is rigid: it takes the straw's sway and no flick, so it moves whole instead of crumpling.
    // (T-889: slimmer than it was, its spikelets 16 degrees off the axis, not 22, and narrow, so the ear is a spike a
    // ninth as wide as long and not a pale blob; with `plume` it nods, its axis bowing over the straw's lean toward the
    // tip, an ear ripening heavy: Hubbard 1954)
    const m = wheatRank(plan), E0 = c.v2, A0 = bezTangent(c, 1), lean = norm([A0[0], 0, A0[2]], dir), nod = 2.5 * plume;
    const R0 = rotate(perpendicular(A0), A0, rng.range(0, Math.PI)), sp = 16 * RAD, awned = wheatAwns(plan, more) > 0;
    for (let k = 0; k < 2 * m; k++) {
      const s = (k + 0.5) / (2 * m), sg = k % 2 ? 1 : -1;
      const g = Le * 0.16 * (0.62 + 0.38 * Math.sin(Math.PI * (0.12 + 0.88 * s))) * Math.sqrt(12 / m) ** 0.5;
      const A = norm(add(A0, lean, nod * s)), R = norm(sub(R0, scale(A, dot(R0, A))), perpendicular(A)), N = norm(cross(A, R));
      const d = norm(add(scale(A, Math.cos(sp)), R, sg * Math.sin(sp))), tn = htint();
      const base = add(add(E0, A0, Le * 0.85 * s), lean, Le * 0.85 * nod * s * s * 0.5);
      const face = norm(cross(N, d));
      piece(base, d, g, g * 0.17, face, 1, 0.5, true, tn, 0);
      if (plan.crossed) piece(add(base, R, sg * g * 0.08), d, g * 0.95, g * 0.15, N, 1, 0.5, true, tn, 0);
      // (`awns` under 0.5: an awnletted wheat's beard, one straight, hair-thin bristle from each spikelet above the
      // ear's lowest third, a little off the axis to its own side, `awns` of the ear long: sparse lines, not a haze)
      if (awned && k >= Math.round((2 * m) / 3)) {
        const ad = norm(add(scale(A, Math.cos(9 * RAD)), R, sg * Math.sin(9 * RAD)));
        piece(add(base, d, g * 0.85), ad, more.awns * Le * (0.75 + 0.25 * s) * (0.85 + 0.15 * ((k * 5) % 3)), 0.00025, face, 1, 0.8, false, tn, 0);
      }
    }
  } else if (more.form === 'ear') {
    // (the ear about 8 cm at spikeletSize 1, upright on its straw unless the stalk nods with `plume`)
    const n = earSpikelets(plan), earLen = Math.min(0.45 * h, 0.08 * size), t0 = 0.99 - earLen / h;
    // (grains shingled two and a bit spacings long, so they overlap in a braid; a coarser ear's fewer grains are
    // plumper, not longer, so it keeps its narrow outline)
    // (a beardless or short-awned ear, bread wheat's, is plumper and its grains splay wider, a clear herringbone; a
    // long-bearded one, barley's, stays slim with its grains pressed to the rachis: Hubbard 1954)
    const bare = clamp(1 - more.awns, 0, 1), splay = (18 + 4 * bare) * RAD;
    const gl = Math.min(earLen * 0.26, (2.3 * earLen) / n) * (1 - 0.3 * bare), wk = Math.min(1.8, Math.sqrt(earSpikelets(FULL_HEAD) / n)) * (1 + 0.3 * bare), rank = rng.range(0, Math.PI);
    for (let k = 0; k < n; k++) {
      const t = lerp(t0, 0.985, k / Math.max(1, n - 1)), p = bez(c, t), T0 = bezTangent(c, t);
      const T = norm(add(T0, UP, 2 * spike * (1 - plume)));
      const out0 = rotate(perpendicular(T), T, rank + (k % 2) * Math.PI);
      // (spikelets shrink toward the ear's tip and a little at its foot)
      const s = (t - t0) / (0.99 - t0), g = gl * (0.75 + 0.35 * Math.sin(Math.PI * (0.25 + 0.6 * s)));
      for (const sgn of [-1, 1]) {
        const out = norm(rotate(out0, T, sgn * 0.5));
        const d = norm(add(scale(T, Math.cos(splay)), out, Math.sin(splay) * rng.range(0.85, 1.15)));
        const base = add(p, out, earLen * 0.012), across = norm(cross(d, out), perpendicular(d)), tn = htint();
        for (const ax of plan.crossed ? [across, norm(cross(d, across))] : [across]) piece(base, d, g, g * 0.24 * wk, ax, t, 0.55, true, tn);
        if (more.awns > 0) {
          // (the awn: from the grain's tip up along the ear, fanning out more toward its top, a hair of a triangle)
          const ad = norm(add(scale(T, 1.8), out, 0.12 + 0.25 * s)), tip = add(base, d, g * 0.95);
          piece(tip, ad, more.awns * earLen * rng.range(0.8, 1.1) * (0.7 + 0.3 * s), 0.0007 * grow, across, t, 0.95, false, tn);
        }
      }
    }
  } else if (cluster) {
    // T-1008, `clusterHead`: a common club-rush as it stands (Schoenoplectus lacustris; Stace, "New Flora of the
    // British Isles", 2010; Sell and Murrell, "Flora of Great Britain and Ireland" 5, 1996): a leafless, round, green
    // stem about 1.2 cm thick at its foot, tapering, that runs on straight past the flowers as their bract, so the
    // head stands to one side of the stem some 6 cm × `spikeletSize` / 0.6 below its tip; the head a tight cluster of
    // ovoid, red-brown spikelets about 1.2 cm × `spikeletSize` / 0.6 long on very short rays, splayed up and out
    // round the stem by the golden angle (Vogel, "A better way to construct the sunflower head", 1979). Stem and
    // spikelets are generalized cylinders (Bloomenthal, "Modeling the mighty maple", SIGGRAPH 1985: `rod`) with smooth
    // radial normals, every one closed; each spikelet's foot sits inside the stem, so nothing floats. All of it is
    // rigid (flutter 0): the grass shader's tip flick is phased by each vertex's own place, so on a small solid it
    // crumpled the old `club` head into a folded card some 20 cm across in the ground's wind (T-1008). With fewer
    // spikelets (lower detail) each is larger, so the cluster keeps its size.
    const k6 = more.clusterHead! * size / 0.6, Lb = Math.min(0.3 * h, 0.06 * k6), t1 = 1 - Lb / h, ns = clusterSpk(plan);
    const Ls = 0.012 * k6 * Math.sqrt(7 / ns), Rs = Ls * 0.3, tn = htint(), rs = clusterRings(plan);
    const on = (t: number): [V, V] => [bez(c, t), bezTangent(c, t)];
    // (the stem 1.2 cm thick at its foot, still 6 mm under the head; at lower detail, seen from further off, half as
    // thick again, so it holds about a pixel at 10 m and the head is never seen without it)
    const sr = plan.crossed ? 0.006 : 0.009;
    rod(b, on, (s) => sr * (1 - 0.5 * s * s), clusterStem(plan), rs,
      { u: 0.5, tint: Math.min(0.79, tint * 0.8), v: (s) => 0.3 + 0.7 * s, occ: (s) => lerp(0.45, 0.95, s), wind: (s) => [s, 0], phase });
    const [P, T] = on(t1), e1 = perpendicular(T), turn = rng.range(0, Math.PI * 2);
    for (let k = 0; k < ns; k++) {
      // (up the axis a little in turn, splayed 25 to 55 degrees off it, so the cluster is a rounded knot, not a ring)
      const a = turn + k * GOLDEN, out = rotate(e1, T, a), sp = (25 + 30 * ((k * 0.618) % 1)) * RAD;
      const d = norm(add(scale(T, Math.cos(sp)), out, Math.sin(sp))), foot = add(P, T, (k / ns - 0.5) * Ls * 0.6), l = Ls * rng.range(0.85, 1.15);
      rod(b, (s) => [add(foot, d, l * s), d], (s) => Rs * Math.sin(Math.PI * s) ** 0.6, 5, spkRings(plan),
        { u: 2.5, tint: tn, v: () => 0.8, occ: (s) => 0.55 + 0.2 * s, wind: () => [t1, 0], phase });
    }
  } else if (velvet) {
    // T-1005, `velvet`: a cattail as it stands (Typha latifolia; Stace 2010; Grace and Harrison, "The biology of
    // Canadian weeds: Typha latifolia, Typha angustifolia and Typha x glauca", Can. J. Plant Sci., 1986): a stout,
    // round, unbranched stalk about 1 cm thick, the female spike on it a brown, velvety cylinder 7.5 cm × `spikeletSize`
    // long and about 2.5 cm thick at 2.4 (a fourteenth of its length in radius), round in section at every detail, its
    // ends domed; the spent male spike above it a thin, paler spike 0.6 of its length. All three generalized cylinders
    // (Bloomenthal 1985, as `rod`) with smooth, radial normals; they sway with the stalk and never flutter, and the head
    // is lit as a solid (occlusion 0.6..0.75, in its plain colour) rather than glowing through like a tuft.
    const Lc = 0.075 * size, t1 = 1 - (0.6 * Lc) / h, th = Lc / h, R = Lc / 14, tn = htint(), S = plan.crossed ? 10 : 6, n = Math.max(4, plan.segs);
    const on = (t: number): [V, V] => [bez(c, t), bezTangent(c, t)];
    rod(b, (s) => on(s * (t1 - 0.02)), (s) => 0.005 * (1 - 0.3 * s), stalkSides(plan), stalkRings(plan),
      { u: 0.5, tint: Math.min(0.79, tint * 0.8), v: (s) => 0.3 + 0.7 * s, occ: (s) => lerp(0.45, 0.95, s), wind: (s) => [s * t1, 0], phase });
    // (the head: rings spaced by a cosine, so its domed ends have rings of their own at every detail)
    const at = (s: number) => t1 - th * (1 + Math.cos(Math.PI * s)) / 2;
    rod(b, (s) => on(at(s)), (s) => R * Math.sin(Math.PI * s) ** 0.25, S, n,
      { u: 2.5, tint: tn, v: () => 0.8, occ: (s) => 0.6 + 0.15 * Math.sin(Math.PI * s), wind: (s) => [at(s), 0], phase });
    rod(b, (s) => on(lerp(t1 - 0.01, 1, s)), (s) => 0.0028 * (1 - 0.75 * s), 4, 2,
      { u: 2.5, tint: tn, v: () => 1, occ: () => 0.9, wind: (s) => [lerp(t1, 1, s), 0], phase });
  } else if (club) {
    // A cattail's head (Typha latifolia; Stace, "New Flora of the British Isles", 2010): the female spike, a dense,
    // smooth, dark brown cylinder 7.5 cm × `spikeletSize` long and a seventh as wide, closed round the stalk, whose
    // bare tip (the spent male spike) runs on above it for 0.4 of its length. A generalized cylinder (J. Bloomenthal,
    // "Modeling the mighty maple", SIGGRAPH 1985) of `clubSides` round at `clubRings` rows spaced by a cosine, its
    // radius sin^0.25 along it, so the ends are blunt and closed. Its u 2.5 and tint in the head's band take the plain
    // straw colour in the shader, and occlusion 0.1 lets no light through it: a solid, not a glowing tuft.
    const Lc = 0.075 * size, S = clubSides(plan), n = clubRings(plan), t1 = 1 - (0.4 * Lc) / h, tn = htint(), v0 = b.vertexCount;
    for (let i = 0; i <= n; i++) {
      const u = i / n, t = t1 - (Lc / h) * (1 + Math.cos(Math.PI * u)) / 2, p = bez(c, t), T = bezTangent(c, t), e1 = perpendicular(T), e2 = cross(T, e1);
      for (let j = 0; j < S; j++) {
        const a = (j * 2 * Math.PI) / S, nr = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), q = add(p, nr, (Lc / 7) * Math.sin(Math.PI * u) ** 0.25);
        const v = b.vertex(q[0], q[1], q[2], nr[0], nr[1], nr[2], 2.5, 0.55, t, t, phase, 0.6);
        b.setTint(v, tn); b.setOcclusion(v, 0.1);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < S; j++) {
      const a = v0 + i * S + j, d = v0 + i * S + ((j + 1) % S), m = b.normalOf(a);
      b.triangleFacing(a, d, d + S, m); b.triangleFacing(a, d + S, a + S, m);
    }
  } else if (more.form === 'feathery' && more.silk) {
    // T-992, T-1005, T-1013, `silk`: a common reed's panicle (Phragmites australis; W. D. Clayton, "Phragmites", in
    // Flora Europaea 5, 1980; S. M. Haslam, "Biological Flora of the British Isles: Phragmites communis", J. Ecology
    // 1972): a dense, nodding plume about 0.13 m × `spikeletSize` long on the stalk's last stretch, of many fine
    // primary branches set one above another and turned round the rachis by the golden angle (Vogel 1979) with a
    // jitter, so they stagger and overlap; each rises a little from its node, then curves over and hangs, down and to
    // one side (+x, the way of `sweep`) by `silk`, along a quadratic Bézier (Jahrmann and Wimmer's blade curve); the
    // lower ones longest, so the plume tapers to its tip. A branch with its spikelets and their long silky hairs is a
    // feather of `barbs` fine hairs (`hair`, one triangle each, as pampas's plume is many hairs): each sits on the
    // branch along a stretch a little longer than their spacing, so the branch reads unbroken, and sweeps out to
    // alternate sides and droops, each turned its own way about the branch, so the outline is frayed and the plume a
    // continuous mass seen from any side; dark at the foot and pale and lit through at its tip (the head's soft
    // shading, u 2..3). Lower detail keeps fewer branches of fewer, longer and wider hairs, the same frayed feathers.
    const B = silkBranches(plan), m = barbs(plan), silk = more.silk ?? 0, down: V = [0, -1, 0];
    const tp = Math.max(0.45, 1 - Math.min(0.5, 0.13 * size) / h), sl = 0.052 * size;
    let turn = rng.range(0, Math.PI * 2);
    for (let k = 0; k < B; k++) {
      const s = (k + 0.15 + 0.7 * rng.float()) / B, t = lerp(tp, 0.985, s), p = bez(c, t), T = bezTangent(c, t);
      turn += GOLDEN + rng.range(-0.35, 0.35);
      const out = norm(rotate(perpendicular(T), T, turn)), a = lerp(22, 8, s) * RAD * rng.range(0.7, 1.2);
      const L = sl * (0.3 + 0.7 * Math.pow(1 - s, 0.7)) * rng.range(0.75, 1.2), d0 = norm(add(scale(T, Math.cos(a)), out, Math.sin(a)));
      const hang = norm(add(add(add(scale(T, 0.6), d0, 0.4), down, (0.25 + 0.3 * s + rng.range(0, 0.2)) * silk), [1, 0, 0], 0.25 * silk));
      const v1 = add(p, d0, L * 0.45), bc = fitCurve({ v0: p, v1, v2: add(v1, hang, L * 0.6) }, L);
      const ac = norm(cross(d0, out), perpendicular(d0)), tn = htint(), occ0 = 0.3 + 0.2 * rng.float();
      for (let j = 0; j < m; j++) {
        const q = 0.9 * (j + 0.2 + 0.6 * rng.float()) / m, Tq = bezTangent(bc, q), sw = rng.range(10, 26) * RAD;
        const ax = rotate(norm(sub(ac, scale(Tq, dot(ac, Tq))), perpendicular(Tq)), Tq, rng.range(-0.8, 0.8));
        const d = norm(add(add(scale(Tq, Math.cos(sw)), ax, (j % 2 ? 1 : -1) * Math.sin(sw)), down, (0.2 + 0.5 * q) * silk));
        hair(b, bez(bc, q), d, L * (0.25 + 1.1 / m) * (1 - 0.35 * q) * rng.range(0.75, 1.15), 0.055 * L, Tq, tn, lerp(occ0, 0.8, q), [t, phase, 0.6 + 0.4 * q], 0.3 * q);
      }
    }
  } else if (more.form === 'feathery') {
    const total = plumeHairs(plan, size), nodes = Math.max(3, Math.round(total / 6));
    const t0 = lerp(0.7 + (0.18 * spike) / size, 0.5, plume);
    const sl = (0.012 + 0.025 * Math.min(1, h)) * size * 1.1;
    let turn = rng.range(0, Math.PI * 2);
    for (let k = 0, made = 0; k < nodes; k++) {
      const t = lerp(t0, 0.99, (k + 0.5) / nodes), p = bez(c, t), T0 = bezTangent(c, t);
      const T = norm(add(T0, UP, 2 * spike * (1 - plume)));
      const s = (t - t0) / (0.99 - t0), prof = 0.3 + 0.7 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + 0.95 * s)), 0.7);
      const here = Math.round(((k + 1) * total) / nodes) - made;
      made += here;
      for (let j = 0; j < here; j++) {
        turn += GOLDEN;
        const out = norm(rotate(perpendicular(T), T, turn));
        const ang = lerp(62, 16, spike) * RAD * rng.range(0.6, 1.3);
        let d = norm(add(scale(T, Math.cos(ang)), out, Math.sin(ang)));
        const jit = rng.range(0, 0.25) * (1 - spike);
        // (with `sweep`, a feather grass's long, hair-fine awns: they hang from the arching stalk under their own weight,
        // more toward its tip, and trail a little past it, a soft falling tail and not a starburst: Hubbard 1954, Stipa)
        d = more.sweep ? norm(add(add(scale(d, 0.45), [0, -1, 0], 0.7 + jit + 0.5 * s), [1, 0, 0], more.sweep * 0.6))
          : norm(add(add(d, [0, -1, 0], plume * 0.55 * (1 + 3 * more.sweep) + jit), [1, 0, 0], more.sweep * 0.6));
        const l = sl * prof * rng.range(0.65, 1.2) * (more.sweep ? 1.3 : 1);
        const across = norm(rotate(norm(cross(d, out), perpendicular(d)), d, rng.range(-0.9, 0.9)));
        const wide = more.sweep ? Math.min(l * 0.05, 0.0008) : l * 0.07;
        piece(add(p, out, 0.0015), d, l, wide * grow, across, t, 0.45 + 0.3 * rng.float(), false, htint());
      }
    }
  } else {
    // (the panicle's spikelets as in seedHead, with their own stream)
    const n = Math.round(plan.spikelets * (1 + 2 * spike)), sl = (0.012 + 0.025 * Math.min(1, h)) * Math.sqrt((SPIKELETS * 2) / (plan.spikelets * (plan.crossed ? 2 : 1))) * size;
    const t0 = lerp(0.7 + (0.18 * spike) / size, 0.5, plume);
    let turn = rng.range(0, Math.PI * 2);
    for (let k = 0; k < n; k++) {
      const t = lerp(t0, 0.99, k / Math.max(1, n - 1)), p = bez(c, t), T = bezTangent(c, t);
      turn += GOLDEN;
      const out = norm(rotate(perpendicular(T), T, turn)), a = rng.range(25, 50) * RAD * (1 - 0.8 * spike);
      const d = norm(add(add(scale(T, Math.cos(a)), out, Math.sin(a)), [0, -1, 0], rng.range(0.2, 0.6) * (1 - spike) + plume * 0.6));
      // (`locket`: quaking grass's plump, flattened spikelets, as broad as long, dangling: Hubbard 1954, Briza media)
      const l = sl * rng.range(0.8, 1.15), across = norm(cross(d, out), perpendicular(d)), q = 1 + 5 * (more.locket ?? 0);
      for (const ax of plan.crossed ? [across, norm(cross(d, across))] : [across]) piece(add(p, d, l * 0.15), d, l, l * 0.075 * q, ax, t, 0.95, true, htint());
    }
  }
  // Leaves up the stalk.
  const ls = culmSegs(plan);
  for (let i = 0; i < more.culmLeaves; i++) {
    const t = lerp(0.12, 0.62, (i + rng.range(0, 0.6)) / more.culmLeaves), at = bez(c, t), T = bezTangent(c, t);
    const out = norm([Math.cos(rng.range(-0.4, 0.4)) * side[0] * (i % 2 ? -1 : 1), 0, Math.cos(rng.range(-0.4, 0.4)) * side[2] * (i % 2 ? -1 : 1)], side);
    const L = h * 0.4 * (1 - (0.55 * i) / Math.max(1, more.culmLeaves)) * rng.range(0.8, 1.1);
    const lc = bladeCurve(at, L, out, rng.range(40, 65) * RAD, rng.range(0.35, 0.7));
    const lside = norm(cross(UP, out), [1, 0, 0]);
    blade(b, lc, lside, ls, { width: Math.max(0.004, h * 0.012) * Math.sqrt(grow), phase, tint: rng.chance(0.3) ? tint : rng.range(0, 0.8), flutter: 0.8, occBase: 0.35, w0: t, w1: Math.min(1, t + 0.5) });
    void T;
  }
}

// ---- Round 25: the crop and cotton heads (GrassStructure.head 'millet', 'cob', 'tuft'), each its own stream ----
const CROP_HEADS: readonly string[] = ['millet', 'cob', 'tuft'];
/** At a head plan: a round stalk's sides and rings, a solid head's sides and rings, a broad leaf's segments, the
 * cotton tuft's hairs, the millet head's bristles, a cob's silk hairs and the tassel's branches and spikelets. */
const stalkSides = (p: HeadPlan) => (p.crossed ? 6 : 4), stalkRings = (p: HeadPlan) => Math.max(2, p.segs);
const rodSides = (p: HeadPlan) => (p.crossed ? 10 : 6), rodRings = (p: HeadPlan) => Math.max(3, p.segs * 2);
const broadSegs = (p: HeadPlan) => (p.segs >= 6 ? 5 : p.segs >= 3 ? 3 : 2);
const tuftHairs = (p: HeadPlan) => Math.round(220 * (p.spikelets / SPIKELETS) ** 1.5), bristles = (p: HeadPlan) => Math.round(80 * p.spikelets / SPIKELETS);
const silkHairs = (p: HeadPlan) => Math.round(26 * p.spikelets / SPIKELETS), tasselArms = 8, tasselSpk = (p: HeadPlan) => Math.round(10 * p.spikelets / SPIKELETS);
/** The triangles of one crop head at a plan, as built (a cob counts both its ears, its most). */
function cropCost(p: HeadPlan, m: HeadMore): number {
  const tube = 2 * stalkSides(p) * stalkRings(p), rod = 2 * rodSides(p) * rodRings(p), leaves = m.culmLeaves * (2 * broadSegs(p) - 1);
  if (m.form === 'tuft') return 2 * p.segs - 1 + leaves + tuftHairs(p);
  if (m.form === 'millet') return tube + leaves + rod + bristles(p);
  return tube + leaves + 2 * (rod + 3 * 3 + silkHairs(p)) + (tasselArms + 1) * (3 + 2 * tasselSpk(p));
}

/** A quadratic Bézier with its control polygon scaled about the root so the curve is `h` long (Gravesen's estimate,
 * as bladeCurve does). */
function fitCurve(c: Curve, h: number): Curve {
  const L0 = len(sub(c.v2, c.v0)), L1 = len(sub(c.v1, c.v0)) + len(sub(c.v2, c.v1)), r = h / ((2 * L0 + L1) / 3);
  return { v0: c.v0, v1: add(c.v0, sub(c.v1, c.v0), r), v2: add(c.v0, sub(c.v2, c.v0), r) };
}

/** What a rod's vertices carry: u (1..3: under 1.5 a blade's colour, over it a head's soft shading), tint, the v
 * along it, occlusion, and the wind (bend weight, flutter) by the place along it. */
interface RodLook { u: number; tint: number; v: (s: number) => number; occ: (s: number) => number; wind: (s: number) => [number, number]; phase: number }
/** A generalized cylinder (J. Bloomenthal, "Modeling the mighty maple", SIGGRAPH 1985): `rings` + 1 rings of `sides`
 * round a centre line `path` (point and tangent by s 0..1), radius `rad(s, angle)`, its frames carried along by
 * projection (no twist); open ends, so a radius of 0 there closes it to a point. */
function rod(b: MeshBuilder, path: (s: number) => [V, V], rad: (s: number, a: number) => number, sides: number, rings: number, look: RodLook) {
  const v0 = b.vertexCount;
  let e1: V | null = null;
  for (let i = 0; i <= rings; i++) {
    const s = i / rings, [p, T] = path(s);
    e1 = e1 ? norm(sub(e1, scale(T, dot(e1, T))), perpendicular(T)) : perpendicular(T);
    const e2 = cross(T, e1), [wx, ww] = look.wind(s);
    for (let j = 0; j < sides; j++) {
      const a = (j * 2 * Math.PI) / sides, nr = add(scale(e1, Math.cos(a)), e2, Math.sin(a)), q = add(p, nr, rad(s, a));
      const v = b.vertex(q[0], q[1], q[2], nr[0], nr[1], nr[2], look.u, look.v(s), wx, wx, look.phase, ww);
      b.setTint(v, look.tint); b.setOcclusion(v, look.occ(s));
    }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
    const a = v0 + i * sides + j, d = v0 + i * sides + ((j + 1) % sides), m = b.normalOf(a);
    b.triangleFacing(a, d, d + sides, m); b.triangleFacing(a, d + sides, a + sides, m);
  }
}

/** One fine hair or bristle: a narrow triangle from `base` along `d`, `w` wide at its foot; its u 2.5 and tint in the
 * head band give the head's soft shading (dark at the foot, light at the tip). */
function hair(b: MeshBuilder, base: V, d: V, l: number, w: number, ax: V, tn: number, occ0: number, wind: [number, number, number], vf = 0) {
  const nrm = norm(cross(d, ax), perpendicular(d)), tip = add(base, d, l), L = add(base, ax, -w), R = add(base, ax, w);
  const ids = [L, R, tip].map((q, k) => {
    const v = b.vertex(q[0], q[1], q[2], nrm[0], nrm[1], nrm[2], k === 2 ? 2.5 : 2 + k, k === 2 ? 1 : vf, wind[0], wind[0], wind[1], k === 2 ? wind[2] : wind[2] * 0.7);
    b.setTint(v, tn); b.setOcclusion(v, k === 2 ? 1 : occ0); return v;
  });
  b.triangleFacing(ids[0], ids[1], ids[2], nrm);
}

/**
 * The crop and cotton heads, from cereal morphology in A. Arber, "The Gramineae" (1934) and C. E. Hubbard, "Grasses"
 * (1954), and for cotton grass C. Stace, "New Flora of the British Isles" (3rd ed., 2010):
 * - `millet` (foxtail millet, Setaria italica): a round culm rising, then arching over under a heavy, dense,
 *   cylindrical head 20 cm × `spikeletSize` long and about a sixth as thick, lobed and bristly, that hangs from the
 *   bend and curves down along it (more with `plume`); broad leaves up the culm (`culmLeaves`).
 * - `cob` (maize, Zea mays): a stout, nearly straight round stalk; `culmLeaves` broad leaves, two-ranked, longest at
 *   mid-height, arching out and over; one or two ears at about mid-height held close against the stalk, each a
 *   spindle of green husk closing to a point with its husk tips flaring, a tuft of silk hanging from it; at the top a
 *   tassel of branches spreading and arching down, spikelets dangling along them.
 * - `tuft` (cotton grass, Eriophorum): a thin stem nodding at its tip under a soft ball of fine bristles, 2 cm ×
 *   `spikeletSize` in radius, each bristle a narrow triangle set out on a Fibonacci sphere (Vogel's golden angle
 *   wrapped round a sphere) and hanging a little, of uneven length, dark at the foot and light at the tip, so the ball
 *   has a shaded core and a ragged, see-through edge.
 * Solid parts (stalks, a millet head, a cob's husk) are generalized cylinders (rod); the heads' colour is the recipe's
 * `surface.head` (or straw).
 */
function cropHead(b: MeshBuilder, root: V, h: number, dir: V, rng: Random, phase: number, tint: number, plan: HeadPlan, size: number, plume: number, more: HeadMore) {
  const side = norm(cross(UP, dir), [1, 0, 0]), gt = Math.min(0.79, tint * 0.8), htn = () => 0.8 + 0.05 * rng.float(), grow = Math.sqrt(SPIKELETS / plan.spikelets);
  // (a rod sways whole but never flutters: the shader's flutter is phased by each vertex's place, so it would splay
  // a rod's sides apart)
  const bendW = (s: number): [number, number] => [s, 0];
  if (more.form === 'tuft') {
    const c = bladeCurve(root, h, dir, rng.range(3, 10) * RAD, rng.range(0.05, 0.2) + plume * 0.5);
    blade(b, c, side, plan.segs, { width: Math.max(0.0012, h * 0.003), phase, tint: gt, flutter: 0.6, occBase: 0.3 });
    const T = bezTangent(c, 1), nod = norm(add(T, [0, -1, 0], 0.5 + 1.2 * plume)), Rb = 0.02 * size, ctr = add(c.v2, nod, Rb * 0.45);
    const e1 = perpendicular(nod), e2 = cross(nod, e1), M = tuftHairs(plan), a0 = rng.range(0, 6.3);
    for (let k = 0; k < M; k++) {
      // (each bristle starts somewhere inside the ball, not at its centre, and hangs: mostly along the nodding axis,
      // splayed out by where it starts, so the bristles lie side by side in a soft, pear-shaped mass with a ragged
      // edge rather than radiating as a star; wide at the foot, so near ones overlap)
      const z = 1 - (2 * (k + 0.5)) / M, r = Math.sqrt(1 - z * z), a = a0 + k * GOLDEN, s0 = Math.cbrt(rng.float()) * 0.75;
      const radial = add(add(scale(e1, r * Math.cos(a)), e2, r * Math.sin(a)), nod, z);
      const d = norm(add(add(scale(nod, 0.9), radial, 0.75 + 0.3 * s0), [rng.range(-0.3, 0.3), rng.range(-0.3, 0.1), rng.range(-0.3, 0.3)]));
      const l = Rb * rng.range(0.5, 0.95), ax = rotate(perpendicular(d), d, rng.range(0, Math.PI)), dd = d;
      hair(b, add(add(ctr, radial, Rb * s0 * 0.8), nod, -Rb * 0.35), dd, l, l * 0.16 * grow, ax, htn(), 0.55 + 0.3 * s0, [1, phase, 1], 0.55);
    }
    return;
  }
  const cob = more.form === 'cob', nodK = 0.45 + 0.55 * plume, arch = cob && (more.archLeaf ?? 0) > 0;
  const c = cob
    ? fitCurve({ v0: root, v1: add(add(root, UP, h * 0.5), dir, h * 0.02), v2: add(add(root, UP, h), dir, h * 0.07) }, h)
    : fitCurve({ v0: root, v1: add(add(root, UP, h * 0.92), dir, h * 0.05), v2: add(add(root, UP, h * (0.92 - 0.5 * nodK)), dir, h * (0.12 + 0.3 * nodK)) }, h);
  const Lh = 0.2 * size, tH = cob ? 1 : Math.max(0.5, 1 - Lh / h), rs = cob ? h * 0.0065 : 0.003 + h * 0.002;
  // The culm: a round stalk, tapering, to the head's foot (a millet's) or the tassel (a maize's).
  rod(b, (s) => [bez(c, s * (tH + (cob ? 0 : 0.02))), bezTangent(c, s * tH)], (s) => rs * (1 - 0.5 * s), stalkSides(plan), stalkRings(plan),
    { u: 0.5, tint: gt, v: (s) => s, occ: (s) => lerp(0.35, 1, s), wind: (s) => bendW(s * tH), phase });
  if (!cob) {
    // The millet head: along the curve's last stretch, thickest a third along, blunt at the foot, tapering to the tip;
    // lobed by clusters of spikelets, and set with bristles standing out and toward the tip.
    const R = Lh * 0.085, lob = rng.range(0, 6.3), at = (s: number): [V, V] => [bez(c, lerp(tH, 1, s)), bezTangent(c, lerp(tH, 1, s))];
    const rad = (s: number, a: number) => R * Math.sin(Math.PI * clamp(0.04 + s, 0, 1)) ** 0.35 * (1 - 0.4 * s * s) * (1 + 0.12 * Math.sin(a * 5 + s * 23 + lob) * Math.sin(s * 31 + a * 2));
    rod(b, at, rad, rodSides(plan), rodRings(plan), { u: 2.5, tint: htn(), v: () => 0.75, occ: () => 0.45, wind: (s) => [lerp(tH, 1, s), 0], phase });
    for (let k = 0, M = bristles(plan); k < M; k++) {
      const s = (k + 0.5) / M, [p, T] = at(s), a = k * GOLDEN + lob, e1 = perpendicular(T), e2 = cross(T, e1), out = add(scale(e1, Math.cos(a)), e2, Math.sin(a));
      const d = norm(add(out, T, 0.6)), l = R * rng.range(0.5, 0.9);
      hair(b, add(p, out, rad(s, a) * 0.85), d, l, l * 0.06 * grow, norm(cross(d, out), perpendicular(d)), htn(), 0.5, [lerp(tH, 1, s), phase, 0.8]);
    }
  } else {
    // The ears: at about mid-height, on alternate sides, close against the stalk.
    const nC = rng.chance(0.45) ? 2 : 1;
    for (let j = 0; j < nC; j++) {
      const t = 0.47 - 0.09 * j, p0 = bez(c, t), T = bezTangent(c, t), out = norm(rotate(side, T, (j % 2 ? Math.PI : 0) + rng.range(-0.4, 0.4)));
      const d = norm(add(scale(T, Math.cos(24 * RAD)), out, Math.sin(24 * RAD))), Lc = 0.22 * size * (j ? 0.8 : 1), R = Lc * 0.14, foot = add(p0, out, rs * 0.8);
      const path = (s: number): [V, V] => [add(foot, d, Lc * s), d];
      rod(b, path, (s) => R * (0.5 + 0.5 * Math.sin(Math.min(1, s / 0.3) * Math.PI / 2)) * Math.max(0, 1 - s ** 2.4) ** 0.6, rodSides(plan), rodRings(plan),
        { u: 0.5, tint: 0.765, v: (s) => 0.35 + 0.65 * s, occ: (s) => lerp(0.55, 1, s), wind: () => [t, 0], phase });
      // (the husk's tips, three small leaves flaring from the ear's point)
      const tip = add(foot, d, Lc * 0.9);
      for (let i = 0; i < 3; i++) {
        const od = norm(rotate(out, d, (i * 2 * Math.PI) / 3 + rng.range(-0.3, 0.3)));
        blade(b, bladeCurve(tip, Lc * 0.3, od, rng.range(15, 35) * RAD, 0.2), norm(cross(UP, od), side), 2, { width: R * 0.9, phase, tint: gt, flutter: 0.4, occBase: 0.7, w0: t, w1: t });
      }
      // (the silk: fine hairs from the point, hanging)
      for (let i = 0, M = silkHairs(plan); i < M; i++) {
        const sd = norm(add(add(d, [0, -1, 0], 1.1 + rng.range(0, 0.5)), rotate(out, d, rng.range(0, 6.3)), rng.range(0.2, 0.6))), l = 0.06 * size * rng.range(0.7, 1.2);
        hair(b, add(foot, d, Lc * 0.97), sd, l, 0.0012 * grow, norm(cross(sd, out), perpendicular(sd)), htn(), 0.45, [t, phase, 0.9]);
      }
    }
    // The tassel: a central spike and branches spreading from the top, arching down, spikelets dangling along them.
    const top = c.v2, T1 = bezTangent(c, 1);
    for (let i = 0; i <= tasselArms; i++) {
      const centre = i === tasselArms, az = i * GOLDEN + rng.range(-0.3, 0.3), o: V = [Math.cos(az), 0, Math.sin(az)], L = 0.25 * size * (centre ? 1.1 : rng.range(0.7, 1));
      const st = add(top, T1, -0.06 * size * (centre ? 0 : (i % 4) / 3)), tilt = centre ? 4 * RAD : rng.range(45, 70) * RAD;
      const ac = bladeCurve(st, L, centre ? side : o, tilt, centre ? 0 : rng.range(0.3, 0.6)), tn = htn();
      blade(b, ac, norm(cross(UP, centre ? side : o), side), 2, { width: 0.004, phase, tint: tn, flutter: 0.8, occBase: 0.6, w0: 1, w1: 1 });
      for (let k = 0, M = tasselSpk(plan); k < M; k++) {
        const s = 0.2 + (0.78 * (k + 0.5)) / M, p = bez(ac, s), Ts = bezTangent(ac, s), dd = norm(add(Ts, [0, -1, 0], 0.9)), ax = norm(cross(dd, o), side);
        if (arch) {
          // (T-1005, `archLeaf`: the tassel's spikelets in pairs, slender (a sixth as wide as long) and hanging close
          // along their branch, so the tassel reads as a loose spray of straw spikes, not a cloud of flakes: Arber 1934)
          const da = norm(add(Ts, [0, -1, 0], 0.35)), gl = 0.011 * size * grow ** 0.5;
          hair(b, add(p, ax, 0.0015 * (k % 2 ? 1 : -1)), norm(add(da, ax, k % 2 ? 0.25 : -0.25)), gl, gl / 12, ax, tn, 0.6, [1, phase, 1]);
          hair(b, add(p, da, gl * 0.4), norm(add(da, ax, k % 2 ? -0.2 : 0.2)), gl * 0.85, gl / 12, norm(cross(da, ax), ax), tn, 0.6, [1, phase, 1]);
          continue;
        }
        hair(b, add(p, ax, 0.002 * (k % 2 ? 1 : -1)), dd, 0.016 * size * grow ** 0.5, 0.0035 * grow ** 0.5, ax, tn, 0.6, [1, phase, 1]);
        hair(b, p, norm(add(dd, ax, k % 2 ? 0.5 : -0.5)), 0.013 * size * grow ** 0.5, 0.003 * grow ** 0.5, norm(cross(dd, ax), ax), tn, 0.6, [1, phase, 1]);
      }
    }
  }
  // Broad leaves up the culm, two-ranked: a maize's longest at mid-height, a millet's shorter toward the top.
  // (T-1005, `archLeaf`: the leaves from a stream of their own, so they are the same leaves at every detail)
  const ls = broadSegs(plan), n = more.culmLeaves;
  if (arch) rng = rng.fork('leaves');
  for (let i = 0; i < n; i++) {
    const q = (i + rng.range(0, 0.5)) / n, t = cob ? lerp(0.07, 0.8, q) : lerp(0.1, 0.62, q) * tH, at = bez(c, t);
    const sg = i % 2 ? -1 : 1, out = norm(rotate(scale(side, sg), UP, rng.range(-0.35, 0.35)), side);
    const L = h * (cob ? 0.5 * (0.55 + 0.45 * Math.sin(Math.PI * (0.15 + 0.85 * q))) : 0.42 * (1 - 0.45 * q)) * rng.range(0.85, 1.1);
    const lc = bladeCurve(at, L, out, rng.range(55, 75) * RAD, rng.range(0.5, 0.8));
    const tn = rng.chance(0.25) ? gt : rng.range(0, 0.75);
    if (arch) {
      // (T-1005, `archLeaf`: a maize leaf rises at about 30 to 45 degrees, arches over and droops past its middle, its
      // tip at or below its foot (Arber 1934; Hubbard 1954); it stands in the open, so it keeps none of a tuft
      // blade's dark foot, is lit as an outer leaf (occlusion 0.8 up), and takes the brighter two thirds of the
      // blades' spread in value (tint chosen in the upper part of each value band), so its back, lit through, is
      // never near black)
      const ac = bladeCurve(at, L, out, rng.range(30, 45) * RAD, rng.range(0.95, 1.25)), r = rng.float();
      blade(b, ac, norm(cross(UP, out), side), ls, { width: h * 0.04, phase, tint: (Math.floor(r * 2.99) + 0.4 + 0.55 * rng.float()) / 3.91, flutter: 0.7, occBase: 0.8, w0: t, w1: Math.min(1, t + 0.5), broad: true, v0: 0.45 });
      continue;
    }
    blade(b, lc, norm(cross(UP, out), side), ls, { width: h * (cob ? 0.04 : 0.032), phase, tint: tn, flutter: 0.7, occBase: 0.4, w0: t, w1: Math.min(1, t + 0.5), broad: true });
  }
}

/** A moss cushion's triangle cap at full detail, and its share at detail 0, 0.1, 0.2 .. 1 (the level-of-detail
 * bands, and a cushion at detail 0.3 under 2,500 triangles, at 0.1 under 800). */
const MOSS_CAP = 18000, MOSS_SHARE = [0, 0.038, 0.105, 0.125, 0.25, 0.42, 0.55, 0.68, 0.8, 0.9, 1];
const prof = (a: number[], t: number) => { const x = clamp(t, 0, 1) * (a.length - 1), i = Math.min(a.length - 2, Math.floor(x)); return lerp(a[i], a[i + 1], x - i); };

/** A moss cushion (GrassStructure.cushion above 0): a low, lumpy dome sunk a little into the ground and furred all
 * over with very short shoots standing out along its surface normal, as the "shell" or fin view of fur in Jerome
 * Lengyel, Emil Praun, Adam Finkelstein and Hugues Hoppe, "Real-Time Fur over Arbitrary Surfaces" (I3D 2001), here as
 * real geometry: the dome under the fur dark (the shade in a cushion's depth), the shoots darker at the foot and
 * light at the tip, and browned (the recipe's straw) toward the cushion's foot, where it dries. The shoots are
 * stiff: they take no bend (moss does not sway). A quarter of `height` is the shoots' length, `width` theirs, `density` (of 8000)
 * the share of the triangle cap they take, `heightVary` lumps the dome, `lean` tips the shoots off the normal. */
function growMoss(st: GrassStructure, d: number, rng: Random): PlantGeometry {
  // (T-889: a cushion lies on the ground: the dome's visible part is three quarters of its height and its foot runs on
  // past the rim, down under the ground by 0.3 of the height, so no dark underside shows from any side)
  const R = st.patchRadius, Hd = R * st.cushion * 0.85, sink = 0.3 * Hd;
  const sr = rng.fork('cushion');
  const lumps = Array.from({ length: 7 }, () => {
    const a = sr.range(0, Math.PI * 2), r = Math.sqrt(sr.float()) * 0.7;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, s: sr.range(0.2, 0.45), a: sr.range(-0.12, 0.22) * (0.4 + st.heightVary) };
  });
  const e1 = sr.range(0, 6.3), e2 = sr.range(0, 6.3);
  const rim = (a: number) => 1 + 0.08 * Math.sin(3 * a + e1) + 0.05 * Math.sin(5 * a + e2);
  // (the dome's height at a point, in units of the radius; below 0 past its rim, into the ground)
  const surf = (x: number, z: number) => {
    const u = Math.hypot(x, z) / rim(Math.atan2(z, x)), q = 1 - u * u;
    const lump = 1 + lumps.reduce((s, l) => s + l.a * Math.exp(-((x - l.x) ** 2 + (z - l.z) ** 2) / (l.s * l.s)), 0);
    // (q^1.25: rounded on top, and flattening as it meets the ground, so the rim comes in low, under 30 degrees at
    // the outer twentieth, as a Leucobryum or Grimmia cushion's: A. J. E. Smith, "The Moss Flora of Britain and
    // Ireland", 2nd ed., 2004; the old q^0.55 stood the rim up as a wall)
    return q > 0 ? 0.75 * Hd * Math.pow(q, 1.25) * lump : -sink * smooth(0, 0.1, -q);
  };
  const normalAt = (x: number, z: number): V => {
    const e = 0.01, gx = (surf(x + e, z) - surf(x - e, z)) / (2 * e * R), gz = (surf(x, z + e) - surf(x, z - e)) / (2 * e * R);
    return norm([-gx, 1, -gz]);
  };
  const b = new MeshBuilder(4096, 4096, { tint: true });
  // The fur's budget (budget.ts, steeper than other plants': a cushion is small and many sit in a scene, so past
  // arm's length its dome carries the look): MOSS_SHARE of MOSS_CAP at the details given, straight between them.
  const share = prof(MOSS_SHARE, d), segs = d >= 0.45 ? 2 : 1, fullTris = 3;
  // The dome: rings out to a little past the rim, where it has sunk below the ground.
  const rings = d >= 0.45 ? 10 : 5, secs = d >= 0.45 ? 28 : 12, start = b.vertexCount;
  for (let i = 0; i <= rings; i++) for (let j = 0; j < (i ? secs : 1); j++) {
    const a = (j / secs) * Math.PI * 2, u = (i / rings) * 1.05 * rim(a), x = Math.cos(a) * u, z = Math.sin(a) * u, y = surf(x, z), n = normalAt(x, z);
    const v = b.vertex(x * R, y, z * R, n[0], n[1], n[2], 0.5, 0.12, 0, 0, 0, 0);
    // (dark in the fur's shade at full detail; lit as the fur thins, so from afar the dome itself reads as the moss)
    b.setTint(v, 0.35); b.setOcclusion(v, lerp(0.55, 0.12, smooth(0.2, 1, share)));
  }
  const at = (i: number, j: number) => (i === 0 ? start : start + 1 + (i - 1) * secs + (j % secs));
  for (let i = 0; i < rings; i++) for (let j = 0; j < secs; j++) {
    if (i === 0) b.triangleFacing(at(0, 0), at(1, j + 1), at(1, j), UP);
    else { b.triangleFacing(at(i, j), at(i, j + 1), at(i + 1, j + 1), UP); b.triangleFacing(at(i, j), at(i + 1, j + 1), at(i + 1, j), UP); }
  }
  // The fur: a jittered grid over the cushion's footprint, every shoot placed as at full detail, then a share built.
  const room = (MOSS_CAP - 540) * (st.density / 8000);
  const area = Math.PI * 1.1 * 1.1, step = Math.sqrt(area / Math.max(1, room / fullTris)), n = Math.ceil(2.2 / step);
  const pr = rng.fork('shoots'), shoots: (() => void)[] = [];
  let keepShare = 1, widthK = 1;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = -1.1 + (i + pr.float()) * step, z = -1.1 + (j + pr.float()) * step;
    const u = Math.hypot(x, z) / rim(Math.atan2(z, x)), y = surf(x, z);
    const keepIt = u < 1.06 && y > -0.004;
    const nrm = normalAt(x, z), ra = pr.range(0, Math.PI * 2), lean = st.lean * pr.range(0.2, 0.7);
    const h = 0.25 * st.height * (1 + st.heightVary * 0.5 * clamp(pr.gaussian(), -1.5, 1.5)) * lerp(1, 0.55, smooth(0.8, 1.05, u));
    const dry = pr.chance(0.02 + 0.75 * smooth(0.72, 1.02, u) + 0.1 * st.dryness), tint = dry ? pr.range(0.86, 1) : pr.range(0, 0.8);
    const wv = pr.range(0.7, 1.3), pick = pr.float();
    if (!keepIt) continue;
    shoots.push(() => {
      if (pick >= keepShare) return;
      const sway: V = [Math.cos(ra), 0, Math.sin(ra)];
      // (shoots round the rim splay outward and over, tips down toward the ground, the cushion's edge spilling, not a
      // level fringe standing out from a wall)
      const e = smooth(0.7, 1.02, u), out: V = norm([x, 0, z], sway);
      const dir = norm(add(add(add(nrm, sway, lean), out, 1.6 * e), UP, -1.1 * e)), root: V = [x * R, y - 0.15 * h, z * R];
      const c: Curve = { v0: root, v1: add(root, nrm, h * 0.55), v2: add(root, dir, h) };
      const side = norm(cross(dir, sway), perpendicular(dir));
      blade(b, c, side, segs, { width: st.width * wv * widthK, phase: 0, tint, flutter: 0, occBase: 0.18, wx: 0 });
    });
  }
  // (the share of shoots that fits what is left of the budget, each wider by its square root so the cover holds)
  if (d < 1) keepShare = clamp((share * MOSS_CAP - b.triangleCount) / (shoots.length * (2 * segs - 1)), 0, 1);
  // (and 1.4 times broader at full detail too: the cushion has half the shoots it had when the cap was 31,000)
  widthK = 1.4 / Math.sqrt(Math.max(0.05, keepShare));
  for (const f of shoots) f();
  return assemble({ blades: b.build() });
}

/** Grows a patch of grass (see the method at the top of this file). */
export function growGrass(st: GrassStructure, detail: number, rng: Random): PlantGeometry {
  const d = clamp(detail, 0, 1);
  if (st.cushion > 0) return growMoss(st, d, rng);
  const R = st.patchRadius, H = st.height;
  const more: HeadMore = { form: st.head ?? 'panicle', awns: st.awns ?? 0, culmLeaves: st.culmLeaves ?? 0, sweep: st.sweep ?? 0, locket: st.locket, silk: st.silk, velvet: st.velvet, archLeaf: st.archLeaf, clusterHead: st.clusterHead }, sweep = more.sweep;
  const seed = rng.fork('clumps').next();
  // The soft, irregular rim: the patch's radius by direction.
  const er = rng.fork('edge'), e1 = er.range(0, 6.3), e2 = er.range(0, 6.3), e3 = er.range(0, 6.3);
  const rim = (a: number) => R * (1 + 0.1 * Math.sin(3 * a + e1) + 0.06 * Math.sin(5 * a + e2) + 0.035 * Math.sin(9 * a + e3));
  // (the chance a blade is kept, by its distance out as a share of the rim there: full in the middle, none past it)
  const keep = (x: number) => 1 - smooth(0.4, 1.02, x);
  // The share of the disc's area kept, for the blade count (a numeric integral of 2x·keep(x)).
  let kept = 0;
  for (let i = 0; i < 200; i++) { const x = (i + 0.5) / 200 * 1.1; kept += 2 * x * keep(x) * (1.1 / 200); }

  // How many blades and how fine at full detail, never over the cap.
  // (seed heads take at most 70% of the triangles, so a field of ears late in the year still has its blades)
  const headTris = headCost(FULL_HEAD, st.spike, st.spikeletSize, more), heads = Math.min(st.seedHeads, Math.floor((TRIANGLE_CAP * 0.7) / headTris));
  const want = st.density * Math.PI * R * R * kept;
  let segs = want < 1800 ? 5 : 4;
  const room = Math.max(0, TRIANGLE_CAP - heads * headTris);
  if (want * (2 * segs - 1) > room && segs > 3) segs = Math.max(3, Math.min(segs, Math.floor((room / Math.max(1, want) + 1) / 2)));
  const maxBlades = Math.floor(room / (2 * segs - 1));
  const density = st.density * Math.min(1, (maxBlades * 0.97) / Math.max(1, want));
  // Lower detail: the same patch, every blade placed as at full detail, of which only a share is built (picked by a
  // hash, so the kept ones are spread evenly), each wider by the square root of the share so the cover stays, and
  // with fewer segments: 3 down to 0.45, then 2, then below 0.15 a single triangle from the root to the tip. The
  // share is set so the triangles are about those of a tree at the same detail (leafTrianglesAt in tree.ts).
  const fullTris = 2 * segs - 1;
  const lowSegs = d >= 1 ? segs : d >= 0.45 ? Math.min(segs, 3) : d >= 0.15 ? 2 : 1;
  // (a little under, as the seed heads come on top)
  const keepShare = d >= 1 ? 1 : Math.min(1, (0.92 * leafTrianglesAt(d) * fullTris) / (2 * lowSegs - 1));
  const widthK = 1 / Math.sqrt(keepShare);
  const headPlan: HeadPlan = d >= 1 ? FULL_HEAD : d >= 0.45 ? { segs: 3, spikelets: 5, crossed: true } : d >= 0.15 ? { segs: 2, spikelets: 4, crossed: false } : { segs: 1, spikelets: 3, crossed: false };
  // (spikes, many and dense, are thinned as the blades are, to the same share of their triangles)
  const headKeep = (st.spike || more.form !== 'panicle' || more.culmLeaves) && d < 1 ? (0.92 * leafTrianglesAt(d) * headTris) / headCost(headPlan, st.spike, st.spikeletSize, more) : 1;

  // Jittered grid, thinned by the rim.
  const pr = rng.fork('place');
  const step = 1 / Math.sqrt(density), E = R * 1.25, n = Math.ceil((2 * E) / step);
  let roots: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = -E + (i + pr.float()) * step, z = -E + (j + pr.float()) * step;
    const r = Math.hypot(x, z), a = Math.atan2(z, x);
    if (pr.float() < keep(r / rim(a))) roots.push([x, z]);
  }
  if (roots.length > maxBlades) roots = roots.filter((_, i) => Math.floor(((i + 1) * maxBlades) / roots.length) !== Math.floor((i * maxBlades) / roots.length));

  // Clumps: a coarser jittered grid of centres; each blade is drawn toward the nearest.
  const cs = clamp(H * 0.3, 0.035, 0.22) * lerp(1.3, 0.9, st.clumping);
  const clumpAt = (ci: number, cj: number): V => [(ci + 0.2 + 0.6 * hash01(ci, cj, 1, seed)) * cs, 0, (cj + 0.2 + 0.6 * hash01(ci, cj, 2, seed)) * cs];

  // (a maize stand's blades from the ground are its low leaves, under half the stalks' height)
  const lowK = more.form === 'cob' ? 0.4 : 1;
  const b = new MeshBuilder(roots.length * (2 * lowSegs + 1) + heads * headTris * 2, roots.length * (2 * lowSegs - 1) + heads * headTris, { tint: true });
  const br = rng.fork('blades');
  const placed: { p: V; phase: number }[] = [];
  for (let ri = 0; ri < roots.length; ri++) {
    const [x, z] = roots[ri];
    const ci0 = Math.floor(x / cs), cj0 = Math.floor(z / cs);
    let best = Infinity, ci = ci0, cj = cj0;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const c = clumpAt(ci0 + di, cj0 + dj), dd = (c[0] - x) ** 2 + (c[2] - z) ** 2;
      if (dd < best) { best = dd; ci = ci0 + di; cj = cj0 + dj; }
    }
    const c = clumpAt(ci, cj);
    const pull = 0.72 * st.clumping;
    const p: V = [lerp(x, c[0], pull), 0, lerp(z, c[2], pull)];
    const off: V = [p[0] - c[0], 0, p[2] - c[2]], offLen = Math.hypot(off[0], off[2]);
    const inClump = clamp(offLen / (cs * 0.5 * (1 - pull) + 1e-4), 0, 1); // (0 at the clump's centre, 1 at its edge)
    const rr = Math.hypot(p[0], p[2]), edgeX = rr / rim(Math.atan2(p[2], p[0]));
    const centrality = 1 - clamp(edgeX, 0, 1);

    // Height: the clump's own, varied per blade, shorter at the patch's edge and at a tuft's rim.
    const clumpH = lerp(1 - 0.35 * st.heightVary, 1 + 0.25 * st.heightVary, hash01(ci, cj, 3, seed));
    const h = H * Math.max(0.15, clumpH * (1 + st.heightVary * 0.4 * clamp(br.gaussian(), -1.6, 1.6)) * lerp(1, 0.6, smooth(0.45, 1.05, edgeX)) * (1 - 0.25 * st.clumping * inClump)) * lowK;
    // Lean: out from the tuft's centre and out of the patch at its rim, plus a random part.
    const ra = br.range(0, Math.PI * 2);
    const outC: V = offLen > 1e-5 ? [off[0] / offLen, 0, off[2] / offLen] : [Math.cos(ra), 0, Math.sin(ra)];
    const outP: V = rr > 1e-5 ? [p[0] / rr, 0, p[2] / rr] : outC;
    let dir = norm(add(add(scale(outC, st.clumping * 1.2 * (0.3 + inClump)), outP, 0.6 * smooth(0.5, 1, edgeX)), [Math.cos(ra), 0, Math.sin(ra)], 0.9), outC);
    dir = norm([dir[0], 0, dir[2]], outC);
    // (`flow`: every blade turned toward +x, so the tuft cascades one way, as Hakone grass's blades all do)
    if (st.flow) dir = norm(add(dir, [1, 0, 0], 3 * st.flow));
    const dry = br.chance(st.dryness);
    const tilt = ((6 + st.lean * 58) * br.range(0.35, 1.3) + 28 * st.clumping * inClump + 8 * smooth(0.6, 1, edgeX) + (dry ? 22 : 0)) * RAD;
    const curl = clamp(st.curl * br.range(0.3, 1.3) + (dry ? 0.25 : 0), 0, 1.3);
    const curve = bladeCurve(p, h, dir, tilt, curl);
    // The flat face turned to the lean, with a little twist either way.
    const side = norm(rotate(norm(cross(UP, dir), [1, 0, 0]), UP, br.range(-0.35, 0.35)));
    const phase = hash01(ci, cj, 4, seed);
    placed.push({ p, phase });
    // (every blade's random numbers are drawn above, built or not, so the kept ones are exactly the full detail's)
    if (keepShare < 1 && hash01(ri, 0, 5, seed) >= keepShare) continue;
    blade(b, curve, side, lowSegs, {
      width: st.width * widthK * br.range(0.7, 1.3) * (dry ? 0.8 : 1),
      phase, tint: dry ? br.range(0.86, 1) : br.range(0, 0.8), flutter: dry ? 0.7 : 1,
      occBase: lerp(0.42, 0.16, centrality * (0.5 + 0.5 * (1 - inClump))),
    });
  }

  // Seed heads: stalks rising from among the blades, taller than them.
  const hr = rng.fork('heads');
  if (more.form !== 'panicle' || more.culmLeaves) {
    // (the other forms draw every head's place first, so a lower detail keeps the four reaching furthest out, which
    // hold the outline, besides its even share)
    const all = Array.from({ length: placed.length ? heads : 0 }, () => {
      const at = placed[Math.min(placed.length - 1, Math.floor(hr.float() * placed.length))], a = hr.range(0, Math.PI * 2);
      return { at, p: at.p, a, h: H * hr.range(1.2, 1.6), tint: lerp(hr.range(0.6, 0.95), 0.93, st.spike) };
    });
    // (a wheat field sample: one culm to each ear, spread evenly over the patch on Vogel's spiral, nudged by the head's
    // own draws, and within about a tenth of one height either way, as a sown crop stands, so the ears are no flat band)
    // (and a maize stand's stalks the same way, a sown row's even spacing)
    if (wheatEar(more) || more.form === 'cob') all.forEach((q, k) => {
      const r = rim(k * GOLDEN) * 0.92 * Math.sqrt((k + 0.5) / all.length), j = 0.012 * Math.cos(q.a * 7);
      q.p = [Math.cos(k * GOLDEN + j) * r + j * Math.cos(q.a), 0, Math.sin(k * GOLDEN + j) * r + j * Math.sin(q.a)];
      q.h = H * (1.4 + (q.h / H - 1.4) * 0.75);
    });
    const outer = new Set<number>();
    if (headKeep < 1) for (const [ax, sg] of [[0, 1], [0, -1], [2, 1], [2, -1]]) {
      let best = -1, bv = -Infinity;
      all.forEach((q, i) => { const v = sg * (q.p[ax] + q.h * 0.6 * (ax ? Math.sin(q.a) : Math.cos(q.a))); if (v > bv) { bv = v; best = i; } });
      if (best >= 0) outer.add(best);
    }
    all.forEach((q, k) => {
      // (`sweep`: the stalks lean the way of a steady wind, +x, a feather grass's plumes all streaming one way)
      // (a maize stand's few stalks all stay at every detail: their leaves hold its outline)
      if (outer.has(k) || more.form === 'cob' || hash01(k, 1, 6, seed) < headKeep) seedHead(b, q.p, q.h, norm(add(scale([Math.cos(q.a), 0, Math.sin(q.a)], 1 - 0.8 * sweep), [1, 0, 0], 1.4 * sweep)), hr.fork(`h${k}`), q.at.phase, q.tint, headPlan, st.spike, st.spikeletSize, st.plume, more);
    });
    return assemble({ blades: b.build() });
  }
  for (let k = 0; k < heads && placed.length; k++) {
    const at = placed[Math.min(placed.length - 1, Math.floor(hr.float() * placed.length))];
    const a = hr.range(0, Math.PI * 2);
    if (hash01(k, 1, 6, seed) < headKeep) seedHead(b, at.p, H * hr.range(1.2, 1.6), [Math.cos(a), 0, Math.sin(a)], hr.fork(`h${k}`), at.phase, lerp(hr.range(0.6, 0.95), 0.93, st.spike), headPlan, st.spike, st.spikeletSize, st.plume, more);
  }
  return assemble({ blades: b.build() });
}
