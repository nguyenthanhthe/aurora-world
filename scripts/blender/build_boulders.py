"""Blender 5.3.0 Poly Haven boulder packer & Voronoi rock fallback builder (6 compact ORM WebP GLBs)."""

import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Matrix, Vector, noise

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from io_scene_gltf2.blender.com.material_helpers import (
    create_settings_group,
    get_gltf_node_name,
)
from pbr_bake_utils import (
    _bake_material_pbr_and_ao,
    _mix_rgba,
    finalize_and_export_glb,
    reset_scene,
)


def _normalize_mesh_unit_2m(mesh: bpy.types.Mesh, scale_z: float = 1.0) -> None:
    """Shift vertices so XZ center = (0,0), min.z = 0, and max(width_x, depth_y) = 2.0m."""
    if not mesh.vertices:
        return
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    cx = 0.5 * (min(xs) + max(xs))
    cy = 0.5 * (min(ys) + max(ys))
    z_min = min(zs)
    span_xy = max(max(xs) - min(xs), max(ys) - min(ys), 1e-4)
    scale = 2.0 / span_xy
    for v in mesh.vertices:
        v.co.x = (v.co.x - cx) * scale
        v.co.y = (v.co.y - cy) * scale
        v.co.z = (v.co.z - z_min) * scale * scale_z
    mesh.update()


def _downscale_and_tint_images(mat: bpy.types.Material, max_size: int = 512, tint_rgb=None) -> None:
    """Downscale textures to max_size and optionally apply RGB tint directly to Base Color pixels."""
    if not mat.use_nodes:
        return
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    base_color_imgs = set()
    if bsdf and bsdf.inputs['Base Color'].is_linked:
        src = bsdf.inputs['Base Color'].links[0].from_node
        if src.type == 'TEX_IMAGE' and src.image:
            base_color_imgs.add(src.image)

    seen = set()
    for node in nt.nodes:
        if node.type != 'TEX_IMAGE' or not node.image:
            continue
        img = node.image
        if img.name in seen:
            continue
        seen.add(img.name)

        w, h = img.size[0], img.size[1]
        if w > max_size or h > max_size:
            scale_fac = max_size / float(max(w, h))
            nw = max(64, int(round(w * scale_fac)))
            nh = max(64, int(round(h * scale_fac)))
            img.scale(nw, nh)

        if tint_rgb is not None and img in base_color_imgs:
            px = list(img.pixels)
            tr, tg, tb = tint_rgb
            for i in range(0, len(px), 4):
                px[i] = px[i] * tr
                px[i + 1] = px[i + 1] * tg
                px[i + 2] = px[i + 2] * tb
            img.pixels[:] = px

        if not img.packed_file:
            img.pack()
        else:
            # Re-pack after scale/tint so modified pixels are persisted
            img.pack()


def _bake_ao_onto_existing_uv(obj: bpy.types.Object, mat: bpy.types.Material, res: int = 512) -> None:
    """Bake Cycles AO onto existing UV0 of photogrammetry mesh and wire to glTF Occlusion."""
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    nt = mat.node_tree
    img_ao = bpy.data.images.new(f'{mat.name}_ao', width=res, height=res, alpha=False)
    img_ao.colorspace_settings.name = 'Non-Color'

    bake_tex = nt.nodes.new('ShaderNodeTexImage')
    bake_tex.name = '_BakeAOTarget'
    bake_tex.image = img_ao
    nt.nodes.active = bake_tex

    scene = bpy.context.scene
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.bake.margin = 4
    scene.render.bake.use_selected_to_active = False
    bpy.ops.object.bake(type='AO')

    img_ao.pack()

    # Reuse bake_tex as AO source for glTF Material Output
    gltf_group = create_settings_group(get_gltf_node_name())
    gltf_node = nt.nodes.new('ShaderNodeGroup')
    gltf_node.node_tree = gltf_group
    nt.links.new(bake_tex.outputs['Color'], gltf_node.inputs['Occlusion'])


