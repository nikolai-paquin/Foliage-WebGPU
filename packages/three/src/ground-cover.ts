// A grown ground round the camera (T-974): one ground recipe (@foliage/core/ground) drawn over a land of any size in
// three layers, all from the repo's own plants, so a stretch of meadow, forest floor or dune is one call:
//  1. the floor: the baked square (ground-bake.ts) laid by place over the game's terrain (createGroundMaterial, for
//     the game's own terrain mesh) or over a patch of ground this draws itself round the camera (`floor`). Far off,
//     where nothing stands on it any more, the ground is this picture alone (its mipmaps go to its mean colour);
//  2. the cover: one grass field (@foliage/three/field) a grass recipe, mixed by share and patches (the field's
//     `share`), each field's density the cover's times the most its share reaches, so the mix costs about what one
//     field does; the fields' far colour is the floor picture's mean, so where the grass thins out the floor carries on
//     in the same colour;
//  3. the stood plants: ferns, flowers, seedlings, litter pieces, laid cell by cell (standCell: core's scatter seeded
//     by a hash of each 8 m cell, so a plant never moves as the camera walks, and only cells near the eye are laid
//     out, a few a frame) and drawn as instanced copies at two levels of detail: the grown plant near, the same
//     recipe grown at detail 0.3 further out; the hand-over and the outer edge are a screen-door dither per plant
//     (world-fade.ts, as the forest's), each plant gone at its own distance over the last third of its reach, so the
//     thinning is pixel by pixel and nothing pops. Cells out of the camera's view are left out when the instances are
//     filled. Two draw calls a part a stood plant.
// Why not createForest (@foliage/three/world): it takes the whole placement up front, which for small plants at a few
// a square metre over a whole island is millions; here only the cells round the eye exist. Why not the field's
// wrap-around instancing: stood plants are whole grown meshes of a few thousand triangles at a fraction of a plant a
// square metre, not tufts of a few blades many to the metre; per-plant matrices cost little at those numbers.
import * as THREE from 'three';
import { grow, normalise, type Recipe } from '@foliage/core';
import { coverShares, floorTurn, groundMissing, shareBands, SHARE_RAMP, STAND_CELL, standCell, standReach, stoodAreaDensity, tileNoise, type GroundRecipe, type StandCell } from '@foliage/core/ground';
import { createPlant, motionOff, type Plant, type WindUniforms } from './index';
import { createGrassField, bakeHeight, type FieldMap, type GrassField, type GrassFieldClear, type HeightMap } from './grass-field';
import { withFade, FADE_ATTRIBUTE } from './world-fade';
import { createLeafLiteMaterial, LITE_GAIN } from './game-leaf';
import { createFlecks, cellSeedOf, countHeads } from './ground-flecks';
import { growGameLeaf } from '@foliage/core/game';
import { createLeafNearPlant } from './game';
import { bakeGround, createGroundMaterial, groundTextures, setGroundFeet, type BakedGround, type RecipeOf } from './ground-bake';

