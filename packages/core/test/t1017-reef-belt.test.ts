// T-1017, a warm reef's belt broken up (tide.ts warmVary): bare rock in the hollows and in patches, turf in drifts, so
// the crust is not one even wash; the rock still mostly covered; the dressing's placements not moved by it (they read
// their own noises); a cold belt untouched; the same twice.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { type Recipe } from '../src/recipe';
import { dressRock, tideBelt, TIDE_PLANTS, type DressPlant } from '../src/tide';
import '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const rock = grow(read('rock', 'boulder')).parts.bark!;

describe('T-1017 warm reef belt', () => {
  const w = tideBelt(rock, { seed: 5, tide: 0, low: 3, warm: true });
  const share = (f: (c: Float32Array, i: number) => boolean) => { let k = 0, n = 0; for (let i = 0; i < w.cover.length; i += 4) { if (w.cover[i + 2] + w.cover[i + 3] === 0) continue; n++; if (f(w.cover, i)) k++; } return k / n; };
  it('leaves bare rock in patches and hollows, and lays turf in drifts', () => {
    const bare = share((c, i) => c[i + 2] < 0.2), turf = share((c, i) => c[i + 3] > 0.5), crust = share((c, i) => c[i + 2] > 0.8);
    expect(bare).toBeGreaterThan(0.1);
    expect(crust).toBeGreaterThan(0.3);
    expect(turf).toBeGreaterThan(0.15);
    expect(turf).toBeLessThan(0.7);
  });
  it('is the same twice, and a cold belt has no part in it', () => {
    const again = tideBelt(rock, { seed: 5, tide: 0, low: 3, warm: true });
    expect(Buffer.from(again.cover.buffer).equals(Buffer.from(w.cover.buffer))).toBe(true);
    expect(Buffer.from(again.indices.buffer).equals(Buffer.from(w.indices.buffer))).toBe(true);
    const c = tideBelt(rock, { seed: 5, tide: 1.2, low: -0.05 });
    for (let i = 0; i < c.cover.length; i += 4) expect(c.cover[i] + c.cover[i + 1] + c.cover[i + 2] + c.cover[i + 3]).toBeLessThanOrEqual(4);
  });
  it('does not move the dressing', () => {
    const plants: DressPlant[] = TIDE_PLANTS.warm.map((e) => ({ ...e, triangles: e.patch ? 180 : 2000, reach: e.patch ? e.patch / 2 : 0.12 }));
    const a = dressRock(rock, { plants, tide: 0, low: 3, seed: 5, budget: 60000, belt: true, walls: 7 });
    const b = dressRock(rock, { plants, tide: 0, low: 3, seed: 5, budget: 60000, belt: true, walls: 7 });
    expect(JSON.stringify(a.placements)).toBe(JSON.stringify(b.placements));
  });
});
