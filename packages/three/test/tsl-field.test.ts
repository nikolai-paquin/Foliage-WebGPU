// The grass field's TSL materials (T-1114): with the WebGPU hooks registered, createGrassField makes node materials
// in Node without throwing, for the blades and the seed heads and with every option that changes the shader's text.
// (Construct only: Node has no WebGPU device to compile them on; the pictures are made by scripts/gpu-compare.mjs.)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { readFileSync } from 'node:fs';
import { createGrassField, bakeHeight } from '../src/grass-field';
import { gpuHooks } from '../src/gpu-hooks';
import { hooks } from '../src/tsl/field';

const recipe = (id: string) => normalise(JSON.parse(readFileSync(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe);

describe('grass field TSL materials', () => {
  beforeAll(() => { Object.assign(gpuHooks, hooks); });
  afterAll(() => { delete gpuHooks.grassField; });

  it('builds node materials for blades and heads', () => {
    const field = createGrassField(recipe('meadow'), { radius: 30, height: bakeHeight(() => 0, [-50, -50], [100, 100], 8) })!;
    expect(field).not.toBeNull();
    const mats = new Set<THREE.Material>();
    field.object.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) mats.add(m); });
    expect(mats.size).toBeGreaterThan(1);
    for (const m of mats) {
      expect((m as unknown as { isNodeMaterial?: boolean }).isNodeMaterial).toBe(true);
      expect(m.userData.field).toBeTruthy();
      expect((m as unknown as { positionNode: unknown }).positionNode).toBeTruthy();
    }
    expect([...mats].some((m) => m.alphaToCoverage)).toBe(true);
    field.update(new THREE.PerspectiveCamera(), 1);
    field.dispose();
  });

  it('builds with every option that changes the shader', () => {
    const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    const field = createGrassField(recipe('meadow'), {
      radius: 40, rows: { spacing: 0.5, angle: 20, width: 0.1 }, from: 3, farLight: 1, headCover: true, topFade: 0.5,
      share: { texture: t, period: 10, a: 0, b: 0.5, share: 0.5, patchiness: 0.5, most: 1, ramp: 0.1 },
      mask: { texture: t }, tint: { texture: t }, clear: [{ x: 1, z: 1, radius: 0.5 }],
    });
    expect(field).not.toBeNull();
    field!.dispose();
  });
  it('gives the field its own shadow lookup only where shadowFilter is set (T-996)', () => {
    const ctx = (f: ReturnType<typeof createGrassField>) => { const out: unknown[] = []; f!.object.traverse((o) => { const m = (o as THREE.Mesh).material as unknown as { contextNode?: { value?: { getShadow?: unknown } } } | undefined; if (m) out.push(m.contextNode?.value?.getShadow); }); return out; };
    for (const mode of ['one', 'far', 'vertex'] as const) {
      const f = createGrassField(recipe('meadow'), { radius: 30, shadowFilter: mode });
      const got = ctx(f);
      expect(got.length).toBeGreaterThan(0);
      expect(got.every((g) => typeof g === 'function')).toBe(true);
      f!.dispose();
    }
    const plain = createGrassField(recipe('meadow'), { radius: 30 });
    expect(ctx(plain).every((g) => g === undefined)).toBe(true);
    plain!.dispose();
  });
});
