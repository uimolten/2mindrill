"""
Builds the rigged football player used by the 3D field and exports it as
public/models/player.glb.

    blender --background --factory-startup --python scripts/blender/build_player.py -- public/models/player.glb [--blend player.blend]

Everything is generated from code: the mesh (helmet, facemask, shoulder pads,
jersey, pants, socks, cleats), an armature with the same joint names as the
procedural rig in lib/three/player.ts, and one action per animation clip.

Conventions
- Blender is Z-up and the player faces -Y; the glTF exporter turns that into
  Y-up facing +Z, which is what lib/three expects.
- Material names are the contract with the code: helmet, mask, jersey, pants,
  socks, trim are recolored per team; jersey carries UVs for the number
  texture (see jerseyTexture in lib/three/textures.ts for the layout).
- The poses are a port of lib/three/poses.ts. They are written as rotations in
  a world-aligned frame (three.js axes, X-Y-Z intrinsic Euler) and converted to
  each bone's local frame, so a pose means the same thing in both rigs.
"""

import json
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
# Optional: --blend <path> also saves the built scene (mesh, rig, actions) as an editable .blend
BLEND = ARGS[ARGS.index("--blend") + 1] if "--blend" in ARGS else None
OUT = next((a for i, a in enumerate(ARGS) if not a.startswith("--") and (i == 0 or ARGS[i - 1] != "--blend")), "player.glb")
FPS = 30

# ---------------------------------------------------------------------------
# Skeleton (meters). Same segment lengths as lib/three/player.ts.
THIGH, SHIN, ANKLE_H = 0.45, 0.44, 0.085
UPPER_ARM, FOREARM = 0.30, 0.27
HIP_Z = THIGH + SHIN + ANKLE_H  # 0.975
PELVIS_Z = HIP_Z + 0.04
SPINE_Z = PELVIS_Z + 0.10
CHEST_Z = SPINE_Z + 0.30
NECK_Z = CHEST_Z + 0.13
HEAD_Z = NECK_Z + 0.085
HEAD_Y = -0.015
SH_X, SH_Z = 0.235, CHEST_Z + 0.03
EL_Z = SH_Z - UPPER_ARM
WR_Z = EL_Z - FOREARM
HIP_X = 0.10
KN_Z = HIP_Z - THIGH
AN_Z = KN_Z - SHIN

# name: (head, tail, parent)
BONES = {
    "pelvis": ((0, 0, PELVIS_Z), (0, 0, SPINE_Z), None),
    "spine": ((0, 0, SPINE_Z), (0, 0, CHEST_Z), "pelvis"),
    "chest": ((0, 0, CHEST_Z), (0, 0, NECK_Z), "spine"),
    "neck": ((0, 0, NECK_Z), (0, HEAD_Y, HEAD_Z), "chest"),
    "head": ((0, HEAD_Y, HEAD_Z), (0, HEAD_Y, HEAD_Z + 0.2), "neck"),
}
for side, s in (("L", 1), ("R", -1)):
    BONES[f"sh{side}"] = ((s * SH_X, 0, SH_Z), (s * SH_X, 0, EL_Z), "chest")
    BONES[f"el{side}"] = ((s * SH_X, 0, EL_Z), (s * SH_X, 0, WR_Z), f"sh{side}")
    BONES[f"wr{side}"] = ((s * SH_X, 0, WR_Z), (s * SH_X, 0, WR_Z - 0.11), f"el{side}")
    BONES[f"hip{side}"] = ((s * HIP_X, 0, HIP_Z), (s * HIP_X, 0, KN_Z), "pelvis")
    BONES[f"kn{side}"] = ((s * HIP_X, 0, KN_Z), (s * HIP_X, 0, AN_Z), f"hip{side}")
    BONES[f"an{side}"] = ((s * HIP_X, 0, AN_Z), (s * HIP_X, -0.16, 0.02), f"kn{side}")
JOINTS = list(BONES.keys())

# ---------------------------------------------------------------------------
# Scene reset

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS

# ---------------------------------------------------------------------------
# Materials

MATS = {}


