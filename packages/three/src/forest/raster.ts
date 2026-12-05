// A compute rasteriser for the cluster forest's small triangles (T-1126). WebGPU only.
//
// Why: when a triangle covers about one pixel, the hardware rasteriser spends most of its work on set-up and on the
// 2×2 pixel quads it shades for every triangle, however little of the quad the triangle covers. A rasteriser written as
// a compute shader, one thread a triangle, walking the few pixels of its bounding box and writing depth and a triangle
// id with an atomic operation, does far less for such triangles (Karis, Stone and Hill, "Nanite: A Deep Dive",
// SIGGRAPH 2021 Advances in Real-Time Rendering course; Laine and Karras, "High-Performance Software Rasterization on
// GPUs", HPG 2011; Kenzel, Kerbl, Schmalstieg and Steinberger, "A High-Performance Software Graphics Pipeline
// Architecture for the GPU", SIGGRAPH 2018). Coverage is tested with edge functions over the bounding box (Pineda,
// "A Parallel Algorithm for Polygon Rasterization", SIGGRAPH 1988). Whether it wins on this machine is measured, not
// assumed: see the report.
//
// The passes, each frame, after the forest's own culling pass (cull.ts) has written its visible list:
//   1. split: every visible (instance, cluster) goes to a small list (compute) or a hardware list (the existing
//      indirect draw, through speciesMaterial), by the pixels its longest triangle edge spans at the cluster's near
//      side. Clusters closer than `nearSafe` to the eye always go to the hardware (the compute path does not clip).
//   2. raster, depth: per small cluster a workgroup of 128 threads, a thread a triangle; per covered pixel
//      atomicMax(depth, bits of 1/w). 1/w is affine in screen space, so it interpolates exactly with the screen
//      barycentrics, and a larger 1/w is nearer: a "reverse depth" whose float bits compare as unsigned integers in the
//      same order (positive floats do), with float32's full 24-bit mantissa: a relative depth step of 6e-8, finer than
//      the hardware's depth buffer anywhere in the forest's range.
//   3. raster, id: the same shader again (the same pipeline, so bit-identical arithmetic); where a triangle's bits equal
//      the stored depth it writes its id with atomicMax (ties at shared edges go to the larger id, deterministically).
//      WGSL has no 64-bit atomics, so depth and id cannot share one atomic word without starving one of them (an id
//      needs about 25 bits for a frame's small clusters); two passes over the triangles are the price, chosen over 7
//      bits of depth.
//   4. decode: per pixel, the id gives the triangle; its three vertices are pulled and moved again (with the wind),
//      perspective-correct barycentrics found at the pixel and its right and lower neighbours (for the texture's
//      footprint and the normal map's frame), and a small G-buffer written: albedo, world normal, view depth. The
//      depth and id words are cleared here for the next frame.
//   5. resolve: one full-screen triangle with three's standard node material reads that G-buffer and lights it as the
//      forest's material does (sun with its shadow map, hemisphere), writes `depthNode` so it composites with
//      everything the hardware drew, and fog by the true depth. withOutput as every port material.
// A G-buffer pass rather than shading in the resolve directly keeps the triangle decode in one place: three builds a
// material's slots (colour, normal, shadow position, depth) separately, and the decode is heavy.
//
// Out of scope (see the report): shadows from the compute path (the shadow map is drawn from the full visible list by
// the hardware), MSAA on the compute pixels, alpha.
import { BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, Vector2, Vector3, type Camera, type Fog, type PerspectiveCamera, type Scene } from 'three';
import { IndirectStorageBufferAttribute, MeshStandardNodeMaterial, StorageBufferAttribute, type ComputeNode, type WebGPURenderer } from 'three/webgpu';
import * as TSL from 'three/tsl';
import { Color, Vector4 } from 'three';
import { withOutput } from '../gpu';
import { PACKED_WORDS, type PackedForest } from './pack';
import { SLOT_VERTICES, type CullPass } from './cull';
import { speciesMaterial, type ForestWind, type SpeciesLook } from './material';
import { EDGE_FLOATS, edgeTable } from './raster-edges';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
// (TSL's typings are too narrow for this file's mixed scalar and vector arithmetic: the functions are used untyped)
const {Fn, If, Loop, Return, abs, atomicAdd, atomicLoad, atomicMax, atomicStore, cameraProjectionMatrix, cameraProjectionMatrixInverse,
  cameraViewMatrix, cameraWorldMatrix, cos, cross, dot, float, floatBitsToUint, floor, fract, instanceIndex, int, inverseSqrt, length,
  localId, max, min, mix, normalize, positionGeometry, screenCoordinate, select, sin, smoothstep, sqrt, storage, texture, uint,
  uintBitsToFloat, uniform, uniformArray, vec2, vec3, vec4, workgroupId
} = TSL as N;

