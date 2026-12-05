// The bark's fragment work (glsl/bark.ts) as WGSL, for the WebGPU bark material (tsl/bark.ts). A line-for-line
// translation of this project's own GLSL, in the same order and with the same names, so the two can be read side by
// side; the reasons for every line are in the comments of glsl/bark.ts and are not repeated here. Its methods and
// their sources (as cited there): Worley's cellular basis (Worley, "A Cellular Texture Basis Function", SIGGRAPH
// 1996); ridged noise after Musgrave (Ebert, Musgrave, Peachey, Perlin and Worley, "Texturing and Modeling: A
// Procedural Approach", 3rd ed., 2003, ch. 16); value noise (Perlin, "An Image Synthesizer", SIGGRAPH 1985); the
// pcg2d hash (Jarzynski and Olano, "Hash Functions for GPU Rendering", JCGT 9(3), 2020); parallax occlusion mapping
// (Policarpo, Oliveira and Comba, "Real-Time Relief Mapping on Arbitrary Polygonal Surfaces", I3D 2005; Tatarchuk,
// "Dynamic Parallax Occlusion Mapping with Approximate Soft Shadows", I3D 2006; Welsh, "Parallax Mapping with Offset
// Limiting", 2004); the surface-gradient normal (Mikkelsen, "Bump Mapping Unparametrized Surfaces on the GPU", 2010);
// hex-tiling of the scans (Heitz and Neyret, HPG 2018; Mikkelsen, "Practical Real-Time Hex-Tiling", JCGT 11(3),
// 2022); interleaved gradient noise (Jimenez, SIGGRAPH 2014); snow (Fearing, "Computer Modelling of Fallen Snow",
// SIGGRAPH 2000; Warren, "Optical Properties of Snow", 1982).
//
// What changes in the translation, and why:
//  - GLSL's globals become module-private variables (var<private>), uniforms and varyings too: fwBark, the function
//    the material calls, copies its arguments into them first, so the body reads the GLSL's own names.
//  - `out` parameters become private variables (barkSurface's gSfH, gSfN, gSfSd; scanH1's gSWt; tilesAt returns a
//    struct). The scan's textures cannot live in module variables in WGSL, so they are passed down as parameters
//    (TP declares them, TA passes them on; both empty without a scan).
//  - The ternary becomes select (both sides are pure here, so evaluating both changes nothing), mod becomes fwMod
//    (GLSL's floor-based mod, not WGSL's truncated %), pow(x, 2) a product (WGSL's pow of a negative is NaN), and the
//    two smoothsteps with falling edges fwSr (the same formula, written out).
//  - The derivatives (dpdx, fwidth) are taken at the top level of fwBarkImpl, as in the GLSL; WGSL's uniformity rule
//    cannot prove that, so that one function carries @diagnostic(off, derivative_uniformity).
//  - The bark's lights (glsl/bark.ts barkLight, barkLights) are the lighting model's (tsl/bark.ts), which asks
//    fwBarkS for each light's furrow shadow; the cavity (barkCavity) likewise reads fwBarkC.
//  - The scan's colour map needs no conversion here: three.js uploads an sRGB picture as rgba8unorm-srgb under WebGPU,
//    so the sampler returns linear values, as WebGL's does.
//  - A log's own papery and charred parts (glsl/log-bark.ts, spliced into the GLSL text by the add-on) are here under
//    #ifdef FW_LOG beside the tree's (lenticels after Esau, "Anatomy of Seed Plants", 2nd ed., 1977, ch. 15; ash in the
//    cracks after Babrauskas, "Ignition Handbook", 2003), so a log's program differs from a tree's only where the GLSL's does.
//  - gZ stays (0), as the loops' bounds were written with it; under WebGPU it changes nothing.

import { mossWGSL } from './moss';

const noise = /* wgsl */ `
fn fwMod(x: f32, y: f32) -> f32 { return x - y * floor(x / y); }
fn fwSr(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
fn fwU(v0: vec2u) -> u32 {
  var v = v0 * 1664525u + 1013904223u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> vec2u(16u);
  v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> vec2u(16u); return v.x ^ v.y;
}
fn fwC(c: vec2f, per: f32) -> u32 { return fwU(vec2u(vec2i(vec2f(fwMod(c.x, per), c.y)) + vec2i(8192))); }
fn fwH(c: vec2f, per: f32) -> f32 { return f32(fwC(c, per)) / 4294967296.0; }
fn fwH2(c: vec2f, per: f32) -> vec2f { let h = fwC(c, per); return vec2f(f32(h & 65535u), f32(h >> 16u)) / 65536.0; }
fn fwN(p: vec2f, per: f32) -> f32 {
  let i = floor(p); var f = p - i; f *= f * (3.0 - 2.0 * f);
  return mix(mix(fwH(i, per), fwH(i + vec2f(1.0, 0.0), per), f.x), mix(fwH(i + vec2f(0.0, 1.0), per), fwH(i + 1.0, per), f.x), f.y);
}
var<private> gVn: vec2f;
var<private> gVid2: f32;
var<private> gId2: f32;
var<private> gW: f32;
var<private> gVd: f32;
fn fwV(p: vec2f, per: f32, jit: f32) -> vec4f {
  let i = floor(p); let f = p - i; var a = vec2f(9.0); var b = vec2f(9.0);
  var d1 = 99.0; var d2 = 99.0; var id = 0.0; var id2 = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let g = vec2f(f32(x), f32(y)); let h = fwH2(i + g, per); let r = g + 0.5 + jit * (h - 0.5) - f;
      let d = dot(r, r);
      if (d < d1) { d2 = d1; b = a; id2 = id; d1 = d; a = r; id = h.x; } else if (d < d2) { d2 = d; b = r; id2 = h.x; }
    }
  }
  gVn = a; gVid2 = id2;
  let n = normalize(b - a);
  gVd = n.y;
  return vec4f(dot(0.5 * (a + b), n), sqrt(d1), id, abs(n.y));
}
var<private> gK: f32;
var<private> gFp: f32;
var<private> gY: f32;
var<private> gId: f32;
var<private> gEdge: f32;
var<private> gEdge2: f32;
var<private> gMark: f32;
var<private> gLip: f32;
var<private> gUnder: f32;
var<private> gLich: f32;
var<private> gRho: f32;
var<private> gBarkD1: vec2f;
var<private> gBarkD2: vec2f;
var<private> gBarkQ0: vec2f;
var<private> gBarkRg: f32;
var<private> gTileX: f32;
var<private> gTileY: f32;
var<private> gBarkDn: f32;
var<private> gBarkL: f32;
var<private> gJs: f32 = 1.0;
var<private> gChv: f32;
fn fwF(f: f32) -> f32 { return 1.0 - smoothstep(0.3, 0.6, gFp * f); }
`;

const scan = /* wgsl */ `
var<private> gSBa: vec3f;
var<private> gSBc: vec3f;
var<private> gSW: vec3f;
var<private> gSWt: vec3f;
var<private> gSX: f32;
var<private> gSA0: vec2f;
var<private> gSA1: vec2f;
var<private> gSA2: vec2f;
var<private> gSC0: vec2f;
var<private> gSC1: vec2f;
var<private> gSC2: vec2f;
var<private> gSo0: vec2f;
var<private> gSo1: vec2f;
var<private> gSo2: vec2f;
var<private> gSdx: vec2f;
var<private> gSdy: vec2f;
var<private> gSq: vec2f;
var<private> gSd: vec2f;
var<private> gSm: f32;
fn scanO(v: vec2f, per: f32) -> vec2f { return fwH2(v, per) - vec2f(floor(v.x / per) * 0.5 * per * gSX, 0.0); }
struct FwTiles { B: vec3f, o0: vec2f, o1: vec2f, o2: vec2f }
fn tilesAt(p: vec2f, per: f32) -> FwTiles {
  let s = vec2f(p.x - 0.57735027 * p.y, 1.15470054 * p.y); let b = floor(s); let f = s - b;
  var v1: vec2f; var v2: vec2f; var v3: vec2f; var B: vec3f;
  let z = 1.0 - f.x - f.y;
  if (z > 0.0) { B = vec3f(z, f.y, f.x); v1 = b; v2 = b + vec2f(0.0, 1.0); v3 = b + vec2f(1.0, 0.0); }
  else { B = vec3f(-z, 1.0 - f.y, 1.0 - f.x); v1 = b + 1.0; v2 = b + vec2f(1.0, 0.0); v3 = b + vec2f(0.0, 1.0); }
  B *= B * B;
  return FwTiles(B, scanO(v1, per), scanO(v2, per), scanO(v3, per));
}
fn scanTiles(q: vec2f) {
  gSm = clamp((log2(max(gRho, 1.0)) - 0.4) * 1.4, 0.0, 3.0);
  let s = exp2(floor(gSm));
  let a = tilesAt(vec2f(q.x * s, q.y) * 2.0, 2.0 * gK * s); gSBa = a.B; gSA0 = a.o0; gSA1 = a.o1; gSA2 = a.o2;
  let c = tilesAt(vec2f(q.x * s * 2.0, q.y) * 2.0, 4.0 * gK * s); gSBc = c.B; gSC0 = c.o0; gSC1 = c.o1; gSC2 = c.o2;
}
fn scanH1(p: vec2f, d: vec2f, B: vec3f, o0: vec2f, o1: vec2f, o2: vec2f TP) -> f32 {
  let dx = gSdx * d; let dy = gSdy * d;
  let h = vec3f(textureSampleGrad(tD, sS, p + o0, dx, dy).r, textureSampleGrad(tD, sS, p + o1, dx, dy).r, textureSampleGrad(tD, sS, p + o2, dx, dy).r);
  var W = B * exp2(14.0 * (h - max(max(h.x, h.y), h.z)));
  W /= W.x + W.y + W.z;
  gSWt = W;
  return dot(W, h);
}
fn barkH(q: vec2f, lod: f32 TP) -> f32 {
  let s = exp2(floor(gSm)); let f = fract(gSm);
  gSd = vec2f(s * gSX, 1.0); gSq = q * gSd;
  var h = scanH1(gSq, gSd, gSBa, gSA0, gSA1, gSA2 TA); gSW = gSWt;
  gSo0 = gSA0; gSo1 = gSA1; gSo2 = gSA2;
  if (f > 0.02 && gSm < 3.0) {
    let d = vec2f(s * 2.0 * gSX, 1.0);
    let h2 = scanH1(q * d, d, gSBc, gSC0, gSC1, gSC2 TA);
    if (h2 + 0.6 * (f - 0.5) > h + 0.6 * (0.5 - f)) { h = h2; gSd = d; gSq = q * d; gSW = gSWt; gSo0 = gSC0; gSo1 = gSC1; gSo2 = gSC2; }
  }
  return h;
}
fn scanRead(t: texture_2d<f32>, sS: sampler) -> vec4f {
  let dx = gSdx * gSd; let dy = gSdy * gSd;
  return gSW.x * textureSampleGrad(t, sS, gSq + gSo0, dx, dy) + gSW.y * textureSampleGrad(t, sS, gSq + gSo1, dx, dy) + gSW.z * textureSampleGrad(t, sS, gSq + gSo2, dx, dy);
}
`;

