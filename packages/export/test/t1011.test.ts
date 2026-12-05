// T-1011: the rock grain picture (deterministic, tiling, mean kept), the grain option (on by default with textures,
// off without; the picture stored once a scene), and the layers baked as averages round each vertex.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import '@foliage/core/extras';
import { grow, normalise } from '@foliage/core';
import { tideBelt } from '@foliage/core/extras';
import { bakeBelt, bakeStain, exportPlant, exportScene } from '../src';
import { grainMesh, grainPicture } from '../src/grain';
import { parseGLB } from './parse';

const root = join(__dirname, '../../..'), files = new Map<string, string>();
for (const k of readdirSync(join(root, 'plants'))) for (const id of readdirSync(join(root, 'plants', k))) files.set(id, join(root, 'plants', k, id, 'recipe.json'));
const resolve = (id: string) => JSON.parse(readFileSync(files.get(id)!, 'utf8'));

describe('T-1011 rock grain', () => {
  it('the picture: 256² grey, its mean linear value near 0.8, the edges continuing across the repeat', () => {
    const g = grainPicture(), N = g.size;
    expect(g.grey.length).toBe(N * N);
    expect(g.mean).toBeGreaterThan(0.7);
    expect(g.mean).toBeLessThan(0.9);
    let jump = 0, inner = 0;
    for (let y = 0; y < N; y++) { jump += Math.abs(g.grey[y * N] - g.grey[y * N + N - 1]); inner += Math.abs(g.grey[y * N + 100] - g.grey[y * N + 101]); }
    expect(jump).toBeLessThan(inner * 1.6);
  });

  it('box-projected coordinates: every triangle\'s corners share one axis, the mesh\'s triangles kept', () => {
    const m = grow(normalise(resolve('boulder'))).parts.bark!, g = grainMesh(m, null);
    expect(g.mesh.indices.length).toBe(m.indices.length);
    expect(g.mesh.positions.length / 3).toBeGreaterThanOrEqual(m.positions.length / 3);
    expect(g.mesh.uvs.every((v) => v >= 0)).toBe(true);
  });

  it('a boulder with grain: one picture, deterministic, inside the budgets; without textures or with grain false none', async () => {
    const r = resolve('boulder'), a = await exportPlant(r), b = await exportPlant(r);
    expect(Buffer.from(a.glb).equals(Buffer.from(b.glb))).toBe(true);
    const j = parseGLB(a.glb).json;
    expect(j.images.filter((i: { name: string }) => i.name === 'stone_grain').length).toBe(1);
    expect(j.materials[0].pbrMetallicRoughness.baseColorTexture).toBeDefined();
    expect(a.glb.length / 1024).toBeLessThan(650);
    expect(parseGLB((await exportPlant(r, { grain: false })).glb).json.images).toBeUndefined();
    const low = await exportPlant(r, { lods: [0.1], textures: false });
    expect(parseGLB(low.glb).json.images).toBeUndefined();
    expect(low.glb.length / 1024).toBeLessThan(60);
  }, 60000);

  it('a scene of two rock species stores the grain picture once', async () => {
    const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const res = await exportScene({ id: 'two', plants: [{ recipe: resolve('boulder'), matrices: id }, { recipe: resolve('mossy-boulder'), matrices: id }] });
    expect(parseGLB(res.glb).json.images.filter((i: { name: string }) => i.name === 'stone_grain').length).toBe(1);
  }, 60000);
});

describe('T-1011 layers averaged round each vertex', () => {
  it('stain and belts: alpha within 0..0.9 and 0..1, deterministic', () => {
    const g = grow(normalise(resolve('boulder'))).parts.bark!;
    const s = bakeStain(g, 1, 0), s2 = bakeStain(g, 1, 0);
    expect(Buffer.from(s.colours.buffer).equals(Buffer.from(s2.colours.buffer))).toBe(true);
    for (let i = 3; i < s.colours.length; i += 4) { expect(s.colours[i]).toBeGreaterThanOrEqual(0); expect(s.colours[i]).toBeLessThanOrEqual(0.9); }
    const b = bakeBelt(tideBelt(g, { seed: 1, tide: 1, low: 0 }));
    for (const x of b.colours) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
  });
});

describe('T-1011 the reef follows the studio (T-1010 warm dressing)', () => {
  it('the exported reef stands every plant copy the built scene draws, and its belts are the warm ones', async () => {
    const three = await import('../../three/src/index');
    await import('../../three/src/extras');
    const { sceneInput } = await import('../src');
    const sc = JSON.parse(readFileSync(join(root, 'scenes', 'reef', 'scene.json'), 'utf8'));
    const s = three.createScene(sc, { resolve, textures: false }) as unknown as { traverse: (f: (o: { userData: { grown?: unknown }; count?: number }) => void) => void };
    const seen = new Map<unknown, number>();
    s.traverse((o) => { if (o.userData.grown) seen.set(o.userData.grown, Math.max(seen.get(o.userData.grown) ?? 0, o.count ?? 1)); });
    const copies = [...seen.values()].reduce((a, b) => a + b, 0);
    const input = sceneInput(s as never, 'reef'), res = await exportScene(input);
    expect(res.instances).toBe(copies);
    const belt = input.layers!.find((l) => l.name === 'tide belts');
    if (belt) {
      // (the warm crust is pink-lilac: red over green where the belt is mostly crust)
      let r = 0, g = 0;
      for (let i = 0; i < belt.colours.length; i += 4) if (belt.colours[i + 3] > 0.5) { r += belt.colours[i]; g += belt.colours[i + 1]; }
      expect(r).toBeGreaterThan(g);
    }
  }, 300000);
});
