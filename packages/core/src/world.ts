// @foliage/core/world: where plants stand on a terrain. A rectangle of land, a height function, and for each species
// a density, a mask and the heights and slopes it grows on, in; plain typed arrays per species (position, yaw, scale,
// seed), out. No three.js, so a server, a worker or a build script can lay a world out as a page does, and the same
// options always give the same bytes (every random number comes from core's seeded generator).
//
// The spacing is blue noise: Bridson's Poisson-disc sampling ("Fast Poisson Disk Sampling in Arbitrary Dimensions",
// Robert Bridson, SIGGRAPH 2007 sketch): a background grid of cells r/√2 across holds at most one point each, and new
// points are tried in the ring r..2r round an active point, k times, before that point is retired. That gives a
// candidate set no two of which stand nearer than r. Each candidate is then given to at most one species, with the
// chance that species' density (times its mask) over the candidates' own density, and kept only if no plant already
// kept stands nearer than the larger of the two plants' own spacings (dart throwing with a radius per class, after
// Wei, "Multi-Class Blue Noise Sampling", 2010, much simplified: one pass, the classes in the candidates' order).
// Written for this project from those descriptions; no code copied.
import { createRandom } from './random';

/** A picture used as a mask: its texels (rows from the top, as an image is stored) over a rectangle of land. */
export interface MaskImage {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Values a texel (default 4, RGBA). */
  channels?: number;
  /** Which value is read (default 0, red). */
  channel?: number;
  /** The land the picture covers, [x0, z0, x1, z1]; the picture's top row lies along z0. */
  rect: [number, number, number, number];
  /** What a texel's value is divided by to give 0..1 (default 255; 1 for float data). */
  scale?: number;
}

/** One species' rules. Every field but `density` has a default. */
export interface ScatterSpecies {
  /** Plants a square metre where the mask is 1 (the most a place can hold is also bounded by `spacing`). */
  density: number;
  /** No other plant nearer than this, metres (default 2). Between two species the larger of the two holds. */
  spacing?: number;
  /** 0..1 at a place (a function, or a picture through `maskFromImage`). Default: 1 everywhere. */
  mask?: ((x: number, z: number) => number) | MaskImage;
  /** Grows only at heights in [min, max] (the height function's y). */
  altitude?: [number, number];
  /** Grows only where the ground's slope, in degrees from level, is in [min, max]. */
  slope?: [number, number];
  /** Scale drawn uniformly from [min, max] (default [1, 1]). */
  scale?: [number, number];
  /** Yaw drawn uniformly from [min, max] radians (default [0, 2π]). */
  yaw?: [number, number];
}

export interface ScatterOptions {
  /** The land, [x0, z0, x1, z1] (metres). */
  area: [number, number, number, number];
  /** The ground's height at a place. */
  height: (x: number, z: number) => number;
  /** The ground's unit normal at a place, [x, y, z]. Default: from the height function by central differences 0.5 m apart. */
  normal?: (x: number, z: number) => [number, number, number];
  species: ScatterSpecies[];
  /** The seed (default 1). */
  seed?: number;
  /** Tries round each active point before it is retired (Bridson's k, default 30). */
  tries?: number;
  /** T-971: the number of plants asked for, all species together. Unset (the default): each species' density is a
   * ceiling and as many stand as the density, masks and spacing give. Set: every density is scaled by one factor k and
   * every spacing by 1/√k (so the room a plant takes keeps pace with how many are asked), k found by bisection until
   * the count is within `countTolerance` of the ask (see scatterCount). */
  count?: number;
  /** The share the count may miss by (default 0.01). */
  countTolerance?: number;
}

/** One species' plants: `count` of them, positions x, y, z (y on the ground), yaw (radians), scale and a seed each. */
export interface ScatterResult {
  count: number;
  positions: Float32Array;
  yaw: Float32Array;
  scale: Float32Array;
  seed: Uint32Array;
}

