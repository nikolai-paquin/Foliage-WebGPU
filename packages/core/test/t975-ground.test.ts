// T-975: the floor's paint and relief (pure, deterministic, tiling with the square) and the recipe's new fields.
import { describe, expect, it } from 'vitest';
import { floorRelief, paintFloor, validateGround, type GroundRecipe } from '../src/ground';

const base: GroundRecipe = {
  version: 1, id: 't', name: 'T', span: 4, seed: 5, group: 'Shore',
  floor: {
    litter: [], soil: '#c0a880', bare: 1, macro: 0.2, tone: { saturation: 0.6, gain: 1.1 },
    paint: [{ colours: ['#3d5a22', '#56702c'], share: 0.3, scale: 1, height: 0.02 }, { colours: ['#ffffff'], share: 0.2, scale: 1.5, dot: 0.03 }],
    relief: { bumps: 0.01, bumpScale: 0.1, ripples: { length: 0.1, height: 0.006, angle: 15, wander: 0.5 } },
  },
  stood: [{ id: 'buttercup', density: 1, far: 'fleck' }],
};
const pixels = (S: number) => ({ colour: new Uint8Array(S * S * 4).fill(128), height: new Float32Array(S * S), rough: new Float32Array(S * S).fill(0.9) });

describe('T-975 floor paint and relief', () => {
  it('the new fields validate, and bad ones are named', () => {
    expect(validateGround(base)).toEqual([]);
    expect(validateGround({ ...base, floor: { ...base.floor, paint: [{ colours: ['red'], share: 2 }] } })).toEqual(expect.arrayContaining(['floor.paint[0].colours[0]: a colour #rrggbb', 'floor.paint[0].share: a number in 0..1']));
    expect(validateGround({ ...base, floor: { ...base.floor, relief: { ripples: { length: 5, height: 0.01 } } } })).toContain('floor.relief.ripples.length: a number in 0.03..2');
    expect(validateGround({ ...base, stood: [{ id: 'x', density: 1, far: 'sprite' as 'fleck' }] })).toContain('stood[0].far: fleck or none');
  });
  it('is deterministic: the same recipe gives the same bytes', () => {
    const a = pixels(128), b = pixels(128);
    paintFloor(base, 128, a); paintFloor(base, 128, b);
    expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
    expect(Buffer.from(floorRelief(base, 128)!.buffer).equals(Buffer.from(floorRelief(base, 128)!.buffer))).toBe(true);
  });
  it('covers about its share and stays within its bounds', () => {
    const one = { ...base, floor: { ...base.floor, paint: [base.floor.paint![0]] } }, px = pixels(256);
    const share = paintFloor(one, 256, px);
    expect(share).toBeGreaterThan(0.22); expect(share).toBeLessThan(0.38);
    expect(Math.max(...px.height)).toBeLessThanOrEqual(0.02 * 1.5 + 1e-6);
    const r = floorRelief(base, 256)!;
    expect(Math.max(...r)).toBeLessThan(0.01 + 0.006 * 1.6);
    expect(Math.min(...r)).toBeGreaterThan(-0.011);
  });
  it('the relief tiles: the step across the wrap is like the steps inside', () => {
    const S = 256, r = floorRelief(base, S)!;
    let seam = 0, inside = 0;
    for (let j = 0; j < S; j++) { seam += Math.abs(r[j * S + S - 1] - r[j * S]); inside += Math.abs(r[j * S + 101] - r[j * S + 100]); }
    expect(seam / inside).toBeLessThan(2.5);
  });
});
