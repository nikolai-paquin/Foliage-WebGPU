// The grass field (@foliage/three/field): a grass recipe drawn as tufts over a whole landscape round the camera, for
// an open world, in a few draw calls and with no work on the page's thread as the camera moves.
//
// How it works. Tufts stand on a square grid of cells. Each layer of the field is a fixed set of instances, each
// holding only its cell's offset from the camera's cell, within a disc of the layer's reach; the vertex shader adds
// the camera's cell, so the disc of cells moves with the camera a whole cell at a time (nested grids centred on the
// viewer, as in Losasso and Hoppe, "Geometry Clipmaps: Terrain Rendering Using Nested Regular Grids", SIGGRAPH 2004).
// A tuft's place inside its cell, its turn, height, colour and the distance at which it fades all come from a hash
// of its WORLD cell, so a tuft never moves or changes as the camera moves: the instance drawing it changes, the tuft
// does not, and cells join or leave the disc only past the reach, where their tufts have already shrunk to nothing.
// Each layer's disc is cut into six sectors and a core round the camera, one draw each; a sector outside the
// camera's view is not drawn (a test of directions on the CPU, a few dozen a frame). The hash is pcg3d (Jarzynski and Olano, "Hash Functions for
// GPU Rendering", Journal of Computer Graphics Techniques 9(3), 2020), mirrored in TypeScript (tuftHash) for tests.
//
// Near the camera the cells are small (0.1 m) and the tufts as dense as the detailed sward (T-965, layerPlan); each
// layer out has cells 2.5 times the size and fewer, wider, simpler blades, and the hand-over between layers is a
// cross-fade blade by blade, as is the outer edge: every blade has its own distance at which it narrows away, so the
// field thins out instead of ending in a line, and nothing pops (after Pelzer, "Rendering Countless Blades of Waving Grass", GPU Gems ch. 7, 2004, for
// tufts of simple blades waving by a travelling wave; and Jahrmann and Wimmer, "Responsive Real-Time Grass Rendering
// for General 3D Scenes", I3D 2017, for blades as curved strips culled and thinned by distance).
//
// The ground: a height texture (or an analytic height function baked into one by bakeHeight) with a world-to-texture
// transform, read with exact bilinear filtering in the vertex shader; its slope tilts each tuft and bends its shading
// normal toward the ground's. A density mask and a tint texture on the same kind of transform thin the tufts (a
// stable hash per cell against the mask's value) and multiply their colour.
//
// The look comes from the grass recipe: the blades' colour from root to tip, per-blade hue and value, dry straw
// blades, height and its variation, width, lean and curl, seed heads (as a stalk with a head, at the recipe's share).
// Shading is three.js's Lambert (so fog, lights and received shadows work as they do everywhere) with the colour
// worked out per pixel from the blade's place along its length, and a light-through term toward the sun.
import * as THREE from 'three';
import { createRandom, normalise, type Recipe } from '@foliage/core';
import { createWindUniforms, updateWind, motionOff, gpuHooks, type WindUniforms } from './index';

/** A texture laid over the world: `min` is the world (x, z) of its first texel's corner, `size` the world extent it
 * covers (metres). Outside it the texture's edge texels are used (clamped). */
export interface FieldMap {
  texture: THREE.Texture;
  min?: [number, number];
  size?: [number, number];
}

/** A height texture: one channel (red), read unfiltered with texelFetch and filtered bilinearly in the shader, so a
 * 32-bit float texture (RedFormat, FloatType) gives exact heights; height = red * scale + offset (metres). Texel
 * centres sit at min + (i + 0.5) * size / width. */
export interface HeightMap extends FieldMap { scale?: number; offset?: number }

export interface GrassFieldOptions {
  /** How far out the field reaches from the camera (m, default 60). */
  radius?: number;
  /** Tufts a square metre, a multiple of the default (1: a tuft every 0.2 m near the camera). */
  density?: number;
  /** Within this distance (m) no blade is thinned or shrunk by the layers' hand-over (default 2.4). At 4 the near
   * layer reaches 6.7 m and the field costs about 1.1 ms more at 1920 x 1080 @2 (T-970: meadow 2.87 against 1.78 ms,
   * over the 2.0 ms budget), so 2.4 stays. */
  fullRadius?: number;
  /** The share of the radius over which the outer edge thins out (0.05..1, default 0.4). */
  fade?: number;
  /** The ground's height. Without it the field is flat at y = 0. */
  height?: HeightMap;
  /** Where grass grows: the red channel, 0 none .. 1 full (default everywhere); its own transform or the height's. */
  mask?: FieldMap;
  /** A colour multiplied into the blades (white: the recipe's own colour); its own transform or the height's. */
  tint?: FieldMap;
  /** The colour of the ground the tufts stand on (default the recipe's fieldGroundColour): blended into the blades'
   * feet so they sit on it (`groundBlend`, 0..1, default 0.8), and into the whole tuft toward the outer edge, so the
   * thinning ring ends in the ground's colour and not in a band of separate dark tufts. */
  groundColour?: THREE.ColorRepresentation;
  /** T-983: the colour the far blades fade to by distance and at a grazing angle (default groundColour): the floor as
   * seen there (a ground's floor.graze). */
  groundFarColour?: THREE.ColorRepresentation;
  groundBlend?: number;
  /** Shared wind uniforms (a Plant's `wind`, or createWindUniforms that the host updates with updateWind), so the
   * grass moves with the trees. Without them the field keeps its own, set in update() from the recipe's motion. */
  wind?: WindUniforms;
  /** Whether the tufts receive shadows (default true). They never cast them: a million small triangles in the
   * shadow map would cost more than the field, and the sward's own shade is drawn as a darkening down the blade. */
  receiveShadow?: boolean;
  /** Whether update() hides the sectors out of the camera's view (default true; false for a field seen by more
   * than the one camera given to update, as by a mirror or a second view). */
  cull?: boolean;
  /** When given, checked for what the field needs (vertex texture fetch); null is returned without it. Its drawing
   * buffer's height also sets how wide a far blade may be on screen (CAP_PX); without it 2160 pixels are assumed. */
  renderer?: THREE.WebGLRenderer;
  /** Discs where no grass grows (trunks, rocks, a post): up to 8; setClear changes them. */
  clear?: GrassFieldClear[];
  /** T-974: this field is one of several grasses mixed by share and patches (createGroundCover in
   * @foliage/three/ground makes one field a grass). Without it the field is drawn as before, its shader unchanged. */
  share?: GrassFieldShare;
  /** T-978: a sown crop: the tufts drawn into rows `spacing` metres apart running at `angle` (degrees from +x), each
   * tuft pulled `pull` (0..1, default 0.85) of the way onto its row's line, so the field's density is kept and the
   * ground shows between the rows. Without it the shader is unchanged. */
  rows?: { spacing: number; angle: number; pull?: number; width?: number };
  /** T-993: the field starts this far from the eye (m; default 0): its blades come in one by one over the third inside
   * it and the layers wholly inside it are not drawn, for a crop whose plants stand as stood plants near the eye (a
   * maize field's stalks to 18 m). With it the shader takes one more uniform; without it the field is as before. */
  from?: number;
  /** T-980: the share of the detailed patch's seed heads drawn as cards (0..1, default 1); the rest of their pale shows
   * as the haze on the blades' tips (fieldHaze), as where a layer's cap leaves fewer. The heads' cards are most of a
   * dense crop's cost near the eye: a wheat field's near layer, 0 to 4 m, drew 766 ears a square metre at 2.0 ms of
   * a 1080p frame, its blades 0.1. */
  heads?: number;
  /** T-980: how far the layers beyond the near one go over to `groundColour` when seen steeply from above, 0..1
   * (default 0): their wide blades read as coarse strokes from a height, where the floor's picture holds the grain. */
  topFade?: number;
  /** T-996: how the tufts read the shadows they receive, where the renderer draws shadows (PCF): unset (the default)
   * the scene's own filter, as every other surface; 'one' one hardware-compared fetch a pixel (2 x 2 texels weighted,
   * an edge one texel wide) in place of three's five; 'vertex' that fetch made once a vertex in the layers beyond the
   * near one (the sun's shadow only). Without it, or with no shadows drawn, the program text is unchanged. */
  shadowFilter?: 'one' | 'far' | 'vertex';
  /** T-998: how far a blade's shading normal goes over to the ground's as it goes over to `groundFarColour` by
   * distance and at a grazing angle, 0..1 (default 0, compiled out). At 1 a wholly faded blade is lit as the floor
   * beside it is, so where the far blades take the floor's colour they also take its brightness: with the blade's own
   * normal (mostly sideways) a faded far blade came out about four fifths of the floor's brightness, and the grass
   * darkened ring by ring past 15 m (meadow 71 to 48 in sRGB luma by 45 m, over a floor of 61). Also reads each layer's
   * colour at the depth into the sward the near layer would show (seenDepthOf), against the step at each hand-over.
   * Off in createGroundCover until it meets the ring targets (T-998). */
  farLight?: number;
  /** T-999: the seed heads a layer does not draw as cards shown on its blades' tips by how many of them the eye's
   * ray passes at its angle to the ground (headCoverOf), not by their share of the sward seen from above: at eye
   * height the heads stand over the leaves and close the view past 10 m. Without it the hay field's sward came out 87
   * (sRGB luma) at 10 to 12.5 m where the second layer's cards end and fell to 70 by 30 m under the weak haze that
   * replaced them. Default off, compiled out (the program text unchanged); createGroundCover sets it. */
  headCover?: boolean;
  /** T-1000: the share of a full sward of this recipe the tufts stand for, 0.05..1 (a ground's cover density): the far
   * layers are planned to keep the cover the eye sees through a sward that thin, their blades widened where their
   * triangles run out (layerPlan). Default unset: the plan, and so the geometry, as before. */
  holdCover?: number;
}

/** One grass's part of a mix (see shareBands in @foliage/core/ground): a tiling patch-noise texture (red, 0..1, its
 * values evenly spread) laid `period` metres a repeat, this grass's band [a, b] of its values, its share, the
 * patchiness and the most its weight reaches. A tuft stands where a hash of its cell is under weight / most, so the
 * field's `density` should be the cover's density times `most`: the mix then costs about what one field does. */
export interface GrassFieldShare { texture: THREE.Texture; period: number; a: number; b: number; share: number; patchiness: number; most: number; ramp: number }

/** A disc cleared of grass: within `radius` (m) of (x, z) no tuft stands; over `soft` (m, default 0.3) beyond it
 * the tufts come back, lower and thinner, so the grass parts round a trunk rather than ending in a ring. Tested per
 * tuft in the vertex shader against every disc (a few instructions each; nothing when there are none). */
export interface GrassFieldClear { x: number; z: number; radius: number; soft?: number }

export interface GrassFieldStats {
  /** Draw calls with every sector in view (six a layer, and the near layer's core; twice that in the layers with
   * seed heads, which are a mesh of their own); `update` hides those out of view. */
  drawCalls: number;
  /** Triangles with every sector in view (tufts thinned by distance or the mask collapse to points, still counted). */
  triangles: number;
  instances: number;
  /** After the last update: the sectors in view, their draw calls and triangles. */
  drawn: { drawCalls: number; triangles: number };
  layers: { cell: number; reach: number; tufts: number; blades: number; segments: number; bladeWidth: number; trianglesPerTuft: number; heads: number; headTriangles: number }[];
}

export interface GrassField {
  object: THREE.Group;
  /** Moves the field with the camera, hides the sectors out of its view and, when the field keeps its own wind, sets
   * the wind for time t (seconds) and a strength 0..1 (default 0.35). A few uniforms and a few dozen tests of direction. */
  update(camera: THREE.Camera, time: number, strength?: number): void;
  dispose(): void;
  /** Sets the discs cleared of grass (up to 8; the rest ignored). */
  setClear(discs: GrassFieldClear[]): void;
  stats: GrassFieldStats;
  /** The uniforms every layer shares (read-only use: for a host that wants to read the field's settings). */
  uniforms: Record<string, { value: unknown }>;
}

// ---------------------------------------------------------------------------------------------------------------
// The hash (pcg3d), mirrored in GLSL below. Cells are offset by 2^20 so negative cells are whole positive numbers.

export const CELL_OFFSET = 1 << 20;

