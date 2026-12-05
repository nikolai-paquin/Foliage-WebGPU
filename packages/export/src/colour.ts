// Baked vertex colours: what the studio's procedural shaders paint (packages/three: solid.ts for stone, wood and
// mushrooms, skin.ts for cacti and bamboo, glsl/grass.ts for blades and petals, glsl/leaf.ts for the per-leaf tint and
// the season), worked out once per vertex on the CPU so a glTF file, which cannot carry a shader, keeps the colours.
// Each surface's tint code is read as the shaders read it and resolved to a real colour; the generator's `occlusion`
// is multiplied in (as the studio's occlusionFragment dims direct light by mix(0.45, 1, occlusion)), so crowns and
// crevices keep their depth in any viewer. Everything is linear RGB 0..1, as glTF's COLOR_0 is.
//
// Only what a vertex can hold survives: per-pixel detail finer than the mesh (end-grain rings, fibres, grit, pits,
// cracks, gill lines, the parallax of bark) is left out; broad tones, moss patches, strata, per-stone colour, cap,
// stem and gill colours, spines, tip flushes, petal centres and the season's colours are kept.
//
// The noise is value noise on the integer lattice, smoothly interpolated, and its fractal sum (Perlin, "An Image
// Synthesizer", SIGGRAPH 1985), with the same hash and octaves as the studio's grit chunk so patches fall in the same
// places. Written for this project; no code copied.
import { mossAmount, type MeshData, type Recipe } from '@foliage/core';
import { fwSnow, layColour } from './snow';

type RGB = [number, number, number];
const fract = (x: number) => x - Math.floor(x);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: RGB, b: RGB, t: number): RGB => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const mul = (a: RGB, b: RGB | number): RGB => typeof b === 'number' ? [a[0] * b, a[1] * b, a[2] * b] : [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const lum = (c: RGB, w: RGB = [0.3, 0.6, 0.1]) => c[0] * w[0] + c[1] * w[1] + c[2] * w[2];

/** '#rrggbb' (sRGB) as linear RGB. */
export function linear(hex: unknown, fallback: string): RGB {
  const h = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback, v = parseInt(h.slice(1), 16);
  const l = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return [l((v >> 16) & 255), l((v >> 8) & 255), l(v & 255)];
}

function hash(x: number, y: number, z: number) {
  let a = fract(x * 0.3183099 + 0.1) * 17, b = fract(y * 0.3183099 + 0.1) * 17, c = fract(z * 0.3183099 + 0.1) * 17;
  return fract(a * b * c * (a + b + c));
}
/** Value noise 0..1 at a point. */
export function noise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const h = (dx: number, dy: number, dz: number) => hash(ix + dx, iy + dy, iz + dz);
  return mix(mix(mix(h(0, 0, 0), h(1, 0, 0), fx), mix(h(0, 1, 0), h(1, 1, 0), fx), fy), mix(mix(h(0, 0, 1), h(1, 0, 1), fx), mix(h(0, 1, 1), h(1, 1, 1), fx), fy), fz);
}
/** The studio's fwFbm (glsl/grit.ts): four octaves of `noise`, x2.03 apart. */
export const fbm = (x: number, y: number, z: number) => { let s = 0, a = 0.5; for (let i = 0; i < 4; i++) { s += a * noise(x, y, z); x = x * 2.03 + 7.1; y = y * 2.03 + 7.1; z = z * 2.03 + 7.1; a *= 0.5; } return s / 0.9375; };

// T-1004: stone at a vertex, band-limited. A vertex can only carry a pattern whose period is at least two vertex
// spacings; a finer term sampled at the vertices comes out as aliased blotches at the wrong size and, through the
// thresholds after it, the wrong mean. So each term of the studio's stone is faded to its mean as its frequency nears
// the mesh's limit, as the studio's own shaders fade theirs by the pixel's footprint ("clamping": Norton, Rockwood and
// Skolmoski, "Clamping: A Method of Antialiasing Textured Surfaces by Bandwidth Limiting in Object Space", SIGGRAPH
// 1982), and the contrast the faded terms carried is put back as one grain at the finest scale the mesh holds (a value
// noise of period two vertex spacings), so the stone keeps its speckle's strength, if not its size.
/** How much of a term of `f` cycles a metre a mesh of vertex spacing `h` metres keeps: all of it below a quarter of
 * the mesh's limit frequency, none from half of it. */
const keep = (f: number, h: number) => 1 - smooth(0.25, 0.5, f * h);
/** fbm with each octave (base `f` cycles a metre, x2.03 an octave) faded to its mean by `keep`; `lost`, the standard
 * deviation the faded octaves carried, is left in fbmLost for a threshold on the sum to be widened by. */
let fbmLost = 0;
const fbmKept = (x: number, y: number, z: number, f: number, h: number) => {
  let s = 0, a = 0.5, v = 0;
  for (let i = 0; i < 4; i++) { const k = keep(f, h); s += a * mix(0.5, noise(x, y, z), k); v += (a * (1 - k) * NOISE_SD) ** 2; x = x * 2.03 + 7.1; y = y * 2.03 + 7.1; z = z * 2.03 + 7.1; a *= 0.5; f *= 2.03; }
  fbmLost = Math.sqrt(v) / 0.9375;
  return s / 0.9375;
};
/** A smooth step on a value of which a part, of standard deviation `sd`, was faded to its mean: the step widened by
 * 1.7 sd each side, about the expected value of the step over what was lost (the filtered step of Apodaca and Gritz,
 * "Advanced RenderMan", 1999, ch. 11, with the filter's width the lost spread). */
