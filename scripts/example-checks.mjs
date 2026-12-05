// The browser checks for the two examples (examples/r3f and examples/plain), run inside the gate's browser pass.
// Each takes a Playwright browser, the page's URL and a `say(ok, name, note)` reporter. A frame is a screenshot; "the
// frame changes" is the share of pixels that differ by more than a little, counted with pngjs.
import { PNG } from 'pngjs';

const SIZE = { width: 960, height: 680 };
const differ = (a, b) => {
  const x = PNG.sync.read(a), y = PNG.sync.read(b);
  if (x.width !== y.width || x.height !== y.height) return 1;
  let n = 0;
  for (let i = 0; i < x.data.length; i += 4) if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 24) n++;
  return n;
};
// (the least change over two looks: a screenshot caught mid-draw differs from everything, and does not do so twice running)
const steady = async (page, base, clip) => Math.min(differ(base, await shot(page, clip)), differ(base, await shot(page, clip)));
const shot = (page, clip) => page.screenshot({ timeout: 90000, ...(clip ? { clip } : {}) });
const watch = (page, origin) => {
  const bad = [], other = new Set(), asked = [];
  page.on('pageerror', (e) => bad.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); });
  page.on('request', (r) => {
    const u = r.url();
    if (u.startsWith('data:') || u.startsWith('blob:')) return;
    if (new URL(u).origin !== origin) other.add(u); else asked.push(u);
  });
  return { bad, other, asked };
};
// (a bark pack's three files held back until `release()`, so the frame before and after the pack can be compared)
const holdBark = async (page) => {
  let release; const gate = new Promise((r) => { release = r; });
  await page.route('**/bark/**', async (route) => { await gate; await route.continue(); });
  return release;
};
const guard = async (say, name, fn) => { try { await fn(); } catch (err) { say(false, name, err.message.split('\n')[0]); } };

