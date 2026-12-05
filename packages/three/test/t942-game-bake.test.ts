// T-942: what of the baked game tier runs without a GPU: core's bake plan turned into the cards' three.js geometry
// (the card frame as normal and tangent, the occlusion), and a GamePlant wearing a baked atlas and its normal picture
// (here plain DataTextures standing in for bakeGamePlant's, which needs WebGL). The bake itself, drawing into render
// targets, is checked in a browser on the studio page (game.html), not here.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type Recipe } from '@foliage/core';
import { gameCellRect, growGame } from '../../core/src/game';
import { createGamePlant } from '../src/game';

const recipe = normalise(JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/tree/cherry-blossom/recipe.json', import.meta.url)), 'utf8')) as Recipe);

describe('game tier, baked cards, without a GPU (T-942)', () => {
  const full = grow({ ...recipe, detail: 1 });
  const g = growGame(recipe, { level: 'far', quality: 'high', from: full, bake: {} });
  const tex = () => new THREE.DataTexture(new Uint8Array(4 * 16), 4, 4);
  it('builds the cards with their frame and occlusion, wearing the baked pictures', () => {
    const colour = tex(), normal = tex(), p = createGamePlant(g, recipe, { baked: colour, bakedNormal: normal });
    const leaves = p.parts.leaves, geo = leaves.geometry as THREE.BufferGeometry, m = leaves.material as THREE.MeshStandardMaterial;
    expect(p.children.length).toBe(2);
    expect(geo.getAttribute('tangent').itemSize).toBe(4);
    expect(geo.getAttribute('occlusion').count).toBe(geo.getAttribute('position').count);
    expect(geo.getAttribute('centre')).toBeUndefined();
    expect(m.map).toBe(colour); expect(m.normalMap).toBe(normal);
    expect(m.customProgramCacheKey()).toBe('foliage-game-leaf-b2');
    // (each card's uvs inside its picture's cell)
    const uv = geo.getAttribute('uv'), P = g.bake!;
    for (let q = 0; q < P.cluster.length; q++) {
      const [u0, v0, u1, v1] = gameCellRect(P.grid, P.pad, P.picture[q]);
      for (let k = 0; k < 4; k++) { const u = uv.getX(q * 4 + k), v = uv.getY(q * 4 + k); expect(u).toBeGreaterThanOrEqual(u0 - 1e-6); expect(u).toBeLessThanOrEqual(u1 + 1e-6); expect(v).toBeGreaterThanOrEqual(v0 - 1e-6); expect(v).toBeLessThanOrEqual(v1 + 1e-6); }
    }
    p.dispose();
  });
  it('keeps the painted path when no baked atlas is given', () => {
    const painted = growGame(recipe, { level: 'far', quality: 'high', from: full });
    const p = createGamePlant(painted, recipe);
    expect((p.parts.leaves.geometry as THREE.BufferGeometry).getAttribute('tangent')).toBeUndefined();
    expect((p.parts.leaves.material as THREE.Material).customProgramCacheKey()).toBe('foliage-game-leaf-h2');
    p.dispose();
  });
});
