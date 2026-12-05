# Review

Where the loop and the owner talk. The loop writes under "For the owner"; the owner writes under "From the owner". The loop turns those notes into board tasks at its next run.

## Decisions waiting on the owner

- **The public name and npm scope.** Packages are named `@foliage/*` and marked private. Needed before any release.
- **The interface reference image** ("similar to this") never arrived. The studio follows Linear and the Texture.io museum layout until it does.
- **Allowance split with Texture.io**, and the cadence for scheduled runs after this first build.

## For the owner

- 2026-11-21 · **Second round, after your review (bark, cluster cards, impostors, seasons). The gate passes.**

  **Look at:** `loop/shots/review-bark-*.png`, `review-season-{spring,autumn,winter}.png`, `review-cluster-{near,far}.png`, `review-all.png`. In the studio: Oak and Ancient oak with the Raking light, the Season and Age sliders and the Grow button on the maple, the Impostor toggle, the Forest scene.

  **Bark.** Four CC0 scans from Poly Haven (credits in `PROVENANCE.json` and the README) replace the procedural bark on oak, maple, spruce, willow and the bushes. Oak now reads as photographed bark. Short of your references: ridges narrower than the Crimson Desert log; the same knot repeats on every tree sharing a scan; pine flakes small and shallow; ancient oak's flare smeared; birch still procedural (no CC0 birch scan found as plain images).

  **Cluster cards.** Exports use painted twigs of leaves: maple 539 to 308 KB before scanned bark, 425 KB with it embedded (inside the 650 budget, over the 400 aim). Close up, cluster leaves sit in flat layers, so the studio still shows single leaves.

  **Impostors.** Work, but distinguishable at half stage size (softer, darker, smeared inside the crown); atlas is heavy; compared from one angle only.

  **Seasons and growth.** Autumn mixes red, orange, gold and green; winter is bare with a few brown leaves. Flower bud and wilt look alike; no falling leaves.

  **Not checked:** anything on a real GPU or by hand (frame rate with the bark depth effect especially: up to about 24 texture steps per pixel close up), GLB in a game engine, r3f interaction, touch, Safari, Firefox.

  **Tight:** the element is 49.9 of 50 KB.

  **Cost of the whole day:** roughly 8.5 million subagent tokens in 27 agent runs. The guard script will print STOP for scheduled runs until the weekly total falls back under the limit in `loop/limits.json`.

