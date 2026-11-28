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
    shadowMaxFar: 1200,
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
    forceWebGL: Boolean(options.forceWebGL),
    reversedDepthBuffer: preferReversed && !options.forceWebGL,
  });

  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 0.62;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  let activeCap = cfg.pixelRatioCap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeCap));
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

  await renderer.init();

  const backend = renderer.backend as { isWebGPUBackend?: boolean };
  const isWebGPU = Boolean(backend?.isWebGPUBackend);

  container.appendChild(renderer.domElement);

  const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 3200;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.55;

  const csmShadowNode = new CSMShadowNode(sunLight, {
    cascades: cfg.shadowCascades,
    maxFar: cfg.shadowMaxFar,
    mode: 'practical',
    lightMargin: 280,
  });
  sunLight.shadow.shadowNode = csmShadowNode;

  const setQuality = (preset: QualityPreset) => {
    const next = QUALITY_PRESETS[preset];
    activeCap = next.pixelRatioCap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeCap));
    sunLight.shadow.mapSize.set(next.shadowMapSize, next.shadowMapSize);
    // Propagate updated shadow map resolution to cloned CSM cascade lights as well
    const csmLights = (csmShadowNode as unknown as { lights?: THREE.DirectionalLight[] }).lights;
    if (Array.isArray(csmLights)) {
      for (const cascadeLight of csmLights) {
        cascadeLight.shadow.mapSize.set(next.shadowMapSize, next.shadowMapSize);
        cascadeLight.shadow.map?.dispose();
        cascadeLight.shadow.map = null;
      }
    }
    csmShadowNode.maxFar = next.shadowMaxFar;
    if ((csmShadowNode as unknown as { camera?: THREE.Camera }).camera) {
      csmShadowNode.updateFrustums();
    }
  };

  const setDynamicPixelRatio = (scale: number) => {
    const clamped = Math.min(Math.max(scale, 0.65), activeCap);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, clamped));
  };

  const resize = (width: number, height: number) => {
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
