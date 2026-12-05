// The inspector: collapsible groups of controls built from the recipe schema at run time, so a field added to
// core's schema() shows up here with no change. Numbers get a slider, enums a segmented control or select,
// colours a swatch and hex field, booleans a switch. A control only reports edits; main.ts owns the recipe.
import { EPIPHYTE_FIELDS, EPIPHYTE_HOSTS, LAYERS, schema, type Epiphyte, type Kind, type Recipe } from '@foliage/core';
import { leafAtlasOptions, paintLeafAtlas } from '@foliage/three';
import { fieldGroup, fieldUi } from './labels';
import { el, enumRow, groupIn, nextId, rowOf, sliderRow, toggleRow, type Built, type Control, type Spec, type Value } from './controls';

export type Where = 'root' | (typeof LAYERS)[number];

export interface InspectorApi {
  edit(where: Where, key: string, value: Value): void;
  randomise(): void;
  reset(): void;
  setSeed(seed: number): void;
  /** The Grow button: the plant's age animated from seedling to grown. */
  grow(): void;
  /** The Impostor toggle: the plant's baked impostor shown in its place. */
  impostor: { on: boolean; set(v: boolean): void };
  scene: { wind: number; light: string; lights: readonly string[]; brush: boolean; setWind(v: number): void; setLight(v: string): void; setBrush(v: boolean): void };
}

const HEX = /^#?([0-9a-f]{6})$/i;

function colourRow(spec: Spec, onInput: (v: string) => void): Built {
  const id = nextId();
  const well = el('input', { type: 'color', id, className: 'well' });
  const hex = el('input', { type: 'text', className: 'hex', maxLength: 7, autocomplete: 'off', spellcheck: false, ariaLabel: `${spec.label} hex` });
  let current = String(spec.default);
  const paint = (v: string) => { current = v.toLowerCase(); well.value = current; hex.value = current; mark(current !== String(spec.default).toLowerCase()); };
  const { row, mark } = rowOf(spec, id, el('div', { className: 'colour' }, well, hex), () => { paint(String(spec.default)); onInput(String(spec.default)); });
  well.addEventListener('input', () => { paint(well.value); onInput(current); });
  hex.addEventListener('keydown', (e) => { if (e.key === 'Enter') hex.blur(); e.stopPropagation(); });
  hex.addEventListener('change', () => {
    const m = HEX.exec(hex.value.trim());
    if (m) { paint(`#${m[1]}`); onInput(current); } else hex.value = current;
  });
  return { row, set: (v) => paint(String(v)) };
}

const build = (spec: Spec, onInput: (v: Value) => void): Built => {
  if (spec.type === 'colour') return colourRow(spec, onInput);
  if (spec.type === 'bool' || spec.type === 'boolean') return toggleRow(spec, onInput);
  if (spec.type === 'enum' || spec.options) return enumRow(spec, onInput);
  return sliderRow(spec, onInput);
};

const DETAIL: Spec = { key: 'detail', label: 'Detail', type: 'number', min: 0, max: 1, step: 0.01, default: 1 };
// (the year, 0 early spring .. 0.25 summer .. 0.6 autumn .. 1 winter, and how grown the plant is; core's SEASON, AGE)
const SEASON: Spec = { key: 'season', label: 'Season', type: 'number', min: 0, max: 1, step: 0.01, default: 0.25 };
const AGE: Spec = { key: 'age', label: 'Age', type: 'number', min: 0, max: 1, step: 0.01, default: 1 };
// (snow lying on the plant, core's SNOW: drawn by the materials only)
const SNOW: Spec = { key: 'snow', label: 'Snow', type: 'number', min: 0, max: 1, step: 0.01, default: 0 };
const GROUPS: [Where, string][] = [['structure', 'Structure'], ['foliage', 'Leaf'], ['surface', 'Surface'], ['motion', 'Motion']];

// (the sub-groups' order: the leaf's from its outline to its place on the twig; branch levels by number)
const ORDER = ['Shape', 'Edge', 'Surface', 'Colour', 'Arrangement'];

