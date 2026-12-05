// Which <foliage-plant> elements give back their WebGL context. Browsers keep only about 16 contexts alive on a page
// (Chrome drops the oldest beyond that), so a page of twenty plants must not hold twenty. An element far off screen
// for a few seconds lets its context go (leaving a snapshot picture in place); if more than `cap` are alive, those
// off screen longest go first, even before their few seconds are up. One on screen is never released.
// Pure: no DOM, no clock (the caller hands in `now`), so it is tested in Node.

export interface LiveContext {
  /** Whatever the caller knows the element by. */
  id: number;
  /** Whether it is on screen (or near it) now. */
  visible: boolean;
  /** When it went off screen (ms, the caller's clock); ignored while visible. */
  hiddenSince: number;
}

/** Milliseconds off screen before a context is let go, and how many may stay alive at most. */
export const RELEASE_AFTER = 3000;
export const CONTEXT_CAP = 8;

/** The ids to release now, longest off screen first. */
export function contextsToRelease(live: readonly LiveContext[], now: number, after = RELEASE_AFTER, cap = CONTEXT_CAP): number[] {
  const hidden = live.filter((c) => !c.visible).sort((a, b) => a.hiddenSince - b.hiddenSince || a.id - b.id);
  const out = hidden.filter((c) => now - c.hiddenSince >= after).map((c) => c.id);
  // (over the cap: more of the hidden ones, longest hidden first)
  let over = live.length - out.length - Math.max(0, cap);
  for (const c of hidden) {
    if (over <= 0) break;
    if (!out.includes(c.id)) { out.push(c.id); over--; }
  }
  return out;
}
