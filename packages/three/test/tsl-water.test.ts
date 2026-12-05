// T-1113: the pond and the under-water pieces under WebGPU (tsl/water.ts, tsl/underwater.ts). Node has no WebGPU, so
// this only builds them: the hooks answer with node materials and nodes, without throwing, and the WebGL path is left
// as it was until the hooks are filled.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gpuHooks } from '../src/gpu-hooks';
import { shoreOf, Water } from '../src/extras';
import { medium, surge, caustics } from '../src/underwater';
import { createWindUniforms, windUniforms } from '../src/wind';
import { hooks } from '../src/tsl/water';

const shore = shoreOf(7, 3, { radius: 1 });
const lights = () => [new THREE.HemisphereLight(), new THREE.DirectionalLight(), new THREE.DirectionalLight(), new THREE.DirectionalLight(), new THREE.SpotLight()] as THREE.Light[];

describe('water and under water on WebGPU (construct only)', () => {
  it('leaves the WebGL water as it was while the hooks are empty', () => {
    const w = new Water(shore, { murk: 0.6 }, 'desktop', []);
    expect((w.material as THREE.Material & { isNodeMaterial?: boolean }).isNodeMaterial).toBeFalsy();
    expect((w as unknown as { target: THREE.WebGLRenderTarget }).target.isWebGLRenderTarget).toBe(true);
    w.dispose();
  });

  it('fills the hooks and builds the water material, murky and clear', () => {
    Object.assign(gpuHooks, hooks);
    for (const murk of [0.75, 0.4, 0.25]) {
      const w = new Water(shore, { murk }, 'desktop', [{ x: 0.1, z: 0, r: 0.1, k: 0.5 }]);
      const m = w.material as THREE.Material & { isNodeMaterial?: boolean; colorNode?: unknown; normalNode?: unknown; outputNode?: unknown };
      expect(m.isNodeMaterial).toBe(true);
      expect(m.transparent).toBe(true);
      expect(m.colorNode && m.normalNode && m.outputNode).toBeTruthy();
      expect((w as unknown as { target: THREE.RenderTarget & { isWebGLRenderTarget?: boolean } }).target.isWebGLRenderTarget).toBeFalsy();
      w.drop(0, 0, 1);
      w.update(1, 0.4);
      w.dispose();
    }
  });

  it('puts the surge on a plant material (classic or node) and leaves a windless one still', () => {
    const shared = createWindUniforms(), settings = { height: 1, sway: 1, flutter: 0, stiffness: 0.3 };
    const kelp = new THREE.MeshStandardMaterial();
    kelp.userData.wind = windUniforms(shared, settings);
    surge({ material: kelp });
    expect((kelp as unknown as { positionNode?: { isNode?: boolean } }).positionNode?.isNode).toBe(true);
    const stone = new THREE.MeshStandardMaterial();
    surge({ material: stone });
    expect((stone as unknown as { positionNode?: unknown }).positionNode).toBeUndefined();
  });

  it('wraps a floor material in the light patches once', () => {
    const floor = new THREE.MeshStandardMaterial(), t = { value: 0 };
    caustics(floor, t);
    const first = (floor as unknown as { colorNode?: unknown }).colorNode;
    expect(first).toBeTruthy();
    caustics(floor, t);
    expect((floor as unknown as { colorNode?: unknown }).colorNode).toBe(first);
  });

  it('gives the medium a converted backdrop and plain fog (no fog node: withOutput mixes it), and takes them off', () => {
    const scene = new THREE.Scene() as THREE.Scene & { fogNode?: unknown }, specimen = new THREE.Group();
    specimen.userData.medium = { tint: '#0f4a5a' };
    medium(scene, lights(), specimen);
    expect(scene.fog).toBeTruthy();
    expect(scene.fogNode).toBeFalsy();
    const want = new THREE.Color('#0f4a5a').multiplyScalar(0.8).convertLinearToSRGB();
    expect((scene.background as THREE.Color).r).toBeCloseTo(want.r, 6);
    medium(scene, lights(), null);
    expect(scene.fog).toBeNull();
    expect(scene.background).toBeNull();
  });
});
