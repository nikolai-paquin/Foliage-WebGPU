// Every rock, log and mushroom recipe under plants/: valid, deterministic, within its kind's triangle cap, cheaper at
// the lower details a scene scatters them at, finite and standing on (or just sunk into) the ground, and still.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { bracketsOn } from '../src/fungus';
import { surfacePoints } from '../src/attach';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const CAP = { rock: 6000, log: 8000, fungus: 6000 } as const;
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));
const recipes = (Object.keys(CAP) as (keyof typeof CAP)[]).flatMap((kind) =>
  readdirSync(join(PLANTS, kind)).map((id) => ({ kind, id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe })));

describe.each(recipes)('$kind $id', ({ kind, recipe }) => {
  const g = grow(recipe);

  it('is valid, small, and grows the same bytes twice', () => {
    expect(validate(recipe)).toEqual([]);
    expect(JSON.stringify(recipe).length).toBeLessThan(2048);
    expect(bytes(grow(recipe)).equals(bytes(g))).toBe(true);
  });

  it('keeps within its cap, and lower detail is cheaper but not empty', () => {
    const full = g.stats.triangles, mid = grow({ ...recipe, detail: 0.4 }).stats.triangles, low = grow({ ...recipe, detail: 0.1 }).stats.triangles;
    expect(full).toBeLessThanOrEqual(CAP[kind]);
    expect(mid).toBeLessThanOrEqual(full);
    expect(low).toBeLessThanOrEqual(mid);
    expect(low).toBeGreaterThan(0);
    expect(mid).toBeLessThan(full);
  });

  it('is finite, on the ground, of a sane size, with occlusion filled', () => {
    for (const m of meshes(g)) {
      expect(m.positions.every(Number.isFinite)).toBe(true);
      expect(m.normals.every(Number.isFinite)).toBe(true);
      expect(m.occlusion.length).toBe(m.positions.length / 3);
      expect(m.occlusion.every((o) => o >= 0 && o <= 1)).toBe(true);
    }
    expect(g.bounds.min[1]).toBeGreaterThan(-0.2);
    expect(g.bounds.max[1]).toBeGreaterThan(0.01);
    expect(Math.max(g.bounds.max[0] - g.bounds.min[0], g.bounds.max[2] - g.bounds.min[2])).toBeLessThan(8);
  });

  it('does not move in the wind (but a stump\'s leafy shoots may)', () => {
    for (const n of ['petals'] as const) expect(g.parts[n]?.wind.every((w) => w === 0) ?? true).toBe(true);
    if (kind !== 'log') expect(g.parts.bark?.wind.every((w) => w === 0) ?? true).toBe(true);
  });
});

describe('attach', () => {
  const log = grow({ version: 1, id: 'l', name: 'L', kind: 'log', seed: 4, structure: {} } as Recipe);
  it('picks seeded points on a host\'s sides', () => {
    const a = bracketsOn(log, 9, 6), b = bracketsOn(log, 9, 6);
    expect(a.length).toBe(6);
    expect(a).toEqual(b);
    for (const p of a) { expect(Math.abs(p.n[1])).toBeLessThan(0.45); expect(p.p[1]).toBeGreaterThan(0.06); }
  });
  it('filters by any rule', () => {
    const up = surfacePoints(log.parts.bark!, 2, 20, (_, n) => n[1] > 0.8);
    expect(up.length).toBe(20);
    expect(up.every((p) => p.n[1] > 0.8)).toBe(true);
  });
});

describe('log ends', () => {
  // (the triangles whose three corners carry one wood code: 0 sawn end grain, 0.1 a break's torn wood, give or take
  // the per-sliver tone of ± 0.04 a torn sliver carries in its tint)
  const tris = (m: MeshData, code: number) => {
    const out: number[][] = [];
    for (let k = 0; k < m.indices.length; k += 3) {
      const t = [m.indices[k], m.indices[k + 1], m.indices[k + 2]];
      if (t.every((i) => Math.abs(m.tint![i] - code) < 0.045)) out.push(t);
    }
    return out;
  };
  const make = (structure: object, seed = 4) => grow({ version: 1, id: 'l', name: 'L', kind: 'log', seed, structure } as Recipe);
  it('gives a sawn face a polar uv centred on the pith, the rim at length 1, continuous across each triangle', () => {
    for (const st of [{}, { form: 'stump', endB: 'sawn' }, { form: 'pile', count: 3 }, { hollow: 0.5 }]) {
      const m = make(st).parts.petals!, t = tris(m, 0), uv = (i: number) => [m.uvs[i * 2], m.uvs[i * 2 + 1]];
      expect(t.length).toBeGreaterThan(0);
      let centre = 0, rim = 0;
      for (const tri of t) for (const i of tri) {
        const L = Math.hypot(...uv(i));
        expect(L).toBeLessThanOrEqual(1 + 1e-5);
        if (L < 1e-6) centre++;
        if (L > 1 - 1e-5) rim++;
        for (const k of tri) expect(Math.hypot(uv(i)[0] - uv(k)[0], uv(i)[1] - uv(k)[1])).toBeLessThan(0.8);
      }
      expect(rim).toBeGreaterThan(0);
      if (!('hollow' in st)) expect(centre).toBeGreaterThan(0);
    }
  });
  it('gives a broken end the bark\'s uv (round, metres along), the same bytes twice', () => {
    const a = make({ endA: 'broken', endB: 'broken' }, 7), b = make({ endA: 'broken', endB: 'broken' }, 7), m = a.parts.petals!;
    expect(bytes(a).equals(bytes(b))).toBe(true);
    const t = tris(m, 0.1);
    expect(t.length).toBeGreaterThan(0);
    for (const tri of t) for (const i of tri) {
      expect(m.uvs[i * 2]).toBeGreaterThanOrEqual(0);
      expect(m.uvs[i * 2]).toBeLessThanOrEqual(1);
      expect(Math.abs(m.uvs[i * 2 + 1])).toBeLessThan(10);
    }
    expect(tris(m, 0).length).toBe(0);
  });
});

