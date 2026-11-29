import * as THREE from 'three';
import type { AssetRegistry } from '../assets/registry';
import { LANDMARKS, HORIZON_RING_SPEC } from '../world/landmarks';
import { STRUCTURE_BLOCKERS } from '../world/collision';
import { getWaterSurfaceHeight, LAKE_BASINS, queryRiverChannel } from '../world/hydrology';
import { getTerrainHeight, getTerrainNormal } from '../world/terrain';

export interface BoulderPlacement {
  readonly position: readonly [number, number, number];
  readonly quaternion: readonly [number, number, number, number];
  readonly scale: readonly [number, number, number];
}

export interface BoulderSystem {
  readonly group: THREE.Group;
  readonly instanceCount: number;
  readonly dispose: () => void;
}

function seededRand(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function isBoulderExcluded(x: number, z: number, minVistaDist = 56): boolean {
  if (Math.hypot(x, z) > 2920) return true;

  // Keep #1, #3, and #6 foreground sightline corridors clear
  if (z > 2180 && z < 2720 && Math.abs(x) < 185) return true;
  if (z > 420 && z < 920 && Math.abs(x) < 185) return true;
  if (Math.hypot(x + 705, z + 2060) < 90) return true;

  for (let i = 0; i < LANDMARKS.length; i++) {
    const l = LANDMARKS[i];
    if (Math.hypot(x - l.vistaPos[0], z - l.vistaPos[2]) < minVistaDist) {
      return true;
    }
  }

  for (let i = 0; i < STRUCTURE_BLOCKERS.length; i++) {
    const b = STRUCTURE_BLOCKERS[i];
    if (Math.hypot(x - b.x, z - b.z) < b.radius + 14) {
      return true;
    }
  }

  for (let i = 0; i < LAKE_BASINS.length; i++) {
    const lake = LAKE_BASINS[i];
    if (Math.hypot(x - lake.center[0], z - lake.center[2]) < lake.radius * 0.86) {
      return true;
    }
  }

  const river = queryRiverChannel(x, z);
  if (river.distance < river.halfWidth * 0.72) {
    return true;
  }

  return false;
}

interface ScatterZone {
  readonly name: string;
  readonly attempts: number;
  readonly maxCount: number;
  readonly variants: readonly number[];
  readonly scaleRange: readonly [number, number];
  readonly sample: (seed: number) => readonly [number, number];
  readonly filter?: (wx: number, wy: number, wz: number) => boolean;
}

const SCATTER_ZONES: readonly ScatterZone[] = [
  {
    name: 'skywell_falls_and_rim',
    attempts: 180,
    maxCount: 55,
    variants: [1, 2, 0, 4],
    scaleRange: [1.1, 3.2],
    sample: (seed) => {
      const mode = seededRand(seed + 0.11);
      if (mode < 0.45) {
        // Splash rim around skywell_main & west/east waterfalls
        const cx = mode < 0.25 ? 0 : mode < 0.35 ? -76 : 76;
        const cz = mode < 0.25 ? 255 : 275;
        const a = seededRand(seed + 0.23) * Math.PI * 2;
        const r = 24 + seededRand(seed + 0.37) * 44;
        return [cx + Math.cos(a) * r, Math.min(358, cz + Math.sin(a) * r)];
      }
      // N/W/E lake shoreline around (0, 420)
      const a = Math.PI * 0.1 + seededRand(seed + 0.29) * Math.PI * 0.8;
      const r = 158 + seededRand(seed + 0.41) * 68;
      return [Math.cos(a) * r, 420 - Math.sin(a) * r];
    },
  },
  {
    name: 'canopy_oculus_fall_and_pool',
    attempts: 130,
    maxCount: 40,
    variants: [1, 2, 3],
    scaleRange: [0.95, 2.7],
    sample: (seed) => {
      const a = seededRand(seed + 0.13) * Math.PI * 2;
      const r = 74 + seededRand(seed + 0.31) * 72;
      return [1450 + Math.cos(a) * r, 580 + Math.sin(a) * r];
    },
  },
  {
    name: 'cloud_sea_bay_coastline',
    attempts: 150,
    maxCount: 45,
    variants: [0, 1, 4],
    scaleRange: [1.3, 3.8],
    sample: (seed) => {
      const a = seededRand(seed + 0.17) * Math.PI * 2;
      const r = 290 + seededRand(seed + 0.39) * 200;
      return [-1950 + Math.cos(a) * r, -250 + Math.sin(a) * r];
    },
    filter: (_wx, wy) => wy >= -1.6 && wy <= 26,
  },
  {
    name: 'citadel_plateau_spill',
    attempts: 60,
    maxCount: 20,
    variants: [0, 4],
    scaleRange: [1.1, 2.8],
    sample: (seed) => {
      const a = seededRand(seed + 0.19) * Math.PI * 2;
      const r = 28 + seededRand(seed + 0.43) * 66;
      return [Math.cos(a) * r, -1120 + Math.sin(a) * r];
    },
  },
  {
    name: 'genesis_ring_valley_flanks',
    attempts: 130,
    maxCount: 50,
    variants: [1, 2, 3, 0],
    scaleRange: [1.0, 3.3],
    sample: (seed) => {
      const side = seededRand(seed + 0.07) < 0.5 ? -1 : 1;
      const x = side * (195 + seededRand(seed + 0.27) * 285);
      const z = 1250 + seededRand(seed + 0.47) * 1200;
      return [x, z];
    },
  },
  {
    name: 'cloudgate_valley',
    attempts: 85,
    maxCount: 30,
    variants: [1, 2, 4],
    scaleRange: [1.0, 2.9],
    sample: (seed) => {
      const a = seededRand(seed + 0.21) * Math.PI * 2;
      const r = 95 + seededRand(seed + 0.51) * 260;
      return [-1750 + Math.cos(a) * r, -1550 + Math.sin(a) * r];
    },
  },
  {
    name: 'ribbed_river_valley',
    attempts: 120,
    maxCount: 45,
    variants: [1, 2, 0, 3],
    scaleRange: [0.85, 2.6],
    sample: (seed) => {
      const side = seededRand(seed + 0.09) < 0.5 ? -1 : 1;
      const x = side * (38 + seededRand(seed + 0.33) * 245);
      const z = -950 + seededRand(seed + 0.53) * 810;
      return [x, z];
    },
  },
  {
    name: 'window_monolith_pass',
    attempts: 90,
    maxCount: 30,
    variants: [4, 3, 0],
    scaleRange: [1.1, 3.4],
    sample: (seed) => {
      const a = seededRand(seed + 0.25) * Math.PI * 2;
      const r = 125 + seededRand(seed + 0.57) * 250;
      return [1800 + Math.cos(a) * r, -250 + Math.sin(a) * r];
    },
  },
  {
    name: 'basalt_mesa_talus_apron',
    attempts: 120,
    maxCount: 45,
    variants: [5, 3],
    scaleRange: [1.4, 4.2],
    sample: (seed) => {
      const a = seededRand(seed + 0.29) * Math.PI * 2;
      const r = 175 + seededRand(seed + 0.61) * 155;
      return [
        HORIZON_RING_SPEC.mesaCenter[0] + Math.cos(a) * r,
        HORIZON_RING_SPEC.mesaCenter[2] + Math.sin(a) * r,
      ];
    },
  },
];

export function generateBoulderPlacements(variantCount: number): BoulderPlacement[][] {
  const count = Math.max(1, variantCount);
  const buckets: BoulderPlacement[][] = Array.from({ length: count }, () => []);

  const up = new THREE.Vector3(0, 1, 0);
  const terrainUp = new THREE.Vector3();
  const alignQuat = new THREE.Quaternion();
  const jitterQuat = new THREE.Quaternion();
  const jitterEuler = new THREE.Euler();
  const perimeterOffset = new THREE.Vector3();

  for (let zi = 0; zi < SCATTER_ZONES.length; zi++) {
    const zone = SCATTER_ZONES[zi];
    let placed = 0;
    for (let a = 0; a < zone.attempts && placed < zone.maxCount; a++) {
      const seed = zi * 1000 + a * 7.31 + 19.7;
      const [wx, wz] = zone.sample(seed);
      if (isBoulderExcluded(wx, wz)) continue;

      const wy = getTerrainHeight(wx, wz);
      const normal = getTerrainNormal(wx, wz);
      if (normal[1] < 0.60) continue;

      const waterY = getWaterSurfaceHeight(wx, wz);
      if (waterY !== null && wy < waterY - 1.8) continue;
      if (zone.filter && !zone.filter(wx, wy, wz)) continue;

      const rScale = seededRand(seed + 1.13);
      const rAspect = seededRand(seed + 2.27);
      const r1 = seededRand(seed + 3.41);
      const r2 = seededRand(seed + 4.53);
      const r3 = seededRand(seed + 5.67);

      const baseScale = zone.scaleRange[0] + rScale * (zone.scaleRange[1] - zone.scaleRange[0]);
      const scaleX = baseScale * (0.88 + rAspect * 0.26);
      const scaleY = baseScale * (0.76 + r1 * 0.34);
      const scaleZ = baseScale * (0.88 + (1 - rAspect) * 0.26);

      terrainUp.set(normal[0], normal[1], normal[2]);
      const blendedUp = up.clone().lerp(terrainUp, 0.4).normalize();
      alignQuat.setFromUnitVectors(up, blendedUp);
      jitterEuler.set((r1 - 0.5) * 0.24, r2 * Math.PI * 2, (r3 - 0.5) * 0.24);
      jitterQuat.setFromEuler(jitterEuler);
      alignQuat.multiply(jitterQuat);

      // Compute downhill perimeter embed so zero perimeter points float > 0.25m above terrain
      let embedY = scaleY * 0.18;
      for (let pi = 0; pi < 8; pi++) {
        const ang = (pi / 8) * Math.PI * 2;
        perimeterOffset
          .set(Math.cos(ang) * scaleX * 0.9, 0, Math.sin(ang) * scaleZ * 0.9)
          .applyQuaternion(alignQuat);
        const groundAtEdge = getTerrainHeight(wx + perimeterOffset.x, wz + perimeterOffset.z);
        const needed = wy + perimeterOffset.y - groundAtEdge + 0.14;
        if (needed > embedY) {
          embedY = needed;
        }
      }
      if (embedY > scaleY * 0.70) continue;

      const vPick = zone.variants[Math.floor(seededRand(seed + 6.79) * zone.variants.length) % zone.variants.length];
      const bucketIdx = vPick % count;

      buckets[bucketIdx].push({
        position: [wx, wy - embedY, wz],
        quaternion: [alignQuat.x, alignQuat.y, alignQuat.z, alignQuat.w],
        scale: [scaleX, scaleY, scaleZ],
      });
      placed += 1;
    }
  }

  return buckets;
}

function buildFallbackRockPrototype(seed: number, colorHex: number): THREE.Mesh {
  const geom = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const n =
      0.85 +
      0.24 * Math.sin(vx * 3.1 + seed) * Math.cos(vz * 2.7 - seed * 0.5) +
      0.12 * Math.cos(vy * 4.3 + vx * 2.1);
    const ny = vy > 0 ? vy * 0.68 : vy * 0.34;
    pos.setXYZ(i, vx * n, ny * n, vz * n);
  }
  geom.computeBoundingBox();
  const bb = geom.boundingBox!;
  const spanXZ = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z, 1e-4);
  const s = 2.0 / spanXZ;
  const cx = 0.5 * (bb.min.x + bb.max.x);
  const cz = 0.5 * (bb.min.z + bb.max.z);
  geom.translate(-cx, -bb.min.y, -cz);
  geom.scale(s, s, s);
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.88,
    metalness: 0.03,
  });
  return new THREE.Mesh(geom, mat);
}

