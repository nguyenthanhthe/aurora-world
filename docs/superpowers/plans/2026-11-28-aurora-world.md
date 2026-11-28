# Aurora World Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Aurora World**, a GPU-accelerated, browser-native continuous `6 km × 6 km` 3D open world uniting all 11 reference scenes with first-person exploration, smooth flight, Bruneton physical atmosphere + volumetric god rays, raymarched volumetric cloud formations, bundled CC0 PBR triplanar terrain, downhill rivers & waterfalls, GPU-instanced meadows/forests, live 3-class starship corridors, Daylight ↔ Aurora twilight transition, and procedural Web Audio.

**Architecture:** Vite + TypeScript strict single-page application driven by Three.js **`WebGPURenderer` (`three/webgpu`)** and **TSL (`three/tsl`)** (automatic transparent WebGL 2 fallback), composed via **`THREE.RenderPipeline`** with **`@takram/three-atmosphere/webgpu`** (world-origin rebased Bruneton sky, `skyEnvironment` PMREM, `aerialPerspective`, and `CSMShadowNode` `shadowLength` sun shafts), a half-resolution TSL 3D-noise analytical-SDF volumetric cloud raymarcher, bundled CC0 triplanar PBR terrain maps with procedural fallbacks, and an `AssetRegistry` supporting hot-swappable `.glb` hero landmarks.

**Tech Stack:** TypeScript 5, Vite, Vitest, `three >= 0.183.0` (`three/webgpu`, `three/tsl`, `three/addons/*`), `@takram/three-atmosphere` (`@takram/three-atmosphere/webgpu`), `@takram/three-geospatial` (`@takram/three-geospatial/webgpu`), Web Audio API, Chrome DevTools MCP (visual/GPU verification).

**Spec:** `C:\Users\Admin\.gemini\antigravity\brain\f0830eae-146f-4b8f-974c-9db8652a0b70\aurora-world-design.md` *(copied to `docs/superpowers/specs/2026-11-28-aurora-world-design.md` in Task 1)*.

---

## Global Constraints

- **Project root:** `C:\Users\Admin\.gemini\antigravity\scratch\aurora-world` (recommended active workspace once created).
- **Engine floor:** `three >= 0.183.0` using `three/webgpu`, `three/tsl`, `THREE.RenderPipeline`, `CSMShadowNode`, `WaterMesh`, `AgXToneMapping`, and `@takram/three-atmosphere/webgpu` (`>= 0.182.0` peer). Never import legacy `EffectComposer` or raw GLSL `ShaderMaterial` for core scene/post passes.
- **Cross-backend safety:** Core terrain, clouds, water, aurora, foliage, and post-processing MUST compile via TSL to both WebGPU (WGSL) and WebGL 2 (GLSL). Any optional GPU compute pass MUST be gated behind `renderer.backend.isWebGPUBackend`.
- **Spatial & hydrology invariants:** Playable basin `6,000 m × 6,000 m` (`x, z ∈ [-3000, +3000]`), right-handed Y-up (`1 unit = 1 m`), `-Z` North, sea level `y = 0 m`, all 10 interior landmarks separated by `>= 900 m`, all 11 Vista cameras grounded on solid terrain, and strictly monotonic downhill hydrology (`#8 148 m → #10 52–34 m → #3 18 m → #9 0 m`; `#5 46 m → #3 18 m`; `#7 55 m → #10 38 m`).
- **Asset tier (Choice 1A):** Bundle real CC0 scanned PBR terrain/water textures (~15–25 MB compressed) in `public/assets/textures/` with automatic procedural TSL fallback and drop-in `.glb` manifest slots in `public/assets/manifest.json`.
- **Collision scope (Choice 2A):** 2.5D terrain ground clamping (`1.75 m` eye height), slope resistance (`> 52°`), shallow-water wading stop, exterior structure clip blockers, full 3D Free Flight through all arches/tunnels, and smooth atmospheric wind pushback beyond `r > 2,950 m`.
- **Runtime budgets (RTX 4050 6GB @ 1080p, `High`):** 60 FPS target (`>= 45 FPS` floor), `< 250` draw calls, `< 1.5 GB` VRAM, `0` console/WebGPU validation errors, `< 6 s` cold boot.

## Review Focus

1. **Reversed-Z / CSM / Aerial Perspective depth polarity mismatch:** `reversedDepthBuffer: true` can invert depth reconstruction in `getViewPosition` or interact with `CSMShadowNode` / `aerialPerspective` — pinned by explicit depth-mode verification & fallback config test in Task 4 + live browser verification in Task 10.
2. **WebGL 2 fallback crash when WebGPU is unavailable (`?forceWebGL=1`):** Unguarded compute calls or WebGPU-only nodes break fallback browsers — pinned by backend-guard unit test in Task 4 + `?forceWebGL=1` DevTools smoke check in Task 10.
3. **Offline / missing PBR textures or corrupt `manifest.json` / `.glb` entries:** Must never deadlock the loading screen or render black materials — pinned by missing/malformed manifest & fetch-failure fallback tests in Task 3.
4. **Pointer Lock cancel (`Escape` / tab blur) & Web Audio autoplay rejection:** Must release look input cleanly without trapping cursor and unlock audio idempotently without uncaught `DOMException` — pinned by pointer-lock state tests in Task 8 and audio-unlock resilience check in Task 9.
5. **High-speed Free Flight (`280 m/s`) `dt` spike tunneling underground or outside the `6 km` basin:** Frame hiccups (`dt = 2.0 s`) must clamp `dt <= 0.05 s` and enforce continuous ground clearance + wind pushback — pinned by `dt`-spike & boundary-clamp tests in Task 2 and Task 8.

---

## File Map

