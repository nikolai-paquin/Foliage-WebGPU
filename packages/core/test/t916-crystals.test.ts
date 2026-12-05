// T-916: the rock kind's `crystals` (quartz spray) and `druse` (amethyst crust) forms. Each crystal face is flat with
// its own vertices and one normal (bar a face clipped flat at the ground); the plants are deterministic, within the rock cap and stand on the ground; the
// new fields change nothing on any other form.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import type { MeshData, PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const bark = (g: PlantGeometry) => g.parts.bark as MeshData;
const bytes = (g: PlantGeometry) => { const m = bark(g); return Buffer.concat([m.positions, m.normals, m.uvs, m.indices, m.occlusion, m.tint!].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))); };
const IDS = ['rock/quartz-crystals', 'rock/amethyst-cluster'];

describe('T-916 crystals', () => {
  it('are deterministic, within the rock cap at any seed and one draw call', () => {
    for (const id of IDS) {
      const r = load(id);
      expect(bytes(grow(r)).equals(bytes(grow(r)))).toBe(true);
      for (const seed of [r.seed, 1, 7, 99]) expect(grow({ ...r, seed }).stats.triangles).toBeLessThanOrEqual(6000);
      expect(Object.values(grow(r).parts).filter(Boolean).length).toBe(1);
    }
  });

  it('draws every crystal face flat: one normal on all three corners, that of the triangle itself', () => {
    for (const id of IDS) {
      const m = bark(grow(load(id))), P = m.positions, N = m.normals, I = m.indices;
      let faces = 0;
      for (let t = 0; t < I.length; t += 3) {
        const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
        if (Math.round(m.tint![a] * 10) !== 12) continue;
        faces++;
        const u = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]), v = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
        const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...f);
        if (l < 1e-12 || [a, b, c].some((i) => P[i * 3 + 1] < 0)) continue;
        for (const i of [b, c]) for (let k = 0; k < 3; k++) expect(N[i * 3 + k]).toBeCloseTo(N[a * 3 + k], 5);
        // (wound outward: the triangle's own normal agrees with the stored one)
        expect((f[0] * N[a * 3] + f[1] * N[a * 3 + 1] + f[2] * N[a * 3 + 2]) / l).toBeGreaterThan(0.999);
      }
      expect(faces).toBeGreaterThan(id.includes('amethyst') ? 1500 : 300);
    }
  });

  it('stands on the ground, finite, a spray taller than wide and a druse a low dome', () => {
    for (const id of IDS) {
      const g = grow(load(id)), b = g.bounds;
      expect(bark(g).positions.every(Number.isFinite)).toBe(true);
      expect(b.min[1]).toBeGreaterThanOrEqual(-0.0101);
      const w = Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]), h = b.max[1];
      if (id.includes('quartz')) expect(h).toBeGreaterThan(w * 0.8);
      else expect(h).toBeLessThan(w * 0.7);
    }
  });

  it('the new fields left on another form change nothing', () => {
    for (const id of ['rock/basalt-columns', 'rock/stalagmites', 'rock/obsidian']) {
      const r = load(id);
      const set = { ...r, structure: { ...(r.structure as object), matrix: 1.2, cover: 0.9, broken: 0.8 }, surface: { ...(r.surface as object), crystal: 0.3, crystalFoot: '#ff0000', matrixRock: '#00ff00' } } as unknown as Recipe;
      expect(bytes(grow(set)).equals(bytes(grow(r)))).toBe(true);
    }
  });
});
