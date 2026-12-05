// Snow in the exported file (T-931). In the studio a recipe's top-level `snow` is laid on by the materials alone
// (packages/three/src/glsl/snow.ts and the cover tests in materials.ts): snow holds where a surface faces the sky
// steeply enough, the threshold falling as the fall deepens, after Fearing, "Computer Modelling of Fallen Snow",
// SIGGRAPH 2000 (stability by inclination), its edge broken by value noise (Perlin, "An Image Synthesizer", SIGGRAPH
// 1985). Stone, wood, fungi and skins carry it in their baked vertex colours (colour.ts). Bark and leaves multiply a
// texture, which a vertex colour can only darken, so here their snowy triangles go in a second primitive over the same
// vertices (the glow's way, glow.ts), drawn with a snow material: white, matt, untextured on bark (the bark's normal map
// kept), and on leaves a whitened copy of the leaf atlas that keeps its alpha, since a card's outline lives there.
//
// A triangle is snow or not (a plain importer has no per-pixel blend), so each triangle's cover is worked out with the
// studio's own test at its centre (the same noise, at the same scales, from colour.ts), and then the most snowy
// triangles are taken, in order of cover, until their area is the studio's mean cover times the part's area: the file
// is as white as the studio's picture, on the same tops. Leaf cards are taken whole (a card's triangles together).
// Written for this project; no code copied.
import type { MeshData, Recipe } from '@foliage/core';
import { noise } from './colour';

/** Which studio test a part takes: bark's (materials.ts snowBark), a leaf card's (snowLeaf) or a blade's or petal's
 * (snowThin). */
export type SnowRule = 'bark' | 'leaf' | 'thin';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** The recipe's snow, 0..1 (0 when left out). */
export const snowAmount = (recipe: Recipe): number => clamp01(Number((recipe as unknown as { snow?: number }).snow ?? 0) || 0);

/** The rule a part's material takes, or null where snow is not split out (no snow; or stone, wood, fungi and skins,
 * whose baked colours carry it). `material` is the file's material kind (glb.ts materialOf). */
export function snowRule(snow: number, material: string, part: string): SnowRule | null {
  if (!(snow > 0)) return null;
  if (material === 'bark') return 'bark';
  if (material === 'blade' || material === 'petals') return 'thin';
  if (material === 'leaf') return part === 'blades' || part === 'petals' ? 'thin' : 'leaf';
  return null;
}

/** Snow's roughness (the studio's 0.85: fresh snow is close to a matte reflector; Warren, "Optical Properties of Snow",
 * Reviews of Geophysics, 1982). */
export const SNOW_ROUGHNESS = 0.85;

// (the stage's wind at rest blows along this angle across the ground (three's windState at t = 0); bark's windward
// side, -uWindDir, takes a dusting under a deep fall)
const WIND_ANGLE = 0.35 + 0.12 * Math.sin(1.7);
const WIND_X = Math.cos(WIND_ANGLE), WIND_Z = Math.sin(WIND_ANGLE);

// The studio's numbers (T-936), block by block, each in the order it appears in the studio's GLSL: fwSnowLay's colour
// line (three's glsl/snow.ts) and the cover tests snowLeaf, snowThin and snowBark (materials.ts). They are written once
// here and the code below reads them by name; test/t936-snow-rule.test.ts reads the numbers back out of the studio's
// source and fails when the two drift apart. fwSnow itself is checked by evaluating the studio's own text.
/** fwSnowLay's colour: the snow's base colour, its lift by the noise, and the thin edge's blue (thin) against the solid
 * cover's brightness (thick) across the cover's edge band. */