const kinds = /* wgsl */ `
fn lichenAt(q: vec2f, h: f32) -> f32 {
  if (uLichen <= 0.0) { return 0.0; }
  let n = 0.6 * fwN(q * vec2f(7.0, 2.6) + 3.0, 7.0 * gK) + 0.4 * fwN(q * vec2f(16.0, 6.0) + 11.0, 16.0 * gK);
  let s = fwV(q * vec2f(50.0, 36.0) + 5.0, 50.0 * gK, 0.9);
  let side = dot(normalize(vBarkObjN), vec3f(-0.55, 0.3, -0.78));
  return smoothstep(0.6, 0.625, n + 0.25 * uLichen + 0.1 * side + 0.06 * s.x - 0.12) * smoothstep(0.5, 0.72, h) * min(1.0, uLichen * 4.0) * mix(1.0, smoothstep(0.3, 0.45, fwN(q * vec2f(70.0, 50.0) + 2.0, 70.0 * gK)), fwF(70.0));
}
#ifdef FW_SKIN
var<private> gWd: f32;
var<private> gCr: f32;
#endif
#ifdef FW_SCAN
${scan}
#elif defined(FW_SKIN)
fn barkH(q: vec2f, lod: f32 TP) -> f32 {
  let K = gK; let L = gBarkL;
  gId = fwN(q * vec2f(2.0, 0.25), 2.0 * K); gEdge = 0.0; gMark = 0.0; gLip = 0.0; gUnder = 0.0; gLich = 0.0; gCr = 0.0;
  var h = 0.78 + 0.05 * (fwN(q * vec2f(3.0, 1.2), 3.0 * K) - 0.5);
  if (lod > 0.5) {
    let nx = max(1.0, floor(L / 0.14 + 0.5)); let ny = L / 0.009; let wn = 0.06;
    let n = fwN(q * vec2f(nx, ny), nx * K) + 0.1 * (fwN(q * vec2f(nx * 2.0, ny * 2.0) + 5.0, nx * 2.0 * K) - 0.5);
    let nm = max(1.0, floor(nx * 1.2 + 0.5)); let m = smoothstep(0.74 - 0.45 * gWd, 0.86 - 0.45 * gWd, fwN(q * vec2f(nm, ny * 0.4) + 7.0, nm * K));
    let wt = fwN(q * vec2f(nm * 2.0, ny * 0.6) + 19.0, nm * 2.0 * K);
    gCr = (1.0 - smoothstep(0.0, wn * (0.5 + wt), abs(n - 0.5))) * m * (0.35 + 0.9 * wt) * fwF(ny);
    h -= 0.18 * gCr;
  }
  return h;
}
fn barkTone(h: f32) -> vec3f {
  let g = vec3f(dot(uBarkMid, vec3f(0.3, 0.55, 0.15)));
  let c = mix(g * vec3f(0.86, 0.95, 0.8), g * vec3f(1.0, 1.0, 0.96), smoothstep(0.2, 0.8, gId)) * (0.9 + 0.2 * gId);
  return 0.72 * c * (1.0 - 0.08 * gCr);
}
#elif FW_BARK == 5
fn fwLv(id: f32) -> f32 { let t = fract(id * 4.73); return select(select(select(0.64, 0.5, t < 0.87), 0.85, t < 0.66), 0.9, t < 0.42); }
fn fwTone(id: f32) -> vec3f {
  let t = fract(id * 4.73);
  let grey = mix(uBarkMid, vec3f(dot(uBarkMid, vec3f(0.3, 0.55, 0.15))) * vec3f(0.92, 1.0, 0.88), 0.6) * 1.1;
  let c = select(select(select(uBarkAccent * vec3f(1.04, 0.84, 0.74), uBarkAccent, t < 0.87), grey, t < 0.66), uBarkMid, t < 0.42);
  return mix(c, 0.5 * (uBarkMid + uBarkAccent), 0.3);
}
var<private> gOld: f32;
fn barkH(q: vec2f, lod: f32 TP) -> f32 {
  let K = gK; let rb = 1.0 - smoothstep(0.1, 0.2, uBarkRough);
  var w = vec2f(fwN(q * vec2f(3.0, 1.2), 3.0 * K), fwN(q * vec2f(3.0, 1.2) + 17.0, 3.0 * K)) - 0.5;
  w += 0.4 * (vec2f(fwN(q * vec2f(9.0, 4.0) + 5.0, 9.0 * K), fwN(q * vec2f(9.0, 4.0) + 29.0, 9.0 * K)) - 0.5);
  let ra = 0.06 * (fwN(q * vec2f(26.0, 14.0), 26.0 * K) - 0.5) + 0.035 * fwF(70.0) * (fwN(q * vec2f(70.0, 40.0), 70.0 * K) - 0.5);
  let wa = max(0.03, 3.0 * gFp);
  let a = fwV(q * vec2f(5.0, mix(2.2, 0.7, rb)) + w * 1.3, 5.0 * K, 1.0);
  let a2 = gVid2; let ea = a.x + ra; let sa = smoothstep(0.0, wa, ea);
  var h = mix(0.5 * (fwLv(a.z) + fwLv(a2)), fwLv(a.z), sa);
  let big = mix(0.35, 0.8, rb);
  let g = fwV(q * vec2f(2.0, 0.8) + vec2f(0.0, 13.0) + w * 0.9, 2.0 * K, 1.0);
  let g2 = gVid2; let eg = g.x + ra;
  let tg = select(0.0, select(smoothstep(0.0, wa, eg), 1.0, g2 < big), g.z < big);
  h = mix(h, 1.0, tg);
  let b = fwV(q * vec2f(9.0, 5.0) + vec2f(0.0, 31.0) + w * 1.8, 9.0 * K, 1.0);
  let b2 = gVid2; let eb = b.x + 1.4 * ra; let yc = gY + gVn.y / 5.0 * vBarkCell; let fresh = mix(0.12, 0.4, smoothstep(1.0, 7.0, yc)) * (1.0 - rb);
  let tb = select(0.0, select(smoothstep(0.0, wa, eb), 1.0, b2 < fresh), b.z < fresh);
  h = mix(h, 0.4, tb);
  gId = a.z; gId2 = a2; gW = 0.5 + 0.5 * sa; gEdge = tb; gEdge2 = tg; gMark = 0.0; gLip = 0.0; gLich = 0.0;
  gOld = max(tg, smoothstep(0.82, 0.88, fwLv(a.z))) * (1.0 - tb);
  let ws = 6.0 * wa;
  gUnder = max(clamp(2.0 * (fwLv(a2) - fwLv(a.z)), 0.0, 1.0) * (1.0 - smoothstep(0.0, ws, ea)) * (1.0 - tg), tb * (1.0 - smoothstep(0.0, ws, eb))) * (1.0 - smoothstep(0.0, ws, eg) * tg);
  let eo = mix(ea, eg, tg);
  h += 0.06 * gOld * smoothstep(0.0, wa, eo) * (1.0 - smoothstep(wa, 3.5 * wa, eo));
  if (lod > 0.5) {
    h += fwF(30.0) * 0.02 * (fwN(q * vec2f(30.0, 14.0), 30.0 * K) - 0.5);
    let ck = 1.0 - smoothstep(0.0, 0.07, abs(fwN(q * vec2f(45.0, 3.0) + 9.0, 45.0 * K) - 0.5));
    h -= fwF(45.0) * 0.09 * gOld * ck;
    h += fwF(90.0) * 0.05 * gOld * (fwN(q * vec2f(90.0, 50.0), 90.0 * K) - 0.5);
    gLich = lichenAt(q, h);
  }
  return mix(0.85, h, fwF(8.0));
}
fn barkTone(h: f32) -> vec3f {
  let m = fwN(gBarkQ * vec2f(14.0, 6.0) + 3.0, 14.0 * gK); let sk = fwN(gBarkQ * vec2f(34.0, 2.0) + 21.0, 34.0 * gK);
  var c = mix(mix(fwTone(gId2), fwTone(gId), gW), mix(uBarkMid, vec3f(dot(uBarkMid, vec3f(0.3, 0.55, 0.15))), 0.35), gEdge2);
  c = mix(c, uBarkAccent * 1.06, gEdge);
  return c * (0.78 + 0.34 * m) * (0.85 + 0.3 * sk) * (1.0 - 0.25 * gOld * fwSr(0.8, 0.6, h));
}
#elif FW_BARK != 1 && FW_BARK != 2
#if FW_BARK == 6
#define FW_FX 9.0
#define FW_FY 3.0
#define FW_CC 0.0
#elif FW_BARK == 7
#define FW_FX 16.0
#define FW_FY 0.6
#define FW_CC 1.0
#define FW_SB 0.0
#define FW_DS 0.0
#define FW_WF 0.4
#else
#define FW_FX 14.0
#define FW_FY 1.6
#define FW_CC 0.3
#endif
#ifndef FW_SB
#define FW_SB 0.12
#endif
#ifndef FW_DS
#define FW_DS 0.7
#define FW_WF 0.15
#endif
fn barkH(q: vec2f, lod: f32 TP) -> f32 {
  let K = gK;
  var w = vec2f(fwN(q * vec2f(4.0, 0.8), 4.0 * K), fwN(q * vec2f(4.0, 0.8) + vec2f(0.0, 41.0), 4.0 * K)) - 0.5;
  w += 0.5 * (vec2f(fwN(q * vec2f(12.0, 2.4), 12.0 * K), fwN(q * vec2f(12.0, 2.4) + 13.0, 12.0 * K)) - 0.5);
  let p = vec2f(q.x * FW_FX + 3.0 * w.x, q.y * FW_FY + 0.6 * w.y);
  let r = fwV(p, FW_FX * K, 0.9);
  let wf = FW_WF + 0.1 * uBarkRough; let x = clamp(r.x / wf, 0.0, 1.0); var h = 1.0 - (1.0 - x) * (1.0 - x) * (1.0 - x);
  let r2 = fwV(vec2f(p.x * 2.0, p.y * 1.5 + 17.0), 2.0 * FW_FX * K, 0.85);
  h = min(h, 1.0 - FW_DS * smoothstep(0.45, 0.62, fwN(q * vec2f(5.0, 0.7) + 9.0, 5.0 * K)) * (1.0 - smoothstep(0.0, wf * 1.1, r2.x)));
  let fc = 3.0 + floor(4.0 * fract(r.z * 13.7)); let bandY = q.y * fc + r.z * 7.0 + 0.5 * w.x + 0.12 * fwN(q * vec2f(30.0, 4.0), 30.0 * K);
  let band = abs(fract(bandY) - 0.5) * 2.0; let seg = floor(bandY);
  let crown = smoothstep(0.5, 1.0, h);
  h -= crown * (0.6 * (1.0 - smoothstep(0.04, 0.12, 1.0 - band)) * step(FW_CC, fract(seg * 0.618 + r.z)) + FW_SB * (fract(seg * 0.37 + r.z * 3.1) - 0.5));
  gId = r.z; gEdge = fract(seg * 0.37 + r.z * 3.1); gMark = 0.0; gLip = 0.0; gUnder = 0.0; gLich = 0.0;
  if (lod > 0.5) {
    let n = fwN(q * vec2f(40.0, 12.0), 40.0 * K);
    h -= fwF(40.0) * (0.16 * crown + 0.05) * (FW_SB / 0.12) * (1.0 - abs(2.0 * n - 1.0));
    h += fwF(64.0) * 0.09 * (fwN(q * vec2f(64.0, 8.0), 64.0 * K) - 0.5);
    h += fwF(140.0) * 0.05 * (fwN(q * vec2f(140.0, 110.0), 140.0 * K) - 0.5);
    gLich = lichenAt(q, h);
    h += gLich * 0.05 * (0.6 + fwN(q * vec2f(90.0, 70.0), 90.0 * K));
  }
  return mix(0.6, 0.04 + 0.96 * h, fwF(16.0));
}
fn barkTone(h: f32) -> vec3f {
#if FW_BARK == 6
  let q = gBarkQ;
  var k = mix(uBarkDeep, uBarkMid, smoothstep(0.3, 0.85, h)) * (0.8 + 0.4 * fract(gId * 7.31));
#ifdef FW_LOG
  k = mix(k, vec3f(0.2, 0.19, 0.18), 0.9 * (1.0 - smoothstep(0.08, 0.35, h)) * smoothstep(0.5, 0.7, fwN(q * vec2f(6.0, 2.0) + 5.0, 6.0 * gK)));
#else
  k = mix(k, vec3f(0.2, 0.19, 0.18), max(1.0 - smoothstep(0.1, 0.25, h), smoothstep(0.88, 0.92, fwN(q * vec2f(40.0, 30.0), 40.0 * gK))) * smoothstep(0.5, 0.7, fwN(q * vec2f(6.0, 2.0) + 5.0, 6.0 * gK)));
#endif
  return mix(k, uBarkAccent * (0.6 + 0.6 * h), smoothstep(0.8, 0.84, fwN(q * vec2f(3.0, 1.0) + 9.0, 3.0 * gK)) * smoothstep(0.4, 0.7, h));
#else
  var c = mix(uBarkDeep * 0.6, uBarkMid, smoothstep(0.2, 0.68, h));
  c = mix(c, uBarkTop, smoothstep(0.66, 0.98, h));
  c *= 0.78 + 0.44 * fract(gId * 7.31) * (0.6 + 0.4 * gEdge);
  return mix(c, uBarkAccent * (0.7 + 0.5 * gEdge), smoothstep(0.6, 0.9, fract(gId * 3.7 + gEdge * 0.4)) * 0.55 * smoothstep(0.55, 0.9, h));
#endif
}
#elif FW_BARK == 1
fn barkH(q: vec2f, lod: f32 TP) -> f32 {
  let K = gK; let low = 1.0 - smoothstep(1.5, 6.0, gY);
  let w = vec2f(fwN(q * vec2f(6.0, 2.0), 6.0 * K), fwN(q * vec2f(6.0, 2.0) + vec2f(0.0, 23.0), 6.0 * K)) - 0.5;
  var h = 0.03 + 0.06 * fwN(q * vec2f(16.0, 6.0), 16.0 * K) - 0.03 * low; var win = -1.0; var up1 = 9.0; var up2 = 9.0;
  gId = 0.0; gEdge = 0.0; gMark = 1.0; gLip = 0.0; gUnder = 0.0; gLich = 0.0;
  for (var L = 0; L < 3; L++) {
    let fl = f32(L);
    let f = select(select(vec2f(5.0, 2.0), vec2f(3.0, 1.2), L == 1), vec2f(2.0, 0.8), L == 0);
    let p = q * f + vec2f(0.0, 37.0 * fl) + w * vec2f(1.3, 0.7) * (1.0 - 0.2 * fl);
    let v = fwV(p, f.x * K, 0.9);
    let e = v.x + select(0.0, 0.16 * (fwN(p * 5.0, 5.0 * f.x * K) - 0.5), L == 0 || lod > 0.5);
    let t = e - select(0.03, 0.06 + 0.08 * uBarkRough + 0.025 * low, L == 0);
    let on = L == 0 || (v.z < select(0.5 - 0.4 * low, 0.72 - 0.4 * low, L == 1) && win >= 0.0);
    if (on && t > 0.0) {
      let st = t * 6.0; let ph = 0.3 + 0.24 * fl + 0.04 * v.z + 0.06 * min(floor(st), 1.0);
      if (ph > h) { h = ph; win = fl; gId = v.z + fl; gEdge = smoothstep(0.75, 1.0, fract(st)) * step(st, 1.0); gMark = 0.0; gLip = (1.0 - smoothstep(0.0, 0.3, fract(st))) * step(st, 1.0); }
    }
    if (on && t <= 0.0) { if (L == 1) { up1 = -t; } if (L == 2) { up2 = -t; } }
  }
  gUnder = 1.0 - smoothstep(0.0, 0.07, select(select(9.0, up2, win < 1.5), min(up1, up2), win < 0.5));
  if (lod > 0.5) {
    h += fwF(40.0) * 0.03 * (fwN(q * vec2f(40.0, 16.0), 40.0 * K) - 0.5) * (1.0 - gMark);
    h += fwF(110.0) * 0.025 * (fwN(q * vec2f(110.0, 90.0), 110.0 * K) - 0.5);
    gLich = lichenAt(q, h);
    h += gLich * 0.04;
  }
  return mix(0.55, mix(0.5 + 0.5 * h, h, low), fwF(6.0));
}
fn barkTone(h: f32) -> vec3f {
  let r = fract(gId * 5.17); let layer = floor(gId); let low = 1.0 - smoothstep(1.5, 6.0, gY);
  var c = mix(uBarkDeep * 0.5, uBarkDeep * 1.6 + uBarkMid * 0.3, smoothstep(0.05, 0.4, h));
  c = mix(c, uBarkMid, smoothstep(0.4, 0.6, h));
  c = mix(c, uBarkTop, smoothstep(0.6, 0.95, h) * (0.4 + 0.6 * r) * (1.0 - 0.7 * low));
  c = mix(c, uBarkAccent * (0.6 + 0.5 * r), (1.0 - gMark) * smoothstep(0.7, 0.95, fract(gId * 2.3) + 0.1 * (2.0 - layer)) * 0.7);
  c *= 0.8 + 0.3 * r;
  c = mix(c, min(uBarkTop * 1.25, vec3f(1.0)), gLip * 0.3 * (1.0 - gMark));
  c = mix(c, vec3f(dot(c, vec3f(0.4, 0.4, 0.2))) * vec3f(1.08, 0.95, 0.86), low * 0.25 * smoothstep(0.35, 0.6, h));
  c *= 1.0 - 0.2 * low * (1.0 - smoothstep(0.08, 0.3, h));
  c = mix(c, uBarkAccent * (0.7 + 0.3 * r) * (0.8 + 0.3 * h), (1.0 - low) * 0.7);
  return c * (1.0 - 0.6 * gUnder) * (1.0 - 0.3 * gEdge);
}
#elif FW_BARK == 2
fn barkH(q: vec2f, lod: f32 TP) -> f32 {
  let K = gK;
  var h = 0.8 + 0.05 * (fwN(q * vec2f(3.0, 0.5), 3.0 * K) - 0.5);
  gId = fwN(q * vec2f(2.0, 0.7) + 5.0, 2.0 * K); gMark = 0.0; gLip = 0.0; gUnder = 0.0; gEdge = 0.0; gLich = 0.0;
#ifdef FW_LOG
  let gx = max(1.0, floor(uBarkScale * 25.0 + 0.5));
  let g = q * vec2f(gx, uBarkScale * 60.0); let i = floor(g);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let c = i + vec2f(f32(x), f32(y)); let hh = fwH2(c, gx * K);
      if (hh.x > 0.2 + 0.3 * smoothstep(0.3, 0.75, fwN(q * vec2f(2.0, 3.0) + 7.0, 2.0 * K))) { continue; }
      let d = g - c - vec2f(0.5, 0.25 + 0.5 * fract(hh.y * 7.1));
      let a = d.x / (0.2 + 0.45 * hh.y); let b = d.y / ((0.06 + 0.2 * hh.x) * max(0.25, 1.0 - a * a));
      let r = a * a + b * b + 0.4 * (fwN(g * vec2f(3.0, 2.0), 3.0 * gx * K) - 0.5); let dash = 1.0 - smoothstep(0.7, 1.0, r);
      gMark = max(gMark, dash);
      h += dash * (0.24 - 0.3 * (1.0 - smoothstep(0.0, 0.35, abs(b))));
    }
  }
#else
  let g = q * vec2f(6.0, 20.0); let i = floor(g);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let c = i + vec2f(f32(x), f32(y)); let hh = fwH2(c, 6.0 * K);
      if (hh.x > 0.05 + 0.6 * smoothstep(0.3, 0.75, fwN(q * vec2f(2.0, 3.0) + 7.0, 2.0 * K))) { continue; }
      let d = g - c - vec2f(0.5, 0.5);
      let a = d.x / (0.2 + 0.75 * hh.y); let b = d.y / ((0.13 + 0.9 * hh.x * hh.x) * max(0.25, 1.0 - a * a));
      let r = a * a + b * b + 0.5 * (fwN(g * vec2f(3.0, 2.0), 18.0 * K) - 0.5); let dash = 1.0 - smoothstep(0.7, 1.0, r);
      gMark = max(gMark, dash);
      h += dash * (0.24 - 0.3 * (1.0 - smoothstep(0.0, 0.35, abs(b))));
    }
  }
#endif
  let s = fwV(q * vec2f(1.5, 1.0) + vec2f(0.0, 61.0), 1.5 * K, 0.7);
  if (s.z < 0.62) {
    let d = -gVn / vec2f(1.5, 1.0);
    var rr = select(abs(d.x) / 0.2 + abs(d.y) / 0.13, abs(d.y + 0.5 * abs(d.x)) / (0.07 + 0.06 * s.z) + abs(d.x) / 0.34, s.z < 0.4);
    rr += 0.9 * (fwN(q * vec2f(16.0, 20.0), 16.0 * K) - 0.5) + 0.3 * (fwN(q * vec2f(50.0, 50.0), 50.0 * K) - 0.5);
    let scar = 1.0 - smoothstep(0.8, 1.0, rr);
    if (scar > 0.0) {
      let cr = fwV(q * vec2f(24.0, 10.0), 24.0 * K, 0.9);
      h = mix(h, 0.2 + 0.55 * smoothstep(0.0, 0.18, cr.x) + 0.15 * fwN(q * vec2f(60.0, 40.0), 60.0 * K), scar);
      gMark = max(gMark, scar);
    }
  }
#ifdef FW_LOG
  let px = max(1.0, floor(uBarkScale * 5.0 + 0.5));
  let pg = q * vec2f(px, uBarkScale * 3.0); let pi = floor(pg); let ph = fwH2(pi + vec2f(0.0, 300.0), px * K);
  if (ph.x < 0.25) {
    let d = (pg - pi - 0.5) / vec2f(px, uBarkScale * 3.0) * uBarkScale;
    let w = 0.04 + 0.05 * ph.y; let hg = 0.03 + 0.05 * fract(ph.y * 5.3);
    let ex = 1.0 - smoothstep(w - 0.008, w, abs(d.x) + 0.012 * fwN(q * vec2f(20.0, 3.0), 20.0 * K));
    let y = d.y + 0.006 * fwN(q * vec2f(30.0, 2.0), 30.0 * K);
    let lip = smoothstep(-0.002, 0.002, y) * (1.0 - smoothstep(0.008, 0.013, y));
    let gap = smoothstep(0.0, 0.008, y + hg + 0.02 * (fwN(q * vec2f(14.0, 6.0), 14.0 * K) - 0.5)) * (1.0 - smoothstep(-0.002, 0.0, y));
    h += ex * 0.25 * lip;
    h = mix(h, 0.5, ex * gap);
    gLip = ex * lip; gUnder = ex * gap * smoothstep(-0.012, -0.003, y); gEdge = ex * gap;
  }
#else
  let pg = q * vec2f(3.0, 7.0); let pi = floor(pg); let ph = fwH2(pi + vec2f(0.0, 300.0), 3.0 * K);
  if (ph.x < 0.55) {
    let d = (pg - pi - 0.5) / vec2f(3.0, 7.0);
    let ex = 1.0 - smoothstep(0.1 + 0.18 * ph.y, 0.12 + 0.18 * ph.y, abs(d.x) + 0.015 * fwN(q * vec2f(40.0, 3.0), 40.0 * K));
    let y = d.y + 0.006 * fwN(q * vec2f(30.0, 2.0), 30.0 * K);
    let lip = smoothstep(-0.002, 0.003, y) * (1.0 - smoothstep(0.004, 0.01, y)); let gap = smoothstep(-0.03, -0.022, y) * (1.0 - smoothstep(-0.004, -0.001, y));
    h += ex * 0.25 * lip;
    h = mix(h, 0.4, ex * gap);
    gLip = ex * lip; gUnder = ex * gap * smoothstep(-0.02, -0.004, y); gEdge = ex * gap;
  }
#endif
  let ang = q.x / K; let mw = q.y * gBarkL;
  let bv = fwV(vec2f(ang * 3.0, mw * 1.2 + 9.0), 3.0, 0.7);
  let bm = -gVn * vec2f(2.1 * gBarkRg, 0.83);
  let ax = abs(bm.x); let br = abs(bm.y + 0.55 * ax + 0.03) / (0.045 * (1.0 - ax / 0.2) + 1e-4); let bo = gJs * smoothstep(0.025, 0.07, gBarkRg) * step(bv.z, 0.3) * step(ax, 0.19);
  gChv = bo * (1.0 - smoothstep(0.75, 1.0, br));
  h -= bo * 0.22 * (1.0 - smoothstep(1.0, 1.9, br)) * smoothstep(0.75, 1.0, br) * (0.55 + 0.45 * abs(2.0 * fwN(vec2f(ang * 160.0, mw * 4.0), 160.0) - 1.0));
  if (gChv > 0.0) {
    let cr = fwV(q * vec2f(30.0, 12.0) + 3.0, 30.0 * K, 0.9);
    h = mix(h, 0.12 + 0.4 * smoothstep(0.0, 0.16, cr.x) + 0.1 * fwN(q * vec2f(70.0, 50.0), 70.0 * K), gChv);
    gMark = max(gMark, gChv);
  }
  if (lod > 0.5) { h += fwF(80.0) * 0.02 * (fwN(q * vec2f(80.0, 60.0), 80.0 * K) - 0.5) * (1.0 + 2.0 * gMark); }
  return mix(0.75, h, fwF(12.0));
}
fn barkTone(h: f32) -> vec3f {
  let yg = 1.0 - smoothstep(0.004, 0.015, gBarkRg);
  gMark *= 1.0 - yg; gEdge *= 1.0 - yg; gUnder *= 1.0 - yg;
  var c = mix(uBarkTop, uBarkAccent, smoothstep(0.35, 0.7, gId));
  c = mix(c, vec3f(dot(c, vec3f(0.33))) * 0.7, smoothstep(0.45, 0.8, fwN(gBarkQ0 * vec2f(7.0, 2.0) + 31.0, 7.0 * gK)) * 0.65);
  c *= vec3f(1.0, 0.98, 0.93) + vec3f(0.0, 0.02, 0.07) * fwN(gBarkQ0 * vec2f(3.0, 1.0) + 9.0, 3.0 * gK);
  c *= 0.88 + 0.12 * fwN(gBarkQ0 * vec2f(10.0, 3.0), 10.0 * gK);
#ifdef FW_LOG
  c = mix(mix(c, uBarkAccent * vec3f(1.0, 0.48, 0.2), gEdge), uBarkTop * 1.15, gLip * 0.8);
#else
  c = mix(c, uBarkAccent * vec3f(1.05, 0.8, 0.6), gEdge * 0.8);
#endif
  c = mix(c, mix(uBarkDeep * 0.35, uBarkDeep + vec3f(0.04, 0.036, 0.03) * (0.5 + fwN(gBarkQ * vec2f(30.0, 20.0), 30.0 * gK)) * gMark, smoothstep(0.25, 0.5, h)), gMark);
  return mix(c * (1.0 - 0.55 * gUnder), uBarkAccent * vec3f(0.42, 0.27, 0.2), yg);
}
#endif
`;