export async function checkR3f(browser, url, origin, say) {
  const run = async (name, fn) => guard(say, name, fn);
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  const seen = watch(page, origin);
  const release = await holdBark(page);
  await run('r3f page', async () => {
    await page.goto(`${url}r3f/index.html?wind=0`);
    await page.waitForFunction(() => window.__r3f?.scene?.getObjectByName('plant-oak')?.children.length > 0, null, { timeout: 30000 });
    await page.waitForTimeout(800);
    // where things stand on the screen, in pixels (the oak's trunk is a metre up its stem; the others a metre up too)
    const at = await page.evaluate(() => {
      const { scene, camera, size } = window.__r3f;
      const out = {};
      for (const n of ['plant-oak', 'plant-bush', 'plant-fern', 'scatter']) {
        const o = scene.getObjectByName(n), p = o.getWorldPosition(o.position.clone()).add({ x: 0, y: n === 'scatter' ? 0.3 : 1, z: 0 }).project(camera);
        out[n] = { x: (p.x + 1) / 2 * size.width, y: (1 - p.y) / 2 * size.height };
      }
      return out;
    });
    // the oak's trunk before the pack arrives
    const box = (c, r) => ({ x: Math.max(0, Math.round(c.x - r)), y: Math.max(0, Math.round(c.y - r)), width: 2 * r, height: 2 * r });
    const trunk = box(at['plant-oak'], 14), before = await shot(page, trunk), full = await shot(page);
    // each of the three plants and the scatter is there: hiding it changes the frame
    const found = {};
    for (const n of Object.keys(at)) {
      await page.evaluate((n) => { window.__r3f.scene.getObjectByName(n).visible = false; }, n);
      await page.waitForTimeout(250);
      found[n] = differ(full, await shot(page));
      await page.evaluate((n) => { window.__r3f.scene.getObjectByName(n).visible = true; }, n);
    }
    await page.waitForTimeout(250);
    const small = Object.entries(found).filter(([, n]) => n < 800).map(([n]) => n);
    const lit = Object.entries(found).map(([n, c]) => `${n.replace('plant-', '')} ${c}px`).join(', ');
    // the pointer: wind 0 and nothing moving, so the idle frame is the baseline; then over a plant, then pressing it
    const idleA = await shot(page), idle = Math.max(differ(idleA, await shot(page)), differ(idleA, await shot(page)));
    const bush = at['plant-bush'];
    await page.mouse.move(bush.x - 90, bush.y);
    for (let i = 0; i <= 12; i++) { await page.mouse.move(bush.x - 90 + i * 15, bush.y - 20 + (i % 3) * 20); await page.waitForTimeout(40); }
    const brushed = await steady(page, idleA);
    await page.mouse.move(bush.x, bush.y); await page.mouse.down(); await page.mouse.move(bush.x + 70, bush.y, { steps: 8 }); await page.waitForTimeout(500);
    const pushed = await steady(page, idleA);
    await page.mouse.up(); await page.mouse.move(5, 5);
    const moved = Math.max(brushed, pushed);
    say(!small.length && !seen.bad.length && !seen.other.size && moved > Math.max(400, idle * 4), 'r3f page',
      seen.bad.length ? `errors: ${seen.bad.slice(0, 2).join(' | ')}` : seen.other.size ? `requests beyond its own origin: ${[...seen.other].slice(0, 2).join(', ')}`
        : small.length ? `nothing drawn for ${small.join(', ')} (${lit})` : `3 plants and a scatter drawn (pixels each covers: ${lit}); pointer changes the frame by ${moved} px (hover ${brushed}, press ${pushed}) against ${idle} idle, wind 0; no page errors, nothing beyond its own origin`);

    // bark-src: the pack is asked for from the page's own origin, and the trunk changes once it has arrived
    await guard(say, 'r3f bark-src', async () => {
      await page.waitForTimeout(100);
      const asked = () => seen.asked.filter((u) => /\/bark\/furrowed\/(color|normal|data)/.test(u));
      const early = asked().length;
      release();
      await page.waitForFunction(() => true);
      await page.waitForTimeout(2500);
      const after = differ(before, await shot(page, trunk));
      const names = [...new Set(asked().map((u) => u.split('/').pop().split('?')[0]))].sort();
      say(early > 0 && names.length >= 3 && after > 20, 'r3f bark-src', `${names.join(', ')} requested from the page's origin; ${after} of ${trunk.width * trunk.height} trunk pixels changed once the pack loaded`);
    });
  });
  await page.close();
}

