// The grass field near the eye (T-965): the layers' blades a square metre against the detailed patch's, blades fading
// one by one in a fixed order, seed heads as sprays, everything seeded and the same every time.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalise, type Recipe } from '@foliage/core';
import { buildTuft, fieldLook, fieldLayers, layerPlan, layerTuft, TAU_CLOSED, createGrassField } from '../src/field';

const recipe = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);
const IDS = ['lawn', 'meadow', 'tall-fescue', 'savanna-grass', 'wild-meadow'];

describe('layers', () => {
  it('radius 60: 0.1 m cells to 4 m, then 2.5 times larger each layer out, the last to the radius', () => {
    const L = fieldLayers(60, 1);
    expect(L.map((l) => +l.cell.toFixed(4))).toEqual([0.1, 0.25, 0.625, 1.5625]);
    expect(L.map((l) => +l.reach.toFixed(4))).toEqual([4, 10, 25, 60]);
    expect(fieldLayers(10, 1)).toHaveLength(2);
  });
  it('the near layer keeps the detailed patch\'s blade width a square metre (its cover)', () => {
    for (const id of IDS) {
      const look = fieldLook(recipe(id)), layers = fieldLayers(60, 1), p = layerPlan(look, layers, 0);
      const fieldA = (p.blades * p.width) / layers[0].cell ** 2, A = look.density * look.width;
      expect(Math.abs(fieldA / A - 1)).toBeLessThan(0.1);
    }
  });
  it('further layers keep it, or enough for the view to be closed', () => {
    for (const id of IDS) {
      const look = fieldLook(recipe(id)), layers = fieldLayers(60, 1), A = look.density * look.width;
      for (let k = 1; k < layers.length; k++) {
        const p = layerPlan(look, layers, k), fieldA = (p.blades * p.width) / layers[k].cell ** 2;
        const d = layers[k - 1].reach * 0.6, tau = (fieldA * look.height * (d / 1.7) * 0.31);
        // (either the detailed patch's own, or a closed view; less only where a blade's width meets its cap)
        const capped = p.width >= Math.min(look.width * [3, 5, 10, 25][k], 0.35 * look.height) - 1e-9;
        if (!capped) expect(fieldA >= A * 0.9 || tau >= TAU_CLOSED * 0.9).toBe(true);
      }
    }
  });
  it('stays within its triangles: under 2 million for radius 60 for every grass recipe', () => {
    for (const id of IDS) {
      const f = createGrassField(recipe(id), { radius: 60 })!;
      expect(f.stats.triangles).toBeLessThan(2_000_000);
      expect(f.stats.drawCalls).toBe(fieldLook(recipe(id)).headsPerM2 > 0 ? 38 : 25);
      f.dispose();
    }
  });
});

describe('tufts', () => {
  it('rank every blade once, in a shuffled order, each vertex of a blade the same', () => {
    const look = fieldLook(recipe('meadow')), p = layerPlan(look, fieldLayers(60, 1), 0);
    const t = layerTuft(look, fieldLayers(60, 1), 0), ranks = new Set<number>();
    for (let i = 0; i < t.rank.length; i++) if (t.blade[i * 3 + 2] === 0) ranks.add(t.rank[i]);
    expect(ranks.size).toBe(p.blades);
    expect([...ranks].every((r) => r > 0 && r < 1)).toBe(true);
    // (not in the order the blades were built)
    const first = [...new Set(Array.from(t.rank.slice(0, 40)))];
    expect(first).not.toEqual([...first].sort((a, b) => a - b));
  });
  it('give each blade vertex its offset from the blade\'s middle line, zero at the tip', () => {
    const t = buildTuft(fieldLook(recipe('meadow')), 3, 3, 0.05, 0.01, 'x');
    // (a blade of 3 segments: 3 pairs, then the tip)
    expect(t.side[0]).toBeCloseTo(-t.side[2]);
    expect(t.side[1]).toBeCloseTo(-t.side[3]);
    expect(Math.hypot(t.side[0], t.side[1])).toBeGreaterThan(0);
    expect(t.side[6 * 2]).toBe(0);
    expect(t.side[6 * 2 + 1]).toBe(0);
    // (the pair's middle is the blade's line: the two vertices minus their offsets meet)
    expect(t.position[0] - t.side[0]).toBeCloseTo(t.position[3] - t.side[2]);
  });
  it('are seeded: the same arrays every time', () => {
    const look = fieldLook(recipe('tall-fescue')), L = fieldLayers(60, 1);
    for (let k = 0; k < L.length; k++) {
      const a = layerTuft(look, L, k), b = layerTuft(look, L, k);
      for (const key of ['position', 'normal', 'blade', 'rank', 'side'] as const) expect(Buffer.from(a[key].buffer).equals(Buffer.from(b[key].buffer))).toBe(true);
    }
  });
});
