// T-1000: one far-brightness model (farLight taken only for the share the seed heads' haze leaves), and holdCover
// (the far layers planned for a thinner ground's sward) leaving every field without it as it was.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { createGrassField, fieldLayers, fieldLook, layerPlan, type GrassFieldOptions } from '../src/grass-field';

const recipe = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/grass', id, 'recipe.json'), 'utf8'));
const programs = (id: string, o: GrassFieldOptions) => {
  const f = createGrassField(recipe(id), { radius: 60, ...o })!, out: string[] = [];
  f.object.traverse((m) => {
    if (!(m as THREE.Mesh).isMesh) return;
    const mat = (m as THREE.Mesh).material as THREE.Material, lib = THREE.ShaderLib.lambert;
    const sh = { uniforms: THREE.UniformsUtils.clone(lib.uniforms), vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} };
    mat.onBeforeCompile(sh as never, undefined as never);
    out.push(sh.fragmentShader);
  });
  f.dispose();
  return out;
};

describe('T-1000 far brightness', () => {
  it('reads the haze share from the heads cover with headCover, from uHaze alone without it', () => {
    expect(programs('wild-meadow', { farLight: 1, headCover: true }).every((t) => t.includes('gfHz = clamp(max(uHaze, 1.0 - exp(-vGfHa / max(vGfS, 0.02)))'))).toBe(true);
    expect(programs('wild-meadow', { farLight: 1 }).every((t) => t.includes('gfHz = clamp(uHaze, 0.0, 1.0)'))).toBe(true);
  });
  it('holdCover unset leaves the plan as it was; set, a thin ground keeps more far cover at the same triangles', () => {
    const look = fieldLook(recipe('feather-grass')), layers = fieldLayers(55, 0.5);
    for (let k = 0; k < layers.length; k++) expect(layerPlan(look, layers, k, undefined)).toEqual(layerPlan(look, layers, k));
    const a = layerPlan(look, layers, 3), b = layerPlan(look, layers, 3, 0.5);
    expect(b.triangles).toBe(a.triangles);
    expect(b.blades * b.width).toBeGreaterThan(a.blades * a.width * 2);
    expect(b.width).toBeLessThanOrEqual(0.5 * look.height + 1e-9);
  });
});
