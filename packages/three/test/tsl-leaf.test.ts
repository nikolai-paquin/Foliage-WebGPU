// The WebGPU leaf, blade, petal, depth and wind hooks (tsl/leaf.ts, tsl/wind.ts) build their node materials in Node
// without throwing. There is no GPU here, so nothing is compiled: this checks construction and the fields callers read.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createWindUniforms } from '../src/wind';
import { hooks as leafHooks } from '../src/tsl/leaf';
import { hooks as windHooks, windNodes } from '../src/tsl/wind';

const load = (path: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8'))) as Recipe;
const settings = { height: 10, sway: 0.5, flutter: 0.5, stiffness: 0.5 };

describe('TSL leaf hooks', () => {
  it('builds the oak leaf as a cut-out, two-sided node material carrying the wind', () => {
    const shared = createWindUniforms();
    const m = leafHooks.leaf!(load('tree/oak'), shared, settings, false, null);
    expect(m.isNodeMaterial).toBe(true);
    expect(m.side).toBe(THREE.DoubleSide);
    expect(m.userData.leafCard).toBe(true);
    expect(m.userData.wind.uTime).toBe(shared.uTime);
    expect(m.positionNode).toBeTruthy();
    expect(m.outputNode).toBeTruthy();
  });
  it('builds the oak leaf with its painted atlas: cut out at 0.5, the atlas kept off `map`', () => {
    const m = leafHooks.leaf!(load('tree/oak'), createWindUniforms(), settings, true, null);
    expect(m.alphaTest).toBe(0.5);
    expect(m.map).toBeFalsy();
    expect(m.normalNode).toBeTruthy();
    expect(m.userData.textures.length).toBe(2);
  });
  it('carries the impostor bake\'s calmer colour (FW_BAKE), chosen by userData.fwBake with its own program key', () => {
    const m = leafHooks.leaf!(load('tree/oak'), createWindUniforms(), settings, true, null);
    expect(m.bakeColour).toBeTruthy();
    expect(m.bakeColour).not.toBe(m.surfaceColour);
    const plain = m.customProgramCacheKey();
    m.userData.fwBake = true;
    expect(m.customProgramCacheKey()).not.toBe(plain);
    delete m.userData.fwBake;
    expect(m.customProgramCacheKey()).toBe(plain);
  });
  it('builds a snowy and an autumn plant', () => {
    for (const id of ['tree/snowy-birch', 'tree/beech-autumn', 'tree/oak-winter']) {
      const m = leafHooks.leaf!(load(id), createWindUniforms(), settings, false, null);
      expect(m.isNodeMaterial).toBe(true);
    }
  });
  it('builds grass blades and petals', () => {
    const g = leafHooks.grass!(load('grass/barley'), createWindUniforms(), settings);
    const p = leafHooks.petal!(load('flower/allium'), createWindUniforms(), settings);
    for (const m of [g, p]) {
      expect(m.isNodeMaterial).toBe(true);
      expect(m.side).toBe(THREE.DoubleSide);
      expect(m.colorNode).toBeTruthy();
    }
    expect(leafHooks.depth!(createWindUniforms(), settings, true).positionNode).toBeTruthy();
  });
  it('turns a classic material into a node material with the wind', () => {
    const shared = createWindUniforms();
    const m = windHooks.wind!(new THREE.MeshStandardMaterial({ color: 0x336699, roughness: 0.6, side: THREE.DoubleSide }), shared, settings);
    expect(m.isNodeMaterial).toBe(true);
    expect(m.color.getHex()).toBe(0x336699);
    expect(m.side).toBe(THREE.DoubleSide);
    expect(m.positionNode).toBeTruthy();
    const w = windNodes(shared, settings);
    expect(w.own.uHeight.value).toBe(10);
  });
});
