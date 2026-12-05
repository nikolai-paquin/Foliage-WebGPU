// The studio: plants by kind on the left, the chosen one on the stage, its label underneath, the inspector right.
// Recipes are found in plants/<kind>/<id>/recipe.json; adding a folder there adds it here.
//
// Scenes (several plants together, instanced) are found in scenes/<id>/scene.json and listed first; ?plant=<scene id>
// shows one (or ?scene=<id>, which a scene whose id a plant also has needs), with &seed, &radius, &density and &tier=phone.
//
// Address: ?plant=<id>  &seed=<n>  &light=<preset>  &wind=<0..1>  &zoom=<1..12>
//          #r=<recipe>  a shared recipe (see Share); it replaces the plant's own
//          ?fps  a frames-per-second figure on the stage
//          &gpu  the stage drawn through WebGPU (three.js's WebGPURenderer) instead of WebGL, to compare the two
//          ?shot the stage held still (fixed wind clock and strength, no turning) so screenshots match run to run
//          ?bare leaves hidden, to look at the branches alone
//          ?lod=<m,m,m> the plant with levels of detail (0.4, 0.1, impostor) taking over at these distances (metres)
//          ?impostor the plant's impostor (2 triangles and a baked atlas) in place of the plant
//          ?museum only the plant, its light and its label (key F)
//          &look=trunk  the camera aimed level at the foot of the trunk (or &look=<0..1>, a share of the height), for bark close-ups
//          &frame=a|b|c|old  how the plant is framed: b (the default) stands at eye height with a 1.8 m figure or a rule for
//            scale; a fills the picture; c is nearer and from the side with a tall plant's top cropped; old is the library's own view
//          &turn=<degrees>  the plant (or scene) turned about its axis, for ?shot screenshots from fixed sides
// (the editor shows every kind: the add-on kinds, epiphytes and ponds are loaded with it, first)
import '@foliage/three/extras';
import { fillBiome, loadMeshPack, type Biome, type MeshPack } from '@foliage/three/extras';
import { grow, normalise, validate, KINDS, type Kind, type Recipe } from '@foliage/core';
import { createStage, createPlant, createScene, loadBarkPack, loadGroundPack, loadLeafPack, motionOff, LIGHTINGS, type BarkTextures, type Lighting, type Plant, type Scene, type SceneRecipe, type Tier } from '@foliage/three';
import { addImpostors, bakeImpostor, bakeImpostorAsync, createLodPlant, ImpostorMesh, type ImpostorBake, type LodPlant } from '@foliage/three/impostor';
import { Box3 } from 'three';
import { createInspector, type Where } from './inspector';
import { createPalette, type Command } from './palette';
import { createShortcuts } from './shortcuts';
import { codeSnippet, minimalJson, recipeFromHash, shareUrl } from './share';
import { createLeafFall, type LeafFall } from './leaf-fall';
import { fuzzy, History, selections } from './state';
import { copy, toast, topBar } from './ui';
import { createExportPopover, glbSize } from './export';
import { createScaleCue } from './scale-cue';
import { createLevels, type Levels } from './levels';

