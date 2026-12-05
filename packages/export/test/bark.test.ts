import { describe, expect, it } from 'vitest';
import { BARK_TYPES } from '../../three/src/bark';
import { barkSample, paintBark } from '../src/bark';

describe('baked bark tile', () => {
  it('bakes every kind the same way twice, and the tile wraps', () => {
    for (const type of BARK_TYPES) {
      const a = paintBark({ size: 32, seed: 5, colour: '#5b4636', rough: 0.7, type, lichen: 0.3 });
      const b = paintBark({ size: 32, seed: 5, colour: '#5b4636', rough: 0.7, type, lichen: 0.3 });
      expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
      expect(a.colour.length).toBe(32 * 64 * 4);
      // (seamless: the step across the wrap is no larger than the largest step inside the tile, both ways)
      const g = (x: number, y: number) => a.colour[(y * 32 + x) * 4 + 1];
      let inside = 0, across = 0, insideY = 0, acrossY = 0;
      for (let y = 0; y < 64; y++) { for (let x = 0; x < 31; x++) inside = Math.max(inside, Math.abs(g(x + 1, y) - g(x, y))); across = Math.max(across, Math.abs(g(0, y) - g(31, y))); }
      for (let x = 0; x < 32; x++) { for (let y = 0; y < 63; y++) insideY = Math.max(insideY, Math.abs(g(x, y + 1) - g(x, y))); acrossY = Math.max(acrossY, Math.abs(g(x, 0) - g(x, 63))); }
      // (charred, T-936: without its ash flecks its largest inside step is no longer above every step at the round
      // seam (106 against 109 at this seed), so it is proved exactly instead, below)
      if (type !== 'charred') expect(across).toBeLessThanOrEqual(inside);
      expect(acrossY).toBeLessThanOrEqual(insideY);
    }
    // (charred and a birch log's papery: the tile's height and colour the same at both ends, round and along)
    for (const [type, log] of [['charred', 0], ['papery', 0.4], ['papery', 0.15]] as const) {
      for (let k = 0; k <= 40; k++) {
        const [h0, c0] = barkSample(type, 0, k / 20, 5, 0.7, '#5b4636', log), [h1, c1] = barkSample(type, 1, k / 20, 5, 0.7, '#5b4636', log);
        const [v0, d0] = barkSample(type, k / 40, 0, 5, 0.7, '#5b4636', log), [v1, d1] = barkSample(type, k / 40, 2, 5, 0.7, '#5b4636', log);
        expect(Math.abs(h0 - h1) + Math.abs(v0 - v1) + Math.abs(c0[1] - c1[1]) + Math.abs(d0[1] - d1[1])).toBeLessThan(1e-9);
      }
    }
    const f = paintBark({ size: 16, seed: 1, colour: '#5b4636', rough: 0.6, type: 'furrowed' }).colour;
    const p = paintBark({ size: 16, seed: 1, colour: '#5b4636', rough: 0.6, type: 'papery' }).colour;
    expect(Buffer.from(f).equals(Buffer.from(p))).toBe(false);
  });
});

// (measured: 0.060 with the levels before T-879, 0.122 after)
const SLOPE = 0.09;
describe('baked patchy bark (T-879)', () => {
  it('has walls: the normal map\'s mean slope is that of flakes centimetres deep, not a print', () => {
    const p = paintBark({ size: 64, seed: 3, colour: '#7c7a62', rough: 0.5, type: 'patchy' });
    let s = 0;
    for (let i = 0; i < p.normal.length; i += 4) {
      const nx = p.normal[i] / 127.5 - 1, ny = p.normal[i + 1] / 127.5 - 1, nz = p.normal[i + 2] / 127.5 - 1;
      s += Math.hypot(nx, ny) / Math.max(nz, 1e-3);
    }
    expect(s / (p.normal.length / 4)).toBeGreaterThan(SLOPE);
  });
});