const pars = /* wgsl */ `
var<private> uBarkScale: f32;
var<private> uBarkDepth: f32;
var<private> uBarkSteps: f32;
var<private> uLichen: f32;
var<private> uBarkFoot: f32;
var<private> uBarkRough: f32;
var<private> uBarkCap: f32;
var<private> uBarkTan: f32;
var<private> uTwigDk: f32;
var<private> uScanSat: f32;
var<private> uSnow: f32;
var<private> uBarkFade: vec2f;
var<private> uWindDir: vec2f;
var<private> uBarkJoin: vec3f;
var<private> uBarkTop: vec3f;
var<private> uBarkMid: vec3f;
var<private> uBarkDeep: vec3f;
var<private> uBarkAccent: vec3f;
var<private> uLichenA: vec3f;
var<private> uLichenB: vec3f;
var<private> uScanTint: vec3f;
var<private> vOcc: f32;
var<private> vBarkQ: vec2f;
var<private> vBarkJ: vec4f;
var<private> vBarkJv: f32;
var<private> vBarkStem: vec4f;
var<private> vBarkRest: vec4f;
var<private> vBarkObjN: vec3f;
var<private> vBarkUnit: f32;
var<private> vBarkCell: f32;
var<private> vViewPosition: vec3f;
var<private> vNormal: vec3f;
var<private> fwFace: f32;
var<private> fwFrag: vec2f;
var<private> fwView: mat4x4f;
var<private> gCg: f32;
var<private> gZ: i32;
#if FW_BARK == 3
#define FW_MK
#endif
#ifdef FW_SKIN
#define FW_SK 1
#else
#define FW_SK 0
#endif
var<private> gBarkN: vec3f;
var<private> gBarkGx: vec3f;
var<private> gBarkGy: vec3f;
var<private> gBarkNormal: vec3f;
var<private> gBarkQ: vec2f;
var<private> gBarkH: f32;
var<private> gBarkD: f32;
var<private> gBarkSD: f32;
var<private> gBarkRgh: f32;
var<private> gBarkCav: f32;
var<private> gBarkOn: f32;
${noise}
${mossWGSL}
${kinds}
#ifdef FW_SCAN
fn barkHt0(q: vec2f, lod: f32 TP) -> f32 { return barkH(q, lod TA); }
#else
fn barkHt0(q: vec2f, lod: f32 TP) -> f32 {
  let m = clamp((log2(max(gRho, 1.0)) - 0.4) * 1.4, 0.0, 2.0); let m0 = floor(m); var f = m - m0; let K = gK; let F = gFp; let s = exp2(m0);
  var h = 0.0; var h2 = 0.0; var i1 = 0.0; var e1 = 0.0; var k1 = 0.0; var l1 = 0.0; var u1 = 0.0; var c1 = 0.0;
#ifdef FW_SKIN
  var c1sk = 0.0;
#endif
  let two = f > 0.02 && m0 < 2.0;
  for (var o = 0; o < 2 + gZ; o++) {
    let so = select(s * 2.0, s, o == 0);
    gK = K * so; gFp = F * so;
    let hv = barkH(vec2f(q.x * so, q.y), lod TA);
    if (o > 0) { h2 = hv; break; }
    h = hv;
    if (!two) { break; }
    i1 = gId; e1 = gEdge; k1 = gMark; l1 = gLip; u1 = gUnder; c1 = gLich;
#ifdef FW_SKIN
    c1sk = gCr;
#endif
  }
  if (two) {
#ifdef FW_SKIN
    f = smoothstep(0.2, 0.8, f); gCr = mix(c1sk, gCr, f); gId = mix(i1, gId, f);
    gK = K; gFp = F;
    return mix(h, h2, f);
#else
    if (h + 0.6 * (0.5 - f) >= h2 + 0.6 * (f - 0.5)) { gId = i1; gEdge = e1; gMark = k1; gLip = l1; gUnder = u1; gLich = c1; } else { h = h2; }
#endif
  }
  gK = K; gFp = F;
  return h;
}
#endif
var<private> gMossM: f32;
var<private> gMossT: f32;
fn mossFz(q: vec2f) -> f32 { return fwN(q * vec2f(36.0, 30.0), 36.0 * gK) * 0.55 + fwN(q * vec2f(120.0, 100.0), 120.0 * gK) * 0.45 * fwF(120.0); }
#ifdef FW_MK
var<private> gDM: f32;
var<private> gHb: f32;
var<private> gJb: f32;
var<private> gSft: f32;
var<private> gScar: f32;
var<private> gChev: f32;
var<private> gRain: f32;
var<private> gBarkHm: f32;
fn bchMk(q: vec2f) -> f32 {
  let ang = q.x / gK; let mw = q.y * gBarkL; let c = 6.2832 * gBarkRg; let n2 = max(2.0, floor(c / 0.13 + 0.5)); let n3 = max(3.0, floor(c / 0.25 + 0.5));
  let v = abs(2.0 * fwN(vec2f(ang * n3, mw / 0.03) + 3.0, n3) - 1.0); let m = smoothstep(0.35, 0.7, fwN(vec2f(ang * n2, mw / 0.25) + 11.0, n2));
  let fold = (0.0012 + 0.0022 * max(gJb, gSft)) * (v - 1.0) * m * fwF(gBarkL / 0.03);
  let sc = fwV(vec2f(ang * 5.0, mw * 1.6), 5.0, 0.8);
  var on = smoothstep(0.025, 0.07, gBarkRg) * gJs * step(sc.z, 0.3) * smoothstep(0.0, 0.12, sc.x);
#ifdef FW_SKIN
  on *= step(sc.z, 0.15) * smoothstep(0.5, 1.0, gY);
  let sid = sc.z / 0.15; let k1 = fract(sid * 7.31); let k2 = fract(sid * 3.17); let k3 = fract(sid * 5.53); let ta = 0.4 * (k1 - 0.5);
  let X = -gVn.x * c / 5.0; let Y = ta * X - gVn.y / 1.6;
  let ew = c / mix(32.0, 60.0, k2); let eh = ew * mix(0.4, 0.65, k3); let sx = X / ew;
  let sp = vec2f(X, Y) / ew + 13.0 * sid;
  let sr = sx * sx + (Y / eh) * (Y / eh) / max(0.05, 1.0 - sx * sx) + 0.4 * (fwN(sp * 5.0, 999.0) - 0.5);
  let rim = (sr - 0.8) / 0.25; let eye = (-0.0025 * (0.5 + k1) * (1.0 - smoothstep(0.1, 0.8, sr)) + 0.002 * (0.6 + 0.8 * k3) * exp(-rim * rim));
  let arm = select(mix(1.4, 0.6, k2), mix(0.6, 1.4, k2), X > 0.0); let ax = abs(X) / (1.8 * ew * arm);
  let bd = (Y - 1.6 * eh + 0.4 * abs(X) + 0.3 * eh * (fwN(sp * 3.0 + 5.0, 999.0) - 0.5)) / (0.2 * eh * (1.0 - ax) + 1e-4);
  gChev = on * step(ax, 1.0) * max(0.0, 1.0 - bd * bd) * (1.0 - ax);
  gScar = on * (1.0 - smoothstep(0.5, 1.0, sr)) * (0.6 + 0.4 * fwN(sp * 20.0, 999.0));
  let dw = max(0.0, -Y); let wd = ew * (0.5 + 2.5 * dw);
  gRain = on * step(Y, 0.0) * (1.0 - smoothstep(0.1, 1.0, abs(X + ew * (k1 - 0.5) * dw * 2.0) / wd)) * (1.0 - smoothstep(0.05, 0.4 + 0.5 * k2, dw)) * smoothstep(0.6, 1.0, sr) * (0.4 + 0.6 * fwN(sp * 2.0 + 3.0, 999.0));
  return fold + on * eye + 0.0012 * gChev;
#else
  let X = -gVn.x * c / 5.0; let Y = -gVn.y / 1.6; let ew = c / 18.0; let sx = X / ew; let sy = Y / 0.089 / max(0.05, 1.0 - sx * sx); let sr = sx * sx + sy * sy;
  let rim = (sr - 0.8) / 0.2; let eye = -0.004 * (1.0 - smoothstep(0.1, 0.7, sr)) + 0.0032 * exp(-rim * rim);
  let ax = abs(X) / (1.6 * ew); let bd = (Y - 0.11 + 0.45 * abs(X) + 0.01 * fwN(vec2f(ang * 60.0, mw * 8.0), 60.0)) / (0.012 * (1.0 - ax) + 1e-4);
  gChev = on * step(ax, 1.0) * max(0.0, 1.0 - bd * bd);
  gScar = on * (1.0 - smoothstep(0.6, 1.0, sr)) * (0.6 + 0.4 * smoothstep(0.2, 0.8, sr));
  gRain = on * step(Y, 0.0) * (1.0 - smoothstep(0.3, 1.0, abs(X) / (0.5 * ew))) * smoothstep(-0.55, -0.1, Y) * smoothstep(0.6, 1.0, sr) * smoothstep(0.4, 0.6, fwN(vec2f(X * 60.0, Y * 3.0), 999.0));
  return fold + on * eye + 0.0025 * gChev;
#endif
}
#endif
var<private> gHr: f32;
fn barkHt(q: vec2f, lod: f32 TP) -> f32 {
  var h = barkHt0(q, lod TA);
  gHr = h;
#ifdef FW_MK
  gHb = h; h = 0.45 + 0.33 * h + bchMk(q) / gDM;
#endif
  gMossT = 0.0;
  if (gMossM <= 0.0) { return h; }
  h *= 1.0 - 0.2 * smoothstep(0.0, 0.3, gMossM);
  let l = mix(-0.3, 1.0, gMossM) + (mossFz(q) - 0.5) * 0.2;
  gMossT = smoothstep(-0.02, 0.05, l - h);
  return max(h, l);
}
fn barkShadow(L: vec3f TP) -> f32 {
  let lz = dot(L, gBarkN);
  if (lz <= 0.02 || gBarkSD <= 0.0) { return 1.0; }
  let lp = (L - gBarkN * lz) / max(lz, 0.15) * gBarkSD;
  let dl = vec2f(dot(lp, gBarkGx), dot(lp, gBarkGy));
  var sh = 0.0; let n = select(4.0, 7.0, gBarkOn > 0.0); let soft = mix(0.14, 0.05, gBarkOn);
  for (var i = 1; i <= 7; i++) {
    if (f32(i) > n) { break; }
    let f = f32(i) / n * (1.0 - gBarkH);
    sh = max(sh, smoothstep(0.0, soft, barkHt(gBarkQ + dl * f, 0.0 TA) - gBarkH - f));
  }
  return 1.0 - mix(0.8, 0.94, gBarkOn) * sh;
}
fn barkSpace(q: vec2f, d1i: vec2f, d2i: vec2f, rg: f32, R: f32, r1: vec3f, r2: vec3f, det: f32, cs: f32) {
  gBarkRg = rg; gBarkQ0 = q; gBarkL = cs * gCg;
#ifdef FW_MK
  gDM = 3.0 * uBarkDepth * cs / uBarkScale;
#endif
  gK = clamp(floor(6.2832 * max(rg, 0.002) * gCg / cs + 0.5), 1.0, 255.0);
  gRho = R / max(rg, 0.002);
  var d1 = d1i; var d2 = d2i;
  d1.x -= gK * floor(d1.x / gK + 0.5);
  d2.x -= gK * floor(d2.x / gK + 0.5);
  gBarkGx = (r1 * d1.x + r2 * d2.x) / det;
  gBarkGy = (r1 * d1.y + r2 * d2.y) / det;
  gFp = max(length(d1), length(d2)) * (1.0 + 4.0 * (1.0 - smoothstep(0.012, 0.07, R)));
  gBarkD1 = d1; gBarkD2 = d2;
#ifdef FW_SCAN
  let circ = 6.2832 * max(rg, 0.002);
  gTileY = min(cs * gCg, 2.5 * circ); gTileX = circ / gK; gBarkL = gTileY;
  gSdx = d1; gSdy = d2; gSX = circ / gTileY / gK;
  scanTiles(q);
#endif
}
#ifdef FW_SCAN
#define FW_NS 1
#elif FW_BARK == 5
#define FW_NS 5
#else
#define FW_NS 3
#endif
var<private> gSfH: f32;
var<private> gSfN: vec3f;
var<private> gSfSd: vec4f;
fn barkSurface(q: vec2f, R: f32, jb: f32, vz: f32, cs: f32, e: f32, hx0: f32, hy0: f32, hxm: f32, hym: f32, hc: f32 TP) -> vec3f {
  let young = 1.0 - smoothstep(0.012, 0.07, R);
#ifdef FW_SCAN
  let ht = hc;
  let h = gHr;
  gBarkH = h;
  let tn = scanRead(tN, sS).xyz * 2.0 - 1.0;
  gSfSd = scanRead(tD, sS);
  let tex = max(length(gSdx * gSd), length(gSdy * gSd)) * 512.0;
  let dn = vBarkUnit * (1.0 - 0.75 * young) * (1.0 - 0.35 * jb) * (0.4 + 0.6 * smoothstep(0.05, 0.4, vz)) * (1.0 + 2.4 * smoothstep(0.8, 6.0, tex));
  var nrm = normalize(gBarkN + dn * (tn.x * gRho * gTileX * gBarkGx + tn.y * gTileY * gBarkGy) / max(tn.z, 0.25));
  var c = scanRead(tC, sS).rgb;
  c = mix(vec3f(dot(c, vec3f(0.3, 0.55, 0.15))), c, uScanSat) * uScanTint * mix(0.7, 1.0, smoothstep(0.05, 0.5, h));
  gMark = 0.0; gUnder = 0.0;
  gK *= 2.0; gFp = max(length(gBarkD1), length(gBarkD2)) * 2.0;
  gLich = lichenAt(q * 2.0, smoothstep(0.25, 0.85, h));
#ifdef FW_SKIN
  gLich = 0.0;
#endif
  gK *= 0.5;
  if (gMossT > 0.0) {
    let e2 = max(gFp, 0.002); let f0 = mossFz(q);
    let mn = normalize(gBarkN - uBarkDepth * vBarkUnit * 0.2 * ((mossFz(q + vec2f(e2, 0.0)) - f0) / e2 * gBarkGx + (mossFz(q + vec2f(0.0, e2)) - f0) / e2 * gBarkGy));
    nrm = normalize(mix(nrm, mn, gMossT));
  }
  gBarkDn = dn;
#ifdef FW_MK
  let me = max(gFp, 0.002); let mx = bchMk(q + vec2f(me, 0.0)); let my = bchMk(q + vec2f(0.0, me)); let m0 = bchMk(q);
  nrm = normalize(nrm - vBarkUnit * smoothstep(0.03, 0.1, R) * ((mx - m0) * gBarkGx + (my - m0) * gBarkGy) / me);
  gBarkHm = ht;
#endif
  gSfH = h; gSfN = nrm;
  return c;
#else
  var hx = hx0; var hy = hy0;
#if FW_BARK == 5
  hx = 0.5 * (hx - hxm); hy = 0.5 * (hy - hym);
  var h = hc;
  hx += h; hy += h;
#else
  var h = hc;
#endif
  gBarkH = h;
  var dn = uBarkDepth * vBarkUnit * smoothstep(0.0, 0.1, R) * (1.0 - 0.35 * jb) * (0.35 + 0.65 * smoothstep(0.05, 0.4, vz)) * (1.0 + 0.8 * smoothstep(0.02, 0.12, gFp));
#if FW_BARK == 2
  dn *= 1.0 + 2.5 * gMark;
#endif
#ifdef FW_MK
  dn *= 3.0;
#endif
  gSfN = normalize(gBarkN - dn * ((hx - h) / e * gBarkGx + (hy - h) / e * gBarkGy));
  gSfSd = vec4f(1.0);
  gBarkDn = dn;
#ifdef FW_MK
  gBarkHm = h; h = gHb;
#endif
  gSfH = h;
  return barkTone(h);
#endif
}
fn barkWeather(ang: f32, mw: f32) -> vec3f {
  return vec3f(fwN(vec2f(ang * 3.0, mw * 0.7), 3.0), smoothstep(0.32, 0.68, fwN(vec2f(ang * 6.0, mw * 0.3), 6.0)), fwN(vec2f(ang * 3.0, mw * 1.1 + 5.0), 3.0));
}
#if FW_BARK == 3 || FW_BARK == 5
var<private> gSmC: f32;
var<private> gSmB: f32;
fn smH(p: vec2f, c: f32, w: f32) -> f32 {
  let n1 = max(1.0, floor(c / 0.4 + 0.5)); let n2 = max(2.0, floor(c / 0.13 + 0.5)); let n3 = max(3.0, floor(c / 0.25 + 0.5));
  let v = abs(2.0 * fwN(vec2f(p.x * n3, p.y / 0.03) + 3.0, n3) - 1.0); let m = smoothstep(0.35, 0.7, fwN(vec2f(p.x * n2, p.y / 0.25) + 11.0, n2));
  gSmC = (1.0 - smoothstep(0.0, 0.35, v)) * m;
  gSmB = fwN(vec2f(p.x * n1, p.y / 0.5), n1) - 0.5;
  return select(0.016, 0.03, FW_BARK == 3) * gSmB + 0.0035 * (fwN(vec2f(p.x * n2, p.y / 0.14) + 7.0, n2) - 0.5) + w * v * m;
}
#endif
#ifdef FW_SNOW
var<private> gSnowN: f32 = 0.5;
fn fwSnow(up: f32, n: f32) -> f32 {
  gSnowN = n;
  let k = smoothstep(0.6, 1.0, uSnow); let t = mix(0.92, 0.42, uSnow) - 0.25 * k;
  return smoothstep(t - 0.08, t + 0.12, up + 0.8 * (1.0 - 0.5 * k) * (n - 0.5)) * smoothstep(0.0, 0.3, uSnow);
}
#endif
`;

