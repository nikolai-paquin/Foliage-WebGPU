// The skin of cacti, succulents and bamboo culms: their ribs, nodes and swellings are in the geometry, so the shader
// adds only what is too fine for it, from the grit chunk (glsl/grit.ts), in the surface's own uv (u once round, v metres
// along, as core's loft and tube lay it):
//  - succulents: a waxy bloom, the chalky coat that rubs off in patches and lies thickest on the upper faces, matte
//    where it lies and a soft sheen between; a mottled tone; a fine stippling of stomata and small pits as relief;
//    a rosette leaf's tip and margins flushed red and darker (core's succulent.ts puts its tip coordinate in `tint`);
//    a satin skin with a trace of bloom where surface.barkRough is below 0.05 (an echeveria's or a jade's waxy
//    shine; T-889: at roughness 0.28 and bloomless it read as orange plastic, so 0.42 and four tenths of the bloom kept);
//    on ribbed cacti (the rib count from the recipe, u once round) the grooves darker, a pale felt line along each
//    crest (`wool`), and corky grey-brown bark at the foot and in a few scars; pale flecks on spotted leaves (`spots`);
//    the spines, solid cones in the skin marked by their tint, drawn in surface.leaf, the felt pale; a woody trunk
//    (tint 4, a jade's) in surface.barkDeep, matte;
//  - bamboo: fine lengthwise striations (the vascular bundles under the rind), as relief and colour, darker streaks
//    and a little bloom, a waxy sheen broken up along the culm.
// Both darken in the creases by the mesh's occlusion, a little dusty there.
//  - sea life (aquatic: coral, sponges, anemones, shells; T-976) wears a skin of its own, a separate program text, so
//    the succulents' and bamboo's programs are exactly as before: no waxy bloom (it greyed corals away from their
//    colour); a low-frequency mottle; the creases darker and toward surface.barkDeep; a second colour,
//    surface.barkAccent, by structure.tips where the geometry's `tint` marks a tip, lip or growth edge (0 base .. 1
//    tip; 2..3 the same on a part in surface.leaf); and, by structure.polyp (the cell size in metres, 0 none), a
//    cell pattern in the body's own position (no uvs needed): the cells of Worley, "A Cellular Texture Basis
//    Function", SIGGRAPH 1996 (distances to the nearest two of one jittered feature point per lattice cell, searched
//    over the 2 × 2 × 2 cells nearest, cheap and nearly exact for a jitter under 0.35), drawn by form after Veron,
//    "Corals of the World", 2000, and Bergquist, "Sponges", 1978: stony coral, a raised rim round each corallite with
//    a dark cup at its centre and a fine wall between cells; soft coral, sea rods and anemones, extended polyps, a
//    pale soft dot on each cell and a velvety rim toward grazing view (the fuzz of Koenderink and Pont 2003, in
//    glsl/grit.ts) for the haze of their tentacles; sponges, dark pores (ostia) in a share of the cells and a lumpy
//    relief; shells, growth lines along the uv's v (the profile's arc from the hinge) and plate seams round u.
//    Roughness is surface.barkRough, a little varied: wet skin under water. Cost: about 30 more arithmetic
//    instructions a fragment and 24 hashes for the cells, only in these programs.
// Written for this project; no code copied.
import * as THREE from 'three';
import type { Recipe } from '@foliage/core';
import { spliceWind, windUniforms, type WindSettings, type WindUniforms } from './wind';
import { barkVertex, barkVertexPars, occlusionFragment } from './glsl/leaf';
import { gritPars } from './glsl/grit';
import { addSnow, snowUniforms } from './glsl/snow';
import { gpuHooks } from './gpu-hooks';

