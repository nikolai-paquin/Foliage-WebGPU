// What the studio's sliders call each recipe field. Kept out of core (and its schema) so that a page which only grows
// plants, such as the <foliage-plant> element, does not carry them: nothing in the generator reads a label.

/** Labels by field key; a kind that names a field differently has its own entry, '<kind>.<key>'. */
const LABELS: Record<string, string> = {
  'palm.petiole': 'Frond stalk', 'palm.fibre': 'Fibre-wrapped trunk', 'palm.thatch': 'Dead-leaf thatch (trunk share)', 'palm.bunches': 'Fruit bunches', 'palm.crownshaft': 'Crownshaft (trunk share)','fungus.scales': 'Scales or warts', scaleCurl: 'Scale curl', scaleZone: 'Scales toward rim', hymenium: 'Underside', stemSurface: 'Stem surface', 'fungus.crown': 'Dark centre', 'fungus.host': 'Host stub radius', incurve: 'Leaves curve in', 'fungus.lobing': 'Margin lobes', pits: 'Pitted honeycomb head (morel)', 'fungus.rosette': 'Brackets in rosettes', zones: 'Colour zones', rounded: 'Rounded smooth hoof', 'bamboo.branches': 'Branching share',
  flare: 'Root flare',
  'succulent.upright': 'Leaves stand upright', 'succulent.paddle': 'Round leaves in pairs', 'succulent.finger': 'Round blunt leaves', 'succulent.lobes': 'Paired lobes (living stones)', 'succulent.fork': 'Forking stems', 'succulent.tipLeaves': 'Leaf pairs at stem tips', 'succulent.woody': 'Woody trunk share', 'succulent.hair': 'Long hair', 'succulent.cover': 'Dense spine cover', 'succulent.mast': 'Flower mast branches', 'succulent.spire': 'Mast branches turn up',
  // (underwater plants and coral)
  'aquatic.variant': 'Species', 'aquatic.stems': 'Stems, stipes or fronds', 'aquatic.radius': 'Stem radius', 'aquatic.blades': 'Blades per stipe', 'aquatic.bladeLength': 'Blade length', 'aquatic.bladeWidth': 'Blade width', 'aquatic.crinkle': 'Ruffle (brain coral: groove depth)', 'aquatic.canopy': 'Surface canopy', 'aquatic.bulb': 'Floats and bladders', 'aquatic.forks': 'Forks', 'aquatic.plate': 'Table plate', 'aquatic.current': 'Current', 'aquatic.spread': 'Width',
  wander: 'Trunk wander',
  fork: 'Trunk forks',
  shape: 'Crown shape',
  branches: 'Main branches',
  angleVary: 'Angle variation',
  sideAngle: 'Side branch angle',
  sideLength: 'Side branch length',
  levels: 'Branch levels',
  curveVary: 'Curve variation',
  lightPull: 'Reach for light',
  thinning: 'Branch thinning',
  whorl: 'Branches per whorl',
  weep: 'Weeping',
  twist: 'Trunk twist',
  flute: 'Trunk fluting',
  envelope: 'Crown envelope',
  density: 'Twig density',
  'grass.density': 'Blades per square metre',
  'litter.curl': 'Curled leaves',
  'litter.height': 'Pile height',
  'litter.green': 'Still green', fascicle: 'Needles per bundle', 'litter.cones': 'Cones',
  'grass.height': 'Blade height',
  'grass.head': 'Seed head form', awns: 'Awns (share of the ear)', culmLeaves: 'Leaves up each stalk', cushion: 'Moss cushion (dome height)',
  heightVary: 'Height variation',
  width: 'Blade width',
  curl: 'Curl over',
  dryness: 'Dry blades',
  pinnaePairs: 'Leaflet pairs',
  pinnaLength: 'Leaflet length',
  pinnaAngle: 'Leaflet angle',
  'fern.taper': 'Taper to the tip',
  bipinnate: 'Divided leaflets',
  unfurl: 'Unfurled',
  seasonal: 'Follows the season',
  bladeTilt: 'Blade held flat', pinnaDroop: 'Leaflets twist and droop', waist: 'Blade narrowed to its foot', colony: 'Colony (spread from rhizome)',
  'fern.dead': 'Dead fronds', crosiers: 'Fiddleheads in the middle', 'fern.fertile': 'Fertile (brown) share',
  wiry: 'Wiry dark leaflet stalks', wave: 'Wavy margin', whorlCards: 'Whorls as soft leaves', fertileFronds: 'Fertile fronds (brown, upright)',
  headType: 'Flower head',
  petalCount: 'Petals',
  headSize: 'Centre size',
  basalLeaves: 'Leaves per stem',
  leavesPerBranch: 'Leaves per twig',
  divergence: 'Leaf spiral angle',
  leafUp: 'Face the light',
  petiole: 'Leaf stalk',
  normalSpread: 'Rounded light',
  leafAspect: 'Leaf width',
  serration: 'Edge depth',
  lobes: 'Leaf lobes',
  cluster: 'Leaf clusters',
  leafShape: 'Shape',
  leafSize: 'Size',
  sizeVary: 'Size variation',
  edge: 'Edge',
  tip: 'Tip',
  base: 'Base',
  veins: 'Vein pattern',
  cup: 'Cupping',
  fold: 'Midrib fold',
  leafDroop: 'Droop',
  blemish: 'Blemishes and holes',
  underside: 'Underside (black: auto)',
  newGrowth: 'New growth',
  newGrowthColour: 'New growth colour',
  variegationColour: 'Variegation colour',
  leafAngle: 'Angle to twig (0: natural)',
  branchDensity: 'Branch density',
  fineTwigs: 'Fine twigs',
  twigCards: 'Twigs left to the cards',
  flatTwigs: 'Flat twigs',
  snap: 'Trunk snapped at (height share)', dieback: 'Dead crown share', 'tree.stubs': 'Broken branch stubs',
  bole: 'Cylindrical bole',
  swell: 'Barrel swell', buttress: 'Plank buttresses', vase: 'Vase',
  clusterSize: 'Leaves per cluster',
  barkRough: 'Bark roughness',
  barkType: 'Bark pattern',
  barkDeep: 'Bark furrows',
  barkPack: 'Scanned bark',
  'rock.barkPack': 'Scanned stone',
  'rock.height': 'Height (share of size)', 'rock.form': 'Form', 'rock.beds': 'Beds (courses)', 'rock.joints': 'Joints per bed', 'rock.dip': 'Dip of the beds', 'rock.wear': 'Edge wear', 'rock.tintVary': 'Tone per stone',
  'rock.matrix': 'Matrix height', 'rock.cover': 'Crystal cover', 'rock.broken': 'Broken points', 'rock.crystal': 'Glassiness', 'rock.crystalFoot': 'Crystal foot colour', 'rock.matrixRock': 'Matrix rock',
  'log.length': 'Length (stump: height)',
  leafPack: 'Scanned leaves',
  autumn: 'Autumn colour',
  petal: 'Petals',
  centre: 'Flower centre',
  nod: 'Head nod', corona: 'Trumpet (corona)', tubeFlare: 'Trumpet flare', frill: 'Frilled rim', whorls: 'Double: petal rings', quill: 'Double: quilled petals', ruffle: 'Double: ruffled petals', clock: 'Seed clock (seeds)', leafDivide: 'Divided leaf (leaflet pairs)', tube: 'Tubular bell (lobe depth)', lip: 'Tubular bell: lower lip', globe: 'Double: closed globe', falls: 'Cup: falls and standards', cone: 'Daisy: raised cone', ombre: 'Bell spike: two-tone (foot to tip)', florets: 'Dense florets per head', spiky: 'Florets: spiky', inner: 'Florets: inner colour share', 'flower.skirt': 'Bell: inner skirt (fuchsia)', 'flower.irregular': 'Irregular flower', bowl: 'Daisy: bowl of bracts', buttons: 'Daisy: button heads', leafStalk: 'Basal leaf stalks', umbellets: 'Umbellets per ray', bracts: 'Umbel: ruff of bracts', plume: 'Arching plume', joints: 'Jointed stems (internodes)',
  fruitCluster: 'Fruits per cluster', fruitDroop: 'Fruit hang', panicleHang: 'Panicles hang', panicleFlowers: 'Florets per panicle', rosette: 'Leaves per rosette', deadLeaves: 'Dead leaves', needleShoots: 'Needle shoots (near)', needleLength: 'Needle length', tufts: 'Needle tufts', grove: 'Grove (mixed ages)',
  roots: 'Stilt roots', rootHeight: 'Stilt root height', rootSpread: 'Stilt root spread', rootLimbs: 'Roots from limbs', surfaceRoots: 'Surface roots', 'bush.length': 'Hedge length',
  'bush.stemRadius': 'Stem radius (0: by height)', shear: 'Clipped leaf shell', canes: 'Arching canes', thorns: 'Thorns per metre', bareStem: 'Bare foot of each stem', standard: 'Standard: clear stem', haze: 'Smoke plumes (hairs)',
  panicleShape: 'Flower head shape', peduncle: 'Bare flower stalk', floretSize: 'Floret size', flowerMix: 'Heads in the second colour', flowersAlong: 'Flowers along the shoots', clusterForm: 'Cluster layout',
  'vine.form': 'Support', 'vine.width': 'Width (span)', 'vine.height': 'Height (ledge, wall, first anchor)', 'vine.heightB': 'Second anchor height', 'vine.strands': 'Strands, ropes, runners or plants', 'vine.length': 'Strand length (share of height)', 'vine.vary': 'Strand length variation', 'vine.sag': 'Rope slack', 'vine.spread': 'Runner reach', 'vine.fruit': 'Fruit, bunches or pods', 'vine.fruitSize': 'Fruit or bunch size', 'vine.fruitLength': 'Fruit length', 'vine.ribs': 'Fruit ribs', 'vine.leafSize': 'Leaf size (0: by type)', 'vine.stalk': 'Leaf stalk (leaf lengths)', 'vine.woody': 'Old wood', 'vine.posts': 'Posts (0: invisible)', 'vine.wires': 'Wires (0: poles)',
};

