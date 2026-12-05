// Underwater plants and coral (the `aquatic` kind): kelp, smaller seaweeds and a freshwater milfoil, branching and
// table corals, brain coral, sea fans and sea whips.
//
// Method. Every stem, stipe, float, bladder and coral branch is a tube along a sampled centre line, framed by
// rotation-minimising frames (Bloomenthal, "Calculation of Reference Frames Along a Space Curve", Graphics Gems,
// 1990; kit.ts's tube). Each centre line is grown by steps, its direction turned a share of the way toward a target
// each step (a tropism, after Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants", 1990): toward the
// light and the water's surface for kelp and weed, downstream with the current, upward for staghorn coral, outward in
// one plane for a table coral's plate and a sea fan. Coral branches fork along each axis, every fork starting a
// lateral axis of one order more (Kaandorp, "Fractal Modelling: Growth and Form in Biology", 1994, models stony and
// gorgonian corals as such branching axes; a sea fan's net is closed by joining near neighbouring branches, the
// anastomoses Kaandorp describes for Gorgonia). Blades and fronds are flat strips whose uvs lie on the opaque middle
// of one painted leaf of the leaf atlas, so its colour and midrib fill them with no painted outline: their outline is
// the geometry's own, long and tapering for kelp, ruffled at the edges by `crinkle`.
// The forms (after Dayton, "Ecology of kelp communities", 1985; Lüning, "Seaweeds: their environment, biogeography
// and ecophysiology", 1990; Veron, "Corals of the World", 2000):
//  - giant kelp (Macrocystis): stipes from a holdfast of branching haptera rise to the surface and lie over it as a
//    canopy, each carrying blades along its length, a gas float (pneumatocyst) at each blade's base; bull kelp
//    (Nereocystis): one long stipe thickening upward to a large float, a tuft of long strap blades streaming from it;
//  - bladderwrack (Fucus): flat fronds forking in their own plane, a midrib, paired air bladders either side of it;
//    dulse (Palmaria): the same with wide lobes widening to each fork and no bladders; sea lettuce (Ulva): thin broad
//    sheets ruffled at the edges; water-milfoil (Myriophyllum): upright stems with whorls of feathery leaves;
//  - staghorn coral (Acropora cervicornis): cylindrical branches forking upward, blunt tips; `plate` turns it to a
//    spreading bush and, from 0.5, a table coral: a stout stalk under a flat plate of branches radiating outward, short
//    upright branchlets on the plate;
//  - brain coral (Diploria): a dome whose meandering ridges and valleys are a reaction-diffusion pattern grown on the
//    dome's own grid (Turing, "The Chemical Basis of Morphogenesis", 1952; the Gray-Scott equations in Pearson,
//    "Complex Patterns in a Simple System", Science 261, 1993), laid on a disk by the concentric map of Shirley and
//    Chiu, "A Low Distortion Map Between Disk and Square", 1997; the valleys are cut into the geometry and darkened by
//    occlusion;
//  - sea fan (Gorgonia): a short stalk, then a flat net of fine branches in one plane; sea whip: a few long
//    unbranched whips.
// Parts: stems, stipes, floats, bladders and coral are `bark` (the skin material in @foliage/three); blades, fronds,
// sheets and milfoil leaves `leaves` (the leaf material). Wind: kelp, weed, fans and whips carry the plant's height
// share in x and a small branch weight, all near one phase, so the whole plant sways slowly as one in the swell; their
// blades take only a little flutter. Stony coral is still: every wind weight 0.
import { assemble, MeshBuilder, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { AquaticStructure, Foliage } from './recipe';
import { add, atlasCell, atlasLeaf, cardHalfWidth, clamp, cross, dot, GOLDEN, lerp, norm, perpendicular, RAD, rotate, scale, smooth, sub, tube, UP, type V, type Wind } from './kit';

const Z: Wind = [0, 0, 0, 0], TAU = 2 * Math.PI, CURRENT: V = [1, 0, 0];

/** What every form's builders share. */
interface Ctx { skin: MeshBuilder; leaf: MeshBuilder; s: AquaticStructure; f: Foliage; D: number; q: number; H: number; still: boolean; band: number }

/** A vertex's wind: its height share, a branch weight by place along its stem, the stem's phase (all close, so the
 * plant moves as one), and a flutter weight. Zero on stony coral. */
const windAt = (x: Ctx, p: V, along: number, phase: number, flutter: number): Wind =>
  x.still ? Z : [clamp(p[1] / x.H, 0, 1), along * 0.3, phase, flutter];

/** A centre line grown by `n` steps of `step` metres from `p`, its direction turned toward `target(p, dir, i)` by
 * `turn` of the way each step at full detail, `n0` steps (fewer, larger steps at lower detail turn as far in all). */
function grown(p: V, dir: V, n: number, step: number, turn: number, n0: number, target: (p: V, d: V, i: number) => V): V[] {
  const pts: V[] = [p];
  turn = 1 - Math.pow(1 - turn, n0 / n);
  let d = dir;
  for (let i = 0; i < n; i++) {
    d = norm(add(scale(d, 1 - turn), target(p, d, i), turn));
    p = add(p, d, step);
    pts.push(p);
  }
  return pts;
}

/** The point a share t (0..1) of the way along a polyline, by index, and its direction there. */
function along(pts: V[], t: number): [V, V] {
  const f = clamp(t, 0, 1) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)), k = f - i;
  const a = pts[i], b = pts[i + 1];
  return [add(a, sub(b, a), k), norm(sub(b, a))];
}

/** Sets `tint` on the skin's vertices from `start` on by `f(vertex)`: a tip, lip or growth-edge share 0..1 that the skin
 * paints toward surface.barkAccent by `tips` (T-976). Only where `tips` is above 0, so older recipes are unchanged. */
function tints(x: Ctx, start: number, f: (v: number) => number) { if (x.s.tips > 0) for (let v = start; v < x.skin.vertexCount; v++) x.skin.setTint(v, f(v)); }

/** A closed rounded body (a float, a bladder) from `a` along unit `dir`, `length` long and `r` at its widest. */
function blob(x: Ctx, a: V, dir: V, length: number, r: number, sides: number, w: Wind, occ: number) {
  const n = sides >= 5 ? 5 : 3, pts: V[] = [], rad: number[] = [];
  for (let i = 0; i < n; i++) { const t = i / (n - 1); pts.push(add(a, dir, length * t * 0.9)); rad.push(r * Math.max(0.12, Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * t)), 0.7))); }
  tube(x.skin, pts, rad, sides, () => w, () => occ);
}

/** A holdfast: a knot of branching rootlike haptera gripping the bottom round `c`, `reach` across. */
function holdfast(x: Ctx, c: V, reach: number, r: number, rng: Random) {
  const n = Math.max(3, Math.round(9 * x.q));
  blob(x, add(c, UP, -0.02 * reach), UP, reach * 0.35, reach * 0.22, Math.max(4, Math.round(7 * x.q)), Z, 0.55);
  for (let k = 0; k < n; k++) {
    const a = k * GOLDEN + rng.range(-0.3, 0.3), out: V = [Math.cos(a), 0, Math.sin(a)], L = reach * rng.range(0.35, 0.55);
    const p0 = add(c, UP, reach * rng.range(0.05, 0.25));
    tube(x.skin, [p0, add(add(p0, out, L * 0.55), UP, reach * 0.02), add(add(p0, out, L), UP, -p0[1] - reach * 0.04)], [r, r * 0.75, r * 0.45], 3, () => Z, () => 0.5);
  }
}

/**
 * A flat blade or frond: rows along centre points `c`, `cols` (3 or 5) across. `hw(i)` is row i's half-width, `ref`
 * the direction its face turns toward, `twist` radians it turns about its length tip to root, `ruffle(i, x)` the lift
 * of its edge (x −1..1 across) along its face. The uvs lie on the opaque middle of one atlas leaf.
 */
function blade(x: Ctx, c: V[], hw: (i: number) => number, ref: V, twist: number, ruffle: (i: number, xs: number) => number, cols: number, look: { tint: number; occ: number; along: number; phase: number }, rng: Random) {
  const rows = c.length, { u0, v0, cell } = atlasCell(rng.float(), rng.float()), b = x.leaf;
  const P: V[][] = [], S: V[] = [], F: V[] = [];
  for (let i = 0; i < rows; i++) {
    const t = norm(sub(c[Math.min(rows - 1, i + 1)], c[Math.max(0, i - 1)]));
    let f = norm(sub(ref, scale(t, dot(ref, t))), perpendicular(t));
    f = rotate(f, t, (twist * i) / Math.max(1, rows - 1));
    const s = cross(t, f);
    S.push(s); F.push(f);
    const r: V[] = [];
    for (let j = 0; j < cols; j++) { const xs = -1 + (2 * j) / (cols - 1); r.push(add(add(c[i], s, xs * hw(i)), f, ruffle(i, xs))); }
    P.push(r);
  }
  const start = b.vertexCount;
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
    const xs = -1 + (2 * j) / (cols - 1), p = P[i][j];
    // (the face's normal from the strip's own shape, turned to its face side)
    const ac = sub(P[i][Math.min(cols - 1, j + 1)], P[i][Math.max(0, j - 1)]), al = sub(P[Math.min(rows - 1, i + 1)][j], P[Math.max(0, i - 1)][j]);
    let n = norm(cross(ac, al), F[i]);
    if (dot(n, F[i]) < 0) n = scale(n, -1);
    const w = windAt(x, p, look.along, look.phase, 0.12 * Math.abs(xs) + 0.1 * (i / (rows - 1)));
    const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], u0 + cell * (0.5 + xs * x.band), v0 + cell * (0.3 + (0.4 * i) / (rows - 1)), w[0], w[1], w[2], w[3]);
    b.setOcclusion(v, look.occ * lerp(0.85, 1, i / (rows - 1)));
    b.setTint(v, look.tint);
  }
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols - 1; j++) {
    const a = start + i * cols + j, n = norm(add(F[i], F[i + 1]));
    b.triangleFacing(a, a + 1, a + cols + 1, n);
    b.triangleFacing(a, a + cols + 1, a + cols, n);
  }
}

/** A blade's centre line from `p`, `L` long, setting out along `d0` and drifting toward `trail` over its first part. */
const bladeLine = (p: V, d0: V, trail: V, L: number, rows: number) => {
  const c: V[] = [p];
  for (let i = 1; i < rows; i++) { const v = i / (rows - 1); c.push(add(c[i - 1], norm(add(scale(d0, 1 - smooth(0, 0.6, v)), trail, smooth(0, 0.6, v))), L / (rows - 1))); }
  return c;
};

/** An edge ruffle: the edges lifted up and down row by row (a crinkled kelp blade), `amp` metres at the edge. */
const crinkled = (amp: number, phase: number) => (i: number, xs: number) => amp * Math.abs(xs) * Math.sin(i * 2.2 + phase + xs * 1.3);

// ---- kelp ----

function kelp(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, bull = s.variant === 'bull';
  holdfast(x, [0, 0, 0], s.spread * 0.4, Math.max(0.004, s.radius * 0.9), rng.fork('hold'));
  if (s.variant === 'sugar' || s.variant === 'oar') return strapKelp(x, rng);
  if (bull) {
    for (let k = 0; k < s.stems; k++) {
      const r = rng.fork(`stipe${k}`), a = k * GOLDEN + r.range(-0.4, 0.4), out: V = [Math.cos(a), 0, Math.sin(a)];
      bullStipe(x, add([0, s.spread * 0.06, 0], out, s.spread * 0.08 * r.float()), out, k === 0 ? H : H * r.range(0.8, 1), r.range(0, 0.12), r);
    }
    return;
  }
  // (giant kelp: the stipes rise together as one column, winding round each other about its axis and leaning a little
  // downstream, each to its own height; there they turn over and run along the surface, fanned out downstream into a
  // mat. Blades hang all along them, each on a small float, every Lt / blades metres)
  const col = s.spread * 0.3, twist = (TAU * 1.5) / H, n1 = Math.max(4, Math.round(26 * Math.pow(D, 0.7))), n2 = Math.max(2, Math.round(8 * Math.pow(D, 0.7)));
  for (let k = 0; k < s.stems; k++) {
    const r = rng.fork(`stipe${k}`), a0 = (k / s.stems) * TAU + r.range(-0.3, 0.3), rk = col * r.range(0.35, 1), phase = r.range(0, 0.08);
    const Hi = H * (1 - 0.06 * s.canopy) * (k === 0 ? 1 : r.range(0.84, 1)), C = H * s.canopy * r.range(0.7, 1.1), fan = r.range(-1.2, 1.2);
    const pts: V[] = [];
    for (let i = 0; i <= n1; i++) {
      const y = (Hi * i) / n1, a = a0 + twist * y, rr = rk * (1 + 0.6 * y / H);
      pts.push([rr * Math.cos(a) + s.current * 0.08 * y * (y / H), y, rr * Math.sin(a)]);
    }
    const top = pts[n1], lie: V = norm([Math.cos(fan * (0.4 + 0.6 * s.current)), 0, Math.sin(fan * 0.6)]);
    for (let i = 1; i <= n2; i++) { const t = i / n2; pts.push(add(add(top, lie, C * t), UP, -0.04 * H * t * t + 0.02 * H * Math.sin(Math.PI * t))); }
    const n = pts.length - 1;
    tube(x.skin, pts, pts.map((_, i) => s.radius * lerp(1, 0.6, i / n)), 3, (i) => windAt(x, pts[i], i / n, phase, 0), (i) => lerp(0.55, 1, pts[i][1] / H));
    // (T-994: below detail 0.56 a blade was two rows, a straight stick along the current, and a stood kelp read as a
    // dark ladder of sticks. Now it keeps three rows, so its droop, but two columns, the same four triangles, and the
    // fewer blades are broader and a little longer to keep the plant's leaf area: area falls as blades / B)
    // (T-1003: the blades stood out stiffly in an even ladder. Now, after the drawings and photographs of Macrocystis in
    // North, "The biology of giant kelp beds (Macrocystis) in California", 1971, and Dayton 1985: each leaves its float
    // close along the stipe and hangs off it, bent by its own seeded phase between buoyed up and drooping and streamed
    // downstream by its own share of the current; the spacing is irregular (each blade anywhere in its slot), and they
    // crowd toward the top, where the stipes turn over into the canopy (the slot share eased by 1 - (1 - u)^1.6). At
    // full detail a blade is four rows long, so the bend shows)
    // (T-1010: at scene and ground detail the fewer blades still read as short sticks: a blade there now takes the whole
    // leaf area of the blades it stands for (area kept as blades / B, to six), more of it in width than in length (width
    // as its 0.6th power, length its 0.4th), so a blade of a 0.3 kelp is about 19 cm wide and 85 cm long and reads as a
    // blade at 5 m; and the float is kept, a small bead, down to detail 0.15. A Macrocystis blade is 30-80 cm long and
    // 6-17 cm wide, wrinkled, on a float 2-3 cm long: North 1971; Abbott and Hollenberg, "Marine Algae of California", 1976)
    const B = Math.max(2, Math.round(s.blades * Math.pow(D, 0.85))), rows = q > 0.75 ? 4 : 2, low = rows < 3, A = Math.min(6, s.blades / B), gw = Math.pow(A, 0.6), gl = Math.pow(A, 0.4);
    for (let j = 0; j < B; j++) {
      const rr = r.fork(`b${j}`), u = clamp((j + rr.range(0.05, 0.95)) / B, 0, 1), t = lerp(0.04, 0.99, 1 - Math.pow(1 - u, 1.6)), [P, tan] = along(pts, t);
      const surf = P[1] > Hi - 0.05 * H, o0 = norm(rotate(perpendicular(tan), tan, j * 2.4 + rr.range(-0.6, 0.6)));
      // (T-1021: on the surface the blades stuck out from the canopy's stipes every way, a spray of thin sticks seen from
      // below. A Macrocystis canopy is a mat: the blades lie flat on the water to either side of the stipe in turn,
      // streaming downstream along it and overlapping the next (North 1971; Foster and Schiel, "The ecology of giant
      // kelp forests in California", 1985). So there each leaves from one side or the other, level, faces up, and
      // trails along the stipe, broader by 1.6 than one in the water column (the canopy's blades are its largest), and the
      // stipes fan out across the current in a narrower spread (0.7 rad either side, from 1.2), so the mat closes)
      const o = surf ? norm(scale(cross(UP, tan), j % 2 ? 1 : -1), o0) : o0;
      const hang = rr.fork('hang'), ph = hang.range(0, TAU), lift = 0.15 + 0.55 * Math.sin(ph), flow = (0.3 + s.current) * hang.range(0.6, 1.4);
      // (blades leave the float close along the stipe, then hang and stream in the water; on the surface they lie on it)
      // (T-1010: at low detail the big blades stood straight out as a ladder of slabs: there each lies close along its
      // stipe, buoyed up along it and leaning out a little and downstream, so a stood kelp reads as a leafy column)
      const d0 = surf ? norm(add(add(tan, o, 0.6), UP, 0.04)) : low ? norm(add(scale(tan, 1.3), o, 0.6)) : norm(add(scale(tan, 0.7), o, 1));
      const trail = surf ? norm(add(add(add(tan, CURRENT, 0.3), o, 0.18), UP, -0.03 + 0.03 * Math.sin(ph))) : low ? norm(add(add(add(scale(tan, 1.1), CURRENT, 0.5 * flow), o, 0.45), UP, 0.15 * Math.sin(ph))) : norm(add(add(scale(CURRENT, flow), UP, lift), o, 0.45));
      const w = windAt(x, P, t, phase, 0), rb = 0.004 + 0.016 * s.bulb, start = add(P, o, s.radius * 0.8);
      let p0 = start;
      if (s.bulb > 0 && D >= 0.15) {
        tube(x.skin, [start, add(start, d0, rb * 2)], [rb, rb * 0.8], 3, () => w, () => 0.8);
        p0 = add(start, d0, rb * 2.6);
      }
      const L = s.bladeLength * rr.range(0.7, 1.2) * (1 - 0.5 * smooth(0.9, 1, t)) * gl, W = s.bladeWidth * 0.5 * rr.range(0.8, 1.2) * gw * (surf ? 1.6 : 1), br = low ? 3 : rows;
      blade(x, bladeLine(p0, d0, trail, L, br), (i) => { const v = i / (br - 1); return W * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.15 + 0.85 * v)) + (v === 1 ? (low ? -0.1 : 0.15) : 0)); },
        surf ? UP : cross(tan, o), rr.range(-1, 1) * (surf ? 0.3 : 1), crinkled(s.crinkle * W * 0.5, rr.range(0, TAU)), low ? 2 : 3, { tint: rr.float() * 0.8, occ: lerp(0.78, 1, P[1] / H), along: t, phase }, rr);
    }
  }
}

