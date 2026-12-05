// A scene's pond under WebGPU: the water's surface material (water.ts, glsl/water.ts) as a TSL node material, and the
// render target and draw its planar reflection needs there. The under-water pieces (surge, medium, caustics) are in
// tsl/underwater-nodes.ts; their hooks are gathered here too, so tsl/register.ts needs no new line.
//
// The same model as glsl/water.ts, translated line for line (its header names the sources): the surface's slope summed
// from directional waves at the deep-water dispersion relation omega = sqrt(g k) (Tessendorf, "Simulating Ocean Water",
// SIGGRAPH course notes, 2001) plus the pointer's damped rings; the colour murky with depth; a clear pool's bed seen
// through it by Beer-Lambert absorption along the refracted path (Premoze and Ashikhmin, "Rendering Natural Waters",
// Computer Graphics Forum 20(4), 2001), its warped value noise (Perlin, "An Image Synthesizer", SIGGRAPH 1985;
// Musgrave's warped fBm in Ebert et al., "Texturing and Modeling: A Procedural Approach", 1994); and the reflection
// laid on by Schlick's Fresnel term (Schlick, "An Inexpensive BRDF Model for Physically-based Rendering", 1994).
//
// Where the GLSL wrote into three.js's fragment shader, the node material has slots: the colour and alpha go to
// `colorNode`, the roughness to `roughnessNode`, the ripples' normal to `normalNode`; the reflection, which in GLSL
// changed `outgoingLight` just before the output, is laid on in `setupOutput` (the same place: after the lights, before
// the fog and the tone mapping). A pool's murk is fixed when the pond is made, so the clear pool's extra work is a
// choice made here in JavaScript (the GLSL tested it per pixel), and murky ponds compile without it.
import * as THREE from 'three';
import { MeshStandardNodeMaterial, RenderTarget, type NodeBuilder, type WebGPURenderer } from 'three/webgpu';
import {
  Fn, If, Loop, Continue, uniform, uniformArray, reference, varying, positionGeometry, positionWorld, positionViewDirection,
  cameraViewMatrix, uv, texture, vec2, vec3, vec4, float, mix, smoothstep, exp, sin, cos, sqrt, pow, fract, floor, dot,
  length, normalize, abs, max, min, clamp, select,
} from 'three/tsl';
import type { gpuHooks } from '../gpu-hooks';
import { screenOutput, withOutput } from './output';
import { hooks as underwater } from './underwater-nodes';

// (three's TSL types track each node's GLSL type through every call; these files build long chains of mixed
// types, so a node is taken as untyped here and WGSL's compiler is the check)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
type Uniforms = Record<string, { value: any }>; // eslint-disable-line @typescript-eslint/no-explicit-any
const TAU = 6.2831853;

/** smoothstep(a, b, x) written out, so a falling edge (a > b, as the GLSL uses) is well defined in WGSL too. */
export const sstep = (a: number, b: number, x: N) => {
  const t = clamp(x.sub(a).div(b - a), 0, 1);
  return t.mul(t).mul(t.mul(-2).add(3));
};

/** Value noise in 0..1 at p (glsl/water.ts wN: a hash of the lattice corners, smoothly blended). */
export const valueNoise = (p: N) => {
  const i: N = floor(p), f: N = fract(p), u = f.mul(f).mul(f.mul(-2).add(3)), k = vec2(127.1, 311.7);
  const h: N = fract(sin(vec4(dot(i, k), dot(i.add(vec2(1, 0)), k), dot(i.add(vec2(0, 1)), k), dot(i.add(1), k))).mul(43758.5453));
  return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
};

