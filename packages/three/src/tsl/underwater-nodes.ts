// Under water under WebGPU (underwater.ts): the surge that moves sea life in place of the wind, the medium's fog and
// backdrop, and the light patches on the floor, as TSL. Each works on whatever node material it is handed (one made
// by another piece's hook, or the plain stand-in of gpu-plain.ts) by taking over or wrapping one of its slots, so
// they compose with the other pieces:
//   surge     sets `positionNode` (and `castShadowPositionNode` when the material has one), starting from the
//             vertex's rest position: like the GLSL, it replaces the wind, it does not add to it.
//   caustics  wraps `colorNode` (or three.js's own material colour when it has none).
//   medium    gives the scene's backdrop in WebGPU's numbers; the fog itself is withOutput's (tsl/output.ts).
// A classic material handed to surge or caustics (one that gpu-plain.ts will swap for its stand-in later) gets the
// node on it as a plain property: three.js's conversion (NodeLibrary.fromMaterial) copies every property across, so
// the stand-in starts with it.
//
// The surge's model is underwater.ts's (Airy, "Tides and Waves", 1845; Dean and Dalrymple, "Water Wave Mechanics for
// Engineers and Scientists", 1991; Koehl, "How do benthic organisms withstand moving water?", 1984; Denny, "Biology and
// the Mechanics of the Wave-Swept Environment", 1988), the caustics' a stand-in after Stam, "Random Caustics: Natural
// Textures and Wave Theory Revisited", SIGGRAPH 1996 sketch, the medium's Jerlov, "Marine Optics", 1976.
import * as THREE from 'three';
import { InstancedInterleavedBuffer, InterleavedBufferAttribute, type NodeBuilder } from 'three/webgpu';
import {
  Fn, reference, attribute, positionGeometry, vec2, vec3, vec4, float, mat4, sin, sqrt, max, dot, length, fract, abs, pow,
  select, buffer, instanceIndex, instancedBufferAttribute, materialColor,
} from 'three/tsl';
import type { gpuHooks } from '../gpu-hooks';

// (three's TSL types track each node's GLSL type through every call; these files build long chains of mixed
// types, so a node is taken as untyped here and WGSL's compiler is the check)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
type Wind = Record<string, { value: unknown }>;
type Carrier = THREE.Material & { positionNode?: N | null; castShadowPositionNode?: N | null; colorNode?: N | null };

/** The instance matrix of the mesh being built, as a node (one per instance), or null for a plain mesh. The same two
 * ways three.js reads it (Instance.js): a uniform buffer when the matrices fit in one, else four vec4 attributes. */
function instanceMatrixOf(builder: NodeBuilder): N | null {
  const mesh = (builder as unknown as { object?: THREE.InstancedMesh }).object;
  if (!mesh?.isInstancedMesh || !mesh.instanceMatrix) return null;
  const im = mesh.instanceMatrix, n = Math.max(im.count, 1);
  if (n * 64 <= (builder as unknown as { getUniformBufferLimit(): number }).getUniformBufferLimit()) return (buffer(im.array, 'mat4', n) as N).element(instanceIndex);
  const ib = new InstancedInterleavedBuffer(im.array, 16, 1);
  return mat4(...([0, 4, 8, 12].map((o) => instancedBufferAttribute(new InterleavedBufferAttribute(ib, 4, o) as never)) as [N, N, N, N]));
}

/** The surge's position node for a plant part whose wind uniforms are `w` (wind.ts windUniforms). */
export function surgeNode(w: Wind): N {
  const num = (k: string) => reference('value', 'float', w[k]);
  const time = num('uTime'), strength = num('uWind'), height = num('uHeight'), sway = num('uSway'), stiff = num('uStiffness');
  const push = reference('value', 'vec2', w.uPush);
  return Fn((builder: NodeBuilder) => {
    const M = instanceMatrixOf(builder), p: N = positionGeometry, wind: N = attribute('wind', 'vec4');
    const col = (i: number) => (M as N).element(i).xyz;
    // (a direction across the ground from the scene's frame into the instance's own: back through its turn and scale)
    const toLocal = (v: N) => {
      if (!M) return v;
      const v3 = vec3(v.x, 0, v.y), sc = dot(col(0), col(0));
      return vec2(dot(col(0), v3), dot(col(2), v3)).div(max(sc, 1e-8)).mul(sqrt(sc));
    };
    const origin: N = M ? col(3) : vec3(0), phase = M ? fract(dot(origin.xz, vec2(0.6180339, 0.4142136)).mul(7.31)) : float(0);
    const H = max(height, 0.001), ax = toLocal(vec2(0.94, 0.34));
    const P = time.mul(0.6283).add(phase.mul(0.4)).sub(dot(origin.xz, vec2(0.94, 0.34)).mul(0.2)).sub(wind.x.mul(1.2));
    const A = sway.mul(0.08).div(stiff.add(0.35)).mul(strength.add(0.5)).mul(sin(time.mul(0.23)).mul(0.15).add(0.85));
    const w2 = wind.x.mul(wind.x);
    const O0 = ax.mul(A).mul(sin(P).add(sin(P.mul(2).add(0.6)).mul(0.2)).mul(w2).add(sin(P.sub(1)).mul(0.25).mul(wind.y)))
      .add(toLocal(push).mul(w2)).mul(H);
    // (no point leans further than 0.9 of its height; its height lowered as it leans, so a stem bends, not stretches)
    const Y = max(p.y, 0), Ml = length(O0);
    const O: N = select(Ml.greaterThan(Y.mul(0.9)), O0.mul(Y.mul(0.9).div(max(Ml, 1e-6))), O0).toVar();
    const moved = vec3(p.x.add(O.x), p.y.add(sqrt(max(Y.mul(Y).sub(dot(O, O)), 0))).sub(Y), p.z.add(O.y));
    return M ? M.mul(vec4(moved, 1)).xyz : moved;
  })();
}

