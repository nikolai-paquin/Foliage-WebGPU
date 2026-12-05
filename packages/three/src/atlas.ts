// The leaf atlas, painted in code: LEAF_ATLAS_GRID × LEAF_ATLAS_GRID cells (4 × 4), each picture with its stem at the
// bottom centre of its cell and its tip at the top centre (where core puts a card's UVs). The 2 × 2 block at the
// lower left (u, v < 0.5) holds four single leaves; the other twelve cells hold leaf clusters, each a small twig
// with about `clusterSize` leaves set by the recipe's phyllotaxis, for the cluster cards of core's tree generator.
//
// Everything here is plain arithmetic on typed arrays (no canvas, no DOM), so it runs in Node and in tests and is
// deterministic: the same recipe and seed paint the same bytes. For each leaf:
//   - an outline: a half-width profile along the midrib, one per shape, shaped by the leaf's width, lobes and teeth
//     (forward-pointing teeth, as on most serrate leaves), filled with 4×-supersampled scanlines for a soft edge;
//   - pinnate venation: a midrib, then secondary veins leaving it alternately at an acute angle and curving toward
//     the tip as they near the margin (as described for pinnate, craspedodromous-to-brochidodromous leaves in
//     Ellis et al., "Manual of Leaf Architecture", 2009);
//   - colour: the recipe's leaf colour, varied by low-frequency value noise, darker toward the base, lighter
//     yellower veins, a little yellowing toward the margin and the odd blemish. The colour is filled everywhere,
//     outside the leaf too, so mipmaps and filtering never pull in a dark fringe;
//   - a height (blade cupped up toward the margin, veins raised), turned into a tangent-space normal map;
//   - thickness (the veins thick, the blade thin), kept in the normal map's alpha for the translucency.
// Needles (leafShape 4) are painted as a needled shoot instead: a twiglet with a spray of needles, drawn in the
// proportions of the narrow strip of the cell that a needle card shows.
// A cluster cell is a twig seen from above: a thin stem, leaves along it by the recipe's divergence and leaves per
// node, each leaf turned in 3D round the stem and drawn foreshortened (its projected length and angle), back to front
// with the stem between the far and near leaves, each with its own shade, one or two turned to show their paler,
// greyer underside, and a soft shadow on what lies under a nearer leaf. Each leaf's tilt goes into the normal map (so
// a cluster card is not lit as one plane) and its thickness into the normal map's alpha. This is the picture a
// billboard cloud bakes (Décoret, Durand, Sillion and Dorsey, "Billboard Clouds for Extreme Model Simplification",
// 2003), painted here directly from the leaf model rather than rendered. For needles a cluster is a longer,
// branched needled shoot: a leading axis with side shoots, needles all along them.
// The colour mip chain is built here too, each level's alpha scaled, cell by cell, so the alpha-tested leaf keeps
// the same area at a distance (Castaño, "Computing Alpha Mipmaps", 2010), instead of thinning away; and each cell's
// mean leaf colour, for leaves too small on screen to show their picture (see glsl/leaf.ts, leafMap).
import { clusterLeafLength, createRandom, epiphyteCells, EPI_CELL, hasNeedleShoots, hasTufts, isClusterCell, NEEDLE_CELL, LEAF_ATLAS_GRID, LEAF_CLUSTER_CELLS, LEAF_SHAPES, leafArrangement, LEAF_SINGLE_GRID, type Random, type Recipe } from '@foliage/core';
// (the value-noise hash and the colour parsing are bark.ts's own, shared)
import { hash, linear, srgb } from './bark';

/** Leaf outlines by recipe `foliage.leafShape` (core's list: a name, or its index). */
export { LEAF_SHAPES };

export interface LeafAtlasOptions {
  /** Pixels across the whole atlas, a power of two (default 1024). */
  size?: number;
  seed: number;
  /** recipe foliage.leafShape (a name or its index in LEAF_SHAPES), leafAspect, serration, lobes */
  shape: number | string; aspect: number; serration: number; lobes: number;
  /** recipe foliage's leaf look: edge, tip, base, veins, colours ... (see LeafLook; leafAtlasOptions reads them) */
  look?: LeafLook;
  /** recipe surface.leaf ('#rrggbb') and surface.leafVariation (0..1) */
  colour: string; variation: number;
  /** recipe foliage.clusterSize, divergence (degrees) and leavesPerNode, for the cluster cells (defaults 7, 137.5, 1) */
  clusterSize?: number; divergence?: number; leavesPerNode?: number;
  /** recipe foliage.petiole (0..0.6, default 0.15): a cluster leaf's stalk, long on an aspen or poplar */
  petiole?: number;
  /** recipe foliage.clusterForm: 'bunch' paints each cluster cell as a rounded clump round a hidden twig */
  bunch?: boolean;
  /** recipe foliage.clusterForm: 'spray' paints each cluster cell as a flat fan of zig-zag twiglets with two ranks of small leaves */
  spray?: boolean;
  /** recipe foliage.blossom (0..1, default 0) and surface.petal: that share of the painted leaves are flowers instead */
  blossom?: number; petal?: string;
  /** A host's epiphytes (core epiphyteCells): the atlas's right-hand column painted with a climber's leaf and blossom,
   * hanging-moss strands and a moss cushion, for the cards core's vine.ts places on them. */
  epiphytes?: ReturnType<typeof epiphyteCells>;
  /** Scanned leaves in place of painted ones (scripts/leaf-pack.mjs builds the leaf packs with it): sprite(k, x, y)
   * is scanned leaf k's texel at leaf-local x (0..1 across, 0.5 the midrib) and y (0 the stalk's end .. 1 the tip)
   * as [r, g, b (sRGB 0..1), alpha, normal x, normal y, thickness], or null off the leaf; `sprites` how many. The
   * single cells show sprites 0..3 and the cluster cells arrange them by the same layout as the painted twigs. */
  sprite?: (k: number, x: number, y: number) => number[] | null; sprites?: number;
  /** core's hasNeedleShoots: cell NEEDLE_CELL is painted as the near-field needles' swatch instead of a spray */
  needleSwatch?: boolean;
  /** core's hasTufts: the cluster cells are painted as one row of needles along a twig, for crossed tuft quads */
  tufts?: boolean;
}

export interface MipLevel { data: Uint8Array; width: number; height: number }
export interface LeafAtlas {
  size: number;
  /** RGBA, sRGB colour and coverage alpha; row 0 is v = 0. */
  colour: Uint8Array;
  /** RGBA: tangent-space normal in RGB (0.5 flat), thickness in A (0 thin, 1 thick). */
  normal: Uint8Array;
  /** The colour's mip chain, level 0 first, down to 1×1, alpha kept to the same coverage cell by cell. */
  colourMips: MipLevel[];
  /** Each cell's mean leaf colour (linear RGB, weighted by coverage), cell by cell (row 0 first): what a leaf too
   * small on screen to show its picture is drawn in. */
  cellColour: number[];
  /** The single leaf's widest half-width in cell units (the needle shoot's own half-width for needles). */
  leafHalf: number;
}

// A needle card's uvs (core's tree.ts) cover only a narrow strip down the middle of the cell: half as wide as the
// painted needle of old (0.5 × 0.12 × 0.89 × 0.8 × aspect of the cell either side), while the card itself is
// 0.2 × aspect of its length either side. So one cell-unit across is NEEDLE_STRETCH card-lengths across on the card.
const NEEDLE_STRIP = 0.5 * 0.12 * 0.89 * 0.8;
const NEEDLE_STRETCH = 0.2 / NEEDLE_STRIP;
/** Half the width of the strip of a cell that a needle card shows, in cell units. */
export const needleStrip = (aspect: number) => NEEDLE_STRIP * aspect;

// Along the leaf (cell units, 0 at the stalk's end, 1 at the top of the cell): where the blade starts and ends.
const BLADE_BASE = 0.085, BLADE_TIP = 0.975;

/** One blade, a profile either side of a curved midrib: a whole leaf, one lobe of a palmate leaf, or one leaflet of a
 * compound leaf. It grows from (ox, oy) in direction `ang` (radians from straight up the cell), `len` long, cell units. */
export interface Blade {
  ox: number; oy: number; ang: number; len: number; maxHalf: number;
  /** The midrib's sideways offset at t (0 blade base .. 1 tip). */
  mid(t: number): number;
  /** Half-width to the right (side 1) or left (side -1) at t, teeth and lobes included. */
  half(t: number, side: 1 | -1): number;
  /** The smooth half-width without teeth, for shading. */
  smooth(t: number): number;
  /** Where the lobes peak (t), for the veins to run to; empty without lobes. */
  lobePeaks: number[];
  /** A heart-shaped base and a notched tip (shares of len the outline is pulled back by). */
  heart: number; notch: number;
  /** A split leaf's slant: points off the midrib moved tipward by this share of len at the margin (the slots and side
   * veins run out and up). */
  lift?: number;
}

/** A leaf's shape, ready to draw: its blades (the first the main one), the vein pattern (0 pinnate, 1 palmate, 2
 * parallel), and the stalk or rachis that joins the blades, a polyline in cell units (empty on a simple leaf, whose
 * midrib runs down to the stalk). mid, half, smooth and lobePeaks are the first blade's. */
export interface LeafForm extends Omit<Blade, 'ox' | 'oy' | 'ang' | 'len' | 'maxHalf' | 'heart' | 'notch'> {
  blades: Blade[]; shape: number; veins: number; stalk: number[];
}

/** The look options a leaf form takes beyond shape, aspect, teeth and lobes (recipe foliage fields). */
export interface LeafLook {
  edge?: string; tip?: string; base?: string; asymmetry?: number; leaflets?: number; veins?: string; veinStrength?: number;
  cup?: number; blemish?: number; underside?: string; newGrowth?: number; newGrowthColour?: string; variegation?: string; variegationColour?: string;
}

/** Writes a unit normal from the slopes (x, y) (l = |(x, y, 1)|) into an RGBA byte normal map at o4. */
const putNormal = (normal: Uint8Array, o4: number, x: number, y: number, l: number) => {
  normal[o4] = (x / l * 0.5 + 0.5) * 255 + 0.5;
  normal[o4 + 1] = (y / l * 0.5 + 0.5) * 255 + 0.5;
  normal[o4 + 2] = (1 / l * 0.5 + 0.5) * 255 + 0.5;
};
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

// The four first outlines' own profiles (each 0 at both ends; normalised to a peak of 1 below); the rest are
// t^a (1 - t)^b, a setting the base (small: broad and rounded, large: a narrow wedge) and b the tip.
const PROFILES: ((t: number) => number)[] = [
  (t) => Math.sin(Math.PI * Math.pow(t, 0.72)) * (1 - 0.2 * t * t), // ovate: widest below the middle, a drawn-out tip
  (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 1.3), // lanceolate
  (t) => Math.sin(Math.PI * Math.pow(t, 1.05)), // lobed: about as wide toward the tip as the base, like an oak
  (t) => Math.pow(Math.max(0, 1 - (2 * t - 1) ** 2), 0.55) * (1 - 0.12 * t), // round
  // ginkgo: a fan, a sector of about 120 degrees: straight sides from the stalk (t tan 58°) meeting the broad round
  // outer margin (a circle about the stalk, sqrt(1 - t²)), joined by a smooth minimum so the shoulders are rounded
  // (Ginkgo biloba's lamina as Ellis et al., "Manual of Leaf Architecture" 2009, call it flabellate)
  (t) => { const a = t * 1.6, b = Math.sqrt(Math.max(0, 1 - t * t)), k = 0.12, h = clamp01(0.5 + (0.5 * (b - a)) / k); return Math.max(0, b + (a - b) * h - k * h * (1 - h)); },
];
const peakOf = (p: (t: number) => number) => { let m = 0; for (let i = 0; i <= 200; i++) m = Math.max(m, p(i / 200)); return m; };
const PEAKS = PROFILES.map(peakOf);
const beta = (a: number, b: number) => { const p = (t: number) => Math.pow(t, a) * Math.pow(1 - t, b), k = p(a / (a + b)); return (t: number) => p(t) / k; };

// One row per shape, in LEAF_SHAPES order (the shape system is this table and one blade function, not a function a
// shape): kind (0 one blade, 1 palmate lobes, 2 pinnate leaflets, 3 palmate leaflets, 4 needles), own profile (-1:
// beta), a, b, width over length, lobes, lobe depth, lobe sharpness (|sin|^this: 0.5 rounded lobes, 3 pointed),
// lobes or leaflets (kinds 1 to 3), veins (0 pinnate, 1 palmate, 2 parallel), heart base, notched tip. After the
// descriptions of leaf form in Ellis et al., "Manual of Leaf Architecture" (2009).
const SHAPE: readonly (readonly number[])[] = [
  [0, 0, 0.7, 1, 1, 0, 0, 0.5, 0, 0, 0, 0], // ovate
  [0, 1, 0.8, 1.2, 0.5, 0, 0, 0.5, 0, 0, 0, 0], // lanceolate
  [0, 2, 1, 1, 1.1, 4, 0.42, 0.5, 0, 0, 0, 0], // lobed
  [0, 3, 0.55, 0.55, 1.25, 0, 0, 0.5, 0, 0, 0, 0], // round (aspen)
  [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], // needle
  [1, -1, 0.55, 1.35, 0.72, 0, 0, 0.5, 5, 1, 0, 0], // palmate (maple: five pointed lobes)
  [0, 2, 1, 1, 1.15, 4, 0.55, 0.5, 0, 0, 0, 0], // white oak: deep rounded lobes
  [0, 2, 1, 1, 1.3, 3, 0.66, 3, 0, 0, 0, 0], // red oak: deep pointed lobes, rounded sinuses
  [0, -1, 0.42, 1.15, 1.05, 0, 0, 0.5, 0, 1, 1, 0], // cordate (lime, redbud)
  [0, 4, 1, 1, 1.75, 0, 0, 0.5, 0, 2, 0, 0.09], // ginkgo fan, notched, its veins fanning out from the stalk
  [0, -1, 1, 1, 0.72, 0, 0, 0.5, 0, 0, 0, 0], // elliptic
  [0, -1, 0.85, 0.95, 0.2, 0, 0, 0.5, 0, 0, 0, 0], // linear (willow, lavender)
  [0, -1, 0.38, 1.45, 1.1, 0, 0, 0.5, 0, 0, 0, 0], // birch: triangular
  [0, -1, 0.9, 0.85, 0.78, 0, 0, 0.5, 0, 0, 0, 0], // holly
  [2, -1, 0.9, 1, 0.34, 0, 0, 0.5, 9, 0, 0, 0], // pinnate (ash, rowan, acacia)
  [3, -1, 1.6, 0.6, 0.3, 0, 0, 0.5, 7, 0, 0, 0], // palmate compound (horse chestnut)
  [3, -1, 1, 1, 0.55, 0, 0, 0.5, 3, 0, 0, 0], // trifoliate
  [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], // pine: paired needles
  [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], // scale leaves
  [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], // fir: flat sprays
  [4, 0, 1, 1, 0.12, 0, 0, 0.5, 0, 0, 0, 0], // spur: rosettes on short spurs (larch, cedar)
  [0, -1, 0.5, 1.15, 1.1, 7, 0, -0.32, 0, 0, 1, 0], // split (monstera, philodendron): heart blade, slots (see blade's lobe)
];
const EDGES = ['smooth', 'serrate', 'double', 'wavy', 'spiny'], VEINS = ['pinnate', 'palmate', 'parallel'];
/** A leafShape (a name, or its index in LEAF_SHAPES) as its index. */
export const shapeIndex = (v: number | string) => (typeof v === 'number' ? Math.min(SHAPE.length - 1, Math.max(0, Math.round(v) || 0)) : Math.max(0, LEAF_SHAPES.indexOf(v as never)));
/** Which needle painting a shape takes: -1 none, 0 needles, 1 paired pine needles, 2 scale leaves, 3 flat fir sprays, 4 spur rosettes. */
export const needleMode = (v: number | string) => { const i = shapeIndex(v); return SHAPE[i][0] !== 4 ? -1 : i === 4 ? 0 : i - 16; };

