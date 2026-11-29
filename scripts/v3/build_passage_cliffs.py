"""
Aurora Passage V3 (Pass 2) — Monumental Open-Sky V-Fjord Cliffs & Layered Headlands.

Pass 2 upgrades from Art Director critique:
  - Opens the cramped cave-tunnel into a colossal Thunder Passage V-Fjord:
      Waterline half-width ~36..48m flaring dramatically outward to ~95..135m at y=220m,
      opening the upper 40% of the viewport cleanly to backlit sky, alpine clouds,
      and starlit Aurora Borealis curtains!
  - Eliminates the fantasy conical spire completely; replaces the distant horizon
    with 5 dramatic receding fjord headlands & rugged basalt sea-stacks fading into
    the backlit volumetric mist cleft.
  - Sharper vertical columnar basalt ribs & deeply carved shadowed gullies with
    higher-contrast per-vertex cavity AO (R), upward ledge moss (G), waterline + gully
    wetness (B), and mineral strata (A) — smooth weighted normals, ZERO EdgeSplit.
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector, noise

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_DIR = os.path.join(ROOT, "public", "assets", "v3", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def channel_center_x(z: float) -> float:
    return math.sin(z * 0.0046) * 16.0 + math.sin(z * 0.011 + 0.6) * 5.0


def channel_half_width(z: float) -> float:
    t = max(0.0, min(1.0, (z + 460.0) / 740.0))
    base = 34.0 + 18.0 * (t ** 1.3)
    pinch = -4.5 * math.exp(-((z + 170.0) / 95.0) ** 2) - 3.5 * math.exp(-((z + 340.0) / 90.0) ** 2)
    return base + pinch


def ridged_fbm(p: Vector, octaves: int = 5, lacunarity: float = 2.1, gain: float = 0.52) -> float:
    amp = 0.5
    freq = 1.0
    total = 0.0
    weight = 1.0
    for _ in range(octaves):
        n = noise.noise(p * freq)
        r = 1.0 - abs(n)
        r = r * r * weight
        weight = max(0.22, min(1.0, r * 1.7))
        total += r * amp
        freq *= lacunarity
        amp *= gain
    return total


def fbm(p: Vector, octaves: int = 4, lacunarity: float = 2.05, gain: float = 0.5) -> float:
    amp = 0.5
    freq = 1.0
    total = 0.0
    for _ in range(octaves):
        total += noise.noise(p * freq) * amp
        freq *= lacunarity
        amp *= gain
    return total


def export_glb(objects, out_path: str):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_normals=True,
        export_tangents=False,
        export_texcoords=True,
        export_vertex_color="ACTIVE",
        export_materials="EXPORT",
        export_yup=True,
    )
    size_kb = os.path.getsize(out_path) // 1024
    tris = sum(len(o.data.polygons) for o in objects if o.type == "MESH")
    print(f"  [GLB] {os.path.relpath(out_path, ROOT)}  ({tris:,} polys, {size_kb:,} KB)")


def make_rock_mat(name: str):
    mat = bpy.data.materials.new(name=name)
    bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.04, 0.045, 0.052, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.72
    return mat


def compute_cliff_vertex_attributes(bm: bmesh.types.BMesh):
    """
    Linear RGBA vertex attributes in COLOR_0:
      R = High-contrast Cavity + Canyon-Depth AO (0.10..1.0)
      G = Upward Ledge Alpine Moss Mask (strictly on shelves y > 18m & normal.z > 0.35)
      B = Waterline Splash (< 5.5m) + Sharp Vertical Runoff Wetness Streaks
      A = Sedimentary Mineral Banding
    """
    bm.verts.ensure_lookup_table()
    bm.normal_update()
    color_layer = bm.loops.layers.color.new("Color")

    vert_rgba = {}
    for v in bm.verts:
        pos = v.co
        nrm = v.normal
        alt = pos.z

        concavity = 0.0
        if v.link_edges:
            avg = Vector((0.0, 0.0, 0.0))
            for e in v.link_edges:
                avg += e.other_vert(v).co
            avg /= len(v.link_edges)
            concavity = (avg - pos).dot(nrm)

        crevice_ao = max(0.10, min(1.0, 0.84 - concavity * 0.34))
        sky_vis = max(0.24, min(1.0, 0.28 + (alt + 10.0) / 225.0))
        ao = max(0.08, min(1.0, crevice_ao * (0.38 + 0.62 * sky_vis)))

        up_dot = max(0.0, nrm.z)
        moss_n = fbm(Vector((pos.x * 0.028, pos.y * 0.028, alt * 0.035)), 3)
        alt_fade = max(0.0, min(1.0, (alt - 16.0) / 34.0))
        slope_moss = max(0.0, min(1.0, (up_dot - 0.32 + moss_n * 0.22) * 2.4))
        moss = max(0.0, min(1.0, slope_moss * alt_fade))

        # Tighter wet splash zone near waterline + crisp narrow vertical wet runoff veins
        splash_wet = max(0.0, min(1.0, 1.0 - (alt - 0.5) / 5.5))
        streak_n = ridged_fbm(Vector((pos.x * 0.068, pos.y * 0.068, alt * 0.0045)), 3)
        gully_wet = max(0.0, min(1.0, (streak_n - 0.56) * 2.8 + max(0.0, concavity) * 0.42))
        wetness = max(splash_wet, gully_wet * (1.0 - moss * 0.85) * 0.82)
        wetness = max(0.0, min(1.0, wetness))

        strata_warp = fbm(Vector((pos.x * 0.015, pos.y * 0.015, alt * 0.02)), 3) * 11.0
        strata = max(0.0, min(1.0, 0.5 + 0.5 * math.sin((alt + strata_warp) * 0.28)))

        vert_rgba[v.index] = (ao, moss, wetness, strata)

    for f in bm.faces:
        for loop in f.loops:
            loop[color_layer] = vert_rgba[loop.vert.index]


def build_canyon_wall(side: int, name: str):
    """
    Monumental open-sky V-Fjord sheer basalt wall (Thunder Passage profile):
      - Waterline half-width ~34..52m
      - Flares steadily outward (~62..88m extra at top crest y=220m) forming a dramatic
        towering V-cleft opening cleanly to the sky & aurora!
      - Vertical fractured basalt columns + stepped horizontal strata + deep dark clefts.
    """
    bm = bmesh.new()
    nz = 210
    nh = 84
    z_start = 260.0
    z_end = -560.0

    grid = []
    for iz in range(nz):
        tz = iz / (nz - 1)
        z_w = z_start + (z_end - z_start) * tz
        cx = channel_center_x(z_w)
        hw = channel_half_width(z_w)

        ridge_h = (
            188.0
            + 48.0 * math.sin(z_w * 0.009 + side * 1.15)
            + 38.0 * ridged_fbm(Vector((z_w * 0.0052, side * 3.7, 1.4)), 4)
            - 25.0 * max(0.0, (z_w - 130.0) / 150.0)
        )

        row = []
        for ih in range(nh):
            th = ih / (nh - 1)
            if th <= 0.80:
                u = th / 0.80
                y_w = -16.0 + (ridge_h + 16.0) * (u ** 1.04)
                # Dramatic V-fjord flare: sheer near water (u 0..0.25), flaring open overhead!
                slope_out = 68.0 * (u ** 1.32) + 14.0 * math.sin(u * math.pi * 2.2) * (u * (1.0 - u))
                notch = -3.2 * math.exp(-((y_w - 0.8) / 4.2) ** 2)
                x_base = cx + side * (hw + slope_out + notch)
            else:
                u2 = (th - 0.80) / 0.20
                y_w = ridge_h + 14.0 * math.sin(u2 * math.pi) - 38.0 * (u2 ** 1.65)
                x_base = cx + side * (hw + 68.0 + 175.0 * (u2 ** 1.2))

            # Sharp vertical columnar basalt ribs (Thunder Passage signature craggy relief!)
            col_flutes = (ridged_fbm(Vector((z_w * 0.056, side * 1.9, y_w * 0.0075)), 4) - 0.44) * 16.5
            # Deep diagonal tectonic fracture gullies
            buttress = (ridged_fbm(Vector((z_w * 0.017 + y_w * 0.011 * side, side * 5.3, y_w * 0.015)), 4) - 0.42) * 24.0
            # Stepped horizontal basalt/karst shelves
            strata_p = y_w * 0.165 + fbm(Vector((z_w * 0.014, side * 2.1, y_w * 0.01)), 3) * 3.0
            strata_step = math.sin(strata_p) * 3.4 + math.sin(strata_p * 2.4) * 1.3
            # Crisp micro crags
            micro = fbm(Vector((z_w * 0.11, side * 7.7, y_w * 0.095)), 3) * 2.4

            face_w = 1.0 if th <= 0.80 else max(0.25, 1.0 - ((th - 0.80) / 0.20) * 0.65)
            wl_guard = max(0.30, min(1.0, (y_w + 12.0) / 15.0))
            disp = (col_flutes + buttress + strata_step + micro) * face_w * wl_guard

            min_safe_x = hw - 7.0
            offset = max(min_safe_x, abs(x_base - cx) - disp * 0.56)
            x_w = cx + side * offset

            if th > 0.62:
                crest_jag = (ridged_fbm(Vector((z_w * 0.032, side * 11.4, x_w * 0.022)), 3) - 0.35) * 18.0
                y_w += crest_jag * min(1.0, (th - 0.62) / 0.20)

            row.append(bm.verts.new((x_w, -z_w, y_w)))
        grid.append(row)

    for iz in range(nz - 1):
        for ih in range(nh - 1):
            v00, v10, v11, v01 = grid[iz][ih], grid[iz + 1][ih], grid[iz + 1][ih + 1], grid[iz][ih + 1]
            if side < 0:
                bm.faces.new((v00, v10, v11, v01))
            else:
                bm.faces.new((v00, v01, v11, v10))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    sample_f = bm.faces[len(bm.faces) // 2]
    if sample_f.normal.dot(Vector((-side, 0.0, 0.0))) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)

    bmesh.ops.triangulate(bm, faces=bm.faces)
    compute_cliff_vertex_attributes(bm)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_rock_mat("PassageRockMat"))
    return obj


def build_distant_headlands():
    """
    Five layered dramatic Nordic fjord headlands & rugged basalt sea-stacks far down
    the open canyon exit (-600..-1350m), replacing the cartoonish fantasy spire with
    pure photorealistic atmospheric mountain silhouettes!
    """
    objs = []
    specs = [
        ("HeadlandMidLeft", -195.0, -680.0, 195.0, 290.0, 265.0, 1.3),
        ("HeadlandMidRight", 205.0, -730.0, 210.0, 310.0, 285.0, 4.7),
        ("HeadlandDeepLeft", -260.0, -980.0, 280.0, 380.0, 360.0, 8.2),
        ("HeadlandDeepRight", 275.0, -1040.0, 290.0, 390.0, 380.0, 11.9),
        ("SeaStackOutpost", -34.0, -840.0, 38.0, 44.0, 86.0, 17.4),
    ]
    for name, cx, cz, rx, rz, peak_h, seed in specs:
        bm = bmesh.new()
        n_rad = 26
        n_ang = 40
        rings = []
        for ir in range(n_rad):
            tr = ir / (n_rad - 1)
            r_scale = max(0.02, tr)
            ring = []
            for ia in range(n_ang):
                ang = (ia / n_ang) * 2.0 * math.pi
                wx = cx + math.cos(ang) * rx * r_scale
                wz = cz + math.sin(ang) * rz * r_scale
                falloff = max(0.0, 1.0 - (tr ** 1.3))
                n1 = ridged_fbm(Vector((wx * 0.006, wz * 0.006, seed)), 4)
                n2 = fbm(Vector((wx * 0.02, wz * 0.02, seed + 2.0)), 3)
                wy = -22.0 + (peak_h * (0.55 + 0.55 * n1) + 26.0 * n2) * falloff
                ring.append(bm.verts.new((wx, -wz, wy)))
            rings.append(ring)

        for ir in range(n_rad - 1):
            for ia in range(n_ang):
                ia2 = (ia + 1) % n_ang
                bm.faces.new((rings[ir][ia], rings[ir + 1][ia], rings[ir + 1][ia2], rings[ir][ia2]))

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        compute_cliff_vertex_attributes(bm)

        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        obj.data.materials.append(make_rock_mat("PassageRockMat"))
        objs.append(obj)
    return objs


def build_high_distant_natural_arch():
    """
    A single towering, weathered natural basalt sea-arch bridging high & wide far down
    the passage (z = -465m, crown y = 215m, span 108m) — gives an iconic Aurora World
    megalophobia signature WITHOUT ever pinching the foreground sky or blocking aurora!
    """
    bm = bmesh.new()
    nu, nv = 64, 24
    z_center = -465.0
    crown_h = 215.0
    span_half = 112.0
    cx = channel_center_x(z_center)
    rings = []
    for iu in range(nu):
        t = iu / (nu - 1)
        ang = -0.10 * math.pi + t * 1.20 * math.pi
        ax = -math.cos(ang) * span_half
        ay = math.sin(ang) * crown_h + fbm(Vector((t * 3.0, 7.1, 0.4)), 3) * 10.0
        tx = math.sin(ang) * span_half
        ty = math.cos(ang) * crown_h
        tl = math.hypot(tx, ty) + 1e-6
        rx, ry = -ty / tl, tx / tl
        cf = math.sin(max(0.0, min(math.pi, ang)))
        flare = 1.0 + 1.15 * ((1.0 - cf) ** 1.5)
        loc_r = 14.0 * flare
        loc_z = 22.0 * (0.9 + 0.5 * ((1.0 - cf) ** 1.4))
        ring = []
        for iv in range(nv):
            phi = (iv / nv) * 2.0 * math.pi
            cr = math.cos(phi) * loc_r * (0.8 if math.cos(phi) > 0 else 1.0)
            cz = math.sin(phi) * loc_z
            wx = cx + ax + rx * cr
            wy = ay + ry * cr
            wz = z_center + cz
            flute = (ridged_fbm(Vector((wx * 0.045, wz * 0.045, wy * 0.015)), 3) - 0.42) * 7.5
            wx += rx * math.cos(phi) * flute
            wy += ry * math.cos(phi) * flute * 0.7
            wz += math.sin(phi) * flute
            ring.append(bm.verts.new((wx, -wz, wy)))
        rings.append(ring)

    for iu in range(nu - 1):
        for iv in range(nv):
            iv2 = (iv + 1) % nv
            bm.faces.new((rings[iu][iv], rings[iu + 1][iv], rings[iu + 1][iv2], rings[iu][iv2]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    compute_cliff_vertex_attributes(bm)

    mesh = bpy.data.meshes.new("DistantNaturalArch")
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()
    obj = bpy.data.objects.new("DistantNaturalArch", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(make_rock_mat("PassageRockMat"))
    return obj


def main():
    print("=== Building Aurora Passage V3 (Pass 2) Open-Sky V-Fjord Cliffs ===")

    clear_scene()
    left = build_canyon_wall(-1, "PassageCanyonLeft")
    export_glb([left], os.path.join(OUT_DIR, "passage_canyon_left.glb"))

    clear_scene()
    right = build_canyon_wall(+1, "PassageCanyonRight")
    export_glb([right], os.path.join(OUT_DIR, "passage_canyon_right.glb"))

    clear_scene()
    arch = build_high_distant_natural_arch()
    export_glb([arch], os.path.join(OUT_DIR, "passage_arches.glb"))

    clear_scene()
    headlands = build_distant_headlands()
    export_glb(headlands, os.path.join(OUT_DIR, "passage_headlands.glb"))

    print("=== Pass 2 Fjord Cliffs Complete ===")


if __name__ == "__main__":
    main()
