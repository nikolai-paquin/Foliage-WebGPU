// The solid material (solid.ts: stone, bare wood and mushrooms; the rock, log and fungus kinds, and a fallen tree's
// root plate) as TSL: hook `solid`, re-exported through tsl/skin.ts's `hooks`. solid.ts's GLSL translated branch for
// branch; the mesh's tint says what each surface is (1 stone, 0 end grain, 0.1..0.3 bare wood, a break, a hollow, 0.4
// moss, 0.5 a pit, 0.6.. the fungus parts, 1.2/1.3 crystal and matrix, 1.4 driftwood), the pattern is worked out per
// pixel from the object's own position. The methods are those cited in solid.ts: value noise (Perlin, "An Image
// Synthesizer", 1985); a stone pack read by triplanar projection (Geiss, "Generating Complex Procedural Terrains Using
// the GPU", GPU Gems 3, 2007); relief as a height under the screen gradient (Mikkelsen 2010); end grain's rings as
// level sets of a growth coordinate (Peachey, "Solid Texturing of Complex Surfaces", SIGGRAPH 1985; Hoadley,
// "Understanding Wood", 2000), band-limited by level (Norton, Rockwood and Skolmoski, "Clamping", 1982); brown rot's
// cubical checking (Schwarze, "Fungal Strategies of Wood Decay in Trees", 2000); Worley's cells ("A Cellular Texture
// Basis Function", 1996) for vesicles and lichen crusts (Brodo, Sharnoff and Sharnoff, "Lichens of North America",
// 2001); a bracket's zones after Phillips, "Mushrooms", 1981; glow after Desjardin, Oliveira and Stevani, "Fungi
// bioluminescence revisited", 2008; crystals' reflection weighted by Schlick, "An Inexpensive BRDF Model for
// Physically-based Rendering", 1994; driftwood's weathering after Feist and Hon, in Rowell, "The Chemistry of Solid
// Wood", 1984. Written for this project; no code copied.
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as TSL from 'three/tsl';
// (TSL's typings do not follow chained arithmetic on nodes well enough to be worth fighting: its functions are taken
// loosely typed here)
const {
  Fn, float, vec2, vec3, vec4, attribute, uv, positionGeometry, normalGeometry, normalViewGeometry, normalWorldGeometry, positionWorld, faceDirection,
  positionViewDirection, fwidth, length, mix, smoothstep, step, clamp, abs, cos, sin, max, min, dot, normalize, floor, fract, sqrt, atan, pow, reflect,
  property, cameraWorldMatrix, uniform, texture, If, select, Discard, mod,
} = TSL as any;
import { Color, FrontSide, DoubleSide, Vector2, Vector3, type Texture } from 'three';
import type { Recipe } from '@foliage/core';
import type { gpuHooks, BarkTextures } from '../index';
import { ROCK_PACK } from '../extras';
import { withOutput } from './output';
import { vertexNormalShadowBias } from './leaf';
import { FwStandardMaterial, fnl, fwBump, fwFade, fwFbm, fwHash, fwNoise, mossNodes, occlusionLight, snowLay, v3, type N } from './skin-grit';

/** fwCell: the nearest of one jittered point per lattice cell over the 27 cells round (Worley 1996): (distance, its hash). */
const fwCell = fnl('fwsCell', 'vec2', [['p', 'vec3']], ([p]) => {
  const i = floor(p).toVar(), f = fract(p).toVar(), bx = float(9).toVar(), by = float(0).toVar();
  for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const c = i.add(vec3(x, y, z)).toVar(), r = vec3(x, y, z).add(vec3(fwHash(c), fwHash(c.add(11.0)), fwHash(c.add(23.0)))).sub(f).toVar(), d = dot(r, r).toVar();
    If(d.lessThan(bx), () => { bx.assign(d); by.assign(fwHash(c.add(37.0))); });
  }
  return vec2(sqrt(bx), by);
});
/** A growth ring: pale earlywood to a thin dark latewood line with a sharp outer edge. */
const fwRing = (y: N): N => { const f = fract(y).toVar(); return smoothstep(0.45, 0.95, f).mul(float(1).sub(smoothstep(0.96, 1.0, f))); };
const one = (x: N): N => float(1).sub(x);
const lumv = (c: N, w: [number, number, number] = [0.3, 0.55, 0.15]): N => vec3(dot(c, v3(...w)));

