// The voxel far level's data, packed for the GPU (T-1122, T-1129): several species' sparse brick grids (core's
// VoxelBricks, cluster.ts / cluster-voxel.ts) laid into three byte volumes a shader can read with textureLoad, each
// species at a few levels of detail. Pure: no three.js, so it is tested in Node.
//
//  - The cell atlas: every entry's bricks one after another, brick i at (i % 16, (i / 16) % 16, i / 256) in bricks
//    (8 cells each), so the atlas is 128 × 128 × 8·ceil(n / 256) cells.
//      colour: r, g, b (sRGB) and coverage (the opacity of one cell's length, linear), as VoxelBricks.colour;
//      shade:  the mean normal octahedron-encoded in r, g (Meyer, Sander and others, "On Floating-Point Normal
//              Vectors", 2010; the encoding surveyed by Cigolle and others, "A Survey of Efficient Representations for
//              Independent Unit Vectors", JCGT 2014); in b its length (the spread: 127 all one way) in the low 7 bits
//              and in the top bit whether the cell is mostly bark (the shader lights bark and leaves differently, as
//              the cluster material does); occlusion in a (255 when the species gave none). Two bytes for a normal
//              leave room for the occlusion in one texel.
//  - The brick index: each entry's grid of bricks, stacked along z (entry e from zOffset[e]), each texel the atlas
//    brick + 1 in r, g, b (little end first; 0 = an empty brick), so a ray skips empty bricks in one read.
//  - The table: 5 vec4 an entry: (origin x, y, z, cell), (cells x, y, z, zOffset), (bricks x, y, z, 0), (tone r, g,
//    b, 0: a colour factor, 1 unless the page sets one; see voxel.ts setTone), (the colour light takes on through a
//    leaf, linear r, g, b, 0: VoxelLook.trans), then SLABS pairs (low x, y, z, 0), (high x, y, z, 0): the slabs'
//    boxes in cells. Entry e = species · levels + level, ENTRY_ROWS vec4 an entry.
//
// Slabs (T-1129): instead of one box round the whole grid, each tree is drawn as SLABS boxes, one for each band of
// the grid's height, each fitted to the filled cells in its band (a trunk's band is as thin as the trunk). Fewer
// pixels are marched for nothing, and where depth is taken from the boxes (voxel.ts, depth 'box') a box's face lies
// near what it holds. (A bounding-volume hierarchy one level deep, in the spirit of Rubin and Whitted, "A
// 3-Dimensional Representation for Fast Rendering of Complex Scenes", SIGGRAPH 1980.)
//
// Levels of detail (T-1129): level 0 is the species' own grid; each level after it halves the cells along every axis
// (coarsen below), so a tree far enough that its cells are under a pixel is marched through a grid a half or a quarter
// as tall: a quarter or a sixteenth of the bricks crossed, and far fewer steps. The idea of a pyramid of ever coarser
// voxel levels chosen by the size of a cell on screen is the mip-mapped volume of Crassin, Neyret, Lefebvre and
// Eisemann, "GigaVoxels: Ray-Guided Streaming for Efficient and Detailed Voxel Rendering" (I3D 2009), and of Laine
// and Karras, "Efficient Sparse Voxel Octrees" (I3D 2010); here it is a whole level a tree, not a level a step.
//
// Colour (T-1129): core colours a cell from the recipe's flat leaf and bark colours (cluster-voxel.ts) and records
// how much of a cell's colour is bark (barkShare) and which flat colours it used (flat). Given a species' look (the
// mean colour of its painted leaf atlas and of its bark as the near trees draw it: voxel-colour.ts), recolour splits
// each cell's linear colour back into its leaf and bark parts and gives each part its own: the leaves keep their
// per-leaf variation and season (scaled by atlas mean over flat leaf colour), the bark takes the near bark's colour.
// (The first version's single tone factor a species turned the bark purple.)

/** A species' look as the near trees draw it: mean linear colours of its leaves (the painted atlas over its opaque
 * texels, blossom cells left out) and of its bark; optionally of its blossom (default: core's flat petal colour) and
 * the colour light takes on through a leaf (the cluster material's transColour; default a mid green's). */
export interface VoxelLook { leaf: readonly number[]; bark: readonly number[]; petal?: readonly number[]; trans?: readonly number[] }

/** A species' voxels: core's VoxelBricks (cluster.ts; written out here, as the type is structural and the three
 * package's build does not see core's cluster entry yet), with the optional extras cluster-voxel.ts gives. */
