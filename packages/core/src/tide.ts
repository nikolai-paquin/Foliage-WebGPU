// Sea life on a rock (T-981, in @foliage/core/extras): which plants and animals live where on a shore or reef rock,
// and where on a given mesh to put them. Pure: a mesh and options in, placements out; three.js builds them
// (packages/three/src/dress.ts). Written for this project; no code copied.
//
// The bands. On a rocky shore the things fixed to the rock sort themselves by height in the tide, how long each can bear
// to be out of the water setting its top and what eats or outgrows it its foot (Stephenson and Stephenson, "The
// Universal Features of Zonation between Tide-Marks on Rocky Coasts", Journal of Ecology 37, 1949; Connell, "The
// influence of interspecific competition and other factors on the distribution of the barnacle Chthamalus stellatus",
// Ecology 42, 1961). The heights here are the ones the owner's rock tool paints in (shares of the tide range, 0 low
// water, 1 high water): coralline crust below 0.45, brown weed below 0.3, green weed below 1.05 on faces that look up,
// mussels 0.2–0.62, barnacles 0.5–1.02, the splash zone above about 1 bare. Below low water light falls off with depth
// (Jerlov, "Marine Optics", 1976: about an e-fold every 8 m in clear coastal water), so kelp and corals keep to lit,
// up-facing rock in the shallows and sponges, anemones and crusts take the shade and the deep.
import type { MeshData, PlantGeometry } from './geometry';
import { assemble } from './geometry';
import { createRandom } from './random';
import { surfacePoints, waves } from './attach';
import { clamp, cross, dot, norm, perpendicular, smooth, sub, type V } from './kit';

/** The groups a tide band names. */
export type TideGroup = 'crust' | 'brown' | 'green' | 'mussel' | 'barnacle' | 'kelp' | 'coral' | 'sponge' | 'anemone';

// (a band from lo to hi in the tide's shares, its edges soft over 0.04 either side)
const band = (x: number, lo: number, hi: number) => smooth(lo - 0.04, lo + 0.04, x) * (1 - smooth(hi - 0.04, hi + 0.04, x));

/**
 * How densely each group grows (0..1) at a point of rock: `at` its height as a share of the tide range (0 low water,
 * 1 high water, below 0 under water at low tide), `normalY` its normal's y (1 facing up, below 0 an overhang), `depth`
 * metres of water over it at low tide (0 above low water).
 */
export function tideBand(at: number, normalY: number, depth = 0): Record<TideGroup, number> {
  const shade = clamp(0.5 - 0.5 * normalY, 0, 1), up = smooth(0.1, 0.4, normalY), sub = 1 - smooth(-0.1, 0.02, at);
  const light = Math.exp(-depth / 8), lit = light * clamp(normalY, 0, 1);
  return {
    crust: Math.max(band(at, -9, 0.45) * (1 - 0.5 * clamp(at / 0.45, 0, 1)) * (0.35 + 0.65 * shade), sub * (0.3 + 0.7 * shade)) * 0.4,
    brown: band(at, -0.15, 0.3) * clamp(normalY + 0.7, 0, 1),
    green: band(at, -9, 1.05) * up * light * 0.6 * (1 - 0.8 * smooth(0.3, 1, at)),
    mussel: band(at, 0.2, 0.62),
    barnacle: band(at, 0.5, 1.02),
    kelp: sub * light * smooth(0.3, 0.7, normalY) * (1 - smooth(8, 25, depth)),
    coral: sub * Math.sqrt(lit) * smooth(0.15, 0.6, normalY) * (1 - smooth(12, 40, depth)),
    sponge: sub * (0.15 + 0.85 * shade) * (0.4 + 0.6 * smooth(2, 15, depth)),
    anemone: Math.max(sub, band(at, -9, 0.08) * 0.5) * (0.1 + 0.9 * shade) * 0.6,
  };
}

