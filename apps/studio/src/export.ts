// Export GLB: a small popover under the top bar (levels of detail, textures, compression), the resulting size and
// triangles worked out as the choices change, and a download of <id>.glb. The exporter is loaded on first use, so
// it costs nothing until someone asks for a file. Also the lazily worked-out size for the museum label.
import type { Recipe } from '@foliage/core';
import type { BarkPackFiles, ExportOptions, ExportResult, GameForm, GameMeshData, ImpostorAtlas, LeafPackFiles } from '@foliage/export';
import type { GameAtlas, GameBake, GamePlant } from '@foliage/three/game';
import type { Mesh, MeshStandardMaterial } from 'three';
import { loadGame } from './game-load';

const LODS = [1, 0.4, 0.1];
const loadExporter = () => import('@foliage/export');

// A recipe's scanned bark pack as the exporter takes it (its 512-pixel maps, as the CLI embeds them), fetched from the
// studio's own origin (vite serves assets/ at the base); null for no pack or if the files are not there.
const packs = new Map<string, Promise<BarkPackFiles | null>>();
function barkPackOf(recipe: Recipe): Promise<BarkPackFiles | null> {
  const type = recipe.surface?.barkPack;
  if (!type || type === 'none') return Promise.resolve(null);
  let hit = packs.get(type);
  if (!hit) {
    const get = async (f: string) => {
      const res = await fetch(`${import.meta.env.BASE_URL}bark/${type}/${f}`);
      if (!res.ok) throw new Error(`${f} answered ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    };
    hit = Promise.all([get('color-512.jpg'), get('normal.jpg'), get('orm-512.jpg')]).then(([color, normal, orm]) => ({ type, color, normal, orm })).catch(() => null);
    packs.set(type, hit);
  }
  return hit;
}

// A recipe's scanned leaf pack as the exporter embeds it (its 512 palette PNG and 128 normal map); null for none.
const leafPacks = new Map<string, Promise<LeafPackFiles | null>>();
function leafPackOf(recipe: Recipe): Promise<LeafPackFiles | null> {
  const name = recipe.foliage?.leafPack;
  if (!name || name === 'none') return Promise.resolve(null);
  let hit = leafPacks.get(name);
  if (!hit) {
    const get = (f: string) => fetch(`${import.meta.env.BASE_URL}leaf/${name}/${f}`).then((r) => { if (!r.ok) throw new Error(`${f} answered ${r.status}`); return r.arrayBuffer(); }).then((b) => new Uint8Array(b));
    hit = Promise.all([get('glb-color.png'), get('glb-normal.png')]).then(([color, normal]) => ({ name, color, normal })).catch(() => null);
    leafPacks.set(name, hit);
  }
  return hit;
}

// (one result kept per recipe and choice, so the download hands over exactly the bytes whose size was shown)
const cache = new Map<string, Promise<ExportResult>>();
function exported(recipe: Recipe, options: ExportOptions, bake?: () => ImpostorAtlas | null): Promise<ExportResult> {
  const key = JSON.stringify([recipe, options]);
  let hit = cache.get(key);
  if (!hit) {
    // (an impostor is baked with the stage's WebGL context, then handed to the exporter as pictures)
    // (T-919: a recipe naming a shipped mesh hands over that file, already engine-ready with its levels and maps)
    const mesh = (recipe.structure as { mesh?: string }).mesh;
    hit = mesh && mesh !== 'none' ? Promise.all([loadExporter(), fetch(`${import.meta.env.BASE_URL}mesh/${mesh}.glb`).then((r) => { if (!r.ok) throw new Error(mesh); return r.arrayBuffer(); })]).then(([m, buf]) => m.shippedResult(options.engine === 'godot' || options.engine === 'unity' || options.engine === 'unreal' ? m.plainShipped(new Uint8Array(buf)) : new Uint8Array(buf)))
      : Promise.all([loadExporter(), options.textures === false ? null : barkPackOf(recipe), options.textures === false ? null : leafPackOf(recipe)]).then(([m, barkPack, leafPack]) =>
      m.exportPlant(recipe, { ...options, ...(options.impostor ? { impostor: bake?.() ?? true } : {}), barkPack, leafPack }));
    cache.set(key, hit);
    if (cache.size > 8) cache.delete(cache.keys().next().value!);
  }
  return hit;
}

// ---- T-946: the game tier's forms (Detailed, Game near, Game far, All levels) ----
// The card forms are the ones the stage's level switch bakes (levels.ts holds the bake; one is made if there is none),
// read back from their three.js meshes as plain arrays and handed with their baked pictures to @foliage/export's
// exportGame. T-950: Game near is by default the leaf form, core's growGameLeaf (the detailed plant thinned to
// core's gameLeafBudget triangles), grown here as the level switch grows it and written with the detailed file's own leaf
// atlas and bark; "Near as cards" writes the baked cards instead (the cheaper form). T-957: a tree's far is the leaf
// form too (growGameLeaf at the far budget, written on the same pictures, so All levels for a tree needs no bake);
// "Far as cards" writes the baked cards instead, and a bush's far is always the cards.
type Form = 'detailed' | 'near' | 'far' | 'all';
/** T-950: the near choices: the baked cards in place of the leaf form, the game bark picture on the leaf form's bark.
 * T-957: and the far as the baked cards in place of a tree's leaf far. */
interface NearChoice { cards: boolean; barkPicture: boolean; mirrored: boolean; farCards: boolean }
// (T-957: which plants take the leaf far, and its grow options, are core's (T-956, @foliage/core/game): gameFarForm
// (trees the leaf form, except rosettes and bare crowns; bushes the cards) and gameFarLeafOptions (a tree's 2,000
// triangles, the owner's choice, T-955), so the file's far is the one the stage draws)
export type GameSource = (o?: { cards?: boolean }) => Promise<GameBake | null>;
interface GameOut { glb: Uint8Array; gzip: number; pictures: number; lods: { name: string; form: string; triangles: number }[]; atlas: number[] }
/** A game mesh's arrays as core made them (gameBufferGeometry hands them to three.js as they are). */
function meshData(mesh: Mesh): GameMeshData {
  const g = mesh.geometry, a = (n: string) => g.getAttribute(n)?.array as Float32Array | undefined;
  const count = g.getAttribute('position').count;
  // (T-957: the far cards' bark since T-954 is the baked bark atlas's mesh, which has no baked shade: white, the atlas
  // carrying the bark's colour; without this every Game far and All levels export failed)
  return { positions: a('position')!, normals: a('normal')!, uvs: a('uv')!, wind: a('wind')!, colour: a('color') ?? new Float32Array(count * 3).fill(1), occlusion: a('occlusion') ?? new Float32Array(count), indices: g.index!.array as Uint32Array, ...(a('tangent') ? { tangent: a('tangent') } : {}) };
}
async function gameFormOf(m: typeof import('@foliage/export'), plant: GamePlant, atlas: GameAtlas | undefined): Promise<GameForm> {
  // (under WebGPU the bark is a node material, which keeps the classic `map` as userData.colourMap, T-1130)
  const bm = plant.parts.bark.material as MeshStandardMaterial, map = bm.map ?? (bm.userData?.colourMap as MeshStandardMaterial['map'] | undefined), img = map?.image as { data: Uint8Array; width: number; height: number } | undefined;
  // (the colour's level 0 as the runtime draws it: its alpha held to the true cover, coverMipsTrue in game.ts)
  const level0 = (atlas?.texture.mipmaps as { data: Uint8Array }[] | undefined)?.[0]?.data ?? atlas?.colour;
  const pictures = await m.gamePictures(atlas && level0 ? { size: atlas.size, colour: level0, normal: atlas.normal } : null, img?.data ? img : null);
  return { parts: { bark: meshData(plant.parts.bark), leaves: meshData(plant.parts.leaves) }, pictures };
}
const gameCache = new Map<string, Promise<GameOut>>();
async function gzipBytes(b: Uint8Array) {
  const r = new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('gzip')).getReader();
  let n = 0;
  for (let c = await r.read(); !c.done; c = await r.read()) n += c.value.length;
  return n;
}
function exportedGame(recipe: Recipe, options: ExportOptions, form: Exclude<Form, 'detailed'>, source: GameSource, choice: NearChoice): Promise<GameOut> {
  const key = JSON.stringify([recipe, options, form, choice]);
  let hit = gameCache.get(key);
  if (!hit) {
    hit = (async () => {
      const withNear = form !== 'far', leafNear = withNear && !choice.cards;
      // (T-957: a tree's far the leaf form unless the cards are asked for; a bush's the cards)
      const core = await import('@foliage/core/game');
      const withFar = form !== 'near', leafFar = withFar && !choice.farCards && core.gameFarForm(recipe).form === 'leaf', cardsFar = withFar && !leafFar;
      // (the bake only where cards are written or the game bark picture is wanted; the detailed file's packs where its
      // materials are: the detailed level, or a leaf form, which wears them)
      const baked = cardsFar || (withNear && choice.cards) || (leafNear && choice.barkPicture), packs = options.textures !== false && (form === 'all' || leafNear || leafFar);
      const [m, bake, barkPack, leafPack, game] = await Promise.all([loadExporter(), baked ? source({ cards: choice.cards }) : null, packs ? barkPackOf(recipe) : null, packs ? leafPackOf(recipe) : null, leafNear || leafFar ? loadGame() : null]);
      if (baked && !bake) throw new Error('game forms are for trees and bushes');
      // (T-948: a bake whose near is the leaf form has no near atlas to write)
      if (withNear && choice.cards && bake!.nearForm !== 'cards') throw new Error('the GLB needs the baked cards near form');
      const near = withNear && choice.cards ? await gameFormOf(m, bake!.near as GamePlant, bake!.atlases.near) : undefined, far = cardsFar ? await gameFormOf(m, bake!.far, bake!.atlases.far) : undefined;
      const leaf = leafNear ? game!.growGameLeaf(recipe, { budget: core.gameLeafBudget(recipe) }) : undefined;
      const farLeaf = leafFar ? game!.growGameLeaf(recipe, core.gameFarLeafOptions(recipe)) : undefined;
      // (T-957: since T-954 the far cards' bark wears a baked atlas on its own coordinates, not the repeating game bark
      // picture, so there is no picture to lay on the near bark: refused rather than written wrong)
      if (leafNear && choice.barkPicture && (bake!.far.parts.bark.material as MeshStandardMaterial).userData?.barkAtlas) throw new Error('the game bark picture is no longer baked (the far bark is a baked atlas since T-954)');
      const leafBarkPicture = leafNear && choice.barkPicture ? (far ?? await gameFormOf(m, bake!.far, undefined)).pictures?.bark : undefined;
      const { impostor: _i, lods: _l, ...o } = options;
      const res = await m.exportGame({ recipe, leaf, near, far, farLeaf, leafBarkPicture, detailed: form === 'all' }, { ...o, barkPack, leafPack, leafBark: choice.barkPicture ? 'picture' : 'detailed', leafFaces: choice.mirrored ? 'mirrored' : 'two-sided' });
      // (the pictures as stored: each once, the leaf form's being the detailed file's own)
      const pictures = m.sizeBreakdown(res.glb).filter((b) => b.name.startsWith('picture ')).reduce((n, b) => n + b.bytes, 0);
      return { glb: res.glb, gzip: await gzipBytes(res.glb), pictures, lods: res.lods, atlas: [near ? bake!.atlases.near?.size ?? 0 : 0, far ? bake!.atlases.far?.size ?? 0 : 0] };
    })();
    gameCache.set(key, hit);
    hit.catch(() => gameCache.delete(key));
    if (gameCache.size > 6) gameCache.delete(gameCache.keys().next().value!);
  }
  return hit;
}

const kb = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const fmt = new Intl.NumberFormat('en');

/** The size of the default export (full detail, textures), for the label: worked out when the page is idle. */
export function glbSize(recipe: Recipe): Promise<string> {
  return exported(recipe, {}).then((r) => kb(r.glb.length));
}

/** Saves bytes as a file through a temporary link. */
function download(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'model/gltf-binary' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface ExportPopover { toggle(anchor?: HTMLElement): void; close(): void; readonly isOpen: boolean }

/** The popover, attached to `host` (the stage). `recipe()` gives the recipe being edited when it opens. */
// T-990: a scene as one GLB (@foliage/export's sceneInput reads the built scene, exportScene writes it: each plant
// once, a node a copy, a dressed rock's tide paint and belts baked to vertex colours). Kept per scene object and choice.
const sceneCache = new WeakMap<object, Map<string, Promise<{ glb: Uint8Array; triangles: number; instances: number; gzip: number }>>>();
function exportedScene(obj: object, id: string, options: ExportOptions) {
  const { lods: _l, impostor: _i, ...o } = options, key = JSON.stringify(o);
  let byChoice = sceneCache.get(obj);
  if (!byChoice) sceneCache.set(obj, (byChoice = new Map()));
  let hit = byChoice.get(key);
  if (!hit) {
    hit = loadExporter().then(async (m) => { const r = await m.exportScene(m.sceneInput(obj as never, id, undefined, { meanColour }), o); return { ...r, gzip: await gzipBytes(r.glb) }; });
    byChoice.set(key, hit);
    hit.catch(() => byChoice!.delete(key));
  }
  return hit;
}
/** A material's mean linear colour: its picture read small through a canvas (sRGB decoded), times its colour factor. */
function meanColour(material: unknown): [number, number, number] | null {
  const m = material as { color?: { r: number; g: number; b: number }; map?: { image?: CanvasImageSource } } | undefined, img = m?.map?.image;
  if (!m?.color || !img) return null;
  try {
    const c = Object.assign(document.createElement('canvas'), { width: 16, height: 16 }), x = c.getContext('2d')!;
    x.drawImage(img, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data, s = [0, 0, 0], lin = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += lin(d[i + k]);
    return [s[0] / 256 * m.color.r, s[1] / 256 * m.color.g, s[2] / 256 * m.color.b];
  } catch { return null; }
}
export type SceneSource = () => { obj: object; id: string } | null;

export function createExportPopover(host: HTMLElement, recipe: () => Recipe, toast: (m: string) => void, bake?: (r: Recipe) => ImpostorAtlas | null, game?: GameSource, scene?: SceneSource): ExportPopover {
  const box = document.createElement('div');
  box.className = 'popover';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Export GLB');
  box.hidden = true;
  box.innerHTML = `
    <fieldset name="what"><legend>What</legend>
      <label><input type="radio" name="form" value="detailed" checked> Detailed</label>
      <label title="The game tier's near form: the detailed plant thinned to 12,000 triangles (7,000 for a bush), wearing the detailed leaf atlas and bark"><input type="radio" name="form" value="near"> Game near</label>
      <label title="The game tier's far form: for a tree the detailed plant thinned to 2,000 triangles with larger leaves, wearing the detailed leaf atlas and bark; for a bush the baked cards"><input type="radio" name="form" value="far"> Game far</label>
      <label title="Detailed, near and far in one file, as levels of detail with their switch distances"><input type="radio" name="form" value="all"> All levels</label>
      <label title="Write the near level as the baked cluster cards (fewer triangles, its own baked pictures) in place of the thinned leaves"><input type="checkbox" name="nearCards"> Near as cards</label>
      <label title="Write a tree's far level as the baked cluster cards (494 triangles, its own baked pictures) in place of the thinned leaves (a bush's far, and a rosette or bare tree's, is always the cards)"><input type="checkbox" name="farCards"> Far as cards</label>
      <label title="The near level's bark in the game tier's small bark picture (shared with far) in place of the detailed bark tiles"><input type="checkbox" name="nearBark"> Near bark as the game picture</label>
      <label title="Each near leaf twice, once each way round, so a plain engine material lights its back as the stage does instead of near black (the default: twice the leaf triangles, the same vertices and pixels; untick for one double-sided face)"><input type="checkbox" name="nearMirror" checked> Near leaves lit on both faces</label>
    </fieldset>
    <fieldset name="lods"><legend>Levels of detail</legend>
      <label><input type="radio" name="lod" value="1" checked> Full detail</label>
      <label><input type="radio" name="lod" value="3"> With 3 levels (LOD0–2)</label>
    </fieldset>
    <fieldset><legend>Contents</legend>
      <label><input type="checkbox" name="textures" checked> Textures (leaf atlas, bark)</label>
      <label><input type="checkbox" name="compress" checked> Meshopt compression</label>
      <label><input type="checkbox" name="impostor"> Include impostor (2 triangles + atlas)</label>
    </fieldset>
    <label>For <select name="engine"><option value="">three.js, Babylon.js (smallest)</option><option value="godot">Godot</option><option value="blender">Blender</option><option value="unity">Unity</option><option value="unreal">Unreal</option></select></label>
    <p class="hint">The smallest file needs a loader with meshopt and quantisation support. Pick Godot or Blender for a file that opens there (larger, uncompressed).</p>
    <div class="result" aria-live="polite"></div>
    <button type="button" class="chip primary" name="download">Download</button>`;
  box.addEventListener('pointerdown', (e) => e.stopPropagation());
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  host.append(box);
  const result = box.querySelector<HTMLElement>('.result')!;
  const button = box.querySelector<HTMLButtonElement>('button[name=download]')!;
  const choice = (): ExportOptions => ({
    lods: (box.querySelector<HTMLInputElement>('input[name=lod]:checked')!.value === '3') ? LODS : [1],
    textures: box.querySelector<HTMLInputElement>('input[name=textures]')!.checked,
    compress: box.querySelector<HTMLInputElement>('input[name=compress]')!.checked ? 'meshopt' : 'none',
    ...(box.querySelector<HTMLInputElement>('input[name=impostor]')!.checked ? { impostor: true } : {}),
    // (T-921: an engine's preset sets compression, quantisation and the wind's place, over the checkbox)
    ...(engineOf() ? { engine: engineOf(), compress: undefined } : {}),
  });
  const formOf = () => box.querySelector<HTMLInputElement>('input[name=form]:checked')!.value as Form;
  const nearCards = box.querySelector<HTMLInputElement>('input[name=nearCards]')!, nearBark = box.querySelector<HTMLInputElement>('input[name=nearBark]')!, nearMirror = box.querySelector<HTMLInputElement>('input[name=nearMirror]')!, farCards = box.querySelector<HTMLInputElement>('input[name=farCards]')!;
  const nearOf = (): NearChoice => ({ cards: nearCards.checked, barkPicture: !nearCards.checked && nearBark.checked, mirrored: !nearCards.checked && nearMirror.checked, farCards: farCards.checked });
  const gameOk = () => !!game && !!current && (current.kind === 'tree' || current.kind === 'bush');
  /** Game forms only for a tree or a bush; the detailed choices that do not apply to them set aside while one is chosen. */
  function paintForm() {
    const ok = gameOk();
    for (const i of box.querySelectorAll<HTMLInputElement>('input[name=form]')) if (i.value !== 'detailed') { i.disabled = !ok; i.parentElement!.title = ok ? i.parentElement!.title.replace(/ \(trees and bushes only\)$/, '') : `${i.parentElement!.title.replace(/ \(trees and bushes only\)$/, '')} (trees and bushes only)`; }
    if (!ok && formOf() !== 'detailed') box.querySelector<HTMLInputElement>('input[name=form][value=detailed]')!.checked = true;
    const g = formOf() !== 'detailed';
    for (const i of box.querySelectorAll<HTMLInputElement>('input[name=lod], input[name=impostor]')) i.disabled = g;
    // (the near choices only where a near level is written; the bark picture only on the leaf form)
    const withNear = ok && (formOf() === 'near' || formOf() === 'all');
    nearCards.disabled = !withNear;
    nearBark.disabled = nearMirror.disabled = !withNear || nearCards.checked;
    // (T-957: the far choice only where a tree's far level is written; a bush's far is the cards)
    farCards.disabled = !(ok && current!.kind === 'tree' && (formOf() === 'far' || formOf() === 'all'));
  }
  const engineOf = () => (box.querySelector<HTMLSelectElement>('select[name=engine]')!.value || undefined) as ExportOptions['engine'];
  let current: Recipe | null = null, ask = 0;
  async function work() {
    if (!current) return;
    paintForm();
    const sc = scene?.();
    for (const f of box.querySelectorAll<HTMLFieldSetElement>('fieldset[name=what], fieldset[name=lods]')) f.disabled = !!sc;
    box.querySelector<HTMLInputElement>('input[name=impostor]')!.disabled = !!sc || formOf() !== 'detailed';
    if (sc) {
      const n = ++ask;
      result.textContent = 'Working out the size…';
      button.disabled = true;
      try {
        const out = await exportedScene(sc.obj, sc.id, choice());
        if (n !== ask) return;
        result.textContent = `${kb(out.glb.length)} (${kb(out.gzip)} gzipped) · ${fmt.format(out.triangles)} triangles · ${fmt.format(out.instances)} plants`;
        button.disabled = false;
      } catch (err) {
        if (n === ask) result.textContent = `Could not export: ${(err as Error).message}`;
      }
      return;
    }
    const n = ++ask, r = current, o = choice(), form = formOf();
    result.textContent = form === 'detailed' ? 'Working out the size…' : 'Baking and working out the size…';
    button.disabled = true;
    if (form !== 'detailed') {
      try {
        const out = await exportedGame(r, o, form, game!, nearOf());
        if (n !== ask) return;
        const atlas = out.atlas.filter((x) => x);
        result.textContent = `${kb(out.glb.length)} (${kb(out.gzip)} gzipped) · ${out.lods.map((l) => `${l.form} ${fmt.format(l.triangles)}`).join(' / ')} triangles · pictures ${kb(out.pictures)}${atlas.length ? ` (baked atlas ${atlas.join(' and ')} px)` : ''}`;
        button.disabled = false;
      } catch (err) {
        if (n === ask) result.textContent = `Could not export: ${(err as Error).message}`;
      }
      return;
    }
    try {
      const out = await exported(r, o, () => bake?.(r) ?? null);
      if (n !== ask) return;
      result.textContent = `${kb(out.glb.length)} · ${out.lods.map((l) => `${fmt.format(l.triangles)}`).join(' / ')} triangles`;
      button.disabled = false;
    } catch (err) {
      if (n === ask) result.textContent = `Could not export: ${(err as Error).message}`;
    }
  }
  box.addEventListener('change', work);
  button.addEventListener('click', async () => {
    if (!current) return;
    const sc = scene?.();
    if (sc) {
      const out = await exportedScene(sc.obj, sc.id, choice());
      download(out.glb, `${sc.id}.glb`);
      toast(`Saved ${sc.id}.glb`);
      close();
      return;
    }
    const r = current, form = formOf();
    if (form !== 'detailed') {
      const out = await exportedGame(r, choice(), form, game!, nearOf()), name = `${r.id}_${form === 'all' ? 'levels' : `game_${form}`}.glb`;
      download(out.glb, name);
      toast(`Saved ${name}`);
      close();
      return;
    }
    const out = await exported(r, choice(), () => bake?.(r) ?? null);
    download(out.glb, `${r.id}.glb`);
    toast(`Saved ${r.id}.glb`);
    close();
  });
  const outside = (e: PointerEvent) => { if (!box.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('[data-export]')) close(); };
  function open() {
    current = structuredClone(recipe());
    box.hidden = false;
    document.addEventListener('pointerdown', outside, true);
    box.querySelector<HTMLInputElement>('input')!.focus({ preventScroll: true });
    work();
  }
  function close() {
    box.hidden = true;
    document.removeEventListener('pointerdown', outside, true);
  }
  return {
    toggle() { if (box.hidden) open(); else close(); },
    close,
    get isOpen() { return !box.hidden; },
  };
}
