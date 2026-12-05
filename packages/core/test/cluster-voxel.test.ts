// The exact voxel far level (cluster-voxel.ts): the overlap test, the clip, determinism, and the size and build time
// per species at 64, 96 and 128 cells tall (printed, for the report).
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, type Recipe } from '../src/index';
import { buildClusters, solidLeaves } from '../src/cluster';
import { blossomCell, clippedArea, leafColour, triangleBoxOverlap, voxeliseExact, voxeliseSolid } from '../src/cluster-voxel';

const recipe = (id: string) => JSON.parse(readFileSync(new URL(`../../../plants/${id}/recipe.json`, import.meta.url), 'utf8')) as Recipe;

describe('triangle-box overlap (Akenine-Möller 2001)', () => {
  test('a sliver grazing a corner is found; one just outside is not', () => {
    // (a long thin triangle passing just inside the corner (0.5, 0.5) of the box of half-size 0.5, in the z = 0 plane)
    const s = 0.495;
    expect(triangleBoxOverlap([s - 5, s + 5, 0], [s + 5, s - 5, 0], [s + 5, s - 5 + 0.001, 0], 0.5)).toBe(true);
    const o = 0.505;
    expect(triangleBoxOverlap([o - 5, o + 5, 0], [o + 5, o - 5, 0], [o + 5, o - 5 + 0.001, 0], 0.5)).toBe(false);
    // (a triangle whose plane misses the box though its own box overlaps it: only the plane test separates them)
    expect(triangleBoxOverlap([-2, -2, 1.6], [2, -2, 1.6], [0, 2, 0.6 + 1.6], 0.5)).toBe(false);
  });
  test('clipped areas over the cells a triangle crosses add up to its area', () => {
    const tri = [[0.3, 0.2, 0.1], [3.7, 1.1, 0.9], [1.2, 2.9, 2.4]];
    const u = tri[1].map((x, i) => x - tri[0][i]), v = tri[2].map((x, i) => x - tri[0][i]);
    const full = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    let sum = 0;
    for (let z = 0; z < 3; z++) for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) sum += clippedArea(tri, [x, y, z]);
    expect(sum).toBeCloseTo(full, 9);
  });
  test('a summer leaf keeps its colour varied; an autumn code turns it warm', () => {
    const base = [0.05, 0.12, 0.02], aut = [0.6, 0.15, 0.01];
    const summer = leafColour(base, aut, 0.5, 0.35);
    expect(summer.map((x) => +x.toFixed(6))).toEqual(base.map((x) => +x.toFixed(6)));
    const turned = leafColour(base, aut, 31 + 0.5, 0.35);
    expect(turned[0]).toBeGreaterThan(turned[1] * 0.9);
  });
});

describe('voxeliseSolid', () => {
  test('two builds are byte-identical; coverage and normals in range', () => {
    const r = recipe('tree/birch'), s = solidLeaves(r, grow(r));
    const a = voxeliseSolid(s, 64, r), b = voxeliseSolid(s, 64, r);
    for (const k of ['bricks', 'colour', 'normal', 'occlusion'] as const) expect(Buffer.from(a[k].buffer).equals(Buffer.from(b[k].buffer))).toBe(true);
    expect(a.cell).toBe(b.cell);
    expect(Math.max(...a.dims)).toBe(64);
    let filled = 0;
    for (let i = 3; i < a.colour.length; i += 4) if (a.colour[i]) filled++;
    expect(filled).toBe(a.stats.cells);
    // (every brick sits inside the grid)
    for (let i = 0; i < a.bricks.length; i += 3) for (let k = 0; k < 3; k++) expect(a.bricks[i + k] * 8).toBeLessThan(a.dims[k]);
  });

  test('size and build time per species at 64, 96, 128 cells (printed)', () => {
    const rows: string[] = [];
    for (const id of ['tree/oak', 'tree/birch', 'tree/norway-spruce', 'tree/scots-pine', 'bush/hazel']) {
      const r = recipe(id), s = solidLeaves(r, grow(r));
      for (const res of [64, 96, 128]) {
        // (fastest of 2 builds; the machine is shared, so these are rough)
        let ms = Infinity, v = voxeliseSolid(s, res, r);
        for (let i = 0; i < 2; i++) { const t0 = performance.now(); v = voxeliseSolid(s, res, r); ms = Math.min(ms, performance.now() - t0); }
        let sumA = 0;
        for (let i = 3; i < v.colour.length; i += 4) sumA += v.colour[i];
        rows.push(`${id} @${res}: ${v.stats.triangles} tris -> ${v.stats.bricks} bricks, ${v.stats.cells} cells, ${(v.stats.bytes / 1024).toFixed(0)} KB, ${ms.toFixed(0)} ms, mean coverage ${(sumA / v.stats.cells / 255).toFixed(2)}`);
        expect(v.stats.cells).toBeGreaterThan(0);
      }
    }
    console.log(rows.join('\n'));
  }, 300000);
});