describe('rock forms', () => {
  const make = (structure: object, seed = 3) => grow({ version: 1, id: 'r', name: 'R', kind: 'rock', seed, structure } as Recipe);
  // (the mesh's separate stones: vertices welded by position, triangles joined through them)
  const stones = (m: MeshData) => {
    const up = Array.from({ length: m.positions.length / 3 }, (_, i) => i), key = new Map<string, number>();
    const root = (i: number): number => (up[i] === i ? i : (up[i] = root(up[i])));
    for (let i = 0; i < up.length; i++) {
      const k = [0, 1, 2].map((c) => Math.round(m.positions[i * 3 + c] * 1e5)).join();
      const j = key.get(k);
      if (j === undefined) key.set(k, i); else up[root(i)] = root(j);
    }
    for (let t = 0; t < m.indices.length; t += 3) { up[root(m.indices[t + 1])] = root(m.indices[t]); up[root(m.indices[t + 2])] = root(m.indices[t]); }
    const box = new Map<number, number[]>();
    for (let t = 0; t < m.indices.length; t++) {
      const i = m.indices[t], r = root(i), p = [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
      const b = box.get(r) ?? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let c = 0; c < 3; c++) { b[c] = Math.min(b[c], p[c]); b[c + 3] = Math.max(b[c + 3], p[c]); }
      box.set(r, b);
    }
    return [...box.values()];
  };
  const forms = [
    { form: 'boulder' }, { form: 'block', wear: 0.5 }, { form: 'slab', height: 0.15, beds: 4, strata: 0.8, lean: 15 }, { form: 'pillar', height: 3, size: 0.6 },
    { form: 'outcrop', beds: 5, joints: 2, dip: 12, count: 8 }, { form: 'wall', beds: 5, joints: 3, elongation: 2.4, height: 1.3 },
    { form: 'heap', count: 14, size: 0.45, spread: 0.8 }, { form: 'bed', count: 300, size: 0.1, spread: 0.35, sizeVary: 0.9, tintVary: 0.8 },
  ];
  it.each(forms)('grows $form: deterministic, capped, finite, unit normals, grounded, stone codes', (st) => {
    const g = make(st), m = g.parts.bark!;
    expect(bytes(make(st)).equals(bytes(g))).toBe(true);
    expect(g.stats.triangles).toBeLessThanOrEqual(6000);
    expect(g.stats.triangles).toBeGreaterThan(0);
    expect(m.positions.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < m.normals.length; i += 3) expect(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1)).toBeLessThan(1e-4);
    // (every tint still reads as stone, code 10, in the solid shader)
    expect(m.tint!.every((t) => Math.round(t * 10) === 10)).toBe(true);
    expect(g.bounds.min[1]).toBeGreaterThan(-0.2);
    expect(g.bounds.min[1]).toBeLessThan(0.001);
  });
  it.each(forms.filter((f) => ['heap', 'bed', 'outcrop', 'wall'].includes(f.form)))('lets no stone of a $form float', (st) => {
    const all = stones(make(st).parts.bark!);
    expect(all.length).toBeGreaterThan(st.form === 'bed' ? 100 : 5);
    for (const a of all) {
      if (a[1] < 0.005) continue;
      // (off the ground, it rests on another stone whose footprint overlaps its own and whose top reaches its bottom)
      const rests = all.some((b) => b !== a && b[0] < a[3] && b[3] > a[0] && b[2] < a[5] && b[5] > a[2] && b[4] >= a[1] - 0.01 && b[1] < a[1]);
      expect(rests).toBe(true);
    }
  });
});
