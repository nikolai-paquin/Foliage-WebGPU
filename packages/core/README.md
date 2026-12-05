# @foliage/core

The Foliage plant generator. A small recipe goes in; plain typed-array geometry with wind data comes out. No three.js and no DOM, so it runs in Node.

Part of Foliage, an open-source generator for trees, bushes, grass, ferns, flowers and more, each grown from a recipe under 2 KB. The full guide, the recipe format and the plants are in the [Foliage repository](https://github.com/nikolai-paquin/WebGPU-Foliage-Generator) (`docs/USAGE.md`, `docs/RECIPE.md`, `docs/EXPORT.md`).

```js
import { grow, normalise } from '@foliage/core';
import '@foliage/core/extras'; // only for the add-on kinds: rock, log, fungus, litter, palm, bamboo, succulent, vine, aquatic

const recipe = normalise({ kind: 'tree', seed: 3, structure: { height: 4 } });
const plant = grow(recipe);            // the same recipe and seed always give the same bytes
plant.parts.bark;                      // typed arrays; also leaves, blades, petals where the kind has them
plant.stats.triangles;
```

MIT licence.
