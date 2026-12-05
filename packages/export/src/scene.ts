// Scenes and dressed rocks as one GLB (T-990). A scene's plants are each written once, as the plant exporter writes a
// plant (exportPlant, at the geometry the scene grew), and stood where the scene stands them by nodes that share those
// meshes: glTF's own instancing (Khronos, "glTF 2.0 Specification", 2021, 3.5: a mesh may be used by many nodes), so a
// plain viewer needs no extension for it. A dressed rock's tide paint and belts, which the studio draws as shader-only
// layers (packages/three/src/dress.ts), are baked here to per-vertex colours on their own skins over the rock, alpha
// blended, so any viewer shows the bands. Pure TypeScript, no three.js and no DOM: Node writes a dressed rock with
// exportDressedRock, and a page hands its built scene to sceneInput (which reads three.js objects by shape only).
// Written for this project; no code copied.
import { grow, normalise, type MeshData, type PlantGeometry, type Recipe } from '@foliage/core';
import { curl, dressRock, patchOf, tideBelt, TIDE_PLANTS, WALL_SHARE, type DressPlant } from '@foliage/core/extras';
import { exportPlant, glbContainer, GENERATOR, type ExportOptions } from './glb';
import { crc32 } from './png';
import { fbm, noise } from './colour';
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** A plant of a scene: its recipe, the geometry the scene grew (left out: grown from the recipe), and where each copy
 * stands, 16 numbers a copy (column-major 4x4, as three.js and glTF hold matrices). */
export interface ScenePlant { recipe: Recipe; geometry?: PlantGeometry; matrices: Float32Array | number[] }
/** A baked see-through layer (the tide paint or the belts): its skin and a linear RGBA colour per vertex, 0..1. */
export interface SceneLayer { name: string; positions: Float32Array; normals: Float32Array; indices: Uint32Array; colours: Float32Array; roughness: number; opaque?: boolean }
export interface SceneExportInput { id: string; plants: ScenePlant[]; layers?: SceneLayer[] }
export interface SceneExportResult { glb: Uint8Array; triangles: number; plants: number; instances: number; layers: { name: string; triangles: number }[] }

// ---- the bakes ----

// The paint's and the belts' grain at a vertex: a lattice value noise (after Perlin, "An Image Synthesizer", SIGGRAPH
// 1985, values in place of gradients), the same sine hash and smooth step as the studio's shaders, so the bands break
// up where the studio's do. At a vertex only the coarser octaves mean anything: a rock's vertices are centimetres apart.
const fract = (x: number) => x - Math.floor(x);
const hash = (x: number, y: number, z: number) => fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453);
function value(x: number, y: number, z: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const row = (dj: number, dk: number) => l(hash(i, j + dj, k + dk), hash(i + 1, j + dj, k + dk), u);
  return l(l(row(0, 0), row(1, 0), v), l(row(0, 1), row(1, 1), v), w);
}
const grain = (x: number, y: number, z: number) => 0.65 * value(x, y, z) + 0.35 * value(x * 2.3 + 7, y * 2.3 + 7, z * 2.3 + 7);
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const band = (x: number, a: number, b: number) => smooth(a - 0.04, a + 0.04, x) * (1 - smooth(b - 0.04, b + 0.04, x));

/** Keeps the triangles `keep` says, with only their vertices, each pushed `lift` metres out along its normal (glTF has
 * no polygon offset: the layer floats a few millimetres over the rock instead). */
function skin(P: Float32Array, N: Float32Array, I: Uint32Array | number[], keep: (t: number) => boolean, lift: number) {
  const map = new Int32Array(P.length / 3).fill(-1), at: number[] = [], idx: number[] = [];
  for (let t = 0; t < I.length; t += 3) {
    if (!keep(t)) continue;
    for (let k = 0; k < 3; k++) { const v = I[t + k]; if (map[v] < 0) { map[v] = at.length; at.push(v); } idx.push(map[v]); }
  }
  const positions = new Float32Array(at.length * 3), normals = new Float32Array(at.length * 3);
  at.forEach((v, i) => { for (let k = 0; k < 3; k++) { normals[i * 3 + k] = N[v * 3 + k]; positions[i * 3 + k] = P[v * 3 + k] + N[v * 3 + k] * lift; } });
  return { positions, normals, indices: new Uint32Array(idx), from: at };
}

// T-1011: both layers are baked as the average of the shader over the surface round each vertex, not the shader's
// value at the vertex. The bands' edges and grains are finer than a rock's vertices (2 to 10 cm apart), and a vertex
// value of a thresholded noise, spread linearly over the triangles, gave the wrong coverage on average: the layers
// darkened the rock less than the studio's. Each triangle is sampled at the centres of its n² sub-triangles and every
// sample splatted to the triangle's corners by its barycentric weight times the area it stands for: the projection of
// the per-pixel picture onto the mesh's piecewise-linear "hat" functions (a box prefilter before sampling, as in
// Heckbert, "Fundamentals of Texture Mapping and Image Warping", 1989, ch. 4). Alpha is averaged as alpha and the
// colour premultiplied by it, in sRGB values, as the viewer blends the layer over the rock (a framebuffer in sRGB), so
// the mean of what is seen matches the studio's.
const SPLAT = 4;
const toS = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const toL = (s: number) => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
/** Splats `shade` (linear RGBA at a point, its normal and its interpolated extra attribute) over the skin's triangles,
 * returning RGBA per skin vertex. `P`, `N`, `X`: the rock's own arrays, read through the skin's `from`. */
