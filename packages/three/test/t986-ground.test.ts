// T-986: the grass field's far colour (groundFarColour) and where its haze starts on the blade (uHazeFrom); how a stood
// plant's bark is drawn by ring (stoodBark, the cover's logBark); the floor's turned patches (floor.turn, floorTurn)
// and the square's second litter form; and every ground sound and naming plants that exist.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalise, type Recipe } from '@foliage/core';
import { floorLayout, floorTurn, groundMissing, validateGround, type GroundRecipe } from '@foliage/core/ground';
import { createGrassField, fieldGroundColour } from '../src/field';
import { createGroundMaterial, type BakedGround } from '../src/ground-bake';
import { stoodBark } from '../src/ground-cover';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const grass = (id: string) => normalise(JSON.parse(readFileSync(join(ROOT, 'plants/grass', id, 'recipe.json'), 'utf8')) as Recipe);
const hazeFroms = (f: { object: THREE.Object3D }) => {
  const out: number[] = [];
  // (each layer's own uniforms are handed to its shader as it compiles: compiled here on the Lambert chunks)
  f.object.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (!m?.onBeforeCompile) return;
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    try { m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer); } catch { return; }
    if (shader.uniforms.uHazeFrom) out.push(shader.uniforms.uHazeFrom.value as number);
  });
  return out;
};

describe('the grass field far off', () => {
  it('fades to groundFarColour, else to groundColour, else to the grass own ground colour', () => {
    const near = '#203010', far = '#b09050';
    const a = createGrassField(grass('meadow'), { groundColour: near, groundFarColour: far })!;
    expect((a.uniforms.uGroundFar.value as THREE.Color).getHex()).toBe(new THREE.Color(far).getHex());
    expect((a.uniforms.uGround.value as THREE.Color).getHex()).toBe(new THREE.Color(near).getHex());
    const b = createGrassField(grass('meadow'), { groundColour: near })!;
    expect((b.uniforms.uGroundFar.value as THREE.Color).getHex()).toBe(new THREE.Color(near).getHex());
    const c = createGrassField(grass('meadow'), {})!;
    expect((c.uniforms.uGroundFar.value as THREE.Color).getHex()).toBe(fieldGroundColour(grass('meadow')).getHex());
    [a, b, c].forEach((f) => f.dispose());
  });

  it('starts the haze at 0.6 of the blade, and low on it for an ear crop in the layers that draw no ear cards', () => {
    const m = createGrassField(grass('meadow'), {})!, w = createGrassField(grass('wheat'), {})!;
    const hm = hazeFroms(m), hw = hazeFroms(w);
    expect(hm.length).toBeGreaterThan(0);
    expect(hm.every((v) => v === 0.6)).toBe(true);
    // (wheat: the near layers draw ear cards, their haze from 0.6; the far layers draw none, theirs from below the foot)
    expect(hw).toContain(0.6);
    expect(hw).toContain(-2);
    expect(hw.every((v) => v === 0.6 || v === -2)).toBe(true);
    m.dispose(); w.dispose();
  });
});

describe('a stood plant bark by ring', () => {
  it('bakes a log near at 1024 unless logBark is detailed, and always in the middle ring', () => {
    expect(stoodBark('log', false)).toEqual({ near: true, nearSize: 1024, mid: true });
    expect(stoodBark('log', false, 'detailed')).toEqual({ near: false, nearSize: 512, mid: true });
    expect(stoodBark('flower', false)).toEqual({ near: true, nearSize: 512, mid: true });
    expect(stoodBark('bush', true, 'detailed')).toEqual({ near: true, nearSize: 512, mid: true });
    expect(stoodBark('aquatic', false)).toEqual({ near: false, nearSize: 512, mid: false });
  });
});

const g0 = (floor: Partial<GroundRecipe['floor']> = {}, cover?: GroundRecipe['cover']): GroundRecipe => ({ version: 1, id: 't', name: 'T', span: 4, seed: 3, floor: { litter: [{ id: 'a', share: 1 }], soil: '#403020', ...floor }, cover });

describe('the floor turned patch by patch', () => {
  it('turns 180 degrees by default, 12 where ripples or rows give the floor a direction, and the recipe can say', () => {
    expect(floorTurn(g0())).toBe(180);
    expect(floorTurn(g0({ relief: { ripples: { length: 0.6, height: 0.05 } } }))).toBe(12);
    expect(floorTurn(g0({}, { grass: [{ id: 'wheat', share: 1 }], rows: { spacing: 0.2, angle: 0 } }))).toBe(12);
    expect(floorTurn(g0({ turn: 40 }))).toBe(40);
    expect(validateGround(g0({ turn: 200 }))).toContain('floor.turn: a number in 0..180');
  });

  it('compiles the turn into the floor shader, the normal turned back with it', () => {
    const n = 4, px = () => new Uint8Array(n * n * 4);
    const b: BakedGround = { id: 't', size: n, span: 2, heightRange: 0.1, colour: px(), normal: px(), orm: px(), height: px(), cover: 1, meanColour: { srgb: [0.2, 0.2, 0.2], linear: [0.05, 0.05, 0.05] }, unmatched: [0, 0, 0], matched: null, ms: 0 };
    const m = createGroundMaterial(b, undefined, { turn: 90 });
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, undefined as unknown as THREE.WebGLRenderer);
    expect(shader.uniforms.uGcTurn.value).toBeCloseTo(Math.PI / 2, 6);
    expect(shader.fragmentShader).toContain('gcT.xy = transpose(gcRM) * gcT.xy;');
    expect(shader.fragmentShader).toContain('texture2D(map, gcR0 * vGcPlace + gcO0)');
  });

  // (T-992 widened the litter's sizes from T-986's 0.7..1.3 to 0.45..2, the owner's "a wider range of mat sizes";
  // T-1001 to 0.4..2.4)
  it('lays both forms of a litter, the same way every time, sizes from 0.4 to 2.4', () => {
    const g = g0({ patch: 1 }), a = floorLayout(g, () => 0.3), b = floorLayout(g, () => 0.3);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const v = a.map((p) => p.variant ?? 0), sc = a.map((p) => p.scale);
    expect(v.filter((x) => x === 1).length / v.length).toBeGreaterThan(0.3);
    expect(v.filter((x) => x === 0).length / v.length).toBeGreaterThan(0.3);
    expect(Math.min(...sc)).toBeGreaterThanOrEqual(0.4); expect(Math.max(...sc)).toBeLessThanOrEqual(2.4);
    expect(Math.max(...sc) - Math.min(...sc)).toBeGreaterThan(0.45);
  });
});

describe('every ground', () => {
  const ids = readdirSync(join(ROOT, 'grounds')).filter((d) => existsSync(join(ROOT, 'grounds', d, 'ground.json')));
  const plants = new Set(readdirSync(join(ROOT, 'plants')).flatMap((k) => readdirSync(join(ROOT, 'plants', k)).filter((d) => existsSync(join(ROOT, 'plants', k, d, 'recipe.json')))));
  it('there are at least 41, each sound and naming only plants (trees too) that exist', () => {
    expect(ids.length).toBeGreaterThanOrEqual(41);
    for (const id of ids) {
      const g = JSON.parse(readFileSync(join(ROOT, 'grounds', id, 'ground.json'), 'utf8')) as GroundRecipe;
      expect(validateGround(g), id).toEqual([]);
      expect(g.id, id).toBe(id);
      expect(groundMissing(g, (p) => plants.has(p), true), id).toEqual([]);
    }
  });
});
