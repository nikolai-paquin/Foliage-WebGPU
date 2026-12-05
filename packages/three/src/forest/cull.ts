// The cut and the culling on the graphics card: one compute pass that, for every instance of every species, picks the
// clusters to draw this frame and appends them to the species' visible list, whose length is the instance count of
// that species' indirect draw.
//
// The cut is the standard one for a cluster hierarchy with monotonic errors (Karis, Stone and Hill, "Nanite: A Deep
// Dive", SIGGRAPH 2021 Advances in Real-Time Rendering course): a cluster is drawn when its own error, projected to
// pixels from its lod sphere, is at most the threshold and its parent group's error, projected from the parent's lod
// sphere, is above it (see the header of packages/core/src/cluster.ts). Culling and compaction follow the pattern in
// Wihlidal, "Optimizing the Graphics Pipeline with Compute", GDC 2016: test each item in a compute thread, and let
// each survivor take a slot in a list with an atomic add on a counter that is itself the indirect draw's argument.
//
// Work layout: 64 threads an instance (thread id / 64 is the instance, id % 64 its lane). Each thread first does the
// instance's own tests (whole plant out of the frustum, past the far distance: then all 64 stop at once), then bounds
// the levels the instance can draw at its distance from the level table (pack.ts levelTable: a conservative bound,
// so no cluster of the cut is skipped) and walks only those rows, 64 at a time. A tree far off tests its few hundred
// root clusters; a near one most of its thousands.
//
// Per cluster, after the cut: the bounds sphere against the six frustum planes, and for bark the normal cone (the
// cluster is skipped when every triangle in it faces away from the eye; leaves are two-sided and never are).
//
// Occlusion (camera pass only): the instance's sphere, then each surviving cluster's, is tested against the depth
// pyramid of the LAST frame (hzb.ts; Greene, Kass and Miller, "Hierarchical Z-Buffer Visibility", SIGGRAPH 1993), the
// sphere taken into last frame's view (so the camera's own motion is allowed for), its screen box found exactly
// (the tangent lines of the sphere seen from the eye, in x and y: the method of Mara and McGuire, "2D Polyhedral
// Bounds of a Clipped, Perspective-Projected 3D Sphere", JCGT 2013), the pyramid level whose texels cover the box in
// at most 2 × 2 read, and the sphere dropped when its nearest depth lies beyond the farthest depth in all four (the
// usual conservative test: Haar and Aaltonen, "GPU-Driven Rendering Pipelines", SIGGRAPH 2015). One frame late:
// where something is newly uncovered (a trunk passing in front of the eye no longer hides what is behind it), the
// clusters behind appear one frame after they should. A sphere not wholly on last frame's screen, or reaching the
// near plane, is never dropped. With `show`, dropped clusters are drawn anyway, flagged (the top bit of the
// instance word), so the material can colour them.
//
// Orthographic mode (the sun's shadow pass): the cut's projected error is error × texels a metre, with no distance,
// and the frustum is the light camera's; no normal cone and no occlusion.
//
// The visible list is a plain array: per species a region of `capacity` entries, two words an entry (instance,
// cluster row). The draw's argument buffer holds, per species, (vertex count, 1, 0, 0) with the vertex count
// counted up by 384 (128 triangles × 3) a cluster; the slot is the old count / 384. A later compute rasteriser can
// read the same list and counts (see the report): nothing here is specific to the vertex shader.
import { IndirectStorageBufferAttribute, StorageBufferAttribute, type ComputeNode } from 'three/webgpu';
import {
  Break, Continue, Fn, If, Loop, Return, atomicAdd, atomicLoad, atomicStore, ceil, clamp, cos, dot, exp2, float, floor, instanceIndex, int, length, log2, max, min,
  select, sin, sqrt, storage, uint, uniform, uniformArray, vec2, vec3, vec4,
} from 'three/tsl';
import { Matrix4, Vector2, Vector3, Vector4 } from 'three';
import { HZB_BLOCK, HZB_LEVELS, hzbLevels } from './hzb';
import { LEVEL_FLOATS, MAX_LEVELS, type LeafGroup, type PackedForest } from './pack';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any; // (TSL's node types are loose in three's typings)