const raw = import.meta.glob('../../../plants/**/recipe.json', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const entries = Object.entries(raw)
  .map(([path, text]) => ({ path, recipe: JSON.parse(text) as Recipe }))
  .filter(({ path, recipe }) => {
    const errors = validate(recipe);
    if (errors.length) console.warn(`${path} left out:`, errors);
    return !errors.length;
  })
  .sort((a, b) => KINDS.indexOf(a.recipe.kind) - KINDS.indexOf(b.recipe.kind) || a.recipe.name.localeCompare(b.recipe.name));

// Scenes: several plants on a disc of lawn (packages/three/src/scene.ts), each kept as its file's text for its size.
const sceneRaw = import.meta.glob('../../../scenes/*/scene.json', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const scenes = Object.values(sceneRaw).map((text) => JSON.parse(text) as SceneRecipe).filter((s) => s.kind === 'scene' && Array.isArray(s.items)).sort((a, b) => a.name.localeCompare(b.name));
const sceneOf = (id: string) => scenes.find((s) => s.id === id);
const TIERS = ['desktop', 'phone'] as const;

const KIND_NAMES: Record<Kind, string> = { tree: 'Trees', bush: 'Bushes', grass: 'Grass', fern: 'Ferns', flower: 'Flowers', litter: 'Leaf litter', palm: 'Palms', bamboo: 'Bamboo', succulent: 'Cacti and succulents', rock: 'Rocks', log: 'Logs and stumps', fungus: 'Mushrooms', aquatic: 'Underwater plants and coral', vine: 'Vines and climbers' };
const SHOT = { time: 2, wind: 0.35 }; // (the held moment a ?shot shows)

const params = new URLSearchParams(location.search);
const shot = params.has('shot');
// (&turn: the specimen turned by this many degrees about its upright axis)
const turn = (Number(params.get('turn')) || 0) * Math.PI / 180;
const turned = <T extends { rotation: { y: number } }>(o: T) => { o.rotation.y = turn; return o; };
const zoom = Math.min(12, Math.max(1, Number(params.get('zoom')) || 1));
const pick = <T extends string>(all: readonly T[], v: string | null, fallback: T) => (all.includes(v as T) ? (v as T) : fallback);
const clone = <T,>(v: T): T => structuredClone(v);
const fileOf = (id: string) => entries.find((e) => e.recipe.id === id)?.recipe;
// Biomes (biomes/<id>.json): ?biome=<id>[&r=<metres, 12>][&seed=<n, 1>][&season=<0..1>] fills a disc from the pack and
// shows it as a scene, put first in the scene list (and the page's ?plant, so the scene path below finds it).
const biomes = Object.values(import.meta.glob('../../../biomes/*.json', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>).map((t) => JSON.parse(t) as Biome).sort((a, b) => a.name.localeCompare(b.name));
const biomePack = biomes.find((b) => b.id === params.get('biome'));
const biomeSeed = /^\d+$/.test(params.get('seed') ?? '') ? Number(params.get('seed')) % 4294967296 : 1;
const biomeFill = biomePack && fillBiome(biomePack, { radius: Math.min(40, Math.max(2, Number(params.get('r')) || 12)), seed: biomeSeed, resolve: fileOf, season: params.has('season') && Number(params.get('season')) >= 0 && Number(params.get('season')) <= 1 ? Number(params.get('season')) : undefined });
if (biomeFill) { scenes.unshift(biomeFill); params.set('plant', biomeFill.id); }

// What is on show: `work` is the recipe being edited; `base` is what Reset goes back to (the plant's file, or the
// shared recipe when there is no such file).
const shared = recipeFromHash(location.hash);
let base: Recipe = shared ? (fileOf(shared.id) ? normalise(fileOf(shared.id)) : shared) : normalise(fileOf(params.get('plant') ?? '') ?? entries[0]?.recipe);
// (the scene on show, or null when a single plant is; its own seed, radius, density and quality tier)
const phoneLike = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;
// (?scene=<id> names a scene; ?plant=<id> one too where no plant has that id, as a plant id may also be a scene's: meadow)
let sceneOn: SceneRecipe | null = shared ? null : structuredClone(sceneOf(params.get('scene') ?? (fileOf(params.get('plant') ?? '') ? '' : params.get('plant') ?? '')) ?? null);
const sceneOpts = {
  density: Math.min(2, Math.max(0.25, Number(params.get('density')) || 1)),
  tier: (shot ? (params.get('tier') === 'phone' ? 'phone' : 'desktop') : params.get('tier') === 'phone' || (!params.has('tier') && phoneLike) ? 'phone' : 'desktop') as Tier,
};
if (sceneOn) {
  const sp = params.get('seed'), rp = Number(params.get('radius'));
  if (sp !== null && /^\d+$/.test(sp)) sceneOn.seed = Number(sp) % 4294967296;
  if (rp >= 1.5 && rp <= 8) sceneOn.radius = rp;
}
let work: Recipe = shared ? shared : clone(base);
const seedParam = params.get('seed');
if (!shared && seedParam !== null && /^\d+$/.test(seedParam)) work.seed = Number(seedParam) % 4294967296;
// (&season=<0..1>: the plant at that season, for review shots of buds, autumn and wilting)
const seasonParam = Number(params.get('season'));
if (!shared && params.has('season') && seasonParam >= 0 && seasonParam <= 1) work.season = seasonParam;
const undoStack = new History<Recipe>(clone(work));
const scene = {
  light: pick(LIGHTINGS, params.get('light'), 'studio') as Lighting,
  wind: shot ? SHOT.wind : Math.min(1, Math.max(0, Number(params.get('wind') ?? 0.35) || 0)),
  bare: params.has('bare'),
  fps: params.has('fps'),
  brush: true,
  museum: params.has('museum') && !shot,
};

const $ = (id: string) => document.getElementById(id)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

// (the studio's own framing is the eye-height one with a scale cue; the library's default stays as it was, and &frame=old gives it here)
const framing = ({ a: 'fill', b: 'eye', c: 'close', old: undefined } as const)[(params.get('frame') ?? 'b') as 'a' | 'b' | 'c' | 'old'];
const stageOptions = { framing, lighting: scene.light, still: shot, stillTime: SHOT.time, zoom, wind: scene.wind };
// (&gpu: the stage drawn by three.js's WebGPURenderer, loaded only then; without it, WebGL as before. Where WebGPU is
// missing the stage is null, as where WebGL is, and the page says so below.)
// The live demo's build (VITE_GPU_DEFAULT=1, set only by the Pages workflow) draws through WebGPU without being asked,
// where the browser has it, and through WebGL where it has not; &webgl asks for WebGL there. Never under &shot, and
// never in any other build, so the gate's pictures and the dev server keep WebGL as the default.
const gpuDefault = import.meta.env.VITE_GPU_DEFAULT === '1' && !shot && !params.has('webgl') && 'gpu' in navigator;
const gpuAsked = params.has('gpu');
let stageMade = gpuAsked || gpuDefault ? await import('@foliage/three/gpu').then((m) => m.createStageGPU($('stage'), stageOptions)) : createStage($('stage'), stageOptions);
if (!stageMade && gpuDefault && !gpuAsked) stageMade = createStage($('stage'), stageOptions);
const stage = stageMade;
const gpuOn = gpuAsked || (gpuDefault && !!stage?.gpu);
// (for the port's comparison scripts: which renderer drew, and the stage itself to poke at from a test page)
Object.assign(window, { __gpu: !!stage?.gpu, __stage: stage });
let plant: Plant | null = null;
// (the Impostor toggle: the plant's far level of detail, baked from it, on the stage in its place)
let impostorOn = params.has('impostor');
let impostor: ImpostorMesh | LodPlant | null = null;
const lodAt = (params.get('lod') ?? '').split(',').map(Number).filter((n) => n > 0);
let impostorText = '';
// (work kept until the first frame may be shown, for the gate: a bake's atlas size, worked out asynchronously)
let pending: Promise<unknown> = Promise.resolve();
const bakes = new Map<string, ImpostorBake>();
// (the scanned bark packs loaded so far, by name: an impostor is baked in the plant's pack once it is here)
const barkPacks = new Map<string, BarkTextures>();
const packFor = (r: Recipe) => barkPacks.get(r.surface.barkPack ?? '') ?? null;
// (T-919: the shipped meshes loaded so far, by name, served from assets/mesh; a log whose recipe names one is drawn as
// that fixed model once it is here, the grown fallback till then. Each name is asked for once.)
const meshPacks = new Map<string, MeshPack>(), meshAsked = new Set<string>();
const meshName = (r: unknown) => { const m = (r as { structure?: { mesh?: string } } | undefined)?.structure?.mesh; return m && m !== 'none' ? m : ''; };
/** Loads the named meshes not asked for yet; `then` runs if any arrived. */
function loadMeshes(names: string[], then: () => void) {
  const want = [...new Set(names)].filter((n) => n && !meshAsked.has(n));
  if (!want.length) return;
  want.forEach((n) => meshAsked.add(n));
  barkLoad = Promise.all([barkLoad, ...want.map((n) => loadMeshPack(`${import.meta.env.BASE_URL}mesh`, n).then((p) => { if (p) meshPacks.set(n, p); }))])
    .then(() => { if (want.some((n) => meshPacks.has(n))) then(); }).catch(() => {});
}
/** The current recipe's impostor, baked once (with the stage's own renderer, in its bark pack if loaded) and kept for
 * a few recipes. */
function bakeFor(r: Recipe): ImpostorBake | null {
  if (!stage) return null;
  const bark = packFor(r);
  const key = `${JSON.stringify(r)}${bark ? '+pack' : ''}`;
  let b = bakes.get(key);
  if (!b) {
    // (WebGPU reads its pixels back asynchronously: showImpostor bakes first, bakeAhead below, and comes back here)
    if (stage.gpu) return null;
    b = bakeImpostor(stage.renderer, r, { bark });
    bakes.set(key, b);
    if (bakes.size > 4) bakes.delete(bakes.keys().next().value!);
  }
  return b;
}
/** Under WebGPU: the recipe's impostor baked ahead (asynchronously) into the same store bakeFor reads. Resolves to
 * false when it was there already. */
async function bakeAhead(r: Recipe): Promise<boolean> {
  const bark = packFor(r), key = `${JSON.stringify(r)}${bark ? '+pack' : ''}`;
  if (!stage || bakes.has(key)) return false;
  bakes.set(key, await bakeImpostorAsync(stage.renderer, r, { bark }));
  if (bakes.size > 4) bakes.delete(bakes.keys().next().value!);
  return true;
}
/** The atlases' PNG sizes as the exporter stores them: each a palette PNG (256 colours with alpha). */
async function atlasBytes(b: ImpostorBake) {
  const { encodeIndexedPNG, quantizeRGBA } = await import('@foliage/export');
  const q = quantizeRGBA(b.colour), qn = quantizeRGBA(b.normal);
  const colour = (await encodeIndexedPNG(q.indices, q.palette, b.size, b.size)).length, normal = (await encodeIndexedPNG(qn.indices, qn.palette, b.size, b.size)).length;
  return { colour, normal };
}
let sceneObj: Scene | null = null;
// (T-945: the level switch over the stage, a tree or bush shown as its game form (levels.ts). Not made in a ?shot page,
// so the gate's pictures and its page are the studio's as they were; its game code is loaded when a level is first chosen.)
const levels: Levels | null = stage && !shot ? createLevels({
  host: $('stage'), stage, recipe: () => work, isScene: () => !!sceneOn,
  showDetailed: () => { if (plant) { stage.setSpecimen(turned(impostor ?? plant)); stage.render(); } },
  show: (o) => { stage.setSpecimen(turned(o)); stage.render(); },
  onStage: () => sceneObj ?? levels?.current() ?? impostor ?? plant,
  ready: () => barkLoad, bark: () => packFor(work), onChange: () => label(),
}) : null;
stage?.onFrame((_dt, t) => (sceneObj ?? levels?.current() ?? impostor ?? plant)?.update(t, stage.wind));
// (the scale cue of the eye-level framing: a figure or a rule beside the plant)
if (stage && framing === 'eye') { const cue = createScaleCue($('stage'), stage.camera, () => sceneObj ?? levels?.current() ?? impostor ?? plant); stage.onFrame(() => cue.update()); }
// (autumn's falling leaves round the plant on show: studio only, off in ?shot and under reduced motion)
let leafFall: LeafFall | null = null;
stage?.onFrame((dt) => leafFall?.update(dt, stage.wind));
// (&look: the camera lowered to look level at a height up the plant, keeping its distance; with &zoom, a close-up)
// (&look=below: the camera near the ground looking up at the plant's top, to see under a mushroom's cap)
const below = params.get('look') === 'below', lookAt = params.get('look') === 'trunk' ? 0.12 : below ? 0.75 : Number(params.get('look'));
if (stage && lookAt > 0 && lookAt <= 1) {
  const box = new Box3();
  stage.onFrame(() => {
    // (the bark alone, so a wide crown does not lift the aim)
    const p = sceneObj ?? plant?.parts.bark ?? plant;
    if (!p) return;
    box.setFromObject(p);
    const y = box.min.y + (box.max.y - box.min.y) * lookAt, c = stage.camera;
    c.position.y = below ? box.min.y + 0.012 : y;
    c.lookAt(0, y, 0);
  });
}

// ---- growing: every edit asks for a regrow, and at most one happens per animation frame ----
let triangles = 0, growMs = 0, queued = false, barkLoad: Promise<void> = Promise.resolve();
// (a scene's lazy impostor bakes: resolves once none is waiting)
let impReady: (() => Promise<void>) | null = null;
function regrow() {
  if (sceneOn) { buildScene(); return; }
  const t0 = performance.now();
  const geometry = grow(work);
  growMs = performance.now() - t0;
  triangles = geometry.stats.triangles;
  if (stage) {
    const old = plant;
    plant = createPlant(geometry, work, { mesh: meshPacks.get(meshName(work)) });
    // (the scanned bark pack, from the studio's own assets (vite's public folder is assets/), put on when it arrives;
    // the procedural bark shows until then. A ?shot waits for it before its screenshot.)
    const pack = work.surface.barkPack, mine = plant;
    // (an impostor wears the plant's bark pack: one named and not yet here is waited for, then the impostor baked)
    const waitPack = !!pack && pack !== 'none' && !barkPacks.has(pack) && (impostorOn || lodAt.length > 0);
    if (pack && pack !== 'none') barkLoad = loadBarkPack(`${import.meta.env.BASE_URL}bark`, pack).then((p) => {
      if (p) barkPacks.set(pack, p);
      if (!p || plant !== mine) return;
      mine.setBark(p);
      if (waitPack) { showImpostor(); return pending; }
    }).then(() => {}).catch(() => {});
    // (the scanned leaf pack the recipe names, put on when it arrives over the painted atlas shown till then;
    // &leafpack=none keeps the painted one, for comparing. A ?shot waits for it too.)
    const leafPack = params.get('leafpack') === 'none' ? 'none' : work.foliage?.leafPack;
    if (leafPack && leafPack !== 'none') barkLoad = Promise.all([barkLoad, loadLeafPack(`${import.meta.env.BASE_URL}leaf`, leafPack).then((p) => { if (p && plant === mine) mine.setLeaf(p); }).catch(() => {})]).then(() => {});
    loadMeshes([meshName(work)], () => { if (plant === mine) regrow(); });
    if (scene.bare && plant.parts.leaves) plant.parts.leaves.visible = false;
    if (!waitPack) showImpostor();
    else { impostor?.dispose(); impostor = null; turned(plant); stage.setSpecimen(levels?.current() ?? plant); }
    leafFall?.dispose();
    leafFall = shot || motionOff() ? null : createLeafFall(plant, work);
    old?.dispose();
    sceneObj?.dispose(); sceneObj = null;
    stage.render();
  }
  refresh();
  sizeLater();
  document.body.classList.remove('growing');
}
/** The impostor (or levels of detail) for the plant on show, if asked for, put on the stage in its place. */
function showImpostor() {
  if (!stage || !plant) return;
  if (stage.gpu && (lodAt.length || impostorOn)) {
    const r = JSON.stringify(work), ahead = bakeAhead(work);
    pending = ahead.then((fresh) => { if (fresh && JSON.stringify(work) === r) showImpostor(); }).catch((e) => console.error(e));
    if (!bakeFor(work)) return;
  }
  const oldImp = impostor;
  impostor = null;
  if (lodAt.length) impostor = createLodPlant(work, { impostor: bakeFor(work) ?? undefined, distances: [0, ...lodAt], bark: packFor(work) });
  else if (impostorOn) {
    const b = bakeFor(work);
    if (b) {
      impostor = new ImpostorMesh(b, work);
      const r = JSON.stringify(work);
      impostorText = '';
      pending = atlasBytes(b).then((n) => {
        (window as unknown as { __impostor: unknown }).__impostor = { coverage: b.coverage, colourKB: n.colour / 1024, normalKB: n.normal / 1024, frames: b.frames, size: b.size };
        if (JSON.stringify(work) === r) { impostorText = `2 triangles · atlas ${Math.round((n.colour + n.normal) / 1024)} KB`; label(); }
      }).catch(() => {});
    }
  }
  stage.setSpecimen(turned(levels?.current() ?? impostor ?? plant));
  oldImp?.dispose();
  stage.render();
}
// A scene: built from its recipe and the plant files, put on the stage in place of the plant.
let sceneError = '';
function buildScene() {
  const sc = sceneOn!;
  const t0 = performance.now();
  let next: Scene | null = null;
  sceneError = '';
  try {
    // (a scene's `season` is every one of its plants' season: createScene puts it on each recipe)
    next = createScene(sc, { resolve: (id) => fileOf(id), tier: sceneOpts.tier, density: sceneOpts.density, mesh: Object.fromEntries(meshPacks) });
  } catch (err) {
    sceneError = (err as Error).message;
    toast(sceneError);
  }
  growMs = performance.now() - t0;
  if (next && stage) {
    const old = sceneObj;
    sceneObj = next;
    // (the scanned bark packs the scene's plants name, put on as they arrive; procedural till then. A ?shot waits.)
    const mine = next;
    barkLoad = Promise.all(next.barkPacks.map((n) => loadBarkPack(`${import.meta.env.BASE_URL}bark`, n).then((p) => { if (p && sceneObj === mine) mine.setBark({ [n]: p }); }).catch(() => {}))).then(() => {});
    // (and the leaf packs its plants name, and its ground pack, the same way)
    const leafOff = params.get('leafpack') === 'none', ground = params.get('ground') === 'none' ? null : next.groundPack;
    barkLoad = Promise.all([barkLoad,
      ...(leafOff ? [] : next.leafPacks).map((n) => loadLeafPack(`${import.meta.env.BASE_URL}leaf`, n).then((p) => { if (p && sceneObj === mine) mine.setLeaf({ [n]: p }); }).catch(() => {})),
      ground && loadGroundPack(`${import.meta.env.BASE_URL}ground`, ground).then((t) => { if (sceneObj === mine) mine.setGround(t); }).catch(() => {}),
    ]).then(() => {});
    // (the shipped meshes its plants name: the scene is built again once they are here)
    loadMeshes(sc.items.map((i) => meshName(typeof i.plant === 'string' ? fileOf(i.plant) : (i.plant as { from?: string }).from ? { structure: { ...fileOf((i.plant as { from: string }).from)?.structure, ...(i.plant as { structure?: object }).structure } } : i.plant)), () => { if (sceneObj === mine) buildScene(); });
    // (a scene that asks for impostors: its far trees and bushes drawn as instanced impostors, each baked once the
    // camera first needs it and after the bark packs are here)
    impReady = sc.impostors ? addImpostors(next, stage.renderer, { beyond: sc.impostors.behind != null ? (eye) => eye.length() + sc.impostors!.behind! : sc.impostors.beyond ?? Infinity, nearest: sceneOpts.tier === 'phone', after: barkLoad }).ready : null;
    // (off a ?shot, the scene is held hidden till its packs are here (a second and a half at most) and its shaders are
    // compiled without holding the page (KHR_parallel_shader_compile): a first draw would otherwise wait on them)
    if (!shot) {
      next.visible = false;
      const show = () => { if (sceneObj === mine) { mine.visible = true; stage.render(); } };
      Promise.race([barkLoad, new Promise((r) => setTimeout(r, 1500))]).then(() => sceneObj === mine ? stage.renderer.compileAsync(mine, stage.camera, stage.scene) : null).then(show, show);
    }
    stage.setSpecimen(turned(next));
    old?.dispose();
    leafFall?.dispose(); leafFall = null;
    plant?.dispose(); plant = null;
    impostor?.dispose(); impostor = null;
    stage.render();
  } else next?.dispose();
  refresh();
  document.body.classList.remove('growing');
}
/** The bytes it takes to send a scene: its file plus each plant recipe it names, minimal JSON. */
function sceneBytes(sc: SceneRecipe) {
  const ids = new Set<string>();
  for (const it of [...sc.items, ...(sc.ground ? [sc.ground] : [])]) {
    const p = (it as { plant?: unknown }).plant ?? 'lawn';
    const id = typeof p === 'string' ? p : (p as { from?: string }).from;
    if (id) ids.add(id);
  }
  let n = new Blob([JSON.stringify(sc)]).size;
  for (const id of ids) { const r = fileOf(id); if (r) n += new Blob([minimalJson(normalise(r))]).size; }
  return n;
}

const queue = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; regrow(); }); } };

