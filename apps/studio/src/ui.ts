// Small interface pieces with no knowledge of plants: the clipboard, the toast, and the stage's top bar.

/** Copies text; falls back to a hidden textarea where the async clipboard is blocked. */
export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const t = Object.assign(document.createElement('textarea'), { value: text });
  t.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
  document.body.append(t);
  t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
  t.remove();
  return ok;
}

let toastEl: HTMLElement | null = null, toastTimer = 0;
/** A short message at the bottom of the stage, read out politely. */
export function toast(message: string) {
  if (!toastEl) {
    toastEl = Object.assign(document.createElement('div'), { className: 'toast' });
    toastEl.setAttribute('role', 'status');
    document.body.append(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl?.classList.remove('on'), 1800);
}

const ICONS: Record<string, string> = {
  copy: '<rect x="5" y="5" width="8" height="8" rx="1.5"/><path d="M3 10.5V4a1 1 0 0 1 1-1h6.5"/>',
  link: '<path d="M6.5 9.5l3-3M7 4.5l.8-.8a2.5 2.5 0 0 1 3.5 3.5l-.8.8M9 11.5l-.8.8a2.5 2.5 0 0 1-3.5-3.5l.8-.8"/>',
  code: '<path d="M5.5 5L2.5 8l3 3M10.5 5l3 3-3 3"/>',
  down: '<path d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10"/>',
  museum: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
  // (the Grounds and Studio buttons: land with a sprig on it; a leaf)
  ground: '<path d="M1.5 12.5c3-2 5-2 7 0s4 2 5.5 0M8 9V4.5M8 6.5c0-1.8 1.2-2.8 3-2.8 0 1.8-1.1 2.8-3 2.8ZM8 8c0-1.4-1-2.2-2.6-2.2 0 1.4.9 2.2 2.6 2.2Z"/>',
  plant: '<path d="M8 14V7M8 7c0-3 2-4.5 5-4.5 0 3-1.8 4.5-5 4.5ZM8 10c0-2.2-1.5-3.4-4-3.4 0 2.2 1.4 3.4 4 3.4Z"/>',
  help: '<circle cx="8" cy="8" r="5.5"/><path d="M6.4 6.4a1.7 1.7 0 1 1 2.4 1.6c-.5.3-.8.6-.8 1.2M8 11.2v.1"/>',
};
const icon = (name: string) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

export interface TopBarAction { label: string; icon: keyof typeof ICONS; run?: () => void; title: string; disabled?: boolean; /** set as data-<key> on the button, to find it again */ key?: string }
/** The row of buttons over the top right of the stage. */
export function topBar(actions: TopBarAction[], label = 'Recipe actions'): HTMLElement {
  const bar = Object.assign(document.createElement('div'), { className: 'topbar' });
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', label);
  bar.addEventListener('pointerdown', (e) => e.stopPropagation()); // (so pressing a button does not turn the plant)
  for (const a of actions) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', title: a.title, disabled: !!a.disabled });
    b.innerHTML = `${icon(a.icon)}<span>${a.label}</span>`;
    if (a.run) b.addEventListener('click', a.run);
    if (a.key) b.setAttribute(`data-${a.key}`, '');
    bar.append(b);
  }
  return bar;
}
