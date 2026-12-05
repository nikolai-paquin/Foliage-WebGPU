import { describe, expect, it } from 'vitest';
import '@foliage/core/extras';
import { barkRequest, meshRequest, plantRecipe, pushFor, recipeKey, scatterRecipe } from '../src/recipe';

describe('recipe key', () => {
  it('is the same for the same plant written two ways', () => {
    expect(recipeKey({ kind: 'tree', seed: 3 })).toBe(recipeKey({ seed: 3, kind: 'tree', structure: {} }));
  });
  it('changes with the seed and the detail props', () => {
    const base = { kind: 'tree', seed: 3 };
    expect(recipeKey(base, 4)).not.toBe(recipeKey(base));
    expect(recipeKey(base, undefined, 0.5)).not.toBe(recipeKey(base));
  });
});

describe('props over recipe', () => {
  it('lays seed and detail over the recipe without touching it', () => {
    const input = { kind: 'bush', seed: 1 };
    const r = plantRecipe(input, 9, 0.4);
    expect(r.seed).toBe(9);
    expect(r.detail).toBe(0.4);
    expect(input).toEqual({ kind: 'bush', seed: 1 });
  });
  it('keeps the recipe seed when no prop is given', () => {
    expect(plantRecipe({ kind: 'tree', seed: 5 }).seed).toBe(5);
  });
});

describe('scatter recipe', () => {
  it('shares the count out evenly, the first recipes taking the rest', () => {
    const s = scatterRecipe([{ kind: 'tree' }, { kind: 'bush' }, { kind: 'fern' }], 8, 3, 1);
    expect(s.items.map((i) => i.count)).toEqual([3, 3, 2]);
    expect(s.radius).toBe(3);
    expect(s.ground).toBe(false);
  });
  it('drops recipes that get none', () => {
    expect(scatterRecipe([{ kind: 'tree' }, { kind: 'bush' }], 1, 3, 1).items).toHaveLength(1);
  });
});

describe('push', () => {
  it('is a share of the plant height, capped at half a bend', () => {
    expect(pushFor(1, 0, 4)).toEqual([0.25, 0]);
    const [x, z] = pushFor(10, 0, 1);
    expect(x).toBeCloseTo(0.55);
    expect(z).toBeCloseTo(0);
  });
});

describe('bark request', () => {
  it('asks for the recipe pack only when barkSrc is given and no textures were passed', () => {
    expect(barkRequest('furrowed', undefined, '/bark')).toBe('furrowed');
    expect(barkRequest('furrowed', null, '/bark')).toBe('furrowed');
    expect(barkRequest('furrowed', undefined, undefined)).toBeNull();
    expect(barkRequest('furrowed', {}, '/bark')).toBeNull();
    expect(barkRequest('none', undefined, '/bark')).toBeNull();
    expect(barkRequest(undefined, undefined, '/bark')).toBeNull();
  });
  it('reads the pack out of a normalised recipe', () => {
    expect(barkRequest(plantRecipe({ kind: 'tree', surface: { barkPack: 'plated' } }).surface.barkPack, undefined, '/b')).toBe('plated');
  });
});

describe('mesh request', () => {
  const log = (mesh?: string) => plantRecipe({ kind: 'log', structure: mesh ? { mesh } : {} });
  it('asks for the recipe mesh only when meshSrc is given and the recipe names one', () => {
    expect(meshRequest(log('driftwood/driftwood-root'), '/mesh')).toBe('driftwood/driftwood-root');
    expect(meshRequest(log('driftwood/driftwood-root'), undefined)).toBeNull();
    expect(meshRequest(log('none'), '/mesh')).toBeNull();
    expect(meshRequest(log(), '/mesh')).toBeNull();
    expect(meshRequest(plantRecipe({ kind: 'tree' }), '/mesh')).toBeNull();
  });
});
