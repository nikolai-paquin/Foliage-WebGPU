// The museum stage (stage.ts) on three.js's WebGPURenderer. Making a WebGPU renderer is asynchronous (the adapter and
// device are asked for), so this returns a promise; where WebGPU is missing, or the device cannot be had, it gives
// null and throws nothing, as createStage does where WebGL is missing. It never falls back to WebGL by itself: the
// caller decides (the studio keeps createStage beside it).
import type * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, ShadowNodeMaterial, WebGPURenderer } from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildStage, type Stage, type StageOptions } from './index';
import { adoptPlain } from './gpu-plain';
import { ownOutput, withOutput } from './tsl/output';
import { registerGPU } from './tsl/register';

type Gpu = { requestAdapter(o?: { powerPreference?: string }): Promise<unknown> };

/** Whether this browser gives a WebGPU adapter (false, never a throw, where it does not). */
export async function webgpuAvailable(): Promise<boolean> {
  try {
    const gpu = (globalThis.navigator as { gpu?: Gpu } | undefined)?.gpu;
    return !!gpu && !!(await gpu.requestAdapter({ powerPreference: 'high-performance' }));
  } catch {
    return false;
  }
}

/** Builds a stage inside `container`, drawn through WebGPU. Resolves to null where WebGPU is not available. */
export async function createStageGPU(container: HTMLElement, options: StageOptions = {}): Promise<Stage | null> {
  if (!(await webgpuAvailable())) return null;
  let renderer: WebGPURenderer;
  try {
    renderer = new WebGPURenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    await renderer.init();
    // (three.js quietly takes its WebGL 2 backend when the device fails: that is not what was asked for)
    if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { renderer.dispose(); return null; }
  } catch {
    return null;
  }
  ownOutput(renderer);
  registerGPU();
  return buildStage(container, options, {
    renderer: renderer as unknown as THREE.WebGLRenderer, gpu: true, msaa: renderer.samples > 1,
    basic: (p) => withOutput(new MeshBasicNodeMaterial(p)) as unknown as THREE.MeshBasicMaterial,
    shadow: (p) => withOutput(new ShadowNodeMaterial(p)) as unknown as THREE.ShadowMaterial,
    adopt: (object) => adoptPlain(renderer, object),
    environment() {
      const pmrem = new PMREMGenerator(renderer), room = new RoomEnvironment();
      const tex = pmrem.fromScene(room, 0.04, 0.1, 100, { size: 128 }).texture;
      room.dispose();
      pmrem.dispose();
      return tex;
    },
  });
}
