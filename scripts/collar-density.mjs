#!/usr/bin/env node
// Collar density: how evenly the bark texture is spread over a tree's limb collars. For every collar triangle (all three
// corners on a collar skirt, flagged in the bark's joint array) it takes the singular values of the map from the triangle
// (metres) to bark space (metres-equivalent) for the limb (2 pi rg u, v) and for the parent (2 pi rgP pu, pv); 1 is the
// trunk's own density. The limb map is read where the limb's share is under 0.5 (the pixel wears the limb's bark), the
// parent's where it is over. Prints, per tree, the median and 95th percentile of the larger value, the smaller value's
// 5th percentile and median, and the share of values between 0.7 and 1.4.
//   node scripts/collar-density.mjs                 twelve trees
//   node scripts/collar-density.mjs oak,birch       these tree ids
//   SPLIT=0.4 node scripts/collar-density.mjs oak   read the limb map where the share is under 0.4
//   node scripts/collar-density.mjs --help
// It loads the source through vite's module loader (no build, no browser).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(0, 12).map((l) => l.slice(3)).join('\n'));
  process.exit(0);
}
const { createServer } = await import(join(ROOT, 'node_modules/vite/dist/node/index.js'));
const server = await createServer({ root: ROOT, configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent' });
const core = await server.ssrLoadModule('/packages/core/src/index.ts');
await server.ssrLoadModule('/packages/core/src/extras.ts').then((m) => m.useExtras?.());
const tb = await server.ssrLoadModule('/packages/three/src/bark.ts');
const ids = (process.argv[2] ?? 'oak,great-oak,maple,london-plane,beech,birch,linden,poplar,scots-pine,olive,sweet-chestnut,ancient-oak').split(',');
const sv = (a, b, c, d) => { // singular values of [[a, b], [c, d]]
  const s1 = a * a + b * b + c * c + d * d, det = Math.abs(a * d - b * c), r = Math.sqrt(Math.max(0, s1 * s1 / 4 - det * det));
  return [Math.sqrt(s1 / 2 + r), Math.sqrt(Math.max(0, s1 / 2 - r))];
};
const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN;
for (const id of ids) {
  const r = JSON.parse(readFileSync(join(ROOT, 'plants/tree', id, 'recipe.json'), 'utf8'));
  const b = core.grow({ ...r, detail: 1 }).parts.bark, P = b.positions, U = b.uvs, J = b.joint, I = b.indices;
  const { bark, joint } = tb.barkAttributes(P, U, J);
  const fl = (k) => J[k * 4 + 3] >= 1 && J[k * 4 + 3] % 1 === 0.5;
  const res = { limb: [[], []], par: [[], []] };
  for (let t = 0; t < I.length; t += 3) {
    const v = [I[t], I[t + 1], I[t + 2]];
    if (!v.every(fl)) continue;
    const p = v.map((k) => [P[k * 3], P[k * 3 + 1], P[k * 3 + 2]]);
    const e1 = p[1].map((x, i) => x - p[0][i]), e2 = p[2].map((x, i) => x - p[0][i]);
    const l1 = Math.hypot(...e1); if (l1 < 1e-7) continue;
    const x = e1.map((q) => q / l1), n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], ln = Math.hypot(...n);
    if (ln < 1e-10) continue;
    const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]].map((q) => q / ln);
    const a1 = [l1, 0], a2 = [e2[0] * x[0] + e2[1] * x[1] + e2[2] * x[2], e2[0] * y[0] + e2[1] * y[1] + e2[2] * y[2]];
    const share = v.reduce((s, k) => s + joint[k * 4 + 3], 0) / 3;
    const lim = process.env.SPLIT ? share < Number(process.env.SPLIT) : share < 0.5;
    const map = lim ? (k) => [2 * Math.PI * bark[k * 4 + 3] * U[k * 2], U[k * 2 + 1]] : (k) => [2 * Math.PI * joint[k * 4 + 2] * joint[k * 4], joint[k * 4 + 1]];
    const m = v.map(map), d1 = [m[1][0] - m[0][0], m[1][1] - m[0][1]], d2 = [m[2][0] - m[0][0], m[2][1] - m[0][1]];
    // J * [a1 a2] = [d1 d2]  =>  J = [d1 d2] inv([a1 a2])
    const det = a1[0] * a2[1] - a2[0] * a1[1], inv = [a2[1] / det, -a2[0] / det, -a1[1] / det, a1[0] / det];
    const Jm = [d1[0] * inv[0] + d2[0] * inv[2], d1[0] * inv[1] + d2[0] * inv[3], d1[1] * inv[0] + d2[1] * inv[2], d1[1] * inv[1] + d2[1] * inv[3]];
    const [s1, s2] = sv(...Jm), w = res[lim ? 'limb' : 'par'];
    if (process.env.DBG && share < 0.5 && s1 > 5 && (globalThis.dbg = (globalThis.dbg ?? 0) + 1) < 6) console.log('dbg', v, v.map((k) => [U[k * 2].toFixed(3), U[k * 2 + 1].toFixed(3), bark[k * 4 + 3].toFixed(3), J[k * 4 + 2].toFixed(2)].join(' ')), a1, a2, Jm.map((x) => x.toFixed(2)));
    w[0].push(s1); w[1].push(s2);
  }
  const fmt = (w) => { const a = w[0].slice().sort((p, q) => p - q), c = w[1].slice().sort((p, q) => p - q); const all = [...a, ...c].sort((p, q) => p - q); return `n ${a.length} max(p50 ${pct(a, 0.5).toFixed(2)} p95 ${pct(a, 0.95).toFixed(2)}) min(p5 ${pct(c, 0.05).toFixed(2)} p50 ${pct(c, 0.5).toFixed(2)}) in[0.7,1.4] ${(100 * all.filter((s) => s >= 0.7 && s <= 1.4).length / Math.max(1, all.length)).toFixed(0)}%`; };
  console.log(`${id.padEnd(15)} limb ${fmt(res.limb)} | parent ${fmt(res.par)}`);
}
await server.close();
