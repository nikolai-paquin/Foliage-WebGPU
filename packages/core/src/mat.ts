// Ground mats (litter `form: "mat"`): a low, continuous carpet that hugs the ground, for moss, lichen, cushion plants,
// creeping evergreens, floating algae and bare damp soil: the cheap way to cover a world's floor.
//
// The growth forms follow the bryophyte life-forms of Bates ("Is 'life-form' a useful concept in bryophyte ecology?",
// Oikos 82, 1998): a mat or carpet, a weft, a cushion (a dome, `dome`), and the tight hemispherical cushions of alpine
// plants such as moss campion (Körner, "Alpine Plant Life", 2nd ed., 2003, ch. 5).
//
// A mat is two things in the leaf part, on the one leaf material (one draw call):
// - a body (an underlayer and a skin of tiled painted foliage, see below): a height field over a seeded scalar field f(x, z) (in units of the radius) whose zero line is the outline.
//   f is a lobed disc (seeded sine waves on its radius, as the scatter's edge), roughened by a sum of random-phase
//   sinusoids (spectral synthesis as in Voss, "Random fractal forgeries", 1985), with Gaussian dips cut below zero
//   for holes and small separate lobes for outlying islands. A regular grid of triangles is clipped to f >= 0, each
//   triangle cut at the zero line by linear interpolation along its edges (Sutherland and Hodgman, "Reentrant
//   polygon clipping", CACM 17, 1974, against the one plane f = 0), so the outline is smooth and needs no skirt. The
//   height is `depth` × a profile of f that is 0 on the outline (a soft carpet plateau, or with `dome` a round
//   cushion) × a lumpy factor, so the mat thins to nothing at its edge and sits on the ground with no rim.
// - a cover over the body: `leaves` small cards on the leaf atlas, rooted in the surface: `shoots` (moss: leaning
//   shoots, overlapping like scales), `tufts` (lichen: a few cards fanned up from one foot) or `lying` (algae strands
//   and fallen bits on soil: cards laid along the surface); shorter toward the edge, so the cover thins out with the
//   body. `flowers` (five petal cards, turned to surface.autumn) and `berries` (small closed balls, the same) dot its
//   top.
// Colour: the leaf shader's season code on each vertex's tint (litter.ts): patches turned toward surface.autumn
// where a low-frequency patch field passes `green`, and `brown` browning; the wind phase is fixed where the shader's
// turn picks surface.autumn itself, not its gold. Nothing in a mat moves in the wind (looseness 0).
import { MeshBuilder, assemble, type PlantGeometry } from './geometry';
import { add, atlasCell, LEAF_ATLAS_GRID, cardHalfWidth, clamp, cross, dot, lerp, norm, perpendicular, rotate, scale, smooth, sub, type V } from './kit';
import type { Random } from './random';
import type { Foliage, LitterStructure } from './recipe';
import { LEAF_CLUSTER_CELLS } from './tree';

const TAU = Math.PI * 2;
// (the wind phase at which the leaf shader's turn colour is surface.autumn itself: fract(z × 3.7) ≈ 0.9)
const HUE = 0.243;

type Item = { at: V; top: number; tris: number; build: (grow: number) => void };

