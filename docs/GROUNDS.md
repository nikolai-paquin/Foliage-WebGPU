# Grown ground

A ground is a stretch of land covered with the repo's own plants: a meadow, a forest floor, a dune. One small file,
`grounds/<id>/ground.json`, says what it is made of; the library bakes its floor into four pictures that repeat without
a seam and draws the rest round the camera. It is the plant version of Crag's "stone ground" (Crag `docs/EXPORT.md`),
and its pictures are made so the Terrain tool can take them the same way (Crag `docs/TERRAIN-ASK-GROUND.md`).

Two entries, neither in the base runtime, the add-on, the element or r3f:

- `@foliage/core/ground` (pure, runs in Node): the recipe's type, `validateGround`, `standCell` (where the stood plants
  stand in one 8 m cell), `floorLayout` (where the floor's pieces lie in the baked square), `groundAbout` (the JSON file
  beside the pictures), `zipStore` (a stored .zip), `seamRatio` and `meanColour`.
- `@foliage/three/ground`: `bakeGround(renderer, ground, recipes)`, `createGroundMaterial(baked)` and
  `createGroundCover(ground, options)`.

## The recipe

```json
{
  "version": 1, "id": "meadow", "name": "Meadow", "span": 4, "seed": 11,
  "floor": { "litter": [{ "id": "meadow-turf", "share": 0.75 }, { "id": "dry-turf", "share": 0.25 }],
             "soil": "#4a3a26", "bare": 0.1, "patch": 1.5, "cover": 0.5 },
  "cover": { "grass": [{ "id": "meadow", "share": 0.7 }, { "id": "wild-meadow", "share": 0.3 }], "patchiness": 0.6, "scale": 7 },
  "stood": [{ "id": "buttercup", "density": 0.25, "clump": 0.5, "where": { "patches": 0.7, "scale": 10 } }]
}
```

