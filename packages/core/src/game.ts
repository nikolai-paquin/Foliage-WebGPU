// @foliage/core/game: the game tier of a tree or bush, a few hundred triangles that stand where the detailed tree
// stands and are the same size, for filling an open world. Built from the same recipe: the detailed tree is grown
// once (detail 1, or handed in), and the game tree is fitted to it.
//   - The crown: leaf-cluster cards placed where the detailed tree's leaves really are. Its leaf points are grouped
//     by Lloyd's k-means (Lloyd, "Least Squares Quantization in PCM", 1957/1982; started from farthest-point picks,
//     Gonzalez, "Clustering to Minimize the Maximum Intercluster Distance", 1985), one card per group, sized to the
//     group's spread. The near and far forms are the same fit at two counts, so their outline and colour agree.
//     Each card keeps its centre and its corner offset as attributes, so a shader may turn it to face the eye (a leaf
//     card in the sense of the billboard clouds of Décoret, Durand, Sillion and Dorsey, "Billboard Clouds for Extreme
//     Model Simplification", 2003, here one card per leaf cluster).
//   - The crown's shading baked into vertex colours, after Reeves and Blau, "Approximate and Probabilistic
//     Algorithms for Shading and Rendering Structured Particle Systems", 1985: darker the deeper a point lies inside
//     the crown and the lower it is, brighter on the top and the outside. Normals point out of the crown (from its
//     centre), so the whole crown is lit as one rounded mass rather than card by card.
//   - The bark: a tapered tube up the detailed trunk's own axis (measured from its bark), and a few main limbs near.
// Pure and seeded: the same recipe gives byte-identical arrays, drawn from its own fork of the seed ('game').
import { createRandom, grow, isNeedle, LEAF_SHAPES, leafShapeIndex, normalise, type MeshData, type PlantGeometry, type Random, type Recipe } from './index';
import { leafFillOf, leafFormOf } from './game-leaf';

/** A game mesh: the plain mesh, plus a vertex colour (3 a vertex, the baked crown shading, 0..~1.1; a shaded point a
 * little warmer as well as darker, as light that has come through leaves is: plain darkening turned gold to olive) and, on leaf
 * cards, each card's centre (3 a vertex) and its corner's offset in the card's plane (2 a vertex, metres). */
export interface GameMesh extends MeshData { colour: Float32Array; centre?: Float32Array; corner?: Float32Array;
  /** 'high' cards (T-940): the way the card's long side runs (unit, 3 a vertex): toward its leaves' twig tips on a
   * spray, straight up on a round clump. */
  along?: Float32Array;
  /** Baked cards (T-942): each vertex's tangent, the card's right (x, y, z, 1), its normal the card's own, so the
   * baked normal picture lights each leaf as the detailed leaf is lit; w -1 on a card whose picture is mirrored. */
  tangent?: Float32Array;
  /** Baked bark (T-954, 'high' with `bake`): each bark vertex's source, the first vertex of the detailed bark ring it
   * was read from (-1: none, a root plate), so the adapter can give a tube the detailed bark's own inputs and bake the
   * detailed bark material onto it. */
  source?: Int32Array }

export type GameLevel = 'near' | 'far';

/** A grown game tree: the PlantGeometry shape (parts bark and leaves), with what the adapter needs to paint it. */
export interface GameGeometry extends PlantGeometry {
  parts: { bark: GameMesh; leaves: GameMesh };
  level: GameLevel;
  /** The detailed leaves' season, read from their tint codes (core's leafSeason): mean autumn turn, browning and
   * spring freshness, 0..1 each, for colouring the cluster pictures. */
  season: { turn: number; brown: number; fresh: number };
  /** The crown as fitted: lowest and highest leaf, widest reach from the trunk, metres. */
  crown: { base: number; top: number; radius: number };
  quality?: 'low' | 'high';
  /** 'high' only: where each limb leaves the trunk, as trunk bark coordinates [u round 0..1, v 0..1 up the trunk,
   * size in v units], for the bark picture's branch scars; and the trunk's top, metres (the picture spans the trunk). */
  scars?: [number, number, number][];
  trunkTop?: number;
  /** 'high' (T-940): whether the crown is bare (its cards twig sprays), and the shares of the cards' points that are
   * flowers or fruit (the detailed petals part) and leaves, for painting the cluster pictures; and the factor the
   * number of flower or fruit cards, painted from cell 3 (T-941). */
  look?: { bare: boolean; petals: number; leaves: number; flowerCards?: number; petalTint?: number };
  /** 'high' with `bake` (T-942): what the adapter bakes into each atlas cell, and which detailed triangles each card stands for. */
  bake?: GameBakePlan;
}

export interface GameOptions {
  level?: GameLevel;
  /** 'low' (default, T-938): near about 500 triangles, far under 100. 'high' (T-939, a test on golden-aspen): near
   * about 5,000, far about 500, with limbs and branches, a root flare and branch scars, and far built from near's
   * clusters merged. */
  quality?: 'low' | 'high';
  /** The detailed tree already grown from the same recipe (any detail; 1 is what the fit is judged on). */
  from?: PlantGeometry;
  /** 'high' only (T-942): lay the cards out for pictures baked from the detailed plant (the adapter's bakeGamePlant)
   * and return the bake plan; without it the cards are laid out for the painted pictures, as before. */
  bake?: GameBakeOptions;
  /** 'high', level 'far' only (T-954, a test): the far form's triangle count to aim at in place of nine tenths of
   * gameBudget's far ceiling (a tree 494 then); 1,500 and 2,000 are the numbers tried. More cards (smaller, so they
   * follow the crown closer) and rounder stems in more rings, in the same shares. */
  farBudget?: number;
}

// Cards, trunk sides and rings, limbs per level: near about 500 triangles, far under 100.
const LEVELS = { near: { cards: 190, sides: 6, rings: 7, limbs: 6, limbSides: 4 }, far: { cards: 40, sides: 4, rings: 3, limbs: 0, limbSides: 0 } };

type V3 = [number, number, number];

/** Collects a game mesh's arrays. */
/** The old warm tone of a baked shade (quality 'low'). */
const toneLow = (s: number): V3 => [s, s * (1.03 - 0.1 * (1 - s)), s * (1.06 - 0.45 * (1 - s))];
function builder(cards: boolean, tone = toneLow) {
  const p: number[] = [], n: number[] = [], uv: number[] = [], w: number[] = [], c: number[] = [], ce: number[] = [], co: number[] = [], idx: number[] = [];
  return {
    count: () => p.length / 3,
    vertex(pos: V3, nrm: V3, u: number, v: number, wind: [number, number, number, number], shade: number, centre?: V3, corner?: [number, number]) {
      const l = Math.hypot(...nrm) || 1;
      p.push(...pos); n.push(nrm[0] / l, nrm[1] / l, nrm[2] / l); uv.push(u, v); w.push(...wind); c.push(...tone(shade));
      if (cards) { ce.push(...centre!); co.push(...corner!); }
    },
    tri: (a: number, b: number, d: number) => idx.push(a, b, d),
    build(): GameMesh {
      const m: GameMesh = { positions: new Float32Array(p), normals: new Float32Array(n), uvs: new Float32Array(uv), wind: new Float32Array(w), occlusion: new Float32Array(c.filter((_, i) => i % 3 === 0)), indices: new Uint32Array(idx), colour: new Float32Array(c) };
      if (cards) { m.centre = new Float32Array(ce); m.corner = new Float32Array(co); }
      return m;
    },
  };
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** The q-quantile of a list (sorted copy). */
const quantile = (xs: number[], q: number) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

/** The detailed trunk's axis and girth, slice by slice up its bark: [x, y, z, radius] from the ground up. A slice's
 * centre is the mean of the bark near the last centre (so limbs leaving it pull it little), its radius the median
 * distance from that centre, never more than the slice below. */
function trunkAxis(bark: MeshData | undefined, top: number, r0: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  if (!bark) return [[0, 0, 0, r0], [0, top * 0.5, 0, r0 * 0.3]];
  const P = bark.positions, steps = 10;
  let cx = 0, cz = 0, rad = r0 * 1.6;
  for (let s = 0; s <= steps; s++) {
    const y = 0.15 + (top * 0.85 - 0.15) * (s / steps), dy = top / steps * 0.5;
    let sx = 0, sz = 0, k = 0;
    const ds: number[] = [];
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < P.length; i += 3) {
        if (Math.abs(P[i + 1] - y) > dy) continue;
        const d = Math.hypot(P[i] - cx, P[i + 2] - cz);
        if (d > rad * 1.8 + 0.1) continue;
        if (pass) ds.push(d); else { sx += P[i]; sz += P[i + 2]; k++; }
      }
      if (!pass) { if (k < 6) return out.length > 1 ? out : [[0, 0, 0, r0], [0, top * 0.5, 0, r0 * 0.3]]; cx = sx / k; cz = sz / k; }
    }
    rad = Math.min(rad, Math.max(0.015, quantile(ds, 0.5)));
    out.push([cx, s ? y : 0, cz, rad]);
  }
  return out;
}

