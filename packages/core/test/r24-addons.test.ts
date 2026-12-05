// Round 24: the round's new and revised add-on items (recipes only, no new fields): deterministic, finite, within
// their kinds' triangle caps at several seeds, and timed.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const pts = (g: PlantGeometry) => meshes(g).flatMap((m) => Array.from({ length: m.positions.length / 3 }, (_, i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]));
const NEW = ['fungus/russula', 'rock/gravel-patch', 'palm/queen-palm', 'succulent/ice-plant', 'fungus/orange-peel-fungus', 'fungus/stinkhorn', 'rock/amethyst-cluster', 'log/mossy-stump', 'litter/ivy-carpet'];

describe('round 24 items', () => {
  it('are deterministic, finite and within their caps', () => {
    const cap: Record<string, number> = { palm: 70000, succulent: 20000, rock: 6000, log: 8000, fungus: 6000, litter: 30000 };
    for (const id of NEW) {
      const r = load(id);
      expect(r.kind, id).toBe(id.split('/')[0]);
      expect(bytes(grow(r)).equals(bytes(grow(r)))).toBe(true);
      let worst = 0;
      for (const seed of [r.seed, r.seed + 1, 1, 7]) {
        const g = grow({ ...r, seed });
        worst = Math.max(worst, g.stats.triangles);
        expect(g.stats.triangles, id).toBeLessThanOrEqual(cap[r.kind]);
        expect(pts(g).every((q) => q.every(Number.isFinite)), id).toBe(true);
      }
      let ms = Infinity;
      for (let i = 0; i < 5; i++) { const t = performance.now(); grow(r); ms = Math.min(ms, performance.now() - t); }
      console.log(`${id} ${readFileSync(join(__dirname, '../../../plants', id, 'recipe.json')).length} B, worst ${worst} tris, ${ms.toFixed(1)} ms`);
    }
  });
});
