# Foliage Generator — plan

Approved 2026-11-21. Progress lives in `loop/BOARD.md`. The owner asked for the first build to run in one sitting with review at the end, so the pacing in section 6 applies to scheduled runs after that.

An open-source WebGL tool that grows plants from a short recipe: trees, bushes, grass, ferns, and later flowers and ground cover. Each plant is 3D, moves in wind, reacts to the pointer, and is light enough for a website or a game. Working name "Foliage"; the public name and npm scope are an open decision (section 8).

## 1. What already exists

Two of your projects give this one a head start.

**The portfolio** (`~/Desktop/Claude Code Website Rebuild`) has the look, the interaction, and more plant work than expected.

| Already working there | Where |
|---|---|
| Museum stage: studio light rig, pool of light, contact shadow, drag to turn | `src/lib/statue.ts`, `src/lib/inspect.ts` |
| The cursor as a candle | `src/lib/gl.ts` |
| A tree crown built in code: seeded, leaf cards scattered over mounds, sheltered cards darkened, a leaf atlas drawn from Bézier shapes | `tools/statues/erdtree.mjs` |
| Wind: a resting breeze plus a gust spring fed by cursor speed, bend growing with height | `src/lib/bonsai.ts` |
| Grass that parts around the cursor and springs back, on the GPU and on canvas | `src/lib/serpent.ts`, `src/lib/meadow.ts` |
| Branches that bend more toward their tips | `src/lib/overhang.ts` |
| Dappled light through unseen leaves | `src/lib/shimmer.ts` |
| Falling leaves that tumble and land | `src/lib/bonsai.ts` |
| Reduced motion, off-screen pause, pixel ratio capped at 2, still-image fallback | `src/lib/prefs.ts` and throughout |

These are the starting points for the wind, grass and leaf-card work below. Most of them are tuned by hand for one painted picture, and the Erdtree crown is generated offline with no trunk or branches.

**Texture.io** (`~/Web Texture Studio Texture.io`), started this morning, already turned those pieces into a general engine and, more usefully here, into a working loop: a museum stage (`packages/core/src/stage.ts`), a gate script, a board, a router, three agent definitions and a log with real token costs per task.

**The gap.** Neither project grows a plant at runtime. There is no branching structure, no leaf translucency, no real shadows, no levels of detail, no export beyond one hand-written GLB, and no slider or panel interface of any kind. A foliage generator is mostly a geometry problem, and that is the new work.

**Proposed relationship.** A separate repository that starts from a copy of Texture.io's stage and loop harness (your own MIT code). It does not depend on Texture.io, which is unpublished and still changing. Later, once Texture.io's organic materials (its M4: translucent leaves) are released, Foliage can use them for leaf and bark surfaces.

## 2. The product

Four parts in one repo.

1. **`core`** — the generator. Pure TypeScript, no three.js: a recipe goes in, plain geometry buffers come out (positions, normals, UVs, indices, wind data). Any engine can use it.
2. **`three`** — the three.js adapter: meshes, the wind and leaf materials, pointer interaction. three.js is a peer dependency, never bundled.
3. **`export`** — writes a compressed GLB with levels of detail, from the studio's Export button or a Node CLI.
4. **Studio** — the museum showcase and editor. Also the test bench every plant is judged in.

### How a plant is described

A recipe is a small JSON file (under 2 KB) with a seed and four layers. The same seed always grows the same plant.

- **Structure**: how it branches (trunk, branching angles, levels, crown shape, gravity and light pull).
- **Foliage**: leaf shape, veins, arrangement around the stem, density, size variation.
- **Surface**: bark, leaf colour and its variation, how much light passes through a leaf.
- **Motion**: stiffness, how it sways, how much the leaves flutter, how it answers a push.

### Two ways to use one

- **Grown in the browser**: ship the recipe and the runtime. The plant is generated on load, so a tree costs 2 KB of download, not megabytes. Best for websites.
- **Exported**: a GLB with meshopt compression, a small texture atlas and three levels of detail. Best for games (Unity, Unreal, Godot, PlayCanvas, three.js).

### What "physics" means here

Wind sway and pointer response run in the vertex shader, driven by per-vertex wind data, with a few CPU springs for the main branches. Grass bends away from the pointer and springs back. This is cheap enough for thousands of blades.

It does not travel inside a GLB. A game engine needs its own wind shader. The export writes the wind data into vertex colours using a documented convention, and the repo includes the reference GLSL, so a shader on the other side can read it. True collision and breaking branches are in the last milestone.

### Weight budgets (checked by script on every change)

| Thing | Budget |
|---|---|
| A recipe | 2 KB |
| Runtime (`core` + `three`), without three.js | 90 KB gzipped (60 until 2026-11-21; raised by the owner for the new kinds, then to 90 for moss and vines, T-810) |
| A hero tree on screen | 70,000 triangles, 3 draw calls (40,000 until T-704, 2026-11-21) |
| A grass patch | 10,000 blades, 1 draw call |
| Exported GLB, full detail, textures included | 650 KB on disk, 450 KB gzipped (set 2026-11-21; the aim is 400 KB on disk once leaf cluster cards land) |
| Exported GLB, lowest detail | 60 KB |
| Frame rate on a mid-range laptop at 2× pixel ratio | 60 fps, one plant on screen |