/** A plant a dressing may use: its id, group, triangles and reach (metres from its foot at scale 1), its size range;
 * `lift` (0 and up): how far it stands up toward the sky rather than straight out of the rock (it is left off faces
 * where that would grow it into the rock); `lie` (0..1): how far it lies down the slope instead (wrack at low tide:
 * such a plant is left off faces looking down or straight out, T-985: wrack in air hangs from its holdfast and cannot
 * stand off an overhang, and in a pool under one it would float up, not hang); `faces`: the range of a face's normal y it takes (T-985:
 * massive and branching coral heads on the tops, plating corals and sponges on the walls; default any);
 * `gap`: how near others may stand, as a share of its reach (default the dressing's `spacing`; under 1 they overlap,
 * so crusts merge); `sink`: how far its foot goes into the rock, as a share of its reach (default 0.05); `across`
 * (T-988): a fan, its net (its own x-y plane) turned square to the current (the mesh frame's x), so only on faces
 * looking within 60 degrees of across the current; a gorgonian's fan grows broadside to the prevailing flow (Wainwright
 * and Dillon, "On the orientation of sea fans", Biological Bulletin 136, 1969); `weight` (T-1003, default 1): how often
 * it is picked among its group's plants where several may go (a reef wall's cover mostly encrusting: Done 1982);
 * `cover` (T-1010): an encrusting kind that a dressing with `walls` lays first over the walls and overhangs, from a share
 * of the budget of their own, so the coral heads on the tops cannot spend it all first. */
export interface DressPlant { id: string; group: TideGroup; triangles: number; reach: number; scale?: [number, number]; lift?: number; lie?: number; gap?: number; sink?: number; faces?: [number, number]; across?: boolean; weight?: number; cover?: boolean }

export interface DressOptions {
  plants: DressPlant[];
  seed?: number;
  /** The tide range in metres (default 2); 0: no tide, all of the rock under `low` is under water. */
  tide?: number;
  /** The height of low water in the mesh's own frame (default 0). */
  low?: number;
  /** A scale on every band's density (default 1). */
  density?: number;
  /** T-988: a scale on the sponge and crust bands on walls and overhangs (faces whose normal y is under 0.6), where a
   * warm reef's walls are crowded with encrusting and plating life (default 1). T-1010: when set, the budget is also
   * shared out: the builders (coral heads) up to WALL_SHARE[0] of it, then the `cover` plants on the walls and
   * overhangs up to WALL_SHARE[1], then the rest; and the belt is laid as a warm reef's (tideBelt's `warm`). */
  walls?: number;
  /** The most triangles the dressing may take (default 30,000). */
  budget?: number;
  /** How near two placements may stand, as a share of their reaches added (default 0.75: they overlap a little). */
  spacing?: number;
  /** Only near this point (the mesh's frame) and within `radius` metres of it, the density fading over the outer
   * third: where a walker or the camera comes close, so the shells there can be dense and the stain carries the rest. */
  focus?: { at: V; radius: number };
  /** T-984: the barnacle, mussel, crust and green-weed bands are laid as a belt (tideBelt: a skin on the rock's own
   * triangles), so their shells are only a sprinkle: near `focus` as before, elsewhere at the belt's ragged edges. */
  belt?: boolean;
}

/** T-1010: with `walls`, the shares of the budget the coral heads on the tops may reach, then the wall cover, then the
 * rest (in that order). Before, the heads took 70% and the standing sponges and plates the rest, and a reef wall's
 * candidates were nearly all turned away for want of budget: 11 encrusting patches on 8.9 m² of wall in the reef scene. */
export const WALL_SHARE = [0.45, 0.7] as const;

/** The groups a belt can carry, in the order of tideBelt's `cover` channels. */
export const BELT_GROUPS = ['barnacle', 'mussel', 'crust', 'green'] as const;

// How far each belt stands off the rock where it is whole, metres: an acorn barnacle's cone, a mussel's shell lying on
// others, a crust's and a film's thickness (the shader's bumps carry the rest of the relief).
const RELIEF = [0.005, 0.012, 0.003, 0.001];

/** How whole each belt is (0..1) at a point of rock, its tide height `at` and normal `n`, the clump noise and the belt's
 * own patch noise read there: the band's density pushed through a ragged threshold, so a belt is solid in its band's
 * middle and breaks into patches toward its edges. Mussels crowd barnacles out where they overlap, as they do (Connell
 * 1961), and green weed covers crust. */
