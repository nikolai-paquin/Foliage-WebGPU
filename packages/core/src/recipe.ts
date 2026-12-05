// The recipe: a small JSON description of a plant (under 2 KB), versioned, with a seed and four layers.
//   structure  how it branches; each kind of plant has its own fields here
//   foliage    its leaves
//   surface    its colours
//   motion     how it answers the wind
// Every field is described once, in the schema below. The defaults, the validator, normalise() and the studio's
// sliders are all read from that schema, so a new field is added in one place (plus docs/RECIPE.md).

export const RECIPE_VERSION = 1;
export const KINDS = ['tree', 'bush', 'grass', 'fern', 'flower', 'rock', 'log', 'fungus', 'litter', 'palm', 'bamboo', 'succulent', 'vine', 'aquatic'] as const;
export type Kind = (typeof KINDS)[number];
export const LAYERS = ['structure', 'foliage', 'surface', 'motion'] as const;
export type Layer = (typeof LAYERS)[number];

/** One recipe field: what it is called, what it holds and its allowed range. Also drives a slider in the studio. */
export interface FieldSpec {
  key: string;
  /** 'number' any decimal; 'int' a whole number; 'colour' a '#rrggbb' string; 'enum' one of `options`; 'bool' true or false. */
  type: 'number' | 'int' | 'colour' | 'enum' | 'bool';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** The choices of an 'enum' field. */
  options?: readonly string[];
  /** An 'enum' that was once a whole number: an index into `options` is accepted too (normalise() names it). */
  legacy?: boolean;
  default: number | string | boolean;
}

/** Per level L = 2..5: where on the parent its children start and stop (start{L}, end{L}), their radius as a share of
 * the pipe model's (thick{L}), zig-zag per segment (crook{L}, degrees), extra upward turn (upturn{L}, 0..1), angle
 * variation (vary{L}, a multiple of angleVary) and, from level 3, angle{L} (degrees; 0: as the level above). */
export type PerLevel = { [K in `${'start' | 'end' | 'thick' | 'crook' | 'upturn' | 'vary' | 'angle'}${2 | 3 | 4 | 5}`]?: number };
export interface TreeStructure extends PerLevel {
  height: number; trunkRadius: number; flare: number; wander: number; bareTrunk: number; fork: number; shape: number;
  branches: number; branchAngle: number; angleVary: number; branchLength: number;
  sideBranches: number; sideAngle: number; sideLength: number; twigs: number; twigLength: number; levels: number;
  curve: number; curveBack: number; curveVary: number; droop: number; lightPull: number; thinning: number; taper: number;
  /** Main branches per whorl (0: one at a time, spiralling); a conifer sets them in rings round its leader. */
  whorl: number;
  /** 0..1: how strongly the finest branches hang straight down under their weight (a weeping willow near 1). */
  weep: number;
  /** Trunk form, 0..1 each (0 a plain round trunk): spiral grain (the trunk's lobes and the bark's furrows wind round
   * it with height), fluting (a lobed cross-section, strongest at the base), gnarl (bulges, kinks, burls). */
  twist: number; flute: number; gnarl: number;
  /** 0..1: branches level out after they leave their parent, so the crown spreads in flat layers (umbrella acacia). */
  flatTop: number;
  /** 0.5..3: multiplies the branch count at every level (leaves follow the twigs, so a denser crown is fuller too). */
  branchDensity?: number;
  /** 0..1: short leafless twiglets along the finest stems, so a bare or open crown reads twiggy. */
  fineTwigs?: number;
  /** 0..1: the share of leaf-bearing sub-twigs (levels 4 and 5) in a leafy crown that are not built as tubes, their
   * cluster cards' painted stems standing for them, so the triangles go to more cards (0: every one built). */
  twigCards?: number;
  /** 0 or 1: in a leafy crown, one-segment twigs and sub-twigs are one flat triangle facing out of the crown, not a
   * three-sided spike (a third of the triangles). */
  flatTwigs?: number;
  /** Trunk profile, 0..1 each: `bole` holds the trunk nearly cylindrical up its bare length and tapers it only where
   * the limbs leave (0: one even cone from foot to tip); `swell` bulges the bare trunk into a barrel (a baobab). */
  bole?: number; swell?: number;
  /** 0..1: a vase (an American elm): the trunk ends a little above its bare bole and the scaffold limbs all leave
   * from that short zone, so a few long co-dominant limbs rise from the bole's top instead of one central stem. */
  vase?: number;
  /** 0..1: plank buttresses, thin upright fins standing out from the foot of the trunk (5 to 8 of them), reaching
   * up to about 5 trunk radii up it and 3 out from it at 1 (kapok, ceiba, tropical figs). */
  buttress?: number;
  /** Stilt (prop) roots: how many arch from the lower trunk to the ground, where they leave it (share of the height)
   * and how far out they land (share of the height); rootLimbs, the share instead dropped straight down from the limbs. */
  roots?: number; rootHeight?: number; rootSpread?: number; rootLimbs?: number;
  /** 0..2: surface roots, each rising as a buttress ridge on the bole, running along the ground and sinking under it
   * while thick; none on a slim trunk, else three or more (1: as many and as long as the trunk's girth and flare give;
   * 0: none). Not on buttressed or stilted trees. */
  surfaceRoots?: number;
  /** 0..1: the surface roots as a spreading net (a maple's or a plane's foot): four to six heavy roots the bole flares
   * into, tapering fast and under the soil within about 3.4 trunk radii, forking once or twice by the pipe model, some
   * ending in a neighbour, each bending down into the soil while still thick; their bark carried on from the bole's.
   * 0: the plain roots of `surfaceRoots`. */
  rootNet?: number;
  /** 0..1: a fluted foot (a redwood's or a bald cypress's): the bole widens in a straight cone to about twice its width
   * at the ground in 9 to 14 broad ribs of uneven width parted by deep narrow grooves running well up the trunk, still
   * wide where the ground cuts across them; no separate roots. 0: none. */
  fluteFoot?: number;
  /** Trunk form, 0..1 each, shapes a bark cannot draw (0: none; see crossSection in tree.ts). `sinew`, for smooth-barked
   * boles (beech, plane, gum, birch): long broad swells running up the trunk into the big limbs, an oval section turning
   * with height, and two to five uneven wrinkle arcs under the lowest big limb's collar; the trunk takes up to 28 sides.
   * `ridge`, for deeply furrowed boles (redwood, pine, bald cypress): six to fourteen long, wandering vertical
   * ridges breaking the lower bole's outline, fading with height and girth, along a fluted foot's ribs. `plates`, for
   * smooth and patchy boles: unequal low bosses and shallow dished hollows 25 to 50 cm across, 2 to 4% of the radius at 1,
   * so the outline is not a plain tube; the trunk takes up to 36 sides, its rings spaced wider to pay for them. */
  sinew?: number; ridge?: number; plates?: number;
  /** Damage, 0 off (see the end of skeleton in tree.ts): `snap` the share of the height at which the trunk is broken
   * off, everything above gone and the end splintered; `dieback` the share of the crown, from the top and the branch
   * tips inward, that is dead (bare, its twigs gone); `stubs` the share of main branches broken off short. */
  snap?: number; dieback?: number; stubs?: number;
  /** 0..1, 0 off: a windthrown tree lying on the ground (T-933; in the add-on, tree-extras.ts), how far it has settled:
   * low, the trunk held up on its crown; 1, lying on the ground. Fallen a seeded way, the root plate torn up on edge. */
  fallen?: number;
  /** Levels 4 and 5 (sub-twigs): count per parent and length share; angle3..5 (0: as the level above). */
  twigs4?: number; twigLength4?: number; twigs5?: number; twigLength5?: number;
  /** Per level L = 2..5: where on the parent its children start and stop (start{L}, end{L}), their radius as a share of
   * the pipe model's (thick{L}), zig-zag per segment (crook{L}, degrees), extra upward turn (upturn{L}, 0..1) and
   * angle variation (vary{L}, a multiple of angleVary). */
}
/** A bush's crown envelope: where its stems are pruned back to (Weber and Penn 1995's pruning envelope). */
export type BushEnvelope = 'round' | 'spreading' | 'upright' | 'ball' | 'box' | 'cone' | 'hedge';
export const BUSH_ENVELOPES: readonly BushEnvelope[] = ['round', 'spreading', 'upright', 'ball', 'box', 'cone', 'hedge'];
/** A bush (see docs/RECIPE.md): besides its own fields it may take the tree's `levels`, `branchDensity`, `fineTwigs`
 * and `twigs4`; `stemRadius` (m, 0 by height), `shear` (a clipped shape's outer skin of leaf clusters, 0..1), `canes`
 * (long stems arching over to the ground, 0..1) and `thorns` (per metre of bark). */
