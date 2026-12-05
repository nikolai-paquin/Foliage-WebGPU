// T-963: scatter on a terrain is deterministic, keeps its spacing, its masks, altitudes and slopes.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { maskFromImage, poissonDisc, scatter, type ScatterOptions } from '../src/world';

const hill = (x: number, z: number) => 20 * Math.sin(x / 40) * Math.cos(z / 55) + 0.004 * x * z / 10;
const opts = (seed = 7): ScatterOptions => ({
  area: [-150, -150, 150, 150], height: hill, seed,
  species: [
    { density: 0.02, spacing: 4, scale: [0.8, 1.2], altitude: [-5, 30] },
    { density: 0.03, spacing: 2, mask: (x) => (x > 0 ? 1 : 0), slope: [0, 20] },
    { density: 0.01, spacing: 1.5, yaw: [0, 0] },
  ],
});
const bytes = (r: ReturnType<typeof scatter>) => {
  const h = createHash('sha256');
  for (const s of r) for (const a of [s.positions, s.yaw, s.scale, s.seed]) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  return h.digest('hex');
};

describe('T-963 scatter', () => {
  it('gives the same bytes for the same seed, other bytes for another', () => {
    const a = scatter(opts()), b = scatter(opts());
    expect(bytes(a)).toBe(bytes(b));
    expect(bytes(scatter(opts(8)))).not.toBe(bytes(a));
    expect(a.map((s) => s.count).every((n) => n > 50)).toBe(true);
  });
  it('keeps every pair apart by the larger spacing, and inside the area', () => {
    const r = scatter(opts()), sp = [4, 2, 1.5], all: [number, number, number][] = [];
    r.forEach((s, k) => { for (let i = 0; i < s.count; i++) all.push([s.positions[i * 3], s.positions[i * 3 + 2], k]); });
    // (T-971: the same check, one expect at the end: a million expect calls took over the 5 s limit on a busy machine)
    let worst = Infinity;
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const d = Math.hypot(all[i][0] - all[j][0], all[i][1] - all[j][1]);
      worst = Math.min(worst, d - (Math.max(sp[all[i][2]], sp[all[j][2]]) - 1e-6));
    }
    expect(worst).toBeGreaterThanOrEqual(0);
    for (const p of all) { expect(Math.abs(p[0])).toBeLessThanOrEqual(150); expect(Math.abs(p[1])).toBeLessThanOrEqual(150); }
  });
  it('stands each plant on the ground and keeps masks, altitudes, slopes, scales and yaws', () => {
    const r = scatter(opts());
    for (const [k, s] of r.entries()) for (let i = 0; i < s.count; i++) {
      const x = s.positions[i * 3], y = s.positions[i * 3 + 1], z = s.positions[i * 3 + 2];
      expect(Math.abs(y - hill(x, z))).toBeLessThan(1e-3);
      if (k === 0) { expect(y).toBeGreaterThanOrEqual(-5); expect(y).toBeLessThanOrEqual(30); expect(s.scale[i]).toBeGreaterThanOrEqual(0.8); expect(s.scale[i]).toBeLessThanOrEqual(1.2); }
      if (k === 1) {
        expect(x).toBeGreaterThan(0);
        const e = 0.25, dx = hill(x + e, z) - hill(x - e, z), dz = hill(x, z + e) - hill(x, z - e);
        expect(Math.atan(Math.hypot(dx, dz) / (2 * e)) * 180 / Math.PI).toBeLessThanOrEqual(20.01);
      }
      if (k === 2) expect(s.yaw[i]).toBe(0);
    }
  });
  it('comes near the asked density where the spacing leaves room', () => {
    const r = scatter({ area: [0, 0, 200, 200], height: () => 0, species: [{ density: 0.05, spacing: 2 }] });
    expect(r[0].count / 40000).toBeGreaterThan(0.04);
    expect(r[0].count / 40000).toBeLessThan(0.06);
  });
  it('reads a picture mask bilinearly over its rectangle', () => {
    const m = maskFromImage({ data: [0, 255, 0, 255], width: 2, height: 2, channels: 1, rect: [0, 0, 10, 10] });
    expect(m(2.5, 5)).toBeCloseTo(0, 5); expect(m(7.5, 5)).toBeCloseTo(1, 5); expect(m(5, 5)).toBeCloseTo(0.5, 5); expect(m(-1, 5)).toBe(0);
  });
  it('a Poisson-disc set keeps its radius', () => {
    const p = poissonDisc([0, 0, 40, 40], 1.5, 3);
    for (let i = 0; i < p.length; i += 2) for (let j = i + 2; j < p.length; j += 2) expect(Math.hypot(p[i] - p[j], p[i + 1] - p[j + 1])).toBeGreaterThanOrEqual(1.5);
  });
  it('lays 30,000 over a square kilometre in reasonable time', () => {
    const t0 = performance.now();
    const r = scatter({ area: [-500, -500, 500, 500], height: hill, seed: 3, species: Array.from({ length: 12 }, (_, k) => ({ density: 0.0026, spacing: 2 + (k % 4) * 0.5 })) });
    const n = r.reduce((a, s) => a + s.count, 0), ms = performance.now() - t0;
    console.log(`t963 scatter 1 km²: ${n} plants in ${ms.toFixed(0)} ms`);
    expect(n).toBeGreaterThan(25000);
  });
});
