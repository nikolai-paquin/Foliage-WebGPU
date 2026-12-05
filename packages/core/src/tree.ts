// The tree generator: a recipe's structure and foliage in, bark and leaf meshes out.
//
// Method: Jason Weber and Joseph Penn, "Creation and Rendering of Realistic Trees", SIGGRAPH 1995. A tree is a
// trunk (level 0) carrying levels of child stems (scaffold branches, side branches, twigs), each stem a curved,
// tapering tube described by a few numbers per level: how many children, how long next to their parent, at what
// angle from it (down angle) and turned how far round it (rotation), how it curves (curve, curve back, curve
// variation), and where along the parent the children start (the bare trunk). The scaffold branches' lengths follow
// a crown shape envelope (Weber and Penn's "shape": conical, spherical, hemispherical, ...), and the trunk may split
// into leaders ("fork", their segment splits). Written here from the paper's description; nothing is copied.
//
// Additions of our own, each named where it is done:
//   - tropism per segment: a droop toward the ground that grows along a branch, and a pull up toward the light
//     (in the spirit of Weber and Penn's attraction up, and of the tropisms in Prusinkiewicz and Lindenmayer,
//     "The Algorithmic Beauty of Plants", 1990);
//   - side branches and twigs spread mostly sideways, not evenly all round (plagiotropy: broadleaf limbs fan out
//     flat rather than as bottle brushes);
//   - radii by the pipe model (Shinozaki, Yoda, Hozumi and Kira, "A quantitative analysis of plant form: the pipe
//     model theory", 1964), which is Leonardo da Vinci's rule that a limb's cross-section is shared out among the
//     limbs it carries;
//   - tubes framed by rotation-minimising frames (Wang, Jüttler, Zheng and Liu, "Computation of Rotation Minimizing
//     Frames", ACM Transactions on Graphics, 2008: the double reflection method), so they do not twist;
//   - leaves set round twigs by phyllotaxis: a fixed divergence angle between one leaf and the next (137.5°, the
//     golden angle, gives the spiral of H. Vogel, "A better way to construct the sunflower head", Mathematical
//     Biosciences, 1979; 180° is alternate, two per node at 90° opposite and decussate);
//   - the trunk's large form as geometry, after the observation that bark's own relief is millimetres to centimetres
//     while the trunk's form (buttress roots, flutes, spiral grain, burls) is the scale of its radius, so the one is
//     modelled and the other shaded (as in Bloomenthal, "Modeling the Mighty Maple", SIGGRAPH 1985, which models the
//     trunk's root flare and bulges as a lofted, displaced surface): `flute` lobes the cross-section, `twist` winds
//     the lobes round with height (spiral grain, at the angle the bark shader shears its furrows by: grainTan),
//     `gnarl` adds smooth noise bulges, kinks in the centre line and burls where limbs leave; buttress roots turn
//     out and run below the ground, so the trunk meets the floor in a lobed curve, not a hem;
//   - self-pruning: a scaffold branch left alone far below the rest of the crown is shed, as shaded lower limbs are
//     (the crown-rise of shade-intolerant trees; see Horn, "The Adaptive Geometry of Trees", 1971), and twigs deep
//     inside the crown carry fewer leaves than those on its sunlit shell;
//   - whorls (`whorl`): scaffolds set in rings of equal height round a single leader, as in spruce and fir, whose
//     excurrent form the conical crown shape and a zero fork already give (Weber and Penn's own conifer examples);
//   - weeping (`weep`): a gravitropism on the finest stems that turns them straight down soon after they leave
//     their parent, so they hang as pendulous curtains (a willow, a birch's fine twigs);
//   - the floor and the pruning envelope: a stem that would pass below the ground, or (for bushes) outside the crown
//     envelope, is regrown shorter until it fits, after Weber and Penn's pruning (section 4.6 of the paper);
//   - bushes: several stems from the ground instead of one trunk (bushPlan in grow.ts maps a bush recipe here);
//   - needles (`leafShape` 4): narrow cards round the twigs like a bottle brush, each mapped onto the painted needle;
//     near the camera (`needleShoots`, detail 0.6 and up) the crown's outermost shoots are built as real needles
//     instead, one thin triangle each (see nearShoot in leafMesh);
//   - sub-twigs (levels 4 and 5) and fine twiglets (`fineTwigs`, leafless), built as three-sided tubes of one segment
//     (6 triangles) and drawn only near full detail, after the observation in Weber and Penn (section 4.7) that the
//     finest stems need only suggest their volume; `branchDensity` multiplies every level's count, and per level the
//     children's span on the parent, thickness, zig-zag (`crook`: alternate kinks at each node, as sympodial twigs
//     grow, Hallé, Oldeman and Tomlinson, "Tropical Trees and Forests", 1978) and upturn are set;
//   - leaf arrangement presets (alternate, opposite, whorled, spiral, tufted at the twig tips, pendulous);
//   - leaf cluster cards (`cluster`): one card, folded along its twig, showing a painted twig of many leaves, in place of the
//     single cards those leaves would have been (the billboard-cloud idea of Décoret, Durand, Sillion and Dorsey,
//     "Billboard Clouds for Extreme Model Simplification", SIGGRAPH 2003, as games apply it to foliage: many leaves
//     baked into one textured card that keeps their place and orientation), single leaves kept on the crown's shell.
//
// Determinism: every random number comes from a labelled fork of the recipe's seed. The skeleton never depends on
// `detail`, so every level of detail is the same tree.
import { assemble, MeshBuilder, type MeshData, type PlantGeometry } from './geometry';
import type { Random } from './random';
import { isNeedle, leafShapeIndex, needsExtras, type BushEnvelope, type Foliage, type TreeStructure } from './recipe';
// (the small vector helpers on plain tuples, shared with the low plants)
import { tube, type Wind } from './kit';
import { add, clamp, cross, dot, GOLDEN, LEAF_ATLAS_GRID, LEAF_SINGLE_GRID, len, lerp, norm, perpendicular, RAD, rotate, scale, smooth, sub, UP, type V } from './kit';

/** A bush's stems from the ground and the envelope they are pruned to (from a bush recipe by bushPlan, grow.ts). */
export interface BushPlan { stems: number; spread: number; envelope: BushEnvelope; length?: number; shear?: number; canes?: number; thorns?: number; standard?: number }
/** What the generator grows: a tree's structure, or a bush's as tree fields plus its stems and envelope. */
/** bark: surface.barkType, which the trunk's form reads (see rootLobes and crossSection). */
export type TreePlan = TreeStructure & { bush?: BushPlan; age?: number; bark?: string };

/** The season a recipe grows in when it names none (summer: the plant exactly as its recipe describes it). */
export const SUMMER = 0.25;

/**
 * One leaf through the year (season 0 early spring, 0.25 summer, 0.6 autumn's peak, 1 winter). `mode` 0 deciduous,
 * 1 evergreen, 2 a herb (turns and browns but keeps its leaves). Every time a leaf keeps comes from its own seeded
 * `tint`, and `open` (0 deep in the crown .. 1 on its sunlit shell) brings the outside forward: buds open, and leaves
 * turn, from the crown's outside in. So scrubbing the season only moves thresholds; no random choice is redrawn.
 * Returns the leaf's size factor (0: fallen, leave it off) and its tint with the season's colour code added: tint +
 * T + 32 B + 1024 F, whole numbers 0..31 each, T the autumn turn (green to the species' surface.autumn), B browning,
 * F the fresh yellow-green of new leaves. The leaf shader (@foliage/three glsl/leaf.ts) reads them back.
 */
export function leafSeason(season: number, mode: number, tint: number, open: number): [number, number] {
  if (season === SUMMER) return [1, tint];
  const h = (tint * 7919.31) % 1, h2 = (tint * 104.73 + 0.37) % 1;
  let k = 1, turn = 0, brown = 0, fresh = 0;
  if (season < SUMMER) {
    const p = season / SUMMER;
    fresh = (1 - smooth(0.25, 1, p)) * (mode === 1 ? open * open : 1);
    // (a deciduous bud opens at its own time, and grows to full size over a fifth of the spring)
    if (!mode) { const te = 0.85 * Math.min(1, 0.88 * h + 0.35 * (1 - open)); k = smooth(te - 0.05, te + 0.15, p); if (k < 0.02) return [0, 0]; }
  } else if (mode === 1) brown = 0.3 * smooth(0.6, 1, season);
  else {
    const tt = 0.32 + 0.16 * (1 - open) + 0.18 * h;
    // (each leaf falls at its own time after it has turned; one in sixty clings on through the winter, brown)
    const td = mode || h2 < 0.016 ? 2 : Math.min(0.985, tt + 0.1 + 0.34 * h2);
    if (season >= td) return [0, 0];
    // (by early autumn every leaf has begun to lose its green, the deep ones too: a fifth of the turn at least, so the
    // crown's cool depth tone leaves them a warm yellow-green among the turned ones, not blue-green; summer untouched)
    turn = Math.max(smooth(tt, tt + 0.16, season), 0.22 * smooth(0.3, 0.5, season));
    brown = td > 1 ? smooth(0.66, 0.92, season) : 0.5 * smooth(td - 0.12, td, season);
  }
  const q = (x: number) => Math.round(x * 31);
  return [k, Math.min(tint, 0.99) + q(turn) + 32 * q(brown) + 1024 * q(fresh)];
}

/** The leaf atlas is a grid of LEAF_ATLAS_GRID × LEAF_ATLAS_GRID cells; each card shows exactly one cell, stem at the
 * bottom centre of the cell (v low), tip (or the twig's far end) at the top centre. The cells whose column and row
 * are both below LEAF_SINGLE_GRID (the 2 × 2 block at u, v < 0.5) hold single leaves; the other twelve hold leaf
 * clusters, each a painted twig with about `clusterSize` leaves (a branched needled shoot for needles). */
export { LEAF_ATLAS_GRID, LEAF_SINGLE_GRID };
/** Whether the atlas cell at column cx, row cy holds a leaf cluster (otherwise a single leaf). */
export const isClusterCell = (cx: number, cy: number) => cx >= LEAF_SINGLE_GRID || cy >= LEAF_SINGLE_GRID;
/** The cluster cells as [column, row], in a fixed order. */
export const LEAF_CLUSTER_CELLS: readonly (readonly [number, number])[] = Array.from({ length: LEAF_ATLAS_GRID * LEAF_ATLAS_GRID }, (_, i) => [i % LEAF_ATLAS_GRID, Math.floor(i / LEAF_ATLAS_GRID)] as const).filter(([x, y]) => isClusterCell(x, y));
/** How long one leaf is painted in a cluster cell, in cell units: the contract between the atlas painter (which
 * draws the twig's leaves this long) and the generator (which makes a cluster card leafSize / this across, so the
 * painted leaves are as large as single leaves). More leaves a cluster, smaller cells' worth each. For needles, the
 * length of one needled shoot (one single needle card) within the branched shoot. */
export function clusterLeafLength(leafShape: number | string, clusterSize: number): number {
  if (isNeedle(leafShape)) return 0.6;
  // (above 15 leaves the cell holds a branched spray, a main stem and side shoots, so its leaves may be smaller)
  return clamp(0.4 * Math.sqrt(7 / Math.max(1, clusterSize)), clusterSize > 15 ? 0.15 : 0.24, 0.46);
}

// ---- small vector helpers (plain tuples; the generator is not hot enough to need more) ----
export const DOWN: V = [0, -1, 0];
export const lerpV = (a: V, b: V, t: number): V => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Unit d turned toward unit target by at most `angle` radians. */
function turnToward(d: V, target: V, angle: number): V {
  if (angle <= 0) return d;
  const between = Math.acos(clamp(dot(d, target), -1, 1));
  if (between < 1e-6) return d;
  let axis = cross(d, target);
  if (len(axis) < 1e-9) axis = perpendicular(d); // (exactly opposite: any axis will do)
  return norm(rotate(d, norm(axis), Math.min(angle, between)));
}
/** Some unit vector at right angles to unit d. */

// ---- Weber and Penn's crown shapes: branch length as a share of the longest, by `ratio`, which runs from 1 at the
// bottom of the crown to 0 at the top. ----
export const CROWN_SHAPES = ['conical', 'spherical', 'hemispherical', 'cylindrical', 'tapered cylindrical', 'flame', 'inverse conical', 'tend flame'] as const;
function shapeRatio(shape: number, ratio: number): number {
  const r = clamp(ratio, 0, 1);
  switch (shape) {
    case 0: return 0.2 + 0.8 * r;
    case 1: return 0.2 + 0.8 * Math.sin(Math.PI * r);
    case 2: return 0.2 + 0.8 * Math.sin(0.5 * Math.PI * r);
    case 3: return 1;
    case 4: return 0.5 + 0.5 * r;
    // (flame: Weber and Penn's runs to nothing at the crown's foot, which left the lowest limbs as bare stubs with
    // their leaf cards on the trunk; held at a quarter there, they clothe the column down to its foot)
    case 5: return r <= 0.7 ? r / 0.7 : Math.max(0.25, (1 - r) / 0.3);
    case 6: return 1 - 0.8 * r;
    default: return r <= 0.7 ? 0.5 + 0.5 * (r / 0.7) : 0.5 + 0.5 * ((1 - r) / 0.3);
  }
}

/** One stem (trunk, leader, branch or twig) as a sampled centre line. Arrays hold one entry per node. */
export interface Stem {
  level: number;
  pos: V[];
  tan: V[]; // unit tangent
  ref: V[]; // rotation-minimising normal (unit, at right angles to tan)
  s: number[]; // 0 at the base, 1 at the tip
  rad: number[];
  arc: number[]; // metres along from the base
  length: number;
  /** Wind bend weight at the base (the parent's weight where this stem leaves it); 1 at the tip. 0 for trunk and leaders. */
  bend0: number;
  /** Wind phase of the scaffold branch this stem belongs to (0 on the trunk). */
  phase: number;
  /** Rounder root flare on the trunk only. */
  flare: number;
  /** Where along this stem children may start and end (shares of its length). */
  kidsFrom: number;
  /** Which row of LEVEL builds its bark: its level, except that the finest level is always built as twigs. */
  tier: number;
  /** Ring segments round the stem at full detail. */
  sides: number;
  rng: Random;
  /** The radius at s, exactly (rad holds it at the nodes only), and the root flare's share of it (radius ×
   * (1 + flareAt(s))). */
  radAt: (s: number) => number;
  flareAt: (s: number) => number;
  /** A leafless fine twiglet (structure.fineTwigs): never counted as the finest level, never leafed. */
  fine?: boolean;
  /** Under 3 pixels across at its foot in the museum frame (see the end of skeleton). */
  thin?: boolean;
  /** A trunk standing on the ground: its form (structure.twist, flute, gnarl); absent on every other stem. `own`: the
   * tree has roots of its own kind (buttresses, stilts), so its flare keeps the plain lobes and grows no surface roots;
   * `roots`: structure.surfaceRoots. */
  form?: { twist: number; flute: number; gnarl: number; buttress?: number; own?: boolean; roots?: number; net?: number; foot?: number; sinew?: number; ridge?: number; plates?: number; pay?: number };
  /** A trunk's drawn surface (see barkMesh), kept for its surface roots' bark coordinates. */
  drawn?: Drawn;
  /** Where a branch leaves its parent: the parent, the point on its centre line, its tangent and radius there (see
   * collar, or for twigs jointRings: the base ring seated inside the parent). */
  joint?: { parent: Stem; c: V; t: V; pr: number };
  /** The outline's low form, as a share of the radius (see crossSection): on the trunk, its leaders and the thick limbs. */
  rough?: number;
  /** A smooth-barked trunk's form (0..1, see crossSection): swell, sweep and fluting, which its bark cannot carry. */
  sleek?: number;
  /** A bush's stem: its collars keep their earlier form (see collar), so bushes do not change with the trees. */
  bushy?: boolean;
  /** Damage (structure.dieback, snap, stubs, see skeleton): a dead limb, bare of leaves; a broken end, 1 a snapped
   * trunk, 2 a stub. */
  dead?: boolean;
  end?: number;
}

/** The wind bend weight at s along a stem. */
export const bendAt = (st: Stem, s: number) => (st.level === 0 ? 0 : st.bend0 + (1 - st.bend0) * s);

/** A point along a stem by s: centre, tangent, ref, radius (interpolated between nodes). */
export function sample(st: Stem, s: number): { p: V; t: V; r: V; rad: number } {
  const n = st.s.length;
  let i = 1;
  while (i < n - 1 && st.s[i] < s) i++;
  const s0 = st.s[i - 1], s1 = st.s[i], f = s1 > s0 ? clamp((s - s0) / (s1 - s0), 0, 1) : 0;
  const t = norm(lerpV(st.tan[i - 1], st.tan[i], f));
  const r0 = lerpV(st.ref[i - 1], st.ref[i], f);
  return { p: lerpV(st.pos[i - 1], st.pos[i], f), t, r: norm(add(r0, t, -dot(r0, t)), perpendicular(t)), rad: lerp(st.rad[i - 1], st.rad[i], f) };
}

interface GrowOptions {
  level: number;
  start: V;
  dir: V;
  length: number;
  r0: number;
  rTip: number;
  /** Node count along the stem (fixed per level, never by detail). */
  nodes: number;
  /** Node spacing exponent: above 1 crowds nodes toward the base (the trunk's flare needs them). */
  crowd?: number;
  curve: number; // degrees, total over the first half (or the whole stem when curveBack is 0)
  curveBack: number; // degrees, total over the second half
  curveVary: number; // degrees per stem, random walk
  droop: number; // degrees, total toward the ground, more of it near the tip
  /** Weeping: degrees toward the ground per stem length, at once (so the stem soon hangs straight down). */
  hang?: number;
  light: number; // degrees, total toward the sky
  /** Flat top: degrees per stem length turned toward level (structure.flatTop), so the crown spreads in flat layers. */
  flat?: number;
  /** Ring segments round the stem (LEVEL's when left out). */
  sides?: number;
  /** The LEVEL row its bark is built by (its level when left out). */
  tier?: number;
  /** Trunk and leaders: random wander (degrees per stem) and a pull back to upright. */
  wander?: number;
  upright?: number;
  /** A split of a trunk-level stem: at s, turned `angle` away from its twin about `axis`. */
  split?: { s: number; angle: number; axis: V };
  bend0: number;
  phase: number;
  flare: number;
  kidsFrom: number;
  rng: Random;
  /** Trunk-level stems: kinks in the centre line (structure.gnarl). */
  gnarl?: number;
  /** The trunk's profile (structure.bole, swell) and the share of it that is bare (where the bole ends). */
  profile?: { bole: number; swell: number; bare: number };
  /** A clipped bush's finest twigs: how far out a point is (1 on the envelope's surface); the twig is stretched to it. */
  reach?: (p: V) => number;
  /** Zig-zag: degrees turned at each node, alternately one way and the other (crook{L}). */
  crook?: number;
}

/** Grows one stem's centre line, Weber and Penn style: straight segments, each turned a little from the last by
 * curvature, random variation and tropism. Returns the stem and, when it split, where its twin starts. */
function growStem(o: GrowOptions): { stem: Stem; twin?: { p: V; d: V; s: number; rad: number } } {
  const rng = o.rng.fork('shape');
  const n = Math.max(2, o.nodes), crowd = o.crowd ?? 1;
  const pos: V[] = [o.start], segDir: V[] = [], ss: number[] = [0];
  let d = norm(o.dir);
  let twin: { p: V; d: V; s: number; rad: number } | undefined;
  // (the trunk's wander: a slowly turning bend, so the trunk sways in long curves rather than zig-zags)
  let wobble: V = [0, 0, 0];
  // (gnarl's kinks: their own random stream, so a trunk without gnarl grows exactly as before)
  const kinkRng = o.gnarl ? o.rng.fork('gnarl') : undefined;
  const crookRng = o.crook ? o.rng.fork('crook') : undefined, crookAxis = crookRng ? crookRng.range(0, Math.PI * 2) : 0;
  for (let i = 0; i < n; i++) {
    const s0 = Math.pow(i / n, crowd), s1 = Math.pow((i + 1) / n, crowd), ds = s1 - s0, mid = (s0 + s1) / 2;
    if (i > 0) {
      if (o.level === 0) {
        // Gentle wander, then a pull back toward upright (the trunk keeps growing toward the light).
        wobble = add(scale(wobble, 0.6), [rng.gaussian(), 0, rng.gaussian()], 0.4);
        const w = (o.wander ?? 0) * RAD * ds * 3.2;
        const axis = norm(cross(d, norm(wobble, [1, 0, 0])), perpendicular(d));
        d = norm(rotate(d, axis, w * len(wobble)));
        d = turnToward(d, UP, (o.upright ?? 0) * Math.acos(clamp(d[1], -1, 1)) * ds * 6);
        if (kinkRng) d = norm(rotate(d, norm(rotate(perpendicular(d), d, kinkRng.range(0, Math.PI * 2))), o.gnarl! * 0.16 * kinkRng.gaussian() * (kinkRng.float() < 0.45 ? 1 : 0.25)));
      } else {
        // Weber and Penn's curvature: `curve` over the first half and `curveBack` over the second (or `curve` over
        // the whole stem), about the stem's own horizontal axis, so a positive curve bends it up.
        const rate = o.curveBack === 0 ? o.curve : mid < 0.5 ? o.curve * 2 : o.curveBack * 2;
        const side = norm(cross(d, UP), perpendicular(d));
        d = norm(rotate(d, side, rate * RAD * ds));
        // (curve variation: a random turn about a random axis at right angles to the stem)
        const k = norm(rotate(perpendicular(d), d, rng.range(0, Math.PI * 2)));
        d = norm(rotate(d, k, o.curveVary * RAD * ds * rng.range(-1, 1) * 1.6));
        // (zig-zag: a kink at every node, each the other way, about an axis that wanders a little)
        if (crookRng) d = norm(rotate(d, norm(rotate(perpendicular(d), d, crookAxis + crookRng.range(-0.5, 0.5))), (i % 2 ? 1 : -1) * o.crook! * RAD * crookRng.range(0.6, 1.2)));
      }
      // Tropism: droop grows along the stem (the far end carries the weight); the light pull is even.
      d = turnToward(d, DOWN, o.droop * RAD * ds * (0.2 + 1.6 * mid));
      if (o.hang) d = turnToward(d, DOWN, o.hang * RAD * ds);
      d = turnToward(d, UP, o.light * RAD * ds);
      // (flat top: each branch levels out after it leaves, as an umbrella acacia's or an old pine's layered crown)
      if (o.flat) d = turnToward(d, norm([d[0], 0, d[2]], d), o.flat * RAD * ds);
    }
    if (o.split && !twin && s0 >= o.split.s) {
      // The split (Weber and Penn's segment splits): this stem and its twin part by the split angle.
      const before = d;
      d = norm(rotate(before, o.split.axis, -o.split.angle * 0.45));
      twin = { p: pos[i], d: norm(rotate(before, o.split.axis, o.split.angle * 0.55)), s: s0, rad: 0 };
    }
    segDir.push(d);
    pos.push(add(pos[i], d, o.length * ds));
    ss.push(s1);
  }
  // Node tangents (the average of the segments either side) and a rotation-minimising frame by double reflection.
  const tan: V[] = ss.map((_, i) => norm(add(segDir[Math.max(0, i - 1)], segDir[Math.min(n - 1, i)])));
  // (the first ref: horizontal where it can be, so a vertical trunk's base ring lies flat on the ground)
  const t0 = tan[0], h0 = Math.abs(t0[1]) > 0.999 ? ([1, 0, 0] as V) : norm(cross(UP, t0));
  const ref: V[] = [norm(add(h0, t0, -dot(h0, t0)))];
  for (let i = 0; i < n; i++) {
    const v1: V = add(pos[i + 1], pos[i], -1), c1 = dot(v1, v1);
    if (c1 < 1e-18) { ref.push(ref[i]); continue; }
    const rL = add(ref[i], v1, (-2 / c1) * dot(v1, ref[i]));
    const tL = add(tan[i], v1, (-2 / c1) * dot(v1, tan[i]));
    const v2 = add(tan[i + 1], tL, -1), c2 = dot(v2, v2);
    const r = c2 < 1e-18 ? rL : add(rL, v2, (-2 / c2) * dot(v2, rL));
    ref.push(norm(add(r, tan[i + 1], -dot(r, tan[i + 1])), perpendicular(tan[i + 1])));
  }
  // Radius: a smooth taper from r0 to a fine tip; on the trunk, Weber and Penn's root flare at the base
  // (radius × (1 + flare × (100^(1 − 8s) − 1) / 100), so it swells over the lowest eighth only).
  // (past a split this stem shares its cross-section with its twin, by the pipe model: it narrows over a short run)
  const splitS = twin ? twin.s : 2;
  const flareAt = (s: number) => (o.flare > 0 ? (o.flare * (Math.pow(100, Math.max(0, 1 - 8 * s)) - 1)) / 100 : 0);
  // (the trunk's profile, structure.bole and swell: a real bole is close to a cylinder below the crown and narrows
  // where its limbs take their share of its cross-section, by the pipe model, so its taper is mostly spent in the
  // crown; bole 1 tapers it at a sixth of the rate up the bare part and the rest above. Swell bulges the bare part
  // into a barrel, narrowing again to where the limbs leave, as a baobab's water-storing trunk)
  const pf = o.profile, bb = pf ? clamp(pf.bare, 0.05, 0.9) : 0;
  const along = (s: number) => {
    if (!pf || pf.bole <= 0) return s;
    const q = s < bb ? s / 6 : bb / 6 + ((s - bb) * (1 - bb / 6)) / (1 - bb);
    return lerp(s, q, pf.bole);
  };
  const barrel = (s: number) => (pf && pf.swell > 0 ? 1 + pf.swell * Math.pow(Math.sin(Math.PI * clamp(s / (bb * 1.25), 0, 1)), 1.4) : 1);
  const radAt = (s: number) => lerp(o.r0, o.rTip, Math.pow(along(clamp(s, 0, 1)), 0.9)) * barrel(s) * lerp(1, 0.8, smooth(splitS, splitS + 0.08, s)) * (1 + flareAt(s));
  const rad = ss.map(radAt);
  const arc = ss.map((s) => s * o.length);
  if (twin) twin.rad = lerp(o.r0, o.rTip, Math.pow(along(twin.s), 0.9)) * barrel(twin.s);
  return {
    stem: { level: o.level, pos, tan, ref, s: ss, rad, arc, length: o.length, bend0: o.bend0, phase: o.phase, flare: o.flare, kidsFrom: o.kidsFrom, tier: o.tier ?? o.level, sides: o.sides ?? stemSides(o.tier ?? o.level, o.r0), rng: o.rng, radAt, flareAt },
    twin,
  };
}

// Per level: centre-line nodes, ring segments at full detail, and the most rings along. The fine stems are many and
// thin, so they get few sides and rings: the triangles go to the leaves, which make the crown. The trunk is the
// exception: it is what a close look lands on, so its sides follow its girth (about one per 7.5 cm round, 12 to 24)
// and its rings are set by distance (see trunkRings), dense on the lower trunk, sparse up in the crown.
const LEVEL = [
  { nodes: 18, radial: 12, maxRings: 16 },
  { nodes: 12, radial: 6, maxRings: 9 },
  { nodes: 7, radial: 4, maxRings: 4 },
  { nodes: 4, radial: 3, maxRings: 1 },
  // (sub-twigs, levels 4 and 5, and fine twiglets: three sides, one segment)
  { nodes: 3, radial: 3, maxRings: 1 },
];

/** Ring sides at full detail: the trunk's by its girth; a thick scaffold limb's by its girth too (6 to 8). */
function stemSides(tier: number, r0: number): number {
  if (tier === 0) return clamp(Math.round((2 * Math.PI * r0) / 0.075), 12, 24);
  if (tier === 1) return clamp(Math.round((2 * Math.PI * r0) / 0.05), 6, 8);
  return LEVEL[Math.min(4, tier)].radial;
}

/** The angle bark grain leans from the stem's axis, as its tangent, for structure.twist (up to about 46°). The bark
 * shader shears its furrows by the same figure, so they follow the trunk's twisted lobes. */
export const grainTan = (twist: number) => Math.tan(clamp(twist, 0, 1) * 0.8);

/** Smooth value noise, 0..1, repeating every `px` (whole) in x: the trunk's gnarl bulges. */
function vnoise(x: number, y: number, px: number, seed: number): number {
  const h = (i: number, j: number) => {
    let k = Math.imul(((i % px) + px) % px, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 2246822519);
    k = Math.imul(k ^ (k >>> 13), 1274126177);
    return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
  };
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
}

/**
 * Grows a stem and, while any of its nodes falls outside `fits`, grows it again 20% shorter (Weber and Penn's pruning:
 * the same stem, curves and all, cut back until it fits). After six tries any node still below `floor` is lifted
 * onto it, so nothing passes through the ground.
 */
function growFitted(o: GrowOptions, fits: (p: V) => boolean, floor: number): ReturnType<typeof growStem> {
  let g = growStem(o);
  for (let k = 0; k < 6 && !g.stem.pos.every(fits); k++) { o = { ...o, length: o.length * 0.8 }; g = growStem(o); }
  if (o.reach) {
    const P = g.stem.pos, b0 = P[0], q = o.reach(P[P.length - 1]);
    if (q < 1) for (const p of P) for (let i = 0; i < 3; i++) p[i] = b0[i] + (p[i] - b0[i]) * Math.min(3, 1 / q);
  }
  // (a clipped envelope's fits() also pulls the point onto its surface; the others have no side effects)
  for (const p of g.stem.pos) { p[1] = Math.max(p[1], floor); fits(p); }
  return g;
}

/** Inside a bush's crown envelope, with a little give (H the bush's height). */
export function envelopeFits(b: BushPlan, H: number): ((p: V) => boolean) & { q?: (p: V) => number; c?: number[] } {
  // (a standard, bush.standard: the same envelope lifted S metres up a bare stem, a bay or box trained as a lollipop)
  const S = b.standard ?? 0;
  if (S > 0) {
    const f = envelopeFits({ ...b, standard: 0 }, H), q0 = f.q, c0 = f.c;
    const fit = (p: V) => { p[1] -= S; const ok = f(p); p[1] += S; return ok; };
    return Object.assign(fit, q0 && c0 ? { q: (p: V) => q0([p[0], p[1] - S, p[2]]), c: [c0[0], c0[1] + S, c0[2], c0[3], c0[4]] } : {});
  }
  const sp = b.spread;
  if (b.envelope === 'spreading') {
    // (a low dome, wider than tall)
    const W = H * (1 + 1.6 * sp);
    return (p) => (p[0] * p[0] + p[2] * p[2]) / (W * W) + (p[1] * p[1]) / (H * H) <= 1.05;
  }
  if (b.envelope === 'upright') {
    // (a vase: narrow at the foot, widening upward, rounded over the top)
    const W = H * (0.22 + 0.3 * sp);
    return (p) => {
      const y = p[1] / H, r = Math.hypot(p[0], p[2]) / W;
      const top = y > 0.62 ? Math.sqrt(Math.max(0, 1 - ((y - 0.62) / 0.4) ** 2)) : 1;
      return y <= 1.02 && r <= 1.05 * (0.35 + 0.65 * Math.sqrt(clamp(y / 0.62, 0, 1))) * top;
    };
  }
  // (clipped shapes, sheared: a point outside is pulled onto the surface, so stems run along it and the outer twigs
  // and leaves crowd there, as a hedge clipped year after year; the cone by height, the rest as superellipsoids,
  // Barr, "Superquadrics and Angle-Preserving Transformations", 1981)
  // (the clipped fits() carries q, how far out a point is (1 on the surface), with which the finest twigs are drawn
  // out to the surface: the dense outer shell of a clipped shrub over a sparse inside)
  if (b.envelope === 'cone') {
    const W = H * (0.25 + 0.3 * sp), q = (p: V) => Math.max(p[1] / H, Math.hypot(p[0], p[2]) / (W * Math.max(0.03, 1 - p[1] / H)));
    return Object.assign((p: V) => { p[1] = Math.min(p[1], H); const k = q(p); if (k > 1) { p[0] /= k; p[2] /= k; } return true; }, { q, c: [0, H * 0.3, H, 1] });
  }
  if (b.envelope !== 'round') {
    const B = H / 2, hedge = b.envelope === 'hedge', A = b.envelope === 'ball' ? B : hedge ? (b.length ?? 3) / 2 : H * (0.3 + 0.5 * sp), C = hedge ? H * (0.15 + 0.35 * sp) : A, e = b.envelope === 'ball' ? 2 : 5;
    // (a box's or hedge's lower half reaches a quarter below the ground, so it meets the ground nearly full width, as
    // a clipped hedge does, instead of rounding in to a waist at its foot)
    const lo = e > 2 ? 1.25 : 1, q = (p: V) => (Math.abs(p[0] / A) ** e + Math.abs(p[1] < B ? (p[1] / B - 1) / lo : p[1] / B - 1) ** e + Math.abs(p[2] / C) ** e) ** (1 / e);
    // (c: for the shell of leaf clusters (leafMesh), the half-length of the axis its centre runs along, the centre's
    // height, the largest half-size, 1 for a shape that stands on a flat foot, and 1 for flat faces: a box or hedge,
    // whose cards are kept inside its outline so its edges are crisp)
    return Object.assign((p: V) => { const k = q(p); if (k > 1) { p[0] /= k; p[1] = B + (p[1] - B) / k; p[2] /= k; } return true; }, { q, c: [Math.max(0, A - C), B, Math.max(A, B, C), e > 2 ? 1 : 0, e > 2 ? 1 : 0] });
  }
  // (round: a ball resting on the ground)
  const W = H * (0.42 + 0.4 * sp), c = H * 0.52;
  return (p) => (p[0] * p[0] + p[2] * p[2]) / (W * W) + ((p[1] - c) / c) ** 2 <= 1.06;
}

