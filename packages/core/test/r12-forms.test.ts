// The fern, flower, grass, litter and log behaviour of rounds 11 and 12 that had no tests: the dead-frond mat and a
// withered stand's browned, closed fronds; crozier scales; the cut-leaf basal clump; wheat's ear and barley's beard;
// feather grass's `sweep`; litter `twigs`, `sizeVary` and drifts; a flared stump's rounded foot; a hollyhock's throat.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import '../src/extras';
import type { MeshData, PlantGeometry } from '../src/geometry';
import type { Recipe } from '../src/recipe';

const load = (p: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', p, 'recipe.json'), 'utf8')) as Recipe;
const st = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const fo = (r: Recipe, f: Record<string, unknown>) => ({ ...r, foliage: { ...r.foliage, ...f } }) as Recipe;
const part = (g: PlantGeometry, n: string) => (g.parts as Record<string, MeshData | undefined>)[n]!;
const ys = (m: MeshData) => m.positions.filter((_, i) => i % 3 === 1);
const tris = (g: PlantGeometry) => g.stats.triangles;
const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0) / a.length;

describe('ferns', () => {
  const dry = load('fern/dry-bracken');
  it('dry bracken: every frond browned (no unbrowned leaf) and nothing below the ground', () => {
    const g = grow(dry), L = part(g, 'leaves');
    expect(Math.min(...Array.from(L.tint!))).toBeGreaterThanOrEqual(31);
    expect(Math.min(...ys(L), ...ys(part(g, 'bark')))).toBeGreaterThanOrEqual(0.0039);
    expect(tris(g)).toBeLessThanOrEqual(30000);
  });
  it('the dead-frond mat: dead fronds lie lower than standing ones', () => {
    const top = (r: Recipe) => mean(ys(part(grow(r), 'leaves')));
    expect(top(st(dry, { dead: 1 }))).toBeLessThan(top(st(dry, { dead: 0.1 })));
  });
  it('a crozier carries brown scales; without croziers there are none', () => {
    const f = load('fern/fiddlehead'), a = grow(f), b = grow(st(f, { crosiers: 0 }));
    const scale = (g: PlantGeometry) => Array.from(part(g, 'leaves').tint ?? []).filter((t) => t >= 16 + 32 * 31 && t < 17 + 32 * 31).length;
    expect(scale(a)).toBeGreaterThan(0);
    expect(scale(b)).toBe(0);
    expect(tris(a)).toBeLessThanOrEqual(30000);
  });
});

describe('flowers', () => {
  it('a cut-leaved cup keeps its basal clump: more leaf triangles with basal leaves', () => {
    const b = load('flower/buttercup');
    expect(part(grow(b), 'leaves').indices.length).toBeGreaterThan(part(grow(st(b, { basalLeaves: 0 })), 'leaves').indices.length);
  });
  it('a hollyhock funnel shades its throat by tint: petal tints between petal (0) and centre (1)', () => {
    const t = Array.from(part(grow(load('flower/hollyhock')), 'petals').tint ?? []);
    expect(t.some((x) => x > 0.35 && x < 0.6)).toBe(true);
    expect(t.some((x) => x > 0.05 && x < 0.29)).toBe(false);
  });
  it('a foxglove flowers to near its tip: few closed buds', () => {
    expect((load('flower/foxglove').structure as { buds: number }).buds).toBeLessThanOrEqual(0.15);
  });
});

describe('grasses', () => {
  const wheat = load('grass/wheat');
  it('an ear\'s awns are one piece per grain: no awns, fewer triangles; deterministic', () => {
    expect(tris(grow(st(wheat, { awns: 0 })))).toBeLessThan(tris(grow(st(wheat, { awns: 0.5 }))));
    expect(Array.from(part(grow(wheat), 'blades').positions)).toEqual(Array.from(part(grow(wheat), 'blades').positions));
  });
  it('feather grass `sweep` leans the plumes toward +x, more with more sweep', () => {
    const f = load('grass/feather-grass'), x = (s: number) => mean(part(grow(st(f, { sweep: s })), 'blades').positions.filter((_, i) => i % 3 === 0));
    expect(x(1)).toBeGreaterThan(x(0.12));
    expect(x(0.12)).toBeGreaterThan(x(0) - 0.01);
  });
});

describe('litter', () => {
  const g = load('litter/green-litter');
  it('`twigs` adds two triangles a twig', () => expect(tris(grow(g)) - tris(grow(st(g, { twigs: 0 })))).toBe(2 * (g.structure as { twigs: number }).twigs));
  it('`sizeVary` spreads leaf sizes without changing the count', () => {
    const a = grow(fo(g, { sizeVary: 0 })), b = grow(fo(g, { sizeVary: 0.6 }));
    expect(tris(a)).toBe(tris(b));
    expect(Array.from(part(a, 'leaves').positions)).not.toEqual(Array.from(part(b, 'leaves').positions));
  });
  it('drifts (clumping past 0.8) leave bare ground: more empty cells than an even field', () => {
    const empty = (c: number) => {
      const p = part(grow(st(g, { clumping: c })), 'leaves').positions, cells = new Set<string>();
      for (let i = 0; i < p.length; i += 3) cells.add(`${Math.floor(p[i] / 0.1)},${Math.floor(p[i + 2] / 0.1)}`);
      return cells.size;
    };
    expect(empty(0.95)).toBeLessThan(empty(0.6));
  });
});

describe('stumps', () => {
  it('a flared stump: more sides than a plain one, its foot drawn in below the widest ring', () => {
    const s = load('log/stump'), a = grow(s), b = grow(st(s, { flare: 0.2 }));
    expect(part(a, 'bark').indices.length).toBeGreaterThan(part(b, 'bark').indices.length);
    const p = part(a, 'bark').positions, r = (lo: number, hi: number) => {
      let m = 0;
      for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= lo && p[i + 1] < hi) m = Math.max(m, Math.hypot(p[i], p[i + 2]));
      return m;
    };
    expect(r(-0.02, -0.005)).toBeLessThan(r(0.01, 0.05));
    expect(tris(a)).toBeLessThanOrEqual(8000);
  });
  it('ivy-stump stays within the log cap with its ivy', () => expect(tris(grow(load('log/ivy-stump')))).toBeLessThanOrEqual(8000));
});