function coverAt(at: number, n: V, depth: number, w: number, v: number, warm = false): [number, number, number, number] {
  const b = tideBand(at, n[1], depth);
  // (T-1010: a warm reef's rock under water is not bare between its corals and sponges: crustose coralline algae and a
  // short algal turf share nearly all of it, the turf on the lit faces, the pink crust taking the shaded walls and
  // overhangs and lying under the turf's gaps; Steneck, "The ecology of coralline algal crusts: convergent patterns and
  // adaptive strategies", Annual Review of Ecology and Systematics 17, 1986; Littler and Littler, "Models of tropical
  // reef biogenesis: the contribution of algae", Progress in Phycological Research 3, 1984)
  if (warm && at < 0) {
    const turf = smooth(0.35, 0.8, 0.35 + 0.3 * smooth(-0.3, 0.8, n[1]) + 0.5 * w) * Math.exp(-depth / 12);
    return [0, 0, smooth(-0.2, 0.25, 0.4 + 0.5 * v), turf];
  }
  const mussel = smooth(0.3, 0.65, b.mussel * smooth(-0.15, 0.25, w) * (1 + 0.6 * v));
  const barnacle = smooth(0.35, 0.75, b.barnacle * (0.75 + 1.1 * v)) * (1 - mussel);
  const green = smooth(0.45, 0.85, (b.green / 0.6) * (0.6 + 1.2 * w)) * (1 - barnacle);
  const crust = smooth(0.45, 0.85, (b.crust / 0.4) * (0.7 + 1.4 * v)) * (1 - green);
  return [barnacle, mussel, crust, green];
}

/** The noises and heights a belt and its sprinkle share, so both read the same patches. */
function beltContext(P: ArrayLike<number>, seed: number, tide: number, low: number, warm = false) {
  const rng = createRandom(seed).fork('dress'), clump = waves(rng.fork('clump'), 6, 2), patch = waves(rng.fork('belt'), 6, 2);
  let foot = Infinity;
  for (let i = 1; i < P.length; i += 3) foot = Math.min(foot, P[i]);
  return (p: V, n: V) => {
    if (p[1] - foot < 0.02 + 0.2 * Math.max(0, -n[1])) return [0, 0, 0, 0] as [number, number, number, number];
    const at = tide > 0 ? (p[1] - low) / tide : p[1] < low ? -1 : 9;
    return coverAt(at, n, Math.max(0, low - p[1]), clump(p[0] * 3, p[1] * 3, p[2] * 3), patch(p[0] * 5, p[1] * 5, p[2] * 5), warm);
  };
}

// T-1017: a warm reef's belt broken up, so it is not one even wash of crust over the rock: bare rock in the hollows
// (each corner's concavity, its neighbours' mean less itself along its normal, an umbrella-operator Laplacian: Taubin,
// "A Signal Processing Approach to Fair Surface Design", SIGGRAPH 1995; sediment settles and grazers keep crusts out of
// crevices) and in patches of its own, and the olive turf in drifts across the crust (Steneck 1986; Littler and Littler
// 1984). Its own noises (forks 'bare' and 'drift'), so the dressing's placements, which read beltContext, do not move.
function warmVary(m: Pick<MeshData, 'positions' | 'normals' | 'indices'>, seed: number) {
  const P = m.positions, N = m.normals, I = m.indices, nv = P.length / 3, sum = new Float32Array(nv * 3), cnt = new Float32Array(nv), edge = new Float32Array(nv);
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = I[t + k], b = I[t + ((k + 1) % 3)];
    for (const [x, y] of [[a, b], [b, a]]) { for (let j = 0; j < 3; j++) sum[x * 3 + j] += P[y * 3 + j]; cnt[x]++; edge[x] += Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]); }
  }
  const rng = createRandom(seed).fork('dress'), bare = waves(rng.fork('bare'), 6, 2), drift = waves(rng.fork('drift'), 6, 2);
  return (i: number, c: [number, number, number, number]) => {
    if (!cnt[i]) return;
    const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    let hol = 0;
    for (let j = 0; j < 3; j++) hol += (sum[i * 3 + j] / cnt[i] - P[i * 3 + j]) * N[i * 3 + j];
    hol /= edge[i] / cnt[i];
    const keep = smooth(-0.7, -0.4, bare(x * 4, y * 4, z * 4)) * (1 - 0.85 * smooth(0.08, 0.25, hol));
    c[2] *= keep;
    c[3] = Math.max(c[3], smooth(0.1, 0.4, drift(x * 2.5, y * 5, z * 2.5) + 0.2 * N[i * 3 + 1]) * (keep > 0.5 ? 1 : 0.3));
  };
}

