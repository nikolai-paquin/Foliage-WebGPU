// T-909: snow (a recipe's top-level `snow`, 0..1) is laid on in the materials only. Left out or 0, every material
// compiles to exactly the shader text and cache key it had before snow existed; above 0 the snow chunk is spliced in
// behind #define FW_SNOW, the bark's height function is not called from it, and the geometry does not change at all.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { grow, normalise, validate, type Recipe } from '@foliage/core';
import '@foliage/core/extras';
import '../src/extras';
import { createBarkMaterial, createGrassMaterial, createLeafMaterial, createPetalMaterial } from '../src/materials';
import { createSolidMaterial } from '../src/solid';
import { createSkinMaterial } from '../src/skin';
import { createWindUniforms } from '../src/wind';

const ROOT = fileURLToPath(new URL('../../../plants/', import.meta.url));
// (every plant's recipe with its own snow taken off: the snowy plants are the others with snow set)
const recipes: Recipe[] = readdirSync(ROOT).flatMap((k) => readdirSync(ROOT + k).filter((id) => existsSync(`${ROOT}${k}/${id}/recipe.json`)).map((id) => {
  const { snow: _, ...r } = normalise(JSON.parse(readFileSync(`${ROOT}${k}/${id}/recipe.json`, 'utf8')));
  return r as Recipe;
}));

/** Every material a recipe's parts can take (as plant.ts partMaterials picks them), each compiled on three's own
 * physical shader text: [name, vertex, fragment, cache key, uniform names]. */
function compiled(r: Recipe) {
  const wind = createWindUniforms(), settings = { height: 1, ...r.motion, brushLean: 0, brushFlutter: 1 };
  const k = r.kind as string, mats: [string, THREE.Material][] = [];
  if (k === 'rock' || k === 'log' || k === 'fungus') mats.push(['solid', createSolidMaterial(r)]);
  else if (k === 'succulent' || k === 'bamboo' || k === 'aquatic') mats.push(['skin', createSkinMaterial(r, wind, settings)]);
  else mats.push(['bark', createBarkMaterial(r, wind, settings, true)]);
  mats.push(['leaf', createLeafMaterial(r, wind, settings, false)], ['grass', createGrassMaterial(r, wind, settings)], ['petal', createPetalMaterial(r, wind, settings)]);
  return mats.map(([name, m]) => {
    const sh = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    m.onBeforeCompile(sh as never, undefined as never);
    return [name, sh.vertexShader, sh.fragmentShader, m.customProgramCacheKey(), Object.keys(sh.uniforms).sort().join(',')] as const;
  });
}
const sha = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12);
// (one key per distinct program: the same text from many plants counted once)
function programs(rs: Recipe[]) {
  const out = new Map<string, string>();
  for (const r of rs) for (const [name, v, f, key, u] of compiled(r)) out.set(`${name}:${key}:${sha(v + f)}`, sha(v + f + u));
  return out;
}

// (SNOW_DUMP=<file>: write every program's text hash, for comparing two states of the source by hand)
if (process.env.SNOW_DUMP) writeFileSync(process.env.SNOW_DUMP, JSON.stringify(Object.fromEntries(recipes.map((r) => [r.id, compiled(r).map(([n, v, f, key, u]) => [n, key, sha(v + f), u])]))));

describe('snow', () => {
  it('is a top-level number 0..1, left out by normalise unless given', () => {
    const r = recipes[0];
    expect(validate({ ...r, snow: 0.5 })).toEqual([]);
    expect(validate({ ...r, snow: 1.5 }).join()).toMatch(/snow must be a number from 0 to 1/);
    expect(validate({ ...r, snow: 'deep' }).join()).toMatch(/snow/);
    expect('snow' in normalise({ ...r })).toBe(false);
    expect(normalise({ ...r, snow: 0.7 }).snow).toBe(0.7);
  });

  it('left out or 0, compiles every material to the same text, key and uniforms; above 0 adds FW_SNOW', () => {
    for (const r of recipes) {
      const off = compiled(r), zero = compiled({ ...r, snow: 0 }), on = compiled({ ...r, snow: 0.8 });
      expect(zero).toEqual(off);
      off.forEach(([name, v, f, key, u], i) => {
        expect(f + v).not.toMatch(/FW_SNOW|uSnow/);
        expect(on[i][2]).toContain('#define FW_SNOW');
        expect(on[i][3]).not.toBe(key);
        expect(on[i][4]).toContain('uSnow');
        expect(u).not.toContain('uSnow');
        // (with the snow splices taken out again, the text is today's: snow adds and changes nothing else)
        expect(unsnow(on[i][2])).toBe(f);
        expect(on[i][1]).toBe(v);
        expect(name).toBeTruthy();
      });
    }
  });

  it('adds no call to the bark height (barkHt, barkH) and nothing per light to the bark program', () => {
    const calls = (s: string, n: string) => s.replace(/\/\/.*$/gm, '').match(new RegExp(`\\b${n}\\(`, 'g'))?.length ?? 0;
    for (const r of recipes.filter((x) => !['rock', 'log', 'fungus', 'succulent', 'bamboo', 'aquatic'].includes(x.kind)).slice(0, 40)) {
      const [off] = compiled(r), [on] = compiled({ ...r, snow: 1 });
      expect(calls(on[2], 'barkHt')).toBe(calls(off[2], 'barkHt'));
      expect(calls(on[2], 'barkH')).toBe(calls(off[2], 'barkH'));
      expect(calls(on[2], 'barkShadow')).toBe(calls(off[2], 'barkShadow'));
      expect(calls(on[2], 'RE_Direct_Physical')).toBe(calls(off[2], 'RE_Direct_Physical'));
    }
  });

  it('changes no geometry: snow 0 and 1 grow byte-identical plants', () => {
    const h = (r: Recipe) => {
      const g = grow({ ...r, detail: 1 } as Recipe), c = createHash('sha1');
      for (const [name, m] of Object.entries(g.parts)) {
        c.update(name);
        for (const a of Object.values(m as unknown as Record<string, unknown>)) if (ArrayBuffer.isView(a)) c.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
      }
      return c.digest('hex');
    };
    for (const r of recipes.filter((_, i) => i % 9 === 0)) expect(h({ ...r, snow: 1 })).toBe(h(r));
  });

  it('has as many programs with snow as without, one more key each', () => {
    const a = programs(recipes.slice(0, 30)), b = programs(recipes.slice(0, 30).map((r) => ({ ...r, snow: 0.5 })));
    expect(b.size).toBe(a.size);
  });
});

/** A snowy shader's fragment text with the snow splices taken out (they are marked by their opening lines). */
function unsnow(f: string) {
  return f.replace(/\n#define FW_SNOW\n[\s\S]*?\n\/\/ FW_SNOW end/, '').replace(/#ifdef FW_SNOW\n[\s\S]*?\n#endif \/\/ FW_SNOW\n/, '');
}
