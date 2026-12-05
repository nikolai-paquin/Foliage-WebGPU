// A leaf's outline as plain maths, for the solid (real-triangle) leaves of @foliage/core/cluster.
//
// The leaf atlas painter (packages/three/src/atlas.ts: leafForm, leafOutline, leafPolys) draws each leaf from the
// recipe's shape fields; core cannot import the adapter, so the same shape system is re-derived here from the same
// recipe fields. THE TWO MUST AGREE: a solid leaf laid on a card's atlas cell has to sit exactly on the painted leaf,
// so its atlas uvs pick up the painted colour and veins. test/cluster-leaf.test.ts compares this file's outline with
// atlas.ts's leafOutline point for point; change both together. Only the outline is re-derived (no veins, no colour).
//
// The shape system (atlas.ts's, after the descriptions of leaf form in Ellis et al., "Manual of Leaf Architecture",
// 2009): one row a shape, one blade function. A blade is a half-width profile either side of a slightly curved midrib,
// shaped by lobes and teeth; palmate leaves are several blades fanned from the stalk's top, compound leaves several
// leaflets along or round a rachis.
//
// Triangulation: each blade is cut along its midrib into a right and a left half, and each half (a simple polygon:
// the margin out and the midrib back) is triangulated by ear clipping (Meisters, "Polygons have ears", American
// Mathematical Monthly, 1975: every simple polygon of more than three vertices has two non-overlapping ears, so
// cutting off one ear at a time always finishes, in n - 2 triangles). Cutting along the midrib puts vertices on it, so
// the leaf can be folded there (a shallow V, as real blades are) without the triangles spanning the crease.
import type { Random } from './random';
import { LEAF_SHAPES } from './recipe';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

// (each 0 at both ends, normalised to a peak of 1 below; the rest are t^a (1 - t)^b) — atlas.ts's PROFILES
const PROFILES: ((t: number) => number)[] = [
  (t) => Math.sin(Math.PI * Math.pow(t, 0.72)) * (1 - 0.2 * t * t),
  (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 1.3),
  (t) => Math.sin(Math.PI * Math.pow(t, 1.05)),
  (t) => Math.pow(Math.max(0, 1 - (2 * t - 1) ** 2), 0.55) * (1 - 0.12 * t),
  (t) => { const a = t * 1.6, b = Math.sqrt(Math.max(0, 1 - t * t)), k = 0.12, h = clamp01(0.5 + (0.5 * (b - a)) / k); return Math.max(0, b + (a - b) * h - k * h * (1 - h)); },
];
const peakOf = (p: (t: number) => number) => { let m = 0; for (let i = 0; i <= 200; i++) m = Math.max(m, p(i / 200)); return m; };
const PEAKS = PROFILES.map(peakOf);
const beta = (a: number, b: number) => { const p = (t: number) => Math.pow(t, a) * Math.pow(1 - t, b), k = p(a / (a + b)); return (t: number) => p(t) / k; };

// One row per shape in LEAF_SHAPES order: kind (0 one blade, 1 palmate lobes, 2 pinnate leaflets, 3 palmate leaflets,
// 4 needles), own profile (-1 beta), a, b, width over length, lobes, lobe depth, lobe sharpness, parts, veins, heart,
// notch. Must equal atlas.ts's SHAPE.
const SHAPE: readonly (readonly number[])[] = [
  [0, 0, 0.7, 1, 1, 0, 0, 0.5, 0, 0, 0, 0], [0, 1, 0.8, 1.2, 0.5, 0, 0, 0.5, 0, 0, 0, 0], [0, 2, 1, 1, 1.1, 4, 0.42, 0.5, 0, 0, 0, 0],
  [0, 3, 0.55, 0.55, 1.25, 0, 0, 0.5, 0, 0, 0, 0], [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], [1, -1, 0.55, 1.35, 0.72, 0, 0, 0.5, 5, 1, 0, 0],
  [0, 2, 1, 1, 1.15, 4, 0.55, 0.5, 0, 0, 0, 0], [0, 2, 1, 1, 1.3, 3, 0.66, 3, 0, 0, 0, 0], [0, -1, 0.42, 1.15, 1.05, 0, 0, 0.5, 0, 1, 1, 0],
  [0, 4, 1, 1, 1.75, 0, 0, 0.5, 0, 2, 0, 0.09], [0, -1, 1, 1, 0.72, 0, 0, 0.5, 0, 0, 0, 0], [0, -1, 0.85, 0.95, 0.2, 0, 0, 0.5, 0, 0, 0, 0],
  [0, -1, 0.38, 1.45, 1.1, 0, 0, 0.5, 0, 0, 0, 0], [0, -1, 0.9, 0.85, 0.78, 0, 0, 0.5, 0, 0, 0, 0], [2, -1, 0.9, 1, 0.34, 0, 0, 0.5, 9, 0, 0, 0],
  [3, -1, 1.6, 0.6, 0.3, 0, 0, 0.5, 7, 0, 0, 0], [3, -1, 1, 1, 0.55, 0, 0, 0.5, 3, 0, 0, 0], [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0],
  [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0],
  [0, -1, 0.5, 1.15, 1.1, 7, 0, -0.32, 0, 0, 1, 0],
];
const EDGES = ['smooth', 'serrate', 'double', 'wavy', 'spiny'];
const BLADE_BASE = 0.085, BLADE_TIP = 0.975;