/** A point of a blade at t along and s across its midrib (cell units), with the heart's and the notch's pull-back. */
const bladeAt = (b: Blade, t: number, s: number): [number, number] => {
  let along = t * b.len;
  const off = (s - b.mid(t)) / b.maxHalf;
  if (b.notch) along -= b.notch * b.len * Math.exp(-((off / 0.3) ** 2)) * smoothstep(0.55, 1, t);
  if (b.lift) along += b.lift * b.len * Math.abs(off);
  if (b.heart) along -= b.heart * b.len * (1 - Math.exp(-((off / 0.3) ** 2))) * (1 - smoothstep(0.02, 0.4, t));
  const c = Math.cos(b.ang), n = Math.sin(b.ang);
  return [b.ox + s * c + along * n, b.oy - s * n + along * c];
};

/** One blade: profile, lobes and edge (teeth pointing to the tip, a second order of teeth, a wavy margin, or spines). */
function blade(ox: number, oy: number, ang: number, len: number, maxHalf: number, profile: (t: number) => number, nLobes: number, depth: number, sharp: number,
  edge: number, amp: number, rand: Random, asym: number, heart = 0, notch = 0, lift = 0): Blade {
  const lean = rand.range(-0.022, 0.022) * (len / 0.89), skew = [1 + rand.range(-0.06, 0.06) + asym * 0.25, 1 + rand.range(-0.06, 0.06) - asym * 0.25];
  const lobePhase = [rand.range(-0.15, 0.15), rand.range(-0.15, 0.15)];
  const teeth = edge === 4 ? Math.round(3 + 4 * amp) : edge === 3 ? Math.round(4 + 5 * amp) : Math.round((16 + 26 * amp) * (nLobes ? 1.6 : 1) * Math.sqrt(len / 0.89));
  const smooth = (t: number) => (t <= 0 || t >= 1 ? 0 : profile(t) * maxHalf);
  const lobe = (t: number, k: number) => {
    if (!nLobes) return 1;
    const w = smoothstep(0.02, 0.2, t) * (1 - smoothstep(0.85, 1, t)), u = Math.abs(Math.sin(Math.PI * (nLobes * t + 0.25 + lobePhase[k])));
    // (sharp < 0, a split leaf: narrow slots cut in from the margin between the side veins, each a half-ellipse -sharp
    // wide in u, so its sides run nearly parallel to a rounded inner end, the lobes between them broad and round-tipped;
    // after the pinnatifid laminae of Monstera deliciosa and Philodendron bipinnatifidum in Ellis et al., "Manual of
    // Leaf Architecture" (2009) and Mayo, Bogner and Boyce, "The Genera of Araceae" (1997))
    return 1 - depth * w * (sharp < 0 ? Math.sqrt(Math.max(0, 1 - (u / sharp) ** 2)) : 1 - Math.pow(u, sharp));
  };
  const tooth = (t: number, k: number) => {
    if (!amp || !edge) return 1;
    const ramp = smoothstep(0.06, 0.22, t) * (1 - smoothstep(0.9, 1, t)), q = t * teeth + k * 0.37, f = q % 1;
    if (edge === 3) return 1 - amp * 0.1 * (0.5 + 0.5 * Math.sin(f * 2 * Math.PI)) * ramp;
    if (edge === 4) return 1 - amp * 0.42 * Math.pow(1 - Math.abs(2 * f - 1), 0.6) * ramp;
    // (rising slowly to a point, then dropping back; doubly serrate: every other tooth smaller)
    const saw = f < 0.78 ? f / 0.78 : (1 - f) / 0.22;
    return 1 - amp * 0.075 * (1 - saw) * ramp * (edge === 2 && Math.floor(q) % 2 ? 0.4 : 1);
  };
  const lobePeaks: number[] = [];
  if (nLobes) for (let i = 0; i < nLobes; i++) { const t = (i + 0.25) / nLobes; if (t > 0.12 && t < 0.92) lobePeaks.push(t); }
  return {
    ox, oy, ang, len, maxHalf, heart, notch, lift, lobePeaks, smooth,
    mid: (t) => lean * Math.sin(Math.PI * clamp01(t)) * (0.4 + 0.6 * clamp01(t)),
    half: (t, side) => { const k = side > 0 ? 0 : 1; return smooth(t) * skew[k] * lobe(t, k) * tooth(t, k); },
  };
}

/** The form of one leaf from the recipe's shape fields and a random source (per-leaf asymmetry and lean). */
export function leafForm(shape: number | string, aspect: number, serration: number, lobes: number, rand: Random, look: LeafLook = {}): LeafForm {
  const s = shapeIndex(shape), row = SHAPE[s];
  let [kind, own, a, b, width, nLobes, depth, sharp, parts, veins, heart, notch] = row;
  const edge = kind === 4 || sharp < 0 ? 0 : Math.max(0, EDGES.indexOf(look.edge ?? 'serrate')), amp = serration, asym = look.asymmetry ?? 0;
  // (tip and base: the profile's b and a, a heart's lobes, a notch)
  const tip = look.tip ?? 'auto', base = look.base ?? 'auto';
  if (tip !== 'auto' || base !== 'auto') own = -1;
  if (tip === 'pointed') { b = Math.max(b, 1.25); notch = 0; } else if (tip === 'rounded') { b = 0.45; notch = 0; } else if (tip === 'notched') { b = Math.min(b, 0.45); notch = 0.1; }
  if (base === 'wedge') { a = Math.max(a, 1.4); heart = 0; } else if (base === 'round') { a = 0.5; heart = 0; } else if (base === 'heart') { a = 0.42; heart = 1; }
  const profile = own >= 0 ? (t: number) => PROFILES[own](t) / PEAKS[own] : beta(a, b);
  if (lobes > 0) { if (kind === 1) parts = Math.max(3, lobes); else nLobes = lobes; }
  if (sharp < 0) { depth = Math.min(0.97, 0.25 + 0.75 * amp); sharp *= 1 + 2 * Math.max(0, depth - 0.7); } // (a split leaf's slots reach in by serration, wider as they deepen)
  if ((look.leaflets ?? 0) > 0 && kind >= 2) parts = look.leaflets!;
  const vein = look.veins && look.veins !== 'auto' ? VEINS.indexOf(look.veins) : veins;
  const blades: Blade[] = [], stalk: number[] = [];
  const L = BLADE_TIP - BLADE_BASE;
  if (kind === 0 || kind === 4) {
    const hd = heart ? 0.15 : 0, len = L / (1 + hd + (sharp < 0 ? 0.05 : 0));
    blades.push(blade(0.5, BLADE_BASE + hd * len, 0, len, Math.min(0.455, 0.5 * aspect * width * L), profile, nLobes, depth, sharp, edge, amp, rand, asym, hd, notch, sharp < 0 ? 0.2 : 0));
  } else if (kind === 1 || kind === 3) {
    // (lobes or leaflets radiating from the top of the stalk, the middle one longest; leaflets a little apart)
    const n = Math.max(1, Math.round(parts)), py = kind === 1 ? 0.34 : 0.3, gap = kind === 3 ? 0.035 : 0;
    const step = (n <= 3 ? 48 : Math.min(kind === 1 ? 50 : 40, 190 / (n - 1))) * RAD, top = (((n - 1) / 2) * step) || 1;
    const order = Array.from({ length: n }, (_, i) => i - (n - 1) / 2).sort((x, y) => Math.abs(x) - Math.abs(y));
    for (const k of order) {
      const ang = k * step, len = (BLADE_TIP - py - gap) * (1 - (kind === 1 ? 0.45 : 0.4) * Math.pow(Math.abs(ang) / Math.max(top, 100 * RAD), 1.3));
      blades.push(blade(0.5 + Math.sin(ang) * gap, py + Math.cos(ang) * gap, ang, len, 0.5 * aspect * width * len * 1.4, profile, 0, 0, 0.5, edge, amp, rand, asym));
    }
    stalk.push(0.5, 0, 0.5, py);
  } else {
    // (pinnate: opposite pairs up a rachis, a terminal leaflet; leaflets kept inside the cell)
    const pairs = Math.max(1, Math.floor((parts - 1) / 2)), mh = 0.5 * aspect * width * 1.4;
    const space = (0.84 - 0.1) / (pairs + 0.8), Ll = Math.min(0.46 / (0.82 + mh), space * 2.1), Lt = Math.min(0.34, Math.max(0.1, Ll * 1.05));
    const topY = BLADE_TIP - Lt;
    for (let k = 0; k <= pairs; k++) {
      if (k === pairs) { blades.unshift(blade(0.5, topY, 0, Lt, mh * Lt, profile, 0, 0, 0.5, edge, amp, rand, asym)); break; }
      const y = 0.1 + (k + 0.5) * ((topY - 0.1) / pairs), ll = Ll * (0.82 + 0.18 * (k / pairs));
      for (const side of [1, -1]) blades.push(blade(0.5, y, side * 58 * RAD, ll, mh * ll, profile, 0, 0, 0.5, edge, amp, rand, asym));
    }
    stalk.push(0.5, 0, 0.5, topY);
  }
  const m = blades[0];
  return { blades, shape: s, veins: vein, stalk, mid: m.mid, half: m.half, smooth: m.smooth, lobePeaks: m.lobePeaks };
}

/** One blade's outline as a closed polygon, [x0, y0, x1, y1, ...] in cell units, from its base up the right side to
 * its tip and down the left side; every point kept inside the cell. */
function bladeOutline(b: Blade, perSide: number): number[] {
  const out: number[] = [], put = (p: [number, number]) => out.push(Math.min(0.996, Math.max(0.004, p[0])), Math.min(0.996, Math.max(0.004, p[1])));
  put(bladeAt(b, 0, b.mid(0)));
  for (let i = 1; i <= perSide; i++) { const t = i / perSide; put(bladeAt(b, t, b.mid(t) + b.half(t, 1))); }
  for (let i = perSide - 1; i >= 1; i--) { const t = i / perSide; put(bladeAt(b, t, b.mid(t) - b.half(t, -1))); }
  return out;
}
/** The outline of a leaf's main blade (see bladeOutline): stem at the bottom centre for a simple leaf. */
export const leafOutline = (form: LeafForm, perSide = 160) => bladeOutline(form.blades[0], perSide);
/** Every blade's outline (a compound leaf's leaflets, a palmate leaf's lobes). */
export const leafPolys = (form: LeafForm, perSide = 160) => form.blades.map((b) => bladeOutline(b, form.blades.length > 1 ? Math.max(40, perSide >> 1) : perSide));

/** Where a point (cell units) falls on a leaf: across its nearest blade (-1 left margin .. 1 right) and how far along
 * it (0 base .. 1 tip), for shading. */
function acrossAt(form: LeafForm, x: number, y: number): [number, number] {
  let best = 9, tb = (y - BLADE_BASE) / (BLADE_TIP - BLADE_BASE);
  for (const b of form.blades) {
    const dx = x - b.ox, dy = y - b.oy, c = Math.cos(b.ang), n = Math.sin(b.ang), t = (dx * n + dy * c) / b.len;
    if (t <= 0 || t >= 1) continue;
    const a = (dx * c - dy * n - b.mid(t)) / Math.max(1e-3, b.smooth(t));
    if (Math.abs(a) < Math.abs(best)) { best = a; tb = t; }
  }
  return [Math.max(-1, Math.min(1, best)), tb];
}

/** A vein: a polyline in cell units with its width (cell units) at the start and the end, and how strongly it shows;
 * `solid` (the stalk and a compound leaf's rachis) is drawn into the coverage too. */
export interface Vein { pts: number[]; w0: number; w1: number; strength: number; solid?: boolean }

/** The leaf's veins: stalk or rachis, each blade's midrib, then by the vein pattern: pinnate secondaries alternating
 * up the blade, palmate primaries from the base, or parallel veins converging at the tip. */
export function leafVeins(form: LeafForm, rand: Random): Vein[] {
  const veins: Vein[] = [], P = (b: Blade, t: number, s: number) => bladeAt({ ...b, heart: 0, notch: 0 }, t, s);
  const clampPts = (pts: number[]) => pts.map((v) => Math.min(0.995, Math.max(0.002, v)));
  if (form.stalk.length) veins.push({ pts: form.stalk, w0: 0.016, w1: 0.011, strength: 1, solid: true });
  form.blades.forEach((b, bi) => {
    const k0 = b.len / 0.89, mid: number[] = bi === 0 && !form.stalk.length ? [0.5 + b.mid(0), 0] : [];
    const midEnd = form.shape === 9 && form.veins === 2 ? 0.08 : 0.985;
    for (let i = 0; i <= 30; i++) { const t = (i / 30) * midEnd; mid.push(...P(b, t, b.mid(t))); }
    veins.push({ pts: clampPts(mid), w0: 0.016 * Math.max(0.5, k0), w1: 0.0025, strength: 1 });
    if (SHAPE[form.shape][0] === 4) return;
    for (const side of [1, -1] as const) {
      // (ginkgo: no midrib; fine veins forking out from the stalk and fanning to the outer margin)
      if (form.shape === 9 && form.veins === 2) {
        for (let k = 1; k <= 7; k++) {
          const tan = Math.tan((k / 7.4) * 58 * RAD) * side, pts: number[] = [];
          let reach = 0.98;
          for (let t = 0.05; t < 1; t += 0.01) if (Math.abs(tan * t * b.len) > b.half(t, side) * 0.96) { reach = t; break; }
          for (let j = 0; j <= 12; j++) { const t = 0.02 + (j / 12) * (reach - 0.02); pts.push(...P(b, t, b.mid(t) + tan * t * b.len * (t < reach ? 1 : 0.96))); }
          veins.push({ pts: clampPts(pts), w0: 0.004 * k0, w1: 0.0015, strength: 0.6 });
        }
        continue;
      }
      if (form.veins === 2) {
        for (const c of [0.3, 0.58, 0.82]) { const pts: number[] = []; for (let j = 0; j <= 16; j++) { const t = 0.03 + (j / 16) * 0.94; pts.push(...P(b, t, b.mid(t) + side * c * b.smooth(t))); } veins.push({ pts: clampPts(pts), w0: 0.004 * k0, w1: 0.0012, strength: 0.6 }); }
        continue;
      }
      const k = Math.max(3, Math.round((SHAPE[form.shape][1] === 3 ? 6 : SHAPE[form.shape][1] === 1 ? 9 : 8) * Math.sqrt(k0)));
      for (let i = 0; i < k; i++) {
        let t0 = 0.05 + ((i + (side > 0 ? 0.25 : 0.7) + rand.range(-0.15, 0.15)) / k) * 0.84;
        if (t0 > 0.9) continue;
        let t1 = Math.min(0.985, t0 + 0.12 + 0.13 * (1 - t0) + rand.range(-0.02, 0.02));
        // (palmate: the lowest veins leave from the base itself and run far out)
        if (form.veins === 1 && i < 2) { t0 = 0.02; t1 = 0.35 + 0.25 * i; }
        // (on a lobed leaf the main veins run out to the lobes' tips)
        if (b.lobePeaks.length) t1 = b.lobePeaks.reduce((q, p) => (Math.abs(p - t1) < Math.abs(q - t1) ? p : q), t1);
        const reach = b.half(t1, side) * 0.9, pts: number[] = [];
        for (let j = 0; j <= 12; j++) {
          const u = j / 12, t = t0 + (t1 - t0) * (0.75 * u + 0.25 * u * u); // (curving toward the tip near the margin)
          pts.push(...P(b, t, b.mid(t) + side * reach * Math.pow(u, 0.92)));
        }
        veins.push({ pts: clampPts(pts), w0: 0.0065 * Math.max(0.6, k0), w1: 0.0014, strength: 0.75 });
      }
    }
  });
  return veins;
}

