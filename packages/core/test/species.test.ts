// The tree species and bushes in plants/: each recipe valid and small, deterministic, within budget, standing on the
// ground, and showing the mechanism it is there for (one leader, stems from the ground, hanging twigs).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { bushPlan, grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { createRandom } from '../src/random';
import { growTreeWithInfo, type TreeInfo } from '../src/tree';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const BUDGET = { tree: 70000, bush: 30000 } as const;

const recipes = (['tree', 'bush'] as const).flatMap((kind) => readdirSync(join(PLANTS, kind)).map((id) => {
  const text = readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8');
  return { kind, id, text, recipe: JSON.parse(text) as Recipe };
}));
const info = (r: Recipe): TreeInfo => {
  const n = normalise(r);
  if (n.kind !== 'tree' && n.kind !== 'bush') throw new Error('not a tree or bush');
  const plan = n.kind === 'bush' ? bushPlan(n.structure) : n.structure;
  return growTreeWithInfo(plan, n.foliage, 1, createRandom(n.seed).fork(n.kind)).info;
};
const get = (id: string) => recipes.find((r) => r.id === id)!.recipe;

describe('tree species and bushes', () => {
  it('has the species and bushes', () => {
    const ids = recipes.map((r) => r.id);
    for (const id of ['broadleaf', 'oak', 'birch', 'conifer', 'willow', 'sapling', 'boxwood', 'hazel', 'juniper']) expect(ids).toContain(id);
  });

  for (const { kind, id, text, recipe } of recipes) {
    describe(`${kind}/${id}`, () => {
      it('is valid, small, and in the folder its kind and id name', () => {
        expect(validate(recipe)).toEqual([]);
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(2048);
        expect(recipe.kind).toBe(kind);
        expect(recipe.id).toBe(id);
      });

      it('grows byte-identical geometry twice, within its budget, at three seeds', () => {
        for (const seed of [recipe.seed, recipe.seed + 1, recipe.seed + 2]) {
          const a = grow({ ...recipe, seed }), b = grow({ ...recipe, seed });
          expect(bytes(a).equals(bytes(b))).toBe(true);
          expect(a.stats.triangles).toBeLessThanOrEqual(BUDGET[kind]);
          expect(meshes(a).length).toBeLessThanOrEqual(3);
        }
      });

      // (a tree's roots may go below the ground, at most half its base radius and never more than 0.2 m: the owner
      // allowed it on 2026-11-25, "Allow roots to go below the ground" (T-862); a bush's stems still at most 12 cm)
      it('stands on the ground: nothing below it but the trunk\'s roots, at most 20 cm down (12 on a bush)', () => {
        // (a fallen tree, structure.fallen (T-933): every part at most 8 cm under the ground; its stems lie on it)
        const down = (recipe.structure as { fallen?: number }).fallen ? 0.08 : 0, deep = recipe.kind === 'tree' ? Math.max(0.2, down) : 0.12;
        for (const seed of [recipe.seed, recipe.seed + 1]) {
          const g = grow({ ...recipe, seed });
          for (const [part, m] of Object.entries(g.parts)) if (m) for (let i = 1; i < m.positions.length; i += 3) expect(m.positions[i]).toBeGreaterThanOrEqual(part === 'bark' ? -deep - 1e-6 : -down - 1e-6);
          if (!down) for (const s of info({ ...recipe, seed }).stems) if (s.level > 0) expect(s.minY).toBeGreaterThan(0);
        }
      });
    });
  }

  it('grows the conifer with one straight leader and its branches in whorls', () => {
    const r = get('conifer'), stems = info(r).stems;
    expect(stems.filter((s) => s.level === 0).length).toBe(1);
    // (a whorl's branches leave the leader at one height: far fewer distinct heights than branches)
    const heights = new Set(stems.filter((s) => s.level === 1).map((s) => Math.round(s.base[1] * 10)));
    expect(heights.size).toBeLessThanOrEqual(stems.filter((s) => s.level === 1).length / 2);
  });

  it('grows each bush from at least its stems count of stems at the ground', () => {
    for (const { recipe } of recipes.filter((r) => r.kind === 'bush')) {
      const n = normalise(recipe);
      if (n.kind !== 'bush') throw new Error('not a bush');
      const base = info(recipe).stems.filter((s) => s.level === 0 && s.base[1] < 0.05 * n.structure.height);
      expect(base.length).toBeGreaterThanOrEqual(n.structure.stems);
    }
  });

  it('hangs the willow\'s twigs down, and keeps them off the ground', () => {
    const twigs = info(get('willow')).stems.filter((s) => s.level === 3);
    const drop = twigs.reduce((a, s) => a + (s.base[1] - s.minY), 0) / twigs.length;
    expect(drop).toBeGreaterThan(1);
    expect(Math.min(...twigs.map((s) => s.minY))).toBeGreaterThan(0);
  });

  it('leaves a tree with no new fields set as it was before them (whorl 0, weep 0 are the defaults)', () => {
    const r = normalise({ kind: 'tree', seed: 4 });
    expect(bytes(grow(r)).equals(bytes(grow(normalise({ kind: 'tree', seed: 4, structure: { whorl: 0, weep: 0 } }))))).toBe(true);
  });

  it('keeps the sapling light', () => {
    expect(grow(get('sapling')).stats.triangles).toBeLessThan(7000);
  });
});
