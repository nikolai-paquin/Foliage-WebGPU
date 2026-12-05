# Changelog

## 0.1.0 — not yet published

The first version meant for others to use. 566 plants in 14 kinds, 20 scenes, 19 biome packs.

- **Kinds.** Trees, bushes, grass, ferns and flowers in the base runtime; rocks, logs, mushrooms, leaf litter and ground mats, palms, bamboo, succulents, vines and climbers, underwater plants and coral in the add-on (`@foliage/core/extras`, `@foliage/three/extras`), which the element and the React components load by themselves when a recipe needs it.
- **Scenes and biomes.** `createScene`, `fillBiome(pack, { radius, seed, resolve })`, ponds, snow (a recipe's `snow`), fallen trees, under-water scenes (`medium`).
- **Export.** `@foliage/export` and the `foliage` command: GLB with levels of detail, wind data, colliders, bulk export with a manifest, and `--engine godot|blender|unity|unreal|three`. Godot 4.7.2 and Blender 5.1.2 were tried; the Unity and Unreal presets are experimental.
- **Shipped meshes.** Seven driftwood pieces in `assets/mesh/driftwood/` (made in Blender by `scripts/blender/driftwood.py`), each with a grown fallback.
- **Known limits.** The default export needs a loader with meshopt and quantisation support (use an `--engine` preset otherwise). Shipped meshes take no snow, wind or pointer effects. Exported snow on pines and junipers is lighter than in the studio. Safari, Firefox and phones have not been checked by a person.
- **Packages.** Each now carries a README and the licence; `@foliage/export` ships its type files (it pointed at sources that were not in the package); `@foliage/element` and `@foliage/r3f` list `@foliage/core` and `@foliage/three` as dependencies so their type files resolve (the code is still bundled in).

## Before 0.1.0

- T-895: biome packs (`biomes/<id>.json`, twelve to start; format in `docs/BIOMES.md`) and `fillBiome` / `validateBiome` in `@foliage/three/extras`: a biome and a radius in, a scene recipe within the scene budgets out.

- T-877: `fieldLabel`, `fieldGroup` and `fieldUi` are no longer exported from `@foliage/core`; the studio-only slider labels moved to `apps/studio/src/labels.ts`.

- T-501 reach: `@foliage/element` (the `<foliage-plant>` web component: lazy, pauses off screen, honours reduced motion, falls back to its children without WebGL); `examples/plain` and `examples/three` (`npm run examples`); `docs/USAGE.md`; a public README, CONTRIBUTING, issue templates and a CI workflow. Studio: museum view (F), shortcut sheet (?), plant filter, first-visit hint, hover-brush toggle, a loading line while a plant grows, light and Scene controls that fit, wordmark.

- M0 foundation: npm workspaces; `@foliage/core` (seeded random numbers with forks, mesh buffers with a per-vertex wind attribute, the versioned recipe with its schema, defaults, validator and normaliser, and a placeholder `grow()`); `@foliage/three` (the museum stage, plant meshes with a first simple wind); the studio shell; the gate.
