// T-977, more sea life: a seagrass bed; elkhorn, fire, pillar, mushroom, whorled plate and soft tree corals; sugar kelp,
// oarweed, sea lettuce, dulse, sargassum, coralline crust; vase, encrusting and rope sponges; a sea pen, feather-duster
// worms, a feather star, a sea urchin, a starfish, a giant clam; hornwort (all aquatic.ts). Each is valid, grows the
// same twice, keeps to the aquatic budget (20,000 triangles) and two draw calls, stands on the ground, has fewer
// triangles at lower detail, and sways exactly when its recipe gives it sway.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import '../src/extras';

const NEW = ['turtle-grass-bed', 'elkhorn-coral', 'fire-coral', 'pillar-coral', 'mushroom-coral', 'lettuce-coral', 'tree-coral', 'sugar-kelp', 'oarweed', 'sea-lettuce', 'dulse', 'sargassum',
  'coralline-crust', 'encrusting-sponge', 'vase-sponge', 'rope-sponge', 'sea-pen', 'feather-duster', 'feather-star', 'sea-urchin', 'starfish', 'giant-clam', 'hornwort'];
const read = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/aquatic', id, 'recipe.json'), 'utf8')) as Recipe;

describe('T-977 sea life', () => {
  for (const id of NEW) describe(id, () => {
    const r = read(id), g = grow(r);
    it('is valid and grows byte-identical twice', () => {
      expect(validate(r)).toEqual([]);
      const h = grow(r);
      for (const [k, m] of Object.entries(g.parts)) for (const f of ['positions', 'normals', 'indices'] as const) expect(Buffer.from(h.parts[k as 'bark']![f].buffer).equals(Buffer.from(m![f].buffer))).toBe(true);
    });
    it('keeps to the budget and is finite', () => {
      expect(g.stats.triangles).toBeLessThan(20000);
      expect(Object.keys(g.parts).length).toBeLessThanOrEqual(2);
      for (const m of Object.values(g.parts)) for (const v of m!.positions) expect(Number.isFinite(v)).toBe(true);
    });
    it('stands on the ground, no taller than its parts allow', () => {
      expect(g.bounds.min[1]).toBeGreaterThan(-0.05);
      expect(g.bounds.max[1]).toBeGreaterThan(0.005);
      expect(g.bounds.max[1] - g.bounds.min[1]).toBeLessThan(5);
    });
    it('sways only if its recipe gives it sway', () => {
      const sway = (r.motion?.sway ?? 0) > 0;
      expect(Object.values(g.parts).some((m) => m!.wind.some((w) => w !== 0))).toBe(sway);
    });
    it('has fewer triangles at lower detail', () => {
      expect(grow({ ...r, detail: 0.4 }).stats.triangles).toBeLessThan(g.stats.triangles);
      expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThanOrEqual(grow({ ...r, detail: 0.4 }).stats.triangles);
    });
  });

  it('draws the seagrass blades in the leaf part', () => {
    const g = grow(read('turtle-grass-bed'));
    expect(g.parts.leaves!.indices.length).toBeGreaterThan(0);
  });
});
