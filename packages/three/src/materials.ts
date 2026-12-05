// The plant's materials: three.js's MeshStandardMaterial extended with onBeforeCompile (so it keeps all of three's
// lighting, shadows and tone mapping), with the wind in the vertex shader and the leaf or bark shading in the
// fragment shader, plus the matching shadow-pass (depth) materials that bend in the same wind and, for leaves,
// cut out the same alpha. The leaf atlas is painted in code by atlas.ts and kept in a small cache, so remaking a
// plant with the same look does not paint it again; the bark needs no picture (its height is a function in the shader).
import { gpuHooks } from './gpu-hooks';
import * as THREE from 'three';
import { clusterLeafLength, grainTan, hasNeedleShoots, hasTufts, LEAF_ATLAS_GRID, LEAF_SINGLE_GRID, NEEDLE_CELL, type Recipe } from '@foliage/core';
import { alphaMips, cellColours as meanColours, leafAtlasOptions, needleMode, packClusters, paintLeafAtlas } from './atlas';
import { BARK_PACK, BARK_RELIEF, BARK_TYPES, barkCap, barkColours, barkJoin, barkType, drawnSkin, LICHEN_GREY, LICHEN_ORANGE, scanFit, twigDark, type BarkTextures } from './bark';
import { spliceWind, windUniforms, type WindSettings, type WindUniforms } from './wind';
import {
  barkFragmentPars, barkVertex, barkVertexPars, leafAlphaTest, leafAtlasPars, leafColour, leafFragmentPars, leafLight,
  leafMap, leafRoughness, leafSheen, leafThickness, leafVertex, leafVertexPars, occlusionFragment, leafOcclusionFragment,
} from './glsl/leaf';
import { barkCavity, barkFragmentPars as barkPars, barkLight, barkLights, barkMain, barkMatte, barkNormal, barkRoughness, barkVertex as barkBody, barkVertexPars as barkVPars } from './glsl/bark';
import { addOns, need } from './addons';
import { mossUniforms } from './glsl/moss';
import { bladeFragmentPars, bladeVertex, bladeVertexPars, grassColour, grassLight, grassVertex, petalColour, thinGrit } from './glsl/grass';
import { gritPars } from './glsl/grit';
import { addSnow, snowUniforms } from './glsl/snow';

/** A leaf's roughness and the cap on its highlight from foliage.gloss (0 matte .. 1 waxy): most leaves (0.45) near
 * matte with a soft sheen, only the waxiest (holly, laurel) as smooth as 0.35. The exporter writes the same roughness. */
export const leafGloss = (gloss = 0.45) => {
  // (above the default the curve eases: a waxy leaf's highlight is a clear, medium-sized sheet on its upper side, not
  // a pin-point glint, so roughness levels off near 0.45 and the cap rises instead; at or below 0.45 as before)
  const w = Math.max(0, gloss - 0.45) ** 2;
  return [0.95 - 0.65 * gloss ** 1.5 + 0.3 * w, 0.02 + 0.4 * gloss * gloss + 0.9 * w];
};

const after = (src: string, include: string, text: string) => src.replace(`#include <${include}>`, `#include <${include}>\n${text}`);
const before = (src: string, include: string, text: string) => src.replace(`#include <${include}>`, `${text}\n#include <${include}>`);

// A few textures kept by what they were painted from (the plant disposes its materials, and with them their
// textures' GPU memory; three uploads a disposed texture again the next time it is used, so keeping them is safe).
const cache = new Map<string, THREE.Texture[]>();
function cached(key: string, make: () => THREE.Texture[]) {
  let hit = cache.get(key);
  if (!hit) {
    hit = make();
    cache.set(key, hit);
    if (cache.size > 6) cache.delete(cache.keys().next().value!);
  }
  return hit;
}

/** An atlas's pixels as its two textures: colour (sRGB, alpha-preserving mips given) and normal + thickness. */
function atlasTextures(colour: Uint8Array, size: number, mips: unknown, cellColour: number[], leafHalf: number, normal: Uint8Array, nSize: number): [THREE.DataTexture, THREE.DataTexture] {
  const c = new THREE.DataTexture(colour, size, size, THREE.RGBAFormat);
  // (for the shader's far leaves: each cell's mean colour and the leaf's width)
  c.userData = { cellColour, leafHalf };
  c.mipmaps = mips as THREE.DataTexture['mipmaps'];
  c.generateMipmaps = false;
  c.colorSpace = THREE.SRGBColorSpace;
  const n = new THREE.DataTexture(normal, nSize, nSize, THREE.RGBAFormat);
  n.generateMipmaps = true;
  for (const t of [c, n]) {
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 8;
    t.needsUpdate = true;
  }
  return [c, n];
}

