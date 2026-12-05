// The wind as TSL (wind.ts and glsl/wind.ts): hook `wind`, and `windNodes`, which every other ported piece calls to
// bend its own vertices.
//
// A line-for-line translation of this project's GLSL in glsl/wind.ts (windPars, windVertex) and of the blades' wind in
// glsl/grass.ts (grassVertex): after Sousa, "Vegetation Procedural Animation and Shading in Crysis", GPU Gems 3,
// chapter 16, 2007 (main bend that keeps each point's distance from the root, detail bending on smoothed triangle
// waves). The CPU side (windState, updateWind, brushInto) is unchanged: it keeps setting the same plain `{ value }`
// objects, and every node below reads them by reference, so one update moves every material of a plant.
//
// Instanced meshes (a scene's InstancedMesh): three.js's node material applies the instance matrix BEFORE the
// material's positionNode, so `positionLocal` already stands in the scene's frame there. The wind is worked out in the
// plant's own frame, as the GLSL did (before the instance matrix), so on an instanced mesh `displace` starts from the
// geometry's own position (the `position` attribute; the `p` it is given is ignored) and applies the instance matrix
// itself at the end. On a plain mesh it works on `p`.
import { type MeshStandardMaterial, type Material, type Vector4 } from 'three';
import {
  Fn, If, Loop, Continue, abs, attribute, buffer, dot, exp, float, fract, instanceIndex, int, length, max, min,
  normalGeometry, normalize, positionGeometry, positionLocal, reference, referenceAttribute, sin, sqrt, step, uniformArray, vec2, vec3, vec4,
} from 'three/tsl';
import { MeshStandardNodeMaterial, NodeMaterial, type Node } from 'three/webgpu';
import type { gpuHooks, WindSettings, WindUniforms } from '../index';
import { withOutput } from './output';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any; // (TSL's node types are loose in three's typings; the nodes below are vec2/vec3/vec4/float as named)

export interface WindNodes {
  /** The layered wind (glsl/wind.ts, windVertex) applied to a vertex at `p`, in the mesh's own space: where it stands now.
   * On an InstancedMesh `p` is ignored: the geometry's own position is bent and the instance matrix applied (see top). */
  displace(p: Node): Node;
  /** The blades' wind (glsl/grass.ts, grassVertex) in place of the layered one; same rules as `displace`. */
  displaceBlade(p: Node): Node;
  /** `displace` and then the leaf litter's own lift (glsl/litter.ts litterVertex), for the litter kind's leaves. */
  displaceLitter(p: Node): Node;
  /** The instance's own phase 0..1 (fwPhase; 0 on a plain mesh), for per-instance variation in other pieces. */
  phase: Node;
  /** A direction across the ground from the scene's frame into the plant's own (fwLocal; unchanged on a plain mesh). */
  local(v: Node): Node;
  /** The pointer's brush at a point of the plant (fwBrushAt): xy the push across the ground, z its weight. */
  brushAt(p: Node): Node;
  /** This plant's own uniform objects (shared ones plus height, sway, ...), as windUniforms() in wind.ts makes them:
   * put on `material.userData.wind` so callers that read or set them keep working. */
  own: OwnWind;
}

/** The shared uniforms plus one plant's own, all plain `{ value }` objects (wind.ts windUniforms). */
export type OwnWind = WindUniforms & {
  uHeight: { value: number }; uSway: { value: number }; uFlutter: { value: number }; uStiffness: { value: number };
  uBrushLean: { value: number }; uBrushFlutter: { value: number };
};

// (one set of uniform nodes per shared object, so a plant's materials share them)
const sharedNodes = new WeakMap<WindUniforms, ReturnType<typeof makeShared>>();
function makeShared(s: WindUniforms) {
  return {
    time: reference('value', 'float', s.uTime) as N,
    wind: reference('value', 'float', s.uWind) as N,
    dir: reference('value', 'vec2', s.uWindDir) as N,
    bend: reference('value', 'vec2', s.uBend) as N,
    push: reference('value', 'vec2', s.uPush) as N,
    // (the array of Vector4s is the same array brushInto writes into, so the node reads it every frame)
    brush: uniformArray(s.uBrush.value as Vector4[], 'vec4') as N,
    eye: reference('value', 'vec3', s.uBrushEye) as N,
    radius: reference('value', 'float', s.uBrushRadius) as N,
    on: reference('value', 'float', s.uBrushOn) as N,
    brushTime: reference('value', 'float', s.uBrushTime) as N,
  };
}

