"""
Blender 5.3 Generator for Tier 1 Modular Nanite Biome Tiles & Tier 0 Horizon Proxies.
Also converts cached Poly Haven CC0 photogrammetry boulders into clean UE-ready GLBs.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Callable

import bmesh
import bpy
from mathutils import Vector, noise

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_utils as ku  # noqa: E402


def build_polar_island(
    name: str,
    radius_m: float,
    rings: int,
    sectors: int,
    height_fn: Callable[[float, float, float, float], float],
    material_instance: str,
    seed: int = 1,
) -> list[dict]:
    ku.clear_scene()
    bm = bmesh.new()

    center_z = height_fn(0.0, 0.0, 0.0, 0.0)
    center_v = bm.verts.new((0.0, 0.0, center_z))

    ring_verts: list[list[bmesh.types.BMVert]] = []
    for r_i in range(1, rings + 1):
        t = r_i / rings
        # Concentrate detail slightly toward outer cliff rims and mid-slopes
        r = radius_m * (t ** 0.92)
        row: list[bmesh.types.BMVert] = []
        for s_i in range(sectors):
            ang = (2.0 * math.pi * s_i) / sectors
            # Organic coastline radial warp
            coast_warp = 1.0 + 0.16 * ku.fractal_fbm(
                Vector((math.cos(ang) * 1.8 + seed * 7.1, math.sin(ang) * 1.8 - seed * 3.3, seed * 0.7)),
                octaves=3,
            )
            rr = r * coast_warp
            x = rr * math.cos(ang)
            y = rr * math.sin(ang)
            z = height_fn(x, y, t, ang)
            # Taper coastline cleanly below sea level near outer edge
            if t > 0.86:
                blend = (t - 0.86) / 0.14
                z = z * (1.0 - blend) + (-2.4) * blend
            row.append(bm.verts.new((x, y, z)))
        ring_verts.append(row)

    # Center fan
    first_ring = ring_verts[0]
    for s_i in range(sectors):
        s_next = (s_i + 1) % sectors
        bm.faces.new((center_v, first_ring[s_i], first_ring[s_next]))

    # Concentric quad rings
    for r_i in range(len(ring_verts) - 1):
        cur = ring_verts[r_i]
        nxt = ring_verts[r_i + 1]
        for s_i in range(sectors):
            s_next = (s_i + 1) % sectors
            bm.faces.new((cur[s_i], nxt[s_i], nxt[s_next], cur[s_next]))

    ku.add_water_skirt(bm, skirt_z=-8.5, outward_expand=1.05)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    ku.set_smooth_weighted(obj, crease_deg=48.0)
    ku.bake_vertex_color_masks(obj)

    return ku.export_nanite_and_proxy(
        obj,
        name=name,
        tier=1,
        material_instance=material_instance,
        collision="convex",
        build_proxy=True,
        target_tris_proxy=420,
    )


def strata_terrace(z: float, step_m: float = 11.0, sharpness: float = 0.45) -> float:
    phase = z / step_m
    terraced = (math.floor(phase) + (phase - math.floor(phase)) ** 2.2) * step_m
    return z * (1.0 - sharpness) + terraced * sharpness


def tile_specs() -> list[tuple[str, float, Callable[[float, float, float, float], float], str, int]]:
    def genesis_a(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.0085 + 3.2, y * 0.0085 - 1.7, 0.4))
        base = 24.0 * max(0.0, 1.0 - (t ** 1.75))
        # Flat meadow landing bowl near center for Spawn / Genesis Ring / Pavilion
        meadow = 20.0 * math.exp(-((t / 0.48) ** 2))
        ridge = 48.0 * ku.ridged_fbm(p * 1.4, 4) * math.sin(max(0.0, t - 0.25) * math.pi)
        detail = 9.0 * ku.fractal_fbm(p * 3.8, 4)
        return strata_terrace(max(base, meadow) + ridge + detail, step_m=8.0, sharpness=0.25)

    def genesis_b(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.009 - 4.1, y * 0.009 + 2.9, 1.2))
        twin = 58.0 * (0.5 + 0.5 * math.cos(ang * 2.0 + 0.6)) * math.sin(t * math.pi)
        meadow = 18.0 * math.exp(-((t / 0.55) ** 2))
        detail = 14.0 * ku.fractal_fbm(p * 2.4, 4)
        return strata_terrace(meadow + twin + detail, step_m=9.5, sharpness=0.3)

    def skywell_caldera(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.011 + 8.4, y * 0.011 + 1.1, 2.3))
        # Horseshoe rim peaking around t=0.68, open lagoon mouth toward +Y (ang ~ pi/2)
        mouth_gap = 1.0 - 0.85 * math.exp(-(((math.atan2(math.sin(ang - 1.57), math.cos(ang - 1.57))) / 0.52) ** 2))
        ring_wall = 142.0 * math.exp(-(((t - 0.64) / 0.22) ** 2)) * mouth_gap
        lagoon = -1.8 * math.exp(-((t / 0.35) ** 2))
        crags = 24.0 * ku.ridged_fbm(p * 2.1, 4) * min(1.0, t * 1.5)
        return strata_terrace(lagoon + ring_wall + crags, step_m=12.0, sharpness=0.45)

    def basalt_fjord_a(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.012 - 9.1, y * 0.012 + 5.2, 3.1))
        # Sheer faceted columnar basalt ridge along one side
        ridge_mask = math.exp(-(((y * 0.0055) + 0.15 * math.sin(x * 0.014)) ** 2))
        cliff = 175.0 * ridge_mask * max(0.0, 1.0 - (t ** 2.2))
        # Columnar vertical rib striations
        cols = 14.0 * abs(noise.noise(Vector((x * 0.055, y * 0.055, 0.2))))
        return strata_terrace(cliff + cols + 18.0 * ku.ridged_fbm(p * 2.5, 4), step_m=10.5, sharpness=0.52)

    def basalt_fjord_b(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.011 + 2.7, y * 0.011 - 8.4, 4.7))
        # Twin sea stacks flanking an open navigable channel along X
        lobe_a = math.exp(-(((x - 95.0) ** 2 + (y - 35.0) ** 2) / (92.0 ** 2)))
        lobe_b = math.exp(-(((x + 95.0) ** 2 + (y + 30.0) ** 2) / (88.0 ** 2)))
        stacks = 185.0 * (lobe_a + 0.88 * lobe_b)
        crags = 22.0 * ku.ridged_fbm(p * 2.7, 4) * (lobe_a + lobe_b)
        return strata_terrace(stacks + crags - 2.0 * (1.0 - min(1.0, lobe_a + lobe_b)), step_m=9.0, sharpness=0.55)

    def glacial_spire_a(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.010 + 11.0, y * 0.010 + 7.2, 5.5))
        cone = 265.0 * ((1.0 - min(1.0, t)) ** 1.45)
        ridges = 62.0 * ku.ridged_fbm(p * 1.8, 5) * (1.0 - 0.5 * t)
        fin = 26.0 * abs(math.cos(ang * 3.0 + 0.8 * ku.fractal_fbm(p, 2))) * math.sin(t * math.pi)
        return strata_terrace(cone + ridges + fin, step_m=14.0, sharpness=0.22)

    def glacial_spire_b(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.011 - 6.3, y * 0.011 - 4.9, 6.2))
        peak1 = 215.0 * math.exp(-(((x - 65.0) ** 2 + y ** 2) / (115.0 ** 2)))
        peak2 = 165.0 * math.exp(-(((x + 80.0) ** 2 + (y - 40.0) ** 2) / (105.0 ** 2)))
        ridges = 44.0 * ku.ridged_fbm(p * 2.2, 4) * (1.0 - 0.35 * t)
        return strata_terrace(peak1 + peak2 + ridges, step_m=11.0, sharpness=0.25)

    def basalt_mesa(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.012 + 14.5, y * 0.012 - 9.2, 7.1))
        # Flat-topped volcanic stepped mesa
        plateau = 96.0 / (1.0 + math.exp((t - 0.56) * 14.0))
        step2 = 22.0 / (1.0 + math.exp((t - 0.78) * 16.0))
        detail = 11.0 * ku.ridged_fbm(p * 2.6, 4) * (1.0 - math.exp(-((t / 0.25) ** 2)))
        return strata_terrace(plateau + step2 + detail, step_m=13.0, sharpness=0.6)

    def citadel_plateau(x: float, y: float, t: float, ang: float) -> float:
        p = Vector((x * 0.009 - 12.1, y * 0.009 + 11.4, 8.3))
        # Broad circular elevated cliff plateau at +110m for Aurora Citadel Hub
        crown = 110.0 / (1.0 + math.exp((t - 0.62) * 13.0))
        rim_crags = 16.0 * ku.ridged_fbm(p * 2.4, 4) * max(0.0, t - 0.45)
        return strata_terrace(crown + rim_crags, step_m=11.0, sharpness=0.4)

    return [
        ("SM_Tile_GenesisIsland_A", 225.0, genesis_a, "/Game/AuroraWorld/Materials/MI_Rock_Limestone", 11),
        ("SM_Tile_GenesisIsland_B", 220.0, genesis_b, "/Game/AuroraWorld/Materials/MI_Rock_Limestone", 22),
        ("SM_Tile_SkywellCaldera", 230.0, skywell_caldera, "/Game/AuroraWorld/Materials/MI_Rock_Basalt", 33),
        ("SM_Tile_BasaltFjord_A", 230.0, basalt_fjord_a, "/Game/AuroraWorld/Materials/MI_Rock_Basalt", 44),
        ("SM_Tile_BasaltFjord_B", 225.0, basalt_fjord_b, "/Game/AuroraWorld/Materials/MI_Rock_Basalt", 55),
        ("SM_Tile_GlacialSpire_A", 235.0, glacial_spire_a, "/Game/AuroraWorld/Materials/MI_Rock_Glacial", 66),
        ("SM_Tile_GlacialSpire_B", 230.0, glacial_spire_b, "/Game/AuroraWorld/Materials/MI_Rock_Glacial", 77),
        ("SM_Tile_BasaltMesa", 215.0, basalt_mesa, "/Game/AuroraWorld/Materials/MI_Rock_Basalt", 88),
        ("SM_Tile_CitadelPlateau", 235.0, citadel_plateau, "/Game/AuroraWorld/Materials/MI_Rock_Basalt", 99),
    ]


def convert_cached_photogrammetry_models() -> list[dict]:
    if not ku.MANIFEST_PATH.exists():
        return []
    manifest = json.loads(ku.MANIFEST_PATH.read_text(encoding="utf-8"))
    cached = manifest.get("cached_cc0_models", [])
    entries: list[dict] = []

    alias_to_ue = {
        "ph_boulder_01": ("SM_Boulder_CC0_Dry", "/Game/AuroraWorld/Materials/MI_Rock_Basalt"),
        "ph_rock_moss_set_01": ("SM_Boulder_CC0_Moss", "/Game/AuroraWorld/Materials/MI_Rock_Limestone"),
        "ph_coastal_cliff_01": ("SM_CoastalCliff_CC0", "/Game/AuroraWorld/Materials/MI_Rock_Basalt"),
    }

    for item in cached:
        alias = item["alias"]
        gltf_path = Path(item["gltf_path"])
        if alias not in alias_to_ue or not gltf_path.exists():
            continue
        ue_name, mat_inst = alias_to_ue[alias]
        ku.clear_scene()
        bpy.ops.import_scene.gltf(filepath=str(gltf_path))
        mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
        if not mesh_objs:
            continue
        bpy.ops.object.select_all(action="DESELECT")
        for o in mesh_objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = mesh_objs[0]
        if len(mesh_objs) > 1:
            bpy.ops.object.join()
        obj = bpy.context.view_layer.objects.active
        obj.name = ue_name
        # Scale up natural boulders modestly for kilometer-scale vistas (2.5x)
        scale_factor = 3.2 if "Cliff" in ue_name else 2.2
        obj.scale = (scale_factor, scale_factor, scale_factor)
        ku.apply_all_transforms(obj)
        ku.set_smooth_weighted(obj, crease_deg=45.0)
        ku.bake_vertex_color_masks(obj)
        entries.extend(
            ku.export_nanite_and_proxy(
                obj,
                name=ue_name,
                tier=2,
                material_instance=mat_inst,
                collision="convex",
                build_proxy=False,
            )
        )
    return entries


def main() -> None:
    print("=== Building UE 5.8 Tier 1 Nanite Biome Tiles & Tier 0 Proxies ===")
    all_entries: list[dict] = []
    # 110 rings x 192 sectors -> ~42k tris per Nanite tile (fast export, sharp strata)
    for name, radius, fn, mat_inst, seed in tile_specs():
        all_entries.extend(build_polar_island(name, radius, rings=110, sectors=192, height_fn=fn, material_instance=mat_inst, seed=seed))

    all_entries.extend(convert_cached_photogrammetry_models())
    ku.register_manifest_meshes(all_entries)
    print(f"=== Completed {len(all_entries)} tile/proxy/boulder exports ===")


if __name__ == "__main__":
    main()
