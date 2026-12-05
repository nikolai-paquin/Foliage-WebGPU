// The bark tile for the GLB: a picture baked from the same height functions the bark shader works out per pixel
// (@foliage/three glsl/bark.ts), since a GLB viewer has no such shader. Export-only: nothing in the runtime imports
// it, so the runtime bundles leave it out. A JavaScript transcription of the shader's functions (same hash, same
// octaves, the fine ones always kept, no parallax): pcg2d (Jarzynski and Olano, "Hash Functions for GPU Rendering",
// JCGT 2020), value noise and Worley cells (Worley, "A Cellular Texture Basis Function", SIGGRAPH 1996).
//
// The tile spans one pattern cell round by two along; every noise repeats a whole number of times across it both
// ways (frequencies along are rounded to whole repeats per tile), so it wraps without a seam.
import { BARK_PACK, BARK_RELIEF, barkCap, barkColours, barkType, LICHEN_GREY, LICHEN_ORANGE, packFactor, type BarkType } from '../../three/src/bark';

/** A scanned bark pack's files for the GLB (assets/bark/<type>/: color-512.jpg, normal.jpg, orm-512.jpg), as bytes. */
export interface BarkPackFiles { type: string; color: Uint8Array; normal: Uint8Array; orm: Uint8Array }
/** A scanned leaf pack as the exporter embeds it: assets/leaf/<name>/glb-color.png (the 512 atlas, palette PNG with
 * alpha) and glb-normal.png (128 normal map), both laid out to the leaf atlas. */
export interface LeafPackFiles { name: string; color: Uint8Array; normal: Uint8Array }
/** A pack's tile length in metres for a recipe's barkScale, and its glTF base colour factor: the recipe's colour over
 * the (neutral, bright) 512 picture's mean, so the GLB's bark lands on the recipe's colour (see packFactor). */
export function packTile(type: string, barkScale: number, colour: string) {
  const t = barkType(type), metres = (BARK_PACK[t]?.metres ?? 1) * barkScale / 0.4;
  return { metres, factor: packFactor(t, colour) };
}

export interface BarkOptions {
  /** Texels across (round the branch); the tile is twice as long. Default 128. */
  size?: number;
  seed: number;
  /** The bark's main colour (#rrggbb), and optionally its furrows' and its accent. */
  colour: string;
  deep?: string;
  accent?: string;
  /** 0..1, how deep and wide the furrows are. */
  rough: number;
  type?: BarkType | string;
  /** 0..1 lichen on the ridge tops. */
  lichen?: number;
  /** Beech's drawn skin (smooth bark on a sinewed bole, @foliage/three's drawnSkin): the pattern cell in metres (the
   * recipe's barkScale); 0 or absent for the plain kinds. */
  skin?: number;
  /** A log's bark (T-936): the pattern cell in metres (the recipe's barkScale), for the kinds a log draws its own way
   * (@foliage/three glsl/log-bark.ts: papery's short staggered lenticels); absent for a tree. */
  log?: number;
  /** T-960: pattern cells round the tile (papery bark only; default 1). The GLB lays the tile twice round every stem,
   * where the studio lays a whole number of cells round each stem by its girth (2π r / barkScale), so on a thick birch
   * trunk one cell a tile stretched each lenticel and scar three or four times too wide round; the exporter asks for
   * half the trunk's cells. */
  round?: number;
}
export interface BarkPicture { width: number; height: number; colour: Uint8Array; normal: Uint8Array }

