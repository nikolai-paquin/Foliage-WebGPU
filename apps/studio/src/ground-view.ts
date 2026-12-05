// The grown-ground page (T-974): the grounds under grounds/<id>/ground.json, each baked from its own plants and
// walked at eye height over rolling land, as Crag's "Stone ground" page does for stone. A list on the left (keys 1 to 9,
// [ and ] step through them), the ground in the middle (space stops and starts the walk, drag to look round), its
// settings on the right, live, with what it costs, and Export maps (.zip): the four pictures and the JSON file in
// Crag's format, with the ground.json.
//
//   /ground.html?ground=<id>          the ground (default the first)
//     &at=<x>,<z> &head=<deg> &pitch=<deg> &eye=<m>   where the camera stands and looks (eye height above ground)
//     &walk=<m/s> &t=<s>               the walk's speed (default 1.2; 0 stands still) and the frame at time t
//     &view=top|tile &up=<m>             from 12 m (or up) straight above; or the floor's colour picture tiled 3 x 3 with the
//                                       normal, orm and height pictures beside it
//     &beside                           flat land; a row of the detailed plants the ground is made of in a gap in it
//     &quality=<0.25..1> &size=<1024|2048> &radius=<m>
//     &bench=<frames>                   GPU time of the frame with the ground against the same frame without it
//                                       (&raf each frame on its own animation frame; &noheads the grass's seed heads hidden)
//     &w= &h= &pr=  the canvas (default the window at 1)   &bare  no list or panel   &nofog
//     &gpu                              drawn by three.js's WebGPURenderer and the TSL materials (T-1115): the floor's
//                                       bake, the floor, the grass and the flecks ported; where WebGPU is missing a
//                                       message, nothing drawn, and window.__ready all the same
// window.__ground: what was baked and measured (seam ratios, mean colours, stats); window.__ground.exportZip() the
// .zip's bytes; window.__frame(t) draws the frame at time t; window.__bake(recipe, options) bakes the floor again
// from an edited recipe (window.__groundRecipe the one shown), to compare the two renderers' bakes (T-1146).
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { groundAbout, groundFiles, seamRatio, validateGround, zipStore, type GroundRecipe } from '@foliage/core/ground';
import { addOns, createPlant } from '@foliage/three';
import { bakeGround, createGroundCover, type BakedGround, type GroundCover } from '@foliage/three/ground';
import { fieldGroundColour } from '@foliage/three/field';
import { scatter } from '@foliage/core/world';
import { createForest, type Forest, type ForestSpecies } from '@foliage/three/world';
import { grow } from '@foliage/core';
import { el as mk, enumRow, groupIn, sliderRow } from './controls';
import { topBar } from './ui';