export interface GroundCoverOptions {
  renderer: THREE.WebGLRenderer;
  /** The plants' recipes by id (litter, grass, ferns, flowers …). */
  recipes: RecipeOf;
  /** The floor, baked already (bakeGround); baked here when left out. */
  baked?: BakedGround | null;
  /** The land's height at a place (default flat at 0). */
  height?: (x: number, z: number) => number;
  /** The land's height as the field reads it; baked from `height` over `area` when left out. */
  heightMap?: HeightMap;
  /** The land the height is baked over for the field, [x0, z0, x1, z1] (default ±256 m). */
  area?: [number, number, number, number];
  /** The masks a stood plant's `where.mask` names, 0..1 at a place. */
  masks?: Record<string, (x: number, z: number) => number>;
  /** Where grass grows (red 0..1), as the field's mask. */
  grassMask?: FieldMap;
  /** 0.25..1 (default 1): scales every density, the grass's and the stood plants'. */
  quality?: number;
  /** How far the grass reaches (default the recipe's cover.radius, else 60 m). */
  radius?: number;
  /** Draw a patch of floor round the camera (default true; false when the game's terrain wears floorMaterial). */
  floor?: boolean | { radius?: number };
  /** Discs with nothing in them (trunks, rocks): grass and stood plants both keep out. */
  clear?: GrassFieldClear[];
  wind?: WindUniforms;
  /** The floor material's patches against repeats (createGroundMaterial; default 1.7 squares; 0: plain tiling, cheaper). */
  floorPatches?: number;
  /** The grow detail of the stood plants' near level (default 0.6, T-975; their middle ring is grown at 0.3). */
  nearDetail?: number;
  /** T-975: how far the stood plants are drawn as grown, metres (default 3 + 3 × quality); beyond, the middle ring. */
  nearRing?: number;
  /** The middle ring's leaf colour gain over the lite material's own (default 2.2, matched to the near ring, T-975). */
  liteGain?: number;
  /** T-982: the middle ring's leaves in the game tier's lite material (`'lite'`) or in the plant's own detailed leaf
   * material, lit as the near ring is (`'detailed'`, the default: on the heath at 1920 x 1080 @2 the middle ring took
   * 0.23 ms either way, and the lite material's own light left bracken 8 RGB greener and heather and gorse 25 to 30
   * lighter than their near ring). */
  midLeaf?: 'lite' | 'detailed';
  /** For tests: every stood plant drawn in this ring only. */
  ring?: 'near' | 'mid';
  /** T-982: litter banked round each cleared disc's foot (a trunk's, a rock's): the floor's main litter grown at detail
   * 0.4, one copy a disc, spread to 2.4 radii and raised half as much again (default true). The floor also darkens round
   * each disc (setGroundFeet). */
  bank?: boolean;
  /** Whether the stood plants cast shadows (default false: small plants, many of them; they receive them). */
  castShadow?: boolean;
  /** T-996: how the grass reads the shadows it receives where the renderer draws them (the grass field's
   * `shadowFilter`; default 'one'; 'scene' the scene's own filter). No effect while no shadows are drawn. */
  grassShadow?: 'scene' | 'one' | 'far' | 'vertex';
  /** T-998: the grass field's `farLight` (default unset: the field's shading as before). Measured, not yet a fix: at 1
   * the eye-height ring steps went meadow 8.9 to 6.6, hay 7.5 to 7.5 (its step is the near head cards ending at 10 m),
   * wheat 6.4 to 8.2, wildflower meadow 6.4 to 7.0, barley 18.4 to 22.5; pasture and lawn unchanged. */
  farLight?: number;
  // (T-1000: default 1 now. The field's farLight takes its seen-depth lift and the floor's light only for the share of
  // the blade the seed heads' haze leaves (grass-field.ts gfHz), so it no longer adds to the ear crops' and head crops'
  // own far colour: rings.mjs, worst step, without / with, same tree: meadow 8.9 / 7.6, wheat 6.2 / 6.2, barley 7.6 /
  // 7.6, steppe 11.4 / 11.4; the rest in docs/GROUNDS.md (T-1000). 0 gives the old shading.)
  /** T-980: a stood bush's or fern's triangles in the near and the middle ring (default GROUND_THIN; false: grown at
   * `nearDetail` and 0.3 as any other plant). */
  thin?: false | Partial<Record<'bush' | 'fern', [number, number]>>;
  /** T-1018: the share of a clipped bush's crown radius, in from its surface, whose leaves are drawn in both rings
   * (shellLeaves; default GROUND_SHELL; 0 draws every leaf). A clipped bush (a sheared one: hedge, box, tea) in its
   * thinned forms only; its interior is never seen. */
  shell?: number;
  /** T-1018: the near ring's leaves in the game tier's lite leaf material (`'lite'`) or the plant's own (`'detailed'`).
   * Default: `'lite'` for a clipped bush in its thinned forms (a hedge seen in a mass from eye height), `'detailed'`
   * for every other plant. On the tea rows at 1920 x 1080 @2 it took the stood plants from 7.1 to 5.4 ms; on lavender
   * (not clipped) the lite material cost more, not less (5.6 to 6.8 ms), its enlarged leaves taking the coverage match. */
  nearLeaf?: 'lite' | 'detailed';
  /** T-1018: the near ring's lite leaf colour gain over the lite material's own (default GROUND_NEAR_LITE_GAIN). */
  nearLiteGain?: number;
  /** T-983: a stood log's bark in the near ring, baked (default) or the detailed bark shader. */
  logBark?: 'baked' | 'detailed';
}

/** T-980: the thinned forms a stood bush and fern take on a ground, [near ring, middle ring] triangles, at most: a bush
 * 8,000 and 1,500 (T-982; T-980 held it to the game tier's budgets, a small bush 3,500 and 900), and a
 * fern 6,000 and 1,500, whose pinnae, enlarged three times at 3,500, read as coarse paddles at a few metres. A heather
 * grown at detail 0.6 is 12,400 triangles and twenty stood in the near ring cost 3 ms of a 1080p frame. */
// T-982: a bush at 8,000 and 1,500 whatever its size, no longer held to the game tier's small-bush budgets (3,500 and
// 900): heather at 3,500 stood sparser in the near ring than it had at detail 0.6, and at 900 in the middle ring its
// enlarged flowers made it 22 RGB lighter than its near ring; at 8,000 and 1,500 the two rings' means are within 4.
/** T-986: how a stood plant's bark (a flower's stems) is drawn in each ring, from its kind, whether it is thinned and
 * the cover's `logBark`: baked into a picture of its own surface (`near`, `mid`: true) or in the detailed bark shader,
 * and the near picture's side. Thinned bushes and ferns and every flower bake both rings at 512 near; a log, limb or
 * root tangle bakes its middle ring always and its near ring at 1024 unless `logBark` is `'detailed'` (T-983). */
export function stoodBark(kind: string, thinned: boolean, logBark: 'baked' | 'detailed' = 'baked'): { near: boolean; nearSize: number; mid: boolean } {
  // (T-987: a vine's stems as a flower's: pumpkin's and runner beans' stems in the detailed bark shader were 2.2 and
  // 1.9 ms of the vegetable patch, nearly all of its stood plants' cost)
  const plain = thinned || kind === 'flower' || kind === 'vine', log = kind === 'log';
  const logNear = log && logBark !== 'detailed';
  return { near: plain || logNear, nearSize: logNear ? 1024 : 512, mid: plain || log };
}

export const GROUND_THIN: Record<'bush' | 'fern', [number, number]> = { bush: [8000, 1500], fern: [6000, 1500] };

/** T-1018: the share of a clipped bush's crown radius, measured in from its surface, whose leaves are kept (shellLeaves). */
export const GROUND_SHELL = 0.4;

/** T-1018: the near ring's lite leaf gain, matched on the tea rows from eye height: the near bushes' mean sRGB under
 * the detailed material 43/72/17, under the lite at 2.2 (the middle ring's gain) 82/123/45, at 1.0 58/87/28, 0.9
 * 55/83/26; at 0.6 see docs/GROUNDS.md (T-1018). The lite material's own light is lighter on a glossy hedge leaf. */
export const GROUND_NEAR_LITE_GAIN = 0.6;

/** T-1018: a clipped bush (hedge, box, tea): one whose recipe shears its crown to an envelope, as the game tier's leaf
 * form takes it (@foliage/core/game leafFormOf's `shell`: a bush with `structure.shear` over 0). */