/** A leafShape (a name or its index in LEAF_SHAPES) as its row in the table (atlas.ts's shapeIndex). */
export const shapeRow = (v: number | string) => (typeof v === 'number' ? Math.min(SHAPE.length - 1, Math.max(0, Math.round(v) || 0)) : Math.max(0, LEAF_SHAPES.indexOf(v as never)));
/** The shape's width over length (the table's column, atlas.ts's SHAPE[i][4]). */
export const shapeWidth = (v: number | string) => SHAPE[shapeRow(v)][4];
/** The shape's kind: 0 one blade, 1 palmate lobes, 2 pinnate leaflets, 3 palmate leaflets, 4 needles. */
export const shapeKind = (v: number | string) => SHAPE[shapeRow(v)][0];

/** One blade in cell units: base (ox, oy), direction ang (radians from up the cell), length, widest half-width. */
export interface SolidBlade {
  ox: number; oy: number; ang: number; len: number; maxHalf: number; heart: number; notch: number; lift: number;
  mid(t: number): number;
  /** Half-width either side; `teeth` false leaves the teeth out (a solid leaf at a few points a side would alias them). */
  half(t: number, side: 1 | -1, teeth?: boolean): number;
}
export interface LeafLookFields { edge?: string; tip?: string; base?: string; asymmetry?: number; leaflets?: number }

function makeBlade(ox: number, oy: number, ang: number, len: number, maxHalf: number, profile: (t: number) => number, nLobes: number, depth: number, sharp: number,
  edge: number, amp: number, rand: Random, asym: number, heart = 0, notch = 0, lift = 0): SolidBlade {
  // (the random draws in atlas.ts's order: lean, two skews, two lobe phases)
  const lean = rand.range(-0.022, 0.022) * (len / 0.89), skew = [1 + rand.range(-0.06, 0.06) + asym * 0.25, 1 + rand.range(-0.06, 0.06) - asym * 0.25];
  const lobePhase = [rand.range(-0.15, 0.15), rand.range(-0.15, 0.15)];
  const teeth = edge === 4 ? Math.round(3 + 4 * amp) : edge === 3 ? Math.round(4 + 5 * amp) : Math.round((16 + 26 * amp) * (nLobes ? 1.6 : 1) * Math.sqrt(len / 0.89));
  const smooth = (t: number) => (t <= 0 || t >= 1 ? 0 : profile(t) * maxHalf);
  const lobe = (t: number, k: number) => {
    if (!nLobes) return 1;
    const w = smoothstep(0.02, 0.2, t) * (1 - smoothstep(0.85, 1, t)), u = Math.abs(Math.sin(Math.PI * (nLobes * t + 0.25 + lobePhase[k])));
    return 1 - depth * w * (sharp < 0 ? Math.sqrt(Math.max(0, 1 - (u / sharp) ** 2)) : 1 - Math.pow(u, sharp));
  };
  const tooth = (t: number, k: number) => {
    if (!amp || !edge) return 1;
    const ramp = smoothstep(0.06, 0.22, t) * (1 - smoothstep(0.9, 1, t)), q = t * teeth + k * 0.37, f = q % 1;
    if (edge === 3) return 1 - amp * 0.1 * (0.5 + 0.5 * Math.sin(f * 2 * Math.PI)) * ramp;
    if (edge === 4) return 1 - amp * 0.42 * Math.pow(1 - Math.abs(2 * f - 1), 0.6) * ramp;
    const saw = f < 0.78 ? f / 0.78 : (1 - f) / 0.22;
    return 1 - amp * 0.075 * (1 - saw) * ramp * (edge === 2 && Math.floor(q) % 2 ? 0.4 : 1);
  };
  return {
    ox, oy, ang, len, maxHalf, heart, notch, lift,
    mid: (t) => lean * Math.sin(Math.PI * clamp01(t)) * (0.4 + 0.6 * clamp01(t)),
    half: (t, side, withTeeth = true) => { const k = side > 0 ? 0 : 1; return smooth(t) * skew[k] * lobe(t, k) * (withTeeth ? tooth(t, k) : 1); },
  };
}

