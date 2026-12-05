// The GLB writer: a grown plant as glTF 2.0 binary (Khronos, "glTF 2.0 Specification", 2021), written by hand.
//
// Layout: one scene with one root node named after the plant (its extras hold the wind convention and the recipe),
// under it one node per level of detail (`<id>_LOD0`, `_LOD1`, ...), and under each of those one node and one mesh
// per part (bark, leaves, blades, petals, whatever the generator grew), each mesh one primitive with its material.
// Levels after the first are also listed by MSFT_lod on the LOD0 node, an optional hint for loaders that know it.
//
// Vertex data, quantised by default with KHR_mesh_quantization (Khronos, 2019) as gltfpack does (Kapoulkine,
// meshoptimizer, 2019): positions int16 in a box whose centre and step go on the LOD node as translation and uniform
// scale (14 bits for bark; 12 for leaves, blades and petals, their part node scaling them back), normals int8
// (octahedral when compressed, 7 bits on cards), texture coordinates as whole numbers on a grid (quarters or 1/252
// of the leaf atlas, 1/256 of a bark tile) scaled back by KHR_texture_transform, the wind data uint8 normalised in
// COLOR_0, and, when asked for, occlusion and tint uint8 normalised as the custom attributes _OCCLUSION and _TINT.
// Every vertex element starts on a 4-byte boundary (byteStride a multiple of 4), every bufferView on a 4-byte
// boundary; indices are uint16 where they fit.
import { grow, normalise, LEAF_ATLAS_GRID, PART_NAMES, type MeshData, type PlantGeometry, type Recipe } from '@foliage/core';
import { leafAtlasOptions, paintLeafAtlas } from '../../three/src/atlas';
import { paintBark, packTile, type BarkPackFiles, type LeafPackFiles } from './bark';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { grainMesh, grainPicture, GRAIN_UNITS } from './grain';
import { stoneMoss } from './colour';
import { bakeColours, bakeKind, cutAway, hasSeason, leafPackTint, linear, NEUTRAL_LEAF, type BakeKind } from './colour';
import { encodeIndexedPNG, encodePNG, quantizeRGBA, rgbaToRgb } from './png';
// (every kind exports: the add-on kinds are loaded here, as Node and the CLI need them)
import '@foliage/core/extras';
import { withEngine, type Engine } from './engine';
import { glowAmount, glowStrength, glowWeights, splitGlow } from './glow';
import { alphaOf, packAlpha, partSnow, snowAmount, snowAtlas, snowRule, splitSnow, SNOW_COLOUR, SNOW_ROUGHNESS, type SnowRule } from './snow';

export interface ExportOptions {
  /** Levels of detail, each a recipe `detail` 0..1, most detailed first. Default [1]. */
  lods?: number[];
  /** Embed the leaf atlas (colour + alpha, normal) and the bark tile (colour, normal) as PNG. Default true. */
  textures?: boolean;
  /** Pixels across the leaf atlas, a power of two (the bark tile is a quarter of it across). Default 512. */
  textureSize?: number;
  /** KHR_mesh_quantization (smaller files; supported by three.js, Blender, Godot 4, Unity glTFast). Default true. */
  quantize?: boolean;
  /** Write the _OCCLUSION and _TINT custom attributes. Default false: they cost about a sixth of a tree's
   * geometry, and occlusion can be worked out from the position (see docs/EXPORT.md). */
  extraAttributes?: boolean;
  /** Where the wind data goes: the custom attribute _WIND (default, docs/EXPORT.md), COLOR_0 (the old layout, for
   * shaders written against it; the baked colours are then left out), TEXCOORD_2 (x, y there and z, w in TEXCOORD_3,
   * which Godot 4 reads into CUSTOM0 while COLOR_0 keeps the baked colours; T-921), or nowhere. */
  wind?: 'COLOR_0' | '_WIND' | 'TEXCOORD_2' | 'none';
  /** An engine's preset (engine.ts): the compression, quantisation and wind place its importer needs. Options given
   * beside it win. Default: none (the smallest file, which needs a loader that reads meshopt and quantisation). */
  engine?: Engine;
  /** Bake the studio's procedural colours into COLOR_0 (linear RGB, uint8 normalised): stone, wood, mushrooms, cactus
   * skin, petals, grass blades and the season's leaf colours, each surface's tint code resolved, times the
   * generator's occlusion (see colour.ts). Default true; off when the wind is put in COLOR_0. */
  colours?: boolean;
  /** EXT_meshopt_compression on the vertex and index data (default 'meshopt': about a third of the size, and
   * read by three.js with MeshoptDecoder, Babylon.js, PlayCanvas and Unity glTFast). 'none' for Blender, Godot and
   * Unreal, whose importers do not decode it. Needs quantize (ignored without it). */
  compress?: 'meshopt' | 'none';
  /** A seed in place of the recipe's. */
  seed?: number;
  /** A scanned bark pack's 512-pixel JPEGs (assets/bark/<type>/color-512.jpg, normal.jpg, orm-512.jpg), embedded as
   * the bark's colour, normal and occlusion-roughness-metal maps in place of the baked procedural tile. */
  barkPack?: BarkPackFiles | null;
  /** A scanned leaf pack's 512-pixel atlas files (assets/leaf/<name>/glb-color.png, glb-normal.png), embedded in place
   * of the painted leaf atlas (in the scan's own colour: no tint, and no season, which the runtime's shader adds). */
  leafPack?: LeafPackFiles | null;
  /** Trees and bushes: the share of the foliage built as leaf cluster cards at full detail (recipe foliage.cluster;
   * see docs/RECIPE.md). Default: the recipe's, but at least EXPORT_CLUSTER, so an exported tree is small; 0 keeps
   * the recipe's own leaves. Lower levels of detail use clusters anyway. */
  cluster?: number;
  /** Store the leaf atlas's colour as an 8-bit palette PNG (256 colours with alpha, median cut): about a fifth of
   * the bytes of full RGBA, the painted leaves' colours being few and close. Default true. */
  palette?: boolean;
  /** Add an impostor as the last level of detail: a quad (2 triangles) with the atlas pictures and `extras`
   * describing the layout (docs/EXPORT.md). Baking needs a WebGL context, so it is made in the browser with
   * bakeImpostor from @foliage/three/impostor and passed here; `true` alone (as in Node) throws. */
  impostor?: true | ImpostorAtlas;
  /** Rocks: fine grain, one small tiling detail picture drawn in code (grain.ts, 256² grey, about 50 KB, stored once a
   * file however many rocks share it), multiplied over the baked colour through box-projected texture coordinates.
   * Default true when textures are on (the untextured far level goes without). */
  grain?: boolean;
}

/** A baked impostor as the exporter takes it (what bakeImpostor in @foliage/three/impostor returns): two RGBA8
 * atlases, rows from the bottom, frames × frames frames of `cell` texels on a hemi-octahedral grid, and the
 * bounding sphere they were framed on. */
export interface ImpostorAtlas {
  frames: number; size: number; cell: number;
  colour: Uint8Array; normal: Uint8Array;
  centre: [number, number, number]; radius: number;
  /** Each frame's crop on its plane, [centre x, centre y, half width, half height] in sphere radii (absent: whole). */
  rects?: number[];
}

/** The message for an impostor asked for where nothing can bake one. */
export const IMPOSTOR_NEEDS_BROWSER = 'Impostors need a WebGL context to bake: export them from the studio (Export GLB, "Include impostor"), or bake one in the browser with bakeImpostor from @foliage/three/impostor and pass it as { impostor: bake }.';

/** The least share of leaf cluster cards an export uses at full detail unless told otherwise (see ExportOptions). */
export const EXPORT_CLUSTER = 1;

/** `snowTriangles`: of `triangles`, those drawn with a snow material (T-931; only on a snowy plant). */
export interface LodInfo { name: string; detail: number; triangles: number; vertices: number; snowTriangles?: number }
export interface ExportResult { glb: Uint8Array; lods: LodInfo[] }

export const GENERATOR = 'Foliage @foliage/export 0.0.0';