def material(name, color, roughness=0.6, metallic=0.0, double=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    r, g, b = (int(color[i : i + 2], 16) / 255 for i in (1, 3, 5))
    srgb = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    bsdf.inputs["Base Color"].default_value = (srgb(r), srgb(g), srgb(b), 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    m.use_backface_culling = not double
    MATS[name] = m
    return m


material("helmet", "#C8102E", 0.25, 0.1, double=True)
material("mask", "#1A1A1A", 0.35, 0.6)
material("jersey", "#C8102E", 0.62)
material("pants", "#F4F4F4", 0.55)
material("socks", "#C8102E", 0.75)
material("trim", "#111111", 0.6)
material("skin", "#7A5236", 0.6)
material("glove", "#151515", 0.5)
material("tape", "#F2F2F2", 0.8)
material("cleat", "#F4F4F4", 0.45)
material("dark", "#161616", 0.85)
MAT_ORDER = list(MATS.keys())
MI = {n: i for i, n in enumerate(MAT_ORDER)}

# ---------------------------------------------------------------------------
# Mesh building: everything goes into one bmesh with a deform layer for weights.

bm = bmesh.new()
deform = bm.verts.layers.deform.verify()
uvl = bm.loops.layers.uv.verify()
GI = {n: i for i, n in enumerate(JOINTS)}


def weigh(v, weights):
    d = v[deform]
    for name, w in weights.items():
        if w > 1e-4:
            d[GI[name]] = w


def smooth01(a, b, x):
    k = min(1.0, max(0.0, (x - a) / (b - a)))
    return k * k * (3 - 2 * k)


def blend_weights(a, b, k):
    if k <= 0:
        return {a: 1.0}
    if k >= 1:
        return {b: 1.0}
    return {a: 1 - k, b: k}


def lathe(profile, segs, center=(0, 0), sx=1.0, sy=1.0, weight_fn=None, mat_fn=None, mat="skin", cap_top=True, cap_bottom=True, phase=0.0):
    """Surface of revolution around a vertical axis through `center`.
    profile: list of (radius, z) bottom to top. Returns the faces made."""
    cx, cy = center
    rings = []
    for r, z in profile:
        ring = []
        for i in range(segs):
            a = phase + 2 * math.pi * i / segs
            v = bm.verts.new((cx + math.cos(a) * r * sx, cy + math.sin(a) * r * sy, z))
            if weight_fn:
                weigh(v, weight_fn(v.co))
            ring.append(v)
        rings.append(ring)
    faces = []
    for k in range(len(rings) - 1):
        lo, hi = rings[k], rings[k + 1]
        for i in range(segs):
            j = (i + 1) % segs
            f = bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
            faces.append(f)
    if cap_bottom:
        faces.append(bm.faces.new(list(reversed(rings[0]))))
    if cap_top:
        faces.append(bm.faces.new(rings[-1]))
    for f in faces:
        c = f.calc_center_median()
        f.material_index = MI[mat_fn(c, f) if mat_fn else mat]
        f.smooth = True
    return faces


def ellipsoid(center, radii, mat, weights, segs=16, rings=10, cut=None):
    """UV sphere scaled to `radii`; `cut(local_point, normal)` deletes faces."""
    res = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    for v in verts:
        n = v.co.copy()
        v.co = Vector((cx + n.x * radii[0], cy + n.y * radii[1], cz + n.z * radii[2]))
        weigh(v, weights)
    faces = {f for v in verts for f in v.link_faces}
    if cut:
        doomed = []
        for f in faces:
            c = f.calc_center_median()
            local = Vector(((c.x - cx) / radii[0], (c.y - cy) / radii[1], (c.z - cz) / radii[2]))
            if cut(local):
                doomed.append(f)
        bmesh.ops.delete(bm, geom=doomed, context="FACES")
        faces -= set(doomed)
        loose = [v for v in verts if v.is_valid and not v.link_faces]
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    for f in faces:
        f.material_index = MI[mat]
        f.smooth = True
    return faces


def frames_along(pts, closed=False):
    """Tangent and a parallel-transported normal at each point (no twisting at bends)."""
    n = len(pts)
    tans = []
    for i in range(n):
        if closed:
            t = pts[(i + 1) % n] - pts[(i - 1) % n]
        else:
            t = pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]
        tans.append(t.normalized())
    ref = Vector((0, 0, 1)) if abs(tans[0].z) < 0.9 else Vector((1, 0, 0))
    u = tans[0].cross(ref).normalized()
    us = [u]
    for i in range(1, n):
        q = tans[i - 1].rotation_difference(tans[i])
        u = (q @ u)
        u = (u - tans[i] * u.dot(tans[i])).normalized()
        us.append(u)
    return tans, us


def tube(points, radius, mat, weights, segs=6, smooth=True, closed=False, caps=True):
    """Tube along a polyline (facemask bars, straps, rims). radius may be a list per point."""
    pts = [Vector(p) for p in points]
    tans, us = frames_along(pts, closed)
    rads = radius if isinstance(radius, (list, tuple)) else [radius] * len(pts)
    rings = []
    for p, t, u, r in zip(pts, tans, us, rads):
        w = t.cross(u).normalized()
        ring = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            v = bm.verts.new(p + (u * math.cos(a) + w * math.sin(a)) * r)
            weigh(v, weights(v.co) if callable(weights) else weights)
            ring.append(v)
        rings.append(ring)
    pairs = [(rings[k], rings[k + 1], 0) for k in range(len(rings) - 1)]
    if closed:
        # Join the last ring to the first at the index offset that lines them up best
        a, b = rings[-1], rings[0]
        best = min(range(segs), key=lambda o: sum((a[i].co - b[(i + o) % segs].co).length for i in range(segs)))
        pairs.append((a, b, best))
    faces = []
    for lo, hi, o in pairs:
        for i in range(segs):
            j = (i + 1) % segs
            faces.append(bm.faces.new((lo[i], lo[j], hi[(j + o) % segs], hi[(i + o) % segs])))
    if caps and not closed:
        faces.append(bm.faces.new(list(reversed(rings[0]))))
        faces.append(bm.faces.new(rings[-1]))
    for f in faces:
        f.material_index = MI[mat]
        f.smooth = smooth
    return faces


def box(center, size, mat, weights, smooth=False):
    res = bmesh.ops.create_cube(bm, size=1.0)
    for v in res["verts"]:
        v.co = Vector((center[0] + v.co.x * size[0], center[1] + v.co.y * size[1], center[2] + v.co.z * size[2]))
        weigh(v, weights)
    for f in {f for v in res["verts"] for f in v.link_faces}:
        f.material_index = MI[mat]
        f.smooth = smooth


def se(c, a, p):
    """Superellipse coordinate: p = 2 is an ellipse, larger is squarer."""
    return math.copysign(abs(c) ** (2.0 / p), c)


def se_ring(cx, cy, z, rx, ryf, ryb, n, p=2.0, phase=None):
    """Horizontal ring, counter-clockwise from above; front (-y) uses ryf, back ryb."""
    phase = math.pi / n if phase is None else phase
    pts = []
    for i in range(n):
        a = phase + 2 * math.pi * i / n
        x = se(math.cos(a), a, p) * rx
        s = math.sin(a)
        y = se(s, a, p) * (ryf if s < 0 else ryb)
        pts.append(Vector((cx + x, cy + y, z)))
    return pts


def loft(rings, weight_fn, mats, cap_first=False, cap_last=False, smooth=True):
    """Quads between consecutive closed rings of points (all the same count).
    mats: one material for every band, or a list with one per band (len(rings) - 1)."""
    vr = []
    for ring in rings:
        row = []
        for p in ring:
            v = bm.verts.new(p)
            weigh(v, weight_fn(v.co))
            row.append(v)
        vr.append(row)
    n = len(rings[0])
    faces = []
    for k in range(len(vr) - 1):
        lo, hi = vr[k], vr[k + 1]
        m = mats if isinstance(mats, str) else mats[k]
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
            f.material_index = MI[m]
            faces.append(f)
    first = mats if isinstance(mats, str) else mats[0]
    last = mats if isinstance(mats, str) else mats[-1]
    if cap_first:
        f = bm.faces.new(list(reversed(vr[0])))
        f.material_index = MI[first]
        faces.append(f)
    if cap_last:
        f = bm.faces.new(vr[-1])
        f.material_index = MI[last]
        faces.append(f)
    for f in faces:
        f.smooth = smooth
    return faces


def merge(*parts):
    """Sums weight dicts given as (dict, factor) pairs."""
    out = {}
    for d, k in parts:
        for n, w in d.items():
            out[n] = out.get(n, 0.0) + w * k
    return out


SLEEVE_FACES = set()

# --- Torso: a fitted jersey over the pads, tapering from the chest to the waist -----
# Rings: (z, half width, front half depth, back half depth, squareness)
TORSO = [
    (0.995, 0.150, 0.114, 0.110, 2.4), (1.05, 0.155, 0.118, 0.112, 2.4), (1.10, 0.161, 0.121, 0.115, 2.4),
    (1.16, 0.171, 0.127, 0.119, 2.5), (1.22, 0.184, 0.133, 0.125, 2.5), (1.28, 0.197, 0.139, 0.131, 2.6),
    (1.33, 0.209, 0.144, 0.137, 2.7), (1.38, 0.221, 0.149, 0.142, 2.8), (1.43, 0.236, 0.150, 0.146, 2.9),
    (1.475, 0.240, 0.146, 0.144, 2.9), (1.515, 0.228, 0.136, 0.135, 2.8), (1.55, 0.198, 0.120, 0.119, 2.6),
    (1.575, 0.152, 0.103, 0.101, 2.3), (1.592, 0.112, 0.089, 0.085, 2.2), (1.601, 0.092, 0.077, 0.073, 2.1),
    # The collar rolls inward: a recessed neck opening
    (1.594, 0.083, 0.070, 0.066, 2.0), (1.575, 0.079, 0.066, 0.062, 2.0),
]
TORSO_SEGS = 40


def torso_weights(co):
    z = co.z
    # The waist bends above the belt: the pants and belt stay with the pelvis, the
    # jersey stretches over the small of the back
    if z < SPINE_Z + 0.065:
        w = blend_weights("pelvis", "spine", smooth01(SPINE_Z - 0.035, SPINE_Z + 0.065, z))
    else:
        w = blend_weights("spine", "chest", smooth01(CHEST_Z - 0.1, CHEST_Z + 0.02, z))
    # Armpit: the side of the rib cage follows the upper arm a little
    ax = abs(co.x)
    k = 0.22 * smooth01(0.15, 0.22, ax) * smooth01(1.27, 1.36, z) * (1 - smooth01(1.43, 1.50, z))
    if k > 0:
        sh = "shL" if co.x > 0 else "shR"
        w = merge((w, 1 - k), ({sh: 1.0}, k))
    return w


loft([se_ring(0, 0, z, rx, f, b, TORSO_SEGS, p) for z, rx, f, b, p in TORSO], torso_weights, "jersey")
# Collar trim on the rolled edge
tube([Vector((math.cos(a) * 0.088, math.sin(a) * (0.075 if math.sin(a) < 0 else 0.071), 1.599)) for a in [i * 2 * math.pi / 24 for i in range(24)]],
     0.0075, "trim", {"chest": 1}, segs=6, closed=True)

# --- Shoulder pads: a sloping cap over each shoulder, under the jersey ------------
# The cap is broad and a little squared; it overhangs the torso front and back and
# ends in a rolled edge that arches over the top of the arm.
PAD_U, PAD_V = 22, 8
for s in (1, -1):
    cx, cy, cz = s * 0.185, 0.0, 1.462
    rx, ry, rz = 0.142, 0.160, 0.082
    tilt = Matrix.Rotation(s * 0.32, 3, "Y")  # outer side lower
    rings = []
    lat = [math.pi / 2 - (math.pi / 2 + 0.30) * (k / PAD_V) ** 0.9 for k in range(1, PAD_V + 1)]
    for k, phi in enumerate(lat):
        ring = []
        for i in range(PAD_U):
            a = math.pi / PAD_U + 2 * math.pi * i / PAD_U
            ca, sa = math.cos(a), math.sin(a)
            loc = Vector((se(ca, a, 3.0) * rx * math.cos(phi), se(sa, a, 3.0) * ry * math.cos(phi), math.sin(phi) * rz))
            ring.append(Vector((cx, cy, cz)) + tilt @ loc)
        rings.append(ring)
    # Rolled edge: below and just inside the last ring, so the pad shows a thick lip
    mid = Vector((cx, cy, cz))
    lip = [mid + (p - mid) * 0.94 - Vector((0, 0, 0.012)) for p in rings[-1]]
    rings.append(lip)
    # Underside: closes the pad, so there is no seeing in under it when the arm swings away
    rings += [[mid + (p - mid) * k + Vector((0, 0, dz)) for p in lip] for k, dz in ((0.7, 0.012), (0.35, 0.022))]
    rings.reverse()  # underside first, crown last: faces point out
    loft(rings, lambda co: {"chest": 1}, "jersey", cap_first=True)
    bm.verts.ensure_lookup_table()
    crown = [bm.verts[len(bm.verts) - PAD_U + i] for i in range(PAD_U)]
    pole = bm.verts.new(Vector((cx, cy, cz)) + tilt @ Vector((0, 0, rz)))
    weigh(pole, {"chest": 1})
    for i in range(PAD_U):
        f = bm.faces.new((crown[i], crown[(i + 1) % PAD_U], pole))
        f.material_index = MI["jersey"]
        f.smooth = True

# --- Pants: hips and seat, a belt over the tucked jersey -------------------------
# (z, half width, front, back, squareness)
HIPS = [
    (0.865, 0.050, 0.040, 0.050, 2.0), (0.885, 0.112, 0.080, 0.095, 2.2), (0.92, 0.158, 0.106, 0.128, 2.4),
    (0.965, 0.182, 0.117, 0.142, 2.5), (1.01, 0.180, 0.118, 0.136, 2.5), (1.05, 0.171, 0.121, 0.127, 2.5),
    (1.09, 0.169, 0.125, 0.122, 2.5), (1.112, 0.168, 0.125, 0.121, 2.5), (1.106, 0.160, 0.119, 0.114, 2.4),
]


def pants_weights(co):
    w = torso_weights(Vector((co.x, co.y, min(co.z, SPINE_Z - 0.035))))
    # Seat and groin: the lower hips follow the thighs part of the way
    k = 0.55 * smooth01(0.985, 0.875, co.z)
    if k > 0:
        fl = min(1.0, max(0.0, 0.5 + co.x / 0.12))
        w = merge((w, 1 - k), ({"hipL": fl, "hipR": 1 - fl}, k))
    return w


loft([se_ring(0, 0, z, rx, f, b, 32, p) for z, rx, f, b, p in HIPS], pants_weights, "pants", cap_first=True)
# Belt: a band standing proud of the waistband, with a buckle
BELT = [(1.078, 0.170, 0.126, 0.123), (1.082, 0.175, 0.131, 0.128), (1.110, 0.175, 0.131, 0.128), (1.115, 0.169, 0.126, 0.123)]
loft([se_ring(0, 0, z, rx, f, b, 32, 2.5) for z, rx, f, b in BELT], pants_weights, "dark", cap_first=False)
box((0, -0.132, 1.096), (0.046, 0.008, 0.03), "trim", pants_weights(Vector((0, -0.13, 1.096))))

# --- Legs: padded thighs, knee pads, socks over fitted calves -------------------------
# (z, half width, front, back, material of the band above)
LEG = [
    (0.07, 0.040, 0.039, 0.041, "socks"), (0.10, 0.042, 0.040, 0.044, "socks"), (0.145, 0.045, 0.042, 0.049, "socks"),
    (0.20, 0.050, 0.045, 0.058, "socks"), (0.25, 0.054, 0.047, 0.066, "socks"), (0.27, 0.055, 0.048, 0.069, "trim"),
    (0.31, 0.056, 0.048, 0.070, "socks"), (0.35, 0.055, 0.048, 0.065, "socks"), (0.385, 0.055, 0.050, 0.058, "socks"),
    (0.405, 0.056, 0.052, 0.056, "trim"), (0.44, 0.062, 0.058, 0.058, "pants"),
    # Knee: support loops either side of the joint and a pad on the front
    (0.47, 0.066, 0.064, 0.060, "pants"), (0.497, 0.068, 0.070, 0.061, "pants"), (0.525, 0.069, 0.072, 0.062, "pants"),
    (0.553, 0.071, 0.072, 0.064, "pants"), (0.585, 0.074, 0.074, 0.068, "pants"),
    # Thigh pads bulge the front of the thigh
    (0.635, 0.080, 0.084, 0.076, "pants"), (0.69, 0.086, 0.097, 0.083, "pants"), (0.75, 0.092, 0.104, 0.090, "pants"),
    (0.81, 0.097, 0.103, 0.096, "pants"), (0.865, 0.101, 0.098, 0.102, "pants"), (0.915, 0.103, 0.096, 0.106, "pants"),
    (0.96, 0.096, 0.090, 0.102, "pants"), (1.0, 0.078, 0.078, 0.088, "pants"),
]
LEG_SEGS = 18
for side, s in (("L", 1), ("R", -1)):
    hip, kn, an = f"hip{side}", f"kn{side}", f"an{side}"

    def leg_w(co, hip=hip, kn=kn, an=an):
        z = co.z
        if z < KN_Z - 0.06:
            return blend_weights(an, kn, smooth01(AN_Z - 0.01, AN_Z + 0.06, z))
        w = blend_weights(kn, hip, smooth01(KN_Z - 0.05, KN_Z + 0.08, z))
        # Groin: the top of the thigh stays partly with the pelvis
        k = 0.4 * smooth01(0.89, 1.0, z)
        return merge((w, 1 - k), ({"pelvis": 1.0}, k)) if k > 0 else w

    rings = [se_ring(s * HIP_X, 0, z, rx, f, b, LEG_SEGS, 2.1) for z, rx, f, b, _ in LEG]
    loft(rings, leg_w, [m for *_, m in LEG[:-1]])
    # Side stripe down the outside of the pants
    tube([(s * (HIP_X + rx + 0.0015), 0, z) for z, rx, *_ in LEG if 0.44 < z < 0.97],
         0.008, "trim", leg_w, segs=5)
    # Knee pad under the fabric: a soft bulge over the kneecap, halfway between thigh and shin
    ellipsoid((s * HIP_X, -0.046, KN_Z + 0.006), (0.056, 0.034, 0.066), "pants", {kn: 0.5, hip: 0.5}, segs=12, rings=8)

    # Cleat: a flat sole with a little toe spring, and the upper on top of it
    # Sole stations along the foot (y, half width, center z, half height); toe at -y
    SOLE = [(0.083, 0.018, 0.012, 0.008), (0.078, 0.036, 0.012, 0.011), (0.062, 0.044, 0.012, 0.012), (0.02, 0.046, 0.012, 0.012),
            (-0.03, 0.043, 0.012, 0.012), (-0.08, 0.048, 0.012, 0.012), (-0.13, 0.049, 0.013, 0.012), (-0.165, 0.045, 0.016, 0.011),
            (-0.19, 0.036, 0.021, 0.010), (-0.203, 0.02, 0.025, 0.008)]
    UPPER = [(0.084, 0.022, 0.03, 0.07), (0.078, 0.038, 0.022, 0.098), (0.055, 0.045, 0.022, 0.113), (0.01, 0.046, 0.022, 0.118),
             (-0.035, 0.045, 0.022, 0.104), (-0.075, 0.046, 0.022, 0.086), (-0.115, 0.046, 0.024, 0.068), (-0.155, 0.043, 0.026, 0.055),
             (-0.183, 0.034, 0.028, 0.045), (-0.199, 0.018, 0.031, 0.037)]

    def foot_ring(y, hw, zc, hh, p, n=14):
        # Counter-clockwise around -y (the toe direction): x then z
        return [Vector((s * HIP_X + se(math.cos(a), a, p) * hw, y, zc + se(math.sin(a), a, p) * hh))
                for a in [math.pi / n + 2 * math.pi * i / n for i in range(n)]]

    loft([foot_ring(y, hw, zc, hh, 5.0) for y, hw, zc, hh in SOLE], lambda co, an=an: {an: 1}, "dark", cap_first=True, cap_last=True)
    loft([foot_ring(y, hw, (zb + zt) / 2, (zt - zb) / 2, 2.4) for y, hw, zb, zt in UPPER], lambda co, an=an: {an: 1}, "cleat", cap_first=True, cap_last=True)
    # Spat tape over the ankle
    ellipsoid((s * HIP_X, 0.008, 0.092), (0.049, 0.058, 0.036), "tape", {an: 1}, segs=12, rings=6)

# --- Arms: fitted sleeves over the pads, biceps, elbows with support loops -------------
SLEEVE_END = SH_Z - 0.17
# (z, radius, front/back depth factor, material of the band above)
ARM = [
    (WR_Z - 0.006, 0.034, 1.0, "tape"), (WR_Z + 0.02, 0.037, 1.0, "tape"), (WR_Z + 0.05, 0.040, 1.0, "skin"),
    (WR_Z + 0.10, 0.046, 0.95, "skin"), (EL_Z - 0.10, 0.050, 0.95, "skin"), (EL_Z - 0.06, 0.048, 0.97, "skin"),
    (EL_Z - 0.03, 0.046, 1.0, "skin"), (EL_Z, 0.047, 1.02, "skin"), (EL_Z + 0.03, 0.049, 1.02, "skin"),
    (EL_Z + 0.07, 0.053, 1.05, "skin"), (EL_Z + 0.11, 0.057, 1.08, "skin"), (SLEEVE_END - 0.008, 0.058, 1.08, "trim"),
    (SLEEVE_END - 0.006, 0.066, 1.06, "trim"), (SLEEVE_END + 0.02, 0.068, 1.05, "jersey"), (SH_Z - 0.10, 0.070, 1.05, "jersey"),
    (SH_Z - 0.05, 0.070, 1.04, "jersey"), (SH_Z, 0.064, 1.0, "jersey"), (SH_Z + 0.035, 0.048, 1.0, "jersey"), (SH_Z + 0.055, 0.02, 1.0, "jersey"),
]
ARM_SEGS = 16
for side, s in (("L", 1), ("R", -1)):
    sh, el, wr = f"sh{side}", f"el{side}", f"wr{side}"

    def arm_w(co, sh=sh, el=el, wr=wr):
        z = co.z
        if z < EL_Z - 0.05:
            return blend_weights(wr, el, smooth01(WR_Z - 0.01, WR_Z + 0.045, z))
        return blend_weights(el, sh, smooth01(EL_Z - 0.04, EL_Z + 0.07, z))

    rings = [se_ring(s * SH_X, 0, z, r, r * d, r * d, ARM_SEGS, 2.0) for z, r, d, _ in ARM]
    faces = loft(rings, arm_w, [m for *_, m in ARM[:-1]], cap_last=True)
    SLEEVE_FACES.update(f for f in faces if f.material_index == MI["jersey"])

    # Glove: palm, four fingers, thumb (the palm faces the body)
    PALM = [(WR_Z - 0.004, 0.030, 0.036), (WR_Z - 0.03, 0.024, 0.042), (WR_Z - 0.06, 0.021, 0.046), (WR_Z - 0.088, 0.019, 0.045), (WR_Z - 0.102, 0.014, 0.038)]
    loft([[Vector((s * SH_X + se(math.cos(a), a, 2.6) * rx, -0.006 + se(math.sin(a), a, 2.6) * ry, z)) for a in [math.pi / 12 + 2 * math.pi * i / 12 for i in range(12)]]
          for z, rx, ry in PALM], lambda co, wr=wr: {wr: 1}, "glove", cap_first=False, cap_last=True)
    for fy, ln in ((-0.032, 0.062), (-0.011, 0.07), (0.011, 0.066), (0.031, 0.053)):
        z0 = WR_Z - 0.09
        tube([(s * SH_X, fy, z0), (s * (SH_X - 0.002), fy, z0 - ln * 0.5), (s * (SH_X - 0.012), fy * 0.95, z0 - ln * 0.9), (s * (SH_X - 0.018), fy * 0.9, z0 - ln)],
             [0.0095, 0.0088, 0.0082, 0.006], "glove", {wr: 1}, segs=6)
    tube([(s * (SH_X - 0.008), -0.036, WR_Z - 0.03), (s * (SH_X - 0.014), -0.056, WR_Z - 0.06), (s * (SH_X - 0.02), -0.058, WR_Z - 0.09)],
         [0.012, 0.0105, 0.008], "glove", {wr: 1}, segs=6)

# --- Neck and face -------------------------------------------------------------------
lathe([(0.064, NECK_Z - 0.06), (0.06, NECK_Z + 0.02), (0.057, NECK_Z + 0.08), (0.055, NECK_Z + 0.12)], 14, center=(0, -0.005),
      weight_fn=lambda co: blend_weights("chest", "neck", smooth01(NECK_Z - 0.06, NECK_Z + 0.02, co.z)), mat="skin", cap_bottom=False)
ellipsoid((0, HEAD_Y - 0.035, HEAD_Z + 0.03), (0.082, 0.095, 0.105), "skin", {"head": 1}, segs=14, rings=10)

# --- Helmet: a shell with a clean face opening, rim, ear holes, stripe, bumper, mask ---
HC = Vector((0, HEAD_Y, HEAD_Z + 0.04))  # helmet center
H_RX, H_RY, H_RZ = 0.141, 0.165, 0.153
H_COLS = 48
OPEN = 7  # columns either side of the front that are cut away for the face
BROW = 0.10
N1, N2 = 6, 7  # rows below and above the brow
PHI_TOP = 1.42


def phi_bottom(th):
    return -0.62 - 0.24 * math.sin(th) ** 2


def shell(th, phi, off=0.0):
    """Helmet surface at angle th (0 = front, pi/2 = player's left) and latitude phi."""
    back = max(0.0, -math.cos(th))
    flare = 1 + 0.07 * smooth01(0.3, 0.75, -math.sin(phi)) * back
    cp = math.cos(phi)
    p = Vector((math.sin(th) * cp * H_RX * flare, -math.cos(th) * cp * H_RY * flare, math.sin(phi) * H_RZ))
    n = Vector((p.x / H_RX**2, p.y / H_RY**2, p.z / H_RZ**2)).normalized()
    return HC + p + n * off, n


def col_th(c):
    return 2 * math.pi * c / H_COLS


grid = []  # grid[r][c]
for r in range(N1 + N2 + 1):
    row = []
    for c in range(H_COLS):
        th = col_th(c)
        if r <= N1:
            pb = phi_bottom(th)
            phi = pb + (BROW - pb) * r / N1
        else:
            phi = BROW + (PHI_TOP - BROW) * (r - N1) / N2
        v = bm.verts.new(shell(th, phi)[0])
        weigh(v, {"head": 1})
        row.append(v)
    grid.append(row)


def in_opening(c):
    k = c if c <= H_COLS // 2 else c - H_COLS
    return -OPEN <= k <= OPEN


hfaces = []
for r in range(N1 + N2):
    for c in range(H_COLS):
        c2 = (c + 1) % H_COLS
        if r < N1 and in_opening(c) and in_opening(c2):
            continue
        hfaces.append(bm.faces.new((grid[r][c], grid[r][c2], grid[r + 1][c2], grid[r + 1][c])))
pole = bm.verts.new(HC + Vector((0, 0, H_RZ)))
weigh(pole, {"head": 1})
for c in range(H_COLS):
    hfaces.append(bm.faces.new((grid[-1][c], grid[-1][(c + 1) % H_COLS], pole)))
for f in hfaces:
    f.material_index = MI["helmet"]
    f.smooth = True
loose = [v for row in grid for v in row if not v.link_faces]
bmesh.ops.delete(bm, geom=loose, context="VERTS")

# Rim: a rolled edge along the bottom and around the face opening, one closed loop
c_l, c_r = OPEN, H_COLS - OPEN  # opening edges on the player's left and right
rim = []
for c in range(c_l, c_r + 1):  # bottom edge, around the back
    rim.append(shell(col_th(c), phi_bottom(col_th(c)))[0])
for r in range(1, N1 + 1):  # up the right side of the opening
    th = col_th(c_r)
    pb = phi_bottom(th)
    rim.append(shell(th, pb + (BROW - pb) * r / N1)[0])
for k in range(1, 2 * OPEN):  # across the brow
    rim.append(shell(col_th(c_r + k), BROW)[0])
for r in range(N1, 0, -1):  # down the left side
    th = col_th(c_l)
    pb = phi_bottom(th)
    rim.append(shell(th, pb + (BROW - pb) * r / N1)[0])
tube(rim, 0.0085, "helmet", {"head": 1}, segs=6, closed=True)

# Ear holes: a dark disc in a raised ring on each side
for s in (1, -1):
    th = s * math.pi / 2
    p, n = shell(th, -0.24)
    ellipsoid(tuple(p + n * 0.0015), (0.004, 0.019, 0.019), "dark", {"head": 1}, segs=10, rings=6)
    u = Vector((0, 1, 0))
    w = n.cross(u).normalized()
    ring = [p + n * 0.003 + (u * math.cos(a) + w * math.sin(a)) * 0.024 for a in [i * 2 * math.pi / 14 for i in range(14)]]
    tube(ring, 0.0055, "helmet", {"head": 1}, segs=5, closed=True)

# Center stripe from the brow over the crown to the back, half sunk into the shell
stripe = [shell(0.0, ph, -0.011)[0] for ph in [0.2 + i * (math.pi / 2 - 0.2) / 7 for i in range(7)]]
stripe += [shell(math.pi, ph, -0.011)[0] for ph in [math.pi / 2 - i * (math.pi / 2 + 0.35) / 9 for i in range(10)]]
tube(stripe, 0.0155, "trim", {"head": 1}, segs=8)
# Rear bumper at the base of the shell
bp, bn = shell(math.pi, -0.52, 0.004)
ellipsoid(tuple(bp), (0.036, 0.011, 0.014), "dark", {"head": 1}, segs=10, rings=6)

# Facemask: four bars across, a double center bar and side struts (dark tubes)
fm_y0 = HC.y
BARS = [(HC.z - 0.005, 0.132, 2.25, 0.04), (HC.z - 0.055, 0.124, 2.05, 0.045), (HC.z - 0.10, 0.11, 1.75, 0.05), (HC.z - 0.135, 0.088, 1.35, 0.052)]


def bar_pt(bar, a):
    z, r, span, yoff = bar
    return Vector((math.sin(a) * r, fm_y0 - (math.cos(a) * r + yoff), z))


def bar_at_x(bar, x):
    z, r, span, yoff = bar
    return bar_pt(bar, math.asin(max(-1.0, min(1.0, x / r))))


for bar in BARS:
    tube([bar_pt(bar, -bar[2] / 2 + bar[2] * i / 12) for i in range(13)], 0.0068, "mask", {"head": 1}, segs=6)
for x in (-0.024, 0.024, -0.072, 0.072):
    bars = BARS if abs(x) < 0.05 else BARS[:3]
    tube([bar_at_x(b, x) for b in bars], 0.0062, "mask", {"head": 1}, segs=6)
# Chin strap from each jaw to a white chin cup
cup = Vector((0, HC.y - 0.112, HC.z - 0.148))
for s in (1, -1):
    jaw = shell(s * 1.15, phi_bottom(s * 1.15) + 0.08, 0.004)[0]
    tube([jaw, jaw.lerp(cup, 0.5) + Vector((0, 0, -0.012)), cup + Vector((s * 0.026, 0.006, 0))], 0.0055, "dark", {"head": 1}, segs=5)
ellipsoid(tuple(cup), (0.032, 0.02, 0.022), "tape", {"head": 1}, segs=10, rings=6)

# ---------------------------------------------------------------------------
# Jersey UVs. Torso and pads: cylindrical, u = angle (front at u = 0.25, back at
# u = 0.75, seam on the player's right side), v = 0.25 (waist) to 1 (collar).
# Sleeves: strip v in [0, 0.2], u around the arm with the outside at u = 0.5.
# Both read left to right when seen from outside, so numbers are not mirrored.

TORSO_Z0, TORSO_Z1 = 0.99, 1.61
for f in bm.faces:
    if f.material_index != MI["jersey"]:
        continue
    c = f.calc_center_median()
    sleeve = f in SLEEVE_FACES
    us = []
    for loop in f.loops:
        co = loop.vert.co
        if sleeve:
            s = 1 if c.x > 0 else -1
            a = math.atan2(-co.y, (co.x - s * SH_X) * s)
            u = 0.5 - s * a / (2 * math.pi)
            v = 0.02 + 0.18 * min(1.0, max(0.0, (co.z - SLEEVE_END) / (SH_Z + 0.04 - SLEEVE_END)))
        else:
            a = math.atan2(-co.y, co.x)
            u = 0.5 - a / (2 * math.pi)  # seam where a = +-pi: the right side (-x)
            v = 0.25 + 0.75 * min(1.0, (co.z - TORSO_Z0) / (TORSO_Z1 - TORSO_Z0))
        us.append(u)
        loop[uvl].uv = (u, v)
    # Faces straddling the seam: unwrap the low side past 1
    if max(us) - min(us) > 0.5:
        for loop in f.loops:
            if loop[uvl].uv.x < 0.5:
                loop[uvl].uv.x += 1.0

# ---------------------------------------------------------------------------
# Objects: mesh + armature

me = bpy.data.meshes.new("PlayerMesh")
bm.normal_update()
bm.to_mesh(me)
bm.free()
for m in MAT_ORDER:
    me.materials.append(MATS[m])
body = bpy.data.objects.new("Player", me)
scene.collection.objects.link(body)
for n in JOINTS:
    body.vertex_groups.new(name=n)

arm_data = bpy.data.armatures.new("Rig")
rig = bpy.data.objects.new("Rig", arm_data)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="EDIT")
for name, (h, t, parent) in BONES.items():
    eb = arm_data.edit_bones.new(name)
    eb.head = h
    eb.tail = t
    # Roll so bone X stays on world X: keeps local frames predictable
    eb.align_roll(Vector((0, -1, 0)) if abs(Vector(t).z - Vector(h).z) > 0.05 else Vector((0, 0, 1)))
    if parent:
        eb.parent = arm_data.edit_bones[parent]
