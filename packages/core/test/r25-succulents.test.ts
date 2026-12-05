// Round 25 (T-863): the succulent fields for leaf posture and shape (`upright`, `paddle`, `finger`, `lobes`), forking
// stems (`fork`, `tipLeaves`, `woody`), cover (`hair`, `cover`) and a branched flower mast (`mast`, `spire`), and the
// ten plants they unlock: deterministic, finite, within the succulent cap at several seeds, thinner at lower detail,
// standing on the ground, and each field off by default (a recipe without it grows exactly as before).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/succulent', id, 'recipe.json'), 'utf8')) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const ys = (g: PlantGeometry) => meshes(g).flatMap((m) => Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 1]));
const NEW = ['snake-plant', 'paddle-plant', 'chalk-sticks', 'lithops', 'pencil-cactus', 'old-man-cactus', 'pincushion-cactus', 'century-plant', 'flowering-aloe'];
const FIELDS: Record<string, string[]> = {
  'snake-plant': ['upright'], 'paddle-plant': ['paddle', 'upright'], 'chalk-sticks': ['finger'], lithops: ['lobes'], 'pencil-cactus': ['fork'],
  'old-man-cactus': ['hair'], 'pincushion-cactus': ['cover'], 'century-plant': ['mast'], 'flowering-aloe': ['mast', 'spire'],
};

describe('round 25 succulents', () => {
  it('are deterministic, finite, on the ground and within the cap at several seeds', () => {
    for (const id of NEW) {
      const r = load(id);
      expect(r.kind, id).toBe('succulent');
      expect(readFileSync(join(__dirname, '../../../plants/succulent', id, 'recipe.json')).length, id).toBeLessThanOrEqual(2048);
      expect(bytes(grow(r)).equals(bytes(grow(r))), id).toBe(true);
      for (const seed of [r.seed, r.seed + 1, 1, 7, 99]) {
        const g = grow({ ...r, seed });
        expect(g.stats.triangles, `${id} seed ${seed}`).toBeLessThanOrEqual(20000);
        const y = ys(g);
        expect(y.every(Number.isFinite), id).toBe(true);
        expect(Math.min(...y), id).toBeGreaterThan(-0.08); // (a big rosette's outer leaf feet sit a little in the ground, as before this round)
      }
    }
  });

  it('thin out at lower detail', () => {
    for (const id of NEW) {
      const r = load(id), hi = grow({ ...r, detail: 1 }).stats.triangles, lo = grow({ ...r, detail: 0.1 }).stats.triangles;
      expect(lo, id).toBeLessThan(hi);
    }
  });

  it('each new field changes the plant, and set to 0 is the same as left out', () => {
    for (const [id, keys] of Object.entries(FIELDS)) {
      const r = load(id), st = r.structure as unknown as Record<string, unknown>;
      for (const k of keys) {
        const off = { ...st, [k]: 0 }, gone = { ...st };
        delete gone[k];
        const a = bytes(grow({ ...r, structure: off } as unknown as Recipe)), b = bytes(grow({ ...r, structure: gone } as unknown as Recipe));
        expect(a.equals(b), `${id} ${k}`).toBe(true);
        expect(a.equals(bytes(grow(r))), `${id} ${k}`).toBe(false);
      }
    }
  });

  it('lithops stay low and the century plant\'s mast stands several rosettes tall', () => {
    const lh = Math.max(...ys(grow(load('lithops')))), ch = Math.max(...ys(grow(load('century-plant')))), c0 = load('century-plant');
    expect(lh).toBeLessThan(0.03);
    expect(ch).toBeGreaterThan(3 * (c0.structure as { height: number }).height);
  });
});