const smoothLost = (a: number, b: number, x: number, sd: number) => smooth(a - 1.7 * sd, b + 1.7 * sd, x);
/** A mesh's mean edge length, metres (its vertex spacing). */
export function spacing(m: Pick<MeshData, 'positions' | 'indices'>): number {
  const P = m.positions, I = m.indices;
  let s = 0, n = 0;
  for (let t = 0; t + 2 < I.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = I[t + k] * 3, b = I[t + (k + 1) % 3] * 3;
    s += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); n++;
  }
  return n ? s / n : 0.02;
}
// (the standard deviation of interpolated value noise, measured: the grain below is scaled by it to a wanted one)
const NOISE_SD = 0.176;
/** The studio's stone packs (three's ROCK_PACK, solid.ts, and the pictures in assets/rock/): each scan's mean linear
 * colour; the mean of mix(0.6, 1, data.b), the scan's cavity shade the studio multiplies in; and the scan's contrast
 * (relative standard deviation of linear luminance) over boxes of 0.5, 1, 2, 4 and 8 cm, measured from color-512.jpg
 * on 2026-11-30 (T-1004). Mirrored here, as @foliage/export does not import three. */
const SCAN: Record<string, { mean: RGB; cavity: number; sd: number[] }> = {
  granite: { mean: [0.395, 0.338, 0.27], cavity: 0.972, sd: [0.251, 0.23, 0.197, 0.167, 0.126] },
  slate: { mean: [0.23, 0.145, 0.083], cavity: 0.966, sd: [0.241, 0.226, 0.195, 0.168, 0.131] },
  mossy: { mean: [0.163, 0.158, 0.102], cavity: 0.94, sd: [0.4, 0.34, 0.287, 0.21, 0.144] },
};
/** A pack's contrast over boxes of `cm` centimetres, read off its table (log-spaced from 0.5 cm). */
const scanSd = (sd: number[], cm: number) => { const t = Math.min(4, Math.max(0, Math.log2(cm / 0.5))), i = Math.min(3, Math.floor(t)); return mix(sd[i], sd[i + 1], t - i); };

/** How the studio's lighting dims a point by its occlusion, as one factor (direct light: mix(0.45, 1, occ)). */
const occTerm = (o: number) => 0.45 + 0.55 * clamp01(o);
/** The studio's dulling of deep, shaded surfaces toward a warm grey (solid.ts and skin.ts, last lines). */
const dull = (c: RGB, o: number, k: number): RGB => mix3(c, mul([1.04, 1, 0.9], lum(c, [0.3, 0.55, 0.15])), k * (1 - smooth(0.3, 0.9, o)));

/** Which colour recipe a part's vertices take; null: none (the part keeps its texture's colours alone). */
export type BakeKind = 'occlusion' | 'leaf' | 'blade' | 'petal' | 'solid' | 'skin';

export function bakeKind(recipe: Recipe, part: string, m: MeshData): BakeKind {
  const k = recipe.kind as string;
  if (part === 'bark') return k === 'rock' ? 'solid' : k === 'succulent' || k === 'bamboo' || k === 'aquatic' ? 'skin' : 'occlusion';
  if (part === 'petals') return k === 'log' || k === 'fungus' ? 'solid' : 'petal';
  if (part === 'blades' && m.tint) return 'blade';
  return 'leaf';
}

/** The leaves' season codes are present (core's leafSeason: a tint of 1 or more). */
export const hasSeason = (m: MeshData | undefined) => !!m?.tint && m.tint.some((t) => t >= 1);

/** The grey the leaf atlas is painted in when the leaves' own colours travel in COLOR_0 (seasons: an autumn leaf is a
 * different hue from the painted green, and a vertex colour can only darken). Linear. */
export const NEUTRAL_LEAF = '#d8d8d8';

/** A scanned leaf pack's tint, linear RGB: what the studio's leaf material multiplies the pack by (@foliage/three
 * materials.ts packTint), the recipe's leaf colour over the mean of the pack's four single-leaf cells (the atlas's
 * cells 0, 1, 4 and 5, rows from v = 0; coverage-weighted, every second texel, as atlas.ts cellColours), each channel
 * held to 0.3..2.5. T-960: the GLB wore the pack untinted, so a dark-leaved oak on the bright oak scan came out about
 * twice as bright as the studio. `png`: the pack's glb-color.png (8-bit palette with tRNS, as scripts/leaf-pack.mjs
 * writes it); null when the picture is not that kind or cannot be read here (the leaves then go untinted, as before). */
export async function leafPackTint(png: Uint8Array, leaf: unknown): Promise<RGB | null> {
  if (png[0] !== 0x89 || png[1] !== 0x50 || typeof DecompressionStream === 'undefined') return null;
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let p = 8, size = 0, ok = false, plte = new Uint8Array(0), trns = new Uint8Array(0);
  const idat: Uint8Array[] = [];
  while (p + 8 <= png.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]), d = png.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { size = dv.getUint32(p + 8); ok = dv.getUint32(p + 12) === size && d[8] === 8 && d[9] === 3 && d[12] === 0; }
    else if (type === 'PLTE') plte = d.slice();
    else if (type === 'tRNS') trns = d.slice();
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!ok || !size || size % 4) return null;
  const raw = new Uint8Array(await new Response(new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  if (raw.length < size * (size + 1)) return null;
  // (the rows unfiltered (PNG's five filters), one palette index a texel, top row first)
  const idx = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    const f = raw[y * (size + 1)], o = y * size;
    for (let x = 0; x < size; x++) {
      const a = x ? idx[o + x - 1] : 0, b = y ? idx[o - size + x] : 0, c = x && y ? idx[o - size + x - 1] : 0;
      let pred = 0;
      if (f === 1) pred = a; else if (f === 2) pred = b; else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      idx[o + x] = (raw[y * (size + 1) + 1 + x] + pred) & 255;
    }
  }
  const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const C = size / 4, sum = [0, 0, 0];
  for (const cell of [0, 1, 4, 5]) {
    // (the studio turns the rows to run from v = 0, so its cell row 0 is the picture's bottom quarter)
    const cx = cell % 4, cy = 3 - Math.floor(cell / 4), s = [0, 0, 0];
    let w = 0;
    for (let y = 0; y < C; y += 2) for (let x = 0; x < C; x += 2) {
      const i = idx[(cy * C + C - 1 - y) * size + cx * C + x], a = (i < trns.length ? trns[i] : 255) / 255;
      if (a < 0.5) continue;
      for (let k = 0; k < 3; k++) s[k] += lin(plte[i * 3 + k] ?? 0) * a;
      w += a;
    }
    for (let k = 0; k < 3; k++) sum[k] += s[k] / (w || 1);
  }
  const want = linear(leaf, '#4f7a32');
  return [0, 1, 2].map((k) => Math.min(2.5, Math.max(0.3, want[k] / (sum[k] / 4 || 0.1)))) as RGB;
}

