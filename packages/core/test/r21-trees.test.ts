// Round 21's trees: each recipe valid, under 2 KB, deterministic and within the tree cap at eight seeds; and
// `foliage.fruitLength`, which stretches each fruit along its hang (a mango, a papaya) and is the old round fruit at 1.
import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { PART_NAMES } from '../src/geometry';

const IDS = ['papaya', 'pandanus', 'cloud-pine', 'pomegranate', 'utah-juniper', 'golden-larch', 'silk-tree', 'holly-tree', 'snow-gum', 'red-oak-autumn'];
const load = (id: string) => {
  const text = readFileSync(join(__dirname, '../../../plants/tree', id, 'recipe.json'), 'utf8');
  return { text, recipe: JSON.parse(text) as Recipe };
};
const bytes = (g: ReturnType<typeof grow>) => Buffer.concat(PART_NAMES.flatMap((n) => {
  const m = g.parts[n];
  return m ? [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)) : [];
}));

describe('round 21 trees', () => {
  for (const id of IDS) {
    it(`${id}: valid, small, deterministic, within 70,000 triangles at eight seeds`, () => {
      const { text, recipe } = load(id);
      expect(validate(recipe)).toEqual([]);
      expect(Buffer.byteLength(text)).toBeLessThan(2048);
      for (let s = 0; s < 8; s++) {
        const r = { ...recipe, seed: recipe.seed + s }, a = grow(r);
        if (s < 2) expect(bytes(a).equals(bytes(grow(r)))).toBe(true);
        expect(a.stats.triangles).toBeLessThanOrEqual(70000);
      }
    });
  }
});

describe('fruitLength', () => {
  const base = load('papaya').recipe;
  it('defaults to 1, and 1 is byte-identical to leaving it out', () => {
    expect((normalise({ kind: 'tree', seed: 1 }).foliage as { fruitLength?: number }).fruitLength).toBe(1);
    const round = { ...base, foliage: { ...base.foliage, fruitLength: 1 } }, none = { ...base, foliage: { ...base.foliage } };
    delete (none.foliage as { fruitLength?: number }).fruitLength;
    expect(bytes(grow(round)).equals(bytes(grow(none)))).toBe(true);
  });
  it('stretches each fruit down its hang: the fruit reach lower, with the same triangles', () => {
    const at = (L: number) => grow({ ...base, foliage: { ...base.foliage, fruitLength: L } });
    const a = at(1), b = at(2), lowest = (g: ReturnType<typeof grow>) => {
      const p = g.parts.petals!.positions; let m = Infinity;
      for (let i = 1; i < p.length; i += 3) m = Math.min(m, p[i]);
      return m;
    };
    expect(b.parts.petals!.indices.length).toBe(a.parts.petals!.indices.length);
    expect(lowest(b)).toBeLessThan(lowest(a) - 0.05);
  });
  // (round 25 raised the top from 3 to 40 for long pods, a catalpa's; see r25-trees-bushes.test.ts)
  it('is out of range below 0.5 and above 40', () => {
    expect(validate({ ...base, foliage: { ...base.foliage, fruitLength: 41 } }).length).toBeGreaterThan(0);
    expect(validate({ ...base, foliage: { ...base.foliage, fruitLength: 0.4 } }).length).toBeGreaterThan(0);
  });
});
