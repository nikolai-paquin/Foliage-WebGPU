// The voxel far level's packing (forest/voxel-pack.ts): bricks land where the index says, normals survive the
// octahedral encoding, and an upright transform is read back.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_TRANS, ENTRY_ROWS, SLAB_ROW, SLABS, affineOf, coarsen, octEncode, packVoxelSpecies, recolour, shadeB, uprightOf, type VoxelSpecies as VoxelBricks } from '../src/forest/voxel-pack';
import { leafTermMean, transOf, voxelLook } from '../src/forest/voxel-colour';

/** A made-up species: `n` bricks along x, each with one filled cell at (k, 1, 2) of brick k. */
function fake(n: number, cell: number): VoxelBricks {
  const bricks = new Int32Array(n * 3), colour = new Uint8Array(n * 512 * 4), normal = new Uint8Array(n * 512 * 4);
  for (let k = 0; k < n; k++) {
    bricks[k * 3] = k;
    const c = k * 512 + (2 * 8 + 1) * 8 + (k % 8);
    colour.set([10 + k, 20, 30, 200], c * 4); normal.set([128, 255, 128, 240], c * 4);
  }
  return { cell, origin: [-1, 0, -1], dims: [n * 8, 8, 8], bricks, colour, normal };
}

describe('packVoxelSpecies', () => {
  test('each brick is found through the index, its cell where the atlas formula puts it', () => {
    const list = [fake(3, 0.1), fake(300, 0.2)], p = packVoxelSpecies(list, { levels: 1 });
    expect(p.bricks).toBe(303);
    const [iw, ih] = p.indexSize, aw = p.atlasSize[0];
    list.forEach((v, s) => {
      const zOff = p.species[s * ENTRY_ROWS * 4 + 7];
      expect(p.species[s * ENTRY_ROWS * 4 + 3]).toBeCloseTo(v.cell, 6);
      for (let k = 0; k < v.bricks.length / 3; k++) {
        const ii = ((zOff * ih + 0) * iw + k) * 4, a = p.index[ii] + p.index[ii + 1] * 256 + p.index[ii + 2] * 65536 - 1;
        const ax = (a % 16) * 8 + (k % 8), ay = (Math.floor(a / 16) % 16) * 8 + 1, az = Math.floor(a / 256) * 8 + 2;
        const o = ((az * aw + ay) * aw + ax) * 4;
        expect(p.colour[o]).toBe((10 + k) & 255);
        expect(p.colour[o + 3]).toBe(200);
        // (spread 240 of 255 in the low 7 bits, no bark: shadeB)
        expect(p.shade[o + 2]).toBe(shadeB(240, 0));
        expect(p.shade[o + 2]).toBe(Math.round((240 / 255) * 127));
        expect(p.shade[o + 3]).toBe(255);
      }
    });
  });
  test('octahedral normals decode to within a degree or so', () => {
    for (const n of [[0, 1, 0], [0, -1, 0], [0.6, 0, -0.8], [-0.48, 0.6, -0.64]]) {
      const [u, v] = octEncode(n[0], n[1], n[2]).map((x) => Math.round(x * 255) / 255 * 2 - 1);
      let x = u, y = v; const z = 1 - Math.abs(u) - Math.abs(v);
      if (z < 0) { x = (1 - Math.abs(v)) * Math.sign(u || 1); y = (1 - Math.abs(u)) * Math.sign(v || 1); }
      const l = Math.hypot(x, y, z);
      expect(x / l * n[0] + y / l * n[1] + z / l * n[2]).toBeGreaterThan(0.999);
    }
  });
  test('uprightOf reads position, turn and scale', () => {
    const m = new THREE.Matrix4().makeRotationY(0.7).scale(new THREE.Vector3(1.3, 1.3, 1.3)).setPosition(4, 5, 6);
    const [x, y, z, s, c, sn] = uprightOf(m.elements);
    expect([x, y, z]).toEqual([4, 5, 6]);
    expect(s).toBeCloseTo(1.3, 6); expect(c).toBeCloseTo(Math.cos(0.7), 6); expect(sn).toBeCloseTo(Math.sin(0.7), 6);
  });
  test('affineOf: the inverse rows undo a tilted, unevenly scaled transform', () => {
    const m = new THREE.Matrix4().makeRotationZ(0.3).multiply(new THREE.Matrix4().makeRotationY(1.1)).multiply(new THREE.Matrix4().makeScale(1.5, 0.8, 1.2)).setPosition(3, -2, 7);
    const out = new Float32Array(24), up = affineOf(m.elements, 0, out, 0);
    expect(up).toBeCloseTo(0.8, 5);
    const p = new THREE.Vector3(0.4, 2.5, -1.3), w = p.clone().applyMatrix4(m);
    const row = (o: number, v: THREE.Vector3) => out[o] * v.x + out[o + 1] * v.y + out[o + 2] * v.z + out[o + 3];
    expect(row(0, p)).toBeCloseTo(w.x, 4); expect(row(4, p)).toBeCloseTo(w.y, 4); expect(row(8, p)).toBeCloseTo(w.z, 4);
    expect(row(12, w)).toBeCloseTo(p.x, 4); expect(row(16, w)).toBeCloseTo(p.y, 4); expect(row(20, w)).toBeCloseTo(p.z, 4);
  });
});