/** Threads an instance in the culling pass. */
export const LANES = 64;
/** Vertices a cluster's draw slot (128 triangles). */
export const SLOT_VERTICES = 384;
/** The top bit of a visible entry's instance word: set when the cluster was found hidden and drawn only to show it. */
export const HIDDEN_BIT = 0x80000000;
/** Floats the depth pyramid's buffer holds (enough for a 3840 × 2400 screen). */
export const HZB_FLOATS = hzbLevels(3840, 2400).floats;

export interface CullOptions {
  /** The sun's shadow pass: orthographic cut and frustum (see the top). */
  ortho?: boolean;
  /** Test against the depth pyramid (camera pass). */
  occlusion?: boolean;
  /** The sun's pass leaves out trees wholly handed to the voxels (fade >= 1), because the voxels cast their own shadow. */
  skipVoxels?: boolean;
  /** Leaf records drawn as instances (T-1134): record clusters are not put in the visible list but each of their
   * records is appended to its leaf group's instance list (pack.ts leafGroups), `budget` entries for all groups
   * together, shared out by `setShares`. In the sun's pass (`kites`) every record goes to its species' kite group. */
  records?: { groups: LeafGroup[]; ofTemplate: number[]; budget: number; kites?: boolean };
}

/** The buffers the culling pass writes and the draw reads, and the pass itself. */
export interface CullPass {
  /** Per species: vertex count (384 × clusters), instance count 1, first vertex 0, first instance 0. */
  args: IndirectStorageBufferAttribute;
  /** Per species, `capacity` entries of (instance, cluster row). */
  visible: StorageBufferAttribute;
  /** Counters, read back for the page: clusters tested, clusters drawn, triangles drawn, instances drawn, instances
   * past the far distance or handed to the voxels, lists that overflowed, clusters hidden, instances hidden. */
  counters: StorageBufferAttribute;
  reset: ComputeNode;
  cull: ComputeNode;
  uniforms: {
    eye: { value: Vector3 }; projScale: { value: number }; threshold: { value: number }; far: { value: number };
    planes: Vector4[]; cone: { value: number }; frustum: { value: number }; instances: { value: number };
    /** Occlusion: on (1) or off, show (1: hidden clusters drawn flagged), last frame's view and projection, the
     * pyramid's levels (offset, width, height) and count, the depth size it was built from, a margin (metres) added to
     * every sphere for the wind's sway. */
    occl: { value: number }; show: { value: number }; prevView: { value: Matrix4 }; prevProj: { value: Matrix4 };
    hzbLevels: Vector4[]; hzbCount: { value: number }; depthSize: { value: Vector2 }; margin: { value: number };
  };
  /** The depth pyramid's buffer (hzb.ts fills it), when made with occlusion. */
  hzb: StorageBufferAttribute | null;
  capacity: number;
  /** The instanced leaf records (options.records): per group (instance word, record slot) entries in its region of
   * `list`; `args` per group 5 words (index count, instances, 0, 0, 0) for its indexed indirect draw; `wanted` per group
   * the records the cut asked for this frame (read back to share the budget out); `setShares(want)` lays the regions
   * out in proportion; `base` per group its region's first entry (the material reads it); `finish` runs after `cull`. */
  records: { list: StorageBufferAttribute; args: IndirectStorageBufferAttribute; wanted: StorageBufferAttribute; count: StorageBufferAttribute; finish: ComputeNode; base: { value: number }[]; setShares(want: number[]): void; budget: number } | null;
}

