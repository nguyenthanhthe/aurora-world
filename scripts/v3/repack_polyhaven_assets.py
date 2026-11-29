"""
Repacks CC0 Poly Haven photogrammetry rock_moss_set_01 into a clean, web-optimized
self-contained .glb (public/assets/v3/models/shore_rocks.glb) and transcodes the
downloaded 2K basalt/karst/moss PBR maps to crisp WebP for fast GitHub Pages loading.
"""

import os
import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE_DIR = os.path.join(ROOT, "scripts", "v3", ".polyhaven_cache")
OUT_DIR = os.path.join(ROOT, "public", "assets", "v3", "models")
TEX_DIR = os.path.join(ROOT, "public", "assets", "v3", "textures")
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def repack_shore_rocks():
    src_gltf = os.path.join(CACHE_DIR, "rock_moss_set_01", "rock_moss_set_01_1k.gltf")
    out_glb = os.path.join(OUT_DIR, "shore_rocks.glb")
    if not os.path.exists(src_gltf):
        print(f"  [warn] missing {src_gltf}")
        return

    clear_scene()
    bpy.ops.import_scene.gltf(filepath=src_gltf)
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    total_before = sum(len(m.data.polygons) for m in meshes)

    for obj in meshes:
        bpy.context.view_layer.objects.active = obj
        if len(obj.data.polygons) > 650:
            mod = obj.modifiers.new("Decimate", "DECIMATE")
            mod.ratio = min(0.45, 750.0 / max(1, len(obj.data.polygons)))
            bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()

    total_after = sum(len(m.data.polygons) for m in meshes)
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_image_format="WEBP",
        export_image_quality=84,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    size_kb = os.path.getsize(out_glb) // 1024
    print(f"  [GLB] {os.path.relpath(out_glb, ROOT)}  ({total_before:,} -> {total_after:,} polys, {size_kb:,} KB)")


def transcode_textures_to_webp():
    """Keep 2048x2048 full resolution while cutting download size ~4x via quality-85 WebP."""
    clear_scene()
    scene = bpy.context.scene
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 85
    scene.render.image_settings.color_mode = "RGB"

    for fname in sorted(os.listdir(TEX_DIR)):
        if not fname.endswith(".jpg"):
            continue
        src = os.path.join(TEX_DIR, fname)
        dst = os.path.join(TEX_DIR, fname[:-4] + ".webp")
        img = bpy.data.images.load(src, check_existing=False)
        img.colorspace_settings.name = "Non-Color"
        img.save_render(dst, scene=scene)
        bpy.data.images.remove(img)
        if os.path.exists(dst) and os.path.getsize(dst) > 10000:
            old_kb = os.path.getsize(src) // 1024
            new_kb = os.path.getsize(dst) // 1024
            os.remove(src)
            print(f"  [WEBP] {fname[:-4]}.webp  ({old_kb:,} KB -> {new_kb:,} KB)")


def main():
    print("=== Repacking Shore Rocks & Optimizing 2K PBR Maps ===")
    repack_shore_rocks()
    transcode_textures_to_webp()
    print("=== Repack & Texture Optimization Complete ===")


if __name__ == "__main__":
    main()
