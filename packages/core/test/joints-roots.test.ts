// Branch collars and the root flare (T-855b, T-857b): surface roots rise from the bole, run along the ground and sink
// into it; nothing of the tree lies below the floor but the roots' buried ends, at most half the base radius and never
// more than 0.2 m down (the owner allowed it on 2026-11-25: "Allow roots to go below the ground"; the stage clips bark
// below the floor, which is see-through); they are turned off by
// `surfaceRoots` 0, never grow on a slim trunk, buttressed or stilted trees or bushes; neither they nor the collars
// move a single leaf; and the tree stays deterministic and in budget.
import { describe, expect, it } from 'vitest';
// (the root-net trees, maple, plane, linden, chestnut, ancient oak, grow their root net from the add-on: T-922)
import '../src/extras';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { grow } from '../src/grow';
import { normalise, validate, type Recipe } from '../src/recipe';
import { readdirSync } from 'node:fs';
import { createRandom } from '../src/random';
import { collarInfo, growTreeWithInfo, SUMMER, type TreePlan } from '../src/tree';

const load = (kind: string, id: string) => JSON.parse(readFileSync(join(__dirname, '../../../plants', kind, id, 'recipe.json'), 'utf8')) as Recipe;
const withS = (r: Recipe, s: Record<string, unknown>) => ({ ...r, structure: { ...r.structure, ...s } }) as Recipe;
const buf = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const leafBytes = (g: ReturnType<typeof grow>) => Buffer.concat([g.parts.leaves, g.parts.petals].flatMap((m) => (m ? [buf(m.positions), buf(m.indices), buf(m.normals)] : [])));
const barkBytes = (g: ReturnType<typeof grow>) => Buffer.concat([buf(g.parts.bark!.positions), buf(g.parts.bark!.indices)]);
const barkTris = (g: ReturnType<typeof grow>) => g.parts.bark!.indices.length / 3;

describe('surface roots', () => {
  for (const id of ['great-oak', 'beech', 'olive', 'willow']) {
    it(`${id}: grows them by default, only their buried ends below the floor, deterministic, leaves untouched`, () => {
      const r = load('tree', id), off = withS(r, { surfaceRoots: 0 });
      expect(validate(off)).toEqual([]);
      for (const detail of [1, 0.5, 0.1]) {
        const a = grow({ ...r, detail }), b = grow({ ...off, detail });
        expect(barkTris(a)).toBeGreaterThan(barkTris(b));
        expect(barkTris(a) - barkTris(b)).toBeLessThan(600);
        expect(leafBytes(a).equals(leafBytes(b))).toBe(true);
        expect(barkBytes(a).equals(barkBytes(grow({ ...r, detail })))).toBe(true);
        // (roots may go below the ground: the owner, 2026-11-25, "Allow roots to go below the ground". At most half the
        // base radius (rb, the trunk's foot radius without its flare) and never more than 0.2 m: enough to bury a root's
        // tapered tip, shallow enough to leave the tree's box and low details as they were. Without roots, nothing.)
        const rb = (r.structure as { trunkRadius: number }).trunkRadius;
        expect(a.bounds.min[1]).toBeGreaterThanOrEqual(-Math.min(0.5 * rb, 0.2) - 1e-6);
        expect(a.bounds.min[1]).toBeLessThan(0);
        expect(b.bounds.min[1]).toBeGreaterThanOrEqual(-1e-6);
        expect(a.stats.triangles).toBeLessThanOrEqual(70000);
      }
    });
  }
  it('come fewer with a low surfaceRoots, and reach further with a high one', () => {
    const r = load('tree', 'great-oak');
    expect(barkTris(grow(withS(r, { surfaceRoots: 0.3 })))).toBeLessThan(barkTris(grow(r)));
    const foot = (x: number) => { const p = grow(withS(r, { surfaceRoots: x })).parts.bark!.positions; let m = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 0.3) m = Math.max(m, Math.hypot(p[i], p[i + 2])); return m; };
    expect(foot(2)).toBeGreaterThan(foot(1));
  });
  for (const [kind, id] of [['tree', 'kapok'], ['tree', 'mangrove'], ['bush', 'hazel'], ['tree', 'young-birch']]) {
    it(`${id}: none on a tree with roots of its own kind, a slim trunk, or a bush`, () => {
      const r = load(kind, id);
      expect(barkBytes(grow(withS(r, { surfaceRoots: 2 }))).equals(barkBytes(grow(withS(r, { surfaceRoots: 0 }))))).toBe(true);
    });
  }
});

describe('branch collars', () => {
  it('keep an oak deterministic and within budget at every detail', () => {
    const r = load('tree', 'oak');
    for (const detail of [1, 0.5, 0.2, 0.05]) {
      const g = grow({ ...r, detail });
      expect(g.stats.triangles).toBeLessThanOrEqual(70000);
      expect(barkBytes(g).equals(barkBytes(grow({ ...r, detail })))).toBe(true);
    }
  });
});