/** Bull kelp: one stipe thickening steadily from pencil-thin at the holdfast to `radius` at the top, a large hollow
 * float there, and a mass of long strap blades streaming from it downstream. */
function bullStipe(x: Ctx, base: V, out: V, L: number, phase: number, r: Random) {
  const { s, H, q, D } = x, n = Math.max(6, Math.round(28 * q));
  const pts = grown(base, norm(add(UP, out, 0.1)), n, L / n, 0.12, 28, (p) => norm(add(UP, CURRENT, s.current * 0.4 * smooth(0, L, p[1]))));
  tube(x.skin, pts, pts.map((_, i) => s.radius * lerp(0.12, 1, Math.pow(i / n, 0.7))), Math.max(4, Math.round(7 * q)), (i) => windAt(x, pts[i], i / n, phase, 0), (i) => lerp(0.6, 1, pts[i][1] / H));
  const top = pts[n], dir = norm(sub(pts[n], pts[n - 1])), rf = 0.02 + 0.08 * s.bulb, w = windAt(x, top, 1, phase, 0);
  blob(x, add(top, dir, -rf * 0.4), dir, rf * 2.3, rf, Math.max(5, Math.round(10 * q)), w, 1);
  const B = Math.max(3, Math.round(s.blades * Math.pow(D, 0.5))), rows = Math.max(3, Math.round(12 * Math.pow(D, 0.5)));
  for (let j = 0; j < B; j++) {
    const rr = r.fork(`b${j}`), o = norm(rotate(perpendicular(dir), dir, j * GOLDEN));
    const p0 = add(add(top, dir, rf * 1.7), o, rf * 0.35), d0 = norm(add(add(dir, o, 0.7), CURRENT, 0.8));
    // (all streaming to one side, downstream, a little spread and sinking as they go)
    const trail = norm(add(add(scale(CURRENT, 1.2 + s.current), o, 0.3), UP, -0.12 + 0.12 * rr.float()));
    const Lb = s.bladeLength * rr.range(0.75, 1.1), W = s.bladeWidth * 0.5 * rr.range(0.8, 1.2);
    blade(x, bladeLine(p0, d0, trail, Lb, rows), (i) => { const v = i / (rows - 1); return W * (0.3 + 0.7 * smooth(0, 0.08, v)) * (1 - 0.8 * smooth(0.8, 1, v)); },
      UP, rr.range(-1.5, 1.5), crinkled(s.crinkle * W * 0.5, rr.range(0, TAU)), 3, { tint: rr.float() * 0.8, occ: 1, along: 1, phase }, rr);
  }
}

/**
 * Sugar kelp (Saccharina latissima) and oarweed (Laminaria digitata) (T-977; Lüning 1990): `stems` plants from one
 * holdfast. Sugar kelp: a short stipe, then one long undivided blade `bladeLength` long and `bladeWidth` wide, its
 * edges frilled and its middle blistered by `crinkle`, streaming downstream. Oarweed: a stiff stipe a third of the height
 * standing upright, then a broad palm split into `blades` straps fanned in one plane, bowed over by the current.
 */
function strapKelp(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, oar = s.variant === 'oar', rows = Math.max(4, Math.round(22 * Math.pow(D, 0.5))), cols = D > 0.3 ? 5 : 3;
  for (let k = 0; k < s.stems; k++) {
    const r = rng.fork(`k${k}`), a = k * GOLDEN + r.range(-0.4, 0.4), out: V = [Math.cos(a), 0, Math.sin(a)], phase = r.range(0, 0.1);
    const St = H * (oar ? r.range(0.25, 0.4) : 0.05), n = Math.max(3, Math.round(8 * q));
    const pts = grown(add([0, 0.01, 0], out, s.spread * 0.1), norm(add(UP, out, 0.25)), n, St / n, 0.15, 8, () => norm(add(add(UP, CURRENT, 0.3 * s.current), out, 0.1)));
    tube(x.skin, pts, pts.map((_, i) => s.radius * lerp(1, 0.75, i / n)), Math.max(4, Math.round(7 * q)), (i) => windAt(x, pts[i], i / n * 0.4, phase, 0), () => 0.7);
    const top = pts[n], d = norm(sub(pts[n], pts[n - 1])), face = norm(cross(d, cross(out, d)), out), side = norm(cross(face, d));
    const ph = r.range(0, TAU), ph2 = r.range(0, TAU), look = { tint: r.float() * 0.8, occ: 0.9, along: 1, phase };
    if (!oar) {
      const L = s.bladeLength * (k ? r.range(0.6, 1) : 1), W = s.bladeWidth * 0.5 * r.range(0.85, 1.1), amp = s.crinkle * W * 0.35;
      const trail = norm(add(add(scale(CURRENT, 0.5 + s.current), UP, 0.35), out, 0.4));
      // (frilled edges, and the blistered middle (bullations) of a sheltered sugar kelp, both by crinkle)
      blade(x, bladeLine(top, d, trail, L, rows), (i) => { const v = i / (rows - 1); return W * (0.2 + 0.8 * smooth(0, 0.12, v)) * (1 - 0.75 * smooth(0.82, 1, v)); }, face, r.range(-0.8, 0.8),
        (i, xs) => amp * (Math.pow(Math.abs(xs), 1.5) * Math.sin(i * 2.6 + ph + xs * 1.3) + 0.45 * (1 - Math.abs(xs)) * Math.sin(i * 1.4 + ph2) * Math.sin(xs * 3 + ph)), cols, look, r);
      continue;
    }
    const m = Math.max(2, s.blades), Wd = s.bladeWidth * 0.5 / m * 1.5, pl = s.bladeLength * 0.16, Wp = s.bladeWidth * 0.5;
    // (T-979: first the undivided palm, a wedge widening from the stipe's top to the blade's full width, then the straps
    // from its end, side by side across it, spreading and drooping over in the water)
    const palm = bladeLine(top, d, d, pl, 4), pe = palm[3];
    blade(x, palm, (i) => Wp * lerp(0.12, 1, Math.sqrt(i / 3)), face, 0, () => 0, 3, look, r);
    for (let j = 0; j < m; j++) {
      const rr = r.fork(`d${j}`), f = lerp(-0.7, 0.7, j / (m - 1)), d0 = norm(add(d, side, Math.tan(f) * 0.5)), L = s.bladeLength * rr.range(0.8, 1.05);
      const trail = norm(add(add(scale(CURRENT, 0.3 + s.current), UP, -0.35), side, f * 0.8)), sr = Math.max(4, Math.round(rows * 0.7));
      blade(x, bladeLine(add(pe, side, (f / 0.7) * Wp * 0.85), d0, trail, L, sr), (i) => { const v = i / (sr - 1); return Wd * (1 - 0.7 * smooth(0.8, 1, v)); },
        face, rr.range(-0.5, 0.5), crinkled(s.crinkle * Wd * 0.4, rr.range(0, TAU)), 3, { ...look, tint: rr.float() * 0.8 }, rr);
    }
  }
}

// ---- smaller seaweeds ----

function weed(x: Ctx, rng: Random) {
  const { s, H } = x;
  if (s.variant === 'seagrass') return seagrass(x, rng);
  if (s.variant === 'sargassum') { holdfast(x, [0, 0, 0], Math.min(0.06, s.spread * 0.3), s.radius, rng.fork('hold')); return sargassum(x, rng); }
  holdfast(x, [0, 0, 0], Math.min(0.08, s.spread * 0.3), s.radius * 0.8, rng.fork('hold'));
  if (s.variant === 'milfoil') return milfoil(x, rng);
  for (let k = 0; k < s.stems; k++) {
    const r = rng.fork(`frond${k}`), a = k * GOLDEN + r.range(-0.4, 0.4), out: V = [Math.cos(a), 0, Math.sin(a)];
    if (s.variant === 'lettuce') { sheet(x, out, k, r); continue; }
    // (a wrack's or dulse's frond: a short stipe, then flat forking in its own plane)
    const lean = r.range(10, 35) * RAD, d = norm(add(add(scale(UP, Math.cos(lean)), out, Math.sin(lean)), CURRENT, 0.3 * s.current));
    const base: V = add([0, 0.01, 0], out, s.spread * 0.05), stipe = H * 0.08;
    tube(x.skin, [base, add(base, d, stipe * 0.5), add(base, d, stipe)], [s.radius, s.radius * 0.9, s.radius * 0.85], Math.max(3, Math.round(5 * x.q)), (i) => windAt(x, base, i / 2, 0, 0), () => 0.7);
    const F = s.forks, sum = (1 - Math.pow(0.82, F + 1)) / 0.18;
    fork(x, add(base, d, stipe * 0.9), d, norm(cross(d, perpendicular(d))), (H * 0.95 - stipe) / sum, 0, r.fork('f'));
  }
}

/** One segment of a forking flat frond and, below the last order, its two forks. */
function fork(x: Ctx, p: V, d: V, plane: V, L: number, level: number, rng: Random) {
  const { s, H } = x, F = s.forks, tip = level >= F, dulse = s.variant === 'dulse', W = s.bladeWidth * 0.5 * (dulse ? 1 : Math.pow(0.95, level));
  // (T-979: dulse's last segments widen to broad lobes closing in a round end, so more rows there; each segment
  // starts narrow at its fork, from a third of its width at the stipe)
  const rows = Math.max(dulse && tip ? 4 : 2, Math.round((dulse && tip ? 7 : 4) * Math.pow(x.D, 0.4))), up = norm(add(UP, CURRENT, 0.4 * s.current));
  const c = grown(p, d, rows - 1, L / (rows - 1), 0.12, 3, () => up);
  const hw = (i: number) => { const v = i / (rows - 1); return dulse ? W * (tip ? (0.6 + 0.6 * Math.sin(Math.PI * 0.6 * v)) * Math.max(0.2, Math.sqrt(1 - smooth(0.7, 1, v) ** 2)) : lerp(level ? 0.55 : 0.3, 1, v)) : W * (tip ? 1 - 0.7 * smooth(0.5, 1, v) : 1); };
  const t = clamp(p[1] / H, 0, 1);
  blade(x, c, hw, plane, 0, crinkled(s.crinkle * W * 0.35, rng.range(0, TAU)), 3, { tint: 0.15 + 0.3 * rng.float(), occ: lerp(0.65, 1, t), along: t, phase: 0.02 * level }, rng);
  // (paired air bladders either side of the midrib, on the inner forks)
  if (!dulse && s.bulb > 0 && level >= 1 && !tip && rng.chance(0.6)) {
    const [m, tm] = along(c, 0.45), side = norm(cross(tm, plane)), rb = W * (0.35 + 0.35 * s.bulb), w = windAt(x, m, t, 0.02 * level, 0);
    for (const k of [-1, 1]) blob(x, add(add(m, side, k * W * 0.5), tm, -rb * 1.3), tm, rb * 2.6, rb, Math.max(3, Math.round(4 * x.q)), w, 0.85);
  }
  if (tip) return;
  const end = c[rows - 1], de = norm(sub(end, c[rows - 2]));
  for (const k of [-1, 1]) {
    const pl = rotate(plane, de, rng.range(-0.25, 0.25));
    fork(x, end, norm(rotate(de, pl, k * rng.range(18, 32) * RAD)), pl, L * 0.82, level + 1, rng.fork(`${k}`));
  }
}

/** A sea lettuce sheet: thin, broad and rounded, ruffled most at its edges, rising and leaning out from the base. */
function sheet(x: Ctx, out: V, k: number, r: Random) {
  // (fine enough that the ruffles are smooth waves: up to 16 rows and 9 columns, sampled from smooth sines)
  const { s, H } = x, rows = Math.max(3, Math.round(16 * Math.pow(x.D, 0.5))), cols = x.D > 0.45 ? 9 : x.D > 0.15 ? 5 : 3;
  // (T-977: sea lettuce's sheets stand up in the water, leaning 25-55 degrees, not lying on the bottom)
  // (T-979: a standing tuft: 8-30 degrees from upright, bowing only a little outward)
  const lean = r.range(8, 30) * RAD, d = norm(add(scale(UP, Math.cos(lean)), out, Math.sin(lean)));
  const L = H * (k === 0 ? 1 : r.range(0.55, 1)), W = s.bladeWidth * 0.5 * r.range(0.75, 1.2);
  // (T-977: the centre line a curve sampled at each row, the same at every detail, bending toward its target)
  const tg = norm(add(add(out, UP, 1.2), CURRENT, 0.3 * s.current)), c = Array.from({ length: rows }, (_, i): V => { const v = i / (rows - 1); return add(add([0, 0.005, 0], d, L * v), sub(tg, d), L * 0.4 * v * v); });
  const ph = r.range(0, TAU), ph2 = r.range(0, TAU), ph3 = r.range(0, TAU), amp = s.crinkle * W * 0.22, lobes = r.range(2.5, 4.5);
  // (a rounded lobed outline, and edge waves at three frequencies along the margin, fading toward the midline)
  blade(x, c, (i) => { const v = i / (rows - 1); return W * Math.max(0.12, Math.pow(Math.sin(Math.PI * (0.05 + 0.8 * v)), 0.5)) * (1 - 0.45 * smooth(0.85, 1, v)) * (1 + 0.1 * Math.sin(v * lobes * TAU + ph3)); }, out, r.range(-0.4, 0.4),
    (i, xs) => { const v = i / (rows - 1), e = Math.pow(Math.abs(xs), 1.6); return amp * (e * (Math.sin(v * 13 + xs * 2 + ph) + 0.5 * Math.sin(v * 27 + xs + ph2) + 0.25 * Math.sin(v * 21 + xs * 3 + ph3)) + 0.3 * v * Math.sin(xs * 3 + ph2)); },
    cols, { tint: r.float() * 0.8, occ: 0.9, along: 0.5, phase: 0 }, r);
}

/**
 * A seagrass bed (T-977; Thalassia, Zostera: den Hartog, "The Sea-grasses of the World", 1970): creeping rhizomes `radius`
 * thick running across a patch `spread` wide, one for every five shoots, each wandering a little; along them `stems`
 * shoots evenly spaced, each a short sheath and a fan of `blades` strap blades in one plane, `bladeLength` long and
 * `bladeWidth` wide, flat, parallel-sided, with rounded tips, rising and bowing downstream by `current`. The rhizome is
 * still; the blades sway in the surge.
 */
function seagrass(x: Ctx, rng: Random) {
  const { s, D } = x, lines = Math.max(1, Math.round(s.stems / 5)), rows = Math.max(3, Math.round(12 * Math.pow(D, 0.75))), nb = Math.max(1, Math.round(s.blades * Math.min(1, 0.4 + 0.6 * D)));
  let shoot = 0;
  for (let l = 0; l < lines; l++) {
    const r = rng.fork(`rh${l}`), per = Math.ceil((s.stems - shoot) / (lines - l)), a0 = r.range(0, TAU), Lr = s.spread * r.range(0.6, 0.9);
    const c0: V = [r.range(-0.25, 0.25) * s.spread, 0, r.range(-0.25, 0.25) * s.spread], d0: V = [Math.cos(a0), 0, Math.sin(a0)];
    const n = Math.max(3, Math.round(10 * x.q)), wob = r.range(0, TAU);
    const pts = grown(add(add(c0, d0, -Lr / 2), UP, -s.radius * 0.2), d0, n, Lr / n, 0.3, 10, (_p, _d, i) => norm(add(d0, [-d0[2], 0, d0[0]], 0.5 * Math.sin(i * 0.9 + wob))));
    tube(x.skin, pts, pts.map(() => s.radius), D < 0.3 ? 3 : 4, () => Z, () => 0.5);
    for (let k = 0; k < per; k++, shoot++) {
      const rr = r.fork(`s${k}`), [P, t] = along(pts, (k + 0.5) / per), fan = norm([t[0], 0, t[2]], [1, 0, 0]), face = norm(cross(fan, UP), [0, 0, 1]), phase = rr.range(0, 0.15);
      const sh = s.bladeWidth * 2.5;
      if (D >= 0.3) tube(x.skin, [P, add(P, UP, sh)], [s.bladeWidth * 0.55, s.bladeWidth * 0.5], 4, (i) => [0.05 * i, 0, phase, 0], () => 0.6);
      for (let j = 0; j < nb; j++) {
        // (the blades in one plane, alternate, the youngest innermost and shortest; leaning out of the fan a little)
        const side = (j % 2 ? 1 : -1) * (nb > 1 ? 0.15 + 0.6 * (1 - j / nb) : 0), L = s.bladeLength * rr.range(0.55, 1.1) * lerp(1, 0.6, j / nb), W = s.bladeWidth * 0.5 * rr.range(0.85, 1.1);
        const dir = norm(add(add(UP, fan, side), face, rr.range(-0.15, 0.15))), trail = norm(add(add(scale(CURRENT, 0.3 + 1.2 * s.current), UP, 0.5), fan, side * 0.6));
        // (parallel-sided to a blunt end (T-979: a round over a sixth of the length read as a long taper))
        blade(x, bladeLine(add(P, UP, sh * 0.8), dir, trail, L, rows), (i) => { const v = i / (rows - 1); return W * (v < 1 ? 1 : 0.6); },
          face, rr.range(-0.5, 0.5), crinkled(s.crinkle * W * 0.3, rr.range(0, TAU)), 3, { tint: rr.float() * 0.8, occ: 0.8, along: 0.6, phase }, rr);
      }
    }
  }
}