/** Every vertex's colour for a part, linear RGB 0..1, 3 a vertex. `far` (the untextured far level): a grass blade
 * one colour, the one at two thirds of its length, so the file stays within the far level's bytes. `atlasGrey`: leaves only, when the atlas is
 * painted grey (seasons): the linear grey the colour is divided by, so atlas × colour gives the leaf's colour; three
 * values (T-960), a picture in the leaf's own colours (a scanned pack's, tinted): the colour divided channel by channel.
 * `tint` (T-960): leaves on a scanned pack, the studio's pack tint (leafPackTint), multiplied in. Where a season's or a
 * pack's leaf colour asks for more than COLOR_0's 1, its three channels are scaled down together, keeping the hue
 * (clamping each on its own turned golden aspen olive, T-952; lite.ts does the same for the game near). */
export function bakeColours(recipe: Recipe, _part: string, m: MeshData, kind: BakeKind, atlasGrey: number | RGB | null, far = false, tint: RGB | null = null): Float32Array {
  const n = m.positions.length / 3, out = new Float32Array(n * 3);
  const su = recipe.surface as unknown as Record<string, unknown>, st = recipe.structure as unknown as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const seed = ((num(recipe.seed, 0) * 0.618034) % 1) * 50;
  const UV = m.uvs, T = m.tint, O = m.occlusion;
  let each: (i: number) => RGB;

  if (kind === 'occlusion') each = (i) => { const o = occTerm(O[i]); return [o, o, o]; };
  else if (kind === 'leaf') {
    // (glsl/leaf.ts: each leaf's hue and brightness shift by its random, and the season's turn, browning and freshness)
    const variation = num(su.leafVariation, 0.35), lc = linear(su.leaf, '#4f7a32'), autumn = linear(su.autumn, '#c8641e');
    // (one occlusion a leaf, the mean of its corners: a leaf's own random is the same at every corner, so with the
    // occlusion levelled each card's colour repeats and meshopt stores it in a few bits; the crown's depth stays)
    const occOf = new Map<number, [number, number]>();
    if (T) for (let i = 0; i < T.length; i++) { const e = occOf.get(T[i]) ?? [0, 0]; e[0] += O[i]; e[1]++; occOf.set(T[i], e); }
    const leafOcc = (i: number) => { const e = T ? occOf.get(T[i]) : undefined; return e && e[1] <= 64 ? e[0] / e[1] : O[i]; };
    each = (i) => {
      const raw = T ? T[i] : 0, k = Math.floor(raw), t = raw - k;
      const shift = mix3([0.85, 0.95, 1.08], [1.15, 1.06, 0.72], t);
      let f = mul(mix3([1, 1, 1], shift, variation), 1 + (fract(t * 7.31) - 0.5) * 0.6 * variation);
      if (atlasGrey !== null) {
        const sx = (k % 32) / 31, sy = (Math.floor(k / 32) % 32) / 31, sz = (Math.floor(k / 1024) % 32) / 31;
        let c = mul(lc, f);
        const L = lum(c) * 6;
        c = mix3(c, mul(mix3([0.55, 0.32, 0.015], autumn, Math.sqrt(fract(t * 3.7)) * smooth(0.2, 1, sx)), L), sx);
        c = mix3(c, mul([0.13, 0.05, 0.015], L), sy);
        c = mul(c, [1 + 0.5 * sz, 1 + 0.25 * sz, 1 - 0.3 * sz]);
        f = typeof atlasGrey === 'number' ? mul(c, 1 / atlasGrey) : [c[0] / Math.max(atlasGrey[0], 1e-4), c[1] / Math.max(atlasGrey[1], 1e-4), c[2] / Math.max(atlasGrey[2], 1e-4)];
      }
      if (tint) f = mul(f, tint);
      const out = mul(f, occTerm(leafOcc(i)));
      if (atlasGrey === null && !tint) return out;
      const top = Math.max(out[0], out[1], out[2], 1);
      return mul(out, 1 / top);
    };
  } else if (kind === 'blade') {
    // (glsl/grass.ts grassColour: root to tip, per-blade hue and value, dry blades and seed heads in straw)
    const base0 = linear(su.leaf, '#4f7a32'), straw = linear(su.straw, '#b9a46a'), variation = num(su.leafVariation, 0.35);
    each = (i) => {
      const t = T![i], v = far ? 0.66 : UV[i * 2 + 1], head = t >= 0.799 && t <= 0.855 ? 1 : 0, g = clamp01(t / 0.8);
      let b = mul(base0, mix3([1, 1, 1], mix3([0.86, 0.97, 1.1], [1.12, 1.04, 0.7], g), variation));
      b = mul(b, 1 + (fract(t * 7.31) - 0.5) * 0.7 * variation);
      const dry = smooth(0.83, 0.87, t);
      b = mix3(b, mul(straw, 0.85 + 0.55 * fract(t * 13.7)), dry);
      b = mul(mul(b, 0.42 + 1.05 * fract(t * 3.91) ** 0.9), mix3([0.92, 1, 1.1], [1.12, 1.04, 0.8], fract(t * 5.37) * (1 - dry)));
      const root = mul(mix3([lum(b), lum(b), lum(b)], b, 0.55), mix3([0.15, 0.21, 0.3], [0.4, 0.38, 0.34], dry));
      let c = mix3(root, b, smooth(0.1, 1, v));
      c = mix3(c, mul(b, mix3([1.85, 1.6, 0.5], [1.15, 1.08, 0.92], dry)), smooth(0.5, 0.97, v));
      c = mix3(c, mul(mix3(b, straw, 0.6), 1.2 + 0.3 * fract(t * 17.3)), head);
      const soft = head * (UV[i * 2] >= 1.5 ? 1 : 0);
      c = mix3(c, mul(straw, (0.8 + 0.3 * fract(t * 17.3)) * mix(0.38, 1.05, smooth(0, 0.9, v))), soft);
      return far ? c : mul(c, occTerm(O[i]));
    };
  } else if (kind === 'petal') {
    // (glsl/grass.ts petalColour: a mixed clump's other colours, a warm foot, the centre darker inward, wilting browned)
    const p0 = linear(su.petal, '#f4f1ea'), centre0 = linear(su.centre, '#e8b521');
    const hue = mul(centre0, 1 / Math.max(centre0[0], centre0[1], centre0[2], 1e-3));
    each = (i) => {
      const t = T ? T[i] : 0, v = UV[i * 2 + 1], o = O[i];
      let p = p0;
      if (t > 0.05 && t < 0.3) p = t < 0.15 ? [p0[2], p0[1], p0[0]] : mix3(p0, [1, 1, 1], 0.7);
      p = mul(p.map((x) => Math.min(x, 0.56)) as RGB, [0.97, 0.96, 0.92]);
      p = mix3(mul(mul(p, mix3([1, 0.88, 0.62], hue, 0.25)), 0.8), p, smooth(0, 0.55, v));
      const centre = mul(centre0, mix(0.55, 1, smooth(0, 0.9, v)) * (0.85 + 0.15 * o));
      let c = mix3(p, centre, smooth(0.3, 0.7, t));
      c = mul(c, mix3([0.42, 0.27, 0.13], [1, 1, 1], smooth(0.1, 0.5, o)));
      return mul(c, occTerm(o));
    };
  } else if (kind === 'skin') each = skin(recipe, m, su, st, num);
  else each = solid(recipe, m, su, st, num, seed);

  // (recipe.snow on stone, wood, fungi and skins: the studio's cover test (three's glsl/snow.ts) on each vertex's normal,
  // its noise the same value noise at the vertex; a vertex colour can carry it here because these parts have no texture.
  // Bark and leaves multiply a texture, which a vertex colour can only darken, so they are left without)
  // (T-936: the studio's fwSnow and fwSnowLay colour, from snow.ts, so the laden fall and the thin edge's blue match)
  const snow = kind === 'solid' || kind === 'skin' ? clamp01(num(recipe.snow, 0)) : 0, N = m.normals, P = m.positions;
  for (let i = 0; i < n; i++) {
    let c = each(i);
    if (snow > 0) {
      const q = noise(P[i * 3] * 5, P[i * 3 + 1] * 5, P[i * 3 + 2] * 5), s = fwSnow(N[i * 3 + 1], q, snow);
      c = mix3(c, layColour(s, q), s);
    }
    for (let k = 0; k < 3; k++) out[i * 3 + k] = clamp01(Number.isFinite(c[k]) ? c[k] : 0);
  }
  return out;
}

