import * as THREE from 'three/webgpu';
import { createAuroraRenderer } from '../engine/renderer';
import { LoadingOverlay } from '../ui/loading';
import { loadV3PassageAssets } from './assets';
import { createPassageAtmosphere } from './atmosphere';
import { PassageSoundscape } from './audio';
import { createPassageCamera, type CinemaShotId } from './camera';
import { CinemaPassageHud } from './cinemaHud';
import { PASSAGE_MOODS, resolveMoodId, type PassageMoodId } from './moods';
import { createPassagePostFx } from './postfx';
import { createPassageRockMaterial } from './rockMaterial';
import { createPassageVessel } from './vessel';
import { createPassageWater } from './water';
import { passageChannelCenterX, passageChannelHalfWidth } from './waves';

export interface PassageDebugBridge {
  getState: () => {
    backend: 'webgpu' | 'webgl2';
    mood: PassageMoodId;
    shot: CinemaShotId;
    fps: number;
    drawCalls: number;
    triangles: number;
    voyageZ: number;
    paused: boolean;
  };
  setMood: (mood: PassageMoodId) => Promise<void>;
  setShot: (shot: CinemaShotId, instant?: boolean) => void;
  setVoyageZ: (z: number) => void;
  setPaused: (paused: boolean) => void;
  setHudHidden: (hidden: boolean) => void;
}

declare global {
  interface Window {
    __AURORA_PASSAGE__?: PassageDebugBridge;
  }
}

/**
 * Bootstraps Aurora Passage V3 — the cinema-grade flagship WebGPU/TSL fjord & karst-arch
 * voyage combining Blender 5.3 high-density sculpted basalt walls, real Poly Haven 2K PBR
 * & 32-bit HDRIs, planar-reflected Gerstner waves, backlit canyon mist, cascading falls,
 * and a detailed dark-steel expedition vessel.
 */