- 2026-11-21 · **First build, M0 to M5 plus part of M6, done in one sitting. Gates were passed automatically; this is the one review.**

  **Open it:** `npm run dev`, then http://localhost:5184. Press `F` for the museum view, `?` for shortcuts, Cmd-K for everything. Contact sheet of all 18 plants: `loop/shots/review-all.png`. Scenes: `loop/shots/review-scene-meadow.png`, `loop/shots/review-scene-woodland-edge.png`.

  **Try:** move the pointer (the spotlight follows), press on a tree (it bends and springs back), sweep fast across a crown (a gust), hover over the lawn (blades part and return), drag empty space to turn, the Backlit light on the maple, Randomise (`R`), the sliders, Share (the link is the plant), Export GLB, the Meadow scene, and `npm run examples` for the `<foliage-plant>` page at http://localhost:5185.

  **What the screenshots show, honestly (the manager's read, not a claim that it looks real):**
  - Strongest: maple, oak, boxwood, hazel, lady fern, sword fern, daisy, tulip, bluebell, lawn, meadow grass. They read as their kind at thumbnail size and have light-to-dark depth.
  - Good but stylised: birch (leafy now, the green is vivid and the trunk very white), willow (clear weeping curtains, a little uniform), spruce (dark cone, thin at the top, reads more as a cypress than a spruce).
  - Weakest: juniper (blue-grey sprays that still look fern-like), sapling (leaves coarse and large for the stem), fiddlehead (thin), tall fescue (pale fringes).
  - Everything is cleaner than a photograph: leaf cards are flat, there is no dead wood, moss, or irregular damage, and bark is one procedural pattern for all species. It looks like good game foliage, not like a photo.
  - Scenes are small in the frame at the default view; zoom in.

  **Not checked by a person or on a real GPU:** frame rate (the only numbers are from software rendering: 4 to 6 fps on the meadow scene, which says nothing about real hardware; a single plant is 2 to 3 draw calls and under 40,000 triangles), how push, gusts and brushing feel, the exported GLB in Blender, Godot, Unity or Unreal (it was loaded only in three.js), touch devices, Safari and Firefox.

  **The gate passes** since the owner set the two export budgets (see Handled). Before that, eleven plants failed the single 400 KB on-disk budget.

  **Not built from the plan:** octahedral impostors, the React Three Fiber wrapper, a docs site (docs are Markdown files), neighbours either side on the stage, reference photographs for side-by-side judging, the usage guard script (`scripts/guard.mjs`), and from M6: seasons and growth over time, collision and breaking branches, WebGPU. Flowers on bushes and trees, and fruit, were never planned and are absent.

  **Known gaps:** the gate does not yet check the scenes or the element (recommended: scene file ≤ 2 KB, ≤ 30 draw calls, ≤ 300,000 triangles, a screenshot each; element bundle ≤ 50 KB gzipped and a load test). The leaf and bark painters live in the three package though they do not use three.js; they belong in core. `meshoptimizer` was added as a dependency of the export package for GLB compression (Blender, Godot and Unreal need `--no-compress`).

  **Cost of this sitting:** about 2.8 million subagent tokens across 13 agent runs (11 on Opus, 2 on Sonnet), plus the manager session. That is roughly two weeks of the budget proposed in the plan, spent in one afternoon because you asked for it all at once.

- **T-401 export: a new dependency, `meshoptimizer` (MIT, Arseny Kapoulkine), in `packages/export` only.** It is the reference encoder for `EXT_meshopt_compression` (the extension's own author), about 25 KB, loaded by the studio only when someone exports. Written by hand it would be a second, untested implementation of a byte-exact codec; the decoder every engine uses comes from the same source. It was already in `node_modules` (through `@types/three`), so nothing new was downloaded. It roughly halves the geometry after quantisation.
- **T-401 export (numbers superseded by T-402, see the decision above): the GLB budgets in PLAN.md are not met for the dense plants, and the gate says so (FAIL, not loosened).** Full detail with textures, budget 400 KB: tulip 184, bluebell 188, daisy 245, sapling 246, sword fern 267, tall fescue 371, fiddlehead 372 pass; willow 453, meadow 527, birch 532, hazel 574, oak 577, broadleaf 620, lawn 644, lady fern 659, conifer 729, juniper 1418, boxwood 1986 KB fail. The geometry alone (quantised and meshopt-compressed, about 13 bytes a vertex with wind, occlusion and tint) is over 400 KB for anything above about 25,000 triangles, and the textures add about 140 KB. The lowest level (detail 0.2, no textures, budget 60 KB) is a **warning** only, as agreed in the brief: `detail` 0.2 still keeps 40–50 % of a tree's triangles (broadleaf 30,841 → 13,710), so that budget needs a coarser lowest level from the generators (fewer leaves, merged twigs, or leaf clusters as cards) rather than more compression. Your call: raise the full-detail budget (about 12 bytes a triangle plus 150 KB of textures would fit today's plants), make the export's default level lower than 1, or ask the generators for leaner geometry.
- **T-401 export: COLOR_0 holds wind data, as asked.** Most engines multiply base colour by vertex colour by default, so an imported plant looks dark or tinted until its material is told not to (docs/EXPORT.md says how per engine). `wind: '_WIND'` moves it to a custom attribute instead, should you prefer that default.

- **T-502 r3f: devDependencies in `packages/r3f` only: react, react-dom, @react-three/fiber, @types/react, @types/react-dom (all MIT), to build, typecheck and run the example against the real libraries; they are peers for users and never bundled.**

## From the owner

- 2026-11-21 · "Add moss and vines that can grow on trees and rocks" (T-810).
- 2026-11-21 · "Add rocks and fallen logs for the scenes too" (T-809).
- 2026-11-21 · "Add water for the wetland scene too, and go ahead and raise the budget here": water layer (T-808); the runtime budget may be raised for it as for the new kinds.
- 2026-11-21 · "Raise the runtime budget if needed for the new kinds": covers the runtime size budget for palm, bamboo, cacti, mushrooms and leaf litter (T-805 to T-807); the element and r3f checks bundle the runtime and move with it. Not the GLB size budgets.
- 2026-11-21 · After the leaf packs: add palm, bamboo and cacti (T-805), mushrooms (T-806), and leaves on the ground and leaf piles (T-807).
- 2026-11-21 · Add many new tree, bush, grass, fern and flower types to build out a full world (T-701, T-702, T-703). Also more options for leaves and more branches on trees, after the current tasks (T-704).
- 2026-11-21 · "I think we will need a higher cap here, feel free to raise that cap as needed": the tree triangle cap may be raised for denser branching (T-704). This covers the triangle cap only, not the file-size or bundle-size limits.
- 2026-11-21 · Reviewed the first build: "I love it." One thing is off: the bark. It looks like a flat image that is tiled, not high-quality bark. Go ahead with everything queued. (Turned into T-305.)

## Handled

- 2026-11-21 · Runtime budget raised by the manager under the owner's permission, to the smallest round numbers that fit the new kinds: runtime 60 to 80 KB (measured 78.8 by the gate; an earlier hand count of 87.7 double-counted a shared chunk), element 60 to 75 (71.6), r3f 60 to 80 (78.8). Recommended follow-up: load rarely used kinds as separate entries so a page showing one tree does not pay for cacti and water.
- 2026-11-21 · Element size check: the owner raised it from 50 KB to 60 KB gzipped, to match the runtime budget (the element bundles the whole runtime).
- 2026-11-21 · Export budget: the owner chose two budgets, 650 KB on disk and 450 KB gzipped, and asked for leaf cluster cards next (T-405) to reach the original 400 KB on disk.

## Parked

(none)

- 2026-11-22 — Owner: the runtime budget may be raised if the grit and surface-texture pass needs it (permission given in chat; raise only as far as measured need, and record the new figure here, in CLAUDE.md and in scripts/gate.mjs).
- 2026-11-22 — Grit pass measured: runtime 88.1 of 90 (no change needed), r3f 88.9 of 90, element 80.9 — element check raised 80 → 82 under the permission above (the element is the runtime plus a thin wrapper). The add-on split (queued) should bring all three back down.
- 2026-11-22 — Add-on split measured: base runtime 65.2 KB, add-on 26.9, element base 60.9 (total 87.4), r3f base 66.7 (total 94.0). Budgets tightened by the manager: base runtime 90 → 70, element 82 → 66, r3f 90 → 72; new add-on budget 30. OPEN FOR THE OWNER: a page that loads everything now downloads more than before (element 87.4 vs 81.4, r3f 94.0 vs 89.6) because two files compress less well than one; the totals are reported by the gate but have no budget.
- 2026-11-22 — Owner: keep the nine lightened leaf colours from T-824 (conifer, scots-pine, larch, redwood, young-pine, cypress, juniper, mugo-pine, holly).
- 2026-11-22 — Owner: raise the add-on budget for the T-825 pass. Set 30 → 34 KB by the manager (the owner named no figure; the add-on stood at 29.3).
- 2026-11-22 — Owner (answering a question with figures): raise base runtime 70 → 74 KB and r3f base 72 → 76 KB for the T-827 generator features (measured: runtime 69.4, r3f 72.7, element 64.9 of 66 unchanged).
- 2026-11-22 — Owner: "Go ahead and do all of these now, do a review and test loop. Making everything better without needing me to review or click anything." Approved list: stage fill/bounce/rim light; flower structure; blossom as flower structures; finer broadleaf crowns and per-species leaf size; real conifer needles; scale and age of old trees; remaining smooth surfaces; more CC0 scans (Poly Haven, ambientCG); a CC0 reference photo per species with a judge comparing; standard review angles; other browsers / engine / GLB look; merge look-alikes; fewer new species until shared causes are fixed. Manager will raise a size budget only by measured need where a listed item requires it, and record each here.
- 2026-11-22 — Owner: "raise the web component budget and keep going". Element base 66 → 70 KB by the manager (it stood at 65.9; the owner named no figure; +4 matches the runtime and r3f raises).
- 2026-11-23 — Owner: "Raise the KB to 120KB limit so we do not have to worry about it for awhile." Applied by the manager to the four bundle size budgets in scripts/gate.mjs: base runtime 74 → 120, add-on 34 → 120, element base 70 → 120, r3f base 76 → 120 (measured: 73.4, 37.3, 68.4, 76.0). Other budgets unchanged (recipe 2 KB, triangle caps, draw calls, export sizes, scene budgets, pack sizes, impostor atlas). Note: an earlier attempt by the manager to raise two of these under a general go-ahead was blocked by the permission system and not applied; this entry is the owner's explicit instruction. The gate still prints every measured size, so growth stays visible.

## Hand-over, 2026-11-23 (end of the eight-round loop)

- **State.** Branch `loop/m1`, last commit of work 4a4a952, full gate passed. Nothing pushed, nothing published. 171 plant recipes, 18 scenes.
- **Final judge (T-839 on the board).** 87 good for a stylised game at mid distance, 64 acceptable, 20 weak. Kinds score 5.5 to 7 of 10; trees 5.5 and unchanged over four judgings.
- **Decisions waiting for the owner.**
  1. Conifers need a different foliage method (the judge and three failed rounds agree); card tuning will not fix them. Go ahead with needle-tuft cards round the twig?
  2. Tree triangle cap (70,000): broadleaf crowns run out of triangles between bark and leaves. Raise it, or spend a round cutting bark cost?
  3. A grow-time budget: the gate reports it (slowest ~125–150 ms, trees typically 58 ms) with no threshold.
  4. A budget for the full download (base + add-on): 113.5 KB with the element, 122.6 KB with r3f; reported only.
  5. `reference/` is 44 MB of CC0 photos used only for judging — move to a fetch script before publishing?
  6. Public name and npm scope; the UI reference image never arrived.
- **Not verified by anyone.** Safari, Firefox, phones; any game engine import of the GLB files; whether any plant "looks right" (owner's call).
- **Reverted by the manager during the loop** (agent work that made things worse or went beyond its brief): a rhododendron restyle; gorse (round 4); young-pine (round 5); beech, elm, birch, poplar (round 8).
- **Housekeeping.** A leftover `git stash` entry from an agent (already applied) can be dropped. Bundle size budgets are 120 KB each by the owner's instruction; the base has grown from 65 to 81 KB since the split and nothing now stops it growing.
- 2026-11-23 — Hand-over items 3, 4 and 5 done by the manager at the owner's request: new gate checks grow time (tree 250 ms, other kinds 150 ms, minimum of 5 timed grows), full download (element 125 KB, r3f 135 KB gzipped); reference photos moved out of git to `reference/SOURCES.json` plus `npm run references` (photos stay in this branch's history, about 44 MB, until the owner decides on rewriting it before publishing).
- 2026-11-28 — Dependencies added while preparing 0.1.0 (owner: "Get this ready to ship in its current state"): `@foliage/element` and `@foliage/r3f` now depend on `@foliage/core` and `@foliage/three`. Reason: their published type files import types from those two packages, which a consumer would not have had installed; the runtime code is still bundled in, so bundle sizes do not change. Both are this repository's own packages; no third-party dependency was added.
