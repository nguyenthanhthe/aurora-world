import './ui/styles.css';
import { bootstrapInfiniteSplatWorld } from './splats/auroraSplatWorld';
import * as THREE from 'three/webgpu';
import type { LandmarkId, MovementMode, QualityPreset, TelemetrySnapshot } from './types/world';
import { AssetRegistry } from './assets/registry';
import { createAuroraRenderer, QUALITY_PRESETS, resolveDepthBufferMode } from './engine/renderer';
import { createAtmosphereRig } from './engine/atmosphere';
import { createAuroraCurtains } from './engine/aurora';
import { createVolumetricCloudSystem } from './engine/clouds';
import { createAuroraPipeline } from './engine/pipeline';
import {
  createHorizonRingMaterial,
  createLimestoneNodeMaterial,
  createTerrainNodeMaterial,
} from './materials/terrainMaterial';
import { createBasinTerrainGroup } from './geometry/terrainMesh';
import {
  createAllMegastructures,
  upgradeMegastructuresWithRegistry,
} from './geometry/megastructures';
import { createAllHeroArchitecture } from './geometry/architecture';
import { createHydrologyWaterSystem } from './geometry/water';
import { createBoulderSystem } from './ecosystems/boulders';
import { createMeadowSystem } from './ecosystems/grass';
import { createForestSystem } from './ecosystems/trees';
import { createStarshipFleet } from './starships/fleet';
import { ExplorerController, type InputState } from './controls/explorer';
import { getNearestWaterDistance } from './world/hydrology';
import { AuroraSoundscape } from './audio/soundscape';
import { LoadingOverlay } from './ui/loading';
import { AuroraHud } from './ui/hud';

interface AuroraDebugBridge {
  getTelemetry: () => TelemetrySnapshot;
  warpToVista: (id: LandmarkId, instant?: boolean) => void;
  setSkyPhase: (phase: number) => void;
  setQuality: (preset: QualityPreset) => void;
  setMode: (mode: MovementMode) => void;
  enterWorld: () => void;
}

declare global {
  interface Window {
    __AURORA_DEBUG__?: AuroraDebugBridge;
  }
}

