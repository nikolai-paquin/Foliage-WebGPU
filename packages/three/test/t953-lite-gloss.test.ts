// T-953: the lite leaf material's highlight, for glossy leaves only (foliage.gloss over 0.5), from the detailed
// material's roughness and highlight cap; a leaf of default gloss keeps the shader it had.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { growGameLeaf } from '../../core/src/game';
import { createLeafNearPlant } from '../src/game';
import { liteSpecOf } from '../src/game-leaf';
import { leafGloss } from '../src/materials';

const read = (kind: string, id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const lite = (r: Recipe) => {
  const full = grow({ ...r, detail: 1 }), m = createLeafNearPlant(growGameLeaf(r, { budget: 3500, from: full }), r).parts.leaves!.material as THREE.MeshLambertMaterial;
  const lib = THREE.ShaderLib.lambert, s = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} };
  m.onBeforeCompile(s as never, undefined as never);
  return { m, s };
};

describe('lite leaf highlight (T-953)', () => {
  it('is none at default gloss and below, a broad capped lobe above', () => {
    for (const g of [0, 0.3, 0.45, 0.5]) expect(liteSpecOf(...(leafGloss(g) as [number, number]))).toBeNull();
    for (const g of [0.6, 0.8, 1]) {
      const [k, n, cap] = liteSpecOf(...(leafGloss(g) as [number, number]))!;
      expect(k).toBeGreaterThan(0); expect(n).toBeGreaterThanOrEqual(1); expect(n).toBeLessThan(12); expect(cap).toBeGreaterThan(0);
    }
  });
  it('a glossy recipe gets the highlight; a default one keeps the earlier shader', () => {
    const holly = lite(read('bush', 'holly')), oak = lite(read('tree', 'oak'));
    // (T-968 added a coverage fade for enlarged cluster cards, which appends its own key part where it applies)
    expect(holly.m.customProgramCacheKey()).toMatch(/^foliage-leaf-lite-1-gloss(-fade)?$/);
    expect(holly.s.fragmentShader).toContain('#define FW_LITE_GLOSS');
    expect(holly.s.uniforms.uLiteSpec).toBeTruthy();
    expect(oak.m.customProgramCacheKey()).toMatch(/^foliage-leaf-lite-1(-fade)?$/);
    expect(oak.s.fragmentShader).not.toContain('FW_LITE_GLOSS');
    expect(oak.s.fragmentShader).not.toContain('uLiteSpec');
  });
});
