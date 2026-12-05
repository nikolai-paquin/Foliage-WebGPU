// The grass field as TSL (grass-field.ts): hook `grassField`, the node material that stands in for the field's
// MeshLambertMaterial and its onBeforeCompile patch under WebGPU. A translation of this project's own GLSL in
// grass-field.ts, part by part, in the same order (read the comments there for the why of each step):
// - the vertex: the world cell from the camera's cell and the instance's offset, its two pcg3d hashes (Jarzynski and
//   Olano, "Hash Functions for GPU Rendering", JCGT 9(3), 2020) in 32-bit unsigned integers as the GLSL has them; the
//   tuft's root, the ground's height read with textureLoad and filtered by hand; the fades by band, mask, share, the
//   cleared discs and the seed heads' share; the tuft turned, standing on the ground; the field's own wind (the
//   travelling wave after Pelzer, "Rendering Countless Blades of Waving Grass", GPU Gems ch. 7, 2004, plus the shared
//   bend and a flutter; the field keeps its own wind code, so it does not go through tsl/wind.ts); the shading normal;
// - the colour per pixel (the blade's place along its length, tint, dry straw, tips, haze, gain, the ground's colour
//   at the feet and far out), the heads' picture with its sharpened alpha for alpha to coverage (Golus, "Anti-aliased
//   Alpha Test: The Esoteric Alpha To Coverage", 2017);
// - the light: Lambert, its direct part darkened down the blade by the sward's own shade and the sun through the
//   blades added, as the GLSL does after three's lights (a lighting model of our own, below).
// T-996's cheaper shadow lookups ('one', 'far', 'vertex'), cfg.shadowFilter: field-shadow.ts, given to the material as
// its context (T-1115).
import { DoubleSide, type Texture, type Vector4 } from 'three';
import { LightingModel, MeshLambertNodeMaterial, type Node } from 'three/webgpu';
import * as tsl from 'three/tsl';
import type { gpuHooks } from '../gpu-hooks';
import { withOutput } from './output';
import { fieldShadowContext, type FieldShadowMode } from './field-shadow';

/** What createGrassField tells the hook beyond the layer's uniforms: the options that change the GLSL's text. */
export interface FieldShaderConfig {
  share: boolean; rows: boolean; rowW: boolean; from: boolean; farLight: number; headCover: boolean; cobTip: boolean;
  /** CAP_PX, and the head picture's size in texels (HEAD_TEX_W * HEAD_VARIANTS, HEAD_TEX_H). */
  capPx: number; headTex: [number, number];
  /** T-996: the field's own shadow lookup (GrassFieldOptions.shadowFilter), or unset for the scene's filter. */
  shadowFilter?: FieldShadowMode | null;
}

type U = { value: unknown };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
// (TSL's TypeScript types are stricter than the node graph needs: the functions are taken untyped here)
const {
  BRDF_Lambert, Break, Discard, Fn, If, Loop, abs, attribute, cameraViewMatrix, clamp, diffuseColor, dot, exp, float, floor, fract, fwidth,
  ivec2, length, max, min, mix, normalView, normalize, positionGeometry, positionViewDirection, pow, reference, select, smoothstep, step,
  tanh, texture, textureLoad, transformNormalToView, uint, uniformArray, uv, uvec2, uvec3, varyingProperty, vec2, vec3, vec4, cos, sin,
} = tsl as N;

/** GLSL's mod for floats (x - y floor(x / y)); WGSL's % truncates, which differs below zero. */
const fmod = (x: N, y: number) => x.sub(floor(x.div(y)).mul(y));

/** pcg3d of Jarzynski and Olano 2020, on three 32-bit words, as grass-field.ts's gfPcg (wrapping unsigned arithmetic). */
const pcg = Fn(([v0]: N[]) => {
  const v = uvec3(v0).mul(uint(1664525)).add(uint(1013904223)).toVar();
  v.x.addAssign(v.y.mul(v.z)); v.y.addAssign(v.z.mul(v.x)); v.z.addAssign(v.x.mul(v.y));
  v.assign(v.bitXor(v.shiftRight(uvec3(16, 16, 16))));
  v.x.addAssign(v.y.mul(v.z)); v.y.addAssign(v.z.mul(v.x)); v.z.addAssign(v.x.mul(v.y));
  return v;
});

/** The light: three's Lambert for the direct and indirect light, the direct part times the sward's own shade, and for
 * the first directional light the sun through the blades (with the light's unshadowed colour, as the GLSL reads
 * directionalLights[0].color). */
