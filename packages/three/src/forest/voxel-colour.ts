// A species' near look for the voxel far level (T-1129): the mean colours its near trees are drawn with, so the far
// cells can be recoloured to match them (voxel-pack.ts recolour). Three side, as the painted leaf atlas lives here.
//
//  - Leaves: the mean linear colour of the leaf atlas's colour texture (leafTextures) over its opaque texels (alpha
//    over a half): what a crown of the cluster material (forest/material.ts) shows on average, as that material takes
//    the atlas texel times a per-leaf factor whose mean is 1.
//  - Bark: the cluster material's bark, the deep colour mixed toward the bark colour by 0.3 + 0.7 · furrow, the furrow
//    a smoothstep of a sine round the trunk; its mean over a turn is worked out here by summing the same expression
//    over the phase (the furrow's other terms only move the phase).
//  - Blossom (T-1129, second round): a flowering tree paints a share of its single-leaf atlas cells as flower spurs
//    (atlas.ts: cell (cx, cy) of the 2 × 2 single block blooms when (cy · 2 + cx + 0.5) / 4 < foliage.blossom). Those
//    cells give the blossom's own mean and the other single cells the leaf mean (a twig cluster cell mixes both, so a
//    flowering tree's cluster cells are not read), so the far cells' petal part (core's petalShare) takes the painted
//    flower colour and the leaves are not tinted by it. A tree whose every single cell flowers keeps core's flat leaf.
//  - Transmission: the colour light takes on through a leaf, by the cluster material's own rule (material.ts
//    transColour: the leaf's hue, a little more saturated, its lightness raised and capped).
//  - The leaf colour's terms (T-1148): the cluster material does not draw the atlas texel as it is. Its leafColour
//    (material.ts) multiplies it by per-leaf factors of the tint (the hue shift by the recipe's variation, the value
//    spread), a common darkening (0.7, 0.82, 0.72), the tip weight, and pales the leaves seen from behind toward the
//    underside colour. Before T-1148 the far cells took the bare atlas mean, so a voxel crown came out lighter and
//    yellower than the cluster crown it replaced (a step of 6.5 to 10 of 255 at the hand-over). The factors that do
//    not depend on where the leaf sits are averaged here over the tint (uniform 0..1 over a species' leaves) and
//    folded into the leaf mean; the term of the crown's depth (duller, bluer inside) depends on the cell's occlusion
//    and facing, which the cell has, so voxel.ts works it per cell by the same formula.
// All in linear colour, as the voxels' colour volume is read (sRGB texture, so linear in the shader).
import { Color, type Texture } from 'three';

/** What voxelLook reads: the cluster forest's SpeciesLook has these fields. */
export interface VoxelLookSource {
  /** The leaf atlas's colour and normal textures (leafTextures), or null for a plant without leaves. */
  atlas: readonly [Texture, Texture] | readonly Texture[] | null;
  /** Bark and furrow colours, sRGB hex. */
  bark: string; barkDeep: string;
  /** The recipe's leaf colour (sRGB hex), for the transmission colour; default a mid green, as the cluster material. */
  leaf?: string;
  /** recipe foliage.blossom (0..1): which single atlas cells are flowers. */
  blossom?: number;
  /** The leaf look's fields the cluster material reads (SpeciesLook): surface.leafVariation (default 0.35),
   * foliage.underside (sRGB hex; none: the top paled), needles (one colour both faces). */
  variation?: number; underside?: string; needles?: boolean;
  /** Fold the cluster material's leaf terms into the leaf mean (default true; false: the bare atlas mean, as before
   * T-1148, for comparing). */
  match?: boolean;
}

/** The share of a crown's leaf pixels seen from the back (their underside colour), for the leaf mean; measured on the
 * hand-over row (r12-forest-report) rather than known: a crown's leaves face up and out, the eye looks across. */
export const UNDERSIDE_SHARE = 0.5;
/** The mean tip weight of a leaf (the record's wind y, 0..2), for the cluster material's 0.82 + 0.25 x tip factor. */
export const MEAN_TIP = 0.5;

/** The mean over a species' leaves of the cluster material's per-leaf colour factors (material.ts leafColour, the same
 * expressions: the tint's hue shift and value spread, the common darkening, the tip weight), per channel. The tint is
 * taken as uniform over 0..1, sampled at 1024 even steps; the clump's factor has mean 1 and is left out. */
export function leafTermMean(variation = 0.35): number[] {
  const v = variation, fr = (x: number) => x - Math.floor(x), out = [0, 0, 0], N = 1024;
  const c0 = [0.85, 0.95, 1.08], c1 = [1.15, 1.06, 0.72], dark = [0.7, 0.82, 0.72], vs = [0.5, 0.4, 0.15], hs = [0.12, 0, -0.12];
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) / N;
    for (let k = 0; k < 3; k++) {
      const hue = 1 + (c0[k] + (c1[k] - c0[k]) * t - 1) * v;
      const val = 1 + (fr(t * 7.31) - 0.5) * 0.6 * v;
      const spread = 1 + (fr(t * 3.17) - 0.5) * vs[k] + (fr(t * 13.1) - 0.5) * hs[k];
      out[k] += hue * val * dark[k] * spread * (0.82 + 0.25 * MEAN_TIP);
    }
  }
  return out.map((x) => x / N);
}

