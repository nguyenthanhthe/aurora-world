import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  Fn,
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  color,
  cos,
  exp,
  float,
  fract,
  mix,
  normalWorld,
  positionGeometry,
  positionWorld,
  reflect,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { sampleCloudShadow } from '../engine/clouds';
import {
  LAKE_BASINS,
  RIVER_SPINES,
  WATERFALL_DROPS,
  type LakeBasinSpec,
  type WaterfallSpec,
  sampleRiverSpine,
} from '../world/hydrology';
import { getTerrainHeight } from '../world/terrain';

export interface HydrologyWaterSystem {
  readonly group: THREE.Group;
  readonly update: (time: number, sunDir: THREE.Vector3, skyPhase: number) => void;
  readonly dispose: () => void;
}

function sampleTerrainSlope(wx: number, wz: number): number {
  const hxp = getTerrainHeight(wx + 4, wz);
  const hxm = getTerrainHeight(wx - 4, wz);
  const hzp = getTerrainHeight(wx, wz + 4);
  const hzm = getTerrainHeight(wx, wz - 4);
  return Math.hypot((hxp - hxm) / 8, (hzp - hzm) / 8);
}

function buildLakeDiscGeometry(lake: LakeBasinSpec): THREE.BufferGeometry {
  const rMax = lake.radius * 1.18;
  const radialSegs = lake.id === 'cloud_sea_bay' ? 36 : 28;
  const thetaSegs = lake.id === 'cloud_sea_bay' ? 96 : 72;

  const matchingFalls = WATERFALL_DROPS.filter(
    (wf) => Math.abs(wf.bottom[1] - lake.waterLevel) < 4.5
  );

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = [];
  const indices: number[] = [];

  const pushVertex = (lx: number, lz: number) => {
    const wx = lake.center[0] + lx;
    const wz = lake.center[2] + lz;
    const depth = lake.waterLevel - getTerrainHeight(wx, wz);
    const slopeMag = sampleTerrainSlope(wx, wz);
    let plungeFactor = 0;
    for (const wf of matchingFalls) {
      const dx = wx - wf.bottom[0];
      const dz = wz - wf.bottom[2];
      const rad = wf.width * 1.65;
      const p = Math.exp(-(dx * dx + dz * dz) / (rad * rad));
      if (p > plungeFactor) plungeFactor = p;
    }
    positions.push(lx, 0, lz);
    normals.push(0, 1, 0);
    uvs.push(0.5 + lx / (2 * rMax), 0.5 + lz / (2 * rMax));
    meta.push(depth, slopeMag, plungeFactor, 0);
  };

  // Center vertex (index 0)
  pushVertex(0, 0);

  // Concentric rings with outer-biased spacing to resolve shoreline contour cleanly
  for (let ir = 1; ir <= radialSegs; ir++) {
    const r = rMax * Math.pow(ir / radialSegs, 0.65);
    for (let it = 0; it <= thetaSegs; it++) {
      const theta = (it / thetaSegs) * Math.PI * 2;
      pushVertex(Math.cos(theta) * r, Math.sin(theta) * r);
    }
  }

  const ringStride = thetaSegs + 1;
  // Inner fan
  for (let it = 0; it < thetaSegs; it++) {
    indices.push(0, 1 + it + 1, 1 + it);
  }
  // Outer rings
  for (let ir = 1; ir < radialSegs; ir++) {
    const r0 = 1 + (ir - 1) * ringStride;
    const r1 = 1 + ir * ringStride;
    for (let it = 0; it < thetaSegs; it++) {
      const a = r0 + it;
      const b = r0 + it + 1;
      const c = r1 + it;
      const d = r1 + it + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aWaterMeta', new THREE.Float32BufferAttribute(meta, 4));
  geom.setIndex(indices);
  return geom;
}

function buildRiverRibbonGeometry(splineIndex: number): THREE.BufferGeometry {
  const spline = RIVER_SPINES[splineIndex];
  const segments = spline.id === 'main_spine' ? 140 : 80;
  const acrossSegs = 6;
  const acrossCount = acrossSegs + 1;

  const samples = Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments;
    return { t, ...sampleRiverSpine(spline, t) };
  });

  const cumDist = new Float32Array(segments + 1);
  for (let i = 1; i <= segments; i++) {
    const a = samples[i - 1].pos;
    const b = samples[i].pos;
    cumDist[i] = cumDist[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const meta: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const { t, pos, width, tangent } = samples[i];
    const prevTan = samples[Math.max(0, i - 1)].tangent;
    const nextTan = samples[Math.min(segments, i + 1)].tangent;

    // Horizontal right perpendicular to river tangent
    const rx = -tangent[2];
    const rz = tangent[0];
    const rLen = Math.hypot(rx, rz) || 1;
    const nx = (rx / rLen) * width * 0.56;
    const nz = (rz / rLen) * width * 0.56;

    // Downhill gradient & bend curvature drive whitewater rapids intensity
    const slope = Math.max(0, -tangent[1]);
    const pLen = Math.hypot(prevTan[0], prevTan[2]) || 1;
    const nLen = Math.hypot(nextTan[0], nextTan[2]) || 1;
    const dotXZ = (prevTan[0] * nextTan[0] + prevTan[2] * nextTan[2]) / (pLen * nLen);
    const turnRate = Math.min(Math.max((1 - dotXZ) * 18, 0), 1);

    let headBoost = 0;
    if (spline.id === 'main_spine' && t < 0.09) {
      headBoost = (1 - t / 0.09) * 0.65;
    } else if (spline.id === 'east_tributary' && t < 0.1) {
      headBoost = (1 - t / 0.1) * 0.5;
    }

    const rapidsIntensity = Math.min(
      Math.max((slope - 0.011) / 0.018 + turnRate * 0.45 + headBoost, 0),
      1
    );

    // Smoothly feather river height & alpha into lake basins to eliminate overlap shelves
    let lakeFade = 1;
    for (const lake of LAKE_BASINS) {
      if (Math.abs(pos[1] - lake.waterLevel) < 1.35) {
        const d = Math.hypot(pos[0] - lake.center[0], pos[2] - lake.center[2]);
        const rInner = lake.radius * 0.72;
        const rOuter = lake.radius * 0.94;
        if (d < rOuter) {
          const f = Math.min(Math.max((d - rInner) / Math.max(rOuter - rInner, 1), 0), 1);
          lakeFade = Math.min(lakeFade, f * f * (3 - 2 * f));
        }
      }
    }

    const yLift = 0.08 * lakeFade;
    const vCoord = cumDist[i] * 0.032;

    for (let k = 0; k <= acrossSegs; k++) {
      const u = k / acrossSegs;
      const across = (u - 0.5) * 2;
      const wx = pos[0] + nx * across;
      const wz = pos[2] + nz * across;
      const wy = pos[1] + yLift;
      const depth = Math.max(pos[1] - getTerrainHeight(wx, wz), 0.15);

      positions.push(wx, wy, wz);
      uvs.push(u, vCoord);
      meta.push(depth, slope, lakeFade, rapidsIntensity);
    }

    if (i < segments) {
      const rowA = i * acrossCount;
      const rowB = (i + 1) * acrossCount;
      for (let k = 0; k < acrossSegs; k++) {
        indices.push(rowA + k, rowA + k + 1, rowB + k);
        indices.push(rowA + k + 1, rowB + k + 1, rowB + k);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aWaterMeta', new THREE.Float32BufferAttribute(meta, 4));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildWaterfallGeometry(wf: WaterfallSpec): THREE.BufferGeometry {
  const { top, bottom, width } = wf;
  const dx = bottom[0] - top[0];
  const dy = bottom[1] - top[1];
  const dz = bottom[2] - top[2];
  const horizLen = Math.hypot(dx, dz) || 1;
  const fwdX = dx / horizLen;
  const fwdZ = dz / horizLen;
  const sideX = -fwdZ;
  const sideZ = fwdX;
  const dropH = Math.abs(dy);

  const layers: Array<{ layerId: number; widthScale: number; spreadBoost: number; offsetOut: number }> = [
    { layerId: 0, widthScale: 0.96, spreadBoost: 0.36, offsetOut: 0.0 },
    { layerId: 1, widthScale: 1.34, spreadBoost: 0.68, offsetOut: 2.2 },
  ];

  const layerGeoms: THREE.BufferGeometry[] = [];
  for (const lyr of layers) {
    const segV = 22;
    const segU = 8;
    const geom = new THREE.PlaneGeometry(width * lyr.widthScale, 1, segU, segV);
    const pos = geom.attributes.position;
    const cascadeMeta = new Float32Array(pos.count * 2);

    for (let i = 0; i < pos.count; i++) {
      const uLocal = pos.getX(i);
      const uNorm = uLocal / Math.max(width * lyr.widthScale, 1) + 0.5;
      const vNorm = 0.5 - pos.getY(i); // 0 at top crest -> 1 at plunge pool

      const crossArch = Math.sin(uNorm * Math.PI) * width * 0.14;
      const arcBulge = Math.sin(vNorm * Math.PI) * Math.min(10.5, dropH * 0.085);
      const layerOut = lyr.offsetOut * (0.4 + vNorm * 1.45) + crossArch;
      const spread = 1.0 + vNorm * lyr.spreadBoost;

      const wx = top[0] + dx * vNorm + fwdX * (arcBulge + layerOut) + sideX * uLocal * spread;
      const wy = top[1] + dy * (vNorm * vNorm * 0.36 + vNorm * 0.64);
      const wz = top[2] + dz * vNorm + fwdZ * (arcBulge + layerOut) + sideZ * uLocal * spread;
      pos.setXYZ(i, wx, wy, wz);

      cascadeMeta[i * 2] = lyr.layerId;
      cascadeMeta[i * 2 + 1] = vNorm;
    }

    geom.setAttribute('aCascadeMeta', new THREE.BufferAttribute(cascadeMeta, 2));
    geom.computeVertexNormals();
    layerGeoms.push(geom);
  }

  const merged = mergeGeometries(layerGeoms, false);
  layerGeoms.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error(`Failed to merge waterfall layers for ${wf.id}`);
  }
  return merged;
}

export function createHydrologyWaterSystem(waterNormals: THREE.Texture): HydrologyWaterSystem {
  const group = new THREE.Group();
  group.name = 'AuroraHydrologyWater';

  const uTime = uniform(0);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.75, 0.5).normalize());
  const uDeepWaterColor = uniform(new THREE.Color(0x03111c));
  const uShallowWaterColor = uniform(new THREE.Color(0x165e68));
  const uHorizonColor = uniform(new THREE.Color(0x8ec2f0));
  const uZenithColor = uniform(new THREE.Color(0x1e5ca8));
  const uValleyReflectColor = uniform(new THREE.Color(0x152824));
  const uSunGlowColor = uniform(new THREE.Color(0xffe0b2));
  const uSunSpecularColor = uniform(new THREE.Color(0xfff6e0));
  const uFoamLitColor = uniform(new THREE.Color(0xf6fbff));
  const uFoamShadowColor = uniform(new THREE.Color(0xb8d4ea));
  const uDaySunStrength = uniform(1.0);
  const uAuroraVis = uniform(0.0);
  const uMistLitColor = uniform(new THREE.Color(0xf6fbff));
  const uMistShadowColor = uniform(new THREE.Color(0xaec8df));

  const createGlacialWaterMaterial = (isRiver: boolean) => {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.06,
      metalness: 0.0,
      transparent: true,
      envMapIntensity: 0.05,
    });

    const waterMeta = attribute('aWaterMeta', 'vec4'); // x=depth, y=slope, z=plunge/lakeFade, w=rapids
    const uvc = uv();

    const rippleUv1 = isRiver
      ? vec2(uvc.x.mul(2.2), uvc.y.sub(uTime.mul(0.34)))
      : positionWorld.xz.mul(0.022).add(vec2(uTime.mul(0.018), uTime.mul(0.012)));

    const rippleUv2 = isRiver
      ? vec2(uvc.x.mul(4.1).add(0.37), uvc.y.mul(1.65).sub(uTime.mul(0.52)))
      : positionWorld.xz.mul(0.052).add(vec2(uTime.mul(-0.014), uTime.mul(0.021)));

    const buildSurfaceNodes = () => {
      const n1 = texture(waterNormals, rippleUv1).xyz.mul(2.0).sub(1.0);
      const n2 = texture(waterNormals, rippleUv2).xyz.mul(2.0).sub(1.0);

      const toCam = cameraPosition.sub(positionWorld);
      const camDist = toCam.length().max(0.001);
      const viewDir = toCam.div(camDist);

      const rippleAmp = mix(float(0.28), float(0.06), smoothstep(80.0, 900.0, camDist)).mul(
        float(1.0).add(waterMeta.w.mul(0.75))
      );
      const ripple = n1.add(n2).mul(rippleAmp);
      const perturbedNormal = normalWorld.add(vec3(ripple.x, float(0.0), ripple.y)).normalize();

      const foamTex = n1.x.add(n2.y).mul(0.5).add(0.5).clamp(0.0, 1.0);

      let foamMask;
      if (isRiver) {
        const streakTex = texture(
          waterNormals,
          vec2(uvc.x.mul(3.8), uvc.y.mul(0.42).sub(uTime.mul(0.58)))
        ).x;
        const streakWave = sin(uvc.x.mul(14.0).add(foamTex.mul(4.2))).mul(0.5).add(0.5);
        const rapidsFoam = waterMeta.w.mul(
          smoothstep(0.24, 0.70, streakWave.mul(0.45).add(streakTex.mul(0.55)).add(foamTex.mul(0.18)))
        );
        const bankDist = uvc.x.mul(2.0).sub(1.0).abs();
        const bankFoam = smoothstep(0.68, 0.98, bankDist)
          .mul(smoothstep(0.34, 0.72, foamTex))
          .mul(0.62);
        foamMask = rapidsFoam.max(bankFoam).clamp(0.0, 0.95);
      } else {
        const shoreBandWidth = mix(float(2.4), float(0.9), smoothstep(0.15, 0.85, waterMeta.y));
        const lap = sin(waterMeta.x.mul(3.0).sub(uTime.mul(1.85)).add(foamTex.mul(3.2)))
          .mul(0.5)
          .add(0.5);
        const shoreMask = smoothstep(-0.22, 0.02, waterMeta.x).mul(
          smoothstep(shoreBandWidth, 0.08, waterMeta.x.max(0.0))
        );
        const shoreFoam = shoreMask.mul(smoothstep(0.34, 0.72, foamTex.mul(0.65).add(lap.mul(0.35))));
        const contactEdge = smoothstep(0.44, 0.0, waterMeta.x.abs()).mul(0.52);
        const plungeFoam = waterMeta.z.mul(
          smoothstep(0.28, 0.75, foamTex.add(sin(waterMeta.z.mul(14.0).sub(uTime.mul(3.8))).mul(0.35)))
        );
        foamMask = shoreFoam.max(contactEdge).max(plungeFoam).clamp(0.0, 0.95);
      }

      const absorb = float(1.0).sub(exp(waterMeta.x.max(0.0).mul(-0.32)));
      const bodyColor = mix(uShallowWaterColor, uDeepWaterColor, absorb);
      const cloudSun = sampleCloudShadow(positionWorld.xz);
      const foamRgb = mix(uFoamShadowColor, uFoamLitColor, foamTex.mul(0.6).add(0.4)).mul(
        mix(float(0.68), float(1.0), cloudSun)
      );
      const baseColor = mix(bodyColor, foamRgb, foamMask);

      // Schlick Fresnel analytical sky + valley silhouette + sun glint + aurora mirror reflection
      const ndotv = perturbedNormal.dot(viewDir).clamp(0.0, 1.0);
      const fresnel = float(0.02).add(float(0.98).mul(float(1.0).sub(ndotv).pow(5.0)));
      const reflDir = reflect(viewDir.negate(), perturbedNormal);
      const ry = reflDir.y.abs();

      const skyRefl = mix(uHorizonColor, uZenithColor, ry.clamp(0.0, 1.0).pow(0.55));
      const groundedRefl = mix(uValleyReflectColor, skyRefl, smoothstep(0.02, 0.22, ry));

      const sunAlign = reflDir.dot(uSunDir).max(0.0);
      const sunGlint = uSunGlowColor
        .mul(sunAlign.pow(12.0).mul(0.36))
        .add(uSunSpecularColor.mul(sunAlign.pow(220.0).mul(2.1).add(sunAlign.pow(720.0).mul(3.2))))
        .mul(uDaySunStrength)
        .mul(cloudSun);

      const skyXZ = reflDir.xz.div(ry.max(0.18));
      const auWave = sin(skyXZ.x.mul(2.4).add(uTime.mul(0.35)))
        .mul(cos(skyXZ.y.mul(1.8).sub(uTime.mul(0.24))))
        .mul(0.5)
        .add(0.5);
      const auCol = mix(
        color(0x28f5b8),
        color(0x9b4dff),
        sin(skyXZ.x.mul(1.1).add(uTime.mul(0.2))).mul(0.5).add(0.5)
      );
      const auroraRefl = auCol.mul(auWave.mul(uAuroraVis).mul(smoothstep(0.03, 0.32, ry)).mul(0.75));

      const reflEmissive = groundedRefl
        .add(sunGlint)
        .add(auroraRefl)
        .mul(fresnel)
        .mul(float(1.0).sub(foamMask.mul(0.92)));

      const rough = mix(float(0.055), float(0.84), foamMask);

      let alpha;
      if (isRiver) {
        const edgeFade = float(1.0).sub(smoothstep(0.8, 1.0, uvc.x.mul(2.0).sub(1.0).abs()));
        alpha = mix(float(0.82), float(0.97), absorb)
          .max(foamMask.mul(0.96))
          .mul(waterMeta.z)
          .mul(edgeFade)
          .clamp(0.0, 0.99);
      } else {
        const shoreFeather = smoothstep(-0.35, 0.55, waterMeta.x);
        alpha = mix(float(0.78), float(0.98), absorb)
          .max(foamMask.mul(0.96))
          .mul(shoreFeather)
          .clamp(0.0, 0.99);
      }

      return { baseColor, reflEmissive, rough, alpha };
    };

    const nodes = buildSurfaceNodes();
    mat.colorNode = nodes.baseColor;
    mat.emissiveNode = nodes.reflEmissive;
    mat.roughnessNode = nodes.rough;
    mat.opacityNode = nodes.alpha;
    return mat;
  };

  const lakeMat = createGlacialWaterMaterial(false);
  const riverMat = createGlacialWaterMaterial(true);

  // 5 Lakes / Bay
  for (const lake of LAKE_BASINS) {
    const geom = buildLakeDiscGeometry(lake);
    const mesh = new THREE.Mesh(geom, lakeMat);
    mesh.position.set(lake.center[0], lake.waterLevel, lake.center[2]);
    mesh.receiveShadow = true;
    mesh.name = `Lake_${lake.id}`;
    group.add(mesh);
  }

  // 3 Flowing downhill river ribbons (#8 -> #10 -> #3 -> #9, #5 -> #3, #7 -> #10)
  for (let i = 0; i < RIVER_SPINES.length; i++) {
    const geom = buildRiverRibbonGeometry(i);
    const mesh = new THREE.Mesh(geom, riverMat);
    mesh.receiveShadow = true;
    mesh.name = `River_${RIVER_SPINES[i].id}`;
    group.add(mesh);
  }

  // 8 Multi-layered cascading waterfall sheets
  const waterfallMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const cascadeMeta = attribute('aCascadeMeta', 'vec2'); // x=layer (0 core, 1 spray veil), y=vNorm

  const wfColorFn = Fn(() => {
    const uvc = uv();
    const isOuter = cascadeMeta.x;
    const speed1 = mix(float(1.42), float(1.92), isOuter);
    const speed2 = mix(float(2.25), float(2.85), isOuter);
    const scroll1 = texture(waterNormals, vec2(uvc.x.mul(2.6), uvc.y.mul(5.2).add(uTime.mul(speed1)))).x;
    const scroll2 = texture(waterNormals, vec2(uvc.x.mul(5.4), uvc.y.mul(9.5).add(uTime.mul(speed2)))).y;
    const foam = scroll1.mul(0.55).add(scroll2.mul(0.45));
    const streak = sin(uvc.x.mul(26.0).add(foam.mul(4.5))).mul(0.22).add(0.78);
    const col = mix(uMistShadowColor, uMistLitColor, smoothstep(0.22, 0.78, foam.mul(streak)));
    return vec3(col).mul(mix(float(1.06), float(0.98), isOuter));
  });

  const wfAlphaFn = Fn(() => {
    const uvc = uv();
    const isOuter = cascadeMeta.x;
    const vNorm = cascadeMeta.y;
    const speed1 = mix(float(1.42), float(1.92), isOuter);
    const scroll1 = texture(waterNormals, vec2(uvc.x.mul(2.6), uvc.y.mul(5.2).add(uTime.mul(speed1)))).x;
    const sideFade = smoothstep(0.0, 0.16, uvc.x).mul(float(1.0).sub(smoothstep(0.84, 1.0, uvc.x)));
    const topFade = smoothstep(0.0, 0.08, vNorm);
    const bottomFade = mix(
      float(1.0).sub(smoothstep(0.92, 1.0, vNorm)),
      float(1.0).sub(smoothstep(0.72, 1.0, vNorm)),
      isOuter
    );
    const layerOpacity = mix(float(0.92), float(0.56), isOuter);
    return scroll1
      .mul(0.45)
      .add(0.45)
      .mul(sideFade)
      .mul(topFade)
      .mul(bottomFade)
      .mul(layerOpacity)
      .clamp(0.0, 0.9);
  });

  waterfallMat.colorNode = wfColorFn();
  waterfallMat.opacityNode = wfAlphaFn();

  for (const wf of WATERFALL_DROPS) {
    const geom = buildWaterfallGeometry(wf);
    const mesh = new THREE.Mesh(geom, waterfallMat);
    mesh.renderOrder = 5;
    mesh.name = `Waterfall_${wf.id}`;
    group.add(mesh);
  }

  // 1 InstancedMesh for animated billboard waterfall mist plumes (~184 puffs, replacing 8 SphereGeometry halos)
  interface MistPuffSpec {
    x: number;
    y: number;
    z: number;
    size: number;
    phase: number;
    speed: number;
    rise: number;
    driftAngle: number;
  }

  const mistPuffs: MistPuffSpec[] = [];
  let rngState = 48271;
  const nextRand = () => {
    rngState = (rngState * 48271) % 2147483647;
    return rngState / 2147483647;
  };

  for (const wf of WATERFALL_DROPS) {
    const countForDrop = Math.min(28, Math.max(18, Math.round(wf.width * 0.85)));
    const dx = wf.bottom[0] - wf.top[0];
    const dy = wf.bottom[1] - wf.top[1];
    const dz = wf.bottom[2] - wf.top[2];
    const horizLen = Math.hypot(dx, dz) || 1;
    const fwdX = dx / horizLen;
    const fwdZ = dz / horizLen;
    const sideX = -fwdZ;
    const sideZ = fwdX;

    for (let i = 0; i < countForDrop; i++) {
      const isMidSpray = i >= Math.floor(countForDrop * 0.75);
      if (isMidSpray) {
        const vNorm = 0.45 + nextRand() * 0.47;
        const along = (nextRand() - 0.5) * wf.width * 1.1;
        mistPuffs.push({
          x: wf.top[0] + dx * vNorm + fwdX * 3.5 + sideX * along,
          y: wf.top[1] + dy * (vNorm * vNorm * 0.36 + vNorm * 0.64),
          z: wf.top[2] + dz * vNorm + fwdZ * 3.5 + sideZ * along,
          size: wf.width * (0.48 + nextRand() * 0.44),
          phase: nextRand(),
          speed: 0.22 + nextRand() * 0.16,
          rise: 8 + nextRand() * 12,
          driftAngle: nextRand() * Math.PI * 2,
        });
      } else {
        const ang = nextRand() * Math.PI * 2;
        const r = nextRand() * wf.width * 1.05;
        mistPuffs.push({
          x: wf.bottom[0] + Math.cos(ang) * r,
          y: wf.bottom[1] + nextRand() * wf.width * 0.28,
          z: wf.bottom[2] + Math.sin(ang) * r,
          size: wf.width * (0.68 + nextRand() * 0.72),
          phase: nextRand(),
          speed: 0.16 + nextRand() * 0.14,
          rise: wf.width * (0.65 + nextRand() * 0.65),
          driftAngle: ang,
        });
      }
    }
  }

  const mistOriginArr = new Float32Array(mistPuffs.length * 4);
  const mistAnimArr = new Float32Array(mistPuffs.length * 4);
  for (let i = 0; i < mistPuffs.length; i++) {
    const p = mistPuffs[i];
    const o = i * 4;
    mistOriginArr[o] = p.x;
    mistOriginArr[o + 1] = p.y;
    mistOriginArr[o + 2] = p.z;
    mistOriginArr[o + 3] = p.size;

    mistAnimArr[o] = p.phase;
    mistAnimArr[o + 1] = p.speed;
    mistAnimArr[o + 2] = p.rise;
    mistAnimArr[o + 3] = p.driftAngle;
  }

  const mistQuad = new THREE.PlaneGeometry(1, 1);
  mistQuad.setAttribute('aMistOrigin', new THREE.InstancedBufferAttribute(mistOriginArr, 4));
  mistQuad.setAttribute('aMistAnim', new THREE.InstancedBufferAttribute(mistAnimArr, 4));

  const mistMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
  });

  const mistOriginAttr = attribute('aMistOrigin', 'vec4');
  const mistAnimAttr = attribute('aMistAnim', 'vec4');
  const mistLife = fract(uTime.mul(mistAnimAttr.y).add(mistAnimAttr.x));

  const mistCenter = mistOriginAttr.xyz.add(
    vec3(
      cos(mistAnimAttr.w).mul(mistLife).mul(mistAnimAttr.z.mul(0.55)),
      mistLife.mul(mistAnimAttr.z),
      sin(mistAnimAttr.w).mul(mistLife).mul(mistAnimAttr.z.mul(0.55))
    )
  );
  const puffSize = mistOriginAttr.w.mul(float(0.65).add(mistLife.mul(0.95)));
  const rollAng = mistAnimAttr.x.mul(6.28318).add(uTime.mul(0.18));
  const cr = cos(rollAng);
  const sr = sin(rollAng);
  const rx = positionGeometry.x.mul(cr).sub(positionGeometry.y.mul(sr));
  const ry = positionGeometry.x.mul(sr).add(positionGeometry.y.mul(cr));
  const camRight = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz.normalize();
  const camUp = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
  const mistWorldVert = mistCenter
    .add(camRight.mul(rx).mul(puffSize))
    .add(camUp.mul(ry).mul(puffSize));

  mistMat.positionNode = mistWorldVert;

  const mistUv = uv();
  const mistNoise1 = texture(
    waterNormals,
    mistUv.mul(1.3).add(vec2(mistAnimAttr.x.mul(3.1), uTime.mul(-0.08)))
  ).x;
  const mistNoise2 = texture(
    waterNormals,
    mistUv.mul(2.1).sub(vec2(uTime.mul(0.06), mistAnimAttr.x.mul(2.7)))
  ).y;
  const mistWisp = mistNoise1.mul(0.55).add(mistNoise2.mul(0.45));
  const mistDist = mistUv.sub(0.5).length().mul(2.0);
  const mistRadial = float(1.0).sub(smoothstep(0.12, 0.96, mistDist)).pow(1.65);
  const mistLifeFade = sin(mistLife.mul(Math.PI)).max(0.0).pow(1.3);

  mistMat.colorNode = mix(uMistShadowColor, uMistLitColor, mistUv.y.mul(0.65).add(mistWisp.mul(0.35)));
  mistMat.opacityNode = mistRadial
    .mul(mistWisp.mul(0.6).add(0.4))
    .mul(mistLifeFade)
    .mul(0.44)
    .clamp(0.0, 0.55);

  const mistMesh = new THREE.InstancedMesh(mistQuad, mistMat, mistPuffs.length);
  mistMesh.name = 'WaterfallMistPlumes';
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 6;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < mistPuffs.length; i++) {
    dummy.position.set(mistPuffs[i].x, mistPuffs[i].y, mistPuffs[i].z);
    dummy.updateMatrix();
    mistMesh.setMatrixAt(i, dummy.matrix);
  }
  mistMesh.instanceMatrix.needsUpdate = true;
  group.add(mistMesh);

  // 1 InstancedMesh for 8 animated plunge-pool whitewater shock-foam rings
  const plungeQuad = new THREE.PlaneGeometry(1, 1);
  plungeQuad.rotateX(-Math.PI / 2);
  const plungeMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
  });

  const plungeUv = uv();
  const plungeR = plungeUv.sub(0.5).length().mul(2.0);
  const ringNoise = texture(
    waterNormals,
    plungeUv.mul(3.2).add(vec2(uTime.mul(0.15), uTime.mul(-0.18)))
  ).x;
  const ringWaves = sin(plungeR.mul(16.0).sub(uTime.mul(4.2)).add(ringNoise.mul(2.6)))
    .mul(0.5)
    .add(0.5);
  const ringEnvelope = smoothstep(0.05, 0.25, plungeR)
    .mul(float(1.0).sub(smoothstep(0.45, 0.98, plungeR)))
    .mul(ringWaves.mul(0.7).add(0.3));

  plungeMat.colorNode = mix(uFoamShadowColor, uFoamLitColor, ringWaves);
  plungeMat.opacityNode = ringEnvelope.mul(0.72).clamp(0.0, 0.8);

  const plungeMesh = new THREE.InstancedMesh(plungeQuad, plungeMat, WATERFALL_DROPS.length);
  plungeMesh.name = 'WaterfallPlungeFoam';
  plungeMesh.frustumCulled = false;
  plungeMesh.renderOrder = 5;
  for (let i = 0; i < WATERFALL_DROPS.length; i++) {
    const wf = WATERFALL_DROPS[i];
    const scale = wf.width * 2.6;
    dummy.position.set(wf.bottom[0], wf.bottom[1] + 0.16, wf.bottom[2]);
    dummy.scale.set(scale, 1, scale);
    dummy.updateMatrix();
    plungeMesh.setMatrixAt(i, dummy.matrix);
  }
  plungeMesh.instanceMatrix.needsUpdate = true;
  group.add(plungeMesh);

  // Sky-phase color palettes
  const dayDeep = new THREE.Color(0x03111c);
  const duskDeep = new THREE.Color(0x071019);
  const nightDeep = new THREE.Color(0x01070d);

  const dayShallow = new THREE.Color(0x165e68);
  const duskShallow = new THREE.Color(0x184852);
  const nightShallow = new THREE.Color(0x082a34);

  const dayHorizon = new THREE.Color(0x9acdf7).multiplyScalar(1.35);
  const duskHorizon = new THREE.Color(0xe59668).multiplyScalar(1.25);
  const nightHorizon = new THREE.Color(0x123244);

  const dayZenith = new THREE.Color(0x2268c0).multiplyScalar(1.3);
  const duskZenith = new THREE.Color(0x28365c).multiplyScalar(1.1);
  const nightZenith = new THREE.Color(0x061224);

  const dayValley = new THREE.Color(0x152824);
  const duskValley = new THREE.Color(0x161c24);
  const nightValley = new THREE.Color(0x040c14);

  const dayGlow = new THREE.Color(0xffe0b2).multiplyScalar(1.6);
  const duskGlow = new THREE.Color(0xff9a52).multiplyScalar(1.4);
  const nightGlow = new THREE.Color(0x2cf2be);

  const daySpec = new THREE.Color(0xfff6e0).multiplyScalar(2.4);
  const duskSpec = new THREE.Color(0xffb466).multiplyScalar(2.0);
  const nightSpec = new THREE.Color(0x4cf7cf);

  const dayFoamLit = new THREE.Color(0xffffff).multiplyScalar(2.15);
  const duskFoamLit = new THREE.Color(0xffdfc8).multiplyScalar(1.75);
  const nightFoamLit = new THREE.Color(0x6fa0aa);

  const dayFoamShadow = new THREE.Color(0xc4dff4).multiplyScalar(1.42);
  const duskFoamShadow = new THREE.Color(0x9a8ca0).multiplyScalar(1.25);
  const nightFoamShadow = new THREE.Color(0x2d4e5c);

  const update = (time: number, sunDir: THREE.Vector3, skyPhase: number) => {
    const safeTime = Number.isFinite(time) ? time : 0;
    const safeSky = Number.isNaN(skyPhase) ? 0 : Math.min(Math.max(skyPhase, 0), 1);

    uTime.value = safeTime;
    if (Number.isFinite(sunDir.x) && Number.isFinite(sunDir.y) && Number.isFinite(sunDir.z)) {
      uSunDir.value.copy(sunDir);
    }

    const dusk = Math.sin(Math.min(safeSky * 1.45, 1) * Math.PI);
    const night = Math.min(Math.max((safeSky - 0.55) / 0.45, 0), 1);
    const auroraVis = Math.min(Math.max((safeSky - 0.52) / 0.35, 0), 1);

    uDeepWaterColor.value.copy(dayDeep).lerp(duskDeep, dusk * 0.7).lerp(nightDeep, night * 0.92);
    uShallowWaterColor.value
      .copy(dayShallow)
      .lerp(duskShallow, dusk * 0.7)
      .lerp(nightShallow, night * 0.92);
    uHorizonColor.value
      .copy(dayHorizon)
      .lerp(duskHorizon, dusk * 0.72)
      .lerp(nightHorizon, night * 0.92);
    uZenithColor.value.copy(dayZenith).lerp(duskZenith, dusk * 0.72).lerp(nightZenith, night * 0.94);
    uValleyReflectColor.value
      .copy(dayValley)
      .lerp(duskValley, dusk * 0.7)
      .lerp(nightValley, night * 0.94);
    uSunGlowColor.value.copy(dayGlow).lerp(duskGlow, dusk * 0.75).lerp(nightGlow, night * 0.92);
    uSunSpecularColor.value.copy(daySpec).lerp(duskSpec, dusk * 0.75).lerp(nightSpec, night * 0.92);
    uFoamLitColor.value
      .copy(dayFoamLit)
      .lerp(duskFoamLit, dusk * 0.65)
      .lerp(nightFoamLit, night * 0.92);
    uFoamShadowColor.value
      .copy(dayFoamShadow)
      .lerp(duskFoamShadow, dusk * 0.65)
      .lerp(nightFoamShadow, night * 0.92);
    uMistLitColor.value.copy(uFoamLitColor.value);
    uMistShadowColor.value.copy(uFoamShadowColor.value);

    uDaySunStrength.value = 1.0 - night * 0.65;
    uAuroraVis.value = auroraVis;
  };

  const dispose = () => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    group.traverse((obj) => {
      if ((obj as THREE.InstancedMesh).isInstancedMesh) {
        (obj as THREE.InstancedMesh).dispose();
      }
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => materials.add(m));
        } else {
          materials.add(mesh.material);
        }
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  };

  return { group, update, dispose };
}
