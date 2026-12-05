// The round-25 flower fields and plants: dense florets (`florets`, `spiky`, `inner`), a fuchsia's skirt, irregular
// flowers (`irregular`: orchid, beak), heads of bracts (`bowl`, `buttons`) and stalked basal leaves (`leafStalk`).
// Each new plant is valid, under 2 KB, finite, deterministic and within the flower cap at every detail and three
// seeds, its bounds sensible; each field changes the plants that set it and, at its default, changes nothing.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { validate, type Recipe } from '../src/recipe';

const PLANTS = join(__dirname, '../../../plants');
const load = (path: string) => JSON.parse(readFileSync(join(PLANTS, path, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m)
  .flatMap((m) => [m.positions, m.normals, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const withSt = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;

const R25 = ['foxtail-lily', 'globe-thistle', 'verbena', 'sedum', 'fuchsia', 'orchid', 'bird-of-paradise', 'protea', 'edelweiss'];

describe.each(R25)('flower/%s', (id) => {
  const r = load(`flower/${id}`);
  it('is valid, under 2 KB, finite, deterministic and within the cap at every detail and three seeds', () => {
    expect(validate(r)).toEqual([]);
    expect(readFileSync(join(PLANTS, 'flower', id, 'recipe.json')).length).toBeLessThan(2048);
    for (const seed of [r.seed, r.seed + 1, r.seed + 2]) for (const detail of [1, 0.4, 0.1]) {
      const g = grow({ ...r, seed, detail });
      for (const n of PART_NAMES) { const m = g.parts[n]; if (m) for (const x of m.positions) expect(Number.isFinite(x)).toBe(true); }
      expect(g.stats.triangles).toBeGreaterThan(0);
      expect(g.stats.triangles).toBeLessThanOrEqual(20000);
      expect(bytes(grow({ ...r, seed, detail })).equals(bytes(g))).toBe(true);
    }
    const g = grow(r), h = g.bounds.max[1] - g.bounds.min[1], st = r.structure as { stemHeight: number };
    expect(g.bounds.min[1]).toBeGreaterThan(-0.05);
    expect(h).toBeGreaterThan(st.stemHeight * 0.5);
    expect(h).toBeLessThan(st.stemHeight * 2 + 0.3);
  });
});

describe('round-25 flower fields', () => {
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ['foxtail-lily', { florets: 0 }, { florets: 2000 }], ['globe-thistle', { spiky: 0 }, { spiky: 2 }], ['verbena', { inner: 0.5 }, { inner: -1 }],
    ['fuchsia', { skirt: 0 }, { skirt: 3 }], ['orchid', { irregular: 'none' }, { irregular: 'lip' }], ['bird-of-paradise', { irregular: 'none' }, { irregular: 'x' }],
    ['protea', { bowl: 0 }, { bowl: 2 }], ['edelweiss', { buttons: 0 }, { buttons: 20 }], ['bird-of-paradise', { leafStalk: 0 }, { leafStalk: 3 }],
  ];
  it.each(cases)('%s: %j changes the plant; out of range is refused', (id, off, bad) => {
    const r = load(`flower/${id}`);
    expect(bytes(grow(withSt(r, off))).equals(bytes(grow(r)))).toBe(false);
    expect(validate(withSt(r, bad)).length).toBeGreaterThan(0);
  });
  it('the defaults change nothing on existing flowers', () => {
    const off = { florets: 0, spiky: 0, inner: 0, skirt: 0, irregular: 'none', bowl: 0, buttons: 0, leafStalk: 0 };
    for (const id of ['daisy', 'allium', 'foxglove', 'red-hot-poker', 'bluebell', 'tulip', 'peony', 'queen-annes-lace']) {
      const r = load(`flower/${id}`);
      expect(bytes(grow(withSt(r, off))).equals(bytes(grow(r)))).toBe(true);
    }
  });
  it('a dense head thins with detail and grows its florets to cover', () => {
    const r = load('flower/sedum'), full = grow(r).stats.triangles;
    expect(grow({ ...r, detail: 0.5 }).stats.triangles).toBeLessThan(full * 0.55);
    expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThan(full * 0.1);
  });
});
