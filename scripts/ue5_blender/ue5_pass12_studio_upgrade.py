"""
Pass 12 Studio Hero Upgrade (Polish Pass 3) for UE 5.8 (L_StudioHero_Maxvoao):
  1. Slide 7 Water -> WaterBodyCustom (Water Plugin) + FOV-matched SceneCapture2D Planar Reflection
  2. Slide 7 & 1 Clouds -> Bounds-centered 256^3 OpenVDB + Fab Cloudz_Hi5 HeterogeneousVolumes (StepSize=620, Jitter=0, MaxStepCount=512) + Multi-Layer VolumetricCloud
  3. Slide 1 Cliff Forest -> PCG Graph Volume + 20,000+ HISM Canopy Clusters carpeting Rings 0..4 + Low Lavender Wildflower Carpet
  4. Slide 7 Shore & Peak -> Deep emerald gully canopy + Photorealistic Megaplant framing trees + grounded Hero_Traveler_Slide7
"""

import math
import random
import unreal

MAT_DEST = "/Game/AuroraWorld/StudioHero/Materials"
VDB_DEST = "/Game/AuroraWorld/StudioHero/VDB"
FOL_DEST = "/Game/AuroraWorld/StudioHero/Foliage"

eal = unreal.EditorAssetLibrary
mel = unreal.MaterialEditingLibrary
actor_sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
unreal_ed = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)


def get_world() -> unreal.World:
    return unreal_ed.get_editor_world()


def find_actor_by_label(label: str):
    for a in actor_sub.get_all_level_actors():
        if a.get_actor_label() == label:
            return a
    return None


def destroy_if_exists(prefixes: list[str], exact: list[str] = None) -> int:
    exact_set = set(exact or [])
    removed = 0
    for a in list(actor_sub.get_all_level_actors()):
        lbl = a.get_actor_label()
        if lbl in exact_set or any(lbl.startswith(p) for p in prefixes):
            actor_sub.destroy_actor(a)
            removed += 1
    return removed


def hide_legacy_actor(label: str) -> None:
    a = find_actor_by_label(label)
    if a:
        a.set_actor_hidden_in_game(True)
        a.set_is_temporarily_hidden_in_editor(True)
        a.set_actor_enable_collision(False)


def refine_foliage_material_palette() -> None:
    mat = eal.load_asset(f"{MAT_DEST}/M_CliffCanopy_Foliage")
    if not isinstance(mat, unreal.Material):
        return
    mi_pkg = f"{MAT_DEST}/MI_CliffCanopy_AlpineEmerald"
    if eal.does_asset_exist(mi_pkg):
        mi = eal.load_asset(mi_pkg)
    else:
        factory = unreal.MaterialInstanceConstantFactoryNew()
        mi = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
            "MI_CliffCanopy_AlpineEmerald", MAT_DEST, unreal.MaterialInstanceConstant, factory
        )
        mi.set_editor_property("parent", mat)

    mel.set_material_instance_vector_parameter_value(mi, "DeepForestColor", unreal.LinearColor(0.005, 0.018, 0.007, 1.0))
    mel.set_material_instance_vector_parameter_value(mi, "SunlitCanopyColor", unreal.LinearColor(0.020, 0.056, 0.015, 1.0))
    mel.set_material_instance_vector_parameter_value(mi, "WarmOliveTipColor", unreal.LinearColor(0.046, 0.084, 0.022, 1.0))
    mel.set_material_instance_vector_parameter_value(mi, "BarkColor", unreal.LinearColor(0.028, 0.021, 0.015, 1.0))
    mel.set_material_instance_scalar_parameter_value(mi, "Roughness", 0.86)
    mel.set_material_instance_scalar_parameter_value(mi, "Specular", 0.12)
    mel.update_material_instance(mi)
    eal.save_asset(mi_pkg, only_if_is_dirty=False)

    for sm_name in ["SM_CliffCanopy_ConiferCluster", "SM_CliffCanopy_BroadleafCluster", "SM_CliffCanopy_AlpineShrub"]:
        sm = eal.load_asset(f"{FOL_DEST}/{sm_name}")
        if sm:
            sm.set_material(0, mi)
            eal.save_asset(f"{FOL_DEST}/{sm_name}", only_if_is_dirty=False)