/** Grows a tree's or bush's game tier from its recipe (see the file's head). `level` near (default) or far. */
export function growGame(recipe: Recipe, options: GameOptions = {}): GameGeometry {
  if (options.quality === 'high') return growHigh(normalise(recipe), options.level ?? 'near', options.from, options.bake, options.farBudget);
  const r = normalise(recipe), level = options.level ?? 'near', L = LEVELS[level];
  const full = options.from ?? grow({ ...r, detail: 1 });
  const rng = createRandom(r.seed, 'game').fork(level);
  const leaves = full.parts.leaves, top = full.bounds.max[1];
  const st = r.structure as { trunkRadius?: number };

  // The detailed leaves as points (every few vertices; their tint's whole part is the season's code).
  const pts: V3[] = [];
  let turn = 0, brown = 0, fresh = 0;
  if (leaves) {
    const nv = leaves.positions.length / 3, step = Math.max(1, Math.floor(nv / 4000));
    for (let i = 0; i < nv; i += step) {
      pts.push([leaves.positions[i * 3], leaves.positions[i * 3 + 1], leaves.positions[i * 3 + 2]]);
      const code = Math.floor(leaves.tint?.[i] ?? 0);
      turn += (code % 32) / 31; brown += (Math.floor(code / 32) % 32) / 31; fresh += (Math.floor(code / 1024) % 32) / 31;
    }
  }
  const np = Math.max(1, pts.length);
  const axis = trunkAxis(full.parts.bark, top, st.trunkRadius ?? 0.2);
  const axisAt = (y: number): [number, number, number, number] => {
    for (let i = 1; i < axis.length; i++) if (y <= axis[i][1] || i === axis.length - 1) {
      const a = axis[i - 1], b = axis[i], t = clamp((y - a[1]) / (b[1] - a[1] || 1), 0, 1);
      return [a[0] + (b[0] - a[0]) * t, y, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
    return axis[0];
  };
  const ys = pts.map((p) => p[1]);
  const base = quantile(ys, 0.02), ctop = Math.max(base + 0.1, ...ys);
  // (the crown's reach by height: the 95th percentile of the leaves' distance from the trunk, in eight bands)
  const BANDS = 8, reach = Array.from({ length: BANDS }, () => [] as number[]);
  const band = (y: number) => clamp(Math.floor((y - base) / (ctop - base) * BANDS), 0, BANDS - 1);
  for (const p of pts) { const a = axisAt(p[1]); reach[band(p[1])].push(Math.hypot(p[0] - a[0], p[2] - a[2])); }
  const reachOf = reach.map((d) => Math.max(0.3, quantile(d, 0.95)));
  const radius = Math.max(...reachOf);
  const centre: V3 = [axisAt((base + ctop) / 2)[0], (base + ctop) / 2, axisAt((base + ctop) / 2)[2]];
  /** The baked shade at a point: lower and deeper inside darker, the top and the outside brighter. */
  const shadeAt = (p: V3) => {
    const a = axisAt(p[1]), out = clamp(Math.hypot(p[0] - a[0], p[2] - a[2]) / reachOf[band(p[1])], 0, 1.2), up = clamp((p[1] - base) / (ctop - base), 0, 1);
    return clamp(0.62 + 0.2 * up + 0.2 * smooth(0.1, 1, out), 0.55, 0.95);
  };

  // ---- the crown: k-means over the leaf points, one card per cluster ----
  const K = Math.min(L.cards, pts.length);
  const ctr: V3[] = [];
  const near = new Float64Array(pts.length).fill(Infinity);
  // (farthest-point starts: each new centre the point farthest from those so far; the first a seeded pick)
  let next = pts.length ? rng.int(0, pts.length - 1) : 0;
  for (let k = 0; k < K; k++) {
    const c = pts[next];
    ctr.push([...c]);
    let far = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
      if (d < near[i]) near[i] = d;
      if (near[i] > far) { far = near[i]; next = i; }
    }
  }
  const spread = new Float64Array(K), count = new Float64Array(K), reachK = new Float64Array(K);
  for (let it = 0; it < 6; it++) {
    const sum = new Float64Array(K * 3);
    count.fill(0); spread.fill(0); reachK.fill(0);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      let best = 0, bd = Infinity;
      for (let k = 0; k < K; k++) { const c = ctr[k], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; best = k; } }
      count[best]++; spread[best] += bd; if (bd > reachK[best]) reachK[best] = bd;
      sum[best * 3] += p[0]; sum[best * 3 + 1] += p[1]; sum[best * 3 + 2] += p[2];
    }
    for (let k = 0; k < K; k++) if (count[k]) ctr[k] = [sum[k * 3] / count[k], sum[k * 3 + 1] / count[k], sum[k * 3 + 2] / count[k]];
  }

  const lv = builder(true);
  // (each card's centre and half-size: turned to face the eye it reaches h from its centre every way, which the bounds take in)
  const reachBox: [V3, number][] = [];
  // (card size from the cluster's spread, so a card covers its own leaves; the far form's fewer, larger cards are
  // held to the same total cover by its own factor, measured against the near form's silhouette)
  const grow0 = level === 'near' ? 2 : 2.1;
  for (let k = 0; k < K; k++) {
    if (!count[k]) continue;
    const c = ctr[k], rms = Math.sqrt(spread[k] / count[k]);
    const h = clamp(Math.max(rms * grow0, Math.sqrt(reachK[k]) * 0.8), radius * 0.06, radius * 0.6) * rng.range(0.92, 1.08);
    // (the card's own resting face: out from the crown's axis, tipped up on the top; then a seeded roll in its plane)
    const a = axisAt(c[1]), ox = c[0] - a[0], oz = c[2] - a[2], ol = Math.hypot(ox, oz) || 1, up = clamp((c[1] - base) / (ctop - base), 0, 1);
    const f: V3 = [ox / ol * (1 - up * 0.6), 0.25 + up * 0.8, oz / ol * (1 - up * 0.6)];
    const fl = Math.hypot(...f); f[0] /= fl; f[1] /= fl; f[2] /= fl;
    let rx = -f[2], rz = f[0];
    const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    const right: V3 = [rx, 0, rz], upv: V3 = [f[1] * rz, f[2] * rx - f[0] * rz, -f[1] * rx];
    const roll = rng.range(-0.5, 0.5), cr = Math.cos(roll), sr = Math.sin(roll);
    const cell = rng.int(0, 3), cu = (cell & 1) * 0.5, cv = (cell >> 1) * 0.5;
    reachBox.push([c, h]);
    const phase = rng.float(), first = lv.count(), tone = rng.range(0.93, 1.06);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const x = (sx * cr - sy * sr) * h, y = (sx * sr + sy * cr) * h;
      const p: V3 = [c[0] + right[0] * x + upv[0] * y, c[1] + right[1] * x + upv[1] * y, c[2] + right[2] * x + upv[2] * y];
      // (normals from the crown's centre, flattened toward level and leaning up a little, as the light on a tall crown
      // falls more on its sides than its underside; a little of the card's own face mixed in)
      const n: V3 = [p[0] - centre[0], (p[1] - centre[1]) * 0.6 + radius * 0.6, p[2] - centre[2]];
      const nl = Math.hypot(...n) || 1;
      // (the lower edge a shade darker: a cluster's underside is in its own shadow)
      const s = shadeAt(p) * tone * (sy < 0 ? 0.9 : 1);
      // (wind: height, bend weight growing out from the trunk, the cluster's phase, flutter at the card's edge)
      const out = clamp(Math.hypot(p[0] - a[0], p[2] - a[2]) / radius, 0, 1);
      lv.vertex(p, [n[0] / nl * 0.85 + f[0] * 0.15, n[1] / nl * 0.85 + f[1] * 0.15, n[2] / nl * 0.85 + f[2] * 0.15],
        cu + (sx + 1) * 0.25, cv + (sy + 1) * 0.25, [clamp(p[1] / top, 0, 1), 0.3 + 0.7 * out, phase, 0.6 + 0.4 * (sy + 1) / 2], s, c, [x, y]);
    }
    lv.tri(first, first + 1, first + 2); lv.tri(first, first + 2, first + 3);
  }

  // ---- the bark: the trunk up its measured axis, and a few main limbs into the crown ----
  const bk = builder(false);
  /** A tube through rings [x, y, z, radius], `sides` round, with wind heights; u round, v metres / girth. */
  const tube = (rings: [number, number, number, number][], sides: number, bend: (t: number) => number, phase: number, girth: number) => {
    const first = bk.count();
    let along = 0;
    for (let i = 0; i < rings.length; i++) {
      const [x, y, z, rad] = rings[i], prev = rings[Math.max(0, i - 1)], nxt = rings[Math.min(rings.length - 1, i + 1)];
      if (i) along += Math.hypot(x - prev[0], y - prev[1], z - prev[2]);
      // (a frame about the tube's direction here)
      let tx = nxt[0] - prev[0], ty = nxt[1] - prev[1], tz = nxt[2] - prev[2];
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const ax: V3 = Math.abs(ty) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let bx = ay(ax, [tx, ty, tz]);
      const bl = Math.hypot(...bx) || 1; bx = [bx[0] / bl, bx[1] / bl, bx[2] / bl];
      const by = ay([tx, ty, tz], bx);
      const t = i / (rings.length - 1), s = (y < base ? 0.55 + 0.45 * smooth(0, 2.5, y) : 0.74) * (bend(t) > 0 ? 0.92 : 1);
      for (let j = 0; j <= sides; j++) {
        const an = (j / sides) * Math.PI * 2, cs = Math.cos(an), sn = Math.sin(an);
        const nn: V3 = [bx[0] * cs + by[0] * sn, bx[1] * cs + by[1] * sn, bx[2] * cs + by[2] * sn];
        bk.vertex([x + nn[0] * rad, y + nn[1] * rad, z + nn[2] * rad], nn, j / sides, along / girth, [clamp(y / top, 0, 1), bend(t), phase, 0], s);
      }
    }
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < sides; j++) {
      const a = first + i * (sides + 1) + j, b = a + sides + 1;
      bk.tri(a, a + 1, b); bk.tri(a + 1, b + 1, b);
    }
  };
  const ay = (u: V3, v: V3): V3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const tTop = Math.min(axis[axis.length - 1][1], ctop * 0.92), girth = 2 * Math.PI * axis[0][3];
  const trunk = Array.from({ length: L.rings }, (_, i) => {
    const y = tTop * (i / (L.rings - 1)) ** 0.9, a = axisAt(y);
    return [a[0], y, a[2], Math.max(0.02, a[3] * (i === L.rings - 1 ? 0.35 : 1))] as [number, number, number, number];
  });
  tube(trunk, L.sides, () => 0, 0, girth);
  // (limbs: out toward the leaf mass of their own side, from the lower crown, their wind phase the nearest cards')
  for (let l = 0; l < L.limbs; l++) {
    const an = (l / L.limbs) * Math.PI * 2 + rng.range(-0.4, 0.4), y0 = base + (ctop - base) * rng.range(0.08, 0.45), a0 = axisAt(y0);
    const reachHere = reachOf[band(y0 + (ctop - base) * 0.15)] * rng.range(0.5, 0.65);
    const end: V3 = [a0[0] + Math.cos(an) * reachHere, y0 + reachHere * rng.range(0.5, 0.9), a0[2] + Math.sin(an) * reachHere];
    const rr = Math.max(0.025, a0[3] * 0.4);
    tube([[a0[0], y0, a0[2], rr], [end[0], end[1], end[2], rr * 0.35]], L.limbSides, (t) => t * 0.5, rng.float(), girth);
  }

  const parts = { bark: bk.build(), leaves: lv.build() };
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const m of [parts.bark, parts.leaves]) for (let i = 0; i < m.positions.length; i++) {
    const k = i % 3; if (m.positions[i] < min[k]) min[k] = m.positions[i]; if (m.positions[i] > max[k]) max[k] = m.positions[i];
  }
  // (the painted clump reaches about 0.85 of a card's half-size from its middle: the card's corners are bare)
  for (const [c, h] of reachBox) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], c[k] - 0.85 * h); max[k] = Math.max(max[k], c[k] + 0.85 * h); }
  const tris = (parts.bark.indices.length + parts.leaves.indices.length) / 3;
  return {
    parts, bounds: { min, max }, stats: { triangles: tris, vertices: (parts.bark.positions.length + parts.leaves.positions.length) / 3 },
    level, season: { turn: turn / np, brown: brown / np, fresh: fresh / np }, crown: { base, top: ctop, radius },
  };
}

// ---- quality 'high' (T-939 on golden-aspen; T-940 every tree and bush) ----
// The detailed tree is read back from its own meshes, so nothing in the base entry has to change:
//   - Its stems. The detailed bark mesh falls apart into one connected piece per drawn stem (each stem's tube is a
//     surface of its own), found by union-find (Tarjan, "Efficiency of a Good But Not Linear Set Union Algorithm",
//     1975). Each piece is cut into slices along its own bark v (metres along the stem); a slice gives a centre (the
//     mean of its vertices) and a girth (their median distance from it), with the detailed bark's occlusion, bend
//     weight and phase. The thickest, longest stems become tubes until the bark's share of the triangles is spent,
//     the trunk first and roundest: so the limbs are the detailed tree's own limbs, a fallen tree lies as it lies, a
//     leaning, forked or many-stemmed tree keeps its stems, and stilt roots and root nets keep their thickest roots.
//   - The crown. Leaf points (and its flowers' and fruit's) grouped by k-means into cards as T-939 did; each card also
//     keeps the way its leaves run toward their twig tips (the regression of position on the detailed leaves' bend
//     weight, which grows from a branch's root to its tip), so the adapter lays the card's long side along it: needle
//     sprays along the boughs, a leader pointing up, streamers hanging down a weeping willow. A bare crown (winter, a
//     dead tree) has its fine stems, the ones not drawn as tubes, grouped the same way into cards painted as twigs.
//   - Shading: the detailed tier's own occlusion (core's shadeOcclusion) on each card and ring, applied by the
//     adapter as the detailed leaf shader applies it, so both tiers answer the same lights the same way.
// Budgets (the ceilings; each form aims at nine tenths of its own): a tree near 5,500 triangles, far 550; a bush
// 2,500 and 300; a small bush (under a metre), a hedge, a box or a sheared one 1,500 and 200.
type BushLike = { height?: number; envelope?: string; shear?: number };
export function gameBudget(recipe: Recipe): { near: number; far: number } {
  if (recipe.kind !== 'bush') return { near: 5500, far: 550 };
  const b = recipe.structure as BushLike;
  const small = (b.height ?? 1.5) < 1 || b.envelope === 'hedge' || b.envelope === 'box' || (b.shear ?? 0) > 0.5;
  return small ? { near: 1500, far: 200 } : { near: 2500, far: 300 };
}
/** T-951: the leaf near form's triangle ceiling (growGameLeaf's `budget`), by the same small-or-hedge test as
 * gameBudget: a tree 12,000 (the owner's choice, T-948); a bush 8,000, and a small bush (under a metre), a hedge, a box
 * or a sheared one 3,500 (the owner's choice, T-951, from T-949's proposal: about the budgets at which a bush keeps the
 * median tree's share of its leaves). */
export function gameLeafBudget(recipe: Recipe): number {
  return recipe.kind !== 'bush' ? 12000 : gameBudget(recipe).near === 1500 ? 3500 : 8000;
}

/** T-956: the leaf far form's triangle ceiling (growGameLeaf's `budget` for the far level): a tree 2,000 (the owner's
 * choice, 2026-11-29). A bush 2,000, a small bush or hedge 900: T-955's proposal, not the owner's choice, so a bush's
 * far stays the cards by default (gameFarForm) and takes these only when the leaf far is asked for. */
export function gameLeafFarBudget(recipe: Recipe): number {
  return recipe.kind !== 'bush' ? 2000 : gameBudget(recipe).near === 1500 ? 900 : 2000;
}
/** T-956: growGameLeaf's options for the leaf far form, as the adapter and an exporter grow it: the budget above;
 * leaves enlarged up to 4 times (T-955); the cover aimed at 0.93 of the detailed plant's (T-955: from 60 m the few
 * large leaves covered 5 to 10% more than the many); petals, flower heads and fruit capped at three times their size
 * on a tree, twice on a bush (T-956: at 2.2 to 2.6 a bush's heads became solid blots in the T-955 sweep; a tree's
 * blossom at 2,000 cannot keep its cover under 2), kept the more for it; linear leaves lengthened by the square root
 * of their scale and widened by the rest (T-956: lengthened 4 times, they read as pale straws). */
/** T-961: the far form's cap on a fruit's enlargement (gameFarLeafOptions), and its rosettes' prune grid. */
const FRUIT_MAX = 1.5, ROSETTE_CELLS = 24;
/** T-968, on by default (owner, 2026-11-30: "Yes, 3,000 by rule"): a tree with fine or compound leaves, the crowns that lose
 * most at 2,000 (robinia 0.77 and laburnum 0.81 of near's cover at 60 m in T-961): leaves on a tree (not needles or
 * scales: a conifer's tufts thin well) that are compound (pinnate, palmate-compound, trifoliate) or 10 cm long or less; not a bare crown. */
