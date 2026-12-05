// T-1001: a laid piece's colour material copied to dissolve its rim (stochastic transparency) keeps the source's own
// shader work and adds the rim test, under its own program key; the source material is left as it was.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { dissolving } from '../src/ground-bake';

describe('the dissolving rim (T-1001)', () => {
  it('wraps the source onBeforeCompile, adds the test after the clipping planes, and keys its own program', () => {
    const src = new THREE.MeshStandardMaterial();
    src.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n// source-mark'); };
    const rims = { uniforms: { uGcCoarse: { value: null }, uGcFine: { value: null }, uGcEdge: { value: 0.6 }, uGcSpanD: { value: 4 }, uGcFineRep: { value: 3 } } };
    const m = dissolving(src, 0.25, rims);
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('// source-mark');
    expect(shader.fragmentShader).toMatch(/#include <clipping_planes_fragment>\n {2}\{ float gcT = length\(vGcOff\)/);
    expect(shader.vertexShader).toContain('vGcOff = (gcW - modelMatrix[3].xz)');
    expect(shader.uniforms.uGcReach.value).toBe(0.25);
    expect(m.customProgramCacheKey()).toBe(`${src.customProgramCacheKey()}-gcrim1`);
    expect(m).not.toBe(src);
  });
});