/** The levels of detail written when several are asked for without saying which (exportLODs, `foliage info`):
 * full detail, a level with about a third of the triangles, and a distant one with about a sixteenth. */
export const DEFAULT_LODS: readonly number[] = [1, 0.4, 0.1];

// glTF constants
const BYTE = 5120, UBYTE = 5121, SHORT = 5122, USHORT = 5123, UINT = 5125, FLOAT = 5126;
const ARRAY_BUFFER = 34962, ELEMENT_ARRAY_BUFFER = 34963;
const LINEAR = 9729, LINEAR_MIPMAP_LINEAR = 9987, CLAMP = 33071, REPEAT = 10497;

/** What the root node's extras say about the data, so a file explains itself. */
export const CONVENTION = {
  units: 'metres, +y up, the plant stands at the origin',
  wind: {
    note: 'Wind data for a vertex shader, each channel 0..1, in the attribute named by windAttribute (_WIND by default). Read it as linear (no sRGB conversion).',
    r: 'height along the whole plant, 0 at the ground to 1 at the top; drives the main bend (as r squared)',
    g: 'branch bend weight, 0 where a branch leaves its parent to 1 at its tip; 0 on the trunk',
    b: 'branch phase, random per branch, so branches do not sway in step',
    a: 'leaf flutter weight, 0 on bark rising to 1 at a leaf edge',
  },
  _WIND: 'the wind data (default place): as wind above, uint8 normalised VEC4',
  _OCCLUSION: 'ambient occlusion 0..1, 1 fully open (glTF sense)',
  _TINT: 'leaves and blades: one random 0..1 per leaf for colour variation; petals: 0 petal, 1 flower centre',
  _SEASON: "leaves, when grown at a season other than summer: autumn turn (green to surface.autumn), browning, spring freshness, 0..1 each",
  docs: 'docs/EXPORT.md in the Foliage repository',
};

/** What COLOR_0 holds when the colours are baked. */
export const CONVENTION_COLOUR = 'COLOR_0: the surface colour baked from the studio shaders, linear RGB, ambient occlusion multiplied in; multiplied with the base colour texture where there is one (glTF default)';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** '#rrggbb' (sRGB) to a linear RGBA factor, as glTF's baseColorFactor wants. */
function linearFactor(hex: string | undefined, fallback: string): number[] {
  const h = hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback, v = parseInt(h.slice(1), 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return [lin((v >> 16) & 255), lin((v >> 8) & 255), lin(v & 255), 1].map((x) => Math.round(x * 1e4) / 1e4);
}

type Json = Record<string, unknown>;
const rgbToRgba = (rgb: Uint8Array) => { const out = new Uint8Array((rgb.length / 3) * 4).fill(255); for (let i = 0; i < rgb.length / 3; i++) out.set(rgb.subarray(i * 3, i * 3 + 3), i * 4); return out; };

/** The binary chunk and the bufferViews, accessors, and the like that point into it. */
export class Writer {
  chunks: Uint8Array[] = [];
  length = 0;
  bufferViews: Json[] = [];
  accessors: Json[] = [];
  /** EXT_meshopt_compression: vertex and index views are stored compressed in buffer 0 and described as views
   * of buffer 1, the uncompressed "fallback" buffer, which has no data of its own (the extension is required). */
  compress = false;
  fallbackLength = 0;

  private append(bytes: Uint8Array): number {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.length += pad; }
    const at = this.length;
    this.chunks.push(bytes);
    this.length += bytes.length;
    return at;
  }

  /** A vertex (ATTRIBUTES) or index (TRIANGLES) view, compressed when `compress` is on; returns its index. */
  data(bytes: Uint8Array, target: number, stride: number, count: number, writeStride: boolean, filter?: 'OCTAHEDRAL'): number {
    if (!this.compress) return this.view(bytes, target, writeStride ? stride : undefined);
    const mode = target === ELEMENT_ARRAY_BUFFER ? 'TRIANGLES' : 'ATTRIBUTES';
    const packed = MeshoptEncoder.encodeGltfBuffer(bytes, count, stride, mode);
    const at = this.append(packed);
    const fallbackOffset = this.fallbackLength;
    this.fallbackLength += Math.ceil(bytes.length / 4) * 4;
    const v: Json = { buffer: 1, byteOffset: fallbackOffset, byteLength: bytes.length };
    if (target !== ELEMENT_ARRAY_BUFFER) v.byteStride = stride;
    v.target = target;
    v.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: at, byteLength: packed.length, byteStride: stride, mode, count, ...(filter ? { filter } : {}) } };
    this.bufferViews.push(v);
    return this.bufferViews.length - 1;
  }

  /** Appends bytes on a 4-byte boundary as a new bufferView; returns its index. */
  view(bytes: Uint8Array, target?: number, byteStride?: number): number {
    const v: Json = { buffer: 0, byteOffset: this.append(bytes), byteLength: bytes.length };
    if (byteStride) v.byteStride = byteStride;
    if (target) v.target = target;
    this.bufferViews.push(v);
    return this.bufferViews.length - 1;
  }

  /** A vertex attribute: `values` (n components per vertex, already in the stored type) laid out with each vertex
   * padded to a multiple of 4 bytes. min and max are the stored values (integers for integer types). */
  attribute(values: Int8Array | Uint8Array | Int16Array | Uint16Array | Float32Array, n: number, componentType: number, normalized: boolean): number {
    const count = values.length / n, size = values.BYTES_PER_ELEMENT, stride = Math.ceil((n * size) / 4) * 4;
    const bytes = new Uint8Array(count * stride), dv = new DataView(bytes.buffer);
    const min = new Array(n).fill(Infinity), max = new Array(n).fill(-Infinity);
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < n; k++) {
        const x = values[i * n + k], o = i * stride + k * size;
        if (x < min[k]) min[k] = x;
        if (x > max[k]) max[k] = x;
        switch (componentType) {
          case BYTE: dv.setInt8(o, x); break;
          case UBYTE: dv.setUint8(o, x); break;
          case SHORT: dv.setInt16(o, x, true); break;
          case USHORT: dv.setUint16(o, x, true); break;
          default: dv.setFloat32(o, x, true);
        }
      }
    }
    // (a stride equal to the element size may be left out; it is written only where vertices are padded)
    const view = this.data(bytes, ARRAY_BUFFER, stride, count, stride !== n * size);
    const a: Json = { bufferView: view, byteOffset: 0, componentType, count, type: ['SCALAR', 'VEC2', 'VEC3', 'VEC4'][n - 1], min, max };
    if (normalized) a.normalized = true;
    this.accessors.push(a);
    return this.accessors.length - 1;
  }

  /** Normals as int8 normalised, 4 bytes a vertex. Compressed, they go through meshopt's octahedral filter
   * (8 bits), which stores two numbers a normal and gives back the same int8 layout when decoded. */
  normals(n: Float32Array, bits = 8): number {
    const count = n.length / 3;
    if (!this.compress) return this.attribute(quant(n, Int8Array, 127, -127, 127), 3, BYTE, true);
    // (T-1004: a component within 2^-20 of zero is written as +0. The octahedral fold turns on the signs of z and of
    // x and y (Cigolle et al., "A Survey of Efficient Representations for Independent Unit Vectors", JCGT 2014), so a
    // normal meant to lie on an axis plane, which one JavaScript engine's sin and cos leave at +1e-17 and another's at
    // -1e-17, came out as a different code in Node and in Chromium: the sea urchin's bark, one byte of the tide pool)
    const src = new Float32Array(count * 4), z = (v: number) => (Math.abs(v) < 9.5367431640625e-7 ? 0 : v);
    for (let i = 0; i < count; i++) { src[i * 4] = z(n[i * 3]); src[i * 4 + 1] = z(n[i * 3 + 1]); src[i * 4 + 2] = z(n[i * 3 + 2]); }
    const filtered = MeshoptEncoder.encodeFilterOct(src, count, 4, bits);
    // (no min and max: they are optional on normals, and only the decoder knows the exact values it rebuilds)
    const view = this.data(filtered, ARRAY_BUFFER, 4, count, true, 'OCTAHEDRAL');
    this.accessors.push({ bufferView: view, byteOffset: 0, componentType: BYTE, normalized: true, count, type: 'VEC3' });
    return this.accessors.length - 1;
  }

  indices(indices: Uint32Array, vertexCount: number): number {
    const short = vertexCount < 65535; // (65535 is the primitive-restart value in some APIs: kept clear of)
    const data = short ? Uint16Array.from(indices) : indices.slice();
    let min = Infinity, max = -Infinity;
    for (const i of indices) { if (i < min) min = i; if (i > max) max = i; }
    const view = this.data(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), ELEMENT_ARRAY_BUFFER, short ? 2 : 4, indices.length, false);
    this.accessors.push({ bufferView: view, byteOffset: 0, componentType: short ? USHORT : UINT, count: indices.length, type: 'SCALAR', min: [indices.length ? min : 0], max: [indices.length ? max : 0] });
    return this.accessors.length - 1;
  }

  bin(): Uint8Array {
    const pad = (4 - (this.length % 4)) % 4, out = new Uint8Array(this.length + pad);
    let p = 0;
    for (const c of this.chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}

// Positions: 14 bits a component over the plant's box (int16, not normalised; the node's scale turns them back
// into metres). 0.7 mm steps on a 12 m tree, and smaller numbers compress better than the full 16 bits.
export const POSITION_STEPS = 8191;
// Leaves, blades and petals: thin cards whose exact place to a millimetre does not show, at 12 bits (3 mm steps on
// a 12 m tree, under 0.3 mm on a 1 m fern). Two bits fewer a component is a fifth of their position bytes.
export const CARD_STEPS = 2047;
// (and their normals through the octahedral filter at 7 bits, about 1.5° at worst: they are bent toward the crown's
// outside for soft shading anyway; bark keeps 8)
const CARD_NORMAL_BITS = 7;
// Texture coordinates on a grid (see primitive): leaf cards whose corners all lie on sixteenths of the atlas (the
// cells are quarters; single leaves put their midrib at a cell's middle, cluster cards their creases at a quarter
// of a cell in), any other leaf coordinates (1/252: two texels of a 512 atlas, and still a multiple of 4 so the
// cells' edges are exact), and bark (1/256 of a tile: a texel of the 256 px long tile).
export const UV_CARDS = LEAF_ATLAS_GRID * 4, UV_LEAF = 252, UV_BARK = 256;

const quant = <T extends Int8Array | Int16Array | Uint8Array | Uint16Array>(src: Float32Array, make: new (n: number) => T, scale: number, lo: number, hi: number, map?: (v: number, i: number) => number) => {
  const out = new make(src.length);
  for (let i = 0; i < src.length; i++) {
    const v = map ? map(src[i], i) : src[i];
    out[i] = Math.max(lo, Math.min(hi, Math.round(v * scale)));
  }
  return out;
};

/** The quantisation box for a level: centre and half-size (uniform, so normals stay unchanged). */
export function quantBox(g: PlantGeometry): { offset: [number, number, number]; scale: number } {
  const { min, max } = g.bounds;
  const offset: [number, number, number] = [0, 1, 2].map((k) => (min[k] + max[k]) / 2) as [number, number, number];
  const scale = Math.max(1e-6, ...[0, 1, 2].map((k) => (max[k] - min[k]) / 2));
  return { offset, scale };
}

/** A normal map shrunk by `k` (k×k box average of the unpacked normals, renormalised) with its alpha dropped. Normal
 * maps go at a quarter of the leaf atlas's size and half the bark tile's: their relief is broad, and the colour
 * keeps the fine detail. */
function shrinkNormal(rgba: Uint8Array, width: number, height: number, k: number): Uint8Array {
  const w = width / k, h = height / k, out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = [0, 0, 0];
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const o = ((y * k + dy) * width + x * k + dx) * 4;
      for (let c = 0; c < 3; c++) n[c] += rgba[o + c] / 127.5 - 1;
    }
    const l = Math.hypot(n[0], n[1], n[2]) || 1, o = (y * w + x) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = Math.max(0, Math.min(255, Math.round((n[c] / l + 1) * 127.5)));
  }
  return out;
}

