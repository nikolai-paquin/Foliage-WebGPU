// Round 20: a rock's `point` (quartz crystals with `prism`, stalagmites without), `prism` columns packed on a
// hexagonal grid, a two-stone `stack` perching the larger stone on the smaller (balanced rock), `reach` on rosettes
// (an aeonium's stems) and its inner ring of arms on columns, `crook` wearing a log's ends round, and `wavy` brackets in
// uneven tiers. Left at 0 `point` gives the same bytes as leaving it out; turned on each does what it says.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const set = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const without = (r: Recipe, k: string) => { const s = { ...r.structure } as Record<string, unknown>; delete s[k]; return { ...r, structure: s } as unknown as Recipe; };
const pts = (g: PlantGeometry) => meshes(g).flatMap((m) => Array.from({ length: m.positions.length / 3 }, (_, i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]));
const NEW = ['palm/palmetto', 'palm/pygmy-date-palm', 'succulent/aeonium', 'fungus/chicken-of-the-woods', 'fungus/amethyst-deceiver',
  'rock/quartz-crystals', 'rock/balanced-rock', 'rock/stalagmites', 'rock/boulder-field', 'rock/dry-stone-wall', 'log/burnt-stump', 'litter/autumn-mix'];

describe('round 20 fields', () => {
  it('point at 0 gives the same bytes as left out', () => {
    const r = load('rock/quartz-crystals');
    expect(bytes(grow(set(r, { point: 0 }))).equals(bytes(grow(without(r, 'point'))))).toBe(true);
  });

  it('point makes crystals lean out from the middle', () => {
    const p = pts(grow(load('rock/quartz-crystals'))), top = Math.max(...p.map((q) => q[1]));
    const wide = (lo: number, hi: number) => Math.max(...p.filter((q) => q[1] >= lo * top && q[1] <= hi * top).map((q) => Math.hypot(q[0], q[2])));
    expect(wide(0.4, 1)).toBeGreaterThan(wide(0, 0.1) * 1.3);
  });

  it('a two-stone stack perches the larger stone on top', () => {
    const p = pts(grow(load('rock/balanced-rock'))), top = Math.max(...p.map((q) => q[1]));
    const w = (lo: number, hi: number) => { const s = p.filter((q) => q[1] > lo * top && q[1] < hi * top); return Math.max(...s.map((q) => q[0])) - Math.min(...s.map((q) => q[0])); };
    expect(w(0.7, 0.9)).toBeGreaterThan(w(0.1, 0.3));
  });

  it('reach raises an aeonium\'s rosettes on stems', () => {
    const r = load('succulent/aeonium');
    const hi = (g: PlantGeometry) => Math.max(...pts(g).map((q) => q[1]));
    expect(hi(grow(r))).toBeGreaterThan(hi(grow(set(r, { reach: 0 }))) * 2);
  });

  it('crook wears a log\'s ends thinner than its middle', () => {
    const p = pts(grow(load('log/driftwood'))), xs = p.map((q) => q[0]), x0 = Math.min(...xs), x1 = Math.max(...xs);
    const girth = (a: number, b: number) => { const s = p.filter((q) => q[0] > a && q[0] < b); return Math.max(...s.map((q) => q[1])) - Math.min(...s.map((q) => q[1])); };
    expect(girth(x0, x0 + 0.02)).toBeLessThan(girth((x0 + x1) / 2 - 0.05, (x0 + x1) / 2 + 0.05) * 0.8);
  });

  it('the new items are deterministic and within their caps', () => {
    const cap: Record<string, number> = { palm: 70000, succulent: 20000, rock: 6000, log: 8000, fungus: 6000, litter: 30000 };
    for (const id of NEW) {
      const r = load(id);
      expect(bytes(grow(r)).equals(bytes(grow(r)))).toBe(true);
      for (const seed of [r.seed, r.seed + 1, 1, 7]) expect(grow({ ...r, seed }).stats.triangles).toBeLessThanOrEqual(cap[r.kind]);
    }
  });
});
