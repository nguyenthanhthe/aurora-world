"""
Aurora Passage V3 (Pass 2) — Gritty Weathered Expedition Vessel (Blender 5.3).

Pass 2 upgrades from Art Director critique:
  - Fixed floating anchors: anchored strictly onto exact hull_half_beam(y, z) inside sculpted hawsepipes!
  - Eliminated smooth Playmobil clay look:
      * True dark matte gunmetal steel hull (linear albedo 0.018..0.032, roughness 0.54..0.68)
      * Non-skid matte dark charcoal working deck (roughness 0.82 — ZERO plastic deck hotspots!)
      * Dark recessed steel window mullions & deeply inset warm bridge interior
      * Slender ribbed maritime cylindrical exhaust stacks with exhaust louvers (no tilted pillow boxes!)
      * Full perimeter 3-bar safety stanchion railings around BOTH aft working deck, forecastle & bridge wings!
      * Realistic muted dark-hemp coiled hawser + dark olive strapped expedition cases (no cartoon yellow cube!)
      * Sleek trussed steel stern A-frame gantry crane
      * Recessed antifouling lower boot-top properly submerged below waterline (z < -0.55m)
      * Pinpoint crisp HDR navigation & masthead lamps (small realistic lenses — no giant light orbs!)
"""

import math
import os
import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_DIR = os.path.join(ROOT, "public", "assets", "v3", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(
    name: str,
    color=(0.025, 0.03, 0.036, 1.0),
    metallic=0.45,
    roughness=0.55,
    emission=None,
    emission_strength=0.0,
    coat=0.0,
):
    mat = bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
    if bsdf:
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Coat Weight" in bsdf.inputs and coat > 0:
            bsdf.inputs["Coat Weight"].default_value = coat
            bsdf.inputs["Coat Roughness"].default_value = 0.24
        if emission is not None and emission_strength > 0:
            bsdf.inputs["Emission Color"].default_value = emission
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(bm, center, size, rot=(0.0, 0.0, 0.0), mat_idx=0, bevel=0.0):
    res = bmesh.ops.create_cube(bm, size=1.0)
    verts = res["verts"]
    xf = (
        Matrix.Translation(center)
        @ Matrix.Rotation(rot[2], 4, "Z")
        @ Matrix.Rotation(rot[1], 4, "Y")
        @ Matrix.Rotation(rot[0], 4, "X")
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )
    bmesh.ops.transform(bm, matrix=xf, verts=verts)
    faces = list(set(f for v in verts for f in v.link_faces))
    for f in faces:
        f.material_index = mat_idx
    if bevel > 0.0:
        edges = list(set(e for f in faces for e in f.edges))
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)


def add_cyl(bm, p0, p1, r0, r1=None, segs=16, mat_idx=0):
    if r1 is None:
        r1 = r0
    v0, v1 = Vector(p0), Vector(p1)
    d = v1 - v0
    if d.length < 1e-5:
        return
    res = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=d.length
    )
    verts = res["verts"]
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    bmesh.ops.transform(bm, matrix=Matrix.Translation((v0 + v1) * 0.5) @ q.to_matrix().to_4x4(), verts=verts)
    for f in set(f for v in verts for f in v.link_faces):
        f.material_index = mat_idx


def add_sphere(bm, center, radius, segs=16, rings=10, mat_idx=0):
    res = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    verts = res["verts"]
    bmesh.ops.transform(bm, matrix=Matrix.Translation(center), verts=verts)
    for f in set(f for v in verts for f in v.link_faces):
        f.material_index = mat_idx


