// T-949: the leaf near form (growGameLeaf) made cheaper and its leaf fill set from data. On ten varied trees and
// bushes at 12,000: within the ceiling and no more than a tenth under it (a plant already within it drawn as it is, a
// bare one as wood at the highest detail that fits), the crown's measured cover matched within 1%, petals thinned at the
// leaves' share and measured as solid, the same bytes twice and the same bytes as when these numbers were taken, and a
// grow time well inside a generous guard. And leafCardFill on a card of known cover.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { grow, normalise, type MeshData, type Recipe } from '../src/index';
import '../src/extras';
import { growGameLeaf, leafCardFill, leafFillOf } from '../src/game';

const root = fileURLToPath(new URL('../../../plants/', import.meta.url));
const recipe = (path: string) => normalise(JSON.parse(readFileSync(`${root}${path}/recipe.json`, 'utf8')) as Recipe);
const hashOf = (g: { parts: Record<string, MeshData | undefined> }) => {
  const h = createHash('sha1');
  for (const part of ['bark', 'leaves', 'petals']) for (const a of Object.values(g.parts[part] ?? {})) if (ArrayBuffer.isView(a)) h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  return h.digest('hex').slice(0, 12);
};

const TEN = ['tree/oak', 'tree/golden-aspen', 'tree/norway-spruce', 'tree/beech', 'tree/scots-pine', 'tree/willow', 'tree/acacia', 'tree/weeping-birch', 'bush/azalea', 'bush/hydrangea'];
const BUDGET = 12000;

describe('game tier, the leaf near form at 12,000 (T-949)', () => {
  it.each(TEN)('%s: budget, cover, petals', (path) => {
    const r = recipe(path), full = grow({ ...r, detail: 1 }), g = growGameLeaf(r, { budget: BUDGET, from: full }), f = g.leafForm;
    expect(g.stats.triangles).toBeLessThanOrEqual(BUDGET);
    if (full.stats.triangles <= BUDGET) expect(hashOf(g)).toBe(hashOf(full));
    else expect(g.stats.triangles).toBeGreaterThanOrEqual(BUDGET * 0.9);
    expect(Object.keys(g.parts).length).toBeLessThanOrEqual(3);
    for (const s of [f.leaves, f.petals]) if (s && s.share < 1) {
      expect(s.scale).toBeGreaterThanOrEqual(1);
      expect(Math.abs(s.cover[1] - s.cover[0]) / s.cover[0]).toBeLessThan(0.01);
    }
    if (f.petals && f.leaves) expect(Math.abs(f.petals.share - f.leaves.share)).toBeLessThan(0.01);
    expect(f.fill).toBeGreaterThan(0.01);
    expect(f.fill).toBeLessThan(0.9);
  }, 60000);

  it('a bare tree is its wood at a lower detail, never over the ceiling', () => {
    // (every bare tree is under 12,000 at full detail, so drawn as it is there; at 3,000 its wood must be reduced)
    const r = recipe('tree/dead-oak'), full = grow({ ...r, detail: 1 }), g = growGameLeaf(r, { budget: 3000, from: full });
    expect(full.parts.leaves).toBeUndefined();
    expect(g.parts.leaves).toBeUndefined();
    expect(g.stats.triangles).toBeLessThanOrEqual(3000);
    expect(g.stats.triangles).toBe(g.leafForm.wood.triangles);
    expect(g.leafForm.wood.detail).toBeLessThan(1);
    expect(growGameLeaf(r, { budget: BUDGET, from: full }).stats.triangles).toBe(full.stats.triangles);
  }, 60000);

  it('a fallen tree keeps its root plate (two large pieces drawn as petals) whole', () => {
    const r = recipe('tree/fallen-birch'), full = grow({ ...r, detail: 1 }), g = growGameLeaf(r, { budget: BUDGET, from: full });
    expect(g.parts.petals!.indices.length).toBe(full.parts.petals!.indices.length);
    expect(g.leafForm.petals).toBeUndefined();
    expect(g.stats.triangles).toBeLessThanOrEqual(BUDGET);
  }, 60000);

  it('a flowering bush keeps its flowers in proportion, measured as solid', () => {
    const r = recipe('bush/hydrangea'), g = growGameLeaf(r, { budget: 7000 }), f = g.leafForm;
    expect(f.petals).toBeDefined();
    expect(Math.abs(f.petals!.share - f.leaves!.share)).toBeLessThan(0.01);
    expect(f.petals!.scale).toBeGreaterThanOrEqual(1);
    expect(Math.abs(f.petals!.cover[1] - f.petals!.cover[0]) / f.petals!.cover[0]).toBeLessThan(0.01);
  }, 30000);

  // (sha1 of the bark, leaves and petals arrays at 12,000, taken on 2026-11-29 when T-949's numbers were set)
  const PINNED: Record<string, string> = { 'tree/oak': '050e11629868', 'tree/norway-spruce': '322edeabafc7', 'bush/azalea': 'f610449f0e3d', 'tree/dead-oak': 'f2ed27102e77' };
  it('is deterministic: the same bytes twice, and as pinned', () => {
    for (const path of Object.keys(PINNED)) {
      const r = recipe(path), a = growGameLeaf(r, { budget: BUDGET }), b = growGameLeaf(r, { budget: BUDGET });
      expect(hashOf(a)).toBe(hashOf(b));
      expect(a.leafForm).toEqual(b.leafForm);
      expect(hashOf(a), path).toBe(PINNED[path]);
    }
  }, 60000);

  it('grows oak and beech in well under half a second on top of the detailed grow', () => {
    for (const path of ['tree/oak', 'tree/beech']) {
      const r = recipe(path), full = grow({ ...r, detail: 1 });
      let best = Infinity;
      for (let i = 0; i < 3; i++) { const t0 = performance.now(); growGameLeaf(r, { budget: BUDGET, from: full }); best = Math.min(best, performance.now() - t0); }
      // (measured 140 and 125 ms on the development machine; the guard is generous so a slow runner does not flake)
      expect(best).toBeLessThan(600);
    }
  }, 60000);

  it('leafCardFill: a card over an atlas half covered reads a half; leafFillOf stays in range', () => {
    // (one quad, uv 0..1, on a 4 × 4 alpha mask whose left half is opaque)
    const m: MeshData = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), normals: new Float32Array(12), uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), wind: new Float32Array(16), occlusion: new Float32Array(4), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) };
    const alpha = new Uint8Array(16).map((_, i) => (i % 4 < 2 ? 255 : 0));
    expect(leafCardFill(m, alpha, 4)).toBeCloseTo(0.5, 5);
    for (const path of TEN) { const f = leafFillOf(recipe(path)); expect(f).toBeGreaterThanOrEqual(0.02); expect(f).toBeLessThanOrEqual(0.9); }
  });
});
