// T-1007: the third layer's head cards under headCover, the trimmed head discs that pay for them, and the flecks'
// per-plant rank.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalise, type Recipe } from '@foliage/core';
import { cardBand, createGrassField, FAR_HEADS, fieldLayers, fieldLook, headPlan, headReach } from '../src/grass-field';

const read = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);

describe('T-1007 far head cards', () => {
  const layers = fieldLayers(60, 0.7);
  it('the third layer carries turned cards only with far, and never for an ear crop', () => {
    const look = fieldLook(read('tall-fescue'));
    expect(headPlan(look, layers, 2).heads).toBe(0);
    const p = headPlan(look, layers, 2, true);
    expect(p.heads).toBe(FAR_HEADS);
    expect(p.stalk).toBe(false);
    expect(p.crossed).toBe(false);
    expect(headPlan(fieldLook(read('barley')), layers, 2, true).heads).toBe(0);
    expect(cardBand(look, layers, 2, true)).toEqual([layers[1].reach, layers[2].reach * 0.72]);
    expect(headReach(look, layers, 1, true)).toEqual([layers[0].reach * 0.6, layers[1].reach * 0.8]);
    expect(headReach(look, layers, 1)).toEqual([0, Infinity]);
  });
  it('costs no more triangles than the field did without it on the hay grasses, and is deterministic', () => {
    for (const id of ['tall-fescue', 'wild-meadow']) {
      const r = read(id);
      const a = createGrassField(r, { radius: 60, density: 0.7, headCover: true })!, b = createGrassField(r, { radius: 60, density: 0.7, headCover: true })!;
      expect(a.stats.triangles).toBe(b.stats.triangles);
      // (HEAD's count for these options, T-999's field: 938,447 and 1,139,451)
      expect(a.stats.triangles).toBeLessThanOrEqual(id === 'tall-fescue' ? 938447 : 1139451);
      a.dispose(); b.dispose();
    }
  });
  it('the flecks keep a share of heads by a rank turned per plant', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/ground-flecks.ts', import.meta.url)), 'utf8');
    expect(src).toContain('gcRk = fract(gcRank + dot(instanceMatrix[3].xz');
    expect(src).toContain('if (gcRk > gcSeen * (gcR * gcR) / (gcDraw * gcDraw))');
  });
});
