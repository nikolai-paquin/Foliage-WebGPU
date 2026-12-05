// T-704: deeper and denser branching. branchDensity adds branches at every level without thinning the leaves; levels
// 4 and 5 and fine twiglets stay within the triangle cap and go first at lower detail; defaults are unchanged.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRandom } from '../src/random';
import { grow } from '../src/grow';
import { defaults, normalise, validate, type Recipe, type TreeStructure } from '../src/recipe';
import { growTreeWithInfo } from '../src/tree';

const TREE_CAP = 70000;
const tree = (structure: Partial<TreeStructure>, foliage = {}): Recipe => normalise({ ...defaults('tree'), structure: { ...defaults('tree').structure, ...structure }, foliage: { ...defaults('tree').foliage, ...foliage } });
const info = (r: Recipe, detail = 1) => growTreeWithInfo((r as Extract<Recipe, { kind: 'tree' }>).structure, r.foliage, detail, createRandom(r.seed).fork('tree'));
const leaves = (r: Recipe) => (grow(r).parts.leaves?.indices.length ?? 0) / 3;

describe('branch density', () => {
  it('scales the branch count monotonically, and the leaves never decrease', () => {
    let stems = 0, leaf = 0;
    for (const d of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
      const r = tree({ branchDensity: d });
      const n = info(r).info.stems.length, l = leaves(r);
      expect(n).toBeGreaterThan(stems);
      expect(l).toBeGreaterThanOrEqual(leaf);
      stems = n; leaf = l;
    }
  });
  it('at 1, and with every new field at its default, grows exactly what the recipe grew before', () => {
    const a = grow(tree({})), b = grow(tree({ branchDensity: 1, fineTwigs: 0, twigCards: 0, start2: 0.18, end3: 0.97, thick2: 1, crook2: 0, upturn3: 0, vary2: 1 }));
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(b.parts.bark!.positions.buffer))).toBe(true);
    expect(Buffer.from(a.parts.leaves!.positions.buffer).equals(Buffer.from(b.parts.leaves!.positions.buffer))).toBe(true);
  });
});

describe('levels 4 and 5, fine twigs', () => {
  for (const levels of [4, 5]) {
    it(`levels ${levels}: deeper stems exist, obey the cap, and are dropped first at lower detail`, () => {
      const r = tree({ levels, twigs: 4, fineTwigs: 0.5 }, { leavesPerBranch: 6 });
      expect(validate(r)).toEqual([]);
      const g = info(r);
      expect(g.info.stems.some((s) => s.level === levels)).toBe(true);
      expect(g.geometry.stats.triangles).toBeLessThanOrEqual(TREE_CAP);
      const t = [1, 0.4, 0.1].map((d) => grow({ ...r, detail: d }).stats.triangles);
      expect(t[1]).toBeLessThan(t[0] * 0.45);
      expect(t[2]).toBeLessThan(t[1]);
    });
  }
  it('fine twigs add leafless stems only', () => {
    const a = tree({}), b = tree({ fineTwigs: 1 });
    expect(info(b).info.stems.length).toBeGreaterThan(info(a).info.stems.length);
    expect(leaves(b)).toBe(leaves(a));
  });
  it('twigCards leaves sub-twig tubes to the cards: fewer bark triangles, the same leaves, bare crowns keep them', () => {
    const a = tree({ levels: 4, twigs4: 4 }), b = tree({ levels: 4, twigs4: 4, twigCards: 1 }), h = tree({ levels: 4, twigs4: 4, twigCards: 0.5 });
    expect(validate(b)).toEqual([]);
    const bark = (r: Recipe) => grow(r).parts.bark!.indices.length;
    expect(bark(b)).toBeLessThan(bark(h));
    expect(bark(h)).toBeLessThan(bark(a));
    expect(Buffer.from(grow(b).parts.leaves!.positions.buffer).equals(Buffer.from(grow(a).parts.leaves!.positions.buffer))).toBe(true);
    expect(Buffer.from(grow(b).parts.bark!.positions.buffer).equals(Buffer.from(grow(b).parts.bark!.positions.buffer))).toBe(true);
    const bare = (r: Recipe) => grow({ ...r, season: 1 }).parts.bark!.indices.length;
    expect(bare(b)).toBe(bare(a));
  });
  it('crook, upturn, start and end change the branches', () => {
    const base = grow(tree({})).parts.bark!.positions;
    for (const s of [{ crook3: 30 }, { upturn2: 0.8 }, { start2: 0.5 }, { end2: 0.6 }, { thick2: 1.6 }]) {
      expect(Buffer.from(grow(tree(s)).parts.bark!.positions.buffer).equals(Buffer.from(base.buffer))).toBe(false);
    }
  });
});

describe('the showcase trees', () => {
  for (const id of ['great-oak', 'winter-beech']) {
    it(`${id}: valid, within the cap, its lower levels light`, () => {
      const r = JSON.parse(readFileSync(join(__dirname, `../../../plants/tree/${id}/recipe.json`), 'utf8')) as Recipe;
      expect(validate(r)).toEqual([]);
      expect(grow(r).stats.triangles).toBeLessThanOrEqual(TREE_CAP);
      expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThan(4000);
    });
  }
});
