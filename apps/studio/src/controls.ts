// The studio's control rows, shared by the inspector (plant recipes) and the grounds page: the label with its faint
// "changed" dot (double-click to reset), the slider with its typed value, the switch, the segmented control or menu,
// and the collapsible group. They know nothing of recipes; a Spec says what the control is and what its default is.
import { snap } from './state';

/** A schema field as the inspector reads it, its label, step and unit from core's fieldUi (kept out of the schema). */
export interface Spec {
  key: string; label: string; type: string; min?: number; max?: number; step?: number; unit?: string;
  default: number | string | boolean; options?: readonly string[];
}
export type Value = number | string | boolean;

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'dataset') Object.assign(n.dataset, v); else (n as unknown as Record<string, unknown>)[k] = v;
  n.append(...kids);
  return n;
};
let uid = 0;
/** The next id for a control and its label. */
export const nextId = () => `f${++uid}`;
export const decimals = (step = 0.01) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));

export interface Control { set(v: Value): void }
export type Built = { row: HTMLElement } & Control;

/** A label (double-click to reset) and a control; `changed` lights the faint dot. */
export function rowOf(spec: Pick<Spec, 'label'>, id: string, control: HTMLElement, reset: () => void): { row: HTMLElement; mark(changed: boolean): void } {
  const label = el('label', { htmlFor: id, title: `${spec.label} (double-click to reset)` }, spec.label);
  label.addEventListener('dblclick', (e) => { e.preventDefault(); reset(); });
  const row = el('div', { className: 'row' }, label, control);
  return { row, mark: (c) => row.classList.toggle('changed', c) };
}

export function sliderRow(spec: Spec, onInput: (v: number) => void): Built {
  const id = nextId(), min = spec.min ?? 0, max = spec.max ?? 1, step = spec.step ?? 0.01, dp = decimals(step);
  const range = el('input', { type: 'range', id, min: String(min), max: String(max), step: String(step) });
  const val = el('input', { type: 'text', className: 'val', inputMode: 'decimal', autocomplete: 'off', spellcheck: false, ariaLabel: spec.label });
  const unit = spec.unit ? ` ${spec.unit}` : '';
  let current = Number(spec.default);
  const paint = (v: number) => {
    current = v;
    range.value = String(v);
    range.style.setProperty('--p', `${((v - min) / (max - min || 1)) * 100}%`);
    if (document.activeElement !== val) val.value = v.toFixed(dp) + unit;
    mark(v !== spec.default);
  };
  const { row, mark } = rowOf(spec, id, el('div', { className: 'slider' }, range, val), () => { paint(Number(spec.default)); onInput(Number(spec.default)); });
  range.addEventListener('input', () => { const v = Number(range.value); paint(v); onInput(v); });
  val.addEventListener('focus', () => { val.value = current.toFixed(dp); val.select(); });
  val.addEventListener('blur', () => { val.value = current.toFixed(dp) + unit; });
  val.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') val.blur();
    else if (e.key === 'Escape') { val.value = current.toFixed(dp); val.blur(); }
    e.stopPropagation();
  });
  val.addEventListener('change', () => {
    const n = parseFloat(val.value);
    if (Number.isFinite(n)) { const v = snap(n, min, max, step); paint(v); onInput(v); }
  });
  return { row, set: (v) => paint(Number(v)) };
}

export function toggleRow(spec: Spec, onInput: (v: boolean) => void): Built {
  const id = nextId();
  const sw = el('button', { type: 'button', id, className: 'switch', role: 'switch' });
  let on = Boolean(spec.default);
  const paint = (v: boolean) => { on = v; sw.setAttribute('aria-checked', String(v)); mark(v !== spec.default); };
  const { row, mark } = rowOf(spec, id, el('div', { className: 'toggle' }, sw), () => { paint(Boolean(spec.default)); onInput(Boolean(spec.default)); });
  sw.addEventListener('click', () => { paint(!on); onInput(on); });
  return { row, set: (v) => paint(Boolean(v)) };
}

export function enumRow(spec: Spec, onInput: (v: string) => void): Built {
  const id = nextId(), options = spec.options ?? [];
  const name = (o: string) => o.charAt(0).toUpperCase() + o.slice(1);
  let paint: (v: string) => void;
  let control: HTMLElement;
  if (options.length <= 4 && options.join('').length <= 22) { // (a few short words sit side by side; more or longer ones would be cut, so they take a menu)
    control = el('div', { className: 'segments', role: 'radiogroup', id, ariaLabel: spec.label });
    const buttons = options.map((o) => el('button', { type: 'button', role: 'radio', textContent: name(o) }));
    buttons.forEach((b, i) => b.addEventListener('click', () => { paint(options[i]); onInput(options[i]); }));
    control.append(...buttons);
    paint = (v) => { buttons.forEach((b, i) => { b.setAttribute('aria-checked', String(options[i] === v)); b.tabIndex = options[i] === v ? 0 : -1; }); mark(v !== spec.default); };
  } else {
    const select = el('select', { id }, ...options.map((o) => el('option', { value: o, textContent: name(o) })));
    select.addEventListener('change', () => { paint(select.value); onInput(select.value); });
    control = select;
    paint = (v) => { select.value = v; mark(v !== spec.default); };
  }
  const { row, mark } = rowOf(spec, id, control, () => { paint(String(spec.default)); onInput(String(spec.default)); });
  return { row, set: (v) => paint(String(v)) };
}

/** Collapsible groups that keep their open state in `open` across rebuilds of the panel (the inspector's, the grounds page's). */
export const groupIn = (open: Map<string, boolean>) => (title: string, ...kids: HTMLElement[]) => {
  const d = el('details', { className: 'group', open: open.get(title) ?? true }, el('summary', {}, title), ...kids);
  d.addEventListener('toggle', () => open.set(title, d.open));
  return d;
};