const PER_LEVEL: Record<string, string> = { start: 'Starts at', end: 'Ends at', thick: 'Thickness', vary: 'Angle variation', crook: 'Zig-zag', upturn: 'Upturn', angle: 'Angle (0: as above)', twigs: 'Count', twigLength: 'Length' };

/** Slider steps and units, where not 0.01 (a whole number's step is 1) and none. */
const STEPS: Record<string, [number, string?]> = {
  'palm.curve': [0.01], 'palm.frondLength': [0.01, 'm'], 'succulent.height': [0.01, 'm'], 'succulent.radius': [0.01, 'm'], 'succulent.spineLength': [0.001, 'm'],
  'vine.width': [0.05, 'm'], 'vine.height': [0.05, 'm'], 'vine.heightB': [0.05, 'm'], 'vine.spread': [0.05, 'm'], 'vine.leafSize': [0.005, 'm'], 'vine.fruitSize': [0.005, 'm'],
  height: [0.1, 'm'],
  trunkRadius: [0.01, 'm'],
  branchAngle: [1.0, '\u00b0'],
  angleVary: [1.0, '\u00b0'],
  sideAngle: [1.0, '\u00b0'],
  curve: [1.0, '\u00b0'],
  curveBack: [1.0, '\u00b0'],
  curveVary: [1.0, '\u00b0'],
  'bush.height': [0.05, 'm'],
  patchRadius: [0.01, 'm'],
  density: [10.0],
  'grass.height': [0.01, 'm'],
  width: [0.0005, 'm'],
  frondLength: [0.01, 'm'],
  pinnaAngle: [1.0, '\u00b0'],
  stemHeight: [0.01, 'm'],
  petalLength: [0.001, 'm'],
  petalWidth: [0.0005, 'm'],
  headSize: [0.0005, 'm'],
  nod: [1.0, '\u00b0'], stemRadius: [0.0005, 'm'], spacing: [0.005, 'm'], budNod: [1.0, '\u00b0'], facing: [1.0, '\u00b0'],
  leafSize: [0.01, 'm'],
  divergence: [0.5, '\u00b0'],
  barkScale: [0.01, 'm'],
  'rock.height': [0.01], 'rock.dip': [1.0, '\u00b0'],
  'rock.size': [0.01, 'm'],
  'log.length': [0.05, 'm'],
  'log.radius': [0.01, 'm'],
  capSize: [0.001, 'm'],
  leafAngle: [1.0, '\u00b0'],
  fruitSize: [0.001, 'm'], panicleLength: [0.01, 'm'], 'bush.length': [0.1, 'm'], 'bush.stemRadius': [0.001, 'm'], 'bush.standard': [0.05, 'm'], peduncle: [0.01, 'm'], flowersAlong: [0.01, 'm'],
  ...Object.fromEntries([2, 3, 4, 5].flatMap((L) => [[`angle${L}`, [1.0, '\u00b0']], [`crook${L}`, [1.0, '\u00b0']]])),
};

