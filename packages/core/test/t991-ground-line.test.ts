// T-991: a stood plant laid along lines (`stood[].line`): validated, deterministic, the same plant from whichever cell
// lays it, within its width of the wandering line, turned along it; the strand line's wrack uses it, and no other
// plant of a ground moves when a line plant is added.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cellSeed, lineCell, lineWander, standCell, stoodAreaDensity, validateGround, type GroundRecipe, type GroundStood } from '../src/ground';

const ROOT = join(__dirname, '../../..');
const read = (id: string) => JSON.parse(readFileSync(join(ROOT, 'grounds', id, 'ground.json'), 'utf8')) as GroundRecipe;
const base: GroundRecipe = { version: 1, id: 't', name: 'T', span: 4, seed: 5, floor: { litter: [], soil: '#806040' } };
const wrack: GroundStood = { id: 'tide-wrack', density: 2, line: { angle: 20, offset: 3, lines: 2, gap: 5, wander: 1.5, length: 25, width: 1, turn: 10 } };

describe('T-991 stood along lines', () => {
  it('validates the line', () => {
    expect(validateGround({ ...base, stood: [wrack] })).toEqual([]);
    expect(validateGround({ ...base, stood: [{ ...wrack, line: { width: -1 } }] }).join()).toContain('line.width');
    expect(validateGround({ ...base, stood: [{ ...wrack, line: { width: 1, lines: 9 } }] }).join()).toContain('line.lines');
    expect(validateGround({ ...base, stood: [{ ...wrack, line: { width: 1, every: 0.05 } }] }).join()).toContain('line.every');
    expect(validateGround({ ...base, stood: [{ ...wrack, line: 3 as never }] }).join()).toContain('line');
  });
  it('is deterministic and lays each plant in one cell only, within its width of the line', () => {
    const g = { ...base, stood: [wrack] };
    const a = standCell(g, 0, 0), b = standCell(g, 0, 0);
    expect(Buffer.from(a[0].positions.buffer).equals(Buffer.from(b[0].positions.buffer))).toBe(true);
    expect(Buffer.from(a[0].yaw.buffer).equals(Buffer.from(b[0].yaw.buffer))).toBe(true);
    // (a 32 m square laid as 4 x 4 cells of 8 m and as 2 x 2 cells of 16 m: the same plants)
    const small: number[][] = [];
    for (let i = -2; i < 2; i++) for (let j = -2; j < 2; j++) { const c = standCell(g, i, j)[0]; for (let k = 0; k < c.count; k++) small.push([c.positions[k * 3], c.positions[k * 3 + 2], c.yaw[k]]); }
    const bigList: number[][] = [];
    for (let i = -1; i < 1; i++) for (let j = -1; j < 1; j++) { const big = standCell(g, i, j, {}, 1, 16)[0]; for (let k = 0; k < big.count; k++) bigList.push([big.positions[k * 3], big.positions[k * 3 + 2], big.yaw[k]]); }
    const key = (p: number[]) => p.map((v) => v.toFixed(4)).join(',');
    expect(small.map(key).sort()).toEqual(bigList.map(key).sort());
    expect(small.length).toBeGreaterThan(60);
    // (each within half the width of a line's centre, and turned along it within the turn, end for end allowed)
    const ln = wrack.line!, a0 = (20 * Math.PI) / 180;
    for (const [x, z, yaw] of small) {
      const u = x * Math.cos(a0) + z * Math.sin(a0), v = -x * Math.sin(a0) + z * Math.cos(a0);
      const across = Math.min(...[0, 1].map((j) => Math.abs(v - (3 + j * 5) - lineWander(ln, cellSeed(5, 0, 1000 + j), u))));
      expect(across).toBeLessThan(0.5 + 1e-3);
      const diff = (((-yaw - a0) % Math.PI) + Math.PI) % Math.PI, off = Math.min(diff, Math.PI - diff);
      // (the turn, 10 degrees, and the steepest the wander may bend the line: atan(1.5 x (0.75 + 0.25 / 0.37) x 2 pi / 25))
      expect(off).toBeLessThan(((10 + 29) * Math.PI) / 180);
    }
  });
  it('wanders within its wander and holds density along the line', () => {
    for (let u = -100; u < 100; u += 0.7) expect(Math.abs(lineWander({ width: 1, wander: 2 }, 12345, u))).toBeLessThanOrEqual(2 + 1e-9);
    const st: GroundStood = { id: 'x', density: 3, line: { width: 0.2, every: 1 } };
    const c = lineCell(st, 0, 1, 0, 0, 20, () => 0, () => 1);
    // (20 lines across a 20 m cell, 3 a metre along each of 20 m: about 1,200)
    expect(c.count).toBeGreaterThan(1100);
    expect(c.count).toBeLessThan(1300);
    expect(stoodAreaDensity(st, 30)).toBeGreaterThanOrEqual(3);
    expect(stoodAreaDensity({ id: 'y', density: 0.4 }, 30)).toBe(0.4);
  });
  it('leaves every other stood plant where it was', () => {
    const g0: GroundRecipe = { ...base, stood: [{ id: 'a', density: 0.3 }, { id: 'b', density: 0.1, clump: 0.5 }] };
    const g1: GroundRecipe = { ...base, stood: [...g0.stood!, wrack] };
    const a = standCell(g0, 1, -2), b = standCell(g1, 1, -2);
    for (const k of [0, 1]) expect(Buffer.from(b[k].positions.buffer).equals(Buffer.from(a[k].positions.buffer))).toBe(true);
  });
  it('strand line lays its wrack along two lines; maize field is a valid ground', () => {
    const s = read('strand-line');
    expect(validateGround(s)).toEqual([]);
    expect(s.stood!.find((x) => x.id === 'tide-wrack')!.line?.lines).toBe(2);
    expect(validateGround(read('maize-field'))).toEqual([]);
  });
});