| Field | Meaning |
| --- | --- |
| `span` | The side of the baked square, metres (0.5 to 32). |
| `size` | The pictures' side, 1024 (default) or 2048 pixels. |
| `seed` | Every random choice (default 1). |
| `floor.litter` | Litter and ground-mat recipes (`plants/litter/*`) by id, each over its share of the square, in patches. May be empty (bare sand). |
| `floor.soil` | The bare ground between them, `#rrggbb`. |
| `floor.bare` | How much soil shows, 0 to 1 (default 0.15). |
| `floor.stones` | Small stones by colour only: `{ share, colours: [..], size: [min, max] }` (metres). |
| `floor.patch` | The size of the floor's patches, metres (default a third of the span). |
| `floor.cover` | How much of the cover's grass is baked into the picture, seen from above, 0 to 1 (default 0). |
| `floor.paint[]` | Up to 6 patches painted over the floor by noise, with soft ragged edges (T-975): `{ colours: [..], share, scale, height, dot, rough, under, soft }` (`soft` 0 to 1 widens the edge, T-978: moss cushions). `share` of the square in patches about `scale` m across, mixed grain by grain from `colours`, raised `height` m. With `dot` (m) only round dots that wide are painted through the patches (far flowers, shells, pebbles). `under: true` paints bare soil only, under the litter (moss between leaves). |
| `floor.relief` | The soil's relief (T-975): `bumps` m of lumps `bumpScale` m across (crumbs, hummocks) and `ripples: { length, height, angle, wander }`, wind ripples with a long stoss and short lee slope (Sharp 1963; Bagnold 1941), crests across `angle` (degrees from +x). |
| `floor.tone` | The litter graded after it is drawn: `saturation` 0 to 2, `tint` `#rrggbb`, `gain` 0.3 to 2. |
| `floor.world[]` | Up to 4 patches laid in world space by the floor material, not baked, so they never repeat with the square (T-975): `{ colours: [1 or 2], share, scale, soft, rough, flat }`. Each keeps the square's fine texture in its colour; `flat` smooths the relief (moss, mud). Placed by one packed noise texture read at four turned world scales (53, 19.3, 7.9 and 2.9 m) shared with the macro, each patch a channel weighted over the scales by its size; unused patches are compiled out (T-978: four reads a pixel for the macro and all patches, where T-975 read up to nineteen). Not in the exported maps (they are a property of the place, not of the square). |
| `floor.graze` | T-982: `{ colour, amount }`, the floor's colour seen at a grazing angle (sRGB), toward which it goes by up to `amount` (default 1) as the view falls from about 7 degrees above the ground (14 m from an eye) to 2 (57 m), its light and dark kept, so beyond a field's reach the floor reads as the crop seen side-on (wheat field: `#b09050`). Compiled out when absent. |
| `floor.macro` | How much the laid floor lightens and darkens over tens of metres, 0 to 0.4 (default 0.08), so the square's repeat does not show from afar. |
| `floor.drift` | T-1014: `{ amount, colours, hue }`, the floor's second scale, laid at draw time: over drifts some 10 to 40 m across up to `amount` (0 to 1, default 0.7; 0 off) of the square's pieces, highest rank first, take a fill colour with half their own light and dark kept, between two `colours` (sRGB; default the means of the two layers covering most of the square); `hue` (0 to 0.2, default 0.05) warms and cools the floor over drifts. See "The floor's second scale". |
| `floor.turn` | T-986: the most each hex patch of the laid square is turned, degrees, 0 to 180 (default 180, or 12 where `floor.relief.ripples` or `cover.rows` is set, whose direction must hold). With a turn as well as an offset one feature of the square is not seen again the same way round, so its repeat is not counted from above. |
| `cover.grass` | Grass recipes (`plants/grass/*`) with shares, drawn by the grass field. |
| `cover.amount` | The share of the ground under grass at all (default 1; below it the grass grows in patches with floor between). |
| `cover.patchiness` | 0 mixes the grasses tuft by tuft, 1 gives each its own patches (default 0.6). |
| `cover.scale` | The patches' size, metres (default 6). |
| `cover.heads` | T-980: the share of the grasses' seed heads drawn as cards, 0 to 1 (default 1); the rest show as a haze of their colour on the blade tips. A dense crop's ears are most of its cost near the eye (wheat field 0.6, hay field 0.7, meadow and pasture 0.8). |
| `cover.topFade` | T-980: how far the grass layers beyond the near one go over to the floor's mean colour, their normals to the ground's, seen steeply from above, 0 to 1 (default 0.8), so from a height the far sward is not coarse strokes. |
| `cover.rows` | A sown crop (T-978): `{ spacing, angle }`, the tufts drawn onto rows `spacing` m apart running at `angle` degrees from +x. For furrows under them give `floor.relief.ripples` the same length and `angle + 90`. Rows read near the eye only: the far layers' cells (0.6 m and up) are wider than a cereal's rows. |
| `cover.from` | T-993: the grass field starts this far from the eye (m), its blades coming in one by one over the third inside it, and its layers wholly inside are not built: a crop stood as plants near the eye (give the stood plant `reach` the same) and drawn by the field beyond. |
| `cover.rows.width` | T-993: each blade held within this many metres of its row's line, softly, in every layer, so soil shows between the rows however wide a far tuft is (maize field 0.2). |
| `cover.density`, `cover.radius` | The field's density (a multiple of its default) and reach (default 60 m). |
| `stood[]` | Plants stood on the ground, any kind (bamboo, palms and vines too, T-982), by id: `density` (a square metre), `size` [min, max] scale, `clump` 0 to 1, `reach` (metres; default by the plant's height), `where`: `{ mask, slope: [min, max], patches, scale }`. `mask` names a mask the game gives (`shore`, `wet`, `dry`, `shade`, `hollow`, ...). Up to 12 (T-978; 8 before). |
| `stood[].line` | T-991: stood along lines in place of over the ground (wrack on a strand line, a crop in drilled rows): `{ width, angle, offset, lines, gap, every, wander, length, turn }`, `lines` (1 to 4) lines `gap` m apart at `angle` degrees from +x through `offset` m across, repeated every `every` m (0: one set), each wandering side to side by up to `wander` m over about `length` m (default 20); plants within `width` m across, turned along the line by up to `turn` degrees (default 15) and end for end at random. `density` is then plants a metre of line. `where` and `clump` thin it as a chance to keep; `where.slope` is not applied. Laid by `lineCell` in world space, deterministic, a plant in one cell only. |
| `stood[].far` | `fleck` (a flower's default: its heads drawn as flecks of their colour beyond the middle ring) or `none`. |
| `group` | The environment, for the page's list: `Fields`, `Open land`, `Woods`, `Wet`, `Shore`, `Gardens`, `Under water`. |
| `sky`, `deep` | For the studio's page only. |

A recipe must validate (`validateGround` returns the errors) and stay under 2,048 bytes.

## The baked floor

`bakeGround(renderer, ground, recipes, { size })` grows the floor's plants, lays them over the square (each piece that
crosses an edge is laid again a span over, so the square repeats without a seam) and draws them from straight above
with an orthographic camera: once in colour under an even light from all round, and in data passes for height,
normals, occlusion and roughness. It needs a WebGL 2 renderer with float colour buffers and returns null without one.
A path with no renderer, for a command-line tool, is not offered: the floor's colours come from the leaf shader and its
painted atlas, which only a renderer runs; the studio's **Export maps (.zip)** is the way to get the files.

The pictures, in Crag's format (RGBA bytes, row by row, the first row at z = 0):

| File | Contents |
| --- | --- |
| `<id>_ground_colour.png` | sRGB colour. |
| `<id>_ground_normal.png` | x right, y down the rows (+z), z up, each 127.5 + 127.5 × the part. |
| `<id>_ground_orm.png` | Occlusion in red, roughness in green, blue 0. |
| `<id>_ground_height.png` | Red (and green and blue), 0 to `heightRange` metres. |
| `<id>_ground.json` | `generator: "foliage"`, `kind: "ground"`, `id`, `size`, `span`, `heightRange`, `pitch` (0), `stones` (0), `cover`, `options`, `maps`, `reading`, and our own `meanColour`. |

Where ours differs from Crag's: `generator` is `foliage`; `pitch` and `stones` are always 0 (no pressed pattern, no
counted stones); `cover` is the share under litter, grass or stones; `meanColour` is added (sRGB); `options` holds the
recipe's `floor`. The studio's zip also carries the recipe as `<id>.ground.json`. The cover's grass is in the colour
picture only (its blades would make the height picture a metre deep), and its pixels are matched to the field's far
colour (`fieldGroundColour`), so that far off, where the field has thinned away, the floor reads as the sward.

The bake then grades the litter (`floor.tone`), matches the picture's mean toward the field's far colour by the
share under grass (`cover.amount`), adds the relief under everything and lays the paints over it (`paintFloor` and
`floorRelief` in `@foliage/core/ground`, pure). Bare soil's normal comes from the height picture alone. Height
ranges of the three first grounds: meadow 0.15 m, broadleaf forest floor 0.12 m, dune 0.09 m.

`createGroundMaterial(baked)` makes a lit material that lays the pictures by world place (x and z over `span`), so a
terrain mesh needs no texture coordinates; it lays the square in triangular patches each thrown by its own offset
and, since T-986, turned by up to `floor.turn` degrees (Mikkelsen, "Practical Real-Time Hex-Tiling", 2022; the normal
picture is turned back with its patch so the light still falls the right way) so the repeat does not show as a grid.

## The cover round the camera

`createGroundCover(ground, { renderer, recipes, height, masks, quality, clear })` draws:

1. the floor, on a patch of land round the camera (or `floor: false` and the game puts `cover.floorMaterial` on its
   own terrain);