export const clippedBush = (r: Recipe) => r.kind === 'bush' && ((r.structure as { shear?: number } | undefined)?.shear ?? 0) > 0;

/** T-1018: a stood bush's crown with its interior leaves left out. A clipped bush seen in a mass from eye height shows
 * its skin only; the leaves under the skin are hidden by it but, drawn alpha-tested, each is still rasterised and run
 * through the leaf shader before the depth test can drop it. Which leaves are deep is taken as Reeves and Blau did for
 * shading their trees ("Approximate and Probabilistic Algorithms for Shading and Rendering Structured Particle Systems",
 * SIGGRAPH 1985: a particle's depth inside the tree, measured from the tree's own surface along the line to its centre):
 * every foliage piece (a connected run of triangles: one leaf card or flower) is placed in the crown's box scaled to a
 * unit sphere; its direction from the centre falls in one of 6 x 8 x 8 cells of a cube map, and the farthest piece in
 * each cell is the surface there. A piece is kept when it lies within `shell` of that surface's radius, so the skin is
 * kept whole and only what lies under it goes. Pure and deterministic; the vertices are kept, only triangles go. */
export function shellLeaves<G extends ReturnType<typeof grow>>(geo: G, shell: number): G {
  const parts = (['leaves', 'petals'] as const).filter((k) => geo.parts[k]?.indices.length);
  if (!parts.length || shell <= 0) return geo;
  // (the crown's box over every foliage vertex)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const k of parts) { const p = geo.parts[k]!.positions; for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[i + a]); hi[a] = Math.max(hi[a], p[i + a]); } }
  const c = lo.map((v, a) => (v + hi[a]) / 2), e = lo.map((v, a) => Math.max(1e-4, (hi[a] - v) / 2)), N = 8;
  // (each piece found by joining the corners of its triangles; its middle in unit-box space, its cube-map cell and radius)
  const pieceOf = (m: NonNullable<G['parts']['leaves']>) => {
    const root = new Int32Array(m.positions.length / 3).map((_, i) => i), ix = m.indices;
    const find = (i: number): number => { while (root[i] !== i) { root[i] = root[root[i]]; i = root[i]; } return i; };
    for (let t = 0; t < ix.length; t += 3) { const a = find(ix[t]), b = find(ix[t + 1]), d = find(ix[t + 2]); root[b] = a; root[find(d)] = a; }
    const sum = new Map<number, number[]>();
    for (let t = 0; t < ix.length; t += 3) {
      const r = find(ix[t]); let s = sum.get(r);
      if (!s) sum.set(r, (s = [0, 0, 0, 0]));
      for (let j = 0; j < 3; j++) { const v = ix[t + j] * 3; s[0] += m.positions[v]; s[1] += m.positions[v + 1]; s[2] += m.positions[v + 2]; s[3]++; }
    }
    const at = new Map<number, { rho: number; cell: number }>();
    for (const [r, s] of sum) {
      const q = [0, 1, 2].map((a) => (s[a] / s[3] - c[a]) / e[a]), rho = Math.hypot(q[0], q[1], q[2]);
      const ax = [0, 1, 2].reduce((b, a) => (Math.abs(q[a]) > Math.abs(q[b]) ? a : b), 0), m0 = Math.max(1e-6, Math.abs(q[ax]));
      const [u, v] = [0, 1, 2].filter((a) => a !== ax).map((a) => Math.min(N - 1, Math.floor(((q[a] / m0 + 1) / 2) * N)));
      at.set(r, { rho, cell: ((ax * 2 + (q[ax] < 0 ? 1 : 0)) * N + u) * N + v });
    }
    return { find, at };
  };
  const pieces = parts.map((k) => pieceOf(geo.parts[k]!)), surface = new Float32Array(6 * N * N);
  for (const p of pieces) for (const x of p.at.values()) surface[x.cell] = Math.max(surface[x.cell], x.rho);
  const out = { ...geo, parts: { ...geo.parts } };
  let dropped = 0;
  parts.forEach((k, n) => {
    const m = geo.parts[k]!, { find, at } = pieces[n], keep: number[] = [];
    for (let t = 0; t < m.indices.length; t += 3) {
      const x = at.get(find(m.indices[t]))!;
      if (x.rho < (1 - shell) * surface[x.cell]) { dropped++; continue; }
      keep.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
    }
    out.parts[k] = { ...m, indices: Uint32Array.from(keep) };
  });
  out.stats = { ...geo.stats, triangles: geo.stats.triangles - dropped };
  return out;
}

export interface GroundCoverStats {
  /** Draw calls and triangles of the last update, by layer. */
  floor: { drawCalls: number; triangles: number };
  grass: { drawCalls: number; triangles: number };
  stood: { drawCalls: number; triangles: number; plants: number; cells: number };
  /** T-975: the stood plants by ring (near: as grown; mid: detail 0.3, lite leaves; far: flowers' flecks). */
  rings?: Record<'near' | 'mid' | 'far', { drawCalls: number; triangles: number; plants: number; heads: number }>;
  /** T-980: the ids the ground names that the recipes did not give (left out, the rest drawn). */
  missing: string[];
  /** T-980: per stood plant, its triangles near and in the middle ring, and whether thinned. */
  forms?: Record<string, { near: number; mid: number; thinned: boolean }>;
  /** T-982: the litter banked at the cleared discs' feet. */
  bank?: { drawCalls: number; triangles: number };
  /** The rings' outer radii, metres (the first flower's; the near ring's for all). */
  radii?: { near: number; mid: number; reach: number };
  drawCalls: number; triangles: number;
  /** Texture memory of the floor's four pictures with mipmaps, MB. */
  textureMB: number;
}