/**
 * Sargassum (T-977; Lüning 1990): `stems` wiry main axes `radius` thick rising from a holdfast, each with `forks` side
 * branches, all set with small toothless lance-shaped leaves `bladeLength` long and `bladeWidth` wide (`blades` to an
 * axis, a spiral by the golden angle) and, by `bulb`, round gas floats on short stalks among them. Sways as one.
 */
function sargassum(x: Ctx, rng: Random) {
  // (below detail 0.15 the leaves are single quads and more of them kept, so the outline holds, and the floats go)
  const { s, H, D } = x, low = D < 0.15, m = Math.max(3, Math.round(s.blades * (low ? 0.5 : D))), rf = 0.002 + 0.004 * s.bulb;
  const axis = (p0: V, d0: V, L: number, depth: number, r: Random) => {
    const n = Math.max(7, Math.round(14 * Math.pow(D, 0.75))), phase = r.range(0, 0.1), up = norm(add(UP, CURRENT, 0.4 * s.current)), wv = r.range(0, TAU), lr = r.fork('leaves');
    const pts = grown(p0, d0, n, L / n, 0.18, 14, (_p, _d, i) => norm(add(up, [Math.cos(wv + (i * 14) / n), 0, Math.sin(wv + (i * 14) / n)], 0.3)));
    tube(x.skin, pts, pts.map(() => s.radius * (depth ? 0.7 : 1)), 3, (i) => windAt(x, pts[i], i / n, phase, 0), () => 0.75);
    const nl = Math.max(2, Math.round(m * L / H));
    for (let j = 0; j < nl; j++) {
      const t = (j + 0.5) / nl, [P, tan] = along(pts, t), o = norm(rotate(perpendicular(tan), tan, j * GOLDEN * TAU / TAU * 2.4)), dir = norm(add(tan, o, 1.4)), w = windAt(x, P, t, phase, 0);
      if (s.bulb > 0 && !low && j % 3 === 1) { const st = add(P, dir, rf * 1.5); tube(x.skin, [P, st], [s.radius * 0.5, s.radius * 0.4], 3, () => w, () => 0.8); blob(x, st, dir, rf * 2, rf, D >= 0.5 ? 5 : 3, w, 0.9); continue; }
      const Lf = s.bladeLength * lr.range(0.7, 1.2), Wf = s.bladeWidth * 0.5;
      blade(x, bladeLine(P, dir, norm(add(dir, up, 0.6)), Lf, low ? 2 : 3), (i) => (low ? Wf * 0.7 : Wf * [0.3, 1, 0.25][i]), norm(cross(dir, o)), 0, () => 0, low ? 2 : 3, { tint: lr.float() * 0.8, occ: lerp(0.6, 1, P[1] / H), along: t, phase }, lr);
    }
    if (depth) return;
    for (let f = 0; f < s.forks; f++) { const [P, tan] = along(pts, lerp(0.2, 0.8, (f + 0.5) / Math.max(1, s.forks))), o = norm(rotate(perpendicular(tan), tan, f * 2.4)); axis(P, norm(add(tan, o, 0.8)), L * r.range(0.35, 0.55), 1, r.fork(`f${f}`)); }
  };
  for (let k = 0; k < s.stems; k++) { const r = rng.fork(`ax${k}`), a = k * GOLDEN, out: V = [Math.cos(a), 0, Math.sin(a)]; axis(add([0, 0.01, 0], out, s.spread * 0.05), norm(add(UP, out, 0.35)), H * (k ? r.range(0.6, 1) : 1), 0, r); }
}

/** Water-milfoil: upright stems with whorls of feathery leaves (painted leaf cards, the atlas's own outline). */
function milfoil(x: Ctx, rng: Random) {
  const { s, H, f, D, q } = x, half = cardHalfWidth(f.leafShape, f.leafAspect), m = clamp(s.blades, 3, 6);
  for (let k = 0; k < s.stems; k++) {
    const r = rng.fork(`stem${k}`), a = k * GOLDEN + r.range(-0.3, 0.3), out: V = [Math.cos(a), 0, Math.sin(a)];
    const Hi = H * (k === 0 ? 1 : r.range(0.6, 1)), n = Math.max(4, Math.round(16 * q)), phase = r.range(0, 0.1);
    const up = norm(add(add(UP, CURRENT, 0.35 * s.current), out, 0.12));
    const pts = grown(add([0, 0.02, 0], out, s.spread * 0.1 * r.float()), norm(add(UP, out, 0.3)), n, Hi / n, 0.2, 16, () => up);
    tube(x.skin, pts, pts.map(() => s.radius), 3, (i) => windAt(x, pts[i], i / n, phase, 0), () => 0.75);
    const nw = Math.max(3, Math.round((Hi / (s.bladeLength * 0.75)) * Math.pow(D, 0.75)));
    for (let w = 0; w < nw; w++) {
      const t = lerp(0.06, 0.995, w / Math.max(1, nw - 1)), [P, tan] = along(pts, t), tipK = smooth(0.8, 1, t);
      const Lf = s.bladeLength * (1 - 0.55 * tipK) / Math.max(0.6, Math.pow(D, 0.15)), rise = lerp(30, 65, tipK) * RAD;
      for (let j = 0; j < m; j++) {
        const o = norm(rotate(perpendicular(tan), tan, (j / m) * TAU + w * 0.7)), dir = norm(add(scale(o, Math.cos(rise)), tan, Math.sin(rise)));
        const s0 = norm(cross(dir, tan)), side = rotate(s0, dir, 1.1), face = norm(cross(side, dir)), cell = atlasCell(r.float(), r.float()), wd = windAt(x, P, t, phase, 0.15);
        atlasLeaf(x.leaf, 2, Lf, half, 0, (v) => add(add(P, dir, Lf * v), UP, -Lf * 0.12 * v * v), () => face, () => side,
          { ...cell, tint: r.float() * 0.8, occ: () => lerp(0.6, 1, t), wind: (v) => [wd[0], wd[1], wd[2], 0.15 * v] });
      }
    }
  }
}

// ---- corals ----

/** One branch axis of a coral: its centre line, its radii, and its order (0 the main stems). */
interface Axis { pts: V[]; rad: number[]; level: number }

/**
 * Grows a branching axis from `p` along `d`: `forks` fork points along it, each starting a lateral axis (turned `angle`
 * about an axis `about(d)`) with one fork fewer; between them `steps` steps, the direction turned toward `target`.
 */
function axisTree(out: Axis[], p: V, d: V, L: number, r: number, forks: number, level: number, o: { steps: number; turn: number; taper: number; angle: () => number; about: (d: V) => V; target: (p: V, d: V) => V; rngs: Random }) {
  const pts: V[] = [p], rad: number[] = [r], seg = L / (forks + 1), n = (forks + 1) * o.steps;
  let dir = d, side = 1;
  for (let i = 1; i <= n; i++) {
    dir = norm(add(scale(dir, 1 - o.turn), o.target(p, dir), o.turn));
    p = add(p, dir, seg / o.steps);
    pts.push(p); rad.push(r * lerp(1, o.taper, i / n));
    if (i % o.steps === 0 && i < n) {
      // (a fork: the lateral sets off to one side, the axis itself turns a little the other way)
      const ax = o.about(dir), a = o.angle() * side;
      axisTree(out, p, norm(rotate(dir, ax, a)), L * 0.62 * (1 - i / n) + seg, r * 0.82, forks - Math.floor(i / o.steps), level + 1, o);
      dir = norm(rotate(dir, ax, -a * 0.3));
      side = -side;
    }
  }
  out.push({ pts, rad, level });
}

/** The fork orders kept at a detail: one fewer for each halving of detail (by 0.8), so the triangles fall with it. */
const pruned = (forks: number, D: number) => Math.max(0, forks - Math.round(Math.log2(1 / D) * 0.8));

/** Scales a coral's axes about the origin: horizontally by `sx`, vertically by `sy` (radii kept). */
const fit = (axes: Axis[], sx: number, sy: number) => { for (const a of axes) a.pts = a.pts.map((p) => [p[0] * sx, p[1] * sy, p[2] * sx]); };

/** Rounds off an axis's end: rings closing a quarter circle beyond its last point, fewer at lower detail, before the
 * tube's own tip (finger and pillar coral, rope sponge). Pairs of (distance, radius) as shares of the end radius. */
const CAP = [[0.25, 0.97, 0.5, 0.87, 0.72, 0.69, 0.9, 0.42], [0.45, 0.9, 0.85, 0.55], [0.6, 0.75], []];
function roundEnd(a: { pts: V[]; rad: number[] }, q: number, D: number) {
  const n = a.pts.length - 1, d = norm(sub(a.pts[n], a.pts[n - 1])), r = a.rad[n], c = CAP[q > 0.7 ? 0 : q > 0.5 ? 1 : D >= 0.15 ? 2 : 3];
  for (let i = 0; i < c.length; i += 2) { a.pts.push(add(a.pts[n], d, r * c[i])); a.rad.push(r * c[i + 1]); }
}

/** Each axis as a tube, the main ones rounder. */
function coralTubes(x: Ctx, axes: Axis[], sides: (level: number) => number) {
  for (const a of axes) {
    const n = a.pts.length - 1, start = x.skin.vertexCount, row = sides(a.level) + 1;
    tube(x.skin, a.pts, a.rad, sides(a.level), (i) => windAt(x, a.pts[i], (i / n) * Math.min(1, 0.4 + 0.2 * a.level), 0, 0), (i) => lerp(0.55, 1, Math.min(1, a.pts[i][1] / x.H + 0.25 * i / n)));
    // (the growing ends paler: the last two radii of an axis that ends free, and a little with height)
    const end = n - Math.max(1, Math.round(n * 0.25));
    tints(x, start, (v) => { const i = Math.min(n, Math.floor((v - start) / row)); return clamp(0.35 * a.pts[i][1] / x.H + (i >= end ? (i - end + 1) / (n - end + 1) : 0), 0, 1); });
  }
}

/**
 * A tube of elliptical section (T-977): `rw` across in the direction `broad` (made square to the centre line at each
 * point), `rt` through; normals from the ellipse's own gradient. Wound as kit.ts's tube; closed by a fan to a point just
 * past the end.
 */
function flatTube(x: Ctx, pts: V[], rw: number[], rt: number[], broad: V, sides: number, wind: (i: number) => Wind, occ: (i: number) => number, tint: (i: number) => number) {
  const b = x.skin, n = pts.length, row = sides + 1, start = b.vertexCount;
  let arc = 0, t: V = UP;
  for (let i = 0; i < n; i++) {
    t = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    if (i) arc += Math.hypot(...sub(pts[i], pts[i - 1]));
    const u = norm(sub(broad, scale(t, dot(broad, t))), perpendicular(t)), w = cross(t, u), wd = wind(i), o = occ(i), tn = x.s.tips > 0 ? tint(i) : 0;
    for (let j = 0; j <= sides; j++) {
      const a = ((j % sides) / sides) * TAU, c = Math.cos(a), sn = Math.sin(a), p = add(add(pts[i], u, c * rw[i]), w, sn * rt[i]), nn = norm(add(scale(u, c / rw[i]), w, sn / rt[i]));
      const v = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], j / sides, arc, wd[0], wd[1], wd[2], wd[3]);
      b.setOcclusion(v, o);
      if (tn) b.setTint(v, tn);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) { const a = start + i * row + j; b.triangle(a, a + 1, a + row); b.triangle(a + 1, a + row + 1, a + row); }
  const tip = add(pts[n - 1], t, rt[n - 1]), wd = wind(n - 1), apex = b.vertex(tip[0], tip[1], tip[2], t[0], t[1], t[2], 0.5, arc, wd[0], wd[1], wd[2], wd[3]), last = start + (n - 1) * row;
  b.setOcclusion(apex, occ(n - 1));
  if (x.s.tips > 0) b.setTint(apex, tint(n - 1));
  for (let j = 0; j < sides; j++) b.triangle(last + j, last + j + 1, apex);
}

/**
 * Elkhorn coral (Acropora palmata) and blade fire coral (Millepora complanata) (T-977; Veron 2000; Lewis, "The Biology
 * of Millepora", 2006): branches flattened, broadening toward their ends. Elkhorn: `stems` thick trunks leaning out from
 * one base, forking in their own broad plane into flat antler lobes held near level, faces up. Fire coral: `stems` upright
 * blades side by side across `spread`, each forking in its own vertical plane, so they make one crenulated wall.
 * `radius` the branches' thickness; `forks` as for staghorn. Still.
 */
function flatCoral(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, elk = s.variant === 'elkhorn', axes: Axis[] = [], steps = Math.max(1, Math.round(4 * q)), flat: V[] = [];
  const across = (d: V): V => norm(cross(UP, d), [0, 0, 1]);
  // (T-979: an elkhorn's `stems` stout branches rise 25-60 degrees from one base, round at the foot, flattening toward
  // their ends and forking in their broad plane, faces turned up and out, as Acropora palmata's antlers are)
  for (let i = 0; i < s.stems; i++) {
    const r = rng.fork(`s${i}`), a = i * GOLDEN + r.range(-0.3, 0.3), out: V = elk ? [Math.cos(a), 0, Math.sin(a)] : [1, 0, 0];
    const tilt = (elk ? r.range(30, 65) : r.range(-12, 12)) * RAD, d = norm(add(scale(UP, Math.cos(tilt)), out, Math.sin(tilt)));
    const base: V = elk ? add([0, 0, 0], out, s.radius + s.spread * 0.06 * r.float()) : [lerp(-0.4, 0.4, s.stems > 1 ? i / (s.stems - 1) : 0.5) * s.spread, 0, r.range(-0.15, 0.15) * s.spread * 0.2];
    const before = axes.length;
    axisTree(axes, base, d, H * r.range(0.8, 1.1), s.radius, s.forks, 0, {
      // (the turn per step made so that 1, 2 or 4 steps turn as far in all, so the outline holds at every detail)
      steps, turn: 1 - Math.pow(0.8, 4 / steps), taper: elk ? 0.85 : 0.9, angle: () => r.range(elk ? 28 : 18, elk ? 48 : 30) * RAD,
      about: elk ? (dd) => norm(cross(dd, across(dd))) : () => [0, 0, 1],
      target: elk ? (p) => norm(add(norm([p[0], 0, p[2]], out), UP, 0.3)) : () => UP, rngs: r,
    });
    for (let k = before; k < axes.length; k++) flat.push(elk ? across(norm(sub(axes[k].pts[axes[k].pts.length - 1], axes[k].pts[0]))) : [1, 0, 0]);
  }
  let top = 0, wide = 0;
  for (const a of axes) for (const p of a.pts) { top = Math.max(top, p[1]); wide = Math.max(wide, Math.hypot(p[0], p[2])); }
  fit(axes, elk ? s.spread * 0.5 / Math.max(1e-6, wide) : 1, H / Math.max(1e-6, top));
  const sides = Math.max(3, Math.round((elk ? 12 : 10) * Math.pow(D, 0.7))), oc = (p: V, t: number) => lerp(0.55, 1, Math.min(1, p[1] / H + 0.25 * t));
  axes.forEach((a, k) => {
    const n = a.pts.length - 1;
    // (broadening along: an elkhorn's branch from round to three times as wide as thick; a fire coral blade to four)
    // (T-988: a fire coral blade's crest rounded, not cut square: over its last 40 % the width follows a quarter
    // ellipse down to under half, and the apex fan closes the rest, with no rings added; Lewis 2006 figures the blades'
    // tops as rounded lobes)
    const rw = a.rad.map((r, i) => r * (elk ? lerp(a.level ? 1.6 : 1.1, 2.8, i / n) * (1 - 0.45 * smooth(0.8, 1, i / n)) : lerp(2, 4, i / n) * Math.sqrt(1 - 0.8 * Math.max(0, (i / n - 0.6) / 0.4) ** 2)) * (a.level ? 0.85 : 1)), rt = a.rad.map((r, i) => r * (elk ? lerp(a.level ? 0.75 : 1, 0.55, i / n) : 0.45));
    flatTube(x, a.pts, rw, rt, flat[k], sides, () => Z, (i) => oc(a.pts[i], i / n), (i) => clamp(0.3 * a.pts[i][1] / H + smooth(0.6, 1, i / n), 0, 1));
  });
  // (T-979: a fire coral's blades rise from one fused wall along their line, its two halves from the middle out)
  if (!elk) for (const e of [-1, 1]) { const h = H * 0.2, P: V[] = [[0, h, 0], [e * s.spread * 0.3, h, 0], [e * s.spread * 0.45, h * 0.8, 0]]; flatTube(x, P, [h, h, h * 0.7], [s.radius * 0.7, s.radius * 0.7, s.radius * 0.5], UP, sides, () => Z, (i) => oc(P[i], 0), () => 0.3); }
}

