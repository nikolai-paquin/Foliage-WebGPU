// The game near leaf form's leaf colours (T-952): what the runtime's lite leaf material (packages/three/src/game-leaf.ts,
// createLeafLiteMaterial, with the detailed leaf's season and occlusion code from glsl/leaf.ts) does per leaf, worked out
// once per vertex on the CPU, so a plain glTF material on the same atlas comes as near the studio's near crown as a
// vertex colour can carry it. colour.ts bakes for the detailed leaf material; this one follows the lite material, which
// the near level stands in for. Per vertex, in this order, as the shaders do it:
//   - the leaf's own hue and brightness from its random (the tint's fraction), its place along its branch (wind.y) and
//     its bough (wind.z), and the lite material's darker base (its vertex body, liteVertex);
//   - the crown's depth tone: cooler and less saturated toward the inside, the shaded underside of the crown more so
//     (vLiteD); the saturation step is worked on the leaf's own colour, the atlas's mean;
//   - the season: the turn hastened bough by bough and its hue picked mostly by the bough (Lee and Gould, "Why Leaves
//     Turn Red", American Scientist, 2002, as glsl/leaf.ts reads it), browning, spring freshness;
//   - the occlusion: the runtime keeps mix((0.5, 0.55, 0.62), 1, occ^1.5) of the sky's light and mix(0.7, 1, occ) of
//     the sun's; one vertex colour multiplies both, so the two are averaged.
// A vertex colour can only darken (glTF clamps COLOR_0 to 0..1). Where the wanted colour is brighter than the atlas
// allows (a gold autumn leaf over the grey season atlas), all three channels are scaled down together, which keeps
// the hue: clamping each channel on its own turned a gold leaf olive (T-952, the golden aspen).
// Written for this project; no code copied.
import type { MeshData, Recipe } from '@foliage/core';
import { linear, noise } from './colour';
import { BARK_RELIEF, barkColours, barkType } from '../../three/src/bark';

type RGB = [number, number, number];
const fract = (x: number) => x - Math.floor(x);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const lum = (c: RGB) => c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;

/** The lite material's colour gain (LITE_GAIN in @foliage/three's game-leaf.ts) and thinness (LITE_THIN). */
const LITE_GAIN = 1.0, LITE_THIN = 0.7;

/** Each leaf vertex's colour, linear RGB 0..1, 3 a vertex: what the lite material multiplies the atlas by. `atlasGrey`:
 * the season atlas's linear grey when the atlas is painted grey (the season's colours then travel here), else null
 * (the atlas in the leaf's own colour). `tint` (T-960): on a scanned leaf pack, the studio's pack tint (colour.ts
 * leafPackTint), which the lite material takes over from the detailed one as its colour; without it a dark-leaved oak
 * on the bright oak scan came out about twice as bright as the studio's near. */
export function liteLeafColours(recipe: Recipe, m: MeshData, atlasGrey: number | null, tint: RGB | null = null): Float32Array {
  const su = recipe.surface as unknown as Record<string, unknown>, fo = (recipe.foliage ?? {}) as unknown as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const variation = num(su.leafVariation, 0.35), lc = linear(su.leaf, '#4f7a32'), autumn = linear(su.autumn, '#c8641e');
  const woody = recipe.kind === 'tree' || recipe.kind === 'bush';
  const tip = linear(fo.newGrowthColour, '#b4cc48'), tipW = woody ? num(fo.newGrowth, 0) : 0;
  const n = m.positions.length / 3, out = new Float32Array(n * 3), T = m.tint, W = m.wind, O = m.occlusion, N = m.normals;
  for (let i = 0; i < n; i++) {
    const raw = T ? T[i] : 0, k = Math.floor(raw), t = raw - k;
    const sx = (k % 32) / 31, sy = (Math.floor(k / 32) % 32) / 31, sz = (Math.floor(k / 1024) % 32) / 31;
    const vTip = W[i * 4 + 1], clump = W[i * 4 + 2], occ = clamp01(O[i]), up = N[i * 3 + 1];
    // (liteVertex: the leaf's own factor)
    const shift = mix3([0.85, 0.95, 1.08], [1.15, 1.06, 0.72], t);
    const s0 = 1 + (fract(t * 7.31) - 0.5) * 0.6 * variation, v = fract(t * 3.17) - 0.5, w = fract(t * 13.1) - 0.5, cl = fract(clump * 7.77) - 0.5;
    const K: RGB = [0, 0, 0], base = [0.7, 0.82, 0.72], vv = [0.5, 0.4, 0.15], ww = [0.12, 0, -0.12], cc = [0.6, 0.5, 0.18];
    for (let c = 0; c < 3; c++) K[c] = mix(1, shift[c], variation) * s0 * base[c] * (1 + v * vv[c] + w * ww[c]) * (0.82 + 0.25 * vTip) * (1 + cl * 0.7 * cc[c]) * LITE_GAIN;
    const fwO = clamp01((occ - 0.3) / 0.7), fwOd = fwO * mix(0.5, 1, 0.5 + 0.5 * up);
    const D: RGB = [0.8 + 0.16 * fwOd ** 2.5, 0.83 + 0.13 * fwOd ** 2.5, 0.88 + 0.04 * fwOd ** 2.5], sat = 0.8 + 0.25 * fwOd;
    // (liteColour, on the leaf's own colour, which the atlas holds on average)
    let c: RGB = [lc[0] * K[0], lc[1] * K[1], lc[2] * K[2]];
    const l = lum(c);
    c = mix3([l, l, l], c, sat).map((x, j) => x * D[j]) as RGB;
    const turn = Math.min(1, sx * (2 + 1.5 * fract(clump * 5.13))), hue = clamp01(fract(clump * 3.7) * 1.3 - 0.15 + (fract(t * 3.7) - 0.5) * 0.25);
    c[2] *= 1 - 0.7 * smooth(0, 0.3, turn);
    const L = lum(c) * 6;
    c = mix3(c, mix3([0.55, 0.32, 0.015], autumn, Math.sqrt(hue) * smooth(0.2, 1, turn)).map((x) => x * L) as RGB, turn);
    c = mix3(c, [0.13 * L, 0.05 * L, 0.015 * L], sy);
    c = [c[0] * (1 + 0.5 * sz), c[1] * (1 + 0.25 * sz), c[2] * (1 - 0.3 * sz)];
    c = mix3(c, tip.map((x) => x * L * 0.5) as RGB, tipW * smooth(0.8, 1, vTip) * (1 - turn));
    // (leafOcclusionFragment's two terms, averaged)
    const o2 = occ ** 1.5, sun = mix(0.7, 1, occ), sky: RGB = [mix(0.5, 1, o2), mix(0.55, 1, o2), mix(0.62, 1, o2)];
    // (as a factor on the atlas: over the grey season atlas, or over the leaf's own colour)
    const f: RGB = [0, 0, 0];
    for (let j = 0; j < 3; j++) f[j] = (c[j] / (atlasGrey ?? Math.max(lc[j], 1e-4))) * 0.5 * (sky[j] + sun) * (tint ? tint[j] : 1);
    const top = Math.max(f[0], f[1], f[2], 1);
    for (let j = 0; j < 3; j++) out[i * 3 + j] = clamp01(f[j] / top);
  }
  return out;
}

