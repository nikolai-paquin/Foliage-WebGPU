// T-1013: the reed's panicle (`silk`) as feathers of fine hairs, one triangle each, in the same triangle count as the
// cards it replaced at every detail: deterministic, within its count and bounds.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';

const ROOT = join(__dirname, '../../..');
const reeds = () => JSON.parse(readFileSync(join(ROOT, 'plants/grass/reeds/recipe.json'), 'utf8')) as Recipe;
const at = (detail: number) => ({ ...reeds(), detail }) as Recipe;
const tris = (r: Recipe) => Object.values(grow(r).parts).reduce((n, p) => n + (p ? p.indices.length / 3 : 0), 0);

describe('reed plume (T-1013)', () => {
  it('grows byte-identical twice', () => {
    const a = grow(reeds()).parts.blades!, b = grow(reeds()).parts.blades!;
    expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    expect(Buffer.from(a.indices.buffer).equals(Buffer.from(b.indices.buffer))).toBe(true);
  });
  it('keeps the triangle counts of the cards it replaced (12,125 at detail 1, 1,695 at 0.2)', () => {
    expect(tris(reeds())).toBe(12125);
    expect(tris(at(0.2))).toBe(1695);
  });
  it('stays inside the patch and under 2.5 m', () => {
    const p = grow(reeds()).parts.blades!.positions;
    for (let i = 0; i < p.length; i += 3) {
      expect(Math.hypot(p[i], p[i + 2])).toBeLessThan(1.6);
      expect(p[i + 1]).toBeGreaterThan(-0.05);
      expect(p[i + 1]).toBeLessThan(2.5);
    }
  });
});
