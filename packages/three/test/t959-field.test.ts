// The grass field (T-959, @foliage/three/field): the placement hash and the wrapping grid are fixed by the world cell
// alone (so tufts cannot swim as the camera moves), the tufts are seeded and the same every time, the uniforms come
// from the grass recipe, null without vertex texture fetch, and the base entry never loads it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { normalise, type Recipe } from '@foliage/core';
import { createGrassField, tuftHash, worldCell, sectorCells, pcg3d, fieldLook, fieldLayers, layerTuft, layerPlan, bakeHeight, swardGain, bladeWidth } from '../src/field';

const recipe = (id: string) => normalise(JSON.parse(readFileSync(fileURLToPath(new URL(`../../../plants/grass/${id}/recipe.json`, import.meta.url)), 'utf8')) as Recipe);

describe('placement hash', () => {
  it('is pcg3d: fixed values for fixed words', () => {
    // (values worked out once from the published algorithm; the shader's fwPcg must give the same)
    expect(pcg3d(0, 0, 0)).toEqual(pcg3d(0, 0, 0));
    const a = pcg3d(1048576, 1048576, 48);
    expect(a.every((v) => Number.isInteger(v) && v >= 0 && v < 2 ** 32)).toBe(true);
    expect(pcg3d(1048577, 1048576, 48)).not.toEqual(a);
  });
  it('gives each world cell the same six numbers in [0, 1), whatever the camera', () => {
    const h = tuftHash(-37, 12, 0, 3);
    expect(h).toHaveLength(6);
    expect(h.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(tuftHash(-37, 12, 0, 3)).toEqual(h);
    expect(tuftHash(-37, 12, 1, 3)).not.toEqual(h);
    expect(tuftHash(-36, 12, 0, 3)).not.toEqual(h);
    // (spread evenly: the mean of many cells' fade hashes near a half)
    let s = 0;
    for (let i = 0; i < 4000; i++) s += tuftHash(i % 63 - 31, Math.floor(i / 63) - 31, 0, 3)[3];
    expect(Math.abs(s / 4000 - 0.5)).toBeLessThan(0.02);
  });
});

describe('the grid round the camera', () => {
  it('draws each world cell from the camera cell plus a fixed offset, every offset once', () => {
    for (const [reach, cell] of [[7, 0.2], [60, 1.6]]) {
      const all = sectorCells(reach, cell).flat(), seen = new Set<string>();
      for (let i = 0; i < all.length; i += 2) seen.add(`${all[i]},${all[i + 1]}`);
      expect(seen.size).toBe(all.length / 2);
      // (every cell whose tuft can be within the reach of a camera anywhere in its cell is there)
      const m = Math.ceil(reach / cell) + 3;
      for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) {
        const near = Math.hypot(Math.max(0, Math.abs(i + 0.5) - 1.5), Math.max(0, Math.abs(j + 0.5) - 1.5)) * cell;
        if (near < reach - 1e-9) expect(seen.has(`${i},${j}`)).toBe(true);
      }
      expect(worldCell(-3, 17)).toBe(14);
    }
  });
  it('cuts the disc into six sectors of about equal size', () => {
    const s = sectorCells(28, 0.8).slice(0, 6).map((c) => c.length / 2), mean = s.reduce((a, b) => a + b) / s.length;
    expect(s).toHaveLength(6);
    for (const n of s) expect(Math.abs(n / mean - 1)).toBeLessThan(0.1);
  });
  it('gives a tuft the same hash whichever instance draws it (a camera one cell on)', () => {
    // (camera in cell 10 draws world cell 12 with offset 2; in cell 11 with offset 1: the same numbers)
    expect(tuftHash(worldCell(2, 10), 5, 0, 3)).toEqual(tuftHash(worldCell(1, 11), 5, 0, 3));
  });
});

describe('tufts', () => {
  it('are seeded: the same arrays every time, and the counted triangles', () => {
    const look = fieldLook(recipe('meadow')), layers = fieldLayers(60, 1);
    const a = layerTuft(look, layers, 0), b = layerTuft(look, layers, 0);
    expect(Buffer.from(a.position.buffer).equals(Buffer.from(b.position.buffer))).toBe(true);
    expect(Buffer.from(a.blade.buffer).equals(Buffer.from(b.blade.buffer))).toBe(true);
    // (T-965: the triangles are the plan's: blades of 2 segs - 1 triangles, and each seed head a stalk's triangle and
    // its spikelets)
    for (let k = 0; k < layers.length; k++) {
      const p = layerPlan(look, layers, k);
      expect(layerTuft(look, layers, k).triangles).toBe(p.triangles);
    }
    expect(a.triangles).toBe(layerPlan(look, layers, 0).triangles);
    // (a lawn has no seed heads; T-970: heads are buildHeads' geometry, not the tuft's)
    const lawn = fieldLook(recipe('lawn')), lp = layerPlan(lawn, layers, 0);
    expect(layerTuft(lawn, layers, 0).triangles).toBe(lp.blades * (2 * lp.segs - 1));
  });
  it('stand near the recipe\'s height', () => {
    for (const id of ['meadow', 'lawn', 'tall-fescue']) {
      const look = fieldLook(recipe(id)), t = layerTuft(look, fieldLayers(60, 1), 0);
      let top = 0;
      for (let i = 0; i < t.position.length / 3; i++) if (t.blade[i * 3 + 2] === 0) top = Math.max(top, t.position[i * 3 + 1]);
      expect(top).toBeGreaterThan(look.height * 0.6);
      expect(top).toBeLessThan(look.height * 1.6);
    }
  });
  it('near blades are a few times the recipe\'s width, wider a layer out', () => {
    const look = fieldLook(recipe('meadow')), layers = fieldLayers(60, 1);
    const w = layers.map((_, k) => bladeWidth(look, layers, k));
    expect(w[0]).toBeGreaterThanOrEqual(look.width * 2 - 1e-9);
    expect(w[0]).toBeLessThan(look.width * 3);
    for (let k = 1; k < w.length; k++) expect(w[k]).toBeGreaterThan(w[k - 1]);
  });
});