// glsl/bark.ts barkMain, then the snow (materials.ts snowBark and glsl/snow.ts fwSnowLay), returning the albedo.
const main = /* wgsl */ `
@diagnostic(off, derivative_uniformity)
fn fwBarkImpl(TP0) -> vec4f {
  if (vBarkRest.y < 0.0) { discard; }
  gZ = i32(min(fwFrag.x, 0.0));
  let cs = vBarkCell;
  gY = vBarkRest.y;
  gCg = 1.0;
#if FW_BARK == 0
  gCg = mix(1.0, inverseSqrt(1.0 + uBarkTan * uBarkTan), smoothstep(0.8, 1.1, abs(uBarkTan)));
#endif
  let pos = -vViewPosition;
  gBarkN = normalize(vNormal) * fwFace;
  let p1 = dpdx(pos); let p2 = dpdy(pos); let r1 = cross(p2, gBarkN); let r2 = cross(gBarkN, p1);
  var det = dot(p1, r1);
  det = select(det, 1e-14, abs(det) < 1e-14);
  let V = normalize(vViewPosition);
  let vz = dot(V, gBarkN);
  let qL = vBarkQ; let qT = vBarkJ.xy; let l1 = dpdx(qL); let l2 = dpdy(qL); let t1 = dpdx(qT); let t2 = dpdy(qT);
  var tw = 0.0; var tb = -1.0;
  if (vBarkJ.w > 0.0) { tb = vBarkJ.w - 0.5 + (0.3 + 0.25 * uBarkJoin.x) * (0.6 * fwMn(vBarkRest.xyz * 6.0) + 0.4 * fwMn(vBarkRest.xyz * 17.0 + 4.0) - 0.5); tw = smoothstep(-0.1, 0.1, tb); }
  var par = tw > 0.5;
  let jb = (1.0 - smoothstep(0.6, 0.98, vOcc)) * smoothstep(0.1, 0.6, gY);
  gMossM = mossMask(vBarkRest.xyz, normalize(vBarkObjN), 0.0);
  let bw = 0.34 - 0.04 * uBarkJoin.x; var wS = select(0.0, 1.0, vBarkJ.w > 0.0 && abs(tb) < bw); var h2 = 0.0; var wc = 0.0;
  let js = mix(1.0, smoothstep(0.0, bw, abs(tb)), 1.0 - uBarkJoin.x);
  gJs = js;
#ifdef FW_MK
  gJb = jb; gSft = 1.0 - smoothstep(0.5, 2.5, gY / max(vBarkStem.y, 0.05));
#endif
#ifdef FW_SKIN
  gWd = max(jb, gSft);
#endif
  var n2 = gBarkN; var c2 = vec3f(0.0);
  var sd2 = vec4f(1.0);
  var R = vBarkStem.x; var young = 0.0; var h = 0.0; var hT = 0.0; var steps = 0.0;
#ifndef FW_SCAN
  var h0 = 0.0;
#endif
  var q = qL;
  var c = vec3f(0.0);
  var sd = vec4f(1.0);
  var n = 0.0; var layer = 0.0; var cur = 1.0; var mh = 0.0; var hp = 0.0; var cp = 1.0; var jt = 0.0; var cm = 0.0; var ca = 0.0; var cb = 0.0;
  var dq = vec2f(0.0); var qa = vec2f(0.0); var qb = vec2f(0.0);
  var li = 0; var k = 0; var j = 0; var ph = 0;
  var he = 0.0; var Rs = 0.0; var sx = 0.0; var sy = 0.0; var sxm = 0.0; var sym = 0.0;
  var qs = vec2f(0.0); var qq = vec2f(0.0);
  var other = false;
  var lod = 0.0; var hv = 0.0;
  for (var it = 0; it < 80 + gZ; it++) {
    var go = false;
    if (ph == 0) {
      if (wS > 0.002 && uBarkJoin.y < 0.02 && uBarkJoin.x > 0.5) {
        barkSpace(qT, t1, t2, vBarkJ.z, vBarkJ.z, r1, r2, det, cs);
        qq = qT; lod = 0.0; go = true; ph = 1;
      } else { ph = 3; }
    }
    if (!go && ph == 1) {
      hT = hv;
      barkSpace(qL, l1, l2, vBarkStem.w, vBarkStem.x, r1, r2, det, cs);
      qq = qL; lod = 0.0; go = true; ph = 2;
    } else if (!go && ph == 2) {
      par = uBarkJoin.x * (hT - hv) + 2.7 * tb > 0.0;
      wS = 0.0; ph = 3;
    }
    if (!go && ph == 3) {
      if (wS > 0.002) {
        let R2 = select(vBarkJ.z, vBarkStem.w, par); let g2 = select(vBarkJ.z, vBarkStem.w, par);
        let qo = select(qT, qL, par); let e1 = select(t1, l1, par); let e2 = select(t2, l2, par);
        barkSpace(qo, e1, e2, g2, R2, r1, r2, det, cs);
        other = true; qs = qo; Rs = R2; ph = 11;
      } else { ph = 4; }
    } else if (!go && ph == 20) {
      if (j == 0) { sx = hv; } else if (j == 1) { sy = hv; } else if (j == 2) { sxm = hv; } else if (j == 3) { sym = hv; }
      j++;
      if (j < FW_NS) {
        qq = select(select(select(qs - vec2f(0.0, he), qs - vec2f(he, 0.0), j == 2), qs + vec2f(0.0, he), j == 1), qs, j == FW_NS - 1);
        lod = 1.0; go = true;
      } else {
        let cS = barkSurface(qs, Rs, jb, vz, cs, he, sx, sy, sxm, sym, hv TA);
        if (other) { c2 = cS; h2 = gSfH; n2 = gSfN; sd2 = gSfSd; other = false; ph = 4; } else { c = cS; h = gSfH; gBarkNormal = gSfN; sd = gSfSd; ph = 99; }
      }
    }
    if (!go && ph == 4) {
      R = select(vBarkStem.x, vBarkJ.z, par);
      q = select(qL, qT, par);
      barkSpace(q, select(l1, t1, par), select(l2, t2, par), select(vBarkStem.w, vBarkJ.z, par), R, r1, r2, det, cs);
      gBarkD = uBarkDepth * cs / uBarkScale * vBarkUnit * smoothstep(0.0, 0.1, R);
#ifdef FW_MK
      gBarkD *= 3.0;
#endif
#ifdef FW_SCAN
      gBarkD *= clamp(gTileY / cs, 0.5, 1.0) / (1.0 + 0.6 * gSm);
#endif
      gBarkD *= (1.0 - 0.35 * jb) * js;
      gBarkSD = gBarkD * smoothstep(0.04, 0.2, vz);
      gBarkD *= smoothstep(0.12, 0.55, vz);
      steps = min(uBarkSteps, gBarkD / max(sqrt(length(p1) * length(p2)), 1e-7) * 0.8 * (1.6 - vz));
      gBarkOn = smoothstep(2.0, 4.0, steps);
#ifdef FW_FADE
      { let fd = 1.0 - smoothstep(uBarkFade.x, uBarkFade.y, length(vViewPosition)); gBarkD *= fd; steps *= fd; }
#endif
      if (steps >= 2.0) {
        n = ceil(steps); layer = 1.0 / n; cur = 1.0;
        qq = q; lod = 0.0; go = true; ph = 5;
      } else { ph = 9; }
    }
    if (!go && ph == 5) {
      mh = hv; hp = mh;
#ifdef FW_FADE
      let inPlane = (gBarkN * vz - V) / max(vz, 0.5) * gBarkD * gBarkOn * smoothstep(2.0, 4.0, steps);
#else
      let inPlane = (gBarkN * vz - V) / max(vz, 0.5) * gBarkD * gBarkOn;
#endif
      dq = vec2f(dot(inPlane, gBarkGx), dot(inPlane, gBarkGy)) * layer; qa = q;
      jt = select(fract(52.9829189 * fract(dot(fwFrag, vec2f(0.06711056, 0.00583715)))), 0.5, FW_BARK == 5 || FW_SK == 1);
      cp = 1.0;
      if (mh < cur) { q += dq * jt; cur -= layer * jt; qq = q; lod = 0.0; go = true; ph = 6; } else { ph = 7; }
    } else if (!go && ph == 6) {
      mh = hv; ph = 7;
    }
    if (!go && ph == 7) {
      if (li < 32 && !(f32(li) >= n || mh >= cur)) {
        qa = q; hp = mh; cp = cur; q += dq; cur -= layer; li++;
        qq = q; lod = 0.0; go = true; ph = 6;
      } else {
        let ga = hp - cp; let gb = mh - cur; let t = select(0.0, gb / (gb - ga), gb > 0.0 && gb - ga > 1e-5);
        qb = q; ca = cp; cb = cur;
        q = mix(qb, qa, t);
        cm = mix(cb, ca, t);
        k = 0; qq = q; lod = 0.0; go = true; ph = 8;
      }
    } else if (!go && ph == 8) {
      if (hv >= cm) { qb = q; cb = cm; } else { qa = q; ca = cm; }
      q = 0.5 * (qa + qb); cm = 0.5 * (ca + cb);
      k++;
      if (k < select(2, 4, FW_BARK == 5)) { qq = q; lod = 0.0; go = true; } else { ph = 9; }
    }
    if (!go && ph == 9) {
      young = 1.0 - smoothstep(0.012, 0.07, R);
#ifndef FW_SCAN
      qq = q; lod = 0.0; go = true; ph = 10;
#else
      qs = q; Rs = R; ph = 11;
#endif
    } else if (!go && ph == 10) {
#ifndef FW_SCAN
      h0 = hv;
#endif
      qs = q; Rs = R; ph = 11;
    }
    if (!go && ph == 11) {
      gBarkQ = qs; he = max(gFp, 0.002); j = 0;
      qq = select(qs + vec2f(he, 0.0), qs, FW_NS == 1); lod = 1.0; go = true; ph = 20;
    }
    if (!go) { break; }
    hv = barkHt(qq, lod TA);
  }
  gBarkQ = q; gBarkH = h;
#ifdef FW_MK
  gBarkH = gBarkHm;
#endif
#ifndef FW_SCAN
  gBarkH = h0;
#endif
  let dn = gBarkDn;
  if (wS > 0.002) {
    let sf = smoothstep(-bw, bw, tb); let hb = smoothstep(-1.0, 1.0, (uBarkJoin.x * select(h2 - h, h - h2, par) + 2.7 * tb) / mix(2.7 * bw, uBarkJoin.y, uBarkJoin.x));
    wS = select(hb, 1.0 - hb, par); wc = mix(wS, select(sf, 1.0 - sf, par), uBarkJoin.z);
    gBarkNormal = normalize(mix(gBarkNormal, n2, wS)); c = mix(c, c2, wc); h = mix(h, h2, wS); sd = mix(sd, sd2, wS);
  }
  let mpp = sqrt(length(p1) * length(p2)) / vBarkUnit;
  c *= 1.0 - 0.12 * jb;
  h = mix(h, 0.7, 0.25 * jb);
  let on = normalize(vBarkObjN);
  let KL = clamp(floor(6.2832 * max(vBarkStem.w, 0.002) * gCg / cs + 0.5), 1.0, 255.0); let KT = clamp(floor(6.2832 * max(vBarkJ.z, 0.002) * gCg / cs + 0.5), 1.0, 255.0);
  let ang = select(qL.x / KL, qT.x / KT, par); let mw = select(vBarkRest.w, vBarkJv, par);
  var wt = barkWeather(ang, mw);
  if (wc > 0.002) { wt = mix(wt, barkWeather(select(qT.x / KT, qL.x / KL, par), select(vBarkJv, vBarkRest.w, par)), wc); }
  let drift = wt.x;
  var sun = smoothstep(0.1, 0.9, dot(on, vec3f(0.6, 0.3, 0.74))) * smoothstep(0.5, 0.95, h) * (1.0 - gMark);
  sun *= 1.0 - step(vBarkJv, -500.0) * (1.0 - smoothstep(0.1, 0.4, gY));
  c = mix(c, vec3f(dot(c, vec3f(0.45, 0.4, 0.15))) * 1.08, 0.25 * sun * select(1.0, 0.0, FW_BARK == 2));
  let rain = wt.y; let boss = wt.z;
  let far = 1.0 + 0.7 * smoothstep(0.004, 0.025, mpp);
  c *= 0.86 + 0.28 * drift;
  let lf = (1.0 - far * select(0.2, 0.3, FW_BARK == 5 || FW_BARK == 2 || FW_BARK == 3) * (1.0 - rain)) * (1.0 - far * 0.18 * boss);
  let big = smoothstep(0.025, 0.07, R); let fine = 1.0 - smoothstep(0.004, 0.012, mpp);
#if FW_BARK == 3 || FW_BARK == 5
  let smc = 6.2832 * gBarkRg; let se = 0.005; let sft = 1.0 - smoothstep(0.5, 2.5, gY / max(vBarkStem.y, 0.05));
#ifdef FW_SCAN
  let sl = min(cs * gCg, 15.708 * gBarkRg);
#else
  let sl = cs;
#endif
  let sp = vec2f(gBarkQ0.x / gK, gBarkQ0.y * sl);
  let sw = select(0.0024 * (0.25 + max(1.5 * jb, sft)) * fine, 0.0, FW_BARK == 3); let s0 = smH(sp, smc, sw); let cr = gSmC; let smB = gSmB;
  let sg = vec2f(smH(sp + vec2f(se / smc, 0.0), smc, sw), smH(sp + vec2f(0.0, se), smc, sw)) - s0;
  gBarkNormal = normalize(gBarkNormal - vBarkUnit / se * (1.0 - smoothstep(0.2, 0.45, wS)) * smoothstep(0.03, 0.1, R) * (sg.x * smc / gK * gBarkGx + sg.y * sl * gBarkGy));
  c *= 1.0 - select(0.0, 0.1, FW_BARK == 3) * cr * fine;
#endif
#ifdef FW_SKIN
  let lq = 6.2832 * gBarkRg; let ws = dot(on.xz, vec2f(-0.5, -0.85)); let nl = max(16.0, floor(lq / 0.02 + 0.5));
  let ng = max(64.0, floor(lq / 0.003 + 0.5)); let fk = 1.0 - smoothstep(0.002, 0.006, mpp); let fg = 1.0 - smoothstep(0.001, 0.003, mpp);
  let ln = 0.45 * fwN(vec2f(ang * 5.0, mw * 1.2) + 13.0, 5.0) + 0.3 * fwN(vec2f(ang * 16.0, mw * 4.0) + 5.0, 16.0) + 0.25 * fwN(vec2f(ang * nl, mw * 50.0) + 2.0, nl) + 0.2 * ws;
  let gr = fwN(vec2f(ang * ng, mw * 330.0) + 8.0, ng);
  let le = 3.0 * (ln - 0.56 + 0.15 * uLichen) + 0.2 * (gr - 0.5) * fk; let la = fwidth(le) + 1e-4; let blot = smoothstep(-la, la, le) * js * step(0.001, uLichen);
  let n3s = max(3.0, floor(lq / 0.15 + 0.5));
  c *= 1.0 + 0.07 * (gr - 0.5) * fg + 0.08 * (fwN(vec2f(ang * n3s, mw * 6.0) + 1.0, n3s) - 0.5);
  c = mix(c, c * vec3f(1.08, 1.11, 1.04) * (1.1 + 0.16 * (gr - 0.5) * fk), blot);
  let sn = fwN(vec2f(ang * nl * 2.0, mw * 100.0) + 3.0, nl * 2.0) - 0.9; let sa = fwidth(sn) + 1e-4; let spot = smoothstep(-sa, sa, sn) * smoothstep(0.5, 0.6, ln) * js * step(0.001, uLichen);
  c = mix(c, min(c * 1.45, vec3f(0.5)), spot * 0.8);
  c *= (1.0 - 0.3 * gScar) * (1.0 - 0.08 * gChev) * (1.0 - 0.22 * gRain);
#elif FW_BARK == 3
  let lv = fwV(vec2f(ang * 40.0, mw * 30.0), 40.0, 0.9);
  let blot = smoothstep(0.6, 0.612, 0.7 * fwN(vec2f(ang * 4.0, mw * 1.5) + 13.0, 4.0) + 0.3 * fwN(vec2f(ang * 14.0, mw * 5.0), 14.0) + 0.12 * dot(on.xz, vec2f(-0.5, -0.85)) + 0.06 * lv.x - 0.02) * js;
  c = mix(c, vec3f(dot(c, vec3f(0.3, 0.55, 0.15))) * vec3f(1.12, 1.22, 1.04) * (0.92 + 0.16 * smoothstep(0.1, 0.4, lv.y)), blot * 0.6);
  c *= 0.84 * (1.0 - 0.45 * gScar) * (1.0 - 0.15 * gChev) * (1.0 - 0.3 * gRain);
#elif FW_BARK == 2
  let chev = gChv;
  let rp = vBarkRest.xyz;
  let rk = 1.0 - abs(2.0 * fwMn(rp * vec3f(28.0, 7.0, 28.0)) - 1.0); let rk2 = 1.0 - abs(2.0 * fwMn(rp * vec3f(70.0, 20.0, 70.0) + 3.0) - 1.0);
  let crust = smoothstep(0.15, 0.85, mix(rk, 0.6 * rk + 0.4 * rk2, 1.0 - smoothstep(0.004, 0.01, mpp)));
  c = mix(c * (1.0 - 0.28 * js * smoothstep(0.6, 0.85, fwN(vec2f(ang * 2.0, mw * 2.5), 2.0))), uBarkDeep * (0.55 + 0.9 * crust), chev * 0.9);
  let fH = min(1.1, 4.5 * max(vBarkStem.y, 0.05)); let ty = gY / fH; let fz = 0.5 * fwMn(rp * vec3f(4.0, 2.0, 4.0)) + 0.3 * fwMn(rp * vec3f(14.0, 6.0, 14.0) + 3.0) + 0.2 * fwMn(rp * vec3f(45.0, 15.0, 45.0) + 7.0);
  let fN = max(4.0, floor(6.2832 * gBarkRg / 0.1 + 0.5));
  var fp = vec2f(ang * fN, gY / 0.35);
  fp.x += 0.5 * (fwN(vec2f(ang * fN, gY / 0.12), fN) - 0.5);
  let fv = fwV(fp, fN, 1.0);
  let fl = mix(0.045, 0.36, fract(fv.z * 7.13)) * (1.0 + 0.6 * (1.0 - ty)); let fw = mix(0.08, 0.3, fract(fv.z * 3.71)) * (1.0 - 0.4 * ty);
  let dy = -gVn.y; let tp = max(0.0, 1.0 - dy * dy / (fl * fl));
  let dxx = min(abs(gVn.x), abs(gVn.x + 0.7 * step(fract(fv.z * 11.3), 0.33) * max(dy, 0.0)));
  let fd = dxx / (fw * sqrt(tp) + 1e-3) + 0.7 * (fwMn(rp * vec3f(90.0, 30.0, 90.0)) - 0.5) + 0.3 * (fz - 0.5);
  let fm = uBarkFoot * max(smoothstep(-0.05, 0.05, 0.27 - ty + 0.3 * (fz - 0.5) + 0.35 * (fwMn(rp * vec3f(7.0, 1.2, 7.0) + 2.0) - 0.5)), (1.0 - smoothstep(0.75, 1.0, fd)) * step(0.001, tp) * step(fv.z, 1.0 - 1.15 * ty));
  c = mix(c, mix(uBarkDeep * 0.3, vec3f(dot(uBarkTop, vec3f(0.3, 0.4, 0.3))) * vec3f(0.06, 0.053, 0.045), crust) * (0.8 + 0.4 * fwMn(rp * 9.0)), fm);
  h = mix(h, 0.25 + 0.7 * crust, fm);
  let wh = fm * (0.2 + crust) * 0.007 * vBarkUnit;
  gBarkNormal = normalize(mix(gBarkNormal, gBarkN, 0.85 * fm) - (r1 * dpdx(wh) + r2 * dpdy(wh)) / det);
#endif
  let Rb = max(vBarkStem.y, 0.004);
  let fq = vBarkRest.xyz / Rb;
  let ft = fwMn(fq * 0.9) + 0.5 * fwMn(fq * 2.6 + 3.0);
  let dpx = dpdx(vBarkRest.xyz); let dpy = dpdy(vBarkRest.xyz);
  let cv = (dot(dpdx(on), dpx) / max(dot(dpx, dpx), 1e-12) + dot(dpdy(on), dpy) / max(dot(dpy, dpy), 1e-12)) * 0.5 * Rb;
  let hollow = fwSr(0.4, -0.6, cv) * (1.0 - smoothstep(0.0, 1.0, on.y));
  let north = smoothstep(-0.7, 0.9, dot(normalize(vBarkRest.xz + 0.4 * on.xz + 1e-4), vec2f(-0.5, -0.85)) + 0.6 * (ft - 0.75));
  let gy = gY / Rb;
  let damp = 1.0 - smoothstep(0.0, 1.2 + 1.4 * ft + 0.6 * north, gy);
  c *= 1.0 - 0.12 * damp;
  var soil = 1.0 - smoothstep(0.0, 0.25 + 0.45 * ft + 0.35 * hollow + 0.2 * north + 0.12 * (fwMn(fq * 7.0 + 9.0) - 0.5), gy);
  soil *= soil;
  soil = max(soil, 0.9 * (1.0 - smoothstep(0.0, 0.08 + 0.14 * ft + 0.12 * hollow, gy)));
  let grey = dot(c, vec3f(0.3, 0.55, 0.15));
  let earth = mix(mix(c, vec3f(grey), 0.45) * vec3f(0.6, 0.52, 0.42), vec3f(0.05, 0.036, 0.024), 0.65);
  let fe = step(vBarkJv, -1005.0);
  c = mix(c, mix(earth, vec3f(0.035, 0.045, 0.02), 0.4 * north), soil * 0.92 * (1.0 - 0.15 * h) * (1.0 - fe));
  let rs = step(vBarkJv, -500.0) * (1.0 - smoothstep(0.0, mix(0.06, 0.25, fe), gY + 0.02 * (ft - 0.75)));
  c = mix(c, mix(earth * 0.4, vec3f(0.006, 0.0048, 0.004), fe), rs * rs * 0.95);
  c = mix(c, vec3f(0.045, 0.06, 0.025), damp * north * 0.3 * (1.0 - 0.5 * h) * select(1.0, 0.3, FW_BARK == 2));
  let fo = (1.0 - smoothstep(0.0, 0.3 + 0.25 * ft + 0.3 * hollow, gy)) * (0.5 - 0.5 * on.y + 0.3 * hollow);
  c *= 1.0 - 0.3 * fo;
  gLich *= (1.0 - soil) * js;
  if (gMossT > 0.0) { c = mix(c, mossColour(vBarkRest.xyz, gMossM, vz), gMossT); gLich *= 1.0 - gMossT; }
  if (gLich > 0.0) {
    var lc = mix(uLichenA, uLichenB, step(0.45, fwN(gBarkQ0 * vec2f(5.0, 1.6) + 7.7, 5.0 * gK)));
    lc = mix(vec3f(dot(lc, vec3f(0.3, 0.55, 0.15))), lc, 0.6);
    c = mix(c, lc * (0.5 + 0.7 * fwN(q * vec2f(110.0, 80.0), 110.0 * gK)), gLich * 0.85);
  }
  c = mix(c, uBarkDeep, uTwigDk * (1.0 - smoothstep(0.005, 0.02, vBarkStem.w)));
  var col = min(c, vec3f(uBarkCap)) * lf;
#ifdef FW_SCAN
  gBarkCav = mix(1.0, sd.b * mix(0.45, 1.0, smoothstep(0.05, 0.6, h)), smoothstep(0.0, 0.3, 1.0 - young));
  gBarkRgh = mix(mix(0.78, 1.0, sd.g) * (1.0 - 0.1 * gLich), 1.0, gMossT);
#else
  let rel = clamp(dn / (0.006 * vBarkUnit), 0.0, 1.0);
#if FW_BARK == 5
  gBarkCav = mix(1.0, 1.0 - 0.6 * gUnder, rel);
#else
  gBarkCav = mix(1.0, mix(0.2, 1.0, smoothstep(0.02, 0.75, h)) * (1.0 - 0.5 * gUnder), rel);
#endif
  gBarkRgh = mix(0.95 - 0.07 * smoothstep(0.6, 1.0, h) * (1.0 - gLich), 1.0, gMossT);
#endif
  gBarkCav *= 1.0 - 0.55 * fo;
#if FW_BARK == 3
  gBarkCav *= 1.0 - 0.2 * smoothstep(0.0, 0.4, -smB) * smoothstep(0.03, 0.1, R);
  gBarkRgh = mix(gBarkRgh * 0.8, 1.0, 0.5 * blot);
#endif
#if FW_BARK == 5
  gBarkRgh = mix(gBarkRgh * 0.7, gBarkRgh, gOld);
#elif FW_BARK == 6
  gBarkRgh -= 0.1 * smoothstep(0.6, 0.9, h);
#endif
#ifdef FW_SNOW
  {
    let fwNw = (vec4f(gBarkNormal, 0.0) * fwView).xyz;
    let nn = fwMn(vBarkRest.xyz * 6.0) * 0.6 + fwMn(vBarkRest.xyz * 21.0) * 0.4;
    let s = max(fwSnow(fwNw.y + 0.35 * uSnow * (0.5 - gBarkH), nn), 0.8 * smoothstep(0.5, 1.0, uSnow) * smoothstep(0.55, 0.85, 0.6 * dot(fwNw.xz, -uWindDir) + 0.6 * nn));
    gBarkCav = mix(gBarkCav, 1.0, s);
    col = mix(col, vec3f(0.46, 0.49, 0.54) * (0.8 + 0.35 * gSnowN) * mix(vec3f(0.7, 0.8, 1.0), vec3f(1.12), smoothstep(0.6, 1.0, s)), s);
    gBarkRgh = mix(gBarkRgh, 0.85, s);
  }
#endif
  return vec4f(col, 1.0);
}
`;

