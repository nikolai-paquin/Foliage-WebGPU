// @foliage/three/game: the game tier's three.js side (core's growGame makes the geometry). Two draw calls a tree,
// bark and leaves, both MeshLambertMaterial (one light sum a pixel, no relief march), in the same wind as the
// detailed tier (addWind and its uniforms, so one clock drives both), fog-aware, casting alpha-tested shadows, and
// working on an InstancedMesh as they are.
//   - Leaves: a small atlas of four leaf-cluster pictures, each about two hundred of the recipe's own leaves, painted
//     by composing the cluster cells of the detailed tier's painted leaf atlas (atlas.ts) into one rounded clump, with
//     the season's turn laid on as the leaf shader lays it on the detailed leaves (glsl/leaf.ts), so an autumn tree's
//     clusters come out turned. Its mips keep each picture's alpha-tested cover (Castaño, "Computing Alpha Mipmaps",
//     2010), so a far crown does not thin to nothing. Each card turns most of the way to the eye about its centre
//     (core's `centre` and `corner` attributes), so no card is seen edge-on. Light through the leaves when the sun is
//     behind them, after Barré-Brisebois and Bouchard, "Approximating Translucency for a Fast, Cheap and Convincing
//     Subsurface-Scattering Look", GDC 2011.
//   - Bark: a small tiling picture drawn in code from the recipe's bark colours and type (pale bark with dark
//     lenticels and branch scars; furrowed bark with dark furrows), times the baked vertex shade.
import * as THREE from 'three';
import { createRandom, grow, isNeedle, LEAF_ATLAS_GRID, LEAF_CLUSTER_CELLS, normalise, type MeshData, type PlantGeometry, type Recipe } from '@foliage/core';
import { gameFarForm, gameFarLeafOptions, gameLeafBudget, growGame, growGameLeaf, leafFormOf, type LeafNearGeometry, type GameBakePlan as GameBakePlanLike, type GameFarReason } from '@foliage/core/game';
import { createLeafLiteMaterial } from './game-leaf';
import { bakeBarkAtlas, bakeBarkAtlasAsync, barkAtlasMaterial, type BarkAtlas, type GameBakeHook } from './game-bark';
import { addWind, gpuHooks, createPlant, createWindUniforms, disposeObject, leafAtlasOptions, paintLeafAtlas, updateWind, windSettingsOf, type Plant, type PlantOptions, type WindSettings, type WindUniforms } from './index';

/** What createGamePlant reads of core's GameGeometry (@foliage/core/game), written out here so this entry needs no
 * import of that one: a vertex colour on both parts, the card centres and corners on the leaves. */
export interface GameGeometryLike extends PlantGeometry {
  parts: { bark: MeshData & { colour: Float32Array; source?: Int32Array }; leaves: MeshData & { colour: Float32Array; centre?: Float32Array; corner?: Float32Array; along?: Float32Array; tangent?: Float32Array } };
  season: { turn: number; brown: number; fresh: number };
  quality?: 'low' | 'high';
  scars?: [number, number, number][];
  look?: GameLook;
}
/** What the 'high' cluster pictures show besides leaves (core's GameGeometry look, T-940). */
export interface GameLook { bare: boolean; petals: number; leaves: number; petalTint?: number; flowerCards?: number }
const PLAIN: GameLook = { bare: false, petals: 0, leaves: 1 };

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => Math.round(255 * clamp(c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055, 0, 1));
const LIN = Array.from({ length: 256 }, (_, i) => toLin(i / 255));
const lin = (hex: string): [number, number, number] => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

/** Castaño's coverage-preserving mips for a grid × grid atlas: each level box-filtered from the one above, then each
 * cell's alpha scaled (the factor found by bisection) so the share of texels passing the 0.5 test matches level 0's. */
function coverMips(data: Uint8Array, size: number, grid: number) {
  const cover = (d: Uint8Array, w: number, cell: number, k: number) => {
    const C = w / grid, x0 = (cell % grid) * C, y0 = Math.floor(cell / grid) * C;
    let n = 0;
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (d[((y0 + y) * w + x0 + x) * 4 + 3] * k >= 127.5) n++;
    return n / (C * C);
  };
  const want = Array.from({ length: grid * grid }, (_, c) => cover(data, size, c, 1));
  const mips = [{ data, width: size, height: size }];
  for (let w = size, prev = data; w > 1; w >>= 1) {
    const nw = w >> 1, next = new Uint8Array(nw * nw * 4);
    for (let y = 0; y < nw; y++) for (let x = 0; x < nw; x++) {
      const a = (y * 2 * w + x * 2) * 4, o = (y * nw + x) * 4;
      for (let k = 0; k < 4; k++) next[o + k] = (prev[a + k] + prev[a + 4 + k] + prev[a + w * 4 + k] + prev[a + w * 4 + 4 + k] + 2) >> 2;
    }
    const out = next.slice();
    if (nw >= grid * 2) for (let c = 0; c < grid * grid; c++) {
      let lo = 0.5, hi = 4;
      for (let it = 0; it < 12; it++) { const m = (lo + hi) / 2; if (cover(next, nw, c, m) < want[c]) lo = m; else hi = m; }
      const C = nw / grid, x0 = (c % grid) * C, y0 = Math.floor(c / grid) * C;
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) { const i = ((y0 + y) * nw + x0 + x) * 4 + 3; out[i] = Math.min(255, Math.round(out[i] * hi)); }
    }
    mips.push({ data: out, width: nw, height: nw });
    prev = next;
  }
  return mips;
}

type V3 = [number, number, number];
type Rng = ReturnType<typeof createRandom>;
/** Lays a premultiplied colour of cover `a` over the accumulator at texel o. */
const over = (acc: Float32Array, o: number, c: readonly number[], a: number) => { const k = 1 - a; acc[o] = acc[o] * k + c[0] * a; acc[o + 1] = acc[o + 1] * k + c[1] * a; acc[o + 2] = acc[o + 2] * k + c[2] * a; acc[o + 3] = acc[o + 3] * k + a; };
/** A tapered stroke from p to q (cell units, y up the card) in one cell, its width w0 at p to w1 at q, edges a texel soft. */
function line(acc: Float32Array, size: number, ox: number, oy: number, D: number, p: [number, number], q: [number, number], w0: number, w1: number, c: V3) {
  const x0 = Math.max(0, Math.floor(Math.min(p[0], q[0]) * D - w0 * D - 2)), x1 = Math.min(D, Math.ceil(Math.max(p[0], q[0]) * D + w0 * D + 2));
  const y0 = Math.max(0, Math.floor(Math.min(p[1], q[1]) * D - w0 * D - 2)), y1 = Math.min(D, Math.ceil(Math.max(p[1], q[1]) * D + w0 * D + 2));
  const dx = (q[0] - p[0]) * D, dy = (q[1] - p[1]) * D, l2 = dx * dx + dy * dy || 1;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const ex = x + 0.5 - p[0] * D, ey = y + 0.5 - p[1] * D, t = clamp((ex * dx + ey * dy) / l2, 0, 1), d = Math.hypot(ex - t * dx, ey - t * dy);
    const a = clamp((w0 + (w1 - w0) * t) * D * 0.5 + 0.5 - d, 0, 1);
    if (a > 0.01) over(acc, ((oy + y) * size + ox + x) * 4, c, a);
  }
}
/** The stamps of a spray: leaf-cluster twigs along a stem up the card's middle, in pairs leaning toward its tip and
 * smaller toward it, and one at the tip (a pinnate spray: needles along a bough, leaves along a shoot). */
function spray(rng: Rng, n: number, season: GameGeometryLike['season']) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const tip = i === n, t = tip ? 0.62 : 0.08 + 0.62 * (i / n), side = i % 2 ? 1 : -1, phi = tip ? rng.range(-0.15, 0.15) : side * rng.range(0.55, 0.9);
    const s = (tip ? 0.36 : 0.46 - 0.18 * t) * rng.range(0.9, 1.1), half = s * 0.5;
    out.push({ x: 0.5 + Math.sin(phi) * half, y: t + Math.cos(phi) * half, rot: -phi, s, z: rng.float(), tone: rng.range(0.86, 1.1), src: LEAF_CLUSTER_CELLS[rng.int(0, LEAF_CLUSTER_CELLS.length - 1)], turn: Math.min(1, season.turn * (2 + 1.5 * rng.float())), hue: Math.sqrt(clamp(rng.float() * 1.3 - 0.15, 0, 1)) });
  }
  return out.sort((p, q) => p.z - q.z);
}
/** The single-leaf cells of the detailed atlas (core's LEAF_SINGLE_GRID block). */
const SINGLE = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
/** A flower head or a bunch of fruit for cell 3 ('high', T-941), from the recipe's own flower fields: a panicle as its
 * shape (a dome or corymb a rounded cap of florets, a cone a tapering one, a spike a narrow upright one), a few short
 * clusters (under 6 cm, a quince's) as large open five-petalled flowers, fruit as a bunch of lit berries; in the petal
 * colour, mixed toward the centre colour by flowerMix, fruit in the centre colour (as the detailed petal shader colours
 * them by tint). */
function headCell(acc: Float32Array, size: number, ox: number, oy: number, D: number, rng: Rng, recipe: Recipe, look: GameLook) {
  const fo = recipe.foliage, pc = lin(recipe.surface.petal ?? '#f4f1ea'), cc = lin(recipe.surface.centre ?? '#e8b521'), mix = fo.flowerMix ?? 0;
  const disc = (x: number, y: number, R: number, c: V3, lobes: number) => {
    for (let yy = Math.max(0, Math.floor((y - R) * D)); yy < Math.min(D, Math.ceil((y + R) * D)); yy++) for (let xx = Math.max(0, Math.floor((x - R) * D)); xx < Math.min(D, Math.ceil((x + R) * D)); xx++) {
      const dx = (xx + 0.5) / D - x, dy = (yy + 0.5) / D - y, d = Math.hypot(dx, dy) / R, th = Math.atan2(dy, dx);
      const edge = lobes ? 0.78 + 0.22 * Math.abs(Math.cos(th * lobes / 2)) : 1, a = clamp((edge - d) * R * D, 0, 1);
      if (a < 0.01) continue;
      const lit = lobes ? (0.7 + 0.3 * clamp(dy / R * 0.5 + 0.5, 0, 1)) * (d < 0.25 ? 0.75 : 1) : 0.55 + 0.6 * clamp(0.5 + (dy * 0.7 - dx * 0.4) / R, 0, 1);
      over(acc, ((oy + yy) * size + ox + xx) * 4, c.map((v) => v * lit) as V3, a);
    }
  };
  if ((look.petalTint ?? 0) >= 0.5) {
    // (fruit: a bunch of berries, larger ones fewer)
    const n = clamp(fo.fruitCluster ?? 1, 1, 12), R = clamp(0.2 / Math.sqrt(n), 0.06, 0.2);
    for (let i = 0; i < Math.max(3, n); i++) { const a = i * 2.39996, rr = 0.28 * Math.sqrt((i + 0.5) / Math.max(3, n)); disc(0.5 + Math.cos(a) * rr, 0.5 + Math.sin(a) * rr, R * rng.range(0.85, 1.1), cc.map((v) => v * rng.range(0.85, 1.1)) as V3, 0); }
    return;
  }
  const shape = fo.panicleShape ?? 'cone', small = (fo.panicleLength ?? 0.1) < 0.06;
  if (small) { for (let i = 0; i < 4; i++) { const a = i * 2.39996 + 0.5, rr = i ? 0.24 : 0; disc(0.5 + Math.cos(a) * rr, 0.5 + Math.sin(a) * rr, rng.range(0.17, 0.22), pc.map((v) => v * rng.range(0.88, 1.08)) as V3, 5); } return; }
  // (inside the head's outline, florets scattered evenly by a golden-angle spiral, then each placed if it falls inside)
  const inside = (x: number, y: number) => shape === 'spike' ? ((x - 0.5) / 0.16) ** 2 + ((y - 0.5) / 0.44) ** 2 < 1
    : shape === 'dome' || shape === 'corymb' ? ((x - 0.5) / 0.44) ** 2 + ((y - 0.32) / 0.5) ** 2 < 1 && y > 0.2
    : y > 0.1 && y < 0.92 && Math.abs(x - 0.5) < 0.38 * (0.92 - y) / 0.82;
  const rf = clamp(0.045 * (fo.floretSize ?? 1), 0.03, 0.08);
  for (let i = 0; i < 400; i++) {
    const a = i * 2.39996, rr = 0.5 * Math.sqrt(i / 400), x = 0.5 + Math.cos(a) * rr, y = 0.5 + Math.sin(a) * rr;
    if (!inside(x, y)) continue;
    const k = rng.float() < mix ? rng.float() : 0, c = [0, 1, 2].map((j) => (pc[j] * (1 - k) + cc[j] * k) * rng.range(0.85, 1.1)) as V3;
    disc(x + rng.range(-0.01, 0.01), y + rng.range(-0.01, 0.01), rf * rng.range(0.8, 1.15), c, 4);
  }
}
/** A bare crown's cell: a twig spray drawn in the bark's colour, a main twig up the card branching three times, each
 * branch leaning out and thinner (as fine twigs fork, after Honda, "Description of the Form of Trees by the Parameters
 * of the Tree-like Body", 1971), with the few leaves the detailed crown keeps hanging dead at some tips. */