/** A point of a blade at t along and s across (cell units), with the heart's, notch's and slant's pull (atlas.ts's bladeAt). */
export function bladePoint(b: SolidBlade, t: number, s: number): [number, number] {
  let along = t * b.len;
  const off = (s - b.mid(t)) / b.maxHalf;
  if (b.notch) along -= b.notch * b.len * Math.exp(-((off / 0.3) ** 2)) * smoothstep(0.55, 1, t);
  if (b.lift) along += b.lift * b.len * Math.abs(off);
  if (b.heart) along -= b.heart * b.len * (1 - Math.exp(-((off / 0.3) ** 2))) * (1 - smoothstep(0.02, 0.4, t));
  const c = Math.cos(b.ang), n = Math.sin(b.ang);
  return [b.ox + s * c + along * n, b.oy - s * n + along * c];
}

/** A leaf's blades from the recipe's shape fields (atlas.ts's leafForm, the blades only), the first the main one. */
export function solidLeafBlades(shape: number | string, aspect: number, serration: number, lobes: number, rand: Random, look: LeafLookFields = {}): SolidBlade[] {
  const row = SHAPE[shapeRow(shape)];
  let [kind, own, a, b, width, nLobes, depth, sharp, parts, , heart, notch] = row;
  const edge = kind === 4 || sharp < 0 ? 0 : Math.max(0, EDGES.indexOf(look.edge ?? 'serrate')), amp = serration, asym = look.asymmetry ?? 0;
  const tip = look.tip ?? 'auto', base = look.base ?? 'auto';
  if (tip !== 'auto' || base !== 'auto') own = -1;
  if (tip === 'pointed') { b = Math.max(b, 1.25); notch = 0; } else if (tip === 'rounded') { b = 0.45; notch = 0; } else if (tip === 'notched') { b = Math.min(b, 0.45); notch = 0.1; }
  if (base === 'wedge') { a = Math.max(a, 1.4); heart = 0; } else if (base === 'round') { a = 0.5; heart = 0; } else if (base === 'heart') { a = 0.42; heart = 1; }
  const profile = own >= 0 ? (t: number) => PROFILES[own](t) / PEAKS[own] : beta(a, b);
  if (lobes > 0) { if (kind === 1) parts = Math.max(3, lobes); else nLobes = lobes; }
  if (sharp < 0) { depth = Math.min(0.97, 0.25 + 0.75 * amp); sharp *= 1 + 2 * Math.max(0, depth - 0.7); }
  if ((look.leaflets ?? 0) > 0 && kind >= 2) parts = look.leaflets!;
  const blades: SolidBlade[] = [];
  const L = BLADE_TIP - BLADE_BASE;
  if (kind === 0 || kind === 4) {
    const hd = heart ? 0.15 : 0, len = L / (1 + hd + (sharp < 0 ? 0.05 : 0));
    blades.push(makeBlade(0.5, BLADE_BASE + hd * len, 0, len, Math.min(0.455, 0.5 * aspect * width * L), profile, nLobes, depth, sharp, edge, amp, rand, asym, hd, notch, sharp < 0 ? 0.2 : 0));
  } else if (kind === 1 || kind === 3) {
    const n = Math.max(1, Math.round(parts)), py = kind === 1 ? 0.34 : 0.3, gap = kind === 3 ? 0.035 : 0;
    const step = (n <= 3 ? 48 : Math.min(kind === 1 ? 50 : 40, 190 / (n - 1))) * RAD, top = (((n - 1) / 2) * step) || 1;
    const order = Array.from({ length: n }, (_, i) => i - (n - 1) / 2).sort((x, y) => Math.abs(x) - Math.abs(y));
    for (const k of order) {
      const ang = k * step, len = (BLADE_TIP - py - gap) * (1 - (kind === 1 ? 0.45 : 0.4) * Math.pow(Math.abs(ang) / Math.max(top, 100 * RAD), 1.3));
      blades.push(makeBlade(0.5 + Math.sin(ang) * gap, py + Math.cos(ang) * gap, ang, len, 0.5 * aspect * width * len * 1.4, profile, 0, 0, 0.5, edge, amp, rand, asym));
    }
  } else {
    const pairs = Math.max(1, Math.floor((parts - 1) / 2)), mh = 0.5 * aspect * width * 1.4;
    const space = (0.84 - 0.1) / (pairs + 0.8), Ll = Math.min(0.46 / (0.82 + mh), space * 2.1), Lt = Math.min(0.34, Math.max(0.1, Ll * 1.05));
    const topY = BLADE_TIP - Lt;
    for (let k = 0; k <= pairs; k++) {
      if (k === pairs) { blades.unshift(makeBlade(0.5, topY, 0, Lt, mh * Lt, profile, 0, 0, 0.5, edge, amp, rand, asym)); break; }
      const y = 0.1 + (k + 0.5) * ((topY - 0.1) / pairs), ll = Ll * (0.82 + 0.18 * (k / pairs));
      for (const side of [1, -1]) blades.push(makeBlade(0.5, y, side * 58 * RAD, ll, mh * ll, profile, 0, 0, 0.5, edge, amp, rand, asym));
    }
  }
  return blades;
}

