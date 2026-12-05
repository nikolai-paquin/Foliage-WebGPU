// T-960: the detailed file's leaf colours and papery bark. A season's colours scaled down together (not clamped
// channel by channel), a scanned leaf pack tinted as the studio tints it, and the papery tile laid with the trunk's
// cells round.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '@foliage/core';
import { bakeColours, leafPackTint, linear } from '../src/colour';
import { liteLeafColours } from '../src/lite';
import { paintBark } from '../src/bark';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const pack = (name: string) => new Uint8Array(readFileSync(new URL(`../../../assets/leaf/${name}/glb-color.png`, import.meta.url)));

describe('T-960 detailed colours', () => {
  it('tints a dark-leaved oak on the bright oak scan down, as the studio does', async () => {
    const t = await leafPackTint(pack('oak'), load('tree/ancient-oak').surface.leaf);
    expect(t).not.toBeNull();
    // (the recipe's leaf is darker than the scan in every channel: the studio draws the scan at under half)
    for (const k of t!) { expect(k).toBeGreaterThanOrEqual(0.3); expect(k).toBeLessThan(0.6); }
    expect(await leafPackTint(new Uint8Array([1, 2, 3]), '#4f7a32')).toBeNull();
  });

  it('keeps a golden leaf gold where its colour is over what COLOR_0 holds', () => {
    const r = load('tree/golden-aspen'), m = grow({ ...r, detail: 0.2 }).parts.leaves!;
    const grey = linear('#d8d8d8', '#d8d8d8')[0], c = bakeColours(r, 'leaves', m, 'leaf', grey);
    let over = 0;
    for (let i = 0; i < c.length; i += 3) {
      const top = Math.max(c[i], c[i + 1], c[i + 2]);
      expect(top).toBeLessThanOrEqual(1);
      if (top > 0.999) over++;
    }
    expect(over).toBeGreaterThan(0);
    // (the leaves with no season and no pack: the same colours as before the change, unscaled)
    const plain = load('tree/oak'), pm = grow({ ...plain, detail: 0.2 }).parts.leaves!;
    expect(Array.from(bakeColours(plain, 'leaves', pm, 'leaf', null))).toEqual(Array.from(bakeColours(plain, 'leaves', pm, 'leaf', null, false, null)));
  });

  it('the near colours with no tint are as they were', () => {
    const r = load('tree/oak'), m = grow({ ...r, detail: 0.2 }).parts.leaves!;
    expect(Array.from(liteLeafColours(r, m, null))).toEqual(Array.from(liteLeafColours(r, m, null, null)));
    const half = liteLeafColours(r, m, null, [0.5, 0.5, 0.5]), full = liteLeafColours(r, m, null);
    let less = 0;
    for (let i = 0; i < half.length; i++) if (half[i] <= full[i] + 1e-7) less++;
    expect(less).toBe(half.length);
  });

  it('lays a papery tile with more cells round when asked, seamless, the same twice; other kinds ignore it', () => {
    const o = { size: 32, seed: 7, colour: '#e8e4da', rough: 0.4, type: 'papery' };
    const a = paintBark({ ...o, round: 4 }), b = paintBark({ ...o, round: 4 }), one = paintBark(o);
    expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
    expect(Buffer.from(a.colour).equals(Buffer.from(one.colour))).toBe(false);
    const g = (x: number, y: number) => a.colour[(y * 32 + x) * 4 + 1];
    let inside = 0, across = 0;
    for (let y = 0; y < 64; y++) { for (let x = 0; x < 31; x++) inside = Math.max(inside, Math.abs(g(x + 1, y) - g(x, y))); across = Math.max(across, Math.abs(g(0, y) - g(31, y))); }
    expect(across).toBeLessThanOrEqual(inside);
    const f = { size: 32, seed: 7, colour: '#5b4636', rough: 0.7, type: 'furrowed' };
    expect(Buffer.from(paintBark({ ...f, round: 4 }).colour).equals(Buffer.from(paintBark(f).colour))).toBe(true);
  });
});