/** The whole skeleton: every stem, in the order grown. */
function skeleton(st: TreePlan, rng: Random): Stem[] {
  const H = st.height, R = st.trunkRadius, bush = st.bush;
  const stems: Stem[] = [];
  const levels = st.branches > 0 ? st.levels : 0;
  // (the density dial: every level's count multiplied; 1 leaves the tree exactly as before)
  const D = st.branchDensity ?? 1, nScaffold = Math.round(st.branches * D);
  const per = (key: string, L: number, def: number) => ((st as unknown as Record<string, number | undefined>)[`${key}${L}`] ?? def);
  // (a young plant, age below 1: each branch is born at its own seeded age, the finer levels later, and grows in to
  // full length over a fifth of the dial; branches still unborn are left off, so structure appears, never reshuffles)
  const age = st.age ?? 1;
  const ageK = (r: Random, level: number) => {
    if (age >= 1) return 1;
    const born = 0.06 * level + 0.42 * r.fork('age').float();
    return smooth(born, born + 0.2, age);
  };
  // (what every branch must fit: above the ground and, for a bush, inside its envelope)
  const floor = 0.02;
  // (arching canes, bush.canes, are not pruned to the envelope: they reach out over it and down)
  const cane = bush?.canes ?? 0, inEnvelope: ReturnType<typeof envelopeFits> = bush && !cane ? envelopeFits(bush, H) : () => true;
  const fits = (p: V) => p[1] >= floor && inEnvelope(p);
  // (a branch remembers where it left its parent, for its collar; no random draw)
  const joined = (s: Stem, parent: Stem, at: { p: V; t: V; rad: number }) => ((s.joint = { parent, c: at.p, t: at.t, pr: at.rad }), s);

  // ---- level 0: the trunk and, where it forks, its leaders; or a bush's stems from the ground ----
  const trunkRng = rng.fork('trunk');
  if (bush) {
    const sRng = trunkRng.fork('stems');
    const n = bush.stems;
    // (how far the outermost stems lean from upright, by envelope; inner ones stand straighter)
    const tiltMax = cane ? lerp(25, 55, bush.spread) : bush.envelope === 'upright' ? lerp(6, 26, bush.spread) : bush.envelope === 'spreading' ? lerp(40, 80, bush.spread) : lerp(20, 58, bush.spread);
    // (a standard, bush.standard: one clear stem straight up through the lifted envelope's foot, and the other stems
    // branching from it inside the head, as a nurseryman trains a bay or a box on a single leader and clips its head
    // (Brickell, ed., "RHS Pruning and Training", 1996); only standards take this path, so other bushes are untouched)
    // (its head always on the clear stem and five branches from it, whatever `stems` says: a standard has one stem)
    const S = bush.standard ?? 0;
    for (let k = 0; k < (S > 0 ? 6 : n); k++) {
      const r = sRng.fork(`s${k}`);
      if (S > 0) {
        if (k === 0) {
          const length = S + 0.5 * H;
          stems.push(growStem({
            level: 0, start: [0, 0, 0], dir: UP, length, r0: R, rTip: R * 0.45, nodes: 12, sides: 6, curve: 0, curveBack: 0, curveVary: 0, droop: 0, light: 0,
            wander: st.wander * 6, upright: 0.6, bend0: 0, phase: r.float(), flare: 0, kidsFrom: (S + 0.12 * H) / length, rng: r,
          }).stem);
          continue;
        }
        const at = sample(stems[0], (S + r.range(0.08, 0.3) * H) / stems[0].length), az = k * GOLDEN + r.range(-0.3, 0.3), tilt = r.range(25, 55) * RAD;
        const dir = norm(add(scale(UP, Math.cos(tilt)), [Math.cos(az), 0, Math.sin(az)], Math.sin(tilt))), r0 = Math.min(at.rad * 0.8, R * r.range(0.5, 0.7));
        stems.push(joined(growFitted({
          level: 0, start: at.p, dir, length: H * r.range(0.5, 0.7), r0, rTip: r0 * 0.15, nodes: 8, sides: 5, curve: 0, curveBack: 0, curveVary: 0,
          droop: st.droop * 25, light: st.lightPull * 20, wander: st.wander * 40, upright: 0.04, bend0: 0, phase: r.float(), flare: 0, kidsFrom: 0.15, rng: r,
        }, (p) => inEnvelope.q ? inEnvelope.q(p) <= 0.85 : inEnvelope(p), 0).stem, stems[0], at));
        continue;
      }
      // (set round the root crown by the golden angle, the later ones further out, as in a sunflower head; canes
      // wander further from it, so they cross one another)
      const out = Math.sqrt((k + 0.5) / n), az = k * GOLDEN + r.range(-0.35, 0.35) * (1 + 2 * cane);
      // (a bramble's mound: the inner canes, this year's, stand up through the middle and arch only at their tips; the
      // outer ones arch right over to the ground, so the tangle is highest and densest in the middle)
      const ck = cane ? cane * (0.5 + 0.5 * out) * r.range(0.8, 1.15) : 0; // (no draw without canes: other bushes keep their shapes)
      const flat: V = [Math.cos(az), 0, Math.sin(az)];
      const tilt = (n === 1 ? 0 : tiltMax * (0.35 + 0.65 * out)) * r.range(0.85, 1.12) * RAD;
      const dir = norm(add(scale(UP, Math.cos(tilt)), flat, Math.sin(tilt)));
      // (lifted by the stem's own radius times its lean, so its first ring stays above the ground)
      const r0 = R * r.range(0.75, 1.05) * (1.1 - 0.3 * out);
      const base = add(scale(flat, H * 0.05 * (0.4 + bush.spread) * out), UP, r0 * Math.sin(tilt));
      // (a hedge's stems in a row along x)
      if (bush.envelope === 'hedge') base[0] += (((k * 0.618) % 1) - 0.5) * (bush.length ?? 3) * 0.85;
      const length = H * r.range(0.9, 1.1) * (bush.envelope === 'spreading' ? 1.8 : 1.25) / Math.max(0.45, Math.cos(tilt * 0.6)) * (1 + 0.9 * ck);
      stems.push(growFitted({
        level: 0, start: base, dir, length, r0, rTip: r0 * 0.12, nodes: 12, sides: 6,
        // (a cane: a long first-year stem that arches over under its weight, its tip coming down to the ground, as a
        // bramble's or a rambling rose's; the droop grows toward the tip, so it rises before it bends)
        curve: 0, curveBack: 0, curveVary: 0, droop: st.droop * 25 + ck * 190, light: st.lightPull * 20 * (1 - ck), wander: st.wander * 40, upright: 0.04 * (1 - ck),
        bend0: 0, phase: r.float(), flare: 0, kidsFrom: st.bareTrunk, rng: r,
        // (a clipped shrub's stems are pruned inside its surface, so their side shoots reach it all round)
      }, inEnvelope.q ? (p) => inEnvelope.q!(p) <= 0.85 : inEnvelope, 0).stem);
    }
  } else {
    const forkRng = trunkRng.fork('fork');
    const tipFrac = 0.06;
    // (a vase, structure.vase: the trunk stops a little above its bare bole, so every scaffold leaves from that short
    // zone and a few long co-dominant limbs rise from the bole's top, as an American elm's; Hallé, Oldeman and
    // Tomlinson, "Tropical Trees and Forests", 1978, call such a crown of equal reiterated limbs a sympodial one. T is
    // the trunk's length as a share of the height and bare its bare share; 1 and bareTrunk without a vase)
    const T = 1 - (st.vase ?? 0) * (0.88 - st.bareTrunk), bare = st.bareTrunk / T;
    const trunkLevel = (start: V, dir: V, length: number, r0: number, label: string, depth: number, upright: number, from?: Stem['joint']) => {
      const myRng = trunkRng.fork(label);
      // (a split happens with probability `fork` × 1.6 for the first, less for the next; never in the bare trunk)
      const p = depth === 0 ? st.fork * 1.6 : depth === 1 ? st.fork * 0.9 - 0.15 : 0;
      const splitAt = forkRng.range(0, 1) < p ? (depth === 0 ? lerp(bare + 0.08, 0.75, forkRng.range(0.15, 0.55)) : forkRng.range(0.25, 0.5)) : -1;
      const axis = norm(rotate(perpendicular(dir), dir, forkRng.range(0, Math.PI * 2)));
      const { stem, twin } = growStem({
        level: 0, start, dir, length, r0, rTip: r0 * tipFrac, nodes: LEVEL[0].nodes, crowd: depth === 0 ? 1.35 : 1,
        curve: 0, curveBack: 0, curveVary: 0, droop: 0, light: 0, wander: st.wander * 40, upright,
        split: splitAt > 0 && splitAt < 0.9 ? { s: splitAt, angle: forkRng.range(28, 42) * RAD, axis } : undefined,
        bend0: 0, phase: 0, flare: depth === 0 ? st.flare * 1.4 : 0, kidsFrom: depth === 0 ? bare : 0.05, rng: myRng,
        gnarl: (st.gnarl ?? 0) > 0 ? st.gnarl : undefined,
        profile: depth === 0 && ((st.bole ?? 0) > 0 || (st.swell ?? 0) > 0) ? { bole: st.bole ?? 0, swell: st.swell ?? 0, bare } : undefined,
      });
      stem.form = { twist: st.twist ?? 0, flute: depth === 0 ? st.flute ?? 0 : (st.flute ?? 0) * 0.4, gnarl: st.gnarl ?? 0 };
      // (a leader remembers the stem it forks from: its foot is a collar into that stem, as a limb's is (see collar))
      if (from) stem.joint = from;
      // (plank buttresses are one ring vertex thick: the trunk takes more sides so each fin is a thin blade)
      if (depth === 0 && (st.buttress ?? 0) > 0) { stem.form.buttress = st.buttress; stem.sides = 40; }
      if (depth === 0) { stem.form.own = (st.buttress ?? 0) > 0 || (st.roots ?? 0) > 0; stem.form.roots = st.surfaceRoots ?? 1; }
      // (structure.rootNet and fluteFoot; a fluted foot's grooves take 64 sides round the trunk to hold them)
      if (depth === 0 && (st.rootNet ?? 0) > 0) stem.form.net = st.rootNet;
      if (depth === 0 && (st.fluteFoot ?? 0) > 0) { stem.form.foot = st.fluteFoot; stem.sides = 64; }
      // (structure.sinew and ridge, on the trunk and its leaders (see crossSection); a sinewy trunk takes a side to
      // about every 5.5 cm round, up to 28, so its swells and wrinkles have the vertices to show)
      if ((st.sinew ?? 0) > 0) { stem.form.sinew = st.sinew; if (depth === 0) stem.sides = Math.max(stem.sides, Math.min(28, Math.round((2 * Math.PI * R) / 0.055))); }
      if ((st.ridge ?? 0) > 0) stem.form.ridge = depth === 0 ? st.ridge : st.ridge! * 0.5;
      // (T-878, structure.plates, on the trunk alone: a side to about every 4.5 cm round, up to 36, so its bosses (about
      // ten round a beech) have four or more sides each; paid for by rings set that much further apart (pay, see
      // trunkRings), so the trunk's triangles do not rise)
      // (paid against the girth rule's sides, not sinew's, so sinew on or off leaves the rings where they are)
      if ((st.plates ?? 0) > 0 && depth === 0) {
        const was = stemSides(0, R);
        stem.sides = Math.max(stem.sides, Math.min(36, Math.round((2 * Math.PI * R) / 0.045)));
        stem.form.plates = st.plates;
        stem.form.pay = stem.sides / was;
      }
      stems.push(stem);
      if (twin) {
        // (the twin: a little thinner than the stem it parts from, as the pipe model asks, and a little shorter)
        const remaining = length * (1 - twin.s) * forkRng.range(0.8, 0.95);
        grown.push([add(twin.p, twin.d, -twin.rad * 1.2), twin.d, remaining + twin.rad * 1.2, twin.rad * 0.72, `${label}f`, depth + 1, upright * 0.5, { parent: stem, c: twin.p, t: sample(stem, twin.s).t, pr: twin.rad }]);
      }
    };
    const grown: Parameters<typeof trunkLevel>[] = [[[0, 0, 0], UP, H * T, R, 't', 0, 0.35]];
    for (let k = 0; k < grown.length; k++) trunkLevel(...grown[k]);
  }
  const trunks = stems.slice();
  const topY = Math.max(...trunks.map((t) => t.pos[t.pos.length - 1][1]));
  const crownBaseY = H * st.bareTrunk * (bush ? 0.3 : 1);
  // (a bush's stems are all slender: its branches are built with the bark rows of the next finer level)
  // (weeping: the finest level hangs fully, the one above it a little; degrees of turn per stem length)
  const hangAt = (level: number) => (level === levels ? st.weep * 520 : level === levels - 1 ? st.weep * 90 : 0);

  // ---- level 1: scaffold branches, spread over the crown part of the trunk and leaders ----
  if (levels >= 1) {
    const kidRng = rng.fork('scaffold');
    const spans = trunks.map((t) => ({ t, from: t.kidsFrom, to: 0.96, l: t.length * (0.96 - t.kidsFrom) }));
    const total = spans.reduce((a, b) => a + b.l, 0);
    let turn = kidRng.range(0, Math.PI * 2);
    const at = (u: number) => {
      let span = spans[0];
      for (const sp of spans) { span = sp; if (u <= sp.l) break; u -= sp.l; }
      return { t: span.t, s: span.from + (clamp(u, 0, span.l) / span.l) * (span.to - span.from) };
    };
    // Where the scaffolds leave: spaced along the combined crown length, jittered; in whorls, a ring of `whorl` at
    // each of evenly spaced heights, turned evenly round with the whole ring turned on from the last.
    const placed: { t: Stem; s: number; around?: number }[] = [];
    if (st.whorl > 0) {
      const rings = Math.max(1, Math.round(nScaffold / st.whorl));
      let ringTurn = kidRng.range(0, Math.PI * 2);
      for (let w = 0; w < rings; w++) {
        const p = at(((w + 0.5 + kidRng.range(-0.15, 0.15)) / rings) * total);
        ringTurn += GOLDEN * 0.5 + kidRng.range(-0.3, 0.3);
        for (let k = 0; k < st.whorl; k++) placed.push({ ...p, around: ringTurn + (k * Math.PI * 2) / st.whorl + kidRng.range(-0.25, 0.25) });
      }
    } else {
      for (let k = 0; k < nScaffold; k++) placed.push(at(((k + 0.5 + kidRng.range(-0.35, 0.35)) / nScaffold) * total));
      // Self-pruning: while the lowest scaffold sits alone, far below the next one up, it is shed (a shaded lower
      // limb). The next ones up are counted by height, so a forked crown is judged as a whole.
      if (!bush && placed.length > 4) {
        const ys = placed.map((p) => sample(p.t, p.s).p[1]);
        const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b]);
        const gap = (ys[order[order.length - 1]] - ys[order[0]]) / (order.length - 1);
        const drop = new Set<number>();
        for (let i = 0; i < order.length - 4 && ys[order[i + 1]] - ys[order[i]] > Math.max(2.2 * gap, 0.07 * H); i++) drop.add(order[i]);
        for (let i = placed.length - 1; i >= 0; i--) if (drop.has(i)) placed.splice(i, 1);
      }
    }
    // (the crown's lean so far: the sum of each scaffold's horizontal reach)
    let lean: V = [0, 0, 0];
    placed.forEach(({ t, s, around: given }, k) => {
      const at = sample(t, s);
      const ratio = clamp((topY - at.p[1]) / Math.max(0.01, topY - crownBaseY), 0, 1);
      const bRng = kidRng.fork(`b${k}`);
      // (down angle: as set at the bottom of the crown, closing up toward the top; then its variation)
      const down = (st.branchAngle * (0.55 + 0.45 * ratio) + bRng.range(-1, 1) * st.angleVary) * RAD;
      const length = H * st.branchLength * shapeRatio(st.shape, ratio) * bRng.range(0.85, 1.12);
      const dirAt = (a: number) => {
        const around = norm(add(scale(at.r, Math.cos(a)), cross(at.t, at.r), Math.sin(a)));
        return norm(add(scale(at.t, Math.cos(down)), around, Math.sin(down)));
      };
      // Rotation: the golden angle on from the last, with jitter. Of three jittered tries, the one that leans most
      // against the crown's present lean wins: branches grow into free space, so a crown stays roughly balanced.
      // (in a whorl the turn is given)
      let dir: V = at.t, best = Infinity, chosen = turn;
      if (given !== undefined) dir = dirAt(given);
      else for (let tries = 0; tries < 3; tries++) {
        const a = turn + GOLDEN + bRng.range(-0.45, 0.45), d = dirAt(a);
        const score = dot([d[0], 0, d[2]], lean);
        if (score < best) { best = score; dir = d; chosen = a; }
      }
      turn = chosen;
      lean = add(lean, [dir[0], 0, dir[2]], length);
      const r0 = Math.min(at.rad * 0.72, at.rad * Math.pow(length / t.length, st.thinning));
      const g = ageK(bRng, 1);
      if (g < 0.03) return;
      stems.push(joined(growFitted({
        // (a scaffold under 3 cm thick, as on a conifer or a birch, needs no more than four sides)
        level: 1, tier: bush ? 2 : 1, sides: r0 < 0.03 ? 4 : undefined, start: add(at.p, dir, at.rad * 0.25), dir, length: length * g, r0, rTip: r0 * (1 - st.taper) + 0.002, nodes: LEVEL[1].nodes,
        curve: st.curve, curveBack: st.curveBack, curveVary: st.curveVary,
        droop: st.droop * 75 * clamp(length / (0.3 * H), 0.4, 1.4), hang: hangAt(1), light: st.lightPull * 45, flat: st.flatTop * 160,
        bend0: 0, phase: bRng.float(), flare: 0, kidsFrom: bush ? 0.1 : 0.18, rng: bRng,
      }, fits, floor + r0).stem, t, at));
    });
  }

  // ---- levels 2 to 5: side branches on the scaffold, twigs on the side branches, sub-twigs on the twigs ----
  let angleAbove = st.sideAngle;
  for (let level = 2; level <= levels; level++) {
    const parents = stems.filter((s) => s.level === level - 1);
    const maxLen = Math.max(...parents.map((p) => p.length));
    const count = (level === 2 ? st.sideBranches : level === 3 ? st.twigs : level === 4 ? st.twigs4 ?? 4 : st.twigs5 ?? 3) * D;
    const lengthShare = level === 2 ? st.sideLength : level === 3 ? st.twigLength : level === 4 ? st.twigLength4 ?? 0.45 : st.twigLength5 ?? 0.4;
    const angle = level === 2 ? st.sideAngle : per('angle', level, 0) || angleAbove * (level === 3 ? 0.95 : 0.92);
    angleAbove = angle;
    const start = per('start', level, -1), end = per('end', level, 0.97), thick = per('thick', level, 1), vary = per('vary', level, 1);
    const crook = per('crook', level, 0), upturn = per('upturn', level, 0), fine = level >= 4;
    // (thinner stems curve less by intent, droop less, and reach for the light a little more)
    const curveScale = level === 2 ? 0.6 : 0.3;
    for (const parent of parents) {
      const n = Math.round(count * (0.25 + 0.75 * (parent.length / maxLen)));
      const kidRng = parent.rng.fork(`kids${level}`);
      let turn = kidRng.range(0, Math.PI * 2);
      for (let k = 0; k < n; k++) {
        const bRng = kidRng.fork(`k${k}`);
        const s = lerp(start < 0 ? parent.kidsFrom : start, Math.max(end, 0.05), (k + 0.5 + bRng.range(-0.3, 0.3)) / n);
        const at = sample(parent, s);
        turn += GOLDEN + bRng.range(-0.3, 0.3);
        // Plagiotropy: children fan out mostly to the sides of a leaning parent, fewer straight up, fewer still down.
        const side = cross(at.t, UP);
        let around: V;
        if (len(side) > 0.2) {
          const h = norm(side), v = norm(cross(h, at.t));
          const up = Math.sin(turn);
          around = norm(add(scale(h, Math.cos(turn)), v, up * (up > 0 ? 0.55 : 0.25)));
          // (squashing the downward part and normalising gives it back its full length where the side part is small:
          // a shoot within 15° of turn −90° would leave pointing straight down; its downward lean is capped at 43°,
          // what turn −75° gives, so only those shoots change)
          const dv = dot(around, v);
          if (dv < -0.68) around = norm(add(scale(h, Math.cos(turn) < 0 ? -0.73 : 0.73), v, -0.68));
        } else {
          around = norm(add(scale(at.r, Math.cos(turn)), cross(at.t, at.r), Math.sin(turn)));
        }
        const down = (angle * (1.15 - 0.35 * s) + bRng.range(-1, 1) * st.angleVary * 0.8 * vary) * RAD;
        const dir = norm(add(scale(at.t, Math.cos(down)), around, Math.sin(down)));
        // (Weber and Penn: children near the parent's base longer, near its tip shorter)
        // (pendulous shoots, those that weep, grow long: a willow's hang a few metres)
        const length = parent.length * lengthShare * (1 - 0.6 * s) * bRng.range(0.8, 1.15) * (level === levels ? 1 + 1.6 * st.weep : 1);
        if (length < (fine ? 0.012 : 0.02)) continue;
        const r0 = Math.max(fine ? 0.0018 : 0.0035, Math.min(at.rad * 0.75, at.rad * Math.pow(length / (parent.length * (1 - s * 0.6)), st.thinning)) * thick);
        const g = ageK(bRng, level);
        if (g < 0.03) continue;
        stems.push(joined(growFitted({
          level, tier: fine ? 4 : level === levels || bush ? 3 : level, start: add(at.p, dir, at.rad * 0.25), dir, length: length * g, r0, rTip: Math.max(fine ? 0.001 : 0.0015, r0 * (1 - st.taper)), nodes: LEVEL[Math.min(4, level)].nodes, crook,
          curve: st.curve * curveScale, curveBack: st.curveBack * curveScale, curveVary: st.curveVary * (level === 2 ? 0.9 : 0.7),
          droop: st.droop * (level === 2 ? 45 : 25) * clamp(length / (0.12 * H), 0.4, 1.3), hang: hangAt(level), light: st.lightPull * (level === 2 ? 40 : 35) + upturn * 90, flat: st.flatTop * 120,
          bend0: bendAt(parent, s), phase: parent.phase, flare: 0, kidsFrom: level === 2 ? 0.1 : 0.15, rng: bRng, reach: level === levels ? inEnvelope.q : undefined,
        }, fits, floor + r0).stem, parent, at));
      }
    }
  }
  // ---- fine twiglets: short, leafless, along the finest stems and the ones that carry them (their own random stream) ----
  const fineK = st.fineTwigs ?? 0;
  if (fineK > 0 && levels >= 2) {
    const deep = levels;
    for (const parent of stems.filter((x) => x.level >= deep - 1 && x.level >= 1)) {
      const fr = parent.rng.fork('fine'), n = Math.round(fineK * (parent.level === deep ? 5 : 8) * clamp(parent.length / (0.08 * H), 0.3, 1.5) * fr.range(0.6, 1.2));
      for (let k = 0; k < n; k++) {
        const s = lerp(0.15, 0.95, (k + fr.range(0.1, 0.9)) / n), at = sample(parent, s);
        const a = fr.range(0, Math.PI * 2), around = norm(add(scale(at.r, Math.cos(a)), cross(at.t, at.r), Math.sin(a)));
        const down = (st.sideAngle * 0.9 + fr.range(-15, 15)) * RAD, dir = norm(add(add(scale(at.t, Math.cos(down)), around, Math.sin(down)), UP, 0.25));
        const length = Math.max(0.015, Math.min(0.06 * H, parent.length * 0.28) * fr.range(0.5, 1.1));
        const r0 = Math.max(0.0012, at.rad * 0.55);
        const g = ageK(fr, deep + 1);
        if (g < 0.03) continue;
        const f = growFitted({
          level: parent.level + 1, tier: 4, start: add(at.p, dir, at.rad * 0.25), dir, length: length * g, r0, rTip: 0.0008, nodes: 3,
          curve: 0, curveBack: 0, curveVary: st.curveVary * 0.5, droop: st.droop * 10, light: st.lightPull * 30, crook: 10,
          bend0: bendAt(parent, s), phase: parent.phase, flare: 0, kidsFrom: 1, rng: fr.fork(`t${k}`),
        }, fits, floor + r0).stem;
        joined(f, parent, at);
        f.fine = true;
        stems.push(f);
      }
    }
  }
  // Ring sides by on-screen thickness: a stem's diameter in pixels when the whole tree fills a 700-pixel museum
  // frame. The trunk keeps its girth rule; a limb under 3 px across is a 4-sided tube (under 1.5 px 3-sided), a side
  // branch over 3 px 4 sides and under it 3, everything finer 3 (under a pixel: the leaves, not its roundness, show).
  for (const s of stems) {
    if (s.level === 0) continue;
    const px = (1400 * s.rad[0]) / Math.max(H, 0.5);
    s.thin = px < 3;
    s.sides = s.tier === 1 ? (px < 1.5 ? 3 : px < 3 ? Math.min(4, s.sides) : s.sides) : s.tier === 2 ? (px >= 3 ? Math.min(4, s.sides) : 3) : 3;
  }
  // Damage, from its own stream, so an undamaged tree grows as before. structure.snap: the trunk and its leaders broken
  // off at that share of the height, everything above gone, the end torn (see barkMesh). dieback: crown dieback as
  // forest-health surveys score it, from the top and the branch tips inward (Innes, "Forest Health: Its Assessment and
  // Status", 1993), the stag-headed oak of Rackham ("Woodlands", 2006): each main and side branch dies by a seeded draw
  // biased to the high and the outer ones (a side branch at half the main branches' rate, so the shares compound to about `dieback`), its children with it; a dead limb keeps its wood, carries no leaves and loses
  // its twigs. stubs: that share of the main branches broken off at a tenth to a third of their length, children gone.
  const sn = st.snap ?? 0, db = st.dieback ?? 0;
  if (sn + db + (st.stubs ?? 0) > 0 && !bush) {
    const dr = rng.fork('damage'), Y = sn * H, top = sn ? Math.min(Y, topY) : topY, gone = new Set<Stem>(), xz = (v: V) => Math.hypot(v[0], v[2]);
    const cut = (x: Stem, c: number, e: number) => {
      const i = x.s.findIndex((v) => v >= c), f = sample(x, c), R = x.radAt, F = x.flareAt, k = e < 2 ? c : 1, o = x as unknown as Record<string, unknown[]>;
      for (const [key, v] of [['pos', f.p], ['tan', f.t], ['ref', f.r], ['rad', R(c)], ['arc', c * x.length], ['s', c]] as const) o[key] = [...o[key].slice(0, i), v];
      x.s = x.s.map((v) => v / k);
      x.end = e;
      if (k < 1) { x.length *= c; x.kidsFrom /= c; x.radAt = (s) => R(s * c); x.flareAt = (s) => F(s * c); }
    };
    for (const x of stems) {
      const p = x.joint?.parent, u = dr.float(), v = dr.float(), q = dr.range(0.1, 0.35), L = x.pos.length - 1;
      const h = clamp((x.pos[L][1] - crownBaseY) / Math.max(0.01, top - crownBaseY), 0, 1), w = x.level === 2 ? clamp(xz(x.pos[0]) / Math.max(0.01, xz(p!.pos[p!.pos.length - 1])), 0, 1) : 0.5;
      x.dead = p?.dead || ((x.level === 1 || x.level === 2) && 0.5 * u + 0.3 * (1 - h) + 0.2 * (1 - w) < db / x.level);
      if ((p && (gone.has(p) || p.end === 2 || (sn && !p.level && x.joint!.c[1] > Y))) || (x.dead && x.level > 1 && (x.tier >= 3 || x.fine))) { gone.add(x); continue; }
      const i = sn && !x.level ? x.pos.findIndex((v) => v[1] > Y) : -1;
      if (i > 0) cut(x, lerp(x.s[i - 1], x.s[i], (Y - x.pos[i - 1][1]) / (x.pos[i][1] - x.pos[i - 1][1])), 1);
      else if (x.level === 1 && v < (st.stubs ?? 0)) cut(x, q, 2);
    }
    return stems.filter((x) => !gone.has(x));
  }
  return stems;
}

/** The deepest leafed level among the stems (fine twiglets do not count). */
export const deepestOf = (stems: Stem[]) => Math.max(...stems.map((s) => (s.fine ? 0 : s.level)));

/** The crown as an ellipsoid (centre and radii) round the outer stems: for leaf facing, normals and occlusion. */
function crownOf(stems: Stem[]): { c: V; rh: number; rv: number } {
  const deepest = deepestOf(stems);
  const pts = stems.filter((s) => (s.level === deepest && !s.fine) || s.level === 0).flatMap((s) => (s.level === 0 ? s.pos.filter((_, i) => s.s[i] > s.kidsFrom) : s.pos));
  if (!pts.length) return { c: [0, 1, 0], rh: 1, rv: 1 };
  const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  return { c: scale(add(lo, hi), 0.5), rh: Math.max(0.1, (hi[0] - lo[0] + hi[2] - lo[2]) / 4), rv: Math.max(0.1, (hi[1] - lo[1]) / 2) };
}

// ---- levels of detail ----
// At full detail (1) every stem is a tube and every leaf a card, exactly as described above. Lower, the tree is
// thinned the way distant trees are drawn in games (in the spirit of the leaf-merging LODs of Remolar, Chover,
// Belmonte, Ribelles and Rebollo, "Geometric simplification of foliage", Eurographics 2002), from the outside of the
// hierarchy in:
//   - the finest stems (twigs) stop being drawn below LOD_TWIGS: they are a few millimetres thick and vanish at the
//     distance a lower level is for; their leaves stay where they were, so the twigs are implied;
//   - below LOD_SIDES the side branches go too, and only the trunk and scaffold limbs are drawn;
//   - ring sides fall to 3 on every branch and to 4 then 3 on the trunk, and rings along are spaced further apart;
//   - leaves become fewer, flat (unfolded), one per node, and larger by the square root of the share kept, so the
//     crown's leaf area, and with it its cover and silhouette, stays about the same.
// The skeleton never changes, so every level is the same tree.
const LOD_TWIGS = 0.6, LOD_SIDES = 0.15, LOD_FLAT = 0.6;

/** The share of the leaves' triangles kept at a level of detail: 1 at full detail, a half at 0.5, about a sixth
 * at 0.2 and a sixteenth at 0.1. (Leaves folded at full detail are flat lower down, half the triangles each, so
 * twice as many of them are kept for the same share.) */
export const leafTrianglesAt = (detail: number) => (detail >= 1 ? 1 : detail >= 0.45 ? lerp(0.45, 1, (detail - 0.45) / 0.55) : 0.45 * Math.pow(Math.max(0, detail) / 0.45, 1.3));

// A painted cluster of n leaves covers about as much as (0.66 - 0.01 n) n single leaves (they overlap, and many are
// seen foreshortened: measured on the painted atlas, 0.58 n at 7); a needle cluster about 2.5 + 0.3 n single needle
// cards. A cluster card is drawn CLUSTER_SCALE times leafSize / lambda across (its leaves a fifth larger than single
// ones), and stands for clusterHolds of the leaves, so the crown keeps about its leaf area.
const CLUSTER_SCALE = 1.2;
// (the cluster cells left to the sprays on a recipe with near-field needle shoots)
const SPRAY_CELLS = LEAF_CLUSTER_CELLS.filter(([x, y]) => x !== 2 || y !== 3);
/** How many single leaves (or needle cards) one cluster card stands for. */
export const clusterHolds = (leafShape: number | string, clusterSize: number) =>
  CLUSTER_SCALE * CLUSTER_SCALE * (isNeedle(leafShape) ? 2.5 + 0.3 * clusterSize : clusterSize * (0.66 - 0.01 * Math.min(15, clusterSize)));

