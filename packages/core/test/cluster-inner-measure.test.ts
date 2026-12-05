// T-1139 measurement, not a check: what share of each record level's leaves is hidden from outside the crown, for the
// forest's four species. Runs only with INNER_MEASURE=1 (it grows four trees and takes a while); prints a table.
import { describe, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { solidLeaves } from '../src/cluster';
import { buildRecordDag } from '../src/cluster-dag';
import { leafVisibility, templateArea } from '../src/cluster-inner';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const IDS = (process.env.INNER_IDS ?? 'tree/oak,tree/birch,tree/norway-spruce,bush/hazel').split(',');

describe.skipIf(!process.env.INNER_MEASURE)('inner leaves: hidden share by level', () => {
  for (const id of IDS) test(id, () => {
    const r = recipe(id), solid = solidLeaves(r, grow({ ...r, detail: 1 }), { instanced: true }), L = solid.leafRecords!;
    const T = L.tpl;
    let t0 = performance.now();
    const vis = leafVisibility(L, L.records, Number(process.env.INNER_RES ?? 32));
    { let A = 0; const ta = templateArea(L); for (let i = 0; i < L.records.length / 24; i++) A += ta * L.records[i * 24 + 9] * L.records[i * 24 + 10]; console.log(`${id}: leaf area ${A.toFixed(0)} m2 (template ${ta.toFixed(3)})`); }
    const tVis = performance.now() - t0;
    t0 = performance.now();
    const rd = buildRecordDag(L, [T[3], T[L.variants * 4 + 3]], 0);
    const tDag = performance.now() - t0;
    const lines: string[] = [`${id}: ${L.records.length / 24} leaves, grid ${vis.dims.join('x')} cell ${vis.cell.toFixed(2)} m, visibility ${tVis.toFixed(0)} ms, record dag ${tDag.toFixed(0)} ms`];
    // (distribution over level 0: best weighted view, and the mean)
    const q = (a: Float32Array, p: number) => { const s = Float32Array.from(a).sort(); return s[Math.floor(p * (s.length - 1))].toFixed(3); };
    lines.push(`  visible quantiles 5/10/25/50/75%: ${[0.05, 0.1, 0.25, 0.5, 0.75].map((p) => q(vis.visible, p)).join(' ')}; mean: ${[0.05, 0.1, 0.25, 0.5, 0.75].map((p) => q(vis.mean, p)).join(' ')}`);
    const TH = [0.01, 0.02, 0.05, 0.1, 0.2];
    lines.push(`  level  records  hidden share at visible < ${TH.join(' / ')}  (by area at 0.05)`);
    const levels = new Map<number, number[]>();
    for (const c of rd.clusters) { let l = levels.get(c.level); if (!l) levels.set(c.level, (l = [])); for (let i = c.first; i < c.first + c.count; i++) l.push(i); }
    for (const [lv, rows] of [...levels].sort((a, b) => a[0] - b[0])) {
      const share = TH.map((th) => rows.filter((i) => vis.visible[rd.source[i]] < th).length / rows.length);
      let aAll = 0, aHid = 0;
      for (const i of rows) { const a = rd.records[i * 24 + 9] * rd.records[i * 24 + 10]; aAll += a; if (vis.visible[rd.source[i]] < 0.05) aHid += a; }
      lines.push(`  L${lv}  ${String(rows.length).padStart(7)}  ${share.map((s) => (100 * s).toFixed(1).padStart(5) + '%').join(' ')}  (${(100 * aHid / aAll).toFixed(1)}%)`);
    }
    // (a view-dependent cull, for comparison: per direction, the share of a level's records in clusters none of whose
    // records is seen from that direction (exp(-depth) >= 0.05))
    const vm = leafVisibility(L, L.records, Number(process.env.INNER_RES ?? 32), 48, 0.05), seen = vm.seen!;
    for (const lv of [2, 3, 4, 5, 6]) {
      const cs = rd.clusters.filter((c) => c.level === lv);
      let tot = 0; const hid = new Float64Array(48), hidRec = new Float64Array(48);
      for (const c of cs) {
        let m0 = 0, m1 = 0;
        for (let i = c.first; i < c.first + c.count; i++) { const s0 = seen[rd.source[i] * 2], s1 = seen[rd.source[i] * 2 + 1]; m0 |= s0; m1 |= s1; for (let d = 0; d < 48; d++) if (!(((d < 32 ? s0 : s1) >>> (d & 31)) & 1)) hidRec[d]++; }
        tot += c.count;
        for (let d = 0; d < 48; d++) if (!(((d < 32 ? m0 : m1) >>> (d & 31)) & 1)) hid[d] += c.count;
      }
      const side = [...Array(48).keys()].filter((d) => Math.abs(1 - (2 * (d + 0.5)) / 48) < 0.35), top = [...Array(48).keys()].filter((d) => 1 - (2 * (d + 0.5)) / 48 > 0.5);
      const avg = (ds: number[], a: Float64Array) => (100 * ds.reduce((s, d) => s + a[d], 0) / ds.length / tot).toFixed(1);
      lines.push(`  view-dependent L${lv}: records hidden from one side direction ${avg(side, hidRec)}%, from above ${avg(top, hidRec)}%; whole clusters hidden: side ${avg(side, hid)}%, above ${avg(top, hid)}%`);
    }
    console.log(lines.join('\n'));
  }, 600000);
});
