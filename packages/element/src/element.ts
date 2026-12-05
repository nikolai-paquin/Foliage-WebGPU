// <foliage-plant>: one plant, grown from a recipe, on a transparent or black background, with no interface.
//
//   <foliage-plant recipe='{"kind":"tree"}'></foliage-plant>
//   <foliage-plant src="/plants/birch.json" wind="0.6" light="backlit"><img src="birch.jpg" alt="A birch"></foliage-plant>
//
// Lazy: nothing (no recipe fetch, no WebGL context, no textures) is made until the element is near the viewport.
// The stage (from @foliage/three) pauses itself off screen and honours reduced motion. Where WebGL is missing, or the
// recipe cannot be read, the element's own children (an <img> poster, say) stay on show. The library makes no
// network calls except one fetch of `src`, which the page author chose. It cleans up completely when removed.
// Far off screen for a few seconds, it gives its WebGL context back (browsers keep only about 16 alive on a page)
// and leaves a snapshot picture in its place; back near the viewport it builds the stage again (contexts.ts).
// interactive="false" stops every answer to the pointer: no moving light, no push, no brushing, no turning.
import { grow } from '@foliage/core';
import { createPlant, createStage, loadBarkPack, motionOff, needsExtrasFor, type Lighting, type Plant, type Stage } from '@foliage/three';

// The add-on kinds (rocks, logs, mushrooms, litter, palms, bamboo, cacti) and epiphytes: this package's own chunk,
// loaded the first time a recipe needs it, so a page that shows only trees, bushes, grass, ferns and flowers never
// downloads it. Loaded once a page; a failed load is forgotten so the next plant can ask again.
let extras: Promise<typeof import('@foliage/three/extras')> | null = null;
const loadExtras = () => (extras ??= import('@foliage/three/extras').catch((err) => { extras = null; throw err; }));
import { LIGHTS, PLANT_ATTRIBUTES, LIVE_ATTRIBUTES, completeRecipe, meshName, parseDetail, parseRecipeText, parseSeed, readSettings, type Background, type Light, type Settings } from './options';
import type { Recipe } from '@foliage/core';
import { contextsToRelease } from './contexts';

// Every element holding a live context, checked once a second while any is (see contexts.ts).
const live = new Map<number, FoliagePlantElement>();
let ids = 0, sweepTimer: ReturnType<typeof setInterval> | 0 = 0;
function sweep() {
  const now = performance.now();
  for (const id of contextsToRelease([...live.entries()].map(([k, e]) => ({ id: k, ...e.contextState })), now)) live.get(id)?.releaseContext();
  if (!live.size && sweepTimer) { clearInterval(sweepTimer); sweepTimer = 0; }
}
function track(id: number, el: FoliagePlantElement | null) {
  if (el) live.set(id, el); else live.delete(id);
  if (live.size && !sweepTimer) sweepTimer = setInterval(sweep, 1000);
}

// (compile-time check that the light names here are the stage's own)
const _lights: readonly Lighting[] = LIGHTS;
void _lights;

// (written compactly: the element's size budget counts every byte of it)
const CSS = `:host{display:block;position:relative;width:100%;height:400px;overflow:hidden;contain:layout paint}:host([hidden]){display:none}.root{position:absolute;inset:0}.stage{position:absolute;inset:0}.snapshot{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.snapshot[hidden]{display:none}.fallback{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;transition:opacity .4s,visibility 0s}.fallback ::slotted(*){max-width:100%;max-height:100%}.fallback ::slotted(img){width:100%;height:100%;object-fit:contain}.root[data-state="ready"] .fallback{opacity:0;visibility:hidden;transition:opacity .4s,visibility 0s .4s;pointer-events:none}@media (prefers-reduced-motion:reduce){.fallback,.root[data-state="ready"] .fallback{transition:none}}`;

const Base: typeof HTMLElement = typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement;

export type FoliageState = 'idle' | 'loading' | 'ready' | 'error';

export class FoliagePlantElement extends Base {
  static observedAttributes = [...PLANT_ATTRIBUTES, ...LIVE_ATTRIBUTES];