describe('bark share and flat colours (T-1129)', () => {
  test('trunk cells are bark, crown cells mostly leaf; the flat colours are the recipe\'s', () => {
    const r = recipe('tree/birch'), s = solidLeaves(r, grow(r), { leafTriangles: 200000 }), v = voxeliseSolid(s, 64, r);
    expect(v.barkShare.length).toBe(v.occlusion.length);
    // (the lowest filled cells are the trunk's: all bark)
    let low = 0, lowBark = 0, high = 0, highLeaf = 0;
    for (let b = 0; b < v.bricks.length / 3; b++) for (let c = 0; c < 512; c++) {
      const i = b * 512 + c;
      if (!v.colour[i * 4 + 3]) continue;
      const y = v.bricks[b * 3 + 1] * 8 + ((c >> 3) & 7);
      if (y < 3) { low++; if (v.barkShare[i] > 250) lowBark++; }
      if (y > v.dims[1] * 0.6) { high++; if (v.barkShare[i] < 128) highLeaf++; }
    }
    expect(lowBark / low).toBeGreaterThan(0.9);
    expect(highLeaf / high).toBeGreaterThan(0.7);
    expect(v.flat.leaf.every((x) => x > 0 && x < 1)).toBe(true);
    expect(v.flat.bark.every((x) => x > 0 && x < 1)).toBe(true);
  });
});

describe('voxeliseExact on a clustered plant (what the forest builds)', () => {
  test('deterministic, and the same cells as the solid plant it was clustered from', () => {
    const r = recipe('bush/hazel'), g = grow({ ...r, detail: 1 } as Recipe);
    const plant = buildClusters(r, g, { leafTriangles: 60000 });
    const a = voxeliseExact(plant, 64, r), b = voxeliseExact(plant, 64, r);
    for (const k of ['bricks', 'colour', 'normal', 'occlusion', 'barkShare'] as const) expect(Buffer.from(a[k].buffer).equals(Buffer.from(b[k].buffer))).toBe(true);
    expect(Math.max(...a.dims)).toBe(64);
    const s = voxeliseSolid(solidLeaves(r, g, { leafTriangles: 60000 }), 64, r);
    // (the finest level holds every triangle of the solid plant, so the cells match closely)
    expect(Math.abs(a.stats.cells - s.stats.cells) / s.stats.cells).toBeLessThan(0.05);
  }, 120000);
});

describe('blossom (T-1129, second round)', () => {
  test('the atlas painter\'s blossom cells: single cells in order, cluster cells by the blossom share', () => {
    // (cells 0, 1, 2, 3 of the 2 × 2 single block bloom when (cell + 0.5) / 4 < blossom)
    expect([0, 1, 2, 3].map((c) => blossomCell(((c % 2) + 0.5) / 4, (Math.floor(c / 2) + 0.5) / 4, 0.7))).toEqual([1, 1, 1, 0]);
    expect(blossomCell(0.1, 0.1, 0)).toBe(0);
    // (a twig cluster cell flowers by the share)
    expect(blossomCell(0.6, 0.1, 0.85)).toBe(0.85); expect(blossomCell(0.1, 0.9, 0.3)).toBe(0.3);
  });
  test('a flowering tree\'s cells take the petal colour and record their blossom share; a green tree has none', () => {
    const r = recipe('tree/cherry-blossom'), v = voxeliseSolid(solidLeaves(r, grow(r), { leafTriangles: 100000 }), 48, r);
    let filled = 0, bloom = 0;
    for (let i = 0; i < v.petalShare.length; i++) if (v.colour[i * 4 + 3]) { filled++; if (v.petalShare[i] > 127) bloom++; }
    expect(bloom / filled).toBeGreaterThan(0.05);
    expect(v.flat.petal.every((x) => x >= 0 && x <= 1)).toBe(true);
    const b = recipe('tree/birch'), w = voxeliseSolid(solidLeaves(b, grow(b), { leafTriangles: 60000 }), 32, b);
    expect(w.petalShare.every((x) => x === 0)).toBe(true);
    const again = voxeliseSolid(solidLeaves(r, grow(r), { leafTriangles: 100000 }), 48, r);
    expect(Buffer.from(again.petalShare.buffer).equals(Buffer.from(v.petalShare.buffer))).toBe(true);
  }, 120000);
});