export interface BushStructure { height: number; stems: number; spread: number; envelope: BushEnvelope; density: number; droop: number; weep: number; length?: number; levels?: number; branchDensity?: number; fineTwigs?: number; twigs4?: number; stemRadius?: number; shear?: number; canes?: number; thorns?: number;
  /** Round 25: the share of each stem's foot left bare of side shoots (0 the usual tenth), and a standard's clear stem in
   * m: the envelope lifted that high on one bare stem (0 none). */
  bareStem?: number; standard?: number }
export interface GrassStructure {
  patchRadius: number; density: number; height: number; heightVary: number; width: number; lean: number; curl: number;
  clumping: number; seedHeads: number; dryness: number;
  /** Seed heads: 0 a loose panicle .. 1 a dense spike (ripening to straw); and their spikelets' size, a multiple. */
  spike: number; spikeletSize: number;
  /** Seed heads arching over, their plume hanging from the bend (0 upright .. 1). */
  plume: number;
  /** The seed head's form: 'panicle' (spikelets), 'ear' (a cereal's four-rowed ear of grain), 'feathery' (a silky
   * plume of fine hairs) or 'club' (a cattail's smooth brown cylinder); 'millet' (a heavy nodding cylinder), 'cob'
   * (maize: a stout stalk, ears in husks with silk, a tassel) or 'tuft' (cotton grass's soft white ball); the awns'
   * length as a share of an ear; leaves up each flowering stalk (broad ones for millet and cob). */
  head: 'panicle' | 'ear' | 'feathery' | 'club' | 'millet' | 'cob' | 'tuft'; awns: number; culmLeaves: number;
  /** Flowering stalks and plume hairs swept one way (+x), as by a steady wind (0..1; feather grass). */
  sweep?: number;
  /** T-992: a feathery plume's hairs hang down and to one side and are hair-fine, a common reed's soft, nodding,
   * one-sided panicle (0..1, default 0). */
  silk?: number;
  /** T-1005: a `club` head drawn as a cattail stands: a round, domed, velvety head about 2.5 cm thick at every detail,
   * a stout round stalk and a thin spike above (0..1, default 0). */
  velvet?: number;
  /** T-1008: a `club` head drawn as a club-rush's: a stout round stem running on above as a bract, a cluster of round
   * brown spikelets set on it below the bract, all rigid (0..1, default 0). */
  clusterHead?: number;
  /** T-1005: a `cob`'s leaves arch up and droop past their middle, lit on both sides, and its tassel is slender
   * hanging spikes (0..1, default 0). */
  archLeaf?: number;
  /** Blades all leaning one way (+x), so the tuft cascades to one side (0..1; Hakone grass). */
  flow?: number;
  /** A panicle with culm leaves: spikelets widened into plump hanging lockets (0..1; quaking grass). */
  locket?: number;
  /** Above 0, a moss cushion: a domed mound this high (a share of the radius), furred with very short shoots. */
  cushion: number;
}
export interface FernStructure {
  fronds: number; frondLength: number; arch: number; pinnaePairs: number; pinnaLength: number; pinnaAngle: number;
  taper: number; bipinnate: number; unfurl: number; spread: number;
  /** Whether the recipe's `season` drives the fronds: fiddleheads unfurling in spring, brown and collapsed in winter. */
  seasonal: boolean;
  /** The bare stalk's share of a frond; whether fronds are undivided straps (one card each); a trunk's height (m). */
  stipe: number; simple: boolean; trunk: number;
  /** Jointed stems instead of fronds (horsetail): internodes per stem, 0 off. */
  joints: number;
  /** (optional in code that builds a structure itself, as palm.ts does; normalise fills them, all off by default)
   * Posture: the blade bent over toward horizontal on an erect stipe (0..1); pinnae turned about their axes and
   * drooping at the tip (0..1). A colony scattered from a creeping rhizome (0..1, the patch's radius in fronds'
   * lengths); the oldest share dead (0..1); young fronds still rolled as croziers in the middle (count); the fertile
   * share (of the blade's top pinnae, or of jointed stems); dark wiry costae with fan pinnules (maidenhair); an
   * undulating margin on undivided fronds (0..1); whorls of jointed stems as flat leaf cards. */
  bladeTilt?: number; pinnaDroop?: number; waist?: number; colony?: number; dead?: number; crosiers?: number; fertile?: number;
  wiry?: boolean; wave?: number; whorlCards?: boolean;
  /** Separate fertile fronds in the middle: stiff, upright, cinnamon-brown and beaded, no green blade (count; 0 none). */
  fertileFronds?: number;
}
export type HeadType = 'daisy' | 'cup' | 'bell' | 'umbel';
export const HEAD_TYPES: readonly HeadType[] = ['daisy', 'cup', 'bell', 'umbel'];
/** The bark's pattern (surface.barkType): each its own height function in @foliage/three's bark painter. */
export type BarkKind = 'furrowed' | 'plated' | 'papery' | 'smooth' | 'stringy' | 'patchy' | 'charred' | 'weathered';
export const BARK_KINDS: readonly BarkKind[] = ['furrowed', 'plated', 'papery', 'smooth', 'stringy', 'patchy', 'charred', 'weathered'];
export interface FlowerStructure {
  stems: number; stemHeight: number; headType: HeadType; petalCount: number; petalLength: number; petalWidth: number;
  petalCurl: number; headSize: number; basalLeaves: number;
  /** Bells per stem (0: by height); `spire` 0..1: the bell raceme stands upright (0.5) and all round (1);
   * `leafRise` −1..1: leaves flat on the ground (−1) or climbing the stem (above 0); `leafScale` their size. */
  flowers: number; spire: number; leafRise: number; leafScale: number;
  /** 1..3: petal colours in the clump, stem by stem (surface.petal, it with red and blue swapped, and it paled). */
  colours: number;
  /** Head nod (degrees, the stem's top bending over); a cup's trumpet (`corona`, a share of the petal length), its
   * `tubeFlare` and `frill`; a double flower's petal rings (`whorls`, 0 single); an umbel's rays' own umbels. */
  nod: number; corona: number; tubeFlare: number; frill: number; whorls: number; umbellets: number;
  /** An umbel's involucre: this many forked bracts in a ruff under it (wild carrot's), 0 none. */
  bracts: number;
  /** Plant structure (docs/RECIPE.md): stem radius (0 by height) and S-bend, the stems' spacing (0 by height), side
   * shoots per stem, stem leaves and their taper, the share of buds and seed heads and a bud's nod, a dark petal base,
   * stamens, and a double flower's fill into a ball. */
  stemRadius: number; bend: number; spacing: number; branches: number; stemLeaves: number; leafTaper: number;
  buds: number; seedHeads: number; budNod: number; blotch: number; stamens: number; fill: number;
  /** Degrees: the clump turned about its foot, so a single big head (a sunflower's) faces the chosen way. */
  facing: number;
  /** A double's petals rolled into tubes (`quill` 0..1) and jittered (`ruffle` 0..1); seeds in a spent head's clock;
   * leaflet pairs cut from each leaf (`leafDivide`, a feathery leaf). */
  quill: number; ruffle: number; clock: number; leafDivide: number;
  /** A `bell` built as a closed tube (`tube` 0..1, the share of its length split into lobes; 0 the ring of tepals),
   * its lower lobes drawn into a longer lip (`lip` 0..1); `blotch` then spots its throat. */
  tube: number; lip: number;
  /** A double's outer rings curving up and in to close a globe (0..1). */
  globe: number;
  /** A `cup`'s outer whorl curled down (`falls` 0..1) and its inner one held upright (an iris's falls and standards);
   * a `daisy`'s disc raised into a cone, this many disc radii high on top of its usual dome (`cone` 0..3, echinacea). */
  falls: number; cone: number;
  /** A `bell` raceme's colour running from `centre` at its foot to `petal` at its tip (`ombre` 0..1, a red-hot poker). */
  ombre: number;
  /** Dense small florets (round 25): `florets` per head replace the head with tiny star florets packed over a spike
   * (`bell`) or a dome .. ball (`umbel`, by `spire`), `spiky` closing them into points, `inner` the share toward the
   * head's middle (a spike's tip) in `centre`; `skirt` a bell's inner corolla in `centre` under flared sepals;
   * `irregular` an orchid's or a bird-of-paradise's flower; `bowl` stands a daisy's rays up into stiff pointed bracts;
   * `buttons` small button heads in place of its disc; `leafStalk` lifts basal leaves on bare stalks. */
  florets: number; spiky: number; inner: number; skirt: number; irregular: 'none' | 'orchid' | 'beak'; bowl: number; buttons: number; leafStalk: number;
}
/** Rocks (rock.ts): one stone or many (`count` within `spread` m), each a noisy blob `size` m across, `height` and
 * `elongation` its proportions, cut by `facets` planes up to `cutDepth` deep, `smoothing` after, `strata` ledges,
 * sunk `sink` of its height, leaning `lean` degrees; `subdiv` the mesh's fineness. `form` picks the build (see docs/RECIPE.md);
 * `beds`, `joints` and `dip` lay out an outcrop's or wall's blocks, `wear` rounds angular edges, `tintVary` varies
 * each stone's tone. */
