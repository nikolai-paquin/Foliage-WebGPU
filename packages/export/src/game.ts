// The game tier's forms as GLB (T-946): the near and far forms the studio's level switch shows (core's growGame with a
// bake plan, baked in the browser by @foliage/three/game's bakeGamePlant), written from plain data, so this module, like
// the rest of the exporter, needs no three.js and no DOM and runs in Node. glTF 2.0 (Khronos, "glTF 2.0 Specification",
// 2021), with the detailed writer's own helpers (glb.ts: Writer, primitive, glbContainer) and its conventions:
//   - one root node named after the plant, its extras holding the wind convention, the recipe and each level;
//   - one node a level, `<id>_LOD0`, `_LOD1`, ... most detailed first (the detailed plant, when asked for, is LOD0),
//     each with one node and one mesh a part (`_bark`, `_leaves`); MSFT_lod on LOD0 lists the others, with
//     MSFT_screencoverage hints in its extras; each level's switch distances, metres, in its own extras;
//   - the wind data where the options put it (`_WIND`, COLOR_0 or TEXCOORD_2/3, as the engine presets say), the baked
//     shade in COLOR_0 (left out when the wind takes COLOR_0, as on the detailed export), quantisation and meshopt
//     compression as the options say.
// T-950: the near level is by default the leaf form (core's growGameLeaf: the detailed plant thinned to a triangle
// budget, 12,000 for a tree), which is ordinary plant geometry drawn with the detailed leaf atlas; it is written the way
// the detailed writer writes a plant (writeLeafLevel below: the detailed file's own materials and pictures, the same
// coordinates grid, part nodes, baked colours and snow), so a file with the detailed level stores each picture once.
// The baked cards stay available for near (`near`, the cheaper form) and are the far level.
// What the game material does that a plain glTF material does not, and what travels for it, is in docs/EXPORT.md,
// "Game forms". In short: the baked cards are fixed quads (no turn to the eye), so the file draws them where the studio
// does; the wind is data; the backlight, the edge-on fade and the occlusion's light-by-light weights need a shader.
import { normalise, PART_NAMES, type MeshData, type PlantGeometry, type Recipe } from '@foliage/core';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { exportPlant, glbContainer, materialKind, materialOf, primitive, reorderForCompression, CARD_STEPS, CONVENTION, CONVENTION_COLOUR, GENERATOR, POSITION_STEPS, TEXTURED, UV_BARK, UV_CARDS, UV_LEAF, Writer, type ExportOptions, type LodInfo } from './glb';
import { bakeColours, bakeKind, cutAway, hasSeason, leafPackTint, linear, NEUTRAL_LEAF } from './colour';
import { liteBarkColours, liteLeafColours, liteTransmission } from './lite';
import { partSnow, snowAmount, snowRule, splitSnow } from './snow';
import { withEngine } from './engine';
import { crc32, deflate, encodeIndexedPNG, encodePNG, filterRows, quantizeRGBA, rgbaToRgb } from './png';

type Json = Record<string, unknown>;

/** One part of a game form as core's growGame gives it (GameMesh): the plain mesh, the baked shade (linear RGB, 3 a
 * vertex) and, on baked cards, each vertex's tangent (the card's right, w ±1). */
export interface GameMeshData extends MeshData { colour: Float32Array; tangent?: Float32Array }
/** A level's pictures, encoded (gamePictures makes them from a bake): the leaf atlas's colour (RGBA, sRGB, alpha the
 * cover), its normal (RGB, the card-frame normal), its occlusion (grey, read as glTF reads occlusion: R) and the bark. */
export interface GamePictures { colour?: Uint8Array; normal?: Uint8Array; occlusion?: Uint8Array; bark?: Uint8Array }
/** One game form: its two parts and its pictures. */
export interface GameForm { parts: { bark: GameMeshData; leaves: GameMeshData }; pictures?: GamePictures }
export interface GameExportInput {
  recipe: Recipe;
  /** T-950: the near level as the leaf form, the default near: core's growGameLeaf geometry (@foliage/core/game; the
   * detailed plant thinned to a budget, core's gameLeafBudget(recipe) in @foliage/core/game), written as the detailed plant is written. Give it
   * or `near`, not both. */
  leaf?: PlantGeometry;
  /** The game tier's bark picture (a PNG, as gamePictures makes `bark`) for the leaf form's bark when the option
   * `leafBark` is 'picture'; the far form's own is used when this is left out. */
  leafBarkPicture?: Uint8Array;
  /** The near level as the baked cluster cards (the cheaper near form). */
  near?: GameForm;
  /** The far level as the baked cluster cards (a bush's far; a tree's when "Far as cards" is asked for). */
  far?: GameForm;
  /** T-957: the far level as the leaf form, the tree's far (the owner's choice, T-955: "Yes, 2,000"): core's
   * growGameLeaf at the far budget with leaves enlarged up to 4× and cover aimed at 0.93, the generator's wood at its
   * lowest detail that fits. Written as the near leaf form is (writeLeafLevel), on the detailed file's own pictures.
   * Give it or `far`, not both. */
  farLeaf?: PlantGeometry;
  /** Put the detailed plant in as the first level (exportPlant's full-detail file, fitted to its budget as Export GLB's
   * default is). */
  detailed?: boolean;
}
export interface GameExportOptions extends Pick<ExportOptions, 'quantize' | 'compress' | 'wind' | 'engine' | 'colours' | 'textures' | 'barkPack' | 'leafPack' | 'seed'> {
  /** Metres at which detailed gives way to near and near to far (default GAME_DISTANCES by kind). */
  distances?: [number, number];
  /** T-950: the leaf form's bark: 'detailed' (default), the detailed plant's bark material and tiles, shared with the
   * detailed level; 'picture', the game tier's small bark picture, shared with the far level. */
  leafBark?: 'detailed' | 'picture';
  /** T-950: the leaf form's leaves: 'mirrored' (the default since T-952, the owner's choice), each leaf twice, once
   * each way round, sharing its vertices, in a one-sided material; 'two-sided', one face each in a double-sided
   * material, as the detailed file has them.
   * glTF lights a double-sided material's back face with its normal reversed (Khronos, glTF 2.0, 3.9.5), and the
   * leaves' normals lean out of the crown, so a leaf seen from its back is lit as if it faced into the crown, near
   * black under a sun; the runtime's leaf lights both faces by the outward normal. Mirrored does that in any engine,
   * for twice the leaf triangles (the vertices, and the pixels drawn, are the same: the face turned away is culled). */
  leafFaces?: 'two-sided' | 'mirrored';
  /** T-957: the far leaf form's leaves, as `leafFaces` for the near (default FAR_LEAF_FACES). */
  farFaces?: 'two-sided' | 'mirrored';
  /** T-957: the detailed level, in a file with a leaf near, is not fitted below the near's own faces (each leaf counted
   * once, as drawn): its detail is raised from the fitted one, 0.05 a step, until it has at least as many triangles
   * as the near draws. Default true; the Detailed export alone (exportPlant) is not affected. */
  detailedAboveNear?: boolean;
}
/** What a level is in the file: its node's name, which form, triangles and vertices, and its range in metres (to null:
 * any distance). */