bpy.ops.object.mode_set(mode="OBJECT")

body.parent = rig
# The mesh is modeled at its final density (no subdivision), so the weights, UVs and
# support loops are exactly as authored
mod = body.modifiers.new("Armature", "ARMATURE")
mod.object = rig

# Normalize weights so every vertex sums to 1, at most 4 influences each
for v in me.vertices:
    assert 0 < len(v.groups) <= 4, (v.index, len(v.groups))
    total = sum(g.weight for g in v.groups)
    for g in v.groups:
        g.weight /= total

# ---------------------------------------------------------------------------
# Poses: port of lib/three/poses.ts (three.js axes: y up, +z forward)


def v3(x=0.0, y=0.0, z=0.0):
    return [x, y, z]


def flat_feet(p, amount=1.0):
    pel = p.get("pelvis", v3())[0]
    for s in ("L", "R"):
        hip = p.get(f"hip{s}", v3())[0]
        knee = p.get(f"kn{s}", v3())[0]
        cur = p.get(f"an{s}", v3())
        p[f"an{s}"] = [cur[0] - (pel + hip + knee) * amount, cur[1], cur[2]]
    return p


def blend(a, b, t, only=None):
    if t <= 0:
        return dict(a)
    out = dict(a)
    for j in only or JOINTS:
        pa = a.get(j, v3())
        pb = b.get(j, v3())
        out[j] = list(pb) if t >= 1 else [pa[i] + (pb[i] - pa[i]) * t for i in range(3)]
    return out