export interface GroundCover {
  object: THREE.Group;
  baked: BakedGround;
  /** The floor's material, for the game's terrain: texture coordinates are taken from the world place. */
  floorMaterial: THREE.MeshStandardMaterial;
  textures: ReturnType<typeof groundTextures>;
  fields: GrassField[];
  update(camera: THREE.Camera, time: number, strength?: number): void;
  setClear(discs: GrassFieldClear[]): void;
  stats: GroundCoverStats;
  dispose(): void;
}

interface Level { plant: Plant; meshes: THREE.InstancedMesh[]; fade: THREE.InstancedBufferAttribute[]; tris: number; n: number; ring: 'near' | 'mid' | 'far'; heads: number }
interface Species { index: number; reach: number; until: number; band: number; midEnd: number; levels: Level[]; capacity: number; fleck: Level | null }

const EXTRA = ['rock', 'log', 'fungus', 'litter', 'palm', 'bamboo', 'succulent', 'vine', 'aquatic'];

/** Makes the cover for a ground recipe. Null when WebGL 2 float buffers or vertex textures are missing. */
export async function createGroundCover(g: GroundRecipe, options: GroundCoverOptions): Promise<GroundCover | null> {
  const renderer = options.renderer, quality = Math.min(1, Math.max(0.25, options.quality ?? 1));
  const all = [...g.floor.litter.map((s) => s.id), ...(g.cover?.grass ?? []).map((s) => s.id), ...(g.stood ?? []).map((s) => s.id)];
  if (all.some((id) => EXTRA.includes(options.recipes(id)?.kind ?? ''))) await import('./extras');
  const baked = options.baked ?? (await bakeGround(renderer, g, options.recipes));
  if (!baked) return null;
  const height = options.height ?? (() => 0);
  const group = new THREE.Group();
  group.name = `ground-${g.id}`;
  const textures = groundTextures(baked), floorMaterial = createGroundMaterial(baked, textures, { patches: options.floorPatches, macro: g.floor.macro, world: g.floor.world, graze: g.floor.graze, turn: floorTurn(g) });
  const disposables: { dispose(): void }[] = [floorMaterial, ...Object.values(textures)];
  const stats: GroundCoverStats = { floor: { drawCalls: 0, triangles: 0 }, grass: { drawCalls: 0, triangles: 0 }, stood: { drawCalls: 0, triangles: 0, plants: 0, cells: 0 }, missing: groundMissing(g, (id) => !!options.recipes(id)), forms: {}, drawCalls: 0, triangles: 0, textureMB: (4 * 4 * baked.size * baked.size * 4) / 3 / 1048576 };

  // 1. The floor patch: a grid round the camera, its heights from the land, moved by whole steps.
  let floorMesh: THREE.Mesh | null = null, floorAt = new THREE.Vector2(NaN, NaN);
  const fr = typeof options.floor === 'object' ? options.floor.radius ?? 220 : 220, FN = 176, step = (2 * fr) / FN;
  if (options.floor !== false) {
    const geo = new THREE.PlaneGeometry(2 * fr, 2 * fr, FN, FN).rotateX(-Math.PI / 2);
    floorMesh = new THREE.Mesh(geo, floorMaterial);
    floorMesh.receiveShadow = true; floorMesh.frustumCulled = false; floorMesh.name = 'ground-floor';
    // (drawn after the grass and the plants, so the floor's five texture reads are skipped wherever they hide it: the
    // depth test rejects those pixels before their shader runs)
    floorMesh.renderOrder = 1;
    group.add(floorMesh);
    disposables.push(geo);
    stats.floor = { drawCalls: 1, triangles: FN * FN * 2 };
  }
  const placeFloor = (x: number, z: number) => {
    if (!floorMesh) return;
    const cx = Math.round(x / (step * 4)) * step * 4, cz = Math.round(z / (step * 4)) * step * 4;
    if (cx === floorAt.x && cz === floorAt.y) return;
    floorAt.set(cx, cz);
    const pos = floorMesh.geometry.attributes.position as THREE.BufferAttribute, base = (floorMesh.geometry as THREE.BufferGeometry & { gcBase?: Float32Array });
    base.gcBase ??= Float32Array.from(pos.array as Float32Array);
    const b = base.gcBase;
    for (let i = 0; i < pos.count; i++) { const px = b[i * 3] + cx, pz = b[i * 3 + 2] + cz; pos.setXYZ(i, px, height(px, pz), pz); }
    pos.needsUpdate = true;
    floorMesh.geometry.computeVertexNormals();
  };

  // 2. The cover: a field a grass, by share and patches.
  const fields: GrassField[] = [];
  const cover = g.cover;
  if (cover?.grass.length) {
    const area = options.area ?? [-256, -256, 256, 256];
    const heightMap = options.heightMap ?? (options.height ? bakeHeight(height, [area[0], area[1]], [area[2] - area[0], area[3] - area[1]], 512) : undefined);
    if (heightMap && !options.heightMap) disposables.push(heightMap.texture);
    // (T-978: the patch noise 16 lattice cells across and so 16 patch sizes a repeat, read turned off the axes (the
    // field reads it by place), so its repeat is 48 m for a 3 m patch and runs at a slant: from 25 m up over 20 m it
    // is not found; at 4 cells the pasture's 3 m patches repeated every 12 m)
    const patchiness = cover.patchiness ?? 0.6, scale = cover.scale ?? 6, N = 256, noise = tileNoise((g.seed ?? 1) + 31, N, 16);
    const px = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) px[i] = Math.round(noise[i] * 255);
    const shareTex = new THREE.DataTexture(px, N, N, THREE.RedFormat, THREE.UnsignedByteType);
    shareTex.wrapS = shareTex.wrapT = THREE.RepeatWrapping; shareTex.magFilter = shareTex.minFilter = THREE.LinearFilter; shareTex.needsUpdate = true;
    disposables.push(shareTex);
    const bands = shareBands(coverShares(cover), patchiness), ground = new THREE.Color().setRGB(...baked.meanColour.linear);
    // (T-983: where the floor has a grazing colour the far blades fade to it, as the floor beyond them does)
    const graze = g.floor.graze, groundFar = graze ? ground.clone().lerp(new THREE.Color(graze.colour), Math.min(1, Math.max(0, graze.amount ?? 1))) : ground;
    cover.grass.forEach((s, i) => {
      const r = options.recipes(s.id);
      if (!r) return;
      const one = bands.length === 1;
      const f = createGrassField(normalise(r), {
        radius: options.radius ?? cover.radius ?? 60, density: (cover.density ?? 1) * quality * (one ? 1 : bands[i].most), height: heightMap, mask: options.grassMask,
        // (T-978: where grass grows thin, in patches over litter, its feet take less of the floor's colour: a tuft
        // standing alone on brown leaves read as brown bristles)
        groundColour: ground, groundFarColour: groundFar, groundBlend: 0.8 * Math.sqrt(Math.min(1, cover.amount ?? 1)), wind: options.wind, renderer, clear: options.clear,
        rows: cover.rows, from: cover.from, shadowFilter: options.grassShadow === 'scene' ? undefined : options.grassShadow ?? 'one', heads: cover.heads, topFade: cover.topFade ?? 0.8, farLight: options.farLight ?? 1, headCover: true, share: one ? undefined : { texture: shareTex, period: scale * 16, a: bands[i].a, b: bands[i].b, share: bands[i].share, patchiness, most: bands[i].most, ramp: SHARE_RAMP },
      });
      if (!f) return;
      fields.push(f);
      group.add(f.object);
    });
  }

  // 3. The stood plants, in rings (T-975): near, the plant as grown (`nearDetail`, its own materials); in the middle
  // ring, the plant grown at detail 0.3 with its leaves in the game tier's lite leaf material (@foliage/three/game,
  // createLeafLiteMaterial: Lambert light, the same atlas and wind); beyond that, for a flower, its heads alone as
  // flecks of their colour (createFlecks below) out to its reach. Each hand-over is a per-plant dither over `band`
  // metres, and each plant leaves at its own distance near the reach (world-fade.ts withFade).
  const species: Species[] = [];
  const fadeOf = (m: THREE.Material | THREE.Material[]) => (Array.isArray(m) ? m.forEach((x) => withFade(x)) : withFade(m));
  const nearRing = options.nearRing ?? 3 + 3 * quality;
  const instanced = (lv: Level, part: THREE.Mesh, material: THREE.Material, capacity: number, name: string) => {
    fadeOf(material);
    const mesh = new THREE.InstancedMesh(part.geometry.clone(), material, capacity);
    const fa = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    mesh.geometry.setAttribute(FADE_ATTRIBUTE, fa);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); fa.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = !!options.castShadow; mesh.receiveShadow = true;
    if (part.customDepthMaterial) mesh.customDepthMaterial = withFade(part.customDepthMaterial);
    mesh.name = name;
    // (T-980: the near ring drawn first and the middle ring next, before the grass and the floor, so what they hide is
    // rejected by the depth test; opaque, alpha-tested and dithered, the order changes no pixel's colour)
    mesh.renderOrder = lv.ring === 'near' ? -2 : lv.ring === 'mid' ? -1 : 0;
    lv.meshes.push(mesh); lv.fade.push(fa);
    group.add(mesh);
    disposables.push(mesh.geometry);
  };
  for (const [index, s] of (g.stood ?? []).entries()) {
    const r = options.recipes(s.id);
    if (!r || s.density <= 0) continue;
    const rn = normalise(r);
    // (T-980: a bush or fern in its thinned forms: the detailed plant's own leaves stochastically pruned and enlarged
    // to the ring's triangle budget (growGameLeaf, after Cook, Halstead, Planck and Ebert, "Stochastic Simplification
    // of Aggregate Detail", 2007), the wood at the highest detail that fits; drawn in the same materials as before)
    const thin = options.thin === false ? undefined : { ...GROUND_THIN, ...options.thin }[rn.kind as 'bush' | 'fern'];
    let nearGeo: ReturnType<typeof grow>, midGeo: ReturnType<typeof grow>;
    if (thin) {
      const full = grow({ ...rn, detail: 1 } as Recipe), budget = thin;
      // (flowers enlarged at most twice, as the game tier's far form holds a bush's: a gorse's blossom at 900 triangles,
      // enlarged three times, read as a few pale blots)
      nearGeo = growGameLeaf(rn, { budget: budget[0], from: full, petalMaxScale: 2 }); midGeo = growGameLeaf(rn, { budget: budget[1], from: full, petalMaxScale: 2 });
    } else { nearGeo = grow({ ...rn, detail: options.nearDetail ?? 0.6 } as Recipe); midGeo = grow({ ...rn, detail: 0.3 } as Recipe); }
    // (T-1018: a clipped bush's interior leaves left out of both rings: see shellLeaves)
    const clipped = !!thin && clippedBush(rn);
    if (clipped) { const sh = options.shell ?? GROUND_SHELL; nearGeo = shellLeaves(nearGeo, sh); midGeo = shellLeaves(midGeo, sh); }
    stats.forms![s.id] = { near: nearGeo.stats.triangles, mid: midGeo.stats.triangles, thinned: !!thin };
    // (T-980: a thinned plant's bark baked once into a picture of its own surface and worn in a plain lit material, the
    // game tier's leaf form bark (@foliage/three/game createLeafNearPlant, bark 'baked'): on heather the detailed bark's
    // relief march over hundreds of thin stems was 1.8 ms of each ring, the leaves 0.3)
    // (createLeafNearPlant with `leaf: 'detailed'` keeps the plant's own leaf and petal materials)
    // (the same for a flower's stems: queen anne's lace's stems were 1.2 ms of the hay field's near ring, two plants)
    const { near: bakedNear, nearSize, mid: midBaked } = stoodBark(rn.kind, !!thin, options.logBark);
    // (T-983: a log, limb or root tangle wears its bark baked too, at 1024 near: root-tangle's middle ring was 1.3 ms
    // of the jungle floor and fallen-limb's two rings 1.0 of the autumn floor, nearly all of it the detailed bark's
    // relief march over many thin roots and twigs; `logBark: 'detailed'` keeps the detailed bark near the eye)
    const plantOf = (geo: typeof nearGeo, size: number, bake: boolean) => (bake && geo.parts.bark ? createLeafNearPlant(geo, rn, { leaf: 'detailed', bark: 'baked', renderer, barkSize: size }) : createPlant(geo, rn));
    const near: Level = { plant: plantOf(nearGeo, nearSize, bakedNear), meshes: [], fade: [], tris: nearGeo.stats.triangles, n: 0, ring: 'near', heads: countHeads(nearGeo) };
    // (WebGPU, T-1115: a baked bark is read back asynchronously, and while it waits the renderer still draws into the
    // bake's target; each is awaited before the next bake starts and before anything is drawn. WebGL bakes at once and
    // leaves no promise, so this waits for nothing there)
    await near.plant.userData.barkBake;
    const mid: Level = { plant: plantOf(midGeo, 256, midBaked), meshes: [], fade: [], tris: midGeo.stats.triangles, n: 0, ring: 'mid', heads: countHeads(midGeo) };
    await mid.plant.userData.barkBake;
    const box = new THREE.Box3().setFromObject(near.plant), h = box.max.y - box.min.y;
    const flecks = (s.far ?? (rn.kind === 'flower' ? 'fleck' : 'none')) === 'fleck' && midGeo.parts.petals ? createFlecks(midGeo, rn, cellSeedOf(s.id)) : null;
    // (a flower's flecks carry it further than its plant would go; the plant itself stops at the middle ring's end)
    const reach = (s.reach ?? (flecks ? Math.max(30, standReach(h)) : Math.min(40, standReach(h)))) * (0.75 + 0.25 * quality);
    const midEnd = flecks ? Math.min(reach, 5 + 5 * quality) : reach;
    // (T-991: a line plant's density is a metre of line; its buffers are sized by the plants a square metre it comes to)
    const dA = (r: number) => stoodAreaDensity(s, r);
    const capacity = Math.max(64, Math.ceil(dA(reach) * quality * Math.PI * reach * reach * 0.9));
    const midCap = Math.max(64, Math.ceil(dA(midEnd) * quality * Math.PI * midEnd * midEnd * 0.9));
    const nearCap = Math.max(64, Math.ceil(dA(nearRing + 2) * quality * Math.PI * (nearRing + 2) ** 2 * 1.2));
    const levels = [near, mid];
    const sp: Species = { index, reach, until: Math.min(nearRing, reach * 0.5), band: 1.5, midEnd, levels, capacity, fleck: null };
    // (the lite leaf material where the leaf material carries its wind uniforms; petals and stems keep their own; T-980:
    // with the coverage match for a thinned form's enlarged leaves. The near ring keeps the detailed leaf material: its
    // leaves cost 0.3 ms on the heath, the bark was the cost)
    const liteOf = (name: string, m: THREE.MeshStandardMaterial, geo: typeof nearGeo, which: 'lite' | 'detailed' = options.midLeaf ?? 'detailed', gain = options.liteGain ?? 2.2) => {
      if (name !== 'leaves' || !m.userData?.wind || which === 'detailed') return m;
      const lite = createLeafLiteMaterial(m, LITE_GAIN * gain, undefined, thin ? ((geo as { leafForm?: { leaves?: { scale: number } } }).leafForm?.leaves?.scale ?? 1) : 1);
      disposables.push(lite);
      return lite;
    };
    // (T-1018: a clipped bush's near leaves in the lite material too, by default: see `nearLeaf`)
    const nearLeaf = options.nearLeaf ?? (clipped ? 'lite' : 'detailed');
    for (const [name, part] of Object.entries(near.plant.parts)) if (part) instanced(near, part, liteOf(name, part.material as THREE.MeshStandardMaterial, nearGeo, nearLeaf, options.nearLiteGain ?? GROUND_NEAR_LITE_GAIN), nearCap, `ground-${s.id}-near-${part.name}`);
    for (const [name, part] of Object.entries(mid.plant.parts)) {
      // (a flower's stems, a couple of millimetres thick, are under half a pixel from the middle ring out: left out)
      if (!part || (flecks && name === 'bark')) continue;
      instanced(mid, part, liteOf(name, part.material as THREE.MeshStandardMaterial, midGeo), flecks ? midCap : capacity, `ground-${s.id}-mid-${part.name}`);
    }
    if (flecks) {
      const fl: Level = { plant: mid.plant, meshes: [], fade: [], tris: flecks.triangles, n: 0, ring: 'far', heads: flecks.heads };
      const holder = new THREE.Mesh(flecks.geometry, flecks.material);
      instanced(fl, holder, flecks.material, capacity, `ground-${s.id}-far-flecks`);
      disposables.push(flecks.geometry, flecks.material);
      sp.fleck = fl;
    }
    species.push(sp);
  }
  // T-982: the litter banked at the feet of the cleared discs (trunks, rocks): the floor's litter with the largest share
  // grown at detail 0.4, one instance a disc, so where a trunk meets the floor there are leaves lying against it and
  // not a hard line. Its triangles count once a disc, at most 8 discs.
  const bankIds = [...g.floor.litter].sort((a, b) => b.share - a.share).map((s) => s.id).filter((id) => options.recipes(id));
  let bank: { plant: Plant; meshes: THREE.InstancedMesh[]; reach: number; tris: number } | null = null;
  if (options.bank !== false && bankIds.length) {
    const rn = normalise(options.recipes(bankIds[0])!), geo = grow({ ...rn, detail: 0.4 } as Recipe), plant = createPlant(geo, rn);
    const box = new THREE.Box3().setFromObject(plant), reach = Math.max(0.1, -box.min.x, box.max.x, -box.min.z, box.max.z);
    bank = { plant, meshes: [], reach, tris: geo.stats.triangles };
    for (const part of Object.values(plant.parts)) {
      if (!part) continue;
      const mesh = new THREE.InstancedMesh(part.geometry, part.material as THREE.Material, 8);
      mesh.count = 0; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.visible = false; mesh.name = `ground-bank-${part.name}`;
      bank.meshes.push(mesh); group.add(mesh);
    }
  }
  const placeBanks = (discs: GrassFieldClear[]) => {
    setGroundFeet(floorMaterial, discs);
    if (!bank) return;
    const n = Math.min(8, discs.length), m = new THREE.Matrix4(), qq = new THREE.Quaternion();
    for (let i = 0; i < n; i++) {
      const d = discs[i], s = (2.4 * d.radius) / bank.reach;
      m.compose(new THREE.Vector3(d.x, height(d.x, d.z) - 0.01, d.z), qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (d.x * 7.31 + d.z * 3.17) % (Math.PI * 2)), new THREE.Vector3(s, s * 1.5, s));
      for (const mesh of bank.meshes) mesh.setMatrixAt(i, m);
    }
    for (const mesh of bank.meshes) { mesh.count = n; mesh.visible = n > 0; mesh.instanceMatrix.needsUpdate = true; }
  };
  placeBanks(options.clear ?? []);
  const maxReach = species.reduce((m, s) => Math.max(m, s.reach), 0);
  const fleckMats = species.flatMap((sp) => (sp.fleck ? [sp.fleck.meshes[0].material as THREE.Material] : [])), bufferSize = new THREE.Vector2();

  // The cells: laid out lazily, nearest first, a few a frame; kept while near.
  const cells = new Map<string, StandCell[]>();
  const land = { height, masks: options.masks };
  let clear = options.clear ?? [];
  const eye = new THREE.Vector3(), lastEye = new THREE.Vector3(Infinity, 0, 0), lastDir = new THREE.Vector3(), dir = new THREE.Vector3();
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), cellBox = new THREE.Box3();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let pending = true;
  const near0: { d: number; x: number; y: number; z: number; yaw: number; sc: number; out: number }[] = [];
  const hashRank = (a: number, b: number) => { let h = (Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b)) >>> 0; h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
  const fill = (camera: THREE.Camera) => {
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
    const c0x = Math.floor(eye.x / STAND_CELL), c0z = Math.floor(eye.z / STAND_CELL), cr = Math.ceil(maxReach / STAND_CELL) + 1;
    // (new cells, nearest first, at most six a frame so a walk never stalls on layout)
    const want: [number, number, number][] = [];
    for (let j = -cr; j <= cr; j++) for (let i = -cr; i <= cr; i++) {
      const cx = c0x + i, cz = c0z + j, d = Math.hypot((cx + 0.5) * STAND_CELL - eye.x, (cz + 0.5) * STAND_CELL - eye.z) - STAND_CELL * 0.71;
      if (d < maxReach && !cells.has(`${cx},${cz}`)) want.push([d, cx, cz]);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cz] of want.slice(0, 6)) cells.set(`${cx},${cz}`, standCell(g, cx, cz, land, quality));
    pending = want.length > 6;
    for (const key of [...cells.keys()]) { const [cx, cz] = key.split(',').map(Number); if (Math.hypot((cx + 0.5) * STAND_CELL - eye.x, (cz + 0.5) * STAND_CELL - eye.z) > maxReach + STAND_CELL * 3) cells.delete(key); }
    stats.stood = { drawCalls: 0, triangles: 0, plants: 0, cells: cells.size };
    stats.rings = { near: { drawCalls: 0, triangles: 0, plants: 0, heads: 0 }, mid: { drawCalls: 0, triangles: 0, plants: 0, heads: 0 }, far: { drawCalls: 0, triangles: 0, plants: 0, heads: 0 } };
    const fl = species.find((x) => x.fleck) ?? species[0];
    if (fl) stats.radii = { near: fl.until, mid: fl.midEnd, reach: fl.reach };
    for (const sp of species) {
      const all = sp.fleck ? [...sp.levels, sp.fleck] : sp.levels;
      for (const lv of all) lv.n = 0;
      const put = (lv: Level, x: number, y: number, z: number, yaw: number, sc: number, fade: number) => {
        if (lv.n >= lv.meshes[0].instanceMatrix.count) return;
        m4.compose(v3.set(x, y, z), q.setFromAxisAngle(up, yaw), s3.set(sc, sc, sc));
        for (let k = 0; k < lv.meshes.length; k++) { lv.meshes[k].setMatrixAt(lv.n, m4); lv.fade[k].setX(lv.n, fade); }
        lv.n++;
      };
      // (two levels handed over across a band: the outer one fades in as the inner fades out, pixel for pixel)
      const pair = (a: Level, b: Level | null, d: number, at: number, x: number, y: number, z: number, yaw: number, sc: number, out: number) => {
        const t = (d - (at - sp.band / 2)) / sp.band;
        if (t <= 0 || !b) return put(a, x, y, z, yaw, sc, out > 0 ? out : 0), true;
        if (t >= 1) return false;
        put(a, x, y, z, yaw, sc, Math.max(t, out)); put(b, x, y, z, yaw, sc, out > 0 ? out : -t);
        return true;
      };
      // (T-980: the plants gathered from the cells in view and drawn nearest first, so the depth test rejects what the near
      // ones hide before its shader runs: alpha-tested leaves knee-deep round the eye are drawn over each other many times
      // a pixel, and in cell order the far ones went first)
      near0.length = 0;
      for (const [key, cell] of cells) {
        const c = cell[sp.index];
        if (!c || !c.count) continue;
        const [cx, cz] = key.split(',').map(Number);
        cellBox.min.set(cx * STAND_CELL - 1, -Infinity, cz * STAND_CELL - 1); cellBox.max.set((cx + 1) * STAND_CELL + 1, Infinity, (cz + 1) * STAND_CELL + 1);
        let ylo = Infinity, yhi = -Infinity;
        for (let i = 0; i < c.count; i++) { ylo = Math.min(ylo, c.positions[i * 3 + 1]); yhi = Math.max(yhi, c.positions[i * 3 + 1]); }
        cellBox.min.y = ylo - 0.5; cellBox.max.y = yhi + 3;
        if (!frustum.intersectsBox(cellBox)) continue;
        for (let i = 0; i < c.count; i++) {
          const x = c.positions[i * 3], y = c.positions[i * 3 + 1], z = c.positions[i * 3 + 2], d = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
          if (d > sp.reach) continue;
          let gone = false;
          for (const cl of clear) if (Math.hypot(x - cl.x, z - cl.z) < cl.radius) { gone = true; break; }
          if (gone) continue;
          // (each plant's own distance at which it is gone, over the last third of the reach; it thins away over 1.5 m)
          const rank = hashRank(c.seed[i], sp.index), end = sp.reach * (0.67 + 0.33 * rank), out = Math.min(1, Math.max(0, (d - (end - 1.5)) / 1.5));
          if (out >= 1) continue;
          near0.push({ d, x, y, z, yaw: c.yaw[i], sc: c.scale[i], out });
        }
      }
      near0.sort((a, b) => a.d - b.d);
      {
        for (const { d, x, y, z, yaw, sc, out } of near0) {
          if (options.ring) { put(sp.levels[options.ring === 'near' ? 0 : 1], x, y, z, yaw, sc, 0); continue; }
          if (pair(sp.levels[0], sp.levels[1], d, sp.until, x, y, z, yaw, sc, out)) continue;
          if (!sp.fleck) { put(sp.levels[1], x, y, z, yaw, sc, out > 0 ? out : 0); continue; }
          if (pair(sp.levels[1], sp.fleck, d, sp.midEnd, x, y, z, yaw, sc, out)) continue;
          put(sp.fleck, x, y, z, yaw, sc, out > 0 ? out : 0);
        }
      }
      for (const lv of all) {
        for (let k = 0; k < lv.meshes.length; k++) { const m = lv.meshes[k]; m.count = lv.n; m.instanceMatrix.needsUpdate = true; lv.fade[k].needsUpdate = true; m.visible = lv.n > 0; }
        if (lv.n) {
          stats.stood.drawCalls += lv.meshes.length; stats.stood.triangles += lv.n * lv.tris; stats.stood.plants += lv.ring === 'far' ? 0 : lv.n;
          const ring = stats.rings![lv.ring]; ring.drawCalls += lv.meshes.length; ring.triangles += lv.n * lv.tris; ring.plants += lv.n; ring.heads += lv.n * lv.heads;
        }
      }
    }
  };

  const cover1: GroundCover = {
    object: group, baked, floorMaterial, textures, fields, stats,
    update(camera, time, strength = 0.35) {
      camera.updateMatrixWorld();
      camera.getWorldPosition(eye);
      camera.getWorldDirection(dir);
      placeFloor(eye.x, eye.z);
      stats.grass = { drawCalls: 0, triangles: 0 };
      for (const f of fields) { f.update(camera, time, strength); stats.grass.drawCalls += f.stats.drawn.drawCalls; stats.grass.triangles += f.stats.drawn.triangles; }
      if (species.length && (pending || eye.distanceTo(lastEye) > 0.25 || dir.dot(lastDir) < 0.9995)) { fill(camera); lastEye.copy(eye); lastDir.copy(dir); }
      for (const sp of species) for (const lv of sp.levels) lv.plant.update(motionOff() ? 0 : time, strength);
      if (fleckMats.length && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
        const px = (2 * Math.tan(((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360)) / Math.max(1, renderer.getDrawingBufferSize(bufferSize).y);
        for (const m of fleckMats) (m.userData.gcPix as { value: number }).value = px;
      }
      const banks = bank && bank.meshes[0]?.visible ? { drawCalls: bank.meshes.length, triangles: bank.meshes[0].count * bank.tris } : { drawCalls: 0, triangles: 0 };
      stats.bank = banks;
      stats.drawCalls = stats.floor.drawCalls + stats.grass.drawCalls + stats.stood.drawCalls + banks.drawCalls;
      stats.triangles = stats.floor.triangles + stats.grass.triangles + stats.stood.triangles + banks.triangles;
    },
    setClear(discs) { clear = discs; for (const f of fields) f.setClear(discs); placeBanks(discs); lastEye.set(Infinity, 0, 0); },
    dispose() {
      fields.forEach((f) => f.dispose());
      for (const sp of species) for (const lv of sp.levels) lv.plant.dispose();
      bank?.plant.dispose();
      disposables.forEach((d) => d.dispose());
      group.clear();
    },
  };
  return cover1;
}
