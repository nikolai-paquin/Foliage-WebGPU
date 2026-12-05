// The small shared chunks the skin and solid materials need, as TSL: the grit noise and relief (glsl/grit.ts), the
// snow (glsl/snow.ts), the moss (glsl/moss.ts), the mesh's occlusion (glsl/leaf.ts, occlusionFragment), and the
// standard node material with a hook after the lights, where the classic shaders scale `reflectedLight`.
// (also in tsl/leaf.ts / tsl/bark.ts / tsl/moss.ts: to be merged once those land; kept private here so no piece waits)
// Translated from this project's own GLSL; the methods are the ones cited there:
//  - value noise on the integer lattice and its fractal sum (Perlin, "An Image Synthesizer", SIGGRAPH 1985);
//  - detail faded as it shrinks toward a pixel (Norton, Rockwood and Skolmoski, "Clamping", SIGGRAPH 1982);
//  - a height turned into a normal by its screen-space gradient (Mikkelsen, "Bump Mapping Unparametrized Surfaces on
//    the GPU", 2010), and a tilt along the surface's uv found from screen derivatives (Schüler, "Normal Mapping without
//    Precomputed Tangents", ShaderX5, 2006);
//  - snow by the surface's slope (Fearing, "Computer Modelling of Fallen Snow", SIGGRAPH 2000; Warren, "Optical
//    Properties of Snow", 1982 for its colour);
//  - moss's velvet rim (Westin, Arvo and Torrance, "Predicting Reflectance Functions from Complex Surfaces", 1992).
// Written for this project; no code copied.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as TSL from 'three/tsl';
// (TSL's typings do not follow chained arithmetic on nodes well enough to be worth fighting: its functions are taken
// loosely typed here)
const {
  Fn, float, vec3, floor, fract, mix, smoothstep, dFdx, dFdy, cross, dot, abs, sign, normalize, positionView, inverseSqrt, max, pow, clamp, uniform,
} = TSL as any;
import { InstancedInterleavedBuffer, InterleavedBufferAttribute, MeshStandardNodeMaterial, PhysicalLightingModel } from 'three/webgpu';
import { buffer, instanceIndex, instancedBufferAttribute, varying } from 'three/tsl';
import { Color, Vector3 } from 'three';
import { mossAmount, type Recipe } from '@foliage/core';

/** A TSL node, loosely typed: three's TSL typings do not follow chained arithmetic well enough to be worth fighting. */
export type N = any;

/** A TSL function emitted once as a real shader function (not inlined at every call). */
export const fnl = (name: string, type: string, inputs: [string, string][], body: (a: N[]) => N): ((...a: N[]) => N) =>
  (Fn as any)(body).setLayout({ name, type, inputs: inputs.map(([n, t]) => ({ name: n, type: t })) });

/** A constant vec3 from a number triple. */
export const v3 = (x: number, y: number, z: number): N => vec3(x, y, z);
/** A colour (hex, sRGB) as a linear vec3, as three's Color keeps it. */
export const lin = (hex: string | undefined, fallback: string): N => { const c = new Color(hex ?? fallback); return vec3(c.r, c.g, c.b); };

/** fwHash: a hash of a lattice point, 0..1. */
export const fwHash = fnl('fwsHash', 'float', [['p', 'vec3']], ([p0]) => {
  const p = fract(p0.mul(0.3183099).add(0.1)).mul(17.0).toVar();
  return fract(p.x.mul(p.y).mul(p.z).mul(p.x.add(p.y).add(p.z)));
});

/** fwNoise: value noise, 0..1. */
export const fwNoise = fnl('fwsNoise', 'float', [['x', 'vec3']], ([x]) => {
  const i = floor(x).toVar(), f0 = fract(x).toVar(), f = f0.mul(f0).mul(f0.mul(-2.0).add(3.0)).toVar();
  const h = (a: number, b: number, c: number) => fwHash(i.add(vec3(a, b, c)));
  return mix(
    mix(mix(h(0, 0, 0), h(1, 0, 0), f.x), mix(h(0, 1, 0), h(1, 1, 0), f.x), f.y),
    mix(mix(h(0, 0, 1), h(1, 0, 1), f.x), mix(h(0, 1, 1), h(1, 1, 1), f.x), f.y), f.z);
});

/** fwFbm: four octaves of fwNoise, 0..1. */
export const fwFbm = fnl('fwsFbm', 'float', [['p', 'vec3']], ([p0]) => {
  let p: N = p0, s: N = float(0), a = 0.5;
  for (let i = 0; i < 4; i++) { s = s.add(fwNoise(p).mul(a)); p = p.mul(2.03).add(7.1); a *= 0.5; }
  return s.div(0.9375);
});