/** Writes one part's attributes and indices; returns the primitive's JSON. */
export function primitive(w: Writer, m: MeshData, part: string, o: Required<Omit<ExportOptions, 'seed' | 'lods' | 'compress' | 'cluster' | 'palette' | 'impostor' | 'barkPack' | 'leafPack' | 'colours' | 'engine' | 'grain'>>, box: ReturnType<typeof quantBox> | null, steps: number, uvTransform: [number, number], uvUnits: number | null, material: number, colour: Float32Array | null, texcoord: boolean): Json {
  const q = o.quantize, attributes: Json = {};
  const vertexCount = m.positions.length / 3;
  attributes.POSITION = box
    ? w.attribute(quant(m.positions, Int16Array, steps, -steps, steps, (v, i) => (v - box.offset[i % 3]) / box.scale), 3, SHORT, false)
    : w.attribute(m.positions, 3, FLOAT, false);
  attributes.NORMAL = q ? w.normals(m.normals, part === 'bark' ? 8 : CARD_NORMAL_BITS) : w.attribute(m.normals, 3, FLOAT, false);
  // (bark: the tile's repeat baked in, as the studio's material sets it: twice round, once every 2 × barkScale along)
  let uv = m.uvs;
  if (texcoord) {
  if (uvTransform[0] !== 1 || uvTransform[1] !== 1) uv = uv.map((v, i) => v * uvTransform[i % 2]);
  // (on a grid: whole numbers of 1/units, uint8 where they fit, the 1/units given back by KHR_texture_transform:
  // leaf cards' sixteenths as 0..16, other leaf coordinates in steps of 1/252 of the atlas, bark in 1/256 of a tile)
  if (q && uvUnits) {
    let most = 0;
    const whole = Uint16Array.from(uv, (v) => { const k = Math.round(v * uvUnits); if (k > most) most = k; return k; });
    attributes.TEXCOORD_0 = most <= 255 ? w.attribute(Uint8Array.from(whole), 2, UBYTE, false) : w.attribute(whole, 2, USHORT, false);
  } else {
    const inUnit = uv.every((v) => v >= 0 && v <= 1);
    attributes.TEXCOORD_0 = q && inUnit ? w.attribute(quant(uv, Uint16Array, 65535, 0, 65535), 2, USHORT, true) : w.attribute(uv, 2, FLOAT, false);
  }
  }
  // (the baked colour, linear RGB: 8 bits a channel, padded to 4 bytes a vertex)
  if (colour) attributes.COLOR_0 = q ? w.attribute(quant(colour, Uint8Array, 255, 0, 255), 3, UBYTE, true) : w.attribute(colour, 3, FLOAT, false);
  // (petals: a second set of coordinates into a 2×1 picture, petal colour left and centre colour right, by tint)
  if (part === 'petals' && m.tint && o.textures && !colour && texcoord) {
    const ramp = new Float32Array(vertexCount * 2);
    for (let i = 0; i < vertexCount; i++) { ramp[i * 2] = 0.25 + 0.5 * clamp01(m.tint[i]); ramp[i * 2 + 1] = 0.5; }
    attributes.TEXCOORD_1 = q ? w.attribute(quant(ramp, Uint16Array, 65535, 0, 65535), 2, USHORT, true) : w.attribute(ramp, 2, FLOAT, false);
  }
  if (o.wind === 'TEXCOORD_2') {
    // (T-921: the wind as two pairs, x, y in TEXCOORD_2 and z, w in TEXCOORD_3, which Godot 4 joins into CUSTOM0; glTF
    // wants texture coordinate sets numbered from 0 without gaps, so a missing TEXCOORD_0 or _1 points at an accessor
    // already written, costing no bytes: the part's own coordinates, or, untextured, the wind pair itself)
    const half = (c: number) => { const v = new Float32Array(vertexCount * 2); for (let i = 0; i < vertexCount; i++) { v[i * 2] = clamp01(m.wind[i * 4 + c]); v[i * 2 + 1] = clamp01(m.wind[i * 4 + c + 1]); } return v; };
    const pair = (c: number) => (q ? w.attribute(quant(half(c), Uint8Array, 255, 0, 255), 2, UBYTE, true) : w.attribute(half(c), 2, FLOAT, false));
    attributes.TEXCOORD_2 = pair(0);
    attributes.TEXCOORD_3 = pair(2);
    attributes.TEXCOORD_0 ??= attributes.TEXCOORD_2;
    attributes.TEXCOORD_1 ??= attributes.TEXCOORD_0;
  } else if (o.wind !== 'none') {
    attributes[o.wind] = q ? w.attribute(quant(m.wind, Uint8Array, 255, 0, 255, clamp01), 4, UBYTE, true) : w.attribute(m.wind.map(clamp01), 4, FLOAT, false);
  }
  // (a season other than summer: leaves' tints carry its colour code above 1 (core's leafSeason); it goes out as
  // _SEASON, autumn turn, browning and spring freshness 0..1 each, and _TINT keeps the per-leaf random alone)
  const tint = m.tint?.map((t) => t % 1);
  if (m.tint && part !== 'petals' && !colour && m.tint.some((t) => t >= 1)) {
    const sea = new Float32Array(vertexCount * 3);
    m.tint.forEach((t, i) => { const k = Math.floor(t); for (let c = 0; c < 3; c++) sea[i * 3 + c] = (Math.floor(k / 32 ** c) % 32) / 31; });
    attributes._SEASON = q ? w.attribute(quant(sea, Uint8Array, 255, 0, 255, clamp01), 3, UBYTE, true) : w.attribute(sea, 3, FLOAT, false);
  }
  if (o.extraAttributes) {
    const scalar = (a: Float32Array) => (q ? w.attribute(quant(a, Uint8Array, 255, 0, 255, clamp01), 1, UBYTE, true) : w.attribute(a.map(clamp01), 1, FLOAT, false));
    attributes._OCCLUSION = scalar(m.occlusion);
    if (tint) attributes._TINT = scalar(part === 'petals' ? m.tint! : tint);
  }
  return { attributes, indices: w.indices(m.indices, vertexCount), material, mode: 4 };
}