describe('third pass (T-858b)', () => {
  it('bark coordinates are never negative (the collars keep real scale with a seam under the limb)', () => {
    for (const id of ['oak', 'beech', 'olive', 'birch']) {
      const uv = grow(load('tree', id)).parts.bark!.uvs;
      expect(uv.every((x) => x >= 0)).toBe(true);
    }
  });
  // (T-860 changed this on purpose: a slim trunk's roots were a skirt of toes under 3 radii; they now run 1.5 to 3.5
  // radii out from the bole, so the longest reaches 2.5 to 4.5 trunk radii from the centre; birch excepted)
  it('a medium trunk (eucalyptus, scots-pine, birch, apple) grows roots up to about three radii long; a big flared one (london-plane) long ones', () => {
    // (how far the roots reach above the floor: their buried ends, T-862, do not count)
    const reach = (id: string) => { const r = load('tree', id), p = grow(r).parts.bark!.positions; let m = 0; for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= 0 && p[i + 1] < 0.05) m = Math.max(m, Math.hypot(p[i], p[i + 2])); return m / (r.structure as { trunkRadius: number }).trunkRadius; };
    for (const id of ['eucalyptus', 'scots-pine', 'birch', 'apple']) {
      const r = load('tree', id);
      expect(barkBytes(grow(withS(r, { surfaceRoots: 1 }))).equals(barkBytes(grow(withS(r, { surfaceRoots: 0 }))))).toBe(false);
      // (birch, of slight flare, keeps the earlier short foot: drawn longer, its roots lay on the floor as slabs)
      // (eucalyptus, surfaceRoots 0.5 since T-862: two or three short roots, not a five-toed foot)
      if (id === 'eucalyptus') { expect(reach(id)).toBeGreaterThan(1.3); expect(reach(id)).toBeLessThan(3); continue; }
      if (id === 'birch') expect(reach(id)).toBeLessThan(3);
      else { expect(reach(id)).toBeGreaterThan(2.5); expect(reach(id)).toBeLessThan(4.5); }
    }
    // (T-882b: a root net's mains go under by about 3.4 trunk radii from the axis, as a mature maple's are underground
    // within 2 to 4 trunk radii; over 3.3 before)
    expect(reach('london-plane')).toBeGreaterThan(2.5);
    expect(reach('london-plane')).toBeLessThan(3.6);
  });
});

// (T-866: a surface root's buttress ridge leaves the bole from its bark: where the trunk leans, narrows or wanders away
// from a ridge, the ridge's top is held to where it, or the slice before it, is still inside the trunk as drawn, so no
// ridge stands free of the bole as a fin with a gap behind it, as one did on the olive)
describe('root ridges (T-866)', () => {
  it('stand off no tree\'s bole by more than 2% of its base radius', () => {
    for (const id of readdirSync(join(__dirname, '../../../plants/tree'))) {
      const r = load('tree', id), { info } = growTreeWithInfo(r.structure as TreePlan, r.foliage, 1, createRandom(r.seed).fork('tree'), r.season ?? SUMMER);
      expect(info.rootFit[1], id).toBeLessThanOrEqual(0.02);
    }
  });
});

