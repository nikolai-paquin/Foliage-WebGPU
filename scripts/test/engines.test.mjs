// Checks the engine material files in engines/ against what the exporter writes and the reference shader in
// docs/EXPORT.md. Names are parsed out of those sources, not written down twice.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const docs = read('docs/EXPORT.md');
const glb = read('packages/export/src/glb.ts');
const files = {
  godot: read('engines/godot/foliage_wind.gdshader'),
  unity: read('engines/unity/FoliageWind.shader'),
  unreal: read('engines/unreal/FoliageWind_CustomNode.hlsl'),
};
const readmes = [read('engines/README.md'), read('engines/unreal/README.md')];

// The reference vertex shader: the glsl block under "### Reference vertex shader".
const reference = docs.split('### Reference vertex shader')[1].match(/```glsl\n([\s\S]*?)```/)[1];
const referenceUniforms = [...reference.matchAll(/^uniform \w+\s+(\w+);/gm)].map((m) => m[1]);
// Its wind code: from smoothTri to the end of windOffset (the number literals, as numbers, sorted).
const literals = (text) => [...text.replace(/\/\/.*$/gm, '').matchAll(/(?<![\w.])\d+\.?\d*(?:e-?\d+)?(?![\w])/g)].map((m) => Number(m[0])).sort((a, b) => a - b);
const referenceCode = reference.slice(reference.indexOf('vec4 smoothTri'), reference.lastIndexOf('}') + 1);
const windBlock = (text) => text.split('FOLIAGE_WIND_BEGIN')[1].split('FOLIAGE_WIND_END')[0];

describe('the reference shader', () => {
  it('has the four uniforms and the literals the test looks for', () => {
    expect(referenceUniforms).toEqual(['uTime', 'uWind', 'uWindDir', 'uHeight']);
    expect(literals(referenceCode).length).toBeGreaterThan(25);
  });
});

describe('wind constants', () => {
  for (const [engine, text] of Object.entries(files)) {
    it(`${engine} has the reference shader's constants, and no others, in its wind code`, () => {
      expect(literals(windBlock(text))).toEqual(literals(referenceCode));
    });
  }
});

describe('names against the exporter', () => {
  it('every file names the reference uniforms (so the mapping is documented)', () => {
    for (const [engine, text] of Object.entries(files)) for (const u of referenceUniforms) expect(text, `${engine} ${u}`).toContain(u);
  });

  it('the wind layout the engines use exists in glb.ts and the docs', () => {
    expect(glb).toMatch(/wind\?: 'COLOR_0' \| '_WIND'/);
    expect(docs).toContain('`--wind-in-color`');
    expect(glb).toContain('COLOR_0');
    // the engine files read the wind from the vertex colour, so each says COLOR (or COLOR_0 / Vertex Color)
    expect(files.godot).toMatch(/\bCOLOR\b/);
    expect(files.unity).toMatch(/: COLOR;/);
    expect(files.unreal).toContain('Vertex Color');
  });

  it('every export flag the engine files mention is one the docs list', () => {
    const documented = new Set([...docs.matchAll(/--[a-z][a-z-]+/g)].map((m) => m[0]));
    for (const text of [...Object.values(files), ...readmes]) {
      for (const flag of text.matchAll(/(?<![\w-])--[a-z][a-z-]+/g)) expect(documented.has(flag[0]), flag[0]).toBe(true);
    }
  });

  it('the wind channels are described as the docs have them (r height, g branch, b phase, a flutter)', () => {
    for (const row of ['R = wind.x', 'G = wind.y', 'B = wind.z', 'A = wind.w']) expect(docs).toContain(row);
    for (const text of Object.values(files)) expect(text.replace(/\n\/\/ */g, " ")).toMatch(/r height, g branch bend, b branch phase, a leaf flutter/);
  });

  it('the alpha cut-off is the one glb.ts writes', () => {
    const cutoff = Number(glb.match(/alphaCutoff = ([\d.]+)/)[1]);
    expect(files.godot).toContain(`alpha_cutoff : hint_range(0.0, 1.0) = ${cutoff}`);
    expect(files.unity).toMatch(new RegExp(`_Cutoff \\("Alpha cutoff", Range\\(0, 1\\)\\) = ${cutoff}\\b`));
    expect(readmes[1]).toContain(String(cutoff));
  });
});

describe('the honesty statement', () => {
  it('is at the top of every engine file and in the READMEs', () => {
    const line = (engine) => `Written from the library's reference shader; not compiled or run in ${engine} by the authors. Report problems.`;
    // (T-921: the Godot file was compiled and drawn, so its first line says exactly where instead)
    expect(files.godot.split('\n')[0]).toMatch(/^\/\/ Tested: Godot 4\.7\.2 on macOS/);
    expect(files.unity.split('\n')[0]).toContain(line('Unity'));
    expect(files.unreal.split('\n')[0]).toContain(line('Unreal'));
    expect(readmes[1]).toContain(line('Unreal'));
    expect(readmes[0]).toContain("Written from the library's reference shader; not compiled or run in Unity or Unreal by the authors.");
    expect(readmes[0]).toContain('compiled and drawn in Godot 4.7.2');
  });
});
