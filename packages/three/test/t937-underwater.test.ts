// T-937: under water. Kelp and seaweed take the surge in place of the wind (its own program key, the wind's body swapped
// out); stony coral and every other plant keep their program text; a scene with `medium` surges all its plants and puts
// fog, background and cooler lights on the stage's scene, and takes them off again for a scene without.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow, normalise, type Recipe } from '@foliage/core';
import '@foliage/core/extras';
import '../src/extras';
import { partMaterials, windSettingsOf } from '../src/plant';
import { createWindUniforms } from '../src/wind';
import { medium } from '../src/underwater';

const ROOT = join(__dirname, '../../..');
const plant = (kind: string, id: string) => normalise(JSON.parse(readFileSync(join(ROOT, 'plants', kind, id, 'recipe.json'), 'utf8')));
const programs = (r: Recipe) => {
  const g = grow({ ...r, detail: 0.2 }), out: { part: string; v: string; dv: string; key: string; dkey: string }[] = [];
  for (const [part, data] of Object.entries(g.parts)) {
    if (!data) continue;
    const { material, depth } = partMaterials(part as never, data, r, createWindUniforms(), windSettingsOf(g, r), true);
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    material.onBeforeCompile(sh as never, undefined as never);
    const dsh = { uniforms: {}, vertexShader: THREE.ShaderLib.depth.vertexShader, fragmentShader: THREE.ShaderLib.depth.fragmentShader };
    depth!.onBeforeCompile(dsh as never, undefined as never);
    out.push({ part, v: sh.vertexShader, dv: dsh.vertexShader, key: material.customProgramCacheKey(), dkey: depth!.customProgramCacheKey() });
  }
  return out;
};

describe('underwater (T-937)', () => {
  it('kelp and seaweed surge: the wind body swapped out, in the main and shadow pass, with keys of their own', () => {
    for (const id of ['giant-kelp', 'bladderwrack', 'sea-fan']) for (const p of programs(plant('aquatic', id))) {
      expect(p.key).toMatch(/-surge$/);
      expect(p.dkey).toMatch(/-surge$/);
      for (const v of [p.v, p.dv]) {
        expect(v).toContain('uTime * 0.6283');
        expect(v).not.toContain('fwWaves');
      }
    }
  });
  it('leaves stony coral and air plants as they were', () => {
    for (const p of [...programs(plant('aquatic', 'brain-coral')), ...programs(plant('tree', 'broadleaf')), ...programs(plant('grass', 'eelgrass'))]) {
      expect(p.key).not.toMatch(/surge/);
      expect(p.v).not.toContain('uTime * 0.6283');
    }
  });
  it('a medium puts fog, background and cooler light on the stage, and a specimen without one takes them off', () => {
    const scene = new THREE.Scene(), lights = [new THREE.HemisphereLight(0xffffff, 0x3a3530, 1), new THREE.DirectionalLight(0xffffff, 1), new THREE.DirectionalLight(0xffffff, 1), new THREE.DirectionalLight(0xffffff, 1), new THREE.SpotLight(0xffffff, 1)];
    const water = new THREE.Group();
    water.userData.medium = { tint: '#1d5c57', reach: 9 };
    water.scale.setScalar(0.2);
    medium(scene, lights, water);
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
    // (clear to the scene's near edge, a camera 5 units off: 4; half hidden 9 m (1.8 units at a scale of 0.2) beyond)
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(0, 3, 4);
    scene.onBeforeRender(null as never, scene, cam, null as never, null as never, null as never);
    const f = scene.fog as THREE.Fog;
    expect(f.near).toBeCloseTo(4);
    expect(f.far).toBeCloseTo(7.6);
    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect(lights[1].color.r).toBeLessThan(lights[1].color.g);
    medium(scene, lights, new THREE.Group());
    expect(scene.fog).toBeNull();
    expect(scene.background).toBeNull();
    // (never touches a scene it did not set)
    const other = new THREE.Scene();
    other.background = new THREE.Color(1, 0, 0);
    medium(other, lights, null);
    expect(other.background).toBeInstanceOf(THREE.Color);
  });
});