/** The leaf mean with the cluster material's underside mixed in (material.ts withUnderside: the recipe's underside
 * colour carrying the top's lightness, or the top paled; 1.12 brighter), at UNDERSIDE_SHARE of the pixels. */
function withUnderside(c: number[], src: VoxelLookSource): number[] {
  if (src.needles) return c;
  const lum = 0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2];
  const U = src.underside && /^#[0-9a-f]{6}$/i.test(src.underside) ? hex(src.underside) : null;
  const under = U
    ? U.map((u) => ((u * lum) / Math.max(1e-3, 0.3 * U[0] + 0.6 * U[1] + 0.1 * U[2]) * 0.5 + u * 0.5) * 1.12)
    : c.map((x) => (x * 0.7 + lum * 0.3) * 1.12);
  return c.map((x, k) => x + (under[k] - x) * UNDERSIDE_SHARE);
}

/** The colour light takes on through a leaf (linear), by the cluster material's rule (material.ts transColour). */
export function transOf(leaf = '#4a6b2a'): number[] {
  const hsl = new Color(/^#[0-9a-f]{6}$/i.test(leaf) ? leaf : '#4a6b2a').getHSL({ h: 0, s: 0, l: 0 });
  const c = new Color().setHSL(Math.max(0.24, hsl.h - 0.008), Math.min(1, hsl.s * 1.05 + 0.04), Math.min(0.3, hsl.l * 1.3 + 0.03));
  return [c.r, c.g, c.b];
}

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hex = (h: string) => [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The mean leaf and bark colours (linear) of a species as its near trees are drawn. */
export function voxelLook(src: VoxelLookSource): { leaf: number[]; bark: number[]; petal?: number[]; trans: number[] } {
  // (the bark's mean mix: furrow = smoothstep(0.2, 0.9, 0.5 + 0.5 sin phase), over 256 phases)
  let f = 0;
  for (let i = 0; i < 256; i++) f += smooth(0.2, 0.9, 0.5 + 0.5 * Math.sin((i / 256) * Math.PI * 2));
  const mixA = 0.3 + 0.7 * (f / 256), a = hex(/^#[0-9a-f]{6}$/i.test(src.bark) ? src.bark : '#5b4636'), b = hex(/^#[0-9a-f]{6}$/i.test(src.barkDeep) ? src.barkDeep : '#2a211b');
  const bark = [0, 1, 2].map((k) => b[k] + (a[k] - b[k]) * mixA);
  const img = (src.atlas?.[0] as { image?: { data?: ArrayLike<number>; width?: number } } | undefined)?.image;
  const px = img?.data, size = img?.width ?? Math.round(Math.sqrt((px?.length ?? 0) / 4)), bl = src.blossom ?? 0;
  let leaf = [0.06, 0.12, 0.03], petal: number[] | undefined;
  if (px && px.length >= 4 && size > 0) {
    // (every texel when small, else a regular sample of about a million: the mean is all that is wanted)
    const n = px.length / 4, step = Math.max(1, Math.floor(n / 1048576));
    const s = [0, 0, 0], p = [0, 0, 0];
    let w = 0, wp = 0;
    for (let i = 0; i < n; i += step) {
      const o = i * 4;
      if (px[o + 3] < 128) continue;
      // (the texel's atlas cell, 4 × 4, and whether it is a blossom cell)
      const cx = Math.floor(((i % size) * 4) / size), cy = Math.floor((Math.floor(i / size) * 4) / size);
      // (with blossom, only the single cells are read: a twig cluster cell mixes leaves and flowers, which core
      // splits by the blossom share, so its texels would count the flowers twice)
      if (bl > 0 && (cx >= 2 || cy >= 2)) continue;
      const bloom = cx < 2 && cy < 2 && (cy * 2 + cx + 0.5) / 4 < bl;
      const t = bloom ? p : s;
      t[0] += lin(px[o] / 255); t[1] += lin(px[o + 1] / 255); t[2] += lin(px[o + 2] / 255);
      if (bloom) wp++; else w++;
    }
    if (w) {
      leaf = s.map((x) => x / w);
      if (src.match !== false) { const f = leafTermMean(src.variation); leaf = withUnderside(leaf.map((x, k) => x * f[k]), src); }
    }
    else if (bl > 0) leaf = [];
    if (wp) { petal = p.map((x) => x / wp); if (src.match !== false) { const f = leafTermMean(src.variation); petal = petal.map((x, k) => x * f[k]); } }
  }
  // (no leaf texels read: the flat leaf colour stays, as recolour does with no tone)
  return { leaf, bark, petal, trans: transOf(src.leaf) };
}
