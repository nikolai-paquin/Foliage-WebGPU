import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';

// T-875: a tree's collars flag their joint's parent figure with a half (geometry.ts), so the bark attributes give each
// limb its parent's bark scale at the joint; bushes keep their earlier joints, unflagged.
const plant = (kind: string, id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url), 'utf8'));
const flagged = (r: Recipe) => { const j = grow(r).parts.bark!.joint!; let n = 0; for (let k = 3; k < j.length; k += 4) if (j[k] >= 1 && j[k] % 1 === 0.5) n++; return n; };

describe('collar scale flag', () => {
  it('flags tree collars and no bush collar', () => {
    expect(flagged(plant('tree', 'oak'))).toBeGreaterThan(100);
    for (const id of ['azalea', 'barberry']) expect(flagged(plant('bush', id))).toBe(0);
  });
});
