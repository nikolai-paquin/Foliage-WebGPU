// The game tier's WebGPU hooks (tsl/game.ts) build their node materials in Node without throwing, and the classic
// factories hand over to them once registerGameGPU() has run. No GPU here: construction and the fields callers read.
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { growGameLeaf, growGame } from '@foliage/core/game';
import { gpuHooks } from '../src/index';
import { createWindUniforms } from '../src/wind';
import { registerGPU } from '../src/tsl/register';
import { registerGameGPU, scaleDerivatives } from '../src/tsl/game';
import { createLeafNearPlant, createGamePlant, createLeafLiteMaterial } from '../src/game';

const load = (path: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8'))) as Recipe;
const keep = { ...gpuHooks };
registerGPU();
registerGameGPU();
afterAll(() => { for (const k of Object.keys(gpuHooks)) delete gpuHooks[k]; Object.assign(gpuHooks, keep); });

describe('TSL game hooks', () => {
  const recipe = load('tree/oak'), full = grow({ ...recipe, detail: 1 });
  it('the leaf near form wears the lite node leaf, two-sided, cut out at 0.5, in the detailed leaf\'s wind', () => {
    const p = createLeafNearPlant(growGameLeaf(recipe, { budget: 12000, from: full }), recipe, { bark: 'detailed' });
    const m = p.parts.leaves!.material as THREE.Material & { isNodeMaterial?: boolean; positionNode?: unknown };
    expect(m.isNodeMaterial).toBe(true);
    expect(m.name).toBe('foliage-leaf-lite');
    expect(m.side).toBe(THREE.DoubleSide);
    expect(m.alphaTest).toBe(0.5);
    expect(m.userData.leafCard).toBe(true);
    expect(m.userData.wind.uTime).toBe(p.wind.uTime);
    expect(m.positionNode).toBeTruthy();
  });
  it('the lite leaf takes the coverage match and the glossy highlight', () => {
    const holly = load('tree/holly-tree'), w = createWindUniforms();
    const det = gpuHooks.leaf!(holly, w, { height: 8, sway: 0.5, flutter: 0.5, stiffness: 0.5 }, true, null);
    const m = createLeafLiteMaterial(det, undefined, undefined, 2.5);
    expect((m as unknown as { fwFade: unknown }).fwFade).toBeTruthy();
    expect((m as unknown as { fwTerms: { spec: unknown } }).fwTerms.spec).toBeTruthy();
  });
  it('the lite leaf takes the detailed leaf\'s snow and its base colour (a leaf pack\'s tint) from the same objects (T-1149)', () => {
    const snowy = load('tree/snowy-oak'), w = createWindUniforms();
    const det = gpuHooks.leaf!(snowy, w, { height: 8, sway: 0.5, flutter: 0.5, stiffness: 0.5 }, true, null);
    const m = createLeafLiteMaterial(det);
    // (the same uniform object, so a change of snow on the detailed leaf moves the lite one too)
    expect(m.userData.wind.uSnow).toBeTruthy();
    expect(m.userData.wind.uSnow).toBe(det.userData.wind.uSnow);
    // (the detailed node leaf hands over its base colour node: white under a painted atlas, the pack's tint under a pack)
    expect(det.userData.leafBase).toBeTruthy();
    const plain = createLeafLiteMaterial(gpuHooks.leaf!(recipe, w, { height: 8, sway: 0.5, flutter: 0.5, stiffness: 0.5 }, true, null));
    expect(plain.userData.wind.uSnow).toBeUndefined();
  });
  it('the game plant\'s cards and bark are node materials with the wind; two draw calls', () => {
    const g = createGamePlant(growGame(recipe, { level: 'near', quality: 'high', from: full }), recipe);
    for (const k of ['bark', 'leaves'] as const) {
      const m = g.parts[k].material as THREE.Material & { isNodeMaterial?: boolean; positionNode?: unknown };
      expect(m.isNodeMaterial).toBe(true);
      expect(m.positionNode).toBeTruthy();
      expect(g.parts[k].customDepthMaterial).toBeUndefined();
    }
    let n = 0; g.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; });
    expect(n).toBe(2);
  });
  it('the bake copies draw at the atlas coordinate and write the base colour', () => {
    const bake = gpuHooks.gameBake!() as { material(m: THREE.Material, k: string, mode: string): THREE.Material & { vertexNode?: unknown; outputNode?: unknown } };
    const bark = gpuHooks.bark!(recipe, createWindUniforms(), { height: 10, sway: 0.5, flutter: 0.5, stiffness: 0.5 }) as THREE.Material;
    for (const mode of ['colour', 'surface']) {
      const c = bake.material(bark, 'atlas', mode);
      expect(c.vertexNode).toBeTruthy();
      expect(c.outputNode).toBeTruthy();
      expect(c).not.toBe(bark);
    }
  });
  it('the card bake scales every derivative in the WGSL by the bake\'s screen scale, brackets matched', () => {
    const code = 'let a = dpdx(v.xy); let b = fwidth(max(t.a, f(1.0, 2.0))); let c = textureSampleGrad(m, s, uv, dpdx(uv), dpdy(uv * (1.0 + k))); let my_dpdx = 1.0;';
    const out = scaleDerivatives(code, 'object.fwBakePx');
    expect(out).toBe('let a = (dpdx(v.xy) * object.fwBakePx); let b = (fwidth(max(t.a, f(1.0, 2.0))) * object.fwBakePx); let c = textureSampleGrad(m, s, uv, (dpdx(uv) * object.fwBakePx), (dpdy(uv * (1.0 + k)) * object.fwBakePx)); let my_dpdx = 1.0;');
  });
  it('the card bake copies take the screen scale; the other copies do not', () => {
    const bake = gpuHooks.gameBake!() as { material(m: THREE.Material, k: string, mode: string, px?: { value: number }): THREE.Material & { build?: unknown } };
    const bark = gpuHooks.bark!(recipe, createWindUniforms(), { height: 10, sway: 0.5, flutter: 0.5, stiffness: 0.5 }) as THREE.Material;
    expect(Object.prototype.hasOwnProperty.call(bake.material(bark, 'albedo', 'colour', { value: 3 }), 'build')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(bake.material(bark, 'albedo', 'colour'), 'build')).toBe(false);
  });
  it('the lite leaf and the low cards take the room\'s irradiance as WebGL\'s Lambert does', () => {
    const p = createLeafNearPlant(growGameLeaf(recipe, { budget: 12000, from: full }), recipe, { bark: 'detailed' });
    const m = p.parts.leaves!.material as unknown as { setupEnvironment(b: unknown): unknown };
    expect(m.setupEnvironment({ environmentNode: null })).toBeNull();
    expect((m.setupEnvironment({ environmentNode: {} }) as { isLightingNode?: boolean }).isLightingNode).toBe(true);
    const low = createGamePlant(growGame(recipe, { level: 'near', quality: 'low', from: full }), recipe);
    for (const k of ['bark', 'leaves'] as const) {
      const lm = low.parts[k].material as unknown as { setupEnvironment(b: unknown): unknown };
      expect((lm.setupEnvironment({ environmentNode: {} }) as { isLightingNode?: boolean }).isLightingNode).toBe(true);
    }
  });
  it('the baked bark quality answers with the tiled node bark under WebGPU, flat until baked, with its bake ways in', async () => {
    const { createPlant } = await import('../src/plant');
    await import('../src/game-detailed-bark');
    for (const id of ['tree/oak', 'tree/birch', 'tree/beech']) {
      const r = load(id), p = createPlant(grow({ ...r, detail: 0.3 }), r, { barkQuality: 'baked' });
      const m = p.parts.bark!.material as THREE.Material & { isNodeMaterial?: boolean };
      expect(m.isNodeMaterial).toBe(true);
      expect(m.name).toBe('foliage-gamebark');
      expect(typeof m.userData.barkBake).toBe('function');
      expect(typeof m.userData.barkKick).toBe('function');
      expect(m.userData.barkGame.uTileC.value).toBeTruthy();
      expect(m.userData.barkTile).toBeUndefined();
      // (each its own program, or look-alike materials would share the first one's uniforms)
      expect(m.customProgramCacheKey()).toMatch(/^foliage-gamebark-gpu-foliage-bark-m4-/);
    }
  });
  it('the tile bake\'s neutral edits each find their line in the detailed bark\'s WGSL; the cheap bark\'s WGSL is complete', async () => {
    const { BAKE_NEUTRAL_WGSL, gameBarkNoiseGPU, gameBarkSource, viewArgs } = await import('../src/tsl/game-bark-tile');
    const { barkSource } = await import('../src/tsl/bark-wgsl');
    expect(gameBarkNoiseGPU).toBe(true);
    const texts: string[] = [];
    for (let k = 0; k < 8; k++) for (const skin of [false, true]) {
      const s = barkSource({ FW_BARK: String(k), ...(skin ? { FW_SKIN: '' } : {}) }, false);
      texts.push(s.module + s.entry);
      const g = gameBarkSource({ FW_BARK: String(k), FW_HEX: '', ...(skin ? { FW_SKIN: '' } : {}) }, k % 2 === 0);
      expect(g.module).not.toMatch(/#\s*(if|ifdef|endif|define)|FW_BARK|FW_FADE_AT/);
      expect(g.vertex).not.toMatch(/#\s*(if|endif)|FW_BARK/);
    }
    for (const [a] of BAKE_NEUTRAL_WGSL) expect(texts.some((t) => (typeof a === 'string' ? t.includes(a) : new RegExp(a.source).test(t)))).toBe(true);
    expect(viewArgs('a = positionView;\n  fwBarkRes = fwBark( u, v_positionView, normalViewGeometry, f );')).toBe('a = positionView;\n  fwBarkRes = fwBark( u, fwTileV, fwTileN, f );');
  });
});