/** fwFade: 1 while a coordinate's features span a few pixels, 0 once they shrink toward one. */
export const fwFade = (w: N): N => float(1.0).sub(smoothstep(0.2, 0.55, w));

/** fwBump: the view normal `n` under a height `h` (Mikkelsen 2010). */
export const fwBump = (n: N, h: N): N => {
  const a = dFdx(positionView), b = dFdy(positionView), r1 = cross(b, n).toVar(), r2 = cross(n, a).toVar();
  const det = dot(a, r1).toVar();
  return normalize(abs(det).mul(n).sub(sign(det).mul(dFdx(h).mul(r1).add(dFdy(h).mul(r2)))));
};

/** fwTilt: the view normal `n` tilted by slopes `s` along the surface's uv directions (Schüler 2006). */
export const fwTilt = (n: N, uv: N, s: [N, N]): N => {
  const a = dFdx(positionView).negate(), b = dFdy(positionView).negate(), bp = cross(b, n).toVar(), ap = cross(n, a).toVar();
  const c = dFdx(uv).toVar(), d = dFdy(uv).toVar();
  const t = bp.mul(c.x).add(ap.mul(d.x)).toVar(), u = bp.mul(c.y).add(ap.mul(d.y)).toVar();
  return normalize(n.add(t.mul(inverseSqrt(max(dot(t, t), 1e-24)).mul(s[0]))).add(u.mul(inverseSqrt(max(dot(u, u), 1e-24)).mul(s[1]))));
};

/** Snow (glsl/snow.ts): its cover `s` from the world normal's up and a noise, and laid on colour, roughness and emission.
 * Returns [colour, roughness, emission factor]. */
export function snowLay(amount: number, up: N, n: N, c: N, r: N): [N, N, N] {
  const u = Math.min(1, amount), k = smoothstepJ(0.6, 1, u), t = (0.92 + (0.42 - 0.92) * u) - 0.25 * k;
  const s = smoothstep(t - 0.08, t + 0.12, up.add(n.sub(0.5).mul(0.8 * (1 - 0.5 * k)))).mul(smoothstepJ(0, 0.3, u)).toVar();
  const sc = v3(0.46, 0.49, 0.54).mul(n.mul(0.35).add(0.8)).mul(mix(v3(0.7, 0.8, 1.0), vec3(1.12), smoothstep(0.6, 1.0, s)));
  return [mix(c, sc, s), mix(r, 0.85, s), float(1).sub(smoothstep(0.4, 1.0, s).mul(0.7))];
}
/** smoothstep on plain numbers, for what the classic shaders reckon from constants. */
export const smoothstepJ = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The moss layer (glsl/moss.ts) for a recipe: mask and colour, its uniforms in `u`. */
export function mossNodes(recipe: Recipe) {
  const su = recipe.surface as Recipe['surface'], ang = ((su.mossSide ?? 0) * Math.PI) / 180;
  const u = {
    moss: uniform(mossAmount(recipe)), h: uniform(su.mossHeight ?? 2), tone: uniform(su.mossTone ?? 0.4),
    c: lin(su.mossColour, '#2f401b'), dir: uniform(new Vector3(Math.sin(ang), 0, -Math.cos(ang))),
  };
  const amount = mossAmount(recipe);
  const mask = (p: N, n: N, cav: N): N => {
    if (amount <= 0) return float(0);
    const big = fwNoise(p.mul(1.6)).mul(0.6).add(fwNoise(p.mul(4.3).add(3.0)).mul(0.4));
    const fray = fwNoise(p.mul(19.0)).mul(0.6).add(fwNoise(p.mul(47.0)).mul(0.4));
    const m = u.moss.mul(1.8).sub(1.05).add(n.y.mul(0.5)).add(dot(n, u.dir).mul(0.4)).add(float(1).sub(smoothstep(0.0, u.h, p.y)).mul(0.4))
      .add(float(cav).mul(0.4)).add(big.sub(0.5).mul(1.5)).add(fray.sub(0.5).mul(0.5));
    return smoothstep(0.0, 0.2, m);
  };
  const colour = (p: N, m: N, vz: N): N => {
    const a = fwNoise(p.mul(8.0)).toVar(), dry = fwNoise(p.mul(3.7).add(5.0)), tip = fwNoise(p.mul(150.0)).mul(0.6).add(fwNoise(p.mul(37.0)).mul(0.4));
    const b = fwNoise(p.mul(23.0)).toVar();
    const c = u.c.mul(mix(0.65, 1.9, a.mul(0.7).add(b.mul(0.3)))).mul(mix(vec3(1.0), v3(1.25, 1.1, 0.7), smoothstep(0.55, 0.9, b))).toVar();
    c.assign(mix(c, c.mul(v3(1.7, 1.5, 0.5)).add(v3(0.012, 0.012, 0.0)), smoothstep(0.45, 0.85, tip.add(u.tone.mul(0.25))).mul(u.tone.mul(0.5).add(0.4))));
    c.assign(mix(c, v3(0.085, 0.06, 0.03).mul(a.mul(0.6).add(0.7)), smoothstep(0.68, 0.84, dry).mul(0.35)));
    c.mulAssign(float(1).add(float(1).sub(smoothstep(0.0, 0.6, m)).mul(0.6).mul(v3(1.0, 1.1, 0.4))));
    return c.add(c.mul(0.6).add(u.c.mul(v3(0.3, 0.45, 0.12))).mul(1.4).mul(pow(float(1).sub(clamp(vz, 0.0, 1.0)), 3.0)));
  };
  return { mask, colour, dir: u.dir, on: amount > 0 };
}

