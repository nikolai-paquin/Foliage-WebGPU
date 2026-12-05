#!/usr/bin/env node
// The foliage command line: a recipe in, GLB files out. Runs on the built package (npm run build first).
// The default file is the smallest: it REQUIRES EXT_meshopt_compression and KHR_mesh_quantization, which three.js
// (with MeshoptDecoder), Babylon.js and glTFast read and Godot and Blender do not. --engine godot|blender|unity|unreal
// sets what that engine needs (T-921).
//   foliage export <recipe.json> [-o out/] [--lods 1,0.4,0.1] [--separate] [--no-textures] [--no-compress]
//                  [--extras] [--no-colours] [--wind-in-color] [--texture-size 512] [--seed N]
//   foliage export <recipe.json | folder>... [--kind tree,bush] [--seeds 3|7,12,40] [--ages 0.3,1] [--seasons 0,0.6]
//                  [--dry-run]    (bulk: <out>/<kind>/<id>/<id>_s<seed>_a<age>_t<season>.glb and a manifest.json)
//   foliage info <recipe.json> [--lods 1,0.4,0.1] [--no-textures] [--no-compress] [--extras]
// From the repository root: npm run foliage -- export plants/tree/broadleaf/recipe.json -o out/
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = `foliage: export Foliage plants as GLB

  The default file is the smallest, and needs a loader that reads EXT_meshopt_compression and KHR_mesh_quantization
  (three.js with MeshoptDecoder, Babylon.js, glTFast). Godot and Blender refuse it: add --engine godot or
  --engine blender (or unity, unreal), which sets the flags that engine needs and prints them.

  foliage export <recipe.json> [options]   write <id>.glb (every level asked for, in one file)
  foliage export <recipe.json|folder>... [bulk options]
                                           several recipes, or every recipe.json under a folder, in several
                                           seeds, ages and seasons: <out>/<kind>/<id>/<id>_s<seed>_a<age>_t<season>.glb
                                           and <out>/manifest.json (what each file is, for a game's asset pipeline)
  foliage info <recipe.json> [options]     triangles, bytes and gzipped bytes per level of detail, and where
                                           each level's bytes go

Options
  --engine <name>        godot: --no-compress --no-quantize --wind-in-uv (tried, Godot 4.7.2)
                         blender: --no-compress (tried, Blender 5.1.2)
                         unity, unreal: --no-compress --no-quantize --wind-in-color (experimental: not yet imported into either engine)
                         three: the defaults
  -o, --out <dir>        where to write (default: the current folder)
  --lods <list>          levels of detail as recipe detail values, most detailed first (export: 1; info: 1,0.4,0.1)
  --separate             also write one file per level, <id>_LOD0.glb ...
  --no-textures          leave out the leaf atlas and bark pictures
  --bark-dir <dir>       where the scanned bark packs are (default: the repository's assets/bark)
  --mesh-dir <dir>       where the shipped meshes are (default: the repository's assets/mesh); a recipe naming one
                         (structure.mesh) is written as that file, its levels and maps as made in Blender
  --no-compress          no EXT_meshopt_compression (for Blender, Godot, Unreal)
  --no-quantize          plain float data, no KHR_mesh_quantization (largest, most compatible)
  --extras               add the _OCCLUSION and _TINT attributes (left out by default)
  --no-colours           leave out the baked colours in COLOR_0 (stone, wood, mushrooms, skin, petals, blades, seasons)
  --wind-in-color        the old layout: wind data in COLOR_0 (no baked colours) instead of _WIND
  --wind-in-uv           wind data in TEXCOORD_2 (r, g) and TEXCOORD_3 (b, a), baked colours kept: Godot reads it as
                         CUSTOM0 (engines/godot/foliage_wind.gdshader, WIND_IN_CUSTOM0)
  --colliders            also write <name>_colliders.glb: simple collision shapes (capsules along the trunk and stout
                         limbs, convex hulls for rocks and logs; nothing for small plants). See docs/EXPORT.md
  --collider-suffix <s>  a suffix for each collision node's name (Godot: -convcolonly)
  --no-extras            leave them out (the default; kept for older scripts)
  --impostor             not here: impostors need the browser (see docs/EXPORT.md)
  --texture-size <px>    leaf atlas size, a power of two (default 512)
  --seed <n>             grow with this seed instead of the recipe's

Bulk options (export; any of them, or more than one input, or a folder, switches to the bulk layout)
  --kind <list>          only these kinds, e.g. tree,bush
  --seeds <n | list>     n: the recipe's seed and the n-1 after it (so 3 on seed 12 is 12,13,14); 7,12,40: exactly these
                         (a single explicit seed: 7,). With --seed N, N replaces the recipe's seed as the first of the n
  --ages <list>          0 to 1, e.g. 0.3,0.6,1 (recipe "age": smaller toward 0)
  --seasons <list>       0 to 1, e.g. 0,0.25,0.6,1 (recipe "season": 0 spring, 0.25 summer, 0.6 autumn, 1 winter)
  --dry-run              list the files that would be written, and how many; write nothing
  A name carries only the parts that were varied. Every combination is written. A failed export is listed at the
  end and the exit code is 1; the others are still written.
`;