2. one grass field a grass (`@foliage/three/field`), mixed by share and patches through the field's `share` option;
3. the stood plants, laid by `standCell` cell by cell (each 8 m cell seeded by a hash of its place, so plants never
   move), drawn instanced in rings (T-975): near (to `nearRing`, default 3 + 3 × quality m) the plant grown at
   `nearDetail` (0.6); the middle ring the plant at detail 0.3 with its leaves in the game tier's lite leaf material
   (`createLeafLiteMaterial`, its colour gain 2.2, matched to the near ring within 8 RGB on lady fern), a flower without its stems; beyond it (from 5 + 5 × quality m) a flower is only its
   heads, one small quad each turned to the eye in the petal colour (`ground-flecks.ts`), never under 1.5 pixels, with
   only the share of them kept that holds the true area (Cook and others, "Stochastic Simplification of Aggregate
   Detail", 2007), out to the plant's reach (at least 30 m). Each hand-over is a per-plant dither (`withFade`).

Call `update(camera, time)` each frame. `quality` (0.25 to 1) scales every density. `stats` gives draw calls and
triangles by layer.

## The studio page

`/ground.html`: the grounds in a list grouped by environment (keys 1 to 9, `[` and `]`), walked at eye height (space
or the Walk button stops and starts, drag to look), the settings on the right, live: name, **Save** (downloads
`ground.json`: a page cannot write into the repo, so put the file at `grounds/<id>/ground.json`), **Copy**, **Reset**,
**Export maps (.zip)**; floor shares, paints, variety afar, span; each cover grass's share; each stood plant's density
and size; sharpness 1024/2048; quality; and a readout of frame time, draw calls, triangles and texture memory.
`?ground=<id>&view=top|tile&up=<m>&beside&bench=60` for pictures and timing (see the file's header).

## Light (T-978)

A ground bakes no light into itself. The floor's colour picture is drawn under an even light from all round, so it is
the litter's own colour; the floor material, the grass field and the stood plants are lit by the host's lights and
take its shadows (the stood plants and the field receive them; neither casts). A floor under trees is in shade because
the game's canopy shades it: its shadow map, or a lower sun and stronger sky light where the game has no shadows. The
studio page stands the `Woods` grounds in such a light (sun 1.5 in place of 2.6, sky light 1.5 and greener) to show
them as they would be under a canopy; that is the page's staging, not the ground's.

## Seen from above (T-978)

The grass field's layers hand over by distance from the eye counting the camera's height above an eye's (1.7 m over
the ground), so from above the layers go by how far the tufts are, as the stood plants' rings already did. Before,
from 20 m up the near layer drew a disc 8 m across of finer, paler grass under the camera. A far layer's blades are
also widened (to 1.6 times) and their colour read further up the blade when seen steeply from above, so the layers
agree from above as well as from the eye. Ring means from 20 m straight above, three places averaged, step by at most
5 to 7 of 255 from ring to ring (hay field, meadow, dune, moor); from eye height the field is unchanged.

## Trees over a ground (T-980)

`trees: [{ id, density }]` (up to 4; density in trees a hectare) names the trees a ground lies under. It is optional and
is not part of the floor or the exported maps: `groundPlants(g).trees` lists them for a host that wants to stand them,
`groundMissing(g, has, true)` checks them. The studio page stands them with the library's own forest code: placed by
`scatter` (`@foliage/core/world`), drawn by `createForest` (`@foliage/three/world`) in the game tier's forms from
`bakeGamePlant` (the leaf near form with baked bark to 40 m, then the far form), with the sun's shadows on (a 2048 map
over 90 m round the eye) and the grass and stood plants cleared round the 8 trunks nearest the eye. A 5 m path down the
walk is kept free of trunks. `&notrees` shows the ground alone in the T-978 canopy light.

## Feet, tone and the middle ring (T-982)

