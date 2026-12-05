import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import { defaults, normalise, schema, validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { LEAF_ATLAS_GRID } from '../src/tree';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));

// Each kind's default, and variants that reach its other branches.
const CASES: { name: string; recipe: (seed: number) => Recipe; budget: number }[] = [
  { name: 'grass', budget: 40000, recipe: (seed) => ({ ...defaults('grass'), seed }) },
  { name: 'grass with seed heads, tall', budget: 40000, recipe: (seed) => normalise({ kind: 'grass', seed, structure: { height: 0.8, seedHeads: 60, curl: 0.8, clumping: 0.9, dryness: 0.4 } }) },
  { name: 'grass at the densest', budget: 40000, recipe: (seed) => normalise({ kind: 'grass', seed, structure: { density: 8000, patchRadius: 5, seedHeads: 80 } }) },
  { name: 'fern', budget: 30000, recipe: (seed) => ({ ...defaults('fern'), seed }) },
  { name: 'fern, bipinnate and many', budget: 30000, recipe: (seed) => normalise({ kind: 'fern', seed, structure: { fronds: 40, pinnaePairs: 60, bipinnate: 1 } }) },
  { name: 'fern, unfurling', budget: 30000, recipe: (seed) => normalise({ kind: 'fern', seed, structure: { unfurl: 0.3, bipinnate: 0.5 } }) },
  { name: 'flower (daisy)', budget: 20000, recipe: (seed) => ({ ...defaults('flower'), seed }) },
  { name: 'flower (cup)', budget: 20000, recipe: (seed) => normalise({ kind: 'flower', seed, structure: { headType: 'cup', petalCount: 6, stemHeight: 0.4, petalLength: 0.06, petalWidth: 0.04 } }) },
  { name: 'flower (bell), many', budget: 20000, recipe: (seed) => normalise({ kind: 'flower', seed, structure: { headType: 'bell', stems: 20, stemHeight: 1.5, petalCount: 12, basalLeaves: 12 } }) },
  { name: 'flower (daisy), most', budget: 20000, recipe: (seed) => normalise({ kind: 'flower', seed, structure: { stems: 20, petalCount: 60, basalLeaves: 12 } }) },
];