function twigCell(acc: Float32Array, size: number, ox: number, oy: number, D: number, rng: Rng, recipe: Recipe, look: GameLook, _src: unknown, au: V3, season: GameGeometryLike['season']) {
  const bark = lin(recipe.surface.bark ?? '#6b5a48'), deep = lin(recipe.surface.barkDeep ?? '#2b221c'), c: V3 = [0, 1, 2].map((k) => (bark[k] * 0.35 + deep[k] * 0.65) * 0.8) as V3;
  const leaf = lin(recipe.surface.leaf ?? '#4f7a32'), dead: V3 = [0, 1, 2].map((k) => (leaf[k] * (1 - season.turn) + au[k] * season.turn) * (1 - season.brown) + [0.16, 0.08, 0.03][k] * season.brown) as V3;
  const tips: [number, number][] = [];
  const branch = (p: [number, number], ang: number, len: number, w: number, depth: number) => {
    const q: [number, number] = [clamp(p[0] + Math.sin(ang) * len, 0.03, 0.97), clamp(p[1] + Math.cos(ang) * len, 0.03, 0.97)];
    line(acc, size, ox, oy, D, p, q, w, w * 0.65, c);
    if (depth >= 3) { tips.push(q); return; }
    const kids = depth ? 2 : 3;
    for (let i = 0; i < kids; i++) {
      const t = 0.35 + 0.5 * (i / kids) + rng.range(-0.05, 0.05), at: [number, number] = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      branch(at, ang + (i % 2 ? 1 : -1) * rng.range(0.4, 0.85), len * rng.range(0.45, 0.6), w * 0.6, depth + 1);
    }
    branch(q, ang + rng.range(-0.3, 0.3), len * 0.55, w * 0.65, depth + 2);
  };
  // (T-941: thin and dark, the bark's deep colour, so the cell is mostly see-through, a fine twig haze)
  branch([0.5, 0.03], rng.range(-0.15, 0.15), 0.5, 0.02, 0);
  // (clinging leaves: as many as the share of the crown's points still leaves, at tips)
  for (const [x, y] of tips) if (rng.float() < look.leaves * 0.6) {
    const R = rng.range(0.025, 0.04) * D, cx = x * D, cy = y * D;
    for (let yy = Math.max(0, Math.floor(cy - R * 1.6)); yy < Math.min(D, cy + R * 1.6); yy++) for (let xx = Math.max(0, Math.floor(cx - R)); xx < Math.min(D, cx + R); xx++) {
      const d = Math.hypot((xx + 0.5 - cx) / R, (yy + 0.5 - cy) / (R * 1.6)), a = clamp((1 - d) * R, 0, 1);
      if (a > 0.01) over(acc, ((oy + yy) * size + ox + xx) * 4, dead, a);
    }
  }
}

// ('high': how far toward grey (below 0, away from it: T-940 lifts the colour, as the detailed leaves' translucency
// and sky sheen do) and how bright the painted clusters are, and the bark's brightness, set by measuring the game
// tree against the detailed tree under the same lights, T-939 and T-940)
const HIGH_GREY = 0.1, HIGH_GAIN = 0.5, BARK_GAIN = 0.55;
const atlases = new Map<string, THREE.DataTexture>();
/** The game atlas for a recipe: 2 × 2 leaf-cluster pictures, `size` across (default 1024), kept by what it was
 * painted from (near and far, and every instance, share one texture). */
export function gameLeafAtlas(recipe: Recipe, season: GameGeometryLike['season'], size = 1024, quality: 'low' | 'high' = 'low', look: GameLook = PLAIN): THREE.DataTexture {
  const opts = leafAtlasOptions(recipe, 1024), autumn = recipe.surface.autumn ?? '#c8641e', high = quality === 'high';
  const key = JSON.stringify([opts, season, autumn, size, quality, ...(high && look !== PLAIN ? [look.bare, +look.petals.toFixed(2), +look.leaves.toFixed(2), look.petalTint ?? 0, (look.flowerCards ?? 0) > 0, recipe.surface.centre, recipe.surface.bark, recipe.surface.petal] : [])]);
  let tex = atlases.get(key);
  if (tex) return tex;
  const src = paintLeafAtlas(opts), S = src.size, G = LEAF_ATLAS_GRID, C = S / G, D = size / 2;
  const acc = new Float32Array(size * size * 4);
  const au = lin(autumn);
  for (let cell = 0; cell < 4; cell++) {
    const rng = createRandom(recipe.seed, 'game-atlas').fork(String(cell));
    // (the clump: twigs laid round its middle, stems inward, tips out; the back ones darker, painted first)
    // ('high', T-939: cells 0 and 1 smaller dense clumps of six twigs, 2 and 3 loose sprigs of three for the outline)
    const sprig = high && cell > 1, n = high ? (sprig ? 3 : 6) : 9, spread = high ? (sprig ? 0.2 : 0.22) : 0.24;
    const ox = (cell & 1) * D, oy = (cell >> 1) * D;
    // ('high', T-940: a bare crown's cells are all twig sprays, its few clinging leaves among them)
    // ('high', T-941: cell 3 a flower head or a bunch of fruit, where the plant has flower or fruit cards, bare or not)
    if (high && cell === 3 && (look.flowerCards ?? 0) > 0) { headCell(acc, size, ox, oy, D, rng, recipe, look); continue; }
    if (high && look.bare) { twigCell(acc, size, ox, oy, D, rng, recipe, look, src, au, season); continue; }
    // ('high', T-941: a round clump near is a dozen and a half single leaves, large enough on the card that each leaf
    // reads at a stage's distance, not a blur of two hundred; needle crowns keep their shoots)
    const single = high && !sprig && !isNeedle(recipe.foliage.leafShape ?? 0);
    const stamps = sprig && look !== PLAIN ? spray(rng, cell === 2 ? 7 : 5, season) : Array.from({ length: single ? 18 : n }, (_, i) => {
      const a = i * 2.39996 + rng.range(-0.3, 0.3), rho = i ? spread * Math.sqrt(i / n) + rng.range(0, 0.04) : 0;
      const turn = Math.min(1, season.turn * (2 + 1.5 * rng.float()));
      if (single) { const b = i * 2.39996, rr = 0.33 * Math.sqrt((i + 0.5) / 18); return { x: 0.5 + Math.cos(b) * rr, y: 0.5 + Math.sin(b) * rr, rot: b - Math.PI / 2 + rng.range(-0.6, 0.6), s: rng.range(0.3, 0.4), z: rng.float(), tone: rng.range(0.86, 1.1), src: SINGLE[rng.int(0, 3)], turn, hue: Math.sqrt(clamp(rng.float() * 1.3 - 0.15, 0, 1)) }; }
      return { x: 0.5 + Math.cos(a) * rho, y: 0.5 + Math.sin(a) * rho * 0.9, rot: a - Math.PI / 2 + rng.range(-0.5, 0.5), s: high ? rng.range(sprig ? 0.58 : 0.62, sprig ? 0.72 : 0.76) : rng.range(0.78, 0.92), z: i ? rng.float() : 2, tone: rng.range(0.86, 1.1), src: LEAF_CLUSTER_CELLS[rng.int(0, LEAF_CLUSTER_CELLS.length - 1)], turn, hue: Math.sqrt(clamp(rng.float() * 1.3 - 0.15, 0, 1)) };
    }).sort((p, q) => p.z - q.z);
    // (a spray's own stem, in the bark's colour, under its leaves)
    if (sprig && look !== PLAIN) line(acc, size, ox, oy, D, [0.5, 0.03], [0.5, 0.86], 0.012, 0.005, lin(recipe.surface.bark ?? '#6b5a48').map((c) => c * 0.8) as V3);
    for (const st of stamps) {
      const cs = Math.cos(st.rot), sn = Math.sin(st.rot), shade = (0.7 + 0.3 * Math.min(1, st.z)) * (0.88 + 0.16 * st.y) * st.tone;
      const half = st.s * D * 0.5, cx = st.x * D, cy = st.y * D;
      const x0 = Math.max(0, Math.floor(cx - half * 1.42)), x1 = Math.min(D, Math.ceil(cx + half * 1.42));
      const y0 = Math.max(0, Math.floor(cy - half * 1.42)), y1 = Math.min(D, Math.ceil(cy + half * 1.42));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        // (into the twig's own cell: u across, v from the stem (0) to the tip (1), stem at the clump's middle)
        const dx = (x + 0.5 - cx) / (2 * half), dy = (y + 0.5 - cy) / (2 * half);
        const u = 0.5 + dx * cs + dy * sn, v = -dx * sn + dy * cs + 0.5;
        if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue;
        const sx = (st.src[0] + u) * C - 0.5, sy = (st.src[1] + v) * C - 0.5, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
        const at = (xx: number, yy: number) => (clamp(yy, 0, S - 1) * S + clamp(xx, 0, S - 1)) * 4;
        const t00 = at(ix, iy), t10 = at(ix + 1, iy), t01 = at(ix, iy + 1), t11 = at(ix + 1, iy + 1);
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const A = (src.colour[t00 + 3] * w00 + src.colour[t10 + 3] * w10 + src.colour[t01 + 3] * w01 + src.colour[t11 + 3] * w11) / 255;
        if (A < 0.01) continue;
        const ch = (k: number) => (LIN[src.colour[t00 + k]] * src.colour[t00 + 3] * w00 + LIN[src.colour[t10 + k]] * src.colour[t10 + 3] * w10 + LIN[src.colour[t01 + k]] * src.colour[t01 + 3] * w01 + LIN[src.colour[t11 + k]] * src.colour[t11 + 3] * w11) / (A * 255);
        let r = ch(0), g = ch(1), b = ch(2);
        // (the season, as the leaf shader turns a detailed leaf: blue goes first, then toward gold by its own depth of
        // the species' autumn colour, then brown)
        b *= 1 - 0.7 * smooth(0, 0.3, st.turn);
        const L = (0.3 * r + 0.6 * g + 0.1 * b) * 6, k2 = st.hue * smooth(0.2, 1, st.turn);
        r += ((0.55 + (au[0] - 0.55) * k2) * L - r) * st.turn; g += ((0.32 + (au[1] - 0.32) * k2) * L - g) * st.turn; b += ((0.015 + (au[2] - 0.015) * k2) * L - b) * st.turn;
        // (a touch toward grey: a painted leaf's light and shade, sheen and sky reflection in the detailed tier pale its
        // colour, which a Lambert card does not have)
        const grey = 0.3 * r + 0.6 * g + 0.1 * b;
        const dg = high ? HIGH_GREY : 0.08;
        r += (grey - r) * dg; g += (grey - g) * dg; b += (grey - b) * dg;
        if (high) { r *= HIGH_GAIN * 0.95; g *= HIGH_GAIN; b *= HIGH_GAIN; }
        r += (0.13 * L - r) * season.brown; g += (0.05 * L - g) * season.brown; b += (0.015 * L - b) * season.brown;
        const o = ((oy + y) * size + ox + x) * 4, keep = 1 - A;
        acc[o] = acc[o] * keep + r * shade * A; acc[o + 1] = acc[o + 1] * keep + g * shade * A; acc[o + 2] = acc[o + 2] * keep + b * shade * A; acc[o + 3] = acc[o + 3] * keep + A;
      }
    }
  }
  // (out of premultiplied form; bare texels take the picture's mean colour, so the mips bleed no black into the edge)
  const data = new Uint8Array(size * size * 4), mean = [0, 0, 0, 0];
  for (let i = 0; i < acc.length; i += 4) if (acc[i + 3] > 0.5) { mean[0] += acc[i] / acc[i + 3]; mean[1] += acc[i + 1] / acc[i + 3]; mean[2] += acc[i + 2] / acc[i + 3]; mean[3]++; }
  for (let i = 0; i < acc.length; i += 4) {
    const a = acc[i + 3], m = mean[3] || 1;
    for (let k = 0; k < 3; k++) data[i + k] = toSrgb(a > 0.02 ? (acc[i + k] / a) * smooth(0.02, 0.4, a) + (mean[k] / m) * (1 - smooth(0.02, 0.4, a)) : mean[k] / m);
    data[i + 3] = Math.round(255 * clamp(a, 0, 1));
  }
  tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.mipmaps = coverMips(data, size, 2) as unknown as THREE.DataTexture['mipmaps'];
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = high ? 8 : 4;
  tex.needsUpdate = true;
  atlases.set(key, tex);
  if (atlases.size > 8) atlases.delete(atlases.keys().next().value!);
  return tex;
}