- **Feet.** `cover.setClear(discs)` (and `clear` at creation) also darkens the floor round each disc, from 0.55 at its
  edge to nothing at 2.6 radii (`setGroundFeet(floorMaterial, discs)` for a host's own terrain; up to 8 discs), and lays
  one copy of the floor's main litter (the largest share) at each disc's foot, spread to 2.4 radii and raised half as
  much again, so a trunk does not meet the floor on a hard line (`bank: false` leaves the litter out; one draw call,
  about 20,000 triangles for 8 trunks on the broadleaf floor). The page's discs are the trunk's own foot: the widest
  its bark reaches within 0.3 m of the ground, roots' flare included, times 0.8.
- **Tone.** The broadleaf floor has no `floor.tone`: untoned, its baked colour matches the litter plants it is made of
  in sun and in shade (sRGB means from 2.5 m above, the floor without its paints against the share-weighted grown
  litter: sun 58/34/16 against 57/33/13, shade 13/5/0 against 13/6/0; the whole floor with its world patches from
  25 m, three places, sun 59/40/19, shade 12/7/1). T-980's saturation 1.8 and gain 1.5 made it 125/57/1, orange-red in
  sun. Use `tone` to grade a floor that has no plants of its own colour to match, never to boost one that has.
- **Middle ring.** Stood plants' leaves in the middle ring now keep the plant's own detailed leaf material
  (`midLeaf: 'detailed'`, the default; `'lite'` for the game tier's lite material as before): the lite material's own
  light left bracken 8 RGB greener than its near ring and heather and gorse 25 to 30 lighter; the middle ring cost the
  same (0.23 ms on the heath at 1920 x 1080 @2). A bush is thinned to 8,000 and 1,500 triangles whatever its size
  (heather at 3,500 near was sparser than it had been; at 900 in the middle ring its enlarged flowers were 22 lighter
  than near; at 1,500 the two rings are within 4).

## Stood bushes and ferns, and stems (T-980)

A stood bush or fern is drawn in thinned forms (growGameLeaf, `@foliage/core/game`): a bush at 8,000 near and 1,500
in the middle ring (T-982; T-980 used the game tier's own budgets, a small bush 3,500 and 900), a fern at 6,000 and 1,500, flowers on
them enlarged at most twice. Their bark, and a flower's stems, are baked once into a picture of the mesh's own surface
(`createLeafNearPlant`, bark `'baked'`): on the heath the detailed bark shader on heather's many thin stems was 1.8 ms
of each ring and the leaves 0.3; on the hay field queen anne's lace's stems 1.2 ms. `createGroundCover`'s `thin: false`
keeps the old forms. Stood plants are drawn nearest first, the near ring before the middle ring, both before the grass
and the floor. `stats.missing` lists ids the recipes did not give (the ground draws without them; the page shows them
with `&drop=<id>,<id>`), `stats.forms` each stood plant's triangles near and in the middle ring.

## Wood light, logs, crops afar, and under water (T-983)

- **A wood's light on the page.** A `Woods` ground that stands under its trees is lit as under a canopy: sky light 3.8
  and green-tinged (`#b4cc9c`), a warm bounce from below (`#6a5a3e`), the sun at 2.0 with soft-edged shadows (three's
  PCF taps spread over 3 texels, `sun.shadow.radius`), and the exposure at 1.4, as an eye adapts to shade. Before
  (sun 2.6, sky 1.8, exposure 1), ACES's toe took dark litter in shade to near black. Shaded floor against sunlit, sRGB
  luma from 6 m above: beech wood 0.09 before, 0.35 after; jungle floor 0.17, 0.44; bluebell wood 0.24, 0.55; autumn
  leaf floor 0.10, 0.36. Page staging only (`&stage=trees` gives it without the trees, `&exposure=` sets the exposure);
  the ground still bakes no light.
- **Bamboo as a grove's trees.** `trees` may name bamboo (and palms): `bakeGamePlant` and `createForest` take them as
  they are. The bamboo grove stands giant bamboo and bamboo as its trees (250 and 350 a hectare); its stood plants fell
  from 3.1 ms to 1.1.
- **Logs' bark baked.** A stood log, limb or root tangle wears its bark baked (`createLeafNearPlant`, bark `'baked'`,
  1024 near and 256 in the middle ring): root-tangle was 1.3 ms of the jungle floor, fallen-limb 1.0 of the autumn
  floor, nearly all the detailed bark's relief march over thin roots and twigs (now 0.02 and 0.76). `logBark:
  'detailed'` (page `&logbark=detailed`) keeps the detailed bark near.
- **Crops afar.** The grass field's far fade, by distance and at a grazing angle, goes to `groundFarColour` (default
  `groundColour`); `createGroundCover` gives it the floor's `graze` colour where the ground has one, so the far blades
  meet the floor as it is seen there rather than its dark top-down mean. For an ear crop (`head: 'ear'`) the whole
  share of the ears' colour goes to the blades' tips in the layers that draw no ear cards, from low on the blade.
  Wheat field at eye height, ring means 15, 20, 25, 30, 40 m: before 151, 144, 140, 125, 111 (red); after 153, 150, 149,
  152, 158. Hay field and meadow have a `graze` colour now as well; the meadow still steps by 9 to 13 at its layer
  hand-overs (12.5 to 15 m and 20 to 30 m).
  T-998 found why. Grass coverage stays at 0.93 to 1 in every ring, so it is not the floor showing through. Each
  layer beyond the near one has sparser blades, so the eye sees deeper into them, to their darker lower parts. Seen
  alone at 15 to 20 m, meadow's far layer reads 44 in luma against 67 for the layer inside it. Each layer gets
  brighter with distance, then the grass drops back where the next layer takes over. Hay's step at 8 to 15 m comes
  from the head cards of its second layer, which end at 10 m (+27 luma with them, against without). The pale
  `graze` colour, reached by both the floor and the far fade from 15 to 30 m, makes barley's step. The field's
  `farLight` option lights a faded blade as the floor. It also reads each layer's colour at the depth the near
  layer would show, through the sward taken as a turbid medium (`seenDepthOf`). It brings meadow from 8.9 to 6.6.
  It leaves hay at 7.5 and makes wheat (8.2), wildflower meadow (7.0) and barley (22.5) worse. So
  `createGroundCover` leaves it off.
- **Seed heads afar (T-999).** At eye height the heads stand over the leaves, so the share of the view they take
  grows with distance as the eye's ray runs flatter through them: 1 - exp(-A / s), A the side-on area of a square
  metre's painted heads, s the sine of the ray to the ground (Nilson 1971's gap fraction). The field's `headCover`
  option (`createGroundCover` sets it; field.html and world.html do not, and compile what they did) takes the haze on
  the blades' tips to that cover for the heads a layer does not draw as cards. The second layer's cards go one by one between the near layer's reach and 0.8 of its own
  (4 to 8 m at radius 60), their share of the haze rising as they go, so cards hand over to haze over a band, not at
  the layer's edge. An ear crop keeps its cards to the layer's edge and counts its heads at half (`EAR_COVER`).
  Barley's `graze` is now the crop's own mean at 10 to 15 m (`#8a8144`, was `#aca060`). Worst step between
  neighbouring rings (`rings.mjs`, 3 places x 3 headings) before / after: see the T-999 report; hay 7.5 to 4.4,
  barley 18.4 to 7.6 (the 7.6 is 2 to 4 m, the rows' soil seen near the feet, as before).
- **Under water.** An `Under water` ground is drawn through the add-on's underwater medium (`addOns.medium`,
  `addOns.caustics`): the water's tint (the ground's `sky`) over distance, half hidden at `deep` metres (default 12),
  cooler light from above, a dark blue bounce from below, the moving light patches on the floor. Page staging.
- **Floors that repeat.** Mats (`sphagnum`, `bog-floor`, `algae-mat`, `reef-floor`) baked into a 5 m square show as
  diagonal stripes or blotch grids from 25 m; the bog, reed bed and river bank use a 10 m square, and the sea floors lay
  their algae and coralline crust as world patches, not litter.

## Stamps, far colour and the page's switches (T-986, T-987)

- **Second litter form.** Each litter recipe is grown twice for the bake, the second time from its seed + 7919, and
  `floorLayout` gives every other piece (by a hash of its cell, `FloorPiece.variant` 0 or 1) the second form; pieces'
  sizes spread over 0.7 to 1.3 (T-974: 0.8 to 1.2). Before, one mat's outline was stamped across the whole square and
  counted easily from 25 m. With `floor.turn` (see the table) these took the identical-blob repeat out of the open
  grounds seen from above.
- **`groundFarColour`.** `createGrassField`'s option (`@foliage/three/field`): the colour the field's far fade goes to,
  by distance and at a grazing angle (default `groundColour`). `createGroundCover` passes the floor's `graze` colour
  where the ground has one, so far blades meet the floor as it is seen there.
- **`logBark`.** `createGroundCover`'s option, `'baked'` (default) or `'detailed'`: a stood log, limb or root tangle
  wears its bark baked into a picture of its own surface, or the detailed bark shader near the eye (page
  `&logbark=detailed`).
- **`&hide=floor,grass,stood`** on `/ground.html`: those layers left out of the picture, to find which one carries a
  repeat or a colour step.

## Mats in many sizes, flat stones (T-992)

- **Mat sizes and a mask.** `floorLayout` gives each litter piece a size from 0.45 + 1.55 u³ (u uniform): most mats
  small, about one in eight over 1.5 and the largest 2 (T-986: 0.7 to 1.3), on cells 0.8 of the smallest mat's
  radius (0.9 before), so large mats lie with many small ones over and between them, overlapping, in place of one
  size class packed edge to edge (the Y-shaped soil gaps of the steppe and stubble seen from 25 m). The chance a cell
  keeps a mat swings by a patch noise two cells across the square from about none to all, so some ground is open and
  some closed over. Many small patches and few large ones is how plant cover in open land is laid out (Kéfi and
  others, Nature 2007). The sizes and the mask come from their own stream; every ground's floor changed with it.
- **Stones.** A floor's stones are flat pebbles 0.12 as high as wide and 0.55 to 1 as wide as long, sunk a little:
  as round domes 0.35 high their normals lit each one as a bright-rimmed disc, read as bubbles on the sea floors.
- **Kelp floor.** Stands giant kelp and bull kelp (scaled to 4 to 8.5 m under its 10 m of water); oarweed and sugar
  kelp, whose own forms bow over and lie along the bottom, are no longer stood on it.

## Bench, lines and maize (T-991)

- **Bench.** `/ground.html?bench=<frames>&reps=<n>&warm=<frames>`: after a warm-up drawing every state, each rep draws
  the states frame by frame in turn (empty, the ground, the floor alone, the grass alone, the stood plants alone), each
  frame read back before the next so its timer query holds it alone; the figures are medians over reps with the
  lowest and highest rep, and `bimodal` names any state whose frames split into two groups. `&piped` (no read back) is
  not valid on ANGLE's Metal: the queue's wait was counted (13 ms an empty frame). `&pause` pauses after each frame.
- **Lines.** `stood[].line` (see the table); the strand line's wrack lies along two wavy lines.
- **Maize.** The grass field draws a cob crop (`head: 'cob'`) at 1.7 times its height, upright and less curled: the
  detailed maize stands 2.2 m on its cane where the field's blades came to the knee. The maize field is the field
  alone in drilled rows 0.75 m apart; maize as stood plants was not used, its recipe being a patch of stalks 0.9 m
  across (4,139 triangles at detail 1), too wide for a row and too dear to stand to 25 m.

## The grounds

42 grounds, by the page's groups:

| Group | Grounds |
| --- | --- |
| Fields (9) | barley-field, hay-field, lawn, maize-field, meadow, pasture, stubble, wheat-field, wildflower-meadow |
| Open land (10) | alpine-turf, burnt-ground, desert-scrub, garrigue, heath, moor, savanna, snow-patched, steppe, tundra |
| Woods (9) | autumn-leaf-floor, bamboo-grove, beech-wood, bluebell-wood, broadleaf-forest-floor, conifer-forest, jungle-floor, oak-wood, orchard |
| Wet (4) | bog, reed-bed, river-bank, salt-marsh |
| Shore (3) | dune, shingle, strand-line |
| Gardens (3) | cottage-garden, garden-lawn, vegetable-patch |
| Under water (4) | kelp-floor, reef-rubble, sandy-seabed, seagrass-bed |

## Maize in rows (T-993)

- **Stood stalks near the eye.** The maize field stands `maize-stalk` (a grass patch of one stalk: 2.3 m with its tassel,
  8 two-ranked leaves 8 cm wide, one or two ears; 506 triangles near, 297 in the middle ring) along drilled rows 0.75 m
  apart, 5 plants a metre of row (`stood[].line`, `every` 0.75), out to 18 m; the field's taller maize blades come in
  from 12 to 18 m (`cover.from` 18) and are held to 0.2 m of their row (`cover.rows.width`). The floor bakes no grass
  (`floor.cover` 0) and its blades keep their green from above (`cover.topFade` 0). Bench at 1920 x 1080 @2: 2.42 ms
  (2.32 to 2.51 over 5 reps), stood 2.26, grass 0.13, floor 0.36; 12 draw calls, 1.28 M triangles.
- **The page.** A ground whose rows are 0.5 m apart or more is walked down the middle of a gap along the rows;
  `&edge` stands 4 m outside the crop (grass and stood plants kept beyond a line across the rows) looking in.

## Checks and the maize floor (T-995)

- **The field's options spliced in only when set.** `from` and `rows.width` (T-993) are added to the grass field's
  program text only when given, so a field without them (`field.html`, `world.html`, every ground but the maize field)
  compiles the same text as before them: for every grass recipe, with field.html's, world.html's and a rows option, the
  vertex and fragment text, defines, cache key and geometry bytes are identical to the previous commit's, except maize
  and maize-stalk, whose cob crop the field draws 1.7 times taller (T-991).
- **`&hide=stood`** on `/ground.html` now hides the stood plants (by the camera's layers: the cover's update set their
  `visible` again each frame, so before it hid only the floor and the grass).
- **Maize floor.** Plain tilled soil: no litter, crumbs of lighter and darker earth, a few small weeds as dots, a few
  small stones. `maize-stalk` is grown from seed 3115 (one stalk, 919 triangles at detail 1; seed 3113's outline at
  detail 0.1 was 21% narrower than at full detail) and its `width` is 0.03, the largest the validator takes.

## Cheaper shadows on grass (T-996)

- **`shadowFilter`.** `createGrassField`'s option (`@foliage/three/field`): `'one'` reads the shadows the tufts receive
  with one hardware-compared fetch a pixel (2 x 2 texels weighted bilinearly, percentage-closer filtering after Reeves,
  Salesin and Cook 1987) in place of three's five on a turned disc; `'far'` only beyond the near layer; `'vertex'` once
  a vertex beyond the near layer. Spliced into the program only when set and the renderer draws PCF shadows, so
  field.html, world.html and every ground without trees compile the same text as before (checked for every grass
  recipe). `createGroundCover`'s `grassShadow` passes it (default `'one'`; `'scene'` keeps three's filter); page
  `&grassshadow=scene|one|far|vertex|off`. Orchard on the bench: 3.13 ms with three's filter, 2.86 to 2.94 with one
  fetch; the per-vertex lookup was dearer (3.27), the far layers' vertices outnumbering their pixels.

