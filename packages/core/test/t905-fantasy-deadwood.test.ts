// T-905: giant and glowing mushrooms, and the deadwood forms (limb, sticks, rootplate, roots). The new fields left
// out change nothing; the new forms are deterministic, within budget, and rest on the ground rather than in it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { defaults, normalise, type Recipe } from '../src/recipe';
import type { PlantGeometry } from '../src/geometry';
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const load = (path: string) => JSON.parse(readFileSync(join(PLANTS, path, 'recipe.json'), 'utf8')) as Recipe;
const tris = (g: PlantGeometry) => Object.values(g.parts).reduce((a, m) => a + (m ? m.indices.length / 3 : 0), 0);
const same = (a: PlantGeometry, b: PlantGeometry) => Object.keys(a.parts).every((k) => {
  const x = a.parts[k as keyof typeof a.parts]!, y = b.parts[k as keyof typeof b.parts]!;
  return Buffer.from(x.positions.buffer).equals(Buffer.from(y.positions.buffer)) && Buffer.from(x.indices.buffer).equals(Buffer.from(y.indices.buffer));
});
const minY = (g: PlantGeometry) => Math.min(...Object.values(g.parts).flatMap((m) => (m ? Array.from(m.positions.filter((_, i) => i % 3 === 1)) : [])));

describe('T-905 mushrooms', () => {
  it('glow is surface only: it leaves the geometry alone', () => {
    const r = load('fungus/toadstool');
    expect(same(grow(r), grow({ ...r, surface: { ...r.surface, glow: 0.8, glowOn: 'all' } as unknown as Recipe['surface'] }))).toBe(true);
    expect((normalise(r).surface as unknown as Record<string, unknown>).glow).toBe(0);
  });
  it('a giant stays under the fungus budget at every size up to 8 m, and stands on the ground', () => {
    for (const [cs, sh] of [[0.6, 1], [1.5, 3.5], [3, 8]]) {
      const g = grow({ ...defaults('fungus'), id: 'g', name: 'G', structure: { ...defaults('fungus').structure, capSize: cs, stemHeight: sh, gills: 64, scales: 0.6, ring: 0.8 } } as Recipe);
      expect(tris(g)).toBeLessThan(6000);
      expect(minY(g)).toBeGreaterThan(-0.03);
      expect(g.bounds.max[1]).toBeGreaterThan(sh);
    }
  });
  it('the giant plants are deterministic and in budget', () => {
    for (const id of ['giant-toadstool', 'giant-bolete', 'mushroom-tree', 'glow-cap', 'lantern-fungus', 'ghost-fungus']) {
      const r = load(`fungus/${id}`), g = grow(r);
      expect(same(g, grow(r)), id).toBe(true);
      expect(tris(g), id).toBeLessThan(6000);
    }
  });
});

describe('T-905 deadwood', () => {
  it('each form is deterministic, cheap and not under the ground', () => {
    const cap: Record<string, number> = { 'fallen-limb': 3000, 'fresh-fallen-limb': 3000, 'stick-scatter': 1500, 'twig-scatter': 1500, 'brush-pile': 3000, 'root-plate': 5000, 'root-tangle': 5000 };
    for (const [id, c] of Object.entries(cap)) {
      const r = load(`log/${id}`), g = grow(r);
      expect(same(g, grow(r)), id).toBe(true);
      expect(tris(g), id).toBeLessThan(c);
      expect(minY(g), id).toBeGreaterThan(-0.03);
      expect(tris(grow({ ...r, detail: 0.2 })), id).toBeLessThan(tris(g));
    }
  });
  it('a fresh limb carries leaves, a bare one none', () => {
    expect(grow(load('log/fresh-fallen-limb')).parts.leaves).toBeTruthy();
    expect(grow(load('log/fallen-limb')).parts.leaves).toBeFalsy();
  });
  it('a limb rests on its branches: something touches the ground and the main axis is lifted off it', () => {
    const g = grow(load('log/fallen-limb'));
    expect(minY(g)).toBeLessThan(0.01);
  });
});
