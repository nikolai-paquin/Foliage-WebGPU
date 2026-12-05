// Leaf litter: fallen leaves lying on the ground, as a loose scatter, a wind-blown drift or a heaped pile.
//
// Each leaf is one card on the leaf atlas (a single-leaf cell, so maple litter shows the recipe's maple leaf), lying
// nearly flat at a seeded yaw with a little tilt; a dry one curls its edges up (a card of two columns, so four
// triangles in place of two). Placement is rejection sampling against a density field: an irregular edge that thins
// out (three seeded sine waves on the radius, as the lawn's edge in @foliage/three's layout) times a sum of Gaussian
// clumps, where the wind would have gathered them. A pile is leaves layered over a low dome (h = H (1 - r²/R²)^0.75,
// lumpy), each laid along the dome's slope, the buried ones darker (occlusion) and still in the wind, a few slid off
// its foot. Colours come from the leaf shader's season code on each leaf's tint (tree.ts leafSeason): the turn
// toward surface.autumn, then browning, with some still green.
// Wind attribute: x 0 (litter does not bend from a root), y the leaf's looseness (1 on top, 0 buried: the shader
// lifts loose leaves in the wind and pushes them from the pointer), z a per-leaf phase, w the flutter weight, rising
// from the stem to the tip.
import { MeshBuilder, assemble, type PlantGeometry } from './geometry';
import { add, atlasCell, cardHalfWidth, clamp, cross, dot, lerp, norm, perpendicular, rotate, scale, smooth, strip, UP, type V } from './kit';
import type { Random } from './random';
import type { Foliage, LitterStructure } from './recipe';
import { growMat } from './mat';

/** The most triangles a litter layer grows (the gate's cap for the kind). */
export const LITTER_TRIANGLES = 30000;
const TAU = Math.PI * 2;

/** Builds one thick, cupped petal: a spoon (narrow at its base, widest past the middle, round at its tip) as a top
 * and an underside `thickness` apart, joined by a rim; cupped up, or turned over and cupped down. Atlas cell u0, v0. */
type PetalLook = { u0: number; v0: number; cell: number; loose: number; phase: number; occ: number; tint: number };
let petal: (S: V, dr: V, sd: V, fc: V, L: number, W: number, down: boolean, deep: number, k: PetalLook) => void;