type Num = (v: unknown, d: number) => number;

/** A solid part without the triangles the studio's shader cuts away per pixel, which a glTF file cannot: the moss
 * shell (code 4) where the moss mask is under 0.55, and a broken edge's torn strip (code 2) below its line. A
 * triangle goes when all three corners are cut. Other parts come back unchanged. */
export function cutAway(recipe: Recipe, m: MeshData): MeshData {
  const T = m.tint, P = m.positions, N = m.normals, UV = m.uvs;
  if (!T) return m;
  const su = recipe.surface as unknown as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const seed = ((num(recipe.seed, 0) * 0.618034) % 1) * 50, moss = mossAmount(recipe), mossH = num(su.mossHeight, 2), ma = (num(su.mossSide, 0) * Math.PI) / 180;
  const cut = new Uint8Array(T.length);
  let any = false;
  for (let i = 0; i < T.length; i++) {
    const code = Math.round(T[i] * 10), x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    if (code === 4) {
      const big = noise(x * 1.6, y * 1.6, z * 1.6) * 0.6 + noise(x * 4.3 + 3, y * 4.3 + 3, z * 4.3 + 3) * 0.4, fray = noise(x * 19, y * 19, z * 19) * 0.6 + noise(x * 47, y * 47, z * 47) * 0.4;
      const v = moss * 1.8 - 1.05 + 0.5 * N[i * 3 + 1] + 0.4 * (N[i * 3] * Math.sin(ma) - N[i * 3 + 2] * Math.cos(ma)) + 0.4 * (1 - smooth(0, mossH, y)) + (big - 0.5) * 1.5 + (fray - 0.5) * 0.5;
      if (moss <= 0 || smooth(0, 0.2, v) < 0.55) { cut[i] = 1; any = true; }
    } else if (code === 2) {
      const mm = (T[i] - 0.2) * 6.667 + 0.22 * (fbm(UV[i * 2] * 110, UV[i * 2 + 1] * 5, seed + 11) - 0.5);
      if (mm < -0.012) { cut[i] = 1; any = true; }
    }
  }
  if (!any) return m;
  const keep: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2];
    if (!(cut[a] && cut[b] && cut[c])) keep.push(a, b, c);
  }
  return { ...m, indices: Uint32Array.from(keep) };
}