function coralBranch(x: Ctx, rng: Random): Axis[] | undefined {
  if (x.s.variant === 'elkhorn' || x.s.variant === 'blade') { flatCoral(x, rng); return; }
  const { s, H, q, D } = x, axes: Axis[] = [], table = s.plate >= 0.5, pil = s.variant === 'pillar', steps = table ? 1 : Math.max(1, Math.round((pil ? 9 : s.variant === 'finger' || s.variant === 'rod' ? 3 : 2) * q));
  const radial = (p: V): V => norm([p[0], 0, p[2]], [1, 0, 0]);
  if (!table) {
    // (staghorn: stems leaning out from the base, forking upward; `plate` up to 0.5 spreads them into a bush)
    // (T-979: pillar coral, Dendrogyra cylindrus (Veron 2000): a finger coral's untapered columns, nearly upright)
    const k = s.plate * 1.6, finger = s.variant === 'finger' || s.variant === 'rod' || pil, fing = s.variant === 'finger' || pil;
    // (finger coral, T-976: the stems rise close-packed over a base a third of the width across, steeply, so the colony
    // branches low and crowded (Porites porites: Veron 2000); staghorn and rods from one point)
    for (let i = 0; i < s.stems; i++) {
      const r = rng.fork(`s${i}`), a = i * GOLDEN, tilt = r.range(fing ? 4 : 12, fing ? (pil ? 9 : 24) + 30 * k : 40 + 30 * k) * RAD * (pil ? 0.5 : 1), out: V = [Math.cos(a), 0, Math.sin(a)];
      axisTree(axes, add([0, 0, 0], out, fing ? s.spread * 0.3 * Math.sqrt((i + 0.5) / s.stems) : s.radius), norm(add(scale(UP, Math.cos(tilt)), out, Math.sin(tilt))), H * r.range(pil ? 0.45 : 0.8, 1.1), s.radius, s.forks, 0, {
        steps, turn: finger ? 1 - Math.pow(0.88, 2 / steps) : 0.12, taper: finger ? 1 : 0.8, angle: () => r.range(28, 48) * RAD, about: (d) => norm(rotate(perpendicular(d), d, r.range(0, TAU))),
        target: (p) => norm(add(scale(UP, 1 - 0.6 * k), radial(p), k)), rngs: r,
      });
    }
    let top = 0, wide = 0;
    for (const a of axes) for (const p of a.pts) { top = Math.max(top, p[1]); wide = Math.max(wide, Math.hypot(p[0], p[2])); }
    fit(axes, Math.min(H / Math.max(1e-6, top), s.spread * 0.5 / Math.max(1e-6, wide)), H / Math.max(1e-6, top));
    // (finger coral, T-973: untapered fingers with round ends, a quarter circle of rings before the tube's own tip)
    if (finger) for (const a of axes) {
      // (slightly knobbly: each ring's radius a little up or down, seeded by its place; T-979: a pillar's columns
      // knobbly at two scales and flared at the foot)
      a.rad = a.rad.map((r, i) => r * (1 + (fing ? 0.16 : 0.1) * Math.sin(i * 2.3 + a.pts[0][0] * 97 + a.pts[0][2] * 61) + (pil ? 0.08 * Math.sin(i * 0.9 + a.pts[0][2] * 41) + 0.3 * smooth(2, 0, i) : 0)));
      // (a finger's end a little swollen, a blunt knob)
      if (fing && !pil) a.rad[a.rad.length - 1] *= 1.12;
      if (!pil) roundEnd(a, q, D);
    }
    // (T-979: pillar coral's columns stand on a low encrusting mound, its top faced up)
    if (pil) { const p: [number, number][] = []; for (let k = 0; k <= 5; k++) { const v = 1 - k / 5; p.push([s.spread * 0.5 * v, H * 0.07 * Math.sqrt(1 - v * v) - 0.01]); } lathe(x, [0, 0, 0], UP, p, Math.max(8, Math.round(28 * q)), { r: (_k, a) => 1 + 0.12 * Math.sin(a * 3 + H * 50) + 0.06 * Math.sin(a * 7), occ: (k) => lerp(0.45, 0.8, k / 5), wind: () => Z }); }
    coralTubes(x, axes, (l) => Math.max(3, Math.round((finger ? 12 : l === 0 ? 7 : 6) * q)));
    // (a pillar's top a dome turned on its own profile, so it is shaded round: the tube's ring normals would make a
    // round cap read as a pointed crystal; the tube's short tip stays inside it)
    if (pil) for (const a of axes) { const n = a.pts.length - 1, r = a.rad[n]; lathe(x, a.pts[n], norm(sub(a.pts[n], a.pts[n - 1])), [[r, 0], [r * 0.92, 0.4 * r], [r * 0.7, 0.72 * r], [r * 0.38, 0.93 * r], [0, r]], Math.max(3, Math.round(12 * q)), { occ: () => 1, wind: () => Z, tint: () => (s.tips > 0 ? 1 : 0) }); }
    return axes;
  }
  // (a table: a stout stalk, then a plate of branches radiating level from its top, forking in the plate's plane,
  // the rim turned a little up, short upright branchlets standing on it)
  const stalk = H * 0.6, r0 = s.radius;
  tube(x.skin, [[0, 0, 0], [0, stalk * 0.5, 0], [0, stalk, 0]], [r0 * 4, r0 * 3.2, r0 * 3], Math.max(4, Math.round(8 * q)), () => Z, (i) => 0.5 + 0.2 * i);
  for (let i = 0; i < s.stems; i++) {
    const r = rng.fork(`s${i}`), a = (i / s.stems) * TAU + r.range(-0.2, 0.2), out: V = [Math.cos(a), 0.12, Math.sin(a)];
    axisTree(axes, [0, stalk * 0.95, 0], norm(out), s.spread * 0.5, r0 * 1.2, pruned(s.forks, D), 0, {
      steps, turn: 0.15, taper: 0.7, angle: () => r.range(16, 30) * RAD, about: () => UP,
      target: (p) => norm(add(radial(p), UP, 0.05 + 0.3 * smooth(0.6, 1, Math.hypot(p[0], p[2]) / (s.spread * 0.5)))), rngs: r,
    });
  }
  let wide = 0, top = 0;
  for (const a of axes) for (const p of a.pts) { wide = Math.max(wide, Math.hypot(p[0], p[2])); top = Math.max(top, p[1]); }
  fit(axes, s.spread * 0.5 / Math.max(1e-6, wide), 1);
  const lets: Axis[] = [], br = rng.fork('lets');
  for (const a of axes) for (let i = 1; i < a.pts.length; i++) if (a.level > 0 && br.chance(0.5 * Math.min(1, 1.42 * q))) {
    const p = a.pts[i], h = r0 * br.range(3, 6);
    lets.push({ pts: [add(p, UP, a.rad[i] * 0.5), add(p, UP, h)], rad: [a.rad[i] * 0.7, a.rad[i] * 0.6], level: 3 });
  }
  coralTubes(x, axes, () => Math.max(3, Math.round(5 * Math.min(1, 1.42 * q))));
  coralTubes(x, lets, () => Math.max(3, Math.round(4 * q)));
}

/**
 * The Gray-Scott reaction-diffusion of two chemicals on an n × n grid (Pearson 1993, after Turing 1952): seeded with
 * patches of the second, it settles into the meandering stripes of a brain coral. Returns the second's share 0..1.
 */
function labyrinth(n: number, rng: Random): Float32Array {
  let U = new Float32Array(n * n).fill(1), V0 = new Float32Array(n * n);
  for (let k = 0; k < Math.round(n * n / 25); k++) {
    const ci = rng.int(1, n - 2), cj = rng.int(1, n - 2);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) { const id = (ci + di) * n + cj + dj; U[id] = 0.5; V0[id] = 0.25 + 0.1 * rng.float(); }
  }
  let U2 = new Float32Array(n * n), V2 = new Float32Array(n * n), Vv = V0;
  // (feed and kill in the labyrinth band of Pearson's map; diffusion of the second half the first's)
  const Du = 0.05, Dv = 0.025, Fd = 0.037, Kl = 0.06;
  for (let it = 0; it < 3000; it++) {
    for (let i = 0; i < n; i++) {
      const im = (i > 0 ? i - 1 : 1) * n, ip = (i < n - 1 ? i + 1 : n - 2) * n, ic = i * n;
      for (let j = 0; j < n; j++) {
        const jm = j > 0 ? j - 1 : 1, jp = j < n - 1 ? j + 1 : n - 2, id = ic + j, u = U[id], v = Vv[id];
        const lu = U[im + j] + U[ip + j] + U[ic + jm] + U[ic + jp] - 4 * u, lv = Vv[im + j] + Vv[ip + j] + Vv[ic + jm] + Vv[ic + jp] - 4 * v, uvv = u * v * v;
        U2[id] = u + Du * lu - uvv + Fd * (1 - u);
        V2[id] = v + Dv * lv + uvv - (Fd + Kl) * v;
      }
    }
    [U, U2] = [U2, U]; [Vv, V2] = [V2, Vv];
  }
  return Vv;
}

/**
 * Mushroom coral (Fungia) and whorled plate coral (Turbinaria reniformis, Agaricia) (T-977; Veron 2000). `disc`: one
 * free-living oval disc `spread` across and `height` thick, domed, its top ribbed with `blades` septa radiating from a
 * slit mouth, their height by `crinkle`. `plate`: `stems` thin plates in a rising whorl on a short stalk `radius` thick,
 * each a shallow kidney-shaped cup open to one side, the lower wider, its margin rippled by `crinkle`. Still.
 */
function coralCup(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, R = s.spread * 0.5, tip = (t: number) => (s.tips > 0 ? t : 0);
  if (s.variant === 'disc') {
    const septa = Math.max(8, s.blades), sides = Math.max(16, Math.round(septa * 4 * Math.pow(D, 0.75))), nt = Math.max(3, Math.round(10 * q));
    // (from the underside's middle out to the rim, then over the top back in to the mouth: lathe's outward winding)
    const prof: [number, number][] = [[0, 0.02 * H], [0.5 * R, 0.06 * H], [0.88 * R, 0.25 * H], [R, 0.5 * H]];
    for (let k = 0; k <= nt; k++) { const v = 1 - k / nt; prof.push([k === nt ? 0 : R * 0.97 * v, H * (0.72 + 0.28 * Math.sin(Math.PI * 0.5 * Math.min(1, (1 - v) * 1.6))) - 0.12 * H * (1 - smooth(0, 0.25, v))]); }
    const top = 4, p1 = rng.range(0, TAU), p2 = rng.range(0, TAU);
    // (T-979: less regular: the outline a little lopsided, the septa in two orders, tall and low, each of its own
    // height, and toothed along their crests)
    lathe(x, [0, 0, 0], UP, prof, sides, {
      ref: [1, 0, 0], r: (_k, a) => 1 + 0.05 * Math.sin(2 * a + p1) + 0.03 * Math.sin(3 * a + p2), flat: 0.8,
      lift: (k, a) => k < top ? 0 : s.crinkle * H * 0.3 * Math.pow(0.5 + 0.5 * Math.cos(a * septa), 3) * (0.55 + 0.45 * Math.cos(a * septa * 0.5) ** 2) * (0.75 + 0.25 * Math.sin(a * 7 + p2) + 0.15 * Math.sin(prof[k][0] / R * 40 + a * 3)) * smooth(0.08, 0.3, prof[k][0] / R) * smooth(0, 0.1, 1 - prof[k][0] / R) - 0.12 * H * (1 - smooth(0, 0.3, prof[k][0] / R)) * Math.cos(a) ** 2,
      occ: (k, a) => k < top ? 0.45 : lerp(0.75, 1, Math.pow(0.5 + 0.5 * Math.cos(a * septa), 2)) * lerp(0.6, 1, smooth(0, 0.3, prof[k][0] / R)),
      tint: (k) => tip(k >= top ? 0.4 : 0), wind: () => Z,
    });
    return;
  }
  // (T-979: `blades` sharp concentric ridges across a plate's top, parallel to its margin, as Agaricia's are; more rings
  // on the top for them)
  const n = Math.max(1, s.stems), sides = Math.max(10, Math.round(44 * Math.pow(D, 0.75))), nr = Math.max(2, Math.round(6 * q)), nt = Math.max(nr, Math.round((6 + 3 * s.blades) * q)), th = Math.max(0.004, R * 0.03);
  tube(x.skin, [[0, 0, 0], [0, H * 0.3, 0], [0, H * 0.55, 0]], [s.radius * 1.4, s.radius, s.radius * 0.9], Math.max(4, Math.round(8 * q)), () => Z, () => 0.45);
  for (let t = 0; t < n; t++) {
    const r = rng.fork(`p${t}`), u = n > 1 ? t / (n - 1) : 0, a0 = t * 2.4 + r.range(-0.3, 0.3), Rt = R * lerp(1, 0.55, u) * r.range(0.85, 1.05), h = H * lerp(0.2, 0.75, u);
    const c: V = [Math.cos(a0) * Rt * 0.15, h, Math.sin(a0) * Rt * 0.15], rise = (v: number) => Rt * 0.3 * v * v, ph = r.range(0, TAU), waves = r.range(5, 8);
    // (under the plate from its middle out to the rim, then back over the top: one thin plate)
    const prof: [number, number][] = [];
    for (let k = 0; k <= nr; k++) { const v = k / nr; prof.push([Rt * v, rise(v) - th * (k ? 1 : 2)]); }
    prof.push([Rt * 1.01, rise(1)]);
    for (let k = nt; k >= 0; k--) { const v = k / nt; prof.push([Rt * v, rise(v) + th]); }
    lathe(x, c, UP, prof, sides, {
      // (kidney-shaped: the plate runs right round on its open side, a narrow collar at the back)
      r: (_k, a) => 0.22 + 0.78 * lobe(a, a0, 1, 1.4),
      lift: (k, a) => s.crinkle * Rt * 0.12 * Math.sin(a * waves + ph) * Math.pow(prof[k][0] / Rt, 2) + (k > nr ? th * 1.6 * (1 - Math.abs(Math.cos(Math.PI * s.blades * prof[k][0] / Rt + 0.6 * Math.sin(a * 3 + ph)))) : 0),
      occ: (k) => (k <= nr ? 0.45 : lerp(1, 0.6, Math.abs(k - nr - 1) / (nr + 1) * 0) * lerp(0.7, 1, prof[k][0] / Rt)),
      tint: (k) => tip(clamp(prof[k][0] / Rt * 1.3 - 0.4, 0.001, 1)), wind: () => Z,
    });
  }
}

