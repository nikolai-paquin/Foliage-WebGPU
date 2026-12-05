// Round 25 (T-863): the solid material's new stone looks (gloss, pits, bands, crust) reach the shader as uniforms,
// 0 (off) when the recipe leaves them out, and their code is spliced into the stone branch.
import { describe, expect, it } from 'vitest';
import { defaults, normalise } from '@foliage/core';
import '@foliage/core/extras';
import { createSolidMaterial } from '../src/solid';

const compile = (surface: Record<string, unknown>) => {
  const recipe = normalise({ ...defaults('rock'), id: 'r', name: 'R', surface } as never);
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <aomap_fragment>' };
  createSolidMaterial(recipe).onBeforeCompile(shader as never, undefined as never);
  return shader;
};

describe('round 25 solid material', () => {
  it('is off by default', () => {
    const sh = compile({});
    for (const k of ['uGloss', 'uPits', 'uBands', 'uCrust']) expect(sh.uniforms[k].value, k).toBe(0);
  });
  it('passes the recipe values and the band colour through', () => {
    const sh = compile({ gloss: 0.9, pits: 0.5, bands: 0.8, crust: 0.7, band: '#ffffff' });
    expect(sh.uniforms.uGloss.value).toBe(0.9);
    expect(sh.uniforms.uPits.value).toBe(0.5);
    expect(sh.uniforms.uBands.value).toBe(0.8);
    expect(sh.uniforms.uCrust.value).toBe(0.7);
    expect((sh.uniforms.uBand.value as { x: number }).x).toBeCloseTo(1, 3);
    for (const s of ['uBands > 0.0', 'uPits > 0.0', 'uCrust > 0.0', 'uGloss > 0.0', 'vec2 fwCell(']) expect(sh.fragmentShader).toContain(s);
  });
});
