// The impostor (impostor.ts) under WebGPU: its draw material as a node material, its bake's output, and the scene
// impostors' per-instance fade. A translation of impostor.ts's own GLSL (Brucks, "Octahedral Impostors", 2018; Meyer
// et al., "A Survey of Efficient Representations for Independent Unit Vectors", 2010; the parallax steps after Kaneko
// et al., "Detailed Shape Representation with Parallax Mapping", 2001; the hashed cut after Wyman and McGuire, "Hashed
// Alpha Testing", I3D 2017, with pcg2d from Jarzynski and Olano, "Hash Functions for GPU Rendering", JCGT 2020; the
// leaf light after Habel, Kusternig and Wimmer, "Physically Based Real-Time Translucency for Leaves", 2007, much
// simplified; the 4 × 4 screen door after Bayer, "An optimum method for two-level rendition of continuous-tone
// pictures", 1973). The look is meant to match the WebGL material term for term; see impostor.ts for the reasons.
//
// The vertex work (the quad turned to the eye in the plant's own space, the three frames round the view, where the
// view ray meets each frame's plane, the sway) is the material's positionNode. three applies the instance matrix
// before positionNode, so the corner is built from the geometry and the instance matrix is applied here, as
// tsl/wind.ts does. The frames' numbers, weights and plane coordinates go to the fragment stage as varyings.
import {
  abs, attribute, bool, buffer, cameraPosition, clamp, cross, dot, exp2, float, floor, Fn, fract, instanceIndex, int,
  length, max, min, mix, modelViewMatrix, modelWorldMatrix, normalize, normalView, positionView, pow, reference,
  referenceAttribute, screenCoordinate, screenSize, select, smoothstep, step, texture, uint, uniformArray, uvec2, varying, vec2,
  vec3, vec4, mat3, diffuseColor, sin, cameraViewMatrix, BRDF_Lambert,
} from 'three/tsl';
import { MeshStandardNodeMaterial, PhysicalLightingModel } from 'three/webgpu';
import * as THREE from 'three';
import { withOutput } from './output';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Own = Record<string, { value: any }>;

/** The instance matrix of the drawn mesh (identity for a plain mesh), read as three's own instancing reads it: the
 * per-object vertex attribute while the geometry leaves room for it, else a uniform buffer by instanceIndex. */
export const instanceMatrixOf = Fn((_: unknown, builder: N) => {
  const o = builder.object;
  if (!o?.isInstancedMesh) return null;
  if (Object.keys(o.geometry.attributes).length + 1 <= 8) return referenceAttribute('instanceMatrix', 'mat4');
  builder.objectSpecific = true;
  return (buffer as N)(o.instanceMatrix.array, 'mat4', Math.max(o.instanceMatrix.count, 1)).element(instanceIndex);
});

/** A per-instance float of the drawn mesh (0 without one), from its float array `name` read as vec4s by
 * instanceIndex in the vertex stage (the array is padded to whole vec4s), passed on flat. Not a vertex input. */
export const instanceFloat = (name: string) => Fn((_: unknown, builder: N) => {
  const attr = builder.object?.geometry?.getAttribute?.(name);
  if (!builder.object?.isInstancedMesh || !attr || attr.array.length % 4 !== 0) return float(0);
  builder.objectSpecific = true;
  const v4 = (buffer as N)(attr.array, 'vec4', attr.array.length / 4).element(instanceIndex.div(4)) as N;
  const k = instanceIndex.mod(4) as N;
  const a = select(k.equal(0), v4.x, select(k.equal(1), v4.y, select(k.equal(2), v4.z, v4.w)));
  return (varying(a, `v_${name}`) as N).setInterpolation('flat');
})();

/** impostor.ts bayerFn: the 4 × 4 Bayer threshold of a pixel. */
const bayer = (p: N) => {
  const mod = (x: N, y: number) => x.sub(floor(x.div(y)).mul(y));
  const a = mod(floor(p), 4), b = mod(floor(p.mul(0.5)), 2), c = mod(a, 2);
  const inner = c.x.mul(2).add(c.y.mul(3)).sub(c.x.mul(c.y).mul(4));
  const outer = b.x.mul(2).add(b.y.mul(3)).sub(b.x.mul(b.y).mul(4));
  return inner.mul(4).add(outer).add(0.5).div(16);
};

/** The pixel's place counted from the bottom row, as WebGL's gl_FragCoord is (WebGPU's screenCoordinate counts from the
 * top). The screen doors below take their 4 × 4 Bayer cell from it, so the same pixels are kept as on WebGL. */
