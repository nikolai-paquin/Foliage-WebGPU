// T-951: the leaf near form's triangle ceiling by plant (gameLeafBudget), beside the cards' gameBudget and by the same
// small-or-hedge test, and every bush's leaf near form within it.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalise, type Recipe } from '../src/index';
import '../src/extras';
import { gameBudget, gameLeafBudget, growGameLeaf } from '../src/game';

const dir = fileURLToPath(new URL('../../../plants/bush/', import.meta.url));
const read = (id: string) => normalise(JSON.parse(readFileSync(`${dir}${id}/recipe.json`, 'utf8')) as Recipe);

describe('gameLeafBudget (T-951)', () => {
  it('a tree 12,000; a bush 8,000; small bushes and hedges 3,500, as gameBudget sorts them', () => {
    expect(gameLeafBudget(normalise(JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/tree/oak/recipe.json', import.meta.url)), 'utf8'))))).toBe(12000);
    for (const id of readdirSync(dir)) {
      const r = read(id);
      expect(gameLeafBudget(r)).toBe(gameBudget(r).near === 1500 ? 3500 : 8000);
    }
    expect(gameLeafBudget(read('azalea'))).toBe(8000);
    expect(gameLeafBudget(read('privet-hedge'))).toBe(3500);
  });
  it('every bush grows its leaf near form within its budget', () => {
    for (const id of readdirSync(dir)) {
      const r = read(id), g = growGameLeaf(r, { budget: gameLeafBudget(r) });
      expect(g.stats.triangles, id).toBeLessThanOrEqual(gameLeafBudget(r));
    }
  }, 120000);
});