/** skin.ts, per vertex: bloom, the tip's red flush, rib crests and grooves, a corky foot, pale spots, spines. */
function skin(recipe: Recipe, m: MeshData, su: Record<string, unknown>, st: Record<string, unknown>, num: Num): (i: number) => RGB {
  const P = m.positions, N = m.normals, UV = m.uvs, T = m.tint, O = m.occlusion, cane = recipe.kind === 'bamboo';
  const base = linear(su.bark, '#4f7a32'), ribbed = st.form === 'column' || st.form === 'barrel';
  const RIB = ribbed ? num(st.ribs, 0) : 0, WOOL = num(st.wool, 0), CORK = ribbed ? num(st.height, 0) * 0.12 : 0, SPOT = num(st.spots, 0);
  const EDGE = num(st.edge, 0), FROST = num(st.tubercles, 0) ? WOOL : 0, edgeC = linear(su.barkAccent, '#8a3a2a'), spine = linear(su.leaf, '#d8cfa8');
  return (i) => {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], u = UV[i * 2], v = UV[i * 2 + 1], t = T ? T[i] : 0, o = O[i];
    const mm = noise(x * 25, y * 25, z * 25) * 0.6 + 0.2 * 0.4;
    let c: RGB = base;
    if (cane) {
      const k = fbm(u * 24, v * 0.8, 1);
      c = mul(c, mix(0.75, 1.15, k));
    } else {
      const b = smooth(0.35, 0.7, mm + 0.3 * N[i * 3 + 1]) * 0.25;
      const tp = clamp01(smooth(0.7, 1, t + 0.15 * mm) + (t >= 0.01 ? 1 : 0) * smooth(0.75, 0.97, Math.abs(Math.cos(u * 2 * Math.PI))) * smooth(0.2, 0.7, t) * 0.7);
      c = mix3(c, mul([0.62, 0.2, 0.24], lum(c, [0.5, 0.4, 0.1]) * 1.5), 0.55 * tp);
      if (RIB >= 0.5) {
        const rb = 0.5 + 0.5 * Math.cos(RIB * 2 * Math.PI * u), cr = smooth(0.9, 0.99, rb);
        c = mul(c, mix(0.5, 1.08, smooth(0, 0.8, rb)));
        c = mix3(c, [0.42, 0.4, 0.32], 0.7 * WOOL * cr * (0.4 + 0.6 * noise(x * 120, y * 120, z * 120)));
      }
      const ck = CORK > 0 ? Math.max(1 - smooth(0, CORK, y + 0.3 * CORK * mm), smooth(0.8, 0.9, noise(x * 5, y * 5, z * 5)) * 0.7 * (1 - smooth(0, 5 * CORK, y))) : 0;
      c = mix3(c, mul([0.16, 0.13, 0.09], 0.7 + 0.6 * mm), ck * smooth(0.3, 0.6, noise(x * 40, y * 40, z * 40) + 0.3 * ck));
      if (SPOT > 0 && t >= 0.01) c = mix3(c, [0.55, 0.6, 0.45], 0.8 * SPOT * smooth(0.66, 0.72, noise(u * 12, v * 90, t * 7)));
      c = mix3(c, edgeC, EDGE * (t >= 0.01 ? 1 : 0) * smooth(1 - 0.3 * EDGE, 1 - 0.2 * EDGE, Math.abs(Math.cos(u * 2 * Math.PI))));
      c = mix3(c, [0.5, 0.5, 0.44], FROST * 0.5);
      c = mix3(c, mul([1.1, 1.18, 1.22], lum(c)).map((q) => q + 0.03) as RGB, b * (1 - ck));
      if (t >= 0.9995) c = t > 2.75 ? [0.5, 0.47, 0.4] : mul(spine, 0.7 + 1.2 * Math.max(t - 2, 0));
    }
    return mul(dull(c, o, 0.3), occTerm(o));
  };
}

/** T-1011: how much of each stone vertex (tint code 10) the moss covers, 0..1, as solid() mixes it in: the export's
 * rock grain leaves out the vertices mostly under moss (grain.ts). 0 for every other vertex. */
export function stoneMoss(recipe: Recipe, m: MeshData): Float32Array {
  const P = m.positions, N = m.normals, T = m.tint, out = new Float32Array(P.length / 3);
  const su = recipe.surface as unknown as Record<string, unknown>, num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const seed = ((num(recipe.seed, 0) * 0.618034) % 1) * 50, mask = mossMaskOf(recipe, su, num);
  for (let i = 0; i < out.length; i++) {
    if (T && Math.round(T[i] * 10) !== 10) continue;
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], n1 = fbm((x + seed) * 3, (y + seed) * 3, (z + seed) * 3);
    out[i] = mask(x, y, z, N[i * 3], N[i * 3 + 1], N[i * 3 + 2], 1 - smooth(0.3, 0.6, n1));
  }
  return out;
}

/** The studio's moss mask (solid.ts mossMask): where moss lies, by amount, facing, height, crevice and patches. */
function mossMaskOf(recipe: Recipe, su: Record<string, unknown>, num: Num) {
  const moss = mossAmount(recipe), mossH = num(su.mossHeight, 2), ma = (num(su.mossSide, 0) * Math.PI) / 180, dx = Math.sin(ma), dz = -Math.cos(ma);
  return (x: number, y: number, z: number, nx: number, ny: number, nz: number, cav: number) => {
    if (moss <= 0) return 0;
    const big = noise(x * 1.6, y * 1.6, z * 1.6) * 0.6 + noise(x * 4.3 + 3, y * 4.3 + 3, z * 4.3 + 3) * 0.4, fray = noise(x * 19, y * 19, z * 19);
    const v = moss * 1.8 - 1.05 + 0.5 * ny + 0.4 * (nx * dx + nz * dz) + 0.4 * (1 - smooth(0, mossH, y)) + 0.4 * cav + (big - 0.5) * 1.5 + (fray - 0.5) * 0.5;
    return smooth(0, 0.2, v);
  };
}

/** solid.ts, per vertex: stone (tones, per-stone colour, strata, lichen, moss), end grain (heartwood, sapwood, the
 * bark's ring), bare and rotted wood, a hollow, moss, a mushroom's cap (crown, spots, ageing), stem, gills, scales. */
