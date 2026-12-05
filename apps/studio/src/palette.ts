// The command palette (Cmd/Ctrl-K): one fuzzy-searchable list of plants, lighting presets and actions.
import { fuzzy } from './state';

export interface Command { id: string; title: string; group: string; hint?: string; run(): void }

export function createPalette(items: () => Command[]) {
  const input = Object.assign(document.createElement('input'), { type: 'text', placeholder: 'Type a command or a plant name', autocomplete: 'off', spellcheck: false });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'palette-list');
  input.setAttribute('aria-label', 'Command palette');
  const list = Object.assign(document.createElement('div'), { id: 'palette-list', className: 'results' });
  list.setAttribute('role', 'listbox');
  const box = Object.assign(document.createElement('div'), { className: 'box' });
  box.append(input, list);
  const root = Object.assign(document.createElement('div'), { className: 'palette', hidden: true });
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Command palette');
  root.append(box);
  document.body.append(root);

  let shown: Command[] = [], at = 0, before: Element | null = null;
  const paint = () => {
    const q = input.value;
    shown = items()
      .map((c) => ({ c, s: fuzzy(q, `${c.group} ${c.title}`) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.c);
    at = Math.min(at, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((c, i) => {
      const row = Object.assign(document.createElement('div'), { className: 'opt', id: `opt-${i}` });
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(i === at));
      const g = Object.assign(document.createElement('span'), { className: 'g', textContent: c.group });
      const t = Object.assign(document.createElement('span'), { className: 't', textContent: c.title });
      const h = Object.assign(document.createElement('kbd'), { textContent: c.hint ?? '' });
      row.append(g, t, h);
      row.addEventListener('pointermove', () => { if (at !== i) { at = i; mark(); } });
      row.addEventListener('click', () => choose(i));
      return row;
    }) : [Object.assign(document.createElement('div'), { className: 'none', textContent: 'No matches' })]));
    mark();
  };
  const mark = () => {
    [...list.children].forEach((r, i) => r.setAttribute('aria-selected', String(i === at)));
    const cur = list.children[at];
    if (cur?.id) { input.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
  };
  const choose = (i: number) => { const c = shown[i]; close(); c?.run(); };
  const close = () => {
    if (root.hidden) return;
    root.hidden = true;
    (before as HTMLElement | null)?.focus?.();
  };
  const open = () => {
    before = document.activeElement;
    input.value = ''; at = 0;
    root.hidden = false;
    paint();
    input.focus();
  };
  input.addEventListener('input', () => { at = 0; paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (shown.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; mark(); }
    } else if (e.key === 'Enter') { e.preventDefault(); choose(at); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') e.preventDefault();
  });
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  return { open, close, toggle: () => (root.hidden ? open() : close()), get isOpen() { return !root.hidden; } };
}