function splat(s: { indices: Uint32Array; from: number[] }, P: Float32Array, N: Float32Array, X: Float32Array | null, xw: number, shade: (p: number[], n: number[], x: number[]) => number[]) {
  const nv = s.from.length, acc = new Float64Array(nv * 5), I = s.indices, n = SPLAT, at = [0, 0, 0], nn = [0, 0, 0], xx = new Array(xw).fill(0);
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
    pts.push([(i + 1 / 3) / n, (j + 1 / 3) / n]);
    if (i + j < n - 1) pts.push([(i + 2 / 3) / n, (j + 2 / 3) / n]);
  }
  for (let t = 0; t < I.length; t += 3) {
    const v = [s.from[I[t]], s.from[I[t + 1]], s.from[I[t + 2]]];
    const ex = [0, 1, 2].map((k) => P[v[1] * 3 + k] - P[v[0] * 3 + k]), ey = [0, 1, 2].map((k) => P[v[2] * 3 + k] - P[v[0] * 3 + k]);
    const area = 0.5 * Math.hypot(ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]) / pts.length + 1e-12;
    for (const [b1, b2] of pts) {
      const w = [1 - b1 - b2, b1, b2];
      for (let k = 0; k < 3; k++) { at[k] = w[0] * P[v[0] * 3 + k] + w[1] * P[v[1] * 3 + k] + w[2] * P[v[2] * 3 + k]; nn[k] = w[0] * N[v[0] * 3 + k] + w[1] * N[v[1] * 3 + k] + w[2] * N[v[2] * 3 + k]; }
      const l = Math.hypot(nn[0], nn[1], nn[2]) || 1; nn[0] /= l; nn[1] /= l; nn[2] /= l;
      if (X) for (let k = 0; k < xw; k++) xx[k] = w[0] * X[v[0] * xw + k] + w[1] * X[v[1] * xw + k] + w[2] * X[v[2] * xw + k];
      const c = shade(at, nn, xx), a = c[3];
      for (let k = 0; k < 3; k++) {
        const o = I[t + k] * 5, q = w[k] * area;
        acc[o] += q * a * toS(c[0]); acc[o + 1] += q * a * toS(c[1]); acc[o + 2] += q * a * toS(c[2]); acc[o + 3] += q * a; acc[o + 4] += q;
      }
    }
  }
  const colours = new Float32Array(nv * 4);
  for (let i = 0; i < nv; i++) {
    const o = i * 5, a = acc[o + 3] / (acc[o + 4] || 1);
    for (let k = 0; k < 3; k++) colours[i * 4 + k] = acc[o + 3] > 1e-9 ? Math.min(1, toL(acc[o + k] / acc[o + 3])) : 0;
    colours[i * 4 + 3] = a;
  }
  return colours;
}

/**
 * The tide paint (dress.ts's STAIN layer) baked per vertex: the same six bands by height share and facing (barnacle
 * speckle, mussel patches, brown weed stain, coralline pink, the splash zone's tar lichen, the wet line at low water),
 * on the rock's triangles that reach below 1.3 tides, 2 mm out. The colour is the band mix over its weight, the alpha
 * the weight up to 0.9, as the shader has them; averaged round each vertex (splat).
 */
export function bakeStain(mesh: Pick<MeshData, 'positions' | 'normals' | 'indices'>, tide: number, low: number): SceneLayer {
  const P = mesh.positions, top = low + 1.3 * tide;
  const s = skin(P, mesh.normals, mesh.indices, (t) => [0, 1, 2].some((k) => P[mesh.indices[t + k] * 3 + 1] < top), 0.002);
  const C = [[0.26, 0.23, 0.17], [0.013, 0.013, 0.02], [0.07, 0.06, 0.015], [0.22, 0.12, 0.15], [0.01, 0.01, 0.008], [0.012, 0.012, 0.01]];
  const colours = splat(s, P, mesh.normals, null, 0, ([x, y, z], n) => {
    const a = (y - low) / tide, up = n[1], shade = Math.min(1, Math.max(0, 0.5 - 0.5 * up));
    const K = grain(x * 4, y * 4, z * 4), M = grain(x * 13 + 3, y * 13 + 3, z * 13 + 3);
    const w = [band(a, 0.5, 1.02) * 0.6 * smooth(0.3, 0.8, M), band(a, 0.2, 0.62) * smooth(0.4, 0.65, K), band(a, -0.2, 0.3) * Math.min(1, Math.max(0, up + 0.7)) * 0.8 * smooth(0.35, 0.6, K),
      band(a, -9, 0.45) * (0.05 + 0.35 * shade) * smooth(0.3, 0.7, M), band(a, 0.95, 1.25) * 0.5 * smooth(0.3, 0.7, K), band(a, -0.05, 0.05) * 0.8 + band(a, -9, 0.5) * 0.25];
    const sum = w.reduce((p, q) => p + q, 0);
    return [0, 1, 2].map((k) => w.reduce((p, q, j) => p + q * C[j][k], 0) / Math.max(sum, 1e-3)).concat(Math.min(sum, 0.9));
  });
  return { name: 'tide paint', positions: s.positions, normals: s.normals, indices: s.indices, colours, roughness: 0.85 };
}

/**
 * The belts (dress.ts's BELT layer, tideBelt's skin) baked per vertex to their colour as seen from a few metres, where
 * the shader fades each shell to its average: chalky barnacle grey, blue-black mussel, coralline pink, the green weed
 * film over them; each belt's ragged edge from the shader's own noise (colour.ts's noise is the studio's fwNoise) and
 * its alpha the shader's cover, averaged round each vertex (splat). 1 mm further out than the paint, which it lies
 * over. The shells themselves (5 to 50 mm, drawn per pixel) are not carried: the skin has no texture coordinates to
 * hold them, and at 1 to 10 m they read as this colour.
 */
