import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { grow, normalise, type Recipe } from '@foliage/core';
import { exportGLB, exportLODs, exportPlant, encodePNG, encodeIndexedPNG, quantizeRGBA, sizeBreakdown, DEFAULT_LODS, EXPORT_CLUSTER, GENERATOR } from '../src/index';
import { parseGLB, readAccessor, type Parsed } from './parse';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const broadleaf = load('tree/broadleaf');
const daisy = load('flower/daisy');
// (a small tree keeps the tests quick)
const sapling: Recipe = { ...broadleaf, id: 'sapling', structure: { ...normalise(broadleaf).structure, branches: 4, sideBranches: 3, twigs: 2 } } as Recipe;

/** The container rules every GLB must keep, checked on a parsed file. */
async function checkStructure(p: Parsed) {
  const j = p.json;
  expect(j.asset).toEqual({ version: '2.0', generator: GENERATOR });
  for (const r of j.extensionsRequired ?? []) expect(j.extensionsUsed).toContain(r);
  for (const v of j.bufferViews) {
    expect(v.byteOffset % 4).toBe(0);
    if (v.byteStride !== undefined) { expect(v.byteStride % 4).toBe(0); expect(v.byteStride).toBeGreaterThanOrEqual(4); }
    const ext = v.extensions?.EXT_meshopt_compression;
    const buffer = j.buffers[v.buffer];
    expect(v.byteOffset + v.byteLength).toBeLessThanOrEqual(buffer.byteLength);
    if (ext) { expect(ext.byteOffset % 4).toBe(0); expect(ext.byteOffset + ext.byteLength).toBeLessThanOrEqual(p.bin.length); }
  }
  expect(j.buffers[0].byteLength).toBeLessThanOrEqual(p.bin.length);
  for (const [i, a] of j.accessors.entries()) {
    expect((a.byteOffset ?? 0) % 4).toBe(0);
    const { raw, components, count } = await readAccessor(p, i);
    expect(raw.length).toBe(count * components);
    if (a.min) for (let k = 0; k < components; k++) {
      let lo = Infinity, hi = -Infinity;
      for (let e = 0; e < count; e++) { lo = Math.min(lo, raw[e * components + k]); hi = Math.max(hi, raw[e * components + k]); }
      expect(a.min[k]).toBe(lo);
      expect(a.max[k]).toBe(hi);
    }
  }
  for (const m of j.meshes) for (const prim of m.primitives) {
    const counts = Object.values(prim.attributes).map((a) => j.accessors[a as number].count);
    expect(new Set(counts).size).toBe(1);
    expect(j.accessors[prim.attributes.POSITION].min).toBeDefined();
    const idx = await readAccessor(p, prim.indices);
    expect(idx.count % 3).toBe(0);
    expect(Math.max(...idx.raw)).toBeLessThan(counts[0]);
    expect(j.accessors[prim.indices].componentType).toBe(counts[0] < 65535 ? 5123 : 5125);
    expect(prim.material).toBeLessThan(j.materials.length);
  }
}

