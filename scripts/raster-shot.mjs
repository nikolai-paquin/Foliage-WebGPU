// Shoots raster.html. node raster-shot.mjs "<query>" <js-steps.json>
// steps: [["shot", name, mode, px, view, tint], ["bench", mode, px, view, frames], ["diff", nameA, nameB, out],
//         ["side", nameLeft, nameRight, out] (two shots side by side, one picture)]
// RASTER_DIST=<folder>: serve the page from a built copy (vite build of raster.html) through the browser's request
// interception instead of the dev server (no server is started); for when the dev server on 5284 is not running.
const ROOT = new URL('..', import.meta.url).pathname.replace(/%20/g, ' ');
const { chromium } = await import(ROOT + 'node_modules/playwright/index.mjs');
const { PNG } = await import(ROOT + 'node_modules/pngjs/lib/png.js');
const { writeFileSync, readFileSync, mkdirSync } = await import('node:fs');
const [query, stepsArg] = process.argv.slice(2);
const steps = JSON.parse(stepsArg);
const out = ROOT + 'loop/shots/gpu/';
// (PREFIX: the pictures' name prefix, default raster-)
const PREFIX = process.env.PREFIX ?? 'raster-';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`${m.type()}: ${m.text().slice(0, 2500)}`); });
page.on('pageerror', (e) => console.log('page error:', e.message.slice(0, 1500)));
if (process.env.RASTER_DIST) {
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', wasm: 'application/wasm' };
  await page.route('http://localhost:5284/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = process.env.RASTER_DIST + (path === '/' ? '/raster.html' : path);
    try { route.fulfill({ body: readFileSync(file), contentType: types[file.split('.').pop()] ?? 'application/octet-stream' }); } catch { route.fulfill({ status: 404, body: 'not found' }); }
  });
}
const t0 = Date.now();
await page.goto(`http://localhost:5284/raster.html?${query}`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 600000 });
console.log('ready in', Date.now() - t0, 'ms;', await page.evaluate(() => document.getElementById('hud').textContent));
const shots = {};
const runStep = async (s) => {
  if (s[0] === 'shot') {
    const [, name, mode, px, view, tint] = s;
    await page.evaluate(async ([mode, px, view, tint]) => { const R = window.__raster; R.view(view); R.set(mode, px ?? undefined); R.raster.tint.value = tint ? 0.85 : 0; for (let i = 0; i < 3; i++) await R.draw(); await R.show(); }, [mode, px, view, tint]);
    console.log(name, await page.evaluate(() => document.getElementById('hud').textContent));
    await page.evaluate(() => { document.getElementById('hud').style.display = 'none'; });
    const png = await page.screenshot();
    await page.evaluate(() => { document.getElementById('hud').style.display = ''; });
    writeFileSync(`${out}${PREFIX}${name}.png`, png);
    shots[name] = PNG.sync.read(png);
  } else if (s[0] === 'bench') {
    const [, mode, px, view, frames] = s;
    const r = await page.evaluate(async ([mode, px, view, frames]) => { const R = window.__raster; R.view(view); R.set(mode, px ?? undefined); await R.draw(); return R.bench(frames); }, [mode, px, view, frames]);
    console.log('BENCH', view, JSON.stringify(r));
  } else if (s[0] === 'side') {
    const [, a, b, name] = s, A = shots[a], B = shots[b];
    const d = new PNG({ width: A.width * 2 + 8, height: A.height });
    d.data.fill(255);
    for (let y = 0; y < A.height; y++) {
      A.data.copy(d.data, (y * d.width) * 4, y * A.width * 4, (y + 1) * A.width * 4);
      B.data.copy(d.data, (y * d.width + A.width + 8) * 4, y * B.width * 4, (y + 1) * B.width * 4);
    }
    writeFileSync(`${out}${PREFIX}${name}.png`, PNG.sync.write(d));
  } else if (s[0] === 'diff') {
    const [, a, b, name] = s, A = shots[a], B = shots[b];
    const d = new PNG({ width: A.width, height: A.height });
    let sum = 0, big = 0;
    for (let i = 0; i < A.data.length; i += 4) {
      const e = (Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2])) / 3;
      sum += e; if (e > 24) big++;
      const v = Math.min(255, e * 4);
      d.data[i] = v; d.data[i + 1] = v; d.data[i + 2] = v; d.data[i + 3] = 255;
    }
    writeFileSync(`${out}${PREFIX}${name}.png`, PNG.sync.write(d));
    console.log(`DIFF ${a} vs ${b}: mean ${(sum / (A.data.length / 4)).toFixed(2)} of 255, pixels off by more than 24: ${(100 * big / (A.data.length / 4)).toFixed(2)}%`);
  }
};
for (const s of steps) {
  for (let tries = 0; tries < 3; tries++) {
    try { await runStep(s); break; } catch (e) {
      console.log('RETRY', s.join(' '), e.message.slice(0, 120));
      await page.waitForTimeout(3000);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 600000 }).catch(() => {});
    }
  }
}
await browser.close();