export function bakeBelt(belt: { positions: Float32Array; normals: Float32Array; indices: Uint32Array; cover: Float32Array }, warm = false): SceneLayer {
  // (T-1010's warm reef belt, dress.ts's WARM_BELT: the crust pink-lilac and nearly solid, the turf olive-brown)
  const crust0 = warm ? [0.2, 0.085, 0.1] : [0.1, 0.05, 0.06], crust1 = warm ? [0.24, 0.17, 0.16] : [0.12, 0.1, 0.095], solid = warm ? [0.05, 0.3] : [0.2, 0.5], weed = warm ? [0.07, 0.065, 0.022] : [0.035, 0.07, 0.016];
  const P = belt.positions;
  const s = skin(P, belt.normals, belt.indices, () => true, 0.003);
  const colours = splat(s, P, belt.normals, belt.cover, 4, ([x, y, z], _n, c) => {
    const r = noise(x * 130, y * 130, z * 130) * 0.3 + noise(x * 37, y * 37, z * 37) * 0.4 + noise(x * 9, y * 9, z * 9) * 0.3 - 0.5;
    const e = c.map((q) => smooth(0.42, 0.58, q + 0.45 * r));
    e[0] *= 1 - e[1]; e[2] *= 1 - e[1];
    const l = fbm(x * 60, y * 60, z * 60), pk = smooth(0.4, 0.7, noise(x * 7, y * 7, z * 7));
    // (the shells' colours where the shader fades them to their average: barnacle, mussel, crust)
    const crust = [0, 1, 2].map((k) => mix(crust0[k], crust1[k], pk) * (0.6 + 0.8 * l));
    const shell = [[0.16, 0.152, 0.135], [0.006, 0.007, 0.013], crust], a = [0.85, 1, smooth(solid[0], solid[1], l + 0.3 * c[2])];
    const sum = e[0] + e[1] + e[2], al = Math.min(1, e[0] * a[0] + e[1] * a[1] + e[2] * a[2]);
    const g0 = 0.8 * fbm(x * 9, y * 9, z * 9) + 0.2 * c[3], gw = e[3] * mix(0.7 * smooth(0.48, 0.68, g0), smooth(0.64, 0.68, g0), e[1]), o = gw + al * (1 - gw), wet = 0.7 + 0.6 * noise(x * 31, y * 31, z * 31);
    const out = [0, 0, 0, o < 0.005 ? 0 : o];
    for (let k = 0; k < 3; k++) {
      const u = sum > 0 ? (e[0] * shell[0][k] + e[1] * shell[1][k] + e[2] * shell[2][k]) / sum : 0;
      out[k] = o > 1e-4 ? (weed[k] * wet * gw + u * al * (1 - gw)) / o : 0;
    }
    return out;
  });
  return { name: 'tide belts', positions: s.positions, normals: s.normals, indices: s.indices, colours, roughness: 0.7 };
}

// ---- the writer ----

/** A GLB's JSON and BIN chunks. */
function readGlb(glb: Uint8Array): { json: Json; bin: Uint8Array } {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength), jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl))), p = 20 + jl;
  return { json, bin: p < glb.length ? glb.subarray(p + 8, p + 8 + dv.getUint32(p, true)) : new Uint8Array(0) };
}

/** Every texture index under a material (its *Texture objects, at any depth), remapped. */
function remapTextures(o: Json, map: (i: number) => number): Json {
  if (!o || typeof o !== 'object') return o;
  if (Array.isArray(o)) return o.map((x) => remapTextures(x, map));
  const out: Json = {};
  for (const [k, v] of Object.entries(o)) out[k] = /Texture$/.test(k) && v && typeof (v as Json).index === 'number' ? { ...remapTextures(v, map), index: map((v as Json).index) } : remapTextures(v, map);
  return out;
}

/** Writes a scene: each plant once (as exportPlant writes it, one level, the given options), a node a copy sharing its
 * meshes, then the baked layers. Pictures the plants share (a species' seed variants) are stored once. */
