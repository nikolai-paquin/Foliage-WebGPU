import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { createScene, resolvePlant } from '../src/scene';
import type { SceneRecipe } from '../src/layout';
// (this file uses the add-on kinds or a pond too)
import '../src/extras';

// The scenes in scenes/ against the plants in plants/: within the draw-call and triangle budgets, instanced, and
// the same every time.
const ROOT = join(__dirname, '../../..');
const plants = new Map<string, unknown>();
for (const kind of readdirSync(join(ROOT, 'plants'))) for (const id of readdirSync(join(ROOT, 'plants', kind))) {
  const f = join(ROOT, 'plants', kind, id, 'recipe.json');
  if (existsSync(f)) plants.set(id, JSON.parse(readFileSync(f, 'utf8')));
}
const scenes = existsSync(join(ROOT, 'scenes')) ? readdirSync(join(ROOT, 'scenes')).map((d) => ({ d, text: readFileSync(join(ROOT, 'scenes', d, 'scene.json'), 'utf8') })) : [];
const resolve = (id: string) => plants.get(id);

describe('scenes', () => {
  it('has the first three scenes among the others', () => expect(scenes.map((s) => s.d)).toEqual(expect.arrayContaining(['forest', 'meadow', 'woodland-edge'])));
  for (const { d, text } of scenes) {
    it(`${d}: small, within 30 draw calls and 300,000 triangles, instanced, deterministic`, () => {
      expect(text.length).toBeLessThanOrEqual(2048);
      const recipe = JSON.parse(text) as SceneRecipe;
      const a = createScene(recipe, { resolve, textures: false }), b = createScene(recipe, { resolve, textures: false });
      expect(a.stats.calls).toBeLessThanOrEqual(30);
      // (a scene with impostors draws its far trees as 2 triangles each, baked in the browser: its triangles are
      // counted there, by the gate; here, without WebGL, every tree is whole)
      if (!recipe.impostors) expect(a.stats.triangles).toBeLessThanOrEqual(300000);
      expect(a.stats.instances).toBeGreaterThan(a.stats.grown * 2);
      // (a scene's pond is one plain mesh, the water layer)
      expect(a.children.every((c) => c.name === 'water' || (c as THREE.InstancedMesh).isInstancedMesh)).toBe(true);
      const m = (s: typeof a) => s.children.map((c) => Array.from((c as THREE.InstancedMesh).instanceMatrix?.array ?? []));
      expect(m(a)).toEqual(m(b));
      const phone = createScene(recipe, { resolve, textures: false, tier: 'phone' });
      expect(phone.stats.triangles).toBeLessThan(a.stats.triangles * (recipe.impostors ? 1 : 0.7));
      expect(phone.children.some((c) => c.castShadow)).toBe(false);
      for (const s of [a, b, phone]) s.dispose();
    });
  }
  it('puts a bark pack on every plant that names it, one set of textures for all, without rebuilding', () => {
    const recipe = JSON.parse(scenes.find((s) => s.d === 'meadow')!.text) as SceneRecipe;
    const sc = createScene(recipe, { resolve });
    const barkMeshes = sc.children.filter((c) => c.name === 'bark') as THREE.InstancedMesh[];
    const before = barkMeshes.map((m) => m.material);
    const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const pack = { color: tex(), normal: tex(), data: tex() };
    const kids = sc.children.length;
    sc.setBark({ furrowed: pack, smooth: pack, stringy: pack, plated: pack });
    expect(sc.children.length).toBe(kids);
    const named = barkMeshes.filter((m, i) => m.material !== before[i]);
    expect(named.length).toBeGreaterThan(0);
    const maps = new Set(named.map((m) => JSON.stringify(Object.keys((m.material as THREE.ShaderMaterial).uniforms ?? {}).length)));
    expect(maps.size).toBe(1);
    sc.dispose();
  });
  it('resolves an inline recipe that starts from a plant', () => {
    const r = resolvePlant({ from: 'meadow', structure: { height: 0.2 } }, resolve);
    expect(r.kind).toBe('grass');
    expect((r.structure as { height: number }).height).toBe(0.2);
    expect(() => resolvePlant('no-such-plant', resolve)).toThrow(/not there/);
  });
});