export function gameFarFineLeaved(recipe: Recipe): boolean {
  const r = normalise(recipe), fo = r.foliage;
  if (r.kind !== 'tree' || !fo) return false;
  const shape = LEAF_SHAPES[leafShapeIndex(fo.leafShape ?? 0)];
  if (isNeedle(fo.leafShape ?? 0) || shape === 'pine' || shape === 'scale' || shape === 'fir' || shape === 'needle') return false;
  // (a bare crown's far is its wood, whatever its leaves)
  return (shape === 'pinnate' || shape === 'palmate-compound' || shape === 'trifoliate' || (fo.leafSize ?? 0.2) <= 0.1) && !gameFarIsBare(r);
}
/** T-968: the far budget a fine- or compound-leaved tree takes (the owner's number); `fine: false` keeps the plain one. */
export const FINE_FAR_BUDGET = 3000;
export function gameFarLeafOptions(recipe: Recipe, asked?: number, from?: PlantGeometry, rule: { fine?: boolean } = {}) {
  // (T-968: fine- or compound-leaved trees at FINE_FAR_BUDGET unless a budget was passed or `fine` is false; a budget
  // that IS passed is kept as it is, 2,000 included)
  const budget = asked ?? (rule.fine !== false && gameFarFineLeaved(recipe) ? FINE_FAR_BUDGET : gameLeafFarBudget(recipe));
  const r = normalise(recipe), f = leafFormOf(r);
  // (T-958: a bare crown (gameFarIsBare) spends three quarters of the budget on its wood, the most twig the budget
  // buys; a leafy crown 15%, not woodShare's 22% at 2,000, the leaves wanting every triangle at a far budget)
  const full = from ?? grow({ ...r, detail: 1 }), bare = gameFarIsBare(r, full), t = (m?: MeshData) => (m?.indices.length ?? 0) / 3;
  const leafless = bare || t(full.parts.leaves) < 0.1 * t(full.parts.bark);
  // (T-961 sweep: the pruned wood only on a tree, bare or in fruit: on a bush (creeping-juniper, pussy-willow, witch-hazel)
  // and on bare limbs in flower (redbud) it covered less than the generator's wood did)
  // (T-961: fruit and berries (fruit and no blossom) held to FRUIT_MAX: enlarged three times a persimmon's fruit read
  // as big orange balls; they keep their count and the leaves give up the triangles)
  const fs = r.kind === 'bush' ? flowerShare(r, full) : 0, flowers = fs > 0.25;
  const fruit = r.kind === 'tree' && (r.foliage?.fruit ?? 0) > 0 && (r.foliage?.blossom ?? 0) <= 0, pruned = r.kind === 'tree' && (bare || (leafless && fruit));
  return { budget, maxScale: 4, coverAim: 0.93, petalMaxScale: fruit ? FRUIT_MAX : recipe.kind === 'bush' ? 2 : 3,
    // (T-961: a rosette's straps widened only, as near's are (T-953), in a finer prune grid, so each head stays a round
    // tuft with about the same share of its straps; T-958's lengthening drew long pale sprays)
    straps: true as true | 'all', ...(f.strap ? { cells: ROSETTE_CELLS, strapMaxScale: 8 } : {}),
    // (T-961: a leafless crown's wood (bare, or fruit or flowers on bare limbs: persimmon) pruned from the detailed bark
    // (growGameLeaf woodForm 'pruned'): the detail steps left no twig at 2,000. A bare one gives it three quarters of the
    // budget, one with fruit half)
    // (T-961: a rosette tree's wood pruned to a tenth was tried for more straps: quiver-tree 0.72 to 0.76 and joshua-tree
    // 0.83 to 0.85 of near's cover at 60 m, but dragon-tree 0.82 to 0.62 and pandanus 0.94 to 0.74, their fine
    // branches lost; not taken)
    // (T-968: a bare crown's wood nine tenths: its few withered leaves, enlarged, read as floating blots, and its twigs
    // want the count)
    wood: bare ? 0.9 : pruned ? 0.5 : 0.15,
    // (T-968: where the flowers' area is more than the leaves' (lavender, heather), the flowers keep at least their
    // share of the foliage's area in triangles: the plain rule thins them as hard as the leaves and enlarges them less)
    // (on a bush whose flowers are a quarter of its foliage's area or more (lavender 0.34, heather 0.27), they keep half
    // the foliage's triangles or their own share if more, and are enlarged up to three times, not twice: lavender's
    // petals at 900 covered 0.16 of their detailed cover, now 0.34 (heather 0.12 to 0.26). Its wood pruned to the budget's share was tried and
    // not taken: widened stems read as thick sticks)
    ...(flowers ? { petalFloor: Math.max(0.5, Math.round(fs * 1000) / 1000), petalMaxScale: 3 } : {}), ...(pruned ? { woodForm: 'pruned' as const } : {}) };
}
/** T-968: the petals' share of the foliage's area (petals, flower heads and fruit against leaves): their triangles'
 * area, a leaf card's times the share of it its painted leaf covers (leafFillOf), petals being solid. */
function flowerShare(r: Recipe, full: PlantGeometry): number {
  const area = (m?: MeshData) => {
    if (!m) return 0;
    const P = m.positions, I = m.indices;
    let a = 0;
    for (let t = 0; t < I.length; t += 3) {
      const i = I[t] * 3, j = I[t + 1] * 3, k = I[t + 2] * 3, ux = P[j] - P[i], uy = P[j + 1] - P[i + 1], uz = P[j + 2] - P[i + 2], vx = P[k] - P[i], vy = P[k + 1] - P[i + 1], vz = P[k + 2] - P[i + 2];
      a += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    return a;
  };
  const p = area(full.parts.petals), l = area(full.parts.leaves) * leafFillOf(r);
  return p + l > 0 ? p / (p + l) : 0;
}
/** T-958: a crown with almost no leaves, flowers or fruit (winter, dead): their triangles under a tenth of its bark's
 * (a redbud's or coral tree's blossom on bare wood is a crown: its flowers keep the budget). */
export function gameFarIsBare(recipe: Recipe, from?: PlantGeometry): boolean {
  const full = from ?? grow({ ...normalise(recipe), detail: 1 }), t = (m?: MeshData) => (m?.indices.length ?? 0) / 3;
  return t(full.parts.leaves) + t(full.parts.petals) < 0.1 * t(full.parts.bark);
}
/** Why a plant's far form is the cards (gameFarForm), or '' for the leaf form. */
export type GameFarReason = '' | 'bush' | 'rosette' | 'bare' | 'clipped';
/**
 * T-956: which far form a plant takes by default: the leaf form (growGameLeaf at gameLeafFarBudget, the owner's
 * default for trees from 2026-11-29) or the baked cards (growGame's far level, 494 triangles on a tree). A function of
 * the recipe (and the detailed plant grown from it, `from`, grown here when not given); the cards where the leaf far
 * cannot stand for the plant at a few thousand triangles (the T-955 sweep):
 *   - 'bush': every bush, until the owner sets a bush's far numbers (`bushes: true` applies the rest of the rule to
 *     a bush as it would be: a clipped one keeps the cards);
 *   - 'rosette': linear leaves in rosettes (dragon tree, joshua tree, quiver tree): a tuft is dozens of straps and a
 *     tuft thinned to a few is a different plant; the cards draw each tuft as a whole;
 *   - 'bare': a crown with almost no leaves (winter, dead, flowers or fruit on bare wood: its leaf triangles under a
 *     tenth of its bark's; every such tree measures under 0.05, the next above, bristlecone pine's needle tufts on a
 *     heavy trunk, 0.24): the leaf far's wood, held to the budget, is a few limbs, where the cards carry pictures of
 *     the twigs (and a flower on a twig the far wood leaves out would float);
 *   - 'clipped': a sheared bush (hedge, box, ball), a closed skin the cards draw solid and the thinned skin shows holes.
 */
export function gameFarForm(recipe: Recipe, from?: PlantGeometry, _o: { bushes?: boolean } = {}): { form: 'leaf' | 'cards'; reason: GameFarReason } {
  // (T-958: bushes take the leaf far at the owner's 2,000 and 900; bare and rosette crowns take it too, their wood
  // given the budget (gameFarLeafOptions) and their straps lengthened a little; only a clipped skin keeps the cards)
  const r = normalise(recipe);
  if (leafFormOf(r).shell) return { form: 'cards', reason: 'clipped' };
  void from;
  return { form: 'leaf', reason: '' };
}

const HIGH = {
  near: { trunkSides: 10, limbSides: [6, 4, 3], trunkRings: 16, limbRings: 6, grow: 1.55, nn: 1.0, barkShare: 0.24, bareShare: 0.5 },
  far: { trunkSides: 6, limbSides: [3, 3, 3], trunkRings: 5, limbRings: 2, grow: 1.6, nn: 1.4, barkShare: 0.24, bareShare: 0.45 },
};
/** A darker, warmer tone for a shaded point: light come through leaves is warm, and plain darkening turned the gold
 * olive under a blue sky. */
/** T-954: the far form's stems at a triangle count of its own (GameOptions.farBudget): sides and rings grow with the
 * square root of the count against the default far's 494, so the extra triangles go about half to rounder stems and
 * half to more rings; the shares of bark and cards stay as they are. */
function farLevel(budget: number): typeof HIGH.far {
  const k = Math.sqrt(Math.max(1, budget / 494)), F = HIGH.far;
  return { ...F, trunkSides: clamp(Math.round(F.trunkSides * k), 6, 12), limbSides: [clamp(Math.round(3 * k), 3, 6), clamp(Math.round(2.2 * k), 3, 4), 3], trunkRings: clamp(Math.round(F.trunkRings * k), 5, 12), limbRings: clamp(Math.round(F.limbRings * k), 2, 5) };
}
const toneHigh = (s: number): V3 => [s, s * (0.9 + 0.1 * s), s * (0.8 + 0.2 * s)];

/** A stem read back from the detailed bark: centres, radii, occlusion and bend weight base to tip; its phase. */
interface GStem { c: V3[]; r: number[]; occ: number[]; bend: number[]; phase: number; len: number; r0: number; minY: number;
  /** Each ring's first vertex in the detailed bark (T-954). */
  ring: number[];
  /** The bark vertices it was read from, [v0, v1) (T-942). */
  v0: number; v1: number }

/** The detailed bark's stems (see the head of this section). Each drawn stem is a run of rings, each ring a run of
 * vertices whose bark u climbs from 0 round to 1 (the seam repeated), laid base to tip; a ring gives a centre (the mean
 * of its vertices) and a radius (their mean distance from it). Rings follow on into one stem while their bark v (metres
 * along) keeps rising; a fall in v, or a new connected piece (union-find, Tarjan 1975), starts the next stem. */
function barkStems(b: MeshData, H: number): GStem[] {
  const P = b.positions, U = b.uvs, nv = P.length / 3, par = new Int32Array(nv);
  for (let i = 0; i < nv; i++) par[i] = i;
  const find = (x: number) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < b.indices.length; t += 3) { const a = find(b.indices[t]); par[find(b.indices[t + 1])] = a; par[find(b.indices[t + 2])] = a; }
  const out: GStem[] = [];
  let cur: GStem | null = null, lastV = -Infinity, lastRoot = -1;
  const close = () => {
    if (cur && cur.c.length >= 2) {
      for (let i = 1; i < cur.c.length; i++) cur.len += Math.hypot(cur.c[i][0] - cur.c[i - 1][0], cur.c[i][1] - cur.c[i - 1][1], cur.c[i][2] - cur.c[i - 1][2]);
      cur.r0 = Math.max(cur.r[0], cur.r[1]);
      if (cur.len > 1e-4) out.push(cur);
    }
    cur = null;
  };
  for (let i = 0; i < nv;) {
    // (one ring: u rising from here; at least three vertices)
    let j = i + 1;
    while (j < nv && U[j * 2] > U[(j - 1) * 2] - 1e-6 && find(j) === find(i)) j++;
    const n = j - i;
    if (n >= 3) {
      let cx = 0, cy = 0, cz = 0, v = 0, o = 0, bd = 0;
      for (let k = i; k < j; k++) { cx += P[k * 3]; cy += P[k * 3 + 1]; cz += P[k * 3 + 2]; v += U[k * 2 + 1]; o += b.occlusion[k]; bd += b.wind[k * 4 + 1]; }
      cx /= n; cy /= n; cz /= n; v /= n;
      let r = 0, ymin = Infinity;
      for (let k = i; k < j; k++) { r += Math.hypot(P[k * 3] - cx, P[k * 3 + 1] - cy, P[k * 3 + 2] - cz); ymin = Math.min(ymin, P[k * 3 + 1]); }
      const root = find(i);
      if (!cur || root !== lastRoot || v < lastV - 1e-3) { close(); cur = { c: [], r: [], occ: [], bend: [], phase: b.wind[i * 4 + 2], len: 0, r0: 0, minY: Infinity, v0: i, v1: j, ring: [] }; }
      const c = cur as GStem;
      c.ring.push(i);
      c.c.push([cx, cy, cz]); c.r.push(r / n); c.occ.push(o / n); c.bend.push(bd / n); c.minY = Math.min(c.minY, ymin); c.v1 = j;
      lastV = v; lastRoot = root;
    }
    i = j;
  }
  close();
  // (most visible first: girth times length, the area the stem shows; ties kept in mesh order, so the sort is stable;
  // the trunk, the stoutest stem standing on the ground (or lying on it), always first)
  out.sort((p, q) => q.r0 * q.len - p.r0 * p.len);
  const floor = Math.min(...out.map((s) => s.minY)) + 0.05 * H;
  let t = 0;
  out.forEach((s, k) => { if (s.minY <= floor && (out[t].minY > floor || s.r0 > out[t].r0)) t = k; });
  if (t) out.unshift(...out.splice(t, 1));
  return out;
}

