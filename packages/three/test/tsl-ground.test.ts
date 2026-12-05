// The ground's TSL hooks (T-1115): with them registered, the floor material, the flecks' material and the bake's data
// material are node materials, keep the fields their callers read, and the WebGL factories are left as they were when
// the hooks are not there. (Construct only: Node has no WebGPU device; the bake itself is compared on the page.)
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGroundMaterial, groundTextures, type BakedGround } from '../src/ground-bake';
import { createFlecks } from '../src/ground-flecks';
import { gpuHooks } from '../src/gpu-hooks';
import { hooks, registerGroundGPU } from '../src/tsl/ground';

const S = 8;
const baked = (drift: boolean): BakedGround => ({
  id: 't', size: S, span: 4, heightRange: 0.1, cover: 0.5,
  colour: new Uint8Array(S * S * 4).fill(128), normal: new Uint8Array(S * S * 4).fill(128), orm: new Uint8Array(S * S * 4).fill(200), height: new Uint8Array(S * S * 4).fill(0),
  meanColour: { srgb: [0.5, 0.5, 0.5], linear: [0.2, 0.2, 0.2] }, unmatched: [0.2, 0.2, 0.2], matched: null, ms: 0,
  ...(drift ? { drift: { mask: new Uint8Array(S * S * 2), fill: [[0.1, 0.1, 0.1], [0.2, 0.2, 0.2]], amount: 0.3, hue: 0.1 } } : {}),
});
const isNode = (m: unknown) => (m as { isNodeMaterial?: boolean }).isNodeMaterial === true;

describe('ground TSL hooks', () => {
  afterEach(() => { for (const k of Object.keys(hooks)) delete gpuHooks[k]; });

  it('leaves the WebGL factories alone without the hooks', () => {
    const m = createGroundMaterial(baked(false));
    expect(isNode(m)).toBe(false);
    expect(m.customProgramCacheKey()).toMatch(/^foliage-ground-floor-/);
  });

  it('makes the floor a node material with its feet uniforms, for every option that changes the shader', () => {
    registerGroundGPU();
    for (const [drift, options] of [[false, {}], [true, { world: [{ colours: ['#556633', '#667744'], scale: 3, share: 0.3, rough: 0.5, flat: 0.5 }], graze: { colour: '#88aa55', amount: 0.6 }, turn: 12 }], [false, { patches: 0 }]] as const) {
      const b = baked(drift), m = createGroundMaterial(b, groundTextures(b), options as never);
      expect(isNode(m)).toBe(true);
      expect(m.userData.gcFeet.value).toHaveLength(8);
      expect(m.userData.gcFeetN.value).toBe(0);
      expect(m.userData.groundSpan).toBe(4);
      expect((m as unknown as { colorNode: unknown }).colorNode).toBeTruthy();
      expect((m as unknown as { normalNode: unknown }).normalNode).toBeTruthy();
    }
  });

  it('makes the flecks and the data pass node materials with the fields their callers set', () => {
    Object.assign(gpuHooks, hooks); // (registerGroundGPU fills the table once a page; the test before took them out)
    const geo = { parts: { petals: { positions: new Float32Array([0, 0.3, 0, 0.01, 0.3, 0, 0, 0.3, 0.01]), indices: new Uint32Array([0, 1, 2]) } } };
    const f = createFlecks(geo as never, { surface: { petal: '#ffee00' } } as never, 7)!;
    expect(isNode(f.material)).toBe(true);
    expect(f.material.userData.gcPix.value).toBeGreaterThan(0);
    const d = gpuHooks.groundData!(null, 0.9, true, 0, null) as unknown as { uniforms: Record<string, { value: unknown }>; side: number };
    expect(isNode(d)).toBe(true);
    expect(d.uniforms.uGcMode.value).toBe(0);
    expect(d.uniforms.uGcId.value).toBe(0);
    expect(d.side).toBe(THREE.DoubleSide);
  });
});
