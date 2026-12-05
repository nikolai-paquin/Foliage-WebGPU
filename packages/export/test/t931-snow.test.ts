// T-931: a snowy plant's snow in the exported file (snow.ts, glb.ts): a second primitive over the same vertices with a
// snow material, deterministic, the triangle count unchanged, nothing added without snow.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '@foliage/core';
import { exportPlant } from '../src';
import { snowAtlas, splitSnow } from '../src/snow';

const recipe = (p: string) => JSON.parse(readFileSync(new URL(`../../../plants/${p}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const json = (glb: Uint8Array) => JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true))));

describe('snow in the export', () => {
  it('splits a snowy spruce into snow and rest primitives sharing accessors, deterministically', async () => {
    const r = recipe('tree/snowy-spruce');
    const a = await exportPlant(r, { lods: [0.4] }), b = await exportPlant(r, { lods: [0.4] });
    expect(Buffer.from(a.glb).equals(Buffer.from(b.glb))).toBe(true);
    const g = json(a.glb);
    expect(g.materials.map((m: { name: string }) => m.name)).toEqual(expect.arrayContaining(['snowy-spruce_snow_bark', 'snowy-spruce_snow_leaf']));
    let tris = 0;
    for (const m of g.meshes) {
      expect(m.primitives.length).toBeLessThanOrEqual(2);
      if (m.primitives.length === 2) expect(m.primitives[1].attributes.POSITION).toBe(m.primitives[0].attributes.POSITION);
      for (const p of m.primitives) tris += g.accessors[p.indices].count / 3;
    }
    expect(tris).toBe(a.lods[0].triangles);
    expect(a.lods[0].snowTriangles).toBeGreaterThan(0);
    const leaf = g.materials.find((m: { name: string }) => m.name === 'snowy-spruce_snow_leaf');
    expect(leaf.alphaMode).toBe('MASK');
    expect(leaf.doubleSided).toBe(true);
  });
  it('adds nothing to a plant without snow', async () => {
    const r = recipe('tree/snowy-spruce');
    const g = json((await exportPlant({ ...r, snow: 0 } as Recipe, { lods: [0.1], textures: false })).glb);
    expect(g.materials.some((m: { name: string }) => m.name.includes('_snow_'))).toBe(false);
    for (const m of g.meshes) expect(m.primitives.length).toBe(1);
  });
  it('takes the most covered triangles, up-facing bark first, about the studio mean cover', () => {
    const m = grow({ ...recipe('tree/snowy-oak'), detail: 0.4 }).parts.bark!;
    const s = splitSnow(m, 'bark', 0.7);
    expect(s.snow.length + s.rest.length).toBe(m.indices.length);
    const upOf = (ix: Uint32Array) => { let t = 0; for (let k = 0; k < ix.length; k++) t += m.normals[ix[k] * 3 + 1]; return t / ix.length; };
    expect(upOf(s.snow)).toBeGreaterThan(upOf(s.rest) + 0.3);
    expect(splitSnow(m, 'bark', 0.01).snow.length).toBeLessThan(s.snow.length);
  });
  it('whitens the atlas keeping coverage under the cut (max over each block)', () => {
    const alpha = new Uint8Array(16).fill(0); alpha[5] = 255;
    const q = snowAtlas(alpha, 4, 4);
    expect([q.width, q.height]).toEqual([2, 2]);
    expect(Array.from(q.indices)).toEqual([255, 0, 0, 0]);
    expect(Array.from(q.palette.subarray(0, 4))).toEqual([255, 255, 255, 0]);
  });
});