/** What a material does to the light once it is all in (direct and indirect, diffuse and specular), as the classic
 * shaders do between `lights_fragment_end` and `aomap_fragment`: the mesh's occlusion, the shade under a cap. */
export type AfterLight = (light: { directDiffuse: N; directSpecular: N; indirectDiffuse: N; indirectSpecular: N }) => void;

class FwLightingModel extends PhysicalLightingModel {
  constructor(private readonly after: AfterLight) { super(); }
  indirect(builder: N) {
    super.indirect(builder);
    this.after(builder.context.reflectedLight);
  }
}

/** A standard node material whose light is passed through `after` once it is all in, and whose colour is `fwSurface`.
 * (The surface is not set as `colorNode`: WebGPU's shadow pass builds a material's colorNode for its alpha, so the
 * whole pattern, noise and all, would run again in every shadow map for an alpha of 1. Kept out of colorNode, the
 * shadow pass draws the plain depth, as the classic materials' default depth material did.) */
export class FwStandardMaterial extends MeshStandardNodeMaterial {
  fwAfterLight: AfterLight | null = null;
  fwSurface: N = null;
  setupDiffuseColor(builder: N) {
    const before = this.colorNode;
    if (this.fwSurface) this.colorNode = this.fwSurface;
    try { (MeshStandardNodeMaterial.prototype as N).setupDiffuseColor.call(this, builder); } finally { this.colorNode = before; }
  }
  setupLightingModel() {
    const after = this.fwAfterLight;
    return after ? new FwLightingModel(after) : new PhysicalLightingModel();
  }
}

/** The occlusion (glsl/leaf.ts, occlusionFragment): sky light and direct light darkened inside by the mesh's occlusion. */
export const occlusionLight = (occ: N): AfterLight => (l) => {
  const o = clamp(occ, 0.0, 1.0).toVar(), ambient = mix(0.15, 1.0, o.mul(o)).toVar();
  l.indirectDiffuse.mulAssign(ambient);
  l.indirectSpecular.mulAssign(ambient);
  l.directDiffuse.mulAssign(mix(0.45, 1.0, o));
  l.directSpecular.mulAssign(mix(0.2, 1.0, o));
};

/** Where the instance being drawn stands (its matrix's last column, the classic shaders' `instanceMatrix[3].xyz`), passed
 * to the fragment stage; (0, 0, 0) on a mesh that is not instanced. Read as three.js reads the matrices (Instance.js):
 * from a uniform buffer by instance index when they fit in one, else from the matrix's last column as one more vertex
 * attribute (one input, not the four three.js's own fallback takes, so a material stays within WebGPU's 16). */
export const instanceOrigin = (): N => varying((Fn as any)((builder: any) => {
  const mesh = builder.object;
  if (!mesh?.isInstancedMesh || !mesh.instanceMatrix) return vec3(0);
  const im = mesh.instanceMatrix, n = Math.max(im.count, 1);
  if (n * 64 <= builder.getUniformBufferLimit()) return (buffer(im.array, 'mat4', n) as any).element(instanceIndex).element(3).xyz;
  return (instancedBufferAttribute(new InterleavedBufferAttribute(new InstancedInterleavedBuffer(im.array, 16, 1), 4, 12) as never) as any).xyz;
})(), 'fwsInstanceOrigin');
