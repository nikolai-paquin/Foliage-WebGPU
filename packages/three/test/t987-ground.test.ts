// T-987: a stood vine's stems wear baked bark in both rings (the vegetable patch's pumpkin and runner beans were most
// of its cost in the detailed bark shader), and the grounds' recipes changed this round still validate and keep size.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateGround } from '@foliage/core/ground';
import { stoodBark } from '../src/ground-cover';

const root = new URL('../../../grounds/', import.meta.url);

describe('T-987 ground costs', () => {
  it('bakes a vine bark in both rings, near at 512', () => {
    expect(stoodBark('vine', false)).toEqual({ near: true, nearSize: 512, mid: true });
    expect(stoodBark('vine', false, 'detailed')).toEqual({ near: true, nearSize: 512, mid: true });
    // (unchanged kinds)
    expect(stoodBark('aquatic', false)).toEqual({ near: false, nearSize: 512, mid: false });
    expect(stoodBark('log', false)).toEqual({ near: true, nearSize: 1024, mid: true });
  });

  it('keeps all 65 grounds (T-991: maize field added; T-1002: 23 more) valid and under 2,048 bytes', () => {
    const ids = readdirSync(root).filter((d) => !d.startsWith('.'));
    expect(ids.length).toBe(65);
    for (const id of ids) {
      const text = readFileSync(new URL(`${id}/ground.json`, root), 'utf8'), g = JSON.parse(text);
      expect(validateGround(g), id).toEqual([]);
      expect(JSON.stringify(g).length, id).toBeLessThanOrEqual(2048);
    }
  });
});