/** The leaf atlas as textures: colour (sRGB, alpha-preserving mips) and normal + thickness. */
export function leafTextures(recipe: Recipe, size = 1024): [THREE.DataTexture, THREE.DataTexture] {
  const opts = leafAtlasOptions(recipe, size);
  const key = JSON.stringify(['leaf', opts]);
  return cached(key, () => {
    const a = paintLeafAtlas(opts);
    return atlasTextures(a.colour, size, a.colourMips, a.cellColour, a.leafHalf, a.normal, size);
  }) as [THREE.DataTexture, THREE.DataTexture];
}

/** A scanned leaf pack (loadLeafPack): CC0 leaf scans laid out to the leaf atlas by scripts/leaf-pack.mjs, as
 * pixels, rows from v = 0 like the painted atlas: colour RGBA (coverage in A) and normal RGBA (thickness in A). */
export interface LeafPack { name: string; size: number; colour: Uint8Array; normalSize: number; normal: Uint8Array }

const packTex = new WeakMap<LeafPack, Map<string, [THREE.DataTexture, THREE.DataTexture]>>();
/** A leaf pack's textures, made once a pack (and recipe): its mips keep each cell's coverage, as the painted atlas's
 * do. Given a tree's or bush's recipe, its twig cells are laid out again from the pack's own leaves by the recipe's
 * cluster fields (atlas.ts packClusters). */
export function leafPackTextures(pack: LeafPack, recipe?: Recipe) {
  // (only for a twig of 15 leaves or fewer: a pack's own baked sprays are already the branched spray of more)
  const o = recipe && (recipe.kind === 'tree' || recipe.kind === 'bush') && needleMode(recipe.foliage?.leafShape ?? 0) < 0 && (recipe.foliage?.clusterSize ?? 7) <= 15 ? leafAtlasOptions(recipe, pack.size) : null;
  const key = o ? JSON.stringify([o.seed, o.clusterSize, o.divergence, o.leavesPerNode, o.petiole, o.shape, o.aspect, o.variation, o.blossom]) : '';
  const byKey = packTex.get(pack) ?? new Map();
  packTex.set(pack, byKey);
  let t = byKey.get(key);
  if (!t) {
    const p = o ? { ...pack, colour: pack.colour.slice(), normal: pack.normal.slice() } : pack;
    if (o) packClusters(p.colour, p.normal, p.size, p.normalSize, o);
    const G = LEAF_ATLAS_GRID, C = p.size / G;
    // (the single leaves' widest half-width, cell units, for the far leaves' solid shape)
    let half = 0;
    for (let cell = 0; cell < 4; cell++) for (let y = 0; y < C; y += 2) {
      const row = ((((cell >> 1) * C) + y) * p.size + (cell & 1) * C) * 4;
      for (let x = 0; x < C; x++) if (p.colour[row + x * 4 + 3] > 127) half = Math.max(half, Math.abs((x + 0.5) / C - 0.5));
    }
    t = atlasTextures(p.colour, p.size, alphaMips(p.colour, p.size, G), meanColours(p.colour, p.size, G), half * 0.85, p.normal, p.normalSize);
    byKey.set(key, t);
  }
  return t;
}

/** The colour light takes on through a leaf: the leaf colour, brighter and a touch warmer (linear), but kept green:
 * a strong shift to yellow turns small backlit leaves into pale specks. */
function transColour(leaf: string) {
  const c = new THREE.Color(leaf); // (linear)
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  return new THREE.Color().setHSL(Math.max(0.24, hsl.h - 0.008), Math.min(1, hsl.s * 1.05 + 0.04), Math.min(0.3, hsl.l * 1.3 + 0.03));
}

