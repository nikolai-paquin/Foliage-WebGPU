import { describe, expect, it } from 'vitest';
import { parseUsage, statusLine } from '../usage-statusline.mjs';

const at = new Date('2026-11-21T10:00:00Z');

describe('parseUsage', () => {
  it('reads both figures', () => {
    const sample = { model: { id: 'x' }, rate_limits: { five_hour: { used_percentage: 23.5, resets_at: 1 }, seven_day: { used_percentage: 41 } } };
    expect(parseUsage(sample, at)).toEqual({ fiveHour: 23.5, sevenDay: 41, at: '2026-11-21T10:00:00.000Z' });
  });
  it('reads JSON text', () => {
    expect(parseUsage('{"rate_limits":{"five_hour":{"used_percentage":5}}}', at).fiveHour).toBe(5);
  });
  it('gives null for what is missing', () => {
    expect(parseUsage({}, at)).toMatchObject({ fiveHour: null, sevenDay: null });
    expect(parseUsage({ rate_limits: { five_hour: {} } }, at)).toMatchObject({ fiveHour: null, sevenDay: null });
    expect(parseUsage({ rate_limits: { seven_day: { used_percentage: '9' } } }, at).sevenDay).toBeNull();
  });
  it('survives bad input', () => {
    expect(parseUsage('not json', at)).toMatchObject({ fiveHour: null, sevenDay: null });
    expect(parseUsage(null, at).fiveHour).toBeNull();
  });
});

describe('statusLine', () => {
  it('prints one line', () => {
    expect(statusLine({ fiveHour: 23.5, sevenDay: null })).toBe('5h 24% · 7d ?');
  });
});