const dist = fileURLToPath(new URL('../dist/index.js', import.meta.url));
if (!existsSync(dist)) { console.error('foliage: the export package is not built yet. Run `npm run build` at the repository root.'); process.exit(1); }
const { exportPlant, sizeBreakdown, DEFAULT_LODS, planBatch, runBatch, manifestText, parseNumberList, KINDS, GENERATOR, colliders, collidersGLB, shippedMeshName, shippedResult, shippedGeometry, ENGINES, ENGINE_PRESETS, plainShipped } = await import(pathToFileURL(dist).href);

const argv = process.argv.slice(2);
const command = argv.shift();
if (!command || command === '-h' || command === '--help' || !['export', 'info'].includes(command)) { console.log(HELP); process.exit(command && !['-h', '--help'].includes(command) ? 1 : 0); }

const opts = { out: '.', lods: null, separate: false, textures: true, compress: true, quantize: true, extras: false, colours: true, windInColor: false, windInUv: false, engine: undefined, textureSize: 512, seed: undefined, colliders: false, colliderSuffix: undefined };
const files = [];
const bulk = { kinds: undefined, seeds: undefined, ages: undefined, seasons: undefined, dryRun: false };
let file;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i], next = () => { if (i + 1 >= argv.length) fail(`${a} needs a value`); return argv[++i]; };
  if (a === '-o' || a === '--out') opts.out = next();
  else if (a === '--lods') opts.lods = next().split(',').map(Number);
  else if (a === '--separate') opts.separate = true;
  else if (a === '--no-textures') opts.textures = false;
  else if (a === '--bark-dir') opts.barkDir = resolve(next());
  else if (a === '--mesh-dir') opts.meshDir = resolve(next());
  else if (a === '--no-compress') opts.compress = false;
  else if (a === '--no-quantize') opts.quantize = false;
  else if (a === '--no-extras') opts.extras = false;
  else if (a === '--extras') opts.extras = true;
  else if (a === '--no-colours' || a === '--no-colors') opts.colours = false;
  else if (a === '--wind-in-color') opts.windInColor = true;
  else if (a === '--wind-in-uv') opts.windInUv = true;
  else if (a === '--engine') opts.engine = next();
  else if (a === '--colliders') opts.colliders = true;
  else if (a === '--collider-suffix') opts.colliderSuffix = next();
  else if (a === '--texture-size') opts.textureSize = Number(next());
  else if (a === '--seed') opts.seed = Number(next());
  else if (a === '--kind' || a === '--kinds') bulk.kinds = next().split(',').map((s) => s.trim());
  else if (a === '--seeds') bulk.seeds = next();
  else if (a === '--ages') bulk.ages = next();
  else if (a === '--seasons') bulk.seasons = next();
  else if (a === '--dry-run') bulk.dryRun = true;
  // (an impostor is drawn by a GPU: Node has none, so the command says where to make one)
  else if (a === '--impostor') { console.error('foliage: impostors need the browser (a WebGL context to bake the atlas): use the studio\'s Export GLB, "Include impostor", or bakeImpostor from @foliage/three/impostor with exportGLB(recipe, { impostor: bake }).'); process.exit(1); }
  else if (a.startsWith('-')) fail(`unknown option ${a}`);
  else files.push(a);
}
file = files[0];
// (an engine's preset: the flags it stands for, set here and printed, so the file says what it was made with)
if (opts.engine !== undefined) {
  const p = ENGINE_PRESETS[opts.engine];
  if (!p) fail(`--engine takes one of ${ENGINES.join(', ')} (got "${opts.engine}")`);
  if (p.options.compress === 'none') opts.compress = false;
  if (p.options.quantize === false) opts.quantize = false;
  if (p.options.wind === 'TEXCOORD_2') opts.windInUv = true;
  if (p.options.wind === 'COLOR_0') opts.windInColor = true;
  console.error(`foliage: --engine ${opts.engine}: ${p.flags.length ? p.flags.join(' ') : 'the defaults (meshopt, quantised, wind in _WIND)'}`);
}
if (opts.windInUv && opts.windInColor) fail('--wind-in-uv and --wind-in-color: one or the other');
const isBulk = command === 'export' && (files.length > 1 || (file && statSafe(file)?.isDirectory()) || bulk.kinds || bulk.seeds !== undefined || bulk.ages || bulk.seasons || bulk.dryRun);
if (command === 'info' && files.length > 1) fail(`one recipe at a time (got ${files.join(' and ')})`);
function statSafe(p) { try { return statSync(resolve(p)); } catch { return null; } }
function fail(message) { console.error(`foliage: ${message}\n\n${HELP}`); process.exit(1); }
if (!file) fail('which recipe?');
if (opts.lods && opts.lods.some((d) => !(d >= 0 && d <= 1))) fail('--lods takes numbers from 0 to 1, e.g. 1,0.4,0.1');
if (!(opts.textureSize >= 16 && (opts.textureSize & (opts.textureSize - 1)) === 0)) fail('--texture-size must be a power of two, 16 or more');
if (opts.seed !== undefined && !(Number.isInteger(opts.seed) && opts.seed >= 0)) fail('--seed must be a whole number 0 or more');

