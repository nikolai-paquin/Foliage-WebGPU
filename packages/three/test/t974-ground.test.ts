// T-974: the grass field's share (several grasses mixed by share and patches) leaves a field without it as it was,
// and the floor's textures are laid as Crag's pictures are read.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalise, type Recipe } from '@foliage/core';
import { createGrassField } from '../src/grass-field';
import { groundTextures, type BakedGround } from '../src/ground-bake';

const meadow = normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants/grass/meadow/recipe.json'), 'utf8')) as Recipe);
const keys = (f: NonNullable<ReturnType<typeof createGrassField>>) => [...new Set(f.object.children.map((o) => ((o as THREE.Mesh).material as THREE.Material).customProgramCacheKey()))];

describe('the grass field with a share', () => {
  it('a field without a share keeps its program and no share define', () => {
    const f = createGrassField(meadow)!;
    expect(keys(f)).toEqual(['foliage-grass-field-5']);
    for (const o of f.object.children) expect(((o as THREE.Mesh).material as THREE.Material).defines?.GF_SHARE).toBeUndefined();
    expect(f.uniforms).not.toHaveProperty('uGfShareMap');
    f.dispose();
  });
  it('a field with a share compiles its own program and carries the band', () => {
    const texture = new THREE.DataTexture(new Uint8Array(16), 4, 4, THREE.RedFormat);
    const f = createGrassField(meadow, { share: { texture, period: 24, a: -1, b: 0.7, share: 0.7, patchiness: 0.6, most: 0.88, ramp: 0.06 } })!;
    expect(keys(f)).toEqual(['foliage-grass-field-5-share']);
    for (const o of f.object.children) expect(((o as THREE.Mesh).material as THREE.Material).defines).toHaveProperty('GF_SHARE');
    expect((f.uniforms.uGfShareB.value as THREE.Vector4).toArray()).toEqual([-1, 0.7, 0.7, 1 / 0.88]);
    f.dispose();
  });
});

describe('the floor textures', () => {
  it('tile, colour in sRGB and the rest linear', () => {
    const n = 4, px = () => new Uint8Array(n * n * 4);
    const b: BakedGround = { id: 't', size: n, span: 2, heightRange: 0.1, colour: px(), normal: px(), orm: px(), height: px(), cover: 1, meanColour: { srgb: [0, 0, 0], linear: [0, 0, 0] }, unmatched: [0, 0, 0], matched: null, ms: 0 };
    const t = groundTextures(b);
    expect(t.colour.colorSpace).toBe(THREE.SRGBColorSpace);
    for (const k of ['normal', 'orm', 'height'] as const) expect(t[k].colorSpace).toBe(THREE.NoColorSpace);
    for (const k of ['colour', 'normal', 'orm', 'height'] as const) expect(t[k].wrapS).toBe(THREE.RepeatWrapping);
  });
});
