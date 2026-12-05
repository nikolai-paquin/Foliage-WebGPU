// Logs and stumps: a fallen trunk lying on the ground, a stump with its root flare, or a pile of sawn logs.
//
// The body is the tree's own kind of tube (rings of vertices round a centre line carried by a rotation-minimising
// frame, u 0..1 round and v in metres along, so the bark shader and the scanned bark packs read it as a trunk), with
// a seeded lumpiness. Its ends are sawn (a flat face, slightly askew, with growth rings and radial checks drawn in the
// shader from the face's polar uv) or broken (the bark torn unevenly and pale splinters standing out of it). Bare
// wood, end grain, a hollow's dark inside and moss go in a second mesh (the `petals` part, shaded by @foliage/three's
// solid material), its tint saying which: 0 end grain, 0.1 a break's torn wood, 0.2 bare wood, 0.3 the hollow, 0.4 moss.
import { MeshBuilder, assemble, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { LogStructure } from './recipe';
import { add, atlasCell, atlasDiamond, cross, dot, lerp, norm, perpendicular, rotate, scale, smooth, sub, tube, UP, type V, type Wind } from './kit';
import { waves } from './attach';
import { bracketShelf, bracketsOn } from './fungus';
import { growDriftwood } from './driftwood';

const STILL: Wind = [0, 0, 0, 0];
const lerp3 = (a: V, b: V, t: number): V => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const GRAIN = 0, TORN = 0.1, BARE = 0.2, HOLLOW = 0.3, MOSS = 0.4;
type End = 'sawn' | 'broken' | 'none';

interface Body {
  pts: V[];
  /** Radius at ring i, angle a (radians). */
  rad: (i: number, a: number) => number;
  ends: [End, End];
  hollow: number; peel: number; moss: number; sides: number;
  /** Slivers making up each broken end. */
  splinters: number;
  /** How rotted a break is, 0..1: shorter, blunter, softer stubs instead of fresh slivers. */
  rot: number;
}

/** A trunk's body: bark tube, its two ends, its hollow, bare patches and moss shell. */
function body(bark: MeshBuilder, wood: MeshBuilder, o: Body, rng: Random) {
  const { pts, rad, sides } = o, n = pts.length, noise = waves(rng.fork('peel'), 6, 2);
  const tan = pts.map((_, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  const ref: V[] = [], bin: V[] = [], arc: number[] = [];
  let r0 = perpendicular(tan[0]);
  // (the frame's zero angle turned to face up where it can, so "upper side" is the same round every ring)
  if (Math.abs(tan[0][1]) < 0.9) r0 = norm(sub(UP, scale(tan[0], dot(UP, tan[0]))));
  for (let i = 0; i < n; i++) {
    if (i) r0 = norm(sub(r0, scale(tan[i], dot(r0, tan[i]))), perpendicular(tan[i]));
    ref.push(r0); bin.push(cross(tan[i], r0));
    arc.push(i ? arc[i - 1] + Math.hypot(...sub(pts[i], pts[i - 1])) : 0);
  }
  const ang = (j: number) => (j / sides) * Math.PI * 2;
  const out = (i: number, a: number) => add(scale(ref[i], Math.cos(a)), bin[i], Math.sin(a));
  // (each end's shift along the trunk by angle: a sawn face's slight slant, a break's torn bark)
  const endRng = [rng.fork('endA'), rng.fork('endB')];
  const slant = endRng.map((r) => [r.range(-0.18, 0.18), r.float() * 6.283]);
  const tear = endRng.map((r) => Array.from({ length: sides + 1 }, () => r.range(0, 0.45)));
  tear.forEach((t) => (t[sides] = t[0]));
  // (a rotted break's wall: its height round the rim in trunk radii, which the bark's torn edge, the hollow's lip, the
  // moss and the crumbled top all follow. Low waves (crumbled low sections and high shoulders), a few sharp V notches
  // where wedges fell away, and a jagged edge vertex to vertex; it may dip a little below the end ring. Only for
  // rotted ends, from their own fork, so a fresh break keeps its bytes)
  for (const e of [0, 1] as const) {
    if (!(o.rot > 0 && o.ends[e] === 'broken')) continue;
    const r = rng.fork(`rim${e}`), p = [0, 1, 2].map(() => r.float() * 6.283), amp = [r.range(0.12, 0.22), r.range(0.06, 0.14), r.range(0.03, 0.08)];
    const notch = Array.from({ length: r.int(2, 4) }, () => [r.float() * 6.283, r.range(0.25, 0.45), r.range(0.35, 0.7)]);
    for (let j = 0; j < sides; j++) {
      const a = ang(j);
      let w = 0.25 + amp[0] * Math.sin(a + p[0]) + amp[1] * Math.sin(2 * a + p[1]) + amp[2] * Math.sin(3 * a + p[2]) + r.range(-0.05, 0.05);
      for (const [c, wd, d] of notch) w -= d * Math.max(0, 1 - Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))) / wd);
      tear[e][j] = o.rot * Math.max(-0.2, w);
    }
    tear[e][sides] = tear[e][0];
  }
  const endSign = [-1, 1];
  const shift = (e: 0 | 1, j: number, f: number) => {
    const i = e ? n - 1 : 0, R = rad(i, ang(j));
    return o.ends[e] === 'sawn' ? slant[e][0] * R * f * Math.cos(ang(j) - slant[e][1]) : o.ends[e] === 'broken' ? tear[e][j] * R : 0;
  };
  const at = (i: number, j: number, f: number, s = 0): V => add(add(pts[i], out(i, ang(j)), rad(i, ang(j)) * f), tan[i], s);
  const ringShift = (i: number, j: number) => (i === 0 ? -shift(0, j, 1) : i === n - 1 ? shift(1, j, 1) : 0);
  const occ = (p: V) => lerp(0.5, 1, smooth(-0.02, 0.35, p[1]));
  // A grid of rings (rows i, columns j round), into a builder, kept where `keep` says; returns the vertex index.
  const grid = (b: MeshBuilder, f: number, inward: boolean, tint: number | null, keep: (i: number, j: number) => boolean, dim?: (i: number, j: number) => number) => {
    const start = b.vertexCount;
    for (let i = 0; i < n; i++) for (let j = 0; j <= sides; j++) {
      const p = at(i, j, f, ringShift(i, j)), nn = out(i, ang(j)), s = inward ? -1 : 1;
      const v = b.vertex(p[0], p[1], p[2], nn[0] * s, nn[1] * s, nn[2] * s, j / sides, arc[i], ...STILL);
      b.setOcclusion(v, occ(p) * (inward ? 0.65 : 1) * (dim ? dim(i, j) : 1));
      if (tint !== null) b.setTint(v, tint);
    }
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
      if (!keep(i, j)) continue;
      const a = start + i * (sides + 1) + j, c = a + sides + 1, nn = b.normalOf(a);
      b.triangleFacing(a, a + 1, c, nn);
      b.triangleFacing(a + 1, c + 1, c, nn);
    }
  };
  // Bare patches: a smooth field over the bark (above 0 bare), the bark's quads dropped only where it is bare at every
  // corner, and a wood shell just proud of the bark over the patch and a margin round it, carrying the field at each
  // corner in its tint (BARE ± 0.045 for ± 0.3). The shader adds a ragged noise stretched along the grain to the
  // interpolated field and discards the shell where it says bark, so the outline is torn per pixel rather than
  // following the quads; just outside it a narrow band of torn bark edge, just inside a shadow under that lip.
  const F = (i: number, j: number) => { const p = at(i, j, 1), R = rad(i, 0) * 2.5; return o.peel > 0 ? noise(p[0] / R, p[1] / R, p[2] / R) - 1 + 1.5 * o.peel : -1; };
  const quad = (i: number, j: number, t: (x: number) => boolean) => [F(i, j), F(i + 1, j), F(i, j + 1), F(i + 1, j + 1)].map(t);
  grid(bark, 1, false, null, (i, j) => !quad(i, j, (x) => x > 0.12).every(Boolean));
  if (o.peel > 0) {
    const s0 = wood.vertexCount;
    grid(wood, 1.004, false, BARE, (i, j) => quad(i, j, (x) => x > -0.12).some(Boolean));
    for (let i = 0; i < n; i++) for (let j = 0; j <= sides; j++) wood.setTint(s0 + i * (sides + 1) + j, BARE + 0.045 * Math.max(-1, Math.min(1, F(i, j) / 0.3)));
  }
  if (o.hollow > 0) grid(wood, o.hollow, true, HOLLOW, () => true);
  // Moss: a shell a little proud of the bark over its upper side; the shader cuts it into patches.
  if (o.moss > 0) grid(wood, 1.03, false, MOSS, (i, j) => out(i, ang(j + 0.5))[1] > -0.25);
  // The ends.
  for (const e of [0, 1] as const) {
    const i = e ? n - 1 : 0, sgn = endSign[e], kind = o.ends[e];
    if (kind === 'none') continue;
    const face = scale(tan[i], sgn), r = endRng[e];
    if (kind === 'broken') { broken(i, sgn, face, r, tear[e]); continue; }
    // Rings of the end face from the rim (f 1) in to the hollow (or the pith), each its own row of vertices.
    const fs = o.sides > 12 ? [1, 0.75, 0.5, 0.25, 0] : [1, 0.5, 0];
    const h = o.hollow, start = wood.vertexCount;
    fs.forEach((f0) => {
      const f = lerp(h, 1, f0);
      for (let j = 0; j <= sides; j++) {
        const p = at(i, j, f, sgn * shift(e, j, f));
        // (a sawn face's uv is a flat coordinate across it, f·(cos, sin) of the angle, the rim at length 1 whatever the
        // outline's wobble: linear across each triangle, so the shader takes the radius and angle per pixel and the
        // growth rings come out round instead of following the fan's polygon, and follow the outline near the rim)
        const v = wood.vertex(p[0], p[1], p[2], face[0], face[1], face[2], f * Math.cos(ang(j)), f * Math.sin(ang(j)), ...STILL);
        wood.setOcclusion(v, occ(p));
        wood.setTint(v, GRAIN);
      }
    });
    rows(start, fs.length, face);
  }
  // A row-by-row strip of quads between rings of sides+1 vertices from `start`; the last ring of a solid end one point.
  function rows(start: number, m: number, face: V) {
    for (let k = 0; k < m - 1; k++) for (let j = 0; j < sides; j++) {
      const a = start + k * (sides + 1) + j, c = a + sides + 1;
      wood.triangleFacing(a, a + 1, c, face);
      if (!(o.hollow === 0 && k === m - 2)) wood.triangleFacing(a + 1, c + 1, c, face);
    }
  }
  // A snapped end, after the failure of wood in bending as Mattheck and Kubler describe it ("Wood: The Internal
  // Optimization of Trees", 1995) and Hoadley's notes on fracture along the grain ("Understanding Wood", 2000): the
  // fibres pull apart in bundles, so the fracture surface is itself a brush of long slivers standing along the grain,
  // packed side by side at very different heights, longest by the rim on the hinge side (the last fibres to give),
  // with deep gaps where bundles pulled out. The cross-section is cut into jittered cells (a stratified sampling of the
  // disc after Cook, "Stochastic Sampling in Computer Graphics", 1986), and each cell stands as one sliver: its height
  // from a coarse field (sectors torn at different heights, the hinge) times its bundle's and its own factor, a few very
  // long; tapering to a thin chisel tip, often split into two points at different heights and offset across, twisted a
  // little about its axis and leaning outward. Six triangles each, fourteen vertices: uv is (across the sliver in
  // trunk turns from a random offset, height up it as a fraction of the sliver's), tint TORN ± 0.04 a per-sliver tone.
  // A rotted break (o.rot, from the hollow or the moss) is instead a crumbled end after Schwarze ("Fungal Strategies of
  // Wood Decay in Trees", 2000) and Hoadley: softened wood that has slumped and fallen away in pieces, so its wall stands
  // at very different heights round the rim (the `wall` profile above: low crumbled sections, V notches, shoulders),
  // its top a lumpy, pitted surface, with a few tapered remnant fins of the harder outer wood standing out of it.
  function broken(i: number, sgn: number, face: V, r: Random, wall: number[]) {
    const h = o.hollow, R = rad(i, 0), rt = o.rot, K = r.int(4, 8), ph = r.float(), hinge = r.float() < 0.7 ? r.float() * 6.283 : -9;
    const sec = Array.from({ length: K }, () => (r.float() < 0.35 ? r.range(0, 0.15) : r.range(0.45, 1)));
    const side = (a: number) => Math.max(0, Math.cos(a - hinge)) ** 3;
    const P = (f: number, a: number, s: number) => add(add(pts[i], out(i, a), rad(i, a) * f), face, s);
    const put = (p: V, n: V, u: number, v: number, oc: number, t: number) => {
      const k = wood.vertex(p[0], p[1], p[2], n[0], n[1], n[2], Math.min(1, Math.max(0, u)), v, ...STILL);
      wood.setOcclusion(k, oc); wood.setTint(k, t);
      return k;
    };
    // One sliver's four faces from its base corners, centre and two tip points (shared by fresh slivers and rotted
    // fins): a normal per corner, so a twisted face shades as twisted, bent toward the axis by `soft`.
    const faces = (base: V[], cb: V, pA: V, pB: V, hA: number, hB: number, oc: number, lit: number, uo: number, tt: number, soft: number) => {
      const T = [[0, 1, pB, pA], [3, 2, pB, pA], [1, 2, pB], [3, 0, pA]] as const;
      T.forEach((fc, q) => {
        const ps = [base[fc[0]], base[fc[1]], ...fc.slice(2)] as V[], m = ps.length, mid = lerp3(ps[0], ps[1], 0.5), e = norm(sub(ps[1], ps[0]));
        const o2 = (nn: V) => (dot(nn, sub(mid, cb)) < 0 ? scale(nn, -1) : nn);
        const nf = o2(norm(cross(sub(ps[1], ps[0]), sub(ps[2], ps[0]))));
        const vs = ps.map((p, k) => put(p, norm(add(o2(norm(cross(sub(ps[(k + 1) % m], p), sub(ps[(k + m - 1) % m], p)), nf)), face, soft)),
          uo + dot(sub(p, cb), e) / (6.2832 * R), k < 2 ? 0 : p === pA ? hA : hB, (k < 2 ? oc * 0.25 : lit) * (q > 1 ? 0.7 : 1), tt));
        wood.triangleFacing(vs[0], vs[1], vs[2], nf);
        if (m > 3) wood.triangleFacing(vs[0], vs[2], vs[3], nf);
      });
    };
    const f0 = wood.vertexCount;
    if (rt > 0) {
      // (the crumbled top: a polar grid from the hollow's lip (or the pith) out to the rim, jittered inside, at the
      // wall's height where it meets the bark and the hollow so there is no gap, lumped and pitted between by noise, a
      // solid end dished where heart rot went deepest; normals by central differences, barely softened, so the key
      // light catches the lumps. uv: u round the trunk 0..1, v metres along it (as the bark); tint TORN + 0.0425 +
      // 0.007 × its radius from the lip, which the shader reads to keep moss to the rim)
      const nz = waves(r.fork('crumble'), 6, 3), nr = Math.max(3, Math.round(sides * (0.1 + 0.15 * rt)));
      const wAt = (a: number) => { const t = ((a / 6.2832) % 1 + 1) % 1 * sides, j = Math.floor(t); return lerp(wall[j], wall[Math.min(sides, j + 1)], t - j); };
      const elev = (f: number, a: number) => {
        const t = Math.min(1, Math.max(0, h > 0 ? (f - h) / (0.985 - h) : f / 0.985)), p = scale(P(f, a, 0), 1 / R);
        const lump = 0.17 * nz(p[0] * 2.2, p[1] * 2.2, p[2] * 2.2) + 0.09 * nz(p[0] * 6 + 9, p[1] * 6, p[2] * 6) + 0.045 * nz(p[0] * 14, p[1] * 14 + 4, p[2] * 14);
        const env = h > 0 ? Math.sin(Math.PI * t) : 1 - smooth(0.8, 1, t);
        return (wAt(a) * (h > 0 ? 1 : lerp(0.35, 1, smooth(0.15, 0.95, t))) - (h > 0 ? 0 : 0.15 * rt * (1 - t) ** 2)) * rad(i, a) + R * rt * lump * env;
      };
      const lo = -0.25 * R * rt, hi = Math.max(...wall) * R + 0.1 * R * rt;
      const ja = Array.from({ length: (nr + 1) * sides }, () => r.range(-0.4, 0.4)), g: V[][] = [], fr: number[][] = [], rf: number[] = [];
      for (let k = 0; k <= nr; k++) {
        g.push([]); fr.push([]);
        const inner = k > 0 && k < nr;
        for (let j = 0; j <= sides; j++) {
          const jj = j % sides, f = lerp(h, 0.985, Math.min(1, Math.max(0, (k + (inner ? ja[k * sides + jj] * 0.6 : 0)) / nr))), a = ang(jj + (inner ? ja[(nr - k) * sides + jj] : 0)), e = elev(f, a);
          g[k].push(P(f, a, e)); fr[k].push(Math.min(1, Math.max(0, (e - lo) / (hi - lo))));
          if (!j) rf.push(k / nr);
        }
      }
      for (let k = 0; k <= nr; k++) for (let j = 0; j <= sides; j++) {
        const jj = j % sides, p = g[k][j];
        let nn = norm(cross(sub(g[Math.min(nr, k + 1)][j], g[Math.max(0, k - 1)][j]), sub(g[k][(jj + 1) % sides], g[k][(jj + sides - 1) % sides])), face);
        if (dot(nn, face) < 0) nn = scale(nn, -1);
        put(p, norm(add(nn, face, 0.1)), j / sides, arc[i] + sgn * dot(sub(p, pts[i]), face), occ(p) * lerp(0.62, 1, fr[k][j]), TORN + 0.0425 + 0.007 * rf[k]);
      }
      for (let k = 0; k < nr; k++) for (let j = 0; j < sides; j++) {
        const a = f0 + k * (sides + 1) + j, c = a + sides + 1;
        wood.triangleFacing(a, a + 1, c, face); wood.triangleFacing(a + 1, c + 1, c, face);
      }
      // (remnant fins: the harder outer wood left standing, mostly by the rim, each a thin plate along the rim tapered
      // to a blunt, eroded ridge (the sliver's faces, its two tip points at different heights), leaning a little out;
      // a quarter of them tall. Set into the crumbled top, measured from it)
      const M = Math.max(3, Math.round(o.splinters * 0.075 * (1.2 - 0.4 * rt)));
      for (let k = 0; k < M; k++) {
        const am = r.float() * 6.2832, fm = lerp(Math.max(h + 0.1, 0.5), 0.94, Math.sqrt(r.float())), wt = R * r.range(0.1, 0.26), wr = R * r.range(0.045, 0.09);
        const da = wt / (2 * fm * R), df = wr / (2 * R);
        const cs = [[fm - df, am - da], [fm - df, am + da], [fm + df, am + da], [fm + df, am - da]];
        const base = cs.map(([f, a]) => P(f, a, elev(f, a) - R * 0.05)), cb = scale(add(add(base[0], base[1]), add(base[2], base[3])), 0.25);
        const H = R * rt * (r.float() < 0.25 ? r.range(0.4, 0.75) : r.range(0.12, 0.32)) + R * 0.05;
        const ax = out(i, am), lean = add(scale(ax, r.range(0, 0.15)), cross(face, ax), r.range(-0.1, 0.1));
        const pin = r.range(0.35, 0.6), split = r.float() < 0.5, tw = r.range(-0.3, 0.3), hA = r.range(0.55, 1), hB = r.range(0.7, 1);
        const across = scale(sub(lerp3(base[0], base[1], 0.5), lerp3(base[3], base[2], 0.5)), split ? r.range(-0.4, 0.4) : 0);
        const tip = (p: V, q: V, hh: number, d: V) => add(add(add(cb, rotate(sub(lerp3(lerp3(p, q, 0.5), cb, pin), cb), face, tw * hh)), add(face, lean), H * hh), d);
        const oc = occ(cb);
        faces(base, cb, tip(base[0], base[3], hA, across), tip(base[1], base[2], hB, [0, 0, 0]), hA, hB, oc, oc * lerp(0.6, 1, Math.min(1, H / (0.45 * R))), r.range(0.05, 0.95), TORN + r.range(-0.04, 0.04), 0.25);
      }
      return;
    }
    // (fresh: a dark floor, an annulus or disc just above the end ring, seen only down the gaps)
    for (const f of h > 0 ? [h, 1] : [1, 0]) for (let j = 0; j <= sides; j++) put(P(f, ang(j), R * 0.01), face, (ang(j) + 7 + f * 0.6) / 20, arc[i] + sgn * R * 0.01, 0.3, HOLLOW);
    rows(f0, 2, face);
    // (cells on a jittered grid turned to a random angle, long along x, every row shifted like brickwork, so no rings
    // or spokes show; a corner's (x, y) in trunk radii turned into its (f, angle))
    const w = Math.sqrt(Math.PI / (o.splinters * (1 - 0.3 * rt))), th = r.float() * 6.2832, wx = w * 1.9, wy = w / 1.9;
    const pol = (x: number, y: number) => [Math.min(0.975, Math.max(h + 0.01, Math.hypot(x, y))), Math.atan2(y, x) + th];
    for (let y = -1; y < 1; y += wy) {
      // (bundles: a few cells along a row share a height, a wider gap before each; some pulled out low)
      let left = 0, bh = 1;
      for (let x = -1 - r.float() * wx; x < 1; x += wx) {
        const first = left-- <= 0;
        if (first) { left = r.int(2, 5); bh = r.float() < 0.2 ? r.range(0.06, 0.2) : 0.2 + 1.5 * r.float() ** 1.4; bh = lerp(bh, 0.6, rt * 0.5); }
        const gx = wx * (first ? r.range(0.15, 0.25) : r.range(0.03, 0.08)) * (1 - 0.85 * rt), gy = wy * r.range(0.04, 0.12) * (1 - 0.85 * rt), j = () => r.range(-0.2, 0.2) * wy * (1 + 1.5 * rt);
        const [fm, am] = pol(x + wx / 2, y + wy / 2), rr = Math.hypot(x + wx / 2, y + wy / 2);
        if (rr > 0.99 || rr < h + w * 0.4 * (1 - rt) || r.float() < 0.06 + rt * (1.1 - 0.45 * fm ** 4)) continue;
        const own = bh * (r.float() < 0.07 ? r.range(2.2, 3.4) : r.range(0.55, 1.2));
        const H = R * (1 - 0.8 * h) * (1 - 0.35 * rt) * (0.04 + (0.1 + 0.6 * sec[Math.floor(((am / 6.2832 + ph + 1) % 1) * K)]) * (0.5 + 0.5 * fm) * own + 0.8 * (1 - 0.7 * rt) * side(am) * fm ** 2 * r.range(0.5, 1.2)) + rt * R * (1 - 0.8 * h) * 0.4;
        // (corners round the cell, ordered so A–B and D–C run along its longer side, the chisel tip's direction)
        const cf = [[x + gx, y + gy], [x + wx - gy, y + gy], [x + wx - gy, y + wy - gy], [x + gx, y + wy - gy]].map(([u, v]) => { const q = pol(u + j(), v + j()); q[1] = am + Math.atan2(Math.sin(q[1] - am), Math.cos(q[1] - am)); return q; });
        const cs = r.float() < 0.8 ? cf : [cf[1], cf[2], cf[3], cf[0]];
        const base = cs.map(([f, a]) => P(f, a, -R * 0.01)), cb = scale(add(add(base[0], base[1]), add(base[2], base[3])), 0.25);
        const ax = out(i, am), lean = add(scale(ax, r.range(-0.03, 0.1)), cross(face, ax), r.range(-0.06, 0.06));
        // (tips pinched in to a short ridge, most split)
        const pin = lerp(0.5, 0.1, rt), split = r.float() < 0.7 * (1 - rt), tw = r.range(-0.6, 0.6) * (1 - rt);
        const hA = split ? r.range(0.35, 0.85) : 1 - 0.55 * rt * r.float(), hB = 1 - 0.55 * rt * r.float();
        const across = scale(sub(lerp3(base[0], base[1], 0.5), lerp3(base[3], base[2], 0.5)), split ? r.range(-0.3, 0.3) : 0);
        const tip = (p: V, q: V, hh: number, d: V) => add(add(add(cb, rotate(sub(lerp3(lerp3(p, q, 0.5), cb, pin), cb), face, tw * hh)), add(face, lean), H * hh), d);
        const pA = tip(base[0], base[3], hA, across), pB = tip(base[1], base[2], hB, [0, 0, 0]);
        const oc = occ(cb), lit = oc * lerp(0.45, 1, Math.min(1, H / (0.45 * R))), uo = r.range(0.05, 0.95), tt = TORN + r.range(-0.04, 0.04);
        faces(base, cb, pA, pB, hA, hB, oc, lit, uo, tt, rt * 0.8);
      }
    }
  }
  return { tan, out, at, ang, arc, n };
}