/** The share of a tree's foliage built as cluster cards at a level of detail: the recipe's `cluster` at full
 * detail, rising to all of it at LOD_TWIGS and below (the middle levels are built of clusters), down to LOD_SIDES;
 * the lowest levels, with only a few large leaves a twig, keep single leaves (a cluster card would stick out of the
 * crown's outline there). */
export const clusterAt = (cluster: number, detail: number) => (detail >= 1 ? cluster : detail < LOD_SIDES ? 0 : detail <= LOD_TWIGS ? 1 : lerp(1, cluster, (detail - LOD_TWIGS) / (1 - LOD_TWIGS)));

/** The atlas cell a recipe with near-field needle shoots (`foliage.needleShoots`) gives to its needles' swatch: a
 * solid patch of needle colour, shaded across like a rounded strand, which the needle triangles map onto (so they are
 * opaque to their edges at every mip). Cluster cards leave it out on such a recipe. Column 2, row 3. */
export const NEEDLE_CELL = [2, 3] as const;
/** Whether a recipe's foliage builds near-field needle shoots (and so paints NEEDLE_CELL as the swatch). */
export const hasNeedleShoots = (fo: { leafShape: number | string; needleShoots?: number }) => (fo.needleShoots ?? 0) > 0 && isNeedle(fo.leafShape) && leafShapeIndex(fo.leafShape) !== 18;
/** Whether a recipe's needle foliage is built as tufts (`foliage.tufts`): every cluster cell is then painted as one
 * row of needles along a twig, and the leaf shader lights those cells by their vertex normals from either side. */
export const hasTufts = (fo: { leafShape: number | string; tufts?: number }) => (fo.tufts ?? 0) > 0 && isNeedle(fo.leafShape);
// Per needle kind (leafShape index 4 spruce, 17 pine, 19 fir, 20 larch and cedar spurs): the needle's own length (m)
// when the recipe leaves needleLength at 0, and the shoot section built as geometry, in needle lengths.
// (drawn larger and fewer than life, as game foliage draws them, so that a needle stays a pixel or more across at a
// few metres: a real 1.5 mm needle is lost under a pixel there)
const NEAR: Record<number, [number, number]> = { 4: [0.05, 10], 17: [0.11, 3], 19: [0.05, 10], 20: [0.045, 9] };
/** The most triangles the near-field needles of one tree may take (about a third of a tree's budget). */
export const NEAR_MAX = 22000;

/** Ring segments round a stem at a level of detail. */
const sidesAt = (st: Stem, detail: number) => {
  if (detail >= 0.5) return Math.max(st.level === 0 ? 5 : 3, Math.round(st.sides * (0.45 + 0.55 * detail)));
  return st.level === 0 ? (detail >= 0.25 ? 5 : detail >= 0.08 ? 4 : 3) : 3;
};

/** Whether a stem's bark is drawn at a level of detail (always at full detail). */
// (sub-twigs and fine twiglets, tier 4, go first: below LOD_SUB they are implied by the leaves round them)
const LOD_SUB = 0.75;
const drawnAt = (st: Stem, detail: number) => detail >= 1 || (st.tier >= 4 ? detail >= LOD_SUB : st.tier >= 3 ? detail >= LOD_TWIGS : st.level >= 2 ? detail >= LOD_SIDES : true);

/** The centre line at s by Catmull-Rom through the nodes: a smooth curve for the trunk's close-set rings. */
function smoothPoint(st: Stem, s: number): V {
  const n = st.s.length;
  let i = 1;
  while (i < n - 1 && st.s[i] < s) i++;
  const s0 = st.s[i - 1], s1 = st.s[i], f = s1 > s0 ? clamp((s - s0) / (s1 - s0), 0, 1) : 0, f2 = f * f, f3 = f2 * f;
  const p0 = st.pos[Math.max(0, i - 2)], p1 = st.pos[i - 1], p2 = st.pos[i], p3 = st.pos[Math.min(n - 1, i + 1)];
  const out: V = [0, 0, 0];
  for (let k = 0; k < 3; k++) out[k] = 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * f + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * f3);
  return out;
}

/** A ring of the bark tube: where along (s, metres), its centre, frame and radius. */
interface Ring { s: number; arc: number; c: V; t: V; r: V; rad: number }

/** A trunk's rings, set by distance: every 8 cm or so on the lower trunk (10 cm on a flared trunk, whose foot the
 * surface roots partly cover: the rounder roots of T-866 are paid for here), more apart on a thin one, widening to
 * 30 cm (or a 36th of a tall trunk's length, hidden in its crown) up in the crown, all spaced further at lower
 * detail. A trunk on the ground ends at the floor (see barkMesh). */
function trunkRings(st: Stem, detail: number, folds: ReturnType<typeof wrinkled> = []): Ring[] {
  const share = detail >= 0.5 ? 0.35 + 0.65 * detail : lerp(0.04, 0.675, detail / 0.5);
  const rg = st.radAt(0.25), lo = clamp((0.08 * 0.12) / Math.max(rg, 1e-3), st.flare > 0 && !st.form?.own ? 0.1 : 0.08, 0.25), hi = Math.max(0.3, lo * 2, st.length / 36);
  const ss = [0];
  // (a sinewy trunk's wrinkle arcs, see crossSection, take rings about 0.7 of an arc's width apart (3.5 cm at least), through the band
  // under each limb where they run)
  const zones = folds.map((f) => [f[4], f[5], Math.max(0.035, 0.7 * f[6] * f[2])]);
  for (let a = 0; ;) {
    let step = (lerp(lo, hi, smooth(0.04, 0.35, a / st.length)) / share) * (st.form?.pay ?? 1);
    for (const [z0, z1, zs] of zones) if (a + step > z0 && a < z1) step = Math.min(step, Math.max(zs, z0 - a));
    a += step;
    if (a >= st.length * 0.995) break;
    ss.push(a / st.length);
  }
  ss.push(1);
  const rings: Ring[] = ss.map((s) => { const f = sample(st, s); return { s, arc: s * st.length, c: s === 0 || s === 1 ? st.pos[s === 0 ? 0 : st.pos.length - 1] : smoothPoint(st, s), t: f.t, r: f.r, rad: st.radAt(s) }; });
  return rings;
}

/**
 * Which nodes of a stem's centre line get a ring: Douglas and Peucker's line simplification ("Algorithms for the
 * reduction of the number of points required to represent a digitized line or its caricature", 1973), run greedily:
 * starting from the two ends, the node furthest off the tube drawn so far (its centre off the chord, or its radius off
 * the straight taper between the kept rings) is added while that error is over `tol` metres and fewer than `most`
 * segments are kept. A straight run is one segment, a bend gets as many as it needs, the taper is carried by the
 * end rings. Scaffold limbs also keep a ring at least every quarter of their length, side branches every half, so
 * the wind's bend along them (by the vertices) stays close to the leaves'.
 */
function simplify(st: Stem, most: number, tol: number): number[] {
  const P = st.pos, n = P.length, keep = [0, n - 1], gap = st.tier === 1 ? 4 : st.tier === 2 ? 2 : 1;
  for (;;) {
    let worst = -1, at = -1;
    for (let k = 0; k < keep.length - 1; k++) {
      const a = keep[k], b = keep[k + 1], ab = sub(P[b], P[a]), L2 = Math.max(dot(ab, ab), 1e-12);
      for (let i = a + 1; i < b; i++) {
        const ap = sub(P[i], P[a]), f = clamp(dot(ap, ab) / L2, 0, 1);
        const off = len(add(ap, ab, -f)), dr = Math.abs(st.rad[i] - lerp(st.rad[a], st.rad[b], f));
        // (a segment longer than the wind's spacing counts as off by the tolerance and a little more)
        // (T-878: on a side branch "longer" is past 1.3 of the spacing, not 1.01: its seven nodes are not evenly spaced
        // along it, so a middle node a little past half forced a third segment onto most of them, a ring the wind's bend
        // and the outline did not need)
        const e = Math.max(off, dr, st.arc[b] - st.arc[a] > st.length / gap * (gap === 2 && !st.bushy ? 1.3 : 1.01) ? tol * 1.001 * (1 - Math.abs(f - 0.5)) : 0);
        if (e > worst) { worst = e; at = i; }
      }
    }
    if (at < 0 || worst <= tol || keep.length > most) break;
    keep.push(at);
    keep.sort((x, y) => x - y);
  }
  return keep;
}

/** A stem's rings at its kept nodes (see barkMesh). */
function nodeRings(st: Stem, keep: number[]): Ring[] {
  return keep.map((i) => ({ s: st.s[i], arc: st.arc[i], c: st.pos[i], t: st.tan[i], r: st.ref[i], rad: st.rad[i] }));
}

/** A trunk's cross-section: its radius at angle th round ring g, by its form (see the top of this file). Buttress
 * roots are sharp bumps at their own angles, growing toward and below the ground; flutes rounded lobes with narrow
 * grooves, fading upward; gnarl two octaves of smooth noise and burls round the limbs that leave it; all but the
 * burls turned round with height by the twist. */
/**
 * A trunk's root lobes: [angle round, weight, height up the trunk where its ridge starts, reach out at the ground (both
 * in base radii)], the base radius (the trunk's at the foot without the even flare) and the flare (0..1). The angles
 * and weights are the first draws of the 'lobes' stream, as before; height and reach come from a stream of their own,
 * so nothing else moves. Shared by crossSection and surfaceRoots, so a surface root leaves from its lobe's tip.
 */
function rootLobes(st: Stem): { lobes: number[][]; rb: number; flare: number; rnd: Random; rooty: number; big: number; slim: number } {
  const rnd = st.rng.fork('lobes'), flare = st.flare / 1.4, nRoots = flare > 0 ? rnd.int(4, 7) : 0, rootPhase = rnd.range(0, Math.PI * 2);
  const ext = st.rng.fork('flare');
  const lobes = Array.from({ length: nRoots }, (_, k) => {
    const a = rootPhase + ((k + rnd.range(-0.28, 0.28)) / nRoots) * Math.PI * 2, w = rnd.range(0.55, 1.15);
    return [a, w, (1.3 + 1.7 * w) * ext.range(0.7, 1.3), w * ext.range(0.7, 1.2)];
  });
  // By girth, flare and gnarl (after the root-collar forms in Mattheck, "Trees: The Mechanical Design", 1991): a sapling
  // keeps a slight even flare (rooty 0); a medium trunk (an apple's, a birch's, a pine's) three to five short, low
  // rounded swellings merging into a spreading foot (its lightest lobes merged away, the rest broader and rising half as high); a
  // big old one (big 1) its distinct, unequal roots at full length.
  // A slim trunk past a sapling's (slim 1: a birch, an apple, a eucalyptus; 0 from big 0.55 up, so the big trees keep
  // their form exactly) has real roots too, the same form as a big tree's scaled to its radius (see surfaceRoots): its
  // lobes rise as ridges about 1.7 base radii up the bole, round-topped, rather than as low flat swellings. Not on a
  // trunk of slight flare (0.3 and under: a birch's), whose roots drawn so lay on the floor as flat slabs (T-860).
  const rb = st.radAt(0) / (1 + st.flareAt(0)), G = st.form?.gnarl ?? 0, rooty = smooth(0.05, 0.18, rb);
  const big = smooth(0.3, 0.65, rb + 0.1 * G) * smooth(0.25, 0.55, flare + 0.25 * G), slim = (1 - smooth(0.42, 0.55, big)) * rooty * smooth(0.3, 0.36, flare), sh = lerp(lerp(0.45, 1, big), 0.75, slim);
  const keep = big < 0.5 && nRoots > 5 ? lobes.map((l) => l[1]).sort((x, y) => y - x)[4] : 0;
  return { lobes: lobes.filter((l) => l[1] >= keep).map(([a, w, hi, re]) => [a, w, hi * sh, re * lerp(0.9, 1, big)]), rb, flare, rnd, rooty, big, slim };
}

/** The big limbs leaving a trunk-level stem (see crossSection): [angle round, metres along a little below the limb, its
 * share of the girth, its reach along, its radius, how far above its centre line's foot its axis leaves the trunk's
 * surface (m), and 1 / the sine of its angle from the trunk]. No random draw. */
function bigLimbs(st: Stem, stems: Stem[]): number[][] {
  const out: number[][] = [];
  for (const c of stems) {
    const J = c.joint;
    // (written so a limb of no defined radius, from a recipe not normalised, is passed over)
    if (c.level !== 1 || !J || J.parent !== st || !(c.rad[0] >= 0.3 * J.pr)) continue;
    let bi = 0, bd = Infinity;
    st.pos.forEach((p, i) => { const d = len(add(J.c, p, -1)); if (d < bd) { bd = d; bi = i; } });
    const f = sample(st, st.s[bi]), bin = cross(f.t, f.r), d = c.tan[0], at = st.arc[bi] + dot(add(J.c, st.pos[bi], -1), f.t);
    const sn = Math.max(0.3, len(cross(d, f.t)));
    out.push([Math.atan2(dot(d, bin), dot(d, f.r)), at - 0.5 * c.rad[0], Math.min(1, (c.rad[0] / J.pr) * 1.6), 2.2 * c.rad[0] + 0.06, c.rad[0], Math.min(3 * J.pr, (J.pr * dot(d, f.t)) / sn), 1 / sn]);
  }
  return out;
}

/** The lowest big limb of a sinewy trunk (structure.sinew), at least 9 cm thick, on the trunk itself (not a leader),
 * and the wrinkle arcs under its collar: its angle, metres along where its axis leaves the trunk's surface, its radius,
 * how much its footprint is drawn out along the trunk, the band of the trunk the arcs lie in (m along), the arcs' width
 * and the arcs, each [depth under the limb, half-length, curvature, droop, height] in the limb's radii. Two to five,
 * each its own distance below the last, the lower ones longer, curving up round the collar near it and drooping at
 * their ends lower down. From its own stream ('folds'), so nothing else moves. */
function wrinkled(st: Stem, stems: Stem[]): [number, number, number, number, number, number, number, number[][]][] {
  if (!(st.form?.sinew) || st.joint) return [];
  return bigLimbs(st, stems).filter((b) => b[4] >= 0.09).sort((x, y) => x[1] - y[1]).slice(0, 1).map((b, k) => {
    const r = st.rng.fork('folds').fork(`f${k}`), cr = b[4], el = b[6], ac = b[1] + 0.5 * cr + b[5], n = r.int(2, 5), sp = Math.max(0.45, 0.08 / cr), wd = Math.max(0.14, 0.03 / cr);
    const arcs: number[][] = [];
    let dd = r.range(2.15, 2.5);
    for (let i = 0; i < n; i++) {
      arcs.push([dd, (1.3 + 0.5 * i) * r.range(0.85, 1.15), (0.35 / dd) * (1 - i / n), r.range(0.4, 0.9), 0.024 * r.range(0.6, 1)]);
      dd += sp * r.range(0.6, 1.5);
    }
    return [b[0], ac, cr, el, ac - (dd + 0.6) * el * cr, ac - el * cr, wd, arcs];
  });
}

function crossSection(st: Stem, stems: Stem[], radial = 0, detail = 1): (th: number, g: Ring) => number {
  const F = st.form, fr = st.rough ?? 0, out = fr > 0 ? st.rng.fork('outline') : undefined;
  const oPh = out ? out.range(0, 6.3) : 0, s2 = out ? out.int(1, 999999) : 0, nR = out ? out.int(3, 5) : 0;
  // (a thick limb's outline: a slight oval turning along it and a slow swell and hollow)
  if (!F) return fr ? (th, g) => g.rad * (1 + 0.6 * fr * (0.5 * Math.cos(2 * (th - oPh - g.arc / (5 * st.rad[0]))) + 1.6 * (vnoise((th / 6.2832) * 3, g.arc / (3 * st.rad[0]), 3, s2) - 0.5))) : (_th, g) => g.rad;
  // (a slim trunk's lobes, which carry roots now (see rootLobes), round-topped bells a little wider than a medium
  // trunk's flat swellings, so each spans a few ring sides and is not a crease up the bole (maple, T-861); pb the lobe's profile, 1 a bell, toward 0 flat-topped)
  const { lobes: roots, rb, flare, rnd, rooty, big, slim } = rootLobes(st), nRoots = roots.length, wid = lerp(lerp(1.5, 1, big), 1.7, slim), pb = lerp(big, 1, slim);
  const r0 = st.radAt(0), rg = st.radAt(0.25), tanA = grainTan(F.twist);
  // (the smooth-barked trunk's form, see below: its sweep's direction, phase and how many half-waves up the bare trunk)
  const sl = st.sleek ?? 0, sr = sl > 0 ? st.rng.fork('sleek') : undefined;
  const slA = sr ? sr.range(0, 6.3) : 0, slP = sr ? sr.range(0, 3.14) : 0, slF = sr ? sr.range(0.6, 1.1) : 0, slS = sr ? sr.int(1, 999999) : 0;
  const nFlute = rnd.int(3, 7), flutePhase = rnd.range(0, Math.PI * 2), seed = rnd.int(1, 999999);
  // (bosses: one to four low swellings on the bole, their angle, height (share of the bare trunk) and size)
  const bare = Math.max(st.kidsFrom * st.length, 2 * rb), boss = out ? Array.from({ length: out.int(1, 4) }, () => [out.range(0, 6.3), out.range(0.1, 0.85), out.range(0.5, 1)]) : [];
  // (a lobe is kept at least a ring step wide, so it never falls between two vertices; on a trunk of five sides
  // or fewer, the lowest details, the lobes give way to a round flare, not lumps)
  const step = (Math.PI * 2) / Math.max(3, radial), lobed = smooth(5, 10, radial);
  // Burls and limb swellings: where each scaffold limb leaves this trunk, its angle round, metres along, its share of
  // the girth and its reach along. The trunk swells a little round every large limb (the trunk collar under a branch,
  // Shigo, "Tree Pruning", 1989; and Bloomenthal, "Modeling the Mighty Maple", SIGGRAPH 1985, who blends a limb into
  // its trunk), and more with gnarl, set a little below the limb, where the collar is fullest.
  const burls = bigLimbs(st, stems);
  const wrapA = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
  // The collar of a root net (form.net): the bole divides into root crowns, a crease running up it between each pair of
  // neighbouring main roots, deepest and widest at the crotch, where it is a hollow, and fading out at its own height,
  // one to two base radii up (the root-stem transition of Mattheck, "Trees: The Mechanical Design", 1991: wood laid on
  // along the roots' lines of load, so the bole between two roots is left behind as a groove). Each crease: [angle,
  // half-width (rad), height (m), depth (share of the radius)]. From its own stream ('collar'), so nothing else moves.
  const creases = F.net && nRoots && radial >= 8 ? treeHook('collarCreases')(st, roots, rb, step) : [];
  // (T-882b: and the bole flaring into each main root, a broad swelling toward it about as thick as the root (less on a
  // big trunk, whose flare lobes already carry it), fullest at the ground and gone by about two radii up, so each root leaves the trunk as a buttress shoulder and trunk and roots are
  // one mass (Mattheck, as above); round at the lowest details, where the sides cannot hold it)
  const swells = F.net && nRoots ? (({ ms, rhos }) => ms.map((m, i) => [m.a, rhos[i] / rb]))(treeHook('netMains')(st, roots, rb)) : [];
  // Plank buttresses (form.buttress): thin vertical fins, each on one ring vertex (so it is a blade one vertex
  // thick whatever the detail), standing out from the trunk at the foot and running up it in a concave curve to
  // nothing about 5 radii up, sinking into the ground as it spreads. After the descriptions of tropical buttress
  // form in Richards, "The Tropical Rain Forest" (1952, ch. 4) and Chapman et al., "Tree buttresses" (1998).
  const B = F.foot ? 0 : F.buttress ?? 0, planks: number[][] = [];
  // A fluted foot (form.foot: a redwood's, a bald cypress's): the bole flares over its lowest metres in a concave sweep
  // to about twice its width, the flare made of 8 to 12 rounded ribs (columns) of uneven width parted by deep, narrow
  // grooves, each rib fading out at its own height 2 to 4 m up and reaching its own way out at the foot; a few split in
  // two near the ground. Wood laid on along the lines of load from the roots into the bole (Mattheck, "Trees: The
  // Mechanical Design", 1991, on root-stem transitions and flutes; Thomas, "Trees: Their Natural History", 2000, on the
  // fluted, buttressed base of swamp cypress and redwood). The rib's profile across its width is a superellipse,
  // (1 − |x|ⁿ)^½ (Lamé's curve, n 2 at the ground to 5 up the bole), so each is broad and round-topped and the valleys between are narrow; no sine. From
  // its own stream ('flute foot'), so nothing else moves. Each rib: [start angle, width (rad), fade height (m), reach
  // (share of the flare, more on a wider rib, so a narrow one never runs out as a thin point; about ±35%), where on it a split runs (−1 none)]; then the whole foot's width over the bole's.
  const FT = F.foot ?? 0, ribs: number[][] = [], fq = FT > 0 ? st.rng.fork('flute foot') : undefined;
  const fW = fq ? fq.range(1.85, 2) : 0, fsc = clamp(rb / 0.9, 0.6, 1.5), fH = 3 * clamp(rb / 1.2, 0.7, 1.2);
  // (the furrows' depths from a stream of their own, so the ribs are drawn as before T-870)
  const fd = fq && st.rng.fork('flute depth');
  if (fq) {
    // (each furrow its own depth, 0.5 to 1.4, and running up two to three trunk widths before it fades, each to its own height; T-869: "flutes die out low")
    // (T-882: 9 to 14 ribs, the widest at least twice the narrowest, and likewise the deepest furrow twice the shallowest)
    const m = fq.int(9, 14), ws = Array.from({ length: m }, () => fq.range(0.5, 1.5)), w0 = Math.max(...ws);
    if (w0 < 2 * Math.min(...ws)) ws[ws.indexOf(Math.min(...ws))] = 0.45 * w0;
    const tw = ws.reduce((x, y) => x + y, 0);
    let a = fq.range(0, Math.PI * 2);
    for (const w of ws) { const wa = (w / tw) * Math.PI * 2; ribs.push([a, wa, rb * fq.range(4, 7), (0.55 + 0.45 * w) * fq.range(0.8, 1.2), w > 1 && fq.float() < 0.45 ? fq.range(-0.3, 0.3) : -1, fd!.range(0.5, 1.4)]); a += wa; }
    const dd = ribs.map((q) => q[5]), d0 = Math.max(...dd);
    if (d0 < 2 * Math.min(...dd)) ribs[dd.indexOf(Math.min(...dd))][5] = 0.45 * d0;
  }
  if (B > 0 && radial >= 5) {
    const pr = st.rng.fork('planks'), np = Math.min(pr.int(5, 8), Math.floor(radial / 3)), step = (Math.PI * 2) / radial;
    const used = new Set<number>();
    for (let k = 0; k < np; k++) {
      let j = Math.round(((k + pr.range(-0.25, 0.25)) / np) * radial) % radial;
      while (used.has(j) || used.has((j + 1) % radial) || used.has((j + radial - 1) % radial)) j = (j + 1) % radial;
      used.add(j);
      // (angle, reach out in trunk radii, height up the trunk in radii, and its sweep: how far round the trunk, in
      // ring steps, the fin curves as it runs out to the ground, so it snakes rather than standing straight)
      planks.push([j * step, B * pr.range(2, 3.4), B * pr.range(4, 6), pr.range(-1.6, 1.6)]);
    }
  }
  // structure.sinew and ridge (T-873), each from a stream of its own, so nothing else moves; see where they are added
  // below. Sinew: its long swells, [angle, half-width (rad), height (share of the radius), wander phase, to (m)],
  // one up from each root lobe; and its oval's angle and turn (m per radian). All
  // of it fades out below about 14 sides (broad); the wrinkle arcs are drawn from detail 0.75 up only.
  const SW = F.sinew ?? 0, sq = SW > 0 ? st.rng.fork('sinew') : undefined, sinews: number[][] = [];
  const ovA = sq ? sq.range(0, 6.3) : 0, ovL = sq ? sq.range(1.2, 2) : 0;
  if (sq) {
    for (const [a, w] of roots) sinews.push([a + sq.range(-0.15, 0.15), sq.range(0.5, 0.7), 0.14 * w, sq.range(0, 6.3), bare * sq.range(0.7, 1.1)]);
  }
  const broad = smooth(8, 14, radial), folds = detail >= 0.75 ? wrinkled(st, stems) : [];
  // structure.plates (T-878), from a stream of its own so nothing else moves: the value noise's seeds, and how many of
  // its cells go round the trunk (one to about every 38 cm of girth at the trunk's girth a quarter up)
  const PL = F.plates ?? 0, pq = PL > 0 ? st.rng.fork('plates') : undefined, pS = pq ? [pq.int(1, 999999), pq.int(1, 999999), pq.int(1, 999999)] : [];
  const pN = Math.max(3, Math.round((2 * Math.PI * rg) / 0.38)), pZ = pq ? pq.range(0.34, 0.42) : 1;
  // (faded out as the sides drop, by sides to a cell, so a low detail draws a round trunk rather than aliased facets)
  const pF = smooth(2.6, 3.4, radial / pN);
  // Ridge: its grooves, [angle, width of the ridge after it (rad), seed]: along a fluted foot's own grooves, else six to
  // fourteen by girth (at most one to every 3.2 sides at full detail), of uneven width.
  const RG = F.ridge ?? 0, rq = RG > 0 ? st.rng.fork('ridge') : undefined, grooves: number[][] = [];
  if (rq) {
    const n = ribs.length || clamp(Math.floor(st.sides / 3.2), 6, 14);
    const ws = ribs.length ? ribs.map((q) => q[1]) : Array.from({ length: n }, () => rq.range(0.6, 1.4)), tw = ws.reduce((x, y) => x + y, 0);
    let a = ribs.length ? ribs[0][0] : rq.range(0, Math.PI * 2);
    for (const w of ws) { const wa = (w / tw) * Math.PI * 2; grooves.push([a, wa, rq.int(1, 999999)]); a += wa; }
  }
  // (where the grooves come in and fade out (m): on a fluted foot above its ribs, at about half their depth, and out by
  // 3.5 to 4.7 base radii up (6 to 8 m on a redwood); else above the root lobes and out by 3 to 9 m up)
  const rH = Math.max(3, Math.min(bare, 6 * rb, 9)), rl = Math.max(1, 1.2 * rb), rz = ribs.length ? [0.6 * fH, 2.2 * fH, 3.5 * rb, 4.7 * rb, 0.18] : [0.8 * rb, 2.8 * rb, 0.35 * rH, rH, 0.13];
  return (th, g) => {
    const below = Math.max(0, -g.arc), up = Math.max(0, g.arc), s = g.s;
    const t = th + (g.arc * tanA) / rg;
    let k = 0;
    if (ribs.length) {
      // (which rib this angle is on, and where across it, −1 to 1; with too few sides for the grooves, at the lowest
      // details, a round flare as wide as the ribs' mean)
      let x = 0, R = ribs[0];
      for (const q of ribs) { const d = (((t - q[0]) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2); if (d < q[1]) { R = q; x = (2 * d) / q[1] - 1; break; } }
      // (T-882b: every rib broad and round-topped with a narrow groove either side, at the ground too, where it is still
      // wide and simply meets the soil, going on under it; flatter-topped up the bole)
      const ub = smooth(0, 1.2 * fsc, up);
      let p = Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(x), lerp(2.5, 5, ub))));
      // (a split rib: a narrow groove down its middle, deep at the ground and gone by about a metre up)
      if (R[4] > -1) p *= 1 - 0.75 * (1 - smooth(0, 1.1 * fsc, up)) * Math.exp(-(((x - R[4]) / 0.16) ** 2));
      p = lerp(0.62, p, lobed);
      // (the flare, T-882: a straight cone, 1 − h/H over the lowest 0.7 of 2 to 3.6 m, rounded off where it meets the
      // bole (a smooth maximum with 0), each rib spreading and widening as it comes down, the grooves between them
      // deepening toward the ground; and on at the same slope below the floor. T-882b: the crests about 1.9 to 2.2 base
      // radii out at the ground, each rib its own reach within about a fifth, so the footprint is a scalloped circle)
      const sH = 1 - (up - below) / (0.7 * fH), hf = 0.5 * (sH + Math.sqrt(sH * sH + 0.004));
      k += FT * (fW - 1) * hf * (0.7 + 0.3 * p) * lerp(1, R[3] / 0.85, 0.35 * lobed);
      // (the ribs' relief above the foot, each furrow its own depth, fading out by each rib's own height)
      k += FT * 0.3 * R[5] * (1 - smooth(0.45 * R[2], R[2], up)) * (p - 1) * lobed;
    } else if (F.flute > 0) {
      const c = 0.5 + 0.5 * Math.cos(nFlute * t - flutePhase);
      k += F.flute * (0.03 + 0.15 * (1 - smooth(0, 0.6, s))) * (1 - (1 - c) * (1 - c) - 0.625) * 1.6;
    }
    if (ribs.length) { /* (the foot takes the root lobes' place) */ } else if (nRoots && F.own) {
      let b = 0;
      for (const [a, w] of roots) { const d = wrapA(t - a) / 0.34; b += w * Math.exp(-d * d); }
      k += flare * 0.75 * b * Math.exp(-up / (0.9 * r0)) * (1 + (2.5 * below) / r0);
    } else if (nRoots) {
      // The root flare above the ground (after Bloomenthal, "Modeling the Mighty Maple", SIGGRAPH 1985, whose trunk
      // base is a cross-section of root lobes lofted up into the round trunk): each lobe a ridge from `hi` base radii
      // up the trunk, widening and sweeping out in a concave curve to `reach` radii out where it meets the ground, and
      // on below it; narrow at the foot, where it is a root, broad up the trunk, where it is a swelling; valleys between.
      // Each lobe meets the floor at its widest, still sloping, so it dives into the ground with a rounded section
      // rather than running out over it in a flat toe; how far the lobes stand out from an even flare is `rooty`.
      let b = 0, mean = 0, most = 0;
      for (const [a, , hi, reach] of roots) {
        const z = clamp(1 - up / (hi * rb), 0, 1);
        if (z <= 0) continue;
        const amp = reach * Math.pow(z, 1.7), s0 = (0.28 + 0.12 * (1 - z)) * wid, d = wrapA(t - a) / Math.max(s0, 1.1 * step);
        // (a medium trunk's lobes flatter-topped, d⁴, so they end round in plan, not in a point)
        b += amp * Math.exp(-d * d * (pb + (1 - pb) * d * d));
        mean += (amp * s0) / 3.545; // (the lobe's mean round the trunk: amp × sig × √π / 2π)
        most = Math.max(most, amp);
      }
      // (the round flare of the lowest details reaches most of the way to the longest lobe, so the foot's outline,
      // and the tree's box, stay about as they are at full detail; a sapling's is the lobes' mean)
      k += Math.pow(flare, 0.7) * lerp(Math.max(mean, 0.7 * most * rooty), b, lobed * (0.15 + 0.85 * rooty));
    }
    if (swells.length) {
      const z = 1 - smooth(0, 1.8 * rb, up);
      let sb = 0, sm = 0;
      for (const [a, q] of swells) { const da = wrapA(th - a) / 0.42; sb += q * Math.exp(-da * da); sm += 0.118 * q; }
      k += 0.75 * lerp(1, 0.45, big) * z * z * (1 + below / rb) * lerp(sm, sb, lobed);
    }
    for (const [a, w, hc, dp] of creases) { const da = wrapA(th - a) / (w * (1 - 0.45 * smooth(0, hc, up))), z = 1 - smooth(0, hc, up); k -= dp * z * z * (1 + below / rb) * Math.exp(-da * da); }
    // The outline's low form (rough, a share of the radius, about 0.03 to 0.08 on an old rough trunk, near 0 on a
    // young or smooth one: see growTree): broad ridges and hollows wandering slowly up the bole (value noise, a few
    // round, turning as they rise), the root lobes running on up it as flutes that fade out by half the bare trunk, a
    // slight oval that turns with height, and a few low bosses; the irregular boles of old trees as Mattheck describes
    // them ("Trees: The Mechanical Design", 1991: wood laid on where the load is, over the roots and under the limbs).
    // From its own stream ('outline'), so nothing else moves.
    if (fr > 0) {
      const hb = up / rb;
      let f = 2.4 * (vnoise((t / 6.2832) * nR + hb / 7, hb / 2.2, nR, s2) - 0.5) + 0.5 * Math.cos(2 * (t - oPh - hb / 9));
      if (!ribs.length) for (const [a, w] of roots) { const d = wrapA(t - a - 0.3 * Math.sin(hb / 3 + a)) / 0.5; f += 0.8 * w * (Math.exp(-d * d) - 0.14) * (1 - smooth(0, 0.5 * bare, up)); }
      for (const [a, h, z] of boss) { const da = wrapA(t - a) / (0.5 * z), dz = (up - h * bare) / (z * rb); f += 0.9 * Math.exp(-da * da - dz * dz); }
      k += fr * f * (1 - 0.6 * smooth(0.5, 1, s));
    }
    // A smooth-barked trunk's form (sleek: beech, birch, plane, eucalyptus), whose bark has no furrows to break its
    // outline, so without this it is two ruler lines: a slow sweep (the surface leaning to one side and back as it
    // rises, a cos(θ − φ) term, so the bole bows without moving its centre line, and so without moving a limb or a
    // leaf), a gentle swell and waist along it, and the root lobes running up it as broad, shallow flutes fading out by
    // a third of the bare trunk: the sinuous, "muscular" boles of beech and plane (Mattheck, "Trees: The Mechanical
    // Design", 1991: wood laid on along the lines of load, over the roots and under the limbs; Thomas, "Trees: Their
    // Natural History", 2000, on beech's fluted base). From its own stream ('sleek'), so nothing else moves.
    if (sl > 0) {
      const hb = up / rb, lift = smooth(0, 1.5 * rb, up) * (1 - 0.5 * smooth(0.4, 1, s));
      let f = 0.075 * Math.sin(Math.PI * (up / bare) * slF + slP) * Math.cos(th - slA) * lift;
      f += 0.05 * (2 * vnoise((t / 6.2832) * 2, hb / 5, 2, slS) - 1) * lift;
      for (const [a, w] of roots) { const d = wrapA(t - a) / 0.55; f += 0.06 * w * (Math.exp(-d * d) - 0.2) * (1 - smooth(0, 0.35 * bare, up)) * smooth(0, 0.5 * rb, up); }
      k += sl * f;
    }
    // A smooth bole's own forms (structure.sinew: beech, plane, gum, birch), whose bark has no furrows to carry them, so
    // the light has to (T-873): long broad swells running up from the root lobes,
    // wandering a little round as they go and fading in and out along their run, with shallow hollows between (the
    // "sinews" of an old beech: wood laid on along the lines of load, Mattheck, "Trees: The Mechanical Design", 1991;
    // Mattheck and Kubler, "Wood: The Internal Optimization of Trees", 1995); an oval section turning with height; and
    // under the lowest big limb's collar a few wrinkle arcs, real low ridges where the bark is pushed together under the
    // limb's weight (the trunk collar's folds, Shigo, "Tree Pruning", 1989, and "A New Tree Biology", 1986; the branch
    // bark ridge itself, over the limb, is the collar's, see collar).
    // A few percent of the radius each, fading out as the sides drop at lower detail.
    if (SW > 0) {
      const lift = smooth(0.4 * rb, 1.8 * rb, up) * (1 - 0.7 * smooth(0.5, 1, s));
      let f = 0.04 * Math.cos(2 * (t - ovA - up / ovL));
      for (const [a, w, h, ph, z1] of sinews) {
        if (up > z1) continue;
        const u = up / z1, d = wrapA(t - a - 0.3 * Math.sin(up / rb / 3 + ph) * (1 - u)) / w;
        f += h * (Math.exp(-d * d) - 0.2) * Math.sin(Math.PI * u) ** 0.7;
      }
      let q = 0;
      // (the arcs under the limb's footprint, drawn out along the trunk as the footprint is, from just past the collar's
      // skirt; see wrinkled)
      for (const [a, ac, cr, el, lo, hi, wd, arcs] of folds) {
        if (g.arc < lo || g.arc > hi) continue;
        const X = Math.abs(wrapA(th - a) * g.rad) / cr, Z = (g.arc - ac) / cr / el;
        for (const [dp, L, c, D, h] of arcs) if (X < L) q += h * Math.exp(-(((Z + dp - c * X * X + D * L * Math.max(0, X / L - 0.45) ** 2) / wd) ** 2)) * (1 - smooth(0.65 * L, L, X));
      }
      k += SW * (f * lift + q) * broad;
    }
    // A smooth or patchy bole's plates (structure.plates: beech, birch, plane, gum), whose bark draws no furrows to break
    // its outline: unequal low bosses and shallow dished hollows 25 to 50 cm across, two octaves of value noise (Perlin,
    // "An Image Synthesizer", SIGGRAPH 1985; the lattice form of Lewis, "Algorithms for Solid Noise Synthesis", SIGGRAPH
    // 1989) over the trunk's surface, round (repeating every turn) and up (in metres, so a cell keeps its size up the
    // bole), turned with the grain; the bosses round-topped and the hollows dished (the noise's swing above its middle
    // kept, below it squared and shallower), from above the root flare and fading out into the crown. About 2 to 4% of
    // the radius at 1.
    if (PL > 0 && pF > 0) {
      const u = (t / (Math.PI * 2)) * pN, z = up / pZ;
      const nv = vnoise(u, z, pN, pS[0]) - 0.5 + 0.45 * (vnoise(2 * u + 0.37, 1.7 * z + 0.61, 2 * pN, pS[1]) - 0.5);
      // (each boss its own height: a third, slower noise scales the swing, so they are unequal)
      const amp = 0.6 + 0.8 * vnoise(0.5 * u, 0.5 * z, Math.max(1, Math.round(pN / 2)), pS[2]);
      const f = nv > 0 ? nv : -1.6 * nv * nv - 0.25 * Math.abs(nv);
      k += PL * 0.075 * amp * f * pF * smooth(0.3 * rb, 1.5 * rb, up) * (1 - smooth(0.55, 0.95, s));
    }
    // A deeply furrowed bole's outline (structure.ridge: redwood, pine, bald cypress), which the bark's drawn furrows
    // cannot break: six to fourteen long ridges parted by narrower grooves, each groove wandering a little round as it
    // rises (the ridged lower boles of old oaks and redwoods: Thomas, "Trees: Their Natural History", 2000). Each ridge's
    // profile across is 1 − x², round-topped with valleys a few sides wide (any sharper and a valley shows as a crease),
    // along the fluted foot's grooves where there is one (and only above its ribs, so it never crosses them). Low in
    // frequency, the shader draws the fine furrows; about 13% of the radius from groove to crest (18% on a fluted foot),
    // fading out with height and as the bole thins, and as the sides drop at lower detail. Turned with the spiral grain (t).
    if (RG > 0 && grooves.length) {
      // (and from the foot up each ridge's or rib's crest swells and sinks along its run, so they are unequal and the
      // lower bole's outline irregular, never crossing a groove (it is 0 there))
      const crest = smooth(0.12, 0.35, g.rad) * smooth(9, 16, radial) * (1 - smooth(rz[2], rz[3], up)), fade = crest * smooth(rz[0], rz[1], up);
      if (crest > 0) {
        const n = grooves.length, ga: number[] = [];
        for (let i = 0; i < n; i++) {
          const [a, wa, sd] = grooves[i];
          ga.push(a + 0.35 * (vnoise(up / rl, 0.5, 1 << 20, sd) - 0.5) * wa * smooth(0.8 * rz[0], 0.7 * rz[1], up));
        }
        const d = (((t - ga[0]) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let i = n - 1;
        while (i > 0 && ga[i] - ga[0] > d) i--;
        const lo = ga[i] - ga[0], hi = i + 1 < n ? ga[i + 1] - ga[0] : Math.PI * 2, x = (2 * (d - lo)) / (hi - lo) - 1;
        const p = 1 - x * x;
        k += RG * (rz[4] * (p - 0.6) * fade + 0.07 * (2 * vnoise(up / rl, 7.5, 1 << 20, grooves[i][2] + 2) - 1) * p * crest * smooth(0.3, 1.2, up));
      }
    }
    if (F.gnarl > 0) {
      const u = t / (Math.PI * 2);
      k += F.gnarl * ((vnoise(u * 5, g.arc / 0.45, 5, seed) - 0.5) * 0.3 + (vnoise(u * 9, g.arc / 0.18, 9, seed + 7) - 0.5) * 0.14) * (1 - 0.4 * smooth(0, 0.6, s));
    }
    for (const [a, at, share, w] of burls) {
      const da = wrapA(th - a) / 0.8, dz = (g.arc - at) / w;
      // (a little fuller on a smooth-barked trunk, whose swelling under a limb is all its outline has to show the load)
      if (Math.abs(dz) < 3) k += Math.max(0.2 + 0.1 * sl, F.gnarl * 0.32) * share * Math.exp(-da * da - dz * dz);
    }
    if (planks.length) {
      const step = (Math.PI * 2) / radial;
      for (const [a, out, high, sweep] of planks) {
        const u = clamp(up / (high * rg), 0, 1);
        // (curved: low down, where it reaches furthest, the fin is turned `sweep` steps round; a fin is about three
        // ring steps thick at its foot, a blade with a wedge root, thinning to one step where it merges up the trunk)
        const d = (wrapA(th - a) / step) - sweep * (1 - u) * (1 - u), w = 0.5 + 0.55 * (1 - u);
        if (Math.abs(d) > 3) continue;
        k += out * Math.pow(1 - u, 2) * (1 + (1.5 * below) / rg) * Math.exp(-((d / w) ** 2));
      }
    }
    // (half the even flare is kept, a fifth under the new root lobes; the roots carry the rest, so the foot is
    // buttressed, not a round skirt)
    const fl = st.flareAt(Math.max(0, s));
    return (g.rad / (1 + fl)) * (1 + (ribs.length ? 0 : F.own || !nRoots ? 0.5 : 0.2) * fl + k);
  };
}

