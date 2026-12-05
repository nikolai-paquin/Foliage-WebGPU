// T-1117b: the forest's fade and the impostor under WebGPU (tsl/world.ts, tsl/impostor.ts). Node materials are only
// built here, not compiled (that needs a GPU): the hooks are checked to stand in where the classic code asks for
// them, to leave the WebGL path's materials alone, and to keep the forest's own data off the vertex inputs.
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { gpuHooks } from '../src/index';
// (impostor.ts reads the table through '@foliage/three', which the test config does not alias to the source: the built
// copy's table. In the studio and the builds the two are one; here the hooks are copied into both)
import { gpuHooks as packageHooks } from '@foliage/three';
import { fadeBufferKind, hooks as worldHooks, registerWorldGPU, withFadeGPU, withoutFadeGPU } from '../src/tsl/world';
import { createImpostorMaterials, impostorTextures, type ImpostorBake } from '../src/impostor';
import { createForest, withFade, withoutFade } from '../src/world';

const bakeOf = (frames = 2, size = 16): ImpostorBake => ({
  frames, size, cell: size / frames, colour: new Uint8Array(size * size * 4), normal: new Uint8Array(size * size * 4),
  rects: Array.from({ length: frames * frames }, () => [0, 0, 1, 1]).flat(), centre: [0, 1, 0], radius: 1.5,
  min: [-1, 0, -1], max: [1, 2, 1], reach: 1, coverage: 0.5,
});

describe('WebGPU forest and impostor hooks', () => {
  afterAll(() => { for (const k of ['fade', 'unfade', 'fadedDepth', 'impostorMaterials', 'impostorRefill', 'impostorBake', 'impostorFade', 'screenOutput']) { delete gpuHooks[k]; delete packageHooks[k]; } });

  it('leaves the classic factories alone until registered', () => {
    const m = new THREE.MeshStandardMaterial();
    withFade(m);
    expect(m.userData.fwFade.before).toBeTypeOf('function');
    withoutFade(m);
    expect(m.userData.fwFade).toBeUndefined();
    const { material, depth } = createImpostorMaterials(bakeOf());
    expect((material as unknown as { isNodeMaterial?: boolean }).isNodeMaterial).toBeFalsy();
    expect(depth).toBeInstanceOf(THREE.MeshDepthMaterial);
  });

  it('fades a node material in its diffuse step and its shadow mask, and takes it off again', () => {
    const m = new MeshStandardNodeMaterial();
    expect(withFadeGPU(m)).toBe(m);
    expect(Object.prototype.hasOwnProperty.call(m, 'setupDiffuseColor')).toBe(true);
    expect(m.maskShadowNode).not.toBeNull();
    const mask = m.maskShadowNode;
    withFadeGPU(m);
    expect(m.maskShadowNode).toBe(mask);
    withoutFadeGPU(m);
    expect(Object.prototype.hasOwnProperty.call(m, 'setupDiffuseColor')).toBe(false);
    expect(m.maskShadowNode).toBeNull();
    expect(m.userData.fwFade).toBeUndefined();
  });

  it('routes withFade, createImpostorMaterials and createForest through the hooks once registered', () => {
    registerWorldGPU();
    if (packageHooks !== gpuHooks) Object.assign(packageHooks, worldHooks);
    const m = new MeshStandardNodeMaterial();
    withFade(m);
    expect(m.userData.fwFade.gpu).toBe(true);
    for (const opts of [{}, { nearest: true }, { perspective: true, cut: 'hash' as const }]) {
      const bake = bakeOf();
      const tex = impostorTextures(bake);
      const { material, depth } = createImpostorMaterials(bake, tex, opts);
      const nm = material as unknown as MeshStandardNodeMaterial;
      expect(nm.isNodeMaterial).toBe(true);
      expect(nm.positionNode).not.toBeNull();
      expect(nm.normalNode).not.toBeNull();
      expect(depth).toBeUndefined();
      expect(material.userData.wind.uImpTrans.value).toBe(0.6);
      expect(material.alphaTest).toBe(0.5);
    }
    // (a forest on a stand-in WebGPU renderer: built, its fade arrays padded to whole vec4s, no depth materials)
    const scene = new THREE.Scene();
    const plant = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1).translate(0, 1, 0), new MeshStandardNodeMaterial());
    const pos = new Float32Array([0, 0, 0, 5, 0, 0, 10, 0, 0, 0, 0, 30, 3, 0, 60]);
    const forest = createForest(scene, { isWebGPURenderer: true, shadowMap: { enabled: false } }, [{ levels: [{ object: plant, until: 20 }, { object: plant.clone(), until: Infinity }] }], [{ count: 5, positions: pos }])!;
    expect(forest).not.toBeNull();
    for (const level of forest.meshes[0]) for (const mesh of level) {
      expect((mesh.geometry.getAttribute('fwFade').array as Float32Array).length % 4).toBe(0);
      expect(mesh.customDepthMaterial).toBeUndefined();
    }
    forest.dispose();
  });

  it('reads a fade array past the uniform buffer (16,384 plants at 64 KB) as storage', () => {
    expect(fadeBufferKind(16384, 65536)).toBe('uniform');
    expect(fadeBufferKind(16388, 65536)).toBe('storage');
    expect(fadeBufferKind(26864, 65536)).toBe('storage');
  });
});
