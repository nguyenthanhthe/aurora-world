"""
Blender 5.3 Generator for Opaque Nanite Foliage & Ground Scatter Kit (UE 5.8).

Opaque geometric foliage avoids masked alpha overdraw, enabling fast Nanite + VSM
rendering on RTX 4050 6 GB VRAM and providing an immediate deterministic fallback
if UE 5.8 experimental ProceduralVegetationEditor fails PIE smoke tests.
"""

from __future__ import annotations

import math
import random
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_utils as ku  # noqa: E402


def build_conifer(name: str, height_m: float, base_radius_m: float, tiers: int, seed: int) -> list[dict]:
    ku.clear_scene()
    rng = random.Random(seed)
    bm = bmesh.new()

    # Tapered trunk
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=10,
        radius1=0.45,
        radius2=0.08,
        depth=height_m * 0.92,
        matrix=Matrix.Translation((0.0, 0.0, height_m * 0.46)),
    )

    # Layered sculpted conical bough tiers with radial irregularity
    for i in range(tiers):
        u = i / max(1, tiers - 1)
        z = height_m * (0.20 + 0.74 * u)
        r = base_radius_m * (1.0 - 0.80 * u) * rng.uniform(0.92, 1.08)
        d = (height_m / tiers) * 1.45
        mat = Matrix.Translation((rng.uniform(-0.18, 0.18), rng.uniform(-0.18, 0.18), z)) @ Matrix.Rotation(
            rng.uniform(0, 6.28), 4, "Z"
        )
        res = bmesh.ops.create_cone(
            bm,
            cap_ends=True,
            cap_tris=True,
            segments=18,
            radius1=r,
            radius2=0.05,
            depth=d,
            matrix=mat,
        )
        for v in res["verts"]:
            if v.co.z < z:
                ang = math.atan2(v.co.y, v.co.x)
                v.co.x += 0.24 * r * math.cos(ang * 5.0 + i)
                v.co.y += 0.24 * r * math.sin(ang * 5.0 + i)
                v.co.z -= 0.18 * d * abs(math.sin(ang * 4.0))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    tree = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(tree)
    ku.set_smooth_weighted(tree, crease_deg=48.0)
    # Encode trunk mask in A (0 = foliage, 1 = bark/trunk)
    ku.bake_vertex_color_masks(tree, emissive_mask_fn=lambda co, n: 1.0 if math.hypot(co.x, co.y) < 0.50 and co.z < height_m * 0.35 else 0.0)

    return ku.export_nanite_and_proxy(
        tree,
        name=name,
        tier=2,
        material_instance="/Game/AuroraWorld/Materials/MI_Foliage_Pine",
        collision="convex",
        build_proxy=False,
    )


def build_umbrella_tree(name: str = "SM_UmbrellaTree_A", seed: int = 101) -> list[dict]:
    ku.clear_scene()
    rng = random.Random(seed)
    bm = bmesh.new()

    # Main trunk + 3 spreading limbs
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        segments=12,
        radius1=0.65,
        radius2=0.25,
        depth=8.5,
        matrix=Matrix.Translation((0.0, 0.0, 4.25)),
    )
    canopy_centers = [(0.0, 0.0, 10.6, 5.4), (3.4, 1.8, 9.4, 3.8), (-3.2, 2.0, 9.2, 3.6), (0.2, -3.5, 9.5, 3.9)]
    for cx, cy, cz, cr in canopy_centers:
        res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=cr)
        for v in res["verts"]:
            v.co.z *= 0.44
            v.co.x += cx + rng.uniform(-0.25, 0.25)
            v.co.y += cy + rng.uniform(-0.25, 0.25)
            v.co.z += cz

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    tree = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(tree)
    ku.set_smooth_weighted(tree, crease_deg=48.0)
    ku.bake_vertex_color_masks(tree, emissive_mask_fn=lambda co, n: 1.0 if co.z < 7.2 else 0.0)

    return ku.export_nanite_and_proxy(
        tree,
        name=name,
        tier=2,
        material_instance="/Game/AuroraWorld/Materials/MI_Foliage_Umbrella",
        collision="convex",
        build_proxy=False,
    )


def build_ground_tuft(name: str, is_flower: bool, seed: int) -> list[dict]:
    ku.clear_scene()
    rng = random.Random(seed)
    bm = bmesh.new()

    blade_count = 14 if is_flower else 18
    for i in range(blade_count):
        ang = (2.0 * math.pi * i) / blade_count + rng.uniform(-0.2, 0.2)
        dist = rng.uniform(0.05, 0.42)
        h = rng.uniform(0.32, 0.72)
        bx, by = dist * math.cos(ang), dist * math.sin(ang)
        lean = rng.uniform(0.08, 0.28)
        w = 0.045
        nx, ny = -math.sin(ang) * w, math.cos(ang) * w
        v0 = bm.verts.new((bx - nx, by - ny, -0.05))
        v1 = bm.verts.new((bx + nx, by + ny, -0.05))
        v2 = bm.verts.new((bx + nx * 0.4 + lean * math.cos(ang), by + ny * 0.4 + lean * math.sin(ang), h * 0.65))
        v3 = bm.verts.new((bx - nx * 0.4 + lean * math.cos(ang), by - ny * 0.4 + lean * math.sin(ang), h * 0.65))
        v4 = bm.verts.new((bx + lean * 1.45 * math.cos(ang), by + lean * 1.45 * math.sin(ang), h))
        bm.faces.new((v0, v1, v2, v3))
        bm.faces.new((v3, v2, v4))
        if is_flower and i % 3 == 0:
            res = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.065)
            for v in res["verts"]:
                v.co += Vector((bx + lean * 1.45 * math.cos(ang), by + lean * 1.45 * math.sin(ang), h + 0.02))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    tuft = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(tuft)
    ku.set_smooth_weighted(tuft, crease_deg=60.0)
    ku.bake_vertex_color_masks(tuft, emissive_mask_fn=lambda co, n: 1.0 if (is_flower and co.z > 0.48) else 0.0)

    mat = "/Game/AuroraWorld/Materials/MI_Foliage_Wildflower" if is_flower else "/Game/AuroraWorld/Materials/MI_Foliage_Grass"
    return ku.export_nanite_and_proxy(
        tuft,
        name=name,
        tier=3,
        material_instance=mat,
        collision="none",
        build_proxy=False,
    )


def main() -> None:
    print("=== Building UE 5.8 Opaque Nanite Foliage & Ground Scatter Kit ===")
    entries: list[dict] = []
    entries.extend(build_conifer("SM_Pine_A", height_m=18.0, base_radius_m=4.6, tiers=8, seed=1))
    entries.extend(build_conifer("SM_Pine_B", height_m=13.5, base_radius_m=3.8, tiers=7, seed=2))
    entries.extend(build_umbrella_tree("SM_UmbrellaTree_A", seed=101))
    entries.extend(build_ground_tuft("SM_WildflowerClump", is_flower=True, seed=201))
    entries.extend(build_ground_tuft("SM_AlpineGrassTuft", is_flower=False, seed=202))
    ku.register_manifest_meshes(entries)
    print(f"=== Completed {len(entries)} foliage exports ===")


if __name__ == "__main__":
    main()