export interface RockStructure { form: 'boulder' | 'block' | 'slab' | 'pillar' | 'outcrop' | 'wall' | 'heap' | 'bed' | 'slabs' | 'steps' | 'scree' | 'tower' | 'mound' | 'crystals' | 'druse'; beds: number; joints: number; dip: number; wear: number; tintVary: number; size: number; height: number; elongation: number; roughness: number; facets: number; cutDepth: number; smoothing: number; strata: number; sink: number; lean: number; count: number; spread: number; sizeVary: number; subdiv: number; stack?: number; prism?: number; path?: number; point?: number;
  /** Round 25: large flat broken faces cut after the smoothing, their hollowing (conchoidal), a boulder split in two (gap, share of its size). */
  fracture?: number; conch?: number; split?: number;
  /** T-916 crystals: the matrix's height (share of spread), how far down it the crystals reach, the share of broken points. */
  matrix?: number; cover?: number; broken?: number }
/** Logs and stumps (log.ts): see docs/RECIPE.md. */
export interface LogStructure { form: 'log' | 'stump' | 'pile' | 'limb' | 'sticks' | 'rootplate' | 'roots' | 'driftwood'; length: number; radius: number; taper: number; bend: number; endA: 'sawn' | 'broken' | 'worn'; endB: 'sawn' | 'broken' | 'worn'; hollow: number; stubs: number; sink: number; peel: number; flare: number; shoots: number; count: number; brackets: number; crook?: number; forks?: number; leafy?: number; heap?: number; flutes?: number; twist?: number; knots?: number; checks?: number; loops?: number;
  /** T-919: a fixed model made in Blender, as `<pack>/<id>` of a file assets/mesh/<pack>/<id>.glb (MESHES in
   * recipe-extras.ts), drawn in place of the grown geometry when the page has loaded it; 'none' or left out: grown. */
  mesh?: string }
/** Mushrooms (fungus.ts): see docs/RECIPE.md. */
export interface FungusStructure { form: 'cap' | 'bracket' | 'puffball'; capSize: number; capShape: 'convex' | 'flat' | 'funnel' | 'conical' | 'bell' | 'cylinder' | 'globe'; capDepth: number; stemHeight: number; stemWidth: number; bulb: number; ring: number; gills: number; spots: number; count: number; spread: number; lean: number; ageVary: number; irregular: number; habit: 'scattered' | 'tuft'; lobing: number; scales: number; scaleSize: number; scaleCurl: number; scaleZone: number; hymenium: 'gills' | 'ridges' | 'pores' | 'smooth'; club: number; stemSurface: 'smooth' | 'fibres' | 'net' | 'scales'; crown: number; ageing: number; host: number; circle?: number; wavy?: number; pits?: number; rosette?: number; zones?: number; rounded?: number }
/** Leaf litter (litter.ts): fallen leaves lying on the ground, as a `scatter` over `radius` m, a `drift` (a windrow
 * `stretch` times as long as wide) or a `pile` (a mound `height` m tall); see docs/RECIPE.md. */
export interface LitterStructure {
  form: 'scatter' | 'drift' | 'pile' | 'mat'; radius: number; leaves: number; height: number; stretch: number; clumping: number; edge: number; tilt: number; curl: number; green: number; brown: number; slide: number;
  /** Needles per fallen bundle (a pine's pair) and cones lying among them. */
  fascicle: number; cones: number;
  /** Thin dead twigs lying among the leaves. */
  twigs?: number;
  /** Round 25: thick cupped petals (0 flat cards), and a tumbleweed `ball` m across in place of the leaves (0 none). */
  thick?: number; ball?: number;
  /** A ground mat (form 'mat', mat.ts): its height at the middle (m), surface lumps, a cushion's dome, holes and
   * outlying islands, the cover's habit, and flowers and berries dotted over it. */
  depth?: number; lumps?: number; dome?: number; holes?: number; islands?: number; cover?: 'shoots' | 'tufts' | 'lying'; flowers?: number; berries?: number;
  /** A mat laid in overlapping patches (turf): 0..1, the body's shading and edge made the skin's, so patches meet unseen. */
  blend?: number;
}
/** Palms (palm.ts): a trunk `height` m (0: a trunkless rosette), leaning and bowing back up, swollen at its foot and
 * ringed; a crown of feather or fan fronds; a skirt of dead fronds and fruit. See docs/RECIPE.md. */
export interface PalmStructure { height: number; trunkRadius: number; lean: number; curve: number; swell: number; rings: number; fronds: number; frondLength: number; frondType: 'feather' | 'fan'; leaflets: number; leafletLength: number; leafletAngle: number; arch: number; spread: number; petiole: number; skirt: number; fruit: number; clump?: number; bottle?: number; plane?: number; fibre?: number; thatch?: number; bunches?: number; crownshaft?: number }
/** Bamboo (bamboo.ts): a clump of jointed culms with leafy side branches from the upper nodes. See docs/RECIPE.md. */
export interface BambooStructure { height: number; culms: number; radius: number; spread: number; arch: number; nodes: number; branches: number; branchLength: number; shoots: number; grove: number }
/** Cacti and succulents (succulent.ts): ribbed columns, barrels, pads or rosettes of thick leaves. See docs/RECIPE.md. */
export interface SucculentStructure { form: 'column' | 'barrel' | 'pads' | 'rosette'; height: number; radius: number; ribs: number; ribDepth: number; stems: number; arms: number; spread: number; spines: number; spineLength: number; leaves: number; leafWidth: number; leafThick: number; taper: number; flowers: number; fruit: number; spineCount: number; spineSpread: number; spineCurve: number; glochids: number; wool: number; tubercles: number; spoon: number; incurve: number; spots: number; stalk: number; edge: number; flare?: number; reach?: number;
  upright?: number; paddle?: number; finger?: number; lobes?: number; fork?: number; tipLeaves?: number; woody?: number; hair?: number; cover?: number; mast?: number; spire?: number }