/** Weighted k-means (farthest-point starts, the first a seeded pick, then `iters` Lloyd rounds). `own`: each point's own
 * spread (squared) and reach, when the points are themselves clusters being merged. Each round finds a point's nearest
 * centre in a grid of the centres (the 27 cells round the point; exact, since a centre nearer than the cell size must
 * lie in them; the whole list when none is), so it costs about n rather than n × K. */
function kmeans(pts: V3[], K: number, rng: Random, iters: number, w?: ArrayLike<number>, own?: { spread: ArrayLike<number>; reach: ArrayLike<number> }) {
  K = Math.min(K, pts.length);
  const ctr: V3[] = [], near = new Float64Array(pts.length).fill(Infinity);
  let next = pts.length ? rng.int(0, pts.length - 1) : 0;
  for (let k = 0; k < K; k++) {
    const c = pts[next];
    ctr.push([...c]);
    let far = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
      if (d < near[i]) near[i] = d;
      if (near[i] > far) { far = near[i]; next = i; }
    }
  }
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
  const ext = Math.max(1e-3, hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const g = Math.max(1e-4, Math.cbrt([0, 1, 2].reduce((v, a) => v * Math.max(ext * 0.05, hi[a] - lo[a]), 1) / Math.max(1, K)));
  const cellOf = (p: V3, a: number) => Math.floor((p[a] - lo[a]) / g);
  const count = new Float64Array(K), spread = new Float64Array(K), reach = new Float64Array(K), of = new Int32Array(pts.length);
  for (let it = 0; it < iters; it++) {
    const grid = new Map<number, number[]>();
    for (let k = 0; k < K; k++) { const key = (cellOf(ctr[k], 0) + 2048) * 16777216 + (cellOf(ctr[k], 1) + 2048) * 4096 + cellOf(ctr[k], 2) + 2048; const l = grid.get(key); if (l) l.push(k); else grid.set(key, [k]); }
    const sum = new Float64Array(K * 3);
    count.fill(0); spread.fill(0); reach.fill(0);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], wi = w ? w[i] : 1, cx = cellOf(p, 0), cy = cellOf(p, 1), cz = cellOf(p, 2);
      let best = -1, bd = Infinity;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const l = grid.get((cx + dx + 2048) * 16777216 + (cy + dy + 2048) * 4096 + cz + dz + 2048);
        if (l) for (const k of l) { const c = ctr[k], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd || (d === bd && k < best)) { bd = d; best = k; } }
      }
      if (best < 0 || bd > g * g) { best = 0; bd = Infinity; for (let k = 0; k < K; k++) { const c = ctr[k], d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (d < bd) { bd = d; best = k; } } }
      of[i] = best; count[best] += wi; spread[best] += wi * (bd + (own ? own.spread[i] : 0));
      reach[best] = Math.max(reach[best], Math.sqrt(bd) + (own ? own.reach[i] : 0));
      sum[best * 3] += p[0] * wi; sum[best * 3 + 1] += p[1] * wi; sum[best * 3 + 2] += p[2] * wi;
    }
    for (let k = 0; k < K; k++) if (count[k]) ctr[k] = [sum[k * 3] / count[k], sum[k * 3 + 1] / count[k], sum[k * 3 + 2] / count[k]];
  }
  return { ctr, count, spread, reach, of };
}

// ---- cover (T-941): how much of the view a set of leaves or cards hides, from a few level directions, without
// rendering. Each direction's plane is cut into a grid; a detailed leaf adds its area as seen from there (its area times
// the cosine to the view) to the cell under its middle, times the share of its card its painted leaf fills; a game card
// spreads its painted area over the cells under it. A cell's cover is then 1 - exp(-density), the fraction a random
// scatter of that much leaf area hides (the Beer-Lambert law of light through foliage, Monsi and Saeki, "Über den
// Lichtfaktor in den Pflanzengesellschaften und seine Bedeutung für die Stoffproduktion", 1953), so overlapping cards
// are not counted twice. Returns the covered area for each direction. ----
/** The share of a detailed leaf card its painted leaf fills; of a game card, by its picture: a round clump, a spray,
 * a bare crown's twig spray (measured from the painted cells, T-941). */
const DET_FILL = 0.5, CLUMP_FILL = 0.5, SPRAY_FILL = 0.32, NEEDLE_FILL = 0.22, TWIG_FILL = 0.15;
/** How much of a flower card its painted head fills, by the head's form (the same forms the adapter paints). */
const headFill = (r: Recipe) => { const fo = r.foliage; return (fo.panicles ?? 0) <= 0 ? 0.4 : (fo.panicleLength ?? 0.1) < 0.06 ? 0.45 : ({ spike: 0.28, cone: 0.42, dome: 0.55, corymb: 0.55 } as Record<string, number>)[fo.panicleShape ?? 'cone'] ?? 0.42; };
/** Game cover against detailed cover, leaves and flowers (measured on the silhouettes, T-941). */
const COVER_K = 1.08, FLOWER_K = 0.6;
/** Flower and fruit cards as a share of the cards, by their share of the points, scaled. */
const FLOWER_CARDS = 1;
const COVER_GRID = 48;
type Splat = (c: V3, n: V3, alpha: number) => void;
type CardSplat = (c: V3, hx: number, hy: number, fill: number) => void;
function coverOf(views: number[], B: { min: V3 | number[]; max: V3 | number[] }, fill: (splat: Splat, card: CardSplat) => void): number[] {
  const ext = Math.max(B.max[0] - B.min[0], B.max[1] - B.min[1], B.max[2] - B.min[2], 1e-3), G = COVER_GRID, cell = ext * 1.3 / G, c2 = cell * cell;
  const cx = (B.min[0] + B.max[0]) / 2, cz = (B.min[2] + B.max[2]) / 2, y0 = B.min[1] - ext * 0.15;
  return views.map((a) => {
    const ca = Math.cos(a), sa = Math.sin(a), dx = -sa, dz = ca, d = new Float64Array(G * G);
    const iu = (p: V3) => Math.floor(((p[0] - cx) * ca + (p[2] - cz) * sa) / cell + G / 2), iv = (y: number) => Math.floor((y - y0) / cell);
    const add = (i: number, j: number, v: number) => { if (i >= 0 && i < G && j >= 0 && j < G) d[j * G + i] += v; };
    fill((c, n, alpha) => add(iu(c), iv(c[1]), 0.5 * Math.abs(n[0] * dx + n[2] * dz) * alpha / c2), (c, hx, hy, cf) => {
      const e = Math.sqrt(hx * hy) * 0.85, A = 4 * hx * hy * cf, u = ((c[0] - cx) * ca + (c[2] - cz) * sa) / cell + G / 2, v = (c[1] - y0) / cell, r = e / cell;
      const i0 = Math.ceil(u - r - 0.5), i1 = Math.floor(u + r - 0.5), j0 = Math.ceil(v - r - 0.5), j1 = Math.floor(v + r - 0.5);
      if (i1 < i0 || j1 < j0) { add(Math.floor(u), Math.floor(v), A / c2); return; }
      const per = A / ((i1 - i0 + 1) * (j1 - j0 + 1) * c2);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) add(i, j, per);
    });
    let s = 0;
    for (let k = 0; k < d.length; k++) if (d[k] > 0) s += (1 - Math.exp(-d[k])) * c2;
    return s;
  });
}

/** One card's own data, gathered from the points it covers: occlusion, bend weight, phase, the way it runs (unit), its
 * spread along that way and across it (squared), and the share of its points that are flowers or fruit. */
interface CardInfo { occ: number; bend: number; phase: number; dir: V3; along: number; across: number; petal: number }

