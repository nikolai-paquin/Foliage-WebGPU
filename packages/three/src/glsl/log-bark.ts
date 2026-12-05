// A log's own version of two bark kinds (T-934), spliced into the bark fragment shader only for a log, so every tree
// that shares the kind keeps exactly its present program text (and a log's program has its own cache key, '-log').
// Written for this project; no code copied. Ships in @foliage/three/extras (logs are an add-on kind).
//
//  - papery (birch logs): the tree's lenticel grid is set in the bark's own cell, so on a log's thin, finely scaled
//    bark its dashes come out long, thick and lined up into near rings. A log's are laid on a grid in metres instead:
//    short dashes, 1 to 4 cm round the stem and a millimetre or two across, each row jittered so they never line up,
//    and far fewer, as on a smooth birch's skin (lenticels: Esau, "Anatomy of Seed Plants", 2nd ed., 1977, ch. 15;
//    Betula's periderm sheds in thin horizontal sheets along its lenticel rows, ibid.). In place of the tree's many
//    small tears, a few large peels a metre or so apart: the outer sheet lifted and curled back, its curled edge pale
//    and proud, and under it a patch of the orange-tan inner bark, darkest in the shadow of the curl.
//  - charred (charred logs and stumps, the only users): no pale flecks on the char blocks, which read as glitter; the
//    ash is a soft grey in the cracks between the blocks only (ash collects in the recesses and is shed by the
//    exposed tops; Babrauskas, "Ignition Handbook", 2003, on alligator char).
// (no comments inside the GLSL: they would ship in the bundle)

/** The parts of glsl/bark.ts's text a log replaces: [from, up to (not included), new text]. */
const LOG: Record<string, [string, string, string][]> = {
  papery: [
    ['  vec2 g = q * vec2(6.0, 20.0)', '  vec4 s = fwV(', /* glsl */ `  float gx = max(1.0, floor(uBarkScale * 25.0 + 0.5));
  vec2 g = q * vec2(gx, uBarkScale * 60.0), i = floor(g);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(float(x), float(y)), hh = fwH2(c, gx * K);
    if (hh.x > 0.2 + 0.3 * smoothstep(0.3, 0.75, fwN(q * vec2(2.0, 3.0) + 7.0, 2.0 * K))) continue;
    vec2 d = g - c - vec2(0.5, 0.25 + 0.5 * fract(hh.y * 7.1));
    float a = d.x / (0.2 + 0.45 * hh.y), b = d.y / ((0.06 + 0.2 * hh.x) * max(0.25, 1.0 - a * a));
    float r = a * a + b * b + 0.4 * (fwN(g * vec2(3.0, 2.0), 3.0 * gx * K) - 0.5), dash = 1.0 - smoothstep(0.7, 1.0, r);
    gMark = max(gMark, dash);
    h += dash * (0.24 - 0.3 * (1.0 - smoothstep(0.0, 0.35, abs(b))));
  }
`],
    ['  vec2 pg = q * vec2(3.0, 7.0)', '  // (T-881: the black chevrons', /* glsl */ `  float px = max(1.0, floor(uBarkScale * 5.0 + 0.5));
  vec2 pg = q * vec2(px, uBarkScale * 3.0), pi = floor(pg), ph = fwH2(pi + vec2(0.0, 300.0), px * K);
  if (ph.x < 0.25) {
    vec2 d = (pg - pi - 0.5) / vec2(px, uBarkScale * 3.0) * uBarkScale;
    float w = 0.04 + 0.05 * ph.y, hg = 0.03 + 0.05 * fract(ph.y * 5.3);
    float ex = 1.0 - smoothstep(w - 0.008, w, abs(d.x) + 0.012 * fwN(q * vec2(20.0, 3.0), 20.0 * K));
    float y = d.y + 0.006 * fwN(q * vec2(30.0, 2.0), 30.0 * K);
    float lip = smoothstep(-0.002, 0.002, y) * (1.0 - smoothstep(0.008, 0.013, y));
    float gap = smoothstep(0.0, 0.008, y + hg + 0.02 * (fwN(q * vec2(14.0, 6.0), 14.0 * K) - 0.5)) * (1.0 - smoothstep(-0.002, 0.0, y));
    h += ex * 0.25 * lip;
    h = mix(h, 0.5, ex * gap);
    gLip = ex * lip; gUnder = ex * gap * smoothstep(-0.012, -0.003, y); gEdge = ex * gap;
  }
`],
    ['  c = mix(c, uBarkAccent * vec3(1.05, 0.8, 0.6), gEdge * 0.8);', '\n', '  c = mix(mix(c, uBarkAccent * vec3(1.0, 0.48, 0.2), gEdge), uBarkTop * 1.15, gLip * 0.8);'],
  ],
  charred: [['max(1.0 - smoothstep(0.1, 0.25, h), smoothstep(0.88, 0.92, fwN(q * vec2(40.0, 30.0), 40.0 * gK)))', ' * smoothstep(0.5, 0.7,', '0.9 * (1.0 - smoothstep(0.08, 0.35, h))']],
};

/** The bark fragment shader `f` of a log whose bark kind is `type`, with that kind's log parts put in (unchanged for any
 * other kind). Throws if a part is not found: glsl/bark.ts has changed under it (test/log-bark.test.ts checks). */
export function logBark(f: string, type: string) {
  for (const [from, to, text] of LOG[type] ?? []) {
    const a = f.indexOf(from), b = f.indexOf(to, a + from.length);
    if (a < 0 || b < 0) throw new Error(`logBark: ${type} part not found`);
    f = f.slice(0, a) + text + f.slice(b);
  }
  return f;
}

/** The bark kinds a log draws its own way. */
export const LOG_BARK = Object.keys(LOG);
