// Mushrooms: caps on stems (single, scattered, or a tuft fused at one base), puffballs, and bracket fungi that shelve
// out from a host's side (on a stub of trunk of their own, `host`). Everything is one mesh (the `petals` part, shaded by
// @foliage/three's solid material); the tint marks what each vertex is: 0.6 cap, 0.7 stem, 0.8 gills, 0.9 a bracket,
// 1.1 a raised scale or wart, and for a bracket's host 0 its end grain and 0.235 its weathered wood. Each body's tint is
// moved by up to ±0.03 (still the same code): its age (younger lower), so the shader can age its colour body by body.
//
// Caps, rings and puffballs are surfaces of revolution (a lathe: a profile curve turned about the stem's axis), the
// cap's profile chosen by its shape, after the cap forms of field guides (Phillips, "Mushrooms", 1981: convex, flat,
// funnel-shaped, conical, bell-shaped, and the tall cylindrical cap of the shaggy ink cap, Coprinus comatus, whose rim
// flares, curls up and blackens as it deliquesces). A cap is one closed lathe: its top, the rim rolled under, the
// underside back in to the stem, so top and underside share the rim; its uv's u runs 0..1 over the top and past 1.5
// underneath (the shader draws gills, ridges or pores there). Gills are thin radial blades hung just below the
// underside. Habits, stems and surfaces after Phillips 1981 and Arora, "Mushrooms Demystified", 1986: the fused tufts
// of Hypholoma and Armillaria, the club stem and net of a bolete, the snakeskin stem of a parasol, the scales of
// Macrolepiota and Coprinus and the warts of Lycoperdon, the hoof of Fomes fomentarius with its concentric growth zones.
import { MeshBuilder, assemble, type MeshData, type PlantGeometry } from './geometry';
import type { Random } from './random';
import type { FungusStructure } from './recipe';
import { add, cross, lerp, norm, perpendicular, rotate, scale, smooth, sub, tube, RAD, UP, type V, type Wind } from './kit';
import { surfacePoints, waves, type SurfacePoint } from './attach';

const STILL: Wind = [0, 0, 0, 0];
const CAP = 0.6, STEM = 0.7, GILL = 0.8, BAND = 0.9, SCALE = 1.1, TAU = Math.PI * 2;
/** A profile point: radius, height along the axis, and the uv's u there. */
type P = [number, number, number];
/** A point on a lathe at a (fractional) profile row and an angle: position, normal, radius share of the widest. */
type At = (k: number, a: number) => [V, V, number];

/**
 * A lathe: the profile `prof` turned about `axis` through `at`, `sides` steps from angle `a0` to `a1` (a full turn by
 * default). `wobble(a)` (about 1) scales the outer radii at each angle and, by `wave`, lifts the rim. Normals come
 * from the profile's slope and face its right-hand side (outward for a profile that runs out over the top, round the
 * rim and back underneath). `tint` and `uv` may vary by row. Returns the surface as a function of row and angle.
 */
function lathe(b: MeshBuilder, at: V, axis: V, prof: P[], sides: number, tint: number | ((k: number) => number),
  o: { a0?: number; a1?: number; wobble?: (a: number) => number; wave?: number; occ?: (u: number) => number; ref?: V; uv?: (k: number, a: number) => [number, number] } = {}): At {
  const ref = o.ref ?? perpendicular(axis), bin = cross(axis, ref), a0 = o.a0 ?? 0, a1 = o.a1 ?? TAU, m = prof.length;
  const rmax = Math.max(1e-9, ...prof.map((p) => p[0])), start = b.vertexCount;
  // (the profile's direction at each row: the mean of its unit steps in and out, so a short step at a corner counts fully)
  const st = (a: P, c: P) => { const x = c[0] - a[0], y = c[1] - a[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
  const dir = prof.map((_, k) => { const s0 = st(prof[Math.max(0, k - 1)], prof[k]), s1 = st(prof[k], prof[Math.min(m - 1, k + 1)]); return [s0[0] + s1[0], s0[1] + s1[1]]; });
  const pt = (k: number, a: number): [V, V] => {
    const [r, h] = prof[k], radial = add(scale(ref, Math.cos(a)), bin, Math.sin(a)), w = o.wobble ? o.wobble(a) - 1 : 0, q = (r / rmax) ** 2;
    return [add(add(at, axis, h + w * rmax * (o.wave ?? 0) * q), radial, r * (1 + w * q)), norm(add(scale(radial, -dir[k][1]), axis, dir[k][0]), axis)];
  };
  for (let k = 0; k < m; k++) for (let j = 0; j <= sides; j++) {
    // (the last column on the first's exact angle, so a full turn closes on itself)
    const a = j === sides && a1 - a0 > 6.28 ? a0 : a0 + ((a1 - a0) * j) / sides, [p, n] = pt(k, a), uv = o.uv ? o.uv(k, a) : [prof[k][2], j / sides];
    const v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], ...STILL);
    b.setOcclusion(v, o.occ ? o.occ(prof[k][2]) : 1);
    b.setTint(v, typeof tint === 'number' ? tint : tint(k));
  }
  for (let k = 0; k < m - 1; k++) for (let j = 0; j < sides; j++) {
    const a = start + k * (sides + 1) + j, c = a + sides + 1;
    b.triangleFacing(a, a + 1, c, b.normalOf(a));
    b.triangleFacing(a + 1, c + 1, c, b.normalOf(a + 1));
  }
  return (k, a) => {
    const i = Math.min(m - 2, Math.floor(k)), f = k - i, [p0, n0] = pt(i, a), [p1, n1] = pt(i + 1, a);
    return [add(scale(p0, 1 - f), p1, f), norm(add(scale(n0, 1 - f), n1, f)), lerp(prof[i][0], prof[i + 1][0], f) / rmax];
  };
}

/**
 * Raised scales or warts on a lathe between rows `k0` and `k1`: `n` of them (spaced by area, and gathered by `zone`
 * toward row k1, the rim or a puffball's foot, for zone > 0, toward row k0, the centre, below 0), each a small three-sided pyramid of size `z` whose base
 * sinks a little into the surface. `curl` 0 a conical wart, 1 a flap lifted off the surface and turned back toward the
 * rim (the recurved scales of a shaggy ink cap or parasol). Pattern as Lycoperdon's spines and Macrolepiota's scales
 * (Phillips 1981); a cheap form of the scattered-primitive surface detail of Fowler, Meinhardt and Prusinkiewicz,
 * "Modeling seashells", 1992 (geometry placed by a density over a surface of revolution).
 */
