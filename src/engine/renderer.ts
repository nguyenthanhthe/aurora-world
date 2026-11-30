import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import type { QualityConfig, QualityPreset } from '../types/world';

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  balanced: {
    label: 'Balanced',
    pixelRatioCap: 0.85,
    shadowMapSize: 1024,
    shadowCascades: 2,
    shadowMaxFar: 900,
    cloudSteps: 8,
    cloudResolutionScale: 0.5,
    grassCount: 36000,
    bloomEnabled: true,
    lensflareEnabled: false,
    godRaysEnabled: false,
  },
  high: {
    label: 'High (60 FPS Target)',
    pixelRatioCap: 1.0,
    shadowMapSize: 1024,
    shadowCascades: 2,
    shadowMaxFar: 1450,
    cloudSteps: 12,
    cloudResolutionScale: 0.5,
    grassCount: 72000,
    bloomEnabled: true,
    lensflareEnabled: false,
    godRaysEnabled: true,
  },
  ultra: {
    label: 'Ultra Cinema',
    pixelRatioCap: 1.5,
    shadowMapSize: 2048,
    shadowCascades: 3,
    shadowMaxFar: 1800,
    cloudSteps: 18,
    cloudResolutionScale: 0.65,
    grassCount: 110000,
    bloomEnabled: true,
    lensflareEnabled: true,
    godRaysEnabled: true,
  },
};

export function shouldEnableWebGPUCompute(isWebGPUBackend: boolean): boolean {
  return isWebGPUBackend === true;
}

export function shouldResizeShadowMap(currentSize: number, nextSize: number): boolean {
  return currentSize !== nextSize;
}

export function resolveDepthBufferMode(
  isWebGPUBackend: boolean,
  preferReversedDepth: boolean
): { reversedDepthBuffer: boolean; near: number; far: number } {
  if (isWebGPUBackend && preferReversedDepth) {
    return { reversedDepthBuffer: true, near: 0.4, far: 28000 };
  }
  return { reversedDepthBuffer: false, near: 0.5, far: 28000 };
}

export interface AuroraRendererContext {
  readonly renderer: THREE.WebGPURenderer;
  readonly isWebGPU: boolean;
  readonly sunLight: THREE.DirectionalLight;
  readonly csmShadowNode: CSMShadowNode;
  readonly setQuality: (preset: QualityPreset) => void;
  readonly setDynamicPixelRatio: (scale: number) => void;
  readonly resize: (width: number, height: number) => void;
  readonly dispose: () => void;
}

export async function createAuroraRenderer(
  container: HTMLElement,
  initialPreset: QualityPreset,
  options: { forceWebGL?: boolean; useReversedDepth?: boolean } = {}
): Promise<AuroraRendererContext> {
  const cfg = QUALITY_PRESETS[initialPreset];
  const preferReversed = options.useReversedDepth ?? false;

  const renderer = new THREE.WebGPURenderer({
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL: Boolean(options.forceWebGL),
    reversedDepthBuffer: preferReversed && !options.forceWebGL,
  });

  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 0.62;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  let activeCap = cfg.pixelRatioCap;
  let appliedPixelRatio = Math.min(window.devicePixelRatio || 1, activeCap);
  renderer.setPixelRatio(appliedPixelRatio);
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

  await renderer.init();

  const backend = renderer.backend as { isWebGPUBackend?: boolean };
  const isWebGPU = Boolean(backend?.isWebGPUBackend);

  container.appendChild(renderer.domElement);

  const sunLight = new THREE.DirectionalLight(0xfff1d6, 3.15);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 3200;
  sunLight.shadow.radius = 3.0;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.24;

  const csmShadowNode = new CSMShadowNode(sunLight, {
    cascades: cfg.shadowCascades,
    maxFar: cfg.shadowMaxFar,
    mode: 'practical',
    lightMargin: 280,
  });
  csmShadowNode.fade = true;
  sunLight.shadow.shadowNode = csmShadowNode;

  let activePreset: QualityPreset = initialPreset;

  const applyPixelRatioIfChanged = (scale: number) => {
    const nextPr = Math.min(window.devicePixelRatio || 1, scale);
    if (Math.abs(nextPr - appliedPixelRatio) >= 0.03) {
      appliedPixelRatio = nextPr;
      renderer.setPixelRatio(nextPr);
    }
  };

  const setQuality = (preset: QualityPreset) => {
    const next = QUALITY_PRESETS[preset];
    if (!next) return;
    activeCap = next.pixelRatioCap;
    applyPixelRatioIfChanged(activeCap);
    if (preset === activePreset) return;
    activePreset = preset;

    if (shouldResizeShadowMap(sunLight.shadow.mapSize.x, next.shadowMapSize)) {
      sunLight.shadow.mapSize.set(next.shadowMapSize, next.shadowMapSize);
      const csmLights = (csmShadowNode as unknown as { lights?: THREE.DirectionalLight[] }).lights;
      if (Array.isArray(csmLights)) {
        for (const cascadeLight of csmLights) {
          if (shouldResizeShadowMap(cascadeLight.shadow.mapSize.x, next.shadowMapSize)) {
            cascadeLight.shadow.mapSize.set(next.shadowMapSize, next.shadowMapSize);
          }
        }
      }
    }
    csmShadowNode.maxFar = next.shadowMaxFar;
    if ((csmShadowNode as unknown as { camera?: THREE.Camera }).camera) {
      csmShadowNode.updateFrustums();
    }
  };

  const setDynamicPixelRatio = (scale: number) => {
    const safeScale = Number.isFinite(scale) ? scale : activeCap;
    const clamped = Math.min(Math.max(safeScale, 0.65), activeCap);
    applyPixelRatioIfChanged(clamped);
  };

  const resize = (width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    renderer.setSize(width, height);
    if ((csmShadowNode as unknown as { camera?: THREE.Camera }).camera) {
      csmShadowNode.updateFrustums();
    }
  };

  const dispose = () => {
    csmShadowNode.dispose();
    renderer.dispose();
  };

  return {
    renderer,
    isWebGPU,
    sunLight,
    csmShadowNode,
    setQuality,
    setDynamicPixelRatio,
    resize,
    dispose,
  };
}