/** Grows a log, stump or pile recipe. */
/** Grows a log, stump or pile recipe; `moss` (surface.moss) above 0 adds the moss shell. */
export function growLog(s: LogStructure, detail: number, rng: Random, moss = 0): PlantGeometry {
  if (s.form === 'limb' || s.form === 'sticks' || s.form === 'rootplate' || s.form === 'roots') return growDeadwood(s, detail, rng.fork(s.form), moss);
  if (s.form === 'driftwood') return growDriftwood(s, detail, rng.fork(s.form));
  const bark = new MeshBuilder(1024, 1024), wood = new MeshBuilder(1024, 1024, { tint: true }), leaves = new MeshBuilder(64, 64, { tint: true });
  const lumps = waves(rng.fork('lumps'), 7, 2), q = Math.max(0.05, detail);
  // (sides round: enough at full detail that a sawn end's outline reads as a curve, not a polygon)
  const sidesFor = (R: number, k = 1) => Math.max(5, Math.round(34 * detail ** 0.7 * k * Math.min(1.2, 0.75 + R * 1.5)));
  // (no trunk is round: each is a little oval, its long axis at its own angle, besides the lumps)
  // (splinters per broken end: by detail and girth)
  const splinters = (R: number) => Math.max(8, Math.round(150 * q * Math.min(1.3, 0.5 + R * 2)));
  // (an old break: hollowed by heart rot, or mossed over; the same number drives the shader's softening, solid.ts)
  const rot = Math.max(0, Math.min(1, s.hollow * 1.2 + (moss - 0.35) * 2.5));
  const oval = (r: Random) => { const e = r.range(0.03, 0.08), ph = r.float() * Math.PI; return (a: number) => 1 + e * Math.cos(2 * (a - ph)); };
  // (worn ends (driftwood): its branch stubs worn down to blunt horns, closed at the tip)
  const worn = s.endA === 'worn' || s.endB === 'worn';
  const stubs = (B: ReturnType<typeof body>, R: (i: number) => number, count: number, r: Random, up: boolean) => {
    for (let k = 0; k < count; k++) {
      const i = Math.round(lerp(0.15, 0.85, r.float()) * (B.n - 1)), a = up ? r.range(-1.3, 1.3) : r.float() * 6.283;
      const o = B.out(i, a), d = norm(add(o, B.tan[i], r.range(-0.2, 0.7))), rs = R(i) * r.range(0.12, 0.3), L = rs * r.range(1.2, 3.5);
      const p0 = add(B.at(i, 0, 0), o, R(i) * 0.6);
      tube(bark, [p0, add(p0, d, R(i) * 0.4 + L * 0.5), add(p0, d, R(i) * 0.4 + L)], worn ? [rs * 1.5, rs * 0.75, 0] : [rs * 1.3, rs, rs * 0.75], Math.max(3, Math.round(8 * q)), () => STILL, () => 0.9);
    }
  };
  if (s.form === 'stump') {
    // A stump: upright, its foot flaring into root buttresses that run into the ground.
    const H = s.length, R = s.radius, lobes = rng.int(4, 7), ph = rng.float() * 6.283, ov = oval(rng.fork('oval'));
    const rows = Math.max(4, Math.round(lerp(4, 12 * Math.min(1.5, H / (R * 1.5) + 0.5), q)));
    // (its foot only a centimetre into the ground, where the flare is widest: the stage's floor is see-through, so a
    // deeper foot shows under it as a skirt)
    const pts: V[] = Array.from({ length: rows }, (_, i) => { const t = Math.pow(i / (rows - 1), 1.6); return [0, lerp(-0.01, H, t), 0]; });
    // (a flared foot ends in rounded root toes: the lowest ring is drawn in under the one above it, so the roots
    // turn down into the soil instead of ending in a sharp skirt edge, and its outline wanders with a finer noise
    // than the bark's lumps, so no straight polygon edge lies along the floor)
    const fl = s.flare > 0.3;
    if (fl) pts[1] = [0, Math.max(pts[1][1], 0.015 + 0.04 * R), 0];
    // (only where the next ring is near the ground: at low detail it stands high, and the foot keeps its full spread)
    const toe = fl && pts[1][1] < 0.03 + 0.05 * R;
    // (a flared foot's sides a whole number to each root, with a vertex on every root's crest, so a coarse level keeps
    // the roots' full reach)
    const sd0 = Math.max(Math.round(lerp(fl ? 6 : 10, fl ? 36 : 16, detail)), sidesFor(R)), sides = fl ? lobes * Math.max(2, Math.round(sd0 / lobes)) : sd0;
    const pk = fl ? (Math.round((ph * sides) / 6.2832) * 6.2832) / sides : ph;
    const rad = (i: number, a: number) => {
      const y = pts[i][1], foot = Math.exp(-Math.max(0, y) / (0.45 * R)) * s.flare;
      return R * (1 - s.taper * 0.25 * (y / H)) * (1 + foot * (0.35 + 0.9 * Math.pow(Math.max(0, Math.cos(lobes * (a - pk) / 2)), fl ? 2 : 4))) * (1 + 0.05 * lumps(Math.cos(a) * 2, y / R, Math.sin(a) * 2)) * ov(a)
        * (toe && i === 0 ? 0.84 : 1);
    };
    const B = body(bark, wood, { pts, rad, ends: ['none', s.endB === 'worn' ? 'broken' : s.endB], hollow: s.hollow, peel: s.peel, moss, sides, splinters: splinters(R), rot }, rng);
    stubs(B, (i) => rad(i, 0), Math.min(2, s.stubs), rng.fork('stubs'), false);
    // (sprouting shoots from the rim, each a few small leaves, shaded a little: young coppice leaves in the stump's
    // own shade, not lit cards)
    const r = rng.fork('shoots');
    for (let k = 0; k < s.shoots; k++) {
      const a = r.float() * 6.283, o: V = [Math.cos(a), 0, Math.sin(a)], base = add([0, H * r.range(0.55, 0.95), 0], o, R * 0.95);
      const len = R * r.range(0.6, 1.6), d = norm(add(UP, o, r.range(0.2, 0.7))), tip = add(base, d, len), w = (t: number): Wind => [0.3 + 0.7 * t, t, k / 7 % 1, 0];
      tube(bark, [base, add(add(base, d, len * 0.5), o, len * 0.08), tip], [R * 0.03, R * 0.022, R * 0.012], detail < 0.15 ? 3 : 4, (i) => w(i / 2), () => 1);
      for (let l = 0; l < (detail < 0.3 ? 2 : 4); l++) {
        const t = 0.35 + 0.2 * l, S = add(base, d, len * t), side = norm(cross(d, UP), [1, 0, 0]), dir = norm(add(rotate(side, d, l * 2.4), UP, 0.4));
        const c = atlasCell(r.float(), r.float());
        atlasDiamond(leaves, S, dir, norm(add(UP, dir, -0.3)), len * 0.22, 0.3, { ...c, tint: r.float(), occ: () => 0.72, wind: (v) => [0.5, t, k / 7 % 1, v] });
      }
    }
  } else {
    const pile = s.form === 'pile' ? Math.max(1, s.count) : 1;
    // (a pile: rows of logs, each row one fewer, every log sawn at both ends)
    // (each log its own girth, from a sixth thinner to a fifth thicker; the bottom row laid side by side touching,
    // every log above resting where it touches the two below it, so none floats or cuts into another)
    let row = 0, inRow = 0, rowN = 1;
    while ((rowN * (rowN + 1)) / 2 < pile) rowN++;
    const radii = Array.from({ length: pile }, (_, k) => s.radius * (pile > 1 ? rng.fork(`log${k}`).range(0.75, 1.2) : 1));
    const laid: [number, number, number][][] = [];
    for (let k = 0; k < pile; k++) {
      const r = rng.fork(`log${k}`), cnt = rowN - row;
      const R = radii[k], L = s.length * (pile > 1 ? r.range(0.92, 1.06) : 1);
      let z0 = 0, y0 = 0;
      if (pile > 1 && row === 0) z0 = inRow ? laid[0][inRow - 1][0] + laid[0][inRow - 1][2] + R + s.radius * 0.03 : 0;
      else if (pile > 1) {
        const [A, B] = [laid[row - 1][inRow], laid[row - 1][inRow + 1]];
        z0 = (A[0] + B[0]) / 2 + (A[2] - B[2]) * 0.3;
        for (const [zj, yj, Rj] of [A, B]) { const dz = z0 - zj, c = (R + Rj) * 0.98; if (Math.abs(dz) < c) y0 = Math.max(y0, yj + Math.sqrt(c * c - dz * dz)); }
        y0 -= R;
      }
      (laid[row] ??= []).push([z0, y0 + R * (1 - (row === 0 ? s.sink : 0)), R]);
      const x0 = pile > 1 ? r.range(-0.06, 0.06) * L : 0;
      // (a pile's logs are many and short: coarser each)
      const thin = pile > 1 ? 0.68 : 1, segs = Math.max(4, Math.round(lerp(5, 22, q) * thin * Math.min(1.6, Math.sqrt(L / (R * 8)))));
      const bendPh = r.float() * 6.283, sink = row === 0 ? s.sink : 0, ends: [End, End] = pile > 1 ? ['sawn', 'sawn'] : [s.endA === 'worn' ? 'none' : s.endA, s.endB === 'worn' ? 'none' : s.endB];
      // (a pile's logs each taper and bow a little of their own)
      const tp = s.taper + (pile > 1 ? r.range(0, 0.1) : 0), bw = s.bend + (pile > 1 ? r.range(0.05, 0.3) : 0);
      // (`crook` also wears both ends round, as the sea and sand wear driftwood: the girth falls off over the last
      // 1.2 radii to under half, its rings drawn closer there so the dome is smooth)
      const cr = s.crook ?? 0, wt = (t: number) => t - 0.8 * cr * Math.sin(6.2832 * t) / 6.2832;
      // (a worn end, T-915: as the surf and sand wear a driftwood end, from about three radii out it narrows to a blunt,
      // rounded point (the radius as the distance to the tip to the power 0.6), closed at the tip, so no cut face shows)
      const tipW = (e: string, d: number) => (e === 'worn' && pile === 1 ? Math.min(1, d / (3 * R)) ** 0.6 : 1);
      const radT0 = (t: number) => R * (1 - tp * t) * (1 - 0.7 * cr * (1 - Math.sqrt(1 - (1 - Math.min(1, Math.min(t, 1 - t) * L / (1.2 * R))) ** 2)));
      const radT = (t: number) => radT0(t) * tipW(s.endA, t * L) * tipW(s.endB, (1 - t) * L);
      const pts: V[] = Array.from({ length: segs + 1 }, (_, i) => {
        const t = wt(i / segs), bend = bw * Math.sin(Math.PI * t);
        // (`crook`: an S-bend in plan, a driftwood trunk's or a branch's, lying flat on the ground)
        return [x0 + (t - 0.5) * L, y0 + radT(t) * (1 - sink) + bend * R * 0.25, z0 + bend * L * 0.06 * Math.sin(bendPh) + (s.crook ?? 0) * L * 0.14 * Math.sin(5 * t)];
      });
      const ov = oval(r.fork('oval'));
      const rad = (i: number, a: number) => { const p = pts[i]; return radT(wt(i / segs)) * (1 + 0.055 * lumps(p[0] / R / 1.6, Math.cos(a) * 1.2, Math.sin(a) * 1.2 + k)) * ov(a); };
      // (a pile's logs knocked about in the handling: a little bark torn off some)
      const B = body(bark, wood, { pts, rad, ends, hollow: s.hollow, peel: pile > 1 ? Math.max(s.peel, r.range(-0.6, 0.25)) : s.peel, moss: pile > 1 ? 0 : moss, sides: sidesFor(R, thin), splinters: splinters(R), rot }, r);
      stubs(B, (i) => rad(i, 0), pile > 1 ? 0 : s.stubs, r.fork('stubs'), true);
      if (++inRow >= cnt) { row++; inRow = 0; }
    }
  }
  const barkMesh = bark.build();
  // (bracket fungi on the bark's sides: the same placement a scene would use for a bracket recipe)
  if (s.brackets > 0) {
    const r = rng.fork('brackets');
    for (const at of bracketsOn(barkMesh, r.next(), detail < 0.15 ? Math.ceil(s.brackets / 3) : s.brackets)) bracketShelf(wood, at, s.radius * r.range(0.35, 0.7), Math.max(3, Math.round(6 * detail)), Math.max(4, Math.round(12 * detail ** 0.7)), r);
  }
  const parts: PlantGeometry['parts'] = { bark: barkMesh };
  return finish(parts, wood, leaves);
}