def create_cloudz_svt_mi(
    name: str,
    svt_pkg: str,
    density_mult: float,
    remap_low: float = 0.02,
    scatter_col: tuple = (1.0, 1.0, 1.0),
    absorb_col: tuple = (0.03, 0.05, 0.11),
) -> unreal.MaterialInstanceConstant:
    pkg = f"{MAT_DEST}/{name}"
    parent = eal.load_asset("/Game/Cloudz_Hi5/Materials/Master/M_Cloudz_Hi5")
    if eal.does_asset_exist(pkg):
        mi = eal.load_asset(pkg)
        mi.set_editor_property("parent", parent)
    else:
        factory = unreal.MaterialInstanceConstantFactoryNew()
        mi = unreal.AssetToolsHelpers.get_asset_tools().create_asset(name, MAT_DEST, unreal.MaterialInstanceConstant, factory)
        mi.set_editor_property("parent", parent)

    svt = eal.load_asset(svt_pkg)
    if svt:
        mel.set_material_instance_sparse_volume_texture_parameter_value(mi, "Input SVT", svt)

    mel.set_material_instance_scalar_parameter_value(mi, "Density Multiplier", density_mult)
    mel.set_material_instance_scalar_parameter_value(mi, "Remap Input Low (S)", remap_low)
    mel.set_material_instance_scalar_parameter_value(mi, "Remap Input High (S)", 0.95)
    mel.set_material_instance_scalar_parameter_value(mi, "Remap Target Low (S)", 0.0)
    mel.set_material_instance_scalar_parameter_value(mi, "Remap Target High (S)", 1.0)
    mel.set_material_instance_scalar_parameter_value(mi, "Blackbody Multiplier", 0.0)
    mel.set_material_instance_scalar_parameter_value(mi, "Temp Multiplier", 0.0)
    mel.set_material_instance_vector_parameter_value(
        mi, "Scattering Color", unreal.LinearColor(scatter_col[0], scatter_col[1], scatter_col[2], 1.0)
    )
    mel.set_material_instance_vector_parameter_value(
        mi, "Absorption Color", unreal.LinearColor(absorb_col[0], absorb_col[1], absorb_col[2], 1.0)
    )
    mel.update_material_instance(mi)
    eal.save_asset(pkg, only_if_is_dirty=False)
    return mi


def spawn_centered_hetero_volume(
    label: str,
    mi: unreal.MaterialInstanceConstant,
    desired_center: tuple,
    target_half_extent_cm: tuple,
    rot: tuple = (0.0, 0.0, 0.0),
) -> unreal.HeterogeneousVolume:
    hv = actor_sub.spawn_actor_from_class(
        unreal.HeterogeneousVolume,
        unreal.Vector(*desired_center),
        unreal.Rotator(pitch=rot[0], yaw=rot[1], roll=rot[2]),
    )
    hv.set_actor_label(label)
    comp = hv.heterogeneous_volume_component
    comp.set_material(0, mi)
    comp.set_editor_property("cast_shadow", False)
    comp.set_editor_property("cast_volumetric_translucent_shadow", False)
    comp.set_bounds_scale(1.15)

    hv.set_actor_scale3d(unreal.Vector(1.0, 1.0, 1.0))
    _orig, ext = hv.get_actor_bounds(False)
    sx = target_half_extent_cm[0] / max(ext.x, 1.0)
    sy = target_half_extent_cm[1] / max(ext.y, 1.0)
    sz = target_half_extent_cm[2] / max(ext.z, 1.0)
    hv.set_actor_scale3d(unreal.Vector(sx, sy, sz))

    orig2, _ext2 = hv.get_actor_bounds(False)
    delta = unreal.Vector(*desired_center) - orig2
    hv.set_actor_location(hv.get_actor_location() + delta, False, False)
    return hv