/**
 * The belts on a mesh (T-984): its own triangles wherever a barnacle, mussel, crust or green-weed belt covers any of
 * their corners, each corner pushed out along its normal by the belts' thickness there (a skin a few millimetres
 * proud, thinning to 1 mm at the edges), with `cover`, four numbers a corner, how whole each belt is (BELT_GROUPS'
 * order). It costs at most the rock's own triangles; the shells, cones and crust grain are drawn on it by the shader
 * (packages/three/src/dress.ts), as a texture-less displacement would be (Cook, "Shade Trees", SIGGRAPH 1984: a
 * surface's small relief as a shading term, not geometry). Seeded as dressRock is, so its patches are the sprinkle's.
 */
export function tideBelt(mesh: Pick<MeshData, 'positions' | 'normals' | 'indices'>, o: { seed?: number; tide?: number; low?: number; warm?: boolean }) {
  const P = mesh.positions, N = mesh.normals, I = mesh.indices, cover = new Float32Array((P.length / 3) * 4), positions = new Float32Array(P.length);
  const at = beltContext(P, o.seed ?? 1, o.tide ?? 2, o.low ?? 0, o.warm), vary = o.warm ? warmVary(mesh, o.seed ?? 1) : null;
  for (let i = 0; i < P.length / 3; i++) {
    const n: V = [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]], c = at([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], n);
    if (vary && (c[2] > 0 || c[3] > 0)) vary(i, c);
    let lift = c.some((x) => x > 0) ? 0.001 : 0;
    for (let g = 0; g < 4; g++) { cover[i * 4 + g] = c[g]; lift += RELIEF[g] * c[g]; }
    for (let k = 0; k < 3; k++) positions[i * 3 + k] = P[i * 3 + k] + n[k] * lift;
  }
  const kept: number[] = [];
  for (let t = 0; t < I.length; t += 3) if ([0, 1, 2].some((k) => cover.subarray(I[t + k] * 4, I[t + k] * 4 + 4).some((x) => x > 0.02))) kept.push(I[t], I[t + 1], I[t + 2]);
  return { positions, normals: new Float32Array(N), indices: new Uint32Array(kept), cover, triangles: kept.length / 3 };
}

/** One thing on the rock: its plant id and group, its foot, its turn (a quaternion x, y, z, w taking +y to its
 * standing direction), its size and a seed. */
export interface Placement { plant: string; group: TideGroup; position: V; rotation: [number, number, number, number]; scale: number; seed: number }

/**
 * Placements over any mesh (positions, normals and indices; the rest is not read): candidate points spread over the
 * surface by area (Turk, "Generating Random Points in Triangles", Graphics Gems, 1990: surfacePoints), each given a
 * group by its tide band's densities, then kept only if it stands far enough from those kept before (dart throwing:
 * Cook, "Stochastic Sampling in Computer Graphics", 1986, over a grid of cells as Bridson, "Fast Poisson Disk Sampling
 * in Arbitrary Dimensions", 2007, does) and the triangle budget allows. Seeded on its own stream.
 */