/** Everything that follows the recipe: inspector values, the list's selection, the label and the address. */
function refresh() {
  levels?.sync();
  if (!sceneOn) inspector.sync(work);
  for (const b of document.querySelectorAll<HTMLButtonElement>('.item')) {
    const on = b.dataset.id === (sceneOn ? sceneOn.id : work.id) && 'scene' in b.dataset === !!sceneOn;
    b.setAttribute('aria-current', String(on));
    if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  label();
  if (sceneOn) {
    const home = sceneOf(sceneOn.id)!;
    const q = new URLSearchParams(biomeFill?.id === sceneOn.id ? { biome: biomePack!.id, r: String(biomeFill.radius), seed: String(sceneOn.seed), ...(params.has('season') ? { season: params.get('season')! } : {}) } : { scene: sceneOn.id });
    if (sceneOn.seed !== home.seed) q.set('seed', String(sceneOn.seed));
    if (sceneOn.radius !== home.radius) q.set('radius', String(sceneOn.radius));
    if (sceneOpts.density !== 1) q.set('density', String(sceneOpts.density));
    if (sceneOpts.tier !== (phoneLike ? 'phone' : 'desktop') || (shot && sceneOpts.tier === 'phone')) q.set('tier', sceneOpts.tier);
    if (scene.light !== 'studio') q.set('light', scene.light);
    if (shot) q.set('shot', '');
    if (scene.fps) q.set('fps', '');
    if (scene.museum) q.set('museum', '');
    if (zoom > 1) q.set('zoom', String(zoom));
    if (turn) q.set('turn', params.get('turn')!);
    // (T-1130: the renderer kept in the address, so a reload, or Vite's after an edit, draws by the same one)
    if (gpuOn) q.set('gpu', '');
    history.replaceState(null, '', `?${q}`.replace(/=(&|$)/g, '$1'));
    return;
  }
  const q = new URLSearchParams({ plant: work.id });
  if (work.seed !== base.seed) q.set('seed', String(work.seed));
  if (scene.light !== 'studio') q.set('light', scene.light);
  if (shot) q.set('shot', '');
  if (scene.fps) q.set('fps', '');
  if (scene.bare) q.set('bare', '');
  if (impostorOn) q.set('impostor', '');
  if (scene.museum) q.set('museum', '');
  if (zoom > 1) q.set('zoom', String(zoom));
  if (turn) q.set('turn', params.get('turn')!);
  if (gpuOn) q.set('gpu', '');
  if (!shared || fileOf(work.id)) history.replaceState(null, '', `?${q}`.replace(/=(&|$)/g, '$1'));
}

// ---- edits ----
function commit(next: Recipe, key = '') { work = next; undoStack.push(clone(work), key, performance.now()); queue(); }
const edit = (where: Where, key: string, value: number | string | boolean) => {
  const next = clone(work) as unknown as Record<string, unknown>;
  if (where === 'root') next[key] = value; else (next[where] as Record<string, unknown>)[key] = value;
  commit(next as unknown as Recipe, `${where}.${key}`);
};
const setSeed = (n: number) => commit({ ...work, seed: n });
const randomise = () => (sceneOn ? sceneControls.setSeed(Math.floor(Math.random() * 4294967296)) : setSeed(Math.floor(Math.random() * 4294967296)));
// The Grow button: age from seedling to grown over about six seconds, one regrow a frame (a tree grows in about
// 20 ms); under reduced motion it goes straight to grown. Any edit meanwhile stops it.
let growRun = 0;
const growUp = () => {
  const id = ++growRun, t0 = performance.now();
  const step = () => {
    if (id !== growRun) return;
    const a = motionOff() ? 1 : Math.min(1, (performance.now() - t0) / 6000);
    if (a < 1) { work = { ...work, age: a }; regrow(); inspector.sync(work); requestAnimationFrame(step); } else { commit({ ...work, age: 1 }, 'root.age'); inspector.sync(work); }
  };
  step();
};
const reset = () => { commit(clone(fileOf(work.id) ? normalise(fileOf(work.id)) : base)); toast('Recipe reset'); };
const undo = (redo = false) => { work = clone(redo ? undoStack.redo() : undoStack.undo()); queue(); };
// Switching plants: the old one stays on the stage (no empty flash) with a thin line sweeping across the top while the
// new one grows, which is held back two frames so the line is drawn first. The camera keeps its view.
// The inspector is rebuilt for the chosen plant at once (sync alone keeps the old kind's fields), and the held-back
// regrow carries a selection token: one asked for by an earlier pick, overtaken by a quick second click, is dropped.
const picks = selections();
function choose(id: string, asScene = !fileOf(id)) {
  const sc = asScene ? sceneOf(id) : undefined, f = fileOf(id);
  if (!sc && !f) return;
  // (a ?shot holds the stage still for screenshots: no turning, zoom, wind or pointer. Choosing another plant by hand
  // means the visitor wants the live studio, so the page is opened afresh without the flag instead of staying frozen)
  if (shot) { location.search = `?${sc ? 'scene' : 'plant'}=${encodeURIComponent(id)}`; return; }
  if (sc) { sceneOn = structuredClone(sc); inspector.renderScene(sceneControls); }
  else { sceneOn = null; base = normalise(f); work = clone(base); undoStack.reset(clone(work)); inspector.render(work); }
  document.body.classList.add('growing');
  queued = true;
  const pick = picks.next();
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!picks.current(pick)) return; queued = false; regrow(); }));
}
const setLight = (l: Lighting) => { scene.light = l; stage?.setLighting(l); refresh(); };
let windBefore = scene.wind || 0.35;
const toggleWind = () => {
  if (scene.wind > 0) { windBefore = scene.wind; scene.wind = 0; } else scene.wind = windBefore;
  stage?.setWind(scene.wind);
  if (sceneOn) inspector.renderScene(sceneControls); else inspector.sync(work);
  toast(scene.wind > 0 ? 'Wind on' : 'Wind off');
};

