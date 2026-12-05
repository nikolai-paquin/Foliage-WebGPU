#!/usr/bin/env node
// Builds loop/shots/review-reference.png: for each plant that has a reference photograph (reference/<id>.jpg, CC0 or
// public domain, for judging by eye only), the photo on the left and the project's own picture of it
// (loop/shots/<id>.png) on the right, two pairs to a row. Run after `npm run gate` so the pictures are fresh.
//   npm run reference
// The project picture is the studio page at 900x640; only its stage (the plant on black) is used, cut out by CROP.
// JPEG is decoded by macOS's `sips` (to a temporary PNG); pngjs does the rest.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REF = join(ROOT, 'reference'), SHOTS = join(ROOT, 'loop/shots');
const CROP = { x: 216, y: 0, width: 356, height: 546 };
const W = 420, H = 380, GAP = 6, PAIRS = 2;

const ids = existsSync(REF) ? readdirSync(REF).filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4)).sort() : [];
const tmp = mkdtempSync(join(tmpdir(), 'foliage-reference-'));
const decode = (file, id) => {
  if (!file.endsWith('.jpg')) return PNG.sync.read(readFileSync(file));
  const out = join(tmp, `${id}.png`);
  execFileSync('sips', ['-s', 'format', 'png', file, '--out', out], { stdio: 'ignore' });
  return PNG.sync.read(readFileSync(out));
};
const crop = (img, r) => {
  const out = new PNG({ width: r.width, height: r.height });
  for (let y = 0; y < r.height; y++) img.data.copy(out.data, y * r.width * 4, ((r.y + y) * img.width + r.x) * 4, ((r.y + y) * img.width + r.x + r.width) * 4);
  return out;
};
// (an image scaled to sit inside a W by H cell, centred on dark grey; bilinear, 2x2 supersampled so shrinking stays smooth)
const paint = (sheet, img, ox, oy) => {
  const s = Math.min(W / img.width, H / img.height), w = Math.round(img.width * s), h = Math.round(img.height * s);
  const x0 = ox + Math.floor((W - w) / 2), y0 = oy + Math.floor((H - h) / 2);
  const at = (x, y, c) => img.data[(Math.min(img.height - 1, Math.max(0, y)) * img.width + Math.min(img.width - 1, Math.max(0, x))) * 4 + c];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = ((y0 + y) * sheet.width + x0 + x) * 4;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const fx = (x + (i + 0.5) / 2) / s - 0.5, fy = (y + (j + 0.5) / 2) / s - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        sum += (at(ix, iy, c) * (1 - tx) + at(ix + 1, iy, c) * tx) * (1 - ty) + (at(ix, iy + 1, c) * (1 - tx) + at(ix + 1, iy + 1, c) * tx) * ty;
      }
      sheet.data[o + c] = sum / 4;
    }
    sheet.data[o + 3] = 255;
  }
};

const pairs = ids.filter((id) => existsSync(join(SHOTS, `${id}.png`)));
const rows = Math.ceil(pairs.length / PAIRS), cell = (W + GAP) * 2;
const sheet = new PNG({ width: cell * PAIRS, height: rows * (H + GAP) });
for (let i = 0; i < sheet.data.length; i += 4) { sheet.data[i] = sheet.data[i + 1] = sheet.data[i + 2] = 22; sheet.data[i + 3] = 255; }
pairs.forEach((id, n) => {
  const ox = (n % PAIRS) * cell, oy = Math.floor(n / PAIRS) * (H + GAP);
  paint(sheet, decode(join(REF, `${id}.jpg`), id), ox, oy);
  paint(sheet, crop(decode(join(SHOTS, `${id}.png`), id), CROP), ox + W + GAP, oy);
});
writeFileSync(join(SHOTS, 'review-reference.png'), PNG.sync.write(sheet));
rmSync(tmp, { recursive: true, force: true });
console.log(`review-reference.png: ${pairs.length} pairs, reference left, project right, in reading order: ${pairs.join(', ')}`);
const lonely = ids.filter((id) => !pairs.includes(id));
if (lonely.length) console.log(`no project picture yet for: ${lonely.join(', ')}`);