/** Sousa's smoothed triangle wave (fwSmoothTri), on a vec4 or a float. */
export const smoothTri = (x: N): N => {
  const t = abs(fract(x.add(0.5)).mul(2).sub(1));
  return t.mul(t).mul(t.mul(-2).add(3)).mul(2).sub(1);
};

// The instance matrix of the mesh being built, as a node: ONE node per build (per NodeBuilder), shared by every use
// in that shader. WebGPU allows 16 vertex inputs, and every fresh `referenceAttribute('instanceMatrix')` declares
// its own four vec4 inputs (three's ReferenceBufferAttributeNode hashes by node id, so nothing is merged): the wind
// asked for the matrix five or six times a shader, which with three's own copy for the instancing itself and a leaf's
// six geometry attributes came to 30 and more inputs, and every instanced pipeline failed (T-1118). Read from a uniform
// buffer indexed by the instance when the matrices fit in one (no vertex input at all, as three's Instance.js does
// when the geometry leaves no vertex buffer free); only past that limit (more than about a thousand instances) as one
// shared set of four attributes, which with three's own four and at most eight geometry attributes stays within 16.
const _matrices = new WeakMap<object, N>();
export function instanceMatrixOf(builder: N): N {
  let m = _matrices.get(builder);
  if (m) return m;
  const o = builder.object, im = o.instanceMatrix, n = Math.max(im.count, 1);
  m = n * 64 <= builder.getUniformBufferLimit() ? (buffer(im.array, 'mat4', n) as N).element(instanceIndex) : referenceAttribute('instanceMatrix', 'mat4');
  _matrices.set(builder, m);
  return m;
}
export const isInstanced = (builder: N) => !!builder?.object?.isInstancedMesh && !!builder.object.instanceMatrix;

/** The wind for one plant's materials: the shared uniforms (read every frame from the plain objects in `shared`, so
 * updateWind moves every material at once) and the plant's own settings. */