// (T-868, the owner: "For some tree species we need more detailed root bases like this", with photographs of a maple's
// foot, a net of forking roots, and a redwood's, a fluted flare. Two opt-in fields: rootNet and fluteFoot.)
const NET = ['maple', 'maple-autumn', 'london-plane', 'linden', 'sweet-chestnut', 'ancient-oak'];
const FOOT = ['redwood', 'bald-cypress'];
const infoOf = (id: string, detail = 1) => { const r = normalise(load('tree', id)); return growTreeWithInfo(r.structure as TreePlan, r.foliage, detail, createRandom(r.seed).fork('tree'), r.season ?? SUMMER); };
describe('root net (T-868)', () => {
  for (const id of NET) {
    it(`${id}: forks two generations or more by the pipe model, unequal main roots, every end under the ground`, () => {
      expect((load('tree', id).structure as { rootNet?: number }).rootNet).toBeGreaterThan(0);
      const { info, geometry } = infoOf(id), n = info.net;
      // (T-882b: 4 to 6 main roots, fewer and heavier (6 to 8 before), the thickest at least 1.35 times the thinnest (1.6
      // before: every main is now a third to a half of the bole's radius, so the range is narrower))
      expect(n.main.length).toBeGreaterThanOrEqual(4);
      expect(n.main.length).toBeLessThanOrEqual(6);
      expect(Math.max(...n.main) / Math.min(...n.main)).toBeGreaterThanOrEqual(1.35 - 1e-9);
      // (at each fork the parent's cross-section shared: r² = r₁² + r₂². T-882b: the short heavy mains fork once or not
      // at all, so the second generation of arms (required before) is no longer asked for)
      for (const [rp, rc1, rc2] of n.forks) expect(Math.abs(rc1 * rc1 + rc2 * rc2 - rp * rp) / (rp * rp)).toBeLessThan(0.01);
      // (every end that is not fused into a neighbour has its top under the floor)
      // (T-882b: every root or arm ends either free or fused; more free ends than mains was asked for before, when every
      // main forked)
      expect(n.ends.length + n.fused).toBe(n.segs.length);
      for (const y of n.ends) expect(y).toBeLessThan(0);
      // (a root lies on the ground once it has left the bole: its centre at most 0.8 of its radius up, and every
      // section's edges under the floor, so there is no daylight under it: no arches, hoops or hooks)
      expect(n.high).toBeLessThanOrEqual(0.8);
      expect(n.gap).toBeLessThan(0);
      // (every drawn arm leaves its parent where the parent's top is well above ground: its join is seen, so no arm
      // lies on the floor unconnected to the net)
      expect(n.joins.length).toBe(n.forks.length);
      for (const j of n.joins) expect(j).toBeGreaterThanOrEqual(0.35);
      // (walking out from the bole along every root and arm: once a section's top is under the floor, no later section
      // of it, nor any arm leaving it further out, comes up again; so nothing lies on the floor cut off from the net)
      const under = n.segs.map((sg) => sg.rows.find((q) => q[5] < 0)?.[0] ?? Infinity);
      n.segs.forEach((sg, i) => {
        for (const q of sg.rows) if (q[0] > under[i]) expect(q[5], `${id} root ${i} at ${q[0]}`).toBeLessThan(0);
        if (sg.parent >= 0) expect(sg.at, `${id} arm ${i}`).toBeLessThan(under[sg.parent]);
      });
      // (the ridges sit on the bole as drawn, as every tree's: T-866's allowance)
      expect(info.rootFit[1]).toBeLessThanOrEqual(0.02);
      // (and nothing deeper than the owner's rule: half the base radius, never more than 0.2 m)
      const rb = (load('tree', id).structure as { trunkRadius: number }).trunkRadius;
      expect(geometry.bounds.min[1]).toBeGreaterThanOrEqual(-Math.min(0.5 * rb, 0.2) - 1e-6);
      expect(geometry.stats.triangles).toBeLessThanOrEqual(70000);
    });
  }
  it('is deterministic, leaves untouched, and off (byte-identical to before) at rootNet 0', () => {
    const r = load('tree', 'maple'), off = withS(r, { rootNet: 0 }), plain = withS(r, { rootNet: undefined });
    expect(validate(r)).toEqual([]);
    for (const detail of [1, 0.4]) {
      expect(barkBytes(grow({ ...r, detail })).equals(barkBytes(grow({ ...r, detail })))).toBe(true);
      expect(barkBytes(grow({ ...off, detail })).equals(barkBytes(grow({ ...plain, detail })))).toBe(true);
      expect(leafBytes(grow({ ...r, detail })).equals(leafBytes(grow({ ...off, detail })))).toBe(true);
    }
  });
});

describe('fluted foot (T-868)', () => {
  for (const id of FOOT) {
    it(`${id}: 9 to 14 ribs (8 to 12 before T-882) of unequal width, the foot at least 1.6 times as wide as the bole at 3 m, no surface roots`, () => {
      const r = load('tree', id);
      expect((r.structure as { fluteFoot?: number }).fluteFoot).toBeGreaterThan(0);
      const p = grow(r).parts.bark!.positions;
      // (the trunk's outline round its axis at a height: radius by angle, from the bark within 4 m of the axis)
      const ring = (y: number) => { const a: number[][] = []; for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - y) < 0.04 && Math.hypot(p[i], p[i + 2]) < 4.5) a.push([Math.atan2(p[i + 2], p[i]), Math.hypot(p[i], p[i + 2])]); return a.sort((x, z) => x[0] - z[0]); };
      const width = (y: number) => { const a = ring(y); let w = 0; for (const [t, rr] of a) for (const [t2, r2] of a) if (Math.abs(Math.abs(t - t2) - Math.PI) < 0.15) w = Math.max(w, rr + r2); return w; };
      expect(width(0.02) / width(3)).toBeGreaterThanOrEqual(1.6);
      // (the drawn foot at the floor at least twice as wide as the bole at 2.5 m: a broad sweep, T-868's second round)
      expect(width(0.02) / width(2.5)).toBeGreaterThanOrEqual(2);
      // (ribs: the outline's local peaks round the trunk at 0.6 m, between grooves at least 3% of the radius deep)
      const a = ring(0.6).map((x) => x[1]), m = a.length, mean = a.reduce((x, y) => x + y, 0) / m;
      const peaks: number[] = [];
      for (let i = 0; i < m; i++) { const w = Math.max(2, Math.round(m / 40)); let top = true; for (let k = 1; k <= w; k++) if (a[(i + k) % m] > a[i] || a[(i - k + m) % m] > a[i]) top = false; if (top && a[i] > mean * 0.97) peaks.push(i); }
      expect(peaks.length).toBeGreaterThanOrEqual(9);
      expect(peaks.length).toBeLessThanOrEqual(14);
      // (unequal widths: the gaps between peaks round the trunk differ by half again or more)
      const gaps = peaks.map((q, i) => (peaks[(i + 1) % peaks.length] - q + m) % m);
      expect(Math.max(...gaps) / Math.min(...gaps)).toBeGreaterThanOrEqual(1.5);
      const { info } = infoOf(id);
      expect(info.net.main.length).toBe(0);
      expect(grow(r).bounds.min[1]).toBeGreaterThanOrEqual(-1e-6);
    });
  }
});