// ---- value noise (seeded, smooth) ----
function vnoise(x: number, y: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// The finest veins' net: a leaf's blade between its veins is cut into small islands (areoles) by a net of minor veins,
// each island a little domed. Drawn as the edges of a jittered grid's Voronoi cells, after Worley, "A Cellular Texture
// Basis Function", SIGGRAPH 1996: F2 - F1 (the distances to the nearest and second-nearest point) is small along an
// edge. Returns F2 - F1 in cell spacings and F1.
function areole(x: number, y: number, s: number): [number, number] {
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const dx = xi + i + hash(xi + i, yi + j, s) - x, dy = yi + j + hash(xi + i, yi + j, s + 7) - y, d = dx * dx + dy * dy;
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return [Math.sqrt(f2) - Math.sqrt(f1), Math.sqrt(f1)];
}

/** Fills a polygon (pixel units) into a coverage buffer of w×h, antialiased: 4 sub-scanlines a row, exact spans across. */
export function fillPolygon(cover: Float32Array, w: number, h: number, poly: number[], y0 = 0, y1 = h) {
  const n = poly.length / 2, xs: number[] = [];
  for (let py = Math.max(0, y0); py < Math.min(h, y1); py++) {
    for (let sub = 0; sub < 4; sub++) {
      const y = py + (sub + 0.5) / 4;
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const yi = poly[i * 2 + 1], yj = poly[j * 2 + 1];
        if ((yi > y) !== (yj > y)) xs.push(poly[i * 2] + ((y - yi) / (yj - yi)) * (poly[j * 2] - poly[i * 2]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const x0 = Math.max(0, xs[k]), x1 = Math.min(w, xs[k + 1]);
        if (x1 <= x0) continue;
        const i0 = Math.floor(x0), i1 = Math.floor(x1), row = py * w;
        if (i0 === i1) { cover[row + i0] += (x1 - x0) * 0.25; continue; }
        cover[row + i0] += (i0 + 1 - x0) * 0.25;
        for (let i = i0 + 1; i < i1; i++) cover[row + i] += 0.25;
        if (i1 < w) cover[row + i1] += (x1 - i1) * 0.25;
      }
    }
  }
}

// Draws a vein (pixel units) as round-capped segments: `line` the crisp antialiased line, `ridge` a soft raised profile.
function drawVein(line: Float32Array, ridge: Float32Array, w: number, h: number, pts: number[], w0: number, w1: number, strength: number) {
  const segs = pts.length / 2 - 1;
  for (let s = 0; s < segs; s++) {
    const ax = pts[s * 2], ay = pts[s * 2 + 1], bx = pts[s * 2 + 2], by = pts[s * 2 + 3];
    const ra = (w0 + (w1 - w0) * (s / segs)) / 2, rb = (w0 + (w1 - w0) * ((s + 1) / segs)) / 2;
    const pad = Math.max(ra, rb) * 2.2 + 2;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + pad));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + pad));
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const t = clamp01(((px - ax) * dx + (py - ay) * dy) / l2);
      const d = Math.hypot(px - ax - dx * t, py - ay - dy * t), r = Math.max(0.35, ra + (rb - ra) * t);
      const i = y * w + x;
      const l = clamp01(r + 0.5 - d) * strength * Math.min(1, r * 2.2);
      if (l > line[i]) line[i] = l;
      const g = clamp01(1 - d / (r * 2.2 + 1));
      const q = g * g * (3 - 2 * g) * strength;
      if (q > ridge[i]) ridge[i] = q;
    }
  }
}

const parseColour = (hex: string) => srgb(hex, '#4f7a32');

/** The atlas options a recipe asks for (missing fields, as on a kind without leaves of its own, take the defaults):
 * the one place the recipe's leaf fields are read for the painter, shared by the three.js adapter and the exporter. */
export function leafAtlasOptions(recipe: Recipe, size = 1024): LeafAtlasOptions {
  const fo: Partial<Recipe['foliage']> = recipe.foliage ?? {}, su: Partial<Recipe['surface']> = recipe.surface ?? {};
  const woody = recipe.kind === 'tree' || recipe.kind === 'bush', arr = woody && fo.divergence !== undefined ? leafArrangement(fo as Recipe['foliage']) : null;
  return {
    size, seed: recipe.seed, shape: fo.leafShape ?? 0, aspect: fo.leafAspect ?? 0.7, serration: fo.serration ?? 0.25, lobes: fo.lobes ?? 0,
    colour: su.leaf ?? '#4f7a32', variation: su.leafVariation ?? 0.35,
    clusterSize: fo.clusterSize ?? 7, petiole: fo.petiole, divergence: arr?.div ?? fo.divergence ?? 137.5, leavesPerNode: arr?.perNode ?? fo.leavesPerNode ?? 1,
    blossom: woody ? fo.blossom ?? 0 : 0, petal: su.petal, bunch: woody && fo.clusterForm === 'bunch', spray: woody && fo.clusterForm === 'spray', epiphytes: epiphyteCells(recipe as Recipe) ?? undefined,
    needleSwatch: woody && hasNeedleShoots({ leafShape: fo.leafShape ?? 0, needleShoots: fo.needleShoots }),
    tufts: woody && hasTufts({ leafShape: fo.leafShape ?? 0, tufts: fo.tufts }),
    look: { edge: fo.edge, tip: fo.tip, base: fo.base, asymmetry: fo.asymmetry, leaflets: fo.leaflets, veins: fo.veins, veinStrength: fo.veinStrength, cup: fo.cup,
      blemish: fo.blemish, underside: fo.underside, newGrowth: fo.newGrowth, newGrowthColour: fo.newGrowthColour, variegation: fo.variegation, variegationColour: fo.variegationColour },
  };
}

/** A colour field that may be '#000000' (automatic, or none) as linear-ish sRGB triple, or null. */
const optColour = (hex?: string) => (hex && hex !== '#000000' ? parseColour(hex) : null);

/** The shading a leaf's look adds at a point: variegation (a pale margin, or blotches), how much. */
const variegate = (look: LeafLook, across: number, x: number, y: number, ns: number) =>
  look.variegation === 'edge' ? smoothstep(0.6, 0.78, across) : look.variegation === 'blotch' ? smoothstep(0.56, 0.66, vnoise(x * 7, y * 7, ns + 9)) * (1 - smoothstep(0.9, 1, across)) : 0;

