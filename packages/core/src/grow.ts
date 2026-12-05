// grow(): a recipe in, plain geometry out. Dispatches on the plant's kind.
//
// Trees grow from tree.ts (after Weber and Penn 1995), grass from grass.ts (Jahrmann and Wimmer 2017), ferns from
// fern.ts (a parametric L-system after Prusinkiewicz and Lindenmayer 1990) and flowers from flower.ts (Vogel 1979
// phyllotaxis). Bushes grow from tree.ts too, through bushPlan below: a bush is a tree with several stems from the
// ground instead of one trunk, its branching laid low and dense, pruned to a crown envelope.
import { createRandom } from './random';
import { assemble, type MeshData, type PlantGeometry } from './geometry';
import { growTree, leafSeason, needsTreeAddOn, treeAddOnField, SUMMER, type TreePlan } from './tree';
import { smooth } from './kit';
import { growGrass } from './grass';
import { growFern } from './fern';
import { growFlower } from './flower';
import { needsExtras, normalise, type BushStructure, type Kind, type Recipe } from './recipe';
import type { Random } from './random';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A bush recipe's few fields as the tree generator's: `stems` stems from the root crown (no trunk), branching from
 * low down, `density` setting how many side shoots and twigs there are, the whole pruned to the `envelope`
 * (Weber and Penn's pruning). Stems are thin for their height, as shrub stems are, unless `stemRadius` is set; a bush
 * may take the tree's `levels`, `branchDensity`, `fineTwigs` and `twigs4`, so a cluster crown of sub-twigs fills it.
 */
export function bushPlan(b: BushStructure): TreePlan {
  // (a standard: `height` is the whole plant's, the head as tall as what the clear stem leaves, and branched as six stems)
  const S = b.standard ?? 0, H = S > 0 ? Math.max(0.1, b.height - S) : b.height, d = b.density;
  return {
    height: H, trunkRadius: b.stemRadius || 0.006 + 0.014 * H, flare: 0, wander: 0.6, bareTrunk: b.bareStem || 0.1, fork: 0, shape: 3,
    branches: Math.round((S > 0 ? 6 : b.stems) * lerp(1.5, 3.5, d)), branchAngle: lerp(55, 40, d), angleVary: 18, branchLength: lerp(0.4, 0.55, d),
    sideBranches: Math.round(lerp(2, 6, d)), sideAngle: 48, sideLength: 0.55, twigs: Math.round(lerp(1, 5, d)), twigLength: 0.5, levels: b.levels ?? 3,
    branchDensity: b.branchDensity, fineTwigs: b.fineTwigs, twigs4: b.twigs4,
    curve: 0, curveBack: 15, curveVary: 45, droop: b.droop, lightPull: 0.45, thinning: 0.85, taper: 0.9, whorl: 0, weep: b.weep, twist: 0, flute: 0, gnarl: 0, flatTop: 0,
    bush: { stems: b.stems, spread: b.spread, envelope: b.envelope, length: b.length ?? 3, shear: b.shear, canes: b.canes, thorns: b.thorns, standard: b.standard },
  };
}

/** A low plant's leaves through the year (herbs turn and brown but keep them): the season's code on each tint. */
function herbLeaves(m: MeshData | undefined, season: number) {
  if (m?.tint && season !== SUMMER) for (let i = 0; i < m.tint.length; i++) m.tint[i] = leafSeason(season, 2, m.tint[i], 0.5)[1];
}

/**
 * Grows a plant from a recipe (filled with defaults first). The same recipe always gives byte-identical buffers.
 * `season` and `age` (see docs/RECIPE.md) only scale and threshold: each leaf's and branch's times are seeded, so
 * scrubbing either dial morphs the plant without redrawing any random choice. At summer (0.25) and age 1 every
 * buffer is exactly what the recipe alone grows.
 */
export function grow(recipe: Recipe): PlantGeometry {
  // (a kind whose code is in the add-on, not loaded: say which import is missing, before anything else is done)
  const kind = (recipe as { kind?: unknown } | null)?.kind;
  if (typeof kind === 'string' && (EXTRA_KINDS as readonly string[]).includes(kind) && !GROWERS[kind as Kind]) throw new Error(needsExtras(`kind "${kind}"`));
  // (a tree's or bush's feature whose code is in the add-on: root net, stilt roots, rosettes, smoke plumes; T-922)
  const field = treeAddOnField(recipe);
  if (field) throw new Error(needsExtras(field));
  const r = normalise(recipe), g = growHost(r);
  if (!r.epiphytes?.length) return g;
  // (a host's epiphytes, grown on it after: moss, hanging moss, climbers; see vine.ts, in the add-on)
  if (!epiphyteGrower) throw new Error(needsExtras('epiphytes'));
  return epiphyteGrower(g, r, r.detail ?? 1, r.season ?? SUMMER);
}

/** The kinds whose generators are in @foliage/core/extras. */
export const EXTRA_KINDS = ['rock', 'log', 'fungus', 'litter', 'palm', 'bamboo', 'succulent', 'vine', 'aquatic'] as const;

/** An add-on kind's generator: the normalised recipe, its detail, seeded random, season, and the age scale `young`
 * (young(lo, k): lo at age 0 rising to 1 at age 1 by the power k). */
export type Grower = (r: Recipe, detail: number, rng: Random, season: number, young: (lo: number, k: number) => number) => PlantGeometry;
const GROWERS: Partial<Record<Kind, Grower>> = {};
let epiphyteGrower: ((host: PlantGeometry, r: Recipe, detail: number, season: number) => PlantGeometry) | undefined;

/** Registers an add-on kind's generator (done by @foliage/core/extras). Registering again replaces it with the same. */
export function registerGrower(kind: Kind, grower: Grower) { GROWERS[kind] = grower; }
/** Registers the epiphytes' generator (done by @foliage/core/extras). */
export function registerEpiphytes(grower: typeof epiphyteGrower) { epiphyteGrower = grower; }
/** Whether a recipe (a plant's) needs code from @foliage/core/extras that is not loaded: its kind, or its epiphytes. */
export function needsAddOn(recipe: unknown): boolean {
  const r = recipe as { kind?: unknown; epiphytes?: unknown[] } | null;
  return (typeof r?.kind === 'string' && (EXTRA_KINDS as readonly string[]).includes(r.kind) && !GROWERS[r.kind as Kind]) || (!!r?.epiphytes?.length && !epiphyteGrower) || needsTreeAddOn(r);
}

function growHost(r: Recipe): PlantGeometry {
  const rng = createRandom(r.seed).fork(r.kind);
  const detail = r.detail ?? 1, season = r.season ?? SUMMER, age = r.age ?? 1;
  // (ages: a young plant is smaller, its trunk slender for its height; 1 is the recipe as written)
  const young = (lo: number, k: number) => (age < 1 ? lerp(lo, 1, Math.pow(age, k)) : 1);
  // (the year's arc for low plants: 0 in early spring rising to 1 by summer, and the slide from late summer to winter)
  const spring = smooth(0, SUMMER, season), fall = (a: number, b: number) => smooth(a, b, season);
  switch (r.kind) {
    case 'tree': case 'bush': {
      const plan: TreePlan = r.kind === 'tree' ? { ...r.structure, bark: r.surface?.barkType } : bushPlan({ ...r.structure, height: r.structure.height * young(0.2, 0.8) });
      if (age < 1) {
        if (r.kind === 'tree') { plan.height *= young(0.12, 0.8); plan.branchLength *= young(0.55, 1); plan.bareTrunk *= young(0.5, 1); }
        plan.trunkRadius *= young(0.05, 1.5);
        plan.age = age;
      }
      // (a seedling's leaves are smaller too)
      return growTree(plan, age < 1 ? { ...r.foliage, leafSize: r.foliage.leafSize * young(0.4, 1) } : r.foliage, detail, rng, season);
    }
    case 'grass': {
      const g = { ...r.structure };
      if (season !== SUMMER || age < 1) {
        // (spring: short and green; late summer: seed heads; autumn into winter: straw, shorter, flattened)
        g.height *= young(0.25, 1) * lerp(0.55, 1, spring) * (1 - 0.3 * fall(0.6, 1));
        g.dryness = lerp(g.dryness * spring, 1, fall(0.38, 0.85));
        g.lean = Math.min(1, g.lean + 0.5 * fall(0.6, 1));
        g.seedHeads = Math.round(g.seedHeads * smooth(0.6, 1, age) * (smooth(0.1, SUMMER, season) + 0.6 * fall(0.3, 0.5)));
      }
      return growGrass(g, detail, rng);
    }
    case 'fern': {
      const f = { ...r.structure };
      if (f.seasonal && season !== SUMMER) {
        // (fiddleheads unfurl through the spring; in winter the fronds brown and fall flat)
        f.unfurl = lerp(0.04, f.unfurl >= 0.999 ? 1.33 : f.unfurl, smooth(0.02, 0.22, season));
        f.arch = lerp(f.arch, 1, fall(0.7, 1));
        f.spread = lerp(f.spread, 1, fall(0.7, 1));
      }
      f.frondLength *= young(0.25, 0.8);
      const geo = growFern(f, r.foliage, detail, rng);
      if (f.seasonal) herbLeaves(geo.parts.leaves, season);
      return geo;
    }
    // (the add-on kinds: rocks, logs, mushrooms, litter, palms, bamboo, cacti; see extras.ts)
    case 'rock': case 'log': case 'fungus': case 'litter': case 'palm': case 'bamboo': case 'succulent': case 'vine': case 'aquatic': {
      const grower = GROWERS[r.kind];
      if (!grower) throw new Error(needsExtras(`kind "${r.kind}"`));
      return grower(r, detail, rng, season, young);
    }
    default: {
      const f = { ...r.structure };
      // (a closed bud in spring, open by summer; after it the petals droop, brown and drop, leaving the seed head,
      // gone by winter; growFlower shapes the bud and the wilt, these only size the plant)
      const bud = season < SUMMER ? 1 - smooth(0.06, SUMMER - 0.03, season) : 0, wilt = fall(0.3, 0.6), drop = fall(0.45, 0.8);
      const bloom = 1 - drop;
      if (season !== SUMMER) {
        f.petalLength *= lerp(1, 0.55, bud) * (1 - 0.2 * wilt);
        f.stemHeight *= lerp(1, 0.6, bud) * (1 - 0.6 * fall(0.75, 1));
      }
      f.stemHeight *= young(0.3, 1);
      const geo = growFlower(f, r.foliage, detail, rng, bud, wilt, drop);
      herbLeaves(geo.parts.leaves, season);
      return bloom < 0.02 && f.headType !== 'daisy' ? assemble({ ...geo.parts, petals: undefined }) : geo;
    }
  }
}