/** pcg3d of Jarzynski and Olano 2020: three 32-bit words in, three out. */
export function pcg3d(x: number, y: number, z: number): [number, number, number] {
  x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
  y = (Math.imul(y, 1664525) + 1013904223) >>> 0;
  z = (Math.imul(z, 1664525) + 1013904223) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0; y = (y + Math.imul(z, x)) >>> 0; z = (z + Math.imul(x, y)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0; y = (y + Math.imul(z, x)) >>> 0; z = (z + Math.imul(x, y)) >>> 0;
  return [x, y, z];
}

/** A world cell's six numbers in [0, 1): its tuft's place in the cell (two), turn, fade, mask and look hashes. The
 * same as the shader's. */
export function tuftHash(cx: number, cz: number, layer: number, seed: number): number[] {
  const ux = (cx + CELL_OFFSET) >>> 0, uz = (cz + CELL_OFFSET) >>> 0, s = (seed * 16 + layer) >>> 0;
  const a = pcg3d(ux, uz, s), b = pcg3d(ux, uz, (s ^ 0x5bd1e995) >>> 0);
  return [...a, ...b].map((v) => (v >>> 8) / 16777216);
}

/** The world cell an instance draws: the camera's cell plus the instance's offset. (Everything about the tuft comes
 * from the world cell, so which instance draws it does not matter.) The same as the shader's. */
export const worldCell = (offset: number, cameraCell: number) => cameraCell + offset;

/** The sectors a layer's disc is cut into, one draw call each. */
export const SECTORS = 6;

/** Cells round the camera's own (this many each way) always drawn, in a core of their own: a tuft close by can lean
 * into view from any side, and looking down the view takes in every direction near the feet. */
export const CORE = 4;

/** A layer's cells, as offsets from the camera's cell, cut into sectors by the direction of the cell's middle (lists
 * 0..SECTORS-1) and the core round the camera (list SECTORS): every cell that may hold a tuft within `reach` of a
 * camera anywhere in its own cell. */
export function sectorCells(reach: number, cell: number): number[][] {
  const m = Math.ceil(reach / cell) + 2, out: number[][] = Array.from({ length: SECTORS + 1 }, () => []);
  for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) {
    if (Math.abs(i) <= CORE && Math.abs(j) <= CORE) { out[SECTORS].push(i, j); continue; }
    // (the nearest a tuft of cell i can be to a camera in cell 0: whole cells between them)
    const dx = Math.max(0, Math.abs(i + 0.5) - 1.5) * cell, dz = Math.max(0, Math.abs(j + 0.5) - 1.5) * cell;
    if (dx * dx + dz * dz > reach * reach) continue;
    const a = Math.atan2(j + 0.5, i + 0.5);
    out[Math.min(SECTORS - 1, Math.floor(((a + Math.PI) / (2 * Math.PI)) * SECTORS))].push(i, j);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the recipe.

/** What the field takes from a grass recipe. */
export function fieldLook(recipe: Recipe) {
  const r = normalise(recipe) as Recipe;
  const st = r.structure as unknown as Record<string, number | string>;
  const num = (k: string, d: number) => (typeof st[k] === 'number' ? (st[k] as number) : d);
  const su = r.surface as unknown as Record<string, string | number | undefined>;
  const headOwn = typeof su.headColour === 'string' && su.headColour !== '#000000';
  const straw = (su.straw as string) ?? '#b9a46a';
  // (seed heads a square metre: the detailed patch's over the share of its disc it fills, 0.6 (core grass.ts's
  // rim); the field's panicles are airy sprays as the detailed ones are, T-965)
  const R = num('patchRadius', 0.5), head = String(st.head ?? 'panicle');
  // (T-991: a cob crop, maize, stands on its stalk: the detailed patch is 2.2 m tall for a height of 1.25, its leaves
  // borne up a cane to about 1.7 times the height, where the field's blades rise from the ground and, bent and curled,
  // came to knee height. The field draws a cob crop's blades at 1.7 times the height, upright and less curled.)
  const cob = head === 'cob';
  return {
    height: num('height', 0.4) * (cob ? 1.7 : 1), heightVary: num('heightVary', 0.4), width: num('width', 0.005), lean: cob ? Math.min(0.08, num('lean', 0.3)) : num('lean', 0.3),
    curl: cob ? Math.min(0.3, num('curl', 0.2)) : num('curl', 0.2), clumping: num('clumping', 0.5), dryness: num('dryness', 0), density: num('density', 3000),
    spike: num('spike', 0), spikeletSize: num('spikeletSize', 1), plume: num('plume', 0),
    headsPerM2: head === 'cob' ? 0 : num('seedHeads', 0) / (0.6 * Math.PI * R * R),
    head, cushion: num('cushion', 0),
    leaf: (su.leaf as string) ?? '#4b7a2e', straw, headColour: headOwn ? (su.headColour as string) : straw, headOwn,
    variation: typeof su.leafVariation === 'number' ? su.leafVariation : 0.35,
    sway: r.motion?.sway ?? 1, stiffness: r.motion?.stiffness ?? 0.5, seed: r.seed ?? 1,
  };
}
export type FieldLook = ReturnType<typeof fieldLook>;
/** The seed the field's hash takes (the recipe's, kept to 24 bits so the shader's float uniform holds it exactly). */
export const fieldSeed = (look: FieldLook) => (look.seed >>> 0) & 0xffffff;

// ---------------------------------------------------------------------------------------------------------------
// One layer's tuft: plain arrays, so the tests read them without a GPU.

export interface TuftArrays {
  position: Float32Array; normal: Float32Array;
  /** Per vertex: place along the blade (0 root .. 1 tip), the blade's tint (0..0.8 green, 0.86..1 dry), and 0 on a
   * blade, 1 + 2j on seed head j's stalk and 2 + 2j on the head itself (buildHeads; shown only in the tufts that
   * carry it). */
  blade: Float32Array;
  /** Per vertex: the blade's rank in the tuft, 0..1, in a seeded shuffled order: the order in which the blades of a
   * tuft go as the tuft fades (each tuft turns it by its own hash, so neighbouring tufts lose different blades). */
  rank: Float32Array;
  /** Per vertex: its offset (x, z) from the blade's middle line across the width (0 at a tip and on seed heads), so a
   * fading blade narrows about its line rather than shrinking toward its root: only its edges' pixels change. */
  side: Float32Array;
  index: Uint16Array;
  triangles: number;
}

/** A tuft of `count` blades spread over a disc of radius `spread`, each of `segs` segments (the last a point); blade
 * widths `width`. (Seed heads are a geometry of their own, buildHeads, drawn by a material of their own.) The blades' heights, lean, curl, dryness and tints are drawn from the
 * recipe as the detailed grass draws them (core grass.ts), from core's seeded generator. */
export function buildTuft(look: FieldLook, count: number, segs: number, spread: number, width: number, seedPath: string, clumping = look.clumping): TuftArrays {
  const rng = createRandom(look.seed, seedPath);
  const P: number[] = [], N: number[] = [], B: number[] = [], K: number[] = [], W: number[] = [], I: number[] = [];
  const H = look.height, RAD = Math.PI / 180;
  // (the blades' ranks: 0..count-1 shuffled (Fisher and Yates), as shares (k + 0.5) / count; heads after the blades)
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) { const j = Math.floor(rng.float() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let rank = 0;
  const strip = (x: number, z: number, h: number, dx: number, dz: number, tilt: number, curl: number, w: number, tint: number, head: number, ns: number) => {
    const sx = -dz, sz = dx, start = P.length / 3;
    // (a quadratic Bezier from the root through v1 to the tip, as Jahrmann and Wimmer 2017 shape a blade: the tip
    // leaned out by the tilt and pulled down by the curl, v1 above the root, the polygon scaled so the curve is h
    // long; the same shape the detailed grass gives its blades)
    const at = Math.min(tilt, 85 * RAD), reach = Math.sin(at) * (1 + curl * 0.35), rise = Math.max(0.05, Math.cos(at) - curl * 0.6);
    let t2x = reach, t2y = rise, t1x = 0.08 * curl, t1y = Math.max(1 - reach, 0.05 * Math.max(reach, 1)) + curl * 0.3;
    const L0 = Math.hypot(t2x, t2y), L1 = Math.hypot(t1x, t1y) + Math.hypot(t2x - t1x, t2y - t1y), r = 1 / ((2 * L0 + L1) / 3);
    t2x = t1x * r + (t2x - t1x) * r; t2y = t1y * r + (t2y - t1y) * r; t1x *= r; t1y *= r;
    for (let i = 0; i <= ns; i++) {
      const s = i / ns;
      const px = 2 * s * (1 - s) * t1x + s * s * t2x, py = 2 * s * (1 - s) * t1y + s * s * t2y;
      const gx = 2 * (1 - s) * t1x + 2 * s * (t2x - t1x), gy = 2 * (1 - s) * t1y + 2 * s * (t2y - t1y), a = Math.atan2(gx, gy);
      // (a blade narrows to its tip; widest a little above the root, as a grass leaf is; a single triangle keeps its
      // whole width at the root, so its area is the blade's)
      const hw = i === ns ? 0 : ns === 1 ? 0.5 * w * 1.15 : 0.5 * w * (0.8 + 0.2 * Math.min(1, s * 4)) * (1 - 0.8 * s ** 1.6);
      const cx = x + dx * px * h, cy = py * h, cz = z + dz * px * h;
      // (the face's normal: across the blade's tangent and its width, turned upward)
      const nx = -dx * Math.cos(a), ny = Math.sin(a), nz = -dz * Math.cos(a);
      if (i === ns) { P.push(cx, cy, cz); N.push(nx, ny, nz); B.push(1, tint, head); K.push(rank); W.push(0, 0); }
      else {
        P.push(cx - sx * hw, cy, cz - sz * hw, cx + sx * hw, cy, cz + sz * hw);
        N.push(nx, ny, nz, nx, ny, nz); B.push(s, tint, head, s, tint, head); K.push(rank, rank); W.push(-sx * hw, -sz * hw, sx * hw, sz * hw);
      }
    }
    for (let i = 0; i < ns; i++) {
      const l = start + i * 2, rr = l + 1;
      if (i === ns - 1) I.push(l, rr, start + ns * 2);
      else I.push(l, rr, l + 3, l, l + 3, l + 2);
    }
  };
  for (let i = 0; i < count; i++) {
    rank = (order[i] + 0.5) / count;
    // (blades crowd toward the tuft's middle as the recipe's clumping says)
    const rr = spread * Math.sqrt(rng.float()) * (1 - 0.5 * clumping), ra = rng.range(0, Math.PI * 2);
    const x = Math.cos(ra) * rr, z = Math.sin(ra) * rr;
    // (where the blade stands in its clump, 0 middle .. 1 edge, as the detailed grass's clumps spread)
    const inClump = Math.sqrt(rng.float());
    // (dry grass stands lower than its height says: fitted, T-959, to the detailed savanna grass and dry tuft, whose
    // straw blades fall over further than this simpler blade does)
    const h = H * Math.max(0.15, (1 + look.heightVary * 0.4 * Math.max(-1.6, Math.min(1.6, rng.gaussian()))) * (1 - 0.25 * look.clumping * inClump) * 0.93 * (1 - 0.12 * look.dryness));
    // (lean: out from the tuft's middle, plus a random part)
    const la = Math.atan2(z, x) * look.clumping + rng.range(0, Math.PI * 2) * (1 - look.clumping * 0.5);
    const dry = rng.chance(look.dryness);
    const tilt = ((6 + look.lean * 58) * rng.range(0.35, 1.3) + 28 * look.clumping * inClump + (dry ? 22 : 0)) * RAD;
    const curl = Math.min(1.3, look.curl * rng.range(0.3, 1.3) + (dry ? 0.25 : 0));
    const tint = dry ? rng.range(0.86, 1) : rng.range(0, 0.8);
    strip(x, z, h, Math.cos(la), Math.sin(la), tilt, curl, width * rng.range(0.75, 1.25) * (dry ? 0.85 : 1), tint, 0, segs);
  }
  return { position: new Float32Array(P), normal: new Float32Array(N), blade: new Float32Array(B), rank: new Float32Array(K), side: new Float32Array(W), index: new Uint16Array(I), triangles: I.length / 3 };
}

// ---------------------------------------------------------------------------------------------------------------
// The layers: how big their cells are, how far they reach, and their tufts.

export interface FieldLayer { cell: number; reach: number }

/** Cells and reach grow 2.5 times a layer out. */
export const LAYER_STEP = 2.5;

/** The field's layers for a radius and density. Near: cells 0.1 m / sqrt(density) to max(4 m, radius / 2.5^3,
 * fullRadius / 0.6); each layer out cells and reach 2.5 times larger, the last reaching the radius; four layers at
 * most (radius 60: 0.1 m cells to 4 m, 0.25 to 10, 0.625 to 25, 1.5625 to 60). */
export function fieldLayers(radius: number, density = 1, fullRadius = 2.4): FieldLayer[] {
  const R = Math.max(4, radius), c0 = 0.1 / Math.sqrt(Math.max(0.05, density)), S = LAYER_STEP;
  let r0 = Math.max(4, R / S ** 3, fullRadius / 0.6);
  const L = Math.max(1, Math.min(4, Math.ceil(Math.log(R / Math.min(R, r0)) / Math.log(S) - 1e-6) + 1));
  r0 = Math.min(R, Math.max(r0, R / S ** (L - 1)));
  return Array.from({ length: L }, (_, k) => ({ cell: c0 * S ** k, reach: k === L - 1 ? R : r0 * S ** k }));
}

/** One layer's tuft plan for a recipe: blades a tuft, their segments and width, seed heads.
 *
 * The aim is the detailed plant's cover seen from eye height. The detailed sward's blades a square metre times their
 * width (A = density x width, metres of blade across a square metre of ground) sets how much of the view its blades
 * fill: looking down at a slant through a sward of height h, the chance of seeing ground falls as exp(-tau) with tau
 * proportional to A h / sin(elevation) (the gap fraction of a canopy, after Monsi and Saeki 1953 and Nilson, "A
 * theoretical analysis of the frequency of gaps in plant stands", Agricultural Meteorology 8, 1971). Each layer
 * keeps A where the detailed sward is not yet closed (tau under TAU_CLOSED at the layer's nearest distance), and
 * past that only what keeps tau at TAU_CLOSED, so far layers carry fewer blades: the ground there is hidden anyway.
 * The blades go fewer and wider with distance (each layer a set multiple of the recipe's width, wider again when a
 * tuft's triangle allowance is reached), the usual trade of stochastic simplification (Cook, Halstead, Planck and
 * Wu, "Stochastic Simplification of Aggregate Detail", SIGGRAPH 2007): fewer elements, each scaled so the area holds. */
export const TAU_CLOSED = 3;
/** Each layer's blade width as a multiple of the recipe's (the least, and the most when a tuft's triangles run out:
 * wider blades read as broad pointed leaves, on a ridge's skyline as saw teeth, so cover gives way first). */
const WIDEN = [2, 3.5, 8, 20], WIDEST = [3, 5, 10, 25], TRIS = [124, 110, 75, 48];
/** T-1000: `hold` (GrassFieldOptions.holdCover), the share of a full sward of this recipe the ground's tufts make
 * together. Unset, the plan is as before. Set, the layers are planned for the sward the eye truly looks through (its
 * tau scaled by `hold`: a ground at half density closes the view twice as far out), and the far layers' blades may
 * widen past WIDEST, to the most layerPlan allows for the height, to keep that cover where the triangle allowance has
 * run out (the cost in triangles is unchanged; CAP_PX still narrows them on a skyline). Without it the steppe's fine
 * feather grass came to a fifth of its near cover by 25 m (0.76 to 0.22 of the view, the floor between), and the
 * ground darkened 115 to 79 in sRGB luma from 10 to 30 m. */
export function layerPlan(look: FieldLook, layers: FieldLayer[], k: number, hold?: number) {
  const L = layers[k], H = look.height, A = look.density * look.width;
  const near = k ? layers[k - 1].reach * 0.6 : 0;
  // (tau of the detailed sward at that distance from an eye 1.7 m up: A h (d / 1.7) times 0.31, fitted, T-965, so
  // that the detailed lawn's measured cover, 75% at 2 m and 96% at 5 m, comes out)
  const tau = A * H * (Math.max(1, near) / 1.7) * 0.31 * (hold ?? 1);
  const want = A * Math.min(1, TAU_CLOSED / Math.max(1e-6, tau)) * L.cell * L.cell;
  // (curved blades only near: from 4 m a blade is a single triangle, three times the blades for the triangles)
  const segs = k === 0 ? (H >= 0.2 ? 3 : 2) : 1, per = 2 * segs - 1;
  // (the seed heads' triangles come out of the tuft's allowance: they are drawn by a mesh of their own, headPlan)
  const cap = Math.max(4, Math.floor((TRIS[k] - headPlan(look, layers, k).triangles) / per));
  let width = Math.max(0.003, look.width * WIDEN[k]);
  let blades = Math.round(want / width);
  if (blades > cap) { blades = cap; width = want / cap; }
  blades = Math.max(k ? 4 : 6, blades);
  // (a blade no wider than a third of the grass's height, or in the far layers half of it: a lawn's far blades, a
  // few centimetres tall and seen at a grazing angle, need the width to close the view, T-970)
  width = Math.max(0.003, Math.min(width, hold !== undefined && k >= 2 ? Infinity : look.width * WIDEST[k], (k >= 2 ? 0.5 : 0.35) * H));
  return { blades, segs, width, triangles: blades * per };
}

/** The seed heads a tuft of layer k carries (each a stalk and a card painted with the recipe's head, paintHeads):
 * `heads` a tuft, each shown in a share `share` of the tufts, so a square metre has the detailed patch's heads; where
 * a layer's cap leaves fewer, each is larger (`scale`, up to twice) and the rest of the heads' pale shows as a haze
 * on the blades' tips (`haze`, fieldHaze). Crossed cards on a stalk in the near layer (volume near the eye), a
 * single card on a stalk turned to the camera about the vertical in the next, and none beyond 10 m: the haze alone
 * (the 10 to 25 m cards cost 0.1 to 0.2 ms, over the 2.0 ms budget, T-970). */
export const HEAD_CAP = [2, 4];
/** T-1007: with `far` (GrassFieldOptions.headCover, a panicle crop, not an ear crop) the third layer carries FAR_HEADS
 * turned cards a tuft too, without stalks, from 10 m to FAR_CARD_END of its reach (cardBand): the hay field's distinct
 * heads ended at 8 m, where the second layer's cards go, and the middle distance read smoother than the near field.
 * Not counted in the blades' allowance (layerPlan calls this without `far`), so the blades are as before; their
 * triangles are paid for by drawing the second layer's cards only out to where they end (headReach). */
export const FAR_HEADS = 3, FAR_CARD_END = 0.72, FAR_SCALE = 1.2;
export function headPlan(look: FieldLook, layers: FieldLayer[], k: number, far = false) {
  const per = look.headsPerM2 * layers[k].cell ** 2;
  const farOn = far && k === 2 && look.head !== 'ear';
  if (!(per > 0) || (k >= HEAD_CAP.length && !farOn)) return { heads: 0, share: 0, scale: 1, stalk: false, crossed: false, shown: 0, triangles: 0 };
  const heads = Math.min(farOn ? FAR_HEADS : HEAD_CAP[k], Math.ceil(per - 1e-9)), share = Math.min(1, per / heads);
  // (the third layer's cards no larger than 1.2 times the head: at twice its size, as the second layer's may be, they
  // stood as plumes over the sward to the skyline, and the hay field's sward came out 10 lighter from 20 to 50 m)
  const scale = Math.min(farOn ? FAR_SCALE : 2, Math.sqrt(Math.max(1, per / heads))), stalk = k <= 1, crossed = k === 0;
  return { heads, share, scale, stalk, crossed, shown: Math.min(1, (heads * share * scale * scale) / per), triangles: heads * ((stalk ? 2 : 0) + (crossed ? 8 : 4)) };
}

/** T-978: a layer's blades' area seen from straight above, a square metre of ground (each triangle of its tuft laid
 * flat onto the ground, over the cell's area). A straight single-triangle blade standing up shows little of itself
 * from above where the near layer's curved strip lays its upper part over, so two layers that hide the ground
 * equally from the eye (layerPlan) do not from above. */
export function topArea(look: FieldLook, layers: FieldLayer[], k: number, hold?: number): number {
  const t = layerTuft(look, layers, k, hold), P = t.position, I = t.index;
  let a = 0;
  for (let i = 0; i < I.length; i += 3) {
    const p = I[i] * 3, q = I[i + 1] * 3, r = I[i + 2] * 3;
    a += Math.abs((P[q] - P[p]) * (P[r + 2] - P[p + 2]) - (P[r] - P[p]) * (P[q + 2] - P[p + 2])) / 2;
  }
  return a / (layers[k].cell * layers[k].cell);
}
/** T-978: how much a layer's blades widen when seen from straight above (the vertex shader's `open`, eased in from a
 * view sine of 0.4 to 0.95): the near layer's top area over this layer's, so the ground shows between them as much as
 * between the near layer's and the field beyond the near layer's reach is not darker from above (it was: a pale disc
 * under the camera). 1 to 4; the near layer is never widened. */
export const OPEN_MAX = 1.6;
export function openOf(look: FieldLook, layers: FieldLayer[], k: number, hold?: number): number {
  if (k === 0) return 1;
  return Math.min(OPEN_MAX, Math.max(1, topArea(look, layers, 0, hold) / Math.max(1e-6, topArea(look, layers, k, hold))));
}

/** T-978: how much further up its blade a far layer's colour is read when seen from straight above (see the colour
 * fragment's gfV), by layer; the third and fourth less, as they carry FAR_GAIN already. Fitted on hay field and
 * meadow from 20 m up. */
export const TOP_LIFT = [0, 1.6, 0.8, 0.8];

/** A blade's width in layer k (layerPlan's). */
export const bladeWidth = (look: FieldLook, layers: FieldLayer[], k: number) => layerPlan(look, layers, k).width;

/** Seed heads a tuft of layer k carries on average (a square metre's worth of the detailed patch's, over the cell). */
export const headsPerTuft = (look: FieldLook, layers: FieldLayer[], k: number) => look.headsPerM2 * layers[k].cell ** 2;

/** One layer's tuft (spread over most of its cell, the blades drawn toward its middle by the recipe's clumping, less
 * in the far layers, whose tufts stand for many clumps). */
export function layerTuft(look: FieldLook, layers: FieldLayer[], k: number, hold?: number) {
  const p = layerPlan(look, layers, k, hold);
  return buildTuft(look, p.blades, p.segs, layers[k].cell * 0.7, p.width, `field-${k}`, look.clumping * (k ? 0.4 : 1));
}

// ---------------------------------------------------------------------------------------------------------------
// Seed heads (T-970): a stalk and a card carrying a picture of the recipe's head, painted here in code.

/** The most a far blade (from the third layer out) is across on screen, in pixels: wider, a few far blades stand as
 * dark teeth on a ridge's skyline; narrower, more of the ground (painted the sward's colour) shows between. */
export const CAP_PX = 3;

/** The head picture: `variants` heads side by side, each HEAD_TEX_W x HEAD_TEX_H texels; red the shade (dark at a
 * spikelet's foot, light at its tip), alpha the share of the texel the head covers. A head about 0.35 m tall seen
 * from 1 m at 1080 pixels is about 1.5 pixels a texel. */
export const HEAD_TEX_W = 64, HEAD_TEX_H = 256, HEAD_VARIANTS = 2;

export interface HeadPicture {
  width: number; height: number;
  /** RGBA8 texels, level 0 first, each level half the last down to 1 x 1. */
  levels: Uint8Array[];
  /** The card in metres for a stalk of the mean height: its width, its height, and where its bottom and the rachis's
   * foot lie (the card's v at the rachis's foot, which sits at the stalk's top). */
  cardW: number; cardH: number; foot: number;
  /** The share of the card the head covers (level 0, alpha at least a half). */
  cover: number;
  /** Where the panicle starts up its stalk (core grass.ts's t0). */
  t0: number;
  /** The card's outline, a hexagon round everything painted (shares of the card): its width at the bottom, at height
   * `mid` and at the top, so the card's empty corners are not drawn (they cost the fragments, T-970). */
  outline: { bottom: number; mid: number; width: number; top: number };
}

/** Paints the recipe's seed head as the detailed plant builds it (core grass.ts seedHead): a rachis the top (1 - t0)
 * of a stalk 1.4 times the grass's height, and along it the spikelets, each a narrow lozenge `sl` long turned out from
 * the rachis by the golden angle, 25 to 50 degrees off it (drawn in toward the rachis by `spike`) and nodding, seen
 * side on (projected onto the card's plane). Coverage by 2 x 2 samples a texel; the smaller levels average it, so a
 * far head drawn with alpha to coverage keeps its area. Pure and seeded: the same recipe gives the same bytes. */
export function paintHeads(look: FieldLook): HeadPicture {
  const rng = createRandom(look.seed, 'field-heads');
  const hs = look.height * 1.4, spike = Math.min(1, look.spike), size = look.spikeletSize, plume = Math.min(1, look.plume);
  const n = Math.max(3, Math.round(SPIKELETS_DETAILED * (1 + 2 * spike))), sl = (0.012 + 0.025 * Math.min(1, hs)) * size;
  const t0 = Math.min(0.95, (0.7 + (0.18 * spike) / Math.max(0.2, size)) * (1 - plume) + 0.5 * plume), len = (1 - t0) * hs;
  const rw = Math.max(0.0006, hs * 0.00175);
  type Lz = { bx: number; by: number; dx: number; dy: number; l: number };
  const heads: Lz[][] = [];
  for (let vi = 0; vi < HEAD_VARIANTS; vi++) {
    const lz: Lz[] = [];
    let turn = rng.range(0, Math.PI * 2);
    for (let k = 0; k < n; k++) {
      const f = k / Math.max(1, n - 1), y = f * 0.99 * len;
      turn += 2.39996;
      const sq = 1 - 0.8 * spike, al = rng.range(25, 50) * sq * (Math.PI / 180);
      // (out from the rachis and down a little: x across the card, y up, z toward the eye (dropped))
      let dx = Math.sin(al) * Math.cos(turn), dy = Math.cos(al), dz = Math.sin(al) * Math.sin(turn);
      dy -= rng.range(0.2, 0.6) * (1 - spike) + plume * 0.6;
      const dl = Math.hypot(dx, dy, dz);
      dx /= dl; dy /= dl; dz /= dl;
      const l = sl * (1 + (0.6 + 0.4 * spike - 1) * Math.min(1, ((1 - t0) * f) / 0.3)) * rng.range(0.8, 1.15);
      lz.push({ bx: dx * l * 0.15, by: y + dy * l * 0.15, dx, dy, l });
    }
    heads.push(lz);
  }
  // (the card's extent: every spikelet's tip and a margin; the rachis down the middle)
  let xm = rw * 2, y0 = 0, y1 = len;
  for (const lz of heads) for (const s of lz) {
    xm = Math.max(xm, Math.abs(s.bx + s.dx * s.l) + s.l * 0.08, Math.abs(s.bx) + s.l * 0.08);
    y0 = Math.min(y0, s.by + s.dy * s.l - s.l * 0.08); y1 = Math.max(y1, s.by + s.dy * s.l + s.l * 0.08);
  }
  const cardW = xm * 2.1, cardH = (y1 - y0) * 1.05, ys = y0 - (y1 - y0) * 0.025;
  const W = HEAD_TEX_W * HEAD_VARIANTS, H = HEAD_TEX_H, top = new Float32Array(W * H * 2);
  // (inside a lozenge from the spikelet's foot along its line, widest, 0.075 of its length each side, at 0.45)
  const inLz = (s: Lz, x: number, y: number) => {
    const px = x - s.bx, py = y - s.by, a = (px * s.dx + py * s.dy) / s.l, c = Math.abs(-px * s.dy + py * s.dx) / s.l;
    if (a < 0 || a > 1) return -1;
    return c <= 0.075 * (a < 0.45 ? a / 0.45 : (1 - a) / 0.55) + 0.004 ? a : -1;
  };
  for (let vi = 0; vi < HEAD_VARIANTS; vi++) for (let j = 0; j < H; j++) for (let i = 0; i < HEAD_TEX_W; i++) {
    let cov = 0, sh = 0;
    for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
      const x = ((i + (sx + 0.5) / 2) / HEAD_TEX_W - 0.5) * cardW, y = ys + ((j + (sy + 0.5) / 2) / H) * cardH;
      let hit = -1;
      for (const s of heads[vi]) { const a = inLz(s, x, y); if (a >= 0) { hit = Math.max(hit, a); } }
      if (hit >= 0) { cov++; sh += 0.75 + 0.25 * hit; }
      else if (Math.abs(x) <= rw && y >= 0 && y <= len) { cov++; sh += 0.7; }
    }
    const o = (j * W + vi * HEAD_TEX_W + i) * 2;
    top[o] = cov ? sh / cov : 0.8; top[o + 1] = cov / 4;
  }
  // (the outline: each row's widest painted texel from the middle, as a share of the card, then the hexagon's three
  // widths chosen so its straight sides pass outside every row)
  const half = new Float32Array(H);
  for (let j = 0; j < H; j++) for (let vi = 0; vi < HEAD_VARIANTS; vi++) for (let i = 0; i < HEAD_TEX_W; i++)
    if (top[(j * W + vi * HEAD_TEX_W + i) * 2 + 1] > 0) half[j] = Math.max(half[j], Math.abs(i + 0.5 - HEAD_TEX_W / 2) + 0.5);
  let jm = 0;
  for (let j = 0; j < H; j++) if (half[j] > half[jm]) jm = j;
  const wm = half[jm], vm = (jm + 0.5) / H;
  let wb = 0, wt = 0;
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / H;
    if (v < vm) wb = Math.max(wb, (half[j] - (wm * v) / vm) / (1 - v / vm));
    else if (v > vm) wt = Math.max(wt, (half[j] - (wm * (1 - v)) / (1 - vm)) / (1 - (1 - v) / (1 - vm)));
  }
  const outline = { bottom: Math.min(1, (2 * wb + 1) / HEAD_TEX_W), mid: vm, width: Math.min(1, (2 * wm + 1) / HEAD_TEX_W), top: Math.min(1, (2 * wt + 1) / HEAD_TEX_W) };
  // The levels: colour averaged by coverage, alpha by the box (the mean coverage, which alpha to coverage draws).
  const levels: Uint8Array[] = [];
  let cur = top, w = W, h = H, goal = 0;
  for (let i = 1; i < top.length; i += 2) if (top[i] >= 0.5) goal++;
  goal /= top.length / 2;
  for (;;) {
    const s = 1;
    const out = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const r = Math.round(Math.min(1, cur[i * 2]) * 255), a = Math.round(Math.min(1, cur[i * 2 + 1] * s) * 255);
      out[i * 4] = r; out[i * 4 + 1] = r; out[i * 4 + 2] = r; out[i * 4 + 3] = a;
    }
    levels.push(out);
    if (w === 1 && h === 1) break;
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1), next = new Float32Array(nw * nh * 2);
    for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) {
      let a = 0, c = 0, m = 0;
      for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const x = Math.min(w - 1, i * 2 + di), y = Math.min(h - 1, j * 2 + dj), o = (y * w + x) * 2;
        a += cur[o + 1]; c += cur[o] * cur[o + 1]; m++;
      }
      next[(j * nw + i) * 2] = a > 0 ? c / a : 0.8; next[(j * nw + i) * 2 + 1] = a / m;
    }
    cur = next; w = nw; h = nh;
  }
  return { width: W, height: H, levels, cardW, cardH, foot: -ys / cardH, cover: goal, t0, outline };
}
/** Spikelets on the detailed plant's full panicle (core grass.ts SPIKELETS). */
const SPIKELETS_DETAILED = 8;

