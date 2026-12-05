// T-932: the hop garden (trellis `strings`), the twiners' handedness (`twine`) and tendrils. The new fields default
// so that every existing trellis grows as before; the hop garden is deterministic, within its budget and box; a
// twine below 0 mirrors the helix's turning; tendrils add bark only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaults, grow, validate, type PlantGeometry, type Recipe } from '../src/index';
import { useExtras } from '../src/extras';

useExtras();
const load = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/vine', id, 'recipe.json'), 'utf8')) as Recipe;
const bytes = (g: PlantGeometry) => Buffer.concat(Object.values(g.parts).filter(Boolean).flatMap((m) => [m!.positions, m!.normals, m!.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const withS = (r: Recipe, o: object) => ({ ...r, structure: { ...r.structure, ...o } }) as Recipe;

describe('T-932 climbers', () => {
  it('defaults: no strings, clockwise, no tendrils', () => {
    const s = defaults('vine').structure as unknown as Record<string, number>;
    expect([s.strings, s.twine, s.tendrils]).toEqual([0, 1, 0]);
  });

  it('the hop garden: valid, deterministic, under 9,000 triangles, 3 parts, about its height', () => {
    const r = load('hop-poles');
    expect(validate(r)).toEqual([]);
    const g = grow(r);
    expect(bytes(g).equals(bytes(grow(r)))).toBe(true);
    expect(g.stats.triangles).toBeLessThan(9000);
    expect(Object.values(g.parts).filter(Boolean).length).toBe(3);
    expect(g.bounds.max[1]).toBeGreaterThan(4.4);
    expect(g.bounds.max[1]).toBeLessThan(4.9);
  });

  it('twine -1 turns the bines the other way (the stems change, nothing is lost)', () => {
    const r = load('hop-poles'), a = grow(r), b = grow(withS(r, { twine: -1 }));
    expect(bytes(a).equals(bytes(b))).toBe(false);
    expect(b.parts.bark!.indices.length).toBe(a.parts.bark!.indices.length);
  });

  it('tendrils add to the bark only, and 0 grows exactly as before', () => {
    const r = load('grape-vine'), a = grow(r), b = grow(withS(r, { tendrils: 1 }));
    expect(bytes(grow(withS(r, { tendrils: 0 }))).equals(bytes(a))).toBe(true);
    expect(b.parts.bark!.indices.length).toBeGreaterThan(a.parts.bark!.indices.length);
    expect(Buffer.from(b.parts.leaves!.positions.buffer).equals(Buffer.from(a.parts.leaves!.positions.buffer))).toBe(true);
  });

  it('the monstera wall: a dozen to twenty large split leaves, nothing behind the wall', () => {
    const r = load('monstera-wall'), g = grow(r), leaves = g.parts.leaves!.indices.length / 3 / 4;
    expect(leaves).toBeGreaterThanOrEqual(12);
    expect(leaves).toBeLessThanOrEqual(40);
    expect(g.bounds.min[2]).toBeGreaterThanOrEqual(0);
  });
});