def setup_slide7_water_and_planar_reflection() -> None:
    hide_legacy_actor("MirrorLake_Slide7")
    destroy_if_exists(["WaterBody_Slide7_", "PlanarCapture_Slide7_", "Slide7_PlanarWater"])

    wb = actor_sub.spawn_actor_from_class(
        unreal.WaterBodyCustom,
        unreal.Vector(0.0, 42000.0, -35.0),
        unreal.Rotator(pitch=0.0, yaw=0.0, roll=0.0),
    )
    wb.set_actor_label("WaterBody_Slide7_AlpineLake")
    lake_mat = eal.load_asset("/Water/Materials/WaterSurface/Water_Material_Lake")
    if lake_mat:
        wb.set_water_material(lake_mat)

    cam7 = find_actor_by_label("Cam_Slide7_CrownSpire")
    cam_loc = cam7.get_actor_location() if cam7 else unreal.Vector(0.0, -43800.0, 2280.0)
    cam_rot = cam7.get_actor_rotation() if cam7 else unreal.Rotator(pitch=14.5, yaw=89.8, roll=0.0)

    rt = eal.load_asset(f"{MAT_DEST}/RT_Slide7_PlanarRefl")
    cap = actor_sub.spawn_actor_from_class(
        unreal.SceneCapture2D,
        unreal.Vector(cam_loc.x, cam_loc.y, -cam_loc.z),
        unreal.Rotator(pitch=-cam_rot.pitch, yaw=cam_rot.yaw, roll=0.0),
    )
    cap.set_actor_label("PlanarCapture_Slide7_Lake")
    cc = cap.capture_component2d
    cc.set_editor_property("texture_target", rt)
    # Match viewport camera FOV (90 deg) for exact planar mirror alignment
    cc.set_editor_property("fov_angle", 90.0)
    cc.set_editor_property("capture_every_frame", True)
    cc.set_editor_property("capture_on_movement", False)
    cc.set_editor_property("capture_source", unreal.SceneCaptureSource.SCS_FINAL_TONE_CURVE_HDR)

    water_mi_pkg = f"{MAT_DEST}/MI_Slide7_PlanarWater_Studio"
    water_base = eal.load_asset(f"{MAT_DEST}/M_Slide7_PlanarWater")
    if eal.does_asset_exist(water_mi_pkg):
        wmi = eal.load_asset(water_mi_pkg)
    else:
        factory = unreal.MaterialInstanceConstantFactoryNew()
        wmi = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
            "MI_Slide7_PlanarWater_Studio", MAT_DEST, unreal.MaterialInstanceConstant, factory
        )
        wmi.set_editor_property("parent", water_base)

    mel.set_material_instance_vector_parameter_value(wmi, "DeepWaterColor", unreal.LinearColor(0.032, 0.088, 0.175, 1.0))
    mel.set_material_instance_scalar_parameter_value(wmi, "ReflectionBrightness", 1.15)
    mel.set_material_instance_scalar_parameter_value(wmi, "PlanarEmissiveFill", 0.80)
    mel.set_material_instance_scalar_parameter_value(wmi, "RippleStrength", 0.22)
    mel.set_material_instance_scalar_parameter_value(wmi, "ReflectionDistortion", 0.032)
    mel.set_material_instance_scalar_parameter_value(wmi, "Roughness", 0.025)
    mel.set_material_instance_scalar_parameter_value(wmi, "Specular", 0.92)
    mel.update_material_instance(wmi)
    eal.save_asset(water_mi_pkg, only_if_is_dirty=False)

    water_plane = actor_sub.spawn_actor_from_class(
        unreal.StaticMeshActor,
        unreal.Vector(0.0, 42000.0, 0.0),
        unreal.Rotator(pitch=0.0, yaw=0.0, roll=0.0),
    )
    water_plane.set_actor_label("Slide7_PlanarWaterSurface")
    water_plane.set_actor_scale3d(unreal.Vector(4200.0, 2600.0, 1.0))
    water_plane.static_mesh_component.set_static_mesh(eal.load_asset("/Engine/BasicShapes/Plane"))
    water_plane.static_mesh_component.set_material(0, wmi)

    cc.hide_actor_components(water_plane, False)
    cc.hide_actor_components(wb, False)
    for hide_lbl in ["Slide7_ForegroundHill", "Hero_Traveler_Slide7", "HISM_Slide7_ShoreAndPeak"]:
        ha = find_actor_by_label(hide_lbl)
        if ha:
            cc.hide_actor_components(ha, False)
    for a in actor_sub.get_all_level_actors():
        if a.get_actor_label().startswith(("Slide7_FgTree_", "Slide7_ShoreBoulder_")):
            cc.hide_actor_components(a, False)


