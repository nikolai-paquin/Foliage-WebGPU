// Builds the scanned leaf packs under assets/leaf/<name>/ from CC0 leaf atlases (ambientCG "Leaf Set" assets, all
// CC0 1.0 Universal, as each asset's page says), laid out to the project's leaf atlas (LEAF_ATLAS_GRID × 4 cells,
// the 2 × 2 block at the lower left single leaves, the rest twig clusters) so the generator's UVs keep working.
// The originals stay out of git; fetch them first (zips of image maps), into a scratch folder under the system temp
// dir, unpacking the image files only:
//
//   UA="Mozilla/5.0 (texture-fetch)"; DL="$TMPDIR/t801"; mkdir -p "$DL/zips" "$DL/acg"
//   for id in LeafSet010 LeafSet016 LeafSet023 LeafSet014 LeafSet013 LeafSet022; do
//     curl -sL -A "$UA" "https://ambientcg.com/get?file=${id}_1K-JPG.zip" -o "$DL/zips/$id.zip"
//     unzip -qo "$DL/zips/$id.zip" '*.jpg' -d "$DL/acg/$id"
//   done
//   npm run -s build && node scripts/leaf-pack.mjs "$DL/acg"
//
// Per pack:
//   1. The scan's leaves cut out: connected parts of its opacity map (specks, and leaves cut by the image's edge,
//      dropped), each one's stalk end found (the part's point farthest from its centre against the set's tip
//      direction), its axis from there through its centre, and its edge colour replaced by its own inside colour
//      (the scan's background bleeds into the edge texels).
//   2. Each leaf normalised as a sprite: stalk end at the bottom centre of a cell, tip at the top centre, as wide as
//      it is (kept inside the cell); its normal map turned with it; its thickness from the scan's scattering
//      (translucency) map where the set has one, else from its veins (the colour's fine light lines).
//   3. The atlas painted by @foliage/three's paintLeafAtlas with those sprites in place of painted leaves: the four
//      single cells show four leaves, the twelve cluster cells arrange them on a painted twig by the painter's own
//      cluster layout (the species' recipe's cluster size, divergence and leaves per node).
//   4. Colour dilated under the transparent texels (so filtering and mips never pull in a dark fringe).
// Files:
//   color.webp       1024², the colour (RGB, dilated)              data.webp      1024², R coverage, G thickness
//   normal.webp      512², tangent-space normal, OpenGL (+Y up)
//   color-512.webp, data-512.webp   the phone tier's (with normal.webp)
//   glb-color.png    512² RGBA palette PNG, as the GLB exporter stores a leaf atlas; glb-normal.png 128² RGB
// Run again from the same downloads and the packs come out the same.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { read, write, kb } from './texture-pack.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Which scan each pack is cut from, the recipe whose cluster layout it uses, and where the set's tips point
 * ([x, y] in image pixels, y down). Species with no good CC0 scan stay painted (fern, grass, needles). */