export function growMat(st: LitterStructure, fo: Foliage, detail: number, rng: Random, maxTris: number): PlantGeometry {
  const bl = st.blend ?? 0, R = st.radius, D = st.depth ?? 0.04, d = clamp(detail, 0.02, 1), dome = st.dome ?? 0, lumps = st.lumps ?? 0.5;
  const cover = st.cover ?? 'shoots';
  const sr = rng.fork('mat-shape');
  // Spectral noise: a few sinusoids of seeded heading, frequency and phase, summed to about unit spread.
  const noise = (n: number, f0: number, f1: number) => {
    const w = Array.from({ length: n }, () => { const a = sr.float() * TAU; return { x: Math.cos(a), z: Math.sin(a), f: sr.range(f0, f1), p: sr.float() * TAU }; });
    const k = Math.sqrt(2 / n);
    return (x: number, z: number) => w.reduce((s, q) => s + Math.sin(q.f * (q.x * x + q.z * z) + q.p), 0) * k;
  };
  const edgeN = noise(5, 5, 11), lumpN = noise(6, 4, 10), fineN = noise(5, 14, 26), patchN = noise(5, 4, 9);
  const lobes = [2, 3, 4, 6].map((f) => ({ f, p: sr.float() * TAU, a: sr.range(0.05, 0.13) * (0.3 + st.edge) }));
  const rim = (a: number) => 1 + lobes.reduce((s, w) => s + w.a * Math.sin(w.f * a + w.p), 0);
  const holes = Array.from({ length: Math.round((st.holes ?? 0) * 6) }, () => {
    const a = sr.float() * TAU, r = Math.sqrt(sr.float()) * 0.62;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, s: sr.range(0.06, 0.15) * (0.6 + 0.6 * (st.holes ?? 0)) };
  });
  const islands = Array.from({ length: st.islands ?? 0 }, () => {
    const a = sr.float() * TAU, s = sr.range(0.08, 0.2), r = rim(a) * sr.range(1.08, 1.22) + s;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, s };
  });
  const E = Math.max(1.5, ...islands.map((c) => Math.hypot(c.x, c.z) + c.s * 1.3));
  // The field: positive on the mat, 0 on its outline (a value about 1 at its middle, islands lower).
  const field = (x: number, z: number) => {
    let f = 1 - Math.hypot(x, z) / rim(Math.atan2(z, x)) + 0.05 * (0.4 + st.edge) * edgeN(x, z);
    for (const h of holes) f = Math.min(f, ((Math.hypot(x - h.x, z - h.z) - h.s) / h.s) * 0.3 + 0.04 * edgeN(x * 2, z * 2));
    for (const c of islands) f = Math.max(f, (1 - Math.hypot(x - c.x, z - c.z) / c.s + 0.15 * edgeN(x * 2, z * 2)) * c.s * 1.6);
    return f;
  };
  // The height (m) over the field: a carpet's soft plateau or a cushion's round dome, lumpy.
  const heightOf = (x: number, z: number, f = field(x, z)) => {
    if (f <= 0) return 0;
    const g = Math.min(1, f), prof = lerp(smooth(0, 0.3, g), Math.sqrt(g * (2 - g)), dome);
    return D * prof * (1 + lumps * (0.32 * clamp(lumpN(x, z), -1.6, 1.6) + 0.12 * clamp(fineN(x, z), -1.6, 1.6)));
  };
  const normalAt = (x: number, z: number): V => {
    const e = 0.012;
    return norm([-(heightOf(x + e, z) - heightOf(x - e, z)) / (2 * e * R), 1, -(heightOf(x, z + e) - heightOf(x, z - e)) / (2 * e * R)]);
  };
  const q = (v: number) => Math.round(clamp(v, 0, 1) * 31);
  // (the season code: turned where the patch field passes `green`; a random fraction for the shader's mottle)
  // (`shade`: the body a little browned and darker, as the shadowed depth between the shoots, so it reads as the
  // cover's own colour seen deeper in, not as a bright skin under it)
  // (a piece is turned wholly or not at all: a part-turned one is drawn gold by the shader, which ringed the patches;
  // the patch edge is softened by dithering instead, each piece's own random shifting where it falls)
  const tintAt = (x: number, z: number, own: number, extra = 0, shade = 0, never = false) => {
    const P = 0.5 + 0.3 * patchN(x, z) + extra + (own - 0.5) * 0.35, turn = never ? 0 : P > st.green + 0.1 ? 1 : 0;
    return own * 0.99 + q(turn) + 32 * q(st.brown * (0.75 + 0.5 * own) + shade);
  };

  // The cover and the dots, every item of full detail drawn first, then a lower level keeps an even share.
  const half = cardHalfWidth(fo.leafShape, fo.leafAspect), uSpan = fo.leafShape === 'needle' ? 0.3 : 1;
  const b = new MeshBuilder(4096, 4096, { tint: true });
  // (one quad, wound so its front faces `n`)
  const quad = (p: V[], n: V, uv: number[][], occ: number[], tint: number) => {
    // (no corner under the ground: a card laid down a slope at the edge rests on it)
    const ix = p.map((v, k) => { const i = b.vertex(v[0], Math.max(0.001, v[1]), v[2], n[0], n[1], n[2], uv[k][0], uv[k][1], 0, 0, HUE, 0); b.setOcclusion(i, occ[k]); b.setTint(i, tint); return i; });
    const front = dot(cross(sub(p[1], p[0]), sub(p[2], p[0])), n) >= 0;
    if (front) { b.triangle(ix[0], ix[1], ix[2]); b.triangle(ix[2], ix[1], ix[3]); } else { b.triangle(ix[0], ix[2], ix[1]); b.triangle(ix[2], ix[3], ix[1]); }
  };
  const items: Item[] = [];
  let tris = 0;
  const cr = rng.fork('mat-cover');
  const per = cover === 'tufts' ? 6 : 2;
  for (let tries = 0; items.length < st.leaves && tries < st.leaves * 30; tries++) {
    const x = cr.range(-E, E), z = cr.range(-E, E), f = field(x, z);
    if (f <= 0 || cr.float() >= smooth(0, 0.08, f)) continue;
    if ((tris += per) > maxTris * 0.8) break;
    const h = heightOf(x, z, f), n = normalAt(x, z), edge = smooth(0, 0.25, f);
    const L = fo.leafSize * (1 + cr.range(-1, 1) * (fo.sizeVary ?? 0.2)) * (0.35 + 0.65 * edge);
    const az = cr.float() * TAU, own = cr.float(), tint = tintAt(x, z, own, (cr.float() - 0.5) * 0.12);
    const { u0, v0, cell } = atlasCell(cr.float(), cr.float());
    const foot: V = [x * R, h + 0.003, z * R];
    const occ0 = 0.62;
    const across = (k: number) => u0 + cell * (0.5 + k * half * uSpan);
    if (cover === 'tufts') {
      // (a tuft: three cards fanned up from one foot, each a little apart in heading, leaning out)
      const lean = 0.25 + 0.35 * st.tilt * cr.float();
      const top = foot[1] + L * Math.cos(lean);
      items.push({ at: foot, top, tris: 6, build: (grow) => {
        for (let k = 0; k < 3; k++) {
          const a = az + (k * TAU) / 3, out: V = [Math.cos(a), 0, Math.sin(a)];
          const dir = norm(rotate(n, norm(cross(n, out)), lean));
          const sd = norm(cross(dir, out)), face = norm(add(scale(out, 0.5), n));
          const w = half * L * grow;
          const p: V[] = [add(foot, sd, -w), add(foot, sd, w), add(add(foot, dir, L), sd, -w), add(add(foot, dir, L), sd, w)];
          quad(p, face, [[across(-1), v0], [across(1), v0], [across(-1), v0 + cell], [across(1), v0 + cell]], [occ0, occ0, 1, 1], tint);
        }
      } });
      continue;
    }
    // (a shoot leans `tilt` of the way from upright toward lying, never steeper than ~35° off the surface when tilt
    // is 1, so its upper face is the one seen from above and from eye height; `lying` lays it along the surface)
    const lean = cover === 'lying' ? Math.PI / 2 - cr.range(0, 0.12) : lerp(0.5, 1.1, clamp(st.tilt * cr.range(0.6, 1.15), 0, 1));
    const out: V = [Math.cos(az), 0, Math.sin(az)];
    const axis = norm(cross(n, out), perpendicular(n));
    const dir = norm(rotate(n, axis, lean)), sd = axis;
    const face = norm(cross(axis, dir));
    const up = dot(face, n) < 0 ? scale(face, -1) : face;
    const nrm = norm(add(scale(up, 0.6), n));
    const top = foot[1] + L * Math.cos(lean) + 0.003;
    items.push({ at: foot, top, tris: 2, build: (grow) => {
      const w = half * L * grow, f2 = cover === 'lying' ? add(foot, up, 0.002) : foot, tip = add(f2, dir, L);
      const p: V[] = [add(f2, sd, -w), add(f2, sd, w), add(tip, sd, -w), add(tip, sd, w)];
      quad(p, nrm, [[across(-1), v0], [across(1), v0], [across(-1), v0 + cell], [across(1), v0 + cell]], [occ0, occ0, 1, 1], tint);
    } });
  }
  // Flowers: five petal cards round a point on the top, facing out along the surface's normal, about 1.8 cm across;
  // berries: closed eight-faced balls 9 mm across, set in the cover. Both turned fully to
  // surface.autumn (pink campion, red bearberry).
  const fr = rng.fork('mat-dots');
  const dot0 = (count: number, flower: boolean) => {
    for (let k = 0, tries = 0; k < count && tries < count * 40; tries++) {
      const x = fr.range(-E, E), z = fr.range(-E, E), f = field(x, z);
      if (f < 0.15 || fr.float() >= smooth(0.15, 0.5, f)) continue;
      k++;
      const n = normalAt(x, z), C: V = [x * R, heightOf(x, z, f) + fo.leafSize * (flower ? 0.55 : 0.4) + 0.003, z * R];
      const { u0, v0, cell } = atlasCell(fr.float(), fr.float()), tint = fr.float() * 0.99 + q(1) + 32 * q(0), spin = fr.float() * TAU;
      const sz = (flower ? 0.009 : 0.0045) * fr.range(0.85, 1.15);
      items.push({ at: C, top: C[1] + sz, tris: flower ? 10 : 8, build: () => {
        if (flower) {
          const a0 = perpendicular(n);
          for (let i = 0; i < 5; i++) {
            const out = rotate(a0, n, spin + (i * TAU) / 5), dr = norm(add(out, n, 0.25)), sd = norm(cross(n, out)), w = sz * 0.7;
            const p: V[] = [add(C, sd, -w * 0.4), add(C, sd, w * 0.4), add(add(C, dr, sz), sd, -w), add(add(C, dr, sz), sd, w)];
            quad(p, n, [[u0 + cell * 0.3, v0], [u0 + cell * 0.7, v0], [u0, v0 + cell * 0.9], [u0 + cell, v0 + cell * 0.9]], [0.9, 0.9, 1, 1], tint);
          }
        } else {
          const U = u0 + cell * 0.5, Vv = v0 + cell * 0.4, ax: V[] = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]];
          const tipV = (s: number): V => [C[0], C[1] + s * sz, C[2]];
          const ring = ax.map((a) => add(C, a, sz));
          const vtx = (p: V, o: number) => { const nn = norm(sub(p, C)); const i = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], U, Vv, 0, 0, HUE, 0); b.setOcclusion(i, o); b.setTint(i, tint); return i; };
          const t = vtx(tipV(1), 1), bt = vtx(tipV(-1), 0.6), rr = ring.map((p) => vtx(p, 0.85));
          for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; b.triangle(t, rr[j], rr[i]); b.triangle(bt, rr[i], rr[j]); }
        }
      } });
      tris += flower ? 10 : 8;
    }
  };
  dot0(st.flowers ?? 0, true);
  dot0(st.berries ?? 0, false);

  // The body, on a grid whose cells grow at a lower detail (its triangles fall with the detail).
  const N = Math.max(12, Math.round(30 * Math.sqrt(d) * (E / 1.5)));
  // The body is two layers on the same grid, both clipped to the field (Sutherland and Hodgman, above):
  // - an underlayer, drawn from one point on the midrib of the first cell's leaf picture (the one place every painted
  //   leaf is opaque), shaded dark and browned as the shadowed depth between the shoots; it stops a little inside the
  //   outline (f > INSET), so the edge is not its polygon but the ragged edge of the layer above;
  // - a skin of painted foliage 3 mm above it: each grid square shows one of the atlas's cluster cells (a painted
  //   twig of leaves, tree.ts LEAF_CLUSTER_CELLS), a window of it turned by a seeded angle and mirrored, so the leaves tile the
  //   whole mat at the grid's scale with no repeat; the alpha test cuts the gaps between its leaves, where the dark
  //   underlayer shows, and cuts a ragged edge at the outline. Each square's tint fraction is its own (constant across
  //   it), so the shader's mottle changes square to square, never banded within one.
  // Tiling a surface with randomly rotated and mirrored copies of a few texture tiles to hide repetition follows
  // Cohen, Shade, Hiller and Deussen, "Wang Tiles for Image and Texture Generation" (SIGGRAPH 2003), in its simplest
  // form (random choice, no edge matching).
  const step = (2 * E) / N, bodyUv: [number, number] = [(0.5 + 0.04 * half * uSpan) / 4, 0.45 / 4];
  const INSET = 0.05, cellW = 1 / LEAF_ATLAS_GRID;
  const fAt = new Float64Array((N + 1) * (N + 1));
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) fAt[i * (N + 1) + j] = field(-E + j * step, -E + i * step);
  type P = { key: string; x: number; z: number; f: number };
  const corner = (i: number, j: number): P => ({ key: `${i},${j}`, x: -E + j * step, z: -E + i * step, f: fAt[i * (N + 1) + j] });
  // (a triangle cut to f > thr: the polygon's corners, new ones on the cut edges keyed by the edge they lie on)
  const clipTri = (t: P[], thr: number, emit: (poly: P[]) => void) => {
    if (!t.some((p) => p.f > thr)) return;
    const poly: P[] = [];
    for (let k = 0; k < 3; k++) {
      const a = t[k], c = t[(k + 1) % 3];
      if (a.f > thr) poly.push(a);
      if (a.f > thr !== c.f > thr) {
        const s = (a.f - thr) / (a.f - c.f), key = a.key < c.key ? `${a.key}|${c.key}` : `${c.key}|${a.key}`;
        poly.push({ key, x: lerp(a.x, c.x, s), z: lerp(a.z, c.z, s), f: thr });
      }
    }
    emit(poly);
  };
  const made = new Map<string, number>();
  const under = (p: P) => {
    let v = made.get(p.key);
    if (v !== undefined) return v;
    const h = heightOf(p.x, p.z, p.f), n = normalAt(p.x, p.z);
    v = b.vertex(p.x * R, h + 0.001, p.z * R, n[0], n[1], n[2], bodyUv[0], bodyUv[1], 0, 0, HUE, 0);
    // (blend: the underlayer lit and coloured as the skin, so one patch's body over another's skin shows no seam)
    b.setOcclusion(v, lerp(0.32, 0.78, bl));
    b.setTint(v, tintAt(p.x, p.z, 0.5, 0, 0.15 * (1 - bl), true));
    made.set(p.key, v);
    return v;
  };
  const tr = rng.fork('mat-skin');
  // (the grid runs x along j and z along i; these windings face up)
  const fan = (ix: number[]) => { for (let k = 1; k + 1 < ix.length; k++) b.triangle(ix[0], ix[k + 1], ix[k]); };
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const a = corner(i, j), c = corner(i, j + 1), e = corner(i + 1, j), g = corner(i + 1, j + 1);
    // (cells split along alternating diagonals, so the facets do not all lean one way)
    const tris = (i + j) % 2 ? [[a, c, g], [a, g, e]] : [[a, c, e], [c, g, e]];
    for (const t of tris) clipTri(t, INSET, (poly) => fan(poly.map(under)));
    // the skin square: its cell, turn, mirror and tint fraction drawn whether or not it is on the mat, so the stream
    // does not depend on the outline
    const [cx, cy] = LEAF_CLUSTER_CELLS[Math.floor(tr.float() * LEAF_CLUSTER_CELLS.length)], ang = tr.float() * TAU, flip = tr.chance(0.5), own = tr.float();
    if (![a, c, e, g].some((p) => p.f > 0)) continue;
    const x0 = a.x, z0 = a.z, tint = tintAt(x0 + step / 2, z0 + step / 2, own, (own - 0.5) * 0.1);
    const uvOf = (x: number, z: number): [number, number] => {
      let s = (x - x0) / step, t = (z - z0) / step;
      if (flip) s = 1 - s;
      // (a window 0.68 of the cell wide, turned by any angle about the cell's middle: it stays inside the cell, so no
      // neighbour's picture bleeds in, and the painted twigs no longer line up with the grid)
      const ca = Math.cos(ang) * 0.68, sa = Math.sin(ang) * 0.68, ds = s - 0.5, dt = t - 0.5;
      return [(cx + 0.5 + ca * ds - sa * dt) * cellW, (cy + 0.5 + sa * ds + ca * dt) * cellW];
    };
    const own2 = new Map<string, number>();
    const skin = (p: P) => {
      let v = own2.get(p.key);
      if (v !== undefined) return v;
      const h = heightOf(p.x, p.z, p.f), n = normalAt(p.x, p.z), [u, w] = uvOf(p.x, p.z);
      v = b.vertex(p.x * R, h + 0.004, p.z * R, n[0], n[1], n[2], u, w, 0, 0, HUE, 0);
      b.setOcclusion(v, 0.72 + 0.2 * lerp(smooth(0, 0.3, p.f), 0.4, bl));
      b.setTint(v, tint);
      own2.set(p.key, v);
      return v;
    };
    // (the skin runs a little past the outline, its alpha giving the ragged edge; past it the height is 0)
    for (const t of tris) clipTri(t, -0.04, (poly) => fan(poly.map(skin)));
  }

  // The level's share of the cover: the outermost and the tallest kept, then an even share of the rest; the kept
  // cards grow wider (not taller) to keep the cover.
  const M = items.length, keep = new Set<number>();
  if (d < 1 && M > 8) {
    for (const fn of [(p: V) => p[0], (p: V) => -p[0], (p: V) => p[2], (p: V) => -p[2]]) {
      let best = 0;
      for (let i = 1; i < M; i++) if (fn(items[i].at) > fn(items[best].at)) best = i;
      keep.add(best);
    }
    for (const i of items.map((_, i) => i).sort((a, c) => items[c].top - items[a].top).slice(0, 4)) keep.add(i);
    const m = Math.max(8, Math.floor(M * d));
    for (let k = 0; k < m; k++) keep.add(Math.floor((k * M) / m));
  } else for (let i = 0; i < M; i++) keep.add(i);
  const grow = Math.min(2.2, Math.pow(M / Math.max(1, keep.size), 0.5));
  for (const i of [...keep].sort((a, c) => a - c)) items[i].build(grow);
  return assemble({ leaves: b.build() });
}
