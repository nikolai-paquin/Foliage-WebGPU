// T-1001: the floor's pieces on a Poisson-disc set over the square as a torus, thinned by a two-scale mask, each litter
// in Thomas clumps, stones in clumps, every piece with a tone its wrapped copies share; floor.edge and floor.clump.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { floorLayout, poissonTorus, thomasField, validateGround, type GroundRecipe } from '../src/ground';
import { createRandom } from '../src/random';

const ROOT = join(__dirname, '../../..');
const ground = (id: string) => JSON.parse(readFileSync(join(ROOT, 'grounds', id, 'ground.json'), 'utf8')) as GroundRecipe;
const inSquare = (g: GroundRecipe) => floorLayout(g, () => 0.3).filter((p) => p.x >= 0 && p.x < g.span && p.z >= 0 && p.z < g.span);

describe('the Poisson-disc places (T-1001)', () => {
  it('keep no two nearer than r, measured round the wrap, and fill the square', () => {
    const span = 4, r = 0.2, p = poissonTorus(createRandom(5, 'x'), span, r);
    const n = p.length / 2;
    let least = Infinity;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
      let dx = Math.abs(p[a * 2] - p[b * 2]), dz = Math.abs(p[a * 2 + 1] - p[b * 2 + 1]);
      dx = Math.min(dx, span - dx); dz = Math.min(dz, span - dz);
      least = Math.min(least, Math.hypot(dx, dz));
    }
    expect(least).toBeGreaterThanOrEqual(r);
    // (a maximal Poisson-disc set holds about 0.6 to 0.75 places an r squared)
    expect(n * r * r / (span * span)).toBeGreaterThan(0.55);
    expect(Array.from(poissonTorus(createRandom(5, 'x'), span, r))).toEqual(Array.from(p));
  });

  it('the Thomas intensity averages about 1 and is high in a clump, low between', () => {
    const f = thomasField(createRandom(9, 'y'), 8, 6, 0.4), v: number[] = [];
    for (let j = 0; j < 80; j++) for (let i = 0; i < 80; i++) v.push(f(i / 10, j / 10));
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    expect(mean).toBeGreaterThan(0.85); expect(mean).toBeLessThan(1.15);
    expect(Math.max(...v)).toBeGreaterThan(5); expect(v.filter((x) => x < 0.05).length / v.length).toBeGreaterThan(0.4);
  });
});

describe('the floor layout (T-1001)', () => {
  it('is the same every time, and a piece and its wrapped copies share their tone', () => {
    const g = ground('cottage-garden'), a = floorLayout(g, () => 0.3);
    expect(JSON.stringify(a)).toBe(JSON.stringify(floorLayout(g, () => 0.3)));
    const span = g.span, tone = new Map<string, number>();
    for (const p of a) {
      const k = `${p.kind}${p.index}:${(((p.x % span) + span) % span).toFixed(4)}:${(((p.z % span) + span) % span).toFixed(4)}`;
      if (tone.has(k)) expect(tone.get(k)).toBe(p.tone); else tone.set(k, p.tone!);
      expect(Math.abs(p.tone!)).toBeLessThanOrEqual(1);
    }
  });

  it('lays a minor litter in clumps: its nearest neighbour of the same litter much nearer than at random', () => {
    // (Clark and Evans' ratio, "Distance to nearest neighbor as a measure of spatial relationships in populations",
    // Ecology 1954: the mean nearest-neighbour distance over 0.5 / sqrt(density); 1 at random, under 1 clumped)
    const g = ground('conifer-forest'), span = g.span, ratio = (clump: number) => {
      const m = inSquare({ ...g, floor: { ...g.floor, clump } }).filter((p) => p.kind === 'litter' && p.index === 2);
      let s = 0;
      for (const p of m) {
        let best = Infinity;
        for (const q of m) if (q !== p) { let dx = Math.abs(p.x - q.x), dz = Math.abs(p.z - q.z); dx = Math.min(dx, span - dx); dz = Math.min(dz, span - dz); best = Math.min(best, Math.hypot(dx, dz)); }
        s += best;
      }
      return s / m.length / (0.5 / Math.sqrt(m.length / (span * span)));
    };
    expect(ratio(1)).toBeLessThan(0.75);
    expect(ratio(1)).toBeLessThan(ratio(0));
  });

  it('gathers stones into clumps', () => {
    const g = ground('river-bank'), span = g.span, s = inSquare(g).filter((p) => p.kind === 'stone'), n = 8, c = new Array(n * n).fill(0);
    for (const p of s) c[Math.floor((p.z / span) * n) * n + Math.floor((p.x / span) * n)]++;
    const mean = s.length / (n * n), vr = c.reduce((a, x) => a + (x - mean) ** 2, 0) / (n * n) / mean;
    // (variance over mean of counts in cells: 1 for stones thrown at random, well above for clumps)
    expect(vr).toBeGreaterThan(3);
  });

  it('floor.edge and floor.clump validate in 0..1 and are optional', () => {
    const g = ground('moor');
    expect(validateGround(g)).toEqual([]);
    expect(validateGround({ ...g, floor: { ...g.floor, edge: 0.3, clump: 1 } })).toEqual([]);
    expect(validateGround({ ...g, floor: { ...g.floor, edge: 2 } }).join()).toContain('floor.edge');
    expect(validateGround({ ...g, floor: { ...g.floor, clump: -1 } }).join()).toContain('floor.clump');
  });
});