export async function exportScene(input: SceneExportInput, options: ExportOptions = {}): Promise<SceneExportResult> {
  const { lods: _l, impostor: _i, ...o } = options;
  const parts: Uint8Array[] = [];
  let binLength = 0, fallback = 0;
  const put = (b: Uint8Array) => { const at = binLength; parts.push(b); const pad = (4 - (b.length % 4)) % 4; if (pad) parts.push(new Uint8Array(pad)); binLength += b.length + pad; return at; };
  const out = { nodes: [] as Json[], meshes: [] as Json[], materials: [] as Json[], accessors: [] as Json[], bufferViews: [] as Json[], images: [] as Json[], textures: [] as Json[], samplers: [] as Json[] };
  const used = new Set<string>(), required = new Set<string>(), pictures = new Map<string, number>(), top: number[] = [];
  let triangles = 0, instances = 0;
  for (const plant of input.plants) {
    const res = await exportPlant(plant.recipe, { ...o, lods: [plant.geometry ? 1 : (plant.recipe.detail ?? 1)], ...(plant.geometry ? { grown: plant.geometry } : {}) });
    const { json: g, bin } = readGlb(res.glb);
    const fb = fallback;
    if (g.buffers?.[1]) fallback += g.buffers[1].byteLength;
    for (const e of g.extensionsUsed ?? []) used.add(e);
    for (const e of g.extensionsRequired ?? []) required.add(e);
    const acc0 = out.accessors.length, mesh0 = out.meshes.length, mat0 = out.materials.length, smp0 = out.samplers.length;
    // (each view's bytes copied on their own, so a picture stored once is not carried twice: buffer 0 is the BIN;
    // buffer 1 the meshopt fallback, which has no bytes of its own, its compressed bytes in buffer 0)
    const imageView = new Set((g.images ?? []).map((im: Json) => im.bufferView));
    const slice = (o: number | undefined, n: number) => bin.subarray(o ?? 0, (o ?? 0) + n);
    const viewMap = (g.bufferViews ?? []).map((v: Json, i: number) => {
      if (imageView.has(i)) return -1;
      const ext = v.extensions?.EXT_meshopt_compression;
      out.bufferViews.push(ext ? { ...v, buffer: 1, byteOffset: (v.byteOffset ?? 0) + fb, extensions: { EXT_meshopt_compression: { ...ext, buffer: 0, byteOffset: put(slice(ext.byteOffset, ext.byteLength)) } } }
        : { ...v, buffer: 0, byteOffset: put(slice(v.byteOffset, v.byteLength)) });
      return out.bufferViews.length - 1;
    });
    for (const a of g.accessors ?? []) out.accessors.push({ ...a, bufferView: viewMap[a.bufferView] });
    // (a picture already stored, byte for byte, is used again)
    const imageMap = (g.images ?? []).map((im: Json) => {
      const v = g.bufferViews[im.bufferView], bytes = slice(v.byteOffset, v.byteLength), key = `${bytes.length}:${crc32(bytes)}`;
      let at = pictures.get(key);
      if (at === undefined) {
        out.bufferViews.push({ buffer: 0, byteOffset: put(bytes), byteLength: v.byteLength });
        at = out.images.length;
        out.images.push({ ...im, bufferView: out.bufferViews.length - 1 });
        pictures.set(key, at);
      }
      return at;
    });
    for (const s of g.samplers ?? []) out.samplers.push(s);
    const textureMap = (g.textures ?? []).map((t: Json) => {
      const n = { ...t, source: imageMap[t.source], ...(t.sampler !== undefined ? { sampler: t.sampler + smp0 } : {}) }, k = JSON.stringify(n);
      const i = out.textures.findIndex((x) => JSON.stringify(x) === k);
      if (i >= 0) return i;
      out.textures.push(n);
      return out.textures.length - 1;
    });
    for (const m of g.materials ?? []) out.materials.push(remapTextures(m, (i) => textureMap[i]));
    for (const m of g.meshes ?? []) out.meshes.push({ ...m, primitives: m.primitives.map((p: Json) => ({ ...p, attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, (v as number) + acc0])), ...(p.indices !== undefined ? { indices: p.indices + acc0 } : {}), ...(p.material !== undefined ? { material: p.material + mat0 } : {}) })) });
    // (the plant's root holds the recipe and the wind convention: kept once on a group node; under it a node a copy,
    // each holding its own copy of the level-0 subtree, as nodes may not share children, its meshes shared)
    const root = g.nodes[g.scenes[0].nodes[0]], lod0 = root.children[0];
    const clone = (n: number): number => {
      const src = g.nodes[n], node: Json = { name: src.name };
      for (const k of ['translation', 'rotation', 'scale', 'matrix']) if (src[k]) node[k] = src[k];
      if (src.mesh !== undefined) node.mesh = src.mesh + mesh0;
      const kids = (src.children ?? []).map(clone);
      if (kids.length) node.children = kids;
      out.nodes.push(node);
      return out.nodes.length - 1;
    };
    const M = plant.matrices, copies: number[] = [];
    for (let c = 0; c < M.length / 16; c++) {
      const matrix = Array.from(M.slice(c * 16, c * 16 + 16), (x) => Math.round(x * 1e6) / 1e6);
      const identity = matrix.every((x, k) => x === (k % 5 === 0 ? 1 : 0));
      out.nodes.push({ name: `${root.name}_${c}`, ...(identity ? {} : { matrix }), children: [clone(lod0)] });
      copies.push(out.nodes.length - 1);
    }
    out.nodes.push({ name: root.name, children: copies, extras: root.extras });
    top.push(out.nodes.length - 1);
    triangles += res.lods[0].triangles * copies.length;
    instances += copies.length;
  }
  // The baked layers: float positions and normals, colours as normalised 16-bit RGBA (the paint's darkest bands are a
  // hundredth of white: 8 bits would band them), alpha blended over the rock.
  const layers: { name: string; triangles: number }[] = [];
  for (const L of input.layers ?? []) {
    if (!L.indices.length) continue;
    const view = (b: Uint8Array, target?: number, byteStride?: number) => { out.bufferViews.push({ buffer: 0, byteOffset: put(b), byteLength: b.length, ...(byteStride ? { byteStride } : {}), ...(target ? { target } : {}) }); return out.bufferViews.length - 1; };
    const n = L.positions.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], L.positions[i * 3 + k]); hi[k] = Math.max(hi[k], L.positions[i * 3 + k]); }
    const wide = n > 65535, idx = wide ? new Uint32Array(L.indices) : new Uint16Array(L.indices);
    const acc = (bufferView: number, componentType: number, type: string, count: number, extra: Json = {}) => { out.accessors.push({ bufferView, componentType, type, count, ...extra }); return out.accessors.length - 1; };
    const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    // (quantised as the plant parts are, KHR_mesh_quantization: positions as whole steps of a 16-bit grid over the
    // layer's box, its offset and step on the node; normals and colours 8-bit normalised, 4 bytes a vertex each.
    // Unquantised: float positions and normals, 16-bit colours. 8 bits keep the paint's darkest band, 0.012, at 3/255)
    const q = o.quantize ?? true, step = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6) / 65535;
    let attributes: Json, place: Json = {};
    if (q) {
      const P16 = new Uint16Array(n * 4), N8 = new Int8Array(n * 4), C8 = new Uint8Array(n * 4), pmax = [0, 0, 0];
      for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
        P16[i * 4 + k] = Math.round((L.positions[i * 3 + k] - lo[k]) / step);
        pmax[k] = Math.max(pmax[k], P16[i * 4 + k]);
        N8[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, L.normals[i * 3 + k])) * 127);
      }
      for (let i = 0; i < n * 4; i++) C8[i] = Math.round(Math.min(1, Math.max(0, L.colours[i])) * 255);
      attributes = {
        POSITION: acc(view(bytes(P16), 34962, 8), 5123, 'VEC3', n, { min: [0, 0, 0], max: pmax }),
        NORMAL: acc(view(bytes(N8), 34962, 4), 5120, 'VEC3', n, { normalized: true }),
        COLOR_0: acc(view(bytes(C8), 34962), 5121, 'VEC4', n, { normalized: true }),
      };
      place = { translation: lo, scale: [step, step, step] };
      required.add('KHR_mesh_quantization'); used.add('KHR_mesh_quantization');
    } else {
      const c16 = new Uint16Array(n * 4);
      for (let i = 0; i < n * 4; i++) c16[i] = Math.round(Math.min(1, Math.max(0, L.colours[i])) * 65535);
      attributes = {
        POSITION: acc(view(bytes(new Float32Array(L.positions)), 34962), 5126, 'VEC3', n, { min: lo, max: hi }),
        NORMAL: acc(view(bytes(new Float32Array(L.normals)), 34962), 5126, 'VEC3', n),
        COLOR_0: acc(view(bytes(c16), 34962), 5123, 'VEC4', n, { normalized: true }),
      };
    }
    const indices = acc(view(bytes(idx), 34963), wide ? 5125 : 5123, 'SCALAR', idx.length);
    out.materials.push({ name: L.name, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: L.roughness }, ...(L.opaque ? {} : { alphaMode: 'BLEND' }) });
    out.meshes.push({ name: L.name, primitives: [{ attributes, indices, material: out.materials.length - 1 }] });
    out.nodes.push({ name: L.name, mesh: out.meshes.length - 1, ...place });
    top.push(out.nodes.length - 1);
    layers.push({ name: L.name, triangles: idx.length / 3 });
    triangles += idx.length / 3;
  }
  out.nodes.push({ name: input.id, children: top, extras: { foliage: { scene: input.id, layers: 'the tide paint and belts are baked to COLOR_0 (linear RGBA) on their own skins, alpha blended over the rock' } } });
  const gltf: Json = { asset: { version: '2.0', generator: GENERATOR } };
  if (used.size) gltf.extensionsUsed = [...used];
  if (required.size) gltf.extensionsRequired = [...required];
  Object.assign(gltf, { scene: 0, scenes: [{ name: input.id, nodes: [out.nodes.length - 1] }], nodes: out.nodes, meshes: out.meshes, materials: out.materials });
  if (out.textures.length) Object.assign(gltf, { textures: out.textures, images: out.images, samplers: out.samplers });
  const bin = new Uint8Array(binLength);
  let p = 0;
  for (const b of parts) { bin.set(b, p); p += b.length; }
  Object.assign(gltf, { accessors: out.accessors, bufferViews: out.bufferViews, buffers: [{ byteLength: bin.length }, ...(fallback ? [{ byteLength: fallback, extensions: { EXT_meshopt_compression: { fallback: true } } }] : [])] });
  return { glb: glbContainer(gltf, bin), triangles, plants: input.plants.length, instances, layers };
}

