"""
Blender 5.3 -> Unreal Engine 5.8 Interchange Asset Bridge (RTX 4050 Workflow).
Exports Aurora Passage V3 sculpted GLBs + converts 2K WebP PBR maps to crisp PNGs +
stages 32-bit HDRIs directly into E:\\UnrealProjects\\AuroraWorldUE5\\ImportFromBlender\\
ready for 1-click UE 5.8 Interchange / unreal-mcp import!
"""

import os
import shutil
import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
V3_DIR = os.path.join(ROOT, "public", "assets", "v3")
UE_IMPORT = r"E:\UnrealProjects\AuroraWorldUE5\ImportFromBlender"


def ensure_dirs():
    for sub in ("Models", "Textures", "HDRI"):
        os.makedirs(os.path.join(UE_IMPORT, sub), exist_ok=True)


def stage_models_and_hdri():
    for sub, src_sub in (("Models", "models"), ("HDRI", "hdri")):
        src_dir = os.path.join(V3_DIR, src_sub)
        dst_dir = os.path.join(UE_IMPORT, sub)
        if not os.path.isdir(src_dir):
            continue
        for fname in sorted(os.listdir(src_dir)):
            if fname.endswith((".glb", ".hdr", ".exr")):
                shutil.copy2(os.path.join(src_dir, fname), os.path.join(dst_dir, fname))
                print(f"  [STAGED] {sub}/{fname}")


def convert_webp_textures_to_png():
    """UE 5.8 Interchange imports PNG/EXR natively with linear/sRGB metadata intact."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.view_settings.view_transform = "Raw"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"

    src_dir = os.path.join(V3_DIR, "textures")
    dst_dir = os.path.join(UE_IMPORT, "Textures")
    for fname in sorted(os.listdir(src_dir)):
        if not fname.endswith(".webp"):
            continue
        src = os.path.join(src_dir, fname)
        dst = os.path.join(dst_dir, fname[:-5] + ".png")
        img = bpy.data.images.load(src, check_existing=False)
        img.colorspace_settings.name = "Non-Color"
        img.save_render(dst, scene=scene)
        bpy.data.images.remove(img)
        print(f"  [PNG] Textures/{os.path.basename(dst)}")


def main():
    print("=== Staging Aurora Passage V3 Assets -> UE 5.8 Interchange ===")
    ensure_dirs()
    stage_models_and_hdri()
    convert_webp_textures_to_png()
    print(f"=== Done! Staged cleanly in {UE_IMPORT} ===")


if __name__ == "__main__":
    main()