function coralBrain(x: Ctx, rng: Random) {
  if (x.s.variant === 'disc' || x.s.variant === 'plate') return coralCup(x, rng);
  // (variant `boulder`, T-973: a massive lobed head, Porites-like (Veron 2000): no labyrinth, the dome swollen into
  // `stems` broad lobes by `crinkle`, its foot a little uneven; the polyps are too fine for geometry)
  const { s, H, q } = x, G = 60, boulder = s.variant === 'boulder', field = boulder ? new Float32Array(G * G) : labyrinth(G, rng.fork('rd'));
  let lo = Infinity, hi = -Infinity;
  for (const v of field) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  // (the groove map low-passed for a coarse grid, below; null at full detail)
  let soft: Float32Array | null = null;
  // (T-977: Porites lobata grows as knobbly columns with rounded tops standing from a low mound, not a swollen dome:
  // `stems` columns, each a disk of the dome's directions lifted straight up by `crinkle`, its height its own, its wall
  // steep and its crown rounded (the square root of a smooth falloff); where two meet the higher wins, so valleys stay)
  const lr = rng.fork('lobes'), lobes = boulder ? Array.from({ length: s.stems }, (_, i) => [i * GOLDEN + lr.range(-0.4, 0.4), Math.min(1, lr.range(0.85, 1.1) * Math.sqrt((i + 0.5) / s.stems)) * 48 * RAD, lr.range(0.55, 1), lr.range(0.85, 1.2) * 1.0 / Math.sqrt(s.stems)]) : [], lp = lr.range(0, TAU);
  const column = (th: number, ph: number) => {
    let e = 0;
    for (const [la, lt, k, wd] of lobes) { const c = Math.sin(th) * Math.sin(lt) * Math.cos(ph - la) + Math.cos(th) * Math.cos(lt), d = Math.acos(clamp(c, -1, 1)); e = Math.max(e, k * Math.sqrt(1 - smooth(0.25 * wd, wd, d))); }
    // (no lift toward the foot, where the dome turns under: the columns stand on the mound's top)
    return e * (1 + 0.06 * Math.sin(ph * 7 + lp) * Math.sin(th * 5)) * (1 - smooth(55 * RAD, 85 * RAD, th));
  };
  const at = (a: number, b: number) => {
    // (the field, bilinear, at square coordinates a, b in −1..1, as a groove share 0 ridge .. 1 valley)
    const fi = (a * 0.5 + 0.5) * (G - 1), fj = (b * 0.5 + 0.5) * (G - 1), i = Math.min(G - 2, Math.floor(fi)), j = Math.min(G - 2, Math.floor(fj)), u = fi - i, w = fj - j;
    const f = (ii: number, jj: number) => (field[ii * G + jj] - lo) / Math.max(1e-6, hi - lo);
    if (soft) return lerp(lerp(soft[i * G + j], soft[i * G + j + 1], w), lerp(soft[(i + 1) * G + j], soft[(i + 1) * G + j + 1], w), u);
    return smooth(0.3, 0.6, lerp(lerp(f(i, j), f(i, j + 1), w), lerp(f(i + 1, j), f(i + 1, j + 1), w), u));
  };
  // (T-985 tried a finer grid at a scene's detail to stop the folds reading as facets; it broke the share of
  // triangles a level of detail must keep (0.69 at detail 0.5 against a limit of 0.55), so the grid follows detail)
  const N = Math.max(8, Math.round(60 * q)), R = s.spread * 0.5, thMax = 100 * RAD, depth = s.crinkle * Math.min(R, H) * 0.07;
  // (T-988: on a grid coarser than the field the grooves were point-sampled, and a fold running across the grid read as
  // a zig-zag of facets. So below full detail the groove map is low-passed first, to the grid's Nyquist limit, before it
  // is sampled (the sampling theorem: Shannon, "Communication in the Presence of Noise", 1949; a Gaussian prefilter as
  // in Burt and Adelson, "The Laplacian Pyramid as a Compact Image Code", 1983): a separable Gaussian of standard
  // deviation half the grid's step in field cells. Folds finer than the grid can carry fade to a shallow wash instead
  // of aliasing. Full detail (N = G) keeps the old path untouched)
  if (!boulder && N < G) {
    const g0 = new Float32Array(G * G), g1 = new Float32Array(G * G), sd = 0.5 * (G - 1) / (N - 1), rk = Math.ceil(2.5 * sd), wk: number[] = [];
    for (let k = -rk; k <= rk; k++) wk.push(Math.exp(-0.5 * (k / sd) ** 2));
    for (let k = 0; k < G * G; k++) g0[k] = smooth(0.3, 0.6, (field[k] - lo) / Math.max(1e-6, hi - lo));
    const pass = (from: Float32Array, to: Float32Array, di: number, dj: number) => {
      for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) {
        let t = 0, ws = 0;
        for (let k = -rk; k <= rk; k++) { const ii = i + k * di, jj = j + k * dj; if (ii < 0 || jj < 0 || ii >= G || jj >= G) continue; t += wk[k + rk] * from[ii * G + jj]; ws += wk[k + rk]; }
        to[i * G + j] = t / ws;
      }
    };
    // (the blur flattens the folds toward their mean; their spread is put back, so the grooves keep their depth and
    // shading wherever the grid can still carry them)
    const sdev = (f: Float32Array) => { let m = 0, v = 0; for (const t of f) m += t; m /= f.length; for (const t of f) v += (t - m) ** 2; return [m, Math.sqrt(v / f.length)]; };
    const [m0, s0] = sdev(g1.map((_, k) => smooth(0.3, 0.6, (field[k] - lo) / Math.max(1e-6, hi - lo))));
    pass(g0, g1, 1, 0); pass(g1, g0, 0, 1);
    const [m1, s1] = sdev(g0), gain = Math.min(2.5, s0 / Math.max(1e-6, s1));
    for (let k = 0; k < G * G; k++) g0[k] = clamp(m0 + (g0[k] - m1) * gain, 0, 1);
    soft = g0;
  }
  const P: V[] = [], O: number[] = [], UV: [number, number][] = [], T: number[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const a = -1 + (2 * i) / (N - 1), b = -1 + (2 * j) / (N - 1);
    // (the concentric square-to-disk map, Shirley and Chiu 1997)
    let rho: number, phi: number;
    if (a === 0 && b === 0) { rho = 0; phi = 0; } else if (Math.abs(a) > Math.abs(b)) { rho = a; phi = (Math.PI / 4) * (b / a); } else { rho = b; phi = Math.PI / 2 - (Math.PI / 4) * (a / b); }
    const th = Math.abs(rho) * thMax, ph = rho < 0 ? phi + Math.PI : phi, g = at(a, b), fade = 1 - smooth(0.8, 1, Math.abs(rho));
    const n: V = norm([Math.sin(th) * Math.cos(ph) / R, Math.cos(th) / H, Math.sin(th) * Math.sin(ph) / R]);
    let base: V = [R * Math.sin(th) * Math.cos(ph), H * (Math.cos(th) - Math.cos(thMax)) / (1 - Math.cos(thMax)), R * Math.sin(th) * Math.sin(ph)];
    if (boulder) { const e = column(th, ph), w = 1 + 0.12 * s.crinkle * e; base = [base[0] * w, base[1] * 0.3 + H * 0.75 * s.crinkle * e, base[2] * w]; T.push(clamp(e * 1.2 - 0.1, 0, 1)); }
    P.push(add(base, n, -depth * g * fade)); O.push(lerp(1, 0.45, g * fade) * lerp(1, 0.6, smooth(0.85, 1, Math.abs(rho)))); UV.push([i / (N - 1), (j / (N - 1)) * R * 2]);
  }
  const id = (i: number, j: number) => i * N + j, start = x.skin.vertexCount, centre: V = [0, -H * 0.3, 0];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p = P[id(i, j)], ac = sub(P[id(Math.min(N - 1, i + 1), j)], P[id(Math.max(0, i - 1), j)]), al = sub(P[id(i, Math.min(N - 1, j + 1))], P[id(i, Math.max(0, j - 1))]);
    let n = norm(cross(ac, al), norm(sub(p, centre)));
    if (dot(n, sub(p, centre)) < 0) n = scale(n, -1);
    const v = x.skin.vertex(p[0], p[1], p[2], n[0], n[1], n[2], UV[id(i, j)][0], UV[id(i, j)][1], 0, 0, 0, 0);
    x.skin.setOcclusion(v, O[id(i, j)]);
    // (a boulder's lobes paler on their crowns, its growing surface)
    if (boulder && s.tips > 0) x.skin.setTint(v, T[id(i, j)]);
  }
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < N - 1; j++) {
    const a = start + id(i, j), n = norm(sub(P[id(i, j)], centre));
    x.skin.triangleFacing(a, a + N, a + N + 1, n);
    x.skin.triangleFacing(a, a + N + 1, a + 1, n);
  }
}

function coralFan(x: Ctx, rng: Random) {
  const { s, H, q, D } = x;
  if (s.variant === 'whip') {
    // (sea whips: a few long unbranched whips from a small holdfast, tapering, bowed by the current)
    holdfast(x, [0, 0, 0], Math.max(0.03, s.radius * 8), s.radius, rng.fork('hold'));
    for (let k = 0; k < s.stems; k++) {
      const r = rng.fork(`w${k}`), a = k * GOLDEN, out: V = [Math.cos(a), 0, Math.sin(a)], L = H * (k === 0 ? 1 : r.range(0.55, 1));
      const n = Math.max(5, Math.round(18 * q)), phase = r.range(0, 0.1), up = norm(add(UP, CURRENT, 0.4 * s.current));
      const pts = grown([0, 0.01, 0], norm(add(UP, out, r.range(0.2, 0.6))), n, L / n, 0.08, 18, () => up);
      tube(x.skin, pts, pts.map((_, i) => s.radius * lerp(1, 0.5, i / n)), Math.max(3, Math.round(6 * q)), (i) => windAt(x, pts[i], i / n, phase, 0), (i) => lerp(0.6, 1, i / n));
    }
    return;
  }
  // (variant `rod`, T-973: a sea rod, a bushy gorgonian (Plexaura, Eunicea): the staghorn's forking axes, thin and
  // pliant, so they sway; `plate` spreads it as for staghorn)
  if (s.variant === 'rod') { holdfast(x, [0, 0, 0], Math.max(0.03, s.radius * 6), s.radius, rng.fork('hold')); coralBranch(x, rng); return; }
  if (s.variant === 'tree') return treeCoral(x, rng);
  if (s.variant === 'pen') return seaPen(x, rng);
  // (a fan: a short stalk, then a net in one plane. Ribs fan out from the stalk's top; going outward, each forks in two
  // where the gap between ribs grows past about 1.6 cells, so the gap stays near the cell size; at every step out,
  // each rib is joined to its neighbour by a short cross-link. The cells are small four-sided holes, the outline a
  // scalloped oval. The net's threads are flat strips facing the fan's two sides (two triangles each side), the stalk
  // and the first ribs round tubes.)
  const stalk = H * 0.1, c: V = [0, stalk, 0], Hy = H - stalk, Wx = s.spread * 0.5, tm = 80 * RAD;
  const cellD = Math.min(0.09, 0.02 / Math.pow(D, 0.6)), J = Math.max(4, Math.round(Hy / cellD)), N0 = Math.max(2, s.stems);
  tube(x.skin, [[0, 0, 0], [0, stalk * 0.5, 0], [0, stalk * 1.05, 0]], [s.radius * 3, s.radius * 2.6, s.radius * 2.2], Math.max(4, Math.round(6 * q)), (i) => windAt(x, [0, stalk * i * 0.5, 0], 0, 0, 0), () => 0.6);
  const sc = rng.fork('scallop'), K = sc.range(5, 9), ph = sc.range(0, TAU);
  const edge = (th: number) => (1 - 0.06 * Math.abs(Math.sin(th * K + ph))) * (1 - 0.35 * smooth(0.55, 1, Math.abs(th) / tm));
  const at = (rho: number, th: number): V => { const xx = Math.sin(th) * rho * Wx / Math.sin(tm) * 0.98, yy = c[1] + Math.cos(th) * rho * Hy * 0.5 + rho * Hy * 0.5; return [xx, yy, (0.25 * xx * xx) / Math.max(0.05, s.spread)]; };
  const strip2 = (a: V, b: V, w: number) => {
    // (a thread as a flat strip facing the fan's normal at its middle, drawn on both faces)
    const m = scale(add(a, b), 0.5), nf = norm([(-0.5 * m[0]) / Math.max(0.05, s.spread), 0, 1]), sd = norm(cross(sub(b, a), nf), [1, 0, 0]);
    const wa = windAt(x, a, 0.5, 0, 0), wb = windAt(x, b, 0.5, 0, 0), o = lerp(0.65, 1, clamp((m[1] - stalk) / Hy, 0, 1));
    for (const f of [1, -1]) {
      const ids = [add(a, sd, -w), add(a, sd, w), add(b, sd, w), add(b, sd, -w)].map((p, k) => { const ww = k < 2 ? wa : wb, v = x.skin.vertex(p[0], p[1], p[2], nf[0] * f, nf[1] * f, nf[2] * f, k === 1 || k === 2 ? 1 : 0, k < 2 ? 0 : 1, ww[0], ww[1], ww[2], ww[3]); x.skin.setOcclusion(v, o); return v; });
      const nn = scale(nf, f);
      x.skin.triangleFacing(ids[0], ids[1], ids[2], nn); x.skin.triangleFacing(ids[0], ids[2], ids[3], nn);
    }
  };
  let prev: (V | null)[] = [], prevN = 0;
  for (let j = 1; j <= J; j++) {
    const rho = j / J, span = 2 * tm * rho * Math.max(Wx, Hy * 0.5);
    let N = Math.max(N0, prevN);
    while (span / N > 1.6 * cellD) N *= 2;
    const row: (V | null)[] = [];
    for (let i = 0; i < N; i++) {
      const jr = rng.fork(`n${j}.${i}`), th = -tm + (2 * tm * (i + 0.5 + jr.range(-0.2, 0.2))) / N, rr = rho + jr.range(-0.15, 0.15) / J;
      row.push(rr <= edge(th) ? at(rr, th) : null);
    }
    for (let i = 0; i < N; i++) {
      const p = row[i];
      if (!p) continue;
      // (the rib from the step below: its own, or the parent it forked from)
      const from = j === 1 ? c : prev[N > prevN ? i >> 1 : i];
      const main = N <= N0 * 2, w = s.radius * (main ? 1.4 : 0.8) * lerp(1.4, 0.7, rho);
      if (from) { if (main && j <= J / 2) tube(x.skin, [from, p], [w, w * 0.95], 4, (k) => windAt(x, k ? p : from, 0.5, 0, 0), () => 0.75); else strip2(from, p, w); }
      // (the cross-link to the next rib along, only between neighbours present at this step)
      if (i + 1 < N && row[i + 1]) strip2(p, row[i + 1]!, s.radius * 0.6);
    }
    prev = row; prevN = N;
  }
}

/**
 * A soft tree coral (Dendronephthya; Fabricius and Alderslade 2001) (T-977): the staghorn's forking axes, tapering, the
 * trunk pale and see-through in `surface.bark`, every branch end crowned with a bunch of `blades` / 10 round polyp
 * clusters in `surface.leaf`, toward `surface.barkAccent` at their tops by `tips`. Pliant: it sways in the surge.
 */
function treeCoral(x: Ctx, rng: Random) {
  const { s, q, D } = x, axes = coralBranch(x, rng) ?? [], m = D < 0.15 ? 0 : Math.max(1, Math.round((s.blades / 10) * Math.min(1, D * 1.5))), br = rng.fork('bunch'), sides = Math.max(4, Math.round(6 * q));
  for (const a of axes) {
    const n = a.pts.length - 1, e = a.pts[n], d = norm(sub(e, a.pts[n - 1])), rb = s.bladeWidth * 0.5;
    for (let j = 0; j < m; j++) {
      const o = norm(rotate(perpendicular(d), d, j * GOLDEN + br.range(0, 1))), up = br.range(-0.3, 1), c = add(add(e, o, rb * (j ? 1.4 : 0)), d, rb * up), w = windAt(x, c, 1, 0, 0);
      lathe(x, add(c, d, -rb), d, [[0, 0], [rb * 0.8, rb * 0.4], [rb, rb], [rb * 0.7, rb * 1.6], [0, rb * 1.9]], sides, { occ: (k) => lerp(0.7, 1, k / 4), wind: () => w, tint: (k) => 2 + 0.999 * (s.tips > 0 ? k / 4 : 0) });
    }
  }
}

/**
 * A sea pen (Pennatula, Ptilosarcus; Williams, "Sea pens", 1995) (T-977): a fleshy stalk `height` tall and `radius`
 * thick, its lower third bare (the foot in the sand), the rest set with `blades` pairs of leaf-like polyp leaves
 * `bladeLength` long, largest at the middle, curved upward, in the leaf part. It sways in the surge.
 */
function seaPen(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, n = Math.max(4, Math.round(14 * q)), up = norm(add(UP, CURRENT, 0.2 * s.current));
  const pts = grown([0, -0.02 * H, 0], UP, n, H / n, 0.1, 14, () => up);
  // (T-979: the foot (peduncle) swollen into a bulb where it anchors in the sand, the rachis tapering above it)
  tube(x.skin, pts, pts.map((_, i) => s.radius * lerp(1.1, 0.5, i / n) * (1 + 0.5 * Math.sin(Math.PI * Math.min(1, i / n / 0.3)))), Math.max(4, Math.round(8 * q)), (i) => windAt(x, pts[i], i / n, 0, 0), (i) => lerp(0.6, 1, i / n));
  const m = Math.max(3, Math.round(s.blades * Math.pow(D, 0.5))), sv: V = [0, 0, 1], rows = D > 0.3 ? 5 : 3;
  // (T-979: each polyp leaf a fleshy crescent, joined to the rachis along its base, sweeping out and curving up, its
  // face tilted up and out, its outer margin frilled where the polyps stand; the leaves overlap into a feather)
  for (let j = 0; j < m; j++) {
    const r = rng.fork(`l${j}`), t = lerp(0.35, 0.97, j / (m - 1)), [P, tan] = along(pts, t), L = s.bladeLength * (0.35 + 0.65 * Math.sin(Math.PI * lerp(0.15, 1, (t - 0.35) / 0.62))) * r.range(0.9, 1.1);
    for (const k of [-1, 1]) {
      const dir = norm(add(scale(sv, k), tan, 0.1)), W = s.bladeWidth * 0.5, ph = r.range(0, TAU);
      blade(x, bladeLine(add(P, dir, s.radius * 0.5), dir, norm(add(scale(sv, k), tan, 0.7)), L, rows), (i) => { const v = i / (rows - 1); return W * (0.75 + 0.35 * Math.sin(Math.PI * v * 0.8)) * (1 - 0.6 * smooth(0.6, 1, v)); }, norm(add(tan, sv, -0.8 * k)), 0,
        (i, xs) => W * 0.35 * Math.pow(i / (rows - 1), 1.5) * Math.sin(xs * 4 + i * 2.5 + ph), D > 0.3 ? 5 : 3, { tint: r.float() * 0.6, occ: lerp(0.7, 1, t), along: t, phase: 0 }, r);
    }
  }
}

// ---- bodies of revolution: sponges, anemones, leather coral, shells (T-973) ----

/** A body turned about the axis `ax` from `o`: `prof` gives each ring's radius and height along the axis, `sides` round.
 * `o.r(k, a)` scales ring k's radius at angle a and `o.lift(k, a)` moves it along the axis (ridges, ruffles); `flat`
 * squashes it toward the plane of `ref` (a shell's two valves). Normals from the surface's own shape (central differences
 * round and along), so a profile that climbs the outside and comes down the inside faces out, then in. A ring of radius
 * 0 is a pole: its fan has no slivers. All in the skin; a value of 2 or more in `tint` draws in `surface.leaf`. */
