// T-963: addImpostors takes any group and registered instanced meshes; the tagged path patches as it did; and the
// forest's thinning fades plants out before they go. (The bakes themselves need WebGL: checked in the studio,
// world.html?impcheck, byte for byte against the file as it was.)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { addImpostors, bakeObjectImpostor, bakeImpostor } from '../src/impostor';
import { createForest, hashRank } from '../src/world';

const fakeRenderer = () => ({ getContext: () => ({ getParameter: () => 0, SAMPLES: 0 }), shadowMap: { enabled: false } }) as unknown as THREE.WebGLRenderer;
const inst = (n: number) => {
  const mat = new THREE.MeshStandardMaterial();
  mat.customProgramCacheKey = () => 'test-plant';
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), mat, n);
  for (let i = 0; i < n; i++) m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 10, 0, 0));
  return m;
};
const run = (m: THREE.Material) => {
  const lib = THREE.ShaderLib.standard, s = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, defines: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
  m.onBeforeCompile(s, null as never);
  return { v: s.vertexShader, f: s.fragmentShader, key: m.customProgramCacheKey() };
};

describe('T-963 addImpostors on any group', () => {
  it('exports the object bake beside the recipe bake', () => {
    expect(typeof bakeObjectImpostor).toBe('function');
    expect(typeof bakeImpostor).toBe('function');
  });
  it('takes registered meshes on a plain group, patches their fade, and undoes it', () => {
    const g = new THREE.Group(), a = inst(5), b = inst(5);
    g.add(a, b);
    const before = run(a.material as THREE.Material);
    const undo = addImpostors(g, fakeRenderer(), { beyond: 1e6, register: [{ meshes: [a, b], object: new THREE.Mesh(new THREE.BoxGeometry()) }] });
    expect(a.geometry.getAttribute('impFade')).toBeTruthy();
    expect(b.geometry.getAttribute('impFade')).toBe(a.geometry.getAttribute('impFade'));
    const p = run(a.material as THREE.Material);
    expect(p.key).toBe(`${before.key}-ifade0`);
    expect(p.f).toContain('vImpFade');
    // (the chooser is the group's first child; a near eye keeps every copy a mesh, and nothing is baked)
    const cam = new THREE.PerspectiveCamera();
    cam.updateMatrixWorld();
    (g.children[0] as unknown as { update(c: THREE.Camera): void }).update(cam);
    expect(a.count).toBe(5);
    undo();
    expect(a.geometry.getAttribute('impFade')).toBeUndefined();
    expect(run(a.material as THREE.Material)).toEqual(before);
    expect(g.children.includes(a)).toBe(true);
  });
  it('a tagged scene patches its meshes as before (the same key and splice)', () => {
    const sc = Object.assign(new THREE.Group(), { stats: { triangles: 0, calls: 0, impostors: 0 }, barkOf: () => null }), a = inst(3);
    a.userData.grown = [{ kind: 'tree', surface: {} }, { parts: {} }, {}];
    sc.add(a);
    const before = run(a.material as THREE.Material);
    const undo = addImpostors(sc as never, fakeRenderer(), { beyond: 1e6 });
    const p = run(a.material as THREE.Material);
    expect(p.key).toBe(`${before.key}-ifade0`);
    expect(p.v).toBe(before.v.replace('void main() {', 'attribute float impFade;\nvarying float vImpFade;\nvoid main() {\n  vImpFade = impFade;'));
    undo();
    expect(run(a.material as THREE.Material)).toEqual(before);
  });
});

describe('T-963 thinning by distance', () => {
  it('keeps the low ranks, drops the rest past their distance, and fades them out just before', () => {
    const pos: number[] = [];
    for (let i = 0; i < 400; i++) pos.push(0, 0, 20 + i * 0.5);
    const lvl = { object: new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1).translate(0, 2, 0), new THREE.MeshStandardMaterial()), until: Infinity };
    const f = createForest(new THREE.Scene(), { getContext: () => ({}), shadowMap: { enabled: false } } as never, [{ levels: [lvl] }], [{ count: 400, positions: pos }], { auto: false, cellSize: 20, thin: { from: 60, to: 180, keep: 0.4 } })!;
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    cam.lookAt(0, 0, 10); cam.updateMatrixWorld();
    f.update(cam);
    const m = f.meshes[0][0][0], fade = m.geometry.getAttribute('fwFade').array as Float32Array;
    let partly = 0;
    for (let i = 0; i < m.count; i++) {
      const z = m.instanceMatrix.array[i * 16 + 14];
      if (z < 60) expect(fade[i]).toBe(0);
      if (fade[i] > 0) partly++;
    }
    // (all 80 nearer than 60 m; past 180 m about 0.4 of the rest)
    expect(m.count).toBeGreaterThan(80 + 0.4 * 320 * 0.7);
    expect(m.count).toBeLessThan(400 * 0.85);
    expect(partly).toBeGreaterThan(0);
    expect(hashRank(0, 1)).toBe(hashRank(0, 1));
  });
});