function scatter(b: MeshBuilder, at: At, k0: number, k1: number, n: number, z: number, curl: number, zone: number, rng: Random, tint: number) {
  for (let i = 0, tries = 0; i < n && tries < n * 8; tries++) {
    const k = rng.range(k0, k1), a = rng.float() * TAU, [p, nn, rs] = at(k, a), u = (k - k0) / (k1 - k0);
    if (rng.float() > rs * Math.pow(zone > 0 ? u : 1 - u, Math.abs(zone) * 3)) continue;
    i++;
    const zz = z * rng.range(0.6, 1.3), d0 = sub(at(Math.min(k1, k + 0.05), a)[0], p), d = norm(add(d0, nn, -(d0[0] * nn[0] + d0[1] * nn[1] + d0[2] * nn[2])), perpendicular(nn)), s = cross(nn, d), c = add(p, nn, -zz * 0.15);
    const pts: V[] = [add(c, d, -zz * 0.55), add(add(c, d, zz * 0.35), s, zz * 0.5), add(add(c, d, zz * 0.35), s, -zz * 0.5), add(add(p, nn, zz * (0.95 - 0.5 * curl)), d, zz * curl)];
    const ids = pts.map((q, j) => {
      const m = j < 3 ? norm(add(scale(nn, 0.8), norm(sub(q, c)), 0.7)) : norm(add(nn, d, curl * 0.5));
      const v = b.vertex(q[0], q[1], q[2], m[0], m[1], m[2], u, j < 3 ? 0 : 1, ...STILL);
      b.setOcclusion(v, j < 3 ? 0.6 : 1); b.setTint(v, tint); return v;
    });
    for (let j = 0; j < 3; j++) b.triangleFacing(ids[j], ids[(j + 1) % 3], ids[3], add(b.normalOf(ids[j]), b.normalOf(ids[(j + 1) % 3])));
  }
}

/** How many scales cover a share `cover` of a surface of area `area` with scales of size `z`, at most `max`. */
const howMany = (cover: number, area: number, z: number, max: number) => Math.min(max, Math.round((cover * area * 0.6) / (z * z)));

/** A cap's top profile, centre (s 0) to rim (s 1): [radius share, height share of the cap's depth]. */
function capProfile(shape: string, s: number): [number, number] {
  switch (shape) {
    case 'flat': return [s, 0.35 * (1 - Math.pow(s, 4))];
    case 'funnel': return [s, -0.25 + 0.65 * Math.pow(s, 1.6) - 0.3 * smooth(0.85, 1, s)];
    case 'conical': return [Math.pow(s, 0.85), 1.5 * (1 - s)];
    case 'bell': return [Math.sin(s * Math.PI * 0.5) * 0.85, 2.2 * Math.cos(s * Math.PI * 0.5)];
    // (an egg-topped cylinder: rounded over the first third, then straight sides narrowing a little to the rim)
    case 'cylinder': { const k = Math.min(1, s / 0.3); return [Math.sin(k * Math.PI * 0.5) * (1 - 0.1 * s), s < 0.3 ? 2.24 + Math.cos(k * Math.PI * 0.5) : 3.2 * (1 - s)]; }
    // (a globe: a sphere's outline from its top down past its equator, closing under it to a narrow mouth round the
    // stem, an invented lantern or spore pod; with capDepth 1 as tall as it is wide)
    case 'globe': { const a = s * Math.PI * 0.8; return [Math.sin(a), 1 + Math.cos(a)]; }
    default: return [s, Math.pow(Math.cos(s * Math.PI * 0.5), 0.8)];
  }
}

/** One body of a tuft: where its stem stands and leans, the cap's axis, its age, cap size and stem height, and its own random. */
export interface FungusBody { base: V; dir: V; ax: V; top: V; age: number; cs: number; sh: number; tv: number; rng: Random }

/**
 * Places a tuft's bodies, leaning apart, each tried at up to twelve spots (each further out and more leant) until its
 * cap clears every cap placed before it: apart sideways by their radii, or one wholly above the other. A `tuft` habit
 * (a fused cluster) grows all stems from one base, leaving it steeply and curving up, the caps allowed to crowd and
 * overlap by up to almost half their radii.
 */
export function fungusBodies(s: FungusStructure, rng: Random): FungusBody[] {
  const n = Math.max(1, s.count), out: FungusBody[] = [], ball = s.form === 'puffball', tuft = s.habit === 'tuft', ov = tuft ? 0.55 : ball ? 0.84 : 1;
  // (a cap's reach sideways, its span in height widened by its tilt, and its middle: a tall cap leant moves it aside)
  const box = (f: FungusBody) => { const r = f.cs * (1.12 + s.irregular * 0.16), h = f.cs * (ball ? 1.2 : 1.6 * (s.capShape === 'bell' ? 2.2 : s.capShape === 'cylinder' ? 3.4 : s.capShape === 'globe' ? 1.3 : 1)), t = Math.sin(Math.acos(Math.min(1, f.ax[1]))) * r, c = add(f.top, f.ax, s.capShape === 'cylinder' ? h * 0.5 : 0); return [r, f.top[1] - f.cs * 0.3 - t, f.top[1] + h + t, c[0], c[2]]; };
  for (let k = 0; k < n; k++) {
    const r = rng.fork(`body${k}`), age = 1 - s.ageVary * Math.pow(r.float(), 1.3) * (k === 0 ? 0.2 : 1);
    const cs = s.capSize * lerp(ball ? 0.4 : 0.35, 1, age), sh = ball ? cs * 0.6 : s.stemHeight * lerp(0.45, 1, age) * r.range(0.85, 1.15);
    // (the tint's offset: the body's age, and a little by its number so that no two bodies share one)
    const tv = Math.max(-0.024, Math.min(0.024, 0.096 * (age - 0.75))) + (((k * 0.37) % 1) - 0.5) * 0.008;
    let f: FungusBody | null = null;
    for (let i = 0; i < (tuft ? 24 : 12); i++) {
      let a = r.float() * TAU, d = tuft ? cs * 0.15 * r.float() : n > 1 ? s.spread * lerp(k ? 0.4 : 0, 1, Math.sqrt(r.float())) * (1 + 0.4 * i) : 0;
      // (`circle`: the bodies stand on a ring `spread` in radius, a fairy ring: the mycelium grows outward from where it
      // began and fruits only at its living edge (Shantz and Piemeisel, "Fungus fairy rings in eastern Colorado", 1917))
      if (s.circle) { a = (k + a / TAU * s.circle) / n * TAU; d = s.spread * (1 + (d / s.spread - 0.7) * 0.15 + 0.1 * i); }
      const lean = Math.min(tuft ? 70 : 45, (n > 1 ? s.lean * lerp(tuft ? 0.6 : 0.3, 1, Math.min(1, k / 2)) : s.lean * 0.3) * r.range(0.6, 1.2) + i * (tuft ? 2 : 1)) * RAD;
      const base: V = [Math.cos(a) * d, ball ? 0 : -0.002, Math.sin(a) * d], dir = rotate(UP, norm([-Math.sin(a), 0, Math.cos(a)]), lean);
      // (a tuft's stem as a quadratic Bézier: out along its lean, then bending up, so the caps face up and out)
      const ax = tuft ? norm(add(scale(dir, 0.35), UP, 0.65)) : dir;
      const h = tuft ? sh * (1 + 0.04 * i * (i % 2 ? 1 : -1)) : sh;
      f = { base, dir, ax, top: add(add(base, dir, h * 0.5), ax, h * 0.5), age, cs, sh: h, tv, rng: r };
      const [fr, lo, hi, fx, fz] = box(f);
      if (out.every((g) => { const [gr, glo, ghi, gx, gz] = box(g); return Math.hypot(gx - fx, gz - fz) > (fr + gr) * ov || lo > ghi || glo > hi; })) break;
    }
    out.push(f!);
  }
  return out;
}