def _build_from_polyhaven_gltf(spec: dict, out_glb: str, preview_png: str | None) -> None:
    reset_scene(ao_distance=2.2)
    bpy.ops.import_scene.gltf(filepath=spec['gltfPath'])

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == 'MESH' and o.data and len(o.data.polygons) > 0]
    if not mesh_objs:
        raise RuntimeError(f"No mesh objects imported from {spec['gltfPath']}")

    # Select target mesh (matching preferNames or largest bbox volume)
    target = None
    prefer_names = [s.lower() for s in spec.get('preferNames', [])]
    for pname in prefer_names:
        for o in mesh_objs:
            if pname in o.name.lower():
                target = o
                break
        if target:
            break
    if target is None:
        def bbox_vol(o):
            xs = [c[0] for c in o.bound_box]
            ys = [c[1] for c in o.bound_box]
            zs = [c[2] for c in o.bound_box]
            return (max(xs) - min(xs)) * (max(ys) - min(ys)) * (max(zs) - min(zs))
        target = max(mesh_objs, key=bbox_vol)

    # Bake world transform into mesh vertices and unparent
    world_xf = target.matrix_world.copy()
    target.parent = None
    target.matrix_world = Matrix.Identity(4)
    target.data.transform(world_xf)

    # Remove all other imported objects
    for o in list(bpy.context.scene.objects):
        if o != target:
            bpy.data.objects.remove(o, do_unlink=True)

    # Ensure single material slot
    mesh = target.data
    if len(mesh.materials) == 0:
        raise RuntimeError(f"Imported mesh {target.name} has no materials")
    mat_idx = mesh.polygons[0].material_index if mesh.polygons else 0
    mat = mesh.materials[mat_idx] or mesh.materials[0]
    mesh.materials.clear()
    mesh.materials.append(mat)
    for poly in mesh.polygons:
        poly.material_index = 0
        poly.use_smooth = True

    # Normalize origin & scale to 2.0m footprint, min.z = 0
    _normalize_mesh_unit_2m(mesh)

    # Decimate to ~targetTris (600..1000)
    target_tris = int(spec.get('targetTris', 850))
    cur_tris = sum(max(1, len(p.vertices) - 2) for p in mesh.polygons)
    if cur_tris > target_tris:
        bpy.ops.object.select_all(action='DESELECT')
        target.select_set(True)
        bpy.context.view_layer.objects.active = target
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.remove_doubles(threshold=0.002)
        bpy.ops.object.mode_set(mode='OBJECT')
        cur_tris = sum(max(1, len(p.vertices) - 2) for p in mesh.polygons)
        dec = target.modifiers.new('Decimate', 'DECIMATE')
        dec.decimate_type = 'COLLAPSE'
        dec.ratio = max(0.005, min(1.0, target_tris / float(cur_tris)))
        dec.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dec.name)

    # Re-normalize after decimation so bounds remain exact (applying optional vertical profile boost)
    scale_z = float(spec.get('scaleZ', 1.0))
    _normalize_mesh_unit_2m(target.data, scale_z=scale_z)

    # Clean orphan data blocks before texture processing
    for m in list(bpy.data.materials):
        if m != mat:
            bpy.data.materials.remove(m, do_unlink=True)

    tint = spec.get('tintRgb')
    _downscale_and_tint_images(mat, max_size=512, tint_rgb=tint)

    if spec.get('needsAoBake', False):
        _bake_ao_onto_existing_uv(target, mat, res=512)
    else:
        nt = mat.node_tree
        has_gltf_occ = any(
            n.type == 'GROUP' and n.node_tree and 'Occlusion' in n.inputs and n.inputs['Occlusion'].is_linked
            for n in nt.nodes
        )
        if not has_gltf_occ:
            sep = next((n for n in nt.nodes if n.type in ('SEPARATE_COLOR', 'SEPRGB')), None)
            if sep is not None:
                gltf_group = create_settings_group(get_gltf_node_name())
                gltf_node = nt.nodes.new('ShaderNodeGroup')
                gltf_node.node_tree = gltf_group
                nt.links.new(sep.outputs[0], gltf_node.inputs['Occlusion'])
            else:
                _bake_ao_onto_existing_uv(target, mat, res=512)

    target.name = spec['key']
    os.makedirs(os.path.dirname(out_glb), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    target.select_set(True)

    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        use_selection=True,
        export_format='GLB',
        export_image_format='WEBP',
        export_image_quality=85,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
    )

    if preview_png:
        from pbr_bake_utils import _render_preview_png
        _render_preview_png([target], preview_png)