/** Vines (vine-kind.ts): climbers on a support of their own, an invisible shape made in code: a `curtain` hanging from
 * a ledge, a `patch` on a wall, a `drape` between two anchors, a `runner` along the ground with fruit, a `trellis`.
 * The climber itself is named by the recipe's `epiphytes` entries. See docs/RECIPE.md. */
export interface VineStructure { form: 'curtain' | 'patch' | 'drape' | 'runner' | 'trellis'; width: number; height: number; heightB: number; strands: number; length: number; vary: number; sag: number; spread: number; fruit: number; fruitSize: number; fruitLength: number; ribs: number; leafSize: number; stalk: number; woody: number; posts: number; wires: number; strings: number; twine: number; tendrils: number }
/** Underwater plants and coral (aquatic.ts): kelp, seaweeds and milfoil, branching, table, brain and fan corals, sea
 * whips. See docs/RECIPE.md. */
export interface AquaticStructure { form: 'kelp' | 'weed' | 'coral-branch' | 'coral-brain' | 'coral-fan' | 'sponge' | 'anemone' | 'shells'; variant: 'giant' | 'bull' | 'wrack' | 'dulse' | 'lettuce' | 'milfoil' | 'fan' | 'whip' | 'boulder' | 'finger' | 'rod' | 'tube' | 'barrel' | 'leather' | 'mussel' | 'barnacle' | 'seagrass' | 'sugar' | 'oar' | 'sargassum' | 'elkhorn' | 'blade' | 'tree' | 'plate' | 'disc' | 'vase' | 'crust' | 'rope' | 'pen' | 'duster' | 'crinoid' | 'urchin' | 'star' | 'clam' | 'pillar'; height: number; stems: number; radius: number; blades: number; bladeLength: number; bladeWidth: number; crinkle: number; canopy: number; bulb: number; forks: number; plate: number; current: number; spread: number; polyp: number; tips: number; lobes?: number }
export interface StructureByKind { tree: TreeStructure; bush: BushStructure; grass: GrassStructure; fern: FernStructure; flower: FlowerStructure; rock: RockStructure; log: LogStructure; fungus: FungusStructure; litter: LitterStructure; palm: PalmStructure; bamboo: BambooStructure; succulent: SucculentStructure; vine: VineStructure; aquatic: AquaticStructure }

export interface Foliage {
  leafSize: number; leavesPerBranch: number; divergence: number; leavesPerNode: number; leafUp: number; leafDroop: number;
  leafScatter: number; fold: number; petiole: number; normalSpread: number;
  /** The painted leaf: its outline (0 ovate, 1 lanceolate, 2 lobed, 3 round, 4 needle), width over length,
   * toothed margin and lobes. Drawn by the leaf atlas painter in @foliage/three; the geometry does not use them. */
  leafShape: LeafShape | number; leafAspect: number; serration: number; lobes: number;
  /** The leaf look (see docs/RECIPE.md, foliage): edge, tip and base, asymmetry, leaflets of a compound leaf (0 by
   * shape), veins and their strength, gloss, fuzz (hairs: a velvet rim), thickness, cupping, size variation, blemishes, underside and new-growth
   * colours ('#000000': automatic / none), variegation, the arrangement preset and the leaf's angle to the twig (0
   * natural). */
  edge?: string; tip?: string; base?: string; asymmetry?: number; leaflets?: number; veins?: string; veinStrength?: number;
  gloss?: number; fuzz?: number; thickness?: number; cup?: number; sizeVary?: number; blemish?: number; underside?: string;
  newGrowth?: number; newGrowthColour?: string; variegation?: string; variegationColour?: string;
  arrangement?: string; leafAngle?: number;
  /** Trees and bushes: the share (0..1) of the foliage built as cluster cards, each one card showing a painted twig
   * of about `clusterSize` leaves in place of that many single leaf cards (fewer on the crown's outer shell). */
  cluster: number; clusterSize: number;
  /** Trees and bushes: keeps its leaves (needles) through the seasons instead of turning and dropping them. */
  evergreen: boolean;
  /** Trees and bushes: the share (0..1) of the painted leaves that are blossoms, in `surface.petal`. */
  blossom: number;
  /** Trees and bushes: fruit clusters hung from the twigs (count, radius m, fruits a cluster, how far they hang), in
   * surface.centre; panicles at the shoot tips (count, length m, width over length, florets, 0 upright .. 1 hanging), in
   * surface.petal; rosette: long leaves in a tuft at each finest stem's tip. Drawn in the petals part. */
  fruit?: number; fruitSize?: number; fruitCluster?: number; fruitDroop?: number;
  /** Trees and bushes: a fruit's length along its hang over its width, a multiple (a mango, a papaya); 1 round; above 3
   * a long thin pod (a catalpa's beans). */
  fruitLength?: number;
  panicles?: number; panicleLength?: number; panicleWidth?: number; panicleFlowers?: number; panicleHang?: number; rosette?: number;
  /** Trees and bushes, round 25: panicles as hazy plumes of hair-thin branchlets (a smoke bush's), 0 off; how open. */
  haze?: number;
  /** Rosette trees: the share of each finest stem below its rosette clothed in dead leaves, hanging down it, browned. */
  deadLeaves?: number;
  /** The panicles' shape (cone, dome, corymb, spike), a bare stalk under each (m), floret size (a multiple), the share
   * of heads in surface.centre instead (a second colour), and florets set along the last metres of the shoots instead. */
  /** Needle species, trees and bushes: the share of the outward-facing outermost shoots built as real needle geometry
   * (each needle a thin triangle round its twig) at detail 0.6 and up, and the needles' length in m (0: the species'
   * own). See docs/RECIPE.md. */
  needleShoots?: number; needleLength?: number;
  /** Needle species, trees and bushes: 0 the old cluster cards; above 0 the foliage is built as tufts (crossed needle
   * cards round each shoot, see docs/RECIPE.md), this many times the usual number of them. */
  tufts?: number;
  panicleShape?: string; peduncle?: number; floretSize?: number; flowerMix?: number; flowersAlong?: number;
  /** The painted cluster cells' layout: `twig` leaves along a shoot, `bunch` a rounded clump of leaves round a hidden twig, `spray` a flat fan of zig-zag twiglets with two ranks of small leaves. */
  clusterForm?: string;
  /** A scanned leaf pack the plant wants ('none', or one of LEAF_PACKS): CC0 leaf scans laid out to the leaf atlas
   * (assets/leaf/<name>/). The page loads it (@foliage/three loadLeafPack) and hands it to createPlant; without one
   * the painted atlas is drawn. */
  leafPack: LeafPack | 'none';
}
/** The scanned leaf packs under assets/leaf/ (scripts/leaf-pack.mjs, from CC0 ambientCG leaf sets). */
export const LEAF_PACKS = ['maple', 'oak', 'birch', 'beech', 'willow', 'broadleaf'] as const;
export type LeafPack = (typeof LEAF_PACKS)[number];
/** The painted leaf's outlines (foliage.leafShape). The first five keep the numbers they had (0..4), still accepted. */
export const LEAF_SHAPES = ['ovate', 'lanceolate', 'lobed', 'round', 'needle', 'palmate', 'white-oak', 'red-oak', 'cordate', 'ginkgo',
  'elliptic', 'linear', 'birch', 'holly', 'pinnate', 'palmate-compound', 'trifoliate', 'pine', 'scale', 'fir', 'spur', 'split'] as const;
