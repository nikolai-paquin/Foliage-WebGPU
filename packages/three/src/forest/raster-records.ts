// A compute rasteriser for the cluster forest's leaf records (T-1140). WebGPU only.
//
// Since T-1134 the forest draws its leaves as records: 32 bytes a leaf (pack.ts), each drawn by the hardware as an
// instance of one of a few shared leaf shapes (a whole lobed leaf near; a kite of 4 corners and 2 triangles, or a
// needle of 3 corners and 1 triangle, further out), the culling pass (cull.ts) writing each leaf group's visible
// record list. Most of those leaves are 4-8 px long on screen. This file draws such records with a compute shader
// instead, one thread a record, by the visibility-buffer method of raster.ts (Karis, Stone and Hill, "Nanite: A Deep
// Dive", SIGGRAPH 2021 Advances in Real-Time Rendering course; Laine and Karras, "High-Performance Software
// Rasterization on GPUs", HPG 2011): depth as atomicMax of the bits of 1/w, then the id where the depth matches,
// coverage by edge functions at pixel centres (Pineda, "A Parallel Algorithm for Polygon Rasterization", SIGGRAPH 1988).
//
// What it does per frame, after the forest's own culling pass:
//   1. prep: the visible records of every group laid end to end (a prefix over the groups' counts), counters cleared.
//   2. split: every visible record is read once: a record whose leaf reaches more than `splitPx` pixels on screen, or
//      that comes nearer than `nearSafe` metres to the eye's plane (the compute path does not clip), stays with the
//      hardware; the rest go to the compute list. The split works IN PLACE on the forest's own lists: the records that
//      stay are written back into the front of their group's region (3.) and the group's count and draw arguments
//      lowered to them, so the forest's own leaf draws draw exactly the hardware share, with no extra mesh, material
//      or list for the hardware (and cull.ts, pack.ts and cluster-forest.ts unchanged). The records that stay are kept
//      meanwhile at the back of this file's own list.
//   3. finalize and copy: the groups' counts and indirect arguments written, the raster's indirect dispatch sized; the
//      hardware share copied back into the forest's lists.
//   4. raster, depth then id: a thread a record. A kite or needle (4 or 3 corners) is set up once (its corners placed
//      and moved by the wind once each) and its pixels walked once over the box of the whole shape, each pixel tested
//      against its one or two triangles, rather than as two separate triangles (each pulling its three corners and
//      walking its own box); a whole leaf (more corners) is walked triangle by triangle.
//   5. decode: per pixel, the id gives the record and the triangle; its corners are placed again, the
//      perspective-correct barycentrics found there and at the right and lower neighbours (for the texture footprint
//      and the normal's frame), and a small G-buffer written: the leaf colour as material.ts makes it (atlas, per-leaf
//      tint and variation, crown depth, underside on the back face), the bent normal, view depth, and the terms the
//      light needs (occlusion, the blade's thinness, the face seen, the species).
//   6. resolve: one full-screen triangle with three's standard node material and the forest's leaf light (material.ts
//      ForestLighting: wrapped diffuse, light through the leaf, the gloss cap, the crown's occlusion), sun shadow,
//      hemisphere, depth written so it composites with what the hardware drew, fog by the true depth.
// Bark and every other cluster stay on the hardware. The sun's shadow pass is the forest's own (hardware kites) in
// every mode; the compute path casts no shadow.
import { BufferGeometry, Color, Float32BufferAttribute, Matrix4, Mesh, Vector2, Vector3, Vector4, type Fog, type PerspectiveCamera, type Scene } from 'three';
import { IndirectStorageBufferAttribute, MeshStandardNodeMaterial, PhysicalLightingModel, StorageBufferAttribute, type ComputeNode, type WebGPURenderer } from 'three/webgpu';
import * as TSL from 'three/tsl';
import { withOutput } from '../gpu';
import { PACKED_WORDS, type PackedForest } from './pack';
import type { CullPass } from './cull';
import { forestSun, type ForestWind, type SpeciesLook } from './material';
import { maxEntries, recordGroups, triBits, type RecordGroupRow } from './raster-record-table';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
// (TSL's typings are too narrow for this file's mixed arithmetic: the functions are used untyped, as raster.ts does)
const { Fn, If, Loop, Return, abs, atomicAdd, atomicLoad, atomicMax, atomicStore, cameraProjectionMatrix, cameraProjectionMatrixInverse,
  cameraViewMatrix, cameraWorldMatrix, clamp, cos, cross, diffuseColor, dot, exp2, float, floatBitsToUint, floor, fract, instanceIndex, int, inverseSqrt,
  length, localId, log2, max, min, mix, normalView, normalize, numWorkgroups, positionGeometry, positionViewDirection, pow, roughness, screenCoordinate,
  select, sin, smoothstep, sqrt, storage, texture, uint, uintBitsToFloat, uniform, uniformArray, vec2, vec3, vec4, workgroupArray, workgroupBarrier, workgroupId,
} = TSL as N;

/** A record whose box on screen is above this many pixels is not rasterised by compute (counted: a hole). */
export const RECORD_BOX_CAP = 64 * 64;
/** Workgroups (of 64) the fixed-grid passes use; the raster's indirect dispatch at most. */
const GRID = 8192;
// counter words
const C_SW = 0, C_HW = 1, C_SW_TRIS = 2, C_HW_TRIS = 3, C_NEAR = 4, C_BIG = 5, C_BEHIND = 6, C_PHASE = 7, C_TOTAL = 8, C_GROUPS = 16;

export interface RecordRasterOptions {
  packed: PackedForest;
  /** The forest's camera culling pass, made with records (its lists are read and, in place, cut to the hardware share). */
  pass: CullPass;
  looks: SpeciesLook[];
  wind: ForestWind;
  /** The forest's instances as it holds them: 8 floats each (x, y, z, yaw, scale, species, fade, 0). The fade must stay
   * 0 (no voxels): this is a copy, made once. */
  instances: Float32Array;
  /** Drawing-buffer size in pixels. */
  width: number; height: number;
  /** Records whose leaf reaches more than this many pixels stay on the hardware (default 4; Infinity: all but the near). */
  splitPx?: number;
  /** Records nearer than this to the eye's plane stay on the hardware (metres, default 1.5). */
  nearSafe?: number;
}

export interface RecordRasterCounters {
  /** Records and triangles drawn by compute; by the hardware (the forest's own leaf draws, after the split). */
  compute: number; computeTriangles: number; hardware: number; hardwareTriangles: number;
  /** Of the hardware share: records kept there for being near the eye; compute records skipped as too big a box (a
   * hole) or reaching behind the eye. */
  near: number; big: number; behind: number;
  /** Records the culling pass listed (both shares). */
  total: number;
}

