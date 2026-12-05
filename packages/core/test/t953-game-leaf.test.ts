// T-953: the leaf near form's two crown rules: a clipped bush keeps its skin of leaves before its inside, and a
// rosette's strap leaves are widened, not lengthened; both seeded, deterministic and within the budget.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type MeshData, type Recipe } from '../src/index';
import '../src/extras';
import { growGameLeaf, leafFormOf } from '../src/game';

const read = (kind: string, id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/${kind}/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const hedge = read('bush', 'privet-hedge'), dragon = read('tree', 'dragon-tree'), oak = read('tree', 'oak');
const bytes = (m: MeshData) => [m.positions, m.normals, m.uvs, m.wind, m.indices].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64')).join('|');
// (the share of a mesh's vertices within the skin, by the envelope's measure)
const skin = (m: MeshData, q: (p: [number, number, number]) => number) => {
  let n = 0;
  for (let i = 0; i < m.positions.length; i += 3) if (q([m.positions[i], m.positions[i + 1], m.positions[i + 2]]) >= 0.8) n++;
  return n / (m.positions.length / 3);
};

describe('leafFormOf (T-953)', () => {
  it('a sheared bush has a skin, a rosette of linear leaves straps, an oak neither', () => {
    expect(leafFormOf(hedge).shell).toBeTypeOf('function');
    expect(leafFormOf(hedge).strap).toBeUndefined();
    expect(leafFormOf(dragon).strap).toBe(true);
    expect(leafFormOf(dragon).shell).toBeUndefined();
    expect(leafFormOf(oak)).toEqual({});
  });
});

describe('clipped bush: the skin first (T-953)', () => {
  const full = grow({ ...hedge, detail: 1 }), q = leafFormOf(hedge).shell!;
  it('is deterministic and within its budget, at 3,500, 5,000 and 8,000', () => {
    for (const budget of [3500, 5000, 8000]) {
      const a = growGameLeaf(hedge, { budget, from: full }), b = growGameLeaf(hedge, { budget });
      expect(bytes(a.parts.leaves!)).toBe(bytes(b.parts.leaves!));
      expect(a.stats.triangles).toBeLessThanOrEqual(budget);
      expect(a.stats.triangles).toBeGreaterThan(budget * 0.95);
    }
  }, 60000);
  it('keeps the skin before the inside, and stays inside the detailed bounds but for the enlarged leaves', () => {
    const g = growGameLeaf(hedge, { budget: 3500, from: full });
    expect(skin(full.parts.leaves!, q)).toBeLessThan(0.85);
    expect(skin(g.parts.leaves!, q)).toBeGreaterThan(0.97);
    // (an enlarged card at the clipped faces' edges stands out by up to 10 cm at 3,500)
    for (let k = 0; k < 3; k++) {
      expect(g.bounds.min[k]).toBeGreaterThan(full.bounds.min[k] - 0.2);
      expect(g.bounds.max[k]).toBeLessThan(full.bounds.max[k] + 0.2);
    }
  });
});

describe('rosette straps: widened, not lengthened (T-953)', () => {
  it('keeps the tufts within the detailed leaves bounds, deterministic and within budget', () => {
    const full = grow({ ...dragon, detail: 1 }), a = growGameLeaf(dragon, { budget: 12000, from: full }), b = growGameLeaf(dragon, { budget: 12000 });
    expect(bytes(a.parts.leaves!)).toBe(bytes(b.parts.leaves!));
    expect(a.stats.triangles).toBeLessThanOrEqual(12000);
    expect(a.leafForm.leaves!.scale).toBeGreaterThan(1.5);
    // (a strap lengthened by the scale would reach well past the detailed crown; widened, the crown's reach holds)
    const reach = (m: MeshData) => { let r = 0; for (let i = 0; i < m.positions.length; i += 3) r = Math.max(r, Math.hypot(m.positions[i], m.positions[i + 2])); return r; };
    expect(reach(a.parts.leaves!)).toBeLessThan(reach(full.parts.leaves!) * 1.08);
  }, 60000);
});
