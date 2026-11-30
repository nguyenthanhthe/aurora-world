import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  color,
  float,
  mix,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { QualityPreset } from '../types/world';
import { getWaterSurfaceHeight } from '../world/hydrology';
import { WORLD_BASIN_HALF_SIZE } from '../world/landmarks';
import { getTerrainHeight } from '../world/terrain';
import { sampleCloudShadow } from '../engine/clouds';
import { sampleContactDarkening } from '../materials/terrainMaterial';

// 7 slender gracefully arching grass blades per clump (21 tris/tuft) for soft photorealistic meadow density
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const bladeCount = 7;
  let vertBase = 0;
  for (let b = 0; b < bladeCount; b++) {
    const a = b * 2.39996 + 0.15;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rad = b === 0 ? 0.02 : 0.09 + ((b * 37) % 10) * 0.019;
    const ox = ca * rad;
    const oz = sa * rad;
    const w0 = 0.024 + (b % 3) * 0.003;
    const w1 = 0.011 + (b % 2) * 0.002;
    const h2 = 0.24 + ((b * 53) % 11) * 0.028;
    const h1 = h2 * 0.54;
    const lean = 0.16 + ((b * 29) % 7) * 0.02;

    const verts: [number, number, number, number, number][] = [
      [ox - ca * w0, 0, oz - sa * w0, 0, 0],
      [ox + ca * w0, 0, oz + sa * w0, 1, 0],
      [ox - ca * w1 + sa * lean * 0.34, h1, oz - sa * w1 - ca * lean * 0.34, 0, 0.52],
      [ox + ca * w1 + sa * lean * 0.34, h1, oz + sa * w1 - ca * lean * 0.34, 1, 0.52],
      [ox + sa * lean, h2 * 0.94, oz - ca * lean, 0.5, 1],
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

// 3-stem delicate alpine wildflower floret cluster (15 tris/cluster): stems (uv.y < 0.58) + 3-petal cupped blossoms
function createWildflowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vertBase = 0;

  const stems: { ox: number; oz: number; h: number; tiltX: number; tiltZ: number; rot: number }[] = [
    { ox: 0.0, oz: 0.0, h: 0.48, tiltX: 0.03, tiltZ: 0.02, rot: 0.2 },
    { ox: 0.11, oz: -0.07, h: 0.39, tiltX: 0.06, tiltZ: -0.04, rot: 2.3 },
    { ox: -0.09, oz: 0.09, h: 0.43, tiltX: -0.05, tiltZ: 0.05, rot: 4.4 },
  ];

  for (const st of stems) {
    // Tapered green stem (4 verts, 2 tris)
    const sw0 = 0.015;
    const sw1 = 0.008;
    const tx = st.ox + st.tiltX;
    const tz = st.oz + st.tiltZ;
    const ca = Math.cos(st.rot);
    const sa = Math.sin(st.rot);
    const stemVerts: [number, number, number, number, number][] = [
      [st.ox - ca * sw0, 0, st.oz - sa * sw0, 0, 0.0],
      [st.ox + ca * sw0, 0, st.oz + sa * sw0, 1, 0.0],
      [tx - ca * sw1, st.h, tz - sa * sw1, 0, 0.5],
      [tx + ca * sw1, st.h, tz + sa * sw1, 1, 0.5],
    ];
    for (const [x, y, z, u, v] of stemVerts) {
      positions.push(x, y, z);
      uvs.push(u, v);
      normals.push(0, 1, 0);
    }
    indices.push(vertBase, vertBase + 1, vertBase + 2, vertBase + 1, vertBase + 3, vertBase + 2);
    vertBase += 4;

    // 3-petal dainty cupped alpine blossom at stem tip
    const petalCount = 3;
    const centerIdx = vertBase;
    positions.push(tx, st.h, tz);
    uvs.push(0.5, 0.62);
    normals.push(0, 1, 0);
    vertBase += 1;

    for (let p = 0; p < petalCount; p++) {
      const a0 = st.rot + (p / petalCount) * Math.PI * 2;
      const a1 = a0 + 1.15;
      const r = 0.062;
      const tipY = st.h + 0.038;
      positions.push(tx + Math.cos(a0) * r, tipY, tz + Math.sin(a0) * r);
      uvs.push(0.1, 1.0);
      normals.push(Math.cos(a0) * 0.35, 0.94, Math.sin(a0) * 0.35);

      positions.push(tx + Math.cos(a1) * r, tipY, tz + Math.sin(a1) * r);
      uvs.push(0.9, 1.0);
      normals.push(Math.cos(a1) * 0.35, 0.94, Math.sin(a1) * 0.35);

      indices.push(centerIdx, vertBase, vertBase + 1);
      vertBase += 2;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setIndex(indices);
  return geom;
}

const TRAIL_PATHS: readonly (readonly [number, number][])[] = [
  // #1 Genesis Meadow main footpath toward Valley Palace plaza
  [
    [-42, 2680],
    [-12, 2615],
    [18, 2555],
    [-20, 2475],
    [10, 2395],
    [0, 2310],
  ],
  // #1 Genesis Meadow east footpath spur
  [
    [18, 2555],
    [68, 2520],
    [118, 2470],
    [152, 2415],
  ],
  // #5 Canopy Oculus mossy glade trail
  [
    [1418, 955],
    [1438, 875],
    [1456, 790],
    [1448, 700],
  ],
  // #9 Cloud Sea Bay coastal meadow trail
  [
    [-1720, 95],
    [-1680, 25],
    [-1645, -52],
  ],
];

// Precompute wiggled polylines once so getTrailDistance and dirt ribbon geometry match 1:1
const WIGGLED_TRAIL_PATHS: readonly (readonly [number, number][])[] = TRAIL_PATHS.map((pathPts) => {
  const sampled: [number, number][] = [];
  for (let si = 0; si < pathPts.length - 1; si++) {
    const [ax, az] = pathPts[si];
    const [bx, bz] = pathPts[si + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(8, Math.ceil(segLen / 3.0));
    const nx = -(bz - az) / Math.max(segLen, 1e-4);
    const nz = (bx - ax) / Math.max(segLen, 1e-4);
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const wiggle = Math.sin(t * Math.PI * 2 + si * 1.7) * 1.1;
      sampled.push([ax + (bx - ax) * t + nx * wiggle, az + (bz - az) * t + nz * wiggle]);
    }
  }
  sampled.push(pathPts[pathPts.length - 1]);
  return sampled;
});

const TERRAIN_TILES_PER_AXIS = 4;
const TERRAIN_TILE_SIZE = (WORLD_BASIN_HALF_SIZE * 2) / TERRAIN_TILES_PER_AXIS; // 1500m
const TERRAIN_SEGMENTS = 56;
const TERRAIN_CELL_STEP = TERRAIN_TILE_SIZE / TERRAIN_SEGMENTS;

function sampleTerrainGridCorner(ix: number, iz: number, cache: Map<number, number>): number {
  const key = iz * 1024 + ix;
  let h = cache.get(key);
  if (h === undefined) {
    const wx = -WORLD_BASIN_HALF_SIZE + ix * TERRAIN_CELL_STEP;
    const wz = -WORLD_BASIN_HALF_SIZE + iz * TERRAIN_CELL_STEP;
    h = getTerrainHeight(wx, wz);
    cache.set(key, h);
  }
  return h;
}

// Barycentric interpolation matching AuroraBasinTerrain's 4x56 PlaneGeometry triangle diagonal (u + v <= 1)
function getTerrainMeshHeight(wx: number, wz: number, cache: Map<number, number>): number {
  const gx = (wx + WORLD_BASIN_HALF_SIZE) / TERRAIN_CELL_STEP;
  const gz = (wz + WORLD_BASIN_HALF_SIZE) / TERRAIN_CELL_STEP;
  const maxGrid = TERRAIN_TILES_PER_AXIS * TERRAIN_SEGMENTS;
  if (gx < 0 || gz < 0 || gx >= maxGrid || gz >= maxGrid) {
    return getTerrainHeight(wx, wz);
  }
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const u = gx - ix;
  const v = gz - iz;
  const h00 = sampleTerrainGridCorner(ix, iz, cache);
  const h10 = sampleTerrainGridCorner(ix + 1, iz, cache);
  const h01 = sampleTerrainGridCorner(ix, iz + 1, cache);
  const h11 = sampleTerrainGridCorner(ix + 1, iz + 1, cache);
  if (u + v <= 1.0) {
    return h00 + u * (h10 - h00) + v * (h01 - h00);
  }
  return h11 + (1.0 - u) * (h01 - h11) + (1.0 - v) * (h10 - h11);
}

interface TrailBounds {
  readonly pts: readonly [number, number][];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const TRAIL_BOUNDS: readonly TrailBounds[] = WIGGLED_TRAIL_PATHS.map((pts) => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { pts, minX, maxX, minZ, maxZ };
});

const TRAILS_GLOBAL_PAD = 3.0;
const TRAILS_GLOBAL_BOUNDS = TRAIL_BOUNDS.reduce(
  (acc, b) => ({
    minX: Math.min(acc.minX, b.minX - TRAILS_GLOBAL_PAD),
    maxX: Math.max(acc.maxX, b.maxX + TRAILS_GLOBAL_PAD),
    minZ: Math.min(acc.minZ, b.minZ - TRAILS_GLOBAL_PAD),
    maxZ: Math.max(acc.maxZ, b.maxZ + TRAILS_GLOBAL_PAD),
  }),
  { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
);

function distToSegmentSq2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return (px - ax) ** 2 + (pz - az) ** 2;
  const t = Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / lenSq, 0), 1);
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return (px - cx) ** 2 + (pz - cz) ** 2;
}

export function getTrailDistance(wx: number, wz: number): number {
  let minSq = Infinity;
  for (let pi = 0; pi < TRAIL_BOUNDS.length; pi++) {
    const b = TRAIL_BOUNDS[pi];
    const dxBox = wx < b.minX ? b.minX - wx : wx > b.maxX ? wx - b.maxX : 0;
    const dzBox = wz < b.minZ ? b.minZ - wz : wz > b.maxZ ? wz - b.maxZ : 0;
    if (dxBox * dxBox + dzBox * dzBox >= minSq) continue;

    const pts = b.pts;
    for (let si = 0; si < pts.length - 1; si++) {
      const [ax, az] = pts[si];
      const [bx, bz] = pts[si + 1];
      const dSq = distToSegmentSq2D(wx, wz, ax, az, bx, bz);
      if (dSq < minSq) minSq = dSq;
    }
  }
  return Math.sqrt(minSq);
}

function createDirtTrailsGeometry(): THREE.BufferGeometry {
  const ribbons: THREE.BufferGeometry[] = [];
  const halfWidth = 1.65;
  const terrainCache = new Map<number, number>();

  for (const sampled of WIGGLED_TRAIL_PATHS) {
    const positions: number[] = [];
    const uvs: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    let cumV = 0;

    for (let i = 0; i < sampled.length; i++) {
      const [px, pz] = sampled[i];
      const [prevX, prevZ] = sampled[Math.max(0, i - 1)];
      const [nextX, nextZ] = sampled[Math.min(sampled.length - 1, i + 1)];
      if (i > 0) cumV += Math.hypot(px - prevX, pz - prevZ) * 0.25;

      const tx = nextX - prevX;
      const tz = nextZ - prevZ;
      const tLen = Math.max(Math.hypot(tx, tz), 1e-4);
      const sideX = -tz / tLen;
      const sideZ = tx / tLen;

      const lx = px - sideX * halfWidth;
      const lz = pz - sideZ * halfWidth;
      const cx = px;
      const cz = pz;
      const rx = px + sideX * halfWidth;
      const rz = pz + sideZ * halfWidth;

      const ly = getTerrainMeshHeight(lx, lz, terrainCache) + 0.15;
      const cy = getTerrainMeshHeight(cx, cz, terrainCache) + 0.20;
      const ry = getTerrainMeshHeight(rx, rz, terrainCache) + 0.15;

      positions.push(lx, ly, lz, cx, cy, cz, rx, ry, rz);
      uvs.push(0.0, cumV, 0.5, cumV, 1.0, cumV);
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);

      if (i < sampled.length - 1) {
        const b = i * 3;
        const n = (i + 1) * 3;
        indices.push(b, b + 1, n, b + 1, n + 1, n);
        indices.push(b + 1, b + 2, n + 1, b + 2, n + 2, n + 1);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(indices);
    ribbons.push(g);
  }

  const merged = mergeGeometries(ribbons, false)!;
  ribbons.forEach((g) => g.dispose());
  return merged;
}

function hashSeed(i: number): number {
  let n = Math.imul(i + 1, 1664525) + 1013904223;
  n = (n ^ (n >>> 13)) | 0;
  return ((n * 1274126177) >>> 0) / 4294967295;
}

const TUFT_COUNTS: Record<QualityPreset, number> = {
  balanced: 6500,
  high: 9500,
  ultra: 16000,
};

const TUFT_RADII: Record<QualityPreset, number> = {
  balanced: 58,
  high: 72,
  ultra: 84,
};

function writeInstanceYRotScalePos(
  arr: Float32Array,
  idx: number,
  wx: number,
  wy: number,
  wz: number,
  yaw: number,
  sx: number,
  sy: number,
  sz: number
): void {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const o = idx * 16;
  arr[o] = c * sx;
  arr[o + 1] = 0;
  arr[o + 2] = -s * sx;
  arr[o + 3] = 0;
  arr[o + 4] = 0;
  arr[o + 5] = sy;
  arr[o + 6] = 0;
  arr[o + 7] = 0;
  arr[o + 8] = s * sz;
  arr[o + 9] = 0;
  arr[o + 10] = c * sz;
  arr[o + 11] = 0;
  arr[o + 12] = wx;
  arr[o + 13] = wy;
  arr[o + 14] = wz;
  arr[o + 15] = 1;
}

export interface MeadowSystemOptions {
  readonly grassAlbedoTex?: THREE.Texture;
}

export interface MeadowSystem {
  readonly group: THREE.Group;
  readonly update: (cameraPos: THREE.Vector3, time: number) => void;
  readonly setQuality: (preset: QualityPreset) => void;
  readonly dispose: () => void;
}

export function createMeadowSystem(
  initialPreset: QualityPreset,
  options?: MeadowSystemOptions
): MeadowSystem {
  const group = new THREE.Group();
  group.name = 'AuroraMeadowEcosystem';

  const uTime = uniform(0);
  const uCamPos = uniform(new THREE.Vector3(0, 28, 2650));
  const uFadeStart = uniform(TUFT_RADII[initialPreset] * 0.68);
  const uFadeEnd = uniform(TUFT_RADII[initialPreset] * 0.98);

  // Match terrainMaterial.ts natural alpine meadow palette so grass tufts melt seamlessly into terrain
  const grassAlbedoSample = options?.grassAlbedoTex
    ? texture(options.grassAlbedoTex, positionWorld.xz.mul(0.036)).xyz.mul(float(1.42))
    : vec3(float(0.115), float(0.165), float(0.024)).mul(float(1.42));

  const macroWave = sin(positionWorld.x.mul(0.0045).add(sin(positionWorld.z.mul(0.004)).mul(2.1)))
    .mul(0.5)
    .add(0.5);
  const macroHue = sin(positionWorld.x.mul(0.0028).add(sin(positionWorld.z.mul(0.0031)).mul(1.8)))
    .mul(0.5)
    .add(0.5);
  const forestNoise = sin(positionWorld.x.mul(0.09).add(positionWorld.z.mul(0.07)))
    .mul(0.15)
    .add(0.95);
  const deepMoss = color(0x44602e);
  const sunlitMeadow = color(0x6f893f);
  const dryRidgeGrass = color(0x948d52);
  const grassTone = mix(mix(deepMoss, sunlitMeadow, macroWave), dryRidgeGrass, macroHue.mul(0.38));
  const groundLush = grassAlbedoSample.mul(forestNoise).mul(grassTone).mul(float(1.65));

  // TSL multi-octave rolling wind vertex displacement + smooth radial height taper (WebGPU + WebGL2 safe)
  const grassMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const windOffset = Fn(() => {
    const h = uv().y;
    const h2 = h.mul(h);
    const t = uTime;
    const camDist = positionWorld.xz.distance(uCamPos.xz);
    const distScale = smoothstep(uFadeEnd, uFadeStart, camDist);
    const gust = sin(positionWorld.x.mul(0.042).add(positionWorld.z.mul(0.031)).add(t.mul(1.85)));
    const ripple = sin(positionWorld.x.mul(0.16).sub(t.mul(3.1)).add(positionWorld.z.mul(0.12))).mul(0.32);
    const sway = gust.add(ripple).mul(0.34).mul(h2).mul(distScale);
    return vec3(
      positionLocal.x.add(sway),
      positionLocal.y.mul(distScale),
      positionLocal.z.add(sway.mul(0.55))
    );
  });

  const cloudSun = sampleCloudShadow(positionWorld.xz);
  const contactAo = sampleContactDarkening(positionWorld.xz);
  const shadedGround = groundLush.mul(cloudSun).mul(contactAo);
  const tipTint = mix(shadedGround.mul(1.24), color(0xa5aa58).mul(cloudSun).mul(contactAo), macroHue.mul(0.28));

  grassMat.positionNode = windOffset();
  grassMat.colorNode = mix(shadedGround.mul(0.76), tipTint, uv().y.max(0.001).pow(0.75));

  // Alpine wildflower cluster (lupine cobalt-lavender, buttercup gold, crisp white daisy)
  const flowerMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  flowerMat.positionNode = windOffset();
  const petalMask = smoothstep(0.52, 0.65, uv().y);
  const petalTone = sin(positionWorld.x.mul(0.14).add(positionWorld.z.mul(0.17))).mul(0.5).add(0.5);
  const petalSpecies = sin(positionWorld.x.mul(0.41).sub(positionWorld.z.mul(0.33))).mul(0.5).add(0.5);
  const lupineCol = mix(color(0x5261b8), color(0x8890dc), petalTone);
  const daisyOrGold = mix(color(0xf0ece0), color(0xe4c654), petalTone);
  const petalCol = mix(lupineCol, daisyOrGold, smoothstep(0.62, 0.78, petalSpecies));
  flowerMat.colorNode = mix(shadedGround.mul(0.84), petalCol.mul(cloudSun).mul(contactAo), petalMask);

  // Subtle pale dusty-tan dirt footpath ribbon material (1 draw call)
  const trailMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.94,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const trailNoise = sin(positionWorld.x.mul(0.85).add(positionWorld.z.mul(0.65)))
    .mul(sin(positionWorld.z.mul(1.15).sub(positionWorld.x.mul(0.55))))
    .mul(0.5)
    .add(0.5);
  trailMat.colorNode = mix(color(0xb39a74), color(0xd0b991), trailNoise).mul(cloudSun).mul(contactAo);
  const edgeDist = abs(uv().x.mul(2.0).sub(1.0));
  const edgeFeather = float(1.0).sub(smoothstep(0.38, 0.96, edgeDist.add(trailNoise.mul(0.14).sub(0.07))));
  trailMat.opacityNode = edgeFeather.mul(0.92);

  const maxTufts = TUFT_COUNTS.ultra;
  const maxFlowers = 2400;
  const tuftGeom = createGrassTuftGeometry();
  const flowerGeom = createWildflowerGeometry();
  const trailGeom = createDirtTrailsGeometry();

  const grassMesh = new THREE.InstancedMesh(tuftGeom, grassMat, maxTufts);
  grassMesh.frustumCulled = false;
  grassMesh.receiveShadow = initialPreset === 'ultra';
  grassMesh.castShadow = false;
  grassMesh.name = 'InstancedMeadowGrass';

  const flowerMesh = new THREE.InstancedMesh(flowerGeom, flowerMat, maxFlowers);
  flowerMesh.frustumCulled = false;
  flowerMesh.receiveShadow = false;
  flowerMesh.castShadow = false;
  flowerMesh.name = 'InstancedWildflowers';

  const trailMesh = new THREE.Mesh(trailGeom, trailMat);
  trailMesh.receiveShadow = true;
  trailMesh.castShadow = false;
  trailMesh.name = 'MeadowDirtTrails';

  group.add(trailMesh, grassMesh, flowerMesh);

  let activePreset: QualityPreset = initialPreset;
  let lastSnapX = Infinity;
  let lastSnapZ = Infinity;
  let prevCamX = Infinity;
  let prevCamZ = Infinity;
  let lastScatterTime = -10;
  const grassMatArr = grassMesh.instanceMatrix.array as Float32Array;
  const flowerMatArr = flowerMesh.instanceMatrix.array as Float32Array;

  const scatterAround = (cx: number, cz: number) => {
    const targetTufts = TUFT_COUNTS[activePreset];
    const radius = TUFT_RADII[activePreset];

    let grassWritten = 0;
    let flowerWritten = 0;
    const isNearSpawnMeadow = Math.hypot(cx, cz - 2600) < 520;
    const gMinX = TRAILS_GLOBAL_BOUNDS.minX;
    const gMaxX = TRAILS_GLOBAL_BOUNDS.maxX;
    const gMinZ = TRAILS_GLOBAL_BOUNDS.minZ;
    const gMaxZ = TRAILS_GLOBAL_BOUNDS.maxZ;

    for (let i = 0; i < targetTufts; i++) {
      const r1 = hashSeed(i * 3 + 1);
      const r2 = hashSeed(i * 3 + 2);
      const r3 = hashSeed(i * 3 + 3);
      const dist = Math.pow(r1, 0.72) * radius;
      const angle = r2 * Math.PI * 2;
      const wx = cx + Math.cos(angle) * dist;
      const wz = cz + Math.sin(angle) * dist;

      const trailDist =
        wx >= gMinX && wx <= gMaxX && wz >= gMinZ && wz <= gMaxZ ? getTrailDistance(wx, wz) : 999;
      if (trailDist < 1.35) continue;

      const wy = getTerrainHeight(wx, wz);
      if (wy > 225 || wy < 1.2) continue;
      const waterY = getWaterSurfaceHeight(wx, wz);
      if (waterY !== null && wy <= waterY + 0.6) continue;

      const hx = getTerrainHeight(wx + 3.0, wz) - wy;
      const hz = getTerrainHeight(wx, wz + 3.0) - wy;
      if (hx * hx + hz * hz > 7.5) continue;

      const trailTaper = trailDist < 2.4 ? 0.38 + 0.62 * ((trailDist - 1.35) / 1.05) : 1.0;
      const scale = 0.72 + r3 * 0.68;
      const sy = scale * (0.85 + r1 * 0.42) * trailTaper;
      const yaw = r3 * Math.PI * 2;

      const driftWave = Math.sin(wx * 0.045) * Math.cos(wz * 0.04 + 0.8);
      const inFlowerZone =
        isNearSpawnMeadow &&
        flowerWritten < maxFlowers &&
        trailDist >= 1.5 &&
        r3 > 0.74 &&
        driftWave > -0.05 &&
        Math.hypot(wx, wz - 2600) < 390;

      if (inFlowerZone) {
        writeInstanceYRotScalePos(flowerMatArr, flowerWritten++, wx, wy - 0.08, wz, yaw, scale, sy, scale);
      } else {
        writeInstanceYRotScalePos(grassMatArr, grassWritten++, wx, wy - 0.08, wz, yaw, scale, sy, scale);
      }
    }

    grassMesh.count = grassWritten;
    grassMesh.instanceMatrix.needsUpdate = true;
    flowerMesh.count = flowerWritten;
    flowerMesh.instanceMatrix.needsUpdate = true;
  };

  const update = (cameraPos: THREE.Vector3, time: number) => {
    const safeTime = Number.isFinite(time) ? time : 0;
    uTime.value = safeTime;
    if (Number.isFinite(cameraPos.x) && Number.isFinite(cameraPos.z)) {
      uCamPos.value.copy(cameraPos);
    }

    const frameDistSq =
      Number.isFinite(prevCamX)
        ? (cameraPos.x - prevCamX) ** 2 + (cameraPos.z - prevCamZ) ** 2
        : 0;
    prevCamX = cameraPos.x;
    prevCamZ = cameraPos.z;

    const groundBelow = getTerrainHeight(cameraPos.x, cameraPos.z);
    const agl = cameraPos.y - groundBelow;
    const visible = agl < 115;
    group.visible = visible;
    if (!visible) return;

    if (frameDistSq > 36 && Number.isFinite(lastSnapX)) return;
    if (safeTime - lastScatterTime < 0.45 && Number.isFinite(lastSnapX)) return;

    const snapStep = 34;
    const sx = Math.round(cameraPos.x / snapStep) * snapStep;
    const sz = Math.round(cameraPos.z / snapStep) * snapStep;
    if (sx !== lastSnapX || sz !== lastSnapZ) {
      lastSnapX = sx;
      lastSnapZ = sz;
      lastScatterTime = safeTime;
      scatterAround(sx, sz);
    }
  };

  const setQuality = (preset: QualityPreset) => {
    if (preset === activePreset) return;
    activePreset = preset;
    uFadeStart.value = TUFT_RADII[preset] * 0.68;
    uFadeEnd.value = TUFT_RADII[preset] * 0.98;
    grassMesh.receiveShadow = preset === 'ultra';
    if (Number.isFinite(lastSnapX)) {
      scatterAround(lastSnapX, lastSnapZ);
    }
  };

  const dispose = () => {
    grassMesh.dispose();
    flowerMesh.dispose();
    tuftGeom.dispose();
    flowerGeom.dispose();
    trailGeom.dispose();
    grassMat.dispose();
    flowerMat.dispose();
    trailMat.dispose();
  };

  return { group, update, setQuality, dispose };
}