## Clumped pieces and dissolved rims (T-1001)

From 25 m stubble, moor, alpine turf, pasture, river bank and the cottage garden showed stamped mats, and the conifer
forest even green dots. Taken apart with `&hide=` and the baked square alone (`&view=tile`): the litter's pieces lay on
a jittered grid, so evenly spaced; a minor litter (moss among needles, turf rosettes on soil) was one piece every so
often, never a clump; every mat ended on its own hard outline, the step of its mean colour against what lay round it.
Every ground's floor changed with this; no screenshot baseline depends on grounds.

- **Places.** `poissonTorus`: Bridson's Poisson-disc sampling ("Fast Poisson Disk Sampling in Arbitrary Dimensions",
  2007) over the square taken as a torus (distances round the wrap, so the set tiles), the places about as many as the
  grid's. A density mask at two scales (two and five cells across the square) keeps from none to all of them, so the
  floor is closed over in places and open in others.
- **Clumps.** Each place goes to a litter by its share band times the intensity of that litter's Thomas cluster process
  (`thomasField`; Thomas, "A generalization of Poisson's binomial limit for use in ecology", Biometrika 1949): clumps of
  about six pieces. `floor.clump` (0 to 1, default 0.6) is how much: 0 lays by share alone. Stones are a Thomas process
  too (about a dozen to a clump over 0.3 m, a quarter thrown alone).
