// Skin (succulent, bamboo, aquatic) and solid (rock, log, fungus, litter's bare parts) materials as TSL: hooks `skin`
// (here) and `solid` (tsl/solid.ts, re-exported through this file's `hooks`).
// The skin is skin.ts's GLSL translated node for node: a succulent's waxy bloom, mottle, stomata, ribs, felt, cork,
// spots, margins, spines and woody trunk; bamboo's striations, nodes and bloom; sea life's own skin (mottle, tips in a
// second colour, the cells by form: stony corallites, soft polyps with a velvet rim, sponge pores, shell growth lines,
// a sponge's oscula), all darkened in the creases by the mesh's occlusion, snow on top. The methods are those cited in
// skin.ts: Worley, "A Cellular Texture Basis Function", SIGGRAPH 1996 for the cells; Veron, "Corals of the World",
// 2000, and Bergquist, "Sponges", 1978, for their forms; Koenderink and Pont, "The Secret of Velvety Skin", 2003, for
// the polyps' fuzz; the grit chunk's (tsl/skin-grit.ts) for the noise and relief.
// Written for this project; no code copied.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as TSL from 'three/tsl';
// (TSL's typings do not follow chained arithmetic on nodes well enough to be worth fighting: its functions are taken
// loosely typed here)
const {
  Fn, float, vec3, vec4, attribute, uv, positionGeometry, normalGeometry, positionLocal, normalViewGeometry, faceDirection, positionViewDirection,
  fwidth, length, min, mix, smoothstep, step, clamp, abs, cos, sin, max, dot, normalize, floor, property, cameraWorldMatrix, materialColor, If, select,
} = TSL as any;
import { Color } from 'three';
import type { Recipe } from '@foliage/core';
import type { gpuHooks, WindSettings, WindUniforms } from '../index';
import { windNodes } from './wind';
import { withOutput } from './output';
import { vertexNormalShadowBias } from './leaf';
import { FwStandardMaterial, fnl, fwBump, fwFade, fwFbm, fwHash, fwNoise, fwTilt, instanceOrigin, lin, occlusionLight, snowLay, v3, type N } from './skin-grit';
import { hooks as solidHooks } from './solid';
import { hooks as dressHooks } from './dress';

/** skCell: the nearest two of one jittered feature point per lattice cell, over the 2 × 2 × 2 cells nearest (Worley
 * 1996): (d1, d2, the nearest cell's hash). */
export const skCell = fnl('fwsSkCell', 'vec3', [['p', 'vec3']], ([p]) => {
  const b = floor(p.sub(0.5)).toVar(), d1 = float(9).toVar(), d2 = float(9).toVar(), id = float(0).toVar();
  for (let i = 0; i < 8; i++) {
    const g = b.add(vec3(i % 2, Math.floor(i / 2) % 2, Math.floor(i / 4))).toVar(), h = fwHash(g).toVar();
    const d = length(p.sub(g).sub(0.5).sub(vec3(h, fwHash(g.add(17.3)), fwHash(g.add(41.1))).sub(0.5).mul(0.7))).toVar();
    If(d.lessThan(d1), () => { d2.assign(d1); d1.assign(d); id.assign(h); }).Else(() => { d2.assign(min(d2, d)); });
  }
  return vec3(d1, d2, id);
});

/** The cell pattern by form, as skin.ts's SEA_CELL. */
const SEA_CELL: Record<string, number> = { 'coral-branch': 1, 'coral-brain': 1, 'coral-fan': 2, anemone: 2, sponge: 3, shells: 4 };
const lum = (c: N, w: [number, number, number]) => vec3(dot(c, v3(...w)));