const pars = /* glsl */ `
varying float vSkT;
varying vec2 vSkUv;
varying vec3 vSkP, vSkN;
`;
const vertex = /* glsl */ `
vSkUv = uv; vSkP = position; vSkN = normal; vSkT = tint;
`;
// (no comments inside the GLSL: they would ship in the bundle)
const colour = /* glsl */ `
float skR, skH;
{
  float px = length(fwidth(vSkP)), m = fwNoise(vSkP * 25.0) * 0.6 + mix(0.2, fwNoise(vSkP * 70.0), fwFade(px * 70.0)) * 0.4;
  float st = fwNoise(vSkP * 600.0) - 0.5, fs = fwFade(px * 600.0);
  vec3 c = diffuseColor.rgb;
#ifdef SK_CANE
  float sw = fwidth(vSkUv.x) * 160.0, s = sin((vSkUv.x * 160.0 + 0.8 * fwNoise(vec3(vSkUv.x * 20.0, vSkUv.y * 3.0, 0.0))) * 6.2832) * fwFade(sw);
  float k = fwFbm(vec3(vSkUv.x * 24.0, vSkUv.y * 0.8, 1.0));
  float nd = fwidth(vOcc) / max(fwidth(vSkUv.y), 1e-5), ring = smoothstep(3.0, 10.0, nd);
  c *= (1.0 + 0.12 * s) * mix(0.75, 1.15, k);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * 1.3 + 0.03, ring * 0.6);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * 1.15, 0.25 * smoothstep(0.55, 0.8, m));
  skH = s * 0.25;
  skR = 0.4 + 0.4 * k + 0.2 * ring;
#else
  float b = smoothstep(0.35, 0.7, m + 0.3 * normalize(vSkN).y) * 0.25 * (1.0 - 0.6 * SK_GLOSS);
  float tp = clamp(smoothstep(0.7, 1.0, vSkT + 0.15 * m) + step(0.01, vSkT) * smoothstep(0.75, 0.97, abs(cos(vSkUv.x * 6.2832))) * smoothstep(0.2, 0.7, vSkT) * 0.7, 0.0, 1.0);
  c = mix(c, vec3(0.62, 0.2, 0.24) * dot(c, vec3(0.5, 0.4, 0.1)) * 1.5, 0.55 * tp);
  c *= (1.0 + 0.45 * (fwNoise(vSkP * 150.0) - 0.5) * fwFade(px * 150.0)) * (1.0 + st * 0.4 * fs);
  float rb = 0.5 + 0.5 * cos(SK_RIB * 6.2832 * vSkUv.x), rf = fwFade(fwidth(vSkUv.x) * SK_RIB * 3.0), cr = mix(0.1, smoothstep(0.9, 0.99, rb), rf);
  c *= mix(1.0, mix(0.5, 1.08, mix(0.6, smoothstep(0.0, 0.8, rb), rf)), step(0.5, SK_RIB));
  c = mix(c, vec3(0.42, 0.4, 0.32), 0.7 * SK_WOOL * cr * (0.4 + 0.6 * fwNoise(vSkP * 120.0)) * step(0.5, SK_RIB));
  float ck = SK_CORK > 0.0 ? max(1.0 - smoothstep(0.0, SK_CORK, vSkP.y + 0.3 * SK_CORK * m), smoothstep(0.8, 0.9, fwNoise(vSkP * 5.0)) * 0.7 * (1.0 - smoothstep(0.0, 5.0 * SK_CORK, vSkP.y))) : 0.0;
  c = mix(c, vec3(0.16, 0.13, 0.09) * (0.7 + 0.6 * m), ck * smoothstep(0.3, 0.6, fwNoise(vSkP * 40.0) + 0.3 * ck));
  float sp = SK_SPOT * step(0.01, vSkT) * smoothstep(0.66, 0.72, fwNoise(vec3(vSkUv.x * 12.0, vSkUv.y * 90.0, vSkT * 7.0))) * fwFade(px * 90.0);
  c = mix(c, vec3(0.55, 0.6, 0.45), sp * 0.8);
  c = mix(c, SK_EDGEC, SK_EDGE * step(0.01, vSkT) * smoothstep(1.0 - 0.3 * SK_EDGE, 1.0 - 0.2 * SK_EDGE, abs(cos(vSkUv.x * 6.2832))));
  c = mix(c, vec3(0.5, 0.5, 0.44), SK_FROST * 0.5);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * vec3(1.1, 1.18, 1.22) + 0.03, b * (1.0 - ck));
  float sn = step(0.9995, vSkT);
  c = mix(c, vSkT > 3.5 ? SK_WOOD * (0.75 + 0.5 * m) : vSkT > 2.75 ? vec3(0.5, 0.47, 0.4) : SK_SPINE * (0.7 + 1.2 * max(vSkT - 2.0, 0.0)), sn);
  skH = (st * 0.00025 + 0.0003 * sp) * fs * (1.0 - sn);
  skR = mix(mix(mix(0.5, 0.95, max(b, ck)), 0.42, SK_GLOSS), vSkT > 3.5 ? 0.85 : 0.4, sn);
#endif
  diffuseColor.rgb = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * vec3(1.04, 1.0, 0.9), 0.3 * (1.0 - smoothstep(0.3, 0.9, vOcc)));
}
`;
const normal = /* glsl */ `
#ifdef SK_CANE
normal = fwTilt(normal, vSkUv, vec2(skH, 0.0));
#else
normal = fwBump(normal, skH);
#endif
`;
// Sea life's skin (see the header): a program text of its own, so no other kind's program changes. (skCell is also the
// cells of the tide belts' barnacles and mussels, dress.ts, T-984)
export const seaPars = /* glsl */ `
vec3 skCell(vec3 p) {
  vec3 b = floor(p - 0.5);
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    vec3 g = b + vec3(mod(fi, 2.0), mod(floor(fi * 0.5), 2.0), floor(fi * 0.25));
    float h = fwHash(g);
    float d = length(p - g - 0.5 - 0.7 * (vec3(h, fwHash(g + 17.3), fwHash(g + 41.1)) - 0.5));
    if (d < d1) { d2 = d1; d1 = d; id = h; } else d2 = min(d2, d);
  }
  return vec3(d1, d2, id);
}
`;
const seaColour = /* glsl */ `
float skR, skH, skF = 0.0;
{
  float px = length(fwidth(vSkP)), m = fwFbm(vSkP * SK_MOTF), t = clamp(vSkT > 1.5 ? vSkT - 2.0 : vSkT, 0.0, 1.0), h = 0.0, wet = 0.0;
  vec3 c = vSkT > 1.5 ? SK_LEAFC : diffuseColor.rgb;
  c = mix(c, SK_TIPC, SK_TIPS * smoothstep(0.3, 0.95, t + 0.25 * (m - 0.5)));
  c *= 1.0 + SK_MOT * (m - 0.5) + 0.5 * SK_MOT * (fwNoise(vSkP * SK_MOTF * 6.0) - 0.5) * fwFade(px * SK_MOTF * 6.0);
#if SK_CELL > 0
  vec3 w = skCell(vSkP / SK_CELLS);
  float fd = fwFade(px / SK_CELLS * 0.8);
#if SK_CELL == 1
  float rim = smoothstep(0.14, 0.26, w.x) * (1.0 - smoothstep(0.3, 0.44, w.x)), cup = 1.0 - smoothstep(0.05, 0.22, w.x), wall = 1.0 - smoothstep(0.0, 0.07, w.y - w.x);
  c *= 1.0 + fd * (0.25 * rim - 0.6 * cup + 0.12 * wall - 0.02);
  h = fd * (0.5 * rim + 0.35 * wall - 0.8 * cup); wet = fd * cup;
#elif SK_CELL == 2
  float pd = 1.0 - smoothstep(0.04, 0.4, w.x);
  c = mix(c, SK_TIPC, fd * 0.6 * pd);
  h = fd * 0.8 * pd; skF = SK_FUZZ;
#elif SK_CELL == 3
  // (T-989: a pore is a fifth of a cell across, so it fades by its own size, not the cell's: faded by the cell's,
  // it fell to a pixel or two at a metre and sparkled as a dither)
  fd = fwFade(px / SK_CELLS * 4.0);
  float hole = (1.0 - smoothstep(0.07, 0.15, w.x)) * step(0.5, w.z);
  c *= 1.0 - 0.75 * fd * hole;
  h = -fd * hole; wet = fd * hole;
#else
  float gl = sin(vSkUv.y / SK_CELLS * 6.2832 + 3.0 * fwNoise(vSkP / SK_CELLS * 0.3)), lf = fwFade(fwidth(vSkUv.y) / SK_CELLS * 1.5);
  float seam = SK_RIBS > 0.0 ? smoothstep(0.93, 0.995, cos(6.2832 * SK_RIBS * vSkUv.x + 0.4 * fwNoise(vSkP * 400.0))) : 0.0;
  c *= (1.0 - 0.14 * gl * lf) * (1.0 - 0.3 * seam * fwFade(fwidth(vSkUv.x) * SK_RIBS * 4.0));
  h = 0.4 * gl * lf;
#endif
#endif
  float lump = SK_LUMP * (fwFbm(vSkP * SK_LUMPF) - 0.5) * fwFade(px * SK_LUMPF);
  skH = h * SK_CELLS * 0.12 + lump / SK_LUMPF * 0.35;
  skR = clamp(SK_ROUGH + 0.2 * (m - 0.5) - 0.3 * wet, 0.15, 1.0);
  diffuseColor.rgb = mix(c, SK_DEEP * (0.7 + 0.6 * m), 0.4 * (1.0 - smoothstep(0.3, 0.9, vOcc)));
}
`;
// T-1020: an encrusting sponge's oscula and its colour by patch (recipes with structure.lobes, the lobed cushions):
// the oscula, the few larger exhalant openings a sponge's water leaves by, a sparse second layer of the same cells
// (skCell) a few times the pores' size, about half its cells holding one: a dark opening on a low raised collar, as
// relief and colour (Bergquist, "Sponges", 1978). Each patch, an instance, its tone a little lighter or darker and
// redder or yellower by a hash of where it stands, so the patches side by side are not one paint (Rützler, "Sponges
// in coral reefs", 1978). Added only to these programs' text, so every other program is as it was.
const oscVertex = /* glsl */ `
#ifdef USE_INSTANCING
vSkI = instanceMatrix[3].xyz;
#else
vSkI = vec3(0.0);
#endif
`;
const oscColour = /* glsl */ `
{
  float px = length(fwidth(vSkP)), g = fwHash(floor(vSkI * 37.0) + 0.5), g2 = fwHash(floor(vSkI * 53.0) + 3.5);
  vec3 w = skCell(vSkP / SK_OSC);
  float f = fwFade(px / SK_OSC * 3.0), on = step(0.45, w.z), hole = on * (1.0 - smoothstep(0.1, 0.15, w.x)), lip = on * smoothstep(0.1, 0.16, w.x) * (1.0 - smoothstep(0.2, 0.34, w.x));
  vec3 c = diffuseColor.rgb * (0.82 + 0.36 * g) * mix(vec3(1.06, 0.97, 0.9), vec3(0.94, 1.02, 1.08), g2);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), 0.25 * g2);
  diffuseColor.rgb = c * (1.0 - 0.8 * f * hole) * (1.0 + 0.12 * f * lip);
  skH += SK_OSC * 0.25 * f * (lip - 0.6 * hole);
}
`;
const seaNormal = /* glsl */ `
normal = fwBump(normal, skH);
float skZ = 1.0 - abs(dot(normal, normalize(vViewPosition)));
diffuseColor.rgb = mix(diffuseColor.rgb, SK_TIPC * 1.1, skF * skZ * skZ);
`;
/** The cell pattern by form: 1 stony corallites, 2 soft polyps, 3 sponge pores, 4 shell growth lines (0 none). Pillar
 * coral, though stony, takes 2: its polyps stand out by day, a fuzz over the columns (T-979). */