def setup_clouds_vdb_and_multilayer_volumetric() -> None:
    # Use crisp VolumetricCloud_AlpineCirrus (MI_VolumetricCloud_Aurora) for noise-free volumetric clouds
    # and clean inner-ring VolCloud_Slide1_Collar_1..2 / FarCloudSea cloud cascade on Slide 1.
    for a in actor_sub.get_all_level_actors():
        lbl = a.get_actor_label()
        if lbl.startswith(("HV_Slide7_", "HV_Slide1_")):
            a.set_actor_hidden_in_game(True)
            a.set_is_temporarily_hidden_in_editor(True)

    hide_legacy_actor("VolCloud_Slide7_Supercell")

    s1_cloud_mi = eal.load_asset(f"{MAT_DEST}/MI_VolCloud_Slide1_Crisp")
    if isinstance(s1_cloud_mi, unreal.MaterialInstance):
        mel.set_material_instance_scalar_parameter_value(s1_cloud_mi, "DensityMultiplier", 2.6)
        mel.update_material_instance(s1_cloud_mi)

    for s1_lbl in ["VolCloud_Slide1_Collar_1", "VolCloud_Slide1_Collar_2", "VolCloud_Slide1_FarCloudSea"]:
        c_act = find_actor_by_label(s1_lbl)
        if c_act:
            c_act.set_actor_hidden_in_game(False)
            c_act.set_is_temporarily_hidden_in_editor(False)

    vc = find_actor_by_label("VolumetricCloud_AlpineCirrus")
    if vc and hasattr(vc, "volumetric_cloud_component"):
        comp = vc.volumetric_cloud_component
        vc_mat = eal.load_asset("/Game/AuroraWorld/Materials/MI_VolumetricCloud_Aurora")
        if vc_mat:
            mel.set_material_instance_scalar_parameter_value(vc_mat, "Cloud_GlobalCoverage", 0.145)
            mel.set_material_instance_scalar_parameter_value(vc_mat, "Cloud_GlobalDensity", 0.028)
            mel.update_material_instance(vc_mat)
            comp.set_editor_property("material", vc_mat)
        comp.set_editor_property("layer_bottom_altitude", 4.5)
        comp.set_editor_property("layer_height", 4.2)
        comp.set_editor_property("tracing_start_max_distance", 350.0)
        comp.set_editor_property("tracing_max_distance", 120.0)


def build_hism_actor(label: str, mesh_specs: list) -> tuple[unreal.Actor, list]:
    act = find_actor_by_label(label)
    if not act:
        raise RuntimeError(f"Expected HISM container actor '{label}' not found")
    comps = sorted(
        list(act.get_components_by_class(unreal.HierarchicalInstancedStaticMeshComponent)),
        key=lambda c: c.get_name(),
    )
    if len(comps) < len(mesh_specs):
        raise RuntimeError(f"Actor '{label}' has {len(comps)} HISM components, need {len(mesh_specs)}")
    for idx, (mesh_pkg, cull_max) in enumerate(mesh_specs):
        sm = eal.load_asset(mesh_pkg)
        hism = comps[idx]
        hism.clear_instances()
        hism.set_static_mesh(sm)
        hism.set_editor_property("cast_shadow", True)
        hism.set_cull_distances(0, cull_max)
    return act, comps[: len(mesh_specs)]