| Path | Responsibility |
| :--- | :--- |
| `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html` | Strict TS + Vite + Vitest + Three.js WebGPU & Takram Atmosphere dependencies |
| `src/types/world.ts` | Shared types (`LandmarkId`, `LandmarkSpec`, `QualityPreset`, `Vec3`, `AssetManifest`, `TelemetrySnapshot`) |
| `src/world/landmarks.ts` | Authoritative 11-landmark coordinates, radii, grounded Vista camera specs, Horizon Ring `#6` geometry config |
| `src/world/terrain.ts` | Deterministic `getTerrainHeight(x, z)`, `getTerrainNormal(x, z)`, biome/wetness masks, landmark basin sculpting |
| `src/world/hydrology.ts` | Strictly downhill river splines, planar lake/bay descriptors, waterfall drops, `getWaterSurfaceHeight(x, z)` |
| `src/world/collision.ts` | Walk-mode clamping & slope/water stops, 3D flight clearance, exterior blockers, `r > 2950 m` soft wind boundary |
| `src/assets/registry.ts` & `scripts/fetch-pbr-assets.mjs` | `AssetRegistry`, manifest loader, CC0 PBR fetcher/verifier (`public/assets/textures/`), Draco `.glb` override loader |
| `src/engine/renderer.ts` | `WebGPURenderer` init + WebGL 2 fallback, depth buffer config, 4-cascade `CSMShadowNode`, quality preset scaling |
| `src/engine/atmosphere.ts` & `src/engine/aurora.ts` | `@takram/three-atmosphere/webgpu` WGS84 ENU origin rebasing, `skyBackground`, `skyEnvironment`, `AtmosphereLight`, `skyPhase` Day↔Aurora & TSL Aurora curtains |
| `src/engine/clouds.ts` & `src/engine/pipeline.ts` | Seamless `96³` `Data3DTexture` + 8-SDF TSL volumetric cloud raymarcher + `THREE.RenderPipeline` MRT, `aerialPerspective` + `shadowLength` god rays, `bloom`, `lensflare`, `AgX` + `dithering` |
| `src/materials/terrainMaterial.ts` & `src/geometry/terrainMesh.ts` | TSL `triplanarTextures` 4-biome PBR material & chunked `6 km × 6 km` terrain mesh |
| `src/geometry/megastructures.ts`, `architecture.ts`, `water.ts` | All 11 geological megastructures, procedural hero architecture (+ `.glb` hooks), `WaterMesh` lakes/bay, TSL rivers & waterfalls |
| `src/ecosystems/grass.ts`, `trees.ts` | Camera-relative instanced grass/wildflowers (TSL wind), multi-biome instanced canopy/conifer trees + LODs |
| `src/starships/corridors.ts`, `fleet.ts` | Verified clearance Catmull-Rom corridors, 3-class starship fleet, banking roll, HDR engines, beacons, contrails |
| `src/controls/explorer.ts` | Walk (`1.75 m`) & Free Flight (`F`, `15–280 m/s`), `1.0 s` Vista glide (`1–9, 0, -`), safe Pointer Lock state machine |
| `src/audio/soundscape.ts` | Zero-dependency procedural Web Audio (wind, positional waterfalls, Doppler starships, aurora pad) |
| `src/ui/loading.ts`, `hud.ts`, `styles.css`, `src/main.ts` | Minimal loading overlay, top compass, 3s landmark toast, `Tab` glass drawer, Photo Mode (`P`), app bootstrap |

---

### Task 1: Project Scaffold, Reference Docs & World Spatial Contract

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`
- Create: `docs/superpowers/specs/2026-11-28-aurora-world-design.md`, `docs/superpowers/plans/2026-11-28-aurora-world.md`, `docs/references/01.jpg` .. `11.jpg`
- Create: `src/types/world.ts`, `src/world/landmarks.ts`
- Test: `tests/landmarks.test.ts`

**Interfaces:**
- Produces (`src/types/world.ts`): `Vec3 = readonly [number, number, number]`, `LandmarkId = 1|2|3|4|5|6|7|8|9|10|11`, `QualityPreset = 'balanced' | 'high' | 'ultra'`, `LandmarkSpec`, `AssetManifest`, `QualityConfig`.
- Produces (`src/world/landmarks.ts`): `WORLD_BASIN_HALF_SIZE = 3000`, `WORLD_SOFT_BOUNDARY_RADIUS = 2950`, `LANDMARKS: readonly LandmarkSpec[]`, `getLandmarkById(id: LandmarkId): LandmarkSpec`, `findNearestLandmark(x: number, z: number): { landmark: LandmarkSpec; distance: number }`.

- [ ] **Step 1: Initialize project workspace and install dependencies**
  Create `C:\Users\Admin\.gemini\antigravity\scratch\aurora-world`, run `git init`, copy design spec, plan, and the 11 reference images into `docs/`, and create `package.json` with `three` (`>=0.183.0`), `@takram/three-atmosphere`, `@takram/three-geospatial`, `vite`, `typescript`, `vitest`, `@types/three`, plus `tsconfig.json` (`strict: true`, `target: "ES2022"`, `moduleResolution: "bundler"`), `vite.config.ts`, and `index.html`. Run `npm install`.
  Verify: `node -e "import('three/webgpu').then(m => console.log(typeof m.WebGPURenderer, typeof m.RenderPipeline))"` prints `function function`.

- [ ] **Step 2: Write the failing spatial contract test (`tests/landmarks.test.ts`)**

```ts
import { describe, expect, it } from 'vitest';
import { LANDMARKS, WORLD_SOFT_BOUNDARY_RADIUS, getLandmarkById, findNearestLandmark } from '../src/world/landmarks';