/** A small tiling bark picture (64 round × 256 along) from the recipe's bark colours and type: pale, smooth and
 * papery bark shows dark lenticels and a few dark branch scars; furrowed, plated and stringy bark dark furrows. */
export function gameBarkTexture(recipe: Recipe): THREE.DataTexture {
  const su = recipe.surface, W = 64, H = 256, data = new Uint8Array(W * H * 4);
  const base = lin(su.bark ?? '#6b5a48'), deep = lin(su.barkDeep ?? '#2b221c'), acc = lin(su.barkAccent ?? '#8a7d6b');
  const type = su.barkType ?? 'furrowed', pale = type === 'papery' || type === 'smooth' || type === 'patchy';
  const rng = createRandom(recipe.seed, 'game-bark');
  // (a value noise that wraps round the trunk: its lattice has a whole number of cells round)
  const lat = Array.from({ length: 16 * 64 }, () => rng.float());
  const noise = (u: number, v: number, f: number) => {
    const x = u * f, y = v * f, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const L = (a: number, b: number) => lat[(((b % 64) + 64) % 64) * 16 + (((a % f) + f) % f) % 16];
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    return (L(ix, iy) * (1 - sx) + L(ix + 1, iy) * sx) * (1 - sy) + (L(ix, iy + 1) * (1 - sx) + L(ix + 1, iy + 1) * sx) * sy;
  };
  const marks = new Float32Array(W * H);
  if (pale) {
    // (lenticels: short dark dashes across the trunk; scars: dark wedges, wider than tall)
    for (let i = 0; i < 46; i++) {
      const x = rng.float() * W, y = rng.float() * H, w = rng.range(5, 16), h = rng.range(1, 2.6), s = rng.range(0.6, 1);
      for (let yy = Math.floor(y - h); yy <= y + h; yy++) for (let xx = Math.floor(x - w); xx <= x + w; xx++) {
        const t = 1 - Math.abs(xx - x) / w - Math.abs(yy - y) / (h + 0.5);
        if (t > 0) { const k = ((yy % H) + H) % H * W + (((xx % W) + W) % W); marks[k] = Math.max(marks[k], s * Math.min(1, t * 2)); }
      }
    }
    for (let i = 0; i < 7; i++) {
      const x = rng.float() * W, y = rng.float() * H, w = rng.range(8, 14), h = rng.range(5, 10);
      for (let yy = Math.floor(y - h); yy <= y + h; yy++) for (let xx = Math.floor(x - w); xx <= x + w; xx++) {
        const dy = (yy - y) / h, t = 1 - Math.abs(xx - x) / (w * (1 - Math.abs(dy) * 0.6)) - Math.abs(dy) * 0.6;
        if (t > 0) { const k = ((yy % H) + H) % H * W + (((xx % W) + W) % W); marks[k] = Math.max(marks[k], Math.min(1, t * 3)); }
      }
    }
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H, n = noise(u, v * 4, 16) * 0.6 + noise(u, v * 4, 8) * 0.4;
    let c = base.map((b, k) => b + (acc[k] - b) * smooth(0.45, 0.8, n) * 0.6);
    // (furrows: dark lines down the trunk that wander, broken now and then)
    const dark = pale ? marks[y * W + x] : (1 - smooth(0.04, 0.2, Math.abs(Math.sin((u * 7 + noise(u, v * 4, 4) * 0.8) * Math.PI)))) * (0.6 + 0.4 * noise(u, v * 8, 8));
    c = c.map((cc, k) => cc + (deep[k] - cc) * dark * 0.9);
    const o = (y * W + x) * 4;
    data[o] = toSrgb(c[0]); data[o + 1] = toSrgb(c[1]); data[o + 2] = toSrgb(c[2]); data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** 'high' (T-939): the whole trunk's bark in one picture (128 round × 1024 up), so marks can sit where they belong.
 * The recipe's colours as the detailed tier lights them (its top colour, a warm white on an aspen), horizontal
 * lenticel dashes of every size and spacing, a dark branch-scar eye where each limb leaves (`scars`, from core) and
 * a few small ones where lower branches were shed, and a dark, fissured foot on pale, smooth and papery bark;
 * furrowed bark keeps the furrows of gameBarkTexture. */
const barks = new Map<string, THREE.DataTexture>();
export function gameBarkTextureHigh(recipe: Recipe, scars: [number, number, number][]): THREE.DataTexture {
  // (T-941: kept by what it is drawn from, so a plant's near and far, which share their scars, share one picture)
  const key = JSON.stringify([recipe.seed, recipe.surface.bark, recipe.surface.barkDeep, recipe.surface.barkAccent, recipe.surface.barkType, recipe.surface.barkPack, scars]);
  const had = barks.get(key);
  if (had) return had;
  const su = recipe.surface, W = 128, H = 1024, data = new Uint8Array(W * H * 4);
  const mid = lin(su.bark ?? '#6b5a48'), deep = lin(su.barkDeep ?? '#2b221c'), acc = lin(su.barkAccent ?? '#8a7d6b');
  // (as bark.ts barkColours: toward grey, brighter, held below 1; then most of the way there and a touch warm)
  const warm = [1.03, 1, 0.95];
  const base = mid.map((c, k) => c * BARK_GAIN * warm[k]);
  // (a named bark pack is drawn as its own kind, in the recipe's colours: the pack's files are not loaded)
  const pack = su.barkPack && su.barkPack !== 'none' ? su.barkPack : null, type = pack ?? su.barkType ?? 'furrowed';
  const pale = type === 'papery' || type === 'smooth' || type === 'patchy';
  const rng = createRandom(recipe.seed, 'game-bark-high');
  const dark = new Float32Array(W * H);
  const mark = (x: number, y: number, k: number) => { const i = ((Math.round(y) % H) + H) % H * W + (((Math.round(x) % W) + W) % W); if (y >= 0 && y < H) dark[i] = Math.max(dark[i], k); };
  /** A dark lens (an eye), w wide and h tall, with a chevron's arms (the brow) above it. */
  const eye = (x: number, y: number, w: number, h: number, k: number) => {
    for (let yy = -h * 2.2; yy <= h; yy++) for (let xx = -w * 1.5; xx <= w * 1.5; xx++) {
      const lens = 1 - (xx / w) ** 2 - (yy / h) ** 2, brow = 1 - Math.abs(Math.abs(xx) * 0.55 + yy * 0.9 + h * 0.4) / (h * 0.35 + 0.8);
      const t = Math.max(lens * 3, Math.abs(xx) < w * 1.5 && yy < 0 ? brow : 0);
      if (t > 0) mark(x + xx, y + yy, k * Math.min(1, t));
    }
  };
  if (pale) {
    for (let i = 0, nl = type === 'papery' ? 300 : type === 'smooth' ? 90 : 160; i < nl; i++) {
      // (more, and larger, low on the trunk)
      const y = H * rng.float() ** 1.4, w = rng.range(2, 9) * (1.4 - y / H), h = rng.range(0.5, 1.8), k = rng.range(0.35, 0.9), x = rng.float() * W;
      for (let xx = -w; xx <= w; xx++) for (let yy = -h; yy <= h; yy++) { const t = 1 - (xx / (w + 0.5)) ** 2 - (yy / (h + 0.5)) ** 2; if (t > 0) mark(x + xx, y + yy, k * Math.min(1, t * 2.5)); }
    }
    for (const [u, v, sz] of scars) eye(u * W, v * H, Math.max(3, sz * H * 1.3), Math.max(1.5, sz * H * 0.45), 0.95);
    for (let i = 0; i < 9; i++) { const sz = rng.range(1.5, 5); eye(rng.float() * W, H * rng.range(0.08, 0.45), sz * 1.6, sz * 0.5, rng.range(0.6, 0.9)); }
  }
  const lat = Array.from({ length: 32 * 128 }, () => rng.float());
  const noise = (u: number, v: number, f: number, fv: number) => {
    const x = u * f, y = v * fv, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const L = (a: number, b: number) => lat[(((b % 128) + 128) % 128) * 32 + (((a % f) + f) % f) % 32];
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    return (L(ix, iy) * (1 - sx) + L(ix + 1, iy) * sx) * (1 - sy) + (L(ix, iy + 1) * (1 - sx) + L(ix + 1, iy + 1) * sx) * sy;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H, n = noise(u, v, 16, 96) * 0.6 + noise(u, v, 32, 24) * 0.4;
    // (T-941: the accent laid on more lightly: at 0.5 it read as pale streaks the detailed bark does not have)
    let c = base.map((b, k) => b + (acc[k] - b) * smooth(0.5, 0.85, n) * 0.25);
    // (each kind's broad character, T-940: furrowed, dark wandering furrows down the trunk; plated, wider furrows and
    // breaks across between them, so plates stand out; stringy, many fine fibres and pale streaks; charred, mostly
    // the deep colour, cracked in blocks; weathered, a faint grey grain; pale kinds their marks above)
    const fur = (k: number, w0: number, w1: number) => 1 - smooth(w0, w1, Math.abs(Math.sin((u * k + noise(u, v, 8, 40) * 0.8) * Math.PI)));
    let d = pale ? dark[y * W + x]
      : type === 'plated' ? Math.max(fur(6, 0.05, 0.22), (1 - smooth(0.02, 0.09, Math.abs(Math.sin((v * 34 + noise(u, v, 16, 6) * 1.5) * Math.PI)))) * smooth(0.45, 0.7, noise(u, v, 12, 30))) * (0.65 + 0.35 * n)
      : type === 'stringy' ? fur(22, 0.1, 0.5) * (0.45 + 0.4 * noise(u, v, 32, 60))
      : type === 'charred' ? 0.75 + 0.25 * Math.max(fur(7, 0.05, 0.2), 1 - smooth(0.03, 0.1, Math.abs(Math.sin((v * 60 + noise(u, v, 16, 8)) * Math.PI))))
      : type === 'weathered' ? fur(14, 0.15, 0.6) * 0.35
      : fur(9, 0.04, 0.2) * (0.6 + 0.4 * n);
    if (type === 'stringy') c = c.map((cc, k) => cc + (acc[k] - cc) * smooth(0.6, 0.9, noise(u, v, 32, 90)) * 0.5);
    if (type === 'patchy') c = c.map((cc, k) => cc + (acc[k] - cc) * smooth(0.5, 0.56, noise(u, v, 8, 24)) * 0.7);
    // (the foot a little darker over its lowest few per cent, earth and moss: no dark band, T-940)
    d = Math.max(d, (1 - smooth(0, 0.04, v + 0.02 * noise(u, v, 16, 8))) * 0.3);
    c = c.map((cc, k) => cc + (deep[k] - cc) * d * 0.92);
    const o = (y * W + x) * 4;
    data[o] = toSrgb(c[0]); data[o + 1] = toSrgb(c[1]); data[o + 2] = toSrgb(c[2]); data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  barks.set(key, t);
  if (barks.size > 16) barks.delete(barks.keys().next().value!);
  return t;
}

// (the GLSL here is left unmarked, not /* glsl */: glsl-minify.mjs shortens marked shader names across the whole
// package at once, so marking it would rename the base runtime's uniforms and change its bundle; this entry's text
// ships as written, a few hundred bytes)
/** The cards' turn to the eye: goes right after `#include <begin_vertex>`, before the wind. Works in the plant's own
 * frame; the eye is brought into it through the model (and instance) matrix, which is taken to scale evenly. */
const cardPars = `
#ifdef FW_ALONG
attribute vec3 along;
#endif
attribute vec3 centre;
attribute vec2 corner;
uniform float uFace;
`;
const cardVertex = `
{
#ifdef USE_INSTANCING
  mat4 fwM = modelMatrix * instanceMatrix;
#else
  mat4 fwM = modelMatrix;
#endif
  mat3 fwR3 = mat3(fwM);
  float fwS2 = max(dot(fwR3[0], fwR3[0]), 1e-8);
  vec3 fwEye = transpose(fwR3) * (cameraPosition - fwM[3].xyz) / fwS2;
  vec3 fwV = normalize(fwEye - centre);
  vec3 fwX = cross(vec3(0.0, 1.0, 0.0), fwV);
  fwX = dot(fwX, fwX) > 1e-6 ? normalize(fwX) : vec3(1.0, 0.0, 0.0);
  vec3 fwY = cross(fwV, fwX);
#ifdef FW_ALONG
  // ('high', T-940: the card's long side along the way its leaves run, as seen from the eye; a way pointing at the eye
  // leaves the card upright)
  vec3 fwD = along - fwV * dot(along, fwV);
  float fwDl = length(fwD);
  if (fwDl > 1e-4) { fwY = normalize(mix(fwY, fwD / fwDl, smoothstep(0.1, 0.4, fwDl))); fwX = normalize(cross(fwY, fwV)); }
#endif
  transformed = mix(transformed, centre + fwX * corner.x + fwY * corner.y, uFace);
}
`;
// ('high', T-940: the detailed tier's occlusion on each card, applied as its leaf shader applies it: the sky light down
// to about half and cooler deep inside, the sun's to 0.7; so the two tiers answer the same lights alike)
const occPars = `
attribute float occlusion;
varying float vGameOcc;
`;
const occFrag = `
{
  float o = clamp(vGameOcc, 0.0, 1.0);
  vec3 amb = mix(vec3(0.5, 0.55, 0.62), vec3(1.0), pow(o, 1.5));
  reflectedLight.indirectDiffuse *= amb;
  reflectedLight.indirectSpecular *= amb;
  reflectedLight.directDiffuse *= mix(0.7, 1.0, o);
  reflectedLight.directSpecular *= mix(0.25, 1.0, o);
  // (T-941: the room's and the sun's highlight capped, as the detailed leaf caps its own: a card's sheen of the sky
  // otherwise greys the crown under an environment map)
  reflectedLight.indirectSpecular *= 0.3;
  reflectedLight.directSpecular *= 0.5;
}
`;
// (light through the leaves from every directional light behind them, as the detailed leaf shader's transmission
// does (T-941, after Barré-Brisebois and Bouchard 2011): a back-facing share and a forward lobe looking into the light,
// capped, in the leaf's own colour brought to full strength, so a backlit crown glows green as the detailed one does
// and not grey; the deep cards' baked shade already in diffuseColor)
/** 'low' (T-938, unchanged): the first directional light only, in the card's own colour. */
const backlightLow = `
#if NUM_DIR_LIGHTS > 0
outgoingLight += diffuseColor.rgb * directionalLights[0].color * (pow(clamp(dot(normalize(vViewPosition), -directionalLights[0].direction), 0.0, 1.0), 3.0) * uBack);
#endif
`;
const backlight = `
#if NUM_DIR_LIGHTS > 0
{
  vec3 fwT = diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), 1e-3) * 0.55 * uBack;
  vec3 fwVd = normalize(vViewPosition);
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    outgoingLight += directionalLights[ i ].color * fwT * min(max(0.0, -dot(normal, directionalLights[ i ].direction)) * 0.28 + pow(clamp(dot(fwVd, -directionalLights[ i ].direction), 0.0, 1.0), 4.0) * (0.08 + 0.35 * max(0.0, -dot(normal, directionalLights[ i ].direction))), 0.32);
  }
  #pragma unroll_loop_end
}
#endif
`;

/** Wraps a material's wind splice with the cards' turn and (`back` > 0) the backlight. */
function cards<M extends THREE.Material>(m: M, face: number, back: number, key: string, high = false, occ = false): M {
  const wind = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    wind.call(m, shader, renderer);
    shader.uniforms.uFace = { value: face };
    shader.uniforms.uBack = { value: back };
    const def = high ? '#define FW_ALONG\n' : '';
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${def}${cardPars}${occ ? occPars : ''}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${cardVertex}${occ ? 'vGameOcc = occlusion;' : ''}`);
    if (back > 0) shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uBack;').replace('#include <opaque_fragment>', `${high ? backlight : backlightLow}\n#include <opaque_fragment>`);
    if (occ) shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGameOcc;').replace('#include <aomap_fragment>', `${occFrag}\n#include <aomap_fragment>`);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

/** The baked cards' material (T-942): fixed cards, so no turn to the eye; the detailed occlusion and the backlight as
 * on the painted 'high' cards. Its normal map is the baked normal picture in each card's own frame (the vertex
 * normal and tangent are the card's), so each leaf on a card is lit as its detailed leaf is; three turns the frame
 * round on a face seen from behind, so a card is lit from whichever side the eye is. */
/** Light through the baked cards' leaves, as the detailed leaf shader lets it through (glsl/leaf.ts, after
 * Barré-Brisebois and Bouchard 2011): its colour the leaf's own base colour mixed three tenths toward the transmitted
 * colour, times the leaf's thinness (uTrans) and how open it is (its occlusion), the same back and forward lobes and
 * cap. Not the painted cards' term, which brought the colour to full strength and lit dark crowns far too bright. */
const bakedBacklight = `
#if NUM_DIR_LIGHTS > 0
{
  vec3 fwT = mix(diffuseColor.rgb * 1.45, uTransColour, 0.3) * uTrans * clamp((fwTexOcc - 0.3) / 0.7, 0.0, 1.0);
  vec3 fwVd = normalize(vViewPosition);
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    {
      // (in its own block: the loop is unrolled, one copy a light)
      float fwBk = max(0.0, -dot(normal, directionalLights[ i ].direction));
      outgoingLight += directionalLights[ i ].color * fwT * min(fwBk * 0.28 + pow(clamp(dot(fwVd, -directionalLights[ i ].direction), 0.0, 1.0), 4.0) * (0.08 + 0.35 * fwBk), 0.32);
    }
  }
  #pragma unroll_loop_end
}
#endif
`;
/** The detailed leaf's transmitted colour for a leaf colour (as materials.ts transColour): hue held toward green,
 * a little more saturated, light kept low. */
function transColourOf(leaf: string) {
  const hsl = new THREE.Color(leaf).getHSL({ h: 0, s: 0, l: 0 });
  return new THREE.Color().setHSL(Math.max(0.24, hsl.h - 0.008), Math.min(1, hsl.s * 1.05 + 0.04), Math.min(0.3, hsl.l * 1.3 + 0.03));
}
function bakedCardsMaterial<M extends THREE.Material>(m: M, recipe: Recipe): M {
  const wind = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    wind.call(m, shader, renderer);
    shader.uniforms.uTrans = { value: 1.25 - (recipe.foliage.thickness ?? 0.25) };
    shader.uniforms.uTransColour = { value: transColourOf(recipe.surface.leaf) };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${occPars}`).replace('#include <begin_vertex>', '#include <begin_vertex>\nvGameOcc = occlusion;');
    // (the occlusion each texel's own detailed leaf had, from the normal picture's alpha, where there is one)
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTrans;\nuniform vec3 uTransColour;\nvarying float vGameOcc;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#ifdef USE_NORMALMAP\nfloat fwTexOcc = texture2D(normalMap, vNormalMapUv).a;\n#else\nfloat fwTexOcc = vGameOcc;\n#endif')
      // (a card seen nearly edge-on is let go: its picture would be a sliver; it fades out by raising the alpha test as
      // the eye's ray grazes it, from a quarter of the way to edge-on)
      .replace('#include <alphatest_fragment>', '{ float fwFace = abs(dot(normalize(vNormal), normalize(vViewPosition))); if (diffuseColor.a < mix(1.01, 0.5, smoothstep(0.1, 0.35, fwFace))) discard; }')
      .replace('#include <aomap_fragment>', `${occFrag.replace('vGameOcc', 'fwTexOcc')}\n#include <aomap_fragment>`).replace('#include <opaque_fragment>', `${bakedBacklight}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'foliage-game-leaf-b2';
  return m;
}

/** A game mesh as a three.js geometry: position, normal, uv, `wind` (vec4), `color` (the baked shade) and, on
 * cards, `centre` and `corner`. */
export function gameBufferGeometry(m: GameGeometryLike['parts']['leaves'], occ = false) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2));
  g.setAttribute('wind', new THREE.BufferAttribute(m.wind, 4));
  g.setAttribute('color', new THREE.BufferAttribute(m.colour, 3));
  if (m.centre) g.setAttribute('centre', new THREE.BufferAttribute(m.centre, 3));
  if (m.corner) g.setAttribute('corner', new THREE.BufferAttribute(m.corner, 2));
  if (m.along) g.setAttribute('along', new THREE.BufferAttribute(m.along, 3));
  if (m.tangent) g.setAttribute('tangent', new THREE.BufferAttribute(m.tangent, 4));
  if (m.along || occ) g.setAttribute('occlusion', new THREE.BufferAttribute(m.occlusion, 1));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  return g;
}

export interface GamePlantOptions {
  /** How far each card turns to face the eye, 0 (as grown) .. 1 (fully); default 0.8. */
  face?: number;
  /** The backlight's strength (default 0.6). */
  back?: number;
  /** Whether the leaves receive shadows (default false for 'low', whose crown's own shade is baked in; true for
   * 'high', T-940). They always cast them. */
  leafShadows?: boolean;
  /** A baked atlas (T-942, bakeGamePlant): the cards wear it, fixed in place, in place of the painted pictures. */
  baked?: THREE.Texture;
  /** Its normal picture (T-942), in the cards' own frames (their `tangent`). */
  bakedNormal?: THREE.Texture;
  /** T-954: a baked bark atlas (bakeGamePlant's far bark): the bark is drawn on the atlas's geometry in the atlas
   * material (game-bark.ts), in place of the drawn bark picture. */
  bakedBark?: BarkAtlas;
}

/** A game-tier tree on a three.js scene: two meshes, `bark` and `leaves`, sharing one wind clock. Their geometry and
 * materials (and the shadow pass's, customDepthMaterial) may be handed to an InstancedMesh as they are. */
export class GamePlant extends THREE.Group {
  readonly wind: WindUniforms = createWindUniforms();
  readonly parts: { bark: THREE.Mesh; leaves: THREE.Mesh };
  private readonly motion: { sway: number; stiffness: number };

  constructor(geometry: GameGeometryLike, recipe: Recipe, options: GamePlantOptions = {}) {
    super();
    const r = normalise(recipe), face = options.face ?? 0.8;
    this.name = r.name;
    this.motion = r.motion;
    // (what the crown carries, core's `look`, kept for tools that measure the plant)
    this.userData.look = geometry.look;
    const settings: WindSettings = { height: Math.max(0.01, geometry.bounds.max[1] - geometry.bounds.min[1]), ...r.motion };
    const high = geometry.quality === 'high', map = options.baked ?? gameLeafAtlas(r, geometry.season, 1024, high ? 'high' : 'low', geometry.look ?? PLAIN);
    // ('high', T-940: the leaves and bark answer light as the detailed tier's do: a physically based material, metalness
    // 0, with the detailed leaf's roughness and environment strength (its sky and room light, scene.environment, which
    // a Lambert material does not take), and on the leaves the detailed occlusion applied as the detailed shader does)
    const ag = !!geometry.parts.leaves.along, gloss = r.foliage.gloss ?? 0.45, w = Math.max(0, gloss - 0.45) ** 2;
    // (T-1117a, WebGPU: the cards and the drawn bark as TSL, tsl/game.ts; the shadow pass takes the cut-out and the
    // wind from them, so no depth materials)
    const gm = gpuHooks.gamePlant?.({ high, along: ag, baked: !!options.baked, map, bakedNormal: options.bakedNormal, face, back: options.back ?? 0.6, roughness: 0.95 - 0.65 * gloss ** 1.5 + 0.3 * w, envMapIntensity: 0.45 + 0.5 * gloss, trans: 1.25 - (r.foliage.thickness ?? 0.25), transColour: transColourOf(r.surface.leaf), barkMap: high ? gameBarkTextureHigh(r, geometry.scars ?? []) : gameBarkTexture(r), wind: this.wind, settings }) as { leaf: THREE.Material; bark: THREE.Material } | undefined;
    const leafOpts = { map, vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide, ...(options.bakedNormal ? { normalMap: options.bakedNormal } : {}) };
    const leafMat = gm ? null! : high ? new THREE.MeshStandardMaterial({ ...leafOpts, metalness: 0, roughness: 0.95 - 0.65 * gloss ** 1.5 + 0.3 * w, envMapIntensity: 0.45 + 0.5 * gloss }) : new THREE.MeshLambertMaterial(leafOpts);
    const leaf = gm ? gm.leaf : options.baked ? bakedCardsMaterial(addWind(leafMat, this.wind, settings), r) : cards(addWind(leafMat, this.wind, settings), face, options.back ?? 0.6, high ? `foliage-game-leaf-h${ag ? 2 : 1}` : 'foliage-game-leaf-1', ag, ag);
    const leafDepth = gm ? undefined : options.baked ? Object.assign(addWind(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), this.wind, settings), { customProgramCacheKey: () => 'foliage-game-depth-b1' }) : cards(addWind(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), this.wind, settings), face, 0, ag ? 'foliage-game-depth-2' : 'foliage-game-depth-1', ag);
    const barkMap = high ? gameBarkTextureHigh(r, geometry.scars ?? []) : gameBarkTexture(r);
    const barkMat = gm ? gm.bark as THREE.MeshStandardMaterial : addWind(high ? new THREE.MeshStandardMaterial({ map: barkMap, vertexColors: true, metalness: 0, roughness: 0.92 }) : new THREE.MeshLambertMaterial({ map: barkMap, vertexColors: true }), this.wind, settings);
    if (!gm) barkMat.customProgramCacheKey = () => (high ? 'foliage-game-bark-h1' : 'foliage-game-bark-1');
    const barkDepth = gm ? undefined : addWind(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), this.wind, settings);
    const mk = (name: string, g: THREE.BufferGeometry, m: THREE.Material, d: THREE.Material | undefined) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.name = name;
      mesh.castShadow = true;
      // (the crown's own shade is baked into its colours: shadowed by itself again it went a muddy brown underneath)
      // ('high', T-940: its shade is the detailed occlusion, as the detailed leaves' is, and like them it takes the
      // crown's own shadow: in a scene lit mostly by one shadowing sun that shadow is much of how dark a crown is)
      mesh.receiveShadow = name === 'bark' || (options.leafShadows ?? high);
      mesh.customDepthMaterial = d;
      mesh.frustumCulled = false;
      this.add(mesh);
      return mesh;
    };
    // (T-954: a baked bark atlas, drawn as the leaf near form draws its own; the picture made above is not used)
    const bb = options.bakedBark;
    if (bb) barkMat.dispose();
    this.parts = { bark: mk('bark', bb ? bb.geometry : gameBufferGeometry(geometry.parts.bark), bb ? barkAtlasMaterial(bb, this.wind, settings) : barkMat, barkDepth), leaves: mk('leaves', gameBufferGeometry(geometry.parts.leaves, !!options.baked), leaf, leafDepth) };
  }

  /** Sets the wind clock (seconds) and strength (0..1), for both parts and every instance drawn with them. */
  update(time: number, strength: number) {
    updateWind(this.wind, time, strength, this.motion);
  }

  /** Frees the geometries, materials and the bark picture (the leaf atlas stays cached for the next plant). */
  dispose() {
    for (const m of Object.values(this.parts)) m.customDepthMaterial?.dispose();
    const bark = (this.parts.bark.material as THREE.MeshLambertMaterial).map;
    (this.parts.leaves.material as THREE.MeshLambertMaterial).map = null;
    disposeObject(this);
    // ('high' bark pictures are cached and shared, as the leaf atlas is: left for the next plant)
    if (!(bark && [...barks.values()].includes(bark as THREE.DataTexture))) bark?.dispose();
  }
}