// ---- the inspector, top bar and palette ----
const inspector = createInspector($('panel'), {
  edit: (w, k, v) => { growRun++; edit(w, k, v); }, randomise, reset, setSeed, grow: growUp,
  impostor: { get on() { return impostorOn; }, set: (v: boolean) => { impostorOn = v; regrow(); } },
  scene: {
    get wind() { return scene.wind; }, get light() { return scene.light; }, get brush() { return scene.brush; }, lights: LIGHTINGS,
    setWind: (v) => { scene.wind = v; stage?.setWind(v); },
    setLight: (v) => setLight(v as Lighting),
    setBrush: (v) => { scene.brush = v; stage?.setBrushEnabled(v); },
  },
});
// The scene panel's controls: each change rebuilds the scene (a few hundred milliseconds), at most once a frame.
const sceneControls = {
  get seed() { return sceneOn?.seed ?? 0; }, get radius() { return sceneOn?.radius ?? 3; },
  get density() { return sceneOpts.density; }, get tier() { return sceneOpts.tier as string; }, tiers: TIERS,
  setSeed: (n: number) => { if (sceneOn) { sceneOn.seed = n; inspector.renderScene(sceneControls); queue(); } },
  randomise: () => randomise(),
  setRadius: (v: number) => { if (sceneOn) { sceneOn.radius = v; queue(); } },
  setDensity: (v: number) => { sceneOpts.density = v; queue(); },
  setTier: (v: string) => { sceneOpts.tier = v === 'phone' ? 'phone' : 'desktop'; queue(); },
};
if (sceneOn) inspector.renderScene(sceneControls); else inspector.render(work);

