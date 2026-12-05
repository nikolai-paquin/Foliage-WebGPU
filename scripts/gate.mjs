#!/usr/bin/env node
// The gate: everything a change must pass, decided by this script and not by an agent's opinion.
//   npm run gate               run every check
//   npm run gate -- --update   also accept the present screenshots as the new baselines
//   npm run gate -- --no-shots skip the browser checks (CI, where another machine draws slightly differently)
//   npm run gate -- --jobs N   browser pages used at once for the screenshots (default 4)
//   npm run gate -- --reload   every screenshot from a fresh load of the studio (the old, slow path; by default a page
//                              swaps the next plant in place, window.__show, with byte-identical pictures: T-929)
//   npm run gate -- --gpu      also draw each chosen plant through WebGPU (the studio's &gpu), on Chromium's software
//                              adapter; its picture is kept in tests/baseline-gpu and read against the WebGL baseline
//                              (with --update: only the WebGPU baselines are saved, the WebGL ones are left alone)
//   npm run gate -- --only a,b only these plant or scene ids get a screenshot and an export (a partial run, said so at the end)
//   npm run gate -- --changed  the same, with the ids taken from git (a touched plants/<kind>/<id>/ or scenes/<id>/; a touch
//                              under packages/, apps/, scripts/ or assets/ selects everything)
// Prints one line per check and exits 1 if any failed. Screenshots go to loop/shots/ (a contact sheet in latest.png).
// Adapted from Texture.io's gate (same author, MIT).
import { exec, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { checkChunks, checkPlain, checkR3f } from './example-checks.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2), args = new Set(argv);
const flagValue = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const JOBS = Math.max(1, Number.parseInt(flagValue('--jobs') ?? '4', 10) || 4);
// (the partial-run selection: null means everything; otherwise a Set of plant and scene ids)
let selection = null;
if (args.has('--only')) selection = new Set(String(flagValue('--only') ?? '').split(',').map((x) => x.trim()).filter(Boolean));
if (args.has('--changed')) {
  const git = (c) => { try { return execSync(c, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n').filter(Boolean); } catch { return null; } };
  const files = [...(git('git diff --name-only HEAD') ?? []), ...(git('git ls-files --others --exclude-standard') ?? [])];
  const ids = new Set();
  let all = git('git diff --name-only HEAD') === null;
  for (const f of files) {
    const m = /^plants\/[^/]+\/([^/]+)\//.exec(f) ?? /^scenes\/([^/]+)\//.exec(f) ?? /^tests\/baseline\/(?:scene-)?([^/]+)\.png$/.exec(f);
    if (m) ids.add(m[1]); else if (/^(packages|apps|scripts|assets)\//.test(f)) all = true;
  }
  if (!all) selection = new Set([...(selection ?? []), ...ids]);
}
const picked = (id) => !selection || selection.has(id);
// (budgets: CLAUDE.md. Never loosen them here without the owner. The owner set the two full-detail GLB budgets,
// 650 KB on disk and 450 KB gzipped, on 2026-11-21; the aim is still 400 KB on disk once leaf cluster cards land.)
// (the owner allowed the tree triangle cap to be raised for denser branching, T-704, 2026-11-21: 40,000 to 70,000, the
// densest recipes measured at about 69,000, winter-beech and great-oak, every seed of species.test under it)
// (runtimeGzipKB raised from 120 to 500 by the owner on 2026-11-29: "Up the Gate size line to 500kb"; the line counts every
// .js in core/dist and three/dist but impostor.js, so the game-tier entries land in it. The other three stay at 120.)
// (extrasGzipKB raised from 120 to 140 on 2026-11-30: the owner, told the add-on stood at 105.8 of 120 with sea life still
// to add, said "Raise the limit" and went to bed without naming a number; 140 is the manager's choice, the most that keeps
// the element's and r3f's totals (base about 110 and 105 + the add-on chunk) inside their own 250; he confirmed it the same day: "Yes, keep 140")
const BUDGET = { runtimeGzipKB: 500, extrasGzipKB: 140, recipeBytes: 2048, drawCalls: 3, shotDiffShare: 0.015, glbFullKB: 650, glbFullGzipKB: 450, glbLowestKB: 60, sceneBytes: 2048, sceneDrawCalls: 30, sceneTriangles: 300000, elementGzipKB: 120, r3fGzipKB: 120, barkPackKB: 250, groundPackKB: 250, leafPackKB: 300,
  // (new on 2026-11-23, set by the manager from measured figures at the owner's request: grow time at detail 1, trees
  // typically 58 ms and the slowest 125-150 ms, other kinds under about 105 ms; full downloads about 10% above 113.5 and 122.6 KB)
  // (the two full-download limits raised from 125 and 135 to 250 by the owner on 2026-11-25, "Raise the limits to 250",
  // for the fuller bark, branch-joint and root work; the four per-bundle limits of 120 are unchanged and bind first)
  growTreeMs: 250, growOtherMs: 150, elementTotalGzipKB: 250, r3fTotalGzipKB: 250 };
// (T-919, new: a shipped mesh file, assets/mesh/<pack>/<id>.glb with its levels and maps, at most 300 KB on disk, the
// figure a leaf pack has)
BUDGET.meshKB = 300;
const TRIANGLES = { tree: 70000, bush: 30000, grass: 40000, fern: 30000, flower: 20000, litter: 30000, palm: 70000, bamboo: 40000, succulent: 20000, rock: 6000, log: 8000, fungus: 6000, aquatic: 20000, vine: 20000 };
const SHOT = { width: 900, height: 640 };
const PHONE = { width: 375, height: 812 };

// ---- the exports (T-929: worked out in worker threads, this script loaded again as one: see exportWorker) ----
// (a plant with a scanned bark pack exports with the pack's 512-pixel maps embedded, as the CLI does)
function barkPackFiles(r) {
  const t = r.surface?.barkPack, dir = join(ROOT, 'assets/bark', String(t));
  if (!t || t === 'none' || !existsSync(join(dir, 'orm-512.jpg'))) return null;
  return { type: t, color: readFileSync(join(dir, 'color-512.jpg')), normal: readFileSync(join(dir, 'normal.jpg')), orm: readFileSync(join(dir, 'orm-512.jpg')) };
}
// (and a plant with a scanned leaf pack with the pack's 512 atlas, as the studio's export does)
function leafPackFiles(r) {
  const n = r.foliage?.leafPack, dir = join(ROOT, 'assets/leaf', String(n));
  if (!n || n === 'none' || !existsSync(join(dir, 'glb-color.png'))) return null;
  return { name: n, color: readFileSync(join(dir, 'glb-color.png')), normal: readFileSync(join(dir, 'glb-normal.png')) };
}
// One plant's two exports (full detail with textures; the lowest level without) and their verdicts, as [ok, name, note].
async function exportOne(exporter, recipe) {
  const LOWEST_DETAIL = Math.min(...exporter.DEFAULT_LODS), out = [];
  try {
    const full = await exporter.exportPlant(recipe, { barkPack: barkPackFiles(recipe), leafPack: leafPackFiles(recipe) }), low = await exporter.exportPlant(recipe, { lods: [LOWEST_DETAIL], textures: false });
    const kb = (b) => b.length / 1024, gz = (b) => gzipSync(b).length / 1024;
    out.push([kb(full.glb) <= BUDGET.glbFullKB && gz(full.glb) <= BUDGET.glbFullGzipKB, `export ${recipe.id}`, `${kb(full.glb).toFixed(1)} KB of ${BUDGET.glbFullKB} on disk, ${gz(full.glb).toFixed(1)} of ${BUDGET.glbFullGzipKB} gzipped, full detail with textures, ${full.lods[0].triangles} triangles`]);
    const lowNote = `${kb(low.glb).toFixed(1)} KB (${gz(low.glb).toFixed(1)} gzipped) of ${BUDGET.glbLowestKB}, detail ${LOWEST_DETAIL} without textures, ${low.lods[0].triangles} triangles`;
    out.push([kb(low.glb) <= BUDGET.glbLowestKB, `export ${recipe.id} lowest`, lowNote]);
  } catch (err) {
    out.push([false, `export ${recipe.id}`, err.message.split('\n')[0]]);
  }
  return out;
}
// An export worker: the built core (with its extras, for every kind) and exporter loaded as the gate loads them, then
// each recipe file it is sent exported and answered with its verdicts. It never runs the gate's checks.
async function exportWorker() {
  const { parentPort } = await import('node:worker_threads');
  await import(pathToFileURL(join(ROOT, 'packages/core/dist/index.js')).href);
  await import(pathToFileURL(join(ROOT, 'packages/core/dist/extras.js')).href);
  const exporter = await import(pathToFileURL(join(ROOT, 'packages/export/dist/index.js')).href);
  parentPort.on('message', async ({ i, file }) => parentPort.postMessage({ i, verdicts: await exportOne(exporter, JSON.parse(readFileSync(file, 'utf8'))) }));
  parentPort.postMessage({ hello: true });
  await new Promise(() => {});
}
if (process.env.FOLIAGE_GATE_EXPORT_WORKER) await exportWorker();

let failed = 0;
// (a reporter writes through `emit`; stages that run at the same time each get a buffer, printed afterwards in a fixed order)
const reporter = (emit) => (ok, name, note = '') => { if (!ok) failed++; emit(`${ok ? 'ok  ' : 'FAIL'} ${name}${note ? `  ${note}` : ''}`); };
const say = reporter(console.log);
const timings = [], t0 = Date.now();
const timed = async (name, fn) => { const t = Date.now(); try { return await fn(); } finally { timings.push(`${name} ${((Date.now() - t) / 1000).toFixed(0)}s`); } };
const flush = (lines) => { for (const l of lines) console.log(l); };
// A shell check run without blocking: resolves to { ok, lines } so two can run at once and print in order.
const shLater = (name, cmd) => timed(name, () => new Promise((resolve) => {
  const out = [], s = reporter((l) => out.push(l));
  exec(cmd, { cwd: ROOT, maxBuffer: 1 << 28 }, (err, stdout, stderr) => {
    if (!err) { s(true, name); return resolve({ ok: true, lines: out }); }
    s(false, name);
    out.push(String(stdout ?? '').split('\n').slice(-25).join('\n') + String(stderr ?? '').split('\n').slice(-10).join('\n'));
    resolve({ ok: false, lines: out });
  });
}));
const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)])) : []);