class FieldLighting extends LightingModel {
  private seen = false;
  constructor(private shade: N, private through: N) { super(); }
  start(builder: N) { this.seen = false; super.start(builder); }
  direct({ lightDirection, lightColor, lightNode, reflectedLight }: N) {
    const irradiance = normalView.dot(lightDirection).clamp().mul(lightColor);
    let add = irradiance.mul(BRDF_Lambert({ diffuseColor: diffuseColor.rgb })).mul(this.shade);
    if (!this.seen && lightNode?.light?.isDirectionalLight) {
      this.seen = true;
      const bk = max(0, dot(positionViewDirection.negate(), lightDirection));
      add = add.add(diffuseColor.rgb.mul(lightNode.baseColorNode ?? lightColor).mul(this.through).mul(bk.mul(bk).mul(bk).add(0.15)));
    }
    reflectedLight.directDiffuse.addAssign(add);
  }
  indirect(builder: N) {
    const { ambientOcclusion, irradiance, reflectedLight } = builder.context;
    reflectedLight.indirectDiffuse.addAssign(irradiance.mul(BRDF_Lambert({ diffuseColor })));
    reflectedLight.indirectDiffuse.mulAssign(ambientOcclusion);
  }
}

class FieldMaterial extends MeshLambertNodeMaterial {
  gfShade: N = null; gfThrough: N = null;
  setupLightingModel() { return new FieldLighting(this.gfShade, this.gfThrough) as never; }
}

/** The field's node material for one layer (`own`: its uniforms, the same plain objects the classic material takes,
 * so update() and setClear drive this one too), its blades or (`heads`) its seed heads. */