async function bootstrap(): Promise<void> {
  const root = document.getElementById('app')!;
  const params = new URLSearchParams(window.location.search);
  const forceWebGL = params.get('forceWebGL') === '1';
  const initialQuality = (params.get('quality') as QualityPreset | null) ?? 'high';
  const qualityPreset: QualityPreset =
    initialQuality === 'balanced' || initialQuality === 'ultra' ? initialQuality : 'high';
  const initialVista = Number(params.get('vista') ?? '1');
  const initialSky = Number(params.get('sky') ?? '0');
  const autoEnter = params.get('autoenter') === '1';

  const loading = new LoadingOverlay(root);
  loading.setStage('Initializing WebGPU Renderer', 0.08);

  const rendererCtx = await createAuroraRenderer(root, qualityPreset, {
    forceWebGL,
    useReversedDepth: false,
  });
  const { renderer, isWebGPU, sunLight } = rendererCtx;
  const depthCfg = resolveDepthBufferMode(isWebGPU, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / window.innerHeight,
    depthCfg.near,
    depthCfg.far
  );

  loading.setStage('Loading CC0 PBR Textures & Manifest', 0.22);
  const registry = new AssetRegistry();
  await registry.loadManifest('assets/manifest.json');
  const [pbrMaps, cloudAtlas] = await Promise.all([
    registry.loadPbrTextures((ratio) => {
      loading.setStage('Loading CC0 PBR Textures', 0.22 + ratio * 0.22);
    }),
    registry.loadCloudAtlasTextures(),
  ]);

  loading.setStage('Sculpting 6 km Terrain & 11 Megastructures', 0.48);
  const terrainMat = createTerrainNodeMaterial(pbrMaps);
  const limestoneMat = createLimestoneNodeMaterial(pbrMaps);
  const horizonMat = createHorizonRingMaterial(pbrMaps);

  const terrainGroup = createBasinTerrainGroup(terrainMat);
  const megastructures = createAllMegastructures(terrainMat, limestoneMat, horizonMat);
  scene.add(terrainGroup, megastructures.group);

  loading.setStage('Constructing Landmarks, Water & Ecosystems', 0.65);
  const [architecture, forest, fleet, boulders] = await Promise.all([
    createAllHeroArchitecture(registry),
    createForestSystem(registry),
    createStarshipFleet(registry),
    createBoulderSystem(registry),
    upgradeMegastructuresWithRegistry(megastructures, registry),
  ]);
  forest.populateCliffCanopy(megastructures);
  const water = createHydrologyWaterSystem(pbrMaps.waterNormal);
  const meadow = createMeadowSystem(qualityPreset, {
    grassAlbedoTex: pbrMaps.grass.albedo,
  });
  const auroraCurtains = createAuroraCurtains();

  scene.add(
    architecture.group,
    water.group,
    meadow.group,
    forest.group,
    boulders.group,
    fleet.group,
    auroraCurtains.group
  );

  loading.setStage('Warming Atmosphere & Volumetric Clouds', 0.82);
  const atmosphere = createAtmosphereRig(renderer, scene, sunLight);
  const clouds = createVolumetricCloudSystem(qualityPreset, cloudAtlas);
  scene.add(clouds.formationsGroup);

  const pipeline = createAuroraPipeline(
    renderer,
    scene,
    camera,
    atmosphere,
    qualityPreset,
    clouds.createCompositeNode
  );

  const explorer = new ExplorerController(camera);
  const safeInitialVista = (
    Number.isInteger(initialVista) && initialVista >= 1 && initialVista <= 11 ? initialVista : 1
  ) as LandmarkId;
  if (safeInitialVista !== 1) {
    explorer.snapToVista(safeInitialVista);
  }
  const startSky = Number.isFinite(initialSky) ? Math.min(Math.max(initialSky, 0), 1) : 0;
  atmosphere.setSkyPhase(startSky);
  architecture.updateEmissive(startSky);

  const soundscape = new AuroraSoundscape();

  // Pre-warm shaders & GPU pipelines on the loading screen so first frames & camera sweeps never stutter
  loading.setStage('Compiling WebGPU Shaders', 0.92);
  meadow.update(camera.position, 0);
  atmosphere.update(camera);
  clouds.update(camera, 0, atmosphere.getSunDirection(), startSky);
  water.update(0, atmosphere.getSunDirection(), startSky);
  auroraCurtains.update(0, startSky);
  fleet.update(0.016, startSky);
  pipeline.update(camera);
  if (typeof renderer.compileAsync === 'function') {
    try {
      await renderer.compileAsync(scene, camera);
    } catch {
      // Ignore compileAsync fallback on headless/mocked environments
    }
  }
  pipeline.render();

  let activeQuality: QualityPreset = qualityPreset;
  let pendingQuality: QualityPreset | null = null;
  let autoCycleSky = false;
  let photoFrozen = false;
  let worldEntered = false;
  let exposureFade = 0;

  const input: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    sprint: false,
    lookDeltaX: 0,
    lookDeltaY: 0,
  };

  const requestLock = () => {
    if (!worldEntered || hud.isDrawerOpen()) return;
    try {
      renderer.domElement.requestPointerLock?.();
    } catch {
      // Ignore user-gesture restrictions
    }
  };

  const applySkyPhase = (phase: number) => {
    atmosphere.setSkyPhase(phase);
    architecture.updateEmissive(phase);
    hud.syncSkyPhase(phase);
  };

  const applyQualityNow = (preset: QualityPreset) => {
    if (!(preset in QUALITY_PRESETS)) return;
    activeQuality = preset;
    dynamicScale = Math.min(dynamicScale, QUALITY_PRESETS[preset].pixelRatioCap);
    rendererCtx.setQuality(preset);
    rendererCtx.setDynamicPixelRatio(dynamicScale);
    clouds.setQuality(preset);
    meadow.setQuality(preset);
    pipeline.setQuality(preset);
    hud.setActivePreset(preset);
  };

  const applyQuality = (preset: QualityPreset) => {
    if (!(preset in QUALITY_PRESETS)) return;
    activeQuality = preset;
    pendingQuality = preset;
    hud.setActivePreset(preset);
  };

  const capturePhoto = () => {
    if (photoFrozen) return;
    photoFrozen = true;
    // Preserve prior Cinema Mode state cleanly so pressing P in Cinema Mode never reveals HUD afterwards
    const toggledToHidden = hud.toggleCinemaMode();
    if (!toggledToHidden) hud.toggleCinemaMode(); // was already hidden; keep hidden
    pipeline.render();
    try {
      const dataUrl = renderer.domElement.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `aurora-world-${Date.now()}.png`;
      a.click();
    } catch {
      // Ignore headless canvas security errors
    }
    window.setTimeout(() => {
      if (toggledToHidden) hud.toggleCinemaMode();
      photoFrozen = false;
    }, 350);
  };

  const hud = new AuroraHud(root, qualityPreset, {
    onWarpVista: (id) => {
      explorer.warpToVista(id, 1.0);
      hud.showLandmarkToast(id);
    },
    onSkyPhaseChange: (phase) => {
      autoCycleSky = false;
      applySkyPhase(phase);
    },
    onAutoCycleToggle: (enabled) => {
      autoCycleSky = enabled;
    },
    onQualityChange: applyQuality,
    onVolumeChange: (vol) => soundscape.setMasterVolume(vol),
    onPhotoCapture: capturePhoto,
    onToggleFlight: () => explorer.toggleMode(),
    onResumePointer: requestLock,
  });
  hud.syncSkyPhase(startSky);

  const enterWorld = () => {
    if (worldEntered) return;
    worldEntered = true;
    exposureFade = 0.01;
    loading.fadeOut();
    void soundscape.unlock();
    hud.showLandmarkToast(safeInitialVista);
    if (!autoEnter) {
      requestLock();
    }
  };

  if (autoEnter) {
    enterWorld();
    exposureFade = 1.0;
    pipeline.setExposureFade(1.0);
  } else {
    loading.showEnterButton(enterWorld);
  }

  // Input listeners
  const VISTA_KEY_MAP: Record<string, LandmarkId> = {
    Digit1: 1,
    Digit2: 2,
    Digit3: 3,
    Digit4: 4,
    Digit5: 5,
    Digit6: 6,
    Digit7: 7,
    Digit8: 8,
    Digit9: 9,
    Digit0: 10,
    Minus: 11,
  };

  window.addEventListener('keydown', (e) => {
    if (!worldEntered) return;
    if (e.code === 'Escape' && hud.isDrawerOpen()) {
      hud.setDrawerOpen(false);
      requestLock();
      return;
    }
    if (e.code === 'Tab') {
      e.preventDefault();
      const open = hud.toggleDrawer();
      if (open && document.pointerLockElement) {
        document.exitPointerLock?.();
      } else if (!open) {
        requestLock();
      }
      return;
    }

    if (e.code === 'KeyH') {
      hud.toggleCinemaMode();
      return;
    }
    if (e.code === 'KeyP') {
      capturePhoto();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      explorer.toggleMode();
      return;
    }

    const vistaId = VISTA_KEY_MAP[e.code];
    if (vistaId && !e.repeat) {
      explorer.warpToVista(vistaId, 1.0);
      hud.showLandmarkToast(vistaId);
      return;
    }

    if (e.code === 'KeyW') input.forward = true;
    if (e.code === 'KeyS') input.backward = true;
    if (e.code === 'KeyA') input.left = true;
    if (e.code === 'KeyD') input.right = true;
    if (e.code === 'Space') input.up = true;
    if (e.code === 'KeyC' || e.code === 'ControlLeft') input.down = true;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.sprint = true;
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyW') input.forward = false;
    if (e.code === 'KeyS') input.backward = false;
    if (e.code === 'KeyA') input.left = false;
    if (e.code === 'KeyD') input.right = false;
    if (e.code === 'Space') input.up = false;
    if (e.code === 'KeyC' || e.code === 'ControlLeft') input.down = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') input.sprint = false;
  });

  window.addEventListener('blur', () => {
    input.forward = input.backward = input.left = input.right = input.up = input.down = input.sprint = false;
    explorer.setPointerLocked(false);
  });

  renderer.domElement.addEventListener('click', () => {
    if (worldEntered && !hud.isDrawerOpen()) {
      void soundscape.unlock();
      requestLock();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === renderer.domElement;
    explorer.setPointerLocked(locked);
    hud.setResumeHintVisible(worldEntered && !locked);
  });

  window.addEventListener('mousemove', (e) => {
    if (explorer.isPointerLocked) {
      input.lookDeltaX += e.movementX;
      input.lookDeltaY += e.movementY;
    }
  });

  window.addEventListener(
    'wheel',
    (e) => {
      if (worldEntered && explorer.mode === 'flight') {
        explorer.adjustFlightSpeed(e.deltaY);
      }
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w <= 0 || h <= 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    rendererCtx.resize(w, h);
  });

  // Render loop, per-frame draw-call counter & live Adaptive Resolution Governor (keeps FPS smooth on any GPU!)
  let lastNow = performance.now();
  let simTime = 0;
  let smoothedFrameMs = 16.6;
  let hudAccum = 0;
  let lastActiveLandmark: LandmarkId | null = 1;
  let prevRenderCalls = 0;
  let lastFrameCalls = 0;
  let prevRenderTris = 0;
  let lastFrameTris = 0;
  let dynamicScale = 1.0;
  let adaptCooldown = 0;
  let slowAdaptStreak = 0;
  let fastAdaptStreak = 0;

  window.__AURORA_DEBUG__ = {
    getTelemetry: (): TelemetrySnapshot => ({
      backend: isWebGPU ? 'webgpu' : 'webgl2',
      fps: Number((1000 / Math.max(smoothedFrameMs, 1)).toFixed(1)),
      frameMs: Number(smoothedFrameMs.toFixed(2)),
      drawCalls: lastFrameCalls,
      triangles: lastFrameTris,
      activeLandmarkId: lastActiveLandmark,
      mode: explorer.mode,
      skyPhase: atmosphere.getSkyPhase(),
      quality: activeQuality,
      cameraPos: [
        Number(camera.position.x.toFixed(1)),
        Number(camera.position.y.toFixed(1)),
        Number(camera.position.z.toFixed(1)),
      ],
    }),
    warpToVista: (id, instant = true) => {
      if (instant) {
        explorer.snapToVista(id);
      } else {
        explorer.warpToVista(id, 0.8);
      }
      hud.showLandmarkToast(id);
    },
    setSkyPhase: (phase) => {
      autoCycleSky = false;
      applySkyPhase(phase);
    },
    setQuality: applyQuality,
    setMode: (mode) => explorer.setMode(mode),
    enterWorld,
  };

  renderer.setAnimationLoop(() => {
    if (pendingQuality !== null) {
      const nextPreset = pendingQuality;
      pendingQuality = null;
      applyQualityNow(nextPreset);
    }

    const now = performance.now();
    const rawDt = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    // Skip single-frame synchronous pause outliers (> 250ms, e.g. PMREM rebuild / screenshot)
    // while keeping 0.025s..0.25s slow frames accurately reflected in smoothedFrameMs.
    if (rawDt > 0 && rawDt <= 0.25) {
      smoothedFrameMs = smoothedFrameMs * 0.9 + rawDt * 1000 * 0.1;
      adaptCooldown += rawDt;
    }
    if (adaptCooldown > 3.0) {
      adaptCooldown = 0;
      const presetCap = QUALITY_PRESETS[activeQuality].pixelRatioCap;
      if (smoothedFrameMs > 23.5) {
        fastAdaptStreak = 0;
        slowAdaptStreak += 1;
        if (slowAdaptStreak >= 2 && dynamicScale > 0.72) {
          slowAdaptStreak = 0;
          dynamicScale = Math.max(0.72, dynamicScale - 0.10);
          rendererCtx.setDynamicPixelRatio(dynamicScale);
        }
      } else if (smoothedFrameMs < 12.5) {
        slowAdaptStreak = 0;
        fastAdaptStreak += 1;
        if (fastAdaptStreak >= 3 && dynamicScale < presetCap) {
          fastAdaptStreak = 0;
          dynamicScale = Math.min(presetCap, dynamicScale + 0.08);
          rendererCtx.setDynamicPixelRatio(dynamicScale);
        }
      } else {
        slowAdaptStreak = 0;
        fastAdaptStreak = 0;
      }
    }

    if (worldEntered && exposureFade < 1) {
      exposureFade = Math.min(exposureFade + dt / 1.15, 1);
      pipeline.setExposureFade(exposureFade);
    }

    if (!photoFrozen) {
      simTime += dt;
      if (autoCycleSky) {
        const nextPhase = (atmosphere.getSkyPhase() + dt * 0.015) % 1;
        applySkyPhase(nextPhase);
      }
      fleet.update(dt, atmosphere.getSkyPhase());
    }

    const step = explorer.update(dt, input);
    input.lookDeltaX = 0;
    input.lookDeltaY = 0;
    lastActiveLandmark = step.activeLandmarkId;

    const skyPhase = atmosphere.getSkyPhase();
    const sunDir = atmosphere.getSunDirection();

    atmosphere.update(camera);
    clouds.update(camera, simTime, sunDir, skyPhase);
    water.update(simTime, sunDir, skyPhase);
    meadow.update(camera.position, simTime);
    forest.update(simTime, camera.position);
    auroraCurtains.update(simTime, skyPhase);
    pipeline.update(camera);

    const nearestWater = getNearestWaterDistance(camera.position.x, camera.position.z);
    const nearestShip = fleet.getNearestShipDistance([
      camera.position.x,
      camera.position.y,
      camera.position.z,
    ]);
    soundscape.update(camera.position.y, step.speed, skyPhase, nearestWater, nearestShip);

    prevRenderCalls = renderer.info.render.calls;
    prevRenderTris = renderer.info.render.triangles;
    pipeline.render();
    const cDelta = renderer.info.render.calls - prevRenderCalls;
    const tDelta = renderer.info.render.triangles - prevRenderTris;
    lastFrameCalls = cDelta > 0 ? cDelta : renderer.info.render.calls;
    lastFrameTris = tDelta > 0 ? tDelta : renderer.info.render.triangles;

    // Throttle DOM compass/FPS updates to ~12 Hz so UI never steals GPU frame time
    hudAccum += dt;
    if (hudAccum >= 0.085) {
      hudAccum = 0;
      hud.update({
        bearingDeg: step.bearingDeg,
        cameraX: camera.position.x,
        cameraZ: camera.position.z,
        activeLandmarkId: step.activeLandmarkId,
        mode: explorer.mode,
        flightSpeed: explorer.flightSpeed,
        nearBoundary: step.nearBoundary,
        fps: 1000 / Math.max(smoothedFrameMs, 1),
        backend: isWebGPU ? 'webgpu' : 'webgl2',
      });
    }
  });
  window.addEventListener('pagehide', () => {
    renderer.setAnimationLoop(null);
    terrainGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry?.dispose();
    });
    terrainMat.dispose();
    limestoneMat.dispose();
    horizonMat.dispose();
    for (const set of [pbrMaps.rock, pbrMaps.grass, pbrMaps.snow]) {
      set.albedo.dispose();
      set.normal.dispose();
      set.roughness.dispose();
    }
    pbrMaps.waterNormal.dispose();
    architecture.dispose();
    fleet.dispose();
    auroraCurtains.dispose();
    hud.dispose();
    forest.dispose();
    meadow.dispose();
    megastructures.dispose();
    boulders.dispose();
    water.dispose();
    pipeline.dispose();
    atmosphere.dispose();
    clouds.dispose();
    cloudAtlas.lightA.dispose();
    cloudAtlas.lightB.dispose();
    cloudAtlas.alphaThickness.dispose();
    soundscape.dispose();
    rendererCtx.dispose();
  });
}

const bootParams = new URLSearchParams(window.location.search);
if (bootParams.get('legacy') === '1') {
  bootstrap().catch((err) => {
    console.error('Aurora World legacy initialization failed:', err);
  });
} else {
  bootstrapInfiniteSplatWorld().catch((err) => {
    console.error('Aurora World 3DGS initialization failed:', err);
  });
}