function solid(recipe: Recipe, m: MeshData, su: Record<string, unknown>, st: Record<string, unknown>, num: Num, seed: number): (i: number) => RGB {
  const P = m.positions, N = m.normals, UV = m.uvs, T = m.tint, O = m.occlusion;
  const L = (k: string, d: string) => linear(su[k], d);
  const rock = L('rock', '#77736b'), rockDark = L('rockDark', '#3e3a34'), wood = L('wood', '#c9a676'), woodDark = L('woodDark', '#5a3e27'), bark = L('bark', '#5b4636');
  const cap = L('cap', '#7a4a2a'), stem = L('stem', '#e8dfcf'), gill = L('gill', '#d9c9ad'), spot = L('spot', '#f3efe6'), crownC = L('crown', '#6a4a30'), aged = L('aged', '#5a4632');
  const mossC = L('mossColour', '#2f401b'), mossTone = num(su.mossTone, 0.4);
  const rot = clamp01(num(st.hollow, 0) * 1.2 + (num(su.moss, 0) - 0.35) * 2.5), lichen = num(su.lichen, 0), heart = num(su.heart, 0.6);
  const weather = Math.min(1, num(su.moss, 0) * 1.4 + lichen), tintVary = num(st.tintVary, 0), strata = num(st.strata, 0);
  const dipA = ['outcrop', 'wall'].includes(String(st.form)) ? (num(st.dip, 0) * Math.PI) / 180 : 0, dip: RGB = [-Math.sin(dipA), Math.cos(dipA), 0];
  const scan = Object.hasOwn(SCAN, String(su.barkPack)) ? SCAN[String(su.barkPack)] : undefined;
  // (T-1004: the stone's vertex spacing, the grain's frequency (period two spacings), and round 25's beds and gloss)
  const h = recipe.kind === 'rock' ? spacing(m) : 0.02, fv = 0.5 / Math.max(h, 1e-3), band = L('band', '#d9c3a0'), bands = clamp01(num(su.bands, 0)), gloss = clamp01(num(su.gloss, 0));
  const crown = num(st.crown, 0), ageing = num(st.ageing, 0), spots = num(st.spots, 0), spotScale = 11 / Math.max(0.004, num(st.capSize, 0.05));
  // (a mushroom's glow, solid.ts: COLOR_0 cannot emit, so the glowing parts are baked as their colour lifted toward
  // surface.glowColour, unshaded by the occlusion; 0, the default, leaves every colour as it was)
  const glow = recipe.kind === 'fungus' ? clamp01(num(su.glow, 0)) : 0, glowC = L('glowColour', '#7dffb0'), glowOn = ['gills', 'spots', 'cap', 'stem', 'all'].indexOf(String(su.glowOn ?? 'gills'));
  const mossMask = mossMaskOf(recipe, su, num);
  const mossColour = (x: number, y: number, z: number): RGB => {
    const a = noise(x * 8, y * 8, z * 8), b = noise(x * 23, y * 23, z * 23);
    let c = mul(mul(mossC, mix(0.65, 1.9, a * 0.7 + b * 0.3)), mix3([1, 1, 1], [1.25, 1.1, 0.7], smooth(0.55, 0.9, b)));
    c = mix3(c, mul(c, [1.7, 1.5, 0.5]), 0.3 * (0.4 + 0.5 * mossTone));
    return c;
  };
  return (i) => {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], nx = N[i * 3], ny = N[i * 3 + 1], nz = N[i * 3 + 2];
    const u = UV[i * 2], v = UV[i * 2 + 1], tint = T ? T[i] : 1, o = O[i], code = Math.round(tint * 10);
    const px = x + seed, py = y + seed, pz = z + seed, n1 = fbm(px * 3, py * 3, pz * 3);
    let c: RGB, mo = 0;
    if (code === 10) {
      // (T-1004: every term band-limited to what the mesh carries, `keep`; n1 the same as the studio's, faded)
      const s1 = fbmKept(px * 3, py * 3, pz * 3, 3, h), l1 = fbmLost, n2 = fbmKept(px * 13, py * 13, pz * 13, 13, h), l2 = fbmLost, k3 = keep(60, h), n3 = mix(0.5, noise(px * 60, py * 60, pz * 60), k3);
      const gv = (noise(px * fv + 17, py * fv + 17, pz * fv + 17) - 0.5) / NOISE_SD;
      // (a stone pack: the studio reads the scan, tinted toward surface.rock (each channel's ratio held to 0.4..2.5),
      // times 0.7 and its cavity shade, solid.ts; a vertex cannot read the scan's pixels, so it takes the scan's mean
      // and the scan's own contrast at twice the vertex spacing as the grain. The procedural stone mixes down toward
      // rockDark by n1 and n2, its 60-a-metre speckle and 160-a-metre grit as far as the mesh holds them, the rest of
      // their contrast (sd 0.3 x 0.176 and 0.22 x 0.176) as the grain; pits darken by 1.2% on average)
      if (scan) c = mul(mul(scan.mean.map((q, k) => q * Math.min(2.5, Math.max(0.4, rock[k] / q))) as RGB, 0.7 * scan.cavity), Math.max(0.3, 1 + scanSd(scan.sd, 200 * h) * gv));
      else c = mul(mix3(rockDark, rock, smoothLost(0.25, 0.75, s1 * 0.7 + n2 * 0.5 - 0.1, Math.hypot(0.7 * l1, 0.5 * l2))), (0.85 + 0.3 * n3) * 0.988 * Math.max(0.3, 1 + Math.hypot(0.3 * NOISE_SD * (1 - k3), 0.22 * NOISE_SD) * gv));
      const sv = (tint - 1) * 22, hu = fract(sv * 5.3 + 0.37);
      if (tintVary > 0) {
        const tone: RGB = hu < 0.25 ? [1.2, 1, 0.75] : hu < 0.5 ? [1.25, 0.85, 0.65] : hu < 0.75 ? [1.35, 1.35, 1.3] : [0.55, 0.55, 0.6];
        c = mul(mix3(c, mul(c, tone), tintVary * Math.min(1, Math.abs(sv) * 1.5 + 0.3)), 1 + 0.2 * sv);
      }
      c = mul(c, 1 + strata * 0.18 * Math.sin((x * dip[0] + y * dip[1] + z * dip[2]) * 38 + n1 * 5));
      // (T-1004: a sandstone's colour beds, solid.ts's uBands: level sets of the bedding height, each bed's tone hashed
      // from rockDark, rock and band, the fine laminae and 45-a-metre mottle faded as the mesh requires)
      if (bands > 0) {
        const by = x * dip[0] + y * dip[1] + z * dip[2] + 0.03 * (n1 - 0.5), t = by * 20 + 2.5 * noise(by * 3, seed, 0) + seed, id = Math.floor(t), f = t - id;
        const lam = mix(0.5, 0.5 + 0.5 * Math.sin(t * 9 + 3 * n1), keep(30, h));
        let bc: RGB = [0, 0, 0];
        for (let k = 0; k < 2; k++) {
          const hh = hash((id + k) * 0.371, 5.3, 1.7), h2 = hash((id + k) * 0.293, 2.1, 7.9), w = k === 0 ? 1 - smooth(0.8, 1, f) : smooth(0.8, 1, f);
          const tone = hh < 0.6 ? mix3(rockDark, rock, hh / 0.6) : hh < 0.88 ? mix3(rock, band, 0.35) : band;
          bc = bc.map((q, j) => q + w * tone[j] * (0.85 + 0.25 * h2)) as RGB;
        }
        c = mix3(c, mul(bc, (0.78 + 0.3 * n1 + 0.12 * lam) * mix(1, 0.88 + 0.24 * noise(px * 45, py * 45, pz * 45), keep(45, h))), bands);
      }
      c = mul(c, 1 - 0.5 * gloss);
      const lf = fbmKept(px * 9 + 3, py * 9 + 3, pz * 9 + 3, 9, h), li = smoothLost(0.62, 0.66, lf + 0.25 * ny, fbmLost) * lichen;
      c = mix3(c, noise(px * 4, py * 4, pz * 4) >= 0.7 ? [0.45, 0.2, 0.05] : [0.42, 0.45, 0.36], li * 0.85);
      mo = mossMask(x, y, z, nx, ny, nz, 1 - smooth(0.3, 0.6, n1));
    } else if (code === 12 || code === 13) {
      // (T-916 crystals, solid.ts's crystal branch: a crystal face zoned from crystalFoot at its foot to rock at its
      // tip, lit by one fixed light from above front left with a sharp highlight, so neighbouring flat facets keep
      // their bright and dark tones in a viewer; the matrix its host rock grading up to the white quartz rind)
      const foot = L('crystalFoot', '#f2eef6');
      if (code === 13) c = mix3(mul(mix3(foot, [0.9, 0.9, 0.9], 0.6), 0.8 + 0.25 * n1), mul(L('matrixRock', '#6f665c'), 0.55 + 0.8 * fbm(px * 45, py * 45, pz * 45)), smooth(0.12, 0.4, u));
      else {
        const lam = Math.max(0, nx * 0.45 + ny * 0.78 + nz * 0.43), hx = 0.45, hy = 0.78 + 0.37, hz = 0.43 + 0.93, hl = Math.hypot(hx, hy, hz);
        const hi = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl) ** 30;
        c = mix3(rockDark, mix3(foot, rock, smooth(0, 0.5, u)), 0.25 + 0.75 * lam).map((q) => q + 0.9 * hi) as RGB;
        if (v >= 3.5) c = mix3(c, foot, 0.6);
      }
    } else if (code === 14) {
      // (T-918 driftwood, solid.ts's driftwood branch at a vertex: bleached on the ridges (the tint's convexity) and on
      // faces to the sky, dark in the hollows by the occlusion, grey weathering and warm stain (barkAccent) in large
      // patches, and the broader flutes along the grain from the limb's cross-section coordinates in the uv)
      const rid = clamp01((tint - 1.4) * 25), wx = fbm(px * 2.5 + 3, py * 2.5 + 3, pz * 2.5 + 3), stn = smooth(0.55, 0.75, fbm(px * 3 + 9, py * 3 + 9, pz * 3 + 9));
      c = mix3(bark, wood, clamp01(0.3 + 0.7 * rid + 0.2 * ny + 0.6 * (wx - 0.5)));
      c = mix3(c, mul([0.96, 0.98, 1], lum(c, [0.3, 0.55, 0.15])), smooth(0.5, 0.7, wx) * 0.4);
      c = mix3(c, L('barkAccent', '#8a6a4a'), stn * 0.55 * (1 - rid));
      const gr = (1 - smooth(0, 0.1, Math.abs(noise(u * 22 + px * 2.2, v * 22 + py * 2.2, pz * 2.2) - 0.5))) ** 2;
      c = mul(mix3(c, woodDark, clamp01(gr * num(st.flutes, 0.6) * 0.6 + (1 - smooth(0.35, 0.95, o)) * 0.4)), 0.78 + 0.44 * noise(u * 60 + px * 3, v * 60 + py * 3, pz * 3 + 4));
    } else if (code === 0) {
      // (end grain: the rings themselves are finer than the face's vertices; heartwood, sapwood and the bark's rim stay)
      const r = Math.hypot(u, v), hw = 1 - smooth(0.45, 0.6, r + 0.1 * (n1 - 0.5));
      c = mix3(mul(wood, 0.62), mul(mix3(wood, woodDark, 0.3 + 0.45 * heart), [1, 0.88, 0.76]), hw * heart);
      c = mix3(c, mul(woodDark, 1.15).map((q, k) => Math.min(q, c[k])) as RGB, 0.25);
      c = mix3(c, mul(woodDark, 0.5), smooth(0.92, 0.935, r) * 0.8);
      c = mix3(c, mul(bark, 0.55), smooth(0.945, 0.97, r));
      c = mix3(c, mul([0.85, 0.85, 0.82], lum(c, [0.3, 0.55, 0.15])), 0.12 + 0.6 * weather);
      c = mul(c, 1 - weather * 0.35 * (1 - r));
      mo = mossMask(x, y, z, nx, ny, nz, 0) * 0.85 * smooth(0.55, 0.95, r);
    } else if (code === 1 && rot > 0) {
      const lw = lum(wood, [0.3, 0.55, 0.15]), wz = smooth(0.35, 0.7, fbm(px * 3 + 5, py * 3 + 5, pz * 3 + 5));
      c = mix3(mul(wood, [0.8, 0.72, 0.62]), mul([0.8, 0.77, 0.72], lw), 0.25 + 0.4 * wz);
      const br = smooth(0.5, 0.6, fbm(px * 4.5 + 11, py * 4.5 + 11, pz * 4.5 + 11));
      c = mix3(c, mul(mul(mix3(woodDark, wood, 0.35), [1.05, 0.8, 0.62]), 0.8 + 0.4 * noise(px * 25, py * 25, pz * 25)), br * 0.85);
      c = mul(c, 0.85);
      mo = (tint * 10 - 1 >= 0.42 ? 1 : 0) * mossMask(x, y, z, nx, ny, nz, 0) * 0.7;
    } else if (code === 1) {
      const sv = tint * 10 - 1;
      c = mul(mul(wood, mix3([1.06, 0.97, 0.84], [0.82, 0.83, 0.84], sv * 1.25 + 0.5)), mix(0.3, 1, smooth(0, 0.5, v)));
      c = mix3(c, wood.map((q) => q * 1.12 + 0.02) as RGB, smooth(0.55, 1, v) * 0.3);
    } else if (code <= 3) {
      const gr = fbm(u * 40, v * 1.5, seed);
      c = mul(wood, 0.62 * (0.85 + 0.25 * gr));
      c = mix3(c, woodDark, 0.3 * smooth(0.55, 0.8, gr));
      if (code === 3) c = mix3(mul(mul(woodDark, (0.55 + 0.35 * n1) * (0.7 + 0.6 * gr)), mix(1, 0.6, smooth(0, 0.7, ny))), mul(wood, [0.7, 0.66, 0.6]), 0.2);
      c = mix3(c, mul([0.8, 0.8, 0.76], lum(c, [0.3, 0.55, 0.15])), Math.max(0.6 * weather, code === 2 ? 0.15 : 0));
    } else if (code === 4) {
      c = mossColour(x, y, z); mo = 0;
    } else if (code === 5) {
      c = mul([0.05, 0.04, 0.028], 0.75 + 0.5 * n1);
    } else {
      const bv = tint * 10 - code, ul = smooth(1.3, 1.5, u), ag = ageing * clamp01(0.5 + bv * 1.7);
      if (code === 6) {
        c = mul(cap, mix(0.72, 1.08, smooth(0, 0.8, u)) * (0.94 + 0.12 * n1));
        const cm = crown > 0.001 ? 1 - smooth(crown * 0.5, crown * 1.1, u + 0.1 * (n1 - 0.5)) : 0;
        c = mix3(c, mul(crownC, 0.85 + 0.3 * n1), cm);
        const th = 1 - spots * 0.5 * (1.25 - 0.7 * u), sp = noise(x * spotScale + seed * 3, y * spotScale + seed * 3, z * spotScale + seed * 3);
        const sp1 = spots > 0.001 ? smooth(th, th + 0.06, sp) * (1 - ul) * (1 - 0.9 * cm) : 0;
        c = mix3(c, spot, sp1);
        if (ag > 0.01) c = mix3(c, mul(aged, 0.8 + 0.4 * n1), smooth(1 - 0.8 * ag, 1.12 - 0.8 * ag, u + 0.15 * (n1 - 0.5)));
        c = mix3(c, mul(gill, 0.8), ul);
      } else if (code === 7) {
        c = mul(stem.map((q) => Math.min(q, 0.72)) as RGB, 0.95);
        const wy = smooth(0, 0.012, y);
        c = mul(mix3(mul(c, [0.72, 0.6, 0.45]), c, wy), mix(0.72, 1, wy));
      } else if (code === 8) c = mul(gill, 0.8);
      else if (code === 11) c = mix3(mul(spot, (0.7 + 0.4 * v) * (0.85 + 0.3 * n1)), aged, ag * smooth(0.4, 1, u));
      else {
        const b = Math.sin(u * 34 + n1 * 4) * 0.5 + 0.5;
        c = mix3(mul(cap, 1.2), mul(mix3(cap, stem, 0.3), 0.6), b);
        c = mix3(c, mul(cap, 0.45), smooth(0.35, 0, u));
        c = mix3(c, stem, smooth(0.92, 1.1, u));
        c = mix3(c, mul(gill, 0.97), ul);
      }
      c = mul(c, 1 + bv * 0.6);
    }
    if (mo > 0) c = mix3(c, mossColour(x, y, z), mo);
    c = mul(c, mix(0.62, 1, smooth(-0.02, 0.18, y)));
    if (glow > 0 && code >= 6) {
      const ul = smooth(1.3, 1.5, u), all = glowOn === 4;
      const gm = code === 8 ? (glowOn === 0 || all ? 1 : 0) : code === 7 ? (glowOn === 3 || all ? 1 : 0) : code === 11 ? (glowOn === 1 || glowOn === 2 || all ? 1 : 0) : all ? 1 : glowOn === 0 ? ul : glowOn === 2 ? 1 - ul * 0.5 : 0;
      if (gm > 0) return mix3(mul(dull(c, o, 0.35), occTerm(o)), glowC, Math.min(0.85, glow * gm * 0.8));
    }
    return mul(dull(c, o, 0.35), occTerm(o));
  };
}