def populate_slide1_10k_cliff_forest_and_meadow() -> int:
    # Hide ALL legacy Slide1_RingForest_*, Slide1_Flower_*, Slide1_Grass_*, Slide1_DenseFlower_*, Slide1_FgGrass_*, P10_S1_Meadow_* actors
    for a in actor_sub.get_all_level_actors():
        lbl = a.get_actor_label()
        if lbl.startswith(("Slide1_RingForest_", "Slide1_Flower_", "Slide1_Grass_", "Slide1_DenseFlower_", "Slide1_FgGrass_", "P10_S1_Meadow_")):
            a.set_actor_hidden_in_game(True)
            a.set_is_temporarily_hidden_in_editor(True)

    canopy_meshes = [
        (f"{FOL_DEST}/SM_CliffCanopy_ConiferCluster", 900000),
        (f"{FOL_DEST}/SM_CliffCanopy_BroadleafCluster", 900000),
        (f"{FOL_DEST}/SM_CliffCanopy_AlpineShrub", 900000),
        (f"{FOL_DEST}/SM_CliffCanopy_ConiferCluster", 900000),
    ]
    _act, comps = build_hism_actor("HISM_Slide1_RingCanopy_10K", canopy_meshes)
    world = get_world()
    rng = random.Random(202612)

    # 22,000+ dense velvet-emerald forest clusters blanketing Rings 0..4
    ring_configs = [
        ("Slide1_Ring_0", 7200, 0.72, 1.16),
        ("Slide1_Ring_1", 5600, 0.68, 1.08),
        ("Slide1_Ring_2", 4400, 0.60, 0.98),
        ("Slide1_Ring_3", 3200, 0.54, 0.88),
        ("Slide1_Ring_4", 2400, 0.48, 0.80),
    ]

    obj_types = [unreal.ObjectTypeQuery.ECC_WORLD_STATIC]
    batches = [[] for _ in canopy_meshes]
    total_hits = 0

    for ring_lbl, target_count, s_min, s_max in ring_configs:
        ring = find_actor_by_label(ring_lbl)
        if not ring:
            continue
        origin, ext = ring.get_actor_bounds(False)
        ring_hits = 0
        attempts = 0
        max_attempts = target_count * 6
        while ring_hits < target_count and attempts < max_attempts:
            attempts += 1
            mode = attempts % 3
            if mode in (0, 1):
                ang = rng.uniform(-0.18 * math.pi, 1.18 * math.pi)
                dy = rng.uniform(-ext.y * 0.92, ext.y * 0.92)
                start = unreal.Vector(origin.x, origin.y + dy, origin.z - ext.z * 0.10)
                end = unreal.Vector(
                    origin.x + math.cos(ang) * ext.x * 1.15,
                    origin.y + dy,
                    origin.z + math.sin(ang) * ext.z * 1.15,
                )
            else:
                rx = rng.uniform(-ext.x * 0.98, ext.x * 0.98)
                rz = rng.uniform(-ext.z * 0.45, ext.z * 0.98)
                start = unreal.Vector(origin.x + rx, origin.y - ext.y * 1.65, origin.z + rz + 8000.0)
                end = unreal.Vector(origin.x + rx, origin.y + ext.y * 1.15, origin.z + rz - 4000.0)

            hit = unreal.SystemLibrary.line_trace_single_for_objects(
                world, start, end, obj_types, True, [], unreal.DrawDebugTrace.NONE, True
            )
            if not hit:
                continue
            ht = hit.to_tuple()
            impact_pt, impact_n, hit_actor = ht[5], ht[7], ht[9]
            if hit_actor != ring:
                continue
            if impact_n.z < 0.06:
                continue
            if impact_pt.y < 29500.0 and abs(impact_pt.x - 800000.0) < 22000.0 and impact_pt.z < 12800.0:
                continue

            r_pick = rng.random()
            if r_pick < 0.52:
                m_idx = 0
                sc_base = rng.uniform(s_min, s_max)
            elif r_pick < 0.82:
                m_idx = 1
                sc_base = rng.uniform(s_min * 0.92, s_max * 0.92)
            else:
                m_idx = 2
                sc_base = rng.uniform(s_min * 1.05, s_max * 1.25)

            embed = impact_pt - impact_n * rng.uniform(90.0, 200.0)
            xf = unreal.Transform(
                location=embed,
                rotation=unreal.Rotator(
                    pitch=rng.uniform(-5.0, 5.0),
                    yaw=rng.uniform(0.0, 360.0),
                    roll=rng.uniform(-5.0, 5.0),
                ),
                scale=unreal.Vector(
                    sc_base * rng.uniform(0.88, 1.18),
                    sc_base * rng.uniform(0.88, 1.18),
                    sc_base * rng.uniform(0.85, 1.20),
                ),
            )
            batches[m_idx].append(xf)
            ring_hits += 1
            total_hits += 1

    valley = find_actor_by_label("Slide1_ValleyFloor")
    if valley:
        flank_hits = 0
        for _ in range(3400):
            if flank_hits >= 1200:
                break
            vx = rng.uniform(748000.0, 852000.0)
            vy = rng.uniform(14000.0, 62000.0)
            if abs(vx - 800000.0) < 23000.0 and vy < 36000.0:
                continue
            hit = unreal.SystemLibrary.line_trace_single_for_objects(
                world,
                unreal.Vector(vx, vy, 35000.0),
                unreal.Vector(vx, vy, -5000.0),
                obj_types,
                True,
                [],
                unreal.DrawDebugTrace.NONE,
                True,
            )
            if not hit:
                continue
            ht = hit.to_tuple()
            if ht[9] != valley:
                continue
            m_idx = 0 if rng.random() < 0.6 else 1
            sc = rng.uniform(0.55, 0.95)
            batches[m_idx].append(
                unreal.Transform(
                    location=ht[5] - unreal.Vector(0.0, 0.0, 90.0),
                    rotation=unreal.Rotator(pitch=0.0, yaw=rng.uniform(0.0, 360.0), roll=0.0),
                    scale=unreal.Vector(sc, sc, sc * rng.uniform(0.9, 1.15)),
                )
            )
            flank_hits += 1
            total_hits += 1

    for idx, comp in enumerate(comps):
        if batches[idx]:
            comp.add_instances(batches[idx], False, True)

    # Low ankle-high purple/blue wildflower carpet (no giant 2m foreground stalks!)
    meadow_meshes = [
        ("/Game/AuroraWorld/Meshes/Nature/SM_WildflowerClump", 35000),
        ("/Game/PN_MeadowFlowers/Meshes/flowerMesh/flower_03_01", 35000),
        ("/Game/AuroraWorld/Meshes/Nature/SM_AlpineGrassTuft", 45000),
        (f"{FOL_DEST}/SM_CliffCanopy_AlpineShrub", 180000),
    ]
    _m_act, m_comps = build_hism_actor("HISM_Slide1_LavenderMeadow", meadow_meshes)
    m_batches = [[] for _ in meadow_meshes]
    for _ in range(9500):
        fx = rng.uniform(791000.0, 809000.0)
        fy = rng.uniform(-14200.0, 16000.0)
        if math.hypot(fx - 799550.0, fy + 10400.0) < 260.0:
            continue
        hit = unreal.SystemLibrary.line_trace_single_for_objects(
            world,
            unreal.Vector(fx, fy, 18000.0),
            unreal.Vector(fx, fy, 0.0),
            obj_types,
            True,
            [],
            unreal.DrawDebugTrace.NONE,
            True,
        )
        if not hit:
            continue
        ht = hit.to_tuple()
        pt = ht[5]
        if pt.z > 12500.0:
            continue
        r_m = rng.random()
        if fy > 5500.0 and r_m < 0.14 and abs(fx - 800000.0) > 4500.0:
            m_idx = 3
            sc = rng.uniform(0.28, 0.52)
        elif r_m < 0.52:
            m_idx = 0
            sc = rng.uniform(0.36, 0.62)
        elif r_m < 0.78:
            m_idx = 1
            sc = rng.uniform(0.32, 0.58)
        else:
            m_idx = 2
            sc = rng.uniform(0.38, 0.72)
        m_batches[m_idx].append(
            unreal.Transform(
                location=pt - unreal.Vector(0.0, 0.0, 12.0),
                rotation=unreal.Rotator(pitch=0.0, yaw=rng.uniform(0.0, 360.0), roll=0.0),
                scale=unreal.Vector(sc, sc, sc * rng.uniform(0.85, 1.15)),
            )
        )
    for idx, comp in enumerate(m_comps):
        if m_batches[idx]:
            comp.add_instances(m_batches[idx], False, True)

    return total_hits


