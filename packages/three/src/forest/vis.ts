// The cluster forest's visibility path (T-1138): the camera's pass split in two so the forest's lighting runs once a
// pixel instead of once a fragment.
//
// Why: a crown is thousands of 4-12 px leaves stacked many deep. Each leaf triangle is shaded in 2x2 pixel quads, and
// every fragment that wins the depth test at the time it is drawn runs the whole lit leaf shader (the sun with its
// shadow map, the sky, light through the leaf, the capped gloss, tone mapping). The forest material also discards
// (the cross-fade to the voxels), which stops the hardware from dropping hidden fragments before shading them.
//
// The idea is Burns and Hunt's ("The Visibility Buffer: A Cache-Friendly Approach to Deferred Shading", Journal of
// Computer Graphics Techniques 2(2), 2013): draw the geometry once writing only what the shading needs to find the
// surface again, then shade each pixel once in a full-screen pass. Burns and Hunt store a triangle id and fetch and
// interpolate the triangle again in the shading pass. What is built here is the thicker classic form, a G-buffer
// (Saito and Takahashi, "Comprehensible Rendering of 3-D Shapes", SIGGRAPH 1990; the deferred shading of Deering et
// al., "The Triangle Processor and Normal Vector Shader", SIGGRAPH 1988), for three reasons tied to three.js 0.187:
//  - an id target is an integer target, and three's multisampled render targets resolve every colour attachment by
//    averaging, which an integer format cannot do: an id buffer would have meant no multisampling at all;
//  - re-finding a pulled leaf in the shading pass means running the whole vertex pull (record decode, template, wind)
//    for three corners and rebuilding the screen derivatives the leaf's normal frame and the bark's bump use (Schüler
//    2006, Mikkelsen 2010 in material.ts) by hand; the G-buffer keeps one copy of all of that in material.ts;
//  - three's lighting (the sun's shadow map, the hemisphere, its physical model under forestLighting's leaf terms) is
//    only reached from a material, so the shading pass is a material on one full-screen triangle, as raster.ts's
//    resolve is.
//
// Pass 1 (surface): the forest's camera meshes, moved to layer VIS_LAYER, drawn alone into a multisampled target of
// four half-float attachments (material.ts speciesMaterial 'gbuffer'): colour and coverage, the bent view normal and
// the distance, the light-through colour and the crown occlusion, roughness / leaf mask / gloss cap / bark cavity.
// Unlit: no shadow map read, no lights. The fragment work left is the atlas reads, the leaf colour and the normal.
// Pass 2 (resolve): one full-screen triangle in the page's own pass (so the sun's shadow map is drawn once, as
// before), on layer 0, drawn after the opaque things: it reads the four targets at its pixel, divides by the coverage
// and lights the surface with the same lighting class as the lit material (material.ts ForestMaterial), writes the
// forest's depth (from the stored distance) so the ground, the voxels and the depth pyramid see it, and blends over
// what is behind by the coverage.
//
// Antialiasing: the surface pass keeps the page's multisampling (default 4). Its targets are averaged when resolved, so
// at a leaf's edge the resolve sees the coverage (the share of samples a leaf covered) and the leaves' mean colour,
// normal and distance there; it lights that mean once and blends it over what the page drew behind by the coverage.
// So a leaf's outline against the sky or the ground is as smooth as before. What is lost: where two leaves (or a leaf
// and a branch) meet inside one pixel, the pixel is lit once with their averaged inputs instead of each sample lit and
// then averaged; and the depth written at a part-covered pixel is the averaged leaf distance for all its samples, so
// the page's pass (ground in front of a leaf, the voxels) resolves that pixel's edge against one depth.
import { HalfFloatType, Vector2, Mesh, NearestFilter, RenderTarget, BufferGeometry, Float32BufferAttribute, Color, type Camera, type Object3D, type Fog, type Scene } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  Fn, cameraProjectionMatrix, cameraProjectionMatrixInverse, cameraWorldMatrix, float, floor, ivec2, max, min, mix, mrt, normalize, output,
  positionGeometry, screenCoordinate, screenSize, smoothstep, textureLoad, uniform, vec3, vec4,
} from 'three/tsl';
import { ForestLambertMaterial, ForestMaterial, forestShading } from './material';
import { withOutput } from '../gpu';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;

/** The layer the camera's forest meshes move to on the visibility path (the eye's own pass does not see it). */
export const VIS_LAYER = 2;
/** The surface pass's attachments, in order (material.ts 'gbuffer' writes them by these names). */
export const VIS_TARGETS = ['output', 'visN', 'visT', 'visM'] as const;

export interface VisPath {
  /** The surface pass's multisampled target (four attachments, VIS_TARGETS). */
  target: RenderTarget;
  /** The full-screen resolve (add it to the scene; visible only while the path is on). */
  resolve: Mesh;
  /** Draws the surface pass: `root`'s objects on VIS_LAYER seen from `camera`, into `target` (resized to the
   * renderer's drawing buffer). Call after the culling's compute and before the page's own pass. */
  render(renderer: WebGPURenderer, root: Object3D, camera: Camera): void;
  dispose(): void;
}

