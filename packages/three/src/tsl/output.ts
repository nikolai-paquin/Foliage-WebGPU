// How a node material writes its colour to the screen under WebGPU.
//
// Left to itself, three.js's WebGPURenderer draws the whole frame into a linear half-float picture and tone-maps and
// converts it to sRGB afterwards, in one pass over the frame. The WebGL renderer does both inside each material instead.
// The two differ wherever something see-through is drawn: blending happens in linear light instead of in sRGB, a
// material's `toneMapped: false` is no longer honoured, and a canvas the page shows through (the stage's floor fades
// into the page) gets its colour converted after it was multiplied by its alpha. Seen on the oak, 2026-12-01: the
// black shadow disc on the stage's floor made the floor brighter.
//
// So the port keeps the WebGL order: the renderer is left with no tone mapping and a linear output (then three.js
// makes no in-between picture), and every Foliage node material tone-maps and converts its own output, here. With
// that, a WebGPU picture can be laid beside the WebGL one and differ only by the shader being ported.
import { ACESFilmicToneMapping, LinearSRGBColorSpace, NoToneMapping, SRGBColorSpace, type ToneMapping } from 'three';
import { densityFogFactor, mix, output, rangeFogFactor, reference, renderOutput, select, uniform, vec4 } from 'three/tsl';
import { Node, type NodeBuilder, type NodeMaterial, type WebGPURenderer } from 'three/webgpu';
import type { Fog, FogExp2 } from 'three';

/** 1 while drawing to the screen; a bake into a render target sets it to 0 for its draw (bakes are kept linear, as
 * three.js's WebGL renderer keeps them) and back to 1 after. One uniform for every material. */
export const screenOutput = uniform(1);

// The page's tone mapping: what its WebGL renderer has as `renderer.toneMapping` (the stage, the field and ground pages:
// ACES; the forest and bark pages: none). The materials made after ownOutput use it.
let pageToneMapping: ToneMapping = ACESFilmicToneMapping;

/** Sets the renderer up for materials that write their own output (call once, when the renderer is made, before any
 * material). `toneMapping`: the one the page's WebGL renderer uses (default ACES, as the stage). */
export function ownOutput(renderer: WebGPURenderer, toneMapping: ToneMapping = ACESFilmicToneMapping): void {
  renderer.toneMapping = NoToneMapping;
  renderer.outputColorSpace = LinearSRGBColorSpace;
  pageToneMapping = toneMapping;
}

// The scene's fog, mixed in after the colour is tone-mapped and converted, toward the fog's colour as sRGB: the order
// and the colour three.js's WebGL renderer uses (its fog chunk comes last in the fragment shader). three.js's node
// materials mix fog in before the output instead, in linear light, which showed as paler, bluer far hills on the
// grass field's page. A scene that sets its own `fogNode` (the underwater medium) keeps three.js's order: that node
// is its own business.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
class FogAfterOutput extends Node {
  constructor(private readonly colour: Loose, private readonly material: NodeMaterial) { super('vec4'); }
  setup(builder: NodeBuilder): Loose {
    const scene = (builder as Loose).scene as { fog?: Fog | FogExp2 | null; fogNode?: unknown } | null, fog = scene?.fog;
    if (!fog || scene?.fogNode || this.material.fog !== true) return this.colour;
    const factor = (fog as FogExp2).isFogExp2
      ? (densityFogFactor as Loose)(reference('density', 'float', fog))
      : (rangeFogFactor as Loose)(reference('near', 'float', fog), reference('far', 'float', fog));
    const fogColour = (reference('color', 'color', fog) as Loose).workingToColorSpace(SRGBColorSpace);
    const c = vec4(this.colour) as Loose;
    return vec4(mix(c.rgb, vec4(fogColour).rgb, factor), c.a);
  }
}

/** Makes a node material tone-map (by the page's tone mapping, unless it says `toneMapped: false`) and convert to sRGB
 * itself. Returns it. */
export function withOutput<T extends NodeMaterial>(material: T, toneMapping: ToneMapping = pageToneMapping): T {
  const mapped = renderOutput(output, material.toneMapped === false ? NoToneMapping : toneMapping, SRGBColorSpace);
  // (three's output node takes its colour to be multiplied by its alpha already, and multiplies it again after
  // converting. Ours is not, unless the material says so: left on, every see-through layer came out too dark, the
  // stage's pool of light at a quarter of its WebGL strength, 2026-12-01)
  mapped.premultipliedAlpha = material.premultipliedAlpha === true;
  // (three.js's own fog step, before the output, is kept only for a scene with a `fogNode` of its own: see above)
  const fogBefore = material.setupFog.bind(material);
  material.setupFog = (builder, out) => ((builder as Loose).scene?.fogNode ? fogBefore(builder, out) : out);
  material.outputNode = select(screenOutput.greaterThan(0.5), new FogAfterOutput(mapped, material) as Loose, output);
  return material;
}