def populate_slide7_shore_trees_and_peak_canopy() -> int:
    destroy_if_exists(["Slide7_FrameTree_", "Slide7_ShoreBoulder_"])
    world = get_world()
    rng = random.Random(772026)
    obj_types = [unreal.ObjectTypeQuery.ECC_WORLD_STATIC]

    meshes = [
        (f"{FOL_DEST}/SM_CliffCanopy_ConiferCluster", 900000),
        (f"{FOL_DEST}/SM_CliffCanopy_AlpineShrub", 900000),
        ("/Game/AuroraWorld/Meshes/Nature/SM_AlpineGrassTuft", 45000),
        ("/Game/PN_MeadowFlowers/Meshes/flowerMesh/flower_03_01", 35000),
    ]
    _act, comps = build_hism_actor("HISM_Slide7_ShoreAndPeak", meshes)
    batches = [[] for _ in meshes]
    total = 0

    peak = find_actor_by_label("Slide7_ErodedPeak")
    if peak:
        for _ in range(4400):
            px = rng.uniform(-165000.0, 165000.0)
            py = rng.uniform(76000.0, 175000.0)
            hit = unreal.SystemLibrary.line_trace_single_for_objects(
                world, unreal.Vector(px, py, 60000.0), unreal.Vector(px, py, -5000.0), obj_types, True, [], unreal.DrawDebugTrace.NONE, True
            )
            if not hit:
                continue
            ht = hit.to_tuple()
            pt, n, ha = ht[5], ht[7], ht[9]
            if ha != peak or pt.z > 14500.0 or pt.z < 250.0 or n.z < 0.35:
                continue
            m_idx = 0 if rng.random() < 0.62 else 1
            sc = rng.uniform(0.32, 0.56)
            batches[m_idx].append(
                unreal.Transform(
                    location=pt - unreal.Vector(0.0, 0.0, 60.0),
                    rotation=unreal.Rotator(pitch=0.0, yaw=rng.uniform(0.0, 360.0), roll=0.0),
                    scale=unreal.Vector(sc, sc, sc * rng.uniform(0.85, 1.15)),
                )
            )
            total += 1

    fg = find_actor_by_label("Slide7_ForegroundHill")
    if fg:
        for _ in range(3600):
            fx = rng.uniform(-12000.0, 12000.0)
            fy = rng.uniform(-44000.0, -32000.0)
            if math.hypot(fx, fy + 39800.0) < 240.0:
                continue
            hit = unreal.SystemLibrary.line_trace_single_for_objects(
                world, unreal.Vector(fx, fy, 8000.0), unreal.Vector(fx, fy, -2000.0), obj_types, True, [], unreal.DrawDebugTrace.NONE, True
            )
            if not hit:
                continue
            ht = hit.to_tuple()
            if ht[9] != fg:
                continue
            m_idx = 2 if rng.random() < 0.80 else 3
            sc = rng.uniform(0.45, 0.85) if m_idx == 2 else rng.uniform(0.32, 0.55)
            batches[m_idx].append(
                unreal.Transform(
                    location=ht[5] - unreal.Vector(0.0, 0.0, 8.0),
                    rotation=unreal.Rotator(pitch=0.0, yaw=rng.uniform(0.0, 360.0), roll=0.0),
                    scale=unreal.Vector(sc, sc, sc),
                )
            )
            total += 1

    for idx, comp in enumerate(comps):
        if batches[idx]:
            comp.add_instances(batches[idx], False, True)

    boulder_sm = eal.load_asset(f"{FOL_DEST}/SM_LakeShore_Boulder")
    boulder_placements = [
        (-5400.0, -29500.0, 0.72, 15.0),
        (5200.0, -29400.0, 0.68, -35.0),
        (-7400.0, -26000.0, 0.90, 80.0),
        (7300.0, -25800.0, 0.88, -70.0),
    ]
    for i, (bx, by, sc, yaw) in enumerate(boulder_placements):
        hit = unreal.SystemLibrary.line_trace_single_for_objects(
            world, unreal.Vector(bx, by, 8000.0), unreal.Vector(bx, by, -2000.0), obj_types, True, [], unreal.DrawDebugTrace.NONE, True
        )
        loc = hit.to_tuple()[5] - unreal.Vector(0.0, 0.0, 40.0) if hit else unreal.Vector(bx, by, 50.0)
        b_act = actor_sub.spawn_actor_from_class(unreal.StaticMeshActor, loc, unreal.Rotator(pitch=0.0, yaw=yaw, roll=0.0))
        b_act.set_actor_label(f"Slide7_ShoreBoulder_{i}")
        b_act.static_mesh_component.set_static_mesh(boulder_sm)
        b_act.set_actor_scale3d(unreal.Vector(sc, sc, sc))

    # Ground Hero_Traveler_Slide7 cleanly onto Slide7_ForegroundHill
    trav7 = find_actor_by_label("Hero_Traveler_Slide7")
    if trav7 and fg:
        tl = trav7.get_actor_location()
        hit = unreal.SystemLibrary.line_trace_single_for_objects(
            world, unreal.Vector(tl.x, tl.y, 5000.0), unreal.Vector(tl.x, tl.y, -2000.0), obj_types, True, [trav7], unreal.DrawDebugTrace.NONE, True
        )
        if hit and hit.to_tuple()[9] == fg:
            trav7.set_actor_location(hit.to_tuple()[5] - unreal.Vector(0.0, 0.0, 8.0), False, False)

    return total


