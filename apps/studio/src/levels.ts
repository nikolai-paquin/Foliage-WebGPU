// The level switch (T-945): the plant on the stage as a game would draw it at three ranges, Detailed (inside about 8 to
// 15 m), Game near (to 60 m, a bush 30 m) and Game far (beyond), so a game maker sees what they would export before they
// do. Game near for a tree is the detailed plant thinned to 12,000 triangles in the game tier's lighter leaf material
// (T-948); a bush to 8,000, a small bush or hedge to 3,500 (T-951, core's gameLeafBudget); the near bark is baked from
// the detailed bark (T-951). Only a tree or a bush has game forms (packages/three/src/game.ts); other kinds and scenes show the switch off, with
// the reason.
//
// A game level bakes the plant once with the stage's own renderer (bakeGamePlant, a second or so), keeps the result for
// the recipe it was baked from (the last two are kept, so an undo is not another bake), and puts the near or far form on
// the same turntable in place of the detailed plant. An edit in the editor leaves the old form up and bakes again once
// the edits have settled. The plant being shown changing, or a scene replacing it, frees every baked picture and mesh.
// The game code is fetched with import() the first time a game level is chosen, never before.
//
// "At its distance" moves the stage's camera, from here and not in the library: each frame, before the stage draws, it
// is put at the level's typical range from the plant at eye height, looking at the plant's middle, at the stage's own
// field of view. The stage scales every plant to a ball of radius 1, so a metre is `scale.x` world units (as in
// scale-cue.ts) and a range of D metres is D * scale.x units. Turning it off makes the stage fit the plant again.
import { Box3, type Object3D } from 'three';
import type { Recipe } from '@foliage/core';
import type { BarkTextures, Stage } from '@foliage/three';
import type { GameBake } from '@foliage/three/game';
import type { Command } from './palette';
import { loadGame, type GameModules } from './game-load';

export type Level = 'detailed' | 'near' | 'far';
export type Shown = Object3D & { update(t: number, wind: number): void };
const LEVELS: { id: Level; name: string; title: string }[] = [
  { id: 'detailed', name: 'Detailed', title: 'The full plant, as drawn inside about 8 to 15 m' },
  { id: 'near', name: 'Game near', title: 'The game tier near form, to 60 m (a bush 30 m): the plant thinned to 12,000 triangles (a bush 8,000, a small bush or hedge 3,500) in a lighter leaf material, its bark baked from the detailed bark' },
  { id: 'far', name: 'Game far', title: "The game tier far form, beyond that: a tree's own leaves thinned to 2,000 triangles (3,000 for fine- or compound-leaved trees; the cards, 494 triangles, for rosette and bare crowns and for bushes)" },
];
/** The range a level is typically seen from, metres (a bush's near range is shorter). */
export const rangeOf = (level: Level, kind: string) => (level === 'detailed' ? 5 : level === 'near' ? (kind === 'bush' ? 15 : 30) : 100);
const EYE = 1.7; // (metres: where a game's camera stands)
const SETTLE = 400; // (ms an edit waits for another before the plant is baked again)
const KEEP = 2;

export interface LevelsDeps {
  host: HTMLElement;
  stage: Stage;
  recipe(): Recipe;
  isScene(): boolean;
  /** Puts the detailed plant on the stage (and draws). */
  showDetailed(): void;
  /** Puts this object on the stage (and draws). */
  show(o: Object3D): void;
  /** What is on the stage now. */
  onStage(): Object3D | null;
  /** Resolves when the bark packs asked for have arrived. */
  ready(): Promise<unknown>;
  bark(): BarkTextures | null;
  /** The label's figures follow the object on the stage. */
  onChange(): void;
}
export interface Levels {
  /** The game form that belongs on the stage in place of the detailed plant, or null. */
  current(): Shown | null;
  /** Brings the control and the baked forms up to date with what is on show (after every regrow and scene change). */
  sync(): void;
  set(level: Level): void;
  setAtDistance(on: boolean): void;
  commands(): Command[];
  /** T-946 (Export GLB's game forms): the bake of the plant on show, the one the switch holds, or baked now if there is
   * none; null for a kind without game forms. */
  bakeNow(o?: { cards?: boolean }): Promise<GameBake | null>;
}
interface Entry { key: string; id: string; bake: GameBake }
/** T-948: what the readout says of the textures the form on show draws with (T-956: that form's own, not the bake's
 * whole: a leaf far's bark atlas, the card far's atlas and bark; a leaf form's leaves use the detailed leaf atlas). */
const texts = (b: GameBake, l: 'near' | 'far', leaf: boolean, mb: (n: number) => string) => (leaf
  ? `the detailed leaf atlas and ${b.formBytes(l) ? `a ${mb(b.formBytes(l))} baked bark` : 'the detailed bark'}`
  : `${mb(b.formBytes(l))} of baked textures`);

