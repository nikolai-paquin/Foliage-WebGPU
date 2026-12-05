# Drawing Foliage through WebGPU

Foliage draws through three.js's `WebGLRenderer` by default. It can also draw through three.js's `WebGPURenderer`
(three.js 0.187): every Foliage shader has a second version written as a TSL node material, in
`packages/three/src/tsl/`, built into its own entry, `@foliage/three/gpu`. A page that never imports that entry never
loads `three/webgpu`, and draws exactly as before.

This page says how to use it, what each studio page does with `&gpu`, what is not ported or differs, and the traps
found while porting. Figures below are what was measured on one Mac (Apple graphics, Metal) with
`scripts/gpu-compare.mjs`, which draws the same studio address through both renderers and gives the mean difference
per colour channel, out of 255. They are measurements, not a judgement of the look.

## 1. Drawing through WebGPU

### The stage

```ts
import { createStageGPU } from '@foliage/three/gpu';

const stage = await createStageGPU(container, options); // the same options as createStage
if (!stage) {
  // no WebGPU here (no navigator.gpu, no adapter, or three.js fell back to its WebGL 2 backend): fall back yourself,
  // e.g. createStage(container, options) from @foliage/three
}
```

`createStageGPU` is asynchronous (the adapter and device are asked for) and resolves to `null`, never a throw, where
WebGPU is missing. It never falls back to WebGL by itself. `webgpuAvailable()` answers the question alone.

### Your own renderer

```ts
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { ownOutput, registerGPU, adoptPlain } from '@foliage/three/gpu';

const renderer = new WebGPURenderer({ antialias: true });
await renderer.init();
if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { /* three fell back to WebGL 2: not WebGPU */ }
ownOutput(renderer, THREE.ACESFilmicToneMapping); // the tone mapping your WebGL page would use (NoToneMapping for none)
registerGPU();                                     // before any Foliage material is made
// ... createPlant, createScene, createForest and so on, exactly as on WebGL, handed this renderer ...
adoptPlain(renderer, scene); // optional: any classic material still in the scene swapped for a plain node stand-in
```

The order matters:

- `ownOutput` before any material is made. Do **not** set `renderer.toneMapping` afterwards: the materials tone-map
  their own output, and the picture would be tone-mapped twice.
- `registerGPU()` before any Foliage material is made. It fills a table (`gpuHooks` in `packages/three/src/gpu-hooks.ts`)
  that each classic factory asks first; a material made before it is the classic one. Calling it twice does nothing.
- A plain `THREE.Color` as `scene.background` or clear colour reaches the canvas unconverted. Give it in sRGB numbers
  (`color.clone().convertLinearToSRGB()`).
- The forest page also calls `registerWorldGPU()`; `registerGPU()` calls it, and `registerGameGPU()` and
  `registerGroundGPU()`, already, so a page needs only `registerGPU()`.

The functions take the renderer typed as `THREE.WebGLRenderer`; pass the `WebGPURenderer` cast to it. They look at
`renderer.isWebGPURenderer` where the two differ.

### The output rule

Left to itself, `WebGPURenderer` draws the frame in linear light and tone-maps and converts it to sRGB once, after the
whole frame. The WebGL renderer does both inside each material. The two differ wherever anything see-through is
drawn (blending happens in a different light), and a canvas that the page shows through gets converted after being
multiplied by its alpha. On the first oak this showed as a black shadow disc making the floor *brighter*.

So the port keeps WebGL's order: `ownOutput` leaves the renderer linear with no tone mapping, and every Foliage node
material writes its own tone-mapped sRGB colour through `withOutput(material)` (`tsl/output.ts`). `withOutput` also
mixes the scene's `fog` in after tone mapping and conversion, as WebGL does (a scene with its own `fogNode` keeps
three.js's order), and does not multiply colour by alpha a second time.

- **Your own node materials** in a scene drawn this way: wrap them with `withOutput(material)` too, or they will be
  drawn linear and untone-mapped next to Foliage's.
- **Drawing into a render target** (a bake, a picture you read back): set `screenOutput.value = 0` round the draw and
  back to `1` after. Bakes are kept linear, as three.js's WebGL renderer keeps them.

```ts
import { screenOutput } from '@foliage/three/gpu';
screenOutput.value = 0;
renderer.setRenderTarget(target); renderer.render(scene, camera); renderer.setRenderTarget(null);
screenOutput.value = 1;
const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, w, h);
```

## 2. Bakes are asynchronous under WebGPU

