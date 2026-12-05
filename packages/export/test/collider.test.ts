import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { grow, normalise, type MeshData, type Recipe } from '@foliage/core';
import { FOOT_HEIGHT, boundedHull, capsuleMesh, colliders, collidersGLB, hullVolume, quickhull, type CapsuleCollider, type Collider, type HullCollider } from '../src/index';
import { parseGLB, readAccessor } from './parse';

const load = (path: string) => JSON.parse(readFileSync(new URL(`../../../plants/${path}/recipe.json`, import.meta.url), 'utf8')) as Recipe;
const grown = new Map<string, ReturnType<typeof grow>>();
const growOnce = (path: string) => { let g = grown.get(path); if (!g) grown.set(path, (g = grow({ ...load(path), detail: 1 }))); return g; };
const shapesOf = (path: string) => colliders(load(path), { geometry: growOnce(path) });

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);

/** How far a point lies outside a tapered capsule (negative inside): the sphere-swept distance at the point's
 * clamped projection, which is never less than the true distance (so "inside" here is inside for certain). */
function outCapsule(q: V, c: CapsuleCollider) {
  const ab = sub(c.b, c.a), l2 = dot(ab, ab);
  const s = l2 > 0 ? Math.min(1, Math.max(0, dot(sub(q, c.a), ab) / l2)) : 0;
  const p: V = [c.a[0] + ab[0] * s, c.a[1] + ab[1] * s, c.a[2] + ab[2] * s];
  return len(sub(q, p)) - (c.radiusA + (c.radiusB - c.radiusA) * s);
}
/** How far a point lies beyond a convex hull's faces (negative inside). */
function outHull(q: V, h: { vertices: ArrayLike<number>; indices: ArrayLike<number> }) {
  let w = -Infinity;
  const P = (i: number): V => [h.vertices[i * 3], h.vertices[i * 3 + 1], h.vertices[i * 3 + 2]];
  for (let t = 0; t < h.indices.length; t += 3) {
    const a = P(h.indices[t]), b = P(h.indices[t + 1]), c = P(h.indices[t + 2]);
    const u = sub(b, a), v = sub(c, a), n: V = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = len(n); if (l < 1e-12) continue;
    w = Math.max(w, dot(sub(q, a), n) / l);
  }
  return w;
}
/** The largest side of the box round all the hulls. */
function size(shapes: Collider[]) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const s of shapes as HullCollider[]) for (let i = 0; i < s.vertices.length; i++) { lo[i % 3] = Math.min(lo[i % 3], s.vertices[i]); hi[i % 3] = Math.max(hi[i % 3], s.vertices[i]); }
  return Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}
const outShapes = (q: V, shapes: Collider[]) => Math.min(...shapes.map((s) => (s.type === 'capsule' ? outCapsule(q, s) : outHull(q, s))));
/** The mesh's vertices grouped by the triangles joining them. */
function pieceIds(m: MeshData): number[][] {
  const n = m.positions.length / 3, par = new Int32Array(n).map((_, i) => i);
  const f = (x: number): number => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < m.indices.length; t += 3) { const a = f(m.indices[t]); par[f(m.indices[t + 1])] = a; par[f(m.indices[t + 2])] = a; }
  const g = new Map<number, number[]>();
  for (const i of new Set(m.indices)) { const k = f(i); if (!g.has(k)) g.set(k, []); g.get(k)!.push(i); }
  return [...g.values()];
}
const usedVertices = (m: MeshData) => [...new Set(m.indices)].sort((a, b) => a - b);
const pos = (m: MeshData, i: number): V => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];

/** A closed, consistently wound, convex triangle mesh (convex to `within` m, judged on faces that are not slivers: a
 * sliver's plane is set by rounding). */
