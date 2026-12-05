// The grass seed-head forms (head: ear, feathery; awns; culmLeaves), the moss cushion (cushion) and the litter's
// pine fascicles and cones (fascicle, cones). Each is finite, deterministic, within its kind's cap at every detail,
// changes the plant when on, and at its default leaves the plant exactly as it was without the field.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '../src/extras';
import { grow } from '../src/grow';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { validate, type Recipe } from '../src/recipe';

const PLANTS = join(__dirname, '../../../plants');
const load = (path: string) => JSON.parse(readFileSync(join(PLANTS, path, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m)
  .flatMap((m) => [m.positions, m.normals, m.indices, m.wind, m.occlusion].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const CAP = { grass: 40000, litter: 30000 } as Record<string, number>;
const withSt = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;

const CASES: [string, Record<string, unknown>, Record<string, unknown>][] = [
  ['grass/wheat', { head: 'ear', awns: 0.35, culmLeaves: 2 }, { head: 'panicle', awns: 0, culmLeaves: 0 }],
  ['grass/barley', { head: 'ear', awns: 1.8 }, { head: 'panicle', awns: 0 }],
  ['grass/pampas', { head: 'feathery' }, { head: 'panicle' }],
  ['grass/reeds', { culmLeaves: 6 }, { culmLeaves: 0 }],
  ['grass/moss-clump', { cushion: 0.7 }, { cushion: 0 }],
  ['litter/pine-needle-litter', { fascicle: 2, cones: 12 }, { fascicle: 1, cones: 0 }],
];

describe.each(CASES)('%s', (path, on, off) => {
  const r = load(path), kind = r.kind as string;
  it('validates, and is finite, deterministic and within its cap at every detail with the option on', () => {
    expect(validate(withSt(r, on)).filter((e) => !String(e).startsWith('warning'))).toEqual([]);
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

it('a moss cushion is a dome: about its radius across, a few centimetres high, barely below the ground', () => {
  const r = load('grass/moss-clump'), st = r.structure as unknown as { patchRadius: number; cushion: number };
  const p = grow(r).parts.blades!.positions;
  let lo = Infinity, hi = -Infinity, w = 0;
  for (let i = 0; i < p.length; i += 3) { lo = Math.min(lo, p[i + 1]); hi = Math.max(hi, p[i + 1]); w = Math.max(w, Math.hypot(p[i], p[i + 2])); }
  expect(hi).toBeGreaterThan(st.patchRadius * st.cushion * 0.6);
  expect(hi).toBeLessThan(st.patchRadius * 1.2);
  expect(lo).toBeGreaterThan(-0.02);
  expect(w).toBeLessThan(st.patchRadius * 1.3);
});

it('an ear with awns reaches higher than without (the beard stands above the grain)', () => {
  const r = withSt(load('grass/wheat'), { plume: 0 });
  const top = (g: PlantGeometry) => { const p = g.parts.blades!.positions; let hi = -Infinity; for (let i = 1; i < p.length; i += 3) hi = Math.max(hi, p[i]); return hi; };
  expect(top(grow(withSt(r, { awns: 2 })))).toBeGreaterThan(top(grow(withSt(r, { awns: 0 }))));
});