/** The solid material for a rock, log or mushroom recipe (solid.ts's createSolidMaterial); `scan` a loaded stone pack. */
export function createSolidNodeMaterial(recipe: Recipe, scan?: BarkTextures<Texture> | null) {
  const su = recipe.surface as Recipe['surface'] & Record<string, string | number | undefined>, st = recipe.structure as unknown as Record<string, number>;
  const col3 = (k: string, d: string) => { const c = new Color((su[k] as string | undefined) ?? d); return uniform(new Vector3(c.r, c.g, c.b)); };
  const pack = scan ? ROCK_PACK[String(su.barkPack)] : undefined;
  const rockLin = new Color((su.rock as string | undefined) ?? '#77736b');
  const dip = ['outcrop', 'wall'].includes(String(st.form)) ? (st.dip ?? 0) * Math.PI / 180 : 0;
  const U = {
    rock: col3('rock', '#77736b'), rockDark: col3('rockDark', '#3e3a34'), wood: col3('wood', '#c9a676'), woodDark: col3('woodDark', '#5a3e27'), bark: col3('bark', '#5b4636'),
    cap: col3('cap', '#7a4a2a'), stem: col3('stem', '#e8dfcf'), gill: col3('gill', '#d9c9ad'), spot: col3('spot', '#f3efe6'),
    rot: Math.max(0, Math.min(1, (st.hollow ?? 0) * 1.2 + (Number(su.moss ?? 0) - 0.35) * 2.5)),
    lichen: uniform(Number(su.lichen ?? 0)), heart: uniform(Number(su.heart ?? 0.6)), weather: uniform(Math.min(1, Number(su.moss ?? 0) * 1.4 + Number(su.lichen ?? 0))),
    saw: uniform(new Vector2(Math.cos(recipe.seed || 0) * 4, Math.sin(recipe.seed || 0) * 4)), rings: uniform(Math.max(8, (st.radius ?? st.host ?? 0.2) * 200)),
    tintVary: st.tintVary ?? 0, dip: uniform(new Vector3(-Math.sin(dip), Math.cos(dip), 0)),
    crown: uniform(st.crown ?? 0), crownC: col3('crown', '#6a4a30'), ageing: uniform(st.ageing ?? 0), zones: st.zones ?? 0, aged: col3('aged', '#5a4632'),
    hym: ['gills', 'ridges', 'pores', 'smooth'].indexOf(String(st.hymenium)), stemS: ['smooth', 'fibres', 'net', 'scales'].indexOf(String(st.stemSurface ?? 'fibres')),
    spots: uniform(st.spots ?? 0), spotScale: uniform(11 / Math.max(0.004, st.capSize ?? 0.05)),
    gloss: Number(su.gloss ?? 0), pits: Number(su.pits ?? 0), bands: Number(su.bands ?? 0), crust: Number(su.crust ?? 0), band: col3('band', '#d9c3a0'),
    strata: uniform(st.strata ?? 0), gills: uniform(st.gills ?? 24), seed: uniform(((recipe.seed || 0) * 0.618034) % 1 * 50),
    scanTint: uniform(new Vector3(...(pack ? pack.mean.map((mm, i) => Math.min(2.5, Math.max(0.4, [rockLin.r, rockLin.g, rockLin.b][i] / mm))) : [1, 1, 1]))),
    scanScale: pack?.metres ?? 1,
  };
  const glow = recipe.kind === 'fungus' ? Math.max(0, Math.min(1, Number(su.glow ?? 0))) : 0;
  const gem = recipe.kind === 'rock' && (st.form as unknown === 'crystals' || st.form as unknown === 'druse');
  const drift = recipe.kind === 'log' && st.form as unknown === 'driftwood';
  const crystal = Math.max(0, Math.min(1, Number(su.crystal ?? 0.8))), foot = col3('crystalFoot', '#f2eef6'), matrix = col3('matrixRock', '#6f665c');
  const accent = col3('barkAccent', '#8a6a4a'), flute = Math.max(0, Math.min(1, st.flutes ?? 0.6));
  const glowC = col3('glowColour', '#7dffb0'), glowOn = Math.max(0, ['gills', 'spots', 'cap', 'stem', 'all'].indexOf(String(su.glowOn ?? 'gills')));
  const snow = recipe.snow ?? 0;
  const moss = mossNodes(recipe);

  const m = new FwStandardMaterial();
  m.name = 'foliage-solid';
  m.color = new Color(0xffffff); m.roughness = 0.9; m.metalness = 0;
  m.side = recipe.kind === 'rock' ? FrontSide : DoubleSide;
  // (the shadow looked up from a point moved by normalBias along the vertex normal, as WebGL does, not along the bumped
  // shaded normal three's node shadow uses: T-1152, measured in loop/shots/gpu/r13-bias-*; tsl/leaf.ts has the why)
  vertexNormalShadowBias(m as N);

  const fwNrm = property('vec3', 'fwsNrm'), fwRough = property('float', 'fwsRough'), fwEm = property('vec3', 'fwsEm'), fwUnder = property('float', 'fwsUnder'), fwCode = property('float', 'fwsCode');
  const T = attribute('tint', 'float'), occ = attribute('occlusion', 'float'), O = positionGeometry, ON = normalGeometry, UV = uv();
  const W = positionWorld, WN = normalWorldGeometry;

  m.fwSurface = Fn(() => {
    const code = floor(T.mul(10.0).add(0.5)).toVar();
    const P = O.add(U.seed).toVar(), col = vec3(0).toVar();
    const gl = float(0).toVar(), n1 = fwFbm(P.mul(3.0)).toVar(), rough = float(0.9).toVar(), mo = float(0).toVar(), px = length(fwidth(O)).toVar();
    const g = fwNoise(P.mul(160.0)).sub(0.5).toVar(), gf = fwFade(px.mul(160.0)).toVar(), h = float(0).toVar(), under = float(0).toVar(), em = vec3(0).toVar(), spotM = float(0).toVar();
    const vNormal = normalViewGeometry, onrm = normalize(ON);
    const stone = () => {
      if (pack && scan) {
        const w0 = pow(abs(normalize(ON)), vec3(4.0)).toVar(), w = w0.div(w0.x.add(w0.y).add(w0.z)).toVar(), q = O.div(U.scanScale).toVar();
        const tri = (t: Texture) => texture(t, q.zy).rgb.mul(w.x).add(texture(t, q.xz).rgb.mul(w.y)).add(texture(t, q.xy).rgb.mul(w.z));
        col.assign(tri(scan.color).mul(U.scanTint).mul(0.7));
        const d = tri(scan.data).toVar();
        h.assign(d.r.mul(0.012 * U.scanScale).add(n1.mul(0.02))); rough.assign(mix(0.7, 1.0, d.g)); col.mulAssign(mix(0.6, 1.0, d.b));
      } else {
        const n2 = fwFbm(P.mul(13.0)).toVar(), n3 = fwNoise(P.mul(60.0)).toVar();
        h.assign(n1.mul(0.03).add(n2.mul(0.008)).add(n3.mul(0.0015)));
        col.assign(mix(U.rockDark, U.rock, smoothstep(0.25, 0.75, n1.mul(0.7).add(n2.mul(0.5)).sub(0.1))).mul(n3.mul(0.3).add(0.85)));
      }
      const sv = T.sub(1.0).mul(22.0).toVar();
      if (U.tintVary > 0) {
        const hu = fract(sv.mul(5.3).add(0.37)).toVar();
        const tone = select(hu.lessThan(0.25), v3(1.2, 1.0, 0.75), select(hu.lessThan(0.5), v3(1.25, 0.85, 0.65), select(hu.lessThan(0.75), v3(1.35, 1.35, 1.3), v3(0.55, 0.55, 0.6))));
        col.assign(mix(col, col.mul(tone), min(1.0, abs(sv).mul(1.5).add(0.3)).mul(U.tintVary)).mul(sv.mul(0.2).add(1.0)));
      }
      const pit = smoothstep(0.66, 0.82, fwNoise(P.mul(220.0).add(4.0))).mul(fwFade(px.mul(220.0))).toVar();
      h.addAssign(g.mul(0.0005).sub(pit.mul(0.0006)).mul(gf));
      col.mulAssign(g.mul(0.22).mul(gf).add(1.0).mul(one(pit.mul(0.08))));
      rough.assign(mix(rough, 1.0, pit).sub(one(n1).mul(0.12)).sub(step(0.55, fract(sv.mul(3.7).add(0.2))).mul(one(pit)).mul(U.tintVary * 0.45)));
      col.mulAssign(sin(dot(O, U.dip).mul(38.0).add(n1.mul(5.0))).mul(U.strata.mul(0.18)).add(1.0));
      const li = smoothstep(0.62, 0.66, fwFbm(P.mul(9.0).add(3.0)).add(WN.y.mul(0.25))).mul(U.lichen);
      col.assign(mix(col, mix(v3(0.42, 0.45, 0.36), v3(0.45, 0.2, 0.05), step(0.7, fwNoise(P.mul(4.0)))), li.mul(0.85)));
      if (U.bands > 0) {
        const by = dot(O, U.dip).add(n1.sub(0.5).mul(0.03)).toVar(), t = by.mul(20.0).add(fwNoise(vec3(by.mul(3.0), U.seed, 0.0)).mul(2.5)).add(U.seed).toVar();
        const id = floor(t).toVar(), f = fract(t).toVar(), lam = sin(t.mul(9.0).add(n1.mul(3.0))).mul(0.5).add(0.5);
        let bc: N = vec3(0);
        for (let k = 0; k < 2; k++) {
          const hh = fwHash(vec3(id.add(k).mul(0.371), 5.3, 1.7)).toVar(), h2 = fwHash(vec3(id.add(k).mul(0.293), 2.1, 7.9));
          const pal = select(hh.lessThan(0.6), mix(U.rockDark, U.rock, hh.div(0.6)), select(hh.lessThan(0.88), mix(U.rock, U.band, 0.35), U.band));
          bc = bc.add((k === 0 ? one(smoothstep(0.8, 1.0, f)) : smoothstep(0.8, 1.0, f)).mul(pal).mul(h2.mul(0.25).add(0.85)));
        }
        col.assign(mix(col, bc.mul(n1.mul(0.3).add(0.78).add(lam.mul(0.12).mul(fwFade(px.mul(60.0))))).mul(fwNoise(P.mul(45.0)).mul(0.24).add(0.88)).mul(g.mul(0.3).mul(gf).add(1.0)), U.bands));
      }
      if (U.pits > 0) {
        const ph = float(0).toVar(), pin = float(0).toVar();
        for (let k = 0; k < 3; k++) {
          const sc = [9, 24, 70][k], c = fwCell(P.mul(sc).add(k * 7)).toVar(), r = c.y.mul(0.32).add(0.18).mul(U.pits * (k === 2 ? 0.8 : 1)).toVar();
          const e = one(smoothstep(r.mul(0.75), r, c.x.add(n1.sub(0.5).mul(0.06)))).toVar(), fd = fwFade(px.mul(sc * 2)).toVar();
          ph.assign(max(ph, e.mul(fd).mul(sqrt(max(0.0, one(c.x.div(r))))).div(sc))); pin.assign(max(pin, e.mul(fd)));
        }
        col.mulAssign(one(pin.mul(0.75))); h.subAssign(ph.mul(0.35)); rough.assign(mix(rough, 1.0, pin));
      }
      if (U.crust > 0) {
        const w = onrm.y.mul(0.45).add(dot(onrm, moss.dir).mul(0.3)).add(U.crust * 0.9 - 0.35).add(fwFbm(P.mul(2.0).add(9.0)).sub(0.5).mul(0.25)).toVar();
        for (let k = 0; k < 2; k++) {
          const c = fwCell(P.mul(k === 0 ? 5 : 13).add(k * 3)).toVar();
          const r = clamp(w, 0.0, 1.0).mul(c.y.mul(0.45).add(0.35)).add(fwNoise(P.mul(40.0)).sub(0.5).mul(0.08)).toVar();
          const e = one(smoothstep(r.sub(0.03), r, c.x)).toVar(), cr = fwNoise(P.mul(260.0)).mul(fwFade(px.mul(260.0))).toVar();
          const lc = select(c.y.lessThan(0.45), v3(0.6, 0.19, 0.02), select(c.y.lessThan(0.85), v3(0.33, 0.39, 0.22), v3(0.5, 0.5, 0.44)));
          col.assign(mix(col, lc.mul(cr.mul(0.35).add(0.8)).mul(smoothstep(r.mul(0.6), r, c.x).mul(0.25).add(1.0)), e.mul(step(0.08, w))));
          h.addAssign(e.mul(cr.mul(0.0006).add(0.0006)).mul(step(0.08, w)));
        }
      }
      if (U.gloss > 0) {
        gl.assign(U.gloss);
        h.assign(mix(h, sin(fwFbm(P.mul(1.3)).mul(55.0)).mul(0.0015).mul(fwFade(px.mul(60.0))), U.gloss));
        col.mulAssign(1 - 0.5 * U.gloss);
      }
      mo.assign(moss.mask(O, onrm, one(smoothstep(0.3, 0.6, n1))));
    };
    const gemBranch = () => {
      const zu = UV.x, cid = fract(UV.y).toVar(), fc = floor(UV.y.mul(0.5).add(0.01)).toVar();
      If(code.equal(13), () => {
        const m1 = fwFbm(P.mul(45.0)).toVar(), n2 = fwFbm(P.mul(160.0)).toVar(), sp = fwNoise(P.mul(600.0)).mul(fwFade(px.mul(600.0))).toVar();
        const host = matrix.mul(m1.mul(0.8).add(0.55)).mul(n2.mul(0.4).add(0.8)).mul(sp.mul(0.3).add(0.85));
        const rind = mix(foot, vec3(0.9), smoothstep(0.2, 0.4, max(foot.x, max(foot.y, foot.z))).mul(0.6)).mul(n2.mul(0.25).add(0.8));
        col.assign(mix(rind, host, smoothstep(0.05, 0.22, zu.add(m1.sub(0.5).mul(0.2)))));
        col.assign(mix(col, U.rock.mul(0.7), smoothstep(0.7, 0.85, fwNoise(P.mul(120.0))).mul(one(smoothstep(0.0, 0.25, zu))).mul(0.7)));
        h.assign(m1.mul(0.0012).add(n2.mul(0.0003)).add(sp.mul(0.00006)));
      }).Else(() => {
        const ndv = abs(normalize(vNormal).z).toVar();
        const veil = smoothstep(0.55, 0.85, fwNoise(vec3(zu.mul(5.0), cid.mul(40.0), 0.0).add(P.mul(25.0)))).mul(fwFade(px.mul(25.0)));
        const bc = mix(foot, U.rock, smoothstep(0.0, 0.5, zu.add(fwNoise(P.mul(40.0)).sub(0.5).mul(0.15)))).mul(cid.sub(0.5).mul(0.6 * U.tintVary).add(1.0));
        col.assign(mix(U.rockDark, bc, pow(one(ndv), 2.0).mul(0.6).add(0.15)).mul(0.22));
        col.assign(mix(col, foot, veil.mul(0.35).add(step(1.5, fc).mul(0.6))));
        h.assign(step(fc, 0.5).mul(0.00003).mul(sin(zu.mul(150.0).add(fwNoise(P.mul(30.0)).mul(6.0)))).mul(fwFade(px.mul(300.0))));
        gl.assign(crystal);
      });
      col.divAssign(mix(0.62, 1.0, smoothstep(-0.02, 0.18, W.y)));
    };
    const driftBranch = () => {
      const q = UV, rid = clamp(T.sub(1.4).mul(25.0), 0.0, 1.0).toVar(), up = normalize(WN).y.toVar(), qw = length(fwidth(q)).add(1e-5).toVar();
      const gn = fwFbm(vec3(q.mul(22.0), 0.0).add(P.mul(2.2))).toVar(), gw = fwidth(gn).add(0.1);
      const gr = pow(one(smoothstep(0.0, gw, abs(gn.sub(0.5)))), 2.0).mul(smoothstep(0.3, 0.6, fwNoise(vec3(q.mul(7.0), 1.0).add(P.mul(1.3))))).mul(fwFade(qw.mul(25.0))).toVar();
      const g2 = fwNoise(vec3(q.mul(110.0), 5.0).add(P.mul(6.0))).toVar(), gr2 = one(smoothstep(0.0, fwidth(g2).add(0.05), abs(g2.sub(0.5)))).mul(fwFade(qw.mul(150.0))).mul(0.6).toVar();
      const fb = fwNoise(vec3(q.mul(400.0), 2.0).add(P.mul(9.0))).sub(0.5).mul(fwFade(qw.mul(400.0))).toVar(), wx = fwFbm(P.mul(2.5).add(3.0)).toVar(), stn = smoothstep(0.55, 0.75, fwFbm(P.mul(3.0).add(9.0)));
      col.assign(mix(U.bark, U.wood, clamp(rid.mul(0.7).add(0.3).add(up.mul(0.2)).add(wx.sub(0.5).mul(0.6)), 0.0, 1.0)));
      col.assign(mix(col, lumv(col).mul(v3(0.96, 0.98, 1.0)), smoothstep(0.5, 0.7, wx).mul(0.4)));
      col.assign(mix(col, accent, stn.mul(0.55).mul(one(rid))));
      col.mulAssign(fb.mul(0.5).add(1.0).mul(fwNoise(vec3(q.mul(60.0), 4.0).add(P.mul(3.0))).mul(0.44).add(0.78)));
      col.assign(mix(col, U.woodDark, clamp(max(gr, gr2).mul(flute * 0.9).add(one(smoothstep(0.35, 0.95, occ)).mul(0.4)), 0.0, 1.0)));
      col.mulAssign(mix(vec3(1.0), v3(0.96, 1.0, 1.06), max(up, 0.0).mul(0.5)));
      h.assign(gr.add(gr2.mul(0.4)).mul(-flute * 0.006).add(fb.mul(0.0005)));
      col.mulAssign(0.72); rough.assign(1.0);
    };
    const endGrain = () => {
      const sd = fwNoise(O.mul(0.8).add(3.1)).mul(6.0).add(U.seed).toVar(), r0 = length(UV).toVar(), da = length(fwidth(UV)).add(1e-5).toVar();
      const q = UV.sub(vec2(cos(sd.mul(2.3)), sin(sd.mul(2.3))).mul(0.1).mul(one(r0.mul(r0)))).toVar();
      const r = length(q).toVar(), ang = atan(q.y, q.x).mul(0.15915).toVar(), dir = q.div(max(r, 1e-3)).toVar();
      const t = clamp(r.mul(fwFbm(vec3(q.mul(2.5), sd)).sub(0.5).mul(0.1).add(1.0)), 0.0, 1.0).toVar();
      const y = U.rings.mul(t).mul(t.mul(0.35).add(0.65)).add(fwNoise(vec3(t.mul(U.rings).mul(0.16), sd, 0.0)).mul(1.3)).add(fwNoise(vec3(t.mul(U.rings).mul(0.5), sd, 2.0)).mul(0.4)).add(fwNoise(vec3(dir.mul(3.0), sd.add(t.mul(4.0)))).mul(0.6)).toVar();
      const qx = q.dFdx(), qy = q.dFdy();
      const dy = U.rings.mul(t.mul(0.7).add(0.65)).mul(max(abs(dot(qx, dir)), abs(dot(qy, dir)))).mul(1.6).add(1e-4).toVar();
      const late = mix(0.25, fwRing(y.div(12.0)).mul(0.6).add(0.12), fwFade(dy.div(5.0))).toVar();
      late.assign(mix(late, fwRing(y.mul(0.25)).mul(0.85).add(0.08), fwFade(dy.mul(0.7))));
      late.assign(mix(late, fwRing(y), fwFade(dy.mul(2.5))));
      const hb = floor(U.rings.mul(0.5).add(fwFbm(vec3(dir.mul(1.3), sd.add(5.0))).sub(0.5).mul(3.0))).toVar(), heart = one(smoothstep(hb.sub(dy).sub(0.1), hb.add(dy), y)).toVar();
      col.assign(mix(U.wood.mul(0.62), mix(U.wood, U.woodDark, U.heart.mul(0.45).add(0.3)).mul(v3(1.0, 0.88, 0.76)), heart.mul(U.heart)));
      col.mulAssign(smoothstep(0.6, 0.9, r0).mul(one(heart)).mul(0.1).add(1.0));
      col.assign(mix(col, min(col, U.woodDark.mul(1.15)), late.mul(U.heart.mul(0.35).add(0.55))));
      const ray = smoothstep(0.84, 0.95, fwNoise(vec3(ang.mul(330.0).add(n1.mul(3.0)), t.mul(n1.mul(20.0).add(18.0)), sd))).mul(fwFade(da.div(max(r, 0.02)).mul(160.0))).mul(smoothstep(0.02, 0.12, r));
      col.assign(mix(col, col.mul(1.12).add(0.01), ray.mul(0.3)));
      const s = ang.mul(7.0).add(fwFbm(vec3(q.mul(3.0), sd.add(7.0))).sub(0.5).mul(0.7)).toVar(), hh = fwHash(vec3(floor(s.add(0.5)), U.seed, 3.0)).toVar(), L = fract(hh.mul(7.0)).mul(0.45).add(0.2).toVar();
      const d = abs(fract(s.add(0.5)).sub(0.5)).mul(0.8976).mul(r).toVar();
      const w = select(hh.lessThan(0.45), float(0.0), select(hh.lessThan(0.72), max(0.0, r.sub(1.0).add(L).div(L)).mul(0.03), max(0.0, one(r.div(L))).mul(0.014))).toVar();
      const crack = one(smoothstep(w.mul(0.3), w.add(da), d)).mul(min(1.0, w.div(da))), stain = one(smoothstep(w, w.mul(3.0).add(0.01), d)).mul(step(0.001, w)).toVar();
      col.mulAssign(one(crack.mul(0.85)).mul(one(stain.mul(0.25).mul(U.weather.add(0.3)))));
      col.assign(mix(col, U.woodDark.mul(0.45), one(smoothstep(0.008, da.add(0.02), r)).mul(0.8)));
      col.assign(mix(col, U.woodDark.mul(0.5), smoothstep(0.92, 0.935, r0).mul(0.8)));
      const rb = smoothstep(0.945, da.add(0.955), r0.add(n1.sub(0.5).mul(0.012))).toVar();
      col.assign(mix(col, U.bark.mul(fwNoise(vec3(dir.mul(70.0), r0.mul(30.0))).mul(0.35).add(0.4)), rb));
      col.assign(mix(col, lumv(col).mul(v3(0.85, 0.85, 0.82)), U.weather.mul(0.6).add(0.12)));
      col.mulAssign(one(U.weather.mul(0.35).mul(one(r))));
      const saw = fract(length(UV.sub(U.saw)).mul(45.0).add(n1.mul(1.5))).mul(fwFade(da.mul(140.0))).mul(one(U.weather)).toVar();
      h.assign(late.mul(-0.0003).mul(fwFade(dy.mul(3.0))).sub(stain.mul(0.002)).add(saw.mul(0.00012)).add(g.mul(0.0003).mul(gf)).add(rb.mul(0.002)));
      col.mulAssign(g.mul(0.12).mul(gf).add(1.0).sub(saw.mul(0.015)));
      rough.assign(0.97);
      mo.assign(moss.mask(O, onrm, 0.0).mul(0.85).mul(smoothstep(0.55, 0.95, r0)));
    };
    const rotBreak = () => {
      const sv = T.mul(10.0).sub(1.0).toVar(), cr = step(0.42, sv).toVar(), rf = clamp(sv.sub(0.425).mul(14.3), 0.0, 1.0).toVar(), ca = UV.x.mul(6.2832).toVar();
      const fq = select(cr.greaterThan(0.5), vec3(cos(ca).mul(22.0), sin(ca).mul(22.0), UV.y.mul(4.0)), vec3(UV.x.mul(300.0), UV.y.mul(2.0), U.seed)).toVar();
      const fw = length(fwidth(fq.xy)).toVar();
      const fe = fwFade(fw).mul(one(cr.mul(one(smoothstep(0.05, 0.3, rf))))), fb = one(abs(fwNoise(fq).mul(2.0).sub(1.0))).mul(fe).toVar(), fb2 = fwNoise(fq.mul(v3(4.0, 4.0, 2.0))).sub(0.5).mul(fwFade(fw.mul(4.0))).toVar();
      const lm = dot(U.wood, v3(0.3, 0.55, 0.15)).toVar(), wz = smoothstep(0.35, 0.7, fwFbm(P.mul(3.0).add(5.0)));
      col.assign(mix(U.wood.mul(v3(0.8, 0.72, 0.62)), vec3(lm).mul(v3(0.8, 0.77, 0.72)), wz.mul(0.4).add(0.25)));
      const br = smoothstep(0.5, 0.6, fwFbm(P.mul(4.5).add(11.0)).add(cr.mul(one(rf)).mul(0.12))).toVar();
      const c3 = P.mul(40.0).add(vec3(fwNoise(P.mul(11.0)), fwNoise(P.mul(11.0).add(3.0)), fwNoise(P.mul(11.0).add(6.0)))).add(vec3(fwNoise(P.mul(27.0)), fwNoise(P.mul(27.0).add(5.0)), fwNoise(P.mul(27.0).add(9.0))).mul(0.6)).toVar();
      const cd = float(0.5).sub(abs(fract(c3).sub(0.5))).toVar(), dm = min(cd.x, min(cd.y, cd.z)).toVar();
      const ck = one(smoothstep(0.02, px.mul(40.0).add(0.06), dm)).mul(fwFade(px.mul(40.0))).mul(step(0.4, fwHash(floor(c3).add(step(cd, vec3(dm.add(1e-4))).mul(7.0))))).mul(br.mul(0.9).add(0.1)).toVar();
      const pk = fwFbm(P.mul(70.0)).toVar(), pit = smoothstep(0.62, 0.8, fwNoise(P.mul(45.0).add(2.0))).mul(fwFade(px.mul(45.0))).toVar();
      col.assign(mix(col, mix(U.woodDark, U.wood, 0.35).mul(v3(1.05, 0.8, 0.62)).mul(fwNoise(P.mul(25.0)).mul(0.4).add(0.8)), br.mul(0.85)));
      col.mulAssign(fb.mul(0.4).add(0.78).add(fb2.mul(0.2)).mul(one(ck.mul(0.7))).mul(one(pit.mul(0.4))).mul(pk.mul(0.3).add(0.85)));
      col.assign(mix(col, vec3(lm).mul(1.1), one(cr).mul(smoothstep(0.6, 1.0, UV.y)).mul(0.35)));
      mo.assign(cr.mul(moss.mask(O, onrm, 0.0)).mul(smoothstep(0.75, 0.97, rf.add(pk.sub(0.5).mul(0.2)))));
      h.assign(fb.mul(0.0012).add(fb2.mul(0.0006)).sub(ck.mul(br.mul(0.002).add(0.001))).sub(pit.mul(0.0018)).add(pk.mul(0.002)).add(cr.mul(fwFbm(P.mul(25.0)).mul(0.006).add(fwFbm(P.mul(7.0)).mul(0.01)))));
      rough.assign(0.95);
    };
    const bareWood = () => {
      const u = UV.x, t = UV.y, sv = T.mul(10.0).sub(1.0).toVar(), fu = fwidth(u).toVar(), a0 = fwFade(fu.mul(300.0)), a1 = fwFade(fu.mul(1200.0)), a2 = fwFade(fu.mul(4000.0));
      const f0 = fwNoise(vec3(u.mul(300.0), t.mul(1.5), U.seed.add(2.0))).toVar(), f1 = fwNoise(vec3(u.mul(1200.0), t.mul(3.0), U.seed)).toVar(), f2 = fwNoise(vec3(u.mul(4000.0), t.mul(7.0), U.seed.add(1.0)));
      const fib = f0.sub(0.5).mul(1.2).mul(a0).add(f1.sub(0.5).mul(a1)).add(f2.sub(0.5).mul(0.7).mul(a2)).toVar(), gap = one(smoothstep(0.1, 0.3, f0)).mul(a0).toVar();
      const lw = one(smoothstep(0.03, fu.mul(30.0).add(0.07), abs(fract(u.mul(30.0).add(sv.mul(20.0))).sub(0.5)))).mul(step(0.22, abs(sv))).mul(fwFade(fu.mul(60.0))).toVar();
      const tp = smoothstep(0.55, 1.0, t).mul(f1.mul(0.6).add(0.4)).toVar();
      col.assign(U.wood.mul(mix(v3(1.06, 0.97, 0.84), v3(0.82, 0.83, 0.84), sv.mul(1.25).add(0.5))).mul(fib.mul(0.7).add(0.8)).mul(one(gap.mul(0.6))));
      col.mulAssign(mix(0.3, 1.0, smoothstep(0.0, 0.5, t)));
      col.assign(mix(col, U.wood.mul(1.12).add(0.02), tp.mul(0.55)));
      col.assign(mix(col, U.woodDark.mul(0.6), lw.mul(0.8)));
      h.assign(fib.mul(0.001).sub(gap.mul(0.0008)).sub(lw.mul(0.0003)).add(tp.mul(f1).mul(0.0004)));
      rough.assign(0.95);
    };
    const peeled = () => {
      const u = UV.x, v = UV.y, gr = fwFbm(vec3(u.mul(40.0), v.mul(1.5), U.seed)).toVar();
      const k0 = fwNoise(vec3(u.mul(45.0), v.mul(8.0), U.seed.add(9.0))).toVar(), kn = smoothstep(0.88, 0.96, k0).toVar();
      const fib = fwNoise(vec3(u.add(smoothstep(0.75, 0.95, k0).mul(0.006)).mul(900.0), v.mul(12.0), U.seed)).sub(0.5).toVar(), ff = fwFade(fwidth(u).mul(900.0)).toVar();
      col.assign(U.wood.mul(0.62).mul(gr.mul(0.25).add(0.85)).mul(fwNoise(vec3(u.mul(200.0), v.mul(4.0), 0.0)).mul(0.16).add(0.92)));
      col.assign(mix(col, U.woodDark, smoothstep(0.55, 0.8, gr).mul(0.3).add(kn.mul(0.55))));
      const chk = one(smoothstep(0.0, 0.035, abs(fwNoise(vec3(u.mul(25.0), v.mul(0.7), U.seed.add(3.0))).sub(0.5)))).mul(step(0.55, fwNoise(vec3(u.mul(6.0), v.mul(0.3), U.seed)))).toVar();
      const wash = U.weather.mul(0.6).toVar(), sp = fwNoise(vec3(u.mul(70.0), v.mul(4.0), U.seed)).mul(0.6).add(fwNoise(vec3(u.mul(260.0), v.mul(9.0), U.seed)).mul(0.4).mul(fwFade(fwidth(u).mul(260.0)))).toVar();
      col.mulAssign(sp.mul(0.8).add(0.6));
      col.mulAssign(fib.mul(0.3).mul(ff).add(1.0).mul(one(chk.mul(0.6))));
      h.assign(gr.mul(0.003).add(fib.mul(0.0007).mul(ff)).sub(chk.mul(0.002)).sub(kn.mul(0.001)));
      rough.assign(float(0.92).sub(gr.mul(0.08)));
      If(code.equal(2), () => {
        const ca = u.mul(6.2832).toVar(), mm = T.sub(0.2).mul(6.667).add(fwFbm(vec3(u.mul(110.0), v.mul(5.0), U.seed.add(11.0))).sub(0.5).mul(0.22)).add(fwNoise(vec3(u.mul(500.0), v.mul(14.0), U.seed)).sub(0.5).mul(0.06)).toVar();
        Discard(mm.lessThan(-0.012));
        const cy = u.mul(160.0).add(fwFbm(vec3(cos(ca).mul(1.6), sin(ca).mul(1.6), v.mul(0.45).add(U.seed))).mul(13.0)).add(fwFbm(vec3(cos(ca).mul(9.0), sin(ca).mul(9.0), v.mul(2.0))).mul(1.5)).add(smoothstep(0.72, 0.97, k0).mul(4.0)).toVar();
        cy.addAssign(fwNoise(vec3(cy.mul(0.25), U.seed, 1.0)).mul(0.8));
        const fc = fract(cy).toVar(), lt = smoothstep(0.84, 0.94, fc).mul(one(smoothstep(0.96, 1.0, fc))).mul(fwFade(fwidth(cy).mul(2.0))).toVar();
        col.assign(U.wood.mul(0.62).mul(gr.mul(0.15).add(0.9)).mul(fib.mul(0.25).mul(ff).add(1.0)).mul(one(chk.mul(0.6))).mul(smoothstep(0.2, 0.8, fc).mul(0.16).add(0.92)));
        col.mulAssign(one(lt.mul(0.55)));
        col.assign(mix(col, U.woodDark.mul(0.6), smoothstep(0.78, 0.83, k0).mul(0.5)));
        col.assign(mix(col, U.woodDark.mul(0.35), smoothstep(0.85, 0.88, k0)));
        col.mulAssign(mix(0.45, 1.0, smoothstep(0.0, 0.09, mm)));
        const lip = one(smoothstep(-0.004, fwidth(mm).add(0.004), mm)).toVar();
        col.assign(mix(col, U.bark.mul(v3(0.75, 0.6, 0.5)).mul(fwNoise(vec3(u.mul(600.0), v.mul(20.0), 2.0)).mul(0.4).add(0.5)), lip));
        h.assign(fib.mul(0.0006).mul(ff).sub(lt.mul(0.0003)).sub(chk.mul(0.002)).sub(kn.mul(0.001)).add(lip.mul(0.0015)).add(smoothstep(0.0, 0.09, mm).mul(0.0006)));
        wash.assign(max(wash, 0.15));
      });
      If(code.equal(3), () => {
        const pk = fwNoise(P.mul(90.0)).toVar(), dr = smoothstep(0.6, 0.72, fwFbm(vec3(u.mul(8.0), v.mul(1.2), U.seed.add(6.0))));
        col.assign(U.woodDark.mul(n1.mul(0.35).add(0.55)).mul(sp.mul(0.9).add(0.55)).mul(gr.mul(0.6).add(0.7)).mul(fib.mul(0.5).mul(ff).add(1.0)).mul(pk.mul(0.4).add(0.8)));
        col.mulAssign(mix(1.0, 0.6, smoothstep(0.0, 0.7, WN.y)));
        col.assign(mix(col, U.wood.mul(v3(0.7, 0.66, 0.6)), dr.mul(0.55)));
        h.assign(n1.mul(0.01).add(gr.mul(0.004)).add(pk.mul(0.002)).add(fib.mul(0.001).mul(ff)));
      });
      col.assign(mix(col, lumv(col).mul(v3(0.8, 0.8, 0.76)), wash));
    };
    const fungus = () => {
      const bv = T.mul(10.0).sub(code).toVar(), u = UV.x, ul = smoothstep(1.3, 1.5, u).toVar(), ag = clamp(bv.mul(1.7).add(0.5), 0.0, 1.0).mul(U.ageing).toVar();
      const hyC = U.hym < 0.5 && U.gills.value < 0.5 ? 2 : U.hym;
      const hy = select(code.equal(9), float(2), float(hyC)).toVar();
      const und = U.gill.mul(select(hy.equal(2.0), mix(0.75, smoothstep(0.25, 0.6, fwNoise(O.mul(1800.0))).mul(0.55).add(0.45), fwFade(px.mul(1800.0))), float(0.85))).toVar();
      If(hy.lessThan(1.5), () => { und.assign(U.gill.mul(mix(0.6, abs(sin(UV.y.mul(6.2832).mul(U.gills))), fwFade(fwidth(UV.y).mul(U.gills).mul(4.0))).mul(0.3).add(0.7))); });
      If(code.equal(6), () => {
        col.assign(U.cap.mul(mix(0.72, 1.08, smoothstep(0.0, 0.8, u))).mul(n1.mul(0.12).add(0.94)).mul(fwFbm(P.mul(9.0)).mul(0.24).add(0.88)));
        const cm = step(0.001, U.crown).mul(one(smoothstep(U.crown.mul(0.5), U.crown.mul(1.1), u.add(n1.sub(0.5).mul(0.1))))).toVar();
        col.assign(mix(col, U.crownC.mul(n1.mul(0.3).add(0.85)), cm));
        const t = float(1).sub(U.spots.mul(0.5).mul(float(1.25).sub(u.mul(0.7)))).toVar(), sp = fwNoise(O.mul(U.spotScale).add(U.seed.mul(3.0))).toVar();
        const spot = smoothstep(t, t.add(0.06), sp).mul(step(0.001, U.spots)).mul(one(ul)).mul(one(cm.mul(0.9))).toVar();
        col.assign(mix(col, U.spot.mul(n1.mul(0.1).add(0.9)), spot));
        spotM.assign(spot);
        const fib = fwNoise(vec3(u.mul(14.0), UV.y.mul(U.gills).mul(7.0), U.seed)).sub(0.5).toVar(), ff = fwFade(max(fwidth(u).mul(14.0), fwidth(UV.y).mul(U.gills).mul(7.0))).toVar();
        const sc = fwFbm(P.mul(40.0)).toVar(), g2 = fwNoise(P.mul(900.0)).sub(0.5).mul(fwFade(px.mul(900.0))).toVar();
        col.mulAssign(fib.mul(0.4).mul(ff).add(1.0).add(g.mul(0.2).mul(gf)).add(g2.mul(0.18)).mul(mix(1.0, sc.mul(0.32).add(0.8), one(spot))));
        h.assign(spot.mul(0.0012).mul(smoothstep(t, t.add(0.25), sp)).div(max(1.0, U.spotScale.mul(0.004))).add(fib.mul(0.0005).mul(ff).add(g.mul(0.0002).mul(gf)).add(g2.mul(0.00005)).mul(one(spot))));
        rough.assign(mix(mix(sc.mul(0.33).add(0.62), 0.9, spot), 0.85, ul));
        col.mulAssign(pow(one(abs(dot(positionViewDirection, normalize(vNormal)))), 2.0).mul(0.3).mul(one(ul)).add(1.0));
        col.assign(mix(col, U.aged.mul(n1.mul(0.4).add(0.8)), smoothstep(one(ag.mul(0.8)), float(1.12).sub(ag.mul(0.8)), u.add(n1.sub(0.5).mul(0.15))).mul(step(0.01, ag))));
        col.assign(mix(col, und, ul));
        under.assign(ul);
      }).ElseIf(code.equal(7), () => {
        const fib = fwFbm(vec3(O.x.mul(500.0), O.y.mul(25.0), O.z.mul(500.0))).toVar(), sS = Math.min(U.stemS, 1);
        col.assign(min(U.stem, vec3(0.72)).mul(fib.mul(0.3 * sS).add(0.8)).mul(g.mul(0.15).mul(gf).add(1.0)));
        const nz = fwNoise(O.mul(v3(700.0, 260.0, 700.0))).toVar();
        const nt = (U.stemS > 1.5 ? (U.stemS > 2.5 ? smoothstep(0.5, 0.7, fract(O.y.mul(140.0).add(n1.mul(2.0)))).mul(step(0.45, nz)) : one(smoothstep(0.03, 0.09, abs(nz.sub(0.5))))).mul(fwFade(px.mul(300.0))) : float(0)).toVar();
        col.assign(mix(col, U.spot.mul(0.9), nt.mul(0.7)));
        col.assign(mix(col.mul(v3(0.72, 0.6, 0.45)), col, smoothstep(0.0, 0.012, W.y)));
        h.assign(fib.mul(0.0004 * sS).add(g.mul(0.0001)).mul(fwFade(px.mul(500.0))).add(nt.mul(0.0004)));
        col.mulAssign(mix(0.72, 1.0, smoothstep(0.0, 0.012, W.y)));
        rough.assign(0.88);
      }).ElseIf(code.equal(8), () => {
        col.assign(U.gill.mul(fwNoise(O.mul(900.0)).mul(0.25).add(0.75)).mul(fwNoise(P.mul(60.0)).mul(0.3).add(0.85)));
        under.assign(1.5); rough.assign(0.85);
      }).ElseIf(code.equal(11), () => {
        col.assign(mix(U.spot.mul(UV.y.mul(0.4).add(0.7)).mul(n1.mul(0.3).add(0.85)), U.aged, ag.mul(smoothstep(0.4, 1.0, u))));
        rough.assign(0.95);
      }).Else(() => {
        const b = sin(u.mul(34.0).add(n1.mul(4.0)).add(fwNoise(P.mul(25.0)).mul(1.5))).mul(0.5).add(0.5).toVar(), cr = fwFbm(P.mul(70.0)).toVar(), ck = fwNoise(P.mul(180.0)).mul(fwFade(px.mul(180.0))).toVar();
        col.assign(mix(U.cap.mul(1.25), U.cap.mul(v3(0.62, 0.56, 0.5)), b).mul(cr.mul(0.6).add(0.6)).mul(ck.mul(0.3).add(0.85)));
        if (U.zones > 0) {
          // (a bracket's concentric zones of four colours in a wandering order, as Trametes versicolor's)
          const zb = u.mul(7 + 7 * U.zones).add(n1.mul(1.4)).add(fwNoise(P.mul(30.0)).mul(0.8)).toVar(), zi = mod(floor(zb).mul(3.0), 4.0).toVar();
          const zc = select(zi.lessThan(0.5), U.cap, select(zi.lessThan(1.5), U.crownC, select(zi.lessThan(2.5), U.aged, U.spot)));
          col.assign(mix(col, zc.mul(cr.mul(0.35).add(0.75)).mul(ck.mul(0.2).add(0.9)).mul(smoothstep(0.2, 0.8, fract(zb)).mul(0.15).add(0.85)), U.zones));
        }
        col.assign(mix(col, U.cap.mul(0.4), one(smoothstep(0.0, 0.35, u))));
        col.assign(mix(col, U.stem, smoothstep(0.9, 1.05, u.add(n1.sub(0.5).mul(0.04)))));
        h.assign(b.mul(0.002).add(cr.mul(0.003)).add(ck.mul(0.0008).mul(one(smoothstep(0.9, 1.0, u)))).mul(one(ul)));
        rough.assign(0.95);
        col.assign(mix(col, und.mul(1.15), ul));
      });
      col.mulAssign(bv.mul(0.6).add(1.0));
    };

    // (the branches in solid.ts's order; the crystal and driftwood ones only for those forms, as there)
    let chain: N = If(code.equal(10), stone);
    if (gem) chain = chain.ElseIf(code.greaterThanEqual(12), gemBranch);
    if (drift) chain = chain.ElseIf(code.equal(14), driftBranch);
    chain = chain.ElseIf(code.equal(0), endGrain);
    if (U.rot > 0) chain = chain.ElseIf(code.equal(1), rotBreak);
    chain = chain.ElseIf(code.equal(1), bareWood).ElseIf(code.lessThanEqual(3), peeled)
      .ElseIf(code.equal(4), () => {
        Discard(moss.mask(O, onrm, 0.0).lessThan(0.55));
        mo.assign(1.0); col.assign(U.woodDark);
      })
      .ElseIf(code.equal(5), () => { col.assign(v3(0.05, 0.04, 0.028).mul(n1.mul(0.5).add(0.75))); rough.assign(0.85); });
    chain.ElseIf(code.greaterThanEqual(6), fungus);

    if (moss.on) {
      If(mo.greaterThan(0.0), () => {
        const fz = fwNoise(O.mul(280.0)).mul(0.45).add(fwNoise(O.mul(95.0)).mul(0.35)).add(fwNoise(O.mul(30.0)).mul(0.2)).toVar();
        col.assign(mix(col, moss.colour(O, mo, abs(dot(positionViewDirection, normalize(vNormal)))).mul(mix(0.6, 1.1, fz)), mo));
        h.assign(mix(h, h.mul(0.25), mo).add(mo.mul(fz.mul(0.006).add(0.007))));
        rough.assign(mix(rough, 1.0, mo));
      });
    }
    col.mulAssign(mix(0.62, 1.0, smoothstep(-0.02, 0.18, W.y)));
    col.assign(mix(col, lumv(col).mul(v3(1.04, 1.0, 0.9)), one(smoothstep(0.3, 0.9, occ)).mul(0.35)));
    rough.assign(clamp(rough.add(fwNoise(P.mul(11.0)).sub(0.5).mul(0.12)), 0.3, 1.0));
    rough.assign(mix(rough, n1.mul(0.1).add(0.04), gl));

    // (the normal: the height's bump, or under a gill blade its own interpolated normal on both faces)
    const nrm = select(under.greaterThan(1.2), normalize(vNormal), fwBump(normalViewGeometry.mul(faceDirection), h)).toVar();

    if (glow > 0) {
      // (glow: the parts surface.glowOn names emit glowColour on top of their lit colour)
      const gu = select(code.equal(6).or(code.equal(9)), smoothstep(1.3, 1.5, UV.x), float(0)).toVar();
      const o = glowOn;
      const capGm = o < 0.5 ? gu : o < 1.5 ? spotM : o < 2.5 ? one(gu.mul(0.5)) : o < 3.5 ? float(0) : float(1);
      const gm = select(code.equal(8), float(o < 0.5 || o > 3.5 ? 1 : 0),
        select(code.equal(7), float(o > 2.5 ? 1 : o <= 0.5 ? 0.15 : 0),
          select(code.equal(11), float((o > 0.5 && o < 2.5) || o > 3.5 ? 1 : 0),
            select(code.equal(6).or(code.equal(9)), capGm, float(0)))));
      em.addAssign(glowC.mul(glow * 1.6).mul(gm).mul(n1.mul(0.5).add(0.7)).mul(mix(0.55, 1.0, occ)).mul(mix(1.0, 1.4, gu)));
    }
    if (snow > 0) {
      // (snow, glsl/snow.ts: a cap on what faces the sky, its edge broken by noise in world space)
      const up = cameraWorldMatrix.mul(vec4(nrm, 0.0)).xyz.y;
      const [sc, sr, se] = snowLay(snow, up, fwNoise(W.mul(5.0)).mul(0.6).add(fwNoise(W.mul(19.0)).mul(0.4)), col, rough);
      col.assign(sc); rough.assign(sr); em.mulAssign(se);
    }
    if (gem) {
      // (a crystal face's fake surround, weighted by Schlick's Fresnel term; the view taken along the camera's axis)
      If(code.equal(12), () => {
        const rw = normalize(cameraWorldMatrix.mul(vec4(reflect(v3(0, 0, -1), nrm), 0.0)).xyz).toVar();
        const ndv = clamp(abs(nrm.z), 0.0, 1.0).toVar(), fr = pow(one(ndv), 5.0).mul(0.94).add(0.06).toVar(), az = atan(rw.z, rw.x);
        const sky = smoothstep(-0.1, 0.6, rw.y).mul(0.12).add(smoothstep(0.3, 0.33, rw.y).mul(one(smoothstep(0.8, 0.83, rw.y))).mul(smoothstep(0.85, 0.87, sin(az.mul(3.0).add(U.seed)).mul(0.5).add(0.5))).mul(5.0)).toVar();
        const hue = U.rock.div(max(max(U.rock.x, U.rock.y), max(U.rock.z, 1e-3))).toVar();
        const env = vec3(0.01).add(mix(hue, vec3(1.0), smoothstep(1.2, 2.5, sky.mul(fr))).mul(sky)).add(pow(max(0.0, dot(rw, normalize(v3(0.4, 0.75, 0.5)))), 24.0).mul(2.0));
        em.addAssign(env.mul(fr).mul(crystal).mul(mix(0.4, 1.0, occ)).add(col.mul(one(ndv).mul(1.2).add(0.3)).mul(crystal)));
      });
    }
    fwNrm.assign(nrm); fwRough.assign(rough); fwEm.assign(em); fwUnder.assign(under); fwCode.assign(code);
    return vec4(col, 1.0);
  })();
  m.normalNode = fwNrm;
  m.roughnessNode = fwRough;
  m.emissiveNode = fwEm;
  const occlusion = occlusionLight(occ);
  const hue = (() => { const c = new Color((su.rock as string | undefined) ?? '#77736b'), k = Math.max(c.r, c.g, c.b, 1e-3); return v3(c.r / k, c.g / k, c.b / k); })();
  m.fwAfterLight = (l) => {
    occlusion(l);
    // (under a cap the packed gills shade each other: the direct light much reduced there)
    l.directDiffuse.mulAssign(one(min(0.9, fwUnder.mul(0.6))));
    l.directSpecular.mulAssign(max(0.0, one(fwUnder.mul(0.8))));
    if (gem) {
      const on = select(fwCode.equal(12), float(1), float(0));
      l.indirectSpecular.mulAssign(mix(vec3(1), vec3(1 - 0.85 * crystal).mul(mix(vec3(1.0), hue, 0.7)), on));
      l.directSpecular.mulAssign(mix(vec3(1), mix(hue, vec3(1.0), 0.25), on));
    }
    if (drift) {
      const on = select(fwCode.equal(14), float(1), float(0));
      l.directSpecular.mulAssign(mix(1.0, 0.1, on)); l.indirectSpecular.mulAssign(mix(1.0, 0.2, on));
    }
  };
  return withOutput(m);
}

export const hooks: Partial<typeof gpuHooks> = { solid: createSolidNodeMaterial };
