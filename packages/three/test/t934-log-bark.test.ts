// T-934: a log's birch and charred bark (glsl/log-bark.ts) are spliced into the bark shader only for a log, so every
// tree of the same kind keeps its program text and key; every part the splice looks for is still in glsl/bark.ts.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import '@foliage/core/extras';
import '../src/extras';
import { createBarkMaterial } from '../src/materials';
import { createWindUniforms } from '../src/wind';

const frag = (r: Recipe) => {
  const m = createBarkMaterial(r, createWindUniforms(), { height: 1, sway: 0.5, flutter: 0.5, stiffness: 0.5 });
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  (m.onBeforeCompile as (s: typeof sh) => void)(sh);
  return { f: sh.fragmentShader, key: m.customProgramCacheKey() };
};
const log = (barkType: string) => normalise({ version: 1, id: 'l', kind: 'log', seed: 1, structure: { length: 1, radius: 0.1 }, surface: { barkType } } as never);
const tree = (barkType: string) => normalise({ version: 1, id: 't', kind: 'tree', seed: 1, surface: { barkType } } as never);

describe('log bark (T-934)', () => {
  it('a birch log has its own lenticels, peels and tone, a charred log no flecks; one discard each', () => {
    for (const t of ['papery', 'charred']) {
      const l = frag(log(t)), tr = frag(tree(t));
      expect(l.key).toBe(tr.key.replace(`-${t}`, `-${t}-log`));
      expect(l.f).not.toBe(tr.f);
      expect(l.f.match(/discard/g)).toHaveLength(1);
    }
    expect(frag(log('papery')).f).toContain('uBarkScale * 60.0');
    expect(frag(log('charred')).f).not.toContain('smoothstep(0.88, 0.92, fwN(q * vec2(40.0, 30.0)');
  });
  it('leaves trees and other log barks as they were', () => {
    expect(frag(tree('papery')).f).toContain('vec2 g = q * vec2(6.0, 20.0)');
    expect(frag(tree('papery')).key).toBe('foliage-bark-m4-papery');
    expect(frag(log('furrowed')).key).toBe('foliage-bark-m4-furrowed');
  });
});
