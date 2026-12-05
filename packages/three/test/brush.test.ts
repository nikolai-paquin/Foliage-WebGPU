import { describe, expect, it } from 'vitest';
import { BRUSH_LIFE, BRUSH_POINTS, brushStrength, clearTrail, createTrail, leaveTrail, packTrail, stepTrail, touchTrail } from '../src/brush';

const out = () => new Float32Array(BRUSH_POINTS * 4);
const strengths = (o: Float32Array) => Array.from({ length: BRUSH_POINTS }, (_, k) => o[k * 4 + 3]);

describe('brush trail', () => {
  it('holds the point under the pointer at full strength while it hovers', () => {
    const t = createTrail(), o = out();
    expect(packTrail(t, o)).toBe(false);
    touchTrail(t, 0, 0, 0, 0.1);
    for (let i = 0; i < 100; i++) stepTrail(t, 0.05);
    expect(packTrail(t, o)).toBe(true);
    expect(strengths(o).filter((s) => s === 1)).toHaveLength(1);
  });

  it('follows the pointer within the spacing, leaves a point behind beyond it', () => {
    const t = createTrail(), o = out();
    touchTrail(t, 0, 0, 0, 0.1);
    touchTrail(t, 0.05, 0, 0, 0.1);
    packTrail(t, o);
    expect(strengths(o).filter((s) => s !== 0)).toHaveLength(1);
    expect(o[t.live * 4]).toBeCloseTo(0.05);
    touchTrail(t, 0.2, 0, 0, 0.1);
    packTrail(t, o);
    expect(strengths(o).filter((s) => s !== 0)).toHaveLength(2);
  });

  it('lets go, swings a little past rest, and is gone after its life', () => {
    expect(brushStrength(0)).toBeCloseTo(1, 6);
    const curve = Array.from({ length: 200 }, (_, i) => brushStrength((i / 200) * BRUSH_LIFE));
    expect(Math.min(...curve)).toBeLessThan(-0.02); // (the swing back)
    expect(Math.min(...curve)).toBeGreaterThan(-0.4);
    expect(Math.max(...curve.map(Math.abs))).toBeLessThanOrEqual(1);
    expect(brushStrength(BRUSH_LIFE)).toBe(0);
    expect(brushStrength(Infinity)).toBe(0);
    const t = createTrail(), o = out();
    touchTrail(t, 0, 0, 0, 0.1);
    leaveTrail(t);
    stepTrail(t, BRUSH_LIFE / 2);
    expect(packTrail(t, o)).toBe(true);
    stepTrail(t, BRUSH_LIFE);
    expect(packTrail(t, o)).toBe(false);
  });

  it('reuses the oldest point when full, never the held one, and clears', () => {
    const t = createTrail(), o = out();
    for (let i = 0; i < BRUSH_POINTS * 3; i++) { touchTrail(t, i, 0, 0, 0.5); stepTrail(t, 0.01); }
    packTrail(t, o);
    expect(o[t.live * 4]).toBe(BRUSH_POINTS * 3 - 1);
    // (the points kept are the most recent ones)
    const xs = Array.from({ length: BRUSH_POINTS }, (_, k) => o[k * 4]).sort((a, b) => a - b);
    expect(xs[0]).toBe(BRUSH_POINTS * 2);
    clearTrail(t);
    expect(packTrail(t, o)).toBe(false);
  });

  it('is deterministic for the same moves and steps', () => {
    const run = () => {
      const t = createTrail(), o = out();
      for (let i = 0; i < 40; i++) { touchTrail(t, Math.sin(i) * 0.3, 0, i * 0.02, 0.05); stepTrail(t, 1 / 60); }
      packTrail(t, o);
      return Array.from(o);
    };
    expect(run()).toEqual(run());
  });
});
