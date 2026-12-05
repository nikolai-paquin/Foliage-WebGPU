// T-980: a ground names plants that may be missing (groundMissing), its optional trees and the cover's heads and
// top fade are validated, and every ground in grounds/ is valid and within its byte limit.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { groundMissing, groundPlants, validateGround, type GroundRecipe } from '../src/ground';

const ROOT = join(__dirname, '../../..');
const grounds = readdirSync(join(ROOT, 'grounds')).map((d) => JSON.parse(readFileSync(join(ROOT, 'grounds', d, 'ground.json'), 'utf8')) as GroundRecipe);
const plantIds = new Set(readdirSync(join(ROOT, 'plants')).flatMap((k) => readdirSync(join(ROOT, 'plants', k))));

describe('T-980 grounds', () => {
  it('every ground is valid', () => {
    for (const g of grounds) expect(validateGround(g), g.id).toEqual([]);
  });
  it('every plant a ground names exists (trees included)', () => {
    for (const g of grounds) expect(groundMissing(g, (id) => plantIds.has(id), true), g.id).toEqual([]);
  });
  it('lists missing ids once, in order, and trees only when asked', () => {
    const g = { ...grounds.find((x) => x.id === 'broadleaf-forest-floor')! };
    const gone = new Set(['oak-litter', 'bramble', 'oak']);
    expect(groundMissing(g, (id) => !gone.has(id))).toEqual(['oak-litter', 'bramble']);
    expect(groundMissing(g, (id) => !gone.has(id), true)).toEqual(['oak-litter', 'bramble', 'oak']);
    expect(groundPlants(g).trees).toEqual(['oak', 'beech']);
  });
  it('checks trees, heads and topFade', () => {
    const g = structuredClone(grounds[0]);
    expect(validateGround({ ...g, trees: [{ id: 'Oak', density: 10 }] })).toContain('trees[0].id: an id (a-z, 0-9, -)');
    expect(validateGround({ ...g, trees: new Array(5).fill({ id: 'oak', density: 1 }) })).toContain('trees: a list of up to 4 { id, density }');
    expect(validateGround({ ...g, cover: { ...(g.cover ?? { grass: [{ id: 'meadow', share: 1 }] }), heads: 2 } })).toContain('cover.heads: a number in 0..1');
    expect(validateGround({ ...g, cover: { ...(g.cover ?? { grass: [{ id: 'meadow', share: 1 }] }), topFade: -1 } })).toContain('cover.topFade: a number in 0..1');
  });
});