/** The parts of a grown log: bark, and the wood and leaves meshes when they hold anything. */
function finish(parts: PlantGeometry['parts'], wood: MeshBuilder, leaves: MeshBuilder): PlantGeometry {
  if (wood.vertexCount) parts.petals = wood.build();
  if (leaves.vertexCount) parts.leaves = leaves.build();
  return assemble(parts);
}

// Deadwood (T-905): the forest floor's other wood. A fallen limb with its side branches, a scatter of sticks and
// twigs, a windthrown tree's upturned root plate, and a tangle of roots bared by a bank's erosion.
//
// Branches are a recursive skeleton after Honda, "Description of the form of trees by the parameters of the tree-like
// body", 1971, and Weber and Penn, "Creation and rendering of realistic trees", SIGGRAPH 1995: each axis a gently
// curving line, its children set along it at a branching angle and turned round it by a divergence angle, each
// shorter and thinner (Leonardo's rule as MacDonald gives it, "Trees and Networks in Biological Models", 1983: the
// children's cross-sections together about the parent's, so a child's radius about 0.6 of its parent's where two
// share it). The fine ends are snapped off, as the twigs of a fallen limb are: the axes end blunt at a girth of a
// few millimetres, some broken short. A limb comes to rest the way a rigid body does on a floor, with its centre of
// mass as low as its shape lets it (the stable resting pose: the potential energy minimum over its orientations,
// as in Mirtich, "Impulse-based Dynamic Simulation of Rigid Body Systems", 1996, solved here by trying turns about its
// own axis), lifted so its lowest point touches the ground: it rests on its lower branches and does not sink.
// Root plates after Coutts, "Root architecture and tree stability", Plant and Soil, 1983, and Nicoll and Ray,
// "Adaptive growth of tree root systems in response to wind action and site conditions", Tree Physiology, 1996: a
// few thick structural roots radiate from the stem base, thinning fast and snapped at the plate's rim when the tree
// went over, the soil they held still packed between them as a lumpy disc stood on edge.

