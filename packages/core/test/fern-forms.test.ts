// The fern form fields: blade held flat on an erect stipe (bladeTilt), pinnae turned and drooping (pinnaDroop), a
// colony from a creeping rhizome, dead fronds, croziers in the middle, fertile pinnae and fertile jointed stems,
// wiry costae with fan pinnules, wavy straps, and whorls drawn as leaf cards. Each: off by default (the same bytes as
// before), deterministic, within the fern's budget and draw calls, and doing what it says to the bounds or buffers.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';

const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const tris = (g: PlantGeometry) => meshes(g).reduce((s, m) => s + m.indices.length / 3, 0);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.indices, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const box = (g: PlantGeometry) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes(g)) for (let i = 0; i < m.positions.length; i++) { lo[i % 3] = Math.min(lo[i % 3], m.positions[i]); hi[i % 3] = Math.max(hi[i % 3], m.positions[i]); }
  return { lo, hi, w: Math.max(hi[0] - lo[0], hi[2] - lo[2]), h: hi[1] };
};
const fern = (structure: object, foliage: object = {}): Recipe => normalise({ kind: 'fern', seed: 7, structure, foliage } as Recipe);
const BASE = { fronds: 10, frondLength: 1, pinnaePairs: 14, bipinnate: 1, stipe: 0.4 };

const cases: [string, object, object?][] = [
  ['bladeTilt', { ...BASE, bladeTilt: 0.9 }],
  ['pinnaDroop', { ...BASE, pinnaDroop: 0.6 }],
  ['colony', { ...BASE, colony: 1 }],
  ['dead', { ...BASE, dead: 0.5 }],
  ['crosiers', { ...BASE, crosiers: 6 }],
  ['fertile', { ...BASE, fertile: 0.3 }],
  ['wiry', { ...BASE, wiry: true }, { leafShape: 'ginkgo' }],
  ['wave', { fronds: 12, simple: true, wave: 0.5, stipe: 0.1 }],
  ['whorlCards', { fronds: 12, joints: 20, pinnaePairs: 10, pinnaLength: 0.03, whorlCards: true }],
  ['jointed fertile', { fronds: 12, joints: 12, colony: 0.6, fertile: 0.5, whorlCards: true }],
];

describe.each(cases)('fern %s', (name, structure, foliage = {}) => {
  const r = fern(structure, foliage), g = grow(r);
  it('is valid, deterministic, within 30,000 triangles and 3 draw calls, cheaper at low detail', () => {
    expect(validate(r)).toEqual([]);
    expect(bytes(grow(r)).equals(bytes(g))).toBe(true);
    expect(tris(g)).toBeLessThanOrEqual(30000);
    expect(meshes(g).length).toBeLessThanOrEqual(3);
    const low = grow({ ...r, detail: 0.1 });
    expect(tris(low)).toBeLessThanOrEqual(tris(g));
    expect(tris(low)).toBeGreaterThan(0);
    for (const m of meshes(g)) for (const x of m.positions) expect(Number.isFinite(x)).toBe(true);
    expect(box(g).lo[1]).toBeGreaterThan(-0.05);
  });
  it('changes the plant', () => {
    const off = { ...(structure as Record<string, unknown>) };
    const key = name === 'jointed fertile' ? 'fertile' : name;
    off[key] = typeof off[key] === 'boolean' ? false : 0;
    expect(bytes(grow(fern(off, foliage))).equals(bytes(g))).toBe(false);
  });
});

describe('fern forms do what they say', () => {
  it('defaults leave every new field off', () => {
    const s = normalise({ kind: 'fern' } as Recipe).structure as unknown as Record<string, unknown>;
    for (const k of ['bladeTilt', 'pinnaDroop', 'colony', 'dead', 'crosiers', 'fertile', 'wave']) expect(s[k]).toBe(0);
    expect(s.wiry).toBe(false);
    expect(s.whorlCards).toBe(false);
  });
  it('a tilted blade is lower and wider than an arching one', () => {
    const up = box(grow(fern(BASE))), flat = box(grow(fern({ ...BASE, bladeTilt: 1 })));
    expect(flat.h).toBeLessThan(up.h);
  });
  it('a colony covers a wider patch', () => {
    expect(box(grow(fern({ ...BASE, colony: 1 }))).w).toBeGreaterThan(box(grow(fern(BASE))).w);
  });
  it('dead fronds and fertile pinnae are browned through the tint season code', () => {
    for (const k of [{ dead: 0.5 }, { fertile: 0.3 }]) {
      const t = grow(fern({ ...BASE, ...k })).parts.leaves!.tint!;
      expect(t.some((x) => x >= 32)).toBe(true);
    }
    expect(grow(fern(BASE)).parts.leaves!.tint!.every((x) => x <= 1)).toBe(true);
  });
  it('croziers add fronds; wiry costae add bark; whorl cards are leaves', () => {
    expect(tris(grow(fern({ ...BASE, crosiers: 6 })))).toBeGreaterThan(tris(grow(fern(BASE))));
    const barkTris = (g: PlantGeometry) => g.parts.bark!.indices.length / 3;
    expect(barkTris(grow(fern({ ...BASE, wiry: true })))).toBeGreaterThan(barkTris(grow(fern(BASE))));
    const j = { fronds: 8, joints: 10 };
    expect(grow(fern(j)).parts.leaves).toBeUndefined();
    expect(grow(fern({ ...j, whorlCards: true })).parts.leaves!.indices.length).toBeGreaterThan(0);
  });
  it('a tree fern has a stout trunk', () => {
    const g = grow(fern({ ...BASE, trunk: 1.5 })), p = g.parts.bark!.positions;
    let r = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.6 && p[i + 1] < 0.9) r = Math.max(r, Math.hypot(p[i], p[i + 2]));
    expect(r).toBeGreaterThan(0.12);
  });
});