These are starting numbers. The M1 review is the time to change them.

### Techniques

All implemented from published work and cited in the source. No pasted shader code.

| Part | Method |
|---|---|
| Tree and bush structure | Weber and Penn 1995 (parametric trees); Runions, Lane and Prusinkiewicz 2007 (space colonisation, for crown shapes) |
| Ferns, herbs, flowers | L-systems, Prusinkiewicz and Lindenmayer 1990; Vogel 1979 for spiral arrangement |
| Leaf shape and veins | Parametric outlines; Runions et al. 2005 for venation. Drawn once into an atlas at load, so there is no texture download |
| Leaf light | Two-sided translucency after Habel, Kusternig and Wimmer 2007 |
| Grass | Instanced curved blades after Jahrmann and Wimmer 2017 |
| Wind | Layered trunk, branch and leaf motion after Sousa 2007 (GPU Gems 3, chapter 16) |
| Far detail | Octahedral impostors (a baked picture of the plant from many angles) |

### Technical defaults

Same as Texture.io so the two stay compatible: three.js on WebGL2 as a peer dependency, TypeScript, Vite, npm workspaces, Vitest, Playwright for screenshots. MIT for code, CC0 for assets. Delivered as an ES module plus a `<foliage-plant>` web component. WebGPU is left for later.

## 3. The studio

A black room, one plant on a plinth, studio lighting. The interface follows Linear: near-black background, Inter at 13 px, hairline borders, quiet panels, keyboard first.

- **Left**: plants grouped by kind (Trees, Bushes, Grass, Ferns, Flowers). One selected row.
- **Centre**: the specimen in a pool of light with a contact shadow. Neighbours dimmed either side.
- **Right**: the inspector. Sliders grouped as Structure, Foliage, Surface and Motion, a seed field, and a Randomise button. Every change regrows the plant live.
- **Below**: a museum label with the name and live stats: triangles, download size, draw calls.
- **Top right**: Export GLB, Copy code, and Share (the recipe fits in a URL, so a link is the plant).
- **Pointer**: moving it moves a spotlight. Dragging turns the plant. Pressing pushes it, and it springs back. On grass, the pointer brushes a path.
- **Controls**: a wind dial, lighting presets (studio, raking, backlit, daylight), and Cmd-K for everything.

You wrote "similar to this", but no image reached this session. Please send it and the layout will follow it.

## 4. Roadmap

Each milestone ends at a review gate. The loop stops there and waits for you.

| # | Milestone | What you review |
|---|---|---|
| M0 | Foundation: repo, stage and harness brought over from Texture.io, recipe format, gate script, studio shell | The empty museum with a placeholder plant |
| M1 | One tree, end to end: structure, bark, leaves from a generated atlas, wind, pointer push | One broadleaf tree you can light and push |
| M2 | Variety and the editor: four tree types (broadleaf, birch-like, conifer, weeping), bushes, the inspector panel, Randomise | Growing your own from the sliders |
| M3 | Low plants: grass you can brush, ferns, flowers | A grass patch and three ferns |
| M4 | Light weight and export: levels of detail, impostors, compressed GLB, wind in vertex colours, engine notes, CLI. **First public release (v0.1)** after this gate | A tree opened in Blender and in one game engine |
| M5 | Reach: web component, React Three Fiber wrapper, share links, docs site | A plant embedded on a plain web page |
| M6 | The hard ones: seasons and growth over time, collision and breaking branches, scattering a whole meadow, WebGPU | A meadow |

A tree goes first because its machinery (structure, leaf cards, wind data) is what bushes and ferns reuse. If one tree looks right and stays inside the budget, the recipe model is proven.

## 5. Loop engineering

### Harness

The same shape as Texture.io's, which has now run eight tasks without a gate failure. One orchestrator, three specialist subagents, and all memory on disk. No agent carries the project in its head between runs.

```
loop/RUN.md        what one run does (the scheduled task's whole prompt is "follow loop/RUN.md")
loop/BOARD.md      the queue: tasks with type, difficulty, status, acceptance checks
loop/ROUTER.md     task type and difficulty → agent and model
loop/LOG.md        one line per run, with the tokens it used
loop/REVIEW.md     what is waiting for you, with screenshots
CLAUDE.md          conventions every agent reads (short)
.claude/agents/    builder, plant-engineer, verifier
scripts/guard.mjs  decides whether a run may start (new; see below)
scripts/gate.mjs   types, tests, build, size and triangle budgets, same-seed-same-plant, screenshot diff
```

One run:

1. Run `node scripts/guard.mjs`. If it prints `STOP`, log one line and end.
2. Take the top task from the board. Look up its agent and model in the router. Hand it over with a brief that names the files and the acceptance checks.
3. Run `npm run gate`. The script decides pass or fail, not an agent.
4. Pass: commit to the milestone branch and tick the board. Fail: one retry, then one attempt on the next model up, then park the task in `REVIEW.md`.
5. At a milestone boundary, open the review gate and write up what to look at.

You come in at the gates, open the studio, and leave notes in `REVIEW.md`. The next run turns your notes into tasks.

### Router

| Task | Agent | Model |
|---|---|---|
| Mechanical (move, rename, docs, tests, config) | builder | Haiku |
| Standard feature, a new recipe on an existing generator | builder | Sonnet |
| A new generator, wind, level of detail, export | plant-engineer | Opus |
| Compare a screenshot with a reference photo | verifier | Haiku |

Generators are pure functions, so most of their checking is ordinary unit tests (triangle counts, bounding box, same seed gives the same result). That keeps more of the work on the cheaper models than Texture.io's shader work allows.

## 6. Keeping it from eating your allowance

What Texture.io's log shows: a Sonnet task cost 31,000 to 53,000 subagent tokens, an Opus task 73,000 to 172,000. The orchestrator's own cost per run was not logged and needs measuring. The log also shows the real risk: with review gates waived, the loop ran three milestones in one afternoon. Speed is what spends the allowance, so every control below limits speed.

Ordered by how much each one saves.

1. **Review gates that really stop.** No "owner away" mode. An open gate makes every run a one-line no-op until you have looked. This is the largest single saving and it also stops unreviewed work piling up.
2. **A guard script that runs before any agent does.** `scripts/guard.mjs` reads the board and the log and prints `GO` or `STOP`. It stops when a gate is open, the queue is empty, the day's run count is reached, or the week's token total is reached. It costs no tokens, and the limits are two numbers in a file you can edit.
3. **A weekly token budget for this project.** Each run writes its subagent token count to the log (the Agent tool reports it). The guard adds up the last seven days. Suggested start: 1.5 million tokens a week, roughly 15 to 20 tasks.
4. **A fresh session per run, one task per run.** A scheduled task starts clean and reads three small files. A long-lived loop session resends its growing history on every turn.
5. **A cadence you choose.** Suggested start: two runs a day, at times that do not overlap Texture.io's. At that pace the plan is about 45 tasks, so four to five weeks including your reviews.
6. **Cheaper models for most of the work**, through the router, with a turn limit on each agent.
7. **Scripts instead of agents for checking.** Build, tests, budgets and pixel diff cost nothing. An agent looks at one small screenshot per task at most.
8. **Short briefs and a short `CLAUDE.md`.** Every subagent pays for what it is told to read.
9. **No fan-out.** One subagent at a time, three starts per run at most, no workflows or agent teams.

**Both loops draw on one allowance.** Texture.io is on M3 now. Decide a split (for example, alternate days, or pause one), otherwise each loop's budget is fiction.

Not confirmed, and to be tested in the first week:

- Whether a scheduled run can read your 5-hour and weekly usage figures. Texture.io has a status-line script that saves them, but it is untested in unattended runs. The guard uses the figures if they are fresh and ignores them if not; the token budget in point 3 does not depend on them.
- Which model a scheduled run uses for the orchestrator. Its job is bookkeeping, so it should be a cheap one. This is checked on the first run.
- Scheduled tasks only run while the desktop app is open. A missed run fires on the next launch.

### Limits of the loop

Agents can check that a plant builds, fits its budget, is deterministic and matches its last screenshot. They are poor judges of whether an oak looks like an oak. Each plant kind gets CC0 reference photographs in the repo and a side-by-side sheet in `REVIEW.md`, and the look is signed off by you at the gate. Texture.io's review notes show why: several materials passed every check and still read as flat or painted.

## 7. Open-source rules

- **The recipe is the unit of contribution.** A versioned spec (`docs/RECIPE.md`), one folder per plant under `plants/<kind>/<name>/`, picked up by the studio automatically.
- **Provenance for every asset.** Each reference photo is listed in `PROVENANCE.json` with its source and licence (CC0 or original work). The gate fails on an unlisted asset.
- **No copied code.** Methods are implemented from papers, cited in the source. Portfolio art stays out.
- **Library guarantees:** reduced motion is respected, rendering pauses off screen, pixel ratio is capped at 2, a still image stands in when WebGL is missing, a lost context recovers, and there is a low-detail tier for phones.
- **No telemetry and no network calls** from the library.
- **Project files:** contributing guide, issue templates, changelog with semantic versioning, and a README line saying the project is largely agent-built.

## 8. Decisions for you

1. **Separate repo that copies Texture.io's stage and harness** (recommended), or build this inside the Texture.io repo as a second package?
2. **Cadence and budget.** Two runs a day and 1.5 million tokens a week to start, or other numbers? And how to split the allowance with Texture.io.
3. **The reference image** for the interface, which did not arrive.
4. **The name and npm scope.** Needed before the M4 release, not before.

On approval, M0 is done by hand in one session (as it was for Texture.io), then the loop is scheduled.
