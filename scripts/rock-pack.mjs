// Builds the scanned stone packs under assets/rock/<name>/ from CC0 Poly Haven rock scans (each asset's page says
// "CC0 1.0 Universal"), as scripts/texture-pack.mjs builds the ground packs and with its image helpers. The originals
// stay out of git; fetch them first, into a scratch folder under the system temp dir:
//
//   UA="Mozilla/5.0 (texture-fetch)"; DL="$TMPDIR/rock"
//   for id in rock_boulder_dry rock_face_03 mossy_rock; do
//     mkdir -p "$DL/$id"; curl -s -A "$UA" "https://api.polyhaven.com/files/$id" -o "$DL/files_$id.json"
//     for m in Diffuse Displacement Rough AO; do
//       u=$(node -e 'const f=require(process.argv[1])[process.argv[2]];console.log(f?f["2k"].jpg.url:"")' "$DL/files_$id.json" $m)
//       curl -s -A "$UA" "$u" -o "$DL/$id/$m.jpg"
//     done
//   done
//   node scripts/rock-pack.mjs "$DL"
//
// Each pack: color.webp (1024², large blotches flattened so the repeat does not show), color-512.jpg (phones), and
// data.jpg (512²: height in R, roughness in G, occlusion in B). No normal map: the stone shader (packages/three/src/
// solid.ts) reads the height by triplanar projection and turns it into a normal itself. It prints each pack's mean
// albedo (linear), which goes into ROCK_PACK in solid.ts.
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { read, write, blur, kb } from './texture-pack.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Which scan each stone pack wears. */
export const ROCK = {
  granite: { id: 'rock_boulder_dry', author: 'Dimitrios Savva, Rico Cilliers' },
  slate: { id: 'rock_face_03', author: 'Dario Barresi, Rico Cilliers' },
  mossy: { id: 'mossy_rock', author: 'Rob Tuytel' },
};
const BUDGET_KB = 200;
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };

function pack(name, { id }, SRC) {
  const dir = join(SRC, id), out = join(ROOT, 'assets/rock', name);
  mkdirSync(out, { recursive: true });
  let big;
  for (const n of [1024, 512]) {
    const N = n * n, col = read(join(dir, 'Diffuse.jpg'), n);
    const lum = new Float32Array(N);
    for (let p = 0; p < N; p++) lum[p] = 0.3 * col[p * 3] + 0.55 * col[p * 3 + 1] + 0.15 * col[p * 3 + 2] + 1;
    const low = blur(lum, n, Math.round(n / 10));
    let mean = 0; for (let p = 0; p < N; p++) mean += low[p]; mean /= N;
    for (let p = 0; p < N; p++) { const k = Math.pow(mean / low[p], 0.6); for (let c = 0; c < 3; c++) col[p * 3 + c] = Math.min(255, col[p * 3 + c] * k); }
    if (n === 1024) {
      big = col;
      const m = [0, 0, 0]; for (let p = 0; p < N; p++) for (let c = 0; c < 3; c++) m[c] += lin(col[p * 3 + c]) / N;
      console.log(`${name} mean ${m.map((x) => x.toFixed(4)).join(', ')}`);
      continue;
    }
    write(join(out, 'color-512.jpg'), col, n, { q: 6 });
    const disp = read(join(dir, 'Displacement.jpg'), n), rough = read(join(dir, 'Rough.jpg'), n), ao = existsSync(join(dir, 'AO.jpg')) ? read(join(dir, 'AO.jpg'), n) : null;
    const h = Float32Array.from({ length: N }, (_, p) => disp[p * 3]);
    const sorted = Float32Array.from(h).sort(), lo = sorted[Math.floor(N * 0.005)], hi = Math.max(lo + 1, sorted[Math.floor(N * 0.995)]);
    const data = Buffer.alloc(N * 3);
    for (let p = 0; p < N; p++) {
      data[p * 3] = Math.round(Math.max(0, Math.min(1, (h[p] - lo) / (hi - lo))) * 255);
      data[p * 3 + 1] = rough[p * 3];
      data[p * 3 + 2] = ao ? ao[p * 3] : 255;
    }
    write(join(out, 'data.jpg'), data, n, { q: 8, full: true });
  }
  for (let step = 0; step < 8; step++) {
    write(join(out, 'color.webp'), big, 1024, { q: Math.max(28, 55 - 5 * step), soft: 0.5 + 0.12 * step });
    if (['color.webp', 'data.jpg'].reduce((s, f) => s + kb(join(out, f)), 0) <= BUDGET_KB) break;
  }
  console.log(`${name.padEnd(8)} ${id.padEnd(18)} pack ${['color.webp', 'data.jpg'].reduce((s, f) => s + kb(join(out, f)), 0).toFixed(1)} KB; 512 ${['color-512.jpg', 'data.jpg'].reduce((s, f) => s + kb(join(out, f)), 0).toFixed(1)} KB`);
}

const SRC = process.argv[2] ?? join(process.env.TMPDIR ?? '/tmp', 'rock');
for (const [name, p] of Object.entries(ROCK)) pack(name, p, SRC);
