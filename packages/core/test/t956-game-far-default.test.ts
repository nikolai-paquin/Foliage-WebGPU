// T-956: the leaf far form as the default far for trees. The rule that picks the far form (gameFarForm) is a function
// of the recipe and gives the cards for bushes, rosette straps and bare crowns; the leaf far's budget and options
// (gameLeafFarBudget, gameFarLeafOptions) hold; petals keep to their own cap; linear leaves keep their cover; and the
// form is deterministic.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import '../src/extras';
import { gameFarForm, gameFarIsBare, gameFarLeafOptions, gameLeafFarBudget, growGameLeaf } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (kind: string, id: string) => normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.prototype.every.call(a, (v: number, i: number) => v === b[i]);

describe('default far form (T-956)', () => {
  it('budgets: a tree 2,000; a bush 2,000, a small bush or hedge 900 (a proposal)', () => {
    expect(gameLeafFarBudget(recipe('tree', 'oak'))).toBe(2000);
    expect(gameLeafFarBudget(recipe('bush', 'azalea'))).toBe(2000);
    expect(gameLeafFarBudget(recipe('bush', 'privet-hedge'))).toBe(900);
  });

  // (T-958: bushes, bare and rosette crowns take the leaf far too; only a clipped skin keeps the cards)
  it.each([
    ['tree', 'oak', 'leaf', ''], ['tree', 'willow', 'leaf', ''], ['tree', 'bristlecone-pine', 'leaf', ''],
    ['tree', 'dragon-tree', 'leaf', ''], ['tree', 'winter-beech', 'leaf', ''], ['tree', 'dead-oak', 'leaf', ''], ['tree', 'redbud', 'leaf', ''],
    ['bush', 'azalea', 'leaf', ''], ['bush', 'privet-hedge', 'cards', 'clipped'],
  ] as const)('rule: %s %s -> %s %s', (kind, id, form, reason) => {
    expect(gameFarForm(recipe(kind, id))).toEqual({ form, reason });
  }, 30000);

  // (T-958: a bare crown's wood takes three quarters of the budget; a blossom on bare wood is a crown, not bare)
  it('bare crowns spend the budget on wood', () => {
    expect(gameFarIsBare(recipe('tree', 'winter-beech'))).toBe(true);
    expect(gameFarIsBare(recipe('tree', 'redbud'))).toBe(false);
    const r = recipe('tree', 'dead-oak'), g = growGameLeaf(r, gameFarLeafOptions(r));
    expect(g.stats.triangles).toBeLessThanOrEqual(2000);
    expect(g.leafForm.wood.triangles).toBeGreaterThan(1000);
  }, 60000);

  it.each([['tree', 'oak'], ['tree', 'willow'], ['tree', 'cherry-blossom'], ['bush', 'rhododendron']] as const)('leaf far: %s %s within budget, deterministic, caps held', (kind, id) => {
    const r = recipe(kind, id), full = grow({ ...r, detail: 1 }), o = { ...gameFarLeafOptions(r), from: full };
    const a = growGameLeaf(r, o), b = growGameLeaf(r, o);
    // (T-968: a fine-leaved tree, cherry-blossom here, takes 3,000 by the owner's rule: the options carry the budget)
    expect(o.budget).toBeGreaterThanOrEqual(gameLeafFarBudget(r));
    expect(a.stats.triangles).toBeLessThanOrEqual(o.budget);
    for (const k of ['leaves', 'petals', 'bark'] as const) if (a.parts[k]) expect(same(a.parts[k]!.positions, b.parts[k]!.positions)).toBe(true);
    expect(a.leafForm.leaves!.scale).toBeLessThanOrEqual(4);
    // (T-968: a bush whose colour is its flowers, rhododendron among them, lets them reach 3)
    if (a.leafForm.petals) expect(a.leafForm.petals.scale).toBeLessThanOrEqual(o.petalMaxScale);
  }, 60000);

  // (willow's linear leaves lengthened by the square root of their scale: still reach the aimed cover, where widened
  // only they fell a quarter short)
  it('linear leaves keep their cover', () => {
    const r = recipe('tree', 'willow'), L = growGameLeaf(r, gameFarLeafOptions(r)).leafForm.leaves!;
    expect(L.cover[1] / L.cover[0]).toBeGreaterThan(0.95);
  }, 60000);

  // (petals kept at more than the leaves' share where their cap is the smaller)
  // (T-958: but not where it would push the leaves past their own cap: robinia's leaves keep the shared share)
  it('petals capped are kept the more, unless the leaves would lose their cover', () => {
    // (T-961: the leaves keep a floor, their cap squared, and the petals take what is over it: a rhododendron's)
    const r = recipe('bush', 'rhododendron'), g = growGameLeaf(r, gameFarLeafOptions(r)).leafForm;
    expect(g.petals!.share).toBeGreaterThan(g.leaves!.share * 1.2);
    expect(g.leaves!.share).toBeGreaterThanOrEqual(1 / 16 - 0.001);
    const q = recipe('tree', 'robinia'), h = growGameLeaf(q, gameFarLeafOptions(q)).leafForm;
    expect(Math.abs(h.petals!.share - h.leaves!.share)).toBeLessThan(0.002);
  }, 60000);
});
