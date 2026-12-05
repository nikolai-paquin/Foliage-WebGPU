// The tide dressing's two layers on a rock (dress.ts) as TSL: hooks `tideStain` and `tideBelt`, re-exported through
// tsl/skin.ts's `hooks`. Each is dress.ts's GLSL translated line for line, on its own copy of the rock's triangles
// within the tide (that copy carries the belts' `cover` attribute, and the host may be any mesh, a loaded model as
// well as a grown rock, so the layers are drawn over the rock rather than inside its material, as on WebGL):
//  - the stain: each band's paint by its density at the pixel, the grain two octaves of a lattice value noise (Perlin,
//    "An Image Synthesizer", SIGGRAPH 1985, values in place of gradients), mixed by weight;
//  - the belts: barnacles, mussels, coralline crust and green weed film, the shells drawn by a cellular basis on a 3D
//    jittered lattice (Worley, "A Cellular Texture Basis Function", SIGGRAPH 1996), the one on top where shells overlap
//    picked by a random layer, as a sparse convolution of shapes is (Lewis, "Algorithms for Solid Noise Synthesis",
//    SIGGRAPH 1989); sizes and colours after Lewis, "The Ecology of Rocky Shores", 1964; a warm reef's crust and turf
//    after Steneck 1986 and Littler and Littler 1984; relief as a height under the screen gradient (Mikkelsen 2010).
// Written for this project; no code copied.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as TSL from 'three/tsl';
// (TSL's typings do not follow chained arithmetic on nodes well enough to be worth fighting: taken loosely typed)
const {
  Fn, float, vec2, vec3, vec4, attribute, positionGeometry, normalGeometry, normalViewGeometry, faceDirection, fwidth, length, mix, smoothstep,
  step, clamp, abs, cos, sin, max, min, dot, normalize, floor, fract, sqrt, atan, cross, property, uniform, If, select, Discard,
} = TSL as any;
import { Vector2 } from 'three';
import type { gpuHooks } from '../index';
import { withOutput } from './output';
import { vertexNormalShadowBias } from './leaf';
import { FwStandardMaterial, fnl, fwBump, fwFade, fwFbm, fwHash, fwNoise, v3, type N } from './skin-grit';
import { skCell } from './skin';

const one = (x: N): N => float(1).sub(x);

// ---- the stain (dress.ts STAIN, STAIN_FRAG) ----

/** tB: 1 between a and b, soft over 0.08 at each end. */
const tB = (x: N, a: number, b: number): N => smoothstep(a - 0.04, a + 0.04, x).mul(one(smoothstep(b - 0.04, b + 0.04, x)));
/** tH: a sine hash of a lattice point, 0..1. */
const tH = fnl('fwsTideHash', 'float', [['p', 'vec3']], ([p]) => fract(sin(dot(p, v3(127.1, 311.7, 74.7))).mul(43758.5453)));
/** tV: value noise on the lattice, 0..1. */
const tV = fnl('fwsTideValue', 'float', [['p', 'vec3']], ([p]) => {
  const i = floor(p).toVar(), f0 = fract(p).toVar(), f = f0.mul(f0).mul(f0.mul(-2.0).add(3.0)).toVar();
  const h = (a: number, b: number, c: number) => tH(i.add(vec3(a, b, c)));
  return mix(mix(mix(h(0, 0, 0), h(1, 0, 0), f.x), mix(h(0, 1, 0), h(1, 1, 0), f.x), f.y),
    mix(mix(h(0, 0, 1), h(1, 0, 1), f.x), mix(h(0, 1, 1), h(1, 1, 1), f.x), f.y), f.z);
});
const tN = (p: N): N => tV(p).mul(0.65).add(tV(p.mul(2.3).add(7.0)).mul(0.35));

