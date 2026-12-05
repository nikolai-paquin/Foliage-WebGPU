// The skin and solid hooks (tsl/skin.ts, tsl/solid.ts) build node materials in Node for the add-on kinds without
// throwing (construction only: Node has no WebGPU to compile them), and stand in for the classic ones as the callers
// read them: the skin keeps its wind uniforms on userData.wind, the solid keeps a rock front-sided and the rest double.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalise, type Recipe } from '@foliage/core';
import '@foliage/core/extras';
import { hooks } from '../src/tsl/skin';
import { createWindUniforms } from '../src/wind';

const plant = (kind: string, id: string): Recipe => normalise(JSON.parse(readFileSync(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url), 'utf8')));
const settings = { height: 1, sway: 0.3, flutter: 0.3, stiffness: 1 } as never;

describe('TSL skin and solid hooks (T-1112)', () => {
  it('registers skin and solid', () => {
    expect(typeof hooks.skin).toBe('function');
    expect(typeof hooks.solid).toBe('function');
  });
  for (const [kind, id] of [['succulent', 'echeveria-cluster'], ['bamboo', 'bamboo'], ['aquatic', 'brain-coral'], ['aquatic', 'sea-anemone'], ['aquatic', 'encrusting-sponge'], ['aquatic', 'giant-clam'], ['aquatic', 'giant-kelp']]) {
    it(`builds the skin for ${kind}/${id}`, () => {
      const shared = createWindUniforms();
      const m = hooks.skin!(plant(kind, id), shared, settings);
      expect(m.isNodeMaterial).toBe(true);
      expect(m.fwSurface).toBeTruthy();
      expect(m.colorNode).toBeNull();
      expect(m.userData.wind.uTime).toBe(shared.uTime);
    });
  }
  for (const [kind, id] of [['rock', 'boulder'], ['rock', 'mossy-boulder'], ['rock', 'amethyst-cluster'], ['rock', 'snowy-boulder'], ['log', 'fallen-log'], ['log', 'driftwood'], ['fungus', 'toadstool'], ['fungus', 'glow-cap'], ['fungus', 'turkey-tail']]) {
    it(`builds the solid for ${kind}/${id}`, () => {
      const m = hooks.solid!(plant(kind, id), null);
      expect(m.isNodeMaterial).toBe(true);
      expect(m.fwSurface).toBeTruthy();
      expect(m.colorNode).toBeNull();
      expect(m.side).toBe(kind === 'rock' ? 0 : 2);
    });
  }
});