function lathe(x: Ctx, c: V, ax: V, prof: [number, number][], sides: number, o: { r?: (k: number, a: number) => number; lift?: (k: number, a: number) => number; flat?: number; ref?: V; occ: (k: number, a: number) => number; wind: (p: V, k: number) => Wind; tint?: (k: number, a: number) => number }) {
  const b = x.skin, K = prof.length, rf = o.ref ?? perpendicular(ax), u = norm(sub(rf, scale(ax, dot(rf, ax))), perpendicular(ax)), w = cross(ax, u), row = sides + 1;
  const P = prof.map(([r, h], k) => Array.from({ length: sides }, (_, j): V => {
    const a = (j / sides) * TAU, f = r * (o.r?.(k, a) ?? 1);
    return add(add(add(c, ax, h + (o.lift?.(k, a) ?? 0)), u, Math.cos(a) * f * (o.flat ?? 1)), w, Math.sin(a) * f);
  }));
  const N = P.map((ring, k) => ring.map((_, j) => norm(cross(sub(ring[(j + 1) % sides], ring[(j + sides - 1) % sides]), sub(P[Math.min(K - 1, k + 1)][j], P[Math.max(0, k - 1)][j])), scale(ax, k < K / 2 ? -1 : 1))));
  const start = b.vertexCount;
  let arc = 0;
  for (let k = 0; k < K; k++) {
    if (k) arc += Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]);
    const wd = o.wind(P[k][0], k);
    for (let j = 0; j <= sides; j++) {
      const t = o.tint?.(k, ((j % sides) / sides) * TAU) ?? 0, p = P[k][j % sides], n = N[k][j % sides], v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], j / sides, arc, wd[0], wd[1], wd[2], wd[3]);
      b.setOcclusion(v, o.occ(k, (j / sides) * TAU));
      if (t) b.setTint(v, t);
    }
  }
  for (let k = 0; k < K - 1; k++) for (let j = 0; j < sides; j++) {
    const a = start + k * row + j, n = N[k][j];
    if (prof[k][0] > 0) b.triangleFacing(a, a + 1, a + row + 1, n);
    if (prof[k + 1][0] > 0) b.triangleFacing(a, a + row + 1, a + row, n);
  }
}

/** A smooth bump 0..1 by the cosine of an angle `a` from its centre `c`, `k` the number of bumps round (1 one). */
const lobe = (a: number, c: number, k: number, sharp: number) => Math.pow(0.5 + 0.5 * Math.cos(k * (a - c)), sharp);

/**
 * Sponges (after Bergquist, "Sponges", 1978; the forms in de Voogd and van Soest's World Porifera Database): `tube`, a
 * cluster of `stems` upright hollow tubes joined at the foot, each widening a little to a thin-lipped opening (Aplysina,
 * Callyspongia); `barrel`, one great thick-walled vase, its outside in `blades` knobbly vertical flanges and its mouth a
 * deep bowl (Xestospongia muta). `crinkle` roughens the outside. Still: they are firm.
 */
function sponge(x: Ctx, rng: Random) {
  if (x.s.variant === 'crust') return crust(x, rng);
  if (x.s.variant === 'rope') return rope(x, rng);
  // (T-977: a vase is the barrel's body flaring from a narrow foot, smooth-walled, no flanges)
  const { s, H, q, D } = x, vase = s.variant === 'vase', barrel = s.variant === 'barrel' || vase;
  // (T-989: a tube keeps five sides at any detail; at three, as a dressed reef's budget left it, it was a flat slab)
  // (T-1003: six, so a tube's section is round enough at the reef's dressed detail and not read as a pointed sheet)
  const n = barrel ? 1 : s.stems, sides = Math.max(6, Math.round(barrel ? 160 * Math.pow(D, 0.65) : 16 * Math.pow(D, 0.75))), rings = !barrel && D < 0.15 ? 3 : Math.max(barrel ? 3 : 4, Math.round(barrel ? 30 * q : 16 * Math.pow(D, 0.6)));
  // (T-994: below detail 0.15 the inside of the mouth is one step down, not three, and a tube three rings tall, so the
  // five sides kept above still leave a level of detail at 0.1 its tenth of the triangles)
  const inner = D < 0.15 ? 1 : 3;
  for (let i = 0; i < n; i++) {
    const r = rng.fork(`t${i}`), a = i * GOLDEN + r.range(-0.3, 0.3), out: V = [Math.cos(a), 0, Math.sin(a)];
    const Hi = H * (i === 0 ? 1 : r.range(0.45, 0.95)), R = barrel ? s.spread * 0.5 : s.radius * r.range(0.8, 1.15), wall = R * (barrel ? 0.12 : 0.3);
    // (T-976: tubes stand nearly upright, packed side by side, as Aplysina's do; a barrel's wall is thin at the rim)
    const tilt = barrel || i === 0 ? r.range(0, 6) * RAD : r.range(3, 14) * RAD, ax = norm(add(scale(UP, Math.cos(tilt)), out, Math.sin(tilt)));
    const base = barrel ? [0, -0.02 * H, 0] as V : add([0, -0.01, 0], out, Math.min(s.spread * 0.5, i ? R * 1.6 * Math.sqrt(i) * r.range(0.9, 1.1) : 0));
    // (the profile: up the outside from a narrower foot to the lip, over it, down the inside to the floor at a third)
    const prof: [number, number][] = [];
    for (let k = 0; k <= rings; k++) { const v = k / rings; prof.push([R * (vase ? lerp(0.22, 1, Math.pow(v, 1.6)) : barrel ? lerp(0.62, 1, Math.sin(v * Math.PI * 0.6)) : lerp(0.85, 1.12, v * v)), Hi * v]); }
    // (T-1003: a tube's lip is a round roll over the wall, an arc of lp points from the outside's top ring to the inside
    // (five at full detail, one below 0.15 to keep the levels' shares), where it was one point and read as a faceted
    // edge; a barrel's lip is as before)
    const lp = barrel ? 1 : D < 0.15 ? 1 : D < 0.75 ? 3 : 5, ro = prof[rings][0], lc = (ro + R - wall) / 2, lw = (ro - R + wall) / 2;
    if (barrel) prof.push([R - wall * 0.45, Hi + wall * 0.25]);
    else for (let k = 1; k <= lp; k++) { const th = (Math.PI * k) / (lp + 1); prof.push([lc + lw * Math.cos(th), Hi + lw * 0.9 * Math.sin(th)]); }
    prof.push([R - wall, Hi]);
    for (let k = 1; k <= inner; k++) { const v = k / inner; prof.push([(R - wall) * (1 - v * v * 0.98) * (barrel ? 1 : 0.97), Hi - v * Hi * (barrel ? 0.75 : 0.85)]); }
    prof.push([0, Hi * (barrel ? 0.22 : 0.12)]);
    const out0 = rings + lp, ph = r.range(0, TAU), ph2 = r.range(0, TAU), fl = Math.max(4, s.blades), amp = Array.from({ length: fl }, () => r.range(0.45, 1.5));
    // (a barrel's flanges each their own height, and the rim ragged: higher over each flange, notched between)
    const fi = (a: number) => amp[((Math.round((a * fl) / TAU) % fl) + fl) % fl];
    lathe(x, base, ax, prof, sides, {
      ref: out,
      // (outside only: the flanges, and a lumpy roughness; the lip and the inside smooth)
      r: (k, a) => {
        if (k > out0 - 1) return 1;
        const v = k / rings, rough = s.crinkle * (0.05 * Math.sin(a * 5 + v * 9 + ph) + (barrel ? 0 : 0.035 * Math.sin(a * 11 - v * 17 + ph2) + 0.04 * Math.sin(a * 19 + v * 41 + ph) * Math.sin(a * 7 - v * 23)) + (barrel ? 0 : 0.5 * (0.12 * Math.sin((v * Hi) / R * 1.4 + ph + 0.8 * Math.sin(a * 2)) + 0.14 * Math.pow(Math.max(0, Math.sin(a * 4 + ph2 + v * 3) * Math.sin((v * Hi) / R * 2.3 + ph)), 3))));
        return 1 + rough + (barrel && !vase ? s.crinkle * 0.2 * fi(a) * lobe(a + 0.06 * Math.sin(v * 7 + ph), 0, fl, 2.5) * smooth(0, 0.25, v) * (1 - 0.5 * smooth(0.85, 1, v)) : 0);
      },
      lift: (k, a) => k >= rings && k <= out0 ? s.crinkle * (barrel ? R * (0.045 * fi(a) * lobe(a, 0, fl, 2) + 0.01 * Math.sin(a * 23 + ph)) : wall * 0.25 * Math.sin(a * 3 + ph2)) : 0,
      // (T-1021: a tube is one colour from foot to lip, only the rounded lip paler (surface.barkAccent by tips), and its
      // hollow dark: the inside's occlusion falls to near nothing at the floor, where it stopped at a quarter and the
      // inside read lit; the inside past the lip drawn in surface.leaf (tint 2), a darker tone, as the stage's key light
      // still lit the far inner wall; Aplysina fistularis as Bergquist 1978 and the World Porifera Database figure it. Before, the
      // body ramped from surface.bark to the accent up its last rings and a tube read as two-tone, dark below, yellow above)
      tint: (k) => (s.tips > 0 ? (barrel ? (k >= rings - 1 && k <= out0 + 1 ? 1 : k <= rings ? 0.3 * (k / rings) ** 2 : 0.05) : k >= rings && k <= out0 ? 1 : k === rings - 1 ? 0.45 : k > out0 ? 2 : 0) : 0),
      occ: (k) => k <= rings ? lerp(0.6, 1, k / rings) : k <= out0 ? 1 : barrel ? lerp(0.75, 0.25, (k - out0) / (prof.length - 1 - out0)) : lerp(0.8, 0.1, (k - out0) / (prof.length - 1 - out0)),
      wind: () => Z,
    });
  }
}

/** Smooth value noise on a square lattice (bilinear between hashed corners, smoothstep-weighted), 0..1. The hash is the
 * usual sine-fraction one; the seed `k` shifts it so each plant has its own. */
const hash2 = (i: number, j: number, k: number) => { const h = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return h - Math.floor(h); };
function vnoise(u: number, v: number, k: number) {
  const i = Math.floor(u), j = Math.floor(v), a = smooth(0, 1, u - i), b = smooth(0, 1, v - j);
  return lerp(lerp(hash2(i, j, k), hash2(i + 1, j, k), a), lerp(hash2(i, j + 1, k), hash2(i + 1, j + 1, k), a), b);
}

/**
 * An encrusting sheet (T-977; T-979 rebuilt): an encrusting sponge, or coralline algae's crust: a low relief patch about
 * `spread` across and `height` thick, laid as a height field on a square grid so it can be draped over a rock. Its
 * outline and holes are the zero line of a field of seeded round lobes (summed falloffs, a few taken away for holes:
 * Blinn, "A Generalization of Algebraic Surface Drawing", 1982), so it is irregular, lobed and holed; inside it rises
 * to full thickness over its outer quarter, and outside it slopes under the surface (the cells all outside are
 * dropped), so its edge meets the rock it sits on. Its top is knobbly by `crinkle` (value noise at `radius`). Margins
 * paler by `tips` (coralline's growing edge). Still.
 */
function crust(x: Ctx, rng: Random) {
  if (s0(x) > 0) return cushion(x, rng);
  const { s, H, q } = x, R = s.spread * 0.5, N = Math.max(8, Math.round(48 * q)), kn = Math.max(0.003, s.radius), sd = rng.range(0, 100);
  const blobs = Array.from({ length: 12 }, (_, i) => { const a = i * GOLDEN + rng.range(-0.4, 0.4), d = R * (i ? rng.range(0.3, 0.7) : 0), h = i > 8; return [d * Math.cos(a) * (h ? 0.7 : 1), d * Math.sin(a) * (h ? 0.7 : 1), R * (h ? rng.range(0.07, 0.12) : rng.range(0.22, 0.36)), h ? -1.5 : 1]; });
  const field = (px: number, pz: number) => blobs.reduce((t, [bx, bz, br, w]) => t + w * Math.exp(-((px - bx) ** 2 + (pz - bz) ** 2) / (br * br)), 0) - 0.55;
  const P: V[] = [], F: number[] = [], K: number[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    let px = R * (-1.15 + (2.3 * i) / (N - 1)), pz = R * (-1.15 + (2.3 * j) / (N - 1));
    const f = field(px, pz), e = smooth(0, 0.35, f), g = R * 2.3 / (N - 1), gx = (field(px + 1e-4, pz) - f) / 1e-4, gz = (field(px, pz + 1e-4) - f) / 1e-4, gg = gx * gx + gz * gz;
    // (a vertex outside moved onto the outline, one Newton step up the field's gradient, at most a cell: the outline
    // smooth, not stepped by the grid)
    if (f <= 0 && gg > 1e-12) { const st = Math.min(g, -f / Math.sqrt(gg)) / Math.sqrt(gg); px += gx * st; pz += gz * st; }
    const k = vnoise(px / kn, pz / kn, sd) * 0.65 + vnoise(px / kn * 2.7, pz / kn * 2.7, sd + 9) * 0.35;
    P.push([px, f > 0 ? H * e * (0.5 + 0.5 * s.crinkle * k + 0.5 * (1 - s.crinkle)) : -0.15 * H, pz]); F.push(f); K.push(k);
  }
  const id = (i: number, j: number) => i * N + j, start = x.skin.vertexCount;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p = P[id(i, j)], ac = sub(P[id(Math.min(N - 1, i + 1), j)], P[id(Math.max(0, i - 1), j)]), al = sub(P[id(i, Math.min(N - 1, j + 1))], P[id(i, Math.max(0, j - 1))]);
    let n = norm(cross(al, ac));
    if (n[1] < 0) n = scale(n, -1);
    const v = x.skin.vertex(p[0], p[1], p[2], n[0], n[1], n[2], i / (N - 1), (j / (N - 1)) * R * 2, 0, 0, 0, 0), f = F[id(i, j)];
    x.skin.setOcclusion(v, lerp(0.55, 1, smooth(0.2, 0.8, K[id(i, j)])) * lerp(0.7, 1, smooth(0, 0.3, f)));
    if (s.tips > 0) x.skin.setTint(v, 1 - smooth(0, 0.3, f));
  }
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < N - 1; j++) {
    if (Math.max(F[id(i, j)], F[id(i + 1, j)], F[id(i, j + 1)], F[id(i + 1, j + 1)]) <= 0) continue;
    const a = start + id(i, j);
    x.skin.triangleFacing(a, a + N, a + N + 1, UP);
    x.skin.triangleFacing(a, a + N + 1, a + 1, UP);
  }
}

const s0 = (x: Ctx) => x.s.lobes ?? 0;

/**
 * An encrusting sponge as a cushion (T-1020; `lobes` above 0): a low lumpy mat `height` thick with a lobed, irregular
 * margin, as encrusting reef sponges grow (Rützler, "Sponges in coral reefs", in Stoddart and Johannes, "Coral Reefs:
 * Research Methods", 1978: sheets 1-3 cm thick spreading over the rock, their margins lobed where they grow round it).
 * Built on a polar grid, so every vertex works for the outline or the relief: the margin a closed curve r(θ) whose
 * radius is a sum of a few harmonics of seeded phase and an amplitude falling with order (a Fourier-descriptor shape:
 * Zahn and Roskies, "Fourier Descriptors for Plane Closed Curves", 1972), by `lobes`, on a seeded ellipse; inside, the
 * height a cushion's, full over the middle and rounding down to the margin, rings closer toward the edge, lumpy at two
 * scales of value noise by `crinkle`; past the margin a skirt sloping under the rock, so no edge stands free where the
 * rock bulges. Margins paler by `tips` (the growing edge). Still. The pores (oscula) are drawn by the sea skin.
 */
function cushion(x: Ctx, rng: Random) {
  const { s, H, q } = x, R = s.spread * 0.5, S = Math.max(16, Math.round(64 * q)), M = Math.max(3, Math.round(8 * q)), sd = rng.range(0, 100), kn = Math.max(0.003, s.radius);
  const ph = rng.range(0, TAU), el = rng.range(1, 1.45), harm = Array.from({ length: 6 }, (_, k) => [rng.range(0.5, 1) * 0.42 / (k + 2) ** 0.75, rng.range(0, TAU)]);
  // (the outline: the ellipse's radius at θ, times the lobes; never under a third of the mean, so no lobe pinches through)
  const rim = (t: number) => {
    const c = Math.cos(t - ph), d = Math.sin(t - ph), e = 1 / Math.sqrt((c * c) / (el * el) + d * d * el * el);
    return R * 0.82 * e * Math.max(0.35, 1 + s0(x) * harm.reduce((a, [w, p], k) => a + w * Math.cos((k + 2) * t + p), 0));
  };
  // (the rings' share of the way out, closer toward the margin where the cushion rounds down, then the skirt's)
  const rho = Array.from({ length: M }, (_, j) => 1 - (1 - (j + 1) / M) ** 1.7);
  const P: V[] = [], T: number[] = [], K: number[] = [], lump = (px: number, pz: number) => vnoise(px / kn, pz / kn, sd) * 0.65 + vnoise((px / kn) * 2.7, (pz / kn) * 2.7, sd + 9) * 0.35;
  const top = (px: number, pz: number, r: number) => {
    const k = lump(px, pz), broad = vnoise(px / (R * 0.45), pz / (R * 0.45), sd + 31);
    K.push(k);
    return H * Math.sqrt(Math.max(0, 1 - r ** 4)) * (0.75 + 0.35 * broad) * (1 - 0.35 * s.crinkle + 0.7 * s.crinkle * k);
  };
  P.push([0, top(0, 0, 0), 0]); T.push(0);
  for (let j = 0; j < M; j++) for (let i = 0; i < S; i++) {
    const t = (i / S) * TAU, r = rim(t) * rho[j], px = r * Math.cos(t), pz = r * Math.sin(t);
    P.push([px, j === M - 1 ? H * 0.08 : top(px, pz, rho[j]), pz]); T.push(smooth(0.6, 1, rho[j]));
    if (j === M - 1) K.push(0.5);
  }
  for (let i = 0; i < S; i++) { const t = (i / S) * TAU, r = rim(t) * 1.04; P.push([r * Math.cos(t), -0.6 * H, r * Math.sin(t)]); T.push(1); K.push(0.5); }
  // (normals: each corner's faces' normals summed, area-weighted, as the triangles are laid)
  const N: V[] = P.map(() => [0, 0, 0]), tri: [number, number, number, V][] = [], at = (j: number, i: number) => 1 + j * S + (i % S);
  const face = (a: number, b: number, c: number, out: V) => {
    let f = cross(sub(P[b], P[a]), sub(P[c], P[a]));
    if (dot(f, out) < 0) f = scale(f, -1);
    for (const v of [a, b, c]) N[v] = add(N[v], f);
    tri.push([a, b, c, out]);
  };
  for (let i = 0; i < S; i++) face(0, at(0, i), at(0, i + 1), UP);
  for (let j = 0; j < M; j++) for (let i = 0; i < S; i++) {
    const t = ((i + 0.5) / S) * TAU, out: V = j < M - 1 ? UP : norm([Math.cos(t), 0.6, Math.sin(t)]), a = at(j, i), b = at(j, i + 1), c = at(j + 1, i), d = at(j + 1, i + 1);
    face(a, c, d, out); face(a, d, b, out);
  }
  const start = x.skin.vertexCount;
  P.forEach((p, v) => {
    const n = norm(N[v]), w = x.skin.vertex(p[0], p[1], p[2], n[0], n[1], n[2], Math.atan2(p[2], p[0]) / TAU + 0.5, Math.hypot(p[0], p[2]), 0, 0, 0, 0);
    x.skin.setOcclusion(w, lerp(0.55, 1, smooth(0.2, 0.8, K[v])) * (v > M * S ? 0.6 : 1));
    if (s.tips > 0) x.skin.setTint(w, T[v]);
  });
  for (const [a, b, c, out] of tri) x.skin.triangleFacing(start + a, start + b, start + c, out);
}