type V2 = [number, number];
const M = 1664525, A = 1013904223;
/** pcg2d of a lattice point, as the shader's fwU. */
function pcg(x: number, y: number): number {
  let a = (Math.imul(x, M) + A) >>> 0, b = (Math.imul(y, M) + A) >>> 0;
  a = (a + Math.imul(b, M)) >>> 0; b = (b + Math.imul(a, M)) >>> 0; a = (a ^ (a >>> 16)) >>> 0; b = (b ^ (b >>> 16)) >>> 0;
  a = (a + Math.imul(b, M)) >>> 0; b = (b + Math.imul(a, M)) >>> 0; a = (a ^ (a >>> 16)) >>> 0; b = (b ^ (b >>> 16)) >>> 0;
  return (a ^ b) >>> 0;
}
const fract = (v: number) => v - Math.floor(v);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sst = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** The noise of one tile: every lattice wraps px round and py along (py = 0: along as given). */
function noise(seed: number) {
  const so = (seed % 997) * 13;
  const cell = (cx: number, cy: number, px: number, py: number) => pcg(((cx % px) + px) % px + 8192, (py ? ((cy % py) + py) % py : cy) + 8192 + so);
  const H = (cx: number, cy: number, px: number, py: number) => cell(cx, cy, px, py) / 4294967296;
  const H2 = (cx: number, cy: number, px: number, py: number): V2 => { const h = cell(cx, cy, px, py); return [(h & 65535) / 65536, (h >>> 16) / 65536]; };
  const N = (x: number, y: number, px: number, py: number) => {
    const i = Math.floor(x), j = Math.floor(y); let fx = x - i, fy = y - j; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    return mix(mix(H(i, j, px, py), H(i + 1, j, px, py), fx), mix(H(i, j + 1, px, py), H(i + 1, j + 1, px, py), fx), fy);
  };
  let near: V2 = [0, 0];
  const Vr = (x: number, y: number, px: number, py: number, jit: number) => {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j;
    let d1 = 99, d2 = 99, id = 0, a: V2 = [9, 9], b: V2 = [9, 9];
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const h = H2(i + ox, j + oy, px, py), r: V2 = [ox + 0.5 + jit * (h[0] - 0.5) - f, oy + 0.5 + jit * (h[1] - 0.5) - g], d = r[0] * r[0] + r[1] * r[1];
      if (d < d1) { d2 = d1; b = a; d1 = d; a = r; id = h[0]; } else if (d < d2) { d2 = d; b = r; }
    }
    near = a;
    const nx = b[0] - a[0], ny = b[1] - a[1], l = Math.hypot(nx, ny) || 1;
    return [((a[0] + b[0]) / 2 * nx + (a[1] + b[1]) / 2 * ny) / l, Math.sqrt(d1), id, Math.abs(ny / l)];
  };
  return { H2, N, Vr, near: () => near };
}