`readRenderTargetPixels` is synchronous on WebGL only. Under WebGPU a picture is read back with
`await renderer.readRenderTargetPixelsAsync(...)`. Functions that must stay synchronous for WebGL callers have an
**async twin**, which a WebGPU page awaits:

| WebGL (synchronous) | Async twin (WebGPU; also works on WebGL) | Entry |
|---|---|---|
| `bakeImpostor` | `bakeImpostorAsync` | `@foliage/three/impostor` |
| `bakeObjectImpostor` | `bakeObjectImpostorAsync` | `@foliage/three/impostor` |
| `impostorLevel` | `impostorLevelAsync` | `@foliage/three/world` |
| `bakeBarkAtlas` | `bakeBarkAtlasAsync` | `@foliage/three/game` |
| the detailed plant's baked bark tile | `bakeBarkTileAsync` | `@foliage/three/game` |
| `createLeafNearPlant` | `createLeafNearPlantAsync` | `@foliage/three/game` |

These were already asynchronous and await their own bakes when handed a `WebGPURenderer`: `bakeGamePlant`,
`prepareGameBark` (`@foliage/three/game`), `bakeGround` (`@foliage/three/ground`), and `addImpostors(...).ready()`
(`@foliage/three/impostor`). Under WebGPU a one-off game bake took about twice as long as on WebGL (oak 0.41 to 0.43 s
against 0.85 to 1.7 s on a busy machine).

## 3. `&gpu` on the studio pages

Every page below draws through WebGPU when its address has `&gpu`, and says so in a message and draws nothing where
WebGPU is missing. `window.__gpu` says which renderer drew.

