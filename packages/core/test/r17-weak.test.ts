// Round 17's weak plants: a withered bracken stand spends its pinnules on the fronds still standing, at no extra cost
// at the detail a scene draws it; a wheat sample's ears stand at heights a tenth apart, not in one flat band.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';

const plant = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;

describe('withered bracken stand', () => {
  const r = plant('fern', 'dry-bracken'), g = grow(r);
  it('puts most of its leaf triangles in the standing fronds, above the fallen mat', () => {
    const m = g.parts.leaves!, high = { n: 0 };
    for (let i = 0; i < m.indices.length; i += 3) if ([0, 1, 2].every((k) => m.positions[m.indices[i + k] * 3 + 1] > 0.3)) high.n++;
    // (8 of 40 fronds stand: an even share would give them about a fifth of the pinnules)
    expect(high.n / (m.indices.length / 3)).toBeGreaterThan(0.3);
  });
  it('costs no more than before at the detail a scene draws it, and keeps its cap', () => {
    expect(grow({ ...r, detail: 0.15 }).stats.triangles).toBeLessThanOrEqual(2520);
    expect(grow({ ...r, detail: 0.4 }).stats.triangles).toBeLessThanOrEqual(7560);
    expect(g.stats.triangles).toBeLessThanOrEqual(30000);
  });
});

describe('wheat ears', () => {
  it('stand at heights about a tenth apart', () => {
    const m = grow(plant('grass', 'wheat')).parts.blades!, tops: number[] = [];
    // (an ear's grains carry a tint in 0.8..0.85; group them by their x, z to the centimetre, keep each ear's top)
    const ears = new Map<string, number>();
    for (let v = 0; v < m.positions.length / 3; v++) {
      if (m.tint![v] < 0.8 || m.tint![v] > 0.855 || m.uvs[v * 2] < 2) continue;
      const key = `${Math.round(m.positions[v * 3] * 25)},${Math.round(m.positions[v * 3 + 2] * 25)}`;
      ears.set(key, Math.max(ears.get(key) ?? 0, m.positions[v * 3 + 1]));
    }
    tops.push(...ears.values()); tops.sort((a, b) => a - b);
    const q = (f: number) => tops[Math.floor(f * (tops.length - 1))];
    expect((q(0.9) - q(0.1)) / q(0.5)).toBeGreaterThan(0.08);
  });
});