def overlay(base, over, t=1.0):
    merged = dict(base)
    merged.update(over)
    return blend(base, merged, t, list(over.keys()))


STAND = flat_feet({
    "spine": v3(0.04), "neck": v3(-0.02),
    "shL": v3(0.05, 0, 0.14), "elL": v3(-0.25), "shR": v3(0.05, 0, -0.14), "elR": v3(-0.25),
    "hipL": v3(-0.03, 0, 0.04), "knL": v3(0.06), "hipR": v3(0.02, 0, -0.04), "knR": v3(0.05),
})
HANDS_ON_HIPS = dict(STAND, **{
    "shL": v3(0.25, 0, 0.75), "elL": v3(-1.75, -0.6, 0), "wrL": v3(0, 0, 0.4),
    "shR": v3(0.25, 0, -0.75), "elR": v3(-1.75, 0.6, 0), "wrR": v3(0, 0, -0.4),
})
STANCE_3PT = flat_feet({
    "spine": v3(1.42), "chest": v3(0.06), "neck": v3(-0.95), "head": v3(-0.45),
    # Deeper hips and knees than the procedural rig so the down hand reaches the turf
    "hipL": v3(-1.25, 0, 0.16), "knL": v3(1.7), "hipR": v3(-1.0, 0, -0.16), "knR": v3(1.55),
    "shL": v3(-1.05, 0, 0.15), "elL": v3(-0.75), "shR": v3(-1.45, 0, -0.04), "elR": v3(-0.05),
})
STANCE_CENTER = dict(STANCE_3PT, **{"shL": v3(-1.5, 0, 0.05), "elL": v3(-0.05), "shR": v3(-1.5, 0, -0.05), "elR": v3(-0.05)})