// Snow (recipe.snow, glsl/snow.ts): each material's cover test, from its world normal fwN and a noise it already has.
// (the key's suffix: a snowy program is its own; none without snow, so those keys are as they were)
const snowKey = (r: Recipe) => ((r.snow ?? 0) > 0 ? '-snow' : '');
// (T-934: above 0.6 the leaves' test is raised further, so a laden conifer's boughs are white along their tops)
// (leaves: the card's true facing, the side seen (its shading normal is bent out of the crown, so the flat face is
// found from the screen derivatives of its position), and the crown's facing; less deep inside the crown and a little
// of the painted leaf left showing; no light through snow)
const snowLeaf = /* glsl */ `
vec3 g = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
float k = smoothstep(0.6, 1.0, uSnow), s = (0.9 + 0.1 * k) * fwSnow(0.35 * k + 0.65 * (vec4(g, 0.0) * viewMatrix).y + 0.2 * fwN.y + 0.3 * vFwUp + 0.4 * vFwUp * abs(vFwUp) + 0.3 * fwOut() - 0.1, fwNoise(vFwPos * 3.0) * 0.6 + fwNoise(vFwPos * 11.0) * 0.4);
fwSnowLay(s, diffuseColor.rgb, roughnessFactor, totalEmissiveRadiance);
gLeafTrans *= 1.0 - s;
`;
// (blades and petals: a dusting on their flat, sky-facing faces (a blade's shading normal leans up whatever its face,
// so the face is found from the screen derivatives, as for leaves), more toward the tips)
const snowThin = /* glsl */ `
vec3 g = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
float s = 0.5 * fwSnow(0.75 * (vec4(g, 0.0) * viewMatrix).y + 0.3 * gLeafUv.y - 0.25, fwNoise(vFwPos * 9.0));
fwSnowLay(s, diffuseColor.rgb, roughnessFactor, totalEmissiveRadiance);
gLeafTrans *= 1.0 - s;
`;
// (bark: the furrows fill first (gBarkH, the relief's height here, 0 in a crack), and at high values a dusting on the
// windward side of the trunk; the snow is open to the room, so the cracks' cavity is lifted under it)
const snowBark = /* glsl */ `
float n = fwMn(vBarkRest.xyz * 6.0) * 0.6 + fwMn(vBarkRest.xyz * 21.0) * 0.4;
float s = max(fwSnow(fwN.y + 0.35 * uSnow * (0.5 - gBarkH), n), 0.8 * smoothstep(0.5, 1.0, uSnow) * smoothstep(0.55, 0.85, 0.6 * dot(fwN.xz, -uWindDir) + 0.6 * n));
gBarkCav = mix(gBarkCav, 1.0, s);
fwSnowLay(s, diffuseColor.rgb, roughnessFactor, totalEmissiveRadiance);
`;

/** Leaves: double-sided, alpha-tested on the painted atlas, translucent, in the wind. `textures` false: plain cards
 * (tests). */
export function createLeafMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings, textures = true, pack?: LeafPack | null) {
  if (gpuHooks.leaf) return gpuHooks.leaf(recipe, shared, settings, textures, pack) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  const [map, normalMap] = textures ? pack ? leafPackTextures(pack, recipe) : leafTextures(recipe) : [null, null];
  const fo: Partial<Recipe['foliage']> = recipe.foliage ?? {}, under = fo.underside && fo.underside !== '#000000' ? fo.underside : null;
  const m = new THREE.MeshStandardMaterial({
    // (foliage.gloss: matte 0 .. waxy 1; the room's reflection kept faint on all but waxy leaves, where it reads as wet)
    color: map ? (pack ? packTint(map, recipe.surface.leaf) : 0xffffff) : recipe.surface.leaf, map, normalMap, roughness: leafGloss(fo.gloss)[0], metalness: 0,
    side: THREE.DoubleSide, alphaTest: map ? 0.5 : 0, envMapIntensity: 0.45 + 0.5 * (fo.gloss ?? 0.45),
  });
  m.normalScale.set(1, 1);
  const own = {
    ...windUniforms(shared, settings),
    uVariation: { value: recipe.surface.leafVariation ?? 0.35 },
    uTransColour: { value: transColour(recipe.surface.leaf) },
    // (foliage.thickness: thin leaves let more light through; 0.25 as before)
    uTrans: { value: 1.25 - (fo.thickness ?? 0.25) },
    uGloss: { value: leafGloss(fo.gloss)[1] }, uFuzz: { value: fo.fuzz ?? 0 },
    // (new growth at the shoot tips: its colour and how much; the underside's colour, w 0 for the automatic paler one)
    uTip: { value: new THREE.Vector4(...new THREE.Color(fo.newGrowthColour ?? '#b4cc48').toArray(), recipe.kind === 'tree' || recipe.kind === 'bush' ? fo.newGrowth ?? 0 : 0) },
    uUnder: { value: new THREE.Vector4(...new THREE.Color(under ?? '#000000').toArray(), under ? 1 : 0) },
    uAutumn: { value: new THREE.Color(recipe.surface.autumn ?? '#c8641e') },
    uAtlasSize: { value: map ? map.image.width : 1024 },
    uLeafHalf: { value: (map?.userData.leafHalf as number | undefined) ?? 0.3 },
    uClusterLeaf: { value: clusterLeafLength(fo.leafShape ?? 0, fo.clusterSize ?? 7) },
    // (a leaf shorter than this on screen is drawn as a solid blob of its mean colour)
    uFarPx: { value: 9 },
    uCellColour: { value: cellColours(map) },
    // (core's NEEDLE_CELL on a recipe with near-field needle shoots: those needles are lit as strands)
    // (-2 on a crown of needle tufts, core's hasTufts: every cluster cell is lit so)
    // (a deciduous crown in winter (T-934): its few clinging dead leaves hang and take little snow, the limbs carry it)
    ...snowUniforms((recipe.snow ?? 0) * (!fo.evergreen && (recipe.season ?? 0) > 0.8 ? 0.12 : 1)),
    uStrandCell: { value: hasTufts({ leafShape: fo.leafShape ?? 0, tufts: fo.tufts }) ? -2 : hasNeedleShoots({ leafShape: fo.leafShape ?? 0, needleShoots: fo.needleShoots }) ? NEEDLE_CELL[0] + NEEDLE_CELL[1] * LEAF_ATLAS_GRID : -1 },
  };
  const snow = snowKey(recipe);
  // (ferns and palms: a darker rachis line, lighter tips, some fronds duller)
  const frond = recipe.kind === 'fern' || recipe.kind === 'palm';
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    let v = spliceWind(shader.vertexShader);
    v = after(v, 'common', leafVertexPars);
    v = after(v, 'begin_vertex', leafVertex);
    // (fallen leaves: lifted by the wind and the pointer, glsl/litter.ts)
    if (recipe.kind === 'litter') v = before(v, 'project_vertex', need('litterVertex', 'kind "litter"'));
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = after(f, 'common', `${frond ? '#define FW_FROND\n' : ''}#define FW_GRID ${LEAF_ATLAS_GRID}\n#define FW_SINGLE ${LEAF_SINGLE_GRID}\n#define FW_CELLS ${LEAF_ATLAS_GRID * LEAF_ATLAS_GRID}\n${gritPars}\n${leafFragmentPars}\n${leafAtlasPars}`);
    f = f.replace('#include <map_fragment>', leafMap);
    f = f.replace('#include <alphatest_fragment>', leafAlphaTest);
    f = after(f, 'lights_physical_pars_fragment', leafLight);
    f = after(f, 'color_fragment', leafColour);
    f = after(f, 'roughnessmap_fragment', leafRoughness);
    f = after(f, 'normal_fragment_maps', leafThickness);
    f = before(f, 'aomap_fragment', leafOcclusionFragment + leafSheen);
    // (snow, glsl/snow.ts: a card faces every way, so its own normal is half the test and the crown's (vFwUp, up on
    // the crown's top, down beneath) and how open the leaf is the other half: loads on the tops of boughs)
    if (snow) f = addSnow(f, snowLeaf);
    shader.fragmentShader = f;
  };
  m.customProgramCacheKey = () => (recipe.kind === 'litter' ? 'foliage-leaf-m3-litter' : frond ? 'foliage-leaf-m3-frond' : 'foliage-leaf-m3') + snow;
  m.userData.leafCard = true;
  m.userData.wind = own;
  return m;
}