export interface VoxelSpecies {
  cell: number; origin: readonly number[]; dims: readonly number[];
  bricks: Int32Array; colour: Uint8Array; normal: Uint8Array;
  /** Per cell, 0..255 (255 open). */
  occlusion?: Uint8Array;
  /** Per cell, the share of its colour that is bark, 0..255. */
  barkShare?: Uint8Array;
  /** Per cell, the share of its colour that is blossom, 0..255. */
  petalShare?: Uint8Array;
  /** The flat linear colours core coloured the cells with. */
  flat?: { leaf: readonly number[]; bark: readonly number[]; petal?: readonly number[] };
}

export interface VoxelPack {
  colour: Uint8Array; shade: Uint8Array; atlasSize: [number, number, number];
  index: Uint8Array; indexSize: [number, number, number];
  /** 16 floats an entry (entry = species · levels + level). */
  species: Float32Array;
  levels: number;
  /** Bricks per entry, and all of them. */
  entryBricks: number[]; bricks: number; bytes: number;
}

export interface PackOptions {
  /** Levels of detail a species (default 3: 1, 1/2, 1/4 of the cells along each axis). */
  levels?: number;
  /** Per species, its near look (voxel-colour.ts); a species without one keeps core's flat colours. */
  looks?: readonly (VoxelLook | null | undefined)[];
}

export const ATLAS_BRICKS = 16, CELLS = 8, SLABS = 4, ENTRY_ROWS = 5 + 2 * SLABS, SLAB_ROW = 5;
/** The transmission colour (linear) a species without one in its look takes: the cluster material's default. */
export const DEFAULT_TRANS = [0.1211, 0.2537, 0.0275];

const LIN = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
const srgb = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.4) - 0.055));

/** Octahedral encoding of a unit vector to two numbers in 0..1. */
export function octEncode(x: number, y: number, z: number): [number, number] {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / s, v = y / s;
  if (z < 0) { const pu = u; u = (1 - Math.abs(v)) * (pu >= 0 ? 1 : -1); v = (1 - Math.abs(pu)) * (v >= 0 ? 1 : -1); }
  return [u * 0.5 + 0.5, v * 0.5 + 0.5];
}

/** The species' cells recoloured part by part from its near look (see the head of this file). A species without the
 * bark share or flat colours, or without a look, is returned as it is. */
export function recolour(v: VoxelSpecies, look: VoxelLook | null | undefined): VoxelSpecies {
  if (!look || !v.flat) return v;
  const colour = v.colour.slice(), share = v.barkShare, pshare = v.petalShare, fl = v.flat, fp = fl.petal ?? [0.8, 0.8, 0.8];
  // (a look without a leaf mean (a tree whose every single atlas cell flowers) keeps the flat leaf colour)
  const tone = [0, 1, 2].map((k) => (look.leaf.length === 3 ? look.leaf[k] / Math.max(1e-4, fl.leaf[k]) : 1)), petal = look.petal ?? fp;
  for (let c = 0; c < colour.length / 4; c++) {
    const o = c * 4;
    if (!colour[o + 3]) continue;
    const s = share ? share[c] / 255 : 0, p = pshare ? Math.min(1 - s, pshare[c] / 255) : 0, l = 1 - s - p;
    for (let k = 0; k < 3; k++) {
      const C = LIN[colour[o + k]];
      // (the leaf part of the mix: C = s · bark + p · petal + l · leaf, solved for leaf)
      const leaf = l > 0.001 ? Math.max(0, (C - s * fl.bark[k] - p * fp[k]) / l) : 0;
      colour[o + k] = srgb(l * leaf * tone[k] + s * look.bark[k] + p * petal[k]);
    }
  }
  return { ...v, colour };
}

/** One level coarser: cells twice the size along every axis. Each fine cell's coverage is turned into an optical depth
 * per cell length, tau = -ln(1 - coverage) (capped so a solid cell stays finite); a coarse cell holds the mean depth
 * of its 8 children over twice their length, so its coverage is 1 - exp(-2 · mean tau): a crown keeps the same
 * see-through-ness at every level (Beer-Lambert, as cluster-voxel.ts builds the cells). Colour, the normal (as the
 * spread-scaled mean vector, so leaves facing every way stay a ball: Toksvig 2005), occlusion and bark share are means
 * weighted by tau, so what stops the eye is what colours the cell. Bricks are made as core makes them: those holding
 * any filled cell, in order of their corner (z, then y, then x). */
