// @foliage/three/gpu: the stage drawn by three.js's WebGPURenderer. A separate entry, so a page that stays on WebGL
// never loads `three/webgpu`.
export { createStageGPU, webgpuAvailable } from './stage-gpu';
export { adoptPlain } from './gpu-plain';
export { ownOutput, withOutput, screenOutput } from './tsl/output';
export { registerGPU } from './tsl/register';
export { registerWorldGPU } from './tsl/world';
export { registerGameGPU } from './tsl/game';
export { registerGroundGPU } from './tsl/ground';
