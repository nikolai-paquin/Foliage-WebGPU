// T-996: the grass field's cheaper shadow lookup (shadowFilter) is spliced into its program only when asked for and
// when the renderer draws PCF shadows; every other field compiles the text and cache key it did before.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createGrassField, type GrassFieldOptions } from '../src/field';

const recipe = normalise(JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/grass/meadow/recipe.json', import.meta.url)), 'utf8')) as Recipe);
// (a stand-in renderer: the field reads only these from it)
const renderer = (shadows: boolean) => ({ capabilities: { maxVertexTextures: 16 }, shadowMap: { enabled: shadows, type: THREE.PCFShadowMap }, getDrawingBufferSize: (v: THREE.Vector2) => v.set(1920, 1080) }) as unknown as THREE.WebGLRenderer;
const programs = (o: GrassFieldOptions) => {
  const f = createGrassField(recipe, { radius: 60, ...o })!, out: string[] = [];
  f.object.traverse((x) => {
    const m = (x as THREE.Mesh).material as THREE.Material | undefined;
    if (!m) return;
    const lib = THREE.ShaderLib.lambert, shader = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, o.renderer as THREE.WebGLRenderer);
    out.push(`${m.customProgramCacheKey()}\n${shader.vertexShader}\n${shader.fragmentShader}`);
  });
  f.dispose();
  return out;
};

describe('T-996 grass shadow filter', () => {
  it('leaves the program as it was without the option or without shadows', () => {
    const base = programs({ renderer: renderer(true) });
    expect(programs({ renderer: renderer(false), shadowFilter: 'one' })).toEqual(base);
    expect(programs({ shadowFilter: 'one' })).toEqual(base);
    expect(base.some((p) => p.includes('gfShadow'))).toBe(false);
  });
  it('splices the one-fetch lookup in when shadows are drawn', () => {
    const p = programs({ renderer: renderer(true), shadowFilter: 'one' });
    expect(p.length).toBeGreaterThan(0);
    for (const t of p) {
      expect(t).toContain('#define getShadow gfShadow\n');
      expect(t.split('\n')[0]).toMatch(/-shone$/);
      // (one hardware-compared fetch, three's bias and frustum test kept)
      expect(t.match(/texture\( map, c\.xyz \)/g)?.length).toBe(1);
      expect(t).toContain('c.z += bias');
    }
  });
  it('far: the near layer keeps the scene filter', () => {
    const p = programs({ renderer: renderer(true), shadowFilter: 'far' });
    for (const t of p) expect(t).toContain('uLayer > 0.5 ? gfShadow');
  });
});