/** Workgroups the raster dispatch uses at most; a workgroup takes clusters this far apart. */
const MAX_GROUPS = 32768;
/** A triangle's bounding box above this many pixels is not rasterised by compute (counted; a hole). */
export const BOX_CAP = 64 * 64;
// counter words
const C_SMALL = 0, C_SMALL_TRIS = 1, C_HW = 2, C_HW_TRIS = 3, C_NEAR = 4, C_BIG = 5, C_BEHIND = 6, C_OVER = 7;
// (word 8 of the counters is the raster's phase, 0 depth, 1 id: kept there because a compute stage may bind only 8
// storage buffers on this adapter, and the raster needs all 8 for its data)
const C_PHASE = 8;

export interface RasterBuffers {
  vertices: StorageBufferAttribute; indices: StorageBufferAttribute; info: StorageBufferAttribute; instances: StorageBufferAttribute;
}

export interface ClusterRasterOptions {
  packed: PackedForest;
  buffers: RasterBuffers;
  /** The forest's culling pass (its visible list and draw arguments are read, never written). */
  pass: CullPass;
  looks: SpeciesLook[];
  wind: ForestWind;
  instances: number;
  /** Drawing-buffer size in pixels (the canvas; a resize needs a new raster). */
  width: number; height: number;
  /** Clusters whose longest edge spans at most this many pixels go to compute (default 4; Infinity: all but the near). */
  splitPx?: number;
  /** Clusters whose sphere comes nearer than this to the eye stay on the hardware (metres, default 1.5). */
  nearSafe?: number;
}

export interface ClusterRasterCounters {
  small: number; smallTriangles: number; hw: number; hwTriangles: number; near: number; big: number; behind: number; overflow: number;
}

export interface ClusterRaster {
  /** The meshes drawing the hardware share (one a species), and the full-screen resolve. Add both to the scene. */
  hwMeshes: Mesh[]; resolveMesh: Mesh;
  splitPx: number;
  /** Tint the compute-drawn pixels (for pictures of the split). */
  tint: { value: number };
  /** Runs split, raster and decode (call after the forest's culling pass, before rendering). */
  update(camera: PerspectiveCamera): void;
  /** The same as update, as three steps (split, raster, decode) for a bench to time one by one. */
  steps(camera: PerspectiveCamera): (() => void)[];
  readCounters(): Promise<ClusterRasterCounters>;
  dispose(): void;
}