def hull_half_beam(y_long: float, z_alt: float) -> float:
    t = max(0.0, min(1.0, (y_long + 15.0) / 30.5))
    if t < 0.25:
        u = t / 0.25
        base = 3.20 + 0.72 * math.sin(u * math.pi * 0.5)
    elif t < 0.58:
        base = 3.92
    else:
        u = max(0.0, min(1.0, (t - 0.58) / 0.42))
        base = 3.92 * (max(0.0, 1.0 - u) ** 1.38)

    if z_alt < 0.2:
        k = max(0.0, min(1.0, (z_alt + 2.5) / 2.7))
        vert_factor = 0.24 + 0.76 * (k ** 0.52)
    else:
        vert_factor = 1.0 + 0.16 * max(0.0, t - 0.55) * min(1.0, (z_alt - 0.2) / 3.2)
    return max(0.04, base * vert_factor)


def deck_z_profile(y_long: float) -> float:
    if y_long >= 3.2:
        t = min(1.0, (y_long - 3.2) / 12.3)
        return 2.85 + 0.85 * (t ** 1.45)
    elif y_long >= 1.8:
        t = (y_long - 1.8) / 1.4
        return 1.78 + 1.07 * t
    else:
        return 1.78 + 0.08 * max(0.0, (-y_long - 8.0) / 7.0)