def stance2(lean=0.42):
    return flat_feet({
        "spine": v3(lean), "neck": v3(-lean * 0.8), "head": v3(-0.1),
        "hipL": v3(-0.62, 0, 0.1), "knL": v3(0.95), "hipR": v3(-0.25, 0, -0.08), "knR": v3(0.75),
        "shL": v3(-0.25, 0, 0.18), "elL": v3(-1.0), "shR": v3(0.2, 0, -0.18), "elR": v3(-1.1),
    })


STANCE_GUN = flat_feet({
    "spine": v3(0.32), "neck": v3(-0.28),
    "hipL": v3(-0.45, 0, 0.12), "knL": v3(0.65), "hipR": v3(-0.45, 0, -0.12), "knR": v3(0.65),
    "shL": v3(-0.75, 0, 0.12), "elL": v3(-0.9), "shR": v3(-0.75, 0, -0.12), "elR": v3(-0.9),
})
STANCE_RB = flat_feet({
    "spine": v3(0.62), "neck": v3(-0.55),
    "hipL": v3(-0.75, 0, 0.12), "knL": v3(0.95), "hipR": v3(-0.75, 0, -0.12), "knR": v3(0.95),
    "shL": v3(-0.55, 0, 0.1), "elL": v3(-0.4), "shR": v3(-0.55, 0, -0.1), "elR": v3(-0.4),
})