/** Height (0..1) and colour (linear) at q (cells) for a kind: the shader's barkH and barkTone. */
function barkAt(type: BarkType, qx: number, qy: number, nz: ReturnType<typeof noise>, rough: number, t: ReturnType<typeof barkColours>, skin = 0, lichen = 0, log = 0, RX = 1): [number, number[]] {
  // (lattice frequencies: fx round, fy along per cell; along, rounded to whole repeats over the tile's two cells;
  // round, RX cells across the tile (qx 0..RX), so every lattice repeats fx × RX times across it)
  const P = (fy: number) => Math.max(1, Math.round(2 * fy));
  const n = (fx: number, fy: number, ox = 0, oy = 0) => nz.N(qx * fx + ox, qy * P(fy) / 2 + oy, fx * RX, P(fy));
  const lerp3 = (a: number[], b: number[], k: number) => a.map((v, i) => v + (b[i] - v) * k);
  const scale3 = (a: number[], k: number) => a.map((v) => v * k);
  // (charred and weathered, T-921: the furrowed cells with the shader's own constants for them (glsl/bark.ts, FW_BARK 6
  // and 7: FW_FX cells round, FW_FY along, FW_CC the share of segments not cross-cracked, FW_SB the block step, FW_DS the
  // fine furrows' depth, FW_WF the furrow width): charred's near-square blocks cracked at every segment, weathered's
  // long narrow ridges without cross-cracks; and charred's own tone below)
  if (type === 'furrowed' || type === 'charred' || type === 'weathered') {
    const [FX, FY, CC, SB, DS, WF] = type === 'charred' ? [9, 3, 0, 0.12, 0.7, 0.15] : type === 'weathered' ? [16, 0.6, 1, 0, 0, 0.4] : [14, 1.6, 0.3, 0.12, 0.7, 0.15];
    const w0 = n(4, 0.8) - 0.5 + 0.5 * (n(12, 2.4) - 0.5), w1 = n(4, 0.8, 0, 41) - 0.5 + 0.5 * (n(12, 2.4, 13, 13) - 0.5);
    const py = P(FY), px = qx * FX + 3 * w0, pyv = qy * py / 2 + 0.6 * w1;
    const r = nz.Vr(px, pyv, FX, py, 0.9), wf = WF + 0.1 * rough, x = clamp01(r[0] / wf);
    let h = 1 - (1 - x) ** 3;
    const r2 = nz.Vr(px * 2, pyv * 1.5 + 17, 2 * FX, Math.round(py * 1.5), 0.85);
    h = Math.min(h, 1 - DS * sst(0.45, 0.62, n(5, 0.7, 9, 9)) * (1 - sst(0, wf * 1.1, r2[0])));
    const fc = 3 + Math.floor(4 * fract(r[2] * 13.7)), bandY = qy * fc + r[2] * 7 + 0.5 * w0 + 0.12 * n(30, 4);
    // (charred, T-936: the segment's number taken round the tile's 2 fc segments, so each block's step is the same at
    // both ends of the tile and its repeat along a log has no seam; the other kinds' tiles as they were)
    const sg = Math.floor(bandY), seg = type === 'charred' ? ((sg % (2 * fc)) + 2 * fc) % (2 * fc) : sg;
    const band = Math.abs(fract(bandY) - 0.5) * 2, crown = sst(0.5, 1, h), blk = fract(seg * 0.37 + r[2] * 3.1);
    h -= crown * (0.6 * (1 - sst(0.04, 0.12, 1 - band)) * (fract(seg * 0.618 + r[2]) >= CC ? 1 : 0) + SB * (blk - 0.5));
    const k = n(40, 12);
    h -= (0.16 * crown + 0.05) * (SB / 0.12) * (1 - Math.abs(2 * k - 1));
    h += 0.09 * (n(64, 8) - 0.5) + 0.05 * (n(140, 110) - 0.5);
    h = 0.04 + 0.96 * h;
    if (type === 'charred') {
      // (the shader's charred tone as a log draws it (glsl/log-bark.ts, T-934; charred is a log's kind only): char black
      // with the block tops lifted and soft grey ash in the cracks only, no pale flecks. The studio's patches where the
      // char has flaked off and the wood shows are left out of the tile (T-936): the tile repeats every two cells
      // along, so a patch in it came out as a row of orange spots at even spacing down an exported log)
      const c = scale3(lerp3(t.deep, t.mid, sst(0.3, 0.85, h)), 0.8 + 0.4 * fract(r[2] * 7.31));
      return [h, lerp3(c, [0.2, 0.19, 0.18], 0.9 * (1 - sst(0.08, 0.35, h)) * sst(0.5, 0.7, n(6, 2, 5, 5)))];
    }
    let c = lerp3(scale3(t.deep, 0.6), t.mid, sst(0.2, 0.68, h));
    c = lerp3(c, t.top, sst(0.66, 0.98, h));
    c = scale3(c, 0.78 + 0.44 * fract(r[2] * 7.31) * (0.6 + 0.4 * blk));
    return [h, lerp3(c, scale3(t.accent, 0.7 + 0.5 * blk), sst(0.6, 0.9, fract(r[2] * 3.7 + blk * 0.4)) * 0.55 * sst(0.55, 0.9, h))];
  }
  if (type === 'plated') {
    const w0 = n(6, 2) - 0.5, w1 = n(6, 2, 0, 23) - 0.5;
    let h = 0.03 + 0.06 * n(16, 6), win = -1, id = 0, mark = 1, lip = 0, edge = 0, up1 = 9, up2 = 9;
    const F: V2[] = [[2, 0.8], [3, 1.2], [5, 2]];
    F.forEach(([fx, fy], L) => {
      const py = P(fy), x = qx * fx + w0 * 1.3 * (1 - 0.2 * L), y = qy * py / 2 + 37 * L + w1 * 0.7 * (1 - 0.2 * L);
      const v = nz.Vr(x, y, fx, py, 0.9), e = v[0] + 0.16 * (nz.N(x * 5, y * 5, fx * 5, py * 5) - 0.5);
      const tt = e - (L === 0 ? 0.06 + 0.08 * rough : 0.03), on = L === 0 || (v[2] < (L === 1 ? 0.72 : 0.5) && win >= 0);
      if (on && tt > 0) {
        const st = tt * 6, ph = 0.3 + 0.24 * L + 0.04 * v[2] + 0.06 * Math.min(Math.floor(st), 1);
        if (ph > h) { h = ph; win = L; id = v[2] + L; mark = 0; edge = sst(0.75, 1, fract(st)) * (st <= 1 ? 1 : 0); lip = (1 - sst(0, 0.3, fract(st))) * (st <= 1 ? 1 : 0); }
      }
      if (on && tt <= 0) { if (L === 1) up1 = -tt; if (L === 2) up2 = -tt; }
    });
    const under = 1 - sst(0, 0.07, win < 0.5 ? Math.min(up1, up2) : win < 1.5 ? up2 : 9);
    h += 0.03 * (n(40, 16) - 0.5) * (1 - mark) + 0.025 * (n(110, 90) - 0.5);
    const r = fract(id * 5.17), layer = Math.floor(id);
    let c = lerp3(scale3(t.deep, 0.5), t.deep.map((d, i) => d * 1.6 + t.mid[i] * 0.3), sst(0.05, 0.4, h));
    c = lerp3(c, t.mid, sst(0.4, 0.6, h));
    c = lerp3(c, t.top, sst(0.6, 0.95, h) * (0.4 + 0.6 * r));
    c = lerp3(c, scale3(t.accent, 0.6 + 0.5 * r), (1 - mark) * sst(0.7, 0.95, fract(id * 2.3) + 0.1 * (2 - layer)) * 0.7);
    c = scale3(c, 0.8 + 0.3 * r);
    c = lerp3(c, t.top.map((v) => Math.min(1, v * 1.25)), lip * 0.3 * (1 - mark));
    return [h, scale3(c, (1 - 0.6 * under) * (1 - 0.3 * edge))];
  }
  if (type === 'papery') {
    let h = 0.8 + 0.05 * (n(3, 0.5) - 0.5), mark = 0;
    const id = n(2, 0.7, 5, 5);
    // (a birch log's lenticels, as glsl/log-bark.ts draws them (T-934): short dashes on a grid in metres, a few
    // centimetres round and a millimetre or two across, each at its own place along its row so they never line up,
    // and few of them. Its large peels, a metre or so apart, are left out of the tile: in a tile two cells long they
    // would repeat at even spacing down the log. The scars below are the tree's, as the log keeps them)
    if (log > 0) {
      const cx = Math.max(1, Math.round(log * 25)), cy = P(log * 60), gx = qx * cx, gy = qy * cy / 2, i = Math.floor(gx), j = Math.floor(gy);
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
        const hh = nz.H2(i + x, j + y, cx, cy);
        if (hh[0] > 0.2 + 0.3 * sst(0.3, 0.75, n(2, 3, 7, 7))) continue;
        const dx = gx - (i + x) - 0.5, dy = gy - (j + y) - (0.25 + 0.5 * fract(hh[1] * 7.1)), a = dx / (0.2 + 0.45 * hh[1]);
        const b = dy / ((0.06 + 0.2 * hh[0]) * Math.max(0.25, 1 - a * a)), r = a * a + b * b + 0.4 * (nz.N(gx * 3, gy * 2, 3 * cx, 2 * cy) - 0.5);
        const dash = 1 - sst(0.7, 1, r);
        mark = Math.max(mark, dash);
        h += dash * (0.24 - 0.3 * (1 - sst(0, 0.35, Math.abs(b))));
      }
    }
    // (T-960: the tree's lenticels, scars and tears as glsl/bark.ts's papery barkH and barkTone draw them now (T-881):
    // more and taller dashes, raised with a slit along the middle; larger scars; thin level tears with a curled lip
    // and the inner bark under it; the marks near black in their fissures. The chevrons beside branch stubs are left
    // out (they hang off the stem's joints, which a repeating tile does not know), as is the young wood's red-brown
    // (a tile is for the whole plant). The frequencies are the shader's, rounded to whole repeats over the tile)
    let under = 0, edge = 0;
    const gx = qx * 6, gy = qy * 20, i = Math.floor(gx), j = Math.floor(gy);
    for (let y = -1; y <= 1 && !log; y++) for (let x = -1; x <= 1; x++) {
      const hh = nz.H2(i + x, j + y, 6 * RX, 40);
      if (hh[0] > 0.05 + 0.6 * sst(0.3, 0.75, n(2, 3, 7, 7))) continue;
      const dx = gx - (i + x) - 0.5, dy = gy - (j + y) - 0.5, a = dx / (0.2 + 0.75 * hh[1]);
      const b = dy / ((0.13 + 0.9 * hh[0] * hh[0]) * Math.max(0.25, 1 - a * a)), r = a * a + b * b + 0.5 * (nz.N(gx * 3, gy * 2, 18 * RX, 80) - 0.5);
      const dash = 1 - sst(0.7, 1, r);
      mark = Math.max(mark, dash);
      h += dash * (0.24 - 0.3 * (1 - sst(0, 0.35, Math.abs(b))));
    }
    const s = nz.Vr(qx * 2, qy * 1 + 61, 2 * RX, 2, 0.7);
    if (s[2] < 0.62) {
      const nr = nz.near(), dx = -nr[0] / 2, dy = -nr[1];
      let rr = s[2] < 0.4 ? Math.abs(dy + 0.5 * Math.abs(dx)) / (0.07 + 0.06 * s[2]) + Math.abs(dx) / 0.34 : Math.abs(dx) / 0.2 + Math.abs(dy) / 0.13;
      rr += 0.9 * (n(16, 20) - 0.5) + 0.3 * (n(50, 50) - 0.5);
      const scar = 1 - sst(0.8, 1, rr);
      if (scar > 0) { const cr = nz.Vr(qx * 24, qy * 10, 24 * RX, 20, 0.9); h = mix(h, 0.2 + 0.55 * sst(0, 0.18, cr[0]) + 0.15 * n(60, 40), scar); mark = Math.max(mark, scar); }
    }
    if (!log) {
      // (a horizontal tear: the skin above curled into a lip, under it a gap where the pink-tan inner bark shows)
      const pgx = qx * 3, pgy = qy * 7, pi = Math.floor(pgx), pj = Math.floor(pgy), ph = nz.H2(pi, pj + 300, 3 * RX, 14);
      if (ph[0] < 0.55) {
        const ex = 1 - sst(0.1 + 0.18 * ph[1], 0.12 + 0.18 * ph[1], Math.abs((pgx - pi - 0.5) / 3) + 0.015 * n(40, 3));
        const yy = (pgy - pj - 0.5) / 7 + 0.006 * n(30, 2);
        const lp = sst(-0.002, 0.003, yy) * (1 - sst(0.004, 0.01, yy)), gap = sst(-0.03, -0.022, yy) * (1 - sst(-0.004, -0.001, yy));
        h += ex * 0.25 * lp;
        h = mix(h, 0.4, ex * gap);
        under = ex * gap * sst(-0.02, -0.004, yy); edge = ex * gap;
      }
    }
    h += 0.02 * (n(80, 60) - 0.5) * (1 + 2 * mark);
    let c = lerp3(t.top, t.accent, sst(0.35, 0.7, id));
    const g = (c[0] + c[1] + c[2]) / 3 * 0.7, wm = n(3, 1, 9, 9), fine = 0.88 + 0.12 * n(10, 3);
    c = lerp3(c, [g, g, g], sst(0.45, 0.8, n(7, 2, 31, 31)) * 0.65);
    c = [c[0] * fine, c[1] * (0.98 + 0.02 * wm) * fine, c[2] * (0.93 + 0.07 * wm) * fine];
    c = lerp3(c, [t.accent[0] * 1.05, t.accent[1] * 0.8, t.accent[2] * 0.6], edge * 0.8);
    // (scars and dashes: near black in the fissures, a dark grey-brown on the ridges between them)
    const ridge = t.deep.map((d, k) => d + [0.04, 0.036, 0.03][k] * (0.5 + n(30, 20)) * mark);
    c = lerp3(c, lerp3(scale3(t.deep, 0.35), ridge, sst(0.25, 0.5, h)), mark);
    return [h, scale3(c, 1 - 0.55 * under)];
  }
  if (type === 'patchy') {
    // (the shader's patchy kind, T-873, with its levels spread as T-879 spread them: old proud plates (large, grey, checked), a middle layer of patches each at its
    // own age, and fresh holes, lowest and pale; a smooth gum (rough under 0.2) mostly one skin with long ribbons)
    const rb = 1 - sst(0.1, 0.2, rough);
    const w0 = n(3, 1.2) - 0.5 + 0.4 * (n(9, 4, 5, 5) - 0.5), w1 = n(3, 1.2, 17, 17) - 0.5 + 0.4 * (n(9, 4, 29, 29) - 0.5);
    const ra = 0.06 * (n(26, 14) - 0.5), wa = 0.03, lvl = (id: number) => { const u = fract(id * 4.73); return u < 0.42 ? 0.9 : u < 0.66 ? 0.85 : u < 0.87 ? 0.5 : 0.64; };
    const pa = P(mix(2.2, 0.7, rb)), a = nz.Vr(qx * 5 + 1.3 * w0, qy * pa / 2 + 1.3 * w1, 5, pa, 1), ea = a[0] + ra;
    const big = mix(0.35, 0.8, rb), pg = P(0.8), gq = nz.Vr(qx * 2 + 0.9 * w0, qy * pg / 2 + 13 + 0.9 * w1, 2, pg, 1), eg = gq[0] + ra;
    const pb = P(5), bq = nz.Vr(qx * 9 + 1.8 * w0, qy * pb / 2 + 31 + 1.8 * w1, 9, pb, 1), eb = bq[0] + 1.4 * ra;
    const tg = gq[2] < big ? sst(0, wa, eg) : 0, tb = bq[2] < 0.25 * (1 - rb) ? sst(0, wa, eb) : 0;
    const old = Math.max(tg, sst(0.82, 0.88, lvl(a[2]))) * (1 - tb);
    let h = mix(mix(0.85, lvl(a[2]), sst(0, wa, ea)), 1, tg);
    h = mix(h, 0.4, tb) + 0.02 * (n(30, 14) - 0.5) - 0.09 * old * (1 - sst(0, 0.07, Math.abs(n(45, 3, 9, 9) - 0.5))) + 0.05 * old * (n(90, 50) - 0.5);
    const tt = fract(a[2] * 4.73), g = 0.3 * t.mid[0] + 0.55 * t.mid[1] + 0.15 * t.mid[2], gg = [0.92, 1, 0.88], sal = [1.04, 0.84, 0.74];
    let c = tt < 0.42 ? t.mid : tt < 0.66 ? gg.map((k, i) => mix(t.mid[i], g * k, 0.6) * 1.1) : tt < 0.87 ? t.accent : t.accent.map((v, i) => v * sal[i]);
    c = c.map((v, i) => mix(mix(mix(v, 0.5 * (t.mid[i] + t.accent[i]), 0.3), mix(t.mid[i], g, 0.35), tg), t.accent[i] * 1.06, tb));
    return [h, scale3(c, (0.78 + 0.34 * n(14, 6, 3, 3)) * (0.85 + 0.3 * n(34, 2, 21, 21)))];
  }
  if (type === 'smooth' && skin > 0) {
    // (beech's skin, as the shader's FW_SKIN (T-885): pewter tone drifting in zones up the stem, faint growth lines,
    // level wrinkles as the mid contour of stretched value noise, and crisp pale grey-green lichen patches; L the cell
    // in metres, so the frequencies are the shader's per metre, rounded to whole repeats over the tile)
    const L = skin, id = n(2, 0.25), nv = Math.max(1, Math.round(L / 0.012)), edge = n(nv, 2) - 0.5;
    const nx = Math.max(1, Math.round(L / 0.14)), ny = L / 0.009, nm = Math.max(1, Math.round(nx * 0.6));
    const w = n(nx, ny) + 0.1 * (n(nx * 2, ny * 2, 5, 5) - 0.5), cr = (1 - sst(0, 0.06, Math.abs(w - 0.5))) * sst(0.62, 0.78, n(nm, ny * 0.25, 7, 7));
    const h = 0.78 + 0.05 * (n(3, 1.2) - 0.5) + 0.02 * edge - 0.25 * cr;
    const g = 0.3 * t.mid[0] + 0.55 * t.mid[1] + 0.15 * t.mid[2], green = [0.9, 0.97, 0.86].map((k) => g * k);
    let c = lerp3(green, lerp3(t.mid, t.accent, 0.25), 0.25 + 0.5 * sst(0.25, 0.75, id));
    c = scale3(c, 0.7 * (1 + 0.06 * edge) * (1 - 0.15 * cr));
    if (lichen > 0) {
      const le = 3 * (0.65 * n(1, 1.2 * L, 13, 13) + 0.35 * n(3, 4 * L, 5, 5) - 0.6 + 0.15 * lichen), lic = [0.95, 1.08, 0.86].map((k) => g * k * (0.94 + 0.12 * n(2, 6 * L, 9, 9)));
      c = lerp3(c, lic, (le > 0 ? 1 : 0) * 0.85);
    }
    return [h, c];
  }
  if (type === 'smooth') {
    let h = 0.8 + 0.06 * (n(5, 0.8) - 0.5) + 0.03 * (n(14, 2) - 0.5) + 0.02 * (n(4, 40) - 0.5);
    const id = n(3, 1), v = nz.Vr(qx * 10, qy * 24, 10, 48, 0.8), on = v[2] <= 0.55 ? 1 : 0;
    h += on * (0.07 * (1 - sst(0.08, 0.16, v[1])) - 0.05 * (1 - sst(0, 0.07, v[1])));
    const c = lerp3(lerp3(t.mid, t.top, 0.5 + 0.5 * id), t.accent, sst(0.55, 0.8, id) * 0.4);
    return [h, lerp3(c, t.deep, on * (1 - sst(0.03, 0.08, v[1])) * 0.6)];
  }
  // stringy
  const w0 = n(4, 0.5) - 0.5, w1 = n(4, 0.5, 19, 19) - 0.5;
  const v = nz.Vr(qx * 7 + w0, qy * P(0.9) / 2 + 0.3 * w1, 7, P(0.9), 0.85);
  const side = sst(0, 0.08 + 0.08 * rough, v[0]), fib = n(90, 2.5), fray = sst(0.5, 0.85, v[3]) * (1 - sst(0, 0.35, v[0]));
  const h = mix(0.06, 0.45 + 0.45 * v[2], side) * (1 - fray * sst(0.4, 0.6, fib)) + 0.08 * (fib - 0.5) * side + 0.03 * (n(200, 6) - 0.5);
  let c = lerp3(t.deep, t.mid, sst(0.05, 0.45, h));
  c = lerp3(c, t.top, sst(0.55, 0.95, h) * (0.5 + 0.5 * v[2]));
  c = scale3(c, 0.82 + 0.36 * fract(v[2] * 7.3));
  return [h, lerp3(c, t.accent, fray * 0.5 + sst(0.7, 0.95, fract(v[2] * 3.1)) * 0.4 * sst(0.5, 0.8, h))];
}