| Page | What `&gpu` does |
|---|---|
| `index.html` (the main studio) | The museum stage on `createStageGPU`: single plants, scenes (instanced), impostors (`&impostor`), levels, every lighting and season, the brush. A "WebGL \| WebGPU" link in the top bar switches (absent under `&shot`). |
| `game.html` | The game tier's near and far forms and their bakes (card atlases, bark atlases, lite leaf). `&dump` puts every bake picture in `window.__dump`, so the two renderers' bakes can be compared pixel for pixel. Add `&still` when comparing (`&shot` does not stop the wind); `&snow=<0..1>` and `&leafpack[=<name>]` set the recipe's snow and put its leaf pack on every form. |
| `bark.html` | The bark close-up on WebGPU. `&bench` (the variants' timings) needs WebGL's timer queries and is not run under `&gpu`. |
| `world.html` | The card forest (`createForest`): levels, the dithered fade, impostors, the grass field, the `?demo` walk. Under `&gpu` each loading step is written to the console (`[load] <step> (at <ms>; <previous step> took <ms>)`), with a `[watch]` heartbeat and device-lost reporting (section 4). Scripted frames wait for an animation frame (`&sameframe` for the old way); `&eyey=<m>` sets the eye's height. |
| `field.html` | The grass field. The pixel-reading modes (`&bands`, `&motion`, `&windstrip`) run under `&gpu` too. |
| `ground.html` | The baked floor and its cover (grass, stood plants, trees through the game tier). Compare with `&t=0` (the still path): without it the page runs the live clock and two shots differ at every edge. `&bench` takes `&raf` (each frame on its own animation frame, both renderers) and `&noheads` (the grass's seed heads hidden). |
| `forest.html`, `voxel.html`, `raster.html` | WebGPU only (no `&gpu` needed): the experimental cluster forest, see section 6, and its switches. |

## 4. What is not ported, or differs

Measured against WebGL with `gpu-compare` (mean difference of 255 per channel; the share of pixels more than 24 apart
is given where it was taken). Every scene and one plant of every kind were measured on 2026-12-01: scenes 0.33 to 2.45
(the top one, the forest scene, is now 1.50, see below), plants mostly under 1 (barley now 3.55, bamboo 1.47,
balanced-rock 1.89).

**The gate.** `npm run gate -- --gpu` draws each chosen plant through WebGPU on the gate's software adapter and fails if
the page did not use WebGPU. All 615 plants have a WebGPU baseline of their own in `tests/baseline-gpu` (saved on the
owner's word), and each picture is held to its baseline by the same limit as a WebGL screenshot. The difference from the
WebGL baseline is printed as a figure with no limit. `--gpu --update` saves only the WebGPU baselines and leaves the WebGL
ones alone. Scenes are not drawn by `--gpu`; `gpu-compare` does those.

Not available under WebGPU:

- **The web component (`@foliage/element`) and React Three Fiber (`@foliage/r3f`)** draw through WebGL only. WebGPU
  is reached through `@foliage/three` and `@foliage/three/gpu` directly.
- The studio's **bark bench** (`bark.html&bench`) and **game.html's `&measure`** read pixels synchronously and do not
  run under `&gpu`.
- Classic materials without a node version are drawn in **plain stand-ins** by `adoptPlain` (`gpu-plain.ts`): a
  material of your own made with `onBeforeCompile` loses its patch under WebGPU.

Known differences, still open:

- **The forest scene's soil and the pond** under the key light alone: the soil reads about 15% brighter on WebGPU and
  the pond about 3% darker, with or without the shadow offset. Found on 2026-12-02 while proving the shadow-offset fix;
  not traced. On the whole scene picture they are inside the scene figures given above.
- **The forest scene's impostors** (`scene=forest&shot`): 1.51 of 255 and 1.36% of pixels (was 2.45 and 3.80%). Cause of
  the larger part, fixed: the 4x4 screen-door dither of the near and far cross-fade counted rows from the top, so the two
  renderers kept different pixels in the fade band (`fragCoordGL`, see section 5). What is left is a duller, less
  yellow-green tint on the back broadleaf crowns. With alpha to coverage off the same picture is at 0.40 against 1.26
  with it on, so the residue is in the composite of many overlapping, partly covered crowns. Each part matches on its own
  (the hardware's coverage steps, the output alpha, the colour). Cause not found. The other scenes: temperate-forest 1.04,
  boreal 0.89, autumn-wood 1.47. A single plant's impostor (`plant=broadleaf&impostor&shot`) is at 0.05. Under the
  shadowed key light alone the impostor is 0.3 to 0.5% darker on WebGPU, which is neither the light through nor the
  normal offset.
- **Leaves under the room light alone** (the environment, every light off) are darker on WebGPU: on the oak's leaves
  1.7, 0.9 and 3.8% (R, G, B). Under all lights together the oak's leaves are 0.5, 0.3 and 1.0% darker. Not chased.
- **Baked cards** in the game tier. Two causes were found and fixed: the cards' alpha-tested edges (WebGL leaves the
  fringe partly covered; the node card sharpened it) and the light through the cards, which the node card took from every
  light and shadowed, where WebGL takes it from directional lights only and unshadowed. The mean colour over the oak now
  matches (70.3, 100.3, 43.2 against 70.5, 100.4, 43.4 on WebGL). The oak's far-card sheet is at 1.13 (1.24 before any
  change; 0.65 once blurred), and the golden-aspen `zoom=3` sheet at 7.36 (6.60 before; 5.33 blurred). Each aspen form
  has the same mean colour on both sides, so that figure is detail inside the leaves and at their edges, not colour.
- **Thin-bladed grasses, bamboos and ferns** differ from WebGL by 1.5 to 4% of pixels (30 of the 615 plants were over
  1.5% on the gate run of 2026-12-01; feather-grass 3.97, pampas 3.27, marram 3.18; none over 5%), blade by blade.
- **The light's normal offset** in other two-sided materials is probably the same fault as the leaf's (section 5) and
  was not changed in the game cards and lite leaves, skin, solid, or the world and ground materials. It was proved only
  on leaves, blades and petals.
- **The forest's shadow pass costs a little more on WebGPU.** It casts exactly the plants WebGL's does (2,015 plants:
  4.62 M triangles in 34 draws at the world eye and 3.49 M in 24 at the overview, on both renderers). By wall time it
  costs 1.4 ms on WebGL and 1.7 ms on WebGPU at the world eye. The alpha cut-out and the wind account for it. An earlier
  figure of 5 times was the timestamp measure (section 5). On `world.html`'s default (1536 by 1152, 2,987 plants, 13.60 M
  triangles) the frame is 11.9 to 13.0 ms on WebGPU against 9.9 to 11.0 on WebGL.
- Grow, layout and recipes are the same code on both renderers (`@foliage/core` has no renderer); geometry is
  byte-identical. Export GLB under `&gpu`: Detailed, Game near, Game far and All levels byte-identical to WebGL's on the
  oak (the same bytes and SHA-1 of the three game forms; the detailed file's size is the same, its hash was not taken on
  WebGL); the card forms carry the same images, which differ in size by up to 0.05% (the bakes differ slightly).

Found fixed or found untrue on 2026-12-02:

- **Meadow's baked floor** on `ground.html` is fixed: baked colour 6.87 to 0.03 of 255 (0.01 on the later check). Cause:
  WebGL through ANGLE draws a render target upside down in the native framebuffer, so its four multisample points fall
  mirrored against the scene, and with sub-texel blades many deep that changes the resolved colour texel by texel (section
  5). A second cause on cliff-top-turf was the grass mask (`colorWrite = false`, section 5). All four pictures and the
  drift mask on 14 grounds, WebGL against WebGPU: colour 0.00 to 0.13 (shingle 0.13, the highest; cliff-top-turf 7.21 to
  0.03, lawn 5.95 to 0.02, shingle 1.00 to 0.13), normal 0.00 to 0.20, orm, height and drift 0.00 to 0.13. The ground
  page's own sheet of meadow (`ground=meadow&bare&walk=0&t=0`) is 4.16 and 7.89% of pixels: the live grass and flowers.
- **Baked cards' extra saturation**: the cause is the two things listed above, not the draw of the atlas (the atlases were
  already equal to 0.00 to 0.03 of 255).