const doCopyRecipe = async () => toast((await copy(sceneOn ? JSON.stringify(sceneOn, null, 2) : minimalJson(work, 2))) ? (sceneOn ? 'Scene copied' : 'Recipe copied') : 'Could not copy');
const doShare = async () => toast((await copy(sceneOn ? location.href : shareUrl(work, location.href))) ? 'Link copied' : 'Could not copy');
const doCopyCode = async () => { if (sceneOn) { toast('Code for scenes is to come'); return; } toast((await copy(codeSnippet(work))) ? 'Code copied' : 'Could not copy'); };
$('stage').append(topBar([
  { label: 'Copy recipe', icon: 'copy', run: doCopyRecipe, title: 'Copy the recipe as JSON (only what differs from the defaults)' },
  { label: 'Share', icon: 'link', run: doShare, title: 'Copy a link that holds this recipe' },
  { label: 'Copy code', icon: 'code', run: doCopyCode, title: 'Copy a snippet that grows this plant' },
  { label: 'Export GLB', icon: 'down', title: 'Download the plant as a GLB file, for game engines and 3D tools', run: () => exporter.toggle(), key: 'export' },
  // (the grounds page's door: not in a ?shot page, where a button more would move every plant's screenshot, as the level switch is)
  ...(shot ? [] : [{ label: 'Grounds', icon: 'ground' as const, run: () => { location.href = 'ground.html'; }, title: 'The grown grounds: meadows, woods, shores and sea floors to walk on', key: 'grounds' }]),
  { label: 'Museum', icon: 'museum', run: () => setMuseum(!scene.museum), title: 'Museum view: only the plant and its label (F)', key: 'museum' },
  { label: 'Shortcuts', icon: 'help', run: () => shortcuts.toggle(), title: 'Keyboard shortcuts (?)', key: 'shortcuts' },
]));
// (T-1130: the renderer switch, a link to this same address with &gpu added or taken away, so the two renderers can be
// flipped between without editing the address; the one drawing now is marked. Not in a ?shot page: a control more
// would move every screenshot)
if (!shot) {
  const q = new URLSearchParams(location.search);
  // (in the live demo's build WebGPU is the default, so going to WebGL takes &webgl and coming back drops it)
  const demo = import.meta.env.VITE_GPU_DEFAULT === '1';
  if (gpuOn) { q.delete('gpu'); if (demo) q.set('webgl', ''); } else { q.delete('webgl'); q.set('gpu', ''); }
  const href = `${location.pathname}?${q.toString().replace(/(gpu|webgl)=(&|$)/g, '$1$2')}${location.hash}`;
  const a = el('a', { className: 'chip renderer', href, title: gpuOn ? 'Drawn by WebGPU: switch to WebGL' : 'Drawn by WebGL: switch to WebGPU' });
  a.setAttribute('data-renderer', '');
  a.innerHTML = `<span${gpuOn ? '' : ' aria-current="true"'}>WebGL</span> | <span${gpuOn ? ' aria-current="true"' : ''}>WebGPU</span>`;
  $('stage').querySelector('.topbar')?.append(a);
}
const shortcuts = createShortcuts();
const exporter = createExportPopover($('stage'), () => work, toast, (r) => bakeFor(r), levels ? (o?: { cards?: boolean }) => levels.bakeNow(o) : undefined,
  // (T-990: a scene exports as one GLB, its dressed rocks with their tide paint and belts baked)
  () => (sceneOn && sceneObj ? { obj: sceneObj, id: sceneOn.id } : null));