def _create_fallback_rock_mat(name: str, rock_rgb, crevice_rgb, moss_rgb=None) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Metallic'].default_value = 0.02
    bsdf.inputs['Specular IOR Level'].default_value = 0.35
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])

    coord = nt.nodes.new('ShaderNodeTexCoord')
    geom = nt.nodes.new('ShaderNodeNewGeometry')
    sep_norm = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(geom.outputs['Normal'], sep_norm.inputs['Vector'])

    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'DISTANCE_TO_EDGE'
    vor.inputs['Scale'].default_value = 3.2
    nt.links.new(coord.outputs['Object'], vor.inputs['Vector'])

    n_det = nt.nodes.new('ShaderNodeTexNoise')
    n_det.inputs['Scale'].default_value = 7.5
    n_det.inputs['Detail'].default_value = 8.0
    nt.links.new(coord.outputs['Object'], n_det.inputs['Vector'])

    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp.color_ramp.elements[1].position = 0.16
    ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(vor.outputs['Distance'], ramp.inputs['Fac'])

    col = _mix_rgba(nt, n_det.outputs['Fac'], (*rock_rgb, 1.0), (rock_rgb[0] * 0.78, rock_rgb[1] * 0.77, rock_rgb[2] * 0.75, 1.0))
    col = _mix_rgba(nt, ramp.outputs['Color'], (*crevice_rgb, 1.0), col)

    if moss_rgb is not None:
        m_map = nt.nodes.new('ShaderNodeMapRange')
        m_map.inputs['From Min'].default_value = 0.42
        m_map.inputs['From Max'].default_value = 0.72
        m_map.inputs['To Min'].default_value = 0.0
        m_map.inputs['To Max'].default_value = 0.85
        nt.links.new(sep_norm.outputs['Z'], m_map.inputs['Value'])
        col = _mix_rgba(nt, m_map.outputs['Result'], col, (*moss_rgb, 1.0))

    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 4
    ao.inputs['Distance'].default_value = 1.2
    col_ao = _mix_rgba(nt, ao.outputs['AO'], (*crevice_rgb, 1.0), col)
    nt.links.new(col_ao, bsdf.inputs['Base Color'])

    rough_map = nt.nodes.new('ShaderNodeMapRange')
    rough_map.inputs['From Min'].default_value = 0.2
    rough_map.inputs['From Max'].default_value = 0.8
    rough_map.inputs['To Min'].default_value = 0.72
    rough_map.inputs['To Max'].default_value = 0.94
    nt.links.new(n_det.outputs['Fac'], rough_map.inputs['Value'])
    nt.links.new(rough_map.outputs['Result'], bsdf.inputs['Roughness'])

    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.45
    bump.inputs['Distance'].default_value = 0.04
    nt.links.new(n_det.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def _build_procedural_fallback(spec: dict, out_glb: str, preview_png: str | None) -> None:
    """Deterministic Blender 5.3 Voronoi rock generator fallback when Poly Haven is offline."""
    reset_scene(ao_distance=2.2)
    seed = int(spec.get('seed', 11))
    seed_vec = Vector((seed * 13.7, seed * 29.3, seed * 7.1))

    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    for v in bm.verts:
        p = v.co
        # Flatten bottom slightly and sculpt Voronoi/ridged angular rock facets
        r_fac = 1.0 + 0.28 * (noise.ridged_multi_fractal(p * 1.4 + seed_vec, 1.0, 2.0, 3, 1.0, 2.0) - 0.5)
        v_fac = 0.16 * noise.noise(p * 2.8 + seed_vec)
        v.co = Vector((p.x * (r_fac + v_fac), p.y * (r_fac - v_fac * 0.5), p.z * (0.68 if p.z > 0 else 0.35) * r_fac))

    mesh = bpy.data.meshes.new('FallbackBoulderRaw')
    bm.to_mesh(mesh)
    bm.free()
    _normalize_mesh_unit_2m(mesh, scale_z=float(spec.get('scaleZ', 1.0)))

    bm_final = bmesh.new()
    bm_final.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)

    key = spec['key']
    if 'basalt' in key:
        mat = _create_fallback_rock_mat('Boulder_Basalt', (0.06, 0.065, 0.075), (0.018, 0.020, 0.024))
    elif 'moss' in key:
        mat = _create_fallback_rock_mat('Boulder_Moss', (0.42, 0.40, 0.36), (0.15, 0.15, 0.13), moss_rgb=(0.20, 0.35, 0.14))
    else:
        mat = _create_fallback_rock_mat(f'Boulder_{key}', (0.48, 0.45, 0.40), (0.18, 0.17, 0.15))

    finalize_and_export_glb(
        [(key, bm_final, mat, 512)],
        out_glb,
        preview_png,
        smooth_angle_deg=44.0,
    )


def main() -> None:
    if '--' not in sys.argv:
        raise RuntimeError('Expected `-- <cfg_json>` argument')
    cfg_path = sys.argv[sys.argv.index('--') + 1]
    with open(cfg_path, 'r', encoding='utf-8') as f:
        cfg = json.load(f)

    models_dir = cfg['modelsDir']
    preview_dir = cfg.get('previewDir')
    only = set(cfg['only']) if cfg.get('only') else None

    for spec in cfg['boulders']:
        key = spec['key']
        if only is not None and key not in only:
            continue
        out_glb = os.path.join(models_dir, f'{key}.glb')
        preview_png = os.path.join(preview_dir, f'{key}.png') if preview_dir else None
        print(f'[build_boulders] Building {key}.glb (source={spec["source"]}) ...', flush=True)
        if spec['source'] == 'polyhaven' and spec.get('gltfPath') and os.path.exists(spec['gltfPath']):
            try:
                _build_from_polyhaven_gltf(spec, out_glb, preview_png)
            except Exception as exc:
                print(f'[build_boulders] Poly Haven import failed for {key} ({exc}); falling back to Voronoi rock.', flush=True)
                _build_procedural_fallback(spec, out_glb, preview_png)
        else:
            _build_procedural_fallback(spec, out_glb, preview_png)
        print(f'[build_boulders] Exported {out_glb}', flush=True)


if __name__ == '__main__':
    main()