/** The bands' paint (dress.ts stain()): a see-through layer over the rock, `tide` and `low` in the host's frame. */
export function createTideStainMaterial(tide: number, low: number) {
  const m = new FwStandardMaterial();
  m.name = 'foliage-tide-stain';
  // (the shadow looked up from a point moved by normalBias along the vertex normal, as WebGL does, not along the bumped
  // shaded normal three's node shadow uses: T-1152, measured in loop/shots/gpu/r13-bias-*; tsl/leaf.ts has the why)
  vertexNormalShadowBias(m as N);
  m.roughness = 0.85; m.metalness = 0;
  m.transparent = true; m.depthWrite = false;
  m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
  // (the classic shader's uTide, the same numbers: (range, low water))
  const uTide = uniform(new Vector2(tide, low));
  m.userData.uTide = uTide;
  m.fwSurface = Fn(() => {
    const P = positionGeometry;
    const tA = P.y.sub(uTide.y).div(uTide.x).toVar(), tU = normalize(normalGeometry).y.toVar(), tS = clamp(tU.mul(-0.5).add(0.5), 0.0, 1.0);
    const tK = tN(P.mul(4.0)).toVar(), tM = tN(P.mul(13.0).add(3.0)).toVar();
    const tC = vec4(0.26, 0.23, 0.17, 1.0).mul(tB(tA, 0.5, 1.02).mul(0.6).mul(smoothstep(0.3, 0.8, tM)))
      .add(vec4(0.013, 0.013, 0.02, 1.0).mul(tB(tA, 0.2, 0.62).mul(smoothstep(0.4, 0.65, tK))))
      .add(vec4(0.07, 0.06, 0.015, 1.0).mul(tB(tA, -0.2, 0.3).mul(clamp(tU.add(0.7), 0.0, 1.0)).mul(0.8).mul(smoothstep(0.35, 0.6, tK))))
      .add(vec4(0.22, 0.12, 0.15, 1.0).mul(tB(tA, -9.0, 0.45).mul(tS.mul(0.35).add(0.05)).mul(smoothstep(0.3, 0.7, tM))))
      .add(vec4(0.01, 0.01, 0.008, 1.0).mul(tB(tA, 0.95, 1.25).mul(0.5).mul(smoothstep(0.3, 0.7, tK))))
      .add(vec4(0.012, 0.012, 0.01, 1.0).mul(tB(tA, -0.05, 0.05).mul(0.8).add(tB(tA, -9.0, 0.5).mul(0.25)))).toVar();
    return vec4(tC.rgb.div(max(tC.a, 1e-3)), min(tC.a, 0.9));
  })();
  return withOutput(m);
}

// ---- the belts (dress.ts SHELL, BELT_FRAG, WARM_BELT) ----

/** bSh: the shell over `p` (lattice units): of the feature points in the 27 cells round, each a shell measured in the
 * tangent plane of `n`, turned about `a` by its own random angle times `jit`, sized `lw` (length, width, taper), the
 * one on top where several cover p; (its coordinates q, q·q, its layer) or (0, 0, 9, -1) where none does. The 27
 * cells are unrolled here (one shader function, each cell's offset a constant). */
const bSh = fnl('fwsTideShell', 'vec4',
  [['p', 'vec3'], ['n', 'vec3'], ['a', 'vec3'], ['lw', 'vec3'], ['jit', 'float'], ['gone', 'float'], ['th', 'float']],
  ([p, n, a, lw, jit, gone, th]) => {
    const b = floor(p).toVar(), o = vec4(0.0, 0.0, 9.0, -1.0).toVar(), best = float(-9.0).toVar(), na = cross(n, a).toVar();
    for (let i = 0; i < 27; i++) {
      const g = b.add(vec3((i % 3) - 1, (Math.floor(i / 3) % 3) - 1, Math.floor(i / 9) - 1)).toVar();
      const h = vec3(fwHash(g), fwHash(g.add(17.3)), fwHash(g.add(41.1))).toVar();
      const d0 = p.sub(g).sub(0.1).sub(h.mul(0.8)).toVar(), dn = dot(d0, n).toVar();
      const s = fract(h.x.mul(7.0)).mul(0.4).add(0.7).mul(one(smoothstep(th.sub(0.2), th.add(0.2), abs(dn)))).toVar();
      const d = d0.sub(n.mul(dn)).toVar(), t = h.y.sub(0.5).mul(jit).toVar();
      const x = cos(t).mul(a).add(sin(t).mul(na)).toVar();
      const q = vec2(dot(d, x), dot(d, cross(n, x))).div(max(s, 1e-3).mul(lw.xy)).toVar();
      q.y.assign(q.y.div(max(0.2, lw.z.mul(q.x).add(1.0))));
      const r = dot(q, q).toVar(), k = h.z.add(one(r).mul(0.3)).toVar();
      If(s.greaterThanEqual(0.3).and(h.z.greaterThanEqual(gone)).and(r.lessThan(1.0)).and(k.greaterThan(best)), () => {
        best.assign(k); o.assign(vec4(q, r, h.z));
      });
    }
    return o;
  });

