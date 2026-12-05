// Tree forms from the conifer and rosette round: a pine's brushes splay up out of their shoots (cloud pads, not flat
// rows), a rosette tree's dead leaves (foliage.deadLeaves) thatch the stems below its heads, browned, and the layered
// crowns keep their limbs level.
import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, validate, type Recipe } from '../src/index';
import { normalise } from '../src/recipe';
import { growTreeWithInfo, SUMMER, type TreePlan } from '../src/tree';
import { createRandom } from '../src/random';

const plant = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/tree', id, 'recipe.json'), 'utf8')) as Recipe;
// (the share of tuft quads, four corners each in order base, base, tip, tip, whose axis stands more up than level)
const upright = (r: Recipe) => {
  const P = grow(r).parts.leaves!.positions, n = P.length / 12;
  let up = 0;
  for (let q = 0; q < n; q++) { const o = q * 12, d = [P[o + 6] - P[o], P[o + 7] - P[o + 1], P[o + 8] - P[o + 2]]; if (d[1] > 0.7 * Math.hypot(...d)) up++; }
  return up / n;
};

describe('pine cloud pads', () => {
  for (const id of ['scots-pine', 'stone-pine']) it(`${id}: brushes turned up by leafUp make a deeper canopy than brushes along the shoots`, () => {
    const r = plant(id), flat = { ...r, foliage: { ...r.foliage, leafUp: 0 } } as Recipe;
    expect(upright(r)).toBeGreaterThan(upright(flat) + 0.15);
  });
});

describe('dead leaves', () => {
  const josh = plant('joshua-tree');
  const deadCount = (r: Recipe) => { const t = grow(r).parts.leaves!.tint!; let n = 0; for (const x of t) if (x >= 1023) n++; return n; };
  it('validates, and is checked', () => {
    expect(validate(josh)).toEqual([]);
    expect(validate({ ...josh, foliage: { ...josh.foliage, deadLeaves: 2 } } as Recipe).length).toBeGreaterThan(0);
  });
  it('adds browned leaves below the heads, none without it, the same every time', () => {
    expect(deadCount(josh)).toBeGreaterThan(1000);
    expect(deadCount({ ...josh, foliage: { ...josh.foliage, deadLeaves: 0 } } as Recipe)).toBe(0);
    expect(deadCount(plant('dragon-tree'))).toBe(0);
    const a = grow(josh).parts.leaves!, b = grow(josh).parts.leaves!;
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
  });
  it('keeps the tree within its cap at full detail, and fewer at lower detail', () => {
    const full = grow(josh).stats.triangles;
    expect(full).toBeLessThanOrEqual(70000);
    expect(grow({ ...josh, detail: 0.3 } as Recipe).stats.triangles).toBeLessThan(full * 0.3);
  });
});

describe('layered crowns', () => {
  for (const id of ['cedar-of-lebanon', 'stone-pine', 'scots-pine', 'kapok']) it(`${id}: no main limb hangs below where it leaves the trunk`, () => {
    const r = normalise(plant(id)), st = r.structure as TreePlan;
    const { info } = growTreeWithInfo(st, r.foliage, 1, createRandom(r.seed).fork('tree'), SUMMER);
    for (const s of info.stems) if (s.level === 1) expect(s.base[1] - s.minY).toBeLessThan(0.05 * st.height);
  });
});