export function dressRock(mesh: Pick<MeshData, 'positions' | 'normals' | 'indices'>, o: DressOptions): { placements: Placement[]; triangles: number } {
  const P = mesh.positions, I = mesh.indices, tide = o.tide ?? 2, low = o.low ?? 0, k = o.density ?? 1, budget = o.budget ?? 30000, f = o.focus;
  const gap = (d: DressPlant) => d.gap ?? o.spacing ?? 0.75, rng = createRandom(o.seed ?? 1).fork('dress'), groups = new Map<TideGroup, DressPlant[]>();
  for (const p of o.plants) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  const out: Placement[] = [];
  if (!o.plants.length) return { placements: out, triangles: 0 };
  const big = Math.max(...o.plants.map((p) => p.reach * (p.scale?.[1] ?? 1) * gap(p))) * 2, small = Math.min(...o.plants.map((p) => p.reach * (p.scale?.[0] ?? 1) * gap(p)));
  const top = low + (tide > 0 ? 1.1 * tide : 0), near = (p: V) => (f ? 1 - smooth(0.66, 1, Math.hypot(p[0] - f.at[0], p[1] - f.at[1], p[2] - f.at[2]) / f.radius) : 1);
  // (only the triangles that can carry anything: under the splash zone, and near the focus)
  let area = 0, foot = Infinity;
  const live: number[] = [];
  for (let i = 1; i < P.length; i += 3) foot = Math.min(foot, P[i]);
  for (let t = 0; t < I.length; t += 3) {
    const at = (i: number): V => [P[I[t + i] * 3], P[I[t + i] * 3 + 1], P[I[t + i] * 3 + 2]], a = at(0), e = cross(sub(at(1), a), sub(at(2), a));
    if (![0, 1, 2].some((i) => at(i)[1] < top && near(at(i)) > 0)) continue;
    live.push(I[t], I[t + 1], I[t + 2]);
    area += Math.sqrt(dot(e, e)) / 2;
  }
  // (enough candidates to cover that about six times with the smallest plant, at most 60,000; and a low noise that
  // gathers mussels, sponges and anemones into clumps and leaves bare rock between)
  const want = Math.min(60000, Math.ceil((6 * area) / (Math.PI * small * small))), clump = waves(rng.fork('clump'), 6, 2);
  const cells = new Map<string, [V, number][]>(), cell = (p: V, d = [0, 0, 0]) => p.map((v, i) => Math.floor(v / big) + d[i]).join();
  let tris = 0;
  // (two passes over the same candidates: first what builds the belt or the reef, mussels, barnacles, weed, kelp and
  // coral, then what fills between, crusts, sponges, anemones and green weed, so the fillers cannot spend the budget
  // first; the first pass may take 70% of it)
  const spots = surfacePoints({ ...mesh, indices: new Uint32Array(live) } as MeshData, rng.next(), want), FILL = ['crust', 'sponge', 'anemone', 'green'];
  const beltAt = o.belt ? beltContext(P, o.seed ?? 1, tide, low, !!o.walls) : null;
  // (T-1010: with `walls`, a pass between the two for the wall cover alone: pass 2, on faces under 0.6, `cover` plants)
  const W = !!o.walls, cap = (pass: number) => (W ? [WALL_SHARE[0], 1, WALL_SHARE[1]][pass] : pass ? 1 : 0.7);
  for (const pass of W ? [0, 2, 1] : [0, 1]) for (const { p, n } of spots) {
    // (nothing on the rock's foot where it meets the ground, nor on the faces just above it that look down into it)
    if (p[1] - foot < 0.02 + 0.2 * Math.max(0, -n[1])) continue;
    if (pass === 2 && n[1] >= 0.6) continue;
    const at = tide > 0 ? (p[1] - low) / tide : p[1] < low ? -1 : 9, b = tideBand(at, n[1], Math.max(0, low - p[1])), w = clump(p[0] * 3, p[1] * 3, p[2] * 3);
    b.mussel *= smooth(-0.15, 0.25, w);
    b.sponge *= smooth(-0.3, 0.2, w);
    b.anemone *= smooth(-0.3, 0.2, -w);
    if (o.walls && n[1] < 0.6) { b.sponge *= o.walls; b.crust *= o.walls; }
    // (a belted band: its shells only at the belt's ragged edge, where cover is neither none nor whole, and near the
    // focus at full density)
    if (beltAt) {
      const c = beltAt(p, n);
      BELT_GROUPS.forEach((g, i) => { b[g] *= Math.max(f ? near(p) : 0, 0.3 * 4 * c[i] * (1 - c[i])); });
    }
    let total = 0;
    for (const g of groups.keys()) if (FILL.includes(g) === !pass || (pass === 2 && !groups.get(g)!.some((e) => e.cover))) b[g] = 0; else total += b[g];
    const pick = rng.float() * Math.max(1, total), keep = rng.float() < Math.min(1, total) * k * near(p);
    if (!keep) continue;
    let g: TideGroup | undefined, s = 0;
    for (const h of groups.keys()) if (!g && (s += b[h]) >= pick) g = h;
    if (!g) continue;
    const list = groups.get(g)!.filter((e) => (pass !== 2 || e.cover) && (!e.faces || (n[1] >= e.faces[0] && n[1] <= e.faces[1])) && (!e.across || Math.abs(n[0]) < 0.5));
    if (!list.length) continue;
    // (by weight where any plant has one, so a dressing without weights draws its random numbers as before)
    let d = list[0];
    if (list.some((e) => e.weight !== undefined)) { let w = rng.float() * list.reduce((t, e) => t + (e.weight ?? 1), 0); for (const e of list) if ((w -= e.weight ?? 1) < 0) { d = e; break; } } else d = list[rng.int(0, list.length - 1)];
    const sc = rng.range(d.scale?.[0] ?? 1, d.scale?.[1] ?? 1), r = d.reach * sc * gap(d);
    if (tris + d.triangles > budget * cap(pass)) continue;
    // (its standing direction: the normal, lifted toward the sky by `lift` or laid down the slope by `lie`; not where
    // that would grow it into the rock)
    const down = norm([n[0] * n[1], n[1] * n[1] - 1, n[2] * n[1]], perpendicular(n)), l = d.lift ?? 0, ly = d.lie ?? 0;
    const u = norm([n[0] * (1 - ly) + down[0] * ly, n[1] * (1 - ly) + down[1] * ly + l, n[2] * (1 - ly) + down[2] * ly]);
    // (nor where it would reach down through the ground; nor, for what lies down, on a face looking down or out)
    if (dot(u, n) < 0.3 || p[1] + u[1] * d.reach * sc * 2 < foot || (ly > 0 && n[1] < 0.1)) continue;
    let free = true;
    for (let x = -1; x <= 1 && free; x++) for (let y = -1; y <= 1 && free; y++) for (let z = -1; z <= 1 && free; z++) {
      for (const [q, rq] of cells.get(cell(p, [x, y, z])) ?? []) if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < r + rq) { free = false; break; }
    }
    if (!free) continue;
    const key = cell(p);
    cells.set(key, [...(cells.get(key) ?? []), [p, r]]);
    tris += d.triangles;
    // (then a random turn about it; the foot set into the rock so a curved face leaves no gap under it)
    let q: [number, number, number, number] = u[1] < -0.9999 ? [1, 0, 0, 0] : [u[2], 0, -u[0], 1 + u[1]];
    const ql = Math.hypot(...q);
    q = q.map((v) => v / ql) as typeof q;
    let a = rng.float() * Math.PI;
    // (a fan across the current: of 24 turns about u, the one bringing its net's normal (local z) nearest the current)
    if (d.across) {
      let best = -1;
      for (let t = 0; t < 24; t++) {
        const h = (t / 24) * Math.PI, z: V = [Math.sin(2 * h), 0, Math.cos(2 * h)];
        // (z turned by q: v + 2 w (qv x v) + 2 qv x (qv x v), w the scalar part)
        const qv: V = [q[0], q[1], q[2]], c1 = cross(qv, z), c2 = cross(qv, c1), along = Math.abs(z[0] + 2 * q[3] * c1[0] + 2 * c2[0]);
        if (along > best) { best = along; a = h; }
      }
    }
    const c = Math.cos(a), si = Math.sin(a);
    q = [q[0] * c - q[2] * si, q[1] * c + q[3] * si, q[2] * c + q[0] * si, q[3] * c - q[1] * si];
    // (sunk deeper the more it leans off the normal, so a head turned up on a wall has no side of its foot in the
    // water: a foot of about a third of its reach, tilted by the angle between u and n, rises by that much times its sine)
    const sink = ((d.sink ?? 0.05) + (l > 0 ? 0.35 : 0) * Math.sqrt(Math.max(0, 1 - dot(u, n) ** 2))) * sc * d.reach;
    out.push({ plant: d.id, group: g, position: [p[0] - n[0] * sink, p[1] - n[1] * sink, p[2] - n[2] * sink], rotation: q, scale: sc, seed: rng.next() });
  }
  return { placements: out, triangles: tris };
}

