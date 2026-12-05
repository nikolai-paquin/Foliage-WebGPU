// Shoots voxel.html (T-1122). Usage:
//   node voxel-shot.mjs shot <name> "<query>"      one picture: loop/shots/gpu/voxel-<name>.png
//   node voxel-shot.mjs strip <name> "<query>"     6 distances, triangles left, voxels right, mean difference per pair
//   node voxel-shot.mjs bench "<query>"            prints window.__bench
const ROOT = new URL('..', import.meta.url).pathname.replace(/%20/g, ' ');
const { chromium } = await import(ROOT + 'node_modules/playwright/index.mjs');
const { PNG } = (await import(ROOT + 'node_modules/pngjs/lib/png.js')).default ? await import(ROOT + 'node_modules/pngjs/lib/png.js') : await import(ROOT + 'node_modules/pngjs/lib/png.js');
const { writeFileSync, mkdirSync } = await import('node:fs');
const [mode, a, b] = process.argv.slice(2);
const out = ROOT + 'loop/shots/gpu/';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`${m.type()}: ${m.text().slice(0, 1500)}`); });
page.on('pageerror', (e) => console.log('page error:', e.message.slice(0, 1500)));
const query = mode === 'bench' ? a : b;
const t0 = Date.now();
await page.goto(`http://localhost:5284/voxel.html?${query}`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 300000 });
console.log('ready in', Date.now() - t0, 'ms;', await page.evaluate(() => document.getElementById('hud').textContent));
if (mode === 'shot') {
  await page.waitForTimeout(500);
  writeFileSync(`${out}voxel-${a}.png`, await page.screenshot());
  console.log(`loop/shots/gpu/voxel-${a}.png`);
} else if (mode === 'bench') {
  console.log(JSON.stringify(await page.evaluate(() => window.__bench)));
} else if (mode === 'strip') {
  const heights = [200, 120, 80, 50, 32, 20], cellW = 260, cellH = 260;
  const sheet = new PNG({ width: cellW * 2 + 10, height: cellH * heights.length });
  sheet.data.fill(40);
  const rows = [];
  await page.evaluate(() => { document.getElementById('hud').style.display = 'none'; });
  // (the tone: the grown tree's mean colour over the voxels', linear, from the pixels each plainly covers at 560 px tall, held to 0.5..1.5)
  if (!process.argv.includes('--notone')) {
    const grab = async (show) => { const box = await page.evaluate(([s, px]) => window.__set(s, px), [show, 560]); await page.waitForTimeout(150); return PNG.sync.read(await page.screenshot({ clip: { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) } })); };
    const none = await grab('none'), lin = (c) => Math.pow(c / 255, 2.2);
    const mean = (img) => { const s = [0, 0, 0]; let n = 0; for (let i = 0; i < img.data.length; i += 4) { if (Math.abs(img.data[i] - none.data[i]) + Math.abs(img.data[i + 1] - none.data[i + 1]) + Math.abs(img.data[i + 2] - none.data[i + 2]) < 90) continue; for (let k = 0; k < 3; k++) s[k] += lin(img.data[i + k]); n++; } return s.map((x) => x / n); };
    const mt = mean(await grab('tri')), mv = mean(await grab('vox'));
    const tone = mt.map((x, k) => Math.min(1.5, Math.max(0.5, x / mv[k])));
    await page.evaluate((t) => window.__tone(t[0], t[1], t[2]), tone);
    console.log(`tone (grown over voxels, linear): ${tone.map((x) => x.toFixed(3)).join(', ')}`);
  }
  for (let r = 0; r < heights.length; r++) {
    const pics = [];
    let box;
    for (const show of ['tri', 'vox']) {
      box = await page.evaluate(([s, px]) => window.__set(s, px), [show, heights[r]]);
      await page.waitForTimeout(150);
      const clip = { x: Math.max(0, Math.floor(box.x)), y: Math.max(0, Math.floor(box.y)), width: Math.ceil(box.width), height: Math.ceil(box.height) };
      pics.push(PNG.sync.read(await page.screenshot({ clip })));
    }
    // (mean difference per channel over the crop, and over the pixels either picture covers: not sky or ground alone)
    const [p, q] = pics;
    let sum = 0, n = 0;
    for (let i = 0; i < p.data.length; i += 4) { for (let k = 0; k < 3; k++) sum += Math.abs(p.data[i + k] - q.data[i + k]); n++; }
    // (each crop scaled up by a whole factor to fit the strip's cell, nearest pixel, so a 20-pixel tree is seen as pixels)
    const f = Math.max(1, Math.floor(Math.min(cellW / p.width, cellH / p.height)));
    pics.forEach((img, side) => {
      const ox = side * (cellW + 10) + Math.floor((cellW - img.width * f) / 2), oy = r * cellH + Math.floor((cellH - img.height * f) / 2);
      for (let y = 0; y < img.height * f; y++) for (let x = 0; x < img.width * f; x++) {
        const s = ((Math.floor(y / f) * img.width) + Math.floor(x / f)) * 4, d = ((oy + y) * sheet.width + ox + x) * 4;
        if (ox + x < 0 || ox + x >= sheet.width || oy + y < 0 || oy + y >= sheet.height) continue;
        sheet.data[d] = img.data[s]; sheet.data[d + 1] = img.data[s + 1]; sheet.data[d + 2] = img.data[s + 2]; sheet.data[d + 3] = 255;
      }
    });
    rows.push(`${heights[r]} px tall (${box.pxPerCell.toFixed(2)} px a cell, ${box.distance.toFixed(0)} m): mean difference ${(sum / (3 * n)).toFixed(2)} of 255, crop ${p.width}x${p.height}, shown x${f}`);
  }
  writeFileSync(`${out}voxel-${a}.png`, PNG.sync.write(sheet));
  console.log(rows.join('\n'));
  console.log(`loop/shots/gpu/voxel-${a}.png`);
}
await browser.close();