/** A game-tier tree from core's growGame geometry and its recipe: at most two draw calls (bark, leaves). */
export function createGamePlant(geometry: GameGeometryLike, recipe: Recipe, options?: GamePlantOptions): GamePlant {
  return new GamePlant(geometry, recipe, options);
}

// ---- baked cards (T-942): each card's picture drawn from the detailed plant itself ----
// bakeGamePlant grows the game tier with core's bake plan (growGame's `bake` option), builds the detailed plant with
// its own materials (createPlant, with whatever leaf or bark pack the caller hands it, so the bake wears what the
// detailed plant wears), and for each picture draws ONLY its cluster's detailed triangles, orthographically along the
// card's normal, into the picture's atlas cell. The detailed materials are patched for the bake alone (a copy of each
// is made per bake, the detailed plant's own program keys get a suffix): their fragment output is the material's
// base colour, `diffuseColor` after the map, tint, season and variegation, linear and unlit, as the impostor bake
// does (impostor.ts); lighting is the game material's job. Each cell is drawn supersampled; coverage is the share of
// samples hit; colour is spread into the empty texels round each picture (a few rounds of the covered neighbours'
// mean, then the cell's mean), so filtering and mips do not fringe dark; alpha is scaled so the alpha-tested cover
// of each cell equals its true cover at every mip level (Castaño, "Computing Alpha Mipmaps", 2010, here held to the
// supersampled cover itself, so needles thinner than a texel still cover what they cover).
/** A baked atlas: RGBA8, rows from the bottom (texture v up), colour sRGB, alpha coverage; and its texture. */
export interface GameAtlas { size: number; grid: number; colour: Uint8Array; texture: THREE.DataTexture; bytes: number;
  /** The normal picture (RGB the card-frame normal · 0.5 + 0.5, linear; A the detailed occlusion; same layout), and its texture. */
  normal: Uint8Array; normalTexture: THREE.DataTexture }