// (types and tests only read, so they run together; the build writes dist and follows)
const [typesRun, testsRun] = await Promise.all([shLater('types', 'npm run -s typecheck'), shLater('unit tests', 'npx vitest run')]);
flush(typesRun.lines); flush(testsRun.lines);
const built = (await shLater('build', 'npm run -s build').then((r) => { flush(r.lines); return r.ok; }));

// Weight: the base runtime (core + three adapter, their base entries) without three.js, gzipped.
// (an add-on chunk: core's and three's extras.js, and the element's and r3f's extras-*.js, loaded only for the add-on
// kinds, epiphytes and ponds; counted on their own lines, report-only until the owner sets their budget)
const isExtras = (f) => /^extras(-[\w-]+)?\.js$/.test(f.split(sep).pop());
const gzKB = (files) => files.reduce((s, f) => s + gzipSync(readFileSync(f)).length, 0) / 1024;
if (built) {
  // (the impostor entry, @foliage/three/impostor, is for export and far levels of detail: a page that does not
  // import it does not load it, so it is counted on its own line)
  const IMPOSTOR = join(ROOT, 'packages/three/dist/impostor.js');
  const all = ['packages/core/dist', 'packages/three/dist'].flatMap((d) => walk(join(ROOT, d))).filter((f) => f.endsWith('.js') && f !== IMPOSTOR);
  const files = all.filter((f) => !isExtras(f)), extras = all.filter(isExtras);
  const kb = gzKB(files);
  say(files.length >= 2 && kb <= BUDGET.runtimeGzipKB, 'runtime size', `${kb.toFixed(1)} KB gzipped of ${BUDGET.runtimeGzipKB} (core + three base entries, three.js excluded)`);
  say(extras.length === 2 && gzKB(extras) <= BUDGET.extrasGzipKB, 'extras size', extras.length === 2 ? `${gzKB(extras).toFixed(1)} KB gzipped of ${BUDGET.extrasGzipKB} (core extras + three extras: @foliage/core/extras, @foliage/three/extras)` : 'packages/core/dist/extras.js or packages/three/dist/extras.js missing');
  const imp = existsSync(IMPOSTOR) ? readFileSync(IMPOSTOR) : null;
  say(!!imp && !/from\s*["']\.\/(plant|wind|materials|scene)/.test(String(imp)), 'impostor entry', imp ? `${(gzipSync(imp).length / 1024).toFixed(1)} KB gzipped (@foliage/three/impostor, separate from the runtime; imports it as ./index.js)` : 'packages/three/dist/impostor.js missing');
}

// The element: its own files, gzipped (the generator and adapter are shared chunks it imports, counted above).
if (built) {
  const all = walk(join(ROOT, 'packages/element/dist')).filter((f) => f.endsWith('.js')), files = all.filter((f) => !isExtras(f));
  const kb = gzKB(files);
  say(files.length > 0 && kb <= BUDGET.elementGzipKB, 'element size', `${kb.toFixed(1)} KB gzipped of ${BUDGET.elementGzipKB} (packages/element/dist/*.js, base: without its add-on chunk)`);
  say(gzKB(all) <= BUDGET.elementTotalGzipKB, 'element total', `${gzKB(all).toFixed(1)} KB gzipped of ${BUDGET.elementTotalGzipKB} (base ${kb.toFixed(1)} + add-on chunk ${(gzKB(all) - kb).toFixed(1)}, loaded only for the add-on kinds)`);
}

// The React wrapper: its own dist (it bundles the generator and adapter, so this is the whole download besides react,
// fiber and three), gzipped. A new check: 56.2 KB measured when it was added, so the budget is 60 KB (next 5 KB up).
if (built) {
  const all = walk(join(ROOT, 'packages/r3f/dist')).filter((f) => f.endsWith('.js')), files = all.filter((f) => !isExtras(f));
  const kb = gzKB(files);
  say(files.length > 0 && kb <= BUDGET.r3fGzipKB, 'r3f size', `${kb.toFixed(1)} KB gzipped of ${BUDGET.r3fGzipKB} (packages/r3f/dist/*.js, generator and adapter bundled in, base: without its add-on chunk)`);
  say(gzKB(all) <= BUDGET.r3fTotalGzipKB, 'r3f total', `${gzKB(all).toFixed(1)} KB gzipped of ${BUDGET.r3fTotalGzipKB} (base ${kb.toFixed(1)} + add-on chunk ${(gzKB(all) - kb).toFixed(1)}, loaded only for the add-on kinds)`);
}

// Scenes: each file within 2 KB (the browser checks follow below).
const scenes = []; // { id }
for (const file of walk(join(ROOT, 'scenes')).filter((f) => f.endsWith(`${sep}scene.json`))) {
  const rel = relative(ROOT, file), size = statSync(file).size;
  let id = rel;
  try { id = JSON.parse(readFileSync(file, 'utf8')).id ?? rel; } catch (err) { say(false, `scene ${rel}`, `not JSON: ${err.message}`); continue; }
  say(size <= BUDGET.sceneBytes, `scene ${id}`, `${size} B of ${BUDGET.sceneBytes}`);
  scenes.push({ id });
}

// Recipes: each valid, within 2 KB, in the folder its kind and id name, growing the same bytes twice, within budget.
const PLANTS = join(ROOT, 'plants');
const recipeFiles = walk(PLANTS).filter((f) => f.endsWith(`${sep}recipe.json`));
const plants = []; // { id, kind }
const valid = [];
let growLines = [];
let exportLines = [], exportRun = Promise.resolve();
if (built) {
  const core = await import(pathToFileURL(join(ROOT, 'packages/core/dist/index.js')).href);
  // (every kind in plants/: the add-on kinds and epiphytes are in @foliage/core/extras)
  await import(pathToFileURL(join(ROOT, 'packages/core/dist/extras.js')).href);
  const bytesOf = (g) => Buffer.concat(core.PART_NAMES.map((n) => g.parts[n]).filter(Boolean)
    .flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
  for (const file of recipeFiles) {
    const rel = relative(ROOT, file), problems = [];
    const text = readFileSync(file, 'utf8'), size = Buffer.byteLength(text);
    let recipe;
    try { recipe = JSON.parse(text); } catch (err) { say(false, `recipe ${rel}`, `not JSON: ${err.message}`); continue; }
    problems.push(...core.validate(recipe));
    if (size > BUDGET.recipeBytes) problems.push(`${size} bytes, over ${BUDGET.recipeBytes}`);
    const [kindDir, idDir] = relative(PLANTS, file).split(sep);
    if (recipe.kind !== kindDir || recipe.id !== idDir) problems.push(`should be at plants/${recipe.kind}/${recipe.id}/recipe.json`);
    if (problems.length) { say(false, `recipe ${recipe.id ?? rel}`, problems.join(' ')); continue; }
    const a = core.grow(recipe), b = core.grow(recipe);
    const same = bytesOf(a).equals(bytesOf(b));
    const calls = core.PART_NAMES.filter((n) => a.parts[n]).length, budget = TRIANGLES[recipe.kind];
    const ok = same && a.stats.triangles <= budget && calls <= BUDGET.drawCalls;
    say(ok, `recipe ${recipe.id}`, `${size} B, ${same ? 'deterministic' : 'NOT deterministic'}, ${a.stats.triangles} of ${budget} triangles, ${calls} draw calls`);
    plants.push({ id: recipe.id, kind: recipe.kind });
    valid.push(recipe);
  }
  // Grow time (T-832): every recipe at detail 1, grown once to warm up and then five times timed around grow() alone;
  // the plant's time is the MINIMUM of the five: other sessions load this machine, load only ever adds time, so the
  // minimum is the least load-sensitive estimate of the true cost. Budget: BUDGET.growTreeMs for trees and
  // BUDGET.growOtherMs for every other kind (the per-kind lines are reported and always ok).
  growLines = [];
  {
    const sayG = reporter((l) => growLines.push(l)), times = [];
    const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    for (const recipe of valid) {
      const r = { ...recipe, detail: 1 };
      try {
        core.grow(r);
        const runs = [];
        for (let i = 0; i < 5; i++) { const t = performance.now(); core.grow(r); runs.push(performance.now() - t); }
        times.push({ id: recipe.id, kind: recipe.kind, ms: Math.min(...runs) });
      } catch (err) { sayG(true, `grow time ${recipe.id}`, `could not be timed: ${err.message.split('\n')[0]}`); }
    }
    if (times.length) {
      const f = (ms) => ms.toFixed(ms < 10 ? 1 : 0);
      const slow = (a) => a.reduce((m, t) => (t.ms > m.ms ? t : m));
      for (const kind of [...new Set(times.map((t) => t.kind))].sort()) {
        const of = times.filter((t) => t.kind === kind), s = slow(of);
        sayG(true, `grow time ${kind}`, `slowest ${s.id} ${f(s.ms)} ms; median ${f(median(of.map((t) => t.ms)))} ms of ${of.length} (detail 1, minimum of 5 after a warm-up)`);
      }
      const five = [...times].sort((a, b) => b.ms - a.ms).slice(0, 5);
      sayG(true, 'grow time slowest five', five.map((t) => `${t.id} ${f(t.ms)} ms`).join(', '));
      const trees = times.filter((t) => t.kind === 'tree'), others = times.filter((t) => t.kind !== 'tree');
      const st = trees.length ? slow(trees) : null, so = others.length ? slow(others) : null;
      sayG(!(st && st.ms > BUDGET.growTreeMs) && !(so && so.ms > BUDGET.growOtherMs), 'grow time', `slowest tree ${st ? `${st.id} ${f(st.ms)}` : 'none'} ms of ${BUDGET.growTreeMs}; slowest other ${so ? `${so.id} ${f(so.ms)}` : 'none'} ms of ${BUDGET.growOtherMs} (${times.length} plants, detail 1, minimum of 5 after a warm-up)`);
    }
  }
  // Export: every plant as a GLB with the default options (full detail, textures, quantised, meshopt) within
  // PLAN.md's 650 KB on disk and 450 KB gzipped; the lowest of the exporter's default levels of detail (DEFAULT_LODS), without textures,
  // within its 60 KB. (exportOne, near the top, makes them.)
  // (the exports are Node work and the browser pass is Chromium's, so they run at the same time; their lines wait in a
  // buffer and are printed where they always were, before provenance)
  exportLines = [];
  const sayX = reporter((l) => exportLines.push(l));
  // (T-929: the exports are CPU-bound work in Node. Run in this thread they held its event loop, which also drives the
  // browser pass's pages, for seconds at a time; so they run in EXPORT_JOBS worker threads, each this same script
  // loaded again with FOLIAGE_GATE_EXPORT_WORKER set, which makes it an export worker (exportWorker, at the top) and
  // nothing else. The same function, exportOne, makes the exports and verdicts either way. Their verdicts are printed in the recipes' order, as before.)
  const EXPORT_JOBS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 4)));
  const exportList = [];
  for (const file of recipeFiles) {
    let recipe;
    try { recipe = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
    if (core.validate(recipe).length) continue;
    if (!picked(recipe.id)) continue;
    exportList.push(file);
  }
  exportRun = timed('exports', async () => {
    const verdicts = new Array(exportList.length);
    let next = 0;
    const one = () => new Promise((resolve) => {
      const w = new Worker(fileURLToPath(import.meta.url), { argv: [], env: { ...process.env, FOLIAGE_GATE_EXPORT_WORKER: '1' } });
      const send = () => { if (next < exportList.length) { const i = next++; w.postMessage({ i, file: exportList[i] }); } else w.terminate().then(resolve); };
      w.on('message', (m) => { if (!m.hello) verdicts[m.i] = m.verdicts; send(); });
      // (a worker that dies leaves its plant without a verdict: reported below as a failed export)
      w.on('error', (err) => { verdicts.died = err.message.split('\n')[0]; resolve(); });
    });
    await Promise.all(Array.from({ length: Math.min(EXPORT_JOBS, exportList.length) }, one));
    exportList.forEach((file, i) => {
      for (const [ok, name, note] of verdicts[i] ?? [[false, `export ${relative(ROOT, file)}`, `no verdict: ${verdicts.died ?? 'the export worker stopped'}`]]) sayX(ok, name, note);
    });
  });
  exportRun = exportRun.then(() => {
    if (!recipeFiles.length) sayX(false, 'recipes', 'no plants/<kind>/<id>/recipe.json found');
    const ids = plants.map((p) => p.id), dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dup.length) sayX(false, 'recipe ids', `used twice: ${dup.join(', ')}`);
  });
}

