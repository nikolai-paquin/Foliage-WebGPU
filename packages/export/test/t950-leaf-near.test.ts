// T-950: the game near level as the leaf form (core's growGameLeaf, the detailed plant thinned to a triangle budget),
// written by exportGame as the detailed writer writes a plant. core's leaf form may still change in its details, so
// these tests check structure and counts, not hashes of its bytes.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { PlantGeometry, Recipe } from '@foliage/core';
import { gameLeafBudget, growGame, growGameLeaf } from '../../core/src/game';
import { exportGame, exportPlant, gamePictures, GAME_DISTANCES, type GameForm } from '../src/index';
import { parseGLB, readAccessor, type Parsed } from './parse';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const bark = { width: 8, height: 32, data: new Uint8Array(8 * 32 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256)) };
async function far(r: Recipe): Promise<GameForm> {
  const g = growGame(r, { level: 'far', quality: 'high', bake: {} });
  const size = 32, colour = new Uint8Array(size * size * 4).fill(200), normal = new Uint8Array(size * size * 4).fill(128);
  return { parts: g.parts, pictures: await gamePictures({ size, colour, normal }, bark) };
}
const leafOf = (r: Recipe) => growGameLeaf(r, { budget: gameLeafBudget(r) });
const tris = (g: PlantGeometry) => Object.values(g.parts).reduce((n, m) => n + (m ? m.indices.length / 3 : 0), 0);
/** Each picture's bytes as stored, by image index. */
const pictures = (p: Parsed) => (p.json.images ?? []).map((im: { bufferView: number }) => { const v = p.json.bufferViews[im.bufferView]; return p.bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
/** The materials a level's meshes wear. */
const materialsOf = (j: Parsed['json'], level: number) => new Set<number>(j.nodes[j.nodes[0].children[level]].children.flatMap((n: number) => j.meshes[j.nodes[n].mesh].primitives.map((p: { material: number }) => p.material)));

describe('the leaf form as the game near level', () => {
  it('near alone: the detailed export\'s materials and pictures, counts as grown, positions back in metres', async () => {
    const r = load('tree/oak'), leaf = leafOf(r);
    expect(tris(leaf)).toBeLessThanOrEqual(12000);
    const res = await exportGame({ recipe: r, leaf }, { compress: 'none', leafFaces: 'two-sided' }), p = parseGLB(res.glb), j = p.json;
    expect(j.nodes[0].children.map((i: number) => j.nodes[i].name)).toEqual(['oak_LOD0']);
    expect(res.lods).toEqual([expect.objectContaining({ name: 'oak_LOD0', form: 'near', range: [0, null], triangles: tris(leaf) })]);
    // (the same pictures, byte for byte, as Export GLB's detailed file holds; the same material names)
    const d = parseGLB((await exportPlant(r, { compress: 'none' })).glb);
    expect(pictures(p).map(sha).sort()).toEqual(pictures(d).map(sha).sort());
    expect(j.materials.map((m: { name: string }) => m.name).sort()).toEqual(['oak_bark', 'oak_leaf_near']);
    const leafM = j.materials.find((m: { name: string }) => m.name === 'oak_leaf_near');
    expect(leafM).toMatchObject({ alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true });
    const lod = j.nodes[j.nodes[0].children[0]];
    for (const n of lod.children) {
      const node = j.nodes[n], part = node.name.replace('oak_LOD0_', '') as 'bark' | 'leaves', m = leaf.parts[part]!, prim = j.meshes[node.mesh].primitives[0];
      for (const a of Object.values(prim.attributes) as number[]) expect(j.accessors[a].count).toBe(m.positions.length / 3);
      expect(j.accessors[prim.indices].count).toBe(m.indices.length);
      expect(Object.keys(prim.attributes).sort()).toEqual(['COLOR_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', '_WIND']);
      // (positions through the part node's and the level node's scales, within a step of the stored grid)
      const pos = await readAccessor(p, prim.attributes.POSITION), k = node.scale?.[0] ?? 1;
      let worst = 0;
      for (let i = 0; i < pos.values.length; i++) worst = Math.max(worst, Math.abs(pos.values[i] * k * lod.scale[i % 3] + lod.translation[i % 3] - m.positions[i]));
      expect(worst).toBeLessThan(lod.scale[0] * k);
      // (texture coordinates back through the material's transform: bark with its tile repeat baked in, as the detailed file)
      const mat = j.materials[prim.material], info = part === 'bark' ? mat.pbrMetallicRoughness.baseColorTexture : mat.pbrMetallicRoughness.baseColorTexture;
      const uv = await readAccessor(p, prim.attributes.TEXCOORD_0), sc = info.extensions?.KHR_texture_transform?.scale ?? [1, 1];
      const rep = part === 'bark' ? [2, 1 / (2 * (r.surface.barkScale || 0.4))] : [1, 1];
      let uw = 0;
      for (let i = 0; i < uv.values.length; i++) uw = Math.max(uw, Math.abs(uv.values[i] * sc[i % 2] - m.uvs[i] * rep[i % 2]));
      expect(uw).toBeLessThan(0.01);
    }
  }, 60000);

  it('all levels: detailed, leaf near and card far; every picture stored once, the near wearing the detailed pictures', async () => {
    for (const id of ['tree/golden-aspen', 'bush/privet-hedge']) {
      const r = load(id), dist = GAME_DISTANCES[r.kind === 'bush' ? 'bush' : 'tree'];
      const res = await exportGame({ recipe: r, leaf: leafOf(r), far: await far(r), detailed: true });
      const p = parseGLB(res.glb), j = p.json, kids = j.nodes[0].children.map((i: number) => j.nodes[i]);
      expect(kids.map((n: { name: string }) => n.name)).toEqual([0, 1, 2].map((i) => `${r.id}_LOD${i}`));
      expect(kids.map((n: { extras: { foliageGame: object } }) => n.extras.foliageGame)).toEqual([{ form: 'detailed', from: 0, to: dist[0] }, { form: 'near', from: dist[0], to: dist[1] }, { form: 'far', from: dist[1], to: null }]);
      expect(kids[0].extensions.MSFT_lod.ids).toEqual(j.nodes[0].children.slice(1));
      expect(res.lods.map((l) => l.form)).toEqual(['detailed', 'near', 'far']);
      const hashes = pictures(p).map(sha);
      expect(new Set(hashes).size).toBe(hashes.length);
      // (the near level's textures are all the detailed level's)
      const tex = (lvl: number) => new Set([...materialsOf(j, lvl)].flatMap((m) => { const x = j.materials[m]; return [x.pbrMetallicRoughness?.baseColorTexture, x.normalTexture, x.occlusionTexture, x.pbrMetallicRoughness?.metallicRoughnessTexture].filter(Boolean).map((t: { index: number }) => j.textures[t.index].source); }));
      for (const s of tex(1)) expect(tex(0).has(s)).toBe(true);
      expect(tex(1).size).toBeGreaterThan(0);
      for (const mesh of j.meshes) for (const prim of mesh.primitives) await readAccessor(p, prim.attributes.POSITION);
    }
  }, 120000);

  it('the game bark picture for the near bark when asked: shared with the far level', async () => {
    const r = load('tree/oak');
    const res = await exportGame({ recipe: r, leaf: leafOf(r), far: await far(r) }, { leafBark: 'picture' });
    const j = parseGLB(res.glb).json;
    expect(j.images.filter((im: { name: string }) => im.name === 'oak_game_bark_colour')).toHaveLength(1);
    const nearBark = j.meshes.find((m: { name: string }) => m.name === 'oak_LOD0_bark').primitives[0].material;
    expect(j.materials[nearBark].name).toBe('oak_game_near_bark');
    expect(j.images.some((im: { name: string }) => im.name === 'oak_bark_colour')).toBe(false);
  }, 60000);

  it('the same input gives the same bytes; leaf and near together refused', async () => {
    const r = load('bush/azalea'), leaf = leafOf(r);
    const h = async () => sha((await exportGame({ recipe: r, leaf })).glb);
    expect(await h()).toBe(await h());
    await expect(exportGame({ recipe: r, leaf, near: await far(r) })).rejects.toThrow(/not both/);
  }, 60000);

  it('engine presets as for the detailed export (Godot: plain, the wind in TEXCOORD_2/3)', async () => {
    const r = load('tree/norway-spruce');
    const j = parseGLB((await exportGame({ recipe: r, leaf: leafOf(r) }, { engine: 'godot' })).glb).json;
    expect(j.extensionsRequired).toBeUndefined();
    for (const m of j.meshes) { const a = m.primitives[0].attributes; expect(a.TEXCOORD_2).toBeDefined(); expect(a.TEXCOORD_3).toBeDefined(); expect(j.accessors[a.POSITION].componentType).toBe(5126); }
  }, 60000);

  it('the near leaf material drops the sheen (KHR_materials_specular 0, optional); mirrored leaves: twice the triangles, one-sided, same vertices', async () => {
    const r = load('tree/oak'), leaf = leafOf(r);
    const two = parseGLB((await exportGame({ recipe: r, leaf }, { compress: 'none', leafFaces: 'two-sided' })).glb).json, mir = parseGLB((await exportGame({ recipe: r, leaf }, { compress: 'none' })).glb).json;
    for (const j of [two, mir]) {
      const m = j.materials.find((x: { name: string }) => x.name === 'oak_leaf_near');
      expect(m.extensions.KHR_materials_specular).toEqual({ specularFactor: 0 });
      // (T-952: the light through the leaf for engines that read it, optional)
      const dt = m.extensions.KHR_materials_diffuse_transmission;
      expect(dt.diffuseTransmissionFactor).toBeGreaterThan(0);
      expect(dt.diffuseTransmissionFactor).toBeLessThanOrEqual(0.5);
      expect(dt.diffuseTransmissionColorFactor).toHaveLength(3);
      for (const c of dt.diffuseTransmissionColorFactor) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(1); }
      expect(j.extensionsUsed).toContain('KHR_materials_diffuse_transmission');
      expect(j.extensionsRequired ?? []).not.toContain('KHR_materials_diffuse_transmission');
      expect(j.extensionsUsed).toContain('KHR_materials_specular');
      expect(j.extensionsRequired ?? []).not.toContain('KHR_materials_specular');
    }
    expect(two.materials.find((x: { name: string }) => x.name === 'oak_leaf_near').doubleSided).toBe(true);
    expect(mir.materials.find((x: { name: string }) => x.name === 'oak_leaf_near').doubleSided).toBeUndefined();
    const prim = (j: Parsed['json']) => j.meshes.find((m: { name: string }) => m.name === 'oak_LOD0_leaves').primitives[0];
    expect(mir.accessors[prim(mir).indices].count).toBe(2 * two.accessors[prim(two).indices].count);
    expect(mir.accessors[prim(mir).attributes.POSITION].count).toBe(two.accessors[prim(two).attributes.POSITION].count);
  }, 60000);

  it('an autumn crown keeps its hue in COLOR_0 (T-952: channels scaled together, not clamped one by one)', async () => {
    const r = load('tree/golden-aspen'), leaf = leafOf(r);
    const p = parseGLB((await exportGame({ recipe: r, leaf }, { compress: 'none' })).glb), j = p.json;
    const prim = j.meshes.find((m: { name: string }) => m.name === 'golden-aspen_LOD0_leaves').primitives[0];
    const col = (await readAccessor(p, prim.attributes.COLOR_0)).values;
    // (a gold leaf: red above green; and no vertex with red and green both held at the top, which clamping gave)
    let gold = 0, both = 0;
    for (let i = 0; i < col.length; i += 3) { if (col[i] > col[i + 1] * 1.15) gold++; if (col[i] > 0.995 && col[i + 1] > 0.995) both++; }
    expect(gold / (col.length / 3)).toBeGreaterThan(0.3);
    expect(both).toBe(0);
  }, 60000);

  it('a snowy tree: the leaf form carries the detailed file\'s snow materials', async () => {
    const r = load('tree/snowy-spruce');
    const j = parseGLB((await exportGame({ recipe: r, leaf: leafOf(r) })).glb).json;
    const names = new Set(j.meshes.flatMap((m: { primitives: { material: number }[] }) => m.primitives.map((p) => j.materials[p.material].name)));
    expect([...names].some((n) => String(n).startsWith('snowy-spruce_snow_'))).toBe(true);
  }, 60000);
});
