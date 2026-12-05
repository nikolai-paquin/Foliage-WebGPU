import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { defaults, grow, normalise, validate } from '@foliage/core';
import { BARK_PACK, barkAttribute, barkAttributes, linearRgb, packFactor, scanFit } from '../src/bark';
import { createPlant } from '../src/plant';
import { barkMain, barkFragmentPars } from '../src/glsl/bark';

describe('bark', () => {
  it('fits a scan to the recipe colour: its mean, after desaturation and the crack shading, lands on it', () => {
    const lum = (c: number[]) => 0.3 * c[0] + 0.55 * c[1] + 0.15 * c[2];
    for (const [type, colour] of [['smooth', '#9a9a92'], ['stringy', '#52281a'], ['plated', '#b8683c'], ['furrowed', '#625548']] as const) {
      const m = BARK_PACK[type]!.mean, { sat, tint } = scanFit(type, colour), want = linearRgb(colour, '#000000');
      const g = lum(m);
      m.forEach((c, i) => expect((g + (c - g) * sat) * tint[i] * 0.955).toBeCloseTo(want[i], 3));
      // (the GLB's factor on the neutral 512 picture: the recipe colour where it can reach it, never over 1)
      packFactor(type, colour).forEach((f, i) => expect(f).toBeCloseTo(Math.min(1, want[i] / BARK_PACK[type]!.mean512[i]), 2));
    }
    // (a near-grey recipe takes the brown scan nearly grey; a red one keeps the scan's colour)
    expect(scanFit('smooth', '#9a9a92').sat).toBeLessThan(0.3);
    expect(scanFit('stringy', '#52281a').sat).toBe(BARK_PACK.stringy!.sat);
  });
  it('finds each ring radius and stem base of a tree bark mesh', () => {
    const recipe = normalise({ ...defaults('tree'), id: 't', name: 'T', structure: { trunkRadius: 0.2 } });
    const bark = grow(recipe).parts.bark!;
    const attr = barkAttribute(bark.positions, bark.uvs);
    // (the first vertex is on the trunk's first ring: about the trunk radius, flared)
    expect(attr[0]).toBeGreaterThan(0.15);
    expect(attr[3]).toBeGreaterThan(0.1);
    expect(attr[3]).toBeLessThan(attr[0]);
    // (T-860: the second figure is the plant's thickest girth, one pattern size for every stem; it was the ring's sides)
    expect(attr[1]).toBeGreaterThanOrEqual(attr[3]);
    let tips = 0;
    for (let i = 0; i < attr.length; i += 4) { expect(Number.isFinite(attr[i])).toBe(true); expect(attr[i + 1]).toBe(attr[1]); if (attr[i] === 0) tips++; }
    expect(tips).toBeGreaterThan(0);
  });
  it('gives each limb collar its parent\'s bark coordinates and a share falling from the parent to the limb (T-860)', () => {
    const recipe = normalise({ ...defaults('tree'), id: 't', name: 'T', structure: { trunkRadius: 0.3 } });
    const bark = grow(recipe).parts.bark!;
    expect(bark.joint!.length).toBe(bark.uvs.length * 2);
    const { bark: attr, joint } = barkAttributes(bark.positions, bark.uvs, bark.joint);
    let collar = 0, full = 0, none = 0;
    for (let i = 0; i < joint.length; i += 4) {
      if (bark.joint![i + 3] === 0) { expect(joint[i + 3]).toBe(0); continue; }
      collar++;
      expect(joint[i + 3]).toBeGreaterThanOrEqual(0);
      expect(joint[i + 3]).toBeLessThanOrEqual(1);
      if (joint[i + 3] === 1) full++;
      if (joint[i + 3] === 0) none++;
      // (the parent's girth, and on the collar the ring radius is the limb's own girth: no flare octave)
      expect(joint[i + 2]).toBeGreaterThan(0);
      expect(attr[i]).toBe(attr[i + 3]);
    }
    expect(collar).toBeGreaterThan(0);
    expect(full).toBeGreaterThan(0);
    expect(none).toBeGreaterThan(0);
  });

  it('takes the surface and trunk-form fields; the shader works out the height, the shadow pass needs nothing of its own', () => {
    expect(validate({ ...defaults('tree'), surface: { ...defaults('tree').surface, barkType: 'plated', lichen: 0.3, barkTwist: 0.2 } })).toEqual([]);
    expect(validate({ ...defaults('tree'), surface: { barkType: 'scaly' } }).length).toBe(1);
    const recipe = { ...defaults('tree'), id: 't', name: 'T' };
    const plant = createPlant(grow(recipe), recipe);
    const mesh = plant.parts.bark!;
    expect(mesh.geometry.getAttribute('bark').itemSize).toBe(4);
    const main = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <map_fragment>' };
    (mesh.material as THREE.Material).onBeforeCompile(main as never, undefined as never);
    const depth = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
    mesh.customDepthMaterial!.onBeforeCompile(depth as never, undefined as never);
    expect(main.vertexShader).toContain('vBarkQ');
    expect(depth.vertexShader).not.toContain('bark');
    expect(main.fragmentShader).toContain('#define FW_BARK 0');
    expect(main.fragmentShader).toContain('float barkH(vec2 q, float lod)');
    expect((main.uniforms.uBarkTan as { value: number }).value).toBe(0);
    expect(validate({ ...defaults('tree'), structure: { ...defaults('tree').structure, twist: 0.5, flute: 0.4, gnarl: 0.3 } })).toEqual([]);
    plant.dispose();
  });
  it('leaves the outline whole (no fringe of discarded pixels, T-858a), and draws no outline round the patches (T-857)', () => {
    // (the second pass's outline notch left loose pixels and hairs at the outline: removed; the only discard left is
    // the roots' part below the ground)
    expect(barkMain.match(/discard/g)).toHaveLength(1);
    expect(barkMain).toMatch(/if \(vBarkRest\.y < 0\.0\) discard;/);
    // (the joint band: the bark's occlusion calms the relief and contrast where a limb meets its parent)
    expect(barkMain).toMatch(/float jb = [^;]*vOcc/);
    // (patchy bark: no lighter rim nor dark crack line painted round each flake)
    const patchy = barkFragmentPars.slice(barkFragmentPars.indexOf('FW_BARK == 5'), barkFragmentPars.indexOf('FW_BARK != 1'));
    expect(patchy).not.toMatch(/gLip \* 0\.6|0\.55 \* gUnder/);
  });
  it('gives smooth and patchy trunks a relief in the normal, birch a cracked foot (T-873)', () => {
    // (stringy still falls through to the furrowed kind)
    expect(barkFragmentPars).not.toMatch(/#elif FW_BARK == 4\n/);
    // (the smooth relief is shaded through the normal, by trunk space's screen gradients, on smooth and patchy bark)
    expect(barkFragmentPars).toMatch(/#if FW_BARK == 3 \|\| FW_BARK == 5\n[\s\S]*float smH\(vec2 p, float c, float w\)/);
    expect(barkMain).toMatch(/gBarkNormal = normalize\(gBarkNormal - vBarkUnit \/ se \*[^;]*gBarkGx[^;]*gBarkGy\)\);/);
    // (birch's foot: cracks of their own length and width from Worley cells round the stem, kept fewer with height)
    expect(barkMain).toMatch(/vec4 fv = fwV\(fp, fN, 1\.0\);/);
    expect(barkMain).toMatch(/step\(fv\.z, 1\.0 - 1\.15 \* ty\)/);
    // (a steep grain reshapes furrowed cells only, so other kinds are untouched)
    expect(barkMain).toMatch(/#if FW_BARK == 0\n  gCg = mix\(1\.0, inversesqrt\(1\.0 \+ uBarkTan \* uBarkTan\), smoothstep\(0\.8, 1\.1, abs\(uBarkTan\)\)\);/);
  });
});
