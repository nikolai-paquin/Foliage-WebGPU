// T-984: a tide band laid as a belt (tideBelt in tide.ts): the rock's own triangles, pushed a few millimetres out, the
// same twice, and the shells it replaces left to a sprinkle.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, normalise } from '../src/index';
import { dressRock, tideBelt, BELT_GROUPS } from '../src/extras';

const rock = grow(normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants/rock/boulder/recipe.json'), 'utf8')))).parts.bark!;
const plants = [{ id: 'b', group: 'barnacle' as const, triangles: 200, reach: 0.03 }, { id: 'm', group: 'mussel' as const, triangles: 200, reach: 0.05 }, { id: 'k', group: 'kelp' as const, triangles: 500, reach: 0.3 }];

describe('tideBelt', () => {
  const a = tideBelt(rock, { seed: 3, tide: 1.2 });
  it('is the same twice, within the rock\'s own triangles, its cover 0..1', () => {
    const b = tideBelt(rock, { seed: 3, tide: 1.2 });
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    expect(Buffer.from(a.cover.buffer).equals(Buffer.from(b.cover.buffer))).toBe(true);
    expect(a.triangles).toBeGreaterThan(50);
    expect(a.triangles).toBeLessThanOrEqual(rock.indices.length / 3);
    expect(a.cover.length).toBe((rock.positions.length / 3) * BELT_GROUPS.length);
    expect(a.cover.every((c) => c >= 0 && c <= 1)).toBe(true);
    // (each barnacle and mussel belt is whole somewhere)
    for (const g of [0, 1]) expect(Math.max(...a.cover.filter((_, i) => i % 4 === g))).toBeGreaterThan(0.9);
  });
  it('stands at most about 2 cm off the rock', () => {
    let most = 0;
    for (let i = 0; i < a.positions.length; i++) most = Math.max(most, Math.abs(a.positions[i] - rock.positions[i]));
    expect(most).toBeGreaterThan(0.001);
    expect(most).toBeLessThan(0.02);
  });
  it('leaves only a sprinkle of shells where it lies, and the rest as before', () => {
    const o = { plants, seed: 3, tide: 1.2, budget: 1e9 }, count = (p: { plant: string }[], id: string) => p.filter((x) => x.plant === id).length;
    const full = dressRock(rock, o).placements, belt = dressRock(rock, { ...o, belt: true }).placements;
    expect(count(belt, 'b')).toBeLessThan(count(full, 'b') * 0.5);
    expect(JSON.stringify(dressRock(rock, o).placements)).toBe(JSON.stringify(full));
  });
});
