// T-922: the tree features few plants use (root net, stilt roots, leaf rosettes, smoke plumes) are in the add-on.
// Without @foliage/core/extras a plant using one is detected up front (needsAddOn) and grow() names the import; once
// the add-on is loaded, the same plant grows. (No extras import at the top of this file: it is loaded part-way.)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, needsAddOn, type Recipe } from '../src/index';

const plant = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const CASES: [string, string, RegExp][] = [
  ['tree', 'maple', /structure\.rootNet needs the add-on: import '@foliage\/core\/extras'/],
  ['tree', 'london-plane', /structure\.rootNet needs the add-on/],
];

describe('tree features in the add-on', () => {
  it('a plain tree needs nothing more', () => {
    const r = plant('tree', 'oak');
    expect(needsAddOn(r)).toBe(false);
  });
  for (const [kind, id, msg] of CASES) it(`${id}: detected and refused without the add-on`, () => {
    const r = { ...plant(kind, id), detail: 0.1 };
    expect(needsAddOn(r)).toBe(true);
    expect(() => grow(r)).toThrow(msg);
  });
  it('each field is detected on its own (roots, rosette, haze), on a tree and, but for roots, on a bush', () => {
    const t = { version: 1, id: 'x', name: 'X', kind: 'tree', seed: 1 } as const;
    expect(needsAddOn({ ...t, structure: { roots: 4 } })).toBe(true);
    expect(needsAddOn({ ...t, kind: 'bush', structure: { roots: 4 } })).toBe(false);
    expect(needsAddOn({ ...t, foliage: { rosette: 12 } })).toBe(true);
    expect(needsAddOn({ ...t, kind: 'bush', foliage: { haze: 0.5 } })).toBe(true);
    expect(needsAddOn({ ...t, structure: { rootNet: 0 }, foliage: { rosette: 0, haze: 0 } })).toBe(false);
    expect(() => grow({ ...t, foliage: { rosette: 12 } } as never)).toThrow(/foliage\.rosette needs the add-on/);
  });
  it('grows them once the add-on is loaded', async () => {
    await import('../src/extras');
    const r = { ...plant('tree', 'maple'), detail: 0.1 };
    expect(needsAddOn(r)).toBe(false);
    expect(grow(r).stats.triangles).toBeGreaterThan(0);
  });
});