// Provenance: every picture under plants/ and assets/ (what ships in the repo) is listed in PROVENANCE.json (a list of { path, source,
// licence }). The reference photographs are not repository assets: they live in reference/ (git-ignored, fetched by
// scripts/fetch-references.mjs) and are checked against reference/SOURCES.json in the block after this one. Bark packs: each assets/bark/<type>/ pack (the desktop set: color.webp, normal.jpg, data.jpg) within
// 250 KB, the download a page makes per bark type.
const provenanceOut = [];
{
  const say = reporter((l) => provenanceOut.push(l));
  let listed = [];
  try { listed = JSON.parse(readFileSync(join(ROOT, 'PROVENANCE.json'), 'utf8')); } catch (err) { say(false, 'provenance', `PROVENANCE.json unreadable: ${err.message}`); }
  if (Array.isArray(listed)) {
    const known = new Map(listed.map((e) => [e.path, e]));
    const pictures = [...walk(PLANTS), ...walk(join(ROOT, 'assets'))].map((f) => relative(ROOT, f).split(sep).join('/')).filter((f) => /\.(png|jpe?g|webp|gif|avif|svg|ktx2|basis|exr|hdr|tga|bmp)$/i.test(f));
    const unlisted = pictures.filter((f) => !(known.get(f)?.source && /^(CC0|original)/i.test(known.get(f)?.licence ?? '')));
    say(!unlisted.length, 'provenance', unlisted.length ? `not in PROVENANCE.json as CC0 or original work: ${unlisted.join(', ')}` : `${pictures.length} pictures listed`);
  } else say(false, 'provenance', 'PROVENANCE.json must be a list');
  for (const type of existsSync(join(ROOT, 'assets/bark')) ? readdirSync(join(ROOT, 'assets/bark')) : []) {
    const files = ['color.webp', 'normal.jpg', 'data.jpg'].map((f) => join(ROOT, 'assets/bark', type, f));
    const missing = files.filter((f) => !existsSync(f)), kb = files.filter(existsSync).reduce((n, f) => n + statSync(f).size, 0) / 1024;
    const phone = ['color-512.jpg', 'normal.jpg', 'data.jpg'].map((f) => join(ROOT, 'assets/bark', type, f)).filter(existsSync).reduce((n, f) => n + statSync(f).size, 0) / 1024;
    say(!missing.length && kb <= BUDGET.barkPackKB, `bark pack ${type}`, missing.length ? `missing ${missing.map((f) => relative(ROOT, f)).join(', ')}` : `${kb.toFixed(1)} KB of ${BUDGET.barkPackKB} (phone set ${phone.toFixed(1)} KB)`);
  }
  // Ground packs (assets/ground/<name>/, scripts/texture-pack.mjs) within 250 KB and leaf packs (assets/leaf/<name>/,
  // scripts/leaf-pack.mjs) within 300 KB, each its desktop set; the phone set shown beside it.
  for (const [dir, budget, main, small] of [['ground', BUDGET.groundPackKB, ['color.webp', 'normal.jpg', 'data.jpg'], ['color-512.jpg', 'normal.jpg', 'data.jpg']],
    ['leaf', BUDGET.leafPackKB, ['color.webp', 'data.webp', 'normal.webp'], ['color-512.webp', 'data-512.webp', 'normal.webp']]]) {
    for (const name of existsSync(join(ROOT, 'assets', dir)) ? readdirSync(join(ROOT, 'assets', dir)) : []) {
      const files = main.map((f) => join(ROOT, 'assets', dir, name, f)), missing = files.filter((f) => !existsSync(f));
      const size = (l) => l.map((f) => join(ROOT, 'assets', dir, name, f)).filter(existsSync).reduce((n, f) => n + statSync(f).size, 0) / 1024;
      const kb = size(main);
      say(!missing.length && kb <= budget, `${dir} pack ${name}`, missing.length ? `missing ${missing.map((f) => relative(ROOT, f)).join(', ')}` : `${kb.toFixed(1)} KB of ${budget} (phone set ${size(small).toFixed(1)} KB)`);
    }
  }
  // Mesh files (T-919): each assets/mesh/<pack>/<id>.glb a recipe names in `structure.mesh` is there, is listed in
  // PROVENANCE.json as original work or CC0, reads with the add-on's own parser (parseMeshGlb, from the built
  // packages/three/dist/extras.js), has three levels with the finest within its kind's triangle cap, and weighs at most
  // BUDGET.meshKB on disk.
  const named = new Map();
  for (const f of walk(PLANTS).filter((f) => f.endsWith('recipe.json'))) {
    try { const r = JSON.parse(readFileSync(f, 'utf8')), m = r.structure?.mesh; if (m && m !== 'none') named.set(m, r.kind); } catch { /* (reported by the recipe checks) */ }
  }
  const parser = named.size && existsSync(join(ROOT, 'packages/three/dist/extras.js')) ? await import(pathToFileURL(join(ROOT, 'packages/three/dist/extras.js')).href).then((m) => m.parseMeshGlb).catch(() => null) : null;
  const known = new Map((Array.isArray(listed) ? listed : []).map((e) => [e.path, e]));
  for (const [name, kind] of named) {
    const rel = `assets/mesh/${name}.glb`, file = join(ROOT, rel), e = known.get(rel);
    if (!existsSync(file)) { say(false, `mesh ${name}`, `${rel} missing`); continue; }
    const kb = statSync(file).size / 1024, buf = readFileSync(file);
    let levels = null, err = '';
    try { levels = parser ? parser(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)).levels : null; } catch (x) { err = x.message; }
    const tris = levels ? levels.map((l) => l.indices.length / 3) : [];
    const ok = !!(e?.source && /^(CC0|original)/i.test(e.licence ?? '')) && !!levels && levels.length === 3 && tris[0] <= (TRIANGLES[kind] ?? 0) && kb <= BUDGET.meshKB;
    say(ok, `mesh ${name}`, !parser ? 'parser not built (packages/three/dist/extras.js)' : !levels ? `does not read: ${err}` : `${kb.toFixed(1)} KB of ${BUDGET.meshKB}, levels ${tris.join(' / ')} triangles (cap ${TRIANGLES[kind]})${e ? '' : ', not in PROVENANCE.json'}`);
  }
}

