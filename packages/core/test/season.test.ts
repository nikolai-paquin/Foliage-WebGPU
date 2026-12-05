// Seasons and age: the two top-level dials only threshold and scale seeded per-leaf and per-branch times, so they
// leave the summer, fully grown plant untouched, change it continuously, and drop leaves in a fixed order.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { grow, type Recipe } from '../src';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const plant = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const leaves = (r: Recipe) => (grow(r).parts.leaves?.indices.length ?? 0) / 3;
const same = (a: Recipe, b: Recipe) => {
  const ga = grow(a), gb = grow(b);
  for (const name of ['bark', 'leaves', 'blades', 'petals'] as const) {
    const x = ga.parts[name], y = gb.parts[name];
    expect(!!x).toBe(!!y);
    if (!x || !y) continue;
    for (const k of ['positions', 'normals', 'uvs', 'indices', 'wind', 'occlusion', 'tint'] as const) expect(x[k]).toEqual(y[k]);
  }
};

describe('season and age', () => {
  const maple = plant('tree/broadleaf'), spruce = plant('tree/conifer');

  it('leaves every plant as it was at summer (0.25) and age 1', () => {
    for (const p of ['tree/broadleaf', 'tree/conifer', 'bush/hazel', 'grass/meadow', 'fern/lady-fern', 'flower/daisy']) {
      const r = plant(p);
      same(r, { ...r, season: 0.25, age: 1 });
    }
  });

  it('grows the same bytes twice in any season', () => same({ ...maple, season: 0.7, age: 0.6 }, { ...maple, season: 0.7, age: 0.6 }));

  it('drops leaves monotonically through autumn, a few clinging on in winter', () => {
    const summer = leaves(maple);
    let last = summer;
    for (let s = 0.25; s <= 1.0001; s += 0.05) {
      const n = leaves({ ...maple, season: Math.min(1, s) });
      expect(n).toBeLessThanOrEqual(last);
      last = n;
    }
    expect(last).toBeLessThanOrEqual(summer * 0.03);
    expect(last).toBeGreaterThan(0);
  });

  it('keeps an evergreen\'s needles through the winter', () => {
    expect(leaves({ ...spruce, season: 1 })).toBeGreaterThanOrEqual(leaves(spruce) * 0.9);
  });

  it('changes little between neighbouring season values', () => {
    const summer = leaves(maple);
    let last = leaves({ ...maple, season: 0 });
    for (let s = 0.01; s <= 1.0001; s += 0.01) {
      const n = leaves({ ...maple, season: Math.min(1, s) });
      expect(Math.abs(n - last)).toBeLessThanOrEqual(summer * 0.08);
      last = n;
    }
    // (a hundred maples grown: well over the default five seconds on a loaded machine; the allowance is for the
    // harness, the check itself is unchanged)
  }, 60000);

  it('turns leaves in autumn: their tints carry the season code above 1', () => {
    const t = grow({ ...maple, season: 0.6 }).parts.leaves!.tint!;
    expect(Math.max(...t)).toBeGreaterThan(1);
    expect(Math.max(...grow(maple).parts.leaves!.tint!)).toBeLessThan(1);
  });

  it('grows a young tree smaller than a mature one', () => {
    const young = grow({ ...maple, age: 0.2 }).bounds, old = grow(maple).bounds;
    expect(young.max[1]).toBeLessThan(old.max[1] * 0.6);
    expect(young.max[0] - young.min[0]).toBeLessThan(old.max[0] - old.min[0]);
  });
});