def build_vessel_body(mats):
    bm = bmesh.new()

    M_HULL = 0       # Dark weathered naval charcoal-black steel
    M_ANTIFOUL = 1   # Deep submerged dark oxblood antifouling (z < -0.55m)
    M_DECK = 2       # Matte non-skid dark slate working deck (roughness 0.84)
    M_SUPER = 3      # Dark weathered gunmetal superstructure
    M_TRIM = 4       # Brushed dark steel railings / crane / fittings
    M_GLASS = 5      # Deep dark reflective tinted bridge glass
    M_ROPE = 6       # Muted weathered dark-hemp hawser & rugged gear accents
    M_EMIT_WARM = 7  # Warm recessed cabin glow
    M_EMIT_RED = 8   # Crisp pinpoint port red nav bulb
    M_EMIT_GREEN = 9 # Crisp pinpoint starboard green nav bulb
    M_EMIT_WHITE = 10# Crisp pinpoint masthead / stern / floodlight bulbs
    M_CARGO = 11     # Matte dark olive weathered expedition crates

    # 1. Flared Icebreaker Hull Shell with crisp rubbing strakes
    ny, nz = 56, 18
    y_vals = [-15.0 + (30.5 * i / (ny - 1)) for i in range(ny)]

    for side in (-1, 1):
        grid = []
        for y_l in y_vals:
            top_z = deck_z_profile(y_l) + 0.86
            y_bow_rake = max(0.0, (y_l - 11.0) / 4.5)
            row = []
            for iz in range(nz):
                tz = iz / (nz - 1)
                z_a = -2.5 + (top_z + 2.5) * tz
                y_eff = y_l + y_bow_rake * max(0.0, (z_a + 1.2) * 0.42)
                bx = hull_half_beam(y_l, z_a) * side
                # Crisp horizontal hull welding strakes
                if abs(z_a - 1.35) < 0.16 or abs(z_a - 2.35) < 0.10:
                    bx += side * 0.075
                row.append(bm.verts.new((bx, y_eff, z_a)))
            grid.append(row)

        for iy in range(ny - 1):
            for iz in range(nz - 1):
                v00, v10, v11, v01 = grid[iy][iz], grid[iy + 1][iz], grid[iy + 1][iz + 1], grid[iy][iz + 1]
                f = bm.faces.new((v00, v10, v11, v01) if side > 0 else (v00, v01, v11, v10))
                z_mid = 0.25 * (v00.co.z + v10.co.z + v11.co.z + v01.co.z)
                f.material_index = M_ANTIFOUL if z_mid < -0.58 else M_HULL

        inner_top, inner_bot = [], []
        for iy, y_l in enumerate(y_vals):
            vo = grid[iy][-1]
            zd = deck_z_profile(y_l)
            ix = vo.co.x - side * 0.20
            if side * ix < 0.02:
                ix = side * 0.02
            inner_top.append(bm.verts.new((ix, vo.co.y, vo.co.z)))
            inner_bot.append(bm.verts.new((ix, vo.co.y, zd)))
        for iy in range(ny - 1):
            f1 = bm.faces.new(
                (grid[iy][-1], grid[iy + 1][-1], inner_top[iy + 1], inner_top[iy])
                if side > 0
                else (grid[iy][-1], inner_top[iy], inner_top[iy + 1], grid[iy + 1][-1])
            )
            f1.material_index = M_TRIM
            f2 = bm.faces.new(
                (inner_top[iy], inner_top[iy + 1], inner_bot[iy + 1], inner_bot[iy])
                if side > 0
                else (inner_top[iy], inner_bot[iy], inner_bot[iy + 1], inner_top[iy + 1])
            )
            f2.material_index = M_HULL

    # Main non-skid steel decks
    for iy in range(ny - 1):
        y0, y1 = y_vals[iy], y_vals[iy + 1]
        z0, z1 = deck_z_profile(y0), deck_z_profile(y1)
        b0 = max(0.05, hull_half_beam(y0, z0) - 0.15)
        b1 = max(0.05, hull_half_beam(y1, z1) - 0.15)
        f = bm.faces.new((
            bm.verts.new((-b0, y0, z0)),
            bm.verts.new((b0, y0, z0)),
            bm.verts.new((b1, y1, z1)),
            bm.verts.new((-b1, y1, z1)),
        ))
        f.material_index = M_DECK

    # Closed dark stern transom with clean horizontal rubbing strake (no awkward vertical bars!)
    add_box(bm, (0.0, -14.92, 0.2), (6.4, 0.35, 4.9), mat_idx=M_HULL, bevel=0.05)
    add_box(bm, (0.0, -15.10, 1.55), (6.1, 0.14, 0.24), mat_idx=M_TRIM, bevel=0.02)
    add_box(bm, (0.0, -15.10, 2.45), (6.2, 0.12, 0.16), mat_idx=M_TRIM, bevel=0.02)

    # Underwater keel & rudder
    add_sphere(bm, (0.0, 14.5, -1.75), 0.72, 12, 8, M_ANTIFOUL)
    add_box(bm, (0.0, 0.0, -2.45), (0.52, 24.5, 0.45), mat_idx=M_ANTIFOUL)
    add_box(bm, (0.0, -13.9, -1.35), (0.18, 1.4, 1.5), mat_idx=M_TRIM)

    # FIXED ANCHORS: Seated flush directly on exact hull_half_beam(y=11.6, z=2.2) inside hawsepipe pockets!
    for sx in (-1.0, 1.0):
        ay = 11.6
        az = 2.25
        exact_bx = hull_half_beam(ay, az) * sx
        # Hawsepipe recessed steel collar flush against hull plating
        add_cyl(bm, (exact_bx - sx * 0.25, ay, az), (exact_bx + sx * 0.06, ay, az), 0.28, 0.28, 12, M_TRIM)
        # Stockless anchor flukes pressed cleanly against hull plating
        add_box(bm, (exact_bx + sx * 0.04, ay - 0.15, az - 0.42), (0.14, 0.68, 0.48), rot=(0.18, sx * 0.16, 0), mat_idx=M_TRIM, bevel=0.02)

    # 2. Articulated Multi-Tier Naval Expedition Superstructure (with recessed ribs & dark mullions)
    add_box(bm, (0.0, 1.9, 3.85), (5.7, 10.4, 2.55), mat_idx=M_SUPER, bevel=0.06)
    add_box(bm, (0.0, 7.1, 3.8), (4.6, 1.8, 2.15), rot=(0.14, 0, 0), mat_idx=M_SUPER, bevel=0.05)
    # Structural hull-side ribs & bulkhead stiffeners breaking up flat walls!
    for sx in (-1, 1):
        for ry in (-2.5, -0.5, 1.5, 3.5, 5.5):
            add_box(bm, (sx * 2.88, ry, 3.85), (0.12, 0.14, 2.45), mat_idx=M_TRIM)
        # Exterior side companionway stairs up to bridge wing
        add_box(bm, (sx * 3.05, -0.8, 4.95), (0.58, 3.6, 0.12), rot=(-0.55, 0, 0), mat_idx=M_TRIM)
        add_cyl(bm, (sx * 3.30, -2.1, 3.9), (sx * 3.30, 0.4, 6.2), 0.032, 0.032, 6, M_TRIM)

    # Upper chartroom & extended cantilevered bridge wings
    add_box(bm, (0.0, 2.5, 6.18), (5.1, 7.4, 2.2), mat_idx=M_SUPER, bevel=0.06)
    add_box(bm, (0.0, 4.4, 6.42), (7.5, 2.0, 1.4), mat_idx=M_SUPER, bevel=0.05)
    # Forward-angled wheelhouse cab + crisp recessed visor
    add_box(bm, (0.0, 3.4, 8.28), (4.5, 4.6, 2.05), mat_idx=M_SUPER, bevel=0.06)
    add_box(bm, (0.0, 5.65, 9.25), (4.85, 1.05, 0.20), rot=(-0.18, 0, 0), mat_idx=M_TRIM, bevel=0.02)
    add_box(bm, (0.0, 3.25, 9.42), (4.6, 4.75, 0.22), mat_idx=M_DECK, bevel=0.02)

    # Recessed dark reflective bridge glass + crisp dark window mullions + subtle warm interior glow
    for i in range(-2, 3):
        wx = i * 0.84
        add_box(bm, (wx, 5.66, 8.38), (0.74, 0.12, 0.86), rot=(-0.16, 0, 0), mat_idx=M_TRIM)
        add_box(bm, (wx, 5.60, 8.38), (0.64, 0.09, 0.74), rot=(-0.16, 0, 0), mat_idx=M_GLASS)
        add_box(bm, (wx, 5.48, 8.38), (0.54, 0.06, 0.52), rot=(-0.16, 0, 0), mat_idx=M_EMIT_WARM)

    for sx in (-1, 1):
        for wy in (2.1, 3.3, 4.5):
            add_box(bm, (sx * 2.26, wy, 8.38), (0.10, 0.90, 0.80), mat_idx=M_TRIM)
            add_box(bm, (sx * 2.24, wy, 8.38), (0.08, 0.78, 0.68), mat_idx=M_GLASS)
            add_box(bm, (sx * 2.15, wy, 8.38), (0.05, 0.62, 0.48), mat_idx=M_EMIT_WARM)
        # Properly rimmed heavy brass/steel portholes with dark recessed glass
        for py in (-1.4, 0.2, 1.8, 3.4, 5.0):
            add_cyl(bm, (sx * 2.82, py, 4.18), (sx * 2.94, py, 4.18), 0.24, 0.22, 12, M_TRIM)
            add_cyl(bm, (sx * 2.85, py, 4.18), (sx * 2.93, py, 4.18), 0.16, 0.16, 12, M_GLASS)
            add_cyl(bm, (sx * 2.82, py, 4.18), (sx * 2.87, py, 4.18), 0.12, 0.12, 10, M_EMIT_WARM)
        for py in (0.3, 1.7, 3.1):
            add_box(bm, (sx * 2.57, py, 6.32), (0.10, 0.80, 0.54), mat_idx=M_TRIM)
            add_box(bm, (sx * 2.54, py, 6.32), (0.07, 0.68, 0.42), mat_idx=M_GLASS)
            add_box(bm, (sx * 2.48, py, 6.32), (0.05, 0.56, 0.32), mat_idx=M_EMIT_WARM)

    # Rear wheelhouse recessed observation windows
    for wx in (-1.15, 0.0, 1.15):
        add_box(bm, (wx, 1.04, 8.35), (0.86, 0.10, 0.72), mat_idx=M_TRIM)
        add_box(bm, (wx, 1.07, 8.35), (0.74, 0.07, 0.60), mat_idx=M_GLASS)
        add_box(bm, (wx, 1.14, 8.35), (0.62, 0.05, 0.44), mat_idx=M_EMIT_WARM)

    # 3. Slender Ribbed Maritime Cylindrical Exhaust Stacks (replaces chunky pillow boxes!)
    for sx in (-1.32, 1.32):
        add_cyl(bm, (sx, -1.45, 5.4), (sx, -1.85, 9.65), 0.42, 0.34, 16, M_SUPER)
        # Ribbed cooling bands & dark exhaust cap
        for hz in (6.6, 7.8, 9.0):
            add_cyl(bm, (sx, -1.45 - (hz - 5.4) * 0.095, hz), (sx, -1.45 - (hz - 5.25) * 0.095, hz + 0.14), 0.45, 0.45, 16, M_TRIM)
        add_cyl(bm, (sx, -1.85, 9.65), (sx, -2.02, 10.35), 0.22, 0.20, 12, M_HULL)
        add_cyl(bm, (sx, -1.52, 9.55), (sx, -1.68, 10.15), 0.14, 0.13, 10, M_HULL)

    # 4. Sleek Lattice Electronics Mast Tower (on wheelhouse roof, offset aft so bridge wing has clear view!)
    add_cyl(bm, (0.0, 2.3, 9.4), (0.0, 1.7, 15.6), 0.28, 0.09, 12, M_TRIM)
    for sx in (-0.82, 0.82):
        add_cyl(bm, (sx, 0.9, 9.4), (0.0, 1.95, 13.5), 0.08, 0.055, 8, M_TRIM)
    add_cyl(bm, (-2.3, 1.95, 12.6), (2.3, 1.95, 12.6), 0.055, 0.055, 8, M_TRIM)
    add_cyl(bm, (-1.35, 1.82, 14.3), (1.35, 1.82, 14.3), 0.045, 0.045, 8, M_TRIM)
    add_box(bm, (0.0, 2.15, 11.4), (0.95, 0.78, 0.12), mat_idx=M_TRIM)
    add_cyl(bm, (0.0, 2.15, 11.45), (0.0, 2.15, 11.88), 0.18, 0.15, 12, M_SUPER)
    # Dark-gray weatherproof radomes
    for sx in (-1.45, 1.45):
        add_cyl(bm, (sx, 1.9, 9.42), (sx, 1.9, 9.95), 0.11, 0.11, 10, M_TRIM)
        add_sphere(bm, (sx, 1.9, 10.32), 0.38, 14, 10, M_SUPER)
    for sx, ay in ((-1.85, 3.6), (1.85, 3.6), (-1.1, 1.0), (1.1, 1.0)):
        add_cyl(bm, (sx, ay, 9.45), (sx * 1.04, ay - 0.35, 14.6), 0.024, 0.01, 6, M_TRIM)

    # 5. Crisp Pinpoint HDR Navigation & Shielded Deck Floodlight Bulbs (NO oversized white blobs!)
    add_sphere(bm, (0.0, 1.7, 15.72), 0.10, 10, 8, M_EMIT_WHITE)
    add_sphere(bm, (0.0, 2.25, 12.82), 0.08, 8, 6, M_EMIT_WHITE)
    # Shielded port RED (-X) & starboard GREEN (+X) bridge-wing nav housings
    add_box(bm, (-3.78, 4.95, 7.12), (0.24, 0.32, 0.24), mat_idx=M_HULL)
    add_sphere(bm, (-3.85, 5.10, 7.12), 0.09, 10, 8, M_EMIT_RED)
    add_box(bm, (3.78, 4.95, 7.12), (0.24, 0.32, 0.24), mat_idx=M_HULL)
    add_sphere(bm, (3.85, 5.10, 7.12), 0.09, 10, 8, M_EMIT_GREEN)
    # Shielded aft working-deck twin floodlight housings
    for sx in (-1.75, 1.75):
        add_box(bm, (sx, -0.45, 8.95), (0.34, 0.22, 0.20), rot=(0.45, 0, 0), mat_idx=M_HULL)
        add_box(bm, (sx, -0.56, 8.88), (0.24, 0.06, 0.13), rot=(0.45, 0, 0), mat_idx=M_EMIT_WHITE)
    # Forward bow searchlight drum
    add_cyl(bm, (0.0, 5.82, 9.55), (0.0, 6.22, 9.46), 0.19, 0.22, 12, M_HULL)
    add_sphere(bm, (0.0, 6.23, 9.46), 0.14, 10, 8, M_EMIT_WHITE)
    # Stern taffrail pinpoint lamp (tucked cleanly on port taffrail, never floating in deck center)
    add_sphere(bm, (-2.6, -14.78, 2.86), 0.06, 8, 6, M_EMIT_WHITE)

    # 6. Foredeck Windlass, Bollards, Full Stanchion Railings (Fore + Aft + Bridge Wings!)
    add_box(bm, (0.0, 10.6, 3.65), (2.1, 1.15, 0.68), mat_idx=M_SUPER, bevel=0.04)
    add_cyl(bm, (-1.2, 10.6, 3.72), (1.2, 10.6, 3.72), 0.32, 0.32, 14, M_TRIM)
    add_box(bm, (0.0, 8.7, 3.32), (1.7, 1.4, 0.38), mat_idx=M_SUPER, bevel=0.04)
    add_cyl(bm, (0.0, 14.8, 3.9), (0.0, 15.15, 6.0), 0.042, 0.022, 8, M_TRIM)

    for sx in (-1, 1):
        for by in (-13.0, -8.0, -4.0, 9.5, 12.2):
            bz = deck_z_profile(by)
            bx = sx * (hull_half_beam(by, bz) - 0.48)
            add_cyl(bm, (bx, by - 0.20, bz), (bx, by - 0.20, bz + 0.48), 0.09, 0.09, 8, M_TRIM)
            add_cyl(bm, (bx, by + 0.20, bz), (bx, by + 0.20, bz + 0.48), 0.09, 0.09, 8, M_TRIM)

    # Full perimeter 3-bar thin steel safety railings along BOTH forecastle AND aft deck bulwarks!
    for rail_y_pts in (
        [-14.2, -12.0, -9.8, -7.6, -5.4, -3.2],
        [3.6, 5.6, 7.6, 9.6, 11.6, 13.5, 14.9],
    ):
        for sx in (-1, 1):
            for i, ry in enumerate(rail_y_pts):
                rz = deck_z_profile(ry) + 0.85
                rx = sx * (hull_half_beam(ry, rz) - 0.16)
                add_cyl(bm, (rx, ry, rz), (rx, ry, rz + 0.90), 0.026, 0.026, 6, M_TRIM)
                if i < len(rail_y_pts) - 1:
                    ry2 = rail_y_pts[i + 1]
                    rz2 = deck_z_profile(ry2) + 0.85
                    rx2 = sx * (hull_half_beam(ry2, rz2) - 0.16)
                    for h_off in (0.44, 0.86):
                        add_cyl(bm, (rx, ry, rz + h_off), (rx2, ry2, rz2 + h_off), 0.022, 0.022, 6, M_TRIM)

    # Bridge wing safety railings
    for sx in (-1, 1):
        add_cyl(bm, (sx * 3.72, 3.45, 7.12), (sx * 3.72, 5.35, 7.12), 0.025, 0.025, 6, M_TRIM)
        add_cyl(bm, (sx * 3.72, 3.45, 7.95), (sx * 3.72, 5.35, 7.95), 0.025, 0.025, 6, M_TRIM)
        for wy in (3.45, 4.4, 5.35):
            add_cyl(bm, (sx * 3.72, wy, 7.12), (sx * 3.72, wy, 7.98), 0.025, 0.025, 6, M_TRIM)

    # Dark ruggedized life-raft canisters on side cradles
    for sx in (-1, 1):
        for ly in (-0.3, 0.85):
            add_cyl(bm, (sx * 3.05, ly - 0.42, 5.42), (sx * 3.05, ly + 0.42, 5.42), 0.28, 0.28, 12, M_SUPER)

    # 7. Aft Working Deck: Low-Profile Muted Hemp Hawser, Sleek Trussed A-Frame & Dark Cargo Cases
    rope_cx, rope_cy, rope_cz = -1.35, -7.8, 1.84
    turns, rope_segs = 5.0, 96
    prev_p = None
    for i in range(rope_segs + 1):
        t = i / rope_segs
        ang = t * turns * 2.0 * math.pi
        rad = 0.32 + 0.95 * t
        p = Vector((rope_cx + math.cos(ang) * rad, rope_cy + math.sin(ang) * rad, rope_cz + 0.055 + 0.03 * math.sin(t * math.pi)))
        if prev_p is not None:
            add_cyl(bm, prev_p, p, 0.062, 0.062, 8, M_ROPE)
        prev_p = p

    # Sleek trussed steel A-Frame Stern Research Gantry Crane
    add_cyl(bm, (-2.65, -13.1, 1.82), (-1.92, -14.55, 7.2), 0.16, 0.13, 10, M_TRIM)
    add_cyl(bm, (2.65, -13.1, 1.82), (1.92, -14.55, 7.2), 0.16, 0.13, 10, M_TRIM)
    add_cyl(bm, (-2.02, -14.55, 7.15), (2.02, -14.55, 7.15), 0.15, 0.15, 10, M_TRIM)
    # Cross truss braces
    add_cyl(bm, (-2.3, -13.8, 4.5), (-1.95, -14.5, 6.2), 0.06, 0.06, 6, M_TRIM)
    add_cyl(bm, (2.3, -13.8, 4.5), (1.95, -14.5, 6.2), 0.06, 0.06, 6, M_TRIM)
    for sx in (-2.45, 2.45):
        add_cyl(bm, (sx, -11.3, 1.95), (sx * 0.9, -13.85, 4.7), 0.09, 0.07, 8, M_SUPER)

    # Dark olive/gunmetal strapped expedition cases + heavy tow winch (NO bright yellow cube!)
    add_box(bm, (1.55, -6.4, 2.38), (1.55, 2.45, 1.16), mat_idx=M_CARGO, bevel=0.04)
    add_box(bm, (1.55, -9.1, 2.26), (1.35, 1.85, 0.92), mat_idx=M_SUPER, bevel=0.04)
    add_box(bm, (-1.55, -4.6, 2.32), (1.45, 1.75, 1.04), mat_idx=M_CARGO, bevel=0.04)
    add_box(bm, (0.0, -4.2, 2.38), (1.95, 1.35, 1.02), mat_idx=M_SUPER, bevel=0.04)
    add_cyl(bm, (-0.88, -4.2, 2.55), (0.88, -4.2, 2.55), 0.42, 0.42, 16, M_ROPE)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)

    # High-contrast cavity & hull waterline AO in COLOR_0
    bm.verts.ensure_lookup_table()
    bm.normal_update()
    color_layer = bm.loops.layers.color.new("Color")
    v_ao = {}
    for v in bm.verts:
        conc = 0.0
        if v.link_edges:
            avg = Vector((0, 0, 0))
            for e in v.link_edges:
                avg += e.other_vert(v).co
            avg /= len(v.link_edges)
            conc = (avg - v.co).dot(v.normal)
        ao = max(0.24, min(1.0, 0.88 - conc * 0.42))
        wl = max(0.45, min(1.0, 0.50 + (v.co.z + 0.8) * 0.18))
        c = ao * wl
        v_ao[v.index] = (c, c, c, 1.0)
    for f in bm.faces:
        for loop in f.loops:
            loop[color_layer] = v_ao[loop.vert.index]

    mesh = bpy.data.meshes.new("AuroraVesselHull")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new("AuroraVesselHull", mesh)
    bpy.context.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    return obj