/** One axis of a branch skeleton: its points, their radii, and its depth (0 the main axis). */
interface Axis { pts: V[]; rad: number[]; level: number }

/** A branch skeleton from `p0` along `d0`: `levels` of forks below the main axis; `flat` keeps every axis in the
 * ground's plane (a stick lying flat). Fine ends snapped at `tipR`. */
function skeleton(p0: V, d0: V, L: number, R: number, levels: number, tipR: number, rng: Random, flat: boolean, q: number): Axis[] {
  const out: Axis[] = [];
  const grow = (p: V, d: V, len: number, r: number, level: number, r2: Random) => {
    // (snapped where it thins to tipR, or earlier: a third of the fine ends broken short)
    const r1 = Math.max(tipR, r * (level ? 0.3 : 0.35)), broken = level > 0 && r2.float() < 0.3 ? r2.range(0.35, 0.7) : 1;
    const n = Math.max(2, Math.round((level ? 3 : 7) * Math.min(1.4, q + 0.2) * (level ? 1 : Math.min(1.5, Math.sqrt(len / 1.5)))));
    const side = flat ? norm(cross(d, UP), perpendicular(d)) : perpendicular(d), bend = r2.range(-1, 1) * 0.25, sag = flat ? 0 : r2.range(-0.08, 0.12);
    const pts: V[] = [], rad: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * broken;
      pts.push(add(add(add(p, d, len * t), side, len * bend * 0.15 * Math.sin(Math.PI * t)), UP, len * sag * t * t));
      rad.push(lerp(r, r1, t));
    }
    out.push({ pts, rad, level });
    if (level >= levels) return;
    // (children: two to four on the main axis, one to three deeper, along its middle, turned round it by about the
    // golden angle, each leaving at 30 to 60 degrees)
    const k = level ? r2.int(1, 3) : r2.int(2, 4), turn = r2.float() * Math.PI * 2;
    for (let c = 0; c < k; c++) {
      const t = lerp(0.2, 0.85, (c + r2.range(0.1, 0.9)) / k) * broken, at = Math.min(n, t * n / broken), i = Math.floor(at);
      if (t >= broken * 0.98) continue;
      const pc = add(pts[i], sub(pts[Math.min(n, i + 1)], pts[i]), at - i), rc = lerp(r, r1, t / Math.max(1e-3, broken)) * r2.range(0.5, 0.72);
      if (rc < tipR * 1.2) continue;
      const ang = r2.range(30, 60) * Math.PI / 180, ax = flat ? (c % 2 ? 1 : -1) : 1;
      const spin = flat ? (r2.float() < 0.5 ? 1 : -1) * ang : ang;
      const dc = flat ? norm(rotate(d, UP, spin * ax)) : norm(rotate(rotate(d, side, ang), d, turn + c * 2.4));
      grow(pc, dc, len * (1 - t) * r2.range(0.45, 0.8), rc, level + 1, r2.fork(`c${c}`));
    }
  };
  grow(p0, d0, L, R, 0, rng);
  return out;
}

