import { describe, expect, it } from 'vitest';
import { decide, gateOpen, parseLog, parseTokens, queueTasks, runsToday, weekTokens } from '../guard.mjs';

const now = new Date('2026-11-21T12:00:00Z');
const limits = { runsPerDay: 2, tokensPerWeek: 1500000, usagePercentStop: 60 };
const board = (gate, tasks) => `**Gate:** ${gate}\n\n## Queue\n\n${tasks}\n\n## Done\n\n- T-001 · old\n`;
const open = board('none open', '- T-305 · a thing');

describe('parseTokens', () => {
  it('reads k, M and plain figures', () => {
    expect(parseTokens('x · 186k tokens, 11 min')).toBe(186000);
    expect(parseTokens('about 2.8M subagent tokens in 13 runs')).toBe(2800000);
    expect(parseTokens('213,000 tokens')).toBe(213000);
    expect(parseTokens('x · 2.8M')).toBe(2800000);
  });
  it('is null without a figure', () => {
    expect(parseTokens('2026-11-21 · T-101 · pass · 1 gate attempt')).toBeNull();
  });
});

describe('board', () => {
  it('sees an open gate', () => {
    expect(gateOpen('**Gate:** open (review)')).toBe(true);
    expect(gateOpen('**Gate:** none open')).toBe(false);
  });
  it('counts only task lines in the queue', () => {
    expect(queueTasks(board('none open', '- T-1 · a\n\n- T-2 · b'))).toHaveLength(2);
    expect(queueTasks(board('none open', '(empty)'))).toHaveLength(0);
  });
});

describe('log', () => {
  const log = '# Log\n\n2026-11-21 · T-1 · a · pass · 100k tokens\n2026-11-21 · T-2 · a · pass\n2026-11-14 · T-0 · a · pass · 1M tokens\n2026-11-15 · T-0 · a · pass · 1M tokens\nnot dated 9M tokens\n';
  it('keeps dated lines', () => expect(parseLog(log)).toHaveLength(4));
  it('counts today\'s runs', () => expect(runsToday(parseLog(log), now)).toBe(2));
  it('adds the last seven days only', () => expect(weekTokens(parseLog(log), now)).toBe(1100000)); // 14th is out, 15th is in
});

describe('decide', () => {
  const go = (extra = {}) => decide({ board: open, log: '', limits, now, ...extra });
  it('goes when nothing stops it', () => expect(go().go).toBe(true));
  it('stops on an open gate', () => expect(go({ board: board('open', '- T-1 · a') }).reason).toMatch(/gate/));
  it('stops on an empty queue', () => expect(go({ board: board('none open', '') }).reason).toMatch(/queue/));
  it('stops at the run cap', () => expect(go({ log: '2026-11-21 · T-1 · x\n2026-11-21 · T-2 · x\n' }).reason).toMatch(/runs today/));
  it('stops at the weekly tokens', () => expect(go({ log: '2026-11-20 · T-1 · x · 1.5M tokens\n' }).reason).toMatch(/tokens/));
  it('stops on fresh high usage', () => expect(go({ usage: { sevenDay: 61, at: '2026-11-21T11:00:00Z' } }).reason).toMatch(/usage/));
  it('ignores stale or low usage', () => {
    expect(go({ usage: { sevenDay: 99, at: '2026-11-21T08:00:00Z' } }).go).toBe(true);
    expect(go({ usage: { sevenDay: 10, at: '2026-11-21T11:00:00Z' } }).go).toBe(true);
  });
});
