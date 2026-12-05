import { describe, expect, it } from 'vitest';
import { createRandom } from '../src/random';

const draw = (seed: number, n = 64, path = '') => { const r = createRandom(seed, path); return Array.from({ length: n }, () => r.next()); };

describe('random', () => {
  it('gives the same numbers for the same seed', () => {
    expect(draw(42)).toEqual(draw(42));
  });

  it('gives different numbers for nearby seeds', () => {
    const a = draw(1), b = draw(2);
    expect(a.filter((x, i) => x === b[i]).length).toBe(0);
  });

  it('keeps float() in [0, 1) and spreads it evenly', () => {
    const r = createRandom(7);
    const bins = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) {
      const x = r.float();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      bins[Math.floor(x * 10)]++;
    }
    for (const b of bins) expect(Math.abs(b - 2000)).toBeLessThan(200);
  });

  it('keeps int() within both ends, reaching each', () => {
    const r = createRandom(3), seen = new Set<number>();
    for (let i = 0; i < 2000; i++) { const x = r.int(2, 5); expect(x).toBeGreaterThanOrEqual(2); expect(x).toBeLessThanOrEqual(5); seen.add(x); }
    expect([...seen].sort()).toEqual([2, 3, 4, 5]);
  });

  it('gives a gaussian with about the right mean and spread', () => {
    const r = createRandom(11), xs = Array.from({ length: 20000 }, () => r.gaussian(5, 2));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
    expect(Math.abs(mean - 5)).toBeLessThan(0.06);
    expect(Math.abs(sd - 2)).toBeLessThan(0.06);
  });

  it('pick() returns members and throws on an empty list', () => {
    const r = createRandom(1);
    for (let i = 0; i < 50; i++) expect(['a', 'b', 'c']).toContain(r.pick(['a', 'b', 'c']));
    expect(() => r.pick([])).toThrow();
  });

  it('forks do not depend on how much the parent has drawn', () => {
    const a = createRandom(9), b = createRandom(9);
    for (let i = 0; i < 100; i++) b.next();
    const fa = a.fork('leaves'), fb = b.fork('leaves');
    expect(Array.from({ length: 16 }, () => fa.next())).toEqual(Array.from({ length: 16 }, () => fb.next()));
  });

  it('forks with different labels, or from different seeds, differ', () => {
    const r = createRandom(9);
    const x = r.fork('a'), y = r.fork('b'), z = createRandom(10).fork('a');
    const xs = Array.from({ length: 16 }, () => x.next());
    expect(xs).not.toEqual(Array.from({ length: 16 }, () => y.next()));
    expect(xs).not.toEqual(Array.from({ length: 16 }, () => z.next()));
    expect(xs).not.toEqual(draw(9, 16));
  });

  it('nested forks follow their path', () => {
    expect(draw(5, 8, '/a/b')).toEqual((() => { const f = createRandom(5).fork('a').fork('b'); return Array.from({ length: 8 }, () => f.next()); })());
  });
});