const clampCell = (p: [number, number]): [number, number] => [Math.min(0.996, Math.max(0.004, p[0])), Math.min(0.996, Math.max(0.004, p[1]))];

/** A blade's whole outline, [x0, y0, ...] in cell units, base, up the right side to the tip, down the left (the same
 * points as atlas.ts's bladeOutline; leafOutline is this for the first blade at perSide 160). */
export function solidOutline(b: SolidBlade, perSide: number, teeth = true): number[] {
  const out: number[] = [], put = (p: [number, number]) => { const q = clampCell(p); out.push(q[0], q[1]); };
  put(bladePoint(b, 0, b.mid(0)));
  for (let i = 1; i <= perSide; i++) { const t = i / perSide; put(bladePoint(b, t, b.mid(t) + b.half(t, 1, teeth))); }
  for (let i = perSide - 1; i >= 1; i--) { const t = i / perSide; put(bladePoint(b, t, b.mid(t) - b.half(t, -1, teeth))); }
  return out;
}

/** A blade as triangles, cut along its midrib: points [x, y, across, along] (cell x, y; across -1 left margin .. 0
 * midrib .. 1 right margin; along 0 base .. 1 tip) and triangles (indices into the points, three each, wound
 * counter-clockwise in cell x, y). perSide margin points a side (the tip included), mids points inside the midrib. */
export function bladeMesh(b: SolidBlade, perSide: number, mids: number): { pts: number[]; tris: number[] } {
  const m = bladeMeshes([b], perSide, mids);
  return { pts: m.pts[0], tris: m.tris };
}

/** The same blade cut for several variants at once, with ONE triangle list valid for all of them (T-1134): the points
 * of each variant (same count, same order, as bladeMesh makes them) and triangles that are counter-clockwise and empty
 * in every variant (earClip over all the outlines together). So the variants of a leaf template share their index
 * list, and the cluster forest draws every variant of a leaf kind with one instanced draw of that list. With one
 * variant this is bladeMesh exactly. */
export function bladeMeshes(bs: SolidBlade[], perSide: number, mids: number): { pts: number[][]; tris: number[] } {
  const all = bs.map((b) => {
    const pts: number[] = [];
    const put = (t: number, side: number) => {
      const h = side === 0 ? 0 : b.half(t, side > 0 ? 1 : -1, false);
      const q = clampCell(bladePoint(b, t, b.mid(t) + side * h));
      pts.push(q[0], q[1], side, t);
      return pts.length / 4 - 1;
    };
    const base = put(0, 0), tip = put(1, 0);
    const mid: number[] = [];
    for (let i = 1; i <= mids; i++) mid.push(put(i / (mids + 1), 0));
    const edges = [1, -1].map((side) => { const e: number[] = []; for (let i = 1; i < perSide; i++) e.push(put(i / perSide, side)); return e; });
    return { pts, base, tip, mid, edges };
  });
  const tris: number[] = [], { base, tip, mid, edges } = all[0];
  [1, -1].forEach((side, k) => {
    // (the half as a closed polygon: base, its margin up to the tip, then the midrib back down; for the left half
    // the same walk is clockwise, so it is reversed to keep every half counter-clockwise)
    let poly = [base, ...edges[k], tip, ...mid.slice().reverse()];
    if (side < 0) poly = poly.reverse();
    earClipAll(all.map((a) => a.pts), poly, tris);
  });
  return { pts: all.map((a) => a.pts), tris };
}

