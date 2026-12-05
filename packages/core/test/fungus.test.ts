// Mushroom geometry: each cap one closed surface (open only where the stem enters) with unit normals facing out of
// it, gills kept under their cap, the body rigid (no wind on cap or stem), finite at every slider's extremes, and a
// tuft's caps clear of one another.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, STRUCTURE_FIELDS, type Recipe } from '../src/recipe';
import type { MeshData } from '../src/geometry';
// (this file grows the add-on kinds or epiphytes too)
import '../src/extras';

const DIR = join(__dirname, '../../../plants/fungus');
const files = readdirSync(DIR).map((id) => JSON.parse(readFileSync(join(DIR, id, 'recipe.json'), 'utf8')) as Recipe);
const toad = files.find((r) => r.id === 'toadstool')!;
const variant = (st: Record<string, unknown>): Recipe => normalise({ ...toad, structure: { ...toad.structure, ...st } } as Recipe);
const mesh = (r: Recipe) => grow(r).parts.petals as MeshData;
type V = [number, number, number];
const pos = (m: MeshData, i: number): V => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]];
const code = (t: number) => Math.round(t * 10);
// (each body's tint is its code moved by its own small offset: the offset names the body)
const body = (t: number) => Math.round((t * 10 - code(t)) * 1e4);
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The cap's triangles over welded vertices (by position), without the degenerate ones at its centre. */
function capOf(m: MeshData) {
  const key = new Map<string, number>(), id: number[] = [], pts: V[] = [], nrm: V[] = [];
  for (let i = 0; i < m.tint!.length; i++) {
    const p = pos(m, i), k = p.map((x) => Math.round(x * 1e6)).join();
    if (!key.has(k)) { key.set(k, pts.length); pts.push(p); nrm.push([m.normals[i * 3], m.normals[i * 3 + 1], m.normals[i * 3 + 2]]); }
    id.push(key.get(k)!);
  }
  const tris: V[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    if (![a, b, c].every((i) => code(m.tint![i]) === 6)) continue;
    const w: V = [id[a], id[b], id[c]];
    if (w[0] !== w[1] && w[1] !== w[2] && w[0] !== w[2]) tris.push(w);
  }
  return { pts, nrm, tris, used: [...new Set(tris.flat())] };
}

/** Möller and Trumbore, "Fast, Minimum Storage Ray/Triangle Intersection", 1997: whether the ray o + t d (t > 0) hits. */
function hits(o: V, d: V, a: V, b: V, c: V) {
  const e1 = sub(b, a), e2 = sub(c, a), p = cross(d, e2), det = dot(e1, p);
  if (Math.abs(det) < 1e-14) return false;
  const s = sub(o, a), u = dot(s, p) / det, q = cross(s, e1), v = dot(d, q) / det;
  return u >= 0 && v >= 0 && u + v <= 1 && dot(e2, q) / det > 0;
}