/** One mushroom: a stem from its base along a gently curving line, the cap seated on its top with the stem passing in. */
/** `fine`: 4 at full detail on a lone cap or a few, 2 at middling detail, 1 small or far: the gills' tiers (and above 1
 * the cap turned in half again as many steps as the rest); `detail` thins the scales */
function fruit(b: MeshBuilder, s: FungusStructure, f: FungusBody, rows: number, sides: number, fine: number, detail: number) {
  if ((s.pits ?? 0) > 0) return morel(b, s, f, rows, sides);
  const { base, dir, ax, top: top0, age, cs, sh, tv, rng } = f, shape = s.capShape, funnel = shape === 'funnel', noise = waves(rng.fork('rim'), 5, 2);
  // (giant: its stem flares into the cap at the top, the underside meeting it there)
  // (giant: 0 for every cap up to 0.5 m in radius, rising to 1 at 2.5 m. A mushroom as big as a tree cannot be a toy
  // scaled up: a column's girth must grow faster than its height to carry its own weight (McMahon, "Size and shape in
  // biology", Science, 1973: elastic similarity, diameter as length to the 3/2), so its stem is thicker in proportion,
  // buttressed at the foot, its heavy cap's edge sags, and its gills are fewer, deeper plates)
  const G = smooth(0.5, 2.5, cs);
  const sr0 = Math.max(0.0015, Math.min(cs * 0.6, cs * s.stemWidth * lerp(1.1, 1, age))), sr = G > 0 ? Math.min(cs * 0.7, sr0 * (1 + 0.9 * G * Math.min(1.5, Math.sqrt(sh / Math.max(0.1, cs))))) : sr0;
  const depth = cs * lerp(0.25, 1, s.capDepth) * (1 + (1 - age) * 0.6), thick = cs * (funnel ? 0.1 : 0.16), lift = funnel ? depth * 0.3 : 0;
  // (margin: wavy by `irregular`, lobed by `lobing`)
  const wobble = (a: number) => 1 + s.irregular * (funnel ? 0.2 : 0.12) * noise(Math.cos(a) * 1.5, Math.sin(a) * 1.5, 0) + (s.lobing ? 0.07 * (0.4 + s.irregular) * Math.sin(s.lobing * a + 2 * noise(Math.sin(a), 0, Math.cos(a))) : 0);
  // (an aged tall cap's rim flares out and curls up as it deliquesces)
  const ag = shape === 'cylinder' || shape === 'bell' ? s.ageing * smooth(0.6, 1, age) : 0;
  // Cap top, centre to rim; topAt(r) its height at radius r.
  const prof: P[] = [];
  // (a cylinder's or bell's rows bunched toward the crown, t^1.5, so its rounded top is a curve and not a cone)
  const tall = shape === 'cylinder' || shape === 'bell';
  for (let k = 0; k < rows; k++) { const t = tall ? (k / (rows - 1)) ** 1.5 : k / (rows - 1), [pr, ph] = capProfile(shape, t); prof.push([cs * pr * (1 + 0.35 * ag * t ** 4), lift + depth * (ph + 0.5 * ag * t ** 6) + thick * 0.5, t]); }
  // (a giant's margin sags under its own weight, the outer third bending down)
  if (G > 0) for (let k = 0; k < rows; k++) prof[k][1] -= G * cs * 0.16 * smooth(0.55, 1, prof[k][2]) ** 1.5;
  const topAt = (r: number) => prof.find((p) => p[0] >= r)?.[1] ?? prof[rows - 1][1];
  const [R, H] = prof[rows - 1], ru = R - thick * 0.45, hu = H - thick * 0.85;
  // (the rim rolled under; then the underside in to the stem, a little up into the cap, or down the stem for a funnel)
  prof.push([R + thick * 0.12, H - thick * 0.45, 1.2], [ru, hu, 1.4]);
  // (a giant's stem flares to srT at its top and ends there in a flat disc, not a dome, so its top stands just
  // inside the cap at that radius and the underside comes in to meet it, as a small cap's stem does)
  // (only where the old dome would show: a stem wider than the cap is thick over it, a broad flat cap's)
  const FT = G > 0 && sr > topAt(0) - topAt(sr) + thick * 1.5;
  const srT = sr * (1 + 0.35 * G);
  const tip = FT ? Math.max(-sh * 0.3, topAt(srT) - thick * 0.5) : Math.max(-sh * 0.3, Math.min(topAt(sr) - thick * 0.4, topAt(0) - sr - thick * 0.25));
  const inH = Math.min(tip, funnel ? -cs * 0.3 : lerp(hu, topAt(sr) - thick, 0.55));
  const under = (u: number): [number, number] => { const r = lerp(ru, FT ? srT * 0.98 : sr * 0.98 * (G > 0 ? 1 + 0.35 * G : 1), u); return [r, Math.min(topAt(r) - thick * 0.9, lerp(hu, inH, Math.sqrt(u)))]; };
  const nu = Math.max(rows > 3 ? 3 : 2, Math.round(rows * 0.6));
  for (let k = 1; k <= nu; k++) prof.push([...under(k / nu), 1.5 + (0.5 * k) / nu]);
  // Stem: a taper (a club, thickening to the foot, by `club`) with a bulb at the foot, cut at the ground (its foot only
  // 2 mm down: the stage's floor is see-through, so a deeper foot showed under it), bending gently, its last point
  // inside the cap; the cap's axis is the stem's
  // direction there. Along a quadratic Bézier from the base out along `dir` and round to `ax` (a straight line when
  // they are the same), bowed sideways by `bend` along one smooth arc (t squared: straight from the ground, curving
  // more toward the top, as a stem turns its cap toward the light), so the cap, seated square on the stem's top,
  // carries on the stem's own curve. (Before T-884 the bow was a half sine that came back to the straight line at the
  // top: the stem's visible length stood along `dir` and only its last, hidden segment hooked over, so the cap sat
  // tilted up to 20 degrees against the stem under it.)
  const n = Math.max(3, rows), wob = perpendicular(dir), bend = rng.range(-1, 1) * 0.12, foot = G > 0 ? add(base, UP, FT ? sr * Math.hypot(dir[0], dir[2]) * 1.1 + 0.004 : sr * 0.1) : base, top = add(top0, wob, sh * bend);
  const axis = norm(add(ax, wob, 2 * bend)), pts: V[] = [], rad: number[] = [], mid = add(base, dir, sh * 0.5);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), bz = add(add(scale(i ? base : foot, (1 - t) ** 2), mid, 2 * t * (1 - t)), top0, t * t);
    pts.push(i === n - 1 ? add(top, axis, tip) : add(bz, wob, sh * bend * t * t));
    rad.push(sr * (1 + 0.2 * (1 - t)) * (1 + s.club * 0.6 * (1 - t) ** 1.5) * (1 + s.bulb * 0.7 * Math.exp(-(((t - 0.1) / 0.13) ** 2))) * (G > 0 && (FT || i < n - 1) ? 1 + 0.35 * G * smooth(0.7, 1, t) : 1));
  }
  let from = b.vertexCount;
  if (sh > 0.002) {
    if (FT) { pts.push(add(pts[n - 1], axis, sr * 0.002)); rad.push(sr * 0.004); }
    tube(b, pts, rad, Math.max(6, Math.round(sides * 0.45)), () => STILL, (i) => lerp(0.55, 1, Math.min(1, i / (n - 1))));
    for (let i = from; i < b.vertexCount; i++) b.setTint(i, STEM + tv);
    if (G > 0) buttresses(b, base, dir, sr, sh, G, rng.fork('buttress'), Math.max(4, Math.round(sides * 0.2)), STEM + tv);
  }
  // (a ring, or skirt: a thin frill hanging from the stem just below the cap, sized by the stem; its profile leaves the
  // stem tangent to it, swells out in a smooth curve and hangs down, its lower edge turned a little back in, so it
  // reads as a soft membrane rather than a step. Above 0.7 a double ring: a thick upper collar over a second rim.)
  if (s.ring > 0 && sh > 0.01) {
    // (a giant's skirt sized by the stem it would have had, not the thickened one)
    const rk = G > 0 ? sr0 / sr : 1;
    const g = s.ring, at = add(top, axis, Math.min(inH, 0) - sh * 0.1), skirt = (a: number) => 1 + 0.15 * noise(Math.cos(a) * 3, 0, Math.sin(a) * 3);
    for (const [o, w] of g > 0.7 && detail > 0.15 ? [[0, 1], [-sr * 0.9, 0.7]] : [[0, 1]]) {
      const out = sr * (0.4 + g * 0.6) * w * rk, drop = sr * (0.9 + g * 1.4) * w * rk, rp: P[] = [];
      for (let k = 0; k <= 5; k++) { const t = k / 5; rp.push([sr * 0.97 + out * Math.sin(t * Math.PI * 0.5) ** 1.5, sr * 0.35 * (1 - t) - drop * t ** 1.4, t]); }
      rp.push([sr * 0.97 + out * 0.93, -drop * 1.04, 1]);
      lathe(b, add(at, axis, o), axis, rp, Math.max(6, Math.round(sides * 0.6)), STEM + tv, { wobble: skirt, wave: 0.6, occ: (u) => lerp(0.55, 0.8, u) });
    }
  }
  // (no blades when small or far: the shader's lines carry the gills there)
  const gills = funnel || s.hymenium !== 'gills' || detail < 0.15 ? 0 : Math.round(s.gills * Math.min(1, sides / 28)), ref = perpendicular(axis), bin = cross(axis, ref), rmax = R + thick * 0.12;
  // Cap: one closed lathe, the top's occlusion easing toward the rim, darker underneath.
  // (the cap, if it has gill blades, turned in half again as many steps as the rest: its underside, lit at a grazing angle under the rim, shows
  // each facet as a tooth of shadow when coarse)
  const cap = lathe(b, top, axis, prof, fine > 1 && gills ? Math.round(sides * 1.5) : sides, CAP + tv, { wobble, wave: funnel ? 0.5 : 0.15, occ: (u) => (u > 1.45 ? lerp(0.6, 0.3, u - 1.5) : lerp(1, 0.82, Math.min(1, u))) });
  if (s.scales > 0) {
    let area = 0;
    for (let k = 1; k < rows; k++) area += Math.PI * (prof[k][0] + prof[k - 1][0]) * Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]);
    const z = cs * s.scaleSize;
    scatter(b, cap, 0.4, rows - 0.6, howMany(s.scales, area, z, (900 * detail ** 1.3) / Math.max(1, s.count)), z, s.scaleCurl, s.scaleZone, rng.fork('scales'), SCALE + tv);
  }
  // Gills: thin radial blades under the underside, wobbled as the cap is. As in a real agaric (Phillips, "Mushrooms",
  // 1981: lamellae and the shorter lamellulae between them; Largent, "How to Identify Mushrooms to Genus I", 1977, for
  // gill attachment) the full-length gills run from the rim in to the stem, `gills` in number, and between each two of
  // them shorter ones in two tiers (one half-length, two quarter-length), all starting at the rim, so the underside
  // reads as fine radial lines four times as close at the rim as by the stem. Every blade's lower edge lies on one
  // smooth surface, the same depth `gd(u)` below the underside at the same distance in: nothing out at the rim, the
  // full (shallow) depth from a quarter of the way in, easing to a third of it where the gill meets the stem (adnexed),
  // so no blade hangs below its neighbours as a tooth. A short gill's inner end curves up into the underside. The
  // fine lines between are the shader's (uGills). Each blade is as occluded as the underside beside it, so it
  // shows as a line on it, not as a pale plate. (a funnel's or `ridges` underside, and pores, are the shader's alone)
  // (a giant's: two tiers at most, each blade up to three times as deep)
  const tiers = G > 0.3 ? Math.min(fine, 2) : fine, gd = (u: number) => Math.min(cs * 0.045, thick * 0.6) * (G > 0 ? 1 + 1.2 * G : 1) * smooth(0, 0.25, u) * (1 - (G > 0 ? 0.95 * smooth(0.55, 1, u) : 0.65 * smooth(0.7, 1, u)));
  for (let g = 0; g < gills * tiers; g++) {
    // (tier by position: every 4th the long gill, the middle one half-length, the other two a quarter)
    const m = g % tiers, u1 = m === 0 ? 0.97 : tiers === 4 && m !== 2 ? 0.3 : 0.55;
    // (each blade's normal leans down toward the underside's, so neighbouring gills shade alike instead of
    // alternating lit and dark wedges)
    const a = (g / (gills * tiers)) * TAU + rng.range(-0.1, 0.1) * 6.283 / (gills * tiers), out = add(scale(ref, Math.cos(a)), bin, Math.sin(a)), side = norm(add(scale(cross(axis, out), 0.5), axis, -0.85)), w = wobble(a) - 1;
    from = b.vertexCount;
    const G = m === 0 ? (fine > 1 ? 5 : 4) : u1 > 0.5 ? 3 : 2;
    for (let i = 0; i <= G; i++) {
      const u = lerp(0.03, u1, i / G), [r, h] = under(u), q = (r / rmax) ** 2, hh = h + w * rmax * (funnel ? 0.5 : 0.15) * q - thick * 0.06;
      const p = add(add(top, out, r * (1 + w * q)), axis, hh), d = m && i === G ? 0 : gd(u);
      for (const q2 of [p, add(p, axis, -d)]) { const v = b.vertex(q2[0], q2[1], q2[2], side[0], side[1], side[2], u, i / G, ...STILL); b.setOcclusion(v, lerp(0.6, 0.3, u)); b.setTint(v, GILL + tv); }
      if (i) { const c = from + i * 2; b.triangle(c - 2, c - 1, c); b.triangle(c - 1, c + 1, c); }
    }
  }
}