def run_pose(phase, k, lean=0.0):
    s, c = math.sin(phase), math.cos(phase)
    leg_amp = 0.35 + 0.62 * k
    arm_amp = 0.35 + 0.65 * k
    knee_l = 0.2 + (0.25 + 1.45 * k) * max(0.0, math.cos(phase - 0.6)) ** 1.5
    knee_r = 0.2 + (0.25 + 1.45 * k) * max(0.0, math.cos(phase + math.pi - 0.6)) ** 1.5
    p = {
        "pelvis": v3(0, -s * 0.12 * k),
        "spine": v3(0.14 + 0.36 * k + lean, s * 0.16 * k),
        "neck": v3(-0.08 - 0.22 * k - lean * 0.7),
        "hipL": v3(-s * leg_amp - 0.12 * k, 0, 0.03), "knL": v3(knee_l),
        "hipR": v3(s * leg_amp - 0.12 * k, 0, -0.03), "knR": v3(knee_r),
        "shL": v3(s * arm_amp, 0, 0.12), "elL": v3(-1.25 - 0.3 * k + c * 0.2),
        "shR": v3(-s * arm_amp, 0, -0.12), "elR": v3(-1.25 - 0.3 * k - c * 0.2),
    }
    flat_feet(p, 0.35)
    p["anL"][0] += max(0.0, s) * 0.5 * k
    p["anR"][0] += max(0.0, -s) * 0.5 * k
    return p


def backpedal_pose(phase, k, low=0.5):
    s = math.sin(phase)
    return flat_feet({
        "spine": v3(0.35 + low * 0.3), "neck": v3(-0.3 - low * 0.25),
        "hipL": v3(-0.55 - low * 0.3 + s * 0.3 * k, 0, 0.12), "knL": v3(0.85 + low * 0.4 + max(0.0, -s) * 0.4 * k),
        "hipR": v3(-0.55 - low * 0.3 - s * 0.3 * k, 0, -0.12), "knR": v3(0.85 + low * 0.4 + max(0.0, s) * 0.4 * k),
        "shL": v3(-0.3 + s * 0.25, 0, 0.2), "elL": v3(-1.3), "shR": v3(-0.3 - s * 0.25, 0, -0.2), "elR": v3(-1.3),
    })


def block_pose(phase, push):
    s = math.sin(phase)
    return flat_feet({
        "spine": v3(0.62 + push * 0.15), "neck": v3(-0.5),
        "hipL": v3(-0.9 + s * 0.2, 0, 0.16), "knL": v3(1.05),
        "hipR": v3(-0.6 - s * 0.2, 0, -0.16), "knR": v3(0.95),
        "shL": v3(-1.25, 0, 0.12), "elL": v3(-0.55), "shR": v3(-1.25, 0, -0.12), "elR": v3(-0.55),
    })


CARRY_TUCK = {"shR": v3(-0.15, 0, -0.08), "elR": v3(-1.95, 0.35, 0), "wrR": v3(0.2, 0, 0)}
QB_HOLD = {"shL": v3(-0.85, 0, 0.1), "elL": v3(-1.35), "shR": v3(-0.85, 0, -0.1), "elR": v3(-1.35)}
UPPER = ["spine", "chest", "neck", "head", "shL", "elL", "wrL", "shR", "elR", "wrR"]
def spline_keys(keys, u, joints=None):
    """Pose at u from (u, pose) keys, through every key on a C1 cubic (Catmull-Rom tangents,
    eased at the ends), so the motion flows through the keys instead of stopping at each."""
    if u <= keys[0][0]:
        return dict(keys[0][1])
    if u >= keys[-1][0]:
        return dict(keys[-1][1])
    i = next(k for k in range(1, len(keys)) if u <= keys[k][0])
    t0, t1 = keys[i - 1][0], keys[i][0]
    h = t1 - t0
    x = (u - t0) / h
    h00, h10, h01, h11 = 2 * x**3 - 3 * x**2 + 1, x**3 - 2 * x**2 + x, -2 * x**3 + 3 * x**2, x**3 - x**2
    names = joints or sorted({j for _, p in keys for j in p})
    out = {}
    for j in names:
        val = [kp.get(j, v3()) for _, kp in keys]

        def tangent(k, c):
            if k == 0 or k == len(keys) - 1:
                return 0.0
            return (val[k + 1][c] - val[k - 1][c]) / (keys[k + 1][0] - keys[k - 1][0])

        out[j] = [h00 * val[i - 1][c] + h10 * h * tangent(i - 1, c) + h01 * val[i][c] + h11 * h * tangent(i, c) for c in range(3)]
    return out


# A right-handed drop-back throw, keyed from broadcast footage of NFL quarterbacks: the
# ball comes up to the ear with both hands, the front (left) foot strides at the target,
# the hips open first while the shoulders stay coiled (separation), the elbow leads the
# ball over the top, and the arm follows through to the opposite hip as the back leg
# swings through. The ball leaves the hand at u = 0.8 (THROW_RELEASE in gltfPlayer.ts).
THROW_KEYS = [
    (0.0, {"spine": v3(0.22), "pelvis": v3(), "shL": v3(-0.85, 0, 0.1), "elL": v3(-1.35), "shR": v3(-0.85, 0, -0.1), "elR": v3(-1.35),
           "hipL": v3(-0.3, 0, 0.1), "knL": v3(0.45), "hipR": v3(-0.3, 0, -0.1), "knR": v3(0.45)}),
    (0.24, {"spine": v3(0.12, 0.35), "chest": v3(0, 0.15), "pelvis": v3(0, 0.3), "neck": v3(-0.05, -0.6),
            "shL": v3(-1.15, 0, 0.25), "elL": v3(-1.05), "shR": v3(-0.45, 0, -0.85), "elR": v3(0, 0, -1.9), "wrR": v3(0.15),
            "hipL": v3(-0.42, 0, 0.12), "knL": v3(0.55), "hipR": v3(-0.25, 0, -0.1), "knR": v3(0.5)}),
    (0.46, {"spine": v3(-0.05, 0.5), "chest": v3(0, 0.28), "pelvis": v3(0, 0.55), "neck": v3(-0.05, -1.0),
            "shL": v3(-1.45, 0, 0.3), "elL": v3(-0.45), "shR": v3(0.35, 0, -1.5), "elR": v3(0, 0, -1.75), "wrR": v3(0.3),
            "hipL": v3(-0.42, 0, 0.14), "knL": v3(0.18), "hipR": v3(0.05, 0, -0.1), "knR": v3(0.55)}),
    (0.63, {"spine": v3(0.05, 0.45), "chest": v3(0, 0.2), "pelvis": v3(0, 0.05), "neck": v3(-0.05, -0.5),
            "shL": v3(-0.95, 0, 0.55), "elL": v3(-1.3), "shR": v3(-0.55, 0, -1.45), "elR": v3(0, 0, -1.6), "wrR": v3(0.2),
            "hipL": v3(-0.45, 0, 0.12), "knL": v3(0.15), "hipR": v3(0.25, 0, -0.1), "knR": v3(0.5)}),
    (0.8, {"spine": v3(0.3, -0.25), "chest": v3(0.05, -0.15), "pelvis": v3(0, -0.35), "neck": v3(-0.1, 0.1),
           "shL": v3(-0.4, 0, 0.5), "elL": v3(-1.3), "shR": v3(-2.55, 0, -0.35), "elR": v3(-0.25), "wrR": v3(-0.4),
           "hipL": v3(-0.36, 0, 0.1), "knL": v3(0.18), "hipR": v3(0.35, 0, -0.08), "knR": v3(0.7)}),
    (1.0, {"spine": v3(0.6, -0.45), "chest": v3(0.1, -0.15), "pelvis": v3(0, -0.45), "neck": v3(-0.35, 0.2),
           "shL": v3(0.2, 0, 0.35), "elL": v3(-1.3), "shR": v3(-0.9, 0, 0.55), "elR": v3(-0.7), "wrR": v3(-0.4),
           "hipL": v3(-0.25, 0, 0.1), "knL": v3(0.3), "hipR": v3(-0.3, 0, -0.06), "knR": v3(1.0)}),
]


def throw_pose(u):
    return flat_feet(spline_keys(THROW_KEYS, u), 0.85)


