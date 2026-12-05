// T-990: dressed rocks and scenes as one GLB. A dressed boulder written in Node (exportDressedRock), and the three
// dressed scenes built with @foliage/three's createScene (no renderer: textures off in the scene, the exporter paints
// its own) and read back by sceneInput; each file read back with the tests' GLB reader. With T990_OUT=<dir> set the
// files are also written there, for the plain-viewer pictures.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bakeBelt, bakeStain, exportDressedRock, exportScene, sceneInput } from '../src';
import { tideBelt } from '@foliage/core/extras';
import { grow, normalise } from '@foliage/core';
import { parseGLB, readAccessor } from './parse';

const root = join(__dirname, '../../..'), files = new Map<string, string>();
for (const k of readdirSync(join(root, 'plants'))) for (const id of readdirSync(join(root, 'plants', k))) files.set(id, join(root, 'plants', k, id, 'recipe.json'));
const resolve = (id: string) => (files.has(id) ? JSON.parse(readFileSync(files.get(id)!, 'utf8')) : undefined);
const out = process.env.T990_OUT;
const save = (name: string, glb: Uint8Array) => { if (out) writeFileSync(join(out, name), glb); };
const say = (name: string, glb: Uint8Array, tris: number) => console.log(`${name}: ${(glb.length / 1024).toFixed(1)} KB, ${(gzipSync(glb).length / 1024).toFixed(1)} KB gzipped, ${tris} triangles`);

/** Every rule the reader checks, then: each node's mesh exists, each primitive's accessors read back, no NaN. */
async function check(glb: Uint8Array) {
  const p = parseGLB(glb), j = p.json;
  for (const n of j.nodes) if (n.mesh !== undefined) expect(j.meshes[n.mesh]).toBeTruthy();
  for (const m of j.meshes) for (const pr of m.primitives) {
    for (const a of Object.values(pr.attributes) as number[]) expect((await readAccessor(p, a)).values.every((x: number) => Number.isFinite(x))).toBe(true);
    expect((await readAccessor(p, pr.indices)).values.length % 3).toBe(0);
    expect(j.materials[pr.material]).toBeTruthy();
  }
  for (const t of j.textures ?? []) expect(j.images[t.source]).toBeTruthy();
  return p;
}

describe('T-990 dressed rock export', () => {
  it('a dressed boulder: the rock, its dressing shared by nodes, the paint and belts baked, deterministic', async () => {
    const boulder = resolve('boulder'), d = { tide: 1.2, low: -0.05, budget: 14000 };
    const a = await exportDressedRock(boulder, d, resolve), b = await exportDressedRock(boulder, d, resolve);
    expect(Buffer.from(a.glb).equals(Buffer.from(b.glb))).toBe(true);
    const p = await check(a.glb), j = p.json;
    const names = j.materials.map((m: { name: string }) => m.name);
    expect(names).toContain('tide paint');
    expect(names).toContain('tide belts');
    const belt = j.meshes.find((m: { name: string }) => m.name === 'tide belts').primitives[0];
    expect(belt.attributes.COLOR_0).toBeDefined();
    expect(j.materials[belt.material].alphaMode).toBe('BLEND');
    // (the dressing's plants: fewer meshes than copies, so nodes share them)
    expect(a.instances).toBeGreaterThan(a.plants);
    expect(a.triangles).toBeLessThan(70000);
    // (the bounds: the layers lie on the rock, within a few millimetres of its box)
    const g = grow(normalise(boulder)).bounds, raw = (await readAccessor(p, belt.attributes.POSITION)).values, node = j.nodes.find((n: { name: string }) => n.name === 'tide belts');
    // (quantised: whole steps over the layer's box, its offset and step on the node)
    const pos = raw.map((x: number, i: number) => x * (node.scale?.[i % 3] ?? 1) + (node.translation?.[i % 3] ?? 0));
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { expect(pos[i + k]).toBeGreaterThan(g.min[k] - 0.05); expect(pos[i + k]).toBeLessThan(g.max[k] + 0.05); }
    save('boulder-dressed.glb', a.glb);
    say('boulder-dressed', a.glb, a.triangles);
  }, 120000);

  it('the bakes: the paint only below 1.3 tides, alpha within 0..0.9; the belt alpha within 0..1', () => {
    const g = grow(normalise(resolve('boulder'))).parts.bark!;
    const s = bakeStain(g, 1, 0);
    for (let i = 0; i < s.positions.length / 3; i++) expect(s.colours[i * 4 + 3]).toBeLessThanOrEqual(0.9);
    const b = bakeBelt(tideBelt(g, { seed: 1, tide: 1, low: 0 }));
    expect(b.indices.length).toBeGreaterThan(0);
    for (const x of b.colours) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
    // (a tide of 0 bakes nothing in exportDressedRock; a rock wholly above 1.3 tides gets no paint)
    expect(bakeStain(g, 0.01, -5).indices.length).toBe(0);
  });

  it('a plant alone through exportScene is the plant file\'s meshes, one copy', async () => {
    const r = resolve('boulder'), res = await exportScene({ id: 'one', plants: [{ recipe: r, matrices: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }] });
    const j = (await check(res.glb)).json;
    expect(res.instances).toBe(1);
    expect(j.meshes.length).toBeGreaterThan(0);
  }, 60000);
});

describe('T-990 dressed scenes', () => {
  for (const id of ['rocky-shore', 'tide-pool', 'reef']) {
    it(`${id} exports with its rocks dressed`, async () => {
      const three = await import('../../three/src/index');
      await import('../../three/src/extras');
      const recipe = JSON.parse(readFileSync(join(root, 'scenes', id, 'scene.json'), 'utf8'));
      const scene = three.createScene(recipe, { resolve, textures: false });
      const input = sceneInput(scene as never, id), res = await exportScene(input);
      const j = (await check(res.glb)).json;
      expect(res.layers.length).toBeGreaterThan(0);
      if (id !== 'reef') expect(res.layers.map((l) => l.name)).toEqual(expect.arrayContaining(['tide paint', 'tide belts']));
      // (the same plants and copies as the scene draws)
      expect(res.instances).toBe(scene.stats.instances);
      expect(j.nodes.length).toBeGreaterThan(res.instances);
      save(`${id}.glb`, res.glb);
      say(id, res.glb, res.triangles);
      console.log(`${id}: scene draws ${scene.stats.triangles} triangles in ${scene.stats.calls} calls; file ${res.plants} plants, layers ${res.layers.map((l) => `${l.name} ${l.triangles}`).join(', ')}`);
      expect(existsSync(join(root, 'scenes', id))).toBe(true);
    }, 300000);
  }
});