export function coarsen(v: VoxelSpecies): VoxelSpecies {
  const C = CELLS, C3 = C ** 3, fd = v.dims, dims = [0, 1, 2].map((k) => Math.max(1, Math.ceil(fd[k] / 2)));
  const ACC = 12; // tau, colour x3, normal x3, occlusion, bark, weight, children, petal
  const acc = new Map<number, Float64Array>();
  for (let b = 0; b < v.bricks.length / 3; b++) {
    const bx = v.bricks[b * 3] * C, by = v.bricks[b * 3 + 1] * C, bz = v.bricks[b * 3 + 2] * C;
    for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const c = b * C3 + (z * C + y) * C + x, o = c * 4, a = v.colour[o + 3];
      if (!a) continue;
      const tau = -Math.log(1 - Math.min(a / 255, 0.995)), w = Math.max(tau, 1e-4);
      const key = (Math.floor((bz + z) / 2) * dims[1] + Math.floor((by + y) / 2)) * dims[0] + Math.floor((bx + x) / 2);
      let e = acc.get(key); if (!e) acc.set(key, (e = new Float64Array(ACC)));
      const n = [0, 1, 2].map((k) => v.normal[o + k] / 255 * 2 - 1), nl = Math.hypot(n[0], n[1], n[2]) || 1, sp = v.normal[o + 3] / 255;
      e[0] += tau;
      for (let k = 0; k < 3; k++) { e[1 + k] += LIN[v.colour[o + k]] * w; e[4 + k] += (n[k] / nl) * sp * w; }
      e[7] += (v.occlusion ? v.occlusion[c] / 255 : 1) * w; e[8] += (v.barkShare ? v.barkShare[c] / 255 : 0) * w; e[9] += w; e[10]++;
      e[11] += (v.petalShare ? v.petalShare[c] / 255 : 0) * w;
    }
  }
  const bd = dims.map((d) => Math.ceil(d / C)), ids = new Set<number>();
  for (const key of acc.keys()) {
    const x = key % dims[0], y = Math.floor(key / dims[0]) % dims[1], z = Math.floor(key / (dims[0] * dims[1]));
    ids.add((Math.floor(z / C) * bd[1] + Math.floor(y / C)) * bd[0] + Math.floor(x / C));
  }
  const brickIds = [...ids].sort((a, b) => a - b), n = brickIds.length;
  const bricks = new Int32Array(n * 3), colour = new Uint8Array(n * C3 * 4), normal = new Uint8Array(n * C3 * 4), occlusion = new Uint8Array(n * C3), barkShare = new Uint8Array(n * C3), petalShare = new Uint8Array(n * C3);
  brickIds.forEach((bid, bi) => {
    const bx = bid % bd[0], by = Math.floor(bid / bd[0]) % bd[1], bz = Math.floor(bid / (bd[0] * bd[1]));
    bricks[bi * 3] = bx; bricks[bi * 3 + 1] = by; bricks[bi * 3 + 2] = bz;
    for (let z = 0; z < C; z++) for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const e = acc.get(((bz * C + z) * dims[1] + by * C + y) * dims[0] + bx * C + x);
      if (!e) continue;
      const c = bi * C3 + (z * C + y) * C + x, o = c * 4, w = e[9];
      for (let k = 0; k < 3; k++) colour[o + k] = srgb(e[1 + k] / w);
      colour[o + 3] = Math.max(1, Math.round(255 * (1 - Math.exp((-2 * e[0]) / 8))));
      const m = [e[4] / w, e[5] / w, e[6] / w], ml = Math.hypot(m[0], m[1], m[2]), nn = ml > 1e-9 ? m.map((q) => q / ml) : [0, 1, 0];
      for (let k = 0; k < 3; k++) normal[o + k] = Math.round((nn[k] * 0.5 + 0.5) * 255);
      normal[o + 3] = Math.round(255 * Math.min(1, ml));
      occlusion[c] = Math.round(255 * Math.min(1, e[7] / w)); barkShare[c] = Math.round(255 * Math.min(1, e[8] / w)); petalShare[c] = Math.round(255 * Math.min(1, e[11] / w));
    }
  });
  return { cell: v.cell * 2, origin: v.origin, dims, bricks, colour, normal, occlusion, barkShare, petalShare, flat: v.flat };
}

/** The volumes and the table for a list of species (index in the list = the species id instances use), each at
 * `levels` levels of detail, recoloured by its look when given. */