/** Emits a skeleton's axes as bark tubes (u once round, v metres along, as the logs' bark reads), sides by girth. */
function emitAxes(bark: MeshBuilder, axes: Axis[], q: number) {
  for (const a of axes) {
    const sides = Math.max(3, Math.min(12, Math.round((4 + a.rad[0] * 60) * Math.min(1, q + 0.15))));
    // (darker where it lies close to the ground)
    tube(bark, a.pts, a.rad, sides, () => STILL, (i) => lerp(0.55, 1, smooth(0, 0.25, a.pts[i][1])));
  }
}

/** A disc of end grain closing a tube's open start: centre and one ring, polar uv (the shader's growth rings). */
function endDisc(wood: MeshBuilder, p: V, d: V, r: number, sides: number) {
  const face = scale(d, -1), ref = perpendicular(d), bin = cross(d, ref), c = wood.vertex(p[0], p[1], p[2], face[0], face[1], face[2], 0, 0, ...STILL);
  wood.setOcclusion(c, 0.8); wood.setTint(c, GRAIN);
  for (let j = 0; j <= sides; j++) {
    const a = (j / sides) * Math.PI * 2, o = add(scale(ref, Math.cos(a)), bin, Math.sin(a)), q = add(p, o, r * 1.01);
    const v = wood.vertex(q[0], q[1], q[2], face[0], face[1], face[2], Math.cos(a), Math.sin(a), ...STILL);
    wood.setOcclusion(v, 0.8); wood.setTint(v, GRAIN);
    if (j) wood.triangleFacing(c, v - 1, v, face);
  }
}

