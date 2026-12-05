// T-922: a tree using a feature that moved to the add-on (root net, stilt roots, rosettes, smoke plumes) is seen as
// needing the add-on by needsExtrasFor, the check the element and r3f make before growing, so they load
// '@foliage/three/extras' first for it (and for a scene naming it) exactly as for an add-on kind.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { needsExtrasFor } from '../src/addons';

const plant = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/tree', id, 'recipe.json'), 'utf8'));

describe('the element and r3f wait for the add-on for the moved tree features', () => {
  it('a root-net tree, as a plant and in a scene, needs it; a plain tree does not', () => {
    for (const id of ['maple', 'maple-autumn', 'london-plane', 'linden', 'sweet-chestnut', 'ancient-oak']) expect(needsExtrasFor(plant(id))).toBe(true);
    expect(needsExtrasFor(plant('oak'))).toBe(false);
    expect(needsExtrasFor({ items: [{ plant: 'maple' }] }, plant)).toBe(true);
    expect(needsExtrasFor({ items: [{ plant: 'oak' }] }, plant)).toBe(false);
  });
  it('and not once it is loaded', async () => {
    await import('../src/extras');
    expect(needsExtrasFor(plant('maple'))).toBe(false);
  });
});