export const LEAVES = {
  maple: { id: 'LeafSet010', recipe: 'tree/broadleaf', tip: [0, -1], method: 'PBR approximated from a scan' },
  oak: { id: 'LeafSet016', recipe: 'tree/oak', tip: [0, -1], method: 'photogrammetry' },
  birch: { id: 'LeafSet023', recipe: 'tree/birch', tip: [1, 0], method: 'photogrammetry' },
  beech: { id: 'LeafSet014', recipe: 'tree/beech', tip: [0, -1], method: 'photogrammetry' },
  willow: { id: 'LeafSet013', recipe: 'tree/willow', tip: [0, -1], method: 'PBR procedural (from a photograph)' },
  broadleaf: { id: 'LeafSet022', recipe: 'tree/apple', tip: [0, -1], method: 'multi-angle photographs' },
};
const S = 1024;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** The leaves of a scanned set as sprites: sprite(k, x, y) for paintLeafAtlas, and the leaves' mean colour. */
function cutLeaves(dir, id, tip) {
  const f = (m) => join(dir, `${id}_1K-JPG_${m}.jpg`);
  const col = read(f('Color'), S), op = read(f('Opacity'), S), nor = read(f('NormalGL'), S);
  const scat = existsSync(f('Scattering')) ? read(f('Scattering'), S) : null;
  const N = S * S, alpha = new Float32Array(N);
  for (let p = 0; p < N; p++) alpha[p] = op[p * 3] / 255;
  // (connected parts of the opacity over one half, 4-connected, by flood fill)
  const label = new Int32Array(N).fill(-1), parts = [];
  for (let p0 = 0; p0 < N; p0++) {
    if (label[p0] >= 0 || alpha[p0] < 0.5) continue;
    const k = parts.length, stack = [p0], px = [];
    label[p0] = k;
    let edge = false;
    while (stack.length) {
      const p = stack.pop(), x = p % S, y = (p / S) | 0;
      px.push(p);
      if (x === 0 || y === 0 || x === S - 1 || y === S - 1) edge = true;
      for (const q of [x > 0 ? p - 1 : -1, x < S - 1 ? p + 1 : -1, y > 0 ? p - S : -1, y < S - 1 ? p + S : -1]) if (q >= 0 && label[q] < 0 && alpha[q] >= 0.5) { label[q] = k; stack.push(q); }
    }
    parts.push({ k, px, edge });
  }
  // (the soft edge texels, under one half, join the part next to them)
  for (let pass = 0; pass < 3; pass++) for (let p = 0; p < N; p++) {
    if (label[p] >= 0 || alpha[p] < 0.02) continue;
    const x = p % S, y = (p / S) | 0;
    for (const q of [x > 0 ? p - 1 : -1, x < S - 1 ? p + 1 : -1, y > 0 ? p - S : -1, y < S - 1 ? p + S : -1]) if (q >= 0 && label[q] >= 0) { label[p] = label[q]; break; }
  }
  const big = parts.filter((P) => !P.edge && P.px.length > N * 0.012).sort((a, b) => b.px.length - a.px.length).slice(0, 9);
  // Edge colour: each texel under 0.9 coverage takes the colour of the part's inside, spread outward texel by texel.
  const rgb = Float32Array.from(col, (v) => v / 255), inside = new Uint8Array(N);
  for (let p = 0; p < N; p++) inside[p] = alpha[p] > 0.9 ? 1 : 0;
  for (let pass = 0; pass < 10; pass++) {
    const next = inside.slice();
    for (let p = 0; p < N; p++) {
      if (inside[p] || label[p] < 0) continue;
      const x = p % S, y = (p / S) | 0;
      let r = 0, g = 0, b = 0, n = 0;
      for (const q of [x > 0 ? p - 1 : -1, x < S - 1 ? p + 1 : -1, y > 0 ? p - S : -1, y < S - 1 ? p + S : -1]) if (q >= 0 && inside[q] && label[q] === label[p]) { r += rgb[q * 3]; g += rgb[q * 3 + 1]; b += rgb[q * 3 + 2]; n++; }
      if (n) { rgb[p * 3] = r / n; rgb[p * 3 + 1] = g / n; rgb[p * 3 + 2] = b / n; next[p] = 1; }
    }
    inside.set(next);
  }
  // Thickness without a scattering map: veins as the colour's fine light lines (luminance over its 4-texel blur).
  const lum = new Float32Array(N), thick = new Float32Array(N);
  for (let p = 0; p < N; p++) lum[p] = 0.3 * rgb[p * 3] + 0.6 * rgb[p * 3 + 1] + 0.1 * rgb[p * 3 + 2];
  const lb = new Float32Array(N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let s = 0, n = 0;
    for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < S && yy < S) { s += lum[yy * S + xx]; n++; } }
    lb[y * S + x] = s / n;
  }
  let scMean = 0, scN = 0;
  if (scat) for (let p = 0; p < N; p++) if (alpha[p] > 0.9) { scMean += scat[p * 3]; scN++; }
  scMean = scN ? scMean / scN / 255 : 0.5;
  for (let p = 0; p < N; p++) thick[p] = scat ? clamp01(0.3 + 0.9 * (scMean - scat[p * 3] / 255)) : clamp01(0.3 + 6 * Math.max(0, lum[p] - lb[p]));
  // Each leaf's frame: stalk end, axis (stalk end to centre), length and half-width in pixels.
  const frames = big.map((P) => {
    let cx = 0, cy = 0;
    for (const p of P.px) { cx += p % S; cy += (p / S) | 0; }
    cx /= P.px.length; cy /= P.px.length;
    let best = -1, bx = cx, by = cy;
    for (const p of P.px) {
      const dx = p % S - cx, dy = ((p / S) | 0) - cy, d = Math.hypot(dx, dy), back = -(dx * tip[0] + dy * tip[1]);
      if (back > 0.7 * d && back > best) { best = back; bx = p % S; by = (p / S) | 0; }
    }
    const len0 = Math.hypot(cx - bx, cy - by) || 1, ax = (cx - bx) / len0, ay = (cy - by) / len0, qx = -ay, qy = ax;
    let len = 0, half = 0;
    for (const p of P.px) { const dx = p % S - bx, dy = ((p / S) | 0) - by; len = Math.max(len, dx * ax + dy * ay); half = Math.max(half, Math.abs(dx * qx + dy * qy)); }
    // (cell units a pixel: the leaf from 0.02 to 0.975 of the cell, and never wider than the cell)
    const s = Math.min(0.955 / len, 0.47 / half);
    return { k: P.k, bx, by, ax, ay, qx, qy, s };
  });
  // Sampled bilinearly, only the leaf's own texels.
  const sprite = (i, x, y) => {
    const F = frames[i % frames.length], t = (y - 0.02) / F.s, u = (x - 0.5) / F.s;
    const fx = F.bx + F.ax * t + F.qx * u, fy = F.by + F.ay * t + F.qy * u;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), wx = fx - x0, wy = fy - y0;
    if (x0 < 0 || y0 < 0 || x0 >= S - 1 || y0 >= S - 1) return null;
    const out = [0, 0, 0, 0, 0, 0, 0];
    let wsum = 0;
    for (const [dx, dy, w] of [[0, 0, (1 - wx) * (1 - wy)], [1, 0, wx * (1 - wy)], [0, 1, (1 - wx) * wy], [1, 1, wx * wy]]) {
      const p = (y0 + dy) * S + x0 + dx;
      if (label[p] !== F.k) continue;
      const a = alpha[p] * w;
      out[3] += a; wsum += w;
      out[0] += rgb[p * 3] * w; out[1] += rgb[p * 3 + 1] * w; out[2] += rgb[p * 3 + 2] * w; out[6] += thick[p] * w;
      // (the scan's normal, image x right and y up, turned into the sprite's frame: x across, y up the leaf)
      const nx = nor[p * 3] / 127.5 - 1, ny = -(nor[p * 3 + 1] / 127.5 - 1), nz = Math.max(0.3, nor[p * 3 + 2] / 127.5 - 1);
      out[4] += ((nx * F.qx + ny * F.qy) / nz) * w; out[5] += ((nx * F.ax + ny * F.ay) / nz) * w;
    }
    if (out[3] < 0.004) return null;
    for (const c of [0, 1, 2, 4, 5, 6]) out[c] /= wsum;
    out[3] = smooth(0.25, 0.85, out[3]);
    return out;
  };
  let mr = 0, mg = 0, mb = 0, mn = 0;
  for (const P of big) for (const p of P.px) if (alpha[p] > 0.9) { mr += rgb[p * 3]; mg += rgb[p * 3 + 1]; mb += rgb[p * 3 + 2]; mn++; }
  return { sprite, count: frames.length, mean: [mr / mn, mg / mn, mb / mn] };
}