/** One layer's seed heads (headPlan): for each, a stalk (one triangle, its foot the detailed stalk's width) from the
 * tuft's floor to the head's foot, leaning as the detailed stalk leans, and the card, a hexagon round the painted
 * head (HeadPicture's outline): two crossed near, one turned to the camera in the shader further out. The stalk is a
 * quad (aOff its half-width across). Each card vertex holds the head's foot as its position and its
 * own offset from it (aOff; across and up for a turned card), so the shader sways the head rigidly with its stalk's
 * top. aBlade.z is 1 + 2j on stalk j and 2 + 2j on its card; uv picks the variant. */
export interface HeadArrays { position: Float32Array; normal: Float32Array; blade: Float32Array; rank: Float32Array; off: Float32Array; uv: Float32Array; index: Uint16Array; triangles: number }
export function buildHeads(look: FieldLook, layers: FieldLayer[], k: number, pic: HeadPicture, far = false): HeadArrays {
  const plan = headPlan(look, layers, k, far), rng = createRandom(look.seed, `field-heads-${k}`), spread = layers[k].cell * 0.7;
  const P: number[] = [], N: number[] = [], B: number[] = [], K: number[] = [], O: number[] = [], U: number[] = [], I: number[] = [];
  for (let j = 0; j < plan.heads; j++) {
    const a = rng.range(0, Math.PI * 2), hs = look.height * rng.range(1.2, 1.6), dx = Math.cos(a), dz = Math.sin(a);
    const tilt = rng.range(4, 16) * (1 - 0.6 * look.spike) * (Math.PI / 180), rank = rng.float(), tint = rng.range(0.6, 0.95);
    const x = rng.range(-0.4, 0.4) * spread, z = rng.range(-0.4, 0.4) * spread;
    // (the head's foot: up the leaning stalk to where the panicle starts; the card scaled with the stalk's height)
    const sc = plan.scale * Math.sqrt(hs / (look.height * 1.4)), footH = hs * pic.t0;
    const fx = x + dx * Math.sin(tilt) * footH, fy = Math.cos(tilt) * footH, fz = z + dz * Math.sin(tilt) * footH;
    const ux = dx * Math.sin(tilt), uy = Math.cos(tilt), uz = dz * Math.sin(tilt), variant = j % HEAD_VARIANTS;
    if (plan.stalk) {
      // (a quad the detailed culm's width, max(1.2 mm, 0.0035 h), its offsets across in aOff so the shader can widen
      // it to a pixel with distance; coloured as a blade of the head's tint, green to straw, as the detailed stalk is)
      const w = Math.max(0.0006, hs * 0.00175), s0 = P.length / 3, sx = -dz * w, sz = dx * w;
      const ex = fx + ux * pic.cardH * 0.05, ey = fy + uy * pic.cardH * 0.05, ez = fz + uz * pic.cardH * 0.05;
      P.push(x, 0, z, x, 0, z, ex, ey, ez, ex, ey, ez);
      O.push(-sx, 0, -sz, sx, 0, sz, sx, 0, sz, -sx, 0, -sz);
      for (const v of [0, 0, 1, 1]) { N.push(-dx * 0.3, 0.9, -dz * 0.3); B.push(v, tint, 1 + 2 * j); K.push(rank); U.push(0.5, 0); }
      I.push(s0, s0 + 1, s0 + 2, s0, s0 + 2, s0 + 3);
    }
    const cw = pic.cardW * sc, ch = pic.cardH * sc, below = pic.foot * ch;
    const o = pic.outline;
    const quad = (ax: number, az: number, turned: boolean) => {
      const s0 = P.length / 3;
      for (const [u, v] of [[0.5 - o.bottom / 2, 0], [0.5 + o.bottom / 2, 0], [0.5 + o.width / 2, o.mid], [0.5 + o.top / 2, 1], [0.5 - o.top / 2, 1], [0.5 - o.width / 2, o.mid]]) {
        const across = (u - 0.5) * cw, up = v * ch - below;
        P.push(fx, fy, fz);
        // (a turned card's offset is across and up, laid out in the shader; a fixed one's, in the tuft's space)
        if (turned) O.push(across, up, 0); else O.push(ax * across + ux * up, uy * up, az * across + uz * up);
        N.push(-dx * 0.3, 0.9, -dz * 0.3); B.push(1, tint, 2 + 2 * j); K.push(rank);
        U.push((variant + u) / HEAD_VARIANTS, v);
      }
      I.push(s0, s0 + 1, s0 + 2, s0, s0 + 2, s0 + 5, s0 + 5, s0 + 2, s0 + 3, s0 + 5, s0 + 3, s0 + 4);
    };
    if (plan.crossed) { quad(-dz, dx, false); quad(dx, dz, false); } else quad(0, 0, true);
  }
  return { position: new Float32Array(P), normal: new Float32Array(N), blade: new Float32Array(B), rank: new Float32Array(K), off: new Float32Array(O), uv: new Float32Array(U), index: new Uint16Array(I), triangles: I.length / 3 };
}

