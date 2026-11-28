import * as THREE from 'three';
import { WORLD_BASIN_HALF_SIZE } from '../world/landmarks';
import { getTerrainHeight, getTerrainWetness } from '../world/terrain';

export function createBasinTerrainGroup(material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.name = 'AuroraBasinTerrain';

  const tilesPerAxis = 4;
  const totalSize = WORLD_BASIN_HALF_SIZE * 2; // 6000m
  const tileSize = totalSize / tilesPerAxis; // 1500m per tile
  const segments = 56; // ~26.7m grid spacing, ~100k tris total, blazing fast boot & 60 FPS frustum culling
  const stride = segments + 1;
  const cellStep = tileSize / segments;

  for (let tz = 0; tz < tilesPerAxis; tz++) {
    for (let tx = 0; tx < tilesPerAxis; tx++) {
      const originX = -WORLD_BASIN_HALF_SIZE + tx * tileSize;
      const originZ = -WORLD_BASIN_HALF_SIZE + tz * tileSize;
      const centerX = originX + tileSize * 0.5;
      const centerZ = originZ + tileSize * 0.5;

      const geom = new THREE.PlaneGeometry(tileSize, tileSize, segments, segments);
      geom.rotateX(-Math.PI / 2);

      const pos = geom.attributes.position;
      const heights = new Float32Array(pos.count);

      // Single pass height evaluation (5x faster than per-vertex finite-diff normal calls)
      for (let i = 0; i < pos.count; i++) {
        const wx = centerX + pos.getX(i);
        const wz = centerZ + pos.getZ(i);
        const wy = getTerrainHeight(wx, wz);
        heights[i] = wy;
        pos.setY(i, wy);
      }

      const normals = new Float32Array(pos.count * 3);
      const colors = new Float32Array(pos.count * 3);

      for (let iz = 0; iz < stride; iz++) {
        for (let ix = 0; ix < stride; ix++) {
          const i = iz * stride + ix;
          const wx = centerX + pos.getX(i);
          const wz = centerZ + pos.getZ(i);
          const wy = heights[i];

          const hL = ix > 0 ? heights[i - 1] : getTerrainHeight(wx - cellStep, wz);
          const hR = ix < segments ? heights[i + 1] : getTerrainHeight(wx + cellStep, wz);
          const hD = iz > 0 ? heights[i - stride] : getTerrainHeight(wx, wz - cellStep);
          const hU = iz < segments ? heights[i + stride] : getTerrainHeight(wx, wz + cellStep);

          const nx = hL - hR;
          const ny = 2 * cellStep;
          const nz = hD - hU;
          const len = Math.hypot(nx, ny, nz) || 1;
          const nny = ny / len;

          normals[i * 3] = nx / len;
          normals[i * 3 + 1] = nny;
          normals[i * 3 + 2] = nz / len;

          const wetness = getTerrainWetness(wx, wz);
          const valleyShadow = Math.min(Math.max(0.74 + nny * 0.28, 0.55), 1.0);
          const dSpawn = Math.hypot(wx, wz - 2600);
          const flowerMask =
            dSpawn < 420 && nny > 0.88 && wy > 18 && wy < 38
              ? Math.max(0, 1 - dSpawn / 420) * (0.55 + 0.45 * Math.sin(wx * 0.07) * Math.cos(wz * 0.06))
              : 0;

          colors[i * 3] = valleyShadow;
          colors[i * 3 + 1] = wetness;
          colors[i * 3 + 2] = Math.min(Math.max(flowerMask, 0), 1);
        }
      }

      geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geom.computeBoundingSphere();
      geom.computeBoundingBox();

      const mesh = new THREE.Mesh(geom, material);
      mesh.position.set(centerX, 0, centerZ);
      mesh.receiveShadow = true;
      mesh.castShadow = false; // Terrain receives CSM shadows from megastructures without multiplying shadow-pass tris
      mesh.name = `TerrainTile_${tx}_${tz}`;
      group.add(mesh);
    }
  }

  return group;
}
