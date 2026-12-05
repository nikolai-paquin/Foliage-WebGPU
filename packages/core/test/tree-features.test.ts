// Fruit, panicles, clipped bush envelopes, stilt roots and leaf rosettes (tree.ts): each off by default and changing
// nothing when off, deterministic, free of NaN, within the caps and the draw-call limit, and lighter at lower detail.
import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '../src/extras';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import type { PlantGeometry } from '../src/geometry';

const tree = { version: 1, id: 't', name: 'T', kind: 'tree', seed: 7 } as unknown as Recipe;
const bush = { version: 1, id: 'b', name: 'B', kind: 'bush', seed: 7 } as unknown as Recipe;
const withF = (r: Recipe, layer: 'structure' | 'foliage', f: Record<string, unknown>) => ({ ...r, [layer]: { ...(r as unknown as Record<string, object>)[layer], ...f } }) as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).map((m) => Buffer.from(m!.positions.buffer).toString('base64') + Buffer.from(m!.indices.buffer).toString('base64')).join('|');
const finite = (g: PlantGeometry) => Object.values(g.parts).every((m) => [...m!.positions, ...m!.normals, ...m!.wind].every(Number.isFinite));

const CASES: [string, Recipe, number][] = [
  ['fruit clusters', withF(tree, 'foliage', { fruit: 60, fruitCluster: 12, fruitSize: 0.008 }), 70000],
  ['single fruit', withF(tree, 'foliage', { fruit: 80, fruitSize: 0.04 }), 70000],
  ['upright panicles', withF(tree, 'foliage', { panicles: 120 }), 70000],
  ['hanging racemes', withF(bush, 'foliage', { panicles: 60, panicleHang: 1, panicleWidth: 0.12 }), 30000],
  ['stilt roots', withF(tree, 'structure', { roots: 12, rootHeight: 0.3 }), 70000],
  ['rosettes', withF(withF(tree, 'structure', { levels: 2 }), 'foliage', { rosette: 40, leavesPerBranch: 0, leafShape: 'linear' }), 70000],
  ...(['ball', 'box', 'cone', 'hedge'] as const).map((e): [string, Recipe, number] => [`clipped ${e}`, withF(bush, 'structure', { envelope: e, length: 3 }), 30000]),
];

describe('tree and bush features', () => {
  it('are off by default: a recipe that writes the defaults grows the same bytes as one that leaves them out', () => {
    const on = withF(withF(tree, 'foliage', { fruit: 0, panicles: 0, rosette: 0 }), 'structure', { roots: 0 });
    expect(bytes(grow(on))).toBe(bytes(grow(tree)));
    expect(Object.keys(grow(tree).parts)).toEqual(['bark', 'leaves']);
    expect(bytes(grow(withF(bush, 'structure', { length: 9 })))).toBe(bytes(grow(bush)));
  });
  for (const [name, r, cap] of CASES) it(`${name}: valid, deterministic, finite, within ${cap} triangles and 3 draw calls, lighter at 0.1`, () => {
    expect(validate(r)).toEqual([]);
    const a = grow(r), b = grow(r);
    expect(bytes(a)).toBe(bytes(b));
    expect(finite(a)).toBe(true);
    expect(a.stats.triangles).toBeLessThanOrEqual(cap);
    expect(Object.keys(a.parts).length).toBeLessThanOrEqual(3);
    expect(grow({ ...r, detail: 0.1 }).stats.triangles).toBeLessThan(a.stats.triangles * 0.35);
    expect(bytes(a)).not.toBe(bytes(grow(normalise(r).kind === 'tree' ? tree : bush)));
  });
  it('fruit and panicles go in a petals part, fruit in the centre colour (tint 1), florets in the petal colour (tint 0)', () => {
    const f = grow(withF(tree, 'foliage', { fruit: 30 })).parts.petals!, p = grow(withF(tree, 'foliage', { panicles: 30 })).parts.petals!;
    expect([...f.tint!].every((t) => t === 1)).toBe(true);
    expect([...p.tint!].every((t) => t === 0)).toBe(true);
    // (occlusion kept above the petal shader's wilting threshold)
    expect(Math.min(...f.occlusion, ...p.occlusion)).toBeGreaterThanOrEqual(0.5);
  });
  it('a clipped ball keeps inside its sphere (with a leaf of give) and a hedge runs along x', () => {
    const g = grow(withF(bush, 'structure', { envelope: 'ball', height: 1 }));
    const s = g.bounds;
    expect(s.max[1]).toBeLessThan(1 + 0.24 * 1.6);
    expect(Math.max(-s.min[0], s.max[0], -s.min[2], s.max[2])).toBeLessThan(0.5 + 0.24 * 1.6);
    const h = grow(withF(bush, 'structure', { envelope: 'hedge', length: 4, height: 1.2 })).bounds;
    expect(h.max[0] - h.min[0]).toBeGreaterThan(2 * (h.max[2] - h.min[2]));
  });
  it('stilt roots reach the ground away from the trunk', () => {
    const g = grow(withF(tree, 'structure', { roots: 10, rootSpread: 0.5 }));
    expect(g.bounds.min[1]).toBeLessThan(0);
    expect(Object.keys(g.parts)).toEqual(['bark', 'leaves']);
  });
});

