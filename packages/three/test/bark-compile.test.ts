// The bark program's compile cost in a software renderer (T-906). Chromium's SwiftShader inlines every function call
// into its caller before it compiles a program to machine code, so the cost of a program grows with the number of places
// a costly function is called from, not with the number of times it runs. The bark's height (barkHt, each call two
// readings of the pattern) was called from seventeen places, the furrow shadow once per light, and the bark program took
// seconds to compile per plant. These hold the shape that keeps it to one copy each: changing it back changes no pixel,
// only the wait for the first frame on a machine without a graphics card.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { defaults, grow } from '@foliage/core';
import { createPlant } from '../src/plant';
import { barkFragmentPars, barkLight, barkLights, barkMain } from '../src/glsl/bark';

// (calls in the code, not in its comments)
const calls = (s: string, name: string) => s.replace(/\/\/.*$/gm, '').match(new RegExp(`\\b${name}\\(`, 'g'))?.length ?? 0;

describe('bark shader compile cost (T-906)', () => {
  it('reads every height in barkMain through one call to barkHt, in a loop the compiler cannot unroll', () => {
    expect(calls(barkMain, 'barkHt')).toBe(1);
    expect(barkMain).toMatch(/for \(int it = 0; it < 80 \+ gZ; it\+\+\)/);
    expect(barkMain).toMatch(/gZ = int\(min\(gl_FragCoord\.x, 0\.0\)\);/);
    // (the surface, the march and the collar's pick are not called a second time outside it)
    expect(calls(barkMain, 'barkSurface')).toBe(1);
    expect(calls(barkMain, 'barkH')).toBe(0);
  });

  it('calls barkHt from the furrow shadow only, besides barkMain, and reads the two octaves with one barkH call', () => {
    // (the definition, and barkShadow's one call)
    expect(calls(barkFragmentPars, 'barkHt')).toBe(2);
    const ht0 = barkFragmentPars.slice(barkFragmentPars.indexOf('float barkHt0(vec2 q, float lod) {\n  float m ='), barkFragmentPars.indexOf('float gMossM'));
    expect(calls(ht0, 'barkH')).toBe(1);
    expect(ht0).toMatch(/for \(int o = 0; o < 2 \+ gZ; o\+\+\)/);
    // (a scan's surface reuses the barkH reading barkHt made, gHr, instead of a second call)
    const surf = barkFragmentPars.slice(barkFragmentPars.indexOf('vec3 barkSurface('), barkFragmentPars.indexOf('vec3 barkWeather('));
    expect(calls(surf, 'barkH')).toBe(0);
    expect(calls(surf, 'barkHt')).toBe(0);
  });

  it('shades every direct light by the furrows in one loop, in the order three.js meets them', () => {
    expect(calls(barkLight, 'barkShadow')).toBe(0);
    expect(calls(barkLight, 'RE_Direct_Physical')).toBe(0);
    expect(barkLight).toMatch(/gLt\[gLn\] = directLight; gLn\+\+;/);
    expect(calls(barkLights, 'barkShadow')).toBe(1);
    expect(calls(barkLights, 'RE_Direct_Physical')).toBe(1);
    expect(barkLights).toMatch(/for \(int i = 0; i < gLn \+ gZ; i\+\+\)/);
    // (the bark material splices the loop in after three.js's own light loops)
    const recipe = { ...defaults('tree'), id: 't', name: 'T' };
    const plant = createPlant(grow(recipe), recipe);
    const main = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <lights_physical_pars_fragment>\n#include <map_fragment>\n#include <lights_fragment_begin>\n#include <lights_fragment_maps>' };
    (plant.parts.bark!.material as THREE.Material).onBeforeCompile(main as never, undefined as never);
    const f = main.fragmentShader;
    expect(f.indexOf(barkLights)).toBeGreaterThan(f.indexOf('#include <lights_fragment_begin>'));
    expect(f.indexOf(barkLights)).toBeLessThan(f.indexOf('#include <lights_fragment_maps>'));
    expect(f.indexOf(barkLight)).toBeLessThan(f.indexOf('#include <lights_fragment_begin>'));
    plant.dispose();
  });
});
