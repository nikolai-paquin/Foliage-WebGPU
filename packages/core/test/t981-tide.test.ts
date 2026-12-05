// T-981, sea life on a rock (tide.ts): the tide bands as the owner's rock tool gives them, and dressRock's placements
// over a grown rock: the same twice, on the rock's surface, in their bands, inside the budget; curl and patchOf.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import { curl, dressRock, patchOf, tideBand, TIDE_PLANTS, type DressPlant } from '../src/tide';
import '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;

describe('tideBand', () => {
  it('puts each group in its band', () => {
    expect(tideBand(0.4, 0.5).mussel).toBe(1);
    expect(tideBand(0.8, 0.5).mussel).toBe(0);
    expect(tideBand(0.8, 0.5).barnacle).toBe(1);
    expect(tideBand(1.2, 0.5).barnacle).toBe(0);
    expect(tideBand(0.1, 0.5).brown).toBeGreaterThan(0.5);
    expect(tideBand(0.5, 0.5).brown).toBe(0);
    expect(tideBand(0.6, 0.6).green).toBeGreaterThan(0);
    expect(tideBand(0.6, -0.2).green).toBe(0);
    expect(tideBand(0.6, 0.5).crust).toBe(0);
    // (the splash zone is bare)
    expect(Object.values(tideBand(1.2, 1)).every((v) => v === 0)).toBe(true);
  });
  it('under water: corals and kelp in the lit shallows, sponges in the shade and deep', () => {
    const top = tideBand(-1, 1, 2), under = tideBand(-1, -0.8, 2), deep = tideBand(-5, 1, 40);
    expect(top.coral).toBeGreaterThan(under.coral);
    expect(top.kelp).toBeGreaterThan(deep.kelp);
    expect(under.sponge).toBeGreaterThan(top.sponge);
    expect(under.anemone).toBeGreaterThan(top.anemone);
    expect(top.mussel + top.barnacle).toBe(0);
  });
});

describe('dressRock', () => {
  const rock = grow(read('rock', 'boulder')).parts.bark!;
  const plants: DressPlant[] = TIDE_PLANTS.cold.map((e, i) => ({ ...e, triangles: 300 + 100 * i, reach: e.patch ? e.patch / 2 : 0.15 }));
  const o = { plants, tide: 1.2, seed: 7, budget: 20000 };
  const a = dressRock(rock, o), b = dressRock(rock, o);
  it('is deterministic and keeps to its budget', () => {
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.placements.length).toBeGreaterThan(10);
    expect(a.triangles).toBeLessThanOrEqual(20000);
    expect(a.triangles).toBe(a.placements.reduce((n, p) => n + plants.find((q) => q.id === p.plant)!.triangles, 0));
    expect(JSON.stringify(dressRock(rock, { ...o, seed: 8 }))).not.toBe(JSON.stringify(a));
  });
  it('stands each one on the rock, in its band, turned by a unit quaternion', () => {
    const box = grow(read('rock', 'boulder')).bounds;
    for (const p of a.placements) {
      for (let k = 0; k < 3; k++) { expect(p.position[k]).toBeGreaterThan(box.min[k] - 0.05); expect(p.position[k]).toBeLessThan(box.max[k] + 0.05); }
      expect(Math.hypot(...p.rotation)).toBeCloseTo(1, 5);
      const at = p.position[1] / 1.2;
      if (p.group === 'mussel') { expect(at).toBeGreaterThan(0.1); expect(at).toBeLessThan(0.72); }
      if (p.group === 'barnacle') { expect(at).toBeGreaterThan(0.4); expect(at).toBeLessThan(1.1); }
      if (p.group === 'brown') expect(at).toBeLessThan(0.4);
    }
    expect(new Set(a.placements.map((p) => p.group)).size).toBeGreaterThan(3);
  });
  it('fills nothing it has no plants for, and nothing above the splash zone', () => {
    expect(dressRock(rock, { ...o, plants: [] }).placements).toEqual([]);
    expect(dressRock(rock, { ...o, tide: 0.2 }).placements.every((p) => p.position[1] < 0.25)).toBe(true);
  });
});

describe('curl and patchOf', () => {
  const r = normalise(read('aquatic', 'mussel-bed'));
  const s = patchOf(r.structure as never as { spread: number; blades: number }, 0.16);
  it('makes a smaller patch as crowded as the bed', () => {
    expect(s.spread).toBe(0.16);
    expect(s.blades).toBe(50);
  });
  it('bends a patch onto a ball, unit normals, and leaves it alone at 0', () => {
    const g = grow({ ...r, structure: s as never, detail: 0.2 }), c = curl(g, 2), m = c.parts.bark!;
    expect(curl(g, 0)).toBe(g);
    expect(c.stats.triangles).toBe(g.stats.triangles);
    expect(c.bounds.min[1]).toBeLessThan(g.bounds.min[1]);
    for (let i = 0; i < m.normals.length; i += 3) expect(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2])).toBeCloseTo(1, 4);
    expect(g.parts.bark!.positions[1]).toBe(grow({ ...r, structure: s as never, detail: 0.2 }).parts.bark!.positions[1]);
  });
});