/** Where along the fillet (shares of its run) its rings go, by how many. */
const FILLET = [[], [0.15], [0, 0.4], [0, 0.3, 0.65]];
/** How many rings a stem's joint fillet takes (see jointRings), by how many museum pixels across it is: a scaffold limb
 * three from 8 pixels, two from 4, else one; a side branch two from 6, one from 4; thinner stems none (they swell
 * between their seated ring and the next): a curve needs pixels to show. */
const filletRings = (st: Stem, radial: number, tolPx: number) => {
  const px = (2 * st.rad[0]) / tolPx;
  return !st.joint || st.form ? 0 : st.tier <= 1 ? (px >= 8 ? 3 : px >= 4 ? 2 : 1) : st.tier === 2 && radial > 3 ? (px >= 6 ? 2 : px >= 4 ? 1 : 0) : 0;
};

/**
 * A branch's joint with its parent, after Bloomenthal, "Modeling the Mighty Maple" (SIGGRAPH 1985), where a limb is
 * not a pipe stuck onto its parent but grows out of it through a smooth swelling, and Shigo's account of the branch
 * collar ("Tree Pruning", 1989): the parent's wood wraps the limb's base in a collar, fullest below it, with the branch
 * bark ridge pressed into the crotch above. Here: the stem's first ring is moved back onto the parent's centre line,
 * and kept inside the parent's tube as drawn at this detail, so no open end or gap can show from any side; from where
 * the stem leaves the parent's surface its radius flares out toward the parent in a concave fillet (fast near the
 * parent, easing into the limb about two limb diameters out): up to about 1.6 times on a scaffold limb and 1.3 on a
 * side branch, a little on twigs, oval along the parent's axis and fuller underneath. A scaffold limb takes three rings
 * through the fillet and a visible side branch one or two (fewer where a low detail's ring budget cannot spare
 * them), so the profile reads as a curve; and the
 * normals across the whole fillet are turned toward the parent's own, fading out along it, so the shading runs across
 * the joint. The stem's centre line, and so every leaf, is untouched. No random draw. Now kept for twigs and the thin
 * stems that take no collar (see collar).
 */
function jointRings(st: Stem, rings: Ring[], radius: (th: number, g: Ring) => number, detail: number, thin: number, radial: number, fillet: number) {
  const J = st.joint!, pr = J.pr, dir = st.tan[0], r0 = st.rad[0], L = st.length, g0 = rings[0];
  // (e: metres along where the stem's centre line leaves the parent's surface; Lf: the fillet's run past it)
  const e = Math.min(pr / Math.max(0.3, len(cross(dir, J.t))) - 0.25 * pr, 0.4 * L), Lf = Math.min(4 * r0 + 0.15 * pr, 0.6 * L - e), Lc = e + Lf;
  const C = st.fine ? 0 : st.tier <= 1 ? 0.6 : st.tier === 2 ? 0.3 : st.tier === 3 ? 0.12 : 0;
  // (the largest the seated ring may be: inside the parent's polygon at this detail, with a margin for its flutes)
  const lim = 0.8 * pr * Math.cos(Math.PI / sidesAt(J.parent, detail));
  const up = norm(add(J.t, dir, -dot(J.t, dir)), perpendicular(dir));
  const ringAt = (a: number): Ring => { const s = a / L, f = sample(st, s); return { s, arc: a, c: f.p, t: f.t, r: f.r, rad: st.radAt(s) }; };
  const at = Lf <= 0 ? [] : FILLET[fillet];
  const extra = at.map((u) => e + u * Lf);
  const out = [{ ...g0, arc: -0.25 * pr, c: J.c }, ...extra.map(ringAt), ...rings.slice(1).filter((g, i, a) => g.arc > (extra.length ? Lc : 0) || i === a.length - 1)];
  // (the fillet's profile: 1 at the parent's surface, falling as (1 - t)², a concave curve, to 0 at Lc)
  const fill = (a: number) => { const t = clamp((a - e) / Math.max(Lf, 1e-6), 0, 1); return (1 - t) * (1 - t); };
  return {
    rings: out,
    radius: (th: number, g: Ring) => {
      let r = radius(th, g);
      if (g.arc < Lc && C > 0) {
        const cu = dot(add(scale(g.r, Math.cos(th)), cross(g.t, g.r), Math.sin(th)), up);
        // (oval: fullest below, along the parent's axis; least to the sides, where it would stand out past the parent)
        r *= 1 + C * fill(g.arc) * (0.8 + 0.35 * cu * cu - 0.25 * cu);
      }
      return g.arc < 0 ? Math.min(r, Math.max(lim, thin)) : r;
    },
    // (the parent's surface normal at a point near the joint, mixed in by up to 0.75 at the parent's surface, fading
    // out over the fillet; not on a three-sided tube, whose faces already stand 60 degrees off its vertex normals)
    blend: (p: V, g: Ring, n: V): V => {
      // (nor inside the parent, where the seated ring's cone is hidden and the parent's normal can point across it)
      if (g.arc >= Lc || g.arc < 0 || radial < 4) return n;
      const q = add(p, J.c, -1), np = norm(add(q, J.t, -dot(q, J.t)), dir), c = dot(np, n);
      // (turned by at most 80 degrees less half a ring step's angle, as the faces round a coarse ring already stand that far
      // off its vertex normals: so no face ends up lit from behind)
      const target = c < 0 ? norm(add(np, n, -c), n) : np, most = 80 * RAD - Math.PI / radial;
      return turnToward(n, target, Math.min(0.75 * Math.sqrt(fill(g.arc)) * Math.acos(clamp(dot(n, target), -1, 1)), most));
    },
  };
}

/** Where along a stem's centre line (s) the point nearest p lies. */
function sOn(st: Stem, p: V): number {
  let best = Infinity, s = 0;
  for (let i = 0; i + 1 < st.pos.length; i++) {
    const a = st.pos[i], ab = sub(st.pos[i + 1], a), f = clamp(dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-12), 0, 1), d = len(add(sub(p, a), ab, -f));
    if (d < best) { best = d; s = lerp(st.s[i], st.s[i + 1], f); }
  }
  return s;
}

/** A stem's drawn surface, kept by barkMesh for its children's collars: its radius function and how far its ring frames
 * were turned (see collar). */
type Drawn = { radius: (th: number, g: Ring) => number; turn: number; P?: V[][]; N?: V[][]; start?: number; uv?: { s: number[]; u?: number[][]; v: number[]; n: number } };

/** The parent's own bark coordinates (u round, v metres along) at a point Q of a child's collar, for the bark shader's
 * cross-fade from the parent's bark to the limb's (see the joint array in geometry.ts): Q's place along and round the
 * parent found as the collar finds the parent's surface, then u and v read off the parent's drawn ring grid between
 * its two rings and two sides. No random draw; positions untouched. */
function parentBark(st: Stem, dp: Drawn, Q: V): [number, number] | null {
  const J = st.joint!, Pp = J.parent, g = dp.uv;
  if (!g || g.s.length < 2) return null;
  const s = clamp(sOn(Pp, J.c) + dot(sub(Q, J.c), J.t) / Pp.length, 0, 1), f = sample(Pp, s), d = sub(Q, f.p), nn = norm(add(d, f.t, -dot(d, f.t)), perpendicular(f.t));
  const a = ((((Math.atan2(dot(nn, cross(f.t, f.r)), dot(nn, f.r)) - dp.turn) / (2 * Math.PI)) % 1) + 1) % 1;
  let k = 0;
  while (k < g.s.length - 2 && g.s[k + 1] < s) k++;
  const t = clamp((s - g.s[k]) / Math.max(g.s[k + 1] - g.s[k], 1e-9), 0, 1), j = Math.min(a * g.n, g.n - 1e-6), j0 = Math.floor(j);
  const uAt = (r: number) => (g.u ? lerp(g.u[r][j0], g.u[r][j0 + 1], j - j0) : a);
  return [lerp(uAt(k), uAt(k + 1), t), lerp(g.v[k], g.v[k + 1], t)];
}

/** How the parent's bark coordinates (u, v) change per metre moved from a point S of its surface in the direction
 * t0 (tangent to it there): u round in turns over the ring's girth, v along in metres. With parentBark at S it carries
 * the parent's coordinates out over a collar by true distance along each column, as a geodesic's exponential map
 * unrolls a surface onto its tangent plane (do Carmo, "Differential Geometry of Curves and Surfaces", 1976, sec. 4-6),
 * so the parent's bark keeps its own scale over the skirt instead of being read off the parent's surface below it,
 * which the skirt stands away from (T-876: there one parent texel was spread over many skirt ones). */
function parentStep(st: Stem, S: V, t0: V): [number, number] {
  const J = st.joint!, Pp = J.parent, s = clamp(sOn(Pp, J.c) + dot(sub(S, J.c), J.t) / Pp.length, 0, 1), f = sample(Pp, s), d = sub(S, f.p);
  const rr = add(d, f.t, -dot(d, f.t)), rho = Math.max(len(rr), 1e-4), nn = scale(rr, 1 / rho);
  return [dot(t0, cross(f.t, nn)) / (2 * Math.PI * rho), dot(t0, f.t)];
}

/** The point of a parent's surface as drawn (its triangles, not the smooth tube they stand for) on the line through Q
 * along n (the smooth tube's outward normal there), with the normal the renderer shades it by: the nearest crossing with
 * the triangles of the parent's ring grid in the rings about Q's place along it, by Moller and Trumbore's test ("Fast,
 * minimum storage ray-triangle intersection", 1997), the normal its three corners' mixed by the same barycentric
 * weights a rasteriser uses. So a collar's edge set on it meets the parent with no step and no crease in the shading.
 * Null where the parent kept no grid or the line misses it within reach. */
function onDrawn(st: Stem, dp: Drawn, Q: V, n: V, reach: number): { p: V; n: V; at: [number, number, number][] } | null {
  const J = st.joint!, Pp = J.parent, g = dp.uv, P = dp.P, N = dp.N;
  if (!g || !P || !N || g.s.length < 2 || P.length !== g.s.length) return null;
  const s = clamp(sOn(Pp, J.c) + dot(sub(Q, J.c), J.t) / Pp.length, 0, 1), R = g.n;
  let k = 0;
  while (k < g.s.length - 2 && g.s[k + 1] < s) k++;
  // (only crossings within reach of Q: the far side of the parent, or a ring grid bent away, is no answer)
  let best = reach, out: { p: V; n: V; at: [number, number, number][] } | null = null;
  const tri = (a: [number, number], b: [number, number], c: [number, number]) => {
    const A = P[a[0]][a[1]], e1 = sub(P[b[0]][b[1]], A), e2 = sub(P[c[0]][c[1]], A), h = cross(n, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) return;
    const sv = sub(Q, A), u = dot(sv, h) / det, qv = cross(sv, e1), v = dot(n, qv) / det, t = dot(e2, qv) / det;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6 || Math.abs(t) >= best) return;
    best = Math.abs(t);
    out = { p: add(Q, n, t), n: norm(add(add(scale(N[a[0]][a[1]], 1 - u - v), N[b[0]][b[1]], u), N[c[0]][c[1]], v), n), at: [[...a, 1 - u - v], [...b, u], [...c, v]] };
  };
  for (let r = Math.max(0, k - 2); r <= Math.min(g.s.length - 2, k + 2); r++) for (let j = 0; j < R; j++) {
    // (each quad of the grid is drawn as the triangles (r,j)(r,j+1)(r+1,j) and (r,j+1)(r+1,j+1)(r+1,j); see barkMesh)
    const j1 = (j + 1) % R;
    tri([r, j], [r, j1], [r + 1, j]);
    tri([r, j1], [r + 1, j1], [r + 1, j]);
  }
  return out;
}

/** The joint band on a parent (see collar): a ring round a collar's edge E about a limb radius (w) wide, as deep as the
 * collar's own edge there (depth) and fading to nothing, so the band runs on across the joint. Multiplies the parent's
 * occlusion, so bands round neighbouring limbs add up. */
function jointBand(b: MeshBuilder, dp: Drawn, E: V[], depth: number[], w: number) {
  const M = E.length, c = scale(E.reduce((a, p) => add(a, p), [0, 0, 0] as V), 1 / M), reach = Math.max(...E.map((p) => len(sub(p, c)))) + w, row = dp.P![0].length + 1;
  dp.P!.forEach((ring, k) => ring.forEach((p, j) => {
    if (len(sub(p, c)) > reach) return;
    let best = Infinity, dep = 0;
    for (let q = 0; q < M; q++) {
      const a = E[q], ab = sub(E[(q + 1) % M], a), f = clamp(dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-12), 0, 1), d = len(add(sub(p, a), ab, -f));
      if (d < best) { best = d; dep = lerp(depth[q], depth[(q + 1) % M], f); }
    }
    const x = 1 - dep * (1 - smooth(0, w, best)), id = dp.start! + k * row + j;
    if (x < 1) for (const v of j ? [id] : [id, id + row - 1]) b.setOcclusion(v, b.occlusionOf(v) * x);
  }));
}

/** How many rings a jointed stem's collar takes (see collar), and how many skirt vertices to each of its ring sides: by
 * how many museum pixels across it is, so the curve has the pixels to show; 0 for twigs, which keep jointRings. */
export function collarRings(st: Stem, radial: number, tolPx: number, detail: number): [number, number] {
  if (!st.joint || st.fine || radial < 3) return [0, 1];
  const px = (2 * st.rad[0]) / tolPx, low = detail < 0.5;
  let n = st.level === 0 ? 6 : st.tier <= 1 ? (px >= 12 ? 6 : px >= 9 ? 4 : px >= 6 ? 3 : px >= 1.5 ? 2 : 0) : st.tier === 2 ? (px >= 8 ? 2 : px >= 3 ? 1 : 0) : 0;
  // (T-875 r3: a tree's side branch two rows at full detail, not one: with one, its few-sided skirt ran straight from a
  // footprint wrapped far round the parent to the limb, a flat fin that read as a mitred stub. Kept to one skirt vertex
  // to a side, and the row paid for by the ring it takes from the stem's length (see barkMesh), so bark stays in budget)
  const promo = n === 1 && st.tier === 2 && !st.bushy && detail >= 0.75;
  if (promo) n = 2;
  if (detail < 0.75) n = st.tier === 2 && detail < 0.3 ? 0 : Math.min(n, detail < LOD_SIDES && st.level > 0 ? 1 : low ? 2 : 3);
  // (T-878, at full detail on a tree: a stout scaffold limb (over 9 pixels and three tenths of its parent's girth) on a
  // smooth-barked trunk, whose collar is in plain sight with no furrows to hide its facets, six rows and two skirt vertices to a side,
  // 16 columns round an 8-sided limb: with four rows and eight, its tall footprint was sampled into a gable with a point
  // over the limb (beech). And a smooth-barked tree's slim limb or side branch three rows and two vertices a side, so its
  // collar is a small rounded swelling instead of a four-cornered plate (birch). Paid for by T-878's cheaper tips and side-branch rings)
  if (detail >= 0.75 && !st.bushy && st.level > 0) {
    let root = st;
    while (root.joint?.parent) root = root.joint.parent;
    const sl = (root.sleek ?? 0) > 0, r0 = st.rad[0];
    if (st.tier <= 1 && n >= 4 && r0 >= 0.3 * st.joint.pr && sl) return [6, 2];
    if (sl && px >= (st.tier <= 1 ? 2 : 6) && st.tier <= 2 && n === 2 && radial <= 8) return [3, 2];
  }
  // (two skirt vertices to a side on a big limb, and on a slim one of few sides, so its footprint is round, not a diamond)
  return [n, !promo && !low && st.level > 0 && ((px >= 24 && radial <= 8) || (n >= 2 && radial <= 5 && detail >= 0.75 && px >= 4)) ? 2 : 1];
}
/** The joint band's depth at a point of a collar, by how far over (cu 1, the crotch) or under (−1) the limb it lies. */
const band = (cu: number) => 0.08 + 0.3 * Math.max(0, cu) ** 1.5 + 0.12 * Math.max(0, -cu);
/** Where along the collar its rings go (0 on the parent's surface, 1 the limb's first ring), by how many. */
const COLLAR = [[], [0], [0, 0.45], [0, 0.3, 0.65], [0, 0.22, 0.48, 0.74], [], [0, 0.1, 0.2, 0.32, 0.5, 0.72]];

/**
 * A branch's collar: the skirt of bark that carries a limb's surface down into its parent's, so the limb grows out of
 * the parent instead of standing in it like a pipe. After Bloomenthal, "Modeling the Mighty Maple" (SIGGRAPH 1985),
 * who blends a limb into its trunk through a smooth fillet, and Shigo's account of the joint ("Tree Pruning", 1989):
 * the parent's wood wraps the limb's base in a collar, fullest below it, and the bark pressed up in the crotch above
 * rises as a ridge (the branch bark ridge) running down either side of the limb.
 * Built per angle round the limb: where the limb's surface would pierce the parent (its footprint), a point a little
 * further out on the parent's surface, more below the limb and less in the crotch; from there a cubic Hermite curve
 * (Farin, "Curves and Surfaces for CAGD", 1988, ch. 6) leaves along the parent's surface and arrives along the limb at
 * its first ring, so the skirt starts tangent to the parent (sunk a hair under its faceted surface, with the parent's
 * normal, so there is no edge to see) and ends tangent to the limb: a concave fillet, with a little swelling for the
 * collar and, on scaffold limbs and leaders, the ridge. The skirt takes `m` vertices to each of the limb's ring sides,
 * so its footprint is round, and is stitched to the limb's first ring. Its occlusion carries the joint band (see band
 * and jointBand), the bark shader's sign of a joint. Its bark coordinates keep the limb's own real scale, unsheared, by
 * distance along and round (see below), so the pattern neither stretches nor swirls over the flare. The ring frames are
 * turned so u = 0 lies under the limb. No random draw; the centre line and leaves untouched.
 */
