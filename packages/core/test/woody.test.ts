// Every tree and bush in plants/ (the world-building set included): valid, deterministic, within its triangle budget,
// and with sane bounds: standing on the ground at the middle, about as tall as its recipe says, never far wider than
// it could reach. Saplings stay light enough to scatter; the dead snag has no leaves; blossom is off unless asked.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const BUDGET = { tree: 70000, bush: 30000 } as const;
const recipes = (['tree', 'bush'] as const).flatMap((kind) => readdirSync(join(PLANTS, kind)).map((id) => ({ kind, id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe })));
const hash = (g: ReturnType<typeof grow>) => {
  let h = 2166136261;
  for (const m of Object.values(g.parts)) if (m) for (const a of [m.positions, m.indices, m.uvs]) { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619); }
  return h >>> 0;
};

describe('every tree and bush', () => {
  for (const { kind, id, recipe } of recipes) {
    it(`${kind}/${id}: valid, deterministic, within budget, sane bounds`, () => {
      expect(validate(recipe)).toEqual([]);
      const a = grow(recipe), b = grow(recipe);
      expect(hash(a)).toBe(hash(b));
      expect(a.stats.triangles).toBeGreaterThan(0);
      expect(a.stats.triangles).toBeLessThanOrEqual(BUDGET[kind]);
      if (id.startsWith('young-')) expect(a.stats.triangles).toBeLessThanOrEqual(6000);
      const n = normalise(recipe), H = (n.structure as { height: number }).height, { min, max } = a.bounds;
      expect(min[1]).toBeGreaterThan(-0.2 * H); // (roots may sink a little below the floor, no more)
      // (a fallen tree, structure.fallen (T-933), lies on the ground: a few centimetres below it at most, and low)
      if ((n.structure as { fallen?: number }).fallen) { expect(min[1]).toBeGreaterThan(-0.08); expect(max[1]).toBeLessThan(0.6 * H); expect(Math.max(max[0] - min[0], max[2] - min[2])).toBeGreaterThan(0.6 * H); return; }
      expect(max[1]).toBeGreaterThan(0.5 * H);
      expect(max[1]).toBeLessThan(kind === 'tree' ? 2.2 * H : 1.5 * H);
      expect(Math.max(max[0] - min[0], max[2] - min[2])).toBeLessThan(kind === 'tree' ? 3.5 * H : 6 * H);
      if (n.foliage.leavesPerBranch === 0) expect(a.parts.leaves).toBeUndefined();
      expect(n.foliage.blossom).toBe(recipe.foliage?.blossom ?? 0);
    });
  }
});
