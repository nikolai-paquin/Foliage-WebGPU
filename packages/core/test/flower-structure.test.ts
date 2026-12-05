// The flower structure fields (stem radius and bend, spacing, side shoots, stem leaves and their taper, buds, seed
// heads, a bud's nod, a petal's dark base, stamens, a double's fill): each is finite, deterministic, within the
// flower cap at every detail, changes the plant when set, and at its default leaves the plant exactly as without it.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import type { PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const base = (structure: Record<string, unknown>, foliage: Record<string, unknown> = {}): Recipe =>
  ({ version: 1, id: 't', name: 't', kind: 'flower', seed: 11, structure: { stems: 4, stemHeight: 0.5, ...structure }, foliage }) as unknown as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).flatMap((m) => (m ? [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])] : [])).map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')).join('|');

const CASES: [string, Record<string, unknown>, Record<string, unknown>][] = [
  ['stemRadius', { headType: 'cup', stemRadius: 0.003 }, { headType: 'cup' }],
  ['bend', { bend: 0.8 }, {}],
  ['spacing', { spacing: 0.1 }, {}],
  ['branches', { headType: 'umbel', branches: 3, umbellets: 6 }, { headType: 'umbel', umbellets: 6 }],
  ['stemLeaves', { stemLeaves: 10 }, {}],
  ['leafTaper', { stemLeaves: 10, leafTaper: 0.1 }, { stemLeaves: 10 }],
  ['buds', { headType: 'cup', buds: 0.5 }, { headType: 'cup' }],
  ['seedHeads', { headType: 'bell', seedHeads: 0.4 }, { headType: 'bell' }],
  ['budNod', { headType: 'cup', buds: 0.5, budNod: 140 }, { headType: 'cup', buds: 0.5 }],
  ['blotch', { headType: 'cup', petalCount: 4, blotch: 0.3 }, { headType: 'cup', petalCount: 4 }],
  ['stamens', { headType: 'cup', stamens: 30 }, { headType: 'cup' }],
  ['fill', { headType: 'cup', petalCount: 30, whorls: 5, fill: 1 }, { headType: 'cup', petalCount: 30, whorls: 5 }],
  ['facing', { stems: 1, headType: 'daisy', headSize: 0.1, petalLength: 0.07, facing: 90 }, { stems: 1, headType: 'daisy', headSize: 0.1, petalLength: 0.07 }],
];
const DEFAULTS = { stemRadius: 0, bend: 0, spacing: 0, branches: 0, stemLeaves: 0, leafTaper: 0.6, buds: 0, seedHeads: 0, budNod: 0, blotch: 0, stamens: 0, fill: 0, facing: 0 };

describe.each(CASES)('flower field %s', (_name, on, off) => {
  it('is finite, deterministic, within the cap at each detail, and changes the plant', () => {
    for (const detail of [1, 0.4, 0.1]) {
      const r = { ...base(on, { petiole: 0.3 }), detail }, g = grow(r);
      for (const m of Object.values(g.parts)) if (m) for (const a of [m.positions, m.normals, m.wind, m.occlusion]) expect(a.every(Number.isFinite)).toBe(true);
      expect(bytes(grow(r))).toBe(bytes(g));
      expect(g.stats.triangles).toBeLessThanOrEqual(20000);
      expect(Object.values(g.parts).filter(Boolean).length).toBeLessThanOrEqual(3);
    }
    expect(bytes(grow(base(on)))).not.toBe(bytes(grow(base(off))));
  });
});

describe.each(['daisy', 'cup', 'bell', 'umbel'])('flower %s at the new fields\' defaults', (headType) => {
  it('is byte-identical to the recipe without them', () => {
    expect(bytes(grow(base({ headType, ...DEFAULTS })))).toBe(bytes(grow(base({ headType }))));
  });
});

// The budget's middle step: a clump too big for the full build keeps every petal with fewer segments (5 × 5 points,
// 32 triangles a petal) rather than dropping to the coarsest petals of 3 × 3 (8 triangles).
describe('flower budget middle step', () => {
  it('keeps a packed double clump\'s petals at 5 × 5 points within the cap', () => {
    const g = grow(base({ stems: 6, headType: 'cup', petalCount: 60, whorls: 8, fill: 1, petalLength: 0.06, petalWidth: 0.05, headSize: 0.02 }));
    expect(g.stats.triangles).toBeGreaterThan(6 * 60 * 32);
    expect(g.stats.triangles).toBeLessThanOrEqual(20000);
  });
  it('turns the clump by facing: a single head\'s centre swings round its foot', () => {
    const at = (facing: number) => grow(base({ stems: 1, headSize: 0.1, petalLength: 0.07, nod: 30, facing })).parts.petals!.positions;
    const cx = (p: Float32Array) => { let x = 0, z = 0; for (let i = 0; i < p.length; i += 3) { x += p[i]; z += p[i + 2]; } return [x, z]; };
    const [x0, z0] = cx(at(0)), [x1, z1] = cx(at(90));
    // (at 0 the head leans out along +x; turned 90 degrees it leans along +z)
    expect(x0).toBeGreaterThan(Math.abs(z0));
    expect(z1).toBeGreaterThan(Math.abs(x1));
  });
});