function collar(st: Stem, rings: Ring[], radius: (th: number, g: Ring) => number, radial: number, nf: number, m: number, detail: number, par?: Drawn) {
  const J = st.joint!, Pp = J.parent, L = st.length, dir = st.tan[0], B = st.pos[0], r0 = st.rad[0], lead = st.level === 0;
  const up = norm(add(J.t, dir, -dot(J.t, dir)), perpendicular(dir));
  // (every ring frame turned so its angle 0 lies under the limb)
  const g0 = rings[0], turn = Math.atan2(-dot(up, cross(g0.t, g0.r)), -dot(up, g0.r));
  const turned = (g: Ring): Ring => ({ ...g, r: add(scale(g.r, Math.cos(turn)), cross(g.t, g.r), Math.sin(turn)) });
  // The parent's surface near a point: along its radius from its centre line (taken as straight across the collar),
  // by the radius function barkMesh drew it with.
  const sJ = sOn(Pp, J.c), PL = Pp.length, Pn = sidesAt(Pp, detail);
  const surf = (Q: V) => {
    const s = clamp(sJ + dot(sub(Q, J.c), J.t) / PL, 0, 1), f = sample(Pp, s), d = sub(Q, f.p), nn = norm(add(d, f.t, -dot(d, f.t)), perpendicular(f.t));
    const th = Math.atan2(dot(nn, cross(f.t, f.r)), dot(nn, f.r)) - (par?.turn ?? 0);
    const rho = par ? par.radius(th, { s, arc: s * PL, c: f.p, t: f.t, r: f.r, rad: Pp.radAt(s) }) : Pp.radAt(s);
    return { p: add(f.p, nn, rho), n: nn, rho };
  };
  const dd = add(dir, J.t, -dot(dir, J.t)), dd2 = dot(dd, dd);
  // (where the line along the limb's surface at offset o leaves the parent: metres along the limb)
  const exit = (F: V) => {
    let rho = J.pr, a = 0;
    for (let it = 0; it < 2; it++) {
      const q0 = sub(F, J.c), q = add(q0, J.t, -dot(q0, J.t)), qd = dot(q, dd), disc = qd * qd - dd2 * (dot(q, q) - rho * rho);
      a = dd2 > 1e-4 && disc > 0 ? (-qd + Math.sqrt(disc)) / dd2 : 0;
      rho = surf(add(F, dir, a)).rho;
    }
    return Math.max(0, a);
  };
  const M = radial * m, ang = (q: number) => (q / M) * Math.PI * 2;
  const ringAt = (a: number): Ring => { const s = a / L, f = sample(st, s); return turned({ s, arc: a, c: f.p, t: f.t, r: f.r, rad: st.radAt(s) }); };
  // The limb's surface at its foot (the first ring's radius), each angle's exit and so the collar's end ring.
  const oAt = (g: Ring, th: number) => add(scale(g.r, Math.cos(th)), cross(g.t, g.r), Math.sin(th));
  const G0 = turned(g0), Rc = (th: number) => radius(th, G0);
  const A = Array.from({ length: M }, (_, q) => exit(add(B, oAt(G0, ang(q)), Rc(ang(q)))));
  const Lf = (lead ? 1.3 : st.tier <= 1 ? 1.7 : 1.2) * r0, Lc = Math.min(Math.max(...A) + Lf, 0.45 * L), E = ringAt(Lc);
  const ePt = (j: number) => add(E.c, oAt(E, ang(j * m)), radius(ang(j * m), E));
  const Ej = Array.from({ length: radial }, (_, j) => ePt(j)), ends = Array.from({ length: M }, (_, q) => { const j = Math.floor(q / m), f = (q % m) / m; return lerpV(Ej[j], Ej[(j + 1) % radial], f); });
  const T = COLLAR[nf], sink = (1 - Math.cos(Math.PI / Pn)) + 0.015, ridge = nf >= 6 || (nf >= 4 && !st.bushy) ? (lead ? 0.07 : 0.09) : 0, kS = lead ? 0.8 : st.tier <= 1 ? 1 : 0.75;
  // (a slim limb's collar is round-ended: its footprint widened nearly evenly, not drawn down into a pointed shield)
  const slim = 1 - smooth(0.12, 0.45, r0 / J.pr);
  const tree = !st.bushy, scaf = tree && st.tier <= 1;
  // (T-875 r3, on a tree's scaffold limbs: XO how far up the parent the crotch's edge reaches, XS how much of the swelling
  // is taken off over the limb's top, XR the ridge's height, XF how much further a slim limb's footprint spreads at its
  // flanks, XB how much a slim limb swells; all in limb radii)
  const XO = 0.45, XS = 0.45, XR = 0.7, XF = 0.3, XB = 0.12;
  const P: V[][] = T.map(() => []), N0: V[] = [], O: number[][] = T.map(() => []), at: ([number, number, number][] | null)[] = [];
  // Each column of the skirt, one per angle round the limb, as a curve in t (0 on the parent, 1 at the limb's first
  // ring): its start S, start direction t0, end Eq, Hermite length lam, and how far it lies under (or over) the limb.
  const col = Array.from({ length: M }, (_, q) => {
    const th = ang(q), o = oAt(G0, th), rc = Rc(th), a = Math.min(A[q], Lc - 0.35 * Lf), I = add(add(B, o, rc), dir, a), sI = surf(I);
    const cu = dot(o, up), under = Math.max(0, -cu), over = Math.max(0, cu);
    // (the footprint widened: most below the limb, where the collar is fullest, least in the crotch; on a slim limb
    // nearly evenly, so its outline is round)
    // (T-860: a slim limb's footprint nearly a limb radius wider all round, fuller below, so a thin limb sits in a
    // collar in proportion to it, as Shigo draws one, instead of piercing its parent like a stick)
    // (T-875 r3: on a tree's scaffold limb the crotch's edge set well up the parent, so the skirt over the limb falls
    // from it down the parent and turns out along the limb's top in one concave saddle, as a crotch is drawn by Shigo
    // ("A New Tree Biology", 1986); started just above the limb, the skirt ran level out of the parent in a shelf)
    const w = norm(add(o, sI.n, -dot(o, sI.n)), up);
    let sp = Math.min(rc * kS * lerp(0.45 + 1.1 * under + (scaf ? XO : -0.25) * over + 0.25 * (1 - Math.abs(cu)), st.bushy ? 0.55 + 0.35 * under - 0.1 * over : 0.85 + 0.5 * under - 0.1 * over + (scaf ? XF * (1 - Math.abs(cu)) : 0), slim), 0.6 * sI.rho);
    // (T-878: over a steep limb its first ring's top stands higher up the parent than a crotch edge set a limb radius
    // over the exit, and the skirt ran up from the edge to it, folded under itself with its normals turned into the
    // parent (eucalyptus, beech: up to 160 degrees from the parent's). So on a tree, over the limb, the edge set at least
    // a third of a limb radius past where the end ring's point lies over the parent, and the column comes down into the
    // crotch and turns out along the limb in a saddle)
    if (tree && cu > 0) { const sE = surf(ends[q]); sp = Math.max(sp, Math.min(dot(sub(sE.p, sI.p), w) + 0.35 * rc * cu, 1.8 * sI.rho)); }
    const sS = surf(add(I, w, sp));
    // (T-875 r3: on a tree the skirt's edge set on the parent's triangles themselves, a hair under them, with the
    // normal they are shaded by there: sunk under the smooth tube instead, it came out through the facets along a
    // polygonal line with a step in the shading, the outline of the collar plain on smooth bark)
    const dS = tree && par ? onDrawn(st, par, sS.p, sS.n, 0.5 * sS.rho) : null, S = dS ? add(dS.p, dS.n, -0.003 * sS.rho) : add(sS.p, sS.n, -sS.rho * sink);
    const toE = sub(ends[q], S), t0 = norm(add(toE, sS.n, -dot(toE, sS.n)), dir);
    N0.push(dS ? dS.n : sS.n);
    at.push(dS ? dS.at : null);
    return { o, rc, cu, under, over, S, t0, Eq: ends[q], lam: 0.9 * len(sub(ends[q], S)), sn: sS.n };
  });
  const pt = (c: (typeof col)[number], t: number): V => {
    const t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    const p = add(add(add(scale(c.S, h00), c.t0, h10 * c.lam), c.Eq, h01), E.t, h11 * c.lam);
    // (the collar's swelling, fuller below; and the branch bark ridge: a narrow welt across the crotch, running down
    // either side and fading under the limb)
    const bump = 4 * t * (1 - t), rg = ridge * Math.exp(-(((t - 0.2 - 0.08 * (1 - c.cu)) / 0.09) ** 2)) * smooth(-0.6, 0.2, c.cu);
    // (a slim limb on a thick parent swells more, a small smooth bulge where it leaves)
    // (T-875: on a tree's stout scaffold limbs and leaders the swelling up to twice as full and carried round the flanks
    // too, so it shows in the outline, as the collar Shigo draws is fullest below and at the sides; a slim limb, which
    // already swells more, gains nothing, or its collar reads as a knob)
    // (T-875 r3: none over the limb's top, where a swelling stood up as a shelf; and there the ridge a low welt raised
    // off the saddle, halfway between the parent's outward and the limb's, not slid along the parent into a fold; and
    // the swelling fullest a third of the way out (6.75 t (1 - t)², not the even 4 t (1 - t)), a slim limb's less, so
    // the collar spreads onto the parent instead of standing round the limb's foot as a bulb pinched in at the parent)
    if (scaf) return add(add(p, c.o, c.rc * (0.1 + 0.1 * (1 - slim) + XB * slim) * (6.75 * t * (1 - t) * (1 - t)) * (0.45 - XS * c.over + 0.55 * c.under + 0.25 * (1 - Math.abs(c.cu)))), norm(add(c.o, c.sn), c.o), c.rc * rg * XR);
    return add(p, c.o, c.rc * ((0.1 + (st.bushy ? 0.15 : 0.28) * slim) * bump * (0.4 + 0.6 * c.under) + rg));
  };
  // The rows set by distance along each column back from the limb, not by t, so the bark keeps its real scale along the
  // collar (v is one figure per ring, which the bark shader needs): row k lies (1 - T[k]) of the mean column length from
  // the limb on every column (a fraction of its own on the shorter ones), and the first row on the parent.
  const NS = 12, ts: number[][] = [], ds: number[][] = [];
  col.forEach((c) => {
    const pts = Array.from({ length: NS + 1 }, (_, i) => pt(c, i / NS)), d = new Array(NS + 1).fill(0);
    for (let i = NS - 1; i >= 0; i--) d[i] = d[i + 1] + len(sub(pts[i + 1], pts[i]));
    ds.push(d);
  });
  const Lm = ds.reduce((x, d) => x + d[0], 0) / M;
  // (T-876: each vertex's true distance back from the limb along its column, kept for its bark coordinates, see below)
  const back: number[][] = T.map(() => []);
  for (let q = 0; q < M; q++) {
    const d = ds[q], c = col[q], row: number[] = [];
    T.forEach((tk, k) => {
      // (T-876b: on a tree, at a share of each column's own length, long ones too: set back from the limb by at most
      // the mean, a long column under or beside a limb had its first row a third of the way out, so the skirt left the
      // parent in one straight step at up to 30 degrees, a crease round the collar's outline. Its v is its own, see Vq)
      const want = (1 - tk) * (tree ? d[0] : Math.min(Lm, d[0]));
      back[k].push(k ? want : d[0]);
      let i = 0;
      while (i < NS - 1 && d[i + 1] > want) i++;
      const t = k ? (i + clamp((d[i] - want) / Math.max(d[i] - d[i + 1], 1e-9), 0, 1)) / NS : 0;
      row.push(t);
      P[k].push(pt(c, t));
      // The joint band (the occlusion the bark shader takes for "this is a joint"): darkest in the crotch above and the
      // fold below, present all round the collar, already part-dark at its edge on the parent (where the parent's own
      // ring of it goes on, see barkMesh), deepest where the skirt turns from parent to limb and gone at the limb.
      O[k].push(1 - band(c.cu) * (1 - smooth(0.45, 1, t)) * (0.7 + 0.3 * Math.sin(Math.PI * Math.min(1, t / 0.6))));
    });
    ts.push(row);
  }
  // Normals by central differences round and along (the limb's first ring beyond the last), the parent's own at the
  // skirt's edge, fading out over it.
  const nk = T.length, row = (k: number) => (k < nk ? P[k] : ends);
  const N: V[][] = T.map((_t, k) => P[k].map((_p, q) => {
    const rd = sub(P[k][(q + 1) % M], P[k][(q + M - 1) % M]), al = sub(row(k + 1)[q], row(Math.max(0, k - 1))[q]);
    // (a tree's edge row takes the parent's normal whole, so the shading has no seam there; less only where the skirt
    // turns nearly square off the parent, so no face is shaded as if seen from behind)
    // (T-878: and wholly where what is left of a fold in a steep limb's crotch still turns its face away from the parent)
    const nn = norm(cross(rd, al), N0[q]), wp = tree && !k ? (dot(nn, N0[q]) < 0 ? 1 : clamp(4 * dot(nn, N0[q]), 0, 1)) : (1 - ts[q][k]) ** 2 * clamp(2 * dot(nn, N0[q]), 0, 1);
    return norm(add(scale(nn, 1 - wp), N0[q], wp), nn);
  }));
  // Bark coordinates in the limb's own scale, unsheared: v as above; u by distance round each row from under the limb
  // (0, as on the limb), in shares of the limb's first ring's girth, so a wider row runs on past 1 and meets itself in a
  // seam under the limb (in the fold, where the band is dark) instead of stretching.
  const per = (R: V[]) => { const a = [0]; for (let q = 1; q <= M; q++) a.push(a[q - 1] + len(sub(R[q % M], R[q - 1]))); return a; };
  // (T-876: on a tree, u by the share of each row's own girth instead: the skirt flares to two or three times the
  // limb's girth at the parent, so u by distance from under the limb drifted further round from row to row with every
  // step out, shearing the bark into level streaks (up to five times stretched on the crotch slope). By share of the
  // row each column keeps one u, the cells widen round by the row's girth over the limb's (at most about 1.6 where the
  // limb's bark is worn; nearer the parent the parent's bark is, see parentStep) and the seam under the limb is gone)
  const CE = per(ends)[M], U = P.map((R) => { const a = per(R); return a.map((x) => (tree ? x / a[M] : x / CE)); });
  // (on a tree the limb's first ring at the longest column's length, so no v on the skirt is negative)
  const Lx = tree ? Math.max(Lm, ...ds.map((d) => d[0])) : Lm, V0 = [...T.map((t) => t * Lm), Lx];
  // (T-876: on a tree, v by each vertex's own distance along its column back from the limb's first ring, not one figure
  // per row: the rows lie at a share of each column's own length, so where the columns are short (the crotch) one v a
  // row squeezed the bark along up to five times, and where they are long (under the limb) stretched it. And how far
  // each vertex lies from the column's start on the parent (D), with the column's start direction (C), to carry the
  // parent's bark coordinates out over the skirt by true distance (see barkMesh))
  const Vq = tree ? back.map((r) => r.map((x) => Lx - x)) : undefined, D = back.map((r, k) => r.map((x, q) => (k ? ds[q][0] - x : 0)));
  return { rings: [E, ...rings.slice(1).map(turned).filter((g, i, a) => g.arc > Lc + 0.25 * Lf || i === a.length - 1)], P, N, O, U, V: V0, Vq, D, C: col.map((c) => c.t0), M, turn, at, ts, band: col.map((c) => 0.7 * band(c.cu)), r0 };
}

/** Bark: each stem a generalised cylinder through rings set along its centre line (chosen by `simplify`), closed at
 * the tip (not on twigs, a few millimetres across, where no one sees it; a one-segment twig is a closed spike). Normals from the finished surface (central differences round and
 * along the ring grid), so lobes, roots and bulges shade as what they are. */
function barkMesh(stems: Stem[], detail: number, crown: { c: V; rh: number; rv: number }, leafy: boolean, thorns = 0, tally?: number[][], inBloom = false, cardTwigs = 0, flatTwigs = 0): MeshBuilder & { collarEdges?: CollarEdge[]; tipTop?: number } {
  const b: MeshBuilder & { collarEdges?: CollarEdge[]; tipTop?: number } = new MeshBuilder(8192, 16384, { joint: true }), flat = leafy && flatTwigs > 0;
  // (a pixel of the museum frame, in metres: the tree's height over 700; a centre line kept within it does not show)
  let top = 0.5;
  for (const st of stems) for (const p of st.pos) top = Math.max(top, p[1]);
  const tolPx = top / 700;
  let nth = 0;
  // (each drawn stem's surface, for its children's collars)
  const drawn = new Map<Stem, Drawn>();
  // (each tree collar's skirt, to take its parent's occlusion at its edge once every joint band is laid, see below)
  const edges: CollarEdge[] = [];
  for (const st of stems) {
    // (in a leafy tree a limb under 3 pixels across at full detail, under one at the distance the lowest levels are
    // for, goes with the side branches: the leaves carry the outline there)
    if (!drawnAt(st, detail) || (leafy && st.tier === 1 && st.thin && detail < LOD_SIDES)) continue;
    // Twigs wholly deep inside a leafy crown are hidden by the leaves round them: not built. At full detail only the
    // core (inside half the crown's radii) and above its middle, so every twig at the silhouette and in the lower crown,
    // seen from below and through gaps, stays; lower down, sub-twigs out to 0.8 and twigs to 0.6 of the radii.
    // (not in a crown in blossom, open and light, where the flowers would be left hanging from nothing)
    if (leafy && !inBloom && st.tier >= 3 && !st.fine) {
      const deep = detail >= 1 ? 0.5 : st.tier >= 4 ? 0.8 : detail < LOD_TWIGS ? 0 : 0.6;
      if (st.pos.every((p) => p[1] > crown.c[1] - (detail >= 1 ? 0 : crown.rv) && Math.hypot((p[0] - crown.c[0]) / crown.rh, (p[1] - crown.c[1]) / crown.rv, (p[2] - crown.c[2]) / crown.rh) < deep)) continue;
      // (structure.twigCards: a share of the leaf-bearing sub-twigs, picked evenly by a golden-ratio sequence, not by a
      // random draw, left to the painted stems of the cluster cards on them, as game foliage leaves its finest twigs
      // to the cards (Kharlamov, Cantlay and Stepanenko, "Next-Generation SpeedTree Rendering", GPU Gems 3, 2007))
      if (cardTwigs > 0 && st.tier >= 4 && ((nth++ * 0.618034) % 1) < cardTwigs) continue;
    }
    const L = LEVEL[Math.min(4, st.tier)];
    const radial = sidesAt(st, detail);
    let rings: Ring[], fillet = 0;
    const [nc, mc] = collarRings(st, radial, tolPx, detail);
    if (st.form) rings = trunkRings(st, detail, detail >= 0.75 ? wrinkled(st, stems) : []);
    else {
      // (rings along: fewer at lower detail, down to a fifth of them)
      // (below LOD_SIDES, where only trunk and limbs are left, the tolerance grows faster still)
      const low = detail < LOD_SIDES, ringShare = detail >= 0.5 ? 0.35 + 0.65 * detail : lerp(low ? 0.01 : 0.03, 0.675, detail / 0.5);
      // (a stem whose joint takes fillet rings spends that many fewer along its length: the straight runs pay for them)
      // (and as many as the stem's ring budget at this detail can spare, keeping two for its length: so a lower detail
      // keeps its share of the triangles, a scaffold limb its fillet down to about detail 0.3)
      const most = Math.round(L.maxRings * ringShare);
      fillet = Math.min(nc || filletRings(st, radial, tolPx), Math.max(0, most - 2));
      // (a stem with a collar pays for it here: its centre line followed a little more loosely, 1.6 pixels, 2.6 on side branches)
      const keep = simplify(st, Math.max(1, most - fillet), ((st.tier < 2 ? 1 : 2) + (nc ? 0.6 : 0)) * tolPx / (low ? ringShare * ringShare : ringShare));
      // (a twig gets two segments at most: one bend, even where it hangs, is all its thinness can show)
      // (unless, in a crown in blossom, that one bend would leave the twig's middle more than 3 pixels off its line, as
      // on a weeping cherry's twig hanging in a curve: its flowers follow the true line, and would hang off the bark)
      if (st.tier === 3 && inBloom) {
        const m = keep.length > 2 ? keep[Math.floor(keep.length / 2)] : keep[1], A = st.pos[0], M = st.pos[m], Z = st.pos[st.pos.length - 1];
        const off = (p: V, a: V, z: V) => { const ab = sub(z, a), f = clamp(dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-12), 0, 1); return len(add(sub(p, a), ab, -f)); };
        if (st.pos.every((p, i) => off(p, i <= m ? A : M, i <= m ? M : Z) < 3 * tolPx)) { if (keep.length > 3) keep.splice(1, keep.length - 2, m); }
        else keep.splice(0, keep.length, ...st.pos.map((_, i) => i));
      } else if (st.tier === 3 && keep.length > 3) keep.splice(1, keep.length - 2, keep[Math.floor(keep.length / 2)]);
      // (a sub-twig or twiglet: one straight segment)
      if (st.tier >= 4) keep.splice(1, keep.length - 2);
      rings = nodeRings(st, keep);
    }
    // (in a leafy crown the stems' fine ends are kept at least half a museum pixel across: thinner, they break up into
    // dotted lines when rasterised, and the leaf sprays they carry seem to hang from nothing)
    const cs = crossSection(st, stems, radial, detail), thin = leafy && !st.form ? 0.25 * tolPx : 0;
    let radius = thin ? (th: number, g: Ring) => Math.max(cs(th, g), thin) : cs, blend: ((p: V, g: Ring, n: V) => V) | undefined;
    const sk = nc ? collar(st, rings, radius, radial, nc, mc, detail, drawn.get(st.joint!.parent)) : undefined;
    if (sk) rings = sk.rings;
    else if (st.joint && !st.form) ({ rings, radius, blend } = jointRings(st, rings, radius, detail, thin, radial, fillet));
    const me: Drawn = { radius, turn: sk?.turn ?? 0 };
    drawn.set(st, me);
    if (st.form) st.drawn = me;
    const P: V[][] = rings.map((g) => {
      const bin = cross(g.t, g.r), row: V[] = [];
      for (let j = 0; j < radial; j++) {
        const ang = (j / radial) * Math.PI * 2;
        row.push(add(g.c, add(scale(g.r, Math.cos(ang)), bin, Math.sin(ang)), radius(ang, g)));
      }
      return row;
    });
    // (a trunk on the ground ends at the floor, each column of the ring grid cut where it crosses it: the stage's floor
    // is see-through, so anything under it would show as a dark lip round the foot)
    const onGround = !!st.form && st.pos[0][1] < 0.05;
    if (onGround) for (const p of P[0]) p[1] = Math.max(0, p[1]);
    const t0 = b.triangleCount, s0 = b.vertexCount;
    // (the collar's skirt first, so v runs on from it into the limb: one stem to the bark shader)
    // (each row closes with a vertex at u = 1 on its seam: the end of a ring to the bark shader, whose u runs on past it)
    // (and each skirt vertex the parent's own bark coordinates there, with how much of the parent's bark it wears: all
    // at the skirt's edge on the parent, none at its last row, so the bark shader cross-fades from the one to the
    // other over the collar; u kept within half a turn of the collar's first point, so no triangle spans the
    // parent's u = 0/1 seam)
    const dpar = sk ? drawn.get(st.joint!.parent) : undefined, nk = sk ? sk.P.length : 0, pu0 = dpar && sk ? parentBark(st, dpar, sk.P[0][0]) : null;
    // (a tree's collar flags its parent figure with a half, so the bark shader's attributes give the limb its parent's
    // bark scale at the joint (barkAttributes in @foliage/three); a bush's keeps its earlier joints)
    const half = sk && !st.bushy ? 0.5 : 0;
    // (T-876, on a tree: the parent's coordinates read at each column's start on the parent and carried out along the
    // column by its true length, see parentStep; v by each vertex's own distance along its column, see collar)
    const walk = sk?.Vq && pu0 && nk >= 2 ? sk.P[0].map((S, q) => ({ at: parentBark(st, dpar!, S), d: parentStep(st, S, sk.C[q]) })) : null;
    if (sk) sk.P.forEach((ring, k) => {
      for (let q = 0; q <= sk.M + 1; q++) {
        const i = q % sk.M, p = ring[q > sk.M ? 0 : i], nn = sk.N[k][q > sk.M ? 0 : i], u = q > sk.M ? 1 : sk.U[k][q];
        const id = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], q && q <= sk.M && u === 1 ? u + 1e-5 : u, sk.Vq ? sk.Vq[k][i] : sk.V[k], 0, bendAt(st, 0), st.phase, 0);
        b.setOcclusion(id, sk.O[k][q > sk.M ? 0 : i]);
        const w = walk?.[i], pb = walk ? (w!.at ? [w!.at[0] + sk.D[k][i] * w!.d[0], w!.at[1] + sk.D[k][i] * w!.d[1]] : null) : pu0 && nk >= 2 ? parentBark(st, dpar!, p) : null;
        if (pb) b.setJoint(id, pb[0] - Math.round(pb[0] - pu0![0]), pb[1], 1 - sk.V[k] / sk.V[nk - 1], dpar!.start! + 1 + half);
      }
    });
    const start = b.vertexCount, row = radial + 1, nr = rings.length;
    // (v counts metres along from the lowest ring, the roots' below the ground included, so it is never negative)
    const vOff = sk ? sk.V[sk.V.length - 1] - rings[0].arc : Math.max(0, -rings[0].arc);
    // (on a flared trunk, v counts the surface's own length, ring to ring averaged round, so the bark keeps its
    // density down buttress roots that run out nearly level instead of stretching along them)
    const vAt = rings.map((g) => g.arc + vOff);
    if (st.flare > 0) for (let k = 1, acc = vAt[0]; k < nr; k++) {
      let d = 0;
      for (let j = 0; j < radial; j++) d += Math.hypot(P[k][j][0] - P[k - 1][j][0], P[k][j][1] - P[k - 1][j][1], P[k][j][2] - P[k - 1][j][2]);
      vAt[k] = acc += d / radial;
    }
    // A twig of one segment (a few millimetres at its foot, about one at its tip) is a three-sided spike: its foot
    // ring and a point at its tip, 3 triangles where a tube takes 6, so a crown keeps every twig at half the cost.
    // (structure.flatTwigs, in a leafy crown: one flat triangle instead, as wide as the spike's foot, turned about the
    // twig to face out of the crown, where it is seen from; a third of the spike's cost, so a ramified crown can build
    // nearly every twig its cards hang from)
    if (st.tier >= 3 && nr === 2 && flat) {
      const f0 = rings[0], g = rings[1], out = sub(f0.c, crown.c), a = norm(cross(g.t, out), f0.r), n = norm(cross(a, g.t), f0.r), w = radius(0, f0);
      const ids = [-1, 1].map((k) => { const p = add(f0.c, a, k * w); return b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], 0.5 + 0.5 * k, vAt[0], 0, bendAt(st, f0.s), st.phase, 0); });
      b.triangleFacing(ids[0], ids[1], b.vertex(g.c[0], g.c[1], g.c[2], n[0], n[1], n[2], 0.5, vAt[1], 0, bendAt(st, g.s), st.phase, 0), n);
      if (tally) (tally[st.level] ??= [0, 0, 0, 0, 0])[0] += 1, tally[st.level][1]++, tally[st.level][2] += 1, tally[st.level][3] += 1;
      continue;
    }
    if (st.tier >= 3 && nr === 2) {
      const g = rings[1], e = b.vertex(g.c[0], g.c[1], g.c[2], g.t[0], g.t[1], g.t[2], 0.5, vAt[1], 0, bendAt(st, g.s), st.phase, 0), f0 = rings[0];
      for (let j = 0; j <= radial; j++) {
        const p = P[0][j % radial], n = norm(add(p, f0.c, -1));
        b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], j / radial, vAt[0], 0, bendAt(st, f0.s), st.phase, 0);
      }
      for (let j = 0; j < radial; j++) b.triangle(e + 1 + j, e + 2 + j, e);
      if (tally) (tally[st.level] ??= [0, 0, 0, 0, 0])[0] += b.triangleCount - t0, tally[st.level][1]++, tally[st.level][2] += radial, tally[st.level][3] += 1;
      continue;
    }
    // (round a trunk, u by distance along each ring, so the bark keeps one density over root lobes and valleys alike)
    const uA = st.form ? P.map((R) => { const a = [0]; for (let j = 1; j <= radial; j++) a.push(a[j - 1] + len(sub(R[j % radial], R[j - 1]))); return a.map((x) => x / a[radial]); }) : undefined;
    // (kept for its children's collars: where its bark coordinates lie, see parentBark)
    me.uv = { s: rings.map((g) => g.s), u: uA, v: vAt, n: radial };
    // (a root net's trunk: its lobes' angles, where the heavy roots leave, for the pockets between them; see below)
    const lob = st.form?.net ? rootLobes(st) : undefined, la = lob ? lob.lobes.map((l) => ((l[0] % 6.2832) + 6.2832) % 6.2832).sort((x, y) => x - y) : [];
    const NG: V[][] = rings.map(() => []);
    rings.forEach((g, k) => {
      const bend = bendAt(st, g.s);
      const prev = P[Math.max(0, k - 1)], next = P[Math.min(nr - 1, k + 1)];
      for (let j = 0; j <= radial; j++) {
        const jj = j % radial, p = P[k][jj];
        const round = add(P[k][(jj + 1) % radial], P[k][(jj + radial - 1) % radial], -1);
        const along = nr > 1 ? add(next[jj], prev[jj], -1) : g.t;
        let n = norm(cross(round, along), add(p, g.c, -1));
        if (blend) n = blend(p, g, n);
        if (j < radial) NG[k].push(n);
        const id = b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], uA ? uA[k][j] : j / radial, vAt[k], 0, bend, st.phase, 0);
        // (the foot darkened where it meets the soil)
        // (lightly: a hard dark hem reads as a plate round the foot)
        if (onGround && p[1] < 0.5 * g.rad) b.setOcclusion(id, 0.9 + 0.1 * smooth(0, 0.5 * g.rad, p[1]));
        // (a root net's pockets: dark hollows low on the bole between two roots that part from it, deepest midway
        // between them and at the ground, more where the two are close: the light the neighbouring roots take, an
        // accessibility term (Miller, "Efficient algorithms for local and global accessibility shading", 1994))
        if (lob && la.length > 1 && p[1] < lob.rb) {
          treeHook('netPocket')(b, id, lob, la, j, radial, p, onGround, g);
        }
        // (a fluted foot's grooves dark: how far the surface lies in from the mean of its neighbours two sides away
        // either way, a cavity term, Miller's "accessibility" shading in its simplest form ("Efficient algorithms for
        // local and global accessibility shading", SIGGRAPH 1994))
        if (st.form?.foot) {
          const ax = (q: V) => Math.hypot(q[0] - g.c[0], q[2] - g.c[2]), m = 0.5 * (ax(P[k][(jj + 2) % radial]) + ax(P[k][(jj + radial - 2) % radial])), o = (onGround && p[1] < 0.5 * g.rad ? 0.9 + 0.1 * smooth(0, 0.5 * g.rad, p[1]) : 1);
          b.setOcclusion(id, o * clamp(1 - (3.5 * (m - ax(p))) / Math.max(g.rad, 1e-3), 0.45, 1));
          // (its lowest bark marked as root for the shader's soil at the ground, see bark.ts)
          // (u 1: a fluted foot's, which the shader takes down to the floor's dark over its last 15 cm)
          if (p[1] < 0.3) b.setJoint(id, 1, 0, 0, -1);
        }
      }
    });
    me.P = P; me.N = NG; me.start = start;
    // (on a trunk or leader only: a limb's few, long facets would smear the band into a dark disc)
    if (sk && st.joint!.parent.level === 0) { const dp = drawn.get(st.joint!.parent); if (dp?.P) jointBand(b, dp, sk.P[0], sk.band, sk.r0); }
    for (let k = 0; k < nr - 1; k++) {
      for (let j = 0; j < radial; j++) {
        const a = start + k * row + j, c = a + row;
        b.triangle(a, a + 1, c);
        b.triangle(a + 1, c + 1, c);
      }
    }
    if (sk) {
      // (skirt bands, then its last ring stitched to the limb's first: m skirt vertices to each side of it)
      const M = sk.M, m = M / radial, R = M + 2;
      for (let k = 0; k + 1 < sk.P.length; k++) for (let q = 0; q < M; q++) { const a = s0 + k * R + q, c = a + R; b.triangle(a, a + 1, c); b.triangle(a + 1, c + 1, c); }
      // (and one triangle of no area to each row, so its seam-end vertex belongs to the mesh for every exporter)
      for (let k = 0; k < sk.P.length; k++) b.triangle(s0 + k * R, s0 + k * R + M, s0 + k * R + M + 1);
      const z = s0 + (sk.P.length - 1) * R, dp = drawn.get(st.joint!.parent);
      if (!st.bushy && dp?.P && dp.start !== undefined) edges.push({ s0, sk, dp });
      for (let j = 0; j < radial; j++) {
        for (let i = 0; i < m; i++) b.triangle(z + j * m + i, z + j * m + i + 1, start + j + (i < m / 2 ? 0 : 1));
        b.triangle(z + j * m + Math.ceil(m / 2), start + j + 1, start + j);
      }
    }
    // Thorns (bush.thorns, per metre): prickles, outgrowths of the bark (a bramble's, a rose's) or a gorse's spines,
    // each a slim three-sided spindle half sunk in the bark, leaning back toward the stem's base; fewer below full detail and none below LOD_TWIGS,
    // where they are too small to see.
    const nT = thorns && st.tier < 4 && detail >= LOD_TWIGS ? Math.round(thorns * st.length * detail) : 0, tR = st.rng.fork('thorn');
    for (let k = 0; k < nT; k++) {
      const s = tR.range(0.04, 0.97), f = sample(st, s), a = tR.range(0, 7), o = add(scale(f.r, Math.cos(a)), cross(f.t, f.r), Math.sin(a)), w = f.rad * 0.5 + 6e-4;
      blob(b, add(f.p, o, f.rad), norm(add(o, f.t, -0.5)), w, 1.6 + 1.5 * f.rad / w, 3, 2, [0, bendAt(st, s), st.phase, 0], 0, 1);
    }
    // The closed tip: a cone to a point just past the last ring. (Twigs, and below detail 0.5 every branch, are left
    // open: a few millimetres across, no one sees into them.)
    // (T-878: and a limb's or a side branch's whose tip is under a museum pixel across: its end a dot inside the crown that
    // no view frames end on)
    const open = st.tier >= 3 || (detail < 0.5 && st.level > 0) || (st.level > 0 && !st.form && !st.bushy && (1400 * st.rad[st.rad.length - 1]) / top < 1);
    // (T-878: the height a tip's cone point would reach, where the tip is now left open or closed flat: the wind's height
    // figure is scaled to the highest point (see growTree), and stays as it was)
    if (st.tier < 3 && !(detail < 0.5 && st.level > 0) && !st.form && !st.bushy) b.tipTop = Math.max(b.tipTop ?? 0, Math.fround(st.pos[st.pos.length - 1][1] + st.tan[st.pos.length - 1][1] * (st.rad[st.rad.length - 1] * 1.5)));
    if (tally) (tally[st.level] ??= [0, 0, 0, 0, 0])[0] += b.triangleCount - t0, tally[st.level][1]++, tally[st.level][2] += sk ? sk.M : radial, tally[st.level][3] += nr - 1, tally[st.level][4] += open ? radial : 0;
    if (open) continue;
    const last = st.pos.length - 1, tipRing = start + (nr - 1) * row, tc = st.pos[last], tt = st.tan[last], tr = st.rad[last];
    // A broken end (st.end): wood fails in bending in bundles of fibres pulled apart along the grain, so the break is a
    // ring of splinters at uneven heights, longest on the hinge side, the last fibres to give (Mattheck and Kubler,
    // "Wood: The Internal Optimization of Trees", 1995): each ring vertex has a splinter point a little in from the
    // rim, the points' ring dropping to a dark pit in the middle. (The hinge at the ring's first vertex, whose draws come first, so every level of
    // detail keeps the tallest splinter.) A stub's are shorter: blunter, weathered. 3 triangles a side.
    if (st.end) {
      const r = st.rng.fork('break'), g = rings[nr - 1], bin = cross(g.t, g.r), k = st.end < 2 ? 1 : 0.4, hs: number[] = [];
      for (let j = 0; j < radial; j++) hs.push(k * tr * (2 * Math.max(0, Math.cos((j / radial) * 6.283)) ** 3 * r.range(0.5, 1.2) + (r.float() < 0.15 ? r.range(1, 2.5) : r.range(0.1, 0.6))));
      const ap = b.vertexCount;
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * 6.283, o = add(scale(g.r, Math.cos(a)), bin, Math.sin(a)), h = hs[j % radial], p = add(add(g.c, o, 0.8 * radius(a, g)), g.t, h), n = norm(add(o, g.t, 0.5));
        b.vertex(p[0], p[1], p[2], n[0], n[1], n[2], j / radial, vAt[nr - 1] + h, 0, bendAt(st, g.s), st.phase, 0);
      }
      const p = add(g.c, g.t, -0.3 * tr), pit = b.vertex(p[0], p[1], p[2], g.t[0], g.t[1], g.t[2], 0.5, vAt[nr - 1], 0, bendAt(st, g.s), st.phase, 0);
      b.setOcclusion(pit, 0.3);
      for (let j = 0; j < radial; j++) { const a = tipRing + j, c = ap + j; b.triangle(a, a + 1, c); b.triangle(a + 1, c + 1, c); b.triangle(c, c + 1, pit); }
      continue;
    }
    // (T-878: a limb's or a side branch's tip, a few millimetres and at most a few museum pixels across, closed by a flat
    // fan of its last ring, radial - 2 triangles, not a cone of radial: seen end on it is the same disc, from the side the
    // cone's 1.5 radii were a pixel or two; a leader's, which can stand clear at the top of the crown, keeps its cone)
    if (!st.form && !st.bushy) { for (let j = 1; j + 1 < radial; j++) b.triangle(tipRing, tipRing + j, tipRing + j + 1); continue; }
    const apex = add(tc, tt, tr * 1.5);
    const ai = b.vertex(apex[0], apex[1], apex[2], tt[0], tt[1], tt[2], 0.5, vAt[nr - 1] + tr, 0, bendAt(st, 1), st.phase, 0);
    for (let j = 0; j < radial; j++) b.triangle(tipRing + j, tipRing + j + 1, ai);
  }
  b.collarEdges = edges;
  return b;
}