/**
 * Rope sponges (Aplysina cauliformis, Amphimedon compressa; T-977): `stems` long thin ropes `radius` thick, rising and
 * leaning over in loose curves, now and then forking once, lumpy along their length by `crinkle`. Still (firm).
 */
function rope(x: Ctx, rng: Random) {
  const { s, H, q } = x, n = 20, sides = Math.max(4, Math.round(8 * q));
  const one = (p0: V, d0: V, L: number, r: Random, depth: number) => {
    const wv = r.range(0, TAU), bend = r.range(0.5, 1.2);
    const pts = grown(p0, d0, n, L / n, 0.2, 20, (_p, d, i) => norm(add(add(d, [Math.cos(wv + ((i * 20) / n) * 0.35 * bend), 0, Math.sin(wv + ((i * 20) / n) * 0.35 * bend)], 0.6), UP, 0.25 - 0.05 * ((i * 20) / n) * bend)));
    // (T-979: uneven along its length at two scales, swollen and pinched, and ending bluntly round)
    const a = { pts, rad: pts.map((_, i) => s.radius * (1 + s.crinkle * (0.3 * Math.sin(i * 2.1 + wv) * Math.sin(i * 0.7) + 0.2 * Math.sin(i * 0.8 + 2 * wv))) * lerp(1, 0.9, i / n)) }, start = x.skin.vertexCount;
    roundEnd(a, x.q, x.D);
    tube(x.skin, a.pts, a.rad, sides, () => Z, (i) => lerp(0.55, 1, Math.min(1, i / n)));
    tints(x, start, (v) => (v - start > n * (sides + 1) ? 0.8 : 0.05));
    if (depth < 2 && r.chance(0.7)) { const [P, t] = along(pts, r.range(0.3, 0.6)); one(P, norm(add(t, perpendicular(t), 0.8)), L * 0.55, r.fork('b'), depth + 1); }
  };
  for (let k = 0; k < s.stems; k++) { const r = rng.fork(`r${k}`), a = k * GOLDEN, out: V = [Math.cos(a), 0, Math.sin(a)]; one(add([0, 0, 0], out, s.spread * 0.15 * r.float()), norm(add(UP, out, r.range(0.2, 0.8))), H * r.range(0.7, 1.2), r, 0); }
}

/**
 * Sea anemones (after Shick, "A Functional Biology of Sea Anemones", 1991): a column `height` tall and `radius` round,
 * flaring to an oral disc, the mouth a dip at its middle; round the disc's margin `blades` tentacles in cycles, the
 * outer ones longest, `bladeLength` long and `bladeWidth` thick, curling out and over by `crinkle`, in `surface.leaf`
 * paling to the tip; the tentacles sway in the surge, the column holds. Variant `leather`: a leather coral (Sarcophyton,
 * Fabricius and Alderslade, "Soft Corals and Sea Fans", 2001) instead: a smooth stalk under a broad cap `spread` across
 * whose margin folds up and down in `stems` ruffles by `crinkle`, no tentacles.
 */
function anemone(x: Ctx, rng: Random) {
  const v = x.s.variant;
  if (v === 'duster' || v === 'urchin' || v === 'star' || v === 'crinoid') return ({ duster, urchin, star, crinoid })[v](x, rng);
  const { s, H, q, D } = x, leather = s.variant === 'leather', R = s.radius, cap = leather ? s.spread * 0.5 : R * 1.35;
  const sides = Math.max(8, Math.round((leather ? 96 : 24) * q)), ph = rng.range(0, TAU), folds = Math.max(3, s.stems);
  const prof: [number, number][] = [];
  const nc = Math.max(3, Math.round(6 * q));
  // (a leather coral's stalk rises to 0.8 of the height, then its cap's underside flares out to a thick rounded rim)
  for (let k = 0; k <= nc; k++) { const v = k / nc; prof.push(leather ? [R * lerp(1.25, 1, smooth(0, 0.5, v)) + (cap * 0.92 - R) * Math.pow(smooth(0.45, 1, v), 1.5), H * lerp(0, 0.86, v) + H * 0.04 * smooth(0.6, 1, v)] : [R * lerp(1.1, 1, v) + (cap - R) * smooth(0.6, 1, v), H * v]); }
  if (leather) prof.push([cap, H * 0.95]);
  const nd = Math.max(2, Math.round((leather ? 6 : 3) * q));
  for (let k = 1; k <= nd; k++) { const v = k / nd; prof.push([cap * (1 - v) * (leather ? 0.96 : 1), H + cap * (leather ? 0.05 * Math.sin(Math.PI * Math.min(1, v * 1.5)) - 0.03 * v * v : -0.1 * v * v)]); }
  prof[prof.length - 1][0] = 0;
  const rim = prof.length - 1, top = prof.length - nd - 1;
  const fold = (rr: number, a: number) => s.crinkle * cap * (0.22 * Math.sin(a * folds + ph + 0.6 * Math.sin(a * 2)) + 0.07 * Math.sin(a * folds * 2.6 + 2 * ph)) * Math.pow(Math.min(1, rr / cap), 4);
  lathe(x, [0, -0.01 * H, 0], UP, prof, sides, {
    r: (k, a) => 1 + (k <= rim ? 0.04 * Math.sin(a * 3 + ph + k) : 0),
    // (a leather coral's ruffled margin: the cap's outer part folding up and down)
    // (T-976: a second order of smaller folds on the first, so the margin is lobed and folded, not one wave)
    lift: (k, a) => leather ? fold(prof[k][0], a) : 0,
    occ: (k) => k <= rim ? lerp(0.55, 0.95, k / rim) : lerp(1, 0.7, (k - rim) / nd),
    wind: () => Z,
    // (the cap's top, where the polyps stand, in the second colour; the stalk bare)
    tint: (k) => (s.tips > 0 ? (k >= top ? 0.55 : 0.1 * k / top) : 0),
  });
  if (leather) return leatherPolyps(x, cap, fold, rng.fork('polyps'));
  // (the tentacles: cycles of rings in from the margin, the outer longest, each a tapering tube rising then curling out)
  const T = Math.max(8, Math.round(s.blades * Math.pow(D, 0.5))), cycles = Math.min(4, Math.max(1, Math.round(T / 24))), steps = Math.max(3, Math.round(12 * q)), ts = Math.max(3, Math.round(5 * q));
  for (let i = 0; i < T; i++) {
    const r = rng.fork(`t${i}`), cyc = i % cycles, a = (i / T) * TAU * cycles + cyc * 0.5 + r.range(-0.08, 0.08);
    const out: V = [Math.cos(a), 0, Math.sin(a)], ri = cap * lerp(0.92, 0.45, cyc / Math.max(1, cycles)), L = s.bladeLength * lerp(1, 0.7, cyc / cycles) * r.range(0.8, 1.15);
    const p0 = add([0, H - 0.1 * cap * (1 - ri / cap) ** 2, 0], out, ri), curl = s.crinkle * r.range(0.6, 1.2), phase = r.range(0, 0.3);
    // (T-976: long tapering tentacles that rise, then arch out and over, each turned a little to one side)
    const side = norm(cross(UP, out)), sw = r.range(-0.35, 0.35);
    // (T-977: limp and sinuous, each bending back and forth along its length, nearly as thick at the tip as at the foot
    // with a blunt rounded end, as the tentacles of Condylactis and Entacmaea are)
    const wav = r.range(0.7, 1.3), wph = r.range(0, TAU);
    const pts = grown(p0, norm(add(UP, out, 0.25 + 0.5 * cyc / cycles)), steps, L / steps, 0.35 * curl, 12, (_p, d, i) => norm(add(add(add(out, UP, i < steps * 0.3 ? 0.6 : -0.9 * curl), side, sw + 1.1 * Math.sin((i / steps) * 7 * wav + wph)), d, 0.25)));
    tube(x.skin, pts, pts.map((_, k) => s.bladeWidth * 0.5 * lerp(1, 0.6, Math.pow(k / steps, 1.5))), ts, (k) => [k / steps, (0.6 * k) / steps, phase, 0], (k) => lerp(0.7, 1, k / steps));
    // (the tentacles in surface.leaf, a tint of 2 and up; above 2 the share of the way to the tip, which the skin
    // turns toward surface.barkAccent by `tips`)
    for (let v = x.skin.vertexCount - (steps + 1) * (ts + 1) - 1, k = 0; v < x.skin.vertexCount; v++, k++) x.skin.setTint(v, 2 + 0.999 * Math.min(1, Math.floor(k / (ts + 1)) / steps));
  }
}

/**
 * A leather coral's polyps, extended (T-977): `blades` × 4 thin stalks over the cap's top by Vogel's spiral (1979),
 * `bladeLength` long and `bladeWidth` thick, each a three-sided tube in two bends, leaning a little outward, in
 * `surface.leaf` turning to `surface.barkAccent` at the tip (the pale crown of eight tentacles) by `tips`. They sway a
 * little in the surge while the cap holds. Fewer with detail (by detail^1.2).
 */
function leatherPolyps(x: Ctx, cap: number, fold: (rr: number, a: number) => number, rng: Random) {
  const { s, H, D } = x, n = Math.round(s.blades * 4 * Math.pow(Math.min(1, D), 1.2)), R = cap * 0.9;
  for (let i = 0; i < n; i++) {
    const rr = R * Math.sqrt((i + 0.5) / n), a = i * GOLDEN + rng.range(-0.2, 0.2), v = 1 - rr / (cap * 0.96), out: V = [Math.cos(a), 0, Math.sin(a)];
    const p0 = add([0, H - 0.01 * H + cap * (0.05 * Math.sin(Math.PI * Math.min(1, v * 1.5)) - 0.03 * v * v) + fold(rr, a), 0], out, rr);
    const L = s.bladeLength * rng.range(0.6, 1.2), d = norm(add(add(UP, out, 0.15 + 0.5 * (rr / cap) ** 2), perpendicular(UP), rng.range(-0.2, 0.2))), ph = rng.range(0, 0.3);
    const p1 = add(add(p0, d, L * 0.55), out, L * 0.08), p2 = add(add(p1, d, L * 0.45), out, L * 0.12);
    const start = x.skin.vertexCount;
    tube(x.skin, [add(p0, d, -s.bladeWidth), p1, p2], [s.bladeWidth * 0.5, s.bladeWidth * 0.42, s.bladeWidth * 0.5], 3, (k) => [0.25 * k / 2, 0.5 * k / 2, ph, 0.05 * k], () => 0.9);
    for (let v2 = start, k = 0; v2 < x.skin.vertexCount; v2++, k++) x.skin.setTint(v2, 2 + 0.999 * Math.min(1, Math.floor(k / 4) / 2));
  }
}

/** A thin straight rod in the skin from `p` along `d`, `L` long, `w` thick at its foot tapering by `taper`, three-sided,
 * in surface.leaf (tint 2) turning toward surface.barkAccent toward its end by `tips`. Spines, radioles, pinnules. */
function rod(x: Ctx, p: V, d: V, L: number, w: number, taper: number, wd: (k: number) => Wind, mid?: V) {
  const start = x.skin.vertexCount, pts = mid ? [p, add(p, mid, L * 0.5), add(add(p, mid, L * 0.5), d, L * 0.5)] : [p, add(p, d, L)];
  tube(x.skin, pts, pts.map((_, k) => w * lerp(1, taper, k / (pts.length - 1))), 3, wd, () => 0.9);
  for (let v = start, k = 0; v < x.skin.vertexCount; v++, k++) x.skin.setTint(v, 2 + 0.999 * (x.s.tips > 0 ? Math.min(1, Math.floor(k / 4) / (pts.length - 1)) : 0));
}

/**
 * Feather-duster worms (Sabellastarte, Sabella; T-977; Fauchald and Rouse, "Polychaete systematics", 1997): `stems`
 * leathery tubes `radius` thick and up to `height` tall, packed within `spread`, each opening in a funnel of `blades`
 * radioles `bladeLength` long and `bladeWidth` thick, fanning 25-50 degrees out from upright. The crowns sway; the
 * tubes hold. (Real crowns snap back into the tube when touched; the library has no such event, so they stay out.)
 */
function duster(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, T = Math.max(6, Math.round(s.blades * Math.pow(D, 0.5)));
  for (let k = 0; k < s.stems; k++) {
    const r = rng.fork(`w${k}`), a = k * GOLDEN, out: V = [Math.cos(a), 0, Math.sin(a)], Hk = H * (k ? r.range(0.55, 1) : 1), lean = norm(add(UP, out, r.range(0.05, 0.35)));
    const base = add([0, -0.01, 0], out, s.spread * 0.5 * Math.sqrt((k + 0.3) / s.stems)), top = add(base, lean, Hk), ph = r.range(0, 0.3);
    tube(x.skin, [base, add(base, lean, Hk * 0.5), top], [s.radius * 1.1, s.radius, s.radius * 0.95], Math.max(4, Math.round(7 * q)), () => Z, (i) => lerp(0.5, 0.9, i / 2));
    const fa = r.range(25, 50) * RAD, sp = r.range(0, TAU);
    for (let i = 0; i < T; i++) {
      const b = (i / T) * TAU + sp, o: V = [Math.cos(b), 0, Math.sin(b)], d = norm(add(scale(lean, Math.cos(fa)), o, Math.sin(fa))), L = s.bladeLength * r.range(0.85, 1.1);
      rod(x, add(top, o, s.radius * 0.6), d, L, s.bladeWidth * 0.5, 0.5, (j) => [(Hk + L * j / 2) / H * 0.8, j / 2, ph, 0.1 * j], norm(add(d, lean, 0.4)));
    }
  }
}

/**
 * A sea urchin (Echinus, Strongylocentrotus, Diadema; T-977): a test `radius` round and `height` tall, flattened below,
 * and `blades` × 3 spines `bladeLength` long and `bladeWidth` thick standing out square to it, spread evenly over all
 * but its underside by Vogel's spiral (1979) on the sphere, in `surface.leaf` toward `surface.barkAccent` at the tips.
 * Still.
 */
function urchin(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, R = s.radius, h = H * 0.5, nr = Math.max(4, Math.round(10 * q));
  const prof: [number, number][] = [];
  // (the lower half flatter than the upper, meeting it without a step at the equator: T-981, the step read as facets)
  for (let k = 0; k <= nr; k++) { const t = (k / nr) * Math.PI; const c = 1 - Math.cos(t); prof.push([k === 0 || k === nr ? 0 : R * Math.sin(t), t < Math.PI / 2 ? h * (0.8 * c + 0.2 * c * c) : h * c]); }
  lathe(x, [0, 0, 0], UP, prof, Math.max(8, Math.round(20 * q)), { occ: (k) => lerp(0.4, 0.8, k / nr), wind: () => Z, r: (_k, a) => 1 + 0.03 * Math.cos(a * 5) });
  const n = Math.max(20, Math.round(s.blades * 3 * Math.max(0.4, Math.min(1, D)))), rr = rng.fork('spines');
  // (T-984: the turn is the golden angle itself; it was the golden angle times 2.4, which is within 0.03% of 330°, so the
  // spines stood in twelve meridian rows, read as vertical lines from the side)
  for (let i = 0; i < n; i++) {
    const y = 1 - 1.5 * (i + 0.5) / n, rad = Math.sqrt(Math.max(0, 1 - y * y)), a = i * GOLDEN;
    const p: V = [R * rad * Math.cos(a), h + h * y, R * rad * Math.sin(a)], nn = norm([p[0] / (R * R), (p[1] - h) / (h * h), p[2] / (R * R)]);
    rod(x, add(p, nn, -s.bladeWidth), norm(add(nn, [rr.range(-0.15, 0.15), rr.range(-0.1, 0.1), rr.range(-0.15, 0.15)])), s.bladeLength * rr.range(0.6, 1.1), s.bladeWidth * 0.5, 0.15, () => Z);
  }
}