/** Paints the whole atlas. About 60 ms at 1024 px on a laptop. */
export function paintLeafAtlas(o: LeafAtlasOptions): LeafAtlas {
  const size = o.size ?? 1024, G = LEAF_ATLAS_GRID, C = size / G, look = o.look ?? {}, nm = needleMode(o.shape);
  const colour = new Uint8Array(size * size * 4), normal = new Uint8Array(size * size * 4);
  const leaf = parseColour(o.colour), petal = srgb(o.petal, '#f4c6d4'), variation = clamp01(o.variation);
  const vCol = optColour(look.variegationColour ?? '#ece6b4')!, veinK = 2 * (look.veinStrength ?? 0.5), cupK = 2 * (look.cup ?? 0.5), blem = look.blemish ?? 0;
  const rand = createRandom(o.seed >>> 0, 'leaf-atlas');
  const cover = new Float32Array(C * C), line = new Float32Array(C * C), ridge = new Float32Array(C * C), height = new Float32Array(C * C), solid = new Float32Array(C * C);
  let leafHalf = 0;
  // One single leaf (or blossom) painted into cell (cx, cy): coverage, veins, colour, height and its normal.
  const single = (cx: number, cy: number, r: Random, form: LeafForm, base: number[], bloom: boolean, look: LeafLook) => {
    cover.fill(0); line.fill(0); ridge.fill(0); solid.fill(0);
      for (const poly of leafPolys(form)) fillPolygon(cover, C, C, poly.map((v) => v * C));
      const veins = leafVeins(form, r);
      for (const v of veins) drawVein(v.solid ? solid : line, ridge, C, C, v.pts.map((p) => p * C), v.w0 * C, v.w1 * C, v.strength);
      // (the stalk below the blade is solid: the first vein's start, drawn into the coverage too; and a rachis)
      for (let i = 0; i < C * C; i++) {
        const y = (Math.floor(i / C) + 0.5) / C;
        if (y < BLADE_BASE + 0.01) cover[i] = Math.max(cover[i], line[i] > 0 ? Math.min(1, line[i] * 1.6) : 0);
        if (solid[i] > 0) { cover[i] = Math.max(cover[i], Math.min(1, solid[i] * 1.6)); line[i] = Math.max(line[i], solid[i]); }
        if (cover[i] > 1) cover[i] = 1;
      }
      // The cell's own look: a little lighter or darker, yellower or bluer, and maybe a blemish or two (more, and insect
      // holes, by foliage.blemish, from their own stream).
      const bright = r.range(-0.07, 0.07) * (0.4 + variation), yellow = r.range(-0.04, 0.08) * (0.4 + variation);
      const spots: { x: number; y: number; r: number; brown: boolean }[] = [];
      const nSpots = r.chance(0.35 + 0.4 * variation) ? r.int(1, 3) : 0;
      const spotAt = (q: Random) => { const b = form.blades[q.int(0, form.blades.length - 1)], t = q.range(0.25, 0.85), side = q.chance(0.5) ? 1 : -1; return bladeAt(b, t, b.mid(t) + side * b.smooth(t) * q.range(0.2, 0.7)); };
      for (let k = 0; k < nSpots; k++) { const [x, y] = spotAt(r); spots.push({ x, y, r: r.range(0.008, 0.022), brown: r.chance(0.6) }); }
      const holes: number[][] = [];
      if (blem > 0) {
        const q = r.fork('blemish');
        for (let k = Math.round(blem * 4 * q.range(0.5, 1.5)); k > 0; k--) { const [x, y] = spotAt(q); spots.push({ x, y, r: q.range(0.008, 0.025), brown: q.chance(0.7) }); }
        for (let k = Math.round(blem * 3 * q.range(0.3, 1.4)); k > 0; k--) holes.push([...spotAt(q), q.range(0.008, 0.02) * (1 + blem)]);
      }
      // (a split leaf's fenestrations: `leaflets` rows of oval holes, each two overlapping discs, between the midrib and
      // each slot's inner end, in line with the slot, as in Monstera deliciosa (Mayo, Bogner and Boyce, 1997))
      const rows = look.leaflets ?? 0, b = form.blades[0], q = (t: number, sd: 1 | -1) => b.half(t, sd) / b.smooth(t);
      if (SHAPE[form.shape][7] < 0 && rows) for (const sd of [1, -1] as const) for (let t = 0.15; t < 0.88; t += 0.004) {
        const v = q(t, sd);
        if (v < 0.9 && v < q(t - 0.004, sd) && v <= q(t + 0.004, sd)) for (let j = 1; j <= rows; j++) for (const e of [-1, 1]) {
          const f = (j - 0.13 * e) / (rows + 0.7) * v * b.smooth(t);
          holes.push([...bladeAt(b, t, b.mid(t) + sd * f), 0.026 * b.len]);
        }
      }
      const ns = r.int(0, 1 << 30);
      // Height and colour, pixel by pixel.
      for (let py = 0; py < C; py++) {
        const y = (py + 0.5) / C;
        for (let px = 0; px < C; px++) {
          const i = py * C + px, x = (px + 0.5) / C;
          const [acr, t] = acrossAt(form, x, y), across = Math.abs(acr);
          for (const h of holes) { const d = Math.hypot(x - h[0], y - h[1]); if (d < h[2] * 1.3) cover[i] *= smoothstep(h[2] * 0.85, h[2] * 1.3, d); }
          // (cupped: the blade rises toward its margin; veins stand proud; between them the minor veins' net, each
          // island domed, and a fine puckering; the net and the pucker as grit, so even a leaf with faint veins has it)
          const pucker = vnoise(x * 34, y * 34, ns + 5) - 0.5 + (vnoise(x * 90, y * 90, ns + 6) - 0.5) * 0.6;
          const [edge, f1] = areole(x * 26, y * 26, ns + 8), minor = 1 - smoothstep(0.04, 0.13, edge);
          height[i] = 0.022 * cupK * across * across + 0.0016 * veinK * ridge[i] + 0.0012 * pucker + 0.0016 * (0.4 + veinK * 0.6) * (smoothstep(0, 0.4, edge) - 0.5 * f1 * f1) * (1 - line[i]);
          // Colour.
          const n1 = vnoise(x * 3.5, y * 3.5, ns) * 0.65 + vnoise(x * 9, y * 9, ns + 1) * 0.35;
          const n2 = vnoise(x * 3, y * 3, ns + 2);
          const fine = vnoise(x * 70, y * 70, ns + 3) - 0.5;
          let shade = 1 + (n1 - 0.5) * 0.3 * (0.3 + variation) + bright + fine * 0.09 + minor * 0.05 * (0.3 + veinK) - 0.04 * smoothstep(0.1, 0.45, edge);
          shade *= (0.7 + 0.24 * smoothstep(-0.05, 0.4, t)); // (darker toward the base)
          const yel = yellow + 0.1 * across ** 4 + (n2 - 0.5) * 0.16 * variation;
          let cr = base[0] * shade, cg = base[1] * shade, cb = base[2] * shade;
          cr += yel * 0.16; cg += yel * 0.07; cb -= yel * 0.08;
          const vg = bloom ? 0 : variegate(look, across, x, y, ns) * 0.9;
          cr += (vCol[0] * shade - cr) * vg; cg += (vCol[1] * shade - cg) * vg; cb += (vCol[2] * shade - cb) * vg;
          // veins: lighter and yellower
          // (veins paler, the blade between them a little darker, the margin darker and duller)
          shade *= (0.9 + 0.1 * ridge[i]) * (1 - 0.18 * smoothstep(0.78, 1, across));
          const v = line[i] * 0.95 * veinK;
          cr += (cr * 0.3 + 0.05) * v; cg += (cg * 0.3 + 0.09) * v; cb += (cb * 0.1 + 0.015) * v;
          // blemishes: a brown or yellow spot with a paler halo
          for (const s of spots) {
            const d = Math.hypot(x - s.x, y - s.y) / s.r;
            if (d > 1.8) continue;
            const halo = 1 - smoothstep(0.8, 1.8, d), core = 1 - smoothstep(0.5, 1, d + (vnoise(x * 200, y * 200, ns + 4) - 0.5) * 0.5);
            cr += (0.62 * shade - cr) * halo * 0.35; cg += (0.6 * shade - cg) * halo * 0.25; cb += (0.12 - cb) * halo * 0.3;
            const sc = s.brown ? [0.32, 0.22, 0.1] : [0.7, 0.62, 0.18];
            cr += (sc[0] - cr) * core * 0.85; cg += (sc[1] - cg) * core * 0.85; cb += (sc[2] - cb) * core * 0.85;
          }
          const o4 = (((cy * C + py) * size) + cx * C + px) * 4;
          colour[o4] = clamp01(cr) * 255 + 0.5;
          colour[o4 + 1] = clamp01(cg) * 255 + 0.5;
          colour[o4 + 2] = clamp01(cb) * 255 + 0.5;
          colour[o4 + 3] = cover[i] * 255 + 0.5;
          // thickness: veins thick, the blade thin, thinner still toward the margin
          normal[o4 + 3] = clamp01(0.3 + 0.7 * line[i] - 0.12 * across) * 255 + 0.5;
        }
      }
      // The normal from the height, in cell units (so it does not depend on the atlas size).
      for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
        const hx = (height[py * C + Math.min(C - 1, px + 1)] - height[py * C + Math.max(0, px - 1)]) * C / 2;
        const hy = (height[Math.min(C - 1, py + 1) * C + px] - height[Math.max(0, py - 1) * C + px]) * C / 2;
        const l = Math.hypot(hx, hy, 1);
        const o4 = (((cy * C + py) * size) + cx * C + px) * 4;
        putNormal(normal, o4, -hx, -hy, l);
      }
  };
  for (let cell = 0; cell < G * G; cell++) {
    const cx = cell % G, cy = Math.floor(cell / G);
    if (o.needleSwatch && cx === NEEDLE_CELL[0] && cy === NEEDLE_CELL[1]) { paintStrandSwatch(colour, normal, size, cx * C, cy * C, C, leaf); continue; }
    if (isClusterCell(cx, cy)) {
      const r = rand.fork(`cluster${cell}`);
      if (nm >= 0 && o.tufts && nm !== 2) paintTuftRow(colour, normal, size, cx * C, cy * C, C, leaf, variation, o.aspect, r, nm);
      else if (nm >= 0) paintNeedleCluster(colour, normal, size, cx * C, cy * C, C, leaf, variation, o.clusterSize ?? 7, r, nm);
      else paintCluster(colour, normal, size, cx * C, cy * C, C, leaf, variation, o, r, petal);
      continue;
    }
    if (o.sprite) {
      for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
        const s = o.sprite(cy * LEAF_SINGLE_GRID + cx, (px + 0.5) / C, (py + 0.5) / C) ?? [0, 0, 0, 0, 0, 0, 0.3], o4 = (((cy * C + py) * size) + cx * C + px) * 4;
        for (let c = 0; c < 4; c++) colour[o4 + c] = clamp01(s[c]) * 255 + 0.5;
        putNormal(normal, o4, s[4], s[5], Math.hypot(s[4], s[5], 1));
        normal[o4 + 3] = clamp01(s[6]) * 255 + 0.5;
      }
      continue;
    }
    // (single leaves keep the random streams they had when the atlas was 2 × 2 single leaves)
    const r = rand.fork(`cell${cy * LEAF_SINGLE_GRID + cx}`);
    // (blossom: that share of the single cells painted as round five-lobed flowers in the petal colour)
    const bloom = nm < 0 && (cy * LEAF_SINGLE_GRID + cx + 0.5) / 4 < (o.blossom ?? 0);
    if (!bloom && nm >= 0) {
      paintNeedleShoot(colour, normal, size, cx * C, cy * C, C, leaf, variation, o.aspect, r, nm);
      leafHalf = needleStrip(o.aspect) * 1.2;
      continue;
    }
    // (a blossom cell is a short spur of three or four flowers, drawn as the cluster twigs' flowers are, not a flat
    // round petal-coloured leaf: a cherry's or a dog rose's flowers come in small clusters along the shoot)
    if (bloom) { paintCluster(colour, normal, size, cx * C, cy * C, C, leaf, variation, { ...o, clusterSize: 3, blossom: 1 }, r, petal); leafHalf = Math.max(leafHalf, 0.4); continue; }
    const form = leafForm(o.shape, o.aspect, o.serration, o.lobes, r, look);
    for (let i = 1; i < 40; i++) leafHalf = Math.max(leafHalf, form.smooth(i / 40), form.blades.length > 1 ? 0.36 : 0);
    single(cx, cy, r, form, leaf, false, look);
  }
  // The epiphytes' column (see EPI_CELL in core's vine.ts), over the cluster cells there.
  const ep = o.epiphytes;
  if (ep?.leaf) {
    const r = rand.fork('vine'), f = ep.leaf === 'heart' ? leafForm('cordate', 0.85, 0, 0, r, { edge: 'smooth', tip: 'pointed', veinStrength: 0.7 })
      : ep.leaf === 'round' ? leafForm('round', 0.95, 0, 0, r, { edge: 'smooth' })
      // (any other leaf shape's name, as a climbing monstera's 'split': the leaf painter's own form for it, T-933)
      : ep.leaf !== 'palmate' && (LEAF_SHAPES as readonly string[]).includes(ep.leaf) ? leafForm(ep.leaf, 0.85, 0.6, 0, r, { edge: 'smooth', veinStrength: 0.8 }) : leafForm('palmate', 1, 0, 5, r, { edge: 'smooth', veinStrength: 0.95, cup: 0.2 });
    single(EPI_CELL.leaf[0], EPI_CELL.leaf[1], r, f, parseColour(ep.colour ?? '#2a4520'), false, { veinStrength: 0.9 });
  }
  if (ep?.flower) { const r = rand.fork('vine-flower'); single(EPI_CELL.flower[0], EPI_CELL.flower[1], r, leafForm(3, 1, 0, 5, r), srgb(ep.flower, '#f1ede2'), true, {}); }
  if (ep?.strand) paintFibres(colour, normal, size, EPI_CELL.strand[0] * C, EPI_CELL.strand[1] * C, C, parseColour(ep.strand), rand.fork('strands'), false);
  if (ep?.tuft) paintFibres(colour, normal, size, EPI_CELL.tuft[0] * C, EPI_CELL.tuft[1] * C, C, parseColour(ep.tuft).map((c, k) => c * [1.35, 1.4, 1.1][k] + [0.01, 0.02, 0][k]), rand.fork('tuft'), true);
  // (needle cards show only the middle strip of a single cell: their coverage is kept over that strip alone)
  const strip = Array.from({ length: G * G }, (_, i) => (nm >= 0 && !isClusterCell(i % G, Math.floor(i / G)) ? needleStrip(o.aspect) : 0.5));
  const colourMips = alphaMips(colour, size, G, strip, nm >= 0, ep?.strand ? [EPI_CELL.strand[0] + EPI_CELL.strand[1] * G] : []);
  return { size, colour, normal, colourMips, cellColour: cellColours(colour, size, G), leafHalf };
}

/** A scanned leaf pack's twig cells painted again (in place) from its own four single leaves by the recipe's cluster
 * layout (`o`: leaf count, arrangement, petiole), so a pack's maple twig is the recipe's twig, as the painted atlas's
 * is. `colour` RGBA at `size`, `normal` RGBA at `nSize` (smaller or the same), rows from v = 0, as loadLeafPack gives. */
export function packClusters(colour: Uint8Array, normal: Uint8Array, size: number, nSize: number, o: LeafAtlasOptions) {
  const G = LEAF_ATLAS_GRID, C = size / G, k = size / nSize, big = new Uint8Array(size * size * 4), rand = createRandom(o.seed >>> 0, 'leaf-atlas');
  const at = (q: number, x: number, y: number) => { const px = Math.floor(x * C), py = Math.floor(y * C); return px < 0 || py < 0 || px >= C || py >= C ? -1 : ((q >> 1) * C + py) * size + (q & 1) * C + px; };
  // (the pack's mean leaf colour, for the twig and the fill under the cut-out)
  const mean = [0, 0, 0];
  let w = 0;
  for (let q = 0; q < 4; q++) for (let y = 0; y < C; y += 4) for (let x = 0; x < C; x += 4) { const i = at(q, x / C, y / C) * 4; if (colour[i + 3] > 127) { for (let c = 0; c < 3; c++) mean[c] += colour[i + c] / 255; w++; } }
  const base = mean.map((v) => v / Math.max(1, w)) as [number, number, number];
  const sprite = (q: number, x: number, y: number) => {
    const i = at(q, x, y);
    if (i < 0 || !colour[i * 4 + 3]) return null;
    const j = (Math.floor(Math.floor(i / size) / k) * nSize + Math.floor((i % size) / k)) * 4, nz = Math.max(0.2, normal[j + 2] / 127.5 - 1);
    return [colour[i * 4] / 255, colour[i * 4 + 1] / 255, colour[i * 4 + 2] / 255, colour[i * 4 + 3] / 255, (normal[j] / 127.5 - 1) / nz, (normal[j + 1] / 127.5 - 1) / nz, normal[j + 3] / 255];
  };
  const cells = LEAF_CLUSTER_CELLS.filter(([x]) => !(o.epiphytes && x === 3));
  for (const [cx, cy] of cells) paintCluster(colour, big, size, cx * C, cy * C, C, base, o.variation, { ...o, sprite, sprites: 4 }, rand.fork(`cluster${cy * G + cx}`), base);
  for (const [cx, cy] of cells) for (let y = 0; y < C / k; y++) for (let x = 0; x < C / k; x++) {
    const j = ((cy * C / k + y) * nSize + cx * C / k + x) * 4, i = ((cy * C + y * k) * size + cx * C + x * k) * 4;
    for (let c = 0; c < 4; c++) normal[j + c] = big[i + c];
  }
}

/** The near-field needles' swatch (core's NEEDLE_CELL): solid needle colour, darker at the base (v 0) and lighter
 * and fresher toward the tip (v 1), shaded across as a rounded strand (its normal turning from one side to the
 * other), thick (little light through). Each needle triangle maps its base across the cell and its tip to the top. */
function paintStrandSwatch(colour: Uint8Array, normal: Uint8Array, size: number, ox: number, oy: number, C: number, base: [number, number, number]) {
  for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
    const x = (px + 0.5) / C - 0.5, y = (py + 0.5) / C, o4 = ((oy + py) * size + ox + px) * 4;
    const shade = (0.66 + 0.4 * smoothstep(0.05, 0.95, y)) * (0.86 + 0.14 * Math.cos(x * Math.PI)), fresh = 0.05 * smoothstep(0.7, 1, y);
    colour[o4] = clamp01(base[0] * shade + fresh * 0.4) * 255 + 0.5;
    colour[o4 + 1] = clamp01(base[1] * shade + fresh) * 255 + 0.5;
    colour[o4 + 2] = clamp01(base[2] * shade + fresh * 0.2) * 255 + 0.5;
    colour[o4 + 3] = 255;
    putNormal(normal, o4, x * 1.4, 0, Math.hypot(x * 1.4, 1));
    normal[o4 + 3] = 0.85 * 255;
  }
}

/** An epiphyte cell: hanging-moss strands (fibres hanging from the cell's top, thinning, the lichen Usnea's habit) or a
 * moss cushion (`cushion`: a disc seen from above, its rim frayed into tips, a domed height with fine tufts on it).
 * Colour, coverage, normal and thickness, like the leaves'. */
function paintFibres(colour: Uint8Array, normal: Uint8Array, size: number, x0: number, y0: number, C: number, base: number[], r: Random, cushion: boolean) {
  const ns = r.int(0, 1 << 30), cover = new Float32Array(C * C), height = new Float32Array(C * C), tone = new Float32Array(C * C);
  if (cushion) {
    for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
      const x = (px + 0.5) / C - 0.5, y = (py + 0.5) / C - 0.5, d = Math.hypot(x, y), a = Math.atan2(y, x), i = py * C + px;
      const rim = 0.4 + 0.05 * vnoise(Math.cos(a) * 3 + 3, Math.sin(a) * 3 + 3, ns) + 0.05 * vnoise(Math.cos(a) * 14 + 9, Math.sin(a) * 14 + 9, ns + 1);
      const tuft = vnoise(x * 90, y * 90, ns + 2), clump = vnoise(x * 18, y * 18, ns + 3);
      cover[i] = smoothstep(rim + 0.02, rim - 0.02, d - 0.05 * (tuft - 0.5)) * (d < rim - 0.06 ? 1 : smoothstep(0.3, 0.5, tuft + 0.25));
      height[i] = 0.04 * Math.sqrt(Math.max(0, 1 - (d / 0.47) ** 2)) + 0.006 * tuft + 0.008 * clump;
      tone[i] = 0.55 + 0.5 * tuft * (0.6 + 0.4 * clump) + 0.25 * (1 - d / 0.47);
    }
  } else {
    // (strands as polylines from the top down, wavering and thinning; drawn as soft lines a pixel or two wide)
    for (let k = 0; k < 46; k++) {
      let x = r.range(0.15, 0.85), y = 0.995, w = r.range(0.006, 0.012) * C;
      const len = r.range(0.45, 0.97), ph = r.float() * 6.3, f = r.range(8, 20), t = 0.62 + 0.36 * r.float(); // (no strand paler than its colour: T-883)
      while (y > 1 - len) {
        const cx = x * C, cy = y * C, ww = Math.max(0.7, w);
        for (let py = Math.max(0, Math.floor(cy - 2)); py < Math.min(C, Math.ceil(cy + 2)); py++) for (let px = Math.max(0, Math.floor(cx - ww - 1)); px < Math.min(C, Math.ceil(cx + ww + 1)); px++) {
          const i = py * C + px, c = smoothstep(ww + 0.7, ww - 0.3, Math.abs(px + 0.5 - cx));
          if (c > cover[i]) { cover[i] = c; tone[i] = t; height[i] = 0.004 * c; }
        }
        y -= 0.5 / C; x += (0.002 * Math.sin(y * f + ph) + r.range(-0.001, 0.001)) * 0.5; w *= 0.996;
      }
    }
  }
  for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
    const i = py * C + px, o4 = ((y0 + py) * size + x0 + px) * 4, t = tone[i];
    const yel = cushion ? smoothstep(0.85, 1.15, t) * 0.5 : 0;
    colour[o4] = clamp01(base[0] * t + yel * 0.18) * 255 + 0.5;
    colour[o4 + 1] = clamp01(base[1] * t + yel * 0.16) * 255 + 0.5;
    colour[o4 + 2] = clamp01(base[2] * t * (1 - yel * 0.5)) * 255 + 0.5;
    colour[o4 + 3] = cover[i] * 255 + 0.5;
    const hx = (height[py * C + Math.min(C - 1, px + 1)] - height[py * C + Math.max(0, px - 1)]) * C / 2, hy = (height[Math.min(C - 1, py + 1) * C + px] - height[Math.max(0, py - 1) * C + px]) * C / 2;
    putNormal(normal, o4, -hx, -hy, Math.hypot(hx, hy, 1));
    normal[o4 + 3] = (cushion ? 0.55 : 0.2) * 255;
  }
}