/** Leaves: cards set along the outermost stems by phyllotaxis, facing out of the crown and up to the light. */
function leafMesh(stems: Stem[], fo: Foliage, detail: number, crown: { c: V; rh: number; rv: number }, bushy: boolean, season: number, thin = 1, env?: ReturnType<typeof envelopeFits>, shear = 0): MeshBuilder {
  const b = new MeshBuilder(4096, 4096, { tint: true });
  if (fo.leavesPerBranch <= 0) return b;
  const deepest = deepestOf(stems);
  const arr = leafArrangement(fo);
  // (fewer leaves at lower detail, each larger by the square root, so the crown keeps its cover; low down, one leaf
  // a node and flat, no fold)
  const needles = isNeedle(fo.leafShape);
  const flatten = !needles && fo.fold > 0 && detail < LOD_FLAT;
  // (never grown past a tenth of the crown's size: on a small crown, as a sapling's, that would stick out of it)
  // (the lowest levels, below LOD_SIDES, are single leaves only; a crown built mostly of cluster cards at full detail
  // (cluster 0.85 and up: a dense crown of small leaves)
  // spent fewer triangles a leaf there, 4 per card of `holds` leaves, so those levels keep that much fewer leaves,
  // each grown to keep the cover: the share of triangles kept follows the full tree's, not its leaf count; a folded
  // leaf's share is already doubled for flattening, so it is set against the folded leaf's 4)
  const c0 = fo.cluster ?? 0, held = clusterHolds(fo.leafShape, Math.max(1, Math.round(fo.clusterSize ?? 7)));
  const dense = c0 >= 0.85, packed = detail < LOD_SIDES && dense ? Math.min(1, ((1 - c0) * (needles || fo.fold <= 0 ? 2 : 4) + (c0 * 4) / held) / (flatten ? 4 : 2)) : 1;
  // (a dense crown built all of cards gains nothing from flattening, a card being 4 triangles either way, so its
  // share is not doubled for it)
  const cardsOnly = dense && clusterAt(c0, detail) >= 1;
  const share = Math.min(1, leafTrianglesAt(detail) * (flatten && !cardsOnly ? 2 : 1)) * thin * packed;
  // (and, where the cluster packing thins them, not past a fifth of the crown's narrower radius: a column's leaves
  // would otherwise widen it)
  const most = packed < 1 ? 0.2 * Math.min(crown.rh, crown.rv) : 0.1 * (crown.rh + crown.rv);
  const grown = share >= 1 ? 1 : Math.max(1, Math.min(1 / Math.sqrt(share), most / fo.leafSize)), size = fo.leafSize * grown;
  const perNode = detail < LOD_FLAT ? 1 : arr.perNode;
  // (a grown card is pulled back along its blade by half its growth, so it covers the place the small leaf did and
  // the crown's outline grows only a little)
  const back = (sz: number) => (grown === 1 ? 0 : (sz - sz / grown) / 2);
  const twigs = stems.filter((s) => s.level === deepest && !s.fine);
  const meanLen = twigs.reduce((a, s) => a + s.length, 0) / Math.max(1, twigs.length);
  const G = LEAF_SINGLE_GRID, cell = 1 / LEAF_ATLAS_GRID;
  const fold = needles || flatten ? 0 : fo.fold * 50 * RAD;
  // Leaf clusters: the share asked for at full detail, rising to all of them by LOD_TWIGS (the middle levels of
  // detail are built of clusters); each card stands for about `clusterSize` of the leaves placed below.
  const clusterShare = clusterAt(fo.cluster ?? 0, detail), perCluster = Math.max(1, Math.round(fo.clusterSize ?? 7));
  const lambda = clusterLeafLength(fo.leafShape, perCluster), holds = clusterHolds(fo.leafShape, perCluster);
  const outward = (p: V): V => norm([(p[0] - crown.c[0]) / (crown.rh * crown.rh), (p[1] - crown.c[1]) / (crown.rv * crown.rv), (p[2] - crown.c[2]) / (crown.rh * crown.rh)]);
  // (how deep a point sits in the crown ellipsoid: 0 at its middle, 1 on its shell)
  const depth = (p: V) => Math.hypot((p[0] - crown.c[0]) / crown.rh, (p[1] - crown.c[1]) / crown.rv, (p[2] - crown.c[2]) / crown.rh);
  // (a leaf's season: on the crown's shell and its sunlit top it opens and turns first)
  const mode = fo.evergreen ? 1 : 0;
  const seasonOf = (tint: number, p: V) => leafSeason(season, mode, tint, clamp(0.75 * depth(p) + 0.25 * (p[1] - crown.c[1]) / crown.rv, 0, 1));
  // Foliage normals: each vertex's normal is bent from the card's own toward "out of the crown here", a common trick
  // for leaf cards (Normal spread) that lights the crown as one soft, round mass instead of thousands of flat facets;
  // kept on the card's own side, so a card is never lit as if from behind.
  const vnorm = (face: V, p: V): V => {
    const m = norm(lerpV(face, outward(p), fo.normalSpread), face), f = dot(m, face);
    return f >= 0.25 ? m : norm(add(m, face, 0.25 - f), face);
  };
  const sv = fo.sizeVary ?? 0.2, angle = (fo.leafAngle ?? 0) * RAD;
  // (a sheared box's or hedge's envelope, against which cards are kept inside its outline; see emit and the shell)
  const crisp = shear > 0 && env?.c?.[4] ? env.q : undefined;
  let shelling = false;
  // Near-field needle shoots (foliage.needleShoots): on a needle tree seen close, flat needle cards fuse into soft
  // fronds, so the outer part of the crown's outermost shoots, those whose tips face out of the crown, is built as
  // real needles, one thin triangle each, as game foliage builds its nearest level (Kharlamov, Cantlay and Stepanenko,
  // "Next-Generation SpeedTree Rendering", GPU Gems 3, 2007: geometry near, cards and billboards farther). A share of
  // them, rising with detail from 0.6 to 0.85; below it the cards return. The needles' forms after Farjon, "A Handbook
  // of the World's Conifers" (2010): spruce set all round the shoot, brushed forward and up; fir in two flat ranks;
  // pine in pairs crowded into a brush at the shoot's tip round a bud; larch and cedar in rosettes on short spurs.
  const kind = leafShapeIndex(fo.leafShape), swatch = hasNeedleShoots(fo);
  const nearK = swatch && NEAR[kind] ? (fo.needleShoots ?? 0) * smooth(0.6, 0.85, detail) : 0;
  const NL = fo.needleLength || NEAR[kind]?.[0] || 0.03;
  const near = new Map<Stem, number>();
  let perMetre = 0;
  if (nearK > 0 && deepest > 0) {
    let metres = 0;
    for (const st of twigs) {
      if (st.rng.fork('near').float() >= nearK) continue;
      const n = st.pos.length - 1, tip = st.pos[n];
      if (depth(tip) < 0.7 || dot(st.tan[n], outward(tip)) < -0.25) continue;
      const sec = Math.min(st.length * 0.75, NL * NEAR[kind][1]);
      near.set(st, 1 - sec / st.length); metres += sec;
    }
    // (needles a metre of shoot: spruce and fir one every 8 mm, a pine pair every 7 mm of its brush, a spur every
    // 2.5 needle lengths with 16 needles; fewer, evenly, if the tree would pass NEAR_MAX)
    const want = kind === 17 ? 2 / 0.007 : kind === 20 ? 16 / (2.5 * NL) : 1 / 0.008;
    perMetre = Math.min(want, NEAR_MAX * lerp(0.6, 1, smooth(0.6, 1, detail)) / Math.max(1e-6, metres));
  }
  const cardL = size * CLUSTER_SCALE / lambda;
  if (hasTufts(fo) && deepest > 0) { tuftCrown(); return b; }
  for (const st of stems) {
    if (st.fine) continue;
    // Leaves on the outermost stems from near their base, and on the outer part of the stems that carry them (more
    // of them on a bush, whose leafy shoots fill it to the middle, and on a dense crown, cluster 0.85 and up, so its
    // cards run along all of the last two orders of stems and the canopy's shell closes).
    const from = st.level === deepest ? (deepest === 0 ? Math.max(st.kidsFrom, 0.4) : arr.tuft ? 0.6 : 0.12) : st.level === deepest - 1 && st.level > 0 ? (bushy ? 0.25 : needles || dense ? 0.3 : 0.55) : -1;
    if (from < 0) continue;
    const lr = st.rng.fork('leaves');
    // (self-pruning of the foliage: twigs deep in the shaded middle of the crown carry fewer leaves, those on its
    // sunlit shell more, so the crown reads as one continuous mass with a soft, full edge)
    const light = lerp(0.4, 1.2, smooth(0.3, 0.95, depth(st.pos[st.pos.length - 1])));
    const lenShare = clamp(st.length / meanLen, 0.35, 1.6) * (st.level === deepest ? 1 : 0.6) * ((1 - from) / 0.88) * light;
    const nodes = Math.floor(fo.leavesPerBranch * share * lenShare / perNode + lr.float());
    // Cluster groups: the stem's leaves in order, split evenly into groups of about `holds` (a stem with fewer than
    // half that keeps single leaves). Each group, judged by where on the stem it will sit, becomes a cluster card with
    // probability clusterShare, less on the crown's outer shell (clusterShare raised to 1 + 2 × shell), so the crown's
    // edge keeps crisp single leaves. Its own fork of the random stream, so single leaves are placed as without it.
    // (on a dense crown, cluster 0.85 and up, built all of cards: a stem's cards are its leaves over `holds`,
    // rounded at random so the expected count is exact, and a stem left with none carries no leaves of its own
    // rather than falling back to many single leaves, so fewer triangles are kept at each lower level, never more)
    const allCards = dense && clusterShare >= 1, total = nodes * perNode;
    const groups = clusterShare > 0 ? (allCards ? Math.floor(total / holds + st.rng.fork('groups').float()) : Math.round(total / holds)) : 0;
    if (allCards && groups === 0) continue;
    const clustered: (number[] | null | false)[] = [];
    // (on a near-field needle shoot, the leaves from `cut` on are its needle geometry, and the cards whose spray would
    // reach over it are left off (false): the shoot's tip is bare needles, not cards over needles)
    const cut = near.get(st) ?? 2;
    if (groups > 0) {
      const cr = st.rng.fork('cluster');
      for (let g = 0; g < groups; g++) {
        const sg = lerp(from, 1, needles ? (g + 0.5) / groups : Math.pow((g + 0.5) / groups, 0.75));
        const shell = smooth(0.8, 1.02, depth(sample(st, Math.min(1, sg)).p));
        const keep = cr.float() < Math.pow(clusterShare, 1 + 2 * shell);
        clustered.push(cut < 2 && sg + (0.5 * cardL) / st.length > cut ? false : keep ? [] : null);
      }
    }
    const groupOf = (j: number) => (groups > 0 ? clustered[Math.min(groups - 1, Math.floor((j * groups) / total))] : null);
    let turn = lr.range(0, Math.PI * 2);
    for (let k = 0; k < nodes; k++) {
      // (crowded a little toward the tip, where a shoot's newest leaves cluster; needles evenly)
      const u = (k + 0.5 + lr.range(-0.25, 0.25)) / nodes;
      const s = lerp(from, 1, needles ? u : Math.pow(u, arr.tuft ? 0.45 : 0.75));
      turn += arr.div * RAD + lr.range(-0.12, 0.12);
      // (sampled only when a leaf here is drawn as a card of its own: on a crown of cluster cards most are not)
      let at0: ReturnType<typeof sample> | null = null;
      for (let w = 0; w < perNode; w++) {
        const group = groupOf(k * perNode + w);
        if (group === false || (cut < 2 && s > cut)) { lr.range(-1, 1); lr.range(-1, 1); lr.range(-1, 1); lr.range(1 - sv, 1 + sv); lr.int(0, G - 1); lr.int(0, G - 1); lr.float(); continue; }
        if (group) {
          // (a leaf of a cluster group is drawn by its group's card instead, after this stem's leaves; it draws the
          // same numbers from the stream as a single leaf would, so the single leaves round it stay where they were)
          lr.range(-1, 1); lr.range(-1, 1); lr.range(-1, 1); lr.range(1 - sv, 1 + sv); lr.int(0, G - 1); lr.int(0, G - 1); lr.float();
          group.push(Math.min(1, s));
          continue;
        }
        const at = at0 ?? (at0 = sample(st, Math.min(1, s)));
        const phi = turn + (w * Math.PI * 2) / perNode;
        const radial = norm(add(scale(at.r, Math.cos(phi)), cross(at.t, at.r), Math.sin(phi)));
        const o = outward(at.p);
        const jitter: V = [lr.range(-1, 1), lr.range(-1, 1), lr.range(-1, 1)];
        const sz0 = size * lr.range(1 - sv, 1 + sv);
        const cellX = lr.int(0, G - 1), cellY = lr.int(0, G - 1), tint0 = lr.float();
        const u0 = cellX * cell, v0 = cellY * cell, um = u0 + cell / 2;
        const [grownK, tint] = seasonOf(tint0, at.p);
        if (!grownK) continue;
        const sz = sz0 * grownK, bend = bendAt(st, Math.min(1, s)), half = sz / 2;
        const put = (p: V, nn: V, u: number, v: number, S: V) => {
          const flutter = Math.min(1, len(add(p, S, -1)) / sz);
          const i = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], u, v, 0, bend, st.phase, flutter);
          b.setTint(i, tint);
          return i;
        };
        // (a flat card from S to T, hw either side, its u from uL to uR)
        const quad = (S: V, T: V, across: V, hw: number, n: V, uL: number, uR: number) => {
          const LB = add(S, across, -hw), RB = add(S, across, hw), LT = add(T, across, -hw), RT = add(T, across, hw);
          const iLB = put(LB, vnorm(n, LB), uL, v0, S), iRB = put(RB, vnorm(n, RB), uR, v0, S);
          const iLT = put(LT, vnorm(n, LT), uL, v0 + cell, S), iRT = put(RT, vnorm(n, RT), uR, v0 + cell, S);
          b.triangleFacing(iLB, iRB, iRT, n); b.triangleFacing(iLB, iRT, iLT, n);
        };
        if (needles) {
          // A needle: a narrow card standing out from the twig and forward along it (a bottle brush), lifted a little
          // toward the light. Its u covers only the painted needle's own width, so the whole card is needle.
          const blade = norm(add(add(add(scale(radial, 0.75), at.t, 0.65), UP, arr.up * 0.35 - arr.droop * 0.35), jitter, fo.leafScatter * 0.3));
          const want = norm(add(add(UP, o, 0.6), jitter, fo.leafScatter * 0.4));
          let n = norm(add(want, blade, -dot(want, blade)), perpendicular(blade));
          if (dot(n, UP) < -0.2) n = scale(n, -1);
          const across = norm(cross(blade, n));
          const S = add(add(at.p, radial, at.rad * 0.5), blade, -back(sz)), T = add(S, blade, sz), hw = sz * 0.2 * fo.leafAspect;
          if (Math.min(S[1], T[1]) - hw < 0.005) continue;
          // (the painted needle's half width in the cell: 0.5 × aspect × 0.12 of the blade's 0.89 of the cell; a
          // little inside it, so the card's edges stay opaque)
          const du = cell * 0.5 * fo.leafAspect * 0.12 * 0.89 * 0.8;
          const v0n = b.vertexCount;
          quad(S, T, across, hw, n, um - du, um + du);
          // (where in its tier the needle sits, after Reeves and Blau, "Approximate and probabilistic algorithms for
          // shading and rendering structured particle systems", SIGGRAPH 1985, who shaded each particle of a tree by
          // its depth into the tree toward the light: a needle under its shoot lies in the shade of the spray above
          // it, one on top is open to the sky, so each whorl reads as a lit layer over a dark underside. Kept in the
          // occlusion, which shadeOcclusion multiplies by the crown depth)
          const tier = 0.5 + 0.5 * clamp(radial[1] * 0.85 + blade[1] * 0.45, -1, 1);
          for (let i = v0n; i < b.vertexCount; i++) b.setOcclusion(i, 0.55 + 0.45 * smooth(0.05, 0.75, tier));
          continue;
        }
        // Petiole and blade: out from the twig and forward along it, pushed out of the crown and up to the light,
        // scattered, then the blade dips a little under its own weight.
        const stalk = angle ? norm(add(add(scale(radial, Math.sin(angle)), at.t, Math.cos(angle)), o, 0.4)) : norm(add(add(scale(radial, 0.8), at.t, 0.6), o, 0.4));
        let blade = norm(add(add(add(stalk, o, 0.35), UP, arr.up * 0.5 - arr.droop * 0.7), jitter, fo.leafScatter * 0.45));
        if (Math.abs(blade[1]) > 0.97) blade = norm(add(blade, radial, 0.4));
        const want = norm(add(add(scale(UP, 0.4 + arr.up), o, 0.8), jitter, fo.leafScatter * 0.6));
        let n = norm(add(want, blade, -dot(want, blade)), perpendicular(blade));
        if (dot(n, UP) < -0.2) n = scale(n, -1);
        const across = norm(cross(blade, n));
        const S = grown === 1 ? add(add(at.p, radial, at.rad), stalk, fo.petiole * sz) : add(add(add(at.p, radial, at.rad), stalk, fo.petiole * sz / grown), blade, -back(sz));
        const T = add(S, blade, sz);
        // (a leaf that would reach into the ground, on a low or hanging twig, is left off)
        if (Math.min(S[1], T[1]) - half < 0.005) continue;
        // (each half of the blade lifted by the fold about the midrib: a shallow V opening to the leaf's face)
        const leftV = add(scale(across, -half * Math.cos(fold)), n, half * Math.sin(fold));
        const rightV = add(scale(across, half * Math.cos(fold)), n, half * Math.sin(fold));
        if (fold > 0) {
          const nl = norm(cross(leftV, blade)), nr = norm(cross(blade, rightV));
          const fl: V = dot(nl, n) < 0 ? scale(nl, -1) : nl, fr: V = dot(nr, n) < 0 ? scale(nr, -1) : nr;
          const mid = norm(add(fl, fr));
          const iS = put(S, vnorm(mid, S), um, v0, S), iT = put(T, vnorm(mid, T), um, v0 + cell, S);
          const LB = add(S, leftV), LT = add(T, leftV), RB = add(S, rightV), RT = add(T, rightV);
          const iLB = put(LB, vnorm(fl, LB), u0, v0, S), iLT = put(LT, vnorm(fl, LT), u0, v0 + cell, S);
          const iRB = put(RB, vnorm(fr, RB), u0 + cell, v0, S), iRT = put(RT, vnorm(fr, RT), u0 + cell, v0 + cell, S);
          b.triangleFacing(iS, iLB, iLT, fl); b.triangleFacing(iS, iLT, iT, fl);
          b.triangleFacing(iS, iT, iRT, fr); b.triangleFacing(iS, iRT, iRB, fr);
        } else {
          quad(S, T, across, half, n, u0, u0 + cell);
        }
      }
    }
    clustered.forEach((ss, g) => { if (ss && ss.length) clusterCard(ss, st.rng.fork(`cluster${g}`), st); });
    if (cut < 2) nearShoot(st, cut, st.rng.fork('needles'));
  }
  // A clipped shape's shell (bush.shear): cluster cards laid on the envelope's surface, facing out, overlapping, each
  // tilted a little, so a sheared hedge or ball reads as one crisp, closed mass. Points uniform over the surface by
  // rejection: a ray from a centre inside (convex, so it meets the surface once, found by bisection) at a uniform
  // direction lands with density proportional to 1 / w, w = t² / cos (the solid angle's area element), so keeping it
  // with probability w / max w leaves them uniform; the mean of w over directions, times 4π, is the area (the cards
  // needed). A hedge's centre runs along its length. Wind as a twig tip's; fewer and larger cards at lower detail.
  const q = env?.q;
  if (q && shear > 0) {
    const r = stems[0].rng.fork('skin'), [ax, cy, R] = env!.c!, sh = Math.max(0.02, leafTrianglesAt(detail));
    const L0 = fo.leafSize * 2 / lambda, L = L0 * Math.min(1.6, 1 / Math.sqrt(sh));
    const near = (p: V) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const o of grid!.get(key(p, i, j, k)) ?? []) if (len(add(o, p, -1)) < gap) return true; return false; };
    const pick = () => {
      const z = r.range(-1, 1), a = r.range(0, 7), k = Math.sqrt(1 - z * z), u: V = [k * Math.cos(a), z, k * Math.sin(a)], C: V = [r.range(-ax, ax), cy, 0];
      let lo = 0, hi = 2 * R;
      for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2, x = add(C, u, m); if (x[1] < 0 || q(x) > 1) hi = m; else lo = m; }
      const p = add(C, u, lo), e = 1e-3 * R, g = (i: number) => { const d: V = [0, 0, 0]; d[i] = e; return q(add(p, d)) - q(add(p, d, -1)); };
      const n = norm([g(0), g(1), g(2)], u);
      return { p, n, w: (lo * lo) / Math.max(0.15, dot(n, u)) };
    };
    let area = 0, top = 0, grid: Map<number, V[]> | undefined;
    for (let i = 0; i < 128; i++) { const w = pick().w; area += w; top = Math.max(top, w); }
    const N = Math.round((shear * 60 * Math.PI * area * sh) / 128 / (L0 * L0));
    // (spread evenly, not at random: a card whose centre falls within 0.6 of the mean spacing of one already laid is
    // drawn again, dart throwing after Cook, "Stochastic Sampling in Computer Graphics", 1986, with a hash grid; random
    // centres clump and leave holes a card wide, through which the dark inside shows)
    const gap = 0.4 * Math.sqrt((4 * Math.PI * area) / 128 / Math.max(1, N)), key = (p: V, i = 0, j = 0, k = 0) => ((Math.floor(p[0] / gap) + i) * 4096 + Math.floor(p[1] / gap) + j) * 4096 + Math.floor(p[2] / gap) + k;
    grid = new Map();
    shelling = true;
    for (let k = 0, made = 0; made < N && k < 40 * N; k++) {
      const pk = pick();
      if (r.float() * top > pk.w || near(pk.p)) continue;
      const { p, n } = pk;
      made++;
      const g = grid.get(key(p)) ?? [];
      g.push(p); grid.set(key(p), g);
      // (a box, hedge or cone stands on its foot: there the shell turns its downward-facing cards out level and sets
      // them upright on the ground, so the foliage meets the ground all round in a crisp edge, no hanging fringe; a
      // ball keeps its round underside down to where it meets the ground)
      const foot = env!.c![3] === 1 && p[1] < 0.3 * cy && n[1] > -0.9;
      // (a box or hedge counts only the cards it lays, so its faces get their full share, not less the floor's)
      // (and its top, the sunlit face seen from above and the one clipped most often, twice as many)
      if ((n[1] < (foot ? -2 : env!.c![3] ? -0.4 : -0.9)) || (p[1] < 0.03 && !foot)) { if (crisp) made--; continue; }
      if (crisp && n[1] > 0.7) made -= 0.5;
      const nn = norm(add(foot && n[1] < 0 ? norm([n[0], 0, n[2]]) : n, [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)], crisp ? 0.12 : 0.22));
      let dir = Math.abs(nn[1]) > 0.95 ? perpendicular(nn) : norm(add(UP, nn, -nn[1]));
      const low = foot || p[1] < L;
      dir = norm(rotate(dir, nn, r.range(-1.2, 1.2) * (low ? 0.4 : 1)));
      let S = add(add(p, dir, -0.45 * L), nn, -0.1 * L);
      // (a box's or hedge's card that would stand out past an edge is turned back across its face, so the edge is a
      // clean line)
      if (crisp && crisp(add(S, dir, L)) > 1.02) { dir = scale(dir, -1); S = add(add(p, dir, -0.45 * L), nn, -0.1 * L); }
      if (low && env!.c![3] && S[1] < 0.006) S[1] = 0.006;
      emit(S, dir, nn, L, 28 * RAD * r.range(0.8, 1.2), r, p, () => [0.7, 0.85], r.float());
    }
    // (and round a box's, hedge's or cone's foot one closed row of upright cards standing on the ground, set by
    // horizontal rays from the axis, so the base is a crisp edge, not a fringe of card ends over the dark inside)
    if (env!.c![3]) {
      const h = 0.4 * L, edge = (a: number): [V, V] => {
        const u: V = [Math.cos(a), 0, Math.sin(a)], C: V = [clamp(u[0] * 9, -ax, ax), h, 0];
        let lo = 0, hi = 2 * R;
        for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (q(add(C, u, m)) > 1) hi = m; else lo = m; }
        return [add(C, u, lo), u];
      };
      let per = 0;
      for (let i = 0; i < 64; i++) per += len(add(edge((i * Math.PI) / 32)[0], edge(((i + 1) * Math.PI) / 32)[0], -1));
      const M = Math.round(per / ((crisp ? 0.25 : 0.4) * L));
      for (let k = 0; k < M; k++) {
        const [p, u] = edge(((k + r.range(-0.3, 0.3)) * 2 * Math.PI) / M), t = r.range(-0.35, 0.35), dir = norm(rotate(UP, u, t));
        // (a box's or hedge's row hangs from above instead, its painted twig's leafy end down on the ground and its
        // bare stem hidden in the face, so the foot is a closed line of leaves, not a fringe of stems)
        if (crisp) emit(add(add(p, u, -0.1 * L), UP, 0.008 + L * Math.cos(t) - h), scale(dir, -1), u, L, 28 * RAD, r, p, () => [0.7, 0.85], r.float());
        else emit(add(add(p, u, -0.1 * L), UP, 0.008 + 0.5 * L * Math.abs(Math.sin(t)) - h), dir, u, L, 28 * RAD, r, p, () => [0.7, 0.85], r.float());
      }
    }
  }
  return b;

  /** A needle crown built of tufts (foliage.tufts; see tuftQuads for the method): along every last-order shoot (and the
   * outer part of the shoots that carry them) a row of units, each a few quads crossed about the shoot's own axis and
   * mapped onto a cluster cell, where the atlas paints one row of needles along a twig (packages/three/src/atlas.ts).
   * Spruce, fir, cedar, larch, cypress and redwood shingle them along the whole shoot; a pine sets one large brush at
   * each shoot's tip and last years' behind it. Lower details keep fewer units (the same ones, by a seeded draw made at
   * every detail), each larger (at most 1.8 times, so the outline holds), and below detail 0.5 a crossed pair. */
  function tuftCrown() {
    const T = fo.tufts!, pine = kind === 17, full = pine ? 4 : 3;
    const nq = detail >= 0.5 ? full : 2;
    // (triangles kept as leafTrianglesAt says; fewer quads a unit leave room for more units)
    const us = Math.min(1, (leafTrianglesAt(detail) * thin * full) / nq), grow = Math.min(1.8, 1 / Math.sqrt(us));
    const L0 = fo.leafSize, aspect = fo.leafAspect;
    // (a pine's shoot tip turns up toward the light; a spruce's or larch's units hang with their branchlets)
    const lift = (arr.up * 0.6 - arr.droop * 0.4) * (pine ? 1 : 0.4);
    for (const st of stems) {
      if (st.fine) continue;
      // (and, but for pines, the leading shoot at a scaffold limb's or a bush stem's end, which would otherwise stand
      // out bare past its side shoots: a cypress's column, a cedar's tier or a juniper carries foliage to every tip)
      const from = st.level === deepest ? 0.04 : st.level === deepest - 1 && st.level > 0 ? (pine ? 0.6 : bushy ? 0.25 : 0.35) : st.level < deepest - 1 && (st.level > 0 || bushy) && !pine ? 0.7 : -1;
      if (from < 0 || from >= 1) continue;
      const r = st.rng.fork('tufts'), tip = st.pos[st.pos.length - 1];
      // (fewer units deep in the shaded middle of the crown, more on its sunlit shell)
      const light = lerp(0.45, 1.15, smooth(0.3, 0.95, depth(tip)));
      const step = (L0 * (pine ? 0.75 : 0.55)) / (T * light);
      // (a pine's needles only on the last years' growth behind the tip, a few brushes long)
      const zone = pine ? Math.min(st.length * (1 - from), L0 * (0.5 + 0.9 * T)) : st.length * (1 - from);
      const n = Math.max(1, Math.floor((zone + 0.3 * L0) / step));
      for (let k = 0; k < n; k++) {
        const keep = r.float(), jitter = r.range(-0.3, 0.3), size0 = r.range(0.85, 1.12), cell = r.int(0, LEAF_CLUSTER_CELLS.length - 1), flip = r.chance(0.5), tint0 = r.float();
        const rise = r.range(0.6, 1.5), yaw = r.range(-0.7, 0.7);
        // (the tip unit, a pine's brush, is the last to go)
        if (keep >= (k === 0 && pine ? Math.sqrt(us) : us)) continue;
        const L = L0 * grow * size0 * (pine && k > 0 ? 0.85 : 1);
        // (unit k's base, back from the tip: the first reaches a little past it)
        const a0 = st.length - (pine ? 0.45 : 0.8) * L - k * step;
        if (a0 + 0.3 * L < st.length * from) break;
        const s0 = clamp(a0 / st.length, 0, 1), s1 = clamp((a0 + L) / st.length, 0, 1);
        const p0 = sample(st, s0), p1 = sample(st, s1);
        const chord = add(p1.p, p0.p, -1);
        let A = len(chord) > 0.3 * L ? norm(chord) : p0.t;
        A = norm(add(A, UP, lift));
        // (a pine's shoots behind the tip are last years' side shoots, turned up toward the light as pine shoots are
        // (Farjon 2010): each brush splays up and to one side out of the shoot by leafUp, so a branch end carries a
        // rounded fan of brushes a unit or more deep, a cloud pad, not one flat row)
        if (pine && k > 0) A = norm(add(add(A, UP, rise * arr.up * 1.6), norm(cross(A, UP), A), yaw * (k % 2 ? 1 : -1)));
        const P = a0 < 0 ? add(p0.p, A, a0) : p0.p;
        // (turned half a step, so no quad lies flat: from below a unit shows needle edges radiating round its shoot,
        // not a painted spray face-on)
        unit(st, P, A, L, 0.5 * L * aspect, nq, 0.5 * jitter + Math.PI / (2 * nq), LEAF_CLUSTER_CELLS[cell], flip, tint0, bendAt(st, s0), bendAt(st, s1));
      }
    }
  }

  /** One tuft: nq quads crossed about axis A from P (see tuftQuads), on cluster cell `cell`. Each vertex's normal is
   * bent out from the shoot (toward the quad's outer edge) and out of the crown and its centre line, so a bough is lit
   * as a rounded mass, lit above and shaded under, not as flat planes; its occlusion is darker under the shoot and at
   * the unit's base (its place in its tier, as the needle cards'). */
  function unit(st: Stem, P: V, A: V, L: number, hw: number, nq: number, theta: number, cell: readonly [number, number], flip: boolean, tint0: number, bend0: number, bend1: number) {
    const quads = tuftQuads(P, A, L, hw, nq, theta);
    let low = Infinity;
    for (const q of quads) for (const c of q.c) low = Math.min(low, c[1]);
    if (low < 0.005) return;
    const [ks, tint] = seasonOf(tint0, P);
    if (!ks) return;
    const cu = 1 / LEAF_ATLAS_GRID, u0 = cell[0] * cu, v0 = cell[1] * cu;
    const o = outward(P), hz = norm([P[0] - crown.c[0], 0, P[2] - crown.c[2]], o);
    for (const q of quads) {
      const face = norm(cross(q.w, A), UP), ids: number[] = [];
      q.c.forEach((p, j) => {
        const side = j % 2 ? 1 : -1, row = j >> 1, rad = scale(q.w, side);
        const nn = norm(add(add(add(scale(o, 0.6), hz, 0.3), rad, 0.65), UP, 0.25), o);
        const i = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], u0 + cu * ((side > 0) !== flip ? 1 : 0), v0 + cu * row, 0, row ? bend1 : bend0, st.phase, 0.7 * row);
        b.setTint(i, tint);
        // (and darker toward the crown's underside, where a canopy seen from below is shade, not sunlit spray)
        b.setOcclusion(i, (0.45 + 0.55 * smooth(-0.8, 0.8, rad[1] * 0.85 + A[1] * 0.3)) * (0.82 + 0.18 * row) * (0.7 + 0.3 * smooth(crown.c[1] - crown.rv, crown.c[1] + 0.5 * crown.rv, p[1])));
        ids.push(i);
      });
      b.triangleFacing(ids[0], ids[1], ids[3], face); b.triangleFacing(ids[0], ids[3], ids[2], face);
    }
  }

  /** The near-field needles of shoot `st` from `s0` to its tip (see near, above): each needle one thin triangle from
   * the twig's surface, its plane holding the twig's axis (so it is seen broadside from beside the shoot), lit as a
   * strand: its normals point out from the twig and up, the needle darker at its base in the shoot's core and on
   * the shoot's underside, and its branch weight in the wind attribute rising to the tip, where the shader's new
   * growth tint is paler. Mapped onto the swatch cell (NEEDLE_CELL), so it is opaque to its edges. */
  function nearShoot(st: Stem, s0: number, r: Random) {
    const sec = st.length * (1 - s0), count = Math.max(4, Math.round(sec * perMetre / (kind === 20 ? 17 : kind === 17 ? 2 : 1)));
    const cu = 1 / LEAF_ATLAS_GRID, U0 = NEEDLE_CELL[0] * cu, V0 = NEEDLE_CELL[1] * cu;
    const hw = clamp(NL * 0.04, 0.0018, 0.004);
    const one = (P: V, t: V, dir: V, l: number, s: number, tint: number, occ: number) => {
      if (P[1] + dir[1] * l < 0.005) return;
      let side = add(t, dir, -dot(t, dir));
      side = len(side) < 0.05 ? perpendicular(dir) : norm(side);
      let face = norm(cross(side, dir));
      const o = outward(P);
      if (dot(face, add(o, UP, 0.5)) < 0) face = scale(face, -1);
      const out = add(dir, t, -dot(dir, t)), strand = norm(add(add(len(out) > 0.05 ? norm(out) : face, UP, 0.35), o, 0.35));
      const bend = bendAt(st, Math.min(1, s)), q = [add(P, side, -hw), add(P, side, hw), add(P, dir, l)];
      const ids = q.map((p, j) => {
        const i = b.vertex(p[0], p[1], p[2], strand[0], strand[1], strand[2], U0 + cu * (j === 2 ? 0.5 : j ? 0.82 : 0.18), V0 + cu * (j === 2 ? 0.95 : 0.05), 0, bend, st.phase, j === 2 ? 0.35 : 0);
        b.setTint(i, tint); b.setOcclusion(i, j === 2 ? occ : occ * 0.62);
        return i;
      });
      b.triangleFacing(ids[0], ids[1], ids[2], face);
    };
    for (let k = 0; k < count; k++) {
      const u = (k + r.range(0.2, 0.8)) / count, s = s0 + (1 - s0) * (kind === 17 ? Math.pow(u, 0.55) : u);
      const at = sample(st, Math.min(1, s)), t = at.t, young = smooth(0.7, 1, u), phi = k * GOLDEN + r.range(-0.2, 0.2);
      const radial = norm(add(scale(at.r, Math.cos(phi)), cross(t, at.r), Math.sin(phi)));
      const [grownK, tint] = seasonOf(r.float(), at.p);
      if (!grownK) continue;
      // (lighter on the shoot's upper side, open to the sky; darker under it)
      const occ = 0.72 + 0.28 * smooth(-0.6, 0.6, radial[1]);
      const P = add(at.p, radial, at.rad * 0.6), l0 = NL * grownK;
      const fan = (axis: V, a: number, l: number) => one(P, t, norm(add(scale(t, Math.cos(a)), axis, Math.sin(a))), l, s, tint, occ);
      if (kind === 17) {
        // (a pine: a pair of needles from one short shoot, splaying a little; the last few, round the bud, upright)
        const a = lerp(48, 18, young) * RAD * r.range(0.8, 1.2), l = l0 * r.range(0.85, 1.1) * (1 - 0.3 * young);
        const sp = norm(add(radial, cross(t, radial), 0.25));
        fan(sp, a, l); fan(norm(add(radial, cross(t, radial), -0.25)), a * 1.1, l * r.range(0.9, 1));
      } else if (kind === 20) {
        // (a spur: a rosette of 14 to 20 needles splayed from a short knob, turned up toward the light)
        const ax = norm(add(add(radial, UP, 0.7), t, 0.3)), e1 = perpendicular(ax), e2 = cross(ax, e1), m = 14 + r.int(0, 6);
        const Q = add(P, ax, NL * 0.15);
        for (let j = 0; j < m; j++) {
          const az = (j / m) * Math.PI * 2 + r.range(-0.2, 0.2), a = r.range(35, 75) * RAD;
          const d = norm(add(scale(ax, Math.cos(a)), add(scale(e1, Math.cos(az)), e2, Math.sin(az)), Math.sin(a)));
          one(Q, ax, d, l0 * r.range(0.6, 1), s, tint, occ);
        }
      } else if (kind === 19) {
        // (fir: two flat ranks either side of the shoot, nearly square to it, the upper ones a little raised)
        let flat = cross(t, UP);
        flat = len(flat) < 0.1 ? at.r : norm(flat);
        const sd = k % 2 ? 1 : -1, ax = norm(add(scale(flat, sd), UP, r.range(-0.05, 0.35)));
        fan(ax, (72 - 18 * young + r.range(-8, 8)) * RAD, l0 * r.range(0.85, 1.05) * (1 - 0.25 * young));
      } else {
        // (spruce: all round the shoot, brushed forward and up off its underside, shorter toward the tip)
        const ax = norm(add(radial, UP, 0.45));
        fan(ax, (52 - 16 * young + r.range(-10, 10)) * RAD, l0 * r.range(0.8, 1.1) * (1 - 0.3 * young));
      }
    }
  }

  /** One cluster card for the leaves at `ss` along stem `st`: a card about leafSize / lambda across, its painted twig
   * laid along the stem from the group's first leaf, facing out of the crown and up to the light like a leaf, and
   * folded along the painted twig (two halves raised toward its face: 4 triangles, 6 vertices), so it has some depth
   * seen from the side. Flutter rises from the stem to the far corners, so the card bends in the wind rather than
   * flapping whole. */
  function clusterCard(ss: number[], r: Random, st: Stem) {
    const s0 = Math.min(...ss), m = ss.length;
    // (a group of other than its share of leaves gets a card scaled to hold their area)
    const sz = size * CLUSTER_SCALE * r.range(0.9, 1.1) * clamp(Math.sqrt(m / holds), 0.8, 1.25);
    const L = sz / lambda, a = sample(st, s0);
    // Along the stem: the chord to where the painted twig's top falls on it (the tangent where the stem ends first).
    const far = sample(st, Math.min(1, s0 + (0.7 * L) / st.length));
    const chord = add(far.p, a.p, -1);
    const jitter: V = [r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)];
    let dir = len(chord) > 0.15 * L ? norm(chord) : a.t;
    dir = norm(add(add(dir, UP, (arr.up * 0.2 - arr.droop * 0.3) * (needles ? 0.5 : 1)), jitter, fo.leafScatter * 0.2));
    if (Math.abs(dir[1]) > 0.97) dir = norm(add(dir, a.r, 0.4));
    const o = outward(a.p);
    const want = norm(add(add(scale(UP, 0.4 + arr.up), o, 0.8), jitter, fo.leafScatter * 0.5));
    const bends = (L: number) => [bendAt(st, s0), bendAt(st, Math.min(1, s0 + L / st.length))];
    if (!needles) return crossedPair(a.p, a.rad, dir, o, want, sz, L, r, bends, st.phase);
    let n = norm(add(want, dir, -dot(want, dir)), perpendicular(dir));
    if (dot(n, UP) < -0.2) n = scale(n, -1);
    // (the fold: both halves raised by kappa toward the face about the painted stem, like a leaf's midrib; a needle
    // spray folded steeply, 34 degrees, so a bough of them keeps some cover seen edge-on from the side)
    const kappa = 34 * RAD * r.range(0.8, 1.2);
    emit(add(add(a.p, n, a.rad), dir, -back(sz) - 0.02 * L), dir, n, L, kappa, r, a.p, bends, st.phase);
  }

  /**
   * A broadleaf twig as two flat cards crossed about it (4 triangles, as one folded card was), so a crown of them
   * reads as a volume from every side rather than as flat fronds lying along the boughs. Method: the crossed-billboard
   * foliage of games (Kharlamov, Cantlay and Stepanenko, "Next-Generation SpeedTree Rendering", GPU Gems 3, 2007:
   * cards set about each branchlet so it holds its volume from any side), with the leaf mosaic of broadleaf crowns
   * for the orientations (Horn, "The Adaptive Geometry of Trees", 1971: the leaves of an outer shell are spread to
   * the light and face out of the crown). Each pair is rolled about its twig at random; a share of them (more on the
   * shell) is turned across the crown's outward direction, so a twig pointing out of the crown, which a card along it
   * would show edge-on to anyone outside, shows its face instead; the second card is crossed at up to 90 degrees about
   * the twig, less on a recipe whose leaves face the sky (`leafUp`, a beech's layered sprays: then it fans out in the
   * first card's plane instead), and starts a little further along, so the pair is a clump of leaves at the twig.
   */
  function crossedPair(p: V, rad: number, dir: V, o: V, want: V, sz: number, L: number, r: Random, bends: (L: number) => number[], phase: number) {
    const lay = smooth(0.55, 0.9, arr.up), shell = smooth(0.6, 1, depth(p));
    if (r.float() < 0.25 + 0.35 * shell) {
      dir = norm(add(dir, o, -0.8 * dot(dir, o)), dir);
      want = norm(add(add(o, UP, 0.3 + arr.up), want, 0.5));
    }
    let n = norm(add(want, dir, -dot(want, dir)), perpendicular(dir));
    n = rotate(n, dir, r.range(-1, 1) * lerp(45, 15, lay) * RAD);
    if (dot(n, UP) < -0.2) n = scale(n, -1);
    const S = add(add(p, n, rad), dir, -back(sz) - 0.02 * L), side = r.chance(0.5) ? 1 : -1;
    emit(S, dir, n, L, 0, r, p, bends, phase, true);
    // (the crossing card: turned about the twig by 90 degrees fading to 25 as the leaves face the sky, and fanned
    // about its own face by 15 to 35 degrees fading in as they do, so a sky-facing spray stays a layer)
    const n2 = rotate(n, dir, side * lerp(90, 25, lay) * RAD), d2 = rotate(dir, n2, -side * lerp(15, 35, lay) * RAD * r.range(0.6, 1.2));
    // (sunk into the crown by as much as it stands out of it, so the pair keeps the crown's outline where it is)
    const L2 = L * r.range(0.85, 1), out = 0.5 * L2 * Math.abs(dot(cross(d2, n2), o));
    emit(add(add(S, dir, 0.18 * L), o, -out), d2, dot(n2, UP) < -0.2 ? scale(n2, -1) : n2, L2, 0, r, p, bends, phase, true);
  }

  /** A folded cluster card from S0 along dir, facing n, L across (see clusterCard); `bends` its wind bend at the near
   * and far edges, given its final size. */
  function emit(S0: V, dir: V, n: V, L: number, kappa: number, r: Random, at: V, bends: (L: number) => number[], phase: number, flat = false) {
    // (a clipped box or hedge keeps a crisp outline: a twig's card whose far end would stand out past the surface is
    // left off, the shell over it closing the face)
    if (crisp && !shelling && crisp(add(S0, dir, 0.8 * L)) > 1.03) return;
    const across = norm(cross(dir, n));
    // Corner offsets in card units: x across (-0.5..0.5), lifted toward the face, y along (a flat card: no middle).
    const col = flat ? [-0.5, 0.5] : [-0.5, 0, 0.5];
    const off = (x: number, y: number): V => add(add(scale(across, x * Math.cos(kappa)), n, Math.abs(x) * Math.sin(kappa)), dir, y);
    // (kept above the ground: a card that would reach into it is made smaller, and left off if that would halve it)
    let low = 0;
    for (const x of col) for (const y of [0, 1]) low = Math.min(low, off(x, y)[1]);
    if (S0[1] + low * L < 0.005) {
      const k = low < 0 ? (S0[1] - 0.005) / (-low * L) : 0;
      if (k < 0.5) return;
      L *= k;
    }
    const flip = r.chance(0.5), [cx, cy] = swatch ? SPRAY_CELLS[r.int(0, SPRAY_CELLS.length - 1)] : LEAF_CLUSTER_CELLS[r.int(0, LEAF_CLUSTER_CELLS.length - 1)], [ks, tint] = seasonOf(r.float(), at);
    if (!ks) return;
    L *= ks;
    const cu = 1 / LEAF_ATLAS_GRID, u0 = cx * cu, v0 = cy * cu;
    const [bend0, bend1] = bends(L);
    // The two halves' faces (each tilted toward the fold), and on the fold their mean.
    const wingL = norm(add(scale(n, Math.cos(kappa)), across, Math.sin(kappa))), wingR = norm(add(scale(n, Math.cos(kappa)), across, -Math.sin(kappa)));
    const faces = [wingL, wingR];
    const ids: number[][] = [[], []];
    col.forEach((x, j) => {
      const face = j === 0 ? wingL : j === 2 ? wingR : n;
      for (const row of [0, 1]) {
        const p = add(S0, off(x, row), L);
        const nn = vnorm(face, p);
        const u = u0 + cu * (flip ? 0.5 - x : 0.5 + x), v = v0 + cu * row;
        // (flutter: 0 where the card meets the stem, rising to 1 at the far corners)
        const flutter = Math.min(1, 0.8 * Math.abs(x) + 0.6 * row);
        const i = b.vertex(p[0], p[1], p[2], nn[0], nn[1], nn[2], u, v, 0, row ? bend1 : bend0, phase, flutter);
        b.setTint(i, tint);
        // (a needle spray's place in its tier, as the single needles' below (Reeves and Blau 1985): a spray turned up
        // to the sky is lit, one hanging on its edge or under the bough above lies in its shade, and its far, newer
        // end is lighter than where it joins the bough; so each whorl reads as a lit layer over a dark underside)
        if (needles) b.setOcclusion(i, (0.5 + 0.5 * smooth(-0.1, 0.8, face[1])) * (0.8 + 0.2 * row));
        ids[row].push(i);
      }
    });
    for (let j = 0; j < col.length - 1; j++) {
      b.triangleFacing(ids[0][j], ids[0][j + 1], ids[1][j + 1], faces[j]);
      b.triangleFacing(ids[0][j], ids[1][j + 1], ids[1][j], faces[j]);
    }
  }
}