/** How far toward the head's colour the blades' tips go in layer k: the share of the sward's top the detailed heads
 * cover (their painted area a square metre against the upper half of the blades' area, density x width x height x 0.3),
 * for the heads the layer does not draw (headPlan's shown). */
export function fieldHaze(look: FieldLook, layers: FieldLayer[], k: number, pic: HeadPicture, drawn = 1, far = false) {
  const heads = look.headsPerM2 * pic.cardW * pic.cardH * pic.cover, top = look.density * look.width * look.height * 0.3;
  // (half of it: at full the tall fescue's far sward came out 11 lighter than the detailed block at 12 m, T-970)
  // (T-980: `drawn`, the share of the heads the field draws as cards at all (GrassFieldOptions.heads): what the layer
  // shows is that share of what its plan for those shows)
  const cards = drawn < 1 ? { ...look, headsPerM2: look.headsPerM2 * Math.max(0, drawn) } : look;
  // (T-983: a cereal's ears stand above its leaves and make the crop's colour at a distance, so for an ear crop the
  // whole share goes to the tips, not half: the wheat field's far layers were olive blades without their ears, its
  // sward 151 sRGB at 15 m and 111 at 40)
  const part = look.head === 'ear' ? 1 : 0.5;
  return heads > 0 ? part * (heads / (heads + top)) * (1 - headPlan(cards, layers, k, far).shown * Math.min(1, Math.max(0, drawn))) : 0;
}

/** T-999: the seed heads layer k does not draw as cards, as the side-on area of their painted heads over a square
 * metre of ground (each head's card, cardW x cardH, times the share it covers). Seen along a ray that meets the ground
 * at sine s, the heads standing over the leaves hide the sward behind them with the probability of a gap's absence in
 * a random canopy, 1 - exp(-A / s) (Nilson, "A theoretical analysis of the frequency of gaps in plant stands", 1971;
 * the Beer-Lambert law in a canopy after Monsi and Saeki, 1953): little near the eye, most of the view at 10 m, where
 * the second layer's cards end. The shader takes the haze on a blade's tip to that cover (never below fieldHaze's).
 * The cards a layer does draw (headPlan's shown, of the `drawn` share) are taken out, as fieldHaze takes them out. */
export function headCoverOf(look: FieldLook, layers: FieldLayer[], k: number, pic: HeadPicture, drawn = 1, band: [number, number] = [1e4, 1e4], far = false) {
  const area = look.headsPerM2 * pic.cardW * pic.cardH * pic.cover * (look.head === 'ear' ? EAR_COVER : 1);
  const cards = drawn < 1 ? { ...look, headsPerM2: look.headsPerM2 * Math.max(0, drawn) } : look;
  const shown = area > 0 ? headPlan(cards, layers, k, far).shown * Math.min(1, Math.max(0, drawn)) : 0;
  return new THREE.Vector4(area * (1 - shown), area * shown, band[0], band[1]);
}
/** T-999: an ear crop's heads' area counted at this share in headCoverOf: its far haze already takes the whole blade
 * (T-983), and at the full area the barley field paled 7 (sRGB luma) between 6 and 10 m. */
export const EAR_COVER = 0.5;
/** T-999: where a layer's cards go, one by one by rank (headCoverOf): the second layer's from the near layer's reach
 * to 0.8 of its own, ahead of its blades (0.6 to 1), so the haze has taken them over before the layer ends. Not an
 * ear crop's: its haze already takes the whole blade where the cards end (T-983), and its ears' cards fading early
 * left the wheat field's sward 114 (sRGB luma) at 25 m against 121 before. */
export function cardBand(look: FieldLook, layers: FieldLayer[], k: number, far = false): [number, number] {
  if (far && k === 2 && look.head !== 'ear' && layers.length > 2) return [layers[1].reach, layers[2].reach * FAR_CARD_END];
  if (k !== 1 || look.head === 'ear') return [1e4, 1e4];
  return [layers[0].reach, layers[1].reach * 0.8];
}
/** T-1007: with `far` (headCover), how far out a layer's head cards are drawn at all, [inner, outer] metres: the second
 * layer's to where its cards end (cardBand; 8 m at radius 60, not its 10 m reach), the third's from where it comes
 * in to its cards' end (18 m). Cells wholly outside are left out of the heads' instances: they would draw
 * cards shrunk to nothing. [0, Infinity] where nothing is trimmed. */
export function headReach(look: FieldLook, layers: FieldLayer[], k: number, far = false): [number, number] {
  const b = cardBand(look, layers, k, far);
  if (!far || b[1] >= 1e4) return [0, Infinity];
  // (sectorCells keeps every cell that may hold a tuft within the reach of a camera anywhere in its own cell, and a
  // card is gone by its band's end, so the end itself is reach enough)
  return [k ? layers[k - 1].reach * 0.6 : 0, b[1]];
}

// ---------------------------------------------------------------------------------------------------------------
// The GLSL. (Not marked for the package's GLSL minifier on purpose: it renames the shaders' names across the whole
// package at once, so names added here would change the base runtime's bundle; this entry ships its text as written.)

const vertexPars = `
attribute vec2 aCell;
attribute vec3 aBlade;
attribute float aRank;
#ifdef GF_HEADS
attribute vec3 aOff;
varying vec2 vGfUv;
#else
attribute vec2 aSide;
#endif
uniform vec3 uCam;
uniform float uCellSize, uLayer, uSeed, uHeadP, uHeadN, uCapPx, uCapOn, uTurn, uLift;
uniform vec4 uBand;
uniform vec2 uFar;
uniform float uOpen;
uniform sampler2D uHeightMap, uMaskMap, uTintMap;
uniform vec4 uHeightXf, uMaskXf, uTintXf;
uniform vec3 uHeightK;
uniform vec2 uMapsOn;
uniform vec4 uClear[8];
uniform int uClearN;
#ifdef GF_ROWS
uniform vec4 uGfRows;
#endif
#ifdef GF_SHARE
uniform sampler2D uGfShareMap;
uniform vec4 uGfShareB;
uniform vec3 uGfShareK;
#endif
uniform float uSway, uStiff;
uniform float uTime, uWind;
uniform vec2 uWindDir, uBend;
varying vec3 vGfBlade;
varying vec3 vGfTuft;
varying vec3 vGfMix;
varying float vGfS;
uvec3 gfPcg(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
float vGfStalk(float z) { return z > 0.5 && mod(z - 1.0, 2.0) < 0.5 ? 1.0 : 0.0; }
vec3 gfGround(vec2 p) {
  if (uHeightK.z < 0.5) return vec3(0.0);
  ivec2 sz = textureSize(uHeightMap, 0);
  vec2 t = (p - uHeightXf.xy) * uHeightXf.zw * vec2(sz) - 0.5;
  vec2 f = fract(t); ivec2 i = ivec2(floor(t));
  ivec2 hi = sz - 1;
  float h00 = texelFetch(uHeightMap, clamp(i, ivec2(0), hi), 0).r;
  float h10 = texelFetch(uHeightMap, clamp(i + ivec2(1, 0), ivec2(0), hi), 0).r;
  float h01 = texelFetch(uHeightMap, clamp(i + ivec2(0, 1), ivec2(0), hi), 0).r;
  float h11 = texelFetch(uHeightMap, clamp(i + ivec2(1, 1), ivec2(0), hi), 0).r;
  float h = mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y) * uHeightK.x + uHeightK.y;
  vec2 tx = 1.0 / (uHeightXf.zw * vec2(sz));
  return vec3(h, mix(h10 - h00, h11 - h01, f.y) * uHeightK.x / tx.x, mix(h01 - h00, h11 - h10, f.x) * uHeightK.x / tx.y);
}
`;