const toLinear = linear;

/** Each cell's mean colour where it is leaf (weighted by alpha), linear RGB, cell by cell. */
export function cellColours(colour: Uint8Array, size: number, G: number): number[] {
  const C = size / G, out: number[] = [];
  for (let cy = 0; cy < G; cy++) for (let cx = 0; cx < G; cx++) {
    let r = 0, g = 0, b = 0, w = 0;
    for (let y = 0; y < C; y += 2) for (let x = 0; x < C; x += 2) {
      const o = ((cy * C + y) * size + cx * C + x) * 4, a = colour[o + 3] / 255;
      if (a < 0.5) continue;
      r += toLinear(colour[o] / 255) * a; g += toLinear(colour[o + 1] / 255) * a; b += toLinear(colour[o + 2] / 255) * a; w += a;
    }
    w = w || 1;
    out.push(r / w, g / w, b / w);
  }
  return out;
}

/** A mip chain whose alpha keeps, cell by cell, the share of texels at or above 0.5 the same as at level 0 (Castaño,
 * "Computing Alpha Mipmaps", 2010): each level is box-filtered from the one above before its alpha was scaled, then
 * each atlas cell's alpha is scaled by the factor (found by bisection) that brings its tested coverage back to the
 * cell's own at level 0. Cell by cell, so a sparse needle cell is not held to a broad leaf's share. `strip`: the
 * half-width of the part of each cell that is measured (cell units about its middle; 0.5 the whole cell). */
// (needles: once a cell is under 64 texels, a needle is about a texel wide, and keeping its coverage would fatten
// the needles of a spray into one lobed blob; there the correction is held to a quarter, so needles thin out and
// fade as a real spray does at a distance, and its outline stays a fringe of points)
// (T-883: `fine`, cells of hair-thin strands (the hanging-moss cell) whose coverage is not restored at all: restored,
// a curtain of 46 strands closed at the small mips into one solid card, the pale rectangles in a live oak's crown;
// left alone its strands fade with distance, as a beard lichen's do)
export function alphaMips(level0: Uint8Array, size: number, grid = 1, strip: number | number[] = 0.5, needles = false, fine: number[] = []): MipLevel[] {
  const cut = 128;
  // (the share of a cell's measured texels that pass the test once alpha is scaled by k; `strip` one for every cell,
  // or one per cell, row by row)
  const coverage = (d: Uint8Array, w: number, cx: number, cy: number, k: number) => {
    const half = typeof strip === 'number' ? strip : strip[cy * grid + cx] ?? 0.5;
    const C = w / grid, x0 = Math.max(0, Math.floor(C * (0.5 - half))), x1 = Math.min(C, Math.ceil(C * (0.5 + half)));
    let n = 0, all = 0;
    for (let y = 0; y < C; y++) for (let x = x0; x < x1; x++) { all++; if (d[((cy * C + y) * w + cx * C + x) * 4 + 3] * k >= cut) n++; }
    return all ? n / all : 0;
  };
  const want: number[] = [];
  for (let c = 0; c < grid * grid; c++) want.push(coverage(level0, size, c % grid, Math.floor(c / grid), 1));
  const out: MipLevel[] = [{ data: level0, width: size, height: size }];
  let prev = level0, w = size;
  while (w > 1) {
    const nw = w >> 1, next = new Uint8Array(nw * nw * 4);
    for (let y = 0; y < nw; y++) for (let x = 0; x < nw; x++) {
      const o = (y * nw + x) * 4, a = ((y * 2) * w + x * 2) * 4, b = a + 4, c = a + w * 4, d = c + 4;
      for (let k = 0; k < 4; k++) next[o + k] = (prev[a + k] + prev[b + k] + prev[c + k] + prev[d + k] + 2) >> 2;
    }
    const scaled = next.slice();
    if (nw >= grid * 2) {
      const C = nw / grid;
      for (let c = 0; c < grid * grid; c++) {
        const cx = c % grid, cy = Math.floor(c / grid);
        let lo = 0.5, hi = 6;
        for (let it = 0; it < 12; it++) { const m = (lo + hi) / 2; if (coverage(next, nw, cx, cy, m) < want[c]) lo = m; else hi = m; }
        if (needles && C < 64) hi = Math.min(hi, 1.25);
        if (fine.includes(c)) hi = Math.min(hi, 1);
        for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
          const i = ((cy * C + y) * nw + cx * C + x) * 4 + 3;
          scaled[i] = Math.min(255, Math.round(scaled[i] * hi));
        }
      }
    }
    out.push({ data: scaled, width: nw, height: nw });
    prev = next; w = nw;
  }
  return out;
}

/** Paints one needle card's cell: a short twiglet with a spray of needles either side of it and a few pointing
 * forward, so one card reads as a needled shoot, not one needle. Drawn in the card's own proportions (the card is
 * NEEDLE_STRETCH times wider than the strip of the cell it shows), supersampled 3 × 3, into the strip down the middle
 * of the cell at (ox, oy). */
function paintNeedleShoot(colour: Uint8Array, normal: Uint8Array, size: number, ox: number, oy: number, C: number,
  base: [number, number, number], variation: number, aspect: number, r: Random, mode = 0) {
  const W = 0.2 * aspect; // the card's half-width over its length
  // (a needle: a capsule from (x0, y0) to (x1, y1), radius r0 to r1, in card units: x across, y along, 0..1)
  const needles: Capsule[] = [];
  if (mode === 2 || (mode === 0 && aspect < 0.6)) {
    // A narrow card is a scale-leaved shoot (juniper, cypress): forked whipcord branchlets clad in tiny pressed
    // scales, each scale a short fat capsule lying close along its cord, so the shoot reads beaded, not feathery.
    const cord = (x: number, y: number, a: number, len: number, rad: number) => {
      const n = Math.round(len / 0.03);
      for (let i = 0; i < n; i++) {
        const u = i / n, px = x + Math.sin(a) * len * u, py = y + Math.cos(a) * len * u, sd = i % 2 ? 1 : -1;
        const b = a + sd * 0.3, l = 0.05 * (1 - 0.4 * u);
        needles.push({ x0: px, y0: py, x1: px + Math.sin(b) * l, y1: py + Math.cos(b) * l, r0: rad * (1 - 0.35 * u), r1: rad * 0.45, tone: r.range(-1, 1) * 0.6 + 0.3 * u });
      }
    };
    const forks = 2 + r.int(0, 2);
    for (let i = 0; i < forks; i++) {
      const y = 0.15 + 0.6 * (i + r.range(0.1, 0.9)) / forks, a = (i % 2 ? 1 : -1) * r.range(18, 30) * Math.PI / 180;
      cord(0, y, a, Math.min((1 - y) * 0.9, (W * 0.85) / Math.sin(Math.abs(a))), 0.016);
    }
    cord(0, 0, r.range(-0.03, 0.03), 0.95, 0.021);
    rasterCapsules(colour, normal, size, ox, oy, C, base, variation, needles, NEEDLE_STRETCH);
    return;
  }
  const axis = (y: number) => 0.012 * Math.sin(y * 3.1 + 0.6);
  needles.push({ x0: axis(0), y0: 0, x1: axis(0.97), y1: 0.97, r0: 0.014, r1: 0.006, tone: -2 }); // (the twiglet)
  if (mode === 1 || mode === 3) {
    // Pine: long needles in pairs from short shoots along the twig, fanning forward; fir: flat sprays, needles in
    // two ranks nearly at right angles to the twig, all much of a length.
    const n = mode === 1 ? 13 : 46;
    for (let i = 0; i < n; i++) {
      const y0 = 0.04 + 0.9 * (i + 0.5) / n + r.range(-0.01, 0.01), x0 = axis(y0);
      for (const side of mode === 1 ? [1, -1, r.chance(0.5) ? 1 : -1] : [i % 2 ? 1 : -1]) {
        const ang = (mode === 1 ? r.range(14, 40) : 74 - 20 * smoothstep(0.7, 1, y0) + r.range(-6, 6)) * Math.PI / 180;
        const len = Math.min(mode === 1 ? r.range(0.32, 0.5) : 0.15 * r.range(0.9, 1.1), (W * 0.94) / Math.sin(ang));
        needles.push({ x0, y0, x1: x0 + side * Math.sin(ang) * len, y1: Math.min(0.99, y0 + Math.cos(ang) * len), r0: mode === 1 ? 0.009 : 0.013, r1: 0.004, tone: r.range(-1, 1) });
      }
    }
    rasterCapsules(colour, normal, size, ox, oy, C, base, variation, needles, NEEDLE_STRETCH);
    return;
  }
  // (short, stiff needles set thickly and swept forward, as on a spruce shoot, not a flat feathery spray)
  const perSide = 40;
  for (const side of [1, -1]) for (let i = 0; i < perSide; i++) {
    const y0 = 0.05 + 0.9 * (i + (side > 0 ? 0.3 : 0.8)) / perSide + r.range(-0.012, 0.012);
    const young = smoothstep(0.55, 1, y0); // (toward the shoot's tip the needles are shorter and lie closer)
    const ang = (44 - 18 * young + r.range(-12, 12)) * Math.PI / 180;
    let len = (0.12 - 0.05 * young) * r.range(0.8, 1.15);
    len = Math.min(len, (W * 0.92) / Math.sin(ang));
    const x0 = axis(y0);
    needles.push({ x0, y0, x1: x0 + side * Math.sin(ang) * len, y1: y0 + Math.cos(ang) * len, r0: 0.012, r1: 0.0045, tone: r.range(-1, 1) });
  }
  // (needles on the near and far side, foreshortened: short and lying close along the twiglet)
  for (let i = 0; i < 32; i++) {
    const y0 = 0.06 + 0.86 * (i + 0.5) / 32 + r.range(-0.02, 0.02), side = i % 2 ? 1 : -1, x0 = axis(y0);
    const len = r.range(0.05, 0.09), ang = r.range(8, 22) * Math.PI / 180;
    needles.push({ x0, y0, x1: x0 + side * Math.sin(ang) * len, y1: y0 + Math.cos(ang) * len, r0: 0.011, r1: 0.005, tone: r.range(-0.5, 1) });
  }
  rasterCapsules(colour, normal, size, ox, oy, C, base, variation, needles, NEEDLE_STRETCH);
}

/** A needle or twig as a capsule from (x0, y0) to (x1, y1), radius r0 to r1, in card units (x across, y along);
 * tone -2 marks the twig, otherwise -1..1 a needle's own shade. */
interface Capsule { x0: number; y0: number; x1: number; y1: number; r0: number; r1: number; tone: number }

/** Draws capsules into one cell at (ox, oy), supersampled 3 × 3: coverage, colour (the twig brown, needles the leaf
 * colour, darker toward the base and fresher at the top), thickness, and a normal rounding each across (its height a
 * half-cylinder). K: card units across per cell unit across (the needle card's stretch; 1 for a square card). */
function rasterCapsules(colour: Uint8Array, normal: Uint8Array, size: number, ox: number, oy: number, C: number,
  base: [number, number, number], variation: number, needles: Capsule[], K: number, tilt?: (x: number, y: number) => [number, number]) {
  const cover = new Float32Array(C * C), height = new Float32Array(C * C), tone = new Float32Array(C * C).fill(-1);
  const S = 3;
  for (const n of needles) {
    const pad = n.r0 + 0.004;
    const px0 = Math.max(0, Math.floor((0.5 + (Math.min(n.x0, n.x1) - pad) / K) * C)), px1 = Math.min(C - 1, Math.ceil((0.5 + (Math.max(n.x0, n.x1) + pad) / K) * C));
    const py0 = Math.max(0, Math.floor((Math.min(n.y0, n.y1) - pad) * C)), py1 = Math.min(C - 1, Math.ceil((Math.max(n.y0, n.y1) + pad) * C));
    const dx = n.x1 - n.x0, dy = n.y1 - n.y0, l2 = dx * dx + dy * dy || 1;
    for (let py = py0; py <= py1; py++) for (let px = px0; px <= px1; px++) {
      let hit = 0, top = 0, along = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const X = ((px + (sx + 0.5) / S) / C - 0.5) * K, Y = (py + (sy + 0.5) / S) / C;
        const t = clamp01(((X - n.x0) * dx + (Y - n.y0) * dy) / l2);
        const d = Math.hypot(X - n.x0 - dx * t, Y - n.y0 - dy * t), rad = n.r0 + (n.r1 - n.r0) * t;
        if (d < rad) { hit++; top = Math.max(top, rad * Math.sqrt(1 - (d / rad) ** 2)); along = t; }
      }
      if (!hit) continue;
      const i = py * C + px, c = hit / (S * S);
      cover[i] = Math.min(1, cover[i] + c);
      if (top >= height[i]) { height[i] = top; tone[i] = n.tone === -2 ? -2 : n.tone * 0.5 + along * 0.6; }
    }
  }
  const twig: [number, number, number] = [base[0] * 0.5 + 0.13, base[1] * 0.45 + 0.08, base[2] * 0.4 + 0.04];
  for (let py = 0; py < C; py++) {
    const y = (py + 0.5) / C;
    for (let px = 0; px < C; px++) {
      const i = py * C + px, o4 = ((oy + py) * size + ox + px) * 4, tn = tone[i];
      // (the shoot darker toward its base, its newest needles at the tip a little lighter and fresher)
      const shade = (0.78 + 0.28 * smoothstep(0.1, 0.95, y)) * (tn >= -1 ? 1 + 0.22 * tn * (0.5 + variation) : 1);
      const fresh = 0.05 * smoothstep(0.7, 1, y);
      let cr = base[0] * shade + fresh * 0.4, cg = base[1] * shade + fresh, cb = base[2] * shade + fresh * 0.2;
      if (tn === -2) { cr = twig[0]; cg = twig[1]; cb = twig[2]; }
      colour[o4] = clamp01(cr) * 255 + 0.5;
      colour[o4 + 1] = clamp01(cg) * 255 + 0.5;
      colour[o4 + 2] = clamp01(cb) * 255 + 0.5;
      colour[o4 + 3] = clamp01(cover[i]) * 255 + 0.5;
      normal[o4 + 3] = 0.8 * 255; // (needles are thick: little light comes through)
    }
  }
  // The normal: each needle rounded across (its height a half-cylinder), in card units on both axes; on a cluster,
  // tilted further by where it is on the shoot (`tilt`), so the card is not lit as one plane.
  for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
    let hx = (height[py * C + Math.min(C - 1, px + 1)] - height[py * C + Math.max(0, px - 1)]) / (2 * K / C);
    let hy = (height[Math.min(C - 1, py + 1) * C + px] - height[Math.max(0, py - 1) * C + px]) / (2 / C);
    if (tilt && cover[py * C + px] > 0) { const t = tilt((px + 0.5) / C, (py + 0.5) / C); hx -= t[0]; hy -= t[1]; }
    const l = Math.hypot(hx, hy, 1), o4 = ((oy + py) * size + ox + px) * 4;
    putNormal(normal, o4, -hx, -hy, l);
  }
}

