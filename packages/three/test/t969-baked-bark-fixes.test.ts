// T-969: the baked bark's fixes. Papery bark's tile is read by place in the hex triangle alone (a blend toward the
// higher reading dropped its sunk black marks), its broad patches and the albedo's cap are left out of the bake and
// laid on per pixel, the weathering's slow noises are per vertex, and furrowed and stringy bark's hex grid has a vertex
// every two tiles along. Every patch must find its text, or the bake would quietly bake the term again.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createBarkMaterial } from '../src/materials';
import { BARK_TYPES } from '../src/bark';
import { createWindUniforms } from '../src/wind';
import { BAKE_NEUTRAL, useGameBark } from '../src/game-detailed-bark';

useGameBark();
const settings = { height: 1, sway: 0.5, flutter: 0.5, stiffness: 0.5 };
const tree = (barkType: string) => normalise({ version: 1, id: 't', kind: 'tree', seed: 3, surface: { barkType } } as never) as Recipe;
const shaders = (m: THREE.Material) => {
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  (m.onBeforeCompile as (s: typeof sh) => void)(sh);
  return sh;
};

describe('baked bark fixes (T-969)', () => {
  it("the bake leaves out papery bark's patches and every kind's albedo cap, each patch finding its text", () => {
    const papery = shaders(createBarkMaterial(tree('papery'), createWindUniforms(), settings, true, null)).fragmentShader;
    for (const a of ['vec3 c = mix(uBarkTop, uBarkAccent, smoothstep(0.35, 0.7, gId));', 'c *= 0.88 + 0.12 * fwN(gBarkQ0 * vec2(10.0, 3.0), 10.0 * gK);']) {
      expect(BAKE_NEUTRAL.some(([x]) => x === a)).toBe(true);
      expect(papery.includes(a)).toBe(true);
    }
    for (const t of BARK_TYPES) expect(shaders(createBarkMaterial(tree(t), createWindUniforms(), settings, true, null)).fragmentShader.includes('diffuseColor.rgb *= min(c, vec3(uBarkCap)) * lf;')).toBe(true);
  });

  it('the cheap shader caps after its layers, weathers per vertex, and reads papery and furrowed bark its own way', () => {
    for (const t of BARK_TYPES) {
      const s = shaders(createBarkMaterial(tree(t), createWindUniforms(), settings, true, null, null, 'baked'));
      expect(s.fragmentShader).toMatch(/diffuseColor\.rgb \*= min\(col, vec3\(uBarkCap\)\) \* lf;/);
      expect(s.vertexShader).toMatch(/varying vec3 vGameWt;/);
      expect(s.vertexShader).toMatch(/vGameWt = vec3\(fwN/);
      expect(s.fragmentShader).toMatch(/#if FW_BARK == 2\n {2}\/\/ \(papery bark, T-969/);
      expect(s.fragmentShader).toMatch(/#if FW_BARK == 0 \|\| FW_BARK == 4\n {2}vec2 p = t \* vec2\(2\.0, 0\.5\);/);
    }
  });
});
