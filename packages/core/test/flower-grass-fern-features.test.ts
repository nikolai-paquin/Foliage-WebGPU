// The T-827 head and stem options: trumpets and nodding heads (corona, tubeFlare, frill, nod), umbels (headType umbel,
// umbellets), double flowers (whorls), arching grass plumes (plume) and jointed stems (fern joints). Each is finite,
// deterministic, within its kind's cap at every detail, changes the plant when on, and at its default leaves the plant
// exactly as it was without the field.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const PLANTS = join(__dirname, '../../../plants');
const load = (path: string) => JSON.parse(readFileSync(join(PLANTS, path, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m)
  .flatMap((m) => [m.positions, m.normals, m.indices, m.wind, m.occlusion].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const CAP = { flower: 20000, grass: 40000, fern: 30000 } as Record<string, number>;
const withSt = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;

const CASES: [string, Record<string, unknown>, Record<string, unknown>][] = [
  ['flower/daffodil', { nod: 80, corona: 1, tubeFlare: 0.5, frill: 0.5 }, { nod: 0, corona: 0, tubeFlare: 0.3, frill: 0.3 }],
  ['flower/tulip', { nod: 60 }, { nod: 0 }],
  ['flower/peony', { whorls: 5 }, { whorls: 0 }],
  ['flower/marigold', { whorls: 1 }, { whorls: 0 }],
  ['flower/cow-parsley', { umbellets: 14 }, { umbellets: 0 }],
  ['grass/fountain-grass', { plume: 0.7 }, { plume: 0 }],
  ['fern/horsetail', { joints: 12 }, { joints: 0 }],
];

describe.each(CASES)('%s', (path, on, off) => {
  const r = load(path), kind = r.kind;
  it('is finite, deterministic and within its cap at every detail with the option on', () => {
    for (const detail of [1, 0.4, 0.1]) {
      const g = grow({ ...withSt(r, on), detail });
      for (const m of PART_NAMES.map((n) => g.parts[n])) if (m) for (const x of m.positions) expect(Number.isFinite(x)).toBe(true);
      expect(g.stats.triangles).toBeLessThanOrEqual(CAP[kind]);
      expect(g.stats.triangles).toBeGreaterThan(0);
      expect(bytes(grow({ ...withSt(r, on), detail })).equals(bytes(g))).toBe(true);
    }
  });
  it('changes the plant when on; its default is the same as leaving the field out', () => {
    expect(bytes(grow(withSt(r, on))).equals(bytes(grow(withSt(r, off))))).toBe(false);
    const bare = withSt(r, off) as unknown as { structure: Record<string, unknown> };
    for (const k of Object.keys(off)) delete bare.structure[k];
    expect(bytes(grow(bare as unknown as Recipe)).equals(bytes(grow(withSt(r, off))))).toBe(true);
  });
});

it('an allium umbel (spire 1) is a ball: florets above and below its centre', () => {
  const g = grow(load('flower/allium')), p = g.parts.petals!.positions;
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); }
  expect(hi - lo).toBeGreaterThan(0.06);
});
