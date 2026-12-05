// T-963: the forest's levels (hysteresis), its cell culling against a known frustum, its out-of-sight shadow casters,
// and the fade patch (a material not faded keeps its program text and key).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createForest, levelPosition, stepLevel, uniformLevel, withFade, withoutFade, type Handovers } from '../src/world';

const H: Handovers = { until: [15, 60], band: 0.12, steps: 32, fade: true };

describe('T-963 levels by distance', () => {
  it('rises through each band and holds between', () => {
    expect(levelPosition(H, 5)).toBe(0);
    expect(levelPosition(H, 15 - 1.8)).toBe(0);
    expect(levelPosition(H, 15 - 0.9)).toBeCloseTo(16, 6);
    expect(levelPosition(H, 15)).toBe(32);
    expect(levelPosition(H, 40)).toBe(32);
    expect(levelPosition(H, 61)).toBe(64);
    expect(levelPosition({ ...H, fade: false }, 59.9)).toBe(32);
    expect(levelPosition({ ...H, fade: false }, 60)).toBe(64);
  });
  it('does not flicker when the eye trembles at a hand-over (hard swap and fade)', () => {
    for (const h of [H, { ...H, fade: false }]) {
      let q = stepLevel(h, 60, 1, -1);
      const first = q;
      for (let i = 0; i < 200; i++) { q = stepLevel(h, 60 + 0.8 * Math.sin(i), 1, q); expect(q).toBe(first); }
      // (and it does move once the eye is past by more than the hysteresis)
      q = stepLevel(h, 62, 1, q); expect(q).toBe(64);
      q = stepLevel(h, 60.5, 1, q); expect(q).toBe(64);
      q = stepLevel(h, h.fade ? 50 : 58.5, 1, q); expect(q).toBe(32);
    }
  });
  it('gives a whole range one level only when no band or hand-over runs through it', () => {
    expect(uniformLevel(H, 20, 45, 1)).toBe(32);
    expect(uniformLevel(H, 50, 70, 1)).toBe(-1);
    expect(uniformLevel(H, 0, 12, 1)).toBe(0);
    expect(uniformLevel(H, 0, 13, 1)).toBe(-1);
    expect(uniformLevel(H, 70, 900, 1)).toBe(64);
  });
});

const fakeRenderer = () => ({ getContext: () => ({}), shadowMap: { enabled: true } }) as unknown as THREE.WebGLRenderer;
const level = (tris: number, until: number) => {
  const g = new THREE.BoxGeometry(1, 4, 1, Math.max(1, tris / 12)).translate(0, 2, 0);
  return { object: new THREE.Mesh(g, new THREE.MeshStandardMaterial()), until };
};