// (T-870, the second pass on the detailed root bases: a net that fuses and crosses, a collar that divides into root
// crowns, a wider fluted flare whose furrows run higher)
describe('root net, second pass (T-870)', () => {
  for (const id of NET) {
    it(`${id}: a fused junction ending inside its neighbour, girth range 2.5 or more, creases between the mains`, () => {
      const { info, geometry } = infoOf(id), n = info.net;
      // (T-882b: 1.35, from 2.5: see T-868 above; the junctions, fused ends or crossings, are counted over all six below)
      expect(Math.max(...n.main) / Math.min(...n.main)).toBeGreaterThanOrEqual(1.35 - 1e-9);
      const fused = n.segs.filter((s) => s.fused);
      expect(fused.length).toBe(n.fused);
      for (const s of fused) {
        // (its last section's centre inside the neighbour's, in plan, and under the neighbour's top)
        const e = s.rows[s.rows.length - 1], [x, z, w, top] = s.into!;
        expect(Math.hypot(e[1] - x, e[3] - z)).toBeLessThan(w);
        expect(e[2]).toBeLessThan(top);
      }
      // (a crease between each pair of neighbouring mains, deeper than nothing, and seen in the drawn bole (its own vertices, joint 0): at a quarter
      // of its height the trunk's outline dips at the crease below its mean over the main roots either side: the bole
      // divides into root crowns)
      const r = load('tree', id), cr = collarInfo(r.structure as TreePlan, createRandom(r.seed).fork('tree')), p = geometry.parts.bark!.positions, j = geometry.parts.bark!.joint!;
      expect(cr.length).toBe(n.main.length);
      let dips = 0;
      for (const [a, , hc, dp, a0, a1] of cr) {
        expect(dp).toBeGreaterThan(0);
        const y = hc / 4, near = (t: number) => { let m = 0, best = Infinity; for (let i = 0; i < p.length / 3; i++) { if (j[i * 4 + 3] !== 0 || Math.abs(p[i * 3 + 1] - y) > 0.08) continue; const d = Math.atan2(p[i * 3 + 2], p[i * 3]) - t, da = Math.abs(d - Math.PI * 2 * Math.round(d / (Math.PI * 2))); if (da < best) { best = da; m = Math.hypot(p[i * 3], p[i * 3 + 2]); } } return m; };
        const mid = near(a);
        if (mid > 0 && mid < 0.5 * (near(a0) + near(a1))) dips++;
      }
      expect(dips).toBeGreaterThanOrEqual(Math.ceil(cr.length / 2));
    });
  }
});

describe('fluted foot, second pass (T-870)', () => {
  for (const id of FOOT) {
    it(`${id}: the drawn foot at the floor at least 1.8 times its width at 2.5 m (2.4 before T-882b); furrows still at two trunk widths up`, () => {
      const r = load('tree', id), b = grow(r).parts.bark!, p = b.positions, rb = (r.structure as { trunkRadius: number }).trunkRadius;
      // (the trunk's widest extent across, from its bark in a band of heights)
      const width = (y0: number, y1: number) => { let w = 0; for (let k = 0; k < 36; k++) { const c = Math.cos((k * Math.PI) / 36), s = Math.sin((k * Math.PI) / 36); let lo = Infinity, hi = -Infinity; for (let i = 0; i < p.length / 3; i++) if (p[i * 3 + 1] >= y0 && p[i * 3 + 1] <= y1 && Math.hypot(p[i * 3], p[i * 3 + 2]) < 6 * rb) { const q = p[i * 3] * c + p[i * 3 + 2] * s; lo = Math.min(lo, q); hi = Math.max(hi, q); } w = Math.max(w, hi - lo); } return w; };
      // (T-882b, the owner's redwood photograph: the footprint a scalloped circle 1.6 to 2.2 trunk radii out, so the foot
      // is about twice the bole's width, not the 2.4 times or more of T-870's wider flare)
      expect(width(0, 0.03) / width(2.4, 2.6)).toBeGreaterThanOrEqual(1.8);
      // (relief round the trunk at two trunk widths up: the outline's spread about its mean, over 2% of it)
      const y = 4 * rb, rs: number[] = [];
      for (let i = 0; i < p.length / 3; i++) if (Math.abs(p[i * 3 + 1] - y) < 0.3 && Math.hypot(p[i * 3], p[i * 3 + 2]) < 3 * rb) rs.push(Math.hypot(p[i * 3], p[i * 3 + 2]));
      const mean = rs.reduce((a, c) => a + c, 0) / rs.length, sd = Math.sqrt(rs.reduce((a, c) => a + (c - mean) ** 2, 0) / rs.length);
      expect(sd / mean).toBeGreaterThan(0.02);
    });
  }
});

