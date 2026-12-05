// How long the plain example page (examples/plain/index.html, four <foliage-plant> elements) takes to get every plant
// ready in the gate's software renderer, and which WebGL calls take over 100 ms, by shader. The gate's "example pages"
// check waits 30 s for that page; on 2026-11-27 it took 33-35 s with nothing else running, 28 s of it in eight
// program links (the leaf program and a 27 KB fragment program, once per element). Reads the BUILT packages, as the
// examples do: run `npm run build` first. Usage: node scripts/shader-compile-time.mjs
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { join } from 'node:path';
const ROOT = process.cwd();
const ex = await createServer({ root: join(ROOT, 'examples'), configFile: join(ROOT, 'examples/vite.config.ts'), server: { port: 5197, strictPort: false, open: false }, logLevel: 'silent' });
await ex.listen();
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
await p.addInitScript(() => {
  window.__slow = [];
  const P = WebGL2RenderingContext.prototype, src = new WeakMap(), att = new WeakMap();
  const tag = (pr) => { const s = att.get(pr) || []; const fs = s[1] || s[0] || ''; return `vs ${(s[0] || '').length} chars, fs ${(s[1] || '').length} chars, ` + [...new Set(fs.match(/#define FW_\w+/g) || [])].map((x) => x.slice(8)).slice(0, 16).join(','); };
  for (const k of Object.getOwnPropertyNames(P)) {
    const d = Object.getOwnPropertyDescriptor(P, k); if (typeof d.value !== 'function') continue;
    const f = d.value;
    P[k] = function (...a) {
      if (k === 'shaderSource') src.set(a[0], a[1]);
      if (k === 'attachShader') (att.get(a[0]) || att.set(a[0], []).get(a[0])).push(src.get(a[1]) || '');
      const t = performance.now(); const r = f.apply(this, a); const ms = performance.now() - t;
      if (ms > 100) window.__slow.push(`${Math.round(ms)} ms ${k} ${a[0] instanceof WebGLProgram ? tag(a[0]) : ''}`);
      return r;
    };
  }
});
const t0 = Date.now();
await p.goto(`${ex.resolvedUrls.local[0]}plain/index.html`);
await p.waitForFunction(() => { const l = [...document.querySelectorAll('foliage-plant')]; return l.length > 0 && l.every((e) => e.state === 'ready'); }, null, { timeout: 180000 });
console.log(`all plants ready after ${Date.now() - t0} ms`);
for (const x of await p.evaluate(() => window.__slow)) console.log(x);
await b.close(); await ex.close();