/** The skin material for a succulent's, a bamboo's or a sea creature's `bark` part (skin.ts's createSkinMaterial). */
export function createSkinNodeMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings) {
  const cane = recipe.kind === 'bamboo', sea = recipe.kind === 'aquatic';
  const m = new FwStandardMaterial();
  m.color = new Color(recipe.surface.bark);
  m.roughness = 0.6; m.metalness = 0; m.envMapIntensity = 0.6;
  m.name = 'foliage-skin';
  // (the shadow looked up from a point moved by normalBias along the vertex normal, as WebGL does, not along the bumped
  // shaded normal three's node shadow uses: T-1152, measured in loop/shots/gpu/r13-bias-*; tsl/leaf.ts has the why)
  vertexNormalShadowBias(m as any);
  const st = recipe.structure as unknown as Record<string, number | string>, a = st;
  const ribbed = st.form === 'column' || st.form === 'barrel';
  const cell = sea && +a.polyp > 0 ? (a.variant === 'pillar' ? 2 : SEA_CELL[String(a.form)] ?? 0) : 0;
  const size = Math.max(0.04, Math.min(+a.height || 1, +a.spread || 1)), osc = sea && +a.lobes > 0;
  const snow = recipe.snow ?? 0;
  // (the uniforms the classic one keeps on userData.wind: the shared wind and the plant's own settings, and the snow)
  const own = { ...shared, uHeight: { value: settings.height }, uSway: { value: settings.sway }, uFlutter: { value: settings.flutter }, uStiffness: { value: settings.stiffness }, uBrushLean: { value: settings.brushLean ?? 0 }, uBrushFlutter: { value: settings.brushFlutter ?? 0 }, ...(snow > 0 ? { uSnow: { value: Math.min(1, snow) } } : {}) };
  m.userData.wind = own;
  m.positionNode = windNodes(shared, settings).displace(positionLocal);

  const fwNrm = property('vec3', 'fwsNrm'), fwRough = property('float', 'fwsRough');
  const T = attribute('tint', 'float'), occ = attribute('occlusion', 'float'), P = positionGeometry, UV = uv();

  m.fwSurface = Fn(() => {
    const n0 = normalViewGeometry.mul(faceDirection).toVar();
    const px = length(fwidth(P)).toVar();
    const c = vec3(materialColor).toVar(), skH = float(0).toVar(), skR = float(0.6).toVar(), skF = float(0).toVar();
    let nrm: N;
    if (sea) {
      const CELLS = Math.max(0.0005, +a.polyp || 0.005), TIPS = +a.tips || 0, MOTF = 2.5 / size, MOT = a.variant === 'tube' ? 0.12 : 0.5;
      const LUMP = a.form === 'sponge' ? 0.6 + 0.6 * (+a.crinkle || 0) : 0.25, LUMPF = 9 / size, ROUGH = recipe.surface.barkRough ?? 0.6;
      const FUZZ = cell === 2 ? 0.7 : 0, RIBS = a.variant === 'barnacle' ? 6 : 0, OSC = 0.024;
      const TIPC = lin(recipe.surface.barkAccent, '#ffffff'), LEAFC = lin(recipe.surface.leaf, '#ffffff'), DEEP = lin(recipe.surface.barkDeep, '#000000');
      const mm = fwFbm(P.mul(MOTF)).toVar(), t = clamp(select(T.greaterThan(1.5), T.sub(2.0), T), 0.0, 1.0).toVar();
      const h = float(0).toVar(), wet = float(0).toVar();
      c.assign(select(T.greaterThan(1.5), LEAFC, c));
      c.assign(mix(c, TIPC, smoothstep(0.3, 0.95, t.add(mm.sub(0.5).mul(0.25))).mul(TIPS)));
      c.mulAssign(mm.sub(0.5).mul(MOT).add(1.0).add(fwNoise(P.mul(MOTF * 6)).sub(0.5).mul(0.5 * MOT).mul(fwFade(px.mul(MOTF * 6)))));
      if (cell > 0 && cell < 4) {
        const w = skCell(P.div(CELLS)).toVar(), fd = fwFade(px.div(CELLS).mul(0.8)).toVar();
        if (cell === 1) {
          const rim = smoothstep(0.14, 0.26, w.x).mul(float(1).sub(smoothstep(0.3, 0.44, w.x))), cup = float(1).sub(smoothstep(0.05, 0.22, w.x)).toVar(), wall = float(1).sub(smoothstep(0.0, 0.07, w.y.sub(w.x)));
          c.mulAssign(fd.mul(rim.mul(0.25).sub(cup.mul(0.6)).add(wall.mul(0.12)).sub(0.02)).add(1.0));
          h.assign(fd.mul(rim.mul(0.5).add(wall.mul(0.35)).sub(cup.mul(0.8)))); wet.assign(fd.mul(cup));
        } else if (cell === 2) {
          const pd = float(1).sub(smoothstep(0.04, 0.4, w.x)).toVar();
          c.assign(mix(c, TIPC, fd.mul(0.6).mul(pd)));
          h.assign(fd.mul(0.8).mul(pd)); skF.assign(FUZZ);
        } else {
          // (a pore fades by its own size, not the cell's, T-989)
          const fp = fwFade(px.div(CELLS).mul(4.0)).toVar();
          const hole = float(1).sub(smoothstep(0.07, 0.15, w.x)).mul(step(0.5, w.z)).toVar();
          c.mulAssign(float(1).sub(fp.mul(hole).mul(0.75)));
          h.assign(fp.mul(hole).negate()); wet.assign(fp.mul(hole));
        }
      } else if (cell === 4) {
        const gl = sin(UV.y.div(CELLS).mul(6.2832).add(fwNoise(P.div(CELLS).mul(0.3)).mul(3.0))).toVar(), lf = fwFade(fwidth(UV.y).div(CELLS).mul(1.5)).toVar();
        const seam = RIBS > 0 ? smoothstep(0.93, 0.995, cos(UV.x.mul(6.2832 * RIBS).add(fwNoise(P.mul(400.0)).mul(0.4)))) : float(0);
        c.mulAssign(float(1).sub(gl.mul(lf).mul(0.14)).mul(float(1).sub(seam.mul(0.3).mul(fwFade(fwidth(UV.x).mul(RIBS * 4))))));
        h.assign(gl.mul(lf).mul(0.4));
      }
      const lump = fwFbm(P.mul(LUMPF)).sub(0.5).mul(LUMP).mul(fwFade(px.mul(LUMPF)));
      skH.assign(h.mul(CELLS * 0.12).add(lump.div(LUMPF).mul(0.35)));
      skR.assign(clamp(mm.sub(0.5).mul(0.2).add(ROUGH).sub(wet.mul(0.3)), 0.15, 1.0));
      c.assign(mix(c, DEEP.mul(mm.mul(0.6).add(0.7)), float(1).sub(smoothstep(0.3, 0.9, occ)).mul(0.4)));
      if (osc) {
        // (an encrusting sponge's oscula and its tone by patch, T-1020: each patch, an instance, toned by where it stands)
        const I = instanceOrigin(), g = fwHash(floor(I.mul(37.0)).add(0.5)), g2 = fwHash(floor(I.mul(53.0)).add(3.5)).toVar();
        const w = skCell(P.div(OSC)).toVar(), f = fwFade(px.div(OSC).mul(3.0)).toVar(), on = step(0.45, w.z);
        const hole = on.mul(float(1).sub(smoothstep(0.1, 0.15, w.x))).toVar(), lip = on.mul(smoothstep(0.1, 0.16, w.x)).mul(float(1).sub(smoothstep(0.2, 0.34, w.x))).toVar();
        const cc = c.mul(g.mul(0.36).add(0.82)).mul(mix(v3(1.06, 0.97, 0.9), v3(0.94, 1.02, 1.08), g2)).toVar();
        cc.assign(mix(cc, lum(cc, [0.3, 0.55, 0.15]), g2.mul(0.25)));
        c.assign(cc.mul(float(1).sub(f.mul(hole).mul(0.8))).mul(f.mul(lip).mul(0.12).add(1.0)));
        skH.addAssign(f.mul(lip.sub(hole.mul(0.6))).mul(OSC * 0.25));
      }
      nrm = fwBump(n0, skH).toVar();
      const z = float(1).sub(abs(dot(nrm, positionViewDirection))).toVar();
      c.assign(mix(c, TIPC.mul(1.1), skF.mul(z).mul(z)));
    } else {
      const mm = fwNoise(P.mul(25.0)).mul(0.6).add(mix(0.2, fwNoise(P.mul(70.0)), fwFade(px.mul(70.0))).mul(0.4)).toVar();
      const stp = fwNoise(P.mul(600.0)).sub(0.5).toVar(), fs = fwFade(px.mul(600.0)).toVar();
      if (cane) {
        const s = sin(UV.x.mul(160.0).add(fwNoise(vec3(UV.x.mul(20.0), UV.y.mul(3.0), 0.0)).mul(0.8)).mul(6.2832)).mul(fwFade(fwidth(UV.x).mul(160.0))).toVar();
        const k = fwFbm(vec3(UV.x.mul(24.0), UV.y.mul(0.8), 1.0)).toVar();
        const ring = smoothstep(3.0, 10.0, fwidth(occ).div(max(fwidth(UV.y), 1e-5))).toVar();
        c.mulAssign(s.mul(0.12).add(1.0).mul(mix(0.75, 1.15, k)));
        c.assign(mix(c, lum(c, [0.3, 0.6, 0.1]).mul(1.3).add(0.03), ring.mul(0.6)));
        c.assign(mix(c, lum(c, [0.3, 0.6, 0.1]).mul(1.15), smoothstep(0.55, 0.8, mm).mul(0.25)));
        skH.assign(s.mul(0.25));
        skR.assign(k.mul(0.4).add(0.4).add(ring.mul(0.2)));
      } else {
        const RIB = ribbed ? +st.ribs || 0 : 0, WOOL = +st.wool || 0, CORK = ribbed ? +st.height * 0.12 : 0, SPOT = +st.spots || 0, EDGE = +st.edge || 0;
        const GLOSS = Math.max(0, 1 - 20 * (recipe.surface.barkRough ?? 0.6)), FROST = +st.tubercles ? +st.wool || 0 : 0;
        const EDGEC = lin(recipe.surface.barkAccent, '#ffffff'), SPINE = lin(recipe.surface.leaf, '#ffffff'), WOOD = lin(recipe.surface.barkDeep, '#000000');
        const on = step(0.01, T).toVar(), around = abs(cos(UV.x.mul(6.2832))).toVar();
        const b = smoothstep(0.35, 0.7, mm.add(normalize(normalGeometry).y.mul(0.3))).mul(0.25 * (1 - 0.6 * GLOSS)).toVar();
        const tp = clamp(smoothstep(0.7, 1.0, T.add(mm.mul(0.15))).add(on.mul(smoothstep(0.75, 0.97, around)).mul(smoothstep(0.2, 0.7, T)).mul(0.7)), 0.0, 1.0);
        c.assign(mix(c, v3(0.62, 0.2, 0.24).mul(dot(c, v3(0.5, 0.4, 0.1))).mul(1.5), tp.mul(0.55)));
        c.mulAssign(fwNoise(P.mul(150.0)).sub(0.5).mul(0.45).mul(fwFade(px.mul(150.0))).add(1.0).mul(stp.mul(0.4).mul(fs).add(1.0)));
        if (RIB >= 0.5) {
          const rb = cos(UV.x.mul(RIB * 6.2832)).mul(0.5).add(0.5).toVar(), rf = fwFade(fwidth(UV.x).mul(RIB * 3)).toVar(), cr = mix(0.1, smoothstep(0.9, 0.99, rb), rf);
          c.mulAssign(mix(0.5, 1.08, mix(0.6, smoothstep(0.0, 0.8, rb), rf)));
          c.assign(mix(c, v3(0.42, 0.4, 0.32), cr.mul(0.7 * WOOL).mul(fwNoise(P.mul(120.0)).mul(0.6).add(0.4))));
        }
        const ck = (CORK > 0 ? max(float(1).sub(smoothstep(0.0, CORK, P.y.add(mm.mul(0.3 * CORK)))), smoothstep(0.8, 0.9, fwNoise(P.mul(5.0))).mul(0.7).mul(float(1).sub(smoothstep(0.0, 5.0 * CORK, P.y)))) : float(0)).toVar();
        c.assign(mix(c, v3(0.16, 0.13, 0.09).mul(mm.mul(0.6).add(0.7)), ck.mul(smoothstep(0.3, 0.6, fwNoise(P.mul(40.0)).add(ck.mul(0.3))))));
        const sp = (SPOT > 0 ? on.mul(smoothstep(0.66, 0.72, fwNoise(vec3(UV.x.mul(12.0), UV.y.mul(90.0), T.mul(7.0))))).mul(fwFade(px.mul(90.0))).mul(SPOT) : float(0)).toVar();
        c.assign(mix(c, v3(0.55, 0.6, 0.45), sp.mul(0.8)));
        // (an edge of 0 gives smoothstep(1, 1, x) in the classic text, where it is multiplied by 0: left out here, as a
        // smoothstep with equal edges is not defined in WGSL)
        if (EDGE > 0) c.assign(mix(c, EDGEC, on.mul(smoothstep(1 - 0.3 * EDGE, 1 - 0.2 * EDGE, around)).mul(EDGE)));
        if (FROST > 0) c.assign(mix(c, v3(0.5, 0.5, 0.44), FROST * 0.5));
        c.assign(mix(c, lum(c, [0.3, 0.6, 0.1]).mul(v3(1.1, 1.18, 1.22)).add(0.03), b.mul(float(1).sub(ck))));
        const sn = step(0.9995, T).toVar();
        const tip = select(T.greaterThan(3.5), WOOD.mul(mm.mul(0.5).add(0.75)), select(T.greaterThan(2.75), v3(0.5, 0.47, 0.4), SPINE.mul(max(T.sub(2.0), 0.0).mul(1.2).add(0.7))));
        c.assign(mix(c, tip, sn));
        skH.assign(stp.mul(0.00025).add(sp.mul(0.0003)).mul(fs).mul(float(1).sub(sn)));
        skR.assign(mix(mix(mix(0.5, 0.95, max(b, ck)), 0.42, GLOSS), select(T.greaterThan(3.5), float(0.85), float(0.4)), sn));
      }
      c.assign(mix(c, lum(c, [0.3, 0.55, 0.15]).mul(v3(1.04, 1.0, 0.9)), float(1).sub(smoothstep(0.3, 0.9, occ)).mul(0.3)));
      nrm = (cane ? fwTilt(n0, UV, [skH, float(0)]) : fwBump(n0, skH)).toVar();
    }
    if (snow > 0) {
      // (snow, glsl/snow.ts: on the upper faces of rosettes, pads and culms; the world normal of the shaded surface)
      const up = cameraWorldMatrix.mul(vec4(nrm, 0.0)).xyz.y;
      const [sc, sr] = snowLay(snow, up, fwNoise(P.mul(6.0)).mul(0.6).add(fwNoise(P.mul(21.0)).mul(0.4)), c, skR);
      c.assign(sc); skR.assign(sr);
    }
    fwNrm.assign(nrm);
    fwRough.assign(skR);
    return vec4(c, 1.0);
  })();
  m.normalNode = fwNrm;
  m.roughnessNode = fwRough;
  m.fwAfterLight = occlusionLight(occ);
  return withOutput(m);
}

// (the tide dressing's layers, tsl/dress.ts, go out through here too, so tsl/register.ts needs no line of its own)
export const hooks: Partial<typeof gpuHooks> = { skin: createSkinNodeMaterial, ...solidHooks, ...dressHooks };
