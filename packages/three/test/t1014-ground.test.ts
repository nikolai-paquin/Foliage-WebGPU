// T-1014: the floor's second scale: drifts laid in world space at draw time (piece ranks and lightness packed into the
// orm texture's free blue and alpha, the fill colours, the hue drift) and the patches' warped lattice.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGroundMaterial, groundTextures, type BakedGround } from '../src/ground-bake';

const baked = (drift: boolean): BakedGround => {
  const n = 4, px = () => new Uint8Array(n * n * 4).fill(200);
  const mask = new Uint8Array(n * n * 2).map((_, i) => (i % 2 ? 100 : i * 7));
  return { id: 't', size: n, span: 2, heightRange: 0.1, colour: px(), normal: px(), orm: px(), height: px(), cover: 1, meanColour: { srgb: [0.2, 0.2, 0.2], linear: [0.05, 0.05, 0.05] }, unmatched: [0, 0, 0], matched: null, ms: 0, ...(drift ? { drift: { mask, fill: [[0.1, 0.2, 0.3], [0.3, 0.2, 0.1]] as [[number, number, number], [number, number, number]], amount: 0.7, hue: 0.05 } } : {}) };
};
const compile = (m: THREE.MeshStandardMaterial) => {
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
  return shader;
};

describe('the floor drifts (T-1014)', () => {
  it('packs rank and lightness into the orm texture only, leaving the exported orm picture as it was', () => {
    const b = baked(true), before = b.orm.slice(), t = groundTextures(b), data = t.orm.image.data as Uint8Array;
    expect(Array.from(b.orm)).toEqual(Array.from(before));
    for (let p = 0; p < 16; p++) { expect(data[p * 4 + 2]).toBe(b.drift!.mask[p * 2]); expect(data[p * 4 + 3]).toBe(b.drift!.mask[p * 2 + 1]); expect(data[p * 4]).toBe(before[p * 4]); }
  });

  it('compiles the drift with no extra texture read, and leaves it out without drift data', () => {
    const on = compile(createGroundMaterial(baked(true))), off = compile(createGroundMaterial(baked(false)));
    const reads = (s: string) => (s.match(/texture2D\(/g) ?? []).length;
    expect(createGroundMaterial(baked(true)).defines?.GC_DRIFT).toBe(1);
    expect(createGroundMaterial(baked(false)).defines?.GC_DRIFT).toBe(0);
    // (same program text but for the #if GC_DRIFT block, which reads no texture)
    expect(reads(on.fragmentShader)).toBe(reads(off.fragmentShader));
    expect((on.uniforms.uGcDrift.value as THREE.Vector4).toArray()).toEqual([0.7, 0.05, 4, 0]);
    expect((on.uniforms.uGcFillB.value as THREE.Vector3).toArray()).toEqual([0.3, 0.2, 0.1]);
    expect(createGroundMaterial(baked(true)).customProgramCacheKey()).toBe('foliage-ground-floor-8-1-0-d');
    // (the warped lattice: a quarter of a patch, at most 3 m, in squares)
    expect(on.uniforms.uGcWarp.value).toBeCloseTo((0.25 * 1.7 * 2) / 2, 6);
  });

  it('is off with plain tiling (patches 0)', () => {
    expect(createGroundMaterial(baked(true), undefined, { patches: 0 }).defines?.GC_DRIFT).toBe(0);
  });
});