function expectClosedConvex(h: HullCollider, within = 1e-4) {
  const edges = new Set<string>();
  for (let t = 0; t < h.indices.length; t += 3) for (let k = 0; k < 3; k++) edges.add(`${h.indices[t + k]},${h.indices[t + (k + 1) % 3]}`);
  for (const e of edges) { const [a, b] = e.split(','); expect(edges.has(`${b},${a}`)).toBe(true); }
  expect(edges.size).toBe(h.indices.length);
  expect(hullVolume(h.vertices, h.indices)).toBeGreaterThan(0);
  const solid: number[] = [];
  for (let t = 0; t < h.indices.length; t += 3) {
    const P = (k: number): V => [h.vertices[h.indices[t + k] * 3], h.vertices[h.indices[t + k] * 3 + 1], h.vertices[h.indices[t + k] * 3 + 2]];
    const a = P(0), b = P(1), c = P(2), u = sub(b, a), v = sub(c, a), area = len([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
    const longest = Math.max(len(u), len(v), len(sub(c, b)));
    if (area / longest > 1e-3) solid.push(h.indices[t], h.indices[t + 1], h.indices[t + 2]);
  }
  for (let i = 0; i < h.vertices.length / 3; i++) expect(outHull([h.vertices[i * 3], h.vertices[i * 3 + 1], h.vertices[i * 3 + 2]], { vertices: h.vertices, indices: solid })).toBeLessThan(within);
}

describe('colliders', () => {
  it('is deterministic: the same recipe and seed give the same shapes and the same GLB bytes', () => {
    for (const path of ['tree/oak', 'rock/boulder', 'log/fallen-log']) {
      const a = colliders(load(path)), b = colliders(load(path));
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(collidersGLB(a, { suffix: '-convcolonly' })).toEqual(collidersGLB(b, { suffix: '-convcolonly' }));
      // (another seed is another plant)
      expect(JSON.stringify(colliders(load(path), { seed: 7 }))).not.toBe(JSON.stringify(a));
    }
  });

  it('rock and log: each hull holds its stone or log to 1% of its size, has at most 32 vertices and is barely larger than the exact hull', () => {
    for (const path of ['rock/boulder', 'log/fallen-log', 'rock/cairn', 'log/log-pile']) {
      const set = shapesOf(path), bark = growOnce(path).parts.bark!;
      expect(set.shapes.length).toBeGreaterThan(0);
      let worst = -Infinity;
      for (const i of usedVertices(bark)) worst = Math.max(worst, outShapes(pos(bark, i), set.shapes));
      // (the tolerance: 1% of the piece's largest side, at least 2 mm, and a tenth of a millimetre of rounding)
      expect(worst).toBeLessThanOrEqual(Math.max(0.002, 0.01 * size(set.shapes)) + 2e-4);
      expect(set.maxOutside).toBeCloseTo(Math.max(0, worst), 3);
      for (const s of set.shapes as HullCollider[]) {
        expect(s.type).toBe('hull');
        expect(s.vertices.length / 3).toBeLessThanOrEqual(32);
        expectClosedConvex(s);
      }
      // (tightness: the simplified hulls' volume against the exact hulls of the same vertices)
      const exact = set.shapes.reduce((sum, s) => {
        const h = s as HullCollider, near = usedVertices(bark).filter((i) => outHull(pos(bark, i), h) <= 0.02 && set.shapes.every((o) => o === s || outHull(pos(bark, i), o as HullCollider) > outHull(pos(bark, i), h)));
        const pts = Float64Array.from(near.flatMap((i) => pos(bark, i))), f = quickhull(pts)!;
        return sum + hullVolume(pts, f.flat());
      }, 0);
      const simple = set.shapes.reduce((sum, s) => sum + hullVolume((s as HullCollider).vertices, (s as HullCollider).indices), 0);
      console.log(`${path}: ${set.shapes.length} hulls, ${set.shapes.map((s) => (s as HullCollider).vertices.length / 3).join('/')} vertices, worst ${(Math.max(0, worst) * 1000).toFixed(1)} mm outside, volume ${(simple / exact).toFixed(3)} x the exact hull`);
      expect(simple / exact).toBeLessThan(1.15);
      expect(simple / exact).toBeGreaterThan(0.95);
    }
  });

  it('boundedHull caps the vertices of a hull of many points and still holds them', () => {
    // (points on a sphere by the golden-angle spiral: every one is on the exact hull)
    const n = 400, pts = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; pts.set([r * Math.cos(a), y, r * Math.sin(a)], i * 3); }
    expect(quickhull(pts)!.length).toBe(2 * n - 4);
    const h = boundedHull(pts, 32, 0.01)!;
    expect(h.vertices.length / 3).toBeLessThanOrEqual(32);
    expect(h.outside).toBeLessThanOrEqual(0.01);
    expect(hullVolume(h.vertices, h.indices) / ((4 / 3) * Math.PI)).toBeLessThan(1.3);
  });

  /** A tree's standing trunk (bark pieces of wind phase 0 throughout, from the ground to over 1.5 m), as vertex ids. */
  const trunkOf = (bark: MeshData) => {
    const out: number[] = [];
    for (const ids of pieceIds(bark)) {
      if (!ids.every((i) => bark.wind[i * 4 + 2] === 0)) continue;
      const ys = ids.map((i) => bark.positions[i * 3 + 1]);
      if (Math.min(...ys) < 0.3 && Math.max(...ys) > 1.5) out.push(...ids);
    }
    return out;
  };

  it("'hug': the trunk's capsules follow its bark to within 8 cm or a tenth of its radius on average", () => {
    for (const path of ['tree/redwood', 'tree/acacia', 'tree/baobab', 'tree/oak', 'tree/ancient-oak', 'tree/bald-cypress', 'palm/coconut-palm']) {
      const set = shapesOf(path), bark = growOnce(path).parts.bark!, recipe = normalise(load(path));
      expect(set.shapes.length).toBeGreaterThan(0);
      expect(set.shapes.length).toBeLessThanOrEqual(8);
      // (the gap, signed, outside positive, over the trunk's bark above the foot hull's height, collars left out: the
      // stand of bark a character walks into)
      const skirt = (i: number) => !!bark.joint && bark.joint[i * 4 + 3] > 0;
      const trunk = trunkOf(bark).filter((i) => bark.positions[i * 3 + 1] > FOOT_HEIGHT && !skirt(i));
      const gaps = trunk.map((i) => outShapes(pos(bark, i), set.shapes)).sort((a, b) => a - b);
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length, abs = gaps.reduce((a, b) => a + Math.abs(b), 0) / gaps.length;
      const radius = (recipe.structure as { trunkRadius: number }).trunkRadius;
      const far = gaps.filter((d) => d > 0.1).length / gaps.length;
      console.log(`${path}: ${set.shapes.length} shapes; trunk gap mean ${mean.toFixed(3)} m, mean absolute ${abs.toFixed(3)}, 95th percentile ${gaps[Math.floor(0.95 * gaps.length)].toFixed(3)}, ${(100 * far).toFixed(1)}% over 10 cm outside (trunk radius ${radius} m)`);
      expect(abs).toBeLessThan(Math.max(0.08, 0.1 * radius));
      // (a foot hull rises no more than FOOT_HEIGHT above the ground)
      for (const s of set.shapes) if (s.type === 'hull') for (let k = 1; k < s.vertices.length; k += 3) expect(s.vertices[k]).toBeLessThanOrEqual(FOOT_HEIGHT + 1e-3);
    }
  });

  it("'contain': the capsules hold every vertex of the trunk", () => {
    for (const path of ['tree/redwood', 'tree/acacia', 'tree/baobab', 'palm/coconut-palm']) {
      const set = colliders(load(path), { geometry: growOnce(path), fit: 'contain' }), bark = growOnce(path).parts.bark!;
      expect(set.rule).toMatch(/fit: contain/);
      const out = trunkOf(bark).map((i) => outShapes(pos(bark, i), set.shapes));
      expect(Math.max(...out)).toBeLessThanOrEqual(1e-3);
    }
  });

  it('keeps within the caps for every kind that has shapes', () => {
    for (const path of ['tree/oak', 'tree/banyan', 'palm/coconut-palm', 'bamboo/bamboo', 'rock/boulder-field', 'rock/dry-stone-wall', 'log/log-pile', 'succulent/saguaro', 'bush/privet-hedge', 'fern/tree-fern']) {
      const set = shapesOf(path);
      expect(set.shapes.length, path).toBeGreaterThan(0);
      expect(set.shapes.length, path).toBeLessThanOrEqual(8);
      for (const s of set.shapes) if (s.type === 'hull') expect(s.vertices.length / 3).toBeLessThanOrEqual(32);
      for (const s of set.shapes) if (s.type === 'capsule') expect(s.radius).toBe(Math.max(s.radiusA, s.radiusB));
    }
    expect(colliders(load('tree/oak'), { geometry: growOnce('tree/oak'), maxShapes: 3 }).shapes.length).toBe(3);
  });

  it('gives no shapes for a flower, a grass, a low bush and a small succulent', () => {
    for (const path of ['flower/daisy', 'grass/meadow', 'grass/pampas', 'bush/lavender', 'succulent/echeveria-cluster']) {
      const set = shapesOf(path);
      expect(set.shapes, path).toEqual([]);
      expect(set.rule).toMatch(/^none/);
    }
  });
});

describe('collidersGLB', () => {
  it('writes one node and mesh per shape, named with the suffix, positions in the plant space', async () => {
    const set = shapesOf('tree/oak');
    const p = parseGLB(collidersGLB(set, { suffix: '-convcolonly' }));
    const j = p.json;
    expect(j.asset.version).toBe('2.0');
    expect(j.extensionsUsed).toBeUndefined();
    expect(j.nodes[0].name).toBe('oak_colliders');
    expect(j.nodes[0].children).toEqual(set.shapes.map((_, k) => k + 1));
    for (const [k, s] of set.shapes.entries()) {
      const node = j.nodes[k + 1];
      expect(node.name).toBe(`oak_collider_${k}-convcolonly`);
      expect(node.extras.collider.type).toBe(s.type);
      if (s.type !== 'capsule') continue; // (the oak's foot hull)
      const prim = j.meshes[node.mesh].primitives[0];
      expect(prim.material).toBeUndefined();
      const P = (await readAccessor(p, prim.attributes.POSITION)).values, I = (await readAccessor(p, prim.indices)).values;
      // (the mesh holds the capsule it stands for: points on the true surface are inside every face)
      const c = s as CapsuleCollider;
      expectClosedConvex({ type: 'hull', name: '', vertices: P, indices: I });
      for (let a = 0; a < 40; a++) for (const t of [-0.2, 0, 0.3, 0.5, 0.8, 1, 1.2]) {
        const ab = sub(c.b, c.a), L = len(ab), ax: V = [ab[0] / L, ab[1] / L, ab[2] / L];
        const h: V = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const u: V = [ax[1] * h[2] - ax[2] * h[1], ax[2] * h[0] - ax[0] * h[2], ax[0] * h[1] - ax[1] * h[0]], lu = len(u);
        const uu: V = [u[0] / lu, u[1] / lu, u[2] / lu], vv: V = [ax[1] * uu[2] - ax[2] * uu[1], ax[2] * uu[0] - ax[0] * uu[2], ax[0] * uu[1] - ax[1] * uu[0]];
        // (a point at the capsule's surface: along the axis at t, out to the surface in direction a)
        const th = a * 0.7, dir: V = [uu[0] * Math.cos(th) + vv[0] * Math.sin(th), uu[1] * Math.cos(th) + vv[1] * Math.sin(th), uu[2] * Math.cos(th) + vv[2] * Math.sin(th)];
        const s0 = Math.min(1, Math.max(0, t)), r = c.radiusA + (c.radiusB - c.radiusA) * s0, centre: V = [c.a[0] + ab[0] * s0, c.a[1] + ab[1] * s0, c.a[2] + ab[2] * s0];
        const over = t < 0 ? -1 : t > 1 ? 1 : 0, w = Math.sqrt(1 - 0.36 * over * over);
        const q: V = [centre[0] + r * (dir[0] * w + ax[0] * 0.6 * over), centre[1] + r * (dir[1] * w + ax[1] * 0.6 * over), centre[2] + r * (dir[2] * w + ax[2] * 0.6 * over)];
        expect(outHull(q, { vertices: P, indices: I })).toBeLessThan(1e-5);
      }
    }
    // (a capsule is a few hundred bytes; the whole file small)
    expect(collidersGLB(set).length).toBeLessThan(24_000);
    // (12 sides, 3 rings a cap: 6 rows, 5 bands of quads and a fan at each pole)
    expect(capsuleMesh(set.shapes[0] as CapsuleCollider).indices.length / 3).toBe(12 * 2 * 5 + 12 * 2);
  });

  it('writes hulls as they are, and an empty set as a root node alone', async () => {
    const set = shapesOf('rock/boulder');
    const p = parseGLB(collidersGLB(set, { prefix: 'UCX_' }));
    expect(p.json.nodes[1].name).toBe('UCX_boulder_collider_0');
    const h = set.shapes[0] as HullCollider;
    expect((await readAccessor(p, p.json.meshes[0].primitives[0].indices)).values).toEqual(h.indices);
    const none = parseGLB(collidersGLB(shapesOf('flower/daisy')));
    expect(none.json.nodes).toHaveLength(1);
    expect(none.json.meshes).toBeUndefined();
  });
});
