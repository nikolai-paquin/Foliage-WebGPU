// The indexed draw for the cluster forest (T-1128): after the culling pass (cull.ts) has listed a species' visible
// clusters, these compute passes write an index buffer for them, so each species is drawn by one indexed indirect draw
// instead of the non-indexed one that pulled every corner separately.
//
// Why: the non-indexed draw ran the vertex shader once a CORNER (384 a cluster), with no reuse; the shader is heavy
// (five dependent storage reads, the unpacking, the wind). Measured at the world page's eye it was most of the frame.
// With an index buffer the hardware's post-transform vertex reuse shades a vertex shared by several triangles of a
// cluster once (a solid leaf's vertices are shared by about three triangles each). The method is the index-buffer
// compaction of Wihlidal, "Optimizing the Graphics Pipeline with Compute", GDC 2016: the culling decides per cluster,
// and a compute pass writes the survivors' triangles into an index buffer that one indirect draw then consumes.
//
// An index names a corner as (slot × MESH_STRIDE + local vertex): slot is the cluster's place in its species' visible
// list, local its vertex in the cluster's meshlet (pack.ts meshlets). The vertex shader takes both back apart
// (material.ts). Triangles past a cluster's count are written as three copies of its first local vertex (no area).
//
// Layout: one index buffer for all species, `budget` clusters × 384 indices. A small pass (one thread) lays the
// species end to end by their counts from the culling pass and writes each species' indexed indirect arguments
// (index count, 1, first index, 0, 0); species past the budget are cut short and the clusters dropped are counted.
// Then the expand pass: a fixed grid of GROUPS workgroups of 128 threads, a thread a triangle, each workgroup walking
// the global slots GROUPS apart (WebGPU caps a dispatch's workgroups at 65,535 a side; a frame draws more clusters).
import { IndirectStorageBufferAttribute, StorageBufferAttribute, type ComputeNode } from 'three/webgpu';
import { Fn, If, Loop, Return, atomicLoad, float, instanceIndex, int, min as tMin, select, storage, uint } from 'three/tsl';
import { MESH_STRIDE, MESH_WORDS, type PackedForest } from './pack';
import { SLOT_VERTICES } from './cull';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
// (three's typings for min are stricter than the node graph needs)
const min = tMin as N;

/** Workgroups of the expand pass. */
export const EXPAND_GROUPS = 4096;

export interface ExpandPass {
  /** The index buffer (Uint32), budget × 384. Give it to each species' geometry with setIndex. */
  index: StorageBufferAttribute;
  /** Per species 5 words: index count, instance count 1, first index, base vertex 0, first instance 0. */
  args: IndirectStorageBufferAttribute;
  /** Clusters the budget could not take this frame (word 0), read back for the page. */
  dropped: StorageBufferAttribute;
  /** Run after the culling pass, before the draw. */
  passes: ComputeNode[];
  budget: number;
}

/** `cullArgs`: the culling pass's per-species (vertex count = 384 × clusters, 1, 0, 0), as atomics; `visible` its list
 * (per species `capacity` entries of instance, cluster row). */