/** A mask callback from a picture: bilinear between texel centres, clamped at the edges, 0 outside its rectangle. */
export function maskFromImage(img: MaskImage): (x: number, z: number) => number {
  const ch = img.channels ?? 4, off = img.channel ?? 0, k = 1 / (img.scale ?? 255), [x0, z0, x1, z1] = img.rect, w = img.width, h = img.height;
  const at = (i: number, j: number) => img.data[(Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))) * ch + off] * k;
  return (x, z) => {
    if (x < x0 || x > x1 || z < z0 || z > z1) return 0;
    const u = ((x - x0) / (x1 - x0)) * w - 0.5, v = ((z - z0) / (z1 - z0)) * h - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
  };
}

/** Bridson's Poisson-disc candidates over a rectangle: x, z pairs, no two nearer than r. */
export function poissonDisc(area: [number, number, number, number], r: number, seed: number, tries = 30): Float64Array {
  const [x0, z0, x1, z1] = area, W = x1 - x0, H = z1 - z0;
  if (!(W > 0 && H > 0 && r > 0)) return new Float64Array(0);
  const rnd = createRandom(seed, 'world-poisson'), cs = r / Math.SQRT2, gw = Math.ceil(W / cs), gh = Math.ceil(H / cs);
  // (the background grid: each cell the index + 1 of the one point in it, 0 when empty)
  const grid = new Int32Array(gw * gh), pts: number[] = [], active: number[] = [], r2 = r * r;
  const add = (x: number, z: number) => {
    const n = pts.length / 2;
    pts.push(x, z); active.push(n);
    grid[Math.min(gh - 1, Math.floor(z / cs)) * gw + Math.min(gw - 1, Math.floor(x / cs))] = n + 1;
  };
  const free = (x: number, z: number) => {
    const gx = Math.floor(x / cs), gz = Math.floor(z / cs);
    for (let j = Math.max(0, gz - 2); j <= Math.min(gh - 1, gz + 2); j++) for (let i = Math.max(0, gx - 2); i <= Math.min(gw - 1, gx + 2); i++) {
      const q = grid[j * gw + i];
      if (q && (pts[(q - 1) * 2] - x) ** 2 + (pts[(q - 1) * 2 + 1] - z) ** 2 < r2) return false;
    }
    return true;
  };
  add(rnd.float() * W, rnd.float() * H);
  while (active.length) {
    const a = rnd.int(0, active.length - 1), p = active[a], px = pts[p * 2], pz = pts[p * 2 + 1];
    let found = false;
    for (let t = 0; t < tries; t++) {
      // (uniform over the ring's area, r..2r)
      const ang = rnd.float() * Math.PI * 2, rad = r * Math.sqrt(1 + 3 * rnd.float()), x = px + Math.cos(ang) * rad, z = pz + Math.sin(ang) * rad;
      if (x < 0 || z < 0 || x >= W || z >= H || !free(x, z)) continue;
      add(x, z); found = true; break;
    }
    if (!found) { active[a] = active[active.length - 1]; active.pop(); }
  }
  const out = new Float64Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) { out[i] = pts[i] + x0; out[i + 1] = pts[i + 1] + z0; }
  return out;
}

const DEG = 180 / Math.PI;

/** Lays the species out over the area: one result a species, in the order given. Deterministic: the same options
 * give the same bytes. The candidates are as dense as the smallest spacing allows (and at least dense enough for the
 * densest place), so a species reaches its density wherever its spacing leaves room. */
export function scatter(options: ScatterOptions): ScatterResult[] {
  return options.count !== undefined ? scatterCount(options).result : scatterOnce(options);
}

/** T-971: scatter to a count: bisection (on log k) for the factor k that scales every density by k and every spacing by
 * 1/√k, so the plants laid out come to `count` within `countTolerance` (default 1%). The count rises with k but not
 * smoothly (each k lays a new candidate set), so the search keeps the nearest result it has seen and stops after 24
 * layouts; when the largest k cannot reach the count (the masks, heights and slopes leave too little land) it returns
 * the most it found (the factor is capped so the candidates stay under 4 a plant asked or 100,000, and a million). Deterministic: the same options give the same steps. Returns the factor and the layouts tried. */
