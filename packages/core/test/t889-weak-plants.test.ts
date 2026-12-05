// T-889: plants an audit of the museum view found broken or weak. Each block pins the cause that was fixed, so it
// fails with the fix taken out (checked by running it on the files as they were).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';

const load = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const withSt = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;

describe('moss cushion lies on the ground', () => {
  const r = load('grass', 'moss-clump'), st = r.structure as unknown as { patchRadius: number; cushion: number };
  const p = grow(r).parts.blades!.positions, R = st.patchRadius, Hd = R * st.cushion * 0.85;
  it('its foot is sunk about 0.3 of its height into the ground', () => {
    let lo = Infinity;
    for (let i = 1; i < p.length; i += 3) lo = Math.min(lo, p[i]);
    expect(lo).toBeLessThan(-0.25 * Hd);
  });
  it('its rim comes in low: near the edge it stands under a quarter of its top, not a wall', () => {
    let hi = -Infinity; const ys: number[] = [];
    for (let i = 0; i < p.length; i += 3) { hi = Math.max(hi, p[i + 1]); const w = Math.hypot(p[i], p[i + 2]) / R; if (w > 0.85 && w < 0.9) ys.push(p[i + 1]); }
    ys.sort((a, b) => a - b);
    expect(ys[ys.length >> 1] / hi).toBeLessThan(0.25);
  });
});

describe('wheat ears', () => {
  // (one ear alone: its grains and awns, the pieces marked u 2..3, above the straw)
  const one = grow(withSt(load('grass', 'wheat'), { seedHeads: 1, density: 1, awns: 0.35 })).parts.blades!;
  const pts: [number, number, number][] = [];
  for (let v = 0; v < one.positions.length / 3; v++) if (one.uvs[v * 2] >= 2) pts.push([one.positions[v * 3], one.positions[v * 3 + 1], one.positions[v * 3 + 2]]);
  it('are slim spikes: about a ninth as wide as long, not plump blobs', () => {
    const ys = pts.map((q) => q[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // (width across the ear at mid-length, from the grains there)
    const mid = pts.filter((q) => Math.abs(q[1] - (y0 + y1) / 2) < (y1 - y0) * 0.1);
    const cx = mid.reduce((s, q) => s + q[0], 0) / mid.length, cz = mid.reduce((s, q) => s + q[2], 0) / mid.length;
    const w = 2 * Math.max(...mid.map((q) => Math.hypot(q[0] - cx, q[2] - cz)));
    expect(w / (y1 - y0)).toBeLessThan(0.15);
  });
  it('carry a few thin awns (triangles, not diamonds) when awns is under 0.5', () => {
    const m = one, thin = { n: 0 };
    for (let i = 0; i < m.indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => m.indices[i + k]);
      // (a hair's foot vertex is the only one at u 2, v 0; a grain's diamond has none)
      if ([a, b, c].some((v) => m.uvs[v * 2] === 2 && m.uvs[v * 2 + 1] === 0)) thin.n++;
    }
    expect(thin.n).toBeGreaterThan(6);
    expect(thin.n).toBeLessThan(40);
  });
});

it('a withered bracken stand: its fallen fronds dry to many shades, none the darkest dead brown', () => {
  const m = grow(load('fern', 'dry-bracken')).parts.leaves!, codes = new Set<number>();
  let darkest = 0;
  for (let v = 0; v < m.positions.length / 3; v++) { const c = Math.floor(m.tint![v]); codes.add(c); if (c === 1023) darkest++; }
  expect(darkest).toBe(0);
  expect(codes.size).toBeGreaterThan(12);
});