  #root!: HTMLDivElement;
  #host!: HTMLDivElement;
  #observer: IntersectionObserver | null = null;
  #near = false; // whether it has been near the viewport (and so may make things)
  #visible = false;
  #stage: Stage | null = null;
  #plant: Plant | null = null;
  #stopFrame: (() => void) | null = null;
  #recipeProp: unknown = undefined; // set by `element.recipe = {...}`; wins over the attribute
  #load = 0; // counts loads, so a slow answer to an old one is ignored
  #abort: AbortController | null = null;
  #queued = false;
  #raf = 0;
  #last = 0;
  #state: FoliageState = 'idle';
  readonly #id = ++ids;
  #hiddenSince = 0;
  #recipe: Recipe | null = null; // the plant on show, to build again after the context was given back
  #released = false;
  #snapshot!: HTMLImageElement;

  /** How many <foliage-plant> elements hold a live WebGL context now. */
  static get liveContexts() { return live.size; }
  /** Whether this one is on screen, and since when it has not been (for contexts.ts). */
  get contextState() { return { visible: this.#visible, hiddenSince: this.#hiddenSince }; }
  /** Whether its context has been given back (a snapshot stands in until it is near the viewport again). */
  get released() { return this.#released; }

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    this.#root = document.createElement('div');
    this.#root.className = 'root';
    this.#root.dataset.state = 'idle';
    this.#host = document.createElement('div');
    this.#host.className = 'stage';
    const fallback = document.createElement('div');
    fallback.className = 'fallback';
    fallback.append(document.createElement('slot'));
    this.#snapshot = document.createElement('img');
    this.#snapshot.className = 'snapshot';
    this.#snapshot.alt = '';
    this.#snapshot.hidden = true;
    this.#root.append(this.#host, this.#snapshot, fallback);
    shadow.append(style, this.#root);
  }

  // ---- properties that mirror attributes ----
  get recipe(): unknown {
    if (this.#recipeProp !== undefined) return this.#recipeProp;
    const text = this.getAttribute('recipe');
    if (text === null) return null;
    const p = parseRecipeText(text);
    return p.ok ? p.value : null;
  }
  set recipe(value: unknown) {
    if (typeof value === 'string') { this.#recipeProp = undefined; this.setAttribute('recipe', value); return; }
    if (value === null || value === undefined) { this.#recipeProp = undefined; this.removeAttribute('recipe'); this.#schedule(); return; }
    this.#recipeProp = value;
    this.#schedule();
  }
  get src(): string | null { return this.getAttribute('src'); }
  set src(v: string | null) { if (v === null) this.removeAttribute('src'); else this.setAttribute('src', v); }
  get seed(): number | null { return parseSeed(this.getAttribute('seed')); }
  set seed(v: number | null) { if (v === null) this.removeAttribute('seed'); else this.setAttribute('seed', String(v)); }
  get detail(): number | null { return parseDetail(this.getAttribute('detail')); }
  set detail(v: number | null) { if (v === null) this.removeAttribute('detail'); else this.setAttribute('detail', String(v)); }
  get wind(): number { return this.#settings.wind; }
  set wind(v: number) { this.setAttribute('wind', String(v)); }
  get light(): Light { return this.#settings.light; }
  set light(v: Light) { this.setAttribute('light', v); }
  get interactive(): boolean { return this.#settings.interactive; }
  set interactive(v: boolean) { this.setAttribute('interactive', String(!!v)); }
  get turn(): number { return this.#settings.turn; }
  set turn(v: number) { this.setAttribute('turn', String(v)); }
  get background(): Background { return this.#settings.background; }
  set background(v: Background) { this.setAttribute('background', v); }
  /** 'idle' (nothing made yet), 'loading', 'ready' (the plant is on show) or 'error' (the children stay on show). */
  get state(): FoliageState { return this.#state; }

  get #settings(): Settings { return readSettings((n) => this.getAttribute(n)); }

  // ---- life cycle ----
  connectedCallback() {
    if (typeof IntersectionObserver === 'undefined') { this.#near = true; this.#schedule(); return; }
    this.#observer = new IntersectionObserver((entries) => {
      const e = entries[entries.length - 1];
      if (this.#visible && !e.isIntersecting) this.#hiddenSince = performance.now();
      this.#visible = e.isIntersecting;
      if (e.isIntersecting && !this.#near) { this.#near = true; this.#schedule(); }
      // (back near the viewport after giving its context back: the stage is built again)
      if (e.isIntersecting && this.#released && this.#recipe) this.#show(this.#recipe);
      this.#loop();
    }, { rootMargin: '200px' });
    this.#observer.observe(this);
  }
  disconnectedCallback() { this.#teardown(); }

  attributeChangedCallback(name: string, old: string | null, value: string | null) {
    if (old === value) return;
    if (name === 'recipe') this.#recipeProp = undefined;
    if ((PLANT_ATTRIBUTES as readonly string[]).includes(name)) this.#schedule();
    else this.#apply();
  }

  #setState(state: FoliageState, detail?: string) {
    this.#state = state;
    this.#root.dataset.state = state;
    if (state === 'ready') this.dispatchEvent(new CustomEvent('foliage-ready'));
    if (state === 'error') this.dispatchEvent(new CustomEvent('foliage-error', { detail }));
  }

  /** Asks for the plant to be (re)made, once, after the attributes of this turn have all been set. */
  #schedule() {
    if (this.#queued || !this.#near || !this.isConnected) return;
    this.#queued = true;
    queueMicrotask(() => { this.#queued = false; void this.#make(); });
  }

  async #make() {
    if (!this.#near || !this.isConnected) return;
    const id = ++this.#load;
    this.#abort?.abort();
    const override = { seed: this.seed, detail: this.detail };
    let raw: unknown = this.#recipeProp ?? null;
    if (raw === null && this.hasAttribute('recipe')) {
      const p = parseRecipeText(this.getAttribute('recipe'));
      if (!p.ok) return this.#fail(p.error);
      raw = p.value;
    }
    if (raw === null) {
      const src = this.getAttribute('src');
      if (!src) return; // nothing to show yet
      this.#setState('loading');
      this.#abort = new AbortController();
      try {
        const res = await fetch(src, { signal: this.#abort.signal });
        if (!res.ok) throw new Error(`${src} answered ${res.status}`);
        raw = await res.json();
      } catch (err) {
        if (id === this.#load) this.#fail(`Could not read ${src}: ${(err as Error).message}`);
        return;
      }
      if (id !== this.#load || !this.isConnected) return;
    }
    if (needsExtrasFor(raw)) {
      try { await loadExtras(); } catch (err) { if (id === this.#load) this.#fail(`Could not load the add-on kinds: ${(err as Error).message}`); return; }
      if (id !== this.#load || !this.isConnected) return;
    }
    const done = completeRecipe(raw, override);
    if (!done.ok) return this.#fail(done.error);
    this.#show(done.value);
  }

  #fail(message: string) {
    this.#setState('error', message);
  }

  #show(recipe: Recipe, mesh?: unknown) {
    this.#recipe = recipe;
    // (given back and still off screen: the new plant waits until it is near the viewport)
    if (this.#released && !this.#visible) return;
    if (!this.#stage) {
      const on = this.interactive;
      this.#stage = createStage(this.#host, { lighting: this.light, wind: this.wind, push: on, brush: on, pointer: on });
      if (!this.#stage) return this.#fail('WebGL is not available.');
      track(this.#id, this);
      this.#stage.setIdleTurn(false);
      this.#stopFrame = this.#stage.onFrame((_dt, t) => this.#plant?.update(t, this.#stage?.wind ?? 0));
      const canvas = this.#stage.renderer.domElement;
      // (on a touch screen a vertical swipe scrolls the page; a sideways one turns the plant)
      if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) canvas.style.touchAction = 'pan-y';
      this.#host.setAttribute('role', 'img');
    }
    this.#host.setAttribute('aria-label', this.getAttribute('aria-label') ?? `${recipe.name}, a ${recipe.kind}`);
    let plant: Plant;
    try {
      plant = createPlant(grow(recipe), recipe, { mesh });
    } catch (err) {
      return this.#fail(`Could not grow the plant: ${(err as Error).message}`);
    }
    const old = this.#plant;
    this.#plant = plant;
    this.#stage.setSpecimen(plant);
    old?.dispose();
    // (bark-src: where the page serves the scanned bark packs; the pack is put on when it arrives, procedural till then)
    const barkSrc = this.getAttribute('bark-src'), pack = recipe.surface.barkPack;
    if (barkSrc && pack && pack !== 'none') loadBarkPack(barkSrc, pack).then((b) => { if (b && this.#plant === plant) { plant.setBark(b); this.#stage?.render(); } }).catch(() => {});
    // (mesh-src: where the page serves assets/mesh; a recipe naming a mesh draws it once the file is here, the grown fallback till then)
    const meshSrc = this.getAttribute('mesh-src'), name = meshName(recipe);
    if (!mesh && meshSrc && name) loadExtras().then((m) => m.loadMeshPack(meshSrc, name)).then((p) => { if (p && this.#plant === plant) this.#show(recipe, p); }).catch(() => {});
    this.#apply();
    this.#stage.render();
    if (this.#released) { this.#released = false; this.#snapshot.hidden = true; this.#snapshot.removeAttribute('src'); }
    if (this.#state !== 'ready') this.#setState('ready');
    this.#loop();
  }

  /** Gives the WebGL context back, leaving a picture of the last frame in place (contexts.ts decides when). */
  releaseContext() {
    const stage = this.#stage;
    if (!stage || this.#released) return;
    try {
      // (drawn and read in the same task, so the picture is there without keeping the drawing buffer)
      stage.render();
      this.#snapshot.src = stage.renderer.domElement.toDataURL('image/png');
      this.#snapshot.hidden = false;
    } catch { /* no picture: the box shows the element's children, as before it was made */ }
    this.#released = true;
    this.#freeStage();
  }

  #freeStage() {
    track(this.#id, null);
    cancelAnimationFrame(this.#raf);
    this.#raf = 0;
    this.#stopFrame?.();
    this.#stopFrame = null;
    this.#plant?.dispose();
    this.#plant = null;
    if (this.#stage) {
      const { renderer } = this.#stage, canvas = renderer.domElement;
      this.#stage.dispose();
      // (dispose alone leaves the context to the garbage collector; the browser still counts it until then)
      renderer.forceContextLoss();
      canvas.remove();
      this.#stage = null;
    }
    this.#host.replaceChildren();
  }

  /** Settings that need no regrow: wind, light, interactivity, background, turning. */
  #apply() {
    const stage = this.#stage;
    if (!stage) return;
    const s = this.#settings;
    stage.setWind(s.wind);
    stage.setLighting(s.light);
    stage.setPushEnabled(s.interactive);
    stage.setBrushEnabled(s.interactive);
    stage.setPointerEnabled(s.interactive);
    stage.renderer.domElement.style.pointerEvents = s.interactive ? '' : 'none';
    this.#host.style.background = s.background === 'black' ? '#000' : 'transparent';
    stage.render();
    this.#loop();
  }

  // Turning by itself: the stage only turns at its own rate, so the element turns the stage's pivot (the plant's
  // parent) here, and draws the frame itself when the stage has no wind to keep it drawing.
  #loop() {
    const turn = this.#settings.turn;
    const go = !!this.#stage && !!this.#plant && turn !== 0 && this.#visible && !document.hidden && !motionOff();
    if (!go) { cancelAnimationFrame(this.#raf); this.#raf = 0; return; }
    if (this.#raf) return;
    this.#last = performance.now();
    const tick = (now: number) => {
      this.#raf = 0;
      const stage = this.#stage, pivot = this.#plant?.parent, speed = this.#settings.turn;
      if (!stage || !pivot || !speed || !this.#visible || document.hidden || motionOff()) return;
      pivot.rotation.y += speed * Math.min(0.1, (now - this.#last) / 1000);
      this.#last = now;
      if (stage.wind <= 0) stage.render();
      this.#raf = requestAnimationFrame(tick);
    };
    this.#raf = requestAnimationFrame(tick);
  }

  #teardown() {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#near = false;
    this.#visible = false;
    this.#load++;
    this.#abort?.abort();
    this.#abort = null;
    this.#freeStage();
    this.#recipe = null;
    this.#released = false;
    this.#snapshot.hidden = true;
    this.#snapshot.removeAttribute('src');
    this.#host.removeAttribute('role');
    this.#host.removeAttribute('aria-label');
    this.#state = 'idle';
    this.#root.dataset.state = 'idle';
  }
}

/** Registers <foliage-plant> (once; harmless to call again). Does nothing where there is no DOM. */
export function defineFoliagePlant(name = 'foliage-plant'): typeof FoliagePlantElement | null {
  if (typeof customElements === 'undefined') return null;
  if (!customElements.get(name)) customElements.define(name, FoliagePlantElement);
  return FoliagePlantElement;
}