- **Pack tint and snow on the game tier's lite leaves** were already ported (the line saying they were not was out of
  date). Snow comes from the detailed leaf's own `uSnow` and the pack's tint from its `leafBase`. Compared on oak,
  norway-spruce and hazel with the wind stopped (`&still`): 0.05 to 0.68 of 255, snow about 0.3 above plain. The pictures
  show snow on the same leaves on both sides.
- **Steppe's seed-head cost** (once 1.4 ms against 0.8) is not real. It is a bench pacing effect: the two benches wait
  for the GPU differently, and WebGPU's wait lets the GPU lower its clock in some runs (an empty frame costs 0.045 ms
  there, against 0.027 to 0.031 when fast; 0.024 on WebGL). Back to back, WebGPU switched between 1.81 ms and 0.95 to
  1.03 ms from run to run; paced by animation frames (`&raf`, both renderers) it is 1.74 to 1.76 against WebGL's 1.80 to
  1.89. The heads themselves cost about 0.08 ms more under WebGPU (0.43 against 0.37 on `&raf`, about 5% of the grass).
  Not changed. The stood leaf cards' extra cost was the same clock effect.
- **`?demo` on the forest page** did not stall. In 22 watched runs (`world.html?demo&gpu`, 11 stills and 11 live loops,
  with up to 20 other WebGPU browsers running) all 22 finished, with no lost device and no page error. The hang was in
  the test driver: Playwright's `browser.close()` never settled on the WebGL half (it logged a kill of a process that had
  already gone, then nothing), so the WebGPU half never opened and no loading step was ever logged. Closing with a time
  limit made the same comparison run through. Under `&gpu` the page now has: a heartbeat every 5 s while loading or
  walking (`[watch] in <step> for N s`); a report if the device is lost (`[gpu] device lost`, on the console and the HUD,
  `window.__gpuLost`) or errors (`window.__gpuErrors`); and bounded waits (`compileAsync` 60 s, queue waits 20 s) that
  are logged if they do not settle. The async bakes inside `bakeGamePlant`, `impostorLevelAsync` and `prepareGameBark`
  have no bound; none stalled.
- **"Every drawn instance casts a shadow"** is untrue: the shadow pass casts the same set as WebGL's (counts above).
- **`game.html&zoom=3`** showing an empty stage did not reproduce: both pages drew the oak (3.36) and the five aspen forms
  (6.60, now 7.36).

## 5. Traps (for anyone writing node materials beside these)

- **Look-alike node materials share one program, and its uniforms.** three.js caches a built node program by the
  material's cache key and reuses it, *with the first material's uniform objects and constants*, for every later
  material with the same key. The default key hashes only the material's `*Node` slots (a texture node in a slot makes
  it unique; `reference()` and `uniform()` nodes do not). A material that reads its own figures outside the slots (in
  `setupDiffuseColor`, a lighting model, a field) needs its own `customProgramCacheKey`, for example with a serial
  number (`ownProgram()` in `tsl/game.ts`). Seen twice: beech wearing another species' bark atlas in the forest, and
  two plants' lite leaves sharing colours. The WGSL text is the same, so each GPU program still compiles once.
- **`scene.onBeforeRender` and an LOD's `update(camera)` are called again with each shadow camera.** WebGPU's shadow
  pass gathers the scene again through the light's camera. Anything that chooses by the eye (levels, fog from the
  camera, impostor shares) must ignore an orthographic shadow camera; WebGL's shadow pass does not call them.