export const LAY = { base: [0.46, 0.49, 0.54], noise: [0.8, 0.35], thin: [0.7, 0.8, 1.0], thick: 1.12, band: [0.6, 1.0] };
/** Snow's colour, linear: a high, faintly blue white, as fresh snow's visible albedo is (Warren, "Optical Properties of
 * Snow", Reviews of Geophysics, 1982: above 0.9 at blue-green wavelengths, a little lower toward red), held to about
 * 0.8 so a sunlit top keeps its shading under an engine's tone mapping. The studio holds its snow lower, at (0.46,
 * 0.49, 0.54), because its stage's exposure lifts it; a plain importer has no such exposure, and there that colour
 * reads as grey (Blender, T-931). A snow triangle is solid cover, so it takes the brightening the studio gives solid
 * snow (LAY.thick, T-934; about 0.83, 0.87, 0.94). */
export const SNOW_COLOUR = [0.74, 0.78, 0.84].map((v) => v * LAY.thick);
/** snowLeaf: the laden band (k), the amplitude 0.9 + 0.1 k, the laden lift, the weights of the card's face, its shading
 * normal, the crown's facing (plain and signed-squared), how open the leaf is, the bias, the two noise scales. */
export const LEAF = { k: [0.6, 1.0], amp: [0.9, 0.1], lift: 0.35, face: 0.65, normal: 0.2, crown: [0.3, 0.4], open: 0.3, bias: 0.1, noise: [3, 0.6, 11, 0.4] };
/** snowThin: the amplitude, the face's weight, the tip's, the bias, the noise scale. */
export const THIN = { amp: 0.5, face: 0.75, tip: 0.3, bias: 0.25, noise: 9 };
/** snowBark: the noise, the furrows' relief term (0.35 uSnow (0.5 - h)), the windward dusting's amplitude, its onset
 * with the fall, its edge, and its weights of facing and noise. The relief term is not applied per triangle: a
 * triangle spans many furrows, and at the relief's mean height (0.5) the term is 0. */
export const BARK = { noise: [6, 0.6, 21, 0.4], relief: [0.35, 0.5], wind: 0.8, windOn: [0.5, 1.0], windEdge: [0.55, 0.85], windFace: 0.6, windNoise: 0.6 };
/** A deciduous crown in winter (materials.ts, T-934): above this season its leaves' snow is scaled by this, its few
 * clinging dead leaves taking little, the limbs carrying it. */
export const WINTER = { season: 0.8, leaf: 0.12 };

/** The studio's fwSnow (three's glsl/snow.ts): cover 0..1 of a surface whose up-facing is `up` with noise `n` under a
 * fall of `snow`. Above 0.6 the fall is laden: the threshold drops a further 0.25 and the noise breaks the edge half
 * as much, so the tops of boughs are solidly white. */
export function fwSnow(up: number, n: number, snow: number): number {
  const k = smooth(0.6, 1.0, snow), t = 0.92 + (0.42 - 0.92) * snow - 0.25 * k;
  return smooth(t - 0.08, t + 0.12, up + 0.8 * (1.0 - 0.5 * k) * (n - 0.5)) * smooth(0.0, 0.3, snow);
}

/** fwSnowLay's colour (linear RGB) for cover `s` and noise `n`: thin snow darker and bluer, solid snow brighter. */
export function layColour(s: number, n: number): [number, number, number] {
  const b = smooth(LAY.band[0], LAY.band[1], s), f = LAY.noise[0] + LAY.noise[1] * n;
  return [0, 1, 2].map((i) => LAY.base[i] * f * (LAY.thin[i] + (LAY.thick - LAY.thin[i]) * b)) as [number, number, number];
}

/** The snow amount a part's cover test is run with: a deciduous crown in winter (season above WINTER.season, foliage
 * not evergreen) has its leaves' snow scaled by WINTER.leaf, as the studio's leaf material scales its uSnow. */
export function partSnow(recipe: Recipe, rule: SnowRule, snow: number): number {
  const r = recipe as unknown as { season?: number; foliage?: { evergreen?: boolean } };
  return rule === 'leaf' && !r.foliage?.evergreen && (r.season ?? 0) > WINTER.season ? snow * WINTER.leaf : snow;
}

