// The round-18 head options: `falls` (a cup's outer whorl curled down, its inner one upright: an iris) and `cone` (a
// daisy's disc raised into a cone: echinacea). Each is finite, deterministic, within the flower cap at every detail,
// changes the plant when on, and at its default 0 leaves the plant exactly as it was without the field.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { validate, type Recipe } from '../src/recipe';

const PLANTS = join(__dirname, '../../../plants');
const load = (path: string) => JSON.parse(readFileSync(join(PLANTS, path, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m)
  .flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const withSt = (r: Recipe, st: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...st } }) as Recipe;
const without = (r: Recipe, key: string) => { const st = { ...r.structure } as Record<string, unknown>; delete st[key]; return { ...r, structure: st } as unknown as Recipe; };

describe.each([['flower/iris', 'falls', 1], ['flower/coneflower', 'cone', 1.6]] as const)('%s %s', (path, key, on) => {
  const r = load(path);
  it('is valid, finite, deterministic and within the cap at every detail and three seeds', () => {
    expect(validate(r)).toEqual([]);
    for (const seed of [r.seed, r.seed + 1, r.seed + 2]) for (const detail of [1, 0.4, 0.1]) {
      const g = grow({ ...withSt(r, { [key]: on }), seed, detail });
      for (const n of PART_NAMES) { const m = g.parts[n]; if (m) for (const x of m.positions) expect(Number.isFinite(x)).toBe(true); }
      expect(g.stats.triangles).toBeGreaterThan(0);
      expect(g.stats.triangles).toBeLessThanOrEqual(20000);
      expect(bytes(grow({ ...withSt(r, { [key]: on }), seed, detail })).equals(bytes(g))).toBe(true);
    }
  });
  it('changes the plant when on; 0 is the same as leaving the field out', () => {
    expect(bytes(grow(withSt(r, { [key]: on }))).equals(bytes(grow(withSt(r, { [key]: 0 }))))).toBe(false);
    expect(bytes(grow(withSt(r, { [key]: 0 }))).equals(bytes(grow(without(r, key))))).toBe(true);
  });
  it('raises the flower where it should: the falls hang lower, the cone lifts the heads', () => {
    const top = (g: PlantGeometry) => { const p = g.parts.petals!.positions; let lo = Infinity, sum = 0; for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); sum += p[i]; } return [lo, sum / (p.length / 3)]; };
    const a = top(grow(withSt(r, { [key]: on }))), b = top(grow(withSt(r, { [key]: 0 })));
    if (key === 'falls') expect(a[0]).toBeLessThan(b[0]); else expect(a[1]).toBeGreaterThan(b[1]);
  });
});
