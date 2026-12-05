// The moss layer of the bark (glsl/moss.ts) as WGSL, for the WebGPU bark (tsl/bark.ts). A line-for-line translation
// of this project's own GLSL; the method and its sources are written up at the top of glsl/moss.ts (value noise on the
// integer lattice after Perlin, "An Image Synthesizer", SIGGRAPH 1985; the velvet rim after Westin, Arvo and Torrance,
// "Predicting Reflectance Functions from Complex Surfaces", SIGGRAPH 1992).
//
// The text declares its uniforms as module-private variables (uMoss ...): the shader that includes it sets them once at
// the top of its fragment work from the material's uniforms (see bark-wgsl.ts, fwBark), so the translated functions
// read the same names as the GLSL did.

export const mossWGSL = /* wgsl */ `
var<private> uMoss: f32;
var<private> uMossH: f32;
var<private> uMossTone: f32;
var<private> uMossC: vec3f;
var<private> uMossDir: vec3f;
fn fwMh(p0: vec3f) -> f32 { var p = fract(p0 * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
fn fwMn(x: vec3f) -> f32 {
  let i = floor(x); var f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fwMh(i), fwMh(i + vec3f(1.0, 0.0, 0.0)), f.x), mix(fwMh(i + vec3f(0.0, 1.0, 0.0)), fwMh(i + vec3f(1.0, 1.0, 0.0)), f.x), f.y),
             mix(mix(fwMh(i + vec3f(0.0, 0.0, 1.0)), fwMh(i + vec3f(1.0, 0.0, 1.0)), f.x), mix(fwMh(i + vec3f(0.0, 1.0, 1.0)), fwMh(i + 1.0), f.x), f.y), f.z);
}
fn mossMask(p: vec3f, n: vec3f, cav: f32) -> f32 {
  if (uMoss <= 0.0) { return 0.0; }
  let big = fwMn(p * 1.6) * 0.6 + fwMn(p * 4.3 + 3.0) * 0.4;
  let fray = fwMn(p * 19.0) * 0.6 + fwMn(p * 47.0) * 0.4;
  let m = uMoss * 1.8 - 1.05 + 0.5 * n.y + 0.4 * dot(n, uMossDir) + 0.4 * (1.0 - smoothstep(0.0, uMossH, p.y)) + 0.4 * cav + (big - 0.5) * 1.5 + (fray - 0.5) * 0.5;
  return smoothstep(0.0, 0.2, m);
}
fn mossColour(p: vec3f, m: f32, vz: f32) -> vec3f {
  let a = fwMn(p * 8.0);
  let dry = fwMn(p * 3.7 + 5.0);
  let tip = fwMn(p * 150.0) * 0.6 + fwMn(p * 37.0) * 0.4;
  let b = fwMn(p * 23.0);
  var c = uMossC * mix(0.65, 1.9, a * 0.7 + b * 0.3) * mix(vec3f(1.0), vec3f(1.25, 1.1, 0.7), smoothstep(0.55, 0.9, b));
  c = mix(c, c * vec3f(1.7, 1.5, 0.5) + vec3f(0.012, 0.012, 0.0), smoothstep(0.45, 0.85, tip + 0.25 * uMossTone) * (0.4 + 0.5 * uMossTone));
  c = mix(c, vec3f(0.085, 0.06, 0.03) * (0.7 + 0.6 * a), smoothstep(0.68, 0.84, dry) * 0.35);
  c *= 1.0 + 0.6 * (1.0 - smoothstep(0.0, 0.6, m)) * vec3f(1.0, 1.1, 0.4);
  return c + (c * 0.6 + uMossC * vec3f(0.3, 0.45, 0.12)) * 1.4 * pow(1.0 - clamp(vz, 0.0, 1.0), 3.0);
}
`;