export interface GameLodInfo extends LodInfo { form: 'detailed' | 'near' | 'far'; range: [number, number | null] }
export interface GameExportResult { glb: Uint8Array; lods: GameLodInfo[] }

/** Where the forms change over, metres, as the studio's level switch has them (levels.ts): detailed to near at 15 m,
 * near to far at 60 m, a bush's at 30 m. */
export const GAME_DISTANCES: Record<'tree' | 'bush', [number, number]> = { tree: [15, 60], bush: [15, 30] };
/** T-957: how the far leaf form's leaves are written by default (see GameExportOptions.leafFaces and docs/EXPORT.md,
 * "Game forms": chosen from round-trip pictures at 60, 100 and 200 m). */
export const FAR_LEAF_FACES: 'two-sided' | 'mirrored' = 'mirrored';
/** The vertical field of view the MSFT_screencoverage hints are worked out for (degrees). */
export const GAME_COVERAGE_FOV = 60;
/** The alpha test, as the game material's (packages/three/src/game.ts: alphaTest 0.5, raised only on cards seen edge-on). */
export const GAME_ALPHA_CUTOFF = 0.5;
/** glTF occlusion only darkens the indirect (sky and room) light, by 1 + strength · (occlusion − 1). The game material
 * darkens it by mix(0.5, 1, occ^1.5) (and its blue less than its red), so the picture holds occ^1.5 at strength 0.5. */
export const GAME_OCCLUSION_STRENGTH = 0.5;
/** KHR_materials_specular's factor on the leaves: the game material keeps half the sun's highlight (and 0.3 of the sky's). */
export const GAME_SPECULAR = 0.5;

const BYTE = 5120, FLOAT = 5126;
const LINEAR = 9729, LINEAR_MIPMAP_LINEAR = 9987, CLAMP = 33071, REPEAT = 10497;
const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** A greyscale PNG (colour type 0, 8 bits; W3C, "Portable Network Graphics (PNG) Specification", 2nd ed., 2003): the
 * occlusion picture, a third of the bytes of the same picture in RGB. Rows filtered as png.ts filters them. */
export async function encodeGreyPNG(grey: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  if (grey.length !== width * height) throw new Error(`encodeGreyPNG: expected ${width * height} bytes, got ${grey.length}`);
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 0;
  const chunks: [string, Uint8Array][] = [['IHDR', ihdr], ['IDAT', await deflate(filterRows(grey, width, height, 1))], ['IEND', new Uint8Array(0)]];
  const out = new Uint8Array(8 + chunks.reduce((s, [, d]) => s + 12 + d.length, 0)), o = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let p = 8;
  for (const [type, d] of chunks) {
    o.setUint32(p, d.length);
    for (let i = 0; i < 4; i++) out[p + 4 + i] = type.charCodeAt(i);
    out.set(d, p + 8);
    o.setUint32(p + 8 + d.length, crc32(out, p + 4, p + 8 + d.length));
    p += 12 + d.length;
  }
  return out;
}

/** A bake's pictures as the file stores them. `atlas` is bakeGamePlant's GameAtlas (or the same numbers): `colour`
 * RGBA8 sRGB with the cover in alpha (hand over the texture's level 0, `texture.mipmaps[0].data`, whose alpha is held
 * to the true cover as the runtime draws it), `normal` RGBA8 with the card-frame normal · 0.5 + 0.5 in RGB and the
 * detailed occlusion in A; both rows from v = 0. Repacked: the normal's RGB alone (glTF reads RGB), its A as a grey
 * picture of occ^1.5 (see GAME_OCCLUSION_STRENGTH). Rows are written in the order given: glTF's v runs down the
 * picture from its first row, as three.js reads a DataTexture's rows from v = 0, so the texture coordinates are kept
 * as they are (the pictures look upside down in a viewer). `bark` RGBA8 sRGB likewise. `palette` stores the colour as an
 * 8-bit palette PNG (median cut; smaller, banded). */
