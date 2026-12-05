// Builds the scanned bark packs under assets/bark/<type>/ from CC0 photogrammetry sets (Poly Haven, all assets CC0;
// each asset's page says "CC0 1.0 Universal"). The originals stay out of git; fetch them first, into a scratch folder:
//
//   UA="Mozilla/5.0 (texture-fetch)"; DL="$TMPDIR/barkdl"
//   for id in bark_brown_02 pine_bark bark_willow_02 chinese_hackberry_bark; do
//     mkdir -p "$DL/src/$id"; curl -s -A "$UA" "https://api.polyhaven.com/files/$id" -o "$DL/files_$id.json"
//     for m in Diffuse nor_gl Displacement Rough AO; do
//       curl -s -A "$UA" "$(node -e 'console.log(require(process.argv[1])[process.argv[2]]["2k"].jpg.url)' "$DL/files_$id.json" $m)" -o "$DL/src/$id/$m.jpg"
//     done
//   done
//   node scripts/bark-pack.mjs "$DL/src"
//
// Needs the ffmpeg binary (FFMPEG, else ~/ffmpeg-bin/ffmpeg, else ffmpeg on the PATH) to decode and encode; the pixel
// work is plain JavaScript on raw RGB. Each pack:
//   color.webp   1024², the scan's albedo, its large blotches flattened (so a tile's repeat does not show; the shader
//                adds its own large-scale drift), saturated green-yellow (baked lichen and moss) pulled to grey, and
//                its finest grain softened a little (half a texel) so the WebP fits the pack's budget.
//   normal.jpg   512², OpenGL convention (+Y up), 4:4:4 so no channel is smeared into another. A 1024² normal map of
//                bark is noise to an encoder (300+ KB); at 512² it still holds every ridge and crack, and the colour at
//                1024² carries the fine grain.
//   data.jpg     512², height in R (stretched to the full range), roughness in G, ambient occlusion in B, 4:4:4.
//   color-512.jpg  the phone tier's colour (with normal.jpg and data.jpg), and the GLB's.
//   orm-512.jpg  for GLB embedding, glTF's convention: occlusion R, roughness G, metalness B (0).
// Run again from the same downloads and the packs come out the same.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = process.argv[2] ?? join(process.env.TMPDIR ?? '/tmp', 'barkdl/src');
const FF = process.env.FFMPEG ?? (existsSync(join(homedir(), 'ffmpeg-bin/ffmpeg')) ? join(homedir(), 'ffmpeg-bin/ffmpeg') : 'ffmpeg');

/** Which scan each bark type wears (types not listed stay procedural: no CC0 birch scan with single-image downloads). */
export const PACKS = {
  // (bark_brown_02's knots, as [x, y, radius, dy] in tile fractions: each covered by the bark dy along the same
  // column, so ridges carry on through; a knot in a tile every tree shares reads as the same knot on every tree)
  furrowed: { id: 'bark_brown_02', author: 'Rob Tuytel', patch: [[0.645, 0.6, 0.085, -0.3], [0.84, 0.52, 0.075, -0.3], [0.1, 0.73, 0.075, 0.2], [0.17, 0.37, 0.06, -0.22], [0.51, 0.25, 0.06, 0.2], [0.45, 0.76, 0.05, 0.16]] },
  // (terrace: the pine's plates stepped, each flake a flat shelf above the one under it)
  plated: { id: 'pine_bark', author: 'Dimitrios Savva', terrace: true },
  stringy: { id: 'bark_willow_02', author: 'Charlotte Baglioni' },
  smooth: { id: 'chinese_hackberry_bark', author: 'Charlotte Baglioni' },
};

