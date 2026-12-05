// T-1139 measurement, not a check (INNER_MEASURE=1): the crown's silhouette coverage with the inner leaves dropped,
// against the same level without the drop, from six directions; and the records saved.
import { describe, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { solidLeaves } from '../src/cluster';
import { buildRecordDag } from '../src/cluster-dag';
import { coverage, hiddenLeaves } from '../src/cluster-inner';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const IDS = (process.env.INNER_IDS ?? 'tree/oak,tree/norway-spruce').split(',');
const TH = (process.env.INNER_TH ?? '0.05,0.2').split(',').map(Number);

describe.skipIf(!process.env.INNER_MEASURE)('inner leaves: coverage', () => {
  for (const id of IDS) test(id, () => {
    const r = recipe(id), L = solidLeaves(r, grow({ ...r, detail: 1 }), { instanced: true }).leafRecords!, T = L.tpl, R = 24;
    const off = buildRecordDag(L, [T[3], T[L.variants * 4 + 3]], 0);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < L.records.length / R; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], L.records[i * R + k]); hi[k] = Math.max(hi[k], L.records[i * R + k]); }
    const frame = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2).concat(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
    const dirs = [[1, 0, 0], [0, 0, 1], [-0.7, 0, 0.7], [1, 0.6, 0], [0, 1, 0.01], [0.5, -0.4, -0.5]];
    const rows = (rd: typeof off, lv: number) => { const out: number[] = []; for (const c of rd.clusters) if (c.level === lv) for (let i = c.first; i < c.first + c.count; i++) out.push(i); return out; };
    const kind = L.needles ? 0 : 1;
    const lines = [id];
    for (const th of TH) {
      const on = buildRecordDag(L, [T[3], T[L.variants * 4 + 3]], 0, 0, 16, 1, undefined, { hidden: hiddenLeaves(L, th), from: 2 });
      for (const lv of [3, 5]) {
        const a = rows(off, lv), b = rows(on, lv);
        // (pixels so that the level's median leaf is about 8 px long, as where a level starts on screen)
        const lens = a.map((i) => off.records[i * R + 9] * L.length).sort((x, y) => x - y), px = Math.min(1600, Math.round((8 / lens[lens.length >> 1]) * 2 * frame[3]));
        const cov = dirs.map((d) => { const x = coverage(L, off.records, a, a.map(() => kind), d, frame, px).covered, y = coverage(L, on.records, b, b.map(() => kind), d, frame, px).covered; return (100 * (y - x)) / x; });
        lines.push(`  threshold ${th} L${lv}: records ${a.length} -> ${b.length} (${(100 - (100 * b.length) / a.length).toFixed(1)}% fewer); ${px} px; coverage change by direction ${cov.map((c) => c.toFixed(2) + '%').join(' ')}`);
      }
    }
    console.log(lines.join('\n'));
  }, 900000);
});
