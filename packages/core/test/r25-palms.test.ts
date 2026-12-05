// Round 25: the palm's new optional fields (fibre, thatch, bunches, crownshaft) and the plants they unlock:
// deterministic, finite, within the palm cap at several seeds, off by default (a palm without them has no petals
// part), and each field doing what it says.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { PalmStructure, Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.wind, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const NEW = ['palm/windmill-palm', 'palm/washingtonia', 'palm/date-palm-in-fruit', 'palm/queen-palm', 'palm/royal-palm'];
const base: Recipe = load('palm/fan-palm');
const withS = (r: Recipe, s: Partial<PalmStructure>): Recipe => ({ ...r, structure: { ...r.structure, ...s } } as Recipe);
const ps = (r: Recipe) => r.structure as PalmStructure;

describe('round 25 palms', () => {
  it('are deterministic, finite and within the palm cap', () => {
    for (const id of NEW) {
      const r = load(id);
      expect(readFileSync(join(__dirname, '../../../plants', id, 'recipe.json')).length, id).toBeLessThanOrEqual(2048);
      expect(bytes(grow(r)).equals(bytes(grow(r))), id).toBe(true);
      for (const seed of [r.seed, r.seed + 1, 7]) {
        const g = grow({ ...r, seed });
        expect(g.stats.triangles, id).toBeLessThanOrEqual(70000);
        for (const m of meshes(g)) expect(m.positions.every(Number.isFinite), id).toBe(true);
      }
    }
  });

  it('adds nothing when the new fields are off', () => {
    const g = grow(base);
    expect(g.parts.petals).toBeUndefined();
    expect(bytes(grow(withS(base, { fibre: 0, thatch: 0, bunches: 0, crownshaft: 0 })))).toEqual(bytes(g));
  });

  it('fibre: more bark, a trunk wider near the top than at the foot', () => {
    const r = withS(base, { fibre: 1, height: 5, swell: 0, skirt: 0 });
    const plain = grow(withS(base, { height: 5, swell: 0, skirt: 0 })), g = grow(r);
    expect(g.parts.bark!.indices.length).toBeGreaterThan(plain.parts.bark!.indices.length * 2);
    const P = g.parts.bark!.positions, wide = (lo: number, hi: number) => {
      let w = 0;
      for (let i = 0; i < P.length; i += 3) if (P[i + 1] > lo && P[i + 1] < hi) w = Math.max(w, Math.hypot(P[i], P[i + 2]));
      return w;
    };
    expect(wide(3.6, 4.2)).toBeGreaterThan(wide(0.4, 1.0) * 1.3);
  });

  it('thatch: dead leaves hang close round the trunk down the share asked', () => {
    const r = withS(base, { thatch: 0.5, height: 10, skirt: 0 }), g = grow(r), plain = grow(withS(base, { height: 10, skirt: 0 }));
    const P = g.parts.leaves!.positions, n0 = plain.parts.leaves!.positions.length;
    let low = Infinity, far = 0;
    for (let i = n0; i < P.length; i += 3) { low = Math.min(low, P[i + 1]); far = Math.max(far, Math.hypot(P[i], P[i + 2])); }
    expect(P.length).toBeGreaterThan(n0);
    // (the bottom of the thatch near half way down the trunk; never further out than about one frond)
    expect(low).toBeGreaterThan(3.5);
    expect(low).toBeLessThan(6);
    expect(far).toBeLessThan(ps(base).frondLength);
  });

  it('bunches and crownshaft go in the petals part, fruit tinted 1 and stalks 0', () => {
    const g = grow(withS(base, { bunches: 3 }));
    const t = g.parts.petals!.tint!;
    expect(t.some((x) => x === 1) && t.some((x) => x === 0)).toBe(true);
    const c = grow(withS(base, { crownshaft: 0.2 })), P = c.parts.petals!.positions;
    let lo = Infinity;
    for (let i = 1; i < P.length; i += 3) lo = Math.min(lo, P[i]);
    expect(lo).toBeGreaterThan(ps(base).height * 0.7);
    // (a clump carries its stems' petals too)
    expect(grow(withS(base, { bunches: 2, clump: 3 })).parts.petals).toBeDefined();
  });

  it('keeps its outline at low detail', () => {
    for (const id of NEW) {
      const r = load(id), a = grow(r).bounds, b = grow({ ...r, detail: 0.1 }).bounds;
      for (const k of [0, 1, 2]) expect(Math.abs((b.max[k] - b.min[k]) - (a.max[k] - a.min[k])), id).toBeLessThanOrEqual(0.15 * (a.max[k] - a.min[k]) + 0.05);
    }
  });
});
