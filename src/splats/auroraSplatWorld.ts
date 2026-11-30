import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import type { LandmarkId, MovementMode, QualityPreset, TelemetrySnapshot } from '../types/world';
import { AuroraSoundscape } from '../audio/soundscape';
import { AuroraHud } from '../ui/hud';
import { LoadingOverlay } from '../ui/loading';
import { SplatInteractiveLayer } from './splatInteractiveLayer';

export interface SplatWorldCameraSpec {
  readonly extrinsics: {
    readonly position: readonly [number, number, number];
    readonly quaternion: readonly [number, number, number, number];
    readonly coordinateSystem: string;
  };
  readonly intrinsics: {
    readonly width: number;
    readonly height: number;
    readonly fx: number;
    readonly fy: number;
    readonly cx: number;
    readonly cy: number;
  };
}

export interface SplatWorldEntry {
  readonly id: LandmarkId;
  readonly name: string;
  readonly subtitle: string;
  readonly spz: string;
  readonly sizeMb: number;
  readonly camera: SplatWorldCameraSpec;
  readonly centroidWorld: readonly [number, number, number];
  readonly viewsCount: number;
  readonly splatOpId: string;
  readonly deepWalk?: boolean;
}

export interface SplatWorldManifest {
  readonly version: number;
  readonly worlds: readonly SplatWorldEntry[];
}

interface WorldFrameBasis {
  readonly origin: THREE.Vector3;
  readonly forward: THREE.Vector3;
  readonly horizForward: THREE.Vector3;
  readonly horizRight: THREE.Vector3;
  readonly scaleD: number;
  readonly defaultYaw: number;
  readonly defaultPitch: number;
}

const PRESET_DPR: Record<QualityPreset, number> = {
  balanced: 1.0,
  high: 1.25,
  ultra: 1.5,
};

function computeBasis(entry: SplatWorldEntry): WorldFrameBasis {
  const [px, py, pz] = entry.camera.extrinsics.position;
  const [qx, qy, qz, qw] = entry.camera.extrinsics.quaternion;
  const origin = new THREE.Vector3(px, py, pz);
  const quat = new THREE.Quaternion(qx, qy, qz, qw).normalize();
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quat).normalize();
  const horizForward = new THREE.Vector3(forward.x, 0, forward.z);
  if (horizForward.lengthSq() < 1e-5) horizForward.set(0, 0, -1);
  horizForward.normalize();
  const horizRight = new THREE.Vector3(-horizForward.z, 0, horizForward.x).normalize();

  const cw = entry.centroidWorld ?? [px, 0, pz - 85];
  const rawD = Math.hypot(cw[0] - px, cw[2] - pz);
  const scaleD = THREE.MathUtils.clamp(Number.isFinite(rawD) ? rawD : 85, 25, 140);

  const euler = new THREE.Euler().setFromQuaternion(quat, 'YXZ');
  return {
    origin,
    forward,
    horizForward,
    horizRight,
    scaleD,
    defaultYaw: euler.y,
    defaultPitch: THREE.MathUtils.clamp(euler.x, -0.7, 0.7),
  };
}

