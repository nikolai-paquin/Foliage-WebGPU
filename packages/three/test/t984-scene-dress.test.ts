// T-984: a scene item's `dress` (dress.ts's dressScene through the add-on hook): the rocks of a scene dressed by their
// tide bands, the same twice, inside the scene budgets; a bad `dress` refused in plain words.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { createScene } from '../src/scene';
import { validateDress } from '../src/extras';

const ROOT = join(__dirname, '../../..'), plants = new Map<string, unknown>();
for (const k of readdirSync(join(ROOT, 'plants'))) for (const id of readdirSync(join(ROOT, 'plants', k))) {
  const f = join(ROOT, 'plants', k, id, 'recipe.json');
  if (existsSync(f)) plants.set(id, JSON.parse(readFileSync(f, 'utf8')));
}
const resolve = (id: string) => plants.get(id);
const base = { version: 1, id: 'x', name: 'x', kind: 'scene' as const, seed: 4, radius: 2, ground: { plant: false as const } };

describe('scene dress', () => {
  it('dresses the rocks: a belt, the paint and sea life, the same twice', () => {
    const r = { ...base, items: [{ plant: 'boulder', count: 2, minScale: 0.7, ring: [0.3, 0.8] as [number, number], dress: { tide: 1, low: 0 } }] };
    const a = createScene(r, { resolve, textures: false }), b = createScene(r, { resolve, textures: false });
    const names = a.children.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['stain', 'belt']));
    expect(a.children.some((c) => c.userData.plant)).toBe(true);
    expect(a.children.every((c) => (c as THREE.InstancedMesh).isInstancedMesh)).toBe(true);
    const m = (s: typeof a) => s.children.map((c) => Array.from((c as THREE.InstancedMesh).instanceMatrix.array));
    expect(m(a)).toEqual(m(b));
    expect(a.stats.calls).toBe(a.children.length);
    const plain = createScene({ ...r, items: [{ ...r.items[0], dress: undefined }] }, { resolve, textures: false });
    expect(plain.children.every((c) => c.userData.grown)).toBe(true);
    // (T-994: the dressed sea life carries `grown` as well since T-990, for the exporter; the scene's own plants are
    // the grown meshes without a dressing's `plant` id)
    expect(a.children.filter((c) => c.userData.grown && !c.userData.plant).length).toBe(plain.children.length);
    expect(a.stats.triangles - plain.stats.triangles).toBeLessThanOrEqual(20000 + 2 * 1300 * 2);
    for (const s of [a, b, plain]) s.dispose();
  });
  it('refuses a bad dress', () => {
    expect(validateDress({ tide: 1, low: 0 })).toEqual([]);
    expect(validateDress({ tide: -1, low: 0 }).length).toBe(1);
    expect(validateDress({ tide: 1, low: 0, sea: 'hot', focus: [0, 0, 0], extra: 1 }).length).toBe(3);
    expect(() => createScene({ ...base, items: [{ plant: 'boulder', count: 1, dress: { tide: 1 } as never }] }, { resolve, textures: false })).toThrow(/dress/);
  });
});
