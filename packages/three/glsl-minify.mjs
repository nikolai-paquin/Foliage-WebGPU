import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
// A build step for the GLSL in packages/three/src: every template literal marked /* glsl */ loses its comments and
// the white space the GLSL compiler does not need (lines starting with # keep their own line), so the shipped
// bundles carry no shader comments. Only for builds; the source, the studio and the tests see the text as written.
const PUNCT = /\s*([{}()[\];,=+\-*/<>!?:&|^%])\s*/g;
export function minifyGlsl(text) {
  const out = [];
  let run = [];
  const flush = () => { if (run.length) out.push(run.join(' ').replace(PUNCT, '$1')); run = []; };
  for (let line of text.split('\n')) {
    line = line.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('#')) { flush(); out.push(line.replace(/\s+/g, ' ')); } else run.push(line.replace(/\s+/g, ' '));
  }
  flush();
  // (numbers: 4.0 as 4., 0.5 as .5)
  return '\n' + out.join('\n').replace(/(\d)\.0+(?![\d.eE])/g, '$1.').replace(/(?<![\w.])0\.(?=\d)/g, '.') + '\n';
}
// Short names for the shaders' own identifiers (locals, functions, varyings, globals), the same long name getting the
// same short one in every file, so a varying still meets itself across the vertex and fragment text. Never renamed:
// attributes (geometry binds them by name), any name three.js's own shader code uses, and any name that appears in
// this package's JavaScript strings or in a ${} splice (JavaScript may splice or look for it; plain JavaScript
// identifiers of the same spelling do not matter to the shader text).
// Uniforms are renamed too, everywhere in this package's code at once (GLSL and the JavaScript that binds them by
// name), unless a public type (an exported interface or type) names them or code outside this package does.
const SRC = fileURLToPath(new URL('./src/', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const THREE_SHADERS = join(ROOT, 'node_modules/three/src/renderers/shaders/');
const OUTSIDE = ['packages/core/src', 'packages/element/src', 'packages/export/src', 'packages/r3f/src', 'apps/studio/src', 'examples', 'scripts'];
const BLOCK = /\/\* glsl \*\/ `([^`]*)`/g, WORD = /[A-Za-z_]\w*/g;
const DECL = /\b(?:float|int|bool|void|vec[234]|mat[234])\s+([A-Za-z_]\w*)/g;
const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' || e.name === 'dist' ? [] : walk(join(d, e.name))) : [join(d, e.name)])) : []);
const words = (t, into) => { for (const w of t.match(WORD) ?? []) into.add(w); };
export function glslNames() {
  const keep = new Set(), declared = new Set(), uniforms = new Set(), publicNames = new Set(), outside = new Set();
  for (const f of walk(THREE_SHADERS)) words(readFileSync(f, 'utf8'), keep);
  for (const d of OUTSIDE) for (const f of walk(join(ROOT, d)).filter((f) => /\.(ts|tsx|mjs|js|html)$/.test(f))) words(readFileSync(f, 'utf8'), outside);
  for (const f of walk(SRC).filter((f) => f.endsWith('.ts'))) {
    const code = readFileSync(f, 'utf8'), rest = code.replace(BLOCK, ' ');
    for (const m of rest.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)) words(m[0], keep);
    for (const m of rest.matchAll(/export\s+(?:interface\s+\w+[^{]*|type\s+\w+\s*=\s*)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) words(m[1], publicNames);
    for (const [, body] of code.matchAll(BLOCK)) {
      for (const m of body.matchAll(/\$\{([^}]*)\}/g)) words(m[1], keep);
      for (const m of body.matchAll(/\battribute\s+\w+\s+(\w+)/g)) keep.add(m[1]);
      for (const m of body.matchAll(/\buniform\s+\w+\s+([^;]+);/g)) for (const n of m[1].split(',')) uniforms.add(n.trim().replace(/\[.*$/, ''));
      for (const m of body.matchAll(DECL)) declared.add(m[1]);
    }
  }
  const map = new Map(), uni = new Map();
  for (const n of uniforms) keep.add(n);
  let n = 0;
  const next = (p) => { let s; do s = p + (n++).toString(36); while (keep.has(s) || outside.has(s)); return s; };
  for (const name of [...declared].sort()) if (!keep.has(name) && !name.startsWith('gl_') && name.length > 3) map.set(name, next('Q'));
  for (const name of [...uniforms].sort()) if (/^u[A-Z]/.test(name) && !publicNames.has(name) && !outside.has(name)) uni.set(name, next('U'));
  return { map, uni };
}
/** The vite plugin. */
export function glslMinify() {
  let names = new Map(), uni = new Map(), UNI = /$^/;
  return {
    name: 'foliage-glsl-minify',
    apply: 'build',
    enforce: 'pre',
    buildStart() { ({ map: names, uni } = glslNames()); UNI = new RegExp(`\\b(?:${[...uni.keys()].join('|') || '$^'})\\b`, 'g'); },
    transform(code, id) {
      if (!/packages[\\/]three[\\/]src[\\/].*\.ts$/.test(id)) return null;
      const rename = (t) => t.replace(WORD, (w) => names.get(w) ?? w);
      const out = code.replace(BLOCK, (_, body) => '`' + rename(minifyGlsl(body)) + '`').replace(UNI, (w) => uni.get(w));
      return out === code ? null : { code: out, map: null };
    },
  };
}
