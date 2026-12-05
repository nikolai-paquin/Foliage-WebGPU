// Builds the scanned ground packs under assets/ground/<name>/ from CC0 photoscanned ground sets (Poly Haven, all
// assets CC0; each asset's page says "CC0 1.0 Universal"), the way scripts/bark-pack.mjs builds the bark packs, and
// holds the image helpers the pack scripts share (scripts/leaf-pack.mjs imports them). The originals stay out of
// git; fetch them first, into a scratch folder under the system temp dir:
//
//   UA="Mozilla/5.0 (texture-fetch)"; DL="$TMPDIR/t801/ground"
//   for id in forest_leaves_02 dry_decay_leaves forest_ground_04 dry_ground_01 farm_soil brown_mud_02 snow_02 \
//             rocks_ground_02 dry_ground_rocks dense_sand; do
//     mkdir -p "$DL/$id"; curl -s -A "$UA" "https://api.polyhaven.com/files/$id" -o "$DL/files_$id.json"
//     for m in Diffuse nor_gl Displacement Rough AO; do
//       u=$(node -e 'const f=require(process.argv[1])[process.argv[2]];console.log(f?f["2k"].jpg.url:"")' "$DL/files_$id.json" $m)
//       [ -n "$u" ] && curl -s -A "$UA" "$u" -o "$DL/$id/$m.jpg"
//     done
//   done
//   node scripts/texture-pack.mjs "$DL"            (every pack)
//   node scripts/texture-pack.mjs "$DL" sand       (only these packs, comma-separated: the others are left as they are)
//
// Needs ffmpeg (FFMPEG, else ~/ffmpeg-bin/ffmpeg, else ffmpeg on the PATH) to decode and encode; the pixel work is
// plain JavaScript on raw RGB. Each pack:
//   color.webp     1024², the scan's albedo with its large blotches flattened (so the tile's repeat does not show;
//                  the shader hex-tiles it too) and its finest grain softened a little so it fits the budget.
//   normal.jpg     512², OpenGL convention (+Y up), 4:4:4.
//   data.jpg       512², height in R (stretched to the full range), roughness in G, ambient occlusion in B, 4:4:4.
//   color-512.jpg  the phone tier's colour (with normal.jpg and data.jpg).
// Run again from the same downloads and the packs come out the same.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FF = process.env.FFMPEG ?? (existsSync(join(homedir(), 'ffmpeg-bin/ffmpeg')) ? join(homedir(), 'ffmpeg-bin/ffmpeg') : 'ffmpeg');

/** Which scan each ground pack wears, and the scenes it is for (scenes/<id>/scene.json, `ground.pack`). */
export const GROUND = {
  litter: { id: 'forest_leaves_02', author: 'Rob Tuytel', for: 'temperate forest, woodland edge, forest' },
  autumn: { id: 'dry_decay_leaves', author: 'Amal Kumar', for: 'autumn wood' },
  needles: { id: 'forest_ground_04', author: 'Rob Tuytel, Rico Cilliers', for: 'boreal, redwood grove' },
  dry: { id: 'dry_ground_01', author: 'Rob Tuytel', for: 'savanna' },
  soil: { id: 'farm_soil', author: 'Amal Kumar', for: 'wheat field, cottage garden, orchard, meadow' },
  mud: { id: 'brown_mud_02', author: 'Rob Tuytel', for: 'wetland' },
  snow: { id: 'snow_02', author: 'Rob Tuytel', for: 'winter' },
  rocky: { id: 'rocks_ground_02', author: 'Rob Tuytel', for: 'alpine meadow' },
  stony: { id: 'dry_ground_rocks', author: 'Rob Tuytel', for: 'mediterranean hillside' },
  sand: { id: 'dense_sand', author: 'Dimitrios Savva', for: 'coastal dunes, seabed' },
};