/** The water's surface material for the uniforms of one Water (water.ts keeps and updates them as under WebGL). */
export function waterMaterial(u: Uniforms): MeshStandardNodeMaterial {
  const num = (o: { value: number }) => reference('value', 'float', o);
  const time = num(u.uTime), wind = num(u.uWind), ripple = num(u.uRipple), reflOn = num(u.uReflOn), ringNow = num(u.uRingNow);
  // (the pond's murk and level are set once, when it is made: read here as numbers)
  const murkV = u.uMurk.value as number, levelV = u.uLevelM.value as number, murk = float(murkV);
  const deepC = uniform(u.uDeep.value as THREE.Color), shallow = uniform(u.uShallow.value as THREE.Color);
  const mudC = uniform(u.uMud.value as THREE.Color), sky = uniform(u.uSky.value as THREE.Color);
  const rot = uniform(u.uRot.value as THREE.Matrix3), texMatrix = uniform(u.uTexMatrix.value as THREE.Matrix4);
  const rings = uniformArray(u.uRings.value as THREE.Vector4[], 'vec4'), contacts = uniformArray(u.uContacts.value as THREE.Vector4[], 'vec4');
  const nRings = (u.uRings.value as unknown[]).length, nContacts = (u.uContacts.value as unknown[]).length;
  const reflMap = u.uRefl.value as THREE.Texture;

  // (the vertex's place in the pond's own plane, its shore coordinates, and where it falls in the mirror's picture)
  const local = positionGeometry.xz, s = uv().x, m = uv().y;
  const reflUv = varying(texMatrix.mul(vec4(positionWorld, 1)), 'vReflUv');

  // The pointer's rings' slope at p (none: exactly zero).
  const ringSlope = Fn(([p]: [N]) => {
    const sum = vec2(0).toVar();
    Loop(nRings, ({ i }: { i: N }) => {
      const r: N = rings.element(i), t = ringNow.sub(r.z);
      If(r.w.equal(0).or(t.lessThan(0)).or(t.greaterThan(3.2)), () => { Continue(); });
      const d = p.sub(r.xy), dist = length(d).add(1e-4);
      const w = dist.sub(t.mul(0.45)), wd = t.mul(0.12).add(0.07), k = TAU / 0.17;
      const env = exp(w.mul(w).div(wd.mul(wd)).negate()).mul(exp(t.mul(-1.25))).mul(r.w).div(dist.mul(2.5).add(1)).mul(sstep(3.2, 2.4, t));
      const dh = env.mul(sin(w.mul(k)).mul(-k).sub(w.mul(2).div(wd.mul(wd)).mul(cos(w.mul(k)))));
      sum.addAssign(d.div(dist).mul(dh).mul(0.006));
    });
    return sum;
  });
  const gustAt = (p: N) => sin(p.x.mul(0.45).add(time.mul(0.31))).mul(sin(p.y.mul(0.61).sub(time.mul(0.23)).add(1.7))).mul(0.45).add(0.55);
  const fineChop = (p: N, gust: N) => {
    const fine = ripple.mul(wind.mul(0.03).add(0.012)).mul(gust.mul(0.4).add(0.6));
    return vec2(0.8, 0.6).mul(fine).mul(cos(dot(vec2(0.8, 0.6), p).mul(120).sub(time.mul(2.7))))
      .add(vec2(-0.5, 0.87).mul(fine).mul(cos(dot(vec2(-0.5, 0.87), p).mul(157).sub(time.mul(3.4)).add(1.3))));
  };
  // The murky pond's slope (dh/dx, dh/dz) at p: six waves within a turn of one heading, and a fine chop.
  const waterSlope = (p: N) => {
    const gust = gustAt(p), amp = ripple.mul(wind.mul(0.055).add(0.012)).mul(gust);
    let sum: N = vec2(0);
    for (let i = 0; i < 6; i++) {
      const a = 0.7 + Math.sin(i * 2.39996) * 0.9, d = vec2(Math.cos(a), Math.sin(a)), k = TAU / (1.3 * Math.pow(0.6, i)), w = Math.sqrt(9.81 * k);
      sum = sum.add(d.mul(amp).mul(1 - 0.09 * i).mul(cos(dot(d, p).mul(k).sub(time.mul(w * 0.5)).add(i * 1.93))));
    }
    return sum.add(fineChop(p, gust)).add(ringSlope(p));
  };
  // A clear pool's slope (T-1017): four waves from four headings on a domain warped by value noise, a noise ripple.
  const clearSlope = (p: N) => {
    const gust = gustAt(p), amp = ripple.mul(wind.mul(0.055).add(0.012)).mul(gust);
    const q = p.add(vec2(valueNoise(p.mul(2.1).add(time.mul(0.05))), valueNoise(p.mul(2.1).add(9.3).sub(time.mul(0.04)))).mul(0.35)).toVar();
    let sum: N = vec2(0);
    for (let i = 0; i < 4; i++) {
      const a = 0.4 + i * 1.83 + 0.3 * Math.sin(i * 5.1), k = TAU / (0.83 * Math.pow(0.71, i) + 0.06 * i * i), d = vec2(Math.cos(a), Math.sin(a));
      sum = sum.add(d.mul(amp).mul(1 - 0.15 * i).mul(cos(dot(d, q).mul(k).sub(time.mul(Math.sqrt(9.81 * k) * 0.5)).add(i * 2.3))));
    }
    const e = 0.02, at = (o: N) => valueNoise(o.mul(9).add(time.mul(0.2))), n0 = at(q);
    sum = sum.add(amp.mul(0.6).mul(vec2(at(q.add(vec2(e, 0))).sub(n0), at(q.add(vec2(0, e))).sub(n0))).div(e * 9).mul(0.16));
    return sum.add(fineChop(q, gust)).add(ringSlope(p));
  };

  // How much of the pool is clear water (murk under 0.45), fixed for this pond.
  const clearV = murkV >= 0.45 ? 0 : murkV <= 0.3 ? 1 : ((t) => t * t * (3 - 2 * t))((0.45 - murkV) / 0.15);
  const water = float(1).sub(smoothstep(0.995, 1, s)).toVar('fwWater');
  const slope = (clearV <= 0 ? waterSlope(local).mul(water) : clearV >= 1 ? clearSlope(local).mul(water) : mix(waterSlope(local), clearSlope(local), clearV).mul(water)).toVar('fwSlope');
  // (the dark ring where a stem meets the water)
  const contact = Fn(() => {
    const sum = float(0).toVar();
    Loop(nContacts, ({ i }: { i: N }) => {
      const c: N = contacts.element(i);
      If(c.z.equal(0), () => { Continue(); });
      const d = local.sub(c.xy);
      sum.addAssign(c.w.mul(exp(dot(d, d).div(c.z.mul(c.z)).negate())));
    });
    return min(sum, 0.85).mul(water);
  })().toVar('fwContact');

  // The colour (after glsl/water.ts waterColour): clear at the shore, murky and dark in the middle, a wet dark edge
  // under the bank and a faint line of light at it; the bank wet mud, fading out over the soil.
  const deep = smoothstep(0, 1, min(1, m.negate().mul(murk.mul(2.4).add(0.6))));
  const col = mix(shallow, deepC, deep).mul(mix(0.55, 1, smoothstep(0, 0.22, m.negate())))
    .add(vec3(0.5, 0.48, 0.42).mul(0.05).mul(sstep(0.05, 0, abs(m.add(0.025))))).mul(contact.mul(-0.7).add(1));
  const mud = mudC.mul(mix(0.55, 1, smoothstep(0, 0.45, m)));
  let rgb: N = mix(mud, col, water), alpha: N = mix(float(1).sub(smoothstep(0.25, 0.6, m)), 1, water);
  // (the water's up, in view space: for the angle the eye looks through it at)
  const upView = normalize(cameraViewMatrix.mul(vec4(rot.mul(vec3(0, 1, 0)), 0)).xyz);
  if (clearV > 0) {
    // (a clear pool: the column over the bed, as deep as Water.bed lays it, lets through T of the bed's light)
    const d = max(0, float(levelV - 0.004).sub(sstep(1, 0.75, s).mul(levelV - 0.124)));
    const c = abs(dot(positionViewDirection, upView));
    const t = exp(d.mul(-(0.8 + 4 * murkV)).div(sqrt(float(1).sub(float(1).sub(c.mul(c)).div(1.77))))).mul(clearV);
    const r = sstep(0.012, 0, abs(m.add(0.006))).mul(clearV);
    rgb = mix(mud, mix(vec3(0, 0.08, 0.09), vec3(0.42, 0.42, 0.38), r).mul(contact.mul(-0.7).add(1)), water);
    alpha = mix(alpha, max(float(1).sub(t), r.mul(0.7)), water);
  }

  const normal = normalize(cameraViewMatrix.mul(vec4(rot.mul(normalize(vec3(slope.x.negate(), 1, slope.y.negate()))), 0)).xyz);

  // The reflection (after glsl/water.ts waterReflection), on the lit colour `lit` and its cover `a`.
  const reflect = (out: N, directSpecular: N) => {
    const lit = out.rgb, a = out.a;
    const c = clamp(dot(normal, positionViewDirection), 0, 1), edge = float(1).sub(c);
    const fres = pow(edge, 5).mul(0.96).add(0.04);
    // (the mirror's picture at this point, bent by the ripples as in WebGL; then turned upside down, because a WebGPU
    // texture's first row is its top where a WebGL one's is its bottom: without this the lookup read the empty sky
    // half of the picture and the reflection came out blank, 2026-12-01)
    const ruv: N = reflUv.xy.div(reflUv.w).add(slope.mul(0.06));
    const rc = select(reflOn.greaterThan(0.5), texture(reflMap, vec2(ruv.x, float(1).sub(ruv.y))), vec4(0));
    const k = min(1, fres.mul(5)).mul(water).mul(contact.mul(-0.6).add(1));
    if (clearV <= 0) {
      // (stronger than Fresnel alone: under the stage's dark sky the lit plants are what the eye finds in the water)
      const refl = mix(sky, rc.rgb, rc.a);
      return vec4(mix(lit, lit.mul(0.7).add(refl), k), a);
    }
    // (a clear pool: only water's own Fresnel share of reflection and the lights' highlight lie where the bed shows
    // through, drawn as P / A over what is under it; the murky mix above is not applied, so `lit` is the GLSL's
    // undone light; the sky paler toward the horizon; the glint broken into patches by warped noise)
    const q = local.add(vec2(valueNoise(local.mul(3).add(time.mul(0.07))), valueNoise(local.mul(3).add(5.1))).mul(0.25));
    const fw = pow(edge, 5).mul(0.98).add(0.02), w = fw.mul(water), A = a.add(float(1).sub(a).mul(w));
    const g = smoothstep(0.45, 0.8, valueNoise(q.mul(7)).mul(0.65).add(valueNoise(q.mul(17).add(3.7)).mul(0.35)));
    const skyAt = (mix as N)((sky as N).mul(vec3(0.82, 0.88, 1)), (mix as N)(sky, vec3(dot(sky as N, vec3(0.3, 0.6, 0.1))), 0.35).mul(1.15), pow(edge, 3));
    const refl = mix(skyAt, rc.rgb, rc.a);
    const sheen = g.mul(0.025).mul(water).mul(smoothstep(0.3, 1.2, dot(slope, vec2(0.6, 0.8)).div(ripple.mul(0.04).add(1e-4))));
    const P = lit.mul(a).add(float(1).sub(a).mul(refl.mul(w).add(directSpecular.mul(g.mul(1.3).add(0.2))))).add(sheen);
    return vec4(P.div(max(A, 1e-3)), A);
  };

  const mat = new WaterMaterial(reflect);
  mat.setValues({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, envMapIntensity: 0.06 });
  mat.colorNode = vec4(rgb, alpha);
  mat.roughnessNode = mix(mix(0.42, 0.75, smoothstep(0, 0.5, m)), 0.035, water);
  mat.normalNode = normal;
  return withOutput(mat);
}