const toggleBare = () => { if (sceneOn) return; scene.bare = !scene.bare; if (plant?.parts.leaves) plant.parts.leaves.visible = !scene.bare; stage?.render(); refresh(); };
let stopFps = () => {};
function setFps(on: boolean) {
  scene.fps = on;
  stopFps();
  if (!on || !stage) return;
  const out = el('div', { className: 'fps', textContent: '-- fps' });
  $('stage').append(out);
  let was = stage.drawn, at = performance.now();
  const timer = setInterval(() => {
    const now = performance.now(), n = stage.drawn;
    const st = stage.stats();
    out.textContent = `${Math.round(((n - was) * 1000) / (now - at))} fps · ${fmt.format(st.triangles)} tris · ${st.calls} calls`;
    was = n; at = now;
  }, 500);
  stopFps = () => { clearInterval(timer); out.remove(); stopFps = () => {}; };
}
const palette = createPalette((): Command[] => [
  ...scenes.map((sc): Command => ({ id: sc.id, title: sc.name, group: 'Scene', hint: 'scene', run: () => choose(sc.id, true) })),
  ...entries.map(({ recipe }): Command => ({ id: recipe.id, title: recipe.name, group: 'Plant', hint: recipe.kind, run: () => choose(recipe.id) })),
  ...LIGHTINGS.map((l, i): Command => ({ id: `light-${l}`, title: `Lighting: ${l}`, group: 'Light', hint: String(i + 1), run: () => setLight(l) })),
  { id: 'randomise', title: 'Randomise seed', group: 'Action', hint: 'R', run: randomise },
  { id: 'reset', title: "Reset to the plant's recipe", group: 'Action', run: reset },
  { id: 'copy-recipe', title: 'Copy recipe', group: 'Action', run: doCopyRecipe },
  { id: 'share', title: 'Share link', group: 'Action', run: doShare },
  { id: 'copy-code', title: 'Copy code', group: 'Action', run: doCopyCode },
  { id: 'export-glb', title: 'Export GLB', group: 'Action', run: () => { if (!exporter.isOpen) exporter.toggle(); } },
  ...(levels?.commands() ?? []),
  { id: 'bare', title: scene.bare ? 'Show leaves' : 'Show bare branches', group: 'Action', hint: 'B', run: toggleBare },
  { id: 'wind', title: scene.wind > 0 ? 'Turn the wind off' : 'Turn the wind on', group: 'Action', hint: 'W', run: toggleWind },
  { id: 'museum', title: scene.museum ? 'Leave the museum view' : 'Museum view', group: 'Action', hint: 'F', run: () => setMuseum(!scene.museum) },
  { id: 'shortcuts', title: 'Keyboard shortcuts', group: 'Action', hint: '?', run: () => shortcuts.open() },
  { id: 'fps', title: scene.fps ? 'Hide frames per second' : 'Show frames per second', group: 'Action', run: () => { setFps(!scene.fps); refresh(); } },
  { id: 'undo', title: 'Undo', group: 'Action', hint: '⌘Z', run: () => undo() },
  { id: 'redo', title: 'Redo', group: 'Action', hint: '⇧⌘Z', run: () => undo(true) },
]);

