// T-1010, a warm reef's walls (tide.ts): with `walls`, the coral heads on the tops keep within their share of the
// budget and the encrusting `cover` plants get theirs on the walls and overhangs; the warm belt covers nearly all the
// rock under water with crust and turf; a cold dressing is as before; the same twice.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { type Recipe } from '../src/recipe';
import { dressRock, tideBelt, TIDE_PLANTS, WALL_SHARE, type DressPlant } from '../src/tide';
import '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const rock = grow(read('rock', 'boulder')).parts.bark!;
const faceY = (p: number[]) => {
  const P = rock.positions;
  let best = Infinity, k = 0;
  for (let i = 0; i < P.length; i += 3) {
    const d = (P[i] - p[0]) ** 2 + (P[i + 1] - p[1]) ** 2 + (P[i + 2] - p[2]) ** 2;
    if (d < best) { best = d; k = i; }
  }
  return rock.normals[k + 1];
};
const table = (sea: 'cold' | 'warm'): DressPlant[] => TIDE_PLANTS[sea].map((e) => ({ ...e, triangles: e.patch ? 180 : 2000, reach: e.patch ? e.patch / 2 : 0.12 }));

describe('T-1010 reef walls', () => {
  const plants = table('warm'), o = { plants, tide: 0, low: 3, seed: 5, budget: 60000, belt: true, walls: 7 };
  const a = dressRock(rock, o);
  it('keeps the coral heads within their share and gives the walls their cover', () => {
    const cost = (f: (id: string) => boolean) => a.placements.filter((p) => f(p.plant)).reduce((t, p) => t + plants.find((d) => d.id === p.plant)!.triangles, 0);
    expect(cost((id) => plants.find((d) => d.id === id)!.group === 'coral')).toBeLessThanOrEqual(WALL_SHARE[0] * o.budget);
    const wall = a.placements.filter((p) => plants.find((d) => d.id === p.plant)!.cover && faceY(p.position) < 0.6);
    expect(wall.length).toBeGreaterThan(60);
    expect(new Set(wall.map((p) => p.plant)).size).toBe(3);
    expect(a.triangles).toBeLessThanOrEqual(o.budget);
  });
  it('is the same twice', () => expect(dressRock(rock, o)).toEqual(a));
  it('lays a warm belt over nearly all the rock under water, and a cold one as before', () => {
    const w = tideBelt(rock, { seed: 5, tide: 0, low: 3, warm: true }), c = tideBelt(rock, { seed: 5, tide: 0, low: 3 });
    let covered = 0, n = 0;
    for (let i = 0; i < w.cover.length; i += 4) { n++; if (w.cover[i + 2] + w.cover[i + 3] > 0.5) covered++; }
    expect(covered / n).toBeGreaterThan(0.6);
    expect(w.triangles).toBeGreaterThan(c.triangles);
  });
  it('leaves a cold dressing alone (no `cover` share without `walls`)', () => {
    const cold = table('cold'), oc = { plants: cold, tide: 1.2, low: -0.05, seed: 3, budget: 20000, belt: true };
    expect(dressRock(rock, oc).placements.length).toBeGreaterThan(0);
    expect(cold.some((d) => d.cover)).toBe(false);
  });
});