function growHigh(r: Recipe, level: GameLevel, from?: PlantGeometry, bakeOpt?: GameBakeOptions, farBudget?: number): GameGeometry {
  const own = level === 'far' && farBudget && farBudget > 0 ? Math.floor(farBudget) : 0;
  const L = own ? farLevel(own) : HIGH[level], full = from ?? grow({ ...r, detail: 1 });
  const rng = createRandom(r.seed, 'game-high');
  const leaves = full.parts.leaves, top = Math.max(0.05, full.bounds.max[1]), H = Math.max(0.05, full.bounds.max[1] - full.bounds.min[1]);
  const st = r.structure as { flare?: number; fallen?: number };
  const cap = gameBudget(r), target = own || Math.floor((level === 'near' ? cap.near : cap.far) * 0.9);
  const barkTris = (full.parts.bark?.indices.length ?? 0) / 3, leafTris = (leaves?.indices.length ?? 0) / 3;
  const bare = leafTris < 0.25 * barkTris;

  // ---- the stems, and the tubes drawn from them ----
  const stems = full.parts.bark ? barkStems(full.parts.bark, H) : [];
  const bk = builder(false, toneHigh);
  const T0 = stems[0], R0 = T0?.r0 ?? 0.1, scars: [number, number, number][] = [];
  const trunkLen = T0?.len ?? H, upright = T0 ? (T0.c[T0.c.length - 1][1] - T0.c[0][1]) / (T0.len || 1) > 0.7 : true;
  const cross = (u: V3, v: V3): V3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const tTop = T0 ? Math.max(...T0.c.map((c) => c[1])) : top;
  /** Which stems a level draws, how round and in how many rings, within its share of the triangles: the most visible
   * first, a stem that does not fit passed over for smaller ones. */
  const plan = (Lp: typeof L, budget: number) => {
    let left = budget;
    const list: { s: GStem; sides: number; m: number; trunkish: boolean }[] = [];
    // (T-941: after the trunk, the upright stems that reach down to the ground, a banyan's aerial roots or a
    // mangrove's stilts, up to 16 near and 4 far, as they define the tree's outline; then the rest by size)
    const props = stems.slice(1).filter((s) => s.minY < full.bounds.min[1] + 0.05 * H && Math.abs(s.c[s.c.length - 1][1] - s.c[0][1]) > 0.5 * s.len && s.len > 0.15 * H).slice(0, Lp === HIGH.near ? 16 : 4);
    const order = stems.length ? [stems[0], ...props, ...stems.slice(1).filter((s) => !props.includes(s))] : [];
    for (let si = 0; si < order.length && left >= 6; si++) {
      const s = order[si], trunkish = si === 0 || (s.r0 > 0.55 * R0 && s.minY < 0.3 * H);
      // (too thin to see, or a stub as wide as it is long: a collar's skirt read as a stem of its own)
      if (!trunkish && (s.r0 < H / 3000 || s.r0 > 0.3 * s.len)) continue;
      let sides = trunkish ? Lp.trunkSides : s.r0 > 0.35 * R0 ? Lp.limbSides[0] : s.r0 > 0.15 * R0 ? Lp.limbSides[1] : Lp.limbSides[2];
      let m = Math.min(s.c.length, trunkish ? Lp.trunkRings : clamp(2 + Math.round(s.len / H * 8), 2, Lp.limbRings));
      let cost = 2 * sides * (m - 1);
      // (the trunk is always drawn: in fewer rings, then fewer sides, until it fits)
      if (si === 0) while (cost > left && (m > 2 || sides > 3)) { if (m > 2) m--; else sides--; cost = 2 * sides * (m - 1); }
      if (cost > left) continue;
      left -= cost;
      list.push({ s, sides, m, trunkish });
    }
    return { list, used: budget - left };
  };
  const shareOf = (Lp: typeof L) => (bare ? Lp.bareShare : Lp.barkShare);
  const nearTarget = Math.floor(cap.near * 0.9), nearPlan = plan(HIGH.near, Math.floor(nearTarget * shareOf(HIGH.near)));
  // (a bare crown's twig cards come from the stems near does not draw, at both levels, so far's cards merge near's)
  const nearDrawn = new Set(nearPlan.list.map((d) => d.s));
  // ---- the points the cards cover: leaves, flowers and fruit; on a bare crown its undrawn stems too ----
  const pts: V3[] = [], occ: number[] = [], bend: number[] = [], ph: number[] = [], petal: number[] = [];
  let turn = 0, brown = 0, fresh = 0, nl = 0;
  const take = (m: MeshData | undefined, most: number, isPetal: number, season: boolean) => {
    if (!m) return;
    const nv = m.positions.length / 3, step = Math.max(1, Math.floor(nv / most));
    for (let i = 0; i < nv; i += step) {
      pts.push([m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]); occ.push(m.occlusion[i]); bend.push(m.wind[i * 4 + 1]); ph.push(m.wind[i * 4 + 2]); petal.push(isPetal);
      if (season) { const code = Math.floor(m.tint?.[i] ?? 0); turn += (code % 32) / 31; brown += (Math.floor(code / 32) % 32) / 31; fresh += (Math.floor(code / 1024) % 32) / 31; nl++; }
    }
  };
  take(leaves, bare ? 600 : 8000, 0, true);
  if (!(st.fallen ?? 0)) take(full.parts.petals, bare ? 1500 : 2000, 1, false);
  // (the flowers' and fruit's mean tint: 0 the petal colour, 1 the centre colour, which fruit and berries wear)
  let petalTint = 0;
  const pm = full.parts.petals;
  if (pm?.tint && !(st.fallen ?? 0)) { for (let i = 0; i < pm.tint.length; i++) petalTint += pm.tint[i] % 1 > 0.5 || pm.tint[i] >= 1 ? 1 : 0; petalTint /= Math.max(1, pm.tint.length); }
  if (bare) {
    const twig: number[] = [];
    // (only the fine stems: a snag's broken stubs are not twigs, T-941)
    stems.forEach((s, k) => { if (!nearDrawn.has(s) && s.r0 < 0.15 * R0) twig.push(k); });
    let total = 0;
    for (const k of twig) total += stems[k].c.length;
    const step = Math.max(1, total / 6000);
    let acc = 0;
    for (const k of twig) { const s = stems[k]; for (let j = 0; j < s.c.length; j++) { acc += 1; if (acc >= step) { acc -= step; pts.push(s.c[j]); occ.push(s.occ[j]); bend.push(s.bend[j]); ph.push(s.phase); petal.push(0); } } }
  }
  const np = Math.max(1, nl);
  const ys = pts.map((p) => p[1]);
  const base = quantile(ys, 0.02), ctop = Math.max(base + 0.1, ...ys);
  const centre: V3 = [0, 0, 0];
  for (const p of pts) for (let a = 0; a < 3; a++) centre[a] += p[a] / Math.max(1, pts.length);
  const radius = Math.max(0.1, quantile(pts.map((p) => Math.hypot(p[0] - centre[0], p[2] - centre[2])), 0.95));
  const upOf = (y: number) => clamp((y - base) / (ctop - base), 0, 1);

  // ---- the cards: near's clusters always (far merges them) ----
  const nearCards = Math.max(1, Math.floor(Math.min(pts.length / 3, (nearTarget - nearPlan.used) / 2)));
  // (far: as many cards as near's in proportion, at most its share; the rest to its bark, so a crown with few or no
  // cards of its own, a dead tree, keeps more of its limbs far off)
  const myPlan = level === 'near' ? nearPlan : plan(L, target - 2 * Math.min(Math.floor(target * (1 - shareOf(L)) / 2), Math.ceil(nearCards * target / nearTarget)));
  const myCards = Math.max(1, Math.floor((target - myPlan.used) / 2));

  // (a branch scar on the trunk's bark picture where a drawn limb leaves it, on an upright trunk; near's limbs at both levels, so near and far share one bark picture, T-941)
  for (const { s } of nearPlan.list) {
    if (s !== T0 && T0 && upright && s.c[0][1] < tTop) {
      const j = T0.c.reduce((bj, c, k) => (Math.abs(c[1] - s.c[0][1]) < Math.abs(T0.c[bj][1] - s.c[0][1]) ? k : bj), 0), A = T0.c[j];
      if (Math.hypot(s.c[0][0] - A[0], s.c[0][2] - A[2]) < T0.r[j] * 2.5 + 0.05 && scars.length < 24)
        scars.push([((Math.atan2(s.c[1][0] - A[0], s.c[1][2] - A[2]) / (2 * Math.PI)) + 1) % 1, clamp(s.c[0][1] / tTop, 0, 1), clamp(s.r0 * 2.2 / tTop, 0, 0.2)]);
    }
  }
  // ---- the tubes ----
  // (T-954, a baked far form: each vertex's detailed ring, for the adapter's bark bake)
  const bakedFar = level === 'far' && !!bakeOpt, src: number[] = [];
  for (const { s, sides, m, trunkish } of myPlan.list) {
    // (the rings: evenly through the slices, both ends kept)
    let pick = Array.from({ length: m }, (_, k) => Math.round(k * (s.c.length - 1) / (m - 1)));
    // (T-954, a baked far form's trunk: its second ring where the root flare ends, so the foot flares and the bole
    // above it tapers as the detailed trunk does, in place of one cone from the flared foot to a quarter of the way up)
    if (bakedFar && s === T0 && upright && m >= 4) {
      const jf = s.c.findIndex((c) => c[1] > s.c[0][1] + Math.max(0.6, 0.06 * H));
      if (jf > 0 && jf < pick[1]) pick = [0, ...Array.from({ length: m - 1 }, (_, k) => Math.round(jf + k * (s.c.length - 1 - jf) / (m - 2)))];
    }
    // (each ring's centre kept inside the detailed bark's box: the ends carried out above may not pass the ground)
    const BB = full.bounds;
    const ring = pick.map((j) => ({ c: [0, 1, 2].map((a) => clamp(s.c[j][a], BB.min[a], BB.max[a])) as V3, r: Math.max(H / 4000, s.r[j]), occ: s.occ[j], bend: s.bend[j] }));
    if (trunkish && s === T0 && upright) {
      // (the root flare as the recipe's flare: no wider at the foot than the girth a little way up, times 1 + flare)
      const ref = s.r[s.c.findIndex((c) => c[1] > s.c[0][1] + Math.max(0.6, 0.06 * H))] ?? s.r0;
      // (T-954, a baked far form: the foot as wide as the detailed foot's own ring, buttresses and all, as its baked bark
      // is the detailed bark there; the cap left an ancient oak's foot half as wide as the detailed one)
      if (!bakedFar) for (const g of ring) { const t = clamp((g.c[1] - s.c[0][1]) / Math.max(0.6, 0.06 * H), 0, 1); g.r = Math.min(g.r, ref * (1 + (st.flare ?? 0.3) * 0.7 * (1 - t) ** 2)); }
      ring[0].c = [ring[0].c[0], Math.min(ring[0].c[1], s.minY), ring[0].c[2]];
    }
    const first = bk.count();
    let along = 0;
    for (let i = 0; i < ring.length; i++) {
      const g = ring[i], pv = ring[Math.max(0, i - 1)], nx = ring[Math.min(ring.length - 1, i + 1)];
      if (i) along += Math.hypot(g.c[0] - pv.c[0], g.c[1] - pv.c[1], g.c[2] - pv.c[2]);
      let t: V3 = [nx.c[0] - pv.c[0], nx.c[1] - pv.c[1], nx.c[2] - pv.c[2]];
      const tl = Math.hypot(...t) || 1; t = [t[0] / tl, t[1] / tl, t[2] / tl];
      let bx = cross(Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], t);
      const bl = Math.hypot(...bx) || 1; bx = [bx[0] / bl, bx[1] / bl, bx[2] / bl];
      const by = cross(t, bx), v = trunkish ? along / trunkLen : 0.3 + along / trunkLen;
      // (the detailed bark's occlusion as a shade: open bark full, the deepest about half)
      const shade = 0.5 + 0.5 * clamp(g.occ, 0, 1);
      for (let j = 0; j <= sides; j++) {
        const an = (j / sides) * Math.PI * 2, cs = Math.cos(an), sn = Math.sin(an);
        const nn: V3 = [bx[0] * cs + by[0] * sn, bx[1] * cs + by[1] * sn, bx[2] * cs + by[2] * sn];
        bk.vertex([g.c[0] + nn[0] * g.r, g.c[1] + nn[1] * g.r, g.c[2] + nn[2] * g.r], nn, j / sides, v, [clamp(g.c[1] / top, 0, 1), g.bend, s.phase, 0], shade);
        if (bakedFar) src.push(s.ring[pick[i]] ?? -1);
      }
    }
    for (let i = 0; i < ring.length - 1; i++) for (let j = 0; j < sides; j++) {
      const a = first + i * (sides + 1) + j, b2 = a + sides + 1;
      bk.tri(a, a + 1, b2); bk.tri(a + 1, b2 + 1, b2);
    }
  }


  // ---- a fallen tree's root plate (T-941): the detailed plate (its petals part, a solid of soil and roots) as an
  // upright disc across its own widest horizontal way and its height, both faces, twelve round ----
  const plate = (st.fallen ?? 0) ? full.parts.petals : undefined, B0y = full.bounds.min[1];
  if (plate && plate.positions.length >= 9) {
    const Q = plate.positions, n = Q.length / 3;
    let mx = 0, my = 0, mz = 0;
    for (let i = 0; i < n; i++) { mx += Q[i * 3] / n; my += Q[i * 3 + 1] / n; mz += Q[i * 3 + 2] / n; }
    let sxx = 0, sxz = 0, szz = 0;
    for (let i = 0; i < n; i++) { const dx = Q[i * 3] - mx, dz = Q[i * 3 + 2] - mz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
    const an = 0.5 * Math.atan2(2 * sxz, sxx - szz), ax: V3 = [Math.cos(an), 0, Math.sin(an)], nz: V3 = [-ax[2], 0, ax[0]];
    let ra = 0, rb = 0;
    for (let i = 0; i < n; i++) { ra = Math.max(ra, Math.abs((Q[i * 3] - mx) * ax[0] + (Q[i * 3 + 2] - mz) * ax[2])); rb = Math.max(rb, Math.abs(Q[i * 3 + 1] - my)); }
    for (const side of [1, -1]) {
      const first = bk.count(), N = 12, nn: V3 = [nz[0] * side, 0, nz[2] * side];
      bk.vertex([mx, my, mz], nn, 0.5, 0.02, [clamp(my / top, 0, 1), 0, 0, 0], 0.6);
      if (bakedFar) for (let j = 0; j <= N + 1; j++) src.push(-1);
      for (let j = 0; j <= N; j++) { const t = (j / N) * Math.PI * 2; bk.vertex([mx + ax[0] * Math.cos(t) * ra, Math.max(B0y, my + Math.sin(t) * rb), mz + ax[2] * Math.cos(t) * ra], nn, j / N, 0.06, [0, 0, 0, 0], 0.45); }
      for (let j = 0; j < N; j++) side > 0 ? bk.tri(first, first + 1 + j, first + 2 + j) : bk.tri(first, first + 2 + j, first + 1 + j);
    }
  }

  // ---- the cards, T-941: leaves (or a bare crown's twigs) and flowers and fruit clustered apart, each card sized so
  // its class covers what the detailed plant's covers (see coverOf), far sized to cover what near covers ----
  const lv = builder(!bakeOpt, toneHigh), reachBox: [V3, number][] = [];
  const along: number[] = [], lvOcc: number[] = [];
  const B = full.bounds, sl = [0, 1, 2].map((a) => 0.01 + 0.015 * (B.max[a] - B.min[a]));
  const span = Math.max(radius, 0.5 * (ctop - base));
  const weep = clamp((r.structure as { weep?: number }).weep ?? 0, 0, 1), needle = isNeedle(r.foliage.leafShape);
  const views = [0, Math.PI / 2, Math.PI / 4];
  // (the detailed plant's own cover, by class)
  const detCover = (m: MeshData | undefined, alpha: number) => (m ? coverOf(views, B, (splat) => {
    const P = m.positions, I = m.indices;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b2 = I[t + 1] * 3, c2 = I[t + 2] * 3;
      const u = [P[b2] - P[a], P[b2 + 1] - P[a + 1], P[b2 + 2] - P[a + 2]], v = [P[c2] - P[a], P[c2 + 1] - P[a + 1], P[c2 + 2] - P[a + 2]];
      splat([(P[a] + P[b2] + P[c2]) / 3, (P[a + 1] + P[b2 + 1] + P[c2 + 1]) / 3, (P[a + 2] + P[b2 + 2] + P[c2 + 2]) / 3], [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], alpha);
    }
  }) : null);
  const cls = (want: (i: number) => boolean) => { const ix: number[] = []; for (let i = 0; i < pts.length; i++) if (want(i)) ix.push(i); return ix; };
  const leafIx = cls((i) => !petal[i]), flowerIx = cls((i) => petal[i] > 0);
  const flowerShare = flowerIx.length && leafIx.length ? clamp(FLOWER_CARDS * flowerIx.length / pts.length, 0.05, 0.7) : flowerIx.length ? 1 : 0;
  const kNear = Math.max(1, nearCards), kMy = Math.max(1, myCards);
  const leafCover = bare ? null : detCover(leaves, DET_FILL), flowerCover = detCover((st.fallen ?? 0) ? undefined : full.parts.petals, 1);
  let flowerCards = 0;
  const makeCards = (ix: number[], nK: number, mK: number, flower: boolean, target?: number[] | null) => {
    if (!ix.length) return;
    const P = ix.map((i) => pts[i]), OCC = ix.map((i) => occ[i]), BEND = ix.map((i) => bend[i]), PH = ix.map((i) => ph[i]);
    const cr = rng.fork(`card-${level}-${flower ? 'f' : 'l'}`);
    // (a weeping crown clustered in a space squeezed upright, so its clusters run down the hanging shoots)
    const wy = flower ? 1 : 1 / (1 + 2 * weep);
    const nearCl = kmeans(P.map((p) => [p[0], p[1] * wy, p[2]] as V3), Math.min(nK, Math.ceil(P.length / 3)), rng.fork(flower ? 'flower-cards' : 'cards'), 4);
    nearCl.ctr.forEach((c) => { c[1] /= wy; });
    const info = (cl: ReturnType<typeof kmeans>): CardInfo[] => {
      const K = cl.ctr.length, A = new Float64Array(K * 12);
      for (let i = 0; i < P.length; i++) {
        const k = cl.of[i], o = k * 12, p = P[i], b = BEND[i];
        A[o] += OCC[i]; A[o + 8] = Math.max(A[o + 8], OCC[i]); A[o + 1] += b; A[o + 2] += b * b; A[o + 3] += b * p[0]; A[o + 4] += b * p[1]; A[o + 5] += b * p[2];
        if (!A[o + 7]) A[o + 7] = PH[i] + 1e-6;
      }
      return cl.ctr.map((c, k) => {
        const o = k * 12, n = Math.max(1, cl.count[k]), mb = A[o + 1] / n, vb = A[o + 2] / n - mb * mb;
        let dir: V3 = [A[o + 3] / n - mb * c[0], A[o + 4] / n - mb * c[1], A[o + 5] / n - mb * c[2]];
        const dl = Math.hypot(...dir);
        // (too little change of bend across the card to say: out from the crown's middle, and up)
        if (flower || vb < 1e-5 || dl < 1e-4) dir = flower ? [0, 1, 0] : [c[0] - centre[0], Math.max(0.3, c[1] - centre[1]), c[2] - centre[2]];
        const l2 = Math.hypot(...dir) || 1;
        // (the occlusion mostly its most open leaf's: what shows of a cluster is its outside)
        return { occ: 0.25 * A[o] / n + 0.75 * A[o + 8], bend: mb, phase: A[o + 7], dir: [dir[0] / l2, dir[1] / l2, dir[2] / l2] as V3, along: 0, across: 0, petal: flower ? 1 : 0 };
      });
    };
    const spreadAlong = (cl: ReturnType<typeof kmeans>, ci: CardInfo[]) => {
      const K = cl.ctr.length, a = new Float64Array(K), t = new Float64Array(K);
      for (let i = 0; i < P.length; i++) {
        const k = cl.of[i], c = cl.ctr[k], d = ci[k].dir, e: V3 = [P[i][0] - c[0], P[i][1] - c[1], P[i][2] - c[2]], x = e[0] * d[0] + e[1] * d[1] + e[2] * d[2];
        a[k] += x * x; t[k] += e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
      }
      ci.forEach((x, k) => { const n = Math.max(1, cl.count[k]); x.along = a[k] / n; x.across = Math.max(0, t[k] - a[k]) / n / 2; });
    };
    const maxAspect = 2.2 + 1.8 * weep;
    const aspectOf = (x: CardInfo) => clamp(Math.sqrt(x.along / Math.max(1e-6, x.across)), 1, maxAspect);
    const nearInfo = info(nearCl);
    spreadAlong(nearCl, nearInfo);
    const nnOf = (c: ReturnType<typeof kmeans>) => c.ctr.map((p, k) => { let d = Infinity; c.ctr.forEach((o, j) => { if (j !== k && c.count[j]) d = Math.min(d, (o[0] - p[0]) ** 2 + (o[1] - p[1]) ** 2 + (o[2] - p[2]) ** 2); }); return Number.isFinite(d) ? Math.sqrt(d) : span * 0.2; });
    /** Each card's resting shape before the cover is fitted: centre, half-sizes, whether a spray. */
    const shapes = (cl: ReturnType<typeof kmeans>, ci: CardInfo[], Lp: typeof L, sprayOf: (k: number) => boolean) => {
      const nn = nnOf(cl);
      return cl.ctr.map((c, k) => {
        if (!cl.count[k]) return null;
        const h = clamp(Math.max(Math.sqrt(cl.spread[k] / cl.count[k]) * Lp.grow, cl.reach[k] * 0.8, nn[k] * Lp.nn), span * 0.02, span * 0.5);
        const spray = !flower && (bare || sprayOf(k)), as = spray ? aspectOf(ci[k]) : flower && /spike|cone/.test(r.foliage.panicleShape ?? 'cone') && (r.foliage.panicles ?? 0) > 0 ? 1.6 : 1;
        return { c, hx: h / Math.sqrt(as), hy: h * Math.sqrt(as), spray, fill: flower ? headFill(r) : bare ? TWIG_FILL : spray ? (needle ? NEEDLE_FILL : SPRAY_FILL) : (needle ? NEEDLE_FILL * 1.3 : CLUMP_FILL) };
      });
    };
    const sprayNear = (k: number) => { const c = nearCl.ctr[k]; return aspectOf(nearInfo[k]) > 1.35 || Math.hypot(c[0] - centre[0], c[2] - centre[2]) / radius > 0.75 || upOf(c[1]) > 0.92; };
    const gameCover = (sh: ({ c: V3; hx: number; hy: number; fill: number } | null)[], s: number) => coverOf(views, B, (_s, card) => { for (const x of sh) if (x) card(x.c, x.hx * s, x.hy * s, x.fill); });
    /** The scale that brings a set of cards' cover to `want` (bisection; cover grows with size). */
    const fit = (sh: ({ c: V3; hx: number; hy: number; fill: number } | null)[], want: number[], k: number) => {
      let lo = 0.6, hi = 12;
      for (let it = 0; it < 12; it++) { const m = Math.sqrt(lo * hi), g = gameCover(sh, m); if (g.reduce((a, v) => a + v, 0) < k * want.reduce((a, v) => a + v, 0)) lo = m; else hi = m; }
      return Math.sqrt(lo * hi);
    };
    const nearShapes = shapes(nearCl, nearInfo, HIGH.near, sprayNear);
    const sNear = target ? fit(nearShapes, target, flower ? FLOWER_K : COVER_K) : 1;
    let cl = nearCl, ci = nearInfo, sh = nearShapes, sMy = sNear;
    if (level === 'far') {
      const keep = nearCl.ctr.map((_, k) => k).filter((k) => nearCl.count[k] > 0);
      // (a conifer's merge keeps to its tiers: height counted double, so cards do not bridge the gaps between boughs)
      const wf = needle && !flower ? 2 : 1;
      const m = kmeans(keep.map((k) => [nearCl.ctr[k][0], nearCl.ctr[k][1] * wf, nearCl.ctr[k][2]] as V3), Math.min(mK, keep.length), rng.fork(flower ? 'flower-merge' : 'merge'), 6, keep.map((k) => nearCl.count[k]),
        { spread: keep.map((k) => nearCl.spread[k] / nearCl.count[k]), reach: keep.map((k) => nearCl.reach[k]) });
      m.ctr.forEach((c) => { c[1] /= wf; });
      const K = m.ctr.length, W = new Float64Array(K * 11), members: number[][] = [];
      keep.forEach((k, i) => {
        const j = m.of[i], o = j * 11, w = nearCl.count[k], x = nearInfo[k], c = nearCl.ctr[k], e: V3 = [c[0] - m.ctr[j][0], c[1] - m.ctr[j][1], c[2] - m.ctr[j][2]];
        W[o] += w * x.occ; W[o + 1] += w * x.bend; W[o + 2] += w * x.dir[0]; W[o + 3] += w * x.dir[1]; W[o + 4] += w * x.dir[2]; W[o + 6] += w;
        if (!W[o + 7]) W[o + 7] = x.phase;
        W[o + 8] += w * (x.along + x.across * 2); W[o + 9] += w * (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]); W[o + 10] += w * x.along;
        (members[j] ??= []).push(k);
      });
      ci = m.ctr.map((_, j) => {
        const o = j * 11, w = Math.max(1e-9, W[o + 6]), dl = Math.hypot(W[o + 2], W[o + 3], W[o + 4]) || 1, tot = (W[o + 8] + W[o + 9]) / w, al = Math.min(tot, W[o + 10] / w + W[o + 9] / w / 3);
        return { occ: W[o] / w, bend: W[o + 1] / w, phase: W[o + 7], dir: [W[o + 2] / dl, W[o + 3] / dl, W[o + 4] / dl] as V3, along: al, across: Math.max(0, tot - al) / 2, petal: flower ? 1 : 0 };
      });
      cl = m;
      // (a far card is a spray where most of the near cards it takes in were; far fitted to near's own cover)
      sh = shapes(m, ci, L, (j) => (members[j] ?? []).filter(sprayNear).length * 2 > (members[j] ?? []).length);
      sMy = fit(sh, gameCover(nearShapes, sNear), 1);
    }
    for (let k = 0; k < cl.ctr.length; k++) {
      const x = ci[k], s0 = sh[k];
      if (!s0) continue;
      let c = s0.c;
      const j = cr.range(0.92, 1.08), spray = s0.spray;
      let hx = s0.hx * sMy * j, hy = s0.hy * sMy * j;
      // (a flower or fruit card no larger than the detailed head or bunch it stands for, so far keeps heads, not blobs)
      if (flower) { const q = Math.min(1, headMax / Math.max(hx, hy)); hx *= q; hy *= q; }
      const up = upOf(c[1]);
      // (a card turned to the eye reaches 0.85 of its longer half-size from its centre every way: kept inside the
      // detailed tree's box, so the outline holds, and what still stands out moved in)
      const e0 = Math.max(hx, hy);
      let e = e0;
      for (let a = 0; a < 3; a++) e = Math.min(e, Math.max(e0 * 0.6, (c[a] - B.min[a] + sl[a]) / 0.85), Math.max(e0 * 0.6, (B.max[a] + sl[a] - c[a]) / 0.85));
      hx *= e / e0; hy *= e / e0;
      const c0 = c;
      c = [0, 1, 2].map((a) => { const lo = B.min[a] - sl[a] + 0.85 * e, hi = B.max[a] + sl[a] - 0.85 * e; return lo > hi ? (B.min[a] + B.max[a]) / 2 : clamp(c0[a], lo, hi); }) as V3;
      // (its resting face: out from the crown's middle, tipped up on the top; its long side along the leaves' way)
      const f: V3 = [c[0] - centre[0], 0, c[2] - centre[2]], fo = Math.hypot(f[0], f[2]) || 1;
      f[0] = f[0] / fo * (1 - up * 0.6); f[1] = 0.25 + up * 0.8; f[2] = f[2] / fo * (1 - up * 0.6);
      const fl = Math.hypot(...f); f[0] /= fl; f[1] /= fl; f[2] /= fl;
      const way: V3 = spray ? x.dir : [0, 1, 0], wf2 = way[0] * f[0] + way[1] * f[1] + way[2] * f[2];
      let upv: V3 = [way[0] - f[0] * wf2, way[1] - f[1] * wf2, way[2] - f[2] * wf2];
      const ul = Math.hypot(...upv);
      upv = ul > 1e-3 ? [upv[0] / ul, upv[1] / ul, upv[2] / ul] : [0, 1, 0];
      const right = cross(upv, f);
      const roll = spray || flower ? cr.range(-0.15, 0.15) : cr.range(-0.6, 0.6), cs = Math.cos(roll), sn = Math.sin(roll);
      // (cells 0, 1 round clumps inside the crown; 2 (and 3 without flowers) sprays: long cards, the outline and the
      // top; 3 a flower head or a bunch of fruit where the plant has them)
      const cell = flower ? 3 : spray ? (flowerIx.length ? 2 : 2 + cr.int(0, 1)) : cr.int(0, 1), cu = (cell & 1) * 0.5, cv = (cell >> 1) * 0.5;
      if (flower) flowerCards++;
      reachBox.push([c, Math.max(hx, hy)]);
      const first = lv.count(), tone = cr.range(0.9, 1.08);
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const px = (sx * cs - sy * sn) * hx, py = (sx * sn + sy * cs) * hy;
        const p: V3 = [c[0] + right[0] * px + upv[0] * py, c[1] + right[1] * px + upv[1] * py, c[2] + right[2] * px + upv[2] * py];
        const n: V3 = [p[0] - centre[0], (p[1] - (base + ctop) / 2) * 0.6 + radius * 0.6, p[2] - centre[2]];
        const nl2 = Math.hypot(...n) || 1;
        lv.vertex(p, [n[0] / nl2 * 0.85 + f[0] * 0.15, n[1] / nl2 * 0.85 + f[1] * 0.15, n[2] / nl2 * 0.85 + f[2] * 0.15],
          cu + (sx + 1) * 0.25, cv + (sy + 1) * 0.25, [clamp(p[1] / top, 0, 1), clamp(x.bend, 0.15, 1), x.phase, bare ? 0.15 : 0.6 + 0.4 * (sy + 1) / 2], tone * (sy < 0 ? 0.94 : 1), c, [px, py]);
        along.push(...(spray ? x.dir : [0, 1, 0]));
      }
      lv.tri(first, first + 1, first + 2); lv.tri(first, first + 2, first + 3);
      // (the detailed tier's occlusion on all four corners: the adapter darkens the card's sky and sun light by it)
      for (let q = 0; q < 4; q++) lvOcc.push(clamp(x.occ, 0, 1));
    }
  };
  // (the half-size of one detailed flower head or bunch of fruit, metres: a panicle about its length, a short cluster
  // its open flowers, a bunch its berries)
  const fo = r.foliage, fruity = (fo.fruit ?? 0) > 0 && !((fo.panicles ?? 0) > 0);
  const headMax = fruity ? (fo.fruitSize ?? 0.03) * (1 + Math.cbrt(fo.fruitCluster ?? 1)) * 1.2 : Math.max(0.6 * (fo.panicleLength ?? 0.1), 0.012 * (fo.floretSize ?? 1)) + 0.01;
  const fN = Math.round(kNear * flowerShare), fM = Math.round(kMy * flowerShare);
  let bakePlan: GameBakePlan | undefined, bakeTangent: Float32Array | undefined;
  if (bakeOpt) {
    const out = bakedCards({ full, stems, drawn: nearDrawn, R0, bare, fallen: !!(st.fallen ?? 0), weep, level, quadsNear: Math.max(1, Math.floor((nearTarget - nearPlan.used) / 2)), quadsMy: myCards, rng: rng.fork('bake'), o: bakeOpt, top, upOf, centre, mid: (base + ctop) / 2, radius }, lv);
    bakePlan = out.plan; bakeTangent = out.tangent; for (const v of out.occ) lvOcc.push(v);
  } else {
    makeCards(leafIx, kNear - fN, kMy - fM, false, leafCover);
    makeCards(flowerIx, Math.max(1, fN), Math.max(1, fM), true, flowerCover);
  }

  const leavesMesh = lv.build();
  leavesMesh.occlusion = new Float32Array(lvOcc);
  if (!bakeOpt) leavesMesh.along = new Float32Array(along);
  if (bakeTangent) leavesMesh.tangent = bakeTangent;
  const parts = { bark: bk.build(), leaves: leavesMesh };
  if (bakedFar) parts.bark.source = Int32Array.from(src);
  // (the box: the bark, and each card's painted clump turned to the eye, 0.85 of its longer half-size every way; its
  // resting corners, bare of paint, are left out)
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const m of bakeOpt ? [parts.bark, parts.leaves] : [parts.bark]) for (let i = 0; i < m.positions.length; i++) {
    const k = i % 3; if (m.positions[i] < min[k]) min[k] = m.positions[i]; if (m.positions[i] > max[k]) max[k] = m.positions[i];
  }
  for (const [c, h] of reachBox) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], c[k] - 0.85 * h); max[k] = Math.max(max[k], c[k] + 0.85 * h); }
  if (!Number.isFinite(min[0])) { min.fill(0); max.fill(0); }
  const petals = petal.reduce((a, b) => a + b, 0) / Math.max(1, pts.length), leafShare = nl / Math.max(1, pts.length);
  return {
    parts, bounds: { min, max }, stats: { triangles: (parts.bark.indices.length + parts.leaves.indices.length) / 3, vertices: (parts.bark.positions.length + parts.leaves.positions.length) / 3 },
    level, season: { turn: turn / np, brown: brown / np, fresh: fresh / np }, crown: { base, top: ctop, radius }, quality: 'high', scars, trunkTop: tTop,
    look: { bare, petals, leaves: leafShare, flowerCards, petalTint: +petalTint.toFixed(2) }, ...(bakePlan ? { bake: bakePlan } : {}),
  };
}