// The trunk's profile (structure.bole, swell) and the lowest levels of a crown built of cluster cards.
describe('trunk profile and cluster-packed low detail', () => {
  // (the trunk's radius at a height, from the bark: the widest vertex within 30 cm of it, rings being spaced up to that)
  const girth = (g: PlantGeometry, y: number) => {
    const p = g.parts.bark!.positions;
    let r = 0;
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - y) < 0.3) r = Math.max(r, Math.hypot(p[i], p[i + 2]));
    return r;
  };
  const plain = withF(tree, 'structure', { height: 10, trunkRadius: 0.4, bareTrunk: 0.5, flare: 0, wander: 0, fork: 0, gnarl: 0 });
  it('are off by default: writing bole 0 and swell 0 grows the same bytes', () => {
    expect(bytes(grow(withF(tree, 'structure', { bole: 0, swell: 0 })))).toBe(bytes(grow(tree)));
  });
  it('bole keeps the bare trunk nearly a cylinder; swell bulges it into a barrel; both deterministic', () => {
    const cone = grow(plain), bole = grow(withF(plain, 'structure', { bole: 1 })), barrel = grow(withF(plain, 'structure', { bole: 1, swell: 0.6 }));
    // (a cone loses about 40% of its radius by 4.5 m up a 10 m trunk; a bole a sixth of that)
    expect(girth(cone, 4.5) / girth(cone, 0.5)).toBeLessThan(0.7);
    expect(girth(bole, 4.5) / girth(bole, 0.5)).toBeGreaterThan(0.88);
    expect(girth(barrel, 3) / girth(bole, 3)).toBeGreaterThan(1.4);
    expect(bytes(grow(withF(plain, 'structure', { bole: 1, swell: 0.6 })))).toBe(bytes(barrel));
    for (const g of [bole, barrel]) expect(finite(g)).toBe(true);
  });
  it('a crown built of clusters keeps about its full-detail share of triangles at the lowest levels', () => {
    const dense = withF(withF(tree, 'structure', { height: 12, levels: 4 }), 'foliage', { leafSize: 0.1, leavesPerBranch: 50, cluster: 0.95, clusterSize: 15 });
    const full = grow(dense).stats.triangles, low = grow({ ...dense, detail: 0.1 } as Recipe).stats.triangles;
    expect(low / full).toBeLessThan(0.1);
    // (and a recipe without clusters is untouched by it)
    const single = withF(tree, 'foliage', { cluster: 0 });
    expect(bytes(grow({ ...single, detail: 0.1 } as Recipe))).toBe(bytes(grow({ ...tree, detail: 0.1 } as Recipe)));
  });
});

// Plank buttresses (structure.buttress): thin fins at the trunk's foot, reaching out and up it, off by default.
describe('plank buttresses', () => {
  const plain = withF(tree, 'structure', { height: 20, trunkRadius: 0.7, bareTrunk: 0.5, flare: 0.3, wander: 0, fork: 0 });
  // (the widest and the median vertex distance from the trunk's axis in a band of heights: a fin is wide, the trunk between them is not)
  const band = (g: PlantGeometry, y0: number, y1: number) => {
    const p = g.parts.bark!.positions, d: number[] = [];
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= y0 && p[i + 1] < y1 && Math.hypot(p[i], p[i + 2]) < 4) d.push(Math.hypot(p[i], p[i + 2]));
    d.sort((a, b) => a - b);
    return { max: d[d.length - 1] ?? 0, mid: d[d.length >> 1] ?? 0 };
  };
  it('is off by default: writing buttress 0 grows the same bytes', () => {
    expect(bytes(grow(withF(plain, 'structure', { buttress: 0 })))).toBe(bytes(grow(plain)));
  });
  it('stands thin fins out from the foot, reaching about 2 m up a 0.7 m trunk, deterministic and finite', () => {
    // (against the plain foot without its surface roots, which run out along the ground far past the trunk)
    const bare = grow(withF(plain, 'structure', { surfaceRoots: 0 }));
    const g = grow(withF(plain, 'structure', { buttress: 1 })), base = band(bare, 0.05, 0.3), low = band(g, 0.05, 0.3), up = band(g, 1.6, 1.9), high = band(g, 4, 4.5);
    expect(low.max).toBeGreaterThan(base.max * 2);
    // (fins, not a skirt: most of the ring stays near the trunk)
    expect(low.mid).toBeLessThan(low.max * 0.6);
    expect(up.max).toBeGreaterThan(band(bare, 1.6, 1.9).max * 1.2);
    expect(high.max).toBeLessThan(base.max * 1.3);
    expect(bytes(grow(withF(plain, 'structure', { buttress: 1 })))).toBe(bytes(g));
    expect(finite(g)).toBe(true);
    expect(validate({ ...normalise(withF(plain, 'structure', { buttress: 1 })) }).length).toBe(0);
  });
});

describe('conifer needle sprays', () => {
  const spruce = withF(withF(tree, 'structure', { levels: 2, branches: 30, whorl: 5, shape: 0, fork: 0 }), 'foliage', { leafShape: 'needle', cluster: 0.95, clusterSize: 9, leavesPerBranch: 60, evergreen: true });
  it('accepts the spur (larch, cedar) needle kind and grows it as needles', () => {
    expect(validate(withF(spruce, 'foliage', { leafShape: 'spur' }))).toEqual([]);
    const g = grow(withF(spruce, 'foliage', { leafShape: 'spur' }));
    expect(g.parts.leaves!.indices.length).toBeGreaterThan(0);
    expect(finite(g)).toBe(true);
  });
  it('shades each spray by its place in its tier: from lit to shaded', () => {
    const g = grow(spruce), m = g.parts.leaves!, o = m.occlusion;
    expect(bytes(grow(spruce))).toBe(bytes(g));
    let lo = 1, hi = 0;
    for (let i = 0; i < o.length; i++) { lo = Math.min(lo, o[i]); hi = Math.max(hi, o[i]); }
    expect(hi - lo).toBeGreaterThan(0.3);
    expect(m.indices.length / 3).toBeLessThanOrEqual(70000);
  });
});
