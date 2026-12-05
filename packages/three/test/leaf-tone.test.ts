import { describe, expect, it } from 'vitest';
import { leafColour, leafFragmentPars, leafLight, leafOcclusionFragment } from '../src/glsl/leaf';

// T-883: the crown's tone at the museum view. Measured there before the change, the lit side of a mid-green crown was
// about a third lighter and more saturated than its recipe colour (a lime) and the deep side near black. These read
// the shader's own constants, so a later change that brings either back fails here.
const nums = (s: string) => (s.replace(/vec[234]|fw\w+|occ2/g, '').match(/-?\d+\.\d+|\d+/g) ?? []).map(Number);

describe('leaf tone (T-883)', () => {
  it('crown depth darkens the interior a little and never brightens the outer leaves past the painted colour', () => {
    // c = mix(l, c, a + b * o) * (deep + gain * o^2.5)
    const line = leafFragmentPars.split('\n').find((l) => l.includes('c = mix(vec3(l), c,'))!;
    const [a, b, d0, d1, d2, g0, g1, g2] = nums(line.replace(/vec3\(l\)|pow\(o, 2\.5\)/g, ''));
    expect(a + b).toBeLessThanOrEqual(1.06); // (saturation of the most open leaves: at most a touch over painted)
    expect(a).toBeGreaterThanOrEqual(0.75); // (the deep leaves keep most of their colour)
    for (const [d, g] of [[d0, g0], [d1, g1], [d2, g2]]) {
      expect(d).toBeGreaterThanOrEqual(0.75); // (the deepest leaves: no more than a quarter darker)
      expect(d + g).toBeLessThanOrEqual(1.0); // (the most open: not brighter than painted)
    }
    // (the red is not lifted more than the green on the open side: that was the lime)
    expect(g0 / d0).toBeLessThanOrEqual((g1 / d1) * 1.3); // (was 1.47)
  });

  it('keeps no extra saturation over the painted leaf colour', () => {
    expect(leafColour).not.toMatch(/diffuseColor\.rgb, 1\.1\d?\)/);
  });

  it('lets light through a leaf at most a third of the direct light', () => {
    const t = /float through = min\((.+), ([\d.]+)\);/.exec(leafLight)!;
    expect(Number(t[2])).toBeLessThanOrEqual(0.33);
  });

  it('lifts the deepest leaves to about half the sky light and 0.7 of the direct', () => {
    const amb = /mix\(vec3\(([\d., ]+)\), vec3\(1\.0\), occ2\)/.exec(leafOcclusionFragment)!;
    for (const v of nums(amb[1])) expect(v).toBeGreaterThanOrEqual(0.5);
    const dir = /directDiffuse \*= mix\(([\d.]+), 1\.0, occ\)/.exec(leafOcclusionFragment)!;
    expect(Number(dir[1])).toBeGreaterThanOrEqual(0.7);
  });
});

describe('hanging-moss strands far off (T-883)', () => {
  it('a strand cell named fine keeps its filtered alpha at the small mips instead of closing into a solid card', async () => {
    const { alphaMips } = await import('../src/atlas');
    // (a 2 x 2 atlas of 64-texel cells, each with sparse one-texel vertical strands every 4 texels)
    const size = 128, G = 2, d = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (x % 4 === 0) d[(y * size + x) * 4 + 3] = 255;
    const plain = alphaMips(d, size, G), fine = alphaMips(d, size, G, 0.5, false, [1]);
    // (at 8 texels a cell, the strands are a quarter of each texel: the fine cell keeps that mean alpha, a plain one
    // is scaled up until a quarter of its texels pass again, which at this size fills the cell solid)
    const mean = (m: { data: Uint8Array; width: number }, cell: number) => { let s = 0; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) s += m.data[(((cell >> 1) * 8 + y) * m.width + (cell & 1) * 8 + x) * 4 + 3]; return s / 64; };
    expect(plain[3].width).toBe(16);
    expect(mean(fine[3], 1)).toBeLessThan(70);
    expect(mean(plain[3], 1)).toBeGreaterThan(mean(fine[3], 1) * 1.5);
    expect(mean(fine[3], 0)).toBe(mean(plain[3], 0));
  });
});

describe('far cluster cards (T-883)', () => {
  it('keep their mip\'s light and dark on the cell\'s mean hue rather than a flat fill', async () => {
    const { leafMap } = await import('../src/glsl/leaf');
    expect(leafMap).toMatch(/fwFar \*= clamp\([\d.]+ \* fwLt \/ fwLc/);
    expect(leafMap).toContain('mix(fwTex.rgb, fwFar, gLeafFar)');
  });
});