/** The entry's arguments, in order: name and WGSL type. The uniforms come packed in vec4s (U0..U3, see tsl/bark.ts). */
export const BARK_ARGS: [string, string][] = [
  ['U0', 'vec4f'], ['U1', 'vec4f'], ['U2', 'vec4f'], ['U3', 'vec4f'], ['wdir', 'vec2f'],
  ['join', 'vec3f'], ['top', 'vec3f'], ['mid', 'vec3f'], ['deep', 'vec3f'], ['accent', 'vec3f'], ['la', 'vec3f'], ['lb', 'vec3f'], ['tint', 'vec3f'], ['mc', 'vec3f'], ['md', 'vec3f'],
  ['occ', 'f32'], ['q', 'vec2f'], ['bj', 'vec4f'], ['jv', 'f32'], ['stem', 'vec4f'], ['rest', 'vec4f'], ['objN', 'vec3f'], ['unit', 'f32'], ['cell', 'f32'],
  ['pv', 'vec3f'], ['nv', 'vec3f'], ['face', 'f32'], ['frag', 'vec2f'], ['vm', 'mat4x4f'],
];

const entry = /* wgsl */ `
fn fwBark(ARGS TP) -> vec4f {
  uBarkScale = U0.x; uBarkDepth = U0.y; uBarkSteps = U0.z; uLichen = U0.w;
  uBarkFoot = U1.x; uBarkRough = U1.y; uBarkCap = U1.z; uBarkTan = U1.w;
  uTwigDk = U2.x; uScanSat = U2.y; uSnow = U2.z; uMoss = U2.w;
  uMossH = U3.x; uMossTone = U3.y; uBarkFade = U3.zw; uWindDir = wdir;
  uBarkJoin = join; uBarkTop = top; uBarkMid = mid; uBarkDeep = deep; uBarkAccent = accent; uLichenA = la; uLichenB = lb; uScanTint = tint; uMossC = mc; uMossDir = md;
  vOcc = occ; vBarkQ = q; vBarkJ = bj; vBarkJv = jv; vBarkStem = stem; vBarkRest = rest; vBarkObjN = objN; vBarkUnit = unit; vBarkCell = cell;
  vViewPosition = -pv; vNormal = nv; fwFace = face; fwFrag = frag; fwView = vm;
  return fwBarkImpl(TA0);
}
`;

