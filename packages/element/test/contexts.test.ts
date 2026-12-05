import { describe, expect, it } from 'vitest';
import { contextsToRelease, CONTEXT_CAP, RELEASE_AFTER } from '../src/contexts';
import { readSettings } from '../src/options';

const at = (id: number, visible: boolean, hiddenSince = 0) => ({ id, visible, hiddenSince });

describe('giving WebGL contexts back', () => {
  it('never releases one on screen', () => {
    const live = Array.from({ length: 20 }, (_, i) => at(i, true));
    expect(contextsToRelease(live, 1e9)).toEqual([]);
  });
  it('releases one off screen only after its few seconds', () => {
    expect(contextsToRelease([at(1, false, 1000)], 1000 + RELEASE_AFTER - 1)).toEqual([]);
    expect(contextsToRelease([at(1, false, 1000)], 1000 + RELEASE_AFTER)).toEqual([1]);
  });
  it('over the cap, releases those off screen longest first, at once', () => {
    const live = [...Array.from({ length: CONTEXT_CAP }, (_, i) => at(i, true)), at(50, false, 900), at(51, false, 500), at(52, false, 700)];
    expect(contextsToRelease(live, 1000)).toEqual([51, 52, 50]);
    expect(contextsToRelease(live.slice(0, CONTEXT_CAP + 1), 1000)).toEqual([50]);
  });
  it('counts the ones already due toward the cap', () => {
    const live = [...Array.from({ length: CONTEXT_CAP - 1 }, (_, i) => at(i, true)), at(50, false, 0), at(51, false, 9000)];
    // (50 is due; with it gone the rest fit the cap, so 51 stays)
    expect(contextsToRelease(live, 9000)).toEqual([50]);
  });
});

describe('interactive', () => {
  it('reads interactive="false" as off, so the stage is made without the pointer', () => {
    expect(readSettings((n) => (n === 'interactive' ? 'false' : null)).interactive).toBe(false);
    expect(readSettings(() => null).interactive).toBe(true);
  });
});
