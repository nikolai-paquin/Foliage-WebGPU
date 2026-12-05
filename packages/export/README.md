# @foliage/export

GLB export with levels of detail for Foliage plants, as a library and as the `foliage` command. No three.js, no DOM.

Part of Foliage, an open-source generator for trees, bushes, grass, ferns, flowers and more, each grown from a recipe under 2 KB. The full guide, the recipe format and the plants are in the [Foliage repository](https://github.com/nikolai-paquin/WebGPU-Foliage-Generator) (`docs/USAGE.md`, `docs/RECIPE.md`, `docs/EXPORT.md`).

```bash
npx foliage export recipe.json -o out/ --engine godot
```

```js
import { exportPlant } from '@foliage/export';
const { glb } = await exportPlant(recipe, { engine: 'godot' });
```

The default file is the smallest and needs a loader with meshopt and quantisation support (three.js, Babylon.js). `--engine godot` and `--engine blender` were tried in Godot 4.7.2 and Blender 5.1.2. `--engine unity` and `--engine unreal` are **experimental**: written from those engines' documentation and not yet imported into either.

MIT licence.