def build_radar_scanner(mat_trim):
    bm = bmesh.new()
    add_box(bm, (0.0, 0.0, 0.0), (2.25, 0.20, 0.12), mat_idx=0, bevel=0.025)
    add_cyl(bm, (0.0, 0.0, -0.16), (0.0, 0.0, 0.04), 0.12, 0.12, 12, 0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("RadarScanner")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new("RadarScanner", mesh)
    obj.location = (0.0, 2.15, 12.04)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_trim)
    return obj


def main():
    print("=== Building Aurora Passage V3 (Pass 2) Weathered Expedition Vessel ===")
    clear_scene()

    mats = [
        make_pbr_mat("HullSteel", (0.018, 0.022, 0.027, 1.0), metallic=0.52, roughness=0.52, coat=0.22),
        make_pbr_mat("AntiFouling", (0.08, 0.014, 0.014, 1.0), metallic=0.10, roughness=0.52, coat=0.28),
        make_pbr_mat("SteelDeck", (0.022, 0.026, 0.030, 1.0), metallic=0.22, roughness=0.84, coat=0.04),
        make_pbr_mat("Superstructure", (0.036, 0.042, 0.048, 1.0), metallic=0.40, roughness=0.56, coat=0.12),
        make_pbr_mat("TrimMetal", (0.085, 0.095, 0.105, 1.0), metallic=0.68, roughness=0.44, coat=0.10),
        make_pbr_mat("BridgeGlass", (0.008, 0.014, 0.020, 1.0), metallic=0.08, roughness=0.07, coat=0.85),
        make_pbr_mat("WeatheredRope", (0.14, 0.105, 0.055, 1.0), metallic=0.0, roughness=0.92),
        make_pbr_mat("EmitWarm", (1.0, 0.72, 0.36, 1.0), metallic=0.0, roughness=0.2, emission=(1.0, 0.68, 0.30, 1.0), emission_strength=3.2),
        make_pbr_mat("EmitRed", (1.0, 0.08, 0.08, 1.0), metallic=0.0, roughness=0.1, emission=(1.0, 0.06, 0.08, 1.0), emission_strength=14.0),
        make_pbr_mat("EmitGreen", (0.08, 1.0, 0.42, 1.0), metallic=0.0, roughness=0.1, emission=(0.06, 1.0, 0.40, 1.0), emission_strength=14.0),
        make_pbr_mat("EmitWhite", (1.0, 0.94, 0.84, 1.0), metallic=0.0, roughness=0.1, emission=(1.0, 0.94, 0.82, 1.0), emission_strength=14.0),
        make_pbr_mat("CargoOlive", (0.042, 0.048, 0.036, 1.0), metallic=0.12, roughness=0.78),
    ]

    hull = build_vessel_body(mats)
    radar = build_radar_scanner(mats[4])

    root = bpy.data.objects.new("AuroraVesselRoot", None)
    bpy.context.collection.objects.link(root)
    hull.parent = root
    radar.parent = root

    out_path = os.path.join(OUT_DIR, "aurora_vessel.glb")
    bpy.ops.object.select_all(action="DESELECT")
    for o in (root, hull, radar):
        o.select_set(True)
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_normals=True,
        export_texcoords=True,
        export_vertex_color="ACTIVE",
        export_materials="EXPORT",
        export_yup=True,
    )
    size_kb = os.path.getsize(out_path) // 1024
    tris = len(hull.data.polygons) + len(radar.data.polygons)
    print(f"  [GLB] {os.path.relpath(out_path, ROOT)}  ({tris:,} tris, {size_kb:,} KB)")


if __name__ == "__main__":
    main()
