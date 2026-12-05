# Foliage

Plants for the web, grown in the browser from a recipe of a few hundred bytes: trees, bushes, grass, ferns, flowers, palms, bamboo, succulents, rocks, logs, mushrooms and leaf litter, with wind that runs on the graphics card and a pointer that lights, pushes and brushes them. Use one as a `<foliage-plant>` tag, in your own three.js scene, or as a GLB file.

**[Live demo: the studio in your browser](https://nikolai-paquin.github.io/WebGPU-Foliage-Generator/)**

This is the **WebGPU version**. The demo draws through WebGPU where your browser has it and through WebGL where it has not; the WebGL | WebGPU link in the studio's top bar switches between them. Also live: [a forest to walk through](https://nikolai-paquin.github.io/WebGPU-Foliage-Generator/world.html?demo&gpu), [grounds](https://nikolai-paquin.github.io/WebGPU-Foliage-Generator/ground.html?gpu) and the experimental [cluster forest](https://nikolai-paquin.github.io/WebGPU-Foliage-Generator/forest.html) (real-triangle leaves, WebGPU only). What differs from WebGL is in [docs/WEBGPU.md](docs/WEBGPU.md). The WebGL original stays in its own repository: [WebGL-Foliage-Generator](https://github.com/nikolai-paquin/WebGL-Foliage-Generator).

![The plants in the studio](docs/sheet.png)

> **Status: early, pre-release, not on npm.** The generators and the studio work; the API and the recipe format may still change. Clone it to try it.

## Quick start

```bash
git clone https://github.com/nikolai-paquin/WebGPU-Foliage-Generator.git && cd WebGPU-Foliage-Generator
npm install
npm run dev        # the studio: http://localhost:5284 (press F for the museum view, ? for shortcuts)
npm run build
npm run examples   # a plain page, a bare three.js scene and a React Three Fiber page: http://localhost:5285
```

In a page:

```html
<script type="module">import '@foliage/element/define'</script>
<foliage-plant recipe='{"kind":"tree","seed":7}' wind="0.4" light="backlit"></foliage-plant>
```

In three.js:

```ts
import { grow, normalise } from '@foliage/core';
import { createPlant } from '@foliage/three';

const recipe = normalise({ kind: 'tree', seed: 7 });
const plant = createPlant(grow(recipe), recipe);
scene.add(plant);
// each frame:
plant.update(seconds, 0.4); // wind clock, wind strength 0..1
```

A palm, a rock, a mushroom or any other add-on kind needs one more import:

```ts
import '@foliage/three/extras'; // the add-on kinds, epiphytes and ponds

const palm = normalise({ kind: 'palm', seed: 2 });
scene.add(createPlant(grow(palm), palm));
```

Trees, bushes, grass, ferns and flowers are in the base runtime. Rocks, logs, mushrooms, leaf litter, palms, bamboo, succulents, vines (climbers on a support of their own), epiphytes (moss, climbers) and ponds are an add-on, so a page that shows a tree does not download them: `import '@foliage/three/extras'` once (it brings `@foliage/core/extras` with it; in Node, or with the generator alone, `import '@foliage/core/extras'`). Without it, `grow()` of such a recipe throws an Error naming the import to add. The element and the React components load the add-on themselves, as their own chunk, the first time a recipe needs it.

**Game engines.** `npm run foliage -- export plants/tree/oak/recipe.json -o out/ --engine godot` writes a GLB with levels of detail. The `godot` and `blender` presets were tried in Godot 4.7.2 and Blender 5.1.2; the `unity` and `unreal` presets are experimental (written from those engines' documentation, not yet imported into either). See [docs/EXPORT.md](docs/EXPORT.md).

[docs/USAGE.md](docs/USAGE.md) covers all three ways (the element, the adapter, exported GLB, React Three Fiber), the recipe in ten lines, performance and accessibility.

**WebGPU.** The three.js adapter can also draw through three.js's `WebGPURenderer` (`@foliage/three/gpu`); the element and React Three Fiber still draw through WebGL only. An experimental cluster forest (`forest.html`) is WebGPU only. See [docs/WEBGPU.md](docs/WEBGPU.md) for what differs, as measured.

## The plants

| Kind | Plants | Examples |
|---|---|---|
| Trees | 146 | birch, oak, conifer, willow, baobab, redwood |
| Bushes | 68 | boxwood, hazel, lavender, hydrangea |
| Grass | 33 | lawn, meadow, tall fescue, reeds |
| Ferns | 19 | lady fern, sword fern, bracken |
| Flowers | 98 | tulip, daisy, sunflower, foxglove |
| Palms and bamboo | 18 and 6 | coconut palm, golden bamboo |
| Succulents | 27 | agave, saguaro, echeveria |
| Underwater plants and coral | 9 | giant kelp, bladderwrack, brain coral, sea fan |
| Vines and climbers | 13 | ivy curtain, ivy on a wall, liana drape, pumpkin, grape vine |
| Rocks, logs, mushrooms, leaf litter and ground mats | 34, 30, 28 and 37 | boulder, hollow log, toadstool, oak litter |

566 plants in all. The add-on kinds (everything from palms down) need `@foliage/three/extras`, see above. Each is one `plants/<kind>/<id>/recipe.json`, under 2 KB. Adding a folder adds a plant to the studio: see [CONTRIBUTING.md](CONTRIBUTING.md). The format is in [docs/RECIPE.md](docs/RECIPE.md).

## Scenes

A scene is a small JSON (`scenes/<id>/scene.json`, under 2 KB) that stands several plants together on a disc: how many of each, how big, where (a ring, an arc, clumps, or a fixed spot), and at what detail. Open one in the studio with `?plant=<scene id>`. There are 20, among them `forest`, `meadow`, `woodland-edge`, `boreal`, `savanna`, `wetland`, `desert`, `tropical`, `pond`, `orchard`, `winter` and the two underwater ones, `kelp-forest` and `reef` (a scene's `medium` puts it under water: a tint, fog, light ripples on the floor and a slow surge in place of wind). A scene's `season` (0..1) sets the time of year for every plant in it (autumn-wood and winter use it). The gate holds each scene to 30 draw calls and 300,000 triangles.

## Budgets

`npm run gate` enforces these; a change that breaks one does not land.

| What | Budget |
|---|---|
| A recipe | 2 KB |
| The base runtime, gzipped (`core` + `three`, without three.js; the line also counts the game-tier entries) | 500 KB |
| The add-on bundle, gzipped (`core/extras` + `three/extras`) | 140 KB |
| Bundles, gzipped, each: the element, the React wrapper | 120 KB |
| A tree | 70,000 triangles, 3 draw calls |
| Other kinds | 6,000 (fungus) to 70,000 (palm) triangles, 3 draw calls; see `scripts/gate.mjs` |
| A plant as GLB, full detail with textures | 650 KB on disk, 450 KB gzipped |
| A plant as GLB, lowest level of detail, no textures | 60 KB |

How long a plant takes to grow is printed by the gate (`grow time`) but has no budget yet.

Library guarantees: the same recipe and seed give byte-identical geometry; reduced motion is honoured; drawing pauses off screen; pixel ratio is capped at 2; without WebGL it returns `null` or shows your fallback instead of throwing; it makes no network calls of its own.

## The gate

`npm run gate` runs everything. Useful flags: `--no-shots` skips the browser checks; `--only id,id` limits screenshots and exports to those plants or scenes; `--changed` does the same for what git says changed (a touch under `packages/`, `apps/`, `scripts/` or `assets/` selects everything); `--jobs N` sets how many browser pages draw at once (default 4); `--update` accepts the present screenshots as baselines, only when the look was meant to change.

`node scripts/review-sheets.mjs` draws fixed views of every plant beside its reference photograph (not in git: run `npm run references` once to fetch them, see [reference/README.md](reference/README.md)), for judging by eye (`--references`, `--only`, `--kind`, `--out`, `--sheets`, `--jobs`, `--rows`, `--tile`, `--port`, `--url`, `--help`; see [docs/LOOP.md](docs/LOOP.md)).

## How it was built

Largely by AI agents, working in a loop from a written plan, with a human owner deciding what looks right. What keeps that honest is the gate (`scripts/gate.mjs`): types, unit tests, the build, the size budgets, every plant grown twice to check it is deterministic and within its triangle budget, every plant exported, screenshots of every plant compared with a baseline, a phone layout check, and a check that nothing is fetched from outside. No code is copied: each method is implemented from a published paper and cited where it is used, among them Weber and Penn, "Creation and Rendering of Realistic Trees" (1995); Prusinkiewicz and Lindenmayer, "The Algorithmic Beauty of Plants" (1990); Jahrmann and Wimmer, "Responsive Real-Time Grass Rendering for General 3D Scenes" (2017); and Sousa, "Vegetation Procedural Animation and Shading in Crysis" (2007). Textures for leaves are painted in code, and bark is too unless a page opts into the optional scanned bark packs (see Credits).

## Layout

- `packages/core`: the generator. A recipe in, typed-array geometry out. No three.js, no DOM; runs in Node.
- `packages/three`: the three.js adapter: plant meshes, wind, leaf and bark materials, the museum stage.
- `packages/element`: the `<foliage-plant>` web component.
- `packages/r3f`: React Three Fiber components (`<Plant>`, `<Scatter>`, `usePlant`).
- `packages/export`: GLB writer and levels of detail, and the `foliage` command.
- `apps/studio`: the museum and editor.
- `examples/`: a plain page, a bare three.js scene and a React Three Fiber page.

## Credits

Optional scanned bark packs (see [Bark packs](docs/USAGE.md#bark-packs)), CC0 1.0 from [Poly Haven](https://polyhaven.com):

- Bark Brown 02, by Rob Tuytel (`furrowed`)
- Pine Bark, by Dimitrios Savva (`plated`)
- Bark Willow 02, by Charlotte Baglioni (`stringy`)
- Chinese Hackberry Bark, by Charlotte Baglioni (`smooth`)

## Licence

MIT for code, CC0 for recipes and pictures (see `PROVENANCE.json`).
