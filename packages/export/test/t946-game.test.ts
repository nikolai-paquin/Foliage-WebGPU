// T-946: the game tier's forms as GLB (src/game.ts). A Node test cannot bake (the bake draws with WebGL), so the forms
// here are core's own baked-card geometry (growGame with a bake plan, which is pure) and the pictures small synthetic
// ones; the real baked export is tried through the studio in a browser.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import type { Recipe } from '@foliage/core';
import { growGame } from '../../core/src/game';
import { exportGame, gamePictures, GAME_DISTANCES, type GameForm } from '../src/index';
import { parseGLB, readAccessor } from './parse';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;

/** A synthetic atlas: a disc of cover in each of four cells, a normal tilted by x, occlusion rising up the picture. */
function atlas(size: number) {
  const colour = new Uint8Array(size * size * 4), normal = new Uint8Array(size * size * 4), h = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4, dx = (x % h) - h / 2 + 0.5, dy = (y % h) - h / 2 + 0.5, inside = Math.hypot(dx, dy) < h * 0.4;
    colour.set([40 + x, 90, 30 + y, inside ? 255 : 0], o);
    normal.set([128 + Math.round(dx), 128, 250, Math.round((255 * y) / (size - 1))], o);
  }
  return { size, colour, normal };
}
const bark = { width: 8, height: 32, data: new Uint8Array(8 * 32 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256)) };

async function forms(id: string) {
  const r = load(id), out: Record<'near' | 'far', GameForm> = {} as never;
  for (const level of ['near', 'far'] as const) {
    const g = growGame(r, { level, quality: 'high', bake: {} });
    out[level] = { parts: g.parts, pictures: await gamePictures(atlas(level === 'near' ? 64 : 32), bark) };
  }
  return { r, ...out };
}