// What the vertex shader does, in order (placed where three begins the normal, which comes before the position):
// - the world cell: the camera's cell plus the instance's offset; its two hashes (pcg3d, as tuftHash);
// - the tuft's root, jittered in its cell; its distance from the camera;
// - fade: in each band (the hand-over from the layer inside, the hand-over to the layer outside or the outer edge)
//   every BLADE has its own distance at which it is gone, set by its rank in the tuft turned by the tuft's hash (so
//   the distance is fixed to the world, never re-dealt as the camera's cell changes), and shrinks to nothing over a
//   short stretch before it: a tuft thins blade by blade across the band while the next layer's blades come in by
//   theirs, so the cover holds (Cook et al. 2007's stochastic simplification, by distance); toward the outer edge
//   the colour also goes over to the ground's (vGfMix.y), so the last tufts are not dark;
// - the mask: a tuft is there when its hash is under the mask's value, thinning at the mask's edge; the tint map;
// - the cleared discs (trunks, rocks): a tuft inside one is gone, and within its soft rim lower and thinner (T-970);
// - seed head j shows on its share of tufts only (uHeadP each, uHeadN of them at most);
// - the tuft turned and shrunk, standing on the ground with its feet following the slope, leaning halfway to it;
// - the wind: the blade leans downwind from its root, more toward the tip, by the wind's strength and a wave that
//   travels across the field (Pelzer 2004), plus the shared main bend's gusts and a quick flutter;
// - the shading normal: the blade's bent most of the way to the ground's, so a field is lit as a sward.
const placeCommon = `
vec3 gfPos;
vec3 objectNormal;
{
  vec2 cw = floor(uCam.xz / uCellSize) + aCell;
  uvec2 uc = uvec2(ivec2(cw) + 1048576);
  uint s = uint(uSeed) * 16u + uint(uLayer);
  vec3 ha = vec3(gfPcg(uvec3(uc, s)) >> 8u) / 16777216.0;
  vec3 hb = vec3(gfPcg(uvec3(uc, s ^ 0x5bd1e995u)) >> 8u) / 16777216.0;
  vec2 root = (cw + 0.15 + 0.7 * ha.xy) * uCellSize;
#ifdef GF_ROWS
  // (T-978: onto the row: the tuft's offset across the rows, from the nearest row's line, taken in by the pull)
  { float gfAcross = dot(root, uGfRows.xy) / uGfRows.z; root -= uGfRows.xy * (fract(gfAcross + 0.5) - 0.5) * uGfRows.z * uGfRows.w; }
#endif
  vec3 g = gfGround(root);
  // (T-978: the distance the layers hand over by counts the camera's height above an eye's (1.7 m over the tuft's
  // ground), so from above the layers go by how far the tufts truly are, as the stood plants do; at eye height it is
  // the distance along the ground as before. Seen from 20 m up the near layer drew a disc 8 m across of finer, paler
  // grass under the camera, the layers beyond it planned for a grazing eye.)
  float d = length(vec2(length(root - uCam.xz), max(0.0, uCam.y - g.x - 1.7)));
  float k = 1.0;
  float q = fract(aRank + hb.x);
  float wOut = uBand.w - uBand.z;
  if (wOut > 0.0) { float dv = mix(uBand.z, uBand.w, q); k *= 1.0 - smoothstep(dv - 0.08 * wOut - 0.03, dv, d); }
  float wIn = uBand.y - uBand.x;
  if (wIn > 0.0) { float da = mix(uBand.x, uBand.y, fract(q + 0.5)); k *= smoothstep(da - 0.08 * wIn - 0.03, da, d); }
  vec3 tn = vec3(1.0);
  if (uMapsOn.x > 0.5) { float m = texture2D(uMaskMap, (root - uMaskXf.xy) * uMaskXf.zw).r; k *= smoothstep(0.0, 0.12, m - hb.y); }
  if (uMapsOn.y > 0.5) tn = texture2D(uTintMap, (root - uTintXf.xy) * uTintXf.zw).rgb;
#ifdef GF_SHARE
  {
    float gfSv = texture2D(uGfShareMap, mat2(0.8, 0.6, -0.6, 0.8) * root * uGfShareK.x).r;
    float gfW = (1.0 - uGfShareK.y) * uGfShareB.z + uGfShareK.y * (clamp(0.5 + (gfSv - uGfShareB.x) / uGfShareK.z, 0.0, 1.0) - clamp(0.5 + (gfSv - uGfShareB.y) / uGfShareK.z, 0.0, 1.0));
    k *= smoothstep(0.0, 0.08, gfW * uGfShareB.w - fract(hb.y * 13.17 + hb.x * 5.31));
  }
#endif
  float tall = 1.0 + 0.3 * (hb.z - 0.5);
  for (int i = 0; i < 8; i++) {
    if (i >= uClearN) break;
    float e = clamp((length(root - uClear[i].xy) - uClear[i].z) / max(1e-3, uClear[i].w), 0.0, 1.0);
    k *= smoothstep(0.0, 0.4, e);
    tall *= 0.35 + 0.65 * e;
  }
  if (aBlade.z > 0.5) {
    float j = floor((aBlade.z - 1.0) * 0.5);
    if (j >= uHeadN || fract(hb.z * 7.13 + j * 0.618) >= uHeadP) k = 0.0;
  }
  vGfTuft = tn * (0.9 + 0.2 * fract(hb.z * 3.7));
  vec3 gn = normalize(vec3(-g.y, 1.0, -g.z));
  float a = ha.z * 6.2831853, ca = cos(a), sa = sin(a);
  vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), gn, 0.5));
  float v = aBlade.x;
  float wv = sin(dot(root, uWindDir) * 0.45 - uTime * 2.2 + hb.z * 1.5) * 0.5 + 0.5;
  float ln = uSway * (uWind * uWind * (0.18 + 0.32 * wv) + length(uBend) * 1.2) / (0.6 + uStiff);
  float fl = uWind * 0.05 * sin(uTime * 6.0 + hb.z * 40.0 + v * 2.0);
  // (seen at a grazing angle, far out: the view along the ground over a ridge's skyline)
  vec3 toR = vec3(root.x, g.x, root.y) - uCam;
  float graze = (1.0 - smoothstep(0.03, 0.12, abs(dot(normalize(toR), gn)))) * smoothstep(12.0, 30.0, d);
`;

// A blade: it fades by narrowing about its middle line, kept its length; in the far layers, seen at a grazing angle
// (a skyline), it is also kept under uCapPx pixels across (its offsets from its line scaled down), so a few wide far blades never stand as dark teeth on
// a skyline.
const placeBlade = `
  vec3 sd = vec3(aSide.x, 0.0, aSide.y);
  float hw = length(aSide);
  float cap = uCapOn > 0.5 && hw > 0.0 ? mix(1.0, min(1.0, uCapPx * d / hw), graze) : 1.0;
  // (T-978: seen from above, a far layer's blades widen by uOpen (openOf), so the ground shows through it as through the near layer)
  float open = mix(1.0, uOpen, smoothstep(0.4, 0.95, abs(dot(normalize(toR), gn))));
  vec3 lp = (aBlade.z > 0.5 ? position * k : position - sd * (1.0 - k * cap * open)) * vec3(1.0, tall, 1.0);
  vec2 xz = vec2(ca * lp.x - sa * lp.z, sa * lp.x + ca * lp.z);
  gfPos = vec3(root.x + xz.x, g.x + xz.x * g.y + xz.y * g.z, root.y + xz.y) + up * lp.y;
  vec2 pu = uWindDir * (ln + fl) * v * v * lp.y;
  gfPos.xz += pu;
  gfPos.y -= dot(pu, pu) / max(0.02, 2.0 * lp.y + 1e-3) * step(1e-4, lp.y);
  vec3 bn = vec3(ca * normal.x - sa * normal.z, normal.y, sa * normal.x + ca * normal.z);
  objectNormal = normalize(mix(bn, gn, 0.55));
  vGfBlade = aBlade;
  vGfS = abs(dot(normalize(toR), gn));
  vGfMix = vec3(1.0 - smoothstep(0.0, 0.55, v), max(smoothstep(uFar.x, uFar.y, d), graze * 0.7), uLift * (1.0 - smoothstep(0.12, 0.3, abs(dot(normalize(toR), gn)))));
}
`;

// A seed head: its stalk, and its card swayed rigidly with the stalk's top; a head fades by shrinking toward the
// tuft's floor. A turned card (uTurn, the far layers' single card) faces the camera about the vertical.
// (T-993's two options, spliced into the program text only when set, T-995: a field without them (field.html,
// world.html, every ground but the maize field) compiles exactly the text it did before them.)
const farLightPars = 'uniform float uGfFarLight;\nuniform vec2 uGfSeen;\nfloat gfHz;\n';
// (T-998: with farLight, each layer's colour read at the depth into the sward the near layer would show, seenDepthOf; the seed heads, whose vGfS is 0, as before)
const GFV_LINE = 'gfV = 1.0 - pow(1.0 - clamp(vGfBlade.x, 0.0, 1.0), 1.0 + uTop * smoothstep(0.4, 0.95, vGfS));';
// (T-1000: one far-brightness model. The lift and the floor's light are what the eye sees of the blades' own sward;
// where the seed heads' haze (uHaze, and with headCover the heads' cover along the ray, headCoverOf) already stands
// over the blade, the eye sees the heads and not deep into the leaves, so both are taken only for the share the haze
// leaves, gfHz. Applied in full on top of the haze, they lifted the far colour twice: wheat 6.0 to 8.2 and barley 7.6
// to 22.5 at their worst step (T-998).)
const gfHzOf = (headCover: boolean) => `gfHz = clamp(${headCover ? 'max(uHaze, 1.0 - exp(-vGfHa / max(vGfS, 0.02)))' : 'uHaze'}, 0.0, 1.0);\n`;
const gfvLift = 'gfV = 1.0 - pow((1.0 - clamp(vGfBlade.x, 0.0, 1.0)) * (vGfS > 0.0 ? mix(min(1.0, vGfS / uGfSeen.x) / min(1.0, vGfS / uGfSeen.y), 1.0, gfHz) : 1.0), 1.0 + uTop * smoothstep(0.4, 0.95, vGfS));';
const fromPars = 'uniform vec2 uGfFrom;\n', rowWPars = 'uniform float uGfRowW;\n';
// (inside from the stood crop stands: each blade comes in at its own distance over the third inside it)
const fromFade = '  { float df = mix(uGfFrom.x, uGfFrom.y, fract(q + 0.25)); k *= smoothstep(df - 0.3, df, d); }\n';
// (a row crop's blades held within uGfRowW of their row's line, softly (w tanh(x / w)), so the soil between the rows
// shows at any distance however wide a far layer's tuft is; a maize field's rows from 25 m)
const WIN_LINE = '  if (wIn > 0.0) { float da = mix(uBand.x, uBand.y, fract(q + 0.5)); k *= smoothstep(da - 0.08 * wIn - 0.03, da, d); }\n';
const BN_LINE = '  vec3 bn = vec3(ca * normal.x - sa * normal.z, normal.y, sa * normal.x + ca * normal.z);';
const rowWHold = `  { float gfLine = floor(dot(root, uGfRows.xy) / uGfRows.z + 0.5) * uGfRows.z, gfX = dot(gfPos.xz, uGfRows.xy) - gfLine;
    gfPos.xz += uGfRows.xy * (uGfRowW * tanh(gfX / uGfRowW) - gfX); }
`;
// (T-999's headCover, spliced in only when set: the tip haze taken to the heads' cover along the eye's ray, headCoverOf;
// vGfS is the ray's sine to the ground at the tuft, 0 on a head's own card, whose uGfHeadA is 0)
const headCoverPars = 'varying float vGfHa;\n';
const headCoverVertPars = 'uniform vec4 uGfHeadA;\nvarying float vGfHa;\n';
const GRAZE_LINE = '  float graze = (1.0 - smoothstep(0.03, 0.12, abs(dot(normalize(toR), gn)))) * smoothstep(12.0, 30.0, d);\n';
// (uGfHeadA: x the heads' area the layer never draws as cards, y the area of those it does, which go one by one by
// rank from distance z to w, their share of the haze rising as they go, so the cards hand over to the haze over a band)
const headCoverPlace = `  vGfHa = uGfHeadA.x + uGfHeadA.y * clamp((d - uGfHeadA.z) / max(1e-3, uGfHeadA.w - uGfHeadA.z), 0.0, 1.0);
  if (aBlade.z > 0.5) { float gfCd = mix(uGfHeadA.z, uGfHeadA.w, q); k *= 1.0 - smoothstep(gfCd - 0.3, gfCd, d); }
`;
const HAZE_LINE = '  c = mix(c, hc, uHaze * smoothstep(uHazeFrom, 1.0, v) * (1.0 - step(0.5, vGfBlade.z)));';
const hazeCover = '  c = mix(c, hc, max(uHaze, 1.0 - exp(-vGfHa / max(vGfS, 0.02))) * smoothstep(uHazeFrom, 1.0, v) * (1.0 - step(0.5, vGfBlade.z)));';
// (T-1016: a cob crop's blades beyond the stood crop (from) stand for maize's broad green leaves, not a grass's
// sun-bleached tips: the warm lift of the tip and the straw tip on a quarter of the blades turned pale yellow every
// far blade seen from above, and a cob crop has no heads' haze to cover them. There the tip is the leaf's own green, a
// little lighter, and no blade gets a straw tip; spliced in only for a cob crop with from, so every other field compiles
// the same text as before.)
const TIP_LINE = '  vec3 tp = bs * mix(vec3(1.85, 1.6, 0.5), vec3(1.15, 1.08, 0.92), dr);';
const greenTip = '  vec3 tp = bs * mix(vec3(1.06, 1.1, 0.9), vec3(1.15, 1.08, 0.92), dr);';
const STRAW_TIP_LINE = '  c = mix(c, uStraw * (0.95 + 0.4 * fract(t * 19.1)), step(0.74, fract(t * 6.13)) * (1.0 - dr) * smoothstep(0.84, 0.9, v));';
const placeHead = `
  vec3 lp = position * k * vec3(1.0, tall, 1.0);
  vec2 xz = vec2(ca * lp.x - sa * lp.z, sa * lp.x + ca * lp.z);
  gfPos = vec3(root.x + xz.x, g.x + xz.x * g.y + xz.y * g.z, root.y + xz.y) + up * lp.y;
  vec3 off = aOff * k * tall;
  float stalk = step(0.5, vGfStalk(aBlade.z));
  // (a stalk at least a pixel wide: its half-width grown with distance past the culm's own)
  if (stalk > 0.5) off = aOff * k * max(1.0, uCapPx / ${CAP_PX}.0 * d / max(1e-5, length(aOff)));
  if (uTurn > 0.5 && stalk < 0.5) {
    vec2 tc = normalize(uCam.xz - gfPos.xz + 1e-4);
    off = vec3(tc.y * off.x, off.y, -tc.x * off.x);
  } else off = vec3(ca * off.x - sa * off.z, off.y, sa * off.x + ca * off.z);
  float wy = lp.y + max(0.0, off.y) * 0.5 * (1.0 - stalk);
  vec2 pu = uWindDir * (ln + fl) * v * v * wy;
  gfPos += off;
  gfPos.xz += pu;
  gfPos.y -= dot(pu, pu) / max(0.02, 2.0 * wy + 1e-3) * step(1e-4, wy);
  objectNormal = normalize(mix(vec3(0.0, 1.0, 0.0), gn, 0.5));
  vGfBlade = aBlade;
  vGfUv = uv;
  vGfS = 0.0;
  vGfMix = vec3(0.0, max(smoothstep(uFar.x, uFar.y, d), graze * 0.7), 0.0);
}
`;