- **Sizes.** 0.4 + 2 u⁴ of the mat's size: two in three under 0.8, one in seven over 1.5, the largest 2.4 (T-992: 0.45
  to 2).
- **Tone.** Each piece has a `tone` (-1 to 1, shared with its wrapped copies): its colour 7% lighter or darker and 3%
  warmer or cooler, so pieces of one litter are not all one colour.
- **Rims.** `floor.edge` (0 to 1, default 0.6; 0 keeps the hard outlines): over that outer share of a piece's body (the
  radius holding 80% of its vertices; the box's reach was set by stray blades), its edge ragged by a tiling noise a
  piece across, its coverage falls from 1 to 0 and each fragment is kept only above a fine tiling noise (2.5 cm grains),
  in the colour and the data pass alike: stochastic transparency (Enderton and others, "Stochastic Transparency",
  2010), so the layer under it shows through in growing specks, and filtered from afar the piece is blended into it.
  Then, on the read-back, over the same rim the piece's own mean colour and height (a 2 cm blur) go to the ground's
  round it (a blur 0.6 of a mean piece), its grain kept (Porter and Duff's "over", the layer under taken as that mean).
  A piece's wrapped copies are laid by the larger of its two forms' reach (T-986 used the first form's, which could
  cut a larger second form at the seam).
- **Cost.** The same pictures (1024 or 2048 a side) and passes: no extra render; two 256 x 256 noise textures for the
  bake; the rims' blurs on the CPU. Bake times on the busy machine for the seven grounds rose from 0.9 to 2.7 s before
  to 1.1 to 3.0 s (stubble 0.92 to 1.59; most of it the growing, as before).

## One far-brightness model (T-1000)

- **`farLight` on for grounds.** The grass field's seen-depth lift and floor light (T-998) are now taken only for the
  share of the blade the seed heads' haze leaves (`gfHz`: `uHaze`, and with `headCover` the heads' cover along the
  eye's ray), so they no longer add to an ear or head crop's own far colour. `createGroundCover` passes `farLight` 1
  (option `farLight: 0` gives the old shading). Worst step between neighbouring rings (`rings.mjs`), same tree, without /
  with: meadow 8.9 / 7.6, wheat 6.2 / 6.2, barley 7.6 / 7.6, steppe 11.4 / 11.4; with it, hay 4.4, pasture 7.3, lawn
  5.5, wildflower meadow 5.4, maize 4.2 (its step at 4 to 5 m, the stood stalks, inside the field's `from`).
  field.html and world.html compile what they did.
- **`holdCover`** (`createGrassField`, default unset, not set by any ground yet): the far layers planned for a sward
  thinner than the recipe's and their blades widened past `WIDEST` to keep the cover. On the steppe it held the grass's
  cover (0.36 to 0.78 of the view at 20 to 25 m) but the far blades are darker than the floor, so its step went 11.4 to
  12.9; left off.

## Island, coast and other grounds (T-1002)

23 grounds added as recipes only (no code), for the owner's island first, then other places; 65 in all.

| Group | Added |
| --- | --- |
| Shore (4) | black-sand-beach, cliff-top-turf, coastal-scrub, tropical-beach |
| Wet (3) | mangrove-mud, paddy-field, tidal-mudflat |
| Woods (5) | cloud-forest-floor, fern-gully, gold-leaf-wood, palm-grove, persimmon-orchard |
| Open land (4) | bamboo-grass-slope, lava-field, silver-grass-plain, volcanic-ash |
| Fields (4) | lavender-field, prairie, sunflower-field, tea-terrace |
| Under water (3) | coral-sand-flat, lagoon-floor, rocky-reef |

Rows (lavender, sunflower, tea) are stood plants along `stood[].line`, reaching 25 m; beyond, the floor carries the
crop's colour (lavender's purple dots). Plants these grounds would want and the repo lacks: beach morning glory or
another sand creeper, a palm-frond or coconut-husk litter, Japanese black pine, susuki (Miscanthus), bush clover,
mangrove seedlings or pneumatophores, a rice-paddy water floor, a lava or scoria litter mat.

Second pass (T-1009), recipes only: the rocky reef stands giant and bull kelp with oarweed, sugar kelp, wracks,
coralline crust, urchins, anemones, sponges and starfish on a mid grey-brown floor, in the kelp floor's water; the
prairie's grass is tall fescue and wild meadow (switchgrass's bare panicles and feather reed grass's ears read near the
eye as sticks and flat cards); the silver grass plain is savanna and fountain grass, two grasses, 70 draw calls; the
lava field is bare dark rock with lichen as painted dots, clumped polypody, sword fern, houseleeks and sedum; the
tropical beach has a ground creeper (`wild-creeper`) and its stood palms on the `dry` mask; the paddy's rows are 0.5 m
apart, so the page walks a gap and water shows near the eye; tea, lavender and sunflower carry their crop's colour
afar through `floor.graze`. A black eye picture of the tea rows was the page reloaded by the dev server (a file edited
under it) between `__ready` and the screenshot, not the recipe.

