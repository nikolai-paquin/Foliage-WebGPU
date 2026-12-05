// Surface grit: one small GLSL chunk shared by the leaf, blade, petal, skin and solid materials, so that no surface
// reads as smooth plastic. Written for this project; no code copied.
//
//  - Value noise on the integer lattice, smoothly interpolated (Perlin, "An Image Synthesizer", SIGGRAPH 1985), and
//    its fractal sum: the mottling, matte patches and pores.
//  - Detail fades out as its features shrink toward a pixel, judged by the screen-space derivatives of the pattern's
//    own coordinate: band-limiting by clamping (Norton, Rockwood and Skolmoski, "Clamping: A Method of Antialiasing
//    Textured Surfaces by Bandwidth Limiting in Object Space", SIGGRAPH 1982), so fine grit never shimmers far off.
//  - Relief as a tilt of the normal along the surface's own uv directions, the directions found per pixel from the
//    screen-space derivatives of position and uv (Schüler, "Normal Mapping without Precomputed Tangents", ShaderX5,
//    2006): blades, petals and skins have no normal map and need none.
//  - Or relief as a height in the surface's own units, turned into a normal by its screen-space gradient (Mikkelsen,
//    "Bump Mapping Unparametrized Surfaces on the GPU", 2010): fwBump, for stone, wood, fungi and skins.
//  - Fuzz: a soft rim that brightens toward grazing view, the look of a velvety or hairy surface (Koenderink and Pont,
//    "The Secret of Velvety Skin", Machine Vision and Applications, 2003), in place of a sharp highlight.
// (no comments inside the GLSL: they would ship in the bundle)

/** After `#include <common>`: fwHash, fwNoise (0..1), fwFbm (four octaves), fwFade (1 while a coordinate's features
 * span a few pixels, 0 once they shrink toward one), fwTilt (the normal tilted by slopes along u and v), fwBump (the normal under a height) and fwRim. */
export const gritPars = /* glsl */ `
float fwHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fwNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fwHash(i), fwHash(i + vec3(1, 0, 0)), f.x), mix(fwHash(i + vec3(0, 1, 0)), fwHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(fwHash(i + vec3(0, 0, 1)), fwHash(i + vec3(1, 0, 1)), f.x), mix(fwHash(i + vec3(0, 1, 1)), fwHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fwFbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * fwNoise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s / 0.9375; }
float fwFade(float w) { return 1.0 - smoothstep(0.2, 0.55, w); }
vec3 fwTilt(vec3 n, vec2 uv, vec2 s) {
  vec3 a = dFdx(vViewPosition), b = dFdy(vViewPosition), bp = cross(b, n), ap = cross(n, a);
  vec2 c = dFdx(uv), d = dFdy(uv);
  vec3 t = bp * c.x + ap * d.x, u = bp * c.y + ap * d.y;
  return normalize(n + t * (s.x * inversesqrt(max(dot(t, t), 1e-24))) + u * (s.y * inversesqrt(max(dot(u, u), 1e-24))));
}
vec3 fwBump(vec3 n, float h) {
  vec3 a = dFdx(-vViewPosition), b = dFdy(-vViewPosition), r1 = cross(b, n), r2 = cross(n, a);
  float det = dot(a, r1);
  return normalize(abs(det) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
float fwRim(vec3 n, vec3 v) { float c = 1.0 - abs(dot(n, v)); return c * c * c; }
`;