/**
 * One conifer tuft's quads (foliage.tufts). Method: the crossed-card foliage of game conifers (Kharlamov, Cantlay and
 * Stepanenko, "Next-Generation SpeedTree Rendering", GPU Gems 3, 2007, whose foliage is cards set about each branchlet
 * so it holds its volume from every side), with the needles' forms after Farjon, "A Handbook of the World's Conifers"
 * (2010): a needled shoot seen from any side shows needles radiating round its twig, so the unit is nq quads that all
 * hold the shoot's axis (from P along unit A, L long), turned theta + k·π/nq about it (three at 60° make a star in
 * cross-section), each hw either side of the axis. Turn 0 lies flat (its across horizontal), so a unit of one quad is
 * a level plate. Returns each quad's corners (base left, base right, tip left, tip right) and its across direction.
 */
export function tuftQuads(P: V, A: V, L: number, hw: number, nq: number, theta: number): { c: V[]; w: V }[] {
  const h = cross(A, UP), e1 = len(h) < 1e-3 ? perpendicular(A) : norm(h), e2 = cross(A, e1), T = add(P, A, L);
  const out: { c: V[]; w: V }[] = [];
  for (let k = 0; k < nq; k++) {
    const a = theta + (k * Math.PI) / nq, w = norm(add(scale(e1, Math.cos(a)), e2, Math.sin(a)));
    out.push({ c: [add(P, w, -hw), add(P, w, hw), add(T, w, -hw), add(T, w, hw)], w });
  }
  return out;
}

/** The leaf arrangement a recipe asks for (foliage.arrangement): divergence (degrees), leaves per node, droop and
 * face-up, and whether leaves crowd at the twig tips. 'custom' is the recipe's own divergence and leavesPerNode. */
export function leafArrangement(fo: Foliage): { div: number; perNode: number; droop: number; up: number; tuft: boolean } {
  const a = fo.arrangement ?? 'custom', o = { div: fo.divergence, perNode: fo.leavesPerNode, droop: fo.leafDroop, up: fo.leafUp, tuft: false };
  if (a === 'alternate') { o.div = 180; o.perNode = 1; } else if (a === 'opposite') { o.div = 90; o.perNode = 2; }
  else if (a === 'whorled') { o.div = 60; o.perNode = 3; } else if (a === 'spiral') { o.div = 137.5; o.perNode = 1; }
  else if (a === 'tufted') { o.div = 137.5; o.tuft = true; } else if (a === 'pendulous') { o.droop = Math.max(o.droop, 0.9); o.up = Math.min(o.up, 0.15); }
  return o;
}

/** A tree collar's skirt as laid in the bark mesh (its first vertex s0), for collarEdgeOcclusion. */
type CollarEdge = { s0: number; sk: ReturnType<typeof collar>; dp: Drawn };

/** T-876b, on a tree: each collar's edge row given the occlusion its parent's triangles show at that very point (the
 * joint bands round this and neighbouring limbs and the crown's shade included, so it runs after shadeOcclusion), and
 * the difference eased out over the skirt's first third. Its own joint band started part-dark at the edge, where the
 * parent's few, long triangles carry their band only at their corners, so the edge stood out as a dark (or light)
 * polygonal line round the collar on smooth bark. */
function collarEdgeOcclusion(m: MeshData, edges: CollarEdge[]) {
  const O = m.occlusion;
  for (const { s0, sk, dp } of edges) {
    const R = sk.M + 2, row = dp.P![0].length + 1;
    sk.at.forEach((at, q) => {
      if (!at) return;
      const d = at.reduce((a, [r, j, w]) => a + w * O[dp.start! + r * row + j], 0) - O[s0 + q];
      sk.P.forEach((_r, k) => {
        const e = d * (1 - smooth(0, 0.35, sk.ts[q][k]));
        for (const v of q ? [q] : [0, sk.M, sk.M + 1]) O[s0 + k * R + v] = clamp(O[s0 + k * R + v] + e, 0, 1);
      });
    });
  }
}

/** Ambient occlusion, cheaply: how deep a point sits inside the crown ellipsoid (darker toward the middle). */
function shadeOcclusion(m: MeshData, crown: { c: V; rh: number; rv: number }, q?: (p: V) => number) {
  const P = m.positions, { c, rh, rv } = crown;
  for (let v = 0; v < m.occlusion.length; v++) {
    const dx = (P[v * 3] - c[0]) / rh, dy = (P[v * 3 + 1] - c[1]) / rv, dz = (P[v * 3 + 2] - c[2]) / rh;
    // (times what was set while building: 1, or a needle's place in its tier; a clipped bush's depth is measured in its
    // own envelope, q, so a long hedge's face is not darkened as if it were deep inside a round crown)
    m.occlusion[v] = (0.3 + 0.7 * smooth(0.1, 1.1, q ? q([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]) * 1.1 : Math.hypot(dx, dy, dz))) * m.occlusion[v];
  }
}

/** A lat-long ellipsoid: centre C, axis a, radius r (e times it along a), `n` round and `R` bands (n 3, R 2: a
 * six-triangle bipyramid, a floret; n 6, R 3: a round fruit). One wind, tint and occlusion for all its vertices. */
function blob(b: MeshBuilder, C: V, a: V, r: number, e: number, n: number, R: number, w: Wind, tint: number, occ: number, pod = 0) {
  const e1 = perpendicular(a), e2 = cross(a, e1), rows: number[][] = [];
  for (let i = 0; i <= R; i++) {
    // (pod: a long bean's profile, its sides held nearly parallel and only its ends drawn in, sin^0.35 for sin)
    const f = (Math.PI * i) / R, sf = pod ? Math.sin(f) ** 0.35 : Math.sin(f), row: number[] = [];
    for (let j = 0; j < (i % R ? n : 1); j++) {
      const t = (2 * Math.PI * (j + i * 0.5)) / n, o = add(scale(e1, sf * Math.cos(t)), e2, sf * Math.sin(t)), p = add(add(C, o, r), a, r * e * Math.cos(f));
      const v = b.vertex(p[0], p[1], p[2], o[0] + a[0] * Math.cos(f), o[1] + a[1] * Math.cos(f), o[2] + a[2] * Math.cos(f), j / n, 1 - (0.6 * i) / R, ...w);
      b.setOcclusion(v, occ); b.setTint(v, tint); row.push(v);
    }
    rows.push(row);
  }
  for (let i = 0; i < R; i++) for (let j = 0; j < n; j++) {
    const U = rows[i], L = rows[i + 1], u0 = U[j % U.length], u1 = U[(j + 1) % U.length], l0 = L[j % L.length], l1 = L[(j + 1) % L.length];
    if (L.length > 1) b.triangle(l0, l1, u1);
    if (U.length > 1) b.triangle(l0, u1, u0);
  }
}

/**
 * Fruit and panicles (foliage.fruit, panicles), the petals part. Fruit: clusters of small spheres hung from points on
 * the finest stems, `fruitDroop` turning them from along the twig to straight down, berries packed in a ball of the
 * cluster's size (tint 1: surface.centre). Panicles: compound racemes at the finest stems' tips, florets set by the
 * golden angle (Vogel 1979) on a cone tapering from its base, as the inflorescence types of Prusinkiewicz and Lindenmayer,
 * "The Algorithmic Beauty of Plants" (1990, ch. 3) describe: upright (lilac, horse chestnut) to hanging (wisteria,
 * laburnum) by `panicleHang` (tint 0: surface.petal). Lower details keep fewer clusters and fewer, larger fruit and florets in each (by detail^0.8 and ^0.6).
 */
function blooms(stems: Stem[], fo: Foliage, d: number, crown: { c: V; rh: number; rv: number }, rng: Random, season: number, bark: MeshBuilder): MeshBuilder | null {
  const deepest = deepestOf(stems), tw = stems.filter((s) => s.level === deepest && !s.fine), { c, rh, rv } = crown;
  const nf = fo.evergreen || season < 0.9 ? fo.fruit ?? 0 : 0, np = season < 0.55 ? fo.panicles ?? 0 : 0;
  if (!tw.length || !(nf + np)) return null;
  const b = new MeshBuilder(1024, 1024, { tint: true }), keep = d ** 0.8;
  const occ = (p: V) => 0.55 + 0.45 * smooth(0.1, 1.1, Math.hypot((p[0] - c[0]) / rh, (p[1] - c[1]) / rv, (p[2] - c[2]) / rh));
  // (each item draws its stem and its own fork first, so lower details keep a subset of the same items)
  const each = (count: number, label: string, f: (r: Random, st: Stem, m: (k: number) => number) => void) => {
    const r = rng.fork(label);
    for (let k = 0; k < count; k++) { const st = tw[Math.floor(r.float() * tw.length)], u = r.float(); if (u < keep) f(r.fork(`${k}`), st, (n) => Math.max(n > 3 ? 4 : 1, Math.round(n * d ** 0.6))); }
  };
  each(nf, 'fruit', (r, st, m) => {
    const s = r.range(0.5, 1), q = sample(st, s), m0 = fo.fruitCluster ?? 1, n = m(m0), f = (fo.fruitSize ?? 0.03) * Math.cbrt(m0 / n);
    const h = norm(lerpV(q.t, DOWN, fo.fruitDroop ?? 0.7)), Rc = n > 1 ? f * 1.2 * Math.cbrt(n) : 0, L = fo.fruitLength ?? 1, C = add(q.p, h, Rc + f * L + q.rad), w: Wind = [0, bendAt(st, s), st.phase, 0.05];
    // (a large single fruit, an orange or an apple, seen close at full detail: ten sides, so its outline is round;
    // fruitLength stretches each one along its hang, an egg or a mango, its top kept at the twig)
    const big = f > 0.012 && d >= 0.6, huge = f > 0.025 && d >= 0.9, sides = huge ? 10 : big ? 6 : 4, rings = huge ? 5 : big ? 3 : 2;
    // (a long thin pod, fruitLength over 3: a catalpa's or a laburnum's beans, Catalpa bignonioides' capsules 20–40 cm
    // long and under a centimetre thick (Stace, "New Flora of the British Isles", 2019). Each hangs from the cluster's
    // point, splayed a little apart, three-sided (12 triangles) with parallel sides and drawn-in ends; its own draws, only for pods)
    if (L > 3) {
      // (pods hang in the open from the shoot tips round the crown's outside, where the capsules ripen on a catalpa:
      // of four twigs drawn the one whose tip lies furthest out of the crown, hung from near its tip)
      const out = (s: Stem) => { const p = s.pos[s.pos.length - 1]; return Math.hypot((p[0] - c[0]) / rh, (p[1] - c[1]) / rv, (p[2] - c[2]) / rh); };
      for (let i = 0; i < 3; i++) { const o = tw[Math.floor(r.float() * tw.length)]; if (out(o) > out(st)) st = o; }
      const q = sample(st, r.range(0.8, 0.97)), w: Wind = [0, bendAt(st, 0.9), st.phase, 0.05];
      for (let j = 0; j < n; j++) {
        const a = norm(add(h, [r.range(-1, 1), 0, r.range(-1, 1)], 0.12 + 0.08 * Math.min(n - 1, 4) / 4)), fr = f * r.range(0.85, 1.1), lk = r.range(0.8, 1.1);
        blob(b, add(q.p, a, fr * L * lk + q.rad), a, fr, L * lk, 3, d >= 0.6 ? 3 : 2, w, 1, occ(q.p), 1);
      }
      return;
    }
    for (let j = 0; j < n; j++) {
      const z = 1 - (2 * (j + 0.5)) / n, a = j * GOLDEN, k = Math.sqrt(1 - z * z), P = add(C, [k * Math.cos(a), z * 0.7, k * Math.sin(a)], Rc * Math.cbrt(r.float()));
      blob(b, P, h, f * r.range(0.85, 1.1), 0.92 * L, sides, rings, w, 1, occ(P));
    }
  });
  // (panicleShape, the inflorescence types of Prusinkiewicz and Lindenmayer 1990, ch. 3, and Weberling, "Morphology of
  // Flowers and Inflorescences", 1989: a cone, the panicle or thyrse; a dome, florets over a ball's upper part, a
  // hydrangea's mophead or a rhododendron's truss; a corymb, flat-topped, the outer florets on longer stalks (elder,
  // rowan); a spike, a narrow column held on a bare peduncle (lavender). flowersAlong sets the florets instead along
  // the shoot's last metres, close round it: axillary flowers (gorse, broom) or a cherry's clustered blossom)
  const shape = fo.panicleShape, along = fo.flowersAlong ?? 0, pd = fo.peduncle ?? 0;
  each(np, 'panicle', (r, st, m) => {
    const L = (fo.panicleLength ?? 0.15) * r.range(0.8, 1.15), W = (fo.panicleWidth ?? 0.3) * L, n = m(fo.panicleFlowers ?? 24), fs = L * Math.sqrt((fo.panicleWidth ?? 0.3) / n) * 1.1 * (fo.floretSize ?? 1);
    const t = st.tan[st.tan.length - 1], hg = fo.panicleHang ?? 0;
    const A = norm([t[0] * 0.4 + r.range(-0.15, 0.15), t[1] * 0.4 + 1 - 2 * hg, t[2] * 0.4 + r.range(-0.15, 0.15)]), e1 = perpendicular(A), e2 = cross(A, e1);
    const tint = fo.flowerMix ? smooth(0.9 - fo.flowerMix, 1.1 - fo.flowerMix, r.float()) : 0, P0 = st.pos[st.pos.length - 1], P = add(P0, A, pd);
    if (pd && d >= 0.3) tube(bark, [P0, P], [Math.max(0.0012, st.rad[st.rad.length - 1]), 0.001], 3, () => [0, 1, st.phase, 0], () => 1);
    if (fo.haze) { treeHook('smokePlume', 'foliage.haze')(b, r, P, A, e1, e2, L, W, n, fo.haze, st.phase, occ); return; }
    for (let i = 0; i < n; i++) {
      const q = (i + r.float()) / n, th = i * GOLDEN, o = add(scale(e1, Math.cos(th)), e2, Math.sin(th)), k = 0.55 + 0.45 * r.float(), z = 1 - 1.15 * q;
      let C = add(add(P, A, L * q), o, W * (1 - 0.85 * q) * k);
      if (along) { const g = sample(st, 1 - Math.min(0.95, along / st.length) * q); C = add(g.p, o, g.rad + fs); }
      else if (shape === 'dome') C = add(add(P, A, L * (0.3 + 0.5 * z) * (0.9 + 0.1 * k)), o, L * 0.5 * Math.sqrt(1 - z * z));
      else if (shape === 'corymb') C = add(add(P, A, L * (0.3 - 0.15 * q)), o, W * Math.sqrt(q) * (0.85 + 0.15 * k));
      else if (shape === 'spike') C = add(add(P, A, L * q), o, W * (1 - 0.5 * q) * (0.4 + 0.2 * k));
      blob(b, C, along ? o : shape === 'dome' ? norm(add(A, o, 1.6 * Math.sqrt(1 - z * z))) : o, fs * r.range(0.8, 1.2), along ? 0.35 : 0.6, along ? 5 : 3, 2, [0, 1, st.phase, 0.3 * q], tint, occ(C));
    }
  });
  return b;
}

/**
 * Surface roots: each main root one rounded limb from the bole to where it goes under, as the roots of an old beech,
 * oak or plane: a buttress ridge leaving the trunk 1 to 1.5 base radii up, falling in a concave curve to the ground,
 * then a round root standing proud of the floor (its centre half its radius above it, so the floor cuts it low on
 * its flanks), tapering a little, then arcing over and going down, its top crossing the floor at 25 degrees or a
 * little steeper while it is still thick, so it plunges into the ground rather than thinning out on it (the shallow,
 * plate-like root systems of Stone and Kalisz, "On the maximum extent of tree roots", Forest Ecology and Management,
 * 1991; the root-stem transition in Mattheck, "Trees: The Mechanical Design", 1991, whose roots thicken toward the
 * trunk where the load is greatest). Built as a swept ellipse: each row along the root is the part of an ellipse
 * section from just under the floor on one side, over the top, to just under it on the other, so all its sides are
 * where they can be seen (a generalised cylinder, Agin and Binford, "Computer description of curved objects", 1976).
 * One root to each chosen flare lobe (rootLobes), leaving from the lobe's tip; a slim trunk's (big under 0.5: a birch,
 * a pine, an apple) three to five short ones, 1.5 to 3 base radii long. (A root showing again further out as a low
 * hump was tried in T-866 and read as a loose stone on the floor.) Not on trees with roots of their own kind
 * (buttresses, stilts). Still in the wind; their own random stream, so nothing else moves.
 */