export function packVoxelSpecies(list: readonly VoxelSpecies[], options: PackOptions = {}): VoxelPack {
  const L = Math.max(1, Math.round(options.levels ?? 3));
  const entries: VoxelSpecies[] = [];
  const trans: (readonly number[])[] = [];
  list.forEach((v0, s) => {
    let v = recolour(v0, options.looks?.[s]);
    for (let l = 0; l < L; l++) trans.push(options.looks?.[s]?.trans ?? DEFAULT_TRANS);
    for (let l = 0; l < L; l++) { entries.push(v); if (l + 1 < L) v = coarsen(v); }
  });
  const total = entries.reduce((s, v) => s + v.bricks.length / 3, 0);
  const nz = Math.max(1, Math.ceil(total / (ATLAS_BRICKS * ATLAS_BRICKS)));
  const aw = ATLAS_BRICKS * CELLS, ad = nz * CELLS, C = CELLS ** 3;
  const colour = new Uint8Array(aw * aw * ad * 4), shade = new Uint8Array(aw * aw * ad * 4);
  const nb = entries.map((v) => v.dims.map((d: number) => Math.ceil(d / CELLS)) as [number, number, number]);
  const iw = Math.max(1, ...nb.map((b) => b[0])), ih = Math.max(1, ...nb.map((b) => b[1])), id = Math.max(1, nb.reduce((s, b) => s + b[2], 0));
  const index = new Uint8Array(iw * ih * id * 4), species = new Float32Array(Math.max(1, entries.length) * ENTRY_ROWS * 4);
  let at = 0, zOff = 0;
  entries.forEach((v, s) => {
    species.set([v.origin[0], v.origin[1], v.origin[2], v.cell, v.dims[0], v.dims[1], v.dims[2], zOff, nb[s][0], nb[s][1], nb[s][2], 0, 1, 1, 1, 0], s * ENTRY_ROWS * 4);
    species.set([trans[s][0], trans[s][1], trans[s][2], 0], s * ENTRY_ROWS * 4 + 16);
    species.set(slabsOf(v), s * ENTRY_ROWS * 4 + SLAB_ROW * 4);
    for (let b = 0; b < v.bricks.length / 3; b++, at++) {
      const bx = v.bricks[b * 3], by = v.bricks[b * 3 + 1], bz = v.bricks[b * 3 + 2];
      const ii = (((bz + zOff) * ih + by) * iw + bx) * 4, k = at + 1;
      index[ii] = k & 255; index[ii + 1] = (k >> 8) & 255; index[ii + 2] = (k >> 16) & 255; index[ii + 3] = 255;
      const ax = (at % ATLAS_BRICKS) * CELLS, ay = (Math.floor(at / ATLAS_BRICKS) % ATLAS_BRICKS) * CELLS, az = Math.floor(at / (ATLAS_BRICKS * ATLAS_BRICKS)) * CELLS;
      for (let z = 0; z < CELLS; z++) for (let y = 0; y < CELLS; y++) for (let x = 0; x < CELLS; x++) {
        const c = b * C + (z * CELLS + y) * CELLS + x, o = (((az + z) * aw + ay + y) * aw + ax + x) * 4;
        if (!v.colour[c * 4 + 3]) continue;
        colour.set(v.colour.subarray(c * 4, c * 4 + 4), o);
        const n = [0, 1, 2].map((j) => v.normal[c * 4 + j] / 255 * 2 - 1), [u, w] = octEncode(n[0], n[1], n[2]);
        shade[o] = Math.round(u * 255); shade[o + 1] = Math.round(w * 255); shade[o + 2] = shadeB(v.normal[c * 4 + 3], v.barkShare ? v.barkShare[c] : 0); shade[o + 3] = v.occlusion ? v.occlusion[c] : 255;
      }
    }
    zOff += nb[s][2];
  });
  return { colour, shade, atlasSize: [aw, aw, ad], index, indexSize: [iw, ih, id], species, levels: L,
    entryBricks: entries.map((v) => v.bricks.length / 3), bricks: total,
    bytes: colour.byteLength + shade.byteLength + index.byteLength + species.byteLength };
}

/** The shade volume's b byte: the spread (0..255 in) in the low 7 bits, the top bit set when the cell is mostly
 * bark (bark share 0..255 over a half). */
export const shadeB = (spread: number, bark: number) => Math.round((spread / 255) * 127) + (bark > 127 ? 128 : 0);

