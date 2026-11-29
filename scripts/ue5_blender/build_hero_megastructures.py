"""
Blender 5.3 Generator for Hero Surreal Megastructures & Starships (UE 5.8 Nanite Kit).

Authors:
- SM_GenesisRing_A / B (colossal concentric fly-through stone rings)
- SM_TitanWallArch (320m sheer cliff wall pierced by 3 circular sky tunnels)
- SM_WindowMonolith (tall pale limestone spire pierced by a 90m circular sky window)
- SM_RibbedArchBridge (curved monumental arch rib)
- SM_AuroraCitadel_Hub (240m ringed saucer citadel on sweeping curved pylons)
- SM_SanctuaryPavilion (classical colonnade stone pavilion)
- SM_HorizonRing_SkyProxy (colossal ribbed planetary horizon ring arc)
- SM_Starship_Scout / SM_Starship_Cruiser
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_utils as ku  # noqa: E402


def displace_stone(obj: bpy.types.Object, freq: float = 0.06, amp: float = 1.6, seed: float = 0.0) -> None:
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    for v in bm.verts:
        p = v.co * freq + Vector((seed * 4.7, seed * 2.1, seed * 1.3))
        d = ku.ridged_fbm(p, octaves=4) * amp + ku.fractal_fbm(p * 2.4, 3) * (amp * 0.45)
        v.co += v.normal * d
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()


def build_genesis_ring(name: str, major_r: float, minor_r: float, seed: int) -> list[dict]:
    ku.clear_scene()
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=144,
        minor_segments=48,
        rotation=(math.radians(90.0), 0.0, 0.0),
        location=(0.0, 0.0, major_r * 0.56),
    )
    ring = bpy.context.active_object
    ring.name = name
    ku.apply_all_transforms(ring)

    # Carve stepped architectural stone ribs + natural erosion along the torus
    bm = bmesh.new()
    bm.from_mesh(ring.data)
    bm.verts.ensure_lookup_table()
    for v in bm.verts:
        ang = math.atan2(v.co.z - major_r * 0.56, v.co.x)
        rib = 1.0 + 0.14 * math.pow(max(0.0, math.cos(ang * 18.0)), 6.0)
        v.co.y *= rib
        # Flatten & flare base footings below Z = 0 for solid island grounding
        if v.co.z < -6.0:
            v.co.z = -8.0
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(ring.data)
    bm.free()

    displace_stone(ring, freq=0.045, amp=2.6, seed=float(seed))
    ku.set_smooth_weighted(ring, crease_deg=44.0)
    ku.bake_vertex_color_masks(ring)

    return ku.export_nanite_and_proxy(
        ring,
        name=name,
        tier=1,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_LimestoneRing",
        collision="convex",
        build_proxy=True,
        target_tris_proxy=420,
    )


def build_titan_wall_arch(name: str = "SM_TitanWallArch") -> list[dict]:
    ku.clear_scene()
    # Base massive cliff slab: 380m wide, 68m thick, 290m tall (sunk -8m)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 138.0))
    wall = bpy.context.active_object
    wall.name = name
    wall.scale = (380.0, 68.0, 292.0)
    ku.apply_all_transforms(wall)

    # Subdivide densely before carving 3 circular sky tunnels
    sub = wall.modifiers.new("Subd", "SUBSURF")
    sub.subdivision_type = "SIMPLE"
    sub.levels = 5
    sub.render_levels = 5
    bpy.ops.object.modifier_apply(modifier=sub.name)

    tunnels = [
        (-105.0, 125.0, 34.0),
        (5.0, 155.0, 48.0),
        (115.0, 118.0, 30.0),
    ]
    for idx, (tx, tz, tr) in enumerate(tunnels):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=48,
            radius=tr,
            depth=140.0,
            rotation=(math.radians(90.0), 0.0, 0.0),
            location=(tx, 0.0, tz),
        )
        cutter = bpy.context.active_object
        cutter.name = f"TunnelCutter_{idx}"
        ku.apply_all_transforms(cutter)
        b_mod = wall.modifiers.new(f"Cut_{idx}", "BOOLEAN")
        b_mod.operation = "DIFFERENCE"
        b_mod.solver = "MANIFOLD"
        b_mod.object = cutter
        bpy.context.view_layer.objects.active = wall
        bpy.ops.object.modifier_apply(modifier=b_mod.name)
        bpy.data.objects.remove(cutter, do_unlink=True)

    # Remesh lightly to unify tunnel rims cleanly for sculpting displacement
    rem = wall.modifiers.new("Voxel", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 2.6
    bpy.ops.object.modifier_apply(modifier=rem.name)

    displace_stone(wall, freq=0.032, amp=5.4, seed=17.0)
    ku.set_smooth_weighted(wall, crease_deg=45.0)
    ku.bake_vertex_color_masks(wall)

    return ku.export_nanite_and_proxy(
        wall,
        name=name,
        tier=1,
        material_instance="/Game/AuroraWorld/Materials/MI_Rock_Limestone",
        collision="convex",
        build_proxy=True,
        target_tris_proxy=450,
    )


def build_window_monolith(name: str = "SM_WindowMonolith") -> list[dict]:
    ku.clear_scene()
    bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=95.0, radius2=22.0, depth=260.0, location=(0.0, 0.0, 122.0))
    mono = bpy.context.active_object
    mono.name = name
    mono.scale = (1.35, 0.72, 1.0)
    ku.apply_all_transforms(mono)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=48,
        radius=36.0,
        depth=160.0,
        rotation=(math.radians(90.0), 0.0, 0.0),
        location=(0.0, 0.0, 138.0),
    )
    cutter = bpy.context.active_object
    b_mod = mono.modifiers.new("CutWindow", "BOOLEAN")
    b_mod.operation = "DIFFERENCE"
    b_mod.solver = "MANIFOLD"
    b_mod.object = cutter
    bpy.context.view_layer.objects.active = mono
    bpy.ops.object.modifier_apply(modifier=b_mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)

    rem = mono.modifiers.new("Voxel", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 2.1
    bpy.ops.object.modifier_apply(modifier=rem.name)

    displace_stone(mono, freq=0.04, amp=4.8, seed=29.0)
    ku.set_smooth_weighted(mono, crease_deg=45.0)
    ku.bake_vertex_color_masks(mono)

    return ku.export_nanite_and_proxy(
        mono,
        name=name,
        tier=1,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_LimestoneRing",
        collision="convex",
        build_proxy=True,
        target_tris_proxy=400,
    )


def build_ribbed_arch_bridge(name: str = "SM_RibbedArchBridge") -> list[dict]:
    ku.clear_scene()
    bm = bmesh.new()
    span = 180.0
    arch_h = 96.0
    segs = 96
    ring_pts = 24
    prev_ring = None

    for i in range(segs + 1):
        u = i / segs
        ang = u * math.pi
        cx = -span * 0.5 * math.cos(ang)
        cz = arch_h * math.sin(ang) - 8.0
        # Rib cross-section tapers toward crown
        rx = 11.0 * (1.15 - 0.35 * math.sin(ang))
        ry = 16.0 * (1.2 - 0.35 * math.sin(ang))
        tx = math.sin(ang)
        tz = math.cos(ang)
        tangent = Vector((tx, 0.0, tz)).normalized()
        side = Vector((0.0, 1.0, 0.0))
        normal = side.cross(tangent).normalized()

        ring = []
        for j in range(ring_pts):
            phi = (2.0 * math.pi * j) / ring_pts
            # Fluted arch ribs
            flute = 1.0 + 0.08 * math.cos(phi * 6.0)
            offset = normal * (rx * flute * math.cos(phi)) + side * (ry * flute * math.sin(phi))
            ring.append(bm.verts.new(Vector((cx, 0.0, cz)) + offset))
        if prev_ring is not None:
            for j in range(ring_pts):
                jn = (j + 1) % ring_pts
                bm.faces.new((prev_ring[j], ring[j], ring[jn], prev_ring[jn]))
        prev_ring = ring

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    arch = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(arch)
    displace_stone(arch, freq=0.055, amp=1.8, seed=41.0)
    ku.set_smooth_weighted(arch, crease_deg=42.0)
    ku.bake_vertex_color_masks(arch)

    return ku.export_nanite_and_proxy(
        arch,
        name=name,
        tier=1,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_LimestoneRing",
        collision="convex",
        build_proxy=True,
        target_tris_proxy=380,
    )


def build_aurora_citadel_hub(name: str = "SM_AuroraCitadel_Hub") -> list[dict]:
    ku.clear_scene()
    parts: list[bpy.types.Object] = []

    # Outer concentric floating saucer rings (hovering above plateau at Z = +140..+165m)
    for r_maj, r_min, z_off, segs in [(115.0, 11.5, 148.0, 128), (74.0, 8.2, 158.0, 96), (34.0, 6.0, 172.0, 72)]:
        bpy.ops.mesh.primitive_torus_add(
            major_radius=r_maj,
            minor_radius=r_min,
            major_segments=segs,
            minor_segments=32,
            location=(0.0, 0.0, z_off),
        )
        o = bpy.context.active_object
        o.scale = (1.0, 1.0, 0.58)
        ku.apply_all_transforms(o)
        parts.append(o)

    # Central spire needle + dome
    bpy.ops.mesh.primitive_cone_add(vertices=48, radius1=24.0, radius2=2.2, depth=135.0, location=(0.0, 0.0, 185.0))
    parts.append(bpy.context.active_object)

    # 6 sweeping arched support pylons grounding onto CitadelPlateau (+95m..+148m)
    for k in range(6):
        ang = (2.0 * math.pi * k) / 6.0
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(math.cos(ang) * 96.0, math.sin(ang) * 96.0, 118.0))
        pylon = bpy.context.active_object
        pylon.scale = (10.0, 26.0, 68.0)
        pylon.rotation_euler = (0.0, math.radians(-22.0), ang)
        ku.apply_all_transforms(pylon)
        parts.append(pylon)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    citadel = bpy.context.view_layer.objects.active
    citadel.name = name

    bev = citadel.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.65
    bev.segments = 2
    bpy.ops.object.modifier_apply(modifier=bev.name)

    ku.set_smooth_weighted(citadel, crease_deg=36.0)

    def citadel_emissive(co: Vector, n: Vector) -> float:
        r = math.hypot(co.x, co.y)
        # Light up thin horizontal rim bands on outer & middle rings + spire tip
        if co.z > 240.0:
            return 1.0
        if (abs(r - 125.0) < 2.2 or abs(r - 81.0) < 1.8) and abs(n.z) < 0.38:
            return 1.0
        return 0.0

    ku.bake_vertex_color_masks(citadel, emissive_mask_fn=citadel_emissive)

    return ku.export_nanite_and_proxy(
        citadel,
        name=name,
        tier=1,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_CitadelWhite",
        collision="convex",
        build_proxy=True,
        target_tris_proxy=450,
    )


def build_sanctuary_pavilion(name: str = "SM_SanctuaryPavilion") -> list[dict]:
    ku.clear_scene()
    parts: list[bpy.types.Object] = []

    # Stepped circular classical plinth
    for idx, (r, h, z) in enumerate([(22.0, 2.2, 0.8), (19.0, 1.8, 2.6), (16.2, 1.4, 4.0)]):
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=h, location=(0.0, 0.0, z))
        parts.append(bpy.context.active_object)

    # 12 classical columns
    for k in range(12):
        ang = (2.0 * math.pi * k) / 12.0
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24,
            radius=0.85,
            depth=13.5,
            location=(math.cos(ang) * 14.0, math.sin(ang) * 14.0, 11.4),
        )
        parts.append(bpy.context.active_object)

    # Cornice ring + ribbed dome
    bpy.ops.mesh.primitive_torus_add(major_radius=14.5, minor_radius=1.6, major_segments=48, minor_segments=16, location=(0.0, 0.0, 18.6))
    parts.append(bpy.context.active_object)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=13.4, location=(0.0, 0.0, 19.2))
    dome = bpy.context.active_object
    dome.scale = (1.0, 1.0, 0.65)
    ku.apply_all_transforms(dome)
    parts.append(dome)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    pav = bpy.context.view_layer.objects.active
    pav.name = name

    ku.set_smooth_weighted(pav, crease_deg=35.0)
    ku.bake_vertex_color_masks(pav, emissive_mask_fn=lambda co, n: 0.7 if (17.8 < co.z < 19.4 and abs(n.z) < 0.3) else 0.0)

    return ku.export_nanite_and_proxy(
        pav,
        name=name,
        tier=2,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_CitadelWhite",
        collision="convex",
        build_proxy=False,
    )


def build_horizon_ring_sky_proxy(name: str = "SM_HorizonRing_SkyProxy") -> list[dict]:
    ku.clear_scene()
    # Colossal planetary arc sweeping across northern sky (used by BP_HorizonRingBackdrop)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=6800.0,
        minor_radius=240.0,
        major_segments=120,
        minor_segments=18,
        rotation=(math.radians(74.0), math.radians(12.0), 0.0),
        location=(0.0, 0.0, -1400.0),
    )
    ring = bpy.context.active_object
    ring.name = name
    ku.apply_all_transforms(ring)
    ku.set_smooth_weighted(ring, crease_deg=45.0)
    ku.bake_vertex_color_masks(ring)

    return ku.export_nanite_and_proxy(
        ring,
        name=name,
        tier=0,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_LimestoneRing",
        collision="none",
        build_proxy=False,
    )


def build_starship(name: str, length: float, width: float) -> list[dict]:
    ku.clear_scene()
    parts: list[bpy.types.Object] = []

    # Sleek delta fuselage
    bpy.ops.mesh.primitive_cone_add(
        vertices=16,
        radius1=width * 0.28,
        radius2=0.4,
        depth=length,
        rotation=(0.0, math.radians(90.0), 0.0),
        location=(0.0, 0.0, 0.0),
    )
    hull = bpy.context.active_object
    hull.scale = (1.0, 1.0, 0.42)
    ku.apply_all_transforms(hull)
    parts.append(hull)

    # Swept wings
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(-length * 0.14, 0.0, -0.3))
    wings = bpy.context.active_object
    wings.scale = (length * 0.44, width, 0.65)
    ku.apply_all_transforms(wings)
    parts.append(wings)

    # Twin thruster nacelles
    for side in (-1.0, 1.0):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=16,
            radius=width * 0.09,
            depth=length * 0.42,
            rotation=(0.0, math.radians(90.0), 0.0),
            location=(-length * 0.34, side * width * 0.22, 0.25),
        )
        parts.append(bpy.context.active_object)

    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    ship = bpy.context.view_layer.objects.active
    ship.name = name

    bev = ship.modifiers.new("Bevel", "BEVEL")
    bev.width = 0.22
    bev.segments = 2
    bpy.ops.object.modifier_apply(modifier=bev.name)

    ku.set_smooth_weighted(ship, crease_deg=35.0)
    ku.bake_vertex_color_masks(ship, emissive_mask_fn=lambda co, n: 1.0 if (co.x < -length * 0.50 and n.x < -0.5) else 0.0)

    return ku.export_nanite_and_proxy(
        ship,
        name=name,
        tier=2,
        material_instance="/Game/AuroraWorld/Materials/MI_Mega_Starship",
        collision="none",
        build_proxy=False,
    )


def main() -> None:
    print("=== Building UE 5.8 Hero Nanite Megastructures & Starships ===")
    entries: list[dict] = []
    entries.extend(build_genesis_ring("SM_GenesisRing_A", major_r=115.0, minor_r=17.0, seed=1))
    entries.extend(build_genesis_ring("SM_GenesisRing_B", major_r=86.0, minor_r=13.5, seed=2))
    entries.extend(build_titan_wall_arch("SM_TitanWallArch"))
    entries.extend(build_window_monolith("SM_WindowMonolith"))
    entries.extend(build_ribbed_arch_bridge("SM_RibbedArchBridge"))
    entries.extend(build_aurora_citadel_hub("SM_AuroraCitadel_Hub"))
    entries.extend(build_sanctuary_pavilion("SM_SanctuaryPavilion"))
    entries.extend(build_horizon_ring_sky_proxy("SM_HorizonRing_SkyProxy"))
    entries.extend(build_starship("SM_Starship_Scout", length=18.0, width=14.0))
    entries.extend(build_starship("SM_Starship_Cruiser", length=48.0, width=28.0))
    ku.register_manifest_meshes(entries)
    print(f"=== Completed {len(entries)} megastructure/proxy exports ===")


if __name__ == "__main__":
    main()