/** Each triangle's cover, 0..1, by the studio's test for its rule, at the triangle's centre. Bark: the mean of its
 * corners' normals (the shading normal; the furrows' filling averages out over a triangle). Cards and blades: the side
 * seen from above, as the studio finds a card's face from its screen derivatives, and its shading normal turned to that
 * side as three.js turns it on a back face. `snow`: the amount for this part (partSnow). */
export function snowCover(m: MeshData, rule: SnowRule, snow: number, score?: Float32Array): Float32Array {
  const P = m.positions, N = m.normals, I = m.indices, O = m.occlusion, UV = m.uvs, tris = I.length / 3, out = new Float32Array(tris);
  const wind = BARK.wind * smooth(BARK.windOn[0], BARK.windOn[1], snow), k = smooth(LEAF.k[0], LEAF.k[1], snow);
  // (`score`, if given, takes each triangle's test argument before the cover's clamp: under a laden fall most of a
  // conifer's cards are fully covered, and this still orders them, the most sky-facing first)
  let q = 0;
  const fw = (up: number, n: number) => { if (score) score[q] = up + n; return fwSnow(up, n, snow); };
  for (q = 0; q < tris; q++) {
    const a = I[q * 3], b = I[q * 3 + 1], c = I[q * 3 + 2];
    const x = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, y = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3, z = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
    let nx = N[a * 3] + N[b * 3] + N[c * 3], ny = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], nz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    if (rule === 'bark') {
      // (materials.ts snowBark: n from the moss noise at 6 and 21 per metre, the windward dusting at a deep fall)
      const [s1, w1, s2, w2] = BARK.noise, n = noise(x * s1, y * s1, z * s1) * w1 + noise(x * s2, y * s2, z * s2) * w2;
      out[q] = Math.max(fw(ny, n), wind * smooth(BARK.windEdge[0], BARK.windEdge[1], BARK.windFace * (nx * WIND_X + nz * WIND_Z) * -1 + BARK.windNoise * n));
      continue;
    }
    // (the face's own normal, from its winding)
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx, fl = Math.hypot(fx, fy, fz) || 1;
    const gy = Math.abs(fy) / fl, side = fy >= 0 ? 1 : -1;
    if (rule === 'leaf') {
      // (materials.ts snowLeaf: the card's face, its shading normal on the side seen, the crown's facing (the
      // unturned shading normal, up on the crown's top, down beneath) and how open the leaf is (fwOut, occlusion))
      const occ = (O[a] + O[b] + O[c]) / 3, open = clamp01((occ - 0.3) / 0.7);
      const [s1, w1, s2, w2] = LEAF.noise, n = noise(x * s1, y * s1, z * s1) * w1 + noise(x * s2, y * s2, z * s2) * w2;
      out[q] = (LEAF.amp[0] + LEAF.amp[1] * k) * fw(LEAF.lift * k + LEAF.face * gy + LEAF.normal * side * ny + LEAF.crown[0] * ny + LEAF.crown[1] * ny * Math.abs(ny) + LEAF.open * open - LEAF.bias, n);
    } else {
      // (materials.ts snowThin: a dusting on the flat, sky-facing faces, more toward the tips (v, base to tip))
      const v = clamp01((UV[a * 2 + 1] + UV[b * 2 + 1] + UV[c * 2 + 1]) / 3);
      out[q] = THIN.amp * fw(THIN.face * gy + THIN.tip * v - THIN.bias, noise(x * THIN.noise, y * THIN.noise, z * THIN.noise));
    }
  }
  return out;
}

