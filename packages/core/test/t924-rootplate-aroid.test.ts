// T-924: the root plate rebuilt as a ragged soil disc with a forked root web (under 4,000 triangles, deterministic,
// standing on the ground), and a climber's `leaf` naming any painted leaf shape once the add-on is loaded.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate } from '../src/recipe';
import type { Recipe } from '../src/recipe';
import '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;

describe('root plate', () => {
  const r = read('log', 'root-plate');
  it('is deterministic, under 4,000 triangles, and stands on the ground about as wide as it is long', () => {
    const a = grow(r), b = grow(r);
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(b.parts.bark!.positions.buffer))).toBe(true);
    expect(a.stats.triangles).toBeLessThan(4000);
    expect(a.bounds.min[1]).toBeGreaterThan(-0.03);
    const L = (r.structure as { length: number }).length;
    expect(a.bounds.max[2] - a.bounds.min[2]).toBeGreaterThan(L * 0.8);
    expect(a.bounds.max[2] - a.bounds.min[2]).toBeLessThan(L * 1.4);
    expect(a.parts.petals).toBeTruthy();
  });
});

describe('a climber naming any leaf shape', () => {
  it('accepts split on an epiphyte entry and grows the monstera on the jungle tree', () => {
    const r = read('tree', 'jungle-tree-monstera');
    expect(validate(r)).toEqual([]);
    const without = grow({ ...r, epiphytes: [] });
    expect(grow(r).stats.triangles).toBeGreaterThan(without.stats.triangles);
    expect(grow(r).stats.triangles).toBeLessThanOrEqual(70000);
  });
});
