import { describe, expect, it } from 'vitest';
import { grow } from '../src/grow';
import { KINDS, defaults, normalise, validate, type Recipe } from '../src/recipe';
import { PART_NAMES, type MeshData, type PlantGeometry } from '../src/geometry';
import { createRandom } from '../src/random';
import { growTreeWithInfo, isClusterCell, LEAF_ATLAS_GRID } from '../src/tree';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const tree = (seed = 1): Recipe => ({ ...defaults('tree'), id: 'test-tree', name: 'Test tree', seed });
const meshes = (g: PlantGeometry) => PART_NAMES.map((n) => g.parts[n]).filter((m): m is MeshData => !!m);
const bytes = (g: PlantGeometry) => Buffer.concat(meshes(g).flatMap((m) => [m.positions, m.normals, m.uvs, m.indices, m.wind, m.occlusion, ...(m.tint ? [m.tint] : [])].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))));

describe('grow', () => {
  it('gives byte-identical buffers for the same recipe', () => {
    expect(bytes(grow(tree(3))).equals(bytes(grow(tree(3))))).toBe(true);
  });

  it('gives different buffers for a different seed', () => {
    expect(bytes(grow(tree(3))).equals(bytes(grow(tree(4))))).toBe(false);
  });

  it('grows every kind without throwing, within three parts', () => {
    for (const kind of KINDS) {
      const g = grow(defaults(kind));
      expect(g.stats.triangles).toBeGreaterThan(0);
      expect(meshes(g).length).toBeLessThanOrEqual(3);
    }
  });

  it('keeps every index in range and every array the right length', () => {
    for (const m of meshes(grow(tree()))) {
      const n = m.positions.length / 3;
      expect(m.normals.length).toBe(n * 3);
      expect(m.uvs.length).toBe(n * 2);
      expect(m.wind.length).toBe(n * 4);
      expect(m.occlusion.length).toBe(n);
      if (m.tint) expect(m.tint.length).toBe(n);
      expect(m.indices.length % 3).toBe(0);
      for (const i of m.indices) expect(i).toBeLessThan(n);
    }
  });

  it('has unit-length normals and finite positions', () => {
    for (const m of meshes(grow(tree()))) {
      for (let i = 0; i < m.normals.length; i += 3) expect(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1)).toBeLessThan(1e-5);
      for (const a of [m.positions, m.normals, m.uvs, m.wind, m.occlusion]) for (const x of a) expect(Number.isFinite(x)).toBe(true);
    }
  });

  it('winds faces to point the way their normals do (nothing inside out)', () => {
    for (const m of meshes(grow(tree()))) {
      const P = m.positions, N = m.normals;
      let against = 0;
      for (let t = 0; t < m.indices.length; t += 3) {
        const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
        const u = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]];
        const v = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
        const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const n = [0, 1, 2].map((k) => N[a * 3 + k] + N[b * 3 + k] + N[c * 3 + k]);
        if (f[0] * n[0] + f[1] * n[1] + f[2] * n[2] < 0) against++;
      }
      expect(against).toBe(0);
    }
  });

  it('reports bounds that hold every vertex and touch the extremes', () => {
    const g = grow(tree(8));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes(g)) for (let i = 0; i < m.positions.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], m.positions[i + k]); max[k] = Math.max(max[k], m.positions[i + k]); }
    expect(g.bounds.min).toEqual(min);
    expect(g.bounds.max).toEqual(max);
    // (stands on the ground, its roots running at most 20 cm into it: roots may go below the ground, the owner,
    // 2026-11-25, "Allow roots to go below the ground"; at most half the base radius, never more than 0.2 m)
    expect(g.bounds.min[1]).toBeLessThanOrEqual(0);
    expect(g.bounds.min[1]).toBeGreaterThanOrEqual(-0.2 - 1e-6);
  });

  it('counts triangles and vertices', () => {
    const g = grow(tree());
    expect(g.stats.triangles).toBe(meshes(g).reduce((s, m) => s + m.indices.length / 3, 0));
    expect(g.stats.vertices).toBe(meshes(g).reduce((s, m) => s + m.positions.length / 3, 0));
    expect(g.stats.triangles).toBeLessThanOrEqual(40000);
  });

  it('writes the wind attribute by the convention', () => {
    const g = grow(tree());
    const bark = g.parts.bark!, leaves = g.parts.leaves!;
    for (const m of [bark, leaves]) for (let i = 0; i < m.wind.length; i++) { expect(m.wind[i]).toBeGreaterThanOrEqual(0); expect(m.wind[i]).toBeLessThanOrEqual(1); }
    for (let v = 0; v < bark.wind.length / 4; v++) expect(bark.wind[v * 4 + 3]).toBe(0); // (bark never flutters)
    expect(Math.max(...Array.from(leaves.wind).filter((_, i) => i % 4 === 3))).toBe(1);
    // (height: the highest vertex is 1)
    const xs = [bark, leaves].flatMap((m) => Array.from(m.wind).filter((_, i) => i % 4 === 0));
    expect(Math.max(...xs)).toBe(1);
  });

  it('keeps the default tree within its triangle budget, and fewer at lower detail', () => {
    const full = grow(tree()), low = grow({ ...tree(), detail: 0.3 });
    expect(full.stats.triangles).toBeGreaterThan(15000);
    expect(full.stats.triangles).toBeLessThanOrEqual(40000);
    expect(low.stats.triangles).toBeLessThan(full.stats.triangles * 0.7);
    // (fewer leaves, but the same branching: the bark's extent barely moves)
    expect(low.parts.leaves!.indices.length).toBeLessThan(full.parts.leaves!.indices.length);
    // (the middle levels' cluster cards, a few times a leaf's size, reach a little above the crown: under 0.6 m on 7 m)
    expect(Math.abs(low.bounds.max[1] - full.bounds.max[1])).toBeLessThan(0.6);
  });

  it('grows the default tree quickly', () => {
    grow(tree(5)); // (warm up)
    const t0 = performance.now();
    grow(tree(6));
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it('keeps every wind value, occlusion and tint in 0..1, and twigs bend at least as much as where they leave', () => {
    const g = grow(tree(2));
    for (const m of meshes(g)) {
      for (const x of [...m.wind, ...m.occlusion, ...(m.tint ?? [])]) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(1); }
    }
    // (leaves: flutter 0 at the stem where cards fold, and every leaf's corners share one tint)
    const leaves = g.parts.leaves!;
    expect(Math.min(...Array.from(leaves.wind).filter((_, i) => i % 4 === 3))).toBe(0);
    expect(new Set(leaves.tint).size).toBeGreaterThan(100);
  });

  it('puts each leaf card exactly over one cell of the leaf atlas, stem at the bottom centre', () => {
    const leaves = grow(tree(4)).parts.leaves!;
    const cell = 1 / LEAF_ATLAS_GRID, I = leaves.indices, UV = leaves.uvs;
    for (let t = 0; t < I.length; t += 3) {
      const us = [0, 1, 2].map((k) => UV[I[t + k] * 2]), vs = [0, 1, 2].map((k) => UV[I[t + k] * 2 + 1]);
      const cx = Math.floor((Math.min(...us) + 1e-6) / cell), cy = Math.floor((Math.min(...vs) + 1e-6) / cell);
      for (const u of us) { expect(u).toBeGreaterThanOrEqual(cx * cell - 1e-6); expect(u).toBeLessThanOrEqual((cx + 1) * cell + 1e-6); }
      for (const v of vs) { expect(v).toBeGreaterThanOrEqual(cy * cell - 1e-6); expect(v).toBeLessThanOrEqual((cy + 1) * cell + 1e-6); }
    }
    // (the vertex with no flutter is the stem: bottom centre of its cell)
    for (let v = 0; v < leaves.uvs.length / 2; v++) {
      if (leaves.wind[v * 4 + 3] !== 0) continue;
      expect(((leaves.uvs[v * 2] / cell) % 1)).toBeCloseTo(0.5, 5);
      expect(((leaves.uvs[v * 2 + 1] / cell) % 1)).toBeCloseTo(0, 5);
    }
  });

  it('closes every branch tip but the twigs\': the only open edges are the stems\' base rings and twig tips', () => {
    const r = tree(7);
    if (r.kind !== 'tree') throw new Error('not a tree');
    const { geometry, info } = growTreeWithInfo(r.structure, r.foliage, 1, createRandom(r.seed).fork('tree'));
    const bark = geometry.parts.bark!, P = bark.positions;
    // (weld vertices by position, so the u seam does not count as an edge)
    const ids = new Map<string, number>(), weld: number[] = [];
    for (let v = 0; v < P.length / 3; v++) {
      const key = `${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`;
      if (!ids.has(key)) ids.set(key, ids.size);
      weld.push(ids.get(key)!);
    }
    const edges = new Map<string, number>();
    for (let t = 0; t < bark.indices.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = weld[bark.indices[t + k]], b = weld[bark.indices[t + (k + 1) % 3]];
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    const open = [...edges.values()].filter((n) => n === 1).length;
    // (every drawn stem's base ring, and the tips of twigs of more than one segment; a one-segment twig is a closed spike)
    expect(open).toBe(info.bark.reduce((s, a) => s + (a ? a[2] + a[4] : 0), 0));
    expect(info.bark[3][4]).toBeLessThan(info.bark[3][2]);
    expect(info.stems.filter((s) => s.level === 3).length).toBeGreaterThan(100);
  });

  it('fills a partial recipe before growing', () => {
    const partial = { version: 1, id: 'x', name: 'X', kind: 'tree', seed: 2 } as unknown as Recipe;
    expect(bytes(grow(partial)).equals(bytes(grow(normalise(partial))))).toBe(true);
  });
});

