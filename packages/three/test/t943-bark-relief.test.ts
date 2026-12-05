// T-943: the bark's relief option (createPlant's and createScene's `barkRelief`, createBarkMaterial's `relief`).
// Absent or 'full', every bark material compiles to exactly the text, key and uniforms it had before; 'none' changes
// only the step count's value (0); a distance fade splices in a fade of the march's depth after its step count is
// worked out: right after it the march's depth and step count are both scaled down, so past the far distance they are
// 0 and the march's branch is not taken.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { createBarkMaterial } from '../src/materials';
import { BARK_TYPES } from '../src/bark';
import { createPlant, partMaterials, windSettingsOf } from '../src/plant';
import { createWindUniforms } from '../src/wind';

const settings = { height: 1, sway: 0.5, flutter: 0.5, stiffness: 0.5 };
const tree = (barkType: string, snow?: number) => normalise({ version: 1, id: 't', kind: 'tree', seed: 3, surface: { barkType }, ...(snow ? { snow } : {}) } as never) as Recipe;
const scan = () => ({ color: new THREE.Texture(), normal: new THREE.Texture(), data: new THREE.Texture() });
function compiled(m: THREE.Material) {
  const sh = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  (m.onBeforeCompile as (s: typeof sh) => void)(sh);
  return { v: sh.vertexShader, f: sh.fragmentShader, key: m.customProgramCacheKey(), u: sh.uniforms };
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

describe('bark relief option (T-943)', () => {
  it('absent, null or full: the same text, key and uniforms for every bark type, with and without a pack or snow', () => {
    for (const t of BARK_TYPES) for (const pack of [false, true]) for (const snow of [0, 0.6]) {
      const r = tree(t, snow), make = (relief?: never) => compiled(createBarkMaterial(r, createWindUniforms(), settings, true, pack ? scan() : null, relief));
      const a = make(), b = make(null as never), c = make('full' as never);
      for (const x of [b, c]) {
        expect(x.v).toBe(a.v); expect(x.f).toBe(a.f); expect(x.key).toBe(a.key);
        expect(Object.keys(x.u).sort()).toEqual(Object.keys(a.u).sort());
        expect(x.u.uBarkSteps.value).toBe(a.u.uBarkSteps.value);
      }
      expect(a.f).not.toContain('uBarkFade');
    }
  });

  it("'none': the same program, the step count 0", () => {
    const r = tree('furrowed'), a = compiled(createBarkMaterial(r, createWindUniforms(), settings)), n = compiled(createBarkMaterial(r, createWindUniforms(), settings, true, null, 'none'));
    expect(n.f).toBe(a.f); expect(n.key).toBe(a.key);
    expect(a.u.uBarkSteps.value).toBeGreaterThan(0);
    expect(n.u.uBarkSteps.value).toBe(0);
  });

  it('a fade: its uniform set, its own program, depth and step count faded before the march, for every bark type', () => {
    for (const t of BARK_TYPES) for (const pack of [false, true]) {
      const r = tree(t), a = compiled(createBarkMaterial(r, createWindUniforms(), settings, true, pack ? scan() : null));
      const d = compiled(createBarkMaterial(r, createWindUniforms(), settings, true, pack ? scan() : null, { near: 4, far: 9 }));
      expect((d.u.uBarkFade.value as THREE.Vector2).toArray()).toEqual([4, 9]);
      expect(d.u.uBarkSteps.value).toBe(a.u.uBarkSteps.value);
      expect(d.key).toBe(`${a.key}-fade`);
      expect(d.v).toBe(a.v);
      // (the depth and the step count faded together after the unfaded count has set gBarkOn, and before the branch
      // that runs the march: no step count of 2 or more, no march)
      const steps = d.f.indexOf('steps = min(uBarkSteps, gBarkD'), fade = d.f.indexOf('gBarkD *= fd; steps *= fd;'), branch = d.f.indexOf('if (steps >= 2.0) {');
      expect(steps).toBeGreaterThan(0);
      expect(fade).toBeGreaterThan(steps);
      expect(branch).toBeGreaterThan(fade);
      expect(d.f.slice(steps, branch).match(/gBarkOn = /g)).toHaveLength(1);
      // (the offset faded in over the faded march's first steps; the furrow shadow's crispness left to the unfaded gBarkOn)
      expect(d.f).toContain('* gBarkD * gBarkOn * smoothstep(2.0, 4.0, steps);');
      expect(d.f).toContain('mix(0.8, 0.94, gBarkOn)');
    }
    // (defaults 3 and 8 metres)
    const def = compiled(createBarkMaterial(tree('furrowed'), createWindUniforms(), settings, true, null, {}));
    expect((def.u.uBarkFade.value as THREE.Vector2).toArray()).toEqual([3, 8]);
  });

  it('past the far distance the faded depth, and so the step count, is 0 (the spliced sum, worked in JS)', () => {
    const near = 3, far = 8, depth = 0.02, px = 0.001; // (a relief 20 pixels deep, unfaded)
    const steps = (dist: number) => Math.min(32, depth * (1 - smooth(near, far, dist)) / px * 0.8 * (1.6 - 1));
    expect(steps(2)).toBeGreaterThanOrEqual(2);
    expect(steps(8)).toBe(0);
    expect(steps(40)).toBe(0);
  });

  it('reaches the bark through createPlant and partMaterials; plain materials ignore it', () => {
    const r = normalise({ version: 1, id: 't', kind: 'tree', seed: 3, detail: 0.2 } as never) as Recipe, g = grow(r);
    const p = createPlant(g, r, { barkRelief: { near: 2, far: 5 } });
    expect(((p.parts.bark!.material as THREE.Material).userData.wind as Record<string, { value: THREE.Vector2 }>).uBarkFade.value.toArray()).toEqual([2, 5]);
    p.setBark(null);
    expect(((p.parts.bark!.material as THREE.Material).userData.wind as Record<string, unknown>).uBarkFade).toBeDefined();
    const { material } = partMaterials('bark', g.parts.bark!, r, createWindUniforms(), windSettingsOf(g, r), true, null, null, 'none');
    expect(((material as THREE.Material).userData.wind as Record<string, { value: number }>).uBarkSteps.value).toBe(0);
    const plain = createBarkMaterial(r, createWindUniforms(), settings, false, null, { near: 1, far: 2 });
    expect(compiled(plain).f).not.toContain('uBarkFade');
  });
});
