// The bush fields taken from trees (levels, branchDensity, fineTwigs, twigs4, stemRadius) and the new ones: a clipped
// shape's shell (shear), arching canes, thorns, and the panicles' shapes, bare stalks, floret size, second colour and
// flowers along the shoots. Each is off by default and changes nothing when off; on, each is deterministic, finite,
// within a bush's 30,000 triangles and 3 draw calls, lighter at 0.1, and does what it says.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import type { PlantGeometry } from '../src/geometry';

const bush = { version: 1, id: 'b', name: 'B', kind: 'bush', seed: 7 } as unknown as Recipe;
const withF = (r: Recipe, layer: 'structure' | 'foliage', f: Record<string, unknown>) => ({ ...r, [layer]: { ...(r as unknown as Record<string, object>)[layer], ...f } }) as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).map((m) => Buffer.from(m!.positions.buffer).toString('base64') + Buffer.from(m!.indices.buffer).toString('base64')).join('|');
const finite = (g: PlantGeometry) => Object.values(g.parts).every((m) => [...m!.positions, ...m!.normals, ...m!.wind].every(Number.isFinite));
const flowers = { panicles: 40, panicleLength: 0.15, panicleWidth: 0.5, panicleFlowers: 20 };

const CASES: [string, Recipe][] = [
  ['four levels, denser, fine twigs, thin stems', withF(withF(bush, 'structure', { levels: 4, branchDensity: 1.2, fineTwigs: 0.5, twigs4: 3, stemRadius: 0.004, density: 0.3, stems: 4 }), 'foliage', { cluster: 0.9, clusterSize: 12, leafSize: 0.04, leavesPerBranch: 12 })],
  ['sheared ball', withF(bush, 'structure', { envelope: 'ball', shear: 1, height: 1 })],
  ['sheared hedge', withF(bush, 'structure', { envelope: 'hedge', shear: 1, length: 4, height: 1.2 })],
  ['sheared cone', withF(bush, 'structure', { envelope: 'cone', shear: 0.8, height: 1.6 })],
  ['arching canes with thorns', withF(bush, 'structure', { canes: 0.8, thorns: 12, stems: 6 })],
  ...(['dome', 'corymb', 'spike'] as const).map((s): [string, Recipe] => [`${s} heads`, withF(bush, 'foliage', { ...flowers, panicleShape: s, peduncle: s === 'spike' ? 0.12 : 0, floretSize: 1.4, flowerMix: 0.5 })]),
  ['flowers along the shoots', withF(bush, 'foliage', { ...flowers, flowersAlong: 0.2 })],
];

describe('bush fields', () => {
  it('are off by default: writing every default grows the same bytes', () => {
    const on = withF(withF(bush, 'structure', { levels: 3, branchDensity: 1, fineTwigs: 0, twigs4: 4, stemRadius: 0, shear: 0, canes: 0, thorns: 0 }), 'foliage', { panicleShape: 'cone', peduncle: 0, floretSize: 1, flowerMix: 0, flowersAlong: 0 });
    expect(bytes(grow(on))).toBe(bytes(grow(bush)));
    const p = withF(bush, 'foliage', flowers);
    expect(bytes(grow(withF(p, 'foliage', { panicleShape: 'cone', floretSize: 1 })))).toBe(bytes(grow(p)));
  });
  for (const [name, r] of CASES) it(`${name}: valid, deterministic, finite, within 30,000 triangles and 3 draw calls, lighter at 0.1`, () => {
    expect(validate(r)).toEqual([]);
    const a = grow(r);
    expect(bytes(a)).toBe(bytes(grow(r)));
    expect(finite(a)).toBe(true);
    expect(a.stats.triangles).toBeLessThanOrEqual(30000);
    expect(Object.keys(a.parts).length).toBeLessThanOrEqual(3);
    expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThan(a.stats.triangles * 0.35);
    expect(bytes(a)).not.toBe(bytes(grow((r as { foliage?: object }).foliage ? withF(bush, "foliage", flowers) : bush)));
  });
  it('shear lays leaves on the clipped surface: more of them in the ball\'s outer shell', () => {
    const shell = (g: PlantGeometry) => { const p = g.parts.leaves!.positions; let n = 0; for (let i = 0; i < p.length; i += 3) { const d = Math.hypot(p[i], p[i + 1] - 0.5, p[i + 2]); if (d > 0.42 && d < 0.56) n++; } return n; };
    const plain = withF(withF(bush, 'structure', { envelope: 'ball', height: 1 }), 'foliage', { leafSize: 0.03, cluster: 1, clusterSize: 12 });
    expect(shell(grow(withF(plain, 'structure', { shear: 1 })))).toBeGreaterThan(shell(grow(plain)) * 1.5);
  });
  it('thin stems are thinner; thorns add bark; canes reach further out', () => {
    const foot = (g: PlantGeometry) => { const p = g.parts.bark!.positions; let r = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 0.03) r = Math.max(r, Math.hypot(p[i], p[i + 2])); return r; };
    expect(foot(grow(withF(bush, 'structure', { stemRadius: 0.003, spread: 0 })))).toBeLessThan(foot(grow(withF(bush, 'structure', { spread: 0 }))));
    expect(grow(withF(bush, 'structure', { thorns: 20 })).parts.bark!.indices.length).toBeGreaterThan(grow(bush).parts.bark!.indices.length);
    const w = (g: PlantGeometry) => g.bounds.max[0] - g.bounds.min[0];
    expect(w(grow(withF(bush, 'structure', { canes: 1 })))).toBeGreaterThan(w(grow(bush)) * 1.2);
  });
  it('a dome head is at least as wide as it is tall; a spike on its stalk stands higher; the second colour is in tint 1', () => {
    const one = (f: Record<string, unknown>) => grow(withF(withF(bush, 'structure', { height: 1 }), 'foliage', { panicles: 1, panicleLength: 0.2, panicleFlowers: 40, ...f })).parts.petals!;
    const box = (m: { positions: Float32Array }) => [0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < m.positions.length; i += 3) { lo = Math.min(lo, m.positions[i]); hi = Math.max(hi, m.positions[i]); } return [lo, hi]; });
    const d = box(one({ panicleShape: 'dome' }));
    expect(Math.max(d[0][1] - d[0][0], d[2][1] - d[2][0])).toBeGreaterThanOrEqual((d[1][1] - d[1][0]) * 0.95);
    expect(box(one({ panicleShape: 'spike', peduncle: 0.2 }))[1][0]).toBeGreaterThan(box(one({ panicleShape: 'spike' }))[1][0] + 0.1);
    const mixed = grow(withF(bush, 'foliage', { ...flowers, flowerMix: 0.5 })).parts.petals!.tint!;
    expect([...mixed].some((t) => t > 0.9) && [...mixed].some((t) => t < 0.1)).toBe(true);
  });
});