- **16 vertex inputs and 16 fragment inputs.** Each TSL `varying()` takes a whole fragment slot, and `front_facing`
  counts as one. Pack scalars four to a `vec4`. Read per-instance data from a buffer by `instanceIndex` rather than as
  attributes (three's own instance matrix takes four inputs each time it is asked for).
- **`select(c, a, b)` with heavy arms** computes both arms, and three.js wrote heavy work out more than once: use
  `If` blocks, or early outs, where the GLSL had them (leaf cards were 2 to 3 times dearer until this was fixed).
- **A WebGPU render target's first row is its top**; WebGL's is its bottom. A picture read back, or a target sampled as
  a texture (the pond's reflection), must be flipped on one of the two.
- **`positionNode` runs after instancing**, and the shadow pass uses the material itself (there is no
  `customDepthMaterial`): cut-outs and wind must come from the material's own nodes. The shadow pass multiplies in
  `material.map`'s alpha: keep an atlas off `map` if the colour is worked out elsewhere.
- **sRGB textures arrive already linear.** Float `mod` differs below zero (write `x - y * floor(x / y)`). Unsigned
  vector shifts need vector amounts.
- **Several WebGPU pages at once** (several browsers on one graphics card) slow every figure, and the hangs once put
  down to them were the driver's `browser.close()` (below). Compare figures only from one run.
- **WebGPU draws a light's shadow map at most once per animation frame.** three's `ShadowNode` keys the map by its node
  frame, which moves on only in the renderer's own `requestAnimationFrame` loop. Frames drawn back to back by a script
  inside one animation frame skip the shadow pass after the first, `renderer.info` adds the frames together, and the time
  comes out too low (WebGL draws the shadow map on every `render()`). Wait for an animation frame between scripted
  frames. `world.html&gpu` does, and `&sameframe` gives the old way for comparison.
- **Per-pass GPU timestamps are not WebGL's timer.** three's `resolveTimestampsAsync` per-pass spans, summed, can exceed
  the frame's wall time (9.57 ms of timestamps in an 8.4 ms frame), because the spans overlap or include waiting. WebGL's
  timer query counts one span round the whole frame. Compare the two renderers by wall time, from the frame's start to
  `queue.onSubmittedWorkDone()` (WebGL: a one-pixel read), one frame per animation frame. Read the empty frame first: a
  figure near 0.045 ms on WebGPU means the GPU's slow clock (`ground.html&bench&raf` paces both renderers alike).
- **WebGL through ANGLE draws a render target upside down in the native framebuffer** (to keep GL's bottom-up rows), so
  its multisample points fall mirrored against WebGPU's. It matters for sub-texel detail baked into a multisampled target:
  the ground bake swaps the camera's top and bottom, marks each mesh's matrix as mirrored so three turns the front face,
  and makes `dFdy` write `dpdy` (`mirrorDerivatives`, with its own program cache key). Meadow's baked colour went from
  6.87 to 0.03.
- **`colorWrite = false` still writes colour under WebGPU.** Set on a node material after it has drawn, it did not stop
  the colour reaching the target. Draw the material in a mode that writes the clear colour (the ground's data material has
  a mode 2 that writes zeros) rather than switching `colorWrite`.
- **three's node shadow lookup offsets along the shaded normal; GLSL offsets along the vertex normal.** WebGL's
  `shadowmap_vertex` moves the lookup by `normalBias` along the vertex normal (never turned for back faces, no normal
  map); the node `ShadowNode` uses `normalWorld`, which is turned on back faces and bent by the normal map. On a two-sided
  leaf lit from behind that looks the shadow up deeper in the crown, and the light through the leaf under a shadowed key
  was 40% weaker. `vertexNormalShadowBias(material)` in `tsl/leaf.ts` puts it right (leaves, blades, petals).
- **A screen-door dither must count rows from the bottom.** TSL's `screenCoordinate` counts from the top; `gl_FragCoord`
  from the bottom. Use `fragCoordGL()` (`tsl/impostor.ts`) so both renderers keep the same pixels in a fade.
- **The light through a card comes from directional lights only, with the unshadowed colour.** WebGL's card loops over
  `directionalLights` and reads `directionalLights[i].color`; the node card first took every light, the stage's spotlight
  included, and the shadowed colour three hands to the model. Use `lightNode.light.isDirectionalLight` and
  `lightNode.baseColorNode ?? lightNode.colorNode`. The detailed leaf and the impostor take theirs from every light,
  shadowed, on both renderers, and match.
- **`game.html&shot` does not stop the wind.** Without `&still` the two renderers catch the leaves at different moments,
  and a per-pixel figure carries the leaf movement (the oak's near form read 2.10 without it, 0.34 with it).
- **A graceful `browser.close()` can hang under load.** Playwright's close never settled in three of three tries on a
  busy machine, and the process it waits for had already gone. Race it with a timer (20 s) and go on, then `process.exit`.
  `scripts/gpu-compare.mjs` and `scripts/gate.mjs` call it without a limit.

## 6. The cluster forest (experimental, WebGPU only)

**This is experimental and draws through WebGPU only.** It is a second way to draw a forest: plants as clusters of real
triangles with simplified levels, chosen per frame by pixel error and culled on the graphics card, with a voxel far
level. Leaves near the eye are drawn as 32-byte records, each the exact leaf its painting shows at life size, instanced
from four shared leaf shapes a species. Trunks wear the game tier's baked 512-texel bark tile. Read the file headers
before using it:

- `@foliage/core/cluster` (`packages/core/src/cluster.ts`, and `cluster-dag.ts`, `cluster-leaf.ts`,
  `cluster-solid.ts`, `cluster-tuft.ts`, `cluster-voxel.ts`; `cluster-inner.ts` holds two measures that are not wired in,
  see the list below): the plant as clusters and levels; pure TypeScript.
- `@foliage/three/forest` (`packages/three/src/forest.ts`, the parts in `packages/three/src/forest/`):
  `createClusterForest`, the voxel forest, the culling pass.

### Where it stands against the card forest

The clusters are not slower everywhere any more, and not faster. Setup: WebGPU, 1280 by 800, pixel ratio 1; the cards
are `world.html?measure&gpu&ids=oak,birch,norway-spruce,hazel&n=N`, the clusters `forest.html?shot&n=N` with its
defaults, the same four species. World eye (0, ground + 1.7, -90) looking at (0, 6, 0); overview (0, 30, -112.5) looking
at (0, 4, 0). Each frame is drawn on its own animation frame (section 5) and timed by wall time to
`queue.onSubmittedWorkDone()`; 30 frames to settle, then 3 runs of 60, the median of each. Both pages draw the sun's
shadow map exactly once a frame (checked). The machine was busy (load 16 to 17).

A second run of the same script on a quieter machine (load about 5) gave the same order: cards 8.0 / 7.1, 13.7 / 11.9
and 15.6 / 12.9 ms (world eye / overview at 2,015, 6,000 and 20,000 trees) against clusters 7.7 / 11.3, 10.0 / 11.8 and
10.0 / 11.8.

| trees | eye | cards, ms | clusters, ms | triangles, cards (camera + sun) | triangles, clusters (camera + sun) |
|---|---|---|---|---|---|
| 2,015 | world | 8.3 | 8.1 | 4.06 + 4.62 M | 4.27 + 2.49 M |
| 2,015 | overview | 7.5 | 11.5 | 2.94 + 3.49 M | 6.10 + 2.50 M |
| 6,000 | world | 14.5 | 10.4 | 12.32 + 14.14 M | 6.26 + 2.77 M |
| 6,000 | overview | 12.1 | 12.2 | 9.02 + 10.48 M | 6.01 + 2.78 M |
| 20,000 | world | 15.5 | 10.5 | 14.65 + 16.93 M | 6.27 + 2.70 M |
| 20,000 | overview | 13.2 | 12.4 | 10.53 + 12.27 M | 6.03 + 2.70 M |

- The clusters are ahead at the world eye with 6,000 and 20,000 trees (10.4 against 14.5, 10.5 against 15.5), ahead by
  about 1 ms at the 20,000-tree overview, level at the 2,015-tree world eye and the 6,000-tree overview, and behind only
  at the 2,015-tree overview (11.5 against 7.5).
- **Earlier tables favoured the cards** (cards 4.85 and 4.14 ms against clusters 6.94 and 10.55 at 2,015 trees): the card
  page's bench drew bursts of frames back to back, so most of them had no shadow pass (section 5). The cluster page
  already advanced the node frame itself. The figures above are higher in every row because each frame is timed alone.
- The GPU timestamp columns of the same run (cards 9.6 / 8.6 / 18.0 / 15.5 / 19.6 / 16.4 ms; clusters 6.7 / 12.7 / 9.3 /
  12.9 / 8.9 / 12.7, in the table's row order) add up to more than the wall time in several rows. Use the wall column.
- Unexplained: the cluster page is 0.4 to 0.7 ms slower with the sun's shadow off, in every row.

### It holds about 6 million triangles by cutting coarser

The clusters keep the camera's triangles near 6 M as the tree count rises, so their cost barely rises (8.1 to 10.5 ms at
the world eye from 2,015 to 20,000 trees, against the cards' 8.3 to 15.5). They do it by steering the cut, the pixel error
they allow, toward a budget (7 M triangles for the camera and 3 M for the sun's pass, steered to 0.9 of it; `&tris=`,
`&stris=`). The look coarsens as the count rises:

| trees | cut at the world eye | cut at the overview |
|---|---|---|
| 2,015 | 4 px (the default; the budget does not act) | 4 px |
| 6,000 | 5.46 px | 7.67 px |
| 20,000 | 6.04 px | 8.43 px |

At the default cut no enlarged (thinned) leaf is drawn longer than 12 pixels (the engineer could not tell 12 from 8 at
normal size; 16 shows larger flakes). Whether the cut at 20,000 trees is acceptable is the owner's call.

### Memory

Far more than the cards on the card's memory: three's total 520, 538 and 542 MB at 1, 3 and 10 times the trees,
against 197, 201 and 202 MB for the cards. That is 2.7 times.

### On by default

- The **leaf-only shader**: a leaf-record mesh's material no longer builds the bark arms. The picture is identical (mean
  difference 0.00), 0.2 to 3 ms faster.
- The **per-leaf cross-fade** (`&fade=pixel` gives the old screen dither): a whole leaf is dropped in the vertex stage when
  its hash is under the instance's fade, so leaf draws have no `discard`. The largest single saving (2.4 to 5.4 ms at the
  overview, 0 to 2.4 at the world eye, measured on a contended machine); 0.5 of 255 against the old fade at the overview,
  all of it in the hand-over band. The voxels and the clusters are no longer exact complements there (both or neither can
  draw a pixel).
- **Voxel colour matching** (`voxel.html&match=0` gives the old colour): the leaf's position-free colour terms (tint
  spread, the underside, the crown's inner darkening) are folded into the voxels' colour. On the oak the crown's mean
  colour in sRGB is 41.6, 59.9, 41.7 for the clusters, 57.4, 88.1, 27.2 for the voxels before and 46.7, 72.1, 29.8
  after. The voxel crowns are still lighter and more yellow-green than the cluster crowns, with less dark inside; the
  step is smaller, not closed. The mean-over-covered-pixels figure is not trustworthy for hue at 1.5 px a cell (the
  cluster side is pulled toward the sky). The hand-over band (`voxel.html&band=0.75,2.25`) shows no holes and no doubled
  outline.
- **Voxel shadows off** (`&vshadow=on`): their caster cost 13 of 24 ms at the overview.
- Occlusion culling on, four-sample antialiasing, voxels from 1.5 px a cell, cut 4, baked bark tile.

### Page switches

`forest.html` (`apps/studio/src/forest-view.ts` has the full header):

- Plants and place: `&ids=a,b`, `&n=`, `&size=` (metres), `&one` (one oak at the origin), `&eye=world`,
  `&at=x,y,z&look=x,y,z`.
- Cut and budgets: `&cut=<px>` (4), `&scut=<texels>` (sun's pass, 16), `&tris=<M>&stris=<M>` (7 and 3; 0 is none),
  `&budget=<clusters>` (160,000), `&recs=<M>&srecs=<M>` (record lists), `&leafpx=<px>`, `&thin=`, `&kite=`.
- Voxels: `&far=<px>` (1.5; 0 is none), `&res=<cells>` (96), `&vdepth=hit`, `&vshadow=on`.
- Culling: `&occl=off|show`, `&nofrustum`, `&nocone`, `&aa=<samples>` (4; 0 is none), `&shadow=off`.
- Drawing: `&inst=0` (the old enlarged triangle leaves, with `&leaf=<n>`), `&index=0` (the non-indexed draw; needs
  `&inst=0`), `&leafdraw=expand`, `&bark=plain`, `&light=lambert`, `&fade=pixel`, `&coarse=<mode>`, `&vis=1`.
- Looking and measuring: `&level` and `&rows` (colour by level, or by cluster), `&probe=basic|overdraw` (and the
  materials' probe strings), `&bench` (a fixed 120-frame path, each frame waited for; medians in `window.__bench`),
  `&w=&h=&pr=`, `&shot`.

`voxel.html` (the voxel far level beside the grown tree or the cluster renderer): `&plant=`, `&res=`, `&px=`, `&cmp`
(also the cluster tree), `&look=0`, `&match=0`, `&tilt=<deg>&sx=`, `&bench=<N>` and `&bench=1&forest=300`, `&tri`,
`&lod=<px>`, `&depth=hit|box|face`, `&levels=`, `&shading=standard|lambert`, `&dither=0`, `&shadow=off` and `&noshadow`,
`&species=`, `&tone=r,g,b`, `&cmp&row=9&far=1.5` (a row of trees from near to far, hard switch), `&band=lo,hi` (with
`&mid=`: the cross-fade band), `&show=`.

`raster.html` (the compute rasteriser trial; it uses the cluster forest for everything it does not draw): `&ids=`, `&n=`,
`&size=`, `&leaf=`, `&mode=hw|sw|split`, `&split=<px>` (4), `&eye=world|overview`, `&cut=<px>`, `&recs=<M>`, `&tint`,
`&noshadow`, `&aa=0`, `&w=&h=&pr=`; `&inst=0` is the old triangle-leaf trial with `&view=near|mid|far`.

### Measured and left off

Each of these was built and timed, and none is on by default. Figures are ms a frame at the overview and the world eye
with 2,015 trees (1280 by 800), the machine busy unless said, so read the order within one run, not the absolute figure.

- **A G-buffer pass** (`&vis=1`, `packages/three/src/forest/vis.ts`: the forest drawn unlit into four targets, lit once a
  pixel by a full-screen resolve). Slower: 19.73 with it, 17.18 without multisampling, against 14.05 lit at the overview;
  11.63, 10.94 and 8.02 at the world eye. The cost is the surface work each fragment does in pass 1, not the lighting, so
  moving the lighting out saved nothing and the second target and the resolve came on top. Cost of the camera pass's
  fragments: 7.3 of 13.96 ms at the overview, 3.4 of 7.97 at the world eye.
- **Coarse leaves** (`&coarse=lod`: the atlas read once a vertex at a coarse mip, no texture read or derivative normal in
  the fragment). Faster by 0.7 to 0.9 ms at the overview and 0.1 to 0.3 at the world eye, but the crowns come out
  flatter: the crown crop's mean is 18.6, 34.3, 10.7 against 19.0, 36.0, 11.6 lit, and its contrast (standard deviation of
  luminance) 27.85 against 28.70. Visible at normal size on the near crowns. Three trials to repair it (`kite`, `lodn`,
  `lodi`) were no faster or no better, and a varying-packing trial (`pack`) was slower or level.
- **The lean variants** (`&coarse=lean`, `lean2`, `lean3`: fewer vertex outputs, 17, 16 and 20 floats against 24).
  Slower: 12.79 and 7.95 against 10.88 and 6.88 for `lean`; `lean3`, which keeps three's world position, is level.
  Dropping the world-position output costs about 2 ms on this GPU for a reason that was not found in the shader's own
  text, so any change to the leaf shader's outputs must be measured.
- **The compute rasteriser for leaf records** (`raster.html`, `packages/three/src/forest/raster-records.ts`). With
  multisampling on the hardware, all-compute ties at the overview (15.5 against 15.9 ms) and loses at the world eye (17.4
  against 15.1); at 6,000 trees 35.5 against 35.7 and 40.6 against 36.0. Without multisampling it loses everywhere
  (overview 15.0 against 14.2, world 17.0 against 14.2). The best split, leaves up to 8 px to compute, is within 0.6 ms of
  the hardware. Compute pixels have no antialiasing: stair-stepped outlines, strongest along the spruce skyline. Mean
  difference from the hardware picture 1.63 of 255 at the world eye and 4.73 at the overview. It needs 225 MB more. Not
  wired into the forest.
- **Dropping the leaves hidden inside a crown** (`packages/core/src/cluster-inner.ts`, `leafVisibility`, Beer-Lambert
  density). A leaf is hidden when every line of sight crosses more than 3 optical depths: 10.8% of the oak's leaves, 0% of
  birch, spruce and hazel, so about 5% of the forest's records; dropping it for looser thresholds lets light through
  (oak at 20% of its records saves about 10% of the overview's records and costs about 0.5% of covered pixels). Measured in
  core only; not wired in, not timed on the page.
- **The view-direction mask** (`directionMasks` in `cluster-inner.ts`: 48 bins, a bit set where a cluster can be seen from).
  With a rule that opens no holes it skips about 1% of the oak's clusters at the levels the overview draws and none of
  birch, spruce or hazel, about 0.3% of the overview's records. The rule that skips more (49% of the oak's level-3
  clusters) turns up to 3.7% of an oak's covered pixels and 9.7% of a spruce's to sky. Not wired into the cull.

The raster page, `voxel.html` and the inner-leaf and mask measures all have tests (`packages/three/test/forest-*.test.ts`,
`packages/core/test/cluster-*.test.ts`); the measuring tests are skipped unless `INNER_MEASURE=1` or `MASK_MEASURE=1`.

Studio pages: `forest.html` (the cluster forest on the same land as `world.html`), `voxel.html` (the voxel far level
alone and its hand-over to the clusters), `raster.html` (the compute rasteriser trial).