Third pass (T-1015), recipes only. Rows: tea and lavender stand one entry each to 15 m (was 25), fewer and larger
plants (tea 0.45 hedge pieces a metre, lavender 0.65 at 1.6 to 1.9 times), with `cover.rows` so the page walks the
path between rows, and `graze` in the crop's colour beyond. Bench at 1920 x 1080 @2: tea 10.2 to 7.7 ms, lavender
8.2 to 5.6 (stood plants 9.8 to 7.1 and 7.9 to 5.0): still over 3, the cost being the near bushes' layered leaves
filling the screen. A near and a far entry (the format has no inner reach for a stood plant) cost more, not less. The prairie stands `reeds` (1.2 to 1.6 m, purple-brown plumes) to 15 m over its cover: a cover
grass has no height scale in the format. The silver grass plain's flat yellow strips were savanna grass's straw
blades; it is now pampas, fountain grass and wild meadow. The gold leaf wood's soil and a 24 m drift are near the
ginkgo litter's yellow, so the floor reads as one carpet with browner patches. Lava field and volcanic ash have
lighter soil and two to three times the ferns; fern gully and cloud forest floor twice the ferns; cliff-top turf,
tidal mudflat and black sand beach have smaller, duller world patches; the bamboo grass slope a `graze` colour.

## Far seed heads, the steppe, the maize rows and the flecks (T-1007)

- **Third-layer head cards.** With `headCover` (set by `createGroundCover`; field.html and world.html do not set it
  and compile what they did) a panicle crop's third layer carries `FAR_HEADS` (3) turned cards a tuft, no stalks, no
  larger than 1.2 times the head (at twice, they stood as plumes to the skyline and the hay field came out 10 lighter
  from 20 to 50 m). They come in with the layer's blades from 6 m and go one by one from 10 to 18 m
  (`cardBand`, 0.72 of the layer's reach), the haze taking their share as they go. Paid for by drawing each layer's
  head instances only where its cards can show (`headReach`): the second layer's to 8 m (its cards' end, not its
  10 m reach). Ear crops are as before. Hay's grass triangles in the same view 1,014,243 before, about 1,005,000
  after; draw calls in view 48 to 56 (a head mesh a sector of the third layer). Meadow's grass is about 7,500
  triangles dearer (its meadow grass carries two heads in the second layer, so the trim saves less).
