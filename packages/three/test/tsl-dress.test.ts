// The tide dressing's hooks (tsl/dress.ts) build node materials in Node (construction only: Node has no WebGPU to
// compile them) that stand in for the classic stain and belt materials as dress.ts uses them: see-through layers that
// write no depth and sit in front of the rock by a polygon offset. And dressMesh takes them when the hooks are in the
// table, and the classic ones when it is empty, as on a WebGL page.
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import * as THREE from 'three';
import '@foliage/core/extras';
import { hooks } from '../src/tsl/skin';
import { gpuHooks } from '../src/gpu-hooks';
import { dressMesh } from '../src/dress';

const root = new URL('../../../plants/', import.meta.url);
const recipes: Record<string, unknown> = {};
for (const kind of readdirSync(root)) for (const id of readdirSync(new URL(`${kind}/`, root))) {
  const f = new URL(`${kind}/${id}/recipe.json`, root);
  if (existsSync(f)) recipes[id] = JSON.parse(readFileSync(f, 'utf8'));
}

/** A 1 m rounded box, standing on y = 0, named as a grown rock's part is. */
function rock() {
  const g = new THREE.SphereGeometry(0.5, 32, 16);
  g.translate(0, 0.5, 0);
  const host = new THREE.Group(), m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  m.name = 'bark';
  host.add(m);
  return host;
}

describe('TSL tide dressing (T-1116)', () => {
  afterEach(() => { delete gpuHooks.tideStain; delete gpuHooks.tideBelt; });

  it('registers the stain and the belts through the skin hooks', () => {
    expect(typeof hooks.tideStain).toBe('function');
    expect(typeof hooks.tideBelt).toBe('function');
  });

  it('builds the stain as a see-through layer with the classic uniform', () => {
    const m = hooks.tideStain!(1.5, -0.2);
    expect(m.isNodeMaterial).toBe(true);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect([m.polygonOffset, m.polygonOffsetFactor, m.polygonOffsetUnits]).toEqual([true, -2, -2]);
    expect(m.userData.uTide.value.toArray()).toEqual([1.5, -0.2]);
    expect(m.colorNode).toBeNull();
    expect(m.fwSurface).toBeTruthy();
  });

  for (const warm of [false, true]) {
    it(`builds the ${warm ? 'warm' : 'cold'} belts`, () => {
      const m = hooks.tideBelt!(warm);
      expect(m.isNodeMaterial).toBe(true);
      expect(m.name).toBe(warm ? 'foliage-tide-belt-warm' : 'foliage-tide-belt');
      expect([m.transparent, m.depthWrite, m.polygonOffsetFactor, m.polygonOffsetUnits]).toEqual([true, false, -3, -3]);
      expect(m.normalNode).toBeTruthy();
      expect(m.roughnessNode).toBeTruthy();
      // (what @foliage/export's sceneInput reads to bake a warm belt as warm)
      expect(m.customProgramCacheKey().endsWith('-warm')).toBe(warm);
    });
  }

  it('dressMesh takes the hooks when they are in the table, the classic materials when not', () => {
    const resolve = (id: string) => recipes[id];
    const classic = dressMesh(rock(), { resolve, tide: 0.8, low: 0.1, budget: 3000 });
    const layer = (d: THREE.Object3D, n: string) => (d.getObjectByName(n) as THREE.Mesh | undefined)?.material as THREE.Material & { isNodeMaterial?: boolean };
    expect(layer(classic, 'stain').isNodeMaterial).toBeFalsy();
    Object.assign(gpuHooks, hooks);
    const gpu = dressMesh(rock(), { resolve, tide: 0.8, low: 0.1, budget: 3000 });
    expect(layer(gpu, 'stain').isNodeMaterial).toBe(true);
    if (gpu.getObjectByName('belt')) expect(layer(gpu, 'belt').isNodeMaterial).toBe(true);
    // (the same dressing either way: the materials change, not what is laid out)
    expect(gpu.stats).toEqual(classic.stats);
    expect(gpu.placements.length).toBe(classic.placements.length);
    classic.dispose(); gpu.dispose();
  });
});
