import * as THREE from 'three/webgpu';
import {
  Fn,
  color,
  float,
  mix,
  positionLocal,
  positionWorld,
  sin,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import type { QualityPreset } from '../types/world';
import { getTerrainHeight } from '../world/terrain';
import { getWaterSurfaceHeight } from '../world/hydrology';

// Tuft geometry: 3 crossed tapered grass blades per instance => 3x visual density per draw call!
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const angles = [0, 2.094, 4.188];
  const offsets: [number, number][] = [
    [0, 0],
    [0.14, -0.09],
    [-0.12, 0.11],
  ];

  let vertBase = 0;
  for (let b = 0; b < 3; b++) {
    const a = angles[b];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const [ox, oz] = offsets[b];
    const w0 = 0.055;
    const w1 = 0.032;
    const h1 = 0.24;
    const h2 = 0.48;
    const lean = 0.09;

    // 5 vertices per curved tapered blade (root L/R, mid L/R, tip)
    const verts: [number, number, number, number, number][] = [
      [ox - ca * w0, 0, oz - sa * w0, 0, 0],
      [ox + ca * w0, 0, oz + sa * w0, 1, 0],
      [ox - ca * w1 + sa * lean * 0.4, h1, oz - sa * w1 - ca * lean * 0.4, 0, 0.5],
      [ox + ca * w1 + sa * lean * 0.4, h1, oz + sa * w1 - ca * lean * 0.4, 1, 0.5],
      [ox + sa * lean, h2, oz - ca * lean, 0.5, 1],
    ];

    for (const [x, y, z, u, v] of verts) {
      positions.push(x, y, z);
      uvs.push(u, v);
      normals.push(0, 1, 0);
    }

    indices.push(
      vertBase + 0, vertBase + 1, vertBase + 2,
      vertBase + 1, vertBase + 3, vertBase + 2,
      vertBase + 2, vertBase + 3, vertBase + 4
    );
    vertBase += 5;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

function hashSeed(i: number): number {
  let n = Math.imul(i + 1, 1664525) + 1013904223;
  n = (n ^ (n >>> 13)) | 0;
  return ((n * 1274126177) >>> 0) / 4294967295;
}

const TUFT_COUNTS: Record<QualityPreset, number> = {
  balanced: 8500,  // 25.5k crisp alpine blades
  high: 16000,     // 48k crisp alpine blades
  ultra: 28000,    // 84k crisp alpine blades
};

export interface MeadowSystem {
  readonly group: THREE.Group;
  readonly update: (cameraPos: THREE.Vector3, time: number) => void;
  readonly setQuality: (preset: QualityPreset) => void;
}

export function createMeadowSystem(initialPreset: QualityPreset): MeadowSystem {
  const group = new THREE.Group();
  group.name = 'AuroraMeadowEcosystem';

  const uTime = uniform(0);

  // TSL multi-octave rolling wind vertex displacement (compatible with both WebGPU & WebGL 2)
  const grassMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const windOffset = Fn(() => {
    const h = uv().y;
    const h2 = h.mul(h);
    const t = uTime;
    const gust = sin(positionWorld.x.mul(0.042).add(positionWorld.z.mul(0.031)).add(t.mul(1.85)));
    const ripple = sin(positionWorld.x.mul(0.16).sub(t.mul(3.1)).add(positionWorld.z.mul(0.12))).mul(0.32);
    const sway = gust.add(ripple).mul(0.38).mul(h2);
    return positionLocal.add(vec3(sway, float(0.0), sway.mul(0.55)));
  });

  grassMat.positionNode = windOffset();
  grassMat.colorNode = mix(color(0x1b3a15), color(0x528236), uv().y.pow(0.85));

  // Purple-blue alpine wildflower clusters in Vista #1 meadow
  const flowerMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.65,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  flowerMat.positionNode = windOffset();
  flowerMat.colorNode = mix(color(0x284b20), color(0x4c5ec2), uv().y.pow(1.2));

  const maxTufts = TUFT_COUNTS.ultra;
  const maxFlowers = 5500;
  const tuftGeom = createGrassTuftGeometry();

  const grassMesh = new THREE.InstancedMesh(tuftGeom, grassMat, maxTufts);
  grassMesh.frustumCulled = false;
  grassMesh.receiveShadow = true;
  grassMesh.castShadow = false;
  grassMesh.name = 'InstancedMeadowGrass';

  const flowerMesh = new THREE.InstancedMesh(tuftGeom, flowerMat, maxFlowers);
  flowerMesh.frustumCulled = false;
  flowerMesh.receiveShadow = true;
  flowerMesh.castShadow = false;
  flowerMesh.name = 'InstancedWildflowers';

  group.add(grassMesh, flowerMesh);

  let activePreset: QualityPreset = initialPreset;
  let lastSnapX = Infinity;
  let lastSnapZ = Infinity;
  let prevCamX = Infinity;
  let prevCamZ = Infinity;
  let lastScatterTime = -10;
  const dummy = new THREE.Object3D();

  const scatterAround = (cx: number, cz: number) => {
    const targetTufts = TUFT_COUNTS[activePreset];
    const radius = activePreset === 'balanced' ? 68 : 88;

    let grassWritten = 0;
    let flowerWritten = 0;
    const isNearSpawnMeadow = Math.hypot(cx, cz - 2600) < 520;

    for (let i = 0; i < targetTufts; i++) {
      const r1 = hashSeed(i * 3 + 1);
      const r2 = hashSeed(i * 3 + 2);
      const r3 = hashSeed(i * 3 + 3);
      // Higher density close to camera, fading naturally outward
      const dist = Math.pow(r1, 0.72) * radius;
      const angle = r2 * Math.PI * 2;
      const wx = cx + Math.cos(angle) * dist;
      const wz = cz + Math.sin(angle) * dist;

      const wy = getTerrainHeight(wx, wz);
      if (wy > 225 || wy < 1.2) continue;
      const waterY = getWaterSurfaceHeight(wx, wz);
      if (waterY !== null && wy <= waterY + 0.6) continue;
      // Fast 2-sample slope rejection (3x faster than full 4-sample getTerrainNormal!)
      const hx = getTerrainHeight(wx + 3.0, wz) - wy;
      const hz = getTerrainHeight(wx, wz + 3.0) - wy;
      if (hx * hx + hz * hz > 7.5) continue;

      const scale = 0.68 + r3 * 0.72;
      dummy.position.set(wx, wy - 0.08, wz);
      dummy.rotation.set(0, r3 * Math.PI * 2, 0);
      dummy.scale.set(scale, scale * (0.85 + r1 * 0.4), scale);
      dummy.updateMatrix();

      const inFlowerZone =
        isNearSpawnMeadow &&
        flowerWritten < maxFlowers &&
        r3 > 0.72 &&
        Math.hypot(wx, wz - 2610) < 380;

      if (inFlowerZone) {
        flowerMesh.setMatrixAt(flowerWritten++, dummy.matrix);
      } else {
        grassMesh.setMatrixAt(grassWritten++, dummy.matrix);
      }
    }

    grassMesh.count = grassWritten;
    grassMesh.instanceMatrix.needsUpdate = true;
    flowerMesh.count = flowerWritten;
    flowerMesh.instanceMatrix.needsUpdate = true;
  };

  const update = (cameraPos: THREE.Vector3, time: number) => {
    uTime.value = time;

    const frameDistSq =
      Number.isFinite(prevCamX)
        ? (cameraPos.x - prevCamX) ** 2 + (cameraPos.z - prevCamZ) ** 2
        : 0;
    prevCamX = cameraPos.x;
    prevCamZ = cameraPos.z;

    // Hide micro-grass cleanly when soaring high above the valley floor for zero wasted GPU work
    const groundBelow = getTerrainHeight(cameraPos.x, cameraPos.z);
    const agl = cameraPos.y - groundBelow;
    const visible = agl < 115;
    group.visible = visible;
    if (!visible) return;

    // Skip expensive scatter rebuilds mid-flight or during high-speed vista glides (> 6m/frame) -> zero FPS drops!
    if (frameDistSq > 36 && Number.isFinite(lastSnapX)) return;
    if (time - lastScatterTime < 0.45 && Number.isFinite(lastSnapX)) return;

    const snapStep = 34;
    const sx = Math.round(cameraPos.x / snapStep) * snapStep;
    const sz = Math.round(cameraPos.z / snapStep) * snapStep;
    if (sx !== lastSnapX || sz !== lastSnapZ) {
      lastSnapX = sx;
      lastSnapZ = sz;
      lastScatterTime = time;
      scatterAround(sx, sz);
    }
  };

  const setQuality = (preset: QualityPreset) => {
    if (preset === activePreset) return;
    activePreset = preset;
    if (Number.isFinite(lastSnapX)) {
      scatterAround(lastSnapX, lastSnapZ);
    }
  };

  return { group, update, setQuality };
}