/** What the material reads after fwBark has run (each takes fwBark's result, only so it is worked out after it). */
export const getters = {
  normal: 'fn fwBarkN(d: vec4f) -> vec3f { return gBarkNormal; }',
  rough: 'fn fwBarkR(d: vec4f) -> f32 { return gBarkRgh; }',
  cavity: 'fn fwBarkC(d: vec4f) -> f32 { return gBarkCav; }',
  shadow: 'fn fwBarkS(L: vec3f, d: vec4f TP) -> f32 { return barkShadow(L TA); }',
};

/** The module text (every declaration and function) and the entry's text, for one bark program's defines. */
export function barkSource(defines: Record<string, string>, scan: boolean) {
  const tex = scan ? { TP: ', tC: texture_2d<f32>, tN: texture_2d<f32>, tD: texture_2d<f32>, sS: sampler', TA: ', tC, tN, tD, sS', TP0: 'tC: texture_2d<f32>, tN: texture_2d<f32>, tD: texture_2d<f32>, sS: sampler', TA0: 'tC, tN, tD, sS' } : { TP: '', TA: '', TP0: '', TA0: '' };
  const defs = { ...defines, ...tex, ARGS: BARK_ARGS.map(([n, t]) => `${n}: ${t}`).join(', ') };
  return {
    module: preprocessWith(pars + main, defs),
    entry: preprocessWith(entry, defs),
    getters: Object.fromEntries(Object.entries(getters).map(([k, v]) => [k, preprocessWith(v, defs)])) as typeof getters,
  };
}

import { preprocess } from './bark-pre';
const preprocessWith = (src: string, defs: Record<string, string>) => preprocess(src, defs);
