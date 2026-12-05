#!/usr/bin/env node
// Geometry hash: grows every plant under plants/ at detail 1 and writes, per plant, a short sha1 of each geometry part's
// typed arrays (bark: positions, normals, uvs, joint, occlusion and indices separately; every other part as one hash).
// Two runs on two states of the source say exactly which plants and which parts changed, which is the proof a
// refactor, a size cut or a bundling change has left the geometry byte-identical.
//   node scripts/geometry-hash.mjs OUT.json [id,id]        hash all plants (or only these ids) into OUT.json
//   node scripts/geometry-hash.mjs --diff A.json B.json    compare two files, one line per kind
//   node scripts/geometry-hash.mjs --root DIR OUT.json     hash another checkout of the repo (it needs the same
//                                                          layout; node_modules is taken from this repo)
//   node scripts/geometry-hash.mjs --help
// It loads the source through vite's module loader, so it needs no build and starts no server or browser.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(0, 12).map((l) => l.slice(3)).join('\n'));
  process.exit(0);
}
if (argv[0] === '--diff') {
  const A = JSON.parse(readFileSync(argv[1], 'utf8')), B = JSON.parse(readFileSync(argv[2], 'utf8'));
  const byKind = {};
  for (const id of Object.keys(A)) {
    const a = A[id], b = B[id];
    if (!b) { console.log('missing in B:', id); continue; }
    const diff = Object.keys({ ...a.h, ...b.h }).filter((k) => a.h[k] !== b.h[k]);
    const kk = (byKind[a.kind] ??= { same: 0, changed: [] });
    if (diff.length) kk.changed.push(`${id}[${diff.join(',')}]`); else kk.same++;
  }
  for (const id of Object.keys(B)) if (!A[id]) console.log('missing in A:', id);
  for (const [k, v] of Object.entries(byKind)) console.log(`${k}: ${v.same} same, ${v.changed.length} changed${v.changed.length ? ': ' + v.changed.join(' ') : ''}`);
  process.exit(0);
}
let root = HERE;
const ri = argv.indexOf('--root');
if (ri >= 0) { root = resolve(argv[ri + 1]); argv.splice(ri, 2); }
const [outFile, onlyArg] = argv;
const only = onlyArg?.split(',');
const { createServer } = await import(pathToFileURL(join(HERE, 'node_modules/vite/dist/node/index.js')).href);
const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, watch: null, fs: { strict: false } }, appType: 'custom', logLevel: 'silent' });
const core = await server.ssrLoadModule('/packages/core/src/index.ts');
await server.ssrLoadModule('/packages/core/src/extras.ts').then((m) => m.useExtras?.());
const sha = (a) => createHash('sha1').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 16);
const out = {};
for (const kind of readdirSync(join(root, 'plants')).filter((k) => !k.startsWith('.'))) {
  for (const id of readdirSync(join(root, 'plants', kind))) {
    const f = join(root, 'plants', kind, id, 'recipe.json');
    if (!existsSync(f) || (only && !only.includes(id))) continue;
    const g = core.grow({ ...JSON.parse(readFileSync(f, 'utf8')), detail: 1 }), h = {};
    for (const [part, m] of Object.entries(g.parts)) {
      if (!m) continue;
      if (part === 'bark') { for (const k of ['positions', 'normals', 'uvs', 'joint', 'occlusion', 'indices']) if (m[k]) h[`bark.${k}`] = sha(m[k]); }
      else h[part] = createHash('sha1').update(Object.values(m).filter((x) => x?.buffer).map(sha).join()).digest('hex').slice(0, 16);
    }
    out[id] = { kind, h, tri: g.stats.triangles };
  }
}
writeFileSync(outFile, JSON.stringify(out));
console.log('hashed', Object.keys(out).length);
await server.close();
