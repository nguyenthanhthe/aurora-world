import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  emissive,
  float,
  getViewPosition,
  mix,
  mrt,
  mul,
  output,
  pass,
  screenUV,
  smoothstep,
  uniform,
  vec2,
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
  const uHazeColor = uniform(new THREE.Color(0xb2d5f5));
  const uSunGlowColor = uniform(new THREE.Color(0xfff1d2));

  const sunProjScratch = new THREE.Vector3();
  const camForwardScratch = new THREE.Vector3();

  let activePreset: QualityPreset = initialPreset;
  let cloudCompositeBuilder: CloudCompositeBuilder | null = initialCloudComposite;

  const rebuildGraph = () => {
    const cfg = QUALITY_PRESETS[activePreset];

    const scenePass = pass(scene, camera, { samples: 0 });
    scenePass.setMRT(mrt({ output, emissive }));

    const colorNode = scenePass.getTextureNode('output');
    const depthNode = scenePass.getTextureNode('depth');
    const emissiveNode = scenePass.getTextureNode('emissive');

    // Step 1: Depth-occluded 8-SDF volumetric cloud raymarching composite
    const withClouds = cloudCompositeBuilder
      ? cloudCompositeBuilder(colorNode, depthNode)
      : colorNode;

    // Step 2: Physical height-exponential Aerial Perspective + Mie sun halo + volumetric radial sun shafts
    const aerialAndShafts = Fn(() => {
      const baseCol = (withClouds as ReturnType<typeof vec4>).xyz;
      const depth = depthNode.sample(screenUV).r;

      const viewPos = getViewPosition(screenUV, depth, uCamProjInverse);
      const worldPos = uCamWorldMatrix.mul(vec4(viewPos, 1.0)).xyz;
      const rayVec = worldPos.sub(uCamPos);
      const dist = rayVec.length();
      const rayDir = rayVec.div(dist.max(0.001));

      // Skip sky pixels (depth ~ 1.0 in standard depth buffer) for terrain fog, keep sky clean
      const isTerrain = float(1.0).sub(smoothstep(0.9996, 0.99999, depth));

      // Exponential height-weighted aerial perspective (keeps meadows crisp, melts distant km cliffs into alpine mist)
      const heightDensity = float(1.0)
        .sub(smoothstep(0.0, 950.0, worldPos.y.max(0.0)))
        .mul(0.75)
        .add(0.25);
      const opticalDepth = dist.mul(0.000185).mul(heightDensity);
      const fogAmount = float(1.0)
        .sub(opticalDepth.negate().exp())
        .clamp(0.0, 0.84)
        .mul(isTerrain);

      // Forward Mie scattering tint toward the sun
      const sunDot = rayDir.dot(uSunDir).max(0.0);
      const mieGlow = sunDot.pow(7.0).mul(0.55);
      const fogTint = mix(uHazeColor, uSunGlowColor, mieGlow.clamp(0.0, 0.85));

      let result = mix(baseCol, fogTint, fogAmount);

      // Screen-space radial volumetric sun shafts streaming through giant stone arches & cliff openings
      if (cfg.godRaysEnabled) {
        const deltaUV = screenUV.sub(uSunScreenPos).mul(float(1.0 / 12.0)).mul(0.78);
        const sampleUV = screenUV.toVar();
        const shaftAccum = float(0.0).toVar();
        const decay = float(1.0).toVar();

        Loop(12, () => {
          sampleUV.subAssign(deltaUV);
          const clampedUV = sampleUV.clamp(vec2(0.001), vec2(0.999));
          const sDepth = depthNode.sample(clampedUV).r;
          // Sky pixels behind ring openings emit light shafts
          const skyMask = smoothstep(0.9985, 0.99995, sDepth);
          shaftAccum.addAssign(skyMask.mul(decay));
          decay.mulAssign(0.88);
        });

        const radialFade = float(1.0)
          .sub(screenUV.distance(uSunScreenPos).mul(0.95))
          .clamp(0.0, 1.0);
        const shafts = shaftAccum
          .div(12.0)
          .mul(radialFade)
          .mul(uSunScreenVis)
          .mul(0.32);
        result = result.add(uSunGlowColor.mul(shafts));
      }

      return vec4(result, float(1.0));
    });

    let finalNode: THREE.Node = aerialAndShafts();

    // Step 3: Selective HDR Bloom (starship thrusters, citadel lights, aurora curtains, sunlit cloud edges) + subtle Lensflare
    if (cfg.bloomEnabled) {
      const emissiveBloom = bloom(emissiveNode, 0.58, 0.5, 0.12);
      const sceneBloom = bloom(finalNode as never, 0.18, 0.35, 1.18);
      finalNode = (finalNode as ReturnType<typeof vec4>).add(emissiveBloom).add(sceneBloom);

      if (cfg.lensflareEnabled) {
        const flarePass = lensflare(sceneBloom, {
          threshold: uniform(0.9),
          ghostAttenuationFactor: uniform(30),
          ghostSpacing: uniform(0.22),
        });
        finalNode = (finalNode as ReturnType<typeof vec4>).add(mul(flarePass as never, 0.18));
      }
    }

    // Subtle cinematic vignette + boot exposure fade
    const centered = screenUV.sub(vec2(0.5, 0.5));
    const vig = float(1.0).sub(centered.dot(centered).mul(0.28)).clamp(0.72, 1.0);
    renderPipeline.outputNode = vec4(
      (finalNode as ReturnType<typeof vec4>).xyz.mul(vig).mul(uExposureFade),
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

    // Project distant sun to screen coordinates for radial volumetric light shafts
    cam.getWorldDirection(camForwardScratch);
    const facingSun = camForwardScratch.dot(sunDir);
    if (facingSun > 0.05 && sunDir.y > -0.05) {
      sunProjScratch
        .copy(cam.position)
        .addScaledVector(sunDir, 12000)
        .project(cam);
      uSunScreenPos.value.set(sunProjScratch.x * 0.5 + 0.5, sunProjScratch.y * 0.5 + 0.5);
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
      if (preset === activePreset) return;
      activePreset = preset;
      rebuildGraph();
    },
    setCloudComposite: (builder: CloudCompositeBuilder | null) => {
      cloudCompositeBuilder = builder;
      rebuildGraph();
    },
    setExposureFade: (fade: number) => {
      uExposureFade.value = Math.min(Math.max(fade, 0), 1);
    },
    dispose: () => {
      // RenderPipeline resources disposed with renderer
    },
  };
}
