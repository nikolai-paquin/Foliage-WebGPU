// T-971: the forest impostor's perspective and hashed cut are opt-in shader variants; the default impostor material
// (the tagged addImpostors path's) compiles to the text it did before.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createImpostorMaterials, impostorVertex, perspectiveImpostor, type ImpostorBake } from '../src/impostor';

const bake = (): ImpostorBake => ({ frames: 2, size: 4, cell: 2, colour: new Uint8Array(64), normal: new Uint8Array(64), rects: [], centre: [0, 1, 0], radius: 1, min: [-1, 0, -1], max: [1, 2, 1], reach: 1, coverage: 0 });
const tex = (): [THREE.DataTexture, THREE.DataTexture] => [new THREE.DataTexture(new Uint8Array(64), 4, 4), new THREE.DataTexture(new Uint8Array(64), 4, 4)];
const run = (m: THREE.Material) => {
  const lib = THREE.ShaderLib.standard, s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
  m.onBeforeCompile(s, null as never);
  return { v: s.vertexShader, f: s.fragmentShader, key: m.customProgramCacheKey() };
};

describe('T-971 impostor variants', () => {
  it('perspective swaps the one view direction for each corner\'s ray', () => {
    const v = perspectiveImpostor(impostorVertex);
    expect(v).not.toBe(impostorVertex);
    expect(v.match(/impRay \* dot\(q, f[abc]\)/g)?.length).toBe(3);
    expect(v).toContain('vImpV = impRay;');
    expect(v).toContain('impD / (impD - uImpRadius)');
  });
  it('the default material is unchanged; the options add their own text and keys', () => {
    const plain = run(createImpostorMaterials(bake(), tex()).material);
    expect(plain.key).toBe('foliage-impostor-m2-2');
    expect(plain.v).toContain(impostorVertex);
    expect(plain.f).not.toContain('impHv');
    const both = run(createImpostorMaterials(bake(), tex(), { perspective: true, cut: 'hash' }).material);
    expect(both.key).toBe('foliage-impostor-m2-2-persp1-hash1');
    expect(both.v).toContain(perspectiveImpostor(impostorVertex));
    expect(both.f).toContain('impHv');
    expect(plain.f).toContain('if (diffuseColor.a < 0.5) discard;');
    expect(both.f).not.toContain('if (diffuseColor.a < 0.5) discard;');
  });
});
