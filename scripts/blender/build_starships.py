"""Blender 5.3.0 generator & Cycles OPTIX PBR/AO baker for the 3 Aurora starship classes.
Coordinate contract:
  Model nose along Blender -Y, dorsal along +Z, wingspan along +/-X.
  glTF export (export_yup=True) transforms (x, y, z) -> (x, z, -y), yielding +Z forward, +Y up!
"""

import json
import math
import os
import sys
import bmesh
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from pbr_bake_utils import (
    bm_add_box,
    bm_add_cyl,
    create_constant_mat,
    create_procedural_hull_mat,
    finalize_and_export_glb,
    reset_scene,
)


def _bm_add_tapered_prism(bm: bmesh.types.BMesh, y0: float, y1: float, rx0: float, rz0: float, rx1: float, rz1: float, z_center: float = 0.0, segs: int = 8, x_center: float = 0.0):
    """Add an octagonal/faceted aerospace hull segment from y0 to y1 along Blender Y."""
    r0 = []
    r1 = []
    for i in range(segs):
        a = (i / segs) * math.pi * 2.0 + math.pi / segs
        ca, sa = math.cos(a), math.sin(a)
        r0.append(bm.verts.new((x_center + ca * rx0, y0, z_center + sa * rz0)))
        r1.append(bm.verts.new((x_center + ca * rx1, y1, z_center + sa * rz1)))
    for i in range(segs):
        inext = (i + 1) % segs
        bm.faces.new((r0[i], r1[i], r1[inext], r0[inext]))
    bm.faces.new(list(reversed(r0)))
    bm.faces.new(r1)


def _bm_add_swept_wing(bm: bmesh.types.BMesh, root_x: float, tip_x: float, root_y0: float, root_y1: float, tip_y0: float, tip_y1: float, z_root: float, z_tip: float, thick_root: float, thick_tip: float):
    """Add symmetric left & right swept aerospace wings (mirroring across X=0)."""
    for sx in (-1.0, 1.0):
        rx = sx * root_x
        tx = sx * tip_x
        pts = [
            Vector((rx, root_y0, z_root - thick_root * 0.5)),
            Vector((tx, tip_y0, z_tip - thick_tip * 0.5)),
            Vector((tx, tip_y1, z_tip - thick_tip * 0.5)),
            Vector((rx, root_y1, z_root - thick_root * 0.5)),
            Vector((rx, root_y0, z_root + thick_root * 0.5)),
            Vector((tx, tip_y0, z_tip + thick_tip * 0.5)),
            Vector((tx, tip_y1, z_tip + thick_tip * 0.5)),
            Vector((rx, root_y1, z_root + thick_root * 0.5)),
        ]
        vs = [bm.verts.new(p) for p in pts]
        if sx > 0:
            bm.faces.new((vs[0], vs[1], vs[2], vs[3]))
            bm.faces.new((vs[7], vs[6], vs[5], vs[4]))
            bm.faces.new((vs[0], vs[4], vs[5], vs[1]))
            bm.faces.new((vs[1], vs[5], vs[6], vs[2]))
            bm.faces.new((vs[2], vs[6], vs[7], vs[3]))
            bm.faces.new((vs[3], vs[7], vs[4], vs[0]))
        else:
            bm.faces.new((vs[3], vs[2], vs[1], vs[0]))
            bm.faces.new((vs[4], vs[5], vs[6], vs[7]))
            bm.faces.new((vs[1], vs[5], vs[4], vs[0]))
            bm.faces.new((vs[2], vs[6], vs[5], vs[1]))
            bm.faces.new((vs[3], vs[7], vs[6], vs[2]))
            bm.faces.new((vs[0], vs[4], vs[7], vs[3]))


def _bm_add_vertical_ring(bm: bmesh.types.BMesh, major_r: float, minor_r: float, major_segs: int, minor_segs: int, y_pos: float):
    """Add a vertical halo ring in Blender XZ plane centered at (0, y_pos, 0)."""
    rings = []
    for i in range(major_segs):
        theta = (i / major_segs) * math.pi * 2.0
        ct, st = math.cos(theta), math.sin(theta)
        row = []
        for j in range(minor_segs):
            phi = (j / minor_segs) * math.pi * 2.0
            r = major_r + math.cos(phi) * minor_r
            y = y_pos + math.sin(phi) * minor_r
            row.append(bm.verts.new((ct * r, y, st * r)))
        rings.append(row)
    for i in range(major_segs):
        inext = (i + 1) % major_segs
        r0, r1 = rings[i], rings[inext]
        for j in range(minor_segs):
            jnext = (j + 1) % minor_segs
            bm.faces.new((r0[j], r0[jnext], r1[jnext], r1[j]))


# ---------------------------------------------------------------------------
# 1. Scout (20m sleek delta atmospheric dart, nose at -Y, tail at +Y)
# ---------------------------------------------------------------------------

