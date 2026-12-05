// T-957: the game far level as the leaf form for trees (core's growGameLeaf at 2,000 triangles, leaves enlarged up to
// 4×, cover aimed at 0.93: the owner's choice, T-955), written by exportGame's leaf writer as the near is. core's leaf
// forms may still change in their details, so these tests check structure and counts, not hashes of their bytes.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PlantGeometry, Recipe } from '@foliage/core';
import { gameLeafBudget, growGame, growGameLeaf } from '../../core/src/game';
import { exportGame, exportPlant, gamePictures, FAR_LEAF_FACES, GAME_DISTANCES } from '../src/index';
import { parseGLB, type Parsed } from './parse';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const nearOf = (r: Recipe) => growGameLeaf(r, { budget: gameLeafBudget(r) });
const farOf = (r: Recipe) => growGameLeaf(r, { budget: 2000, maxScale: 4, coverAim: 0.93 });
const tris = (g: PlantGeometry) => Object.values(g.parts).reduce((n, m) => n + (m ? m.indices.length / 3 : 0), 0);
const leafTris = (g: PlantGeometry) => (g.parts.leaves?.indices.length ?? 0) / 3 + (g.parts.petals?.indices.length ?? 0) / 3;
const pictures = (p: Parsed) => (p.json.images ?? []).map((im: { bufferView: number }) => { const v = p.json.bufferViews[im.bufferView]; return p.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const materialsOf = (j: Parsed['json'], level: number) => new Set<number>(j.nodes[j.nodes[0].children[level]].children.flatMap((n: number) => j.meshes[j.nodes[n].mesh].primitives.map((p: { material: number }) => p.material)));
const texturesOf = (j: Parsed['json'], level: number) => new Set([...materialsOf(j, level)].flatMap((m) => { const x = j.materials[m]; return [x.pbrMetallicRoughness?.baseColorTexture, x.normalTexture, x.occlusionTexture, x.pbrMetallicRoughness?.metallicRoughnessTexture].filter(Boolean).map((t: { index: number }) => j.textures[t.index].source); }));

describe('the leaf form as the game far level', () => {
  it('all levels for a tree: detailed, leaf near, leaf far; each picture once, both leaf levels on the detailed pictures', async () => {
    const r = load('tree/oak'), near = nearOf(r), far = farOf(r), dist = GAME_DISTANCES.tree;
    expect(tris(far)).toBeLessThanOrEqual(2000);
    const res = await exportGame({ recipe: r, leaf: near, farLeaf: far, detailed: true });
    const p = parseGLB(res.glb), j = p.json, kids = j.nodes[0].children.map((i: number) => j.nodes[i]);
    expect(kids.map((n: { name: string }) => n.name)).toEqual(['oak_LOD0', 'oak_LOD1', 'oak_LOD2']);
    expect(kids.map((n: { extras: { foliageGame: object } }) => n.extras.foliageGame)).toEqual([{ form: 'detailed', from: 0, to: dist[0] }, { form: 'near', from: dist[0], to: dist[1] }, { form: 'far', from: dist[1], to: null }]);
    expect(kids[0].extensions.MSFT_lod.ids).toEqual(j.nodes[0].children.slice(1));
    expect(kids[0].extras.MSFT_screencoverage).toHaveLength(2);
    expect(res.lods.map((l) => l.form)).toEqual(['detailed', 'near', 'far']);
    // (far mirrored by default: its leaves twice)
    const mir = FAR_LEAF_FACES === 'mirrored' ? 2 : 1;
    expect(res.lods[2].triangles).toBe(tris(far) + (mir - 1) * leafTris(far));
    const hashes = pictures(p).map(sha);
    expect(new Set(hashes).size).toBe(hashes.length);
    for (const lvl of [1, 2]) { expect(texturesOf(j, lvl).size).toBeGreaterThan(0); for (const s of texturesOf(j, lvl)) expect(texturesOf(j, 0).has(s)).toBe(true); }
    // (no baked pictures: no card material, no game picture)
    expect(j.materials.some((m: { name: string }) => m.name.includes('_game_'))).toBe(false);
    expect(j.images.some((im: { name: string }) => im.name.includes('_game_'))).toBe(false);
    // (near and far both mirrored: one lite leaf material, worn by both)
    if (FAR_LEAF_FACES === 'mirrored') {
      const lite = j.materials.map((m: { name: string }, i: number) => [m.name, i]).filter(([n]: [string]) => n === 'oak_leaf_near').map(([, i]: [string, number]) => i);
      expect(lite).toHaveLength(1);
      expect(materialsOf(j, 2).has(lite[0])).toBe(true);
    }
    // (the wind and baked colour on the far leaves, as on the near)
    const leaves = j.meshes.find((m: { name: string }) => m.name === 'oak_LOD2_leaves').primitives[0];
    expect(Object.keys(leaves.attributes).sort()).toEqual(['COLOR_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', '_WIND']);
  }, 180000);

  it('far two-sided beside a mirrored near: its own double-sided lite material; the near\'s untouched', async () => {
    const r = load('tree/norway-spruce'), near = nearOf(r), far = farOf(r);
    const j = parseGLB((await exportGame({ recipe: r, leaf: near, farLeaf: far }, { farFaces: 'two-sided', leafFaces: 'mirrored' })).glb).json;
    const byName = (n: string) => j.materials.find((m: { name: string }) => m.name === n);
    expect(byName('norway-spruce_leaf_near').doubleSided).toBeUndefined();
    expect(byName('norway-spruce_leaf_far')).toMatchObject({ doubleSided: true, alphaMode: 'MASK' });
    expect(byName('norway-spruce_leaf_far').extensions.KHR_materials_specular).toEqual({ specularFactor: 0 });
    const res = await exportGame({ recipe: r, leaf: near, farLeaf: far }, { farFaces: 'two-sided' });
    expect(res.lods[1].triangles).toBe(tris(far));
  }, 120000);

  it('far alone: one level from 0 m, on the detailed export\'s pictures; far and farLeaf together refused', async () => {
    const r = load('tree/copper-beech'), far = farOf(r);
    const res = await exportGame({ recipe: r, farLeaf: far }, { compress: 'none' }), p = parseGLB(res.glb), j = p.json;
    expect(res.lods).toEqual([expect.objectContaining({ name: 'copper-beech_LOD0', form: 'far', range: [0, null] })]);
    const d = parseGLB((await exportPlant(r, { compress: 'none' })).glb);
    for (const h of pictures(p).map(sha)) expect(pictures(d).map(sha)).toContain(h);
    expect(j.materials.map((m: { name: string }) => m.name)).toContain('copper-beech_leaf_far');
    const g = growGame(r, { level: 'far', quality: 'high', bake: {} }), size = 8;
    const cards = { parts: g.parts, pictures: await gamePictures({ size, colour: new Uint8Array(size * size * 4).fill(200) }, null) };
    await expect(exportGame({ recipe: r, far: cards, farLeaf: far })).rejects.toThrow(/not both/);
  }, 120000);

  it('the same input gives the same bytes', async () => {
    const r = load('tree/cork-oak'), near = nearOf(r), far = farOf(r);
    const h = async () => sha((await exportGame({ recipe: r, leaf: near, farLeaf: far, detailed: true })).glb);
    expect(await h()).toBe(await h());
  }, 180000);

  it('the detailed level is not fitted below the near\'s faces (Godot, uncompressed); off when asked', async () => {
    const r = load('tree/oak'), near = nearOf(r), faces = tris(near);
    const on = await exportGame({ recipe: r, leaf: near, detailed: true }, { engine: 'godot' });
    expect(on.lods[0].triangles).toBeGreaterThanOrEqual(faces);
    const off = await exportGame({ recipe: r, leaf: near, detailed: true }, { engine: 'godot', detailedAboveNear: false });
    const fitted = (await exportPlant(r, { engine: 'godot' })).lods[0];
    expect(off.lods[0].triangles).toBe(fitted.triangles);
    expect(on.lods[0].detail).toBeGreaterThan(fitted.detail);
  }, 300000);
});
