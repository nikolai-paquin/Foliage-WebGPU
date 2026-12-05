# Using Foliage

Three ways in, from least to most work. All of them read the same recipe (see [RECIPE.md](RECIPE.md)); none of them needs images, fonts or a texture download: leaves and bark are painted in code.

Foliage is at 0.1.0 and not on npm yet. Until it is, clone the repository and build it (`npm install && npm run build`); the packages live in `packages/` and the examples in `examples/` show each way working (`npm run examples`, then http://localhost:5285).

## 1. The web component

`@foliage/element` gives you one tag, `<foliage-plant>`, that shows a plant with no interface, on a transparent or black background. It works in any page and any framework. three.js is a peer dependency (the page's own copy).

```html
<script type="module">import '@foliage/element/define'</script>

<foliage-plant recipe='{"kind":"fern","seed":4}' wind="0.3" light="backlit"></foliage-plant>
```

A recipe needs only `kind`; anything else you leave out takes its default, and a missing `version`, `id`, `name` or `seed` is filled in. Or point `src` at a recipe file on your own site (the one request the element makes, and only when you ask for it):

```html
<foliage-plant src="/plants/birch.json" seed="12"></foliage-plant>
```

| Attribute | Values | What it does |
|---|---|---|
| `recipe` | JSON text | The plant, inline. Wins over `src`. |
| `src` | URL | A `recipe.json` to fetch. |
| `seed` | whole number | Overrides the recipe's seed: a different plant of the same kind. |
| `wind` | 0 to 1 (default 0.35) | How hard the wind blows. |
| `light` | `studio` (default), `raking`, `backlit`, `daylight` | The lighting. |
| `interactive` | on by default; `interactive="false"` for off | The pointer holds a light, pressing pushes the plant, hovering brushes it, dragging turns it. Off, the canvas ignores the pointer so the page scrolls over it. |
| `turn` | radians a second (default 0) | The plant turns by itself. |
| `background` | `transparent` (default), `black` | What is behind it. |
| `detail` | 0 to 1 | Level of detail; fewer triangles for small plants. |
| `bark-src` | URL folder | Where your page serves `assets/bark` (see Bark packs). |
| `mesh-src` | URL folder | Where your page serves `assets/mesh` (see Shipped meshes). A recipe naming a mesh draws it once the file is here; without the attribute nothing is fetched and the grown fallback is drawn. |

Every attribute is also a property (`el.wind = 0.8`), and `el.recipe = { kind: 'tree', ... }` takes an object and grows it again. The element sends `foliage-ready` when the plant is on show and `foliage-error` (with `detail` holding the reason) when it could not be.

**Size.** The element is 100% wide and 400px high by default; set `height` (or `aspect-ratio`) on it in CSS like any block.

**Lazy and polite.** Nothing is fetched, grown or drawn until the element is within 200px of the viewport. It stops drawing when scrolled off screen or the tab is hidden, and removing it from the page frees its WebGL context and memory.

**A poster for when it cannot run.** Children of the element show until the plant is ready, and stay if WebGL is missing or the recipe is wrong:

```html
<foliage-plant src="/plants/birch.json"><img src="/birch.jpg" alt="A birch tree"></foliage-plant>
```

**Touch screens.** A vertical swipe over a plant scrolls the page; a sideways drag turns it. Set `interactive="false"` if you would rather the plant never caught a finger.

**Your own bundler.** `import { defineFoliagePlant } from '@foliage/element'` and call it, to register under another tag name (`defineFoliagePlant('my-plant')`) or at a time of your choosing.

## 2. The three.js adapter

For your own scene: grow the geometry, make the meshes, add them, and tell the plant the time.

```ts
import { grow, normalise } from '@foliage/core';
import { createPlant, createStage } from '@foliage/three';

const recipe = normalise({ kind: 'tree', seed: 3, structure: { height: 4 } });
const plant = createPlant(grow(recipe), recipe); // a THREE.Group: bark, leaves
scene.add(plant);

renderer.setAnimationLoop((ms) => {
  plant.update(ms / 1000, 0.4); // wind clock in seconds, wind strength 0 to 1
  renderer.render(scene, camera);
});
```

`examples/three/main.ts` is the whole thing in a bare scene. `createStage(container)` is the museum stage the studio and the element use (pool of light, soft shadow, pointer light, push, brush, drag to turn); it returns `null` where WebGL is missing instead of throwing. `@foliage/core` has no three.js and no DOM, so `grow()` also runs in Node and in a worker.

Dispose a plant you are finished with: `plant.dispose()`.

**The add-on kinds.** Trees, bushes, grass, ferns and flowers are in the base runtime. Rocks, logs, mushrooms, leaf litter, palms, bamboo, succulents (cacti, agaves), epiphytes (moss, climbers) and ponds are an add-on, so a page that shows a tree does not download them: `import '@foliage/three/extras'` once (it brings `@foliage/core/extras` with it; in Node, or with the generator alone, `import '@foliage/core/extras'`). Without it, `grow()` of such a recipe throws an Error naming the import to add. The element and the React components load the add-on themselves, as their own chunk, the first time a recipe needs it. For example:

```ts
import '@foliage/three/extras';

const fungus = normalise({ kind: 'fungus', seed: 5 });
scene.add(createPlant(grow(fungus), fungus));
```

**Biomes.** `fillBiome(biome, { radius, seed, resolve, season?, density?, budget? })` from `@foliage/three/extras` turns a biome pack (`biomes/<id>.json`, see `docs/BIOMES.md`) into a scene recipe for a disc of that radius: a seeded choice of the pack's plants, counted from the area, inside the scene budgets (30 draw calls, 300,000 triangles by default). `createScene(fillBiome(pack, { radius: 12, seed: 4, resolve }), { resolve })`; the result's `fill` says which plants it took and which it left out. In the studio, `?biome=<id>` (with `&r=<metres>`, `&seed=<n>`, `&season=<0..1>`) shows a fill, and the list has a Biomes group.

Bundlers that drop bare imports can call `useExtras()` from either extras entry instead. `needsExtrasFor(recipe)` (from `@foliage/three`) says whether a plant or scene recipe needs the add-on and it is not loaded yet, for a page that wants to load it with a dynamic `import()` only when needed.

## 3. A GLB file

For game engines, Blender and anything else that reads glTF, export the plant as one `.glb` with its textures and levels of detail:

```sh
npm run build
npm run foliage -- export plants/tree/oak/recipe.json -o out/ --lods 1,0.5,0.2
```

The wind sway and the pointer do not travel in the file (they are shaders); the per-vertex wind data does, with a reference vertex shader. See [EXPORT.md](EXPORT.md).

### Scenes and dressed rocks (T-990)

A scene exports as one GLB: the studio's Export GLB on a scene (the plant-only choices are set aside), or in code from a built scene:

```js
import { exportScene, sceneInput } from '@foliage/export';
const scene = createScene(recipe, { resolve });            // @foliage/three (and its extras for dressed rocks)
const { glb, triangles, instances } = await exportScene(sceneInput(scene, recipe.id), { compress: 'meshopt' });
```

Each plant the scene grew (a species at its detail and seed variant) is written once, as `exportPlant` writes a plant, and every copy is a node sharing its meshes: glTF's own instancing, so no extension is needed to read it. Pictures the plants share are stored once. The soil or sand disc is written as one vertex-coloured mesh (a clear pool's dip with it; `sceneInput(scene, id, { ground: false })` leaves it out). Water and the sky are not written. A scene built in Node has no soil mesh (three's scene builder paints the disc's edge on a canvas, so it skips the soil without a page); `sceneInput` then builds the disc from the scene recipe itself (`groundMesh`: the ground's radius, a clear pool's dip, bit for bit the arrays a page builds) in its ground pack's mean colour (`GROUND_MEAN`; `{ groundColour: [r, g, b] }` sets another), so Node and a page write the same ground (T-1004). Normal components within 2^-20 of zero are written as +0 (T-1004): Node's and Chromium's trigonometry leave some at +1e-17 or -1e-17, which turned the octahedral code and made the tide pool differ by a byte.

A rock with `dress` (scene.json, T-984) carries its dressing: the shells, wrack and corals as plants like any other, and the tide paint and belts, which the studio draws as shader-only layers, **baked to `COLOR_0`** (linear RGBA) on their own skins 2 and 3 mm over the rock, with an alpha-blended material, so a plain glTF viewer shows the bands. What is baked is each band's colour as seen from a few metres (the shader fades each shell to it); the shells themselves (5 to 50 mm, drawn per pixel) are not carried, as the skin has no texture coordinates to hold a picture of them. The bake is plain arithmetic, so Node needs no renderer: `exportDressedRock(rockRecipe, { tide, low, sea, budget, focus }, resolve)` writes one rock grown from its recipe and dressed as `dressMesh` dresses it. The layers are quantised as plant parts are (16-bit positions, 8-bit normals and colours; `quantize: false` keeps floats). Measured on 2026-11-30 after T-1011 (default options, meshopt, grain on): a dressed boulder 316 KB (251 gzipped); rocky-shore 984 KB (711 gzipped); tide-pool 718 KB (538); reef 820 KB (385). The paint and belts are baked as the average of the studio's shader over the surface round each vertex (T-1011), not its value at the vertex, so they darken the rock as much as the studio's do on average; a warm reef's belt is baked in its own colours (T-1010's coral-pink crust and olive turf), and `exportDressedRock` with `sea: 'warm'` resolves the plants made from another (`of`) and counts the wall cover at its share of the budget, as `dressMesh` does. The GLB budgets in CLAUDE.md are a plant's; there is none for a scene. Rocks (T-1004): a stone pack's vertex colour is the studio's mean (the scan tinted toward `rock`, x 0.7 x its cavity shade), each noise term faded to its mean where the mesh is too coarse to carry it, and the faded contrast put back as a grain at twice the vertex spacing; a boulder's vertices are about 11 cm apart, so only mottling of 20 cm and more survives, no speckle. Rock grain (T-1011, `grain`, default true with textures): one 256² grey detail picture, drawn in code at export time (periodic value noise and round speckle; no picture file, so nothing in PROVENANCE.json), 0.5 m a repeat, multiplied over `COLOR_0` (which is divided by the picture's mean, so the stone keeps its brightness) through box-projected texture coordinates written for it in `TEXCOORD_0`: each triangle mapped by the axis its face leans on most, vertices copied where triangles disagree. Where two axes meet the grain does not continue (a seam); moss, crystals and driftwood on a rock, and stone mostly under moss, point at one flat texel and go without grain, so a moss patch's edge shows the mesh's triangles. Stored once a file however many rocks share it. Costs about 34 KB a file: boulder 11 to 48 KB, sandstone outcrop 29 to 73 KB, mossy boulder 115 to 151 KB; the untextured lowest level goes without (unchanged, 5 to 23 KB). `grain: false` leaves it out.

A scene in the studio is drawn shrunk to fit the stage (rocky-shore at 0.12 of its size), and the studio's stone shader darkens what lies within 18 cm of the ground in the stage's units (`solid.ts`, world y), so a shrunk scene's rocks are darkened up to about 1.5 m in its own units. An export darkens the bottom 18 cm of each rock only, so an exported rocky shore reads about 12 to 15% lighter than the studio's (measured T-1011); a plant alone, or the tide pool (drawn at 0.41 and raised), matches within 2%.

## React Three Fiber

`packages/r3f` (`@foliage/r3f`, private for now) has `<Plant>`, `<Scatter>` and a hook. react, `@react-three/fiber` and three are peer dependencies.

```tsx
import { Canvas } from '@react-three/fiber';
import { Plant, Scatter, usePlant } from '@foliage/r3f';

<Canvas>
  <Plant recipe={recipe} seed={4} detail={0.8} wind={0.35} interactive position={[0, 0, 0]} />
  <Scatter recipes={[oak, fern]} count={20} radius={5} seed={2} />
</Canvas>

const { object, geometry, stats } = usePlant(recipe); // place `object` yourself; call object.update(seconds, wind) each frame
```

A plant is grown again only when its normalised recipe changes, and freed on change and unmount. `interactive` brushes it on hover and bends it on press and drag. Reduced motion holds it still. `examples/r3f` is a whole page; `npm run examples` serves it at /r3f/. Add-on kinds (a rock, a mushroom) make the component suspend until the add-on chunk has loaded, so put a `<Suspense>` inside the `<Canvas>`; `examples/r3f/addons.html` shows it.

Also in React: `<Plant meshSrc="/mesh" />` (shipped meshes, below); a recipe's `snow` field needs nothing extra; and a biome fill shows through `<Scatter scene={fillBiome(pack, { radius, seed, resolve })} resolve={resolve} />` (`recipes` is then ignored; mesh packs are not passed to a scatter yet, so driftwood in a fill draws the fallback). `examples/plain/mesh.html` and `examples/r3f/mesh.html` show a driftwood piece drawn from its mesh next to the fallback.

## Bark relief: a cheaper bark for many trees

The detailed bark finds its furrows by marching each pixel's ray into the relief, 20 steps (32 with a bark pack). That
march is most of a trunk's cost, and it matters least far from the eye. `barkRelief` sets how much of it runs:

```js
import { createPlant, createScene, partMaterials, windSettingsOf } from '@foliage/three';

createPlant(geometry, recipe, { barkRelief: { near: 3, far: 8 } }); // full march to 3 m, none past 8 m
createPlant(geometry, recipe, { barkRelief: 'none' });              // never marched
createScene(sceneRecipe, { resolve, barkRelief: {} });               // the defaults, 3 and 8 m, for every plant
// your own instancing: one material for every instance of a species
const { material, depth } = partMaterials('bark', geometry.parts.bark, recipe, wind, windSettingsOf(geometry, recipe), true, barkPack, null, { near: 3, far: 8 });
```

- Left out, or `'full'`: the bark is drawn exactly as before (the same shader text and uniforms).
- `{ near, far }` (metres): each pixel's own distance from the eye sets the march's depth, full up to `near`, fading to
  nothing at `far`; the number of steps falls with it, and past `far` the march is skipped (the shader branches round
  it, so it costs nothing there). One material serves every instance at every distance. The furrow shadow is kept as
  the full march would have drawn it, so the bark keeps its brightness and light and shade where the march stops;
  what goes is the parallax shift of the furrows, which is small past a few metres.
- `'none'`: never marched: the relief shaded by its normal and a soft furrow shadow, as phones draw it. The cheapest,
  and about 4 % lighter than the full march on a deeply furrowed bark seen close up.
- `plant.setBark(pack)` and `scene.setBark(...)` keep the plant's setting.

### Baked bark for games (`barkQuality: 'baked'`)

Even unmarched, the detailed bark works out its surface afresh at every pixel (the height a dozen times a pixel, for
the normal and the furrow shadow), so a trunk that fills the view is costly however little relief is drawn. With
`barkQuality: 'baked'` the bark's surface is drawn once per bark recipe into a tiling picture, about a metre square
(512 texels a side by default, about 500 texels a metre and 2.7 MB on the GPU with mips; `gameBarkTile.size = 1024` is 10.7 MB; one set per bark recipe and renderer,
freed with the last plant wearing it), and a cheap shader reads it: colour, cavity, normal and roughness from the
picture, and a three-tap furrow shadow from its height. It needs the game entry loaded (`import '@foliage/three/game'`,
or call its `useGameBark()`); without it, and on snow, moss or a log, the detailed bark is drawn. The bark is then drawn after
the leaves, so the leaves in front hide it before its shader runs.

```js
import { useGameBark } from '@foliage/three/game';
useGameBark();
createPlant(geometry, recipe, { barkQuality: 'baked' });                          // the furrow shadow at every distance
createPlant(geometry, recipe, { barkQuality: 'baked', barkRelief: { near: 3, far: 8 } }); // the shadow faded out by 8 m
createScene(sceneRecipe, { resolve, barkQuality: 'baked', barkRelief: 'none' });   // no furrow shadow
```

The picture is baked from the first mesh drawn (0.6 s for a bark on an M4, most of it compiling the bake's copy of the
detailed shader), at most one a frame: a scene of many bark recipes does not stall its first frame for all of them;
until its turn a bark is drawn flat in its recipe's colour. To have every picture ready before the first frame,
bake them ahead, one a frame (T-967). Measured for twelve bark recipes on an M4 at 1024×768 (T-969): lazily, frames
2 to 12 each take 0.63 to 1.1 s with a 1024 tile (0.16 to 0.28 s with `gameBarkTile.size = 512`), the barks not yet
baked drawn flat meanwhile; so in a game, call `prepareGameBark` behind a loading screen:

```js
import { prepareGameBark } from '@foliage/three/game';   // (game-detailed-bark.ts; its re-export in game.ts is pending)
await prepareGameBark(renderer, [plantA, plantB, scene]); // resolves with how many it baked
```

Only what does not depend on where a pixel is on the tree is baked (T-967): the pattern, its relief, cavity and
roughness. The weathering by place (drift of tone, rain tracks, bosses), the sun-bleached side, lichen, beech's lichen
blots, birch's grey bands, black chevrons and black foot, and the damp and soil at the foot are laid on per pixel by
the cheap shader with the detailed bark's own noise. (T-962 baked the weathering at one place on every tree, which made
every baked trunk 4 to 11 sRGB steps lighter.) The picture is read hex-tiled with a contrast-keeping blend (Heitz and
Neyret 2018; Mikkelsen 2022), so it does not repeat every metre; `hex: false` reads it plainly. Moss, like snow, keeps
the detailed bark. Measured at 1920×1080 @2 on an M4, a trunk filling the view at 1.2 m: oak 1.48 ms (detailed full
10.8, none 4.5), beech 1.55 (40.0 / 14.3), Scots pine 0.79 (5.6 / 2.5); the hex-tiling about 0.2 ms of it, the layers
about 0.6. What it still loses: no parallax; the fine detail softer than the detailed bark's at about a metre; the
foot's soil without its ragged edge; marks placed in the pattern (birch's chevron shapes, beech's scars) scattered by
the tiling rather than placed as the detailed bark places them; on a scanned bark, limbs much thinner than the trunk
wear it at the trunk's size. Mean colour against the detailed bark without relief, at 1.2 / 3 / 6 / 15 m: oak +3 / +2
/ +1 / 0, birch +6 / +4 / +3 / +1 with a sixth less contrast, golden aspen −13 / −2 / −1 / 0, beech and Scots pine
and redwood within 2. The tile options (`size`, `metres`, `hex`) for every baked bark are `gameBarkTile`.