function extractRockMesh(root: THREE.Object3D): { geometry: THREE.BufferGeometry; material: THREE.Material } | null {
  let found: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!found && (obj as THREE.Mesh).isMesh) {
      found = obj as THREE.Mesh;
    }
  });
  if (!found) return null;
  const mesh = found as THREE.Mesh;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return { geometry: mesh.geometry, material: mat };
}

export async function createBoulderSystem(registry: AssetRegistry): Promise<BoulderSystem> {
  const group = new THREE.Group();
  group.name = 'AuroraBoulderScatter';

  const manifestUrls = registry.getManifest().models.boulders ?? [];
  const fallbackSpecs = [
    { seed: 11, color: 0x6f6a61 },
    { seed: 23, color: 0x57614e },
    { seed: 37, color: 0x536348 },
    { seed: 51, color: 0x766d60 },
    { seed: 67, color: 0x5f6064 },
    { seed: 83, color: 0x34363c },
  ];

  const loadedRoots =
    manifestUrls.length > 0
      ? await Promise.all(
          manifestUrls.slice(0, 6).map((url, idx) => {
            const fb = fallbackSpecs[idx % fallbackSpecs.length];
            return registry.loadModelFromUrl(url, () => buildFallbackRockPrototype(fb.seed, fb.color));
          })
        )
      : fallbackSpecs.slice(0, 4).map((fb) => buildFallbackRockPrototype(fb.seed, fb.color));

  const prototypes = loadedRoots
    .map((root, idx) => {
      const extracted = extractRockMesh(root);
      if (extracted) return extracted;
      const fb = fallbackSpecs[idx % fallbackSpecs.length];
      const m = buildFallbackRockPrototype(fb.seed, fb.color);
      return { geometry: m.geometry, material: m.material as THREE.Material };
    });

  const placementsByVariant = generateBoulderPlacements(prototypes.length);
  const dummy = new THREE.Object3D();
  let instanceCount = 0;

  for (let v = 0; v < prototypes.length; v++) {
    const items = placementsByVariant[v];
    if (items.length === 0) continue;

    const proto = prototypes[v];
    const inst = new THREE.InstancedMesh(proto.geometry, proto.material, items.length);
    inst.name = `BoulderScatter_${v}`;
    inst.castShadow = true;
    inst.receiveShadow = true;

    for (let i = 0; i < items.length; i++) {
      const p = items[i];
      dummy.position.set(p.position[0], p.position[1], p.position[2]);
      dummy.quaternion.set(p.quaternion[0], p.quaternion[1], p.quaternion[2], p.quaternion[3]);
      dummy.scale.set(p.scale[0], p.scale[1], p.scale[2]);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }

    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
    instanceCount += items.length;
  }

  const dispose = () => {
    const disposedGeoms = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTex = new Set<THREE.Texture>();

    const disposeMat = (m: THREE.Material) => {
      if (disposedMats.has(m)) return;
      disposedMats.add(m);
      const std = m as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.normalMap, std.roughnessMap, std.aoMap, std.metalnessMap]) {
        if (tex && !disposedTex.has(tex)) {
          disposedTex.add(tex);
          tex.dispose();
        }
      }
      m.dispose();
    };

    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        if ((obj as THREE.InstancedMesh).isInstancedMesh) {
          (obj as THREE.InstancedMesh).dispose();
        }
        if (mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
          disposedGeoms.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach(disposeMat);
        } else if (mesh.material) {
          disposeMat(mesh.material);
        }
      }
    });
  };

  return { group, instanceCount, dispose };
}
