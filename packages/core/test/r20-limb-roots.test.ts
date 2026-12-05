// Roots dropped from the limbs (structure.rootLimbs): a banyan's pillar roots, off by default.
import { describe, expect, it } from 'vitest';
// (plants here use tree features the add-on grows: root net, stilt roots, rosettes or smoke plumes; T-922)
import '../src/extras';
import { grow } from '../src/grow';
import { validate, type Recipe } from '../src/recipe';

const tree = (s: Record<string, unknown>) => ({ version: 1, id: 't', name: 't', kind: 'tree', seed: 11, structure: { height: 8, trunkRadius: 0.5, branches: 10, branchAngle: 80, branchLength: 0.9, roots: 12, ...s } }) as unknown as Recipe;
// (bark vertices standing well away from the trunk, low down: only roots reach there)
const far = (r: Recipe) => {
  const p = grow(r).parts.bark!.positions;
  let n = 0;
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0.5 && p[i + 1] < 1.5 && Math.hypot(p[i], p[i + 2]) > 3) n++;
  return n;
};

describe('roots from the limbs', () => {
  it('is valid in range and rejected outside it', () => {
    expect(validate(tree({ rootLimbs: 1 }))).toEqual([]);
    expect(validate(tree({ rootLimbs: 1.5 })).length).toBeGreaterThan(0);
  });
  it('leaves a tree without it byte-identical (0 is the default)', () => {
    const a = grow(tree({})).parts.bark!.positions, b = grow(tree({ rootLimbs: 0 })).parts.bark!.positions;
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
  });
  it('drops pillars to the ground far out under the crown, deterministically, at little cost', () => {
    const r = tree({ rootLimbs: 1, rootSpread: 0.2 }), a = grow(r), b = grow(r);
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(b.parts.bark!.positions.buffer))).toBe(true);
    expect(far(r)).toBeGreaterThan(2 * far(tree({ rootSpread: 0.2 })) + 20);
    expect(a.bounds.min[1]).toBeGreaterThanOrEqual(-0.12);
    expect(a.stats.triangles - grow(tree({ rootSpread: 0.2 })).stats.triangles).toBeLessThan(3000);
  });
});