/** A lumpy body of soil: a flattened sphere (radii rx, ry, rz about centre c, in the frame ex, ey, ez) pushed in and
 * out by noise, in the wood mesh as a hollow's dark rot (tint 0.3), so it reads as dark earth. */
function soil(wood: MeshBuilder, c: V, ex: V, ey: V, ez: V, rx: number, ry: number, rz: number, rows: number, sides: number, rng: Random, keep: (p: V) => boolean = () => true) {
  const w = waves(rng, 6, 3), start = wood.vertexCount, P: V[] = [];
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= sides; j++) {
    const th = (i / rows) * Math.PI, ph = (j % sides) / sides * Math.PI * 2, s = Math.sin(th);
    const u: V = [s * Math.cos(ph), Math.cos(th), s * Math.sin(ph)], k = 1 + 0.3 * w(u[0] * 1.8, u[1] * 1.8, u[2] * 1.8) + 0.14 * w(u[0] * 5, u[1] * 5 + 3, u[2] * 5);
    // (flattened where it would go under the ground: the floor is see-through)
    const p = add(add(add(c, ex, u[0] * rx * k), ey, u[1] * ry * k), ez, u[2] * rz * k);
    P.push([p[0], Math.max(-0.02, p[1]), p[2]]);
  }
  sheet(wood, P, c, rows, sides, start, keep);
}

/** Emits a closed grid of soil points (rows + 1 by sides + 1, wrapping round) as smooth-shaded dark earth, each
 * normal turned away from `c`; quads whose first corner fails `keep` are left out. */
function sheet(wood: MeshBuilder, P: V[], c: V, rows: number, sides: number, start: number, keep: (p: V) => boolean, dim = 1) {
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= sides; j++) {
    const at = (a: number, b: number) => P[Math.max(0, Math.min(rows, a)) * (sides + 1) + ((b + sides) % sides)];
    let n = norm(cross(sub(at(i, j + 1), at(i, j - 1)), sub(at(i + 1, j), at(i - 1, j))), sub(P[i * (sides + 1) + j], c));
    if (dot(n, sub(P[i * (sides + 1) + j], c)) < 0) n = scale(n, -1);
    // (uv from the position, so the rot's streaks do not gather to a star at the poles)
    const p = P[i * (sides + 1) + j], v = wood.vertex(p[0], p[1], p[2], n[0], n[1], n[2], (p[0] + p[2]) * 0.12, p[1] * 1.5 + p[2] * 0.5, ...STILL);
    wood.setOcclusion(v, lerp(0.45, 0.9, (n[1] + 1) / 2) * dim); wood.setTint(v, HOLLOW);
  }
  for (let i = 0; i < rows; i++) for (let j = 0; j < sides; j++) {
    const a = start + i * (sides + 1) + j, d = a + sides + 1;
    if (!keep(P[i * (sides + 1) + j])) continue;
    wood.triangleFacing(a, a + 1, d, wood.normalOf(a)); wood.triangleFacing(a + 1, d + 1, d, wood.normalOf(a + 1));
  }
}

/** A windthrown tree's upturned root plate (see the rootplate form in growDeadwood): the ragged soil disc into `wood`
 * (sheet, tint 0.3), its forked structural roots and torn rootlets into `bark`, D across and T thick, R the stem's radius,
 * in the frame ex (out of the trunk face), ey and ez (across it), its middle at centre(the rim's radius at -90°). `wy`: a
 * point's height over the ground, `lift`: a soil point as drawn (both for a plate turned in another frame: the fallen
 * tree, tree-extras.ts, T-933). Returns the plate's middle. */
export function rootPlate(bark: MeshBuilder, wood: MeshBuilder, D: number, R: number, T: number, q: number, rng: Random, ex: V, ey: V, ez: V, centre: (r: number) => V, wy = (p: V) => p[1], lift = (p: V): V => [p[0], Math.max(-0.02, p[1]), p[2]]): V {
  const rr = rng.fork('roots'), lumpR = rng.fork('lumps'), w = waves(lumpR, 6, 3);
  // (the rim's radius by angle round the plate: a few broad lobes and many small bites)
  const rim = (a: number) => D * 0.5 * (1 + 0.16 * w(Math.cos(a) * 1.5, Math.sin(a) * 1.5, 0) + 0.13 * w(Math.cos(a) * 7, Math.sin(a) * 7, 2));
  // (the face's height over the plate's middle at f of the way out to the rim: a lens with a rounded edge)
  const face = (f: number) => T * 0.5 * (1 - Math.min(1, f) ** 2.8) ** 0.35;
  // (the soil's height there on the trunk face (sg 1) or the underground face (-1): lumpy, and on the trunk face
  // heaped in patches over the roots lying on it)
  const hgt = (u: number, v: number, f: number, sg: number) => sg * face(f) * (1 + (sg > 0 ? 0.15 : 0.4) * w(u * 2.5, v * 2.5, sg * 4) + 0.2 * w(u * 7, v * 7, 3) + (sg > 0 ? 1.2 * smooth(-0.1, 0.35, w(u * 1.6 + 7, v * 1.6, 1)) : 0));
  const c = centre(rim(-Math.PI / 2)), at = (u: number, v: number, h: number) => add(add(add(c, ey, u), ez, v), ex, h);
  const rows = Math.max(6, Math.round(14 * q)), sides = Math.max(10, Math.round(30 * q)), P: V[] = [];
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= sides; j++) {
    const th = (i / rows) * Math.PI, a = ((j % sides) / sides) * Math.PI * 2, f = Math.sin(th) ** 0.7, u = Math.sin(a) * f * rim(a), v = Math.cos(a) * f * rim(a);
    const p = at(u, v, hgt(u, v, f, Math.cos(th) < 0 ? -1 : 1));
    P.push(lift(p));
  }
  sheet(wood, P, c, rows, sides, wood.vertexCount, (p) => wy(p) > -0.03, 0.75);
  // (a root from (u, v) on the plate heading hd (0 along v), r thick, with `forks` forks left)
  const root = (u: number, v: number, hd: number, r: number, forks: number, lv: number, r2: Random) => {
    const pts: V[] = [], rad: number[] = [], end = r2.range(0.88, 1.08);
    let kink = 0, fork = Infinity;
    for (let i = 0; i < 30; i++) {
      const a = Math.atan2(u, v), f = Math.hypot(u, v) / rim(a);
      if (fork === Infinity) fork = forks ? f + r2.range(0.15, 0.3) : 9;
      const p = at(u, v, face(f) * 1.05 + r * 0.1);
      if (wy(p) < r * 0.7) break;
      pts.push(p); rad.push(r);
      if (f > end || r < 0.005) break;
      if (f > fork) {
        // (a fork: the child leaves 25 to 45 degrees to one side, taking 45 to 60% of the cross-section, the root
        // swinging a little the other way)
        const sg = r2.chance(0.5) ? 1 : -1, t = r2.range(0.45, 0.6);
        root(u, v, hd + sg * r2.range(0.45, 0.8), r * Math.sqrt(t), lv ? 0 : 1, lv + 1, r2.fork(`f${i}`));
        hd -= sg * r2.range(0.1, 0.3); r *= Math.sqrt(1 - t * 0.5); fork = --forks ? f + r2.range(0.15, 0.3) : 9;
      }
      // (a kink every one to three steps: a turn of 15 to 35 degrees, pulled a third of the way back to straight out)
      if (--kink < 0) { kink = r2.int(1, 3); hd += r2.range(0.26, 0.6) * (r2.chance(0.5) ? 1 : -1); hd += 0.3 * Math.atan2(Math.sin(a - hd), Math.cos(a - hd)); }
      u += Math.sin(hd) * D * 0.055; v += Math.cos(hd) * D * 0.055; r *= 0.9;
    }
    // (the finest roots only at the fuller levels)
    if (pts.length > 1 && (lv < 2 || q > 0.4)) tube(bark, pts, rad, Math.max(3, Math.min(Math.round(5 * q + 1), Math.round(2.5 + rad[0] * 40))), () => STILL, (i) => lerp(0.6, 0.95, i / pts.length));
  };
  const nr = 7;
  for (let k = 0; k < nr; k++) {
    const a = ((k + rr.range(-0.3, 0.3)) / nr) * Math.PI * 2, r2 = rr.fork(`r${k}`);
    root(Math.sin(a) * R * 0.6, Math.cos(a) * R * 0.6, a, R * r2.range(0.4, 0.55), r2.int(2, 3), 0, r2);
    // (and a thinner one between each two, from further out, forking once)
    const b = a + Math.PI / nr, f = r2.range(0.25, 0.45) * rim(b);
    root(Math.sin(b) * f, Math.cos(b) * f, b + r2.range(-0.3, 0.3), R * r2.range(0.15, 0.22), 1, 1, r2.fork('mid'));
  }
  // (rootlets and a few thicker sinkers torn off, standing out of the underground face)
  for (let k = 0; k < 36; k++) {
    const a = rr.float() * Math.PI * 2, f = Math.sqrt(rr.float()) * 0.95, u = Math.sin(a) * f * rim(a), v = Math.cos(a) * f * rim(a), p0 = at(u, v, hgt(u, v, f, -1) + 0.02);
    const big = k < 5, L = big ? rr.range(0.12, 0.3) : rr.range(0.08, 0.25), r0 = big ? R * rr.range(0.08, 0.16) : rr.range(0.004, 0.011);
    const d = norm(add(scale(ex, -1), [rr.range(-0.7, 0.7), rr.range(-0.7, 0.4), rr.range(-0.7, 0.7)]));
    if (Math.min(wy(p0), wy(add(p0, d, L))) < 0.03) continue;
    tube(bark, [p0, add(add(p0, d, L * 0.55), ey, -L * 0.12), add(p0, d, L)], [r0, r0 * 0.8, r0 * 0.6], big ? 5 : 3, () => STILL, () => 0.6);
  }
  return c;
}

