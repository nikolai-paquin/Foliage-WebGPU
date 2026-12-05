// T-919: a recipe naming a shipped mesh is exported as that file (its bytes unchanged) and its collision shapes are
// fitted to the file's finest level.
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { normalise } from '@foliage/core';
import '@foliage/core/extras';
import { shippedMeshName, shippedResult, shippedGeometry } from '../src/shipped';
import { colliders } from '../src/collider';

const FILE = join(__dirname, '../../../assets/mesh/driftwood/driftwood-root.glb');
const recipe = JSON.parse(readFileSync(join(__dirname, '../../../plants/log/driftwood-root/recipe.json'), 'utf8'));

describe.runIf(existsSync(FILE))('shipped meshes', () => {
  const glb = new Uint8Array(readFileSync(FILE));
  it('names the mesh, or none', () => {
    expect(shippedMeshName(recipe)).toBe('driftwood/driftwood-root');
    expect(shippedMeshName({ structure: { mesh: 'none' } })).toBeNull();
    expect(shippedMeshName({ structure: {} })).toBeNull();
  });
  it('hands the file over unchanged, with its three levels', () => {
    const r = shippedResult(glb);
    expect(r.glb).toBe(glb);
    expect(r.lods.map((l) => l.detail)).toEqual([1, 0.4, 0.1]);
    expect(r.lods[0].triangles).toBeLessThanOrEqual(8000);
  });
  it('fits colliders to the finest level, inside its bounds', () => {
    const g = shippedGeometry(glb), set = colliders(normalise(recipe), { geometry: g });
    expect(set.shapes.length).toBeGreaterThan(0);
    for (const s of set.shapes) if (s.type === 'hull') for (let i = 0; i < s.vertices.length; i += 3) {
      expect(s.vertices[i + 1]).toBeGreaterThanOrEqual(g.bounds.min[1] - 0.01);
      expect(s.vertices[i + 1]).toBeLessThanOrEqual(g.bounds.max[1] + 0.01);
    }
  });
});

// T-930: the shipped files' new core layout (float positions, no node transform) and the first, quantised layout both
// read; the levels' triangles are what the file holds.
import { tinyGlb } from '../../three/test/t919-tiny-glb';
import { shippedLevels } from '../src/shipped';
describe('shippedLevels reads each accessor as it is declared', () => {
  for (const q of [false, true]) it(q ? 'quantised' : 'float', () => {
    const l = shippedLevels(new Uint8Array(tinyGlb(q)))[0], want = [0, 0, 0, 1, 0, 0, 0, 2, 0];
    l.positions.forEach((x, i) => expect(x).toBeCloseTo(want[i], 3));
    expect(Array.from(l.indices)).toEqual([0, 1, 2]);
  });
});
