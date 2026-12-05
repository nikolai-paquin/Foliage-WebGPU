// Round 22's new trees, and mango and silver-fir (recipes the judge's fixes changed that no other list holds): each
// recipe valid, under 2 KB, deterministic and within the tree cap of 70,000 triangles at eight seeds.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import { PART_NAMES } from '../src/geometry';

const IDS = ['ginkgo-autumn', 'golden-aspen', 'beech-autumn', 'monterey-cypress', 'blue-atlas-cedar', 'weeping-spruce', 'pollard-willow', 'burnt-tree', 'mango', 'silver-fir'];
const load = (id: string) => {
  const text = readFileSync(join(__dirname, '../../../plants/tree', id, 'recipe.json'), 'utf8');
  return { text, recipe: JSON.parse(text) as Recipe };
};
const bytes = (g: ReturnType<typeof grow>) => Buffer.concat(PART_NAMES.flatMap((n) => {
  const m = g.parts[n];
  return m ? [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)) : [];
}));

describe('round 22 trees', () => {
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