function surfaceRoots(b: MeshBuilder, tr: Stem, stems: Stem[], d: number, tally?: number[][], fit?: number[], nets?: NetInfo) {
  const F = tr.form, k = F?.roots ?? 0;
  if (!F || F.own || F.foot || k <= 0 || tr.flare <= 0 || tr.pos[0][1] > 0.05) return;
  const { lobes, rb, flare, rooty, big } = rootLobes(tr), fl0 = tr.flareAt(0), nL = lobes.length;
  // (how many: on a big old trunk three or more, all its lobes; on a slimmer one three to five, fewer with
  // structure.surfaceRoots under 1 (eucalyptus, 0.5); none on a sapling)
  const g = k * clamp((flare - 0.1) / 0.25, 0, 1) * rooty, lean = big < 0.5;
  const n = g < 0.3 ? 0 : lean ? clamp(Math.round(Math.min(nL, 5) * Math.min(1, k)), Math.min(nL, k < 1 ? 2 : 3), Math.min(nL, 5)) : clamp(Math.round(nL * Math.min(1, g) * lerp(0.7, 1, big)), 3, nL);
  if (!n) return;
  let built = 0;
  const rr = tr.rng.fork('surface roots'), c0 = tr.pos[0], bin = cross(tr.tan[0], tr.ref[0]), t0 = b.triangleCount;
  // (vertices round a root's section: 9, eight sides over its visible arc, at full detail)
  const nx = d >= 0.75 ? 9 : d >= 0.3 ? 7 : 5, R0 = rb * (1 + 0.5 * fl0), hv = rb * lerp(0.5, 1, clamp((flare - 0.2) / 0.6, 0, 1));
  // (how strongly flared a big trunk is, 0 to 1: a redwood's or a beech's ridges run high up the bole and spread wide
  // at its foot, so they merge into one continuous buttress, T-866's "tripod" otherwise)
  const hiF = lean ? 0 : big * clamp((flare - 0.3) / 0.4, 0, 1);
  // Roots go below the ground (the owner, 2026-11-25: "Allow roots to go below the ground"), at most `deep` down: half
  // the base radius, never more than 0.2 m. The stage clips bark below the floor, so the buried part is never seen; a
  // root's mesh ends just after its top has gone under, its open end buried.
  const deep = Math.min(0.5 * rb, 0.2);
  // (the trunk as barkMesh draws it: at height y its centre and its radius toward a point, by its own centre line
  // and cross-section, so lean, taper, wander, flutes, lobes and gnarl all count)
  const cs = crossSection(tr, stems, sidesAt(tr, d), d);
  const ringAt = (y: number): Ring => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; if (smoothPoint(tr, m)[1] < y) lo = m; else hi = m; }
    const f = sample(tr, lo);
    return { s: lo, arc: lo * tr.length, c: smoothPoint(tr, lo), t: f.t, r: f.r, rad: tr.radAt(lo) };
  };
  // (how far a point at c (on the floor plan), at height y, lies outside the trunk's surface; negative inside)
  const standOff = (c: V, y: number, g = ringAt(y)) => {
    const bn = cross(g.t, g.r), dx = c[0] - g.c[0], dz = c[2] - g.c[2], dir = norm([dx, 0, dz], g.r);
    const th = Math.atan2(dot(dir, bn), dot(dir, g.r)), e = add(scale(g.r, Math.cos(th)), bn, Math.sin(th));
    return Math.hypot(dx, dz) - cs(th, g) * Math.hypot(e[0], e[2]);
  };
  // (the highest y up to `top` to which c lies inside the trunk all the way from the floor; 0 when it is outside there)
  const insideTo = (c: V, top: number) => {
    let y = 0;
    for (let i = 1; i <= 16; i++) { const yi = (top * i) / 16; if (standOff(c, yi) > -0.02 * rb) break; y = yi; }
    return y;
  };
  // (rootNet only: x, metres along the root; v, the bark's v there once drawn; jt, a vertex's joint figures (the bark it
  // carries on from: the bole's or its parent root's); dk, how dark the flanks are at the floor)
  type Row = RootRow;
  // (the bole's bark coordinates at a point, read off its drawn ring grid as parentBark does for a limb)
  const dp = tr.drawn, trunkUV = (q: V): number[] | null => {
    const g = dp?.uv;
    if (!g || g.s.length < 2 || dp!.start === undefined) return null;
    const R = ringAt(Math.max(0, q[1])), bn = cross(R.t, R.r), dd = sub(q, R.c);
    const a = (((Math.atan2(dot(dd, bn), dot(dd, R.r)) / (2 * Math.PI)) % 1) + 1) % 1;
    let k = 0;
    while (k < g.s.length - 2 && g.s[k + 1] < R.s) k++;
    const t = clamp((R.s - g.s[k]) / Math.max(g.s[k + 1] - g.s[k], 1e-9), 0, 1), j = Math.min(a * g.n, g.n - 1e-6), j0 = Math.floor(j);
    const uAt = (r: number) => (g.u ? lerp(g.u[r][j0], g.u[r][j0 + 1], j - j0) : a);
    return [lerp(uAt(k), uAt(k + 1), t), lerp(g.v[k], g.v[k + 1], t), dp!.start + 1];
  };
  // (one root's rows, swept along its course from p, heading `head`: at each distance x along it the half-width w,
  // the section's centre height yc and half-height hh, and f, how much of the bole's ridge it still is)
  const sweep = (p: V, head: number, xs: number[], at: (x: number) => Omit<Row, 'c' | 's'>, bend: number, r: Random, rho0: number) => {
    const rows: Row[] = [];
    xs.forEach((x, j) => {
      rows.push({ c: p, s: [-Math.sin(head), 0, Math.cos(head)], ...at(x) });
      if (j < xs.length - 1) {
        const dx = xs[j + 1] - x;
        head += bend * dx / xs[xs.length - 1] + r.range(-0.1, 0.1);
        p = add(p, [Math.cos(head), 0, Math.sin(head)], dx);
      }
    });
    // (T-873: the bole's bark on the ridge's upper part and a share of it falling to 0 down the shoulder, by height over
    // the root's thickness, as a root net's main roots carry it (see net), so the bark shader cross-fades from the bole's
    // bark into the root's own instead of cutting from one to the other at a seam)
    boleBark(rows, rho0);
    fitDraw(rows);
  };
  // (the ridge rows, and the ridge's foot row at share 0, wear the bole's bark; returns whether the bole's bark was found.
  // T-873: the share also stays up on the low flanks of the rows nearest the bole (by f, 1 at the bole, 0 at the ridge's
  // foot), so the bole's bark runs down over the shoulder and gives way to the root's along it, not at a line by the bole)
  const boleBark = (rows: Row[], rho0: number) => {
    const u0 = trunkUV(rows[0].c);
    if (u0) rows.forEach((R, j) => { if (R.f > 0 || (j && rows[j - 1].f > 0)) R.jt = (q) => { const t = trunkUV(q); return t && [t[0] - Math.round(t[0] - u0[0]), t[1], j ? Math.min(1, 3 * R.f) * Math.max(smooth(1.2 * rho0, 2.4 * rho0, q[1]), smooth(0.35, 0.85, R.f)) : 1, t[2]]; }; });
    return !!u0;
  };
  const fitDraw = (rows: Row[]) => {
    // The ridge held to the bole: a ridge row is a vertical slice, and up a trunk that leans, narrows or wanders away
    // from it, its upper part would stand free of the bark as a fin with a gap behind it (olive, T-866). So each ridge
    // row's top is lowered to no higher than its row, or the row before it (nearer the trunk), still lies inside the
    // trunk as drawn (its own centre line and cross-section at that height), so the ridge's top runs out of the bark
    // and every slice of it is joined to the bole.
    let prev = Infinity;
    rows.forEach((q, j) => {
      if (q.f <= 0) return;
      const T = q.yc + q.hh, own = insideTo(q.c, T), cap = Math.max(own, j ? Math.min(prev, insideTo(rows[j - 1].c, T)) : 0);
      // (how far a ridge row's top stands off the bole: outside the trunk's surface and above where it, or the row
      // before it, is joined to the trunk; for tests, before and after the fitting)
      // (and, for the first slice, inside the trunk, its flanks most of the way up: a slice wider than the trunk's
      // chord there stands out at the side as a blade, redwood, T-866)
      const flank = (w: number, Tq: number) => standOff(add(q.c, q.s, 0.5 * w), q.yc + 0.866 * (Tq - q.yc));
      const off = (Tq: number, w: number) => Math.max(0, j ? Math.min(standOff(q.c, Tq), Tq - Math.max(insideTo(q.c, Tq), Math.min(prev, insideTo(rows[j - 1].c, Tq)))) : standOff(q.c, Tq), j || standOff(q.c, 0) > 0 ? 0 : flank(w, Tq)) / rb;
      if (fit) fit[0] = Math.max(fit[0], off(T, q.w));
      const inner = !j && standOff(q.c, 0) < 0;
      const Tn = Math.max(Math.min(T, j ? Math.max(cap, 0) : own), q.yc + 0.3 * q.w);
      // (the first slice, inside the trunk, is narrowed, then lowered, until its flanks lie inside the trunk too; the
      // later ones leave the bark joined to it)
      let Tf = Tn;
      for (let i = 0; inner && i < 12 && flank(q.w, Tf) > -0.01 * rb; i++) if (i < 6) q.w *= 0.85; else Tf = q.yc + 0.8 * (Tf - q.yc);
      if (fit) fit[1] = Math.max(fit[1], off(Tf, q.w));
      q.hh = Tf - q.yc;
      prev = Math.max(own, Tf);
    });
    return draw(rows);
  };
  const draw = (rows: Row[], nxo = nx) => {
    const start = b.vertexCount, NR = rows.length, nx = nxo;
    // (each row: the ellipse from just under the floor, by yb, on one side round over the top to the other, its
    // second and last but one vertices on the floor (angle pf), so the contact line is drawn exactly and every other
    // side is above it; a row gone under keeps the angles of the root where it ran, so the section sinks whole and
    // the floor cuts a rounded end, not a point)
    const pts = rows.map((q) => {
      const yb = -Math.min(0.3 * q.w, 0.6 * deep), pe = q.pe ?? Math.asin(clamp((q.yc - yb) / q.hh, -1, 1)), pf = q.pf ?? Math.asin(clamp((q.yc - 0.004) / q.hh, -1, 1));
      // (a root net's row lifted over another: a whole ring when its underside is clear of the floor, its first and last
      // vertices meeting under it; over the crossing its lower half hangs lower and wider by sg, into the root beneath)
      if (q.lf || q.sg) {
        const sg = q.sg ?? 0, ring = q.yc - q.hh * (1 + sg) > 0.004;
        return Array.from({ length: nx }, (_, i) => {
          const ph = ring ? 1.5 * Math.PI - (2 * Math.PI * i) / (nx - 1) : i === 0 ? Math.PI + pe : i === nx - 1 ? -pe : Math.PI + pf - ((Math.PI + 2 * pf) * (i - 1)) / (nx - 3);
          const sn = Math.sin(ph), hang = sn < 0 ? sg * sn * sn : 0, p = add(q.c, q.s, q.w * Math.cos(ph) * (1 + 0.5 * hang));
          return [p[0], Math.max(-0.98 * deep, q.yc + q.hh * sn * (1 + hang)), p[2]] as V;
        });
      }
      return Array.from({ length: nx }, (_, i) => {
        const ph = i === 0 ? Math.PI + pe : i === nx - 1 ? -pe : Math.PI + pf - ((Math.PI + 2 * pf) * (i - 1)) / (nx - 3), p = add(q.c, q.s, q.w * Math.cos(ph));
        return [p[0], Math.max(-0.98 * deep, q.yc + q.hh * Math.sin(ph)), p[2]] as V;
      });
    });
    // The ridge feathered into the bole (T-873): where a ridge row (f > 0) sinks into the trunk its section met the bark
    // at an angle, so the ridge's upper edge showed as a hard stepped line, a torn panel lying on the trunk. Each of its
    // vertices above the floor is moved out from the trunk's axis to the trunk's surface plus a soft maximum of its own
    // offset, ε·ln(1 + e^(o/ε)) (the softplus, a smooth stand-in for max(0, o): Dugas et al., "Incorporating
    // second-order functional knowledge for better option pricing", NIPS 2000), less a hair: so outside the bark it is
    // where it was, and toward its edge its offset and the offset's slope both fall to nothing and it slips under the
    // bark tangent to it, along a smooth curve, with the trunk's normal (the normals are taken from the moved points).
    // At full and middle detail only: below 0.5 the trunk's few facets lie too far inside its round section.
    // And near the bark each such vertex takes the trunk's own normal there (the gradient of the stand-off, by central
    // differences), fading to its own by a fifth of the base radius out, so the light runs on across the seam.
    if (d >= 0.5) {
      const eps = 0.05 * rb, hair = 0.025 * rb;
      rows.forEach((q, j) => {
        if (!(q.f > 0)) return;
        pts[j].forEach((p) => {
          if (p[1] <= 0.002) return;
          const g = ringAt(p[1]), o = standOff(p, p[1], g), x = (o + hair) / eps, o2 = -hair + eps * (x > 30 ? x : Math.log1p(Math.exp(x)));
          const dir = norm([p[0] - g.c[0], 0, p[2] - g.c[2]], g.r);
          p[0] += dir[0] * (o2 - o); p[2] += dir[2] * (o2 - o);
        });
      });
    }
    let v = 0;
    pts.forEach((pr, j) => {
      if (j) v += len(sub(rows[j].c, rows[j - 1].c)) + Math.abs(rows[j].yc + rows[j].hh - rows[j - 1].yc - rows[j - 1].hh);
      const R = rows[j];
      if (R.jt || R.mk) R.v = v;
      // (for tests: how high a lying root's centre stands, in its radii, and its lowest edge above ground)
      if (nets && R.x !== undefined && !R.f && !R.lf && R.yc + R.hh > 0) { nets.high = Math.max(nets.high, R.yc / R.w); nets.gap = Math.max(nets.gap, pr[0][1], pr[nx - 1][1]); }
      // (u by distance round the section, 0 to 1, so the bark keeps its scale over the top and down the flanks)
      const ua = [0];
      for (let i = 1; i < nx; i++) ua.push(ua[i - 1] + len(sub(pr[i], pr[i - 1])));
      for (let i = 0; i < nx; i++) {
        const al = sub(pts[Math.min(NR - 1, j + 1)][i], pts[Math.max(0, j - 1)][i]), ac = sub(pr[Math.min(nx - 1, i + 1)], pr[Math.max(0, i - 1)]);
        const q = pr[i], out = norm([q[0] - c0[0], 0, q[2] - c0[2]], UP);
        // (smooth normals, from the neighbours round and along; where the root leaves the bole they lean toward the
        // trunk's own, straight out from its axis, so the shading runs on across the edge where root and trunk meet)
        let nn = norm(lerpV(norm(cross(ac, al), UP), out, 0.85 * rows[j].f), UP);
        if (d >= 0.5 && R.f > 0 && q[1] > 0.002) {
          const g = ringAt(q[1]), h = 0.01 * rb, so = (dx: number, dz: number) => standOff([q[0] + dx, 0, q[2] + dz], q[1], g);
          nn = norm(lerpV(nn, norm([so(h, 0) - so(-h, 0), standOff(q, q[1] + h) - standOff(q, Math.max(0, q[1] - h)), so(0, h) - so(0, -h)], nn), 1 - smooth(0.01 * rb, 0.2 * rb, so(0, 0))), nn);
        }
        // (a little darker low on the flanks, where root meets soil; not much, or the crease against the bole reads as a gap)
        const id = b.vertex(q[0], q[1], q[2], nn[0], nn[1], nn[2], ua[nx - 1] > 0 ? ua[i] / ua[nx - 1] : i / (nx - 1), v, 0, 0, 0, 0), lo = clamp(q[1] / (0.9 * rows[j].w), 0, 1);
        b.setOcclusion(id, (0.87 + 0.13 * lo) * (1 - (R.dk ?? 0) * (1 - lo)));
        const jj = R.jt?.(q);
        // (a root net's own bark marked as root, parent −1, for the bark shader's soil at the ground; see bark.ts)
        // (rows wearing another's bark keep their joint figures, the last of them at share 0, so no triangle blends a
        // joint with a marked vertex)
        if (jj) b.setJoint(id, jj[0], jj[1], jj[2], jj[3]);
        else if (R.mk) b.setJoint(id, 0, 0, 0, -1);
      }
    });
    for (let j = 0; j < NR - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = start + j * nx + i, c = a + nx; b.triangle(a, a + 1, c); b.triangle(a + 1, c + 1, c); }
    built += 2 * (nx - 1 + NR - 1);
    return start;
  };
  // (one root from the bole: from p, heading `head`, radius rho0 where it leaves the ridge, the ridge's top h0 up the
  // bole, its top crossing the floor X along)
  const root = (p: V, head: number, rho0: number, h0: number, X: number, bend: number, r: Random) => {
    const rhoE = lerp(0.72, 0.78, big) * rho0, run = 1.45 * rhoE, pe = Math.asin(clamp((0.5 * rhoE + Math.min(0.3 * rhoE, 0.6 * deep)) / (0.95 * rhoE), -1, 1)), pf = Math.asin(clamp((0.5 * rhoE - 0.004) / (0.95 * rhoE), -1, 1));
    // (the ridge falls to the ground by xb, further out on a strongly flared trunk; the root runs proud to xa, then goes
    // down over a shoulder, its top a parabola run (1 − (d/lc)²) over lc, 1.8 to 2.6 of its radii, so it keeps its
    // whole thickness until its centre is a radius under the floor and its top meets the floor at 50 to 60 degrees: a
    // thick rounded end going down, never a taper lying on the floor (T-866, "claws"))
    const lc = rhoE * r.range(1.8, 2.6), xb = Math.min(0.4 * R0 + lerp(lean ? 0.9 : 1.2, 1.8, hiF) * rb, 0.5 * X), xa = Math.max(xb + 0.1 * X, X - lc), L = X - xa;
    const at = (x: number) => {
      const rho = lerp(rho0, rhoE, Math.pow(Math.min(1, x / xa), 0.8)), f = Math.max(0, 1 - x / xb);
      // (a tall ridge kept at least 0.45 of its height wide at the bole, so it is a swelling, not a fin)
      if (x <= xa) { const T = 1.45 * rho + (h0 - 1.45 * rho) * f * f, yc = lerp(0.5 * rho, -0.2 * rho, f); return { w: Math.max(rho * (1 + lerp(0.6, 1.5, hiF) * f), 0.45 * f * h0), yc, hh: T - yc, f }; }
      const u = (x - xa) / L, T = run * (1 - u * u);
      return { w: rhoE, yc: T - 0.95 * rhoE, hh: 0.95 * rhoE, f: 0, pe, pf: T > 0.05 * rhoE ? undefined : pf };
    };
    // (a root of a trunk under 20 cm across its base radius, a few centimetres thick, takes the middle rows only)
    const xs = d >= 0.75 && rb >= 0.2 ? [0, 0.45 * xb, xb, xa, xa + 0.5 * L, xa + 0.8 * L, X + 0.06 * L] : d >= 0.3 ? [0, xb, xa, xa + 0.6 * L, X + 0.06 * L] : [0, xb, xa, X + 0.06 * L];
    sweep(p, head, xs, at, bend, r, rho0);
  };
  // (the chosen lobes spread evenly through the trunk's lobes, so the roots stand all round; the heaviest leads)
  // (a spreading root net, structure.rootNet: in the add-on, rootnet.ts, T-922)
  if (F.net) { treeHook('net')({ F, d, tr, lobes, rb, nets, stems, c0, bin, R0, k, hiF, hv, deep, boleBark, fitDraw, draw }); if (nets) nets.tris = b.triangleCount - t0; }
  else {
  const pick = Array.from({ length: n }, (_, i) => Math.floor(((i + 0.5) * nL) / n)), most = Math.max(...pick.map((i) => lobes[i][1] * lobes[i][3]));
  for (const [q, i] of pick.entries()) {
    const [a0, wt, , reach] = lobes[i], r = rr.fork(`r${i}`), lead = (wt * reach) / most, ext = Math.pow(flare, 0.7) * reach, kk = lerp(0.6, 1.25, lead) * r.range(0.9, 1.1);
    // (each root drawn part of the way from its lobe toward even spacing, a slim trunk's halfway, so the gaps differ
    // but no two roots lie side by side)
    const a = lerp(a0, lobes[0][0] + (q * Math.PI * 2) / n, lean ? 0.5 : 0.25);
    const o = add(scale(tr.ref[0], Math.cos(a)), bin, Math.sin(a)), head = Math.atan2(o[2], o[0]) + r.range(-0.12, 0.12), u1 = r.range(1.1, 2);
    // (a big tree's root as wide as its lobe; a slim trunk's 0.42 to 0.56 of the base radius, so about a bole radius
    // thick where it leaves; the ridge 1 to 1.5 base radii up the bole, the heavier root higher, and on a big trunk as
    // high as its flare carries it, up to about 2.2 radii on a redwood)
    const rho0 = lean ? rb * (0.42 + 0.14 * lead) * r.range(0.9, 1.1) : rb * clamp(0.36 + 0.05 * ext, 0.34, 0.48) * kk;
    const h0 = Math.max(rb * lerp(1, 1.5, lead), lean ? 0 : 1.8 * hv * kk);
    // (where it goes under, varied: 1 to 3 base radii out from the bole for a big tree, 1.2 to 2.6 for a slim one
    // (shorter on a trunk of slight flare, a birch's); with surfaceRoots over 1 further, under 1 a little shorter)
    const mix = 0.5 * lead + (0.5 * (u1 - 1.1)) / 0.9, X = lean ? 0.4 * R0 + rb * lerp(1.2, 2.6, mix) * lerp(0.7, 1, clamp(k, 0, 1)) * Math.sqrt(clamp(k, 1, 1.5)) * lerp(0.75, 1, smooth(0.3, 0.4, flare)) : 0.4 * R0 + rb * lerp(1, 3, mix) * Math.sqrt(k);
    root([c0[0] + o[0] * 0.6 * R0, 0, c0[2] + o[2] * 0.6 * R0], head, rho0, h0, X, r.range(-0.6, 0.6), r);
  }
  }
  // (counted with the trunk, each root's open edges too: its first row, inside the trunk, and its buried end)
  if (tally) (tally[0] ??= [0, 0, 0, 0, 0])[0] += b.triangleCount - t0, tally[0][4] += built;
}

/** A root net's figures (see surfaceRoots), for tests: the main roots' radii; each fork's [parent's radius there, the
 * parent's on past it, the arm's, the arm's generation]; how high each diving end's top is (negative: under the floor);
 * how many arms ended fused into a neighbour; the highest centre of a root lying on the ground (in its radii) and the
 * highest lowest edge of any section above ground (m; negative: every section's edges under the floor); for each drawn
 * arm, how high its parent's top stands at the fork, in the parent's half-widths; and every root and arm drawn: its
 * generation, its parent's index (−1 for a main root), where along the parent it leaves (m), and each section's [x along,
 * centre x, y, z, half-width, top height, share of the bole's ridge], and for a fused arm the neighbour's section it ends in: [x, z, half-width, top
 * height]. */
/** A surface root's section (see surfaceRoots): shared with the root net in the add-on (rootnet.ts). */
export type RootRow = { c: V; s: V; w: number; yc: number; hh: number; f: number; pe?: number; pf?: number; x?: number; v?: number; jt?: (q: V) => number[] | null; dk?: number; mk?: boolean; lf?: boolean; sg?: number };

/** What the root net (rootnet.ts, in the add-on) reads from surfaceRoots: the trunk, its lobes and figures, and the
 * three ways surfaceRoots draws a root's rows. */
export interface NetContext { F: NonNullable<Stem['form']>; d: number; tr: Stem; lobes: number[][]; rb: number; nets?: NetInfo; stems: Stem[]; c0: V; bin: V; R0: number; k: number; hiF: number; hv: number; deep: number; boleBark: (rows: RootRow[], rho0: number) => boolean; fitDraw: (rows: RootRow[]) => number; draw: (rows: RootRow[], nxo?: number) => number }

/** The tree's features that live in @foliage/core/extras (registered by it; T-922): the root net (structure.rootNet),
 * stilt roots (structure.roots), leaf rosettes (foliage.rosette) and smoke plumes (foliage.haze), each on a few plants. */
export interface TreeAddOn {
  net?: (c: NetContext) => void;
  netMains?: (tr: Stem, lobes: number[][], rb: number) => { rn: Random; ms: { a: number; w: number; lobe: boolean }[]; rhos: number[]; hiR: number };
  collarCreases?: (st: Stem, lobes: number[][], rb: number, step: number) => number[][];
  /** A root net's pocket between two roots on the bole (see barkMesh): the vertex's occlusion. */
  netPocket?: (b: MeshBuilder, id: number, lob: { rb: number }, la: number[], j: number, radial: number, p: V, onGround: boolean, g: { rad: number }) => void;
  /** structure.roots (stilt roots), foliage.rosette (leaf rosettes) and foliage.haze (a smoke bush's plumes). */
  stilts?: (b: MeshBuilder, stems: Stem[], st: TreePlan, d: number, rng: Random) => void;
  rosettes?: (b: MeshBuilder, stems: Stem[], fo: Foliage, d: number, rng: Random) => void;
  smokePlume?: (b: MeshBuilder, r: Random, P: V, A: V, e1: V, e2: V, L: number, W: number, n: number, haze: number, phase: number, occ: (p: V) => number) => void;
  /** structure.fallen (T-933): bends and breaks the stems that would go into the ground once the tree is laid down (in
   * place), and returns what lays the grown geometry down with its root plate and pit. */
  fallen?: (stems: Stem[], st: TreePlan, rng: Random, d: number) => (g: PlantGeometry) => PlantGeometry;
}
/** Filled by @foliage/core/extras. */
export const treeAddOn: TreeAddOn = {};
/** The first field of a tree's or a bush's recipe whose feature is in the add-on, not loaded (null: none): a root net
 * (structure.rootNet) or stilt roots (structure.roots) on a tree, leaf rosettes (foliage.rosette) or smoke plumes
 * (foliage.haze) on either. */
export const treeAddOnField = (recipe: unknown): string | null => {
  const r = recipe as { kind?: unknown; structure?: { rootNet?: unknown; roots?: unknown; fallen?: unknown }; foliage?: { rosette?: unknown; haze?: unknown } } | null;
  if (r?.kind !== 'tree' && r?.kind !== 'bush') return null;
  const tree = r.kind === 'tree', on = (v: unknown) => Number(v) > 0;
  return tree && on(r.structure?.rootNet) && !treeAddOn.net ? 'structure.rootNet' : tree && on(r.structure?.roots) && !treeAddOn.stilts ? 'structure.roots'
    : tree && on(r.structure?.fallen) && !treeAddOn.fallen ? 'structure.fallen' : on(r.foliage?.rosette) && !treeAddOn.rosettes ? 'foliage.rosette' : on(r.foliage?.haze) && !treeAddOn.smokePlume ? 'foliage.haze' : null;
};
/** Whether a tree or bush recipe needs a feature of the add-on that is not loaded (see treeAddOnField). */
export const needsTreeAddOn = (recipe: unknown): boolean => treeAddOnField(recipe) !== null;
/** A tree add-on hook, or an Error naming the import to add (grow() says so up front, before anything is grown). */
const treeHook = <K extends keyof TreeAddOn>(key: K, field = 'structure.rootNet'): NonNullable<TreeAddOn[K]> => {
  const h = treeAddOn[key];
  if (!h) throw new Error(needsExtras(field));
  return h as NonNullable<TreeAddOn[K]>;
};

export interface NetInfo { main: number[]; forks: number[][]; ends: number[]; fused: number; high: number; gap: number; joins: number[]; cross: number[][]; tris?: number; segs: { gen: number; parent: number; at: number; fused: boolean; rows: number[][]; into?: number[] }[] }

/** For tests (kept out of the grown path, so no page carries it): a root net's collar creases at full detail, [angle in
 * plan (x, z), half-width (rad), height (m), depth, the two main roots' angles in plan] (see collarCreases). */
export function collarInfo(st: TreePlan, rng: Random): number[][] {
  const tr = skeleton(st, rng)[0], { lobes, rb } = rootLobes(tr), bin = cross(tr.tan[0], tr.ref[0]);
  const plan = (a: number) => { const o = add(scale(tr.ref[0], Math.cos(a)), bin, Math.sin(a)); return Math.atan2(o[2], o[0]); };
  return treeHook('collarCreases')(tr, lobes, rb, (Math.PI * 2) / Math.max(3, sidesAt(tr, 1))).filter((c) => c[3] > 0).map(([a, w, hc, dp, a0, a1]) => [plan(a), w, hc, dp, plan(a0), plan(a1)]);
}

/** What growTree returns besides the geometry: the stems' counts, for tests. */
export interface TreeInfo {
  stems: { level: number; radial: number; base: V; minY: number; dir: V; r0: number }[];
  /** Bark by branch level: [triangles, stems drawn, ring sides summed, length segments summed, sides of open tips]. */
  bark: number[][];
  /** The surface roots' ridges against the trunk (see surfaceRoots): [how far the worst ridge would stand off the
   * bole before it is fitted, and after], in base radii; 0 is on or inside the trunk's surface. */
  rootFit: number[];
  /** structure.rootNet's roots (see NetInfo). */
  net: NetInfo;
}

/** Grows a tree or a bush (see the method at the top of this file). */
export function growTree(st: TreePlan, fo: Foliage, detail: number, rng: Random, season = SUMMER, stems = skeleton(st, rng), tally?: number[][], fit?: number[], nets?: NetInfo): PlantGeometry {
  const d = clamp(detail, 0, 1);
  // (structure.fallen: a windthrown tree, laid down in the add-on, tree-extras.ts)
  const fall = st.fallen && !st.bush ? treeHook('fallen', 'structure.fallen')(stems, st, rng.fork('fallen'), d) : 0;
  const crown = crownOf(stems);
  // (structure.dieback: the leaves and flowers go on the living stems only; a crown dead throughout carries none)
  const live = stems.filter((s) => !s.dead);
  if (live.length < stems.length && !live.some((s) => s.level)) fo = { ...fo, leavesPerBranch: 0, rosette: 0 };
  // (and the outline's low form, crossSection's `rough`: by gnarl, flare and girth, less on smooth bark, near none on a
  // slim or young trunk; the thick limbs take part of it)
  const calm = st.bark === 'papery' || st.bark === 'patchy', R0 = stems[0]?.form ? stems[0].radAt(0.25) : 0;
  const rough = st.bush ? 0 : 0.08 * clamp(0.35 + 0.6 * (st.gnarl ?? 0) + 0.5 * Math.max(0, st.flare - 0.25), 0, 1) * smooth(0.1, 0.45, R0) * (calm ? 0.35 : st.bark === 'smooth' ? 0.5 : 1);
  // (a smooth-, papery- or patchy-barked trunk's form, crossSection's `sleek`: full on a trunk past a pole's girth)
  const sleek = !st.bush && (calm || st.bark === 'smooth') ? smooth(0.06, 0.25, R0) : 0;
  for (const s of stems) {
    if (s.form) s.sleek = sleek;
    if (st.bush) s.bushy = true;
    if (s.form) s.rough = rough;
    else if (s.level === 1 && s.tier === 1 && s.sides >= 6) s.rough = 0.6 * rough;
  }
  const bb = barkMesh(stems, d, crown, fo.leavesPerBranch + (fo.rosette ?? 0) > 0 && (fo.evergreen || season < 0.75), st.bush?.thorns, tally, (fo.blossom ?? 0) >= 0.5, st.twigCards, st.flatTwigs);
  if (st.roots && !st.bush) treeHook('stilts', 'structure.roots')(bb, stems, st, d, rng.fork('roots'));
  if (!st.bush) surfaceRoots(bb, stems[0], stems, d, tally, fit, nets);
  // (a denser tree, more twigs and so more leaves, keeps its lower levels of detail as light as a plain one's: its
  // leaves thinned by most of the twigs it has over a plain three-level tree, by detail 0.4, and grown to keep the cover)
  const L = st.branches > 0 ? st.levels : 0, mult = Math.pow(st.branchDensity ?? 1, L) * (L >= 4 ? Math.max(1, 0.6 * (st.twigs4 ?? 4)) : 1) * (L >= 5 ? Math.max(1, 0.6 * (st.twigs5 ?? 3)) : 1);
  const lb = leafMesh(live, fo, d, crown, !!st.bush, season, d >= 1 || mult <= 1 ? 1 : Math.pow(mult, -0.75 * smooth(1, 0.4, d)), st.bush && envelopeFits(st.bush, st.height), st.bush?.shear);
  if (fo.rosette) treeHook('rosettes', 'foliage.rosette')(lb, live, fo, d, rng.fork('rosette'));
  const leaves = lb.build(), petals = blooms(live, fo, d, crown, rng, season, bb)?.build(), bark = bb.build();
  const all = petals ? [bark, leaves, petals] : [bark, leaves];
  // Height in the wind attribute: 0 at the ground, 1 at the highest vertex.
  let maxY = bb.tipTop ?? 0;
  for (const m of all) for (let i = 1; i < m.positions.length; i += 3) maxY = Math.max(maxY, m.positions[i]);
  for (const m of all) {
    for (let v = 0; v < m.positions.length / 3; v++) m.wind[v * 4] = clamp(m.positions[v * 3 + 1] / (maxY || 1), 0, 1);
    // (petals carry their own occlusion, kept above the petal shader's wilting threshold)
    if (m !== petals) shadeOcclusion(m, crown, st.bush?.shear ? envelopeFits(st.bush, st.height).q : undefined);
  }
  if (bb.collarEdges?.length) collarEdgeOcclusion(bark, bb.collarEdges);
  const g = assemble({ bark, ...(leaves.indices.length ? { leaves } : {}), ...(petals?.indices.length ? { petals } : {}) });
  return fall ? fall(g) : g;
}

/** growTree and the stems' counts, for tests (kept apart so a page that only grows plants does not carry it). */
export function growTreeWithInfo(st: TreePlan, fo: Foliage, detail: number, rng: Random, season = SUMMER): { geometry: PlantGeometry; info: TreeInfo } {
  const d = clamp(detail, 0, 1), stems = skeleton(st, rng);
  const info: TreeInfo = {
    stems: stems.map((s) => ({ level: s.level, radial: sidesAt(s, d), base: s.pos[0], minY: Math.min(...s.pos.map((p) => p[1])), dir: s.tan[0], r0: s.rad[0] })),
    bark: [],
    rootFit: [0, 0],
    net: { main: [], forks: [], ends: [], fused: 0, high: -Infinity, gap: -Infinity, joins: [], cross: [], segs: [] },
  };
  return { geometry: growTree(st, fo, detail, rng, season, stems, info.bark, info.rootFit, info.net), info };
}