// ---- Node's way in: a dressed rock from its recipe ----

/** A rock's dressing as a scene item's `dress` gives it (dress.ts's SceneDress), and the seed and plant detail. */
export interface DressedRockOptions { tide: number; low?: number; sea?: 'cold' | 'warm'; budget?: number; focus?: [number, number, number, number]; seed?: number; detail?: number }

/**
 * A rock grown from its recipe and dressed by its tide bands, without a renderer: the dressing chosen as the studio's
 * dressMesh chooses it (core's dressRock, the costliest plant's detail halved while the whole is over the budget), the
 * paint and belts baked. `resolve` gives a dressing plant's recipe by id.
 */
export async function exportDressedRock(rock: Recipe, dress: DressedRockOptions, resolve: (id: string) => unknown, options: ExportOptions = {}): Promise<SceneExportResult> {
  const r0 = normalise(rock), g0 = grow(r0), surface = g0.parts.bark!, tide = dress.tide, low = dress.low ?? 0, seed = dress.seed ?? 1;
  const b = g0.bounds, c = 2 / Math.max(0.2, Math.min(b.max[0] - b.min[0], b.max[2] - b.min[2]));
  const grown = new Map<string, { r: Recipe; g: PlantGeometry; d: number; patch?: number }>(), plants: DressPlant[] = [];
  const at = (r: Recipe, d: number, patch?: number) => { const g = grow({ ...r, detail: d }); return patch ? curl(g, c) : g; };
  for (const e of TIDE_PLANTS[dress.sea ?? 'cold']) {
    // (T-1010: a plant made from another, `of`, as dress.ts resolves it)
    const raw = resolve(e.of ?? e.id) as Recipe | undefined;
    if (!raw) continue;
    let r = normalise(raw);
    if (e.over) r = { ...r, structure: { ...r.structure, ...e.over.structure }, surface: { ...r.surface, ...e.over.surface } } as Recipe;
    if (e.patch) r = { ...r, structure: patchOf(r.structure as unknown as { spread: number; blades: number }, e.patch) } as unknown as Recipe;
    const d = e.detail ?? dress.detail ?? 0.3, g = at(r, d, e.patch), gb = g.bounds;
    grown.set(e.id, { r, g, d, patch: e.patch });
    plants.push({ ...e, triangles: g.stats.triangles, reach: Math.max(0.02, Math.abs(gb.min[0]), gb.max[0], Math.abs(gb.min[2]), gb.max[2]) });
  }
  const budget = dress.budget ?? 20000, f = dress.focus, ask = { plants, seed, tide, low, focus: f && { at: [f[0], f[1], f[2]] as [number, number, number], radius: f[3] }, belt: true, walls: dress.sea === 'warm' ? 7 : undefined };
  const want = new Map<string, number>();
  for (const p of dressRock(surface, { ...ask, budget: Infinity }).placements) want.set(p.plant, (want.get(p.plant) ?? 0) + 1);
  for (let step = 0; step < 16; step++) {
    const cost = plants.map((p) => (want.get(p.id) ?? 0) * p.triangles), worst = plants.filter((p) => !grown.get(p.id)!.patch && grown.get(p.id)!.d > 0.02).sort((x, y) => cost[plants.indexOf(y)] - cost[plants.indexOf(x)])[0];
    // (T-1010, as dress.ts: on a warm reef the wall cover counts at most at its share of the budget)
    const sum = cost.reduce((x, y, i) => x + (ask.walls && plants[i].cover ? 0 : y), 0) + (ask.walls ? Math.min(budget * (WALL_SHARE[1] - WALL_SHARE[0]), cost.reduce((x, y, i) => x + (plants[i].cover ? y : 0), 0)) : 0);
    if (sum <= budget || !worst) break;
    const e = grown.get(worst.id)!;
    e.d = Math.max(0.02, e.d / 2);
    e.g = at(e.r, e.d, e.patch);
    worst.triangles = e.g.stats.triangles;
  }
  const { placements } = dressRock(surface, { ...ask, budget });
  const scene: ScenePlant[] = [{ recipe: r0, geometry: g0, matrices: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
  for (const [id, { r, g }] of grown) {
    const mine = placements.filter((p) => p.plant === id);
    if (mine.length) scene.push({ recipe: r, geometry: g, matrices: mine.flatMap((p) => compose(p.position, p.rotation, p.scale)) });
  }
  const layers = tide > 0 ? [bakeStain(surface, tide, low), bakeBelt(tideBelt(surface, { seed, tide, low, warm: dress.sea === 'warm' }), dress.sea === 'warm')] : [];
  return exportScene({ id: `${r0.id}-dressed`, plants: scene, layers }, options);
}

/** A column-major 4x4 from a position, a unit quaternion (x, y, z, w) and a uniform scale. */
export function compose(p: readonly number[], q: readonly number[], s: number): number[] {
  const [x, y, z, w] = q, x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [(1 - (yy + zz)) * s, (xy + wz) * s, (xz - wy) * s, 0, (xy - wz) * s, (1 - (xx + zz)) * s, (yz + wx) * s, 0, (xz + wy) * s, (yz - wx) * s, (1 - (xx + yy)) * s, 0, p[0], p[1], p[2], 1];
}

// ---- a page's way in: a built three.js scene, read by shape ----

/** The parts of a three.js object this reads (no three.js import: @foliage/export stays free of it). */
interface Obj3 {
  name: string; children: Obj3[]; userData: Record<string, unknown>; isInstancedMesh?: boolean; count?: number;
  matrix: { elements: ArrayLike<number> }; instanceMatrix?: { array: ArrayLike<number> };
  geometry?: { attributes: Record<string, { array: ArrayLike<number> } | undefined>; index: { array: ArrayLike<number> } | null };
  updateMatrix?(): void;
}
/** a × b, column-major 4x4. */
function mul(a: ArrayLike<number>, b: ArrayLike<number>, o: number[] = []) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; }
  return o;
}