def build_starship_scout(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=4.0)
    bm_hull = bmesh.new()
    bm_dark = bmesh.new()
    bm_thruster = bmesh.new()

    # Tapered needle nose (-Y = -10) -> mid fuselage -> stern (+Y = +8.5)
    _bm_add_tapered_prism(bm_hull, -10.0, -2.0, 0.25, 0.18, 2.4, 1.05, z_center=0.0, segs=8)
    _bm_add_tapered_prism(bm_hull, -2.0, 8.2, 2.4, 1.05, 2.8, 1.15, z_center=0.0, segs=8)
    # Dorsal spine & intake shoulders
    bm_add_box(bm_hull, 1.4, 9.0, 0.7, (0.0, 3.0, 1.15))
    for sx in (-2.2, 2.2):
        bm_add_box(bm_hull, 1.3, 6.2, 1.1, (sx, 3.5, 0.1))

    # Swept delta wings + vertical wingtip fins
    _bm_add_swept_wing(bm_hull, 1.6, 8.0, -3.5, 6.5, 3.8, 7.6, 0.0, -0.25, 0.75, 0.25)
    for sx in (-7.7, 7.7):
        bm_add_box(bm_hull, 0.22, 3.4, 1.8, (sx, 5.8, 0.55), rot_y=sx * 0.02)

    # Recessed dark cockpit canopy
    _bm_add_tapered_prism(bm_dark, -5.2, -1.6, 0.45, 0.35, 1.05, 0.72, z_center=0.82, segs=8)
    _bm_add_tapered_prism(bm_dark, -1.6, 1.6, 1.05, 0.72, 0.85, 0.50, z_center=0.82, segs=8)

    # Twin stern thruster nozzles at +Y = +8.6 (-Z_gltf rear)
    for sx in (-2.1, 2.1):
        bm_add_cyl(bm_hull, 0.98, 0.82, 2.2, 12, (sx, 8.0, 0.0), rot_x=math.pi * 0.5)
        bm_add_cyl(bm_thruster, 0.76, 0.65, 1.4, 12, (sx, 8.7, 0.0), rot_x=math.pi * 0.5)

    mat_hull = create_procedural_hull_mat('Hull_Scout', base_rgb=(0.91, 0.93, 0.96), panel_rgb=(0.69, 0.75, 0.82), rough_base=0.30, metallic=0.36, panel_scale=0.55)
    mat_dark = create_constant_mat('DarkGlazing_Scout', (0.07, 0.11, 0.17), roughness=0.20, metallic=0.75)
    mat_thruster = create_constant_mat('Thruster_Starship', (0.74, 0.97, 1.0), roughness=0.15, metallic=0.1, emissive_rgb=(0.23, 0.96, 0.88), emissive_strength=2.2)

    finalize_and_export_glb(
        [
            ('Hull_Scout', bm_hull, mat_hull, 512),
            ('DarkGlazing_Scout', bm_dark, mat_dark, 0),
            ('Thruster_Starship', bm_thruster, mat_thruster, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 2. Cruiser (~44m wide x 68m long twin-boom atmospheric cruiser, nose at -Y)
# ---------------------------------------------------------------------------

def build_starship_cruiser(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=6.0)
    bm_hull = bmesh.new()
    bm_dark = bmesh.new()
    bm_thruster = bmesh.new()

    # Angular prow (-Y = -42..-18) -> armored main hull (-18..+26)
    _bm_add_tapered_prism(bm_hull, -42.0, -18.0, 0.8, 0.6, 5.8, 2.8, z_center=0.0, segs=8)
    _bm_add_tapered_prism(bm_hull, -18.0, 26.0, 5.8, 2.8, 6.2, 3.0, z_center=0.0, segs=8)
    # Dorsal armor ribs
    for ry in (-12.0, -2.0, 8.0, 18.0):
        bm_add_box(bm_hull, 9.5, 4.5, 1.1, (0.0, ry, 2.9))

    # Broad swept wings + wingtip sensor pods + ventral strakes
    _bm_add_swept_wing(bm_hull, 5.2, 22.0, -10.0, 14.0, 6.0, 19.0, -0.4, -0.8, 1.8, 0.6)
    for sx in (-21.0, 21.0):
        _bm_add_tapered_prism(bm_hull, 3.0, 21.0, 1.1, 0.9, 1.4, 1.1, z_center=-0.8, segs=8, x_center=sx)
    for sx in (-12.0, 12.0):
        bm_add_box(bm_hull, 0.6, 11.0, 2.6, (sx, 11.0, -2.1))

    # Raised armored bridge superstructure
    bm_add_box(bm_dark, 7.2, 13.0, 3.4, (0.0, -8.0, 3.8))
    bm_add_box(bm_hull, 6.0, 9.5, 1.0, (0.0, -7.2, 5.6))

    # Triple stern thruster nacelles at +Y = +27..30
    for sx in (-6.5, 0.0, 6.5):
        bm_add_cyl(bm_hull, 2.5, 2.1, 6.5, 12, (sx, 26.0, 0.0), rot_x=math.pi * 0.5)
        bm_add_cyl(bm_thruster, 2.0, 1.7, 3.2, 12, (sx, 28.5, 0.0), rot_x=math.pi * 0.5)

    mat_hull = create_procedural_hull_mat('Hull_Cruiser', base_rgb=(0.92, 0.94, 0.97), panel_rgb=(0.70, 0.76, 0.83), rough_base=0.33, metallic=0.35, panel_scale=0.18)
    mat_dark = create_constant_mat('DarkGlazing_Cruiser', (0.08, 0.12, 0.18), roughness=0.22, metallic=0.72)
    mat_thruster = create_constant_mat('Thruster_Starship', (0.74, 0.97, 1.0), roughness=0.15, metallic=0.1, emissive_rgb=(0.23, 0.96, 0.88), emissive_strength=2.2)

    finalize_and_export_glb(
        [
            ('Hull_Cruiser', bm_hull, mat_hull, 512),
            ('DarkGlazing_Cruiser', bm_dark, mat_dark, 0),
            ('Thruster_Starship', bm_thruster, mat_thruster, 0),
        ],
        out_glb,
        preview_png,
    )


# ---------------------------------------------------------------------------
# 3. Carrier (~108m ring x 182m Aurora Carrier megaship, nose at -Y)
# ---------------------------------------------------------------------------

def build_starship_carrier(out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=10.0)
    bm_hull = bmesh.new()
    bm_dark = bmesh.new()
    bm_thruster = bmesh.new()

    # 180m armored main spine (-Y = -90 .. +90)
    _bm_add_tapered_prism(bm_hull, -90.0, -56.0, 3.2, 2.4, 12.5, 8.2, z_center=0.0, segs=8)
    _bm_add_tapered_prism(bm_hull, -56.0, 86.0, 12.5, 8.2, 13.5, 8.8, z_center=0.0, segs=8)
    # Armored flight deck & side hangar bay sponsons
    bm_add_box(bm_hull, 28.0, 118.0, 4.5, (0.0, 6.0, 6.2))
    for sx in (-14.5, 14.5):
        bm_add_box(bm_dark, 3.0, 82.0, 5.2, (sx, 8.0, -1.0))

    # Signature 92m-diameter concentric halo ring centered at Y = +10 (-Z_gltf = -10)
    _bm_add_vertical_ring(bm_hull, 46.0, 6.8, 44, 12, 10.0)
    # 8 radial lattice girder struts connecting spine to halo ring
    for i in range(8):
        a = (i / 8.0) * math.pi * 2.0 + math.pi / 8.0
        bm_add_box(bm_hull, 4.2, 5.5, 36.0, (math.cos(a) * 27.0, 10.0, math.sin(a) * 27.0), rot_y=-a + math.pi * 0.5)

    # Raised dark command bridge tower
    bm_add_box(bm_dark, 18.0, 86.0, 9.0, (0.0, -14.0, 12.0))
    bm_add_box(bm_hull, 14.0, 42.0, 3.0, (0.0, -18.0, 17.5))

    # Triple colossal stern thruster bells at +Y = +92 (-Z_gltf = -92)
    for sx in (-14.0, 0.0, 14.0):
        bm_add_cyl(bm_hull, 6.6, 5.2, 14.0, 14, (sx, 87.0, 0.0), rot_x=math.pi * 0.5)
        bm_add_cyl(bm_thruster, 5.4, 4.4, 6.0, 14, (sx, 93.0, 0.0), rot_x=math.pi * 0.5)

    mat_hull = create_procedural_hull_mat('Hull_Carrier', base_rgb=(0.92, 0.94, 0.97), panel_rgb=(0.70, 0.76, 0.83), rough_base=0.34, metallic=0.35, panel_scale=0.08)
    mat_dark = create_constant_mat('DarkGlazing_Carrier', (0.08, 0.12, 0.18), roughness=0.24, metallic=0.72)
    mat_thruster = create_constant_mat('Thruster_Starship', (0.74, 0.97, 1.0), roughness=0.15, metallic=0.1, emissive_rgb=(0.23, 0.96, 0.88), emissive_strength=2.2)

    finalize_and_export_glb(
        [
            ('Hull_Carrier', bm_hull, mat_hull, 1024),
            ('DarkGlazing_Carrier', bm_dark, mat_dark, 0),
            ('Thruster_Starship', bm_thruster, mat_thruster, 0),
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

    targets = [
        ('starship_scout', build_starship_scout),
        ('starship_cruiser', build_starship_cruiser),
        ('starship_carrier', build_starship_carrier),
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