/** A scanned pack's tint toward the recipe's leaf colour: the scan's mean (its single cells' mean colour, linear)
 * times this comes out near surface.leaf, its own light and shade, veins and blemishes kept,
 * each channel held to 0.3..2.5. The season and per-leaf tint then work on it in the shader as on painted leaves. */
function packTint(map: THREE.Texture, leaf: string) {
  const c = map.userData.cellColour as number[], want = new THREE.Color(leaf);
  const m = [0, 1, 2].map((k) => (c[k] + c[k + 3] + c[k + 12] + c[k + 15]) / 4 || 0.1);
  const f = (w: number, i: number) => Math.min(2.5, Math.max(0.3, w / m[i]));
  return new THREE.Color(f(want.r, 0), f(want.g, 1), f(want.b, 2));
}

/** The atlas cells' mean colours as vectors for the shader (a plain mid green without an atlas). */
function cellColours(map: THREE.Texture | null) {
  const c = (map?.userData.cellColour as number[] | undefined) ?? [];
  return Array.from({ length: LEAF_ATLAS_GRID * LEAF_ATLAS_GRID }, (_, i) => new THREE.Vector3(c[i * 3] ?? 0.08, c[i * 3 + 1] ?? 0.18, c[i * 3 + 2] ?? 0.04));
}

// (phones and touch tablets: no parallax march, the relief shaded by its normal alone)
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** T-885: false, a beech's skin is drawn wholly in code; true, the beech keeps the smooth scan's colour and relief as its
 * base, and the skin's lichen, grain, streaks and scars (FW_SKIN) are laid on it. A switch for the owner's choice. */
const SKIN_ON_SCAN = true;

/** How much of the bark's relief march to run (createPlant's and createScene's `barkRelief`, T-943). Absent or 'full':
 * as always. 'none': never marched, the relief shaded by its normal and the soft furrow shadow alone, as on phones.
 * `{ near, far }` (metres from the eye, default 3 and 8): the march's depth, and with it its step count, falls from full
 * at `near` to nothing at `far`, past which the march is skipped; one material does this for every instance. */
