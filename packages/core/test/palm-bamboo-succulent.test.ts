// Every palm, bamboo and succulent recipe under plants/: valid, deterministic, within its kind's triangle cap, cheaper
// (yet not empty) at the lower details a scene uses, finite and standing on the ground; cacti do not move in the wind.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const CAP = { palm: 70000, bamboo: 40000, succulent: 20000 } as const;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const recipes = (Object.keys(CAP) as (keyof typeof CAP)[]).flatMap((kind) =>
  readdirSync(join(PLANTS, kind)).map((id) => ({ kind, id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe })));

describe.each(recipes)('$kind $id', ({ kind, recipe }) => {
  const g = grow(recipe);
  it('is valid and grows the same bytes twice', () => {
    expect(validate(recipe)).toEqual([]);
    expect(bytes(grow(recipe)).equals(bytes(g))).toBe(true);
  });
  it('keeps within its cap, and lower detail is cheaper but not empty', () => {
    const full = g.stats.triangles, mid = grow({ ...recipe, detail: 0.4 }).stats.triangles, low = grow({ ...recipe, detail: 0.1 }).stats.triangles;
    expect(full).toBeLessThanOrEqual(CAP[kind]);
    expect(mid).toBeLessThan(full);
    expect(low).toBeLessThanOrEqual(mid);
    expect(low).toBeGreaterThan(0);
  });
  it('has finite geometry, unit normals and occlusion, standing on the ground', () => {
    for (const m of meshes(g)) {
      expect(m.positions.every(Number.isFinite)).toBe(true);
      for (let i = 0; i < m.normals.length; i += 3) expect(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1)).toBeLessThan(1e-3);
      expect(m.occlusion.every((o) => o >= 0 && o <= 1)).toBe(true);
    }
    expect(g.bounds.min[1]).toBeGreaterThan(-0.2);
    expect(g.bounds.max[1]).toBeGreaterThan(0.02);
    expect(g.bounds.max[1]).toBeLessThan(30);
  });
  it('moves in the wind only if it is not a cactus', () => {
    const moving = meshes(g).some((m) => m.wind.some((w) => w !== 0));
    expect(moving).toBe(kind !== 'succulent');
  });
});