export interface BakeGameOptions {
  /** 'high' (default) bakes; 'low' returns the painted T-938 pair, unchanged. */
  quality?: 'low' | 'high';
  /** The detailed plant already grown at detail 1 from the same recipe. */
  from?: PlantGeometry;
  /** Handed to createPlant for the detailed materials the bake draws with (a loaded leaf or bark pack). */
  plant?: PlantOptions;
  /** Pictures in the near atlas (default 64) and the far one (16); thick clusters crossed (default 'none'). */
  pictures?: number; farPictures?: number; cross?: 'none' | 'thick'; tilt?: [number, number]; cone?: number;
  /** Atlas sizes, near (1024) and far (512); samples a texel each way (2). */
  size?: number; farSize?: number; supersample?: number;
  /** How tall the whole plant is on screen, in pixels, where near and far are typically seen (default 360 and 120):
   * the detailed shaders' look by leaf size on screen is baked at that scale. */
  viewPx?: [number, number];
  /** Options for both GamePlants. */
  game?: GamePlantOptions;
  /** T-948: the near form: 'leaf', the detailed plant thinned to `nearBudget` triangles in the game tier's leaf
   * material (createLeafNearPlant), or 'cards', the baked cluster cards as before. Default 'leaf' (T-951: bushes too,
   * at their own budgets). With 'leaf' no near atlas is baked; far is the same either way. */
  near?: 'leaf' | 'cards';
  /** The leaf near form's triangle ceiling (default leafNearBudget of the recipe). */
  nearBudget?: number;
  /** T-951: the leaf near form's bark (createLeafNearPlant's `bark`): 'baked' by default, the detailed bark drawn into a
   * picture of the near mesh's own surface; 'detailed', the detailed material itself (no relief march). */
  nearBark?: 'baked' | 'detailed' | 'picture';
  /** T-951: the baked near bark's largest atlas (createLeafNearPlant's `barkSize`, 1024). */
  nearBarkSize?: number;
  /** T-954, a test: the far form's triangle count (core's growGame `farBudget`; default nine tenths of gameBudget's far
   * ceiling, a tree 494). */
  farBudget?: number;
  /** T-954: the far form's bark. 'baked' (default): the detailed bark material drawn into a small picture of the far
   * tubes' own surface (game-bark.ts, as the near bark), at 16 texels a metre on the trunk, at most `farBarkSize`
   * (256) square; 'picture': the drawn bark picture of T-941. */
  farBark?: 'baked' | 'picture';
  farBarkSize?: number;
  /** The far form. 'leaf' (T-955; T-956 the default for trees): `farLeaf`, grown as the leaf near form is (growGameLeaf:
   * the detailed plant's own leaves stochastically pruned and enlarged, Cook et al. 2007; the generator's own wood at
   * the highest detail that fits; the bark baked from the detailed bark into at most `farBarkSize` (256) square; the
   * lite leaf material, as near), at `farBudget` triangles (default core's gameLeafFarBudget: a tree 2,000; a bush
   * 2,000, a small one 900, a proposal) with core's gameFarLeafOptions. 'cards': the baked cards (`far`), at
   * `farBudget` or 494 on a tree, as before T-956, byte for byte. Default: core's gameFarForm (the leaf form for a tree
   * unless its leaves are rosette straps or its crown is bare; the cards for every bush). */
  far?: 'cards' | 'leaf';
  /** T-956: with the leaf far, whether the card far is baked at once as well (true), or only when something reads
   * `far` or `atlases.far` / `atlases.farBark` (default: the bake is put off, so a plant whose far is the leaf form
   * holds no card atlas: 1.4 MB less a tree, and a quicker bake). */
  farCards?: boolean;
  /** T-955: the leaf far form's largest leaf scale (core's growGameLeaf `maxScale`; default 4). */
  farMaxScale?: number;
  /** T-955, a test: the card far's flat clusters laid in their own plane on every crown (core's bake `plane`). */
  farPlane?: boolean;
  /** T-955: the leaf far form's cover aim (core's growGameLeaf `coverAim`; default 0.93, see there). */
  farCoverAim?: number;
  /** T-968: the lite leaves' coverage match on the near and far leaf forms (LeafNearPlantOptions.fade). */
  leafFade?: boolean | number;
  /** T-968: a fine- or compound-leaved tree's leaf far is at core's FINE_FAR_BUDGET (3,000) by default; false keeps 2,000. */
  farFine?: boolean;
}
/** The leaf near form's triangle ceiling: core's gameLeafBudget (T-951: a tree 12,000; a bush 8,000, a small bush or
 * hedge 3,500). Given only a kind, a bush is taken as a large one. */
export const leafNearBudget = (of: string | Recipe) => (typeof of === 'string' ? (of === 'bush' ? 8000 : 12000) : gameLeafBudget(normalise(of)));
/** A baked game plant: near and far, their atlases, and what the bake took. */
export interface GameBake { near: GamePlant | Plant;
  /** The card far form. T-956: where the far form is the leaf form, the cards are baked the first time this (or
   * `atlases.far`, `atlases.farBark`, `farCards()`) is read, with the renderer the bake was given, which must still be
   * alive then; `farCardsBaked` says whether they have been. */
  far: GamePlant;
  /** T-948: which near form `near` is: the leaf form (a Plant) or the baked cards (a GamePlant). */
  nearForm: 'leaf' | 'cards';
  /** T-956: which far form is the plant's far, the leaf form (`farLeaf`) or the cards (`far`), and why the cards
   * (core's gameFarForm reason; '' where asked for by `far`). */
  farForm: 'leaf' | 'cards'; farReason: GameFarReason;
  atlases: { near?: GameAtlas; far?: GameAtlas; nearBark?: BarkAtlas; farBark?: BarkAtlas; farLeafBark?: BarkAtlas };
  /** T-955: the leaf far form (`farForm` 'leaf'). */
  farLeaf?: Plant;
  /** T-956: the card far, baked now if it was put off (see `far`). */
  farCards(): GamePlant; readonly farCardsBaked: boolean;
  /** Bake time, ms (a put-off card bake adds its own when it runs); texture bytes of everything baked so far. */
  readonly ms: number; readonly textureBytes: number;
  /** T-956: the texture bytes a form draws with: near's own (its atlas or baked bark; a leaf near's leaves use the
   * detailed leaf atlas, not counted), far's (the leaf far's bark atlas, or the card far's atlas and bark). */
  formBytes(form: 'near' | 'far'): number;
  dispose(): void }