export function createFieldMaterial(own: Record<string, U>, heads: boolean, cfg: FieldShaderConfig): FieldMaterial {
  // (read by the dotted path from `own`, not from the object in it, so a page that swaps in a new { value } after the
  // material is made (the field page's &gain, &sward, &through, &lift, &fargain, &depthp, for fitting) is followed, as
  // the classic patch picks up the swapped object when it compiles; T-1115)
  const f = (k: string) => reference(`${k}.value`, 'float', own) as N;
  const v2 = (k: string) => reference(`${k}.value`, 'vec2', own) as N;
  const v3 = (k: string) => reference(`${k}.value`, 'vec3', own) as N;
  const v4 = (k: string) => reference(`${k}.value`, 'vec4', own) as N;
  const c3 = (k: string) => reference(`${k}.value`, 'color', own) as N;
  const tex = (k: string) => own[k].value as Texture;

  const cam = v3('uCam'), cellSize = f('uCellSize'), band = v4('uBand'), far = v2('uFar');
  const capPx = f('uCapPx'), capOn = f('uCapOn'), turn = f('uTurn'), lift = f('uLift'), open = f('uOpen');
  const headP = f('uHeadP'), headN = f('uHeadN'), sway = f('uSway'), stiff = f('uStiff');
  const time = f('uTime'), wind = f('uWind'), windDir = v2('uWindDir'), bend = v2('uBend');
  const heightK = (own.uHeightK.value as { x: number; y: number; z: number });
  const mapsOn = own.uMapsOn.value as { x: number; y: number };
  const clear = uniformArray(own.uClear.value as Vector4[], 'vec4') as N, clearN = f('uClearN');

  // (the varyings: what the vertex works out for the pixels)
  const vBlade = varyingProperty('vec3', 'vGfBlade') as N, vTuft = varyingProperty('vec3', 'vGfTuft') as N;
  const vMix = varyingProperty('vec3', 'vGfMix') as N, vS = varyingProperty('float', 'vGfS') as N;
  const vNrm = varyingProperty('vec3', 'vGfNrm') as N, vUv = varyingProperty('vec2', 'vGfUv') as N;
  const vHa = varyingProperty('float', 'vGfHa') as N;

  const aCell = attribute('aCell', 'vec2') as N, aBlade = attribute('aBlade', 'vec3') as N, aRank = attribute('aRank', 'float') as N;
  const position = positionGeometry as N, normal = attribute('normal', 'vec3') as N;

  // The ground's height and slope at p (x, z): four texels fetched and filtered bilinearly by hand, as gfGround.
  const hTex = tex('uHeightMap') as Texture & { image: { width: number; height: number } };
  const ground = (p: N): N => {
    if (heightK.z < 0.5) return vec3(0);
    const sz = vec2(hTex.image.width, hTex.image.height), hxf = v4('uHeightXf'), hk = v3('uHeightK');
    const t = p.sub(hxf.xy).mul(hxf.zw).mul(sz).sub(0.5).toVar();
    const fr = fract(t), i = ivec2(floor(t)), hi = ivec2(hTex.image.width - 1, hTex.image.height - 1);
    const at = (dx: number, dy: number) => (textureLoad(hTex, clamp(i.add(ivec2(dx, dy)), ivec2(0, 0), hi)) as N).r;
    const h00 = at(0, 0).toVar(), h10 = at(1, 0).toVar(), h01 = at(0, 1).toVar(), h11 = at(1, 1).toVar();
    const h = mix(mix(h00, h10, fr.x), mix(h01, h11, fr.x), fr.y).mul(hk.x).add(hk.y);
    const tx = vec2(1).div(hxf.zw.mul(sz));
    return vec3(h, mix(h10.sub(h00), h11.sub(h01), fr.y).mul(hk.x).div(tx.x), mix(h01.sub(h00), h11.sub(h10), fr.x).mul(hk.x).div(tx.y));
  };

  const place = Fn(() => {
    // (the world cell and its hashes)
    const cw = floor(cam.xz.div(cellSize)).add(aCell).toVar();
    const uc = uvec2(ivec2(cw).add(ivec2(1048576, 1048576)));
    const s = uint(f('uSeed')).mul(uint(16)).add(uint(f('uLayer'))).toVar();
    const ha = vec3(pcg(uvec3(uc, s)).shiftRight(uvec3(8, 8, 8))).div(16777216.0).toVar();
    const hb = vec3(pcg(uvec3(uc, s.bitXor(uint(0x5bd1e995)))).shiftRight(uvec3(8, 8, 8))).div(16777216.0).toVar();
    const root = cw.add(ha.xy.mul(0.7)).add(0.15).mul(cellSize).toVar();
    if (cfg.rows) {
      const rw = v4('uGfRows'), across = dot(root, rw.xy).div(rw.z);
      root.subAssign(rw.xy.mul(fract(across.add(0.5)).sub(0.5)).mul(rw.z).mul(rw.w));
    }
    const g = vec3(ground(root)).toVar();
    const d = length(vec2(length(root.sub(cam.xz)), max(0, cam.y.sub(g.x).sub(1.7)))).toVar();
    const k = float(1).toVar(), q = fract(aRank.add(hb.x)).toVar();
    const wOut = band.w.sub(band.z);
    If(wOut.greaterThan(0), () => { const dv = mix(band.z, band.w, q); k.mulAssign(smoothstep(dv.sub(wOut.mul(0.08)).sub(0.03), dv, d).oneMinus()); });
    const wIn = band.y.sub(band.x);
    If(wIn.greaterThan(0), () => { const da = mix(band.x, band.y, fract(q.add(0.5))); k.mulAssign(smoothstep(da.sub(wIn.mul(0.08)).sub(0.03), da, d)); });
    if (cfg.from) { const fr = v2('uGfFrom'), df = mix(fr.x, fr.y, fract(q.add(0.25))); k.mulAssign(smoothstep(df.sub(0.3), df, d)); }
    const tn = vec3(1).toVar();
    if (mapsOn.x > 0.5) { const mxf = v4('uMaskXf'), m = (texture(tex('uMaskMap'), root.sub(mxf.xy).mul(mxf.zw)) as N).r; k.mulAssign(smoothstep(0, 0.12, m.sub(hb.y))); }
    if (mapsOn.y > 0.5) { const txf = v4('uTintXf'); tn.assign((texture(tex('uTintMap'), root.sub(txf.xy).mul(txf.zw)) as N).rgb); }
    if (cfg.share) {
      const B = v4('uGfShareB'), K = v3('uGfShareK');
      const p = root.mul(K.x), sv = (texture(tex('uGfShareMap'), vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8)))) as N).r;
      const w = K.y.oneMinus().mul(B.z).add(K.y.mul(clamp(sv.sub(B.x).div(K.z).add(0.5), 0, 1).sub(clamp(sv.sub(B.y).div(K.z).add(0.5), 0, 1))));
      k.mulAssign(smoothstep(0, 0.08, w.mul(B.w).sub(fract(hb.y.mul(13.17).add(hb.x.mul(5.31))))));
    }
    const tall = hb.z.sub(0.5).mul(0.3).add(1).toVar();
    Loop(8, ({ i }: N) => {
      If(float(i).greaterThanEqual(clearN), () => { Break(); });
      const c = clear.element(i);
      const e = clamp(length(root.sub(c.xy)).sub(c.z).div(max(1e-3, c.w)), 0, 1).toVar();
      k.mulAssign(smoothstep(0, 0.4, e));
      tall.mulAssign(e.mul(0.65).add(0.35));
    });
    if (heads) {
      const j = floor(aBlade.z.sub(1).mul(0.5));
      If(aBlade.z.greaterThan(0.5).and(j.greaterThanEqual(headN).or(fract(hb.z.mul(7.13).add(j.mul(0.618))).greaterThanEqual(headP))), () => { k.assign(0); });
    }
    vTuft.assign(tn.mul(fract(hb.z.mul(3.7)).mul(0.2).add(0.9)));
    const gn = normalize(vec3(g.y.negate(), 1, g.z.negate())).toVar();
    const a = ha.z.mul(6.2831853), ca = cos(a).toVar(), sa = sin(a).toVar();
    const up = normalize(mix(vec3(0, 1, 0), gn, 0.5)).toVar();
    const v = aBlade.x;
    const wv = sin(dot(root, windDir).mul(0.45).sub(time.mul(2.2)).add(hb.z.mul(1.5))).mul(0.5).add(0.5);
    const ln = sway.mul(wind.mul(wind).mul(wv.mul(0.32).add(0.18)).add(length(bend).mul(1.2))).div(stiff.add(0.6)).toVar();
    const fl = wind.mul(0.05).mul(sin(time.mul(6).add(hb.z.mul(40)).add(v.mul(2)))).toVar();
    const toR = vec3(root.x, g.x, root.y).sub(cam).toVar();
    const sView = abs(dot(normalize(toR), gn)).toVar();
    const graze = smoothstep(0.03, 0.12, sView).oneMinus().mul(smoothstep(12, 30, d)).toVar();
    if (cfg.headCover) {
      const A = v4('uGfHeadA');
      vHa.assign(A.x.add(A.y.mul(clamp(d.sub(A.z).div(max(1e-3, A.w.sub(A.z))), 0, 1))));
      if (heads) If(aBlade.z.greaterThan(0.5), () => { const cd = mix(A.z, A.w, q); k.mulAssign(smoothstep(cd.sub(0.3), cd, d).oneMinus()); });
    }
    const turnXZ = (p: N) => vec2(ca.mul(p.x).sub(sa.mul(p.z)), sa.mul(p.x).add(ca.mul(p.z)));
    const pos = vec3(0).toVar(), nrm = vec3(0, 1, 0).toVar();
    // (the wind's push on a point wy up the tuft: downwind, its drop keeping the blade's length)
    const blow = (wy: N) => {
      const pu = windDir.mul(ln.add(fl)).mul(v).mul(v).mul(wy).toVar();
      pos.assign(vec3(pos.x.add(pu.x), pos.y.sub(dot(pu, pu).div(max(0.02, wy.mul(2).add(1e-3))).mul(step(1e-4, wy))), pos.z.add(pu.y)));
    };
    if (!heads) {
      const aSide = attribute('aSide', 'vec2') as N;
      const sd = vec3(aSide.x, 0, aSide.y), hw = length(aSide);
      const cap = select(capOn.greaterThan(0.5).and(hw.greaterThan(0)), mix(1, min(1, capPx.mul(d).div(max(hw, 1e-9))), graze), float(1));
      const op = mix(1, open, smoothstep(0.4, 0.95, sView));
      const lp = position.sub(sd.mul(k.mul(cap).mul(op).oneMinus())).mul(vec3(1, tall, 1)).toVar();
      const xz = turnXZ(lp).toVar();
      pos.assign(vec3(root.x.add(xz.x), g.x.add(xz.x.mul(g.y)).add(xz.y.mul(g.z)), root.y.add(xz.y)).add(up.mul(lp.y)));
      blow(lp.y);
      if (cfg.rowW) {
        const rw = v4('uGfRows'), W = f('uGfRowW');
        const line = floor(dot(root, rw.xy).div(rw.z).add(0.5)).mul(rw.z), x = dot(pos.xz, rw.xy).sub(line).toVar();
        const dx = rw.xy.mul(W.mul(tanh(x.div(W))).sub(x));
        pos.assign(vec3(pos.x.add(dx.x), pos.y, pos.z.add(dx.y)));
      }
      const bn = vec3(ca.mul(normal.x).sub(sa.mul(normal.z)), normal.y, sa.mul(normal.x).add(ca.mul(normal.z)));
      nrm.assign(normalize(mix(bn, gn, 0.55)));
      vBlade.assign(aBlade);
      vS.assign(sView);
      vMix.assign(vec3(smoothstep(0, 0.55, v).oneMinus(), max(smoothstep(far.x, far.y, d), graze.mul(0.7)), lift.mul(smoothstep(0.12, 0.3, sView).oneMinus())));
    } else {
      const aOff = attribute('aOff', 'vec3') as N;
      const lp = position.mul(k).mul(vec3(1, tall, 1)).toVar();
      const xz = turnXZ(lp).toVar();
      pos.assign(vec3(root.x.add(xz.x), g.x.add(xz.x.mul(g.y)).add(xz.y.mul(g.z)), root.y.add(xz.y)).add(up.mul(lp.y)));
      const off = aOff.mul(k).mul(tall).toVar();
      const z = aBlade.z, stalk = select(z.greaterThan(0.5).and(fmod(z.sub(1), 2).lessThan(0.5)), float(1), float(0)).toVar();
      // (a stalk at least a pixel wide)
      If(stalk.greaterThan(0.5), () => { off.assign(aOff.mul(k).mul(max(1, capPx.div(cfg.capPx).mul(d).div(max(1e-5, length(aOff)))))); });
      If(turn.greaterThan(0.5).and(stalk.lessThan(0.5)), () => {
        const tc = normalize(cam.xz.sub(pos.xz).add(1e-4));
        off.assign(vec3(tc.y.mul(off.x), off.y, tc.x.negate().mul(off.x)));
      }).Else(() => { const o2 = turnXZ(off); off.assign(vec3(o2.x, off.y, o2.y)); });
      const wy = lp.y.add(max(0, off.y).mul(0.5).mul(stalk.oneMinus())).toVar();
      pos.addAssign(off);
      blow(wy);
      nrm.assign(normalize(mix(vec3(0, 1, 0), gn, 0.5)));
      vBlade.assign(aBlade);
      vUv.assign(uv());
      vS.assign(0);
      vMix.assign(vec3(0, max(smoothstep(far.x, far.y, d), graze.mul(0.7)), 0));
    }
    vNrm.assign(transformNormalToView(nrm));
    return pos;
  });

  // ---- the pixels ----
  const top = f('uTop'), haze = f('uHaze'), hazeFrom = f('uHazeFrom'), topFade = f('uGfTopFade'), groundBlend = f('uGroundBlend');
  const hazeOf = (): N => (cfg.headCover ? max(haze, exp(vHa.negate().div(max(vS, 0.02))).oneMinus()) : haze);
  const gfHz = clamp(hazeOf(), 0, 1);
  const topRise = top.mul(smoothstep(0.4, 0.95, vS)).add(1);
  const bx = clamp(vBlade.x, 0, 1);
  let gfV: N;
  if (cfg.farLight > 0) {
    const seen = v2('uGfSeen');
    const depth = select(vS.greaterThan(0), mix(min(1, vS.div(seen.x)).div(min(1, vS.div(seen.y))), 1, gfHz), float(1));
    gfV = pow(bx.oneMinus().mul(depth), topRise).oneMinus();
  } else gfV = pow(bx.oneMinus(), topRise).oneMinus();
  const gfTopK = topFade.mul(smoothstep(0.45, 0.9, vS));

  const colour = Fn(() => {
    const v = gfV.toVar(), t = vBlade.y.toVar();
    const z = vBlade.z, pt = fmod(z.sub(1), 2);
    const hd = step(0.5, z).mul(step(0.5, pt)).toVar();
    let hs: N = float(1), ha: N = float(1);
    if (heads) {
      // (sampled and differentiated outside any branch: WGSL asks for uniform control flow there)
      const hp = (texture(tex('uHeadTex'), vUv) as N).toVar();
      const fp = length(fwidth(vUv.mul(vec2(cfg.headTex[0], cfg.headTex[1]))));
      const sharp = mix(clamp(hp.a.sub(0.5).div(max(fwidth(hp.a), 1e-4)).add(0.5), 0, 1), hp.a, smoothstep(1, 3, fp));
      ha = select(hd.greaterThan(0.5), sharp, float(1)).toVar();
      If(ha.lessThan(0.02), () => { Discard(); });
      hs = select(hd.greaterThan(0.5), hp.r, float(1));
    }
    const leaf = c3('uLeaf'), straw = c3('uStraw'), V = f('uVariation');
    const bs = leaf.toVar();
    const gg = clamp(t.div(0.8), 0, 1);
    bs.mulAssign(mix(vec3(1), mix(vec3(0.86, 0.97, 1.1), vec3(1.12, 1.04, 0.7), gg), V));
    bs.mulAssign(fract(t.mul(7.31)).sub(0.5).mul(0.7).mul(V).add(1));
    const dr = smoothstep(0.83, 0.87, t).toVar();
    bs.assign(mix(bs, straw.mul(fract(t.mul(13.7)).mul(0.55).add(0.85)), dr));
    bs.mulAssign(pow(fract(t.mul(3.91)), 0.9).mul(1.05).add(0.42).mul(mix(vec3(0.92, 1, 1.1), vec3(1.12, 1.04, 0.8), fract(t.mul(5.37)).mul(dr.oneMinus()))));
    const rt = mix(vec3(dot(bs, vec3(0.3, 0.6, 0.1))), bs, 0.55).mul(mix(vec3(0.15, 0.21, 0.3), vec3(0.4, 0.38, 0.34), dr));
    const tp = bs.mul(cfg.cobTip ? mix(vec3(1.06, 1.1, 0.9), vec3(1.15, 1.08, 0.92), dr) : mix(vec3(1.85, 1.6, 0.5), vec3(1.15, 1.08, 0.92), dr));
    const c = mix(rt, bs, smoothstep(0.1, 1, v)).toVar();
    c.assign(mix(c, tp, smoothstep(0.5, 0.97, v)));
    if (!cfg.cobTip) c.assign(mix(c, straw.mul(fract(t.mul(19.1)).mul(0.4).add(0.95)), step(0.74, fract(t.mul(6.13))).mul(dr.oneMinus()).mul(smoothstep(0.84, 0.9, v))));
    const hc = mix(leaf, c3('uHeadC'), f('uHeadOwn').mul(0.4).add(0.6)).mul(1.25).toVar();
    c.assign(mix(c, hc, hazeOf().mul(smoothstep(hazeFrom, 1, v)).mul(step(0.5, z).oneMinus())));
    c.assign(mix(c, hc.mul(hs.mul(0.35).add(0.6)).mul(fract(t.mul(17.3)).mul(0.25).add(0.9)), hd));
    c.mulAssign(vTuft.mul(f('uGain')));
    c.assign(mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 0.9));
    const nearMix = vMix.x.mul(groundBlend);
    c.assign(mix(c, c3('uGround'), nearMix.mul(step(vMix.y, nearMix))));
    c.assign(mix(c, c3('uGroundFar'), vMix.y.mul(step(nearMix, vMix.y))));
    c.assign(mix(c, c3('uGround'), gfTopK));
    c.mulAssign(vMix.z.add(1));
    return vec4(c, ha);
  });

  const m = new FieldMaterial({ side: DoubleSide });
  m.positionNode = place();
  m.colorNode = colour();
  // (the normal: mostly the ground's already, never flipped on a back face, wholly the ground's as the blade goes over
  // to the ground's colour seen from above)
  const viewUp = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  const toUp = cfg.farLight > 0 ? max(gfTopK, vMix.y.mul(f('uGfFarLight')).mul(gfHz.oneMinus())) : gfTopK;
  m.normalNode = normalize(mix(normalize(vNrm), viewUp, toUp)) as Node;
  // (the sward's shade on the direct light, and the sun through the blade, for the lighting model)
  m.gfShade = mix(mix(f('uSward'), 1, smoothstep(0, 1, gfV)), 1, max(max(vMix.y, vMix.x.mul(groundBlend)), gfTopK));
  m.gfThrough = f('uThrough').mul(vMix.y.oneMinus()).mul(smoothstep(0.2, 1, vBlade.x));
  if (heads) m.alphaToCoverage = true;
  // (T-996: the field's own shadow lookup, read only where the renderer draws PCF shadows: see field-shadow.ts)
  if (cfg.shadowFilter) m.contextNode = fieldShadowContext(cfg.shadowFilter, Number((own.uLayer?.value as number) ?? 0), heads);
  return withOutput(m);
}

export const hooks: Partial<typeof gpuHooks> = {
  grassField: (own: Record<string, U>, heads: boolean, cfg: FieldShaderConfig) => createFieldMaterial(own, heads, cfg),
};
