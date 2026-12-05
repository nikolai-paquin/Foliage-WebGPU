// The WebGPU entry where there is no WebGPU (Node has none): it must answer null and never throw, as the library
// promises for a missing renderer.
import { describe, expect, it } from 'vitest';
import { createStageGPU, webgpuAvailable } from '../src/gpu';

describe('@foliage/three/gpu without WebGPU', () => {
  it('says WebGPU is not available', async () => {
    expect(await webgpuAvailable()).toBe(false);
  });
  it('gives null for the stage instead of throwing', async () => {
    expect(await createStageGPU(null as unknown as HTMLElement)).toBeNull();
  });
});