// ---- the list, grouped by kind ----
const list = $('list');
const kindsShown = KINDS.filter((k) => entries.some((e) => e.recipe.kind === k));
if (scenes.length) {
  list.append(el('p', { className: 'kind' }, 'Scenes', el('span', { textContent: String(scenes.length) })));
  for (const sc of scenes) {
    const b = el('button', { className: 'item', textContent: sc.name, title: sc.name, type: 'button' });
    b.dataset.id = sc.id;
    b.dataset.scene = '';
    b.addEventListener('click', () => choose(sc.id, true));
    list.append(b);
  }
}
if (biomes.length) {
  list.append(el('p', { className: 'kind' }, 'Biomes', el('span', { textContent: String(biomes.length) })));
  for (const bm of biomes) {
    const b = el('button', { className: 'item', textContent: bm.name, title: bm.about ?? bm.name, type: 'button' });
    b.dataset.id = `${bm.id}-fill`;
    b.dataset.scene = '';
    b.addEventListener('click', () => { location.search = `?biome=${bm.id}`; });
    list.append(b);
  }
}
for (const kind of KINDS) {
  const mine = entries.filter((e) => e.recipe.kind === kind);
  list.append(el('p', { className: 'kind' }, KIND_NAMES[kind], ...(mine.length ? [el('span', { textContent: String(mine.length) })] : [])));
  if (!mine.length && kindsShown.length < KINDS.length) list.append(el('p', { className: 'empty', textContent: 'To come' }));
  for (const { recipe } of mine) {
    const b = el('button', { className: 'item', textContent: recipe.name, title: recipe.name, type: 'button' });
    b.dataset.id = recipe.id;
    b.addEventListener('click', () => choose(recipe.id));
    list.append(b);
  }
}
// Type to filter: the letters in the name or kind (or, from three letters, in order in the name); kinds with no match are hidden, and Enter takes the first plant left.
const filterBox = $('filter') as HTMLInputElement;
const shownIds = () => [...list.querySelectorAll<HTMLElement>('.item:not([hidden])')].map((b) => b.dataset.id!);
function applyFilter() {
  const q = filterBox.value.trim();
  let any = false;
  for (const b of list.querySelectorAll<HTMLElement>('.item')) {
    const r = ('scene' in b.dataset ? undefined : fileOf(b.dataset.id!)) ?? sceneOf(b.dataset.id!);
    const hit = !q || (!!r && (`${r.name} ${r.kind}`.toLowerCase().includes(q.toLowerCase()) || (q.length > 2 && fuzzy(q, r.name) >= 0)));
    b.hidden = !hit;
    any ||= hit;
  }
  // (a kind's heading and its "To come" note show only while at least one of its plants does, or nothing is typed)
  for (const h of list.querySelectorAll<HTMLElement>('.kind, .empty')) {
    let n = h.nextElementSibling, has = false;
    while (n && !n.classList.contains('kind')) { if (n.classList.contains('item') && !(n as HTMLElement).hidden) has = true; n = n.nextElementSibling; }
    h.hidden = h.classList.contains('empty') ? !!q : !!q && !has;
  }
  $('none-found').hidden = any || !q;
}
filterBox.addEventListener('input', applyFilter);
filterBox.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { const id = shownIds()[0]; if (id) { choose(id); filterBox.blur(); } }
  else if (e.key === 'Escape') { filterBox.value = ''; applyFilter(); filterBox.blur(); }
  e.stopPropagation();
});
const step = (d: number) => {
  const ids = shownIds();
  if (!ids.length) return;
  const i = ids.indexOf(work.id);
  const next = i < 0 ? ids[d > 0 ? 0 : ids.length - 1] : ids[(i + d + ids.length) % ids.length];
  choose(next);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`.item[data-id="${next}"]`)?.focus({ preventScroll: true }));
};

// ---- the museum label: name, kind and seed, then live figures (cells keep their width: no layout shift) ----
const fmt = new Intl.NumberFormat('en');
const cells = new Map<string, HTMLElement>();
const title = el('h1'), sub = el('span');
const stats = el('dl', { className: 'stats' });
// (the figures shown: a plant's, or a scene's; rebuilt when the one changes to the other)
let cellsFor = '';
const PLANT_CELLS = ['Triangles', 'Draw calls', 'Recipe', 'GLB', 'Grow'], SCENE_CELLS = ['Triangles', 'Draw calls', 'Instances', 'Recipes', 'Build'];
function makeCells(keys: string[]) {
  cells.clear();
  stats.replaceChildren();
  for (const k of keys) {
    const dd = el('dd');
    cells.set(k, dd);
    stats.append(el('div', {}, el('dt', { textContent: k }), dd));
  }
}
$('label').append(el('div', { className: 'title', ariaLive: 'polite' }, title, sub), stats);
function label() {
  const s = stage?.stats().specimen;
  const put = (k: string, v: string) => { const c = cells.get(k)!; if (c.textContent !== v) c.textContent = v; };
  const want = sceneOn ? 'scene' : 'plant';
  if (cellsFor !== want) { cellsFor = want; makeCells(sceneOn ? SCENE_CELLS : PLANT_CELLS); }
  if (sceneOn) {
    const st = sceneObj?.stats;
    title.textContent = sceneOn.name;
    sub.textContent = `scene · seed ${sceneOn.seed} · ${sceneOpts.tier}${sceneError ? ` · ${sceneError}` : ''}`;
    put('Triangles', st ? fmt.format(st.triangles) : '–');
    put('Draw calls', st ? String(st.calls) : '–');
    put('Instances', st ? `${fmt.format(st.instances)} of ${st.grown} grown${st.impostors ? `, ${st.impostors} as impostors` : ''}` : '–');
    put('Recipes', `${fmt.format(sceneBytes(sceneOn))} B`);
    put('Build', shot ? '–' : `${Math.round(growMs)} ms`);
    return;
  }
  title.textContent = work.name;
  sub.textContent = `${work.kind} · seed ${work.seed}${meshPacks.has(meshName(work)) ? ' · fixed model (mesh pack)' : ''}${impostor ? ` · ${'levels' in impostor ? `level ${impostor.current}` : impostorText || 'impostor'}` : ''}`;
  put('Triangles', fmt.format(s?.triangles || triangles));
  put('Draw calls', s?.calls ? String(s.calls) : '–');
  put('Recipe', `${fmt.format(new Blob([minimalJson(work)]).size)} B`);
  put('GLB', shot ? '–' : glbShown === JSON.stringify(work) ? glbText : '…'); // (worked out when idle: see sizeLater)
  put('Grow', shot ? '–' : `${growMs < 10 ? growMs.toFixed(1) : Math.round(growMs)} ms`); // (a clock reading would differ run to run)
}

// The GLB size of the default export, worked out once the edits have settled and the page is idle (painting the
// pictures and compressing take a few hundred milliseconds), never per slider tick.
let glbShown = '', glbText = '…', glbTimer = 0;
function sizeLater() {
  if (shot) return;
  const key = JSON.stringify(work);
  if (key === glbShown) return;
  clearTimeout(glbTimer);
  glbTimer = window.setTimeout(() => {
    const idle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 0));
    idle(() => {
      const r = structuredClone(work), k = JSON.stringify(r);
      glbSize(r).then((text) => { if (JSON.stringify(work) === k) { glbShown = k; glbText = text; label(); } }).catch(() => {});
    });
  }, 800);
}

// ---- the museum view: both panels slide away; the plant, its pool of light and its label stay ----
function setMuseum(on: boolean) {
  scene.museum = on;
  document.body.classList.toggle('museum', on);
  for (const id of ['nav', 'inspector']) $(id).toggleAttribute('inert', on);
  $('museum-exit').hidden = !on;
  refresh();
  if (on) (document.activeElement as HTMLElement | null)?.blur?.();
}
$('stage').append(el('button', { className: 'chip', id: 'museum-exit', type: 'button', hidden: true, textContent: 'Leave museum view', title: 'Leave the museum view (F or Esc)', onclick: () => setMuseum(false) }));
$('museum-exit').addEventListener('pointerdown', (e) => e.stopPropagation());
if (scene.museum) setMuseum(true);

