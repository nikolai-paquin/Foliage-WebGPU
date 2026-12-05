// T-976, the sea skin's two recipe fields: `polyp` and `tips` validate, default to 0, and touch no geometry but the
// tint, and only where `tips` is above 0 (so every recipe written before them grows byte-identical, as
// scripts/geometry-hash.mjs also proves). The barnacles come in a spread of sizes, the barrel sponge stands taller
// than wide, and the finger coral's stems start across its base.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import '../src/extras';

const read = (id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants/aquatic', id, 'recipe.json'), 'utf8')) as Recipe;
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => Buffer.compare(Buffer.from(new Float64Array(Array.from(a)).buffer), Buffer.from(new Float64Array(Array.from(b)).buffer)) === 0;
const with_ = (r: Recipe, s: Record<string, number>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;

describe('T-976 sea skin fields', () => {
  it('validate within their ranges and default to 0', () => {
    const r = read('staghorn-coral'), st = normalise(r).structure as unknown as Record<string, number>;
    expect(st.polyp).toBe(0); expect(st.tips).toBe(0);
    expect(validate(with_(r, { polyp: 0.005, tips: 0.5 }))).toEqual([]);
    expect(validate(with_(r, { polyp: 0.05 }))).not.toEqual([]);
    expect(validate(with_(r, { tips: 1.5 }))).not.toEqual([]);
  });
  for (const id of ['staghorn-coral', 'table-coral', 'brain-coral', 'sea-fan', 'sea-whip', 'giant-kelp']) it(`${id}: polyp changes nothing, tips only the tint`, () => {
    const r = read(id), a = grow(r), b = grow(with_(r, { polyp: 0.004 })), c = grow(with_(r, { tips: 0.6 }));
    for (const k of Object.keys(a.parts) as 'bark'[]) {
      for (const f of ['positions', 'normals', 'uvs', 'indices', 'wind'] as const) { expect(same(a.parts[k]![f], b.parts[k]![f])).toBe(true); expect(same(a.parts[k]![f], c.parts[k]![f])).toBe(true); }
      expect(same(a.parts[k]!.tint!, b.parts[k]!.tint!)).toBe(true);
    }
  });
  it('barnacles come in a spread of sizes', () => {
    const g = grow(read('barnacles')), p = g.parts.bark!.positions;
    // (heights of the shells' tops cluster by size: the tallest well over twice the median)
    const ys: number[] = [];
    for (let i = 1; i < p.length; i += 3) ys.push(p[i]);
    ys.sort((x, y) => x - y);
    expect(ys[ys.length - 1]).toBeGreaterThan(ys[Math.floor(ys.length * 0.5)] * 2);
  });
  it('the barrel sponge stands taller than wide; the finger coral grows from across its base', () => {
    const b = grow(read('barrel-sponge'));
    expect(b.bounds.max[1] - b.bounds.min[1]).toBeGreaterThan(b.bounds.max[0] - b.bounds.min[0]);
    const f = grow(read('finger-coral')), p = f.parts.bark!.positions;
    let far = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 0.005) far = Math.max(far, Math.hypot(p[i], p[i + 2]));
    expect(far).toBeGreaterThan(0.05);
  });
});
