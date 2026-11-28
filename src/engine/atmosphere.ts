import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import type { Vec3 } from '../types/world';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function computeSunDirectionForSkyPhase(skyPhaseInput: number): Vec3 {
  const phase = clamp01(skyPhaseInput);
  // 0.0 => crisp alpine noon (~44 deg elevation, 128 deg raking side-light azimuth for sculptural shadows)
  // 0.5 => golden sunset (~8 deg elevation)
  // 1.0 => deep aurora twilight (-14 deg below horizon)
  const elevationDeg =
    phase <= 0.5
      ? 44 - (phase / 0.5) * 36
      : 8 - ((phase - 0.5) / 0.5) * 22;
  const azimuthDeg = 128 + phase * 68;

  const elev = (elevationDeg * Math.PI) / 180;
  const azim = (azimuthDeg * Math.PI) / 180;
  const cosElev = Math.cos(elev);

  const x = Math.sin(azim) * cosElev;
  const y = Math.sin(elev);
  const z = -Math.cos(azim) * cosElev;
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export function computeAuroraVisibility(skyPhaseInput: number): number {
  const phase = clamp01(skyPhaseInput);
  if (phase <= 0.55) return 0;
  const t = clamp01((phase - 0.55) / 0.45);
  return t * t * (3 - 2 * t);
}

export interface AtmosphereRig {
  readonly skyMesh: SkyMesh;
  readonly hemisphereLight: THREE.HemisphereLight;
  readonly getSkyPhase: () => number;
  readonly setSkyPhase: (phase: number) => void;
  readonly getSunDirection: () => THREE.Vector3;
  readonly getHazeColor: () => THREE.Color;
  readonly getSunGlowColor: () => THREE.Color;
  readonly update: (camera: THREE.PerspectiveCamera) => void;
  readonly refreshEnvironment: () => void;
  readonly dispose: () => void;
}

export function createAtmosphereRig(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  sunLight: THREE.DirectionalLight
): AtmosphereRig {
  const sunDirWorld = new THREE.Vector3();
  const moonDirWorld = new THREE.Vector3(-0.35, 0.52, -0.78).normalize();
  let currentSkyPhase = 0;

  const hemisphereLight = new THREE.HemisphereLight(0xaad6ff, 0x3b5834, 0.95);
  scene.add(hemisphereLight);
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Three.js r187 native TSL SkyMesh (physically-based Rayleigh + Mie + high-altitude clouds, works on both WebGPU & WebGL2)
  // Source: https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_ocean.html
  const skyMesh = new SkyMesh();
  skyMesh.scale.setScalar(25000);
  skyMesh.turbidity.value = 2.6;
  skyMesh.rayleigh.value = 1.65;
  skyMesh.mieCoefficient.value = 0.0045;
  skyMesh.mieDirectionalG.value = 0.84;
  skyMesh.cloudCoverage.value = 0.36;
  skyMesh.cloudDensity.value = 0.45;
  skyMesh.cloudElevation.value = 0.52;
  scene.add(skyMesh);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new SkyMesh();
  envSky.scale.setScalar(1000);
  envScene.add(envSky);
  let envRenderTarget: THREE.RenderTarget | null = null;
  let lastEnvPhase = -1;

  const daySunColor = new THREE.Color(0xfff8eb);
  const duskSunColor = new THREE.Color(0xff9c52);
  const nightMoonColor = new THREE.Color(0x52d6c4);

  const daySkyColor = new THREE.Color(0xa6d6ff);
  const duskSkyColor = new THREE.Color(0xffab76);
  const nightSkyColor = new THREE.Color(0x164a5c);

  const dayGroundColor = new THREE.Color(0x3a5a32);
  const nightGroundColor = new THREE.Color(0x102422);

  const dayHazeColor = new THREE.Color(0xb2d5f5);
  const duskHazeColor = new THREE.Color(0xe6a678);
  const nightHazeColor = new THREE.Color(0x0c2130);
  const activeHazeColor = new THREE.Color().copy(dayHazeColor);

  const dayGlowColor = new THREE.Color(0xfff1d2);
  const duskGlowColor = new THREE.Color(0xff9a44);
  const nightGlowColor = new THREE.Color(0x30f0b4);
  const activeGlowColor = new THREE.Color().copy(dayGlowColor);

  const refreshEnvironment = () => {
    envSky.sunPosition.value.copy(skyMesh.sunPosition.value);
    envSky.turbidity.value = skyMesh.turbidity.value;
    envSky.rayleigh.value = skyMesh.rayleigh.value;
    envSky.mieCoefficient.value = skyMesh.mieCoefficient.value;
    envSky.mieDirectionalG.value = skyMesh.mieDirectionalG.value;
    const envSkyWithDisc = envSky as unknown as { showSunDisc?: { value: boolean } };
    if (envSkyWithDisc.showSunDisc) {
      envSkyWithDisc.showSunDisc.value = false;
    }

    const nextTarget = pmremGenerator.fromScene(envScene);
    scene.environment = nextTarget.texture;
    if (envRenderTarget) envRenderTarget.dispose();
    envRenderTarget = nextTarget;
    lastEnvPhase = currentSkyPhase;
  };

  const applySkyPhase = (phaseInput: number) => {
    currentSkyPhase = clamp01(phaseInput);
    const [sx, sy, sz] = computeSunDirectionForSkyPhase(currentSkyPhase);
    sunDirWorld.set(sx, sy, sz).normalize();

    const duskFactor = Math.sin(clamp01(currentSkyPhase * 1.45) * Math.PI);
    const nightFactor = computeAuroraVisibility(currentSkyPhase);

    if (currentSkyPhase <= 0.6) {
      sunLight.color.copy(daySunColor).lerp(duskSunColor, duskFactor * 0.85);
      sunLight.intensity = THREE.MathUtils.lerp(2.75, 1.45, currentSkyPhase / 0.6);
    } else {
      sunLight.color.copy(duskSunColor).lerp(nightMoonColor, nightFactor);
      sunLight.intensity = THREE.MathUtils.lerp(1.45, 0.98, nightFactor);
    }

    hemisphereLight.color
      .copy(daySkyColor)
      .lerp(duskSkyColor, duskFactor * 0.55)
      .lerp(nightSkyColor, nightFactor * 0.85);
    hemisphereLight.groundColor.copy(dayGroundColor).lerp(nightGroundColor, nightFactor);
    hemisphereLight.intensity = THREE.MathUtils.lerp(0.62, 0.56, nightFactor);

    activeHazeColor
      .copy(dayHazeColor)
      .lerp(duskHazeColor, duskFactor * 0.7)
      .lerp(nightHazeColor, nightFactor * 0.94);

    activeGlowColor
      .copy(dayGlowColor)
      .lerp(duskGlowColor, duskFactor * 0.8)
      .lerp(nightGlowColor, nightFactor * 0.92);

    skyMesh.sunPosition.value.copy(sunDirWorld);
    skyMesh.turbidity.value = THREE.MathUtils.lerp(2.2, 6.5, duskFactor);
    skyMesh.rayleigh.value = THREE.MathUtils.lerp(1.45, 0.34, nightFactor);
    skyMesh.mieCoefficient.value = THREE.MathUtils.lerp(0.0038, 0.014, duskFactor);
    skyMesh.cloudCoverage.value = THREE.MathUtils.lerp(0.38, 0.14, nightFactor);

    // Calibrated for Three.js r187 SkyMesh HDR luminance + AgX filmic tone mapping (crisp alpine daylight & glowing aurora night)
    renderer.toneMappingExposure = THREE.MathUtils.lerp(0.68, 1.12, nightFactor);
    scene.environmentIntensity = THREE.MathUtils.lerp(0.28, 0.22, nightFactor);

    if (Math.abs(currentSkyPhase - lastEnvPhase) > 0.06) {
      refreshEnvironment();
    }
  };

  applySkyPhase(0);
  refreshEnvironment();

  const update = (cam: THREE.PerspectiveCamera) => {
    const effectiveLightDir = currentSkyPhase > 0.72 ? moonDirWorld : sunDirWorld;
    sunLight.target.position.set(cam.position.x, 0, cam.position.z);
    sunLight.position
      .copy(sunLight.target.position)
      .addScaledVector(effectiveLightDir, 1800);
    sunLight.target.updateMatrixWorld();
    skyMesh.position.copy(cam.position);
  };

  const dispose = () => {
    envRenderTarget?.dispose();
    pmremGenerator.dispose();
    skyMesh.geometry.dispose();
    envSky.geometry.dispose();
  };

  return {
    skyMesh,
    hemisphereLight,
    getSkyPhase: () => currentSkyPhase,
    setSkyPhase: applySkyPhase,
    getSunDirection: () => sunDirWorld,
    getHazeColor: () => activeHazeColor,
    getSunGlowColor: () => activeGlowColor,
    update,
    refreshEnvironment,
    dispose,
  };
}