/** Decodes an image, resized to n×n, as raw rgb24. */
function read(file, n) {
  return execFileSync(FF, ['-v', 'error', '-i', file, '-vf', `scale=${n}:${n}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
}
/** Encodes raw rgb24 n×n: .webp (lossy, q) or .jpg (4:4:4 when `full`, quality as ffmpeg's qscale 2..31). */
/** The 512 colour made neutral and bright: each channel scaled (in linear light) so the means are equal and as high
 * as they go with the brightest 0.5% of each channel still under white. A GLB's base colour factor can only darken
 * (glTF holds it to 0..1), so a dark brown scan could never be tinted up to a pale grey beech in a GLB; from a bright
 * neutral one, factor = recipe colour / this mean lands on it. Its mean is BARK_PACK's `mean512`
 * (@foliage/three bark.ts); the shader's tint works from whichever mean the loaded picture has. */
export function neutral(rgb) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)), enc = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  const L = Array.from({ length: 256 }, (_, i) => lin(i / 255)), mean = [0, 0, 0], hi = [0, 0, 0], N = rgb.length / 3;
  for (let k = 0; k < 3; k++) {
    const v = new Float64Array(N);
    for (let p = 0; p < N; p++) { v[p] = L[rgb[p * 3 + k]]; mean[k] += v[p] / N; }
    v.sort(); hi[k] = v[Math.floor(N * 0.995)];
  }
  const M = Math.min(...mean.map((m, k) => m / hi[k])), out = new Uint8Array(rgb.length);
  for (let p = 0; p < rgb.length; p++) out[p] = Math.round(255 * enc(Math.min(1, L[rgb[p]] * M / mean[p % 3])));
  return out;
}
function write(file, rgb, n, { q = 80, full = false, soft = 0 } = {}) {
  const enc = file.endsWith('.webp')
    ? [...(soft ? ['-vf', `gblur=sigma=${soft}`] : []), '-c:v', 'libwebp', '-quality', String(q), '-compression_level', '6', '-preset', 'picture']
    : ['-c:v', 'mjpeg', '-pix_fmt', full ? 'yuvj444p' : 'yuvj420p', '-q:v', String(q)];
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${n}x${n}`, '-i', '-', ...enc, '-frames:v', '1', file], { input: rgb });
}

/** A wrapped box blur of one channel (float), radius r, twice (near a Gaussian). */
function blur(a, n, r) {
  let src = a, dst = new Float32Array(a.length);
  for (let pass = 0; pass < 4; pass++) {
    const horiz = pass % 2 === 0;
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[horiz ? j * n + ((k + n) % n) : ((k + n) % n) * n + j];
      for (let i = 0; i < n; i++) {
        dst[horiz ? j * n + i : i * n + j] = s / (2 * r + 1);
        const add = (i + r + 1) % n, sub = (i - r + n) % n;
        s += src[horiz ? j * n + add : add * n + j] - src[horiz ? j * n + sub : sub * n + j];
      }
    }
    [src, dst] = [dst, src];
  }
  return src;
}

/** One radix-2 FFT, in place, on n complex numbers at re/im[o + k * st] (inverse: conjugate twiddles, no scaling). */
function fft(re, im, o, st, n, inv) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = o + i * st, b = o + j * st; [re[a], re[b]] = [re[b], re[a]]; [im[a], im[b]] = [im[b], im[a]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = o + (i + k) * st, b = o + (i + k + len / 2) * st;
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
function fft2(re, im, n, inv) {
  for (let r = 0; r < n; r++) fft(re, im, r * n, 1, n, inv);
  for (let c = 0; c < n; c++) fft(re, im, c, n, n, inv);
}
/** A height from a tiling normal map (rgb24, OpenGL +Y up), by least-squares integration of its slopes in the
 * Fourier domain: Frankot and Chellappa, "A Method for Enforcing Integrability in Shape from Shading Algorithms",
 * IEEE PAMI 10(4), 1988. The tile wraps, so the FFT's periodicity is exact. Frequencies under 2 cycles a tile dropped. */
function integrateNormals(nor, n) {
  const N = n * n, pr = new Float64Array(N), pi = new Float64Array(N), qr = new Float64Array(N), qi = new Float64Array(N);
  for (let p = 0; p < N; p++) {
    const nx = nor[p * 3] / 127.5 - 1, ny = nor[p * 3 + 1] / 127.5 - 1, nz = Math.max(0.2, nor[p * 3 + 2] / 127.5 - 1);
    pr[p] = -nx / nz; qr[p] = ny / nz; // (dh/dx along columns; dh/drow, rows going down while +Y is up)
  }
  fft2(pr, pi, n, false); fft2(qr, qi, n, false);
  const hr = new Float64Array(N), hi = new Float64Array(N), d0 = (HIGH_PASS * 2 * Math.PI / n) ** 2;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const u = (c < n / 2 ? c : c - n) * 2 * Math.PI / n, v = (r < n / 2 ? r : r - n) * 2 * Math.PI / n, d = u * u + v * v, p = r * n + c;
    if (Math.hypot(c < n / 2 ? c : c - n, r < n / 2 ? r : r - n) < 2) continue;
    // H = -i (u P + v Q) / (u² + v²)
    const sr = u * pr[p] + v * qr[p], si = u * pi[p] + v * qi[p];
    // (and the broad swells damped by a high-pass at HIGH_PASS cycles a tile: the trunk's form is geometry, and the
    // march needs its range spent on ridges and cracks)
    const g = 1 / (d + d0);
    hr[p] = si * g; hi[p] = -sr * g;
  }
  fft2(hr, hi, n, true);
  return Float32Array.from(hr, (x) => x / N);
}

