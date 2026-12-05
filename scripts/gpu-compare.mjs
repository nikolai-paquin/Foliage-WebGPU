// Side-by-side pictures for the WebGPU port: the same studio page drawn by WebGL (left) and by WebGPU (right), in one
// sheet, with a figure for how far apart they are. For the engineers porting a shader, and for the manager checking.
//
//   node scripts/gpu-compare.mjs <name> "<query>" [--page game.html] [--wait ms] [--soft] [--full]
//
//   <name>    the sheet is written to loop/shots/gpu/<name>.png (and <name>-gl.png, <name>-gpu.png beside it)
//   <query>   the page's address after the "?", without "gpu" (the script adds &gpu for the right-hand picture),
//             for example "plant=oak&shot" or "plant=oak&shot&zoom=4&look=trunk"
//   --page    another studio page than the main one (it must read &gpu itself)
//   --wait    extra milliseconds to wait after the page says it is ready (default 400)
//   --soft    WebGPU on the software adapter the gate will use (slower), instead of this Mac's graphics card
//   --full    the whole window, not only the stage
//
// It needs this project's dev server running on port 5284 (never 5184: that is the owner's other studio) and uses
// the Chromium that Playwright already has. It prints the page's errors and warnings, which is where a TSL shader
// that failed to compile shows up.
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2), flag = (f) => argv.includes(f), opt = (f, d) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : d);
const [name, query = ''] = argv.filter((a, i) => !a.startsWith('--') && !['--page', '--wait'].includes(argv[i - 1]));
if (!name) { console.error('usage: node scripts/gpu-compare.mjs <name> "<query>" [--page game.html] [--wait ms] [--soft] [--full]'); process.exit(2); }
const page = opt('--page', ''), wait = Number(opt('--wait', 400)), W = 1280, H = 800;
const out = join(ROOT, 'loop/shots/gpu');
mkdirSync(out, { recursive: true });

async function shoot(gpu) {
  const soft = gpu && flag('--soft');
  const browser = await chromium.launch(soft
    ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu'] }
    : { channel: 'chromium', args: ['--enable-unsafe-webgpu'] });
  const p = await browser.newPage({ viewport: { width: W, height: H } }), said = new Set();
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') said.add(`${m.type()}: ${m.text().slice(0, 600)}`); });
  p.on('pageerror', (e) => said.add(`page error: ${e.message.slice(0, 600)}`));
  const t0 = Date.now();
  await p.goto(`http://localhost:5284/${page}?${query}${gpu ? '&gpu' : ''}`);
  await p.waitForFunction(() => window.__ready === true, null, { timeout: 180000 }).catch(() => said.add('the page never set window.__ready (waited 180 s)'));
  await p.waitForTimeout(wait);
  const drewGpu = await p.evaluate(() => window.__gpu === true);
  const stage = flag('--full') ? null : await p.evaluate(() => { const c = document.querySelector('#stage') ?? document.querySelector('canvas'); const r = c?.getBoundingClientRect(); return r && r.width > 50 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; });
  const png = await p.screenshot(stage ? { clip: stage } : {});
  // A graceful close has hung for good under load (T-1147: the WebGL browser's close never returned, so the WebGPU
  // page was never opened and it read as a page stall): give it ten seconds and go on.
  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 10000))]);
  console.log(`${gpu ? 'WebGPU' : 'WebGL '}: ready in ${Date.now() - t0} ms${gpu ? (drewGpu ? '' : '  (!! the page did NOT draw through WebGPU)') : ''}`);
  for (const s of said) if (!/GPU stall due to ReadPixels/.test(s)) console.log('   ', s);
  return png;
}

const gl = await shoot(false), gpu = await shoot(true);
writeFileSync(join(out, `${name}-gl.png`), gl);
writeFileSync(join(out, `${name}-gpu.png`), gpu);
const a = PNG.sync.read(gl), b = PNG.sync.read(gpu);
const sheet = new PNG({ width: a.width + b.width, height: Math.max(a.height, b.height) });
PNG.bitblt(a, sheet, 0, 0, a.width, a.height, 0, 0);
PNG.bitblt(b, sheet, 0, 0, b.width, b.height, a.width, 0);
writeFileSync(join(out, `${name}.png`), PNG.sync.write(sheet));
// (how far apart: the mean difference per channel, 0..255, and the share of pixels more than 24 apart in any channel)
let sum = 0, far = 0;
const n = Math.min(a.width, b.width) * Math.min(a.height, b.height);
if (a.width === b.width && a.height === b.height) {
  for (let i = 0; i < a.data.length; i += 4) {
    const d = [0, 1, 2].map((k) => Math.abs(a.data[i + k] - b.data[i + k]));
    sum += d[0] + d[1] + d[2];
    if (Math.max(...d) > 24) far++;
  }
  console.log(`difference: mean ${(sum / (3 * n)).toFixed(2)} of 255 per channel, ${(100 * far / n).toFixed(2)}% of pixels more than 24 apart`);
} else console.log('the two pictures are not the same size, so no difference figure');
console.log(`sheet: loop/shots/gpu/${name}.png  (WebGL left, WebGPU right)`);
