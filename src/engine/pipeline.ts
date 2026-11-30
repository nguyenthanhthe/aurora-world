import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  dot,
  float,
  getViewPosition,
  interleavedGradientNoise,
  mix,
  mul,
  pass,
  screenCoordinate,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { lensflare } from 'three/addons/tsl/display/LensflareNode.js';
import { QUALITY_PRESETS } from './renderer';
import type { AtmosphereRig } from './atmosphere';
import type { QualityPreset } from '../types/world';

export type CloudCompositeBuilder = (
  sceneColorNode: ReturnType<ReturnType<typeof pass>['getTextureNode']>,
  sceneDepthNode: ReturnType<ReturnType<typeof pass>['getTextureNode']>
) => ReturnType<typeof vec4>;

export interface AuroraPipeline {
  readonly renderPipeline: THREE.RenderPipeline;
  readonly render: () => void;
  readonly update: (camera: THREE.PerspectiveCamera) => void;
  readonly setQuality: (preset: QualityPreset) => void;
  readonly setCloudComposite: (builder: CloudCompositeBuilder | null) => void;
  readonly setExposureFade: (fade: number) => void;
  readonly dispose: () => void;
}

export function createAuroraPipeline(
  renderer: THREE.WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  atmosphere: AtmosphereRig,
  initialPreset: QualityPreset,
  initialCloudComposite: CloudCompositeBuilder | null = null
): AuroraPipeline {
  const renderPipeline = new THREE.RenderPipeline(renderer);
  const uExposureFade = uniform(1.0);
  const uCamPos = uniform(new THREE.Vector3());
  const uCamWorldMatrix = uniform(new THREE.Matrix4());
  const uCamProjInverse = uniform(new THREE.Matrix4());
  const uSunDir = uniform(new THREE.Vector3(0, 1, 0));
  const uSunScreenPos = uniform(new THREE.Vector2(0.5, 0.5));
  const uSunScreenVis = uniform(0.0);
  const uHazeColor = uniform(new THREE.Color(0x9bc4eb));
  const uSunGlowColor = uniform(new THREE.Color(0xfff1d2));

  const sunProjScratch = new THREE.Vector3();
  const camForwardScratch = new THREE.Vector3();

  let activePreset: QualityPreset = initialPreset;
  let cloudCompositeBuilder: CloudCompositeBuilder | null = initialCloudComposite;
  const activeDisposableNodes: Array<{ dispose?: () => void }> = [];

  const disposeGraphNodes = () => {
    for (const node of activeDisposableNodes) {
      node.dispose?.();
    }
    activeDisposableNodes.length = 0;
  };

  const rebuildGraph = () => {
    disposeGraphNodes();
    const cfg = QUALITY_PRESETS[activePreset];

    // Single crisp HDR scene pass (zero redundant MRT overhead -> maximum FPS on both iGPU and RTX!)
    const scenePass = pass(scene, camera, { samples: 0 });
    activeDisposableNodes.push(scenePass as unknown as { dispose?: () => void });
    const colorNode = scenePass.getTextureNode('output');
    const depthNode = scenePass.getTextureNode('depth');

    const withClouds = cloudCompositeBuilder
      ? cloudCompositeBuilder(colorNode, depthNode)
      : colorNode;

    // Physical distant aerial perspective (keeps foreground crisp 0-350m, layers distant km arches into alpine blue mist)
    // + ultra-fast dithered 6-tap volumetric radial sun shafts through stone arches
    const aerialAndShafts = Fn(() => {
      const baseCol = (withClouds as ReturnType<typeof vec4>).xyz;
      const depth = depthNode.sample(screenUV).r;

      const viewPos = getViewPosition(screenUV, depth, uCamProjInverse);
      const worldPos = uCamWorldMatrix.mul(vec4(viewPos, 1.0)).xyz;
      const rayVec = worldPos.sub(uCamPos);
      const dist = rayVec.length();
      const rayDir = rayVec.div(dist.max(0.001));

      // Gate terrain vs SkyMesh dome (~25km) in linear world distance so distant 2-15km landmarks keep true aerial perspective
      const isTerrain = float(1.0).sub(smoothstep(22500.0, 26800.0, dist));

      // Clear foreground up to 180m, layered alpine atmospheric depth separation across 0.2km -> 15km
      const hazeDist = dist.sub(180.0).max(0.0);
      const heightDensity = float(1.0)
        .sub(smoothstep(0.0, 1400.0, worldPos.y.max(0.0)))
        .mul(0.68)
        .add(0.32);
      const opticalDepth = hazeDist.mul(0.00014).mul(heightDensity);
      const fogAmount = float(1.0)
        .sub(opticalDepth.negate().exp())
        .clamp(0.0, 0.66)
        .mul(isTerrain);

      const sunDot = rayDir.dot(uSunDir).max(0.0);
      const mieGlow = sunDot.pow(8.0).mul(0.32);
      const fogTint = mix(uHazeColor, uSunGlowColor, mieGlow.clamp(0.0, 0.55));

      let result = mix(baseCol, fogTint, fogAmount);

      if (cfg.godRaysEnabled) {
        const jitter = interleavedGradientNoise(screenCoordinate.xy);
        const deltaUV = screenUV.sub(uSunScreenPos).mul(float(1.0 / 6.0)).mul(0.68);
        const sampleUV = screenUV.sub(deltaUV.mul(jitter)).toVar();
        const shaftAccum = float(0.0).toVar();
        const decay = float(1.0).toVar();

        Loop(6, () => {
          sampleUV.subAssign(deltaUV);
          const clampedUV = sampleUV.clamp(vec2(0.001), vec2(0.999));
          const sDepth = depthNode.sample(clampedUV).r;
          // At near=0.5, far=28000: depth(10km)=0.999967, sky(25km)=0.999998 -> strict sky-only occlusion mask
          const skyMask = smoothstep(0.999982, 0.999997, sDepth);
          shaftAccum.addAssign(skyMask.mul(decay));
          decay.mulAssign(0.84);
        });

        const radialFade = float(1.0)
          .sub(screenUV.distance(uSunScreenPos).mul(1.05))
          .clamp(0.0, 1.0);
        const shafts = shaftAccum
          .div(6.0)
          .mul(radialFade)
          .mul(uSunScreenVis)
          .mul(0.24);
        result = result.add(uSunGlowColor.mul(shafts));
      }

      return vec4(result, float(1.0));
    });

    let finalNode: THREE.Node = aerialAndShafts();

    // Single selective HDR Bloom pass (lights up starship thrusters, aurora ribbons, citadel rings, sunlit clouds with half the GPU passes!)
    if (cfg.bloomEnabled) {
      const sceneBloom = bloom(finalNode as never, 0.14, 0.38, 1.65);
      activeDisposableNodes.push(sceneBloom as unknown as { dispose?: () => void });
      finalNode = (finalNode as ReturnType<typeof vec4>).add(sceneBloom);

      if (cfg.lensflareEnabled) {
        const flarePass = lensflare(sceneBloom, {
          threshold: uniform(1.0),
          ghostAttenuationFactor: uniform(32),
          ghostSpacing: uniform(0.22),
        });
        activeDisposableNodes.push(flarePass as unknown as { dispose?: () => void });
        finalNode = (finalNode as ReturnType<typeof vec4>).add(mul(flarePass as never, 0.14));
      }
    }

    // Subtle filmic color grading (zero extra passes): shadow cool lift + sunlit highlight warmth + gentle vibrance
    const rawRgb = (finalNode as ReturnType<typeof vec4>).xyz;
    const luma = dot(rawRgb, vec3(0.2126, 0.7152, 0.0722));
    const vibranced = mix(vec3(luma, luma, luma), rawRgb, float(1.08));
    const shadowSplit = float(1.0).sub(smoothstep(0.04, 0.42, luma));
    const highSplit = smoothstep(0.45, 1.35, luma);
    const gradedRgb = vibranced
      .mul(mix(vec3(1.0, 1.0, 1.0), vec3(0.95, 0.99, 1.05), shadowSplit.mul(0.35)))
      .mul(mix(vec3(1.0, 1.0, 1.0), vec3(1.03, 1.01, 0.97), highSplit.mul(0.35)));

    const centered = screenUV.sub(vec2(0.5, 0.5));
    const vig = float(1.0).sub(centered.dot(centered).mul(0.24)).clamp(0.76, 1.0);
    renderPipeline.outputNode = vec4(
      gradedRgb.mul(vig).mul(uExposureFade),
      float(1.0)
    );
    renderPipeline.needsUpdate = true;
  };

  rebuildGraph();

  const update = (cam: THREE.PerspectiveCamera) => {
    cam.updateMatrixWorld();
    uCamPos.value.copy(cam.position);
    uCamWorldMatrix.value.copy(cam.matrixWorld);
    uCamProjInverse.value.copy(cam.projectionMatrixInverse);

    const sunDir = atmosphere.getSunDirection();
    uSunDir.value.copy(sunDir);
    uHazeColor.value.copy(atmosphere.getHazeColor());
    uSunGlowColor.value.copy(atmosphere.getSunGlowColor());

    cam.getWorldDirection(camForwardScratch);
    const facingSun = camForwardScratch.dot(sunDir);
    if (facingSun > 0.05 && sunDir.y > -0.05) {
      sunProjScratch
        .copy(cam.position)
        .addScaledVector(sunDir, 12000)
        .project(cam);
      // screenUV uses top-left origin (y=0 at top), whereas NDC y=+1 is top -> flip Y!
      uSunScreenPos.value.set(sunProjScratch.x * 0.5 + 0.5, 0.5 - sunProjScratch.y * 0.5);
      const elevFade = THREE.MathUtils.smoothstep(sunDir.y, -0.05, 0.18);
      uSunScreenVis.value = THREE.MathUtils.smoothstep(facingSun, 0.05, 0.65) * elevFade;
    } else {
      uSunScreenVis.value = 0;
    }
  };

  return {
    renderPipeline,
    render: () => {
      renderPipeline.render();
    },
    update,
    setQuality: (preset: QualityPreset) => {
      if (!(preset in QUALITY_PRESETS) || preset === activePreset) return;
      activePreset = preset;
      rebuildGraph();
    },
    setCloudComposite: (builder: CloudCompositeBuilder | null) => {
      cloudCompositeBuilder = builder;
      rebuildGraph();
    },
    setExposureFade: (fade: number) => {
      uExposureFade.value = Number.isNaN(fade) ? 0 : Math.min(Math.max(fade, 0), 1);
    },
    dispose: () => {
      disposeGraphNodes();
    },
  };
}
