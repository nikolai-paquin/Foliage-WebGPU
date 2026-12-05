// T-1016: a cob crop's far blades (beyond the stood crop, `from`) keep green tips; every other field, and a cob crop
// without from, compiles the text and cache key it did before.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createGrassField, type GrassFieldOptions } from '../src/grass-field';

const read = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const programs = (id: string, o: GrassFieldOptions) => {
  const f = createGrassField(read(id), { radius: 60, ...o })!, out: string[] = [];
  f.object.traverse((x) => {
    const m = (x as THREE.Mesh).material as THREE.Material | undefined;
    if (!m) return;
    const lib = THREE.ShaderLib.lambert, shader = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    out.push(`${m.customProgramCacheKey()}\n${shader.fragmentShader}`);
  });
  f.dispose();
  return out;
};
const WARM_TIP = 'vec3(1.85, 1.6, 0.5)', STRAW_TIP = 'step(0.74, fract(t * 6.13))';

describe('T-1016 cob tips', () => {
  const rows = { spacing: 0.75, angle: 0, width: 0.14 };
  it('a cob crop with from gets the green tip and no straw tips', () => {
    const p = programs('maize', { from: 18, rows, farLight: 1 });
    expect(p.length).toBeGreaterThan(0);
    for (const s of p) {
      expect(s).toContain('-gt');
      expect(s).not.toContain(WARM_TIP);
      expect(s).not.toContain(STRAW_TIP);
      expect(s).toContain('vec3(1.06, 1.1, 0.9)');
    }
  });
  it('leaves a cob crop without from, and a grass with from, as they were', () => {
    for (const [id, o] of [['maize', { rows }], ['meadow', { from: 18 }], ['wheat', { from: 18, farLight: 1 }]] as [string, GrassFieldOptions][]) {
      for (const s of programs(id, o)) {
        expect(s).not.toContain('-gt');
        expect(s).toContain(WARM_TIP);
        expect(s).toContain(STRAW_TIP);
      }
    }
  });
});