/** Grows the deadwood forms: limb, sticks, rootplate, roots. */
function growDeadwood(s: LogStructure, detail: number, rng: Random, moss: number): PlantGeometry {
  const bark = new MeshBuilder(512, 512), wood = new MeshBuilder(256, 256, { tint: true }), leaves = new MeshBuilder(64, 64, { tint: true });
  const q = Math.max(0.1, detail), forks = s.forks ?? 2;
  if (s.form === 'limb') {
    // A fallen limb: built pointing along +x from its torn base, tried at sixteen turns about its own axis; the turn
    // whose centre of mass, once its lowest point is set on the ground, lies lowest, is how it came to rest.
    const axes = skeleton([0, 0, 0], [1, 0, 0], s.length, s.radius, forks, Math.max(0.004, s.radius * 0.06), rng.fork('skel'), false, q);
    let best = 0, bestY = Infinity;
    const lowAt = (roll: number) => {
      let lo = Infinity, m = 0, my = 0;
      for (const a of axes) for (let i = 0; i < a.pts.length; i++) {
        const p = rotate(a.pts[i], [1, 0, 0], roll), r = a.rad[i];
        lo = Math.min(lo, p[1] - r);
        if (i) { const w = r * r * Math.hypot(...sub(a.pts[i], a.pts[i - 1])); m += w; my += w * p[1]; }
      }
      return [lo, my / m - lo];
    };
    for (let k = 0; k < 16; k++) { const y = lowAt((k / 16) * Math.PI * 2)[1]; if (y < bestY) { bestY = y; best = k; } }
    // (a slight turn in plan of its own, and a little sunk where it lies: 2% of its girth)
    const roll = (best / 16) * Math.PI * 2, lo = lowAt(roll)[0], yaw = rng.range(-0.4, 0.4), drop = -lo - s.radius * 0.02 * (1 + s.sink);
    const place = (p: V): V => { const r = rotate(rotate(p, [1, 0, 0], roll), UP, yaw); return [r[0] - s.length * 0.45 * Math.cos(yaw), r[1] + drop, r[2] + s.length * 0.45 * Math.sin(yaw)]; };
    for (const a of axes) a.pts = a.pts.map(place);
    emitAxes(bark, axes, q);
    const m = axes[0];
    endDisc(wood, m.pts[0], norm(sub(m.pts[1], m.pts[0])), m.rad[0], Math.max(5, Math.round(12 * q)));
    // (a freshly fallen limb: dead leaves still on its finest axes, brown in surface.leaf, hanging any way up)
    if ((s.leafy ?? 0) > 0) {
      const r = rng.fork('leaves');
      for (const a of axes) {
        if (a.level < Math.max(1, forks - 1)) continue;
        const nl = Math.round((s.leafy ?? 0) * (detail < 0.3 ? 6 : 22) * (a.level < forks ? 0.5 : 1));
        for (let l = 0; l < nl; l++) {
          const t = r.range(0.35, 1), i = Math.min(a.pts.length - 2, Math.floor(t * (a.pts.length - 1))), S = add(a.pts[i], sub(a.pts[i + 1], a.pts[i]), t * (a.pts.length - 1) - i);
          const dir = norm([r.range(-1, 1), r.range(-0.8, 0.5), r.range(-1, 1)], [1, 0, 0]), len = r.range(0.06, 0.11) * Math.min(1, s.length / 2 + 0.4);
          if (S[1] + dir[1] * len < 0.005) continue;
          const c = atlasCell(r.float(), r.float());
          atlasDiamond(leaves, S, dir, norm([r.range(-0.5, 0.5), 1, r.range(-0.5, 0.5)]), len, 0.3, { ...c, tint: r.float(), occ: () => 0.7, wind: (v) => [0.25 * v, 1, (l * 0.13) % 1, v] });
        }
      }
    }
  } else if (s.form === 'sticks') {
    // A scatter of sticks and twigs lying flat: `count` of them, up to `length` long and `radius` thick, each slightly
    // bent and forked once or twice in the ground's plane, on a patch about as wide as the longest is long.
    // (`heap`: gathered onto a patch narrower by up to two thirds, each stick tilted up a little more, as cut
    // branches thrown on a pile)
    const n = Math.max(1, s.count), hp = s.heap ?? 0, W = s.length * 1.1 * (1 - 0.65 * hp);
    // (every stick rests on those laid before it: each point lifted to clear the segments under it, then the axis
    // relaxed toward a straight line between its supports, so a stick bridges a stick rather than cutting into it)
    const laid: [V, V, number][] = [];
    const under = (p: V, r: number) => {
      let y = r * 0.95;
      for (const [a, b, rb] of laid) {
        const ab = sub(b, a), t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[2] - a[2]) * ab[2]) / Math.max(1e-9, ab[0] * ab[0] + ab[2] * ab[2])));
        const c = add(a, ab, t), d = Math.hypot(p[0] - c[0], p[2] - c[2]);
        if (d < r + rb) y = Math.max(y, c[1] + Math.sqrt((r + rb) ** 2 - d * d));
      }
      return y;
    };
    // (a heap, `heap` above 0: branched limb pieces thrown over each other, see pile())
    if (hp > 0) pile(bark, s, n, hp, q, rng.fork('pile'));
    for (let k = 0; k < (hp > 0 ? 0 : n); k++) {
      const r = rng.fork(`stick${k}`), L = s.length * r.range(0.25, 1), R = Math.max(0.0025, s.radius * Math.sqrt(L / s.length) * r.range(0.7, 1.2));
      const c: V = [r.range(-1, 1) * W, 0, r.range(-1, 1) * W * 0.8], a = r.float() * Math.PI * 2, d: V = [Math.cos(a), 0, Math.sin(a)];
      const axes = skeleton(add(c, d, -L / 2), d, L, R, Math.min(forks, r.float() < 0.35 ? 0 : r.float() < 0.6 ? 1 : 2), R * 0.35, r, true, 0.6);
      // (each point raised by its own radius, so the stick lies on the ground, and a little more where it bows
      // over a twig beneath)
      const tilt = hp * r.range(0, 0.35);
      for (const ax of axes) {
        // (one bow per axis, drawn once whatever the detail, so a coarser level lies the same)
        const bw = ax.level ? 0 : r.float();
        const ys = ax.pts.map((p, i) => under(p, ax.rad[i]) + R * 0.6 * Math.sin(Math.PI * i / (ax.pts.length - 1)) * bw + tilt * Math.max(0, dot(sub(p, c), d)));
        // (the hull of the supports: a stick spans from support to support, never sagging below either)
        const m = ys.length, h = ys.slice();
        for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) for (let l = i + 1; l < j; l++) h[l] = Math.max(h[l], lerp(ys[i], ys[j], (l - i) / (j - i)) * 0.6 + Math.min(ys[i], ys[j]) * 0.4);
        ax.pts = ax.pts.map((p, i) => [p[0], h[i], p[2]]);
      }
      // (child axes start on the parent's own (now lifted) line)
      for (const ax of axes) for (let i = 1; i < ax.pts.length; i++) laid.push([ax.pts[i - 1], ax.pts[i], (ax.rad[i - 1] + ax.rad[i]) / 2]);
      emitAxes(bark, axes, q);
    }
  } else if (s.form === 'rootplate') {
    // A windthrown tree's root plate (T-924), after Coutts 1983 and Nicoll and Ray 1996 (above): a ragged disc of soil
    // stood on edge across the trunk's line (the trunk fell along +x, so the face that was underground looks to -x),
    // `length` across and a fifth as thick (0.3 to 0.6 m), thickest at the root ball and rounding off at a ragged rim.
    // The structural roots radiate over the trunk face from the stem base, thick at the centre, kinked every few
    // steps and forking two or three times (Leonardo's rule: the two cross-sections after a fork about the one
    // before), thinning to ends torn off at or just past the rim. The soil covers the underground face and, in
    // patches, the roots on the trunk face; short torn rootlets stand out of the underground face; the trunk is a
    // broken stub; in front, a low patch of bare earth where the plate came up.
    const D = s.length, R = s.radius, T = Math.min(0.6, Math.max(0.3, D * 0.2)), lean = rng.range(0.05, 0.2);
    const ex: V = norm([Math.cos(lean), Math.sin(lean), 0]), ey: V = norm([-Math.sin(lean), Math.cos(lean), 0]), ez: V = [0, 0, 1];
    const c = rootPlate(bark, wood, D, R, T, q, rng, ex, ey, ez, (r) => [0, r * Math.cos(lean) * 0.97, 0]);
    // (the trunk: a stub from the root ball out along +x, swelling into the roots, broken at its far end)
    const sl = Math.max(R * 3, D * 0.3), sp: V[] = [0, 1, 2, 3].map((i) => add(c, ex, T * 0.15 + (sl * i) / 3));
    body(bark, wood, { pts: sp, rad: (i, a) => R * (1 + 0.35 * (1 - i / 3) ** 2) * (1 + 0.06 * Math.cos(2 * a)), ends: ['none', 'broken'], hollow: s.hollow, peel: s.peel, moss, sides: Math.max(8, Math.round(14 * q)), splinters: 8, rot: 0 }, rng.fork('stub'));
  } else {
    // A tangle of roots bared by an eroded bank: the bank a low, wide mound of earth behind (-z), and the roots the
    // subject: `count` of them, of mixed thickness, leaving the bank's top, arching out and down over its face to
    // the ground ahead, crossing, some forking, every tip going back into the ground.
    const W = s.length, R = s.radius, n = Math.max(3, s.count), H = W * 0.2;
    soil(wood, [0, -H * 0.35, -W * 0.3], [1, 0, 0], [0, 1, 0], [0, 0, 1], W * 0.6, H * 1.1, W * 0.32, Math.max(6, Math.round(12 * q)), Math.max(10, Math.round(22 * q)), rng.fork('bank'), (p) => p[1] > -0.03);
    const rr = rng.fork('roots');
    for (let k = 0; k < n; k++) {
      const x0 = rr.range(-0.4, 0.4) * W, p0: V = [x0, H * rr.range(0.55, 0.75), -W * rr.range(0.2, 0.32)];
      const a = rr.range(-0.9, 0.9), reach = W * rr.range(0.35, 0.65), p2: V = [x0 + Math.sin(a) * reach, -0.015, p0[2] + Math.cos(a) * reach];
      const p1: V = [p0[0] + Math.sin(a) * reach * 0.45, p0[1] + H * rr.range(0.3, 0.8), p0[2] + Math.cos(a) * reach * 0.45], r0 = R * (rr.float() < 0.3 ? rr.range(0.7, 1) : rr.range(0.25, 0.55));
      const pts: V[] = [], rad: number[] = [], m = Math.max(5, Math.round(8 * q));
      for (let i = 0; i <= m; i++) { const t = i / m; pts.push(add(add(scale(p0, (1 - t) ** 2), p1, 2 * t * (1 - t)), p2, t * t)); rad.push(r0 * lerp(1, 0.4, t)); }
      // (the tip at the ground, its rounded end just into it)
      pts[m] = [pts[m][0], rad[m] * 0.4 - 0.01, pts[m][2]];
      tube(bark, pts, rad, Math.max(4, Math.round(8 * q * Math.min(1, r0 / R + 0.3))), () => STILL, (i) => lerp(0.7, 0.95, i / m));
      if (rr.float() < 0.55) {
        const i0 = Math.round(m * rr.range(0.3, 0.55)), b0 = pts[i0], b2: V = [b0[0] + rr.range(-1, 1) * W * 0.25, -0.015, b0[2] + rr.range(0.05, 0.3) * W];
        const br = rad[i0] * 0.55, bp: V[] = [b0, add(lerp3(b0, b2, 0.5), UP, H * 0.25), [b2[0], br * 0.4 * 0.4 - 0.01, b2[2]]];
        tube(bark, bp, [br, br * 0.7, br * 0.4], Math.max(3, Math.round(6 * q)), () => STILL, () => 0.85);
      }
    }
  }
  const parts: PlantGeometry['parts'] = { bark: bark.build() };
  return finish(parts, wood, leaves);
}