/** Decodes an image as raw rgb24, resized to w×h (h defaults to w; no size: as it is). */
export function read(file, w, h = w) {
  return execFileSync(FF, ['-v', 'error', '-i', file, ...(w ? ['-vf', `scale=${w}:${h}:flags=lanczos`] : []), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
}
/** Encodes raw rgb24 w×h: .webp (lossy at q, or lossless), .png, or .jpg (4:4:4 when `full`, ffmpeg qscale 2..31). */
export function write(file, rgb, w, { h = w, q = 80, full = false, soft = 0, lossless = false } = {}) {
  const enc = file.endsWith('.webp')
    ? [...(soft ? ['-vf', `gblur=sigma=${soft}`] : []), '-c:v', 'libwebp', ...(lossless ? ['-lossless', '1', '-compression_level', '6'] : ['-quality', String(q), '-compression_level', '6', '-preset', 'picture'])]
    : file.endsWith('.png') ? ['-c:v', 'png', '-pred', 'mixed']
    : ['-c:v', 'mjpeg', '-pix_fmt', full ? 'yuvj444p' : 'yuvj420p', '-q:v', String(q)];
  execFileSync(FF, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', '-', ...enc, '-frames:v', '1', file], { input: rgb });
}
/** A wrapped box blur of one float channel n×n, radius r, four passes (near a Gaussian). */
export function blur(a, n, r) {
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
export const kb = (f) => statSync(f).size / 1024;

// Encoder settings: WebP quality and softening (sigma, texels) of the colour, JPEG qscale of the normal and data maps.
const Q = { color: 50, soft: 0.5, normal: 10, data: 9 }, BUDGET_KB = 235;

function pack(name, { id }, SRC) {
  const dir = join(SRC, id), out = join(ROOT, 'assets/ground', name);
  mkdirSync(out, { recursive: true });
  let big, nor;
  for (const n of [1024, 512]) {
    const N = n * n, col = read(join(dir, 'Diffuse.jpg'), n);
    // (the large blotches, luminance blurred over a sixth of the tile, divided out by 70%: the repeat's tell)
    const lum = new Float32Array(N);
    for (let p = 0; p < N; p++) lum[p] = 0.3 * col[p * 3] + 0.55 * col[p * 3 + 1] + 0.15 * col[p * 3 + 2] + 1;
    const low = blur(lum, n, Math.round(n / 12));
    let mean = 0; for (let p = 0; p < N; p++) mean += low[p]; mean /= N;
    for (let p = 0; p < N; p++) { const k = Math.pow(mean / low[p], 0.7); for (let c = 0; c < 3; c++) col[p * 3 + c] = Math.min(255, col[p * 3 + c] * k); }
    if (n === 1024) { big = col; continue; }
    write(join(out, 'color-512.jpg'), col, n, { q: 6 });
    nor = read(join(dir, 'nor_gl.jpg'), n);
    // (height stretched so 0.5% of texels sit at 0 and 0.5% at 1; a set without AO takes it from the height's hollows)
    const disp = read(join(dir, 'Displacement.jpg'), n), rough = existsSync(join(dir, 'Rough.jpg')) ? read(join(dir, 'Rough.jpg'), n) : null;
    const ao = existsSync(join(dir, 'AO.jpg')) ? read(join(dir, 'AO.jpg'), n) : null;
    const h = Float32Array.from({ length: N }, (_, p) => disp[p * 3]);
    const sorted = Float32Array.from(h).sort(), lo = sorted[Math.floor(N * 0.005)], hi = Math.max(lo + 1, sorted[Math.floor(N * 0.995)]);
    const hb = ao ? null : blur(h, n, 4), data = Buffer.alloc(N * 3);
    for (let p = 0; p < N; p++) {
      data[p * 3] = Math.round(Math.max(0, Math.min(1, (h[p] - lo) / (hi - lo))) * 255);
      data[p * 3 + 1] = rough ? rough[p * 3] : 220;
      data[p * 3 + 2] = ao ? ao[p * 3] : Math.max(0, Math.min(255, 255 - 3 * Math.max(0, hb[p] - h[p])));
    }
    write(join(out, 'data.jpg'), data, n, { q: Q.data, full: true });
  }
  // (the colour and normal encoded, then coarser and coarser until the pack fits its budget with a little to spare)
  const main = ['color.webp', 'normal.jpg', 'data.jpg'];
  for (let step = 0; step < 8; step++) {
    write(join(out, 'color.webp'), big, 1024, { q: Math.max(28, Q.color - 5 * step), soft: Q.soft + 0.12 * step });
    write(join(out, 'normal.jpg'), nor, 512, { q: Q.normal + 2 * step, full: true });
    if (main.reduce((s, f) => s + kb(join(out, f)), 0) <= BUDGET_KB) break;
  }
  const phone = ['color-512.jpg', 'normal.jpg', 'data.jpg'];
  console.log(`${name.padEnd(8)} ${id.padEnd(20)} pack ${main.reduce((s, f) => s + kb(join(out, f)), 0).toFixed(1)} KB (${main.map((f) => `${f} ${kb(join(out, f)).toFixed(0)}`).join(', ')}); 512 ${phone.reduce((s, f) => s + kb(join(out, f)), 0).toFixed(1)} KB`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const SRC = process.argv[2] ?? join(process.env.TMPDIR ?? '/tmp', 't801/ground');
  const only = process.argv[3]?.split(',');
  for (const [name, p] of Object.entries(GROUND)) if (!only || only.includes(name)) pack(name, p, SRC);
}
