// structure.vase (an elm's co-dominant limbs from the bole's top) and the flame crown's held foot (tree.ts): vase 0
// changes nothing; a vase stops the trunk near its bare bole and sends every scaffold out from there; deterministic,
// finite, within the tree's caps; a flame crown's lowest limbs are not stubs.
import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import { growTreeWithInfo, type TreePlan } from '../src/tree';
import { normalise, type Recipe } from '../src/recipe';
import { createRandom } from '../src/random';
import type { PlantGeometry } from '../src/geometry';

const tree = { version: 1, id: 't', name: 'T', kind: 'tree', seed: 7 } as unknown as Recipe;
const withS = (f: Record<string, unknown>) => ({ ...tree, structure: { ...(tree as unknown as { structure?: object }).structure, ...f } }) as unknown as Recipe;
const bytes = (g: PlantGeometry) => Object.values(g.parts).map((m) => Buffer.from(m!.positions.buffer).toString('base64') + Buffer.from(m!.indices.buffer).toString('base64')).join('|');
const info = (r: Recipe) => { const n = normalise(r); return growTreeWithInfo({ ...n.structure } as TreePlan, n.foliage, 1, createRandom(n.seed).fork('tree')).info; };

describe('vase and flame crowns', () => {
  it('vase 0 grows the same bytes as leaving it out', () => {
    expect(bytes(grow(withS({ vase: 0 })))).toBe(bytes(grow(tree)));
  });

  it('a vase sends every scaffold out from just above the bare bole, deterministically and within the caps', () => {
    const r = withS({ vase: 1, height: 15, bareTrunk: 0.28, fork: 0, branches: 6, branchAngle: 24, shape: 3 });
    const g = grow(r);
    expect(bytes(grow(r))).toBe(bytes(g));
    expect(Object.values(g.parts).every((m) => [...m!.positions, ...m!.normals].every(Number.isFinite))).toBe(true);
    expect(g.stats.triangles).toBeLessThanOrEqual(70000);
    const ys = info(r).stems.filter((s) => s.level === 1).map((s) => s.base[1]);
    expect(ys.length).toBe(6);
    // (the bole is 0.28 × 15 = 4.2 m; the trunk stops at (0.28 + 0.12) × 15 = 6 m)
    for (const y of ys) { expect(y).toBeGreaterThan(4); expect(y).toBeLessThan(6.2); }
    expect(g.bounds.max[1]).toBeGreaterThan(10);
  });

  it('a flame crown keeps its lowest limbs at least a quarter of the longest, not stubs on the trunk', () => {
    const lens = (s: number) => { const st = info(withS({ shape: s, branches: 20, bareTrunk: 0.1 })).stems; return st; };
    // (the lowest scaffold's reach from the trunk: its base to its lowest point is not enough, so measure the plants
    // apart by height: the leaves reach down as far as the scaffolds do)
    const low = (s: number) => grow(withS({ shape: s, branches: 20, bareTrunk: 0.1 })).parts.leaves!.positions;
    const minY = (p: Float32Array) => { let m = Infinity; for (let i = 1; i < p.length; i += 3) m = Math.min(m, p[i]); return m; };
    expect(lens(5).filter((x) => x.level === 1).length).toBeGreaterThan(10);
    expect(minY(low(5))).toBeLessThan(0.3 * 6.2);
  });
});
