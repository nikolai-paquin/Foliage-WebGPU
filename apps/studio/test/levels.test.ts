import { describe, expect, it } from 'vitest';
import { rangeOf } from '../src/levels';

describe('the range a level is typically seen from', () => {
  it('is about 5 m detailed, 30 m near (15 m for a bush) and 100 m far', () => {
    expect(rangeOf('detailed', 'tree')).toBe(5);
    expect(rangeOf('near', 'tree')).toBe(30);
    expect(rangeOf('near', 'bush')).toBe(15);
    expect(rangeOf('far', 'tree')).toBe(100);
    expect(rangeOf('far', 'bush')).toBe(100);
  });
});
