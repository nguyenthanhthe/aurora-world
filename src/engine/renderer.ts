import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import type { QualityConfig, QualityPreset } from '../types/world';

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  balanced: {
    label: 'Balanced',
    pixelRatioCap: 1.0,
    shadowMapSize: 1024,
    shadowCascades: 3,
    shadowMaxFar: 1400,
    cloudSteps: 16,
    cloudResolutionScale: 0.5,
    grassCount: 42000,
    bloomEnabled: true,
    lensflareEnabled: false,
    godRaysEnabled: false,
  },
  high: {
    label: 'High (60 FPS Target)',
    pixelRatioCap: 1.5,
    shadowMapSize: 2048,
    shadowCascades: 4,
    shadowMaxFar: 2200,
    cloudSteps: 26,
    cloudResolutionScale: 0.5,
    grassCount: 85000,
    bloomEnabled: true,
    lensflareEnabled: true,
    godRaysEnabled: true,
  },
  ultra: {
    label: 'Ultra Cinema',
    pixelRatioCap: 2.0,
    shadowMapSize: 2048,
    shadowCascades: 4,
    shadowMaxFar: 2600,
    cloudSteps: 38,
    cloudResolutionScale: 0.65,
    grassCount: 135000,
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
    antialias: false,
    forceWebGL: Boolean(options.forceWebGL),
    reversedDepthBuffer: preferReversed && !options.forceWebGL,
    powerPreference: 'high-performance',
  });

  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

  await renderer.init();

  const backend = renderer.backend as { isWebGPUBackend?: boolean };
  const isWebGPU = Boolean(backend?.isWebGPUBackend);

  container.appendChild(renderer.domElement);

  const sunLight = new THREE.DirectionalLight(0xfff6e5, 3.6);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 3600;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.45;

  const csmShadowNode = new CSMShadowNode(sunLight, {
    cascades: cfg.shadowCascades,
    maxFar: cfg.shadowMaxFar,
    mode: 'practical',
    lightMargin: 320,
  });
  sunLight.shadow.shadowNode = csmShadowNode;

  const setQuality = (preset: QualityPreset) => {
    const next = QUALITY_PRESETS[preset];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, next.pixelRatioCap));
    sunLight.shadow.mapSize.set(next.shadowMapSize, next.shadowMapSize);
    csmShadowNode.maxFar = next.shadowMaxFar;
    csmShadowNode.updateFrustums();
  };

  const resize = (width: number, height: number) => {
    renderer.setSize(width, height);
    csmShadowNode.updateFrustums();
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
    resize,
    dispose,
  };
}