export interface RecordRaster {
  /** The full-screen resolve: add it to the scene. */
  resolveMesh: Mesh;
  splitPx: number; nearSafe: number;
  /** Tint the compute-drawn pixels (for pictures of the split). */
  tint: { value: number };
  /** Runs the split, raster and decode: call after the forest's update (its culling pass), before rendering. */
  update(camera: PerspectiveCamera): void;
  readCounters(): Promise<RecordRasterCounters>;
  /** A measuring aid: how many of the frame's steps run (5, all: split, copy back, raster depth, raster id, decode;
   * fewer leave the picture wrong, and below 2 the hardware lists are cut without being refilled). */
  stages: number;
  /** Bytes this raster allocates on the card. */
  bytes: number;
  rows: RecordGroupRow[];
  dispose(): void;
}

/** materials.ts transColour (the same rule as material.ts's copy): the colour light takes on through a leaf. Linear. */
function transColour(leaf: string): Color {
  const hsl = new Color(leaf).getHSL({ h: 0, s: 0, l: 0 });
  return new Color().setHSL(Math.max(0.24, hsl.h - 0.008), Math.min(1, hsl.s * 1.05 + 0.04), Math.min(0.3, hsl.l * 1.3 + 0.03));
}
/** materials.ts leafGloss (as material.ts): a leaf's roughness and its highlight's cap from foliage.gloss. */
const leafGloss = (gloss = 0.45) => {
  const w = Math.max(0, gloss - 0.45) ** 2;
  return [0.95 - 0.65 * gloss ** 1.5 + 0.3 * w, 0.02 + 0.4 * gloss * gloss + 0.9 * w];
};
const LUM = () => vec3(0.3, 0.6, 0.1);

/** material.ts leafColour, the same arithmetic, with the face seen given as a value (+1 front, -1 back) rather than
 * three's faceDirection, which a compute shader does not have. */
function leafColour(rgb: N, tint: N, x: N, occ: N, look: SpeciesLook, face: N): N {
  const v = look.variation ?? 0.35;
  let c: N = rgb.mul(mix(vec3(1), mix(vec3(0.85, 0.95, 1.08), vec3(1.15, 1.06, 0.72), tint), v));
  c = c.mul(fract(tint.mul(7.31)).sub(0.5).mul(0.6 * v).add(1)).mul(vec3(0.7, 0.82, 0.72));
  const Vv = fract(tint.mul(3.17)).sub(0.5);
  c = c.mul(vec3(1).add(Vv.mul(vec3(0.5, 0.4, 0.15))).add(fract(tint.mul(13.1)).sub(0.5).mul(vec3(0.12, 0, -0.12)))).mul(x.x.mul(0.25).add(0.82));
  c = c.mul(vec3(1).add(fract(x.y.mul(7.77)).sub(0.5).mul(0.7).mul(vec3(0.6, 0.5, 0.18))));
  const out = clamp(occ.sub(0.3).div(0.7), 0, 1), o = out.mul(mix(float(0.5), float(1), x.z.mul(0.5).add(0.5)));
  c = mix(vec3(dot(c, LUM())), c, o.mul(0.25).add(0.8)).mul(vec3(0.8, 0.83, 0.88).add(vec3(0.16, 0.13, 0.04).mul(pow(o, 2.5))));
  if (look.needles) return c;
  const U = look.underside ? new Color(look.underside) : null;
  const under = U
    ? mix(vec3(U.r, U.g, U.b).mul(dot(c, LUM())).div(Math.max(1e-3, 0.3 * U.r + 0.6 * U.g + 0.1 * U.b)), vec3(U.r, U.g, U.b), 0.5).mul(1.12)
    : mix(c, vec3(dot(c, LUM())), 0.3).mul(1.12);
  return mix(under, c, max(face, 0));
}

/** material.ts ForestLighting for leaves (leafy = 1, no bark cavity), its direct and indirect terms written again
 * because material.ts does not export the class: three's physical light, the highlight capped by the recipe's gloss,
 * the wrapped diffuse and the light through the leaf (after Habel, Kusternig and Wimmer, "Physically Based Real-Time
 * Translucency for Leaves", EGSR 2007, much simplified), and the crown's occlusion on the sky and direct light. */
class RecordLighting extends PhysicalLightingModel {
  trans: N; occ: N; gloss: N;
  constructor(t: { trans: N; occ: N; gloss: N }) { super(); this.trans = t.trans; this.occ = t.occ; this.gloss = t.gloss; }
  direct(input: N, builder: N) {
    const { lightDirection: L, lightColor: C, reflectedLight: R } = input;
    const spec0 = R.directSpecular.toVar();
    super.direct(input, builder);
    const got = R.directSpecular.sub(spec0);
    R.directSpecular.assign(spec0.add(min(got, C.mul(this.gloss).mul(max(0.2, (roughness as N).mul(-1.2).add(1.6))))));
    const Nn = normalView as N, V = positionViewDirection as N, mat = (diffuseColor as N).rgb;
    const ndl = dot(Nn, L);
    const wrapped = max(0, ndl.add(0.4).div(1.4)).sub(max(ndl, 0));
    const back = max(0, ndl.negate());
    const forward = pow(max(0, dot(V, L.negate())), 4);
    const through = min(back.mul(0.28).add(forward.mul(back.mul(0.35).add(0.08))), 0.32);
    const open = mix(float(0.2), float(1), this.occ);
    const lit = mix((forestSun as N).mul(open), C, 0.5);
    R.directDiffuse.addAssign(C.mul(max(wrapped, 0)).mul(mat.mul(1 / Math.PI)).mul(0.35).add(lit.mul(this.trans).mul(through)));
  }
  indirect(builder: N) {
    super.indirect(builder);
    const R = builder.context.reflectedLight, o = this.occ, o15 = pow(o, 1.5);
    const sky = mix(vec3(0.5, 0.55, 0.62), vec3(1), o15);
    R.indirectDiffuse.mulAssign(sky);
    if (R.indirectSpecular) R.indirectSpecular.mulAssign(sky);
    R.directDiffuse.mulAssign(mix(float(0.7), float(1), o));
    R.directSpecular.mulAssign(mix(float(0.25), float(1), o));
  }
}
class RecordResolveMaterial extends MeshStandardNodeMaterial {
  light: { trans: N; occ: N; gloss: N } | null = null;
  setupLightingModel() { return (this.light ? new RecordLighting(this.light) : super.setupLightingModel()) as never; }
}