/** The leaf preview: the atlas's first cell (one single leaf, stem at the bottom), painted small from the recipe, so
 * the leaf can be seen while its sliders move. Repainted on the next frame after a change of anything it shows. */
function leafPreview(): { el: HTMLElement; update(r: Recipe): void } {
  const canvas = el('canvas', { width: 128, height: 128, className: 'leaf-preview', ariaLabel: 'Leaf preview', role: 'img' });
  const wrap = el('div', { className: 'leaf-preview-row' }, canvas);
  let key = '', queued: Recipe | null = null;
  const paint = () => {
    const r = queued!; queued = null;
    const a = paintLeafAtlas(leafAtlasOptions(r, 512)), C = 128, g = canvas.getContext('2d');
    if (!g) return;
    const img = g.createImageData(C, C);
    // (row 0 of the atlas is v = 0, the stem's end: drawn at the bottom)
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const s = (y * 512 + x) * 4, d = ((C - 1 - y) * C + x) * 4;
      for (let c = 0; c < 4; c++) img.data[d + c] = a.colour[s + c];
    }
    g.putImageData(img, 0, 0);
  };
  return {
    el: wrap,
    update(r) {
      const k = JSON.stringify(leafAtlasOptions(r, 512));
      if (k === key) return;
      key = k;
      if (!queued) requestAnimationFrame(paint);
      queued = r;
    },
  };
}

/** A scene's own controls: what the scene panel shows and changes. */
export interface SceneControls {
  seed: number; radius: number; density: number; tier: string; tiers: readonly string[];
  setSeed(n: number): void; randomise(): void; setRadius(v: number): void; setDensity(v: number): void; setTier(v: string): void;
}

export interface Inspector {
  render(recipe: Recipe): void;
  sync(recipe: Recipe): void;
  /** Shows a scene's controls only (seed, radius, density, quality, then wind and light) in place of a recipe's. */
  renderScene(scene: SceneControls): void;
}

