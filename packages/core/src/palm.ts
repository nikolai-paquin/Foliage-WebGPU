// Palms: one unbranched trunk and a crown of large fronds from its top.
//
// Method: the trunk is a tube along a leaning stem that turns back toward upright (a coconut's bow), swollen at its
// foot and ringed with the scars of fallen leaf bases (Tomlinson, "The Structural Biology of Palms", 1990: a palm's
// stem has no secondary growth, so its girth is set early and the leaf scars stay as rings). Feather (pinnate)
// fronds are fern fronds, grown by fern.ts's parametric L-system (Prusinkiewicz and Lindenmayer 1990) at palm
// scale and set on the trunk's top: a rachis bearing many narrow, V-folded leaflets either side, arching under its
// weight, set round the crown at the golden angle (Vogel 1979), the oldest lowest and drooping. Fan (palmate)
// fronds are a long stalk ending in a pleated fan of segments, each a leaf card folded alternately up and down.
// Old fronds may hang dead below the crown (a skirt, browned through the season code on their tint).
// Wind: the trunk bends by its height (x); every frond sways as one long branch (y along it, z its phase) and its
// leaflets flutter (w).
import { assemble, MeshBuilder, type MeshData, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { FernStructure, Foliage, PalmStructure } from './recipe';
import { growFern } from './fern';
import { leafTrianglesAt } from './tree';
import { march } from './succulent';
import { add, atlasCell, atlasLeaf, cardHalfWidth, clamp, cross, dot, GOLDEN, lerp, norm, perpendicular, RAD, rotate, scale, smooth, strip, sub, tube, UP, type V, type Wind } from './kit';

/** Copies a mesh into a builder, its points moved and normals turned, its wind and tint rewritten. */
export function append(b: MeshBuilder, m: MeshData | undefined, move: (p: V) => V, turn: (n: V) => V, wind: (w: Wind) => Wind, tint = (t: number) => t) {
  if (!m) return;
  const o = b.vertexCount, P = m.positions, N = m.normals, W = m.wind;
  for (let i = 0; i < P.length / 3; i++) {
    const p = move([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]), n = turn([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]]);
    const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], m.uvs[i * 2], m.uvs[i * 2 + 1], ...wind([W[i * 4], W[i * 4 + 1], W[i * 4 + 2], W[i * 4 + 3]]));
    b.setOcclusion(v, m.occlusion[i]);
    if (m.tint) b.setTint(v, tint(m.tint[i]));
  }
  const I = m.indices;
  for (let i = 0; i < I.length; i += 3) b.triangle(o + I[i], o + I[i + 1], o + I[i + 2]);
}