export type LeafShape = (typeof LEAF_SHAPES)[number];
/** A leafShape (name, or an old whole number 0..4) as its index in LEAF_SHAPES. */
export const leafShapeIndex = (v: unknown): number => (typeof v === 'number' ? Math.min(4, Math.max(0, Math.round(v) || 0)) : Math.max(0, LEAF_SHAPES.indexOf(v as LeafShape)));
/** Whether a leafShape grows needles (narrow cards round the twigs): needle, pine, scale, fir, spur. */
export const isNeedle = (v: unknown) => { const i = leafShapeIndex(v); return i === 4 || (i >= 17 && i < 21); };
export const LEAF_ARRANGEMENTS = ['custom', 'alternate', 'opposite', 'whorled', 'spiral', 'tufted', 'pendulous'] as const;

export interface Surface {
  bark: string; leaf: string; leafVariation: number; barkRough: number; barkScale: number;
  /** The bark's pattern, its furrows' and accent colours, lichen on its ridges (0..1), its spiral (0..1). */
  barkType: BarkKind; barkDeep: string; barkAccent: string; lichen: number; barkTwist: number;
  /** Which scanned bark pack the plant wants (a bark type's name; 'none' keeps the procedural bark). The page loads
   * the pack (@foliage/three loadBarkPack) and hands it to createPlant; without one the procedural bark is drawn. */
  barkPack: BarkKind | 'none';
  /** 0..1: the share of the tree, from the top down by girth, wearing thin flaking upper-crown bark (a Scots pine's orange
   * upper trunk); drawn by the bark shader, no geometry reads it. */
  /** Flowers: the petals' colour and the flower centre's (disc florets, pistil); trees and bushes: the blossom's. */
  petal?: string; centre?: string;
  /** Grass only: a dry blade's and a ripe seed head's colour; and the seed heads' own colour (#000000, the default:
   * they take the straw's). */
  straw?: string; headColour?: string;
  /** The colour the leaves turn to in autumn, at its deepest (yellow on a birch, red-orange on a maple). */
  autumn: string;
  /** Rocks, logs and mushrooms (see docs/RECIPE.md): stone tones, moss on upward faces and its colour, bare wood's
   * tones, a mushroom's cap, stem, gills and cap spots. */
  rock?: string; rockDark?: string; moss?: number; mossColour?: string; mossHeight?: number; mossSide?: number; mossTone?: number; wood?: string; woodDark?: string; heart?: number;
  cap?: string; stem?: string; gill?: string; spot?: string;
}
export interface Motion { stiffness: number; sway: number; flutter: number }

export interface RecipeOf<K extends Kind> {
  version: number;
  /** Lower-case words joined by hyphens; the same as the plant's folder name. */
  id: string;
  name: string;
  kind: K;
  /** A whole number 0..4294967295. The same seed always grows the same plant. */
  seed: number;
  structure: StructureByKind[K];
  foliage: Foliage;
  surface: Surface;
  motion: Motion;
  /** Level of detail 0..1 (1 when left out): about a half of the triangles at 0.5, a sixth at 0.2, a sixteenth at
   * 0.1, the silhouette kept (fewer, larger leaves and blades; twigs, then side branches implied; ferns' pinnae merged
   * into cards). The branching and every random choice stay those of full detail. See docs/EXPORT.md. */
  detail?: number;
  /** The time of year 0..1 (0.25 when left out): 0 early spring, 0.25 summer, 0.6 autumn at its peak, 1 winter. */
  season?: number;
  /** How grown the plant is, 0..1 (1 when left out): 0 a seedling, 1 mature (the recipe as written). */
  age?: number;
  /** Snow lying on the plant, 0..1 (0 when left out): drawn by the materials on what faces the sky; the geometry is
   * the same whatever its value. */
  snow?: number;
  /** Trees, bushes, logs and rocks: growth on the plant (moss, hanging moss, climbers), grown on the host after it
   * (vine.ts). Left out: none, and the host's geometry is exactly what it was without the field. */
  epiphytes?: Epiphyte[];
}
/** What grows on a host (recipe.epiphytes): moss cushions, hanging moss (beard lichen), and climbers: ivy (clings to
 * bark and stone), liana (woody ropes draping from limbs), creeper (ivy habit, turns red in autumn), flowering (ivy
 * habit with blossom). `amount` 0..1, `height` the highest it reaches (m), `seed` its own random; `leaf` and `colour`
 * a climber's painted leaf and its colour (left out: by type). */
export const EPIPHYTE_TYPES = ['moss', 'hanging-moss', 'ivy', 'liana', 'creeper', 'flowering'] as const;
export type EpiphyteType = (typeof EPIPHYTE_TYPES)[number];
export const VINE_LEAVES = ['ivy', 'heart', 'round'] as const;
export interface Epiphyte { type: EpiphyteType; amount: number; height: number; seed: number; leaf?: (typeof VINE_LEAVES)[number] | LeafShape; colour?: string; mass?: number }
/** The kinds that may carry epiphytes. */
export const EPIPHYTE_HOSTS: readonly Kind[] = ['tree', 'bush', 'log', 'rock', 'vine'];
/** A recipe of any kind; narrow it by `kind` to reach that kind's structure fields. */
export type Recipe = { [K in Kind]: RecipeOf<K> }[Kind];

export const num = (key: string, min: number, max: number, def: number): FieldSpec => ({ key, type: 'number', min, max, default: def });
export const int = (key: string, min: number, max: number, def: number): FieldSpec => ({ key, type: 'int', min, max, default: def });
export const colour = (key: string, def: string): FieldSpec => ({ key, type: 'colour', default: def });
export const bool = (key: string, def: boolean): FieldSpec => ({ key, type: 'bool', default: def });
export const choice = (key: string, options: readonly string[], def: string): FieldSpec => ({ key, type: 'enum', options, default: def });

