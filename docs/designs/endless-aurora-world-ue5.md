# Endless Aurora World (Unreal Engine 5.8 + Blender 5.3 Pipeline)

* **Author:** nguyenthanhthe
* **Status:** Approved
* **Date:** 2026-11-29
* **Visual Concept Inspiration:** `@maxvoao` on Instagram (`https://www.instagram.com/maxvoao/` — *"How to build this world..."*)
* **Target Workspace & UE Project:** `d:\Project\aurora-world` (pipeline scripts, docs, preserved V2 WebGPU app) + `E:\UnrealProjects\AuroraWorldUE5 5.8\AuroraWorldUE5.uproject` (Unreal Engine 5.8.4)

--------------------------------------------------------------------------------

## Overview

This design replaces the Thunder Passage (Aurora Passage V3) WebGPU boat scene and its unused Unreal Engine staging dumps with a native **Unreal Engine 5.8** open-world environment (**Endless Aurora World**), authored through the live **Unreal MCP** (`unreal-mcp`) and **Blender 5.3 MCP** (`blender`) toolchains and engineered to run interactively on the user's **NVIDIA RTX 4050 Laptop GPU (6 GB VRAM)** and **16 GB system RAM**.

The world uses a **True Infinite Runtime PCG Tile World** architecture (no `ALandscape`, no `MeshPartition`): a single unbounded four-tier **PCG Hierarchical Generation (Hi-Gen)** graph streams modular, water-skirted high-density **Nanite** terrain islands, cliff walls, arches, and surreal megastructures over an infinite `SingleLayerWater` ocean plane using Large World Coordinates (64-bit LWC). All geometry, scanned 2K PBR materials, photogrammetry boulder accents, and foliage come from a **100% local/offline CC0 pipeline** (Blender 5.3 + Poly Haven CC0 + gated UE 5.8 `ProceduralVegetationEditor` with Blender Nanite foliage fallback).

## The Problem

