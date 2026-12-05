# Biome packs

A biome pack is a small JSON file, `biomes/<id>.json`, that groups plants from `plants/` into the layers of a habitat. `fillBiome` (in `@foliage/three/extras`) turns a pack, a radius and a seed into a scene recipe (the format of `scenes/<id>/scene.json`) that `createScene` builds unchanged.

```ts
import { createScene } from '@foliage/three';
import { fillBiome } from '@foliage/three/extras';

const scene = fillBiome(temperateForest, { radius: 12, seed: 4, resolve });
stage.add(createScene(scene, { resolve }));
console.log(scene.fill.chosen, scene.fill.left); // which plants it took, and which it left out
```

## The file

```json
{
  "version": 1,
  "id": "temperate-forest",
  "name": "Temperate forest",
  "kind": "biome",
  "about": "One line on what it is.",
  "layers": {
    "canopy": { "pick": 2, "plants": [
      {"plant":"beech","density":0.4,"scale":[0.5,0.75]},
      {"plant":"young-birch","density":1.5,"scale":[0.9,1.3],"clumps":0.5,"spread":2,"weight":0.8}
    ]},
    "ground": { "pick": 3, "detail": 0.2, "plants": [ ... ] }
  },
  "ground": {"plant":"forest-grass","pack":"litter","detail":0.05,"spacing":1.3}
}
```

| Field | What it is |
|---|---|
| `version` | `1`. |
| `id` | Lower-case letters and digits joined by hyphens; the file's name. |
| `name` | Up to 60 characters; the scene it fills takes it. |
| `kind` | `"biome"`. |
| `about` | Optional: a line on the habitat. |
| `layers` | Any of `canopy`, `understory`, `grass` (standing grasses, default detail 0.05), `ground`, `litter` (leaf litter and deadwood) and `accents` (fungi, stones). A fill takes them in that order. |
| `floor` | Optional: a continuous floor of overlapping ground-mat patches (a litter `form: "mat"`, best with `blend: 1`): `plant`, its `detail` (default 0.03) and `cover`, how many times over the patches' outlines cover the disc (0.2–5, default 1.8). Use it with `ground.plant: false`. |
| `ground` | As a scene's `ground`: the lawn's tuft plant (an id, or `false` for none; default `lawn`), its `detail` (default 0.1) and `spacing` in metres (default 0.9), and a ground `pack`. Or `false` for no lawn or soil. |
| `water` | Optional: a pond, as a scene's `water`, except that `radius` (default 0.4) and `offset` are shares of the fill's radius. |
| `season` | Optional, 0–1: the time of year when the fill gives none. |

A layer:

| Field | What it is |
|---|---|
| `pick` | How many different plants of the layer a fill takes at most, 1–10 (default 2). |
| `detail` | Their level of detail (default canopy 0.2, understory 0.25, ground 0.2, litter 0.4, accents 0.4). |
| `plants` | The plants it may take from, each id once in the whole pack. |

A plant in a layer:

