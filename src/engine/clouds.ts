import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  cameraPosition,
  float,
  getViewPosition,
  interleavedGradientNoise,
  mix,
  normalWorld,
  positionWorld,
  screenCoordinate,
  screenUV,
  smoothstep,
  texture3D,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import type { LandmarkId, QualityPreset, Vec3 } from '../types/world';
import { QUALITY_PRESETS } from './renderer';
import type { CloudCompositeBuilder } from './pipeline';

export interface CloudFormationSpec {
  readonly landmarkId: LandmarkId;
  readonly name: string;
  readonly kind:
    | 'ring_collar'
    | 'torus_portal'
    | 'spiral_funnel'
    | 'horizon_cascade'
    | 'mushroom_halo'
    | 'citadel_updraft'
    | 'cloud_sea_wave'
    | 'monolith_avalanche';
  readonly center: Vec3;
  readonly radius: number;
}

export const CLOUD_FORMATIONS: readonly CloudFormationSpec[] = [
  {
    landmarkId: 1,
    name: 'Genesis Ring Rim Clouds',
    kind: 'ring_collar',
    center: [0, 145, 1720],
    radius: 420,
  },
  {
    landmarkId: 2,
    name: 'Cloudgate Toroidal Sky Portal',
    kind: 'torus_portal',
    center: [-1750, 390, -1775],
    radius: 320,
  },
  {
    landmarkId: 3,
    name: 'Skywell Spiral Vortex Tunnel',
    kind: 'spiral_funnel',
    center: [0, 415, 345],
    radius: 340,
  },
  {
    landmarkId: 6,
    name: 'Horizon Ring Cloud Cascade',
    kind: 'horizon_cascade',
    center: [-420, 1480, -4950],
    radius: 1750,
  },
  {
    landmarkId: 7,
    name: 'Crown Spire Mushroom & Halo Ring',
    kind: 'mushroom_halo',
    center: [1850, 625, -1640],
    radius: 460,
  },
  {
    landmarkId: 8,
    name: 'Aurora Citadel Updraft Plume',
    kind: 'citadel_updraft',
    center: [0, 295, -1600],
    radius: 310,
  },
  {
    landmarkId: 9,
    name: 'Cloud Sea Surging Wave',
    kind: 'cloud_sea_wave',
    center: [-2260, 140, -340],
    radius: 410,
  },
  {
    landmarkId: 11,
    name: 'Window Monolith Cloud Avalanche',
    kind: 'monolith_avalanche',
    center: [1695, 225, -205],
    radius: 255,
  },
] as const;

// Precomputed seamless 3D fractal tri-noise texture for hardware-accelerated volumetric clouds
// Source pattern: https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_postprocessing_fog.html
export function createNoise3DTexture(size = 64): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size);
  let idx = 0;

  const tri = (x: number) => Math.abs((((x % 1.0) + 1.0) % 1.0) - 0.5);
  const tri3 = (x: number, y: number, z: number): [number, number, number] => [
    tri(z + tri(y)),
    tri(z + tri(x)),
    tri(y + tri(x)),
  ];

  const triNoise = (x: number, y: number, z: number) => {
    let px = x;
    let py = y;
    let pz = z;
    let bpx = x;
    let bpy = y;
    let bpz = z;
    let zFactor = 1.4;
    let rz = 0;

    for (let i = 0; i < 4; i++) {
      const [dgx, dgy, dgz] = tri3(bpx * 2.0, bpy * 2.0, bpz * 2.0);
      px += dgx;
      py += dgy;
      pz += dgz;

      bpx = bpx * 1.8 + 0.14;
      bpy = bpy * 1.8 + 0.14;
      bpz = bpz * 1.8 + 0.14;

      zFactor *= 1.5;
      px *= 1.2;
      py *= 1.2;
      pz *= 1.2;

      rz += tri(pz + tri(px + tri(py))) / zFactor;
    }
    return rz;
  };

  for (let z = 0; z < size; z++) {
    const w = z / size;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n1 = triNoise(u * 4.0, v * 4.0, w * 4.0);
        const n2 = triNoise(u * 8.0 + 1.7, v * 8.0 + 0.9, w * 8.0 + 2.5) * 0.45;
        const val = Math.min(Math.max((n1 + n2) * 1.25 * 255, 0), 255);
        data[idx++] = Math.floor(val);
      }
    }
  }

  const texture = new THREE.Data3DTexture(data, size, size, size);
  texture.format = THREE.RedFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

