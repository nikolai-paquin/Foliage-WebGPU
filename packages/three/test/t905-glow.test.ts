// T-905: a mushroom's glow is spliced into the solid material only when surface.glow is above 0; left out or 0, the
// shader text and its cache key are exactly what they were.
import { describe, expect, it } from 'vitest';
import { defaults, normalise } from '@foliage/core';
import '@foliage/core/extras';
import { createSolidMaterial } from '../src/solid';

const compile = (surface: Record<string, unknown>) => {
  const recipe = normalise({ ...defaults('fungus'), id: 'f', name: 'F', surface } as never);
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <aomap_fragment>' };
  const m = createSolidMaterial(recipe);
  m.onBeforeCompile(shader as never, undefined as never);
  return { shader, key: m.customProgramCacheKey() };
};

describe('mushroom glow', () => {
  it('compiles to the same shader when left out or 0', () => {
    const a = compile({}), b = compile({ glow: 0, glowColour: '#ff0000' });
    expect(b.shader.fragmentShader).toBe(a.shader.fragmentShader);
    expect(b.key).toBe(a.key);
    expect(a.shader.fragmentShader).not.toContain('FW_GLOW');
    expect(a.shader.uniforms.uGlow).toBeUndefined();
  });
  it('adds the emissive code, its uniforms and its own key when above 0', () => {
    const g = compile({ glow: 0.6, glowOn: 'stem' });
    expect(g.shader.fragmentShader).toContain('#define FW_GLOW');
    expect(g.shader.fragmentShader).toContain('totalEmissiveRadiance +=');
    expect(g.shader.uniforms.uGlow.value).toBe(0.6);
    expect(g.shader.uniforms.uGlowOn.value).toBe(3);
    expect(g.key).not.toBe(compile({}).key);
  });
});