export function growLitter(st: LitterStructure, fo: Foliage, detail: number, rng: Random, season: number): PlantGeometry {
  // (a ground mat, moss, lichen or a cushion plant: its own builder, mat.ts, from its own random streams)
  if (st.form === 'mat') return growMat(st, fo, detail, rng, LITTER_TRIANGLES);
  const R = st.radius, H = st.height, form = st.form;
  // (fewer, larger leaves at a lower detail, so the carpet keeps its cover; flat cards only below 0.3)
  // (less a few: the outermost leaves are kept besides; the vertical stays that of full detail, the leaves only
  // larger across)
  const want = Math.max(8, Math.floor(st.leaves * clamp(detail, 0.02, 1)));
  const b = new MeshBuilder(want * 6, want * 4, { tint: true });
  // (a thick petal, magnolia's: 4 rows of 5 across, a top and an underside, and a rim of 14 quads: 76 triangles)
  petal = (S, dr, sd, fc, L, W, down, deep, k) => {
    const R = 4, Cc = 5, T = 0.1 * W, sg = down ? -1 : 1, lift = down ? W * 0.45 * deep + L * 0.07 : 0;
    const wOf = (t: number) => 0.3 + 0.7 * Math.sin(Math.PI * (0.12 + 0.75 * t));
    const pt = (i: number, j: number, side: number): V => {
      const t = i / (R - 1), x = (j / (Cc - 1)) * 2 - 1, w = wOf(t), h = sg * (x * x * w * W * 0.45 * deep + (2 * t - 1) ** 2 * L * 0.07) + lift + side * T;
      return add(add(add(S, dr, L * t), sd, x * w * W), fc, h);
    };
    let low = Infinity;
    for (let i = 0; i < R; i++) for (let j = 0; j < Cc; j++) low = Math.min(low, pt(i, j, 0)[1]);
    const up = Math.max(0, 0.003 - low), at = (i: number, j: number, side: number) => add(pt(i, j, side), UP, up);
    const look = (i: number, j: number) => { const t = i / (R - 1), x = (j / (Cc - 1)) * 2 - 1; return { u: k.u0 + k.cell * (0.5 + x * wOf(t) * 0.45), v: k.v0 + k.cell * (0.05 + 0.9 * t), wind: [0, k.loose, k.phase, t * k.loose * 0.8] as [number, number, number, number], occ: k.occ, tint: k.tint }; };
    strip(b, R, Cc, (i, j) => at(i, j, 1), () => fc, look);
    strip(b, R, Cc, (i, j) => at(i, j, 0), () => scale(fc, -1), (i, j) => ({ ...look(i, j), occ: k.occ * 0.8 }));
    const ring: [number, number][] = [];
    for (let j = 0; j < Cc; j++) ring.push([0, j]);
    for (let i = 1; i < R; i++) ring.push([i, Cc - 1]);
    for (let j = Cc - 2; j >= 0; j--) ring.push([R - 1, j]);
    for (let i = R - 2; i >= 0; i--) ring.push([i, 0]);
    const mid = pt((R - 1) / 2, (Cc - 1) / 2, 0);
    strip(b, ring.length, 2, (n, s) => at(ring[n][0], ring[n][1], s), (n) => { const p = pt(ring[n][0], ring[n][1], 0); return norm([p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]]); }, (n) => look(ring[n][0], ring[n][1]));
  };
  const half = cardHalfWidth(fo.leafShape, fo.leafAspect);
  // (needles: the card's texture drawn in toward the painted needle, so a needle lying on the ground is thick enough
  // to read as one, not a hairline)
  const uSpan = fo.leafShape === 'needle' ? 0.3 : 1;
  const shapeRng = rng.fork('shape');
  const waves = [2, 3, 5].map((f) => ({ f, p: shapeRng.float() * TAU, a: shapeRng.range(0.05, 0.12) * (0.3 + st.edge) }));
  const rim = (a: number) => 1 + waves.reduce((s, w) => s + w.a * Math.sin(w.f * a + w.p), 0);
  // (`clumping` past 0.8 gathers the leaves into a few drifts, where wind and rain left them, three tight dense patches
  // with bare ground between them and only stragglers there; below it, the even many-clumped field)
  const drifts = smooth(0.8, 0.9, st.clumping);
  const clumps = Array.from({ length: Math.round(lerp(3 + 5 * st.clumping, 3, drifts)) }, () => {
    const a = shapeRng.float() * TAU, r = Math.sqrt(shapeRng.float()) * 0.75;
    return { x: Math.cos(a) * r, z: Math.sin(a) * r, s: shapeRng.range(0.18, 0.4) * (1 - 0.35 * drifts), w: shapeRng.range(0.6, 1) };
  });
  // (drifts lie apart: each turned a third of the way round from the last, out from the middle, so they do not merge)
  if (drifts > 0.5) clumps.forEach((c, k) => { const a = Math.atan2(clumps[0].z, clumps[0].x) + (k * TAU) / clumps.length, r = 0.45 + 0.25 * c.w; c.x = Math.cos(a) * r; c.z = Math.sin(a) * r; });
  // (the density at a point in units of the radius: the clumps, thinning out to the wobbly edge)
  // (a drift is a windrow, not a round heap: about three times as long as wide, across the wind (all near one
  // heading, `bendP`), bowed, its edge ragged by a few sine waves round it, as leaves banked against a kerb or a
  // tussock; and a light scatter of stragglers over the bare ground between)
  const lobe = (x: number, z: number, c: (typeof clumps)[0], k: number) => {
    if (drifts <= 0.5) return ((x - c.x) ** 2 + (z - c.z) ** 2) / (c.s * c.s);
    const t = bendP + (c.w - 0.8) * 1.6 + k, dx = x - c.x, dz = z - c.z, u = (dx * Math.cos(t) + dz * Math.sin(t)) / (c.s * 1.5);
    const v = (dz * Math.cos(t) - dx * Math.sin(t)) / (c.s * 0.45) - 0.9 * u * u, a = Math.atan2(v, u);
    return (u * u + v * v) / (1 + 0.3 * Math.sin(5 * a + 9 * c.w) + 0.18 * Math.sin(11 * a + k * 7) + 0.12 * Math.sin(23 * u));
  };
  const field = (x: number, z: number) => {
    const g = clumps.reduce((s, c, k) => s + c.w * Math.exp(-lobe(x, z, c, k)), 0);
    const e = rim(Math.atan2(z, x)), d = Math.hypot(x, z);
    return ((1 - st.clumping) * (1 - 0.8 * drifts) + 0.05 * drifts + st.clumping * Math.min(1, g)) * (1 - smooth(e * (1 - 0.55 * st.edge) - 0.05, e, d));
  };
  // (the pile's dome and its lumps)
  const lumps = clumps.map((c) => ({ ...c, a: shapeRng.range(-0.12, 0.18) }));
  const dome = (x: number, z: number) => {
    const q = 1 - (x * x + z * z) / (rim(Math.atan2(z, x)) ** 2 * 0.95);
    if (q <= 0) return 0;
    return H * Math.pow(q, 0.75) * (1 + lumps.reduce((s, c) => s + c.a * Math.exp(-((x - c.x) ** 2 + (z - c.z) ** 2) / (c.s * c.s)), 0));
  };
  // (a drift: a windrow along x, `stretch` times as long as wide, gently curved, its ridge a low mound)
  const bendP = shapeRng.float() * TAU, wide = 1 / st.stretch;
  const drift = (x: number) => 0.18 * Math.sin(x * 2.2 + bendP);
  const ridge = (x: number, z: number) => {
    const across = (z - drift(x)) / (wide * Math.max(0.15, 1 - x * x) ** 0.5);
    return H * 0.35 * Math.exp(-across * across * 2.2) * Math.max(0, 1 - x * x);
  };

  const pr = rng.fork('leaves');
  const tilt = st.tilt * 0.6, wintry = smooth(0.7, 1, season), fasc = Math.max(1, Math.round(st.fascicle ?? 1));
  const q = (x: number) => Math.round(clamp(x, 0, 1) * 31);
  // Every leaf of full detail is drawn first (so every level shows the same leaves), then a lower level keeps an
  // even share of them and the outermost ones, which hold its outline.
  const leaves: { at: V; top: number; tris: number; build: (grow: number) => void }[] = [];
  let tris = 0;
  // (round 25: `thick` petals, cupped spoons with a thickness, their cup up or down from their own stream, flat cards
  // below detail 0.3 so a far level keeps every petal and its outline; `ball`, a tumbleweed in place of the leaves)
  const th = st.thick ?? 0, tk = th ? rng.fork('thick') : rng, ball = st.ball ?? 0, PT = detail < 0.3 ? 2 : 76;
  for (let tries = 0; leaves.length < (ball ? 0 : st.leaves) && tries < st.leaves * 40; tries++) {
    // Where: a point in units of the radius, kept by the density field.
    let x: number, z: number, keep: number, y = 0, n: V = UP, buried = 0, slid = false;
    if (form === 'drift') {
      x = pr.range(-1.15, 1.15); z = drift(x) + pr.gaussian(0, wide * 0.55) * Math.max(0.1, 1 - x * x) ** 0.5;
      keep = (1 - smooth(0.75, 1.15, Math.abs(x))) * (0.35 + 0.65 * Math.min(1, ridge(x, z) / (H * 0.25 + 1e-6))) * (0.6 + 0.4 * field(x * 0.5, z));
    } else if (form === 'pile') {
      slid = pr.chance(0.04 + 0.2 * st.slide);
      const a = pr.float() * TAU, r = slid ? pr.range(0.9, 1.45) : Math.sqrt(pr.float()) * 1.02;
      x = Math.cos(a) * r * rim(a); z = Math.sin(a) * r * rim(a); keep = 1;
    } else {
      x = pr.range(-1.25, 1.25); z = pr.range(-1.25, 1.25); keep = field(x, z);
    }
    if (pr.float() >= keep) continue;
    // How high, and along what: the mound's surface and its slope, a leaf's thickness per layer under it.
    const h = form === 'pile' ? dome : form === 'drift' ? ridge : null;
    if (h) {
      const e = 0.02, top = h(x, z);
      const gx = (h(x + e, z) - h(x - e, z)) / (2 * e * R), gz = (h(x, z + e) - h(x, z - e)) / (2 * e * R);
      n = norm([-gx, 1, -gz]);
      buried = top > 0.01 ? Math.abs(pr.gaussian(0, 0.35)) * Math.min(top, 0.06) : 0;
      y = Math.max(0, top - buried);
    }
    y += 0.006 + pr.float() * 0.006;
    // The leaf: its size, its curl, the way it lies.
    const L0 = fo.leafSize * (1 + pr.range(-1, 1) * (fo.sizeVary ?? 0.2)) * (slid ? 0.95 : 1);
    const curl = pr.chance(st.curl * 0.6);
    if ((tris += th ? PT : curl ? 4 : 2) > LITTER_TRIANGLES) break;
    const down = th ? tk.chance(0.4) : false, deep = th ? tk.range(0.5, 1) : 0;
    const yaw0 = form === 'drift' ? pr.gaussian(0, 0.9) + (pr.chance(0.5) ? Math.PI : 0) : pr.float() * TAU;
    const axis: V = [Math.cos(pr.float() * TAU), 0, Math.sin(pr.float() * TAU)];
    const face = norm(rotate(n, norm(axis), pr.range(0, tilt) + (slid ? 0.25 : 0) + (curl ? 0.2 : 0)));
    // (a fascicle: needles fallen still joined at the sheath, splayed in a narrow V from one foot)
    for (let f = 0; f < fasc; f++) {
    if (f > 0 && (tris += curl ? 4 : 2) > LITTER_TRIANGLES) break;
    const yaw = yaw0 + (fasc > 1 ? (f / (fasc - 1) - 0.5) * 0.38 : 0);
    let dir: V = [Math.cos(yaw), 0, Math.sin(yaw)];
    dir = norm(add(dir, face, -dot(dir, face)));
    const P: V = fasc > 1 ? add([x * R, y, z * R], dir, L0 * 0.5) : [x * R, y, z * R];
    const cup0 = curl ? half * pr.range(0.35, 0.8) : half * pr.range(0, 0.12), roll0 = curl ? pr.range(0.05, 0.25) : 0;
    // Its colour (the season code on its tint), its shade and how loose it lies.
    const green = pr.chance(st.green);
    const turn = green ? 0 : pr.chance(0.15) ? pr.range(0.45, 0.85) : 1;
    const brown = green ? pr.range(0, 0.12) : st.brown + pr.gaussian(0, 0.22) + (curl ? 0.35 : 0) + 0.4 * wintry;
    const tint = pr.float() * 0.99 + q(turn) + 32 * q(brown);
    const depth = form === 'pile' ? clamp(buried / 0.05, 0, 1) : 0;
    const low = form === 'pile' ? smooth(0, H * 0.5, y) : 1;
    const occ = clamp((form === 'scatter' ? 0.78 + 0.22 * (y - 0.006) / 0.006 : 0.35 + 0.65 * (1 - depth)) * (0.82 + 0.18 * low), 0.25, 1);
    const loose = depth > 0.25 ? 0 : 1, phase = pr.float();
    const { u0, v0, cell } = atlasCell(pr.float(), pr.float());
    const lean = Math.sqrt(Math.max(0, 1 - dot(face, n) ** 2));
    leaves.push({ at: P, top: y + L0 * (cup0 + roll0 + 0.5 * lean), tris: th ? PT : curl ? 4 : 2, build: (grow) => {
    const cols = curl ? 3 : 2, L = L0 * grow, cup = cup0 * L0, roll = roll0 * L0;
    // (a larger leaf lies flatter, so it stands no higher than the one it stands for)
    const fc = norm(add(scale(n, 1 - 1 / grow), face, 1 / grow)), dr = norm(add(dir, fc, -dot(dir, fc))), sd = norm(cross(fc, dr));
    const S = add(P, dr, -L * 0.5);
    const corner = (i: number, j: number) => {
      const xs = cols === 3 ? j - 1 : j * 2 - 1;
      return add(add(add(S, dr, L * i), sd, xs * half * L), fc, Math.abs(xs) * cup + i * roll);
    };
    // (no corner under the ground: a tilted leaf rests on its lowest edge)
    let under = 0;
    for (let i = 0; i < 2; i++) for (let j = 0; j < cols; j++) under = Math.max(under, 0.005 - corner(i, j)[1]);
    if (th && PT > 2) { petal(S, dr, sd, fc, L, half * L, down, deep, { u0, v0, cell, loose, phase, occ, tint }); return; }
    strip(b, 2, cols, (i, j) => add(corner(i, j), UP, under), () => fc, (i, j) => {
      const xs = cols === 3 ? j - 1 : j * 2 - 1;
      return { u: u0 + cell * (0.5 + xs * half * uSpan), v: v0 + cell * i, wind: [0, loose, phase, i * loose * 0.8], occ, tint };
    });
    } });
    }
  }
  // Cones (pine litter): lying on their sides among the needles, each a spiral of scales round an egg-shaped axis,
  // every scale a small card on the atlas's leaf cell, turned out and back toward the cone's foot as on an open cone
  // (the scale spiral of Vogel's golden angle, "A better way to construct the sunflower head", 1979), fully browned.
  const cr = rng.fork('cones');
  for (let k = 0, tries = 0; k < st.cones && tries < st.cones * 40; tries++) {
    const x = cr.range(-1, 1), z = cr.range(-1, 1);
    if (cr.float() >= field(x, z)) continue;
    k++;
    const len = 0.07 * cr.range(0.8, 1.2), rad = len * 0.36, yaw = cr.float() * TAU;
    const ax: V = [Math.cos(yaw), 0.12, Math.sin(yaw)], A = norm(ax), C: V = [x * R, rad * 0.9 + 0.004, z * R];
    const scales = 30, { u0, v0, cell } = atlasCell(cr.float(), cr.float()), phase = cr.float();
    const tint = 0.5 + q(1) + 32 * q(0.55 + 0.2 * cr.float());
    leaves.push({ at: C, top: C[1] + rad, tris: scales * 2, build: () => {
      for (let i = 0; i < scales; i++) {
        const s = (i + 0.5) / scales, along = (s - 0.5) * len, r = rad * Math.sqrt(Math.max(0.05, Math.sin(Math.PI * (0.08 + 0.84 * s))));
        const out = rotate(perpendicular(A), A, i * 2.39996);
        const base = add(add(C, A, along), out, r * 0.35), d = norm(add(scale(out, 1), A, -0.55));
        const sd = norm(cross(d, out)), sl = r * 1.15, sw = sl * 0.45;
        strip(b, 2, 2, (ii, jj) => add(add(base, d, sl * ii), sd, (jj * 2 - 1) * sw * (1 - 0.4 * ii)), () => out, (ii) => ({
          u: u0 + cell * 0.5, v: v0 + cell * (0.3 + 0.4 * ii), wind: [0, 0, phase, 0], occ: 0.55 + 0.45 * s, tint,
        }));
      }
    } });
    tris += scales * 2;
  }
  // Twigs (`twigs`): fallen sprigs among the leaves, each a long card drawn in to the leaf picture's painted midrib
  // (as needles are) and fully browned, so it reads as a thin dead stick; two triangles.
  const tw = rng.fork('twigs');
  for (let k = 0, tries = 0; k < (st.twigs ?? 0) && tries < 400; tries++) {
    const x = tw.range(-1, 1), z = tw.range(-1, 1);
    if (tw.float() >= field(x, z)) continue;
    k++;
    const yaw = tw.float() * TAU, d: V = [Math.cos(yaw), 0.04, Math.sin(yaw)], sd: V = [-d[2], 0, d[0]], len = fo.leafSize * tw.range(1.5, 3), P: V = [x * R, 0.013, z * R], tw2 = 0.0035 + 0.003 * drifts;
    const { u0, v0, cell } = atlasCell(tw.float(), tw.float()), tint = 0.5 + q(1) + 32 * q(0.95), phase = tw.float();
    leaves.push({ at: P, top: 0.02, tris: 2, build: () => strip(b, 2, 2, (i, j) => add(add(P, d, len * (i - 0.5)), sd, (j * 2 - 1) * tw2), () => UP,
      (i, j) => ({ u: u0 + cell * (0.5 + (j * 2 - 1) * 0.02), v: v0 + cell * (0.15 + 0.7 * i), wind: [0, 0, phase, 0], occ: 0.55, tint })) });
    tris += 2;
  }
  // Tumbleweed (`ball`, m across): the dry, rounded, much-branched Russian thistle (Salsola tragus) broken off at
  // its root to roll in the wind (Beatley, "Russian-thistle (Salsola) species in western United States", J. Range
  // Management 26, 1973): `leaves` short twig pieces, each a crossed pair of thin cards drawn in to the leaf picture's
  // midrib, browned. A few stems fan up from the point it rests on, then wandering tangled twigs fill a shell
  // between half and all of the ball's radius, each turning a little at every piece, kept inside the shell.
  if (ball) {
    const tb = rng.fork('ball'), Rb = ball / 2, C: V = [0, Rb * 0.93, 0], tint = 0.5 + q(1) + 32 * q(0.9), seg = Rb * 0.16;
    const twig = (a: V, c: V, w: number) => {
      const d = norm([c[0] - a[0], c[1] - a[1], c[2] - a[2]]), s1 = perpendicular(d), s2 = cross(d, s1), l = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      const { u0, v0, cell } = atlasCell(tb.float(), tb.float()), phase = tb.float();
      leaves.push({ at: a, top: Math.max(a[1], c[1]), tris: 4, build: () => { for (const sx of [s1, s2]) strip(b, 2, 2, (i, j) => add(add(a, d, l * i), sx, (j * 2 - 1) * w), () => cross(d, sx),
        (i, j) => ({ u: u0 + cell * (0.5 + (j * 2 - 1) * 0.02), v: v0 + cell * (0.15 + 0.7 * i), wind: [0, 0, phase, 0], occ: 0.6 + 0.4 * Math.min(1, Math.hypot(a[0], a[1] - C[1], a[2]) / Rb), tint })); } });
      tris += 4;
    };
    for (let k = 0; k < 7; k++) {
      let p: V = [0, 0.01, 0], dir = norm([tb.gaussian() * 0.6, 1, tb.gaussian() * 0.6]);
      for (let i = 0; i < 6; i++) { const nx = add(p, dir, seg * 1.3); twig(p, nx, 0.004); p = nx; dir = norm(add(dir, [tb.gaussian(), tb.gaussian(), tb.gaussian()], 0.35)); }
    }
    while (tris + 4 <= Math.min(LITTER_TRIANGLES, st.leaves * 4)) {
      const a0 = tb.float() * TAU, z = tb.range(-1, 1), rr = Rb * Math.pow(tb.range(0.12, 1), 0.33), ring = Math.sqrt(1 - z * z);
      let p: V = add(C, [Math.cos(a0) * ring, z, Math.sin(a0) * ring], rr), dir = norm(cross([Math.cos(a0) * ring, z, Math.sin(a0) * ring], perpendicular([Math.cos(a0) * ring, z, Math.sin(a0) * ring])));
      for (let i = 0; i < 8 && tris + 4 <= st.leaves * 4; i++) {
        let nx = add(p, dir, seg * tb.range(0.5, 1.1));
        const o: V = [nx[0] - C[0], nx[1] - C[1], nx[2] - C[2]], r = Math.hypot(o[0], o[1], o[2]);
        if (r > Rb) nx = add(C, o, Rb / r * tb.range(0.92, 1));
        twig(p, nx, 0.0022);
        p = nx; dir = norm(add(dir, [tb.gaussian(), tb.gaussian(), tb.gaussian()], 0.6));
        if (r > Rb * 0.95) dir = norm(add(dir, o, -1.2 / Math.max(r, 1e-6)));
      }
    }
  }
  const N = leaves.length, keep = new Set<number>();
  // (at full detail every leaf, twig and cone is kept: `want` counts leaves alone, so twigs and cones must not thin them)
  // (thick petals already cheap cards at a far level: all kept)
  if (detail < 1 && want < N && !(th && PT === 2)) {
    // (the outermost and the tallest first, then an even share of the rest within the level's triangles)
    for (const f of [(p: V) => p[0], (p: V) => -p[0], (p: V) => p[2], (p: V) => -p[2]]) {
      let best = 0;
      for (let i = 1; i < N; i++) if (f(leaves[i].at) > f(leaves[best].at)) best = i;
      keep.add(best);
    }
    for (const i of leaves.map((_, i) => i).sort((a, c) => leaves[c].top - leaves[a].top).slice(0, 4)) keep.add(i);
    let budget = Math.floor(tris * clamp(detail, 0.02, 1) * 0.98);
    for (const i of keep) budget -= leaves[i].tris;
    const m = Math.max(4, Math.floor((budget * N) / tris));
    for (let k = 0; k < m; k++) { const i = Math.floor((k * N) / m); if (keep.has(i)) continue; if ((budget -= leaves[i].tris) < 0) break; keep.add(i); }
  } else for (let i = 0; i < N; i++) keep.add(i);
  const grow = Math.min(2.6, Math.pow(N / Math.max(1, keep.size), 0.4));
  for (const i of [...keep].sort((a, c) => a - c)) leaves[i].build(grow);
  return assemble({ leaves: b.build() });
}
