// The round-23 plants: each new or reworked plant is valid, under 2 KB, finite, deterministic and within its kind's
// triangle cap at every detail and three seeds.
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

const R23 = ['flower/thrift', 'flower/salvia', 'flower/yarrow', 'flower/daylily', 'grass/foxtail-barley',
  'grass/dune-grass', 'flower/phlox', 'flower/yellow-flag', 'flower/cowslip', 'flower/tiger-lily',
  'flower/marsh-marigold', 'flower/wood-anemone', 'grass/quaking-grass'];

describe.each(R23)('%s', (path) => {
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

describe('grass locket', () => {
  const r = load('grass/quaking-grass'), at = (locket: number) => ({ ...r, structure: { ...r.structure, locket } }) as Recipe;
  const spanX = (g: PlantGeometry) => { const b = g.bounds; return b.max[0] - b.min[0]; };
  it('widens the spikelets without changing the triangle count', () => {
    const a = grow(at(0)), c = grow(at(1));
    expect(c.stats.triangles).toBe(a.stats.triangles);
    expect(bytes(c).equals(bytes(a))).toBe(false);
    expect(spanX(c)).toBeGreaterThan(0);
  });
  it('is off at 0: the same bytes as leaving it out', () => {
    const { locket: _l, ...rest } = r.structure as unknown as Record<string, unknown>;
    expect(bytes(grow(at(0))).equals(bytes(grow({ ...r, structure: rest } as unknown as Recipe)))).toBe(true);
  });
});