describe('Aurora World 11-landmark spatial contract', () => {
  it('defines all 11 unique landmarks with #1 Genesis Ring Valley as spawn', () => {
    expect(LANDMARKS).toHaveLength(11);
    expect(getLandmarkById(1).name).toBe('Genesis Ring Valley');
    expect(getLandmarkById(6).center[2]).toBeLessThan(-5000);
  });

  it('spaces all 10 interior landmarks at least 900m apart to prevent overlap', () => {
    const interior = LANDMARKS.filter((l) => l.id !== 6);
    for (let i = 0; i < interior.length; i++) {
      for (let j = i + 1; j < interior.length; j++) {
        const dx = interior[i].center[0] - interior[j].center[0];
        const dz = interior[i].center[2] - interior[j].center[2];
        expect(Math.hypot(dx, dz)).toBeGreaterThanOrEqual(900);
      }
    }
  });

  it('places all 11 Vista cameras strictly inside the playable 6km basin', () => {
    for (const l of LANDMARKS) {
      const r = Math.hypot(l.vistaPos[0], l.vistaPos[2]);
      expect(r).toBeLessThan(WORLD_SOFT_BOUNDARY_RADIUS);
    }
  });

  it('finds nearest landmark accurately', () => {
    expect(findNearestLandmark(0, -1580).landmark.id).toBe(8);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**
  Run: `npx vitest run tests/landmarks.test.ts`
  Expected: FAIL with module not found for `../src/world/landmarks`.

- [ ] **Step 4: Implement `src/types/world.ts` and `src/world/landmarks.ts`**
  Define all shared types in `src/types/world.ts` and encode the exact 11 landmark centers, radii, Vista camera positions/targets, subtitles, and `docs/references/01.jpg..11.jpg` paths from Spec Section 6 in `src/world/landmarks.ts`.

- [ ] **Step 5: Run tests and commit**
  Run: `npx vitest run tests/landmarks.test.ts`
  Expected: PASS (4/4).
  Commit: `git add -A && git commit -m "feat: scaffold Aurora World and lock 11-landmark spatial contract"`

---

### Task 2: Deterministic Terrain Heightfield, Downhill Hydrology & Collision

**Files:**
- Create: `src/world/hydrology.ts`, `src/world/terrain.ts`, `src/world/collision.ts`
- Test: `tests/terrain-hydrology.test.ts`, `tests/collision.test.ts`

**Interfaces:**
- Consumes: `LANDMARKS`, `WORLD_SOFT_BOUNDARY_RADIUS` from `src/world/landmarks.ts`.
- Produces (`src/world/hydrology.ts`): `RiverSplineSpec`, `LakeBasinSpec`, `WaterfallSpec`, `RIVER_SPINES`, `LAKE_BASINS`, `WATERFALL_DROPS`, `sampleRiverSpine(spline, t): { pos: Vec3; width: number; tangent: Vec3 }`, `getWaterSurfaceHeight(x: number, z: number): number | null`, `getNearestWaterDistance(x: number, z: number): number`.
- Produces (`src/world/terrain.ts`): `getTerrainHeight(x: number, z: number): number`, `getTerrainNormal(x: number, z: number): Vec3`, `getTerrainWetness(x: number, z: number): number`.
- Produces (`src/world/collision.ts`): `StructureBlocker`, `STRUCTURE_BLOCKERS`, `EYE_HEIGHT = 1.75`, `MAX_WALK_SLOPE_DEG = 52`, `resolveWalkMove(prev: Vec3, desiredXZ: readonly [number, number], verticalVel: number, dt: number): { pos: Vec3; verticalVel: number; grounded: boolean; blocked: boolean }`, `resolveFlightMove(prev: Vec3, velocity: Vec3, dt: number): { pos: Vec3; velocity: Vec3; nearBoundary: boolean }`.

- [ ] **Step 1: Write failing terrain, hydrology, and collision tests**
  In `tests/terrain-hydrology.test.ts`:
  - Assert every spline in `RIVER_SPINES` (`main_spine`: `#8 → #10 → #3 → #9`, `east_tributary`: `#5 → #3`, `ne_tributary`: `#7 → #10`) has strictly non-increasing `y` along 40 samples (`y[k+1] <= y[k] + 1e-4`), ending at `0 m`, `18 m`, and `38 m` respectively.
  - Assert `getTerrainHeight(x, z)` is finite, continuous (`|h(x+1,z)-h(x,z)| < 8` on meadows), carves `#8` plateau (`~145 m`), `#3` basin (`< 18 m` inside lake), `#9` sea bay (`< 0 m`), and places every landmark's `vistaPos[1]` within `2–12 m` above ground (`getTerrainHeight(vistaX, vistaZ)`) so **no Vista camera floats in mid-air or spawns underground**.
  In `tests/collision.test.ts`:
  - Assert `resolveWalkMove` clamps eye height to `getTerrainHeight + 1.75`, rejects walking deeper than `waterLevel - 0.6 m`, resists slopes `> 52°`, and blocks clipping into `STRUCTURE_BLOCKERS`.
  - Assert `resolveFlightMove` clamps `dt > 0.05` (Review Focus #5: `dt = 2.0 s` at `280 m/s` never tunnels below `getTerrainHeight + 3.0 m`) and applies smooth inward wind pushback for `r > 2950 m` (`nearBoundary: true`).

- [ ] **Step 2: Run tests to verify failure**
  Run: `npx vitest run tests/terrain-hydrology.test.ts tests/collision.test.ts`
  Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `src/world/hydrology.ts`, `src/world/terrain.ts`, `src/world/collision.ts`**
  Use deterministic 2D seeded simplex/value ridged-FBM noise combined with smooth analytical Gaussian/smoothstep stamps for every landmark basin, peak, plateau (#8), canyon overlook ridge (Vista #8), river channel carving (matching `RIVER_SPINES` elevations so rivers always sit neatly inside carved channels), and lake/bay depressions. Keep `getTerrainHeight` pure TypeScript with zero DOM/Three.js allocation per call so it runs identically in tests, terrain mesh generation, grass placement, and collision.

- [ ] **Step 4: Run tests and commit**
  Run: `npx vitest run tests/terrain-hydrology.test.ts tests/collision.test.ts`
  Expected: PASS.
  Commit: `git add src/world tests/terrain-hydrology.test.ts tests/collision.test.ts && git commit -m "feat: add deterministic terrain heightfield, downhill hydrology, and collision"`

---

### Task 3: Hybrid Asset Registry & Bundled CC0 PBR Texture Pipeline (Choice 1A)

**Files:**
- Create: `scripts/fetch-pbr-assets.mjs`, `public/assets/manifest.json`, `src/assets/registry.ts`
- Populate: `public/assets/textures/` (compressed CC0 rock, grass, snow albedo/normal/roughness + water normal map)
- Test: `tests/asset-registry.test.ts`

**Interfaces:**
- Produces (`src/assets/registry.ts`): `LoadedPbrMaps`, `AssetRegistry` with `loadManifest(url?: string): Promise<AssetManifest>`, `loadPbrTextures(onProgress?: (ratio: number) => void): Promise<LoadedPbrMaps>`, `loadHeroModel<T>(key: string, fallback: () => T): Promise<T>`.

- [ ] **Step 1: Write failing asset fallback & manifest tests (`tests/asset-registry.test.ts`)**
  Cover Review Focus #3:
  - Valid `manifest.json` resolves texture URLs and optional `.glb` slots.
  - Missing `manifest.json` (404 / network error) or malformed JSON returns safe empty default manifest without throwing.
  - Missing texture URL falls back to a valid procedural `DataTexture` (never `null`, never deadlocks).
  - Unconfigured or failing hero `.glb` slot invokes and returns `fallback()` cleanly.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/asset-registry.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/assets/registry.ts`, `public/assets/manifest.json`, and `scripts/fetch-pbr-assets.mjs`**
  - Implement `AssetRegistry` with `TextureLoader` + optional `GLTFLoader`/`DRACOLoader` (loaded lazily only when a `.glb` entry is non-null!) and procedural normal/albedo/roughness `DataTexture` generators as zero-failure fallback.
  - Write `scripts/fetch-pbr-assets.mjs` to fetch genuine CC0 1K–2K scanned PBR textures (Poly Haven API `https://api.polyhaven.com/files/<asset>` for rock cliff, alpine grass, snow, and water normal) into `public/assets/textures/`, update `public/assets/manifest.json`, and print total bundle size (verify total `<= 25 MB`).

- [ ] **Step 4: Fetch CC0 PBR textures, run tests, and commit**
  Run: `node scripts/fetch-pbr-assets.mjs && npx vitest run tests/asset-registry.test.ts`
  Expected: PBR maps present in `public/assets/textures/` (`<= 25 MB` total) and all tests PASS.
  Commit: `git add scripts public/assets src/assets tests/asset-registry.test.ts && git commit -m "feat: add hybrid AssetRegistry and bundled CC0 PBR textures"`

---

### Task 4: WebGPU/TSL Renderer, Takram Bruneton Atmosphere, CSM God Rays & Filmic `RenderPipeline`

**Files:**
- Create: `src/engine/renderer.ts`, `src/engine/atmosphere.ts`, `src/engine/aurora.ts`, `src/engine/pipeline.ts`
- Test: `tests/engine-config.test.ts`

**Interfaces:**
- Consumes: `QualityPreset`, `QualityConfig` from `src/types/world.ts`.
- Produces (`src/engine/renderer.ts`): `QUALITY_PRESETS: Record<QualityPreset, QualityConfig>`, `AuroraRendererContext`, `createAuroraRenderer(container: HTMLElement, preset: QualityPreset, options?: { forceWebGL?: boolean; useReversedDepth?: boolean }): Promise<AuroraRendererContext>` (includes `renderer`, `isWebGPU: boolean`, `csmShadowNode`, `sunLight`, `setQuality(preset)`).
- Produces (`src/engine/atmosphere.ts`): `AtmosphereRig`, `createAtmosphereRig(renderer, scene, camera, sunLight): AtmosphereRig` with `context: AtmosphereContext`, `setSkyPhase(phase: number)` (`0 = noon daylight`, `0.5 = golden dusk`, `1 = aurora twilight`), `getSunDirection(): THREE.Vector3`, `update(camera, dt)`.
- Produces (`src/engine/aurora.ts`): `AuroraCurtains`, `createAuroraCurtains(): AuroraCurtains` (`mesh`, `update(time: number, skyPhase: number)`).
- Produces (`src/engine/pipeline.ts`): `AuroraPipeline`, `createAuroraPipeline(renderer, scene, camera, csmShadowNode, cloudPassNode?, preset?): AuroraPipeline` with `render()`, `setQuality(preset)`, `setCloudPass(node)` using `THREE.RenderPipeline`, MRT `{ output, emissive, viewZUnit }`, Takram `aerialPerspective(colorNode, depthNode, shadowLengthNode)`, `bloom()`, `lensflare()`, `AgXToneMapping`, and `dithering`.

- [ ] **Step 1: Write failing engine config & backend-guard tests (`tests/engine-config.test.ts`)**
  Cover Review Focus #1 & #2:
  - Verify `QUALITY_PRESETS` (`balanced`, `high`, `ultra`) stay within shadow/raymarch/grass budgets.
  - Verify `computeSunDirectionForSkyPhase(0)` yields high-noon elevation (`~48°`, azimuth `~205°`), `0.5` yields golden sunset (`~8°`), and `1.0` dips below horizon (`-12°`) while `computeAuroraVisibility(phase)` is `0` for `phase <= 0.55` and ramps smoothly to `1.0` at `phase = 1.0`.
  - Verify `shouldEnableWebGPUCompute(isWebGPUBackend)` returns `false` whenever `isWebGPUBackend === false`.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/engine-config.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `renderer.ts`, `atmosphere.ts`, `aurora.ts`, and `pipeline.ts`**
  Follow the exact Context7-verified patterns cited in Spec Section 3:
  - `new WebGPURenderer({ antialias: true, reversedDepthBuffer: useReversedDepth, forceWebGL })` + `await renderer.init()`.
  - `renderer.toneMapping = THREE.AgXToneMapping`.
  - `CSMShadowNode` (`cascades: 4`, `mode: 'practical'`, `maxFar: 2200`, `2048` map on `high`/`ultra`, `1024` on `balanced`).
  - `@takram/three-atmosphere/webgpu`: `AtmosphereContext`, `Ellipsoid.WGS84.getNorthUpEastFrame` world-origin rebasing, `renderer.library.addLight(AtmosphereLightNode, AtmosphereLight)`, `scene.backgroundNode = skyBackground()`, `scene.environmentNode = skyEnvironment()`.
  - `THREE.RenderPipeline`: `pass(scene, camera).setMRT(mrt({ output, emissive, viewZUnit }))` → `shadowLength(csmShadowNode, viewZUnitNode)` → `aerialPerspective(compositedColor, depthNode, shadowLengthNode)` → selective `bloom(emissiveNode)` + subtle `lensflare` → `dithering`.
  - `aurora.ts`: Layered curved dome/curtain ribbon geometry driven by TSL curl-noise vertical plasma shader (emerald `#2ef2b8`, cyan `#38bdf8`, violet `#9333ea`) writing high-intensity emissive color when `skyPhase > 0.55`.

- [ ] **Step 4: Run tests & TypeScript typecheck, then commit**
  Run: `npx vitest run tests/engine-config.test.ts && npx tsc --noEmit`
  Expected: PASS with 0 TS errors.
  Commit: `git add src/engine tests/engine-config.test.ts && git commit -m "feat: build WebGPU/TSL renderer, Takram Bruneton atmosphere, CSM god rays, and Aurora curtains"`

---

### Task 5: Triplanar CC0 PBR Terrain Mesh, All 11 Megastructures & Procedural Hero Architecture

**Files:**
- Create: `src/materials/terrainMaterial.ts`, `src/geometry/terrainMesh.ts`, `src/geometry/megastructures.ts`, `src/geometry/architecture.ts`
- Test: `tests/geometry-world.test.ts`

**Interfaces:**
- Consumes: `getTerrainHeight`, `getTerrainNormal`, `getTerrainWetness` (`src/world/terrain.ts`), `LANDMARKS` (`src/world/landmarks.ts`), `AssetRegistry`, `LoadedPbrMaps` (`src/assets/registry.ts`).
- Produces (`src/materials/terrainMaterial.ts`): `createTerrainNodeMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial`.
- Produces (`src/geometry/terrainMesh.ts`): `createBasinTerrainGroup(material: THREE.Material): THREE.Group` (chunked `4 × 4` static tile grid across `6 km × 6 km` with frustum culling and skirted seams, `<= 16` draw calls).
- Produces (`src/geometry/megastructures.ts`): `createAllMegastructures(terrainMat: THREE.Material, limestoneMat: THREE.Material, horizonMat: THREE.Material): { group: THREE.Group; ringCenters: Vec3[] }`.
- Produces (`src/geometry/architecture.ts`): `createAllHeroArchitecture(registry: AssetRegistry): Promise<{ group: THREE.Group; updateEmissive(skyPhase: number): void }>`.

- [ ] **Step 1: Write failing geometry & draw-call budget test (`tests/geometry-world.test.ts`)**
  - Assert `createBasinTerrainGroup` generates `16` tiles covering `[-3000, +3000]` with zero `NaN` vertex positions/normals.
  - Assert `createAllMegastructures` produces meshes for all landmark geologies (`#1` 7 rings, `#2` amphitheater cliffs, `#3` terraced skywell rim, `#4` 5-hole pierced Titan Wall, `#5` overhanging limestone oculus, `#6` `14 km` northern Horizon Ring + stepped basalt mesa, `#7` alpine spire crags, `#8` circular plateau rim, `#9` cliff overhang, `#10` 6 arched river ribs, `#11` pierced Window Monolith) in `< 35` total draw calls, with valid non-empty bounding boxes centered at their spec coordinates.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/geometry-world.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `terrainMaterial.ts`, `terrainMesh.ts`, `megastructures.ts`, and `architecture.ts`**
  - `terrainMaterial.ts`: TSL `MeshStandardNodeMaterial` using `triplanarTextures` (`positionWorld`, `normalWorld`) blending bundled CC0 grass, striated limestone/basalt rock, wet dark rock (near rivers/waterfalls), and alpine snow (`y > 250 m`) with macro low-frequency tint variation to eliminate tiling.
  - `megastructures.ts`: Noise-displaced closed toroidal rock arches (`#1`, radii `230–340 m` with foliage-topped rims), sculpted pierced cliff wall (`#4` with 5 clean open circular tunnels built via parametric perforated grid/arch stitching so starships & players fly smoothly through!), nested limestone cavern arches (`#5`), tilted `14 km` ribbed planetary arc + stepped dark mesa (`#6`), curved cliff overhang (`#9`), 6 sweeping valley arch ribs (`#10`), and rugged pierced limestone monolith (`#11`). Bake vertex ambient occlusion into vertex colors to anchor monumental depth!
  - `architecture.ts`: High-craft instanced modular architectural kits with `.glb` manifest swap hooks via `registry.loadHeroModel`: wide classical pillared/domed white palace (`#1`), cliff-carved temple & tall spire (`#2`), hillside clustered slate-roof village (`#4`), colossal `600 m` multi-deck futuristic white saucer **Aurora Citadel** on sweeping curved pylons with twilight-reactive illuminated window rings (`#8`), terraced cliff-top colonnade cities (`#9`), and sunlit white valley castle (`#10`).

- [ ] **Step 4: Run tests, verify typecheck, and commit**
  Run: `npx vitest run tests/geometry-world.test.ts && npx tsc --noEmit`
  Expected: PASS.
  Commit: `git add src/materials src/geometry tests/geometry-world.test.ts && git commit -m "feat: add triplanar PBR terrain, all 11 geological megastructures, and hero architecture"`

---

### Task 6: Volumetric Cloud Raymarcher (8 Landmark Formations) & Hydrological Water/Waterfalls

**Files:**
- Create: `src/engine/clouds.ts`, `src/geometry/water.ts`
- Modify: `src/engine/pipeline.ts` (wire cloud composite node cleanly before `aerialPerspective`)
- Test: `tests/clouds-water.test.ts`

**Interfaces:**
- Consumes: `RIVER_SPINES`, `LAKE_BASINS`, `WATERFALL_DROPS` (`src/world/hydrology.ts`), `LoadedPbrMaps` (`src/assets/registry.ts`).
- Produces (`src/engine/clouds.ts`): `CLOUD_FORMATIONS` (8 exact analytical SDF specs for `#1, #2, #3, #6, #7, #8, #9, #11`), `createNoise3DTexture(size?: number): THREE.Data3DTexture`, `createVolumetricCloudSystem(camera, quality): { createCompositeNode(sceneColorNode, sceneDepthNode): Node; nearFieldGroup: THREE.Group; update(time: number, sunDir: THREE.Vector3, skyPhase: number): void }`.
- Produces (`src/geometry/water.ts`): `createHydrologyWaterSystem(waterNormals: THREE.Texture): { group: THREE.Group; update(time: number, sunDir: THREE.Vector3, skyPhase: number): void }`.

- [ ] **Step 1: Write failing cloud & water invariants test (`tests/clouds-water.test.ts`)**
  - Assert `createNoise3DTexture(32)` returns a valid `THREE.Data3DTexture` (`RedFormat`, `RepeatWrapping`) with non-degenerate variance across `[0, 255]`.
  - Assert all 8 `CLOUD_FORMATIONS` (`#1` ring collar, `#2` torus portal, `#3` spiral vortex funnel, `#6` diagonal horizon cascade, `#7` mushroom + halo ring, `#8` citadel updraft, `#9` curved cloud-sea wave, `#11` monolith avalanche) have valid finite bounds aligned to their landmark coordinates.
  - Assert `createHydrologyWaterSystem` creates meshes for all lakes/bay (`#3, #7, #8, #9`), all 3 downhill river ribbons, and all waterfalls (`#3, #5, #8, #9`) in `< 20` draw calls.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/clouds-water.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/engine/clouds.ts`, `src/geometry/water.ts`, and wire into `pipeline.ts`**
  - `clouds.ts`: Implement seamless `96³` `Data3DTexture` tri-noise (verified from Three.js `webgpu_postprocessing_fog.html`), TSL scene-depth raymarcher (`getViewPosition`, `interleavedGradientNoise` dithering, `Loop`, Beer-Lambert transmittance, Henyey-Greenstein Mie forward scattering silver lining, sky-phase tinting from crisp sunlit white to warm golden dusk to soft aurora-lit night), evaluating the 8 analytical SDF cloud volumes in world space so clouds physically occlude behind cliffs and weave through arches! Add soft animated near-field volumetric mist/cloud puffs hugging `#1` ring rims and `#3/#5/#9` waterfall plunge pools.
  - `water.ts`: Use official `WaterMesh` (`three/addons/objects/WaterMesh.js`) for planar lakes (`#3`, `#7`, `#8` crater) and sea bay (`#9`), plus custom TSL reflective/Fresnel flowing ribbon geometry along `RIVER_SPINES` and multi-layer velocity-warped waterfall foam ribbons + rising additive mist spray.

- [ ] **Step 4: Run tests, verify typecheck, and commit**
  Run: `npx vitest run tests/clouds-water.test.ts && npx tsc --noEmit`
  Expected: PASS.
  Commit: `git add src/engine/clouds.ts src/engine/pipeline.ts src/geometry/water.ts tests/clouds-water.test.ts && git commit -m "feat: add 8-formation TSL volumetric cloud raymarcher and reflective water/waterfalls"`

---

### Task 7: GPU-Instanced Living Ecosystems & 3-Class Starship Traffic System

**Files:**
- Create: `src/ecosystems/grass.ts`, `src/ecosystems/trees.ts`, `src/starships/corridors.ts`, `src/starships/fleet.ts`
- Test: `tests/starships.test.ts`

**Interfaces:**
- Consumes: `getTerrainHeight`, `getTerrainNormal` (`src/world/terrain.ts`), `getWaterSurfaceHeight` (`src/world/hydrology.ts`), `LANDMARKS` (`src/world/landmarks.ts`), `AssetRegistry` (`src/assets/registry.ts`).
- Produces (`src/ecosystems/grass.ts`): `createMeadowSystem(preset: QualityPreset): { group: THREE.Group; update(cameraPos: THREE.Vector3, time: number): void; setQuality(preset: QualityPreset): void }`.
- Produces (`src/ecosystems/trees.ts`): `createForestSystem(registry: AssetRegistry): Promise<{ group: THREE.Group; update(time: number): void }>`.
- Produces (`src/starships/corridors.ts`): `StarshipCorridor`, `STARSHIP_CORRIDORS`, `sampleCorridorPose(corridor, u): { pos: Vec3; tangent: Vec3; bankAngle: number }`.
- Produces (`src/starships/fleet.ts`): `createStarshipFleet(registry: AssetRegistry): Promise<{ group: THREE.Group; update(dt: number, skyPhase: number): void; getNearestShipDistance(pos: Vec3): { distance: number; relativeSpeed: number } }>`.

- [ ] **Step 1: Write failing starship corridor clearance & banking test (`tests/starships.test.ts`)**
  - Assert every corridor in `STARSHIP_CORRIDORS` is smoothly closed (`distance(sample(0), sample(1)) < 0.01`).
  - Assert every sampled point along all corridors maintains `>= 35 m` clearance above `getTerrainHeight(x, z)` and threads cleanly through `#1` Genesis Ring centers (within `55%` of inner ring radius) and orbits `#8` Aurora Citadel outside its solid pylon core!
  - Assert `bankAngle` is bounded (`|bankAngle| <= 0.75 rad`) and smooth with zero `NaN` values on straight segments.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/starships.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `grass.ts`, `trees.ts`, `corridors.ts`, and `fleet.ts`**
  - `grass.ts`: Camera-relative snapped patch grid (`~140 m` active ring, 45k/90k/140k instanced tapered grass blades + purple-blue wildflower clusters in Vista `#1` zone), height/slope/water-rejected and wind-animated via multi-octave TSL vertex gusts (1–2 draw calls total, 100% WebGPU + WebGL 2 compatible).
  - `trees.ts`: Instanced umbrella canopy trees (`#5` Canopy Oculus, `#10` Ribbed River Valley meadow), dense dark alpine conifers (`#3` Skywell, `#4` Titan Wall, `#7` Crown Spire, `#9` cliff terrace), and distant simplified crown cluster LODs (total `< 12` draw calls).
  - `corridors.ts` & `fleet.ts`: 3 classes (*Sky-Skiff Scouts* in 3-ship formations threading `#1` & `#10`, *Atmospheric Cruisers* sweeping `#2 → #4 → #8`, *Aurora Carriers* majestically orbiting `#8`), high-craft multi-part sleek procedural hulls (swappable via `registry.loadHeroModel`), HDR emissive engine plumes, blinking nav lights (brighter in Aurora twilight), and fading volumetric condensation contrail ribbons.

- [ ] **Step 4: Run tests, verify typecheck, and commit**
  Run: `npx vitest run tests/starships.test.ts && npx tsc --noEmit`
  Expected: PASS.
  Commit: `git add src/ecosystems src/starships tests/starships.test.ts && git commit -m "feat: add GPU-instanced meadows/forests and 3-class starship traffic"`

---

### Task 8: First-Person Explorer Controller & 11-Vista Waypoint Glide

**Files:**
- Create: `src/controls/explorer.ts`
- Test: `tests/explorer.test.ts`

**Interfaces:**
- Consumes: `LANDMARKS`, `getLandmarkById` (`src/world/landmarks.ts`), `resolveWalkMove`, `resolveFlightMove` (`src/world/collision.ts`).
- Produces (`src/controls/explorer.ts`): `MovementMode = 'walk' | 'flight'`, `InputState`, `ExplorerController` with `mode`, `flightSpeed`, `isPointerLocked`, `setMode(mode)`, `adjustFlightSpeed(wheelDelta)`, `warpToVista(id: LandmarkId)`, `setPointerLocked(locked: boolean)`, `update(dt: number, input: InputState): { nearBoundary: boolean; activeLandmarkId: LandmarkId | null; speed: number }`.

- [ ] **Step 1: Write failing explorer controller & pointer-lock tests (`tests/explorer.test.ts`)**
  Cover Review Focus #4 & #5:
  - Spawns grounded at Vista `#1` oriented toward `#1`'s `vistaTarget`.
  - Toggling `F` switches cleanly between `walk` (`1.75 m` eye height) and `flight`; `adjustFlightSpeed` clamps smoothly within `[15, 280] m/s`.
  - Calling `warpToVista(8)` smoothly eases camera over `1.0 s` to Vista `#8`'s grounded overlook position and target orientation, exiting mid-warp cleanly if user inputs movement afterward.
  - When `isPointerLocked === false` (e.g., after pressing `Escape` or opening `Tab`), mouse deltas are ignored and velocity damps safely to zero.
  - Huge `dt = 3.0 s` spike during `280 m/s` flight clamps safely and never puts camera underground.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/explorer.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/controls/explorer.ts`**
  Implement pure testable controller logic separated from DOM listener attachment (`attachDomListeners(canvas)`), subtle natural walking head-bob, smooth inertial flight damping + aerodynamic banking roll on yaw/strafe, and smooth cubic-eased `1.0 s` Vista waypoint glide.

- [ ] **Step 4: Run tests and commit**
  Run: `npx vitest run tests/explorer.test.ts`
  Expected: PASS.
  Commit: `git add src/controls tests/explorer.test.ts && git commit -m "feat: implement first-person Walk/Flight controller and 11-Vista glide"`

---

### Task 9: Atmospheric Loading Screen, Minimal Immersion HUD, Procedural Web Audio & App Bootstrap

**Files:**
- Create: `src/audio/soundscape.ts`, `src/ui/loading.ts`, `src/ui/hud.ts`, `src/ui/styles.css`, `src/main.ts`
- Test: `tests/soundscape.test.ts`

**Interfaces:**
- Consumes: All modules from Tasks 1–8.
- Produces (`src/audio/soundscape.ts`): `AuroraSoundscape` with `unlock(): Promise<void>`, `setMasterVolume(v: number)`, `setMuted(m: boolean)`, `update(altitude: number, speed: number, skyPhase: number, nearestWaterDist: number, nearestShip: { distance: number; relativeSpeed: number }): void`.
- Produces (`src/ui/loading.ts`): `LoadingOverlay` (`setStage(label: string, progress: number)`, `showEnterButton(onEnter: () => void)`, `fadeOut(): Promise<void>`).
- Produces (`src/ui/hud.ts`): `AuroraHud` (`update(bearingDeg, activeLandmark, mode, flightSpeed, nearBoundary, fps)`, `toggleDrawer()`, `toggleCinemaMode()`, `capturePhoto()`).

- [ ] **Step 1: Write failing Web Audio resilience test (`tests/soundscape.test.ts`)**
  Cover Review Focus #4: Verify `AuroraSoundscape` safely no-ops before unlock, handles missing/suspended `AudioContext` without throwing uncaught `DOMException`, and computes bounded gain/filter envelopes for wind, waterfall proximity, Doppler starships, and aurora twilight pad.

- [ ] **Step 2: Run test to verify failure**
  Run: `npx vitest run tests/soundscape.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `soundscape.ts`, `loading.ts`, `hud.ts`, `styles.css`, and `src/main.ts`**
  - `soundscape.ts`: Filtered pink/brown noise wind (pitch & gain modulated by altitude + flight speed), positional waterfall roar (`1 / (1 + d/180)`), low-pass Doppler starship flyby drone within `450 m`, and soft harmonic fifth pad fading in during Aurora twilight (`skyPhase > 0.5`).
  - `loading.ts` & `styles.css`: Atmospheric dark slate/indigo full-screen overlay, thin animated glowing ring (`A U R O R A   W O R L D`), live pipeline phase readout, and `[ ENTER WORLD ]` button unlocking Pointer Lock + Web Audio followed by a `1.2 s` exposure fade-in directly onto Vista `#1`.
  - `hud.ts`: Ultra-thin top bearing compass with 11 landmark diamond pips (`H` hides all UI), 3-second bottom-left landmark title toast on zone entry, minimal `Tab` translucent glass drawer (11 Vista jump cards + `1–9, 0, -` hotkeys, Daylight ↔ Aurora sky slider + Auto-Cycle toggle, `Ultra / High / Balanced` quality presets, Audio slider/mute, Photo Mode `P` PNG capture freezing world animation cleanly).
  - `main.ts`: Orchestrates loading stages, compiles shaders before showing `[ ENTER WORLD ]`, parses optional `?forceWebGL=1` / `?vista=N` / `?sky=0.9` query params for testing/direct entry, exposes clean read-only `window.__AURORA_DEBUG__` telemetry hook (`backend`, `fps`, `drawCalls`, `activeLandmark`, `warpToVista`, `setSkyPhase`, `captureFrame`) for automated DevTools verification, and runs the render loop with zero per-frame garbage allocations.

- [ ] **Step 4: Run full unit suite & production build, then commit**
  Run: `npx vitest run && npm run build`
  Expected: All Vitest suites PASS and Vite production build exits 0 cleanly.
  Commit: `git add src/audio src/ui src/main.ts index.html tests/soundscape.test.ts && git commit -m "feat: add loading screen, minimal HUD, procedural audio, and app bootstrap"`

---

### Task 10: Live GPU, Cross-Backend & Visual Verification (Chrome DevTools MCP)

**Files:**
- Modify (only if visual/runtime checks surface defects): relevant shader/geometry/pipeline files
- Verification artifacts: Live screenshots compared against `docs/references/`

- [ ] **Step 1: Verify unit suite and production bundle**
  Run: `npx vitest run && npm run build`
  Expected: 100% unit tests passing, 0 TypeScript/Vite errors.

- [ ] **Step 2: Launch Vite dev server and inspect live in Chrome via Chrome DevTools MCP**
  - Start dev server (`npm run dev -- --port 5173 --strictPort`).
  - Open `http://localhost:5173` via Chrome DevTools MCP (`new_page` / `navigate_page`), wait for loading completion, click `[ ENTER WORLD ]`.
  - Inspect `list_console_messages`: require **0 console errors and 0 WebGPU validation warnings**.
  - Query `window.__AURORA_DEBUG__` via `evaluate_script`: confirm `backend === 'webgpu'`, `drawCalls < 250`, and sustained FPS (`>= 45–60 FPS`), and verify reversed-Z depth / `CSMShadowNode` / `aerialPerspective` produce clean shadows and zero z-fighting (if depth polarity issue appears, adjust depth configuration and re-verify).

- [ ] **Step 3: Visual inspection across key Vistas & Aurora Twilight**
  Capture screenshots via `take_screenshot` and inspect visually against `docs/references/`:
  1. **Vista #1 — Genesis Ring Valley (Spawn, Daylight):** Verify 7 concentric vegetated rings, flower meadow, classical white palace, inner cloud band, atmospheric blue haze, and passing starships.
  2. **Vista #3 — Skywell Falls (Daylight):** Verify vertical cloud vortex tunnel, 4 multi-tier waterfalls, misty plunge pools, and reflective basin lake.
  3. **Vista #8 — Aurora Citadel (Daylight):** Verify grounded canyon overlook framing, elevated plateau, 600 m white saucer citadel on curved pylons, central cloud updraft, and orbiting starships.
  4. **Vista #10 — Ribbed River Valley (Daylight):** Verify 6 curved green/rock arch ribs over winding reflective river, valley castle, and umbrella trees.
  5. **Aurora Twilight (`skyPhase = 0.92` at Vista #1 / #8):** Verify shimmering emerald/cyan/violet Aurora curtains, glowing Citadel window rings, illuminated starship thrusters/beacons, and smooth tone-mapped highlights.

- [ ] **Step 4: WebGL 2 Fallback Smoke Check (`?forceWebGL=1`)**
  Navigate to `http://localhost:5173/?forceWebGL=1`, verify clean boot with `backend === 'webgl2'` and `0` uncaught errors.

- [ ] **Step 5: Fix any visual/performance polish findings, re-verify, and commit final tag**
  If any visual, framing, cloud density, lighting, or performance issue is spotted during screenshot inspection, fix it cleanly, re-run `npx vitest run && npm run build`, re-capture affected screenshots, and commit (`git commit -m "polish: tune Aurora World visuals and verify WebGPU + WebGL2"`).
