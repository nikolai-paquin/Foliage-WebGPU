import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { defaults, grow } from '@foliage/core';
import { createPlant } from '../src/plant';
import { windPars, windVertex } from '../src/glsl/wind';
// (this file uses the add-on kinds or a pond too)
import '../src/extras';

describe('createPlant', () => {
  const recipe = { ...defaults('tree'), id: 't', name: 'T' };
  const geometry = grow(recipe);

  it('builds one mesh per part, with the wind attribute as a vec4', () => {
    const plant = createPlant(geometry, recipe);
    const meshes = plant.children as THREE.Mesh[];
    expect(meshes.map((m) => m.name)).toEqual(['bark', 'leaves']);
    for (const m of meshes) {
      const wind = m.geometry.getAttribute('wind');
      expect(wind.itemSize).toBe(4);
      expect(wind.count).toBe(m.geometry.getAttribute('position').count);
    }
    expect((meshes[1].material as THREE.Material).side).toBe(THREE.DoubleSide);
    expect((meshes[1].material as THREE.Material).alphaTest).toBe(0.5);
    expect(meshes.every((m) => m.castShadow && m.receiveShadow && m.customDepthMaterial)).toBe(true);
    // (occlusion on every part, tint on the leaves, one float a vertex)
    for (const m of meshes) expect(m.geometry.getAttribute('occlusion').itemSize).toBe(1);
    expect(meshes[1].geometry.getAttribute('tint').itemSize).toBe(1);
    expect(meshes[0].geometry.getAttribute('tint')).toBeUndefined();
    plant.dispose();
  });

  it('pushes in its own frame, turned with it', () => {
    const plant = createPlant(geometry, recipe, { textures: false });
    plant.rotation.y = Math.PI / 2;
    plant.updateMatrixWorld();
    plant.setPush(0.2, 0);
    // (a plant turned a quarter left sees a push along world x as along its own z)
    expect(plant.wind.uPush.value.x).toBeCloseTo(0, 6);
    expect(Math.abs(plant.wind.uPush.value.y)).toBeCloseTo(0.2, 6);
  });

  it('shares one wind clock across its parts and splices the GLSL in', () => {
    const plant = createPlant(geometry, recipe);
    plant.update(3, 0.5);
    const mat = (plant.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <aomap_fragment>' };
    mat.onBeforeCompile(shader as never, undefined as never);
    expect(shader.uniforms.uTime.value).toBe(3);
    expect(shader.uniforms.uWind.value).toBe(0.5);
    // (the leaves and the shadow pass share the same clock)
    const leaves = plant.children[1] as THREE.Mesh;
    const depth = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
    leaves.customDepthMaterial!.onBeforeCompile(depth as never, undefined as never);
    expect(depth.uniforms.uTime).toBe(shader.uniforms.uTime);
    expect(depth.vertexShader).toContain(windVertex.trim());
    expect(shader.fragmentShader).toContain('vOcc');
    expect(shader.vertexShader).toContain(windPars.trim());
    expect(shader.vertexShader).toContain(windVertex.trim());
  });
});