/** The tile's height and colour at q (cells: 0..1 round, 0..2 along) for a kind, for tests that prove the tile wraps
 * exactly (test/bark.test.ts). */
export function barkSample(type: BarkType, qx: number, qy: number, seed: number, rough: number, colour: string, log = 0): [number, number[]] {
  return barkAt(type, qx, qy, noise(seed >>> 0), clamp01(rough), barkColours(colour), 0, 0, log);
}

const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Bakes the bark tile: `size` across (round the branch) by twice that along it. Seamless both ways. */
export function paintBark(o: BarkOptions): BarkPicture {
  const W = o.size ?? 128, H = W * 2, type = barkType(o.type), rough = clamp01(o.rough), nz = noise(o.seed >>> 0), RX = type === 'papery' ? Math.max(1, Math.round(o.round ?? 1)) : 1;
  const tones = barkColours(o.colour, o.deep, o.accent), cap = barkCap(type, o.colour), lichen = clamp01(o.lichen ?? 0);
  const height = new Float32Array(W * H), col: number[][] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const skin = type === 'smooth' ? Math.max(0, o.skin ?? 0) : 0, qx = (x / W) * RX, qy = (2 * y) / H, [h, c] = barkAt(type, qx, qy, nz, rough, tones, skin, lichen, Math.max(0, o.log ?? 0), RX);
    let cc = c;
    if (lichen > 0 && !skin) {
      const m = sst(0.6, 0.625, 0.6 * nz.N(qx * 7 + 3, qy * 3 + 3, 7 * RX, 6) + 0.4 * nz.N(qx * 16 + 11, qy * 6 + 11, 16 * RX, 12) + 0.25 * lichen - 0.08) * sst(0.5, 0.72, h) * Math.min(1, lichen * 4);
      const lc = nz.N(qx * 5 + 7.7, qy * 2 + 7.7, 5 * RX, 4) > 0.45 ? LICHEN_GREY : LICHEN_ORANGE;
      cc = cc.map((v, k) => v + (lc[k] - v) * m * 0.9);
    }
    height[y * W + x] = clamp01(h);
    col.push(cc.map((v) => Math.min(v, cap)));
  }
  const colour = new Uint8Array(W * H * 4), normal = new Uint8Array(W * H * 4);
  // (the relief's depth in tile widths, for the normal's tilt, as the shader's)
  const depth = BARK_RELIEF[type].depth * (0.35 + 0.65 * rough);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o4 = i * 4, h = height[i];
    const gx = (height[y * W + (x + 1) % W] - height[y * W + (x - 1 + W) % W]) * W / 2 / RX;
    const gy = (height[((y + 1) % H) * W + x] - height[((y - 1 + H) % H) * W + x]) * W / 2;
    const nx = -gx * depth, ny = -gy * depth, l = Math.hypot(nx, ny, 1);
    normal[o4] = (nx / l * 0.5 + 0.5) * 255 + 0.5; normal[o4 + 1] = (ny / l * 0.5 + 0.5) * 255 + 0.5;
    normal[o4 + 2] = (1 / l * 0.5 + 0.5) * 255 + 0.5; normal[o4 + 3] = 255;
    // (the cracks darker, as the shader's height-based occlusion makes them)
    const cav = 0.3 + 0.7 * sst(0.02, 0.75, h);
    for (let k = 0; k < 3; k++) colour[o4 + k] = clamp01(srgb(col[i][k] * cav)) * 255 + 0.5;
    colour[o4 + 3] = 255;
  }
  return { width: W, height: H, colour, normal };
}
