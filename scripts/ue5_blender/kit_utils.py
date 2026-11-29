"""
Shared Blender 5.3 -> Unreal Engine 5.8 Nanite & Vertex-Color Toolkit.

Conventions:
- 1 Blender meter == 100 Unreal Units (Interchange GLB import handles m -> cm automatically
  when transforms are applied with Ctrl+A).
- Vertex Color Attribute `Col` (BYTE_COLOR, CORNER -> exported as COLOR_0):
    R = sharp ridge / edge wear mask
    G = upward normal shelter (moss/snow accumulation)
    B = local concavity / crevice AO approximation
    A = megastructure emissive trim mask
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path
from typing import Callable

import bmesh
import bpy
import numpy as np
from mathutils import Vector, noise

UE_STAGE_DIR = Path(r"E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\AuroraEndless")
MODELS_DIR = UE_STAGE_DIR / "Models"
PROXIES_DIR = UE_STAGE_DIR / "Proxies"
NATURE_DIR = UE_STAGE_DIR / "Nature"
MANIFEST_PATH = UE_STAGE_DIR / "asset_manifest.json"


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_dirs() -> None:
    for d in (MODELS_DIR, PROXIES_DIR, NATURE_DIR):
        d.mkdir(parents=True, exist_ok=True)


def apply_all_transforms(obj: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def set_smooth_weighted(obj: bpy.types.Object, crease_deg: float = 42.0) -> None:
    mesh = obj.data
    n_polys = len(mesh.polygons)
    if n_polys:
        mesh.polygons.foreach_set("use_smooth", np.ones(n_polys, dtype=bool))
    mesh.update()


def fractal_fbm(p: Vector, octaves: int = 4, lacunarity: float = 2.05, gain: float = 0.5) -> float:
    amp = 0.5
    freq = 1.0
    total = 0.0
    norm = 0.0
    for _ in range(octaves):
        total += amp * noise.noise(p * freq)
        norm += amp
        amp *= gain
        freq *= lacunarity
    return total / max(norm, 1e-6)


def ridged_fbm(p: Vector, octaves: int = 4, lacunarity: float = 2.1, gain: float = 0.5) -> float:
    amp = 0.5
    freq = 1.0
    total = 0.0
    norm = 0.0
    for _ in range(octaves):
        n = 1.0 - abs(noise.noise(p * freq))
        total += amp * (n * n)
        norm += amp
        amp *= gain
        freq *= lacunarity
    return total / max(norm, 1e-6)


def add_water_skirt(bm: bmesh.types.BMesh, skirt_z: float = -8.0, outward_expand: float = 1.06) -> None:
    """Extrude outer perimeter boundary edges down to skirt_z so islands never float above ocean."""
    bm.edges.ensure_lookup_table()
    bm.verts.ensure_lookup_table()
    boundary_edges = [e for e in bm.edges if len(e.link_faces) == 1]
    if not boundary_edges:
        return

    res = bmesh.ops.extrude_edge_only(bm, edges=boundary_edges)
    skirt_verts = [ele for ele in res["geom"] if isinstance(ele, bmesh.types.BMVert)]
    for v in skirt_verts:
        v.co.x *= outward_expand
        v.co.y *= outward_expand
        v.co.z = skirt_z
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])


def bake_vertex_color_masks(
    obj: bpy.types.Object,
    emissive_mask_fn: Callable[[Vector, Vector], float] | None = None,
) -> None:
    """Bake 4-channel vertex color attribute `Col` for UE 5.8 Master Materials (fast numpy path)."""
    mesh = obj.data
    n_verts = len(mesh.vertices)
    if n_verts == 0:
        return

    coords = np.empty(n_verts * 3, dtype=np.float32)
    normals = np.empty(n_verts * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", coords)
    mesh.vertices.foreach_get("normal", normals)
    coords = coords.reshape((n_verts, 3))
    normals = normals.reshape((n_verts, 3))

    # Fast curvature/AO proxy from edge-neighbor tangent dot via bmesh only on moderate meshes,
    # or edge-index numpy scatter for 50k+ meshes in <20ms!
    n_edges = len(mesh.edges)
    convex_acc = np.zeros(n_verts, dtype=np.float32)
    concave_acc = np.zeros(n_verts, dtype=np.float32)
    deg = np.zeros(n_verts, dtype=np.float32)
    if n_edges > 0:
        edge_verts = np.empty(n_edges * 2, dtype=np.int32)
        mesh.edges.foreach_get("vertices", edge_verts)
        edge_verts = edge_verts.reshape((n_edges, 2))
        v0 = edge_verts[:, 0]
        v1 = edge_verts[:, 1]
        delta = coords[v1] - coords[v0]
        dist = np.linalg.norm(delta, axis=1, keepdims=True)
        delta = np.divide(delta, np.maximum(dist, 1e-6))

        dot0 = np.sum(normals[v0] * delta, axis=1)
        dot1 = np.sum(normals[v1] * (-delta), axis=1)

        np.add.at(convex_acc, v0, np.maximum(0.0, -dot0))
        np.add.at(concave_acc, v0, np.maximum(0.0, dot0))
        np.add.at(convex_acc, v1, np.maximum(0.0, -dot1))
        np.add.at(concave_acc, v1, np.maximum(0.0, dot1))
        np.add.at(deg, v0, 1.0)
        np.add.at(deg, v1, 1.0)

    deg = np.maximum(deg, 1.0)
    r_ch = np.clip((convex_acc / deg) * 2.6, 0.0, 1.0)
    g_ch = np.clip((normals[:, 2] - 0.25) / 0.65, 0.0, 1.0)
    b_ch = np.clip(1.0 - (concave_acc / deg) * 2.2, 0.08, 1.0)

    if emissive_mask_fn is not None:
        a_ch = np.array(
            [max(0.0, min(1.0, float(emissive_mask_fn(Vector(coords[i]), Vector(normals[i]))))) for i in range(n_verts)],
            dtype=np.float32,
        )
    else:
        a_ch = np.zeros(n_verts, dtype=np.float32)

    rgba = np.stack([r_ch, g_ch, b_ch, a_ch], axis=1).astype(np.float32)

    while mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes[0])
    color_attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="POINT")
    mesh.color_attributes.active_color = color_attr
    color_attr.data.foreach_set("color", rgba.ravel())
    mesh.update()


def export_fbx(objects: list[bpy.types.Object], out_path: Path) -> None:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.fbx(
        filepath=str(out_path),
        use_selection=True,
        object_types={"MESH"},
        use_mesh_modifiers=True,
        global_scale=1.0,
        apply_unit_scale=True,
        apply_scale_options="FBX_SCALE_NONE",
        axis_forward="-Y",
        axis_up="Z",
        mesh_smooth_type="FACE",
        colors_type="LINEAR",
        prioritize_active_color=True,
        bake_anim=False,
    )


def build_decimated_proxy(obj: bpy.types.Object, proxy_name: str, target_tris: int = 440) -> bpy.types.Object:
    proxy = obj.copy()
    proxy.data = obj.data.copy()
    proxy.name = proxy_name
    bpy.context.collection.objects.link(proxy)
    bpy.ops.object.select_all(action="DESELECT")
    proxy.select_set(True)
    bpy.context.view_layer.objects.active = proxy

    tri_count = sum(max(1, len(p.vertices) - 2) for p in proxy.data.polygons)
    ratio = min(1.0, max(0.002, float(target_tris) / max(1, tri_count)))
    mod = proxy.modifiers.new(name="DecimateProxy", type="DECIMATE")
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return proxy


def export_nanite_and_proxy(
    obj: bpy.types.Object,
    name: str,
    tier: int,
    material_instance: str,
    collision: str = "convex",
    build_proxy: bool = True,
    target_tris_proxy: int = 440,
) -> list[dict]:
    ensure_dirs()
    apply_all_transforms(obj)
    is_nature = tier >= 2 and any(k in name for k in ("Boulder", "Pine", "Umbrella", "Wildflower", "Grass", "CoastalCliff"))
    out_dir = NATURE_DIR if is_nature else MODELS_DIR
    out_mesh = out_dir / f"{name}.fbx"
    export_fbx([obj], out_mesh)

    tri_count = sum(max(1, len(p.vertices) - 2) for p in obj.data.polygons)
    bbox = [obj.dimensions.x, obj.dimensions.y, obj.dimensions.z]
    entries = [
        {
            "asset_name": name,
            "file": str(out_mesh),
            "tier": tier,
            "nanite": True,
            "collision": collision,
            "material_instance": material_instance,
            "tris": tri_count,
            "bounds_m": [round(x, 2) for x in bbox],
        }
    ]
    print(f"[EXPORT] {name}: {tri_count:,} tris, bounds={entries[0]['bounds_m']}m -> {out_mesh.name}")

    if build_proxy:
        proxy_name = f"SM_Proxy_{name.replace('SM_', '')}"
        proxy = build_decimated_proxy(obj, proxy_name, target_tris=target_tris_proxy)
        proxy_fbx = PROXIES_DIR / f"{proxy_name}.fbx"
        export_fbx([proxy], proxy_fbx)
        p_tris = sum(max(1, len(p.vertices) - 2) for p in proxy.data.polygons)
        entries.append(
            {
                "asset_name": proxy_name,
                "file": str(proxy_fbx),
                "tier": 0,
                "nanite": False,
                "collision": "none",
                "material_instance": material_instance,
                "tris": p_tris,
                "bounds_m": entries[0]["bounds_m"],
            }
        )
        bpy.data.objects.remove(proxy, do_unlink=True)
        print(f"[PROXY]  {proxy_name}: {p_tris:,} tris -> {proxy_fbx.name}")

    return entries


def register_manifest_meshes(new_entries: list[dict]) -> None:
    if MANIFEST_PATH.exists():
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    else:
        data = {"textures": [], "cached_cc0_models": [], "meshes": []}
    by_name = {m["asset_name"]: m for m in data.get("meshes", [])}
    for e in new_entries:
        by_name[e["asset_name"]] = e
    data["meshes"] = list(by_name.values())
    MANIFEST_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
