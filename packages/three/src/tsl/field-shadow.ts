// The grass field's own, cheaper shadow lookup under WebGPU (T-996's `shadowFilter`, T-1115): what grass-field.ts
// splices into the classic program as gfShadow, here given to the field's node material as a context hook.
//
// How three.js r187 lets one material read a light's shadow its own way: AnalyticLightNode.setupShadow asks the
// builder's context for `getShadow(lightNode, builder)` and uses what it returns as the light's colour in place of
// "colour times the light's shadow node" (ContextNode.js's builtinShadowContext is three's own use of it). A
// material's `contextNode` is added to its builder's context, so a `context({ getShadow })` on the field's material
// changes the lookup for the field alone. The light's ShadowNode filters once per light for every material
// (ShadowNode caches its node), so the filter itself (`shadow.filterNode`) cannot be changed per material.
//
// The lookup: percentage-closer filtering compares the depth map with the point's depth at a few texels and averages
// the answers (Reeves, Salesin and Cook, "Rendering Antialiased Shadows with Depth Maps", SIGGRAPH 1987). With a
// comparison sampler and linear filtering (three sets it on the shadow's depth texture for PCF) the hardware does it
// for the 2 x 2 texels round the point in one fetch, weighted bilinearly: one fetch in place of three's five
// (PCFShadowFilter, five Vogel-disc taps). Coordinates, bias, edge test and strength are three's own (the light's
// ShadowNode.setupShadowCoord, and its frustum test and intensity mix), so only the filter differs.
// The modes, as grass-field.ts:
// - 'one': the one fetch for every light's shadow, every layer;
// - 'far': the one fetch on the layers past the near one (uLayer >= 1); the near layer keeps the scene's filter;
// - 'vertex': on the far layers' blades the sun's (the first directional light's) one fetch is made per vertex and
//   carried up the blade; everything else as 'one'. WGSL has no comparison sampling in the vertex stage (three refuses
//   it there), so the vertex form reads the 2 x 2 texels with textureLoad and weights their comparisons bilinearly by
//   hand, which is what the comparison sampler does in hardware.
import { PCFShadowMap, type Light } from 'three';
import * as tsl from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = any;
const {
  cameraViewMatrix, clamp, context, float, floor, fract, ivec2, lightShadowMatrix, mix, normalize, positionWorld, reference, renderGroup,
  select, texture, textureLoad, varying, varyingProperty, vec2, vec4,
} = tsl as N;

export type FieldShadowMode = 'one' | 'far' | 'vertex';

/** The light's ShadowNode made ready in this builder without drawing its own filter: its depth texture created and
 * its per-render shadow pass registered, as ShadowNode.setup does (it builds once per light and caches the result). */
function readyShadowNode(sn: N, builder: N) {
  const type = builder.renderer.shadowMap.type;
  if (sn._currentShadowType !== type) { sn._reset(); sn._node = null; }
  if (sn._node === null) { sn._node = sn.setupShadow(builder); sn._currentShadowType = type; }
  // (the shadow map is drawn by the ShadowNode's updateBefore: registered here, as Node.build does for a built node)
  builder.addSequentialNode(sn);
}

/** The context node for the field's material: `mode` the option, `layer` the layer's index (uLayer), `heads` whether
 * these are the seed heads (which never take the per-vertex form, as in grass-field.ts). The shadow
 * coordinate is offset along the field's own normal (its view-space varying vGfNrm), as the classic one along the
 * vertex normal (normalBias). */
export function fieldShadowContext(mode: FieldShadowMode, layer: number, heads: boolean): N {
  // (the sun: the first directional light whose shadow this material reads, kept across rebuilds)
  let sun: Light | null = null;
  return context({
    getShadow: (ln: N, builder: N) => {
      const sn = ln.shadowNode;
      const plain = ln.shadowColorNode;
      if (builder.renderer.shadowMap.type !== PCFShadowMap || !sn?.isShadowNode || sn.isPointShadowNode || !sn.shadow) return plain;
      if (mode === 'far' && layer < 0.5) return plain;
      readyShadowNode(sn, builder);
      const depth = sn.shadowMap?.depthTexture;
      if (!depth) return plain;
      const shadow = sn.shadow, light = sn.light as Light & { isDirectionalLight?: boolean };
      const intensity = reference('intensity', 'float', shadow).setGroup(renderGroup);
      const normalBias = reference('normalBias', 'float', shadow).setGroup(renderGroup);
      // (the world normal from the field's own view-space normal: the view matrix's rotation turned back)
      const vNrm = varyingProperty('vec3', 'vGfNrm');
      const nWorld = normalize(cameraViewMatrix.transpose().mul(vec4(vNrm, 0)).xyz);
      const coordOf = () => sn.setupShadowCoord(builder, lightShadowMatrix(light).mul(vec4(positionWorld.add(nWorld.mul(normalBias)), 1)));
      const inside = (c: N) => c.x.greaterThanEqual(0).and(c.x.lessThanEqual(1)).and(c.y.greaterThanEqual(0)).and(c.y.lessThanEqual(1)).and(c.z.lessThanEqual(1));
      if (!sun && light.isDirectionalLight) sun = light;
      const perVertex = mode === 'vertex' && !heads && layer > 0.5 && light === sun;
      let s: N;
      if (perVertex) {
        // (the 2 x 2 texels' comparisons weighted bilinearly by hand, in the vertex stage)
        const c = coordOf().toVar();
        const size = vec2(depth.image.width, depth.image.height);
        const t = c.xy.mul(size).sub(0.5).toVar();
        const f = fract(t), i = ivec2(floor(t)), hi = ivec2(depth.image.width - 1, depth.image.height - 1);
        const rev = !!builder.renderer.reversedDepthBuffer;
        const at = (dx: number, dy: number) => {
          const d = (textureLoad(depth, clamp(i.add(ivec2(dx, dy)), ivec2(0, 0), hi)) as N).x;
          return rev ? select(c.z.greaterThanEqual(d), float(1), float(0)) : select(c.z.lessThanEqual(d), float(1), float(0));
        };
        const lit = mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
        s = varying(select(inside(c), mix(1, lit, intensity), float(1)), 'vGfShadow');
      } else {
        const c = coordOf().toVar();
        s = select(inside(c), mix(1, (texture(depth, c.xy) as N).compare(c.z), intensity), float(1));
      }
      return ln.baseColorNode.mul(s);
    },
  });
}