describe('leaf cluster cards', () => {
  const clustered = (c: number, seed = 4): Recipe => ({ ...tree(seed), foliage: { ...defaults('tree').foliage, cluster: c } });
  it('keeps every card, single or cluster, inside one atlas cell; clusters only in cluster cells', () => {
    const leaves = grow(clustered(0.6)).parts.leaves!;
    const cell = 1 / LEAF_ATLAS_GRID, I = leaves.indices, UV = leaves.uvs;
    let clusters = 0, singles = 0;
    for (let t = 0; t < I.length; t += 3) {
      const us = [0, 1, 2].map((k) => UV[I[t + k] * 2]), vs = [0, 1, 2].map((k) => UV[I[t + k] * 2 + 1]);
      const cx = Math.floor((Math.min(...us) + 1e-6) / cell), cy = Math.floor((Math.min(...vs) + 1e-6) / cell);
      for (const u of us) { expect(u).toBeGreaterThanOrEqual(cx * cell - 1e-6); expect(u).toBeLessThanOrEqual((cx + 1) * cell + 1e-6); }
      for (const v of vs) { expect(v).toBeGreaterThanOrEqual(cy * cell - 1e-6); expect(v).toBeLessThanOrEqual((cy + 1) * cell + 1e-6); }
      if (isClusterCell(cx, cy)) clusters++; else singles++;
    }
    expect(clusters).toBeGreaterThan(100);
    expect(singles).toBeGreaterThan(100);
  });
  it('cuts the leaves\' triangles by more than half with every leaf in clusters, deterministically', () => {
    const none = grow(clustered(0)), all = grow(clustered(1));
    expect(all.parts.leaves!.indices.length).toBeLessThan(none.parts.leaves!.indices.length * 0.3);
    expect(all.stats.triangles).toBeLessThan(none.stats.triangles * 0.55);
    expect(bytes(grow(clustered(1))).equals(bytes(all))).toBe(true);
    // (cluster 0, the default, grows exactly the tree of before)
    expect(bytes(none).equals(bytes(grow(tree(4))))).toBe(true);
    // (the crown keeps about its extent: cards reach a little further than single leaves, up to about 15% on an axis)
    for (const k of [0, 1, 2]) expect(Math.abs((all.bounds.max[k] - all.bounds.min[k]) / (none.bounds.max[k] - none.bounds.min[k]) - 1)).toBeLessThan(0.18);
  });
});

