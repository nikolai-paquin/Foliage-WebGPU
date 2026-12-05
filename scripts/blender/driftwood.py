# Driftwood meshes (T-919): makes the shipped driftwood models, assets/mesh/driftwood/<id>.glb, in Blender.
#
# Each piece is a signed distance field built in numpy (crooked limbs, abrupt necks, ribbon limbs that twist and fuse,
# fist-like root ends and broken side-root stubs, ends broken into brushes of fibres, grain-stretched erosion, long
# checks, pits, hollows and worm tunnels), meshed fine (5 mm cells) by surface nets, coloured per vertex from the
# model (occlusion, groove depth, grain streaks, weathering, knots), settled onto the ground as a rigid body would,
# then decimated to three levels of detail (about 6,100, 2,250 and 600 triangles), unwrapped once, and the fine mesh
# baked onto the finest one in Cycles (selected-to-active): a tangent-space normal map, a colour map and an
# occlusion map. The levels and the maps are written as one self-contained binary glTF in core glTF 2.0 layouts only
# (float positions and normals, normalised unsigned-short uvs: T-930) and WebP maps (EXT_texture_webp, the one
# extension it needs), y up, metres, origin on the ground under the piece.
# Every random choice comes from fixed seeds, so a run makes the same models (the bake's sampling noise aside).
#
# Run (Blender 5.1, headless, Cycles on the CPU):
#   Blender -b -P scripts/blender/driftwood.py -- <id|all> [--out assets/mesh/driftwood] [--render DIR] [--cell 0.005]
#     [--maps 1024] [--keep]
# --render DIR also renders the shipped low-poly piece, wearing its baked maps, from three views into DIR.
#
# Methods, implemented here from their descriptions:
#   Signed distance fields, smooth minimum: Inigo Quilez, "Smooth minimum" (2013) and J. C. Hart, "Sphere tracing"
#     (1996) for the distance-bound operations (min, max, offset).
#   Surface nets: S. F. Gibson, "Constrained elastic surface nets" (1998), the unconstrained form: one vertex per cell
#     at the mean of its edge crossings, one quad per sign-changing grid edge.
#   Occlusion from the distance field along the normal: A. Evans, "Fast approximations for global illumination on
#     dynamic scenes" (SIGGRAPH course, 2006).
#   Value noise and fractal sums: K. Perlin, "An image synthesizer" (1985); F. K. Musgrave et al., "Texturing and
#     modeling: a procedural approach" (1994).
#   Rigid resting pose: rolling a convex body over its support points until its centre of mass is above the support
#     triangle (the quasi-static toppling of a rigid body on a plane, e.g. Mirtich, "Impulse-based dynamic simulation
#     of rigid body systems", 1996, ch. 2).
#   glTF 2.0 (2.0.1) and EXT_texture_webp: the Khronos specifications.
import sys, os, math, json, struct, numpy as np, bpy

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
def opt(name, default):
    return argv[argv.index(name) + 1] if name in argv else default
WHICH = argv[0] if argv and not argv[0].startswith('--') else 'all'
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = opt('--out', os.path.join(REPO, 'assets', 'mesh', 'driftwood'))
RENDER = opt('--render', None)
CELL = float(opt('--cell', '0.005'))
MAPS = int(opt('--maps', '1024'))
# (triangles per level. T-930: float positions and normals, which every glTF importer reads, cost 28 bytes a vertex
# where the quantised ones cost 16; the finer two levels gave up about a tenth of their triangles to stay within the
# 300 KB a file may weigh, the pile of four pieces and the branches (more seams) a little more. --lods a,b,c overrides for every piece.)
LODS_DEFAULT = (6100, 2250, 600)
LODS_FOR = {'driftwood-pile': (5600, 2100, 600), 'driftwood-branch': (6000, 2200, 600), 'driftwood-branch-2': (6000, 2200, 600)}
LODS_OPT = tuple(int(x) for x in opt('--lods', '0').split(',')) if '--lods' in argv else None

# The pieces: which skeleton, its seed and its wood's colours (pale ridge, dark groove, warm fresh wood, weathered).
# (T-930: beach wood moved from cream-white to a paler tan-grey with lighter, wider grooves; the branches' wood from
# orange-tan to red-brown.)
COLOURS = {
    'beach': dict(pale=(0.245, 0.198, 0.132), dark=(0.10, 0.08, 0.055), warm=(0.34, 0.22, 0.11), grey=(0.205, 0.185, 0.15)),
    'red': dict(pale=(0.25, 0.058, 0.024), dark=(0.028, 0.006, 0.003), warm=(0.33, 0.10, 0.04), grey=(0.15, 0.075, 0.05)),
    'brown': dict(pale=(0.17, 0.095, 0.05), dark=(0.016, 0.009, 0.005), warm=(0.24, 0.13, 0.06), grey=(0.13, 0.10, 0.08)),
}
PIECES = {
    'driftwood': ('beach', 3, 'beach'),
    'driftwood-2': ('fork', 11, 'beach'),
    'driftwood-branch': ('branch', 5, 'red'),
    'driftwood-branch-2': ('branch', 23, 'red'),
    'driftwood-root': ('root', 7, 'brown'),
    'driftwood-root-2': ('root', 14, 'brown'),
    'driftwood-pile': ('pile', 9, 'beach'),
}


