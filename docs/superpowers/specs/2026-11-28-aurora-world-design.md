# Aurora World — Architectural Design Specification

> **Status:** Ready for Approval *(Passed independent WebGPU Builder Check & Context7 latest-API verification)*
> **Target Project Location (Agent Call):** `C:\Users\Admin\.gemini\antigravity\scratch\aurora-world` *(user may relocate to `D:\Project\aurora-world` if preferred)*

---

## 1. Intent & Why

Build **Aurora World**: a GPU-accelerated, browser-native, continuous 3D open world uniting all **11 reference scenes** into one breathtaking, living visualization experience.

The user's core goal is **pure cinematic realism and presence ("feels so real")**—open the browser, pass an atmospheric loading screen, and step directly into first-person POV standing in a vast sunlit valley of colossal vegetated stone rings, swirling volumetric cloud vortices, thundering multi-tier waterfalls, sparkling downhill rivers, wind-rippled flower meadows, and starships cruising through monumental stone arches under a sky capable of transitioning from crisp photographic daylight into shimmering Aurora Borealis twilight.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **One Continuous Living World (`6 km × 6 km`):** Seamlessly integrate all **11 reference landmarks** inside one navigable `6 km × 6 km` central basin (`x, z ∈ [-3000, +3000]`) overlooked by a colossal northern **Horizon Ring (#6)** (`14 km` planetary arc), with 11 grounded **Vista Waypoints** reproducing each reference image's iconic framing without overlap.
2. **State-of-the-Art Browser Realism (WebGPU + TSL + Bruneton Atmosphere):** Combine **Three.js `WebGPURenderer` (`r183+`) + TSL (`three/webgpu`, `three/tsl`)** (with automatic WebGL 2 fallback) and **`@takram/three-atmosphere/webgpu`** for physically-based Bruneton Rayleigh/Mie atmospheric scattering, true aerial perspective, **`CSMShadowNode` volumetric sun light shafts (god rays)** streaming through giant stone arches, custom **3D-noise volumetric cloud raymarching**, real **CC0 scanned PBR triplanar terrain**, reflective rivers & misting waterfalls, 100k+ GPU-instanced grass/trees, live multi-class starships with contrails, and **`AgXToneMapping` HDR `RenderPipeline`** post-processing.
3. **Immediate First-Person Immersion:** Minimal dark atmospheric loading screen (precompiling WebGPU shaders & loading textures) fading directly into `1.75 m` eye-level POV at **Vista #1 (Genesis Ring Valley)** with zero cluttered game menus.
4. **Effortless Exploration:** True human-scale walking across all terrain/valleys + toggleable **Smooth Free Flight (`F`)** to soar right through stone rings, cliff tunnels, and around the Aurora Citadel, plus **11 Vista Fast-Travel Waypoints** (`1–9, 0, -`), **Daylight ↔ Aurora Twilight** slider, and **Photo Mode (`P`)**.
5. **Hybrid Asset Architecture (Choice 1A):** Ship real **bundled CC0 scanned PBR terrain & water textures** (~15–25 MB compressed WebP/KTX2) on launch #1 alongside high-craft procedural palaces, Aurora Citadel, trees, and starships—backed by a clean `public/assets/manifest.json` so AI-generated or Blender `.glb` hero models can be dropped in later with zero engine rewrites.
6. **Procedural Spatial Audio (Agent Call):** Zero-dependency Web Audio soundscape (altitude-reactive wind, positional waterfall/river roar, Doppler starship flyby hum, subtle aurora ambient pad).

### Non-Goals
- No combat, health bars, RPG quests, inventory, NPC dialogue, or multiplayer networking.
- No Unity/Unreal WASM builds or monolithic Blender terrain sculpts.
- No full 3D walkable building interiors or elevated floating deck foot-collision in v1 (per **Choice 2A**).