| Field | What it is |
|---|---|
| `plant` | A plant id from `plants/`. |
| `density` | Plants per 100 m² when it is chosen (default 1). |
| `weight` | Its chance of being chosen against the layer's others (default 1). |
| `scale` | `[min, max]` size; 1 is the recipe's own size (default `[1, 1]`). |
| `detail` | Its own level of detail, over the layer's. |
| `minDetail` | The lowest detail a fill over budget may draw it at (default its own `detail` when given, so a pinned detail holds; otherwise 0.02). Past it the fill thins the plant's count instead. |
| `clumps`, `spread` | Clumps per 100 m² (at least one when given), each `spread` metres across (default 1). |
| `ring` | `[inner, outer]` shares of the radius it keeps to (of the pond's, with `inWater`). |
| `arc` | `[from, to]` in degrees, the arc of the disc (of the pond's, with `inWater`) it keeps to; 90 faces the default camera, so `[170, 10]` keeps trees to the far side and sides. May wrap past 360. |
| `inWater` | `true` stands it in the pond, `"float"` floats it on it; only in a pack with `water`. |
| `tilt`, `sink` | Rocks and logs: tipped up to `tilt` degrees, sunk `sink` metres. |
| `rows` | A row crop: `[between, along]` metres. The disc is cut into parallel strips across a seeded heading, one to each row crop the fill takes, with a headland between; the crop is drilled in straight rows along its strip, `between` apart, a plant every `along`. Its count comes from the rows, not `density`; thinned, its plants stand wider apart along the rows, so the rows stay whole. Each plant is its own scene item (`at`, count 1); items naming one plant at one detail share their draw calls, so a crop still costs one plant's. A vine (a trellis, which runs along its own x) is given the rows' `heading`, so its pieces stand end to end along the row; with `along` equal to the trellis's `width` the row reads as one long trellis. Other crops keep a random turn. |
| `structure` | Fields over the plant's own `structure`: each item names it inline (`{ "from": id, "structure": {...} }`), all of them one plant, so they still share their draw calls. |

`validateBiome(pack, has?)` lists what is wrong with a pack in plain words; `has(id)` checks the plant ids.

## What a fill does

1. **Which plants.** Up to `pick` plants of each layer, by weight, seeded: weighted sampling without replacement (Efraimidis and Spirakis, "Weighted random sampling with a reservoir", 2006). The layers then take turns, one plant each, while the draw calls allow (30 by default, less one for the soil disc, one for the lawn and one for a pond); a plant that does not fit is listed in `fill.left`. With about three draw calls a plant, a fill holds eight to twelve.
2. **How many.** Density × area ÷ 100 × the `density` option, rounded up or down at random by its fraction, so a sparse plant still turns up on a small disc as often as it should on average (and sometimes not at all: a 6 m disc of forest may have no tree).
3. **The floor.** With `floor`, the fill lays `cover` × area ÷ (0.8 π r²) patches of the mat (r its recipe radius), one to a clump, so layoutScene's clump centres (best-candidate sampling, Mitchell 1991) spread them evenly; their centres stay a patch's reach inside the edge, so the floor ends with the soil disc. With `water`, the fill places the patches itself the same best-candidate way, each an item at its place (`at`, count 1, all one draw call), each centre at least 0.7 of a patch's reach beyond the bank, so the pond stays open and only the patches' ragged edges overlap the bank. It costs one draw call. It is never thinned: past a fifth of the triangle budget its patches are drawn larger (a scale up to cover the same ground with fewer), so a 25 m disc has fewer, larger patches than a 12 m one.
4. **The triangles.** Each chosen plant is grown once at its detail and season and counted (or the `cost` option gives the figures). The lawn's tufts are spaced out until they take at most a third of the triangle budget. If the plants pass the rest, the detail of the small plant (grass, ground, litter, accents) costing most is halved, down to its `minDetail`, and again while they pass (up to twelve steps; a plant under a twentieth of the plants' triangles is left at its detail, as thinning saves more): many plants seen from afar are drawn simpler before any is left out. Then the grass, ground, litter and accent layers are thinned (by one share, down to a quarter), then every layer, then the last plants admitted go. `fill.calls` and `fill.triangles` are the totals, soil and pond included.

The same pack and options give the same recipe, byte for byte. Each item is grown as one seed variant (`variants: 1`), so its draw calls are its parts. Use the scene recipe with `createScene`'s default density of 1 (its own `density` would thin the small plants a second time).

## The packs

| Pack | Habitat |
|---|---|
| `temperate-forest` | European broadleaf woodland |
| `boreal-forest` | Taiga: spruce, pine, larch, birch |
| `meadow` | Lowland hay meadow (no canopy): a `meadow-turf` floor, standing grasses taller toward the edge, flowers in drifts |
| `wetland` | A marsh pond: willow, alder, reeds, lilies |
| `desert` | Sonoran and Mojave desert |
| `savanna` | East African savanna |
| `tropical` | Lowland rainforest |
| `mediterranean` | Maquis and garrigue |
| `alpine` | Near the tree line in the Alps |
| `heath` | Lowland heath on acid soil |
| `woodland-floor` | A wood's floor without its trees |
| `coast-dunes` | Temperate coastal dunes |
| `tundra` | Treeless arctic ground: dwarf willow, lichen, moss, cushion plants |
| `farmland` | A mixed farm on a `ploughed-earth` floor: cereals, maize, sunflower, tomato, cotton, sugarcane, pumpkin, grape vines, runner beans and hops on their full trellises laid end to end along the rows (each piece turned along its row), each in a strip of straight `rows` (cereals 1.3–1.6 m apart so the rows show); weeds, hedge and wall at the edge |
| `swamp` | Bald cypress, mangrove and spruce in black water, drowned snags, sphagnum, duckweed |
| `burnt-forest` | A conifer forest after a fire: charred snags and logs, sparse regrowth |
| `seabed` | Cold shallow sea floor on the `sand` ground pack: kelps, eelgrass, bladderwrack (the water is not drawn) |
| `coral-reef` | Warm shallow reef: corals, sea fans, sea whips (the water is not drawn) |
| `rocky-shore` | A temperate rocky shore at low tide: boulders, bladderwrack, mussel beds, barnacles, dulse, oarweed at the low-water edge, starfish and anemones (nothing under water) |
| `pond` | A still lowland pond: water lilies, a reed and club-rush belt in the shallows, hornwort and milfoil under the surface, sedge on the bank |
| `fantasy-grove` | Invented: mushroom trees and giant toadstools over an ordinary fern floor. Fantasy plants live only here |

When the disc outgrows the budget (a meadow at 25 m is 1,963 m² under the same 300,000 triangles as at 12 m) the order is: lower detail first, then thin the costliest layers, never the floor (its patches grow instead). A 25 m meadow therefore reads as covered ground with sparser plants on it.

Choices in the packs: the forests, heath, alpine and tundra carry mats (moss, lichen, cushion plants, leaf mould) and stick scatters in their litter layer, and some use a mat as the lawn plant (`ground.plant`), because a mat is cheap and two metres wide: at a spacing of about 1.8 m a few hundred of them cover most of the soil, where grass tufts left it bare. Dead and young trees are a small share (weight 0.2 to 0.6) of the forests' canopy and understory. Wall-bound vines (`ivy-wall`, `creeper-wall`, the curtains) are in no pack, since they need a wall to hang on; `liana-drape` (slung between its own two trees) is a rare accent in `tropical`. Water plants (milfoil, pondweed, duckweed, algae mat) are only in packs with a `water` pond (`wetland`, `swamp`). Seabed and reef discs have no water surface, so what stands on them is for a viewer who supplies the sea.

Floors of the later packs (litter mats with `blend: 1`, radius 1.5 m, about 350 triangles at detail 0.03, one draw call): `forest-litter-floor` (brown-gold leaf litter; `temperate-forest`, `woodland-floor`), `needle-floor` (rust-brown needles with moss patches; `boreal-forest`), `jungle-floor` (dark wet litter with green; `tropical`), `bog-floor` (sphagnum greens and reds; `swamp`, `wetland`), `ash-floor` (grey-black ash with a few green shoots; `burnt-forest`), `ploughed-earth` (`farmland`); `fantasy-grove` lays `moss-carpet`. A mat's body takes `surface.leaf` and its turned cover pieces `surface.autumn`, so in a floor `surface.leaf` is the ground's colour and `green` the share of the cover not speckled with `surface.autumn`. These packs have no lawn (`ground.plant: false`), which frees its draw call; the forests spend the freed triangles on more trees (a temperate fill at 12 m has 12 to 18) at canopy detail 0.2.

Floors and fills of the open-ground packs (T-913; mats as above, radius 1.5 m, 340–530 triangles at detail 0.03–0.05): `reef-floor` (grey rubble with coralline-pink crust; `coral-reef`, cover 1.5 so a few sand channels stay bare), `tundra-floor` (olive moss with rust dwarf-shrub patches; `tundra`), `alpine-turf` (short olive turf with holes; `alpine`, cover 1.5 so the rocky ground shows between patches), `heath-floor` (purple-brown heather mat; `heath`), `dry-turf` (straw-brown sparse grass with holes; `savanna`, cover 2.4, and `mediterranean`, cover 1.6 over stony ground). No mat is used where the bare ground is the habitat: `seabed` and `coast-dunes` (the `sand` ground pack, a CC0 scan; a mat's skin is painted foliage and cannot honestly be sand) and `desert` (`dry`). What the freed triangles buy: `seabed` a kelp forest (giant and bull kelp at detail 0.3, about 100 stems at 12 m) with one eelgrass meadow (one clump); `coral-reef` corals in touching clusters; `savanna` massed tall grass tufts; `mediterranean` lavender, rosemary and rock-rose in drifts; `coast-dunes` marram in drifts with tide-wrack and driftwood in one place near the edge (a `ring` plus one clump). `desert` is left sparse on purpose (about 70,000 triangles at 12 m): saguaro at detail 0.4 as the subject, shrubs spaced evenly by giving each its own clump (`clumps` equal to `density`, `spread` 0.1, so the best-candidate clump centres space them). A per-plant `detail` is a floor (`minDetail`, T-914): past the budget the fill thins a pinned plant rather than draw it coarser, so meadow's buttercup keeps detail 0.2 at 25 m too.

Water packs (T-914): `wetland` and `swamp` set their pond toward the default camera (`offset` z 0.28), keep their dry-land trees and shrubs to the far side with `arc`, stand reeds, cattail and club-rush in a belt in the shallows (`ring` [0.8, 1] of the pond, `inWater`), float duckweed, lilies and algae on it and stand a dead birch at its edge; the bog floor is kept off the water (above). `bluebell` is left out of the woodland packs: at a fill's detail (0.1) its flowers do not show; it draws as green leaves.

Fills revised (T-923): `meadow` stands knee-high `wild-meadow` grass in many small clumps over the whole floor (with one or two of meadow grass, tall fescue and quaking grass), on a duller, straw-flecked `meadow-turf`, and takes six flowers at pinned low details, each in a few overlapping drifts: buttercup (0.2), poppy, cornflower, meadow cranesbill and wild carrot (0.05), dandelion scattered; a thistle as an accent. Daisy (a lawn daisy, under the grass) and yarrow (yellow, drawn as flat plates at 0.05) are left out. `coast-dunes` masses its marram in many small clumps of mixed size. `wetland` and `swamp`: a larger, calm pond (`ripple` 0.15, so the trees' reflection holds, as in the hand-made pond scene) in a lighter green-brown (wetland) or tea-black (swamp) `colour`, a thinner reed belt in a few clumps with open water between, lilies, duckweed and algae in a few patches. `tropical` draws its canopy at detail 0.2 and banana and tree fern lower, so a 25 m disc keeps about eight trees. The `heath-floor` mat is brown heather out of flower with a purple share in bloom.

Fills revised (T-935): `farmland` grows `grape-vine` (posts and wires, rows 2.2 m apart), `runner-beans` (poles) and `hop-poles` (4.6 m poles and strings) as whole trellises, one every trellis width along the row and turned along it, so a strip reads as rows of trellis; they weigh more in the choice (2.4, 1.6, 1.2) but a seed may still take none (seed 1 at 12 m takes cereals, sunflower and pumpkin). `wetland` and `swamp` give their pond a `sky` colour (blue-grey `#6d7c88`, the swamp a darker `#56636d`) in place of the museum's near-black, so open water reads as water; the swamp keeps its reed belt and sedge to the far side and flanks (`arc`), so the near half of the pond is open from the default view. `meadow` has more than twice the flowers (buttercup 14, poppy 34, cornflower 40, cranesbill 32, wild carrot 12, dandelion 9 a 100 m²); poppy, cornflower, cranesbill and wild carrot are drawn at detail 0.1 where the budget allows (a 6 m disc) and at 0.05 (`minDetail`) where it does not, and one of thistle or nettle stands at the margin (`ring` 0.7–1). Fallen trees lie as rare deadwood (litter, density 0.12, kept to the middle third, `ring` [0, 0.3], so they do not run off the disc): `fallen-oak` and `fallen-birch` in `temperate-forest`, `windthrown-spruce` and `fallen-pine` in `boreal-forest`, the bare `fallen-pine` (0.3) in `burnt-forest`, `windthrown-spruce` on the swamp's far bank; on a 6 m disc a fallen tree can still reach past the edge. `tropical` takes `jungle-tree-monstera` (a jungle tree with a monstera climbing it) in its canopy; `coast-dunes` takes up to three of the seven driftwood pieces at the strand line beside its tide-wrack, drawn as the shipped meshes once the studio has loaded them (the scene path loads the mesh packs its plants name and rebuilds). Wall-bound vines (`monstera-wall`, `ivy-wall`) stay out of fills.

Sea and pond packs (T-981): `coral-reef` also takes finger, boulder, elkhorn and pillar coral in its understory (pick 4), tube and barrel sponges, sea anemones, feather dusters and soft tree coral on its ground (pick 4), and a giant clam or sea urchins as accents; `seabed` takes sugar kelp, oarweed, dulse and anemones on its ground (pick 4) and urchins and starfish among its accents. `rocky-shore` and `pond` are new (above). Figures at seed 1: coral-reef 12 draw calls, 96,019 triangles at 6 m and 298,104 at 12 m; seabed 14, 72,290 and 284,176; rocky-shore 9, 99,035 and 222,998 (the sandstone outcrop left out by the draw-call turn order); pond 13, 238,208 and 298,684. A biome pack cannot name `sea-lettuce` (biome.test.ts still bans the id from when an earlier plant of that name was removed), so the shore pack uses dulse in its place. A rock dressed by its tide bands (`dressMesh`, docs/RECIPE.md) is not part of any pack: a pack places whole plants on the ground.
