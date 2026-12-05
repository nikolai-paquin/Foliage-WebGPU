// Small pure helpers for the editor: an undo history, fuzzy matching for the palette, and number tidying.

/** Selection tokens: `next()` starts a new selection, `current(t)` says whether t is still the latest, so work
 * finishing late for an earlier selection can be dropped. */
export function selections() {
  let n = 0;
  return { next: () => ++n, current: (t: number) => t === n };
}

/** A stack of snapshots with a cursor. Changes to the same control within `window` ms replace the top snapshot,
 * so one drag of a slider is one undo step. */
export class History<T> {
  private stack: T[];
  private at = 0;
  private lastKey = '';
  private lastTime = -Infinity;
  constructor(first: T, private readonly limit = 100, private readonly window = 600) { this.stack = [first]; }
  get current(): T { return this.stack[this.at]; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.stack.length - 1; }
  /** Records a new state. `key` names the control that changed it. */
  push(value: T, key = '', now = 0) {
    if (key && key === this.lastKey && now - this.lastTime < this.window && this.at > 0) this.stack[this.at] = value;
    else {
      this.stack.length = this.at + 1;
      this.stack.push(value);
      if (this.stack.length > this.limit) this.stack.shift();
      this.at = this.stack.length - 1;
    }
    this.lastKey = key; this.lastTime = now;
  }
  undo(): T { if (this.canUndo) this.at--; this.lastKey = ''; return this.current; }
  redo(): T { if (this.canRedo) this.at++; this.lastKey = ''; return this.current; }
  /** Starts again from one snapshot. */
  reset(value: T) { this.stack = [value]; this.at = 0; this.lastKey = ''; }
}

/** A score for how well `query` matches `text` as an in-order subsequence (higher is better; -1 for no match).
 * Runs of consecutive letters and matches at the start of a word score more. */
export function fuzzy(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, ''), t = text.toLowerCase();
  if (!q) return 0;
  let score = 0, ti = 0, run = 0;
  for (const c of q) {
    const found = t.indexOf(c, ti);
    if (found < 0) return -1;
    run = found === ti ? run + 1 : 0;
    score += 1 + run * 2 + (found === 0 || /[\s-]/.test(t[found - 1]) ? 3 : 0) - Math.min(found - ti, 5) * 0.2;
    ti = found + 1;
  }
  return score - t.length * 0.01;
}

/** Keeps v inside min..max and on the step grid (so typed values match what the slider can show). */
export function snap(v: number, min: number, max: number, step: number): number {
  const s = Math.round((v - min) / step) * step + min;
  return Math.min(max, Math.max(min, Number(s.toFixed(6))));
}
