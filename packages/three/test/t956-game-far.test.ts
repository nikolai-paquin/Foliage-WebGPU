// T-956: the bake result's far fields without a GPU: the painted ('low') pair answers the new fields as the card far
// (farForm 'cards', farCards() the far it holds, formBytes 0). The baked path, which needs WebGL (the leaf far by
// default for a tree, the card far put off until read), is checked in a browser on the studio's game page.
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalise, type Recipe } from '@foliage/core';
import { bakeGamePlant } from '../src/game';

const recipe = normalise(JSON.parse(readFileSync(fileURLToPath(new URL('../../../plants/tree/oak/recipe.json', import.meta.url)), 'utf8')) as Recipe);

describe('game bake far fields (T-956)', () => {
  it('the painted pair is the card far', async () => {
    const b = await bakeGamePlant({} as THREE.WebGLRenderer, recipe, { quality: 'low' });
    expect(b.farForm).toBe('cards');
    expect(b.farCardsBaked).toBe(true);
    expect(b.farCards()).toBe(b.far);
    expect(b.formBytes('far')).toBe(0);
    b.dispose();
  }, 60000);
});