/** Grows a palm (see the method at the top of this file); `az0` sets the trunk's lean (a clump's stems lean out). */
export function growPalm(st: PalmStructure, fo: Foliage, detail: number, rng: Random, az0?: number): PlantGeometry {
  const d = clamp(detail, 0, 1), H = st.height, R = st.trunkRadius, L = st.frondLength;
  const bark = new MeshBuilder(4096, 4096), leaves = new MeshBuilder(16384, 16384, { tint: true }), petals = new MeshBuilder(1024, 1024, { tint: true });
  // (`clump`: a clustering palm's suckers, as an areca's (Tomlinson 1990): each stem a palm of its own, shorter for the
  // younger, rooted round the oldest and leaning out from it)
  if ((st.clump ?? 1) > 1) {
    for (let k = 0; k < st.clump!; k++) {
      const r = rng.fork(`s${k}`), a = k * GOLDEN, o = R * 2.5 * Math.sqrt(k);
      const g = growPalm({ ...st, clump: 1, height: H * (k ? r.range(0.45, 0.95) : 1), lean: k ? st.lean : 0.05 }, fo, detail, r, a);
      for (const [b, m] of [[bark, g.parts.bark], [leaves, g.parts.leaves], [petals, g.parts.petals]] as const) append(b, m, (p) => add(p, [Math.cos(a) * o, 0, Math.sin(a) * o]), (n) => n, (w) => w);
    }
    const pe = petals.build(), out: PlantGeometry['parts'] = { bark: bark.build(), leaves: leaves.build() };
    if (pe.indices.length) out.petals = pe;
    return assemble(out);
  }
  const tr = rng.fork('trunk'), a0 = tr.range(0, 2 * Math.PI), az = az0 ?? a0, h: V = [Math.cos(az), 0, Math.sin(az)];
  const top = H + L * 0.45, X = (y: number) => clamp(y / top, 0, 1);
  // ---- the trunk: rings of leaf scars (a crest and a groove a ring at full detail), a swollen foot ----
  let T: V = [0, 0, 0], A: V = UP, tp: V[] = [], tr0: number[] = [];
  const fib = st.fibre ?? 0;
  if (H > 0.05) {
    const gap = Math.max(0.04, R * 0.55), ringed = st.rings > 0 && d >= 0.4;
    // (a crest and a groove a ring at full detail; every other ring at the middle levels)
    const n = ringed ? 2 * Math.round(Math.min(200, H / gap) * (d >= 0.75 ? 1 : 0.5)) : Math.round(lerp(4, 24, d));
    const s = Array.from({ length: n + 1 }, (_, i) => (i / n) * H);
    const pts = march([0, -0.05, 0], h, (x) => st.lean * 30 * RAD * (1 - st.curve * smooth(0, H, x)) + tr.range(-0.02, 0.02), s);
    const groove = (i: number) => (ringed && i % 2 ? 1 : 0);
    const rad = s.map((x, i) => R * (1 - 0.25 * x / H) * (1 + st.swell * 0.9 * (1 - smooth(0, Math.min(1.2, 0.2 * H), x)) ** 2) * (1 - 0.07 * st.rings * groove(i)) * (1 + 2.2 * (st.bottle ?? 0) * smooth(0, 0.25, x / H) * (1 - smooth(0.3, 0.85, x / H))) * (1 + 0.9 * fib * smooth(0, H, x)));
    // (`fibre`: the fibre mat thickens toward the crown, so a windmill palm's trunk is wider at the top than the foot)
    // (`bottle`: a bottle palm's trunk, swollen from just above the foot and narrowing to a neck under the crown)
    tube(bark, pts, rad, d >= 0.4 ? 12 : d >= 0.2 ? 7 : 5, (i) => [X(pts[i][1]), 0, 0, 0], (i) => (0.55 + 0.45 * smooth(0, 1.5, s[i])) * (1 - 0.35 * st.rings * groove(i)));
    T = pts[n]; A = norm(sub(pts[n], pts[n - 1]));
    tp = pts; tr0 = rad.map((r, i) => r / (1 - 0.07 * st.rings * groove(i)));
  }
  // (the crown is grown upright at the origin and turned onto the trunk's top)
  const ax = norm(cross(UP, A), [1, 0, 0]), ang = Math.acos(clamp(dot(UP, A), -1, 1));
  const turn = (p: V) => rotate(p, ax, ang), x0 = X(T[1]);
  const fern = (F: number, Lf: number, arch: number, spread: number, dd: number, r: Random) => growFern({
    fronds: F, frondLength: Lf, arch, pinnaePairs: st.leaflets, pinnaLength: st.leafletLength, pinnaAngle: st.leafletAngle, taper: 0.7,
    bipinnate: 0, unfurl: 1, spread, seasonal: false, stipe: st.petiole, simple: false, trunk: 0,
  } as FernStructure, fo, dd, r);
  const put = (g: PlantGeometry, at: V, k: number, tint?: (t: number) => number, f = (p: V) => p) => {
    for (const [b, m] of [[bark, g.parts.bark], [leaves, g.parts.leaves]] as const)
      append(b, m, (p) => add(T, turn(add(f(p), at))), (n) => turn(f(n)), (w) => [x0, w[1], w[2], w[3] * k], tint);
  };
  // ---- fan fronds: a stalk, then a pleated fan of segments; `dead` hangs them down, browned ----
  const fans = (F: number, dead: number, r: Random) => {
    const half = cardHalfWidth(fo.leafShape, fo.leafAspect), dd = dead ? d * 0.5 : d;
    const S = Math.max(2, Math.round(st.leaflets * leafTrianglesAt(dd))), wide = Math.max(1, st.leaflets / S), rows = dd >= 0.45 ? 3 : 2;
    for (let k = 0; k < F; k++) {
      const fr = r.fork(`f${k}`), age = F > 1 ? 1 - k / (F - 1) : 1, a = k * GOLDEN + fr.range(-0.2, 0.2);
      const hh: V = [Math.cos(a), 0, Math.sin(a)], th = (dead ? 150 + 20 * fr.float() : lerp(8, 18 + 70 * st.spread, age ** 0.8)) * RAD, phase = fr.float();
      // (a dead leaf (Washingtonia's, Tomlinson 1990) breaks at the foot of its stalk and hangs straight down against the
      // trunk, its blade folded flat on the stem under the crown: so its stalk leaves the trunk's surface, not its
      // middle, runs nearly plumb and only a short foot of it shows above the blade, and the blade's face looks out from
      // the trunk. Before T-884 the stalk left the trunk's axis 10 to 30 degrees off plumb at full length, so each dead
      // leaf hung well out from the trunk as a brown tassel on a long thread.)
      const Lp0 = L * st.petiole, Lf = L - Lp0, Lp = dead ? Lp0 * 0.15 : Lp0, droop = dead ? 0 : st.arch * 40 * RAD * age;
      const sp = [0, 0.33, 0.66, 1].map((x) => x * Lp);
      const thd = dead ? (172 + 0.3 * (th / RAD - 150)) * RAD : th;
      const stalk = march(dead ? [hh[0] * R * 0.9, -0.1, hh[2] * R * 0.9] : [0, 0, 0], hh, (x) => thd + droop * (x / Lp) ** 1.5, sp).map((p) => add(T, turn(p)));
      tube(bark, stalk, [0.012, 0.01, 0.008, 0.007].map((r) => r * L), 3, (i) => [x0, (i / 3) * 0.45, phase, 0], () => 0.6);
      const E = stalk[3], t = norm(sub(stalk[3], stalk[2])), face0 = norm(cross(cross(t, UP), t), UP);
      const face = dead ? turn(hh) : dot(face0, UP) < 0 ? scale(face0, -1) : face0, span = (dead ? 120 : 200) * RAD;
      for (let q = 0; q < S; q++) {
        const f = S > 1 ? q / (S - 1) - 0.5 : 0, dir = norm(add(rotate(t, face, f * span), face, 0.15)), Ls = Lf * (1 - 0.35 * (2 * f) ** 2) * fr.range(0.92, 1.05);
        const pf = scale(face, q % 2 ? 1 : -1), side = scale(norm(cross(dir, face)), wide);
        // (the segments' outer halves hang a little, the older fronds' more)
        const sag = (0.1 + 0.25 * age * st.arch) * Ls * (1 - dead);
        atlasLeaf(leaves, rows, Ls, half, 0.35, (v) => add(add(E, dir, Ls * v), UP, -sag * smooth(0.3, 1, v) * v), () => pf, () => side,
          { ...atlasCell(fr.float(), fr.float()), tint: fr.float() + dead * 1023, occ: (v) => lerp(0.55, 1, age) * (0.8 + 0.2 * v) * (1 - 0.3 * dead), wind: (v): Wind => [x0, 0.45 + 0.55 * v, phase, 0.6 * v * (1 - 0.7 * dead)] });
      }
    }
  };
  const feather = st.frondType === 'feather';
  // (`plane`: a traveller's palm's two-ranked (distichous) leaves (Tomlinson 1990), all in one flat fan: each frond
  // grown alone, then turned so its tip direction lies in the x-y plane, spread evenly across the fan, and its blade
  // faces along z)
  if (feather && st.plane) for (let k = 0; k < st.fronds; k++) {
    const g = fern(1, L, st.arch, st.spread, d, rng.fork(`p${k}`)), P = g.parts.leaves!.positions;
    let u = UP, far = 0;
    for (let i = 0; i < P.length; i += 3) { const p: V = [P[i], P[i + 1], P[i + 2]], l = Math.hypot(...p); if (l > far) { far = l; u = scale(p, 1 / l); } }
    const w = norm(cross(UP, u), [1, 0, 0]), n = cross(u, w), b = Math.PI * (0.5 + st.plane * (k / Math.max(1, st.fronds - 1) - 0.5) * 0.92);
    const u1: V = [Math.cos(b), Math.sin(b), 0], w1: V = [-u1[1], u1[0], 0], n1 = cross(u1, w1);
    put(g, [0, -0.03, 0], 1, undefined, (p) => add(add(scale(u1, dot(p, u)), w1, dot(p, w)), n1, dot(p, n)));
  }
  else if (feather) put(fern(st.fronds, L, st.arch, st.spread, d, rng.fork('crown')), [0, -0.03, 0], 1);
  else fans(st.fronds, 0, rng.fork('crown'));
  // (a skirt of dead fronds hanging below the crown; their tint's season code says fully turned and browned)
  if (st.skirt > 0) {
    if (feather) put(fern(st.skirt, L * 0.8, 1, 1, d * 0.5, rng.fork('skirt')), [0, -0.12 - R, 0], 0.3, (t) => (t % 1) + 1023);
    else fans(st.skirt, 1, rng.fork('skirt'));
  }
  // (fruit: coconuts, in two or three bunches hanging among the leaf bases just under the crown (Tomlinson 1990),
  // each nut an ovoid a little longer than wide, tipped out from the stem, outside the trunk's top, in the petal part's
  // fruit colour (tint 1: surface.centre). Before T-884 they were centred less than a nut's width from the trunk's
  // axis and drawn in bark: half inside the trunk and the colour of it, so none showed.)
  const fr = rng.fork('fruit'), size = Math.max(0.09, R * 0.75), rt = R * 0.8, groups = Math.min(3, Math.max(1, Math.round(st.fruit / 4))), ga = fr.float() * 2 * Math.PI;
  for (let k = 0; k < st.fruit; k++) {
    const g = k % groups, j = Math.floor(k / groups), a = ga + (g * 2 * Math.PI) / groups + (j % 2 ? 1 : -1) * Math.ceil(j / 2) * 0.55 * (size / (rt + size)) * 2 + fr.range(-0.1, 0.1);
    const r = rt + size * fr.range(0.95, 1.25), c = turn([r * Math.cos(a), -0.12 - size * (1 + (j % 2) * 1.3 + 0.4 * fr.float()), r * Math.sin(a)]);
    const o = turn([Math.cos(a), 0, Math.sin(a)]), axn = norm(add(UP, o, -0.5)), at = add(T, c);
    nut(petals, at, axn, size, 1.2, d >= 0.4 ? 8 : 5, d >= 0.4 ? 4 : 2, [x0, 0.15, 0, 0]);
  }
  if (tp.length) dress(st, fo, d, rng, tp, tr0, T, turn, X, bark, leaves, petals);
  const parts = { bark: bark.build(), leaves: leaves.build(), petals: petals.build() };
  const out: PlantGeometry['parts'] = { bark: parts.bark };
  if (parts.leaves.indices.length) out.leaves = parts.leaves;
  if (parts.petals.indices.length) out.petals = parts.petals;
  return assemble(out);
}