// The needle-spray cells, one painter for every conifer kind: a branched spray (a leading shoot, side shoots, their
// side shoots) clad by kind, as game artists paint conifer foliage cards: a whole twig of needles on one card, dense
// enough that a few cards overlapping make an opaque bough. The forms follow the descriptions of conifer foliage in
// Farjon, "A Handbook of the World's Conifers" (2010): spruce needles short, stiff and set all round the shoot (seen
// from above, foreshortened, some short and some long); pine needles long, in bundles crowded toward the shoot tips
// (a bottle brush); cypress and juniper shoots clad in pressed scales, branching in flattened fans; fir needles in two
// flat ranks (a comb); larch and cedar needles in rosettes on short spurs along drooping branchlets. The branching is
// the recursive side-shoot scheme of Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants" (1990).
// Each spray is long and narrow along its shoot, with fewer, stouter needles and gaps between their groups, so its
// outline stays a fringe of points (a sawtooth) when the card is small, never a rounded lobe. Per kind: needle angle
// from its shoot (degrees) and spread, needle length and radius (cell units), needles per unit of shoot (rosettes
// for spur), side-shoot orders, side-shoot angle, side shoots per unit of shoot, side-shoot length (of the parent's).
const SPRAY: readonly (readonly number[])[] = [
  [50, 14, 0.075, 0.0085, 150, 1, 34, 7, 0.3], // needle: spruce, a narrow feather
  [24, 18, 0.24, 0.0065, 65, 1, 26, 2.5, 0.55], // pine: tip-crowded brushes, a cone
  [26, 6, 0.03, 0.0085, 60, 3, 36, 9, 0.5], // scale: flat fans of fine fingers
  [76, 6, 0.07, 0.0085, 130, 1, 40, 7, 0.28], // fir: a flat comb
  [0, 0, 0.065, 0.005, 12, 1, 40, 3, 0.55], // spur: starbursts along thin twigs
];

/** Paints one needle cluster cell at (ox, oy): the needle spray of its kind (see SPRAY) up the middle of the cell,
 * its shoots dark and its needles lighter toward their tips, so the card has lines along the needles even when small. */
function paintNeedleCluster(colour: Uint8Array, normal: Uint8Array, size: number, ox: number, oy: number, C: number,
  base: [number, number, number], variation: number, clusterSize: number, r: Random, mode = 0, far = false) {
  const [ang0, angV, nl0, nr0, dens0, orders, br, per, sideK] = SPRAY[mode];
  // (far: the coarse version for small mip levels, see paintLeafAtlas: a third of the needles, a third longer, each
  // at least about a texel across, so the outline stays a fringe of separate points)
  const nl = far ? nl0 * 1.35 : nl0, nr = far ? Math.max(nr0 * 1.6, 0.55 / C) : nr0, dens = far ? dens0 * (mode === 4 ? 0.6 : 0.33) : dens0;
  const needles: Capsule[] = [];
  // (x across from the middle of the cell, -0.5..0.5, as rasterCapsules takes it; y along, 0..1)
  const inX = (v: number) => Math.min(0.485, Math.max(-0.485, v)), inY = (v: number) => Math.min(0.985, Math.max(0.015, v));
  const shoot = (x: number, y: number, a: number, len: number, order: number, thick: number) => {
    // (larch and cedar twigs arch over and hang; the rest bend a little at random)
    const bend = r.range(-0.15, 0.15) + (mode === 4 && order < orders ? 0.35 * Math.sign(a) : 0);
    const at = (u: number): [number, number, number] => { const b = a + bend * u; return [x + Math.sin(b) * len * u, y + Math.cos(b) * len * u, b]; };
    // (side shoots first, so this shoot lies over them; the leading shoot's count follows clusterSize)
    if (order > 0) {
      const n = Math.max(2, Math.round(len * per * (order === orders ? clusterSize / 9 : 1)));
      for (let i = 0, sd = r.chance(0.5) ? 1 : -1; i < n; i++, sd = -sd) {
        const u = 0.08 + 0.72 * (i + r.range(0.3, 0.7)) / n, [px, py, b] = at(u);
        shoot(px, py, b + sd * br * RAD * r.range(0.85, 1.15), len * sideK * (1 - 0.5 * u) * r.range(0.85, 1.15), order - 1, thick * 0.7);
      }
    }
    const end = at(1);
    needles.push({ x0: x, y0: y, x1: inX(end[0]), y1: inY(end[1]), r0: (mode === 2 ? nr : 0.007) * thick + 0.002, r1: 0.003, tone: mode === 2 ? -0.6 : -2 });
    const m = Math.round(len * dens);
    for (let j = 0; j < m; j++) {
      // (pine needles crowd toward the shoot tip, a brush; the rest in groups with gaps between)
      const u = mode === 1 ? 0.25 + 0.75 * Math.pow((j + r.float()) / m, 0.6) : (j + r.range(0.1, 0.5)) / m, [px, py, b] = at(u), young = smoothstep(0.75, 1, u);
      if (mode === 4) {
        // (a starburst of a dozen needles from one spur, seen at a slant)
        for (let q = 0, k = 9 + r.int(0, 5); q < k; q++) {
          const t = (q / k) * 2 * Math.PI + r.range(-0.15, 0.15), l = nl * r.range(0.6, 1);
          needles.push({ x0: px, y0: py, x1: inX(px + Math.sin(t) * l), y1: inY(py + Math.cos(t) * l * 0.8), r0: nr, r1: nr * 0.35, tone: r.range(-0.5, 1) });
        }
        continue;
      }
      const sd = mode === 1 ? (r.chance(0.5) ? 1 : -1) : j % 2 ? 1 : -1;
      const an = b + sd * (ang0 - (mode === 1 ? 0 : 18 * young) + r.range(-angV, angV)) * RAD;
      // (all-round needles seen from above are foreshortened: a few short, most near their full length)
      const l = nl * (mode === 2 ? 1 - 0.3 * u : r.range(0.6, 1) * (1 - 0.3 * young));
      needles.push({ x0: px, y0: py, x1: inX(px + Math.sin(an) * l), y1: inY(py + Math.cos(an) * l), r0: nr, r1: nr * (mode === 2 ? 0.6 : 0.3), tone: r.range(-0.6, 0.6) + 0.4 * young });
    }
  };
  // (pine: two or three brushes from one point, a tuft; the rest one leading shoot)
  if (mode === 1) for (let i = 0; i < 2; i++) shoot(0, 0.02, (i ? 1 : -1) * r.range(10, 20) * RAD, 0.7, 0, 1);
  shoot(0, 0.02, r.range(-0.04, 0.04), 0.93, orders, 1.2);
  rasterCapsules(colour, normal, size, ox, oy, C, base, variation, needles, 1, (x, y) => [(x - 0.5) * 0.9, (y - 0.5) * 0.25]);
}

// The tuft cells (core's foliage.tufts): what one quad of a crossed tuft shows. Not a whole branching spray but ONE
// row of needles along ONE shoot, a thin dark twig up the middle, the needles leaving it at the species' angle, each a
// tapered stroke (rounded across, so its upper edge is lit) with clear gaps between them and the tips a fine sawtooth;
// crossed about the twig in 3D, the row reads as a bottlebrush. The quad is `aspect` of its length wide, so the cell
// is painted in its proportions (K = aspect). Forms after Farjon, "A Handbook of the World's Conifers" (2010): spruce
// stiff needles at 50 to 75 degrees all along, shorter toward the tip; fir flatter, nearly square, two ranks; pine long
// needles in a forward-swept brush from the shoot's base, converging there (the quad is the whole brush); larch and
// cedar short needles in rosettes on spurs along the twig. (Scale leaves keep the flattened spray of paintNeedleCluster.)
function paintTuftRow(colour: Uint8Array, normal: Uint8Array, size: number, ox: number, oy: number, C: number,
  base: [number, number, number], variation: number, aspect: number, r: Random, mode: number) {
  const K = Math.max(0.2, aspect), reach = 0.47 * K, needles: Capsule[] = [];
  const twigTop = mode === 1 ? 0.34 : 0.97;
  needles.push({ x0: 0, y0: 0, x1: r.range(-0.01, 0.01), y1: twigTop, r0: 0.01, r1: 0.005, tone: -2 });
  const put = (x0: number, y0: number, a: number, l: number, r0: number, tone: number) => {
    let x1 = x0 + Math.sin(a) * l, y1 = y0 + Math.cos(a) * l;
    // (kept inside the cell, shortened along its own line, so its taper and angle stay)
    const k = Math.min(1, Math.abs(x1 - x0) > 1e-6 ? (reach - Math.abs(x0)) / Math.abs(x1 - x0) : 1, y1 > 0.985 ? (0.985 - y0) / Math.max(1e-6, y1 - y0) : 1);
    x1 = x0 + (x1 - x0) * k; y1 = y0 + (y1 - y0) * k;
    needles.push({ x0, y0, x1, y1, r0, r1: r0 * 0.25, tone });
  };
  if (mode === 1) {
    // (pine: pairs of long needles from short shoots on the lower third, swept forward and fanning to the top)
    // (denser and finer than a comb: 56 needles, so a brush seen face-on from below reads as a mass of needles)
    for (let i = 0; i < 56; i++) {
      const y0 = 0.03 + 0.3 * Math.pow(r.float(), 0.8), f = r.range(-1, 1), a = f * r.range(0.25, 0.62);
      put(r.range(-0.01, 0.01), y0, a, r.range(0.62, 0.97) * (1 - 0.3 * y0), 0.0085, r.range(-0.5, 0.7));
    }
  } else if (mode === 4) {
    // (larch, cedar: rosettes of short needles on spurs, alternately either side, a fan seen side-on)
    for (let y = 0.05, sd = 1; y < 0.94; y += r.range(0.045, 0.065), sd = -sd) {
      const sx = sd * r.range(0.02, 0.05), m = 16 + r.int(0, 6);
      for (let q = 0; q < m; q++) put(sx, y, sd * r.range(-0.3, 1.9) + r.range(-0.1, 0.1), reach * r.range(0.35, 0.7), 0.0072, r.range(-0.6, 0.8));
    }
  } else {
    // (spruce: all round, so some short ones seen end-on; fir: two flat ranks of longer needles, nearly square)
    // (rows 0.016 apart, needles finer: a dense brush rather than a comb when a card is seen face-on)
    const fir = mode === 3, step = 0.016;
    for (let y = 0.02, sd = 1; y < 0.95; y += step * r.range(0.8, 1.2), sd = -sd) {
      const young = smoothstep(0.6, 1, y);
      const a = (fir ? r.range(68, 84) - 14 * young : r.range(50, 72) - 18 * young) * RAD;
      put(sd * 0.008, y, sd * a, (reach / Math.sin(a)) * r.range(0.78, 1) * (1 - 0.3 * young), fir ? 0.0095 : 0.009, r.range(-0.6, 0.6) + 0.3 * young);
      // (and the needles on the near and far side of the shoot, foreshortened: shorter, closer to the twig)
      if (!fir) put(-sd * 0.006, y + step * 0.5, -sd * r.range(22, 45) * RAD, reach * r.range(0.4, 0.75), 0.0085, r.range(-0.2, 0.8));
    }
  }
  rasterCapsules(colour, normal, size, ox, oy, C, base, variation, needles, K);
}

/** Paints one leaf cluster cell at (ox, oy): a twig seen from above (see the header). In cell units, x across and y
 * along from the stem at the bottom centre; every leaf is the single leaf's form (leafForm, leafVeins) placed by a
 * similarity transform, so its outline, teeth and veins are those of the single leaves at a smaller scale. */