/**
 * A giant's buttressed foot: `G` (0..1) times five to seven flanges round the stem's foot, each a tapering root that
 * leaves the stem a fifth of the way up and runs out and down into the ground, as the plank buttresses of tall
 * rainforest trees carry their weight out (Mattheck, "Trees: The Mechanical Design", 1991). Tubes of four rings.
 */
function buttresses(b: MeshBuilder, base: V, axis: V, sr: number, sh: number, G: number, rng: Random, sides: number, tint: number) {
  // (round the foot in the ground's plane, rising along the stem's own direction there)
  const k = rng.int(5, 7), ph = rng.float() * TAU, ref: V = [1, 0, 0], bin: V = [0, 0, 1];
  for (let i = 0; i < k; i++) {
    const a = ph + (i + rng.range(-0.2, 0.2)) * (TAU / k), out = add(scale(ref, Math.cos(a)), bin, Math.sin(a)), up = Math.min(sh * 0.2, sr * (1 + 0.5 * G)) * rng.range(0.75, 1.1);
    const reach = sr * (0.5 + 0.6 * G) * rng.range(0.8, 1.2), r0 = sr * 0.45 * rng.range(0.85, 1.1);
    // (each a stout root: thick where it leaves the stem, its toe still almost half as thick, rounded off at the ground)
    const pts: V[] = [add(add(base, axis, Math.max(up, r0 * 1.1)), out, sr * 0.45), add(add(base, axis, Math.max(up * 0.5, r0 * 0.9)), out, sr * 0.75 + reach * 0.3), add(add(base, axis, Math.max(up * 0.2, r0 * 0.7)), out, sr * 0.9 + reach * 0.7), add(add(base, UP, r0 * 0.6), out, sr + reach)];
    const from = b.vertexCount;
    tube(b, pts, [r0, r0 * 0.8, r0 * 0.6, r0 * 0.42], sides, () => STILL, (j) => lerp(1, 0.55, j / 3));
    for (let j = from; j < b.vertexCount; j++) b.setTint(j, tint);
  }
}

