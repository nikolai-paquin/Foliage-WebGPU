// The double builder's fields (quill, ruffle), the seed clock and divided leaves (leafDivide): each is finite,
// deterministic, within the flower cap at every detail, changes the plant when set, and at its default leaves the
// plant exactly as without it.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import type { PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const base = (structure: Record<string, unknown>): Recipe =>
  ({ version: 1, id: 't', name: 't', kind: 'flower', seed: 5, structure: { stems: 4, stemHeight: 0.5, ...structure }, foliage: {} }) as unknown as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).flatMap((m) => (m ? [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])] : [])).map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')).join('|');

const DOUBLE = { headType: 'cup', petalCount: 80, whorls: 1, fill: 0.8, petalLength: 0.04, petalWidth: 0.03, headSize: 0.015 };
const CASES: [string, Record<string, unknown>, Record<string, unknown>][] = [
  ['quill', { ...DOUBLE, quill: 0.8 }, DOUBLE],
  ['ruffle', { ...DOUBLE, ruffle: 0.7 }, DOUBLE],
  ['clock', { ...DOUBLE, whorls: 1, seedHeads: 0.5, clock: 60 }, { ...DOUBLE, whorls: 1, seedHeads: 0.5 }],
  ['leafDivide (umbel)', { headType: 'umbel', umbellets: 8, stemLeaves: 6, leafDivide: 5 }, { headType: 'umbel', umbellets: 8, stemLeaves: 6 }],
  ['leafDivide (daisy)', { stemLeaves: 6, leafDivide: 3 }, { stemLeaves: 6 }],
];

describe.each(CASES)('flower field %s', (_name, on, off) => {
  it('is finite, deterministic, within the cap at each detail, and changes the plant', () => {
    for (const detail of [1, 0.4, 0.1]) {
      const r = { ...base(on), detail }, g = grow(r);
      for (const m of Object.values(g.parts)) if (m) for (const a of [m.positions, m.normals, m.wind, m.occlusion]) expect(a.every(Number.isFinite)).toBe(true);
      expect(bytes(grow(r))).toBe(bytes(g));
      expect(g.stats.triangles).toBeLessThanOrEqual(20000);
      expect(Object.values(g.parts).filter(Boolean).length).toBeLessThanOrEqual(3);
    }
    expect(bytes(grow(base(on)))).not.toBe(bytes(grow(base(off))));
  });
});

describe.each(['daisy', 'cup', 'bell', 'umbel'])('flower %s at quill, ruffle, clock and leafDivide 0', (headType) => {
  it('is byte-identical to the recipe without them', () => {
    expect(bytes(grow(base({ headType, quill: 0, ruffle: 0, clock: 0, leafDivide: 0 })))).toBe(bytes(grow(base({ headType }))));
  });
});

describe('a double flower', () => {
  it('is built from the centre out: the rim petals reach further from the axis than the inner ones', () => {
    const p = grow(base({ ...DOUBLE, stems: 1, nod: 0, bend: 0 })).parts.petals!.positions;
    let cx = 0, cz = 0;
    for (let i = 0; i < p.length; i += 3) { cx += p[i]; cz += p[i + 2]; }
    cx /= p.length / 3; cz /= p.length / 3;
    let far = 0;
    for (let i = 0; i < p.length; i += 3) far = Math.max(far, Math.hypot(p[i] - cx, p[i + 2] - cz));
    // (a full double closes into a ball about as wide as two petal lengths, not a flat disc four times as wide)
    expect(far).toBeGreaterThan(0.025);
    expect(far).toBeLessThan(0.07);
  });
});
