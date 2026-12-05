# Exporting plants as GLB

**Which flags for which engine.** The default file is the smallest, and it *requires* `EXT_meshopt_compression` and `KHR_mesh_quantization`: three.js (with `MeshoptDecoder`), Babylon.js and Unity glTFast read it; **Godot 4.7.2 and Blender 5.1.2 refuse it** (tried, T-920/T-921). Add one flag for your engine: `--engine godot` (`--no-compress --no-quantize --wind-in-uv`), `--engine blender` (`--no-compress`), `--engine unity` or `--engine unreal` (`--no-compress --no-quantize --wind-in-color`; **experimental**: written from the engines' documentation, not yet imported into either), `--engine three` (the defaults). The command prints the flags a preset chose; in code, `exportPlant(recipe, { engine: 'godot' })`; in the studio, the Export popover's *For* list. Options given beside a preset win.

`@foliage/export` writes a plant as one glTF 2.0 binary file (`.glb`) for websites and game engines. It is pure TypeScript with no three.js and no DOM, so it runs in the browser (the studio's **Export GLB** button) and in Node (the `foliage` command).

**What travels in the file is data, not behaviour.** The wind sway, gusts and pointer push you see in the studio are shaders and springs in `@foliage/three`; they do not travel inside a GLB. The file carries the per-vertex wind data those shaders read (in the custom attribute `_WIND`), so a shader on the other side can move the plant the same way (a reference snippet is below). The colours the studio's shaders paint (stone, wood, mushrooms, cactus skin, petals, grass, the season's leaves) are **baked into `COLOR_0`**, so the plant shows its colours in any viewer with no shader at all.

## Use

```sh
npm run build                                                  # once: the command runs on the built packages
npm run foliage -- export plants/tree/broadleaf/recipe.json -o out/
npm run foliage -- export plants/tree/broadleaf/recipe.json -o out/ --lods 1,0.4,0.1 --separate
npm run foliage -- info plants/tree/broadleaf/recipe.json      # triangles, bytes, gzipped bytes per level, and where the bytes go
```

## Bulk export

A game wants several individuals of each species, at a few ages and seasons, in one command:

```sh
npm run foliage -- export plants/tree --kind tree,bush --seeds 3 --ages 0.4,1 --seasons 0.25,0.6 -o out/ --lods 1,0.4,0.1
npm run foliage -- export plants/flower/daisy plants/grass/barley --seeds 7,12,40 -o out/
npm run foliage -- export plants/tree --seeds 3 --ages 0.4,1 --dry-run     # list the files and the count, write nothing
```

Inputs are any number of recipe files and folders (every `recipe.json` under a folder, in name order). More than one input, a folder, or any of the flags below switches to the bulk layout; a single recipe file with none of them is written exactly as before (`<out>/<id>.glb`, no manifest).

| Flag | Meaning |
| --- | --- |
| `--kind tree,bush` | only recipes of these kinds |
| `--seeds 3` | a count: the recipe's own seed and the two after it (seed 12 gives 12, 13, 14; wraps at 2^32). `--seed N` makes N the first instead |
| `--seeds 7,12,40` | exactly these seeds for every recipe (`7,` for one) |
| `--ages 0.3,0.6,1` | the recipe's top-level `age` (0 to 1; 1, the recipe as written, when left out) |
| `--seasons 0,0.25,0.6,1` | the recipe's top-level `season` (0 to 1; 0 early spring, 0.25 summer, 0.6 autumn, 1 winter) |
| `--dry-run` | the paths that would be written and their count |

Every combination of the lists is exported. All the other flags (`--lods`, `--separate`, `--no-textures`, ...) apply to each file. A value is checked before anything is written.

**Names.** `<out>/<kind>/<id>/<id>_s<seed>_a<age>_t<season>.glb`, with a part left out when its flag was not given (`daisy_s2.glb`, `oak_a0.4_t0.6.glb`). `--separate` adds `<name>_LOD0.glb` ... beside it. Two recipes with the same kind and id are refused.

**manifest.json** is written in the output folder, files sorted by path, with no times, so the same command gives the same bytes. For each file: `file` (relative to the folder), `id`, `kind`, `seed`, `age`, `season` (as exported, the recipe's own where not varied), `lods` (name, detail, triangles for each level in the file), `bytes`, `height` (the plant's top above the ground, metres) and `footprint` (the farthest any vertex is from the vertical axis through the origin, metres; both measured on the most detailed level), and `separate` (file and bytes of each per-level copy) with `--separate`. `failed` lists `{ file, error }` for any export that threw.

The command prints a line per file and then `N files, total size, seconds`. A failed export does not stop the rest; they are listed at the end and the exit code is 1.

**Leaf cluster cards by default.** Trees and bushes are exported with every leaf group as a cluster card (`cluster: 1`, `EXPORT_CLUSTER`; a recipe asking for more keeps it): about half the triangles and 40% fewer bytes than single leaves, for a crown of about the same fullness at a distance. `exportGLB(recipe, { cluster: 0 })` gives the single leaves the studio shows at full detail by default. Middle levels of detail use clusters always.

Options: `--lods 1,0.4,0.1` (levels of detail, as recipe `detail` values; `export` writes full detail only unless asked), `--separate` (one file per level as well), `--no-textures`, `--no-compress` (no meshopt), `--no-quantize` (plain floats), `--extras` (add `_OCCLUSION` / `_TINT`, left out by default; `--no-extras` is still accepted), `--no-colours` (no baked `COLOR_0`), `--wind-in-color` (the old layout: wind data in `COLOR_0`, no baked colours; `wind: 'COLOR_0'` in code), `--wind-in-uv` (wind r, g in `TEXCOORD_2` and b, a in `TEXCOORD_3`, the baked colours kept in `COLOR_0`; Godot reads the pair as `CUSTOM0`; `wind: 'TEXCOORD_2'` in code; a part without texture coordinates gets `TEXCOORD_0`/`_1` pointing at an accessor already written, as glTF wants the sets numbered without gaps, at no cost in bytes), `--engine <name>` (above), `--colliders` and `--collider-suffix <s>` (the collision file, below; Godot: `-convcolonly`), `--texture-size 512`, `--seed N`.

```ts
import { exportGLB, exportLODs, exportPlant, sizeBreakdown, DEFAULT_LODS } from '@foliage/export';
const glb = await exportGLB(recipe);                                   // Uint8Array
const { glb: withLods, lods } = await exportPlant(recipe, { lods: [...DEFAULT_LODS] }); // [1, 0.4, 0.1]
const files = await exportLODs(recipe);                                // [{ name, detail, bytes, triangles }], DEFAULT_LODS
sizeBreakdown(glb);                                                    // [{ name: 'leaves POSITION', bytes }, ...] largest first
```

The functions are `async` because PNG compression uses the platform's `CompressionStream` (browsers, Node 18+). The same recipe gives the same bytes on the same platform.

## What is in the file

- **One scene, one root node** named after the plant (`broadleaf`). Its `extras` hold `foliage` (this convention in short, and the triangle count of each level) and `recipe` (the recipe JSON the file was grown from).
- **One node per level of detail**, `<id>_LOD0`, `<id>_LOD1`, ... (most detailed first), each with one child node and one mesh per part (`<id>_LOD0_bark`, `_leaves`, `_blades`, `_petals`), each mesh a single primitive with its material, so one draw call. All levels sit in the scene at the same place: hide all but one, or wire them into your engine's LOD group (the names follow Unity's `_LOD<n>` convention). The LOD0 node also lists the others in `MSFT_lod`, with screen-coverage hints in its extras, for loaders that know it (Babylon.js).
- **Materials**, by what the studio draws each part with (all `metallicFactor: 0`):
  - `<id>_bark`: the painted bark tile (colour and normal) or the recipe's scanned bark pack (colour, normal, occlusion-roughness-metal), roughness 0.9.
  - `<id>_leaf`: leaf cards, fern and flower leaves, litter: the painted leaf atlas (colour with alpha, normal), `alphaMode: MASK`, `alphaCutoff: 0.5`, `doubleSided: true`, roughness from `foliage.gloss`. When the leaves turn with the season the atlas is painted **grey** (`#d8d8d8`) and each leaf's colour is in `COLOR_0` (a vertex colour can only darken a green picture, not turn it orange); where a leaf's colour asks for more than `COLOR_0`'s 1 over that grey (a bright gold aspen leaf), its three channels are scaled down together, which keeps the hue but leaves the brightest leaves a little darker than the studio's (T-960; clamping each channel had turned golden aspen olive). A scanned leaf pack (`foliage.leafPack`, embedded as it is) carries the studio's pack tint in `COLOR_0` (T-960): the recipe's leaf colour over the mean of the pack's four single-leaf cells, each channel held to 0.3–2.5, as `@foliage/three`'s leaf material tints the pack; without it a dark-leaved oak on the bright oak scan came out about twice as bright. With a season over a pack the colours are worked over the leaf's own colour, which the tinted pack holds on average, not over the grey.
  - `<id>_solid`: stone (rock kind), bare wood, end grain, hollows, moss shells and mushrooms (log and fungus kinds): no picture, the colour all in `COLOR_0`, roughness 0.9, double-sided except stone.
  - `<id>_skin`: cactus and succulent bodies, bamboo culms: no picture, the colour in `COLOR_0` (ribs darker in the grooves, felt, the corky foot, spots, the tip's flush, spines), roughness 0.6 (bamboo 0.5).
  - `<id>_blade`: grass blades: no picture (the blade is its own shape), the colour in `COLOR_0` (root to tip, per-blade hue, dry blades and seed heads in straw), double-sided, roughness 0.78.
  - `<id>_petals`: petals and flower centres: no picture, the colour in `COLOR_0` (a mixed clump's colours, the warm foot, the centre darker inward), double-sided, roughness 0.8. With `colours: false`, a 2×1 picture of the petal and centre colours on `TEXCOORD_1` as before.
  Without textures the bark and leaf factors are the recipe's surface colours (converted to linear); with `colours: false` the untextured materials take the surface's main colour.
- **Textures** are PNG, embedded, painted in code (the same painters as the studio): the leaf atlas at 512 px (4 × 4 cells of 128 px: four single leaves and twelve leaf clusters, see docs/RECIPE.md; its colour an 8-bit palette PNG of 256 RGBA colours by median cut, Heckbert 1982, about a fifth of RGBA's bytes, `palette: false` for full RGBA; its normal map at a quarter of the size, 128 px), the bark tile at 128 × 256 px (its normal map 64 × 128). The normal maps are shrunk by averaging the unpacked normals and renormalising: their relief is broad, and the colour keeps the fine detail. Texels outside the leaves hold each cell's mean leaf colour and a flat normal, which compresses far better and still keeps dark fringes out of mipmaps. The studio's alpha-preserving mip chain does not travel: engines build their own mipmaps, so distant leaves may thin a little. Two log barks are painted as the studio draws them on a log (T-936): charred has soft grey ash in its cracks and no pale flecks, and leaves out the studio's few unburnt patches (in a tile repeating every two cells along they came out as orange spots at even spacing down the log); a birch log's papery tile has the log's short staggered lenticels but not its large peels, for the same reason. The papery tile (birch, aspen) follows the studio's papery bark as of T-881 (T-960): its denser, taller lenticel dashes with their raised lip and slit, its larger scars, the thin level tears with the inner bark under them, the marks near black in their fissures; and on a tree it is painted with half the trunk's cells round (the studio lays round(2π × trunkRadius / barkScale) cells round each stem; the tile goes twice round), so the marks keep their shape on a thick trunk instead of stretching three or four times wider. Not in the tile: the black chevrons beside branch stubs (they follow the stem's joints), the young twigs' red-brown, the dark fissured foot (the near level's `COLOR_0` carries the foot; the detailed level does not). Branches wear the trunk's tile, so their marks are narrower round than the studio's.
- Texture coordinates are whole numbers on a grid, scaled back by `KHR_texture_transform` on the material's textures: tree leaf cards use sixteenths of the atlas (0..16, scale 1/16: cells are quarters, midribs and folds at their middles); other leaf coordinates (fern and flower leaves cut to the leaf's outline, grass blades) steps of 1/252 (two texels of the 512 atlas; a multiple of 4, so the cells' edges are exact), as unsigned bytes; bark (u twice round a branch, v in tiles along it) steps of 1/256 of a tile, as unsigned shorts.

### Size

By default the vertex data is quantised (`KHR_mesh_quantization`: positions int16 over the plant's box with the box on the LOD node as translation and scale, at 14 bits for bark and 12 bits for leaves, blades and petals, whose part node carries the extra factor of 4; normals int8; coordinates on the grids above; wind (`_WIND`), the baked colour (`COLOR_0`, RGB) and the extras uint8) and compressed with `EXT_meshopt_compression` (normals through its octahedral filter, 8 bits on bark and 7 on cards, about 1.5° at worst), after meshoptimizer's own vertex-cache and vertex-fetch reordering. Both extensions are then **required**. 12-bit card positions are steps of 3 mm on a 12 m tree, 0.3 mm on a 1.2 m grass patch.

| Loader | quantised (default) | meshopt (default) |
|---|---|---|
| three.js `GLTFLoader` | yes | yes, after `loader.setMeshoptDecoder(MeshoptDecoder)` |
| Babylon.js, PlayCanvas | yes | yes |
| Unity glTFast | yes | yes (install the meshopt decompression package) |
| Blender (5.1.2, tried) | yes | no: export with `--no-compress` |
| Godot 4 (4.7.2, tried) | **no**: export with `--no-quantize` | no: export with `--no-compress` |
| Unreal (glTF importer / Interchange) | check your version | no: `--no-compress`, and `--no-quantize` if quantised meshes fail to import |

Web servers should send `.glb` gzip- or brotli-compressed: `foliage info` shows both sizes.

**Meshopt is done with the `meshoptimizer` package** (MIT, by Arseny Kapoulkine, the extension's author): its encoder, plus its vertex-cache and fetch reordering. Writing the codec here was weighed against using the reference encoder; the reference is small (about 25 KB, loaded only when an export is asked for), exact to the specification, and the decoder every engine uses comes from the same source.

`_OCCLUSION` and `_TINT` are **left out by default** (`extraAttributes: true` or `--extras` adds them): they were a sixth of a tree's geometry bytes, occlusion can be worked out in a shader from the position (how deep a point sits in the crown) and tint is a nicety.

**Where the bytes go**, `foliage info` prints it per level. With leaf cluster cards (the default) the maple is about 16,000 triangles and 310 KB (255 KB gzipped): the leaf atlas colour about 67 KB, bark textures and geometry most of the rest, leaf geometry about 45 KB. The table below is the single-leaf maple (`cluster: 0`) before the palette atlas, a 35,000-triangle broadleaf with textures, 539 KB (399 KB gzipped):

| | KB | |
|---|---|---|
| leaf positions | 124 | 34,000 vertices: cards share no vertices, each corner is a new point |
| leaf atlas colour, 512 px RGBA | 94 | painted noise; under 1% more with zlib level 9, and too many colours (4,700) for a lossless palette |
| leaf wind (then COLOR_0, now _WIND) | 64 | the height channel differs at every vertex |
| leaf normals | 44 | |
| bark positions, normals, coordinates, wind, indices | 103 | 9,400 vertices |
| leaf coordinates, indices | 51 | |
| bark colour, bark normal, leaf normal pictures | 52 | |
| JSON (with the recipe) | 7 | |

The budgets (650 KB on disk and 450 KB gzipped at full detail with textures; 60 KB for the lowest level without textures) are checked by `npm run gate` for every plant. The on-disk figure is what a game build carries; the gzipped figure is what a web server sends. The aim of 400 KB on disk is met by the default cluster cards for the maple, oak, birch and willow.

## Levels of detail

`detail` (0..1, a recipe field and the exporter's `lods`) thins a plant as distant plants are drawn in games, keeping its silhouette. Full detail (1) is the plant the studio shows (with the exporter's cluster cards unless `cluster` says otherwise); lower down, about these shares of its triangles: 0.5 a half, 0.4 a third, 0.2 a sixth, 0.1 a sixteenth (a 35,000-triangle tree is about 1,800–2,700 at 0.1). The default set, `DEFAULT_LODS`, is `[1, 0.4, 0.1]`.

- **Trees and bushes**: from just under 1 down to 0.15 the leaves are leaf cluster cards (all of them by 0.6), so these levels have far fewer triangles than the shares below; below 0.6 twigs are not drawn (their leaves stay where they were: the twigs are implied) and leaves are flat, one per node; below 0.15 the side branches go too, leaving trunk and scaffold limbs. Leaves become fewer and larger by the square root of the share kept (up to a tenth of the crown's size), each pulled back along its blade so it covers the place the small leaf did: the crown keeps its leaf area and outline. Trunks fall to 4 and then 3 sides, branches to 3, rings along further apart, and below 0.5 branch tips are left open.
- **Grass**: every blade is placed as at full detail; a hashed share of them is built, each wider by the square root of that share, with 3, then 2 segments, and below 0.15 a single triangle from root to tip. Seed heads stay, with fewer, larger spikelets.
- **Ferns**: pinnules go first (a divided pinna stays whole), then pinnae lose a row; below that a frond's pinnae merge into a few cards along the rachis, each a leaf picture with its midrib on the rachis and its halves reaching the pinnae's tips on either side, down to one card a frond. The rachis is then drawn only along the bare stipe.
- **Flowers**: fewer rows on petals and leaves, fewer stem segments, a daisy's dome in one ring with fewer or no florets; below 0.15 no pistils or bell stalks, bells of three broad tepals and daisies with every other ray, twice as broad.

The generators' levels share the skeleton and every random choice with full detail, so the levels are the same plant.

## Impostor (the far level)

Most distant trees in games are drawn as a flat picture of the plant taken from many directions: an *impostor*. `@foliage/three/impostor` makes one (a separate entry point, so pages that do not use it do not load it), and the exporter can add it as the last level of detail: **2 triangles and two atlas pictures**.

**Baking needs a WebGL context**, so it happens in the browser. In the studio: Export GLB, tick *Include impostor (2 triangles + atlas)*. In code:

```ts
import { bakeImpostor } from '@foliage/three/impostor';
import { exportPlant } from '@foliage/export';
const bake = bakeImpostor(renderer, recipe, { bark });  // { frames: 6, size: 640 } by default; 8/2048 and 4/512 also offered (IMPOSTOR_SIZES)
const { glb } = await exportPlant(recipe, { lods: [1, 0.4, 0.1], impostor: bake });
```

`exportGLB(recipe, { impostor: true })` without a bake throws (`IMPOSTOR_NEEDS_BROWSER`), and the Node command answers `--impostor` with "impostors need the browser".

**What the bake is.** The plant drawn with its own materials (and its scanned bark pack when one is passed as `bark`, loaded first: the studio waits for the pack and bakes again when one arrives), wind at rest, from N × N view directions over the upper hemisphere, orthographic, each frame **cropped to the plant's own outline from that side** (so its texels cover plant, not the empty corners of the bounding sphere's square). The directions sit on a **hemi-octahedral** grid (Meyer et al., "A Survey of Efficient Representations for Independent Unit Vectors", 2010; the impostor technique after Brucks, "Octahedral Impostors", 2018): frame (i, j) looks along `decode(i·2/(N−1) − 1, j·2/(N−1) − 1)`, the grid's corners on the horizon and straight down from above in the middle. Two atlases, each `atlasSize` square, frame (i, j) a `frameSize`-texel square at column i, row j (rows counted from the **bottom**; in the PNG, which runs from the top, that is `v_gltf = 1 − v`). That square shows the rectangle `extras.foliageImpostor.frameRects[4·(i + j·N) …]` = [centre x, centre y, half width, half height] of the frame's plane, in radii about `centre` (x along the frame's right, y its up; without `frameRects` the whole square ±1):

- **colour** (the material's `baseColorTexture`): the plant's own colour, **unlit**, worked out in linear and stored sRGB, straight (not premultiplied) with alpha = coverage (soft at the edges). Empty texels hold the colour of the nearest leaf (dilated), so mipmaps do not fringe.
- **normal** (the texture named by `extras.foliageImpostor.normalTexture`, not used by the material), in 2 × 2 texel blocks: **r, g** each frame camera's view-space normal x, y × 0.5 + 0.5 (x right, y up; z toward the camera is `sqrt(1 − x² − y²)`), **b** depth through the bounding sphere (0 at its near side, 1 at its far side, smoothed), **a** occlusion and a leaf mask: leaves `0.5 + 0.5·occlusion`, bark `0.5·occlusion` (light shines through leaf texels: the studio adds the leaves' transmission there, so a backlit crown glows). Both pictures are stored as palette PNGs (256 colours) unless `palette: false`; the maple's are about 180 KB and 82 KB at the default size.

The node `<id>_impostor` is the last child of the root (also listed by `MSFT_lod`); its `extras.foliageImpostor` says `layout: "hemi-octahedral"`, `frames`, `atlasSize`, `frameSize`, `centre` and `radius` (the bounding sphere in the plant's space, metres). Its mesh is one quad through the sphere's centre, facing +z, 2 radii square, texture coordinates spanning the whole atlas.

**Your engine needs its own impostor shader.** Without one the quad shows the whole atlas: 36 little trees on a card. The shader turns the quad to face the camera, picks the frames round the view direction and blends them; here is the logic as reference GLSL (the same as `impostorVertex` in `@foliage/three/impostor`, which you can also read as a string):

```glsl
// uniforms: centre (vec3), radius, N (frames), cell = frameSize / atlasSize; attribute corner: the quad's ±1 corners
vec2 enc(vec3 d) { d.y = max(d.y, 0.0); d /= abs(d.x) + d.y + abs(d.z); return vec2(d.x + d.z, d.z - d.x); }
vec3 dec(vec2 e) { vec3 p = vec3((e.x - e.y) * 0.5, 0.0, (e.x + e.y) * 0.5); p.y = 1.0 - abs(p.x) - abs(p.z); return normalize(p); }
void basis(vec3 d, out vec3 r, out vec3 u) { r = vec3(d.z, 0.0, -d.x); r = length(r) < 1e-4 ? vec3(1, 0, 0) : normalize(r); u = cross(d, r); }
// vertex, in the plant's own space (eye = the camera brought into it):
vec3 V = normalize(eye - centre), R, U; basis(V, R, U);
vec3 p = centre + (R * corner.x + U * corner.y) * radius;               // the quad, facing the camera
vec2 g = (enc(V) * 0.5 + 0.5) * (N - 1.0);
vec2 c = clamp(floor(g), 0.0, N - 2.0), f = g - c;
bool low = f.x + f.y < 1.0;                                             // which triangle of the grid cell
vec2 A = low ? c : c + 1.0, B = c + vec2(1, 0), C = c + vec2(0, 1);
vec3 w = low ? vec3(1.0 - f.x - f.y, f) : vec3(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
// for each frame F in A, B, C: its direction D = dec(F * 2.0 / (N - 1.0) - 1.0) and basis (r, u);
// meet the view ray through p with the frame's plane, and read the frame there:
vec3 q = p - centre; q -= V * dot(q, D) / max(dot(V, D), 0.05);
vec2 local = vec2(dot(q, r), dot(q, u)) / radius;                       // -1..1 across the frame
vec4 rect = frameRects[F];                                              // the frame's crop (centre, half size)
// fragment, per frame: parallax by its depth, twice (dir = (dot(V, r), dot(V, u)) / dot(V, D)):
//   local += dir * (1.0 - 2.0 * depth(local))
vec2 uv = (F + clamp((local - rect.xy) / rect.zw * 0.5 + 0.5, 0.0, 1.0)) * cell;   // atlas, v from the bottom
// weights: s_k = w_k² / sum(w²); colour weights c_k = s_k · a_k · 2^(−(z_k − z_nearest) / 0.04), normalised;
// colour = sum(c_k · rgb_k), alpha = sum(s_k · a_k), clip at 0.5;
// normal = sum over k of c_k · (r_k · n.x + u_k · n.y + D_k · n.z), n.xy = texel.rg · 2 − 1; light it as usual.
```

Cheaper engines may take the nearest frame only (`round(g)`, no blend). For the shadow, draw the same quad from the light (it then faces the light and picks the light's frames). In scenes (`addImpostors`) a tree crossing the impostor distance is drawn both ways for a short band just inside it (5 % of it by default, so no more mesh triangles are drawn than a plain swap would draw), the meshes and the impostor keeping complementary pixels of a 4 × 4 screen-door dither, the step changing only past a little hysteresis, so trees neither pop nor flicker. The studio's impostor material also sways the whole quad with the wind's main bend, sheared by height (`p.xz += bend · (p.y / height)² · height`).

**Where it falls short** (said plainly): between frames the three blended pictures were taken from directions some 20–35° apart, so parts far from the sphere's middle (the trunk's foot, crown tips) shift between them and look soft or doubled while the view turns; the lighting comes from a single averaged normal a texel with no leaf translucency, so a backlit impostor is flatter and darker than the plant; a frame is ~170 texels, so close up the leaves are blocky. It is meant for plants a few dozen pixels tall.

In `@foliage/three/impostor`, `createLodPlant(recipe, { renderer })` is a `THREE.LOD`-like object (full → 0.4 → 0.1 → impostor at `[0, 4h, 10h, 22h]` by the plant's height h, or `distances`) whose levels cross-fade by a short dither instead of popping, and `addImpostors(scene, renderer, { beyond })` turns a scene's far trees and bushes into instanced impostors (one draw call a grown plant); `scenes/forest` uses it.

## Game forms

The game tier's forms export too, trees and bushes only (T-946, T-950). In the studio: Export GLB, *What*: **Detailed** (the default, as before), **Game near**, **Game far**, or **All levels** (detailed, near and far in one file); the *For* list applies as for the detailed file.

- **Game near** is the **leaf form** (the owner's choice, T-950): the detailed plant itself thinned to a triangle budget by core's `growGameLeaf` (`@foliage/core/game`; stochastic pruning after Cook, Halstead, Planck and Ryu 2007): 12,000 triangles for a tree, 8,000 for a bush, 3,500 for a small bush, a hedge, a box or a sheared one (the owner's choices, T-948 and T-951; core's `gameLeafBudget` in `@foliage/core/game`). Its leaves are the detailed plant's own leaf cards, fewer and enlarged, with their own texture coordinates, wind data and shade, so the file writes them as it writes the detailed plant and they wear the detailed leaf atlas and bark.
- **Near as cards** (a tick box under *What*) writes the baked cluster cards in its place: the cheaper form (4,950 triangles on a tree), with its own baked pictures, as T-946 wrote it.
- **Game far** (T-957) is, for a tree, the **leaf form** too (the owner's choice, T-955: "Yes, 2,000"): `growGameLeaf` with core's `gameFarLeafOptions(recipe)` (2,000 triangles for a tree, leaves enlarged up to 4×, cover aimed at 0.93, the generator's wood at the lowest detail that fits), written by the same writer as the near on the same pictures, so an All-levels file for such a tree needs **no bake** and stores each picture once. Which plants take it is core's `gameFarForm(recipe)` (T-956): trees, except rosettes (dragon tree, joshua tree, pandanus, quiver tree) and bare crowns (winter, dead), whose far stays the baked cards; a bush's far is always the cards. **Far as cards** (a tick box) writes the cards for a tree as well. The far leaves are mirrored by default (`farFaces`, default `FAR_LEAF_FACES` = `'mirrored'`; reasons below).

In code. The leaf form is pure and grows in Node; cards need a bake from the browser (`bakeGamePlant`):

```js
import { gameLeafBudget, growGameLeaf } from '@foliage/core/game';
import { exportGame, gamePictures } from '@foliage/export';
const leaf = growGameLeaf(recipe, { budget: gameLeafBudget(recipe) });
const { glb } = await exportGame({ recipe, leaf }, { engine: 'godot' });                // near alone, no browser needed
// all levels, with the far cards from a bake:
const far = { parts: /* the far GamePlant's bark and leaves arrays: core's GameMesh */, pictures: await gamePictures({ size: atlas.size, colour: atlas.texture.mipmaps[0].data, normal: atlas.normal }, barkPicture) };
const all = await exportGame({ recipe, leaf, far, detailed: true });
// a tree's far as the leaf form (T-957), no bake: all levels in Node
import { gameFarLeafOptions } from '@foliage/core/game';
const farLeaf = growGameLeaf(recipe, gameFarLeafOptions(recipe));
const tree = await exportGame({ recipe, leaf, farLeaf, detailed: true });   // far or farLeaf, not both
// near as cards: exportGame({ recipe, near: cardsForm, ... }) in place of `leaf` (not both)
```

`exportGame` takes plain arrays and PNG bytes (no three.js; `packages/export/src/game.ts`). Its options are the detailed file's (`engine`, `wind`, `quantize`, `compress`, `colours`, `textures`, `barkPack`, `leafPack`, `seed`) and `distances`, `leafBark`, `leafFaces`, `farFaces` and `detailedAboveNear` (below). What is in the file:

- **Levels.** The detailed file's layout: root `<id>` (its `extras.foliage` the wind convention, `lods`, and `game: { levels, distances }`), one node a level, `<id>_LOD0`, `_LOD1`, ... most detailed first (all levels: detailed, near, far; near or far alone: one level). Each level node's `extras.foliageGame` is `{ form, from, to }` in metres from the eye: detailed to 15 m, near to 60 m (a bush's to 30 m), far beyond (`GAME_DISTANCES`; `distances` to change them). LOD0 lists the others in `MSFT_lod`, with `MSFT_screencoverage` worked out from those distances and the plant's height at a 60° vertical field of view. The detailed level is `exportPlant`'s full-detail file fitted to its budget, byte for byte its meshes and materials; with a leaf near (T-957, `detailedAboveNear`, default on) it is not fitted below the near's own faces (each leaf once): where the fitted file has fewer triangles than the near draws it is grown again 0.05 finer at a time until it has as many (only *For: Godot* and the other uncompressed presets reach this: oak's detailed level 7,428 → 14,173 triangles, its All-levels file 3.1 MB). The Detailed export alone is unchanged (50 files hash identical) and the 650 / 450 KB limits remain the Detailed export's. **Godot:** `engines/godot/foliage_lods.gd` sets each level's visibility range from `foliageGame` where every level has it (Godot imports node extras as the `extras` metadata; tried in 4.7.2: 15 m and 60 m on an oak), and from screen shares otherwise.
- **The leaf form's level** (`writeLeafLevel` in game.ts) is written as `exportPlant` writes a plant: a node and mesh a part (`_bark`, `_leaves`, `_petals` where there are flowers or fruit), positions int16 over the form's own extent (leaves and petals at 12 bits under a part node that scales them back), normals octahedral, coordinates on the detailed file's grid (bark in 1/256 of a tile with the tile's repeat baked in; leaves in 1/252 of the atlas: they are single leaves, not the detailed file's cluster cards on sixteenths, so the leaf material's `KHR_texture_transform` scale differs), the baked colours in `COLOR_0` (`colour.ts`, the season's turn on a grey atlas as on the detailed file), the wind where the options put it, and a snowy plant's snow as a second primitive in the detailed file's snow material.
- **Materials and pictures.** The leaf form wears the detailed file's own: its bark material (procedural tile or the scanned pack's JPEGs, as the detailed file has them), and a copy of its leaf material, `<id>_leaf_near`, on the same atlas pictures, with `KHR_materials_specular` at 0 (optional): the runtime's near leaf material (`createLeafLiteMaterial`) has no highlight and no reflection of the room. In an All-levels file every picture is stored **once**: the near level points at the detailed level's textures. With `leafBark: 'picture'` (*Near bark as the game picture*) the near bark wears the game tier's small bark picture instead (`<id>_game_near_bark`, roughness 0.92), the one the far level wears, also stored once; the owner has not chosen between the two bark looks (default: detailed).
- **The card levels** (far, and near as cards): positions, normals, texture coordinates, the baked shade in `COLOR_0`, the wind, and `TANGENT` (the card's right, w ±1) on the leaves, which the baked normal picture is read against; the cards are fixed quads, drawn where the studio draws them. Materials as the game card material: bark `<id>_game_<form>_bark`, roughness 0.92, one-sided, the bark picture (128 × 1024, RGB, repeating). Leaves `<id>_game_<form>_leaf`: `doubleSided`, `alphaMode: MASK`, `alphaCutoff: 0.5`; `baseColorTexture` the baked colour atlas (RGBA, sRGB, alpha the cover, level 0 as the runtime draws it); `normalTexture` the baked normal picture; `occlusionTexture` at strength 0.5; `KHR_materials_specular` at 0.5 (optional). The bake's normal picture is RGBA (RGB the card-frame normal, A the detailed occlusion); the file holds the RGB as `normalTexture` and the A as a greyscale PNG of occ^1.5 at strength 0.5, so glTF's darkening of the indirect light, 1 + 0.5 · (occ^1.5 − 1), is the runtime's sky term. Rows are in the bake's order (v from 0), so the pictures look upside down in an image viewer.

**Sizes** (studio export, default options: mirrored leaves; T-946's card near beside it):

| Plant | Near: leaf form (T-952) | Near: cards (T-946) | All levels (T-952) | All levels (T-946) |
|---|---|---|---|---|
| oak | 544 KB, 22,131 triangles | 1,245 KB, 4,950 | 1,362 KB | 2,220 KB |
| norway-spruce | 487 KB, 20,917 | 985 KB, 4,950 | 1,292 KB | 1,911 KB |
| golden-aspen | 370 KB, 20,791 | 1,184 KB, 4,950 | 1,297 KB | 2,150 KB |
| azalea | 255 KB, 12,106 | 1,767 KB, 2,250 | 1,212 KB | 2,760 KB |
| privet-hedge | 179 KB, 6,212 | 1,613 KB, 1,350 | 1,102 KB | 2,571 KB |

The triangles are the mirrored count (each leaf twice); one-sided leaves (*Near leaves lit on both faces* unticked) halve the leaves' share (oak 11,999). The leaf form's pictures are the detailed file's (oak: 249 KB: the bark pack's three JPEGs 184 KB, the leaf atlas 66 KB), against 1,110 KB of baked pictures for the card near. An All-levels file is the detailed file plus the near's geometry plus the far's cards and their pictures (398 to 597 KB of pictures). *Near as cards* gives T-946's files byte for byte (oak checked, T-950). No size limit is set for game files.

**Leaf far sizes** (T-957, studio export, default options, mirrored; T-952's card far for comparison: oak 485 KB alone, All levels 1,362 KB):

| Plant | Far: leaf form | All levels (detailed / near / far triangles) |
|---|---|---|
| oak | 307 KB, 3,532 triangles | 879 KB (15,827 / 22,131 / 3,532) |
| ancient-oak | 352 KB, 3,597 | 910 KB (14,604 / 21,213 / 3,597) |
| weeping-spruce | 268 KB, 3,536 | 962 KB (23,076 / 22,147 / 3,536) |
| copper-beech | 184 KB, 3,547 | 828 KB (20,269 / 21,197 / 3,547) |
| cork-oak | 194 KB, 3,601 | 896 KB (25,481 / 20,814 / 3,601) |
| norway-spruce | 270 KB, 3,564 | 927 KB (23,274 / 20,917 / 3,564) |

Two-sided far leaves: 2,000 triangles and 2 to 3 KB less. The far's pictures are the detailed file's (126 to 294 KB), so an All-levels file is the detailed file plus the two leaf levels' geometry. The studio's far bark wears a 256 px atlas baked from the detailed bark; the file keeps the detailed bark tiles, as the near does.

**The baked bark atlas.** The studio's leaf near now wears a bark picture baked from the detailed bark shader (`bakeBarkAtlas`, T-951). The file keeps the detailed bark tiles (already in an All-levels file once). Writing the baked atlas would need its two pictures (colour with cavity, normal with roughness, up to 1,024 square) and a second set of bark texture coordinates; as PNG, at the sizes the card near's 1,024 pictures came to (colour 407 to 722 KB, normal 353 to 795 KB), about 0.8 to 1.5 MB a tree, against 20 to 184 KB for the tiles. Not written.

**What a plain engine material draws, and what it needs a shader for** (the leaf form, three.js GLTFLoader beside the studio's own leaf near under the same lights, sun in front and behind, T-950 and T-952):

- **The leaves' colours** follow the runtime's near leaf material, not the detailed one (`lite.ts`, T-952): each leaf's own hue and brightness, the crown's cooler, greyer depth tone, the season's turn bough by bough, and the two occlusion terms averaged, baked into `COLOR_0`. Front-lit, the crown's mean colour (8-bit sRGB) is within 5 units of the studio's on oak (32, 62, 9 against 33, 59, 12), spruce, the privet hedge and wisteria, and within 8 to 17 on azalea, apple blossom, magnolia and golden aspen (magnolia's blue the furthest). A vertex colour can only darken the atlas: where a colour is brighter than the atlas allows (a gold leaf over the grey season atlas) the three channels are scaled together, which keeps the hue (clamping each channel had turned golden aspen olive). Over a scanned leaf pack (maple autumn), which is in the scan's own green rather than the grey season atlas, the season's colours are worked over the leaf's own colour; the turned crown comes out red and orange as in the studio, a little darker and redder (mean 65, 19, 4 against 74, 33, 9). Since T-960 the detailed file does the same. The near and leaf far levels' leaves on a pack carry the studio's pack tint too (`exportGame` passes `leafPackTint` to `liteLeafColours`; T-960): ancient oak's near, front-lit, 40, 51, 21 against the studio's 33, 38, 17 (was 70, 82, 38).
- **Back faces.** glTF lights a double-sided material's back face with its normal reversed (glTF 2.0, 3.9.5). The leaves' normals lean out of the crown, so a leaf seen from its back is lit as if it faced into the crown: near black under the sun. The runtime lights both faces by the outward normal. So the near leaves are written **mirrored** by default (the owner's choice, T-952): each leaf twice, once each way round, sharing its vertices, in a one-sided material, which any engine lights as the runtime does, for 1.5 to 1.85 times the triangles and about 13 to 40 KB; the vertices and the pixels drawn are the same, the face turned away being culled. `leafFaces: 'two-sided'` (untick *Near leaves lit on both faces*) writes one double-sided face.
- **Light and shade.** The shaded side of a crown is darker than the studio's: the runtime wraps its sunlight a little round the leaf (Lambert plus 0.35 of a wrapped term) and lets light through, and a plain material does neither.
- **Light through the leaves** (the runtime's translucency, after Habel, Kusternig and Wimmer 2007). Backlit, the studio's crown glows and a plain material's does not (privet hedge, sun behind: 30, 57, 7 in the studio against 5, 14, 2; oak 36, 65, 10 against 14, 35, 4). The near leaf material carries `KHR_materials_diffuse_transmission` (optional, never required) with values from the runtime's term (`liteTransmission` in lite.ts: the factor r / (1 + r), r the runtime's transmitted-to-reflected ratio: about 0.24 at the default leaf thickness; the colour the runtime's transmitted colour). three.js r187's loader ignores it (the files load and draw as without it); Babylon.js and the Khronos glTF Sample Viewer are documented to read it; neither was tried here, nor was the file run through the Khronos validator (not installed).
- **The bark.** The near bark's `COLOR_0` adds the runtime's dark, fissured foot on pale and papery bark (uBarkFoot), which the tile does not paint. The papery tile's lenticels are sparser and paler than the runtime's on birch and aspen trunks (the detailed file too); *Near bark as the game picture* draws them closer.
- **Blossom.** Since T-952 the exporter's leaf atlas has the studio's blossom cells (it had painted them as leaves), in the detailed file and the near level alike: the 23 flowering trees and bushes changed bytes, all within the size budgets.
- **The season in the detailed file.** Since T-960 (owner-approved) the detailed file's `COLOR_0` scales a too-bright season colour's channels together, as the near does.
- **The wind**: data only (the reference shader below).
- three.js makes a MeshPhysicalMaterial of a material with `KHR_materials_specular` (a heavier shader); drop the extension to get a Standard one.
- *For: Godot* fits the detailed level to its size budget uncompressed, which left it with fewer triangles than the leaf near (oak: 7,428 against 11,999 one-sided); in a game file it is now raised above the near (T-957, above). With mirrored leaves the near's count in the file (oak 22,131) is still above the detailed level's (15,827, three.js preset): each leaf is there twice but drawn once, so the drawn count (11,999) is the one to compare.
- **Far leaves mirrored or two-sided** (T-957, round trip at 60, 100 and 200 m and close, front- and backlit, six trees): two-sided far leaves show the same black backs as the near: oak at 60 m front-lit, the crown's mean colour 31, 54, 13 in the studio, 31, 58, 10 mirrored, 23, 42, 8 two-sided; the gap narrows with distance (200 m: 35, 57, 18 / 34, 59, 16 / 29, 49, 15) and is small on the conifers and copper beech. Mirrored costs about 1,550 triangles in the file (oak 3,532 against 2,000), 2 to 3 KB on disk and nothing gzipped; so mirrored is the default.

## Collision shapes

A plant's mesh is far too fine for physics. `colliders(recipe)` gives a few simple shapes in its place, in metres in the plant's own space (root at the origin, y up: the same space as the plant's GLB), and `collidersGLB(set)` writes them as a small separate GLB of plain triangle meshes that any engine can import as collision. Both are pure and deterministic: the same recipe and seed give the same shapes and the same bytes. They are worked out from the grown bark mesh (`grow()` does not hand out its skeleton), at full detail.

```ts
import { colliders, collidersGLB } from '@foliage/export';
const set = colliders(recipe);                       // { id, kind, seed, rule, shapes, maxOutside }: JSON as it is
const glb = collidersGLB(set, { suffix: '-convcolonly' }); // Uint8Array, e.g. oak_colliders.glb
// set.shapes[0] = { type: 'capsule', name: 'oak_collider_0', a: [x, y, z], b: [x, y, z], radiusA, radiusB, radius }
//              or { type: 'hull', name, vertices: [x, y, z, ...], indices: [a, b, c, ...] }
```

**What each kind gets** (`set.rule` says which rule was used):

| Kind | Shapes |
|---|---|
| tree | tapered capsules along the trunk (up to 3 joined segments: a lean, a bend or a swelling each earn a joint), a low foot hull where the flare or roots spread wide, then the trunk's forks and the most important limbs, 8 shapes at most |
| palm | capsules along the trunk or trunks only, not the fronds (and a foot hull where the base spreads) |
| bamboo | capsules along the stoutest culms, 8 at most |
| rock, log | one convex hull per stone or log, at most 32 vertices each and 8 hulls; pieces lying mostly inside another's box (a hollow log's inner wall) join it, and when there are more than 8 the pair whose joined box grows least is joined (Ward 1963, box volume as the cost); stones and logs under 12 cm across get none (gravel and pebbles are ground) |
| bush | over 1 m tall: one convex hull of the woody stems (not the leaves); smaller: none |
| succulent | 0.5 m tall or more: column cacti capsules along the stoutest stems, barrels, pads and rosettes one hull of the body (spines left out); smaller: none |
| fern | 1.5 m tall or more (a tree fern): capsules along the trunk only; smaller: none |
| aquatic | stony coral (`coral-branch`, `coral-brain`): one hull of the coral; kelp: one hull of the holdfast (the bark below 0.2 m, `HOLDFAST_HEIGHT`); weed, sea fans and whips: none (they bend) |
| vine | `trellis`: a capsule on each post (none with no posts); `patch` (a wall): one thin box from the wall's face (z = 0) out to the leaves; curtains, drapes and runners: none |
| grass, flower, fungus, litter | none (an empty list): they are walked through |

**A strongly flared foot** (T-921; redwood, ancient oak, bald cypress): where the trunk's bark between the foot hull's top (0.4 m) and 2 m stands more than 0.3 m (`FLARE_GAP`) outside the trunk's capsule at the 95th percentile, a second tapered capsule runs up the trunk's axis from the ground to where the flare ends (at most 2 m, `FLARE_TOP`), sized to hold 80% (`FLARE_SHARE`) of the flare's vertices there; fin tips may still stand out. Measured over the still bark from 0.4 to 2 m, gap outside the shapes before → after: redwood 95th percentile 0.74 → 0.10 m, max 0.83 → 0.22 m, 97% → 5% of vertices over 10 cm; ancient oak 0.26 → 0.11 m (max 0.40 → 0.21); bald cypress 0.33 → 0.03 m (max 0.40 → 0.10). The price: the capsule stands up to about 0.15 to 0.3 m clear of the bark between the fins (median gap −0.11 to −0.16 m). Trees with a modest flare (the oak) keep exactly their shapes.

**Capsules.** A capsule is tapered: the convex hull of a sphere of `radiusA` round `a` and one of `radiusB` round `b`. `radius` is the larger of the two, for engines whose capsules have one radius (Unity's `CapsuleCollider` and Godot's `CapsuleShape3D` take `height = |b − a| + 2·radius`, centred at the middle of `a`–`b`, turned along `b − a`). Each bark tube (each piece of the bark mesh) is cut into its rings, and the rings' centres are simplified to at most 3 segments by splitting at the ring farthest off the line or off the linear radius (Douglas and Peucker 1973). The ends are carried out to the tube's ends, so a cap stands out past a flat tube end (into the ground at the trunk's foot, past the top of each limb).

**Fit: `'hug'` (the default) or `'contain'`.** Under `'hug'` a segment's two radii are a least-squares line through the **median** distance of each ring's vertices from its centre, so the capsule follows the bark a character walks into. Ridges, buttress fins, flare tips and collars may stand out of it, by design. The flare is left out of the trunk's fit: rings at the foot wider than 1.2 times the trunk at its reference height (a tenth of the trunk's height, or 1.3 m if that is more) are not used, and the trunk's capsule is carried down to the ground at the radius above them. Where the flare or the surface roots reach more than `FOOT_REACH` (1.5) trunk radii from the trunk's axis below `FOOT_HEIGHT` (0.4 m), one **foot hull** of those vertices is added. It rises at most 0.4 m above the ground, something to step onto rather than a wall, and its bottom follows any roots below the ground. Under `'contain'` each segment's radii are the least that hold every vertex of the tube (collars of the trunk's forks too). That is far fatter at a flared foot (the redwood's capsule is 3.62 m in radius at the ground against the trunk's 1.7 m), and it has no foot hull.

**Which tubes get the shapes.** The 8 shapes are spent by importance:
- The standing trunks come first: pieces of wind phase 0 from the ground to over 1.5 m, at least half the girth of the stoutest. Bamboo's culms count as trunks.
- Then the foot hull.
- Then the trunk's forks (phase 0, clear of the ground).
- Then limbs by girth. Each is weighed down the higher it starts (full weight up to 2.5 m, about a character's reach, a third by 8 m) and by its length up to 1 m.

Forks and limbs under `minRadius` (4 cm) or a fifth of the stoutest radius get none, and so does a capsule wholly inside another. Limbs' collars are left out of their own fit, so a fork no longer swells at the crotch. The acacia's forks are 2–4 cm leaders, under `minRadius`, so they get no shapes at the default.

**Hulls.** Quickhull (Barber, Dobkin and Huhdanpaa 1996) on the piece's vertices, then the hull of its 32 farthest-first vertices, then each vertex pushed out along its mean face normal by the least share that leaves no vertex more than the tolerance outside: **1% of the piece's largest side, at least 2 mm** (`set.maxOutside` reports the worst). The vertices are then rounded to 0.1 mm and the hull of the rounded points is taken again. Rounding alone moved vertices off the planes of the long thin faces they share, which bent a log's hull inward by up to 1.6 mm; with the hull taken again it is convex to 0.1 mm (the test's tolerance). The hulls come out at 0.97–1.09 times the exact hull's volume on the boulder, fallen log, cairn and log pile. A hull may come out a little smaller than the exact one, since vertices are allowed just outside it.

Options: `seed`, `geometry` (an already grown plant, to save growing it again), `fit` (`'hug'`), `maxShapes` (8), `maxSegments` (3), `maxHullVertices` (32), `minRadius` (0.04 m), `minShare` (0.2), `minPiece` (0.12 m).

**The GLB.** One scene; a root node `<id>_colliders` (its `extras.foliage` gives the rule and the count) with one child node per shape, `<id>_collider_<n>`, each with its own mesh of the same name: one primitive of `POSITION` and indices only, no normals, no material, no extensions. Capsules are tessellated coarsely (12 sides, 3 rings a cap, 144 triangles) with every vertex the same distance outside the true surface, so the mesh holds the capsule; hulls are written as they are. Each node's `extras.collider` holds the shape's own figures (a capsule's `a`, `b` and radii), for engines that would rather make a true capsule. `collidersGLB(set, { suffix, prefix })` adds text to every node and mesh name: Godot's importer turns nodes named with `-convcolonly` into convex collision shapes (`-colonly` into concave trimesh ones), and Unreal's FBX importer takes meshes named `UCX_<name>` as convex collision (whether its glTF importer does the same is not known here). The oak's file is about 20 KB, a boulder's under 2 KB. **Godot 4.7.2 was tried** (T-920): with `-convcolonly` each node becomes a StaticBody3D with a CollisionShape3D holding a ConvexPolygonShape3D, capsules and hulls alike, and nothing is drawn. Blender 5.1.2 imports them as plain meshes. Unity and Unreal were not tried.

How close the default `'hug'` fit comes. The gap is signed (positive outside) and taken over the standing trunk's bark above 0.4 m, collars left out. The aim was a mean absolute gap under 8 cm or a tenth of the trunk's radius, whichever is larger:

| Plant | Trunk radius (recipe) | Capsule radius at the foot | Mean gap | Mean absolute gap | 95th percentile | Bark > 10 cm outside (whole trunk) |
|---|---|---|---|---|---|---|
| redwood | 1.7 m | 1.93 m | +0.12 m | 0.158 m (above 2.5 m: 0.055) | +0.63 m | 29% |
| baobab | 1.75 | 1.83 | +0.01 | 0.044 | +0.12 | 9% |
| oak | 0.62 | 0.68 | +0.01 | 0.045 | +0.12 | 7% |
| acacia | 0.25 | 0.22 | +0.01 | 0.016 | +0.04 | 0% |
| coconut-palm | 0.15 | 0.15 | +0.00 | 0.020 | +0.05 | 0% |
| ancient-oak | 1.2 | 1.56 | +0.02 | 0.091 (above 2.5 m: 0.053) | +0.21 | 22% |
| bald-cypress | 0.75 | 0.77 | +0.04 | 0.055 | +0.26 | 14% |

All seven meet the aim, the redwood only just (0.158 against 0.17). Its flare reaches 2 m up, well above the foot hull's 0.4 m, so between 0.4 m and 2 m the flare stands up to about 1 m out of the trunk's capsule. That is what the 95th percentile and the 29% show. The ancient oak and the bald cypress have the same fault, smaller.

Shapes for some plants (full detail, default options): oak 7 capsules and a foot hull (trunk radii 0.68 to 0.02 m), baobab 5 capsules, redwood 3 capsules and a foot hull, boulder 1 hull of 32 vertices (18 mm the worst outside), fallen log 2 hulls (32 and 25 vertices, 20 mm), saguaro 8 capsules (the column and its arms; the ribs stand out of the median radius), privet hedge 1 hull of 32 vertices, bamboo 8 culms (2–3 cm in radius). Working them out takes a few milliseconds after the grow.

## The colours in COLOR_0

`COLOR_0` (VEC3, normalised unsigned bytes, **linear** RGB as glTF says) is the colour the studio's shaders paint, worked out once per vertex in `packages/export/src/colour.ts` from the same tint codes and recipe colours (`solid.ts`, `skin.ts`, `glsl/grass.ts`, `glsl/leaf.ts` in `@foliage/three`), with the generator's ambient **occlusion multiplied in** (as `0.45 + 0.55 × occlusion`, the studio's dimming of direct light), so crowns, crevices and the undersides of caps keep their depth. glTF viewers and engines multiply the base colour (and its texture) by `COLOR_0` by default, which is what is wanted:

- on bark it is the occlusion alone (grey) over the bark picture; on leaf cards each leaf's own tint (hue and brightness by its random, as `surface.leafVariation`) and one occlusion a leaf over the atlas;
- on stone, wood, mushrooms, skin, petals and blades it is the whole colour: every tint code resolves to a real colour (per-stone tones by `tintVary`, strata, lichen and moss patches; heartwood, sapwood, the bark's rim, rotted and weathered wood; cap, crown, spots, ageing, scales and warts, stem, gills; spines and felt; petal and centre colours and a mixed clump's other colours; straw and seed heads; autumn turn, browning and spring freshness).

Only what a vertex can hold survives: pattern finer than the mesh is gone (see *What the file cannot carry*). The moss shell over logs and stumps is cut per pixel in the studio; the file keeps only its triangles inside a moss patch, so it is a little coarser at the patch edges. 8 bits a channel, levelled per leaf so a card's colour repeats: on a broadleaf at full detail `COLOR_0` costs about 30 KB (bark 18, leaves 12).

Plants near the size budget absorb the bytes by the "drop detail until it fits" rule (see *Size*).

## The wind data in _WIND

`_WIND` (a custom attribute, as glTF names them with a leading underscore) is four numbers per vertex, 0..1, stored as normalised unsigned bytes, the same `wind` attribute the generator writes (`packages/core/src/geometry.ts`). `extras.foliage.windAttribute` on the root node says where it is (`_WIND`, or `COLOR_0` in the old layout):

| Channel | Meaning |
|---|---|
| R = wind.x | Height along the whole plant, 0 at the ground, 1 at the top. Drives the main bend, used squared so the base stays put. |
| G = wind.y | Branch bend weight, 0 where a branch leaves its parent, 1 at its tip. 0 on the trunk. |
| B = wind.z | Branch phase, random per branch, so branches do not sway in step. 0 on the trunk. |
| A = wind.w | Leaf flutter weight, 0 on bark, rising to 1 at a leaf's outer edge. |

Read it as **linear data**. Most importers keep custom attributes under their own name (three.js: `geometry.attributes._wind`, lower-cased; Babylon.js and Unity glTFast: as extra vertex data or a UV set, check your version; Blender: a generic attribute `_WIND`). If your engine drops custom attributes, export with `--wind-in-color` (`wind: 'COLOR_0'`) and read the wind from the vertex colour instead; the baked colours are then left out, and the base colour must not be multiplied by it.

Two custom attributes, written only when asked for (`extraAttributes: true` / `--extras`):

- `_OCCLUSION`: ambient occlusion 0..1, 1 fully open (as in glTF). Multiply it into ambient light.
- `_TINT`: leaves and blades: one random 0..1 per leaf, for colour variation; petals: 0 on a petal, 1 on the flower's centre.

### Reference vertex shader

After Sousa, "Vegetation Procedural Animation and Shading in Crysis" (GPU Gems 3, ch. 16, 2007), simplified from `packages/three/src/glsl/wind.ts`. `position` is in the plant's own space (metres, root at the origin, after dequantisation; apply it before the model matrix). Your engine supplies the uniforms.

```glsl
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;        // _WIND: the wind data (linear); named color here for brevity
uniform float uTime;         // seconds
uniform float uWind;         // 0 calm .. 1 a gale
uniform vec2  uWindDir;      // wind direction across the ground (x, z), unit length
uniform float uHeight;       // the plant's height in metres

vec4 smoothTri(vec4 x) { vec4 t = abs(fract(x + 0.5) * 2.0 - 1.0); return t * t * (3.0 - 2.0 * t) * 2.0 - 1.0; }

vec3 windOffset(vec3 p) {
  float branchPhase = color.b * 17.0;
  float vertexPhase = dot(p, vec3(branchPhase + 3.1)) * 0.6;
  vec4 w = smoothTri(uTime * vec4(5.13, 2.06, 0.6, 0.31) + vec4(vertexPhase, vertexPhase * 0.7, branchPhase, branchPhase * 1.3));
  vec3 dir = vec3(uWindDir.x, 0.0, uWindDir.y);
  // branches bob, more toward their tips; leaves flutter along their normal, more at their edge
  p += (vec3(0.0, 1.0, 0.0) * (w.z + w.w) + dir * 0.8) * color.g * uWind * uHeight * 0.006;
  p += normal * color.a * uWind * (w.x + w.y) * uHeight * 0.004;
  // main bend by height squared, keeping each point's distance from the root
  float len = length(p);
  p.xz += dir.xz * uWind * 0.08 * color.r * color.r * uHeight;
  return normalize(p + vec3(0.0, 1e-5, 0.0)) * len;
}
// gl_Position = projection * modelView * vec4(windOffset(position), 1.0);
```

Add slow gusts by varying `uWind` over time on the CPU; that is what the studio does.

## Shipped meshes

A recipe whose `structure.mesh` names a shipped model (`assets/mesh/<pack>/<id>.glb`, made in Blender by `scripts/blender/driftwood.py`) is exported as that file, byte for byte: the CLI (`--mesh-dir` to point elsewhere), the bulk export (listed once in `manifest.json`, whatever `--seeds`, `--ages` and `--seasons` asked for, with a `note` saying so; its height, footprint and triangles there are measured from the file itself) and the studio's Export GLB. The files are not quantised (T-930): positions and normals are 32-bit floats and uvs normalised 16-bit integers, which plain glTF 2.0 allows, so no `KHR_mesh_quantization` and the same file for every engine (`--no-quantize` and `--engine godot` leave it as it is). The maps are WebP and `EXT_texture_webp` is **required, with no fallback picture**: a loader that cannot read WebP cannot load the file (a 32-pixel JPEG fallback was tried and Blender drew the fallback instead of the maps). Imported as made in Godot 4.7.2 and Blender 5.1.2. Each file is three nodes `<id>_LOD0`, `_LOD1`, `_LOD2` (about 6,000, 2,200 and 600 triangles; the pile 5,600, 2,100 and 600; show one at a time), one material with base colour, normal and occlusion maps (metallic 0, roughness 1), no Draco or meshopt; 256 to 291 KiB each (262 to 298 kB); y up, metres, origin on the ground. `--colliders` fits its convex hulls to the finest level. `--separate`, `--lods` and the texture options do not apply to it.

Since T-930 the shipped files themselves use no KHR_mesh_quantization (float positions and normals, normalised uint16 uvs; about 6,100, 2,250 and 600 triangles, 260-295 KB) and require only EXT_texture_webp, so `plainShipped` hands them over unchanged; all seven were imported headless in Godot 4.7.2 and Blender 5.1.2. The paragraph above describes the first, quantised files.

## Engine notes

Ready-made wind shaders for Godot 4, Unity (URP) and Unreal are in `engines/` (see `engines/README.md`). They are written from the reference shader above and have **not been compiled or run** in those engines by the authors; the Unity and Unreal files read the wind from `COLOR_0` (export with `--engine unity` / `--engine unreal`); the Godot file reads `COLOR` or, with `#define WIND_IN_CUSTOM0`, `CUSTOM0` (`--engine godot`), and was compiled and drawn in Godot 4.7.2.

- **three.js**: `new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)` (`three/addons/libs/meshopt_decoder.module.js`). The loader turns `COLOR_0` into a `color` attribute and sets `material.vertexColors = true`, which shows the baked colours. The wind is `geometry.attributes._wind`: read it in your own `onBeforeCompile` (or use `@foliage/three` and grow the recipe in the page instead: a 2 KB recipe beats any GLB). Alpha test and double-siding come from the file. The plant's levels are `scene.getObjectByName('<id>_LOD0')` and so on; put them in a `THREE.LOD`.
- **Blender**: export with `--no-compress`. The importer creates a colour attribute `Col` (or `Color`) from `COLOR_0` and, in recent versions, multiplies it into the material; if not, wire a Color Attribute node into Base Color (times the image where there is one). `_WIND` arrives as a generic attribute, read with an Attribute node. Blend mode Alpha Clip and Backface Culling off are set from the file.
- **Godot 4**: export with `--engine godot` (Godot 4.7.2 refuses files that require meshopt or quantisation, tried). It drops unknown custom attributes (`_WIND`, `_OCCLUSION`, `_TINT`), so the preset puts the wind in `TEXCOORD_2`/`_3`, which arrive in `CUSTOM0` exactly (tried, T-921: the means match the file to 1e-6), and the baked colours stay in `COLOR` (means within 0.002 of the file); `engines/godot/foliage_wind.gdshader` with `#define WIND_IN_CUSTOM0` reads both. Without that shader, turn on "Vertex Color > Use as Albedo" on the imported materials to show the baked colours. Levels of detail: `engines/godot/foliage_lods.gd` as the file's import script sets visibility ranges (Godot reads no glTF LOD convention; tried). Alpha scissor at 0.5 and `cull_disabled` come from the file. **Size**: plain floats are large; a full-detail oak (53,722 triangles) is 6.4 MB, 3.2 MB gzipped (1.3 MB by default). `--no-textures` saves little (5.1 MB: the geometry is most of it); a lower detail saves most: `--lods 0.4` alone is 9,618 triangles and 1.2 MB; `--lods 1,0.4,0.1` (three levels in one file) is 7.5 MB.
- **Unity** (glTFast): add meshopt decompression or export with `--no-compress`. The vertex colour channel holds the baked colour; multiply it into albedo (Shader Graph *Vertex Color* node). For wind in a Shader Graph without custom attributes, export with `--wind-in-color`; alpha clipping at 0.5, render face *Both*. LOD groups: the `_LOD0.._LOD2` nodes.
- **Unreal**: export with `--no-compress` (and `--no-quantize` if your importer rejects quantised meshes). In the material, *Vertex Color* is the baked colour: multiply it into Base Color. For wind, export with `--wind-in-color` and feed *Vertex Color* to World Position Offset instead. Blend mode Masked (opacity mask from the texture's alpha, clip 0.5), Two Sided on.

- **Alpha-tested leaves far away** (T-960). The leaf atlas travels as one PNG level; the viewer builds its own mipmaps by averaging, so a leaf's alpha falls below the 0.5 cutoff at the edges sooner with each level and a crown thins at distance (at 200 m cork oak covered 407 pixels in three.js against the studio's 685, measured in T-957). The studio keeps each atlas cell's coverage the same at every level (Castaño, "Computing Alpha Mipmaps", 2010). glTF cannot carry such a chain in a PNG, so do it on import: Unity's texture importer *Mip Maps Preserve Coverage* with *Alpha Cutoff Value* 0.5; elsewhere scale each mip level's alpha so the share of texels at or above 0.5 matches level 0 (a few lines at import), or use alpha to coverage with MSAA (three.js `material.alphaToCoverage = true`). The file is unchanged for this.

## What the file cannot carry

Said plainly, what you see in the studio and will not see from the GLB alone:

- **Motion**: wind sway, gusts, leaf flutter, the pointer's push and brush. The data is in `_WIND`; the motion needs a vertex shader (above).
- **Glow** (T-921): a glowing mushroom's glowing triangles (by `glowOn`) are a second primitive with a material that emits `glowColour` (`emissiveFactor`, and `KHR_materials_emissive_strength` when its strength, 1.36 × `glow`, is above 1): uniform over those triangles, where the studio varies it with noise and occlusion. It is emitted colour, not a light. Tried: Blender 5.1.2 and Godot 4.7.2 show emission on those faces only. Under thick snow the studio dims a glow; the file keeps it at full strength.
- **Snow** (`snow` above 0) is carried, but not blended: rock, log ends, fungus, succulent and bamboo carry it in their baked colours; on bark, leaves, blades and petals each snowy triangle goes in a second primitive of its part's mesh, over the same vertex accessors, drawn with a snow material (`<id>_snow_bark`: white, matt, untextured, the bark's normal map kept; `<id>_snow_leaf`: a whitened copy of the leaf atlas, alpha kept, cut at the leaf's alphaCutoff, two-sided; `<id>_snow_blade` / `_snow_petals`: white, two-sided). A triangle is snow or not: the studio's cover test is worked out at each triangle and the most covered are taken (ties, under a laden fall, by how sky-facing) until their area is a set share of the studio's mean cover, leaf cards whole (`packages/export/src/snow.ts`). The shares were calibrated against the studio's pictures (T-936), since a whole card is white where the studio whitens only part of what it shows: leaf cards 0.11, blades and petals 0.6, bark 0.45. Measured as the share of the plant's pixels that are snow from the museum's side, studio against export: spruce 0.23 / 0.21, oak 0.09 / 0.09, grass tuft 0.15 / 0.14, but pine 0.34 / 0.19 and juniper 0.27 / 0.10: one share cannot match both the sparse spruce and the dense pine and juniper, and it was set so no plant comes out snowier than its picture. Every level of detail carries its own. Without textures, bark snow only. Cost: one more primitive (draw call) per snowy part, so a snowy tree is 4 instead of 2; no vertex data; the split index lists (about 5–10 KB gzipped on a tree) and the whitened atlas (an 8-bit palette PNG at half the atlas size, about 6–14 KB). Where that would take a file over the size budget, the atlas is shrunk to a quarter, then the detail is lowered as for any plant: fitted (`exportPlant` without `lods`), snowy-spruce comes out at detail 0.85 (0.9 without snow), snowy-pine at 0.65 (0.65), snowy-oak at 0.9 (1). `lods[].snowTriangles` in the root's extras and the bulk manifest says how many of a level's triangles are snow. The cover test is the studio's as of T-934 (`snow.ts` reads the same numbers, and `test/t936-snow-rule.test.ts` checks them against the studio's GLSL): above 0.6 a laden fall, its threshold lowered further and its edge less broken, so a heavy fall whitens the tops of boughs and limbs solidly; on a deciduous crown in winter (`season` above 0.8, foliage not evergreen) the leaves take 0.12 of the snow, the limbs carrying it; on bark a windward dusting under a deep fall. The snow material's colour is the solid cover's (about 0.83, 0.87, 0.94 linear); the baked snow on stone and wood thins to a darker, bluer edge as the studio's does.
- **Light through leaves and petals** (translucency, the glow of backlit edges, the sheen of grass and petals), the velvet rim of hairy leaves, far leaves turning into solid blobs: these are lighting in the studio's shaders. Leaves are plain alpha-masked cards.
- **Per-pixel pattern** finer than the mesh: end-grain growth rings, rays and drying checks; wood fibres, knots and cracks; the cubical cracking of rotted wood; stone grit, pits and the fine strata lines; mushroom gill lines, fibres and the smaller cap spots; cactus stomata, bamboo striations; leaf speckle and dry tips. The vertex colours keep the broad tones only, so stone and wood look smoother and flatter than in the studio.
- **Bark relief**: the studio parallax-marches the bark's height with shadow in the furrows; the file has the bark picture and a normal map only.
- **Scanned stone packs** are read by triplanar projection in the studio; the file has their tone (the rock colour) in `COLOR_0`, not the scan.
- **Relief from height** on stone, wood, mushrooms and skin (bumps worked out per pixel), and the moss shell's soft edges (cut per triangle in the file).