/** Pulls colour into every texel under half coverage from its covered neighbours (RGBA, size², in place), pass by
 * pass; what is left takes the covered texels' mean. */
function dilate(rgba, size) {
  const N = size * size, have = new Uint8Array(N);
  let mr = 0, mg = 0, mb = 0, mn = 0;
  for (let p = 0; p < N; p++) if (rgba[p * 4 + 3] >= 128) { have[p] = 1; mr += rgba[p * 4]; mg += rgba[p * 4 + 1]; mb += rgba[p * 4 + 2]; mn++; }
  for (let pass = 0; pass < 24; pass++) {
    const next = have.slice();
    for (let p = 0; p < N; p++) {
      if (have[p]) continue;
      const x = p % size, y = (p / size) | 0;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const q = yy * size + xx;
        if (have[q]) { r += rgba[q * 4]; g += rgba[q * 4 + 1]; b += rgba[q * 4 + 2]; n++; }
      }
      if (n) { rgba[p * 4] = r / n; rgba[p * 4 + 1] = g / n; rgba[p * 4 + 2] = b / n; next[p] = 1; }
    }
    have.set(next);
  }
  for (let p = 0; p < N; p++) if (!have[p]) { rgba[p * 4] = mr / mn; rgba[p * 4 + 1] = mg / mn; rgba[p * 4 + 2] = mb / mn; }
}

/** An RGBA (or its channels picked) as rgb24, rows flipped (the atlas's row 0 is v = 0, an image's row 0 its top),
 * box-shrunk by k. */
