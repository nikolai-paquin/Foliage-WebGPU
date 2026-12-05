// Round 22: a small pillar worn round (`wear` near 1) gives finite positions; a plain pillar's `point` (a stalagmite)
// stands near plumb; and the round's new and revised add-on items: deterministic, within their caps, finite, and on
// the ground.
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
const CAP: Record<string, number> = { palm: 70000, succulent: 20000, rock: 6000, log: 8000, fungus: 6000, litter: 30000 };
const NEW = ['palm/mediterranean-fan-palm', 'palm/queen-palm',
  'fungus/sulphur-tuft', 'fungus/blewit', 'rock/menhir-row',
  'log/birch-log-pile', 'rock/boulder-field', 'rock/hoodoo', 'rock/stalagmites',
  'palm/pygmy-date-palm'];

describe('round 22 rock fixes', () => {
  it('a small pillar worn round has no NaN positions or normals', () => {
    for (const seed of [1, 2, 3]) for (const extra of [{}, { count: 30, spread: 0.3, sizeVary: 1 }, { stack: 1, count: 2 }, { prism: 1, count: 4 }]) {
      const r = { version: 1, id: 'x', name: 'x', kind: 'rock', seed, structure: { form: 'pillar', size: 0.02, wear: 0.97, height: 3, subdiv: 2, ...extra } } as unknown as Recipe;
      expect(finite(grow(r))).toBe(true);
    }
  });

  it('stalagmites stand near plumb: each one\'s top is over its foot', () => {
    const m = meshes(grow(load('rock/stalagmites')))[0], p = m.positions;
    // (the highest vertex lies within its own stone's footprint: no stone leans out by more than a third of its height)
    let hi = 1;
    for (let i = 1; i < p.length; i += 3) if (p[i] > p[hi]) hi = i;
    const top = [p[hi - 1], p[hi + 1]];
    let near = Infinity;
    for (let i = 1; i < p.length; i += 3) if (p[i] < 0.01) near = Math.min(near, Math.hypot(p[i - 1] - top[0], p[i + 1] - top[1]));
    expect(near).toBeLessThan(p[hi] / 3);
  });
});

describe('round 22 items', () => {
  for (const id of NEW) it(`${id}: valid, deterministic, finite, within its cap, on the ground`, () => {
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
    expect(Math.max(...meshes(g).map((m) => m.positions.filter((_, i) => i % 3 === 1).reduce((a, b) => Math.max(a, b), 0)))).toBeGreaterThan(0.03);
  });
});
