// Bark: the figures the bark shader (glsl/bark.ts) needs at run time, and its per-vertex attribute. The bark itself
// is a height function worked out per pixel in the shader, so nothing is painted here; the GLB exporter, which has no
// such shader, bakes a seamless tile from the same height functions in @foliage/export (packages/export/src/bark.ts).

export const BARK_TYPES = ['furrowed', 'plated', 'papery', 'smooth', 'stringy', 'patchy', 'charred', 'weathered'] as const;
export type BarkType = (typeof BARK_TYPES)[number];

/** Per kind: how deep its relief is, in pattern cells (× 0.35 + 0.65 barkRough, × barkScale for metres), how dark
 * its foot turns (birch's goes black and fissured), and the brightest its albedo may be (linear), so a lit ridge top
 * never blows out. */
export const BARK_RELIEF: Record<BarkType, { depth: number; foot: number; cap: number }> = {
  furrowed: { depth: 0.07, foot: 0.25, cap: 0.3 },
  plated: { depth: 0.09, foot: 0.2, cap: 0.34 },
  papery: { depth: 0.022, foot: 1, cap: 0.6 },
  smooth: { depth: 0.012, foot: 0, cap: 0.42 },
  stringy: { depth: 0.045, foot: 0.2, cap: 0.32 },
  // (patchy: deep enough that the step between an old plate and a freshly bared patch is about a centimetre)
  patchy: { depth: 0.045, foot: 0, cap: 0.62 },
  // (charred, T-915: burnt wood's blocks, black; no foot of its own)
  charred: { depth: 0.08, foot: 0, cap: 0.3 },
  // (weathered: bare, sea- or sun-bleached wood, its grain raised in long ridges; driftwood)
  weathered: { depth: 0.015, foot: 0, cap: 0.45 },
};
export const barkType = (t: unknown): BarkType => ((BARK_TYPES as readonly unknown[]).includes(t) ? (t as BarkType) : 'furrowed');