export function createVisPath(samples = 4): VisPath {
  const target = new RenderTarget(1, 1, { count: VIS_TARGETS.length, type: HalfFloatType, samples, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter });
  target.textures.forEach((t, i) => { t.name = VIS_TARGETS[i]; t.minFilter = NearestFilter; t.magFilter = NearestFilter; t.generateMipmaps = false; });
  // (the pass's own MRT: the forest's materials override every member with theirs; nothing else draws in it)
  // (cleared to 0 everywhere, alpha too: three clears an MRT's other attachments to alpha 1 unless told, which the
  // averaging at a part-covered pixel would count as a sample's distance, occlusion and cavity)
  const passMRT = mrt({ output, visN: vec4(0), visT: vec4(0), visM: vec4(0) });
  for (const n of VIS_TARGETS) passMRT.setClearColor(n, 0x000000, 0);
  // (the multisampled samples are not kept after the pass, only their resolve: not stored, which saves writing four
  // samples of four attachments to memory)
  target.storeMultisampledColorBuffer = false;

  // ---- the resolve ----
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const m = forestShading.model === 'lambert' ? new ForestLambertMaterial() : new ForestMaterial();
  m.name = 'cluster-forest-vis-resolve';
  m.transparent = true; m.depthWrite = true; m.depthTest = true; m.fog = false;
  if (m instanceof ForestMaterial) m.metalness = 0;
  m.vertexNode = vec4((positionGeometry as N).xy, 0, 1);
  const px = (ivec2 as N)(floor((screenCoordinate as N).xy)).toVar('vsPx') as N;
  const read = (i: number): N => textureLoad(target.textures[i], px).toVar(`vsG${i}`);
  const A = read(0), Nz = read(1), T = read(2), M = read(3);
  const cov = (A as N).a.toVar('vsCov') as N, inv = float(1).div(max(cov, 1e-3)).toVar('vsInv') as N;
  // (the distance along -z, averaged over the covered samples)
  const dist = Nz.w.mul(inv).toVar('vsDist') as N;
  // the view position: the pixel's ray through the inverse projection, taken out to the stored distance
  const viewPos = Fn(() => {
    const sc = screenCoordinate as N, sz = screenSize as N;
    const ndc = vec4(sc.x.div(sz.x).mul(2).sub(1), float(1).sub(sc.y.div(sz.y).mul(2)), 0.5, 1);
    const r = (cameraProjectionMatrixInverse as N).mul(ndc);
    const d = r.xyz.div(r.w);
    return d.mul(dist.negate().div(d.z));
  })().toVar('vsView') as N;
  m.colorNode = vec4(A.rgb.mul(inv), 1);
  m.opacityNode = min(cov, 1);
  m.maskNode = cov.greaterThan(1e-3);
  m.normalNode = normalize(Nz.xyz.add(vec3(0, 0, 1e-5)));
  if (m instanceof ForestMaterial) m.roughnessNode = M.x.mul(inv);
  m.light = { leafy: M.y.mul(inv), trans: T.rgb.mul(inv), occ: T.a.mul(inv), gloss: M.z.mul(inv), cav: M.w.mul(inv) };
  m.receivedShadowPositionNode = (cameraWorldMatrix as N).mul(vec4(viewPos, 1)).xyz;
  const clip = (cameraProjectionMatrix as N).mul(vec4(viewPos, 1));
  m.depthNode = clip.z.div(clip.w);
  withOutput(m);
  // (fog by the stored distance, after the output, as withOutput's fog does for a material drawn in place: three's
  // positionView here is the full-screen triangle's, not the leaf's)
  const fogNear = uniform(1e9), fogFar = uniform(1e9 + 1), fogCol = uniform(new Color());
  const lit = m.outputNode as N;
  m.outputNode = vec4(mix(lit.rgb, fogCol, smoothstep(fogNear, fogFar, dist)), lit.a);
  const resolve = new Mesh(geo, m);
  resolve.name = 'cluster-forest-vis-resolve';
  resolve.frustumCulled = false; resolve.renderOrder = 10; resolve.receiveShadow = true; resolve.castShadow = false; resolve.visible = false;
  resolve.onBeforeRender = (_r: unknown, scene: Scene) => {
    const fog = scene.fog as Fog | null;
    if (fog && fog.isFog) { fogNear.value = fog.near; fogFar.value = fog.far; fogCol.value.copy(fog.color).convertLinearToSRGB(); }
    else { fogNear.value = 1e9; fogFar.value = 1e9 + 1; }
  };

  const size = { x: 0, y: 0 }, clear = new Color(), v2 = new Vector2();
  return {
    target, resolve,
    render(renderer, root, camera) {
      const s = renderer.getDrawingBufferSize(v2);
      if (s.x !== size.x || s.y !== size.y) { target.setSize(s.x, s.y); size.x = s.x; size.y = s.y; }
      const rt = renderer.getRenderTarget(), was = renderer.getMRT(), mask = camera.layers.mask, alpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      renderer.setRenderTarget(target); renderer.setMRT(passMRT as never); renderer.setClearColor(0x000000, 0);
      camera.layers.set(VIS_LAYER);
      renderer.render(root, camera);
      camera.layers.mask = mask;
      renderer.setClearColor(clear, alpha); renderer.setMRT(was); renderer.setRenderTarget(rt);
    },
    dispose() { target.dispose(); geo.dispose(); m.dispose(); resolve.removeFromParent(); },
  };
}
