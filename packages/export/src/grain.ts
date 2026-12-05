// T-1011: fine grain for exported stone. A rock's baked vertex colour holds only what its vertices can (patterns of
// about 20 cm and up on a boulder); the studio's scanned or procedural stone has speckle down to millimetres. A glTF
// material cannot run a shader, so the grain travels as one small tiling detail picture, drawn here in code (no
// downloaded picture), multiplied over COLOR_0 as glTF's base colour texture is, through texture coordinates written
// for it: a box projection (each triangle mapped by the axis its face normal leans on most, the planar maps of
// triplanar texturing chosen per face: Geiss, "Generating Complex Procedural Terrains Using the GPU", GPU Gems 3, 2007,
// ch. 1.5; glTF has no triplanar, so the choice is baked). A vertex shared by triangles that pick different axes is
// copied, one copy an axis, so no triangle smears one map into another; where two axes meet a seam remains (the
// noise does not continue across it), which a noisy, low-contrast picture mostly hides.
// The picture is a periodic value noise and its fractal sum (Perlin, "An Image Synthesizer", SIGGRAPH 1985; the
// lattice wrapped so it tiles), with a sparse speckle of dark and pale grains. Deterministic, the same bytes every
// time. Written for this project; no code copied.
import type { MeshData } from '@foliage/core';

/** Texels across the picture. */
export const GRAIN_SIZE = 256;
/** Metres one repeat of the picture covers (2 mm a texel: grains from about 5 mm to 6 cm). */
export const GRAIN_METRES = 0.5;
/** Texture-coordinate steps a repeat, when quantised (whole numbers, scaled back by KHR_texture_transform). */
export const GRAIN_UNITS = 256;

const fract = (x: number) => x - Math.floor(x);
/** A lattice hash, 0..1, periodic in x and y with period `p`. */
const hash = (x: number, y: number, p: number, s: number) => { x = ((x % p) + p) % p; y = ((y % p) + p) % p; return fract(Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453); };
function value(x: number, y: number, p: number, s: number) {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = hash(i, j, p, s), b = hash(i + 1, j, p, s), c = hash(i, j + 1, p, s), d = hash(i + 1, j + 1, p, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

let cache: { grey: Uint8Array; mean: number; flat: [number, number, number] } | null = null;
/** The detail picture: GRAIN_SIZE² grey texels, sRGB-encoded as a base colour texture is, and the mean of their
 * linear values (the baked colour is divided by it, so the stone keeps its mean albedo). */
export function grainPicture(): { grey: Uint8Array; mean: number; size: number; flat: [number, number, number] } {
  if (!cache) {
    const N = GRAIN_SIZE, lin = new Float64Array(N * N);
    // (octaves of 64 down to 2 texels: 13 cm down to 4 mm; the blotches of 3 to 6 cm carrying most, the finest a little
    // grit, the largest weak: at a half-metre repeat it is the one whose tiling shows on a flat face)
    const oct = [[4, 0.12], [8, 0.3], [16, 0.3], [32, 0.22], [64, 0.12], [128, 0.06]];
    let s1 = 0, s2 = 0;
    const raw = new Float64Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let v = 0;
      oct.forEach(([f, a], k) => { v += a * value((x * f) / N, (y * f) / N, f, k + 1); });
      raw[y * N + x] = v;
    }
    // (speckle: round mineral grains, one at a jittered point in most cells of a 6-texel grid (a sparse convolution of
    // round spots, after Lewis, "Algorithms for Solid Noise Synthesis", SIGGRAPH 1989), 1.5 to 4 mm across, dark or
    // pale, soft-edged; the grid wraps, so the picture still tiles. A thresholded value noise drew them as dashes)
    const C = 6, cells = Math.floor(N / C), step = N / cells;
    for (let cy = 0; cy < cells; cy++) for (let cx = 0; cx < cells; cx++) {
      const h = (k: number) => hash(cx, cy, cells, 20 + k);
      if (h(0) < 0.5) continue;
      const px = (cx + 0.15 + 0.7 * h(1)) * step, py = (cy + 0.15 + 0.7 * h(2)) * step, r = 0.7 + 1.3 * h(3), amp = h(4) < 0.6 ? -0.16 * (0.5 + h(5)) : 0.12 * (0.5 + h(5));
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const tx = Math.floor(px) + dx, ty = Math.floor(py) + dy, d2 = ((tx + 0.5 - px) ** 2 + (ty + 0.5 - py) ** 2) / (r * r);
        if (d2 < 4) raw[(((ty % N) + N) % N) * N + (((tx % N) + N) % N)] += amp * Math.exp(-d2 * 1.5);
      }
    }
    for (let i = 0; i < N * N; i++) { s1 += raw[i]; s2 += raw[i] * raw[i]; }
    const m = s1 / (N * N), sd = Math.sqrt(s2 / (N * N) - m * m);
    // (linear albedo factor: mean 0.8, relative spread 0.2, as the stone packs' measured contrast over 1 to 4 cm)
    let sum = 0;
    const grey = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) {
      const l = Math.min(1, Math.max(0.2, 0.8 * (1 + (0.2 * (raw[i] - m)) / sd)));
      const s = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055, b = Math.round(s * 255);
      grey[i] = b;
      const back = b / 255;
      lin[i] = back <= 0.04045 ? back / 12.92 : ((back + 0.055) / 1.055) ** 2.4;
      sum += lin[i];
    }
    // (a texel near the mean, for surfaces that should go without grain (moss, crystals): their vertices all point
    // at its centre, so the picture reads as that one value there, and their colour is divided by it)
    const mean = sum / (N * N);
    let best = 0;
    for (let i = 0; i < N * N; i++) if (Math.abs(lin[i] - mean) < Math.abs(lin[best] - mean)) best = i;
    cache = { grey, mean, flat: [((best % N) + 0.5) / N, (Math.floor(best / N) + 0.5) / N, lin[best]] };
  }
  return { ...cache, size: GRAIN_SIZE };
}