const fragCoordGL = () => vec2(screenCoordinate.x, (screenSize as N).y.sub(screenCoordinate.y)) as N;

// ---- the octahedral helpers (impostorCommon) ----
const impEnc = (d0: N) => {
  const d1 = vec3(d0.x, max(d0.y, 0), d0.z) as N;
  const d = d1.div(max(abs(d1.x).add(d1.y).add(abs(d1.z)), 1e-6)) as N;
  return vec2(d.x.add(d.z), d.z.sub(d.x));
};
const impDec = (e: N) => {
  const x = e.x.sub(e.y).mul(0.5), z = e.x.add(e.y).mul(0.5);
  return normalize(vec3(x, max(0, float(1).sub(abs(x)).sub(abs(z))), z));
};
const basis = (d: N) => {
  const r0 = vec3(d.z, 0, d.x.negate()) as N, l = length(r0);
  const r = select(l.lessThan(1e-4), vec3(1, 0, 0), r0.div(max(l, 1e-8))) as N;
  return { r, u: cross(d, r) as N };
};

interface Uni { N: N; cell: N; texel: N; rect: N; centre: N; radius: N; height: N; time: N; bend: N; push: N; trans: N; colour: N; normal: N }

function uniformsOf(own: Own, rects: THREE.Vector4[]): Uni {
  const r = (k: string, t: string) => reference('value', t, own[k]) as N;
  const colour = texture(own.uImpColour.value as THREE.Texture) as N, normal = texture(own.uImpNormal.value as THREE.Texture) as N;
  return {
    N: r('uImpN', 'float'), cell: r('uImpCell', 'float'), texel: r('uImpTexel', 'float'), rect: uniformArray(rects, 'vec4'),
    centre: r('uImpCentre', 'vec3'), radius: r('uImpRadius', 'float'), height: r('uHeight', 'float'), time: r('uTime', 'float'),
    bend: r('uBend', 'vec2'), push: r('uPush', 'vec2'), trans: r('uImpTrans', 'float'), colour, normal,
  };
}

const ijOf = (u: Uni, f: N) => { const j = floor(f.add(0.5).div(u.N)); return vec2(f.sub(j.mul(u.N)), j) as N; };
const dirOf = (u: Uni, ij: N) => impDec(ij.mul(float(2).div(u.N.sub(1))).sub(1));
const localOf = (u: Uni, f: N, q: N) => { const r = u.rect.element(int(f.add(0.5))) as N; return q.sub(r.xy).div(r.zw).mul(0.5).add(0.5) as N; };
const uvOf = (u: Uni, f: N, q: N) => ijOf(u, f).add(clamp(localOf(u, f, q), vec2(u.texel), vec2(float(1).sub(u.texel)))).mul(u.cell) as N;
const insideOf = (u: Uni, f: N, q: N) => { const l = localOf(u, f, q); return step(0, l.x).mul(step(l.x, 1)).mul(step(0, l.y)).mul(step(l.y, 1)) as N; };