export function scatterCount(options: ScatterOptions): { result: ScatterResult[]; factor: number; tries: number } {
  const want = Math.max(0, Math.round(options.count ?? 0)), tol = Math.max(0, options.countTolerance ?? 0.01);
  const at = (k: number) => scatterOnce({ ...options, species: options.species.map((s) => ({ ...s, density: s.density * k, spacing: Math.max(0.05, (s.spacing ?? 2) / Math.sqrt(k)) })) });
  const total = (r: ScatterResult[]) => r.reduce((a, s) => a + s.count, 0);
  let best = { result: at(1), factor: 1 }, tries = 1;
  let n = total(best.result);
  if (want === 0 || Math.abs(n - want) <= tol * want) return { ...best, tries };
  // (a bracket first: k doubled or halved until the count crosses the ask, then halved in log k)
  // (the most k may be: the candidate set grows as k (its radius as 1/√k), held to 4 candidates a plant asked or
  // 100,000, whichever is more, and never over a million, so an ask the land cannot hold stops in a few seconds)
  const sp = options.species, most = sp.reduce((a, s) => a + Math.max(0, s.density), 0), A = Math.max(1e-9, (options.area[2] - options.area[0]) * (options.area[3] - options.area[1]));
  const r1 = Math.max(0.05, Math.min(...sp.map((s) => Math.max(0.05, s.spacing ?? 2)), most > 0 ? Math.sqrt(0.7 / most) * 0.8 : Infinity));
  const kMax = Math.min(1e4, Math.min(1e6, Math.max(4 * want, 1e5)) / ((A * 0.7) / (r1 * r1)));
  let lo = 1, hi = 1, nlo = n, nhi = n;
  const keep = (k: number, r: ScatterResult[], c: number) => { if (Math.abs(c - want) < Math.abs(total(best.result) - want)) best = { result: r, factor: k }; };
  while (tries < 24) {
    const k = n < want ? hi * 2 : lo / 2;
    if (k > kMax || k < 1e-6) break;
    const r = at(k), c = total(r); tries++;
    keep(k, r, c);
    if (Math.abs(c - want) <= tol * want) return { ...best, tries };
    if (c < want) { lo = k; nlo = c; if (n < want) hi = k; } else { hi = k; nhi = c; if (n >= want) lo = k; }
    if (nlo < want && nhi >= want && lo < hi) break;
    n = c;
  }
  while (tries < 24 && nlo < want && nhi >= want) {
    const k = Math.sqrt(lo * hi), r = at(k), c = total(r); tries++;
    keep(k, r, c);
    if (Math.abs(c - want) <= tol * want) break;
    if (c < want) { lo = k; nlo = c; } else { hi = k; nhi = c; }
  }
  return { ...best, tries };
}

