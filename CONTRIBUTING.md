# Contributing

Thank you for helping. A few rules keep the project usable by everyone.

## Add a plant

A plant is a folder with one file.

1. Copy a folder under `plants/<kind>/` (`tree`, `bush`, `grass`, `fern` or `flower`) and rename it. The folder name is the plant's `id`, and `id` and `kind` in the file must match the path.
2. Edit `recipe.json` (fields in [docs/RECIPE.md](docs/RECIPE.md)). It must stay under 2 KB, and only fields that differ from the defaults need writing.
3. Run `npm run dev`: it appears in the studio's list on its own. Tune it there (the inspector edits the same fields; **Copy recipe** gives you the JSON).
4. Run `npm run gate -- --update` once to save its baseline screenshot, and commit the new file in `tests/baseline/`.

Use a real plant as your reference, and say which in the pull request. Whether a plant looks right is the maintainer's call, so a photo you took (or a description) helps more than a claim.

## Rules

- **Deterministic.** The same recipe and seed must grow byte-identical geometry. All randomness comes from `createRandom` in `core`; never `Math.random()` or the clock there.
- **Your own work or CC0 only.** Every picture under `plants/` needs an entry in `PROVENANCE.json` with its `path`, `source` and `licence`. Leaf and bark textures are drawn in code.
- **No copied shader code.** Shadertoy's default licence does not allow reuse here. Implement from the paper and cite it in a comment.
- **Stay within the budgets.** Runtime (`core` + `three`): 90 KB gzipped without three.js. A recipe: 2 KB. A tree: 70,000 triangles and 3 draw calls. `npm run gate` checks them, and they are never loosened to make a change fit.
- **Keep the guarantees.** Honour reduced motion, pause off screen, cap pixel ratio at 2, make no network calls of its own, and return null instead of throwing when WebGL is missing.
- **No new dependencies in `packages/*`** without a reason written down.

## The gate

```bash
npm run gate
```

is the one check, and it must end with `GATE PASSED` before you open a pull request. It runs types, unit tests, the build, the budgets, every plant (valid, deterministic, within its triangles and draw calls, exportable as GLB), the provenance of pictures, and, in a browser, a screenshot of every plant against its baseline, a phone layout check and a check for requests to other hosts. `npm run gate -- --no-shots` skips the browser checks (this is what CI runs, because another machine draws slightly differently). If you changed how something looks on purpose, run `npm run gate -- --update` and say so in the pull request.

Unit tests go in the package's `test/` folder, beside the code they test.

## Reporting a problem

Open an issue with your browser, device, and a screenshot. For a plant that looks wrong, a photo of the real thing helps most.
