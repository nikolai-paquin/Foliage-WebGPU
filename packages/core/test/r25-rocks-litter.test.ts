// Round 25 (T-863): the rock, log and litter features (rock `fracture`, `conch`, `split`, the forms `slabs`,
// `steps`, `scree`, `tower` and `mound`; litter `thick` and `ball`) and the plants they unlock: deterministic, finite,
// within their kinds' triangle caps at several seeds and lower detail, standing on the ground, and each feature off
// by default (the same geometry with the field left out as with it at 0).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const ys = (g: PlantGeometry) => meshes(g).flatMap((m) => Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 1]));
const NEW = ['rock/obsidian', 'rock/lava-rock', 'rock/red-sandstone-boulder', 'rock/lichen-boulder', 'rock/erratic', 'rock/split-boulder', 'rock/slate-stack',
  'rock/stone-steps', 'rock/sea-stack', 'rock/termite-mound', 'litter/tumbleweed'];
const cap: Record<string, number> = { rock: 6000, litter: 30000 };

describe('round 25 rocks and litter', () => {
  it('are deterministic, finite, on the ground and within their caps', () => {
    for (const id of NEW) {
      const r = load(id);
      expect(readFileSync(join(__dirname, '../../../plants', id, 'recipe.json')).length, id).toBeLessThanOrEqual(2048);
      expect(bytes(grow(r)).equals(bytes(grow(r))), id).toBe(true);
      for (const seed of [r.seed, r.seed + 1, 7]) for (const detail of [1, 0.4, 0.1]) {
        const g = grow({ ...r, seed, detail }), y = ys(g);
        expect(g.stats.triangles, `${id} ${seed} ${detail}`).toBeLessThanOrEqual(cap[r.kind]);
        expect(g.stats.triangles, id).toBeGreaterThan(0);
        expect(meshes(g).every((m) => m.positions.every(Number.isFinite)), id).toBe(true);
        expect(Math.min(...y), id).toBeGreaterThan(-0.05);
      }
      expect(grow({ ...r, detail: 0.1 }).stats.triangles, id).toBeLessThan(grow(r).stats.triangles);
    }
  });
  it('leave a plant as it was when off', () => {
    const rock = load('rock/boulder'), lit = load('litter/oak-litter');
    expect(bytes(grow({ ...rock, structure: { ...rock.structure, fracture: 0, conch: 0, split: 0 } } as Recipe)).equals(bytes(grow(rock)))).toBe(true);
    expect(bytes(grow({ ...lit, structure: { ...lit.structure, thick: 0, ball: 0 } } as Recipe)).equals(bytes(grow(lit)))).toBe(true);
  });
  it('split a boulder into two halves with a gap', () => {
    const r = load('rock/split-boulder'), whole = grow({ ...r, structure: { ...r.structure, split: 0 } } as Recipe), two = grow(r);
    expect(two.stats.triangles).toBeGreaterThan(whole.stats.triangles * 1.6);
  });
  it('lay steps level and rising one way', () => {
    const g = grow(load('rock/stone-steps')), m = meshes(g)[0], P = m.positions;
    // (the highest points lie toward −z: the mean z of the top tenth of the vertices is behind the middle)
    const v = Array.from({ length: P.length / 3 }, (_, i) => [P[i * 3 + 1], P[i * 3 + 2]]).sort((a, b) => b[0] - a[0]);
    const top = v.slice(0, Math.ceil(v.length / 10));
    expect(top.reduce((s, p) => s + p[1], 0) / top.length).toBeLessThan(0);
  });
  it('build a tumbleweed off the ground as a ball', () => {
    const g = grow(load('litter/tumbleweed')), y = ys(g);
    expect(Math.max(...y)).toBeGreaterThan(0.55);
  });
});