export function windNodes(shared: WindUniforms, settings: WindSettings): WindNodes {
  let u = sharedNodes.get(shared);
  if (!u) sharedNodes.set(shared, (u = makeShared(shared)));
  const own: OwnWind = {
    ...shared,
    uHeight: { value: settings.height }, uSway: { value: settings.sway }, uFlutter: { value: settings.flutter },
    uStiffness: { value: settings.stiffness }, uBrushLean: { value: settings.brushLean ?? 0 }, uBrushFlutter: { value: settings.brushFlutter ?? 0 },
  };
  const height = reference('value', 'float', own.uHeight) as N;
  const sway = reference('value', 'float', own.uSway) as N;
  const flutter = reference('value', 'float', own.uFlutter) as N;
  const stiff = reference('value', 'float', own.uStiffness) as N;
  const brushLean = reference('value', 'float', own.uBrushLean) as N;
  const brushFlutter = reference('value', 'float', own.uBrushFlutter) as N;
  const windAttr = attribute('wind', 'vec4') as N;

  // (fwLocal, fwPhase, fwScenePos: decided when the shader is built, by whether the object is instanced)
  const local = Fn(([v]: N[], builder: N) => {
    if (!isInstanced(builder)) return vec2(v);
    const m = instanceMatrixOf(builder);
    // (transpose: back through the instance's turn and scale; then the scale taken out)
    const w = vec3(v.x, 0, v.y);
    const c0 = m.element(0).xyz, c1 = m.element(1).xyz, c2 = m.element(2).xyz;
    const r = vec3(dot(w, c0), dot(w, c1), dot(w, c2));
    const s = dot(c0, c0);
    return vec2(r.x, r.z).div(max(s, 1e-8)).mul(sqrt(s));
  });
  const phase = Fn((builder: N) => {
    if (!isInstanced(builder)) return float(0);
    const m = instanceMatrixOf(builder);
    return fract(dot(m.element(3).xz, vec2(0.6180339, 0.4142136)).mul(7.31));
  });
  const scenePos = Fn(([p]: N[], builder: N) => {
    if (!isInstanced(builder)) return vec3(p);
    return instanceMatrixOf(builder).mul(vec4(p, 1)).xyz;
  });

  // fwBrush: the pointer's trail, each point pushing away from the line between the eye and it, by a Gaussian.
  const brush = Fn(([p]: N[]) => {
    const acc = vec3(0).toVar();
    If(u.on.greaterThan(0.5), () => {
      const r: N = max(u.radius, 1e-4);
      // (the bound read from a uniform, as in the GLSL, so the loop is not unrolled: T-897)
      Loop({ start: int(0), end: int(u.on).mul(12), type: 'int', condition: '<' }, ({ i }: N) => {
        const b = u.brush.element(i).toVar();
        If(b.w.equal(0), () => { Continue(); });
        const axis = normalize(b.xyz.sub(u.eye));
        const d = p.sub(b.xyz).toVar();
        d.subAssign(axis.mul(dot(d, axis)));
        const g: N = exp(dot(d, d).negate().div(r.mul(r))).mul(b.w);
        acc.addAssign(vec3(d.xz.div(length(d.xz).add(r.mul(0.25))).mul(g), abs(g)));
      });
      const m = length(acc.xy);
      If(m.greaterThan(1), () => { acc.assign(vec3(acc.xy.div(m), acc.z)); });
      acc.z.assign(min(acc.z, 1.5));
    });
    return acc;
  });
  const brushAt = (p: N): N => {
    const b = brush(scenePos(p));
    return vec3(local(b.xy), b.z);
  };

  // The point to bend, in the plant's own frame, and the way back to the mesh's frame afterwards.
  const plantFrame = (p: N, builder: N) => (isInstanced(builder) ? positionGeometry : p);
  const toMesh = (q: N, builder: N) => (isInstanced(builder) ? instanceMatrixOf(builder).mul(vec4(q, 1)).xyz : q);

  // windVertex (glsl/wind.ts); `litter`: then the fallen leaves' own lift (glsl/litter.ts), in the plant's frame as there
  const layeredOf = (litter: boolean) => Fn(([p0]: N[], builder: N) => {
    const position = vec3(plantFrame(p0, builder)).toVar();
    const wind = windAttr, normal = normalGeometry as N;
    const t = vec3(position).toVar(); // (transformed)
    const H = max(height, 0.001), loose = float(1).div(stiff.add(0.35));
    const inst = phase();
    const T = u.time.add(inst.mul(11));
    const branchPhase = wind.z.mul(17).add(inst.mul(6.2832));
    const vertexPhase = dot(position, vec3(branchPhase.add(3.1))).mul(0.6);
    const waves = smoothTri(vec4(T).mul(vec4(1.975 * 2.6, 0.793 * 2.6, 0.375 * 1.6, 0.193 * 1.6))
      .add(vec4(vertexPhase, vertexPhase.mul(0.7), branchPhase, branchPhase.mul(1.3))));
    const leaf = waves.x.add(waves.y), branch = waves.z.add(waves.w);
    const br = brushAt(position);
    const dir = local(u.dir);
    const dir3 = vec3(dir.x, 0, dir.y);
    const B = wind.y.mul(u.wind).mul(sway).mul(loose).mul(H).mul(0.006);
    t.addAssign(vec3(0, 1, 0).mul(branch).add(dir3.mul(branch.mul(0.5).add(0.8))).mul(B));
    t.addAssign(normal.mul(wind.w.mul(u.wind).mul(flutter).mul(leaf).mul(H).mul(0.004)));
    t.addAssign(normal.mul(wind.w.mul(br.z).mul(brushFlutter).mul(smoothTri(u.brushTime.mul(7.3).add(vertexPhase.mul(3)))).mul(H).mul(0.006)));
    // (held in a variable now: a bare node would be worked out where it is used, after the lean below, and the bend
    // would then keep the leaned length and shear instead of bending)
    const len = length(t).toVar();
    const bend = local(u.bend).mul(sin(u.time.mul(1.3).add(inst.mul(6.2832))).mul(0.3).mul(step(0.001, inst)).add(1));
    const push = local(u.push);
    const lean = bend.add(push).add(br.xy.mul(brushLean).mul(0.3)).mul(wind.x.mul(wind.x)).add(push.mul(wind.y.mul(0.25)));
    t.assign(vec3(t.x.add(lean.x.mul(H)), t.y, t.z.add(lean.y.mul(H))));
    t.assign(normalize(t.add(vec3(0, 1e-5, 0))).mul(len));
    if (litter) {
      // (litterVertex: loose leaves lift at the tip in the wind and, near the pointer, rise and slide away from it)
      const lb = br, lr = u.radius.mul(wind.y);
      const lw = sin(u.time.mul(wind.z.add(2.3)).add(wind.z.mul(40)).add(position.x.mul(1.7))).mul(0.5).add(0.5);
      t.assign(vec3(t.x.add(lb.x.mul(lr).mul(0.28)), t.y.add(lb.z.mul(lr).mul(wind.w.mul(0.06).add(0.08))).add(wind.w.mul(wind.y).mul(u.wind).mul(flutter).mul(0.014).mul(lw)), t.z.add(lb.y.mul(lr).mul(0.28))));
    }
    return toMesh(t, builder);
  });
  const layered = layeredOf(false);
  let litterFn: ReturnType<typeof layeredOf> | null = null;

  // grassVertex (glsl/grass.ts): each blade bends from its root and is lowered to keep its length.
  const blade = Fn(([p0]: N[], builder: N) => {
    const position = vec3(plantFrame(p0, builder)).toVar();
    const wind = windAttr;
    const t = vec3(position).toVar();
    const loose = float(1).div(stiff.add(0.35));
    const ph = wind.z.add(phase()).mul(6.2832);
    const dir = local(u.dir);
    const sw = sin(u.time.mul(stiff.mul(1.3).add(1.7)).add(ph)).mul(0.65).add(sin(u.time.mul(3.1).add(ph.mul(2.3))).mul(0.35));
    const lean = local(u.bend).mul(6).add(dir.mul(sw.mul(u.wind).mul(sway).mul(loose).mul(0.22))).add(local(u.push).mul(1.5)).toVar();
    lean.addAssign(brushAt(position).xy.mul(brushLean));
    const w = smoothTri(vec2(u.time.mul(4.1), u.time.mul(2.6))
      .add(vec2(dot(position.xz, vec2(23, 37)).add(ph), dot(position.xz, vec2(-19, 29)))));
    lean.addAssign(vec2(dir.y.negate(), dir.x).mul(w.x.add(w.y.mul(0.6)).mul(wind.w).mul(u.wind).mul(flutter).mul(0.12)));
    const m = length(lean);
    If(m.greaterThan(0.95), () => { lean.mulAssign(float(0.95).div(m)); });
    const y = max(t.y, 0);
    const off = lean.mul(y).mul(wind.x);
    t.assign(vec3(t.x.add(off.x), sqrt(max(y.mul(y).sub(dot(off, off)), 0)), t.z.add(off.y)));
    return toMesh(t, builder);
  });

  return {
    displace: (p) => layered(p) as Node,
    displaceLitter: (p) => (litterFn ??= layeredOf(true))(p) as Node,
    displaceBlade: (p) => blade(p) as Node,
    phase: phase() as Node,
    local: (v) => local(v) as Node,
    brushAt: (p) => brushAt(p) as Node,
    own,
  };
}