- **Steppe.** `floor.graze` `#7f784c`, the sward's own colour at 10 to 15 m, and `floor.tone.gain` 1.2: the far blades
  and the floor beyond now meet the sward's colour, not the darker baked mean (luma 119 at 10 to 12.5 m fell to 89 by
  40 to 50 m; now 121 to 116). Worst step 5.8 (was 11.4 at the round's start). Density unchanged, so no cost.
- **Maize far layer.** `cover.density` 2.4 (was 1.6) and `rows.width` 0.14 (was 0.2): the far blades denser and held
  tighter to the rows. Grass triangles in the raised view 44,600 to 65,840. The far blades' pale tips are not fixed.
- **Flecks.** Each plant's heads are kept by their own rank turned by the plant's place, so every plant keeps its own
  share (the true area over the drawn); before, every plant kept the same heads, and a flower of few heads kept all
  or none.

## The floor's second scale (T-1014)

From 25 m the baked square (4 to 10 m) still repeated about ten times across the view after T-1001, and moor, cottage
garden, conifer forest and savanna showed an all-over pattern. T-1001 had changed the square; this adds what the square
cannot hold, a variation laid in world space at draw time. Every floor changed with it; no screenshot baseline depends
on grounds.

- **Drifts (`floor.drift`).** The bake keeps, per pixel, the rank of the litter piece on top (each piece's `rank`, from
  `floorLayout`'s own stream, shared with its wrapped copies; 0 on soil, stones and baked grass) and its lightness over
  its own layer's mean, and packs them into the orm texture's blue and alpha (the exported orm picture is unchanged).
  `createGroundMaterial` reads them with the orm read it already made, and three slow noises it already read (53 m,
  19.3 m, 7.9 m) give a rank threshold from 1 down to 1 - `amount` over drifts some 10 to 40 m across: a piece above it
  takes the fill colour, keeping half its own light and dark, with its occlusion and relief eased the same way. So some
  drifts are nearly free of mats and others as baked. Far off, where a texel averages several pieces, the recoloured
  share is taken in the mean (crossed over by the mip level). The fill goes between two colours (`colours`, default the
  means of the two layers covering most of the square) by another noise; `hue` warms and cools the floor over its own
  drifts. Defaults on for every ground (amount 0.7, hue 0.05): the 23 grounds of T-1015 have it without a recipe field.
- **Warped patches.** The hex-tiling's triangle lattice is warped by the two slowest noises, up to a quarter of a patch
  (at most 3 m), so its triangles differ in size and shape and the throws' hand-over lines are not straight (domain
  warping, Perlin and Hoffert, "Hypertexture", 1989).
- **Cost.** No extra texture or texture read: the floor still makes the same reads a pixel (three colour, one normal,
  one orm, three or four noise; the noise reads moved ahead of the lattice). About 30 more arithmetic instructions and a
  derivative a pixel. Frame timings are left for a quiet machine.
- **Clumps.** Above `floor.clump` 0.6 a clump holds more pieces (6 + 35 (clump - 0.6), about 20 at 1), so a minor litter
  lies in a few large clumps with bare stretches between.
- **Holes and pocks.** A litter's second form is grown with its holes 0.4 as large, and over a piece's dissolved rim its
  occlusion fades with its colour (a small piece, all rim, had kept its dark occlusion as a hard disc).
- **Recipes.** moor (clump 0.9, patch 4, drift 0.9, two minor world patches halved), cottage garden (clump 1, drift
  0.6), conifer forest (clump 1, moss 0.07, drift 0.85), savanna (clump 0.8, drift 0.85), steppe and stubble (clump
  0.85, drift 0.85), reed bed and salt marsh (clump 0.8, drift 0.8).

## Flecks by their seen area; where the tea rows' time goes (T-1012)

- **Flecks.** A head's fleck is a quad turned to the eye, so it showed the head's whole face from any side. A head is
  taken as an oblate spheroid of depth `HEAD_FLAT` (0.4) of its radius; seen at elevation e its outline is
  sqrt(sin² e + 0.16 cos² e) of its face, and the flecks are kept in that share (on top of the Cook and others pruning).
  `rings.mjs`, worst step: meadow 7.7 to 6.3, wildflower meadow 6.4 to 6.3. With the stood plants hidden the grass
  alone steps 6.2 and 6.7, so what is left is the grass's own rise at 6 to 10 m and fall at 25 to 40 m.
- **Tea rows.** Line-stood plants already take the same rings as area-stood ones (near thinned to 8,000, middle ring
  1,500 with baked bark); a bush has no far flecks. The bench (`&oldbench&parts`) puts the time in the leaves: near
  leaves 4 to 7.5 ms, middle-ring leaves 2.6 to 4.4 ms; the same view at 480 x 270 is 1.15 ms for the stood plants
  against 9.5 at 1920 x 1080 @2, so the cost is the pixels the hedges cover, alpha-tested leaf over leaf. Drawing each
  bush's leaves outermost first, and a depth-only pass before the leaves, were each tried and gained nothing; both
  were taken out.

## Maize's far tips; hay and steppe looked at (T-1016)

- **Green tips for a cob crop.** Beyond the stood crop (`from`), maize's field blades took the grass's warm tip lift
  (1.85, 1.6, 0.5) and a straw tip on a quarter of them, and a cob crop has no heads' haze to cover either: from 18 to
  40 m the field showed a pale yellow band. With `from` set and a cob crop the tip is now the leaf's own green, a
  little lighter (1.06, 1.1, 0.9), and no blade gets a straw tip (`greenTip`, spliced in only then; cache key `-gt`).
  Every grass recipe under field.html's and world.html's options compiles and builds byte for byte as before; triangles
  and draw calls unchanged (raised view 65,840 grass triangles, 10 draws).
- **Maize from 25 m up.** The rows read as green lines on soil out to about 50 m; past the field's 60 m reach there
  are no blades and the floor shows bare soil (its graze colour comes in only at grazing angles). A field radius of 120
  carried the green further but cost 367,000 grass triangles against 65,840; not taken.
- **Hay field at eye height** (two headings): the third layer's cards show as small seed-head specks in the sward from
  10 to 18 m; no floating flakes and no band in these pictures. **Steppe**: the tufts at 10 to 30 m are darker and
  greener than the pale floor beyond, which thins out without a hard line; drifts make large light and dark patches.
- **Rings** (`rings.mjs`, worst step): meadow 6.3, wildflower meadow 6.3, hay 4.4, steppe 5.5, wheat 6.5 (30 to 50 m;
  was 6.2), barley 7.6 (2 to 4 m), pasture 7.3, lawn 5.6, maize 4.2 (4 to 5 m, inside `from`). Only maize's program
  changed in this round, so wheat's and steppe's shifts come from the floor (T-1014). The meadows' grass-alone rise
  and fall (6.2, 6.7) were not worked on.

## Where a hedge's leaf time goes; clipped bushes on a ground (T-1018)

- **Measured** (tea rows, 1920 x 1080 @2, from eye height). Counting layers with additive white, each part cut out by
  its own atlas alpha: the stood plants cover 53 % of the screen, 12.5 leaf layers a covered pixel, 2.8 of them passing
  the depth test in the drawn order; without the cut-out the near cards rasterise 42 fragments a screen pixel against
  4.8 that are leaf (lavender 19 against 0.5). The same cards in a plain cut-out material (`MeshBasicMaterial`, map,
  alphaTest 0.5) cost 2.8 ms on the tea rows and 2.3 on lavender against 7.6 and 5.6: the time is the leaf shader run on
  card fragments, nearly all of them clear. A cheap cut-out test before the atlas code took 1.0 to 1.3 ms; receiving no
  shadows changed nothing; cutting the cards to their painted leaves (Persson's particle trimming, rectangles of 8 or 16
  a cell side, or a box a cell) cut the clear fragments by a fifth to a half but added the wind's vertex work on up to
  twelve times the triangles and was slower; it was taken out. No leaf material on a ground uses alpha to coverage or
  blending; leaves are alpha-tested with depth write, drawn near plants first.
- **Clipped bushes** (`structure.shear` over 0: hedge, box, tea; of the grounds only the tea rows stand one) now take
  the lite leaf material in the near ring too (`nearLeaf`, default `'lite'` for them, `'detailed'` for every other plant,
  so no other ground changes), at gain 0.6 (`nearLiteGain`; at 2.2, the middle ring's, the near hedges were 82/123/45
  against 43/72/17; at 0.6 46/69/21, with less light and dark between leaves: standard deviation 41 against 52), and
  leave out the leaves deeper than 0.4 of the crown's radius under its surface in both rings (`shell`, `shellLeaves`,
  after Reeves and Blau 1985: 8,000 to 7,322 near). Bench, interleaved, two runs each, load 7 to 9: tea rows 8.29 / 8.31
  to 6.07 / 6.06 ms (stood 7.65 to 5.48). Lavender is not clipped and is unchanged (6.0 this run; the lite material made
  it slower, 6.8, its leaves enlarged twice taking the coverage match; culling its interior opened its outline).
- **What stops 3 ms**: the detailed leaf shader's cost on clear card fragments. Making a fragment that the cut-out drops
  leave the shader before the rest of its work (in `glsl/leaf.ts` / `materials.ts`, base files) is the next step to try.