1. **Thunder Passage derailed the project:** Commit `fed5ae3` pivoted the repository to a narrow WebGPU fjord boat scene (`src/passage/`, `scripts/v3/`, `public/assets/v3/`) and copied five `.glb` files plus PNGs into `E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\` without importing a single `.uasset` or creating a single `.umap` inside `E:\UnrealProjects\AuroraWorldUE5 5.8\Content`.
2. **Current UE 5.8 config will overflow 6 GB VRAM:** Live `nvidia-smi` measured `3,686 MiB` free out of `6,141 MiB` total while UE 5.8 idled on `/Temp/Untitled_1`. `DefaultEngine.ini` requests `r.Streaming.PoolSize=2600` with uncapped Nanite and Virtual Shadow Map pools and logs `r.Water.SingleLayerWater=1` as a deferred dummy CVar in `AuroraWorldUE5.log`.
3. **16 GB RAM stalls under concurrent UE 5.8 + Blender 5.3 loads:** `UnrealEditor.exe` uses `2.75 GB` on a blank map and climbs to `6–10 GB` when PCG and shaders run. Concurrent Blender rendering or heavy sculpting triggers Windows swap thrashing.
4. **Toolchain blockers exist on disk:** `blender_mcp.py` is outdated (below protocol 17) and offline on port `9876`, and a stale `72.9 MB` duplicate project exists at `E:\UnrealProjects\AuroraWorldUE5\`.

## Goals

* **Complete Thunder Passage removal:** Delete every Thunder Passage V3 file in `d:\Project\aurora-world` and `E:\UnrealProjects\`, restore V2 WebGPU default boot in `src/main.ts` and `index.html`, and keep `npm run build` and `npm test` passing.
* **45–60 FPS interactive PIE on RTX 4050 (6 GB VRAM) @ 1080p:** Lock VRAM below `5.2 GB` total process + OS usage via `TSR` (`70%` screen percentage), Software Lumen (`r.Lumen.HardwareRayTracing=0`), capped texture streaming (`1,800 MB`), capped Nanite streaming (`384 MB`), capped Virtual Shadow Maps (`2,048` pages), and time-sliced PCG (`pcg.FrameTime=2.5`).
* **Truly infinite, non-repetitive exploration:** Stream 5 coherent multi-kilometer biomes (inspired by `docs/superpowers/specs/2026-11-28-aurora-world-design.md` and `docs/references/01.jpg`–`11.jpg`) indefinitely across LWC coordinates with four-tier Hi-Gen horizon continuity (`12 km` proxy silhouettes -> `2.4 km` Nanite islands/megastructures -> `900 m` boulders/trees/waterfalls -> `220 m` grass/wildflowers) and zero visible grid-border cuts.
* **Physical lighting and volumetric Aurora Borealis:** Drive a continuous Daylight -> Golden Hour -> Aurora Night cycle via `MPC_AuroraTimeOfDay` controlling `DirectionalLight` (physical lux), `SkyAtmosphere`, `CelestialVault`, `VolumetricCloud` (with terrain shadows), `ExponentialHeightFog` volumetric shafts, `SingleLayerWater` reflections, and high-altitude volumetric Aurora Borealis curtains (`3.5–9 km`) casting live Software Lumen bounce light onto snow, basalt, and water.
* **Deterministic 100% local CC0 Blender 5.3 -> UE 5.8 pipeline:** Repair Blender MCP to protocol 17, enforce sequential RAM-safe asset batching, author high-density Nanite meshes (`50k–250k` tris) with 4-channel vertex-color weathering masks, fetch login-less Poly Haven CC0 2K PBR sets + photogrammetry boulders, and verify renders automatically via `EditorAppToolset.CaptureViewport` and PIE telemetry.

## Non-Goals

* No `ALandscape`, `MeshPartition`, or Fab/Megascans account dependencies.
* No combat, inventory, NPC AI, multiplayer, or save-game systems.
* No real-time Hardware Ray Tracing or Path Tracing on the 6 GB RTX 4050 target.
* No removal or rewrite of the V2 Three.js WebGPU Aurora World code in `src/` (only Thunder Passage V3 is removed).

## Open Questions

None. All architectural, asset-source, terrain-backend, and repository-scope decisions are resolved.

## Critical User Journeys (CUJs)

### CUJ 1: Clean Thunder Passage Deletion & Toolchain Bring-Up
* **Given:** `d:\Project\aurora-world` holds Thunder Passage V3 files, `E:\UnrealProjects\AuroraWorldUE5 5.8` holds Thunder Passage staging files and an unbudgeted `DefaultEngine.ini`, `E:\UnrealProjects\AuroraWorldUE5\` exists as a stale copy, and `blender_mcp.py` is below protocol 17.
* **When:** Phase 1 cleanup and configuration execute.
* **Then:** Zero Thunder Passage files or imports remain; `npm run build && npm test` passes on V2 WebGPU; stale `E:\UnrealProjects\AuroraWorldUE5\` is deleted; `DefaultEngine.ini` enforces RTX 4050 6 GB caps with zero dummy-CVar boot warnings; Blender 5.3 MCP reports protocol 17 ready; and UE 5.8 enables `CelestialVault` and `ProceduralVegetationEditor` cleanly.

### CUJ 2: Blender 5.3 + Poly Haven CC0 -> UE 5.8 Nanite & Master Material Import
* **Given:** Blender 5.3 MCP (or headless batch `blender -b -P`) and live `unreal-mcp` are ready.
* **When:** Modular terrain islands, hero megastructures (Genesis Rings, Titan Wall Arches, Skywell Calderas, Glacial Spires, Aurora Citadel), and Poly Haven CC0 2K textures/boulders are exported to `E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\AuroraEndless\` and imported via `StaticMeshTools.import_file` + `TextureTools.import_file`.
* **Then:** Every mesh imports at verified 1:1 metric scale (`StaticMeshTools.get_bounds`), enables Nanite (`set_nanite_enabled(true)`), generates simplified convex collision for Tier 1/2 colliders, uses DirectX normal green channels (`TC_Normalmap`, `SRGB=False`), and binds to `MaterialInstanceConstant` children of the Master Materials with zero missing references.

### CUJ 3: Endless Walk & Free-Flight Exploration Across Daylight -> Aurora Night
* **Given:** `/Game/AuroraWorld/Maps/L_EndlessAuroraWorld` is loaded and PIE starts on the RTX 4050 Laptop GPU.
* **When:** The player walks on the starting Genesis Ring island, toggles free flight (`F`, `15–120 m/s`), flies `> 6 km` across multiple biome transitions, and scrubs `MPC_AuroraTimeOfDay` from daylight (`0.0`) through golden hour (`0.45`) to peak Aurora night (`1.0`).
* **Then:** New `512 m` Nanite biome cells stream ahead and unload behind without memory growth; `2 km` proxy silhouettes prevent empty-ocean pop-in; ocean water follows player XZ without UV swimming; frame rate stays `45–60 FPS` at 1080p (`stat unit`, `stat rhi` within 6 GB VRAM); and volumetric Aurora curtains animate above clouds while tinting snow, rock, and water via Software Lumen.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Four-Tier Unbounded PCG Hi-Gen Architecture (`PCG_EndlessAuroraWorld`)

A single `BP_EndlessAuroraGenerator` actor hosts an **Unbounded (`bUnbounded = true`), Partitioned (`bIsPartitioned = true`), Runtime-Generated (`GenerationTrigger = GenerateAtRuntime`)** `UPCGComponent` with `bUseHierarchicalGeneration = true`, driven by the player camera/pawn runtime generation source:

| Tier | Hi-Gen Grid Size | Gen / Cleanup Radius | Deterministic Rule & Spawns | Collision & Shadows |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 0: Horizon Proxies** | `204800` (`2,048 m`) | `12,000 m` / `14,000 m` | Samples continuous 2D biome field `(Temp, Elev)` at `3.5 km` wavelength -> spawns `< 500 tri` far mountain & Horizon Ring proxy meshes (`SM_Proxy_*`) with `MinDrawDistance = 210000 UU` so they hand off to Tier 1. | `NoCollision`, `CastShadow = False` |
| **Tier 1: Macro Nanite Tiles** | `51200` (`512 m`) | `2,400 m` / `2,800 m` | Samples exact same `(Temp, Elev)` noise + deterministic cell seed -> picks 1 of 5 biome tile kits (`SM_Tile_*`, `SM_GenesisRing_*`, `SM_TitanWallArch`, `SM_SkywellBowl`, `SM_GlacialSpire`, rare `SM_AuroraCitadel_Hub`), with bases skirted to `Z = -800 UU` (`-8 m`) beneath ocean level. | Simplified Convex (`WorldStatic`), Nanite + VSM ON |
| **Tier 2: Mid-Scale Features** | `12800` (`128 m`) | `900 m` / `1,100 m` | Cascades top-down after Tier 1 completes -> casts `WorldRayHitQuery` (`WorldStatic`) onto spawned Tier 1 tiles -> filters by `Normal.Z` and elevation `Z > 150 UU` -> spawns Poly Haven CC0 boulders/outcrops, conifer/alpine tree groves, classical pavilions on flat terraces, and `BP_AuroraWaterfall` on steep cliffs. | Convex on boulders/trunks; `NoCollision` on canopy/waterfalls; `ComponentlessPrimitives = 1` |
| **Tier 3: Near-Field Ground Scatter** | `6400` (`64 m`) | `220 m` / `280 m` | Cascades from Tier 2 -> `WorldRayHitQuery` on flat grassy/snowy slopes (`Normal.Z > 0.72`, `Z > 200 UU`) -> scatters Nanite arctic wildflowers, alpine grass tufts, and scree stones. | `NoCollision`, shadow distance culled past `6,000 UU` (`60 m`) |

**Five Coherent Continuous Biomes (mapped from `3.5 km` low-frequency `(Temp, Elev)` PCG noise):**
1. **Genesis Ring Archipelago** *(spawn cell `(0, 0)` forced so initial frame opens directly on a vegetated concentric ring valley and classical white pavilion)*
2. **Skywell Cascading Calderas** *(steep terraced bowl cliffs + multi-tier `BP_AuroraWaterfall` plumes)*
3. **Basalt Arch & Titan Monolith Fjords** *(sheer `250–450 m` stratified cliffs pierced by `60–140 m` fly-through sky tunnels)*
4. **Glacial Crown Spires** *(sharp snow-crusted alpine ridges maximizing Aurora Borealis Lumen bounce light)*
5. **Aurora Citadel Reefs** *(sparse elevated circular cliff plateaus crowned by `SM_AuroraCitadel_Hub` + local `BP_StarshipCorridor`)*

### 2. Blender 5.3 Nanite Asset Kit & Vertex-Color Contract

* **Geometry density & scale:** Applied transforms (`1 Blender meter = 100 UE UU`), `.glb` export (`50k–220k` tris for Tier 1/Hero Nanite, `< 500` tris for Tier 0 proxies), `Z = -8 m` ocean skirt extrusion.
* **4-Channel Vertex-Color Contract (`COLOR_0`):** `R` = ridge/edge wear, `G` = upward shelter snow/moss, `B` = crevice AO, `A` = megastructure emissive trim mask.
* **Poly Haven CC0 Asset Fetcher:** Login-less public API download of 2K PBR PNG maps with DirectX `nor_dx` normals + 3 CC0 photogrammetry boulder models.
* **PVE Foliage Gate:** Smoke-test `ProceduralVegetationEditor` on 1 conifer in PIE; adopt if clean, or fall back immediately to Blender Nanite foliage kit (`SM_Pine_A/B`, `SM_UmbrellaTree_A`, `SM_WildflowerClump`).

### 3. Master Materials, Atmosphere, Infinite Water & Aurora Borealis

* **Master Materials:** `M_Aurora_WorldRock` (3-frequency triplanar + `DistanceToNearestSurface` shoreline wetness), `M_Aurora_Megastructure`, `M_Aurora_Water` (`SingleLayerWater` with world-space UVs for swim-free XZ tracking), `M_Aurora_SkyAurora` (24-step volumetric magnetic-curtain shader), `M_Aurora_Foliage`.
* **`BP_AuroraSkyController` & `MPC_AuroraTimeOfDay`:** Smooth Daylight (`95,000 lux`) -> Golden Hour (`1,200 lux`) -> Peak Aurora Night (`DirectionalLight_AuroraMoon` emerald-cyan Lumen bounce + `CelestialVault` stars + duplicated `MI_VolumetricCloud_Aurora` with terrain shadows + `BP_AuroraBorealisCurtains` / `NS_AuroraCurtains` sitting at `4.5–9 km` above clouds).
* **`BP_InfiniteAuroraOcean` & `BP_HorizonRingBackdrop`:** Quantized `50 m` XZ-snapping ocean plane + far northern Horizon Ring backdrop.

### 4. RTX 4050 (6 GB VRAM) & 16 GB RAM Budget (`DefaultEngine.ini`)

* `r.Streaming.PoolSize=1800`, `r.Streaming.LimitPoolSizeToVRAM=1`, `r.VT.PoolSizeScale=0.75`, `r.Nanite.Streaming.StreamingPoolSize=384`, `r.Nanite.MaxPixelsPerEdge=2`, `r.Shadow.Virtual.MaxPhysicalPages=2048`, `r.Lumen.HardwareRayTracing=0`, `r.Lumen.Reflections.MaxRoughnessToTrace=0.3`, `r.Lumen.Reflection.MaxRoughnessToTraceForFoliage=0.0`, `r.ScreenPercentage=70`, `pcg.FrameTime=2.5`, `pcg.RuntimeGeneration.ISM.ComponentlessPrimitives=1`.
* Sequential execution discipline: run Blender headless batch exports while UE 5.8 is closed to keep peak RAM inside 16 GB.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Looping World-Partition Mega-World (`4–6 km` `ALandscape` / `MeshPartition` + Horizon Wrap)
* **Pros:** Native `ALandscape` sculpting, Landscape RVT ground blending, native `WaterBodyRiver` splines, pre-baked HLODs, zero runtime PCG generation cost.
* **Cons:** Finite authored geography repeating via fog-masked teleport wrapping rather than infinitely generating novel terrain; `MeshPartition` is experimental in UE 5.8.
* **Reason for Rejection:** Rejected by author: prioritized genuinely unbounded, infinitely generated world exploration over a looping finite basin.

### Alternative B: Hybrid Core-and-Expanse (`4 km` World Partition Core + Infinite Runtime PCG Expanse)
* **Pros:** Combines art-directed landmark hydrology in a central core with unbounded outward procedural islands.
* **Cons:** Maintains two terrain and material pipelines (`ALandscape` + modular PCG tiles), creates a core-to-expanse seam at `r = 2 km`, and increases concurrent VRAM pressure.
* **Reason for Rejection:** Rejected by author: selected a single unified Runtime PCG Tile World pipeline instead of dual terrain paradigms.

### Alternative C: Hybrid Fab Quixel Megascans + Blender 5.3 Hero Megastructures
* **Pros:** Immediate access to scanned Quixel Megascans cliffs, rocks, and foliage via `FabToolset.InstallFabListing`.
* **Cons:** Requires external Epic/Fab browser login and EULA acceptance, plus manual down-capping of 4K/8K downloads to fit the `1,800 MB` VRAM pool.
* **Reason for Rejection:** Rejected by author: selected a 100% local/offline CC0 pipeline (Blender 5.3 + Poly Haven CC0 + UE 5.8 PVE) with zero external account dependencies.

### Alternative D: Delete Both Thunder Passage V3 and V2 Three.js WebGPU App
* **Pros:** Leaves `d:\Project\aurora-world` exclusively dedicated to UE 5.8 + Blender 5.3 scripts and docs.
* **Cons:** Removes the existing V2 WebGPU browser visualization and GitHub Pages deployment source from `main`.
* **Reason for Rejection:** Rejected by author: retained the V2 Three.js WebGPU app and `scripts/blender/` in `d:\Project\aurora-world` while removing only Thunder Passage V3.

--------------------------------------------------------------------------------

## Non-Functional Requirements

* **Performance & VRAM Latency:** PIE @ `1920×1080` (`r.ScreenPercentage=70` TSR) >= `45 FPS` (target `60 FPS`), frame time `<= 22.2 ms`, `99th` percentile hitch during `80 m/s` flight across `512 m` PCG boundaries `<= 28 ms`, GPU VRAM `<= 5,300 MiB` (`nvidia-smi`), UE process RAM `<= 9.5 GB`.
* **Visual & Geometry Invariants:** Zero underside gaps on water-skirted tiles; verified DirectX normal orientation; zero `/Engine/` asset mutations; zero hard ocean pop-in within `12 km` sightline.
* **Rollback & Safety:** Git commit immediately after Thunder Passage deletion; `AssetTools.save_assets` before and after every bulk UE 5.8 MCP phase.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Phase 1 — Delete Thunder Passage & Repair Toolchain
1. Delete `src/passage/`, `scripts/v3/`, `public/assets/v3/`, `tests/passage.test.ts`, `e2e/verify-passage-v3.mjs`.
2. Restore `src/main.ts`, `index.html`, and `.gitignore` to boot V2 Aurora World cleanly.
3. Delete `E:\UnrealProjects\AuroraWorldUE5 5.8\ImportFromBlender\`, `E:\UnrealProjects\AuroraWorldUE5 5.8\Scripts\import_aurora_passage.py`, and stale `E:\UnrealProjects\AuroraWorldUE5\`.
4. Configure `E:\UnrealProjects\AuroraWorldUE5 5.8\Config\DefaultEngine.ini` and `AuroraWorldUE5.uproject` (`CelestialVault`, `ProceduralVegetationEditor`, RTX 4050 VRAM caps).
5. Update Blender 5.3 MCP addon via `uvx mcp-for-blender install-addon`.

### Phase 2 — Local CC0 Asset Fetch & Blender 5.3 Modular Nanite Kit
6. `scripts/ue5_blender/fetch_cc0_ue5_assets.py`: fetch Poly Haven CC0 2K PBR PNGs (`nor_dx`) + CC0 photogrammetry boulders + `asset_manifest.json`.
7. `scripts/ue5_blender/kit_utils.py`: Blender 5.3 `bmesh`/GLB/proxy/4-channel vertex-color + water-skirt toolkit.
8. `scripts/ue5_blender/build_biome_tiles.py`: Tier 1 modular biome tiles + Tier 0 `<500 tri` proxies.
9. `scripts/ue5_blender/build_hero_megastructures.py`: Genesis Rings, Titan Wall Arch, Window Monolith, Ribbed Arch, Aurora Citadel, Sanctuary, Horizon Ring, Starships.
10. `scripts/ue5_blender/build_foliage_fallback.py`: Opaque Nanite pine/umbrella trees & wildflowers.

### Phase 3 — UE 5.8 Import, Master Materials, Sky/Clouds, Infinite Ocean & Volumetric Aurora
11. Launch UE 5.8, verify clean boot log CVars, create `/Game/AuroraWorld/...` folders.
12. Verify 1:1 metric scale on first import, then batch-import all meshes & textures (`MaxTextureSize=2048`, Nanite enabled, convex collision on colliders only).
13. Run gated PVE foliage smoke test (fallback to Blender Nanite kit on any failure).
14. Author `MPC_AuroraTimeOfDay` and Master Materials (`M_Aurora_WorldRock`, `M_Aurora_Megastructure`, `M_Aurora_Water`, `M_Aurora_SkyAurora`, `M_Aurora_Foliage`) + Material Instances.
15. Create `/Game/AuroraWorld/Maps/L_EndlessAuroraWorld` with `BP_AuroraSkyController`, `CelestialVault`, `VolumetricCloud`, `ExponentialHeightFog`, `PostProcessVolume`, `BP_AuroraBorealisCurtains`, `NS_AuroraCurtains`, `BP_InfiniteAuroraOcean`, `BP_HorizonRingBackdrop`.

### Phase 4 — Unbounded 4-Tier PCG Endless World & Explorer Pawn
16. Author `/Game/AuroraWorld/PCG/PCG_EndlessAuroraWorld` + `BP_EndlessAuroraGenerator` (Hi-Gen `204800 / 51200 / 12800 / 6400`).
17. Author `BP_AuroraWaterfall`, `NS_WaterfallMist`, `BP_StarshipCorridor`, `BP_AuroraExplorerPawn`, `GM_AuroraExplorer`.

### Phase 5 — Automated Look-Dev & RTX 4050 PIE Verification
18. Capture and refine 6 canonical `CaptureViewport` frames (Daylight Spawn, Golden Hour Shafts, Peak Aurora Night, Skywell Waterfall, 5 km Endless Flight, Aurora Citadel Fly-Through).
19. Run PIE 1080p flight test `>= 6 km` across 3+ biomes verifying `FPS >= 45`, `VRAM <= 5,300 MiB`, bounded PCG cleanup, and zero DX12/log errors.

--------------------------------------------------------------------------------

*Drafted with EGM*