/** KHR_materials_diffuse_transmission's values for the near leaves, from the lite material's light through the leaf
 * (liteLight in game-leaf.ts): the light from behind reaches the eye as `trans · open · through`, with trans =
 * mix(colour · 1.45, transColour, 0.3) · uTrans, open = ((occ − 0.3) / 0.7)² · LITE_THIN (about half on a crown's
 * leaves) and through up to 0.28 straight through. Against Lambert's reflected colour / π that is a ratio r of
 * transmitted to reflected light; the extension splits the diffuse light between the two, so its factor is
 * r / (1 + r). The colour is the transmitted colour (linear, held to 0..1). An approximation for engines that read the
 * extension; three.js r187 does not, and the runtime's numbers are in the material's extras too. */
export function liteTransmission(recipe: Recipe): { diffuseTransmissionFactor: number; diffuseTransmissionColorFactor: number[] } {
  const fo = (recipe.foliage ?? {}) as unknown as Record<string, unknown>;
  const uTrans = 1.25 - (typeof fo.thickness === 'number' ? fo.thickness : 0.25), lc = linear(recipe.surface.leaf, '#4f7a32'), tc = transColour(lc);
  const r = Math.PI * 0.28 * uTrans * LITE_THIN * 0.5, factor = Math.max(0, Math.min(0.5, r / (1 + r)));
  const col = [0, 1, 2].map((j) => mix(lc[j] * 1.45, tc[j], 0.3)), top = Math.max(...col, 1);
  return { diffuseTransmissionFactor: Math.round(factor * 1e4) / 1e4, diffuseTransmissionColorFactor: col.map((x) => Math.round(clamp01(x / top) * 1e4) / 1e4) };
}

/** @foliage/three's transColour: the leaf colour's hue nudged, a little more saturated, its lightness held under 0.3;
 * HSL on linear values, as three.js's Color works in its linear working space. */
function transColour(c: RGB): RGB {
  const [r, g, b] = c, max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d > 0) {
    s = l <= 0.5 ? d / (max + min) : d / (2 - max - min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  const H = Math.max(0.24, h - 0.008), S = Math.min(1, s * 1.05 + 0.04), Lt = Math.min(0.3, l * 1.3 + 0.03);
  const q = Lt < 0.5 ? Lt * (1 + S) : Lt + S - Lt * S, p = 2 * Lt - q;
  const hue = (t: number) => { t = fract(t); return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [hue(H + 1 / 3), hue(H), hue(H - 1 / 3)];
}

/** The near bark's vertex colours (T-952): the detailed bake's occlusion (colour.ts: mix(0.45, 1, occ)) and the
 * runtime bark's dark, fissured foot (@foliage/three glsl/bark.ts, uBarkFoot, T-866: on pale and papery bark the
 * rough crust where the trunk meets the ground, up to 0.27 of min(1.1 m, 4.5 trunk radii), its top edge broken by
 * noise), which the bark tile does not paint. As a factor on the tile: the crust's colour, the deep tone at 0.3, over
 * the tile's ridge colour. The detailed file keeps colour.ts's bake (its bytes unchanged); this is the near level's. */
export function liteBarkColours(recipe: Recipe, m: MeshData): Float32Array {
  const su = recipe.surface, foot = BARK_RELIEF[barkType(su.barkType)].foot;
  const R = Math.max(0.004, (recipe.structure as { trunkRadius?: number }).trunkRadius ?? 0.3), fH = Math.min(1.1, 4.5 * R);
  const t = barkColours(su.bark, su.barkDeep, su.barkAccent), crust = lum(t.deep) * 0.3 / Math.max(1e-3, lum(t.top));
  const n = m.positions.length / 3, out = new Float32Array(n * 3), P = m.positions, O = m.occlusion;
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], q = noise(x / R * 2, y / R * 0.6, z / R * 2);
    const fm = foot * smooth(-0.05, 0.05, 0.27 - y / fH + 0.35 * (q - 0.5));
    const o = (0.45 + 0.55 * clamp01(O[i])) * mix(1, crust, fm);
    out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = clamp01(o);
  }
  return out;
}