/** The structure fields of each kind. */
// (the add-on kinds' fields, recipe-extras.ts, are added by registerSchema when @foliage/core/extras is imported)
export const STRUCTURE_FIELDS = {
  // (the defaults grow a young broadleaf, something like an oak or a maple, about 7 m tall)
  tree: [
    num('height', 0.5, 40, 6.2),
    num('trunkRadius', 0.01, 2, 0.14),
    num('flare', 0, 1, 0.5),
    num('wander', 0, 1, 0.5),
    num('bareTrunk', 0, 0.95, 0.28),
    num('fork', 0, 1, 0.45),
    int('shape', 0, 7, 7),
    int('branches', 0, 80, 13),
    num('branchAngle', 5, 110, 62),
    num('angleVary', 0, 60, 14),
    num('branchLength', 0.05, 1, 0.55),
    int('sideBranches', 0, 30, 9),
    num('sideAngle', 5, 110, 45),
    num('sideLength', 0.05, 1, 0.5),
    int('twigs', 0, 20, 6),
    num('twigLength', 0.05, 1, 0.45),
    int('levels', 1, 5, 3),
    num('curve', -90, 90, -10),
    num('curveBack', -90, 90, 15),
    num('curveVary', 0, 180, 50),
    num('droop', 0, 1, 0.4),
    num('lightPull', 0, 1, 0.3),
    num('thinning', 0.3, 1.5, 0.9),
    num('taper', 0.5, 1, 0.92),
    int('whorl', 0, 8, 0),
    num('weep', 0, 1, 0),
    num('twist', 0, 1, 0),
    num('flute', 0, 1, 0),
    num('gnarl', 0, 1, 0),
    num('flatTop', 0, 1, 0),
    num('branchDensity', 0.5, 3, 1),
    num('fineTwigs', 0, 1, 0), num('twigCards', 0, 1, 0), int('flatTwigs', 0, 1, 0),
    num('bole', 0, 1, 0), num('swell', 0, 1, 0), num('buttress', 0, 1, 0),
    num('vase', 0, 1, 0),
    int('roots', 0, 24, 0), num('rootHeight', 0.02, 0.6, 0.15), num('rootSpread', 0.05, 1.5, 0.3), num('rootLimbs', 0, 1, 0),
    num('surfaceRoots', 0, 2, 1), num('rootNet', 0, 1, 0), num('fluteFoot', 0, 1, 0),
    num('sinew', 0, 1, 0), num('ridge', 0, 1, 0), num('plates', 0, 1, 0),
    num('snap', 0, 0.95, 0), num('dieback', 0, 1, 0), num('stubs', 0, 1, 0), num('fallen', 0, 1, 0),
    int('twigs4', 0, 20, 4),
    num('twigLength4', 0.05, 1, 0.45),
    int('twigs5', 0, 20, 3),
    num('twigLength5', 0.05, 1, 0.4),
    // (per level: the defaults are what the generator did before these existed, so old recipes grow the same)
    ...[2, 3, 4, 5].flatMap((L) => [
      ...(L > 2 ? [num(`angle${L}`, 0, 110, 0)] : []),
      num(`start${L}`, 0, 0.95, L === 2 ? 0.18 : L === 3 ? 0.1 : 0.15),
      num(`end${L}`, 0.1, 1, 0.97),
      num(`thick${L}`, 0.3, 2, 1),
      num(`vary${L}`, 0, 3, 1),
      num(`crook${L}`, 0, 60, 0),
      num(`upturn${L}`, 0, 1, 0),
    ]),
  ],
  // (a round shrub about 1.4 m tall, grown by the tree generator from several stems: see bushPlan in grow.ts)
  bush: [
    num('height', 0.1, 6, 1.4),
    int('stems', 1, 30, 7),
    num('spread', 0, 1, 0.6),
    choice('envelope', BUSH_ENVELOPES, 'round'),
    num('density', 0, 1, 0.6),
    num('droop', 0, 1, 0.3),
    num('weep', 0, 1, 0),
    num('length', 0.2, 30, 3),
    int('levels', 1, 5, 3), num('branchDensity', 0.5, 3, 1), num('fineTwigs', 0, 1, 0), int('twigs4', 0, 20, 4),
    num('stemRadius', 0, 0.2, 0), num('shear', 0, 1, 0), num('canes', 0, 1, 0), num('thorns', 0, 60, 0),
    // (round 25: a bare foot to each stem, raspberry canes; a standard's clear stem under a lifted head, a bay lollipop)
    num('bareStem', 0, 0.9, 0), num('standard', 0, 3, 0),
  ],
  // (a meadow patch about 1.2 m across of mid-height grass)
  grass: [
    num('patchRadius', 0.05, 5, 0.6),
    num('density', 50, 8000, 4200),
    num('height', 0.02, 2, 0.32),
    num('heightVary', 0, 1, 0.45),
    num('width', 0.001, 0.03, 0.005),
    num('lean', 0, 1, 0.35),
    num('curl', 0, 1, 0.3),
    num('clumping', 0, 1, 0.5),
    int('seedHeads', 0, 300, 0),
    num('dryness', 0, 1, 0.08),
    num('spike', 0, 1, 0),
    num('spikeletSize', 0.2, 6, 1),
    num('plume', 0, 1, 0),
    choice('head', ['panicle', 'ear', 'feathery', 'club', 'millet', 'cob', 'tuft'], 'panicle'),
    num('awns', 0, 3, 0),
    int('culmLeaves', 0, 8, 0),
    num('sweep', 0, 1, 0),
    num('silk', 0, 1, 0),
    num('velvet', 0, 1, 0),
    num('clusterHead', 0, 1, 0),
    num('archLeaf', 0, 1, 0),
    num('flow', 0, 1, 0),
    num('locket', 0, 1, 0),
    num('cushion', 0, 1, 0),
  ],
  // (a sword fern about 0.8 m across)
  fern: [
    int('fronds', 1, 40, 12),
    num('frondLength', 0.05, 3, 0.75),
    num('arch', 0, 1, 0.45),
    int('pinnaePairs', 2, 60, 24),
    num('pinnaLength', 0.01, 0.5, 0.13),
    num('pinnaAngle', 20, 110, 72),
    num('taper', 0, 1, 0.8),
    num('bipinnate', 0, 1, 0),
    num('unfurl', 0, 1, 1),
    num('spread', 0, 1, 0.55),
    bool('seasonal', false),
    num('stipe', 0.02, 0.7, 0.22),
    bool('simple', false),
    num('trunk', 0, 4, 0),
    int('joints', 0, 40, 0),
    num('bladeTilt', 0, 1, 0),
    num('pinnaDroop', 0, 1, 0), num('waist', 0, 1, 0),
    num('colony', 0, 1, 0),
    num('dead', 0, 1, 0),
    int('crosiers', 0, 12, 0),
    num('fertile', 0, 1, 0),
    bool('wiry', false),
    num('wave', 0, 1, 0),
    bool('whorlCards', false),
    int('fertileFronds', 0, 12, 0),
  ],
  // (a small clump of daisies)
  flower: [
    int('stems', 1, 20, 5),
    num('stemHeight', 0.01, 3, 0.14),
    choice('headType', HEAD_TYPES, 'daisy'),
    int('petalCount', 3, 120, 21),
    num('petalLength', 0.001, 0.15, 0.011),
    num('petalWidth', 0.001, 0.12, 0.0028),
    num('petalCurl', 0, 2, 0.15),
    num('headSize', 0.002, 0.4, 0.0045),
    int('basalLeaves', 0, 12, 4),
    int('flowers', 0, 60, 0),
    num('spire', 0, 1, 0),
    num('leafRise', -1, 1, 0),
    num('leafScale', 0.2, 12, 1),
    int('colours', 1, 3, 1),
    num('nod', 0, 150, 0),
    num('corona', 0, 2, 0),
    num('tubeFlare', 0, 1, 0.3),
    num('frill', 0, 1, 0.3),
    int('whorls', 0, 8, 0),
    int('umbellets', 0, 30, 0), int('bracts', 0, 16, 0),
    num('stemRadius', 0, 0.04, 0), num('bend', 0, 1, 0), num('spacing', 0, 0.5, 0), int('branches', 0, 6, 0), int('stemLeaves', 0, 30, 0), num('leafTaper', 0, 1, 0.6),
    num('buds', 0, 1, 0), num('seedHeads', 0, 1, 0), num('budNod', 0, 180, 0), num('blotch', 0, 0.6, 0), int('stamens', 0, 80, 0), num('fill', 0, 1, 0), num('facing', 0, 360, 0),
    num('quill', 0, 1, 0), num('ruffle', 0, 1, 0), int('clock', 0, 80, 0), int('leafDivide', 0, 8, 0), num('tube', 0, 1, 0), num('lip', 0, 1, 0), num('globe', 0, 1, 0), num('falls', 0, 1, 0), num('cone', 0, 3, 0), num('ombre', 0, 1, 0),
    int('florets', 0, 1500, 0), num('spiky', 0, 1, 0), num('inner', 0, 1, 0), num('skirt', 0, 1.5, 0), choice('irregular', ['none', 'orchid', 'beak'], 'none'), num('bowl', 0, 1, 0), int('buttons', 0, 12, 0), num('leafStalk', 0, 2, 0),
  ],
} as unknown as { readonly [K in Kind]: readonly FieldSpec[] };
export const FOLIAGE_FIELDS: readonly FieldSpec[] = [
  num('leafSize', 0.01, 3, 0.24),
  int('leavesPerBranch', 0, 400, 14),
  num('divergence', 0, 180, 137.5),
  int('leavesPerNode', 1, 3, 1),
  num('leafUp', 0, 1, 0.5),
  num('leafDroop', 0, 1, 0.3),
  num('leafScatter', 0, 1, 0.4),
  num('fold', 0, 1, 0.3),
  num('petiole', 0, 0.6, 0.15),
  num('normalSpread', 0, 1, 0.6),
  { ...choice('leafShape', LEAF_SHAPES, 'ovate'), legacy: true },
  num('leafAspect', 0.1, 1, 0.7),
  int('lobes', 0, 9, 0),
  int('leaflets', 0, 21, 0),
  choice('tip', ['auto', 'pointed', 'rounded', 'notched'], 'auto'),
  choice('base', ['auto', 'wedge', 'round', 'heart'], 'auto'),
  num('asymmetry', 0, 1, 0),
  num('sizeVary', 0, 0.6, 0.2),
  choice('edge', ['smooth', 'serrate', 'double', 'wavy', 'spiny'], 'serrate'),
  num('serration', 0, 1, 0.25),
  choice('veins', ['auto', 'pinnate', 'palmate', 'parallel'], 'auto'),
  num('veinStrength', 0, 1, 0.5),
  num('gloss', 0, 1, 0.45),
  num('fuzz', 0, 1, 0),
  num('thickness', 0, 1, 0.25),
  num('cup', 0, 1, 0.5),
  num('blemish', 0, 1, 0),
  colour('underside', '#000000'),
  num('newGrowth', 0, 1, 0),
  colour('newGrowthColour', '#b4cc48'),
  choice('variegation', ['none', 'edge', 'blotch'], 'none'),
  colour('variegationColour', '#ece6b4'),
  choice('arrangement', LEAF_ARRANGEMENTS, 'custom'),
  num('leafAngle', 0, 90, 0),
  num('cluster', 0, 1, 0),
  int('clusterSize', 3, 40, 7),
  bool('evergreen', false),
  // (trees and bushes: the share of the painted leaves that are flowers instead, in surface.petal; 0 none)
  num('blossom', 0, 1, 0),
  // (trees and bushes: fruit, panicles and leaf rosettes; 0 none)
  int('fruit', 0, 600, 0), num('fruitSize', 0.003, 0.12, 0.03), int('fruitCluster', 1, 40, 1), num('fruitDroop', 0, 1, 0.7), num('fruitLength', 0.5, 40, 1),
  int('panicles', 0, 600, 0), num('panicleLength', 0.02, 0.8, 0.15), num('panicleWidth', 0.05, 0.6, 0.3), int('panicleFlowers', 4, 80, 24), num('panicleHang', 0, 1, 0),
  choice('panicleShape', ['cone', 'dome', 'corymb', 'spike'], 'cone'), num('peduncle', 0, 0.6, 0), num('floretSize', 0.3, 4, 1), num('flowerMix', 0, 1, 0), num('flowersAlong', 0, 1, 0),
  choice('clusterForm', ['twig', 'bunch', 'spray'], 'twig'),
  int('rosette', 0, 80, 0), num('deadLeaves', 0, 1, 0),
  // (round 25, trees and bushes: panicles as smoke plumes of fine hairs; 0 the florets)
  num('haze', 0, 1, 0),
  // (needle species: near-field needle geometry on the crown's outer shoots, and the needles' length; 0 none / own)
  num('needleShoots', 0, 1, 0), num('needleLength', 0, 0.3, 0),
  // (needle species: foliage as crossed tufts round each shoot, and how many; 0 the cluster cards)
  num('tufts', 0, 3, 0),
  choice('leafPack', ['none', ...LEAF_PACKS], 'none'),
];
export const SURFACE_FIELDS: readonly FieldSpec[] = [
  colour('bark', '#5b4636'),
  colour('leaf', '#4f7a32'),
  num('leafVariation', 0, 1, 0.35),
  num('barkRough', 0, 1, 0.6),
  num('barkScale', 0.05, 2, 0.4),
  // (the share of the tree, from the top down by girth, wearing thin flaking upper-crown bark: a Scots pine's orange upper trunk)
  choice('barkType', BARK_KINDS, 'furrowed'),
  colour('barkDeep', '#2b221c'),
  colour('barkAccent', '#8a7d6b'),
  num('lichen', 0, 1, 0),
  num('barkTwist', 0, 1, 0),
  choice('barkPack', ['none', ...BARK_KINDS], 'none'),
  colour('autumn', '#c8641e'),
];
/** Extra surface fields of flowers. */
export const PETAL_SURFACE_FIELDS: readonly FieldSpec[] = [
  colour('petal', '#f4f1ea'),
  colour('centre', '#e8b521'),
];
/** Scanned stone packs (assets/rock/<name>/), worn by a rock recipe through surface.barkPack. */
export const ROCK_PACKS = ['granite', 'slate', 'mossy'] as const;
/** Moss on bark and stone (the shader's moss layer, glsl/moss.ts in @foliage/three): how much, its colour, the height
 * it thins out by (m), the side it favours (compass degrees, 0 north: −z), its tone (0 deep green .. 1 golden). */