export type BarkRelief = 'full' | 'none' | { near?: number; far?: number };
/** Which bark the detailed plant wears (createPlant's and createScene's `barkQuality`, T-962): absent or 'detailed', the
 * bark shader above; 'baked', its surface baked once per bark recipe into a tiling picture and read by a cheap shader
 * (game-detailed-bark.ts, put in by the game entry; without that import, or on snow or a log, the detailed bark). */
export type BarkQuality = 'detailed' | 'baked';
// The fade, spliced in only when asked for, so without it every bark shader is as it was. Fading the march's depth
// rather than capping its steps keeps the steps as many as the relief is pixels deep (no slicing on the way down), and
// the parallax offset is faded in over the faded march's first few steps, as the full march fades in its own, so it
// goes away smoothly. The furrow shadow is not the march's: it is a short march of its own toward the light from
// wherever the surface was found (barkShadow), so it keeps the strength and the seven crisp taps the full march would
// have given it here (gBarkOn is left as the unfaded march's); only where the full relief would have gone soft anyway
// does it go soft. Its depth (gBarkSD) is the relief's own. So the bark keeps its colour and its light and shade where
// the march stops. (No new variable lives across the shader's long loop: a first version that kept one measured 2 to
// 4 ms slower at 4K inside the near distance, where it does the same work, T-943.)
const FADE_AT = 'gBarkOn = smoothstep(2.0, 4.0, steps);', OFS = '* gBarkD * gBarkOn;';
const barkFade = (f: string) => f
  .replace(FADE_AT, `${FADE_AT}\n{ float fd = 1.0 - smoothstep(uBarkFade.x, uBarkFade.y, length(vViewPosition)); gBarkD *= fd; steps *= fd; }`)
  .replace(OFS, '* gBarkD * gBarkOn * smoothstep(2.0, 4.0, steps);');

/** Bark: its height worked out per pixel in the trunk's own space, parallax-marched with crisp shadow in the
 * furrows, coloured by height and weathering (see glsl/bark.ts), darker inside the crown, in the wind. The shadow
 * pass needs nothing of its own: the trunk's form is all in the geometry. `textures` false: plain bark colour (tests).
 * `scan`: a scanned bark pack (see loadBarkPack), read in place of the procedural height and colour. `relief`: how much
 * of the relief march to run (BarkRelief). `quality`: BarkQuality. */