/** Leaf snow's calibration (T-936): the share of the rule's mean cover (by area) that leaf cards take. A card is taken
 * whole, white over its whole area, where the studio whitens per pixel only the upper part of what a card shows, and
 * the rule's mean counts cards hidden inside the crown; so taking the full mean drew a conifer far whiter than its
 * studio picture (snowy-pine: 87% of its pixels snow against the studio's 34%). This factor was set by measuring the
 * share of the plant's pixels that are snow in the studio's museum view and in a Blender render of the export from
 * the same side (snowy-spruce, -pine, -juniper, -oak, -grass-tuft; T-936 report). */
export const LEAF_SNOW_SHARE = 0.11;
/** The same for grass blades and petals (rule 'thin'), taken triangle by triangle: the studio lays its dusting at half
 * strength (THIN.amp), a tint rather than white, where a taken triangle is white (snowy-grass-tuft, T-936). */
export const THIN_SNOW_SHARE = 0.6;
/** The same for bark (rule 'bark'): a taken triangle is white across, where the studio fills the furrows first and
 * leaves the ridges showing (snowy-oak's limbs, T-936). */
export const BARK_SNOW_SHARE = 0.45;

/** A leaf card's triangles are taken together: triangles joined through shared corners, up to this many, are one
 * card; a larger piece (a frond, a blade's strip) is taken triangle by triangle. */
const CARD_TRIANGLES = 8;

/** The part's triangles split into the snow's (the most covered, up to the studio's mean cover by area) and the rest,
 * each list in the part's own order. */
export function splitSnow(m: MeshData, rule: SnowRule, snow: number): { snow: Uint32Array; rest: Uint32Array } {
  const I = m.indices, P = m.positions, tris = I.length / 3, score = new Float32Array(tris), cover = snowCover(m, rule, snow, score), area = new Float64Array(tris);
  let want = 0;
  for (let k = 0; k < tris; k++) {
    const a = I[k * 3] * 3, b = I[k * 3 + 1] * 3, c = I[k * 3 + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    area[k] = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    want += cover[k] * area[k];
  }
  want *= rule === 'leaf' ? LEAF_SNOW_SHARE : rule === 'thin' ? THIN_SNOW_SHARE : BARK_SNOW_SHARE;
  // (the units taken whole: cards for leaves (joined through their corners, union-find), single triangles otherwise)
  const unitOf = new Int32Array(tris);
  for (let k = 0; k < tris; k++) unitOf[k] = k;
  if (rule === 'leaf') {
    const parent = new Int32Array(m.positions.length / 3).map((_, i) => i);
    const find = (i: number) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let k = 0; k < tris; k++) for (let j = 1; j < 3; j++) { const r = find(I[k * 3]), s = find(I[k * 3 + j]); if (r !== s) parent[Math.max(r, s)] = Math.min(r, s); }
    const size = new Map<number, number>(), first = new Map<number, number>();
    for (let k = 0; k < tris; k++) { const r = find(I[k * 3]); size.set(r, (size.get(r) ?? 0) + 1); if (!first.has(r)) first.set(r, k); }
    for (let k = 0; k < tris; k++) { const r = find(I[k * 3]); if (size.get(r)! <= CARD_TRIANGLES) unitOf[k] = first.get(r)!; }
  }
  const unitArea = new Float64Array(tris), unitCover = new Float64Array(tris), unitScore = new Float64Array(tris);
  for (let k = 0; k < tris; k++) { unitArea[unitOf[k]] += area[k]; unitCover[unitOf[k]] += cover[k] * area[k]; unitScore[unitOf[k]] += score[k] * area[k]; }
  const units: number[] = [];
  for (let k = 0; k < tris; k++) if (unitOf[k] === k && unitCover[k] > 0) units.push(k);
  // (leaf cards in order of cover, ties (the many fully covered under a laden fall) by their test's argument (T-936))
  units.sort((p, q) => unitCover[q] / (unitArea[q] || 1) - unitCover[p] / (unitArea[p] || 1) || (rule === 'leaf' ? unitScore[q] / (unitArea[q] || 1) - unitScore[p] / (unitArea[p] || 1) : 0) || p - q);
  // (each unit is taken while taking it brings the white area nearer the studio's)
  const taken = new Uint8Array(tris);
  let got = 0;
  for (const u of units) {
    if (got + unitArea[u] / 2 > want) break;
    taken[u] = 1;
    got += unitArea[u];
  }
  const s: number[] = [], rest: number[] = [];
  for (let k = 0; k < tris; k++) (taken[unitOf[k]] ? s : rest).push(I[k * 3], I[k * 3 + 1], I[k * 3 + 2]);
  return { snow: Uint32Array.from(s), rest: Uint32Array.from(rest) };
}

