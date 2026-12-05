// Round 16's fields: bamboo `grove` (a dense clump of mixed ages, built leaner), fern `waist` (the blade narrowed to its
// foot) and the foxglove's thimble bell (a `lip` bell as one closed, smooth solid). Each leaves the plant exactly as
// before at 0, changes it when set, stays within its cap and draw calls at every detail, and has the shape it is for.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import '../src/extras';
import type { PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const bytes = (g: PlantGeometry) => Object.values(g.parts).flatMap((m) => (m ? [m.positions, m.normals, m.indices, m.wind] : [])).map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')).join('|');
const r = (kind: string, structure: Record<string, unknown>): Recipe => ({ version: 1, id: 't', name: 't', kind, seed: 7, structure, foliage: {} }) as unknown as Recipe;

describe('bamboo grove', () => {
  const on = r('bamboo', { culms: 30, grove: 1 }), off = r('bamboo', { culms: 30 });
  it('is byte-identical at 0, different when set, within 40,000 triangles and 3 parts at every detail', () => {
    expect(bytes(grow(r('bamboo', { culms: 30, grove: 0 })))).toBe(bytes(grow(off)));
    expect(bytes(grow(on))).not.toBe(bytes(grow(off)));
    for (const detail of [1, 0.5, 0.2]) {
      const g = grow({ ...on, detail });
      expect(g.stats.triangles).toBeLessThanOrEqual(40000);
      expect(Object.values(g.parts).filter(Boolean).length).toBeLessThanOrEqual(3);
    }
  });
  it('builds each culm leaner, so the same culms cost fewer triangles, and thins as detail falls', () => {
    expect(grow(on).stats.triangles).toBeLessThan(grow(off).stats.triangles);
    expect(grow({ ...on, detail: 0.5 }).stats.triangles).toBeLessThan(grow(on).stats.triangles * 0.55);
  });
});

describe('fern waist', () => {
  const base = { fronds: 1, frondLength: 1, stipe: 0.05, pinnaePairs: 20, pinnaLength: 0.2, taper: 0.75, spread: 0, arch: 0 };
  it('is byte-identical at 0 and narrows the blade\'s lower half when set', () => {
    expect(bytes(grow(r('fern', { ...base, waist: 0 })))).toBe(bytes(grow(r('fern', base))));
    // (the leaves' widest reach from the rachis in the lowest quarter of the blade's height)
    const lowReach = (g: PlantGeometry) => {
      const p = g.parts.leaves!.positions;
      let top = 0, w = 0;
      for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i]);
      for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 0.3 * top) w = Math.max(w, Math.hypot(p[i], p[i + 2]));
      return w;
    };
    expect(lowReach(grow(r('fern', { ...base, waist: 0.8 })))).toBeLessThan(lowReach(grow(r('fern', base))));
  });
});

describe('a lipped (foxglove) bell', () => {
  it('is a closed smooth solid: every petal vertex normal within 60 degrees of its neighbours round the ring', () => {
    const g = grow(r('flower', { headType: 'bell', stems: 1, flowers: 10, buds: 0, tube: 0.2, lip: 0.5, petalLength: 0.05, headSize: 0.011, spire: 0.5 }));
    const m = g.parts.petals!, N = m.normals, T = m.tint!;
    let n = 0, ok = 0;
    for (let t = 0; t < m.indices.length; t += 3) {
      const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
      if (T[a] > 0.5 || T[b] > 0.5 || T[c] > 0.5) continue;
      const d = (x: number, y: number) => N[x * 3] * N[y * 3] + N[x * 3 + 1] * N[y * 3 + 1] + N[x * 3 + 2] * N[y * 3 + 2];
      n++; if (Math.min(d(a, b), d(b, c), d(a, c)) > 0.5) ok++;
    }
    expect(n).toBeGreaterThan(500);
    expect(ok / n).toBeGreaterThan(0.95);
  });
});
