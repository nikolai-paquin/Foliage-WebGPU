import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalise, type Recipe } from '@foliage/core';
import '@foliage/core/extras';
import { createSkinMaterial } from '../src/skin';
import { windUniforms } from '../src/wind';

// T-889: an add-on material fault. A glossy succulent (surface.barkRough under 0.05, the echeveria's) was shaded at
// roughness 0.28 with no bloom, reading as orange plastic; the glossy skin is now satin with a trace of bloom.
const plant = (kind: string, id: string): Recipe => normalise(JSON.parse(readFileSync(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url), 'utf8')));
const fragment = (m: { onBeforeCompile: (s: never, r: never) => void }) => {
  const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <aomap_fragment>' };
  m.onBeforeCompile(sh as never, undefined as never);
  return sh.fragmentShader;
};

describe('add-on material tones (T-889)', () => {
  it('a glossy succulent skin is satin (roughness 0.42), keeping some bloom', () => {
    const r = plant('succulent', 'echeveria-cluster');
    const shared = windUniforms(undefined as never, { height: 1, sway: 0, flutter: 0, stiffness: 1 } as never);
    const f = fragment(createSkinMaterial(r, shared as never, { height: 1, sway: 0, flutter: 0, stiffness: 1 }) as never);
    expect(f).toContain('0.42, SK_GLOSS');
    expect(f).toContain('1.0 - 0.6 * SK_GLOSS');
  });
});
