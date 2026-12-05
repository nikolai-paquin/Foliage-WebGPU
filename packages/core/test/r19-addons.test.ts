// Round 19's default-off fields: a palm's `clump` (an areca's canes) and `bottle` (a bottle palm's trunk), a column
// cactus's `reach` (a candelabra euphorbia's crown), a rock bed's `path` (stepping stones), a log's `crook` (driftwood),
// a fungus's `circle` (a fairy ring) and a bracket's `wavy` (turkey tail). Left at 0 (or 1 for `clump`) each gives the
// same bytes as leaving it out; turned on each does what it says.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import type { Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import '../src/extras';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const set = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const without = (r: Recipe, k: string) => { const s = { ...r.structure } as Record<string, unknown>; delete s[k]; return { ...r, structure: s } as unknown as Recipe; };
// (the extent along x, y and z of every part, or of the points a filter keeps)
const ext = (g: PlantGeometry, keep = (_p: number[]) => true) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes(g)) for (let i = 0; i < m.positions.length; i += 3) {
    const p = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
    if (keep(p)) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
  }
  return hi.map((h, a) => h - lo[a]);
};

describe('round 19 fields', () => {
  it('at their defaults give the same bytes as left out', () => {
    for (const [p, k, v] of [['palm/areca-palm', 'clump', 1], ['palm/bottle-palm', 'bottle', 0], ['succulent/candelabra-euphorbia', 'reach', 0],
      ['rock/stepping-stones', 'path', 0], ['log/driftwood', 'crook', 0], ['fungus/fairy-ring', 'circle', 0], ['fungus/chicken-of-the-woods', 'wavy', 0]] as const) {
      const r = load(p);
      expect(bytes(grow(set(r, { [k]: v }))).equals(bytes(grow(without(r, k))))).toBe(true);
    }
  });

  it('clump grows several stems, wider than one', () => {
    const r = load('palm/areca-palm'), on = grow(r), off = grow(set(r, { clump: 1 }));
    expect(on.stats.triangles).toBeGreaterThan(off.stats.triangles * 4);
    expect(ext(on, (p) => p[1] < 0.3)[0]).toBeGreaterThan(ext(off, (p) => p[1] < 0.3)[0] * 2);
  });

  it('bottle swells the lower trunk', () => {
    const r = load('palm/bottle-palm'), band = (p: number[]) => p[1] > 0.8 && p[1] < 1;
    expect(ext(grow(r), band)[0]).toBeGreaterThan(ext(grow(set(r, { bottle: 0 })), band)[0] * 1.8);
  });

  it('reach spreads a column cactus\'s arms wider', () => {
    const r = load('succulent/candelabra-euphorbia');
    expect(ext(grow(r))[0]).toBeGreaterThan(ext(grow(set(r, { reach: 0 })))[0] * 1.5);
  });

  it('path lays a bed\'s stones in a line along x', () => {
    for (const seed of [212, 213, 214]) {
      const [x, , z] = ext(grow({ ...load('rock/stepping-stones'), seed }));
      expect(x).toBeGreaterThan(z * 2);
    }
  });

  it('crook bends a log sideways', () => {
    // (the crooked log as plants/log/driftwood was before T-917 made that plant the driftwood form)
    const r = {"version":1,"id":"driftwood","name":"Driftwood","kind":"log","seed":194,"structure":{"length":2.6,"radius":0.14,"taper":0.3,"bend":1,"endA":"worn","endB":"worn","stubs":3,"sink":0.1,"crook":0.8,"hollow":0},"surface":{"barkType":"weathered","bark":"#928e86","barkDeep":"#a09a90","barkAccent":"#b8a488","barkScale":0.5,"barkRough":0.8,"barkTwist":0.15,"wood":"#a9a59c","woodDark":"#6e6a62","heart":0.1}} as unknown as Recipe;
    expect(ext(grow(r))[2]).toBeGreaterThan(ext(grow(set(r, { crook: 0 })))[2] * 1.5);
  });

  it('circle stands the bodies on a ring, none near the middle', () => {
    for (const seed of [209, 210, 211]) {
      const g = grow({ ...load('fungus/fairy-ring'), seed }), P = g.parts.petals!.positions;
      let near = 0;
      for (let i = 0; i < P.length; i += 3) if (Math.hypot(P[i], P[i + 2]) < 0.35) near++;
      expect(near).toBe(0);
    }
  });

  it('wavy makes bracket shelves thinner', () => {
    // (one shelf's height, from its points standing out in front of the host's face)
    const r = load('fungus/chicken-of-the-woods'), th = (w: number) => ext(grow(set(r, { wavy: w, count: 1, ageVary: 0 })), (p) => p[2] > 0.02)[1];
    expect(th(1)).toBeLessThan(th(0) * 0.8);
  });
});