/**
 * A brush pile: `n` branched limb pieces (the limb's skeleton, side branches and snapped ends included) thrown on a
 * heap about `length` across and up to half as high by `heap`, the bigger pieces first and lowest, each yawed any
 * way, tipped 10 to 45 degrees and rolled, its centre nearer the middle the later it lands, lifted to the heap's
 * dome there (a paraboloid, so the pile is denser and higher in the middle), never below the ground. A heap of
 * rigid pieces is not simulated; the dome stands in for the pieces beneath.
 */
function pile(bark: MeshBuilder, s: LogStructure, n: number, hp: number, q: number, rng: Random) {
  const Wp = s.length * 0.5, Hp = s.length * 0.45 * hp;
  for (let k = 0; k < n; k++) {
    const r = rng.fork(`p${k}`), f = 1 - k / n, L = s.length * r.range(0.45, 0.85) * (0.7 + 0.3 * f), R = s.radius * r.range(0.6, 1.1) * (0.7 + 0.3 * f);
    const axes = skeleton([0, 0, 0], [1, 0, 0], L, R, Math.min(2, s.forks ?? 2), Math.max(0.003, R * 0.12), r.fork('skel'), false, 0.6);
    const yaw = r.float() * Math.PI * 2, tip = r.range(10, 45) * Math.PI / 180, roll = r.float() * Math.PI * 2;
    const rd = Wp * Math.sqrt(r.float()) * lerp(1, 0.55, k / n), ra = r.float() * Math.PI * 2, cx = Math.cos(ra) * rd, cz = Math.sin(ra) * rd;
    const yc = Hp * Math.max(0, 1 - (rd / Wp) ** 2) * lerp(0.35, 1, k / n);
    const tr = (p: V): V => { const q2 = rotate(rotate(rotate(sub(p, [L * 0.5, 0, 0]), [1, 0, 0], roll), [0, 0, 1], tip), UP, yaw); return [q2[0] + cx, q2[1] + yc, q2[2] + cz]; };
    for (const a of axes) a.pts = a.pts.map(tr);
    let lo = Infinity;
    for (const a of axes) a.pts.forEach((p, i) => (lo = Math.min(lo, p[1] - a.rad[i])));
    if (lo < 0) for (const a of axes) a.pts = a.pts.map((p) => [p[0], p[1] - lo, p[2]]);
    emitAxes(bark, axes, q * 0.8);
  }
}