### Anti-Goals (Failure Conditions Even If Code Runs)
- **Plastic / Cartoon Look:** Flat untextured green geometry, uniform gray fog, hard-edged cloud cards, or blown-out ACES highlight clipping.
- **Scale Collapse:** Z-fighting on distant rings, clipped far-plane slicing the Horizon Ring, or oversized grass/noise textures that make kilometer-scale cliffs feel like a miniature.
- **Runtime Stutter:** Dropping below 45 FPS on desktop RTX 4050 (`High` preset @ 1080p) or shader compilation freezes mid-flight (mitigated by loading-screen pipeline pre-warming).
- **HUD Clutter:** Persistent debug overlays or forms obscuring the 16:9 cinematic frame.

---

## 3. Verified Technology Stack (Context7 Source-Cited)

Every core graphics dependency and API below was verified directly against latest official documentation via Context7:

| Layer | Technology & Verified Entrypoint | Official Source |
| :--- | :--- | :--- |
| **Core Engine** | `three` (`>= 0.183.0`) via `three/webgpu` & `three/tsl` (`WebGPURenderer` with automatic transparent WebGL 2 fallback) | [`mrdoob/three.js` — WebGPURenderer Docs](https://github.com/mrdoob/three.js/blob/dev/docs/pages/WebGPURenderer.html.md) |
| **Frame Graph & Post-FX** | `THREE.RenderPipeline`, `pass()`, `mrt()`, `bloom()` (`three/addons/tsl/display/BloomNode.js`), `lensflare()` (`LensflareNode.js`), `AgXToneMapping` | [`webgpu_postprocessing_bloom.html`](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_postprocessing_bloom.html) · [`webgpu_postprocessing_lensflare.html`](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_postprocessing_lensflare.html) |
| **Physical Sky, Aerial Perspective & God Rays** | `@takram/three-atmosphere/webgpu` + `@takram/three-geospatial/webgpu`: `AtmosphereContext`, `skyBackground`, `skyEnvironment` (auto-updating PMREM), `AtmosphereLight` + `AtmosphereLightNode`, `aerialPerspective(colorNode, depthNode, shadowLengthNode)`, `shadowLength(csmShadowNode, viewZUnitNode)`, `dithering`, `Ellipsoid.WGS84.getNorthUpEastFrame` world-origin rebasing | [`takram-design-engineering/three-geospatial` — WEBGPU.md](https://github.com/takram-design-engineering/three-geospatial/blob/main/packages/atmosphere/WEBGPU.md) |
| **Cascaded Shadows** | `CSMShadowNode` (`three/addons/csm/CSMShadowNode.js`) — 4 cascades, `mode: 'practical'`, `maxFar: 2200`, feeding both crisp terrain/arch shadows and Takram `shadowLength` sun shafts | [`webgpu_shadowmap_csm.html`](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_shadowmap_csm.html) · [`CSMShadowNode.html.md`](https://github.com/mrdoob/three.js/blob/dev/docs/pages/CSMShadowNode.html.md) |
| **Volumetric Cloud Raymarching** | Custom TSL scene-depth raymarching pass using `THREE.Data3DTexture` (`texture3D`), `getViewPosition`, `interleavedGradientNoise(screenCoordinate.xy)`, `Loop`, Beer-Lambert transmittance, and Henyey-Greenstein Mie silver-lining scattering | [`webgpu_postprocessing_fog.html`](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_postprocessing_fog.html) |
| **Triplanar PBR Terrain** | `MeshStandardNodeMaterial` + TSL `triplanarTextures(texX, texY, texZ, scale, positionWorld, normalWorld)` | [`mrdoob/three.js` — TSL.html](https://github.com/mrdoob/three.js/blob/dev/docs/pages/TSL.html) |
| **Water Surfaces** | `WaterMesh` (`three/addons/objects/WaterMesh.js`) for planar lakes & sea bay + custom flowing TSL river & waterfall ribbon shaders | [`webgpu_ocean.html`](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_ocean.html) |
| **Depth Precision** | `reversedDepthBuffer: true` on `WebGPURenderer` (`near = 0.35 m`, `far = 30,000 m`) — *explicitly verified in Slice 1 alongside `CSMShadowNode` and `aerialPerspective` depth reconstruction, with clean fallback to standard float depth (`near = 0.5, far = 25,000`) if any shadow/depth-node interaction occurs* | [`webgpu_reversed_depth_buffer.html`](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_reversed_depth_buffer.html) |
| **GPU Compute Guardrail** | Core terrain, clouds, water, and grass MUST run via TSL nodes across both WebGPU and WebGL 2; optional GPU compute passes (`instancedArray` / `compute()`) strictly gated behind `renderer.backend.isWebGPUBackend` | [`dgreenheck/webgpu-claude-skill`](https://github.com/dgreenheck/webgpu-claude-skill/blob/main/skills/webgpu-threejs-tsl/REFERENCE.md) |
| **Build & Test** | Vite (TypeScript strict) + Vitest (geometry/hydrology/clearance tests) + Chrome DevTools MCP (live GPU/FPS/screenshot verification) | [`vitejs/vite`](https://github.com/vitejs/vite) |

---

## 4. Constraints & Reference Source

- **Target Hardware:** Desktop Chrome/Edge on Windows 11 with dedicated GPU (user's **NVIDIA RTX 4050 6GB Laptop GPU**, i7-13620H, 16GB RAM), with automatic WebGL 2 fallback and `Ultra` / `High` / `Balanced` presets.
- **Collision & World Bounds (User Choice 2A):**
  - **Walk Mode:** Grounded via the continuous deterministic 2.5D heightfield `getTerrainHeight(x, z)` (`1.75 m` eye height), with soft terrain slope resistance (`> 52°`), shallow-water wading stop (`waterLevel - 0.6 m`), and simple solid proximity clip blockers around exterior architectural structures.
  - **Free Flight Mode:** Full 3D flight everywhere inside the `6 km × 6 km` basin — fly cleanly *through* all 7 Genesis Rings (#1), the 5 Perforated Titan Wall tunnels (#4), Canopy Oculus (#5), Ribbed River Valley arches (#10), Window Monolith hole (#11), and right around the Aurora Citadel (#8) (with minimum terrain-clearance cushion and simple convex exclusion around solid structure cores so you don't clip inside solid walls).
  - **Basin Rim Boundary:** Smooth atmospheric wind pushback + subtle HUD compass hint beyond `r > 2,950 m` from origin, keeping the `14 km` northern **Horizon Ring (#6)** an awe-inspiring distant planetary backdrop without needing `18 km` close-up terrain streaming.
- **Visual Reference Source:** All 11 reference images uploaded in this session (`C:/Users/Admin/.gemini/antigravity/brain/f0830eae-146f-4b8f-974c-9db8652a0b70/.user_uploaded/media_1795876152750_ea810150.jpg` through `...587f0314.jpg`) will be copied into `docs/references/` on repo creation for side-by-side visual sign-off under one unified high-noon directional sun (`azimuth 205°`, `elevation 48°` at `skyPhase = 0.0`).

---

## 5. Approaches Considered & Selected Choice

| Approach | Summary | Trade-Offs | Verdict |
| :--- | :--- | :--- | :--- |
| **1. Pure Procedural WebGPU** | 100% TypeScript + TSL shaders, zero external textures/models. | Smallest load (<5 MB); surfaces read slightly stylized up close. | Used as built-in offline fallback layer inside Approach 2. |
| **2. Hybrid Three.js WebGPU + Bundled CC0 PBR & Selective `.glb` Slots** | `WebGPURenderer` + `@takram/three-atmosphere/webgpu` + TSL volumetric clouds + bundled CC0 scanned PBR terrain/water maps + high-craft procedural hero structures with drop-in `.glb` manifest slots. | Highest continuous-world browser photorealism; full dynamic daylight-to-aurora transitions; ~15–25 MB initial PBR payload, upgradeable piece-by-piece with AI `.glb` models. | **SELECTED** (approved by user, Choices **1A + 2A**). |
| **3. Continuous Shell + Embedded 3D Gaussian Splats** | Embed static AI 3DGS pockets inside a Three.js world. | Static lighting breaks Daylight ↔ Aurora shifts; massive downloads; seams/artifacts in free flight. | Rejected. |

---

## 6. Unified World Geography — All 11 Landmarks (`6 km × 6 km` Basin)

**Coordinate Convention (Agent Call):** Right-handed Y-up (`1 unit = 1 meter`). `-Z` is North (toward Aurora Citadel and Horizon Ring), `+Z` is South (spawn meadow), `+X` is East, `-X` is West. Sea/bay level is `y = 0 m`. All 10 interior landmarks maintain `>= 900 m` center-to-center separation so every Vista camera stands on solid ground with unobstructed iconic sightlines and zero landmark or cloud volume collisions.

**Strictly Monotonic Downhill Hydrology Invariant (Agent Call):**
- **Main Spine:** `#8 Aurora Citadel` Crater Lake (`148 m`) → Plateau Rim Waterfall → Upper River Canyon (`52 m`) → `#10 Ribbed River Valley` (`52 m → 34 m`) → `#3 Skywell Basin Lake` (`18 m`) → West Gorge Outflow (`18 m → 0 m`) → `#9 Cloud Sea Bay` (`0 m` sea level).
- **East Tributary:** `#5 Canopy Oculus` Glade Pool (`46 m`, fed by its `260 m` overhead oculus waterfall) → East Gorge Stream (`46 m → 18 m`) → drains west into `#3 Skywell Lake` (`18 m`).
- **Northeast Tributary:** `#7 Crown Spire` Alpine Lake (`55 m`) → Northeast Stream (`55 m → 38 m`) → drains southwest into `#10 Ribbed River Valley` (`38 m`).

```mermaid
flowchart TD
    HR["#6 Horizon Ring & Cloud Cascade — 14 km Northern Sky Arc"]
    CG["#2 Cloudgate Sanctuary (-1750, 135, -1550)"]
    AC["#8 Aurora Citadel (0, 145, -1600) — Crater 148m"]
    CS["#7 Crown Spire (+1850, 55, -1550) — Lake 55m"]
    TW["#4 Perforated Titan Wall (-1650, 45, +1150)"]
    RV["#10 Ribbed River Valley (0, 42, -550) — 52m to 34m"]
    WM["#11 Window Monolith (+1800, 75, -250)"]
    CB["#9 Cloud Sea Bay (-1950, 0, -250) — Sea Level 0m"]
    SF["#3 Skywell Falls (0, 18, +420) — Lake 18m"]
    CO["#5 Canopy Oculus (+1450, 46, +580) — Pool 46m"]
    GR["★ SPAWN: #1 Genesis Ring Valley (0, 26, +2650)"]

    HR -. looms behind .-> AC
    AC == "Waterfall & River 148m→52m" ==> RV
    CS == "NE Tributary 55m→38m" ==> RV
    RV == "Main River 34m→18m" ==> SF
    CO == "East Tributary 46m→18m" ==> SF
    SF == "West Outflow 18m→0m" ==> CB
    GR -- "Clear North Sightline" --> SF
    CG -. "NW Rim Vista" .-> AC
    TW -. "SW Cliff Corridor" .-> CB
    WM -. "East Alpine Pass" .-> CS
```

### Landmark Registry & Iconic Vista Specs (All Vistas Grounded & Non-Overlapping)

| # | Name | Ref Image | Center `(x, y, z)` m | Grounded Vista Pos → Target `(x, y, z)` | Signature Geology & Structures | Signature Living Element |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Genesis Ring Valley** *(Spawn)* | `...ea810150.jpg` | `(0, 22, 1720)` | `(0, 28, 2650)` → `(0, 165, 1450)` | 7 colossal concentric vegetated rock ring-arches (`z = 2100..1350`, radii `230–340 m`, ring centers `y = 210 m`) receding north; purple-blue wildflower meadow; wide classical white palace at `(0, 22, 2250)`. | Swirling inner-rim cloud band; starship squadrons gliding straight through the 7 rings; wind-rippled flower meadow. |
| **2** | **Cloudgate Sanctuary** | `...47cb84c2.jpg` | `(-1750, 135, -1550)` | `(-2020, 162, -1120)` → `(-1730, 240, -1650)` | Sweeping emerald hillside amphitheater cradling a cliff-carved classical temple & tall central spire along a sheer limestone ridge. | Enormous toroidal swirling cloud vortex opening to blue sky directly behind the temple spire. |
| **3** | **Skywell Falls** | `...9f8b1318.jpg` | `(0, 18, 420)` | `(0, 44, 860)` → `(0, 240, 320)` | Concentric terraced bowl cliffs (`radius 360 m`) draped in dark pines surrounding a glassy `y = 18 m` lake (`> 450 m` clear of `#1` rings). | Towering vertical spiraling cloud tunnel opening to blue sky; 4 multi-tier colossal waterfalls plunging into the lake with mist plumes. |
| **4** | **Perforated Titan Wall** | `...e00ee695.jpg` | `(-1650, 45, 1150)` | `(-1180, 54, 1520)` → `(-1650, 240, 1140)` | Sheer `620 m`-tall emerald mountain wall pierced by 5 huge organic circular sky-tunnels (`60–140 m` diameter); tiny clustered hillside village at its foot. | Sunlit cloud banks drifting behind the circular cliff openings; patrol starships threading the upper sky-tunnels. |
| **5** | **Canopy Oculus** | `...b0c2138e.jpg` | `(1450, 46, 580)` | `(1420, 54, 960)` → `(1460, 200, 480)` | Overhanging white-limestone ring cavern blanketed in dense umbrella-crowned emerald trees, framing nested stone arches (`y = 46 m` glade). | Towering central waterfall plunging from an overhead blue-sky oculus (`y = 260 m`) into the glade pool draining west to `#3`. |
| **6** | **Horizon Ring & Cloud Cascade** | `...8934508f.jpg` | `(0, -1500, -7500)` *(Mesa `-680, 38, -2350`)* | `(-720, 64, -1920)` → `(-420, 950, -5200)` | Planetary-scale `14 km` ribbed megastructure arc sweeping `8.5 km` into the northern sky behind a solitary dark stepped basalt mesa on grassy plains. | Immense diagonal avalanche/cascade of dense volumetric clouds pouring continuously out of the colossal ring mouth. |
| **7** | **Crown Spire** | `...740ab26f.jpg` | `(1850, 55, -1550)` | `(1810, 62, -1040)` → `(1860, 380, -1600)` | Steep verdant alpine ridge rising to a `460 m` snow-capped rocky summit across a tranquil reflective `y = 55 m` mountain lake. | Towering convective mushroom cloud column rising from the summit and flaring into a colossal horizontal ring-cloud halo. |
| **8** | **Aurora Citadel** | `...30093ae4.jpg` | `(0, 145, -1600)` | `(320, 198, -960)` → `(0, 330, -1600)` | Elevated circular cliff plateau (`y = 145 m`, crater lake `148 m`) crowned by a `600 m`-wide futuristic white ringed saucer citadel on sweeping curved pylons. Vista `#8` stands on a grounded SE canyon overlook ridge (`z = -960`). | Churning central updraft cloud pillar beneath the saucer; starships banking, circling, and docking along the upper ring; main river spilling south off the plateau lip. |
| **9** | **Cloud Sea Bay** | `...83e0a9cc.jpg` | `(-1950, 0, -250)` | `(-1580, 72, 140)` → `(-2020, 130, -320)` | Dramatic overhanging cliff-terrace forest (`y = 180 m`) supporting cascading white classical colonnade cities above a curved turquoise sea-level bay (`y = 0 m`). | Tall cliff waterfalls dropping into a sweeping curved wave of dense white clouds rolling onto the coastline. |
| **10** | **Ribbed River Valley** | `...600ef16d.jpg` | `(0, 42, -550)` | `(95, 50, -120)` → `(-20, 145, -660)` | 6 monumental curved grass-and-rock arch ribs arching over the winding `y = 52 → 34 m` main river and a tiny sunlit white valley castle, framed by spreading ancient meadow trees. | Sparkling winding river current; starships sweeping low beneath the stone arch ribs; dappled wind-swaying tree shadows. |
| **11** | **Window Monolith** | `...587f0314.jpg` | `(1800, 75, -250)` | `(1350, 84, 160)` → `(1820, 290, -280)` | Towering rugged pale-limestone mountain peak pierced by a giant circular sky window overlooking green alpine meadows. | Animated roaring avalanche/plume of thick white volumetric clouds cascading down the monolith's western flank. |

---

## 7. Rendering & Visual Realism Architecture

### 7.1 `RenderPipeline` Frame Graph (`three/webgpu` + `@takram/three-atmosphere/webgpu`)
1. **Main HDR Scene Pass (`pass(scene, camera)` with MRT `{ output, emissive, viewZUnit }`):** Renders terrain, all 11 megastructures, instanced grass/trees, starships, and `skyBackground()` with 4-cascade `CSMShadowNode` sun shadows (`2048 × 2048` per cascade on `High`/`Ultra`) + `AtmosphereLight` + `skyEnvironment()` live PMREM reflections.
2. **Half-Resolution Volumetric Cloud Raymarching Pass (TSL):** Samples scene depth (`getViewPosition`) and raymarches our tiled `96³` `THREE.Data3DTexture` 3D Perlin-Worley/Tri-Noise modulated by **8 analytical landmark cloud SDFs** (#1 rim collar, #2 torus portal, #3 spiral funnel, #6 horizon cascade, #7 summit mushroom+halo, #8 citadel updraft, #9 curved cloud sea, #11 monolith avalanche) with `interleavedGradientNoise` jitter, Beer-Lambert self-shadowing, and Henyey-Greenstein Mie silver-lining sunlight. Bilaterally composited over scene color before aerial perspective.
3. **Bruneton Aerial Perspective & Volumetric Sun Shafts:** Passes color, depth, and `shadowLength(csmShadowNode, viewZUnitNode)` through Takram's `aerialPerspective(...)` node—automatically bathing distant `1–15 km` cliffs and rings in physically accurate blue atmospheric haze while carving real volumetric sun shafts through stone arches!
4. **Transparent & Emissive Atmosphere Pass:** `WaterMesh` lakes/bay, flowing TSL rivers, velocity-warped waterfall ribbons + rising mist plumes, near-field cloud ribbons inside `#1` rings, starship condensation contrails, and animated **Aurora Borealis plasma curtains** (fading in seamlessly when `skyPhase > 0.55`).
5. **Cinema Post-Processing:** Selective HDR `bloom()` driven by high-intensity highlights + MRT `emissive` (starship engines, citadel ring lights, aurora ribbons, sunlit cloud edges), subtle `lensflare()` when looking past stone arches toward the sun, **`AgXToneMapping`**, and **`dithering`** to eliminate sky gradient banding.

### 7.2 Triplanar CC0 PBR Terrain & Megastructures (Choice 1A)
- **Bundled CC0 PBR Texture Pack (`public/assets/textures/`, ~15–25 MB compressed WebP/KTX2):**
  - *Striated Limestone / Basalt Cliff* (albedo + normal + roughness)
  - *Lush Alpine Meadow Grass* (albedo + normal + roughness)
  - *High-Altitude Alpine Snow* (albedo + normal + roughness)
  - *Animated Water Normal Map* (for `WaterMesh` and flowing rivers)
  - Sourced directly from CC0 libraries (Poly Haven / AmbientCG) via a reproducible build/setup script (`scripts/fetch-pbr-assets.mjs`) AND verified present in `public/assets/textures/` before delivery, with automatic procedural TSL noise fallback if any map fails to load.
- **TSL Triplanar Material:** Uses `triplanarTextures` across world-space X/Y/Z axes blended smoothly by slope (`normalWorld.y`), altitude (`positionWorld.y`), and waterfall/river wetness masks, plus macro color-variation noise to eliminate tiling repetition across kilometer-scale cliffs!

### 7.3 Living Ecosystems & Starship Corridors
- **Camera-Relative Instanced Meadows:** Snapped instanced grass & purple-blue wildflower grid (`~140 m` active ring around camera, 80k–150k blades on `High`/`Ultra`) sampling `getTerrainHeight(x, z)`, rejecting steep rock and underwater areas, driven by multi-octave TSL wind-gust vertex displacement.
- **Multi-Biome Instanced Trees:** Umbrella canopy trees (`#5`, `#10`), dense alpine conifers (`#3`, `#4`, `#7`, `#9`), and distant cluster LODs beyond `550 m`.
- **3-Class Starship Fleet:** *Sky-Skiff Scouts* (agile trios threading Genesis Rings `#1` and Ribbed Valley `#10`), *Atmospheric Cruisers* (patrolling `#2 → #4 → #8`), and *Aurora Carriers* (slow colossal ships orbiting Aurora Citadel `#8`). Closed 3D Catmull-Rom flight corridors mathematically verified for arch clearance, with curvature-driven banking roll, glowing HDR engines, blinking beacons, and fading contrail ribbons.

### 7.4 Progressive Hero `.glb` Override Registry
- `public/assets/manifest.json` defines optional Draco/Meshopt `.glb` slots (`palace_classical`, `citadel_ring`, `village_cluster`, `valley_castle`, `tree_canopy`, `tree_pine`, `starship_scout`, `starship_cruiser`, `starship_carrier`).
- On launch #1, every structure is built by a dedicated high-craft procedural architectural/vessel generator (multi-tier classical colonnades/domes, multi-deck backlit white saucer Citadel, layered hulls). Dropping a `.glb` into `public/assets/models/` and registering it in `manifest.json` swaps it in cleanly on reload with zero code changes.

---

## 8. Experience Flow, Controls & Audio

### Boot Flow
1. Full-screen atmospheric dark slate/indigo overlay featuring a minimalist glowing ring (`A U R O R A   W O R L D`) and real stage progress (*Terrain & Hydrology → 11 Megastructures → PBR Textures → Compiling WebGPU Shaders → Ready*).
2. Single **`[ ENTER WORLD ]`** button cleanly unlocks Pointer Lock + Web Audio, followed by a `1.2 s` exposure fade-in directly onto **Vista #1 (Genesis Ring Valley)** at `1.75 m` eye level.

### Controls & Minimal Immersion HUD (Agent Call)
- **Walk (Default):** `WASD` move · `Mouse` look · `Shift` sprint · `Space` jump.
- **Free Flight (`F` toggle):** Smooth inertial 3D flight · `Space`/`C` climb/descend · `Mouse Wheel` adjusts speed (`15–280 m/s`) · gentle aerodynamic roll banking.
- **11 Vista Waypoints (`1–9`, `0`, `-` or `Tab` Atlas Drawer):** Smooth `1.0 s` fade-glide directly into any landmark's iconic reference framing, grounded on solid terrain ready to walk or take off.
- **Minimal UI:** Ultra-thin top bearing compass with 11 landmark pips (`H` hides all HUD for pure Cinema Mode), soft 3-second landmark toast on zone entry, and a clean **`Tab` Glass Drawer** with 11 Vista jump cards, **Daylight ↔ Aurora Sky Slider** (plus Auto-Cycle), **Quality Preset** (`Ultra` / `High` / `Balanced`), **Audio Volume**, and **Photo Mode (`P`)** (freezes time, hides HUD, downloads clean PNG screenshot).
- **Procedural Web Audio:** Synthesized wind (altitude & speed reactive), positional waterfall/river ambience, Doppler-shifted starship flyby hums, and soft twilight aurora pad.

---

## 9. Performance Budget & Verification Gates (Superpowers + ECC)

### Runtime Targets (RTX 4050 6GB @ 1080p, `High` Preset)
- **Frame Rate:** Locked **60 FPS** (`<= 16.6 ms` frame time; never below 45 FPS during cross-valley flight).
- **Draw Calls:** `< 250` per frame (via `InstancedMesh` ecosystems/props and static geometry merging).
- **VRAM:** `< 1.5 GB` · **Cold Load:** `< 6 s` with bundled CC0 PBR textures · **Console / WebGPU Validation Errors:** `0`.

### Automated Verification
1. **Vitest Unit & Invariant Suite:** Deterministic heightfield continuity, landmark pairwise separation (`>= 900 m`), strictly downhill river spline elevation monotonicity (`#8 → #10 → #3 → #9`, `#5 → #3`, `#7 → #10`), grounded Vista elevation invariants, starship spline clearance through ring openings, and asset manifest fallback resolution.
2. **Chrome DevTools MCP Live GPU Verification:** Launch local Vite app, verify active backend (`WebGPURenderer` / WebGPU active, zero console/validation errors), verify live FPS & draw calls, and capture viewport screenshots at **Vista #1 (Spawn)**, **Vista #3 (Skywell Falls)**, **Vista #8 (Aurora Citadel)**, **Vista #10 (Ribbed River Valley)**, and **Aurora Twilight mode** for visual review against `docs/references/` before sign-off.

---

## 10. Summary of Explicit Agent Calls (For Your Review)

- **Project Path:** `C:\Users\Admin\.gemini\antigravity\scratch\aurora-world` (can move to `D:\Project\aurora-world` if you prefer).
- **6 km × 6 km Basin & Downhill Rivers:** Expanded basin from 4 km to 6 km so all 11 landmarks have `>= 900 m` clearance, grounded Vistas (including SE canyon overlook ridge for Vista `#8`), and strictly downhill river flow into `#9 Cloud Sea Bay` (`y = 0 m`).
- **Horizon Ring (`#6`):** Defined as a colossal `14 km` tilted northern sky arc looming behind the whole valley rather than an 18 km closed dome.
- **Tech Stack Upgrade (via Context7):** Adopted `three >= 0.183.0` (`WebGPURenderer` + `RenderPipeline` + `CSMShadowNode` + `WaterMesh` + `AgXToneMapping`) paired with `@takram/three-atmosphere/webgpu` (Bruneton physical sky + `aerialPerspective` + real CSM volumetric sun shafts) and a custom TSL 3D-noise SDF cloud raymarcher.
- **Exploration Extras:** Included toggleable Free Flight (`F`), `1–9, 0, -` Vista jump hotkeys, Daylight ↔ Aurora Twilight slider, Photo Mode (`P`), and procedural Web Audio.

---

## 11. Left to the Builder

- Internal `src/` directory decomposition, Vite/TypeScript compiler settings, and exact npm minor version pins.
- Exact FBM noise octaves/seeds, analytical cloud SDF shaping constants, and triplanar detail scales.
- Exact procedural mesh proportions for classical palaces, Aurora Citadel greebles, tree silhouettes, and 3 starship classes.
- Exact quality-preset constants (raymarch step counts, grass instance counts, shadow cascade resolutions, bloom/flare thresholds) and HUD glassmorphism CSS.