/** The vertex part (impostorVertex, and perspectiveImpostor's variant): the corner's place, and the varyings. */
function vertexPart(u: Uni, nearest: boolean, perspective: boolean) {
  const inst = instanceMatrixOf() as N;
  const model = Fn((_: unknown, builder: N) => (builder.object?.isInstancedMesh ? modelWorldMatrix.mul(inst) : modelWorldMatrix))() as N;
  // (the eye in the plant's own space: back through the model's affine part, its 3 × 3 inverted by the adjugate)
  const c0 = model[0].xyz as N, c1 = model[1].xyz as N, c2 = model[2].xyz as N;
  const r0 = cross(c1, c2) as N, r1 = cross(c2, c0) as N, r2 = cross(c0, c1) as N, det = dot(c0, r0);
  const p = cameraPosition.sub(model[3].xyz) as N;
  const eye = vec3(dot(r0, p), dot(r1, p), dot(r2, p)).div(det).sub(u.centre).toVar('impEye') as N;
  const V = select(length(eye).lessThan(1e-5), vec3(0, 0, 1), normalize(eye)).toVar('impV') as N;
  const { r: R, u: U } = basis(V);
  const corner = attribute('impCorner', 'vec2') as N;
  const D = max(length(eye), u.radius.mul(1.5));
  const grow = perspective ? D.div(D.sub(u.radius)) : float(1);
  const tr = u.centre.add(R.mul(corner.x).add(U.mul(corner.y)).mul(u.radius).mul(grow)).toVar('impT') as N;
  const ray = perspective ? normalize(eye.add(u.centre).sub(tr)).toVar('impRay') as N : V;
  const G = impEnc(V).mul(0.5).add(0.5).mul(u.N.sub(1)) as N;
  let A: N, B: N, C: N, W: N;
  if (nearest) {
    A = clamp(floor(G.add(0.5)), 0, u.N.sub(1)); B = A; C = A; W = vec3(1, 0, 0);
  } else {
    const cell = clamp(floor(G), 0, u.N.sub(2)) as N, fr = clamp(G.sub(cell), 0, 1) as N;
    const low = fr.x.add(fr.y).lessThan(1);
    A = select(low, cell, cell.add(1)); B = cell.add(vec2(1, 0)); C = cell.add(vec2(0, 1));
    W = select(low, vec3(float(1).sub(fr.x).sub(fr.y), fr.x, fr.y), vec3(fr.x.add(fr.y).sub(1), float(1).sub(fr.y), float(1).sub(fr.x)));
  }
  const F = vec3(A.x.add(A.y.mul(u.N)), B.x.add(B.y.mul(u.N)), C.x.add(C.y.mul(u.N)));
  const q = tr.sub(u.centre) as N;
  const onPlane = (ij: N) => {
    const f = dirOf(u, ij) as N, qq = q.sub(ray.mul(dot(q, f)).div(max(dot(ray, f), 0.05))) as N, b = basis(f);
    return vec2(dot(qq, b.r), dot(qq, b.u)).div(u.radius) as N;
  };
  const uvA = vec4(onPlane(A), onPlane(B)), uvB = onPlane(C);
  // (the sway: the wind's main bend and the push, sheared by height, as the GLSL; fwLocal and fwPhase per instance)
  const phase = Fn((_: unknown, builder: N) => (builder.object?.isInstancedMesh ? fract(dot(inst[3].xz, vec2(0.6180339, 0.4142136)).mul(7.31)) : float(0)))() as N;
  const local = (v: N) => Fn((_: unknown, builder: N) => {
    if (!builder.object?.isInstancedMesh) return v;
    const w = vec3(dot(inst[0].xyz, vec3(v.x, 0, v.y)), dot(inst[1].xyz, vec3(v.x, 0, v.y)), dot(inst[2].xyz, vec3(v.x, 0, v.y))) as N;
    const s = dot(inst[0].xyz, inst[0].xyz);
    return w.xz.div(max(s, 1e-8)).mul(s.sqrt());
  })() as N;
  const h = clamp(tr.y.div(max(u.height, 1e-3)), 0, 1);
  const lean = local(u.bend).mul(float(1).add(sin(u.time.mul(1.3).add(phase.mul(6.2832))).mul(0.3).mul(step(0.001, phase)))).add(local(u.push)) as N;
  const swayed = vec3(tr.x.add(lean.x.mul(h).mul(h).mul(u.height)), tr.y, tr.z.add(lean.y.mul(h).mul(h).mul(u.height)));
  const position = Fn((_: unknown, builder: N) => (builder.object?.isInstancedMesh ? inst.mul(vec4(swayed, 1)).xyz : swayed))();
  // (plant space to view space for the normal: three columns, as the GLSL's vImpM0..2)
  const toView = cameraViewMatrix.mul(model) as N;
  return {
    position, vUvA: varying(uvA, 'vImpUvA') as N, vUvB: varying(uvB, 'vImpUvB') as N, vW: varying(W, 'vImpW') as N,
    vF: varying(F, 'vImpF') as N, vV: varying(ray, 'vImpV') as N,
    vM: [varying(toView[0].xyz, 'vImpM0'), varying(toView[1].xyz, 'vImpM1'), varying(toView[2].xyz, 'vImpM2')] as N[],
  };
}