describe('levels of detail and colour (T-1129)', () => {
  /** A solid 16-cell cube of one coverage, one colour, one normal. */
  const cube = (cov: number): VoxelBricks => {
    const bricks = new Int32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1]);
    const n = bricks.length / 3, colour = new Uint8Array(n * 2048), normal = new Uint8Array(n * 2048), barkShare = new Uint8Array(n * 512);
    for (let c = 0; c < n * 512; c++) { colour.set([120, 160, 60, cov], c * 4); normal.set([128, 255, 128, 255], c * 4); barkShare[c] = c % 2 ? 255 : 0; }
    return { cell: 0.25, origin: [0, 0, 0], dims: [16, 16, 16], bricks, colour, normal, barkShare, flat: { leaf: [0.2, 0.3, 0.05], bark: [0.1, 0.08, 0.06] } };
  };
  test('a coarser level: half the cells, twice the size, the same opacity over the same length', () => {
    const v = cube(100), c = coarsen(v);
    expect(c.dims).toEqual([8, 8, 8]); expect(c.cell).toBeCloseTo(0.5, 9); expect(c.bricks.length / 3).toBe(1);
    // (two fine cells of coverage a stop 1 - (1 - a)^2; one coarse cell must stop the same)
    const a = 100 / 255, want = 1 - (1 - a) ** 2;
    expect(c.colour[3] / 255).toBeCloseTo(want, 2);
    expect(Buffer.from(coarsen(v).colour).equals(Buffer.from(c.colour))).toBe(true);
    expect(c.barkShare![0]).toBeGreaterThan(120); expect(c.barkShare![0]).toBeLessThan(135);
    const p = packVoxelSpecies([v]);
    expect(p.levels).toBe(3); expect(p.entryBricks).toEqual([8, 1, 1]);
    const E = ENTRY_ROWS * 4;
    expect(p.species[E + 3]).toBeCloseTo(0.5, 6); expect(p.species[2 * E + 3]).toBeCloseTo(1, 6);
    // (the slabs of the 16-cell cube: 4 bands of 4 cells, each the cube's full width)
    for (let k = 0; k < SLABS; k++) expect(Array.from(p.species.subarray(SLAB_ROW * 4 + k * 8, SLAB_ROW * 4 + k * 8 + 8))).toEqual([0, k * 4, 0, 0, 16, k * 4 + 4, 16, 0]);
  });
  test('recolour gives the bark its own colour and scales the leaves by atlas over flat', () => {
    const v = cube(200), look = { leaf: [0.1, 0.15, 0.025], bark: [0.3, 0.2, 0.1] }, r = recolour(v, look);
    const lin = (x: number) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
    // (cell 1 is wholly bark, cell 0 wholly leaf: halved, as the look's leaf is half the flat one)
    expect(lin(r.colour[4])).toBeCloseTo(0.3, 2); expect(lin(r.colour[6])).toBeCloseTo(0.1, 2);
    expect(lin(r.colour[0])).toBeCloseTo(lin(120) * 0.5, 2);
    expect(r.colour[3]).toBe(200);
    expect(recolour(v, null)).toBe(v);
  });
  test('blossom keeps its own colour through recolour, and the leaves are toned without it', () => {
    const v = cube(200), petalShare = new Uint8Array(v.barkShare!.length);
    // (cell 2 is a leaf cell recoloured to the flat petal colour, wholly blossom)
    const petal = [0.9, 0.5, 0.6], enc = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
    v.colour.set([enc(petal[0]), enc(petal[1]), enc(petal[2])], 8); petalShare[2] = 255;
    const w = { ...v, petalShare, flat: { ...v.flat!, petal } };
    const lin = (x: number) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
    const r = recolour(w, { leaf: [0.1, 0.15, 0.025], bark: [0.3, 0.2, 0.1], petal: [0.7, 0.2, 0.3] });
    expect(lin(r.colour[8])).toBeCloseTo(0.7, 2); expect(lin(r.colour[10])).toBeCloseTo(0.3, 2);
    expect(lin(r.colour[0])).toBeCloseTo(lin(120) * 0.5, 2);
    // (without a petal in the look the blossom keeps the flat petal colour)
    const r2 = recolour(w, { leaf: [0.1, 0.15, 0.025], bark: [0.3, 0.2, 0.1] });
    expect(lin(r2.colour[8])).toBeCloseTo(0.9, 2);
    // (the coarser level carries the blossom share)
    expect(coarsen(w).petalShare![1]).toBeGreaterThan(0); expect(coarsen(w).petalShare![0]).toBe(0);
  });
  test('the shade byte holds the spread and the bark bit; the table holds the transmission colour', () => {
    expect(shadeB(255, 0)).toBe(127); expect(shadeB(255, 255)).toBe(255); expect(shadeB(0, 200)).toBe(128); expect(shadeB(128, 100)).toBe(64);
    const v = cube(200), p = packVoxelSpecies([v], { levels: 2, looks: [{ leaf: [0.1, 0.1, 0.1], bark: [0.2, 0.2, 0.2], trans: [0.3, 0.4, 0.05] }] });
    for (let l = 0; l < 2; l++) expect(Array.from(p.species.subarray((l * ENTRY_ROWS + 4) * 4, (l * ENTRY_ROWS + 4) * 4 + 3)).map((x) => +x.toFixed(4))).toEqual([0.3, 0.4, 0.05]);
    const q = packVoxelSpecies([v], { levels: 1 });
    expect(Array.from(q.species.subarray(16, 19)).map((x) => +x.toFixed(4))).toEqual(DEFAULT_TRANS);
    // (the default is the cluster material's transmission colour for its default leaf)
    transOf().forEach((x, k) => expect(x).toBeCloseTo(DEFAULT_TRANS[k], 3));
  });
});

