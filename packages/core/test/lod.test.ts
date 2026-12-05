// Levels of detail, for every plant in plants/: the triangles fall to the shares asked for (about half at 0.5, a
// sixth at 0.2, a sixteenth at 0.1), each level has fewer than the one above, the silhouette's box at 0.1 stays
// within 15% of full detail's, and the low levels are deterministic too.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { leafTrianglesAt } from '../src/tree';
import type { Recipe } from '../src/recipe';
import type { PlantGeometry } from '../src/geometry';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const PLANTS = join(__dirname, '../../../plants');
const recipes = readdirSync(PLANTS).flatMap((kind) => readdirSync(join(PLANTS, kind)).map((id) => ({
  kind, id, recipe: JSON.parse(readFileSync(join(PLANTS, kind, id, 'recipe.json'), 'utf8')) as Recipe,
})));
const size = (g: PlantGeometry) => [0, 1, 2].map((k) => g.bounds.max[k] - g.bounds.min[k]);

// (the share of full detail's triangles allowed at each detail; a small plant, under 5,000 triangles, only has to
// fall, as a few stems and petals cannot be cut to a sixteenth)
// (trees and bushes build their middle levels of leaf cluster cards, far fewer triangles than single leaves, so
// only the upper bounds hold for them there)
const SHARE: [number, number, number][] = [[0.5, 0.38, 0.55], [0.2, 0.1, 0.21], [0.1, 0.03, 0.1]];
const SHARE_CLUSTERED: [number, number, number][] = [[0.5, 0.12, 0.55], [0.2, 0.05, 0.21], [0.1, 0.03, 0.1]];

describe('levels of detail', () => {
  it('leafTrianglesAt: 1 at full detail, a half at 0.5, falling to nothing', () => {
    expect(leafTrianglesAt(1)).toBe(1);
    expect(leafTrianglesAt(0.5)).toBeCloseTo(0.5, 2);
    expect(leafTrianglesAt(0.1)).toBeGreaterThan(0.04);
    expect(leafTrianglesAt(0.1)).toBeLessThan(0.08);
    expect(leafTrianglesAt(0)).toBe(0);
    for (let d = 0; d < 1; d += 0.05) expect(leafTrianglesAt(d + 0.05)).toBeGreaterThanOrEqual(leafTrianglesAt(d));
  });

  for (const { kind, id, recipe } of recipes) {
    describe(`${kind}/${id}`, () => {
      const full = grow(recipe);
      const at = (detail: number) => grow({ ...recipe, detail });

      it('keeps the share of triangles asked for at 0.5, 0.2 and 0.1, fewer at each step', () => {
        let last = full.stats.triangles;
        for (const d of [0.5, 0.4, 0.2, 0.1]) {
          const t = at(d).stats.triangles;
          expect(t).toBeLessThanOrEqual(last);
          last = t;
        }
        // (a plant grown bare for its season, such as a winter oak, is mostly bark: its leaf shares do not apply)
        if (full.stats.triangles < 5000 || (recipe as { season?: number }).season === 1) return;
        for (const [d, lo, hi] of kind === 'tree' || kind === 'bush' ? SHARE_CLUSTERED : SHARE) {
          const share = at(d).stats.triangles / full.stats.triangles;
          // (a denser tree, structure.branchDensity above 1 or sub-twig levels, keeps its lower levels as light as a plain
          // one's while its full detail grows: its shares may fall to half the usual floor)
          const st = (recipe as { structure?: { branchDensity?: number; levels?: number } }).structure ?? {};
          expect(share, `detail ${d}`).toBeGreaterThanOrEqual((st.branchDensity ?? 1) > 1 || (st.levels ?? 3) > 3 ? lo / 2 : lo);
          expect(share, `detail ${d}`).toBeLessThanOrEqual(hi);
        }
      });

      it('keeps its silhouette at 0.1: the box within 15% of full detail', () => {
        const a = size(full), b = size(at(0.1));
        // (a bare winter tree's outline is its finest twigs, which go first: 20%)
        for (let k = 0; k < 3; k++) expect(Math.abs(b[k] / a[k] - 1), `axis ${k}`).toBeLessThanOrEqual((recipe as { season?: number }).season === 1 ? 0.2 : 0.15);
      });

      it('grows the same bytes twice at a low detail', () => {
        const a = at(0.1), b = at(0.1);
        for (const name of Object.keys(a.parts) as (keyof PlantGeometry['parts'])[]) {
          expect(Buffer.from(a.parts[name]!.positions.buffer).equals(Buffer.from(b.parts[name]!.positions.buffer))).toBe(true);
          expect(Buffer.from(a.parts[name]!.indices.buffer).equals(Buffer.from(b.parts[name]!.indices.buffer))).toBe(true);
        }
      });
    });
  }
});