const params = new URLSearchParams(location.search);
const W = window as unknown as Record<string, unknown>;
const num = (k: string, d: number) => (params.has(k) && params.get(k) !== '' ? Number(params.get(k)) : d);
const plantFiles = import.meta.glob('../../../plants/*/*/recipe.json', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const groundFilesRaw = import.meta.glob('../../../grounds/*/ground.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const GROUNDS: GroundRecipe[] = Object.values(groundFilesRaw).map((t) => JSON.parse(t) as GroundRecipe).sort((a, b) => a.name.localeCompare(b.name));
const recipeCache = new Map<string, Recipe>();
async function loadRecipes(ids: string[]) {
  for (const id of ids) {
    if (recipeCache.has(id)) continue;
    const key = Object.keys(plantFiles).find((k) => k.endsWith(`/${id}/recipe.json`));
    if (key) recipeCache.set(id, JSON.parse(await plantFiles[key]()) as Recipe);
  }
  // (litter, logs and the other add-on kinds need the add-on loaded before they can be read or grown)
  if (ids.some((id) => ['rock', 'log', 'fungus', 'litter', 'palm', 'bamboo', 'succulent', 'vine', 'aquatic'].includes(recipeCache.get(id)?.kind ?? ''))) await import('@foliage/three/extras');
}
const recipeOf = (id: string) => (dropped.has(id) ? undefined : recipeCache.get(id));
const idsOf = (g: GroundRecipe) => [...g.floor.litter.map((s) => s.id), ...(g.cover?.grass ?? []).map((s) => s.id), ...(g.stood ?? []).map((s) => s.id)];
// (T-980, &drop=<id>[,<id>]: those recipes withheld, to see a ground drawn without them)
const dropped = new Set((params.get('drop') ?? '').split(',').filter(Boolean));

const flat = params.has('beside') || params.has('flat');
const gpuOn = params.has('gpu');
/** A plain colour as the page's clear colour: under &gpu the clear colour reaches the canvas unconverted (the renderer's
 * output is left linear, tsl/output.ts), so it is given in sRGB numbers there; fog keeps the linear colour. */
const backdrop = (c: THREE.Color) => (gpuOn ? c.clone().convertLinearToSRGB() : c);
/** The land: long low swells and a hollow (y metres); a shore along z = -24 + 6 sin(x / 17) for the `shore` mask. */
function heightAt(x: number, z: number) {
  if (flat) return 0;
  return 1.6 * Math.sin(x * 0.045 + 0.6) * Math.cos(z * 0.038) + 0.7 * Math.sin((x * 0.7 + z) * 0.09) + 0.25 * Math.sin(x * 0.21 + 1.3) * Math.sin(z * 0.19);
}
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const masks: Record<string, (x: number, z: number) => number> = {
  shore: (x, z) => 1 - smooth(1.5, 5, Math.abs(z - (-24 + 6 * Math.sin(x / 17)))),
  wet: (x, z) => 1 - smooth(-1.2, 0.2, heightAt(x, z)),
  dry: (x, z) => smooth(0, 1.4, heightAt(x, z)),
  shade: (x, z) => smooth(-0.2, 0.6, Math.sin(x * 0.08) * Math.sin(z * 0.07 + 1)),
  // (T-978: the land's hollows, where litter drifts and water stands)
  hollow: (x, z) => 1 - smooth(-1.4, -0.3, heightAt(x, z)),
};
// (&beside: a 10 x 4 m gap in the cover where the detailed plants stand in a row)
const besideMask = (x: number, z: number) => (x > -1 && x < 11 && Math.abs(z) < 2.5 ? 0 : 1);

const toast = (t: string) => { const el = document.getElementById('toast')!; el.textContent = t; el.style.display = 'block'; setTimeout(() => (el.style.display = 'none'), 2200); };

async function pngOf(rgba: Uint8Array, size: number): Promise<Uint8Array> {
  const c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
  const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function main() {
  const ORDER0 = ['Fields', 'Open land', 'Woods', 'Wet', 'Shore', 'Gardens', 'Under water'];
  GROUNDS.sort((a, b) => ((ORDER0.indexOf(a.group ?? '') + 99) % 99) - ((ORDER0.indexOf(b.group ?? '') + 99) % 99) || a.name.localeCompare(b.name));
  if (params.has('bare') || params.has('bench') || params.get('view') === 'tile') { document.body.classList.add('bare'); document.getElementById('info')!.style.display = 'none'; }
  const bare = document.body.classList.contains('bare');
  // (the stage is the middle column, so its canvas takes the space between the list and the panel and follows it when the
  // window changes; the bare pages, and &w= &h=, keep the window's size or the one asked for, as measurements need)
  const stageEl = document.getElementById('stage')!, fit = !bare && !params.has('w') && !params.has('h');
  const w = num('w', fit ? stageEl.clientWidth : innerWidth), h = num('h', fit ? stageEl.clientHeight : innerHeight), pr = num('pr', 1);
  // (&gpu: three.js's WebGPURenderer, loaded only then; the ground's materials come from the TSL hooks once registerGPU
  // and registerGroundGPU have run, and any classic material left is swapped for its plain node stand-in by adoptPlain.
  // Where WebGPU is missing: a message and nothing drawn, never a throw.)
  let gpuMod: typeof import('@foliage/three/gpu') | null = null;
  let renderer: THREE.WebGLRenderer;
  if (gpuOn) {
    gpuMod = await import('@foliage/three/gpu');
    const { WebGPURenderer } = await import('three/webgpu');
    let r: InstanceType<typeof WebGPURenderer> | null = null;
    try {
      if (await gpuMod.webgpuAvailable()) {
        r = new WebGPURenderer({ antialias: true, powerPreference: 'high-performance', trackTimestamp: params.has('bench') });
        await r.init();
        if (!(r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) { r.dispose(); r = null; }
      }
    } catch { r = null; }
    if (!r) {
      document.getElementById('info')!.textContent = 'This browser cannot draw WebGPU, so the ground is not shown.';
      W.__gpu = false; W.__ready = true;
      return;
    }
    gpuMod.ownOutput(r);
    gpuMod.registerGPU();
    (await import('@foliage/three/gpu')).registerGroundGPU();

    W.__gpu = true;
    renderer = r as unknown as THREE.WebGLRenderer;
  } else renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, pr)); renderer.setSize(w, h);
  // (under &gpu the renderer stays without tone mapping: each node material tone-maps its own output, tsl/output.ts)
  if (!gpuMod) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.getElementById('stage')!.appendChild(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, w / h, 0.05, 600);
  const hemi = new THREE.HemisphereLight('#c4d6e8', '#4a4232', 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff1dc', 2.6);
  sun.position.set(-30, 45, 25);
  scene.add(sun, sun.target);
  const info = document.getElementById('info')!;
  if (fit) new ResizeObserver(() => { const cw = stageEl.clientWidth, ch = stageEl.clientHeight; if (cw && ch) { renderer.setSize(cw, ch); camera.aspect = cw / ch; camera.updateProjectionMatrix(); } }).observe(stageEl);
  // (the footer under the stage, as the studio's: the ground's name, then its figures in the studio's label and value style)
  const infoTitle = mk('div', { className: 'title' }), infoStats = mk('dl', { className: 'stats' });
  // (each figure is written only when it has changed, as the studio's label does; the frame time is smoothed and moves
  // the figure at most four times a second and only by half a millisecond or more)
  const cellOf = new Map<string, HTMLElement>();
  const put = (k: string, v: string) => { const c = cellOf.get(k)!; if (c.textContent !== v) c.textContent = v; };
  if (!bare) {
    for (const [k, w] of [['Frame', 7], ['Draw calls', 3], ['Triangles', 6], ['Plants stood', 3], ['Floor', 17], ['Mode', 8]] as const) {
      const dd = mk('dd', { textContent: '–' }); dd.style.minWidth = `${w}ch`; cellOf.set(k, dd);
      infoStats.append(mk('div', {}, mk('dt', { textContent: k }), dd));
    }
    info.replaceChildren(infoTitle, infoStats);
  }
  let shownMs = -1, shownAt = 0, smoothMs = 0;
  // (the stage's fill, rim and spot, which the medium also tints: not in this page's scene)
  const spare = [new THREE.DirectionalLight(), new THREE.DirectionalLight(), new THREE.SpotLight()];
  const causticT = { value: 0 };

  let current = Math.max(0, GROUNDS.findIndex((g) => g.id === params.get('ground')));
  let edited: GroundRecipe = structuredClone(GROUNDS[current]);
  let cover: GroundCover | null = null, baked: BakedGround | null = null, extra: THREE.Object3D | null = null, building = false;
  let forest: Forest | null = null;
  const treeBakes: { dispose(): void }[] = [], feet: number[] = [], clearedAt = new THREE.Vector3(1e9, 0, 0);
  let quality = num('quality', 1), size = num('size', 0);
  let walking = num('walk', 1.2) > 0;
  const speed = num('walk', 1.2) || 1.2;
  const at = (params.get('at') ?? '0,6').split(',').map(Number);
  let head = (num('head', -90) * Math.PI) / 180, pitch = (num('pitch', -8) * Math.PI) / 180;
  const eyeH = num('eye', 1.6);
  const pos = new THREE.Vector2(at[0], at[1]);
  // (T-993: a crop in rows wider than half a metre (maize) is walked down the middle of a gap between two rows, along
  // them, as one walks a maize field; with &edge from 4 m outside the crop, which begins at the line through the
  // walk's start across the rows, looking into it along a gap)
  const rows0 = GROUNDS[current].cover?.rows;
  if (rows0 && rows0.spacing >= 0.5 && !params.has('at')) {
    const a = (rows0.angle * Math.PI) / 180, nx = -Math.sin(a), nz = Math.cos(a), across = pos.x * nx + pos.y * nz;
    const gap = (Math.floor(across / rows0.spacing) + 0.5) * rows0.spacing - across;
    pos.set(pos.x + nx * gap, pos.y + nz * gap);
    if (!params.has('head')) head = a;
    if (params.has('edge')) pos.set(pos.x - Math.cos(head) * 4, pos.y - Math.sin(head) * 4);
  }
  const edgeAt = pos.clone().addScaledVector(new THREE.Vector2(Math.cos(head), Math.sin(head)), 4), edgeDir = new THREE.Vector2(Math.cos(head), Math.sin(head));
  const edgeMask = (x: number, z: number) => smooth(-0.1, 0.1, (x - edgeAt.x) * edgeDir.x + (z - edgeAt.y) * edgeDir.y);
  masks.edge = edgeMask;
  let walked = 0;

  const measure = (g: GroundRecipe, b: BakedGround) => {
    const grass = g.cover?.grass ?? [], total = grass.reduce((s, x) => s + x.share, 0) || 1, far = new THREE.Color(0, 0, 0);
    for (const s of grass) { const r = recipeOf(s.id); if (r) far.add(fieldGroundColour(normalise(r)).multiplyScalar(s.share / total)); }
    return {
      id: g.id, size: b.size, span: b.span, bakeMs: Math.round(b.ms), heightRange: +b.heightRange.toFixed(4), cover: +b.cover.toFixed(3),
      seam: { colour: +seamRatio(b.colour, b.size).toFixed(3), normal: +seamRatio(b.normal, b.size).toFixed(3), height: +seamRatio(b.height, b.size).toFixed(3) },
      floorMeanLinear: b.meanColour.linear.map((c) => +c.toFixed(4)), floorMeanSrgb: b.meanColour.srgb.map((c) => +c.toFixed(4)),
      grassFarLinear: grass.length ? [far.r, far.g, far.b].map((c) => +c.toFixed(4)) : null, floorUnmatchedLinear: b.unmatched.map((c) => +c.toFixed(4)),
    };
  };

  async function build() {
    if (building) return;
    building = true;
    // (T-982, &plain: the floor's paints, world patches and macro left out, the baked litter alone, for measuring)
    // (&notone: and its tone left out, the litter as drawn)
    const g0 = params.has('plain') ? { ...edited, floor: { ...edited.floor, paint: undefined, world: undefined, macro: 0, tone: params.has('notone') ? undefined : edited.floor.tone } } : edited, errs = validateGround(g0);
    // (T-993, &edge: every stood plant kept to the crop's side of the edge, through a page mask named 'edge')
    const g = params.has('edge') ? { ...g0, stood: g0.stood?.map((s) => ({ ...s, where: { ...s.where, mask: 'edge' } })) } : g0;
    if (errs.length) { toast(errs[0]); building = false; return; }
    await loadRecipes(idsOf(g));
    if (cover) { scene.remove(cover.object); cover.dispose(); cover = null; }
    if (extra) { scene.remove(extra); extra = null; }
    const sky = new THREE.Color(g.sky ?? '#c4d4e2');
    scene.background = backdrop(sky);
    // (T-978: the page stands a wood's floor in a wood's light, as a game's canopy would: the sun weaker and the sky's
    // light stronger and greener. The ground bakes no light into itself; it takes whatever light the host gives.)
    const canopy = g.group === 'Woods';
    // (T-980: a ground that names its trees stands under them, in their shadows, the sun at its full strength; the
    // T-978 canopy light stays for a wood without its trees, &notrees)
    const treesOn = !!g.trees?.length && !params.has('notrees');
    sun.intensity = treesOn ? 2.6 : canopy ? 1.5 : 2.6; hemi.intensity = treesOn ? 1.8 : canopy ? 1.5 : 1.1; hemi.color.set(canopy ? '#b8c8a8' : '#c4d6e8');
    hemi.groundColor.set('#4a4232'); renderer.toneMappingExposure = 1;
    // (T-983: a wood's light under its trees. Under a closed canopy most of the light on the floor is skylight that has
    // come through and between the leaves, green-tinged, and light bounced off trunks and the floor; the sun reaches it
    // in flecks (Chazdon and Pearcy, "The importance of sunflecks for forest understory plants", 1991). And an eye, or a
    // camera, in a wood adapts to the shade. Before, the page lit a wood as open land (sun 2.6, sky 1.8 at exposure 1):
    // ACES's toe took the dark litter in shade to near black (shaded floor 0.09 to 0.24 of the sunlit floor's luma).
    // Now: the sky light stronger and greener, a warm bounce from below, the sun a little weaker with soft-edged
    // shadows, and the exposure raised as an eye's would be, so shade sits at about 0.4 of sun. Page staging only.)
    const woodLight = () => { sun.intensity = 2; hemi.intensity = 3.8; hemi.color.set('#b4cc9c'); hemi.groundColor.set('#6a5a3e'); renderer.toneMappingExposure = 1.4; };
    if (treesOn) woodLight();
    // (T-982, &sun=<i>&hemi=<i>: the lights' strengths set, to measure the floor against its plants in sun and in shade;
    // T-983 &exposure=<x> and &stage=trees: a wood's light under trees without the trees, for measuring)
    if (!treesOn && canopy && params.get('stage') === 'trees') woodLight();
    if (params.has('sun')) sun.intensity = num('sun', 2.6);
    if (params.has('hemi')) hemi.intensity = num('hemi', 1.1);
    if (params.has('exposure')) renderer.toneMappingExposure = num('exposure', 1);
    if (forest) { scene.remove(forest.group); forest.dispose(); forest = null; for (const b of treeBakes) b.dispose(); treeBakes.length = 0; feet.length = 0; }
    renderer.shadowMap.enabled = treesOn; sun.castShadow = treesOn;
    // (T-983: soft-edged shadows, three's percentage-closer filter (five Vogel-disc taps) spread over 3 texels, as a sun's
    // penumbra through a canopy is broad; the same taps, no extra pass)
    sun.shadow.radius = num('shadowradius', 3);
    scene.fog = params.has('nofog') ? null : new THREE.Fog(sky, 60, 420);
    // (T-983: an 'Under water' ground is seen through the library's underwater medium (@foliage/three/extras, T-937): the
    // water's tint over distance in place of the air's fog, light from above cooler and greener, a dark blue bounce from
    // below, and the moving light patches (caustics) on the floor. Its tint is the ground's `sky`, the distance at which
    // the bed is half hidden its `deep` (default 12 m). The medium's own reach is set from the camera's distance to the
    // scene's middle, as the stage's is; here it is fixed, and the background is the fog's own colour so the far bed
    // meets it without a band.)
    sun.color.set('#fff1dc');
    const under = g.group === 'Under water';
    if (under) await import('@foliage/three/extras');
    if (addOns.medium) {
      const spec = under ? Object.assign(new THREE.Object3D(), { userData: { medium: { tint: g.sky ?? '#1a6680', reach: g.deep ?? 12 } } }) : null;
      addOns.medium(scene, [hemi, sun, spare[0], spare[1], spare[2]], spec);
      // (taking the medium off clears the fog and the background: put the air's back)
      if (!under) { scene.background = backdrop(sky); scene.fog = params.has('nofog') ? null : new THREE.Fog(sky, 60, 420); }
      if (under) { scene.background = backdrop(new THREE.Color(g.sky ?? '#1a6680')); const f = scene.fog as THREE.Fog; scene.onBeforeRender = () => { f.near = 2; f.far = 2 + 2 * (g.deep ?? 12); }; if (params.has('nofog')) { scene.fog = null; scene.onBeforeRender = () => {}; } }
    }
    const sz = (size || g.size || 1024) as 1024 | 2048;
    baked = await bakeGround(renderer, { ...g, size: sz }, recipeOf);
    if (!baked) { info.textContent = 'This page needs WebGL 2 with float colour buffers.'; building = false; W.__ready = true; return; }
    cover = await createGroundCover(g, { renderer, recipes: recipeOf, baked, height: heightAt, masks, quality, radius: params.has('radius') ? num('radius', 60) : undefined,
      grassMask: params.has('beside') ? maskTexture(besideMask) : params.has('edge') ? maskTexture(edgeMask, edgeAt) : undefined, clear: [], ring: (params.get('ringtest') as 'near' | 'mid' | null) ?? undefined, floorPatches: params.has('patches') ? num('patches', 1.7) : undefined, nearDetail: params.has('near') ? num('near', 1) : undefined,
      thin: params.has('thin') ? { bush: params.get('thin')!.split(',').map(Number) as [number, number] } : undefined,
      midLeaf: (params.get('midleaf') as 'lite' | 'detailed' | null) ?? undefined, logBark: (params.get('logbark') as 'baked' | 'detailed' | null) ?? undefined, liteGain: params.has('litegain') ? num('litegain', 2.2) : undefined, grassShadow: (params.get('grassshadow') === 'off' ? undefined : (params.get('grassshadow') as 'scene' | 'one' | 'far' | 'vertex' | null) ?? undefined) });
    if (!cover) { building = false; return; }
    // (T-996, &grassshadow=off: the grass receives no shadows, to measure what receiving them costs)
    if (params.get('grassshadow') === 'off') cover.object.traverse((o) => { if (o.name.startsWith('grass-field')) o.receiveShadow = false; });
    scene.add(cover.object);
    if (g.group === 'Under water' && addOns.caustics) addOns.caustics(cover.floorMaterial, causticT);
    const missingTrees = treesOn ? await standTrees(g) : [];
    if (params.has('beside')) {
      // (the detailed plants the ground is made of, in a row in the gap: each litter, each grass patch, each stood plant)
      extra = new THREE.Group();
      idsOf(g).forEach((id, i) => {
        const r = recipeOf(id);
        if (!r) return;
        try { const n = normalise(r), p = createPlant(grow(n), n); p.position.set(0.6 + i * 1.1, 0, 0); extra!.add(p); } catch { /* an add-on kind not loaded */ }
      });
      scene.add(extra);
    }
    // (&gpu: whatever is still a classic material (a piece not ported yet) drawn in its plain node stand-in)
    if (gpuMod) gpuMod.adoptPlain(renderer as never, scene);
    W.__ground = { ...measure(g, baked), stats: cover.stats, missing: [...cover.stats.missing, ...missingTrees], trees: forest ? { species: g.trees!.length - missingTrees.length, plants: feet.length / 3 } : null, exportZip };
    W.__baked = baked;
    // (for comparing the two renderers' bakes: the floor baked again from an edited recipe, and the recipe shown)
    W.__bake = async (g2: GroundRecipe, o?: Parameters<typeof bakeGround>[3]) => { await loadRecipes(idsOf(g2)); return bakeGround(renderer, g2, recipeOf, o); };
    W.__groundRecipe = { ...g, size: sz }; W.__renderer = renderer; W.__THREE = THREE;
    if (gpuMod) W.__THREEGPU = await import('three/webgpu');
    building = false;
    panel();
    list();
  }

  // T-980: the trees a ground names, stood round it by the library's own forest code: placed by scatter
  // (@foliage/core/world; Bridson's Poisson-disc sampling with a density), drawn by createForest (@foliage/three/world)
  // in the game tier's forms (bakeGamePlant: the leaf near form with its bark baked, out to 40 m, then the far form),
  // casting the sun's shadows over the floor; the grass and the stood plants keep clear of the trunks nearest the eye.
  // Trees a hectare from the recipe. Not part of the ground's maps.
  async function standTrees(g: GroundRecipe): Promise<string[]> {
    const trees = g.trees ?? [], missing: string[] = [];
    await loadRecipes(trees.map((t) => t.id));
    await import('@foliage/three/extras');
    const game = await import('@foliage/three/game');
    // (&gpu: bakeGamePlant awaits its own bakes on a WebGPU renderer once registerGPU has filled the game hooks
    // (T-1117a), so both renderers stand the same game forms; T-1130 removed the grown stand-ins this page used before)
    const species: ForestSpecies[] = [], footOf: number[] = [], rules: { density: number; spacing: number; scale: [number, number]; mask: (x: number, z: number) => number }[] = [];
    for (const t of trees) {
      const r = recipeOf(t.id);
      if (!r) { missing.push(t.id); continue; }
      const n = normalise(r), full = grow({ ...n, detail: 1 });
      const bake = await game.bakeGamePlant(renderer, n, { from: full });
      // (T-982: the trunk's foot, the widest its bark reaches within 0.3 m of the ground, roots' flare included: the disc
      // the grass and stood plants keep out of and the litter banks against)
      const bp = full.parts.bark?.positions;
      let footR = 0.3;
      if (bp) for (let i = 0; i < bp.length; i += 3) if (bp[i + 1] < 0.3) footR = Math.max(footR, Math.hypot(bp[i], bp[i + 2]));
      footOf.push(Math.min(2, footR));
      let near: THREE.Object3D, far: THREE.Object3D;
      if (bake) { treeBakes.push(bake); near = bake.near; far = bake.farForm === 'leaf' && bake.farLeaf ? bake.farLeaf : bake.far; }
      else { const a = createPlant(grow({ ...n, detail: 0.4 }), n), b = createPlant(grow({ ...n, detail: 0.12 }), n); treeBakes.push(a, b); near = a; far = b; }
      if (gpuMod) for (const o of [near, far]) gpuMod.adoptPlain(renderer as never, o);
      species.push({ name: t.id, levels: [{ object: near, until: 40 }, { object: far, until: Infinity }] });
      // (a path 5 m wide down the walk, x = at's x, kept free of trunks: the page walks it)
      rules.push({ density: t.density / 10000, spacing: 4.5, scale: [0.85, 1.15], mask: (x: number) => (Math.abs(x - pos.x) < 2.5 ? 0 : 1) });
    }
    if (!species.length) return missing;
    const placed = scatter({ area: [-160, -160, 160, 160], height: heightAt, seed: (g.seed ?? 1) + 980, species: rules });
    forest = createForest(scene, renderer, species, placed, { sun });
    if (!forest) return missing;
    placed.forEach((p, k) => { for (let i = 0; i < p.count; i++) feet.push(p.positions[i * 3], p.positions[i * 3 + 2], p.scale[i] * footOf[k]); });
    clearedAt.set(1e9, 0, 0);
    return missing;
  }
  // (the grass and stood plants cleared round the 8 trunks nearest the eye, as the walk page does)
  const clearNear = () => {
    if (!cover || !feet.length || camera.position.distanceToSquared(clearedAt) < 1) return;
    clearedAt.copy(camera.position);
    const ex = camera.position.x, ez = camera.position.z, best: [number, number][] = [];
    for (let i = 0; i < feet.length; i += 3) {
      const d = (feet[i] - ex) ** 2 + (feet[i + 1] - ez) ** 2;
      if (best.length < 8 || d < best[7][0]) { best.push([d, i]); best.sort((a, b) => a[0] - b[0]); if (best.length > 8) best.pop(); }
    }
    cover.setClear(best.map(([, i]) => ({ x: feet[i], z: feet[i + 1], radius: 0.8 * feet[i + 2], soft: 0.4 })));
  };
  // (the sun's shadow box round the eye, its centre snapped to the shadow map's texels so the shadows do not crawl)
  const SR = 45;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SR, right: SR, top: SR, bottom: -SR, near: 1, far: 400 });
  sun.shadow.camera.updateProjectionMatrix(); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  const sunDir = sun.position.clone().normalize();
  const follow = () => {
    if (!forest) return;
    const texel = (2 * SR) / sun.shadow.mapSize.x, m = new THREE.Matrix4().lookAt(new THREE.Vector3(), sunDir.clone().negate(), new THREE.Vector3(0, 1, 0)), inv = m.clone().invert();
    const p = camera.position.clone().applyMatrix4(inv);
    p.x = Math.round(p.x / texel) * texel; p.y = Math.round(p.y / texel) * texel;
    p.applyMatrix4(m);
    sun.target.position.copy(p); sun.position.copy(p).addScaledVector(sunDir, 200);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
  };

  // (a mask over the beside view's 40 m square, for the field)
  function maskTexture(f: (x: number, z: number) => number, c = new THREE.Vector2()) {
    const n = 256, d = new Uint8Array(n * n * 4);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = Math.round(255 * f(c.x - 20 + ((i + 0.5) * 40) / n, c.y - 20 + ((j + 0.5) * 40) / n)); d.set([v, v, v, 255], (j * n + i) * 4); }
    const t = new THREE.DataTexture(d, n, n); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    return { texture: t, min: [c.x - 20, c.y - 20] as [number, number], size: [40, 40] as [number, number] };
  }

  async function exportZip(): Promise<Uint8Array> {
    const b = baked!, g = edited, f = groundFiles(g.id), about = groundAbout(g, { size: b.size, heightRange: b.heightRange, cover: b.cover, meanColour: b.meanColour.srgb });
    const text = new TextEncoder();
    return zipStore([
      { name: f.colour, data: await pngOf(b.colour, b.size) }, { name: f.normal, data: await pngOf(b.normal, b.size) },
      { name: f.orm, data: await pngOf(b.orm, b.size) }, { name: f.height, data: await pngOf(b.height, b.size) },
      { name: f.json, data: text.encode(JSON.stringify(about, null, 2)) }, { name: `${g.id}.ground.json`, data: text.encode(`${JSON.stringify(g, null, 2)}\n`) }]);
  }
  const download = (bytes: Uint8Array | string, name: string, type: string) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type })); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // (the grounds grouped by environment, in a fixed order; keys 1 to 9 take the first nine in the list's order)
  const ORDER = ['Fields', 'Open land', 'Woods', 'Wet', 'Shore', 'Gardens', 'Under water'];
  const groupOf = (g: GroundRecipe) => g.group ?? 'Other';
  GROUNDS.sort((a, b) => ((ORDER.indexOf(groupOf(a)) + 99) % 99) - ((ORDER.indexOf(groupOf(b)) + 99) % 99) || a.name.localeCompare(b.name));
  function list() {
    if (bare) return;
    const el = document.getElementById('items')!;
    el.replaceChildren();
    let last = '';
    GROUNDS.forEach((g, i) => {
      if (groupOf(g) !== last) { last = groupOf(g); el.append(mk('p', { className: 'kind' }, last, mk('span'))); }
      const b = mk('button', { className: 'item', type: 'button', title: g.name, onclick: () => choose(i) }, g.name);
      b.dataset.i = String(i);
      if (i === current) b.setAttribute('aria-current', 'true');
      el.append(b);
    });
    applyFilter();
  }
  // Type to filter, as the studio's list does: the letters in the name or group; a group with no match is hidden and the
  // counts follow; Enter takes the first ground left, Escape clears, / focuses the box.
  const filterBox = document.getElementById('filter') as HTMLInputElement;
  function applyFilter() {
    const q = filterBox.value.trim().toLowerCase(), items = document.getElementById('items')!;
    let any = false;
    for (const b of items.querySelectorAll<HTMLElement>('.item')) {
      const g = GROUNDS[Number(b.dataset.i)];
      b.hidden = !!q && !`${g.name} ${groupOf(g)}`.toLowerCase().includes(q);
      any ||= !b.hidden;
    }
    for (const h of items.querySelectorAll<HTMLElement>('.kind')) {
      let n = h.nextElementSibling, shown = 0, all = 0;
      while (n && !n.classList.contains('kind')) { all++; if (!(n as HTMLElement).hidden) shown++; n = n.nextElementSibling; }
      h.hidden = !!q && !shown;
      h.querySelector('span')!.textContent = String(q ? shown : all);
    }
    document.getElementById('none-found')!.hidden = any || !q;
  }
  filterBox.addEventListener('input', applyFilter);
  filterBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const b = document.querySelector<HTMLElement>('#items .item:not([hidden])'); if (b) { choose(Number(b.dataset.i)); filterBox.blur(); } }
    else if (e.key === 'Escape') { filterBox.value = ''; applyFilter(); filterBox.blur(); }
    e.stopPropagation();
  });
  function choose(i: number) {
    if (building) return;
    current = (i + GROUNDS.length) % GROUNDS.length;
    edited = structuredClone(GROUNDS[current]);
    void build();
  }

  // The panel: the ground's settings, live (a change rebuilds the ground where the eye stands).
  let again: ReturnType<typeof setTimeout> | null = null;
  const rebuild = () => { if (again) clearTimeout(again); again = setTimeout(() => void build(), 350); };
  const panelOpen = new Map<string, boolean>();
  // (a row's name as the studio words them: a plant's own name, else the id with its hyphens taken out and a capital; the id stays as the tooltip)
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const idOf = new Map<string, string>();
  const lab = (id: string, suffix = '') => { const n = recipeCache.get(id)?.name ?? cap(id.replace(/[-_]+/g, ' ')), l = suffix ? `${n} ${suffix}` : n; idOf.set(l, id); return l; };
  function panel() {
    if (bare) return;
    const host = document.getElementById('panel')!, file = GROUNDS[current], g = edited;
    // (the studio's own control rows, from controls.ts: label with its dot for a changed value and double-click to reset,
    // a slider with a typed value, a segmented control, collapsible groups)
    const group = groupIn(panelOpen), sections: HTMLElement[] = [];
    let rows: HTMLElement[] = [];
    const h2 = (t: string) => { if (rows.length) sections.push(group(sectionTitle, ...rows)); sectionTitle = t; rows = []; };
    let sectionTitle = 'Ground';
    const slider = (label: string, get: () => number, set: (v: number) => void, lo: number, hi: number, stepv: number, fileValue: number | undefined, unit?: string) => {
      const c = sliderRow({ key: label, label: label.trim(), type: 'number', min: lo, max: hi, step: stepv, unit, default: fileValue ?? get() }, (v) => { set(v); rebuild(); });
      c.set(get()); rows.push(c.row);
      const tip = idOf.get(label); if (tip) c.row.querySelector('label')!.title = `${tip} (double-click to reset)`;
    };
    // (the name, live; Save downloads the file, as a page cannot write into the repo)
    const nameIn = mk('input', { type: 'text', className: 'seed', value: g.name, ariaLabel: 'Ground name', id: 'ground-name', autocomplete: 'off', spellcheck: false });
    nameIn.addEventListener('input', () => { g.name = nameIn.value || file.name; });
    nameIn.addEventListener('keydown', (e) => e.stopPropagation());
    rows.push(mk('div', { className: 'row' }, mk('label', { htmlFor: 'ground-name' }, 'Name'), nameIn));
    rows.push(mk('div', { className: 'note', textContent: `grounds/${g.id}/ground.json` }));
    const top = mk('div', { className: 'actions' });
    const tbtn = (t: string, f: () => void, tip: string, main = false) => { top.append(mk('button', { type: 'button', className: main ? 'button' : 'button quiet', textContent: t, title: tip, onclick: f })); };
    tbtn('Reset', () => { edited = structuredClone(file); void build(); }, 'Back to the file as it is in the repo');
    rows.push(top);
    rows.push(mk('div', { className: 'note', textContent: 'Save (top right) downloads the file; a page cannot write into the repo.' }));
    h2('Floor');
    g.floor.litter.forEach((s, i) => slider(lab(s.id), () => s.share, (v) => (s.share = v), 0.01, 1, 0.01, file.floor.litter[i]?.share));
    slider('Bare soil', () => g.floor.bare ?? 0.15, (v) => (g.floor.bare = v), 0, 1, 0.01, file.floor.bare ?? 0.15);
    slider('Grass baked in', () => g.floor.cover ?? 0, (v) => (g.floor.cover = v), 0, 1, 0.01, file.floor.cover ?? 0);
    (g.floor.paint ?? []).forEach((p, i) => slider(`Paint ${i + 1}${p.dot ? ' (dots)' : ''}`, () => p.share, (v) => (p.share = v), 0, 1, 0.01, file.floor.paint?.[i]?.share));
    slider('Variety afar', () => g.floor.macro ?? 0.08, (v) => (g.floor.macro = v), 0, 0.4, 0.01, file.floor.macro ?? 0.08);
    slider('Span', () => g.span, (v) => (g.span = v), 1, 12, 0.5, file.span, 'm');
    if (g.cover) {
      h2('Cover grass');
      rows.push(mk('div', { className: 'note', textContent: 'Each grass as a share of the cover.' }));
      g.cover.grass.forEach((s, i) => slider(lab(s.id), () => s.share, (v) => (s.share = v), 0.01, 1, 0.01, file.cover?.grass[i]?.share));
      slider('Under grass', () => g.cover!.amount ?? 1, (v) => (g.cover!.amount = v), 0.02, 1, 0.01, file.cover?.amount ?? 1);
      slider('Density', () => g.cover!.density ?? 1, (v) => (g.cover!.density = v), 0.05, 2, 0.05, file.cover?.density ?? 1);
      slider('Patchiness', () => g.cover!.patchiness ?? 0.6, (v) => (g.cover!.patchiness = v), 0, 1, 0.05, file.cover?.patchiness ?? 0.6);
    }
    if (g.stood?.length) {
      h2('Stood plants');
      rows.push(mk('div', { className: 'note', textContent: 'Plants to a square metre, and the size of each.' }));
      g.stood.forEach((s, i) => {
        const f = file.stood?.[i];
        slider(lab(s.id), () => s.density, (v) => (s.density = v), 0, Math.max(1, (f?.density ?? 0.1) * 4), 0.005, f?.density);
        slider(lab(s.id, 'size'), () => (s.size ?? [0.8, 1.2])[1], (v) => { const lo = (s.size ?? [0.8, 1.2])[0] / (s.size ?? [0.8, 1.2])[1]; s.size = [+(v * lo).toFixed(3), v]; }, 0.2, 3, 0.05, (f?.size ?? [0.8, 1.2])[1]);
      });
    }
    h2('Drawing');
    const sharp = enumRow({ key: 'sharpness', label: 'Sharpness', type: 'enum', options: ['1024 px', '2048 px'], default: `${size || g.size || 1024} px` }, (v) => { size = parseInt(v, 10); rebuild(); });
    sharp.set(`${size || g.size || 1024} px`); rows.push(sharp.row);
    slider('Quality', () => quality, (v) => (quality = v), 0.25, 1, 0.05, 1);
    const walkB = mk('button', { type: 'button', className: 'button', id: 'walk', textContent: walking ? 'Stop walking (space)' : 'Walk (space)' });
    walkB.onclick = () => { walking = !walking; walkB.textContent = walking ? 'Stop walking (space)' : 'Walk (space)'; };
    rows.push(mk('div', { className: 'actions' }, walkB));
    h2('');
    host.replaceChildren(...sections, mk('div', { className: 'read', id: 'readout' }));
  }

  // (the door back to the plants: the studio's own top bar and button, as on the studio's stage)
  // (Save, Copy and Export maps sit in the bar as the studio's Copy recipe, Share and Export GLB do; Reset stays in the panel)
  if (!bare) document.getElementById('stage')!.append(topBar([
    { label: 'Save', icon: 'down', run: () => { download(`${JSON.stringify(edited, null, 2)}\n`, 'ground.json', 'application/json'); toast(`Downloaded ground.json: put it at grounds/${edited.id}/ground.json`); }, title: 'Downloads ground.json (a page cannot write the repo; put the file at grounds/<id>/ground.json)', key: 'save' },
    { label: 'Copy', icon: 'copy', run: async () => { try { await navigator.clipboard.writeText(`${JSON.stringify(edited, null, 2)}\n`); toast('Ground copied'); } catch { toast('Could not copy'); } }, title: 'Copies the ground.json text', key: 'copy' },
    { label: 'Export maps (.zip)', icon: 'code', run: async () => { try { download(await exportZip(), `${edited.id}_ground.zip`, 'application/zip'); toast(`Exported ${edited.id}_ground.zip`); } catch { toast('Could not export'); } }, title: 'The four floor pictures and their JSON, in Crag\'s stone ground format', key: 'export' },
    { label: 'Studio', icon: 'plant', run: () => { location.href = import.meta.env.BASE_URL; }, title: 'Back to the plants', key: 'studio' },
  ], 'Ground actions'));

  // The view: walking at eye height (drag to look round), or from above, or the tiled picture.
  const view = params.get('view');
  let dragging = false, lx = 0, ly = 0;
  renderer.domElement.addEventListener('pointerdown', (e) => { dragging = true; lx = e.clientX; ly = e.clientY; });
  addEventListener('pointerup', () => (dragging = false));
  addEventListener('pointermove', (e) => { if (!dragging) return; head += (e.clientX - lx) * 0.004; pitch = Math.max(-1.4, Math.min(0.6, pitch - (e.clientY - ly) * 0.004)); lx = e.clientX; ly = e.clientY; });
  addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).tagName === 'INPUT' && ['text', 'search'].includes((e.target as HTMLInputElement).type)) return;
    if (e.key === '/' && !bare) { e.preventDefault(); filterBox.focus(); return; }
    const n = Number(e.key);
    if (n >= 1 && n <= 9 && n <= GROUNDS.length) choose(n - 1);
    else if (e.key === ']') choose(current + 1);
    else if (e.key === '[') choose(current - 1);
    else if (e.key === ' ' && (e.target as HTMLElement).tagName !== 'BUTTON') { walking = !walking; e.preventDefault(); const b = document.getElementById('walk'); if (b) b.textContent = walking ? 'Stop walking (space)' : 'Walk (space)'; }
  });
  const place = (t: number) => {
    const d = walking ? walked + 0 : walked;
    const x = pos.x + Math.cos(head) * (params.has('t') ? speed * t : d), z = pos.y + Math.sin(head) * (params.has('t') ? speed * t : d);
    if (view === 'top') { camera.position.set(x, heightAt(x, z) + num('up', 12), z + 0.001); camera.lookAt(x, heightAt(x, z), z); return; }
    camera.position.set(x, heightAt(x, z) + eyeH, z);
    camera.lookAt(x + Math.cos(head) * Math.cos(pitch), heightAt(x, z) + eyeH + Math.sin(pitch), z + Math.sin(head) * Math.cos(pitch));
  };
  // (flower heads a square metre seen in each ring: the ring's heads over its ground in the view's width)
  const headsPerM2 = () => {
    const st = cover?.stats, r = st?.radii;
    if (!st?.rings || !r) return null;
    const f = (2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect)) / (2 * Math.PI), area = (a: number, b: number) => Math.PI * (b * b - a * a) * f;
    return { near: +(st.rings.near.heads / area(0, r.near)).toFixed(1), mid: +(st.rings.mid.heads / area(r.near, r.mid)).toFixed(1), far: +(st.rings.far.heads / area(r.mid, r.reach)).toFixed(1), radii: r };
  };
  const frame = (t: number) => { causticT.value = t; place(t); camera.updateMatrixWorld(); follow(); clearNear(); forest?.tick(t, 0.35); cover?.update(camera, t, 0.35); renderer.render(scene, camera); return camera.position.toArray(); };
  W.__frame = frame;

  await build();
  const bk = baked as BakedGround | null;
  if (view === 'tile' && bk) {
    // (the colour picture tiled 3 x 3 at full size, then the normal, orm and height pictures, each once)
    renderer.domElement.style.display = 'none';
    const S = bk.size, c = document.createElement('canvas'); c.width = 3 * S + S; c.height = 3 * S;
    const x2 = c.getContext('2d')!, img = (d: Uint8Array) => new ImageData(new Uint8ClampedArray(d), S, S);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) x2.putImageData(img(bk.colour), i * S, j * S);
    const small = document.createElement('canvas'); small.width = small.height = S;
    for (const [k, d] of [bk.normal, bk.orm, bk.height].entries()) { small.getContext('2d')!.putImageData(img(d), 0, 0); x2.drawImage(small, 3 * S, k * S, S, S); }
    c.style.width = '100%'; document.getElementById('stage')!.append(c);
    W.__ready = true;
    return;
  }
  if (params.has('bench')) {
    // GPU time of the frame with the ground and without it (the sky alone), each frame on its own between timer
    // queries, ended with a one-pixel read so frames do not overlap; the medians, after the programs have compiled.
    const frames = num('bench', 60), gl = (gpuMod ? null : renderer.getContext()) as WebGL2RenderingContext;
    // (&gpu, T-1115: three.js's timestamp queries in place of the WebGL timer; `timer` only says whether there is one)
    const gr = renderer as unknown as { resolveTimestampsAsync(t?: string): Promise<number | undefined>; backend: { trackTimestamp?: boolean } };
    const timer = (gpuMod ? (gr.backend.trackTimestamp ? {} : null) : gl.getExtension('EXT_disjoint_timer_query_webgl2')) as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    const px = new Uint8Array(4);
    for (let i = 0; i < 40; i++) frame(i / 30);
    // (let the cells fill)
    // T-991: the bench as it is now. One frame's GPU time on its own was found to swing between two modes about twice
    // apart (lawn 1.5 or 3.0 ms) from run to run, the empty frame and the floor alone with it: the GPU's clock, which
    // drops when the GPU idles between frames (each old frame ended in a one-pixel read and a pause). So the frames are
    // now drawn back to back with no read between them, the GPU kept busy as a game's would be; after a warm-up (every
    // state drawn, so every program has compiled and the clock has risen), each rep draws the states in turn frame by
    // frame (empty, ground, floor alone, grass alone, stood alone), so a drift in the clock falls on all of them alike;
    // the figures are the medians over reps of each rep's median, with the spread (lowest and highest rep) and a test
    // for two modes among the frames (Hartigan and Hartigan's "dip" idea, here simply: the frames split at the largest
    // gap in their sorted times into two groups each at least a fifth of them, the gap over a quarter of the lower).
    if (params.has('bench') && !params.has('oldbench')) {
      const reps = num('reps', 5), warm = num('warm', 120), piped = params.has('piped'), pause = params.has('pause');
      // (T-1151, &raf: each frame drawn on an animation frame of its own on both renderers, as a page's loop draws them.
      // Without it frames follow each other inside one task; three's WebGPU renderer counts frames by animation frame and
      // draws a light's shadow map at most once in each, so back to back it would skip shadow passes that WebGL draws.)
      const raf = params.has('raf'), nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
      // (T-1151, &noheads: the grass's seed-head cards not drawn in any state, to measure what they cost against a run without it)
      if (params.has('noheads')) cover!.fields.forEach((f) => f.object.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && o.name.startsWith('grass-field-heads-')) m.visible = false; }));
      const kids = cover!.object.children;
      const states: Record<string, () => void> = {
        empty: () => { cover!.object.visible = false; },
        ground: () => { cover!.object.visible = true; kids.forEach((o) => (o.visible = true)); },
        floor: () => { cover!.object.visible = true; kids.forEach((o) => (o.visible = o.name === 'ground-floor')); },
        grass: () => { cover!.object.visible = true; kids.forEach((o) => (o.visible = o.name === 'grass-field')); },
        stood: () => { cover!.object.visible = true; kids.forEach((o) => (o.visible = o.name !== 'ground-floor' && o.name !== 'grass-field')); },
      };
      // (T-1115, &benchsplit: the stood plants split by material, to find where their time goes: the leaf cards alone,
      // and everything else (bark, stems, flowers' solid parts) alone; each mesh's own visibility as it was put back for the others)
      if (params.has('benchsplit')) {
        const meshes: THREE.Mesh[] = [];
        kids.forEach((o) => { if (o.name !== 'ground-floor' && o.name !== 'grass-field') o.traverse((m) => { if ((m as THREE.Mesh).isMesh) meshes.push(m as THREE.Mesh); }); });
        const leafy = (m: THREE.Mesh) => [m.material].flat().some((x) => x.userData?.leafCard || /leaf/i.test(x.name));
        const was = meshes.map((m) => m.visible);
        const only = (leaf: boolean | null) => meshes.forEach((m, i) => (m.visible = was[i] && (leaf === null || leafy(m) === leaf)));
        for (const k of Object.keys(states)) { const f = states[k]; states[k] = () => { only(null); f(); }; }
        states.stoodLeaf = () => { states.stood(); only(true); };
        states.stoodOther = () => { states.stood(); only(false); };
      }
      const names = Object.keys(states);
      const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
      const modes = (a: number[]) => {
        const s = [...a].sort((x, y) => x - y), lo = Math.ceil(s.length * 0.2);
        let gap = 0, at = -1;
        for (let i = lo; i <= s.length - lo; i++) if (s[i] - s[i - 1] > gap) { gap = s[i] - s[i - 1]; at = i; }
        return at > 0 && gap > 0.25 * med(s.slice(0, at)) ? { low: +med(s.slice(0, at)).toFixed(3), high: +med(s.slice(at)).toFixed(3), highShare: +((s.length - at) / s.length).toFixed(2) } : null;
      };
      // (one block: n frames, the state turned frame by frame; each frame its own timer query, read when all are done)
      const block = async (n: number, order: string[]) => {
        // (&gpu: each frame drawn and its render pass's GPU time resolved before the next, so no two frames overlap, as
        // the WebGL bench's one-pixel read does; the CPU waits on the resolve)
        if (gpuMod) {
          const out: Record<string, number[]> = Object.fromEntries(order.map((s) => [s, []]));
          for (let i = 0; i < n * order.length; i++) {
            const s = order[i % order.length];
            states[s]();
            if (raf) await nextFrame();
            frame(2 + i / 60);
            const ms = await gr.resolveTimestampsAsync('render');
            if (typeof ms === 'number' && ms > 0) out[s].push(ms);
          }
          return { out, disjoint: false };
        }
        const q: { s: string; q: WebGLQuery }[] = [];
        for (let i = 0; i < n * order.length; i++) {
          const s = order[i % order.length];
          states[s]();
          if (raf) await nextFrame();
          const query = gl.createQuery()!;
          gl.beginQuery(timer!.TIME_ELAPSED_EXT, query);
          frame(2 + i / 60);
          gl.endQuery(timer!.TIME_ELAPSED_EXT);
          q.push({ s, q: query });
          // (each frame read back before the next, so its query holds that frame alone: with frames queued behind each
          // other (&piped) ANGLE's Metal timer counted the wait in the queue, 13 ms for the empty frame. A breath for the
          // page every 30 frames; &pause: a pause after every frame, as the old bench had)
          if (!piped) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          if (pause || i % 30 === 29) await new Promise((r) => setTimeout(r, 0));
        }
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        for (let k = 0; k < 400 && !gl.getQueryParameter(q[q.length - 1].q, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise((r) => setTimeout(r, 5));
        const disjoint = gl.getParameter(timer!.GPU_DISJOINT_EXT);
        const out: Record<string, number[]> = Object.fromEntries(order.map((s) => [s, []]));
        for (const { s, q: x } of q) { if (!disjoint && gl.getQueryParameter(x, gl.QUERY_RESULT_AVAILABLE)) out[s].push(gl.getQueryParameter(x, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(x); }
        return { out, disjoint: !!disjoint };
      };
      if (!timer) { W.__bench = { ground: edited.id, timer: false }; W.__ready = true; return; }
      const t0 = performance.now();
      await block(Math.ceil(warm / names.length), names);
      const per: Record<string, number[]> = Object.fromEntries(names.map((s) => [s, []]));
      const all: Record<string, number[]> = Object.fromEntries(names.map((s) => [s, []]));
      let disjoints = 0;
      for (let r = 0; r < reps; r++) {
        // (each rep starts at another state, so no state always follows the same one)
        const order = names.map((_, k) => names[(k + r) % names.length]);
        const { out, disjoint } = await block(frames, order);
        if (disjoint) { disjoints++; continue; }
        for (const s of names) { per[s].push(+med(out[s]).toFixed(3)); all[s].push(...out[s]); }
      }
      states.ground(); frame(2);
      const net = (s: string) => per[s].map((v, k) => v - per.empty[k]);
      const sum = (a: number[]) => ({ median: +med(a).toFixed(3), lo: +Math.min(...a).toFixed(3), hi: +Math.max(...a).toFixed(3) });
      const bimodal = Object.fromEntries(names.map((s) => [s, modes(all[s])]).filter(([, m]) => m));
      W.__bench = {
        id: edited.id, gpu: !!gpuMod, w, h, pr, quality, timer: true, piped, pause, frames, reps, warm, disjoints, seconds: +((performance.now() - t0) / 1000).toFixed(1),
        groundMs: sum(net('ground')).median, ground: sum(net('ground')), empty: sum(per.empty), floorAlone: sum(net('floor')), grass: sum(net('grass')), stood: sum(net('stood')), ...(states.stoodLeaf ? { stoodLeaf: sum(net('stoodLeaf')), stoodOther: sum(net('stoodOther')) } : {}),
        raw: per, bimodal: Object.keys(bimodal).length ? bimodal : null,
        stats: structuredClone(cover!.stats), fields: cover!.fields.map((f) => f.stats.drawn),
      };
      W.__ready = true;
      return;
    }
    if (gpuMod) { W.__bench = { ground: edited.id, gpu: true, error: '&oldbench is WebGL only' }; W.__ready = true; return; }
    const run = async (on: boolean) => {
      cover!.object.visible = on;
      const q: WebGLQuery[] = [], cpu: number[] = [];
      for (let i = 0; i < frames; i++) {
        const t0 = performance.now(), query = timer ? gl.createQuery() : null;
        if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query);
        frame(2 + i / 60);
        if (query) { gl.endQuery(timer!.TIME_ELAPSED_EXT); q.push(query); }
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        cpu.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 0));
      }
      await new Promise((r) => setTimeout(r, 200));
      const g: number[] = [];
      const disjoint = timer ? gl.getParameter(timer.GPU_DISJOINT_EXT) : true;
      for (const x of q) { if (!disjoint && gl.getQueryParameter(x, gl.QUERY_RESULT_AVAILABLE)) g.push(gl.getQueryParameter(x, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(x); }
      const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
      return { gpu: med(g), cpu: med(cpu), samples: g.length };
    };
    const off1 = await run(false), on = await run(true), off2 = await run(false);
    // (each layer alone: the floor, the grass, the stood plants)
    const only = async (test: (o: THREE.Object3D) => boolean) => { cover!.object.children.forEach((o) => (o.visible = test(o))); const r = await run(true); cover!.object.children.forEach((o) => (o.visible = true)); return +(r.gpu - Math.min(off1.gpu, off2.gpu)).toFixed(3); };
    const layers = { floor: await only((o) => o.name === 'ground-floor'), grass: await only((o) => o.name === 'grass-field'), stood: await only((o) => o.name !== 'ground-floor' && o.name !== 'grass-field') } as Record<string, number>;
    for (const ring of ['near', 'mid', 'far']) layers[`ring-${ring}`] = await only((o) => o.name.startsWith('ground-') && o.name.includes(`-${ring}-`));
    for (const st of edited.stood ?? []) layers[st.id] = await only((o) => o.name.startsWith(`ground-${st.id}-`));
    // (T-980, &parts: each stood mesh alone, by ring and part)
    if (params.has('parts')) for (let k = 0; k < 4; k++) {
      // (the grass by layer: the other layers' materials hidden, as the field's update sets its meshes' visibility)
      const mats = (on: boolean) => cover!.fields.forEach((f) => f.object.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !o.name.startsWith(`grass-field-${k}-`) && !o.name.startsWith(`grass-field-heads-${k}-`)) m.visible = on; }));
      mats(false); layers[`grass-${k}`] = await only((o) => o.name === 'grass-field'); mats(true);
      const heads = (on: boolean) => cover!.fields.forEach((f) => f.object.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !o.name.startsWith(`grass-field-heads-${k}-`)) m.visible = on; }));
      heads(false); layers[`heads-${k}`] = await only((o) => o.name === 'grass-field'); heads(true);
    }
    if (params.has('parts')) for (const o of cover!.object.children) if (o.visible && o.name.startsWith('ground-') && o.name !== 'ground-floor' && (o as THREE.InstancedMesh).count) layers[o.name] = await only((x) => x === o);
    // (T-983: the trees a ground stands under, alone: the empty frame (sky and trees) against the sky alone; the
    // ground's figures above are measured with the trees in both frames)
    let treesMs: number | null = null;
    const fo = forest as Forest | null;
    if (fo) { cover!.object.visible = false; fo.group.visible = false; const sky = await run(false); fo.group.visible = true; const withTrees = await run(false); treesMs = +(withTrees.gpu - sky.gpu).toFixed(3); }
    cover!.object.visible = true; frame(2);
    const off = Math.min(off1.gpu, off2.gpu);
    W.__bench = { ground: edited.id, w, h, pr, quality, timer: !!timer, on, off1, off2, groundMs: +(on.gpu - off).toFixed(3), treesMs, layers, stats: structuredClone(cover!.stats), fields: cover!.fields.map((f) => f.stats.drawn) };
    W.__ready = true;
    return;
  }
  // (a still sets __ready once its measures are in: under &gpu they are read back asynchronously)
  if (!params.has('t')) W.__ready = true;
  // (a still: enough frames first for the stood plants' cells round the eye to be laid out, six a frame)
  if (params.has('t')) {
    // (&ringtest=near|mid&only=<id>: that plant alone, every one in that ring, nothing else; &measure=<id>: the floor
    // alone from 2.5 m straight above, then a grown <id> laid on it, each frame's mean colour, sRGB 0..255)
    const only = params.get('only');
    if (params.has('ringtest') || params.has('measure')) cover!.object.children.forEach((o) => (o.visible = params.has('measure') ? o.name === 'ground-floor' : !!only && o.name.startsWith(`ground-${only}-`)));
    // (T-986, &hide=floor,grass,stood: those layers left out of the still, to find which one carries a repeat)
    const hide = new Set((params.get('hide') ?? '').split(',').filter(Boolean));
    if (hide.size) cover!.object.children.forEach((o) => { const layer = o.name === 'ground-floor' ? 'floor' : o.name === 'grass-field' ? 'grass' : 'stood'; if (hide.has(layer)) o.traverse((c) => c.layers.disableAll()); });
    // (T-995: by the camera's layers, not `visible`, which the cover's update sets again each frame for stood plants)
    for (let i = 0; i < 60; i++) frame(num('t', 0));
    // (the picture just drawn: on WebGL read from the canvas; under &gpu (T-1115) the same view drawn again into a
    // render target of the canvas's size, multisampled as the canvas is, its materials writing their screen output
    // (tone-mapped sRGB bytes), read back with readRenderTargetPixelsAsync, rows turned to WebGL's bottom-first order)
    const dbs = renderer.getDrawingBufferSize(new THREE.Vector2()), wpx = dbs.x, hpx = dbs.y, buf = new Uint8Array(wpx * hpx * 4);
    let grabRT: THREE.RenderTarget | null = null;
    const grab = async () => {
      if (!gpuMod) { const gl = renderer.getContext(); gl.readPixels(0, 0, wpx, hpx, gl.RGBA, gl.UNSIGNED_BYTE, buf); return; }
      const r = renderer as unknown as { setRenderTarget(t: THREE.RenderTarget | null): void; render(s: THREE.Scene, c: THREE.Camera): void; readRenderTargetPixelsAsync(t: THREE.RenderTarget, x: number, y: number, w: number, h: number): Promise<Uint8Array> };
      grabRT ??= new THREE.RenderTarget(wpx, hpx, { samples: 4 });
      r.setRenderTarget(grabRT); r.render(scene, camera); r.setRenderTarget(null);
      const raw = await r.readRenderTargetPixelsAsync(grabRT, 0, 0, wpx, hpx);
      for (let j = 0; j < hpx; j++) buf.set(raw.subarray((hpx - 1 - j) * wpx * 4, (hpx - j) * wpx * 4), j * wpx * 4);
    };
    const mean = async (skip: boolean, box = 1) => {
      await grab();
      const sky = gpuMod ? (scene.background as THREE.Color).clone() : (scene.background as THREE.Color).clone().convertLinearToSRGB(), m = [0, 0, 0]; // (under &gpu the background is given in sRGB numbers already)
      let n = 0;
      for (let y = Math.floor((hpx * (1 - box)) / 2); y < hpx - Math.floor((hpx * (1 - box)) / 2); y += 2) for (let x = Math.floor((wpx * (1 - box)) / 2); x < wpx - Math.floor((wpx * (1 - box)) / 2); x += 2) {
        const p = (y * wpx + x) * 4;
        if (skip && Math.abs(buf[p] - sky.r * 255) + Math.abs(buf[p + 1] - sky.g * 255) + Math.abs(buf[p + 2] - sky.b * 255) < 12) continue;
        m[0] += buf[p]; m[1] += buf[p + 1]; m[2] += buf[p + 2]; n++;
      }
      return { rgb: m.map((v) => +(v / Math.max(1, n)).toFixed(1)), pixels: n };
    };
    const out: Record<string, unknown> = { stats: structuredClone(cover!.stats), heads: headsPerM2() };
    if (params.has('ringtest')) out.ringMean = await mean(true);
    // (T-978: window.__rings() measures again after a change made from outside, as hiding a layer)
    const rings = async () => {
      // (T-978, with &flat: the mean sRGB colour of the pixels whose ray meets the flat ground at each distance from
      // the camera's foot, in rings, so a near zone that differs from the field beyond shows as a step between rings)
      await grab();
      const edges = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12.5, 15, 20, 25, 30, 40, 50], sum = edges.map(() => [0, 0, 0, 0]);
      const ray = new THREE.Vector3(), eye = camera.position;
      for (let y = 0; y < hpx; y += 3) for (let x = 0; x < wpx; x += 3) {
        ray.set((x / wpx) * 2 - 1, (y / hpx) * 2 - 1, 0.5).unproject(camera).sub(eye);
        if (ray.y >= -1e-4) continue;
        const t = -eye.y / ray.y, d = Math.hypot(ray.x * t, ray.z * t);
        let k = edges.length - 1;
        while (k > 0 && d < edges[k]) k--;
        if (k >= edges.length - 1) continue;
        const p = (y * wpx + x) * 4, s = sum[k];
        s[0] += buf[p]; s[1] += buf[p + 1]; s[2] += buf[p + 2]; s[3]++;
      }
      return edges.slice(0, -1).map((e, k) => ({ from: e, to: edges[k + 1], n: sum[k][3], rgb: sum[k][3] > 200 ? sum[k].slice(0, 3).map((v) => Math.round(v / sum[k][3])) : null }));
        };
    W.__rings = () => { frame(num('t', 0)); return rings(); };
    W.__cover = cover; W.__scene = scene;
    if (params.has('rings')) out.rings = await rings();
    if (params.has('measure')) {
      out.floorMean = await mean(false, 0.5);
      const r = recipeOf(params.get('measure')!);
      if (r) { const n = normalise(r), p = createPlant(grow(n), n); p.position.copy(camera.position).setY(0); scene.add(p); frame(num('t', 0)); out.plantMean = await mean(false, 0.12); scene.remove(p); p.dispose(); }
    }
    W.__ground = { ...(W.__ground as object), ...out };
    W.__ready = true;
    return;
  }
  let last = performance.now();
  const loop = () => {
    requestAnimationFrame(loop);
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (walking) walked += speed * dt;
    frame(now / 1000);
    // (one frame's time, smoothed; the shown figure follows it only when it has moved by half a millisecond, at most every 250 ms)
    smoothMs = smoothMs ? smoothMs + (dt * 1000 - smoothMs) * 0.05 : dt * 1000;
    if (cover) {
      const s = cover.stats;
      if (shownMs < 0 || (Math.abs(smoothMs - shownMs) >= 0.5 && now - shownAt > 250)) { shownMs = smoothMs; shownAt = now; }
      const ms = shownMs.toFixed(1);
      if (!bare && info.contains(infoStats)) {
        if (infoTitle.dataset.name !== edited.name) { infoTitle.dataset.name = edited.name; infoTitle.replaceChildren(mk('h1', { textContent: edited.name }), mk('span', { textContent: groupOf(edited) })); }
        put('Frame', `${ms} ms`); put('Draw calls', String(s.drawCalls)); put('Triangles', `${(s.triangles / 1e6).toFixed(2)} M`); put('Plants stood', String(s.stood.plants));
        put('Floor', `${baked?.size} px · ${s.textureMB.toFixed(1)} MB`); put('Mode', walking ? 'Walking' : 'Standing');
      }
      const r = document.getElementById('readout');
      if (r) { const t = `frame ${ms} ms (whole page)\ntexture ${s.textureMB.toFixed(1)} MB (floor ${baked?.size} px)\nstood ${s.stood.plants} plants; rings near ${s.rings?.near.plants ?? 0}, mid ${s.rings?.mid.plants ?? 0}, flecks ${s.rings?.far.plants ?? 0}\n${(() => { const h = headsPerM2(); return h ? `flower heads a m²: near ${h.near}, mid ${h.mid}, far ${h.far}\n` : ''; })()}draw calls ${s.drawCalls} (floor ${s.floor.drawCalls}, grass ${s.grass.drawCalls}, stood ${s.stood.drawCalls})\ntriangles ${(s.triangles / 1e6).toFixed(2)} M (grass ${(s.grass.triangles / 1e6).toFixed(2)}, stood ${(s.stood.triangles / 1e6).toFixed(2)})\nbake ${baked?.ms.toFixed(0)} ms, cover ${(baked!.cover * 100).toFixed(0)}%${((W.__ground as { missing?: string[] })?.missing ?? []).length ? `\nleft out (no recipe): ${(W.__ground as { missing: string[] }).missing.join(', ')}` : ''}`; if (r.textContent !== t) r.textContent = t; }
    }
  };
  loop();
}
void main().catch((e) => { document.getElementById('info')!.textContent = String(e?.stack ?? e); W.__error = String(e?.stack ?? e); });
