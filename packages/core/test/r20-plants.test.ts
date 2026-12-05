// The round-20 plants and fields: each new or reworked plant is valid, under 2 KB, finite, deterministic and within
// its kind's triangle cap at every detail and three seeds; `ombre` (a bell raceme's two-tone run) changes only the
// plants that set it.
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

const R20 = ['flower/calla-lily', 'flower/agapanthus', 'flower/red-hot-poker', 'flower/gladiolus', 'flower/chrysanthemum',
  'flower/bleeding-heart', 'flower/columbine', 'flower/violet'];

describe.each(R20)('%s', (path) => {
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

describe('flower ombre', () => {
  const r = load('flower/red-hot-poker');
  it('validates and changes the raceme; 0 is the plain one', () => {
    expect(validate(withSt(r, { ombre: 2 })).length).toBeGreaterThan(0);
    expect(bytes(grow(r)).equals(bytes(grow(withSt(r, { ombre: 0 }))))).toBe(false);
    const foxglove = load('flower/foxglove');
    expect(bytes(grow(withSt(foxglove, { ombre: 0 }))).equals(bytes(grow(foxglove)))).toBe(true);
  });
});
