import { describe, expect, it } from 'vitest';
import '@foliage/core/extras';
import { completeRecipe, parseChoice, parseDetail, parseFlag, parseNumber, parseRecipeText, meshName, parseSeed, PLANT_ATTRIBUTES, readSettings, LIGHTS } from '../src/options';

describe('attribute parsing', () => {
  it('reads numbers within a range and falls back otherwise', () => {
    expect(parseNumber('0.5', 0.35, 0, 1)).toBe(0.5);
    expect(parseNumber('7', 0.35, 0, 1)).toBe(1);
    expect(parseNumber('-3', 0.35, 0, 1)).toBe(0);
    expect(parseNumber('windy', 0.35, 0, 1)).toBe(0.35);
    expect(parseNumber(null, 0.35, 0, 1)).toBe(0.35);
    expect(parseNumber('  ', 0.35, 0, 1)).toBe(0.35);
  });
  it('reads yes/no attributes', () => {
    expect(parseFlag(null, true)).toBe(true);
    expect(parseFlag(null, false)).toBe(false);
    expect(parseFlag('', false)).toBe(true);
    expect(parseFlag('true', false)).toBe(true);
    for (const no of ['false', '0', 'off', 'No', ' FALSE ']) expect(parseFlag(no, true)).toBe(false);
  });
  it('reads a choice in any letter case', () => {
    expect(parseChoice('Backlit', LIGHTS, 'studio')).toBe('backlit');
    expect(parseChoice('disco', LIGHTS, 'studio')).toBe('studio');
    expect(parseChoice(null, LIGHTS, 'raking')).toBe('raking');
  });
  it('reads a seed as a whole number 0..4294967295', () => {
    expect(parseSeed('42')).toBe(42);
    expect(parseSeed('0')).toBe(0);
    expect(parseSeed('4294967295')).toBe(4294967295);
    expect(parseSeed('4294967296')).toBeNull();
    expect(parseSeed('-1')).toBeNull();
    expect(parseSeed('1.5')).toBeNull();
    expect(parseSeed(null)).toBeNull();
  });
  it('reads detail and clamps it', () => {
    expect(parseDetail('0.4')).toBe(0.4);
    expect(parseDetail('3')).toBe(1);
    expect(parseDetail('x')).toBeNull();
    expect(parseDetail(null)).toBeNull();
  });
  it('gathers every setting with its defaults', () => {
    expect(readSettings(() => null)).toEqual({ wind: 0.35, light: 'studio', interactive: true, turn: 0, background: 'transparent' });
    const attrs: Record<string, string> = { wind: '0.8', light: 'raking', interactive: 'false', turn: '0.2', background: 'black' };
    expect(readSettings((n) => attrs[n] ?? null)).toEqual({ wind: 0.8, light: 'raking', interactive: false, turn: 0.2, background: 'black' });
  });
});

describe('recipes', () => {
  it('parses JSON text and passes objects through', () => {
    expect(parseRecipeText('{"kind":"tree"}')).toEqual({ ok: true, value: { kind: 'tree' } });
    const o = { kind: 'fern' };
    expect(parseRecipeText(o)).toEqual({ ok: true, value: o });
    expect(parseRecipeText('{nope').ok).toBe(false);
    expect(parseRecipeText(null).ok).toBe(false);
  });
  it('completes a bare recipe: only the kind is needed', () => {
    const r = completeRecipe({ kind: 'fern' });
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.value.kind).toBe('fern'); expect(r.value.seed).toBe(1); expect(r.value.version).toBe(1); expect(r.value.structure).toBeTruthy(); }
  });
  it('lets the seed and detail attributes override the recipe', () => {
    const r = completeRecipe({ kind: 'tree', seed: 5, detail: 1 }, { seed: 99, detail: 0.5 });
    expect(r.ok && r.value.seed).toBe(99);
    expect(r.ok && r.value.detail).toBe(0.5);
    const kept = completeRecipe({ kind: 'tree', seed: 5 }, { seed: null, detail: null });
    expect(kept.ok && kept.value.seed).toBe(5);
  });
  it('keeps the recipe own fields and fills defaults under them', () => {
    const r = completeRecipe({ kind: 'tree', name: 'Mine', structure: { height: 3 } });
    expect(r.ok && r.value.name).toBe('Mine');
    expect(r.ok && (r.value.structure as { height: number }).height).toBe(3);
    expect(r.ok && (r.value.structure as { branches: number }).branches).toBeGreaterThan(0);
  });
  it('explains what is wrong instead of throwing', () => {
    const bad = completeRecipe({ kind: 'shrubbery' });
    expect(bad.ok).toBe(false);
    expect(completeRecipe({ kind: 'tree', structure: { height: 9999 } }).ok).toBe(false);
    expect(completeRecipe([]).ok).toBe(false);
    expect(completeRecipe(null).ok).toBe(false);
  });
  it('does not change what it was given', () => {
    const given = { kind: 'tree', structure: { height: 4 } };
    const copy = structuredClone(given);
    completeRecipe(given, { seed: 3 });
    expect(given).toEqual(copy);
  });
});

describe('mesh-src', () => {
  it('is an attribute that chooses the plant, so a change grows it again', () => {
    expect(PLANT_ATTRIBUTES).toContain('mesh-src');
  });
  it('is asked for only by a recipe that names a mesh', () => {
    const log = (mesh?: string) => { const d = completeRecipe({ kind: 'log', structure: mesh ? { mesh } : {} }); if (!d.ok) throw new Error(d.error); return d.value; };
    expect(meshName(log('driftwood/driftwood-root'))).toBe('driftwood/driftwood-root');
    expect(meshName(log('none'))).toBe('');
    expect(meshName(log())).toBe('');
  });
});