CATCH_REACH = {"shL": v3(-2.25, 0, -0.05), "elL": v3(-0.45), "shR": v3(-2.25, 0, 0.05), "elR": v3(-0.45), "neck": v3(-0.25), "head": v3(-0.2)}
DIVE = flat_feet({
    "spine": v3(0.15), "neck": v3(-0.6), "shL": v3(-2.9, 0, 0.1), "elL": v3(-0.1), "shR": v3(-2.9, 0, -0.1), "elR": v3(-0.1),
    "hipL": v3(0.2), "knL": v3(0.6), "hipR": v3(0.35), "knR": v3(0.3),
})
TACKLE_WRAP = {"shL": v3(-1.5, 0, 0.55), "elL": v3(-0.9), "shR": v3(-1.5, 0, -0.55), "elR": v3(-0.9), "neck": v3(-0.5)}
DOWN = flat_feet({
    "spine": v3(0.05), "neck": v3(-0.5), "shL": v3(-2.6, 0, 0.3), "elL": v3(-0.6), "shR": v3(-0.4, 0, -0.3), "elR": v3(-1.4),
    "hipL": v3(0.1, 0, 0.1), "knL": v3(0.4), "hipR": v3(-0.4, 0, -0.1), "knR": v3(0.9),
}, 0)
CELEBRATE = {"shL": v3(-2.9, 0, 0.35), "elL": v3(-0.25), "shR": v3(-2.9, 0, -0.35), "elR": v3(-0.25), "neck": v3(0.15), "spine": v3(-0.12)}


def support_height(p):
    """Pelvis height that keeps the lower foot on the turf (PlayerModel.applyPose)."""
    pp = p.get("pelvis", v3())[0]

    def reach(hip, knee):
        a1 = hip[0] + pp
        a2 = a1 + knee[0]
        tilt = math.cos(hip[2])
        return THIGH * math.cos(a1) * tilt + SHIN * math.cos(a2) * tilt + ANKLE_H

    return max(reach(p.get("hipL", v3()), p.get("knL", v3())), reach(p.get("hipR", v3()), p.get("knR", v3()))) + 0.04


# ---------------------------------------------------------------------------
# Converting a three.js-frame pose into Blender pose-bone transforms

M = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))  # three (x, y, z) -> blender (x, -z, y)
MT = M.transposed()


def three_euler(r):
    # three.js Euler 'XYZ': R = Rx * Ry * Rz
    return Matrix.Rotation(r[0], 3, "X") @ Matrix.Rotation(r[1], 3, "Y") @ Matrix.Rotation(r[2], 3, "Z")


REST = {b.name: b.matrix_local.to_3x3() for b in arm_data.bones}
for pb in rig.pose.bones:
    pb.rotation_mode = "QUATERNION"


def apply(p, fall=0.0, crouch=0.0, lift=0.0, height=None):
    """Sets the rig to pose p. fall tips the whole body forward about the feet.
    height overrides the pelvis height (gait cycles plant the stance foot themselves)."""
    prev = {}
    for name in JOINTS:
        R3 = three_euler(p.get(name, v3()))
        if name == "pelvis":
            R3 = Matrix.Rotation(fall, 3, "X") @ R3
        Rb = M @ R3 @ MT
        B = REST[name]
        L = B.transposed() @ Rb @ B
        q = L.to_quaternion()
        rig.pose.bones[name].rotation_quaternion = q
        prev[name] = q
    h = (support_height(p) if height is None else height) - crouch + lift
    pos3 = Matrix.Rotation(fall, 3, "X") @ Vector((0, h, 0))
    pos_b = M @ pos3
    delta = pos_b - Vector((0, 0, PELVIS_Z))
    rig.pose.bones["pelvis"].location = REST["pelvis"].transposed() @ delta


LAST_Q = {}


def key(frame):
    for name in JOINTS:
        pb = rig.pose.bones[name]
        q = pb.rotation_quaternion.copy()
        last = LAST_Q.get(name)
        if last is not None and last.dot(q) < 0:
            q.negate()
            pb.rotation_quaternion = q
        LAST_Q[name] = q
        pb.keyframe_insert("rotation_quaternion", frame=frame)
    rig.pose.bones["pelvis"].keyframe_insert("location", frame=frame)


rig.animation_data_create()


def clip(name, frames, sample, step=1):
    """frames: clip length in frames (a loop's last frame equals its first)."""
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    rig.animation_data.action = act
    LAST_Q.clear()
    f = 0
    while f <= frames:
        args = sample(f / frames)
        pose = args[0]
        apply(pose, *args[1:])
        key(f + 1)
        f += step
        if f > frames and f - step < frames:
            f = frames
    for fc in getattr(act, "fcurves", []) or []:
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
    return act


TAU = 2 * math.pi


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


# ---------------------------------------------------------------------------
# Gait cycles, keyed from running biomechanics rather than sine waves.
# u = 0 is left foot contact; the right leg runs half a cycle behind. Angles in
# degrees: hip flexion (+ = thigh forward), knee flexion (+ = bent), extra ankle
# plantarflexion (+ = toes down) on top of a flat foot. The stance foot stays
# planted: the pelvis height comes from the stance leg's reach, and in the flight
# phase it arcs between toe-off and the next contact.


def periodic(keys, u):
    """Periodic Catmull-Rom through (u, value) keys on [0, 1)."""
    u %= 1.0
    n = len(keys)
    pts = sorted(keys)
    for i in range(n):
        u0, v0 = pts[i]
        u1, v1 = pts[(i + 1) % n]
        if u1 <= u0:
            u1 += 1.0
        uu = u if u >= u0 else u + 1.0
        if u0 <= uu <= u1:
            _, vm = pts[(i - 1) % n]
            _, v2 = pts[(i + 2) % n]
            t = (uu - u0) / (u1 - u0)
            t2, t3 = t * t, t * t * t
            return 0.5 * ((2 * v0) + (-vm + v1) * t + (2 * vm - 5 * v0 + 4 * v1 - v2) * t2 + (-vm + 3 * v0 - 3 * v1 + v2) * t3)
    return pts[0][1]


D = math.radians

GAITS = {
    # Sprint: 30% ground contact, long flight, hard arm drive
    "run": dict(
        duty=0.30,
        hip=[(0.0, 42), (0.1, 30), (0.3, -24), (0.42, -12), (0.6, 40), (0.76, 66), (0.9, 50)],
        knee=[(0.0, 20), (0.1, 38), (0.3, 18), (0.45, 92), (0.58, 122), (0.75, 92), (0.9, 36)],
        ankle=[(0.0, 0), (0.12, -8), (0.28, 26), (0.4, 32), (0.6, -6), (0.85, -6)],
        lean=0.24, twist=0.09, arm=0.78, elbow=1.6, elbow_swing=0.28, lift=0.03,
    ),
    # Jog: 40% contact, short flight, relaxed arms
    "jog": dict(
        duty=0.40,
        hip=[(0.0, 26), (0.15, 14), (0.4, -13), (0.5, -8), (0.7, 22), (0.86, 32)],
        knee=[(0.0, 14), (0.12, 30), (0.4, 18), (0.56, 68), (0.7, 84), (0.86, 38)],
        ankle=[(0.0, 0), (0.15, -6), (0.38, 16), (0.5, 20), (0.7, -4), (0.9, -2)],
        lean=0.1, twist=0.06, arm=0.42, elbow=1.5, elbow_swing=0.15, lift=0.012,
    ),
}


def leg_angles(g, u):
    return D(periodic(g["hip"], u)), D(periodic(g["knee"], u)), D(periodic(g["ankle"], u))


def leg_reach(hip, knee):
    # Vertical reach from the hip joint to the sole (three.js convention: hip.x < 0 is forward)
    return THIGH * math.cos(hip) + SHIN * math.cos(hip - knee) + ANKLE_H


def foot_ahead(hip, knee):
    return THIGH * math.sin(hip) + SHIN * math.sin(hip - knee)


def gait_height(g, u):
    """Pelvis height that keeps the stance foot on the turf, arcing through flight."""
    duty = g["duty"]

    def stance_h(side_u):
        hip, knee, _ = leg_angles(g, side_u)
        return leg_reach(hip, knee) + 0.04

    for start in (0.0, 0.5):
        su = (u - start) % 1.0
        if su <= duty:
            return stance_h(su)
    # Flight: from the last toe-off to the next contact
    start = 0.0 if (u % 1.0) < 0.5 else 0.5
    off_u = (start + duty) % 1.0
    k = ((u - off_u) % 1.0) / (0.5 - duty)
    h0 = stance_h(duty)
    h1 = stance_h(0.0)
    return h0 + (h1 - h0) * k + g["lift"] * math.sin(math.pi * k)


def gait_stride(g):
    """Ground covered per full cycle (two steps), in meters."""
    h0, k0, _ = leg_angles(g, 0.0)
    h1, k1, _ = leg_angles(g, g["duty"])
    return (foot_ahead(h0, k0) - foot_ahead(h1, k1)) / g["duty"]


