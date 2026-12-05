# @foliage/three

The three.js adapter for Foliage: plant meshes with wind and leaf shading, scenes, and the museum stage. three.js is a peer dependency (0.170 to below 0.200).

Part of Foliage, an open-source generator for trees, bushes, grass, ferns, flowers and more, each grown from a recipe under 2 KB. The full guide, the recipe format and the plants are in the [Foliage repository](https://github.com/nikolai-paquin/WebGPU-Foliage-Generator) (`docs/USAGE.md`, `docs/RECIPE.md`, `docs/EXPORT.md`).

```js
import { grow, normalise } from '@foliage/core';
import { createPlant } from '@foliage/three';

const recipe = normalise({ kind: 'tree', seed: 3 });
const plant = createPlant(grow(recipe), recipe); // a THREE.Group
scene.add(plant);
plant.update(seconds, 0.4);            // each frame: wind clock, wind strength 0 to 1
```

`@foliage/three/extras` adds the add-on kinds, ponds, biome fills (`fillBiome`), shipped meshes and under-water scenes; load it only when a recipe needs it.

`@foliage/three/gpu` draws the same plants through three.js's `WebGPURenderer` (written and measured against three.js 0.187): `await createStageGPU(container)`, or your own renderer with `await renderer.init()`, `ownOutput(renderer, toneMapping)` and `registerGPU()` before any plant is made. A page that does not import it never loads `three/webgpu`. What differs from WebGL, and the traps: `docs/WEBGPU.md`.

MIT licence.
