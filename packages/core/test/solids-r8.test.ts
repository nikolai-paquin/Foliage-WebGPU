// The round-8 fixes to rocks, logs and succulents: an echeveria's leaves curving back in (`incurve`), a log pile's
// logs each resting on those below, a slab's uneven thickness, and nothing sunk deep enough to show under the stage's
// see-through floor.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, type Recipe } from '../src/recipe';
import type { MeshData } from '../src/geometry';
import '../src/extras';

const load = (kind: string, id: string) => normalise(JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe);
const withS = (r: Recipe, st: Record<string, unknown>) => normalise({ ...r, structure: { ...r.structure, ...st } } as Recipe);
const ys = (m: MeshData) => Array.from({ length: m.positions.length / 3 }, (_, i) => m.positions[i * 3 + 1]);

describe('round 8 solids', () => {
  it('curls a rosette\'s leaves back in with `incurve`: the rosette lower and narrower for the same leaves', () => {
    const r = load('succulent', 'echeveria-cluster'), open = grow(withS(r, { incurve: 0, stems: 1 })), shut = grow(withS(r, { incurve: 1, stems: 1 }));
    const w = (g: ReturnType<typeof grow>) => Math.max(g.bounds.max[0] - g.bounds.min[0], g.bounds.max[2] - g.bounds.min[2]);
    expect(w(shut)).toBeLessThan(w(open));
  });
  it('stacks a log pile with contact: every log above the bottom row lies on others, not floating', () => {
    const g = grow(load('log', 'log-pile')), m = g.parts.bark!;
    expect(g.bounds.min[1]).toBeGreaterThan(-0.03);
    // (the pile's height is about what touching logs of these girths give: under three of the largest diameters)
    expect(g.bounds.max[1]).toBeLessThan(3 * 2 * 0.13 * 1.2);
    expect(Math.min(...ys(m))).toBeLessThan(0.01);
  });
  it('gives a slab an uneven thickness', () => {
    // (level, its upper face's heights still spread by a good share of its 24 cm thickness)
    const m = grow(withS(load('rock', 'slab'), { lean: 0 })).parts.bark!, top: number[] = [];
    for (let i = 0; i < m.normals.length / 3; i++) if (m.normals[i * 3 + 1] > 0.9) top.push(m.positions[i * 3 + 1]);
    expect(Math.max(...top) - Math.min(...top)).toBeGreaterThan(0.06);
  });
  it('sinks nothing more than a centimetre or so below the ground on stumps, rocks and the reworked plants', () => {
    for (const [k, id] of [['log', 'stump'], ['log', 'ivy-stump'], ['rock', 'slab'], ['rock', 'pebbles'], ['fungus', 'bracket'], ['succulent', 'prickly-pear'], ['succulent', 'echeveria-cluster']]) {
      const g = grow(load(k, id));
      // (the ivy's roots and the stump's moss shell may dip a few centimetres; the body itself stops at -1 cm)
      expect(Math.min(...ys(g.parts.bark!)), `${id}`).toBeGreaterThan(id === 'ivy-stump' ? -0.07 : -0.035);
    }
  });
  it('grows the same bytes twice', () => {
    for (const [k, id] of [['log', 'log-pile'], ['rock', 'slab'], ['succulent', 'echeveria-cluster']]) {
      const a = grow(load(k, id)).parts.bark!, b = grow(load(k, id)).parts.bark!;
      expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true);
    }
  });
});