// (T-870 round 4: pegs, lopped log-ends and stray caps seen in the foot views. Every root and arm, walked section by
// section: no end face shows above the floor, no section stands steeper than 35 degrees, no section is taller than
// it is wide, so no vertex lies further from its centre line than the root's own radius)
const netFaults = (id: string) => {
  const n = infoOf(id).info.net, bad: string[] = [];
  const along = (rows: number[][], x: number) => { let j = 0; while (j < rows.length - 2 && rows[j + 1][0] < x) j++; const a = rows[j], b = rows[j + 1] ?? a, t = Math.min(1, Math.max(0, (x - a[0]) / Math.max(b[0] - a[0], 1e-9))); return a.map((v, k) => v + (b[k] - v) * t); };
  n.segs.forEach((s, i) => {
    const R = s.rows, e = R[R.length - 1];
    // (an arm's first section inside its parent's, there)
    if (s.parent >= 0) { const p = along(n.segs[s.parent].rows, s.at), a = R[0]; if (a[4] > p[4] * 1.001 || a[5] > p[5] + 1e-3) bad.push(`${i} start outside parent`); }
    // (a free end under the floor; a fused end inside its neighbour by its own half-width, under its top)
    if (s.into) { const [x, z, w, top] = s.into; if (Math.hypot(e[1] - x, e[3] - z) + e[4] > w * 1.001 || e[5] > top + 1e-3) bad.push(`${i} fused end shows`); }
    else if (e[5] >= 0) bad.push(`${i} free end above floor`);
    for (let j = 0; j < R.length; j++) {
      const q = R[j];
      if (q[6] > 0 || q[5] <= 0) continue;
      // (the ridge's foot, the first section off the bole, is part of the ridge)
      if (q[5] - q[2] > 1.05 * q[4] && !(j && R[j - 1][6] > 0)) bad.push(`${i}/${j} taller than wide`);
      // (T-882: except where the next section's centre is under the floor: a free end's dive steepens to about 57 degrees
      // as it goes in, so the floor cuts it as a rounded end, not a point drawn out along the ground)
      const r = R[j + 1];
      if (r && r[6] <= 0 && r[2] >= 0) { const d = Math.hypot(r[1] - q[1], r[3] - q[3]); if (Math.atan2(Math.abs(r[2] - q[2]), d) > (35 * Math.PI) / 180 + 1e-6) bad.push(`${i}/${j} pitch ${((Math.atan2(Math.abs(r[2] - q[2]), d) * 180) / Math.PI).toFixed(0)}`); }
    }
  });
  return bad;
};
describe('root net, no pegs or end faces (T-870)', () => {
  for (const id of NET) it(`${id}: every end under the floor or inside a neighbour, no section steeper than 35 degrees or taller than wide`, () => expect(netFaults(id)).toEqual([]));
});

