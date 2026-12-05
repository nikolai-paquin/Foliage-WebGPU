import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '@foliage/core/extras';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { barkJoin } from '../src/bark';
import { createPlant } from '../src/plant';
import { barkMain } from '../src/glsl/bark';

// T-876c: where a limb's collar meets its parent's bark, only rough bark picks one bark or the other by the higher
// relief (the interlock). On smooth and papery bark that pick cut the few marks into a white chip with a torn edge
// (beech) and a ruled seam (birch); there the two must cross-fade, the relief having no say. The shader's blend reads
// uBarkJoin.x as the relief's say; these check it is nothing for the smooth barks and that the shader multiplies the
// height term by it, and that the dark branch bark ridge, which read as a smudge or a crack, is gone.
const plant = (id: string): Recipe => JSON.parse(readFileSync(new URL(`../../../plants/tree/${id}/recipe.json`, import.meta.url), 'utf8'));
function join(id: string) {
  const recipe = normalise({ ...plant(id), detail: 0.2 });
  const p = createPlant(grow(recipe), recipe);
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>' };
  (p.parts.bark!.material as THREE.Material).onBeforeCompile(shader as never, undefined as never);
  const v = shader.uniforms.uBarkJoin.value as number[];
  p.dispose();
  return v;
}

describe('collar join by bark roughness', () => {
  it('gives the relief no say on smooth and papery bark, full say on furrowed and plated', () => {
    for (const id of ['beech', 'birch', 'aspen', 'eucalyptus']) {
      const [x, , z] = join(id);
      expect(x, id).toBe(0);
      expect(z, id).toBe(0);
    }
    for (const id of ['oak', 'great-oak', 'maple', 'scots-pine']) expect(join(id)[0], id).toBe(1);
    // (patchy, rough enough for plates: a hard pick, so each plate keeps its edge; no colour fade across the plates)
    const lp = join('london-plane');
    expect(lp[0]).toBe(1);
    expect(lp[1]).toBeLessThan(0.02);
    expect(lp[2]).toBe(0);
    // (it goes over smoothly with the relief's depth, not by kind alone)
    expect(barkJoin('stringy', 0.6)[0]).toBeGreaterThan(0);
    expect(barkJoin('stringy', 0.6)[0]).toBeLessThan(1);
  });

  it('weights the height term by it, and draws no ridge line', () => {
    expect(barkMain).toMatch(/uBarkJoin\.x \* \(par \? h - h2 : h2 - h\)/);
    expect(barkMain).not.toMatch(/branch bark ridge|float ridge/);
  });
});