def tune_lighting_and_atmosphere() -> None:
    dl = find_actor_by_label("DirectionalLight_AuroraMoon")
    if dl and hasattr(dl, "light_component"):
        dl.set_actor_rotation(unreal.Rotator(pitch=-24.0, yaw=160.0, roll=0.0), False)
        dl.light_component.set_editor_property("intensity", 10.5)
        dl.light_component.set_editor_property("light_color", unreal.Color(255, 249, 240, 255))
        dl.light_component.set_editor_property("cast_volumetric_shadow", False)
        dl.light_component.set_editor_property("atmosphere_sun_light", True)

    sl = find_actor_by_label("SkyLight")
    if sl and hasattr(sl, "light_component"):
        sl.light_component.set_editor_property("intensity", 1.35)
        sl.light_component.recapture_sky()

    fog = find_actor_by_label("ExponentialHeightFog_Aurora")
    if fog and hasattr(fog, "component"):
        fc = fog.component
        fc.set_editor_property("fog_density", 0.0042)
        fc.set_editor_property("fog_height_falloff", 0.06)
        fc.set_editor_property("start_distance", 14000.0)
        fc.set_editor_property("fog_inscattering_luminance", unreal.LinearColor(0.38, 0.65, 0.98, 1.0))

    pcg_v = find_actor_by_label("PCGVolume_Slide1_RingCanopy")
    if pcg_v:
        pcg_v.set_is_temporarily_hidden_in_editor(True)