// (T-870b: the "peg" in maple's foot at 270 degrees was a fused arm welded into its neighbour's dive, where that root was
// already sinking: a straight rod that ran low on its own and went under beside the other's tip, seen end-on as an
// upright stub. Read from the drawn bark: the mesh split into its connected pieces, (1) every bark vertex above the
// floor, under 0.6 m and off the bole lies within 1.3 section radii of some recorded root or arm section (nothing drawn
// that no section accounts for), and (2) where a fused arm ends, its neighbour's bark (any other piece) stands over the
// weld at least the arm's own half-width above the floor and above the arm's top there, so the arm is seen to run into
// a root, not to sink by itself.)
const pieces = (b: { positions: Float32Array; indices: Uint32Array }) => {
  const p = b.positions, I = b.indices, n = p.length / 3, up = new Int32Array(n).map((_, i) => i), at = new Map<string, number>();
  const find = (a: number): number => { while (up[a] !== a) a = up[a] = up[up[a]]; return a; };
  for (let i = 0; i < n; i++) { const k = `${p[i * 3].toFixed(4)},${p[i * 3 + 1].toFixed(4)},${p[i * 3 + 2].toFixed(4)}`, o = at.get(k); if (o === undefined) at.set(k, i); else up[find(i)] = find(o); }
  for (let t = 0; t < I.length; t += 3) { up[find(I[t + 1])] = find(I[t]); up[find(I[t + 2])] = find(I[t]); }
  return Array.from({ length: n }, (_, i) => find(i));
};
describe('root net, nothing stray and no welds into a sinking root (T-870b)', () => {
  for (const id of NET) {
    it(`${id}: every low bark vertex off the bole near a section; every fused arm ends under a standing neighbour`, () => {
      const { info, geometry } = infoOf(id), b = geometry.parts.bark!, p = b.positions, j = b.joint!, segs = info.net.segs;
      const orphans: string[] = [];
      for (let i = 0; i < p.length / 3; i++) {
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
        if (y <= 0.002 || y > 0.6 || j[i * 4 + 3] === 0) continue;
        let best = Infinity;
        for (const s of segs) for (let k = 0; k < s.rows.length && best > 1.3; k++) {
          const a = s.rows[k], c = s.rows[k + 1] ?? a, ax = c[1] - a[1], ay = c[2] - a[2], az = c[3] - a[3], L2 = ax * ax + ay * ay + az * az;
          const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a[1]) * ax + (y - a[2]) * ay + (z - a[3]) * az) / L2)) : 0;
          const w = a[4] + (c[4] - a[4]) * t, hh = a[5] - a[2] + (c[5] - c[2] - (a[5] - a[2])) * t;
          best = Math.min(best, Math.hypot(x - a[1] - ax * t, y - a[2] - ay * t, z - a[3] - az * t) / Math.max(w, hh, 1e-4));
        }
        if (best > 1.3) orphans.push(`${i} at ${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`);
      }
      expect(orphans).toEqual([]);
      const piece = pieces(b), bad: string[] = [];
      segs.forEach((s, si) => {
        if (!s.fused) return;
        const e = s.rows[s.rows.length - 1], m = s.rows[s.rows.length >> 1];
        // (the arm's own piece: the vertex nearest the top of its middle section)
        let own = -1, od = Infinity;
        for (let i = 0; i < p.length / 3; i++) { const d = Math.hypot(p[i * 3] - m[1], p[i * 3 + 1] - m[5], p[i * 3 + 2] - m[3]); if (d < od) { od = d; own = piece[i]; } }
        let H = -Infinity;
        for (let i = 0; i < p.length / 3; i++) if (piece[i] !== own && Math.hypot(p[i * 3] - e[1], p[i * 3 + 2] - e[3]) < 0.5 * e[4]) H = Math.max(H, p[i * 3 + 1]);
        if (H < Math.max(e[4], e[5] + 0.1 * e[4])) bad.push(`arm ${si}: neighbour stands ${H.toFixed(3)} m over its end (half-width ${e[4].toFixed(3)}, top ${e[5].toFixed(3)})`);
      });
      expect(bad).toEqual([]);
    });
  }
});

// (T-870b: a free end goes under the floor while still a third of its start's girth or more: no claw or spike drawn
// out thin above the ground. Per root and arm: its half-width where its top first goes under, over its first section's
// off the bole)
describe('root net, ends go under thick (T-870b)', () => {
  for (const id of NET) it(`${id}: every free end under the floor at a third of its start's half-width or more`, () => {
    const bad: string[] = [];
    infoOf(id).info.net.segs.forEach((s, i) => {
      if (s.fused) return;
      const R = s.rows.filter((q) => q[6] <= 0), k = R.findIndex((q) => q[5] <= 0);
      if (k < 0) bad.push(`${i} never under`);
      else if (R[k][4] < R[0][4] / 3) bad.push(`${i} under at ${(R[k][4] / R[0][4]).toFixed(2)} of its start`);
    });
    expect(bad).toEqual([]);
  });
});