// How much of the displacement map's ridge-scale band joins the integrated normal map's height (in standard deviations).
const MIX_DISP = 0.35, HIGH_PASS = 7;

// Encoder settings: WebP quality for the colour and how much it is softened first (sigma, texels), JPEG qscale for
// the normal map (lower is finer).
const Q = { color: 46, soft: 0.6, normal: 11 };

/** Covers each [x, y, r, dy] (tile fractions) of an rgb24 tile with the texels dy along the same column, feathered
 * over the outer half of an ellipse r wide and 1.5 r tall; wraps. */
function patch(buf, n, list) {
  for (const [cx, cy, r, dy] of list) {
    const rx = r * n, ry = 1.5 * r * n, sy = Math.round(dy * n);
    for (let y = Math.floor(cy * n - ry); y <= cy * n + ry; y++) for (let x = Math.floor(cx * n - rx); x <= cx * n + rx; x++) {
      const d = Math.hypot((x - cx * n) / rx, (y - cy * n) / ry);
      if (d >= 1) continue;
      const w = d < 0.5 ? 1 : 1 - (d - 0.5) / 0.5, k = w * w * (3 - 2 * w);
      const p = (((y % n) + n) % n) * n + (((x % n) + n) % n), q = ((((y + sy) % n) + n) % n) * n + (((x % n) + n) % n);
      for (let c = 0; c < 3; c++) buf[p * 3 + c] += (buf[q * 3 + c] - buf[p * 3 + c]) * k;
    }
  }
}