/** A closed tube without end caps along `pts`, its section `rad[i]` across and `rad[i] * squash` the other way, every
 * vertex given the uv height `v`, the tint `tint`, and occlusion and wind by ring. For the palm's petals part (fruit
 * stalks and the crownshaft, coloured by the petal material from uv height and tint) and the fibre trunk's stubs. */
function column(b: MeshBuilder, pts: V[], rad: number[], sides: number, v: number, tint: number, occ: (i: number) => number, wind: (i: number) => Wind, squash = 1, ref0?: V) {
  const n = pts.length, row = sides + 1, start = b.vertexCount;
  let ref = ref0 ?? perpendicular(norm(sub(pts[1], pts[0])));
  for (let i = 0; i < n; i++) {
    const t = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    ref = norm(add(ref, t, -dot(ref, t)), perpendicular(t));
    const bin = cross(t, ref), w = wind(i);
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
      const p = add(add(pts[i], ref, c * rad[i]), bin, s * rad[i] * squash), nr = norm(add(scale(ref, c * squash), bin, s));
      const k = b.vertex(p[0], p[1], p[2], nr[0], nr[1], nr[2], j / sides, v, w[0], w[1], w[2], w[3]);
      b.setOcclusion(k, occ(i)); b.setTint(k, tint);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < sides; j++) {
    const a = start + i * row + j, c = a + row;
    b.triangle(a, a + 1, c); b.triangle(a + 1, c + 1, c);
  }
}

