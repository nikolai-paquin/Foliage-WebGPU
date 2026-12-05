// The tubular bell (tube, lip; blotch as its spots), the closed globe of a double (globe; blotch as its eye) and the
// finer seed clock: each is finite, deterministic, within the flower cap at every detail, changes the plant when set,
// leaves the four head types exactly as before at its default, and has the shape it is there for.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import type { PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const base = (structure: Record<string, unknown>): Recipe =>
  ({ version: 1, id: 't', name: 't', kind: 'flower', seed: 5, structure: { stems: 3, stemHeight: 0.9, ...structure }, foliage: {} }) as unknown as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).flatMap((m) => (m ? [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])] : [])).map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')).join('|');

const BELL = { headType: 'bell', petalCount: 5, petalLength: 0.045, headSize: 0.009, flowers: 30, spire: 0.5, buds: 0.3 };
const DOUBLE = { headType: 'cup', petalCount: 80, whorls: 1, fill: 1, petalLength: 0.05, petalWidth: 0.04, headSize: 0.015 };
const CASES: [string, Record<string, unknown>, Record<string, unknown>][] = [
  ['tube', { ...BELL, tube: 0.25 }, BELL],
  ['lip and spots', { ...BELL, tube: 0.25, lip: 0.6, blotch: 0.3 }, { ...BELL, tube: 0.25 }],
  ['tube as a funnel', { ...BELL, tube: 0.5, fill: 1, spire: 1 }, { ...BELL, fill: 1, spire: 1 }],
  ['globe', { ...DOUBLE, globe: 0.8 }, DOUBLE],
  ['globe with an eye', { ...DOUBLE, globe: 0.8, blotch: 0.1 }, { ...DOUBLE, globe: 0.8 }],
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

describe.each(['daisy', 'cup', 'bell', 'umbel'])('flower %s at tube, lip and globe 0', (headType) => {
  it('is byte-identical to the recipe without them', () => {
    expect(bytes(grow(base({ headType, tube: 0, lip: 0, globe: 0 })))).toBe(bytes(grow(base({ headType }))));
  });
});

/** The petals' box: [min y, max y, widest horizontal reach from the mean]. */
const box = (g: PlantGeometry) => {
  const p = g.parts.petals!.positions;
  let cx = 0, cz = 0, lo = Infinity, hi = -Infinity, far = 0;
  for (let i = 0; i < p.length; i += 3) { cx += p[i]; cz += p[i + 2]; lo = Math.min(lo, p[i + 1]); hi = Math.max(hi, p[i + 1]); }
  cx /= p.length / 3; cz /= p.length / 3;
  for (let i = 0; i < p.length; i += 3) far = Math.max(far, Math.hypot(p[i] - cx, p[i + 2] - cz));
  return [lo, hi, far];
};

describe('a tubular bell', () => {
  it('is a closed tube: its bells weigh more petal triangles than the open ring of tepals, and the spike stays one-sided', () => {
    const tubeG = grow(base({ ...BELL, stems: 1, tube: 0.25, bend: 0 })), ring = grow(base({ ...BELL, stems: 1, bend: 0 }));
    expect(tubeG.parts.petals!.indices.length).toBeGreaterThan(ring.parts.petals!.indices.length);
    // (secund: the bells' centre lies off to one side of the stem's foot)
    const p = tubeG.parts.petals!.positions;
    let cx = 0, cz = 0;
    for (let i = 0; i < p.length; i += 3) { cx += p[i]; cz += p[i + 2]; }
    expect(Math.hypot(cx, cz) / (p.length / 3)).toBeGreaterThan(0.01);
  });
});

describe('a closed globe', () => {
  it('is narrower and no lower than the open double: the rim curves up and in', () => {
    const open = box(grow(base({ ...DOUBLE, stems: 1, bend: 0 }))), globe = box(grow(base({ ...DOUBLE, stems: 1, bend: 0, globe: 1 })));
    expect(globe[2]).toBeLessThan(open[2]);
    expect(globe[0]).toBeGreaterThanOrEqual(open[0] - 1e-6);
  });
});