/** A plant's geometry bent onto a ball of curvature `c` (1 / its radius in metres; below 0 a hollow): each point lowered
 * by c (x² + z²) / 2 and its normal turned to match, so a patch of shells or crust laid on a convex rock follows it. */
export function curl(g: PlantGeometry, c: number): PlantGeometry {
  if (!c) return g;
  const parts: PlantGeometry['parts'] = {};
  for (const [name, m] of Object.entries(g.parts) as [keyof PlantGeometry['parts'], MeshData][]) {
    const P = m.positions.slice(), N = m.normals.slice();
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], z = P[i + 2], ny = N[i + 1];
      P[i + 1] -= (c * (x * x + z * z)) / 2;
      const a = N[i] + c * x * ny, b = N[i + 2] + c * z * ny, l = Math.hypot(a, ny, b) || 1;
      N[i] = a / l; N[i + 1] = ny / l; N[i + 2] = b / l;
    }
    parts[name] = { ...m, positions: P, normals: N };
  }
  return assemble(parts);
}

/** A bed or crust recipe's structure made a patch `spread` metres across, its shells as close together as before. */
export function patchOf<S extends { spread: number; blades: number }>(s: S, spread: number): S {
  return { ...s, spread, blades: clamp(Math.round(s.blades * (spread / s.spread) ** 2), 6, 200) };
}