/** A shelf of bracket fungus on a host at `at` (its normal the host's outward side): a half disc that stands out
 * level from the host, sunk a little into it, banded on top, its rim rolled under to a pored underside, all one
 * lathe; `size` its reach in metres. `hoof` (0..1; 0 the thin shelf a log wears): a hoof, as Fomes fomentarius
 * (Phillips 1981), thick where it grows from the host and thinning to a blunt margin, its top in ridged growth zones.
 * `wavy` (0..1): thinner, leathery, its margin lobed, as turkey tail's (Trametes versicolor, Phillips 1981). */
export function bracketShelf(b: MeshBuilder, at: SurfacePoint, size: number, rows: number, sides: number, rng: Random, hoof = 0, wavy = 0, rounded = 0) {
  if (rounded > 0) return cushion(b, at, size, rows, sides, rng, hoof, rounded);
  const out = norm([at.n[0], 0, at.n[2]], [0, 0, 1]), p0 = add(at.p, out, -size * (hoof ? 0.3 : 0.12)), noise = waves(rng.fork('shelf'), 5, 2);
  const tilt = rng.range(-0.1, 0.2), th = size * (hoof ? lerp(0.18, 0.7, hoof) : 0.2) * (1 - 0.7 * wavy), m = Math.max(3, hoof ? Math.round(rows * 1.6) : rows), prof: P[] = [];
  const a0 = -Math.PI / 2, a1 = Math.PI / 2, wobble = (a: number) => (1 + (hoof ? 0.2 : 0.12) * noise(a, 0, 0) + wavy * 0.1 * Math.sin(a * 9 + tilt * 40)) * Math.pow(Math.cos(a * 0.85), hoof ? 0.6 : 0.4);
  for (let k = 0; k < m; k++) {
    const s = k / (m - 1);
    // (a hoof's top leaves the host level, slopes gently, then rounds down steeply to the margin, stepped by a ridge
    // at each year's growth)
    prof.push([size * s, hoof ? th * (0.85 * (1 - 0.35 * s * s - 0.65 * smooth(0.4, 1, s)) + 0.035 * Math.sin(s * 25) * (1 - s) * s) - size * 0.1 * s : th * (1 - s * s) * 0.8 + tilt * size * s - size * 0.06 * smooth(0.8, 1, s), s]);
  }
  const [R, H] = prof[m - 1], rt = hoof ? Math.min(th, size * 0.07) : th;
  // (the margin: a hoof's thin, blunt growing edge, a shelf's thicker one; then the near-flat pore surface back in)
  prof.push([R + rt * 0.25, H - rt * 0.5, 1.2], [R * 0.97, H - rt, 1.4]);
  for (let k = 1; k <= 3; k++) prof.push([R * 0.97 * (1 - k / 3), lerp(H - rt, hoof ? H - rt - size * 0.06 : -th * 0.35, Math.sqrt(k / 3)), 1.5 + k / 6]);
  const n = Math.max(4, Math.round(sides)), t = BAND + rng.range(-0.03, 0.03), st = b.vertexCount;
  lathe(b, p0, UP, prof, n, t, { a0, a1, wobble, ref: out, occ: (u) => (u > 1.45 ? 0.45 : lerp(0.75, 1, Math.min(1, u))) });
  // (its two ends, against the host, closed by a fan from the middle of each end's profile)
  for (const j of [0, n]) {
    const ids = prof.map((_, k) => st + k * (n + 1) + j), e = j ? a1 : a0, w = wobble(e) - 1, rm = R + th * 0.12;
    const c = prof.reduce((m: V, [r, h]) => add(add(m, UP, h / prof.length), add(scale(out, Math.cos(e)), cross(UP, out), Math.sin(e)), (r * (1 + w * (r / rm) ** 2)) / prof.length), p0);
    const nn = scale(add(scale(out, -Math.sin(e)), cross(UP, out), Math.cos(e)), j ? 1 : -1), v = b.vertex(c[0], c[1], c[2], nn[0], nn[1], nn[2], 1.45, j / n, ...STILL);
    b.setOcclusion(v, 0.4); b.setTint(v, t);
    for (let k = 1; k < ids.length; k++) b.triangleFacing(ids[k - 1], ids[k], v, nn);
  }
}

