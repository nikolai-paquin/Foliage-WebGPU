// Round 13's grass and fern forms: wheat's slim ear, one to a culm, all at one height; feather grass's hanging awns;
// a crozier's fine fringe of scales.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { MeshData, PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const st = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const part = (g: PlantGeometry, n: string) => (g.parts as Record<string, MeshData | undefined>)[n]!;
/** The positions of a grass head's grains and hairs (u 2..3, see grass.ts otherHead). */
const headPoints = (m: MeshData) => {
  const out: number[][] = [];
  for (let i = 0; i < m.positions.length / 3; i++) if (m.uvs[i * 2] >= 2) out.push([m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]);
  return out;
};

describe('wheat', () => {
  const wheat = load('grass/wheat');
  it('one ear is a slim upright spindle, several times as long as it is wide', () => {
    const p = headPoints(part(grow(st(wheat, { seedHeads: 1 })), 'blades'));
    const ext = [0, 1, 2].map((a) => Math.max(...p.map((q) => q[a])) - Math.min(...p.map((q) => q[a])));
    expect(ext[1]).toBeGreaterThan(0.06);
    expect(ext[1]).toBeGreaterThan(2.5 * Math.hypot(ext[0], ext[2]));
  });
  it('every culm carries one ear, and the ears stand at nearly one height', () => {
    const g = grow(wheat), p = headPoints(part(g, 'blades'));
    // (2 ranks of 12 spikelets, two crossed pieces of four vertices each, a head)
    expect(p.length).toBe((wheat.structure as { seedHeads: number }).seedHeads * 24 * 8);
    const tops: number[] = [];
    for (let i = 0; i < p.length; i += 192) tops.push(Math.max(...p.slice(i, i + 192).map((q) => q[1])));
    const mean = tops.reduce((s, x) => s + x, 0) / tops.length;
    expect(Math.max(...tops.map((t) => Math.abs(t - mean) / mean))).toBeLessThan(0.12);
    expect(g.stats.triangles).toBeLessThanOrEqual(40000);
  });
  it('barley keeps its bearded ear: an awn on every grain, and the head reaches further than wheat\'s', () => {
    const one = (r: Recipe) => headPoints(part(grow(st(r, { seedHeads: 1 })), 'blades'));
    const reach = (p: number[][]) => Math.hypot(...[0, 1, 2].map((a) => Math.max(...p.map((q) => q[a])) - Math.min(...p.map((q) => q[a]))));
    const b = one(load('grass/barley')), w = one(wheat);
    expect(b.length).toBeGreaterThan(w.length);
    expect(reach(b)).toBeGreaterThan(reach(w));
  });
});

describe('feather grass', () => {
  it('its awns hang: most hairs run down from their foot to their tip', () => {
    const m = part(grow(load('grass/feather-grass')), 'blades'), P = m.positions, U = m.uvs;
    let down = 0, all = 0;
    for (let i = 0; i + 2 < P.length / 3; i++) {
      // (a hair: foot at u 2 v 0, then a corner at u 3, then the tip at u 2.5 v 1)
      if (U[i * 2] !== 2 || U[i * 2 + 1] !== 0 || U[(i + 2) * 2] !== 2.5) continue;
      all++;
      if (P[(i + 2) * 3 + 1] < P[i * 3 + 1]) down++;
    }
    expect(all).toBeGreaterThan(1000);
    expect(down / all).toBeGreaterThan(0.75);
  });
});

describe('fiddlehead', () => {
  it('its croziers carry a fine fringe of many small scales', () => {
    const f = load('fern/fiddlehead'), t = Array.from(part(grow(f), 'leaves').tint ?? []);
    const scales = t.filter((x) => x >= 16 + 32 * 31 && x < 17 + 32 * 31).length;
    expect(scales).toBeGreaterThanOrEqual((f.structure as { crosiers: number }).crosiers * 40 * 4);
  });
});
