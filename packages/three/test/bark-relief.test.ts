import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { barkFragmentPars, barkMain } from '../src/glsl/bark';

// T-881: the judge's faults in the patchy bark's depth, and smooth and papery bark's marks given relief. The shader is
// text, so these read it: each names the line that does the work, and fails with that change taken out.
const between = (s: string, a: string, b: string) => {
  const i = s.indexOf(a), j = s.indexOf(b, i + a.length);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return s.slice(i, j);
};

describe('bark relief (T-881)', () => {
  it('takes a patchy flake wall\'s slope both ways, so every march hit on the wall shades alike (no stipple)', () => {
    const surf = between(barkFragmentPars, 'vec3 barkSurface(', 'vec3 barkWeather(');
    const pat = between(surf, '#if FW_BARK == 5', '#else');
    // (T-906: the heights are read by barkMain's one call to barkHt and passed in: five on patchy bark, the third and
    // fourth behind q)
    expect(pat).toMatch(/hx = 0\.5 \* \(hx - hxm\); hy = 0\.5 \* \(hy - hym\);/);
    expect(barkFragmentPars).toMatch(/#elif FW_BARK == 5\s*\n#define FW_NS 5/);
    expect(barkMain).toMatch(/j == 2 \? qs - vec2\(he, 0\.0\) : qs - vec2\(0\.0, he\)/);
  });
  it('starts the furrow shadow from the coarse height the shadow itself marches (no self-shadowed smears)', () => {
    // (T-906: read at q with lod 0 by barkMain's one call to barkHt)
    expect(barkMain).toMatch(/qq = q; lod = 0\.0; go = true; ph = 10;/);
    expect(barkMain).toMatch(/h0 = hv;/);
    expect(barkMain).toMatch(/gBarkH = h0;/);
    // (after the surface is shaded, which would otherwise set it from the fine height)
    expect(barkMain.indexOf('gBarkH = h0;')).toBeGreaterThan(barkMain.indexOf('barkSurface(qs, Rs, jb'));
  });
  it('picks one bark per pixel on a patchy collar before the march, not after it', () => {
    const pick = barkMain.indexOf('par = uBarkJoin.x * (hT - hv) + 2.7 * tb > 0.0;');
    expect(pick).toBeGreaterThan(-1);
    expect(pick).toBeLessThan(barkMain.indexOf('if (steps >= 2.0)'));
    expect(barkMain).toMatch(/uBarkJoin\.y < 0\.02 && uBarkJoin\.x > 0\.5/);
  });
  it('puts smooth bark\'s scars, eyebrows and folds into the relief the march, shadow and normal read', () => {
    const ht = between(barkFragmentPars, 'float barkHt(vec2 q, float lod) {', '\n}');
    expect(ht).toMatch(/bchMk\(q\) \/ gDM/);
    const mk = between(barkFragmentPars, 'float bchMk(vec2 q) {', '\n}');
    // (a sunken eye, a raised rim, raised eyebrows, and folds)
    expect(mk).toMatch(/-0\.004 \*/);
    expect(mk).toMatch(/0\.0032 \* exp/);
    expect(mk).toMatch(/0\.0025 \* gChev/);
    expect(mk).toMatch(/fold/);
    // (the colour from the same masks, no second scar placed in barkMain)
    expect(barkMain).toMatch(/gScar/);
    expect(barkMain).not.toMatch(/fwV\(vec2\(ang \* 5\.0, mw \* 1\.6\)/);
    // (and the march deep enough for them)
    expect(barkMain).toMatch(/#ifdef FW_MK\s*\n\s*gBarkD \*= 3\.0;/);
  });
  it('raises birch lenticels, curls its tears and sinks its chevrons in the relief', () => {
    const pap = between(barkFragmentPars, '#elif FW_BARK == 2', 'vec3 barkTone(');
    expect(pap).toMatch(/h \+= dash \* \(0\.24/);
    expect(pap).toMatch(/h \+= ex \* 0\.25 \* lip;/);
    expect(pap).toMatch(/h = mix\(h, 0\.4, ex \* gap\);/);
    expect(pap).toMatch(/gChv = /);
    expect(barkMain).toMatch(/float chev = gChv;/);
  });
  it('keeps the GLB bake\'s patchy levels the shader\'s', () => {
    const lv = barkFragmentPars.match(/float fwLv\(float id\) \{[^}]*\}/)![0];
    const shader = [...lv.matchAll(/[?:] (\d+\.\d+)/g)].map((m) => Number(m[1]));
    const src = readFileSync(new URL('../../export/src/bark.ts', import.meta.url), 'utf8');
    const bake = [...src.match(/lvl = \(id: number\) => \{[^}]*\}/)![0].matchAll(/[?:] (\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    expect(bake).toEqual(shader);
    // (the grey near the bark colour, so its step does not show only as a shadow)
    expect(shader[1]).toBeGreaterThan(0.82);
  });
});
