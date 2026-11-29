"""Blender 5.3.0 generator & Cycles OPTIX PBR/AO baker for the 6 Aurora World hero landmarks."""

import json
import math
import os
import sys
import bmesh
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from pbr_bake_utils import (
    bm_add_arch_opening,
    bm_add_balustrade,
    bm_add_box,
    bm_add_cyl,
    bm_add_dome,
    bm_add_fluted_column,
    create_constant_mat,
    create_procedural_hull_mat,
    create_procedural_limestone_mat,
    create_procedural_roof_mat,
    finalize_and_export_glb,
    reset_scene,
)


def _bm_add_gable_roof(bm: bmesh.types.BMesh, w: float, d: float, ridge_h: float, center_base, rot_z: float = 0.0, overhang: float = 0.35):
    """Add a triangular pitched gable roof sitting on Z=center_base[2] (ridge along X)."""
    cx, cy, cz = center_base
    hw = w * 0.5 + overhang
    hd = d * 0.5 + overhang
    rot = Matrix.Translation(Vector((cx, cy, cz))) @ Matrix.Rotation(rot_z, 4, 'Z')
    pts = [
        Vector((-hw, -hd, 0.0)),
        Vector((hw, -hd, 0.0)),
        Vector((hw, hd, 0.0)),
        Vector((-hw, hd, 0.0)),
        Vector((-hw, 0.0, ridge_h)),
        Vector((hw, 0.0, ridge_h)),
    ]
    vs = [bm.verts.new(rot @ p) for p in pts]
    bm.faces.new((vs[0], vs[1], vs[5], vs[4]))
    bm.faces.new((vs[2], vs[3], vs[4], vs[5]))
    bm.faces.new((vs[3], vs[0], vs[4]))
    bm.faces.new((vs[1], vs[2], vs[5]))
    bm.faces.new((vs[3], vs[2], vs[1], vs[0]))


def _bm_add_hipped_roof(bm: bmesh.types.BMesh, w: float, d: float, ridge_h: float, center_base, rot_z: float = 0.0, overhang: float = 0.35):
    """Add a 4-sided hipped slate roof sitting on Z=center_base[2]."""
    cx, cy, cz = center_base
    hw = w * 0.5 + overhang
    hd = d * 0.5 + overhang
    rhw = max(0.25, hw - hd * 0.65)
    rot = Matrix.Translation(Vector((cx, cy, cz))) @ Matrix.Rotation(rot_z, 4, 'Z')
    pts = [
        Vector((-hw, -hd, 0.0)),
        Vector((hw, -hd, 0.0)),
        Vector((hw, hd, 0.0)),
        Vector((-hw, hd, 0.0)),
        Vector((-rhw, 0.0, ridge_h)),
        Vector((rhw, 0.0, ridge_h)),
    ]
    vs = [bm.verts.new(rot @ p) for p in pts]
    bm.faces.new((vs[0], vs[1], vs[5], vs[4]))
    bm.faces.new((vs[2], vs[3], vs[4], vs[5]))
    bm.faces.new((vs[3], vs[0], vs[4]))
    bm.faces.new((vs[1], vs[2], vs[5]))
    bm.faces.new((vs[3], vs[2], vs[1], vs[0]))


def _bm_add_ribbed_pylon(bm: bmesh.types.BMesh, angle: float):
    """Sweep a longitudinally fluted/ribbed curved megastructure pylon for Aurora Citadel."""
    ctrl = [
        Vector((math.cos(angle) * 232.0, math.sin(angle) * 232.0, 0.0)),
        Vector((math.cos(angle) * 144.0, math.sin(angle) * 144.0, 78.0)),
        Vector((math.cos(angle) * 166.0, math.sin(angle) * 166.0, 165.0)),
        Vector((math.cos(angle) * 256.0, math.sin(angle) * 256.0, 214.0)),
    ]

    def eval_catmull(pts, t):
        # Smooth cubic Bezier-like blend across 4 points
        u = 1.0 - t
        return (
            pts[0] * (u ** 3)
            + pts[1] * (3.0 * (u ** 2) * t)
            + pts[2] * (3.0 * u * (t ** 2))
            + pts[3] * (t ** 3)
        )

    steps = 28
    segs = 28  # 14 flutes around circumference
    rings = []
    for si in range(steps + 1):
        t = si / steps
        p = eval_catmull(ctrl, t)
        p_next = eval_catmull(ctrl, min(1.0, t + 0.01))
        p_prev = eval_catmull(ctrl, max(0.0, t - 0.01))
        tangent = (p_next - p_prev).normalized()
        radial = Vector((math.cos(angle), math.sin(angle), 0.0))
        side = tangent.cross(radial).normalized()
        normal_rad = side.cross(tangent).normalized()

        # Flared foot at base & flared capital under saucer
        taper = 1.0 + 0.35 * ((1.0 - t) ** 3) + 0.25 * (t ** 3)
        rx = 22.0 * taper
        ry = 17.0 * taper
        row = []
        for ci in range(segs):
            a = (ci / segs) * math.pi * 2.0
            rib = 1.0 + (0.11 if (ci % 2 == 0) else -0.05)
            offset = side * (math.cos(a) * rx * rib) + normal_rad * (math.sin(a) * ry * rib)
            row.append(bm.verts.new(p + offset))
        rings.append(row)

    for si in range(steps):
        r0 = rings[si]
        r1 = rings[si + 1]
        for ci in range(segs):
            cn = (ci + 1) % segs
            bm.faces.new((r0[ci], r0[cn], r1[cn], r1[ci]))
    # Cap both ends so pylons are closed solids with zero open-tube backface edges
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    # Solid crater-rim pedestal foot at base
    bm_add_cyl(bm, 27.0, 32.0, 16.0, 14, (math.cos(angle) * 232.0, math.sin(angle) * 232.0, 6.0))