/** A mesh with box-projected texture coordinates in repeats of the picture (each triangle by its face normal's main
 * axis; vertices copied where triangles disagree), and the per-vertex colour copied along. Coordinates are moved to
 * start at 0, so they quantise as whole steps. */
export function grainMesh(m: MeshData, colour: Float32Array | null, plain: (v: number) => boolean = () => false): { mesh: MeshData; colour: Float32Array | null } {
  const pic = grainPicture();
  const P = m.positions, I = m.indices, n = P.length / 3, at = new Int32Array(n * 4).fill(-1), from: number[] = [], axis: number[] = [];
  const idx = new Uint32Array(I.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = Math.abs(uy * vz - uz * vy), ny = Math.abs(uz * vx - ux * vz), nz = Math.abs(ux * vy - uy * vx);
    // (axis 3: a triangle with two or more corners `plain` goes without grain, all its corners on the flat texel)
    const flat = (plain(I[t]) ? 1 : 0) + (plain(I[t + 1]) ? 1 : 0) + (plain(I[t + 2]) ? 1 : 0) >= 2;
    const k = flat ? 3 : nx >= ny && nx >= nz ? 0 : ny >= nz ? 1 : 2;
    for (let j = 0; j < 3; j++) {
      const v = I[t + j], key = v * 4 + k;
      if (at[key] < 0) { at[key] = from.length; from.push(v); axis.push(k); }
      idx[t + j] = at[key];
    }
  }
  const count = from.length, out: Record<string, unknown> = { indices: idx };
  for (const [name, arr] of Object.entries(m) as [string, unknown][]) {
    if (name === 'indices' || !(arr instanceof Float32Array) || arr.length % n) continue;
    const w = arr.length / n, o = new Float32Array(count * w);
    for (let i = 0; i < count; i++) for (let j = 0; j < w; j++) o[i * w + j] = arr[from[i] * w + j];
    out[name] = o;
  }
  const uv = new Float32Array(count * 2);
  let lo0 = Infinity, lo1 = Infinity;
  for (let i = 0; i < count; i++) {
    const v = from[i] * 3, k = axis[i];
    if (k === 3) continue;
    // (x: z, y; y: x, z; z: x, y, in repeats)
    uv[i * 2] = P[v + (k === 0 ? 2 : 0)] / GRAIN_METRES; uv[i * 2 + 1] = P[v + (k === 1 ? 2 : 1)] / GRAIN_METRES;
    lo0 = Math.min(lo0, uv[i * 2]); lo1 = Math.min(lo1, uv[i * 2 + 1]);
  }
  // (whole repeats off, so the picture lands where it would without the shift)
  const s0 = Math.floor(lo0), s1 = Math.floor(lo1);
  for (let i = 0; i < count; i++) {
    if (axis[i] === 3) { uv[i * 2] = pic.flat[0]; uv[i * 2 + 1] = pic.flat[1]; } else { uv[i * 2] -= s0; uv[i * 2 + 1] -= s1; }
  }
  out.uvs = uv;
  // (the colour divided by what the picture multiplies it by on average: its mean, or the flat texel's value)
  let c: Float32Array | null = null;
  if (colour) { c = new Float32Array(count * 3); for (let i = 0; i < count; i++) { const k = 1 / (axis[i] === 3 ? pic.flat[2] : pic.mean); for (let j = 0; j < 3; j++) c[i * 3 + j] = Math.min(1, colour[from[i] * 3 + j] * k); } }
  return { mesh: out as unknown as MeshData, colour: c };
}