export const MOSS = [num('moss', 0, 1, 0), colour('mossColour', '#2f401b'), num('mossHeight', 0.1, 30, 2), num('mossSide', 0, 360, 0), num('mossTone', 0, 1, 0.4)];
/** The fields of one epiphyte entry (see Epiphyte). */
export const EPIPHYTE_FIELDS: readonly FieldSpec[] = [choice('type', EPIPHYTE_TYPES, 'ivy'), num('amount', 0, 1, 0.5), num('height', 0, 40, 4), int('seed', 0, 4294967295, 1), choice('leaf', VINE_LEAVES, 'ivy'), colour('colour', '#2c4a1e'), num('mass', 0, 1, 0)];
/** The surface fields of rocks, logs and mushrooms (registered by @foliage/core/extras; empty without it). */
export const OWN_SURFACE: Partial<Record<Kind, readonly FieldSpec[]>> = {};

/** The message for a kind or feature whose code is in the add-on and not loaded. */
export const needsExtras = (what: string) => `${what} needs the add-on: import '@foliage/core/extras' (or '@foliage/three/extras').`;
/** Whether a kind's schema is present: the five base kinds always, the rest once @foliage/core/extras is imported. */
export const hasKind = (kind: unknown): boolean => typeof kind === 'string' && !!(STRUCTURE_FIELDS as Record<string, unknown>)[kind];
/** Adds a kind's fields (the add-on's, recipe-extras.ts). Registering the same kind again replaces it with the same. */
export function registerSchema(kind: Kind, structure: readonly FieldSpec[], surface?: readonly FieldSpec[]) {
  (STRUCTURE_FIELDS as Record<string, readonly FieldSpec[]>)[kind] = structure;
  if (surface) OWN_SURFACE[kind] = surface;
}
export const MOTION_FIELDS: readonly FieldSpec[] = [
  num('stiffness', 0.05, 1, 0.5),
  num('sway', 0, 1, 0.5),
  num('flutter', 0, 1, 0.5),
];

/** Every field of a kind's recipe, layer by layer. */
export function schema(kind: Kind): { readonly [L in Layer]: readonly FieldSpec[] } {
  // (grass has no leaf cards, so no leaf sliders; its blades take the leaf colour)
  return {
    structure: STRUCTURE_FIELDS[kind],
    // (a kind with surface fields of its own has no leaves — rocks, logs, mushrooms — except palms, which registered
    // theirs in round 25 only to add the fruit colours and keep their fronds' foliage fields)
    foliage: kind === 'grass' || (OWN_SURFACE[kind] && kind !== 'palm') ? [] : FOLIAGE_FIELDS,
    // (trees and bushes take the petal colour for their blossom, foliage.blossom)
    surface: OWN_SURFACE[kind] ?? (kind === 'tree' || kind === 'bush' ? [...SURFACE_FIELDS, ...PETAL_SURFACE_FIELDS, ...MOSS] : kind === 'flower' || kind === 'succulent' ? [...SURFACE_FIELDS, ...PETAL_SURFACE_FIELDS] : kind === 'grass' ? [...SURFACE_FIELDS, colour('straw', '#b9a46a'), colour('headColour', '#000000')] : SURFACE_FIELDS),
    motion: MOTION_FIELDS,
  };
}