/** The SLABS boxes of a species' grid (cells): band k holds the cells whose y is in [k, k + 1) · dims.y / SLABS, its
 * box the bounds of its filled cells (an empty band: an empty box at 0). 8 floats a slab: low x, y, z, 0, high x, y,
 * z, 0. */
export function slabsOf(v: VoxelSpecies): Float32Array {
  const out = new Float32Array(SLABS * 8), lo = Array.from({ length: SLABS }, () => [Infinity, Infinity, Infinity]), hi = Array.from({ length: SLABS }, () => [-Infinity, -Infinity, -Infinity]);
  for (let b = 0; b < v.bricks.length / 3; b++) for (let c = 0; c < CELLS ** 3; c++) {
    if (!v.colour[(b * CELLS ** 3 + c) * 4 + 3]) continue;
    const g = [v.bricks[b * 3] * CELLS + (c % CELLS), v.bricks[b * 3 + 1] * CELLS + (Math.floor(c / CELLS) % CELLS), v.bricks[b * 3 + 2] * CELLS + Math.floor(c / CELLS ** 2)];
    const k = Math.min(SLABS - 1, Math.floor((g[1] * SLABS) / v.dims[1]));
    for (let j = 0; j < 3; j++) { lo[k][j] = Math.min(lo[k][j], g[j]); hi[k][j] = Math.max(hi[k][j], g[j] + 1); }
  }
  for (let k = 0; k < SLABS; k++) if (lo[k][0] <= hi[k][0]) out.set([lo[k][0], lo[k][1], lo[k][2], 0, hi[k][0], hi[k][1], hi[k][2], 0], k * 8);
  return out;
}

/** Each instance's transform (a column-major 4 × 4, as three.js's Matrix4.elements) read as a position, a turn about
 * y and one scale: what the first version carried. Kept for callers; the renderer now carries the whole transform
 * (affineOf). Out: 4 floats (x, y, z, scale) and 2 (cos, sin of the turn) an instance. */
export function uprightOf(m: ArrayLike<number>, at = 0): [number, number, number, number, number, number] {
  const sx = Math.hypot(m[at], m[at + 1], m[at + 2]), sy = Math.hypot(m[at + 4], m[at + 5], m[at + 6]);
  const s = sy || sx || 1;
  // (three.js's makeRotationY: column 0 is (cos, 0, -sin))
  const c = m[at] / (sx || 1), sn = -m[at + 2] / (sx || 1), l = Math.hypot(c, sn) || 1;
  return [m[at + 12], m[at + 13], m[at + 14], s, c / l, sn / l];
}

/** An instance's whole affine transform (column-major 4 × 4 in) as three rows of 4 (row-major 3 × 4) and the same for
 * its inverse, written at `out[at..at+24)`: the renderer places the box by the first and takes the eye's ray into the
 * plant by the second, so a tilted or unevenly scaled tree is drawn as it stands. A singular matrix gives an inverse
 * of zeros (the tree then draws nothing). Returns the scale along the plant's up axis (for the level of detail). */
export function affineOf(m: ArrayLike<number>, at: number, out: Float32Array, o: number): number {
  const a = m[at], b = m[at + 4], c = m[at + 8], d = m[at + 1], e = m[at + 5], f = m[at + 9], g = m[at + 2], h = m[at + 6], i = m[at + 10];
  const tx = m[at + 12], ty = m[at + 13], tz = m[at + 14];
  out[o] = a; out[o + 1] = b; out[o + 2] = c; out[o + 3] = tx;
  out[o + 4] = d; out[o + 5] = e; out[o + 6] = f; out[o + 7] = ty;
  out[o + 8] = g; out[o + 9] = h; out[o + 10] = i; out[o + 11] = tz;
  // (the 3 × 3 inverse by cofactors, then the translation taken back through it)
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C, r = Math.abs(det) > 1e-20 ? 1 / det : 0;
  const inv = [A * r, -(b * i - c * h) * r, (b * f - c * e) * r, B * r, (a * i - c * g) * r, -(a * f - c * d) * r, C * r, -(a * h - b * g) * r, (a * e - b * d) * r];
  for (let row = 0; row < 3; row++) {
    const p = o + 12 + row * 4;
    out[p] = inv[row * 3]; out[p + 1] = inv[row * 3 + 1]; out[p + 2] = inv[row * 3 + 2];
    out[p + 3] = -(inv[row * 3] * tx + inv[row * 3 + 1] * ty + inv[row * 3 + 2] * tz);
  }
  return Math.hypot(b, e, h);
}