export function createBarkMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings, textures = true, scan?: BarkTextures<THREE.Texture> | null, relief?: BarkRelief | null, quality?: BarkQuality | null) {
  // (a rock's stone is its bark part: the solid material, in its stone pack when one is loaded)
  if (recipe.kind === 'rock') return need('solid', 'kind "rock"')(recipe, textures ? scan : null);
  if (gpuHooks.bark) return gpuHooks.bark(recipe, shared, settings, textures, scan, relief, quality) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  if (quality === 'baked' && textures && addOns.gameBark && !recipe.snow && recipe.kind !== 'log') return addOns.gameBark(recipe, shared, settings, scan, relief);
  const su = recipe.surface, rough = su.barkRough ?? 0.6;
  // (a pack is worn as the type it was made for: its tile size, depth and mean colour; a beech's skin is drawn in code
  // instead (drawnSkin), whatever pack is loaded)
  const skin = drawnSkin(recipe), packType = scan && textures && (!skin || SKIN_ON_SCAN) ? barkType(scan.color.userData?.barkType ?? su.barkPack ?? su.barkType) : null, pack = packType ? BARK_PACK[packType] : undefined;
  const type = pack ? packType! : barkType(su.barkType), scale = pack ? pack.metres * (su.barkScale || 0.4) / 0.4 : su.barkScale || 0.4;
  const m = new THREE.MeshStandardMaterial({ color: textures ? 0xffffff : su.bark, roughness: 0.92, metalness: 0 });
  const tones = barkColours(su.bark, su.barkDeep, su.barkAccent), fit = scanFit(type, su.bark, scan?.color.userData?.small && pack ? pack.mean512 : pack?.mean);
  const v3 = (c: number[]) => new THREE.Vector3(c[0], c[1], c[2]);
  // (the grain's lean: the trunk's twist, which its lobes follow, and the bark's own barkTwist on top)
  const twist = recipe.kind === 'tree' ? recipe.structure.twist ?? 0 : 0;
  const fade = textures && relief && typeof relief === 'object' ? [relief.near ?? 3, relief.far ?? 8] : null;
  const own = {
    ...windUniforms(shared, settings),
    uBarkScale: { value: scale },
    uBarkTan: { value: grainTan(twist) + 0.6 * (su.barkTwist ?? 0) },
    uBarkGrow: { value: pack?.grow ?? 0 }, uBarkSeed: { value: ((recipe.seed || 0) * 0.618034) % 1 },
    uBarkDepth: { value: pack ? pack.depth * Math.min(1, scale / pack.metres) * (0.6 + 0.4 * rough) : BARK_RELIEF[type].depth * (0.35 + 0.65 * rough) * scale },
    uBarkSteps: { value: coarse || relief === 'none' ? 0 : pack ? 32 : 20 },
    uBarkRough: { value: rough },
    uBarkJoin: { value: barkJoin(type, rough) },
    uBarkCap: { value: barkCap(type, su.bark) },
    uLichen: { value: su.lichen ?? 0 },
    ...mossUniforms(recipe),
    // (T-915: a lying birch log has no foot: the black base of a standing birch is by height above the ground, and a
    // log lies wholly within it)
    uBarkFoot: { value: recipe.kind === 'log' && type === 'papery' ? 0 : BARK_RELIEF[type].foot },
    uTwigDk: { value: recipe.kind === 'tree' ? twigDark(su.bark) : 0 },
    uBarkTop: { value: v3(tones.top) }, uBarkMid: { value: v3(tones.mid) }, uBarkDeep: { value: v3(tones.deep) }, uBarkAccent: { value: v3(tones.accent) },
    uLichenA: { value: v3(LICHEN_ORANGE) }, uLichenB: { value: v3(LICHEN_GREY) },
    uScanTint: { value: v3(fit.tint) }, uScanSat: { value: fit.sat },
    uScanColor: { value: scan?.color ?? null }, uScanNormal: { value: scan?.normal ?? null }, uScanData: { value: scan?.data ?? null },
    ...snowUniforms(recipe.snow),
    // (the relief's fade, T-943: from and to, metres from the eye; only when asked for)
    ...(fade ? { uBarkFade: { value: new THREE.Vector2(fade[0], Math.max(fade[1], fade[0] + 0.01)) } } : {}),
  };
  const snow = textures ? snowKey(recipe) : '';
  // (a log's birch and charred bark its own way, glsl/log-bark.ts in the add-on; its own program key)
  const lg = recipe.kind === 'log' && (type === 'papery' || type === 'charred') ? '-log' : '';
  const defs = `#define FW_BARK ${BARK_TYPES.indexOf(type)}\n${pack ? '#define FW_SCAN\n' : ''}${skin ? '#define FW_SKIN\n' : ''}`;
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    let v = spliceWind(shader.vertexShader);
    v = after(v, 'common', textures ? defs + barkVPars : barkVertexPars);
    v = after(v, 'begin_vertex', textures ? barkBody : barkVertex);
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    if (textures) {
      f = after(f, 'common', defs + barkPars);
      f = f.replace('#include <map_fragment>', barkMain);
      f = after(f, 'roughnessmap_fragment', barkRoughness);
      f = after(f, 'lights_physical_fragment', barkMatte);
      f = f.replace('#include <normal_fragment_maps>', barkNormal);
      f = after(f, 'lights_physical_pars_fragment', barkLight);
      f = after(f, 'lights_fragment_begin', barkLights);
      f = before(f, 'aomap_fragment', occlusionFragment + barkCavity);
      if (snow) f = addSnow(f, snowBark, 'uniform vec2 uWindDir;');
      if (lg) f = need('logBark', 'kind "log"')(f, type);
      if (fade) f = barkFade(after(f, 'common', 'uniform vec2 uBarkFade;'));
    } else {
      f = after(f, 'common', barkFragmentPars);
      f = before(f, 'aomap_fragment', occlusionFragment);
    }
    shader.fragmentShader = f;
  };
  // (one program per bark kind: each compiles its own height function only)
  m.customProgramCacheKey = () => (textures ? `foliage-bark-m4-${type}${pack ? '-scan' : ''}${skin ? '-skin' : ''}${lg}${snow}${fade ? '-fade' : ''}` : 'foliage-bark-plain-m1');
  m.userData.wind = own;
  return m;
}

/** Shared by blades and petals: no texture, the colour worked out in the shader from uv, tint and occlusion, lit as a
 * thin translucent leaf. `colour` is the fragment's colour code, `extra` any more direct light (the blade's sheen). */