const fragmentPars = `
uniform vec3 uLeaf, uStraw, uHeadC, uGround, uGroundFar;
uniform float uVariation, uHeadOwn, uGroundBlend, uThrough, uSward, uGain, uHaze, uHazeFrom, uTop, uGfTopFade;
varying vec3 vGfBlade;
varying vec3 vGfTuft;
varying vec3 vGfMix;
varying float vGfS;
float gfV, gfTopK;
#ifdef GF_HEADS
uniform sampler2D uHeadTex;
varying vec2 vGfUv;
#endif
`;

// The blade's colour, per pixel, as the detailed grass works it out (packages/three glsl/grass.ts, grassColour):
// per-blade hue and value from the tint, dry blades straw, the root darker and bluer, the upper third lighter and
// yellower, one blade in four with a straw tip; a stalk toward straw, a head paler toward straw or in its own colour,
// shaded by its picture (dark at a spikelet's foot), the picture's pixels under half covered not drawn (the heads'
// own material only, so the blades keep the GPU's early depth test). The tips toward the head's colour by uHaze
// where a layer draws fewer heads than the detailed patch has. Then the sward's gain (swardGain: the shade a detailed
// sward casts on itself, which the field cannot), and the ground's colour at the foot and over the whole tuft toward
// the outer edge. Mirrored in TypeScript by bladeAlbedo.
const colourFragment = `
// (T-978: a far layer's blade is one straight triangle, its area heaped at the dark root, where the near layer's
// curved strip lays its lighter upper part over toward the sky; seen from above (vGfS, the sine of the view's angle to
// the ground) the far layers read darker than the near one and the near layer's reach showed as a pale disc. Their
// colour is read further up the blade the more steeply they are seen: v taken to 1 - (1 - v)^(1 + uTop s), s rising
// from 0 at a sine of 0.4 (an eye 1.7 m up sees none of it past 3.5 m) to 1 at 0.95, uTop
// fitted so that rings of the field seen from 20 m straight above agree within 5 of 255 across the hand-overs.)
gfV = 1.0 - pow(1.0 - clamp(vGfBlade.x, 0.0, 1.0), 1.0 + uTop * smoothstep(0.4, 0.95, vGfS));
{
  float v = gfV, t = vGfBlade.y;
  float pt = mod(vGfBlade.z - 1.0, 2.0);
  float stk = step(0.5, vGfBlade.z) * step(pt, 0.5), hd = step(0.5, vGfBlade.z) * step(0.5, pt);
  float hs = 1.0;
#ifdef GF_HEADS
  float ha = 1.0;
  if (hd > 0.5) {
    vec4 hp = texture2D(uHeadTex, vGfUv);
    // (sharpened while the picture is magnified, its own mean coverage once a texel is under a pixel)
    float fp = length(fwidth(vGfUv * vec2(${HEAD_TEX_W * HEAD_VARIANTS}.0, ${HEAD_TEX_H}.0)));
    ha = mix(clamp((hp.a - 0.5) / max(fwidth(hp.a), 1e-4) + 0.5, 0.0, 1.0), hp.a, smoothstep(1.0, 3.0, fp));
    if (ha < 0.02) discard;
    hs = hp.r;
  }
#endif
  vec3 bs = uLeaf;
  float gg = clamp(t / 0.8, 0.0, 1.0);
  bs *= mix(vec3(1.0), mix(vec3(0.86, 0.97, 1.1), vec3(1.12, 1.04, 0.7), gg), uVariation);
  bs *= 1.0 + (fract(t * 7.31) - 0.5) * 0.7 * uVariation;
  float dr = smoothstep(0.83, 0.87, t);
  bs = mix(bs, uStraw * (0.85 + 0.55 * fract(t * 13.7)), dr);
  bs *= (0.42 + 1.05 * pow(fract(t * 3.91), 0.9)) * mix(vec3(0.92, 1.0, 1.1), vec3(1.12, 1.04, 0.8), fract(t * 5.37) * (1.0 - dr));
  vec3 rt = mix(vec3(dot(bs, vec3(0.3, 0.6, 0.1))), bs, 0.55) * mix(vec3(0.15, 0.21, 0.3), vec3(0.4, 0.38, 0.34), dr);
  vec3 tp = bs * mix(vec3(1.85, 1.6, 0.5), vec3(1.15, 1.08, 0.92), dr);
  vec3 c = mix(rt, bs, smoothstep(0.1, 1.0, v));
  c = mix(c, tp, smoothstep(0.5, 0.97, v));
  c = mix(c, uStraw * (0.95 + 0.4 * fract(t * 19.1)), step(0.74, fract(t * 6.13)) * (1.0 - dr) * smoothstep(0.84, 0.9, v));
  vec3 hc = mix(uLeaf, uHeadC, 0.6 + 0.4 * uHeadOwn) * 1.25;
  c = mix(c, hc, uHaze * smoothstep(uHazeFrom, 1.0, v) * (1.0 - step(0.5, vGfBlade.z)));
  c = mix(c, hc * (0.6 + 0.35 * hs) * (0.9 + 0.25 * fract(t * 17.3)), hd);
  c *= vGfTuft * uGain;
  c = mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 0.9);
  // (T-983: the far fade, by distance and at a grazing angle, goes to uGroundFar: the floor as it is seen there, which
  // for a ground with floor.graze is the crop side-on, not its top-down mean; uGround otherwise)
  c = mix(c, uGround, vGfMix.x * uGroundBlend * step(vGfMix.y, vGfMix.x * uGroundBlend));
  c = mix(c, uGroundFar, vGfMix.y * step(vGfMix.x * uGroundBlend, vGfMix.y));
  // (T-980: seen steeply from above, the far layers' few wide blades read as coarse strokes and a crop's as sparse
  // spikes over the floor; there they go over to the ground's colour (the floor's baked mean, which carries the sward's
  // own fine grain) by uGfTopFade, from a view sine of 0.45 to 0.9. 0, the default, leaves every pixel as it was)
  gfTopK = uGfTopFade * smoothstep(0.45, 0.9, vGfS);
  c = mix(c, uGround, gfTopK);
  c *= 1.0 + vGfMix.z;
  diffuseColor.rgb = c;
#ifdef GF_HEADS
  diffuseColor.a = ha;
#endif
}
`;

// After three's lights: the sward's own shade (the sun reaches the lower blades through the blades round them, which
// the field does not draw into a shadow map, so the direct light falls off down the blade as through a canopy, after
// Beer and Lambert), gone where the blade takes the ground's colour (its foot, and toward the outer edge); then the sun through the
// thin blades, strongest seen against it and toward the tips.
const throughFragment = `
reflectedLight.directDiffuse *= mix(mix(uSward, 1.0, smoothstep(0.0, 1.0, gfV)), 1.0, max(max(vGfMix.y, vGfMix.x * uGroundBlend), gfTopK));
#if NUM_DIR_LIGHTS > 0
{
  vec3 L = directionalLights[0].direction;
  float bk = max(0.0, dot(-geometryViewDir, L));
  reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * uThrough * (1.0 - vGfMix.y) * smoothstep(0.2, 1.0, vGfBlade.x) * (0.15 + bk * bk * bk);
}
#endif
`;

// T-996: the cheaper shadow lookup (GrassFieldOptions.shadowFilter), spliced in only when the option is set and the
// renderer draws shadows. Percentage-closer filtering compares the depth map with the point's depth at a few texels and
// averages the answers (Reeves, Salesin and Cook, "Rendering Antialiased Shadows with Depth Maps", SIGGRAPH 1987); with
// a comparison sampler and linear filtering the hardware does it for the 2 x 2 texels round the point in one fetch,
// their answers weighted bilinearly, so one fetch gives an edge one texel wide with no stair-steps. three's PCF takes
// five such fetches on a disc 3 texels wide turned per pixel; on grass, drawn many layers deep, that was 0.6 to 0.7 ms
// of a 1080p @2 frame under the orchard's and savanna's trees (T-995). gfShadow keeps three's getShadow's arguments,
// bias and edge test so it stands in for it by name (a macro after three's own definitions).
// 'vertex' (the far layers, uLayer >= 1): the one fetch is made per vertex for the first directional light (the sun)
// and carried up the blade as a varying, a blade being narrow and a far layer's blade a single triangle; the near layer
// keeps the per-pixel fetch.
const shadowPars = `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
float gfShadow( sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 c ) {
  c.xyz /= c.w;
#ifdef USE_REVERSED_DEPTH_BUFFER
  c.z -= bias;
#else
  c.z += bias;
#endif
  bool inside = c.x >= 0.0 && c.x <= 1.0 && c.y >= 0.0 && c.y <= 1.0 && c.z <= 1.0;
  return inside ? mix( 1.0, texture( map, c.xyz ), intensity ) : 1.0;
}
#endif
`;
const shadowFragOne = `${shadowPars}#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
#define getShadow gfShadow
#endif
`;
const shadowFragVertex = `${shadowPars}#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
#if NUM_DIR_LIGHT_SHADOWS > 0
uniform float uLayer;
varying float vGfShadow;
float gfShadowAt( sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 c ) {
  return uLayer > 0.5 && c == vDirectionalShadowCoord[ 0 ] ? vGfShadow : gfShadow( map, size, intensity, bias, radius, c );
}
#define getShadow gfShadowAt
#else
#define getShadow gfShadow
#endif
#endif
`;
// ('far': the one fetch in the layers beyond the near one; the near layer, to 4 m, keeps the scene's filter)
const shadowFragFar = `${shadowPars}#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF )
uniform float uLayer;
float gfShadowFar( sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 c ) {
  return uLayer > 0.5 ? gfShadow( map, size, intensity, bias, radius, c ) : getShadow( map, size, intensity, bias, radius, c );
}
#define getShadow gfShadowFar
#endif
`;
const shadowVertPars = `#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
varying float vGfShadow;
${shadowPars}#endif
`;
const shadowVert = `
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
  vGfShadow = uLayer > 0.5 ? gfShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, 0.0, vDirectionalShadowCoord[ 0 ] ) : 1.0;
#endif
`;

// ---------------------------------------------------------------------------------------------------------------

const EMPTY = () => {
  const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
};
const xf = (m: FieldMap | undefined, base: FieldMap | undefined) => {
  const min = m?.min ?? base?.min ?? [0, 0], size = m?.size ?? base?.size ?? [1, 1];
  return new THREE.Vector4(min[0], min[1], 1 / size[0], 1 / size[1]);
};
/** Makes the grass field for a grass recipe. Returns null when the renderer given cannot read textures in the vertex
 * shader (or the recipe is not grass). Add `object` to the scene and call `update(camera, time)` each frame. */
