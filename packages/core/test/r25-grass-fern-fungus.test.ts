// Round 25 (T-863): grass heads `millet`, `cob` and `tuft` with surface.headColour; a fern's upright fertile fronds
// (`fertileFronds`); a mushroom's pitted cap (`pits`), bracket rosettes (`rosette`, with colour `zones`) and a rounded
// hoof (`rounded`). Each new field off leaves the plant as it was; the new plants are deterministic, finite, within
// their caps and bounded.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const box = (g: PlantGeometry) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes(g)) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  return { lo, hi };
};
const CAP: Record<string, number> = { grass: 40000, fern: 30000, fungus: 6000 };
const NEW = ['grass/millet', 'grass/cotton-grass', 'fern/cinnamon-fern', 'fungus/morel', 'fungus/turkey-tail', 'fungus/birch-polypore'];

describe('round 25 grass, fern and fungus', () => {
  it('new plants are valid, deterministic, finite, within caps and bounded', () => {
    for (const id of NEW) {
      const r = load(id);
      expect(validate(r), id).toEqual([]);
      expect(readFileSync(join(__dirname, '../../../plants', id, 'recipe.json')).length, id).toBeLessThanOrEqual(2048);
      expect(bytes(grow(r)).equals(bytes(grow(r))), id).toBe(true);
      for (const seed of [r.seed, 1, 7]) for (const detail of [1, 0.5, 0.1]) {
        const g = grow({ ...r, seed, detail });
        expect(g.stats.triangles, id).toBeLessThanOrEqual(CAP[r.kind]);
        expect(meshes(g).length, id).toBeLessThanOrEqual(3);
        const { lo, hi } = box(g);
        expect([...lo, ...hi].every(Number.isFinite), id).toBe(true);
        expect(lo[1], id).toBeGreaterThan(-0.05);
        expect(Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), id).toBeLessThan(6);
      }
      // (lower detail has fewer triangles)
      expect(grow({ ...r, detail: 0.3 }).stats.triangles, id).toBeLessThan(grow(r).stats.triangles);
      console.log(`${id} ${grow(r).stats.triangles} tris`);
    }
  });

  it('the new head forms and colour are optional and off by default', () => {
    const d = normalise({ kind: 'grass' });
    expect(d.structure).toMatchObject({ head: 'panicle' });
    expect(d.surface.headColour).toBe('#000000');
    for (const head of ['millet', 'cob', 'tuft']) {
      const g = grow(normalise({ kind: 'grass', seed: 3, structure: { head, seedHeads: 6, culmLeaves: 3, patchRadius: 0.2, density: 300 } }));
      expect(g.stats.triangles, head).toBeGreaterThan(grow(normalise({ kind: 'grass', seed: 3, structure: { seedHeads: 0, patchRadius: 0.2, density: 300 } })).stats.triangles);
    }
  });
});