def make_piece(pid):
    form, SEED, colname = PIECES[pid]
    rng = np.random.RandomState(SEED)

    # ---------- value noise (Perlin 1985, value form) and its fractal sum ----------
    def hash3(ix, iy, iz):
        h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + SEED * 97) & 0xffffffff
        h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
        return ((h ^ (h >> 16)) & 0xffff) / 32767.5 - 1.0

    def vnoise(x, y, z):
        ix, iy, iz = np.floor(x), np.floor(y), np.floor(z)
        fx, fy, fz = x - ix, y - iy, z - iz
        fx, fy, fz = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)
        ix, iy, iz = ix.astype(np.int64), iy.astype(np.int64), iz.astype(np.int64)
        def c(a, b, d): return hash3(ix + a, iy + b, iz + d)
        x00 = c(0, 0, 0) + (c(1, 0, 0) - c(0, 0, 0)) * fx; x10 = c(0, 1, 0) + (c(1, 1, 0) - c(0, 1, 0)) * fx
        x01 = c(0, 0, 1) + (c(1, 0, 1) - c(0, 0, 1)) * fx; x11 = c(0, 1, 1) + (c(1, 1, 1) - c(0, 1, 1)) * fx
        y0 = x00 + (x10 - x00) * fy; y1 = x01 + (x11 - x01) * fy
        return y0 + (y1 - y0) * fz

    def fbm(x, y, z, oct=3):
        s, a, tot = 0.0, 1.0, 0.0
        for o in range(oct):
            s = s + a * vnoise(x + o * 17.3, y - o * 9.1, z + o * 5.7); tot += a; a *= 0.5; x, y, z = x * 2.03, y * 2.03, z * 2.03
        return s / tot

    # ---------- skeleton: limbs as polylines with radii ----------
    limbs = []

    def turn(d, ang):
        a = rng.normal(size=3); a -= d * a.dot(d); a /= np.linalg.norm(a)
        nd = d * math.cos(ang) + a * math.sin(ang); return nd / np.linalg.norm(nd)

    def limb(P, R, flat=1.0, twist=0.0, brk_end=True, brk_start=False, knob=0.0, group=0, crack=0, splay=0.0):
        L = dict(P=np.array(P, float), R=np.array(R, float), flat=flat, twist=twist, brk_end=brk_end, brk_start=brk_start,
                 knob=knob, group=group, crack=crack, splay=splay)
        limbs.append(L); return L

    def wander(p, d, length, r0, r1, crook, kink=0.18, neck=True, zbias=True):
        """A crooked path: small wander every step, a sharp kink now and then, and maybe an abrupt neck."""
        seg = max(0.03, min(0.08, length / 9)); n = max(3, int(length / seg)); x = np.array(p, float); d = np.array(d, float)
        P, R = [x.copy()], [r0]
        nk = rng.uniform(0.3, 0.8) if (neck and rng.rand() < 0.5) else 2
        for i in range(1, n + 1):
            f = i / n
            d = turn(d, rng.uniform(0.35, 0.8) * crook) if rng.rand() < kink * crook else turn(d, rng.uniform(0, 0.16) * crook)
            if zbias:
                d[2] = d[2] * 0.75 - 0.05 * (x[2] > 0.3) + 0.08 * (x[2] < 0.05)
            d /= np.linalg.norm(d)
            x = x + d * seg; P.append(x.copy())
            r = r0 + (r1 - r0) * f
            if f > nk: r *= 0.62
            R.append(r * rng.uniform(0.93, 1.07))
        return np.array(P), np.array(R), d

    def stubs(L, count, rmul=(0.45, 0.75), length=(0.03, 0.09), group=0):
        """Broken side roots or snapped twigs: short limbs off L, each ending in a break."""
        P, R = L['P'], L['R']
        for k in range(count):
            i = rng.randint(1, len(P) - 1)
            e = P[min(i + 1, len(P) - 1)] - P[i - 1]; e /= np.linalg.norm(e)
            d = turn(e, rng.uniform(0.9, 1.5))
            r = R[i] * rng.uniform(*rmul); ln = rng.uniform(*length)
            S = limb([P[i], P[i] + d * ln * 0.5 + rng.normal(size=3) * 0.004, P[i] + d * ln], [r, r * 0.92, r * 0.8], flat=rng.uniform(1, 1.6), group=group)
            S['parent'] = next(j for j, x in enumerate(limbs) if x is L)

    if form == 'beach':
        # 16: a stout log with an abrupt neck and a fork, deep grooves, long checks, a hollow, ends brushed into fibres
        P, R, d = wander([-0.6, 0, 0.12], [1, 0.05, 0], 1.2, 0.12, 0.085, 0.35, neck=False)
        R[int(len(R) * 0.62):] *= 0.7
        L0 = limb(P, R, flat=1.15, twist=0.4, brk_start=True, crack=4, splay=1.0)
        i = int(len(P) * 0.45); dd = turn(d, 0.75)
        P2, R2, _ = wander(P[i], dd, 0.45, 0.06, 0.04, 0.6)
        limb(P2, R2, flat=1.3, crack=1, splay=0.8)
        stubs(L0, 2, (0.35, 0.5), (0.03, 0.06))
    elif form == 'fork':
        # 16 again: a forked piece whose one arm is split into a thin plate standing proud
        P, R, d = wander([-0.55, -0.05, 0.1], [1, 0.15, 0], 0.75, 0.10, 0.08, 0.4, neck=False)
        L0 = limb(P, R, flat=1.2, twist=0.3, brk_start=True, crack=3, splay=1.0)
        for s, fl, rr in ((0.55, 1.2, 0.075), (-0.6, 2.6, 0.065)):
            dd = d.copy(); dd = np.array([dd[0] * math.cos(s) - dd[1] * math.sin(s), dd[0] * math.sin(s) + dd[1] * math.cos(s), 0.05])
            P2, R2, _ = wander(P[-2], dd, rng.uniform(0.45, 0.6), rr, rr * 0.7, 0.45)
            limb(P2, R2, flat=fl, twist=0.8, crack=2 if fl < 2 else 0, splay=0.9)
        stubs(L0, 2, (0.35, 0.5), (0.03, 0.05))
    elif form == 'branch':
        # 17: flattened ribbon limbs that twist round one another, fuse where they cross and part again
        n = 3
        base = np.array([-0.55, 0, 0.1])
        ph = rng.uniform(0, 6.28)
        for k in range(n):
            amp = rng.uniform(0.05, 0.09); w = rng.uniform(4.5, 7.0); a0 = ph + k * 2.1
            t = np.linspace(0, 1, 26); ln = rng.uniform(0.95, 1.15)
            x = base[0] + t * ln
            y = amp * np.sin(w * t * math.pi * 0.5 + a0) * (0.2 + t) + rng.normal(size=t.size).cumsum() * 0.004 + (k - 1) * 0.02 * t
            z = base[2] + 0.06 * np.cos(w * t * 1.3 + a0) * (0.3 + t) * 0.7 + 0.05 * t * (k == 1)
            P = np.stack([x, y, np.maximum(z, 0.04)], 1)
            # (a few kinks: jolt the path sideways from a point on)
            for j in rng.randint(4, 24, 2): P[j:, 1] += rng.uniform(-0.035, 0.035)
            r0 = rng.uniform(0.032, 0.045)
            R = np.linspace(r0, r0 * 0.45, t.size) * rng.uniform(0.93, 1.07, t.size)
            Lk = limb(P, R, flat=rng.uniform(2.2, 3.0), twist=rng.uniform(4, 8) * rng.choice([-1, 1]), brk_start=(k == 0), splay=0.6)
            if k == 0: stubs(Lk, 2, (0.6, 0.8), (0.04, 0.1))
        # a spur that leaves the bundle, ending in two or three fingers
        P3, R3, d3 = wander([0.05, 0.02, 0.14], [0.7, 0.7, 0.25], 0.4, 0.03, 0.016, 0.9, kink=0.3)
        L3 = limb(P3, R3, flat=2.0, twist=5)
        for f in range(rng.randint(2, 4)):
            dd = turn(d3, rng.uniform(0.2, 0.5)); e = P3[-1] + dd * rng.uniform(0.05, 0.12)
            limb([P3[-1], (P3[-1] + e) / 2, e], [R3[-1] * 0.6, R3[-1] * 0.5, R3[-1] * 0.35], flat=1.5)
    elif form == 'root':
        # 18: a knotted crown, kinked knobbly limbs radiating, fist-like ends, stubs of broken side roots everywhere
        c = np.array([0, 0, 0.15])
        core = limb([c - [0.04, 0, 0.1], c, c + [0.05, 0.02, 0.18]], [0.11, 0.12, 0.085], flat=1.2, brk_end=True, brk_start=True)
        core['lumpy'] = True
        stubs(core, 4, (0.3, 0.45), (0.03, 0.06))
        nl = 5 + (SEED % 2)
        for k in range(nl):
            a = k / nl * 2 * math.pi + rng.uniform(-0.35, 0.35)
            d = np.array([math.cos(a), math.sin(a), rng.uniform(-0.1, 1.3)]); d /= np.linalg.norm(d)
            P, R, de = wander(c + d * 0.05, d, rng.uniform(0.35, 0.65), 0.075, 0.032, 1.0, kink=0.35)
            Lk = limb(P, R, flat=rng.uniform(1.0, 1.7), twist=rng.uniform(-3, 3), brk_end=rng.rand() < 0.4, knob=rng.uniform(1.2, 1.55), crack=0)
            stubs(Lk, rng.randint(3, 7), (0.35, 0.7), (0.025, 0.08))
            if rng.rand() < 0.6:
                i = rng.randint(2, len(P) - 2)
                P2, R2, _ = wander(P[i], turn(de, rng.uniform(0.6, 1.1)), rng.uniform(0.12, 0.3), R[i] * 0.7, R[i] * 0.4, 1.0, kink=0.35, neck=False)
                L2 = limb(P2, R2, flat=rng.uniform(1, 1.5), twist=rng.uniform(-3, 3), knob=rng.uniform(1.3, 1.7) if rng.rand() < 0.6 else 0)
                stubs(L2, 1, (0.4, 0.7), (0.02, 0.05))
    elif form == 'pile':
        # 16: four weathered pieces heaped, leaning on each other (one model; each piece fused only to itself)
        spots = [((-0.35, -0.1, 0.07), (1, 0.25, 0.0), 0.95, 0.085), ((-0.1, 0.35, 0.07), (0.35, -1, 0.0), 0.85, 0.07),
                 ((-0.45, 0.25, 0.2), (1, -0.15, 0.17), 0.95, 0.06), ((0.05, -0.35, 0.16), (-0.2, 1, 0.22), 0.7, 0.05)]
        for g, (p, d, ln, r) in enumerate(spots):
            d = np.array(d, float); d /= np.linalg.norm(d)
            P, R, de = wander(p, d, ln, r, r * 0.75, 0.4, neck=False, zbias=False)
            Lg = limb(P, R, flat=rng.uniform(1.1, 1.4), twist=0.4, brk_start=True, group=g, crack=2, splay=1.0)
            if g < 2:
                i = int(len(P) * rng.uniform(0.4, 0.7)); P2, R2, _ = wander(P[i], turn(de, 0.8), 0.25, r * 0.55, r * 0.4, 0.5, zbias=False)
                limb(P2, R2, flat=1.3, group=g, splay=0.8)
            stubs(Lg, 1, (0.35, 0.5), (0.03, 0.05), group=g)

    # segments with parallel-transported frames (each limb's own u, v across and t along the grain)
    SEG = []
    for li, L in enumerate(limbs):
        P, R = L['P'], L['R']; t0 = 0.0; s1 = None
        L['len'] = float(np.linalg.norm(np.diff(P, axis=0), axis=1).sum())
        for i in range(len(P) - 1):
            a, b = P[i], P[i + 1]; e = b - a; ln = np.linalg.norm(e); e = e / ln
            if s1 is None:
                s1 = np.cross(e, [0, 0, 1.0])
                if np.linalg.norm(s1) < 1e-3: s1 = np.cross(e, [1.0, 0, 0])
            s1 = s1 - e * s1.dot(e); s1 /= np.linalg.norm(s1); s2 = np.cross(e, s1)
            SEG.append((a, b, R[i], R[i + 1], e, s1, s2, t0, ln, li, i == 0, i == len(P) - 2)); t0 += ln
    NS = len(SEG)

    def smin(a, b, k):
        # Quilez (2013): polynomial smooth minimum, a fillet of width k where two solids meet
        h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
        return b + (a - b) * h - k * h * (1 - h)

    def ragged(u, v, s, r, splay):
        """How far each fibre sticks out past a break, in limb radii: a torn rim, and a brush of long splinters."""
        a = 0.15 + 0.35 * fbm(u / r * 2.2 + s, v / r * 2.2, 0 * u, 2)
        fib = vnoise(u * 150 + s, v * 150, 0 * u + 3)
        b = np.clip((fib - 0.3) / 0.7, 0, 1) ** 1.5 * (2.0 + 1.4 * splay)
        return a + b

    # The checks (cracks along the grain): per limb, an angle round it, a span along it, a width and a depth.
    CR = []
    for li, L in enumerate(limbs):
        for k in range(L['crack']):
            tm = rng.uniform(0.15, 0.85) * L['len']; hl = rng.uniform(0.12, 0.35) * L['len']
            CR.append((li, rng.uniform(-math.pi, math.pi), tm, hl, rng.uniform(0.0025, 0.005), rng.uniform(0.35, 0.65)))

    def base_field(X):
        """The limbs without surface detail: the distance, and the nearest limb's frame coordinates."""
        N = len(X); best = np.full(N, 1e3)
        LD = [None] * len(limbs)
        U = np.zeros(N); V = np.zeros(N); T = np.zeros(N); LI = np.zeros(N, int); RR = np.full(N, 0.05); END = np.full(N, 9.0)
        for (a, b, ra, rb, e, s1, s2, t0, ln, li, first, last) in SEG:
            L = limbs[li]
            lo_, hi_ = np.minimum(a, b) - rb - 0.12 - ra, np.maximum(a, b) + ra + 0.12 + rb * 2.5
            m = np.all((X > lo_) & (X < hi_), axis=1)
            if not m.any(): continue
            Xm = X[m]
            o = Xm - a; hr = o @ e / ln; h = np.clip(hr, 0, 1)
            if last and L['brk_end']: h = np.maximum(hr, 0)
            if first and L['brk_start']: h = np.minimum(hr, 9 if last else 1)
            r = ra + (rb - ra) * np.clip(h, 0, 1)
            if last and L['splay'] > 0:
                # (fibres spread a little past the break: the brush end)
                r = r * (1 + 0.35 * L['splay'] * np.clip((hr - 1) * ln / rb, 0, 2))
            q = o - np.outer(h * ln, e)
            u = q @ s1; v = q @ s2; w = q @ e
            tw = L['twist'] * (t0 + h * ln)
            cu, su = np.cos(tw), np.sin(tw); u, v = u * cu - v * su, u * su + v * cu
            fl = L['flat']
            dd = np.sqrt((u * u + (v * fl) ** 2) / fl + w * w) - r
            endd = np.full(len(Xm), 9.0)
            if last and L['brk_end']:
                dd = np.maximum(dd, (hr - 1) * ln - r * ragged(u, v, li, rb, L['splay']))
                endd = np.abs(hr - 1) * ln / rb
            if first and L['brk_start']:
                dd = np.maximum(dd, -hr * ln - r * ragged(u, v, li + 50, ra, L['splay']))
                endd = np.minimum(endd, np.abs(hr) * ln / ra)
            if last and L['knob'] > 0:
                # (a fist: a lumpy ball where a root ends, worn round)
                kb = np.linalg.norm((Xm - b) * [1, 1, 1.35], axis=1) - rb * L['knob'] * (1 + 0.55 * fbm(Xm[:, 0] * 28, Xm[:, 1] * 28, Xm[:, 2] * 28, 2))
                dd = smin(dd, kb, rb * 0.6)
            ld = LD[li]
            if ld is None: ld = LD[li] = np.full(N, 1e3)
            ld[m] = np.minimum(ld[m], dd)
            idx = np.where(m)[0]; closer = dd < best[idx]; ci = idx[closer]
            U[ci], V[ci], T[ci], LI[ci], RR[ci], END[ci] = u[closer], v[closer], (t0 + h * ln)[closer], li, r[closer], endd[closer]
            best[ci] = dd[closer]
        # (limbs of one piece fuse with a fillet; separate pieces of a pile only touch)
        groups = {}
        for li, L in enumerate(limbs):
            if LD[li] is None: continue
            g = L['group']
            groups[g] = LD[li] if g not in groups else smin(groups[g], LD[li], 0.45 * L['R'][0] + 0.004)
        d = np.full(N, 1e3)
        for g in groups.values(): d = np.minimum(d, g)
        return d, U, V, T, LI, RR, END

    def detail(X, d, U, V, T, LI, RR, END):
        """Erosion in the nearest limb's frame, stretched along the grain; checks; lumps. Returns the field and the
        depth carved (for the colour)."""
        F = 1 / 0.035
        n1 = fbm(U * F, V * F, T * F / 14, 3)
        groove = 1 - np.clip(np.abs(n1) / 0.15, 0, 1) ** 1.5
        amt = np.clip(0.5 + 1.4 * fbm(U * 8 + 3, V * 8, T * 2.5, 2), 0, 1)
        deep = 0.026 if form in ('beach', 'fork', 'pile') else 0.02
        g1 = groove * amt * np.minimum(deep, 0.36 * RR)
        n2 = fbm(U * 90 + 5, V * 90, T * 9, 2)
        g2 = (1 - np.clip(np.abs(n2) / 0.12, 0, 1)) * 0.004 * np.clip(0.3 + fbm(U * 20, V * 20, T * 6 + 9, 2), 0, 1)
        rough = 0.0015 * fbm(U * 400, V * 400, T * 25, 2)
        # (near a break the grooves stand open: the fibres' brush)
        carve = g1 + g2
        d = d + carve + rough
        lumpy = np.array([L.get('lumpy', False) for L in limbs])[LI]
        d = d + RR * (0.25 + 0.25 * lumpy) * fbm(X[:, 0] * 9, X[:, 1] * 9, X[:, 2] * 9, 2)
        # checks: a thin slot from the surface towards the limb's heart, along the grain, its width tapering at its ends
        rho = np.sqrt(U * U + V * V); ang = np.arctan2(V, U)
        for (li, a0, tm, hl, w0, dep) in CR:
            m = LI == li
            if not m.any(): continue
            da = np.angle(np.exp(1j * (ang[m] - a0)))
            s = np.clip(1 - ((T[m] - tm) / hl) ** 2, 0, 1)
            w = w0 * np.sqrt(s) * (1 + 0.5 * fbm(T[m] * 30, a0 + 0 * T[m], 0 * T[m], 2))
            lat = rho[m] * np.abs(np.sin(da))
            dc = np.maximum(lat - w, RR[m] * (1 - dep) - rho[m] * np.cos(da))
            dc = np.where(s > 0, dc, 1.0)
            d[m] = np.maximum(d[m], -dc)
            carve[m] = np.maximum(carve[m], np.clip(-dc, 0, 0.02) + (dc < 0.002) * 0.015)
        return d, carve

    # pits, knot hollows, worm tunnels, and on the beach pieces a hollow or two
    holes = []
    for k in range(len(limbs) * 2 + 3):
        s = SEG[rng.randint(NS)]
        if limbs[s[9]]['R'][0] < 0.035 and rng.rand() < 0.7: continue
        t = rng.rand(); c = s[0] + (s[1] - s[0]) * t
        r = s[2]; ang = rng.uniform(0, 2 * math.pi); n = s[5] * math.cos(ang) + s[6] * math.sin(ang)
        kind = 'tunnel' if rng.rand() < 0.3 else 'knot'
        holes.append((c + n * r * rng.uniform(0.75, 1.0), r * rng.uniform(0.18, 0.42), kind, s[4]))
    if form in ('beach', 'fork', 'pile'):
        for k in range(1 if form == 'pile' else 2):
            s = SEG[rng.randint(0, max(1, NS // 3))]
            c = (s[0] + s[1]) / 2; n = s[5] * math.cos(rng.uniform(0, 6.28)) + s[6] * math.sin(rng.uniform(0, 6.28))
            holes.append((c + n * s[2] * 0.55, s[2] * 0.6, 'hollow', s[4]))

    def hole_field(X):
        out = np.full(len(X), 1e3); knot = np.full(len(X), 1e3)
        for (c, r, kind, e) in holes:
            o = X - c
            if kind == 'tunnel':
                h = np.clip(o @ e, -r * 3, r * 3); dh = np.linalg.norm(o - np.outer(h, e), axis=1) - r * 0.6
            elif kind == 'hollow':
                h = o @ e; dh = np.sqrt(np.sum((o - np.outer(h, e)) ** 2, 1) + (h / 2.6) ** 2) - r
            else:
                dh = np.linalg.norm(o, axis=1) - r
                knot = np.minimum(knot, dh / r)
            out = np.minimum(out, dh)
        return out, knot

    def full_field(X, fine=True):
        d, U, V, T, LI, RR, END = base_field(X)
        carve = np.zeros(len(X))
        if fine: d, carve = detail(X, d, U, V, T, LI, RR, END)
        else: d = d + RR * 0.25 * fbm(X[:, 0] * 9, X[:, 1] * 9, X[:, 2] * 9, 2)
        dh, knot = hole_field(X)
        d = np.maximum(d, -dh)
        return d, dict(U=U, V=V, T=T, LI=LI, RR=RR, END=END, carve=carve, knot=knot, hole=dh)

    # ---------- grid, narrow band, surface nets (Gibson 1998) ----------
    allP = np.concatenate([L['P'] for L in limbs]); rmax = max(L['R'].max() * max(1, L['knob']) for L in limbs)
    lo = allP.min(0) - rmax * 2.2 - 0.03; hi = allP.max(0) + rmax * 2.2 + 0.03
    dims = np.ceil((hi - lo) / CELL).astype(int) + 1
    gx, gy, gz = [lo[i] + np.arange(dims[i]) * CELL for i in range(3)]
    # (a coarse pass first: only points within a band of the surface get the fine field)
    K = 4
    cd = (dims + K - 1) // K + 1
    C = np.stack(np.meshgrid(*[lo[i] + np.arange(cd[i]) * CELL * K for i in range(3)], indexing='ij'), -1).reshape(-1, 3)
    cv = np.empty(len(C))
    for i in range(0, len(C), 300000): cv[i:i + 300000] = full_field(C[i:i + 300000], fine=False)[0]
    cv = cv.reshape(cd)
    vals = np.empty(dims, np.float32)
    band = 0.05 + CELL * K
    for ix in range(dims[0]):
        ci = ix // K
        near = np.abs(cv[ci]) < band
        near = near | (np.abs(cv[min(ci + 1, cd[0] - 1)]) < band)
        ny_, nz_ = dims[1], dims[2]
        jj, kk = np.meshgrid(np.arange(ny_), np.arange(nz_), indexing='ij')
        nm = near[jj // K, kk // K] | near[np.minimum(jj // K + 1, cd[1] - 1), kk // K] | near[jj // K, np.minimum(kk // K + 1, cd[2] - 1)]
        slab = np.where(cv[ci][jj // K, kk // K] < 0, -1.0, 1.0).astype(np.float32)
        if nm.any():
            pts = np.stack([np.full(nm.sum(), gx[ix]), gy[jj[nm]], gz[kk[nm]]], 1)
            slab[nm] = full_field(pts)[0]
        vals[ix] = slab
    inside = vals < 0
    nx, ny, nz = dims
    c8 = [vals[a:nx - 1 + a, b:ny - 1 + b, c:nz - 1 + c] for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    cin = sum((x < 0).astype(np.int8) for x in c8)
    active = (cin > 0) & (cin < 8)
    idx = -np.ones((nx - 1, ny - 1, nz - 1), np.int64); ai = np.argwhere(active); idx[tuple(ai.T)] = np.arange(len(ai))
    corners = np.array([(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)])
    edges = [(i, j) for i in range(8) for j in range(i + 1, 8) if np.abs(corners[i] - corners[j]).sum() == 1]
    vs = np.zeros((len(ai), 3)); cnt = np.zeros(len(ai))
    cvv = np.stack([c8[k][tuple(ai.T)] for k in range(8)], 1).astype(np.float64)
    for (i, j) in edges:
        a, b = cvv[:, i], cvv[:, j]; m = (a < 0) != (b < 0)
        t = np.where(m, a / np.where(m, a - b, 1), 0)
        p = corners[i] + (corners[j] - corners[i]) * t[:, None]
        vs[m] += p[m]; cnt[m] += 1
    vs = vs / cnt[:, None]
    V = lo + (ai + vs) * CELL
    faces = []
    for ax in range(3):
        sl = [slice(0, n) for n in dims]; sl2 = list(sl); sl[ax] = slice(0, dims[ax] - 1); sl2[ax] = slice(1, dims[ax])
        ch = inside[tuple(sl)] != inside[tuple(sl2)]
        e = np.argwhere(ch)
        o1, o2 = [k for k in range(3) if k != ax]
        ok = (e[:, o1] > 0) & (e[:, o2] > 0) & (e[:, o1] < dims[o1] - 1) & (e[:, o2] < dims[o2] - 1)
        e = e[ok]
        def cell(d1, d2):
            c = e.copy(); c[:, o1] -= d1; c[:, o2] -= d2; return idx[tuple(c.T)]
        q = np.stack([cell(1, 1), cell(0, 1), cell(0, 0), cell(1, 0)], 1)
        flip = inside[tuple(e.T)]
        if ax == 1: flip = ~flip
        q[flip] = q[flip][:, ::-1]
        faces.append(q)
    Q = np.concatenate(faces); Q = Q[(Q >= 0).all(1)]
    # (drop small floating crumbs: keep pieces of the surface with at least 2% of the largest one's faces)
    # (connected pieces by repeated min-label propagation)
    lab = np.arange(len(V))
    for it in range(200):
        m = np.minimum.reduce([lab[Q[:, 0]], lab[Q[:, 1]], lab[Q[:, 2]], lab[Q[:, 3]]])
        new = lab.copy()
        for k in range(4): np.minimum.at(new, Q[:, k], m)
        new = new[new]
        if np.array_equal(new, lab): break
        lab = new
    fl = lab[Q[:, 0]]; cnts = np.bincount(fl, minlength=len(V))
    keep = cnts[fl] >= 0.02 * cnts.max()
    Q = Q[keep]
    # (faces wound so their normals point out of the wood: the signed volume they enclose must be positive)
    vol = sum(np.einsum('ij,ij->i', V[Q[:, 0]], np.cross(V[Q[:, a]], V[Q[:, a + 1]])).sum() for a in (1, 2))
    if vol < 0: Q = Q[:, ::-1]
    # (only the vertices the kept faces use)
    used = np.unique(Q); remap = -np.ones(len(V), np.int64); remap[used] = np.arange(len(used)); V = V[used]; Q = remap[Q]
    print(pid, 'grid', dims, 'verts', len(V), 'tris', 2 * len(Q), flush=True)

    # ---------- per-vertex colour from the model ----------
    d0, A = full_field(V)
    eps = CELL * 0.5
    grad = np.stack([(full_field(V + np.eye(3)[k] * eps)[0] - full_field(V - np.eye(3)[k] * eps)[0]) for k in range(3)], 1)
    Nrm = grad / (np.linalg.norm(grad, axis=1)[:, None] + 1e-9)
    # occlusion from the distance field along the normal (Evans 2006)
    ao = np.zeros(len(V))
    for k, r in enumerate((0.008, 0.02, 0.045)):
        ao += np.clip(r - full_field(V + Nrm * r)[0], 0, None) / r * (0.5 ** k)
    occ = np.clip(1 - ao * 0.55, 0, 1)
    pal = COLOURS[colname]
    pale, dark, warm, grey = (np.array(pal[k]) for k in ('pale', 'dark', 'warm', 'grey'))
    U_, V_, T_ = A['U'], A['V'], A['T']
    groove = np.clip(A['carve'] / 0.016, 0, 1) ** 0.8
    # (grooves read as depth, not drawn lines: their darkening spread a few millimetres onto the walls beside them)
    E = np.concatenate([Q[:, [0, 1]], Q[:, [1, 2]], Q[:, [2, 3]], Q[:, [3, 0]]])
    g = groove.copy()
    # (beach wood: spread twice as far and the line itself weaker, so a groove is a soft band rather than a dark line)
    beachy = colname == 'beach'
    for it in range(8 if beachy else 4):
        acc = np.zeros(len(V)); cnt = np.zeros(len(V))
        np.add.at(acc, E[:, 0], g[E[:, 1]]); np.add.at(acc, E[:, 1], g[E[:, 0]]); np.add.at(cnt, E[:, 0], 1); np.add.at(cnt, E[:, 1], 1)
        g = (g + acc) / (1 + cnt)
    groove = np.maximum(groove * 0.4, np.clip(g * 2.2, 0, 0.85)) if beachy else np.maximum(groove * 0.65, np.clip(g * 1.6, 0, 1))
    s = np.clip((occ - 0.35) / 0.6, 0, 1) ** 1.2 * (1 - 0.9 * groove)
    # (ridges and upward faces bleach paler; streaks run along the grain)
    s = np.clip(s + 0.12 * Nrm[:, 2] * (colname == 'beach'), 0, 1)
    streak = fbm(U_ * 160, V_ * 160, T_ * 6, 3)
    streak2 = fbm(U_ * 55 + 3, V_ * 55, T_ * 2.5, 3)
    sa = 0.7 if colname == 'red' else 0.4
    s = np.clip(s * (1 + sa * streak + 0.5 * sa * streak2), 0, 1)
    if colname == 'red':
        # (T-930: the broad faces of the ribbon limbs were an even tone. Grain: narrow dark lines where a noise stretched
        # thirty-fold along the limb crosses zero (the grooves between fibre bundles), and paler bands between them
        # (the ridges), so the faces carry ridge and groove tone even where the solid itself is smooth.)
        gl = fbm(U_ * 75 + 11, V_ * 75, T_ * 2.4, 3)
        lines = 1 - np.clip(np.abs(gl) / 0.06, 0, 1)
        gw = fbm(U_ * 28 + 2, V_ * 28, T_ * 0.9, 3)
        wide = 1 - np.clip(np.abs(gw) / 0.07, 0, 1)
        ridge = np.clip(fbm(U_ * 32 + 5, V_ * 32, T_ * 1.1, 2) * 2.5, -1, 1)
        s = np.clip(s * (1 - 0.6 * lines) * (1 - 0.45 * wide) * (1 + 0.35 * ridge), 0, 1)
    col = dark[None] + (pale - dark)[None] * (s ** 0.85)[:, None]
    # grey weathering patches (low-frequency, on exposed wood)
    wpatch = np.clip(0.5 + 1.6 * fbm(V[:, 0] * 4 + 7, V[:, 1] * 4, V[:, 2] * 4, 2), 0, 1) * np.clip(occ * 1.3 - 0.3, 0, 1)
    wk = 0.3 if colname == 'beach' else 0.12 if colname == 'red' else 0.18
    lum = col.mean(1, keepdims=True)
    col = col + (grey[None] * (lum / grey.mean()) - col) * (wpatch * wk)[:, None]
    # warm fresh wood where it broke
    fresh = np.clip(1 - A['END'] / 1.2, 0, 1) * np.clip(occ * 1.4 - 0.2, 0, 1)
    col = col + (warm[None] * (0.6 + 0.6 * s[:, None]) - col) * (fresh * 0.6)[:, None]
    # dark knots: rings round the knot hollows
    kn = np.clip(1 - (A['knot'] - 1) / 0.8, 0, 1)
    col = col * (1 - 0.6 * kn)[:, None]
    col = np.clip(col, 0, 1)

    # ---------- resting pose: roll the piece onto three support points (centre of mass above them) ----------
    com = (np.stack(np.meshgrid(gx, gy, gz, indexing='ij'), -1)[inside]).mean(0)
    V0 = V
    V, com = settle(V, com)
    print(pid, 'settled; lowest', V[:, 2].min(), flush=True)
    # (the rigid motion the settling made, recovered by Kabsch's method (1976), to take points back to the model frame)
    a0, b0 = V0.mean(0), V.mean(0)
    Uk, _, Wk = np.linalg.svd((V - b0).T @ (V0 - a0))
    Rk = Uk @ np.diag([1, 1, np.linalg.det(Uk @ Wk)]) @ Wk

    def islands(X):
        """For points on the settled piece: which uv island each belongs to (its limb, a stub going with the limb it
        broke from; a hollow's or tunnel's wall its own), and its angle round that limb (where the island is cut open)."""
        Xm = (X - b0) @ Rk + a0
        d, U, V_, T, LI, RR, END = base_field(Xm)
        own = np.array([L.get('parent', i) for i, L in enumerate(limbs)])[LI]
        dh = np.full(len(X), 1e3); hi = np.zeros(len(X), int)
        for k, (c, r, kind, e) in enumerate(holes):
            o = Xm - c
            if kind == 'tunnel':
                h = np.clip(o @ e, -r * 3, r * 3); q = np.linalg.norm(o - np.outer(h, e), axis=1) - r * 0.6
            elif kind == 'hollow':
                h = o @ e; q = np.sqrt(np.sum((o - np.outer(h, e)) ** 2, 1) + (h / 2.6) ** 2) - r
            else:
                q = np.linalg.norm(o, axis=1) - r
            hi = np.where(q < dh, k, hi); dh = np.minimum(dh, q)
        own = np.where(np.abs(dh) < CELL * 1.5, 1000 + hi, own)
        # (the cut runs down a limb's side only: across an end cap the angle spins round the axis)
        side = (np.sqrt(U * U + V_ * V_) > 0.55 * RR) & (END > 1.2)
        return own, np.arctan2(V_, U), side
    return V, Q, col, occ, np.stack([U_, V_, T_], 1), islands


def rot(axis, ang):
    axis = axis / np.linalg.norm(axis); a = math.cos(ang / 2); b, c, d = -axis * math.sin(ang / 2)
    return np.array([[a * a + b * b - c * c - d * d, 2 * (b * c + a * d), 2 * (b * d - a * c)],
                     [2 * (b * c - a * d), a * a + c * c - b * b - d * d, 2 * (c * d + a * b)],
                     [2 * (b * d + a * c), 2 * (c * d - a * b), a * a + d * d - b * b - c * c]])


def settle(V, com):
    """Rolls the points about their lowest point, then an edge, until three touch the ground with the centre of mass
    above their triangle: how a piece dropped gently onto flat sand comes to rest."""
    P = V - [0, 0, V[:, 2].min()]; c = com - [0, 0, V[:, 2].min()]
    sub = P[::max(1, len(P) // 20000)]
    def roll(pivot, axis_dir, P, c, sub):
        # rotate about the horizontal axis through pivot so the centre of mass goes down, until another point touches
        h = np.cross([0, 0, 1.0], axis_dir); h /= np.linalg.norm(h)
        if (c - pivot) @ h < 0: h = -h; axis_dir = -axis_dir
        s = (sub - pivot) @ h; z = sub[:, 2] - pivot[2]
        ok = s > 1e-4
        th = np.arctan2(z[ok], s[ok]); j = np.argmin(th); ang = th[j]
        Rm = rot(axis_dir, -ang)
        # (sign chosen so +h side goes down; checked below)
        f = lambda X: (X - pivot) @ Rm.T + pivot
        if f(c)[2] > c[2] + 1e-9:
            Rm = rot(axis_dir, ang); f = lambda X: (X - pivot) @ Rm.T + pivot
        P2, c2, sub2 = f(P), f(c), f(sub)
        lowz = P2[:, 2].min(); P2[:, 2] -= lowz; c2 = c2 - [0, 0, lowz]; sub2[:, 2] -= lowz
        return P2, c2, sub2
    A = sub[np.argmin(sub[:, 2])]
    hd = c - A; hd[2] = 0
    if np.linalg.norm(hd) > 1e-6:
        P, c, sub = roll(A, np.cross([0, 0, 1.0], hd / np.linalg.norm(hd)), P, c, sub)
    for it in range(12):
        touch = sub[sub[:, 2] < 1.5e-3]
        if len(touch) < 2: break
        # the support polygon: hull of touching points (2D); is the centre of mass inside?
        hull = hull2d(touch[:, :2])
        if len(hull) >= 3 and inside2d(c[:2], hull):
            break
        # roll about the hull edge nearest the centre of mass, towards it
        if len(hull) < 3:
            a, b = touch[np.argmin(touch[:, 0] + touch[:, 1])], touch[np.argmax(touch[:, 0] + touch[:, 1])]
            if len(hull) == 2: a, b = np.append(hull[0], 0), np.append(hull[1], 0)
        else:
            best = None
            for k in range(len(hull)):
                p, q = hull[k], hull[(k + 1) % len(hull)]
                e = q - p; nrm = np.array([e[1], -e[0]]); nrm /= np.linalg.norm(nrm)
                dist = (c[:2] - p) @ nrm
                if best is None or dist > best[0]: best = (dist, p, q)
            a, b = np.append(best[1], 0), np.append(best[2], 0)
        ax = b - a; ax[2] = 0
        if np.linalg.norm(ax) < 1e-6: break
        P, c, sub = roll(a, ax / np.linalg.norm(ax), P, c, sub)
    # (origin on the ground under the middle of the footprint)
    mid = (P[:, :2].min(0) + P[:, :2].max(0)) / 2
    P[:, :2] -= mid; c[:2] -= mid
    return P, c


def hull2d(pts):
    pts = np.unique(np.round(pts, 6), axis=0)
    if len(pts) < 3: return pts
    pts = pts[np.lexsort((pts[:, 1], pts[:, 0]))]
    def half(ps):
        h = []
        for p in ps:
            while len(h) >= 2 and np.cross(h[-1] - h[-2], p - h[-2]) <= 0: h.pop()
            h.append(p)
        return h
    lower, upper = half(pts), half(pts[::-1])
    return np.array(lower[:-1] + upper[:-1])


def inside2d(p, hull):
    for k in range(len(hull)):
        a, b = hull[k], hull[(k + 1) % len(hull)]
        if np.cross(b - a, p - a) < -1e-9: return False
    return True


# ---------------------------------------------------------------- Blender: decimate, unwrap, bake, write
def new_object(name, me):
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); return ob


def decimated(src, name, tris):
    """A copy of src collapsed to about `tris` triangles (Blender's edge-collapse decimation keeps the uvs)."""
    ob = new_object(name, src.data.copy())
    have = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    md = ob.modifiers.new('dec', 'DECIMATE'); md.decimate_type = 'COLLAPSE'; md.ratio = min(1.0, tris / have)
    md.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear(); old = ob.data; ob.data = me; bpy.data.meshes.remove(old)
    me.materials.clear()
    for p in me.polygons: p.use_smooth = True
    return ob


def mark_seams(ob, islands):
    """Seams for a tidy unwrap: one island per limb (its stubs with it), opened along one line down its length, so
    the uvs are a few long strips rather than hundreds of scraps. Labels are smoothed and specks merged first."""
    import bmesh
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.faces.ensure_lookup_table()
    C = np.array([f.calc_center_median() for f in bm.faces])
    lab, th, side = islands(C)
    nb = [[g.index for e in f.edges for g in e.link_faces if g is not f] for f in bm.faces]
    for it in range(3):
        new = lab.copy()
        for i, ns in enumerate(nb):
            vals, cnt = np.unique(lab[ns], return_counts=True)
            if cnt.max() >= 2 and vals[cnt.argmax()] != lab[i]: new[i] = vals[cnt.argmax()]
        lab = new
    # (specks: connected runs of one label under 40 faces join the neighbour they share most edges with)
    for it in range(3):
        seen = np.zeros(len(lab), bool)
        for i in range(len(lab)):
            if seen[i]: continue
            comp, stack = [i], [i]; seen[i] = True
            while stack:
                j = stack.pop()
                for k in nb[j]:
                    if not seen[k] and lab[k] == lab[i]: seen[k] = True; stack.append(k); comp.append(k)
            if len(comp) < 40:
                out = [lab[k] for j in comp for k in nb[j] if lab[k] != lab[i]]
                if out:
                    v, c = np.unique(out, return_counts=True); lab[comp] = v[c.argmax()]
    n = 0
    for e in bm.edges:
        fs = e.link_faces
        if len(fs) != 2: e.seam = True; continue
        a, b = fs[0].index, fs[1].index
        e.seam = bool(lab[a] != lab[b] or (lab[a] < 1000 and side[a] and side[b] and abs(th[a] - th[b]) > math.pi))
        n += e.seam
    # (scraps: an island of a few faces, cut off by seams that zig-zag, joins the neighbour it shares most edges with;
    # a lone sliver would otherwise be scaled up to fill a large piece of the map)
    for it in range(4):
        isl = -np.ones(len(bm.faces), int); k = 0
        for f in bm.faces:
            if isl[f.index] >= 0: continue
            isl[f.index] = k; st = [f]
            while st:
                g = st.pop()
                for e in g.edges:
                    if e.seam: continue
                    for h in e.link_faces:
                        if isl[h.index] < 0: isl[h.index] = k; st.append(h)
            k += 1
        size = np.bincount(isl)
        changed = 0
        for i in np.where(size < 24)[0]:
            share = {}
            for f in (f for f in bm.faces if isl[f.index] == i):
                for e in f.edges:
                    if e.seam and len(e.link_faces) == 2:
                        o = [h for h in e.link_faces if h is not f][0]
                        if isl[o.index] != i: share.setdefault(isl[o.index], []).append(e)
            if share:
                for e in max(share.values(), key=len): e.seam = False
                changed += 1
        if not changed: break
    bm.to_mesh(ob.data); bm.free()
    print(ob.name, 'islands', len(np.unique(lab)), 'seam edges', n, flush=True)


def select_only(*obs, active=None):
    for o in bpy.context.scene.objects: o.select_set(False)
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or obs[0]


def build(pid):
    V, Q, col, occ, grain, islands = make_piece(pid)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'
    sc.view_settings.view_transform = 'Standard'
    me = bpy.data.meshes.new(pid + '_fine'); me.from_pydata(V.tolist(), [], Q.tolist()); me.update()
    for p in me.polygons: p.use_smooth = True
    fine = new_object(pid + '_fine', me)
    a = me.attributes.new('col', 'FLOAT_COLOR', 'POINT'); a.data.foreach_set('color', np.concatenate([col, np.ones((len(col), 1))], 1).astype(np.float32).ravel())
    g = me.attributes.new('grain', 'FLOAT_VECTOR', 'POINT'); g.data.foreach_set('vector', grain.astype(np.float32).ravel())
    # the fine mesh's bake material: its colour, with the finest streaks along the grain added in the shader
    fm = bpy.data.materials.new('fine'); nt = fm.node_tree if fm.node_tree else None
    fm.use_nodes = True; nt = fm.node_tree; N = nt.nodes; Lk = nt.links
    for n in list(N): N.remove(n)
    outn = N.new('ShaderNodeOutputMaterial'); em = N.new('ShaderNodeEmission')
    at = N.new('ShaderNodeAttribute'); at.attribute_name = 'col'
    gr = N.new('ShaderNodeAttribute'); gr.attribute_name = 'grain'
    mp = N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (420, 420, 14)
    Lk.new(gr.outputs['Vector'], mp.inputs['Vector'])
    nz = N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 1.0; nz.inputs['Detail'].default_value = 3
    Lk.new(mp.outputs['Vector'], nz.inputs['Vector'])
    rm = N.new('ShaderNodeMapRange'); rm.inputs['From Min'].default_value = 0.3; rm.inputs['From Max'].default_value = 0.7
    # (the branches' red wood shows its fine grain more strongly than bleached beach wood, T-930)
    red = PIECES[pid][2] == 'red'
    rm.inputs['To Min'].default_value = 0.62 if red else 0.82; rm.inputs['To Max'].default_value = 1.2 if red else 1.12
    Lk.new(nz.outputs['Fac'], rm.inputs['Value'])
    mul = N.new('ShaderNodeMix'); mul.data_type = 'RGBA'; mul.blend_type = 'MULTIPLY'; mul.inputs['Factor'].default_value = 1.0
    Lk.new(at.outputs['Color'], mul.inputs[6]); Lk.new(rm.outputs['Result'], mul.inputs[7])
    Lk.new(mul.outputs[2], em.inputs['Color'])
    Lk.new(em.outputs['Emission'], outn.inputs['Surface'])
    # (the AO bake reads the geometry, the emission bake the colour; the same material serves both)
    me.materials.append(fm)

    # (the levels come from a voxel remesh of the fine mesh (OpenVDB, in Blender): a clean two-manifold that the
    # edge-collapse decimation can take all the way down; surface nets leave a few four-face edges that stop it)
    clean = new_object(pid + '_clean', me.copy())
    rm_ = clean.modifiers.new('rm', 'REMESH'); rm_.mode = 'VOXEL'; rm_.voxel_size = CELL * 1.25; rm_.adaptivity = 0
    dg = bpy.context.evaluated_depsgraph_get(); cm = bpy.data.meshes.new_from_object(clean.evaluated_get(dg))
    clean.modifiers.clear(); clean.data = cm; clean.hide_render = True
    # (crumbs the remesh leaves, closed bits of a few faces, would decimate to slivers: dropped)
    import bmesh
    bm = bmesh.new(); bm.from_mesh(cm); bm.faces.ensure_lookup_table()
    comp = -np.ones(len(bm.faces), int); k = 0
    for f in bm.faces:
        if comp[f.index] >= 0: continue
        comp[f.index] = k; st = [f]
        while st:
            g = st.pop()
            for e in g.edges:
                for h in e.link_faces:
                    if comp[h.index] < 0: comp[h.index] = k; st.append(h)
        k += 1
    size = np.bincount(comp)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if size[comp[f.index]] < 0.01 * size.max()], context='FACES')
    bm.to_mesh(cm); bm.free()
    print(pid, 'remesh pieces', k, 'kept', int((size >= 0.01 * size.max()).sum()), flush=True)
    LODS = LODS_OPT or LODS_FOR.get(pid, LODS_DEFAULT)
    lod = [decimated(clean, f'{pid}_LOD0', LODS[0])]
    # unwrap the finest level once
    import bmesh
    bm = bmesh.new(); bm.from_mesh(lod[0].data); bmesh.ops.dissolve_degenerate(bm, dist=2e-4, edges=bm.edges[:])
    bmesh.ops.triangulate(bm, faces=bm.faces[:]); bm.to_mesh(lod[0].data); bm.free()
    mark_seams(lod[0], islands)
    select_only(lod[0])
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.004)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, margin=0.006, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    lod.append(decimated(lod[0], f'{pid}_LOD1', LODS[1]))
    lod.append(decimated(lod[0], f'{pid}_LOD2', LODS[2]))
    for o in lod[1:]: o.hide_render = True

    # bake targets and the low-poly material (which is also the one rendered and written)
    imgs = {}
    for key, size, nc in (('colour', MAPS, False), ('normal', int(opt('--nmap', str(MAPS // 2))), True), ('occlusion', MAPS // 4, True)):
        im = bpy.data.images.new(f'{pid}_{key}', size, size, alpha=False)
        im.colorspace_settings.name = 'Non-Color' if nc else 'sRGB'
        imgs[key] = im
    lm = bpy.data.materials.new('wood'); lm.use_nodes = True; nt = lm.node_tree; N = nt.nodes; Lk = nt.links
    bs = N['Principled BSDF']; bs.inputs['Roughness'].default_value = 1.0; bs.inputs['Specular IOR Level'].default_value = 0.08
    tex = {k: N.new('ShaderNodeTexImage') for k in imgs}
    for k, t in tex.items(): t.image = imgs[k]
    for o in lod: o.data.materials.append(lm)

    sc.render.bake.use_selected_to_active = True
    sc.render.bake.cage_extrusion = 0.02
    sc.render.bake.max_ray_distance = 0.06
    sc.render.bake.margin = 6
    select_only(fine, lod[0], active=lod[0])
    for key, typ, samples in (('colour', 'EMIT', 1), ('normal', 'NORMAL', 4), ('occlusion', 'AO', 128)):
        for n in N: n.select = False
        N.active = tex[key]; tex[key].select = True
        sc.cycles.samples = samples
        kw = dict(type=typ)
        if typ == 'NORMAL': kw.update(normal_space='TANGENT')
        bpy.ops.object.bake(**kw)
        imgs[key].pack()  # (keep the baked pixels: a generated image would be made afresh, black, at render time)
        print(pid, 'baked', key, flush=True)

    # wire the maps for the render: colour (darkened a little by the occlusion), tangent-space normal
    nm = N.new('ShaderNodeNormalMap'); Lk.new(tex['normal'].outputs['Color'], nm.inputs['Color']); Lk.new(nm.outputs['Normal'], bs.inputs['Normal'])
    mix = N.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'; mix.inputs['Factor'].default_value = 0.6
    Lk.new(tex['colour'].outputs['Color'], mix.inputs[6]); Lk.new(tex['occlusion'].outputs['Color'], mix.inputs[7])
    Lk.new(mix.outputs[2], bs.inputs['Base Color'])

    if RENDER: render(pid, lod[0], fine)
    os.makedirs(OUT, exist_ok=True)
    tmp = os.path.join(OUT, '.tmp'); os.makedirs(tmp, exist_ok=True)
    files = {}
    soften(imgs['occlusion'])
    # (T-930: the normal map at quality 75 rather than 84, which shows no banding on the sheets and saves about a third
    # of its bytes)
    for key, q in (('colour', int(opt('--qc', '76'))), ('normal', int(opt('--qn', '75'))), ('occlusion', 70)):
        f = os.path.join(tmp, f'{pid}-{key}.webp')
        save_jpeg(imgs[key], f, q)
        files[key] = f
    write_glb(pid, lod, files, os.path.join(OUT, pid + '.glb'))
    if '--keep' in argv: bpy.ops.wm.save_as_mainfile(filepath=os.path.join(tmp, pid + '.blend'))
    if '--keep' not in argv:
        for f in files.values(): os.remove(f)
        try: os.rmdir(tmp)
        except OSError: pass


def soften(im):
    """A 3 x 3 box blur on the occlusion map: takes out the bake's sampling noise, which would only cost bytes."""
    w, h = im.size; px = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(px); a = px.reshape(h, w, 4)
    p = np.pad(a[..., :3], ((1, 1), (1, 1), (0, 0)), mode='edge')
    a[..., :3] = sum(p[i:i + h, j:j + w] for i in range(3) for j in range(3)) / 9
    im.pixels.foreach_set(a.ravel())


def save_jpeg(im, path, q):
    """Writes a baked image's bytes as lossy WebP as they are (no view transform: the colour map is already sRGB)."""
    im.file_format = 'WEBP'
    im.save(filepath=path, quality=q)


def mesh_arrays(ob):
    """Triangles, and per corner-unique (vertex, uv) the position, normal and uv, from a Blender mesh."""
    me = ob.data; me.calc_loop_triangles()
    nl = len(me.loops)
    lv = np.empty(nl, np.int64); me.loops.foreach_get('vertex_index', lv)
    uv = np.empty(nl * 2, np.float32); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    cn = np.empty(nl * 3, np.float32); me.corner_normals.foreach_get('vector', cn); cn = cn.reshape(-1, 3)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    lt = np.empty(len(me.loop_triangles) * 3, np.int64); me.loop_triangles.foreach_get('loops', lt)
    key = np.stack([lv, np.round(uv[:, 0] * 65535).astype(np.int64), np.round(uv[:, 1] * 65535).astype(np.int64)], 1)
    uk, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    pos = co[lv[first]]; nrm = cn[first]; uvs = uv[first]
    # (smooth normals per vertex: the mean of its corners' normals, so a uv seam does not crease the shading)
    vn = np.zeros((len(co), 3)); np.add.at(vn, lv, cn); vn /= np.linalg.norm(vn, axis=1)[:, None] + 1e-12
    nrm = vn[lv[first]]
    return pos, nrm, uvs, inv[lt].reshape(-1, 3)


def write_glb(pid, lod, files, path):
    """One binary glTF: three levels as nodes `<id>_LOD0..2` sharing one material and its three maps. Only core glTF
    2.0 layouts for the geometry (specification 2.0.1, section 3.7.2.1): positions and normals float32, uvs unsigned
    short normalised, indices unsigned short; y up (Blender's z), metres, the nodes with no transform. T-930: the first
    files quantised them under KHR_mesh_quantization, which Godot 4.7 refuses. The one extension left is
    EXT_texture_webp for the maps, required (no fallback image), which Godot 4.7.2 and Blender 5.1.2 both read. (A small
    JPEG fallback was tried to make it optional; Blender's importer then loads the fallback, not the WebP, by default.)"""
    bin_ = bytearray(); views = []; accs = []
    def view(data, target=None, stride=None):
        while len(bin_) % 4: bin_.append(0)
        v = dict(buffer=0, byteOffset=len(bin_), byteLength=len(data))
        if target: v['target'] = target
        if stride: v['byteStride'] = stride
        bin_.extend(data); views.append(v); return len(views) - 1
    def acc(vw, ctype, count, typ, norm=False, mn=None, mx=None):
        a = dict(bufferView=vw, componentType=ctype, count=int(count), type=typ)
        if norm: a['normalized'] = True
        if mn is not None: a['min'] = [float(x) for x in mn]; a['max'] = [float(x) for x in mx]
        accs.append(a); return len(accs) - 1
    meshes, nodes = [], []
    for k, ob in enumerate(lod):
        pos, nrm, uvs, tri = mesh_arrays(ob)
        # Blender z-up to glTF y-up: (x, y, z) -> (x, z, -y)
        pos = np.stack([pos[:, 0], pos[:, 2], -pos[:, 1]], 1).astype(np.float32)
        nrm = np.stack([nrm[:, 0], nrm[:, 2], -nrm[:, 1]], 1)
        nrm = (nrm / (np.linalg.norm(nrm, axis=1)[:, None] + 1e-12)).astype(np.float32)
        # (glTF's v runs down from the image's top)
        qu = np.round(np.clip(np.stack([uvs[:, 0], 1 - uvs[:, 1]], 1), 0, 1) * 65535).astype(np.uint16)
        ia = view(tri.astype(np.uint16).tobytes(), 34963)
        pa = acc(view(pos.tobytes(), 34962, 12), 5126, len(pos), 'VEC3', False, pos.min(0), pos.max(0))
        na = acc(view(nrm.tobytes(), 34962, 12), 5126, len(nrm), 'VEC3')
        ua = acc(view(qu.tobytes(), 34962, 4), 5123, len(qu), 'VEC2', True)
        ix = acc(ia, 5123, tri.size, 'SCALAR')
        meshes.append(dict(name=f'{pid}_LOD{k}', primitives=[dict(attributes=dict(POSITION=pa, NORMAL=na, TEXCOORD_0=ua), indices=ix, material=0)]))
        nodes.append(dict(name=f'{pid}_LOD{k}', mesh=k))
        print(pid, f'LOD{k}', 'tris', len(tri), 'verts', len(pos), 'verts/tri %.3f' % (len(pos) / len(tri)), flush=True)
    geometry = len(bin_)
    images = []
    for key in ('colour', 'normal', 'occlusion'):
        with open(files[key], 'rb') as fh: images.append(dict(name=key, mimeType='image/webp', bufferView=view(fh.read())))
    while len(bin_) % 4: bin_.append(0)
    doc = dict(
        asset=dict(version='2.0', generator='Foliage scripts/blender/driftwood.py', copyright='MIT (original work)'),
        extensionsUsed=['EXT_texture_webp'], extensionsRequired=['EXT_texture_webp'],
        scene=0, scenes=[dict(name=pid, nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes,
        materials=[dict(name=pid, pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0.0, roughnessFactor=1.0),
                        normalTexture=dict(index=1), occlusionTexture=dict(index=2))],
        textures=[dict(sampler=0, extensions=dict(EXT_texture_webp=dict(source=i))) for i in range(3)], samplers=[dict(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)],
        images=images, accessors=accs, bufferViews=views, buffers=[dict(byteLength=len(bin_))])
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(bin_)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, total))
        fh.write(struct.pack('<II', len(js), 0x4E4F534A)); fh.write(js)
        fh.write(struct.pack('<II', len(bin_), 0x004E4942)); fh.write(bytes(bin_))
    sizes = {k: os.path.getsize(f) for k, f in files.items()}
    print(pid, 'glb', total, 'bytes; maps', sizes, 'geometry', geometry, 'json', len(js), flush=True)


def render(pid, low, fine):
    """The shipped low-poly piece with its baked maps, from three views, on pale sand."""
    import mathutils
    sc = bpy.context.scene
    fine.hide_render = True
    sc.cycles.samples = 48; sc.cycles.use_denoising = True
    sc.render.resolution_x = 900; sc.render.resolution_y = 675
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGB'
    sc.view_settings.view_transform = 'AgX'
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.35, 0.4, 0.5, 1); w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.6
    bpy.ops.mesh.primitive_plane_add(size=20); gp = bpy.context.object
    gm = bpy.data.materials.new('g'); gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.32, 0.29, 0.25, 1)
    gp.data.materials.append(gm)
    sun = bpy.data.lights.new('sun', 'SUN'); sun.energy = 3.5; sun.angle = 0.05
    so = bpy.data.objects.new('sun', sun); sc.collection.objects.link(so); so.rotation_euler = (0.75, 0.2, 0.9)
    cam = bpy.data.cameras.new('c'); cam.lens = 50; co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co
    bb = np.array([low.matrix_world @ mathutils.Vector(c) for c in low.bound_box]); cen = (bb.min(0) + bb.max(0)) / 2; ext = np.linalg.norm(bb.max(0) - bb.min(0))
    os.makedirs(RENDER, exist_ok=True)
    for vi, (az, el, dist) in enumerate(((-0.6, 0.45, 1.0), (1.9, 0.75, 1.0), (-0.2, 0.22, 0.6))):
        dv = mathutils.Vector((math.cos(az) * math.cos(el), math.sin(az) * math.cos(el), math.sin(el)))
        co.location = mathutils.Vector(cen) + dv * ext * 1.35 * dist
        co.rotation_euler = (mathutils.Vector(cen) - co.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(RENDER, f'{pid}-v{vi}.png'); bpy.ops.render.render(write_still=True)


for pid in (PIECES if WHICH == 'all' else WHICH.split(',')):
    build(pid)
print('done')