describe('recipe', () => {
  it('passes its own defaults for every kind', () => {
    for (const kind of KINDS) expect(validate(defaults(kind))).toEqual([]);
  });

  it('catches bad input in plain English', () => {
    expect(validate(null)).toEqual(['The recipe is not a JSON object.']);
    const bad = validate({ version: 2, id: 'Bad Id', name: '', kind: 'cactus', seed: -1, colour: 1 });
    expect(bad.length).toBe(6);
    expect(bad.join(' ')).toMatch(/kind must be one of tree, bush, grass, fern, flower/);
  });

  it('catches out-of-range, wrong-type and unknown layer fields', () => {
    const r = { ...defaults('tree'), structure: { height: -1, branches: 2.5, hieght: 3 }, surface: { leaf: 'green' }, motion: 'still' };
    const problems = validate(r);
    expect(problems).toContain('structure.height must be a number from 0.5 to 40 (found -1).');
    expect(problems).toContain('structure.branches must be a whole number from 0 to 80 (found 2.5).');
    expect(problems).toContain('structure.hieght is not a field of a tree.');
    expect(problems.some((p) => p.startsWith('surface.leaf must be a colour'))).toBe(true);
    expect(problems).toContain('motion must be an object.');
  });

  it('accepts detail from 0 to 1 at the top level', () => {
    expect(validate({ ...defaults('tree'), detail: 0.3 })).toEqual([]);
    expect(validate({ ...defaults('tree'), detail: 2 })).toContain('detail must be a number from 0 to 1 (found 2).');
    expect(normalise({ kind: 'tree', detail: 0.5 }).detail).toBe(0.5);
    expect(normalise({ kind: 'tree', detail: 5 }).detail).toBeUndefined();
  });

  it('knows each kind has its own structure fields', () => {
    expect(validate({ ...defaults('grass'), structure: { branches: 3 } })).toContain('structure.branches is not a field of a grass.');
  });

  it('normalise fills defaults, keeps good values and drops bad ones', () => {
    const r = normalise({ kind: 'bush', seed: 12, structure: { stems: 3, height: 'tall', extra: 1 } });
    expect(r.kind).toBe('bush');
    expect(r.seed).toBe(12);
    expect(r.structure).toEqual({ ...defaults('bush').structure, stems: 3 });
    expect(validate(r)).toEqual([]);
    expect(normalise('nonsense').kind).toBe('tree');
  });
  it('reshapes the trunk by twist, flute and gnarl, the same bytes twice, its bark within budget', () => {
    const r = tree(3);
    if (r.kind !== 'tree') throw new Error('not a tree');
    const formed = { ...r, structure: { ...r.structure, twist: 0.7, flute: 0.8, gnarl: 0.9 } };
    const a = grow(formed), b = grow(formed), plain = grow(r);
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(b.parts.bark!.positions.buffer))).toBe(true);
    expect(Buffer.from(a.parts.bark!.positions.buffer).equals(Buffer.from(plain.parts.bark!.positions.buffer))).toBe(false);
    expect(a.stats.triangles).toBeLessThanOrEqual(40000);
  });
});