/** The whitened leaf atlas, as an 8-bit palette picture at half the atlas's size across: every texel white, its alpha
 * the most of the four atlas texels it covers (entry k of the palette is white at alpha k), so the snow card is cut at
 * the leaf material's alphaCutoff along the leaf's outline grown by under a texel, and a needle one texel wide is not
 * lost under the cut. Half size, as the leaf normal map is stored smaller: a quarter of the bytes (about 6 to 14 KB
 * against 24 to 44 at full size), and the snow's white shows no detail of its own. Its colour is the material's factor
 * (SNOW_COLOUR). `k`: texels of the atlas across one of the picture's (2; 4 where a file must shed bytes, glb.ts). */
export function snowAtlas(alpha: Uint8Array, width: number, height: number, k = 2): { indices: Uint8Array; palette: Uint8Array; width: number; height: number } {
  const palette = new Uint8Array(256 * 4);
  for (let k = 0; k < 256; k++) palette.set([255, 255, 255, k], k * 4);
  const w = Math.max(1, Math.floor(width / k)), h = Math.max(1, Math.floor(height / k)), indices = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) a = Math.max(a, alpha[Math.min(height - 1, y * k + dy) * width + Math.min(width - 1, x * k + dx)]);
    indices[y * w + x] = a;
  }
  return { indices, palette, width: w, height: h };
}

/** The alpha of an RGBA picture (4 bytes a texel). */
export const alphaOf = (rgba: Uint8Array) => rgba.filter((_, i) => i % 4 === 3);

/** The alpha of a scanned leaf pack's colour picture (an 8-bit palette PNG with a tRNS chunk, as scripts/leaf-pack.mjs
 * writes them; W3C, "Portable Network Graphics (PNG) Specification", 2nd ed., 2003: chunks, zlib data, the five row
 * filters), or null for any other kind of PNG or a JPEG. Inflated by the platform's DecompressionStream. */
export async function packAlpha(png: Uint8Array): Promise<{ alpha: Uint8Array; width: number; height: number } | null> {
  if (png[0] !== 0x89 || png[1] !== 0x50 || typeof DecompressionStream === 'undefined') return null;
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8, width = 0, height = 0, ok = false, trns = new Uint8Array(0);
  const idat: Uint8Array[] = [];
  while (p + 8 <= png.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]), d = png.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { width = dv.getUint32(p + 8); height = dv.getUint32(p + 12); ok = d[8] === 8 && d[9] === 3 && d[12] === 0; }
    else if (type === 'tRNS') trns = d.slice();
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!ok || !width || !height) return null;
  const raw = new Uint8Array(await new Response(new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  if (raw.length < height * (width + 1)) return null;
  // (the rows unfiltered, one byte a texel)
  const idx = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (width + 1)], row = raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)), o = y * width;
    for (let x = 0; x < width; x++) {
      const a = x ? idx[o + x - 1] : 0, b = y ? idx[o - width + x] : 0, c = x && y ? idx[o - width + x - 1] : 0;
      let pred = 0;
      if (f === 1) pred = a; else if (f === 2) pred = b; else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      idx[o + x] = (row[x] + pred) & 255;
    }
  }
  const alpha = Uint8Array.from(idx, (i) => (i < trns.length ? trns[i] : 255));
  return { alpha, width, height };
}
