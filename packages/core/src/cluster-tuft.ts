// The needles of a conifer tuft card, for the solid leaves of @foliage/core/cluster.
//
// A tufted conifer (foliage.tufts: spruce, fir, pine, larch, cedar...) shows each tuft quad on a cluster cell of the
// leaf atlas, where the painter (packages/three/src/atlas.ts, paintTuftRow) draws one row of needles along a twig. Core
// cannot import the adapter, so the same row is re-derived here, draw for draw from the same random stream (the
// atlas's `leaf-atlas` stream of the recipe's seed, forked per cell), so each solid needle lies exactly on its painted
// needle and its uvs pick up the painted colour. THE TWO MUST AGREE: change both together.
//
// Needles are in card units: x across the card (cell x = 0.5 + x / K, K = max(0.2, leafAspect)), y along it (0 at the
// shoot's base, 1 at its tip); each a capsule from (x0, y0) to (x1, y1), radius r0 at the base and r0 / 4 at the tip.
// The needles' layout follows Farjon, "A Handbook of the World's Conifers" (2010), as the painter's comments say.
import { createRandom, type Random } from './random';
import { shapeRow } from './cluster-leaf';

export interface TuftNeedle { x0: number; y0: number; x1: number; y1: number; r0: number; r1: number }

/** Which tuft row a needle shape paints (atlas.ts needleMode): 0 needles (spruce), 1 pine pairs, 3 flat fir ranks,
 * 4 larch and cedar spur rosettes; -1 for shapes that are not needles, and for scale leaves (2), which are not
 * tufted. */
export function tuftMode(shape: number | string): number {
  const i = shapeRow(shape);
  if (i === 4) return 0;
  if (i === 17 || i === 19 || i === 20) return i - 16;
  return -1;
}