/** The fragment part (impostorShift + impostorSample): the three frames' colours blended by depth-aware weights. */
function samplePart(u: Uni, v: ReturnType<typeof vertexPart>) {
  const shift = (f: N, q: N) => {
    const d = dirOf(u, ijOf(u, f)) as N, b = basis(d);
    const dir = vec2(dot(v.vV, b.r), dot(v.vV, b.u)).div(max(dot(v.vV, d), 0.05)) as N;
    const p = q.add(dir.mul(float(1).sub(u.normal.sample(uvOf(u, f, q)).b.mul(2))));
    return q.add(dir.mul(float(1).sub(u.normal.sample(uvOf(u, f, p)).b.mul(2)))) as N;
  };
  const F = v.vF;
  const q0 = shift(F.x, v.vUvA.xy).toVar('impQ0') as N, q1 = shift(F.y, v.vUvA.zw).toVar('impQ1') as N, q2 = shift(F.z, v.vUvB).toVar('impQ2') as N;
  const uv0 = uvOf(u, F.x, q0).toVar() as N, uv1 = uvOf(u, F.y, q1).toVar() as N, uv2 = uvOf(u, F.z, q2).toVar() as N;
  const s0 = u.colour.sample(uv0).toVar() as N, s1 = u.colour.sample(uv1).toVar() as N, s2 = u.colour.sample(uv2).toVar() as N;
  const n0 = u.normal.sample(uv0).toVar() as N, n1 = u.normal.sample(uv1).toVar() as N, n2 = u.normal.sample(uv2).toVar() as N;
  const a = vec3(s0.a.mul(insideOf(u, F.x, q0)), s1.a.mul(insideOf(u, F.y, q1)), s2.a.mul(insideOf(u, F.z, q2))).toVar() as N;
  const z = vec3(n0.b, n1.b, n2.b);
  const wg0 = v.vW.mul(v.vW) as N, wg = wg0.div(max(wg0.x.add(wg0.y).add(wg0.z), 1e-5)).toVar('impWg') as N;
  const zc = mix(vec3(2), z, step(vec3(1e-3), a)) as N, zm = min(min(zc.x, zc.y), zc.z);
  const wa = wg.mul(a).mul(exp2(max(z.sub(zm), 0).mul(-25))) as N;
  const wn = wa.div(max(wa.x.add(wa.y).add(wa.z), 1e-5)).toVar('impWn') as N;
  const alpha = dot(wg, a);
  const col = vec4(s0.rgb.mul(wn.x).add(s1.rgb.mul(wn.y)).add(s2.rgb.mul(wn.z)), alpha).toVar('impCol') as N;
  const code = n0.a.mul(wn.x).add(n1.a.mul(wn.y)).add(n2.a.mul(wn.z));
  const leaf = smoothstep(0.42, 0.58, code).toVar('impLeaf') as N;
  const occ = clamp(code.mul(2).sub(leaf), 0, 1).toVar('impOcc') as N;
  // (impostorNormal: each frame's normal into the plant's space by its basis, blended, then into view space)
  const toPlant = (n: N, f: N, w: N) => {
    const x = n.xy.mul(2).sub(1) as N, e = vec3(x, max(0, float(1).sub(dot(x, x))).sqrt()) as N;
    const d = dirOf(u, ijOf(u, f)) as N, b = basis(d);
    return b.r.mul(e.x).add(b.u.mul(e.y)).add(d.mul(e.z)).mul(w) as N;
  };
  const nP = toPlant(n0, F.x, wn.x.add(1e-3)).add(toPlant(n1, F.y, wn.y)).add(toPlant(n2, F.z, wn.z));
  const nV = mat3(v.vM[0], v.vM[1], v.vM[2]).mul(nP) as N;
  const normal = select(length(nV).greaterThan(1e-5), normalize(nV), vec3(0, 0, 1));
  // (impostorHashCut: the main frame's texel, hashed by pcg2d, a threshold for the coverage)
  const mainUv = select(wg.x.greaterThanEqual(max(wg.y, wg.z)), uv0, select(wg.y.greaterThanEqual(wg.z), uv1, uv2)) as N;
  const hashCut = Fn(() => {
    const hv = (uvec2 as N)(floor(mainUv.div(u.texel.mul(2).mul(u.cell)))).toVar() as N;
    const k = uint(1664525), c = uint(1013904223), sh = uvec2(16, 16);
    hv.assign(hv.mul(uvec2(k, k)).add(uvec2(c, c)));
    hv.x.addAssign(hv.y.mul(k)); hv.y.addAssign(hv.x.mul(k));
    hv.assign(hv.bitXor(hv.shiftRight(sh)));
    hv.x.addAssign(hv.y.mul(k)); hv.y.addAssign(hv.x.mul(k));
    hv.assign(hv.bitXor(hv.shiftRight(sh)));
    return mix(0.02, 0.98, float(hv.x).mul(1 / 4294967296));
  });
  return { col, leaf, occ, normal, hashCut };
}

/** The impostor's lighting (impostorLight + impostorOcclusion): three's physical model, plus on leaf texels the
 * wrapped diffuse and the light through them; then the plant's occlusion on every term. */
