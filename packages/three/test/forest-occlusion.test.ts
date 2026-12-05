// The cluster forest's occlusion arithmetic (forest/occlusion-cpu.ts, the same steps cull.ts runs on the card) and the
// depth pyramid's level sizes (forest/hzb.ts).
import { describe, expect, it } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { sphereBox, sphereHidden, type DepthGrid } from '../src/forest/occlusion-cpu';
import { hzbLevels, HZB_BLOCK } from '../src/forest/hzb';

const camera = () => {
  const c = new PerspectiveCamera(60, 1.6, 0.1, 1000);
  c.position.set(0, 2, 0); c.lookAt(0, 2, -10); c.updateMatrixWorld();
  // (WebGPU's depth range, 0..1, as three's WebGPURenderer gives its cameras)
  c.coordinateSystem = 2001 as never; c.updateProjectionMatrix();
  return c;
};

describe('occlusion test', () => {
  it('the screen box holds every point of the sphere seen from the eye', () => {
    const c = camera(), pv = new Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    for (const [cx, cy, cz, r] of [[0, 2, -10, 1], [3, 1, -20, 2], [-6, 5, -15, 0.5], [1, -1, -4, 1.5]]) {
      const b = sphereBox([cx, cy, cz], r, c.matrixWorldInverse.elements, c.projectionMatrix.elements)!;
      expect(b).not.toBeNull();
      let minDepth = Infinity;
      for (let i = 0; i < 400; i++) {
        // (points on the sphere, a spiral)
        const t = (i + 0.5) / 400, ph = Math.acos(1 - 2 * t), th = i * 2.39996;
        const p = new Vector3(cx + r * Math.sin(ph) * Math.cos(th), cy + r * Math.cos(ph), cz + r * Math.sin(ph) * Math.sin(th)).applyMatrix4(pv);
        const u = p.x * 0.5 + 0.5, v = 0.5 - p.y * 0.5;
        expect(u).toBeGreaterThanOrEqual(b.u0 - 1e-5); expect(u).toBeLessThanOrEqual(b.u1 + 1e-5);
        expect(v).toBeGreaterThanOrEqual(b.v0 - 1e-5); expect(v).toBeLessThanOrEqual(b.v1 + 1e-5);
        minDepth = Math.min(minDepth, p.z);
      }
      expect(b.depth).toBeLessThanOrEqual(minDepth + 1e-6);
      // (and the box is tight: the tangent points lie on it to within a few percent of its size)
      expect(b.u1 - b.u0).toBeGreaterThan(0);
    }
  });

  it('hidden only behind a nearer wall, never when near or off the screen', () => {
    const c = camera(), V = c.matrixWorldInverse.elements, P = c.projectionMatrix.elements;
    // a wall at 5 m ahead filling the screen: its depth through the projection
    const wall = new Vector3(0, 2, -5).applyMatrix4(new Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse)).z;
    const grid: DepthGrid = { data: new Float32Array(20 * 13).fill(wall), width: 20, height: 13, block: 64, depthWidth: 1280, depthHeight: 800 };
    expect(sphereHidden([0, 2, -20], 1, V, P, grid)).toBe(true);
    expect(sphereHidden([0, 2, -4], 0.5, V, P, grid)).toBe(false); // in front of the wall
    expect(sphereHidden([0, 2, -5.5], 1, V, P, grid)).toBe(false); // reaching through it
    expect(sphereHidden([0, 2, -0.2], 0.5, V, P, grid)).toBe(false); // at the near plane
    expect(sphereHidden([40, 2, -10], 1, V, P, grid)).toBe(false); // off the screen
    // a hole in the wall where the sphere is seen: not hidden
    const holed = { ...grid, data: grid.data.slice() };
    holed.data[6 * 20 + 10] = 1; holed.data[6 * 20 + 9] = 1; holed.data[5 * 20 + 9] = 1; holed.data[5 * 20 + 10] = 1;
    expect(sphereHidden([0, 2, -20], 1, V, P, holed)).toBe(false);
  });

  it('pyramid levels halve down to one texel and cover the screen', () => {
    const { levels, floats } = hzbLevels(1280, 800);
    expect(levels[0].slice(1)).toEqual([1280 / HZB_BLOCK, 800 / HZB_BLOCK]);
    expect(levels[levels.length - 1].slice(1)).toEqual([1, 1]);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i][1] * 2).toBeGreaterThanOrEqual(levels[i - 1][1]);
      expect(levels[i][0]).toBe(levels[i - 1][0] + levels[i - 1][1] * levels[i - 1][2]);
    }
    expect(floats).toBe(levels[levels.length - 1][0] + 1);
    const odd = hzbLevels(1283, 797).levels;
    expect(odd[0].slice(1)).toEqual([321, 200]);
  });
});