// The studio's collapsed sub-groups: the leaf fields by what they shape, and the branch levels' own controls.
const GROUPS: [string, RegExp][] = [
  ['Shape', /^(leafShape|leafAspect|lobes|leaflets|tip|base|asymmetry|leafSize|sizeVary|petiole)$/],
  ['Edge', /^(edge|serration)$/],
  ['Surface', /^(veins|veinStrength|gloss|fuzz|thickness|cup|fold|blemish|normalSpread)$/],
  ['Colour', /^(underside|newGrowth|newGrowthColour|variegation|variegationColour)$/],
  ['Arrangement', /^(arrangement|leafAngle|divergence|leavesPerNode|leavesPerBranch|leafUp|leafDroop|leafScatter|cluster|clusterSize|tufts)$/],
];
/** The sub-group a field is shown in (undefined: at the top of its layer's group). Per-level branch fields go in
 * 'Level 2' to 'Level 5'. */
export function fieldGroup(kind: string, layer: string, key: string): string | undefined {
  if (layer === 'foliage') return GROUPS.find(([, re]) => re.test(key))?.[0];
  if (layer !== 'structure' || kind !== 'tree') return undefined;
  const m = /^(start|end|thick|vary|crook|upturn|angle|twigs|twigLength)([2-5])$/.exec(key);
  return m ? `Level ${m[2]}` : /^(sideBranches|sideAngle|sideLength)$/.test(key) ? 'Level 2' : /^(twigs|twigLength)$/.test(key) ? 'Level 3' : undefined;
}

/** How the studio shows a field: its label, slider step and unit. */
export function fieldUi(kind: string, f: { key: string; type: string }): { label: string; step: number; unit?: string } {
  const [step, unit] = STEPS[`${kind}.${f.key}`] ?? STEPS[f.key] ?? [f.type === 'int' ? 1 : 0.01];
  return { label: fieldLabel(kind, f.key), step, unit };
}

/** The label of a field of a kind's recipe (a top-level dial, such as season, by its key alone). */
export function fieldLabel(kind: string, key: string): string {
  // (a field whose label is just its key in words, like petalCurl's 'Petal curl', has no entry: it is spelt out)
  // (a branch level's own controls, shown under 'Level n', by what they are)
  const lv = /^(start|end|thick|vary|crook|upturn|angle|twigs|twigLength)[2-5]$/.exec(key);
  if (lv) return PER_LEVEL[lv[1]];
  return LABELS[`${kind}.${key}`] ?? LABELS[key] ?? key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());
}