export async function gamePictures(atlas: { size: number; colour: Uint8Array; normal?: Uint8Array } | null, bark?: { width: number; height: number; data: Uint8Array } | null, options: { palette?: boolean } = {}): Promise<GamePictures> {
  const out: GamePictures = {};
  if (atlas) {
    const s = atlas.size;
    if (options.palette) { const q = quantizeRGBA(atlas.colour); out.colour = await encodeIndexedPNG(q.indices, q.palette, s, s); }
    else out.colour = await encodePNG(atlas.colour, s, s, 4);
    if (atlas.normal) {
      out.normal = await encodePNG(rgbaToRgb(atlas.normal), s, s, 3);
      const grey = new Uint8Array(s * s);
      for (let i = 0; i < grey.length; i++) grey[i] = Math.round(255 * (atlas.normal[i * 4 + 3] / 255) ** 1.5);
      out.occlusion = await encodeGreyPNG(grey, s, s);
    }
  }
  if (bark) out.bark = await encodePNG(rgbaToRgb(bark.data), bark.width, bark.height, 3);
  return out;
}

/** The part with its vertices in meshoptimizer's vertex-cache and first-use order (Kapoulkine, meshoptimizer, 2019), as
 * glb.ts does for the detailed parts, carrying the game mesh's shade and tangents too. */
function reorder(m: GameMeshData): GameMeshData {
  const indices = m.indices.slice();
  const [remap, unique] = MeshoptEncoder.reorderMesh(indices, true, false);
  const move = (a: Float32Array, n: number) => {
    const out = new Float32Array(unique * n);
    for (let i = 0; i < remap.length; i++) { const j = remap[i]; if (j === 0xffffffff) continue; for (let k = 0; k < n; k++) out[j * n + k] = a[i * n + k]; }
    return out;
  };
  const r: GameMeshData = { positions: move(m.positions, 3), normals: move(m.normals, 3), uvs: move(m.uvs, 2), wind: move(m.wind, 4), occlusion: move(m.occlusion, 1), indices, colour: move(m.colour, 3) };
  if (m.tangent) r.tangent = move(m.tangent, 4);
  return r;
}

/** A game level as exportGame writes it: the leaf form (plain plant geometry) or baked cards. */
interface GameLevel { form: 'near' | 'far'; leaf?: PlantGeometry; cards?: GameForm }
/** The detailed file the leaf form takes its materials and pictures from (see exportGame). */
interface Base { gltf: Json; bin: Uint8Array; inPlace: boolean }

/** Reads a GLB's JSON and binary chunk (glbContainer's layout). */
function readGLB(glb: Uint8Array): { gltf: Json; bin: Uint8Array } {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength), jl = dv.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl))) as Json;
  const p = 20 + jl, buffers = gltf.buffers as Json[] | undefined;
  const bin = p < glb.length ? glb.subarray(p + 8, p + 8 + ((buffers?.[0]?.byteLength as number) ?? 0)) : new Uint8Array(0);
  return { gltf, bin };
}

/** '#rrggbb' (sRGB) to a linear RGBA factor. */
function linearFactor(hex: string | undefined, fallback: string): number[] {
  const h = hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback, v = parseInt(h.slice(1), 16);
  const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return [lin((v >> 16) & 255), lin((v >> 8) & 255), lin(v & 255), 1].map(round4);
}