function pack(type, { id, patch: knots, terrace }) {
  const dir = join(SRC, id), out = join(ROOT, 'assets/bark', type);
  mkdirSync(out, { recursive: true });
  for (const n of [1024, 512]) {
    const N = n * n, col = read(join(dir, 'Diffuse.jpg'), n), nor = read(join(dir, 'nor_gl.jpg'), n);
    const disp = read(join(dir, 'Displacement.jpg'), n), rough = read(join(dir, 'Rough.jpg'), n), ao = read(join(dir, 'AO.jpg'), n);
    if (knots) for (const b of [col, nor, disp, rough, ao]) patch(b, n, knots);
    // Colour: lichen and moss baked into the scan (strong green-yellow) pulled most of the way to grey, so the shader's
    // own lichen layer decides where lichen goes; then the large blotches (luminance blurred over a sixth of the tile)
    // divided out by 75%, so a repeat does not show as the same dark patch again and again.
    const lum = new Float32Array(N);
    for (let p = 0; p < N; p++) {
      let r = col[p * 3], g = col[p * 3 + 1], b = col[p * 3 + 2];
      // (green-yellow: hue past about 50°, the green channel at or over the red; weighted by saturation)
      const y = 0.3 * r + 0.55 * g + 0.15 * b, mx = Math.max(r, g, b), sat = mx > 0 ? (mx - Math.min(r, g, b)) / mx : 0;
      const hueW = Math.max(0, Math.min(1, (g - r * 0.82) / (0.12 * mx + 1))) * (g > b ? 1 : 0);
      const green = hueW * Math.max(0, Math.min(1, (sat - 0.12) / 0.18));
      r += (y * 1.04 - r) * 0.9 * green; g += (y - g) * 0.9 * green; b += (y * 0.92 - b) * 0.9 * green;
      col[p * 3] = r; col[p * 3 + 1] = g; col[p * 3 + 2] = b;
      lum[p] = 0.3 * r + 0.55 * g + 0.15 * b + 1;
    }
    const low = blur(lum, n, Math.round(n / 12));
    let mean = 0; for (let p = 0; p < N; p++) mean += low[p]; mean /= N;
    for (let p = 0; p < N; p++) { const k = Math.pow(mean / low[p], 0.75); for (let c = 0; c < 3; c++) col[p * 3 + c] = Math.min(255, col[p * 3 + c] * k); }
    // Height: the slopes broader than a ridge mostly taken out (the trunk's own form is geometry), then stretched so 0.5% of texels
    // are at 0 and 0.5% at 1: the parallax march needs the full range.
    // The sets' displacement maps are blurred (made for tessellation), so the crisp ridges come from the normal map,
    // integrated to a height; the displacement's own ridge-scale band is added on top for the chunky shapes.
    const hn = integrateNormals(nor, n), hd = new Float32Array(N);
    for (let p = 0; p < N; p++) hd[p] = disp[p * 3];
    const hl = blur(hd, n, Math.round(n / 24));
    for (let p = 0; p < N; p++) hd[p] -= 0.85 * hl[p];
    const sd = (a) => { let m = 0, v = 0; for (const x of a) m += x; m /= a.length; for (const x of a) v += (x - m) ** 2; return Math.sqrt(v / a.length) || 1; };
    const sn = sd(hn), sdd = sd(hd), h = new Float32Array(N);
    for (let p = 0; p < N; p++) h[p] = hn[p] / sn + MIX_DISP * hd[p] / sdd;
    const sorted = Float32Array.from(h).sort(), lo = sorted[Math.floor(N * 0.005)], hi = sorted[Math.floor(N * 0.995)];
    // (AO: the scan's own, or, where a set's AO is blank, the height's cavities)
    let aoMin = 255; for (let p = 0; p < N; p++) aoMin = Math.min(aoMin, ao[p * 3]);
    const data = Buffer.alloc(N * 3), orm = Buffer.alloc(N * 3);
    const hb = aoMin > 200 ? blur(h, n, Math.max(2, n >> 7)) : null;
    for (let p = 0; p < N; p++) {
      let hv = Math.max(0, Math.min(1, (h[p] - lo) / (hi - lo)));
      // (terraced: five shelves, each flat over most of its span and rising in a steep step, kept half and half
      // with the scan's own height so the flakes' ragged edges stay; contrast up so the shelves read under the march)
      if (terrace) { const t = hv * 5, f = t - Math.floor(t), st = (Math.floor(t) + (f < 0.7 ? 0 : (f - 0.7) / 0.3)) / 5; hv = Math.max(0, Math.min(1, 0.5 * (hv + st) * 1.15 - 0.05)); }
      const occ = hb ? Math.max(0, Math.min(255, 255 - 4 * Math.max(0, hb[p] - h[p]) * 255 / (hi - lo))) : ao[p * 3];
      data[p * 3] = Math.round(hv * 255); data[p * 3 + 1] = rough[p * 3]; data[p * 3 + 2] = occ;
      orm[p * 3] = occ; orm[p * 3 + 1] = rough[p * 3]; orm[p * 3 + 2] = 0;
    }
    if (n === 1024) {
      write(join(out, 'color.webp'), col, n, { q: Q.color, soft: Q.soft });
    } else {
      write(join(out, 'color-512.jpg'), neutral(col), n, { q: 7 });
      write(join(out, 'normal.jpg'), nor, n, { q: Q.normal, full: true });
      write(join(out, 'data.jpg'), data, n, { q: 9, full: true });
      write(join(out, 'orm-512.jpg'), orm, n, { q: 7, full: true });
    }
  }
  const kb = (f) => statSync(join(out, f)).size / 1024;
  const main = ['color.webp', 'normal.jpg', 'data.jpg'], phone = ['color-512.jpg', 'normal.jpg', 'data.jpg', 'orm-512.jpg'];
  console.log(`${type.padEnd(9)} ${id.padEnd(24)} pack ${main.reduce((s, f) => s + kb(f), 0).toFixed(1)} KB (${main.map((f) => `${f} ${kb(f).toFixed(0)}`).join(', ')}); 512 ${phone.reduce((s, f) => s + kb(f), 0).toFixed(1)} KB`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) for (const [type, p] of Object.entries(PACKS)) pack(type, p);
