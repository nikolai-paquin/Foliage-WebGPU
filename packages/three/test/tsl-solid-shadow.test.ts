// T-1152: the WebGPU bark, skin, solid and tide dressing look their shadow up offset along the vertex normal, as
// WebGL's GLSL does, not along three's shaded (bumped, back-face-turned) normal (tsl/leaf.ts vertexNormalShadowBias).
// Checks the hook is in place on each material. No GPU here: construction only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalise, type Recipe } from '@foliage/core';
import '@foliage/core/extras';
import { createWindUniforms } from '../src/wind';
import { hooks } from '../src/tsl/skin';
import { createBarkNodeMaterial } from '../src/tsl/bark';

const load = (path: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8'))) as Recipe;
const settings = { height: 1, sway: 0.3, flutter: 0.3, stiffness: 1 } as never;

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('TSL shadow offset along the vertex normal beyond the leaf (T-1152)', () => {
  const made: Record<string, any> = {
    'bark (oak)': createBarkNodeMaterial(load('tree/oak'), createWindUniforms(), settings),
    'skin (barrel-cactus)': hooks.skin!(load('succulent/barrel-cactus'), createWindUniforms(), settings),
    'solid (bracket)': hooks.solid!(load('fungus/bracket')),
    'tide stain': hooks.tideStain!(1, 0),
    'tide belt': hooks.tideBelt!(false),
  };
  for (const [name, m] of Object.entries(made)) {
    it(`${name}: carries its own shadow point and a getShadow hook`, () => {
      expect(m.receivedShadowPositionNode).toBeTruthy();
      expect(typeof m.contextNode?.value?.getShadow).toBe('function');
    });
  }
});
