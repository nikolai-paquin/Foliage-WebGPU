import { describe, expect, it } from 'vitest';
import { countFor, groundTufts, layoutScene, type SceneRecipe } from '../src/layout';
// (this file uses the add-on kinds or a pond too)
import '../src/extras';

const scene: SceneRecipe = {
  id: 't', name: 'T', kind: 'scene', seed: 3, radius: 3,
  items: [
    { plant: 'oak', count: 1, at: [-0.3, 0.2], minScale: 0.5 },
    { plant: 'lady-fern', count: 6, ring: [0.2, 0.8], arc: [90, 180] },
    { plant: 'meadow', count: 12, ring: [0, 1] },
    { plant: 'daisy', count: 20, clumps: 3, spread: 0.4 },
  ],
};
const feet = [{ kind: 'tree', reach: 3 }, { kind: 'fern', reach: 0.5 }, { kind: 'grass', reach: 0.6 }, { kind: 'flower', reach: 0.06 }] as const;

describe('scene layout', () => {
  it('is deterministic', () => {
    expect(layoutScene(scene, [...feet])).toEqual(layoutScene(scene, [...feet]));
    expect(layoutScene({ ...scene, seed: 4 }, [...feet])).not.toEqual(layoutScene(scene, [...feet]));
  });
  it('puts the first plant at its fixed place, keeps rings and arcs, and stays on the disc', () => {
    const p = layoutScene(scene, [...feet]);
    const tree = p.find((q) => q.item === 0)!;
    expect(tree.x).toBeCloseTo(-0.9); expect(tree.z).toBeCloseTo(0.6);
    expect(tree.scale).toBe(0.5);
    for (const q of p.filter((q) => q.item === 1)) {
      const r = Math.hypot(q.x, q.z), a = Math.atan2(q.z, q.x);
      expect(r).toBeGreaterThanOrEqual(0.6 - 1e-9); expect(r).toBeLessThanOrEqual(2.4 + 1e-9);
      expect(a).toBeGreaterThanOrEqual(Math.PI / 2 - 1e-9);
    }
    for (const q of p) expect(Math.hypot(q.x, q.z)).toBeLessThanOrEqual(3 + 1e-9);
  });
  it('keeps solid plants apart (Poisson-like) but lets grass and flowers mingle', () => {
    const p = layoutScene(scene, [...feet]);
    const ferns = p.filter((q) => q.item === 1);
    for (const a of ferns) for (const b of ferns) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(0.45 * 0.5 * 2 * Math.min(a.scale, b.scale) - 1e-9);
    expect(p.filter((q) => q.item === 3).length).toBeGreaterThan(10);
  });
  it('takes fewer small plants on a phone and with a lower density, never fewer trees', () => {
    expect(countFor({ plant: 'x', count: 10 }, 'grass', 'phone')).toBe(5);
    expect(countFor({ plant: 'x', count: 8 }, 'fern', 'phone')).toBe(6);
    expect(countFor({ plant: 'x', count: 2 }, 'tree', 'phone', 0.1)).toBe(2);
    expect(countFor({ plant: 'x', count: 10 }, 'flower', 'desktop', 1.5)).toBe(15);
    expect(layoutScene(scene, [...feet], 'phone').length).toBeLessThan(layoutScene(scene, [...feet]).length);
  });
  it('lays the lawn inside a wobbly edge, sparser on a phone', () => {
    const t = groundTufts(3, 3, 0.9);
    expect(t.length).toBeGreaterThan(20);
    for (const q of t) expect(Math.hypot(q.x, q.z)).toBeLessThanOrEqual(3 * 1.2);
    expect(groundTufts(3, 3, 0.9, 'phone').length).toBeLessThan(t.length);
    expect(groundTufts(3, 3, 0.9)).toEqual(t);
  });
});