const SEA_CELL: Record<string, number> = { 'coral-branch': 1, 'coral-brain': 1, 'coral-fan': 2, anemone: 2, sponge: 3, shells: 4 };

/** The skin material for a succulent's or a bamboo's `bark` part, its colour surface.bark, in the wind. */
export function createSkinMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings) {
  if (gpuHooks.skin) return gpuHooks.skin(recipe, shared, settings) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  const cane = recipe.kind === 'bamboo';
  const m = new THREE.MeshStandardMaterial({ color: recipe.surface.bark, roughness: 0.6, metalness: 0, envMapIntensity: 0.6 });
  // (a cactus's rib count, felt along the crests, corky foot height, spots, variegated margins, a frosted body
  // (tubercles with wool) and spine colour, from its recipe)
  const st = recipe.structure as unknown as Record<string, number | string>, f = (k: string, x: number) => `#define SK_${k} ${x.toFixed(3)}\n`;
  const col = (h: string) => `vec3(${new THREE.Color(h).toArray().map((x) => x.toFixed(3))})`, ribbed = st.form === 'column' || st.form === 'barrel', own = windUniforms(shared, settings);
  const sea = recipe.kind === 'aquatic', a = recipe.structure as unknown as Record<string, number | string>, cell = +a.polyp > 0 ? (a.variant === 'pillar' ? 2 : SEA_CELL[a.form] ?? 0) : 0;
  // (sea life, T-976: its own defines, colours and program text; the mottle's and lumps' frequency from its size; T-1003:
  // a tube sponge's colour even, its mottle a quarter of the others', where it read as dark camouflage blotches)
  const size = Math.max(0.04, Math.min(+a.height || 1, +a.spread || 1)), osc = sea && +a.lobes > 0;
  const defs = sea ? '#define SK_SEA\n' + `#define SK_CELL ${cell}\n` + f('CELLS', Math.max(0.0005, +a.polyp || 0.005)) + f('TIPS', +a.tips || 0) + f('MOTF', 2.5 / size) + f('MOT', a.variant === 'tube' ? 0.12 : 0.5) + f('LUMP', a.form === 'sponge' ? 0.6 + 0.6 * (+a.crinkle || 0) : 0.25) + f('LUMPF', 9 / size) + f('ROUGH', recipe.surface.barkRough ?? 0.6) + f('FUZZ', cell === 2 ? 0.7 : 0) + f('RIBS', a.variant === 'barnacle' ? 6 : 0) + (osc ? f('OSC', 0.024) : '') + `#define SK_TIPC ${col(recipe.surface.barkAccent)}\n#define SK_LEAFC ${col(recipe.surface.leaf)}\n#define SK_DEEP ${col(recipe.surface.barkDeep)}\n` : cane ? '#define SK_CANE\n' : f('RIB', ribbed ? +st.ribs || 0 : 0) + f('WOOL', +st.wool || 0) + f('CORK', ribbed ? +st.height * 0.12 : 0) + f('SPOT', +st.spots || 0) + f('EDGE', +st.edge || 0) + f('GLOSS', Math.max(0, 1 - 20 * (recipe.surface.barkRough ?? 0.6))) + f('FROST', +st.tubercles ? +st.wool || 0 : 0) + `#define SK_EDGEC ${col(recipe.surface.barkAccent)}\n` + `#define SK_SPINE ${col(recipe.surface.leaf)}\n` + `#define SK_WOOD ${col(recipe.surface.barkDeep)}\n`;
  const after = (s: string, inc: string, text: string) => s.replace(`#include <${inc}>`, `#include <${inc}>\n${text}`);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own);
    let v = spliceWind(sh.vertexShader);
    v = after(v, 'common', barkVertexPars + pars + (osc ? 'varying vec3 vSkI;' : ''));
    sh.vertexShader = after(after(v, 'common', 'attribute float tint;'), 'begin_vertex', barkVertex + vertex + (osc ? oscVertex : ''));
    let f = after(sh.fragmentShader, 'common', `${defs}varying float vOcc;\n${pars}${osc ? 'varying vec3 vSkI;' : ''}${gritPars}${sea ? seaPars : ''}`);
    f = after(f, 'color_fragment', sea ? seaColour + (osc ? oscColour : '') : colour);
    f = after(f, 'roughnessmap_fragment', 'roughnessFactor = skR;');
    f = after(f, 'normal_fragment_maps', sea ? seaNormal : normal);
    sh.fragmentShader = f.replace('#include <aomap_fragment>', occlusionFragment + '\n#include <aomap_fragment>');
    // (snow, glsl/snow.ts: on the upper faces of rosettes, pads and culms; only above 0)
    if (snow) sh.fragmentShader = addSnow(sh.fragmentShader, 'fwSnowLay(fwSnow(fwN.y, fwNoise(vSkP * 6.0) * 0.6 + fwNoise(vSkP * 21.0) * 0.4), diffuseColor.rgb, roughnessFactor, totalEmissiveRadiance);');
  };
  const snow = (recipe.snow ?? 0) > 0 ? '-snow' : '';
  Object.assign(own, snowUniforms(recipe.snow));
  m.customProgramCacheKey = () => `foliage-skin-m1${cane ? '-cane' : defs}${snow}`;
  m.userData.wind = own;
  return m;
}