/** Instance data the pass reads: 8 floats an instance, x y z yaw, scale species 0 0. */
export function cullPass(forest: PackedForest, instances: StorageBufferAttribute, maxInstances: number, capacity: number, opt: CullOptions = {}): CullPass {
  const ortho = !!opt.ortho, occlusion = !!opt.occlusion && !ortho;
  const S = forest.species.length / 8;
  const nc = forest.info.length / 4;
  const clusters = storage(new StorageBufferAttribute(forest.clusters, 4), 'vec4', nc * 5).toReadOnly() as N;
  const info = storage(new StorageBufferAttribute(forest.info, 4), 'uvec4', nc).toReadOnly() as N;
  // (the level table and the species table are small: uniform arrays, which keeps the pass within WebGPU's default of
  // 8 storage buffers a stage)
  const vec4s = (f: Float32Array) => Array.from({ length: f.length / 4 }, (_, i) => new Vector4().fromArray(f, i * 4));
  const levels = uniformArray(vec4s(forest.levels), 'vec4') as N;
  const species = uniformArray(vec4s(forest.species), 'vec4') as N;
  const inst = storage(instances, 'vec4', maxInstances * 2).toReadOnly() as N;
  const args = new IndirectStorageBufferAttribute(new Uint32Array(S * 4), 1);
  const argsA = storage(args, 'uint', S * 4).toAtomic() as N;
  const visible = new StorageBufferAttribute(new Uint32Array(S * capacity * 2), 1);
  const vis = storage(visible, 'uint', S * capacity * 2) as N;
  const counters = new StorageBufferAttribute(new Uint32Array(8), 1);
  const hzbBuf = occlusion ? new StorageBufferAttribute(new Float32Array(HZB_FLOATS), 1) : null;
  const hzb = hzbBuf ? (storage(hzbBuf, 'float', HZB_FLOATS).toReadOnly() as N) : null;
  const cnt = storage(counters, 'uint', 8).toAtomic() as N;
  // (the leaf record lists, T-1134: per group a region of one list, its base and size uniforms, the count it wanted)
  const RO = opt.records ?? null, G = RO ? RO.groups.length : 0;
  const recList = RO ? new StorageBufferAttribute(new Uint32Array(Math.max(1, RO.budget) * 2), 1) : null;
  const recArgs = RO ? new IndirectStorageBufferAttribute(new Uint32Array(Math.max(1, G) * 5), 1) : null;
  const recWant = RO ? new StorageBufferAttribute(new Uint32Array(Math.max(1, G)), 1) : null;
  const recCount = RO ? new StorageBufferAttribute(new Uint32Array(Math.max(1, G)), 1) : null;
  const rl = recList ? (storage(recList, 'uint', RO!.budget * 2) as N) : null;
  const rw = recWant ? (storage(recWant, 'uint', Math.max(1, G)).toAtomic() as N) : null;
  // (per group: region base, region size, triangles a record in its draw; per global template: the group its records
  // go to here, and the triangles a record of that template has (to count its records from the cluster's triangles))
  const gRows = Array.from({ length: Math.max(1, G) }, (_, g) => new Vector4(0, 0, RO ? RO.groups[g].nT : 0, RO ? RO.groups[g].copies : 1));
  const gTab = uniformArray(gRows, 'vec4') as N;
  const tRows = RO ? RO.ofTemplate.map((g) => { const gr = RO.groups[g]; return new Vector4(RO.kites ? gr.kite : g, gr.nT, 0, 0); }) : [new Vector4()];
  const tTab = uniformArray(tRows.length ? tRows : [new Vector4()], 'vec4') as N;
  const setShares = (want: number[]) => {
    if (!RO) return;
    // (each group's region in proportion to what it wanted, with room to grow; a group that wanted none keeps a little)
    const w = want.map((x) => Math.max(x * 1.25, 1024)), sum = w.reduce((a, b) => a + b, 0);
    let at = 0;
    gRows.forEach((r, g) => { const n = Math.floor((RO.budget * w[g]) / sum); r.x = at; r.y = n; at += n; });
  };
  setShares(RO ? RO.groups.map(() => 1) : []);

  const u = {
    eye: uniform(new Vector3()), projScale: uniform(1), threshold: uniform(1), far: uniform(1e9),
    cone: uniform(1), frustum: uniform(1), instances: uniform(0, 'uint'),
    occl: uniform(0), show: uniform(0), prevView: uniform(new Matrix4()), prevProj: uniform(new Matrix4()), hzbCount: uniform(1),
    depthSize: uniform(new Vector2(1, 1)), margin: uniform(0.3),
  };
  const hzbRows = Array.from({ length: HZB_LEVELS }, () => new Vector4(0, 1, 1, 0));
  const hzbN = uniformArray(hzbRows, 'vec4') as N;

  /** Hidden behind last frame's depth (see the top)? A float var, 1 hidden. Emits its statements where called. */
  const hidden = (c: N, r0: N): N => {
    const out = float(0).toVar();
    if (!hzb) return out;
    If(u.occl.greaterThan(0.5), () => {
      const cv = (u.prevView as N).mul(vec4(c, 1)).xyz.toVar();
      const r = r0.add(u.margin), d = cv.z.negate().toVar();
      If(d.sub(r).greaterThan(0.2), () => {
        const P = u.prevProj as N;
        // (the two tangent directions from the eye to the circle, in the plane of the view axis and one screen axis:
        // the direction to the centre turned by ± asin(r / |centre|); their slopes, times the projection's scale)
        const bounds = (a: N, k: N): N => {
          const l2 = a.mul(a).add(d.mul(d)), il = float(1).div(sqrt(l2));
          const cs = sqrt(max(l2.sub(r.mul(r)), 0)).mul(il), sn = r.mul(il);
          const n1 = k.mul(a.mul(cs).sub(d.mul(sn))).div(a.mul(sn).add(d.mul(cs)));
          const n2 = k.mul(a.mul(cs).add(d.mul(sn))).div(a.mul(sn).negate().add(d.mul(cs)));
          return vec2(min(n1, n2), max(n1, n2));
        };
        const bx = bounds(cv.x, P.element(0).x).toVar(), by = bounds(cv.y, P.element(1).y).toVar();
        // (to last frame's screen, 0..1, y down as the depth's rows run)
        const u0 = bx.x.mul(0.5).add(0.5), u1 = bx.y.mul(0.5).add(0.5), v0 = by.y.mul(-0.5).add(0.5), v1 = by.x.mul(-0.5).add(0.5);
        If(u0.greaterThanEqual(0).and(v0.greaterThanEqual(0)).and(u1.lessThanEqual(1)).and(v1.lessThanEqual(1)), () => {
          const ds = u.depthSize as N;
          const W0 = hzbN.element(0).y, H0 = hzbN.element(0).z;
          const x0 = min(floor(u0.mul(ds.x).div(HZB_BLOCK)), W0.sub(1)), x1 = min(floor(u1.mul(ds.x).div(HZB_BLOCK)), W0.sub(1));
          const y0 = min(floor(v0.mul(ds.y).div(HZB_BLOCK)), H0.sub(1)), y1 = min(floor(v1.mul(ds.y).div(HZB_BLOCK)), H0.sub(1));
          // (the level where the box spans at most two texels each way)
          const span = max(x1.sub(x0), y1.sub(y0)).add(1);
          const l = clamp(ceil(log2(span)), 0, (u.hzbCount as N).sub(1)).toVar();
          const row = hzbN.element(int(l)).toVar(), f = exp2(l);
          const a0 = floor(x0.div(f)), a1 = floor(x1.div(f)), b0 = floor(y0.div(f)), b1 = floor(y1.div(f));
          const at = (x: N, y: N): N => hzb.element(uint(row.x.add(y.mul(row.y)).add(x)));
          const far = max(max(at(a0, b0), at(a1, b0)), max(at(a0, b1), at(a1, b1)));
          // (the sphere's nearest depth, as last frame's projection maps it)
          const clip = P.mul(vec4(0, 0, d.sub(r).negate(), 1));
          If(clip.z.div(clip.w).greaterThan(far), () => { out.assign(1); });
        });
      });
    });
    return out;
  };
  const planes = [0, 1, 2, 3, 4, 5].map(() => new Vector4());
  const planesN = uniformArray(planes, 'vec4') as N;

  // (clears the draw arguments to (0, 1, 0, 0) a species and the counters)
  const reset = Fn(() => {
    const i = instanceIndex as N;
    If(i.lessThan(uint(S * 4)), () => { atomicStore(argsA.element(i), select(i.mod(4).equal(1), uint(1), uint(0))); })
      .ElseIf(i.lessThan(uint(S * 4 + 8)), () => { atomicStore(cnt.element(i.sub(S * 4)), uint(0)); })
      .Else(() => { if (rw) atomicStore(rw.element(i.sub(S * 4 + 8)), uint(0)); });
  })().compute(S * 4 + 8 + G, [64]);

  /** Outside any of the six planes (inward normals, xyz·p + w ≥ 0 inside)? */
  const outside = (c: N, r: N): N => {
    const d = min(min(min(dot(planesN.element(0).xyz, c).add(planesN.element(0).w), dot(planesN.element(1).xyz, c).add(planesN.element(1).w)),
      min(dot(planesN.element(2).xyz, c).add(planesN.element(2).w), dot(planesN.element(3).xyz, c).add(planesN.element(3).w))),
    min(dot(planesN.element(4).xyz, c).add(planesN.element(4).w), dot(planesN.element(5).xyz, c).add(planesN.element(5).w)));
    return d.lessThan(r.negate()).and(u.frustum.greaterThan(0.5));
  };

  const cull = Fn(() => {
    const id = instanceIndex as N;
    const k = id.div(LANES).toVar(), lane = id.mod(LANES).toVar();
    If(k.greaterThanEqual(u.instances), () => { Return(); });
    const a = inst.element(k.mul(2)).toVar(), b = inst.element(k.mul(2).add(1)).toVar();
    const pos = a.xyz, yaw = a.w, sc = b.x, sp = uint(b.y).toVar();
    const cy = cos(yaw).toVar(), sy = sin(yaw).toVar();
    // (a point of the plant's own space into the world: turned by the yaw about y, scaled, moved)
    const toWorld = (p: N): N => vec3(p.x.mul(cy).add(p.z.mul(sy)), p.y, p.x.negate().mul(sy).add(p.z.mul(cy))).mul(sc).add(pos);
    const spA = species.element(sp.mul(2)).toVar(), spB = species.element(sp.mul(2).add(1)).toVar();
    const centre = toWorld(spB.xyz).toVar(), radius = spB.w.mul(sc);
    const dO = (ortho ? float(1) : length(u.eye.sub(pos))).toVar();
    // (the instance's own tests: out of the frustum, or past the far level's distance, where the far renderer takes it)
    If(outside(centre, radius), () => { Return(); });
    // (b.z: the instance's fade to the voxel level, set by the page each frame; 1 = wholly voxels)
    // (the sun's pass draws every tree in the light's box by clusters, unless the voxels cast for those wholly theirs)
    If(ortho ? (opt.skipVoxels ? b.z.greaterThanEqual(1) : float(0).greaterThan(1)) : b.z.greaterThanEqual(1).or(length(u.eye.sub(centre)).greaterThan(u.far)), () => {
      If(lane.equal(0), () => { atomicAdd(cnt.element(4), uint(1)); });
      Return();
    });
    // (the whole plant hidden behind last frame's depth: one test for all its clusters)
    const instHidden = hidden(centre, radius).toVar();
    If(instHidden.greaterThan(0.5).and(u.show.lessThan(0.5)), () => {
      If(lane.equal(0), () => { atomicAdd(cnt.element(7), uint(1)); });
      Return();
    });
    If(lane.equal(0), () => { atomicAdd(cnt.element(3), uint(1)); });
    // (the levels it can draw at this distance: see pack.ts levelTable; the rows between the finest and coarsest)
    const P = u.projScale, T = u.threshold;
    const first = int(-1).toVar(), last = int(-1).toVar();
    const nl = int(spA.z);
    Loop({ start: int(0), end: nl, type: 'int', condition: '<' }, ({ i }: N) => {
      const row = sp.mul(MAX_LEVELS).add(uint(i)).mul(LEVEL_FLOATS / 4);
      const L0 = levels.element(row), L1 = levels.element(row.add(1));
      const tooCoarse = L0.x.mul(sc).mul(P).div(dO.add(sc.mul(L0.z))).greaterThan(T);
      const near = ortho ? float(1) : dO.sub(sc.mul(L0.w));
      const tooFine = near.greaterThan(1e-6).and(L0.y.mul(sc).mul(P).div(max(near, 1e-6)).lessThanEqual(T));
      If(tooCoarse.not().and(tooFine.not()), () => {
        If(first.lessThan(0), () => { first.assign(int(L1.x)); });
        last.assign(int(L1.x.add(L1.y)));
      });
    });
    If(first.lessThan(0), () => { Return(); });
    const projected = (e: N, s: N): N => ortho ? e.mul(sc).mul(P) : e.mul(sc).mul(P).div(max(length(u.eye.sub(toWorld(s.xyz))).sub(s.w.mul(sc)), 1e-6));
    Loop({ start: first.add(int(lane)), end: last, type: 'int', condition: '<', update: LANES }, ({ i }: N) => {
      const r = uint(i).toVar(), f = r.mul(5);
      atomicAdd(cnt.element(0), uint(1));
      // (floats 8..11: error, parent error, lod sphere x, y)
      const c2 = clusters.element(f.add(2)).toVar(), e = c2, c3 = clusters.element(f.add(3)), c4 = clusters.element(f.add(4));
      // (lod sphere: floats 10..13 = c2.zw, c3.xy; parent lod sphere: 14..17 = c3.zw, c4.xy)
      const lodS = vec4(c2.z, c2.w, c3.x, c3.y), plodS = vec4(c3.z, c3.w, c4.x, c4.y);
      const fine = projected(e.x, lodS).lessThanEqual(T);
      const parentCoarse = e.y.greaterThanEqual(3e38).or(projected(e.y, plodS).greaterThan(T));
      If(fine.and(parentCoarse), () => {
        const bs = clusters.element(f).toVar(), cone = clusters.element(f.add(1)).toVar();
        const bc = toWorld(bs.xyz).toVar(), br = bs.w.mul(sc);
        If(outside(bc, br), () => { Continue(); });
        // (normal cone, bark only: back-facing when dot(C - eye, axis) >= cutoff |C - eye| + r)
        const axis = vec3(cone.x.mul(cy).add(cone.z.mul(sy)), cone.y, cone.x.negate().mul(sy).add(cone.z.mul(cy)));
        const toC = bc.sub(u.eye);
        If(cone.w.lessThan(1.5).and(u.cone.greaterThan(ortho ? 2 : 0.5)).and(dot(toC, axis).greaterThanEqual(cone.w.mul(length(toC)).add(br))), () => { Continue(); });
        const hid = max(hidden(bc, br), instHidden).toVar();
        If(hid.greaterThan(0.5), () => {
          atomicAdd(cnt.element(6), uint(1));
          If(u.show.lessThan(0.5), () => { Continue(); });
        });
        const tri = info.element(r).y;
        if (rl && rw) {
          // (a record cluster: each record appended to its group's list, (instance | level << 20 | hidden, record))
          const ci = info.element(r).toVar(), tw = ci.w.shiftRight(uint(8)).toVar();
          If(tw.greaterThan(uint(0)), () => {
            const tr = tTab.element(tw.sub(1)).toVar(), g = uint(tr.x).toVar(), gr = gTab.element(g).toVar();
            const n = ci.y.div(uint(tr.y)).toVar(), gb = uint(gr.x), cap = uint(gr.y);
            const at0 = (atomicAdd(rw.element(g), n) as N).toVar();
            const word = k.bitOr(ci.z.shiftLeft(uint(20))).bitOr(select(hid.greaterThan(0.5), uint(HIDDEN_BIT), uint(0))).toVar();
            Loop({ start: uint(0), end: n, type: 'uint', condition: '<' }, ({ i: j }: N) => {
              If(at0.add(j).greaterThanEqual(cap), () => { Break(); });
              const e = gb.add(at0).add(j).mul(2);
              rl.element(e).assign(word);
              rl.element(e.add(1)).assign(ci.x.add(j));
            });
            atomicAdd(cnt.element(1), uint(1));
            atomicAdd(cnt.element(2), n.mul(uint(gr.z)));
            Continue();
          });
        }
        const slot = (atomicAdd(argsA.element(sp.mul(4)), uint(SLOT_VERTICES)) as N).div(SLOT_VERTICES).toVar();
        If(slot.lessThan(uint(capacity)), () => {
          const at = sp.mul(capacity).add(slot).mul(2);
          vis.element(at).assign(k.bitOr(select(hid.greaterThan(0.5), uint(HIDDEN_BIT), uint(0))));
          vis.element(at.add(1)).assign(r);
          atomicAdd(cnt.element(1), uint(1));
          atomicAdd(cnt.element(2), tri);
        }).Else(() => { atomicAdd(cnt.element(5), uint(1)); });
      });
    });
  })().compute(maxInstances * LANES, [LANES]);

  // (after the cull: each group's draw arguments, its instance count capped at its region; what it lost is counted)
  const finish = RO ? (Fn(() => {
    const g = instanceIndex as N;
    If(g.greaterThanEqual(uint(G)), () => { Return(); });
    const gr = gTab.element(g), want = atomicLoad(rw!.element(g)) as N, cap = uint(gr.y);
    const A = storage(recArgs!, 'uint', G * 5) as N;
    // (merge-instancing, pack.ts MERGE_VERTICES: one draw instance is `copies` records; the records drawn kept apart)
    const R = uint(gr.w), n = (min as N)(want, cap).toVar();
    A.element(g.mul(5)).assign(uint(gr.z).mul(3).mul(R));
    A.element(g.mul(5).add(1)).assign(n.add(R).sub(1).div(R));
    (storage(recCount!, 'uint', Math.max(1, G)) as N).element(g).assign(n);
    A.element(g.mul(5).add(2)).assign(uint(0)); A.element(g.mul(5).add(3)).assign(uint(0)); A.element(g.mul(5).add(4)).assign(uint(0));
    If(want.greaterThan(cap), () => { atomicAdd(cnt.element(5), want.sub(cap)); });
  })().compute(Math.max(1, G), [64]) as N) : null;
  const recBase = gRows.map((r) => ({ get value() { return r.x; } }));

  return {
    records: RO ? { list: recList!, args: recArgs!, wanted: recWant!, count: recCount!, finish: finish!, base: recBase, setShares, budget: RO.budget } : null,
    args, visible, counters, reset: reset as N, cull: cull as N, capacity, hzb: hzbBuf,
    uniforms: {
      eye: u.eye as N, projScale: u.projScale as N, threshold: u.threshold as N, far: u.far as N, planes, cone: u.cone as N, frustum: u.frustum as N, instances: u.instances as N,
      occl: u.occl as N, show: u.show as N, prevView: u.prevView as N, prevProj: u.prevProj as N, hzbLevels: hzbRows, hzbCount: u.hzbCount as N, depthSize: u.depthSize as N, margin: u.margin as N,
    },
  };
}
