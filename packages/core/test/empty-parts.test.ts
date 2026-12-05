// Low details, for every plant in plants/: no part reaches the adapter empty (no vertices or no triangles) and no
// position or bound is NaN or infinite. An empty part (a flower's petals at detail 0.05 and below) has infinite
// bounds, which blacked out a stage that frames or shadows by them (T-914); assemble() now leaves such parts out.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { assemble, PART_NAMES, type MeshData } from '../src/geometry';
import type { Recipe } from '../src/recipe';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const recipes = readdirSync(PLANTS).flatMap((kind) => readdirSync(join(PLANTS, kind)).map((id) => ({
  kind, id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe,
})));

describe('no empty or NaN parts at low detail', () => {
  it('assemble leaves out a part with no triangles', () => {
    const empty = { positions: new Float32Array(0), normals: new Float32Array(0), uvs: new Float32Array(0), wind: new Float32Array(0), indices: new Uint32Array(0) } as unknown as MeshData;
    const g = assemble({ petals: empty });
    expect(g.parts.petals).toBeUndefined();
    expect(g.stats.triangles).toBe(0);
  });

  for (const { kind, id, recipe } of recipes) {
    it(`${kind}/${id}`, () => {
      for (const detail of [0.1, 0.05, 0.02, 0.01]) {
        const g = grow({ ...recipe, detail });
        for (const p of PART_NAMES) {
          const m = g.parts[p];
          if (!m) continue;
          const at = `${id} at ${detail}, ${p}`;
          expect(m.positions.length, at).toBeGreaterThan(0);
          expect(m.indices.length, at).toBeGreaterThan(0);
          expect(m.positions.every(Number.isFinite), at).toBe(true);
        }
        expect([...g.bounds.min, ...g.bounds.max].every(Number.isFinite), `${id} at ${detail}: bounds`).toBe(true);
      }
    }, 60000);
  }
});