export function createInspector(host: HTMLElement, api: InspectorApi): Inspector {
  const open = new Map<string, boolean>();
  let bound: { where: Where; key: string; c: Control; spec: Spec }[] = [];
  let builtKind: Kind | 'scene' | null = null;
  let seedInput: HTMLInputElement;
  let windC: Built, lightC: Built, brushC: Built, impostorC: Built;
  let preview: ReturnType<typeof leafPreview> | null = null;

  const group = groupIn(open);
  // (a collapsed sub-group inside a layer's group: Shape, Edge, ... of the leaf; Level 2 .. 5 of the branches)
  const sub = (title: string, ...kids: HTMLElement[]) => {
    const d = el('details', { className: 'subgroup', open: open.get(`sub:${title}`) ?? false }, el('summary', {}, title), ...kids);
    d.addEventListener('toggle', () => open.set(`sub:${title}`, d.open));
    return d;
  };
  const bind = (where: Where, spec: Spec) => {
    const b = build(spec, (v) => api.edit(where, spec.key, v));
    bound.push({ where, key: spec.key, c: b, spec });
    return b.row;
  };

  const plantGroup = () => {
    seedInput = el('input', { type: 'text', className: 'seed', inputMode: 'numeric', autocomplete: 'off', ariaLabel: 'Seed' });
    const commit = (n: number) => { if (Number.isInteger(n) && n >= 0 && n <= 4294967295) api.setSeed(n); else seedInput.value = seedInput.dataset.v ?? ''; };
    seedInput.addEventListener('change', () => commit(Number(seedInput.value.trim() || NaN)));
    seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') seedInput.blur();
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); commit(Number(seedInput.dataset.v) + (e.key === 'ArrowUp' ? 1 : -1)); }
      e.stopPropagation();
    });
    const step = (d: number, text: string, label: string) => el('button', { type: 'button', className: 'step', textContent: text, ariaLabel: label, onclick: () => commit(Number(seedInput.dataset.v) + d) });
    const seedRow = el('div', { className: 'row' }, el('label', { htmlFor: 'seed' }, 'Seed'), el('div', { className: 'seedbox' }, step(-1, '−', 'Previous seed'), seedInput, step(1, '+', 'Next seed')));
    seedInput.id = 'seed';
    const actions = el('div', { className: 'actions' },
      el('button', { type: 'button', className: 'button', onclick: api.randomise, title: 'A new seed (R)' }, 'Randomise', el('kbd', {}, 'R')),
      el('button', { type: 'button', className: 'button quiet', onclick: api.grow, title: 'Grow it from a seedling (age 0 to 1)' }, 'Grow'),
      el('button', { type: 'button', className: 'button quiet', onclick: api.reset, title: "Restore the plant's recipe file" }, 'Reset'));
    impostorC = toggleRow({ key: 'impostor', label: 'Impostor', type: 'bool', default: false }, (v) => api.impostor.set(v));
    return group('Plant', seedRow, bind('root', DETAIL), bind('root', SEASON), bind('root', SNOW), bind('root', AGE), impostorC.row, actions);
  };

  const sceneGroup = () => {
    const wind = windC = sliderRow({ key: 'wind', label: 'Wind', type: 'number', min: 0, max: 1, step: 0.01, default: 0.35 }, (v) => api.scene.setWind(v));
    const light = lightC = enumRow({ key: 'light', label: 'Light', type: 'enum', options: api.scene.lights, default: 'studio' }, (v) => api.scene.setLight(v));
    const brush = brushC = toggleRow({ key: 'brush', label: 'Hover brush', type: 'bool', default: true }, (v) => api.scene.setBrush(v));
    return group('Scene', wind.row, light.row, brush.row);
  };

  // A scene: its seed (typed or stepped), radius, density of the small plants and quality tier, then the stage's own.
  const renderScene = (sc: SceneControls) => {
    builtKind = 'scene';
    bound = [];
    const seed = el('input', { type: 'text', className: 'seed', inputMode: 'numeric', autocomplete: 'off', ariaLabel: 'Seed', id: 'seed', value: String(sc.seed) });
    const commit = (n: number) => { if (Number.isInteger(n) && n >= 0 && n <= 4294967295) sc.setSeed(n); else seed.value = String(sc.seed); };
    seed.addEventListener('change', () => commit(Number(seed.value.trim() || NaN)));
    seed.addEventListener('keydown', (e) => { if (e.key === 'Enter') seed.blur(); e.stopPropagation(); });
    const step = (d: number, text: string, label: string) => el('button', { type: 'button', className: 'step', textContent: text, ariaLabel: label, onclick: () => commit(Number(seed.value) + d) });
    const seedRow = el('div', { className: 'row' }, el('label', { htmlFor: 'seed' }, 'Seed'), el('div', { className: 'seedbox' }, step(-1, '−', 'Previous seed'), seed, step(1, '+', 'Next seed')));
    const radius = sliderRow({ key: 'radius', label: 'Radius', type: 'number', min: 1.5, max: 8, step: 0.1, unit: 'm', default: sc.radius }, (v) => sc.setRadius(v));
    const density = sliderRow({ key: 'density', label: 'Density', type: 'number', min: 0.25, max: 2, step: 0.05, default: 1 }, (v) => sc.setDensity(v));
    const tier = enumRow({ key: 'tier', label: 'Quality', type: 'enum', options: sc.tiers, default: sc.tier }, (v) => sc.setTier(v));
    radius.set(sc.radius); density.set(sc.density); tier.set(sc.tier);
    const actions = el('div', { className: 'actions' }, el('button', { type: 'button', className: 'button', onclick: sc.randomise, title: 'A new seed (R)' }, 'Randomise', el('kbd', {}, 'R')));
    host.replaceChildren(group('Scene layout', seedRow, radius.row, density.row, tier.row, actions), sceneGroup());
    windC.set(api.scene.wind); lightC.set(api.scene.light); brushC.set(api.scene.brush);
  };

  // Epiphytes (hosts only): one block per entry (type, amount, height, seed, remove) and an Add button. Rebuilt when
  // the list changes; every edit hands the whole new list to the recipe's root field.
  let epiBox: HTMLElement | null = null, epiLast = '';
  const epiField = (k: string) => EPIPHYTE_FIELDS.find((f) => f.key === k)!;
  const epiphytes = (recipe: Recipe) => {
    const list = (recipe.epiphytes ?? []) as Epiphyte[], text = JSON.stringify(list);
    if (!epiBox || text === epiLast) return;
    epiLast = text;
    const set = (next: Epiphyte[]) => api.edit('root', 'epiphytes', next as unknown as Value);
    const blocks = list.map((e, i) => {
      const put = (k: string) => (v: Value) => set(list.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
      const type = enumRow({ ...epiField('type'), label: 'Type' } as Spec, put('type'));
      const amount = sliderRow({ ...epiField('amount'), label: 'Amount', step: 0.01 } as Spec, put('amount'));
      const height = sliderRow({ ...epiField('height'), label: 'Height', step: 0.1, unit: 'm' } as Spec, put('height'));
      const seed = sliderRow({ ...epiField('seed'), label: 'Seed', max: 999, step: 1 } as Spec, put('seed'));
      type.set(e.type); amount.set(e.amount); height.set(e.height); seed.set(e.seed);
      const remove = el('button', { type: 'button', className: 'button quiet', onclick: () => set(list.filter((_, j) => j !== i)) }, 'Remove');
      return sub(`${i + 1}. ${e.type}`, type.row, amount.row, height.row, seed.row, el('div', { className: 'actions' }, remove));
    });
    const add = el('button', { type: 'button', className: 'button quiet', disabled: list.length >= 8, onclick: () => set([...list, { type: list.length ? 'moss' : 'ivy', amount: 0.5, height: 4, seed: list.length + 1 }]) }, 'Add epiphyte');
    epiBox.replaceChildren(...blocks, el('div', { className: 'actions' }, add));
  };

  const render = (recipe: Recipe) => {
    if (builtKind !== recipe.kind) {
      builtKind = recipe.kind;
      bound = [];
      const s = schema(recipe.kind) as unknown as Record<string, readonly Spec[]>;
      preview = s.foliage?.length ? leafPreview() : null;
      const layer = (w: Where, title: string) => {
        const top: HTMLElement[] = w === 'foliage' && preview ? [preview.el] : [], subs = new Map<string, HTMLElement[]>();
        for (const f of s[w]) {
          const row = bind(w, { ...f, ...fieldUi(recipe.kind, f) }), g = fieldGroup(recipe.kind, w, f.key);
          if (!g) top.push(row); else subs.set(g, [...(subs.get(g) ?? []), row]);
        }
        return group(title, ...top, ...[...subs].sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b) || a.localeCompare(b)).map(([t, rows]) => sub(t, ...rows)));
      };
      epiBox = EPIPHYTE_HOSTS.includes(recipe.kind) ? el('div', {}) : null;
      epiLast = '';
      host.replaceChildren(plantGroup(), ...GROUPS.filter(([w]) => s[w]?.length).map(([w, title]) => layer(w, title)), ...(epiBox ? [group('Epiphytes', epiBox)] : []), sceneGroup());
    }
    epiphytes(recipe);
    sync(recipe);
  };
  const sync = (recipe: Recipe) => {
    const r = recipe as unknown as Record<string, Record<string, Value> | Value>;
    for (const { where, key, c, spec } of bound) {
      const v = where === 'root' ? r[key] : (r[where] as Record<string, Value> | undefined)?.[key];
      c.set((v ?? spec.default) as Value);
    }
    windC.set(api.scene.wind); lightC.set(api.scene.light); brushC.set(api.scene.brush);
    impostorC.set(api.impostor.on);
    epiphytes(recipe);
    preview?.update(recipe);
    if (document.activeElement !== seedInput) seedInput.value = String(recipe.seed);
    seedInput.dataset.v = String(recipe.seed);
  };
  return { render, sync, renderScene };
}
