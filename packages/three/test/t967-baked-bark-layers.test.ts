// T-967: the baked bark's tile holds only what does not depend on place on the tree. The bake's copy of the detailed
// shader sets the place-dependent terms neutral (each patch must find its text, or the bake would quietly bake them
// again); the cheap shader lays them on from the detailed shader's own noise. At most one tile is baked a frame, and
// prepareGameBark bakes them ahead, one a frame.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { createBarkMaterial } from '../src/materials';
import { BARK_TYPES } from '../src/bark';
import { createPlant } from '../src/plant';
import { createWindUniforms } from '../src/wind';
import { BAKE_NEUTRAL, barkTileStats, gameBarkNoise, prepareGameBark, useGameBark } from '../src/game-detailed-bark';

useGameBark();
const settings = { height: 1, sway: 0.5, flutter: 0.5, stiffness: 0.5 };
const tree = (barkType: string, extra: object = {}) => normalise({ version: 1, id: 't', kind: 'tree', seed: 3, surface: { barkType, lichen: 0.3, ...extra } } as never) as Recipe;
const text = (m: THREE.Material) => {
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  (m.onBeforeCompile as (s: typeof sh) => void)(sh);
  return sh.fragmentShader;
};
const vtext = (m: THREE.Material) => {
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  (m.onBeforeCompile as (s: typeof sh) => void)(sh);
  return sh.vertexShader;
};
const renderer = () => ({
  info: { render: { frame: 0 } }, extensions: { has: () => false }, autoClear: true, shadowMap: { enabled: true },
  getRenderTarget: () => null, setRenderTarget() {}, getClearColor: (c: THREE.Color) => c, getClearAlpha: () => 1, setClearColor() {},
  render() {}, readRenderTargetPixels(_t: unknown, _x: number, _y: number, _w: number, _h: number, b: Uint8Array) { b.fill(128); },
}) as unknown as THREE.WebGLRenderer;

describe('baked bark layers (T-967)', () => {
  it('every neutral patch finds its text in the detailed bark it is meant for', () => {
    const texts = BARK_TYPES.map((t) => text(createBarkMaterial(tree(t), createWindUniforms(), settings, true, null)));
    // (the skin, beech's drawn bark, is the smooth kind with a pack named; its text from a pack-less smooth bark with the skin define)
    for (const [a] of BAKE_NEUTRAL) expect(texts.some((f) => (typeof a === 'string' ? f.includes(a) : new RegExp(a.source).test(f))) || /blot|spot/.test(String(a)), String(a)).toBe(true);
    // (the weathering, in every kind)
    for (const f of texts) expect(f.includes('vec3 wt = barkWeather(ang, mw);')).toBe(true);
  });

  it('the cheap shader carries the detailed noise and lays the weathering, lichen and moss on per pixel', () => {
    expect(gameBarkNoise).toBe(true);
    for (const t of BARK_TYPES) {
      const f = text(createBarkMaterial(tree(t), createWindUniforms(), settings, true, null, null, 'baked'));
      expect(f).toMatch(/float fwN\(vec2 p, float per\)/);
      expect(f).toMatch(/mossMask\(vBarkRest\.xyz/);
      // (the weathering's slow noises per vertex since T-969, read in the fragment as vGameWt)
      expect(vtext(createBarkMaterial(tree(t), createWindUniforms(), settings, true, null, null, 'baked'))).toMatch(/fwN\(vec2\(aw \* 3\.0, mww \* 0\.7\), 3\.0\)/);
      expect(f).toMatch(/vec3 wt = vGameWt;/);
      expect(f).toMatch(/#define FW_HEX/);
    }
  });

  it('bakes at most one tile a frame; prepareGameBark bakes the rest ahead, one a frame', async () => {
    const gl = renderer(), plants = ['furrowed', 'papery', 'plated'].map((t) => { const r = tree(t, { barkScale: 0.37 }); return createPlant(grow({ ...r, detail: 0.3 }), r, { barkQuality: 'baked' }); });
    const b0 = barkTileStats.baked;
    for (const p of plants) { const m = p.parts.bark!; (m.material as THREE.Material).onBeforeRender(gl, new THREE.Scene(), new THREE.Camera(), m.geometry, m, null as never); }
    expect(barkTileStats.baked - b0).toBe(1);
    // (the others flat meanwhile: a 1-texel tile)
    expect(((plants[1].parts.bark!.material as THREE.Material).userData.barkGame.uTileC.value as THREE.DataTexture).image.width).toBe(1);
    let waits = 0;
    const n = await prepareGameBark(gl, plants, async () => { waits++; });
    expect(n).toBe(2);
    expect(waits).toBe(1);
    expect(barkTileStats.baked - b0).toBe(3);
    for (const p of plants) expect((p.parts.bark!.material as THREE.Material).userData.barkTile).toBeTruthy();
    for (const p of plants) p.dispose();
  });
});