/**
 * A built scene (createScene's Scene from @foliage/three, its dressing included) or a dressMesh'd rock as exportScene's
 * input: every instanced plant (the meshes carrying userData.grown, the recipe and geometry they were grown from) once
 * with its copies' matrices, the tide paint and belts baked. Water, the soil disc and the sky are not written.
 * Pass `host` (the rock a Dressing was added to) to write it too, as one copy where it stands.
 */
/** sceneInput's options: `ground` false leaves the soil disc out; `meanColour` gives a material's mean linear colour
 * (a page reads its picture's pixels; without it, the material's colour factor is used). */
export interface SceneInputOptions { ground?: boolean; meanColour?: (material: unknown) => [number, number, number] | null; groundColour?: [number, number, number] }

/** The ground packs' mean linear colour (assets/ground/<name>/color-512.jpg, every pixel, measured 2026-11-30, T-1004):
 * a scene's ground disc is written in its pack's mean, so a page and Node write the same colour. */
export const GROUND_MEAN: Record<string, [number, number, number]> = {
  autumn: [0.17, 0.0763, 0.0352], dry: [0.2337, 0.1964, 0.1454], litter: [0.2816, 0.1737, 0.0523], mud: [0.0762, 0.0604, 0.0404], needles: [0.1473, 0.1059, 0.0603],
  rocky: [0.1646, 0.1236, 0.074], sand: [0.2898, 0.219, 0.1247], snow: [0.3757, 0.3755, 0.3846], soil: [0.0968, 0.0514, 0.0215], stony: [0.305, 0.1784, 0.0817],
};
/** The plain soil's colour (three's scene.ts soilMaterial, 0x110e09), linear. */
const SOIL: [number, number, number] = [0.0056, 0.0044, 0.0027];