export async function bootstrapAuroraPassage(
  root: HTMLElement,
  params: URLSearchParams
): Promise<void> {
  const forceWebGL = params.get('forceWebGL') === '1';
  const initialMood = resolveMoodId(params.get('mood'));
  const initialShotParam = (params.get('shot') ?? 'chase').toLowerCase();
  const initialShot: CinemaShotId =
    initialShotParam === 'quarter' || initialShotParam === 'deck' || initialShotParam === 'wide'
      ? initialShotParam
      : 'chase';
  const hideHud = params.get('clean') === '1';

  const loading = new LoadingOverlay(root);
  loading.setStage('Initializing WebGPU Cinema Engine', 0.05);

  const rendererCtx = await createAuroraRenderer(root, 'high', {
    forceWebGL,
    useReversedDepth: false,
  });
  const { renderer, isWebGPU, sunLight } = rendererCtx;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isWebGPU ? 1.5 : 1.25));
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = PASSAGE_MOODS[initialMood].exposure;

  // Crisp tight shadow frustum centered directly on the expedition vessel (fast + razor sharp!)
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 750;
  sunLight.shadow.camera.left = -65;
  sunLight.shadow.camera.right = 65;
  sunLight.shadow.camera.top = 65;
  sunLight.shadow.camera.bottom = -65;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.05;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.35, 3600);

  const assets = await loadV3PassageAssets(PASSAGE_MOODS[initialMood].hdriKey, (stage, ratio) => {
    loading.setStage(stage, ratio);
  });

  loading.setStage('Compiling WebGPU TSL Ocean & Wet Basalt Shaders', 0.90);

  // Lighting rig
  const hemiLight = new THREE.HemisphereLight(0x738696, 0x04070a, 0.16);
  scene.add(hemiLight, sunLight, sunLight.target);

  // Build world-space 2K triplanar wet basalt & mossy karst material
  const rockMat = createPassageRockMaterial(assets.textures);

  const mountRockGltf = (sceneRoot: THREE.Group, castShadow: boolean) => {
    sceneRoot.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.material = rockMat.material;
        node.castShadow = castShadow;
        node.receiveShadow = true;
      }
    });
    scene.add(sceneRoot);
  };

  mountRockGltf(assets.models.canyonLeft.scene, false);
  mountRockGltf(assets.models.canyonRight.scene, false);
  // Open-sky V-fjord: keep monumental jagged canyon walls & layered headlands cleanly open to the sky!
  mountRockGltf(assets.models.headlands.scene, false);

  // GPU-instanced Poly Haven CC0 photogrammetry shoreline boulders (6 InstancedMeshes -> ~40x faster!)
  const shoreInstanced: THREE.InstancedMesh[] = [];
  const rockProtos: THREE.Mesh[] = [];
  assets.models.shoreRocks.scene.traverse((n) => {
    if (n instanceof THREE.Mesh) rockProtos.push(n);
  });
  if (rockProtos.length > 0) {
    const totalRocks = 42;
    const buckets: THREE.Matrix4[][] = rockProtos.map(() => []);
    let rSeed = 4242;
    const nextR = () => {
      rSeed = (rSeed * 16807) % 2147483647;
      return (rSeed - 1) / 2147483646;
    };
    const dummy = new THREE.Object3D();
    for (let i = 0; i < totalRocks; i++) {
      const z = 165 - i * 15.5 + (nextR() - 0.5) * 8.0;
      const side = i % 2 === 0 ? -1 : 1;
      const cx = passageChannelCenterX(z);
      const hw = passageChannelHalfWidth(z);
      const sc = 4.2 + nextR() * 6.8;
      dummy.scale.set(sc * (0.9 + nextR() * 0.4), sc * (0.7 + nextR() * 0.45), sc * (0.9 + nextR() * 0.4));
      dummy.position.set(cx + side * (hw - 1.5 + nextR() * 4.5), -2.2 + nextR() * 2.2, z);
      dummy.rotation.set((nextR() - 0.5) * 0.35, nextR() * Math.PI * 2, (nextR() - 0.5) * 0.35);
      dummy.updateMatrix();
      buckets[i % rockProtos.length].push(dummy.matrix.clone());
    }
    for (let p = 0; p < rockProtos.length; p++) {
      const mats = buckets[p];
      if (mats.length === 0) continue;
      const inst = new THREE.InstancedMesh(rockProtos[p].geometry, rockMat.material, mats.length);
      for (let k = 0; k < mats.length; k++) inst.setMatrixAt(k, mats[k]);
      inst.instanceMatrix.needsUpdate = true;
      inst.receiveShadow = true;
      inst.castShadow = false;
      scene.add(inst);
      shoreInstanced.push(inst);
    }
  }

  // Flagship Planar-Reflected Gerstner Fjord Ocean
  const water = createPassageWater(assets.textures.waterNormal, isWebGPU);
  scene.add(water.group);

  // Cinema Hero Expedition Research Vessel
  const vessel = createPassageVessel(assets.models.vessel);
  scene.add(vessel.root);

  // Backlit Atmosphere, Soft Mist Veils, Waterfalls, Exhaust Plume, Rain & Aurora
  const atmosphere = createPassageAtmosphere();
  scene.add(atmosphere.group);

  // WebGPU TSL 4x MSAA + Selective HDR Bloom + Cinema Vignette/Film Post-FX
  const postFx = createPassagePostFx(renderer, scene, camera, isWebGPU);

  // Cinema Orbit / Multi-Angle Camera & Spatial Soundscape
  const passageCam = createPassageCamera(camera, renderer.domElement);
  const soundscape = new PassageSoundscape();

  let currentMood: PassageMoodId = initialMood;
  let paused = params.get('paused') === '1';
  let userMistScale = 1.0;
  let userWaveAmp = PASSAGE_MOODS[initialMood].waveAmp;
  let userSpeed = 1.0;

  const sunVec = new THREE.Vector3();

  const applyMood = async (moodId: PassageMoodId): Promise<void> => {
    currentMood = moodId;
    const m = PASSAGE_MOODS[moodId];
    userWaveAmp = m.waveAmp;
    userMistScale = 1.0;

    // Load & bind the real 32-bit Poly Haven CC0 HDRI for physical wet-rock & steel IBL!
    const hdr = await assets.loadHdri(m.hdriKey);
    scene.environment = hdr;
    scene.environmentIntensity = m.envIntensity;

    renderer.toneMappingExposure = m.exposure;

    sunVec.set(...m.sunDir).normalize();
    sunLight.color.setHex(m.sunColor);
    sunLight.intensity = m.sunIntensity;
    hemiLight.color.setHex(m.hemiSky);
    hemiLight.groundColor.setHex(m.hemiGround);
    hemiLight.intensity = m.hemiIntensity;

    rockMat.uniforms.rockTint.value.setHex(m.rockTint);
    rockMat.uniforms.mossTint.value.setHex(m.mossTint);
    rockMat.uniforms.mossStrength.value = m.mossStrength;
    rockMat.uniforms.wetBoost.value = m.wetBoost;
    rockMat.uniforms.fogColor.value.setHex(m.fogColor);
    rockMat.uniforms.mieColor.value.setHex(m.mieColor);
    rockMat.uniforms.fogDensity.value = m.fogDensity * userMistScale;
    rockMat.uniforms.mieIntensity.value = m.mieIntensity;
    rockMat.uniforms.sunDir.value.copy(sunVec);

    water.uniforms.waveAmp.value = userWaveAmp;
    water.uniforms.deepColor.value.setHex(m.waterDeep);
    water.uniforms.shallowColor.value.setHex(m.waterShallow);
    water.uniforms.reflectStrength.value = m.waterReflectStrength;
    water.uniforms.reflectTint.value.setHex(m.waterReflectTint);
    water.uniforms.reflectGain.value = m.waterReflectGain;
    water.uniforms.specBoost.value = m.waterSpecBoost;
    water.uniforms.sunDir.value.copy(sunVec);
    water.uniforms.sunColor.value.setHex(m.sunColor);
    water.uniforms.fogColor.value.setHex(m.fogColor);
    water.uniforms.skyHorizon.value.setHex(m.skyHorizon);
    water.uniforms.mieColor.value.setHex(m.mieColor);
    water.uniforms.fogDensity.value = m.fogDensity * userMistScale;
    water.uniforms.mieIntensity.value = m.mieIntensity;

    atmosphere.setMoodParams({
      skyTop: m.skyTop,
      skyHorizon: m.skyHorizon,
      mieColor: m.mieColor,
      mieIntensity: m.mieIntensity,
      sunDir: sunVec,
      mistOpacity: m.mistOpacity * userMistScale,
      rainIntensity: m.rainIntensity,
      lightningEnabled: m.lightningEnabled,
      auroraIntensity: m.auroraIntensity,
      starsIntensity: m.starsIntensity,
      fogColor: m.fogColor,
    });

    vessel.setLightsIntensity(m.vesselLightIntensity, m.searchlightIntensity);
    postFx.setBloom(m.bloomStrength, m.bloomThreshold);
  };

  await applyMood(initialMood);
  passageCam.setShot(initialShot, true);

  // Whisper-quiet Cinema Footer UI
  const hud = new CinemaPassageHud(root, initialMood, {
    onMoodChange: (m) => {
      void applyMood(m);
    },
    onShotChange: (s) => {
      passageCam.setShot(s, false);
    },
    onTogglePause: () => {
      paused = !paused;
      return paused;
    },
    onBloomChange: (v) => {
      postFx.setBloom(v);
    },
    onMistChange: (scale) => {
      userMistScale = scale;
      const m = PASSAGE_MOODS[currentMood];
      rockMat.uniforms.fogDensity.value = m.fogDensity * scale;
      water.uniforms.fogDensity.value = m.fogDensity * scale;
      atmosphere.setMoodParams({
        skyTop: m.skyTop,
        skyHorizon: m.skyHorizon,
        mieColor: m.mieColor,
        mieIntensity: m.mieIntensity,
        sunDir: sunVec,
        mistOpacity: m.mistOpacity * scale,
        rainIntensity: m.rainIntensity,
        lightningEnabled: m.lightningEnabled,
        auroraIntensity: m.auroraIntensity,
        starsIntensity: m.starsIntensity,
        fogColor: m.fogColor,
      });
    },
    onWavesChange: (v) => {
      userWaveAmp = v;
      water.uniforms.waveAmp.value = v;
    },
    onFovChange: (v) => {
      passageCam.setFov(v);
    },
    onSpeedChange: (v) => {
      userSpeed = v;
    },
    onToggleAudio: () => soundscape.toggle(),
  });

  hud.setActiveShot(initialShot);
  hud.setPaused(paused);
  if (hideHud) hud.setHidden(true);

  const initialZParam = params.get('z');
  if (initialZParam !== null) {
    const parsedZ = Number(initialZParam);
    if (Number.isFinite(parsedZ)) vessel.setVoyageZ(parsedZ);
  }

  // Smoothly dismiss loading screen immediately on ready (no clunky click gate!)
  loading.setStage('Entering Aurora Passage', 1.0);
  loading.fadeOut();

  let fpsEma = 60;
  let lastFrameMs = performance.now();
  let hudTick = 0;
  let elapsed = 0;
  let drawCalls = 0;
  let triangles = 0;

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', onResize);

  window.__AURORA_PASSAGE__ = {
    getState: () => ({
      backend: isWebGPU ? 'webgpu' : 'webgl2',
      mood: currentMood,
      shot: passageCam.shot,
      fps: Math.round(fpsEma * 10) / 10,
      drawCalls,
      triangles,
      voyageZ: Math.round(vessel.voyageZ * 10) / 10,
      paused,
    }),
    setMood: async (mood) => {
      hud.setActiveMood(mood);
      await applyMood(mood);
    },
    setShot: (shot, instant = true) => {
      hud.setActiveShot(shot);
      passageCam.setShot(shot, instant);
    },
    setVoyageZ: (z) => {
      vessel.setVoyageZ(z);
    },
    setPaused: (p) => {
      paused = p;
      hud.setPaused(p);
    },
    setHudHidden: (h) => {
      hud.setHidden(h);
    },
  };

  let disposed = false;
  const disposeAll = () => {
    if (disposed) return;
    disposed = true;
    renderer.setAnimationLoop(null);
    window.removeEventListener('resize', onResize);
    passageCam.dispose();
    hud.dispose();
    soundscape.dispose();
    postFx.dispose();
    water.dispose();
    vessel.dispose();
    atmosphere.dispose();
    for (const inst of shoreInstanced) inst.dispose();
    rockMat.material.dispose();
    assets.dispose();
    renderer.dispose();
  };
  window.addEventListener('pagehide', disposeAll, { once: true });

  // Kick off cinema render loop
  renderer.setAnimationLoop(() => {
    if (disposed) return;
    const now = performance.now();
    const rawDt = Math.max(0.001, (now - lastFrameMs) / 1000);
    lastFrameMs = now;
    const dt = Math.min(0.05, rawDt);
    elapsed += dt;
    fpsEma = fpsEma * 0.92 + (1 / rawDt) * 0.08;

    vessel.update(elapsed, dt, userWaveAmp, userSpeed, paused);

    // Keep shadow frustum anchored tightly around the expedition vessel
    sunLight.target.position.copy(vessel.position);
    sunLight.position.copy(vessel.position).addScaledVector(sunVec, 380);
    sunLight.target.updateMatrixWorld();

    water.uniforms.time.value = elapsed;
    water.uniforms.vesselPos.value.copy(vessel.position);
    water.uniforms.vesselForward.value.copy(vessel.forward);

    atmosphere.update(elapsed, dt, vessel.position, vessel.forward);
    passageCam.update(dt, elapsed, vessel.position, vessel.root.rotation.y);
    soundscape.update(elapsed, userWaveAmp, userSpeed, paused);

    postFx.postProcessing.render();

    drawCalls = renderer.info.render.calls;
    triangles = renderer.info.render.triangles;

    hudTick += dt;
    if (hudTick >= 0.35) {
      hudTick = 0;
      hud.setTelemetry(isWebGPU ? 'WebGPU' : 'WebGL2', fpsEma);
    }
  });
}