/** The plants a dressing uses by default, by sea: a cold temperate shore or a warm reef. `patch`: shells and crusts are
 * grown as patches this wide (patchOf) and bent to the rock (curl); `detail` the level they are grown at (a patch of
 * six shells at 0.1 costs about 36 triangles a shell, so a barnacle belt is thousands of small instanced clusters);
 * `over`: fields laid over the plant's own structure and surface for its place on a rock; `of` (T-1010): the recipe it
 * is grown from when that is not its id (a second colour of the same plant). */
export const TIDE_PLANTS: Record<'cold' | 'warm', (Omit<DressPlant, 'triangles' | 'reach'> & { patch?: number; detail?: number; of?: string; over?: { structure?: object; surface?: object } })[]> = {
  cold: [
    { id: 'coralline-crust', group: 'crust', scale: [0.5, 1.4], patch: 0.2, detail: 0.1, gap: 0.45, sink: 0.12, over: { surface: { bark: '#8a5a6c' } } },
    // (wrack at low tide: four fronds forking three times, darker and wet, lying down the slope)
    { id: 'bladderwrack', group: 'brown', scale: [0.8, 1.3], lie: 0.6, gap: 0.5, detail: 0.3, over: { structure: { stems: 4, forks: 3 }, surface: { bark: '#3a3212', leaf: '#433a14' } } },
    // (green weed as a low wet fringe: small, darker tufts)
    { id: 'sea-lettuce', group: 'green', scale: [0.2, 0.4], lie: 0.4, gap: 0.6, detail: 0.1, over: { surface: { bark: '#2a4a16', leaf: '#386a22' } } },
    // (T-988: on the rock the shells blue-black, their edges as dark as the rest: the plant's own pale accent read as
    // light seams between them)
    { id: 'mussel-bed', group: 'mussel', scale: [0.8, 1.3], patch: 0.07, detail: 0.1, gap: 0.45, sink: 0.15, over: { surface: { bark: '#15161f', barkAccent: '#232638', barkRough: 0.45 } } },
    { id: 'barnacles', group: 'barnacle', scale: [1.4, 2.2], patch: 0.035, detail: 0.1, gap: 0.3, sink: 0.1 },
    { id: 'oarweed', group: 'kelp', scale: [0.8, 1.2], lift: 0.8 },
    { id: 'sea-anemone', group: 'anemone', scale: [0.4, 0.8], gap: 0.7 },
    // (T-1020: the cold shore's sponge kept as it was, the older sheet in its older orange)
    { id: 'encrusting-sponge', group: 'sponge', scale: [0.6, 1.2], patch: 0.25, detail: 0.1, gap: 0.5, sink: 0.08, over: { structure: { lobes: 0 }, surface: { bark: '#c05a18', barkAccent: '#e08a40', barkDeep: '#5a2008' } } },
  ],
  warm: [
    { id: 'coralline-crust', group: 'crust', scale: [0.5, 1.4], patch: 0.2, detail: 0.1, gap: 0.45, sink: 0.12, over: { surface: { bark: '#8a5a6c' } } },
    // (coral heads packed by their own size, touching, growing toward the light; massive and branching heads only on
    // the tops, T-985)
    { id: 'brain-coral', group: 'coral', scale: [0.2, 0.4], lift: 2, gap: 0.95, sink: 0.1, faces: [0.6, 1] },
    { id: 'boulder-coral', group: 'coral', scale: [0.3, 0.6], lift: 2, gap: 0.95, sink: 0.1, faces: [0.6, 1] },
    { id: 'finger-coral', group: 'coral', scale: [0.7, 1.2], lift: 3, gap: 0.9, faces: [0.5, 1] },
    { id: 'staghorn-coral', group: 'coral', scale: [0.5, 0.9], lift: 3, gap: 0.9, faces: [0.5, 1] },
    // (plate coral on the walls, in the shaded band the sponges take: where a wall is too dark for a massive head a
    // plating coral spreads its whorls outward and up to the light; Done, "Patterns in the distribution of coral
    // communities across the central Great Barrier Reef", Coral Reefs 1, 1982)
    // (T-1003: smaller plates too, and more of them, so a wall is covered and not dotted)
    { id: 'lettuce-coral', group: 'sponge', scale: [0.25, 0.65], lift: 1.5, gap: 0.7, faces: [-0.2, 0.7], weight: 1.5 },
    { id: 'tube-sponge', group: 'sponge', scale: [0.5, 0.9], lift: 2.5, gap: 0.8 },
    // (T-988: the walls' cover: rope sponges standing out and curling up, and sea fans standing straight out from
    // walls that look across the current, small, their nets broadside to it)
    { id: 'rope-sponge', group: 'sponge', scale: [0.4, 0.7], lift: 1.2, gap: 0.7, faces: [-0.3, 0.6] },
    { id: 'sea-fan', group: 'sponge', scale: [0.22, 0.38], gap: 0.6, sink: 0.04, faces: [-0.25, 0.4], across: true },
    // (T-1003: the walls' encrusting cover, picked three times as often as the standing sponges and laid closer)
    // (T-1010: and laid first over the walls and overhangs, from a share of the budget of their own: `cover`)
    // (T-1020: as lobed cushions, at detail 0.2 so the margin has 29 points round and the cushion four rings; sunk less,
    // a sixtieth of their reach, since the cushion's own skirt reaches under the rock; their colours duller, Rützler 1978)
    { id: 'encrusting-sponge', group: 'sponge', scale: [0.6, 1.4], patch: 0.25, detail: 0.2, gap: 0.3, sink: 0.02, weight: 3, cover: true },
    // (T-1010: a reef wall's encrusting sponges are of many colours side by side, not one orange: a yellow and a deep
    // red one, the same sponge grown in their colours; Rützler, "Sponges in coral reefs", in Stoddart and Johannes,
    // "Coral reefs: research methods", UNESCO 1978)
    { id: 'encrusting-sponge-yellow', of: 'encrusting-sponge', group: 'sponge', scale: [0.5, 1.1], patch: 0.25, detail: 0.2, gap: 0.3, sink: 0.02, weight: 1.5, cover: true, over: { surface: { bark: '#a87a2e', barkAccent: '#c09450', barkDeep: '#40280c' } } },
    { id: 'encrusting-sponge-red', of: 'encrusting-sponge', group: 'sponge', scale: [0.5, 1.1], patch: 0.25, detail: 0.2, gap: 0.3, sink: 0.02, weight: 1.5, cover: true, over: { surface: { bark: '#7c3526', barkAccent: '#9a5038', barkDeep: '#341008' } } },
    { id: 'sea-anemone', group: 'anemone', scale: [0.4, 0.8], gap: 0.7 },
    { id: 'feather-duster', group: 'anemone', scale: [0.8, 1.2], lift: 1, gap: 0.6, detail: 0.05 },
  ],
};
