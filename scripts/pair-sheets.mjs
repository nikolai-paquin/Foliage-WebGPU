#!/usr/bin/env node
// Pair sheets: sets two or more runs of the review tools side by side, to judge a change. Both read the views/<id>-<view>.png
// files a review run writes (scripts/review-sheets.mjs or scripts/joint-shots.mjs, into --out DIR/views).
//   node scripts/pair-sheets.mjs pair BEFORE_DIR AFTER_DIR OUT_PREFIX id,id view,view
//       one picture per id and view, OUT_PREFIX-<id>-<view>.png: the before and the after side by side, a 6 px gap
//   node scripts/pair-sheets.mjs grid OUT.png id view,view DIR_A DIR_B [DIR_C ...]
//       one picture: a row per view, a column per directory, each view halved in size
//   node scripts/pair-sheets.mjs --help
// To keep a "before" for later: copy a run's folder first (cp -R loop/shots/joint /tmp/before), change the code, run the tool again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const [mode, ...rest] = process.argv.slice(2);
if (!mode || mode === '--help' || mode === '-h') {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n'));
  process.exit(0);
}
// (pngjs is the repo's own dependency; resolved from the repo root so the script works from any folder)
const { PNG } = createRequire(fileURLToPath(new URL('../package.json', import.meta.url)))('pngjs');

if (mode === 'pair') {
  const [A, B, out, ids, views] = rest;
  if (!views) { console.error('usage: pair BEFORE_DIR AFTER_DIR OUT_PREFIX id,id view,view'); process.exit(2); }
  for (const id of ids.split(',')) for (const v of views.split(',')) {
    const fa = `${A}/views/${id}-${v}.png`, fb = `${B}/views/${id}-${v}.png`;
    if (!existsSync(fa) || !existsSync(fb)) { console.log('missing', id, v); continue; }
    const a = PNG.sync.read(readFileSync(fa)), b = PNG.sync.read(readFileSync(fb));
    const o = new PNG({ width: a.width + 6 + b.width, height: Math.max(a.height, b.height) });
    o.data.fill(255);
    PNG.bitblt(a, o, 0, 0, a.width, a.height, 0, 0);
    PNG.bitblt(b, o, 0, 0, b.width, b.height, a.width + 6, 0);
    writeFileSync(`${out}-${id}-${v}.png`, PNG.sync.write(o));
    console.log(`wrote ${out}-${id}-${v}.png`);
  }
} else if (mode === 'grid') {
  const [out, id, views, ...dirs] = rest;
  if (!dirs.length) { console.error('usage: grid OUT.png id view,view DIR_A DIR_B [DIR_C ...]'); process.exit(2); }
  // (a picture at half size: each output pixel the mean of 2 x 2)
  const half = (p) => { const o = new PNG({ width: p.width >> 1, height: p.height >> 1 }); for (let y = 0; y < o.height; y++) for (let x = 0; x < o.width; x++) for (let c = 0; c < 4; c++) { let s = 0; for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += p.data[((2 * y + dy) * p.width + 2 * x + dx) * 4 + c]; o.data[(y * o.width + x) * 4 + c] = s >> 2; } return o; };
  const vs = views.split(','), pics = vs.map((v) => dirs.map((d) => { const f = `${d}/views/${id}-${v}.png`; return existsSync(f) ? half(PNG.sync.read(readFileSync(f))) : null; }));
  const all = pics.flat().filter(Boolean);
  if (!all.length) { console.error('no pictures found'); process.exit(1); }
  const cw = Math.max(...all.map((p) => p.width)), rh = pics.map((r) => Math.max(0, ...r.filter(Boolean).map((p) => p.height)));
  const o = new PNG({ width: dirs.length * (cw + 4), height: rh.reduce((a, b) => a + b + 4, 0) });
  o.data.fill(255);
  let y = 0;
  pics.forEach((r, i) => { r.forEach((p, j) => p && PNG.bitblt(p, o, 0, 0, p.width, p.height, j * (cw + 4), y)); y += rh[i] + 4; });
  writeFileSync(out, PNG.sync.write(o));
  console.log(`wrote ${out}`);
} else { console.error(`unknown mode ${mode}; try --help`); process.exit(2); }
