// T-962: the detailed plant's cheap bark (`barkQuality: 'baked'`, game-detailed-bark.ts). Absent or 'detailed', and
// 'baked' before the game module is loaded, every bark material compiles to exactly the text, key and uniforms it had
// before; with it, the bark wears the cheap program (no height function, two tile reads), drawn after the leaves; its
// tile is baked once per bark recipe and renderer and freed with the last material that wears it.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { createBarkMaterial } from '../src/materials';
import { BARK_TYPES } from '../src/bark';
import { addOns } from '../src/addons';
import { createPlant } from '../src/plant';
import { createWindUniforms } from '../src/wind';

const settings = { height: 1, sway: 0.5, flutter: 0.5, stiffness: 0.5 };
const tree = (barkType: string, snow?: number) => normalise({ version: 1, id: 't', kind: 'tree', seed: 3, surface: { barkType }, ...(snow ? { snow } : {}) } as never) as Recipe;
function compiled(m: THREE.Material) {
  const sh = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  (m.onBeforeCompile as (s: typeof sh) => void)(sh);
  return { v: sh.vertexShader, f: sh.fragmentShader, key: m.customProgramCacheKey(), u: Object.keys(sh.uniforms).sort().join() };
}
// (a renderer that bakes nothing: what the bake asks of three's, with the read-back filled with mid values)
const renderer = () => ({
  extensions: { has: () => false }, autoClear: true, shadowMap: { enabled: true },
  info: { render: { frame: 0 } }, getRenderTarget: () => null, setRenderTarget() {}, getClearColor: (c: THREE.Color) => c, getClearAlpha: () => 1, setClearColor() {},
  render() {}, readRenderTargetPixels(_t: unknown, _x: number, _y: number, _w: number, _h: number, b: Uint8Array) { b.fill(128); },
}) as unknown as THREE.WebGLRenderer;

describe("barkQuality 'baked' (T-962)", () => {
  it('absent, detailed, or baked without the game module: the same text, key and uniforms as before', () => {
    const was = addOns.gameBark;
    delete addOns.gameBark;
    try {
      for (const t of BARK_TYPES) for (const relief of [undefined, 'none', { near: 3, far: 8 }] as const) {
        const r = tree(t), make = (q?: never) => compiled(createBarkMaterial(r, createWindUniforms(), settings, true, null, relief as never, q));
        const a = make();
        for (const x of [make('detailed' as never), make('baked' as never)]) { expect(x.v).toBe(a.v); expect(x.f).toBe(a.f); expect(x.key).toBe(a.key); expect(x.u).toBe(a.u); }
      }
    } finally { if (was) addOns.gameBark = was; }
  });

  it('with the module: the cheap program, without the height function, and the bark drawn after the leaves', async () => {
    const { useGameBark, GAME_VERTEX } = await import('../src/game-detailed-bark');
    useGameBark();
    for (const t of BARK_TYPES) {
      const r = tree(t), det = compiled(createBarkMaterial(r, createWindUniforms(), settings, true, null)), m = createBarkMaterial(r, createWindUniforms(), settings, true, null, null, 'baked');
      const c = compiled(m);
      expect(c.key).toBe(`${det.key}-game2`);
      // (the detailed vertex shader, plus only the weathering's per-vertex noise, T-969)
      expect(c.v.replace(GAME_VERTEX.pars, '').replace(GAME_VERTEX.main, '')).toBe(det.v);
      // (T-967: the layers by place read the detailed shader's noise and cells, never its height function; the tile
      // hex-tiled, three readings of each map, written out once for the pixel's own side and once for the collar's)
      expect(c.f).not.toMatch(/barkHt\(/);
      expect(c.f.match(/textureGrad\(uTile[CS]/g)!.length).toBeLessThanOrEqual(10);
      expect(compiled(createBarkMaterial(r, createWindUniforms(), settings, true, null, 'none', 'baked')).f).not.toMatch(/gameShadow\(l\./);
    }
    // (snow keeps the detailed bark)
    expect(compiled(createBarkMaterial(tree('furrowed', 0.5), createWindUniforms(), settings, true, null, null, 'baked')).key).not.toMatch(/game/);
    const r = tree('furrowed'), g = grow({ ...r, detail: 0.3 });
    const p = createPlant(g, r, { barkQuality: 'baked' }), q = createPlant(g, r);
    expect(p.parts.bark!.renderOrder).toBe(1);
    expect(q.parts.bark!.renderOrder).toBe(0);
    expect(p.parts.leaves!.renderOrder).toBe(0);
  });

  it('bakes its tile once per bark recipe and renderer, and frees it with the last material', async () => {
    const { barkTileStats } = await import('../src/game-detailed-bark');
    const r = tree('plated'), g = grow({ ...r, detail: 0.3 }), gl = renderer();
    const a = createPlant(g, r, { barkQuality: 'baked' }), b = createPlant(g, r, { barkQuality: 'baked' });
    const baked0 = barkTileStats.baked, live0 = barkTileStats.live;
    const draw = (p: typeof a) => { (gl.info.render as { frame: number }).frame++; const m = p.parts.bark!; (m.material as THREE.Material).onBeforeRender(gl, new THREE.Scene(), new THREE.Camera(), m.geometry, m, null as never); };
    draw(a); draw(b); draw(a);
    expect(barkTileStats.baked - baked0).toBe(1);
    expect(barkTileStats.live - live0).toBe(1);
    const tile = (a.parts.bark!.material as THREE.Material).userData.barkTile;
    expect(tile).toBe((b.parts.bark!.material as THREE.Material).userData.barkTile);
    expect(tile.size).toBe(512);
    expect(tile.metres).toBeCloseTo(1, 1);
    let freed = 0;
    tile.colour.addEventListener('dispose', () => freed++);
    tile.surface.addEventListener('dispose', () => freed++);
    a.dispose();
    expect(freed).toBe(0);
    b.dispose();
    expect(freed).toBe(2);
    expect(barkTileStats.live).toBe(live0);
    // (another recipe's bark, another tile)
    const c = createPlant(grow({ ...tree('papery'), detail: 0.3 }), tree('papery'), { barkQuality: 'baked' });
    draw(c);
    expect(barkTileStats.baked - baked0).toBe(2);
    c.dispose();
  });
});