describe.each(CASES)('$name', ({ recipe, budget }) => {
  const g = grow(recipe(3));

  it('is deterministic and seed-sensitive', () => {
    expect(bytes(grow(recipe(3))).equals(bytes(g))).toBe(true);
    expect(bytes(grow(recipe(4))).equals(bytes(g))).toBe(false);
  });

  it('keeps indices in range, arrays the right length, values finite and normals unit', () => {
    for (const m of meshes(g)) {
      const n = m.positions.length / 3;
      expect(m.normals.length).toBe(n * 3);
      expect(m.uvs.length).toBe(n * 2);
      expect(m.wind.length).toBe(n * 4);
      expect(m.occlusion.length).toBe(n);
      if (m.tint) expect(m.tint.length).toBe(n);
      expect(m.indices.length % 3).toBe(0);
      let maxI = 0;
      for (const i of m.indices) maxI = Math.max(maxI, i);
      expect(maxI).toBeLessThan(n);
      for (const a of [m.positions, m.normals, m.uvs, m.wind, m.occlusion]) for (const x of a) expect(Number.isFinite(x)).toBe(true);
      for (let i = 0; i < m.normals.length; i += 3) expect(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1)).toBeLessThan(1e-5);
    }
  });

  it('winds faces the way their normals point', () => {
    for (const m of meshes(g)) {
      const P = m.positions, N = m.normals;
      let against = 0;
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
        const u = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
        const v = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
        const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const n = [0, 1, 2].map((k) => N[a * 3 + k] + N[b * 3 + k] + N[c * 3 + k]);
        if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] < -1e-12) against++;
      }
      expect(against).toBe(0);
    }
  });

  it('stands on the ground within sensible bounds and its triangle budget, at most three draw calls', () => {
    expect(g.bounds.min[1]).toBeGreaterThan(-0.03);
    expect(g.bounds.min[1]).toBeLessThan(0.01);
    for (const k of [0, 2]) { expect(g.bounds.max[k] - g.bounds.min[k]).toBeLessThan(12); }
    expect(g.bounds.max[1]).toBeGreaterThan(0.01);
    expect(g.stats.triangles).toBeGreaterThan(100);
    expect(g.stats.triangles).toBeLessThanOrEqual(budget);
    expect(meshes(g).length).toBeLessThanOrEqual(3);
  });

  it('keeps wind, occlusion and tint in 0..1, with the roots at rest', () => {
    for (const m of meshes(g)) {
      for (const x of [...m.wind, ...m.occlusion, ...(m.tint ?? [])]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
      // (anything at the ground does not bend: the place along it and its height are 0 there)
      for (let v = 0; v < m.positions.length / 3; v++) {
        if (m.positions[v * 3 + 1] > 0.002 || m.wind[v * 4 + 1] > 0.05) continue;
        expect(m.wind[v * 4]).toBeLessThan(0.05);
      }
    }
  });

  it('puts leaf cards inside one atlas cell each', () => {
    const leaves = g.parts.leaves;
    if (!leaves) return;
    const cell = 1 / LEAF_ATLAS_GRID, I = leaves.indices, UV = leaves.uvs;
    for (let t = 0; t < I.length; t += 3) {
      const us = [0, 1, 2].map((k) => UV[I[t + k] * 2]), vs = [0, 1, 2].map((k) => UV[I[t + k] * 2 + 1]);
      const cx = Math.floor((Math.min(...us) + 1e-6) / cell), cy = Math.floor((Math.min(...vs) + 1e-6) / cell);
      for (const u of us) { expect(u).toBeGreaterThanOrEqual(cx * cell - 1e-6); expect(u).toBeLessThanOrEqual((cx + 1) * cell + 1e-6); }
      for (const v of vs) { expect(v).toBeGreaterThanOrEqual(cy * cell - 1e-6); expect(v).toBeLessThanOrEqual((cy + 1) * cell + 1e-6); }
    }
  });

  it('grows in under 500 ms', () => {
    const t0 = performance.now();
    grow(recipe(9));
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('low plants', () => {
  it('grass blades run 0 at the root to 1 at the tip, in uv.y and wind.x, and flutter at the tip', () => {
    const b = grow(defaults('grass')).parts.blades!;
    let roots = 0, tips = 0;
    for (let v = 0; v < b.uvs.length / 2; v++) {
      const y = b.uvs[v * 2 + 1];
      expect(b.wind[v * 4]).toBeCloseTo(y, 5);
      if (y === 0) { roots++; expect(b.positions[v * 3 + 1]).toBeCloseTo(0, 5); expect(b.wind[v * 4 + 3]).toBe(0); }
      if (y === 1) tips++;
    }
    expect(roots).toBeGreaterThan(1000);
    expect(tips).toBeGreaterThan(500);
  });

  it('grass in a tuft shares its phase, and the default patch is about 1.2 m across', () => {
    const g = grow(defaults('grass'));
    const phases = new Set<number>();
    for (let v = 0; v < g.parts.blades!.wind.length / 4; v++) phases.add(g.parts.blades!.wind[v * 4 + 2]);
    const blades = g.parts.blades!.positions.length / 3 / 9;
    expect(phases.size).toBeLessThan(blades / 4);
    expect(g.bounds.max[0] - g.bounds.min[0]).toBeGreaterThan(1);
    expect(g.bounds.max[0] - g.bounds.min[0]).toBeLessThan(1.8);
  });

  it('a bipinnate fern has many more leaf cards than a once-pinnate one', () => {
    const once = grow(defaults('fern')), twice = grow(normalise({ kind: 'fern', structure: { bipinnate: 1 } }));
    expect(twice.parts.leaves!.indices.length).toBeGreaterThan(once.parts.leaves!.indices.length * 1.5);
  });

  it('flowers carry petals with their centres marked by tint 1', () => {
    for (const headType of ['daisy', 'cup'] as const) {
      const p = grow(normalise({ kind: 'flower', structure: { headType } })).parts.petals!;
      expect(p.tint!.some((t) => t === 1)).toBe(true);
      expect(p.tint!.some((t) => t === 0)).toBe(true);
    }
  });

  it('flower heads stand above their leaves', () => {
    const g = grow(defaults('flower'));
    const top = (m: MeshData) => { let y = 0; for (let i = 1; i < m.positions.length; i += 3) y = Math.max(y, m.positions[i]); return y; };
    expect(top(g.parts.petals!)).toBeGreaterThan(top(g.parts.leaves!) * 1.5);
  });

  it('schema: enum fields have options, and validation checks them', () => {
    const head = schema('flower').structure.find((f) => f.key === 'headType')!;
    expect(head.type).toBe('enum');
    expect(head.options).toEqual(['daisy', 'cup', 'bell', 'umbel']);
    expect(schema('flower').surface.map((f) => f.key)).toContain('petal');
    expect(schema('grass').foliage.length).toBe(0);
    const ok = { ...defaults('flower'), structure: { ...defaults('flower').structure, headType: 'bell' } };
    expect(validate(ok)).toEqual([]);
    expect(validate({ ...ok, structure: { headType: 'rose' } }).join(' ')).toMatch(/headType must be one of/);
    expect(normalise({ kind: 'flower', structure: { headType: 'rose' } }).structure).toMatchObject({ headType: 'daisy' });
    for (const kind of ['grass', 'fern', 'flower'] as const) expect(validate(defaults(kind))).toEqual([]);
  });
});