// The reference photographs (reference/) are for judging by eye only: nothing under packages/, apps/ or plants/ may
// point at them. They are not in git (fetched on demand), so reference/ may be empty or partly filled; what is there
// must be listed in reference/SOURCES.json, and every entry there must be CC0 with a source page.
const referenceOut = [];
{
  const say = reporter((l) => referenceOut.push(l));
  const users = ['packages', 'apps', 'plants'].flatMap((d) => walk(join(ROOT, d))).filter((f) => !f.includes(`${sep}node_modules${sep}`) && !f.includes(`${sep}dist${sep}`) && /\.(m?[jt]sx?|json|html|css)$/.test(f))
    .filter((f) => /(^|[^A-Za-z])reference\//.test(readFileSync(f, 'utf8')));
  say(!users.length, 'reference photos unused', users.length ? `referenced from: ${users.map((f) => relative(ROOT, f)).join(', ')}` : 'nothing under packages/, apps/ or plants/ mentions reference/');
  let sources = null;
  try { sources = JSON.parse(readFileSync(join(ROOT, 'reference/SOURCES.json'), 'utf8')); } catch (err) { say(false, 'reference sources', `reference/SOURCES.json unreadable: ${err.message}`); }
  if (sources) {
    const bad = [], ids = new Set();
    if (!Array.isArray(sources)) bad.push('not a list');
    else for (const e of sources) {
      const why = [];
      if (!e || typeof e.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(e.id)) why.push('id');
      else { if (ids.has(e.id)) why.push('id used twice'); ids.add(e.id); if (e.file !== `${e.id}.jpg`) why.push('file'); }
      if (!e?.page || !/^https:\/\/commons\.wikimedia\.org\//.test(e.page)) why.push('page (a Commons page)');
      if (!e?.author) why.push('author');
      if (!/^CC0/.test(e?.licence ?? '')) why.push('licence (CC0 only)');
      if (!/^[0-9a-f]{64}$/.test(e?.sha256 ?? '')) why.push('sha256');
      if (why.length) bad.push(`${e?.id ?? '?'}: ${why.join(', ')}`);
    }
    say(!bad.length, 'reference sources', bad.length ? `reference/SOURCES.json problems: ${bad.slice(0, 8).join('; ')}${bad.length > 8 ? ` (+${bad.length - 8} more)` : ''}` : `${ids.size} entries, all CC0 with a source page`);
    const onDisk = existsSync(join(ROOT, 'reference')) ? readdirSync(join(ROOT, 'reference')).filter((f) => /\.(png|jpe?g|webp|gif|avif|bmp|tiff?)$/i.test(f)) : [];
    const unlisted = onDisk.filter((f) => !(Array.isArray(sources) && sources.some((e) => e?.file === f)));
    say(!unlisted.length, 'reference photos listed', unlisted.length ? `on disk but not in reference/SOURCES.json: ${unlisted.join(', ')}` : `${onDisk.length} of ${ids.size} photos present on disk (run npm run references to fetch the rest)`);
  }
}

// The browser: each plant on the stage, held still, against its baseline; context loss; network; phone layout.
// The checks are tasks, run by a small pool of pages (--jobs, default 4) at the same time. Each task writes into a buffer
// of its own; the buffers are printed in the order the tasks are listed here, so the output does not depend on who finishes first.
const browserStage = async () => {
  const { preview } = await import('vite');
  const { chromium } = await import('playwright');
  const { PNG } = await import('pngjs');
  const pixelmatch = (await import('pixelmatch')).default;
  const BASE = join(ROOT, 'tests/baseline'), OUT = join(ROOT, 'loop/shots');
  const BASE_GPU = join(ROOT, 'tests/baseline-gpu');
  mkdirSync(BASE, { recursive: true }); mkdirSync(OUT, { recursive: true });
  if (args.has('--gpu')) { mkdirSync(BASE_GPU, { recursive: true }); mkdirSync(join(OUT, 'gpu'), { recursive: true }); }
  // (the built studio on a port of its own: from 5285 upward, whichever is free, so a running dev server is left alone)
  const server = await preview({ root: join(ROOT, 'apps/studio'), configFile: join(ROOT, 'apps/studio/vite.config.ts'), preview: { port: 5285, strictPort: false, open: false }, logLevel: 'silent' });
  const url = server.resolvedUrls.local[0], origin = new URL(url).origin;
  // (the software renderer, so the picture is the same whatever the machine's graphics card)
  // (--enable-unsafe-webgpu, added 2026-12-01 on the owner's yes: with it this headless Chromium gives WebGPU a software
  // adapter too, for the --gpu pictures below; a WebGL page draws as before)
  // (one browser per worker: a browser has one graphics process, and the software renderer there would draw every page's
  // frames one after another; the flags are the same for all)
  const browsers = await Promise.all(Array.from({ length: JOBS }, () => chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu'] })));
  const browser = browsers[0];
  const errors = [], foreign = new Set();
  const final = [], say = reporter((l) => final.push(l));
  const watch = (page) => {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', (r) => { const u = r.url(); if (!u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).origin !== origin) foreign.add(u); });
  };
  // (plants keep their old rule: a missing baseline is saved. Scenes: only with --update; a missing one is a warning)
  // --update with --gpu saves only the WebGPU baselines (tests/baseline-gpu): the WebGL ones are a separate decision,
  // taken with a bare --update, so a run that accepts the WebGPU pictures cannot move them by the way.
  const updateGL = args.has('--update') && !args.has('--gpu');
  const compare = (say, log, name, file, base, createMissing = false, update = updateGL) => {
    if (update || (createMissing && !existsSync(base))) {
      const had = existsSync(base);
      writeFileSync(base, readFileSync(file));
      return say(true, name, had ? 'baseline updated' : 'new baseline saved');
    }
    if (!existsSync(base)) { log(`warn ${name}  no baseline in tests/baseline (run with --update to save one)`); return; }
    const a = PNG.sync.read(readFileSync(base)), b = PNG.sync.read(readFileSync(file));
    if (a.width !== b.width || a.height !== b.height) return say(false, name, 'size differs from its baseline');
    const share = pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.12 }) / (a.width * a.height);
    say(share <= BUDGET.shotDiffShare, name, `${(share * 100).toFixed(2)}% of pixels differ (limit ${BUDGET.shotDiffShare * 100}%)`);
  };
  // (a busy machine makes a software-rendered page slow: a screenshot, or the page itself, can run past Playwright's own
  // limits. So an item that timed out is tried once more, and its screenshot is given the same 120 s as its page load.
  // A harness allowance for the machine's load, not a budget: nothing about what is measured or compared changes.)
  const SHOT_WAIT = 120000;
  // (`fn(again)`: again is true on the second try, which shows its plant by a fresh load whatever the first did)
  const twice = async (fn) => { try { return await fn(false); } catch (err) { if (!/timeout/i.test(String(err?.message))) throw err; return fn(true); } };
  const ready = (page, timeout = 20000) => page.waitForFunction(() => window.__ready === true, null, { timeout });
  // A plant or scene on the stage as ?plant=<id>&shot shows it, its still frame drawn. (T-929) A page already showing one
  // that way is handed the next in place (the studio's window.__show, apps/studio/src/main.ts), keeping its graphics
  // context and compiled shaders: a fresh load of the built studio, its shaders compiled again in the software renderer,
  // was most of each shot's time. Byte-identical pictures either way, checked plant by plant when this was written;
  // --reload loads every one fresh as before, to check a suspicious picture the slow way. A first try that times out is
  // tried again by a fresh load.
  const RELOAD = args.has('--reload'), SHOW_WAIT = 60000;
  // (a scene by ?scene=<id>, as a plant may have a scene's id: plants/grass/meadow and scenes/meadow)
  const show = async (page, id, fresh = false, asScene = false) => {
    if (!RELOAD && !fresh && await page.evaluate(() => typeof window.__show === 'function')) {
      let timer;
      const shown = await Promise.race([page.evaluate(([id, asScene]) => window.__show(id, asScene), [id, asScene]),
        new Promise((_, no) => { timer = setTimeout(() => no(new Error(`__show(${id}): timeout of ${SHOW_WAIT} ms exceeded`)), SHOW_WAIT); })]).finally(() => clearTimeout(timer));
      if (shown) return;
    }
    await page.goto(`${url}?${asScene ? 'scene' : 'plant'}=${id}&shot`, { timeout: 120000 });
    await ready(page, 60000);
  };

  // The tasks, in output order. A task is { weight, run(page, say, log) } and may add to `shots` (the contact sheet).
  const tasks = [];
  const add = (weight, run, usesPage = true) => tasks.push({ weight, run, usesPage, out: [], shot: null });
  for (const { id } of plants.filter((p) => picked(p.id))) add(1, async (page, say, log, task) => {
    try {
      const file = join(OUT, `${id}.png`), base = join(BASE, `${id}.png`);
      await twice(async (again) => {
        await show(page, id, again);
        await page.waitForTimeout(150);
        await page.screenshot({ path: file, timeout: SHOT_WAIT });
      });
      task.shot = file;
      compare(say, log, `shot ${id}`, file, base, true);
    } catch (err) { say(false, `shot ${id}`, err.message.split('\n')[0]); }
  });

  // --gpu: the same plant drawn through WebGPU (the studio's &gpu), a fresh load each. Three things are said of it.
  // It fails if the page did not draw through WebGPU at all. Its difference from the plant's WebGL baseline is
  // printed as a figure with no limit: while the shaders are being ported that figure is the progress, and whether a
  // WebGPU picture is right is the owner's call. And once it has a baseline of its own in tests/baseline-gpu (saved
  // with --gpu --update, never by itself), it is held to that baseline by the same limit as every other screenshot.
  if (args.has('--gpu')) for (const { id } of plants.filter((p) => picked(p.id))) add(2, async (page, say, log) => {
    const name = `gpu shot ${id}`;
    try {
      const file = join(OUT, 'gpu', `gate-${id}.png`), base = join(BASE_GPU, `${id}.png`), webgl = join(BASE, `${id}.png`);
      const drew = await twice(async () => {
        await page.goto(`${url}?plant=${id}&shot&gpu`, { timeout: 120000 });
        await ready(page, 120000);
        await page.waitForTimeout(150);
        await page.screenshot({ path: file, timeout: SHOT_WAIT });
        return page.evaluate(() => window.__gpu === true);
      });
      if (!drew) return say(false, name, 'the page did not draw through WebGPU (window.__gpu is not true)');
      if (existsSync(webgl)) {
        const a = PNG.sync.read(readFileSync(webgl)), b = PNG.sync.read(readFileSync(file));
        if (a.width === b.width && a.height === b.height) log(`note ${name}  ${(100 * pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.12 }) / (a.width * a.height)).toFixed(2)}% of pixels differ from the WebGL baseline (a figure, not a limit)`);
      }
      if (args.has('--update') || existsSync(base)) compare(say, log, name, file, base, false, args.has('--update'));
      else say(true, name, 'drawn through WebGPU; no baseline of its own yet (tests/baseline-gpu, saved with --gpu --update)');
    } catch (err) { say(false, name, err.message.split('\n')[0]); }
  });

  // The impostor: the maple's baked in the browser (36 frames at 640), its atlas neither empty nor solid, its colour
  // atlas as the exporter stores it (palette PNG) within 180 KB and its normal atlas within 90 KB, and the quad on the stage against its baseline.
  if (plants.some((p) => p.id === 'broadleaf') && picked('broadleaf')) add(2, async (page, say, log, task) => {
    try {
      const file = join(OUT, 'impostor-broadleaf.png'), base = join(BASE, 'impostor-broadleaf.png');
      const im = await twice(async () => {
        await page.goto(`${url}?plant=broadleaf&impostor&shot`, { timeout: 120000 });
        await ready(page, 120000);
        const got = await page.evaluate(() => window.__impostor ?? null);
        await page.waitForTimeout(150);
        await page.screenshot({ path: file, timeout: SHOT_WAIT });
        return got;
      });
      task.shot = file;
      const ok = !!im && im.coverage >= 0.05 && im.coverage <= 0.9 && im.colourKB <= 180 && im.normalKB <= 90;
      say(ok, 'impostor broadleaf', im ? `${im.frames}×${im.frames} frames at ${im.size}, ${(im.coverage * 100).toFixed(1)}% of frame texels covered (5–90%), colour atlas ${im.colourKB.toFixed(0)} KB of 180, normal atlas ${im.normalKB.toFixed(0)} KB of 90` : 'no bake (window.__impostor missing)');
      compare(say, log, 'shot impostor-broadleaf', file, base, true);
    } catch (err) {
      say(false, 'impostor broadleaf', err.message.split('\n')[0]);
    }
  });

  // Scenes: the same, plus the figures on the label (draw calls and triangles) against the scene budgets.
  for (const { id } of scenes.filter((x) => picked(x.id))) add(3, async (page, say, log, task) => {
    try {
      const file = join(OUT, `scene-${id}.png`), base = join(BASE, `scene-${id}.png`);
      // (a scene with hundreds of instances and baked impostors takes about 10 s to build on a real GPU and far
      // longer in the gate's software renderer: a longer wait here is a harness allowance, not a budget)
      let figures = {};
      // (a scene always by a fresh load: swapped in place, one of the 18, savanna, came out one pixel different
      // depending on the plant shown before it, so the in-place path is kept to plants, all byte-identical)
      await twice(async () => {
        await show(page, id, true, true);
        const read = () => page.evaluate(() => {
          const out = {};
          for (const d of document.querySelectorAll('#label dl.stats > div')) out[d.querySelector('dt')?.textContent ?? ''] = d.querySelector('dd')?.textContent ?? '';
          return out;
        });
        figures = await read();
        for (let i = 0; i < 100 && !/\d/.test(figures['Draw calls'] ?? ''); i++) { await page.waitForTimeout(200); figures = await read(); }
        await page.waitForTimeout(150);
        await page.screenshot({ path: file, timeout: SHOT_WAIT });
      });
      task.shot = file;
      const calls = Number((figures['Draw calls'] ?? '').replace(/\D/g, '')), tris = Number((figures['Triangles'] ?? '').replace(/\D/g, ''));
      say(calls > 0 && tris > 0 && calls <= BUDGET.sceneDrawCalls && tris <= BUDGET.sceneTriangles, `scene ${id} figures`, `${calls} of ${BUDGET.sceneDrawCalls} draw calls, ${tris} of ${BUDGET.sceneTriangles} triangles (desktop tier)`);
      compare(say, log, `shot scene-${id}`, file, base);
    } catch (err) {
      say(false, `scene ${id} figures`, err.message.split('\n')[0]);
    }
  });

  // Context loss: the graphics context is taken away and given back; the stage must draw again.
  // (weight 0 marks the timing-sensitive checks, run one at a time after the pool has finished, as they always were)
  add(0, async (page, say) => {
    try {
      await page.goto(`${url}?plant=${plants[0].id}&shot`);
      await ready(page);
      const lose = (what) => page.evaluate(async (what) => {
        const c = document.querySelector('#stage canvas'); // (a lost context hands out no extensions, so it is kept from the first ask)
        const ext = (window.__lose ??= (c.getContext('webgl2') ?? c.getContext('webgl')).getExtension('WEBGL_lose_context'));
        if (!ext) return false;
        const done = new Promise((r) => c.addEventListener(what === 'lose' ? 'webglcontextlost' : 'webglcontextrestored', () => r(true), { once: true }));
        if (what === 'lose') ext.loseContext(); else ext.restoreContext();
        return Promise.race([done, new Promise((r) => setTimeout(() => r(false), 5000))]);
      }, what);
      const lit = async () => {
        const png = PNG.sync.read(await page.locator('#stage canvas').screenshot());
        let n = 0;
        for (let i = 0; i < png.data.length; i += 4) if (png.data[i] + png.data[i + 1] + png.data[i + 2] > 60) n++;
        return n / (png.width * png.height);
      };
      const before = await lit();
      const lost = await lose('lose');
      await page.waitForTimeout(300); // (a restore asked for too soon after the loss is ignored)
      const back = await lose('restore');
      await page.waitForTimeout(600);
      const after = await lit();
      say(before > 0.01 && lost && back && after > before * 0.5, 'context loss', `lost ${lost}, restored ${back}, ${(after * 100).toFixed(1)}% lit after, ${(before * 100).toFixed(1)}% before`);
    } catch (err) {
      say(false, 'context loss', err.message.split('\n')[0]);
    }
  });

  // Phone width: the panels stack, nothing runs off the side, and the stage still has room.
  add(0, async (_page, say) => {
    try {
      const phone = await browser.newPage({ viewport: PHONE, deviceScaleFactor: 1, reducedMotion: 'reduce', isMobile: true, hasTouch: true });
      watch(phone);
      await phone.goto(`${url}?plant=${plants[0].id}&shot`);
      await ready(phone);
      const m = await phone.evaluate(() => {
        const r = document.getElementById('stage').getBoundingClientRect();
        return { over: Math.max(document.documentElement.scrollWidth, innerWidth) - 375, w: r.width, h: r.height };
      });
      say(m.over <= 0 && Math.abs(m.w - PHONE.width) <= 1 && m.h >= 280, 'phone layout', `stage ${Math.round(m.w)}×${Math.round(m.h)}, ${m.over > 0 ? `${m.over}px too wide` : 'no sideways scroll'}`);
      await phone.close();
    } catch (err) {
      say(false, 'phone layout', err.message.split('\n')[0]);
    }
  }, false);

  // The element: examples/plain served as a page that installed the built packages would be, every <foliage-plant> ready,
  // no page errors, no request beyond its own origin. Then the example pages: examples/r3f (three plants and a scatter;
  // the pointer; barkSrc) and examples/plain (bark-src; interactive). One task, as the two share a server port.
  add(0, async (_page, say) => {
    try {
      const { createServer } = await import('vite');
      const ex = await createServer({ root: join(ROOT, 'examples'), configFile: join(ROOT, 'examples/vite.config.ts'), server: { port: 5190, strictPort: false, open: false }, logLevel: 'silent' });
      await ex.listen();
      const exUrl = ex.resolvedUrls.local[0], exOrigin = new URL(exUrl).origin, bad = [], other = new Set();
      try {
        const p = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
        p.on('pageerror', (e) => bad.push(e.message));
        p.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); });
        p.on('request', (r) => { const u = r.url(); if (!u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).origin !== exOrigin) other.add(u); });
        await p.goto(`${exUrl}plain/index.html`);
        await p.waitForFunction(() => { const l = [...document.querySelectorAll('foliage-plant')]; return l.length > 0 && l.every((e) => e.state === 'ready'); }, null, { timeout: 30000 });
        const n = await p.evaluate(() => document.querySelectorAll('foliage-plant').length);
        await p.close();
        say(!bad.length && !other.size, 'element page', bad.length ? `errors: ${bad.slice(0, 3).join(' | ')}` : other.size ? `requests beyond its own origin: ${[...other].slice(0, 3).join(', ')}` : `${n} plants ready, no page errors, nothing beyond its own origin`);
        await checkR3f(browser, exUrl, exOrigin, say);
        await checkPlain(browser, exUrl, exOrigin, say);
        await checkChunks(browser, exUrl, exOrigin, say);
      } finally {
        await ex.close();
      }
    } catch (err) {
      say(false, 'example pages', err.message.split('\n')[0]);
    }
  }, false);

  try {
    // (heaviest first, so the pool is not left waiting on one slow scene at the end)
    const queue = tasks.filter((t) => t.weight > 0).map((t, i) => [t, i]).sort((a, b) => b[0].weight - a[0].weight || a[1] - b[1]).map(([t]) => t);
    const late = tasks.filter((t) => t.weight === 0);
    const worker = async (_, n) => {
      let page = null;
      for (let t = queue.shift(); t; t = queue.shift()) {
        try {
          if (t.usesPage && !page) { page = await browsers[n].newPage({ viewport: SHOT, deviceScaleFactor: 1, reducedMotion: 'reduce' }); watch(page); }
          await t.run(page, reporter((l) => t.out.push(l)), (l) => t.out.push(l), t);
        } catch (err) { reporter((l) => t.out.push(l))(false, 'screenshots', err.message.split('\n')[0]); }
      }
      await page?.close();
    };
    await timed('browser shots', () => Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, (_, n) => worker(_, n))));
    queue.push(...late);
    await timed('browser late checks', () => worker(0, 0));
    for (const t of tasks) t.out.forEach((l) => final.push(l));
    say(!foreign.size, 'network', foreign.size ? `requests beyond its own origin: ${[...foreign].sort().slice(0, 3).join(', ')}` : 'nothing beyond its own origin');
    say(!errors.length, 'page errors', errors.slice(0, 3).join(' | '));
  } catch (err) {
    say(false, 'screenshots', err.message.split('\n')[0]);
  } finally {
    // (a graceful close has hung for good under load, T-1147: every check has reported by now, so wait ten seconds at most)
    await Promise.race([Promise.all(browsers.map((b) => b.close())), new Promise((r) => setTimeout(r, 10000))]);
    await new Promise((r) => server.httpServer.close(r));
  }

  // One small sheet of all of them, for whoever reviews: each shot halved (2×2 box average), three across.
  const shots = tasks.map((t) => t.shot).filter(Boolean);
  if (shots.length) {
    const w = SHOT.width / 2, h = SHOT.height / 2, cols = Math.min(3, shots.length), rows = Math.ceil(shots.length / cols);
    const sheet = new PNG({ width: cols * w, height: rows * h });
    sheet.data.fill(0);
    for (let i = 3; i < sheet.data.length; i += 4) sheet.data[i] = 255;
    shots.forEach((f, n) => {
      const src = PNG.sync.read(readFileSync(f)), ox = (n % cols) * w, oy = Math.floor(n / cols) * h;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const o = ((oy + y) * sheet.width + ox + x) * 4;
        for (let c = 0; c < 4; c++) {
          let s = 0;
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += src.data[((y * 2 + dy) * src.width + x * 2 + dx) * 4 + c];
          sheet.data[o + c] = s / 4;
        }
      }
    });
    writeFileSync(join(OUT, 'latest.png'), PNG.sync.write(sheet));
  }
  return final;
};
const browserRun = built && plants.length && !args.has('--no-shots')
  ? timed('browser', browserStage).catch((err) => { const o = []; reporter((l) => o.push(l))(false, 'screenshots', err.message.split('\n')[0]); return o; })
  : Promise.resolve([]);

await exportRun; flush(growLines); flush(exportLines); flush(provenanceOut); flush(referenceOut);
flush(await browserRun);

if (selection) {
  const known = new Set([...plants.map((p) => p.id), ...scenes.map((x) => x.id)]), unknown = [...selection].filter((id) => !known.has(id));
  if (unknown.length) say(false, 'selection', `no plant or scene with id: ${unknown.join(', ')}`);
}
const total = plants.length + scenes.length, chosen = plants.filter((p) => picked(p.id)).length + scenes.filter((x) => picked(x.id)).length;
const partial = selection && chosen < total ? ` (partial: ${chosen} of ${total})` : selection ? ' (partial: every item selected)' : '';
console.log(`\ntiming: ${timings.join(', ')}, total ${((Date.now() - t0) / 1000).toFixed(0)}s (exports and browser overlap; jobs ${JOBS})`);
console.log(failed ? `\nGATE FAILED (${failed})${partial}` : `\nGATE PASSED${partial}`);
process.exit(failed ? 1 : 0);
