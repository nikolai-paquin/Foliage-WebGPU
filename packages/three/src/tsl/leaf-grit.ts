// Surface grit as TSL: a translation of this project's GLSL in glsl/grit.ts (fwHash, fwNoise, fwFade, fwTilt, fwRim),
// for the leaf, blade and petal materials.
//  - Value noise on the integer lattice, smoothly interpolated (Perlin, "An Image Synthesizer", SIGGRAPH 1985).
//  - Detail faded as its features shrink toward a pixel (Norton, Rockwood and Skolmoski, "Clamping: A Method of
//    Antialiasing Textured Surfaces by Bandwidth Limiting in Object Space", SIGGRAPH 1982).
//  - Relief as a tilt of the normal along the uv directions found from screen derivatives (Schüler, "Normal Mapping
//    without Precomputed Tangents", ShaderX5, 2006).
//  - The velvet rim (Koenderink and Pont, "The Secret of Velvety Skin", Machine Vision and Applications, 2003).
import * as TSL from 'three/tsl';
// (three's TSL typings are stricter than the shader: the nodes here are used loosely, as in the GLSL they translate)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { abs, dFdx, dFdy, dot, floor, fract, inverseSqrt, max, mix, normalize, positionView, smoothstep, vec3, cross } = TSL as any;

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;

export const fwHash = (p0: N): N => {
  const p = fract(p0.mul(0.3183099).add(0.1)).mul(17);
  return fract(p.x.mul(p.y).mul(p.z).mul(p.x.add(p.y).add(p.z)));
};

/** Value noise, 0..1. */
export const fwNoise = (x: N): N => {
  const i = floor(x), f0 = fract(x);
  const f = f0.mul(f0).mul(f0.mul(-2).add(3));
  const h = (a: number, b: number, c: number) => fwHash(i.add(vec3(a, b, c)));
  return mix(
    mix(mix(h(0, 0, 0), h(1, 0, 0), f.x), mix(h(0, 1, 0), h(1, 1, 0), f.x), f.y),
    mix(mix(h(0, 0, 1), h(1, 0, 1), f.x), mix(h(0, 1, 1), h(1, 1, 1), f.x), f.y), f.z);
};

/** 1 while a coordinate's features span a few pixels, 0 once they shrink toward one. */
export const fwFade = (w: N): N => smoothstep(0.2, 0.55, w).oneMinus();

/** The view-space normal `n` tilted by slopes `s` along the surface's u and v (from screen derivatives). */
export const fwTilt = (n: N, uvn: N, s: N): N => {
  const vv = positionView.negate(); // (vViewPosition)
  const a = dFdx(vv), b = dFdy(vv);
  const bp = cross(b, n), ap = cross(n, a);
  const c = dFdx(uvn), d = dFdy(uvn);
  const t = bp.mul(c.x).add(ap.mul(d.x)), u = bp.mul(c.y).add(ap.mul(d.y));
  return normalize(n.add(t.mul(s.x.mul(inverseSqrt(max(dot(t, t), 1e-24))))).add(u.mul(s.y.mul(inverseSqrt(max(dot(u, u), 1e-24))))));
};

/** The soft rim toward grazing view. */
export const fwRim = (n: N, v: N): N => {
  const c = abs(dot(n, v)).oneMinus();
  return c.mul(c).mul(c);
};