def _bm_add_torus(bm: bmesh.types.BMesh, major_r: float, minor_r: float, major_segs: int, minor_segs: int, z_height: float, z_scale: float = 1.0):
    """Build a horizontal torus ring in XY plane centered at (0, 0, z_height)."""
    rings = []
    for i in range(major_segs):
        theta = (i / major_segs) * math.pi * 2.0
        ct, st = math.cos(theta), math.sin(theta)
        row = []
        for j in range(minor_segs):
            phi = (j / minor_segs) * math.pi * 2.0
            r = major_r + math.cos(phi) * minor_r
            z = z_height + math.sin(phi) * minor_r * z_scale
            row.append(bm.verts.new((ct * r, st * r, z)))
        rings.append(row)

    for i in range(major_segs):
        inext = (i + 1) % major_segs
        r0, r1 = rings[i], rings[inext]
        for j in range(minor_segs):
            jnext = (j + 1) % minor_segs
            bm.faces.new((r0[j], r1[j], r1[jnext], r0[jnext]))


# ---------------------------------------------------------------------------
# 1. #1 Valley Palace (palace_classical.glb)
# ---------------------------------------------------------------------------

def build_palace_classical(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=12.0)
    bm_stone = bmesh.new()
    bm_roof = bmesh.new()
    bm_recess = bmesh.new()
    bm_glow = bmesh.new()

    # Stepped grand plaza & forecourt terrace wings (-Y is +Z_gltf front facing Vista #1)
    bm_add_box(bm_stone, 276.0, 56.0, 5.0, (0.0, 0.0, 2.5))
    bm_add_box(bm_stone, 254.0, 44.0, 3.0, (0.0, 0.0, 6.5))
    # Grand central monumental stairs on -Y side
    for s in range(5):
        bm_add_box(bm_stone, 54.0 - s * 3.0, 4.0, 1.3, (0.0, -29.0 + s * 2.1, 0.65 + s * 1.25))

    # Main 2-story arched gallery wings (X in [-112, 112])
    bm_add_box(bm_stone, 196.0, 28.0, 23.0, (0.0, 0.0, 19.5))
    bm_add_box(bm_stone, 204.0, 33.0, 2.2, (0.0, 0.0, 19.8))  # Mid-story cornice belt
    bm_add_box(bm_stone, 206.0, 35.0, 2.6, (0.0, 0.0, 32.2))  # Main entablature cornice
    # Rooftop carved balustrades on gallery wings
    for sx in (-66.0, 66.0):
        bm_add_balustrade(bm_stone, 68.0, 1.4, 2.4, 20, (sx, -15.8, 34.7))
        bm_add_balustrade(bm_stone, 68.0, 1.4, 2.4, 20, (sx, 15.8, 34.7))

    # Arched colonnade bays + fluted Corinthian columns along front (-Y) and rear (+Y)
    for x in range(-96, 97, 12):
        if abs(x) >= 24:
            # Lower & upper arched surrounds
            bm_add_arch_opening(bm_stone, 10.5, 11.0, 2.4, (x + 6.0, -14.6, 8.0))
            bm_add_arch_opening(bm_stone, 9.6, 9.8, 2.0, (x + 6.0, -14.4, 21.0))
            bm_add_box(bm_recess, 6.2, 1.8, 9.2, (x + 6.0, -14.0, 13.0))
            bm_add_box(bm_recess, 6.2, 1.8, 9.2, (x + 6.0, 14.0, 13.0))
            bm_add_box(bm_recess, 5.4, 1.6, 7.6, (x + 6.0, -13.9, 25.2))
            bm_add_box(bm_glow, 4.0, 0.9, 6.8, (x + 6.0, -14.4, 13.0))
            bm_add_box(bm_glow, 3.6, 0.9, 5.6, (x + 6.0, -14.3, 25.0))
        bm_add_fluted_column(bm_stone, 1.65, 1.32, 22.5, (x, -18.5, 8.0), flutes=10)
        bm_add_fluted_column(bm_stone, 1.65, 1.32, 22.5, (x, 18.5, 8.0), flutes=10)

    # Extended low outer wing colonnade terraces (matching sweeping wings in 01.jpg)
    for sx in (-126.0, 126.0):
        bm_add_box(bm_stone, 36.0, 26.0, 15.0, (sx, 0.0, 15.5))
        bm_add_box(bm_stone, 40.0, 30.0, 2.0, (sx, 0.0, 23.8))
        bm_add_balustrade(bm_stone, 36.0, 1.2, 2.0, 12, (sx, -13.5, 25.8))
        for wx_off in (-12.0, 0.0, 12.0):
            bm_add_fluted_column(bm_stone, 1.25, 1.0, 15.0, (sx + wx_off, -14.5, 8.0), flutes=8)
            bm_add_box(bm_recess, 5.2, 1.5, 9.5, (sx + wx_off, -13.0, 14.2))
            bm_add_box(bm_glow, 3.4, 0.8, 6.4, (sx + wx_off, -13.3, 14.2))

    # Central monumental domed pavilion + projecting 6-column portico + pediment
    bm_add_box(bm_stone, 64.0, 38.0, 36.0, (0.0, 0.0, 26.0))
    bm_add_box(bm_stone, 72.0, 44.0, 3.2, (0.0, 0.0, 45.2))
    bm_add_balustrade(bm_stone, 68.0, 1.4, 2.6, 18, (0.0, -20.5, 48.1))
    # Portico projection on -Y front
    bm_add_box(bm_stone, 42.0, 10.0, 2.4, (0.0, -23.0, 35.5))
    for px in (-16.0, -9.6, -3.2, 3.2, 9.6, 16.0):
        bm_add_fluted_column(bm_stone, 1.9, 1.5, 26.5, (px, -25.0, 8.0), flutes=12)
    _bm_add_gable_roof(bm_stone, 44.0, 10.0, 8.5, (0.0, -23.0, 36.8), overhang=0.4)
    # Grand portal recess & amber glow
    bm_add_arch_opening(bm_stone, 19.0, 24.0, 4.0, (0.0, -19.5, 8.0), arch_segs=10)
    bm_add_box(bm_recess, 13.0, 2.6, 20.0, (0.0, -18.5, 18.0))
    bm_add_box(bm_glow, 9.5, 1.2, 15.0, (0.0, -19.2, 17.5))

    # Central clerestory drum + 12 drum pilasters + ribbed baroque dome + cupola + spire
    bm_add_cyl(bm_stone, 22.8, 24.0, 11.0, 20, (0.0, 0.0, 52.0))
    bm_add_cyl(bm_stone, 24.5, 24.5, 2.2, 20, (0.0, 0.0, 58.2))
    for i in range(12):
        a = (i / 12.0) * math.pi * 2.0
        bm_add_fluted_column(bm_stone, 1.05, 0.9, 10.5, (math.cos(a) * 23.6, math.sin(a) * 23.6, 46.8), flutes=8)
        bm_add_box(bm_recess, 3.2, 1.6, 6.2, (math.cos(a + 0.26) * 22.8, math.sin(a + 0.26) * 22.8, 52.0), rot_z=a + 0.26)
        bm_add_box(bm_glow, 2.0, 0.9, 4.6, (math.cos(a + 0.26) * 23.2, math.sin(a + 0.26) * 23.2, 52.0), rot_z=a + 0.26)

    bm_add_dome(bm_roof, 22.2, 32, 12, (0.0, 0.0, 59.0), height_scale=0.92, rib_count=16, rib_depth=1.05)
    # Lantern cupola & finial spire (total Z ~ 84m)
    bm_add_cyl(bm_stone, 4.6, 5.2, 6.5, 10, (0.0, 0.0, 81.0))
    bm_add_dome(bm_roof, 4.8, 16, 6, (0.0, 0.0, 84.2), height_scale=0.85, rib_count=8, rib_depth=0.25)
    bm_add_cyl(bm_stone, 0.35, 1.1, 7.5, 8, (0.0, 0.0, 91.5))

    # 4 symmetric flanking domed pavilions
    for sx in (-105.0, -62.0, 62.0, 105.0):
        bm_add_box(bm_stone, 26.0, 32.0, 31.0, (sx, 0.0, 23.5))
        bm_add_box(bm_stone, 30.0, 36.0, 2.4, (sx, 0.0, 40.0))
        bm_add_balustrade(bm_stone, 28.0, 1.2, 2.0, 8, (sx, -17.0, 42.2))
        bm_add_cyl(bm_stone, 12.8, 13.6, 6.5, 16, (sx, 0.0, 44.2))
        bm_add_dome(bm_roof, 12.6, 24, 10, (sx, 0.0, 47.4), height_scale=0.9, rib_count=12, rib_depth=0.65)
        bm_add_cyl(bm_stone, 2.4, 2.8, 3.6, 8, (sx, 0.0, 59.5))
        bm_add_cyl(bm_stone, 0.3, 0.85, 6.0, 8, (sx, 0.0, 64.0))

    mat_stone = create_procedural_limestone_mat('Stone_Palace', base_rgb=(0.90, 0.84, 0.72), mortar_rgb=(0.52, 0.45, 0.36), block_scale=0.22)
    mat_roof = create_procedural_roof_mat('Roof_Palace', base_rgb=(0.35, 0.39, 0.37), ridge_rgb=(0.52, 0.56, 0.53), rough_base=0.52, metallic=0.18)
    mat_recess = create_constant_mat('Recess_Palace', (0.14, 0.12, 0.10), roughness=0.92, metallic=0.02)
    mat_glow = create_constant_mat('WindowGlow_Palace', (0.24, 0.20, 0.15), roughness=0.35, metallic=0.05, emissive_rgb=(1.0, 0.79, 0.48), emissive_strength=0.0)

    finalize_and_export_glb(
        [
            ('Stone_Palace', bm_stone, mat_stone, 1024),
            ('Roof_Palace', bm_roof, mat_roof, 512),
            ('Recess_Palace', bm_recess, mat_recess, 0),
            ('WindowGlow_Palace', bm_glow, mat_glow, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 2. #2 Cloudgate Temple (cloudgate_temple.glb)
# ---------------------------------------------------------------------------

def build_cloudgate_temple(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=10.0)
    bm_stone = bmesh.new()
    bm_roof = bmesh.new()
    bm_recess = bmesh.new()

    # Concave +Z_gltf (-Y_blender) curved amphitheater temple wall (R ~ 118m)
    for i in range(-8, 9):
        angle = (i / 8.0) * 0.95
        x = math.sin(angle) * 118.0
        # Three.js z = -cos(angle)*48 + 48 => Blender y = cos(angle)*48 - 48
        y = math.cos(angle) * 48.0 - 48.0
        rot_z = -angle

        # Stepped cliff foundation + main tall curved facade bay
        z_step = (abs(i) % 2) * 0.14
        bm_add_box(bm_stone, 13.8, 19.0, 7.0, (x, y, 3.5), rot_z=rot_z)
        bm_add_box(bm_stone, 13.2, 15.2, 54.0, (x, y, 34.0), rot_z=rot_z)
        # Horizontal entablature cornice bands at mid & top (non-overlapping widths)
        bm_add_box(bm_stone, 14.0, 17.6, 2.5, (x, y, 34.0 + z_step), rot_z=rot_z)
        bm_add_box(bm_stone, 14.2, 18.4, 3.2, (x, y, 61.5 + z_step), rot_z=rot_z)
        bm_add_balustrade(bm_stone, 13.0, 1.2, 2.2, 5, (x - math.sin(rot_z) * 7.8, y + math.cos(rot_z) * 7.8, 64.2 + z_step), rot_z=rot_z)

        # Tall vertical fluted pilasters facing concave plaza (-Y side)
        nx = math.sin(rot_z)
        ny = -math.cos(rot_z)
        bm_add_fluted_column(bm_stone, 2.2, 1.8, 54.0, (x + nx * 9.5, y + ny * 9.5, 7.0), flutes=10)
        # Deep shadowed vertical slit window recesses between pilasters
        if abs(i) >= 2:
            bm_add_box(bm_recess, 6.2, 2.4, 38.0, (x + nx * 7.8, y + ny * 7.8, 35.0), rot_z=rot_z)

    # Projecting central 6-column classical portico + grand stepped base
    bm_add_box(bm_stone, 40.0, 32.0, 72.0, (0.0, -4.0, 36.0))
    for s in range(6):
        bm_add_box(bm_stone, 44.0 - s * 1.5, 3.0, 1.4, (0.0, -24.0 + s * 1.8, 0.7 + s * 1.3))
    for px in (-15.0, -9.0, -3.0, 3.0, 9.0, 15.0):
        bm_add_fluted_column(bm_stone, 2.1, 1.65, 42.0, (px, -21.0, 8.0), flutes=12)
    bm_add_box(bm_stone, 38.0, 10.0, 3.2, (0.0, -18.5, 51.6))
    _bm_add_gable_roof(bm_stone, 39.0, 10.5, 8.5, (0.0, -18.5, 53.2), overhang=0.4)
    bm_add_box(bm_recess, 16.0, 3.2, 34.0, (0.0, -19.0, 26.0))

    # Tiered octagonal drum + buttress pilasters + slender needle-like gothic-classical spire (Z=168m)
    bm_add_cyl(bm_stone, 13.5, 15.0, 16.0, 8, (0.0, -4.0, 80.0))
    bm_add_cyl(bm_stone, 14.8, 14.8, 2.2, 8, (0.0, -4.0, 88.8))
    bm_add_cyl(bm_stone, 9.5, 11.5, 22.0, 8, (0.0, -4.0, 100.0))
    for k in range(8):
        a = (k / 8.0) * math.pi * 2.0 + math.pi / 8.0
        bm_add_box(bm_stone, 2.2, 3.2, 18.0, (math.cos(a) * 11.2, -4.0 + math.sin(a) * 11.2, 99.0), rot_z=a)
        bm_add_box(bm_recess, 2.8, 1.8, 10.0, (math.cos(a + 0.39) * 10.2, -4.0 + math.sin(a + 0.39) * 10.2, 100.0), rot_z=a + 0.39)
    bm_add_cyl(bm_roof, 0.5, 9.6, 57.0, 12, (0.0, -4.0, 139.5))

    mat_stone = create_procedural_limestone_mat('Stone_Cloudgate', base_rgb=(0.84, 0.78, 0.66), mortar_rgb=(0.48, 0.42, 0.34), block_scale=0.25)
    mat_roof = create_procedural_roof_mat('Roof_Cloudgate', base_rgb=(0.56, 0.54, 0.48), ridge_rgb=(0.72, 0.70, 0.64), rough_base=0.58, metallic=0.12)
    mat_recess = create_constant_mat('Recess_Cloudgate', (0.14, 0.12, 0.09), roughness=0.93, metallic=0.02)

    finalize_and_export_glb(
        [
            ('Stone_Cloudgate', bm_stone, mat_stone, 1024),
            ('Roof_Cloudgate', bm_roof, mat_roof, 512),
            ('Recess_Cloudgate', bm_recess, mat_recess, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 3. #4 Titan Village (village_cluster.glb)
# ---------------------------------------------------------------------------

def build_village_cluster(cottages_json_path: str, out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=6.0)
    with open(cottages_json_path, 'r', encoding='utf-8') as f:
        cottages = json.load(f)

    bm_wall = bmesh.new()
    bm_roof = bmesh.new()
    bm_glow = bmesh.new()

    for i, c in enumerate(cottages):
        lx = float(c['lx'])
        ly = float(c['ly'])  # terrain-relative elevation (Three.js Y)
        lz = float(c['lz'])
        bx = lx
        by = -lz  # Blender Y = -Three.js Z
        bz = ly   # Blender Z = Three.js Y

        w = float(c['w'])
        h = float(c['h'])
        d = float(c['d'])
        rot = float(c['rot'])
        archetype = i % 4

        # Deep stone foundation plinth extending 2.4m downward so zero cottages float on slope
        plinth_h = 2.4
        bm_add_box(bm_wall, w + 0.8, d + 0.8, plinth_h, (bx, by, bz - plinth_h * 0.5 + 0.35), rot_z=rot)
        # Main whitewashed cottage body
        bm_add_box(bm_wall, w, d, h, (bx, by, bz + h * 0.5), rot_z=rot)

        # Warm twilight window panes on front & back walls
        win_z = bz + h * 0.52
        for sx in (-w * 0.24, w * 0.24):
            wx_off = sx * math.cos(rot) - (-d * 0.5 - 0.05) * math.sin(rot)
            wy_off = sx * math.sin(rot) + (-d * 0.5 - 0.05) * math.cos(rot)
            bm_add_box(bm_glow, 1.05, 0.22, 1.35, (bx + wx_off, by + wy_off, win_z), rot_z=rot)

        if archetype == 0:
            # Pitched gable + stone chimney
            _bm_add_gable_roof(bm_roof, w, d, 2.7, (bx, by, bz + h), rot_z=rot)
            bm_add_box(bm_wall, 1.1, 1.1, 2.8, (bx + math.cos(rot) * (w * 0.28), by + math.sin(rot) * (w * 0.28), bz + h + 1.6), rot_z=rot)
        elif archetype == 1:
            # L-wing farmhouse
            wing_w = w * 0.55
            wing_d = d * 0.65
            off_x = math.cos(rot) * (w * 0.42) - math.sin(rot) * (d * 0.35)
            off_y = math.sin(rot) * (w * 0.42) + math.cos(rot) * (d * 0.35)
            bm_add_box(bm_wall, wing_w, wing_d, h * 0.85, (bx + off_x, by + off_y, bz + h * 0.425), rot_z=rot)
            _bm_add_gable_roof(bm_roof, w, d, 2.6, (bx, by, bz + h), rot_z=rot)
            _bm_add_gable_roof(bm_roof, wing_w, wing_d, 2.0, (bx + off_x, by + off_y, bz + h * 0.85), rot_z=rot + math.pi * 0.5)
        elif archetype == 2:
            # Hipped-roof manor cottage + dormer
            _bm_add_hipped_roof(bm_roof, w, d, 2.9, (bx, by, bz + h), rot_z=rot)
            bm_add_box(bm_wall, w * 0.32, d * 0.38, 1.7, (bx, by, bz + h + 0.85), rot_z=rot)
            _bm_add_gable_roof(bm_roof, w * 0.34, d * 0.42, 1.1, (bx, by, bz + h + 1.7), rot_z=rot, overhang=0.15)
        else:
            # Tall 2-story gable cottage + side shed
            bm_add_box(bm_wall, w * 0.85, d * 0.85, h * 0.45, (bx, by, bz + h + h * 0.225), rot_z=rot)
            _bm_add_gable_roof(bm_roof, w * 0.85, d * 0.85, 2.5, (bx, by, bz + h * 1.45), rot_z=rot)
            _bm_add_hipped_roof(bm_roof, w, d, 1.6, (bx, by, bz + h), rot_z=rot)

    mat_wall = create_procedural_limestone_mat('Stone_Village', base_rgb=(0.88, 0.85, 0.78), mortar_rgb=(0.56, 0.53, 0.47), block_scale=0.65, rough_base=0.80)
    mat_roof = create_procedural_roof_mat('Roof_Village', base_rgb=(0.18, 0.22, 0.27), ridge_rgb=(0.28, 0.33, 0.38), rough_base=0.62, metallic=0.06, tile_scale=1.2)
    mat_glow = create_constant_mat('WindowGlow_Village', (0.22, 0.18, 0.14), roughness=0.35, metallic=0.05, emissive_rgb=(1.0, 0.79, 0.48), emissive_strength=0.0)

    finalize_and_export_glb(
        [
            ('Stone_Village', bm_wall, mat_wall, 1024),
            ('Roof_Village', bm_roof, mat_roof, 512),
            ('WindowGlow_Village', bm_glow, mat_glow, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 4. #8 Aurora Citadel (citadel_ring.glb)
# ---------------------------------------------------------------------------

def build_citadel_ring(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=16.0)
    bm_hull = bmesh.new()
    bm_dark = bmesh.new()
    bm_glow = bmesh.new()

    # 4 monumental curved longitudinally ribbed sweeping pylons (clear center r < 144m)
    for i in range(4):
        a = (i / 4.0) * math.pi * 2.0 + math.pi * 0.25
        _bm_add_ribbed_pylon(bm_hull, a)

    # 4 concentric multi-tier saucer rings (r = 168..298) with terraced landing decks
    ring_tiers = [
        (296.0, 17.0, 236.0, 0.58),
        (256.0, 15.0, 214.0, 0.55),
        (214.0, 13.0, 252.0, 0.55),
        (168.0, 11.5, 266.0, 0.55),
    ]
    for major_r, minor_r, z_h, z_sc in ring_tiers:
        _bm_add_torus(bm_hull, major_r, minor_r, 64, 14, z_h, z_scale=z_sc)

    # Open structural space-frame lattice truss bays between upper/outer ring tiers (matches 08.jpg)
    truss_count = 36
    for i in range(truss_count):
        a0 = (i / truss_count) * math.pi * 2.0
        a1 = ((i + 0.5) / truss_count) * math.pi * 2.0
        # Outer diagonal lattice strut pairs bridging lower/outer and upper/inner decks
        p_bot = Vector((math.cos(a0) * 288.0, math.sin(a0) * 288.0, 224.0))
        p_top = Vector((math.cos(a1) * 264.0, math.sin(a1) * 264.0, 254.0))
        mid = (p_bot + p_top) * 0.5
        span = p_top - p_bot
        q = span.normalized().to_track_quat('Z', 'Y').to_euler()
        bm_add_box(bm_hull, 4.2, 5.2, span.length, mid, rot_x=q.x, rot_y=q.y, rot_z=q.z)

        # Vertical outer mullion columns around upper gallery deck
        bm_add_box(bm_hull, 3.6, 5.5, 26.0, (math.cos(a0) * 290.0, math.sin(a0) * 290.0, 240.0), rot_z=a0)

    # 16 radial hangar bay ribs + terraced landing decks connecting outer & inner rings
    for i in range(16):
        a = (i / 16.0) * math.pi * 2.0
        bm_add_box(bm_hull, 11.0, 128.0, 14.0, (math.sin(a) * 226.0, math.cos(a) * 226.0, 232.0), rot_z=-a)
        # Terraced outer landing pad spurs
        bm_add_box(bm_hull, 18.0, 26.0, 5.0, (math.sin(a) * 298.0, math.cos(a) * 298.0, 234.0), rot_z=-a)

    # Recessed dark observation galleries & cyan-white emissive strips
    for z_h, rad in ((224.0, 276.0), (242.0, 286.0), (258.0, 230.0)):
        bm_add_cyl(bm_dark, rad, rad - 5.0, 9.5, 56, (0.0, 0.0, z_h), cap_ends=False)
        _bm_add_torus(bm_glow, rad + 1.8, 2.0, 64, 8, z_h, z_scale=0.8)

    mat_hull = create_procedural_hull_mat('Hull_Citadel', base_rgb=(0.93, 0.95, 0.97), panel_rgb=(0.74, 0.78, 0.84), rough_base=0.36, metallic=0.22, panel_scale=0.06)
    mat_dark = create_procedural_hull_mat('DarkAlloy_Citadel', base_rgb=(0.14, 0.19, 0.25), panel_rgb=(0.09, 0.12, 0.16), rough_base=0.42, metallic=0.58, panel_scale=0.14)
    mat_glow = create_constant_mat('Emissive_CitadelRing', (0.85, 0.97, 1.0), roughness=0.2, metallic=0.1, emissive_rgb=(0.34, 0.94, 0.85), emissive_strength=1.0)

    finalize_and_export_glb(
        [
            ('Hull_Citadel', bm_hull, mat_hull, 1024),
            ('DarkAlloy_Citadel', bm_dark, mat_dark, 512),
            ('Emissive_CitadelRing', bm_glow, mat_glow, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 5. #9 Terraced Bay Cities (bay_terrace_city.glb)
# ---------------------------------------------------------------------------

def build_bay_terrace_city(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=10.0)
    bm_stone = bmesh.new()
    bm_roof = bmesh.new()
    bm_recess = bmesh.new()
    bm_glow = bmesh.new()

    # UPPER OVERHANGING CLIFF TERRACE CITY (Z = 186..218)
    # Leave waterfall notch x in [-22, 22] completely unobstructed for cloud_sea_cliff_1!
    upper_x_slots = [-142, -114, -86, -58, -32, 32, 58, 86, 114, 142]
    for idx, lx in enumerate(upper_x_slots):
        by = -math.sin(idx * 0.6) * 14.0
        bh = 16.0 + (idx % 3) * 5.0
        # Cliff-edge stepped retaining plinth
        bm_add_box(bm_stone, 25.0, 22.0, 6.0, (lx, by, 188.0))
        # Arched classical hall block + cornice
        bm_add_box(bm_stone, 22.0, 17.0, bh, (lx, by, 191.0 + bh * 0.5))
        bm_add_box(bm_stone, 24.5, 19.5, 2.0, (lx, by, 191.0 + bh + 1.0))
        # Front colonnade pillars & recessed gallery bays (-Y faces bay Vista #9)
        for px in (-7.5, 0.0, 7.5):
            bm_add_fluted_column(bm_stone, 0.9, 0.72, bh - 2.0, (lx + px, by - 9.8, 191.0), flutes=8)
        bm_add_box(bm_recess, 16.0, 1.5, bh * 0.62, (lx, by - 8.2, 191.0 + bh * 0.45))
        bm_add_box(bm_glow, 11.0, 0.8, bh * 0.40, (lx, by - 8.6, 191.0 + bh * 0.42))
        if idx % 2 == 0:
            drum_z = 192.0 + bh + 2.5
            bm_add_cyl(bm_stone, 7.5, 8.2, 4.0, 14, (lx, by, drum_z))
            bm_add_dome(bm_roof, 7.4, 20, 8, (lx, by, drum_z + 2.0), height_scale=0.9, rib_count=10, rib_depth=0.4)

    # LOWER COASTAL DOMED CITADEL at Three.js (130, -4..32, 90) => Blender (130, -90, -4..32)
    cx, cy = 130.0, -90.0
    # Stepped seaside quay & seawall plinth plunging below Y=0 bay waterline (top stays at +7.5m)
    bm_add_box(bm_stone, 92.0, 38.0, 11.5, (cx, cy, 1.75))
    bm_add_box(bm_stone, 82.0, 30.0, 4.0, (cx, cy, 9.0))
    # Classical palace wings + central block
    bm_add_box(bm_stone, 76.0, 24.0, 15.0, (cx, cy, 18.5))
    bm_add_box(bm_stone, 80.0, 27.0, 2.2, (cx, cy, 27.0))
    bm_add_box(bm_stone, 30.0, 28.0, 22.0, (cx, cy, 22.0))
    bm_add_balustrade(bm_stone, 74.0, 1.1, 2.0, 20, (cx, cy - 13.0, 29.0))

    for px in range(-32, 33, 8):
        bm_add_fluted_column(bm_stone, 1.0, 0.8, 15.0, (cx + px, cy - 13.5, 11.0), flutes=8)
    bm_add_box(bm_recess, 54.0, 1.8, 10.0, (cx, cy - 11.8, 18.0))
    bm_add_box(bm_glow, 40.0, 0.9, 6.8, (cx, cy - 12.2, 17.5))

    # Prominent twin coastal baroque domes + central dome
    for dx, dr, dz in ((-22.0, 10.5, 28.0), (0.0, 13.0, 33.0), (22.0, 9.5, 28.0)):
        bm_add_cyl(bm_stone, dr, dr + 0.8, 4.5, 16, (cx + dx, cy, dz))
        bm_add_dome(bm_roof, dr, 24, 9, (cx + dx, cy, dz + 2.2), height_scale=0.92, rib_count=12, rib_depth=0.55)
        bm_add_cyl(bm_stone, 0.35, 0.9, 4.5, 8, (cx + dx, cy, dz + 2.2 + dr * 0.92 + 2.0))

    mat_stone = create_procedural_limestone_mat('Stone_BayCity', base_rgb=(0.87, 0.82, 0.72), mortar_rgb=(0.50, 0.45, 0.37), block_scale=0.26)
    mat_roof = create_procedural_roof_mat('Roof_BayCity', base_rgb=(0.48, 0.45, 0.39), ridge_rgb=(0.64, 0.60, 0.52), rough_base=0.54, metallic=0.14)
    mat_recess = create_constant_mat('Recess_BayCity', (0.14, 0.12, 0.10), roughness=0.92, metallic=0.02)
    mat_glow = create_constant_mat('WindowGlow_BayCity', (0.24, 0.19, 0.14), roughness=0.35, metallic=0.05, emissive_rgb=(1.0, 0.79, 0.48), emissive_strength=0.0)

    finalize_and_export_glb(
        [
            ('Stone_BayCity', bm_stone, mat_stone, 1024),
            ('Roof_BayCity', bm_roof, mat_roof, 512),
            ('Recess_BayCity', bm_recess, mat_recess, 0),
            ('WindowGlow_BayCity', bm_glow, mat_glow, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 6. #10 Valley Castle (valley_castle.glb)
# ---------------------------------------------------------------------------

def build_valley_castle(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=8.0)
    bm_stone = bmesh.new()
    bm_roof = bmesh.new()
    bm_recess = bmesh.new()

    # Stepped curtain-wall terrace skirt (z = -1.5..6.5) + outer battlements
    bm_add_box(bm_stone, 44.0, 36.0, 8.0, (0.0, 0.0, 2.5))
    bm_add_balustrade(bm_stone, 42.0, 1.3, 2.2, 14, (0.0, -17.2, 7.6))
    bm_add_balustrade(bm_stone, 42.0, 1.3, 2.2, 14, (0.0, 17.2, 7.6))

    # Winged stone chateau keep + pitched gable roofs + stone stringcourse belt
    bm_add_box(bm_stone, 36.0, 24.0, 19.0, (0.0, 0.0, 15.5))
    bm_add_box(bm_stone, 37.2, 25.2, 1.2, (0.0, 0.0, 19.0))
    _bm_add_gable_roof(bm_roof, 36.0, 24.0, 9.5, (0.0, 0.0, 25.0))
    bm_add_box(bm_stone, 18.0, 30.0, 23.0, (0.0, -1.0, 17.5))
    bm_add_box(bm_stone, 19.2, 31.2, 1.2, (0.0, -1.0, 21.0))
    _bm_add_gable_roof(bm_roof, 18.0, 30.0, 8.5, (0.0, -1.0, 29.0), rot_z=math.pi * 0.5)

    # Arched gatehouse facing +Z_gltf (-Y_blender) & lancet windows (seated flush/0.15m proud in walls)
    bm_add_arch_opening(bm_stone, 9.5, 11.5, 3.2, (0.0, -17.5, 6.0), arch_segs=8)
    bm_add_box(bm_recess, 6.2, 2.0, 9.0, (0.0, -16.8, 10.5))
    for wx in (-5.0, 0.0, 5.0):
        bm_add_box(bm_recess, 2.0, 1.4, 7.2, (wx, -15.45, 23.0))
        bm_add_box(bm_recess, 2.0, 1.4, 7.2, (wx, 13.45, 23.0))
    for wx in (-11.0, -5.5, 5.5, 11.0):
        bm_add_box(bm_recess, 2.2, 1.4, 6.5, (wx, -11.45, 18.5))
        bm_add_box(bm_recess, 2.2, 1.4, 6.5, (wx, 11.45, 18.5))

    # 5 slender cylindrical corbelled turrets + steep conical slate-blue spires
    turrets = [
        (0.0, 2.0, 7.6, 42.0, 20.0),    # Grand central donjon keep
        (-16.5, -11.5, 5.2, 34.0, 16.0),
        (16.5, -11.5, 5.2, 32.0, 15.0),
        (-16.5, 11.5, 5.0, 31.0, 14.5),
        (16.5, 11.5, 5.0, 35.0, 16.5),
    ]
    for tx, ty, tr, th, spire_h in turrets:
        bm_add_cyl(bm_stone, tr * 0.94, tr * 1.06, th, 14, (tx, ty, th * 0.5 + 4.0))
        # Corbelled stone upper ring
        bm_add_cyl(bm_stone, tr * 1.16, tr * 0.98, 2.4, 14, (tx, ty, th + 3.2))
        # Steep conical slate roof + finial
        bm_add_cyl(bm_roof, 0.35, tr * 1.18, spire_h, 14, (tx, ty, th + 4.4 + spire_h * 0.5))
        bm_add_cyl(bm_stone, 0.15, 0.45, 3.5, 8, (tx, ty, th + 4.4 + spire_h + 1.5))

    mat_stone = create_procedural_limestone_mat('Stone_Castle', base_rgb=(0.90, 0.87, 0.80), mortar_rgb=(0.56, 0.53, 0.47), block_scale=0.35, rough_base=0.72)
    mat_roof = create_procedural_roof_mat('Roof_Castle', base_rgb=(0.24, 0.30, 0.37), ridge_rgb=(0.35, 0.41, 0.48), rough_base=0.52, metallic=0.10, tile_scale=0.9)
    mat_recess = create_constant_mat('Recess_Castle', (0.14, 0.16, 0.19), roughness=0.90, metallic=0.04)

    finalize_and_export_glb(
        [
            ('Stone_Castle', bm_stone, mat_stone, 512),
            ('Roof_Castle', bm_roof, mat_roof, 512),
            ('Recess_Castle', bm_recess, mat_recess, 0),
        ],
        out_glb,
        preview_png,
    )


def main():
    args = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else []
    cfg_path = args[0]
    with open(cfg_path, 'r', encoding='utf-8') as f:
        cfg = json.load(f)

    out_dir = cfg['modelsDir']
    preview_dir = cfg.get('previewDir')
    cottages_json = cfg['cottagesJson']

    targets = [
        ('palace_classical', lambda p, pv: build_palace_classical(p, pv)),
        ('cloudgate_temple', lambda p, pv: build_cloudgate_temple(p, pv)),
        ('village_cluster', lambda p, pv: build_village_cluster(cottages_json, p, pv)),
        ('citadel_ring', lambda p, pv: build_citadel_ring(p, pv)),
        ('bay_terrace_city', lambda p, pv: build_bay_terrace_city(p, pv)),
        ('valley_castle', lambda p, pv: build_valley_castle(p, pv)),
    ]

    only = set(cfg.get('only') or [])
    for name, fn in targets:
        if only and name not in only:
            continue
        out_glb = os.path.join(out_dir, f'{name}.glb')
        preview_png = os.path.join(preview_dir, f'{name}.png') if preview_dir else None
        print(f'[Blender] Building & baking {name} -> {out_glb}', flush=True)
        fn(out_glb, preview_png)
        print(f'[Blender] Completed {name}', flush=True)


if __name__ == '__main__':
    main()