/**
 * A starfish (Asterias; T-977): `stems` arms (5) round a central disc, `spread` across tip to tip and `height` thick at
 * the middle, the arms tapering and thinning to their tips, which curl up a little by `crinkle`. One lathe whose radius
 * swells into the arms round the circle. Still.
 */
function star(x: Ctx, rng: Random) {
  const { s, H, q } = x, R = s.spread * 0.5, arms = Math.max(3, s.stems), sides = Math.max(arms * 6, Math.round(arms * 28 * q)), nr = Math.max(3, Math.round(9 * q)), ph = rng.range(0, TAU);
  // (the underside runs out to 0.85 of the reach, so a tip curled up shows no steep dark face under it: T-981)
  const prof: [number, number][] = [[0, 0], [R * 0.85, 0.04 * H], [R, 0.2 * H]];
  for (let k = 1; k <= nr; k++) { const v = 1 - k / nr; prof.push([k === nr ? 0 : R * v, H * (0.25 + 0.75 * Math.sqrt(1 - v * v))]); }
  lathe(x, [0, 0, 0], UP, prof, sides, {
    r: (_k, a) => 0.22 + 0.78 * lobe(a, ph, arms, 2.2),
    lift: (k, a) => s.crinkle * H * 1.2 * Math.pow(prof[k][0] / R, 3) * lobe(a, ph, arms, 2.2),
    occ: (k) => (k < 1 ? 0.4 : k < 2 ? 0.7 : lerp(1, 0.85, (k - 2) / nr)), wind: () => Z, tint: (k) => (s.tips > 0 ? (k <= 3 ? 0.8 : 0.1) : 0),
  });
}

/**
 * A feather star (a crinoid, Comanthus, Antedon; T-977): a small cup `radius` round on the bottom, `stems` arms
 * `height` long arching out and curling up at their ends by `crinkle`, each with `blades` pairs of pinnules
 * `bladeLength` long either side (the feathers), in `surface.leaf`. The arms sway in the surge.
 */
function crinoid(x: Ctx, rng: Random) {
  const { s, H, q, D } = x, n = Math.max(4, Math.round(16 * Math.pow(D, 0.75))), m = Math.max(1, Math.round(s.blades * Math.pow(D, 1.2)));
  blob(x, [0, 0, 0], UP, s.radius * 2, s.radius, D >= 0.5 ? 6 : 4, Z, 0.6);
  for (let k = 0; k < s.stems; k++) {
    const r = rng.fork(`a${k}`), a = (k / s.stems) * TAU + r.range(-0.15, 0.15), out: V = [Math.cos(a), 0, Math.sin(a)], L = H * r.range(0.8, 1.1), curl = s.crinkle * r.range(0.6, 1.2), ph = r.range(0, 0.3);
    const pts = grown(add([0, s.radius * 1.4, 0], out, s.radius * 0.6), norm(add(out, UP, 0.6)), n, L / n, 0.3, 16, (_p, _d, i) => norm(add(add(out, UP, 0.5 - 2.2 * curl * Math.max(0, i / n - 0.25)), out, -1.4 * curl * Math.max(0, i / n - 0.6))));
    const wd = (i: number): Wind => [i / n, i / n, ph, 0];
    tube(x.skin, pts, pts.map((_, i) => s.radius * 0.35 * lerp(1, 0.4, i / n)), Math.max(3, Math.round(5 * q)), wd, () => 0.8);
    for (let j = 0; j < m; j++) {
      const t = (j + 0.5) / m, [P, tan] = along(pts, t), sd = norm(cross(tan, UP), perpendicular(tan)), w = wd(t * n);
      for (const k2 of [-1, 1]) rod(x, P, norm(add(add(scale(sd, k2), tan, 0.7), UP, 0.2)), s.bladeLength * lerp(1, 0.5, t), s.bladeWidth * 0.5, 0.3, () => w);
    }
  }
}

/**
 * A giant clam (Tridacna maxima, T. crocea; T-977; Rosewater, "The family Tridacnidae", 1965): a heavy shell
 * `spread` long, gaping upward, its valves fluted with `blades` radial folds and its margin scalloped by `crinkle`; the
 * coloured mantle (`surface.leaf`, spotted toward `surface.barkAccent` by `tips`) swelling out over the gape and over the
 * shell's rim in wavy lobes. Still.
 */
function clam(x: Ctx, rng: Random) {
  // (T-979: the two valves one bowl, long across the hinge, pinched where they meet at each end; thick-walled, the
  // outside fluted in `blades` broad radial folds that run up into a zigzag rim (the valves' interlocking margin), the
  // lip rounded over, the mantle filling the gape from lip to lip and bulging a little over it, crested along the
  // middle where the siphon opens)
  const { s, H, q } = x, R = s.spread * 0.5, folds = Math.max(3, s.blades), sides = Math.max(folds * 4, Math.round(folds * 12 * q)), ph = rng.range(0, TAU);
  const zig = (a: number) => Math.abs(((a * folds) / TAU + 0.25) % 1 - 0.5) * 4 - 1, pinch = (a: number) => 1 - 0.18 * lobe(a, Math.PI / 2, 2, 10);
  const prof: [number, number][] = [[0, -0.1 * H], [R * 0.55, 0], [R * 0.88, 0.25 * H], [R, 0.55 * H], [R * 0.96, 0.74 * H], [R * 0.88, 0.8 * H], [R * 0.8, 0.72 * H]];
  lathe(x, [0, 0, 0], UP, prof, sides, {
    ref: [1, 0, 0], flat: 0.5,
    r: (k, a) => pinch(a) * (1 + s.crinkle * 0.1 * Math.cos(a * folds) * smooth(0, 3, k)),
    lift: (k, a) => s.crinkle * H * 0.16 * zig(a) * smooth(1, 4, k),
    occ: (k) => [0.4, 0.55, 0.8, 1, 1, 0.9, 0.5][k], wind: () => Z,
  });
  const mp: [number, number][] = [[R * 0.9, 0.78 * H], [R * 0.75, 0.82 * H], [R * 0.5, 0.86 * H], [R * 0.25, 0.9 * H], [R * 0.08, 0.84 * H]];
  lathe(x, [0, 0, 0], UP, mp, Math.max(16, Math.round(80 * q)), {
    ref: [1, 0, 0], flat: 0.5,
    r: (k, a) => pinch(a) * (1 + (k ? 0 : s.crinkle * 0.1 * Math.cos(a * folds))),
    lift: (k, a) => s.crinkle * H * 0.16 * zig(a) * (k ? 0.4 : 1) + 0.02 * H * Math.sin(a * folds * 3 + ph),
    occ: (k) => (k ? 1 : 0.8), wind: () => Z, tint: (k) => 2 + (s.tips > 0 ? 0.999 * [1, 0.7, 0.3, 0.6, 0.1][k] : 0),
  });
}

/**
 * A bed of shells on a patch `spread` across, `blades` of them, laid out by Vogel's sunflower spiral ("A better way to
 * construct the sunflower head", 1979) jittered, inside a ragged rim. `mussel`: blue mussels (Mytilus) `bladeLength`
 * long, standing on their pointed ends on the byssus at all tilts, leaning together, a few on top of others by `crinkle`
 * (Seed and Suchanek, "Population and community ecology of Mytilus", 1992). `barnacle`: acorn barnacles (Semibalanus),
 * `bladeLength` across, low cones of six wall plates round a closed lid; where crowded they grow narrower and taller
 * (Barnes and Powell, "The development, general morphology and subsequent elimination of barnacle populations", 1950).
 * Still: no wind weights.
 */
function shells(x: Ctx, rng: Random) {
  // (the whole bed is laid out at every detail, then a share of it kept, as many as the detail asks: the tallest and the
  // outermost always, so the bed keeps its size; each shell is drawn coarser only below detail 0.15)
  if (x.s.variant === 'clam') return clam(x, rng);
  const { s, D } = x, mussel = s.variant !== 'barnacle', R = s.spread * 0.5, n = Math.max(6, s.blades), fine = D >= 0.15;
  const er = rng.fork('rim'), k1 = er.range(0, TAU), k2 = er.range(0, TAU), lean = er.range(0, TAU);
  const pts: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const r = R * Math.sqrt((i + 0.5) / n) * (1 + rng.range(-0.12, 0.12) / Math.sqrt(n) * 3), a = i * GOLDEN + rng.range(-0.3, 0.3) * Math.sqrt(Math.PI / (i + 1));
    if (r > R * (0.85 + 0.1 * Math.sin(a * 3 + k1) + 0.06 * Math.sin(a * 7 + k2))) continue;
    pts.push([r * Math.cos(a), r * Math.sin(a), rng.float()]);
  }
  const near = pts.map(([px, pz], i) => { let d = Infinity; pts.forEach(([qx, qz], j) => { if (j !== i) d = Math.min(d, Math.hypot(px - qx, pz - qz)); }); return d; });
  // (barnacles, T-976: every size from a quarter of bladeLength across to all of it, most of them small, placed the
  // biggest first, each at the first of 24 random places where it does not overlap one already down (dart throwing:
  // Cook, "Stochastic Sampling in Computer Graphics", 1986), so big old ones stand among crowds of young)
  const rbs: number[] = [];
  if (!mussel) {
    const br = rng.fork('darts'), sizes = Array.from({ length: n }, () => s.bladeLength * 0.5 * lerp(0.2, 1, Math.pow(br.float(), 3))).sort((a, b) => b - a);
    pts.length = 0; near.length = 0;
    for (const rb of sizes) for (let t = 0; t < 40; t++) {
      const rr = R * Math.sqrt(br.float()), a = br.range(0, TAU), px = rr * Math.cos(a), pz = rr * Math.sin(a);
      if (rr + rb > R * (0.85 + 0.1 * Math.sin(a * 3 + k1) + 0.06 * Math.sin(a * 7 + k2))) continue;
      if (pts.some(([qx, qz], j) => Math.hypot(px - qx, pz - qz) < (rbs[j] + rb) * 0.8)) continue;
      pts.push([px, pz, br.float()]); rbs.push(rb); break;
    }
    // (crowding: the share of the room round each that its neighbours take)
    pts.forEach(([px, pz], i) => { let c = 0; pts.forEach(([qx, qz], j) => { if (j !== i && Math.hypot(px - qx, pz - qz) < (rbs[i] + rbs[j]) * 1.5) c++; }); near.push(Math.min(6, c) / 6); });
  }
  const shell = pts.map(([px, pz, u], i) => {
    const r = rng.fork(`s${i}`), sz = s.bladeLength * r.range(0.6, 1.15) * (1 - 0.25 * Math.hypot(px, pz) / R);
    if (mussel) {
      // (T-977: steeper, 15-60 degrees, so the bed stands packed on the byssus as Mytilus beds do, not lying about)
      const top = u < s.crinkle * 0.3, tilt = r.range(15, 60) * RAD + (top ? 0.5 : 0), az = lean + r.range(-0.6, 0.6);
      return { px, pz, r, sz, top, ax: norm([Math.sin(tilt) * Math.cos(az), Math.cos(tilt), Math.sin(tilt) * Math.sin(az)]), rb: 0, h: (top ? sz * 0.35 : 0) + sz * Math.cos(tilt) };
    }
    const rb = rbs[i];
    return { px, pz, r, sz, top: false, ax: UP, rb, h: rb * lerp(0.6, 1.5, near[i]) * r.range(0.85, 1.15) };
  });
  // (which to keep: by a random rank, the tallest few and the four outermost first)
  const rank = shell.map((_c, i) => pts[i][2]), by = (f: (i: number) => number) => shell.reduce((m, _, i) => (f(i) > f(m) ? i : m), 0);
  for (const i of [by((i) => shell[i].h), by((i) => shell[i].px), by((i) => -shell[i].px), by((i) => shell[i].pz), by((i) => -shell[i].pz)]) rank[i] = -1;
  const keep = new Set([...rank.keys()].sort((a, b) => rank[a] - rank[b] || a - b).slice(0, Math.max(6, Math.round(shell.length * Math.min(1, D)))));
  shell.forEach(({ px, pz, r, sz, top, ax, rb, h }, i) => {
    if (!keep.has(i)) return;
    if (mussel) {
      // (a shell: a teardrop turned about its long axis, pointed at the hinge, broad and round behind, flattened between
      // its valves, the back humped; standing on its point, tilted 35-80 degrees, the darker gape along the seam)
      const rings = fine ? 7 : 4, W = sz * 0.26, base: V = [px, top ? sz * 0.35 : -sz * 0.05, pz];
      const prof: [number, number][] = [];
      // (T-976: a wedge, widening nearly straight from the pointed umbo to the broad round end, as Mytilus is)
      // (the rings closer together toward the broad end, so its outline closes round, not to a point)
      for (let k = 0; k <= rings; k++) { const v = fine ? [0, 0.22, 0.45, 0.66, 0.8, 0.9, 0.96, 1][k] : k / rings; prof.push([k === rings ? 0 : W * (v < 0.75 ? 0.12 + 0.88 * Math.pow(v / 0.75, 0.8) : Math.sqrt(1 - ((v - 0.75) / 0.25) ** 2)), sz * v]); }
      // (the hinge and umbo worn pale, in surface.leaf; darker growth bands ring by ring; a ridge where the valves meet)
      const dirt = r.range(0.75, 1), wr = r.range(0.6, 1);
      // (T-977: the valves thin toward the broad end, so it closes in an edge, not a droplet's round cap; the dorsal
      // side humped, the ventral side nearly straight)
      lathe(x, base, ax, prof, fine ? 8 : 5, {
        ref: rotate(perpendicular(ax), ax, r.range(0, TAU)), flat: 0.5,
        r: (k, a) => (1 + 0.22 * Math.sin(a) * Math.sin((Math.PI * k) / rings)) * (1 + 0.07 * Math.pow(Math.abs(Math.sin(a)), 10)) * (1 - 0.6 * smooth(0.45, 1, k / rings) * Math.cos(a) ** 2),
        occ: (k, a) => dirt * lerp(0.5, 1, k / rings) * (1 - 0.12 * (k % 2)) * (1 - 0.45 * Math.pow(Math.abs(Math.sin(a)), 14)),
        // (the umbo worn pale, toward surface.barkAccent by `tips`, and (T-979) a worn streak along the dorsal hump where the
        // valves rub; growth lines are the skin's, along the arc)
        tint: (k, a) => (s.tips > 0 ? clamp(Math.max(0, 1 - k / 3) + 0.7 * smooth(0.5, 0.95, Math.sin(a)) * (1 - k / rings), 0, 1) * wr : 0), wind: () => Z,
      });
      return;
    }
    // (a barnacle: a low volcano of six ridged wall plates, its base as wide as the room it has, taller the more crowded;
    // a lid of plates closing a diamond opening, sunk in the crater, or in an empty one a dark hole; dirty, each its own)
    const tw = r.range(0, TAU), dead = r.chance(0.12), dirt = r.range(0.45, 1), lid = dead ? 0.15 : 0.8, green = r.chance(0.35) ? r.range(0.6, 1) : r.range(0, 0.25), sides = fine ? (rb > s.bladeLength * 0.3 ? 12 : 8) : 4;
    const diamond = (a: number) => 1 / (Math.abs(Math.cos(a - tw)) + Math.abs(Math.sin(a - tw)));
    lathe(x, [px, -0.1 * h, pz], norm([r.range(-0.12, 0.12), 1, r.range(-0.12, 0.12)]), [[rb, 0], [rb * 0.8, h * 0.5], [rb * 0.5, h], [rb * 0.38, h * 0.88], [rb * 0.28, h * lid], [0, h * lid * 0.95]], sides, {
      ref: [Math.cos(tw), 0, Math.sin(tw)],
      r: (k, a) => k >= 3 ? 0.8 + 0.3 * diamond(a) : (1 + 0.1 * Math.sin(a * 2 + tw)) * (1 + (k < 2 ? 0.1 : 0.05) * Math.pow(Math.abs(Math.cos(3 * (a - tw))), 6)),
      occ: (k) => dirt * [0.5, 0.8, 1, 0.5, dead ? 0.08 : 0.35, dead ? 0.05 : 0.3][k],
      wind: () => Z,
      // (a green film of algae on some, toward surface.barkAccent by `tips`, the rest a little worn)
      tint: (k) => (s.tips > 0 && k < 3 ? green : 0),
    });
  });
}

/** Grows an aquatic plant (see the header): the recipe's structure and foliage, detail 0..1, seeded random. */
export function growAquatic(s: AquaticStructure, f: Foliage, detail: number, rng: Random): PlantGeometry {
  const D = clamp(detail, 0.02, 1), skin = new MeshBuilder(4096, 4096, { tint: true }), leaf = new MeshBuilder(4096, 4096, { tint: true });
  const still = s.form === 'coral-branch' || s.form === 'coral-brain' || s.form === 'sponge' || s.form === 'shells';
  const x: Ctx = { skin, leaf, s, f, D, q: Math.sqrt(D), H: Math.max(0.02, s.height), still, band: 0.4 * Math.max(0.02, cardHalfWidth(f.leafShape, f.leafAspect) - 0.06) };
  const build = { kelp, weed, 'coral-branch': coralBranch, 'coral-brain': coralBrain, 'coral-fan': coralFan, sponge, anemone, shells }[s.form] ?? kelp;
  build(x, rng.fork(s.form));
  const leaves = leaf.build();
  return assemble({ bark: skin.build(), ...(leaves.indices.length ? { leaves } : {}) });
}