/** The belts' surface: colour and alpha, with the relief's height and roughness left in `bH`, `bR`. */
function beltSurface(warm: boolean, bH: N, bR: N) {
  return Fn(() => {
    const P = positionGeometry, Bc = attribute('cover', 'vec4');
    const mR = float(0.6).toVar();
    const px = length(fwidth(P)).toVar();
    const r = fwNoise(P.mul(130.0)).mul(0.3).add(fwNoise(P.mul(37.0)).mul(0.4)).add(fwNoise(P.mul(9.0)).mul(0.3)).sub(0.5);
    const e = smoothstep(vec4(0.42), vec4(0.58), Bc.add(r.mul(0.45))).toVar();
    e.x.assign(e.x.mul(one(e.y))); e.z.assign(e.z.mul(one(e.y)));
    const a = vec3(0.0).toVar(), k = vec3(0.0).toVar(), c = vec3(0.0).toVar(), nn = normalize(normalGeometry).toVar();
    const D = vec3(fwNoise(P.mul(3.0)), fwNoise(P.mul(3.0).add(11.0)), fwNoise(P.mul(3.0).add(23.0))).sub(v3(0.5, 0.6, 0.5)).toVar();
    const ax = normalize(D.sub(nn.mul(dot(D, nn))).add(1e-4)).toVar();
    // (acorn barnacles)
    If(e.x.greaterThan(0.0), () => {
      const m = bSh(P.div(0.011), nn, ax, v3(0.55, 0.55, 0.0), float(6.3), float(0.1), float(0.75)).toVar();
      const f = fwFade(px.div(0.011)).toVar(), ins = step(0.0, m.w).toVar(), ro = sqrt(m.z).toVar();
      const cone = ins.mul(one(smoothstep(0.5, 1.0, ro)));
      const hole = ins.mul(one(smoothstep(0.28, 0.36, abs(m.x).add(abs(m.y).mul(1.5)).add(sin(m.w.mul(40.0).add(m.x.mul(3.0))).mul(0.06))))).toVar();
      // (no shell: m.xy is (0, 0), where atan's angle is not defined; the plates are multiplied by 0 there anyway)
      const pl = select(ins.greaterThan(0.5), cos(atan(m.y, m.x).mul(6.0).add(m.w.mul(2.0))).mul(smoothstep(0.45, 0.6, ro)), float(0)).toVar();
      const sl = hole.mul(one(smoothstep(0.02, 0.06, abs(m.y)))).toVar();
      const ch = v3(0.19, 0.185, 0.165).mul(m.w.mul(0.4).add(0.75)).mul(float(1).sub(smoothstep(0.5, 1.0, ro).mul(0.3)).add(pl.mul(0.25)))
        .mul(mix(0.5, fwNoise(P.mul(900.0)), fwFade(px.mul(900.0))).mul(0.4).add(0.8));
      c.addAssign(e.x.mul(mix(v3(0.16, 0.152, 0.135), mix(ch, mix(v3(0.07, 0.065, 0.055), vec3(0.015), sl), hole), f)));
      a.x.assign(mix(0.85, ins, f));
      k.x.assign(cone.sub(hole.mul(0.5)).sub(sl.mul(0.4)).add(pl.mul(0.1)).mul(0.003).mul(f));
    });
    // (blue mussels)
    If(e.y.greaterThan(0.0), () => {
      const m = bSh(P.div(0.022), nn, ax, v3(1.0, 0.5, 0.3), float(0.9), float(0.0), float(0.95)).toVar();
      const f = fwFade(px.div(0.022)).toVar(), ins = step(0.0, m.w).toVar();
      const gl = sin(length(m.xy.sub(vec2(-1.0, 0.0))).mul(60.0).add(m.w.mul(4.0))).mul(fwFade(px.div(0.0015))).toVar();
      const ri = smoothstep(0.55, 1.0, m.z).toVar();
      const ed = ins.mul(one(smoothstep(one(clamp(px.mul(3.0 / 0.022), 0.12, 0.9)), 1.0, m.z))).toVar();
      const um = one(smoothstep(-0.95, -0.5, m.x)).mul(one(ri));
      const sh = mix(v3(0.007, 0.009, 0.022).mul(m.w.mul(0.4).add(0.8)).mul(gl.mul(0.04).add(1.0)), v3(0.0025, 0.0025, 0.004), ri).add(v3(0.016, 0.016, 0.018).mul(um));
      c.addAssign(e.y.mul(mix(v3(0.006, 0.007, 0.013), mix(vec3(0.0015), sh, ed), f)));
      a.y.assign(1.0);
      k.y.assign(ed.mul(0.006).mul(sqrt(max(one(m.z), 0.0)).mul(0.5).add(m.x.add(1.0).mul(0.25)).add(m.w.mul(0.5))).add(gl.mul(ins).mul(0.000006)).mul(f));
      mR.assign(mix(0.6, mix(1.0, 0.4, smoothstep(0.5, 1.0, ed)), f));
    });
    // (coralline crust; on a warm reef brighter, pinker in patches and nearly solid)
    If(e.z.greaterThan(0.0), () => {
      const w = skCell(P.div(0.004)).toVar();
      const f = fwFade(px.div(0.004)).toVar(), pore = one(smoothstep(0.06, 0.14, w.x)).toVar(), l = fwFbm(P.mul(60.0)).toVar();
      let tone = mix(warm ? v3(0.2, 0.085, 0.1) : v3(0.1, 0.05, 0.06), warm ? v3(0.24, 0.17, 0.16) : v3(0.12, 0.1, 0.095), smoothstep(0.4, 0.7, fwNoise(P.mul(7.0))));
      if (warm) tone = tone.mul(mix(vec3(1.0), v3(1.35, 1.05, 1.0), smoothstep(0.35, 0.75, fwNoise(P.mul(2.3).add(5.0))))).mul(mix(1.0, 1.4, smoothstep(0.45, 0.8, fwNoise(P.mul(4.1).add(9.0)))));
      c.addAssign(e.z.mul(tone).mul(l.mul(0.8).add(0.6)).mul(pore.mul(f).mul(0.5).add(1.0)));
      a.z.assign(warm ? smoothstep(0.05, 0.3, l.add(Bc.z.mul(0.3))) : smoothstep(0.2, 0.5, l.add(Bc.z.mul(0.3))));
      k.z.assign(l.mul(0.002).sub(pore.mul(f).mul(0.0004)));
    });
    // (the green weed film over the rest, in patches; a warm reef's olive-brown turf)
    const s = e.x.add(e.y).add(e.z).toVar(), al = min(1.0, dot(a, e.xyz)).toVar();
    const g0 = (warm ? fwFbm(P.mul(9.0)).mul(0.45).add(Bc.w.mul(0.55)) : fwFbm(P.mul(9.0)).mul(0.8).add(Bc.w.mul(0.2))).toVar();
    const gw = e.w.mul(mix(warm ? smoothstep(0.42, 0.6, g0).mul(0.95) : smoothstep(0.48, 0.68, g0).mul(0.7), smoothstep(0.64, 0.68, g0), e.y)).toVar();
    const o = gw.add(al.mul(one(gw))).toVar();
    If(o.lessThan(0.005), () => { Discard(); });
    const some = s.greaterThan(0.0), sd = max(s, 1e-6);
    const u = select(some, c.div(sd), vec3(0.0));
    const weed = warm
      ? v3(0.12, 0.095, 0.035).mul(fwNoise(P.mul(31.0)).mul(0.8).add(0.6)).mul(mix(vec3(1.0), v3(1.25, 1.0, 0.7), fwNoise(P.mul(3.0))))
      : v3(0.035, 0.07, 0.016).mul(fwNoise(P.mul(31.0)).mul(0.6).add(0.7));
    bH.assign(mix(select(some, dot(k, e.xyz).div(sd), float(0.0)), fwNoise(P.mul(150.0)).mul(0.0003), gw));
    bR.assign(mix(select(some, dot(vec3(0.92, mR, 0.8), e.xyz).div(sd), float(0.8)), 0.8, gw));
    return vec4(weed.mul(gw).add(u.mul(al).mul(one(gw))).div(o), o);
  })();
}

