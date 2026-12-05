import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { paintBark } from '../../export/src/bark';
import { drawnSkin, twigDark } from '../src/bark';
import { barkFragmentPars, barkMain } from '../src/glsl/bark';
import { barkTextures } from '../src/materials';
import { createPlant } from '../src/plant';

// T-885: beech's smooth bark drawn in code (the skin) in place of the smooth scan, which was blurred and smeared
// sideways; the other smooth-barked plants keep the scan. And a pale bark's finest twigs drawn toward its deep tone.
const plant = (kind: string, id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url), 'utf8'));
const tex = () => new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
/** The bark material's fragment text and uniforms for a recipe, grown small, with the smooth scan handed to it. */
function compiled(kind: string, id: string) {
  const recipe = normalise({ ...plant(kind, id), detail: 0.2 });
  const p = createPlant(grow(recipe), recipe, { bark: barkTextures({ color: tex(), normal: tex(), data: tex() }, 'smooth') });
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>' };
  const m = p.parts.bark!.material as THREE.Material;
  m.onBeforeCompile(shader as never, undefined as never);
  const key = m.customProgramCacheKey();
  p.dispose();
  return { f: shader.fragmentShader, u: shader.uniforms, key };
}

describe('beech skin (T-885)', () => {
  it('is worn by the four beeches and no other smooth-barked plant', () => {
    for (const id of ['beech', 'copper-beech', 'beech-autumn', 'winter-beech']) expect(drawnSkin(plant('tree', id)), id).toBe(true);
    for (const [k, id] of [['tree', 'cherry-blossom'], ['tree', 'magnolia'], ['tree', 'oak'], ['tree', 'birch'], ['bush', 'hazel']]) expect(drawnSkin(plant(k, id)), id).toBe(false);
  });
  // (the manager set SKIN_ON_SCAN true in materials.ts pending the owner's choice between the scan base and the wholly
  // drawn skin: the beech wears the skin's marks either way, on the scan when the switch is on, so FW_SCAN is not asserted)
  it('gives a beech the skin with the smooth scan loaded, and leaves a cherry on the plain scan', () => {
    const b = compiled('tree', 'beech');
    expect(b.f).toContain('#define FW_SKIN');
    expect(b.key).toContain('-skin');
    const c = compiled('tree', 'cherry-blossom');
    expect(c.f).toContain('#define FW_SCAN');
    expect(c.f).not.toContain('#define FW_SKIN');
  });
  it('has its own height and tone: level wrinkles from a noise contour, no scan reads', () => {
    const i = barkFragmentPars.indexOf('#elif defined(FW_SKIN)'), j = barkFragmentPars.indexOf('#elif FW_BARK != 1 && FW_BARK != 2');
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    const skin = barkFragmentPars.slice(i, j);
    expect(skin).toMatch(/gCr = \(1\.0 - smoothstep\(0\.0, wn \* \(0\.5 \+ wt\), abs\(n - 0\.5\)\)\)/);
    // (scars: half as many on the skin, each its own size, tilt and broken outline; T-885 second round)
    expect(barkFragmentPars).toMatch(/on \*= step\(sc\.z, 0\.15\) \* smoothstep\(0\.5, 1\.0, gY\);/);
    expect(barkFragmentPars).toMatch(/float ew = c \/ mix\(32\.0, 60\.0, k2\)/);
    expect(skin).not.toContain('texture');
    // (lichen patches with edges as wide as the pixel, and no jittered march start on the skin)
    expect(barkMain).toMatch(/blot = smoothstep\(-la, la, le\)/);
    expect(barkMain).toMatch(/FW_BARK == 5 \|\| FW_SK == 1 \? 0\.5/);
  });
  it('darkens a pale bark\'s finest twigs, not a dark bark\'s', () => {
    expect(twigDark('#625548')).toBe(0);
    expect(twigDark('#9a9a92')).toBe(1);
    expect(compiled('tree', 'copper-beech').u.uTwigDk.value).toBe(1);
    expect(barkMain).toMatch(/c = mix\(c, uBarkDeep, uTwigDk \* \(1\.0 - smoothstep\(0\.005, 0\.02, vBarkStem\.w\)\)\);/);
  });
  it('bakes the same skin into the GLB tile: deterministic, unlike the plain smooth tile, seamless', () => {
    const o = { size: 32, seed: 7, colour: '#9a9a92', deep: '#5a5a54', accent: '#b4b2a6', rough: 0.2, type: 'smooth', lichen: 0.15 };
    const a = paintBark({ ...o, skin: 0.6 }), b = paintBark({ ...o, skin: 0.6 }), plain = paintBark(o);
    expect(Buffer.from(a.colour).equals(Buffer.from(b.colour))).toBe(true);
    expect(Buffer.from(a.colour).equals(Buffer.from(plain.colour))).toBe(false);
    // (neighbouring texels across the tile's edge round differ no more than neighbours inside it, on average)
    const W = a.width, px = (x: number, y: number) => a.colour[(y * W + x) * 4 + 1];
    let edge = 0, inner = 0;
    for (let y = 0; y < a.height; y++) { edge += Math.abs(px(W - 1, y) - px(0, y)); inner += Math.abs(px(W / 2, y) - px(W / 2 - 1, y)); }
    expect(edge).toBeLessThan(inner * 2 + a.height * 2);
  });
});