describe('exportGLB', () => {
  it('writes a well-formed GLB, meshopt-compressed by default', async () => {
    const r = await exportPlant(sapling);
    const p = parseGLB(r.glb);
    await checkStructure(p);
    expect(p.json.extensionsRequired).toEqual(['KHR_mesh_quantization', 'EXT_meshopt_compression']);
    expect(p.json.nodes[0].name).toBe('sapling');
    expect(p.json.nodes[0].extras.recipe).toEqual(sapling);
    expect(p.json.nodes[0].extras.foliage.wind.r).toMatch(/height/);
    expect(p.json.nodes[p.json.nodes[0].children[0]].name).toBe('sapling_LOD0');
    expect(p.json.meshes.map((m: { name: string }) => m.name)).toEqual(['sapling_LOD0_bark', 'sapling_LOD0_leaves']);
    const leaf = p.json.materials.find((m: { name: string }) => m.name === 'sapling_leaf');
    expect(leaf).toMatchObject({ alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true });
    expect(p.json.images.every((i: { mimeType: string }) => i.mimeType === 'image/png')).toBe(true);
  });

  it('dequantises to the grown positions, normals, wind and occlusion within their step', async () => {
    // (an export grows trees with at least EXPORT_CLUSTER of leaf cluster cards)
    const g = grow({ ...sapling, foliage: { ...normalise(sapling).foliage, cluster: EXPORT_CLUSTER } } as Recipe);
    const p = parseGLB(await exportGLB(sapling, { compress: 'none', extraAttributes: true }));
    await checkStructure(p);
    const lod = p.json.nodes[p.json.nodes[0].children[0]];
    for (const child of lod.children) {
      const node = p.json.nodes[child], part = node.name.split('_').pop() as 'bark' | 'leaves';
      // (leaves are stored coarser, their node scaling them back to the LOD node's steps)
      const step = lod.scale[0] * (node.scale?.[0] ?? 1);
      expect(node.scale === undefined).toBe(part === 'bark');
      const src = g.parts[part]!, prim = p.json.meshes[node.mesh].primitives[0];
      const pos = await readAccessor(p, prim.attributes.POSITION);
      let worst = 0;
      for (let i = 0; i < src.positions.length; i++) worst = Math.max(worst, Math.abs(pos.values[i] * step + lod.translation[i % 3] - src.positions[i]));
      expect(worst).toBeLessThanOrEqual(step * 0.5 + 1e-6);
      const nrm = await readAccessor(p, prim.attributes.NORMAL);
      for (let i = 0; i < src.normals.length; i++) expect(Math.abs(nrm.values[i] - src.normals[i])).toBeLessThanOrEqual(0.5 / 127 + 1e-6);
      // (texture coordinates on their grid, given back by the material's KHR_texture_transform)
      const uv = await readAccessor(p, prim.attributes.TEXCOORD_0);
      const mat = p.json.materials[p.json.meshes[node.mesh].primitives[0].material];
      const k = mat.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform.scale[0];
      const repeat = part === 'bark' ? [2, 1 / (2 * (normalise(sapling).surface.barkScale || 0.4))] : [1, 1];
      for (let i = 0; i < src.uvs.length; i++) expect(Math.abs(uv.values[i] * k - src.uvs[i] * repeat[i % 2])).toBeLessThanOrEqual(k * 0.5 + 1e-6);
      // (the wind in _WIND, its default place)
      const wind = await readAccessor(p, prim.attributes._WIND);
      for (let i = 0; i < src.wind.length; i++) expect(Math.abs(wind.values[i] - src.wind[i])).toBeLessThanOrEqual(0.5 / 255 + 1e-6);
      const occ = await readAccessor(p, prim.attributes._OCCLUSION);
      for (let i = 0; i < src.occlusion.length; i++) expect(Math.abs(occ.values[i] - src.occlusion[i])).toBeLessThanOrEqual(0.5 / 255 + 1e-6);
      const idx = await readAccessor(p, prim.indices);
      expect(idx.raw).toEqual([...src.indices]);
    }
  });

  it('meshopt keeps the same vertices and triangles (reordered) and unit normals', async () => {
    const plain = parseGLB(await exportGLB(sapling, { compress: 'none', textures: false }));
    const packed = parseGLB(await exportGLB(sapling, { textures: false }));
    await checkStructure(packed);
    for (let m = 0; m < plain.json.meshes.length; m++) {
      const a = plain.json.meshes[m].primitives[0], b = packed.json.meshes[m].primitives[0];
      const key = async (p: Parsed, prim: { attributes: Record<string, number> }) => {
        const pos = await readAccessor(p, prim.attributes.POSITION), col = await readAccessor(p, prim.attributes._WIND);
        return Array.from({ length: pos.count }, (_, i) => [...pos.raw.slice(i * 3, i * 3 + 3), ...col.raw.slice(i * 4, i * 4 + 4)].join(',')).sort();
      };
      expect(await key(packed, b)).toEqual(await key(plain, a));
      expect(packed.json.accessors[b.indices].count).toBe(plain.json.accessors[a.indices].count);
      const n = await readAccessor(packed, b.attributes.NORMAL);
      for (let i = 0; i < n.count; i++) expect(Math.hypot(n.values[i * 3], n.values[i * 3 + 1], n.values[i * 3 + 2])).toBeCloseTo(1, 1);
    }
  });

  it('is deterministic: the same recipe gives the same bytes', async () => {
    const a = await exportGLB(sapling), b = await exportGLB(sapling);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it('options: no textures, no extra attributes, no colours, wind in COLOR_0, a seed', async () => {
    const p = parseGLB(await exportGLB(sapling, { textures: false, extraAttributes: false, colours: false, seed: 7 }));
    await checkStructure(p);
    expect(p.json.images).toBeUndefined();
    const prim = p.json.meshes[1].primitives[0];
    expect(Object.keys(prim.attributes).sort()).toEqual(['NORMAL', 'POSITION', 'TEXCOORD_0', '_WIND']);
    // (by default the baked colour in COLOR_0, linear RGB, and the wind in _WIND; the extra attributes are opt-in)
    const plain = parseGLB(await exportGLB(sapling, { lods: [0.3] }));
    const pp = plain.json.meshes[1].primitives[0];
    expect(Object.keys(pp.attributes).sort()).toEqual(['COLOR_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', '_WIND']);
    expect(plain.json.accessors[pp.attributes.COLOR_0]).toMatchObject({ type: 'VEC3', componentType: 5121, normalized: true });
    expect(plain.json.accessors[pp.attributes._WIND]).toMatchObject({ type: 'VEC4', componentType: 5121, normalized: true });
    expect(plain.json.nodes[0].extras.foliage.windAttribute).toBe('_WIND');
    // (without textures, bark and summer leaves keep their factor colours and carry no COLOR_0: the far level's bytes)
    const extra = parseGLB(await exportGLB(sapling, { textures: false, extraAttributes: true }));
    expect(Object.keys(extra.json.meshes[1].primitives[0].attributes).sort()).toEqual([ 'NORMAL', 'POSITION', 'TEXCOORD_0', '_OCCLUSION', '_TINT', '_WIND']);
    // (the old layout on asking: wind as COLOR_0, VEC4, and no baked colour)
    const old = parseGLB(await exportGLB(sapling, { textures: false, wind: 'COLOR_0' }));
    const op = old.json.meshes[1].primitives[0];
    expect(Object.keys(op.attributes).sort()).toEqual(['COLOR_0', 'NORMAL', 'POSITION', 'TEXCOORD_0']);
    expect(old.json.accessors[op.attributes.COLOR_0].type).toBe('VEC4');
    expect(p.json.nodes[0].extras.recipe.seed).toBe(7);
    expect(p.json.materials[0].pbrMetallicRoughness.baseColorFactor[0]).toBeLessThan(0.2); // (bark colour, linear)
  });

  it('flowers: petals baked into COLOR_0 (petal and centre colours), or without colours a two-colour ramp on TEXCOORD_1', async () => {
    const baked = parseGLB(await exportGLB(daisy, { lods: [0.3] }));
    await checkStructure(baked);
    const bm = baked.json.meshes.find((m: { name: string }) => m.name.endsWith('_petals')).primitives[0];
    expect(bm.attributes.TEXCOORD_1).toBeUndefined();
    expect(baked.json.materials[bm.material].pbrMetallicRoughness.baseColorTexture).toBeUndefined();
    const col = await readAccessor(baked, bm.attributes.COLOR_0);
    const lum = Array.from({ length: col.count }, (_, i) => col.values[i * 3] + col.values[i * 3 + 1] + col.values[i * 3 + 2]);
    // (white rays and a yellow centre: some vertices near white, some with little blue)
    expect(Math.max(...lum)).toBeGreaterThan(1);
    expect(Array.from({ length: col.count }, (_, i) => col.values[i * 3 + 2] / Math.max(1e-3, col.values[i * 3])).some((b) => b < 0.3)).toBe(true);
    const p = parseGLB(await exportGLB(daisy, { lods: [0.3], colours: false }));
    await checkStructure(p);
    const mesh = p.json.meshes.find((m: { name: string }) => m.name.endsWith('_petals'));
    expect(mesh.primitives[0].attributes.TEXCOORD_1).toBeDefined();
    const mat = p.json.materials[mesh.primitives[0].material];
    expect(mat.pbrMetallicRoughness.baseColorTexture.texCoord).toBe(1);
  });
});

const load2 = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const colourOf = async (p: Parsed, part: string) => {
  const prim = p.json.meshes.find((m: { name: string }) => m.name.endsWith(`_LOD0_${part}`)).primitives[0];
  return { prim, col: await readAccessor(p, prim.attributes.COLOR_0) };
};

describe('baked colours', () => {
  it('a rock heap: stone colours in COLOR_0 that vary from stone to stone, no texture, wind recoverable', async () => {
    const pebbles = load2('rock/pebbles');
    // (T-1011: without the grain picture, whose box projection copies vertices: this test reads the generator's own)
    const p = parseGLB(await exportGLB(pebbles, { lods: [0.6], grain: false }));
    await checkStructure(p);
    const { prim, col } = await colourOf(p, 'bark');
    expect(p.json.images).toBeUndefined();
    expect(p.json.materials[prim.material].name).toMatch(/_solid$/);
    const distinct = new Set(Array.from({ length: col.count }, (_, i) => col.raw.slice(i * 3, i * 3 + 3).join(',')));
    expect(distinct.size).toBeGreaterThan(50);
    // (not grey alone: per-stone tones differ in hue)
    const hue = Array.from({ length: col.count }, (_, i) => col.values[i * 3] / Math.max(1e-3, col.values[i * 3 + 2]));
    expect(Math.max(...hue) - Math.min(...hue)).toBeGreaterThan(0.2);
    // (the wind beside it, the generator's own numbers)
    const g = grow({ ...normalise(pebbles), detail: 0.6 });
    const wind = await readAccessor(p, prim.attributes._WIND);
    expect(wind.count).toBe(g.parts.bark!.wind.length / 4);
  });

  it('mushrooms: cap, stem and gills differ; the moss shell keeps only its patches', async () => {
    const p = parseGLB(await exportGLB(load2('fungus/toadstool'), { lods: [1] }));
    const { col } = await colourOf(p, 'petals');
    // (a red cap: some vertices far redder than blue; a pale stem: some near grey-white)
    const r = Array.from({ length: col.count }, (_, i) => [col.values[i * 3], col.values[i * 3 + 1], col.values[i * 3 + 2]]);
    expect(r.some(([a, , b]) => a > 0.3 && b < 0.1)).toBe(true);
    expect(r.some(([a, g, b]) => a > 0.3 && g > 0.3 && b > 0.3)).toBe(true);
    const stump = load2('log/old-stump'), g = grow(normalise(stump));
    const s = parseGLB(await exportGLB(stump, { lods: [1] }));
    const wood = s.json.meshes.find((m: { name: string }) => m.name.endsWith('_LOD0_petals')).primitives[0];
    expect(s.json.accessors[wood.indices].count).toBeLessThan(g.parts.petals!.indices.length);
  });

  it('leaves in autumn: an atlas painted grey and the season\'s colours in COLOR_0', async () => {
    const litter = load2('litter/maple-litter');
    const p = parseGLB(await exportGLB(litter, { lods: [0.6] }));
    const { col } = await colourOf(p, 'leaves');
    let red = 0, green = 0;
    for (let i = 0; i < col.count; i++) { red += col.values[i * 3]; green += col.values[i * 3 + 1]; }
    expect(red).toBeGreaterThan(green);
  });

  it('is deterministic with colours', async () => {
    const r = load2('rock/mossy-boulder');
    expect(Buffer.from(await exportGLB(r)).equals(Buffer.from(await exportGLB(r)))).toBe(true);
  });
});

describe('levels of detail', () => {
  it('writes LOD nodes most detailed first, with fewer triangles at each level, and MSFT_lod', async () => {
    const r = await exportPlant(sapling, { lods: [...DEFAULT_LODS], textures: false });
    expect(r.lods.map((l) => l.name)).toEqual(['sapling_LOD0', 'sapling_LOD1', 'sapling_LOD2']);
    for (let i = 1; i < r.lods.length; i++) expect(r.lods[i].triangles).toBeLessThan(r.lods[i - 1].triangles);
    const p = parseGLB(r.glb);
    await checkStructure(p);
    const lodNodes = p.json.nodes[0].children;
    expect(p.json.nodes[lodNodes[0]].extensions.MSFT_lod.ids).toEqual(lodNodes.slice(1));
    expect(p.json.extensionsUsed).toContain('MSFT_lod');
  });

  it('exportLODs gives one file per level', async () => {
    const files = await exportLODs(sapling, { textures: false });
    expect(files.map((f) => f.name)).toEqual(['sapling_LOD0.glb', 'sapling_LOD1.glb', 'sapling_LOD2.glb']);
    for (let i = 1; i < files.length; i++) {
      expect(files[i].triangles).toBeLessThan(files[i - 1].triangles);
      expect(files[i].bytes.length).toBeLessThan(files[i - 1].bytes.length);
    }
  });
});

describe('size', () => {
  it('a full tree with textures: the bytes where they are expected, and its lowest level within 60 KB', async () => {
    const r = await exportPlant(broadleaf);
    const parts = sizeBreakdown(r.glb), total = parts.reduce((s, e) => s + e.bytes, 0);
    // (the breakdown accounts for the whole file but for padding and the container's headers)
    expect(total).toBeLessThanOrEqual(r.glb.length);
    expect(total).toBeGreaterThan(r.glb.length - 64 * parts.length);
    // (a 35,000-triangle broadleaf was 539 KB with single leaves; with leaf cluster cards, the export's default, about
    // 16,000 triangles and 310 KB at the time of writing, within PLAN.md's aim of 400 KB)
    expect(r.lods[0].triangles).toBeGreaterThan(12000);
    expect(r.lods[0].triangles).toBeLessThan(20000);
    expect(r.glb.length / 1024).toBeLessThan(400);
    // (and with single leaves, as asked for)
    const single = await exportPlant(broadleaf, { cluster: 0, textures: false });
    expect(single.lods[0].triangles).toBeGreaterThan(30000);
    expect(parts.find((e) => e.name === 'picture broadleaf_leaf_normal')!.bytes / 1024).toBeLessThan(16);
    const low = await exportPlant(broadleaf, { lods: [Math.min(...DEFAULT_LODS)], textures: false });
    expect(low.lods[0].triangles).toBeLessThan(3000);
    expect(low.glb.length / 1024).toBeLessThanOrEqual(60);
  });
});

describe('encodeIndexedPNG', () => {
  it('round-trips a median-cut palette image through pngjs, within the quantiser\'s error', async () => {
    const w = 40, h = 30, data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) { data[i * 4] = (i * 7) & 255; data[i * 4 + 1] = 120 + (i % 50); data[i * 4 + 2] = 40; data[i * 4 + 3] = i % 3 ? 255 : 0; }
    const q = quantizeRGBA(data, 64);
    expect(q.palette.length / 4).toBeLessThanOrEqual(64);
    const png = PNG.sync.read(Buffer.from(await encodeIndexedPNG(q.indices, q.palette, w, h)));
    for (let i = 0; i < w * h; i++) for (let k = 0; k < 4; k++) expect(png.data[i * 4 + k]).toBe(q.palette[q.indices[i] * 4 + k]);
    let err = 0;
    for (let i = 0; i < data.length; i++) err += Math.abs(png.data[i] - data[i]);
    expect(err / data.length).toBeLessThan(6);
  });
});

describe('encodePNG', () => {
  for (const channels of [3, 4] as const) {
    it(`round-trips ${channels === 4 ? 'RGBA' : 'RGB'} pixels through pngjs`, async () => {
      const w = 37, h = 23, data = new Uint8Array(w * h * channels);
      let s = 12345;
      for (let i = 0; i < data.length; i++) { s = (s * 1103515245 + 12345) >>> 0; data[i] = i % 7 < 3 ? (i * 3) & 255 : s >>> 24; }
      const png = PNG.sync.read(Buffer.from(await encodePNG(data, w, h, channels)));
      expect([png.width, png.height]).toEqual([w, h]);
      for (let i = 0; i < w * h; i++) for (let k = 0; k < 4; k++) expect(png.data[i * 4 + k]).toBe(k < channels ? data[i * channels + k] : 255);
    });
  }
});
