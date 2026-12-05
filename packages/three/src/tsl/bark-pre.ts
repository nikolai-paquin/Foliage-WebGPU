// A small C-style preprocessor for the WGSL bark text (bark-wgsl.ts). WGSL has no #if; the GLSL bark (glsl/bark.ts)
// picks its bark kind, scan, skin and snow with #if / #ifdef / #define, and keeping those lines in the translation
// keeps it line-for-line comparable with the GLSL it came from. Handles #define NAME [value], #undef, #ifdef, #ifndef,
// #if, #elif, #else and #endif; conditions of numbers, macro names, defined(NAME), == != < > <= >= && || ! and
// parentheses. Object-like macros are substituted into the code lines (whole words only). Nothing else.

type Defs = Record<string, string>;

/** Evaluates one #if / #elif condition (undefined names count as 0, as in C). */
function evaluate(expr: string, defs: Defs): number {
  const text = expr.replace(/defined\s*\(\s*(\w+)\s*\)/g, (_, n: string) => (n in defs ? '1' : '0'));
  const tokens = text.match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|==|!=|<=|>=|&&|\|\||[()!<>]/g) ?? [];
  let i = 0;
  const value = (t: string): number => (/^\d/.test(t) ? parseFloat(t) : t in defs ? evaluate(defs[t] || '0', defs) : 0);
  const unary = (): number => {
    const t = tokens[i++];
    if (t === '!') return unary() ? 0 : 1;
    if (t === '(') { const v = or(); i++; return v; }
    return value(t);
  };
  const compare = (): number => {
    let v = unary();
    while (['==', '!=', '<', '>', '<=', '>='].includes(tokens[i])) {
      const op = tokens[i++], w = unary();
      v = Number(op === '==' ? v === w : op === '!=' ? v !== w : op === '<' ? v < w : op === '>' ? v > w : op === '<=' ? v <= w : v >= w);
    }
    return v;
  };
  const and = (): number => { let v = compare(); while (tokens[i] === '&&') { i++; const w = compare(); v = Number(!!v && !!w); } return v; };
  const or = (): number => { let v = and(); while (tokens[i] === '||') { i++; const w = and(); v = Number(!!v || !!w); } return v; };
  return or();
}

/** The text with its directives worked out for `defines` (copied: #define lines in the text add to the copy). */
export function preprocess(src: string, defines: Defs): string {
  const defs: Defs = { ...defines };
  // (each open #if: whether its lines are kept, whether one branch was already taken, whether its parent is kept)
  const stack: { on: boolean; taken: boolean; outer: boolean }[] = [];
  const on = () => stack.every((s) => s.on);
  const out: string[] = [];
  for (const line of src.split('\n')) {
    const m = /^\s*#\s*(\w+)\s*(.*)$/.exec(line);
    if (m) {
      const [, d, rest] = m;
      if (d === 'ifdef' || d === 'ifndef' || d === 'if') {
        const outer = on(), v = d === 'if' ? !!evaluate(rest, defs) : (rest.trim() in defs) === (d === 'ifdef');
        stack.push({ on: outer && v, taken: v, outer });
      } else if (d === 'elif') {
        const s = stack[stack.length - 1], v = !s.taken && !!evaluate(rest, defs);
        s.on = s.outer && v; s.taken ||= v;
      } else if (d === 'else') {
        const s = stack[stack.length - 1];
        s.on = s.outer && !s.taken; s.taken = true;
      } else if (d === 'endif') stack.pop();
      else if (on() && d === 'define') { const [, n, v] = /^(\w+)\s*(.*)$/.exec(rest.trim())!; defs[n] = v.trim(); }
      else if (on() && d === 'undef') delete defs[rest.trim()];
      continue;
    }
    if (!on()) continue;
    out.push(line);
  }
  // (macro names into the code, longest first so no name eats part of another; repeated so a macro may name another)
  const names = Object.keys(defs).sort((a, b) => b.length - a.length);
  let text = out.join('\n');
  if (names.length) {
    const re = new RegExp(`\\b(${names.join('|')})\\b`, 'g');
    for (let k = 0; k < 4; k++) {
      const next = text.replace(re, (n) => defs[n]);
      if (next === text) break;
      text = next;
    }
  }
  return text;
}