function rgbOf(src, size, pick, k = 1) {
  const n = size / k, out = Buffer.alloc(n * n * 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) { const ch = pick[c]; s += ch < 0 ? 0 : src[(((y * k + dy) * size) + x * k + dx) * 4 + ch]; }
    out[((n - 1 - y) * n + x) * 3 + c] = Math.round(s / (k * k));
  }
  return out;
}

async function pack(name, { id, recipe, tip }, SRC, three, exporter) {
  const out = join(ROOT, 'assets/leaf', name);
  mkdirSync(out, { recursive: true });
  const r = JSON.parse(readFileSync(join(ROOT, 'plants', recipe, 'recipe.json'), 'utf8'));
  const { sprite, count, mean } = cutLeaves(join(SRC, id), id, tip);
  const hex = '#' + mean.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
  const a = three.paintLeafAtlas({ ...three.leafAtlasOptions(r, S), colour: hex, blossom: 0, sprite, sprites: count });
  dilate(a.colour, S);
  write(join(out, 'color.webp'), rgbOf(a.colour, S, [0, 1, 2]), S, { q: 72 });
  write(join(out, 'color-512.webp'), rgbOf(a.colour, S, [0, 1, 2], 2), 512, { q: 70 });
  // (coverage and thickness, lossless: the alpha test cuts at a half, and a lossy edge would wobble)
  const data = new Uint8Array(S * S * 4);
  // (thickness in sixteen steps: it only scales the light through, and the steps keep the lossless file small)
  for (let p = 0; p < S * S; p++) { data[p * 4] = a.colour[p * 4 + 3]; data[p * 4 + 1] = a.colour[p * 4 + 3] < 8 ? 0 : Math.round(a.normal[p * 4 + 3] / 17) * 17; }
  write(join(out, 'data.webp'), rgbOf(data, S, [0, 1, -1]), S, { lossless: true });
  write(join(out, 'data-512.webp'), rgbOf(data, S, [0, 1, -1], 2), 512, { lossless: true });
  write(join(out, 'normal.webp'), rgbOf(a.normal, S, [0, 1, 2], 2), 512, { q: 78 });
  // (for GLB embedding: the exporter's own palette PNG of the 512 atlas, and a 128 normal map, as it stores its own)
  const c512 = new Uint8Array(512 * 512 * 4), rgb5 = rgbOf(a.colour, S, [0, 1, 2], 2), cov5 = rgbOf(data, S, [0, 0, 0], 2);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x), j = ((511 - y) * 512 + x) * 3; // (back to rows from v = 0: the exporter flips nothing)
    c512.set([rgb5[j], rgb5[j + 1], rgb5[j + 2], cov5[j] >= 128 ? 255 : 0], i * 4);
  }
  const q = exporter.quantizeRGBA(c512);
  writeFileSync(join(out, 'glb-color.png'), await exporter.encodeIndexedPNG(q.indices, q.palette, 512, 512));
  const n128 = rgbOf(a.normal, S, [0, 1, 2], 8), n128up = Buffer.alloc(n128.length);
  for (let y = 0; y < 128; y++) n128.copy(n128up, y * 384, (127 - y) * 384, (128 - y) * 384);
  writeFileSync(join(out, 'glb-normal.png'), await exporter.encodePNG(new Uint8Array(n128up), 128, 128, 3));
  const main = ['color.webp', 'data.webp', 'normal.webp'], phone = ['color-512.webp', 'data-512.webp', 'normal.webp'];
  console.log(`${name.padEnd(9)} ${id} ${count} leaves, mean ${hex}; pack ${main.reduce((s, f) => s + kb(join(out, f)), 0).toFixed(1)} KB (${main.map((f) => `${f} ${kb(join(out, f)).toFixed(0)}`).join(', ')}); 512 ${phone.reduce((s, f) => s + kb(join(out, f)), 0).toFixed(1)} KB; glb ${(kb(join(out, 'glb-color.png')) + kb(join(out, 'glb-normal.png'))).toFixed(1)} KB`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const SRC = process.argv[2] ?? join(process.env.TMPDIR ?? '/tmp', 't801/acg');
  const three = await import(pathToFileURL(join(ROOT, 'packages/three/dist/index.js')).href);
  const exporter = await import(pathToFileURL(join(ROOT, 'packages/export/dist/index.js')).href);
  for (const [name, p] of Object.entries(LEAVES)) if (!process.argv[3] || process.argv[3] === name) await pack(name, p, SRC, three, exporter);
}