/** The part with its vertices in the order the GPU's vertex cache and meshopt's codec like best (Forsyth-style
 * cache optimisation, then vertices in first-use order: Kapoulkine, meshoptimizer). Same triangles, same data. */
export function reorderForCompression(m: MeshData): MeshData {
  const indices = m.indices.slice();
  const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, false);
  const move = (a: Float32Array, n: number) => {
    const out = new Float32Array(unique * n);
    for (let i = 0; i < remap.length; i++) {
      const j = remap[i];
      if (j === 0xffffffff) continue;
      for (let k = 0; k < n; k++) out[j * n + k] = a[i * n + k];
    }
    return out;
  };
  const r: MeshData = { positions: move(m.positions, 3), normals: move(m.normals, 3), uvs: move(m.uvs, 2), wind: move(m.wind, 4), occlusion: move(m.occlusion, 1), indices };
  if (m.tint) r.tint = move(m.tint, 1);
  return r;
}

/** Makes the leaf pictures cheaper to store without changing what is drawn: texels the leaf does not cover (alpha
 * 0) take the cell's mean leaf colour instead of painted noise, so filtering still never pulls in a dark fringe,
 * and the normal map there is flat. PNG then has long runs to compress. */
function flattenUncovered(colour: Uint8Array, normal: Uint8Array, size: number, grid: number) {
  const C = size / grid;
  for (let cy = 0; cy < grid; cy++) for (let cx = 0; cx < grid; cx++) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const o = ((cy * C + y) * size + cx * C + x) * 4;
      if (colour[o + 3] >= 128) { sum[0] += colour[o]; sum[1] += colour[o + 1]; sum[2] += colour[o + 2]; n++; }
    }
    if (!n) continue;
    const mean = sum.map((v) => Math.round(v / n));
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const o = ((cy * C + y) * size + cx * C + x) * 4;
      if (colour[o + 3] !== 0) continue;
      colour[o] = mean[0]; colour[o + 1] = mean[1]; colour[o + 2] = mean[2];
      normal[o] = 128; normal[o + 1] = 128; normal[o + 2] = 255;
    }
  }
}

/** Which material a part takes, as in @foliage/three's createPlant: bark its own, petals their own, every other
 * part (leaves, grass blades, anything newer) the leaf material on the leaf atlas. */
export const materialKind = (part: string) => (part === 'bark' ? 'bark' : part === 'petals' ? 'petals' : 'leaf');

/** The material a part wears in the file, by what the studio draws it with: 'bark' (the bark tile), 'leaf' (the leaf
 * atlas), and, untextured with their colour baked into COLOR_0, 'skin' (cacti, bamboo), 'solid' (stone, bare wood,
 * mushrooms), 'blade' (grass blades) and 'petals'. Without baked colours, blades keep the leaf material. */
export function materialOf(recipe: Recipe, part: string, m: MeshData, colours: boolean): string {
  const k: BakeKind = bakeKind(recipe, part, m);
  if (k === 'skin' || k === 'solid') return k;
  if (k === 'blade') return colours ? 'blade' : 'leaf';
  return materialKind(part);
}
export const TEXTURED = new Set(['bark', 'leaf']);

/** Grows the recipe at each level of detail and writes them all into one GLB. */
/** T-960: a papery bark tile's cells round (paintBark's `round`): half the trunk's, as the studio lays them round it
 * (glsl/bark.ts: a whole number of cells, 2π r / barkScale, round each stem), since the tile goes twice round. Other
 * kinds' tiles ignore it. */
function papeRound(recipe: Recipe) {
  const r = (recipe.structure as { trunkRadius?: number }).trunkRadius ?? 0.3, cs = recipe.surface.barkScale || 0.4;
  return Math.max(1, Math.round(Math.max(1, Math.round((2 * Math.PI * r) / cs)) / 2));
}

/** A single-level export asked for without its detail (no `lods`) is fitted to the size budget of PLAN.md (650 KB on
 * disk, 450 KB gzipped; FIT_KB a little under both): grown at full detail and, if the file is larger (a densely
 * branched tree, structure.branchDensity), grown again 0.05 lower in detail until it fits, the finest twigs going
 * first. The gzipped size is measured with the platform's CompressionStream where there is one (browsers, Node 18+),
 * else estimated as 0.85 of the size on disk. */
export const FIT_KB = { disk: 640, gzip: 445 };

async function gzipKB(b: Uint8Array): Promise<number> {
  if (typeof CompressionStream === 'undefined') return (b.length * 0.85) / 1024;
  const r = new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('gzip')).getReader();
  let n = 0;
  for (let c = await r.read(); !c.done; c = await r.read()) n += c.value.length;
  return n / 1024;
}

/** T-990: `grown`, a geometry already grown from this recipe (a scene's seed variant, a dressing's curled patch), is
 * written as the one level in place of growing it again (scene.ts); leave it out for a plant's own file. */
export async function exportPlant(input: Recipe, given: ExportOptions & { grown?: PlantGeometry } = {}): Promise<ExportResult> {
  const options = withEngine(given);
  if (options.lods?.length) return exportAt(input, options);
  let r = await exportAt(input, options);
  const fits = async (g: Uint8Array) => g.length / 1024 <= FIT_KB.disk && (g.length / 1024 <= FIT_KB.gzip || (await gzipKB(g)) <= FIT_KB.gzip);
  // (T-931: a snowy plant sheds what its snow adds before its detail: the whitened atlas at a quarter of the leaf
  // atlas's size; snow.ts. Dropping the leaf snow instead was tried and left a conifer's crown bare for under 5 KB)
  const snowy = snowAmount(normalise(input)) > 0;
  for (let lean = 1; snowy && lean <= 1 && !(await fits(r.glb)); lean++) r = await exportAt(input, options, lean);
  for (let d = 0.95; d > 0.25 && !(await fits(r.glb)); d -= 0.05) {
    r = await exportAt(input, { ...options, lods: [Math.round(d * 20) / 20] });
    for (let lean = 1; snowy && lean <= 1 && !(await fits(r.glb)); lean++) r = await exportAt(input, { ...options, lods: [Math.round(d * 20) / 20] }, lean);
  }
  return r;
}

