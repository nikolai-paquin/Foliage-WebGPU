// The round-22 plants and grass `flow`: each new or reworked plant is valid, under 2 KB, finite, deterministic and
// within its kind's triangle cap at every detail and three seeds; `flow` leans a tuft's blades toward +x and is off
// (byte-identical) at 0.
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

const R22 = ['flower/thrift', 'flower/yarrow', 'flower/hosta', 'flower/california-poppy', 'flower/daylily',
  'flower/crocosmia', 'flower/salvia', 'grass/forest-grass', 'grass/foxtail-barley', 'grass/dune-grass'];

describe.each(R22)('%s', (path) => {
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

describe('grass flow', () => {
  const r = load('grass/forest-grass'), at = (flow: number) => ({ ...r, structure: { ...r.structure, flow } }) as Recipe;
  const meanX = (g: PlantGeometry) => { const p = g.parts.blades!.positions; let s = 0; for (let i = 0; i < p.length; i += 3) s += p[i]; return s / (p.length / 3); };
  it('leans the blades toward +x, more with more flow, without changing the triangle count', () => {
    const a = grow(at(0)), b = grow(at(0.4)), c = grow(at(1));
    expect(meanX(b)).toBeGreaterThan(meanX(a) + 0.01);
    expect(meanX(c)).toBeGreaterThan(meanX(b));
    expect(c.stats.triangles).toBe(a.stats.triangles);
  });
  it('is off at 0: the same bytes as leaving it out', () => {
    const { flow: _f, ...rest } = r.structure as unknown as Record<string, unknown>;
    expect(bytes(grow(at(0))).equals(bytes(grow({ ...r, structure: rest } as unknown as Recipe)))).toBe(true);
  });
});