function scatterOnce(options: ScatterOptions): ScatterResult[] {
  const { area, height, species } = options, seed = options.seed ?? 1;
  const masks = species.map((s) => (s.mask === undefined ? null : typeof s.mask === 'function' ? s.mask : maskFromImage(s.mask)));
  const spacing = species.map((s) => Math.max(0.05, s.spacing ?? 2));
  const most = species.reduce((a, s) => a + Math.max(0, s.density), 0);
  // (a Poisson-disc set of radius r holds about 0.7 / r² points a square metre; the candidates must be at least as
  // dense as the densest place asks)
  const r = Math.max(0.05, Math.min(...spacing, most > 0 ? Math.sqrt(0.7 / most) * 0.8 : Infinity));
  const cand = poissonDisc(area, r, seed, options.tries ?? 30), nc = cand.length / 2;
  const rho = nc / Math.max(1e-9, (area[2] - area[0]) * (area[3] - area[1]));
  const rnd = createRandom(seed, 'world-scatter');
  const normal = options.normal ?? ((x: number, z: number): [number, number, number] => {
    const e = 0.25, dx = height(x + e, z) - height(x - e, z), dz = height(x, z + e) - height(x, z - e), l = Math.hypot(dx, 2 * e, dz);
    return [-dx / l, (2 * e) / l, -dz / l];
  });
  // (the kept plants on a grid of cells as wide as the largest spacing, for the spacing test)
  const big = Math.max(...spacing, r), cw = big, gx0 = area[0], gz0 = area[1];
  const gw = Math.max(1, Math.ceil((area[2] - area[0]) / cw)), gh = Math.max(1, Math.ceil((area[3] - area[1]) / cw));
  const cells: number[][] = Array.from({ length: gw * gh }, () => []);
  const keptX: number[] = [], keptZ: number[] = [], keptS: number[] = [];
  const lists = species.map(() => ({ p: [] as number[], yaw: [] as number[], scale: [] as number[], seed: [] as number[] }));
  // (what each species should reach over the candidates: the sum of its chances)
  const want = new Float64Array(species.length), got = new Float64Array(species.length), used = new Uint8Array(nc);
  const chance = (k: number, x: number, z: number) => (Math.max(0, species[k].density) * (masks[k] ? Math.max(0, Math.min(1, masks[k]!(x, z))) : 1)) / rho;
  const tryPlace = (c: number, s: number, u1: number, u2: number, sd: number) => {
    const x = cand[c * 2], z = cand[c * 2 + 1], sp = species[s], y = height(x, z);
    if (sp.altitude && (y < sp.altitude[0] || y > sp.altitude[1])) return;
    if (sp.slope) {
      const n = normal(x, z), deg = Math.acos(Math.max(-1, Math.min(1, n[1]))) * DEG;
      if (deg < sp.slope[0] || deg > sp.slope[1]) return;
    }
    const ci = Math.min(gw - 1, Math.floor((x - gx0) / cw)), cj = Math.min(gh - 1, Math.floor((z - gz0) / cw));
    for (let j = Math.max(0, cj - 1); j <= Math.min(gh - 1, cj + 1); j++) for (let i = Math.max(0, ci - 1); i <= Math.min(gw - 1, ci + 1); i++) {
      for (const q of cells[j * gw + i]) {
        const need = Math.max(spacing[s], spacing[keptS[q]]);
        if ((keptX[q] - x) ** 2 + (keptZ[q] - z) ** 2 < need * need) return;
      }
    }
    cells[cj * gw + ci].push(keptX.length);
    keptX.push(x); keptZ.push(z); keptS.push(s); used[c] = 1; got[s]++;
    const l = lists[s], yaw = sp.yaw ?? [0, Math.PI * 2], sc = sp.scale ?? [1, 1];
    l.p.push(x, y, z); l.yaw.push(yaw[0] + (yaw[1] - yaw[0]) * u1); l.scale.push(sc[0] + (sc[1] - sc[0]) * u2); l.seed.push(sd);
  };
  for (let c = 0; c < nc; c++) {
    const x = cand[c * 2], z = cand[c * 2 + 1];
    // (every candidate draws the same numbers whether or not it is kept, so one species' rules do not move another's
    // plants: the pick, then the yaw, scale and seed)
    const pick = rnd.float(), u1 = rnd.float(), u2 = rnd.float(), sd = rnd.next();
    let acc = 0, s = -1;
    for (let k = 0; k < species.length; k++) {
      const p = chance(k, x, z);
      want[k] += Math.min(1, p);
      acc += p;
      if (s < 0 && pick < acc) s = k;
    }
    if (s >= 0) tryPlace(c, s, u1, u2, sd);
  }
  // A second pass over the candidates left over makes up what the spacing took (a hard-core thinning keeps fewer than
  // it is offered): each species' chance raised by its shortfall over the share of candidates still free. Its own
  // stream, so the first pass's plants do not move.
  const rnd2 = createRandom(seed, 'world-scatter-fill'), free = Math.max(1e-9, 1 - keptX.length / Math.max(1, nc));
  const boost = species.map((_, k) => (want[k] > 0 ? Math.max(0, want[k] - got[k]) / want[k] / free : 0));
  if (boost.some((b) => b > 0)) for (let c = 0; c < nc; c++) {
    const pick = rnd2.float(), u1 = rnd2.float(), u2 = rnd2.float(), sd = rnd2.next();
    if (used[c]) continue;
    const x = cand[c * 2], z = cand[c * 2 + 1];
    let acc = 0;
    for (let k = 0; k < species.length; k++) {
      if (got[k] >= want[k]) continue;
      acc += chance(k, x, z) * boost[k];
      if (pick < acc) { tryPlace(c, k, u1, u2, sd); break; }
    }
  }
  return lists.map((l) => ({ count: l.yaw.length, positions: Float32Array.from(l.p), yaw: Float32Array.from(l.yaw), scale: Float32Array.from(l.scale), seed: Uint32Array.from(l.seed) }));
}