/** `lean` (T-931, snowy plants only): 0 the whitened leaf atlas at half the leaf atlas's size, 1 at a quarter. */
async function exportAt(input: Recipe, options: ExportOptions & { grown?: PlantGeometry } = {}, lean = 0): Promise<ExportResult> {
  const recipe = normalise(input);
  if (options.seed !== undefined) recipe.seed = Math.trunc(Math.abs(options.seed)) % 4294967296;
  const o = {
    textures: options.textures ?? true, textureSize: options.textureSize ?? 512, quantize: options.quantize ?? true,
    extraAttributes: options.extraAttributes ?? false, wind: options.wind ?? '_WIND',
  } as const;
  const colours = (options.colours ?? true) && o.wind !== 'COLOR_0';
  // (T-1011: a rock's fine grain, a detail picture over the baked colour; grain.ts)
  const grain = (options.grain ?? true) && o.textures && colours && recipe.kind === 'rock';
  const compress = o.quantize && (options.compress ?? 'meshopt') === 'meshopt';
  if (compress) await MeshoptEncoder.ready;
  const lods = (options.lods?.length ? options.lods : [1]).map((d) => clamp01(d));
  const id = recipe.id;
  // (trees and bushes at least EXPORT_CLUSTER of cluster cards, unless asked otherwise)
  const fo0 = recipe.foliage;
  const cluster = clamp01(options.cluster ?? Math.max(fo0.cluster ?? 0, EXPORT_CLUSTER));
  const grown = recipe.kind === 'tree' || recipe.kind === 'bush' ? { ...recipe, foliage: { ...fo0, cluster } } as Recipe : recipe;
  const geometries = options.grown ? [options.grown] : lods.map((detail) => grow({ ...grown, detail }));
  const partsUsed = new Set<string>();
  for (const g of geometries) for (const p of PART_NAMES) if (g.parts[p]) partsUsed.add(p);
  // (any part a newer generator adds, in a stable order: the known ones first)
  for (const g of geometries) for (const p of Object.keys(g.parts).sort()) if ((g.parts as Record<string, MeshData | undefined>)[p]) partsUsed.add(p);
  // (each part's material, decided on the most detailed level's mesh, the same for every level)
  const partMaterial = new Map<string, string>();
  for (const p of partsUsed) {
    const m = geometries.map((g) => (g.parts as Record<string, MeshData | undefined>)[p]).find((x) => x)!;
    partMaterial.set(p, materialOf(recipe, p, m, colours));
  }
  // (leaves that turn with the season: their colours travel in COLOR_0 over an atlas painted grey, NEUTRAL_LEAF)
  const season = colours && geometries.some((g) => Object.entries(g.parts).some(([p, m]) => m && partMaterial.get(p) === 'leaf' && hasSeason(m)));
  const atlasGrey = season ? (o.textures ? linear(NEUTRAL_LEAF, NEUTRAL_LEAF)[0] : 1) : null;
  // (T-960: leaves on a scanned pack wear the studio's pack tint in COLOR_0, and a season's colours over the pack are
  // taken over the leaf's own colour, which the tinted pack holds on average, not over the grey season atlas)
  const leafPackOn = o.textures && options.leafPack ? options.leafPack : null;
  const packTint = leafPackOn ? await leafPackTint(leafPackOn.color, recipe.surface.leaf) : null;
  const leafAtlas = packTint && atlasGrey !== null ? linear(recipe.surface.leaf, '#4f7a32') : atlasGrey;

  const w = new Writer();
  w.compress = compress;
  const images: Json[] = [], textures: Json[] = [], samplers: Json[] = [], materials: Json[] = [];
  const sampler = (wrap: number) => {
    const s = { magFilter: LINEAR, minFilter: LINEAR_MIPMAP_LINEAR, wrapS: wrap, wrapT: wrap };
    const i = samplers.findIndex((x) => JSON.stringify(x) === JSON.stringify(s));
    if (i >= 0) return i;
    samplers.push(s);
    return samplers.length - 1;
  };
  const texture = async (name: string, data: Uint8Array, width: number, height: number, channels: 1 | 3 | 4, wrap: number, indexed = false) => {
    let png: Uint8Array;
    if (indexed) { const q = quantizeRGBA(channels === 4 ? data : rgbToRgba(data as Uint8Array)); png = await encodeIndexedPNG(q.indices, q.palette, width, height); }
    else png = await encodePNG(data, width, height, channels);
    images.push({ name, mimeType: 'image/png', bufferView: w.view(png) });
    textures.push({ sampler: sampler(wrap), source: images.length - 1 });
    return textures.length - 1;
  };
  // (an image already encoded, as a scanned bark pack's JPEGs)
  const encoded = (name: string, bytes: Uint8Array, wrap = REPEAT) => {
    images.push({ name, mimeType: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg', bufferView: w.view(bytes) });
    textures.push({ sampler: sampler(wrap), source: images.length - 1 });
    return textures.length - 1;
  };

  // (bark coordinates with the tile's repeat baked in, as the studio's material sets it: twice round, once every
  // 2 × barkScale along; quantised, in 1/256 of a tile, fewer steps if the longest branch would not fit uint16)
  const s0 = recipe.surface;
  const uvBark: [number, number] = [2, 1 / (2 * (s0.barkScale || 0.4))];
  let barkUnits: number | null = null;
  if (o.textures && o.quantize) {
    let most = 1e-6, negative = false;
    for (const g of geometries) {
      const uv = g.parts.bark?.uvs;
      if (uv) for (let i = 0; i < uv.length; i++) { const v = uv[i] * uvBark[i % 2]; if (v < 0) negative = true; if (v > most) most = v; }
    }
    if (!negative) barkUnits = Math.min(UV_BARK, 2 ** Math.floor(Math.log2(65535 / most)));
  }

  // (the leaf material's coordinates: sixteenths when every part that uses it has only sixteenths, as cards do;
  // otherwise 1/252 steps when all lie in 0..1)
  const leafParts = (g: PlantGeometry) => Object.entries(g.parts).filter(([p, m]) => m && partMaterial.get(p) === 'leaf').map(([, m]) => m as MeshData);
  const leafUVs = (test: (v: number) => boolean) => geometries.every((g) => leafParts(g).every((m) => m.uvs.every(test)));
  const leafUnits = !(o.textures && o.quantize) ? null
    : leafUVs((v) => v >= 0 && v <= 1 && Math.abs(v * UV_CARDS - Math.round(v * UV_CARDS)) < 1e-5) ? UV_CARDS
    : leafUVs((v) => v >= 0 && v <= 1) ? UV_LEAF : null;

  // Materials, one per kind used, in a fixed order.
  const s = recipe.surface as Recipe['surface'] & { petal?: string; centre?: string };
  const materialIndex = new Map<string, number>();
  const kinds = ['bark', 'skin', 'solid', 'leaf', 'blade', 'petals'].filter((k) => [...partsUsed].some((p) => partMaterial.get(p) === k));
  // (a scanned bark pack is tiled by KHR_texture_transform even when the coordinates are not quantised: noted so the
  // extension is declared in extensionsUsed, which glTF 2.0 requires of every extension used)
  let packTransform = false;
  // (T-931: a snowy plant's leaf atlas alpha, kept for the whitened copy the leaf snow wears; snow.ts)
  const snow = snowAmount(recipe);
  let leafAlpha: { alpha: Uint8Array; width: number; height: number } | null = null;
  for (const kind of kinds) {
    const m: Json = { name: `${id}_${kind}` };
    if (kind === 'bark') {
      const pbr: Json = { baseColorFactor: o.textures ? [1, 1, 1, 1] : linearFactor(s.bark, '#5b4636'), metallicFactor: 0, roughnessFactor: 0.9 };
      const pk = o.textures ? options.barkPack : null;
      if (pk) {
        // (the scan's tile: twice round, as the coordinates are baked, and its own length along, KHR_texture_transform
        // scaling the baked coordinates (2 × barkScale a unit along) to it; tinted toward the recipe's colour)
        const u = barkUnits ?? 1, tile = packTile(pk.type, s.barkScale || 0.4, s.bark);
        const t = { extensions: { KHR_texture_transform: { scale: [1 / u, (2 * (s.barkScale || 0.4)) / (tile.metres * u)] } } };
        packTransform = true;
        pbr.baseColorFactor = [...tile.factor, 1];
        pbr.baseColorTexture = { index: encoded(`${id}_bark_colour`, pk.color), ...t };
        const orm = encoded(`${id}_bark_orm`, pk.orm);
        pbr.metallicRoughnessTexture = { index: orm, ...t };
        pbr.roughnessFactor = 1;
        m.normalTexture = { index: encoded(`${id}_bark_normal`, pk.normal), ...t };
        m.occlusionTexture = { index: orm, ...t };
      } else if (o.textures) {
        const b = paintBark({ size: Math.max(16, o.textureSize >> 2), seed: recipe.seed, colour: s.bark, deep: s.barkDeep, accent: s.barkAccent, rough: s.barkRough ?? 0.6, type: s.barkType, lichen: s.lichen, ...(recipe.kind === 'log' ? { log: s.barkScale || 0.4 } : { round: papeRound(recipe) }) });
        const t = barkUnits ? { extensions: { KHR_texture_transform: { scale: [1 / barkUnits, 1 / barkUnits] } } } : {};
        pbr.baseColorTexture = { index: await texture(`${id}_bark_colour`, rgbaToRgb(b.colour), b.width, b.height, 3, REPEAT), ...t };
        const rough = s.barkRough ?? 0.6;
        m.normalTexture = { index: await texture(`${id}_bark_normal`, shrinkNormal(b.normal, b.width, b.height, 2), b.width >> 1, b.height >> 1, 3, REPEAT), scale: Math.round((0.6 + 0.8 * rough) * 1000) / 1000, ...t };
      }
      m.pbrMetallicRoughness = pbr;
    } else if (kind === 'skin' || kind === 'solid') {
      // (no picture: the colour is all in COLOR_0; without it, the surface's main colour)
      const plain = kind === 'skin' ? linearFactor(s.bark, '#4f7a32') : recipe.kind === 'rock' ? linearFactor((s as unknown as Json).rock as string, '#77736b') : recipe.kind === 'fungus' ? linearFactor((s as unknown as Json).cap as string, '#7a4a2a') : linearFactor((s as unknown as Json).wood as string, '#c9a676');
      m.pbrMetallicRoughness = { baseColorFactor: colours ? [1, 1, 1, 1] : plain, metallicFactor: 0, roughnessFactor: kind === 'skin' ? (recipe.kind === 'bamboo' ? 0.5 : 0.6) : 0.9 };
      if (grain && kind === 'solid') {
        const g = grainPicture();
        (m.pbrMetallicRoughness as Json).baseColorTexture = { index: await texture('stone_grain', g.grey, g.size, g.size, 1, REPEAT), ...(o.quantize ? { extensions: { KHR_texture_transform: { scale: [1 / GRAIN_UNITS, 1 / GRAIN_UNITS] } } } : {}) };
      }
      // (stone is closed; open wood ends, hollows and gill blades are seen from both sides)
      if (!(kind === 'solid' && recipe.kind === 'rock')) m.doubleSided = true;
    } else if (kind === 'blade') {
      m.pbrMetallicRoughness = { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.78 };
      m.doubleSided = true;
    } else if (kind === 'leaf') {
      const pbr: Json = { baseColorFactor: o.textures || season ? [1, 1, 1, 1] : linearFactor(s.leaf, '#4f7a32'), metallicFactor: 0, roughnessFactor: Math.round((0.95 - 0.65 * (recipe.foliage?.gloss ?? 0.45) ** 1.5) * 1000) / 1000 }; // (as @foliage/three's leafGloss)
      const lp = o.textures ? options.leafPack : null;
      if (lp) {
        const t = leafUnits ? { extensions: { KHR_texture_transform: { scale: [1 / leafUnits, 1 / leafUnits] } } } : {};
        pbr.baseColorTexture = { index: encoded(`${id}_leaf_colour`, lp.color, CLAMP), ...t };
        m.normalTexture = { index: encoded(`${id}_leaf_normal`, lp.normal, CLAMP), ...t };
        if (snow > 0) leafAlpha = await packAlpha(lp.color);
        m.alphaMode = 'MASK';
        m.alphaCutoff = 0.5;
      } else if (o.textures) {
        // (the studio's own atlas, its blossom cells too: T-952, the owner approved the byte change for flowering plants)
        const a = paintLeafAtlas({ ...leafAtlasOptions(recipe, o.textureSize), ...(season ? { colour: NEUTRAL_LEAF } : {}) });
        flattenUncovered(a.colour, a.normal, a.size, LEAF_ATLAS_GRID);
        if (snow > 0) leafAlpha = { alpha: alphaOf(a.colour), width: a.size, height: a.size };
        const t = leafUnits ? { extensions: { KHR_texture_transform: { scale: [1 / leafUnits, 1 / leafUnits] } } } : {};
        pbr.baseColorTexture = { index: await texture(`${id}_leaf_colour`, a.colour, a.size, a.size, 4, CLAMP, options.palette ?? true), ...t };
        m.normalTexture = { index: await texture(`${id}_leaf_normal`, shrinkNormal(a.normal, a.size, a.size, 4), a.size >> 2, a.size >> 2, 3, CLAMP), ...t };
        m.alphaMode = 'MASK';
        m.alphaCutoff = 0.5;
      }
      m.doubleSided = true;
      m.pbrMetallicRoughness = pbr;
    } else {
      const pbr: Json = { baseColorFactor: o.textures || colours ? [1, 1, 1, 1] : linearFactor(s.petal, '#f4f1ea'), metallicFactor: 0, roughnessFactor: 0.8 };
      if (o.textures && !colours) {
        const hex = (h: string | undefined, f: string) => { const v = parseInt((h && /^#[0-9a-f]{6}$/i.test(h) ? h : f).slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
        const ramp = new Uint8Array([...hex(s.petal, '#f4f1ea'), ...hex(s.centre, '#e8b521')]);
        pbr.baseColorTexture = { index: await texture(`${id}_petal_colours`, ramp, 2, 1, 3, CLAMP), texCoord: 1 };
      }
      m.doubleSided = true;
      m.pbrMetallicRoughness = pbr;
    }
    materials.push(m);
    materialIndex.set(kind, materials.length - 1);
  }

  // (T-921: a glowing mushroom's glowing triangles take a copy of the solid material that emits glowColour, made
  // when first needed; glow.ts. Strength above 1 goes in KHR_materials_emissive_strength, emissiveFactor being 0..1)
  const glow = glowAmount(recipe);
  let glowMaterial = -1, emissiveStrength = false;
  const glowMaterialIndex = () => {
    if (glowMaterial >= 0) return glowMaterial;
    const k = glowStrength(glow), c = linearFactor((s as unknown as Json).glowColour as string, '#7dffb0').slice(0, 3);
    const g: Json = { ...materials[materialIndex.get('solid')!], name: `${id}_glow`, emissiveFactor: k >= 1 ? c : c.map((x) => Math.round(x * k * 1e4) / 1e4) };
    if (k > 1) { g.extensions = { KHR_materials_emissive_strength: { emissiveStrength: k } }; emissiveStrength = true; }
    materials.push(g);
    glowMaterial = materials.length - 1;
    return glowMaterial;
  };

  // (T-931: a snowy plant's snow materials, one per material kind its snow lies on, after the others; snow.ts. Bark:
  // white, matt, untextured, the bark's normal map kept. Leaves: the whitened atlas, cut as the leaf material is, its
  // normal map kept; untextured, a plain white card. Blades and petals: white, matt, two-sided. Untextured (the far
  // level, held to 60 KB) the bark alone: leaf cards there have no outline to cut a snow card by, and their split
  // took a pine's far level over its 60 KB)
  const snowMaterial = new Map<string, number>();
  for (const kind of snow > 0 ? kinds.filter((k) => k === 'bark' || (o.textures && (k === 'leaf' || k === 'blade' || k === 'petals'))) : []) {
    const base = materials[materialIndex.get(kind)!] as Json, pbr = base.pbrMetallicRoughness as Json;
    const sm: Json = { name: `${id}_snow_${kind}`, pbrMetallicRoughness: { baseColorFactor: [...SNOW_COLOUR, 1], metallicFactor: 0, roughnessFactor: SNOW_ROUGHNESS } };
    if (kind === 'leaf' && pbr.baseColorTexture) {
      if (!leafAlpha) continue; // (a pack picture whose alpha this cannot read: its leaves go without snow)
      const q = snowAtlas(leafAlpha.alpha, leafAlpha.width, leafAlpha.height, lean ? 4 : 2), t = (pbr.baseColorTexture as Json).extensions;
      images.push({ name: `${id}_snow_leaf_colour`, mimeType: 'image/png', bufferView: w.view(await encodeIndexedPNG(q.indices, q.palette, q.width, q.height)) });
      textures.push({ sampler: sampler(CLAMP), source: images.length - 1 });
      (sm.pbrMetallicRoughness as Json).baseColorTexture = { index: textures.length - 1, ...(t ? { extensions: t } : {}) };
      sm.alphaMode = base.alphaMode;
      sm.alphaCutoff = base.alphaCutoff;
    }
    if (base.normalTexture) sm.normalTexture = base.normalTexture;
    if (base.doubleSided) sm.doubleSided = true;
    materials.push(sm);
    snowMaterial.set(kind, materials.length - 1);
  }

  // Nodes and meshes, level by level.
  const nodes: Json[] = [{ name: id, children: [] as number[] }];
  const meshes: Json[] = [];
  const info: LodInfo[] = [];
  geometries.forEach((g, level) => {
    const name = `${id}_LOD${level}`;
    const box = o.quantize ? quantBox(g) : null;
    const lodNode: Json = { name, children: [] as number[] };
    let snowTriangles = 0;
    if (box) { const k = box.scale / POSITION_STEPS; lodNode.translation = box.offset; lodNode.scale = [k, k, k]; }
    nodes.push(lodNode);
    (nodes[0].children as number[]).push(nodes.length - 1);
    for (const part of partsUsed) {
      const grownPart = (g.parts as Record<string, MeshData | undefined>)[part];
      // (stone, wood and mushrooms: without what the studio's shader cuts away per pixel, the moss shell's gaps)
      const given = grownPart && colours && partMaterial.get(part) === 'solid' ? cutAway(recipe, grownPart) : grownPart;
      if (!given || !given.indices.length) continue;
      let m = compress ? reorderForCompression(given) : given;
      const kind = partMaterial.get(part)!;
      // (a snowy plant: which triangles are snow, snow.ts)
      const rule: SnowRule | null = snowMaterial.has(kind) ? snowRule(snow, kind, part) : null;
      // (T-936: a deciduous crown in winter has its leaves' snow scaled down, as the studio's leaf material does)
      let cover = rule ? splitSnow(m, rule, partSnow(recipe, rule, snow)) : null;
      // (cards at 12 bits; bark, stone, wood, mushrooms and cactus bodies at 14)
      const steps = box && (kind === 'leaf' || kind === 'blade' || (kind === 'petals' && materialKind(part) === 'petals')) ? CARD_STEPS : POSITION_STEPS;
      // (without textures, bark and leaves keep their recipe colour as the material's factor and go without COLOR_0,
      // unless the season's colours need it: the untextured file is the far level, kept within its 60 KB)
      const bk = bakeKind(recipe, part, m), needed = o.textures || (bk !== 'occlusion' && !(bk === 'leaf' && atlasGrey === null));
      let colour = colours && needed ? bakeColours(recipe, part, m, bakeKind(recipe, part, m), kind === 'leaf' ? leafAtlas : null, !o.textures, kind === 'leaf' ? packTint : null) : null;
      // (texture coordinates only where a picture is read: bark and leaves with textures, petals' ramp without colours)
      const grained = grain && kind === 'solid';
      if (grained) {
        // (T-1011: box-projected coordinates for the grain picture, its vertices copied where faces pick different
        // axes; the colour divided by what the picture multiplies it by, so the stone's mean albedo is unchanged)
        // (only the stone itself, tint code 10: moss, crystals and driftwood on a rock go without, grain.ts)
        // (and stone mostly under moss)
        const T = m.tint, mo = stoneMoss(recipe, m), g = grainMesh(m, colour, (v) => (!!T && Math.round(T[v] * 10) !== 10) || mo[v] > 0.5);
        m = g.mesh; colour = g.colour;
        if (rule) cover = splitSnow(m, rule, partSnow(recipe, rule, snow));
      }
      const texcoord = TEXTURED.has(kind) ? true : grained || (kind === 'petals' && !colours);
      const write = (mesh: MeshData, material: number) => primitive(w, mesh, part, o, box, steps, kind === 'bark' && o.textures ? uvBark : [1, 1], kind === 'bark' ? barkUnits : kind === 'leaf' ? leafUnits : grained && o.quantize ? GRAIN_UNITS : null, material, colour, texcoord);
      // (a glowing mushroom: its glowing triangles in a second primitive over the same vertices, with the emitting material)
      const split = glow > 0 && kind === 'solid' ? splitGlow(m.indices, glowWeights(recipe, m)) : null;
      let primitives: Json[];
      // (a snowy plant: its snowy triangles in a second primitive over the same vertices, with the snow material; it
      // leaves out a baked colour that is the surface's own hue (blades, petals, the season's leaves), which would tint
      // the snow, and keeps one that is only occlusion. snow.ts)
      if (cover && cover.snow.length) {
        const sm = snowMaterial.get(kind)!, plain = (p: Json) => { if (colour && (kind !== 'bark' && !(kind === 'leaf' && atlasGrey === null))) { const a = { ...(p.attributes as Json) }; delete a.COLOR_0; p.attributes = a; } return p; };
        if (!cover.rest.length) primitives = [plain(write(m, sm))];
        else {
          const first = write({ ...m, indices: cover.rest }, materialIndex.get(kind)!);
          primitives = [first, plain({ ...first, indices: w.indices(cover.snow, m.positions.length / 3), material: sm })];
        }
        snowTriangles += cover.snow.length / 3;
      } else if (!split || !split.glow.length) primitives = [write(m, materialIndex.get(kind)!)];
      else if (!split.rest.length) primitives = [write(m, glowMaterialIndex())];
      else {
        const first = write({ ...m, indices: split.rest }, materialIndex.get(kind)!);
        primitives = [first, { ...first, indices: w.indices(split.glow, m.positions.length / 3), material: glowMaterialIndex() }];
      }
      meshes.push({ name: `${name}_${part}`, primitives });
      const partNode: Json = { name: `${name}_${part}`, mesh: meshes.length - 1 };
      // (cards are stored coarser: this node scales their whole numbers back to the LOD node's)
      if (steps !== POSITION_STEPS) { const k = POSITION_STEPS / steps; partNode.scale = [k, k, k]; }
      nodes.push(partNode);
      (lodNode.children as number[]).push(nodes.length - 1);
    }
    info.push({ name, detail: lods[level], triangles: g.stats.triangles, vertices: g.stats.vertices, ...(snowTriangles ? { snowTriangles } : {}) });
  });
  // The impostor: one quad facing +z through the sphere's centre, 2 radii square, its material the colour atlas
  // (alpha masked), the normal atlas as a further texture named in extras, and the layout in extras.
  if (options.impostor) {
    const im = options.impostor;
    if (im === true) throw new Error(IMPOSTOR_NEEDS_BROWSER);
    // (PNG rows run from the top: the atlas is turned over, so glTF's v, from the top, is 1 - the bake's v)
    const flip = (d: Uint8Array) => { const o = new Uint8Array(d.length), row = im.size * 4; for (let y = 0; y < im.size; y++) o.set(d.subarray(y * row, y * row + row), (im.size - 1 - y) * row); return o; };
    const colourTex = await texture('impostor colour', flip(im.colour), im.size, im.size, 4, CLAMP, options.palette ?? true);
    // (the normal atlas as a palette too: a quarter of the bytes; a far quad's lighting does not show the steps)
    const normalTex = await texture('impostor normal', flip(im.normal), im.size, im.size, 4, CLAMP, options.palette ?? true);
    materials.push({ name: 'impostor', pbrMetallicRoughness: { baseColorTexture: { index: colourTex }, metallicFactor: 0, roughnessFactor: 0.8 }, alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true });
    const [cx, cy, cz] = im.centre, r = im.radius;
    const pos = new Float32Array([cx - r, cy - r, cz, cx + r, cy - r, cz, cx + r, cy + r, cz, cx - r, cy + r, cz]);
    const prim: Json = {
      attributes: {
        POSITION: w.attribute(pos, 3, FLOAT, false),
        NORMAL: w.attribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3, FLOAT, false),
        TEXCOORD_0: w.attribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2, FLOAT, false),
      },
      indices: w.indices(new Uint32Array([0, 1, 2, 0, 2, 3]), 4),
      material: materials.length - 1, mode: 4,
    };
    meshes.push({ name: `${id}_impostor`, primitives: [prim] });
    nodes.push({
      name: `${id}_impostor`, mesh: meshes.length - 1,
      extras: { foliageImpostor: {
        layout: 'hemi-octahedral', frames: im.frames, atlasSize: im.size, frameSize: im.cell,
        centre: im.centre, radius: r, colourTexture: colourTex, normalTexture: normalTex,
        normal: 'rg: the frame camera\'s view-space normal x, y * 0.5 + 0.5 (x right, y up; z toward the camera = sqrt(1 - x² - y²)); b: depth through the bounding sphere, 0 near; a: occlusion, leaves 0.5 + 0.5 * occ, bark 0.5 * occ',
        ...(im.rects?.length ? { frameRects: im.rects.map((v) => Math.round(v * 1e5) / 1e5), crop: 'frameRects: 4 numbers a frame (i + j * frames): the frame\'s texels cover centre ± half size (x, y) of its plane, in radii about centre' } : {}),
        frame: 'frame (i, j) covers u from i*frameSize/atlasSize, v (from the bottom) from j*frameSize/atlasSize; glTF v = 1 - v',
        reference: 'docs/EXPORT.md, Impostor',
      } },
    });
    (nodes[0].children as number[]).push(nodes.length - 1);
    info.push({ name: `${id}_impostor`, detail: 0, triangles: 2, vertices: 4 });
  }
  const lodNodes = nodes[0].children as number[];
  const extensionsUsed: string[] = [];
  if (o.quantize) extensionsUsed.push('KHR_mesh_quantization');
  if (compress) extensionsUsed.push('EXT_meshopt_compression');
  if (packTransform || (barkUnits && materialIndex.has('bark')) || (leafUnits && materialIndex.has('leaf')) || (grain && o.quantize && materialIndex.has('solid'))) extensionsUsed.push('KHR_texture_transform');
  if (emissiveStrength) extensionsUsed.push('KHR_materials_emissive_strength');
  if (lodNodes.length > 1) {
    extensionsUsed.push('MSFT_lod');
    const first = nodes[lodNodes[0]];
    first.extensions = { MSFT_lod: { ids: lodNodes.slice(1) } };
    // (the share of the screen's height below which each next level takes over: a hint, as MSFT_lod suggests)
    first.extras = { MSFT_screencoverage: lodNodes.map((_, i) => Math.round(0.5 ** (i + 1) * 1000) / 1000) };
  }
  nodes[0].extras = { foliage: { ...CONVENTION, windAttribute: o.wind === 'TEXCOORD_2' ? 'TEXCOORD_2 (r, g) and TEXCOORD_3 (b, a)' : o.wind, colour: colours ? CONVENTION_COLOUR : 'none', lods: info }, recipe: options.seed !== undefined ? { ...input, seed: recipe.seed } : input };

  const bin = w.bin();
  const gltf: Json = { asset: { version: '2.0', generator: GENERATOR } };
  if (extensionsUsed.length) gltf.extensionsUsed = extensionsUsed;
  if (o.quantize) gltf.extensionsRequired = compress ? ['KHR_mesh_quantization', 'EXT_meshopt_compression'] : ['KHR_mesh_quantization'];
  Object.assign(gltf, { scene: 0, scenes: [{ name: id, nodes: [0] }], nodes, meshes, materials });
  if (textures.length) Object.assign(gltf, { textures, images, samplers });
  Object.assign(gltf, { accessors: w.accessors, bufferViews: w.bufferViews, buffers: [{ byteLength: bin.length }, ...(compress ? [{ byteLength: w.fallbackLength, extensions: { EXT_meshopt_compression: { fallback: true } } }] : [])] });
  return { glb: glbContainer(gltf, bin), lods: info };
}

/** The GLB container: a 12-byte header, the JSON chunk padded with spaces, the BIN chunk padded with zeros. */
export function glbContainer(gltf: Json, bin: Uint8Array): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = Math.ceil(text.length / 4) * 4, binLength = Math.ceil(bin.length / 4) * 4;
  const total = 12 + 8 + jsonLength + (bin.length ? 8 + binLength : 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLength, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + jsonLength);
  if (bin.length) {
    const p = 20 + jsonLength;
    dv.setUint32(p, binLength, true);
    dv.setUint32(p + 4, 0x004e4942, true); // 'BIN'
    out.set(bin, p + 8);
  }
  return out;
}

/** The plant as one GLB: every level asked for in `lods`, textures embedded. */
export async function exportGLB(recipe: Recipe, options: ExportOptions = {}): Promise<Uint8Array> {
  return (await exportPlant(recipe, options)).glb;
}

/** One GLB per level of detail (default DEFAULT_LODS), for engines that load each level from its own file. */
export async function exportLODs(recipe: Recipe, options: ExportOptions = {}): Promise<{ name: string; detail: number; bytes: Uint8Array; triangles: number }[]> {
  const lods = options.lods?.length ? options.lods : [...DEFAULT_LODS];
  const id = normalise(recipe).id;
  const out = [];
  for (let i = 0; i < lods.length; i++) {
    const r = await exportPlant(recipe, { ...options, lods: [lods[i]] });
    out.push({ name: `${id}_LOD${i}.glb`, detail: lods[i], bytes: r.glb, triangles: r.lods[0].triangles });
  }
  return out;
}

/** Where a GLB's bytes go: each mesh attribute and index list (summed over the levels, as stored, so compressed when
 * meshopt is on), each picture, and the JSON. Largest first. For `foliage info`. */
export function sizeBreakdown(glb: Uint8Array): { name: string; bytes: number }[] {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength), jsonLength = dv.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)));
  const stored = (view: number) => { const v = gltf.bufferViews[view]; return v.extensions?.EXT_meshopt_compression?.byteLength ?? v.byteLength; };
  const sums = new Map<string, number>();
  const add = (name: string, n: number) => sums.set(name, (sums.get(name) ?? 0) + n);
  for (const mesh of gltf.meshes ?? []) {
    const part = String(mesh.name).split('_').pop();
    for (const p of mesh.primitives) {
      for (const [name, a] of Object.entries(p.attributes as Record<string, number>)) add(`${part} ${name}`, stored(gltf.accessors[a].bufferView));
      if (p.indices !== undefined) add(`${part} indices`, stored(gltf.accessors[p.indices].bufferView));
    }
  }
  for (const image of gltf.images ?? []) add(`picture ${image.name}`, stored(image.bufferView));
  add('JSON', jsonLength);
  return [...sums].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes);
}
