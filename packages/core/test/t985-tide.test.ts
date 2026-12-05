// T-985, sea life on a rock, second pass (tide.ts, aquatic.ts): wrack and other lying plants kept off faces that look
// down or straight out; coral heads only on the tops and plating coral on the walls (`faces`); the same twice; and a
// brain coral's grid kept fine enough at a scene's detail that its folds do not alias into facets.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { type Recipe } from '../src/recipe';
import { dressRock, TIDE_PLANTS, type DressPlant } from '../src/tide';
import '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const rock = grow(read('rock', 'boulder')).parts.bark!;
// (the normal's y of the rock's vertex nearest a placement's foot: the face it was put on)
const faceY = (p: number[]) => {
  const P = rock.positions;
  let best = Infinity, k = 0;
  for (let i = 0; i < P.length; i += 3) {
    const d = (P[i] - p[0]) ** 2 + (P[i + 1] - p[1]) ** 2 + (P[i + 2] - p[2]) ** 2;
    if (d < best) { best = d; k = i; }
  }
  return rock.normals[k + 1];
};
const table = (sea: 'cold' | 'warm'): DressPlant[] => TIDE_PLANTS[sea].map((e, i) => ({ ...e, triangles: 200 + 50 * i, reach: e.patch ? e.patch / 2 : 0.12 }));

describe('T-985 dressRock', () => {
  it('keeps lying plants (wrack, green weed) off faces looking down or out', () => {
    const plants = table('cold'), { placements } = dressRock(rock, { plants, tide: 1.2, low: -0.05, seed: 3, budget: 60000, belt: true });
    const lying = placements.filter((p) => plants.find((d) => d.id === p.plant)!.lie);
    expect(lying.length).toBeGreaterThan(0);
    for (const p of lying) expect(faceY(p.position)).toBeGreaterThan(0.02);
  });
  it('puts massive and branching heads on the tops, plate coral on the walls, the same twice', () => {
    const plants = table('warm'), o = { plants, tide: 0, low: 3, seed: 5, budget: 60000, belt: true };
    const { placements } = dressRock(rock, o);
    expect(dressRock(rock, o)).toEqual(dressRock(rock, o));
    const heads = placements.filter((p) => ['brain-coral', 'boulder-coral', 'finger-coral', 'staghorn-coral'].includes(p.plant));
    expect(heads.length).toBeGreaterThan(0);
    // (the nearest vertex to a foot sunk into the rock stands for the face, so the bound is looser than `faces`' 0.5)
    for (const p of heads) expect(faceY(p.position)).toBeGreaterThan(0.2);
    expect(heads.filter((p) => faceY(p.position) > 0.5).length / heads.length).toBeGreaterThan(0.8);
    for (const p of placements.filter((q) => q.plant === 'lettuce-coral')) expect(faceY(p.position)).toBeLessThan(0.8);
  });
});
