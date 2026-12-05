// T-1150: the WebGPU leaf, blade and petal look their shadow up offset along the vertex normal, as WebGL's GLSL does,
// not along three's shaded (back-face-turned, normal-mapped) normal. Checks the hook is in place on each material and
// what it hands back per light. No GPU here: construction only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createWindUniforms } from '../src/wind';
import { hooks as leafHooks } from '../src/tsl/leaf';

const load = (path: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8'))) as Recipe;
const settings = { height: 10, sway: 0.5, flutter: 0.5, stiffness: 0.5 };

describe('TSL leaf shadow offset (T-1150)', () => {
  const made = {
    leaf: leafHooks.leaf!(load('tree/oak'), createWindUniforms(), settings, true, null),
    grass: leafHooks.grass!(load('grass/barley'), createWindUniforms(), settings),
    petal: leafHooks.petal!(load('flower/allium'), createWindUniforms(), settings),
  };
  for (const [name, m] of Object.entries(made)) {
    it(`${name}: carries its own shadow point and a getShadow hook`, () => {
      expect(m.receivedShadowPositionNode).toBeTruthy();
      expect(typeof m.contextNode?.value?.getShadow).toBe('function');
    });
  }
  it('hands back three\'s own shadowed colour for a light without a shadow, and a new node for one with', () => {
    const get = made.leaf.contextNode.value.getShadow;
    const plain = { isNode: true };
    expect(get({ shadowColorNode: plain, shadowNode: null })).toBe(plain);
    const light = new THREE.DirectionalLight();
    const out = get({ shadowColorNode: plain, shadowNode: { shadow: light.shadow } });
    expect(out).toBeTruthy();
    expect(out).not.toBe(plain);
  });
});
