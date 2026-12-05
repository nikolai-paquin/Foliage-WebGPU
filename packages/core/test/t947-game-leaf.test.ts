// T-947: the game tier's 'leaf' near form (growGameLeaf, a test): the detailed plant thinned to 20,000, 15,000 and
// 12,000 triangles. On oak, norway-spruce, golden-aspen and azalea: within each ceiling and no more than a tenth under
// it, at most three parts, the same bytes twice, the crown's measured cover matched, petals thinned at the leaves'
// share, every kept leaf still on its twig (its base where the detailed leaf's base is), and the existing game forms
// (growGame, 'low' and 'high', near and far, with and without the bake plan) byte-identical to before T-947.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type MeshData, type Recipe } from '../src/index';
import '../src/extras';
import { growGame, growGameLeaf } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (path: string) => normalise(JSON.parse(readFileSync(`${root}${path}/recipe.json`, 'utf8')) as Recipe);
const hash = (arrays: unknown[], rest = '') => {
  const h = createHash('sha1');
  for (const a of arrays) if (ArrayBuffer.isView(a)) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  h.update(rest);
  return h.digest('hex').slice(0, 12);
};
/** Each leaf's base (its least-fluttering corners' mean), as found by the form itself. */
function bases(m: MeshData) {
  const out: number[][] = [], nv = m.positions.length / 3, up = Int32Array.from({ length: nv }, (_, i) => i);
  const r = (x: number): number => (up[x] === x ? x : (up[x] = r(up[x])));
  for (let t = 0; t < m.indices.length; t += 3) { const a = r(m.indices[t]); up[r(m.indices[t + 1])] = a; up[r(m.indices[t + 2])] = a; }
  const groups = new Map<number, number[]>();
  for (let v = 0; v < nv; v++) { const g = r(v); groups.set(g, [...(groups.get(g) ?? []), v]); }
  for (const vs of groups.values()) {
    const lo = Math.min(...vs.map((v) => m.wind[v * 4 + 3])), at = vs.filter((v) => m.wind[v * 4 + 3] <= lo + 0.02);
    out.push([0, 1, 2].map((k) => at.reduce((s, v) => s + m.positions[v * 3 + k], 0) / at.length));
  }
  return out;
}

const PLANTS = ['tree/oak', 'tree/norway-spruce', 'tree/golden-aspen', 'bush/azalea'];
const BUDGETS = [20000, 15000, 12000];

describe('game tier, the leaf near form (T-947)', () => {
  it.each(PLANTS)('%s: budgets, parts, cover, petals, leaves on their twigs', (path) => {
    const r = recipe(path), full = grow({ ...r, detail: 1 });
    for (const budget of BUDGETS) {
      const g = growGameLeaf(r, { budget, from: full }), f = g.leafForm;
      expect(g.stats.triangles).toBeLessThanOrEqual(budget);
      expect(g.stats.triangles).toBeGreaterThanOrEqual(budget * 0.9);
      expect(Object.keys(g.parts).length).toBeLessThanOrEqual(3);
      expect(f.wood.triangles).toBe(g.parts.bark!.indices.length / 3);
      for (const s of [f.leaves, f.petals]) if (s) {
        expect(s.scale).toBeGreaterThanOrEqual(1);
        expect(Math.abs(s.cover[1] - s.cover[0]) / s.cover[0]).toBeLessThan(0.02);
      }
      if (f.petals) expect(Math.abs(f.petals.share - f.leaves!.share)).toBeLessThan(0.01);
      // (a leaf is enlarged about its base, so every kept leaf's base is a detailed leaf's base)
      // (looked up in 1 cm cells, the cell and its neighbours, within 0.5 mm)
      const cells = new Map<string, number[][]>(), key = (b: number[], d = [0, 0, 0]) => b.map((x, k) => Math.floor(x * 100) + d[k]).join(',');
      for (const b of bases(full.parts.leaves!)) cells.set(key(b), [...(cells.get(key(b)) ?? []), b]);
      const D = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z])));
      const off = bases(g.parts.leaves!).filter((b) => !D.some((d) => (cells.get(key(b, d)) ?? []).some((c) => Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]) < 5e-4)));
      expect(off.length).toBe(0);
      // (the attributes the detailed materials read are all there)
      const L = g.parts.leaves!, nv = L.positions.length / 3;
      expect([L.normals.length, L.uvs.length, L.wind.length, L.occlusion.length, L.tint!.length]).toEqual([nv * 3, nv * 2, nv * 4, nv, nv]);
    }
  }, 60000);

  it('is deterministic: the same recipe and budget give the same bytes', () => {
    const r = recipe('bush/azalea');
    const a = growGameLeaf(r, { budget: 12000 }), b = growGameLeaf(r, { budget: 12000 });
    for (const part of ['bark', 'leaves', 'petals'] as const) {
      const x = a.parts[part]!, y = b.parts[part]!;
      expect(hash(Object.values(x))).toBe(hash(Object.values(y)));
    }
    expect(a.leafForm).toEqual(b.leafForm);
  }, 30000);

  // (sha1 of every array of growGame's forms, as taken before T-947 on the same code; the two 'high far bake' entries
  // taken again at T-954, whose far fixes change the baked far form on purpose: bark sources, flare ring, no riders)
  const BEFORE: Record<string, string> = {
    'tree/oak low near': '029e6092a3d1', 'tree/oak low far': '12d393e85c95', 'tree/oak high near': '58632cebf587', 'tree/oak high near bake': '9ea15f11a0b4', 'tree/oak high far': '56b8fa01ef38', 'tree/oak high far bake': '9a8d5ed64022',
    'tree/norway-spruce low near': 'c835b7b0d92b', 'tree/norway-spruce low far': '64c836d4ce05', 'tree/norway-spruce high near': '43ce467c9b4f', 'tree/norway-spruce high near bake': 'fb18af3a7071', 'tree/norway-spruce high far': 'ab08cff3294a', 'tree/norway-spruce high far bake': '928836aedd1a',
  };
  it('leaves the existing game forms byte-identical', () => {
    for (const path of ['tree/oak', 'tree/norway-spruce']) {
      const r = recipe(path), full = grow({ ...r, detail: 1 });
      growGameLeaf(r, { budget: 12000, from: full });
      for (const quality of ['low', 'high'] as const) for (const level of ['near', 'far'] as const) for (const bake of quality === 'high' ? [undefined, {}] : [undefined]) {
        const g = growGame(r, { level, quality, from: full, bake });
        const arrays = Object.values(g.parts).flatMap((m) => Object.values(m));
        expect(hash(arrays, JSON.stringify({ ...g, parts: undefined })), `${path} ${quality} ${level}${bake ? ' bake' : ''}`).toBe(BEFORE[`${path} ${quality} ${level}${bake ? ' bake' : ''}`]);
      }
    }
  }, 60000);
});
