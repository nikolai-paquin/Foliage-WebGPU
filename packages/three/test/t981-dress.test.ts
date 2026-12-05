// T-981, a rock dressed by its tide bands (dress.ts): instanced meshes, one per part per plant used, laid out the same
// way twice, inside the budget, with the bands' paint as one more draw call when there is a tide.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { grow, normalise } from '@foliage/core';
import { createPlant } from '../src/index';
import { dressMesh } from '../src/extras';

const read = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8'));
const resolve = (id: string) => { try { return read('aquatic', id); } catch { return undefined; } };

describe('dressMesh', () => {
  const r = normalise(read('rock', 'boulder')), rock = createPlant(grow(r), r, { textures: false });
  const a = dressMesh(rock, { resolve, tide: 1.2, budget: 40000, seed: 3, textures: false });
  it('is the same twice and keeps to its budget', () => {
    const b = dressMesh(rock, { resolve, tide: 1.2, budget: 40000, seed: 3, textures: false });
    expect(JSON.stringify(a.placements)).toBe(JSON.stringify(b.placements));
    expect(a.placements.length).toBeGreaterThan(20);
    const stain = a.getObjectByName('stain') as THREE.Mesh;
    expect(stain).toBeTruthy();
    expect(a.stats.triangles - stain.geometry.index!.count / 3).toBeLessThanOrEqual(40000);
  });
  it('draws one instanced mesh per part per plant used', () => {
    const meshes = a.children.filter((o) => (o as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
    // (T-984: the paint and the belts are instanced meshes of one instance too)
    expect(meshes.length).toBe(a.stats.calls);
    const keys = meshes.map((m) => `${m.userData.plant}:${m.name}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(meshes.filter((m) => m.name === 'bark').reduce((n, m) => n + m.count, 0)).toBe(a.stats.instances);
  });
  it('under water with no tide: no paint, warm-sea plants, and an unknown id left out', () => {
    const d = dressMesh(rock, { resolve, tide: 0, low: 3, sea: 'warm', seed: 3, textures: false, plants: [{ id: 'nothing', group: 'coral' }, { id: 'brain-coral', group: 'coral', scale: [0.3, 0.5] }] });
    expect(d.getObjectByName('stain')).toBeUndefined();
    expect(d.placements.every((p) => p.plant === 'brain-coral')).toBe(true);
    expect(d.placements.length).toBeGreaterThan(0);
  });
});
