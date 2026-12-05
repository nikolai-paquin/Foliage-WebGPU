// T-916: the solid material's crystal look is a compile-time variant: only a rock of form crystals or druse gets its
// define, uniforms and cache key; every other rock compiles to the same text as before.
import { describe, expect, it } from 'vitest';
import { defaults, normalise } from '@foliage/core';
import '@foliage/core/extras';
import { createSolidMaterial } from '../src/solid';

const compile = (structure: Record<string, unknown>, surface: Record<string, unknown> = {}) => {
  const d = defaults('rock');
  const recipe = normalise({ ...d, id: 'r', name: 'R', structure: { ...d.structure, ...structure }, surface: { ...d.surface, ...surface } } as never);
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <aomap_fragment>' };
  const m = createSolidMaterial(recipe);
  m.onBeforeCompile(shader as never, undefined as never);
  return { ...shader, key: m.customProgramCacheKey() };
};

describe('T-916 crystal material', () => {
  it('is spliced in for crystals and druse only', () => {
    for (const form of ['crystals', 'druse']) {
      const sh = compile({ form }, { crystal: 0.9 });
      expect(sh.fragmentShader).toContain('#define FW_CRYSTAL');
      expect(sh.fragmentShader).toContain('fwCode >= 12');
      expect(sh.key).toContain('-crystal');
      expect(sh.uniforms.uCrystal.value).toBe(0.9);
    }
  });
  it('leaves every other form as it was, whatever the crystal fields say', () => {
    for (const form of ['boulder', 'pillar', 'bed']) {
      const plain = compile({ form }), set = compile({ form }, { crystal: 1, crystalFoot: '#ff0000' });
      expect(set.fragmentShader).toBe(plain.fragmentShader);
      expect(set.fragmentShader).not.toContain('FW_CRYSTAL');
      expect(set.key).toBe(plain.key);
      expect(set.uniforms.uCrystal).toBeUndefined();
    }
  });
});