/** A copy of a detailed material whose output is its own base colour, unlit and linear (see above). */
/** The bake's screen scale (see bakeAtlas): how many bake pixels stand for one pixel of the view the card is for. */
const bakePx = { value: 1 };
function albedoOf(m: THREE.Material, mode: 'colour' | 'normal') {
  const c = m.clone(), before = m.onBeforeCompile, key = m.customProgramCacheKey();
  c.onBeforeCompile = (s, r) => {
    before.call(c, s, r);
    // (the detailed shaders choose a leaf's look by its size on screen, through the screen-space derivatives: a leaf a
    // few pixels long is drawn as the far blob, a large one with its picture, veins and glints. The bake draws each
    // cluster far larger than the card will be seen, so its derivatives are scaled to the view's: the picture shows
    // the cluster as the detailed plant would look at the distance the card is used at)
    s.uniforms.uGameBakePx = bakePx;
    s.fragmentShader = 'uniform float uGameBakePx;\n#define fwidth(x) (fwidth(x) * uGameBakePx)\n#define dFdx(x) (dFdx(x) * uGameBakePx)\n#define dFdy(x) (dFdy(x) * uGameBakePx)\n' + s.fragmentShader;
    // (the normal pass: the surface's normal, normal map and all, in the bake camera's frame, which is the card's)
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', mode === 'colour' ? 'gl_FragColor = vec4(material.diffuseColor, 1.0);' : `gl_FragColor = vec4(normalize(normal) * 0.5 + 0.5, ${/\bvOcc\b/.test(s.fragmentShader) ? 'clamp(vOcc, 0.0, 1.0)' : '1.0'});`);
  };
  c.customProgramCacheKey = () => `${key}-gamebake1${mode}`;
  // (both faces: a cluster is seen from whichever side its card faces)
  c.side = THREE.DoubleSide;
  return c;
}

/** Bakes one atlas from the detailed plant's meshes and a core bake plan. */
function bakeAtlas(renderer: THREE.WebGLRenderer, detailed: Plant, mats: Map<THREE.Material, THREE.Material[]>, plan: GameBakePlanLike, size: number, ss: number, H: number, viewPx: number): GameAtlas {
  const j = cardJob(detailed, mats, plan, size, ss, H, viewPx), px = j.px;
  const float = renderer.extensions.has('EXT_color_buffer_float');
  const target = new THREE.WebGLRenderTarget(px, px, { type: float ? THREE.FloatType : THREE.UnsignedByteType, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const read = float ? new Float32Array(px * px * 4) : new Uint8Array(px * px * 4), sc = float ? 1 : 1 / 255;
  const read2 = read.slice();
  for (let p = 0; p < j.NP; p++) {
    j.place(p);
    renderer.setRenderTarget(target);
    for (const [mode, out] of [[0, read], [1, read2]] as const) {
      j.draw(renderer, mode);
      renderer.readRenderTargetPixels(target, 0, 0, px, px, out);
    }
    j.take(p, read, read2, sc);
  }
  target.dispose();
  return j.finish();
}

/** bakeAtlas's twin for a WebGPU renderer (T-1117a): the same drawings, read back asynchronously (tsl/game.ts's
 * `gameBake`), the screen output off round each. */
async function bakeAtlasAsync(renderer: THREE.WebGLRenderer, api: GameBakeHook, detailed: Plant, mats: Map<THREE.Material, THREE.Material[]>, plan: GameBakePlanLike, size: number, ss: number, H: number, viewPx: number): Promise<GameAtlas> {
  const j = cardJob(detailed, mats, plan, size, ss, H, viewPx, (renderer as unknown as { coordinateSystem: number }).coordinateSystem), px = j.px;
  const target = api.target(px, px, true);
  try {
    for (let p = 0; p < j.NP; p++) {
      j.place(p);
      const got: Float32Array[] = [];
      for (const mode of [0, 1] as const) {
        // (T-1130: the bake's state (its target, a clear to nothing, no shadows) set round each draw only and put back
        // before the read-back is awaited. Left set across the wait, the page's own frames in between were drawn into
        // the bake's target, cleared to nothing, and its materials built with the shadow map off (three then warns
        // "Invalid generated code, expected a float" from each light's ShadowNode))
        const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
        renderer.setClearColor(0x000000, 0); renderer.autoClear = true; renderer.shadowMap.enabled = false;
        renderer.setRenderTarget(target as unknown as THREE.WebGLRenderTarget);
        api.output(false);
        try { j.draw(renderer, mode); } finally {
          api.output(true);
          renderer.setRenderTarget(was.target); renderer.setClearColor(was.clear, was.alpha); renderer.autoClear = was.auto; renderer.shadowMap.enabled = was.shadows;
        }
        got.push(await api.read(renderer, target, px, px));
      }
      j.take(p, got[0], got[1], 1);
    }
  } finally { target.dispose(); }
  return j.finish();
}

/** One atlas bake's state (bakeAtlas, bakeAtlasAsync): its meshes grouped by picture, the camera, and the sums. */
function cardJob(detailed: Plant, mats: Map<THREE.Material, THREE.Material[]>, plan: GameBakePlanLike, size: number, ss: number, H: number, viewPx: number, coordinateSystem?: number) {
  const G = plan.grid, cell = Math.floor(size / G), px = cell * ss, NP = plan.pictures.length;
  // (each part's triangles, grouped by picture: one index buffer a part, a draw range a picture)
  const scene = new THREE.Scene(), runs: { mesh: THREE.Mesh; at: number[]; n: number[]; mats: THREE.Material[]; bark: boolean }[] = [];
  for (const part of ['leaves', 'petals', 'bark'] as const) {
    const of = plan.members[part], src = detailed.parts[part];
    if (!of || !src) continue;
    const I = src.geometry.index!.array, byCl = new Map<number, number[]>();
    for (let t = 0; t < of.length; t++) if (of[t] >= 0) { const l = byCl.get(of[t]); if (l) l.push(t); else byCl.set(of[t], [t]); }
    const idx: number[] = [], at: number[] = [], n: number[] = [];
    for (let p = 0; p < NP; p++) {
      const l = byCl.get(plan.cluster[plan.pictures[p]]) ?? [];
      at.push(idx.length); n.push(l.length * 3);
      for (const t of l) idx.push(I[t * 3], I[t * 3 + 1], I[t * 3 + 2]);
    }
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(src.geometry.attributes)) g.setAttribute(k, a);
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, mats.get(src.material as THREE.Material)![0]);
    mesh.frustumCulled = false;
    scene.add(mesh);
    runs.push({ mesh, at, n, mats: mats.get(src.material as THREE.Material)!, bark: part === 'bark' });
  }
  // (a bare crown: more of the cards' triangles bark than leaves and flowers)
  const count = (k: 'leaves' | 'petals' | 'bark') => { let n = 0; for (const v of plan.members[k] ?? []) if (v >= 0) n++; return n; };
  const twiggy = count('bark') > count('leaves') + count('petals');
  const camera = new THREE.OrthographicCamera();
  camera.matrixAutoUpdate = false;
  const colour = new Uint8Array(size * size * 4), lin = new Float32Array(size * size * 3), cover = new Float32Array(size * size), nrm = new Float32Array(size * size * 3), occ = new Float32Array(size * size).fill(1);
  const m = new THREE.Matrix4(), shear = new THREE.Matrix4(), R = new THREE.Vector3(), U = new THREE.Vector3(), N = new THREE.Vector3();
  const k = 1 / (1 - 2 * plan.pad);
  if (coordinateSystem !== undefined) camera.coordinateSystem = coordinateSystem as THREE.CoordinateSystem;
  let views: number[][] = [[0, 0]], proj = new THREE.Matrix4(), d = 0;
  /** The camera set for picture p (and the bake's screen scale). */
  const place = (p: number) => {
    const q = plan.pictures[p], Q = plan.quads.subarray(q * 14, q * 14 + 14);
    d = plan.depth[q];
    R.set(Q[3], Q[4], Q[5]); U.set(Q[6], Q[7], Q[8]); N.set(Q[9], Q[10], Q[11]);
    m.makeBasis(R, U, N).setPosition(Q[0] + N.x * (d + 0.05), Q[1] + N.y * (d + 0.05), Q[2] + N.z * (d + 0.05));
    camera.matrix.copy(m); camera.matrixWorldNeedsUpdate = true; camera.updateMatrixWorld(true);
    camera.left = -Q[12] * k; camera.right = Q[12] * k; camera.bottom = -Q[13] * k; camera.top = Q[13] * k; camera.near = 0.01; camera.far = 2 * d + 0.1;
    camera.updateProjectionMatrix();
    for (const r of runs) r.mesh.geometry.setDrawRange(r.at[p], r.n[p]);
    // (bake pixels across the picture's height, over the pixels it spans in a view where the plant is viewPx tall)
    bakePx.value = Math.max(1, (px * (1 - 2 * plan.pad)) / Math.max(1e-3, viewPx * 2 * Q[13] / H));
    // (the cone of views, plan.cone: five drawings into one picture, each sheared so a point d in front of the plane
    // moves across it by d · cone, toward one of four sides, then the straight one; depth-tested together)
    proj = camera.projectionMatrix.clone(); views = plan.cone > 0 ? [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]] : [[0, 0]];
  };
  /** The colour (0) or normal (1) drawing of the placed picture into the renderer's current target. */
  const draw = (renderer: THREE.WebGLRenderer, mode: 0 | 1) => {
      for (const r of runs) r.mesh.material = r.mats[mode];
      renderer.clear();
      renderer.autoClear = false;
      for (const [a, b] of views) {
        // (view-space shear: x += a · cone · (z + d + 0.05), the camera sitting d + 0.05 in front of the plane)
        const t = plan.cone, zc = d + 0.05;
        shear.set(1, 0, a * t, a * t * zc, 0, 1, b * t, b * t * zc, 0, 0, 1, 0, 0, 0, 0, 1);
        camera.projectionMatrix.multiplyMatrices(proj, shear);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        // (twigs and stems only in the straight view: sheared, a long thin stem fans out into a broom)
        // (on a bare crown the twigs are the cards' own matter and take the whole cone)
        for (const r of runs) r.mesh.visible = !r.bark || twiggy || (!a && !b);
        renderer.render(scene, camera);
      }
      renderer.autoClear = true;
      camera.projectionMatrix.copy(proj); camera.projectionMatrixInverse.copy(proj).invert();
  };
  /** The two read-back drawings of picture p summed into its cell. */
  const take = (p: number, read: ArrayLike<number>, read2: ArrayLike<number>, sc: number) => {
    const x0 = (p % G) * cell, y0 = Math.floor(p / G) * cell;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      let hit = 0, cr = 0, cg = 0, cb = 0, nx = 0, ny = 0, nz = 0, oc = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const s = ((y * ss + sy) * px + x * ss + sx) * 4;
        if (read[s + 3] * sc < 0.5) continue;
        hit++; cr += read[s] * sc; cg += read[s + 1] * sc; cb += read[s + 2] * sc; nx += read2[s] * sc * 2 - 1; ny += read2[s + 1] * sc * 2 - 1; nz += read2[s + 2] * sc * 2 - 1; oc += read2[s + 3] * sc;
      }
      const t = (y0 + y) * size + x0 + x;
      if (hit) { lin[t * 3] = cr / hit; lin[t * 3 + 1] = cg / hit; lin[t * 3 + 2] = cb / hit; cover[t] = hit / (ss * ss); const l = Math.hypot(nx, ny, nz) || 1; nrm[t * 3] = nx / l; nrm[t * 3 + 1] = ny / l; nrm[t * 3 + 2] = nz / l; occ[t] = oc / hit; }
    }
  };
  const finish = (): GameAtlas => {
  for (const r of runs) r.mesh.geometry.dispose();
  // (colour into the empty texels: rounds of the covered neighbours' mean, then the cell's mean)
  const has = new Uint8Array(size * size);
  for (let t = 0; t < size * size; t++) has[t] = cover[t] > 0 ? 1 : 0;
  for (let c = 0; c < G * G; c++) {
    const x0 = (c % G) * cell, y0 = Math.floor(c / G) * cell, mean = [0, 0, 0];
    let n0 = 0;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) { const t = (y0 + y) * size + x0 + x; if (has[t]) { n0++; for (let j = 0; j < 3; j++) mean[j] += lin[t * 3 + j]; } }
    for (let pass = 0; pass < 4 && n0; pass++) {
      const now = has.slice();
      for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
        const t = (y0 + y) * size + x0 + x;
        if (has[t]) continue;
        let n = 0; const s = [0, 0, 0, 0, 0, 0, 0];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= cell || yy >= cell) continue;
          const u = (y0 + yy) * size + x0 + xx;
          if (has[u]) { n++; for (let j = 0; j < 3; j++) { s[j] += lin[u * 3 + j]; s[j + 3] += nrm[u * 3 + j]; } s[6] += occ[u]; }
        }
        if (n) { for (let j = 0; j < 3; j++) { lin[t * 3 + j] = s[j] / n; nrm[t * 3 + j] = s[j + 3] / n; } occ[t] = s[6] / n; now[t] = 1; }
      }
      has.set(now);
    }
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) { const t = (y0 + y) * size + x0 + x; if (!has[t]) { for (let j = 0; j < 3; j++) lin[t * 3 + j] = n0 ? mean[j] / n0 : 0; nrm[t * 3 + 2] = 1; } }
  }
  const normal = new Uint8Array(size * size * 4);
  for (let t = 0; t < size * size; t++) {
    for (let j = 0; j < 3; j++) colour[t * 4 + j] = toSrgb(lin[t * 3 + j]);
    colour[t * 4 + 3] = Math.round(255 * cover[t]);
    const l = Math.hypot(nrm[t * 3], nrm[t * 3 + 1], nrm[t * 3 + 2]) || 1;
    for (let j = 0; j < 3; j++) normal[t * 4 + j] = Math.round(255 * clamp(nrm[t * 3 + j] / l * 0.5 + 0.5, 0, 1));
    normal[t * 4 + 3] = Math.round(255 * clamp(occ[t], 0, 1));
  }
  const normalTexture = new THREE.DataTexture(normal, size, size, THREE.RGBAFormat);
  normalTexture.generateMipmaps = true; normalTexture.minFilter = THREE.LinearMipmapLinearFilter; normalTexture.magFilter = THREE.LinearFilter; normalTexture.needsUpdate = true;
  const texture = new THREE.DataTexture(colour, size, size, THREE.RGBAFormat);
  texture.mipmaps = coverMipsTrue(colour, size, G) as unknown as THREE.DataTexture['mipmaps'];
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return { size, grid: G, colour, texture, normal, normalTexture, bytes: Math.round(2 * size * size * 4 * 4 / 3) };
  };
  return { NP, px, place, draw, take, finish };
}