/** Swaps the wind for the surge in a plant part's material (underwater.ts surge). A material with no wind (stone's)
 * stands still under water too. Under WebGPU there is no separate shadow-pass material: the shadow follows the
 * material's own position node. */
export function surge(p: { material: THREE.Material; depth?: THREE.Material }): void {
  const m = p.material as Carrier;
  if (!m || m.userData.surge) return;
  m.userData.surge = 1;
  const w = m.userData.wind as Wind | undefined;
  if (!w?.uTime || !w.uHeight) return;
  const node = surgeNode(w);
  m.positionNode = node;
  if (m.castShadowPositionNode) m.castShadowPositionNode = node;
  m.needsUpdate = true;
}

/** The light patches' brightening (underwater.ts caustics: two octaves of warped sine nets, multiplied), at the floor's
 * own place p (metres, x and z) and wind clock t. */
export const causticAt = (p: N, t: N) => {
  const net = (q: N) => float(1).sub(abs(sin(q.x.add(sin(q.y.mul(0.9)).mul(1.3))).add(sin(q.y.mul(1.1).add(sin(q.x.mul(0.8)).mul(1.2))))).mul(0.5));
  const q = p.mul(9);
  return pow(net(q.add(t.mul(vec2(0.31, 0.2)))).mul(net(q.mul(1.7).sub(t.mul(vec2(0.23, 0.37))).add(3))), 6).mul(1.6).add(1);
};

/** Lays the moving light patches on a floor material (once), clocked by `time` (the wind clock's uniform object). */
export function caustics(m: THREE.Material, time: { value: number }): void {
  const c = m as Carrier;
  if (c.userData.caustic) return;
  c.userData.caustic = 1;
  const base: N = c.colorNode ? vec4(c.colorNode) : materialColor;
  c.colorNode = vec4(base.rgb.mul(causticAt(positionGeometry.xz, reference('value', 'float', time))), base.a);
  c.needsUpdate = true;
}

// The medium's fog. three.js's WebGL renderer mixes the fog in after the tone mapping and the sRGB conversion, toward
// the fog colour in sRGB (fog_fragment comes after colorspace_fragment). Every Foliage node material now does the same
// itself (tsl/output.ts withOutput mixes the scene's plain `fog` after its output), so the medium leaves `scene.fog` as
// underwater.ts set it for WebGL and sets no `fogNode` of its own: a `fogNode` would put three.js's own order (a mix in
// linear light, before the tone mapping) back. (Round 1 set one that undid the tone mapping to reach the WebGL mix;
// withOutput made it unneeded.) Into a render target withOutput mixes no fog;
// no scene has both a medium and a pond's reflection, the one draw into a target a scene makes.
const SHADOWLESS = Symbol();
/** After underwater.ts medium has set the scene's fog and backdrop for WebGL: the backdrop in its WebGPU form. */
export function medium(scene: THREE.Scene): void {
  const fog = scene.fog as THREE.Fog | null;
  if (!fog || !(fog as THREE.Fog).isFog) return;
  // (underwater.ts sets the fog's distances from the camera in scene.onBeforeRender. WebGPU's renderer also calls that
  // for each light's shadow map, which it draws inside the main pass after the main camera's call; the key light's
  // camera then set the fog for the frame, 2.3 units too far: the far kelp came out almost unfogged, 2026-12-01.
  // WebGL draws its shadow maps without that call, so here a light's shadow camera is passed over.)
  const set = scene.onBeforeRender as THREE.Scene['onBeforeRender'] & { [SHADOWLESS]?: true };
  if (!set[SHADOWLESS]) {
    const isShadow = new WeakMap<THREE.Camera, boolean>();
    const skip = (camera: THREE.Camera) => {
      let k = isShadow.get(camera);
      if (k === undefined) {
        k = false;
        scene.traverse((o) => { if ((o as THREE.DirectionalLight).shadow?.camera === camera) k = true; });
        isShadow.set(camera, k);
      }
      return k;
    };
    const wrapped = ((r, s, camera, t, m, g) => { if (!skip(camera)) set.call(scene, r, s, camera, t, m, g); }) as typeof set;
    wrapped[SHADOWLESS] = true;
    scene.onBeforeRender = wrapped;
  }
  // (the backdrop: WebGL clears to its colour in sRGB; WebGPU, its output left linear (tsl/output.ts), clears to the
  // colour's numbers as they stand, so they are given already converted)
  const bg = scene.background as THREE.Color | null;
  if (bg?.isColor) scene.background = bg.clone().convertLinearToSRGB();
}

export const hooks: Partial<typeof gpuHooks> = { surge, caustics, medium };