/** An sRGB channel 0..1 as linear. */
export const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
/** #rrggbb as sRGB 0..1 (the fallback when it is not a colour). Shared with the leaf atlas painter. */
export function srgb(hex: string | undefined, fallback: string): [number, number, number] {
  const v = parseInt(/^#[0-9a-f]{6}$/i.test(hex ?? '') ? hex!.slice(1) : fallback.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
/** #rrggbb as linear RGB (the fallback when it is not a colour). */
export function linearRgb(hex: string | undefined, fallback: string): [number, number, number] {
  return srgb(hex, fallback).map(linear) as [number, number, number];
}
/** The bark's tones (linear): ridge top (the main colour, a little paler and greyer), flank, deep crack, accent. */
export function barkColours(colour: string, deep?: string, accent?: string) {
  const mid = linearRgb(colour, '#5b4636');
  const grey = (mid[0] + mid[1] + mid[2]) / 3;
  const top = mid.map((c) => Math.min(1, (c + (grey - c) * 0.3) * 1.45 + 0.006)) as [number, number, number];
  return { top, mid, deep: linearRgb(deep, '#2b221c'), accent: linearRgb(accent, '#8a7d6b') };
}
/** Lichen's two colours (linear): orange-rust and grey-green. */
export const LICHEN_ORANGE: [number, number, number] = [0.3, 0.1, 0.028];
export const LICHEN_GREY: [number, number, number] = [0.19, 0.22, 0.16];

/** A seeded hash of a lattice point, 0..1 (shared with the leaf atlas painter). */
export const hash = (x: number, y: number, s: number) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** How far along (m) a stem's bark pattern is read from, by its random: so no two stems show the same stretch of it.
 * The shader adds the same to v (glsl/bark.ts), and barkAttributes adds a parent's to its coordinates on a collar. */
export const stemShift = (rnd: number) => 3.7 * Math.floor(Math.fround(rnd) * 97);

/** The bark shader's per-vertex figures (see barkAttributes): the `bark` attribute alone. */
export const barkAttribute = (positions: ArrayLike<number>, uvs: ArrayLike<number>) => barkAttributes(positions, uvs).bark;

/**
 * The bark shader's per-vertex figures, worked out from a tube mesh as the generator builds it (rings of vertices
 * running u = 0..1 round, u = 1 repeating the first; v in metres along; a lone tip vertex after a stem's last ring).
 * `bark`, 4 a vertex: the ring's radius (m); the plant's thickest girth radius (m), which sets one pattern size for
 * every stem of the plant, so a limb's bark is the trunk's, not finer; a random number for the stem; and the stem's
 * girth radius (m), from which the shader takes a whole number of tile repeats round each stem, so the bark meets
 * itself at u = 0/1. Vertices that fit no ring take radius 0 (no relief).
 * `joint`, 4 a vertex, from the generator's joint array (geometry.ts): on a limb's collar, the parent's bark
 * coordinates there (u; v plus the parent's stemShift), the parent's girth radius and how much of the parent's bark the
 * point wears; zeros elsewhere. On the collar the ring radius is the limb's girth: the skirt's wide rows are not a
 * flare, and read at the limb's own scale.
 */
export function barkAttributes(positions: ArrayLike<number>, uvs: ArrayLike<number>, joint?: ArrayLike<number>): { bark: Float32Array; joint: Float32Array } {
  const n = uvs.length / 2, out = new Float32Array(n * 4), jo = new Float32Array(n * 4);
  // (each ring: first and last vertex, radius, sides, stem; lone vertices: radius 0 on the stem before)
  const rings: number[][] = [], stems: [number, number][][] = [];
  let i = 0, stem = -1, prevV = Infinity, prevSkirt = false;
  // (a tree's collar rows, flagged in the joint array, carry each vertex's own v (T-876): a row there is told by its u
  // alone, and the first of them starts its stem, the limb's rings after them going on with it)
  const skirt = (k: number) => !!joint && joint.length >= n * 4 && joint[k * 4 + 3] >= 1 && joint[k * 4 + 3] % 1 === 0.5;
  while (i < n) {
    if (uvs[i * 2] === 0) {
      const v = uvs[i * 2 + 1], sk = skirt(i);
      let e = i + 1;
      while (e < n && uvs[e * 2] !== 1 && uvs[e * 2] !== 0 && (sk || uvs[e * 2 + 1] === v)) e++;
      if (e < n && e - i >= 3 && uvs[e * 2] === 1 && (sk || uvs[e * 2 + 1] === v)) {
        let cx = 0, cy = 0, cz = 0, r = 0;
        const sides = e - i;
        for (let k = i; k < e; k++) { cx += positions[k * 3]; cy += positions[k * 3 + 1]; cz += positions[k * 3 + 2]; }
        cx /= sides; cy /= sides; cz /= sides;
        for (let k = i; k < e; k++) r += Math.hypot(positions[k * 3] - cx, positions[k * 3 + 1] - cy, positions[k * 3 + 2] - cz);
        // (a new stem where v starts again)
        if (stem < 0 || (sk ? !prevSkirt : !prevSkirt && v <= prevV)) { stem++; stems.push([]); }
        prevV = v; prevSkirt = sk;
        stems[stem].push([r / sides, v]);
        rings.push([i, e, r / sides, sides, stem]);
        i = e + 1;
        continue;
      }
    }
    rings.push([i, i, 0, 3, Math.max(0, stem)]);
    i++;
  }
  // The stem's girth for its cells round: its radius a quarter of the way along it, past a trunk's root flare
  // (measured at the flare, the bark would be squeezed thin as the trunk narrows above it).
  const girth = stems.map((rs) => { const end = rs[rs.length - 1]?.[1] ?? 0; return (rs.find((r) => r[1] >= end * 0.25) ?? rs[0])?.[0] ?? 0; });
  // (a tree limb (its collar's joint parent figure ends in a half, see geometry.ts in the core): its
  // girth so its cells round at its foot are as wide in metres as its parent's at the joint, as real bark keeps its
  // size from trunk to limb (Shigo, "A New Tree Biology", 1986); further out, as the limb thins, they grow finer with it)
  if (joint && joint.length >= n * 4) {
    const of = new Int32Array(n).fill(-1), done = new Set<number>(), stemAt = (k: number) => (k >= 0 && k < n ? of[k] : -1);
    for (const [a, e, , , st] of rings) for (let k = a; k <= e; k++) of[k] = st;
    for (let k = 0; k < n; k++) {
      const pj = joint[k * 4 + 3];
      if (pj < 1 || pj % 1 !== 0.5) continue;
      const st = stemAt(k), ps = stemAt(Math.floor(pj) - 1);
      if (st < 0 || ps < 0 || ps >= st || done.has(st)) continue;
      done.add(st);
      // (its first ring past the collar, and the parent's radius where the collar's edge meets it, by its v there)
      const own = rings.find((g) => g[4] === st && g[2] > 0 && g[1] > g[0] && !(joint[g[0] * 4 + 3] >= 1)), pv = joint[k * 4 + 1], pr = stems[ps];
      let rp = pr[0]?.[0] ?? 0;
      for (let j = 0; j + 1 < pr.length; j++) if (pv >= pr[j][1] && pv <= pr[j + 1][1]) { const t = (pv - pr[j][1]) / Math.max(pr[j + 1][1] - pr[j][1], 1e-9); rp = pr[j][0] + t * (pr[j + 1][0] - pr[j][0]); break; }
      if (own && rp > 0 && girth[ps] > 0) girth[st] = (own[2] * girth[ps]) / rp;
    }
  }
  const thick = Math.max(0, ...girth), stemOf = new Int32Array(n);
  for (const [a, e, r, , st] of rings) {
    const rnd = hash(st + 1, 7, 13);
    for (let k = a; k <= e; k++) { out.set([r, thick, rnd, girth[st] ?? 0], k * 4); stemOf[k] = st; }
  }
  if (joint && joint.length >= n * 4) for (let k = 0; k < n; k++) {
    const p = Math.floor(joint[k * 4 + 3]) - 1;
    // (parent −1: a surface root's own bark, marked for the shader's soil at the ground by a parent v of −1000; a
    // fluted foot's −1010)
    if (p === -2) jo[k * 4 + 1] = -1e3 - 10 * joint[k * 4];
    if (p < 0 || p >= n) continue;
    const ps = stemOf[p];
    out[k * 4] = out[k * 4 + 3];
    jo.set([joint[k * 4], joint[k * 4 + 1] + stemShift(hash(ps + 1, 7, 13)), girth[ps] ?? 0, joint[k * 4 + 2]], k * 4);
  }
  return { bark: out, joint: jo };
}

/**
 * The scanned bark packs (assets/bark/<type>/, made by scripts/bark-pack.mjs from CC0 Poly Haven scans; see
 * PROVENANCE.json): per type, the scan's tile size in metres (as photographed, at barkScale 0.4; the recipe's
 * barkScale scales it), its mean albedo (linear, for tinting it toward the recipe's colour), how deep its relief
 * is in metres at that size (`mean512`: the phone tier's and the GLB's color-512.jpg, made neutral and bright by
 * scripts/bark-pack.mjs so a GLB's base colour factor, which can only darken, can reach the recipe's colour), how much of its own saturation is kept before the tint, and how much coarser it grows
 * on thick stems (`grow`: the cell × 1 + grow × (girth − 0.12 m) / 0.25 m, at most 2.2; old trunks have coarser bark). Papery (birch) has no pack: no CC0 birch scan was to be had as single images, so birch
 * keeps the procedural bark.
 */
export const BARK_PACK: Partial<Record<BarkType, { metres: number; mean: [number, number, number]; mean512: [number, number, number]; depth: number; sat: number; grow?: number }>> = {
  furrowed: { metres: 1, mean: [0.1153, 0.0985, 0.068], mean512: [0.3211, 0.3209, 0.3137], depth: 0.045, sat: 0.85, grow: 0.8 },
  plated: { metres: 2, mean: [0.1321, 0.09, 0.0561], mean512: [0.3672, 0.3684, 0.3639], depth: 0.08, sat: 0.6, grow: 0.6 },
  stringy: { metres: 2.15, mean: [0.2327, 0.194, 0.1518], mean512: [0.3498, 0.3496, 0.3459], depth: 0.025, sat: 0.9 },
  smooth: { metres: 1.8, mean: [0.0852, 0.0652, 0.0377], mean512: [0.3522, 0.3558, 0.352], depth: 0.006, sat: 0.9 },
};

/** Whether a recipe's bark is beech's skin, drawn in code (T-885): smooth bark on a tree whose bole has `sinew` (a
 * smooth bole's own form: the beeches). Such a trunk wears the drawn skin in place of the smooth scan even when the
 * recipe asks for the pack: the scan (a hackberry's) is blurred sideways and too coarse at a metre, and carries its own
 * pale spots. Every other smooth-barked plant keeps the scan or the plain procedural bark as before. */
export const drawnSkin = (r: { kind?: string; structure?: unknown; surface?: { barkType?: unknown } }) =>
  r.kind === 'tree' && barkType(r.surface?.barkType) === 'smooth' && Number((r.structure as { sinew?: number } | undefined)?.sinew ?? 0) > 0;
/** How far a pale bark's finest twigs are drawn toward its deep tone (T-885, the shader's uTwigDk): 0 on a dark bark
 * (oak's twigs are its bark), 1 on a pale one (beech, birch, aspen), whose fine twigs are dark brown-grey in life and
 * read as pale wires against the leaves in the bark's own colour. */
export const twigDark = (colour: string) => { const m = Math.max(...linearRgb(colour, '#5b4636')), t = Math.min(1, Math.max(0, (m - 0.15) / 0.12)); return t * t * (3 - 2 * t); };

/** A bark pack as handed to createPlant: three.js textures or anything three can upload (images, bitmaps, canvases). */
export interface BarkTextures<T = unknown> {
  /** Albedo, sRGB. */
  color: T;
  /** Tangent-space normal map, OpenGL convention (+Y up the stem). */
  normal: T;
  /** Height in R, roughness in G, ambient occlusion in B (linear). */
  data: T;
}

/** The share of a scan's colour left after the shader darkens its cracks a little (the mean, over the packs' height
 * maps, of mix(0.7, 1, smoothstep(0.05, 0.5, h))), so the tint can make up for it. */
const SCAN_SHADE = 0.955;
const lum = (c: number[]) => 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
/** How coloured a linear colour is: (max - min) / max. */
const chroma = (c: number[]) => (Math.max(...c) - Math.min(...c)) / Math.max(1e-4, Math.max(...c));
/**
 * How a scan is worn so it lands on the recipe's bark colour, hue and brightness, and keeps its own detail: first its
 * saturation, scaled so its own colour is no more coloured than the recipe's (a near-grey beech takes the scan nearly
 * grey, its streaks of brown left out; a red redwood keeps all the scan's colour), then a tint per channel, the
 * recipe's colour over the scan's mean after that desaturation and the crack shading. Each pixel keeps its ratio to the
 * scan's mean, so the scan's light and dark, its ridges and its pores, stay as they were. `mean`: the pack's mean
 * colour as loaded (the 512 tier's or the GLB's may differ a little from the main one).
 */
export function scanFit(type: BarkType, colour: string, mean = BARK_PACK[type]?.mean ?? [0.1, 0.08, 0.06]) {
  const want = linearRgb(colour, '#5b4636'), g = lum(mean);
  const sat = Math.min(BARK_PACK[type]?.sat ?? 1, Math.max(0.12, chroma(want) / Math.max(0.05, chroma(mean))));
  const tint = mean.map((m, i) => Math.min(12, Math.max(0.02, want[i] / ((g + (m - g) * sat) * SCAN_SHADE)))) as [number, number, number];
  return { sat, tint };
}
/** The pack's tint alone (see scanFit). */
export const scanTint = (type: BarkType, colour: string) => scanFit(type, colour).tint;
/** The GLB's base colour factor for a pack: the recipe's colour over the 512 picture's mean, each channel at most 1
 * (glTF's limit; the 512 picture is bright enough that only a recipe paler than about #a0a0a0 meets it). */
export function packFactor(type: BarkType, colour: string): [number, number, number] {
  const want = linearRgb(colour, '#5b4636'), m = BARK_PACK[type]?.mean512 ?? [0.35, 0.35, 0.35];
  return want.map((w, i) => Math.round(Math.min(1, w / m[i]) * 1000) / 1000) as [number, number, number];
}
/** The brightest a bark's albedo may be (linear): the kind's cap, raised for a pale recipe so its ridge tops are not
 * clipped to a darker colour than the recipe asks for. */
export const barkCap = (type: BarkType, colour: string) => Math.min(0.85, Math.max(BARK_RELIEF[type].cap, 1.5 * Math.max(...linearRgb(colour, '#5b4636'))));
/** How a limb's collar joins its parent's bark (the shader's uBarkJoin, T-876c): x how far the relief decides which
 * bark a pixel wears (1 on deep, rough bark, where the higher relief wins and the two interlock; 0 on smooth or papery
 * bark, whose few marks would be cut into tears and chips, so there the two cross-fade softly instead), y the width of
 * that pick in relief (narrow on patchy bark, so each plate keeps a crisp edge), z how much of the colour cross-fades
 * over the whole band instead (rough bark: the two barks' tones meet gradually, not at the interlock's edge; none on
 * patchy bark, whose plates keep their own tones). x by the relief's depth for the kind and roughness, so it goes over
 * smoothly. */
export function barkJoin(type: BarkType, rough: number): [number, number, number] {
  const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  if (type === 'patchy') return [ss(0.1, 0.2, rough), 0.01, 0];
  const k = ss(0.02, 0.045, BARK_RELIEF[type].depth * (0.35 + 0.65 * rough));
  return [k, 0.07, 0.4 * k];
}