/**
 * Where bracket fungi sit on a host (a grown log's or trunk's bark, or any mesh): `count` points on its sides (the
 * normal within about 27° of level) above the ground. Each point's `p` and `n` place a shelf (bracketShelf), or a
 * bracket recipe turned to face `n`, whose own origin is its attach point and which shelves out along +z.
 */
export function bracketsOn(host: PlantGeometry | MeshData, seed: number, count: number): SurfacePoint[] {
  const mesh = 'parts' in host ? host.parts.bark : host;
  return mesh ? surfacePoints(mesh, seed, count, (p, n) => Math.abs(n[1]) < 0.45 && p[1] > 0.06) : [];
}

/**
 * A morel's head (`pits` above 0; Morchella esculenta and M. elata, Phillips 1981; Arora 1986): a tall, blunt cone
 * fused to the stem at its foot, its surface a honeycomb of deep, vertically drawn-out pits between pale, sharp
 * ridges. The pits are real relief: the head is a lathe whose points are pushed in along the radius by a cellular
 * (Worley) pattern, after S. Worley, "A Cellular Texture Basis Function", SIGGRAPH 1996: cells on a jittered grid
 * round the head (wrapped in angle, stretched upward), the depth rising from 0 on the ridges, where the nearest two
 * cell centres are equally near (F2 - F1 = 0), to its full `pits` share of the cap's radius inside a cell. Normals
 * from the pushed surface's own slopes; occlusion and u fall in the pits, so they read dark under pale ridges. The
 * stem is a stout, pale, plain tube. `capShape` and the gills are not used. Its own streams.
 */
function morel(b: MeshBuilder, s: FungusStructure, f: FungusBody, rows: number, sides: number) {
  const { base, dir, top, cs, tv, rng } = f, axis = norm(f.ax), q = Math.min(1, Math.sqrt(1 / Math.max(1, s.count)));
  const S = Math.max(12, Math.round(sides * 1.75 * q)), R = Math.max(8, Math.round(rows * 4.4 * q)), Hc = cs * (1.6 + 1.4 * s.capDepth);
  const sr = Math.max(0.002, cs * s.stemWidth), ref = perpendicular(axis), bin = cross(axis, ref), pr = rng.fork('pits');
  // The stem: from the ground up into the head, a little wider at its foot.
  const from = b.vertexCount, sp: V[] = [], rr: number[] = [];
  for (let i = 0; i <= 4; i++) { const t = i / 4; sp.push(i === 4 ? add(top, axis, Hc * 0.15) : add(base, sub(top, base), t)); rr.push(sr * (1.12 - 0.12 * t) * (1 + s.bulb * 0.4 * (1 - t) ** 3)); }
  tube(b, sp, rr, Math.max(6, Math.round(S * 0.3)), () => STILL, (i) => lerp(0.55, 1, i / 4));
  for (let i = from; i < b.vertexCount; i++) b.setTint(i, STEM + tv);
  // The cells: `nc` round, `nr` up, every other row offset half a cell, each centre jittered.
  const nc = Math.max(6, Math.round(7 + 5 * (s.pits ?? 0))), nr = Math.max(3, Math.round((Hc / ((TAU * cs * 0.8) / nc)) * 0.75)), cells: [number, number][] = [];
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) cells.push([((c + 0.5 * (r % 2) + pr.range(-0.3, 0.3)) / nc) * TAU, (r + 0.5 + pr.range(-0.3, 0.3)) / nr]);
  const cellW = (TAU * cs * 0.8) / nc;
  const pit = (a: number, t: number) => {
    let f1 = Infinity, f2 = Infinity;
    for (const [ca, ct] of cells) {
      let da = Math.abs(a - ca) % TAU; if (da > Math.PI) da = TAU - da;
      const dd = Math.hypot(da * cs * 0.8, (t - ct) * Hc * 0.6);
      if (dd < f1) { f2 = f1; f1 = dd; } else if (dd < f2) f2 = dd;
    }
    return smooth(0, cellW * 0.3, f2 - f1) * smooth(0, 0.05, t) * (1 - smooth(0.88, 1, t));
  };
  const rad = (t: number) => cs * (0.85 + 0.15 * smooth(0, 0.2, t)) * Math.sqrt(Math.max(0, 1 - t ** 2.2));
  const P: V[] = [], D: number[] = [];
  for (let i = 0; i <= R; i++) for (let j = 0; j < S; j++) {
    const t = i / R, a = (j / S) * TAU, out = add(scale(ref, Math.cos(a)), bin, Math.sin(a)), d = pit(a, t);
    P.push(add(add(top, axis, Hc * t), out, Math.max(rad(t) * 0.25, rad(t) - cs * 0.17 * (s.pits ?? 0) * d ** 0.8)));
    D.push(d);
  }
  const at = (i: number, j: number) => P[Math.max(0, Math.min(R, i)) * S + ((j + S) % S)], v0 = b.vertexCount;
  for (let i = 0; i <= R; i++) for (let j = 0; j < S; j++) {
    const a = (j / S) * TAU, out = add(scale(ref, Math.cos(a)), bin, Math.sin(a));
    const n0 = cross(sub(at(i, j + 1), at(i, j - 1)), sub(at(i + 1, j), at(i - 1, j))), n = i === R ? axis : norm(n0[0] * out[0] + n0[1] * out[1] + n0[2] * out[2] < 0 ? scale(n0, -1) : n0, out);
    const p = P[i * S + j], d = D[i * S + j], v = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0.3 + 0.6 * (1 - d), j / S, ...STILL);
    b.setOcclusion(v, lerp(1, 0.3, d)); b.setTint(v, CAP + tv);
  }
  for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) {
    const a = v0 + i * S + j, c = v0 + i * S + ((j + 1) % S);
    b.triangleFacing(a, c, c + S, b.normalOf(a)); b.triangleFacing(a, c + S, a + S, b.normalOf(a));
  }
  // (the head's foot closed in to the stem, a narrow underside ring)
  const r0 = b.vertexCount, dn = scale(axis, -1);
  for (let j = 0; j < S; j++) { const a = (j / S) * TAU, p = add(add(top, axis, Hc * 0.02), add(scale(ref, Math.cos(a)), bin, Math.sin(a)), sr * 1.02), v = b.vertex(p[0], p[1], p[2], dn[0], dn[1], dn[2], 1.6, j / S, ...STILL); b.setOcclusion(v, 0.4); b.setTint(v, CAP + tv); }
  for (let j = 0; j < S; j++) { const a = v0 + j, c = v0 + ((j + 1) % S); b.triangleFacing(a, r0 + j, c, dn); b.triangleFacing(c, r0 + j, r0 + ((j + 1) % S), dn); }
  void dir;
}

