// Snow on a plant (a recipe's top-level `snow`, 0..1), laid on in the materials only: the geometry is never changed.
// Written for this project; no code copied.
//
//  - Where it lies: snow stays on a surface that is flat enough to hold it and slides off a steeper one, so its cover
//    is a test of the surface's slope against the sky, as in Fearing, "Computer Modelling of Fallen Snow", SIGGRAPH
//    2000 (snow's stability by the surface's inclination), reduced to one test per pixel on the world normal's up
//    component. A deeper fall holds on steeper surfaces: the threshold drops from near level at a trace of snow to about
//    30 degrees from vertical at 1. The edge is broken by value noise (Perlin, "An Image Synthesizer", SIGGRAPH 1985;
//    each material passes the grit or moss noise it already has), so it lies in patches, not along a clean line.
//  - How it looks: fresh snow is close to a matte Lambertian reflector with a high, slightly blue-white albedo in the
//    visible (Warren, "Optical Properties of Snow", Reviews of Geophysics, 1982), so it is rough, and its colour is held
//    below white so a sunlit top does not blow out under the stage's tone mapping; its blue shows where the sky lights it.
//    Where the cover thins at its edge the snow is a little darker and bluer, a thin layer showing the surface's shadow
//    through it and the sky's blue in its shallow hollows, and where it is solid a little brighter: the cue that it has
//    thickness rather than being painted on (T-934).
//  - Laden (T-934): above 0.6 the threshold falls further and the noise breaks it less, so at 0.8-1 the upper side of
//    every bough and limb is solidly white, thinning only toward the steep tips and undersides.
//    Under thick snow an emitting surface (a glowing fungus) is dimmed, under thin snow it keeps its glow.
//  - Compile time: spliced in only when snow is above 0, behind #define FW_SNOW, its amount the uniform uSnow; a recipe
//    without snow compiles to exactly the shader it had before (no pixel and no program changes).
// (no comments inside the GLSL: they would ship in the bundle)

const pars = /* glsl */ `
uniform float uSnow;
float gSnowN = 0.5;
float fwSnow(float up, float n) {
  gSnowN = n;
  float k = smoothstep(0.6, 1.0, uSnow), t = mix(0.92, 0.42, uSnow) - 0.25 * k;
  return smoothstep(t - 0.08, t + 0.12, up + 0.8 * (1.0 - 0.5 * k) * (n - 0.5)) * smoothstep(0.0, 0.3, uSnow);
}
void fwSnowLay(float s, inout vec3 c, inout float r, inout vec3 e) {
  c = mix(c, vec3(0.46, 0.49, 0.54) * (0.8 + 0.35 * gSnowN) * mix(vec3(0.7, 0.8, 1.0), vec3(1.12), smoothstep(0.6, 1.0, s)), s);
  r = mix(r, 0.85, s);
  e *= 1.0 - 0.7 * smoothstep(0.4, 1.0, s);
}
`;

/** The snow's uniform for a material, or none when the recipe has no snow (so no uniform is added). */
export const snowUniforms = (snow: number | undefined): { uSnow?: { value: number } } => (snow && snow > 0 ? { uSnow: { value: Math.min(1, snow) } } : {});

/** A fragment shader with snow spliced in: the shared declarations after `#include <common>` and the material's own
 * `body` before `#include <lights_physical_fragment>` (after the normal and the roughness are known, before they are
 * used). The body works out the cover `s` from `fwN` (the world normal of the shaded surface) and calls
 * fwSnowLay(s, diffuseColor.rgb, roughnessFactor, totalEmissiveRadiance). `extra`: declarations of the body's own. */
export const addSnow = (f: string, body: string, extra = '') => f
  .replace('#include <common>', `#include <common>\n#define FW_SNOW\n${pars}${extra}\n// FW_SNOW end`)
  .replace('#include <lights_physical_fragment>', `#ifdef FW_SNOW\n{\nvec3 fwN = (vec4(normal, 0.0) * viewMatrix).xyz;\n${body}\n}\n#endif // FW_SNOW\n#include <lights_physical_fragment>`);