/** Writes the game forms asked for (near, far, or both, with the detailed plant first if asked) into one GLB. */
export async function exportGame(input: GameExportInput, given: GameExportOptions = {}): Promise<GameExportResult> {
  const options = withEngine(given as ExportOptions) as GameExportOptions;
  const recipe = normalise(input.recipe);
  if (options.seed !== undefined) recipe.seed = Math.trunc(Math.abs(options.seed)) % 4294967296;
  const id = recipe.id;
  if (input.leaf && input.near) throw new Error('exportGame: give the near level as leaf or as near (cards), not both');
  if (input.farLeaf && input.far) throw new Error('exportGame: give the far level as farLeaf or as far (cards), not both');
  // (the game levels, near then far: each the leaf form or the cards)
  const forms: GameLevel[] = [];
  if (input.leaf) forms.push({ form: 'near', leaf: input.leaf });
  else if (input.near) forms.push({ form: 'near', cards: input.near });
  if (input.farLeaf) forms.push({ form: 'far', leaf: input.farLeaf });
  else if (input.far) forms.push({ form: 'far', cards: input.far });
  if (!forms.length && !input.detailed) throw new Error('exportGame: nothing to write (give leaf, near, far, farLeaf or detailed)');
  const o = { textures: options.textures ?? true, textureSize: 512, quantize: options.quantize ?? true, extraAttributes: false, wind: options.wind ?? '_WIND' } as const;
  const colours = (options.colours ?? true) && o.wind !== 'COLOR_0';
  const compress = o.quantize && (options.compress ?? 'meshopt') === 'meshopt';
  if (compress) await MeshoptEncoder.ready;
  const dist = options.distances ?? GAME_DISTANCES[recipe.kind === 'bush' ? 'bush' : 'tree'];

  // (the detailed plant first: its whole file as exportPlant writes it, read back, and the game levels added after its
  // buffer views, accessors, pictures, materials, meshes and nodes, so nothing of it is renumbered)
  const w = new Writer();
  w.compress = compress;
  let nodes: Json[] = [{ name: id, children: [] as number[] }], meshes: Json[] = [], materials: Json[] = [], images: Json[] = [], textures: Json[] = [], samplers: Json[] = [];
  const used = new Set<string>(), info: GameLodInfo[] = [];
  let detailedExtras: Json | null = null;
  const plantOptions: ExportOptions = { quantize: options.quantize, compress: options.compress, wind: options.wind, colours: options.colours, textures: options.textures, barkPack: options.barkPack, leafPack: options.leafPack, ...(options.engine ? { engine: options.engine } : {}), ...(options.seed !== undefined ? { seed: options.seed } : {}) };
  // (T-950: the detailed file whose materials and pictures the leaf form wears: in the file itself when the detailed
  // level is asked for (inPlace: its indices are this file's), else a detailed export made for them alone, from which
  // only what the leaf form uses is copied)
  let base: Base | null = null;
  if (input.detailed) {
    let d = await exportPlant(input.recipe, plantOptions);
    // (T-957: the detailed level fitted to the Detailed export's size budget can come out with fewer triangles than the
    // near level draws (Godot's uncompressed oak: 7,428 against 11,999), so the switch at 15 m would add detail. In a
    // game file it is grown again 0.05 finer at a time, as exportPlant's fit steps, until it has at least the near's
    // faces (each leaf once: a mirrored leaf's turned-away face is culled, not drawn). The size budget is the Detailed
    // export's and does not bind a game file; exportPlant itself is unchanged)
    const nearFaces = input.leaf ? Object.values(input.leaf.parts).reduce((n, m) => n + (m ? m.indices.length / 3 : 0), 0) : 0;
    for (let x = Math.round(d.lods[0].detail * 20) / 20 + 0.05; options.detailedAboveNear !== false && d.lods[0].triangles < nearFaces && x <= 1.0001; x += 0.05)
      d = await exportPlant(input.recipe, { ...plantOptions, lods: [Math.min(1, Math.round(x * 20) / 20)] });
    const { gltf, bin } = readGLB(d.glb);
    base = { gltf, bin, inPlace: true };
    w.chunks.push(bin.slice()); w.length = bin.length;
    w.bufferViews = gltf.bufferViews as Json[]; w.accessors = gltf.accessors as Json[];
    w.fallbackLength = ((gltf.buffers as Json[])[1]?.byteLength as number) ?? 0;
    nodes = gltf.nodes as Json[]; meshes = gltf.meshes as Json[]; materials = gltf.materials as Json[];
    images = (gltf.images as Json[]) ?? []; textures = (gltf.textures as Json[]) ?? []; samplers = (gltf.samplers as Json[]) ?? [];
    for (const e of (gltf.extensionsUsed as string[]) ?? []) if (e !== 'MSFT_lod') used.add(e);
    const root = nodes[0], lod0 = nodes[(root.children as number[])[0]];
    delete lod0.extensions; delete lod0.extras;
    root.children = [(root.children as number[])[0]];
    detailedExtras = root.extras as Json;
    info.push({ ...d.lods[0], form: 'detailed', range: [0, null] });
  }

  const sampler = (wrap: number) => {
    const s = { magFilter: LINEAR, minFilter: LINEAR_MIPMAP_LINEAR, wrapS: wrap, wrapT: wrap };
    const i = samplers.findIndex((x) => JSON.stringify(x) === JSON.stringify(s));
    if (i >= 0) return i;
    samplers.push(s);
    return samplers.length - 1;
  };
  // (a picture already written is used again: near and far share the bark picture)
  const written = new Map<string, number>();
  const texture = (name: string, png: Uint8Array, wrap: number, mimeType = 'image/png') => {
    const key = `${wrap}:${png.length}:${crc32(png)}`;
    const had = written.get(key);
    if (had !== undefined) return had;
    images.push({ name, mimeType, bufferView: w.view(png) });
    textures.push({ sampler: sampler(wrap), source: images.length - 1 });
    written.set(key, textures.length - 1);
    return textures.length - 1;
  };

  const s = recipe.surface, gloss = recipe.foliage?.gloss ?? 0.45, glossW = Math.max(0, gloss - 0.45) ** 2;
  if ((input.leaf || input.farLeaf) && !base) { const { gltf, bin } = readGLB((await exportPlant(input.recipe, plantOptions)).glb); base = { gltf, bin, inPlace: false }; }

  // ---- T-950: the leaf form, written as the detailed writer (glb.ts exportAt) writes a grown plant ----
  // (a texture of the base file as one of this file's: itself when in place, else its picture copied once, through
  // `texture`, so a picture the far level also wears is stored once)
  const baseTexture = (i: number) => {
    const b = base!;
    if (b.inPlace) return i;
    const t = (b.gltf.textures as Json[])[i], im = (b.gltf.images as Json[])[t.source as number], v = (b.gltf.bufferViews as Json[])[im.bufferView as number];
    const at = (v.byteOffset as number) ?? 0, sm = (b.gltf.samplers as Json[] | undefined)?.[t.sampler as number];
    return texture(im.name as string, b.bin.slice(at, at + (v.byteLength as number)), (sm?.wrapS as number) ?? REPEAT, im.mimeType as string);
  };
  // (a base material for the leaf form: its textures this file's, each texture transform scaled to the form's own
  // coordinate grid (its `units` steps a unit, as glb.ts picks them; null: not on a grid). The same material is used
  // again where nothing changes, so in an All-levels file the near level wears the detailed level's own materials)
  const nearMaterials = new Map<string, number>(), ownMaterials = new Set<number>();
  // (T-957: the far leaf form wears the same materials as the near where nothing differs; a copy it needs of its own is
  // named for it)
  let levelForm: 'near' | 'far' = 'near';
  const nearMaterial = (baseIndex: number, units: number | null) => {
    const key = `${baseIndex}:${units}`, had = nearMaterials.get(key);
    if (had !== undefined) return had;
    const src = (base!.gltf.materials as Json[])[baseIndex], m = structuredClone(src), pbr = m.pbrMetallicRoughness as Json | undefined;
    for (const t of [pbr?.baseColorTexture, pbr?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture] as (Json | undefined)[]) {
      if (!t) continue;
      t.index = baseTexture(t.index as number);
      const ext = (t.extensions as Json | undefined) ?? {}, tt = ext.KHR_texture_transform as Json | undefined, old = (tt?.scale as number[] | undefined) ?? [1, 1];
      // (glb.ts's first scale is always 1 / its units; a scanned pack's second carries the tile's length besides)
      const k = 1 / (units ?? 1) / old[0], scale = old.map((v) => v * k);
      if (scale[0] === 1 && scale[1] === 1) delete ext.KHR_texture_transform;
      else { ext.KHR_texture_transform = { ...tt, scale }; used.add('KHR_texture_transform'); }
      if (Object.keys(ext).length) t.extensions = ext; else delete t.extensions;
    }
    let index = baseIndex;
    if (!base!.inPlace || JSON.stringify(m) !== JSON.stringify(src)) {
      if (base!.inPlace) m.name = `${src.name}_${levelForm}`;
      materials.push(m);
      index = materials.length - 1;
      ownMaterials.add(index);
    }
    nearMaterials.set(key, index);
    return index;
  };
  const baseMaterial = (name: string) => (base!.gltf.materials as Json[]).findIndex((m) => m.name === name);
  // (each base leaf material made lite, once a way round; and which lite materials are already in use)
  const liteLeaves = new Map<string, number>(), liteMade = new Set<number>();
  // (T-960: leaves on a scanned pack wear the studio's pack tint, as the lite material takes the detailed one's colour)
  const leafTint = options.leafPack && o.textures ? await leafPackTint(options.leafPack.color, recipe.surface.leaf) : null;
  const writeLeafLevel = (g: PlantGeometry, form: 'near' | 'far') => {
    levelForm = form;
    const level = (nodes[0].children as number[]).length, name = `${id}_LOD${level}`;
    const parts = g.parts as Record<string, MeshData | undefined>;
    const partsUsed = [...PART_NAMES.filter((p) => parts[p]), ...Object.keys(parts).sort().filter((p) => parts[p] && !(PART_NAMES as readonly string[]).includes(p))];
    const kindOf = new Map(partsUsed.map((p) => [p, materialOf(recipe, p, parts[p]!, colours)]));
    // (T-957: the game bark picture is a near choice; the far leaf form keeps the detailed bark, already in the file)
    const pictureBark = o.textures && options.leafBark === 'picture' && form === 'near', mirrored = (form === 'near' ? options.leafFaces : options.farFaces ?? FAR_LEAF_FACES) !== 'two-sided';
    const barkPicture = pictureBark ? input.leafBarkPicture ?? input.far?.pictures?.bark : undefined;
    if (pictureBark && !barkPicture) throw new Error('exportGame: leafBark \'picture\' needs leafBarkPicture or a far form with a bark picture');
    // (the coordinate grids, as glb.ts picks them for a plant: bark in 1/256 of a tile with its repeat baked in, fewer
    // steps if the longest branch would not fit uint16; leaves on sixteenths if every one is a card corner, else 1/252)
    const uvBark: [number, number] = [2, 1 / (2 * (s.barkScale || 0.4))];
    let barkUnits: number | null = null;
    const bark = parts.bark?.uvs;
    if (o.textures && o.quantize && bark && !pictureBark) {
      let most = 1e-6, negative = false;
      for (let i = 0; i < bark.length; i++) { const v = bark[i] * uvBark[i % 2]; if (v < 0) negative = true; if (v > most) most = v; }
      if (!negative) barkUnits = Math.min(UV_BARK, 2 ** Math.floor(Math.log2(65535 / most)));
    }
    const leafMeshes = partsUsed.filter((p) => kindOf.get(p) === 'leaf').map((p) => parts[p]!);
    const leafUVs = (test: (v: number) => boolean) => leafMeshes.every((m) => m.uvs.every(test));
    const leafUnits = !(o.textures && o.quantize) ? null
      : leafUVs((v) => v >= 0 && v <= 1 && Math.abs(v * UV_CARDS - Math.round(v * UV_CARDS)) < 1e-5) ? UV_CARDS
      : leafUVs((v) => v >= 0 && v <= 1) ? UV_LEAF : null;
    const season = colours && leafMeshes.some((m) => hasSeason(m));
    const atlasGrey = season ? (o.textures ? linear(NEUTRAL_LEAF, NEUTRAL_LEAF)[0] : 1) : null;
    const snow = snowAmount(recipe);
    let pictureMaterial = -1;
    const materialFor = (kind: string, snowy: boolean) => {
      if (kind === 'bark' && pictureBark) {
        if (snowy) return -1;
        if (pictureMaterial < 0) {
          materials.push({ name: `${id}_game_near_bark`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: texture(`${id}_game_bark_colour`, barkPicture!, REPEAT) }, metallicFactor: 0, roughnessFactor: 0.92 } });
          pictureMaterial = materials.length - 1;
        }
        return pictureMaterial;
      }
      const i = baseMaterial(snowy ? `${id}_snow_${kind}` : `${id}_${kind}`);
      if (i < 0) { if (snowy) return -1; throw new Error(`exportGame: the detailed export has no ${kind} material for the leaf form`); }
      const at = nearMaterial(i, kind === 'bark' ? barkUnits : kind === 'leaf' ? leafUnits : null);
      return kind === 'leaf' && !snowy ? liteLeaf(at) : at;
    };
    // (the leaves' material as the runtime's leaf near draws them, game-leaf.ts in @foliage/three: no specular highlight
    // and no reflection of the room (KHR_materials_specular at 0, optional: a loader without it draws the detailed
    // leaf's sheen); one-sided when the leaves are mirrored. The pictures stay the detailed material's)
    const liteLeaf = (at: number) => {
      const key = `${at}:${mirrored}`, had = liteLeaves.get(key);
      if (had !== undefined) return had;
      // (changed in place where the material is this level's own copy, not yet made lite; copied where it is the
      // detailed level's, or already the other level's lite leaf the other way round)
      const inPlace = ownMaterials.has(at) && !liteMade.has(at);
      const m = inPlace ? materials[at] : structuredClone(materials[at]);
      m.name = `${id}_leaf_${form}`;
      // (and, for engines that read it, the light through the leaf as KHR_materials_diffuse_transmission: optional, so
      // a loader without it draws the leaf as before; lite.ts)
      m.extensions = { ...(m.extensions as Json | undefined), KHR_materials_specular: { specularFactor: 0 }, KHR_materials_diffuse_transmission: liteTransmission(recipe) };
      used.add('KHR_materials_specular');
      used.add('KHR_materials_diffuse_transmission');
      if (mirrored) delete m.doubleSided;
      else if (liteMade.has(at)) m.doubleSided = true;
      if (!inPlace) materials.push(m);
      const index = inPlace ? at : materials.length - 1;
      liteLeaves.set(key, index);
      liteMade.add(at);
      liteMade.add(index);
      return index;
    };

    // (positions int16 over the form's own extent, measured: the enlarged leaves may reach past the bounds it carries)
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const p of partsUsed) { const P = parts[p]!.positions; for (let i = 0; i < P.length; i++) { const v = P[i], k = i % 3; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; } }
    const box = o.quantize ? { offset: [0, 1, 2].map((k) => (min[k] + max[k]) / 2) as [number, number, number], scale: Math.max(1e-6, ...[0, 1, 2].map((k) => (max[k] - min[k]) / 2)) } : null;
    const lodNode: Json = { name, children: [] as number[] };
    if (box) { const k = box.scale / POSITION_STEPS; lodNode.translation = box.offset; lodNode.scale = [k, k, k]; }
    nodes.push(lodNode);
    (nodes[0].children as number[]).push(nodes.length - 1);
    let triangles = 0, vertices = 0;
    for (const part of partsUsed) {
      const kind = kindOf.get(part)!, grown = parts[part]!;
      let given = colours && kind === 'solid' ? cutAway(recipe, grown) : grown;
      if (mirrored && kind === 'leaf') {
        // (each triangle again with two corners swapped: the same vertices, facing the other way)
        const I = given.indices, both = new Uint32Array(I.length * 2);
        both.set(I);
        for (let t = 0; t < I.length; t += 3) { both[I.length + t] = I[t]; both[I.length + t + 1] = I[t + 2]; both[I.length + t + 2] = I[t + 1]; }
        given = { ...given, indices: both };
      }
      if (!given.indices.length) continue;
      const m = compress ? reorderForCompression(given) : given;
      const steps = box && (kind === 'leaf' || kind === 'blade' || (kind === 'petals' && materialKind(part) === 'petals')) ? CARD_STEPS : POSITION_STEPS;
      const bk = bakeKind(recipe, part, m), needed = o.textures || (bk !== 'occlusion' && !(bk === 'leaf' && atlasGrey === null));
      // (the leaves in the lite leaf material's colours, lite.ts; the rest as the detailed file bakes them. Over a scanned
      // leaf pack, which is in the scan's own green, not the grey season atlas, the season's colours are taken over the
      // leaf's own colour: dividing by the grey had left an autumn maple brown-olive, T-952)
      const colour = !(colours && needed) ? null : kind === 'leaf' && bk === 'leaf' ? liteLeafColours(recipe, m, options.leafPack && o.textures ? null : atlasGrey, leafTint) : kind === 'bark' && bk === 'occlusion' && o.textures ? liteBarkColours(recipe, m) : bakeColours(recipe, part, m, bk, kind === 'leaf' ? atlasGrey : null, !o.textures);
      const texcoord = TEXTURED.has(kind) ? true : kind === 'petals' && !colours;
      const ownBark = kind === 'bark' && !pictureBark;
      const write = (mesh: MeshData, material: number) => primitive(w, mesh, part, o, box, steps, ownBark && o.textures ? uvBark : [1, 1], kind === 'bark' ? barkUnits : kind === 'leaf' ? leafUnits : null, material, colour, texcoord);
      // (snow as the detailed file has it: the snowy triangles a second primitive over the same vertices, wearing the
      // detailed snow material; none on the game bark picture, which the runtime draws without snow too)
      const sm = snow > 0 ? materialFor(kind, true) : -1, rule = sm >= 0 ? snowRule(snow, kind, part) : null;
      const cover = rule ? splitSnow(m, rule, partSnow(recipe, rule, snow)) : null;
      let primitives: Json[];
      if (cover && cover.snow.length) {
        const plain = (p: Json) => { if (colour && (kind !== 'bark' && !(kind === 'leaf' && atlasGrey === null))) { const a = { ...(p.attributes as Json) }; delete a.COLOR_0; p.attributes = a; } return p; };
        if (!cover.rest.length) primitives = [plain(write(m, sm))];
        else { const first = write({ ...m, indices: cover.rest }, materialFor(kind, false)); primitives = [first, plain({ ...first, indices: w.indices(cover.snow, m.positions.length / 3), material: sm })]; }
      } else primitives = [write(m, materialFor(kind, false))];
      meshes.push({ name: `${name}_${part}`, primitives });
      const partNode: Json = { name: `${name}_${part}`, mesh: meshes.length - 1 };
      if (steps !== POSITION_STEPS) { const k = POSITION_STEPS / steps; partNode.scale = [k, k, k]; }
      nodes.push(partNode);
      (lodNode.children as number[]).push(nodes.length - 1);
      triangles += m.indices.length / 3; vertices += m.positions.length / 3;
    }
    info.push({ name, detail: 1, triangles, vertices, form, range: [form === 'near' ? dist[0] : dist[1], null] });
  };

  for (const lv of forms) {
    if (lv.leaf) { writeLeafLevel(lv.leaf, lv.form); continue; }
    const form = lv.form, f = lv.cards!;
    const level = (nodes[0].children as number[]).length, name = `${id}_LOD${level}`;
    const pic = o.textures ? f.pictures ?? {} : {};
    // Materials as the game material's MeshStandardMaterial (packages/three/src/game.ts): metalness 0; bark roughness
    // 0.92, front faces, its picture repeating; leaves two-sided, alpha-tested at 0.5, the detailed leaf's roughness
    // (with a little more for glossy leaves, as the game material adds), the baked normal and occlusion pictures.
    const bark: Json = { name: `${id}_game_${form}_bark`, pbrMetallicRoughness: { baseColorFactor: pic.bark ? [1, 1, 1, 1] : linearFactor(s.bark, '#5b4636'), metallicFactor: 0, roughnessFactor: 0.92 } };
    if (pic.bark) (bark.pbrMetallicRoughness as Json).baseColorTexture = { index: texture(`${id}_game_bark_colour`, pic.bark, REPEAT) };
    const leaf: Json = { name: `${id}_game_${form}_leaf`, pbrMetallicRoughness: { baseColorFactor: pic.colour ? [1, 1, 1, 1] : linearFactor(s.leaf, '#4f7a32'), metallicFactor: 0, roughnessFactor: round4(Math.min(1, 0.95 - 0.65 * gloss ** 1.5 + 0.3 * glossW)) }, doubleSided: true };
    if (pic.colour) { (leaf.pbrMetallicRoughness as Json).baseColorTexture = { index: texture(`${id}_game_${form}_leaf_colour`, pic.colour, CLAMP) }; leaf.alphaMode = 'MASK'; leaf.alphaCutoff = GAME_ALPHA_CUTOFF; }
    if (pic.normal) leaf.normalTexture = { index: texture(`${id}_game_${form}_leaf_normal`, pic.normal, CLAMP) };
    if (pic.occlusion) leaf.occlusionTexture = { index: texture(`${id}_game_${form}_leaf_occlusion`, pic.occlusion, CLAMP), strength: GAME_OCCLUSION_STRENGTH };
    // (the game leaf halves the sun's highlight and keeps three tenths of the sky's (occFrag in game.ts): KHR_materials_specular
    // at 0.5 scales both, an optional extension, so a loader without it draws the full sheen. What a plain material
    // cannot do (light through the leaves, the occlusion's light-by-light weights, the edge-on fade) is in the
    // material's extras for a shader, with the runtime's numbers)
    leaf.extensions = { KHR_materials_specular: { specularFactor: GAME_SPECULAR } };
    used.add('KHR_materials_specular');
    leaf.extras = { foliageGame: {
      backlight: { strength: round4(1.25 - (recipe.foliage?.thickness ?? 0.25)), colourOf: s.leaf, cap: 0.32, note: 'light through the leaves from each directional light behind them (Barre-Brisebois and Bouchard 2011): colour mix(baseColour * 1.45, transmitted colour of colourOf, 0.3) * strength * clamp((occlusion - 0.3) / 0.7), times min(back * 0.28 + pow(max(dot(view, -light), 0), 4) * (0.08 + 0.35 * back), cap), back = max(0, -dot(normal, light)); not drawn by a plain material' },
      occlusion: { sky: [0.5, 0.55, 0.62], sun: 0.7, note: 'the runtime darkens the sky light by mix(sky, 1, occ^1.5) and the sun by mix(sun, 1, occ), occ from the occlusion picture (stored as occ^1.5); glTF occlusion does the sky part at strength 0.5' },
      edgeFade: { from: 0.1, to: 0.35, note: 'the alpha cutoff rises from 0.5 to above 1 as |dot(normal, view)| falls from to to from: cards seen edge-on are dropped' },
    } };
    materials.push(bark, leaf);
    const mat = { bark: materials.length - 2, leaves: materials.length - 1 };

    // (positions int16 over the form's box, as the detailed levels are: its centre and step on the level's node)
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const m of [f.parts.bark, f.parts.leaves]) for (let i = 0; i < m.positions.length; i++) { const v = m.positions[i], k = i % 3; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
    const box = o.quantize ? { offset: [0, 1, 2].map((k) => (min[k] + max[k]) / 2) as [number, number, number], scale: Math.max(1e-6, ...[0, 1, 2].map((k) => (max[k] - min[k]) / 2)) } : null;
    const lodNode: Json = { name, children: [] as number[] };
    if (box) { const k = box.scale / POSITION_STEPS; lodNode.translation = box.offset; lodNode.scale = [k, k, k]; }
    nodes.push(lodNode);
    (nodes[0].children as number[]).push(nodes.length - 1);
    let triangles = 0, vertices = 0;
    for (const part of ['bark', 'leaves'] as const) {
      const given = f.parts[part];
      if (!given.indices.length) continue;
      const m = compress ? reorder(given) : given;
      const p = primitive(w, m, part, o, box, POSITION_STEPS, [1, 1], null, mat[part], colours ? m.colour : null, true);
      // (the baked cards' tangents, so the baked normal picture is read in each card's own frame, as the runtime reads it;
      // glTF's bitangent is cross(normal, tangent.xyz) · w, three.js's too)
      if (part === 'leaves' && m.tangent && pic.normal) (p.attributes as Json).TANGENT = o.quantize ? w.attribute(Int8Array.from(m.tangent, (v) => Math.max(-127, Math.min(127, Math.round(v * 127)))), 4, BYTE, true) : w.attribute(m.tangent, 4, FLOAT, false);
      meshes.push({ name: `${name}_${part}`, primitives: [p] });
      nodes.push({ name: `${name}_${part}`, mesh: meshes.length - 1 });
      (lodNode.children as number[]).push(nodes.length - 1);
      triangles += m.indices.length / 3; vertices += m.positions.length / 3;
    }
    info.push({ name, detail: 1, triangles, vertices, form, range: [form === 'near' ? dist[0] : dist[1], null] });
  }
  // (each level from where it takes over, near at the first distance and far at the second, the first level from 0, to
  // where the next takes over; the last to any distance. Recorded on each level's node too)
  info[0].range[0] = 0;
  for (let i = 0; i + 1 < info.length; i++) info[i].range[1] = info[i + 1].range[0];
  info.forEach((l, i) => { const n = nodes[(nodes[0].children as number[])[i]]; n.extras = { ...(n.extras as Json), foliageGame: { form: l.form, from: l.range[0], to: l.range[1] } }; });

  const lodNodes = nodes[0].children as number[];
  if (o.quantize) used.add('KHR_mesh_quantization');
  if (compress) used.add('EXT_meshopt_compression');
  if (lodNodes.length > 1) {
    used.add('MSFT_lod');
    const first = nodes[lodNodes[0]];
    first.extensions = { MSFT_lod: { ids: lodNodes.slice(1) } };
    // (the share of the screen's height the plant fills at each switch distance, at GAME_COVERAGE_FOV: MSFT_lod's hint
    // for where each next level takes over, so a loader that reads it switches where the distances say)
    const h = Math.max(1e-3, ...forms.map((lv) => { let t = 0; for (const m of lv.leaf ? Object.values(lv.leaf.parts) as MeshData[] : [lv.cards!.parts.bark, lv.cards!.parts.leaves]) for (let i = 1; i < (m?.positions.length ?? 0); i += 3) t = Math.max(t, m.positions[i]); return t; }));
    const tan = Math.tan((GAME_COVERAGE_FOV * Math.PI) / 360);
    first.extras = { ...(first.extras as Json), MSFT_screencoverage: info.slice(0, -1).map((l) => Math.round(Math.min(1, h / (2 * (l.range[1] as number) * tan)) * 1000) / 1000) };
  }
  const windAttribute = o.wind === 'TEXCOORD_2' ? 'TEXCOORD_2 (r, g) and TEXCOORD_3 (b, a)' : o.wind;
  nodes[0].extras = {
    foliage: { ...((detailedExtras?.foliage as Json) ?? CONVENTION), windAttribute, ...(detailedExtras ? {} : { colour: !colours ? 'none' : input.leaf || input.farLeaf ? CONVENTION_COLOUR : 'COLOR_0: the game form\'s baked shade, linear RGB, multiplied with the base colour texture (glTF default)' }),
      lods: info.map(({ range: _r, form: _f, ...l }) => l),
      game: { levels: info.map((l) => ({ name: l.name, form: l.form, from: l.range[0], to: l.range[1] })), distances: { detailedToNear: dist[0], nearToFar: dist[1] }, units: 'metres from the eye to the plant', docs: 'docs/EXPORT.md, Game forms' } },
    recipe: (detailedExtras?.recipe as Json) ?? (options.seed !== undefined ? { ...input.recipe, seed: recipe.seed } : input.recipe),
  };

  const bin = w.bin();
  const gltf: Json = { asset: { version: '2.0', generator: GENERATOR } };
  const order = ['KHR_mesh_quantization', 'EXT_meshopt_compression', 'KHR_texture_transform', 'KHR_materials_emissive_strength', 'KHR_materials_specular', 'KHR_materials_diffuse_transmission', 'MSFT_lod'];
  const ext = [...used].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || (a < b ? -1 : 1));
  if (ext.length) gltf.extensionsUsed = ext;
  if (o.quantize) gltf.extensionsRequired = compress ? ['KHR_mesh_quantization', 'EXT_meshopt_compression'] : ['KHR_mesh_quantization'];
  Object.assign(gltf, { scene: 0, scenes: [{ name: id, nodes: [0] }], nodes, meshes, materials });
  if (textures.length) Object.assign(gltf, { textures, images, samplers });
  Object.assign(gltf, { accessors: w.accessors, bufferViews: w.bufferViews, buffers: [{ byteLength: bin.length }, ...(compress ? [{ byteLength: w.fallbackLength, extensions: { EXT_meshopt_compression: { fallback: true } } }] : [])] });
  return { glb: glbContainer(gltf, bin), lods: info };
}
