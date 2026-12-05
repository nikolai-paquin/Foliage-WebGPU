// The grass field's seed heads, cleared discs and far blades (T-970): heads as painted cards on stalks, drawn by a
// mesh of their own; the picture painted in code, seeded; discs that clear the grass.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { buildHeads, createGrassField, fieldHaze, fieldLayers, fieldLook, headPlan, HEAD_CAP, paintHeads } from '../src/field';

const recipe = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);

describe('head picture', () => {
  it('is painted the same every time, with levels down to one texel', () => {
    const a = paintHeads(fieldLook(recipe('tall-fescue'))), b = paintHeads(fieldLook(recipe('tall-fescue')));
    expect(a.levels).toHaveLength(Math.log2(Math.max(a.width, a.height)) + 1);
    a.levels.forEach((l, i) => expect(Buffer.from(l).equals(Buffer.from(b.levels[i]))).toBe(true));
    expect(a.levels[a.levels.length - 1]).toHaveLength(4);
  });
  it('covers part of its card, a spray and not a solid block, and its outline holds it', () => {
    for (const id of ['tall-fescue', 'meadow', 'savanna-grass', 'wild-meadow']) {
      const p = paintHeads(fieldLook(recipe(id)));
      expect(p.cover).toBeGreaterThan(0.03);
      expect(p.cover).toBeLessThan(0.5);
      expect(p.outline.width).toBeLessThanOrEqual(1);
      expect(p.outline.bottom).toBeLessThanOrEqual(p.outline.width + 1e-9);
      expect(p.t0).toBeGreaterThan(0.4);
      // (the head stands at the detailed stalk's top: 1.2 to 1.6 times the grass's height)
      const look = fieldLook(recipe(id));
      expect(p.t0 * look.height * 1.4 + p.cardH * (1 - p.foot)).toBeGreaterThan(look.height * 1.2);
    }
  });
});

describe('heads', () => {
  it('a square metre has the detailed patch\'s head area where a layer draws them, and the rest as haze', () => {
    const look = fieldLook(recipe('tall-fescue')), L = fieldLayers(60, 1), pic = paintHeads(look);
    for (let k = 0; k < L.length; k++) {
      const p = headPlan(look, L, k);
      // (fewer and larger where a layer's cap binds: their area a square metre the detailed heads', times the share shown)
      if (k < HEAD_CAP.length) expect((p.heads * p.share * p.scale ** 2) / L[k].cell ** 2).toBeCloseTo(look.headsPerM2 * p.shown, 6);
      else { expect(p.heads).toBe(0); expect(fieldHaze(look, L, k, pic)).toBeGreaterThan(0); }
    }
    expect(headPlan(fieldLook(recipe('lawn')), L, 0).heads).toBe(0);
  });
  it('are seeded and count their triangles', () => {
    const look = fieldLook(recipe('meadow')), L = fieldLayers(60, 1), pic = paintHeads(look);
    for (let k = 0; k < 2; k++) {
      const a = buildHeads(look, L, k, pic), b = buildHeads(look, L, k, pic);
      expect(Buffer.from(a.position.buffer).equals(Buffer.from(b.position.buffer))).toBe(true);
      expect(Buffer.from(a.off.buffer).equals(Buffer.from(b.off.buffer))).toBe(true);
      expect(a.triangles).toBe(headPlan(look, L, k).triangles);
    }
  });
});

describe('cleared discs', () => {
  it('are set from the options and by setClear, up to eight', () => {
    const f = createGrassField(recipe('meadow'), { clear: [{ x: 1, z: 2, radius: 0.4 }] })!;
    const u = f.uniforms as Record<string, { value: any }>;
    expect(u.uClearN.value).toBe(1);
    expect((u.uClear.value[0] as THREE.Vector4).toArray()).toEqual([1, 2, 0.4, 0.3]);
    f.setClear(Array.from({ length: 12 }, (_, i) => ({ x: i, z: 0, radius: 1, soft: 0.5 })));
    expect(u.uClearN.value).toBe(8);
    f.setClear([]);
    expect(u.uClearN.value).toBe(0);
    f.dispose();
  });
});