/** One fruit, a small closed spheroid round `c`, `r` across and `r * long` along `ax`: a ring of `sides` at each of
 * two latitudes and a point at either pole. Tint 1, so the petal material gives it surface.centre. */
function berry(b: MeshBuilder, c: V, ax: V, r: number, long: number, sides: number, occ: number, wind: Wind) {
  const e = perpendicular(ax), f = cross(ax, e), start = b.vertexCount;
  const put = (p: V, n: V, v: number) => { const k = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0.5, v, ...wind); b.setOcclusion(k, occ); b.setTint(k, 1); };
  put(add(c, ax, -r * long), scale(ax, -1), 0.6);
  for (const z of [-0.5, 0.5]) for (let j = 0; j < sides; j++) {
    const a = (j / sides) * 2 * Math.PI + (z > 0 ? Math.PI / sides : 0), w = Math.sqrt(0.75), q = add(scale(e, Math.cos(a) * w), f, Math.sin(a) * w);
    put(add(add(c, q, r), ax, z * r * long), add(q, ax, z), z < 0 ? 0.8 : 1);
  }
  put(add(c, ax, r * long), ax, 1);
  const top = start + 2 * sides + 1;
  for (let j = 0; j < sides; j++) {
    const j1 = (j + 1) % sides, l0 = start + 1 + j, l1 = start + 1 + j1, u0 = start + 1 + sides + j, u1 = start + 1 + sides + j1;
    b.triangle(start, l1, l0); b.triangle(l0, l1, u0); b.triangle(l1, u1, u0); b.triangle(u0, u1, top);
  }
}