let recipe;
if (!isBulk) try { recipe = JSON.parse(readFileSync(resolve(file), 'utf8')); } catch (err) { fail(`cannot read ${file}: ${err.message}`); }
// (a recipe's scanned bark pack, from --bark-dir or this repository's assets/bark, embedded when found)
const barkPackOf = (recipe) => {
  const t = recipe.surface?.barkPack, dir = join(opts.barkDir ?? fileURLToPath(new URL('../../../assets/bark', import.meta.url)), String(t));
  if (!opts.textures || !t || t === 'none' || !existsSync(join(dir, 'orm-512.jpg'))) return null;
  return { type: t, color: readFileSync(join(dir, 'color-512.jpg')), normal: readFileSync(join(dir, 'normal.jpg')), orm: readFileSync(join(dir, 'orm-512.jpg')) };
};
// (per-file flags are all here: a further one, a collision shape say, is another key and a line in bulkJob below)
const optionsFor = (recipe, lods, seed) => ({ lods, textures: opts.textures, textureSize: opts.textureSize, quantize: opts.quantize, compress: opts.compress ? 'meshopt' : 'none', extraAttributes: opts.extras, colours: opts.colours, wind: opts.windInColor ? 'COLOR_0' : opts.windInUv ? 'TEXCOORD_2' : '_WIND', seed, barkPack: barkPackOf(recipe) });
const options = (lods) => optionsFor(recipe, lods, opts.seed);
// (T-919: the shipped mesh a recipe names, from --mesh-dir or this repository's assets/mesh, as bytes; null if none)
const meshFileOf = (recipe) => {
  const n = shippedMeshName(recipe), f = n && join(opts.meshDir ?? fileURLToPath(new URL('../../../assets/mesh', import.meta.url)), `${n}.glb`);
  return f && existsSync(f) ? new Uint8Array(readFileSync(f)) : null;
};
// (the collision file beside a plant's GLB: nothing is written for a plant that has no shapes, as a flower; a shipped
// mesh's shapes are fitted to its finest level)
const writeColliders = (r, seed, path) => {
  const mesh = meshFileOf(r);
  const set = colliders(r, { ...(seed === undefined ? {} : { seed }), ...(mesh ? { geometry: shippedGeometry(mesh) } : {}) });
  if (!set.shapes.length) return;
  const glb = collidersGLB(set, opts.colliderSuffix ? { suffix: opts.colliderSuffix } : {});
  writeFileSync(path, glb);
  console.log(`${path}  ${kb(glb.length)}  ${set.shapes.length} collision shape${set.shapes.length === 1 ? '' : 's'}`);
};
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
if (isBulk) await bulkExport();
const row = (cells) => cells.map((c, i) => (i ? String(c).padStart(12) : String(c).padEnd(34))).join('');