/**
 * A rounded hoof (`rounded` above 0), the birch polypore's (Fomitopsis betulina, Phillips 1981): a smooth, kidney-
 * shaped cushion with no growth ridges, domed on top and thick at its foot, its margin a blunt rounded lip rolled
 * under and overhanging a flat, white pore surface. Coded as a cap (tint 0.6), so the shader draws it smooth in the
 * cap colour with pores in the gill colour underneath, not banded as a bracket. `hoof` thickens it.
 */
function cushion(b: MeshBuilder, at: SurfacePoint, size: number, rows: number, sides: number, rng: Random, hoof: number, rounded: number) {
  const out = norm([at.n[0], 0, at.n[2]], [0, 0, 1]), p0 = add(at.p, out, -size * 0.25), noise = waves(rng.fork('shelf'), 5, 2);
  const th = size * lerp(0.3, 0.55, hoof), m = Math.max(4, Math.round(rows * 1.4)), prof: P[] = [], tilt = rng.range(-0.05, 0.1);
  const a0 = -Math.PI / 2, a1 = Math.PI / 2, wobble = (a: number) => (1 + 0.08 * noise(a, 0, 0) + 0.06 * rounded * Math.cos(2 * a)) * Math.pow(Math.cos(a * 0.85), 0.45);
  // (the top: a dome, highest a third of the way out, falling to a thick rounded lip)
  for (let k = 0; k < m; k++) { const s2 = k / (m - 1); prof.push([size * s2, th * (0.75 + 0.25 * Math.sin(Math.PI * Math.min(1, s2 * 1.5))) * Math.sqrt(Math.max(0, 1 - s2 ** 3)) * (1 - 0.15 * rounded * s2) + tilt * size * s2, s2]); }
  const [R, H] = prof[m - 1], lip = th * 0.35 * (0.6 + 0.4 * rounded);
  prof.push([R + lip * 0.3, H - lip * 0.6, 1.2], [R - lip * 0.2, H - lip * 1.25, 1.4], [R - lip * 0.8, H - lip * 1.1, 1.5]);
  for (let k = 1; k <= 3; k++) prof.push([(R - lip * 0.8) * (1 - k / 3), H - lip * 1.1 - size * 0.04 * (k / 3), 1.5 + k / 6]);
  const n = Math.max(4, Math.round(sides)), t = CAP + rng.range(-0.02, 0.02), st = b.vertexCount;
  lathe(b, p0, UP, prof, n, t, { a0, a1, wobble, ref: out, occ: (u) => (u > 1.45 ? 0.55 : lerp(0.8, 1, Math.min(1, u))) });
  for (const j of [0, n]) {
    const ids = prof.map((_, k) => st + k * (n + 1) + j), e = j ? a1 : a0, w = wobble(e) - 1, rm = R + lip * 0.3;
    const c = prof.reduce((mm: V, [r, h]) => add(add(mm, UP, h / prof.length), add(scale(out, Math.cos(e)), cross(UP, out), Math.sin(e)), (r * (1 + w * (r / rm) ** 2)) / prof.length), p0);
    const nn = scale(add(scale(out, -Math.sin(e)), cross(UP, out), Math.cos(e)), j ? 1 : -1), v = b.vertex(c[0], c[1], c[2], nn[0], nn[1], nn[2], 1.45, j / n, ...STILL);
    b.setOcclusion(v, 0.4); b.setTint(v, t);
    for (let k = 1; k < ids.length; k++) b.triangleFacing(ids[k - 1], ids[k], v, nn);
  }
}

/**
 * Bracket rosettes (`rosette` above 0), turkey tail's (Trametes versicolor, Phillips 1981): the shelves gathered in
 * groups of `per` thin fans that spread from one spot like a half-open fan of cards, the middle one highest and
 * largest, the outer ones turned out to the sides, lower and smaller, overlapping; the groups in uneven tiers up and
 * round the host. Each fan is a `wavy` shelf (bracketShelf). Its own stream.
 */
function rosettes(b: MeshBuilder, s: FungusStructure, n: number, per: number, Hr: number, rows: number, sides: number, rng: Random) {
  for (let g = 0, k = 0; k < n; g++) {
    const gr = rng.fork(`r${g}`), th0 = gr.range(-1.2, 1.2), y0 = 0.025 + g * s.capSize * 0.55 + gr.range(0, 0.3) * s.capSize, m = Math.min(per, n - k), mid = (m - 1) / 2;
    for (let j = 0; j < m; j++, k++) {
      const r = gr.fork(`f${j}`), age = 1 - s.ageVary * Math.pow(r.float(), 1.3), off = m > 1 ? (j - mid) / Math.max(1, mid) : 0;
      const size = s.capSize * lerp(0.5, 1, age) * (1 - 0.35 * Math.abs(off)), yaw = off * 0.85 + r.range(-0.12, 0.12), th = th0 + yaw * 0.4;
      const y = y0 - Math.abs(off) * s.capSize * 0.22 + r.range(-0.04, 0.04) * s.capSize;
      const p: V = Hr > 0 ? [Math.sin(th) * Hr, y, (Math.cos(th) - 1) * Hr] : [th0 * s.spread + Math.sin(yaw) * size * 0.2, y, 0], nr: V = Hr > 0 ? [Math.sin(th + yaw), 0, Math.cos(th + yaw)] : [Math.sin(yaw), 0, Math.cos(yaw)];
      bracketShelf(b, { p, n: nr, tri: 0 }, size, rows, sides, r, Math.max(0.01, s.capDepth), s.wavy);
    }
  }
}

