// T-998: the grass field's farLight (a far blade gone over to the floor's colour lit as the floor, and each layer's
// colour read further up its blades at eye height by grazeLiftOf) is spliced into its program only when asked for;
// without it every field compiles the text and cache key it did before.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createGrassField, fieldLayers, fieldLook, seenDepthOf, type GrassFieldOptions } from '../src/grass-field';

const read = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const recipe = read('meadow');
const programs = (o: GrassFieldOptions) => {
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

describe('T-998 far light', () => {
  it('leaves the program as it was without the option', () => {
    const base = programs({});
    expect(programs({ farLight: 0 })).toEqual(base);
    expect(base.some((p) => p.includes('uGfFarLight') || p.includes('uGfSeen'))).toBe(false);
  });
  it('splices the far light and the grazing lift in when set', () => {
    const p = programs({ farLight: 1 });
    for (const t of p) {
      expect(t.split('\n')[0]).toMatch(/-fl/);
      // (T-1000: both taken only for the share of the blade the heads' haze leaves, gfHz)
      expect(t).toContain('max(gfTopK, vGfMix.y * uGfFarLight * (1.0 - gfHz))');
      expect(t).toContain('(vGfS > 0.0 ? mix(min(1.0, vGfS / uGfSeen.x) / min(1.0, vGfS / uGfSeen.y), 1.0, gfHz) : 1.0)');
    }
  });
  it('reads no layer deeper than the near one', () => {
    for (const id of ['meadow', 'tall-fescue', 'wheat', 'lawn', 'barley']) {
      const look = fieldLook(read(id)), layers = fieldLayers(60);
      const seen = layers.map((_, k) => seenDepthOf(look, layers, k));
      expect(seen[0][0]).toBe(seen[0][1]);
      for (const [a, b] of seen) { expect(b).toBeGreaterThan(0); expect(b).toBeLessThanOrEqual(a); }
    }
  });
});