/** The node material that lays the reflection on after the lights (as the GLSL did before `opaque_fragment`). It
 * keeps hold of the lighting's direct specular term, which the clear pool's highlight needs on its own. */
class WaterMaterial extends MeshStandardNodeMaterial {
  private spec: N | null = null;
  constructor(private readonly reflectNode: (out: N, directSpecular: N) => N) { super(); }

  setupLighting(builder: NodeBuilder): N {
    const out = super.setupLighting(builder) as N & { isLightingContextNode?: boolean; aNode?: N };
    // (three.js returns the lighting context, plus the emissive term when there is one: find the context and make
    // its light store now, so the reflection can read the direct specular from it after the lights have run)
    const ctx = (out.isLightingContextNode ? out : (out.aNode as N & { isLightingContextNode?: boolean } | undefined)?.isLightingContextNode ? out.aNode : null) as
      (N & { _value?: { reflectedLight: { directSpecular: N } }; getContext(): { reflectedLight: { directSpecular: N } } }) | null;
    if (ctx) ctx._value = ctx._value ?? ctx.getContext();
    this.spec = ctx?._value?.reflectedLight.directSpecular ?? vec3(0);
    return out;
  }

  setupOutput(builder: NodeBuilder, outputNode: N): N {
    return super.setupOutput(builder, this.reflectNode(outputNode, this.spec ?? vec3(0)));
  }
}

/** The reflection's render target under WebGPU (a WebGLRenderTarget is the WebGL renderer's own kind). */
export function waterTarget(): THREE.RenderTarget {
  return new RenderTarget(1, 1, { depthBuffer: true });
}

/** The reflection's draw into its target: the materials kept linear for it (tsl/output.ts), as WebGL keeps a target. */
export function waterDraw(renderer: WebGPURenderer, scene: THREE.Object3D, camera: THREE.Camera): void {
  screenOutput.value = 0;
  try {
    renderer.render(scene, camera);
  } finally {
    screenOutput.value = 1;
  }
}

export const hooks: Partial<typeof gpuHooks> = { water: waterMaterial, waterTarget, waterDraw, ...underwater };