/** Grows a mushroom recipe. */
export function growFungus(s: FungusStructure, detail: number, rng: Random): PlantGeometry {
  const b = new MeshBuilder(1024, 1024, { tint: true }), n = Math.max(1, s.count);
  // (fewer rows and sides per body in a big tuft, and at lower detail)
  const q = Math.max(0.1, detail) ** 0.65 * Math.min(1, Math.sqrt(3 / n));
  const rows = Math.max(3, Math.round(9 * q)), sides = Math.max(6, Math.round(32 * q));
  let host: MeshData | null = null;
  if (s.form === 'bracket') {
    // (on its own stub of host trunk, `host` m in radius, standing behind z = 0 so its front face is the attach
    // plane: a barked snag (the `bark` part, so it wears the logs' bark material and packs: u round, v metres up), its
    // foot only 4 mm into the ground and no wider than the trunk, and its broken top a disc of end grain (the
    // `petals` part, tint 0, polar uv), as tall as the tiers need)
    // (`rosette`: the shelves gathered into rosettes of `per` fans each, `tiers` of them up the host)
    const ros = s.rosette ?? 0, per = ros > 0 ? Math.round(2 + 4 * ros) : 1, tiers = Math.ceil(n / per);
    const Hr = s.host, hh = 0.02 + (tiers - 1) * s.capSize * (ros > 0 ? 0.55 : 0.3) + s.capSize * (0.06 + 0.5 * lerp(0.18, 0.7, s.capDepth)) + (s.rounded ? s.capSize * 0.9 : 0), w = waves(rng.fork('host'), 5, 2);
    if (Hr > 0) {
      const bark = new MeshBuilder(256, 256), hs = Math.max(8, Math.round(sides * 0.75)), hr = Math.max(3, Math.round(rows * 0.7)), c: V = [0, 0, -Hr];
      const rad = (a: number, y: number) => Hr * (1 + 0.07 * w(Math.cos(a), Math.sin(a), 0) + 0.025 * w(Math.cos(a) * 3, y * 9 / Hr, Math.sin(a) * 3)) * (1 + 0.06 * Math.exp(-Math.max(0, y) / (0.4 * Hr)));
      for (let i = 0; i <= hr; i++) for (let j = 0; j <= hs; j++) {
        const y = lerp(-0.004, hh, i / hr), a = (j % hs) / hs * TAU, r = rad(a, y), v = bark.vertex(c[0] + Math.cos(a) * r, y, c[2] - Math.sin(a) * r, Math.cos(a), 0, -Math.sin(a), j / hs, y + 0.004, ...STILL);
        bark.setOcclusion(v, lerp(0.55, 1, smooth(0, 0.1, y)));
      }
      for (let i = 0; i < hr; i++) for (let j = 0; j < hs; j++) { const a = i * (hs + 1) + j, d = a + hs + 1; bark.triangleFacing(a, a + 1, d, bark.normalOf(a)); bark.triangleFacing(a + 1, d + 1, d, bark.normalOf(a + 1)); }
      // (the top: centre, a ring just inside the bark, and the bark's own top ring, so the disc meets it exactly)
      lathe(b, c, UP, [[0, hh + 0.006, 0], [Hr * 0.95, hh + 0.002, 0], [Hr, hh, 0]], hs, 0, { ref: [1, 0, 0], wobble: (a) => rad(a, hh) / Hr, uv: (k, a) => { const f = [0, 0.95, 1][k]; return [Math.cos(a) * f, Math.sin(a) * f]; } });
      host = bark.build();
    }
    if (ros > 0) { rosettes(b, s, n, per, Hr, rows, sides, rng.fork('rosettes')); return assemble(host ? { bark: host, petals: b.build() } : { petals: b.build() }); }
    for (let k = 0; k < n; k++) {
      // (shelves stacked up the host's face, each overlapping the one below, turned round the stub as they climb;
      // `wavy` ones crowd in uneven, overlapping tiers spread further round it, as turkey tail's do)
      const r = rng.fork(`body${k}`), age = 1 - s.ageVary * Math.pow(r.float(), 1.3) * (k === 0 ? 0.2 : 1);
      const size = s.capSize * lerp(0.5, 1, age), wv = s.wavy ?? 0, y = 0.02 + k * s.capSize * 0.3 * (1 - 0.6 * wv) + r.range(0, 0.12 + 1.3 * wv) * s.capSize, th = r.range(-0.75, 0.75) * (1 + wv);
      bracketShelf(b, Hr > 0 ? { p: [Math.sin(th) * Hr, y, (Math.cos(th) - 1) * Hr], n: [Math.sin(th), 0, Math.cos(th)], tri: 0 } : { p: [r.range(-1, 1) * s.spread, y, 0], n: [r.range(-0.3, 0.3), 0, 1], tri: 0 }, size, rows, sides, r, Math.max(0.01, s.capDepth), s.wavy, s.rounded);
    }
    return assemble(host ? { bark: host, petals: b.build() } : { petals: b.build() });
  }
  for (const f of fungusBodies(s, rng)) {
    if (s.form !== 'puffball') { fruit(b, s, f, s.capShape === 'cylinder' || s.capShape === 'bell' ? rows + 3 : rows, sides, n > 3 ? 1 : detail >= 0.9 ? 4 : detail >= 0.45 ? 2 : 1, detail); continue; }
    // (a puffball, after Lycoperdon perlatum (Phillips 1981; Arora 1986): a round head on a narrowed, pleated base like
    // an upturned pear, the base standing on the ground (its foot 3 mm in), the top raised in a low blunt point (the
    // umbo, where the pore opens); the warts on the head, where they show, thinning toward the base. The base is a stout
    // stalk under the head: below the equator the outline narrows steadily to just over half the head's width at the
    // foot, and is taller than the head's dome. (Before T-884 it narrowed only to 0.6 in a short lower half and the top
    // was pushed in, so each read as a white ball with a flat cut top.)
    const { cs, base, dir, rng: r } = f, noise = waves(r.fork('rim'), 5, 2), m = rows + 4, hgt = cs * 1.8 * (s.capDepth * 0.3 + 0.7), prof: P[] = [], LO = 0.85;
    for (let k = 0; k < m; k++) {
      const t = k / (m - 1), c = Math.cos(Math.PI * t), low = Math.max(0, -c), rr = k === m - 1 ? 0 : cs * (c < 0 ? 1 - 0.46 * smooth(0.1, 0.95, low) : Math.sin(Math.PI * t));
      prof.push([rr, hgt * (c < 0 ? LO : 0.5) * c + cs * 0.06 * (1 - smooth(0, 0.45, rr / cs)) * (1 - smooth(0.2, 0.4, t)), t]);
    }
    const ball = lathe(b, add(base, UP, hgt * LO - 0.003), dir, prof, sides, CAP + f.tv, { wobble: (w) => 1 + s.irregular * 0.1 * noise(Math.cos(w), Math.sin(w), 0), occ: (u) => lerp(1, 0.55, smooth(0.6, 0.9, u)) });
    if (s.scales > 0 && detail > 0.15) { const z = cs * s.scaleSize; scatter(b, ball, 0.2, (m - 1) * 0.62, howMany(s.scales, 7 * cs * cs, z, (1100 * detail ** 1.3) / n), z, s.scaleCurl, s.scaleZone, r.fork('scales'), SCALE + f.tv); }
  }
  return assemble({ petals: b.build() });
}
