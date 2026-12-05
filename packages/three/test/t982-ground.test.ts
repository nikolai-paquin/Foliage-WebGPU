// T-982: the floor's feet (trunks and rocks darken the floor round them), the thinned bush budgets, and the woodland
// floor's tone left out (its baked colour is the litter's own, as the litter plants are drawn).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGroundMaterial, setGroundFeet, type BakedGround } from '../src/ground-bake';
import { GROUND_THIN } from '../src/ground-cover';
import { validateGround } from '@foliage/core/ground';

const baked = (): BakedGround => {
  const n = 4, px = () => new Uint8Array(n * n * 4);
  return { id: 't', size: n, span: 2, heightRange: 0.1, colour: px(), normal: px(), orm: px(), height: px(), cover: 1, meanColour: { srgb: [0.2, 0.2, 0.2], linear: [0.05, 0.05, 0.05] }, unmatched: [0, 0, 0], matched: null, ms: 0 };
};

describe('the floor round trunks and rocks', () => {
  it('compiles the feet into the floor shader and sets up to 8 discs', () => {
    const m = createGroundMaterial(baked());
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('uGcFeet[8]');
    expect(m.customProgramCacheKey()).toBe('foliage-ground-floor-8-1-0');
    const discs = Array.from({ length: 10 }, (_, i) => ({ x: i, z: -i, radius: 0.5 + i }));
    setGroundFeet(m, discs);
    expect(shader.uniforms.uGcFeetN.value).toBe(8);
    expect((shader.uniforms.uGcFeet.value as THREE.Vector4[])[3].toArray()).toEqual([3, -3, 3.5, 0]);
    setGroundFeet(m, []);
    expect(shader.uniforms.uGcFeetN.value).toBe(0);
  });
});

describe('the stood plants', () => {
  it('a bush is thinned to 8,000 and 1,500 triangles whatever its size, a fern to 6,000 and 1,500', () => {
    expect(GROUND_THIN).toEqual({ bush: [8000, 1500], fern: [6000, 1500] });
  });
});

describe('the broadleaf forest floor', () => {
  it('has no tone: its colour is the litter plants own', () => {
    const g = JSON.parse(readFileSync(join(__dirname, '../../../grounds/broadleaf-forest-floor/ground.json'), 'utf8'));
    expect(g.floor.tone).toBeUndefined();
  });
});

describe('the floor seen at a grazing angle', () => {
  it('floor.graze validates, compiles its own program and is left out without it', () => {
    const g = JSON.parse(readFileSync(join(__dirname, '../../../grounds/wheat-field/ground.json'), 'utf8'));
    expect(validateGround(g)).toEqual([]);
    expect(validateGround({ ...g, floor: { ...g.floor, graze: { colour: 'gold' } } })).toContain('floor.graze.colour: a colour #rrggbb');
    const m = createGroundMaterial(baked(), undefined, { graze: g.floor.graze });
    expect(m.customProgramCacheKey()).toBe('foliage-ground-floor-8-1-0-g');
    expect(m.defines?.GC_GRAZE).toBe(1);
    expect(createGroundMaterial(baked()).defines?.GC_GRAZE).toBe(0);
  });
});