/** The parts of a scene recipe and a pool's shore the ground is built from (@foliage/three's SceneRecipe and Shore). */
interface GroundRecipe { radius: number; ground?: false | { radius?: number; pack?: string }; water?: { murk?: number } }
interface ShoreShape { cx: number; cz: number; level: number; edge(a: number): number }

/**
 * T-1004: the soil disc as @foliage/three's scene builds it (scene.ts addSoil), from the scene recipe alone, for a scene
 * built without a page (Node), which skips the soil because it paints its edge's alpha on a canvas: a circle of the
 * ground's radius (recipe.ground.radius, else 1.05 x the scene's) in 48 segments laid flat, or a clear pool's bed (murk
 * under 0.45; water.ts Water.bed, the soil dipping from the shore to 12 cm under the water), its normals by three's
 * computeVertexNormals; 4 mm up. Each step is three's own arithmetic in the same order and the same float32 stores, so
 * the arrays are bit for bit those a page builds (t1004-ground.test.ts holds them against three's).
 */
export function groundMesh(recipe: GroundRecipe, shore?: ShoreShape | null): { positions: Float32Array; normals: Float32Array; indices: Uint32Array; matrix: number[] } | null {
  if (recipe.ground === false) return null;
  const radius = (recipe.ground && recipe.ground.radius) || recipe.radius * 1.05, matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.004, 0, 1];
  if (shore && recipe.water && (recipe.water.murk ?? 0.6) < 0.45) {
    const S = [0, 0.2, 0.4, 0.55, 0.7, 0.8, 0.88, 0.94, 0.98, 1, 1.4, 1.75, 2], n = 72, rows = S.length, pos: number[] = [], idx: number[] = [], { cx, cz } = shore;
    let ok = true;
    for (let j = 0; j <= n && ok; j++) {
      const a = (j / n) * Math.PI * 2, e = shore.edge(a), c = Math.cos(a), s = Math.sin(a), b = cx * c + cz * s;
      const rim = -b + Math.sqrt(b * b - cx * cx - cz * cz + radius * radius);
      if (!(rim > e * 1.05)) { ok = false; break; }
      for (const k of S) {
        const d = k <= 1 ? e * k : e + (rim - e) * (k - 1), x = cx + c * d, z = cz + s * d, f = Math.min(1, Math.max(0, (1 - k) / 0.25));
        pos.push(x, (shore.level - 0.124) * f * f * (3 - 2 * f), z);
      }
    }
    if (ok) {
      for (let j = 0; j < n; j++) for (let i = 0; i < rows - 1; i++) { const a = j * rows + i, b = a + rows; idx.push(a, b + 1, a + 1, a, b, b + 1); }
      const P = new Float32Array(pos), N = new Float32Array(P.length);
      // (three's computeVertexNormals: each triangle's (C - B) x (A - B) added at its corners, the sums kept in float32,
      // then each normalised by multiplying by one over its length)
      for (let t = 0; t < idx.length; t += 3) {
        const A = idx[t] * 3, B = idx[t + 1] * 3, C = idx[t + 2] * 3;
        const cbx = P[C] - P[B], cby = P[C + 1] - P[B + 1], cbz = P[C + 2] - P[B + 2], abx = P[A] - P[B], aby = P[A + 1] - P[B + 1], abz = P[A + 2] - P[B + 2];
        const nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
        for (const v of [A, B, C]) { N[v] = N[v] + nx; N[v + 1] = N[v + 1] + ny; N[v + 2] = N[v + 2] + nz; }
      }
      for (let i = 0; i < N.length; i += 3) { const l = Math.sqrt(N[i] * N[i] + N[i + 1] * N[i + 1] + N[i + 2] * N[i + 2]) || 1, r = 1 / l; N[i] = N[i] * r; N[i + 1] = N[i + 1] * r; N[i + 2] = N[i + 2] * r; }
      return { positions: P, normals: N, indices: Uint32Array.from(idx), matrix };
    }
  }
  // (three's CircleGeometry(radius, 48), then rotateX(-pi/2): applyMatrix4 on the positions, the normal matrix on the
  // normals, which for this rotation sends (0, 0, 1) to (0, 1, cos(-pi/2)), normalised)
  const seg = 48, circle = [0, 0, 0], idx: number[] = [];
  for (let s = 0; s <= seg; s++) { const a = 0 + (s / seg) * (Math.PI * 2); circle.push(radius * Math.cos(a), radius * Math.sin(a), 0); }
  for (let i = 1; i <= seg; i++) idx.push(i, i + 1, 0);
  const P = new Float32Array(circle), N = new Float32Array(P.length), c = Math.cos(-Math.PI / 2), s = Math.sin(-Math.PI / 2);
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2], w = 1 / (0 * x + 0 * y + 0 * z + 1);
    P[i] = (1 * x + 0 * y + 0 * z + 0) * w; P[i + 1] = (0 * x + c * y + -s * z + 0) * w; P[i + 2] = (0 * x + s * y + c * z + 0) * w;
  }
  const nl = Math.sqrt(1 + c * c) || 1;
  for (let i = 0; i < N.length; i += 3) { N[i] = 0; N[i + 1] = 1 / nl; N[i + 2] = c / nl; }
  return { positions: P, normals: N, indices: Uint32Array.from(idx), matrix };
}