## Bark packs

Bark is drawn in code by default. A *bark pack* is an optional set of scanned textures that replaces it on trees and bushes whose recipe says `"surface": { "barkPack": "furrowed" }` (also `plated`, `stringy`, `smooth`; birch's `papery` has no pack and `none` keeps the procedural bark). A pack is three pictures in `assets/bark/<type>/`: colour, a normal map, and one with height, roughness and occlusion. Sizes: about 100 to 250 KB a type for the desktop set (`color.webp`, `normal.jpg`, `data.jpg`), under 200 KB for the 512-pixel set phones use (`color-512.jpg`, which is also what a GLB embeds; a maple is about 190 KB larger with it).

**The library makes no network calls itself.** Your page copies `assets/bark` somewhere it serves and passes that base URL:

- element: `<foliage-plant src="/birch.json" bark-src="/bark">`
- three.js: `const bark = await loadBarkPack('/bark', recipe.surface.barkPack); createPlant(geometry, recipe, { bark })`, or `plant.setBark(bark)` when it arrives
- Scanned leaves the same way: `const leaf = await loadLeafPack('/leaf', recipe.foliage.leafPack); createPlant(geometry, recipe, { leaf })`, or `plant.setLeaf(leaf)` (serve `assets/leaf/` at `/leaf`); in a scene, `scene.leafPacks` names them and `scene.setLeaf({ [name]: pack })` puts them on
- Scene water: a scene's `water: { radius, shape, level, offset, colour, murk, ripple, sky }` lays a pond (`sky`: the colour the surface reflects where no plant is, default `#0d0f12`, near black for the museum's backdrop; a pale blue for a daylit pond) (an irregular seeded shore, a wet mud bank, Fresnel-weighted planar reflection of the plants, wind ripples and rings where the pointer touches it). Items with `inWater: true` stand in it (reeds), `inWater: 'float'` float on it (water lilies), others are kept off it. The stage calls `scene.prerender` for the reflection; `scene.stats.reflection` gives its cost (not counted in the main pass's figures).
- Scene under water: a scene's `medium: { tint, reach }` (needs `@foliage/three/extras`, loaded by itself in the element, r3f and studio as for the add-on kinds) moves every plant in it in the surge (see the aquatic kind in `docs/RECIPE.md`), and on the stage fades what is far into the water's `tint` (default `#0f4a5a`; three.js's linear fog, clear to the scene's near edge and half hidden `reach` metres into it, default 10, so a diorama seen from well back is not lost), fills the backdrop with it, turns the key light cooler and greener and the light from below a dark blue, and lays moving light patches on the floor. No extra pass or draw call. In your own three.js scene (r3f's `<Scatter>`), the surge comes with the scene; fog and lights are yours to set. `scenes/kelp-forest` and `scenes/reef` use it; a biome pack's `medium` is passed to its fill.
- Scene ground: a scene's `ground: { pack, radius, scale }` names a scanned ground pack (`assets/ground/<pack>/`); `scene.setGround(await loadGroundPack('/ground', scene.groundPack))` lays it on the soil disc (hex-tiled, its edge fading into the floor); without it the soil stays plain dark earth. The library itself never fetches anything
- scenes: `createScene(recipe, { resolve, bark: { furrowed, plated } })`, or `scene.setBark({ furrowed })` later (`scene.barkPacks` lists the names its plants use); one set of textures serves every instance
- React Three Fiber: `<Plant recipe={r} barkSrc="/bark" />`, or `bark={textures}`

Until a pack arrives, or if it cannot be fetched, the procedural bark is shown, so the plant never waits on the network. Each pack is loaded once per page. The `foliage` command embeds the 512-pixel maps in a GLB (`--bark-dir` to point at another copy).

Credits for the scans (all CC0 1.0, from Poly Haven; the details are in `PROVENANCE.json`): `furrowed`, "Bark Brown 02" by Rob Tuytel; `plated`, "Pine Bark" by Dimitrios Savva; `stringy`, "Bark Willow 02" by Charlotte Baglioni; `smooth`, "Chinese Hackberry Bark" by Charlotte Baglioni.

## The recipe in ten lines

```json
{
  "kind": "tree",
  "seed": 7,
  "structure": { "height": 6, "branches": 14, "droop": 0.3 },
  "foliage": { "leafSize": 0.2, "leafShape": 2 },
  "surface": { "bark": "#5b4636", "leaf": "#4f7a32" },
  "motion": { "sway": 0.5 }
}
```

`kind` is `tree`, `bush`, `grass`, `fern` or `flower`, or one of the add-on kinds (`rock`, `log`, `fungus`, `litter`, `palm`, `bamboo`, `succulent`; see the adapter section above for the import); it decides which `structure` fields exist. Four layers follow: `structure` (the skeleton), `foliage` (leaves), `surface` (colours and textures), `motion` (how it moves). Every field is optional, has a range, and is explained in [RECIPE.md](RECIPE.md). The same recipe and seed always grow byte-identical geometry, so a plant is a few hundred bytes, not a model file.

## Performance

- **Triangles.** A plant is at most 70,000 triangles (a tree or palm; bushes and ferns 30,000, flowers 20,000, rocks and fungi 6,000), in at most three draw calls: bark, leaves (or blades), petals. The recipe's `detail` (0 to 1) scales ring segments, length segments and leaf count while keeping the same branching, so it is the same plant, only lighter. Use a low detail for plants that are small on screen, and for many on one page.
- **Pages with many plants.** Each `<foliage-plant>` owns one WebGL context, and browsers allow about sixteen. A row of three or four is comfortable; for a field of plants use the three.js adapter and one scene.
- **Pixel ratio** is capped at 2, wind runs on the graphics card, and shadows use a smaller map on phones. Nothing is drawn while a plant is off screen.
- **Weight.** The add-on chunk is held to 140 KB gzipped, the element and the React wrapper to 120 KB each, and the base runtime to 500 KB (three.js excluded; it measures about 112 KB, or 119 with the game-tier entries); a page with only the five base kinds never downloads the add-on.
- **Growing** takes tens of milliseconds for a tree, on the main thread. A page full of plants grows them one after another as they come into view.

## WebGPU

The three.js adapter can also draw through three.js's `WebGPURenderer`. Import `@foliage/three/gpu` (a separate entry: a page that does not import it never loads `three/webgpu`) and either make the stage with `await createStageGPU(container, options)` (null, never a throw, where WebGPU is missing), or make your own `WebGPURenderer`, `await renderer.init()`, then call `ownOutput(renderer, toneMapping)` and `registerGPU()` before any Foliage material is made. Every Foliage material then comes as a node material that writes its own tone-mapped colour; a draw into a render target sets `screenOutput.value = 0` round it, and pixels are read back with `await renderer.readRenderTargetPixelsAsync(...)`, so the bakes have async twins (`bakeImpostorAsync`, `impostorLevelAsync`, `bakeBarkAtlasAsync`, ...). The element and the React components draw through WebGL only. The studio pages take `&gpu` to draw through WebGPU. `forest.html`, `voxel.html` and `raster.html` are an experimental cluster forest (plants as clusters of real triangles, culled on the card), WebGPU only and not part of any entry the element or r3f loads. [WEBGPU.md](WEBGPU.md) has the details, what is not ported or differs, as measured, and the traps.

## Checking your changes

`npm run gate` runs every check and must print `GATE PASSED`. `-- --no-shots` skips the browser checks, `-- --only oak,forest` screenshots and exports only those ids, `-- --changed` takes the ids from git, `-- --jobs N` sets the browser pages used at once (default 4), `-- --update` accepts the screenshots as new baselines (only when the look was meant to change), `-- --gpu` also draws each chosen plant through WebGPU and holds it to its baseline in `tests/baseline-gpu` (all 615 saved; `--gpu --update` saves only those), `-- --reload` loads the studio afresh for every screenshot (the old, slower way; by default each page swaps the next plant in place, with byte-identical pictures, and the exports run in worker threads). The last lines give a `timing:` breakdown by phase. `node scripts/review-sheets.mjs` draws fixed views of every plant for review; its flags are `--only`, `--kind`, `--out`, `--sheets`, `--jobs`, `--rows`, `--tile`, `--port`, `--url` and `--help` (see [LOOP.md](LOOP.md)).

## Accessibility and reduced motion

- If the visitor has asked their system for reduced motion, nothing moves by itself: no wind, no turning, no spring, no brush. The plant is drawn once and stays still.
- Give the element a label: `<foliage-plant aria-label="A birch tree">`. If you do not, it describes itself ("Birch, a tree"). The canvas is presented as an image, since it has no controls to reach.
- The element is not in the tab order and has no interface to operate. Anything essential (the plant's name, what it is for) belongs in the page's text beside it.
- Put a poster `<img>` with proper alt text inside the element for visitors without WebGL.

## Shipped meshes (driftwood)

Some log recipes name a fixed model made in Blender (`structure.mesh`, see docs/RECIPE.md). The library never fetches it on its own; the page loads it and hands it over, as with bark packs:

```ts
import { createPlant, createScene } from '@foliage/three';
import { loadMeshPack } from '@foliage/three/extras';

const mesh = await loadMeshPack('/mesh', recipe.structure.mesh); // fetches /mesh/driftwood/driftwood-root.glb; null on failure
const plant = createPlant(grow(recipe), recipe, { mesh });         // draws the model; without it, the grown driftwood
const scene = createScene(sceneRecipe, { resolve, mesh: { [recipe.structure.mesh]: mesh } });
```

Serve `assets/mesh` at the URL you give (the studio serves `assets/` as its public folder). The model is one draw call with a matt standard material (colour, normal and occlusion maps), casts and takes shadow, picks its level of detail from `detail`, and is not moved by wind, snow or the pointer. `<foliage-plant mesh-src="/mesh">` and `<Plant meshSrc="/mesh" />` do this for one plant (the add-on chunk, which holds the loader, is fetched first; a file that cannot be read leaves the grown fallback). Snow (`"snow": 0..1` in the recipe) works in the element and in React as in any recipe, and `fillBiome` results can be shown with `<Scatter scene resolve>` in React; the element shows one plant, so it has no biome.

The shipped files (T-930) use only core glTF 2.0 geometry (float positions and normals, normalised uint16 uvs, uint16 indices; no KHR_mesh_quantization, Draco or meshopt) and require one extension, EXT_texture_webp for their maps; all seven were imported headless in Godot 4.7.2 and Blender 5.1.2 with their three levels `<id>_LOD0/1/2` (about 6,100, 2,250 and 600 triangles) and all three maps.


## The game tier

A second output for trees and bushes, for filling an open world: a few hundred triangles a tree, grown from the same
recipe and fitted to the detailed tree, so it stands where the detailed one stands and is the same size. It lives in
two entries of its own, which the base runtime never loads. So far one species has been judged with it, golden-aspen;
it runs on any tree or bush recipe, but nothing else has been looked at.

```js
import { growGame } from '@foliage/core/game';
import { createGamePlant } from '@foliage/three/game';

const near = createGamePlant(growGame(recipe, { level: 'near' }), recipe); // about 500 triangles, 2 draw calls
const far = createGamePlant(growGame(recipe, { level: 'far' }), recipe);   // under 100 triangles, 2 draw calls
scene.add(near);
near.update(seconds, windStrength); // the same wind clock as the detailed tier
```

- `growGame(recipe, { level, from })` returns the `PlantGeometry` shape (parts `bark` and `leaves`) plus a vertex
  colour (`colour`, the crown's shading baked in: darker inside and low, brighter on top), each card's `centre` and
  `corner`, and the season read from the detailed leaves. It grows the detailed tree at detail 1 to fit to (about
  0.2 s for golden-aspen); hand it in as `from` to grow near and far from one grow.
- The leaves are about 190 cards (near) or 40 (far), each a painted cluster of about two hundred of the recipe's own
  leaves with the season laid on, turned most of the way to the eye. The bark is a tapered tube with a small drawn
  bark picture, no relief march. Both are `MeshLambertMaterial`, fog-aware, cast alpha-tested shadows, and work on an
  `InstancedMesh` as they are (`plant.parts.bark` / `.leaves`: geometry, material and `customDepthMaterial`).
- Near and far are the same fit at two card counts; swap at about 60 m for an 18 m tree.
- `quality: 'high'` (T-939, a test on golden-aspen only): near about 5,000 triangles and far about 500, still two
  draw calls each. About two thousand smaller cluster cards follow the detailed tree's leaves. Loose sprigs on the
  outline. Fourteen limbs, each with two side branches, reach toward the leaf masses, and there is a lobed root flare.
  The bark picture spans the whole trunk, with lenticel dashes, a branch-scar eye where each limb leaves and a dark
  foot. The baked shade is deeper. Far is near's clusters merged. Growing it takes about 0.2 s more than 'low' (the
  finer clustering). The default, 'low', is the T-938 form, unchanged: `growGame(recipe, { level: 'near', quality: 'high' })`.
- `quality: 'high'` for every tree and bush (T-940). Ceilings by `gameBudget(recipe)`: a tree near 5,500 triangles,
  far 550; a bush 2,500 and 300; a bush under a metre, a hedge, a box or a sheared one 1,500 and 200 (each form aims at
  nine tenths). Still two draw calls; flowers and fruit are painted into the cluster pictures. The limbs are the
  detailed tree's own stems, read back from its bark mesh (each stem a run of rings), drawn thickest and longest first
  until the bark's share is spent, so a fallen tree lies as it lies and forked, leaning or many-stemmed trees keep
  their stems; stilt roots and root nets keep only their thickest roots; a fallen tree's root plate is left out. Cards
  carry `along`, the way their leaves run to their tips, and the long side of a spray card follows it (needle sprays
  along boughs). A bare crown (winter, dead) gets twig-spray cards over its fine stems. Leaves and bark are
  `MeshStandardMaterial` with the detailed leaf's roughness and environment strength and the detailed occlusion
  applied as the detailed leaf shader applies it, and the leaves take the crown's own shadow, as the detailed ones
  do. The bark picture follows `barkType` (or `barkPack`, drawn in the recipe's colours). Snow is not shown.
- T-941: leaves (or a bare crown's twigs) and flowers or fruit are clustered apart. Flower and fruit cards wear a
  head painted from the recipe (panicle shape, a short cluster's open flowers, a bunch of berries) at no more than
  the detailed head's size. Every class of card is sized so its cover, estimated without rendering from three level
  directions (leaf area per grid cell, Beer-Lambert), matches the detailed plant's; far is fitted to near's. A
  weeping crown is clustered along its hanging shoots. Upright stems that reach the ground (a banyan's aerial roots,
  stilts) are drawn after the trunk. A fallen tree's root plate is a disc. Near and far share one bark picture. The
  leaves add the detailed leaf's transmission from every directional light.
- To see it: the studio's `/game.html?plant=<id>` shows any tree or bush, detailed, near and far, with a select and
  prev / next; `/game.html?plant=golden-aspen` shows the detailed tree and the four game forms (high and low, near and far) side by side;
  `/game.html?bench&n=3000&q=high|low` times a field of 3,000.
- T-942, baked cards: `await bakeGamePlant(renderer, recipe, { from?, plant?, pictures?, farPictures? })` from
  `@foliage/three/game` returns `{ near, far, atlases, ms, textureBytes, dispose }`: each card's picture is drawn
  from the detailed plant itself (its own leaf, petal and fine-twig triangles, with the detailed materials' base
  colour, normal and occlusion), so colour, flowers and needles come from the detailed tier. Core's
  `growGame(recipe, { quality: 'high', bake: {} })` (no renderer, deterministic) returns the cards and the bake plan
  (`bake`: each card's frame, its cluster, which detailed triangles belong to each cluster near and far, and which of
  64 near or 16 far pictures it wears). Cards are fixed flat quads facing a spread of directions, not turned to the eye.
  Atlases are 1024 (near) and 512 (far), colour plus a normal picture whose alpha is the detailed occlusion: about
  13 MB of texture memory a species. `gameAtlasImage(atlas)` / `gameAtlasPng(atlas)` give the pictures out for
  saving. Without a renderer, `createGamePlant` keeps the painted pictures; `quality: 'low'` is unchanged.
  `/game.html?plant=<id>` bakes on load (time in the caption); `&painted` shows the painted cards instead.

- T-943, three levels: the detailed plant with a cheap bark inside about 15 m, game near to 60 m (bushes 30 m), game
  far beyond. The cheap bark is an option of the detailed tier, `barkRelief`, below. `/game.html?mix=<ids>&levels=3`
  draws a 12-species field that way, each instance's level picked every frame from the eye (a hard swap: an instance
  jumps from one level to the next the frame it crosses 15 or 60 m); `&d0=<m>` moves the first swap, `&bark=full|fade|
  none` and `&fade=<near>,<far>` set the detailed bark, `&at=<x>,<z>`, `&look=<x>,<y>,<z>` and `&path=<m/s>` place and
  walk the eye. The box in the corner gives each level's instances, triangles and draw calls.
  `/game.html?trunk=<id>&dist=<m>&bark=...` shows one detailed trunk; `&row=2,4,7` the same tree at several distances.
- T-948 to T-951, the leaf near form (the default near of `bakeGamePlant`, trees and bushes): the detailed plant thinned
  to a triangle ceiling, `gameLeafBudget(recipe)` from `@foliage/core/game` (a tree 12,000; a bush 8,000; a bush under
  a metre, a hedge, a box or a sheared one 3,500, sorted as `gameBudget` sorts them); `leafNearBudget(recipe)` in
  `@foliage/three/game` returns the same. `growGameLeaf(recipe, { budget, from? })` grows it (core);
  `createLeafNearPlant(geometry, recipe, { renderer?, bark?, leaf?, barkSize? })` draws it in at most three draw calls,
  the leaves in a lighter leaf material (`leaf: 'lite'`, default) on the detailed leaf atlas. Its bark (T-951,
  `bark: 'baked'`, the default when a renderer is given): the detailed bark material, bark pack and all, is drawn once
  into a picture of the near mesh's own surface (each stem a chart of one atlas, at most 1024 square, 64 texels a metre
  on the trunk when it fits, less on twigs; colour, cavity, normal and roughness) and worn in a plain lit material
  with the crown's occlusion. About 10.7 MB of texture memory for a large tree's 1024 atlas, 0.2 MB for a bush;
  `barkSize: 512` quarters it. `bark: 'detailed'` keeps the detailed material (relief off, about 1.4 times the bark's
  cost per T-948); `'picture'` the old tiling picture. `bakeGamePlant(…, { near: 'cards' })` keeps the baked cards;
  with the leaf form no near atlas is baked. Measured on five trees at 15, 30 and 60 m (60° lens): the near trunk's
  mean colour is within 1 to 5 RGB units of the detailed bark's except Norway spruce at 30 m (9); its luminance spread
  is about half the detailed bark's at 30 and 60 m (the detailed bark's pixel-scale detail is not in a filtered
  picture). Not verified: other GPUs, motion, a bark pack arriving after the bake (`setBark` bakes again).
  `/game.html?nearsheet&plant=<id>` draws detailed, near and far at 15, 30 and 60 m with the trunk's numbers.
- T-954, the far form's fixes (`bakeGamePlant`, the baked far only; the painted far and every near form are as they
  were): the far tubes' bark is baked from the detailed bark material (each far vertex given its detailed ring's bark
  inputs, then the near bark's texture-space bake) into a picture of at most `farBarkSize` (256) square at 16 texels a
  metre on the trunk, about 0.7 MB a species (`farBark: 'picture'` keeps the old drawn picture); the trunk's second
  ring sits where the root flare ends and the foot keeps the detailed foot's width; a leafy crown's far pictures carry
  no twig or limb bark (it showed as pale slivers through far crowns); a weeping crown's flat clusters get a card in
  their own plane. A test: `bakeGamePlant(…, { farBudget: 1500 })` (or 2,000; core's `growGame(…, { farBudget })`)
  sets the card far's triangle count.
  The default far (T-956, T-958): every tree and bush is its own leaves thinned to a far budget (core's
  `gameLeafFarBudget`: a tree 2,000; a bush 2,000, a small bush or hedge 900, the owner's numbers of 2026-11-29), with
  `growGameLeaf(recipe, gameFarLeafOptions(recipe))`: leaves enlarged up to 4 times, cover aimed at 0.93; the wood 15%
  of the budget, or 75% on a bare crown (`gameFarIsBare`: leaf, flower and fruit triangles under a tenth of the bark's:
  winter, dead and snapped trees); petals capped at 3 times on a tree and 2 on a bush and kept at more than the
  leaves' share for it, unless the leaves would then pass their own cap; fruit and berries (fruit, no blossom) capped
  at 1.5 times on a tree (T-961); linear leaves lengthened by the square root of their scale and widened by the rest, but a
  rosette's straps widened only (up to 8 times) in a finer prune grid, so each head stays a round tuft (T-961). A
  leafless tree (leaf triangles under a tenth of the bark's: bare, or fruit on bare limbs) has its wood
  pruned from the detailed bark (T-961, `woodForm: 'pruned'`): every stem resampled to fewer rings and sides, the trunk
  and stout limbs and roots always drawn, the fine stems thinned stochastically through the crown and widened up to
  3 times; its share of the budget 75% bare, 50% with fruit (trees only: on bushes and blossom on bare limbs it covered less). Drawn in the lite leaf material with a 256 px baked bark;
  T-968: a bare crown's wood takes 90%, and its fine stems are flat two-faced ribbons (10 triangles at three rings, 6
  at two) widened up to 2.5 times, so they keep their curve and more are kept (far cover against near at 60 m:
  oak-winter 0.99, snowy-oak 0.99, winter-birch 1.00, dead-oak 0.95, winter-willow 0.88, winter-beech 0.70). A bush
  whose flowers are a quarter or more of its foliage's area (lavender, heather and 26 more) keeps at least half its
  foliage triangles for them, enlarged up to 3 times (`petalFloor`). The lite leaves match the detailed plant's
  cover where it falls away: a detailed cluster card under 1.5 pixels across samples a coarse mip and drops out, the
  enlarged card does not, so the lite material reads the alpha again at the detailed card's mip and cuts what it
  would cut (only cluster cards, only enlarged leaves; `fade: false` on `createLeafNearPlant` or `leafFade: false` on
  `bakeGamePlant` turns it off). It costs 0.00 to 0.03 GPU ms a tree (oak, birch, willow near and far at 30, 60 and
  120 m, 1024 × 768 @1.5, Apple M4 Max). The trees `gameFarFineLeaved` selects (compound leaves, or leaves 10 cm or less; not bare: 52 of them)
  take 3,000 triangles in place of 2,000 by default; `gameFarLeafOptions(recipe, budget, from, { fine: false })`
  (or `farFine: false` on `bakeGamePlant`) keeps them at 2,000;
  `bakeGamePlant` returns it as `farLeaf` with `farForm: 'leaf'`. Core's `gameFarForm(recipe)` gives the cards
  (`farReason` 'clipped') only to a sheared bush (bay-standard, box-cone, boxwood, privet-hedge, tea-bush,
  topiary-ball), whose closed skin thins to holes. `far: 'cards'` asks for the card far (494 on a tree, byte for byte
  as before); with the leaf far the card far is baked only when `far`, `farCards()`, `atlases.far` or
  `atlases.farBark` is read (`farCards: true` bakes it at once; `farCardsBaked` says whether it is). `formBytes('near'
  | 'far')` is the texture memory a form draws with. The studio's switch shows "Far: leaf · cards" under Game far,
  the plant's default marked. Where 2,000 does not hold the cover: crowns whose leaves reach the 4-times cap (pinnate
  and small-leaved: robinia, laburnum, ash, holly-tree, bottlebrush-tree) keep 0.81 to 0.88 of their aimed cover.
  Needles: the lite leaves have no specular highlight. A per-vertex sheen on needle strands was tried (T-951) and left
  out: it made the backlit crowns brighter than the detailed ones (Norway spruce 15 / 12 / 9 RGB units off at 15 / 30 /
  60 m, against 1.7 / 3.7 / 4.8 without it; scots-pine 6.5 / 7.6 / 3.6, larch 1.2 / 1.6 / 3.9, silver fir 1.7 at
  60 m, all without it). Leaf size: at 15 m the 12,000, 16,000 and 20,000 forms of the five plants whose leaves are
  enlarged most (bottlebrush-tree, robinia, holly-tree, laburnum, dragon-tree) are hard to tell apart; holly-tree's
  near crown is darker than the detailed one at every budget (the glossy highlight the lite material drops), and
  dragon-tree's leaf tufts read as larger, its cover 24 to 28% over the detailed at 15 m at every budget.
  Cost (T-951; ANGLE Metal on an Apple M4 Max, GPU ms, the median of three runs, variants drawn in turn within one
  page, other work on the machine): a field of 3,000 in twelve species with about 100 near instances (oak, Norway
  spruce, golden aspen, azalea, privet hedge). Near level alone, standing / dense / conifer spot, at 1024 × 768 @1.5:
  cards 1.25 / 1.27 / 1.03; leaf form with the baked bark 2.45 / 2.32 / 2.11; with a 512 atlas 2.50 / 2.48 / 2.29;
  with the old picture 2.44 / 2.42 / 2.03; with the detailed bark (relief off) 3.76 / 3.46 / 3.97. At 1920 × 1080 @2:
  cards 3.28 / 3.61 / 3.72; baked 6.50 / 7.16 / 6.54; 512 6.58 / 7.00 / 7.09; picture 6.40 / 7.06 / 6.50; detailed
  bark 13.27 / 12.58 / 13.62. The whole three-level field at 1920 × 1080 @2: cards near 20.1 / 18.2 / 31.6, baked
  bark 22.4 / 20.9 / 35.6, detailed bark 28.2 / 22.7 / 35.8. The baked bark costs what the old picture did (within
  0.2 ms); the 512 atlas, mip bias 0, no surface picture and a Lambert material were no cheaper. Not verified: other
  GPUs, a quiet machine.
  Where stems are welded at a fork, the corners of a triangle that crosses two charts are copied into one chart. The
  lite leaves carry the recipe's snow (T-951). Rendered against the detailed plant, all 214 trees and bushes (plain
  daylight / studio stage): cover within 15% 211 / 196, hue within 8% 214 / 214, colour within 15% 184 / 164,
  saturation within 8% 149 / 124, trunk colour within 10% 174 (daylight); the baked cards near of T-942 gave 177, 206,
  124 and 92 in daylight. Glossy evergreens (holly, holly-tree, cherry-laurel, camellia, bay, cotoneaster, photinia,
  mango, holm and live oak, yew) and clipped bushes (box-cone, boxwood, topiary-ball, tea-bush, privet-hedge) come out
  darker and greener than the detailed plant: the lite material has no highlight or reflection. These numbers were
  taken before the snow was added (snowy-spruce, -pine and -juniper were the worst three for colour then).

## The grass field

`@foliage/three/field` (T-959) draws a grass recipe as tufts over a whole landscape round the camera, for an open
world: placed in the vertex shader from a few uniforms, with a test of directions on the CPU deciding which sectors
are drawn. It is its own entry; the base runtime, the element and r3f do not load it (8.1 KB gzipped). Its GLSL is
deliberately not marked for the package's GLSL minifier, which renames names across the whole package at once, so
adding the field cannot change the other bundles.

```ts
import { createGrassField, bakeHeight, fieldGroundColour } from '@foliage/three/field';

const height = bakeHeight((x, z) => myTerrainHeight(x, z), [-500, -500], [1000, 1000], 1024); // or your own R32F texture
const field = createGrassField(meadowRecipe, {
  radius: 60, density: 1, height,
  mask: { texture: grassAmount },   // red: 0 none .. 1 full; same transform as the height unless given min/size
  tint: { texture: zoneTint },      // rgb multiplied into the blades (white: the recipe's own colour)
  wind: tree.wind,                  // optional: a Plant's shared wind, so the grass moves with the trees
  renderer,                         // optional: null is returned without vertex texture fetch
});
if (field) scene.add(field.object);
paintGroundUnderGrass(fieldGroundColour(meadowRecipe)); // the terrain's colour where grass grows
// each frame
field?.update(camera, time, 0.35);
```

- **Placement.** Each layer is a disc of cells round the camera, each instance holding its cell's offset from the
  camera's cell. Everything about a tuft (its place in the cell, turn, height, colour, fade distance, whether the
  mask keeps it) is a hash of its world cell (pcg3d, Jarzynski and Olano 2020), so a tuft never moves as the camera
  moves; cells join or leave only past the layer's reach, where their tufts are already gone.
- **Layers** (radius 60, density 1; T-965): 0.1 m cells to 4 m, 0.25 m to 10 m, 0.625 m to 25 m and 1.5625 m to
  the radius (each layer's cells and reach 2.5 times the last; cells shrink with `density`, 0.1 m / sqrt(density)).
  Each layer's tuft is planned from the recipe (`layerPlan`) to keep the detailed patch's cover seen from eye height:
  its blades a square metre times their width equal the recipe's density times width near the eye, and further out
  enough for the view through the sward to be closed (a canopy's gap fraction, after Nilson 1971), so far layers
  carry fewer blades. Blades get fewer and wider with distance (2, 3.5, 8 and 20 times the recipe's width, up to 3,
  5, 10 and 25 times when a tuft's triangle allowance of 130, 110, 75 and 55 runs out; stochastic simplification,
  Cook et al. 2007). Near blades are curved (3 segments, 2 for grass under 0.2 m); from 4 m each is one triangle.
  Meadow: 2,400 blades a square metre 10.8 mm wide near (the detailed patch has 5,360 of 5 mm), about 1.8 million
  triangles in all, half of them drawn in a level view.
- **View test.** Each layer's disc is six sectors and (the near layer) a core of the 9 x 9 cells round the camera,
  one draw each. `update` draws a sector when its directions overlap the view's, seen from above, widened by 15
  degrees, and every sector when the camera looks nearly straight down or up. Typically 13 draws of 25. `cull: false`
  turns it off (a field seen by more than one camera).
- **Fading.** In each hand-over band (the outer 40% of each layer) and at the outer edge (`fade`, default 0.4 of the
  radius), every blade has its own distance at which it is gone: its rank in a seeded shuffle of the tuft's blades,
  turned by the tuft's world-cell hash, so it is fixed to the world and never re-dealt as the camera crosses cells. A
  blade fades by narrowing about its middle line over a short stretch, so only its edges' pixels change; the next
  layer's blades come in the same way, so the cover holds across the band. Nothing is thinned within `fullRadius`
  (default 2.4 m). From a sixth of the radius out, blades also go over to the ground's colour, wholly by 0.9 of it.
- **Ground.** `height` is one red channel read with texelFetch and filtered in the shader (exact with a 32-bit float
  texture; `scale` and `offset` for other encodings), texel centres at `min + (i + 0.5) * size / width`. Its slope
  tilts each tuft halfway and bends the shading normal toward the ground's. `mask` and `tint` use the texture's own
  filtering, row 0 at `min` z (a DataTexture; a canvas texture needs `flipY = false`). The field is meant to stand on
  ground painted `fieldGroundColour(recipe)` (the blades' mean lit colour); its blades' lower half blends into that
  colour (`groundColour`, `groundBlend`, default 0.8).
- **Look.** From the recipe: the leaf colour from a dark root to a light yellow tip with per-blade hue and value, dry
  straw blades (the detailed grass's colour, worked out per pixel), height, its variation, width, lean, curl,
  clumping, seed heads (the detailed patch's count a square metre; a panicle as a spray of 8 single-triangle
  spikelets on nodding branches, a dense spike as two crossed lozenges; in far layers, with fewer heads a tuft, the
  spikelets larger). Lambert lighting (fog, lights and received shadows as three.js does them), a light-through term
  toward the first directional light, and one gain for the shade a detailed sward casts on itself (`swardGain`, 0.52,
  lower for dry and for short grass; the far layers' single-triangle blades 1.35 times lighter, `FAR_GAIN`), fitted to
  the mean colour of a broad block of the detailed plant from eye height at 3, 6 and 12 m. Tufts never cast shadows;
  `receiveShadow` (default true) can be turned off. Under reduced motion the wind's clock stops.
- **Seed heads** (T-970): a mesh of their own, a child of each sector's mesh (one more draw a sector in the three
  nearest layers; 44 draws in all for a headed recipe, 23 drawn in a level view). Each head is a stalk (one
  triangle, the detailed stalk's width) and a card in the shape of a hexagon round a picture of the recipe's head,
  painted in code from the detailed panicle's parameters (`paintHeads`: spikelets as lozenges turned by the golden
  angle along the top of a stalk 1.4 times the grass's height; 64 x 64 RGBA with box-filtered levels). Two crossed
  cards to 4 m, a single card turned to the camera to 25 m, none beyond, where the heads' share of the sward's top
  shows as a pale haze on the blade tips (`fieldHaze`). Heads sway rigidly with their stalk's top. Alpha to coverage
  with the alpha sharpened near (Golus 2017); without multisampling far heads read heavier.
- **Cleared discs:** `clear: [{ x, z, radius, soft }]` (up to 8; `field.setClear(discs)` changes them): no tuft
  inside, lower and thinner over `soft` (default 0.3 m) beyond, so grass parts round a trunk or rock.
- **Far blades** from the third layer out are kept under `CAP_PX` (3) pixels across, set from the renderer's
  drawing buffer (2160 assumed without one), and seen at a grazing angle past 12 m go 70% to the ground's colour, so
  a ridge's skyline shows no dark teeth. Far blades may be half the grass's height wide (a third before), which
  closes a lawn's cover at 10 to 12 m.
- `fullRadius` stays 2.4 m: at 4 the near layer reaches 6.7 m and meadow costs 2.87 ms against 1.78 (field alone,
  1920 x 1080 @2, shadow map on, T-970).
- **Cost** (T-965, 2026-11-29, Apple M4 Max, headless Chromium on Metal, load average 4.3 to 7.9 from other work;
  10th percentile of 150 frames, 3 runs, which agreed within 0.01 ms; field and an empty frame together, the empty
  frame alone 0.1 ms at 1024 x 768 @1.5 and 0.3 ms at 1920 x 1080 @2): radius 60, density 1, a level view with the
  view test (13 of 25 draws): meadow 1.84 million triangles, 0.92 million drawn, 0.97 and 1.82 ms with a shadow map
  (0.75 and 1.43 ms without; 1.40 and 2.25 ms with the view test off); lawn 0.86 and 1.38 ms; tall fescue 0.88 and
  1.80 ms. Radius 40: 0.92 and 1.77 ms; density 0.5: 0.66 and 1.30 ms.
- **Test page:** `/field.html?recipe=<grass id>&radius=60&density=1&path=1.4` (`&beside`, `&measure`, `&bands`, `&motion`,
  `&bench=150`, `&nocull`, `&noshadow`; see the head of apps/studio/src/field-view.ts).

## Forests on terrain

Two entries for filling a wide land with plants (T-963), neither loaded by the base runtime:

```js
import { scatter } from '@foliage/core/world';                 // no three.js: runs in Node or a worker
import { createForest, impostorLevel } from '@foliage/three/world';

const placed = scatter({ area: [-500, -500, 500, 500], height: (x, z) => ground(x, z), seed: 7, species: [
  { density: 0.01, spacing: 3.5, scale: [0.85, 1.15], mask: (x, z) => woods(x, z), altitude: [0, 40], slope: [0, 28] },
  { density: 0.004, spacing: 2, mask: { data, width, height, rect: [-500, -500, 500, 500] } }, // a picture as a mask
] });
const bake = await bakeGamePlant(renderer, recipe, { from: full });   // @foliage/three/game
const detailed = createPlant(full, recipe);
const forest = createForest(scene, renderer, [{ levels: [
  { object: detailed, until: 15 }, { object: bake.near, until: 60 }, { object: bake.farLeaf ?? bake.far, until: 150 },
  impostorLevel(renderer, bake.farLeaf ?? bake.far, { wind: detailed.wind }), // beyond 150 m, baked from far
] }], placed, { sun });
// each frame: forest.tick(seconds, windStrength); renderer.render(scene, camera)  (the forest updates itself)
```

- `scatter` lays plants out by Poisson-disc sampling (Bridson 2007) with a spacing per species (between two species
  the larger holds), a density a square metre times its mask, and the height and slope ranges it grows on. It returns
  per species `positions` (y on the ground), `yaw`, `scale` and `seed`, and the same options give the same bytes. The
  density is a ceiling: where the spacing leaves no room fewer plants stand (a second pass makes up part of it; 30,000
  asked over a square kilometre with 3.5 m between trees gave 26,605). Ask for more, or a smaller spacing, to reach a count.
- `createForest` cuts the land into cells (`cellSize`, 40 m), culls each cell's box (feet to crowns) against the camera,
  and gives each plant a level by its distance with hysteresis (`hysteresis`, 1 m): a cell inside one level's span is
  filled at once, only the cells a hand-over runs through plant by plant. One InstancedMesh a species, level and part.
  Around each hand-over (`band`, 0.12 of its distance) both levels draw with complementary screen-door dither
  (interleaved gradient noise, Jimenez 2014; a still pattern, nothing moves with time); `fade: false` or
  `setFade(false)` gives a hard swap. `thin: { from, to, keep }` leaves out a share of the plants by distance (the same
  ones always, by a hash). `setLevelDistance(k, until)` moves a hand-over. `stats` gives cells, instances by level, draw
  calls, triangles and the update's milliseconds. It returns null without a renderer.
- Shadows: plants in the sun's shadow box cast (each level's casters are drawn first and its shadow pass draws only
  them); plants out of sight but inside the box are drawn into the shadow pass only, at the last casting level, on
  layer 30 (enabled on the sun's shadow camera), so a tree behind the walker still throws its shadow into view
  (`offscreenShadows`). The impostor level casts no shadow by default.
- `withFade(material)` adds the fade to any material from outside (a per-instance attribute `fwFade`, patched through
  onBeforeCompile, its own program cache key); a material not given to it compiles exactly as before. It patches in
  place: give the forest objects of its own.
- `addImpostors(group, renderer, { beyond, register: [{ meshes, object, wind }] })` now takes any group, and instanced
  meshes registered with the object to bake from; `bakeObjectImpostor(renderer, object)` bakes any object by drawing
  it. The tagged path bakes byte for byte as before (checked on broadleaf, golden-aspen and Norway spruce).
- Cost (ANGLE Metal, Apple M4 Max, other work on the machine, load 5 to 11; 12 species, walking at 1.4 m/s; GPU ms, the
  median of 120 frames, three reps alternated in one page): 30,000 plants (27,679 placed) on a square kilometre at
  1024 × 768 @1.5: four levels with the fade 12.2 to 12.4 ms, 3.98 M triangles, 72 draw calls (+86 in the shadow pass);
  hard swap 11.1 to 11.5; without the impostor 31.8 to 34.3 ms and 32.4 M triangles; thinned (150 to 400 m, keep 0.4)
  12.0 to 12.9. At 1920 × 1080 @2: fade 32 to 44, hard 30 to 42, no impostor 51 to 55, thinned 33 to 38. The update
  on the CPU: 0.45 to 0.59 ms a frame (worst 1.2). Each impostor atlas at 512: about 2.8 MB of texture memory a species.
  3,000 plants on 300 m (three levels, before the impostor): 70 draw calls, update about 0.1 ms.
- To see it: the studio's `/world.html` (`&n=30000&size=1000`, `&path=<m/s>`, `&fade=0`, `&imp=<m>`, `&thin=`,
  `&one=x,z` for one tree, `&band=`, `&impsize=`). Not verified: other GPUs, a quiet machine.
- 3,000 plants (2,701 placed) on 300 m with the impostor: GPU 9.9 ms (fade), 9.2 to 9.4 (hard), 10.9 to 11.2 (no
  impostor) at 1024 × 768 @1.5; 25.7 to 26.7, 24.8 to 25.1 and 27.0 to 28.1 at 1920 × 1080 @2; 84 draw calls (+98
  shadow); update 0.13 to 0.16 ms.
- Motion (one maple, the eye walking away 0.025 m a frame, the mean absolute RGB difference of each frame from the one
  before over the whole canvas): the largest step over the median step, fade against hard swap, at the detailed to
  near hand-over 1.3 against 7.4 (largest steps 1.84 against 9.62), near to far 2.2 against 25.1 (0.17 against 1.70),
  far to impostor 5.8 against 68.7 (0.020 against 0.275).
- The thinning fades each plant out by dither over the last 8% of the slope before it goes.
- The impostor level is best baked from the far form it follows (`impostorLevel(renderer, far)`), with its light
  through the leaves at 1.2 (`trans`; the impostor's own default, 0.6, was set against the detailed leaf). Measured on
  a maple at 150 m, backlit, against the far form (mean RGB 34, 54, 24; cover 18,389 px; 239 × 252 px): baked from
  the detailed plant at 0.6, 24, 37, 15, overlap 0.57; from the far form at 0.6, 26, 40, 18; from the far form at 1.2,
  32, 48, 22, cover 18,382, 220 × 237 px, overlap 0.64 (from the near form 0.59). Front-lit the two agreed at 0.6
  already. The impostor stayed about 8% narrower and 6% shorter than the far form whatever it was baked from: T-971
  found the cause and fixed it (see below). The hand-over's largest frame step is the same from any source (0.019 with the fade, 0.22 hard). 640
  against 512 changes none of these by more than 1% and costs 4.4 MB against 2.8 MB a species.

### Forests on terrain: an island, worked through (T-971)

An island game usually has a height function, a few zone masks (beach, meadow, wood, rock) and a list of species
with the zones they grow in. Those go straight into `scatter`, `createForest` and the grass field:

```js
import { scatter } from '@foliage/core/world';
import { createForest, impostorLevel } from '@foliage/three/world';
import { createGrassField, bakeHeight } from '@foliage/three/field';
import { bakeGamePlant, prepareGameBark } from '@foliage/three/game';

const ground = (x, z) => islandHeight(x, z);                 // metres; the same function the terrain mesh uses
const zone = { wood: (x, z) => woodMask(x, z), meadow: (x, z) => meadowMask(x, z) }; // each 0..1
const species = [                                               // recipes and the rules each grows by
  { recipe: oak,    rule: { density: 0.012, spacing: 4,   mask: zone.wood, altitude: [2, 60], slope: [0, 25], scale: [0.85, 1.15] } },
  { recipe: spruce, rule: { density: 0.010, spacing: 3.5, mask: (x, z) => zone.wood(x, z) * (ground(x, z) > 20 ? 1 : 0.2), slope: [0, 32] } },
  { recipe: hazel,  rule: { density: 0.006, spacing: 2,   mask: (x, z) => 1 - zone.wood(x, z), altitude: [1, 40] } },
];
const area = [-600, -600, 600, 600];
// count: the trees asked for, met within 1% by scaling every density (and spacing) together; leave it out and the
// densities are ceilings, as before
const placed = scatter({ area, height: ground, seed: 11, count: 20000, species: species.map((s) => s.rule) });

const levels = [];
for (const { recipe } of species) {
  const full = grow({ ...recipe, detail: 1 }), bake = await bakeGamePlant(renderer, recipe, { from: full });
  const detailed = createPlant(full, recipe, { barkQuality: 'baked' });      // cheap baked bark near the walker
  const far = bake.farLeaf ?? bake.far, bush = recipe.kind === 'bush';
  levels.push({ levels: [{ object: detailed, until: 15 }, { object: bake.near, until: bush ? 30 : 60 },
    { object: far, until: 150 }, impostorLevel(renderer, far, { wind: detailed.wind })] });
}
await prepareGameBark(renderer, levels.map((s) => s.levels[0].object));  // bake the bark tiles now, not mid-walk
const forest = createForest(scene, renderer, levels, placed, { sun });

// grass on the same ground, kept off the meadow's edges by its own mask, parted round the trunks nearest the eye
const field = createGrassField(meadow, { renderer, radius: 60, height: bakeHeight(ground, [area[0], area[1]], [1200, 1200], 1024) });
scene.add(field.object);
// each frame:
forest.tick(t, 0.35);
field.setClear(nearestTrunks(camera.position, placed, 8).map((p) => ({ x: p.x, z: p.z, radius: 0.35 * p.scale })));
field.update(camera, t);
renderer.render(scene, camera);
```

- The grass field's `mask` is a texture (`FieldMap`), not a function: draw the meadow zone into a small canvas or a
  `DataTexture` over the same rectangle. `setClear` holds 8 discs; the studio page keeps the 8 trunks nearest the
  eye, renewed when the eye has moved a metre (a linear scan; for a large island keep the trunks in a grid).
- `scatterCount(options)` returns the factor it settled on and how many layouts it tried (at most 24); an ask the
  masks cannot hold returns the most it found.
- The impostor level (T-971) is baked at two samples a texel, cut by a hashed threshold and drawn in perspective:
  on maple, oak, Norway spruce and birch at 150 m it is now within 0 to 3% of the far form's width and height (it was
  2 to 8% small) and 0.92 to 1.19 of its covered pixels (was 0.76 to 0.91). See the studio's `/world.html?demo` for a
  30 s walk with the costs shown, and `&grass=0`, `&bark=detailed`, `&imp=0` to take a part out.

## Grown ground

A meadow, a forest floor or a dune as one call: `grounds/<id>/ground.json` names the litter its floor is baked from, the grasses that cover it and the plants stood on it; `@foliage/three/ground` bakes the floor into four seamless pictures in Crag's stone-ground format and draws the ground round the camera (`createGroundCover`). See [GROUNDS.md](GROUNDS.md).

```js
import { createGroundCover } from '@foliage/three/ground';
const cover = await createGroundCover(meadowGround, { renderer, recipes, height, quality: 1 }); // null without WebGL 2
scene.add(cover.object);                       // each frame: cover.update(camera, time)
```

- 41 grounds ship in `grounds/` in seven groups (Fields, Open land, Woods, Wet, Shore, Gardens, Under water); the
  list is in GROUNDS.md.
- `floor.turn` (degrees, default 180, 12 for rippled or sown floors) turns each hex patch of the laid floor as well as
  throwing it, so its repeat is not counted from above; each litter is grown in two forms for the bake.
- `logBark: 'detailed'` keeps the detailed bark on stood logs near the eye (default `'baked'`, cheaper).
- A grass field's `groundFarColour` is the colour its far fade goes to (default `groundColour`); the ground cover
  passes the floor's `graze` colour.
- The studio's `/ground.html?ground=<id>&hide=floor,grass,stood` leaves layers out of the picture.