export function createGrassField(recipe: Recipe, options: GrassFieldOptions = {}): GrassField | null {
  if (recipe.kind !== 'grass') return null;
  // (a WebGPU renderer always reads textures in the vertex stage, and has no `capabilities`)
  const gpuRenderer = !!(options.renderer as unknown as { isWebGPURenderer?: boolean } | undefined)?.isWebGPURenderer;
  if (options.renderer && !gpuRenderer && !(options.renderer.capabilities.maxVertexTextures > 0)) return null;
  const look0 = fieldLook(recipe), drawn = Math.min(1, Math.max(0, options.heads ?? 1));
  // (the look the cards are planned from: the recipe's with only `heads` of its heads a square metre; its haze from
  // the recipe's own, look0)
  const look = drawn < 1 ? { ...look0, headsPerM2: look0.headsPerM2 * drawn } : look0;
  const radius = options.radius ?? 60, fade = Math.min(1, Math.max(0.05, options.fade ?? 0.4));
  const layers = fieldLayers(radius, options.density ?? 1, options.fullRadius ?? 2.4), R = layers[layers.length - 1].reach;
  const wind = options.wind ?? createWindUniforms(), ownWind = !options.wind;
  const empty = EMPTY();
  const h = options.height;
  // (the seed heads' picture, painted from the recipe; a 64 x 64 RGBA texture with its own coverage-kept levels)
  const pic = look0.headsPerM2 > 0 ? paintHeads(look0) : null;
  let headTex: THREE.DataTexture | null = null;
  if (pic) {
    headTex = new THREE.DataTexture(pic.levels[0], pic.width, pic.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    let w = pic.width, hh = pic.height;
    headTex.mipmaps = pic.levels.map((data) => { const m = { data, width: w, height: hh }; w = Math.max(1, w >> 1); hh = Math.max(1, hh >> 1); return m; }) as unknown as THREE.DataTexture['mipmaps'];
    headTex.generateMipmaps = false;
    headTex.minFilter = THREE.LinearMipmapLinearFilter; headTex.magFilter = THREE.LinearFilter;
    headTex.wrapS = headTex.wrapT = THREE.ClampToEdgeWrapping;
    headTex.needsUpdate = true;
  }
  const clear = new Array(8).fill(0).map(() => new THREE.Vector4());
  const shared = {
    uCam: { value: new THREE.Vector3() },
    uSeed: { value: fieldSeed(look) },
    uHeightMap: { value: h?.texture ?? empty }, uHeightXf: { value: xf(h, h) },
    uHeightK: { value: new THREE.Vector3(h?.scale ?? 1, h?.offset ?? 0, h ? 1 : 0) },
    uMaskMap: { value: options.mask?.texture ?? empty }, uMaskXf: { value: xf(options.mask, h) },
    uTintMap: { value: options.tint?.texture ?? empty }, uTintXf: { value: xf(options.tint, h) },
    uMapsOn: { value: new THREE.Vector2(options.mask ? 1 : 0, options.tint ? 1 : 0) },
    uClear: { value: clear }, uClearN: { value: 0 },
    // (the far blades' most half-width a metre away, in metres: CAP_PX pixels over the pixels a radian, set in update)
    uCapPx: { value: CAP_PX / 1000 },
    uSway: { value: look.sway }, uStiff: { value: look.stiffness },
    uLeaf: { value: new THREE.Color(look.leaf) }, uStraw: { value: new THREE.Color(look.straw) },
    uHeadC: { value: new THREE.Color(look.headColour) }, uHeadOwn: { value: look.headOwn ? 1 : 0 },
    uVariation: { value: look.variation },
    uGround: { value: options.groundColour !== undefined ? new THREE.Color(options.groundColour) : fieldGroundColour(recipe) }, uGroundFar: { value: options.groundFarColour !== undefined ? new THREE.Color(options.groundFarColour) : options.groundColour !== undefined ? new THREE.Color(options.groundColour) : fieldGroundColour(recipe) }, uGroundBlend: { value: options.groundBlend ?? 0.8 },
    uThrough: { value: 0.35 }, uSward: { value: 0.6 }, uGain: { value: swardGain(look) },
    // (the tufts go over to the ground's colour from a sixth of the radius out, wholly by 0.9 of it, so the far
    // layers' sparser tufts and the thinning ring read as the ground's own colour, not as separate dark tufts)
    uFar: { value: new THREE.Vector2(R * 0.15, R * 0.9) },
    uHeadTex: { value: headTex ?? empty }, uLift: { value: grazeLift(look) },
    uTime: wind.uTime, uWind: wind.uWind, uWindDir: wind.uWindDir, uBend: wind.uBend,
  };
  const sh = options.share, rows = options.rows && options.rows.spacing > 0 ? options.rows : null;
  // (the rows' normal, across them, their spacing and pull)
  if (rows) { const a = (rows.angle * Math.PI) / 180; Object.assign(shared, { uGfRows: { value: new THREE.Vector4(-Math.sin(a), Math.cos(a), rows.spacing, Math.min(1, Math.max(0, rows.pull ?? 0.85))) } }); }
  const rowW = rows ? Math.max(0, rows.width ?? 0) : 0;
  if (rowW > 0) Object.assign(shared, { uGfRowW: { value: rowW } });
  const from = Math.max(0, options.from ?? 0);
  // (T-998: farLight, spliced in only when set, as T-993's options, so a field without it compiles the same text)
  const farLight = Math.min(1, Math.max(0, options.farLight ?? 0));
  const headCover = !!options.headCover && !!pic;
  // (T-1000: holdCover, unset for every field but a ground's that asks for it: see layerPlan)
  const hold = options.holdCover !== undefined ? Math.min(1, Math.max(0.05, options.holdCover)) : undefined;
  if (farLight > 0) Object.assign(shared, { uGfFarLight: { value: farLight } });
  if (from > 0) Object.assign(shared, { uGfFrom: { value: new THREE.Vector2(from * 0.67, from) } });
  // (T-1016: a cob crop's far blades keep green tips: see greenTip)
  const cobTip = from > 0 && look0.head === 'cob';
  const tipped = (text: string) => (cobTip ? text.replace(TIP_LINE, greenTip).replace(STRAW_TIP_LINE + '\n', '') : text);
  if (sh) Object.assign(shared, {
    uGfShareMap: { value: sh.texture }, uGfShareB: { value: new THREE.Vector4(sh.a, sh.b, sh.share, 1 / Math.max(1e-3, sh.most)) },
    uGfShareK: { value: new THREE.Vector3(1 / sh.period, sh.patchiness, sh.ramp) },
  });
  const setClear = (discs: GrassFieldClear[]) => {
    const n = Math.min(8, discs.length);
    for (let i = 0; i < n; i++) clear[i].set(discs[i].x, discs[i].z, discs[i].radius, Math.max(0.01, discs[i].soft ?? 0.3));
    shared.uClearN.value = n;
  };
  setClear(options.clear ?? []);
  const group = new THREE.Group();
  group.name = 'grass-field';
  group.matrixAutoUpdate = false;
  const stats: GrassFieldStats = { drawCalls: 0, triangles: 0, instances: 0, drawn: { drawCalls: 0, triangles: 0 }, layers: [] };
  const geometries: THREE.BufferGeometry[] = [], materials: THREE.Material[] = [];
  // (each sector's mesh, its layer's cell size, reach and its directions, for the view test; a sector's seed heads
  // are a child of its mesh, so they show and hide with it)
  const sectors: { mesh: THREE.Mesh; core: boolean; a0: number; a1: number; tris: number; draws: number; high: number }[] = [];
  const material = (own: Record<string, unknown>, heads: boolean) => {
    // (WebGPU: the TSL material, gpu-hooks.ts; the same uniforms, so update() and setClear drive it as they do this one)
    if (gpuHooks.grassField) {
      const g = gpuHooks.grassField(own, heads, { share: !!sh, rows: !!rows, rowW: rowW > 0, from: from > 0, farLight, headCover, cobTip, capPx: CAP_PX, headTex: [HEAD_TEX_W * HEAD_VARIANTS, HEAD_TEX_H], shadowFilter: options.shadowFilter ?? null }) as THREE.Material;
      g.userData.field = own;
      materials.push(g);
      return g;
    }
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    // (the heads' cards: alpha to coverage where the drawing buffer is multisampled, the alpha sharpened to the
    // pixel's footprint near, so the edge is a one-pixel ramp and the inside solid (Golus, "Anti-aliased Alpha Test:
    // The Esoteric Alpha To Coverage", 2017), and far the picture's mean coverage. Without multisampling every pixel
    // over 2% covered is drawn whole, so far heads read heavier.)
    if (heads) { m.defines = { GF_HEADS: '' }; m.alphaToCoverage = true; }
    if (sh) m.defines = { ...m.defines, GF_SHARE: '' };
    if (rows) m.defines = { ...m.defines, GF_ROWS: '' };
    // (T-996: the cheaper shadow lookup only where it is asked for and the renderer draws shadows, so every other
    // field compiles the text it did before; the cache key follows the same test)
    const shf = () => (options.shadowFilter && options.renderer?.shadowMap.enabled && options.renderer.shadowMap.type === THREE.PCFShadowMap ? options.shadowFilter : null);
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, own);
      const sf = shf();
      // (T-993's options spliced in only when set: see fromPars)
      let common = placeCommon, blade = placeBlade;
      if (from > 0) common = common.replace(WIN_LINE, WIN_LINE + fromFade);
      if (rowW > 0) blade = blade.replace(BN_LINE, rowWHold + BN_LINE);
      if (headCover) common = common.replace(GRAZE_LINE, GRAZE_LINE + headCoverPlace);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${vertexPars}${from > 0 ? fromPars : ''}${rowW > 0 ? rowWPars : ''}${headCover ? headCoverVertPars : ''}`)
        .replace('#include <beginnormal_vertex>', common + (heads ? placeHead : blade))
        .replace('#include <begin_vertex>', 'vec3 transformed = gfPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${fragmentPars}${farLight > 0 ? farLightPars : ''}${headCover ? headCoverPars : ''}`)
        .replace('#include <color_fragment>', `#include <color_fragment>\n${tipped((farLight > 0 ? colourFragment.replace(GFV_LINE, gfHzOf(headCover) + gfvLift) : colourFragment).replace(HAZE_LINE, headCover ? hazeCover : HAZE_LINE))}`)
        // (the normal is mostly the ground's: a blade's back face keeps it rather than turning it into the ground; T-980:
        // wholly the ground's as the blade goes over to the ground's colour from above, gfTopK)
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\nnormal = normalize(mix(normalize(vNormal), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, ${farLight > 0 ? 'max(gfTopK, vGfMix.y * uGfFarLight * (1.0 - gfHz))' : 'gfTopK'}));`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${throughFragment}`);
      if (sf) shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${sf === 'vertex' && !heads ? shadowFragVertex : sf === 'far' ? shadowFragFar : shadowFragOne}`);
      if (sf === 'vertex' && !heads) shader.vertexShader = shader.vertexShader
        .replace('#include <shadowmap_pars_vertex>', `#include <shadowmap_pars_vertex>\n${shadowVertPars}`)
        .replace('#include <shadowmap_vertex>', `#include <shadowmap_vertex>\n${shadowVert}`);
    };
    m.customProgramCacheKey = () => (heads ? 'foliage-grass-field-heads-5' : 'foliage-grass-field-5') + (sh ? '-share' : '') + (rows ? '-rows' : '') + (rowW > 0 ? '-roww' : '') + (from > 0 ? '-from' : '') + (cobTip ? '-gt' : '') + (farLight > 0 ? '-fl' : '') + (headCover ? '-hc' : '') + (shf() ? '-sh' + shf() : '');
    m.userData.field = own;
    materials.push(m);
    return m;
  };
  const geometry = (arrays: Record<string, [Float32Array, number]>, index: Uint16Array) => {
    const g = new THREE.BufferGeometry();
    for (const [name, [data, n]] of Object.entries(arrays)) g.setAttribute(name, new THREE.BufferAttribute(data, n));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    geometries.push(g);
    return g;
  };
  const instanced = (base: THREE.BufferGeometry, cells: THREE.InstancedBufferAttribute) => {
    const g = new THREE.InstancedBufferGeometry();
    for (const name of Object.keys(base.attributes)) g.setAttribute(name, base.getAttribute(name));
    g.setIndex(base.getIndex());
    g.setAttribute('aCell', cells);
    g.instanceCount = cells.count;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    geometries.push(g);
    return g;
  };
  const meshOf = (g: THREE.BufferGeometry, m: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.receiveShadow = options.receiveShadow ?? true;
    mesh.castShadow = false;
    mesh.matrixAutoUpdate = false;
    mesh.name = name;
    return mesh;
  };
  layers.forEach((layer, k) => {
    const prev = layers[k - 1], last = k === layers.length - 1;
    // (T-993: a layer wholly inside `from` is never seen: not built)
    if (from > 0 && !last && layer.reach <= from * 0.67) return;
    const tuft = layerTuft(look, layers, k, hold), plan = layerPlan(look, layers, k, hold), hp = headPlan(look, layers, k, headCover);
    const base = geometry({ position: [tuft.position, 3], normal: [tuft.normal, 3], aBlade: [tuft.blade, 3], aRank: [tuft.rank, 1], aSide: [tuft.side, 2] }, tuft.index);
    const heads = pic && hp.heads ? buildHeads(look, layers, k, pic, headCover) : null;
    // (T-1007: with headCover, the heads' instances only where their cards can show, headReach)
    const [hIn, hOut] = headReach(look0, layers, k, headCover);
    const headCells = hOut < Infinity ? sectorCells(Math.min(layer.reach, hOut), layer.cell) : null;
    const headBase = heads && geometry({ position: [heads.position, 3], normal: [heads.normal, 3], aBlade: [heads.blade, 3], aRank: [heads.rank, 1], aOff: [heads.off, 3], uv: [heads.uv, 2] }, heads.index);
    // (the band: this layer fades in over the outer 40% of the one inside it, and out over its own outer 40%, or at
    // the last, over the share `fade` of the radius; the near layer's inside is never thinned)
    const band = new THREE.Vector4(prev ? prev.reach * 0.6 : 0, prev ? prev.reach : 0, last ? layer.reach * (1 - fade) : layer.reach * 0.6, layer.reach);
    const own = {
      ...shared, uGain: { value: shared.uGain.value * (k >= 2 ? FAR_GAIN : 1) }, uCellSize: { value: layer.cell }, uLayer: { value: k }, uBand: { value: band },
      ...(farLight > 0 ? { uGfSeen: { value: new THREE.Vector2(...seenDepthOf(look, layers, k, hold)) } } : {}),
      uGfTopFade: { value: k >= 1 ? Math.min(1, Math.max(0, options.topFade ?? 0)) : 0 },
      uHeadP: { value: 0 }, uHeadN: { value: 0 },
      uCapOn: { value: k >= 2 ? 1 : 0 }, uTurn: { value: 0 }, uOpen: { value: openOf(look, layers, k, hold) }, uTop: { value: TOP_LIFT[Math.min(k, 3)] }, uHaze: { value: pic ? fieldHaze(look0, layers, k, pic, drawn, headCover) : 0 },
      // (T-983: where on the blade the haze starts: at 0.6 of its height, the top 40%; for an ear crop in a layer with no
      // ear cards, below the foot (-2: three quarters of the haze at the foot, all of it at the tip), as from 25 m on a
      // crop's sward seen side-on is ears over ears, and a far layer's few wide blades showed their dark feet)
      uHazeFrom: { value: look0.head === 'ear' && !hp.heads ? -2 : 0.6 },
      ...(headCover ? { uGfHeadA: { value: headCoverOf(look0, layers, k, pic!, drawn, cardBand(look0, layers, k, true), true) } } : {}),
    };
    const m = material(own, false);
    const mh = headBase && material({ ...own, uHeadP: { value: hp.share }, uHeadN: { value: hp.heads }, uTurn: { value: hp.crossed ? 0 : 1 }, uHaze: { value: 0 }, uHazeFrom: { value: 0.6 }, ...(headCover ? { uGfHeadA: { value: new THREE.Vector4(0, 0, ...cardBand(look0, layers, k, true)) } } : {}) }, true);
    let tufts = 0;
    sectorCells(layer.reach, layer.cell).forEach((cells, q) => {
      // (a core wholly inside the band where this layer has not yet faded in draws nothing at eye height; T-978 keeps
      // it for a camera high above, where the hand-over counts its height and this layer stands under it: `high` is
      // how far above an eye's height the camera must be for it to draw, and it is not counted in stats, which are
      // for the eye's height)
      const high = q === SECTORS ? Math.max(0, band.x - (CORE + 1.5) * layer.cell * Math.SQRT2) : 0;
      const at = new THREE.InstancedBufferAttribute(new Float32Array(cells), 2);
      const mesh = meshOf(instanced(base, at), m, `grass-field-${k}-${q}`);
      let tris = tuft.triangles * at.count, draws = 1;
      // (T-1007: the heads' own cells where headReach trims them: the sector's cells within its outer reach, less those
      // whose every tuft is nearer than its inner one, a cell's farthest tuft from a camera in cell 0 being whole cells
      // and 1.5 more out)
      let hat = at;
      if (headCells) {
        const pairs: number[] = [];
        for (let i = 0; i < headCells[q].length; i += 2) {
          const ci = headCells[q][i], cj = headCells[q][i + 1];
          if (Math.hypot((Math.abs(ci + 0.5) + 1.5) * layer.cell, (Math.abs(cj + 0.5) + 1.5) * layer.cell) >= hIn) pairs.push(ci, cj);
        }
        hat = new THREE.InstancedBufferAttribute(new Float32Array(pairs), 2);
      }
      if (headBase && mh && hat.count) {
        mesh.add(meshOf(instanced(headBase, hat), mh, `grass-field-heads-${k}-${q}`));
        tris += heads!.triangles * hat.count; draws++;
        stats.triangles += heads!.triangles * hat.count;
      }
      group.add(mesh);
      const a0 = -Math.PI + (q * 2 * Math.PI) / SECTORS;
      sectors.push({ mesh, core: q === SECTORS, a0, a1: a0 + (2 * Math.PI) / SECTORS, tris, draws, high });
      if (high > 0) { mesh.userData.gfHigh = high; if (headBase && hat.count) stats.triangles -= heads!.triangles * hat.count; return; }
      tufts += at.count;
      stats.drawCalls += draws;
    });
    stats.triangles += tuft.triangles * tufts;
    stats.instances += tufts;
    stats.layers.push({ cell: layer.cell, reach: layer.reach, tufts, blades: plan.blades, segments: plan.segs, bladeWidth: plan.width, trianglesPerTuft: tuft.triangles, heads: hp.heads, headTriangles: heads?.triangles ?? 0 });
  });
  const eye = new THREE.Vector3(), inv = new THREE.Matrix4(), corner = new THREE.Vector3(), size = new THREE.Vector2();
  const NDC = [[-1, -1], [1, -1], [1, 1], [-1, 1]], MARGIN = (15 * Math.PI) / 180;
  return {
    object: group, stats, uniforms: shared, setClear,
    update(camera, time, strength = 0.35) {
      camera.updateMatrixWorld();
      camera.getWorldPosition(eye);
      shared.uCam.value.copy(eye);
      // (pixels a radian: the drawing buffer's height over the view's height in radians; without the renderer, 2160)
      const cam = camera as THREE.PerspectiveCamera;
      if (cam.isPerspectiveCamera) {
        const px = options.renderer ? options.renderer.getDrawingBufferSize(size).y : 2160;
        shared.uCapPx.value = (CAP_PX * Math.tan(((cam.fov / cam.zoom) * Math.PI) / 360)) / Math.max(1, px);
      }
      // The view test, in the ground's plane: the directions of the view's four corner rays seen from above span the
      // directions the camera can see from where it stands (the view is a cone from the eye); a sector is drawn when
      // its directions overlap that span widened by 15 degrees. When a corner ray points nearly straight down or up,
      // or back past the side, every direction is in view. The core round the camera is always drawn.
      let lo = Infinity, hi = -Infinity, all = options.cull === false || !(camera as THREE.PerspectiveCamera).isPerspectiveCamera;
      if (!all) {
        inv.copy(camera.projectionMatrixInverse);
        const fwd = corner.set(0, 0, 0.5).applyMatrix4(inv).applyMatrix4(camera.matrixWorld).sub(eye);
        const yaw = Math.atan2(fwd.z, fwd.x);
        if (Math.hypot(fwd.x, fwd.z) < 0.15 * fwd.length()) all = true;
        for (const [x, y] of NDC) {
          if (all) break;
          const d = corner.set(x, y, 0.5).applyMatrix4(inv).applyMatrix4(camera.matrixWorld).sub(eye);
          const hl = Math.hypot(d.x, d.z);
          if (hl < 0.15 * d.length()) { all = true; break; }
          let a = Math.atan2(d.z, d.x) - yaw;
          a = Math.atan2(Math.sin(a), Math.cos(a));
          if (Math.abs(a) > Math.PI * 0.75) { all = true; break; }
          lo = Math.min(lo, a); hi = Math.max(hi, a);
        }
        lo += yaw - MARGIN; hi += yaw + MARGIN;
      }
      stats.drawn.drawCalls = 0; stats.drawn.triangles = 0;
      // (the camera's height above the ground under it, from the height map's own data when it has them, for the
      // cores only a high camera needs; a height texture without data on the page's side: those cores always drawn)
      const hd = (h?.texture as THREE.DataTexture | undefined)?.image?.data as ArrayLike<number> | undefined;
      let above = eye.y;
      if (h && hd) {
        const w = (h.texture as THREE.DataTexture).image.width, hh = (h.texture as THREE.DataTexture).image.height, xf0 = shared.uHeightXf.value;
        const i = Math.min(w - 1, Math.max(0, Math.floor((eye.x - xf0.x) * xf0.z * w))), j = Math.min(hh - 1, Math.max(0, Math.floor((eye.z - xf0.y) * xf0.w * hh)));
        above = eye.y - (hd[j * w + i] * (h.scale ?? 1) + (h.offset ?? 0));
      } else if (h) above = Infinity;
      for (const s of sectors) {
        let seen = all || s.core;
        if (s.high > 0 && above - 1.7 < s.high - 1) seen = false;
        // (the sector's directions against the span, either way round the circle)
        for (let k = -1; k <= 1 && !seen; k++) seen = s.a1 + k * 2 * Math.PI > lo && s.a0 + k * 2 * Math.PI < hi;
        s.mesh.visible = seen;
        if (seen) { stats.drawn.drawCalls += s.draws; stats.drawn.triangles += s.tris; }
      }
      // (under reduced motion the grass stands still: the wind's clock stops, the lean of a calm day stays)
      if (ownWind) updateWind(wind, motionOff() ? 0 : time, strength, { sway: look.sway, stiffness: look.stiffness });
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      empty.dispose();
      headTex?.dispose();
      group.clear();
    },
  };
}

