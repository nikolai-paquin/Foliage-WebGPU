// Round 18's three default-off fields: a rock heap's `stack` (a cairn), a pillar's `prism` (basalt columns) and a
// column cactus's `flare` (an ocotillo's vase of wands). Left at 0 each gives the same bytes as leaving it out; turned
// on each does what it says.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const set = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const box = (g: PlantGeometry) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes(g)) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  return { w: Math.max(hi[0] - lo[0], hi[2] - lo[2]), h: hi[1] };
};
const without = (r: Recipe, k: string) => { const s = { ...r.structure } as Record<string, unknown>; delete s[k]; return { ...r, structure: s } as unknown as Recipe; };

describe('round 18 fields', () => {
  it('at 0 give the same bytes as left out', () => {
    for (const [p, k] of [['rock/cairn', 'stack'], ['rock/basalt-columns', 'prism'], ['succulent/ocotillo', 'flare']] as const) {
      const r = load(p);
      expect(bytes(grow(set(r, { [k]: 0 }))).equals(bytes(grow(without(r, k))))).toBe(true);
    }
  });

  it('stack piles a bed of stones into a tower, taller than wide', () => {
    for (const seed of [191, 192, 193]) {
      const r = { ...load('rock/cairn'), seed }, on = box(grow(r)), off = box(grow(set(r, { stack: 0 })));
      expect(on.h).toBeGreaterThan(on.w);
      expect(on.h).toBeGreaterThan(off.h * 1.5);
    }
  });

  it('prism stands the columns upright and untapered: their faces near vertical or level', () => {
    // (the share of vertex normals within about 9 degrees of level (a column's side) or of straight up (its top))
    const square = (g: PlantGeometry) => { let n = 0, all = 0; for (const m of meshes(g)) for (let i = 1; i < m.normals.length; i += 3) { all++; if (Math.abs(m.normals[i]) < 0.15 || m.normals[i] > 0.95) n++; } return n / all; };
    const r = load('rock/basalt-columns');
    expect(box(grow(r)).h).toBeGreaterThan(1);
    expect(square(grow(r))).toBeGreaterThan(square(grow(set(r, { prism: 0 }))) + 0.1);
  });

  it('flare spreads the wands wider', () => {
    const r = load('succulent/ocotillo');
    expect(box(grow(r)).w).toBeGreaterThan(box(grow(set(r, { flare: 0 }))).w * 1.5);
  });
});