describe('voxel leaf colour matched to the cluster leaf terms (T-1148)', () => {
  // (a 2 x 2 atlas of one opaque colour, as leafTextures' DataTexture: image.data, image.width)
  const atlas = (r: number, g: number, b: number) => [{ image: { data: new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]), width: 2 } } as unknown as THREE.Texture];
  test('the leaf factors darken and are bluer than they are red relative to the atlas, deterministically', () => {
    const f = leafTermMean(0.35);
    expect(f).toEqual(leafTermMean(0.35));
    for (const x of f) { expect(x).toBeGreaterThan(0.5); expect(x).toBeLessThan(0.9); }
    expect(f[1]).toBeGreaterThan(f[0]);
  });
  test('match: false keeps the bare atlas mean; the default folds in the factors and the underside', () => {
    const src = { atlas: atlas(80, 140, 40), bark: '#5b4636', barkDeep: '#2a211b' };
    const bare = voxelLook({ ...src, match: false }).leaf, m = voxelLook(src).leaf, needles = voxelLook({ ...src, needles: true }).leaf;
    const f = leafTermMean();
    needles.forEach((x, k) => expect(x).toBeCloseTo(bare[k] * f[k], 6));
    const lum = (c: number[]) => 0.3 * c[0] + 0.6 * c[1] + 0.1 * c[2];
    expect(lum(m)).toBeLessThan(lum(bare));
    expect(m).not.toEqual(needles);
  });
});