function thinMaterial(base: string, own: Record<string, { value: unknown }>, colour: string, body: string | undefined, extra: string, key: string, roughness: number, recipe: Recipe) {
  const snow = snowKey(recipe);
  Object.assign(own, snowUniforms(recipe.snow));
  // (the room's reflection is kept faint: blades are seen edge-on, where it would wash them white)
  const m = new THREE.MeshStandardMaterial({ color: base, roughness, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.25 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    let v = spliceWind(shader.vertexShader, body);
    v = after(v, 'common', bladeVertexPars);
    // (before the wind's displacement, which follows begin_vertex too: the uv is the rest pose's)
    v = v.replace('#include <begin_vertex>', `#include <begin_vertex>\n${bladeVertex}`);
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = after(f, 'common', `${gritPars}\n${leafFragmentPars}\n${bladeFragmentPars}`);
    f = after(f, 'lights_physical_pars_fragment', leafLight + extra);
    f = after(f, 'color_fragment', colour);
    f = after(f, 'roughnessmap_fragment', leafRoughness);
    f = after(f, 'normal_fragment_maps', thinGrit);
    f = before(f, 'aomap_fragment', occlusionFragment + leafSheen);
    if (snow) f = addSnow(f, snowThin);
    shader.fragmentShader = f;
  };
  m.customProgramCacheKey = () => key + snow;
  m.userData.wind = own;
  return m;
}

/** Grass blades: a root-to-tip colour, per-blade hue and dryness, translucent, a sheen along the blade, and their own
 * wind (each blade bends from its root; the pointer's brush leans them away). */
const own0 = (c?: string) => (c && c !== '#000000' ? c : undefined);
export function createGrassMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings) {
  if (gpuHooks.grass) return gpuHooks.grass(recipe, shared, settings) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  const leaf = new THREE.Color(recipe.surface.leaf);
  const own = {
    ...windUniforms(shared, settings),
    uVariation: { value: recipe.surface.leafVariation ?? 0.35 },
    uTransColour: { value: transColour(recipe.surface.leaf) },
    uTrans: { value: 0.6 }, uGloss: { value: 0.12 }, uFuzz: { value: 0 }, uFibres: { value: 7 },
    uStraw: { value: new THREE.Color(recipe.surface.straw ?? '#b9a46a') },
    // (the seed heads' own colour, surface.headColour; #000000, the default, leaves them the straw's)
    uHead: { value: new THREE.Color(own0(recipe.surface.headColour) ?? recipe.surface.straw ?? '#b9a46a') }, uHeadOwn: { value: own0(recipe.surface.headColour) ? 1 : 0 },
    uSheen: { value: new THREE.Color(1, 1, 0.85).lerp(leaf, 0.6) },
    uCentre: { value: new THREE.Color() },
  };
  return thinMaterial(recipe.surface.leaf, own, grassColour, grassVertex, grassLight, 'foliage-grass-m1', 0.78, recipe);
}

/** Petals and flower centres: surface.petal blended to surface.centre by tint, a soft base-to-tip gradient, light
 * through them. */
export function createPetalMaterial(recipe: Recipe, shared: WindUniforms, settings: WindSettings) {
  if (gpuHooks.petal) return gpuHooks.petal(recipe, shared, settings) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  const own = {
    ...windUniforms(shared, settings),
    uVariation: { value: 0 },
    uTransColour: { value: new THREE.Color() },
    uTrans: { value: 0.4 }, uGloss: { value: 0.1 }, uFuzz: { value: 0.12 }, uFibres: { value: 38 },
    uStraw: { value: new THREE.Color() }, uHead: { value: new THREE.Color() }, uHeadOwn: { value: 0 },
    uSheen: { value: new THREE.Color() },
    uCentre: { value: new THREE.Color(recipe.surface.centre ?? '#e8b521') },
  };
  return thinMaterial(recipe.surface.petal ?? '#f4f1ea', own, petalColour, undefined, '', 'foliage-petal-m1', 0.8, recipe);
}

/** The shadow pass's material for a part: the same wind, so the shadow moves with the plant. three copies the
 * mesh material's map and alphaTest onto it, so leaf shadows are cut out like the leaves. `grass`: the blades' wind. */
export function createDepthMaterial(shared: WindUniforms, settings: WindSettings, grass = false) {
  if (gpuHooks.depth) return gpuHooks.depth(shared, settings, grass) as never; // (WebGPU: the TSL material, gpu-hooks.ts)
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const own = windUniforms(shared, settings);
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, own);
    shader.vertexShader = spliceWind(shader.vertexShader, grass ? grassVertex : undefined);
  };
  m.customProgramCacheKey = () => (grass ? 'foliage-depth-grass-m1' : 'foliage-depth-m1');
  return m;
}

/** Anything three can upload, or a texture already, as a bark pack's three textures: tiling, mipmapped, colour in
 * sRGB and the normal and data maps linear. `type` is the bark type the pack was made for. */
