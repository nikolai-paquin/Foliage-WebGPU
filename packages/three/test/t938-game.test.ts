// The game tier's three.js side (T-938, @foliage/three/game): two draw calls, Lambert materials in the shared wind,
// the cards' turn to the eye spliced in before the wind, a gold atlas for an autumn aspen whose small mips keep their
// cover, and the base entry never loading it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { growGame } from '../../core/src/game';
import { createGamePlant, gameLeafAtlas } from '../src/game';
import { windVertex } from '../src/glsl/wind';

const aspen = normalise(JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/tree/golden-aspen/recipe.json', import.meta.url)), 'utf8')) as Recipe);
const full = grow({ ...aspen, detail: 1 });
const near = growGame(aspen, { level: 'near', from: full }), far = growGame(aspen, { level: 'far', from: full });

describe('game plant (T-938)', () => {
  it('is two meshes, bark and leaves, Lambert, with wind, colour and card attributes', () => {
    for (const g of [near, far]) {
      const p = createGamePlant(g, aspen);
      expect(p.children.map((c) => c.name)).toEqual(['bark', 'leaves']);
      const leaves = p.parts.leaves, m = leaves.material as THREE.MeshLambertMaterial;
      expect(m.type).toBe('MeshLambertMaterial');
      expect(m.alphaTest).toBe(0.5);
      expect(m.vertexColors).toBe(true);
      expect(leaves.geometry.getAttribute('wind').itemSize).toBe(4);
      expect(leaves.geometry.getAttribute('color').itemSize).toBe(3);
      expect(leaves.geometry.getAttribute('centre').itemSize).toBe(3);
      expect(leaves.geometry.getAttribute('corner').itemSize).toBe(2);
      expect(p.parts.bark.geometry.getAttribute('wind').itemSize).toBe(4);
      expect(p.children.every((c) => (c as THREE.Mesh).castShadow && (c as THREE.Mesh).customDepthMaterial)).toBe(true);
      expect(p.parts.leaves.receiveShadow).toBe(false);
      p.dispose();
    }
  });

  it('turns the cards before the wind, in the main and shadow passes, on one shared clock', () => {
    const p = createGamePlant(near, aspen);
    p.update(4, 0.5);
    const main = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <opaque_fragment>' };
    (p.parts.leaves.material as THREE.Material).onBeforeCompile(main as never, undefined as never);
    const v = main.vertexShader;
    expect(v.indexOf('uFace')).toBeGreaterThan(0);
    expect(v.indexOf('cameraPosition')).toBeLessThan(v.indexOf(windVertex.trim()));
    expect(v).toContain('instanceMatrix');
    expect(main.fragmentShader).toContain('directionalLights[0]');
    expect(main.uniforms.uTime.value).toBe(4);
    const depth = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
    p.parts.leaves.customDepthMaterial!.onBeforeCompile(depth as never, undefined as never);
    expect(depth.uniforms.uTime).toBe(main.uniforms.uTime);
    expect(depth.vertexShader).toContain('uFace');
    // (the bark: plain Lambert in the wind, no relief march)
    const bark = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>' };
    (p.parts.bark.material as THREE.Material).onBeforeCompile(bark as never, undefined as never);
    expect(bark.vertexShader).toContain(windVertex.trim());
    expect(bark.fragmentShader).not.toMatch(/barkHt|uBarkSteps/);
    p.dispose();
  });

  it('paints golden-aspen\'s clusters gold, and keeps their cover in the small mips', () => {
    const t = gameLeafAtlas(aspen, near.season);
    const d = t.image.data as Uint8Array;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 127) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    // (gold: red at least green, blue far below both)
    expect(r / n).toBeGreaterThan(0.95 * g / n);
    expect(b / n).toBeLessThan(0.5 * g / n);
    const cover = (m: { data: Uint8Array }) => { let k = 0; for (let i = 3; i < m.data.length; i += 4) if (m.data[i] > 127) k++; return k / (m.data.length / 4); };
    const mips = t.mipmaps as unknown as { data: Uint8Array; width: number }[];
    const c0 = cover(mips[0]);
    expect(c0).toBeGreaterThan(0.3);
    // (down to 16 texels a picture: within a tenth of the full-size cover)
    for (const m of mips.filter((x) => x.width >= 32)) expect(Math.abs(cover(m) - c0)).toBeLessThan(0.1 * c0);
  });

  it('works on an InstancedMesh with its own geometry and materials', () => {
    const p = createGamePlant(far, aspen);
    const inst = new THREE.InstancedMesh(p.parts.leaves.geometry, p.parts.leaves.material, 3000);
    inst.customDepthMaterial = p.parts.leaves.customDepthMaterial;
    expect(inst.count).toBe(3000);
    p.dispose();
  });

  it('is not loaded by the base entry', () => {
    const src = (f: string) => readFileSync(fileURLToPath(new URL(`../src/${f}`, import.meta.url)), 'utf8');
    for (const f of ['index.ts', 'plant.ts', 'materials.ts', 'extras.ts', 'scene.ts']) expect(src(f)).not.toMatch(/['/]game['.]/);
  });
});

describe('game plant, high quality (T-939)', () => {
  const hn = growGame(aspen, { level: 'near', quality: 'high', from: full });
  it('wears the high atlas and the whole-trunk bark picture, still two draw calls', () => {
    const p = createGamePlant(hn, aspen);
    expect(p.children.length).toBe(2);
    const bark = (p.parts.bark.material as THREE.MeshLambertMaterial).map as THREE.DataTexture;
    expect([bark.image.width, bark.image.height]).toEqual([128, 1024]);
    // (T-940: the atlas is keyed by what the crown carries too, core's `look`)
    expect((p.parts.leaves.material as THREE.MeshLambertMaterial).map).toBe(gameLeafAtlas(aspen, hn.season, 1024, 'high', (hn as { look?: never }).look));
    expect(gameLeafAtlas(aspen, hn.season, 1024, 'high')).not.toBe(gameLeafAtlas(aspen, hn.season));
    p.dispose();
  });
});