/** The belts' material (dress.ts belts()): a see-through layer over the rock and its paint; `warm`: a warm reef's. */
export function createTideBeltMaterial(warm = false) {
  const m = new FwStandardMaterial();
  m.name = 'foliage-tide-belt' + (warm ? '-warm' : '');
  // (the shadow looked up from a point moved by normalBias along the vertex normal, as WebGL does, not along the bumped
  // shaded normal three's node shadow uses: T-1152, measured in loop/shots/gpu/r13-bias-*; tsl/leaf.ts has the why)
  vertexNormalShadowBias(m as N);
  m.roughness = 0.7; m.metalness = 0;
  m.transparent = true; m.depthWrite = false;
  m.polygonOffset = true; m.polygonOffsetFactor = -3; m.polygonOffsetUnits = -3;
  const bH = property('float', 'fwsTideH'), bR = property('float', 'fwsTideR'), nrm = property('vec3', 'fwsTideN');
  const surface = beltSurface(warm, bH, bR);
  // (the relief from the surface's height; the colour is worked out first, in setupDiffuseColor, so bH is set by then)
  m.fwSurface = Fn(() => {
    const out = vec4(surface).toVar();
    nrm.assign(fwBump(normalViewGeometry.mul(faceDirection), bH));
    return out;
  })();
  m.normalNode = nrm;
  m.roughnessNode = bR;
  // (@foliage/export's sceneInput tells a warm reef's belt by its material's program key ending in '-warm', as the
  // classic one's does: three's own node key first, so the pipeline cache still follows the nodes)
  const nodeKey = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => nodeKey() + '|foliage-tide-belt' + (warm ? '-warm' : '');
  return withOutput(m);
}

export const hooks: Partial<typeof gpuHooks> = { tideStain: createTideStainMaterial, tideBelt: createTideBeltMaterial };