describe('fungus caps', () => {
  const shapes = { toadstool: {}, bolete: { capDepth: 0.7, stemWidth: 0.38, gills: 0 }, funnel: { capShape: 'funnel', stemWidth: 0.35 }, bell: { capShape: 'bell', capDepth: 0.9 }, flat: { capShape: 'flat' }, conical: { capShape: 'conical' }, cylinder: { capShape: 'cylinder', capDepth: 0.85, ageing: 1, lobing: 6 }, scaly: { scales: 1, scaleCurl: 1 } };
  it.each(Object.entries(shapes))('a %s cap is closed but for the stem, its normals unit and facing out, its gills under it', (_, st) => {
    const m = mesh(variant({ ...st, count: 1, lean: 0, ring: 0 })), { pts, nrm, tris, used } = capOf(m);
    // (every edge shared by two triangles, but one ring of edges where the stem enters)
    const edges = new Map<string, number>();
    for (const [a, b, c] of tris) for (const [x, y] of [[a, b], [b, c], [c, a]]) { const k = x < y ? `${x},${y}` : `${y},${x}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
    expect([...edges.values()].every((n) => n <= 2)).toBe(true);
    const open = [...edges].filter(([, n]) => n === 1).map(([k]) => k.split(',').map(Number));
    const ring = [...new Set(open.flat())], mid = ring.reduce((m2, i) => [m2[0] + pts[i][0] / ring.length, m2[1] + pts[i][1] / ring.length, m2[2] + pts[i][2] / ring.length] as V, [0, 0, 0] as V);
    const centre = used.reduce((m2, i) => [m2[0] + pts[i][0], 0, m2[2] + pts[i][2]] as V, [0, 0, 0] as V).map((x) => x / used.length) as V;
    const capR = Math.max(...used.map((i) => Math.hypot(pts[i][0] - centre[0], pts[i][2] - centre[2])));
    expect(open.length).toBe(ring.length);
    expect(Math.max(...ring.map((i) => Math.hypot(...sub(pts[i], mid))))).toBeLessThan(capR * 0.6);
    // (close the stem's hole with a fan, then every vertex just inside along its normal is inside, just outside is out)
    const closed = [...tris.map((t) => t.map((i) => pts[i]) as [V, V, V]), ...open.map(([a, b]) => [pts[a], pts[b], mid] as [V, V, V])];
    // (by the parity of crossings along three rays, the majority taken, so a ray grazing an edge cannot decide it)
    const rays: V[] = [[0.3141, 0.9326, 0.1782], [-0.5774, 0.5774, 0.5774], [0.2673, -0.5345, -0.8018]], e = capR * 0.01;
    const inside = (o: V) => rays.filter((d) => closed.filter(([a, b, c]) => hits(o, d, a, b, c)).length % 2 === 1).length >= 2;
    for (const i of used) {
      expect(Math.abs(Math.hypot(...nrm[i]) - 1)).toBeLessThan(1e-4);
      const p = pts[i], n = nrm[i];
      expect(inside([p[0] - n[0] * e, p[1] - n[1] * e, p[2] - n[2] * e]), `${p.map((x) => (x / capR).toFixed(3))} n ${n.map((x) => x.toFixed(2))}`).toBe(true);
      expect(inside([p[0] + n[0] * e, p[1] + n[1] * e, p[2] + n[2] * e])).toBe(false);
    }
    // (gills inside the cap's radius and below its top)
    const top = Math.max(...used.map((i) => pts[i][1]));
    for (let i = 0; i < m.tint!.length; i++) if (code(m.tint![i]) === 8) {
      const p = pos(m, i);
      expect(Math.hypot(p[0] - centre[0], p[2] - centre[2])).toBeLessThan(capR);
      expect(p[1]).toBeLessThan(top);
    }
    // (cap and stem rigid together: the same, still, wind weights on every vertex)
    expect(m.wind.every((w) => w === 0)).toBe(true);
  });
});

describe('fungus sliders', () => {
  const fields = STRUCTURE_FIELDS.fungus.filter((f) => f.type === 'number' || f.type === 'int');
  const ends = fields.flatMap((f) => [{ [f.key]: f.min }, { [f.key]: f.max }]);
  const enums = [{ habit: 'tuft', count: 24, lean: 60 }, ...['ridges', 'pores', 'smooth'].map((hymenium) => ({ hymenium })), ...['smooth', 'net', 'scales'].map((stemSurface) => ({ stemSurface })), { form: 'bracket', host: 0.6, capDepth: 1, count: 24 }, { form: 'puffball', scales: 1, scaleSize: 0.03, count: 24 }];
  const cases = [...ends, ...enums, ...['bracket', 'puffball'].flatMap((form) => [{ form, count: 24 }, { form, capSize: 0.5 }]), ...['flat', 'funnel', 'conical', 'bell'].flatMap((capShape) => [{ capShape, capDepth: 0, stemHeight: 0 }, { capShape, capDepth: 1, stemWidth: 1, ring: 1 }])];
  it.each(cases)('%o grows finite geometry with unit normals', (st) => {
    const m = mesh(variant(st));
    expect(m.positions.every(Number.isFinite)).toBe(true);
    for (let i = 0; i < m.normals.length; i += 3) expect(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1)).toBeLessThan(1e-4);
  });
});

describe('fungus tufts', () => {
  const tufts = [...files.filter((r) => ((r.structure as unknown as { count?: number }).count ?? 1) > 1 && (r.structure as unknown as { form?: string }).form !== 'bracket'), variant({ count: 6, spread: 0.06 })];
  it.each(tufts)('$id: no two caps overlap', (r) => {
    const m = mesh(normalise(r)), groups = new Map<number, V[]>();
    for (let i = 0; i < m.tint!.length; i++) if (code(m.tint![i]) === 6) { const k = body(m.tint![i]); groups.set(k, [...(groups.get(k) ?? []), pos(m, i)]); }
    const caps = [...groups.values()].map((ps) => {
      const c = [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[2], 0) / ps.length];
      return { c, r: Math.max(...ps.map((p) => Math.hypot(p[0] - c[0], p[2] - c[1]))), lo: Math.min(...ps.map((p) => p[1])), hi: Math.max(...ps.map((p) => p[1])) };
    });
    expect(caps.length).toBe((normalise(r).structure as unknown as { count: number }).count);
    for (let a = 0; a < caps.length; a++) for (let b = a + 1; b < caps.length; b++) {
      // (a fused tuft's caps crowd and overlap by design, as in Hypholoma: there, only no cap's centre inside another
      // cap's inner half; every other habit stays strict)
      const k = (normalise(r).structure as unknown as { habit: string }).habit === 'tuft' ? 0.45 : 0.9;
      const A = caps[a], B = caps[b], apart = Math.hypot(A.c[0] - B.c[0], A.c[1] - B.c[1]) > (A.r + B.r) * k || A.lo > B.hi || B.lo > A.hi;
      expect(apart, `${r.id} caps ${a} and ${b}`).toBe(true);
    }
  });
});

describe('fungus forms', () => {
  const codes = (r: Recipe) => { const m = mesh(r), c = new Map<number, number>(); for (const t of m.tint!) c.set(code(t), (c.get(code(t)) ?? 0) + 1); return c; };
  it('grows the same mesh from the same recipe, scales and host included', () => {
    for (const r of files) { const a = mesh(normalise(r)), b = mesh(normalise(r)); expect(Buffer.from(a.positions.buffer).equals(Buffer.from(b.positions.buffer))).toBe(true); }
  });
  it('raises scales (code 11) by `scales`, more where they are smaller, none at 0', () => {
    expect(codes(variant({ scales: 0, count: 1 })).get(11)).toBeUndefined();
    const few = codes(variant({ scales: 0.5, scaleSize: 0.2, count: 1 })).get(11)!, many = codes(variant({ scales: 0.5, scaleSize: 0.1, count: 1 })).get(11)!;
    expect(few).toBeGreaterThan(0);
    expect(many).toBeGreaterThan(few);
  });
  it('hangs gill blades only under a `gills` underside', () => {
    expect(codes(variant({ count: 1 })).get(8)).toBeGreaterThan(0);
    for (const hymenium of ['ridges', 'pores', 'smooth']) expect(codes(variant({ count: 1, hymenium })).get(8)).toBeUndefined();
  });
  it('stands a bracket on its own barked stub of host (a bark part, end grain 0 on top) when `host` > 0, its foot barely in the ground', () => {
    const br = files.find((r) => r.id === 'bracket')!, c = codes(normalise(br)), g = grow(normalise(br));
    expect(c.get(0)).toBeGreaterThan(0);
    expect(g.parts.bark!.indices.length).toBeGreaterThan(0);
    // (no skirt or plate below the floor: the stage's floor is see-through)
    expect(g.bounds.min[1]).toBeGreaterThan(-0.006);
    const bare = grow(normalise({ ...br, structure: { ...br.structure, host: 0 } } as Recipe));
    expect(bare.parts.bark).toBeUndefined();
    expect(codes(normalise({ ...br, structure: { ...br.structure, host: 0 } } as Recipe)).get(0)).toBeUndefined();
  });
  it('cuts every stem at the ground: nothing of a mushroom more than a few millimetres below it', () => {
    for (const r of files) expect(grow(normalise(r)).bounds.min[1]).toBeGreaterThan(-0.008);
  });
  it('fuses a tuft at one base: every stem starts within a cap radius of the middle', () => {
    const r = variant({ habit: 'tuft', count: 9, lean: 35, capSize: 0.02, stemHeight: 0.06 }), m = mesh(r), feet: V[] = [];
    let last = -1;
    for (let i = 0; i < m.tint!.length; i++) if (code(m.tint![i]) === 7) { const k = body(m.tint![i]); if (k !== last) { feet.push(pos(m, i)); last = k; } }
    for (const f of feet) expect(Math.hypot(f[0], f[2])).toBeLessThan(0.02 * 1.5);
  });
  it('sits a puffball in the ground: wide where it meets it, not on a point', () => {
    const pb = files.find((r) => r.id === 'puffball')!, m = mesh(normalise({ ...pb, structure: { ...pb.structure, count: 1, scales: 0 } } as Recipe));
    let w = 0;
    for (let i = 0; i < m.tint!.length; i++) { const p = pos(m, i); if (Math.abs(p[1]) < 0.003) w = Math.max(w, Math.hypot(p[0], p[2])); }
    expect(w).toBeGreaterThan((pb.structure as unknown as { capSize: number }).capSize * 0.5);
  });
  it('thickens a club stem toward its foot', () => {
    const r0 = (club: number) => { const m = mesh(variant({ count: 1, club, bulb: 0, ring: 0, lean: 0 })); let w = 0; for (let i = 0; i < m.tint!.length; i++) { const p = pos(m, i); if (code(m.tint![i]) === 7 && p[1] > 0.005 && p[1] < 0.015) w = Math.max(w, Math.hypot(p[0], p[2])); } return w; };
    expect(r0(1)).toBeGreaterThan(r0(0) * 1.3);
  });
});