export async function bootstrapInfiniteSplatWorld(): Promise<void> {
  const root = document.getElementById('app')!;
  const params = new URLSearchParams(window.location.search);
  const initialQuality = (params.get('quality') as QualityPreset | null) ?? 'high';
  let activeQuality: QualityPreset =
    initialQuality === 'balanced' || initialQuality === 'ultra' ? initialQuality : 'high';
  const initialVistaRaw = Number(params.get('vista') ?? '1');
  const startWorldId = (
    Number.isInteger(initialVistaRaw) && initialVistaRaw >= 1 && initialVistaRaw <= 11
      ? initialVistaRaw
      : 1
  ) as LandmarkId;
  const initialSkyRaw = Number(params.get('sky') ?? '0');
  let skyPhase = Number.isFinite(initialSkyRaw) ? THREE.MathUtils.clamp(initialSkyRaw, 0, 1) : 0;
  const autoEnter = params.get('autoenter') === '1';

  const loading = new LoadingOverlay(root);
  loading.setStage('Loading Infinite 11-World Photorealistic Manifest', 0.14);

  const manifestResp = await fetch('splats/worlds_manifest.json');
  if (!manifestResp.ok) {
    throw new Error(`Failed to load splats/worlds_manifest.json (HTTP ${manifestResp.status})`);
  }
  const manifest = (await manifestResp.json()) as SplatWorldManifest;
  const worldsById = new Map<LandmarkId, SplatWorldEntry>();
  for (const w of manifest.worlds) {
    worldsById.set(w.id, w);
  }

  loading.setStage('Initializing 120 FPS SparkJS 3DGS Engine', 0.34);

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PRESET_DPR[activeQuality]));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const bgDay = new THREE.Color(0x8bbbe6);
  const bgDusk = new THREE.Color(0xd99b6a);
  const bgNight = new THREE.Color(0x0b1a2e);
  const activeBg = new THREE.Color().copy(bgDay);
  scene.background = activeBg;

  const spark = new SparkRenderer({ renderer });
  scene.add(spark);

  const camera = new THREE.PerspectiveCamera(
    34,
    window.innerWidth / window.innerHeight,
    0.15,
    2500
  );

  // Cinematic portal transition veil + bottom infinite-world navigation dock
  const warpVeil = document.createElement('div');
  warpVeil.className = 'splat-warp-veil';
  root.appendChild(warpVeil);

  const portalDock = document.createElement('div');
  portalDock.className = 'splat-portal-dock';
  portalDock.innerHTML = `
    <button type="button" class="portal-btn" data-prev title="Previous World ([)">← Prev</button>
    <div class="portal-readout">
      <span class="portal-index" data-pidx>01 / 11</span>
      <strong class="portal-title" data-pname>Genesis Ring Valley</strong>
    </div>
    <button type="button" class="portal-btn portal-btn-primary" data-next title="Next Portal (] or Enter)">Next →</button>
    <button type="button" class="portal-btn" data-mode title="Toggle Walk / Fly Physics (F)">Walk</button>
    <button type="button" class="portal-btn" data-lantern title="Launch Floating Aurora Lantern (G)">✦ Orb</button>
    <button type="button" class="portal-btn portal-btn-primary" data-citadel title="Jump to 20-View 360° Walkable Aurora Citadel">★ 360° Citadel</button>
    <button type="button" class="portal-btn" data-tour title="Toggle Infinite Auto-Journey (J)">∞ Tour</button>
    <span class="portal-index" data-relics style="padding:0 4px;white-space:nowrap;">✦ 0/33</span>
  `;
  root.appendChild(portalDock);

  const pIdxEl = portalDock.querySelector<HTMLElement>('[data-pidx]')!;
  const pNameEl = portalDock.querySelector<HTMLElement>('[data-pname]')!;
  const prevBtn = portalDock.querySelector<HTMLButtonElement>('[data-prev]')!;
  const nextBtn = portalDock.querySelector<HTMLButtonElement>('[data-next]')!;
  const modeBtn = portalDock.querySelector<HTMLButtonElement>('[data-mode]')!;
  const lanternBtn = portalDock.querySelector<HTMLButtonElement>('[data-lantern]')!;
  const citadelBtn = portalDock.querySelector<HTMLButtonElement>('[data-citadel]')!;
  const tourBtn = portalDock.querySelector<HTMLButtonElement>('[data-tour]')!;
  const relicsEl = portalDock.querySelector<HTMLElement>('[data-relics]')!;

  // State
  let activeWorldId: LandmarkId = startWorldId;
  let activeBasis: WorldFrameBasis = computeBasis(
    worldsById.get(startWorldId) ?? manifest.worlds[0]
  );
  let activeDeepWalk = Boolean((worldsById.get(startWorldId) ?? manifest.worlds[0]).deepWalk);
  let activeSplat: SplatMesh | null = null;
  let isTransitioning = false;
  let worldEntered = false;
  let autoCycleSky = false;
  let infiniteTour = false;
  let tourElapsed = 0;
  let mode: MovementMode = 'walk';
  const EYE_HEIGHT = 1.75;
  let verticalVel = 0;
  let grounded = true;
  let walkCycle = 0;
  let dragMovedPx = 0;

  const interactive = new SplatInteractiveLayer(scene, (_label, collected, total) => {
    relicsEl.textContent = `✦ ${collected}/${total}`;
  });
  await interactive.loadColliders();
  relicsEl.textContent = `✦ 0/${interactive.getTotalRelicsCount()}`;

  // Camera state (smooth inertial free exploration)
  const camPos = new THREE.Vector3();
  const camVel = new THREE.Vector3();
  let yaw = 0;
  let pitch = 0;
  let targetYaw = 0;
  let targetPitch = 0;
  let isDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let portalCooldown = 0;
  let preloadedUrl = '';

  const keys = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    sprint: false,
  };

  const soundscape = new AuroraSoundscape();

  const applySkyMood = (phaseInput: number) => {
    skyPhase = THREE.MathUtils.clamp(Number.isFinite(phaseInput) ? phaseInput : 0, 0, 1);
    const dusk = Math.sin(Math.min(skyPhase * 1.45, 1) * Math.PI);
    const night = THREE.MathUtils.smoothstep(skyPhase, 0.55, 1.0);

    activeBg.copy(bgDay).lerp(bgDusk, dusk * 0.72).lerp(bgNight, night * 0.94);
    scene.background = activeBg;

    // Subtle non-destructive atmospheric color mood on splat & canvas
    const exp = THREE.MathUtils.lerp(1.04, 0.72, night);
    renderer.toneMappingExposure = exp;
    const warm = dusk * 0.16;
    const cool = night * 0.24;
    if (activeSplat) {
      activeSplat.recolor.setRGB(
        1.0 + warm * 0.35 - cool * 0.35,
        1.0 + warm * 0.08 - cool * 0.06,
        1.0 - warm * 0.22 + cool * 0.28
      );
    }
    hud.syncSkyPhase(skyPhase);
  };

  const preloadNextWorld = (currentId: LandmarkId) => {
    const nextId = ((currentId % 11) + 1) as LandmarkId;
    const nextEntry = worldsById.get(nextId);
    if (!nextEntry || preloadedUrl === nextEntry.spz) return;
    preloadedUrl = nextEntry.spz;
    void fetch(nextEntry.spz).catch(() => {});
  };

  const resetCameraToBasis = (basis: WorldFrameBasis) => {
    camPos.copy(basis.origin);
    camVel.set(0, 0, 0);
    yaw = basis.defaultYaw;
    pitch = basis.defaultPitch;
    targetYaw = yaw;
    targetPitch = pitch;
    camera.fov = 34;
    camera.updateProjectionMatrix();
    camera.position.copy(camPos);
    camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  };

  const loadWorld = async (id: LandmarkId, withTransition = true): Promise<void> => {
    const entry = worldsById.get(id);
    if (!entry || isTransitioning) return;
    isTransitioning = true;
    portalCooldown = 1.8;
    tourElapsed = 0;

    try {
      if (withTransition) {
        warpVeil.classList.add('active');
        await new Promise((r) => window.setTimeout(r, 260));
      }

      const nextSplat = new SplatMesh({ url: entry.spz });
      await nextSplat.initialized;

      // Dispose previous world cleanly to keep JS heap & GPU VRAM locked low (~30 MB!)
      if (activeSplat) {
        scene.remove(activeSplat);
        activeSplat.dispose();
        activeSplat = null;
      }

      activeSplat = nextSplat;
      scene.add(activeSplat);
      activeWorldId = id;
      activeDeepWalk = Boolean(entry.deepWalk);
      activeBasis = computeBasis(entry);
      interactive.setActiveWorld(id, activeBasis.origin, activeBasis.scaleD);
      resetCameraToBasis(activeBasis);
      verticalVel = 0;
      grounded = true;
      if (mode === 'walk') {
        const gY = interactive.sampleGroundY(id, camPos.x, camPos.z, activeBasis.origin.y - EYE_HEIGHT);
        camPos.y = gY + EYE_HEIGHT;
        camera.position.copy(camPos);
      }
      applySkyMood(skyPhase);

      pIdxEl.textContent = `${String(id).padStart(2, '0')} / ${manifest.worlds.length}${activeDeepWalk ? ' · 360°' : ''}`;
      pNameEl.textContent = entry.name;
      if (worldEntered) {
        hud.showLandmarkToast(id);
      }

      preloadNextWorld(id);
    } finally {
      if (withTransition) {
        window.setTimeout(() => warpVeil.classList.remove('active'), 80);
      }
      isTransitioning = false;
    }
  };

  const stepWorld = (delta: number) => {
    const nextId = ((((activeWorldId - 1 + delta) % 11) + 11) % 11 + 1) as LandmarkId;
    void loadWorld(nextId, true);
  };

  const toggleTour = () => {
    infiniteTour = !infiniteTour;
    tourElapsed = 0;
    tourBtn.classList.toggle('active', infiniteTour);
  };

  const capturePhoto = () => {
    const wasHidden = hud.toggleCinemaMode();
    if (!wasHidden) hud.toggleCinemaMode();
    portalDock.style.opacity = '0';
    renderer.render(scene, camera);
    try {
      const a = document.createElement('a');
      a.href = renderer.domElement.toDataURL('image/png');
      a.download = `aurora-world-${String(activeWorldId).padStart(2, '0')}-${Date.now()}.png`;
      a.click();
    } catch {
      // Ignore headless restrictions
    }
    window.setTimeout(() => {
      portalDock.style.opacity = '';
      if (wasHidden) hud.toggleCinemaMode();
    }, 300);
  };

  const hud = new AuroraHud(root, activeQuality, {
    onWarpVista: (id) => {
      void loadWorld(id, true);
    },
    onSkyPhaseChange: (phase) => {
      autoCycleSky = false;
      applySkyMood(phase);
    },
    onAutoCycleToggle: (enabled) => {
      autoCycleSky = enabled;
    },
    onQualityChange: (preset) => {
      if (!(preset in PRESET_DPR)) return;
      activeQuality = preset;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PRESET_DPR[preset]));
      hud.setActivePreset(preset);
    },
    onVolumeChange: (vol) => soundscape.setMasterVolume(vol),
    onPhotoCapture: capturePhoto,
    onToggleFlight: () => {
      mode = mode === 'flight' ? 'walk' : 'flight';
    },
    onResumePointer: () => {},
  });
  hud.syncSkyPhase(skyPhase);
  hud.setResumeHintVisible(false);

  const toggleMode = () => {
    mode = mode === 'walk' ? 'flight' : 'walk';
    verticalVel = 0;
    modeBtn.textContent = mode === 'walk' ? 'Walk' : 'Fly';
    modeBtn.setAttribute('aria-pressed', String(mode === 'flight'));
  };

  prevBtn.addEventListener('click', () => stepWorld(-1));
  nextBtn.addEventListener('click', () => stepWorld(1));
  modeBtn.addEventListener('click', toggleMode);
  lanternBtn.addEventListener('click', () => interactive.spawnLantern(camera));
  citadelBtn.addEventListener('click', () => void loadWorld(8, true));
  tourBtn.addEventListener('click', toggleTour);

  // Load initial world BEFORE hiding loading screen
  loading.setStage(
    `Streaming Photorealistic World ${String(startWorldId).padStart(2, '0')} (.spz)`,
    0.62
  );
  await loadWorld(startWorldId, false);
  loading.setStage('Ready — 11 Connected Photorealistic Worlds', 1.0);

  const enterWorld = () => {
    if (worldEntered) return;
    worldEntered = true;
    loading.fadeOut();
    void soundscape.unlock();
    hud.showLandmarkToast(activeWorldId);
  };

  if (autoEnter) {
    enterWorld();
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
    if (e.code === 'Tab') {
      e.preventDefault();
      hud.toggleDrawer();
      return;
    }
    if (e.code === 'Escape' && hud.isDrawerOpen()) {
      hud.setDrawerOpen(false);
      return;
    }
    if (e.code === 'KeyH') {
      const hidden = hud.toggleCinemaMode();
      portalDock.style.display = hidden ? 'none' : '';
      return;
    }
    if (e.code === 'KeyP') {
      capturePhoto();
      return;
    }
    if (e.code === 'KeyJ' && !e.repeat) {
      toggleTour();
      return;
    }
    if (e.code === 'KeyF' && !e.repeat) {
      toggleMode();
      return;
    }
    if (e.code === 'KeyG' && !e.repeat) {
      interactive.spawnLantern(camera);
      return;
    }
    if (e.code === 'Space' && !e.repeat && mode === 'walk' && grounded) {
      verticalVel = 7.4;
      grounded = false;
    }
    if ((e.code === 'BracketRight' || e.code === 'Enter') && !e.repeat) {
      stepWorld(1);
      return;
    }
    if (e.code === 'BracketLeft' && !e.repeat) {
      stepWorld(-1);
      return;
    }

    const vid = VISTA_KEY_MAP[e.code];
    if (vid && !e.repeat) {
      void loadWorld(vid, true);
      return;
    }

    if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.forward = true;
    if (e.code === 'KeyS' || e.code === 'ArrowDown') keys.backward = true;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.left = true;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.right = true;
    if (e.code === 'Space' || e.code === 'KeyE') keys.up = true;
    if (e.code === 'KeyC' || e.code === 'KeyQ') keys.down = true;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.sprint = true;
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyW' || e.code === 'ArrowUp') keys.forward = false;
    if (e.code === 'KeyS' || e.code === 'ArrowDown') keys.backward = false;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') keys.left = false;
    if (e.code === 'KeyD' || e.code === 'ArrowRight') keys.right = false;
    if (e.code === 'Space' || e.code === 'KeyE') keys.up = false;
    if (e.code === 'KeyC' || e.code === 'KeyQ') keys.down = false;
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.sprint = false;
  });

  window.addEventListener('blur', () => {
    keys.forward = keys.backward = keys.left = keys.right = keys.up = keys.down = keys.sprint = false;
    isDragging = false;
  });

  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (!worldEntered || hud.isDrawerOpen()) return;
    void soundscape.unlock();
    isDragging = true;
    dragMovedPx = 0;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    renderer.domElement.setPointerCapture?.(e.pointerId);
  });

  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const dx = THREE.MathUtils.clamp(e.clientX - lastPointerX, -180, 180);
    const dy = THREE.MathUtils.clamp(e.clientY - lastPointerY, -180, 180);
    dragMovedPx += Math.hypot(dx, dy);
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    if (activeDeepWalk) {
      // Full 360-degree look unlocked in 20-view Deep Walkable Citadel (safe vertical pitch)
      targetYaw -= dx * 0.003;
      targetPitch = THREE.MathUtils.clamp(targetPitch - dy * 0.0024, -0.52, 0.72);
    } else if (activeWorldId === 1) {
      // 13-view wide Genesis Ring Valley safe envelope
      targetYaw = THREE.MathUtils.clamp(
        targetYaw - dx * 0.0024,
        activeBasis.defaultYaw - 0.46,
        activeBasis.defaultYaw + 0.46
      );
      targetPitch = THREE.MathUtils.clamp(
        targetPitch - dy * 0.002,
        activeBasis.defaultPitch - 0.22,
        activeBasis.defaultPitch + 0.26
      );
    } else {
      // 7-view showcase safe envelope — stays 100% inside razor-sharp camera frustums
      targetYaw = THREE.MathUtils.clamp(
        targetYaw - dx * 0.0022,
        activeBasis.defaultYaw - 0.32,
        activeBasis.defaultYaw + 0.32
      );
      targetPitch = THREE.MathUtils.clamp(
        targetPitch - dy * 0.0018,
        activeBasis.defaultPitch - 0.16,
        activeBasis.defaultPitch + 0.22
      );
    }
  });

  const endDrag = (e?: PointerEvent) => {
    if (isDragging && e && dragMovedPx < 6 && worldEntered && !hud.isDrawerOpen()) {
      interactive.tryInteractAtScreen(e.clientX, e.clientY, camera);
    }
    isDragging = false;
  };
  renderer.domElement.addEventListener('pointerup', endDrag);
  renderer.domElement.addEventListener('pointercancel', () => {
    isDragging = false;
  });

  renderer.domElement.addEventListener(
    'wheel',
    (e) => {
      if (!worldEntered || hud.isDrawerOpen()) return;
      const step = -Math.sign(e.deltaY) * activeBasis.scaleD * 0.035;
      camVel.addScaledVector(activeBasis.horizForward, step * 2.2);
    },
    { passive: true }
  );

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w <= 0 || h <= 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // Render loop
  let lastNow = performance.now();
  let smoothedMs = 8.33;
  let hudAccum = 0;
  let simTime = 0;
  const wishVec = new THREE.Vector3();
  const relVec = new THREE.Vector3();
  const eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');

  window.__AURORA_DEBUG__ = {
    getTelemetry: (): TelemetrySnapshot => ({
      backend: 'webgpu',
      fps: Number((1000 / Math.max(smoothedMs, 1)).toFixed(1)),
      frameMs: Number(smoothedMs.toFixed(2)),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      activeLandmarkId: activeWorldId,
      mode,
      skyPhase,
      quality: activeQuality,
      cameraPos: [
        Number(camera.position.x.toFixed(1)),
        Number(camera.position.y.toFixed(1)),
        Number(camera.position.z.toFixed(1)),
      ],
    }),
    warpToVista: (id, instant = true) => {
      void loadWorld(id, !instant);
    },
    setSkyPhase: (phase) => {
      autoCycleSky = false;
      applySkyMood(phase);
    },
    setQuality: (preset) => {
      if (!(preset in PRESET_DPR)) return;
      activeQuality = preset;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PRESET_DPR[preset]));
      hud.setActivePreset(preset);
    },
    setMode: (m) => {
      mode = m;
    },
    enterWorld,
  };

  function tick(): void {
    const now = performance.now();
    const rawDt = (now - lastNow) / 1000;
    lastNow = now;
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    if (rawDt > 0 && rawDt <= 0.25) {
      smoothedMs = smoothedMs * 0.9 + rawDt * 1000 * 0.1;
    }

    simTime += dt;
    if (portalCooldown > 0) portalCooldown = Math.max(0, portalCooldown - dt);

    if (autoCycleSky) {
      applySkyMood((skyPhase + dt * 0.015) % 1);
    }

    // Smooth look damping
    const lookLerp = Math.min(dt * 12, 1);
    yaw = THREE.MathUtils.lerp(yaw, targetYaw, lookLerp);
    pitch = THREE.MathUtils.lerp(pitch, targetPitch, lookLerp);

    const D = activeBasis.scaleD;
    const moveSpeed = mode === 'walk'
      ? THREE.MathUtils.clamp(D * (keys.sprint ? 0.14 : 0.075), 5.0, 18.0)
      : D * (keys.sprint ? 0.24 : 0.12);

    // Move along the player's actual look yaw (true first-person Walk/Fly)
    const viewFwdX = -Math.sin(yaw);
    const viewFwdZ = -Math.cos(yaw);
    const viewRightX = Math.cos(yaw);
    const viewRightZ = -Math.sin(yaw);

    wishVec.set(0, 0, 0);
    if (worldEntered && !hud.isDrawerOpen()) {
      const fwdIn = (keys.forward ? 1 : 0) - (keys.backward ? 1 : 0);
      const rightIn = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
      const upIn = mode === 'flight' ? (keys.up ? 1 : 0) - (keys.down ? 1 : 0) : 0;
      wishVec.x += viewFwdX * fwdIn + viewRightX * rightIn;
      wishVec.z += viewFwdZ * fwdIn + viewRightZ * rightIn;
      wishVec.y += upIn * 0.7;
      if (wishVec.lengthSq() > 0) {
        wishVec.normalize().multiplyScalar(moveSpeed);
      }
    }

    // Infinite Auto-Journey gentle dolly & subtle cinematic sway
    if (infiniteTour && !isTransitioning && wishVec.lengthSq() === 0) {
      tourElapsed += dt;
      const swayX = Math.sin(tourElapsed * 0.45) * D * 0.03;
      wishVec.addScaledVector(activeBasis.horizForward, D * 0.028);
      wishVec.addScaledVector(activeBasis.horizRight, swayX);
      targetYaw = activeBasis.defaultYaw + Math.sin(tourElapsed * 0.35) * 0.08;
      if (tourElapsed >= 12.0 && portalCooldown <= 0) {
        stepWorld(1);
      }
    }

    camVel.lerp(wishVec, Math.min(dt * 7.5, 1));
    const nextX = camPos.x + camVel.x * dt;
    const nextZ = camPos.z + camVel.z * dt;
    const fallbackFloor = activeBasis.origin.y - EYE_HEIGHT;

    if (mode === 'walk') {
      if (interactive.canWalkStep(activeWorldId, camPos.x, camPos.z, nextX, nextZ, fallbackFloor)) {
        camPos.x = nextX;
        camPos.z = nextZ;
      } else {
        camVel.x *= 0.2;
        camVel.z *= 0.2;
      }
      const groundY = interactive.sampleGroundY(activeWorldId, camPos.x, camPos.z, fallbackFloor);
      const targetEyeY = groundY + EYE_HEIGHT;
      if (!grounded || camPos.y > targetEyeY + 0.08) {
        verticalVel -= 18.0 * dt;
        camPos.y += verticalVel * dt;
        if (camPos.y <= targetEyeY) {
          camPos.y = targetEyeY;
          verticalVel = 0;
          grounded = true;
        }
      } else {
        camPos.y = THREE.MathUtils.lerp(camPos.y, targetEyeY, Math.min(dt * 12, 1));
        grounded = true;
      }
    } else {
      camPos.x = nextX;
      camPos.z = nextZ;
      camPos.y += camVel.y * dt;
    }

    // Compute local offsets relative to world origin & enforce exploration bounds
    relVec.copy(camPos).sub(activeBasis.origin);
    let fwdDist = relVec.dot(activeBasis.horizForward);
    let rightDist = relVec.dot(activeBasis.horizRight);
    let upDist = relVec.y;

    const isWide13 = activeWorldId === 1;
    const maxFwd = activeDeepWalk ? D * 0.44 : isWide13 ? D * 0.26 : D * 0.19;
    const minFwd = activeDeepWalk ? -D * 0.06 : -D * 0.03;
    const maxRight = activeDeepWalk ? D * 0.22 : isWide13 ? D * 0.16 : D * 0.11;
    const minUp = activeDeepWalk ? -D * 0.02 : -0.5;
    const maxUp = activeDeepWalk ? D * 0.20 : isWide13 ? D * 0.14 : D * 0.10;

    fwdDist = THREE.MathUtils.clamp(fwdDist, minFwd, maxFwd);
    rightDist = THREE.MathUtils.clamp(rightDist, -maxRight, maxRight);
    upDist = THREE.MathUtils.clamp(upDist, minUp, maxUp);

    const safeMinY = activeBasis.origin.y + minUp;
    const safeMaxY = activeBasis.origin.y + maxUp;
    const clampedY = mode === 'walk'
      ? THREE.MathUtils.clamp(camPos.y, safeMinY, safeMaxY)
      : activeBasis.origin.y + upDist;
    camPos
      .copy(activeBasis.origin)
      .addScaledVector(activeBasis.horizForward, fwdDist)
      .addScaledVector(activeBasis.horizRight, rightDist);
    camPos.y = clampedY;

    // Organic footstep bobbing in Walk mode, or gentle hover breath when idle
    const horizSpeed = Math.hypot(camVel.x, camVel.z);
    if (mode === 'walk' && grounded && horizSpeed > 0.4) {
      walkCycle += dt * (4.8 + horizSpeed * 0.22);
    }
    const bobY = mode === 'walk' && grounded && horizSpeed > 0.4
      ? Math.sin(walkCycle * 2) * 0.065
      : Math.sin(simTime * 0.85) * 0.035;
    const bobX = mode === 'walk' && grounded && horizSpeed > 0.4
      ? Math.cos(walkCycle) * 0.03
      : Math.cos(simTime * 0.55) * 0.02;

    camera.position.set(camPos.x + bobX, camPos.y + bobY, camPos.z);
    eulerScratch.set(pitch, yaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(eulerScratch);

    // Update depth-occluded 3D interactive entities (portal ring, relics, gliders, lanterns)
    const { enteredPortal } = interactive.update(dt, simTime, camera);
    if (enteredPortal && !isTransitioning && portalCooldown <= 0) {
      stepWorld(1);
    }

    soundscape.update(camera.position.y + 40, camVel.length() * 6, skyPhase, 180, {
      distance: 999,
      relativeSpeed: 0,
    });

    renderer.render(scene, camera);

    hudAccum += dt;
    if (hudAccum >= 0.09) {
      hudAccum = 0;
      const bearingDeg = (((-yaw * 180) / Math.PI) % 360 + 360) % 360;
      hud.update({
        bearingDeg,
        cameraX: camera.position.x,
        cameraZ: camera.position.z,
        activeLandmarkId: activeWorldId,
        mode,
        flightSpeed: Math.round(moveSpeed * 5),
        nearBoundary: false,
        fps: 1000 / Math.max(smoothedMs, 1),
        backend: 'webgpu',
      });
    }

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);

  window.addEventListener('pagehide', () => {
    activeSplat?.dispose();
    interactive.dispose();
    hud.dispose();
    soundscape.dispose();
    renderer.dispose();
  });
}