if (isBulk) { /* done above */ } else if (command === 'info') {
  const lods = opts.lods ?? [...DEFAULT_LODS];
  console.log(row(['level', 'detail', 'triangles', 'bytes', 'gzipped']));
  const parts = [];
  for (let i = 0; i < lods.length; i++) {
    const r = await exportPlant(recipe, options([lods[i]]));
    console.log(row([`${r.lods[0].name.replace(/_LOD0$/, `_LOD${i}`)}.glb`, lods[i], r.lods[0].triangles, kb(r.glb.length), kb(gzipSync(r.glb).length)]));
    parts.push(sizeBreakdown(r.glb));
  }
  if (lods.length > 1) {
    const all = await exportPlant(recipe, options(lods));
    console.log(row([`all levels in one`, '', all.lods.reduce((s, l) => s + l.triangles, 0), kb(all.glb.length), kb(gzipSync(all.glb).length)]));
  }
  // Where the bytes go, level by level (as stored: after quantisation and meshopt).
  console.log(`\nwhere the bytes go${opts.compress && opts.quantize ? ' (meshopt-compressed sizes)' : ''}`);
  const names = [...new Set(parts.flatMap((p) => p.map((e) => e.name)))];
  console.log(row(['', ...lods.map((d, i) => `LOD${i} (${d})`)]));
  for (const name of names) console.log(row([name, ...parts.map((p) => { const e = p.find((x) => x.name === name); return e ? kb(e.bytes) : '-'; })]));
} else {
  const lods = opts.lods ?? [1];
  mkdirSync(opts.out, { recursive: true });
  const shipped = meshFileOf(recipe);
  const r = shipped ? shippedResult(opts.quantize ? shipped : plainShipped(shipped)) : await exportPlant(recipe, options(lods));
  const id = shipped ? recipe.id : r.lods[0].name.replace(/_LOD0$/, '');
  const path = join(opts.out, `${id}.glb`);
  writeFileSync(path, r.glb);
  if (opts.colliders) writeColliders(recipe, opts.seed, join(opts.out, `${id}_colliders.glb`));
  console.log(`${path}  ${kb(r.glb.length)} (${kb(gzipSync(r.glb).length)} gzipped)  ${r.lods.map((l) => `${l.name} ${l.triangles} triangles`).join(', ')}`);
  if (opts.separate && !shipped) for (let i = 0; i < lods.length; i++) {
    const one = await exportPlant(recipe, options([lods[i]]));
    const p = join(opts.out, `${id}_LOD${i}.glb`);
    writeFileSync(p, one.glb);
    console.log(`${p}  ${kb(one.glb.length)} (${kb(gzipSync(one.glb).length)} gzipped)  ${one.lods[0].triangles} triangles`);
  }
}

