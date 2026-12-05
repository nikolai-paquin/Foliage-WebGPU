// Every grass, fern and flower recipe under plants/: valid, deterministic, within its kind's triangle budget at full
// detail (and cheaper, yet not empty, at the lower details a scattered scene uses), and of a sane size.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const BUDGET = { grass: 40000, fern: 30000, flower: 20000 } as const;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const tris = (g: PlantGeometry) => meshes(g).reduce((s, m) => s + m.indices.length / 3, 0);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const recipes = (Object.keys(BUDGET) as (keyof typeof BUDGET)[]).flatMap((kind) =>
  readdirSync(join(PLANTS, kind)).map((id) => ({ kind, id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe })));

describe.each(recipes)('$kind $id', ({ kind, recipe }) => {
  const g = grow(recipe);

  it('is valid and grows the same bytes twice', () => {
    expect(validate(recipe)).toEqual([]);
    expect(bytes(grow(recipe)).equals(bytes(g))).toBe(true);
  });

  it('keeps within its budget, and lower detail is cheaper but not empty', () => {
    const full = tris(g), mid = tris(grow({ ...recipe, detail: 0.4 })), low = tris(grow({ ...recipe, detail: 0.1 }));
    expect(full).toBeLessThanOrEqual(BUDGET[kind]);
    expect(mid).toBeLessThanOrEqual(full);
    expect(low).toBeLessThanOrEqual(mid);
    expect(low).toBeGreaterThan(0);
  });

  it('has finite geometry of a sane size, standing on the ground', () => {
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes(g)) for (let i = 0; i < m.positions.length; i++) {
      expect(Number.isFinite(m.positions[i])).toBe(true);
      lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]);
    }
    expect(lo[1]).toBeGreaterThan(-0.05);
    expect(hi[1]).toBeGreaterThan(0.01);
    expect(hi[1]).toBeLessThan(6);
    expect(Math.max(hi[0] - lo[0], hi[2] - lo[2])).toBeLessThan(12);
  });

  it('grows through the year without errors or emptiness', () => {
    for (const season of [0.05, 0.5, 0.9]) expect(tris(grow({ ...recipe, season }))).toBeGreaterThan(0);
  });
});