const isKind = (k: unknown): k is Kind => typeof k === 'string' && (KINDS as readonly string[]).includes(k);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const COLOUR = /^#[0-9a-fA-F]{6}$/;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const fits = (f: FieldSpec, v: unknown) => {
  if (f.type === 'colour') return typeof v === 'string' && COLOUR.test(v);
  if (f.type === 'bool') return typeof v === 'boolean';
  if (f.type === 'enum') return typeof v === 'string' ? (f.options ?? []).includes(v) : !!f.legacy && Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 4;
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (f.type === 'int' && !Number.isInteger(v)) return false;
  return v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity);
};
const DETAIL = num('detail', 0, 1, 1);
/** The top-level dials besides `detail`: the time of year and how grown the plant is. */
export const SEASON = num('season', 0, 1, 0.25), AGE = num('age', 0, 1, 1);
/** Snow on the plant, 0 none .. 1 deep (the materials only, never the geometry). */
export const SNOW = num('snow', 0, 1, 0);
const ROOT = [DETAIL, SEASON, AGE, SNOW];
const layerDefaults = (fields: readonly FieldSpec[]) => Object.fromEntries(fields.map((f) => [f.key, f.default]));

/** A complete recipe of a kind, every field at its default. */
export function defaults<K extends Kind>(kind: K): Extract<Recipe, { kind: K }> {
  const s = schema(kind);
  return {
    version: RECIPE_VERSION,
    id: `new-${kind}`,
    name: `New ${kind}`,
    kind,
    seed: 1,
    structure: layerDefaults(s.structure) as unknown as StructureByKind[K],
    // (every kind carries a full foliage layer, even grass whose schema shows none: adapters may read it)
    foliage: layerDefaults(FOLIAGE_FIELDS) as unknown as Foliage,
    surface: layerDefaults(s.surface) as unknown as Surface,
    motion: layerDefaults(s.motion) as unknown as Motion,
  } as unknown as Extract<Recipe, { kind: K }>;
}

/** Plain-English problems with a recipe; an empty list means it is good. Missing layers and fields are allowed
 * (normalise() fills them); fields that are present must be known and in range. */
export function validate(input: unknown): string[] {
  const out: string[] = [];
  if (!isObject(input)) return ['The recipe is not a JSON object.'];
  const r = input;
  if (r.version !== RECIPE_VERSION) out.push(`version must be ${RECIPE_VERSION} (found ${JSON.stringify(r.version)}).`);
  if (typeof r.id !== 'string' || !ID.test(r.id)) out.push('id must be lower-case letters and digits joined by hyphens, like "silver-birch".');
  if (typeof r.name !== 'string' || !r.name.trim()) out.push('name must be a non-empty string.');
  else if (r.name.length > 60) out.push('name must be 60 characters or fewer.');
  if (!isKind(r.kind)) out.push(`kind must be one of ${KINDS.join(', ')} (found ${JSON.stringify(r.kind)}).`);
  if (typeof r.seed !== 'number' || !Number.isInteger(r.seed) || r.seed < 0 || r.seed > 4294967295) out.push('seed must be a whole number from 0 to 4294967295.');
  for (const f of ROOT) if (r[f.key] !== undefined && !fits(f, r[f.key])) out.push(`${f.key} must be a number from 0 to 1 (found ${JSON.stringify(r[f.key])}).`);
  const known = new Set<string>(['version', 'id', 'name', 'kind', 'seed', 'epiphytes', ...ROOT.map((f) => f.key), ...LAYERS]);
  for (const k of Object.keys(r)) if (!known.has(k)) out.push(`"${k}" is not a recipe field.`);
  if (!isKind(r.kind)) return out; // (the layers cannot be checked without knowing the kind)
  if (!hasKind(r.kind)) return [...out, needsExtras(`kind "${r.kind}"`)];
  if (r.epiphytes !== undefined) {
    if (!EPIPHYTE_HOSTS.includes(r.kind)) out.push(`epiphytes grow only on ${EPIPHYTE_HOSTS.join(', ')}.`);
    else if (!Array.isArray(r.epiphytes) || r.epiphytes.length > 8) out.push('epiphytes must be a list of at most 8 entries.');
    else r.epiphytes.forEach((e, i) => {
      if (!isObject(e)) return out.push(`epiphytes[${i}] must be an object.`);
      for (const [k, v] of Object.entries(e)) {
        const f = EPIPHYTE_FIELDS.find((x) => x.key === k);
        if (!f) out.push(`epiphytes[${i}].${k} is not an epiphyte field.`);
        else if (!fits(f, v)) out.push(`epiphytes[${i}].${k} must be ${f.options ? `one of ${f.options.join(', ')}` : f.type === 'colour' ? 'a colour like "#2c4a1e"' : `from ${f.min} to ${f.max}`} (found ${JSON.stringify(v)}).`);
      }
    });
  }
  const s = schema(r.kind);
  for (const layer of LAYERS) {
    const v = r[layer];
    if (v === undefined) continue;
    if (!isObject(v)) { out.push(`${layer} must be an object.`); continue; }
    // (a kind whose schema hides the leaf fields, like grass, still carries them: they are allowed, just unused)
    const fields = new Map((layer === 'foliage' ? [...FOLIAGE_FIELDS, ...s.foliage] : s[layer]).map((f) => [f.key, f]));
    for (const [k, value] of Object.entries(v)) {
      const f = fields.get(k);
      if (!f) { out.push(`${layer}.${k} is not a field of a ${r.kind}.`); continue; }
      if (fits(f, value)) continue;
      if (f.type === 'colour') out.push(`${layer}.${k} must be a colour like "#4f7a32" (found ${JSON.stringify(value)}).`);
      else if (f.type === 'bool') out.push(`${layer}.${k} must be true or false (found ${JSON.stringify(value)}).`);
      else if (f.type === 'enum') out.push(`${layer}.${k} must be one of ${(f.options ?? []).join(', ')} (found ${JSON.stringify(value)}).`);
      else out.push(`${layer}.${k} must be ${f.type === 'int' ? 'a whole number' : 'a number'} from ${f.min} to ${f.max} (found ${JSON.stringify(value)}).`);
    }
  }
  return out;
}

/** A complete recipe from a partial one: each missing or unusable field takes its default, unknown fields are
 * dropped. An unknown kind is read as a tree. Throws only for a known kind whose add-on is not loaded (see needsExtras). */
export function normalise(input: unknown): Recipe {
  const r = isObject(input) ? input : {};
  const kind: Kind = isKind(r.kind) ? r.kind : 'tree';
  if (!hasKind(kind)) throw new Error(needsExtras(`kind "${kind}"`));
  const out = defaults(kind) as unknown as Record<string, unknown>;
  if (typeof r.id === 'string' && ID.test(r.id)) out.id = r.id;
  if (typeof r.name === 'string' && r.name.trim()) out.name = r.name.slice(0, 60);
  if (typeof r.seed === 'number' && Number.isFinite(r.seed)) out.seed = Math.trunc(Math.abs(r.seed)) % 4294967296;
  for (const f of ROOT) if (fits(f, r[f.key])) out[f.key] = r[f.key];
  const s = schema(kind);
  for (const layer of LAYERS) {
    const given = isObject(r[layer]) ? (r[layer] as Record<string, unknown>) : {};
    const target = out[layer] as Record<string, unknown>;
    for (const f of s[layer]) if (fits(f, given[f.key])) target[f.key] = typeof given[f.key] === 'number' && f.type === 'enum' ? f.options![given[f.key] as number] : given[f.key];
  }
  // (epiphytes: only on a host, only when given; each entry's missing fields at their defaults, leaf, colour and mass kept
  // only when named)
  if (Array.isArray(r.epiphytes) && EPIPHYTE_HOSTS.includes(kind)) {
    out.epiphytes = r.epiphytes.filter(isObject).slice(0, 8).map((e) => {
      const o: Record<string, unknown> = {};
      for (const f of EPIPHYTE_FIELDS) if (fits(f, e[f.key])) o[f.key] = e[f.key]; else if (f.key !== 'leaf' && f.key !== 'colour' && f.key !== 'mass') o[f.key] = f.default;
      return o;
    });
  }
  return out as unknown as Recipe;
}