export function expandPass(packed: PackedForest, cullArgs: StorageBufferAttribute, visible: StorageBufferAttribute, capacity: number, budget: number, vertexBuffer: StorageBufferAttribute): ExpandPass {
  const S = packed.species.length / 8, nc = packed.info.length / 4;
  const index = new StorageBufferAttribute(new Uint32Array(budget * SLOT_VERTICES), 1);
  const args = new IndirectStorageBufferAttribute(new Uint32Array(S * 5), 1);
  const dropped = new StorageBufferAttribute(new Uint32Array(4), 1);
  // (the culling pass's arguments are atomic there; read here as atomics too, so the two bindings agree)
  const cA = storage(cullArgs, 'uint', S * 4).toAtomic() as N;
  const aW = storage(args, 'uint', S * 5) as N;
  const dW = storage(dropped, 'uint', 4) as N;
  const layout = Fn(() => {
    If((instanceIndex as N).greaterThan(0), () => { Return(); });
    const at: N = uint(0).toVar(), lost: N = uint(0).toVar(), want: N = uint(0).toVar();
    // (over budget, every species gives up the same share of its clusters, so no species vanishes whole: the old
    // first-come layout dropped the last species entirely, the spruces at the overview at a 1-pixel cut)
    const ns: N[] = [];
    for (let s = 0; s < S; s++) {
      ns.push(min((atomicLoad(cA.element(s * 4)) as N).div(SLOT_VERTICES), uint(capacity)).toVar());
      want.addAssign(ns[s]);
    }
    const share = select(want.greaterThan(uint(budget)), (float as N)(budget).div((float as N)(want)), (float as N)(1)).toVar();
    for (let s = 0; s < S; s++) {
      const n = ns[s];
      const room = select(at.lessThan(uint(budget)), uint(budget).sub(at), uint(0));
      const take = min(min(n, uint((float as N)(n).mul(share))), room).toVar();
      aW.element(s * 5).assign(take.mul(SLOT_VERTICES));
      aW.element(s * 5 + 1).assign(uint(1));
      aW.element(s * 5 + 2).assign(at.mul(SLOT_VERTICES));
      aW.element(s * 5 + 3).assign(uint(0));
      aW.element(s * 5 + 4).assign(uint(0));
      lost.addAssign(n.sub(take));
      at.assign(at.add(take));
    }
    dW.element(0).assign(lost);
    // (the slots taken in all: the expand pass's loop bound)
    dW.element(1).assign(at);
  })().compute(1, [1]) as N;

  const argsR = storage(args, 'uint', S * 5).toReadOnly() as N;
  const totalR = storage(dropped, 'uint', 4).toReadOnly() as N;
  const vis = storage(visible, 'uint', S * capacity * 2).toReadOnly() as N;
  const info = storage(new StorageBufferAttribute(packed.info, 4), 'uvec4', nc).toReadOnly() as N;
  const local = storage(new StorageBufferAttribute(packed.meshLocal, 1), 'uint', packed.meshLocal.length).toReadOnly() as N;
  const MB = storage(new StorageBufferAttribute(packed.meshBase, 1), 'uint', packed.meshBase.length).toReadOnly() as N;
  // (instanced leaves: the records' variants and the template tables, in the shared vertex array)
  const V = storage(vertexBuffer, 'uint', packed.vertices.length).toReadOnly() as N;
  const TT = packed.leafRegions.tplTable;
  const out = storage(index, 'uint', budget * SLOT_VERTICES) as N;
  const expand = Fn(() => {
    const id = instanceIndex as N;
    const wg = id.div(128).toVar(), t = id.mod(128).toVar();
    const total = totalR.element(1).toVar();
    Loop({ start: int(wg), end: int(total), type: 'int', condition: '<', update: EXPAND_GROUPS }, ({ i }: N) => {
      const g = uint(i).toVar();
      // (which species this global slot belongs to, and its slot in that species' list)
      const s = uint(0).toVar();
      for (let k = 1; k < S; k++) If(g.mul(SLOT_VERTICES).greaterThanEqual(argsR.element(k * 5 + 2)), () => { s.assign(uint(k)); });
      const slot = g.sub(argsR.element(s.mul(5).add(2)).div(SLOT_VERTICES)).toVar();
      const row = vis.element(s.mul(capacity).add(slot).mul(2).add(1)).toVar();
      const tris = info.element(row).y;
      const base = slot.mul(MESH_STRIDE).toVar(), o = g.mul(SLOT_VERTICES).add(t.mul(3)).toVar();
      const ci = info.element(row).toVar();
      const tpl = ci.w.shiftRight(uint(8)).toVar();
      If(t.lessThan(tris).and(tpl.greaterThan(uint(0))), () => {
        // (a record cluster: triangle t is record t / TT's template triangle t % TT; the record's variant picks the
        // template's index list; its local vertices are k × TV + the template's)
        const t0 = uint(TT).add(tpl.sub(1).mul(4)).toVar();
        const nT = V.element(t0.add(3)), nV = V.element(t0.add(1));
        const k = t.div(nT).toVar(), jt = t.mod(nT).toVar();
        const variant = V.element(ci.x.add(k).mul(8).add(1)).shiftRight(uint(30));
        const first = V.element(t0.add(variant.mul(4)).add(2)).toVar();
        for (let j = 0; j < 3; j++) out.element(o.add(j)).assign(base.add(k.mul(nV)).add(V.element(first.add(jt.mul(3)).add(j))));
      }).ElseIf(t.lessThan(tris), () => {
        const blk = MB.element(row.mul(2).add(1)).toVar();
        for (let j = 0; j < 3; j++) {
          const k = t.mul(3).add(j);
          const w = local.element(blk.mul(MESH_WORDS).add(k.div(2)));
          out.element(o.add(j)).assign(base.add(w.shiftRight(k.mod(2).mul(16)).bitAnd(uint(0xffff))));
        }
      }).Else(() => {
        for (let j = 0; j < 3; j++) out.element(o.add(j)).assign(base);
      });
    });
  })().compute(EXPAND_GROUPS * 128, [128]) as N;
  return { index, args, dropped, passes: [layout, expand], budget };
}