const RAD = Math.PI / 180;
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** The painted row of needles of atlas cell (cx, cy) (paintTuftRow's needles, the twig left out). */
export function tuftRow(seed: number, cell: number, mode: number, aspect: number): TuftNeedle[] {
  const r = createRandom(seed >>> 0, 'leaf-atlas').fork(`cluster${cell}`);
  return tuftNeedles(r, mode, aspect);
}

function tuftNeedles(r: Random, mode: number, aspect: number): TuftNeedle[] {
  const K = Math.max(0.2, aspect), reach = 0.47 * K, out: TuftNeedle[] = [];
  r.range(-0.01, 0.01); // (the twig's lean: drawn first by the painter)
  const put = (x0: number, y0: number, a: number, l: number, r0: number) => {
    let x1 = x0 + Math.sin(a) * l, y1 = y0 + Math.cos(a) * l;
    // (kept inside the cell, shortened along its own line, as the painter does)
    const k = Math.min(1, Math.abs(x1 - x0) > 1e-6 ? (reach - Math.abs(x0)) / Math.abs(x1 - x0) : 1, y1 > 0.985 ? (0.985 - y0) / Math.max(1e-6, y1 - y0) : 1);
    x1 = x0 + (x1 - x0) * k; y1 = y0 + (y1 - y0) * k;
    out.push({ x0, y0, x1, y1, r0, r1: r0 * 0.25 });
  };
  if (mode === 1) {
    for (let i = 0; i < 56; i++) {
      const y0 = 0.03 + 0.3 * Math.pow(r.float(), 0.8), f = r.range(-1, 1), a = f * r.range(0.25, 0.62);
      const x0 = r.range(-0.01, 0.01), l = r.range(0.62, 0.97) * (1 - 0.3 * y0);
      put(x0, y0, a, l, 0.0085); r.range(-0.5, 0.7);
    }
  } else if (mode === 4) {
    for (let y = 0.05, sd = 1; y < 0.94; y += r.range(0.045, 0.065), sd = -sd) {
      const sx = sd * r.range(0.02, 0.05), m = 16 + r.int(0, 6);
      for (let q = 0; q < m; q++) { const a = sd * r.range(-0.3, 1.9) + r.range(-0.1, 0.1); put(sx, y, a, reach * r.range(0.35, 0.7), 0.0072); r.range(-0.6, 0.8); }
    }
  } else {
    const fir = mode === 3, step = 0.016;
    for (let y = 0.02, sd = 1; y < 0.95; y += step * r.range(0.8, 1.2), sd = -sd) {
      const young = smoothstep(0.6, 1, y);
      const a = (fir ? r.range(68, 84) - 14 * young : r.range(50, 72) - 18 * young) * RAD;
      const l = (reach / Math.sin(a)) * r.range(0.78, 1) * (1 - 0.3 * young);
      put(sd * 0.008, y, sd * a, l, fir ? 0.0095 : 0.009); r.range(-0.6, 0.6);
      if (!fir) { const b = -sd * r.range(22, 45) * RAD, l2 = reach * r.range(0.4, 0.75); put(-sd * 0.006, y + step * 0.5, b, l2, 0.0085); r.range(-0.2, 0.8); }
    }
  }
  return out;
}

// ---- broadleaf cluster cells (T-1132) ----
//
// A broadleaf tree's cluster card shows one cluster cell of the atlas, where the painter (atlas.ts paintCluster) draws
// a twig seen from above with its leaves: a single shoot, a branched spray of more than 15 leaves, or the 'bunch' and
// 'spray' cluster forms. The leaves' places are re-derived here draw for draw from the same random stream, as tuftRow
// does for needles, so the solid leaves lie where the painted ones are, as many as the card shows. THE TWO MUST AGREE.
// (Only the placement is re-derived: each leaf's own outline comes from the solid leaf templates, not from its own
// leafForm draw; and blossom cells are laid out as leaves.)

/** A painted cluster leaf, in cell units: blade base (bx, by), direction ang (radians from up the cell toward +x),
 * length len, width factor wide (the blade is len * wide across where a single leaf is 1), depth z (-1 behind the
 * twig .. 1 in front), and whether the painter shows its underside. */
export interface ClusterLeaf { bx: number; by: number; ang: number; len: number; wide: number; z: number; under: boolean }

export interface ClusterCellLook { shape: number | string; aspect: number; clusterSize: number; petiole?: number; divergence: number; leavesPerNode: number; bunch?: boolean; spray?: boolean; blossom?: number; width: number }

export function clusterLeaves(seed: number, cell: number, o: ClusterCellLook, lamOf: (shape: number | string, cs: number) => number): ClusterLeaf[] {
  const r = createRandom(seed >>> 0, 'leaf-atlas').fork(`cluster${cell}`);
  const want = Math.max(1, Math.round(o.clusterSize ?? 7));
  const lam = lamOf(o.shape, want);
  const n = want > 15 ? Math.min(o.spray ? 48 : 40, Math.round(want * (o.spray ? 1.2 : 1) * r.range(0.92, 1.08))) : Math.min(15, Math.max(3, Math.round(want * r.range(0.85, 1.2))));
  const spurs = shapeRow(o.shape) === 9 && !(o.blossom ?? 0);
  const perNode = spurs ? 4 : Math.min(3, Math.max(1, Math.round(o.leavesPerNode ?? 1)));
  const petK = Math.max(0, (o.petiole ?? 0.15) - 0.15);
  const wHalf = Math.min(0.5, 0.5 * o.aspect * (o.width || 1));
  const div = (o.divergence ?? 137.5) * Math.PI / 180;
  const top = 0.97 - lam * 0.9, curve = r.range(-0.05, 0.05);
  const stemX = (y: number) => 0.5 + curve * Math.sin(Math.PI * Math.min(1, y / top)) * 0.8 + curve * 0.3 * (y / top);
  type Stem = { at: (t: number) => [number, number]; ang: number; len: number };
  const stems: Stem[] = [{ at: (t) => [stemX(t * top), t * top], ang: 0, len: top }];
  if (n > 15) for (const side of [-1, 1]) {
    const t0 = side < 0 ? r.range(0.14, 0.24) : r.range(0.3, 0.42), y0 = t0 * top, x0 = stemX(y0), a = side * r.range(0.6, 0.8);
    const room = Math.min((side < 0 ? x0 - lam * 0.75 - 0.03 : 0.97 - lam * 0.75 - x0) / Math.abs(Math.sin(a)), (0.97 - lam * 0.8 - y0) / Math.cos(a));
    const L = Math.max(0.1, room * r.range(0.85, 1));
    stems.push({ at: (t) => [x0 + Math.sin(a) * L * t, y0 + Math.cos(a) * L * t], ang: a, len: L });
  }
  const stemTotal = stems.reduce((q, st) => q + st.len, 0);
  type Leaf = ClusterLeaf & { sx: number; sy: number; r: Random };
  let leaves: Leaf[] = [];
  let phi = r.range(0, Math.PI * 2), unders = 0;
  for (let si = 0; si < stems.length; si++) {
    const stem = stems[si], share = stems.length > 1 ? stem.len / stemTotal : 1;
    const nodes = stems.length > 1 ? Math.max(1, Math.round((n * share) / perNode)) : Math.ceil(n / perNode);
    for (let k = 0; k < nodes; k++) {
      const last = k === nodes - 1;
      const y = last ? top : 0.06 + (top - 0.1) * Math.pow((k + 0.4) / nodes, 0.9);
      const tS = last ? 1 : 0.15 + 0.85 * Math.pow((k + 0.4) / nodes, 0.9), [px0, py0] = si === 0 ? [stemX(y), y] : stem.at(tS);
      phi += div + r.range(-0.1, 0.1);
      for (let w = 0; w < perNode && leaves.length < n; w++) {
        const lr = r.fork(`leaf${k}.${w}`);
        const ph = phi + (w * Math.PI * 2) / perNode;
        const c = Math.cos(ph), z = Math.sin(ph), side = c >= 0 ? 1 : -1;
        const cc = side * (0.45 + 0.55 * Math.abs(c));
        const alpha = last && w === 0 ? lr.range(-0.15, 0.15) : (lr.range(52, 82) - 22 * (k / nodes)) * Math.PI / 180;
        const projX = cc * Math.sin(alpha), projY = Math.cos(alpha);
        const fore = spurs ? 1 : Math.hypot(projX, projY);
        let ang = (spurs ? (k % 2 ? 1 : -1) * (0.35 + (1.55 * (w + lr.range(0.2, 0.8))) / perNode) * (last ? 0.5 : 1) : Math.atan2(projX, projY)) + lr.range(-0.12, 0.12) + stem.ang;
        const stalk = lam * (0.1 + 0.8 * petK + (spurs ? 0.25 : 0)) * lr.range(0.6, 1.4);
        let len = lam * lr.range(0.86, 1.08) * (1 - 0.15 * (k / nodes)) * Math.max(0.78, fore) * (1 - 0.6 * petK);
        if (si === 0) {
          const reach = Math.abs(Math.sin(ang)) * (len + stalk) + (spurs ? Math.max(0.14, wHalf * Math.abs(Math.cos(ang))) : 0.14) * len;
          if (reach > 0.47) len *= 0.47 / reach;
        } else {
          const past = (a: number) => { const ex = px0 + Math.sin(a) * (len + stalk), ey = py0 + Math.cos(a) * (len + stalk); return Math.max((ex - 0.97) / (ex - px0 || 1), (0.03 - ex) / (px0 - ex || 1), (ey - 0.98) / (ey - py0 || 1), 0); };
          if (past(ang) > 0.2 && past(2 * stem.ang - ang) < past(ang)) ang = 2 * stem.ang - ang;
          len *= Math.max(0.6, 1 - past(ang) * 1.15);
        }
        const wide = lr.range(0.82, 1.05) * (0.85 + 0.15 * Math.abs(c));
        const under = unders < 2 && z < -0.35 && lr.chance(0.55);
        if (under) unders++;
        // (the painter's tilt draws, which a bunch's later draws on the same stream follow)
        if (under) { lr.range(0.5, 0.9); lr.range(-0.6, -0.2); } else { lr.range(0.12, 0.45); lr.range(-0.12, 0.12); lr.range(-0.1, 0.3); }
        leaves.push({ sx: px0, sy: py0, bx: px0 + Math.sin(ang) * stalk, by: py0 + Math.cos(ang) * stalk, ang, len, wide, z: last && w === 0 ? 0.5 : z, under, r: lr });
      }
    }
  }
  if (o.bunch) leaves.forEach((L, i) => {
    const m = leaves.length, outer = i % 3 !== 2, a = (i * 2.39996) + L.r.range(-0.45, 0.45), cx = 0.5 + 0.03 * Math.sin(a * 3), cy = 0.5;
    L.ang = a; L.len = Math.min(0.4, lam * 1.2) * (outer ? L.r.range(0.8, 1) : L.r.range(0.6, 0.8)) * (m > 12 ? 0.9 : 1);
    L.sx = cx; L.sy = cy;
    const st = L.r.range(0.02, outer ? 0.09 : 0.04); L.bx = cx + Math.sin(a) * st; L.by = cy + Math.cos(a) * st;
    L.z = outer ? L.r.range(-1, 0.3) : L.r.range(0.3, 1);
  });
  if (o.spray) {
    const L0 = lam * 1.25, step = L0 / 2, out: Leaf[] = [], rim = 0.47 - L0 * 0.4;
    const reach = (x: number, y: number, a: number) => { let L = 1, ey; while (L > 0.08 && ((x + Math.sin(a) * L - 0.5) / (rim * (0.3 + 1.05 * (ey = y + Math.cos(a) * L)))) ** 2 + ((ey - 0.56) / (rim + 0.02)) ** 2 > 1) L *= 0.95; return L; };
    const shoot = (x: number, y: number, a: number, s: number, len: number, small: number) => {
      const p = [x, y], m = Math.max(2, Math.round(len / step));
      for (let k = 0; k < m; k++) {
        const sg = k % 2 ? -s : s, lr = r.fork(`sp${out.length}`), d = step * lr.range(0.75, 1.2) * (k ? 1 : 0.5);
        x += Math.sin(a + sg * 0.3) * d; y += Math.cos(a + sg * 0.3) * d; p.push(x, y);
        const t = (k + 1) / m, ang = a + sg * lr.range(0.55, 0.9) * (1 - 0.3 * t);
        let ll = L0 * small * (0.5 + 0.55 * Math.sin(Math.PI * Math.min(1, t * 1.15))) * lr.range(0.88, 1.08);
        const ex = x + Math.sin(ang) * ll, ey = y + Math.cos(ang) * ll;
        ll *= Math.max(0.66, 1 - Math.max(ex - 0.97, 0.03 - ex, ey - 0.98, 0) / ll);
        out.push({ sx: x, sy: y, bx: x + Math.sin(ang) * ll * 0.06, by: y + Math.cos(ang) * ll * 0.06, ang, len: ll, wide: lr.range(0.9, 1.06), z: lr.range(-0.3, 1), under: false, r: lr });
        lr.range(0, 0.3); lr.range(0, 0.2); // (the painter's tilt draws)
      }
      return p;
    };
    const a0 = r.range(-0.12, 0.12), s0 = r.chance(0.5) ? 1 : -1, main = shoot(0.5, 0.02, a0, s0, reach(0.5, 0.02, a0), 1);
    for (let k = 1; 2 * k + 5 < main.length; k++) {
      const sg = (k - 1) % 2 ? -s0 : s0, a = a0 + sg * r.range(0.6, 0.95);
      shoot(main[2 * k], main[2 * k + 1], a, -sg, reach(main[2 * k], main[2 * k + 1], a) * r.range(0.7, 1), 0.88);
    }
    leaves = out;
  }
  // (the painter's gaps: a leaf covering an earlier one is turned away from it, then shrunk)
  const disc = (L: Leaf): [number, number, number] => [L.bx + Math.sin(L.ang) * L.len * 0.55, L.by + Math.cos(L.ang) * L.len * 0.55, L.len * (0.18 + 0.64 * wHalf)];
  for (let i = 1; i < (o.bunch || o.spray ? 0 : leaves.length); i++) for (let it = 0; it < 6; it++) {
    const L = leaves[i], [x, y, rad] = disc(L);
    let push = 0;
    for (let j = 0; j < i; j++) { const [x2, y2, r2] = disc(leaves[j]), d = Math.hypot(x - x2, y - y2); if (d < (rad + r2) * 0.8) push += Math.sign((x - x2) * Math.cos(L.ang) - (y - y2) * Math.sin(L.ang)) || 1; }
    if (!push) break;
    if (it < 4) L.ang += 0.16 * Math.sign(push); else if (n <= 15) L.len *= 0.85; else break;
    const st = Math.hypot(L.bx - L.sx, L.by - L.sy);
    L.bx = L.sx + Math.sin(L.ang) * st; L.by = L.sy + Math.cos(L.ang) * st;
  }
  return leaves.map(({ bx, by, ang, len, wide, z, under }) => ({ bx, by, ang, len, wide, z, under }));
}
