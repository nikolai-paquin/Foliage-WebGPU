// Round 23: the round's new and revised add-on items: valid, under 2 KB, deterministic, finite, within their kind's
// triangle cap at several seeds, and standing on the ground.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { validate } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const tris = (g: PlantGeometry) => meshes(g).reduce((n, m) => n + m.indices.length / 3, 0);
const finite = (g: PlantGeometry) => meshes(g).every((m) => m.positions.every(Number.isFinite) && m.normals.every(Number.isFinite));
const CAP: Record<string, number> = { palm: 70000, succulent: 20000, rock: 6000, log: 8000, fungus: 6000 };
const ITEMS = ['succulent/prickly-pear-in-fruit', 'fungus/russula', 'rock/gravel-patch', 'log/pine-log', 'log/hollow-stump', 'palm/pygmy-date-palm', 'palm/queen-palm'];

describe('round 23 items', () => {
  for (const id of ITEMS) it(`${id}: valid, deterministic, finite, within its cap, on the ground`, () => {
    const r = load(id), kind = id.split('/')[0];
    expect(validate(r)).toEqual([]);
    expect(readFileSync(join(__dirname, '../../../plants', id, 'recipe.json')).length).toBeLessThan(2048);
    expect(bytes(grow(r)).equals(bytes(grow(r)))).toBe(true);
    for (const seed of [r.seed, 1, 2, 3, 77]) {
      const g = grow({ ...r, seed });
      expect(tris(g)).toBeLessThanOrEqual(CAP[kind]);
      expect(finite(g)).toBe(true);
    }
    const g = grow(r);
    const ys = meshes(g).flatMap((m) => Array.from(m.positions.filter((_, i) => i % 3 === 1)));
    expect(Math.max(...ys)).toBeGreaterThan(0.02);
    expect(Math.min(...ys)).toBeGreaterThan(-0.1);
  });
});
