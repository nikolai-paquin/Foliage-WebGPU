// The round-24 plants: each new plant (and each one reworked this round) is valid, under 2 KB, finite, deterministic
// and within its kind's triangle cap at every detail and three seeds, and grows at detail 1 within the kind's time.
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

const R24 = ['flower/carnation', 'flower/petunia', 'flower/begonia', 'flower/canna', 'flower/grape-hyacinth',
  'flower/cranesbill', 'flower/winter-aconite', 'grass/club-rush', 'grass/feather-reed-grass',
  'flower/phlox', 'flower/daylily', 'grass/foxtail-barley'];

describe.each(R24)('%s', (path) => {
  const r = load(path), cap = path.startsWith('grass') ? 40000 : 20000;
  it('is valid, under 2 KB, finite, deterministic and within the cap at every detail and three seeds', () => {
    expect(validate(r)).toEqual([]);
    expect(readFileSync(join(PLANTS, path, 'recipe.json')).length).toBeLessThan(2048);
    let worst = 0;
    for (const seed of [r.seed, r.seed + 1, r.seed + 2]) for (const detail of [1, 0.4, 0.1]) {
      const g = grow({ ...r, seed, detail });
      for (const n of PART_NAMES) { const m = g.parts[n]; if (m) for (const x of m.positions) expect(Number.isFinite(x)).toBe(true); }
      expect(g.stats.triangles).toBeGreaterThan(0);
      expect(g.stats.triangles).toBeLessThanOrEqual(cap);
      expect(bytes(grow({ ...r, seed, detail })).equals(bytes(g))).toBe(true);
      worst = Math.max(worst, g.stats.triangles);
    }
    let ms = Infinity;
    for (let k = 0; k < 5; k++) { const t = performance.now(); grow({ ...r, detail: 1 }); ms = Math.min(ms, performance.now() - t); }
    const b = grow({ ...r, detail: 1 }).bounds;
    if (process.env.R24_LOG) console.log(`R24 ${path} worst ${worst} grow ${ms.toFixed(1)} ms height ${b.max[1].toFixed(2)} m width ${(b.max[0] - b.min[0]).toFixed(2)} m`);
    expect(ms).toBeLessThan(150);
  });
});