// ---- baked cards (T-942): each card's picture is the detailed plant's own cluster, drawn by the adapter ----
// growGame with `bake` lays its cards out for a picture baked from the detailed plant (the adapter's bakeGamePlant)
// instead of one painted from the recipe. Every detailed leaf and petal triangle (and, on a bare crown, every fine
// stem's bark triangle) goes to exactly one card's cluster: k-means over the triangles' centres, weighted by their
// area (Lloyd 1957/1982, as above), near; far merges near's clusters, so a far card is the union of the near ones it
// replaces. A cluster's card is a flat quad in a frame of its own: its normal one of a spread of directions round the
// compass (a golden-angle sequence, so from any side about as many cards face the eye as stand edge-on, and the crown's
// outline is not left to edge-on cards), tipped up more toward the top; its long side the cluster's principal axis in
// that plane (Pearson, "On Lines and Planes of Closest Fit to Systems of Points in Space", 1901); its half-sizes the
// cluster's own extent in it. A thick cluster may take a second quad crossed at a right angle (`cross`). Cards do not
// turn to the eye: a baked picture is of a real cluster seen from one side.
// The atlas cannot hold a picture per card, so the cards are grouped by a cheap descriptor (size, aspect, how full,
// flower and twig share, tilt) into a few representatives by k-medoids (Kaufman and Rousseeuw, "Clustering by Means
// of Medoids", 1987; the Lloyd-like alternation of Park and Jun, "A Simple and Fast Algorithm for K-medoids
// Clustering", 2009): each medoid's cluster is baked into a cell, and every card wears its representative's picture
// stretched to its own extent.
/** What growGame's `bake` option sets: pictures in the atlas (near; far's own), and whether thick clusters cross. */
export interface GameBakeOptions { pictures?: number; farPictures?: number; cross?: 'none' | 'thick';
  /** How far the cards' normals tip up, at the crown's foot and its top (sine of the angle; default 0.26 and 0.76). */
  tilt?: [number, number];
  /** The cone of views a picture is the union of (tangent of its half-angle; default 0.4 near, 22 degrees, and 0.6 far,
   * 31 degrees, as far's larger clusters are thicker; measured on six plants, T-942; see GameBakePlan's cone). */
  cone?: number;
  /** T-955, a test: far cards of every crown laid in their cluster's own plane where it is flat (as a weeping crown's are). */
  plane?: boolean }
