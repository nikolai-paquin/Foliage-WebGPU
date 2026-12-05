// T-1135: registerGPU (tsl/register.ts) fills the hook table with every ported piece. A hook that is not a function
// would make a classic factory throw on a WebGPU page ("gpuHooks.x is not a function") instead of falling back, and a
// page may call registerGPU more than once (the stage, then a page that registers again), so both are checked here.
// Only the table is checked: building node materials needs no GPU, but compiling them does.
import { afterAll, describe, expect, it } from 'vitest';
import { gpuHooks } from '../src/index';
import { registerGPU } from '../src/tsl/register';

describe('registerGPU', () => {
  const before = new Set(Object.keys(gpuHooks));
  afterAll(() => { for (const k of Object.keys(gpuHooks)) if (!before.has(k)) delete gpuHooks[k]; });

  it('fills the table with functions only', () => {
    registerGPU();
    const names = Object.keys(gpuHooks).filter((k) => !before.has(k));
    // (the base pieces at least: leaf, bark, wind; the others add theirs)
    expect(names).toEqual(expect.arrayContaining(['leaf', 'bark', 'wind']));
    for (const k of names) expect(typeof gpuHooks[k], `hook ${k}`).toBe('function');
  });

  it('can be called twice without throwing, and leaves the same hooks', () => {
    const first = { ...gpuHooks };
    expect(() => registerGPU()).not.toThrow();
    expect(Object.keys(gpuHooks).sort()).toEqual(Object.keys(first).sort());
    for (const k of Object.keys(first)) expect(gpuHooks[k]).toBe(first[k]);
  });
});