export function createLevels(d: LevelsDeps): Levels {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  let level: Level = 'detailed', atDistance = false;
  let held: Entry | null = null; // (what the stage shows, or showed last: of the recipe `key` names)
  const cache: Entry[] = []; // (newest last)
  let baking = '', waiting = false, failed = '', token = 0, timer = 0, lastId = '';

  // ---- the control ----
  const root = el('div', { className: 'levels' });
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Level of detail');
  root.addEventListener('pointerdown', (e) => e.stopPropagation()); // (so pressing a button does not turn the plant)
  const seg = el('div', { className: 'segments' });
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', 'Level');
  const buttons = LEVELS.map((l) => {
    const b = el('button', { type: 'button', textContent: l.name, title: l.title });
    b.setAttribute('role', 'radio');
    b.dataset.level = l.id;
    b.addEventListener('click', () => set(l.id));
    return b;
  });
  seg.append(...buttons);
  // (a radio group: one stop for Tab, the arrow keys move along it)
  seg.addEventListener('keydown', (ev) => {
    const to = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (!to || !eligible()) return;
    ev.preventDefault();
    ev.stopPropagation(); // (j and k and the arrows step through the plant list: not here)
    const i = (LEVELS.findIndex((l) => l.id === level) + to + LEVELS.length) % LEVELS.length;
    set(LEVELS[i].id);
    buttons[i].focus();
  });
  const dist = el('button', { type: 'button', className: 'chip', textContent: 'At its distance' });
  dist.setAttribute('aria-pressed', 'false');
  dist.addEventListener('click', () => setAtDistance(!atDistance));
  const out = el('p', { className: 'readout' });
  out.setAttribute('role', 'status');
  // (T-956: the far form's alternative, under Game far only and never on a `shot` page: the leaf far (the plant's own
  // leaves thinned, core's gameLeafFarBudget) or the cards. The plant's own default (core's gameFarForm, known once it
  // is baked) is marked; the other is a bake of its own, cached as any other. farPick: '' the default, else the form
  // asked for)
  let farPick: '' | 'leaf' | 'cards' = '', G: GameModules | null = null;
  const defaults = new Map<string, 'leaf' | 'cards'>(); // (each plant's default far form, once a default bake has said)
  const farRow = el('div', { className: 'row' });
  const farChips = (['leaf', 'cards'] as const).map((f) => {
    const b = el('button', { type: 'button', className: 'chip', textContent: f });
    b.dataset.far = f;
    b.addEventListener('click', () => { const pick = defaults.get(recipe().id) === f ? '' : f; if (farPick === pick) return; farPick = pick; if (held && held.key !== keyOf()) held = null; want(true); paint(); d.onChange(); });
    return b;
  });
  farRow.append('Far: ', farChips[0], ' · ', farChips[1]);
  /** The far form the stage shows (or would), by the held bake. */
  const farShown = () => (held && !stale(held) ? held.bake.farForm : farPick || null);
  const testRow = !new URLSearchParams(location.search).has('shot');
  root.append(el('div', { className: 'row' }, seg, dist), ...(testRow ? [farRow] : []), out);
  d.host.append(root);

  const recipe = () => d.recipe();
  const eligible = () => !d.isScene() && (recipe().kind === 'tree' || recipe().kind === 'bush');
  /** The level in force: a kind without game forms is always Detailed (the chosen level is kept for the next tree). */
  const effective = (): Level => (eligible() ? level : 'detailed');
  const keyOf = () => `${JSON.stringify(recipe())}${d.bark() ? '+pack' : ''}${farPick ? `+far:${farPick}` : ''}`;
  const stale = (e: Entry | null) => !e || e.id !== recipe().id;
  const current = (): Shown | null => { const l = effective(); return l === 'detailed' || stale(held) ? null : ((l === 'far' && held!.bake.farForm === 'leaf' && held!.bake.farLeaf ? held!.bake.farLeaf : held!.bake[l]) as unknown as Shown); };

  // ---- the readout ----
  const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
  function readout() {
    const l = effective();
    let t: string;
    if (!eligible()) t = d.isScene() ? 'Game forms are for one tree or bush, not a scene' : `Game forms are for trees and bushes, not ${recipe().kind === 'fern' ? 'ferns' : `${recipe().kind}s`}`;
    else {
      const s = d.stage.stats().specimen, sh = current();
      t = l === 'detailed' || sh ? `${new Intl.NumberFormat('en').format(s.triangles)} triangles · ${s.calls} draw calls${l === 'detailed' ? '' : ` · ${l === 'far' ? `${held!.bake.farForm === 'leaf' ? 'leaf' : 'cards'} · ` : ''}${texts(held!.bake, l, l === 'near' ? held!.bake.nearForm === 'leaf' : held!.bake.farForm === 'leaf', mb)}`}` : '';
      if (baking || waiting) t = `${t ? `${t} · ` : ''}baking…`;
      else if (failed) t = failed;
      else if (!t) t = 'not baked yet';
      if (atDistance) t += ` · seen from ${rangeOf(l, recipe().kind)} m`;
    }
    if (out.textContent !== t) out.textContent = t;
  }
  function paint() {
    const ok = eligible(), l = effective();
    root.classList.toggle('off', !ok);
    root.classList.toggle('baking', !!baking || waiting);
    buttons.forEach((b, i) => {
      const me = LEVELS[i].id === l;
      b.disabled = !ok;
      b.setAttribute('aria-checked', String(me));
      b.tabIndex = me ? 0 : -1;
    });
    dist.disabled = !ok;
    farRow.hidden = !(ok && l === 'far');
    farChips.forEach((b) => {
      const f = b.dataset.far as 'leaf' | 'cards', bk = held && !stale(held) ? held.bake : null;
      b.setAttribute('aria-pressed', String(farShown() === f));
      // (the count: the leaf far's budget, the cards' measured once baked; the default form marked)
      const n = f === 'leaf' ? G?.gameFarLeafOptions(recipe()).budget ?? 0 : bk?.farCardsBaked ? bk.far.parts.leaves.geometry.index!.count / 3 + (bk.far.parts.bark?.geometry.index?.count ?? 0) / 3 : 0;
      const isDefault = defaults.get(recipe().id) === f;
      b.textContent = `${f}${n ? ` ${n.toLocaleString('en')}` : ''}${isDefault ? ' (default)' : ''}`;
      b.title = f === 'leaf' ? "The far form grown from the plant's own leaves, thinned and enlarged" : 'The far form as baked cluster cards';
    });
    dist.setAttribute('aria-pressed', String(ok && atDistance));
    seg.setAttribute('aria-busy', String(!!baking || waiting));
    readout();
  }

  // ---- baking ----
  function drop(e: Entry) { e.bake.dispose(); }
  function release() {
    clearTimeout(timer);
    token++;
    baking = ''; waiting = false;
    if (held) held = null;
    farPick = ''; // (T-956: a new plant shows its own default far)
    while (cache.length) drop(cache.pop()!);
    while (forGlb.length) drop(forGlb.pop()!);
  }
  async function bake(key: string) {
    const my = ++token, r = structuredClone(recipe());
    baking = key;
    paint();
    try {
      // (two frames, so "baking…" is painted before the bake holds the page for a second)
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      await d.ready();
      if (my !== token) return;
      const game = G = await loadGame();
      if (my !== token) return;
      const bark = d.bark();
      const bake = await game.bakeGamePlant(d.stage.renderer, r, { ...(bark ? { plant: { bark } } : {}), ...(farPick ? { far: farPick } : {}) });
      if (my !== token) { bake.dispose(); return; }
      if (!key.includes('+far:')) defaults.set(r.id, bake.farForm);
      const e: Entry = { key, id: r.id, bake };
      cache.push(e);
      held = e;
      failed = '';
      baking = '';
      if (effective() !== 'detailed') d.show(current()!);
      while (cache.length > KEEP) { const old = cache.shift()!; if (old !== held) drop(old); else cache.push(old); }
      d.onChange();
    } catch (err) {
      if (my !== token) return;
      baking = '';
      failed = `could not bake: ${(err as Error).message}`;
    }
    paint();
  }
  /** Asks for the plant on show to be baked if its form for the level in force is not at hand: at once when `now`. */
  function want(now: boolean) {
    clearTimeout(timer);
    waiting = false;
    if (effective() === 'detailed') { if (baking) { token++; baking = ''; } return; }
    const key = keyOf(), hit = cache.find((e) => e.key === key && e.id === recipe().id);
    if (hit) {
      token++; baking = ''; failed = '';
      if (held !== hit) { held = hit; d.show(current()!); }
      return;
    }
    if (baking === key) return;
    if (now) void bake(key);
    else { waiting = true; timer = window.setTimeout(() => { waiting = false; void bake(key); }, SETTLE); }
  }

  // ---- choices ----
  function set(l: Level) {
    if (!eligible() || l === level) return;
    level = l;
    if (l === 'detailed') { clearTimeout(timer); token++; baking = ''; waiting = false; d.showDetailed(); }
    else {
      // (a form held for an earlier recipe is not shown: the plant the editor has now waits, detailed, for its bake)
      if (held && held.key !== keyOf()) held = null;
      want(true);
      if (current()) d.show(current()!);
    }
    paint();
    d.onChange();
  }
  function setAtDistance(v: boolean) {
    if (!eligible()) return;
    atDistance = v;
    paint();
    if (!v) restore();
    else d.stage.render();
  }

  // ---- the camera at the level's range ----
  const box = new Box3(), FAR0 = d.stage.camera.far, NEAR0 = d.stage.camera.near;
  let moved = false, spec = '', heightM = 1;
  /** Called before every frame, ahead of the scale cue, so both see the same camera. */
  function place() {
    const l = effective();
    if (!(eligible() && atDistance)) { if (moved) restore(); return; }
    const sh = d.onStage();
    if (!sh) return;
    const k = sh.scale.x || 1, cam = d.stage.camera;
    const key = `${sh.id}:${k}`;
    if (key !== spec) { spec = key; sh.updateWorldMatrix(true, true); box.setFromObject(sh); heightM = Math.max(0.05, (box.max.y - box.min.y) / k); }
    const range = rangeOf(l, recipe().kind) * k, az = Math.atan2(cam.position.x, cam.position.z);
    // (the clip planes follow the scale: the stage's near plane, 0.05 of a ball of radius 1, would cut off everything
    // within 0.7 m of the eye of a 12 m tree; here it is 10 cm)
    const far = Math.max(FAR0, range * 2 + 10), near = Math.min(NEAR0, 0.1 * k);
    if (cam.far !== far || cam.near !== near) { cam.far = far; cam.near = near; cam.updateProjectionMatrix(); }
    cam.position.set(Math.sin(az) * range, EYE * k, Math.cos(az) * range);
    cam.lookAt(0, heightM * k / 2, 0);
    moved = true;
  }
  function restore() {
    moved = false; spec = '';
    d.stage.camera.far = FAR0; d.stage.camera.near = NEAR0; d.stage.camera.updateProjectionMatrix();
    const o = current();
    if (o) d.show(o); else d.showDetailed(); // (the stage fits the plant again)
  }
  d.stage.onFrame(place);

  // ---- keeping up with the plant on show ----
  function sync() {
    const id = d.isScene() ? '' : recipe().id;
    if (id !== lastId) { release(); lastId = id; }
    if (!eligible()) { if (moved) { moved = false; d.stage.camera.far = FAR0; d.stage.camera.near = NEAR0; d.stage.camera.updateProjectionMatrix(); } paint(); return; }
    // (the detailed plant on show changes at once; the game form is brought up to date once edits have settled)
    want(false);
    paint();
  }
  setInterval(readout, 1000);

  // (T-946: for Export GLB. A bake of the recipe on show is taken from the cache; else one is made now, as choosing a
  // game level would, and kept there for the switch too)
  // (T-948: the GLB's near form is still the baked cards, so a tree's bake for it is its own, with near 'cards', kept
  // apart from the switch's; a bush's is the switch's own)
  const forGlb: Entry[] = [];
  // (T-951: `cards: false` asks only for the far cards: the switch's own bake, leaf near and far, is returned and no
  // near atlas is baked; the default, `cards: true`, keeps T-948's behaviour for the GLB's "Near as cards")
  async function bakeNow(o: { cards?: boolean } = {}): Promise<GameBake | null> {
    if (!eligible()) return null;
    const key = keyOf(), find = () => cache.find((e) => e.key === key && e.id === recipe().id)?.bake ?? null;
    if (find()?.nearForm === 'cards' || (o.cards === false && find())) return find();
    if (!find() && o.cards === false) {
      await bake(key);
      const got = find();
      if (!got) throw new Error(failed || 'the bake did not finish');
      return got;
    }
    const hit = forGlb.find((e) => e.key === key && e.id === recipe().id);
    if (hit) return hit.bake;
    await d.ready();
    const game = await loadGame(), bark = d.bark(), r = structuredClone(recipe());
    const b = await game.bakeGamePlant(d.stage.renderer, r, { near: 'cards', ...(bark ? { plant: { bark } } : {}) });
    forGlb.push({ key, id: r.id, bake: b });
    while (forGlb.length > 1) forGlb.shift()!.bake.dispose();
    return b;
  }

  return {
    current, sync, set, setAtDistance, bakeNow,
    commands: () => [
      ...LEVELS.map((l): Command => ({ id: `level-${l.id}`, title: `Level: ${l.name}`, group: 'Level', hint: eligible() ? undefined : 'trees and bushes', run: () => { if (eligible()) set(l.id); else readout(); } })),
      { id: 'at-distance', title: atDistance ? 'Show close up' : 'Show at its distance', group: 'Level', run: () => setAtDistance(!atDistance) },
    ],
  };
}
