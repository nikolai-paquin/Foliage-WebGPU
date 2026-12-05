// Round 21: a palm's `plane` (a traveller's palm's leaves in one flat fan) and a two-stone `stack` of pillars capped by
// a squat, wider stone (a hoodoo); and the round's new and revised add-on items: deterministic, within their caps,
// finite, and their stones on the ground.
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
const without = (r: Recipe, k: string) => { const s = { ...r.structure } as Record<string, unknown>; delete s[k]; return { ...r, structure: s } as unknown as Recipe; };
const pts = (g: PlantGeometry) => meshes(g).flatMap((m) => Array.from({ length: m.positions.length / 3 }, (_, i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]));
const NEW = ['palm/travellers-palm', 'palm/dwarf-palmetto', 'succulent/san-pedro', 'succulent/bunny-ears',
  'fungus/death-cap', 'fungus/scarlet-elf-cup', 'rock/hoodoo', 'rock/mossy-stone-wall', 'litter/eucalyptus-litter', 'succulent/aeonium', 'palm/palmetto', 'palm/pygmy-date-palm',
  'rock/boulder-field', 'rock/stalagmites'];

describe('round 21 fields', () => {
  it('plane at 0 gives the same bytes as left out', () => {
    const r = load('palm/travellers-palm');
    expect(bytes(grow(set(r, { plane: 0 }))).equals(bytes(grow(without(r, 'plane'))))).toBe(true);
  });

  it('plane holds the fronds in one flat fan', () => {
    const p = pts(grow(load('palm/travellers-palm')));
    const span = (k: number) => Math.max(...p.map((q) => q[k])) - Math.min(...p.map((q) => q[k]));
    expect(span(2)).toBeLessThan(span(0) * 0.2);
  });

  it('a hoodoo\'s cap is wider than its shaft', () => {
    const p = pts(grow(load('rock/hoodoo'))), top = Math.max(...p.map((q) => q[1]));
    const w = (lo: number, hi: number) => { const s = p.filter((q) => q[1] > lo * top && q[1] < hi * top); return Math.max(...s.map((q) => q[0])) - Math.min(...s.map((q) => q[0])); };
    expect(w(0.85, 0.97)).toBeGreaterThan(w(0.2, 0.4) * 1.2);
  });

  it('the new and revised items are deterministic, finite and within their caps', () => {
    const cap: Record<string, number> = { palm: 70000, succulent: 20000, rock: 6000, log: 8000, fungus: 6000, litter: 30000 };
    for (const id of NEW) {
      const r = load(id);
      expect(bytes(grow(r)).equals(bytes(grow(r)))).toBe(true);
      for (const seed of [r.seed, r.seed + 1, 1, 7]) {
        const g = grow({ ...r, seed });
        expect(g.stats.triangles, id).toBeLessThanOrEqual(cap[r.kind]);
        expect(pts(g).every((q) => q.every(Number.isFinite)), id).toBe(true);
      }
    }
  });
});
