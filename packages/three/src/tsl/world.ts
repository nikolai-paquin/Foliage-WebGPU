// The forest's dithered cross-fade (world-fade.ts) for WebGPU node materials, and the hook table entries of the
// @foliage/three/world entry. The world entry is separate from the base, so these hooks are not in tsl/register.ts: a
// WebGPU page that draws a forest calls registerWorldGPU() after registerGPU().
//
// The screen door is the one world-fade.ts describes (interleaved gradient noise, Jorge Jimenez, "Next Generation Post
// Processing in Call of Duty: Advanced Warfare", SIGGRAPH 2014 course), translated from its GLSL: an instance's fade
// a keeps all pixels at 0, the pixels whose threshold r ≥ a for a > 0 and r < −a for a < 0, so two levels of one
// instance given a and −a keep complementary pixels.
//
// How it fits the other pieces' materials, and why this way:
//  - The fade is per instance and per mesh, not per material: one material is shared by a level's meshes and its
//    shadow-only meshes, each with its own fade numbers. So the fade is not a vertex input (instanced plants already
//    come close to WebGPU's 16 vertex locations): it is read from the mesh's own `fwFade` array as a uniform buffer of
//    vec4s by `instanceIndex` (or, past the uniform buffer's size, as a read-only storage buffer), in the vertex
//    stage, and handed on as a flat varying. The node marks its build as
//    object-specific (as three's own instancing does), so each mesh gets its own buffer binding.
//  - The discard comes first in the material's own `setupDiffuseColor`, wrapped on the instance (as withOutput wraps
//    setupFog), so it applies whatever the material does there (the leaf material overrides setupDiffuseColor and so
//    never reads `maskNode`). The order relative to withOutput does not matter: neither touches the other's step.
//  - The shadow pass does not run the material's setupDiffuseColor; it builds its own material from the material's
//    `maskShadowNode` (else `maskNode`), colorNode alpha, positionNode and alphaTest (Renderer._getShadowNodes). So the
//    keep test is also put into `maskShadowNode`, joined with whatever mask the material had, and the shadow map hands
//    over as the picture does, as the WebGL depth material does.
import { buffer, storage, Fn, instanceIndex, screenCoordinate, select, varying, bool, float, fract, dot, vec2 } from 'three/tsl';
import type { Material } from 'three';
import { gpuHooks } from '../index';
import { hooks as impostorHooks } from './impostor';
import { screenOutput } from './output';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const FADE = 'fwFade';

/** The largest uniform buffer the device binds, bytes (64 KB where the builder cannot say). */
const uniformLimit = (builder: N): number => {
  try { return Number(builder.getUniformBufferLimit?.()) || 65536; } catch { return 65536; }
};

/** How a fade array of `length` floats is read: a uniform buffer while it fits in `limit` bytes, else storage. */
export const fadeBufferKind = (length: number, limit: number): 'uniform' | 'storage' => (length * 4 <= limit ? 'uniform' : 'storage');

/** This mesh's fade for the drawn instance (0 for a mesh without the array), read in the vertex stage from the mesh's
 * `fwFade` array as vec4s (world.ts pads it to a whole number of vec4s), and passed on flat. */
const instanceFade = Fn((_: unknown, builder: N) => {
  const attr = builder.object?.geometry?.getAttribute?.(FADE);
  if (!builder.object?.isInstancedMesh || !attr || attr.array.length % 4 !== 0) return float(0);
  builder.objectSpecific = true;
  let a: N;
  if (fadeBufferKind(attr.array.length, uniformLimit(builder)) === 'uniform') {
    const v4 = (buffer as N)(attr.array, 'vec4', attr.array.length / 4).element(instanceIndex.div(4)) as N;
    const k = instanceIndex.mod(4) as N;
    a = select(k.equal(0), v4.x, select(k.equal(1), v4.y, select(k.equal(2), v4.z, v4.w)));
  } else {
    // (more plants a species and level than a uniform buffer holds (16,384 at 64 KB): the same array read as a
    // read-only storage buffer, which has no such limit. The attribute is marked as a storage attribute so three's
    // WebGPU backend makes its GPU buffer with storage use and uploads it on needsUpdate as it does any attribute; it
    // is never bound as a vertex input (no node reads it as one), and the WebGL path never sees the mark.)
    attr.isStorageInstancedBufferAttribute = true;
    a = ((storage as N)(attr, 'float', attr.count).toReadOnly() as N).element(instanceIndex);
  }
  return (varying(a, 'vFwFade') as N).setInterpolation('flat');
});

/** Whether this pixel is kept, as world-fade.ts's fwKeep. */
const fadeKeep = Fn(() => {
  const a = instanceFade() as N;
  const r = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189)) as N;
  return select(a.greaterThan(0), r.greaterThanEqual(a), select(a.lessThan(0), r.lessThan(a.negate()), bool(true)));
});

interface GpuFaded { gpu: true; setup: unknown; maskShadow: unknown }

/** withFade under WebGPU (see the head of this file). A material that is not a node material is left as it is (the
 * page should have swapped it by adoptPlain first). Done twice it is done once. */
export function withFadeGPU<M extends Material>(material: M): M {
  const m = material as N;
  if (!m.isNodeMaterial || m.userData.fwFade) return material;
  const own = Object.prototype.hasOwnProperty.call(m, 'setupDiffuseColor') ? m.setupDiffuseColor : undefined;
  m.userData.fwFade = { gpu: true, setup: own, maskShadow: m.maskShadowNode ?? null } satisfies GpuFaded;
  const before = m.setupDiffuseColor.bind(m);
  m.setupDiffuseColor = (builder: N) => { (bool(fadeKeep()) as N).not().discard(); return before(builder); };
  const prev = m.maskShadowNode ?? m.maskNode ?? null;
  m.maskShadowNode = prev ? bool(prev).and(fadeKeep()) : fadeKeep();
  m.needsUpdate = true;
  return material;
}

/** withoutFade under WebGPU: the material's own diffuse step and shadow mask back. */
export function withoutFadeGPU(material: Material): void {
  const m = material as N, f = m.userData.fwFade as GpuFaded | undefined;
  if (!f?.gpu) return;
  if (f.setup) m.setupDiffuseColor = f.setup; else delete m.setupDiffuseColor;
  m.maskShadowNode = f.maskShadow;
  delete m.userData.fwFade;
  m.needsUpdate = true;
}

/** The hooks this file fills: the fade (world-fade.ts) and the impostor's (impostor.ts, see tsl/impostor.ts). */
export const hooks: typeof gpuHooks = {
  fade: withFadeGPU,
  unfade: withoutFadeGPU,
  // (no depth material under WebGPU: the shadow pass takes the fade from the material's maskShadowNode)
  fadedDepth: () => undefined,
  ...impostorHooks,
  // (the bake's switch to linear output, for impostor.ts, which cannot import tsl/output.ts itself)
  screenOutput: () => ({ screenOutput }),
};

let done = false;
/** Turns the world and impostor entries' factories over to their WebGPU versions (once). Call after registerGPU(). */
export function registerWorldGPU(): void {
  if (done) return;
  done = true;
  Object.assign(gpuHooks, hooks);
}