export function createClusterRaster(renderer: WebGPURenderer, o: ClusterRasterOptions): ClusterRaster {
  const { packed, pass, looks, wind } = o;
  const S = looks.length, cap = pass.capacity, W = o.width, H = o.height, P = W * H;
  const nc = packed.info.length / 4, nv = packed.vertices.length / PACKED_WORDS;
  // ---- buffers ----
  const V = storage(o.buffers.vertices, 'uint', nv * PACKED_WORDS).toReadOnly() as N;
  const I = storage(o.buffers.indices, 'uint', packed.indices.length).toReadOnly() as N;
  const info = storage(o.buffers.info, 'uvec4', nc).toReadOnly() as N;
  const inst = storage(o.buffers.instances, 'vec4', o.instances * 2).toReadOnly() as N;
  const edges = storage(new StorageBufferAttribute(edgeTable(packed), 4), 'vec4', nc * (EDGE_FLOATS / 4)).toReadOnly() as N;
  const fVis = storage(pass.visible, 'uint', S * cap * 2).toReadOnly() as N;
  const fArgs = storage(pass.args, 'uint', S * 4).toReadOnly() as N;
  // the two lists in one buffer (again the 8-buffer limit): the hardware list first, as speciesMaterial reads a visible
  // list (per species `cap` entries of instance, cluster row), then the small list (entries of instance, cluster row)
  const smallCap = S * cap, SMALL0 = S * cap * 2;
  const lists = new StorageBufferAttribute(new Uint32Array(S * cap * 2 + smallCap * 2), 1);
  const listsW = storage(lists, 'uint', S * cap * 2 + smallCap * 2) as N;
  const listsR = storage(lists, 'uint', S * cap * 2 + smallCap * 2).toReadOnly() as N;
  const small = { element: (i: N) => listsW.element(i.add(SMALL0)) }, smallR = { element: (i: N) => listsR.element(i.add(SMALL0)) };
  const hwVisible = lists, hwV = listsW;
  const hwArgs = new IndirectStorageBufferAttribute(new Uint32Array(S * 4), 1);
  const hwA = storage(hwArgs, 'uint', S * 4).toAtomic() as N;
  const counters = new StorageBufferAttribute(new Uint32Array(12), 1);
  const cnt = storage(counters, 'uint', 12).toAtomic() as N;
  const dispatch = new IndirectStorageBufferAttribute(new Uint32Array([0, 1, 1, 0]), 1);
  const disp = storage(dispatch, 'uint', 4) as N;
  const depthAttr = new StorageBufferAttribute(new Uint32Array(P), 1), idAttr = new StorageBufferAttribute(new Uint32Array(P), 1);
  const depthA = storage(depthAttr, 'uint', P).toAtomic() as N, idA = storage(idAttr, 'uint', P).toAtomic() as N;
  const depthP = storage(depthAttr, 'uint', P) as N, idP = storage(idAttr, 'uint', P) as N;
  // G-buffer, 3 words a pixel: albedo (sqrt-encoded rgb8) and part in the top byte (0 empty, 1 bark, 2 leaf); world
  // normal 10-10-10; view z (float bits)
  const gAttr = new StorageBufferAttribute(new Uint32Array(P * 3), 1);
  const gW = storage(gAttr, 'uint', P * 3) as N, gR = storage(gAttr, 'uint', P * 3).toReadOnly() as N;

  // ---- uniforms ----
  const u = {
    vp: uniform(new Matrix4()), eye: uniform(new Vector3()), fwd: uniform(new Vector3(0, 0, -1)), projScale: uniform(1), splitPx: uniform(o.splitPx ?? 4),
    nearSafe: uniform(o.nearSafe ?? 1.5), size: uniform(new Vector2(W, H)), width: uniform(W, 'uint'),
  };
  const lookArr = uniformArray(looks.map((l) => new Vector4(l.height, l.sway, l.flutter, 0)), 'vec4') as N;

  // ---- vertex pulling and the wind: the same arithmetic as material.ts's vertex stage ----
  const asFloat = uintBitsToFloat as N;
  /** Sousa's smoothed triangle wave, as material.ts. */
  const smoothTri = (x: N): N => { const t = abs(fract(x.add(0.5)).mul(2).sub(1)); return t.mul(t).mul(t.mul(-2).add(3)).mul(2).sub(1); };
  /** The instance's values the three corners share. */
  const instanceOf = (k: N) => {
    const ia = inst.element(k.mul(2)).toVar(), ib = inst.element(k.mul(2).add(1)).toVar();
    const cy = cos(ia.w).toVar(), sy = sin(ia.w).toVar();
    const sp = uint(ib.y).toVar();
    const look = lookArr.element(sp).toVar();
    const phase = fract(dot(ia.xz, vec2(0.6180339, 0.4142136)).mul(7.31)).toVar();
    const dirW = wind.direction as N;
    const dirL = vec2(dirW.x.mul(cy).sub(dirW.y.mul(sy)), dirW.x.mul(sy).add(dirW.y.mul(cy))).toVar();
    return { ia, ib, cy, sy, sp, look, phase, dirL };
  };
  type Inst = ReturnType<typeof instanceOf>;
  const turn = (q: Inst, p: N): N => vec3(p.x.mul(q.cy).add(p.z.mul(q.sy)), p.y, p.x.negate().mul(q.sy).add(p.z.mul(q.cy)));
  /** A packed vertex moved by the wind and placed: world position, world normal (unbent, as material.ts), uv, occ, tint. */
  const pull = (q: Inst, vi: N) => {
    const w = vi.mul(PACKED_WORDS).toVar();
    const word = (j: number): N => V.element(w.add(j));
    const posL = vec3(asFloat(word(0)), asFloat(word(1)), asFloat(word(2))).toVar();
    const uv = vec2(asFloat(word(3)), asFloat(word(4))).toVar();
    const nw = word(5).toVar(), ww = word(6).toVar(), ow = word(7).toVar();
    const ten = (sh: number): N => float(nw.shiftRight(uint(sh)).bitAnd(uint(1023))).div(1023).mul(2).sub(1);
    const byte = (sh: number): N => float(ww.shiftRight(uint(sh)).bitAnd(uint(255))).div(255);
    const nL = normalize(vec3(ten(0), ten(10), ten(20))).toVar();
    const windA = vec4(byte(0), byte(8).mul(2), byte(16), byte(24).mul(2)).toVar();
    const occ = float(ow.bitAnd(uint(65535))).div(65535).toVar(), tint = float(ow.shiftRight(uint(16))).div(65535).toVar();
    const Hh = q.look.x, sway = q.look.y, flutter = q.look.z, t = wind.time as N, str = wind.strength as N;
    const p = posL.toVar();
    const bob = smoothTri(t.mul(0.9).add(windA.z).add(q.phase)).add(smoothTri(t.mul(2.3).add(windA.z.mul(1.7))).mul(0.4));
    p.addAssign(vec3(q.dirL.x, 0.3, q.dirL.y).mul(bob.mul(windA.y).mul(str).mul(0.05).mul(sway).mul(Hh.mul(0.1))));
    p.addAssign(nL.mul(smoothTri(t.mul(5.3).add(tint.mul(9)).add(windA.z.mul(3))).mul(windA.w).mul(str).mul(0.02).mul(flutter)));
    const amt = str.mul(sway).mul(0.045).mul(smoothTri(t.mul(0.22).add(q.phase)).mul(0.35).add(0.65));
    const bf = windA.x.mul(windA.x).mul(amt).mul(Hh);
    const len = length(p);
    const bent = normalize(vec3(p.x.add(q.dirL.x.mul(bf)), p.y, p.z.add(q.dirL.y.mul(bf)))).mul(len);
    const world = turn(q, bent.mul(q.ib.x)).add(q.ia.xyz).toVar();
    return { world, normal: turn(q, nL).toVar(), uv, occ, tint };
  };
  const cross2 = (a: N, b: N): N => a.x.mul(b.y).sub(a.y.mul(b.x));
  /** World point to (screen pixels, y down; 1/w; w). */
  const toScreen = (p: N) => {
    const c = (u.vp as N).mul(vec4(p, 1)).toVar();
    const iw = float(1).div(c.w).toVar();
    const s = vec2(c.x.mul(iw).mul(0.5).add(0.5).mul(u.size.x), float(0.5).sub(c.y.mul(iw).mul(0.5)).mul(u.size.y)).toVar();
    return { s, iw, w: c.w };
  };

  // ---- 1. split ----
  const reset = Fn(() => {
    const i = instanceIndex as N;
    If(i.lessThan(uint(S * 4)), () => { atomicStore(hwA.element(i), select(i.mod(4).equal(1), uint(1), uint(0))); })
      .Else(() => { atomicStore(cnt.element(i.sub(S * 4)), uint(0)); });
  })().compute(S * 4 + 8, [64]) as unknown as ComputeNode;

  const split = Fn(() => {
    const g = instanceIndex as N;
    If(g.greaterThanEqual(uint(S * cap)), () => { Return(); });
    const s = g.div(cap).toVar(), slot = g.mod(cap);
    const n = min(fArgs.element(s.mul(4)).div(SLOT_VERTICES), uint(cap));
    If(slot.greaterThanEqual(n), () => { Return(); });
    const k = fVis.element(g.mul(2)).toVar(), row = fVis.element(g.mul(2).add(1)).toVar();
    const q = instanceOf(k);
    const e0 = edges.element(row.mul(2)).toVar(), e1 = edges.element(row.mul(2).add(1)).toVar();
    const sc = q.ib.x;
    const centre = turn(q, e0.xyz).mul(sc).add(q.ia.xyz);
    const d = length(u.eye.sub(centre)).sub(e0.w.mul(sc)).toVar();
    const px = e1.x.mul(sc).mul(u.projScale).div(max(d, 1e-3));
    const tri = info.element(row).y;
    // (compute only for a sphere wholly in front of the eye's plane by nearSafe: a sphere that passed the frustum test
    // can still reach behind the eye at the screen's sides, and the compute path does not clip)
    const far = dot(centre.sub(u.eye), u.fwd).sub(e0.w.mul(sc)).greaterThan(u.nearSafe);
    If(far.and(px.lessThanEqual(u.splitPx)), () => {
      const j = (atomicAdd(cnt.element(C_SMALL), uint(1)) as N).toVar();
      If(j.lessThan(uint(smallCap)), () => {
        small.element(j.mul(2)).assign(k); small.element(j.mul(2).add(1)).assign(row);
        atomicAdd(cnt.element(C_SMALL_TRIS), tri);
      });
    }).Else(() => {
      If(far.not().and(u.splitPx.greaterThan(1e8)), () => { atomicAdd(cnt.element(C_NEAR), uint(1)); });
      const j = (atomicAdd(hwA.element(s.mul(4)), uint(SLOT_VERTICES)) as N).div(SLOT_VERTICES).toVar();
      If(j.lessThan(uint(cap)), () => {
        const at = s.mul(cap).add(j).mul(2);
        hwV.element(at).assign(k); hwV.element(at.add(1)).assign(row);
        atomicAdd(cnt.element(C_HW), uint(1)); atomicAdd(cnt.element(C_HW_TRIS), tri);
      }).Else(() => { atomicAdd(cnt.element(C_OVER), uint(1)); });
    });
  })().compute(S * cap, [64]) as unknown as ComputeNode;

  // (the raster's indirect dispatch: one workgroup a small cluster, at most MAX_GROUPS; and the phase set to depth)
  const finalise = Fn(() => {
    const n = min(atomicLoad(cnt.element(C_SMALL)), uint(smallCap));
    disp.element(0).assign(min(n, uint(MAX_GROUPS))); disp.element(1).assign(uint(1)); disp.element(2).assign(uint(1));
    atomicStore(cnt.element(C_PHASE), uint(0));
  })().compute(1, [1]) as unknown as ComputeNode;
  const flip = Fn(() => { atomicStore(cnt.element(C_PHASE), uint(1)); })().compute(1, [1]) as unknown as ComputeNode;

  // ---- 2, 3. raster ----
  const raster = Fn(() => {
    const t = (localId as N).x.toVar();
    const phase = atomicLoad(cnt.element(C_PHASE)).toVar();
    const n = min(atomicLoad(cnt.element(C_SMALL)), uint(smallCap)).toVar();
    Loop({ start: (workgroupId as N).x, end: n, type: 'uint', condition: '<', update: MAX_GROUPS, name: 'cl' }, ({ cl }: N) => {
      const k = smallR.element(cl.mul(2)).toVar(), row = smallR.element(cl.mul(2).add(1)).toVar();
      const ci = info.element(row).toVar();
      If(t.lessThan(ci.y), () => {
        const q = instanceOf(k);
        const f = ci.x.add(t.mul(3)).toVar();
        const a = toScreen(pull(q, I.element(f)).world), b = toScreen(pull(q, I.element(f.add(1))).world), c = toScreen(pull(q, I.element(f.add(2))).world);
        const ok = uint(1).toVar();
        If(min(min(a.w, b.w), c.w).lessThan(0.01), () => { ok.assign(0); If(phase.equal(0), () => { atomicAdd(cnt.element(C_BEHIND), uint(1)); }); });
        const area = cross2(b.s.sub(a.s), c.s.sub(a.s)).toVar();
        // (y down: a front face, counter-clockwise in NDC, has a negative area here; bark's back faces are skipped)
        If(area.equal(0).or(ci.w.equal(0).and(area.greaterThan(0))), () => { ok.assign(0); });
        const lo = min(min(a.s, b.s), c.s), hi = max(max(a.s, b.s), c.s);
        const x0 = max(int(floor(lo.x.sub(0.5).negate()).negate()), int(0)).toVar(), y0 = max(int(floor(lo.y.sub(0.5).negate()).negate()), int(0)).toVar();
        const x1 = min(int(floor(hi.x.sub(0.5))), int(W - 1)).toVar(), y1 = min(int(floor(hi.y.sub(0.5))), int(H - 1)).toVar();
        If(x1.sub(x0).add(1).mul(y1.sub(y0).add(1)).greaterThan(BOX_CAP), () => { ok.assign(0); If(phase.equal(0), () => { atomicAdd(cnt.element(C_BIG), uint(1)); }); });
        If(ok.equal(1), () => {
          const sg = select(area.greaterThan(0), float(1), float(-1)), inv = float(1).div(area).toVar();
          const id = cl.mul(128).add(t).add(1).toVar();
          Loop({ start: y0, end: y1, type: 'int', condition: '<=', name: 'py' }, ({ py }: N) => {
            Loop({ start: x0, end: x1, type: 'int', condition: '<=', name: 'px' }, ({ px }: N) => {
              const p = vec2(float(px).add(0.5), float(py).add(0.5));
              const w0 = cross2(c.s.sub(b.s), p.sub(b.s)), w1 = cross2(a.s.sub(c.s), p.sub(c.s)), w2 = cross2(b.s.sub(a.s), p.sub(a.s));
              If(w0.mul(sg).greaterThanEqual(0).and(w1.mul(sg).greaterThanEqual(0)).and(w2.mul(sg).greaterThanEqual(0)), () => {
                const z = w0.mul(a.iw).add(w1.mul(b.iw)).add(w2.mul(c.iw)).mul(inv);
                const bits = floatBitsToUint(z).toVar();
                const pix = uint(py).mul(u.width).add(uint(px)).toVar();
                If(phase.equal(0), () => { atomicMax(depthA.element(pix), bits); })
                  .Else(() => { If(atomicLoad(depthA.element(pix)).equal(bits), () => { atomicMax(idA.element(pix), id); }); });
              });
            });
          });
        });
      });
    });
  })().computeKernel([128]) as unknown as ComputeNode;

  // ---- 4. decode ----
  const barkCols = looks.map((l) => [new Color(l.bark), new Color(l.barkDeep)]);
  const decode = Fn(() => {
    const p = instanceIndex as N;
    If(p.greaterThanEqual(uint(P)), () => { Return(); });
    const id = idP.element(p).toVar();
    If(id.equal(0), () => { gW.element(p.mul(3)).assign(uint(0)); gW.element(p.mul(3).add(2)).assign(uint(0)); Return(); });
    idP.element(p).assign(uint(0)); depthP.element(p).assign(uint(0));
    const e = id.sub(1).div(128).toVar(), tri = id.sub(1).mod(128).toVar();
    const k = smallR.element(e.mul(2)).toVar(), row = smallR.element(e.mul(2).add(1)).toVar();
    const ci = info.element(row).toVar();
    const q = instanceOf(k);
    const f = ci.x.add(tri.mul(3)).toVar();
    const va = pull(q, I.element(f)), vb = pull(q, I.element(f.add(1))), vc = pull(q, I.element(f.add(2)));
    const a = toScreen(va.world), b = toScreen(vb.world), c = toScreen(vc.world);
    const area = cross2(b.s.sub(a.s), c.s.sub(a.s)).toVar();
    const face = select(area.lessThan(0), float(1), float(-1));
    /** Perspective-correct barycentrics at a screen point (Heckbert and Moreton, "Interpolation for Polygon Texture
     * Mapping and Shading", 1991): screen weights over w, renormalised. */
    const bary = (pt: N): N => {
      const l = vec3(cross2(c.s.sub(b.s), pt.sub(b.s)).mul(a.iw), cross2(a.s.sub(c.s), pt.sub(c.s)).mul(b.iw), cross2(b.s.sub(a.s), pt.sub(a.s)).mul(c.iw));
      return l.div(l.x.add(l.y).add(l.z));
    };
    const x = float(p.mod(u.width)).add(0.5), y = float(p.div(u.width)).add(0.5);
    const b0 = bary(vec2(x, y)).toVar(), bx = bary(vec2(x.add(1), y)).toVar(), by = bary(vec2(x, y.add(1))).toVar();
    const at3 = (l: N, A: N, B: N, C: N): N => A.mul(l.x).add(B.mul(l.y)).add(C.mul(l.z));
    const pos = at3(b0, va.world, vb.world, vc.world).toVar();
    const uv = at3(b0, va.uv, vb.uv, vc.uv).toVar();
    const dUx = at3(bx, va.uv, vb.uv, vc.uv).sub(uv).toVar(), dUy = at3(by, va.uv, vb.uv, vc.uv).sub(uv).toVar();
    const dPx = at3(bx, va.world, vb.world, vc.world).sub(pos), dPy = at3(by, va.world, vb.world, vc.world).sub(pos);
    const N0 = normalize(at3(b0, va.normal, vb.normal, vc.normal)).mul(face).toVar();
    const occ = at3(b0, va.occ, vb.occ, vc.occ), tint = at3(b0, va.tint, vb.tint, vc.tint);
    const leafy = ci.w.greaterThan(0);
    const albedo = vec3(0).toVar(), nmap = vec3(0.5, 0.5, 1).toVar();
    looks.forEach((l, s) => {
      If(q.sp.equal(uint(s)), () => {
        If(leafy, () => {
          if (l.atlas) {
            // (three's texture node cannot take gradients in a compute shader, so the mip level is chosen here from the
            // footprint, the larger of the two pixel steps in texels: the isotropic rule of the WebGPU specification)
            const img = l.atlas[0].image as { width: number; height: number };
            const tx = vec2(img.width, img.height), lod = (TSL as N).log2(max(max(length(dUx.mul(tx)), length(dUy.mul(tx))), 1e-6));
            albedo.assign((texture(l.atlas[0], uv) as N).level(lod).rgb.mul(tint.sub(0.5).mul(0.35).add(1)));
            nmap.assign((texture(l.atlas[1], uv) as N).level(lod).xyz);
          } else albedo.assign(vec3(0.2, 0.35, 0.1));
        }).Else(() => {
          const [A, B] = barkCols[s];
          const furrow = smoothstep(0.2, 0.9, sin(uv.x.mul(6.2831853 * 9).add(sin(uv.y.mul(2.1)).mul(1.4))).mul(0.5).add(0.5));
          albedo.assign(mix(vec3(B.r, B.g, B.b), vec3(A.r, A.g, A.b), furrow.mul(0.7).add(0.3)));
        });
      });
    });
    albedo.mulAssign(occ.mul(0.55).add(0.45));
    // the leaf's atlas normal through Schüler's derivative frame (as material.ts viewNormal), here with the exact
    // differences to the right and lower pixel in place of dFdx and dFdy, in world space
    const nOut = N0.toVar();
    If(leafy, () => {
      const dp2p = (cross as N)(dPy, N0), dp1p = (cross as N)(N0, dPx);
      const T = dp2p.mul(dUx.x).add(dp1p.mul(dUy.x)), B = dp2p.mul(dUx.y).add(dp1p.mul(dUy.y));
      const iv = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-20) as N);
      const m = nmap.mul(2).sub(1);
      const bentN = normalize(T.mul(iv).mul(m.x).add(B.mul(iv).mul(m.y)).add(N0.mul(max(m.z, 0.2))));
      nOut.assign(normalize(mix(N0, bentN, 0.7)));
    });
    const q8 = (v: N): N => uint(sqrt(min(max(v, 0), 1)).mul(255).add(0.5));
    const q10 = (v: N): N => uint(v.mul(0.5).add(0.5).mul(1023).add(0.5));
    gW.element(p.mul(3)).assign(q8(albedo.x).bitOr(q8(albedo.y).shiftLeft(uint(8))).bitOr(q8(albedo.z).shiftLeft(uint(16))).bitOr(select(leafy, uint(2), uint(1)).shiftLeft(uint(24))));
    gW.element(p.mul(3).add(1)).assign(q10(nOut.x).bitOr(q10(nOut.y).shiftLeft(uint(10))).bitOr(q10(nOut.z).shiftLeft(uint(20))));
    // (view z = -w, and 1/w interpolates in screen space)
    const lc = vec2(x, y), zinv = cross2(c.s.sub(b.s), lc.sub(b.s)).mul(a.iw).add(cross2(a.s.sub(c.s), lc.sub(c.s)).mul(b.iw)).add(cross2(b.s.sub(a.s), lc.sub(a.s)).mul(c.iw)).div(area);
    gW.element(p.mul(3).add(2)).assign(floatBitsToUint(float(-1).div(zinv)));
  })().compute(P, [64]) as unknown as ComputeNode;

  // ---- 5. resolve ----
  const tint = uniform(0);
  const fsGeo = new BufferGeometry();
  fsGeo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new MeshStandardNodeMaterial();
  m.name = 'cluster-raster-resolve';
  m.metalness = 0;
  m.fog = false;
  m.vertexNode = vec4(positionGeometry.xy, 0, 1);
  const pix = Fn(() => {
    const sc = floor(screenCoordinate as N);
    return uint(sc.y).mul(u.width).add(uint(sc.x));
  })().toVar('rsPix') as N;
  const g0 = gR.element(pix.mul(3)).toVar('rsG0') as N, g1 = gR.element(pix.mul(3).add(1)).toVar('rsG1') as N;
  const vz = asFloat(gR.element(pix.mul(3).add(2))).toVar('rsZ') as N;
  const ch = (sh: number): N => { const v = float(g0.shiftRight(uint(sh)).bitAnd(uint(255))).div(255); return v.mul(v); };
  const ten = (sh: number): N => float(g1.shiftRight(uint(sh)).bitAnd(uint(1023))).div(1023).mul(2).sub(1);
  const partR = g0.shiftRight(uint(24));
  m.maskNode = partR.greaterThan(0);
  m.colorNode = vec4(mix(vec3(ch(0), ch(8), ch(16)), vec3(1, 0, 1), tint), 1);
  m.roughnessNode = select(partR.equal(2), float(0.72), float(0.95));
  m.normalNode = normalize((cameraViewMatrix as N).mul(vec4(normalize(vec3(ten(0), ten(10), ten(20))), 0)).xyz);
  // the view position: the pixel's ray (through the inverse projection) taken to the stored view z
  const viewPos = Fn(() => {
    const sc = screenCoordinate as N;
    const ndc = vec4(sc.x.div(u.size.x).mul(2).sub(1), float(1).sub(sc.y.div(u.size.y).mul(2)), 0.5, 1);
    const r = (cameraProjectionMatrixInverse as N).mul(ndc);
    const d = r.xyz.div(r.w);
    return d.mul(vz.div(d.z));
  })().toVar('rsView') as N;
  m.receivedShadowPositionNode = (cameraWorldMatrix as N).mul(vec4(viewPos, 1)).xyz;
  const clip = (cameraProjectionMatrix as N).mul(vec4(viewPos, 1));
  m.depthNode = clip.z.div(clip.w);
  withOutput(m);
  // (fog by the true depth, after the output, as withOutput does it for the hardware-drawn rest)
  const fogNear = uniform(1e9), fogFar = uniform(1e9 + 1), fogCol = uniform(new Color());
  const base = m.outputNode as N;
  m.outputNode = vec4(mix(base.rgb, fogCol, smoothstep(fogNear, fogFar, vz.negate())), base.a);
  const resolveMesh = new Mesh(fsGeo, m);
  resolveMesh.frustumCulled = false; resolveMesh.renderOrder = 10; resolveMesh.name = 'cluster-raster-resolve';
  resolveMesh.receiveShadow = true; resolveMesh.castShadow = false;
  resolveMesh.onBeforeRender = (_r: unknown, scene: Scene) => {
    const fog = scene.fog as Fog | null;
    if (fog && (fog as Fog).isFog) { fogNear.value = fog.near; fogFar.value = fog.far; fogCol.value.copy(fog.color).convertLinearToSRGB(); }
    else { fogNear.value = 1e9; fogFar.value = 1e9 + 1; }
  };

  // ---- the hardware share: the forest's own material on the hardware list ----
  const hwBuffers = {
    vertices: o.buffers.vertices, indices: o.buffers.indices, info: o.buffers.info, instances: o.buffers.instances, visible: hwVisible,
    counts: { vertices: nv, indices: packed.indices.length, clusters: nc, instances: o.instances, visible: S * cap },
  };
  const hwMeshes = looks.map((look, s) => {
    const g = new BufferGeometry();
    g.setDrawRange(0, cap * SLOT_VERTICES);
    g.setIndirect(hwArgs as never, s * 16);
    const mesh = new Mesh(g, speciesMaterial(hwBuffers, s, cap, look, wind));
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true; mesh.name = `cluster-raster-hw-${s}`;
    return mesh;
  });

  const vp = new Matrix4(), size = new Vector2();
  const api: ClusterRaster = {
    hwMeshes, resolveMesh, splitPx: o.splitPx ?? 4, tint: tint as N,
    steps(camera: Camera & PerspectiveCamera) {
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      (u.vp.value as Matrix4).copy(vp);
      (u.eye.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(u.fwd.value as Vector3);
      renderer.getDrawingBufferSize(size);
      if (size.x !== W || size.y !== H) throw new Error(`the raster was made for ${W}×${H}, the canvas is ${size.x}×${size.y}`);
      u.projScale.value = H / (2 * Math.tan((camera.fov * Math.PI) / 360));
      u.splitPx.value = api.splitPx === Infinity ? 1e9 : api.splitPx;
      return [
        () => renderer.compute([reset, split, finalise]),
        () => { renderer.compute(raster, dispatch as never); renderer.compute(flip); renderer.compute(raster, dispatch as never); },
        () => renderer.compute(decode),
      ];
    },
    update(camera) { for (const step of api.steps(camera)) step(); },
    async readCounters() {
      const b = new Uint32Array(await renderer.getArrayBufferAsync(counters as never));
      return { small: b[C_SMALL], smallTriangles: b[C_SMALL_TRIS], hw: b[C_HW], hwTriangles: b[C_HW_TRIS], near: b[C_NEAR], big: b[C_BIG], behind: b[C_BEHIND], overflow: b[C_OVER] };
    },
    dispose() {
      for (const mesh of [...hwMeshes, resolveMesh]) { mesh.geometry.dispose(); (mesh.material as { dispose(): void }).dispose(); mesh.removeFromParent(); }
    },
  };
  return api;
}
