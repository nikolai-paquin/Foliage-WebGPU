// T-992: the floor's mats in a wider spread of sizes, kept by a coarse mask so some ground is open and some closed over,
// and the reed's `silk` plume, which leaves every other grass as it was.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { floorLayout, type GroundRecipe } from '../src/ground';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';

const ROOT = join(__dirname, '../../..');
const ground = (id: string) => JSON.parse(readFileSync(join(ROOT, 'grounds', id, 'ground.json'), 'utf8')) as GroundRecipe;
const plant = (p: string) => JSON.parse(readFileSync(join(ROOT, 'plants', p, 'recipe.json'), 'utf8')) as Recipe;

describe('the floor mats (T-992)', () => {
  it('are many small and a few large, the same every time', () => {
    const g = ground('steppe'), a = floorLayout(g, () => 0.4), b = floorLayout(g, () => 0.4);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const sc = a.filter((p) => p.kind === 'litter').map((p) => p.scale), big = sc.filter((s) => s > 1.5).length / sc.length;
    expect(sc.filter((s) => s < 0.8).length / sc.length).toBeGreaterThan(0.45);
    expect(big).toBeGreaterThan(0.05); expect(big).toBeLessThan(0.25);
  });

  it('lie thicker in some quarters of the square than others', () => {
    const g = ground('moor'), span = g.span, n = 4, count = new Array(n * n).fill(0);
    for (const p of floorLayout(g, () => 0.5)) if (p.kind === 'litter' && p.x >= 0 && p.x < span && p.z >= 0 && p.z < span) count[Math.floor((p.z / span) * n) * n + Math.floor((p.x / span) * n)]++;
    expect(Math.max(...count)).toBeGreaterThan(1.8 * Math.max(1, Math.min(...count)));
  });
});

describe('silk (T-992)', () => {
  it('changes the reed plume and is 0 by default', () => {
    const r = plant('grass/reeds'), off = { ...r, structure: { ...r.structure, silk: 0 } } as Recipe;
    const pampas = normalise(plant('grass/pampas')).structure;
    expect('silk' in pampas ? pampas.silk : -1).toBe(0);
    const a = grow(normalise(r)).parts.blades!.positions, b = grow(normalise(off)).parts.blades!.positions;
    // (T-1005: the silk panicle is now built of branch cards, so its vertex count differs from the plain plume's)
    expect(a.length).toBeGreaterThan(0);
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(false);
  });
});
