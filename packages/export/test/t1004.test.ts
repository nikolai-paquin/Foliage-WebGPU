// T-1004: dressed scenes' export. The soil disc written from the scene recipe when a scene is built without a page
// (bit for bit three's own disc and pool bed), normals that differ only by the sign of a zero writing the same bytes,
// and the stone's vertex colours: the studio's mean albedo for a scanned stone, the terms band-limited to the mesh,
// the grain's strength, deterministic.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { grow, normalise } from '@foliage/core';
import { exportPlant, exportScene, sceneInput } from '../src';
import { groundMesh } from '../src/scene';
import { bakeColours, bakeKind, noise, spacing } from '../src/colour';

const root = join(__dirname, '../../..'), files = new Map<string, string>();
for (const k of readdirSync(join(root, 'plants'))) for (const id of readdirSync(join(root, 'plants', k))) files.set(id, join(root, 'plants', k, id, 'recipe.json'));
const resolve = (id: string) => (files.has(id) ? JSON.parse(readFileSync(files.get(id)!, 'utf8')) : undefined);
const scene = (id: string) => JSON.parse(readFileSync(join(root, 'scenes', id, 'scene.json'), 'utf8'));
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Buffer.from(new Float32Array(Array.from(a)).buffer).equals(Buffer.from(new Float32Array(Array.from(b)).buffer));

describe('T-1004 the ground from the recipe', () => {
  it('the flat disc is three\'s CircleGeometry laid flat, bit for bit', () => {
    const g = new THREE.CircleGeometry(5 * 1.05, 48).rotateX(-Math.PI / 2), m = groundMesh({ radius: 5 })!;
    expect(same(m.positions, g.attributes.position.array)).toBe(true);
    expect(same(m.normals, g.attributes.normal.array)).toBe(true);
    expect(Array.from(m.indices)).toEqual(Array.from(g.index!.array));
  });

  it('a clear pool\'s bed is water.ts\'s Water.bed, bit for bit', async () => {
    const { shoreOf } = await import('../../three/src/shore');
    const { Water } = await import('../../three/src/water');
    const r = scene('tide-pool'), shore = shoreOf(r.seed, r.radius, r.water), R = (r.ground && r.ground.radius) || r.radius * 1.05;
    const g = Water.bed(shore, R, r.water)!, m = groundMesh(r, shore)!;
    expect(g).toBeTruthy();
    expect(same(m.positions, g.attributes.position.array)).toBe(true);
    expect(same(m.normals, g.attributes.normal.array)).toBe(true);
    expect(Array.from(m.indices)).toEqual(Array.from(g.index!.array));
  });

  for (const id of ['rocky-shore', 'tide-pool', 'reef']) {
    it(`${id} built in Node has its ground, in its pack's mean colour`, async () => {
      const three = await import('../../three/src/index');
      await import('../../three/src/extras');
      const s = three.createScene(scene(id), { resolve, textures: false });
      const input = sceneInput(s as never, id), ground = input.layers!.find((l) => l.name === 'ground')!;
      expect(ground).toBeTruthy();
      expect(input.layers![0].name).toBe('ground');
      expect(Array.from(ground.colours.slice(0, 3)).map((x) => +x.toFixed(4))).toEqual([0.2898, 0.219, 0.1247]);
      expect(sceneInput(s as never, id, undefined, { ground: false }).layers!.some((l) => l.name === 'ground')).toBe(false);
      const res = await exportScene(input);
      expect(res.layers.map((l) => l.name)).toContain('ground');
    }, 300000);
  }
});

describe('T-1004 normals', () => {
  it('a normal component of +-1e-17 writes the same bytes as 0 (the urchin, Node against Chromium)', async () => {
    const r = normalise(resolve('sea-urchin')), g = grow(r), flipped = structuredClone(g);
    let n = 0;
    for (const m of Object.values(flipped.parts)) if (m) for (let i = 0; i < m.normals.length; i++) if (m.normals[i] === 0 || Math.abs(m.normals[i]) < 1e-12) { m.normals[i] = i % 2 ? -1e-17 : 1e-17; n++; }
    expect(n).toBeGreaterThan(0);
    const a = await exportPlant(r, { grown: g, lods: [1] }), b = await exportPlant(r, { grown: flipped, lods: [1] });
    expect(Buffer.from(a.glb).equals(Buffer.from(b.glb))).toBe(true);
  }, 60000);
});

describe('T-1004 stone at the vertex', () => {
  it('the value noise\'s spread is the constant the grain is scaled by', () => {
    let s = 0, s2 = 0;
    const N = 200000;
    for (let i = 0; i < N; i++) { const v = noise(i * 0.7371, i * 0.3119 + 5, i * 0.1913 + 9); s += v; s2 += v * v; }
    const sd = Math.sqrt(s2 / N - (s / N) ** 2);
    expect(sd).toBeGreaterThan(0.166);
    expect(sd).toBeLessThan(0.186);
  });

  it('a scanned stone\'s mean is the studio\'s: the scan tinted toward rock, x 0.7 x its cavity shade', () => {
    // (the boulder: granite, rock #77736b; the studio's mean albedo pack.mean x clamp(rock / pack.mean) x 0.7 x 0.972)
    // (its lichen off, which lightens the upper faces in both)
    const b0 = resolve('boulder'), r = normalise({ ...b0, surface: { ...b0.surface, lichen: 0 } }), g = grow(r), m = g.parts.bark!, c = bakeColours(r, 'bark', m, bakeKind(r, 'bark', m), null);
    const want = [0.184, 0.171, 0.147].map((q) => q * 0.7 * 0.972);
    // (the vertex colour also carries the occlusion, the dulling and the damp foot, as before: compared on the
    // vertices out in the open and up off the ground)
    const O = m.occlusion, s = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < O.length; i++) if (O[i] > 0.97 && m.positions[i * 3 + 1] > 0.2) { for (let k = 0; k < 3; k++) s[k] += c[i * 3 + k] / (0.45 + 0.55 * O[i]); n++; }
    expect(n).toBeGreaterThan(100);
    for (let k = 0; k < 3; k++) expect(Math.abs(s[k] / n / want[k] - 1)).toBeLessThan(0.08);
  });

  it('the grain: a scanned stone varies about as much vertex to vertex as its scan does at that scale; deterministic', () => {
    const r = normalise(resolve('boulder')), m = grow(r).parts.bark!, h = spacing(m);
    expect(h).toBeGreaterThan(0.005);
    expect(h).toBeLessThan(0.2);
    const a = bakeColours(r, 'bark', m, 'solid', null), b = bakeColours(r, 'bark', m, 'solid', null);
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
    const L: number[] = [];
    for (let i = 0; i < a.length / 3; i++) if (m.occlusion[i] > 0.97 && m.positions[i * 3 + 1] > 0.2) L.push(a[i * 3] * 0.3 + a[i * 3 + 1] * 0.6 + a[i * 3 + 2] * 0.1);
    const mean = L.reduce((x, y) => x + y, 0) / L.length, sd = Math.sqrt(L.reduce((x, y) => x + (y - mean) ** 2, 0) / L.length) / mean;
    expect(sd).toBeGreaterThan(0.08);
    expect(sd).toBeLessThan(0.45);
  });
});
