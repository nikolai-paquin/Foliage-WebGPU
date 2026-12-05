// T-989 / T-994: a clear pool (murk under 0.45) is drawn see-through over a bed; murkier water draws exactly as before.
// The shader's clear branch is gated by smoothstep(0.45, 0.3, murk), so it is zero for every murky scene; everything
// T-989 and T-994 added lies inside `if (gClear > 0.0)` blocks, and the shader text outside them is pinned here.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { waterColour, waterNormal, waterReflection, waterRoughness, waterVertexPars } from '../src/glsl/water';
import { Water } from '../src/water';
import { shoreOf } from '../src/shore';

/** The shader text with every `if (gClear > 0.0) { ... }` block cut out: what a murky pool runs. */
function murkyPart(t: string) {
  let out = '', i = 0;
  for (;;) {
    const k = t.indexOf('if (gClear > 0.0) {', i);
    if (k < 0) return out + t.slice(i);
    out += t.slice(i, k);
    let depth = 0, j = t.indexOf('{', k);
    for (; j < t.length; j++) { if (t[j] === '{') depth++; else if (t[j] === '}' && --depth === 0) break; }
    i = j + 1;
  }
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

describe('T-989 clear water', () => {
  it('opens the clear branch only under murk 0.45', () => {
    expect(waterColour).toContain('gClear = smoothstep(0.45, 0.3, uMurk);');
    for (const m of [0.45, 0.5, 0.6, 0.75, 1]) expect(smooth(0.45, 0.3, m)).toBe(0);
    expect(smooth(0.45, 0.3, 0.25)).toBeGreaterThan(0.9);
  });

  it('leaves the murky shader text as it was before T-994 (the parts outside the clear blocks)', () => {
    const h = createHash('sha1').update([waterColour, waterReflection, waterRoughness, waterNormal, waterVertexPars].map(murkyPart).join('|')).digest('hex');
    expect(h).toBe('e754a3390704acaed127ebb9d52c43262aed7539');
  });

  it('keeps a murky pond\'s uniforms', () => {
    const w = { radius: 0.55, murk: 0.75, ripple: 0.15, colour: '#1f2116', sky: '#6d7c88' };
    const u = (new Water(shoreOf(3, 1.5, w), w, 'desktop', []) as unknown as { u: Record<string, { value: unknown }> }).u;
    expect(u.uMurk.value).toBe(0.75);
    expect(u.uRipple.value).toBe(0.15);
    expect(u.uLevelM.value).toBe(-0.04);
    expect((u.uDeep.value as { getHexString(): string }).getHexString()).toBe('1f2116');
  });

  it('lays a bed only under a clear pool, dipping 12 cm under the water inside the shore and flat outside it', () => {
    const murky = { radius: 0.5, murk: 0.6 }, clear = { radius: 0.5, murk: 0.25 };
    expect(Water.bed(shoreOf(1, 1.5, murky), 1.6, murky)).toBeNull();
    expect(Water.bed(shoreOf(1, 1.5, {}), 1.6, {})).toBeNull();
    const shore = shoreOf(1, 1.5, clear), g = Water.bed(shore, 1.6, clear)!;
    expect(g).not.toBeNull();
    expect(g.index!.count / 3).toBe(72 * 12 * 2);
    const p = g.getAttribute('position');
    let lowest = 0, outside = 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), at = shore.at(x, z);
      lowest = Math.min(lowest, y);
      if (at > 1.001) outside = Math.max(outside, Math.abs(y));
      expect(y).toBeLessThanOrEqual(0);
      expect(Math.hypot(x, z)).toBeLessThanOrEqual(1.6 + 1e-4);
    }
    expect(lowest).toBeCloseTo(shore.level - 0.124, 5);
    expect(outside).toBe(0);
  });
});
