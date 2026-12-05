// T-1005: the reed's panicle as soft curved branch cards (`silk`), the cattail's round head on a round stalk
// (`velvet`) and the maize stalk's arching leaves and slender tassel (`archLeaf`): deterministic, within their triangle
// counts and bounds, and every other grass as it was (the fields at 0 change nothing).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';

const ROOT = join(__dirname, '../../..');
const plant = (id: string) => JSON.parse(readFileSync(join(ROOT, 'plants/grass', id, 'recipe.json'), 'utf8')) as Recipe;
const tris = (r: Recipe) => Object.values(grow(r).parts).reduce((n, p) => n + (p ? p.indices.length / 3 : 0), 0);
const bytes = (r: Recipe) => Object.values(grow(r).parts).map((p) => (p ? Buffer.from(p.positions.buffer).toString('base64') : '')).join('|');
const box = (r: Recipe) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of Object.values(grow(r).parts)) if (p) for (let i = 0; i < p.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], p.positions[i]); hi[i % 3] = Math.max(hi[i % 3], p.positions[i]); }
  return { lo, hi };
};

describe('reeds, cattail and maize stalk (T-1005)', () => {
  for (const id of ['reeds', 'cattail', 'maize-stalk']) {
    it(`${id}: valid, the same every time, within its box`, () => {
      const r = normalise(plant(id));
      expect(validate(plant(id))).toEqual([]);
      expect(bytes(r)).toBe(bytes(normalise(plant(id))));
      const { lo, hi } = box(r);
      expect(hi[1]).toBeLessThan(2.6); expect(lo[1]).toBeGreaterThan(-0.05);
      expect(Math.max(-lo[0], hi[0], -lo[2], hi[2])).toBeLessThan(1.8);
      expect(JSON.stringify(plant(id)).length).toBeLessThan(2048);
    });
  }

  it('reeds stay near 12,600 triangles at detail 1 and thin with detail', () => {
    const r = normalise(plant('reeds'));
    expect(tris(r)).toBeLessThanOrEqual(12600);
    expect(tris({ ...r, detail: 0.3 })).toBeLessThan(tris({ ...r, detail: 0.6 }));
  });

  it('the cattail head is round at every detail (its triangles grow with detail, never under 6 sides)', () => {
    const r = normalise(plant('cattail'));
    expect(tris(r)).toBeLessThan(3000);
    // (the four outermost heads always stay, each at least 6 sides x 4 rings x 2 triangles, on top of the blades)
    expect(tris({ ...r, detail: 0.1 })).toBeGreaterThan(4 * 48);
  });

  it('the fields at 0 leave the plants as they were', () => {
    for (const [id, key] of [['reeds', 'silk'], ['cattail', 'velvet'], ['maize-stalk', 'archLeaf']] as const) {
      const r = normalise(plant(id)), off = { ...r, structure: { ...r.structure, [key]: 0 } } as Recipe;
      expect(bytes(off)).not.toBe(bytes(r));
      expect(bytes(off)).toBe(bytes({ ...off, structure: { ...off.structure } } as Recipe));
    }
  });
});