describe('game forms as GLB', () => {
  it('near alone: parses, accessor counts match the geometry, pictures and materials as the runtime draws them', async () => {
    const { r, near } = await forms('tree/oak');
    expect(parseGLB((await exportGame({ recipe: r, near })).glb).json.extensionsRequired).toEqual(['KHR_mesh_quantization', 'EXT_meshopt_compression']);
    // (uncompressed, so the vertices are in the geometry's own order for the comparisons)
    const res = await exportGame({ recipe: r, near }, { compress: 'none' });
    const p = parseGLB(res.glb), j = p.json;
    expect(j.extensionsRequired).toEqual(['KHR_mesh_quantization']);
    expect(j.nodes[0].name).toBe('oak');
    expect(j.nodes[0].children.map((i: number) => j.nodes[i].name)).toEqual(['oak_LOD0']);
    expect(j.meshes.map((m: { name: string }) => m.name)).toEqual(['oak_LOD0_bark', 'oak_LOD0_leaves']);
    for (const [k, part] of [[0, 'bark'], [1, 'leaves']] as const) {
      const prim = j.meshes[k].primitives[0], m = near.parts[part];
      for (const a of Object.values(prim.attributes) as number[]) expect(j.accessors[a].count).toBe(m.positions.length / 3);
      expect(j.accessors[prim.indices].count).toBe(m.indices.length);
      expect(Object.keys(prim.attributes).sort()).toEqual(part === 'bark' ? ['COLOR_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', '_WIND'] : ['COLOR_0', 'NORMAL', 'POSITION', 'TANGENT', 'TEXCOORD_0', '_WIND']);
      // (positions back in metres, through the level node's scale and translation, within a step)
      const pos = await readAccessor(p, prim.attributes.POSITION), node = j.nodes[1];
      let worst = 0;
      for (let i = 0; i < pos.values.length; i++) worst = Math.max(worst, Math.abs(pos.values[i] * node.scale[i % 3] + node.translation[i % 3] - m.positions[i]));
      expect(worst).toBeLessThan(node.scale[0]);
      // (the shade in COLOR_0 to 8 bits)
      const col = await readAccessor(p, prim.attributes.COLOR_0);
      let cw = 0;
      for (let i = 0; i < col.values.length; i++) cw = Math.max(cw, Math.abs(col.values[i] - Math.min(1, m.colour[i])));
      expect(cw).toBeLessThan(0.003);
    }
    const leaf = j.materials[1], barkM = j.materials[0];
    expect(leaf).toMatchObject({ alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true, occlusionTexture: { strength: 0.5 } });
    expect(leaf.normalTexture).toBeDefined();
    // (the sheen halved by an optional extension; the backlight's numbers in extras for a shader)
    expect(leaf.extensions.KHR_materials_specular.specularFactor).toBe(0.5);
    expect(j.extensionsUsed).toContain('KHR_materials_specular');
    expect(j.extensionsRequired).not.toContain('KHR_materials_specular');
    expect(leaf.extras.foliageGame.backlight).toMatchObject({ cap: 0.32, colourOf: r.surface.leaf });
    expect(leaf.pbrMetallicRoughness.metallicFactor).toBe(0);
    expect(barkM.doubleSided).toBeUndefined();
    expect(barkM.pbrMetallicRoughness.roughnessFactor).toBe(0.92);
    expect(j.images.length).toBe(4);
    expect(j.samplers.find((s: { wrapS: number }) => s.wrapS === 10497)).toBeDefined();
    // (the pictures: colour RGBA as given, normal RGB, occlusion grey occ^1.5, bark RGB)
    const img = (i: number) => { const v = j.bufferViews[j.images[i].bufferView]; return PNG.sync.read(Buffer.from(p.bin.subarray(v.byteOffset, v.byteOffset + v.byteLength))); };
    const a = atlas(64), c = img(1), occ = img(3);
    expect(j.images.map((im: { name: string }) => im.name)).toEqual(["oak_game_bark_colour", "oak_game_near_leaf_colour", "oak_game_near_leaf_normal", "oak_game_near_leaf_occlusion"]);
    expect([c.width, c.height]).toEqual([64, 64]);
    expect(Buffer.from(c.data).equals(Buffer.from(a.colour))).toBe(true);
    expect(occ.data[(63 * 64) * 4]).toBe(255);
    expect(occ.data[(32 * 64) * 4]).toBe(Math.round(255 * (Math.round((255 * 32) / 63) / 255) ** 1.5));
    expect(res.lods).toEqual([expect.objectContaining({ name: 'oak_LOD0', form: 'near', range: [0, null], triangles: (near.parts.bark.indices.length + near.parts.leaves.indices.length) / 3 })]);
  });

  it('the same input gives the same bytes', async () => {
    const a = await forms('bush/azalea'), b = await forms('bush/azalea');
    const h = async (f: typeof a) => createHash('sha256').update((await exportGame({ recipe: f.r, near: f.near, far: f.far })).glb).digest('hex');
    expect(await h(a)).toBe(await h(b));
  });

  it('all levels: detailed, near and far as LOD0..2, MSFT_lod, the switch distances on the nodes and the root', async () => {
    for (const [id, dist] of [['tree/golden-aspen', GAME_DISTANCES.tree], ['bush/privet-hedge', GAME_DISTANCES.bush]] as const) {
      const { r, near, far } = await forms(id);
      const res = await exportGame({ recipe: r, near, far, detailed: true });
      const j = parseGLB(res.glb).json, root = j.nodes[0], kids = root.children.map((i: number) => j.nodes[i]);
      expect(kids.map((n: { name: string }) => n.name)).toEqual([0, 1, 2].map((i) => `${r.id}_LOD${i}`));
      expect(kids.map((n: { extras: { foliageGame: object } }) => n.extras.foliageGame)).toEqual([{ form: 'detailed', from: 0, to: dist[0] }, { form: 'near', from: dist[0], to: dist[1] }, { form: 'far', from: dist[1], to: null }]);
      expect(kids[0].extensions.MSFT_lod.ids).toEqual(root.children.slice(1));
      expect(kids[0].extras.MSFT_screencoverage).toHaveLength(2);
      expect(j.extensionsUsed).toContain('MSFT_lod');
      expect(root.extras.foliage.game.distances).toEqual({ detailedToNear: dist[0], nearToFar: dist[1] });
      expect(root.extras.recipe.id).toBe(r.id);
      expect(res.lods.map((l) => l.form)).toEqual(['detailed', 'near', 'far']);
      // (the detailed level's meshes and materials come first, untouched; the near and far forms share one bark picture)
      expect(j.meshes[0].name.startsWith(`${r.id}_LOD0_`)).toBe(true);
      expect(j.images.filter((im: { name: string }) => im.name === `${r.id}_game_bark_colour`)).toHaveLength(1);
      const p = parseGLB(res.glb);
      for (const mesh of j.meshes) for (const prim of mesh.primitives) await readAccessor(p, prim.attributes.POSITION);
    }
  });

  it('engine presets as for the detailed export: Godot plain with the wind in TEXCOORD_2/3, Unity the wind in COLOR_0', async () => {
    const { r, near, far } = await forms('tree/norway-spruce');
    const g = parseGLB((await exportGame({ recipe: r, near, far }, { engine: 'godot' })).glb).json;
    expect(g.extensionsRequired).toBeUndefined();
    for (const m of g.meshes) { const a = m.primitives[0].attributes; expect(a.TEXCOORD_2).toBeDefined(); expect(a.TEXCOORD_3).toBeDefined(); expect(a.COLOR_0).toBeDefined(); expect(g.accessors[a.POSITION].componentType).toBe(5126); }
    const u = parseGLB((await exportGame({ recipe: r, near }, { engine: 'unity' })).glb).json;
    for (const m of u.meshes) expect(u.accessors[m.primitives[0].attributes.COLOR_0].type).toBe('VEC4');
    expect(u.nodes[0].extras.foliage.windAttribute).toBe('COLOR_0');
  });

  it('without pictures, plain colours and no textures', async () => {
    const { r, near } = await forms('tree/oak');
    const j = parseGLB((await exportGame({ recipe: r, near: { parts: near.parts } })).glb).json;
    expect(j.images).toBeUndefined();
    expect(j.materials[1].alphaMode).toBeUndefined();
    expect(j.meshes[1].primitives[0].attributes.TANGENT).toBeUndefined();
  });
});