export async function checkPlain(browser, url, origin, say) {
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  const seen = watch(page, origin);
  const release = await holdBark(page);
  await guard(say, 'element bark-src', async () => {
    await page.goto(`${url}plain/index.html`);
    await page.waitForFunction(() => { const l = [...document.querySelectorAll('foliage-plant')]; return l.length > 0 && l.every((e) => e.state === 'ready'); }, null, { timeout: 30000 });
    // still: wind 0 everywhere, then one plant told it is not interactive
    await page.evaluate(() => { for (const e of document.querySelectorAll('foliage-plant')) e.setAttribute('wind', '0'); });
    const oak = page.locator('foliage-plant[bark-src]');
    await oak.scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    const rect = async (loc) => { const b = await loc.boundingBox(); return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }; };
    const area = await rect(oak);
    const before = await shot(page, area), early = seen.asked.filter((u) => /\/bark\/furrowed\//.test(u)).length;
    release();
    await page.waitForTimeout(2500);
    const after = differ(before, await shot(page, area));
    const names = [...new Set(seen.asked.filter((u) => /\/bark\/furrowed\//.test(u)).map((u) => u.split('/').pop().split('?')[0]))].sort();
    say(early > 0 && names.length >= 3 && after > 20 && !seen.bad.length && !seen.other.size, 'element bark-src',
      seen.bad.length ? `errors: ${seen.bad.slice(0, 2).join(' | ')}` : `${names.join(', ')} requested from the page's own origin; ${after} pixels of the oak changed once the pack loaded; no page errors`);
    // the pointer over an interactive plant against one told interactive="false"
    const probe = async (loc) => {
      await loc.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
      const r = await rect(loc), a = await shot(page, r), b = await shot(page, r), idle = differ(a, b);
      await page.mouse.move(r.x + r.width * 0.25, r.y + r.height * 0.6);
      for (let i = 0; i <= 12; i++) { await page.mouse.move(r.x + r.width * (0.25 + i * 0.04), r.y + r.height * (0.45 + (i % 3) * 0.1)); await page.waitForTimeout(40); }
      await page.waitForTimeout(200);
      const moved = await steady(page, a, r);
      await page.mouse.move(2, 2);
      return { idle, moved };
    };
    const fern = page.locator('foliage-plant[light="backlit"]'), birch = page.locator('foliage-plant[aria-label="A birch tree"]');
    const live = await probe(fern);
    await birch.evaluate((e) => e.setAttribute('interactive', 'false'));
    const dead = await probe(birch);
    say(live.moved > Math.max(300, live.idle * 4) && dead.moved <= dead.idle + 50, 'element interactive',
      `interactive: ${live.moved} px change under the pointer against ${live.idle} idle; interactive="false": ${dead.moved} against ${dead.idle} idle`);
  });
  await page.close();
}

// The add-on chunk, loaded on demand (T-822): examples/r3f/addons.html and examples/plain/addons.html each show a tree, and
// with `?addon` a toadstool too. Loaded without it, the page must never ask for the add-on chunk (extras-<hash>.js);
// with it, exactly once; both reach a ready state, and neither logs an error.
const chunkRequests = (asked) => asked.filter((u) => /\/extras-[\w-]+\.js(\?|$)/.test(new URL(u).pathname + new URL(u).search));
async function chunkPage(browser, url, origin, path, ready) {
  const page = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  const seen = watch(page, origin);
  try {
    await page.goto(`${url}${path}`);
    await page.waitForFunction(ready.fn, null, { timeout: 60000 });
    await page.waitForTimeout(1500); // (a late second request would show up here)
    return { chunks: chunkRequests(seen.asked), bad: seen.bad, info: await page.evaluate(ready.info) };
  } finally { await page.close(); }
}
export async function checkChunks(browser, url, origin, say) {
  const targets = [
    ['r3f', 'r3f/addons.html', {
      fn: () => { const w = window; return w.__chunks?.ready === true && !!w.__r3f.scene.getObjectByName('plant-tree')?.children.length; },
      info: () => { const w = window; return { fungus: w.__r3f.scene.getObjectByName('plant-fungus')?.children.length ?? null, fallback: w.__chunks.fallback }; },
      addonReady: (i) => i.fungus > 0,
    }],
    ['element', 'plain/addons.html', {
      fn: () => { const l = [...document.querySelectorAll('foliage-plant')]; return l.length > 0 && l.every((e) => e.state === 'ready'); },
      info: () => ({ plants: document.querySelectorAll('foliage-plant').length }),
      addonReady: (i) => i.plants === 2,
    }],
  ];
  for (const [name, path, ready] of targets) {
    await guard(say, `${name} add-on chunk`, async () => {
      const base = await chunkPage(browser, url, origin, path, ready);
      const withAddon = await chunkPage(browser, url, origin, `${path}?addon`, ready);
      const errors = [...base.bad, ...withAddon.bad];
      const names = withAddon.chunks.map((u) => u.split('/').pop().split('?')[0]);
      const ok = base.chunks.length === 0 && withAddon.chunks.length === 1 && ready.addonReady(withAddon.info) && !errors.length;
      say(ok, `${name} add-on chunk`, errors.length ? `errors: ${errors.slice(0, 2).join(' | ')}`
        : `tree alone: ${base.chunks.length} requests for the chunk; with a toadstool: ${withAddon.chunks.length} (${names.join(', ') || 'none'}), plant ready (${JSON.stringify(withAddon.info)}); no page errors`);
    });
  }
}
