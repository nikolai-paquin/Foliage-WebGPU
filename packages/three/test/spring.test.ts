import { describe, expect, it } from 'vitest';
import { createSpring, kick, setTarget, springAtRest, stepSpring, SPRING_STEP } from '../src/spring';

const run = (dt: number, seconds: number, setup: (s: ReturnType<typeof createSpring>) => void) => {
  const s = createSpring(0.5);
  setup(s);
  let peak = 0;
  for (let i = 0, n = Math.round(seconds / dt); i < n; i++) { stepSpring(s, dt); peak = Math.max(peak, Math.hypot(s.x, s.z)); }
  return { s, peak };
};

describe('spring', () => {
  it('settles on its target, overshooting a little on the way', () => {
    const { s, peak } = run(1 / 60, 4, (s) => setTarget(s, 0.2, 0));
    expect(s.x).toBeCloseTo(0.2, 3);
    expect(springAtRest(s)).toBe(true);
    expect(peak).toBeGreaterThan(0.2 * 1.05);
    expect(peak).toBeLessThan(0.2 * 1.6);
  });

  it('springs back to 0 when let go, and from a kick', () => {
    const { s } = run(1 / 60, 5, (s) => { s.x = 0.3; kick(s, 0, 1); });
    expect(Math.hypot(s.x, s.z)).toBeLessThan(1e-3);
  });

  it('stays stable and bounded at big frame times', () => {
    for (const dt of [0.1, 0.25, 0.5, 2]) {
      const { s, peak } = run(dt, 20, (s) => { setTarget(s, 0.3, -0.2); kick(s, 5, 5); });
      expect(Number.isFinite(s.x) && Number.isFinite(s.z)).toBe(true);
      expect(peak).toBeLessThanOrEqual(0.45 + 1e-9);
      expect(s.x).toBeCloseTo(0.3, 2);
    }
  });

  it('is deterministic and frame-rate independent at its fixed step', () => {
    const a = run(SPRING_STEP * 2, 1, (s) => setTarget(s, 0.1, 0.1)).s;
    const b = run(SPRING_STEP * 2, 1, (s) => setTarget(s, 0.1, 0.1)).s;
    expect([a.x, a.z, a.vx, a.vz]).toEqual([b.x, b.z, b.vx, b.vz]);
    const c = run(SPRING_STEP * 4, 1, (s) => setTarget(s, 0.1, 0.1)).s;
    expect(c.x).toBeCloseTo(a.x, 6);
  });
});
