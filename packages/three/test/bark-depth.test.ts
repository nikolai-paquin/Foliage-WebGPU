import { describe, expect, it } from 'vitest';
import { BARK_RELIEF } from '../src/bark';
import { barkFragmentPars, barkMain } from '../src/glsl/bark';

// T-879: bark with depth in the shader, not a painted print. The patchy kind's flakes stand at levels far enough apart
// that the march and the furrow shadow give them walls; their edges are not drawn as a dark rim; a smooth trunk's
// broad hollows take a cavity of their own.
const patchy = () => {
  const a = barkFragmentPars.indexOf('#elif FW_BARK == 5'), b = barkFragmentPars.indexOf('#elif FW_BARK != 1 && FW_BARK != 2');
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  return barkFragmentPars.slice(a, b);
};
const num = (s: string) => [...s.matchAll(/-?\d+\.\d+/g)].map((m) => Number(m[0]));

describe('bark depth (T-879)', () => {
  it('keeps one discard in the bark shader', () => {
    expect(barkMain.match(/discard/g)).toHaveLength(1);
  });
  it('spreads the patchy levels (fresh hole to old plate) over at least half the relief', () => {
    const src = patchy();
    const lv = src.match(/float fwLv\(float id\) \{[^}]*\}/)![0];
    // (the four patch levels, after each ? and :)
    const levels = [...lv.matchAll(/[?:] (\d+\.\d+)/g)].map((m) => Number(m[1]));
    expect(levels).toHaveLength(4);
    const old = num(src.match(/h = mix\(h, [\d.]+, tg\)/)![0])[0], hole = num(src.match(/h = mix\(h, [\d.]+, tb\)/)![0])[0];
    const all = [...levels, old, hole];
    expect(Math.max(...all) - Math.min(...all)).toBeGreaterThanOrEqual(0.5);
    // (and the relief deep enough for those steps to be millimetres: about 1 to 2.5 cm in all on a plane)
    expect(BARK_RELIEF.patchy.depth).toBeGreaterThan(0.04);
  });
  it('draws no painted dark rim round the patchy flakes: the wall foot is cavity, not albedo', () => {
    const src = patchy(), tone = src.slice(src.indexOf('vec3 barkTone('));
    expect(tone).not.toMatch(/gUnder/);
    expect(barkMain).toMatch(/#if FW_BARK == 5\s*\n[^#]*gBarkCav = mix\(1\.0, 1\.0 - [\d.]+ \* gUnder, rel\);/);
  });
  it('darkens a smooth trunk\'s broad hollows in the room\'s light', () => {
    expect(barkFragmentPars).toMatch(/gSmB = fwN/);
    expect(barkMain).toMatch(/gBarkCav \*= 1\.0 - [\d.]+ \* smoothstep\([^;]*-smB\)/);
  });
});
