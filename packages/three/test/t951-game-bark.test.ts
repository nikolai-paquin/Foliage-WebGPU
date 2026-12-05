// T-951: the leaf near form's bark baked from the detailed bark (game-bark.ts). The bake itself draws with WebGL and is
// checked on the game page (game.html?nearsheet); here the chart layout, which is plain arithmetic, and the budgets.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalise, type Recipe } from '@foliage/core';
import { growGameLeaf } from '../../core/src/game';
import { barkCharts, leafNearBudget } from '../src/game';

const read = (p: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/${p}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);

describe('baked near bark charts (T-951)', () => {
  for (const id of ['tree/oak', 'tree/norway-spruce', 'bush/azalea', 'bush/creeping-juniper', 'bush/cotton', 'tree/apple']) {
    it(`${id}: every vertex in the atlas, charts apart, the same twice`, () => {
      const r = read(id), b = growGameLeaf(r, { budget: leafNearBudget(r) }).parts.bark!;
      const a = barkCharts(b.positions, b.uvs, b.indices), again = barkCharts(b.positions, b.uvs, b.indices);
      expect(Buffer.from(a.uv.buffer).equals(Buffer.from(again.uv.buffer))).toBe(true);
      expect(a.size).toBeLessThanOrEqual(1024);
      for (const x of a.uv) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
      // (each triangle of the atlas mesh lies in one chart: corners of crossing triangles are copies)
      const chart = (j: number) => a.chartOf[j < a.chartOf.length ? j : a.source[j - a.chartOf.length]];
      expect(a.index.length).toBe(b.indices.length);
      expect(a.uv.length / 2).toBe(b.positions.length / 3 + a.source.length);
      for (let t = 0; t < a.index.length; t += 3) for (let k = 1; k < 3; k++) {
        const j = a.index[t + k];
        if (j >= a.chartOf.length) expect(a.index[t]).toBeLessThan(a.chartOf.length);
        else expect(chart(j)).toBe(chart(a.index[t]));
      }
      // (the trunk's texels a metre: at least 20, at most the 64 asked)
      expect(a.density).toBeGreaterThan(id.startsWith('tree') ? 20 : 5);
      expect(a.density).toBeLessThanOrEqual(64);
    });
  }
  it('a bark not laid out as rings (cotton, winter-dogwood) has its crossing corners copied', () => {
    for (const id of ['bush/cotton', 'bush/winter-dogwood']) {
      const r = read(id), b = growGameLeaf(r, { budget: leafNearBudget(r) }).parts.bark!;
      const a = barkCharts(b.positions, b.uvs, b.indices);
      expect(a.cross).toBeGreaterThan(0);
      expect(a.source.length).toBeGreaterThan(0);
    }
  });
  it('leaf near budgets: tree 12,000, bush 8,000, small bush or hedge 3,500', () => {
    expect(leafNearBudget(read('tree/oak'))).toBe(12000);
    expect(leafNearBudget(read('bush/azalea'))).toBe(8000);
    for (const id of ['bush/privet-hedge', 'bush/box-cone', 'bush/heather']) expect(leafNearBudget(read(id))).toBe(3500);
    expect(leafNearBudget('bush')).toBe(8000);
  });
});
