// T-947: the leaf near form on three.js (createLeafNearPlant, @foliage/three/game): the thinned detailed plant drawn by
// the detailed tier's own leaf and bark materials (the same program keys as the detailed plant's), its bark's relief
// march off, at most three draw calls; with `bark: 'picture'` the bark wears the game tier's tiling picture instead.
// T-948: by default the leaves wear the game tier's lighter leaf material (game-leaf.ts) on the same atlas and wind.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { growGameLeaf } from '../../core/src/game';
import { createLeafNearPlant } from '../src/game';
import { createPlant } from '../src/index';

const oak = normalise(JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/tree/oak/recipe.json', import.meta.url)), 'utf8')) as Recipe);
const full = grow({ ...oak, detail: 1 }), geo = growGameLeaf(oak, { budget: 12000, from: full });
const key = (m: THREE.Mesh | undefined) => (m!.material as THREE.Material).customProgramCacheKey();

describe('leaf near form (T-947)', () => {
  it('wears the detailed materials, relief off, in at most three draw calls', () => {
    const p = createLeafNearPlant(geo, oak, { leaf: 'detailed' }), d = createPlant(full, oak, { barkRelief: 'none' });
    expect(Object.values(p.parts).filter(Boolean).length).toBeLessThanOrEqual(3);
    expect(key(p.parts.leaves)).toBe(key(d.parts.leaves));
    expect(key(p.parts.bark)).toBe(key(d.parts.bark));
    expect(p.parts.leaves!.geometry.index!.count / 3 + p.parts.bark!.geometry.index!.count / 3).toBe(geo.stats.triangles);
  });
  it('wears the lighter leaf material by default, on the detailed atlas and wind uniforms', () => {
    const p = createLeafNearPlant(geo, oak), d = createPlant(full, oak), m = p.parts.leaves!.material as THREE.MeshLambertMaterial;
    // (T-968: '-fade', the coverage fade, on any thinned form whose leaves are enlarged)
    expect(key(p.parts.leaves)).toBe('foliage-leaf-lite-1-fade');
    expect(m.type).toBe('MeshLambertMaterial');
    expect(m.map).toBe((d.parts.leaves!.material as THREE.MeshStandardMaterial).map);
    expect((m.userData.wind as { uWindTime?: unknown }).uWindTime ?? Object.keys(m.userData.wind).length).toBeTruthy();
    expect(m.alphaTest).toBe(0.5);
  });
  it("with bark 'picture' wears the game tier's bark picture", () => {
    const p = createLeafNearPlant(geo, oak, { bark: 'picture' });
    expect(key(p.parts.bark)).toBe('foliage-leafnear-bark-1');
    expect((p.parts.bark!.material as THREE.MeshStandardMaterial).map).toBeTruthy();
  });
});

// T-968: the lite material's coverage match, on for enlarged leaves only, with the scale each drawn leaf is at.
describe('coverage fade (T-968)', () => {
  it('is off for the detailed plant drawn as it is and on, with its scale, for a thinned one', async () => {
    const { createLeafLiteMaterial } = await import('../src/game-leaf');
    const d = createPlant(full, oak), base = d.parts.leaves!.material as THREE.MeshStandardMaterial;
    expect(createLeafLiteMaterial(base).customProgramCacheKey()).toBe('foliage-leaf-lite-1');
    const p = createLeafNearPlant(geo, oak), m = p.parts.leaves!.material as THREE.Material;
    const s = geo.leafForm.leaves!.scale;
    expect((m.userData.lite as Record<string, { value: number }>).uLiteScale.value).toBeCloseTo(s, 6);
  });
});
