// T-904, damaged trees: structure.snap (the trunk broken off, a splintered end), dieback (dead limbs, bare, their twigs
// gone) and stubs (main branches broken short). Each is off at 0 and leaves the tree as it was; on, it is seeded, within
// the tree budget, and nothing grows above the break.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';

const load = (id: string) => normalise(JSON.parse(readFileSync(join(__dirname, `../../../plants/tree/${id}/recipe.json`), 'utf8')) as Recipe);
const oak = load('oak'), pine = load('dead-pine');
const with_ = (r: Recipe, s: Record<string, number>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const bytes = (r: Recipe) => Buffer.concat(Object.values(grow(r).parts).flatMap((m) => (m ? [m.positions, m.normals, m.uvs, m.indices] : [])).map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)));
const tris = (r: Recipe, part: 'bark' | 'leaves') => (grow(r).parts[part]?.indices.length ?? 0) / 3;

describe('damaged trees', () => {
  it('validates the fields and their ranges', () => {
    expect(validate(with_(oak, { snap: 0.5, dieback: 0.3, stubs: 0.4 }))).toEqual([]);
    expect(validate(with_(oak, { snap: 1.2 })).length).toBeGreaterThan(0);
    expect(validate(with_(oak, { dieback: -0.1 })).length).toBeGreaterThan(0);
  });

  it('changes nothing when the fields are 0 or left out', () => {
    const r = JSON.parse(readFileSync(join(__dirname, '../../../plants/tree/oak/recipe.json'), 'utf8')) as Recipe;
    expect(bytes(with_(oak, { snap: 0, dieback: 0, stubs: 0 })).equals(bytes(r))).toBe(true);
  });

  it('is deterministic', () => {
    const r = with_(oak, { snap: 0.55, dieback: 0.3, stubs: 0.3 });
    expect(bytes(r).equals(bytes(r))).toBe(true);
  });

  it('snap removes everything above the break, splinters standing a little over it', () => {
    // (an oak's limbs from below the break may still reach above it; the crown's top is gone)
    const g = grow(with_(oak, { snap: 0.4 }));
    expect(g.bounds.max[1]).toBeLessThan(grow(oak).bounds.max[1] * 0.75);
    expect(g.stats.triangles).toBeLessThan(grow(oak).stats.triangles);
    // (a bare snag: the break at 0.5, nothing far above it but splinters)
    const s = grow(with_(pine, { snap: 0.5 })), Hp = (pine.structure as { height: number }).height;
    expect(s.bounds.max[1]).toBeGreaterThan(0.5 * Hp);
    expect(s.bounds.max[1]).toBeLessThan(0.5 * Hp + 1.5);
  });

  it('dieback bares the crown by its share, keeping the wood', () => {
    const l0 = tris(oak, 'leaves'), l3 = tris(with_(oak, { dieback: 0.35 }), 'leaves'), l1 = tris(with_(oak, { dieback: 1 }), 'leaves');
    expect(l3).toBeLessThan(l0 * 0.8);
    expect(l3).toBeGreaterThan(l0 * 0.2);
    expect(l1).toBe(0);
    expect(tris(with_(oak, { dieback: 1 }), 'bark')).toBeGreaterThan(tris(oak, 'bark') * 0.3);
  });

  it('stubs shorten the main branches and stay within budget', () => {
    const a = grow(pine), b = grow(with_(pine, { stubs: 1 }));
    const w = (g: typeof a) => Math.max(g.bounds.max[0] - g.bounds.min[0], g.bounds.max[2] - g.bounds.min[2]);
    expect(w(b)).toBeLessThan(w(a));
    for (const id of ['snapped-pine', 'storm-broken-oak', 'snag-stub', 'stag-oak', 'dying-birch', 'ghost-pine']) {
      const g = grow(load(id));
      expect(g.stats.triangles).toBeLessThan(70000);
      expect(g.bounds.min[1]).toBeGreaterThan(-0.3);
    }
  });
});