function createBillowingCloudGeometry(raw: THREE.BufferGeometry, billowAmp: number): THREE.BufferGeometry {
  const geom = raw.index ? raw.toNonIndexed() : raw.clone();
  geom.computeVertexNormals();
  const pos = geom.attributes.position;
  const norm = geom.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bump =
      (Math.sin(x * 0.032 + y * 0.025) * Math.cos(z * 0.029 - x * 0.017) +
        Math.sin(x * 0.075 - z * 0.068 + y * 0.055) * 0.45) *
      billowAmp;
    pos.setXYZ(
      i,
      x + norm.getX(i) * bump,
      y + norm.getY(i) * bump * 0.8,
      z + norm.getZ(i) * bump
    );
  }
  geom.computeVertexNormals();
  return geom;
}

export interface VolumetricCloudSystem {
  readonly noise3DTexture: THREE.Data3DTexture;
  readonly formationsGroup: THREE.Group;
  readonly createCompositeNode: CloudCompositeBuilder;
  readonly update: (
    camera: THREE.PerspectiveCamera,
    time: number,
    sunDir: THREE.Vector3,
    skyPhase: number
  ) => void;
  readonly setQuality: (preset: QualityPreset) => void;
}

export function createVolumetricCloudSystem(initialPreset: QualityPreset): VolumetricCloudSystem {
  const noise3DTexture = createNoise3DTexture(64);
  const uTime = uniform(0);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.75, 0.5).normalize());
  const uCamPos = uniform(new THREE.Vector3());
  const uCamWorldMatrix = uniform(new THREE.Matrix4());
  const uCamProjInverse = uniform(new THREE.Matrix4());
  const uLitColor = uniform(new THREE.Color(0xffffff));
  const uShadowColor = uniform(new THREE.Color(0x88a9ce));
  const uSilverColor = uniform(new THREE.Color(0xfff5de));

  let activeSteps = QUALITY_PRESETS[initialPreset].cloudSteps;

  // Shared animated 3D-noise volumetric cloud material for all 8 sculpted iconic cloud formations
  // Soft Fresnel edge feathering + Henyey-Greenstein Mie forward-scattering silver lining
  const createFormationCloudMaterial = (densityBoost = 1.0, swirlSpeed = 0.015) => {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const uBoost = float(densityBoost);
    const uSpeed = float(swirlSpeed);

    const cloudSample = Fn(() => {
      const p = positionWorld.mul(0.0028);
      const t = uTime.mul(uSpeed);
      const n1 = texture3D(noise3DTexture, p.add(vec3(t, t.mul(0.35), t.mul(0.6)))).r;
      const n2 = texture3D(
        noise3DTexture,
        p.mul(2.15).add(vec3(t.negate().mul(0.7), t.mul(0.5), n1.mul(0.35)))
      ).r;
      const density = n1.mul(0.65).add(n2.mul(0.35));

      const viewDir = cameraPosition.sub(positionWorld).normalize();
      const ndotv = normalWorld.dot(viewDir).abs();
      // Feather silhouettes smoothly so sculpted cloud volumes read as soft billowing vapor
      const softEdge = smoothstep(0.06, 0.62, ndotv);

      const ndotl = normalWorld.dot(uSunDir).mul(0.5).add(0.5);
      const backScatter = viewDir.negate().dot(uSunDir).max(0.0).pow(5.0);
      const litBase = mix(uShadowColor, uLitColor, smoothstep(0.18, 0.88, ndotl.add(density.mul(0.28))));
      const finalRgb = litBase.add(uSilverColor.mul(backScatter.mul(0.45)));

      const alpha = smoothstep(0.24, 0.72, density).mul(softEdge).mul(uBoost).clamp(0.0, 0.92);
      return vec4(finalRgb, alpha);
    });

    const sampled = cloudSample();
    mat.colorNode = sampled.xyz;
    mat.opacityNode = sampled.w;
    return mat;
  };

  const cloudMatPrimary = createFormationCloudMaterial(0.95, 0.014);
  const cloudMatSoft = createFormationCloudMaterial(0.78, 0.02);

  const formationsGroup = new THREE.Group();
  formationsGroup.name = 'AuroraVolumetricCloudFormations';

  // #1 GENESIS RING VALLEY — Swirling inner-rim cloud collars hugging the lower flanks of the 7 green rings
  for (let i = 0; i < 6; i++) {
    const z = 2040 - i * 125;
    const r = 278 - i * 14;
    const g = createBillowingCloudGeometry(
      new THREE.TorusGeometry(r, 34, 14, 40, Math.PI * 1.1),
      16
    );
    g.rotateZ(Math.PI * 0.95);
    const m = new THREE.Mesh(g, cloudMatSoft);
    m.position.set(0, 185 + i * 7, z);
    m.renderOrder = 4;
    formationsGroup.add(m);
  }

  // #2 CLOUDGATE SANCTUARY — Colossal hollow toroidal swirling cloud portal right behind the temple spire
  const gateOuter = createBillowingCloudGeometry(new THREE.TorusGeometry(275, 118, 18, 48), 34);
  const gateMesh = new THREE.Mesh(gateOuter, cloudMatPrimary);
  gateMesh.position.set(-1750, 390, -1775);
  gateMesh.rotation.y = -0.35;
  gateMesh.renderOrder = 4;
  formationsGroup.add(gateMesh);

  // #3 SKYWELL FALLS — Towering hollow vertical spiral cloud funnel rising from the cliffs to open blue sky
  for (let s = 0; s < 3; s++) {
    const funnelR = 235 + s * 42;
    const funnelY = 305 + s * 105;
    const g = createBillowingCloudGeometry(new THREE.TorusGeometry(funnelR, 92 - s * 10, 16, 44), 26);
    g.rotateX(Math.PI * 0.42);
    const m = new THREE.Mesh(g, cloudMatPrimary);
    m.position.set(0, funnelY, 345 - s * 28);
    m.renderOrder = 4;
    formationsGroup.add(m);
  }

  // #6 HORIZON RING — Colossal diagonal cloud avalanche pouring out of the 14km planetary ring mouth
  const cascadeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-420, 2900, -6800),
    new THREE.Vector3(-320, 1750, -5600),
    new THREE.Vector3(-120, 780, -4300),
    new THREE.Vector3(380, 180, -3400),
  ]);
  const cascadeMesh = new THREE.Mesh(
    createBillowingCloudGeometry(new THREE.TubeGeometry(cascadeCurve, 28, 680, 16, false), 140),
    cloudMatPrimary
  );
  cascadeMesh.frustumCulled = false;
  cascadeMesh.renderOrder = 4;
  formationsGroup.add(cascadeMesh);

  // #7 CROWN SPIRE — Towering convective mushroom column rising from snow summit into a giant horizontal halo ring cloud
  const stemMesh = new THREE.Mesh(
    createBillowingCloudGeometry(new THREE.CylinderGeometry(88, 155, 420, 18, 10), 28),
    cloudMatPrimary
  );
  stemMesh.position.set(1850, 560, -1640);
  stemMesh.renderOrder = 4;
  formationsGroup.add(stemMesh);

  const haloRingMesh = new THREE.Mesh(
    createBillowingCloudGeometry(new THREE.TorusGeometry(390, 96, 16, 48), 32),
    cloudMatSoft
  );
  haloRingMesh.rotation.x = Math.PI / 2;
  haloRingMesh.scale.set(1, 1, 0.55);
  haloRingMesh.position.set(1850, 795, -1640);
  haloRingMesh.renderOrder = 4;
  formationsGroup.add(haloRingMesh);

  // #8 AURORA CITADEL — Churning central updraft cloud pillar underneath the 600m saucer + rim cloud bank
  const updraftMesh = new THREE.Mesh(
    createBillowingCloudGeometry(new THREE.CylinderGeometry(165, 225, 225, 20, 8), 32),
    cloudMatSoft
  );
  updraftMesh.position.set(0, 255, -1600);
  updraftMesh.renderOrder = 4;
  formationsGroup.add(updraftMesh);

  // #9 CLOUD SEA BAY — Sweeping curved wave of dense white clouds rolling onto the turquoise bay
  const cloudWave = createBillowingCloudGeometry(
    new THREE.CylinderGeometry(360, 420, 210, 28, 8, false, 0, Math.PI * 0.85),
    38
  );
  cloudWave.rotateZ(Math.PI * 0.34);
  const cloudWaveMesh = new THREE.Mesh(cloudWave, cloudMatPrimary);
  cloudWaveMesh.position.set(-2280, 125, -350);
  cloudWaveMesh.renderOrder = 4;
  formationsGroup.add(cloudWaveMesh);

  // #11 WINDOW MONOLITH — Roaring cascading plume/avalanche of billowing white clouds down its left flank
  const avalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1715, 395, -240),
    new THREE.Vector3(1675, 260, -210),
    new THREE.Vector3(1625, 135, -165),
    new THREE.Vector3(1585, 82, -110),
  ]);
  const avalMesh = new THREE.Mesh(
    createBillowingCloudGeometry(new THREE.TubeGeometry(avalCurve, 22, 74, 14, false), 22),
    cloudMatPrimary
  );
  avalMesh.renderOrder = 4;
  formationsGroup.add(avalMesh);

  // Depth-tested high-altitude volumetric cloud slab raymarcher in RenderPipeline
  // Adds continuous atmospheric cloud sea & sun-backlit volumetric depth without hurting 60 FPS
  const createCompositeNode: CloudCompositeBuilder = (sceneColorNode, sceneDepthNode) => {
    const steps = activeSteps;
    const cloudPass = Fn(() => {
      const baseCol = sceneColorNode.sample(screenUV);
      const depth = sceneDepthNode.sample(screenUV).r;

      const viewPos = getViewPosition(screenUV, depth, uCamProjInverse);
      const targetWorldPos = uCamWorldMatrix.mul(vec4(viewPos, 1.0)).xyz;
      const rayVec = targetWorldPos.sub(uCamPos);
      const surfaceDist = rayVec.length();
      const rayDir = rayVec.div(surfaceDist.max(0.001));

      // High-altitude cumulus cloud deck [1150m, 1680m]
      const bottomY = float(1150.0);
      const topY = float(1680.0);
      const dirY = rayDir.y.greaterThanEqual(0.0).select(rayDir.y.max(0.0001), rayDir.y.min(-0.0001));

      const t0 = bottomY.sub(uCamPos.y).div(dirY);
      const t1 = topY.sub(uCamPos.y).div(dirY);
      const tNear = t0.min(t1).max(0.0);
      const tFar = t0.max(t1).min(surfaceDist).min(tNear.add(4800.0));
      const marchDist = tFar.sub(tNear).max(0.0);

      const stepSize = marchDist.div(float(steps));
      const stepVec = rayDir.mul(stepSize);
      const jitter = interleavedGradientNoise(screenCoordinate.xy);
      const pRay = uCamPos.add(rayDir.mul(tNear)).add(stepVec.mul(jitter)).toVar();

      const densityAccum = float(0.0).toVar();
      const tWind = uTime.mul(0.008);

      Loop(steps, () => {
        const sp = pRay.mul(0.00042);
        const n1 = texture3D(noise3DTexture, sp.add(vec3(tWind, float(0.0), tWind.mul(0.6)))).r;
        const n2 = texture3D(
          noise3DTexture,
          sp.mul(2.3).add(vec3(tWind.negate().mul(0.5), float(0.2), n1.mul(0.4)))
        ).r;
        const relH = pRay.y.sub(bottomY).div(topY.sub(bottomY)).clamp(0.0, 1.0);
        const heightEnv = smoothstep(0.0, 0.25, relH).mul(float(1.0).sub(smoothstep(0.55, 1.0, relH)));
        const d = n1.mul(0.65).add(n2.mul(0.35)).sub(0.56).max(0.0).mul(heightEnv);
        densityAccum.addAssign(d.mul(stepSize).mul(0.0014));
        pRay.addAssign(stepVec);
      });

      const distFade = float(1.0).sub(smoothstep(2200.0, 13000.0, tNear));
      const cloudAlpha = float(1.0).sub(densityAccum.negate().exp()).mul(distFade).clamp(0.0, 0.85);

      // Henyey-Greenstein Mie forward scattering silver-lining toward sun
      const cosTheta = rayDir.dot(uSunDir).clamp(-1.0, 1.0);
      const silver = cosTheta.max(0.0).pow(8.0).mul(0.55);
      const cloudRgb = mix(uShadowColor, uLitColor, float(0.72)).add(uSilverColor.mul(silver));

      return vec4(mix(baseCol.xyz, cloudRgb, cloudAlpha), float(1.0));
    });

    return cloudPass();
  };

  const dayLit = new THREE.Color(0xffffff);
  const duskLit = new THREE.Color(0xffc99e);
  const nightLit = new THREE.Color(0x417a8a);

  const dayShadow = new THREE.Color(0x88a9ce);
  const duskShadow = new THREE.Color(0x6b5670);
  const nightShadow = new THREE.Color(0x112438);

  const daySilver = new THREE.Color(0xfff6e0);
  const duskSilver = new THREE.Color(0xffaa55);
  const nightSilver = new THREE.Color(0x38f2c0);

  const update = (
    camera: THREE.PerspectiveCamera,
    time: number,
    sunDir: THREE.Vector3,
    skyPhase: number
  ) => {
    uTime.value = time;
    uSunDir.value.copy(sunDir);
    uCamPos.value.copy(camera.position);
    uCamWorldMatrix.value.copy(camera.matrixWorld);
    uCamProjInverse.value.copy(camera.projectionMatrixInverse);

    const dusk = Math.sin(Math.min(skyPhase * 1.45, 1) * Math.PI);
    const night = Math.min(Math.max((skyPhase - 0.55) / 0.45, 0), 1);

    uLitColor.value.copy(dayLit).lerp(duskLit, dusk * 0.7).lerp(nightLit, night * 0.92);
    uShadowColor.value.copy(dayShadow).lerp(duskShadow, dusk * 0.7).lerp(nightShadow, night * 0.94);
    uSilverColor.value.copy(daySilver).lerp(duskSilver, dusk * 0.75).lerp(nightSilver, night * 0.92);

    // Subtle living swirl rotation on portal & halo clouds
    gateMesh.rotation.z = time * 0.025;
    haloRingMesh.rotation.z = -time * 0.018;
    updraftMesh.rotation.y = time * 0.03;
  };

  const setQuality = (preset: QualityPreset) => {
    activeSteps = QUALITY_PRESETS[preset].cloudSteps;
  };

  return {
    noise3DTexture,
    formationsGroup,
    createCompositeNode,
    update,
    setQuality,
  };
}