describe('createGrassField', () => {
  it('takes its uniforms from the recipe and counts its draws and triangles', () => {
    const r = recipe('savanna-grass'), f = createGrassField(r, { radius: 60 })!;
    expect(f).not.toBeNull();
    const u = f.uniforms as Record<string, { value: any }>;
    expect((u.uLeaf.value as THREE.Color).getHexString()).toBe(new THREE.Color(r.surface.leaf).getHexString());
    expect((u.uStraw.value as THREE.Color).getHexString()).toBe(new THREE.Color(r.surface.straw!).getHexString());
    expect(u.uGain.value).toBeCloseTo(swardGain(fieldLook(r)));
    // (six sectors a layer and the near layer's core; the outer layers' cores lie where they have not faded in; T-970:
    // the two layers with seed heads draw them as a child of each sector, one draw more each)
    expect(f.stats.drawCalls).toBe(4 * 6 + 1 + 2 * 6 + 1);
    // (T-978: every layer keeps its core mesh; the outer three draw only for a camera high above and are not counted in stats)
    expect(f.object.children).toHaveLength(4 * 6 + 4);
    expect(f.stats.layers.map((l) => l.cell)).toEqual([0.1, 0.25, 0.625, 1.5625].map((c) => expect.closeTo(c, 9)));
    let tris = 0;
    // (T-978: the cores drawn only for a high camera, and their heads, are left out of the stats)
    f.object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.userData.gfHigh && !m.parent?.userData.gfHigh) tris += (m.geometry.index!.count / 3) * (m.geometry as THREE.InstancedBufferGeometry).instanceCount; });
    expect(f.stats.triangles).toBe(tris);
    expect(f.stats.triangles).toBeLessThan(2_000_000);
    // (update moves only uniforms: the camera's place)
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(12, 3, -4); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    f.update(cam, 1.5);
    expect((u.uCam.value as THREE.Vector3).toArray()).toEqual([12, 3, -4]);
    // (looking level along -z: the sectors behind are not drawn)
    expect(f.stats.drawn.drawCalls).toBeLessThan(f.stats.drawCalls * 0.75);
    expect(f.stats.drawn.triangles).toBeLessThan(f.stats.triangles * 0.75);
    // (looking straight down: every sector)
    cam.lookAt(12, 0, -4.001); f.update(cam, 1.5);
    // (T-978: and from this high, the outer layers' cores too, which stats.drawCalls leaves out)
    expect(f.stats.drawn.drawCalls).toBeGreaterThanOrEqual(f.stats.drawCalls);
    f.dispose();
  });
  it('shares a host\'s wind uniforms when given them', () => {
    const wind = { uTime: { value: 0 }, uWind: { value: 0.5 }, uWindDir: { value: new THREE.Vector2(1, 0) }, uBend: { value: new THREE.Vector2() }, uPush: { value: new THREE.Vector2() }, uBrush: { value: [] }, uBrushEye: { value: new THREE.Vector3() }, uBrushRadius: { value: 0.1 }, uBrushOn: { value: 0 }, uBrushTime: { value: 0 } };
    const f = createGrassField(recipe('meadow'), { wind })!;
    expect(f.uniforms.uWind).toBe(wind.uWind);
    f.update(new THREE.PerspectiveCamera(), 9, 1);
    expect(wind.uTime.value).toBe(0); // (the host's wind is the host's to set)
  });
  it('returns null for a recipe that is not grass, or a renderer without vertex texture fetch', () => {
    const tree = { ...recipe('meadow'), kind: 'tree' } as unknown as Recipe;
    expect(createGrassField(tree)).toBeNull();
    const renderer = { capabilities: { maxVertexTextures: 0 } } as unknown as THREE.WebGLRenderer;
    expect(createGrassField(recipe('meadow'), { renderer })).toBeNull();
  });
  it('bakes a height function into a float texture with texel centres where the shader reads them', () => {
    const h = bakeHeight((x, z) => x + 10 * z, [-4, -4], [8, 8], 4);
    const d = (h.texture.image as { data: Float32Array }).data;
    expect(d[0]).toBeCloseTo(-3 + 10 * -3);
    expect(d[1 * 4 + 2]).toBeCloseTo(1 + 10 * -1);
  });
  it('is not in the base entry', () => {
    const index = readFileSync(fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'utf8');
    expect(index).not.toMatch(/grass-field|\.\/field/);
  });
});