/** earClip over several point sets that share the polygon's indices: an ear is cut only where it is an ear in every
 * set (convex there and empty there), so the triangles fit each outline; with no such ear the rest is a fan, as
 * earClip finishes. */
function earClipAll(sets: number[][], poly: number[], out: number[]) {
  const ring = poly.slice();
  const crossAt = (P: number[], a: number, b: number, c: number) => (P[b * 4] - P[a * 4]) * (P[c * 4 + 1] - P[a * 4 + 1]) - (P[b * 4 + 1] - P[a * 4 + 1]) * (P[c * 4] - P[a * 4]);
  const inside = (P: number[], p: number, a: number, b: number, c: number) => crossAt(P, a, b, p) >= 0 && crossAt(P, b, c, p) >= 0 && crossAt(P, c, a, p) >= 0;
  let guard = 0;
  while (ring.length > 3 && guard++ < 10000) {
    let cut = -1;
    for (let i = 0; i < ring.length && cut < 0; i++) {
      const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
      let ok = true;
      for (const P of sets) {
        if (crossAt(P, a, b, c) <= 1e-12) { ok = false; break; }
        for (const p of ring) if (p !== a && p !== b && p !== c && inside(P, p, a, b, c)) { ok = false; break; }
        if (!ok) break;
      }
      if (ok) cut = i;
    }
    if (cut < 0) break;
    const n = ring.length;
    out.push(ring[(cut + n - 1) % n], ring[cut], ring[(cut + 1) % n]);
    ring.splice(cut, 1);
  }
  if (ring.length === 3) out.push(ring[0], ring[1], ring[2]);
  else for (let i = 1; i + 1 < ring.length; i++) out.push(ring[0], ring[i], ring[i + 1]);
}

/** Ear clipping (Meisters 1975) of a simple polygon given as indices into pts (stride 4, x and y first), wound
 * counter-clockwise; triangles appended to out. A vertex is an ear when its corner is convex and no other polygon
 * vertex lies inside its triangle. A polygon left with no ear (a self-touching outline from the clamping at the cell's
 * edge) is finished as a fan, so the leaf is never left with a hole. */
export function earClip(pts: number[], poly: number[], out: number[]) {
  const ring = poly.slice();
  const x = (i: number) => pts[i * 4], y = (i: number) => pts[i * 4 + 1];
  const crossAt = (a: number, b: number, c: number) => (x(b) - x(a)) * (y(c) - y(a)) - (y(b) - y(a)) * (x(c) - x(a));
  const inside = (p: number, a: number, b: number, c: number) => crossAt(a, b, p) >= 0 && crossAt(b, c, p) >= 0 && crossAt(c, a, p) >= 0;
  let guard = 0;
  while (ring.length > 3 && guard++ < 10000) {
    let cut = -1;
    for (let i = 0; i < ring.length && cut < 0; i++) {
      const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
      if (crossAt(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (const p of ring) if (p !== a && p !== b && p !== c && inside(p, a, b, c)) { ok = false; break; }
      if (ok) cut = i;
    }
    if (cut < 0) break;
    const n = ring.length;
    out.push(ring[(cut + n - 1) % n], ring[cut], ring[(cut + 1) % n]);
    ring.splice(cut, 1);
  }
  if (ring.length === 3) out.push(ring[0], ring[1], ring[2]);
  else for (let i = 1; i + 1 < ring.length; i++) out.push(ring[0], ring[i], ring[i + 1]);
}

/** How finely a shape's blades are cut: margin points a side and midrib points (see bladeMesh). Chosen for about 8 to
 * 24 triangles a simple leaf: lobed oaks and split leaves the most, a needle 2, a leaflet of a compound leaf 4. */
export function bladeDetail(shape: number | string, blades: number): [number, number] {
  const r = shapeRow(shape), row = SHAPE[r];
  if (row[0] === 4) return [2, 0];
  if (blades > 1) return row[0] === 1 ? [4, 1] : [3, 0];
  if (row[5] > 0 || row[7] < 0) return [10, 2];
  return [6, 1];
}