// Bulk export: the plan (src/batch.ts) from every recipe found, then each file written, then manifest.json.
async function bulkExport() {
  const t0 = Date.now();
  // (the recipe.json files under a folder, sorted so the order and the manifest are the same on every machine)
  const find = (dir) => readdirSync(dir, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1)).flatMap((e) =>
    e.isDirectory() ? (e.name === 'node_modules' || e.name.startsWith('.') ? [] : find(join(dir, e.name))) : e.name === 'recipe.json' ? [join(dir, e.name)] : []);
  const paths = files.flatMap((f) => { const s = statSafe(f); if (!s) fail(`cannot read ${f}`); return s.isDirectory() ? find(resolve(f)) : [resolve(f)]; });
  const inputs = paths.map((p) => { try { return { path: p, recipe: JSON.parse(readFileSync(p, 'utf8')) }; } catch (err) { return fail(`cannot read ${p}: ${err.message}`); } });
  if (bulk.kinds) for (const k of bulk.kinds) if (!KINDS.includes(k)) fail(`--kind: unknown kind "${k}" (${KINDS.join(', ')})`);
  let jobs;
  try {
    const vary = { seeds: bulk.seeds, ages: bulk.ages && parseNumberList('--ages', bulk.ages, 0, 1), seasons: bulk.seasons && parseNumberList('--seasons', bulk.seasons, 0, 1) };
    jobs = planBatch(inputs, vary, bulk.kinds, opts.seed, (r) => meshFileOf(r) !== null);
  } catch (err) { fail(err.message); }
  if (!jobs.length) fail(`no recipes to export (${inputs.length} found${bulk.kinds ? `, none of kind ${bulk.kinds.join(' or ')}` : ''})`);
  const lods = opts.lods ?? [1];
  if (bulk.dryRun) {
    for (const j of jobs) console.log(join(opts.out, j.file));
    console.log(`${jobs.length} file${jobs.length === 1 ? '' : 's'} would be written (dry run: nothing written)`);
    process.exit(0);
  }
  const target = (file) => { const p = join(opts.out, file); mkdirSync(dirname(p), { recursive: true }); return p; };
  const { manifest, bytes } = await runBatch(jobs, {
    detail: lods[0],
    async exportJob(job) {
      const shipped = meshFileOf(job.recipe);
      const result = shipped ? shippedResult(opts.quantize ? shipped : plainShipped(shipped)) : await exportPlant(job.recipe, optionsFor(job.recipe, lods, job.seedOption));
      if (opts.colliders) writeColliders(job.recipe, job.seedOption, target(job.file.replace(/\.glb$/, '_colliders.glb')));
      const separate = [];
      if (opts.separate && !shipped) for (let i = 0; i < lods.length; i++) {
        const one = await exportPlant(job.recipe, optionsFor(job.recipe, [lods[i]], job.seedOption));
        separate.push({ name: `${job.name}_LOD${i}`, bytes: one.glb, triangles: one.lods[0].triangles });
      }
      return { result, separate };
    },
    write: (file, data) => writeFileSync(target(file), data),
    report: (line) => console.log(line),
  }, GENERATOR);
  writeFileSync(target('manifest.json'), manifestText(manifest));
  console.log(`${manifest.files.length} file${manifest.files.length === 1 ? '' : 's'}, ${kb(bytes)}, ${((Date.now() - t0) / 1000).toFixed(1)} s; manifest ${join(opts.out, 'manifest.json')}`);
  if (manifest.failed.length) {
    console.error(`${manifest.failed.length} failed:`);
    for (const f of manifest.failed) console.error(`  ${f.file}: ${f.error}`);
    process.exit(1);
  }
  process.exit(0);
}