def gait_pose(name, u, carry=False):
    g = GAITS[name]
    p = {}
    for side, off in (("L", 0.0), ("R", 0.5)):
        hip, knee, ankle = leg_angles(g, u - off)
        s = 1 if side == "L" else -1
        p[f"hip{side}"] = v3(-hip, 0, s * 0.03)
        p[f"kn{side}"] = v3(knee)
        # Flat foot relative to the ground, then the extra plantarflexion
        p[f"an{side}"] = v3(-(-hip + knee) + D(0) + ankle)
    c = lambda phase: math.cos(TAU * (u - phase))
    # Left thigh is furthest forward near u = 0.76; the pelvis turns with it, the chest against it
    p["pelvis"] = v3(0, -g["twist"] * c(0.76), 0.035 * c(0.15))
    p["spine"] = v3(g["lean"] + 0.03 * c(0.15), g["twist"] * 1.4 * c(0.76))
    p["chest"] = v3(0, 0.3 * g["twist"] * c(0.76))
    p["neck"] = v3(-g["lean"] * 0.75, -g["twist"] * 1.6 * c(0.76))
    p["head"] = v3(-0.05)
    # Arms opposite the legs: the left arm drives forward with the right thigh (u ~ 0.26)
    for side, ph, s in (("L", 0.26, 1), ("R", 0.76, -1)):
        p[f"sh{side}"] = v3(-g["arm"] * c(ph) - 0.12, 0, s * 0.1)
        p[f"el{side}"] = v3(-g["elbow"] - g["elbow_swing"] * c(ph))
        p[f"wr{side}"] = v3(0.15)
    if carry:
        p.update({"shR": v3(-0.25, 0, -0.1), "elR": v3(-1.95, 0.35, 0), "wrR": v3(0.25, 0, 0)})
        p["shL"] = v3(-g["arm"] * 1.1 * c(0.26) - 0.12, 0, 0.12)
    return p


STRIDES = {n: round(gait_stride(g), 4) for n, g in GAITS.items()}
print("STRIDES", STRIDES)


def gait_clip(name, frames, carry=False, label=None):
    g = GAITS[name]
    return clip(label or name, frames, lambda u: (gait_pose(name, u, carry), 0.0, 0.0, 0.0, gait_height(g, u)), step=1)


# The catch: arms come up from the run carriage to meet the ball in front of the face
# (ball arrives at 0.4 s), then pull it into the right arm. Only the upper body of this
# clip is used; the legs keep running underneath.
CATCH_ARRIVE = 0.4
CATCH_LEN = 0.8


def catch_pose(u):
    t = u * CATCH_LEN
    base = gait_pose("run", 0.0)
    # Eyes to the ball, hands up in a diamond (thumbs together) in front of the face, a
    # little give as it arrives, then the ball comes down and is tucked under the right arm
    rise = {"neck": v3(-0.28, 0), "head": v3(-0.12),
            "shL": v3(-1.05, 0, 0.05), "elL": v3(-1.25, 0.2, 0), "wrL": v3(-0.1, 0, 0.1),
            "shR": v3(-1.05, 0, -0.05), "elR": v3(-1.25, -0.2, 0), "wrR": v3(-0.1, 0, -0.1)}
    reach = {"spine": v3(0.12), "chest": v3(-0.08), "neck": v3(-0.32), "head": v3(-0.18),
             "shL": v3(-1.62, 0, -0.18), "elL": v3(-0.6, 0.3, 0), "wrL": v3(-0.25, 0, 0.2),
             "shR": v3(-1.62, 0, 0.18), "elR": v3(-0.6, -0.3, 0), "wrR": v3(-0.25, 0, -0.2)}
    give = {"spine": v3(0.2), "chest": v3(0.0), "neck": v3(-0.3), "head": v3(-0.08),
            "shL": v3(-1.3, 0, -0.1), "elL": v3(-1.25, 0.35, 0), "wrL": v3(-0.05, 0, 0.2),
            "shR": v3(-1.3, 0, 0.1), "elR": v3(-1.25, -0.35, 0), "wrR": v3(-0.05, 0, -0.2)}
    secure = {"spine": v3(0.28), "chest": v3(0.05), "neck": v3(-0.25), "head": v3(0.05),
              "shL": v3(-0.75, 0, 0.0), "elL": v3(-1.95, 0.4, 0), "wrL": v3(0.1, 0, 0.2),
              "shR": v3(-0.3, 0, -0.1), "elR": v3(-1.95, 0.35, 0), "wrR": v3(0.25, 0, 0)}
    start = {j: base.get(j, v3()) for j in UPPER}
    keys = [(0.0, start), (0.16, overlay(start, rise)), (0.34, overlay(start, reach)), (CATCH_ARRIVE, overlay(start, reach)),
            (0.5, overlay(start, give)), (0.66, overlay(start, secure)), (CATCH_LEN, overlay(start, secure))]
    return overlay(base, spline_keys(keys, t, UPPER))


def breathe(base, u, amp=0.025):
    p = dict(base)
    sp = p.get("spine", v3())
    p["spine"] = [sp[0] + math.sin(u * TAU) * amp, sp[1], sp[2]]
    return p


clip("idle", 60, lambda u: (breathe(STAND, u),), step=6)
clip("hands_on_hips", 60, lambda u: (breathe(HANDS_ON_HIPS, u),), step=6)
clip("stance_3pt", 60, lambda u: (breathe(STANCE_3PT, u, 0.015),), step=6)
clip("stance_center", 60, lambda u: (breathe(STANCE_CENTER, u, 0.015),), step=6)
clip("stance_2pt", 60, lambda u: (breathe(stance2(0.45), u),), step=6)
clip("stance_rb", 60, lambda u: (breathe(STANCE_RB, u),), step=6)
clip("qb_shotgun", 60, lambda u: (breathe(STANCE_GUN, u),), step=6)
# Gait cycles: one full stride (two steps) per clip, keyed every frame. The code plays
# them at ground speed / stride length (strides are exported in the rig's extras).
gait_clip("jog", 30)
gait_clip("run", 30)
gait_clip("run", 30, carry=True, label="run_carry")
clip("backpedal", 16, lambda u: (backpedal_pose(u * TAU, 1.0, 0.5),), step=1)
clip("pass_set", 16, lambda u: (backpedal_pose(u * TAU, 0.8, 0.8),), step=1)
clip("block", 24, lambda u: (block_pose(u * TAU, 1.0),), step=2)
clip("throw", 21, lambda u: (overlay(blend(STANCE_GUN, STAND, 0.5), throw_pose(min(1.0, u * 1.25))),), step=1)
clip("qb_hold", 40, lambda u: (breathe(overlay(blend(STANCE_GUN, STAND, 0.4), QB_HOLD), u),), step=8)
clip("catch", int(CATCH_LEN * FPS), lambda u: (catch_pose(u), 0.0, 0.0, 0.0, gait_height(GAITS["run"], 0.0)), step=1)


clip("dive", 18, lambda u: (blend(overlay(run_pose(0.5, 0.8), CATCH_REACH), DIVE, ease(u * 1.4)), ease(u) * 0.85 * 1.42, 0.0, math.sin(min(1.0, u) * math.pi) * 0.18), step=1)
clip("tackle", 18, lambda u: (blend(overlay(run_pose(0.3, 0.8), TACKLE_WRAP), DOWN, ease(u * 1.1)), ease(u) * 0.95 * 1.42), step=1)
clip("fall", 16, lambda u: (blend(overlay(run_pose(0.0, 0.6), CARRY_TUCK), DOWN, ease(u * 1.3)), ease(u) * 1.42), step=1)
clip("celebrate", 20, lambda u: (overlay(STAND, CELEBRATE), 0.0, -max(0.0, math.sin(u * TAU)) * 0.12), step=2)

# Rest pose for the bind and the export
rig.animation_data.action = None
# Stride lengths and catch timing for the code (exported as glTF extras on the rig node)
rig["strides"] = json.dumps(STRIDES)
rig["catchArrive"] = CATCH_ARRIVE
for pb in rig.pose.bones:
    pb.rotation_quaternion = Quaternion()
    pb.location = Vector()

# ---------------------------------------------------------------------------
# Export

bpy.ops.object.select_all(action="DESELECT")
rig.select_set(True)
body.select_set(True)
bpy.context.view_layer.objects.active = rig
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_materials="EXPORT",
    export_skins=True,
    export_animations=True,
    export_animation_mode="ACTIONS",
    export_force_sampling=True,
    export_optimize_animation_size=True,
    export_morph=False,
    export_extras=True,
)
tris = sum(len(p.vertices) - 2 for p in me.polygons)
print(f"EXPORTED {OUT}: {len(me.vertices)} verts, {tris} tris, {len([a for a in bpy.data.actions])} clips")
if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND, copy=True)
    print(f"SAVED {BLEND}")