/** Hook `wind` (wind.ts addWind on any material): the material bends in the wind under WebGPU. A node material gets its
 * positionNode set and is returned. A classic material cannot take TSL, so it is replaced by a
 * MeshStandardNodeMaterial copying its common values (colour, maps, roughness, metalness, side, alpha test, ...) with
 * the wind on it; the classic one is kept on `userData.classic`. Callers use addWind's return value, so the swap holds. */
function addWindGPU<M extends Material>(material: M, shared: WindUniforms, settings: WindSettings): M {
  const w = windNodes(shared, settings);
  let m = material as unknown as NodeMaterial;
  if (!(m as N).isNodeMaterial) {
    const c = material as unknown as MeshStandardMaterial & Record<string, unknown>;
    const n = new MeshStandardNodeMaterial();
    // (only the values a MeshStandardNodeMaterial has; a basic or lambert material's extra fields are ignored)
    for (const k of ['color', 'map', 'normalMap', 'normalScale', 'roughness', 'metalness', 'roughnessMap', 'metalnessMap', 'emissive', 'emissiveMap',
      'emissiveIntensity', 'aoMap', 'alphaMap', 'envMapIntensity', 'side', 'transparent', 'opacity', 'alphaTest', 'vertexColors',
      'flatShading', 'depthWrite', 'depthTest', 'name', 'visible', 'toneMapped', 'fog'] as const) {
      const v = c[k] as { clone?: () => unknown } | undefined;
      if (v === undefined) continue;
      if (v && typeof v === 'object' && 'copy' in v) ((n as N)[k] as { copy(x: unknown): void }).copy(v);
      else (n as N)[k] = v;
    }
    n.userData = { ...material.userData, classic: material };
    m = withOutput(n) as unknown as NodeMaterial;
  }
  (m as N).positionNode = w.displace((m as N).positionNode ?? positionLocal);
  m.userData.wind = w.own;
  m.needsUpdate = true;
  return m as unknown as M;
}

export const hooks: Partial<typeof gpuHooks> = { wind: addWindGPU };