/** The bake plan: what the adapter draws into each atlas cell, and how the cards map onto them. */
export interface GameBakePlan {
  /** The quads, 14 floats each: centre (3), right (3), up (3), normal (3), half-width, half-height (metres). A quad's
   * picture is the detailed geometry seen along -normal, right to the right and up up, spanning ±half-sizes. */
  quads: Float32Array;
  /** Each quad's cluster; and how far its cluster reaches either side of its plane (metres), for the bake's depth. */
  cluster: Int32Array; depth: Float32Array;
  /** Each quad's picture, and each picture's quad (the medoid it is baked from). */
  picture: Int32Array; pictures: Int32Array;
  /** The atlas: grid × grid cells, `pad` of a cell's width left round each picture (see gameCellRect). */
  grid: number; pad: number;
  /** Each picture is the union of the cluster seen along -normal and along four directions leaning `cone` (a tangent)
   * from it, each projected onto the card's plane: a flat card seen at a slant shows less than the cluster it stands
   * for, which is a volume; drawn so, the card shows about what the cluster shows from a range of views. */
  cone: number;
  /** Per detailed triangle, its cluster at this level (-1: none): the leaves, petals and bark parts. */
  members: { leaves?: Int32Array; petals?: Int32Array; bark?: Int32Array };
}
/** Picture i's rectangle in the atlas, [u0, v0, u1, v1] (v up from the atlas's first row). */
export function gameCellRect(grid: number, pad: number, i: number): [number, number, number, number] {
  const c = i % grid, r = Math.floor(i / grid);
  return [(c + pad) / grid, (r + pad) / grid, (c + 1 - pad) / grid, (r + 1 - pad) / grid];
}
const BAKE_PAD = 1 / 16;

/** k-medoids in a few dimensions (see above): farthest-point starts (the first a seeded pick), Lloyd rounds on the
 * means, then each group's medoid the member nearest its mean, and every point given its nearest medoid. */
function kmedoids(desc: number[][], K: number, rng: Random) {
  const n = desc.length, d2 = (a: number[], b: number[]) => a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0);
  K = Math.max(1, Math.min(K, n));
  const ctr: number[][] = [], near = new Float64Array(n).fill(Infinity);
  let next = rng.int(0, n - 1);
  for (let k = 0; k < K; k++) {
    ctr.push([...desc[next]]);
    let far = -1;
    for (let i = 0; i < n; i++) { near[i] = Math.min(near[i], d2(desc[i], ctr[k])); if (near[i] > far) { far = near[i]; next = i; } }
  }
  const of = new Int32Array(n);
  const assign = (cs: number[][]) => { for (let i = 0; i < n; i++) { let b = 0, bd = Infinity; cs.forEach((c, k) => { const d = d2(desc[i], c); if (d < bd) { bd = d; b = k; } }); of[i] = b; } };
  for (let it = 0; it < 8; it++) {
    assign(ctr);
    const sum = ctr.map((c) => c.map(() => 0)), cnt = new Float64Array(K);
    for (let i = 0; i < n; i++) { cnt[of[i]]++; desc[i].forEach((x, j) => { sum[of[i]][j] += x; }); }
    for (let k = 0; k < K; k++) if (cnt[k]) ctr[k] = sum[k].map((s) => s / cnt[k]);
  }
  assign(ctr);
  const med: number[] = [];
  for (let k = 0; k < K; k++) { let b = -1, bd = Infinity; for (let i = 0; i < n; i++) if (of[i] === k) { const d = d2(desc[i], ctr[k]); if (d < bd) { bd = d; b = i; } } if (b >= 0) med.push(b); }
  const pic = new Int32Array(n);
  for (let i = 0; i < n; i++) { let b = 0, bd = Infinity; med.forEach((m, k) => { const d = d2(desc[i], desc[m]); if (d < bd) { bd = d; b = k; } }); pic[i] = b; }
  return { medoids: Int32Array.from(med), pic };
}

