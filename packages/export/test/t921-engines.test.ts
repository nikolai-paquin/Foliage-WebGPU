// T-921: engine presets, the wind in texture coordinates, KHR_texture_transform declared, glowing mushrooms' emissive
// primitive, colliders for vines and aquatic plants and flared feet, shipped meshes as plain floats and planned once.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { grow, normalise, type Recipe } from '@foliage/core';
import { colliders, exportGLB, planBatch, plainShipped, shippedLevels, withEngine, ENGINE_PRESETS } from '../src/index';
import { parseGLB, readAccessor } from './parse';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;

describe('engine presets', () => {
  it('godot is plain floats with the wind in TEXCOORD_2/3; given options win', () => {
    expect(withEngine({ engine: 'godot' })).toMatchObject({ compress: 'none', quantize: false, wind: 'TEXCOORD_2' });
    expect(withEngine({ engine: 'godot', quantize: true }).quantize).toBe(true);
    expect(withEngine({ engine: 'three' })).toEqual({ engine: 'three' });
    expect(ENGINE_PRESETS.blender.options).toEqual({ compress: 'none' });
    expect(() => withEngine({ engine: 'nope' as never })).toThrow();
  });

  it('--engine godot: no required extensions, wind in TEXCOORD_2/3 exactly, COLOR_0 kept, set numbers contiguous', async () => {
    const r = load('fungus/glow-cap'), p = parseGLB(await exportGLB(r, { engine: 'godot' }));
    expect(p.json.extensionsRequired).toBeUndefined();
    const g = grow({ ...normalise(r), detail: 1 });
    for (const mesh of p.json.meshes) for (const prim of mesh.primitives) {
      const a = prim.attributes;
      expect(a.COLOR_0).toBeDefined();
      for (const k of ['TEXCOORD_0', 'TEXCOORD_1', 'TEXCOORD_2', 'TEXCOORD_3']) expect(a[k]).toBeDefined();
      const w2 = await readAccessor(p, a.TEXCOORD_2), w3 = await readAccessor(p, a.TEXCOORD_3);
      expect(w2.count).toBe(w3.count);
    }
    // (the first part's wind, against the generator's: same values in the same order (no reordering without meshopt))
    const prim = p.json.meshes[0].primitives[0], src = Object.values(g.parts).find((m) => m)!;
    const w2 = await readAccessor(p, prim.attributes.TEXCOORD_2), w3 = await readAccessor(p, prim.attributes.TEXCOORD_3);
    for (let i = 0; i < 50; i++) {
      expect(w2.values[i * 2]).toBeCloseTo(Math.min(1, Math.max(0, src.wind[i * 4])), 5);
      expect(w3.values[i * 2 + 1]).toBeCloseTo(Math.min(1, Math.max(0, src.wind[i * 4 + 3])), 5);
    }
  });

  it('declares KHR_texture_transform whenever a material uses it (a scanned bark pack in a plain file)', async () => {
    const dir = new URL('../../../assets/bark/oak/', import.meta.url);
    if (!existsSync(new URL('orm-512.jpg', dir))) return;
    const pack = { type: 'oak', color: readFileSync(new URL('color-512.jpg', dir)), normal: readFileSync(new URL('normal.jpg', dir)), orm: readFileSync(new URL('orm-512.jpg', dir)) };
    const r = { ...load('tree/oak'), surface: { ...load('tree/oak').surface, barkPack: 'oak' } } as unknown as Recipe;
    const p = parseGLB(await exportGLB(r, { quantize: false, compress: 'none', lods: [0.1], barkPack: pack }));
    expect(JSON.stringify(p.json.materials)).toContain('KHR_texture_transform');
    expect(p.json.extensionsUsed).toContain('KHR_texture_transform');
  });
});

describe('glow', () => {
  it('a glowing mushroom: glowing triangles in an emissive primitive over the same vertices; no glow, no change', async () => {
    const r = load('fungus/lantern-fungus'), p = parseGLB(await exportGLB(r));
    const glow = p.json.materials.findIndex((m: { name: string }) => m.name.endsWith('_glow'));
    expect(glow).toBeGreaterThan(-1);
    expect(p.json.materials[glow].emissiveFactor).toHaveLength(3);
    expect(p.json.materials[glow].extensions.KHR_materials_emissive_strength.emissiveStrength).toBeGreaterThan(1);
    expect(p.json.extensionsUsed).toContain('KHR_materials_emissive_strength');
    const prims = p.json.meshes.flatMap((m: { primitives: unknown[] }) => m.primitives);
    const lit = prims.find((x: { material: number }) => x.material === glow);
    const other = prims.find((x: { material: number; attributes: object }) => x.material !== glow && JSON.stringify(x.attributes) === JSON.stringify(lit.attributes));
    expect(other).toBeDefined();
    const plain = parseGLB(await exportGLB({ ...r, surface: { ...r.surface, glow: 0 } } as unknown as Recipe));
    expect(plain.json.materials.some((m: { name: string }) => m.name.endsWith('_glow'))).toBe(false);
  });
});

describe('colliders, T-921', () => {
  it('corals and kelp get a hull, a trellis capsules on its posts, an ivy wall one box, a curtain none', () => {
    for (const path of ['aquatic/brain-coral', 'aquatic/staghorn-coral', 'aquatic/giant-kelp']) {
      const s = colliders(load(path));
      expect(s.shapes.length).toBeGreaterThan(0);
      expect(s.shapes.every((x) => x.type === 'hull')).toBe(true);
    }
    const kelp = colliders(load('aquatic/giant-kelp')).shapes[0];
    if (kelp.type === 'hull') for (let k = 1; k < kelp.vertices.length; k += 3) expect(kelp.vertices[k]).toBeLessThanOrEqual(0.2 + 1e-3);
    const vine = load('vine/grape-vine'), posts = (normalise(vine).structure as { posts: number }).posts, t = colliders(vine);
    expect(t.shapes.length).toBe(Math.min(8, posts));
    expect(t.shapes.every((x) => x.type === 'capsule')).toBe(true);
    const wall = colliders(load('vine/ivy-wall'));
    expect(wall.shapes).toHaveLength(1);
    expect(colliders(load('vine/ivy-curtain')).shapes).toHaveLength(0);
    expect(colliders(load('aquatic/sea-fan')).shapes).toHaveLength(0);
  });
});

describe('shipped meshes', () => {
  const f = new URL('../../../assets/mesh/driftwood/driftwood-root.glb', import.meta.url);
  it('plainShipped drops KHR_mesh_quantization and keeps the levels to the quantisation step', () => {
    if (!existsSync(f)) return;
    const glb = new Uint8Array(readFileSync(f)), plain = plainShipped(glb), j = parseGLB(plain).json;
    expect(j.extensionsRequired ?? []).not.toContain('KHR_mesh_quantization');
    const a = shippedLevels(glb), b = shippedLevels(plain);
    expect(b.map((l) => l.indices.length)).toEqual(a.map((l) => l.indices.length));
    for (let i = 0; i < a[0].positions.length; i++) expect(Math.abs(a[0].positions[i] - b[0].positions[i])).toBeLessThan(1e-5);
  });
  it('a recipe naming a shipped mesh is planned once whatever the seeds', () => {
    const r = load('log/driftwood-root');
    const jobs = planBatch([{ path: 'x', recipe: r }], { seeds: '3', ages: [0.5, 1] });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].fixed).toBeTruthy();
  });
});
