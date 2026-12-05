// T-968: the far form's winter twigs as curved two-faced ribbons, a bare crown's wood at nine tenths, and the flower
// floor for bushes whose colour is their flowers.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '../src/index';
import '../src/extras';
import { gameFarLeafOptions, growGameLeaf } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (kind: string, id: string) => normalise(JSON.parse(readFileSync(`${root}${kind}/${id}/recipe.json`, 'utf8')) as Recipe);

describe('far form fixes (T-968)', () => {
  it('winter-beech: wood at nine tenths, twigs widened at most 2.5 times, within budget, deterministic', () => {
    const r = recipe('tree', 'winter-beech'), full = grow({ ...r, detail: 1 }), o = { ...gameFarLeafOptions(r, undefined, full), from: full };
    expect(o.wood).toBe(0.9);
    const a = growGameLeaf(r, o), b = growGameLeaf(r, o);
    expect(a.stats.triangles).toBeLessThanOrEqual(2000);
    expect(a.leafForm.wood.pruned!.widen).toBeLessThanOrEqual(2.5);
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(b.parts.bark!.positions.buffer))).toBe(true);
    const B = full.bounds, P = a.parts.bark!.positions;
    for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) { expect(P[i + k]).toBeGreaterThanOrEqual(B.min[k] - 0.5); expect(P[i + k]).toBeLessThanOrEqual(B.max[k] + 0.5); }
  }, 60000);
  it('lavender and heather: flowers keep half the foliage triangles at least and reach 3 times; trees untouched', () => {
    for (const id of ['lavender', 'heather']) {
      const r = recipe('bush', id), o = gameFarLeafOptions(r), g = growGameLeaf(r, o).leafForm;
      expect(o.petalFloor).toBeGreaterThanOrEqual(0.5);
      expect(o.petalMaxScale).toBe(3);
      expect(g.petals!.kept).toBeGreaterThanOrEqual(0.5 * (g.petals!.kept + g.leaves!.kept) - 3);
    }
    expect((gameFarLeafOptions(recipe('tree', 'magnolia')) as { petalFloor?: number }).petalFloor).toBeUndefined();
  }, 60000);
});

// T-968: the fine-leaved rule, the default since the owner's "Yes, 3,000 by rule" (2026-11-30); `fine: false` turns it off.
import { FINE_FAR_BUDGET, gameFarFineLeaved } from '../src/game';
describe('fine- or compound-leaved trees at 3,000 (T-968)', () => {
  it('selects compound and small leaves, not oak, conifers or bare crowns', () => {
    for (const id of ['robinia', 'ash', 'laburnum', 'birch']) expect(gameFarFineLeaved(recipe('tree', id))).toBe(true);
    for (const id of ['oak', 'norway-spruce', 'winter-birch']) expect(gameFarFineLeaved(recipe('tree', id))).toBe(false);
    const r = recipe('tree', 'robinia');
    expect(gameFarLeafOptions(r).budget).toBe(FINE_FAR_BUDGET);
    expect(gameFarLeafOptions(r, undefined, undefined, { fine: false }).budget).toBe(2000);
    expect(gameFarLeafOptions(recipe('tree', 'oak')).budget).toBe(2000);
  }, 60000);
});
