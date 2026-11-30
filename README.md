# AURORA WORLD

A GPU-accelerated, browser-native continuous `6 km × 6 km` 3D open-world visualization built with **Three.js `r187` WebGPU + TSL (`three/webgpu`, `three/tsl`)**, uniting 11 colossal surreal megastructure, cloud-vortex, waterfall, and starship landmarks into a single explorable world.

## Features
- **11 Unified Landmarks & Grounded Vistas (`1–9`, `0`, `-`):** Genesis Ring Valley, Cloudgate Sanctuary, Skywell Falls, Perforated Titan Wall, Canopy Oculus, Horizon Ring & Cloud Cascade, Crown Spire, Aurora Citadel, Cloud Sea Bay, Ribbed River Valley, and Window Monolith.
- **Native WebGPU + Automatic WebGL 2 Fallback:** `THREE.WebGPURenderer`, single-pass HDR `THREE.RenderPipeline`, `CSMShadowNode`, `SkyMesh` Rayleigh/Mie physical sky + PMREM reflections, distance-gated aerial perspective, dithered radial sun shafts, selective HDR `BloomNode` + `LensflareNode`, and `AgXToneMapping`.
- **8 Iconic Volumetric Cloud Formations + Aurora Borealis:** Seamless `64³` `Data3DTexture` 3D-noise volumetric cloud vortices, ring collars, avalanches, and sky portals paired with `SkyMesh` high-altitude clouds, plus a smooth **Daylight ↔ Aurora Twilight** transition.
- **Bundled CC0 PBR Triplanar Terrain:** Real Poly Haven CC0 scanned rock, alpine grass, snow, and water normal textures (~5.8 MB) blended triplanarly via TSL `triplanarTextures` with drop-in `.glb` hero model override slots in `public/assets/manifest.json`.
- **Living World:** Strictly downhill hydrology (`#8 → #10 → #3 → #9` + tributaries), multi-tier waterfalls, GPU-instanced wind-swaying meadows & multi-biome forests, 3-class starship fleet flying verified arch-clearing Catmull-Rom corridors, and zero-dependency procedural Web Audio.

## UE 5.8 Studio Hero Showcase (Pass 12)

Companion Unreal Engine 5.8.4 + Blender 5.3 pipeline (`scripts/ue5_blender/`) orchestrated via [`EpicGames/BlenderTools`](https://github.com/EpicGames/BlenderTools) remote execution & `unreal-mcp`:

| Slide 1 · Genesis Ring Valley (PCG + 20,605 HISM Canopy Clusters) | Slide 7 · Crown Spire (UE5 Water Plugin + Planar Reflection + Volumetric Clouds) |
| :---: | :---: |
| ![Slide 1 Genesis Ring Valley](docs/ue5_captures/studio_hero_slide1_genesis_rings.png) | ![Slide 7 Crown Spire](docs/ue5_captures/studio_hero_slide7_crown_spire.png) |

- **UE5 Water Plugin + Planar Reflection:** Native `WaterBodyCustom` (`Water_Material_Lake`) paired with an FOV-matched `SceneCapture2D` planar mirror (`M_Slide7_PlanarWater` + wind ripple normals) reflecting the eroded snow-capped massif and sunlit clouds across the alpine lake.
- **High-Res 256³ OpenVDB & Multi-Layer `VolumetricCloud`:** Native 256³ sparse `.vdb` cloud volumes (`generate_pass12_vdb_clouds.py`) + Fab studio VDB packs (`Cloudz: Hi5`, `World Edge Clouds Vdb Effects Pack`) paired with multi-layer `VolumetricCloud` (`MI_VolumetricCloud_Aurora`).
- **PCG + 20,605+ Nanite HISM Cliff Canopy:** `PCG_Slide1_RingCanopy_10K` PCG graph + Nanite foliage kit (`build_pass12_blendertools_assets.py`) with 20,605 surface-raycast HISM clusters carpeting Rings 0–4 and 9,500+ low-meadow wildflower tufts.

## Controls
| Input | Action |
| :--- | :--- |
| `WASD` + `Mouse` | First-person walking (`1.75 m` eye height) & look |
| `Shift` / `Space` | Sprint / Jump |
| `F` | Toggle **Walk ↔ Free Flight** |
| `Space` / `C` (Flight) | Ascend / Descend |
| `Mouse Wheel` (Flight) | Adjust cruise speed (`15–280 m/s`) |
| `1–9`, `0`, `-` | Smooth glide to any of the 11 Iconic Vistas |
| `Tab` | Open **Aurora Atlas** (Vistas, Sky Slider, Quality, Audio, Photo Mode) |
| `H` | Toggle Zero-HUD Cinema Mode |
| `P` | Capture PNG Screenshot |

## Local Development
```bash
npm install
npm test
npm run dev
```

## Credits & Visual Inspiration

- **Visual Concept & World Design Inspiration:** **[@maxvoao](https://www.instagram.com/maxvoao/)** on Instagram — *"How to build this world..."* (11-slide concept art series). Full slide-to-landmark mapping and asset attributions are listed in [CREDITS.md](./CREDITS.md).
- **CC0 3D & PBR Assets:** [Poly Haven](https://polyhaven.com/) (CC0 1.0 Public Domain) and [Three.js](https://threejs.org/) `waternormals.jpg` (MIT).

## License

Source code, shaders, and pipeline scripts in this repository are licensed under the [MIT License](./LICENSE).

Third-party scanned PBR textures and boulders from Poly Haven retain their **CC0 1.0** public domain dedication. Original concept artwork and reference images under `docs/references/` belong to **@maxvoao** (`https://www.instagram.com/maxvoao/`), are excluded from the MIT License, and remain the property of their creator.
