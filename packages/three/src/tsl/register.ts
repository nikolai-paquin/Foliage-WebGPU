// Fills the hook table (gpu-hooks.ts) with every ported piece. Called when a WebGPU stage or renderer is made.
// Each piece owns its own file and its `hooks`; this file only gathers them.
import { gpuHooks } from '../index';
import { hooks as wind } from './wind';
import { hooks as leaf } from './leaf';
import { hooks as bark } from './bark';
import { hooks as skin } from './skin';
import { hooks as water } from './water';
import { hooks as field } from './field';
import { registerWorldGPU } from './world';
import { registerGameGPU } from './game';
import { registerGroundGPU } from './ground';

let done = false;
/** Turns the page's material factories over to their TSL versions (once; calling again does nothing). */
export function registerGPU(): void {
  if (done) return;
  done = true;
  Object.assign(gpuHooks, wind, leaf, bark, skin, water, field);
  // (the forest's fade and the impostor, then the game tier: their own files and hook names, the same table)
  registerWorldGPU();
  registerGameGPU();
  registerGroundGPU();
}
