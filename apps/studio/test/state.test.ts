import { describe, expect, it } from 'vitest';
import { History, fuzzy, selections, snap } from '../src/state';

describe('History', () => {
  it('undoes and redoes', () => {
    const h = new History('a');
    h.push('b', 'x', 0); h.push('c', 'y', 1000);
    expect(h.undo()).toBe('b');
    expect(h.undo()).toBe('a');
    expect(h.canUndo).toBe(false);
    expect(h.redo()).toBe('b');
    h.push('d', 'z', 5000); // a new change drops the redo branch
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBe('b');
  });
  it('folds a drag on one control into one step', () => {
    const h = new History(0);
    h.push(1, 'k', 0); h.push(2, 'k', 100); h.push(3, 'k', 200);
    expect(h.undo()).toBe(0);
  });
  it('keeps at most `limit` steps', () => {
    const h = new History(0, 3);
    for (let i = 1; i <= 10; i++) h.push(i, '', i);
    h.undo(); h.undo(); h.undo(); h.undo();
    expect(h.current).toBe(8);
  });
});

describe('fuzzy', () => {
  it('matches in-order letters and rejects the rest', () => {
    expect(fuzzy('rnd', 'Randomise')).toBeGreaterThan(0);
    expect(fuzzy('xyz', 'Randomise')).toBe(-1);
    expect(fuzzy('', 'anything')).toBe(0);
  });
  it('ranks a tighter match higher', () => {
    expect(fuzzy('copy', 'Copy recipe')).toBeGreaterThan(fuzzy('copy', 'Compare of py'));
  });
});

describe('snap', () => {
  it('clamps and rounds to the step', () => {
    expect(snap(0.123, 0, 1, 0.05)).toBe(0.1);
    expect(snap(99, 0, 10, 1)).toBe(10);
    expect(snap(-3, 0.5, 40, 0.1)).toBe(0.5);
  });
});

describe('selections', () => {
  it('keeps only the latest selection current, so a late result for an earlier pick is dropped', () => {
    const s = selections(), mushroom = s.next(), log = s.next();
    expect(s.current(mushroom)).toBe(false);
    expect(s.current(log)).toBe(true);
  });
});
