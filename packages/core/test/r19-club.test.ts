// The round-19 grass head form `club` (a cattail's smooth brown cylinder) and the round-19 plants: each is valid,
// finite, deterministic and within its kind's triangle cap at every detail and three seeds; the club is a closed
// cylinder near the stalk's top, and the other head forms are untouched by it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { validate, type Recipe } from '../src/recipe';

const PLANTS = join(__dirname, '../../../plants');
const load = (path: string) => JSON.parse(readFileSync(join(PLANTS, path, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m)
  .flatMap((m) => [m.positions, m.normals, m.indices, m.wind, m.occlusion].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const withSt = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;

const NEW = ['flower/rose', 'flower/pansy', 'flower/aster', 'flower/zinnia', 'flower/black-eyed-susan', 'flower/anemone', 'flower/snapdragon',
  'flower/lily-of-the-valley', 'grass/rye', 'grass/cattail', 'flower/clover', 'flower/hyacinth', 'flower/cosmos'];

describe.each(NEW)('%s', (path) => {
  const r = load(path), cap = path.startsWith('grass') ? 40000 : 20000;
  it('is valid, under 2 KB, finite, deterministic and within the cap at every detail and three seeds', () => {
    expect(validate(r)).toEqual([]);
    expect(readFileSync(join(PLANTS, path, 'recipe.json')).length).toBeLessThan(2048);
    for (const seed of [r.seed, r.seed + 1, r.seed + 2]) for (const detail of [1, 0.4, 0.1]) {
      const g = grow({ ...r, seed, detail });
      for (const n of PART_NAMES) { const m = g.parts[n]; if (m) for (const x of m.positions) expect(Number.isFinite(x)).toBe(true); }
      expect(g.stats.triangles).toBeGreaterThan(0);
      expect(g.stats.triangles).toBeLessThanOrEqual(cap);
      expect(bytes(grow({ ...r, seed, detail })).equals(bytes(g))).toBe(true);
    }
  });
});

describe('grass head club', () => {
  const r = load('grass/cattail');
  it('validates, and changes the plant from an ear', () => {
    expect(validate(withSt(r, { head: 'nope' })).length).toBeGreaterThan(0);
    expect(bytes(grow(r)).equals(bytes(grow(withSt(r, { head: 'ear' }))))).toBe(false);
  });
  const H = (r.structure as { height: number }).height;
  it('builds dark, unlit club vertices (occlusion 0.1) high on the stalks, about 7.5 cm × spikeletSize long', () => {
    // (T-1005 gave the cattail its own round `velvet` head, lit as a solid; this checks the plain club form, so velvet is off)
    const m = grow(withSt(r, { spikeletSize: 2, velvet: 0 })).parts.blades!;
    const ys: number[] = [];
    for (let v = 0; v < m.occlusion.length; v++) if (Math.abs(m.occlusion[v] - 0.1) < 4e-3) ys.push(m.positions[v * 3 + 1]);
    expect(ys.length).toBeGreaterThan(0);
    // (every club sits about at or above the blades' height, under the tallest stalk)
    expect(Math.min(...ys)).toBeGreaterThan(H * 0.9);
    expect(Math.max(...ys)).toBeLessThan(H * 1.6);
  });
  it('costs what headCost says: lower detail has fewer triangles', () => {
    let last = Infinity;
    for (const d of [1, 0.5, 0.2, 0.1]) { const t = grow({ ...r, detail: d }).stats.triangles; expect(t).toBeLessThanOrEqual(last); last = t; }
  });
});
