// The add-on entry: every recipe in plants/ grows with it, and importing or registering it again changes nothing.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, hasKind, needsAddOn, PART_NAMES, validate, type Recipe } from '../src/index';
import { useExtras } from '../src/extras';

const ROOT = join(__dirname, '../../../plants');
const recipes: Recipe[] = readdirSync(ROOT).flatMap((kind) => readdirSync(join(ROOT, kind)).map((id) => JSON.parse(readFileSync(join(ROOT, kind, id, 'recipe.json'), 'utf8'))));
const bytes = (r: Recipe) => { const g = grow(r); return PART_NAMES.flatMap((n) => (g.parts[n] ? [Array.from(g.parts[n]!.positions), Array.from(g.parts[n]!.indices)] : [])).flat(); };

describe('@foliage/core/extras', () => {
  it('grows every recipe in plants/', () => {
    expect(recipes.length).toBeGreaterThan(50);
    for (const r of recipes) {
      expect(validate(r), r.id).toEqual([]);
      expect(needsAddOn(r), r.id).toBe(false);
      expect(grow({ ...r, detail: 0.1 }).stats.triangles, r.id).toBeGreaterThan(0);
    }
  });

  it('is harmless to import or register twice', async () => {
    const pick = ['fungus', 'palm', 'tree'].map((k) => recipes.find((r) => r.kind === k)!).map((r) => ({ ...r, detail: 0.1 }));
    const before = pick.map(bytes);
    await import('../src/extras');
    useExtras();
    useExtras();
    expect(hasKind('succulent')).toBe(true);
    expect(pick.map(bytes)).toEqual(before);
  });
});