describe('T-963 forest cells', () => {
  // (a 400 m square, a plant every 10 m; the eye at the middle, 1.7 m up, looking down +z)
  const placement = () => {
    const pos: number[] = [];
    for (let x = -195; x < 200; x += 10) for (let z = -195; z < 200; z += 10) pos.push(x, 0, z);
    return { count: pos.length / 3, positions: pos };
  };
  const setup = (sun?: THREE.DirectionalLight) => {
    const scene = new THREE.Scene();
    const f = createForest(scene, fakeRenderer(), [{ levels: [level(12, 15), level(12, 60), level(12, Infinity)] }], [placement()], { cellSize: 40, sun, auto: false })!;
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    cam.position.set(0, 1.7, 0); cam.lookAt(0, 1.7, 100); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    return { f, cam, scene };
  };
  it('returns null without a renderer', () => {
    expect(createForest(new THREE.Scene(), null, [], [])).toBeNull();
  });
  it('culls the cells behind the eye and draws only what can be seen', () => {
    const { f, cam } = setup();
    f.update(cam);
    expect(f.stats.cells).toBe(100);
    // (the cells in front: a 60° cone down +z, about a third of the square at most)
    expect(f.stats.visibleCells).toBeGreaterThan(10);
    expect(f.stats.visibleCells).toBeLessThan(45);
    const drawn = f.stats.instances.reduce((a, b) => a + b, 0);
    expect(drawn).toBeLessThan(placement().count / 2);
    // (every drawn instance stands in front of the eye, give or take a cell)
    for (const lv of f.meshes[0]) for (const m of lv) for (let i = 0; i < m.count; i++) expect(m.instanceMatrix.array[i * 16 + 14]).toBeGreaterThan(-45);
    // (each level one draw call, the main pass)
    expect(f.stats.calls).toBeLessThanOrEqual(3);
  });
  it('turning round swaps which cells are drawn', () => {
    const { f, cam } = setup();
    f.update(cam);
    const front = f.stats.visibleCells;
    cam.lookAt(0, 1.7, -100); cam.updateMatrixWorld();
    f.update(cam);
    for (const lv of f.meshes[0]) for (const m of lv) for (let i = 0; i < m.count; i++) expect(m.instanceMatrix.array[i * 16 + 14]).toBeLessThan(45);
    expect(Math.abs(f.stats.visibleCells - front)).toBeLessThan(6);
  });
  it('looks plant by plant only in the cells a hand-over runs through', () => {
    const { f, cam } = setup();
    f.update(cam);
    expect(f.stats.boundaryCells).toBeGreaterThan(0);
    expect(f.stats.boundaryCells).toBeLessThan(f.stats.visibleCells);
  });
  it('out-of-sight plants inside the sun\'s box are drawn into the shadow pass only, at the last level', () => {
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true; sun.position.set(0, 80, 40); sun.target.position.set(0, 0, 0);
    const c = sun.shadow.camera; c.left = c.bottom = -60; c.right = c.top = 60; c.near = 1; c.far = 300; c.updateProjectionMatrix();
    const { f, cam } = setup(sun);
    f.update(cam);
    expect(f.stats.shadowOnly).toBeGreaterThan(0);
    expect(sun.shadow.camera.layers.isEnabled(30)).toBe(true);
    const shadowMeshes = f.group.children.filter((o) => (o as THREE.InstancedMesh).isInstancedMesh && o.layers.isEnabled(30)) as THREE.InstancedMesh[];
    expect(shadowMeshes.length).toBe(1);
    const sm = shadowMeshes[0];
    expect(sm.count).toBe(f.stats.shadowOnly);
    // (they stand behind the eye, within the sun's box)
    for (let i = 0; i < sm.count; i++) { expect(sm.instanceMatrix.array[i * 16 + 14]).toBeLessThan(45); expect(Math.abs(sm.instanceMatrix.array[i * 16 + 12])).toBeLessThan(110); }
    // (in sight, the casters come first and the shadow pass draws only them)
    const near = f.meshes[0][1][0];
    near.onBeforeShadow(null as never, null as never, cam, c, near.geometry, near.material as THREE.Material, null as never);
    expect(near.count).toBeLessThanOrEqual(f.stats.instances[1]);
    near.onAfterShadow(null as never, null as never, cam, c, near.geometry, near.material as THREE.Material, null as never);
    expect(near.count).toBe(f.stats.instances[1]);
  });
  it('the same frame twice gives the same buffers (no drift)', () => {
    const { f, cam } = setup();
    f.update(cam);
    const a = f.meshes[0].map((lv) => Array.from(lv[0].instanceMatrix.array.slice(0, lv[0].count * 16)));
    f.update(cam);
    const b = f.meshes[0].map((lv) => Array.from(lv[0].instanceMatrix.array.slice(0, lv[0].count * 16)));
    expect(b).toEqual(a);
  });
  it('in a band, one plant draws at both levels with complementary fades', () => {
    const scene = new THREE.Scene();
    const f = createForest(scene, fakeRenderer(), [{ levels: [level(12, 15), level(12, Infinity)] }], [{ count: 1, positions: [0, 0, 14.2] }], { auto: false, hysteresis: 0 })!;
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    cam.position.set(0, 0, 0); cam.lookAt(0, 0, 10); cam.updateMatrixWorld();
    f.update(cam);
    const [a, b] = f.meshes[0].map((lv) => lv[0]);
    expect(a.count).toBe(1); expect(b.count).toBe(1);
    const fa = (a.geometry.getAttribute('fwFade').array as Float32Array)[0], fb = (b.geometry.getAttribute('fwFade').array as Float32Array)[0];
    expect(fa).toBeGreaterThan(0); expect(fb).toBeCloseTo(-fa, 6);
  });
});

describe('T-963 fade patch', () => {
  const run = (m: THREE.Material) => {
    const lib = THREE.ShaderLib.standard, s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
    m.onBeforeCompile(s, null as never);
    return { v: s.vertexShader, f: s.fragmentShader, key: m.customProgramCacheKey() };
  };
  it('leaves a material it is not given alone, and splices only its own lines into one it is', () => {
    const wind = (m: THREE.Material) => { m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.x += 0.0;'); }; m.customProgramCacheKey = () => 'test-wind'; return m; };
    const plain = wind(new THREE.MeshStandardMaterial()), faded = wind(new THREE.MeshStandardMaterial());
    const before = run(plain);
    withFade(faded);
    const after = run(plain), f = run(faded);
    expect(after).toEqual(before);
    expect(f.key).toBe('test-wind-fwfade1');
    expect(f.v).toContain('transformed.x += 0.0;');
    expect(f.v.replace(/attribute float fwFade;\nflat varying float vFwFade;\n/, '').replace('\n  vFwFade = fwFade;', '')).toBe(before.v);
    expect(f.f).toContain('if (!fwKeep(vFwFade)) discard;');
    withFade(faded);
    expect(run(faded)).toEqual(f);
    withoutFade(faded);
    expect(run(faded)).toEqual(before);
  });
});