/** A coconut: a closed spheroid round `c`, `r` across and `r * long` along `ax`, `rings` latitudes of `sides` points
 * between its two poles, darker toward the stalk end. Tint 1 and u 0.5 as the berries' (the petal material's fruit:
 * surface.centre, its uv not cut away as a petal's outline). */
function nut(b: MeshBuilder, c: V, ax: V, r: number, long: number, sides: number, rings: number, wind: Wind) {
  const e = perpendicular(ax), f = cross(ax, e), start = b.vertexCount;
  const put = (p: V, n: V, v: number) => { const k = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0.5, v, ...wind); b.setOcclusion(k, lerp(0.6, 1, v)); b.setTint(k, 1); };
  put(add(c, ax, -r * long), scale(ax, -1), 0);
  for (let i = 1; i <= rings; i++) {
    const th = Math.PI * (1 - i / (rings + 1)), ca = Math.cos(th), sa = Math.sin(th);
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * 2 * Math.PI + (i % 2 ? Math.PI / sides : 0), q = add(scale(e, Math.cos(a)), f, Math.sin(a));
      put(add(add(c, q, r * sa), ax, r * long * ca), norm(add(scale(q, sa), ax, ca / long)), 1 - th / Math.PI);
    }
  }
  put(add(c, ax, r * long), ax, 1);
  const top = start + rings * sides + 1, ring = (i: number, j: number) => start + 1 + (i - 1) * sides + ((j + sides) % sides);
  for (let j = 0; j < sides; j++) {
    b.triangleFacing(start, ring(1, j + 1), ring(1, j), scale(ax, -1));
    b.triangleFacing(top, ring(rings, j), ring(rings, j + 1), ax);
    for (let i = 1; i < rings; i++) {
      const sh = i % 2 ? 1 : 0, a0 = ring(i, j), a1 = ring(i, j + 1), b0 = ring(i + 1, j - 1 + sh), b1 = ring(i + 1, j + sh);
      b.triangleFacing(a0, a1, b1, b.normalOf(a0)); b.triangleFacing(a0, b1, b0, b.normalOf(a0));
    }
  }
}