class ImpostorLighting extends PhysicalLightingModel {
  constructor(private readonly t: { leaf: N; occ: N; trans: N }) { super(); }
  direct(input: N, builder: N) {
    super.direct(input, builder);
    const { lightDirection: L, lightColor: C, reflectedLight: R } = input;
    const n = builder.context.normalView ?? normalView, v = positionView.negate().normalize();
    const ndl = dot(n, L) as N;
    const wrapped = max(0, ndl.add(0.4).div(1.4)).sub(max(ndl, 0));
    const back = max(0, ndl.negate()) as N;
    const forward = pow(max(0, dot(v, L.negate())), 4) as N;
    const through = min(back.mul(0.4).add(forward.mul(back.mul(0.45).add(0.1))), 0.45);
    const open = clamp(this.t.occ.sub(0.3).div(0.7), 0, 1) as N;
    const dc = (diffuseColor as N).rgb;
    R.directDiffuse.addAssign(this.t.leaf.mul(C).mul((BRDF_Lambert as N)({ diffuseColor: dc }).mul(wrapped).mul(0.35).add(dc.mul(this.t.trans).mul(open).mul(open).mul(through))));
  }
  indirect(builder: N) {
    super.indirect(builder);
    const R = builder.context.reflectedLight, o = this.t.occ, amb = mix(0.15, 1, o.mul(o));
    R.indirectDiffuse.mulAssign(amb); R.indirectSpecular.mulAssign(amb);
    R.directDiffuse.mulAssign(mix(0.45, 1, o)); R.directSpecular.mulAssign(mix(0.2, 1, o));
  }
}

class ImpostorNodeMaterial extends MeshStandardNodeMaterial {
  fw: { col: N; leaf: N; occ: N; trans: N; cut: N | null; fade: 'near' | 'far' | null } | null = null;
  setupDiffuseColor(builder: N) {
    if (!this.fw) return super.setupDiffuseColor(builder);
    (diffuseColor as N).assign(vec4(1, 1, 1, 1).mul(this.fw.col));
    if (this.fw.cut) (diffuseColor as N).a.lessThanEqual(this.fw.cut()).discard();
    else (diffuseColor as N).a.lessThan(this.alphaToCoverage ? 0.02 : 0.5).discard();
  }
  setupLightingModel() { return this.fw ? new ImpostorLighting(this.fw) : super.setupLightingModel(); }
}

/** createImpostorMaterials under WebGPU: (bake, textures, options) as the classic, plus its uniform objects. Returns
 * { material, depth: undefined, textures }: the shadow pass takes the quad, its positionNode and cut-out from the
 * material (colorNode's alpha at alphaTest), facing the light as the classic depth material does. */
export function createImpostorNodeMaterials(_bake: { frames: number }, textures: [THREE.Texture, THREE.Texture], options: { nearest?: boolean; perspective?: boolean; cut?: 'half' | 'hash' }, own: Own) {
  const u = uniformsOf(own, own.uImpRect.value as THREE.Vector4[]);
  const v = vertexPart(u, !!options.nearest, !!options.perspective);
  const s = samplePart(u, v);
  const m = new ImpostorNodeMaterial();
  m.name = 'impostor';
  m.roughness = 0.8; m.metalness = 0; m.alphaTest = 0.5; m.side = THREE.FrontSide; m.shadowSide = THREE.DoubleSide;
  m.positionNode = v.position as N;
  m.normalNode = s.normal as N;
  m.fw = { col: s.col, leaf: s.leaf, occ: s.occ, trans: u.trans, cut: options.cut === 'hash' ? s.hashCut : null, fade: null };
  // (colorNode for the shadow pass, which reads its alpha and cuts at alphaTest)
  m.colorNode = s.col as N;
  m.userData.wind = own;
  m.userData.fwImpostor = u;
  withOutput(m);
  return { material: m as unknown as THREE.Material, depth: undefined, textures };
}

/** refillImpostor under WebGPU: the new atlases into the material's texture nodes, the new crops into its array. */
export function refillImpostorNode(material: THREE.Material, colour: THREE.Texture, normal: THREE.Texture, rects: THREE.Vector4[]) {
  const u = material.userData.fwImpostor as Uni | undefined;
  if (!u) return false;
  u.colour.value = colour; u.normal.value = normal;
  u.rect.array = rects;
  return true;
}

