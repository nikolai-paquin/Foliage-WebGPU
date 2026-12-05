// T-971: scatter's count mode meets the asked count within 1% by one factor on density and spacing, deterministically,
// and leaves the default (densities as ceilings) as it was.
import { describe, expect, it } from 'vitest';
import { scatter, scatterCount, type ScatterOptions } from '../src/world';

const hill = (x: number, z: number) => 20 * Math.sin(x / 40) * Math.cos(z / 55);
const opts = (count?: number): ScatterOptions => ({
  area: [-150, -150, 150, 150], height: hill, seed: 3, ...(count !== undefined ? { count } : {}),
  species: [
    { density: 0.02, spacing: 4, scale: [0.8, 1.2] },
    { density: 0.03, spacing: 2, mask: (x) => (x > 0 ? 1 : 0.2), slope: [0, 25] },
  ],
});
const total = (r: ReturnType<typeof scatter>) => r.reduce((a, s) => a + s.count, 0);

describe('T-971 scatter to a count', () => {
  it('meets 500, 3,000 and 6,000 within 1%', () => {
    for (const n of [500, 3000, 6000]) {
      const got = total(scatter(opts(n)));
      expect(Math.abs(got - n) / n).toBeLessThanOrEqual(0.01);
    }
  }, 60000);
  it('is deterministic and the default is unchanged', () => {
    const a = scatterCount(opts(2500)), b = scatterCount(opts(2500));
    expect(a.factor).toBe(b.factor);
    expect(Array.from(a.result[0].positions)).toEqual(Array.from(b.result[0].positions));
    expect(a.tries).toBeLessThanOrEqual(24);
    const plain = scatter(opts()), again = scatter(opts());
    expect(total(plain)).toBe(total(again));
    expect(scatter({ ...opts(), count: undefined }).map((s) => s.count)).toEqual(plain.map((s) => s.count));
  }, 60000);
  it('returns the most it can when the land cannot hold the count', () => {
    const r = scatterCount({ ...opts(1e5), area: [0, 0, 30, 30], species: [{ density: 0.01, spacing: 3, mask: (x) => (x > 25 ? 1 : 0) }] });
    expect(total(r.result)).toBeGreaterThan(0);
    expect(total(r.result)).toBeLessThan(1e5);
  }, 60000);
});
