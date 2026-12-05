import { describe, expect, it } from 'vitest';
import { defaults, normalise, validate } from '@foliage/core';
import { codeSnippet, decodeRecipe, encodeRecipe, fromBase64Url, minimalRecipe, recipeFromHash, shareUrl, toBase64Url } from '../src/share';

const edited = () => {
  const r = defaults('tree');
  r.seed = 42; r.name = 'Café tree'; r.id = 'cafe-tree';
  r.structure.height = 9; r.surface.leaf = '#336699'; r.detail = 0.5;
  return r;
};

describe('minimalRecipe', () => {
  it('keeps only identity, seed and the values that differ from the defaults', () => {
    expect(minimalRecipe(edited())).toEqual({
      version: 1, id: 'cafe-tree', name: 'Café tree', kind: 'tree', seed: 42, detail: 0.5,
      structure: { height: 9 }, surface: { leaf: '#336699' },
    });
  });
  it('leaves out layers and detail when nothing changed', () => {
    expect(Object.keys(minimalRecipe(defaults('bush'))).sort()).toEqual(['id', 'kind', 'name', 'seed', 'version']);
  });
  it('is a valid recipe that normalises back to the full one', () => {
    const min = minimalRecipe(edited());
    expect(validate(min)).toEqual([]);
    expect(normalise(min)).toEqual(normalise(edited()));
  });
});

describe('share encoding', () => {
  it('round-trips a recipe, including non-ASCII names', () => {
    expect(decodeRecipe(encodeRecipe(edited()))).toEqual(normalise(edited()));
  });
  it('uses only URL-safe characters', () => {
    expect(encodeRecipe(edited())).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(toBase64Url('ÿþ?>>')).not.toMatch(/[+/=]/);
    expect(fromBase64Url(toBase64Url('héllo ✓'))).toBe('héllo ✓');
  });
  it('reads a recipe from an address hash and refuses rubbish', () => {
    const url = shareUrl(edited(), 'https://x.test/studio/?plant=a#old');
    expect(url.startsWith('https://x.test/studio/?plant=a#r=')).toBe(true);
    expect(recipeFromHash(url.slice(url.indexOf('#')))).toEqual(normalise(edited()));
    expect(recipeFromHash('')).toBeNull();
    expect(recipeFromHash('#r=!!!')).toBeNull();
    expect(decodeRecipe(toBase64Url('{"kind":"tree"}'))).toBeNull();
    expect(decodeRecipe(toBase64Url(JSON.stringify({ ...minimalRecipe(edited()), seed: -1 })))).toBeNull();
  });
});

describe('codeSnippet', () => {
  it('shows grow and createPlant with the minimal recipe', () => {
    const code = codeSnippet(edited());
    expect(code).toContain('grow(recipe)');
    expect(code).toContain('createPlant');
    expect(code).toContain('"height": 9');
  });
});