/** Coverage-held mips for a baked atlas: as coverMips, but each cell's wanted cover is its true (supersampled) cover,
 * the mean of its alpha, and level 0 is scaled too, so the alpha test keeps what thin needles and twigs cover. */
function coverMipsTrue(data: Uint8Array, size: number, grid: number) {
  const C0 = size / grid, want = new Float64Array(grid * grid);
  for (let c = 0; c < grid * grid; c++) { const x0 = (c % grid) * C0, y0 = Math.floor(c / grid) * C0; let s = 0; for (let y = 0; y < C0; y++) for (let x = 0; x < C0; x++) s += data[((y0 + y) * size + x0 + x) * 4 + 3]; want[c] = s / 255 / (C0 * C0); }
  const hold = (d: Uint8Array, w: number) => {
    const out = d.slice(), C = w / grid;
    for (let c = 0; c < grid * grid; c++) {
      const x0 = (c % grid) * C, y0 = Math.floor(c / grid) * C;
      const pass = (k: number) => { let n = 0; for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) if (d[((y0 + y) * w + x0 + x) * 4 + 3] * k >= 127.5) n++; return n / (C * C); };
      let lo = 0.25, hi = 16;
      for (let it = 0; it < 14; it++) { const mm = Math.sqrt(lo * hi); if (pass(mm) < want[c]) lo = mm; else hi = mm; }
      for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) { const i = ((y0 + y) * w + x0 + x) * 4 + 3; out[i] = Math.min(255, Math.round(d[i] * hi)); }
    }
    return out;
  };
  const mips = [{ data: hold(data, size), width: size, height: size }];
  for (let w = size, prev = data; w > 1; w >>= 1) {
    const nw = w >> 1, next = new Uint8Array(nw * nw * 4);
    for (let y = 0; y < nw; y++) for (let x = 0; x < nw; x++) {
      const a = (y * 2 * w + x * 2) * 4, o = (y * nw + x) * 4;
      for (let j = 0; j < 4; j++) next[o + j] = (prev[a + j] + prev[a + 4 + j] + prev[a + w * 4 + j] + prev[a + w * 4 + 4 + j] + 2) >> 2;
    }
    mips.push({ data: nw >= grid * 2 ? hold(next, nw) : next, width: nw, height: nw });
    prev = next;
  }
  return mips;
}

/** Bakes a tree's or bush's game tier with `renderer` (any WebGL renderer; its state is put back) and returns the near
 * and far GamePlants wearing the baked pictures. Without a renderer, use createGamePlant (the painted pictures). */
export async function bakeGamePlant(renderer: THREE.WebGLRenderer, input: Recipe, options: BakeGameOptions = {}): Promise<GameBake> {
  const t0 = performance.now(), recipe = normalise(input), full = options.from ?? grow({ ...recipe, detail: 1 });
  if (options.quality === 'low') {
    const near = createGamePlant(growGame(recipe, { level: 'near', from: full }), recipe, options.game), far = createGamePlant(growGame(recipe, { level: 'far', from: full }), recipe, options.game);
    return { near, far, nearForm: 'cards', farForm: 'cards', farReason: '', atlases: {}, farCards: () => far, farCardsBaked: true, ms: performance.now() - t0, textureBytes: 0, formBytes: () => 0, dispose() { near.dispose(); far.dispose(); } };
  }
  const nearForm = options.near ?? 'leaf';
  // (T-956: the far form, core's rule unless asked for)
  const rule = options.far ? { form: options.far, reason: '' as const } : gameFarForm(recipe, full), farForm = rule.form;
  const bake = { pictures: options.pictures, farPictures: options.farPictures, cross: options.cross, tilt: options.tilt, cone: options.cone, ...(options.farPlane ? { plane: true } : {}) };
  const gNear = nearForm === 'cards' ? growGame(recipe, { level: 'near', quality: 'high', from: full, bake }) : null;
  const ss = Math.max(1, Math.round(options.supersample ?? 2));
  const H = Math.max(0.05, full.bounds.max[1] - full.bounds.min[1]), vp = options.viewPx ?? [360, 120];
  let an: GameAtlas | null = null, af: GameAtlas | null = null, fb: BarkAtlas | null = null, far: GamePlant | null = null, ms = 0, gone = false;
  /** Bakes the near cards' atlas (when near is the cards) and, when `withFar`, the far cards' atlas and bark, from one
   * drawing of the detailed plant in its albedo materials. */
  const session = (withNear: boolean, withFar: boolean) => {
    const gFar = withFar ? growGame(recipe, { level: 'far', quality: 'high', from: full, bake, ...(options.farBudget && farForm === 'cards' ? { farBudget: options.farBudget } : {}) }) : null;
    const detailed = createPlant(full, recipe, options.plant);
    detailed.update(0, 0);
    const mats = new Map<THREE.Material, THREE.Material[]>();
    for (const mesh of Object.values(detailed.parts)) if (mesh) mats.set(mesh.material as THREE.Material, [albedoOf(mesh.material as THREE.Material, 'colour'), albedoOf(mesh.material as THREE.Material, 'normal')]);
    const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
    renderer.setClearColor(0x000000, 0); renderer.autoClear = true; renderer.shadowMap.enabled = false;
    try {
      if (withNear && gNear) an = bakeAtlas(renderer, detailed, mats, gNear.bake!, options.size ?? 1024, ss, H, vp[0]);
      if (gFar) {
        af = bakeAtlas(renderer, detailed, mats, gFar.bake!, options.farSize ?? 512, ss, H, vp[1]);
        if ((options.farBark ?? 'baked') === 'baked' && detailed.parts.bark) fb = bakeFarBark(renderer, gFar.parts.bark, detailed.parts.bark, options.farBarkSize ?? 256);
      }
    } finally {
      renderer.setRenderTarget(was.target); renderer.setClearColor(was.clear, was.alpha); renderer.autoClear = was.auto; renderer.shadowMap.enabled = was.shadows;
      for (const m of mats.values()) m.forEach((x) => x.dispose());
      detailed.dispose();
    }
    if (gFar && af) far = new GamePlant(gFar, recipe, { ...options.game, baked: (af as GameAtlas).texture, bakedNormal: (af as GameAtlas).normalTexture, ...(fb ? { bakedBark: fb } : {}) });
  };
  // (T-1117a: under WebGPU the same session, its pictures read back asynchronously; the bake copies are tsl/game.ts's)
  const sessionGPU = async (api: GameBakeHook, withNear: boolean, withFar: boolean) => {
    const gFar = withFar ? growGame(recipe, { level: 'far', quality: 'high', from: full, bake, ...(options.farBudget && farForm === 'cards' ? { farBudget: options.farBudget } : {}) }) : null;
    const detailed = createPlant(full, recipe, options.plant);
    detailed.update(0, 0);
    const mats = new Map<THREE.Material, THREE.Material[]>();
    for (const mesh of Object.values(detailed.parts)) if (mesh) mats.set(mesh.material as THREE.Material, [api.material(mesh.material as THREE.Material, 'albedo', 'colour', bakePx), api.material(mesh.material as THREE.Material, 'albedo', 'normal', bakePx)]);
    // (the renderer's state is set round each draw by bakeAtlasAsync and bakeBarkAtlasAsync, not across the awaits;
    // kept here only to be put back should a bake throw)
    const was = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
    try {
      if (withNear && gNear) an = await bakeAtlasAsync(renderer, api, detailed, mats, gNear.bake!, options.size ?? 1024, ss, H, vp[0]);
      if (gFar) {
        af = await bakeAtlasAsync(renderer, api, detailed, mats, gFar.bake!, options.farSize ?? 512, ss, H, vp[1]);
        if ((options.farBark ?? 'baked') === 'baked' && detailed.parts.bark) fb = await bakeFarBarkAsync(renderer, gFar.parts.bark, detailed.parts.bark, options.farBarkSize ?? 256);
      }
    } finally {
      renderer.setRenderTarget(was.target); renderer.setClearColor(was.clear, was.alpha); renderer.autoClear = was.auto; renderer.shadowMap.enabled = was.shadows;
      for (const m of mats.values()) m.forEach((x) => x.dispose());
      detailed.dispose();
    }
    if (gFar && af) far = new GamePlant(gFar, recipe, { ...options.game, baked: (af as GameAtlas).texture, bakedNormal: (af as GameAtlas).normalTexture, ...(fb ? { bakedBark: fb } : {}) });
  };
  // (the card far baked now where it is the far form or asked for; else put off until read)
  // (T-1117a: under WebGPU the cards cannot be baked later, when `far` is read, for a read-back there is asynchronous:
  // they are baked now)
  const api = (renderer as { isWebGPURenderer?: boolean }).isWebGPURenderer ? gpuHooks.gameBake?.() as GameBakeHook | undefined : undefined;
  const eager = farForm === 'cards' || options.farCards === true || !!api;
  if (api) { if (gNear || eager) await sessionGPU(api, !!gNear, eager); } else if (gNear || eager) session(!!gNear, eager);
  const farCards = (): GamePlant => {
    if (!far) {
      if (gone) throw new Error('bakeGamePlant: the bake was disposed');
      const t = performance.now();
      session(false, true);
      ms += performance.now() - t;
    }
    return far!;
  };
  // (the leaf forms: on WebGPU their bark baked asynchronously, createLeafNearPlantAsync)
  const leafNear = (g: PlantGeometry, r: Recipe, o: LeafNearPlantOptions): Plant | Promise<Plant> => (api ? createLeafNearPlantAsync(g, r, o) : createLeafNearPlant(g, r, o));
  const near = gNear && an ? new GamePlant(gNear, recipe, { ...options.game, baked: (an as GameAtlas).texture, bakedNormal: (an as GameAtlas).normalTexture })
    : await leafNear(growGameLeaf(recipe, { budget: options.nearBudget ?? leafNearBudget(recipe), from: full }), recipe, { plant: options.plant, bark: options.nearBark ?? 'baked', renderer, barkSize: options.nearBarkSize, fade: options.leafFade });
  // (T-955: the leaf far form, from the same detailed grow; its bark atlas counts with the rest)
  const farLeaf = farForm === 'leaf' ? await leafNear(growGameLeaf(recipe, { ...gameFarLeafOptions(recipe, options.farBudget, full, { fine: options.farFine }), ...(options.farMaxScale ? { maxScale: options.farMaxScale } : {}), ...(options.farCoverAim ? { coverAim: options.farCoverAim } : {}), from: full }), recipe, { plant: options.plant, bark: options.farBark === 'picture' ? 'picture' : 'baked', renderer, barkSize: options.farBarkSize ?? 256, fade: options.leafFade }) : undefined;
  const flb = ((farLeaf?.parts.bark?.material as THREE.Material | undefined)?.userData.barkAtlas as BarkAtlas | undefined) ?? undefined;
  // (T-951: the leaf near's baked bark picture counts with the atlases)
  const nb = gNear ? null : ((near as Plant).parts.bark?.material as THREE.Material | undefined)?.userData.barkAtlas as BarkAtlas | undefined;
  const cardBytes = () => ((af as GameAtlas | null)?.bytes ?? 0) + ((fb as BarkAtlas | null)?.bytes ?? 0);
  const atlases: GameBake['atlases'] = {
    ...(an ? { near: an } : {}), ...(nb ? { nearBark: nb } : {}), ...(flb ? { farLeafBark: flb } : {}),
    get far() { farCards(); return af ?? undefined; }, get farBark() { farCards(); return fb ?? undefined; },
  };
  ms = performance.now() - t0;
  return {
    near, nearForm, farForm, farReason: rule.reason, ...(farLeaf ? { farLeaf } : {}), atlases,
    get far() { return farCards(); }, farCards, get farCardsBaked() { return !!far; },
    get ms() { return ms; },
    get textureBytes() { return ((an as GameAtlas | null)?.bytes ?? 0) + cardBytes() + (nb?.bytes ?? 0) + (flb?.bytes ?? 0); },
    formBytes: (form) => (form === 'near' ? ((an as GameAtlas | null)?.bytes ?? 0) + (nb?.bytes ?? 0) : farForm === 'leaf' ? (flb?.bytes ?? 0) : cardBytes()),
    dispose() {
      gone = true;
      near.dispose(); (far as GamePlant | null)?.dispose(); farLeaf?.dispose();
      for (const a of [an, af] as (GameAtlas | null)[]) if (a) { a.texture.dispose(); a.normalTexture.dispose(); }
    },
  };
}