/**
 * The palm's optional dress, each from its own seeded stream so the plain palm is untouched: a fibre-wrapped trunk
 * (`fibre`), a thatch of dead fan leaves hanging flat down it (`thatch`), hanging fruit bunches (`bunches`) and a
 * crownshaft (`crownshaft`). `tp` and `tr` are the trunk's centre line and smooth radius (arc evenly spaced),
 * `T` its top, `turn` the crown's frame, `X` the wind's height share.
 *
 * Botany: Tomlinson, "The Structural Biology of Palms", 1990, and Dransfield et al., "Genera Palmarum", 2008. A
 * windmill palm's (Trachycarpus) leaf sheaths break down into a coarse fibre mat that stays wrapped round the
 * stem, each old leaf leaving its petiole base standing out of it. Washingtonia keeps its dead leaves: they fold
 * down against the stem and stay, shingled, as a thatch. A crownshaft (Roystonea) is the tube of the living leaves'
 * sheaths, smooth and green above the grey stem. Date and queen palms carry their fruit on branched
 * infructescences: a stout stalk from among the leaf bases arching out and down, ending in many hanging strands.
 */
function dress(st: PalmStructure, fo: Foliage, d: number, rng: Random, tp: V[], tr: number[], T: V, turn: (p: V) => V, X: (y: number) => number,
  bark: MeshBuilder, leaves: MeshBuilder, petals: MeshBuilder) {
  const n = tp.length - 1, H = st.height, R = st.trunkRadius, L = st.frondLength;
  // (the trunk's centre and radius at a share f of its length, and the way out from it at azimuth a)
  const at = (f: number): [V, number] => { const x = clamp(f, 0, 1) * n, i = Math.min(n - 1, Math.floor(x)), k = x - i; return [add(scale(tp[i], 1 - k), tp[i + 1], k), lerp(tr[i], tr[i + 1], k)]; };
  const out = (a: number): V => [Math.cos(a), 0, Math.sin(a)], tan = (a: number): V => [-Math.sin(a), 0, Math.cos(a)];
  // ---- the fibre mat: rings of ragged flaps of fibre, each hanging over the ring below; old petiole stubs ----
  const fib = st.fibre ?? 0;
  if (fib > 0) {
    // (at low detail fewer, longer rings of fewer, plainer flaps, so the mat thins with the leaves yet keeps its bulk)
    const r = rng.fork('fibre'), gap = Math.max(0.08, R * 0.9) * (d < 0.15 ? 2 : 1), rings = Math.max(3, Math.round(H / gap)), m = d < 0.15 ? 4 : Math.round(lerp(5, 9, d));
    const rows = d >= 0.75 ? 4 : d >= 0.3 ? 3 : 2, cols = d >= 0.75 ? 6 : d >= 0.3 ? 4 : d >= 0.15 ? 3 : 2;
    for (let k = 0; k < rings; k++) {
      const f0 = 1 - (k + 0.3) / rings, hang = (gap * (1.6 + 1.2 * fib)) / H;
      for (let q = 0; q < m; q++) {
        const a = ((q + 0.5 * (k % 2)) / m) * 2 * Math.PI + r.range(-0.2, 0.2), wd = ((2 * Math.PI) / m) * r.range(1.15, 1.45);
        // (a ragged foot: every other column a longer tuft of loose fibres, flaring away from the stem)
        const len = Array.from({ length: cols }, (_, j) => r.range(0.6, 1) * (j % 2 ? 1.35 : 1)), puff = r.range(0.3, 0.8) * fib, ph = r.float();
        strip(bark, rows, cols, (i, j) => {
          const u = i / (rows - 1), az = a + (j / (cols - 1) - 0.5) * wd, [c, rr] = at(f0 - hang * len[j] * u);
          return add(c, out(az), rr * (1.01 + puff * u * u + 0.1 * fib * Math.sin(Math.PI * u)));
        }, () => out(a), (i, j) => ({ u: j / (cols - 1), v: (f0 * H) - (i / (rows - 1)) * hang * H, wind: [X(at(f0)[0][1]), 0, ph, 0], occ: lerp(0.3, 0.95, i / (rows - 1)), tint: 0 }));
      }
      // (old leaves' petiole bases standing up and out of the mat on the upper half, broad and flat, more toward the
      // crown, where they make a ragged collar; each ring's at the golden angle)
      for (let e = 0; f0 > 0.5 && e < (f0 > 0.85 ? 3 : 1); e++) {
        const a = (k * 3 + e) * GOLDEN, [c, rr] = at(f0), o = out(a), dir = norm(add(o, UP, r.range(1, 2.2))), l = R * r.range(1.6, 3.2) * fib;
        const p0 = add(c, o, rr * 0.6), pts = [0, 0.5, 1].map((x) => add(p0, dir, x * (l + rr * 0.4)));
        column(bark, pts, [R * 0.55, R * 0.45, R * 0.3], d >= 0.5 ? 5 : 3, f0 * H, 0, (i) => 0.5 + 0.15 * i, () => [X(c[1]), 0, 0, 0], 0.3, tan(a));
      }
    }
  }
  // ---- the thatch: shingled tiers of dead, folded fan leaves hanging flat down the trunk below the crown ----
  const th = st.thatch ?? 0;
  if (th > 0) {
    const r = rng.fork('thatch'), half = cardHalfWidth(fo.leafShape, fo.leafAspect), Ls = L * (1 - st.petiole) * 0.95;
    const step = Ls * 0.36, top = 1, tiers = Math.max(1, Math.ceil((th * H - Ls * 0.4) / step) + 1), rows = d >= 0.75 ? 3 : 2;
    for (let t = 0; t < tiers; t++) {
      const f0 = top - (t * step) / H, [c0, r0] = at(f0), pad = R * 0.35 + Ls * (0.1 + 0.04 * t / tiers);
      const ring = 2 * Math.PI * (r0 + pad), m = Math.max(6, Math.round((ring / (Ls * clamp(fo.leafAspect, 0.1, 1) * 0.3)) * lerp(0.3, 1, d)));
      // (spaced by the painted leaf's width, a third of a card's: each hides the edges of its neighbours)
      for (let q = 0; q < m; q++) {
        const a = ((q + 0.5 * (t % 2)) / m) * 2 * Math.PI + r.range(-0.12, 0.12), o = out(a), lean = r.range(-0.12, 0.12), Lk = Ls * r.range(0.8, 1.05), ph = r.float();
        const down = norm(add(scale(UP, -1), tan(a), lean)), side = norm(cross(down, o));
        atlasLeaf(leaves, rows, Lk, half, 0.15, (v) => add(add(c0, o, r0 + pad + Lk * 0.22 * v), down, Lk * v), () => o, () => side,
          { ...atlasCell(r.float(), r.float()), tint: r.float() + 1023, occ: (v) => lerp(0.4, 0.8, v) * lerp(1, 0.8, t / tiers), wind: (v): Wind => [X(c0[1] - Lk * v), 0, ph, 0.05 * v] });
      }
    }
  }
  // ---- fruit bunches: a stout stalk arching out and down from under the crown, then many hanging strands of fruit ----
  const B = st.bunches ?? 0, x0 = X(T[1]);
  if (B > 0) {
    const r = rng.fork('bunch'), Lb = L * 0.22, fr = L * 0.0065, sides = d >= 0.4 ? 5 : 3, q = Math.sqrt(leafTrianglesAt(d)), strands = Math.max(3, Math.round(18 * q)), per = Math.max(2, Math.round(7 * q));
    // (fewer strands and fruit at lower detail, in step with the leaves)
    for (let k = 0; k < B; k++) {
      const a = k * GOLDEN + r.range(-0.3, 0.3), h: V = [Math.cos(a), 0, Math.sin(a)], ph = r.float();
      const s = [0, 0.25, 0.5, 0.75, 1].map((x) => x * Lb);
      const stalk = march([h[0] * R * 0.9, -0.1 - R * 0.6 - r.range(0, 0.25) * Lb, h[2] * R * 0.9], h, (x) => (55 + 110 * smooth(0, Lb, x)) * RAD, s).map((p) => add(T, turn(p)));
      const wind = (i: number): Wind => [x0, 0.2 + 0.1 * i, ph, 0];
      column(petals, stalk, [0.02, 0.018, 0.016, 0.014, 0.012].map((q) => q * L), sides, 0.8, 0, () => 0.8, wind);
      for (let j = 0; j < strands; j++) {
        const u = 0.45 + 0.55 * (j / Math.max(1, strands - 1)), seg = Math.min(3, Math.floor(u * 4)), w = u * 4 - seg;
        const o = add(scale(stalk[seg], 1 - w), stalk[Math.min(4, seg + 1)], w), az = j * GOLDEN;
        const dir = norm([Math.cos(az) * 0.3 + h[0] * 0.15, -1, Math.sin(az) * 0.3 + h[2] * 0.15]), ls = Lb * r.range(0.45, 0.75);
        const pts = [0, 0.5, 1].map((x) => add(o, dir, x * ls));
        column(petals, pts, [0.004, 0.0035, 0.003].map((q) => q * L), 3, 0.8, 0, () => 0.75, () => wind(4));
        for (let q = 0; q < per; q++) {
          const v = 0.2 + 0.8 * (q / (per - 1)), b = r.float() * 2 * Math.PI, e = perpendicular(dir), side = add(scale(e, Math.cos(b)), cross(dir, e), Math.sin(b));
          berry(petals, add(add(o, dir, v * ls), side, fr * 1.4), norm(add(dir, side, 0.5)), fr, 1.5, sides, 0.85 + 0.15 * r.float(), [x0, 0.6 + 0.2 * v, ph, 0.1]);
        }
      }
    }
  }
  // ---- the crownshaft: a smooth swollen sheath over the top of the trunk, in the petal colour ----
  const cs = st.crownshaft ?? 0;
  if (cs > 0) {
    const k = 8, f = Array.from({ length: k + 1 }, (_, i) => 1 - cs + (cs * i) / k), sides = d >= 0.4 ? 12 : d >= 0.2 ? 7 : 5;
    const pts = f.map((x) => at(x)[0]), rad = f.map((x, i) => at(x)[1] * (1.12 + 0.3 * Math.sin(Math.PI * Math.min(1, (i / k) * 1.3)) - 0.35 * smooth(0.75, 1, i / k)));
    pts.push(add(T, turn([0, 0.06 * L, 0]))); rad.push(rad[k] * 0.6);
    column(petals, pts, rad, sides, 0.9, 0, (i) => 0.75 + 0.2 * Math.min(1, i / k), (i) => [X(pts[i][1]), 0, 0, 0]);
  }
}