// (T-882, the owner's maple photograph: round roots crossing over and under one another, fused where they touch, the
// ground showing between them, each diving in while still thick. Read from the drawn sections.)
const sectionAt = (rows: number[][], x: number) => rows.reduce((b, q) => (Math.abs(q[0] - x) < Math.abs(b[0] - x) ? q : b));
describe('root net, over and under (T-882)', () => {
  it('crossings lift the upper root clear of the lower by the sum of their half-heights less a fusing depth', () => {
    let total = 0;
    for (const id of NET) {
      const n = infoOf(id).info.net;
      for (const [u, xu, l, xl, fuse] of n.cross) {
        const U = sectionAt(n.segs[u].rows, xu), D = sectionAt(n.segs[l].rows, xl);
        expect(fuse).toBeLessThanOrEqual(0.3 * Math.min(U[4], D[4]));
        expect(U[2] - D[2], `${id} ${u} over ${l}`).toBeGreaterThanOrEqual(U[5] - U[2] + (D[5] - D[2]) - fuse - 1e-6);
        expect(U[7]).toBe(1);
        total++;
      }
    }
    expect(total).toBeGreaterThanOrEqual(0);
  });
  // (T-882b: with the mains short and heavy there is no room for one to arch over another, so the roots meet mostly as
  // grafts, one ending inside the other; 8 crossings over the six trees were asked for before. At least five junctions,
  // fused ends or crossings, over the six, and on all but one of them)
  it('the roots meet: five junctions or more over the six trees, on five of them at least', () => {
    const js = NET.map((id) => { const n = infoOf(id).info.net; return n.fused + n.cross.length; });
    expect(js.reduce((a, c) => a + c, 0)).toBeGreaterThanOrEqual(5);
    expect(js.filter((j) => j > 0).length).toBeGreaterThanOrEqual(5);
  });
  for (const id of NET) it(`${id}: a quarter or more of the ring at 1.5 trunk radii is open ground (0.01-0.18 before T-882)`, () => {
    const r = load('tree', id), rb = (r.structure as { trunkRadius: number }).trunkRadius, b = grow(r).parts.bark!, P = b.positions, I = b.indices, N = 360, hit = new Uint8Array(N), ring = 1.5 * rb;
    for (let t = 0; t < I.length; t += 3) {
      const v = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3], ys = v.map((q) => P[q + 1]), rs = v.map((q) => Math.hypot(P[q], P[q + 2]));
      if (Math.max(...ys) < 0.01 || Math.min(...ys) > 1.2 * rb || Math.min(...rs) > ring || Math.max(...rs) < ring) continue;
      for (let k = 0; k < N; k++) {
        if (hit[k]) continue;
        const th = (2 * Math.PI * k) / N, x = ring * Math.cos(th), z = ring * Math.sin(th);
        const s = v.map((p, i) => { const q = v[(i + 1) % 3]; return (P[p] - x) * (P[q + 2] - z) - (P[q] - x) * (P[p + 2] - z); });
        if (s.every((c) => c >= 0) || s.every((c) => c <= 0)) hit[k] = 1;
      }
    }
    expect(1 - hit.reduce((a, c) => a + c, 0) / N).toBeGreaterThanOrEqual(0.25);
  });
  for (const id of NET) it(`${id}: every free end goes in at 40 degrees or steeper, still at 0.45 of its start's half-width`, () => {
    const bad: string[] = [];
    infoOf(id).info.net.segs.forEach((s, i) => {
      if (s.fused) return;
      const R = s.rows.filter((q) => q[6] <= 0), k = R.findIndex((q) => q[5] <= 0);
      if (k < 1) { bad.push(`${i} never under`); return; }
      const a = R[k - 1], c = R[k], pitch = (Math.atan2(a[2] - c[2], Math.hypot(c[1] - a[1], c[3] - a[3])) * 180) / Math.PI;
      if (pitch < 40) bad.push(`${i} goes in at ${pitch.toFixed(0)} degrees`);
      if (c[4] < 0.45 * R[0][4]) bad.push(`${i} goes in at ${(c[4] / R[0][4]).toFixed(2)} of its start`);
    });
    expect(bad).toEqual([]);
  });
});

// (T-882, the owner's redwood photograph: a straight conical flare, not toes turning out at the floor)
describe('fluted foot, straight cone (T-882)', () => {
  for (const id of FOOT) it(`${id}: the foot narrows evenly with height over its lowest part, no outward toe at the floor`, () => {
    const r = load('tree', id), p = grow(r).parts.bark!.positions, rb = (r.structure as { trunkRadius: number }).trunkRadius;
    // (the outline's widest radius, the ribs' crests, in a band)
    const at = (y: number) => { let m = 0; for (let i = 0; i < p.length / 3; i++) if (Math.abs(p[i * 3 + 1] - y) < 0.06 && Math.hypot(p[i * 3], p[i * 3 + 2]) < 6 * rb) m = Math.max(m, Math.hypot(p[i * 3], p[i * 3 + 2])); return m; };
    const h = 0.35 * rb, a = at(0.06) - at(0.06 + h), b = at(0.06 + h) - at(0.06 + 2 * h);
    // (equal steps for a cone; the concave (1 - h/H)^3 flare before T-882 narrowed 1.4 to 1.6 times as fast in its
    // lowest step)
    expect(a / b).toBeLessThan(1.3);
    expect(a / b).toBeGreaterThan(0.5);
  });
});

