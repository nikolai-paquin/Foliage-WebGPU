// T-999: the grass field's headCover (the seed heads a layer does not draw as cards shown on its blades' tips by the
// heads' cover along the eye's ray, 1 - exp(-A / s), and the second layer's cards handed over to that haze over a band)
// is spliced into its program only when asked for; without it every field compiles the text and cache key it did.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { cardBand, createGrassField, fieldLayers, fieldLook, headCoverOf, paintHeads, type GrassFieldOptions } from '../src/grass-field';

const read = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const programs = (recipe: Recipe, o: GrassFieldOptions) => {
  const f = createGrassField(recipe, { radius: 60, ...o })!, out: string[] = [];
  f.object.traverse((x) => {
    const m = (x as THREE.Mesh).material as THREE.Material | undefined;
    if (!m) return;
    const lib = THREE.ShaderLib.lambert, shader = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    out.push(`${m.customProgramCacheKey()}\n${shader.vertexShader}\n${shader.fragmentShader}`);
  });
  f.dispose();
  return out;
};

describe('T-999 head cover', () => {
  const fescue = read('tall-fescue');
  it('leaves the program as it was without the option', () => {
    const base = programs(fescue, { heads: 0.5 });
    expect(programs(fescue, { heads: 0.5, headCover: false })).toEqual(base);
    expect(base.some((p) => p.includes('vGfHa') || p.includes('uGfHeadA'))).toBe(false);
  });
  it('splices the cover haze into every material when set', () => {
    const p = programs(fescue, { heads: 0.5, headCover: true });
    for (const t of p) {
      expect(t.split('\n')[0]).toMatch(/-hc/);
      expect(t).toContain('1.0 - exp(-vGfHa / max(vGfS, 0.02))');
      expect(t).toContain('uniform vec4 uGfHeadA');
    }
  });
  it('counts every head once: the cards a layer draws and the haze for the rest add to the whole', () => {
    const look = fieldLook(fescue), layers = fieldLayers(60), pic = paintHeads(look);
    const whole = look.headsPerM2 * pic.cardW * pic.cardH * pic.cover;
    for (let k = 0; k < layers.length; k++) {
      const a = headCoverOf(look, layers, k, pic, 0.5, cardBand(look, layers, k));
      expect(a.x + a.y).toBeCloseTo(whole, 9);
      expect(a.x).toBeGreaterThan(0);
    }
    // (the second layer's cards go between the near layer's reach and 0.8 of its own; no other layer's do)
    expect(cardBand(look, layers, 1)).toEqual([layers[0].reach, layers[1].reach * 0.8]);
    expect(cardBand(look, layers, 0)[0]).toBeGreaterThan(1000);
    // (an ear crop's cards stay as they were)
    expect(cardBand(fieldLook(read('barley')), layers, 1)[0]).toBeGreaterThan(1000);
  });
  it('is the same for the same recipe', () => {
    expect(programs(fescue, { heads: 0.5, headCover: true })).toEqual(programs(fescue, { heads: 0.5, headCover: true }));
  });
});