// ---- a hint on the first visit, gone with the first touch of the stage ----
const HINT_KEY = 'foliage.hint';
const hintSeen = () => { try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return false; } };
if (!shot && stage && !hintSeen()) {
  const coarse = matchMedia('(pointer: coarse)').matches;
  const hint = el('p', { className: 'hint', textContent: coarse ? 'Touch to push · Drag to turn · Pinch to come closer' : 'Move to light · Press to push · Drag to turn' });
  $('stage').append(hint);
  requestAnimationFrame(() => hint.classList.add('on'));
  const gone = () => {
    hint.classList.remove('on');
    setTimeout(() => hint.remove(), 600);
    try { localStorage.setItem(HINT_KEY, '1'); } catch { /* private mode: it will show again, harmlessly */ }
    $('stage').removeEventListener('pointerdown', gone);
    window.removeEventListener('pointermove', moved);
  };
  let travelled = 0, lastX = NaN, lastY = NaN;
  const moved = (ev: PointerEvent) => { // (a little real movement over the stage, not the pointer arriving)
    if (!(ev.target as HTMLElement).closest?.('#stage')) return;
    if (!Number.isNaN(lastX)) travelled += Math.hypot(ev.clientX - lastX, ev.clientY - lastY);
    lastX = ev.clientX; lastY = ev.clientY;
    if (travelled > 160) gone();
  };
  $('stage').addEventListener('pointerdown', gone);
  window.addEventListener('pointermove', moved);
  setTimeout(() => { if (hint.isConnected) gone(); }, 20000);
}

// ---- keys ----
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (/^(SELECT|TEXTAREA)$/.test(t.tagName) || (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range'));
document.addEventListener('keydown', (ev) => {
  const mod = ev.metaKey || ev.ctrlKey, k = ev.key.toLowerCase();
  if (mod && k === 'k') { ev.preventDefault(); palette.toggle(); return; }
  if (shortcuts.isOpen) return; // (the sheet answers to its own keys)
  if (palette.isOpen || typing(ev.target)) return;
  if (mod && (k === 'z' || k === 'y')) { ev.preventDefault(); undo(k === 'y' || ev.shiftKey); return; }
  if (mod || ev.altKey) return;
  if (ev.key === '?') { ev.preventDefault(); shortcuts.open(); }
  else if (ev.key === '/') { if (!scene.museum) { ev.preventDefault(); filterBox.focus(); } }
  else if (ev.key === 'Escape') { if (scene.museum) setMuseum(false); }
  else if (k === 'f') setMuseum(!scene.museum);
  else if (k === 'w') toggleWind();
  else if (k === 'b') toggleBare();
  else if (k >= '1' && k <= '4' && ev.key.length === 1) setLight(LIGHTINGS[Number(k) - 1]);
  else if (k === 'r') randomise();
  else if (k === 'j' || ev.key === 'ArrowDown') { if (!(ev.target as HTMLElement).closest?.('.inspector')) { ev.preventDefault(); step(1); } }
  else if (k === 'k' || ev.key === 'ArrowUp') { if (!(ev.target as HTMLElement).closest?.('.inspector')) { ev.preventDefault(); step(-1); } }
});
$('sheet').addEventListener('click', () => { const o = document.body.classList.toggle('sheet-open'); $('sheet').setAttribute('aria-expanded', String(o)); });

if (!stage) $('stage').append(el('p', { className: 'none', textContent: `This browser cannot draw ${gpuOn ? 'WebGPU' : 'WebGL'}, so the plant is not shown. The recipes are still listed.` }));
if (!entries.length) $('stage').append(el('p', { className: 'none', textContent: 'No plants yet: add plants/<kind>/<id>/recipe.json.' }));
regrow();
if (scene.fps) setFps(true);
// (the label's draw calls are only known once a frame is drawn)
if (!shot) setInterval(label, 1000);
// (for the gate's screenshot: the first frame is drawn)
requestAnimationFrame(async () => {
  await pending;
  await barkLoad;
  stage?.render();
  // (a scene with impostors bakes them lazily, as the drawn frames ask: drawn again till none is waiting; then one
  // more frame, for it shares its plants out by the camera as it draws, so its figures follow)
  for (let i = 0; i < 2 && impReady; i++) { await impReady(); stage?.render(); }
  await new Promise((r) => requestAnimationFrame(r));
  stage?.render();
  label();
  (window as unknown as { __ready: boolean }).__ready = true;
});
// (T-929, for the gate: window.__show(id) puts another plant or scene on this ?shot page in place, as a fresh load of
// ?plant=<id>&shot (or with asScene, ?scene=<id>&shot) would show it, and resolves once its still frame is drawn, by the same steps as the first frame's
// above. The graphics context and its compiled shaders carry over from one to the next, which is what makes the gate's
// screenshot pass fast; `npm run gate -- --reload` shoots every page fresh instead, to check that nothing else does.
// Only a page whose address holds nothing but plant (or scene) and shot gets it, as only that is what a fresh load is compared to.)
if (shot && stage && !location.hash && [...params.keys()].every((k) => k === 'plant' || k === 'scene' || k === 'shot')) (window as unknown as { __show: (id: string, asScene?: boolean) => Promise<boolean> }).__show = async (id: string, asScene = !fileOf(id)) => {
  const sc = asScene ? sceneOf(id) : undefined, f = fileOf(id);
  if (!sc && !f) return false;
  (window as unknown as { __ready: boolean }).__ready = false;
  // (every scrolled box back to its start, as on a fresh page, before the list scrolls the chosen item into view)
  for (const e of [document.scrollingElement, ...document.querySelectorAll('*')]) if (e && (e.scrollTop || e.scrollLeft)) { e.scrollTop = 0; e.scrollLeft = 0; }
  impReady = null as typeof impReady; // (a plant has no impostors to wait for; regrow does not clear a scene's)
  if (sc) { sceneOn = structuredClone(sc); inspector.renderScene(sceneControls); }
  else { sceneOn = null; base = normalise(f); work = clone(base); undoStack.reset(clone(work)); inspector.render(work); }
  // (a plant's frames before the last are not drawn on the graphics card, only stepped (frame callbacks, figures): its
  // still picture depends on nothing but what is on the stage when the last is drawn, and in the gate's software renderer
  // each drawn frame of a dense plant costs seconds. A scene's are all drawn: its impostors are baked as frames ask.)
  const gl3 = stage.renderer, draw = gl3.render;
  if (!sc) gl3.render = () => {};
  try {
    regrow();
    await new Promise((r) => requestAnimationFrame(r));
    await pending;
    await barkLoad;
    stage.render();
    for (let i = 0; i < 2 && impReady; i++) { await impReady(); stage.render(); }
    await new Promise((r) => requestAnimationFrame(r));
  } finally { gl3.render = draw; }
  stage.render();
  label();
  (window as unknown as { __ready: boolean }).__ready = true;
  return true;
};