function paintCluster(colour: Uint8Array, normal: Uint8Array, size: number, ox: number, oy: number, C: number,
  leafBase: [number, number, number], variation: number, o: LeafAtlasOptions, r: Random, petal: [number, number, number]) {
  let base = leafBase;
  const want = Math.max(1, Math.round(o.clusterSize ?? 7));
  const lam = clusterLeafLength(o.shape, want);
  const n = want > 15 ? Math.min(o.spray ? 48 : 40, Math.round(want * (o.spray ? 1.2 : 1) * r.range(0.92, 1.08))) : Math.min(15, Math.max(3, Math.round(want * r.range(0.85, 1.2))));
  // (ginkgo: its leaves in fans of three to five on short spurs along the shoot, as on a long shoot's older wood;
  // Ellis et al., "Manual of Leaf Architecture", 2009, and the Ginkgo's short shoots as botanists describe them)
  const spurs = shapeIndex(o.shape) === 9 && !(o.blossom ?? 0);
  const perNode = spurs ? 4 : Math.min(3, Math.max(1, Math.round(o.leavesPerNode ?? 1)));
  // (a long petiole, as an aspen's flattened one, holds its blade well out from the twig)
  const petK = Math.max(0, (o.petiole ?? 0.15) - 0.15);
  // (the blade's half-width over its length, for keeping it inside the cell and apart from the others)
  const wHalf = Math.min(0.5, 0.5 * o.aspect * (SHAPE[shapeIndex(o.shape)][4] || 1));
  const div = (o.divergence ?? 137.5) * Math.PI / 180;
  // Premultiplied accumulators: colour, coverage, normal (x, y; z follows), thickness.
  const N = C * C;
  const cr = new Float32Array(N), cg = new Float32Array(N), cb = new Float32Array(N), ca = new Float32Array(N);
  const nx = new Float32Array(N), ny = new Float32Array(N), th = new Float32Array(N);
  const line = new Float32Array(N), ridge = new Float32Array(N), lcov = new Float32Array(N);
  const look = o.look ?? {}, vCol = optColour(look.variegationColour ?? '#ece6b4')!, under = optColour(look.underside), veinK = 2 * (look.veinStrength ?? 0.5), cupK = 2 * (look.cup ?? 0.5);
  const tipK = look.newGrowth ?? 0, tipC = optColour(look.newGrowthColour ?? '#b4cc48') ?? petal;
  // The stem: from the bottom centre, gently curved, up to where the last leaf still fits in the cell.
  const top = 0.97 - lam * 0.9, curve = r.range(-0.05, 0.05);
  const stemX = (y: number) => 0.5 + curve * Math.sin(Math.PI * Math.min(1, y / top)) * 0.8 + curve * 0.3 * (y / top);
  // A branched spray (more than 15 leaves): the main stem and two side shoots leaving it low down, one to each side,
  // so one card is a whole twig spray rather than a single shoot (a stem's point at t 0..1, and its direction).
  // Clusters of 15 or fewer are the single shoot, exactly as before.
  type StemPath = { at: (t: number) => [number, number]; ang: number; len: number };
  const stems: StemPath[] = [{ at: (t) => [stemX(t * top), t * top], ang: 0, len: top }];
  if (n > 15) for (const side of [-1, 1]) {
    const t0 = side < 0 ? r.range(0.14, 0.24) : r.range(0.3, 0.42), y0 = t0 * top, x0 = stemX(y0), a = side * r.range(0.6, 0.8);
    // (as long as fits in the cell, leaving room for its leaves)
    const room = Math.min((side < 0 ? x0 - lam * 0.75 - 0.03 : 0.97 - lam * 0.75 - x0) / Math.abs(Math.sin(a)), (0.97 - lam * 0.8 - y0) / Math.cos(a));
    const L = Math.max(0.1, room * r.range(0.85, 1));
    stems.push({ at: (t) => [x0 + Math.sin(a) * L * t, y0 + Math.cos(a) * L * t], ang: a, len: L });
  }
  const stemTotal = stems.reduce((q, st) => q + st.len, 0), stemEnd: number[] = stems.map((_, i) => (i ? 0.15 : 1));
  // The leaves: nodes up the stem, `perNode` a node spread evenly round it, turned by the divergence node to node.
  type Leaf = { sx: number; sy: number; bx: number; by: number; ang: number; len: number; wide: number; z: number; tilt: [number, number]; under: boolean; r: Random };
  const leaves: Leaf[] = [];
  let phi = r.range(0, Math.PI * 2), unders = 0;
  for (let si = 0; si < stems.length; si++) {
  const stem = stems[si], share = stems.length > 1 ? stem.len / stemTotal : 1;
  const nodes = stems.length > 1 ? Math.max(1, Math.round((n * share) / perNode)) : Math.ceil(n / perNode);
  for (let k = 0; k < nodes; k++) {
    const last = k === nodes - 1;
    const y = last ? top : 0.06 + (top - 0.1) * Math.pow((k + 0.4) / nodes, 0.9);
    // (the leaf's place on its stem: on the main stem as before; on a side shoot spread along it, from just past
    // where it leaves to its end)
    const tS = last ? 1 : 0.15 + 0.85 * Math.pow((k + 0.4) / nodes, 0.9), [px0, py0] = si === 0 ? [stemX(y), y] : stem.at(tS);
    phi += div + r.range(-0.1, 0.1);
    for (let w = 0; w < perNode && leaves.length < n; w++) {
      const lr = r.fork(`leaf${k}.${w}`);
      const ph = phi + (w * Math.PI * 2) / perNode;
      // (round the stem: c across the picture, z toward the viewer; the leaves pulled into a flat spray, as a
      // shoot holds its leaves to the light, the leaf mosaic)
      const c = Math.cos(ph), z = Math.sin(ph), side = c >= 0 ? 1 : -1;
      const cc = side * (0.45 + 0.55 * Math.abs(c));
      // (the angle out from the stem: wide low down, closing toward the tip; the end leaf follows the stem)
      const alpha = last && w === 0 ? lr.range(-0.15, 0.15) : (lr.range(52, 82) - 22 * (k / nodes)) * Math.PI / 180;
      const projX = cc * Math.sin(alpha), projY = Math.cos(alpha);
      const fore = spurs ? 1 : Math.hypot(projX, projY);
      // (a spur's fan: its leaves spread from 20 to 110 degrees off the shoot, to the spur's side, alternate spurs)
      let ang = (spurs ? (k % 2 ? 1 : -1) * (0.35 + (1.55 * (w + lr.range(0.2, 0.8))) / perNode) * (last ? 0.5 : 1) : Math.atan2(projX, projY)) + lr.range(-0.12, 0.12) + stem.ang;
      // (on a short stalk out from the stem, longer by the petiole; the whole leaf kept inside the cell)
      const stalk = lam * (0.1 + 0.8 * petK + (spurs ? 0.25 : 0)) * lr.range(0.6, 1.4);
      let len = lam * lr.range(0.86, 1.08) * (1 - 0.15 * (k / nodes)) * Math.max(0.78, fore) * (1 - 0.6 * petK);
      if (si === 0) {
        const reach = Math.abs(Math.sin(ang)) * (len + stalk) + (spurs ? Math.max(0.14, wHalf * Math.abs(Math.cos(ang))) : 0.14) * len;
        if (reach > 0.47) len *= 0.47 / reach;
      } else {
        // (a side shoot's leaf kept inside the cell: its tip and its sides; one that would leave it is turned to the
        // shoot's other side, and if it still would, shrunk, but never to a speck, which reads as a dotted fringe)
        const past = (a: number) => { const ex = px0 + Math.sin(a) * (len + stalk), ey = py0 + Math.cos(a) * (len + stalk); return Math.max((ex - 0.97) / (ex - px0 || 1), (0.03 - ex) / (px0 - ex || 1), (ey - 0.98) / (ey - py0 || 1), 0); };
        if (past(ang) > 0.2 && past(2 * stem.ang - ang) < past(ang)) ang = 2 * stem.ang - ang;
        len *= Math.max(0.6, 1 - past(ang) * 1.15);
        stemEnd[si] = Math.max(stemEnd[si], tS);
      }
      // (a leaf turned toward or away from the viewer is seen narrower; one or two far ones show their underside)
      const wide = lr.range(0.82, 1.05) * (0.85 + 0.15 * Math.abs(c));
      const under = unders < 2 && z < -0.35 && lr.chance(0.55);
      if (under) unders++;
      // (its tilt: a leaf leans out toward its own side and its tip dips; an underside faces away)
      const tilt: [number, number] = under ? [side * lr.range(0.5, 0.9), lr.range(-0.6, -0.2)] : [side * lr.range(0.12, 0.45) * Math.abs(c) + lr.range(-0.12, 0.12), lr.range(-0.1, 0.3)];
      leaves.push({ sx: px0, sy: py0, bx: px0 + Math.sin(ang) * stalk, by: py0 + Math.cos(ang) * stalk, ang, len, wide, z: last && w === 0 ? 0.5 : z, tilt, under, r: lr });
    }
  }
  }
  // A bunch (clusterForm 'bunch'): the same leaves laid out again radiating from a hidden twig's end in the cell's
  // middle, an outer ring reaching to the rim and an inner, shorter one on top, so the card's outline is a rounded clump
  // fringed with leaf tips: the leaf mass of a spur cluster (an apple's or a hazel's leaves crowd on short shoots) as a
  // billboard cloud's card holds it (Decoret, Durand, Sillion and Dorsey, "Billboard Clouds for Extreme Model
  // Simplification", 2003; the card's outline, not the leaf, is what a far crown shows). No new random draws: each
  // leaf's own fork decides its jitter.
  if (o.bunch) leaves.forEach((L, i) => {
    const m = leaves.length, outer = i % 3 !== 2, a = (i * 2.39996) + L.r.range(-0.45, 0.45), cx = 0.5 + 0.03 * Math.sin(a * 3), cy = 0.5;
    L.ang = a; L.len = Math.min(0.4, lam * 1.2) * (outer ? L.r.range(0.8, 1) : L.r.range(0.6, 0.8)) * (m > 12 ? 0.9 : 1);
    L.sx = cx; L.sy = cy;
    const st = L.r.range(0.02, outer ? 0.09 : 0.04); L.bx = cx + Math.sin(a) * st; L.by = cy + Math.cos(a) * st;
    L.z = outer ? L.r.range(-1, 0.3) : L.r.range(0.3, 1);
  });
  // A spray (clusterForm 'spray'): a flat shoot seen from above, as a beech or an elm holds its leaves to the light. A
  // sympodial zig-zag axis bends at every node away from the leaf it bears; the leaves alternate in two ranks
  // (distichous), each longer than its internode so neighbours overlap like roof tiles in one plane, the largest
  // mid-shoot; side twiglets leave from leaf axils alternately at about 50 degrees, of uneven length and leafy
  // themselves, so the outline is irregular and not a pinnate frond. (Horn, "The Adaptive Geometry of Trees", 1971,
  // the monolayer of shade leaves; Bell, "Plant Form", 1991, distichous phyllotaxis and sympodial growth; Thomas,
  // "Trees: Their Natural History", 2000, the beech's zig-zag shoots.) The count follows from the leaf size: fewer,
  // larger leaves for a smaller clusterSize.
  const tw: number[][] = [];
  if (o.spray) {
    const L0 = lam * 1.25, step = L0 / 2, out: Leaf[] = [], rim = 0.47 - L0 * 0.4;
    // (how far a twiglet from (x, y) heading a can reach with its leaves still inside the cell's rounded outline:
    // an egg, broad end up, as a spray widens toward its tip)
    const reach = (x: number, y: number, a: number) => { let L = 1, ey; while (L > 0.08 && ((x + Math.sin(a) * L - 0.5) / (rim * (0.3 + 1.05 * (ey = y + Math.cos(a) * L)))) ** 2 + ((ey - 0.56) / (rim + 0.02)) ** 2 > 1) L *= 0.95; return L; };
    // (one shoot from (x, y) heading a, first leaf on side s, leaves of `small` the full size; returns its nodes)
    const shoot = (x: number, y: number, a: number, s: number, len: number, small: number) => {
      const p = [x, y], m = Math.max(2, Math.round(len / step));
      for (let k = 0; k < m; k++) {
        const sg = k % 2 ? -s : s, lr = r.fork(`sp${out.length}`), d = step * lr.range(0.75, 1.2) * (k ? 1 : 0.5);
        x += Math.sin(a + sg * 0.3) * d; y += Math.cos(a + sg * 0.3) * d; p.push(x, y);
        const t = (k + 1) / m, ang = a + sg * lr.range(0.55, 0.9) * (1 - 0.3 * t);
        let ll = L0 * small * (0.5 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.15))) * lr.range(0.88, 1.08);
        // (a leaf that would leave the cell is shortened, never below two-thirds)
        const ex = x + Math.sin(ang) * ll, ey = y + Math.cos(ang) * ll;
        ll *= Math.max(0.66, 1 - Math.max(ex - 0.97, 0.03 - ex, ey - 0.98, 0) / ll);
        out.push({ sx: x, sy: y, bx: x + Math.sin(ang) * ll * 0.06, by: y + Math.cos(ang) * ll * 0.06, ang, len: ll, wide: lr.range(0.9, 1.06), z: lr.range(-0.3, 1), tilt: [sg * lr.range(0.05, 0.3), lr.range(0, 0.2)], under: false, r: lr });
      }
      tw.push(p);
      return p;
    };
    const a0 = r.range(-0.12, 0.12), s0 = r.chance(0.5) ? 1 : -1, main = shoot(0.5, 0.02, a0, s0, reach(0.5, 0.02, a0), 1);
    for (let k = 1; 2 * k + 5 < main.length; k++) {
      const sg = (k - 1) % 2 ? -s0 : s0, a = a0 + sg * r.range(0.6, 0.95);
      shoot(main[2 * k], main[2 * k + 1], a, -sg, reach(main[2 * k], main[2 * k + 1], a) * r.range(0.7, 1), 0.88);
    }
    leaves.length = 0; leaves.push(...out);
  }
  // Gaps: each leaf's blade, as a disc about its middle, is turned away from any earlier leaf's it would cover more than
  // a little, a few times, then shrunk, so the twig shows separate leaves with sky between, not one lobed mass.
  const disc = (L: Leaf): [number, number, number] => [L.bx + Math.sin(L.ang) * L.len * 0.55, L.by + Math.cos(L.ang) * L.len * 0.55, L.len * (0.18 + 0.64 * wHalf)];
  for (let i = 1; i < (o.bunch || o.spray ? 0 : leaves.length); i++) for (let it = 0; it < 6; it++) {
    const L = leaves[i], [x, y, rad] = disc(L);
    let push = 0;
    for (let j = 0; j < i; j++) { const [x2, y2, r2] = disc(leaves[j]), d = Math.hypot(x - x2, y - y2); if (d < (rad + r2) * 0.8) push += Math.sign((x - x2) * Math.cos(L.ang) - (y - y2) * Math.sin(L.ang)) || 1; }
    if (!push) break;
    // (a branched spray, more than 15 leaves, is only turned: shrinking its many crowded leaves would thin the crown)
    if (it < 4) L.ang += 0.16 * Math.sign(push); else if (n <= 15) L.len *= 0.85; else break;
    const st = Math.hypot(L.bx - L.sx, L.by - L.sy);
    L.bx = L.sx + Math.sin(L.ang) * st; L.by = L.sy + Math.cos(L.ang) * st;
  }
  leaves.sort((a, b) => a.z - b.z);
  const twig: [number, number, number] = [base[0] * 0.55 + 0.12, base[1] * 0.5 + 0.08, base[2] * 0.45 + 0.04];
  // Composite `cov` with colour, normal (tangent x, y) and thickness over what is there.
  const over = (i: number, cov: number, r0: number, g0: number, b0: number, n0: number, n1: number, t0: number) => {
    const k = 1 - cov;
    cr[i] = r0 * cov + cr[i] * k; cg[i] = g0 * cov + cg[i] * k; cb[i] = b0 * cov + cb[i] * k; ca[i] = cov + ca[i] * k;
    nx[i] = n0 * cov + nx[i] * k; ny[i] = n1 * cov + ny[i] * k; th[i] = t0 * cov + th[i] * k;
  };
  const drawStem = () => {
    line.fill(0); ridge.fill(0);
    const pts: number[] = [];
    for (let i = 0; i <= 16; i++) { const y = (i / 16) * (o.bunch ? 0.5 : top + 0.01); pts.push(stemX(y) * C, y * C); }
    // (a spray's twiglets in place of the stem: fine, tapering, each followed node to node to its last leaf)
    tw.forEach((p, i) => drawVein(line, ridge, C, C, p.map((v) => v * C), (i ? 0.008 : 0.012) * C, 0.004 * C, 1));
    if (!o.spray) drawVein(line, ridge, C, C, pts, 0.017 * C, 0.007 * C, 1);
    for (let si = 1; si < (o.spray ? 0 : stems.length); si++) {
      const sp: number[] = [];
      // (a side shoot drawn only as far as its last leaf: no bare whisker past it)
      for (let i = 0; i <= 8; i++) { const [x, y] = stems[si].at((i / 8) * stemEnd[si]); sp.push(x * C, y * C); }
      drawVein(line, ridge, C, C, sp, 0.012 * C, 0.005 * C, 1);
    }
    for (let i = 0; i < N; i++) if (line[i] > 0) {
      const px = (i % C + 0.5) / C, py = (Math.floor(i / C) + 0.5) / C, across = (px - stemX(py)) / 0.012;
      const shade = 0.85 + 0.25 * py;
      over(i, line[i], twig[0] * shade, twig[1] * shade, twig[2] * shade, Math.max(-0.8, Math.min(0.8, across)) * 0.6, 0, 0.9);
    }
  };
  // A flower (blossom) in place of a leaf: five free, broad petals, each notched at its tip, round a dark cup and a
  // ring of stamens with yellow anthers, on a short stalk; the flower of a cherry (Prunus, Rosaceae: five petals on a
  // cup-shaped hypanthium, 20 to 30 stamens; Stace, "New Flora of the British Isles", 2010). The petals paler toward
  // their tips and faintly veined, cupped up toward the rim (in the normal), thin (in the thickness).
  const flower = (L: Leaf) => {
    const lr = L.r, R = 0.5 * L.len, cx = L.bx + Math.sin(L.ang) * R, cy = L.by + Math.cos(L.ang) * R, ph = lr.range(0, 7), sw = lr.range(0.88, 1.06);
    const tip = base.map((c) => c + (1 - c) * 0.15), eye = [base[0] * 0.55, base[1] * 0.16, base[2] * 0.22], k = (1 + lr.range(-0.08, 0.08) * (0.4 + variation)) * (0.88 + 0.06 * (L.z + 1));
    const st = Array.from({ length: 10 }, (_, j) => ph + (j + lr.range(-0.3, 0.3)) * Math.PI / 5);
    const x0 = Math.max(0, Math.floor(Math.min(cx - R, L.sx) * C) - 2), x1 = Math.min(C - 1, Math.ceil(Math.max(cx + R, L.sx) * C) + 2);
    const y0 = Math.max(0, Math.floor(Math.min(cy - R, L.sy) * C) - 2), y1 = Math.min(C - 1, Math.ceil(Math.max(cy + R, L.sy) * C) + 2);
    const px = 1 / (R * C), sx = cx - L.sx, sy = cy - L.sy, sl = Math.max(1e-9, sx * sx + sy * sy), sw0 = Math.max(0.6, 0.005 * C);
    for (let py = y0; py <= y1; py++) for (let qx = x0; qx <= x1; qx++) {
      const i = py * C + qx, x = (qx + 0.5) / C, y = (py + 0.5) / C, dx = (x - cx) / R, dy = (y - cy) / R, d = Math.hypot(dx, dy);
      // (the stalk, from the twig to the flower's foot)
      const f = clamp01(((x - L.sx) * sx + (y - L.sy) * sy) / sl), sc = clamp01(1.2 - Math.hypot(x - L.sx - f * sx, y - L.sy - f * sy) * C / sw0);
      if (sc > 0 && d > 0.3) over(i, sc, 0.3, 0.3, 0.14, 0, 0, 0.8);
      // (a petal: phi from -0.5 to 0.5 across it; its rim narrows into the gaps between petals and is notched at the tip)
      const phi = ((((Math.atan2(dy, dx) - ph) * 5) / (2 * Math.PI)) % 1 + 1.5) % 1 - 0.5, w = Math.sqrt(Math.max(0, 1 - 4 * phi * phi));
      const rim = sw * (0.22 + 0.78 * Math.sqrt(w)) * (1 - 0.17 * Math.exp(-((phi / 0.07) ** 2)));
      const cov = clamp01((rim - d) / px + 0.5);
      if (cov > 0) {
        const t = smoothstep(0.15, 0.95, d), sh = k * (0.82 + 0.18 * w) * (1 - 0.05 * Math.cos(phi * 40) * t);
        over(i, cov, (base[0] + (tip[0] - base[0]) * t) * sh, (base[1] + (tip[1] - base[1]) * t) * sh, (base[2] + (tip[2] - base[2]) * t) * sh, dx * 0.35, dy * 0.35, 0.2);
      }
      const e = clamp01((0.15 - d) / px + 0.5);
      if (e > 0) over(i, e, eye[0], eye[1], eye[2], 0, 0, 0.5);
      // (stamens: pale filaments out to half the radius, each tipped with an anther)
      if (d < 0.62) for (const sa of st) {
        const ux = Math.cos(sa), uy = Math.sin(sa), al = dx * ux + dy * uy, fil = clamp01((0.02 - Math.abs(dx * uy - dy * ux)) / px + 0.5) * (al > 0.1 && al < 0.5 ? 0.9 : 0);
        if (fil > 0) over(i, fil * 0.7, 0.95, 0.82, 0.86, 0, 0, 0.4);
        const an = clamp01((0.045 - Math.hypot(dx - 0.52 * ux, dy - 0.52 * uy)) / px + 0.5);
        if (an > 0) over(i, an, 0.94, 0.74, 0.28, 0, 0, 0.5);
      }
    }
  };
  let stemDrawn = false;
  for (const L of leaves) {
    if (!stemDrawn && L.z >= 0) { drawStem(); stemDrawn = true; }
    // (blossom: a share of the twig's leaves are round five-lobed flowers in the petal colour)
    const bloom = (o.blossom ?? 0) > 0 && L.r.float() < o.blossom!;
    const spr = o.sprite, sk = spr ? L.r.int(0, (o.sprites ?? 1) - 1) : 0;
    const lr = L.r, form = spr ? null : bloom ? leafForm(3, 1, 0, 5, lr) : leafForm(o.shape, o.aspect, o.serration, o.lobes, lr, look);
    base = bloom ? petal : leafBase;
    if (bloom && !spr) { flower(L); continue; }
    const ax = Math.sin(L.ang), ay = Math.cos(L.ang), qx = ay, qy = -ax; // along, and across to the right
    const across = L.len * L.wide;
    // Leaf-local (x 0..1 with the midrib at 0.5, y 0..1 from the stalk's end) to cell units, and back.
    const toCell = (lx: number, ly: number): [number, number] => [L.bx + ax * ly * L.len + qx * (lx - 0.5) * across, L.by + ay * ly * L.len + qy * (lx - 0.5) * across];
    let x0 = L.sx, x1 = L.sx, y0 = L.sy, y1 = L.sy;
    for (const [lx, ly] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const [cx, cy] = toCell(lx, ly); x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy); }
    const px0 = Math.max(0, Math.floor(x0 * C) - 3), px1 = Math.min(C - 1, Math.ceil(x1 * C) + 3);
    const py0 = Math.max(0, Math.floor(y0 * C) - 3), py1 = Math.min(C - 1, Math.ceil(y1 * C) + 3);
    // (veins, drawn into the leaf's box only)
    for (let py = py0; py <= py1; py++) { line.fill(0, py * C + px0, py * C + px1 + 1); ridge.fill(0, py * C + px0, py * C + px1 + 1); }
    // (its stalk, from the stem to the leaf)
    drawVein(line, ridge, C, C, [L.sx * C, L.sy * C, ...toCell(0.5, BLADE_BASE * 0.5).map((v) => v * C)], Math.max(0.8, 0.016 * L.len * C), Math.max(0.6, 0.012 * L.len * C), 1);
    if (form) for (const v of leafVeins(form, lr)) {
      const pts: number[] = [];
      for (let i = 0; i < v.pts.length; i += 2) { const [cx, cy] = toCell(v.pts[i], v.pts[i + 1]); pts.push(cx * C, cy * C); }
      drawVein(line, ridge, C, C, pts, Math.max(0.6, v.w0 * L.len * C), Math.max(0.35, v.w1 * L.len * C), v.strength * (v.w0 > 0.01 ? 1 : 0.8));
    }
    // Coverage: the leaf's outlines (every blade of it) carried into the cell and filled, antialiased.
    const local = (x: number, y: number) => {
      const dx = x - L.bx, dy = y - L.by;
      return { lx: (dx * qx + dy * qy) / across, ly: (dx * ax + dy * ay) / L.len };
    };
    for (let py = py0; py <= py1; py++) lcov.fill(0, py * C, py * C + C);
    if (spr) for (let py = py0; py <= py1; py++) for (let px = px0; px <= px1; px++) { const q = local((px + 0.5) / C, (py + 0.5) / C); lcov[py * C + px] = spr(sk, q.lx + 0.5, q.ly)?.[3] ?? 0; }
    else for (const poly of leafPolys(form!, 48)) {
      const pts: number[] = [];
      for (let i = 0; i < poly.length; i += 2) { const [cx, cy] = toCell(poly[i], poly[i + 1]); pts.push(cx * C, cy * C); }
      fillPolygon(lcov, C, C, pts, py0, py1 + 1);
    }
    const coverAt = (px: number, py: number) => (px < 0 || py < 0 || px >= C || py >= C || py < py0 || py > py1 ? 0 : Math.min(1, lcov[py * C + px]));
    // A soft shadow on what is already there: this leaf's shape, offset down and to the side, darkens it.
    const sx = Math.round(0.012 * C), sy = Math.round(-0.018 * C);
    for (let py = py0; py <= Math.min(C - 1, py1 + 6); py++) for (let px = Math.max(0, px0 - 4); px <= Math.min(C - 1, px1 + 6); px++) {
      const i = py * C + px;
      if (ca[i] <= 0) continue;
      const sh = coverAt(px - sx, py - sy);
      if (sh > 0) { const k = 1 - 0.3 * sh; cr[i] *= k; cg[i] *= k; cb[i] *= k; }
    }
    // The leaf's own shade: brighter or darker, yellower or bluer; far leaves a little darker; an underside paler,
    // greyer and duller.
    const bright = lr.range(-0.1, 0.1) * (0.4 + variation), yellow = lr.range(-0.05, 0.09) * (0.4 + variation);
    const depthShade = 0.84 + 0.16 * (L.z + 1) / 2;
    const ns = lr.int(0, 1 << 30);
    for (let py = py0; py <= py1; py++) for (let px = px0; px <= px1; px++) {
      const i = py * C + px, x = (px + 0.5) / C, y = (py + 0.5) / C;
      const { lx, ly } = local(x, y);
      let cov = coverAt(px, py);
      if (spr) {
        // (a scanned leaf: its own colour, shaded by depth and its own brightness, its normal turned with it; its
        // stalk to the stem painted in the twig's colour where the scan does not cover it)
        const s = cov > 0.002 ? spr(sk, lx + 0.5, ly) : null, st = Math.min(1, line[i] * 1.6), k = depthShade * (1 + bright);
        if (!s || s[3] < st) { if (st > 0.002) over(i, st, twig[0], twig[1], twig[2], 0, 0, 0.9); continue; }
        let r0 = s[0] * k, g0 = s[1] * k, b0 = s[2] * k;
        if (L.under) { const grey = r0 * 0.3 + g0 * 0.6 + b0 * 0.1; r0 += (grey - r0) * 0.45 + 0.02; g0 += (grey - g0) * 0.45 + 0.02; b0 += (grey - b0) * 0.45 + 0.03; }
        over(i, cov, r0, g0, b0, L.tilt[0] + s[4] * qx + s[5] * ax, L.tilt[1] + s[4] * qy + s[5] * ay, s[6] + (L.under ? 0.1 : 0));
        continue;
      }
      if (!form) continue;
      if (ly < BLADE_BASE + 0.01 || (form.stalk.length && line[i] > 0.5)) cov = Math.max(cov, Math.min(1, line[i] * 1.6));
      if (cov <= 0.002) continue;
      const [acr, t] = acrossAt(form, lx, ly);
      const n1 = vnoise(lx * 3.5, ly * 3.5, ns) * 0.65 + vnoise(lx * 9, ly * 9, ns + 1) * 0.35;
      const fine = vnoise(lx * 60, ly * 60, ns + 3) - 0.5;
      let shade = (1 + (n1 - 0.5) * 0.3 * (0.3 + variation) + bright + fine * 0.05) * (0.72 + 0.24 * smoothstep(-0.05, 0.4, t)) * depthShade;
      const yel = yellow + 0.1 * Math.abs(acr) ** 4;
      let r0 = base[0] * shade + yel * 0.16, g0 = base[1] * shade + yel * 0.07, b0 = base[2] * shade - yel * 0.08;
      const vg = bloom ? 0 : variegate(look, Math.abs(acr), lx, ly, ns) * 0.9;
      r0 += (vCol[0] * shade - r0) * vg; g0 += (vCol[1] * shade - g0) * vg; b0 += (vCol[2] * shade - b0) * vg;
      // (new growth: the leaves at the shoot's tip lighter, toward foliage.newGrowthColour)
      if (tipK && !bloom) { const k = tipK * smoothstep(0.45, 1, L.sy / top); r0 += (tipC[0] * shade - r0) * k; g0 += (tipC[1] * shade - g0) * k; b0 += (tipC[2] * shade - b0) * k; }
      const v = line[i] * 0.55 * veinK;
      r0 += (r0 * 0.3 + 0.05) * v; g0 += (g0 * 0.3 + 0.09) * v; b0 += (b0 * 0.1 + 0.015) * v;
      if (L.under) {
        const grey = r0 * 0.3 + g0 * 0.6 + b0 * 0.1;
        shade = 0.82;
        r0 = (r0 + (grey - r0) * 0.45) * shade + 0.015; g0 = (g0 + (grey - g0) * 0.45) * shade + 0.02; b0 = (b0 + (grey - b0) * 0.45) * shade + 0.03;
        if (under) { const l = (grey * 1.1) / Math.max(0.02, under[0] * 0.3 + under[1] * 0.6 + under[2] * 0.1); r0 = under[0] * l; g0 = under[1] * l; b0 = under[2] * l; }
      }
      // (normal: the leaf's tilt, plus its blade cupped up toward the margin, across the leaf's own axis)
      const cup = -0.25 * cupK * acr;
      const tnx = L.tilt[0] + qx * cup, tny = L.tilt[1] + qy * cup;
      over(i, cov, r0, g0, b0, tnx, tny, clamp01(0.3 + 0.7 * line[i] - 0.12 * Math.abs(acr) + (L.under ? 0.1 : 0)));
    }
  }
  if (!stemDrawn) drawStem();
  // Out to the atlas: colour un-premultiplied (outside every leaf, the leaf colour a little darker, so filtering
  // never pulls in a dark fringe), coverage, normal, thickness.
  const fill: [number, number, number] = [leafBase[0] * 0.8, leafBase[1] * 0.8, leafBase[2] * 0.8];
  for (let py = 0; py < C; py++) for (let px = 0; px < C; px++) {
    const i = py * C + px, a = ca[i], o4 = ((oy + py) * size + ox + px) * 4;
    const k = a > 1e-4 ? 1 / a : 0, mix = clamp01(a * 4);
    colour[o4] = clamp01(cr[i] * k * mix + fill[0] * (1 - mix)) * 255 + 0.5;
    colour[o4 + 1] = clamp01(cg[i] * k * mix + fill[1] * (1 - mix)) * 255 + 0.5;
    colour[o4 + 2] = clamp01(cb[i] * k * mix + fill[2] * (1 - mix)) * 255 + 0.5;
    colour[o4 + 3] = clamp01(a) * 255 + 0.5;
    const tx = nx[i] * k, ty = ny[i] * k, l = Math.hypot(tx, ty, 1);
    putNormal(normal, o4, tx, ty, l);
    normal[o4 + 3] = clamp01(a > 1e-4 ? th[i] * k : 0.3) * 255 + 0.5;
  }
}