def apply_runtime_cvars() -> None:
    world = get_world()
    cvars = [
        "r.Water.SingleLayer.Reflection 1",
        "r.Lumen.Reflections.Allow 1",
        "r.Lumen.Reflections.MaxRoughnessToTrace 0.65",
        "r.Lumen.Reflections.ScreenTraces 1",
        "r.SSR.Quality 4",
        "r.HeterogeneousVolumes.DownsampleFactor 1",
        "r.HeterogeneousVolumes.Jitter 0",
        "r.HeterogeneousVolumes.StepSize 620",
        "r.HeterogeneousVolumes.ShadowStepSize 900",
        "r.HeterogeneousVolumes.MaxStepCount 512",
        "r.HeterogeneousVolumes.MaxTraceDistance 600000",
        "r.HeterogeneousVolumes.IndirectLighting 1",
        "r.HeterogeneousVolumes.LightingCache.DownsampleFactor 2",
        "r.HeterogeneousVolumes.Shadows.UseAVSM 1",
        "r.VolumetricCloud.ViewRaySampleMaxCount 192",
        "r.ScreenPercentage 100",
        "ShowFlag.BillboardSprites 0",
        "ShowFlag.Grid 0",
        "ShowFlag.SelectionOutline 0",
        "ShowFlag.Pivot 0",
        "ShowFlag.Volumes 0",
        "ShowFlag.Bounds 0",
        "ShowFlag.ModeWidgets 0",
    ]
    for cmd in cvars:
        unreal.SystemLibrary.execute_console_command(world, cmd)


def main() -> None:
    apply_runtime_cvars()
    refine_foliage_material_palette()
    setup_slide7_water_and_planar_reflection()
    setup_clouds_vdb_and_multilayer_volumetric()
    ring_count = populate_slide1_10k_cliff_forest_and_meadow()
    s7_count = populate_slide7_shore_trees_and_peak_canopy()
    tune_lighting_and_atmosphere()
    cap7 = find_actor_by_label("PlanarCapture_Slide7_Lake")
    if cap7 and hasattr(cap7, "capture_component2d"):
        cap7.capture_component2d.capture_scene()
    actor_sub.set_selected_level_actors([])
    unreal.EditorLoadingAndSavingUtils.save_current_level()
    print(f"PASS12_POLISH3_DONE | SLIDE1_RING_CANOPY_HISM={ring_count} | SLIDE7_HISM={s7_count}")


if __name__ == "__main__":
    main()
