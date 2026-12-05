// The WebGPU bark (tsl/bark.ts) is made in Node without throwing (there is no GPU here, so it is only constructed, not
// compiled), stands in for the classic material with the same uniform objects, and its WGSL text comes out of the
// preprocessor with no directive or macro name left in it, for every bark kind, with and without a scan.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createWindUniforms, windSettingsOf } from '../src/index';
import { createBarkNodeMaterial } from '../src/tsl/bark';
import { barkSource } from '../src/tsl/bark-wgsl';
import { preprocess } from '../src/tsl/bark-pre';

const read = (p: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/${p}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const settings = (r: Recipe) => windSettingsOf({ bounds: { min: [0, 0, 0], max: [1, 10, 1] } } as never, r);
const pack = () => ({ color: new THREE.Texture(), normal: new THREE.Texture(), data: new THREE.Texture() });

describe('WebGPU bark material', () => {
  for (const id of ['oak', 'birch', 'london-plane', 'scots-pine', 'beech', 'snowy-birch', 'mossy-oak']) {
    it(`builds a node material for ${id}`, () => {
      const r = read(`tree/${id}`), wind = createWindUniforms();
      const m = createBarkNodeMaterial(r, wind, settings(r)) as THREE.Material & { isNodeMaterial?: boolean };
      expect(m.isNodeMaterial).toBe(true);
      expect(m.userData.wind.uBarkScale).toBeTruthy();
      // (the wind's shared objects are the page's own, so updateWind still drives it)
      expect(m.userData.wind.uTime).toBe(wind.uTime);
    });
  }
  it('builds the scanned oak', () => {
    const r = read('tree/oak');
    const m = createBarkNodeMaterial(r, createWindUniforms(), settings(r), true, pack()) as THREE.Material;
    expect(m.userData.classicKey).toContain('-scan');
  });
  it('builds the plain bark (no textures)', () => {
    const r = read('tree/oak');
    const m = createBarkNodeMaterial(r, createWindUniforms(), settings(r), false) as THREE.Material & { isNodeMaterial?: boolean };
    expect(m.isNodeMaterial).toBe(true);
  });
  it('leaves no directive or macro in the WGSL', () => {
    for (let t = 0; t < 8; t++) for (const scan of [false, true]) for (const extra of [{}, { FW_SKIN: "" }, { FW_SNOW: "", FW_FADE: "" }] as Record<string, string>[]) {
      const defs: Record<string, string> = { FW_BARK: String(t), ...extra, ...(scan ? { FW_SCAN: '' } : {}) };
      const s = barkSource(defs, scan), all = s.module + s.entry + Object.values(s.getters).join('');
      expect(all).not.toMatch(/^\s*#/m);
      expect(all).not.toMatch(/\b(FW_[A-Z]+|TP0?|TA0?|ARGS)\b/);
      expect((all.match(/fn barkH\(/g) ?? []).length).toBe(1);
    }
  });
  it('preprocesses conditions as C does', () => {
    const src = '#define A 2\n#if A == 2 && !defined(B)\nyes A\n#elif 1\nno\n#else\nno\n#endif\n#ifdef B\nno\n#endif';
    expect(preprocess(src, {}).trim()).toBe('yes 2');
  });
});