export function createRecordRaster(renderer: WebGPURenderer, o: RecordRasterOptions): RecordRaster {
  const { packed, pass, looks, wind } = o;
  const RO = pass.records;
  if (!RO) throw new Error('the record raster needs a culling pass made with records');
  const rows = recordGroups(packed), G = rows.length;
  const TB = triBits(rows), TMASK = (1 << TB) - 1;
  const budget = RO.budget;
  if (budget > maxEntries(TB)) throw new Error(`a record list of ${budget} entries does not fit the id's ${32 - TB} bits`);
  const W = o.width, H = o.height, P = W * H, NI = o.instances.length / 8;
  const TT = packed.leafRegions.tplTable;

  // ---- buffers ----
  const vAttr = new StorageBufferAttribute(packed.vertices, 1), iAttr = new StorageBufferAttribute(o.instances, 4);
  const V = storage(vAttr, 'uint', packed.vertices.length).toReadOnly() as N;
  const inst = storage(iAttr, 'vec4', NI * 2).toReadOnly() as N;
  const FL_R = storage(RO.list, 'uint', budget * 2).toReadOnly() as N, FL_W = storage(RO.list, 'uint', budget * 2) as N;
  const FC = storage(RO.count, 'uint', Math.max(1, G)) as N;
  const FA = storage(RO.args, 'uint', Math.max(1, G) * 5) as N;
  // (this file's list: the compute records from the front, the hardware share from the back; entries are (instance
  // word with the group in bits 24..30, record slot); the instance word's bits 20..23 are its level, 31 hidden)
  const workAttr = new StorageBufferAttribute(new Uint32Array(budget * 2), 1);
  const work = storage(workAttr, 'uint', budget * 2) as N, workR = storage(workAttr, 'uint', budget * 2).toReadOnly() as N;
  const NC = C_GROUPS + 3 * G;
  const ctrAttr = new StorageBufferAttribute(new Uint32Array(NC), 1);
  const ctr = storage(ctrAttr, 'uint', NC).toAtomic() as N;
  const dispatch = new IndirectStorageBufferAttribute(new Uint32Array([0, 1, 1, 0]), 1);
  const disp = storage(dispatch, 'uint', 4) as N;
  const depthAttr = new StorageBufferAttribute(new Uint32Array(P), 1), idAttr = new StorageBufferAttribute(new Uint32Array(P), 1);
  const depthA = storage(depthAttr, 'uint', P).toAtomic() as N, idA = storage(idAttr, 'uint', P).toAtomic() as N;
  const depthP = storage(depthAttr, 'uint', P) as N, idP = storage(idAttr, 'uint', P) as N;
  // G-buffer, 4 words a pixel: albedo (sqrt-encoded rgb8) with flags in the top byte (bit 0 drawn, bit 1 front face,
  // bits 2..4 species); world normal 10-10-10; view z (float bits); occlusion (16 bits) and the blade's thinness (16).
  const gAttr = new StorageBufferAttribute(new Uint32Array(P * 4), 1);
  const gW = storage(gAttr, 'uint', P * 4) as N, gR = storage(gAttr, 'uint', P * 4).toReadOnly() as N;
  const bytes = packed.vertices.byteLength + o.instances.byteLength + budget * 16 + P * 4 * 6;

  // ---- uniforms ----
  const u = {
    vp: uniform(new Matrix4()), eye: uniform(new Vector3()), fwd: uniform(new Vector3(0, 0, -1)), projScale: uniform(1), splitPx: uniform(o.splitPx ?? 4),
    nearSafe: uniform(o.nearSafe ?? 1.5), size: uniform(new Vector2(W, H)), width: uniform(W, 'uint'),
  };
  // per group: (template, corners, triangles, copies), (species, reach across, reach along, region base: set each frame)
  const gRows = rows.flatMap((r) => [new Vector4(r.tpl, r.nV, r.nT, r.copies), new Vector4(r.species, r.maxX, Math.max(r.maxY, r.maxZ), 0)]);
  const gTab = uniformArray(gRows, 'vec4') as N;
  const boxArr = uniformArray(packed.speciesBox.flatMap((b) => [new Vector4(b[0], b[1], b[2], 0), new Vector4(b[3], b[4], b[5], 0)]), 'vec4') as N;
  const lookArr = uniformArray(looks.map((l) => new Vector4(l.height, l.sway, l.flutter, 0)), 'vec4') as N;

  // ---- a record placed, as material.ts places it (its record branch and its wind) ----
  const asFloat = uintBitsToFloat as N;
  const byteOf = (x: N, sh: number): N => float(x.shiftRight(uint(sh)).bitAnd(uint(255))).div(255);
  const half16 = (x: N, sh: number): N => float(x.shiftRight(uint(sh)).bitAnd(uint(65535)));
  const snorm = (x: N, sh: number): N => { const v = x.shiftRight(uint(sh)).bitAnd(uint(65535)); return float(select(v.greaterThan(uint(32767)), float(v).sub(65536), float(v))).div(32767).mul(2 / 4); };
  const oct = (q: N): N => {
    const f = vec2(byteOf(q, 0), byteOf(q, 8)).mul(2).sub(1).toVar();
    const z = float(1).sub(abs(f.x)).sub(abs(f.y)).toVar(), t = max(z.negate(), 0);
    return normalize(vec3(f.x.add(select(f.x.greaterThanEqual(0), t.negate(), t)), f.y.add(select(f.y.greaterThanEqual(0), t.negate(), t)), z));
  };
  /** Sousa's smoothed triangle wave (glsl/wind.ts fwSmoothTri). */
  const smoothTri = (x: N): N => { const t = abs(fract(x.add(0.5)).mul(2).sub(1)); return t.mul(t).mul(t.mul(-2).add(3)).mul(2).sub(1); };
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
  /** The record's own words, decoded (pack.ts packRecord). */
  const recordOf = (q: Inst, rec: N) => {
    const rw = rec.mul(PACKED_WORDS).toVar();
    const w = (j: number): N => V.element(rw.add(j));
    const w0 = w(0).toVar(), w1 = w(1).toVar(), w2 = w(2).toVar(), w3 = w(3).toVar(), w4 = w(4).toVar(), w5 = w(5).toVar(), w6 = w(6).toVar(), w7 = w(7).toVar();
    const b0 = boxArr.element(q.sp.mul(2)), b1 = boxArr.element(q.sp.mul(2).add(1));
    const anchor = vec3(half16(w0, 0), half16(w0, 16), half16(w1, 0)).div(65535).mul(b1.xyz).add(b0.xyz).toVar();
    const L = oct(w2).toVar(), Nf = oct(w2.shiftRight(uint(16))).toVar();
    const A = (cross as N)(L, Nf).toVar();
    const sAl = exp2(half16(w3, 0).div(2048).sub(20)).toVar(), sAc = exp2(half16(w3, 16).div(2048).sub(20)).toVar();
    const uv0 = vec2(half16(w5, 0), half16(w5, 16)).div(65535).toVar();
    const uA = vec2(snorm(w6, 0), snorm(w6, 16)).toVar(), uX = vec2(snorm(w7, 0), snorm(w7, 16)).toVar();
    const windA = vec4(byteOf(w4, 0), byteOf(w4, 8).mul(2), byteOf(w4, 16), byteOf(w4, 24).mul(2)).toVar();
    const occ = float(w1.shiftRight(uint(16)).bitAnd(uint(127))).div(127).toVar();
    const tint = float(w1.shiftRight(uint(23)).bitAnd(uint(127))).div(127).toVar();
    return { anchor, L, Nf, A, sAl, sAc, uv0, uA, uX, windA, occ, tint, variant: w1.shiftRight(uint(30)) };
  };
  type Rec = ReturnType<typeof recordOf>;
  /** Template vertex `slot` (global) of a record: its world place (moved by the wind, as material.ts), world normal
   * (unbent), uv and its normal's y in the plant's own frame (the leaf colour's "faces up" term). */
  const place = (q: Inst, f: Rec, slot: N) => {
    const o8 = slot.mul(PACKED_WORDS).toVar();
    const tf = (j: number): N => asFloat(V.element(o8.add(j)));
    const tp = vec3(tf(0), tf(1), tf(2)).toVar(), tn = vec3(tf(3), tf(4), tf(5));
    const posL = f.anchor.add(f.A.mul(tp.x.mul(f.sAc))).add(f.L.mul(tp.y.mul(f.sAl))).add(f.Nf.mul(tp.z.mul(f.sAl))).toVar();
    const nL = normalize(f.A.mul(tn.x).add(f.L.mul(tn.y)).add(f.Nf.mul(tn.z))).toVar();
    const uv = f.uv0.add(f.uA.mul(tp.y)).add(f.uX.mul(tp.x));
    const windA = f.windA, Hh = q.look.x, sway = q.look.y, flutter = q.look.z, t = wind.time as N, str = wind.strength as N;
    const p = posL.toVar();
    const bob = smoothTri(t.mul(0.9).add(windA.z).add(q.phase)).add(smoothTri(t.mul(2.3).add(windA.z.mul(1.7))).mul(0.4));
    p.addAssign(vec3(q.dirL.x, 0.3, q.dirL.y).mul(bob.mul(windA.y).mul(str).mul(0.05).mul(sway).mul(Hh.mul(0.1))));
    p.addAssign(nL.mul(smoothTri(t.mul(5.3).add(f.tint.mul(9)).add(windA.z.mul(3))).mul(windA.w).mul(str).mul(0.02).mul(flutter)));
    const amt = str.mul(sway).mul(0.045).mul(smoothTri(t.mul(0.22).add(q.phase)).mul(0.35).add(0.65));
    const bf = windA.x.mul(windA.x).mul(amt).mul(Hh);
    const len = length(p);
    const bent = normalize(vec3(p.x.add(q.dirL.x.mul(bf)), p.y, p.z.add(q.dirL.y.mul(bf)))).mul(len);
    return { world: turn(q, bent.mul(q.ib.x)).add(q.ia.xyz).toVar(), normal: turn(q, nL), uv, ny: nL.y };
  };
  const cross2 = (a: N, b: N): N => a.x.mul(b.y).sub(a.y.mul(b.x));
  /** World point to (screen pixels, y down; 1/w; w). */
  const toScreen = (p: N) => {
    const c = (u.vp as N).mul(vec4(p, 1)).toVar();
    const iw = float(1).div(c.w).toVar();
    const s = vec2(c.x.mul(iw).mul(0.5).add(0.5).mul(u.size.x), float(0.5).sub(c.y.mul(iw).mul(0.5)).mul(u.size.y)).toVar();
    return { s, iw, w: c.w };
  };
  type Scr = ReturnType<typeof toScreen>;
  /** The template table's row of the record's own variant: first vertex slot (global), first index word (global). */
  const templateOf = (g: N, f: Rec) => {
    const row = uint(TT).add(uint(gTab.element(g.mul(2)).x).add(f.variant).mul(4)).toVar();
    return { vs: V.element(row).toVar(), is: V.element(row.add(2)).toVar() };
  };

  // ---- 1. prep ----
  const prep = Fn(() => {
    If((instanceIndex as N).greaterThan(0), () => { Return(); });
    for (let i = 0; i < C_GROUPS; i++) atomicStore(ctr.element(i), uint(0));
    const at = uint(0).toVar();
    for (let g = 0; g < G; g++) {
      atomicStore(ctr.element(C_GROUPS + g), at);
      atomicStore(ctr.element(C_GROUPS + G + g), uint(0));
      atomicStore(ctr.element(C_GROUPS + 2 * G + g), uint(0));
      at.addAssign(FC.element(g));
    }
    atomicStore(ctr.element(C_TOTAL), min(at, uint(budget)));
  })().compute(1, [1]) as unknown as ComputeNode;

  // ---- 2. split ----
  // (the decision for one entry of the prefixed record lists: its group, the entry's place in the forest's list, and
  // whether it goes to compute)
  const decide = (si: N, pre: N[]) => {
    const g = uint(0).toVar();
    for (let k = 1; k < G; k++) If(si.greaterThanEqual(pre[k]), () => { g.assign(uint(k)); });
    const gpre = uint(0).toVar();
    for (let k = 0; k < G; k++) If(g.equal(uint(k)), () => { gpre.assign(pre[k]); });
    const ga = gTab.element(g.mul(2)).toVar(), gb = gTab.element(g.mul(2).add(1)).toVar();
    const e = uint(gb.w).add(si.sub(gpre)).toVar();
    const kw = FL_R.element(e.mul(2)).toVar(), rec = FL_R.element(e.mul(2).add(1)).toVar();
    const k = kw.bitAnd(uint(0xfffff));
    const ia = inst.element(k.mul(2)).toVar(), ib = inst.element(k.mul(2).add(1)).toVar();
    const cy = cos(ia.w), sy = sin(ia.w), sp = uint(ib.y).toVar();
    const rw = rec.mul(PACKED_WORDS).toVar();
    const w0 = V.element(rw).toVar(), w1 = V.element(rw.add(1)), w3 = V.element(rw.add(3)).toVar();
    const b0 = boxArr.element(sp.mul(2)), b1 = boxArr.element(sp.mul(2).add(1));
    const a = vec3(half16(w0, 0), half16(w0, 16), half16(w1, 0)).div(65535).mul(b1.xyz).add(b0.xyz).toVar();
    const anchor = vec3(a.x.mul(cy).add(a.z.mul(sy)), a.y, a.x.negate().mul(sy).add(a.z.mul(cy))).mul(ib.x).add(ia.xyz).toVar();
    const sAl = exp2(half16(w3, 0).div(2048).sub(20)), sAc = exp2(half16(w3, 16).div(2048).sub(20));
    const reach = ib.x.mul(max(sAl.mul(gb.z), sAc.mul(gb.y))).toVar();
    const px = reach.mul(u.projScale).div(max(length(anchor.sub(u.eye)).sub(reach), 1e-3));
    const front = dot(anchor.sub(u.eye), u.fwd).sub(reach).greaterThan(u.nearSafe).toVar();
    return { g, gpre, rank: si.sub(gpre), word: kw.bitOr(g.shiftLeft(uint(24))).toVar(), rec, nT: uint(ga.z), sw: front.and(px.lessThanEqual(u.splitPx)).toVar(), front };
  };
  // The hardware share must keep the culling pass's order (the records of a cluster one after another, the clusters as
  // the cut walked them): with the order scrambled by per-record atomics the hardware drew the same records far slower
  // (measured: see the report). So each workgroup takes 64 consecutive entries at a time and reserves room for them in
  // one block, its own entries ranked within the block by a scan in workgroup memory: the usual stream compaction
  // (Billeter, Olsson and Assarsson, "Efficient Stream Compaction on Wide SIMD Many-Core Architectures", HPG 2009),
  // with blocks reserved by atomics, so the order is kept within a block and, as workgroups start in order, nearly kept
  // between them. The hardware entries go to `back`, laid out like the prefixed lists (group g's from pre[g]), and the
  // copy pass puts them at the front of their group's region in the forest's list.
  const backAttr = new StorageBufferAttribute(new Uint32Array(budget * 2), 1);
  const back = storage(backAttr, 'uint', budget * 2) as N, backR = storage(backAttr, 'uint', budget * 2).toReadOnly() as N;
  const slotKind = workgroupArray('uint', 64) as N, slotRank = workgroupArray('uint', 64) as N, blockBase = workgroupArray('uint', G + 1) as N;
  const CHUNKS = Math.ceil(budget / 64), SPLIT_GRID = Math.min(65535, CHUNKS);
  const split = Fn(() => {
    const lid = (localId as N).x.toVar();
    const total = atomicLoad(ctr.element(C_TOTAL)).toVar();
    const pre = Array.from({ length: G }, (_, g) => atomicLoad(ctr.element(C_GROUPS + g)).toVar());
    // (the loop's bounds are constants and the workgroup's id, so the barriers inside stay in uniform control flow, as
    // WGSL requires; chunks past the lists' end do nothing but meet the barriers)
    Loop({ start: (workgroupId as N).x, end: uint(CHUNKS), type: 'uint', condition: '<', update: SPLIT_GRID, name: 'chunk' }, ({ chunk }: N) => {
      const si = chunk.mul(64).add(lid).toVar();
      // kind: 0 nothing, 1 compute, 2 hardware; group in the bits above
      const kind = uint(0).toVar(), word = uint(0).toVar(), rec = uint(0).toVar(), g = uint(0).toVar(), rank = uint(0).toVar(), gpre = uint(0).toVar();
      If(si.lessThan(total), () => {
        const d = decide(si, pre);
        g.assign(d.g); word.assign(d.word); rec.assign(d.rec); rank.assign(d.rank); gpre.assign(d.gpre);
        If(d.sw, () => { kind.assign(uint(1)); atomicAdd(ctr.element(C_SW_TRIS), d.nT); })
          .Else(() => { kind.assign(uint(2)); atomicAdd(ctr.element(C_HW_TRIS), d.nT); If(d.front.not(), () => { atomicAdd(ctr.element(C_NEAR), uint(1)); }); });
      });
      slotKind.element(lid).assign(kind.bitOr(g.shiftLeft(uint(2))));
      workgroupBarrier();
      If(lid.equal(0).and(chunk.mul(64).lessThan(total)), () => {
        // (the block's scan, by one thread: 64 entries)
        const nSw = uint(0).toVar(), nHw = Array.from({ length: G }, () => uint(0).toVar());
        Loop({ start: uint(0), end: uint(64), type: 'uint', condition: '<', name: 'j' }, ({ j }: N) => {
          const kj = slotKind.element(j).toVar(), gj = kj.shiftRight(uint(2));
          If(kj.bitAnd(uint(3)).equal(1), () => { slotRank.element(j).assign(nSw); nSw.addAssign(1); })
            .ElseIf(kj.bitAnd(uint(3)).equal(2), () => {
              for (let k = 0; k < G; k++) If(gj.equal(uint(k)), () => { slotRank.element(j).assign(nHw[k]); nHw[k].addAssign(1); });
            });
        });
        If(nSw.greaterThan(0), () => { blockBase.element(uint(0)).assign(atomicAdd(ctr.element(C_SW), nSw)); });
        for (let k = 0; k < G; k++) If(nHw[k].greaterThan(0), () => { blockBase.element(uint(k + 1)).assign(atomicAdd(ctr.element(C_GROUPS + G + k), nHw[k])); });
      });
      workgroupBarrier();
      If(kind.equal(1), () => {
        const j = blockBase.element(uint(0)).add(slotRank.element(lid)).toVar();
        work.element(j.mul(2)).assign(word); work.element(j.mul(2).add(1)).assign(rec);
      }).ElseIf(kind.equal(2), () => {
        const j = gpre.add(blockBase.element(g.add(1))).add(slotRank.element(lid)).toVar();
        back.element(j.mul(2)).assign(word.bitAnd(uint(0x80ffffff))); back.element(j.mul(2).add(1)).assign(rec);
      });
      workgroupBarrier();
    });
  })().compute(SPLIT_GRID * 64, [64]) as unknown as ComputeNode;

  // ---- 3. finalize (the groups' counts and draw arguments; the raster's dispatch) and copy back ----
  const finalize = Fn(() => {
    If((instanceIndex as N).greaterThan(0), () => { Return(); });
    const hw = uint(0).toVar();
    rows.forEach((r, g) => {
      const n = atomicLoad(ctr.element(C_GROUPS + G + g)).toVar();
      FC.element(g).assign(n);
      FA.element(g * 5 + 1).assign(n.add(r.copies - 1).div(r.copies));
      hw.addAssign(n);
    });
    atomicStore(ctr.element(C_HW), hw);
    const sw = atomicLoad(ctr.element(C_SW));
    disp.element(0).assign(min(sw.add(63).div(64), uint(GRID))); disp.element(1).assign(uint(1)); disp.element(2).assign(uint(1));
    atomicStore(ctr.element(C_PHASE), uint(0));
  })().compute(1, [1]) as unknown as ComputeNode;
  const copyBack = Fn(() => {
    const total = atomicLoad(ctr.element(C_TOTAL)).toVar();
    const pre = Array.from({ length: G }, (_, g) => atomicLoad(ctr.element(C_GROUPS + g)).toVar());
    const hwN = Array.from({ length: G }, (_, g) => atomicLoad(ctr.element(C_GROUPS + G + g)).toVar());
    Loop({ start: instanceIndex, end: total, type: 'uint', condition: '<', update: GRID * 64, name: 'ci' }, ({ ci }: N) => {
      const g = uint(0).toVar(), gpre = uint(0).toVar(), n = uint(0).toVar();
      for (let k = 0; k < G; k++) If(ci.greaterThanEqual(pre[k]), () => { g.assign(uint(k)); gpre.assign(pre[k]); n.assign(hwN[k]); });
      const r = ci.sub(gpre).toVar();
      If(r.lessThan(n), () => {
        const e = uint(gTab.element(g.mul(2).add(1)).w).add(r).toVar();
        FL_W.element(e.mul(2)).assign(backR.element(ci.mul(2)));
        FL_W.element(e.mul(2).add(1)).assign(backR.element(ci.mul(2).add(1)));
      });
    });
  })().compute(GRID * 64, [64]) as unknown as ComputeNode;
  const flip = Fn(() => { atomicStore(ctr.element(C_PHASE), uint(1)); })().compute(1, [1]) as unknown as ComputeNode;

  // ---- 4. raster ----
  const raster = Fn(() => {
    const phase = atomicLoad(ctr.element(C_PHASE)).toVar();
    const n = min(atomicLoad(ctr.element(C_SW)), uint(budget)).toVar();
    const gid = (workgroupId as N).x.mul(64).add((localId as N).x);
    const stride = (numWorkgroups as N).x.mul(64).toVar();
    /** One pixel's write: depth (phase 0) or id where the depth matches (phase 1). */
    const write = (px: N, py: N, z: N, id: N) => {
      const bits = floatBitsToUint(z).toVar();
      const pix = uint(py).mul(u.width).add(uint(px)).toVar();
      If(phase.equal(0), () => { atomicMax(depthA.element(pix), bits); })
        .Else(() => { If(atomicLoad(depthA.element(pix)).equal(bits), () => { atomicMax(idA.element(pix), id); }); });
    };
    /** The pixel-centre box of some screen points, clamped to the screen; and whether it is within the cap. */
    const boxOf = (pts: Scr[]) => {
      let lo: N = pts[0].s, hi: N = pts[0].s;
      for (const p of pts.slice(1)) { lo = min(lo, p.s); hi = max(hi, p.s); }
      const x0 = max(int(floor(lo.x.sub(0.5).negate()).negate()), int(0)).toVar(), y0 = max(int(floor(lo.y.sub(0.5).negate()).negate()), int(0)).toVar();
      const x1 = min(int(floor(hi.x.sub(0.5))), int(W - 1)).toVar(), y1 = min(int(floor(hi.y.sub(0.5))), int(H - 1)).toVar();
      // (a shape wholly off the screen has an empty box: no pixel, and not counted as too big)
      const sx = x1.sub(x0).add(1), sy = y1.sub(y0).add(1);
      const big = sx.greaterThan(0).and(sy.greaterThan(0)).and(sx.mul(sy).greaterThan(RECORD_BOX_CAP));
      return { x0, y0, x1, y1, big };
    };
    /** Edge functions of triangle abc at p (Pineda 1988); covered when all three have the area's sign (inclusive). */
    const edges = (a: Scr, b: Scr, c: Scr, p: N) => ({ w0: cross2(c.s.sub(b.s), p.sub(b.s)), w1: cross2(a.s.sub(c.s), p.sub(c.s)), w2: cross2(b.s.sub(a.s), p.sub(a.s)) });
    const inside = (e: { w0: N; w1: N; w2: N }, sg: N): N => e.w0.mul(sg).greaterThanEqual(0).and(e.w1.mul(sg).greaterThanEqual(0)).and(e.w2.mul(sg).greaterThanEqual(0));
    const depthAt = (e: { w0: N; w1: N; w2: N }, a: Scr, b: Scr, c: Scr, inv: N): N => e.w0.mul(a.iw).add(e.w1.mul(b.iw)).add(e.w2.mul(c.iw)).mul(inv);

    Loop({ start: gid, end: n, type: 'uint', condition: '<', update: stride, name: 'ri' }, ({ ri }: N) => {
      const word = workR.element(ri.mul(2)).toVar(), rec = workR.element(ri.mul(2).add(1)).toVar();
      const k = word.bitAnd(uint(0xfffff)), g = word.shiftRight(uint(24)).bitAnd(uint(127)).toVar();
      const ga = gTab.element(g.mul(2)).toVar();
      const nV = uint(ga.y).toVar(), nT = uint(ga.z).toVar();
      const q = instanceOf(k), f = recordOf(q, rec), T = templateOf(g, f);
      const id0 = ri.shiftLeft(uint(TB)).add(1).toVar();
      If(nV.lessThanEqual(uint(4)), () => {
        // a kite (corners 0..3, triangles {0,1,2} and {0,2,3}) or a needle (corners 0..2, one triangle): the corners
        // placed once, the shape's box walked once (pack.ts: the index lists only reorder within a triangle, so the
        // two vertex sets are the template's two triangles 0 and 1, which the id names)
        const c = [0, 1, 2, 3].map((j) => toScreen(place(q, f, T.vs.add(min(uint(j), nV.sub(1)))).world));
        If(min(min(c[0].w, c[1].w), min(c[2].w, c[3].w)).lessThan(0.01), () => { If(phase.equal(0), () => { atomicAdd(ctr.element(C_BEHIND), uint(1)); }); })
          .Else(() => {
            const bx = boxOf(c);
            If(bx.big, () => { If(phase.equal(0), () => { atomicAdd(ctr.element(C_BIG), uint(1)); }); }).Else(() => {
              const aA = cross2(c[1].s.sub(c[0].s), c[2].s.sub(c[0].s)).toVar(), aB = cross2(c[2].s.sub(c[0].s), c[3].s.sub(c[0].s)).toVar();
              const sgA = select(aA.greaterThan(0), float(1), float(-1)), sgB = select(aB.greaterThan(0), float(1), float(-1));
              const okA = aA.notEqual(0), okB = aB.notEqual(0).and(nV.equal(uint(4)));
              const invA = float(1).div(select(okA, aA, float(1))).toVar(), invB = float(1).div(select(okB, aB, float(1))).toVar();
              Loop({ start: bx.y0, end: bx.y1, type: 'int', condition: '<=', name: 'py' }, ({ py }: N) => {
                Loop({ start: bx.x0, end: bx.x1, type: 'int', condition: '<=', name: 'px' }, ({ px }: N) => {
                  const p = vec2(float(px).add(0.5), float(py).add(0.5)).toVar();
                  const eA = edges(c[0], c[1], c[2], p);
                  If(okA.and(inside(eA, sgA)), () => { write(px, py, depthAt(eA, c[0], c[1], c[2], invA), id0); }).Else(() => {
                    const eB = edges(c[0], c[2], c[3], p);
                    If(okB.and(inside(eB, sgB)), () => { write(px, py, depthAt(eB, c[0], c[2], c[3], invB), id0.add(1)); });
                  });
                });
              });
            });
          });
      }).Else(() => {
        // a whole leaf: triangle by triangle
        Loop({ start: uint(0), end: nT, type: 'uint', condition: '<', name: 'tt' }, ({ tt }: N) => {
          const at = T.is.add(tt.mul(3)).toVar();
          const a = toScreen(place(q, f, T.vs.add(V.element(at))).world), b = toScreen(place(q, f, T.vs.add(V.element(at.add(1)))).world), c = toScreen(place(q, f, T.vs.add(V.element(at.add(2)))).world);
          If(min(min(a.w, b.w), c.w).lessThan(0.01), () => { If(phase.equal(0), () => { atomicAdd(ctr.element(C_BEHIND), uint(1)); }); }).Else(() => {
            const area = cross2(b.s.sub(a.s), c.s.sub(a.s)).toVar();
            const bx = boxOf([a, b, c]);
            If(bx.big, () => { If(phase.equal(0), () => { atomicAdd(ctr.element(C_BIG), uint(1)); }); }).ElseIf(area.notEqual(0), () => {
              const sg = select(area.greaterThan(0), float(1), float(-1)), inv = float(1).div(area).toVar();
              Loop({ start: bx.y0, end: bx.y1, type: 'int', condition: '<=', name: 'qy' }, ({ qy }: N) => {
                Loop({ start: bx.x0, end: bx.x1, type: 'int', condition: '<=', name: 'qx' }, ({ qx }: N) => {
                  const e = edges(a, b, c, vec2(float(qx).add(0.5), float(qy).add(0.5)));
                  If(inside(e, sg), () => { write(qx, qy, depthAt(e, a, b, c, inv), id0.add(tt)); });
                });
              });
            });
          });
        });
      });
    });
  })().computeKernel([64]) as unknown as ComputeNode;

  // ---- 5. decode ----
  const looksC = looks.map((l) => ({ tc: transColour(l.leaf ?? '#4a6b2a'), gl: leafGloss(l.gloss) }));
  const decode = Fn(() => {
    const p = instanceIndex as N;
    If(p.greaterThanEqual(uint(P)), () => { Return(); });
    const id = idP.element(p).toVar();
    depthP.element(p).assign(uint(0));
    If(id.equal(0), () => { gW.element(p.mul(4)).assign(uint(0)); Return(); });
    idP.element(p).assign(uint(0));
    const e = id.sub(1).shiftRight(uint(TB)).toVar(), tri = id.sub(1).bitAnd(uint(TMASK)).toVar();
    const word = workR.element(e.mul(2)).toVar(), rec = workR.element(e.mul(2).add(1)).toVar();
    const k = word.bitAnd(uint(0xfffff)), g = word.shiftRight(uint(24)).bitAnd(uint(127)).toVar();
    const q = instanceOf(k), f = recordOf(q, rec), T = templateOf(g, f);
    const at = T.is.add(tri.mul(3)).toVar();
    const va = place(q, f, T.vs.add(V.element(at))), vb = place(q, f, T.vs.add(V.element(at.add(1)))), vc = place(q, f, T.vs.add(V.element(at.add(2))));
    const a = toScreen(va.world), b = toScreen(vb.world), c = toScreen(vc.world);
    const area = cross2(b.s.sub(a.s), c.s.sub(a.s)).toVar();
    // (y down: a front face, counter-clockwise in NDC, has a negative area here, as the hardware decides it)
    const face = select(area.lessThan(0), float(1), float(-1)).toVar();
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
    const occ = min(max(f.occ, 0), 1).toVar();
    const leafX = vec3(f.windA.y, f.windA.z.add(q.phase.mul(5.3)), at3(b0, va.ny, vb.ny, vc.ny)).toVar();
    const albedo = vec3(0).toVar(), nmap = vec4(0.5, 0.5, 1, 0.3).toVar();
    looks.forEach((l, s) => {
      If(q.sp.equal(uint(s)), () => {
        let rgb: N = vec3(0.2, 0.35, 0.1);
        if (l.atlas) {
          // (three's texture node takes no gradients in a compute shader: the mip level is chosen from the footprint,
          // the larger of the two pixel steps in texels, the isotropic rule of the WebGPU specification)
          const img = l.atlas[0].image as { width: number; height: number };
          const tx = vec2(img.width, img.height), lod = log2(max(max(length(dUx.mul(tx)), length(dUy.mul(tx))), 1e-6)).toVar();
          rgb = (texture(l.atlas[0], uv) as N).level(lod).rgb;
          nmap.assign((texture(l.atlas[1], uv) as N).level(lod));
        }
        albedo.assign(leafColour(rgb, f.tint, leafX, occ, l, face));
      });
    });
    // the atlas normal through Schüler's derivative frame (as material.ts viewNormal; Schüler, "Normal Mapping without
    // Precomputed Tangents", ShaderX5, 2006), here with the exact differences to the right and lower pixel in place of
    // dFdx and dFdy, in world space
    const dp2p = (cross as N)(dPy, N0), dp1p = (cross as N)(N0, dPx);
    const Tn = dp2p.mul(dUx.x).add(dp1p.mul(dUy.x)), Bn = dp2p.mul(dUx.y).add(dp1p.mul(dUy.y));
    const iv = inverseSqrt(max(max(dot(Tn, Tn), dot(Bn, Bn)), 1e-20) as N);
    const m = nmap.xyz.mul(2).sub(1);
    const bentN = normalize(Tn.mul(iv).mul(m.x).add(Bn.mul(iv).mul(m.y)).add(N0.mul(max(m.z, 0.2))));
    const nOut = normalize(mix(N0, bentN, 0.7));
    const thick = nmap.w, thin = thick.oneMinus().mul(thick.mul(-0.5).add(1));
    const q8 = (v: N): N => uint(sqrt(min(max(v, 0), 1)).mul(255).add(0.5));
    const q10 = (v: N): N => uint(v.mul(0.5).add(0.5).mul(1023).add(0.5));
    const q16 = (v: N): N => uint(min(max(v, 0), 1).mul(65535).add(0.5));
    const flags = uint(1).bitOr(select(face.greaterThan(0), uint(2), uint(0))).bitOr(q.sp.shiftLeft(uint(2)));
    gW.element(p.mul(4)).assign(q8(albedo.x).bitOr(q8(albedo.y).shiftLeft(uint(8))).bitOr(q8(albedo.z).shiftLeft(uint(16))).bitOr(flags.shiftLeft(uint(24))));
    gW.element(p.mul(4).add(1)).assign(q10(nOut.x).bitOr(q10(nOut.y).shiftLeft(uint(10))).bitOr(q10(nOut.z).shiftLeft(uint(20))));
    // (view z = -w, and 1/w interpolates in screen space)
    const lc = vec2(x, y), zinv = cross2(c.s.sub(b.s), lc.sub(b.s)).mul(a.iw).add(cross2(a.s.sub(c.s), lc.sub(c.s)).mul(b.iw)).add(cross2(b.s.sub(a.s), lc.sub(a.s)).mul(c.iw)).div(area);
    gW.element(p.mul(4).add(2)).assign(floatBitsToUint(float(-1).div(zinv)));
    gW.element(p.mul(4).add(3)).assign(q16(occ).bitOr(q16(thin).shiftLeft(uint(16))));
  })().compute(P, [64]) as unknown as ComputeNode;

  // ---- 6. resolve ----
  const tint = uniform(0);
  const fsGeo = new BufferGeometry();
  fsGeo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = new RecordResolveMaterial();
  m.name = 'record-raster-resolve';
  m.metalness = 0;
  m.fog = false;
  m.vertexNode = vec4(positionGeometry.xy, 0, 1);
  const pix = Fn(() => { const sc = floor(screenCoordinate as N); return uint(sc.y).mul(u.width).add(uint(sc.x)); })().toVar('rrPix') as N;
  const g0 = gR.element(pix.mul(4)).toVar('rrG0') as N, g1 = gR.element(pix.mul(4).add(1)).toVar('rrG1') as N, g3 = gR.element(pix.mul(4).add(3)).toVar('rrG3') as N;
  const vz = asFloat(gR.element(pix.mul(4).add(2))).toVar('rrZ') as N;
  const ch = (sh: number): N => { const v = float(g0.shiftRight(uint(sh)).bitAnd(uint(255))).div(255); return v.mul(v); };
  const ten = (sh: number): N => float(g1.shiftRight(uint(sh)).bitAnd(uint(1023))).div(1023).mul(2).sub(1);
  const flagsR = g0.shiftRight(uint(24)).toVar('rrFlags') as N;
  const front = flagsR.bitAnd(uint(2)).greaterThan(uint(0));
  const spR = flagsR.shiftRight(uint(2)).bitAnd(uint(7));
  const spec = uniformArray(looks.flatMap((l, s) => [new Vector4(looksC[s].tc.r, looksC[s].tc.g, looksC[s].tc.b, 1.25 - (l.thickness ?? 0.25)), new Vector4(looksC[s].gl[0], looksC[s].gl[1], 0, 0)]), 'vec4') as N;
  const sA = spec.element(spR.mul(2)).toVar('rrSA') as N, sB = spec.element(spR.mul(2).add(1)).toVar('rrSB') as N;
  const albedoR = vec3(ch(0), ch(8), ch(16)).toVar('rrAlb') as N;
  const occR = float(g3.bitAnd(uint(65535))).div(65535), thinR = float(g3.shiftRight(uint(16))).div(65535);
  m.maskNode = flagsR.bitAnd(uint(1)).greaterThan(uint(0));
  m.colorNode = vec4(mix(albedoR, vec3(1, 0, 1), tint), 1);
  m.roughnessNode = min(sB.x.add(select(front, float(0), float(0.3))), 1);
  m.normalNode = normalize((cameraViewMatrix as N).mul(vec4(normalize(vec3(ten(0), ten(10), ten(20))), 0)).xyz);
  m.light = { trans: mix(albedoR.mul(1.45), sA.xyz, 0.3).mul(sA.w).mul(thinR), occ: occR, gloss: sB.y };
  // the view position: the pixel's ray (through the inverse projection) taken to the stored view z
  const viewPos = Fn(() => {
    const sc = screenCoordinate as N;
    const ndc = vec4(sc.x.div(u.size.x).mul(2).sub(1), float(1).sub(sc.y.div(u.size.y).mul(2)), 0.5, 1);
    const r = (cameraProjectionMatrixInverse as N).mul(ndc);
    const d = r.xyz.div(r.w);
    return d.mul(vz.div(d.z));
  })().toVar('rrView') as N;
  m.receivedShadowPositionNode = (cameraWorldMatrix as N).mul(vec4(viewPos, 1)).xyz;
  const clip = (cameraProjectionMatrix as N).mul(vec4(viewPos, 1));
  m.depthNode = clip.z.div(clip.w);
  withOutput(m);
  // (fog by the true depth, after the output, as withOutput does it for what the hardware draws)
  const fogNear = uniform(1e9), fogFar = uniform(1e9 + 1), fogCol = uniform(new Color());
  const base = m.outputNode as N;
  m.outputNode = vec4(mix(base.rgb, fogCol, smoothstep(fogNear, fogFar, vz.negate())), base.a);
  const resolveMesh = new Mesh(fsGeo, m);
  resolveMesh.frustumCulled = false; resolveMesh.renderOrder = 10; resolveMesh.name = 'record-raster-resolve';
  resolveMesh.receiveShadow = true; resolveMesh.castShadow = false;
  resolveMesh.onBeforeRender = (_r: unknown, scene: Scene) => {
    const fog = scene.fog as Fog | null;
    if (fog && (fog as Fog).isFog) { fogNear.value = fog.near; fogFar.value = fog.far; fogCol.value.copy(fog.color).convertLinearToSRGB(); }
    else { fogNear.value = 1e9; fogFar.value = 1e9 + 1; }
  };

  const vp = new Matrix4(), size = new Vector2();
  const api: RecordRaster = {
    resolveMesh, splitPx: o.splitPx ?? 4, nearSafe: o.nearSafe ?? 1.5, tint: tint as N, bytes, rows, stages: 5,
    update(camera) {
      camera.updateMatrixWorld();
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      (u.vp.value as Matrix4).copy(vp);
      (u.eye.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
      camera.getWorldDirection(u.fwd.value as Vector3);
      renderer.getDrawingBufferSize(size);
      if (size.x !== W || size.y !== H) throw new Error(`the raster was made for ${W}×${H}, the canvas is ${size.x}×${size.y}`);
      u.projScale.value = H / (2 * Math.tan((camera.fov * Math.PI) / 360));
      u.splitPx.value = api.splitPx === Infinity ? 1e9 : api.splitPx;
      u.nearSafe.value = api.nearSafe;
      // (the groups' region bases, as the forest last shared its list out)
      rows.forEach((_, g) => { gRows[g * 2 + 1].w = RO.base[g].value; });
      const n = api.stages;
      renderer.compute(n >= 2 ? [prep, split, finalize, copyBack] : n >= 1 ? [prep, split, finalize] : [prep]);
      if (n >= 3) renderer.compute(raster, dispatch as never);
      if (n >= 4) { renderer.compute(flip); renderer.compute(raster, dispatch as never); }
      if (n >= 5) renderer.compute(decode);
    },
    async readCounters() {
      const b = new Uint32Array(await renderer.getArrayBufferAsync(ctrAttr as never));
      return { compute: b[C_SW], computeTriangles: b[C_SW_TRIS], hardware: b[C_HW], hardwareTriangles: b[C_HW_TRIS], near: b[C_NEAR], big: b[C_BIG], behind: b[C_BEHIND], total: b[C_TOTAL] };
    },
    dispose() { resolveMesh.geometry.dispose(); m.dispose(); resolveMesh.removeFromParent(); },
  };
  return api;
}