export function barkTextures(pack: BarkTextures, type?: string): BarkTextures<THREE.Texture> {
  const tex = (src: unknown, srgb: boolean) => {
    if (src instanceof THREE.Texture && src.userData.fwBark) return src;
    const t = src instanceof THREE.Texture ? src : new THREE.Texture(src as TexImageSource);
    t.userData.fwBark = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  const out = { color: tex(pack.color, true), normal: tex(pack.normal, false), data: tex(pack.data, false) };
  if (type) out.color.userData.barkType = type;
  return out;
}

const packs = new Map<string, Promise<unknown>>();
/** Loads files once a page (by url), each through `make`; a failed load is forgotten so it can be asked again. */
function once<T>(key: string, make: () => Promise<T>): Promise<T> {
  let hit = packs.get(key) as Promise<T> | undefined;
  if (!hit) { hit = make(); hit.catch(() => packs.delete(key)); packs.set(key, hit); }
  return hit;
}
const loadMaps = (base: string, files: string[]) => Promise.all(files.map((f) => new THREE.TextureLoader().loadAsync(base + f)));
/**
 * Loads a scanned bark pack for `type` from `baseUrl` (the folder holding assets/bark's type folders, as the page
 * serves it), for createPlant's `bark` option. The library itself never fetches anything: only a page that calls this
 * does. Resolves null for a type with no pack ('papery', 'none'). `small`: the 512-pixel colour (phones; the default
 * on coarse pointers). Each pack is loaded once per page.
 */
export function loadBarkPack(baseUrl: string, type: string, small = coarse): Promise<BarkTextures<THREE.Texture> | null> {
  const t = barkType(type);
  // (a stone pack's name: loaded from the rock/ folder beside bark/; the stone packs are in @foliage/three/extras)
  if (addOns.rockPacks?.[type]) return once(`${baseUrl}#rock/${type}${small}`, () => addOns.loadRockPack!(baseUrl, type, small));
  if (t !== type || !BARK_PACK[t]) return Promise.resolve(null);
  const base = `${baseUrl.replace(/\/$/, '')}/${t}/`;
  return once(base + small, () => loadMaps(base, [small ? 'color-512.jpg' : 'color.webp', 'normal.jpg', 'data.jpg']).then(([color, normal, data]) => { const b = barkTextures({ color, normal, data }, t); b.color.userData.small = small; return b; }));
}

/** Loads a scanned ground pack (assets/ground/<name>/: colour, normal, and height/roughness/occlusion maps, from
 * scripts/texture-pack.mjs) from `baseUrl`, for a scene's `ground.pack` (Scene.setGround or the `ground` option).
 * Only a page that calls this fetches anything. `small`: the 512-pixel colour (the default on coarse pointers). */
export function loadGroundPack(baseUrl: string, name: string, small = coarse): Promise<BarkTextures<THREE.Texture>> {
  const base = `${baseUrl.replace(/\/$/, '')}/${name}/`;
  return once(base + small, () => loadMaps(base, [small ? 'color-512.jpg' : 'color.webp', 'normal.jpg', 'data.jpg']).then(([color, normal, data]) => barkTextures({ color, normal, data })));
}

/**
 * Loads a scanned leaf pack (assets/leaf/<name>/, from scripts/leaf-pack.mjs) from `baseUrl`, for createPlant's
 * `leaf` option or Plant.setLeaf: the painted atlas is drawn until it arrives. Only a page that calls this fetches
 * anything. Resolves null for 'none'. `small`: the 512-pixel atlas (phones, the default on coarse pointers).
 */
export function loadLeafPack(baseUrl: string, name: string, small = coarse): Promise<LeafPack | null> {
  if (!name || name === 'none') return Promise.resolve(null);
  const base = `${baseUrl.replace(/\/$/, '')}/${name}/`, sfx = small ? '-512' : '';
  return once(base + '#leaf' + small, () => Promise.all([`color${sfx}.webp`, `data${sfx}.webp`, 'normal.webp'].map((f) => new THREE.ImageLoader().loadAsync(base + f).then(pixels)))
    .then(([[colour, size], [data], [nrm, normalSize]]) => {
      // (colour and coverage, normal and thickness, joined, rows turned to run from v = 0; thickness read where the
      // normal's texel falls in the data map)
      const c = new Uint8Array(size * size * 4), n = new Uint8Array(normalSize * normalSize * 4), k = size / normalSize;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const o = (y * size + x) * 4, i = ((size - 1 - y) * size + x) * 4;
        c[o] = colour[i]; c[o + 1] = colour[i + 1]; c[o + 2] = colour[i + 2]; c[o + 3] = data[i];
      }
      for (let y = 0; y < normalSize; y++) for (let x = 0; x < normalSize; x++) {
        const o = (y * normalSize + x) * 4, i = ((normalSize - 1 - y) * normalSize + x) * 4;
        n[o] = nrm[i]; n[o + 1] = nrm[i + 1]; n[o + 2] = nrm[i + 2]; n[o + 3] = data[((size - 1 - Math.floor(y * k)) * size + Math.floor(x * k)) * 4 + 1];
      }
      return { name, size, colour: c, normalSize, normal: n };
    }));
}

/** An opaque image's pixels (RGBA, top row first) and its width. */
function pixels(img: HTMLImageElement): [Uint8ClampedArray, number] {
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return [g.getImageData(0, 0, img.width, img.height).data, img.width];
}