/** How much darker a sward of this grass reads than its blades lit alone. The detailed patch shades itself (its
 * blades stand in each other's shadow in the shadow map, and its lower blades are hidden in the shade of the upper);
 * the field cannot, and its normals lean to the ground's, which the sun lights more fully. Fitted, T-965, to the mean
 * colour of the field's blades against a broad block of the detailed plant from the same recipe seen from eye height
 * at 3 and 6 m, over lawn, meadow, tall fescue, savanna grass and wild meadow: one number with no clear trend in the
 * leaf area, a little lower for dry grass, whose straw lets less light through. With it the colour is taken a tenth
 * of the way to its grey (the detailed blades' soft highlight, which Lambert lacks, is the light's colour).
 * (T-959 had a leaf-area term, after Monsi and Saeki 1953, fitted to a sparser field seen from 10 m; with the field
 * now as dense as the detailed sward near the eye it no longer fitted.) */
export function swardGain(look: FieldLook) {
  // (a short sward lower again: seen from above, its blades' normals bent to the ground's take the sun fully, where
  // the detailed lawn's upright blades do not)
  const t = Math.min(1, Math.max(0, (look.height - 0.08) / 0.22));
  return 0.52 * (1 - 0.3 * look.dryness) * (0.8 + 0.2 * t * t * (3 - 2 * t));
}

/** T-998: a layer's blades' own area (one side) a square metre of ground: the sward's leaf area index, as near as the
 * field's tufts carry it. */
export function sideArea(look: FieldLook, layers: FieldLayer[], k: number, hold?: number): number {
  const t = layerTuft(look, layers, k, hold), P = t.position, I = t.index;
  let a = 0;
  for (let i = 0; i < I.length; i += 3) {
    const p = I[i] * 3, q = I[i + 1] * 3, r = I[i + 2] * 3;
    const ux = P[q] - P[p], uy = P[q + 1] - P[p + 1], uz = P[q + 2] - P[p + 2], vx = P[r] - P[p], vy = P[r + 1] - P[p + 1], vz = P[r + 2] - P[p + 2];
    a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return a / (layers[k].cell * layers[k].cell);
}
/** T-998: how deep into the sward the eye sees, for the field's farLight. A sward of upright blades is a turbid medium
 * (Monsi and Saeki, "Uber den Lichtfaktor in den Pflanzengesellschaften", 1953; Ross, "The Radiation Regime and
 * Architecture of Plant Stands", 1981): a ray falling at sine s through blades of area index c a metre of height
 * reaches depth z unhidden with probability exp(-G c z / (H s)), so the mean depth seen, as a share of the blade's
 * height, is s / (G c), and at most the whole blade. A far layer, planned with fewer and wider blades (smaller c),
 * so showed more of its dark lower blade than the near one at the same distance, and the grass stepped darker at
 * every hand-over (meadow at eye height: the far layer alone 44 against the one inside it 67 at 15 to 20 m). Each
 * layer's colour is therefore read at the depth the near layer would show: its depth below the tip scaled by
 * D0 / Dk, D = min(1, s / (SEEN c)), which goes continuously with the view's sine (so with distance and eye height)
 * and is 1 where both layers show their whole blade. Returns (SEEN c0, SEEN ck) for the shader. SEEN, G over the
 * blade's height, is one constant for every field, calibrated on the layers' readings alone (T-998). */
export function seenDepthOf(look: FieldLook, layers: FieldLayer[], k: number, hold?: number): [number, number] {
  const c0 = sideArea(look, layers, 0, hold), ck = k ? sideArea(look, layers, k, hold) : c0;
  return [SEEN * c0, SEEN * Math.min(c0, ck)];
}
export const SEEN = 0.0175;

/** The far layers' blades are single triangles, whose area lies mostly toward the dark root, where a curved blade's
 * lies along its length: so much lighter again, fitted with swardGain at 12 m. */
export const FAR_GAIN = 1.35;

/** How much lighter short grass reads seen at a grazing angle: there the eye meets only the sward's sunlit top, which
 * the detailed lawn and meadow show (their mean colour at 12 m from eye height is far lighter than at 3 m) and the
 * field's few far blades, shown root to tip, do not. The colour is lifted by up to GRAZE_LIFT as the view's angle to
 * the ground falls from 17 to 7 degrees, weighted 1 for grass 0.1 m tall down to 0 at 0.6 m (tall grass matched
 * already). Fitted, T-970, on lawn and meadow at 6 and 12 m. (Mixing far blades toward the sward's mean colour,
 * fieldGroundColour, was tried first: it made them darker, 47 to 43 green on the lawn at 12 m.) */
export const GRAZE_LIFT = 0.4;
export const grazeLift = (look: FieldLook) => {
  const t = Math.min(1, Math.max(0, (look.height - 0.1) / 0.5));
  return GRAZE_LIFT * (1 - t * t * (3 - 2 * t));
};

/** The mean colour of the field's blades (linear), as the fragment shader works it out, averaged over the blades'
 * tints (green and dry as the recipe's dryness says) and along their length: the same steps in TypeScript. */
export function bladeAlbedo(look: FieldLook): THREE.Color {
  const leaf = new THREE.Color(look.leaf), straw = new THREE.Color(look.straw);
  const L = [leaf.r, leaf.g, leaf.b], S = [straw.r, straw.g, straw.b], V = look.variation, gain = swardGain(look);
  const fr = (x: number) => x - Math.floor(x), sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const mixv = (a: number[], b: number[], t: number) => a.map((x, i) => x + (b[i] - x) * t);
  const sum = [0, 0, 0];
  let n = 0;
  for (let it = 0; it < 64; it++) {
    const dryShare = it < 64 * look.dryness;
    const t = dryShare ? 0.86 + (0.14 * (it + 0.5)) / Math.max(1, 64 * look.dryness) : (0.8 * (it - 64 * look.dryness + 0.5)) / Math.max(1, 64 * (1 - look.dryness));
    const gg = Math.min(1, Math.max(0, t / 0.8));
    const cool = [0.86, 0.97, 1.1], warm = [1.12, 1.04, 0.7];
    let bs = L.map((x, i) => x * (1 + (cool[i] + (warm[i] - cool[i]) * gg - 1) * V));
    bs = bs.map((x) => x * (1 + (fr(t * 7.31) - 0.5) * 0.7 * V));
    const dr = sm(0.83, 0.87, t);
    bs = mixv(bs, S.map((x) => x * (0.85 + 0.55 * fr(t * 13.7))), dr);
    const val = 0.42 + 1.05 * Math.pow(fr(t * 3.91), 0.9), hue = mixv([0.92, 1, 1.1], [1.12, 1.04, 0.8], fr(t * 5.37) * (1 - dr));
    bs = bs.map((x, i) => x * val * hue[i]);
    const lum = 0.3 * bs[0] + 0.6 * bs[1] + 0.1 * bs[2];
    const rt = bs.map((x, i) => (lum + (x - lum) * 0.55) * [0.15 + 0.25 * dr, 0.21 + 0.17 * dr, 0.3 + 0.04 * dr][i]);
    const tp = bs.map((x, i) => x * [1.85 - 0.7 * dr, 1.6 - 0.52 * dr, 0.5 + 0.42 * dr][i]);
    for (let iv = 0; iv < 16; iv++) {
      const v = (iv + 0.5) / 16;
      let c = mixv(rt, bs, sm(0.1, 1, v));
      c = mixv(c, tp, sm(0.5, 0.97, v));
      c = mixv(c, S.map((x) => x * (0.95 + 0.4 * fr(t * 19.1))), (fr(t * 6.13) >= 0.74 ? 1 : 0) * (1 - dr) * sm(0.84, 0.9, v));
      c = c.map((x) => x * gain);
      const l2 = 0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2];
      c = c.map((x) => l2 + (x - l2) * 0.9);
      // (the light falls off down the blade as the sward's shade does: weighted alike, so the mean is the lit one's)
      const lit = 0.3 + 0.7 * sm(0, 1, v);
      for (let i = 0; i < 3; i++) sum[i] += c[i] * lit;
      n++;
    }
  }
  // (0.95: the ground between the blades lies in their shade a little; fitted, T-965, with FAR_GAIN at 12 m over five
  // recipes against a block of the detailed plant standing on the same ground)
  return new THREE.Color(sum[0] / n, sum[1] / n, sum[2] / n).multiplyScalar(0.95);
}

/** The colour to paint the ground under the field where grass grows (the host's terrain; also the default for the
 * blades' feet and the colour the outer tufts go over to): the blades' mean colour, lit as they are (bladeAlbedo).
 * Seen from afar and between tufts, the ground then reads as more of the same grass, with no dark-on-light speckle. */
export function fieldGroundColour(recipe: Recipe): THREE.Color {
  return bladeAlbedo(fieldLook(recipe));
}

/** Bakes an analytic height function into a height map for the field: a 32-bit float texture of `resolution` texels
 * a side covering the square from `min` of `size` metres (texel centres at min + (i + 0.5) * size / resolution). */
export function bakeHeight(height: (x: number, z: number) => number, min: [number, number], size: [number, number], resolution = 256): HeightMap {
  const w = Math.max(2, Math.round(resolution)), data = new Float32Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) data[j * w + i] = height(min[0] + ((i + 0.5) * size[0]) / w, min[1] + ((j + 0.5) * size[1]) / w);
  const texture = new THREE.DataTexture(data, w, w, THREE.RedFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return { texture, min, size };
}