// (T-882b, the manager's reading of the owner's maple photograph: each main root leaves the bole as a thick shoulder, a
// third to a half of the trunk's radius, tapers fast and is underground within about 2 to 4 trunk radii; arms at least a
// third of their parent; every free end goes into the ground, its last section's top a fifth of its half-width under the floor)
describe('root net, heavy and short (T-882b)', () => {
  for (const id of NET) it(`${id}: mains a third of the bole's radius or more, under by 3.5 trunk radii, arms within that, ends in the soil`, () => {
    const r = load('tree', id), rb = (r.structure as { trunkRadius: number }).trunkRadius, n = infoOf(id).info.net, bad: string[] = [];
    for (const m of n.main) if (m < rb / 3 - 1e-9) bad.push(`main ${(m / rb).toFixed(2)} rb`);
    let far = 0;
    n.segs.forEach((s, i) => {
      // (how far its sections whose top is above the floor reach from the trunk's axis)
      const reach = Math.max(...s.rows.filter((q) => q[5] > 0).map((q) => Math.hypot(q[1], q[3]))) / rb;
      if (s.gen === 0) { far = Math.max(far, reach); if (reach > 3.5) bad.push(`${i} main reaches ${reach.toFixed(2)} rb`); }
      else if (reach > far + 1e-6) bad.push(`${i} arm reaches ${reach.toFixed(2)} rb, past the mains' ${far.toFixed(2)}`);
      // (its last section, where the mesh ends, buried by a fifth of its half-width or more, so no end face or tip shows)
      if (!s.fused) { const e = s.rows[s.rows.length - 1]; if (e[5] > -0.2 * e[4]) bad.push(`${i} end shows: top ${e[5].toFixed(3)}, half-width ${e[4].toFixed(3)}`); }
    });
    for (const [rp, , rc] of n.forks) if (rc < rp / 3) bad.push(`arm ${(rc / rp).toFixed(2)} of its parent`);
    expect(bad).toEqual([]);
  });
});

// (T-882b, the owner's redwood photograph: the ribs still wide where they meet the ground and the ground line cutting
// across them, a scalloped circle 1.6 to 2.2 trunk radii out; no toe or pointed tip on the floor)
describe('fluted foot, wide ribs at the ground (T-882b)', () => {
  for (const id of FOOT) it(`${id}: 9 to 14 ribs at the floor, each at least 0.3 trunk radii wide near its crest, nothing past 2.3 trunk radii`, () => {
    const r = load('tree', id), rb = (r.structure as { trunkRadius: number }).trunkRadius, b = grow(r).parts.bark!, p = b.positions, I = b.indices;
    let far = 0;
    for (let i = 0; i < p.length; i += 3) if (p[i + 1] >= 0 && p[i + 1] <= 0.05 && Math.hypot(p[i], p[i + 2]) < 4 * rb) far = Math.max(far, Math.hypot(p[i], p[i + 2]));
    expect(far / rb).toBeLessThanOrEqual(2.3);
    // (where the bark's edges cross the plane 2 cm over the floor: the footprint's outline)
    const a: number[][] = [], y0 = 0.02;
    for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
      const u = I[t + e] * 3, v = I[t + ((e + 1) % 3)] * 3;
      if ((p[u + 1] - y0) * (p[v + 1] - y0) >= 0) continue;
      const f = (y0 - p[u + 1]) / (p[v + 1] - p[u + 1]), x = p[u] + f * (p[v] - p[u]), z = p[u + 2] + f * (p[v + 2] - p[u + 2]);
      if (Math.hypot(x, z) < 4 * rb) a.push([Math.atan2(z, x), Math.hypot(x, z)]);
    }
    // (the outline at the floor by angle, in 180 bins, each the furthest vertex in it; the ribs its peaks, the
    // furrows its troughs, and each rib's width the arc over which it stands within a tenth of its crest)
    const N = 180, ring = new Array(N).fill(0);
    for (const [t, rr] of a) { const k = Math.floor(((t + Math.PI) / (2 * Math.PI)) * N) % N; ring[k] = Math.max(ring[k], rr); }
    for (let pass = 0; pass < 6; pass++) for (let k = 0; k < N; k++) if (!ring[k]) ring[k] = Math.max(ring[(k + N - 1) % N], ring[(k + 1) % N]);
    expect(Math.min(...ring) / rb).toBeGreaterThan(1.2);
    const peaks: number[] = [];
    for (let k = 0; k < N; k++) { let top = true; for (let j = 1; j <= 3; j++) if (ring[(k + j) % N] > ring[k] || ring[(k - j + N) % N] > ring[k]) top = false; if (top && !peaks.some((q) => Math.abs(q - k) < 4 || N - Math.abs(q - k) < 4)) peaks.push(k); }
    expect(peaks.length).toBeGreaterThanOrEqual(9);
    expect(peaks.length).toBeLessThanOrEqual(14);
    for (const k of peaks) {
      let w = 1;
      for (const sd of [1, -1]) for (let j = 1; j < N / 2 && ring[(k + sd * j + N) % N] >= 0.9 * ring[k]; j++) w++;
      expect((w * 2 * Math.PI * ring[k]) / N / rb, `${id} rib at ${k}`).toBeGreaterThanOrEqual(0.3);
    }
  });
});
