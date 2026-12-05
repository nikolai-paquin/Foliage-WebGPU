// The depth pyramid for occlusion culling (a hierarchical z-buffer: Greene, Kass and Miller, "Hierarchical Z-Buffer
// Visibility", SIGGRAPH 1993), built on the graphics card from a frame's depth by compute passes, in one storage
// buffer of floats, every level one after another.
//
// Level 0 has one texel for each 4 × 4 block of depth pixels, holding the block's FARTHEST depth; each further level
// halves the size (rounded up), each texel the farthest of the 2 × 2 below it. A texel of level l therefore covers a
// block of 4·2^l pixels on a side and says: nothing in this block lies farther than this. A sphere whose nearest
// depth is beyond that for every texel its screen box touches is hidden (the test is in cull.ts).
//
// Depth here is three.js's WebGPU depth: 0 at the near plane, 1 at the far one (not reversed).
import { StorageBufferAttribute, type ComputeNode, type DepthTexture } from 'three/webgpu';
import { Fn, If, Return, instanceIndex, ivec2, max as tMax, min as tMin, storage, textureLoad, uint } from 'three/tsl';
import { Vector4 } from 'three';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
// (three's typings for min and max are stricter than the node graph needs)
const min = tMin as N, max = tMax as N;

/** Depth pixels a level-0 texel covers on a side. */
export const HZB_BLOCK = 4;
/** The most levels kept (level 0 of a 4K screen is 960 wide: 11 levels reach 1). */
export const HZB_LEVELS = 12;

export interface Hzb {
  /** The pyramid: every level's texels, row by row, level after level. */
  buffer: StorageBufferAttribute;
  /** Per level (offset in floats, width, height, 0); the unused rows repeat the last level. */
  levels: Vector4[];
  /** Levels in use. */
  count: number;
  /** The depth size it was built for. */
  width: number; height: number;
  /** The compute passes, level 0 first: run them in order after the frame's depth is drawn. */
  passes: ComputeNode[];
}

/** Level sizes for a depth of width × height pixels. */
export function hzbLevels(width: number, height: number): { levels: [number, number, number][]; floats: number } {
  const out: [number, number, number][] = [];
  let w = Math.ceil(width / HZB_BLOCK), h = Math.ceil(height / HZB_BLOCK), at = 0;
  for (;;) {
    out.push([at, w, h]);
    at += w * h;
    if ((w === 1 && h === 1) || out.length === HZB_LEVELS) break;
    w = Math.ceil(w / 2); h = Math.ceil(h / 2);
  }
  return { levels: out, floats: at };
}

/** The passes that fill a pyramid from `depth` (a depth texture of width × height), into `into` when given (a buffer
 * of at least hzbLevels(width, height).floats; the culling pass makes one large enough for any screen and reads it). */
export function createHzb(depth: DepthTexture, width: number, height: number, into?: StorageBufferAttribute): Hzb {
  const { levels, floats } = hzbLevels(width, height);
  const buffer = into ?? new StorageBufferAttribute(new Float32Array(Math.max(1, floats)), 1);
  if (buffer.array.length < floats) throw new Error(`the depth pyramid for ${width} × ${height} needs ${floats} floats`);
  const out = storage(buffer, 'float', buffer.array.length) as N;
  const passes: ComputeNode[] = [];
  // level 0: the farthest of each 4 × 4 block of depth pixels (pixels past the edge clamped onto it)
  {
    const [, w, h] = levels[0];
    passes.push(Fn(() => {
      const i = instanceIndex as N;
      If(i.greaterThanEqual(uint(w * h)), () => { Return(); });
      const x = i.mod(w), y = i.div(w);
      const m = (textureLoad(depth as N, ivec2(min(x.mul(HZB_BLOCK), width - 1), min(y.mul(HZB_BLOCK), height - 1))) as N).x.toVar();
      for (let dy = 0; dy < HZB_BLOCK; dy++) for (let dx = 0; dx < HZB_BLOCK; dx++) {
        if (dx === 0 && dy === 0) continue;
        const px = min(x.mul(HZB_BLOCK).add(dx), width - 1), py = min(y.mul(HZB_BLOCK).add(dy), height - 1);
        m.assign(max(m, (textureLoad(depth as N, ivec2(px, py)) as N).x));
      }
      out.element(i).assign(m);
    })().compute(w * h, [64]) as N);
  }
  // each further level: the farthest of the 2 × 2 texels below (the last row or column clamped when the level below
  // is odd, so every texel below is covered by one above)
  for (let l = 1; l < levels.length; l++) {
    const [o, w, h] = levels[l], [ob, wb, hb] = levels[l - 1];
    passes.push(Fn(() => {
      const i = instanceIndex as N;
      If(i.greaterThanEqual(uint(w * h)), () => { Return(); });
      const x = i.mod(w), y = i.div(w);
      const x0 = x.mul(2), y0 = y.mul(2), x1 = min(x0.add(1), wb - 1), y1 = min(y0.add(1), hb - 1);
      const at = (xx: N, yy: N): N => out.element(uint(ob).add(yy.mul(wb)).add(xx));
      out.element(uint(o).add(i)).assign(max(max(at(x0, y0), at(x1, y0)), max(at(x0, y1), at(x1, y1))));
    })().compute(w * h, [64]) as N);
  }
  const rows = Array.from({ length: HZB_LEVELS }, (_, l) => { const [o, w, h] = levels[Math.min(l, levels.length - 1)]; return new Vector4(o, w, h, 0); });
  return { buffer, levels: rows, count: levels.length, width, height, passes };
}