/** What bakedCards needs of growHigh's own reading of the detailed plant. */
interface BakeCtx {
  full: PlantGeometry; stems: GStem[]; drawn: Set<GStem>; R0: number; bare: boolean; fallen: boolean; weep: number;
  level: GameLevel; quadsNear: number; quadsMy: number; rng: Random; o: GameBakeOptions; top: number; upOf: (y: number) => number;
  centre: V3; mid: number; radius: number;
}
/** Lays out the baked cards (see the head of this section) into `lv`, returning the plan and each vertex's occlusion. */
function bakedCards(x: BakeCtx, lv: ReturnType<typeof builder>) {
  const { full, level, rng } = x, cross3 = (u: V3, v: V3): V3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u: V3, v: V3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2], unit = (u: V3): V3 => { const l = Math.hypot(...u) || 1; return [u[0] / l, u[1] / l, u[2] / l]; };
  // (the triangles: part, index, centre, area, unit normal, and whether it steers the clusters or only rides along)
  const parts: [keyof GameBakePlan['members'], MeshData | undefined][] = [['leaves', full.parts.leaves], ['petals', x.fallen ? undefined : full.parts.petals], ['bark', full.parts.bark]];
  // (each bark vertex's stem: -2 on a stem drawn as a tube, -1 on none read back, a fine twig's own geometry)
  const stemOf = new Int32Array(full.parts.bark ? full.parts.bark.positions.length / 3 : 0).fill(-1);
  x.stems.forEach((s, k) => { for (let v = s.v0; v < s.v1; v++) stemOf[v] = x.drawn.has(s) ? -2 : k; });
  const T: { part: number; t: number; c: V3; a: number; n: V3; drive: boolean }[] = [];
  parts.forEach(([name, m], pi) => {
    if (!m) return;
    const P = m.positions, I = m.indices;
    for (let t = 0; t < I.length / 3; t++) {
      const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
      let drive = true;
      if (name === 'bark') { const s = stemOf[a]; if (s === -2) continue; drive = x.bare && (s < 0 || x.stems[s].r0 < 0.15 * x.R0); }
      const A: V3 = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], u: V3 = [P[b * 3] - A[0], P[b * 3 + 1] - A[1], P[b * 3 + 2] - A[2]], v: V3 = [P[c * 3] - A[0], P[c * 3 + 1] - A[1], P[c * 3 + 2] - A[2]];
      const nn = cross3(u, v), ar = Math.hypot(...nn) / 2;
      T.push({ part: pi, t, c: [A[0] + (u[0] + v[0]) / 3, A[1] + (u[1] + v[1]) / 3, A[2] + (u[2] + v[2]) / 3], a: ar, n: unit(nn), drive });
    }
  });
  const D = T.filter((q) => q.drive), members: GameBakePlan['members'] = {};
  parts.forEach(([name, m]) => { if (m) members[name] = new Int32Array(m.indices.length / 3).fill(-1); });
  const crossing = x.o.cross === 'thick', cone = x.o.cone ?? (level === 'near' ? 0.4 : 0.6);
  // (quads to clusters: with crossing, about a third of the clusters take a second quad)
  const kOf = (q: number) => Math.max(1, Math.min(Math.ceil(D.length / 2), Math.floor(crossing ? q / 1.33 : q)));
  // (a weeping crown clustered in a space squeezed upright, so its clusters run down the hanging shoots)
  const wy = 1 / (1 + 2 * x.weep);
  const nearCl = D.length ? kmeans(D.map((q) => [q.c[0], q.c[1] * wy, q.c[2]] as V3), kOf(x.quadsNear), rng.fork('bake-near'), 4, D.map((q) => Math.max(1e-9, q.a))) : null;
  let of = nearCl ? Array.from(nearCl.of) : [], K = nearCl ? nearCl.ctr.length : 0;
  if (nearCl && level === 'far') {
    // (far: near's clusters merged, weighted by their area, so each far card is the union of near cards)
    const keep = nearCl.ctr.map((_, k) => k).filter((k) => nearCl.count[k] > 0), at = new Int32Array(nearCl.ctr.length).fill(-1);
    const m = kmeans(keep.map((k) => [nearCl.ctr[k][0], nearCl.ctr[k][1], nearCl.ctr[k][2]] as V3), Math.min(kOf(x.quadsMy), keep.length), rng.fork('bake-merge'), 6, keep.map((k) => nearCl.count[k]));
    keep.forEach((k, i) => { at[k] = m.of[i]; });
    of = of.map((k) => at[k]); K = m.ctr.length;
  }
  // ---- each cluster's frame, from its own triangles ----
  const S = Array.from({ length: K }, () => ({ w: 0, c: [0, 0, 0] as V3, cov: [0, 0, 0, 0, 0, 0], occ: 0, occMax: 0, bend: 0, phase: -1, petal: 0, bark: 0, tris: [] as number[] }));
  const mesh = (pi: number) => parts[pi][1]!;
  D.forEach((q, i) => {
    const s = S[of[i]], w = Math.max(1e-9, q.a), m = mesh(q.part), v0 = m.indices[q.t * 3];
    s.w += w; s.c[0] += q.c[0] * w; s.c[1] += q.c[1] * w; s.c[2] += q.c[2] * w; s.tris.push(i);
    const o = m.occlusion?.[v0] ?? 1;
    s.occ += o * w; s.occMax = Math.max(s.occMax, o); s.bend += (m.wind?.[v0 * 4 + 1] ?? 0) * w;
    if (s.phase < 0) s.phase = m.wind?.[v0 * 4 + 2] ?? 0;
    if (q.part === 1) s.petal += w; if (q.part === 2) s.bark += w;
  });
  const quads: number[] = [], qCl: number[] = [], qDepth: number[] = [], qInfo: { s: (typeof S)[number]; n: V3; hx: number; hy: number; dens: number }[] = [];
  const frame = (s: (typeof S)[number], k: number, n: V3) => {
    const c = s.c, cv = s.cov;
    // (the principal axis: power iteration on the covariance, from straight up)
    let a: V3 = [0, 1, 0];
    for (let it = 0; it < 16; it++) a = unit([cv[0] * a[0] + cv[1] * a[1] + cv[2] * a[2], cv[1] * a[0] + cv[3] * a[1] + cv[4] * a[2], cv[2] * a[0] + cv[4] * a[1] + cv[5] * a[2]]);
    let up: V3 = [a[0] - n[0] * dot(a, n), a[1] - n[1] * dot(a, n), a[2] - n[2] * dot(a, n)];
    if (Math.hypot(...up) < 0.3) up = [-n[0] * n[1], 1 - n[1] * n[1], -n[2] * n[1]];
    up = unit(up);
    if (up[1] < 0) up = [-up[0], -up[1], -up[2]];
    const right = cross3(up, n);
    // (the extent: every vertex of the cluster's triangles, in the frame)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z = 0, dens = 0;
    for (const i of s.tris) {
      const q = D[i], m = mesh(q.part), P = m.positions;
      dens += q.a * Math.abs(dot(q.n, n));
      for (let j = 0; j < 3; j++) {
        const v = m.indices[q.t * 3 + j] * 3, e: V3 = [P[v] - c[0], P[v + 1] - c[1], P[v + 2] - c[2]], px = dot(e, right), py = dot(e, up), pz = Math.abs(dot(e, n)) * cone;
        x0 = Math.min(x0, px - pz); x1 = Math.max(x1, px + pz); y0 = Math.min(y0, py - pz); y1 = Math.max(y1, py + pz); z = Math.max(z, pz / (cone || 1));
      }
    }
    const hx = Math.max(1e-3, (x1 - x0) / 2), hy = Math.max(1e-3, (y1 - y0) / 2), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const cc: V3 = [c[0] + right[0] * mx + up[0] * my, c[1] + right[1] * mx + up[1] * my, c[2] + right[2] * mx + up[2] * my];
    quads.push(...cc, ...right, ...up, ...n, hx, hy); qCl.push(k); qDepth.push(z * 1.05 + 1e-3);
    qInfo.push({ s, n, hx, hy, dens: dens / (4 * hx * hy) });
    return z / Math.min(hx, hy);
  };
  const thick: [number, number][] = [];
  S.forEach((s, k) => {
    if (!s.w) return;
    s.c = [s.c[0] / s.w, s.c[1] / s.w, s.c[2] / s.w];
    for (const i of s.tris) { const q = D[i], w = Math.max(1e-9, q.a), e = [q.c[0] - s.c[0], q.c[1] - s.c[1], q.c[2] - s.c[2]]; s.cov[0] += w * e[0] * e[0]; s.cov[1] += w * e[0] * e[1]; s.cov[2] += w * e[0] * e[2]; s.cov[3] += w * e[1] * e[1]; s.cov[4] += w * e[1] * e[2]; s.cov[5] += w * e[2] * e[2]; }
    // (the normal: the k-th of a golden-angle sequence round the compass, tipped up 15 to 50 degrees toward the top)
    const tl = x.o.tilt ?? [0.26, 0.76], az = k * 2.39996 + rng.range(-0.2, 0.2), tip = clamp(tl[0] + (tl[1] - tl[0]) * x.upOf(s.c[1]), -0.95, 0.95);
    let n: V3 = [Math.cos(az) * Math.sqrt(1 - tip * tip), tip, Math.sin(az) * Math.sqrt(1 - tip * tip)];
    // (T-954, a weeping crown far off: a cluster that is a flat sheet, a curtain of hanging shoots, gets a card in its
    // own plane, the plane of closest fit (Pearson 1901, above: the normal is the covariance's least axis, found by
    // power iteration on the matrix shifted by its trace so the least axis becomes the greatest), turned to face out of
    // the crown. A flat card standing for a flat cluster shows what the cluster shows from every side; one set across
    // it at a compass angle showed the curtain foreshortened into a dark, see-through slab. Clusters no flatter than
    // a third of their middle spread keep the compass normal)
    // (T-955: `plane`, every crown's flat clusters so, a test of cluster quads in their own plane)
    if ((x.weep > 0 || x.o.plane) && level === 'far') {
      const cv = s.cov, tr = cv[0] + cv[3] + cv[5], A = [tr - cv[0], -cv[1], -cv[2], tr - cv[3], -cv[4], tr - cv[5]];
      let e: V3 = unit([0.31, 0.17, 0.93]);
      for (let it = 0; it < 24; it++) e = unit([A[0] * e[0] + A[1] * e[1] + A[2] * e[2], A[1] * e[0] + A[3] * e[1] + A[4] * e[2], A[2] * e[0] + A[4] * e[1] + A[5] * e[2]]);
      const q = (v: V3) => v[0] * (cv[0] * v[0] + cv[1] * v[1] + cv[2] * v[2]) + v[1] * (cv[1] * v[0] + cv[3] * v[1] + cv[4] * v[2]) + v[2] * (cv[2] * v[0] + cv[4] * v[1] + cv[5] * v[2]);
      let g: V3 = [0, 1, 0];
      for (let it = 0; it < 24; it++) g = unit([cv[0] * g[0] + cv[1] * g[1] + cv[2] * g[2], cv[1] * g[0] + cv[3] * g[1] + cv[4] * g[2], cv[2] * g[0] + cv[4] * g[1] + cv[5] * g[2]]);
      const least = q(e), mid = tr - least - q(g);
      if (least < 0.33 * mid) {
        const o: V3 = [s.c[0] - x.centre[0], 0, s.c[2] - x.centre[2]];
        n = dot(e, o) < 0 ? [-e[0], -e[1], -e[2]] : e;
      }
    }
    thick.push([frame(s, k, n), k]);
  });
  // (a second quad crossed at a right angle about the cluster's up, on the thickest clusters, while quads are left)
  if (crossing) {
    const left = x.quadsMy - qCl.length, ix = new Map(qCl.map((k, q) => [k, q] as [number, number]));
    thick.sort((p, q) => q[0] - p[0] || p[1] - q[1]);
    for (const [, k] of thick.slice(0, Math.max(0, left))) {
      const q = ix.get(k)!;
      frame(S[k], k, unit([quads[q * 14 + 3], quads[q * 14 + 4], quads[q * 14 + 5]]));
    }
  }
  // (every triangle into its cluster; the bark that only rides along to the nearest cluster within reach of it)
  D.forEach((q, i) => { members[parts[q.part][0]]![q.t] = of[i]; });
  // (T-954: a leafy crown's far pictures carry no bark. Its twigs and the limbs not drawn as tubes rode along into the
  // nearest cluster's picture, drawn there in the bark's own unlit colour, with nothing of the crown's shadow that
  // keeps them dark among the detailed leaves; a pale grey line on a dark red or green card, they were the pale
  // slivers all through far crowns (T-954's probes: still there with the tubes hidden and with the cards unlit).
  // A bare crown's twigs are its cards' matter and stay; near is as it was)
  const riders = level === 'far' && !x.bare ? [] : T.filter((q) => !q.drive);
  if (riders.length && K) {
    const ctr = S.map((s) => s.c), g = Math.max(1e-3, quantile(qInfo.map((q) => Math.max(q.hx, q.hy)), 0.9) * 1.2), grid = new Map<string, number[]>();
    S.forEach((s, k) => { if (!s.w) return; const key = s.c.map((v) => Math.floor(v / g)).join(); const l = grid.get(key); if (l) l.push(k); else grid.set(key, [k]); });
    for (const q of riders) {
      const cx = q.c.map((v) => Math.floor(v / g));
      let best = -1, bd = g * g;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (const k of grid.get([cx[0] + dx, cx[1] + dy, cx[2] + dz].join()) ?? []) {
        const d = (q.c[0] - ctr[k][0]) ** 2 + (q.c[1] - ctr[k][1]) ** 2 + (q.c[2] - ctr[k][2]) ** 2;
        if (d < bd || (d === bd && k < best)) { bd = d; best = k; }
      }
      members[parts[q.part][0]]![q.t] = best;
    }
  }
  // ---- the pictures: k-medoids over the quads' descriptors ----
  const NQ = qCl.length, want = level === 'near' ? x.o.pictures ?? 64 : x.o.farPictures ?? 16;
  const desc = qInfo.map((q) => [0.5 * Math.log(q.hx * q.hy), Math.log(q.hy / q.hx), 2 * q.s.petal / q.s.w, 2 * q.s.bark / q.s.w, 0.8 * clamp(q.dens, 0, 2), q.n[1]]);
  const km = NQ ? kmedoids(desc, want, rng.fork('bake-pictures')) : { medoids: new Int32Array(0), pic: new Int32Array(0) };
  const grid = Math.max(1, Math.ceil(Math.sqrt(km.medoids.length)));
  // ---- the cards ----
  const occ: number[] = [], tan: number[] = [], cr = rng.fork('bake-cards');
  for (let q = 0; q < NQ; q++) {
    const Q = quads.slice(q * 14, q * 14 + 14), c = Q.slice(0, 3) as V3, right = Q.slice(3, 6) as V3, up = Q.slice(6, 9) as V3, n = Q.slice(9, 12) as V3;
    // (the card keeps its picture's own proportions, scaled to its own area: a picture stretched one way reads as
    // smeared leaves; the plan keeps the cluster's own extent for the bake)
    const R = km.medoids[km.pic[q]], k = Math.sqrt(Q[12] * Q[13] / Math.max(1e-9, quads[R * 14 + 12] * quads[R * 14 + 13])), hx = quads[R * 14 + 12] * k, hy = quads[R * 14 + 13] * k;
    // (a card that would stand out of the detailed plant's box, its picture's empty margin mostly, is moved in, as the
    // painted cards were (T-941), so the outline holds)
    const BB = full.bounds;
    for (let a = 0; a < 3; a++) {
      const e = Math.abs(right[a]) * hx + Math.abs(up[a]) * hy, sl = 0.01 + 0.015 * (BB.max[a] - BB.min[a]), lo = BB.min[a] - sl + e, hi = BB.max[a] + sl - e;
      c[a] = lo > hi ? (BB.min[a] + BB.max[a]) / 2 : clamp(c[a], lo, hi);
    }
    const s = qInfo[q].s, [u0, v0, u1, v1] = gameCellRect(grid, BAKE_PAD, km.pic[q]), flip = cr.float() < 0.5, tone = cr.range(0.94, 1.06);
    const first = lv.count(), o = clamp(0.25 * s.occ / s.w + 0.75 * s.occMax, 0, 1);
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const p: V3 = [c[0] + right[0] * sx * hx + up[0] * sy * hy, c[1] + right[1] * sx * hx + up[1] * sy * hy, c[2] + right[2] * sx * hx + up[2] * sy * hy];
      // (the card's own normal and right: the baked normal picture is in that frame; a mirrored card's right turned round)
      const u = (flip ? -sx : sx) * 0.5 + 0.5, v = sy * 0.5 + 0.5;
      tan.push(flip ? -right[0] : right[0], flip ? -right[1] : right[1], flip ? -right[2] : right[2], flip ? -1 : 1);
      lv.vertex(p, n, u0 + (u1 - u0) * u, v0 + (v1 - v0) * v,
        [clamp(p[1] / x.top, 0, 1), clamp(s.bend / s.w, 0.15, 1), s.phase, x.bare ? 0.15 : 0.6 + 0.4 * v], tone);
      occ.push(o);
    }
    lv.tri(first, first + 1, first + 2); lv.tri(first, first + 2, first + 3);
  }
  const plan: GameBakePlan = { quads: new Float32Array(quads), cluster: Int32Array.from(qCl), depth: new Float32Array(qDepth), picture: km.pic, pictures: Int32Array.from(km.medoids), grid, pad: BAKE_PAD, cone, members };
  return { plan, occ, tangent: new Float32Array(tan) };
}

// T-947 (a test): the 'leaf' near form, the detailed plant thinned to a triangle budget (game-leaf.ts).
export { growGameLeaf, woodShare, type LeafNearOptions, type LeafNearGeometry, type LeafNearStats, type LeafPartStats } from './game-leaf';
export { leafCardFill, leafFillOf } from './game-leaf'; // (T-949: the leaf card's fill, exact from an atlas or estimated)
export { leafFormOf } from './game-leaf'; // (T-953: a clipped bush's skin first; rosette straps widened, not lengthened)