/** T-954: the far tubes' bark, baked from the detailed bark material. The far form's tubes are read back from the
 * detailed bark's own rings (core's `source`: each far vertex's detailed ring), so each far vertex is given that ring's
 * inputs to the detailed bark shader (attribute transfer from the full mesh to its simplification, after Cignoni,
 * Montani, Rocchini and Scopigno, "A general method for preserving attribute values on simplified meshes", 1998): its
 * bark v (metres along) and bark figures (girth, the plant's thickest girth, the stem's random), wind and occlusion;
 * its u is the tube's own 0..1 round, which the detailed shader's whole number of tiles round a stem makes seamless.
 * The tube mesh so dressed is baked by bakeBarkAtlas (game-bark.ts, the near bark's texture-space bake) at 16 texels
 * a metre on the trunk: about what a 60° view at 1080 lines gives a metre 60 m away, where far takes over. */
function farBarkMesh(bark: GameGeometryLike['parts']['bark'], det: THREE.Mesh): THREE.Mesh | null {
  const src = bark.source, dg = det.geometry;
  if (!src || src.length * 3 !== bark.positions.length || !bark.indices.length) return null;
  const n = src.length, g = new THREE.BufferGeometry(), U = dg.getAttribute('uv'), uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = bark.uvs[i * 2]; uv[i * 2 + 1] = src[i] >= 0 ? U.getY(src[i]) : 0; }
  g.setAttribute('position', new THREE.BufferAttribute(bark.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(bark.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('wind', new THREE.BufferAttribute(bark.wind, 4));
  // (the detailed bark's own occlusion, bark figures and tint at the ring; a root plate's vertices, with no ring, the
  // trunk's foot's)
  for (const name of ['occlusion', 'bark', 'barkJoint', 'tint']) {
    const a = dg.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!a) continue;
    const d = a.itemSize, out = new Float32Array(n * d), foot = Math.max(0, src.find((v) => v >= 0) ?? 0);
    for (let i = 0; i < n; i++) for (let q = 0; q < d; q++) out[i * d + q] = name === 'barkJoint' ? 0 : (a.array as Float32Array)[(src[i] >= 0 ? src[i] : foot) * d + q];
    g.setAttribute(name, new THREE.BufferAttribute(out, d));
  }
  g.setIndex(new THREE.BufferAttribute(bark.indices, 1));
  return new THREE.Mesh(g, det.material);
}
function bakeFarBark(renderer: THREE.WebGLRenderer, bark: GameGeometryLike['parts']['bark'], det: THREE.Mesh, max: number): BarkAtlas | null {
  const mesh = farBarkMesh(bark, det);
  if (!mesh) return null;
  const atlas = bakeBarkAtlas(renderer, mesh, 16, max);
  mesh.geometry.dispose();
  return atlas;
}
/** bakeFarBark's twin for a WebGPU renderer (T-1117a). */
async function bakeFarBarkAsync(renderer: THREE.WebGLRenderer, bark: GameGeometryLike['parts']['bark'], det: THREE.Mesh, max: number): Promise<BarkAtlas | null> {
  const mesh = farBarkMesh(bark, det);
  if (!mesh) return null;
  const atlas = await bakeBarkAtlasAsync(renderer, mesh, 16, max);
  mesh.geometry.dispose();
  return atlas;
}

/** A baked atlas as ImageData, top row first (for a canvas or a file). */
export function gameAtlasImage(a: GameAtlas): ImageData {
  const out = new Uint8ClampedArray(a.size * a.size * 4), row = a.size * 4;
  for (let y = 0; y < a.size; y++) out.set(a.colour.subarray((a.size - 1 - y) * row, (a.size - y) * row), y * row);
  return new ImageData(out, a.size, a.size);
}
/** A baked atlas as a PNG blob (a browser canvas encodes it). */
export async function gameAtlasPng(a: GameAtlas): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = c.height = a.size;
  c.getContext('2d')!.putImageData(gameAtlasImage(a), 0, 0);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('PNG encoding failed'))), 'image/png'));
}

// ---- the 'leaf' near form (T-947, a test) ----
/** How the leaf form's bark is drawn: 'detailed', the detailed tier's bark material with its relief march off
 * (barkRelief 'none', T-943); 'picture', the game tier's small tiling bark picture (gameBarkTexture) in a plain
 * physically based material, wind and all, no relief, no joint blend. */
export interface LeafNearPlantOptions { plant?: PlantOptions;
  /** T-951: 'baked' (the default when a renderer is given), the detailed bark material baked once into a picture of
   * this mesh's own surface (game-bark.ts) and worn in a plain lit material; 'detailed' (the default without one). */
  bark?: 'baked' | 'detailed' | 'picture';
  /** T-951: the renderer the 'baked' bark is drawn with. */
  renderer?: THREE.WebGLRenderer;
  /** T-951: the baked bark's largest atlas, texels square (1024; 512 is a quarter of the memory, the trunk then about
   * half as sharp). */
  barkSize?: number;
  /** T-948: the leaves' material: 'lite' (default), the game tier's cheaper leaf material (game-leaf.ts), or
   * 'detailed', the detailed tier's own. */
  leaf?: 'lite' | 'detailed';
  /** T-968: the lite leaves' coverage match (game-leaf.ts): on by default for enlarged leaves; false, off; a number,
   * its LITE_MATCH_PX, for matching it. */
  fade?: boolean | number }

/** The 'leaf' near form (core's growGameLeaf geometry: the detailed plant thinned to a triangle budget) on a three.js
 * scene: a Plant, drawn by the detailed tier's own leaf and petal materials, so it wears the detailed leaf atlas and
 * lights and moves as the detailed plant does; at most three draw calls (bark, leaves, petals). */
export function createLeafNearPlant(geometry: PlantGeometry, recipe: Recipe, options: LeafNearPlantOptions = {}): Plant {
  const r = normalise(recipe), plant = createPlant(geometry, r, { barkRelief: 'none', ...options.plant });
  const leaves = plant.parts.leaves;
  if ((options.leaf ?? 'lite') === 'lite' && leaves && (leaves.material as THREE.Material).userData.leafCard) {
    const old = leaves.material as THREE.MeshStandardMaterial;
    // (T-968: each drawn leaf's size against a detailed leaf's, for the lite material's coverage match: the scale, or its
    // square root for a rosette's straps, widened and not lengthened)
    const sc = (geometry as Partial<LeafNearGeometry>).leafForm?.leaves?.scale ?? 1;
    leaves.material = createLeafLiteMaterial(old, undefined, undefined, options.fade === false ? 1 : leafFormOf(r).strap ? Math.sqrt(sc) : sc, typeof options.fade === 'number' ? options.fade : undefined);
    // (the atlas is shared and cached: only the old material itself is freed)
    old.dispose();
  }
  const mesh = plant.parts.bark, barkMode = options.bark ?? (options.renderer ? 'baked' : 'detailed');
  // (T-948: three draws opaque meshes of equal render order by their materials' ids, oldest first; the bark's material
  // is made again after the leaves' so the leaves are drawn first, and the bark hidden behind them is rejected by the
  // depth test before its shader runs: in the field the bark drawn first cost more than the leaves themselves)
  if (barkMode !== 'picture' && mesh) plant.setBark(options.plant?.bark ?? null);
  if (barkMode === 'baked' && mesh && options.renderer) {
    // (T-951: drawn from the detailed bark just made, pack and all; the mesh then wears the atlas as its uv. A bark
    // pack put on later (setBark) is baked again from the bark's own uv)
    const g0 = mesh.geometry, renderer = options.renderer, settings = windSettingsOf(geometry, r);
    const wear = (a: BarkAtlas) => {
      const detailed = mesh.material as THREE.Material, was = mesh.geometry;
      mesh.geometry = a.geometry;
      if (was !== g0) was.dispose();
      mesh.material = barkAtlasMaterial(a, plant.wind, settings);
      detailed.dispose();
    };
    // (T-1117a: a WebGPU renderer reads its pixels back asynchronously: the bark is baked by the promise left on
    // userData.barkBake, which createLeafNearPlantAsync awaits; until then the mesh wears the detailed bark)
    const gpu = !!(renderer as { isWebGPURenderer?: boolean }).isWebGPURenderer;
    const bakeOn = () => { if (gpu) plant.userData.barkBake = bakeBarkAtlasAsync(renderer, mesh, 64, options.barkSize ?? 1024).then(wear); else wear(bakeBarkAtlas(renderer, mesh, 64, options.barkSize ?? 1024)); };
    bakeOn();
    const setBark = plant.setBark.bind(plant);
    const dispose = plant.dispose.bind(plant);
    plant.dispose = () => { dispose(); g0.dispose(); };
    plant.setBark = (bark) => { const was = mesh.geometry; mesh.geometry = g0; if (was !== g0) was.dispose(); setBark(bark); bakeOn(); };
  }
  if (barkMode === 'picture' && mesh) {
    (mesh.material as THREE.Material).dispose();
    const m = addWind(new THREE.MeshStandardMaterial({ map: gameBarkTexture(r), metalness: 0, roughness: 0.92 }), plant.wind, windSettingsOf(geometry, r));
    m.customProgramCacheKey = () => 'foliage-leafnear-bark-1';
    mesh.material = m;
  }
  return plant;
}

/** createLeafNearPlant, its baked bark awaited: what a page on a WebGPU renderer calls (T-1117a); on WebGL the same. */
export async function createLeafNearPlantAsync(geometry: PlantGeometry, recipe: Recipe, options: LeafNearPlantOptions = {}): Promise<Plant> {
  const plant = createLeafNearPlant(geometry, recipe, options);
  await (plant.userData.barkBake as Promise<void> | undefined);
  delete plant.userData.barkBake;
  return plant;
}

export { createLeafLiteMaterial, LITE_GAIN, LITE_THIN } from './game-leaf';
export { bakeBarkAtlas, bakeBarkAtlasAsync, barkAtlasMaterial, barkCharts, type BarkAtlas, type BarkAtlasLook } from './game-bark';
// (T-962: the cheap game bark, its tile baked once per bark recipe; added here at that engineer's request)
export { useGameBark, createGameBarkMaterial, bakeBarkTile, barkTileStats, prepareGameBark, type BarkTile, type BarkTileOptions } from './game-detailed-bark';