/** The bake's output under WebGPU, in place of impostor.ts's bakePatch: the material's outputNode is swapped for the
 * colour pass (its diffuse colour, unlit, linear) or the normal pass (view-space normal x, y, depth through the
 * sphere, occlusion with the leaf mark), and back again by the returned function. The material itself is used, not a
 * copy: three's clone of a node material loses what the pieces set on the instance. */
export function impostorBakeOutput(material: THREE.Material, mode: 'albedo' | 'normal', depth: { value: THREE.Vector2 }, geometry: THREE.BufferGeometry) {
  const m = material as N;
  if (!m.isNodeMaterial) return () => {};
  const before = m.outputNode;
  // (the classic bake defines FW_BAKE, which calms the leaf (no mottling, no far light and dark, no rim or glints).
  // The node leaf can read this mark while it builds; until it does, the bake carries the leaf's full look)
  m.userData.fwBake = true;
  if (mode === 'albedo') m.outputNode = vec4((diffuseColor as N).rgb, 1);
  else {
    const d = reference('value', 'vec2', depth) as N;
    const occ = geometry.getAttribute('occlusion') ? clamp(varying(attribute('occlusion', 'float')), 0, 1) : float(1);
    // (leaves, blades and petals are thin and let light through; the pieces' thin materials carry `terms`)
    const leaf = !!m.terms || !!m.userData?.leafCard;
    const n = (normalView as N).normalize();
    m.outputNode = vec4(n.xy.mul(0.5).add(0.5), clamp((positionView as N).z.negate().sub(d.x).div(d.y), 0, 1).mul(0.998).add(0.002), leaf ? (occ as N).mul(0.5).add(0.5) : (occ as N).mul(0.5));
  }
  m.needsUpdate = true;
  return () => { m.outputNode = before; delete m.userData.fwBake; m.needsUpdate = true; };
}

/** addImpostors' per-instance fade (addInstanceFade) under WebGPU: the material keeps its share by the instance's
 * `impFade` threshold against a 4 × 4 Bayer screen door (near: below it; far: at or above). Returns the undo. */
export function instanceFadeNode(material: THREE.Material, far: boolean) {
  const m = material as N;
  if (!m.isNodeMaterial) return () => {};
  const own = Object.prototype.hasOwnProperty.call(m, 'setupDiffuseColor') ? m.setupDiffuseColor : undefined;
  const maskShadow = m.maskShadowNode ?? null;
  const keep = () => { const t = bayer(fragCoordGL()) as N, a = instanceFloat('impFade') as N; return far ? t.greaterThanEqual(a) : t.lessThan(a); };
  const before = m.setupDiffuseColor.bind(m);
  m.setupDiffuseColor = (builder: N) => { (bool(keep()) as N).not().discard(); return before(builder); };
  const prev = m.maskShadowNode ?? m.maskNode ?? null;
  m.maskShadowNode = prev ? bool(prev).and(keep()) : keep();
  m.needsUpdate = true;
  return () => { if (own) m.setupDiffuseColor = own; else delete m.setupDiffuseColor; m.maskShadowNode = maskShadow; m.needsUpdate = true; };
}

/** LodPlant's dither fade (addDitherFade) under WebGPU: the material keeps the pixels whose 4 × 4 Bayer threshold d
 * has fade.x ≤ d < fade.y ([0, 2) keeps all), read from the same `{ value: Vector2 }` LodPlant sets each frame. As the
 * forest's fade, the discard comes first in the material's own setupDiffuseColor. The shadow pass is left whole, as
 * on WebGL (addDitherFade patches only the drawn program, so both levels cast in full inside a band: dithering the
 * shadow too made it visibly lighter there than WebGL's). */
export function ditherFadeNode(material: THREE.Material, fade: { value: THREE.Vector2 }) {
  const m = material as N;
  if (!m.isNodeMaterial || m.userData.fwDither) return;
  m.userData.fwDither = true;
  const f = reference('value', 'vec2', fade) as N;
  const keep = () => { const d = bayer(fragCoordGL()) as N; return d.greaterThanEqual(f.x).and(d.lessThan(f.y)); };
  const before = m.setupDiffuseColor.bind(m);
  m.setupDiffuseColor = (builder: N) => { (bool(keep()) as N).not().discard(); return before(builder); };
  m.needsUpdate = true;
}

/** The hooks (registered by tsl/world.ts registerWorldGPU). */
export const hooks = {
  impostorMaterials: createImpostorNodeMaterials,
  impostorRefill: refillImpostorNode,
  impostorBake: impostorBakeOutput,
  impostorFade: instanceFadeNode,
  ditherFade: ditherFadeNode,
};
void modelViewMatrix;