/** The ground as a layer: its triangles moved by `e` (column-major 4x4) into the root's frame, one colour, opaque. */
function groundLayer(P: ArrayLike<number>, N: ArrayLike<number> | undefined, I: ArrayLike<number>, e: ArrayLike<number>, c: readonly number[]): SceneLayer {
  const n = P.length / 3, positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), colours = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    for (let k = 0; k < 3; k++) {
      positions[i * 3 + k] = e[k] * x + e[4 + k] * y + e[8 + k] * z + e[12 + k];
      const nx = N ? N[i * 3] : 0, ny = N ? N[i * 3 + 1] : 1, nz = N ? N[i * 3 + 2] : 0;
      normals[i * 3 + k] = e[k] * nx + e[4 + k] * ny + e[8 + k] * nz;
    }
    const l = Math.hypot(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) { normals[i * 3 + k] /= l; colours[i * 4 + k] = c[k]; }
    colours[i * 4 + 3] = 1;
  }
  return { name: 'ground', positions, normals, indices: Uint32Array.from(I), colours, roughness: 0.95, opaque: true };
}

export function sceneInput(root: Obj3, id: string, host?: { recipe: Recipe; geometry: PlantGeometry }, opts: SceneInputOptions = {}): SceneExportInput {
  const plants = new Map<PlantGeometry, ScenePlant>(), layers: SceneLayer[] = [];
  const rg = (root as unknown as { recipe?: GroundRecipe }).recipe?.ground, pack = rg ? rg.pack : undefined;
  const packColour = pack && Object.hasOwn(GROUND_MEAN, pack) ? GROUND_MEAN[pack] : undefined;
  const soilAt = 0;
  if (host) plants.set(host.geometry, { recipe: host.recipe, geometry: host.geometry, matrices: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
  const walk = (o: Obj3, parent: ArrayLike<number> | null) => {
    o.updateMatrix?.();
    const local = parent ? mul(parent, o.matrix.elements) : Array.from(o.matrix.elements);
    const grown = o.userData.grown as [Recipe, PlantGeometry] | undefined, g = o.geometry;
    if (o.isInstancedMesh && grown && o.instanceMatrix && !plants.has(grown[1])) {
      const M: number[] = [];
      for (let i = 0; i < (o.count ?? 0); i++) {
        const m = Array.from(o.instanceMatrix.array).slice(i * 16, i * 16 + 16);
        M.push(...mul(local, m));
      }
      plants.set(grown[1], { recipe: grown[0], geometry: grown[1], matrices: M });
    } else if (g && o.name === 'stain' && Array.isArray(o.userData.tide)) {
      const [tide, low] = o.userData.tide as [number, number];
      layers.push(bakeStain({ positions: g.attributes.position!.array as Float32Array, normals: g.attributes.normal!.array as Float32Array, indices: Uint32Array.from(g.index!.array) }, tide, low));
    } else if (g && o.name === 'soil' && opts.ground !== false && g.index) {
      // (the soil or sand disc, with a clear pool's dip if it has one: its own triangles in the root's frame, one
      // colour (T-1004: the given one, else its ground pack's mean, as Node writes it, else the material's), opaque; no
      // picture, since a scene's ground pack is hex-tiled in the shader)
      const mat = (o as unknown as { material?: { color?: { r: number; g: number; b: number } } }).material;
      const c = opts.groundColour ?? packColour ?? opts.meanColour?.(mat) ?? (mat?.color ? [mat.color.r, mat.color.g, mat.color.b] : SOIL);
      layers.push(groundLayer(g.attributes.position!.array, g.attributes.normal?.array, g.index.array, local, c));
    } else if (g && o.name === 'belt' && g.attributes.cover) {
      // (T-1010: a warm reef's belt, told by its material's program key, dress.ts)
      const key = (o as unknown as { material?: { customProgramCacheKey?: () => string } }).material?.customProgramCacheKey?.() ?? '';
      layers.push(bakeBelt({ positions: g.attributes.position!.array as Float32Array, normals: g.attributes.normal!.array as Float32Array, indices: Uint32Array.from(g.index!.array), cover: g.attributes.cover.array as Float32Array }, key.endsWith('-warm')));
    }
    for (const c of o.children) walk(c, local);
  };
  // (the root's own place is the file's origin; what is under it keeps its place relative to the root)
  for (const c of root.children) walk(c, null);
  // (T-1004: no soil mesh, as in a scene built in Node: the disc from the scene's recipe, before the tide layers, as
  // the soil comes before them when a page walks its scene)
  const sr = (root as unknown as { recipe?: GroundRecipe }).recipe;
  if (opts.ground !== false && sr && typeof sr.radius === 'number' && !layers.some((l) => l.name === 'ground')) {
    const gm = groundMesh(sr, (root as unknown as { water?: { shore?: ShoreShape } | null }).water?.shore);
    if (gm) layers.splice(soilAt, 0, groundLayer(gm.positions, gm.normals, gm.indices, gm.matrix, opts.groundColour ?? packColour ?? SOIL));
  }
  return { id, plants: [...plants.values()], layers };
}
