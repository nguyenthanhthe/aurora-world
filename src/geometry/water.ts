import * as THREE from 'three/webgpu';
import {
  Fn,
  cameraPosition,
  color,
  float,
  mix,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  LAKE_BASINS,
  RIVER_SPINES,
  WATERFALL_DROPS,
  sampleRiverSpine,
} from '../world/hydrology';

export interface HydrologyWaterSystem {
  readonly group: THREE.Group;
  readonly update: (time: number, sunDir: THREE.Vector3, skyPhase: number) => void;
}

function buildRiverRibbonGeometry(splineIndex: number): THREE.BufferGeometry {
  const spline = RIVER_SPINES[splineIndex];
  const segments = 72;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const { pos, width, tangent } = sampleRiverSpine(spline, t);
    // Horizontal right perpendicular to river tangent
    const rx = -tangent[2];
    const rz = tangent[0];
    const rLen = Math.hypot(rx, rz) || 1;
    const nx = (rx / rLen) * width * 0.55;
    const nz = (rz / rLen) * width * 0.55;

    positions.push(pos[0] - nx, pos[1] + 0.12, pos[2] - nz);
    positions.push(pos[0] + nx, pos[1] + 0.12, pos[2] + nz);

    const vCoord = t * 28;
    uvs.push(0, vCoord);
    uvs.push(1, vCoord);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildWaterfallGeometry(top: readonly [number, number, number], bottom: readonly [number, number, number], width: number): THREE.BufferGeometry {
  const segV = 18;
  const segU = 6;
  const geom = new THREE.PlaneGeometry(width, 1, segU, segV);
  const pos = geom.attributes.position;

  const dx = bottom[0] - top[0];
  const dy = bottom[1] - top[1];
  const dz = bottom[2] - top[2];
  const horizLen = Math.hypot(dx, dz) || 1;
  const sideX = -dz / horizLen;
  const sideZ = dx / horizLen;

  for (let i = 0; i < pos.count; i++) {
    const uLocal = pos.getX(i); // [-width/2, +width/2]
    const vNorm = 0.5 - pos.getY(i); // 0 at top -> 1 at bottom
    // Parabolic natural gravity arc outward near crest then plunging steeply
    const arcBulge = Math.sin(vNorm * Math.PI) * 10.0;
    const spread = 1.0 + vNorm * 0.35;
    const wx = top[0] + dx * vNorm + (dx / horizLen) * arcBulge + sideX * uLocal * spread;
    const wy = top[1] + dy * (vNorm * vNorm * 0.35 + vNorm * 0.65);
    const wz = top[2] + dz * vNorm + (dz / horizLen) * arcBulge + sideZ * uLocal * spread;
    pos.setXYZ(i, wx, wy, wz);
  }

  geom.computeVertexNormals();
  return geom;
}

export function createHydrologyWaterSystem(waterNormals: THREE.Texture): HydrologyWaterSystem {
  const group = new THREE.Group();
  group.name = 'AuroraHydrologyWater';

  const uTime = uniform(0);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.75, 0.5).normalize());
  const uSkyReflectColor = uniform(new THREE.Color(0x9bcdf5));
  const uDeepWaterColor = uniform(new THREE.Color(0x0c344a));
  const uShallowWaterColor = uniform(new THREE.Color(0x237e8f));
  const uSunSpecularColor = uniform(new THREE.Color(0xfff5dc));

  // Shared zero-extra-camera-pass TSL Reflective Alpine Water material (60 FPS locked across all 5 lakes + bay + rivers!)
  const createWaterMaterial = (flowSpeed: number, foamBias: number) => {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.08,
      metalness: 0.08,
      transparent: true,
    });

    const uFlow = float(flowSpeed);
    const uFoamBias = float(foamBias);

    const waterColorFn = Fn(() => {
      const wp = positionWorld.xz.mul(0.018);
      const t = uTime;
      const uv1 = wp.add(vec2(t.mul(0.04), t.mul(uFlow)));
      const uv2 = wp.mul(1.75).sub(vec2(t.mul(0.03), t.mul(uFlow.mul(0.7))));

      const n1 = texture(waterNormals, uv1).xyz.mul(2.0).sub(1.0);
      const n2 = texture(waterNormals, uv2).xyz.mul(2.0).sub(1.0);
      const ripple = n1.add(n2).mul(0.24);
      const perturbedNormal = normalWorld.add(vec3(ripple.x, float(0.0), ripple.y)).normalize();

      const viewDir = cameraPosition.sub(positionWorld).normalize();
      const ndotv = perturbedNormal.dot(viewDir).clamp(0.0, 1.0);
      const fresnel = float(0.04).add(float(0.96).mul(float(1.0).sub(ndotv).pow(4.2)));

      const halfVec = uSunDir.add(viewDir).normalize();
      const spec = perturbedNormal.dot(halfVec).max(0.0).pow(160.0).mul(1.85);

      const baseWater = mix(uDeepWaterColor, uShallowWaterColor, ndotv.mul(0.65));
      const reflected = mix(baseWater, uSkyReflectColor, fresnel.mul(0.88));
      const crestFoam = smoothstep(0.62, 0.92, ripple.x.abs().add(ripple.y.abs()).add(uFoamBias));
      const withFoam = mix(reflected, color(0xeaf5ff), crestFoam.mul(0.38));

      return withFoam.add(uSunSpecularColor.mul(spec));
    });

    mat.colorNode = waterColorFn();
    mat.opacityNode = float(0.92);
    return mat;
  };

  const lakeMat = createWaterMaterial(0.025, 0.0);
  const riverMat = createWaterMaterial(0.18, 0.14);

  // Planar lake & bay water discs
  for (const lake of LAKE_BASINS) {
    const geom = new THREE.CircleGeometry(lake.radius * 1.12, 48);
    geom.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geom, lakeMat);
    mesh.position.set(lake.center[0], lake.waterLevel, lake.center[2]);
    mesh.receiveShadow = true;
    mesh.name = `Lake_${lake.id}`;
    group.add(mesh);
  }

  // Flowing downhill river ribbons (#8->#10->#3->#9, #5->#3, #7->#10)
  for (let i = 0; i < RIVER_SPINES.length; i++) {
    const geom = buildRiverRibbonGeometry(i);
    const mesh = new THREE.Mesh(geom, riverMat);
    mesh.receiveShadow = true;
    mesh.name = `River_${RIVER_SPINES[i].id}`;
    group.add(mesh);
  }

  // Animated cascading waterfall foam ribbons + rising plunge mist plumes
  const waterfallMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const wfFn = Fn(() => {
    const uvc = uv();
    const scroll1 = texture(waterNormals, vec2(uvc.x.mul(2.5), uvc.y.mul(5.0).add(uTime.mul(1.35)))).x;
    const scroll2 = texture(waterNormals, vec2(uvc.x.mul(5.0), uvc.y.mul(9.0).add(uTime.mul(2.2)))).y;
    const foam = scroll1.mul(0.55).add(scroll2.mul(0.45));

    const sideFade = smoothstep(0.0, 0.16, uvc.x).mul(float(1.0).sub(smoothstep(0.84, 1.0, uvc.x)));
    const topBottomFade = smoothstep(0.0, 0.08, uvc.y).mul(float(1.0).sub(smoothstep(0.92, 1.0, uvc.y)));
    const streak = sin(uvc.x.mul(24.0).add(foam.mul(4.0))).mul(0.2).add(0.8);

    const col = mix(color(0xd3ecff), color(0xffffff), smoothstep(0.25, 0.78, foam.mul(streak)));
    const alpha = foam.mul(0.55).add(0.38).mul(sideFade).mul(topBottomFade).clamp(0.0, 0.9);
    return vec3(col).mul(1.05).add(vec3(alpha.mul(0.0)));
  });

  const wfAlphaFn = Fn(() => {
    const uvc = uv();
    const scroll1 = texture(waterNormals, vec2(uvc.x.mul(2.5), uvc.y.mul(5.0).add(uTime.mul(1.35)))).x;
    const sideFade = smoothstep(0.0, 0.16, uvc.x).mul(float(1.0).sub(smoothstep(0.84, 1.0, uvc.x)));
    return scroll1.mul(0.45).add(0.45).mul(sideFade).clamp(0.0, 0.88);
  });

  waterfallMat.colorNode = wfFn();
  waterfallMat.opacityNode = wfAlphaFn();

  const mistMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
  });
  mistMat.colorNode = color(0xeaf5ff);
  mistMat.opacityNode = float(0.26);

  for (const wf of WATERFALL_DROPS) {
    const geom = buildWaterfallGeometry(wf.top, wf.bottom, wf.width);
    const mesh = new THREE.Mesh(geom, waterfallMat);
    mesh.renderOrder = 5;
    mesh.name = `Waterfall_${wf.id}`;
    group.add(mesh);

    // Rising plunge-pool mist halo
    const mist = new THREE.Mesh(new THREE.SphereGeometry(wf.width * 1.15, 12, 8), mistMat);
    mist.scale.set(1.35, 0.65, 1.35);
    mist.position.set(wf.bottom[0], wf.bottom[1] + wf.width * 0.35, wf.bottom[2]);
    mist.renderOrder = 5;
    group.add(mist);
  }

  const daySky = new THREE.Color(0x9bcdf5);
  const duskSky = new THREE.Color(0xf09f6d);
  const nightSky = new THREE.Color(0x1e666e);

  const daySpec = new THREE.Color(0xfff5dc);
  const duskSpec = new THREE.Color(0xffb466);
  const nightSpec = new THREE.Color(0x4cf7cf);

  const update = (time: number, sunDir: THREE.Vector3, skyPhase: number) => {
    uTime.value = time;
    uSunDir.value.copy(sunDir);

    const dusk = Math.sin(Math.min(skyPhase * 1.45, 1) * Math.PI);
    const night = Math.min(Math.max((skyPhase - 0.55) / 0.45, 0), 1);

    uSkyReflectColor.value.copy(daySky).lerp(duskSky, dusk * 0.65).lerp(nightSky, night * 0.9);
    uSunSpecularColor.value.copy(daySpec).lerp(duskSpec, dusk * 0.7).lerp(nightSpec, night * 0.9);
  };

  return { group, update };
}
