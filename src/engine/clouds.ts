import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  cos,
  float,
  mix,
  positionGeometry,
  positionWorld,
  screenUV,
  select,
  sin,
  smoothstep,
  spritesheetUV,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { createProceduralFallbackTexture, type LoadedCloudAtlasMaps } from '../assets/registry';
import { getTerrainHeight } from '../world/terrain';
import type { LandmarkId, QualityPreset, Vec3 } from '../types/world';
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

// Shared uniforms + TSL helper for M5 rolling terrain/water cloud shadows
export const cloudShadowUniforms = {
  uCloudTime: uniform(0),
  uCloudSunDir: uniform(new THREE.Vector3(0.3, 0.75, 0.5).normalize()),
  uCloudDriftOffset: uniform(new THREE.Vector2(0, 0)),
  uCloudShadowStrength: uniform(1.0),
};

export const sampleCloudShadow = Fn(([worldXZ]: [typeof positionWorld.xz]) => {
  const sunY = cloudShadowUniforms.uCloudSunDir.y.max(0.25);
  const projXZ = worldXZ
    .sub(cloudShadowUniforms.uCloudSunDir.xz.mul(float(260.0).div(sunY)))
    .add(cloudShadowUniforms.uCloudDriftOffset);

  const p = projXZ.mul(0.0021);
  const w1 = sin(p.x.mul(1.7).add(cos(p.y.mul(1.3)).mul(1.1))).mul(
    cos(p.y.mul(1.55).sub(sin(p.x.mul(0.95)).mul(0.85)))
  );
  const w2 = sin(p.x.mul(3.8).sub(p.y.mul(2.9))).mul(0.42);
  const cloudCover = smoothstep(0.12, 0.78, w1.mul(0.66).add(w2).mul(0.5).add(0.5));
  return mix(float(1.0), float(0.44), cloudCover.mul(cloudShadowUniforms.uCloudShadowStrength));
});

// Precomputed seamless 3D fractal tri-noise texture preserved for contract compatibility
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

  const texture3 = new THREE.Data3DTexture(data, size, size, size);
  texture3.format = THREE.RedFormat;
  texture3.type = THREE.UnsignedByteType;
  texture3.minFilter = THREE.LinearFilter;
  texture3.magFilter = THREE.LinearFilter;
  texture3.wrapS = THREE.RepeatWrapping;
  texture3.wrapT = THREE.RepeatWrapping;
  texture3.wrapR = THREE.RepeatWrapping;
  texture3.unpackAlignment = 1;
  texture3.needsUpdate = true;
  return texture3;
}

interface BillowSpec {
  cx: number;
  cy: number;
  cz: number;
  scale: number;
  roll: number;
  tile: number;
  aspectY: number;
  opacity: number;
  pivotX: number;
  pivotY: number;
  pivotZ: number;
  swirlSpeed: number;
  groundY: number;
}

const QUALITY_CLOUD_COUNTS: Record<QualityPreset, number> = {
  balanced: 1500,
  high: 1680,
  ultra: 1960,
};

const MAX_CLOUD_INSTANCES = 2040;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleCloudFloorHeight(cx: number, cz: number, scale: number): number {
  const r = Math.min(scale * 0.42, 36);
  return Math.max(
    0,
    getTerrainHeight(cx, cz),
    getTerrainHeight(cx + r, cz),
    getTerrainHeight(cx - r, cz),
    getTerrainHeight(cx, cz + r),
    getTerrainHeight(cx, cz - r)
  );
}

function buildAllFormationBillows(): BillowSpec[] {
  const rng = mulberry32(20261128);
  const randRange = (lo: number, hi: number) => lo + rng() * (hi - lo);
  const randInt = (lo: number, hiExclusive: number) =>
    Math.min(hiExclusive - 1, Math.floor(lo + rng() * (hiExclusive - lo)));

  const perFormation: BillowSpec[][] = [];

  // 1. #1 Genesis Ring Rim Clouds (240 puffs) — fluffy cumulus hugging lower-inner rim of 7 rings, keeping |x|<155 flight corridor clear
  {
    const list: BillowSpec[] = [];
    for (let i = 0; i < 240; i++) {
      const ringIdx = i % 7;
      const zBase = 2100 - ringIdx * 125;
      const ringR = (325 - ringIdx * 15) * 0.88;
      const cy = 195 + ringIdx * 7;
      const side = i % 2 === 0 ? 1 : -1;
      // Lower-side arc outside the central starship corridor (|x| >= 158)
      const ang = randRange(0.08 * Math.PI, 0.40 * Math.PI);
      const radialJitter = randRange(0.86, 1.06);
      const px = side * Math.max(Math.cos(ang) * ringR * radialJitter, 162);
      const scale = randRange(54, 96) - ringIdx * 2.0;
      const aspectY = randRange(0.76, 1.05);
      const pz = zBase + randRange(-38, 38);
      const groundY = sampleCloudFloorHeight(px, pz, scale);
      const py = Math.max(
        cy - Math.sin(ang) * ringR * 0.66 + randRange(-18, 34),
        groundY + scale * aspectY * 0.4 + 4
      );
      list.push({
        cx: px,
        cy: py,
        cz: pz,
        scale,
        roll: randRange(-0.45, 0.45),
        tile: i % 5 === 0 ? randInt(12, 16) : randInt(0, 12),
        aspectY,
        opacity: randRange(0.68, 0.88),
        pivotX: 0,
        pivotY: cy,
        pivotZ: zBase,
        swirlSpeed: 0,
        groundY,
      });
    }
    perFormation.push(list);
  }

  // 2. #2 Cloudgate Toroidal Sky Portal (270 puffs) — swirling cumulus ring around [-1750, 390, -1775], rotY = -0.35, open blue sky portal r >= 150
  {
    const list: BillowSpec[] = [];
    const center: Vec3 = [-1750, 390, -1775];
    const cosY = Math.cos(-0.35);
    const sinY = Math.sin(-0.35);
    for (let i = 0; i < 270; i++) {
      const theta = (i / 270) * Math.PI * 2 + randRange(-0.08, 0.08);
      const majorR = randRange(248, 318);
      const lx = Math.cos(theta) * majorR + randRange(-42, 42);
      const ly = Math.sin(theta) * majorR * 0.92 + randRange(-36, 46);
      const lz = randRange(-72, 72);
      const wx = center[0] + lx * cosY + lz * sinY;
      const wy = center[1] + ly;
      const wz = center[2] - lx * sinY + lz * cosY;
      const isCrown = Math.sin(theta) > 0.2;
      const groundY = Math.max(0, getTerrainHeight(wx, wz) - 10);
      list.push({
        cx: wx,
        cy: wy,
        cz: wz,
        scale: isCrown ? randRange(78, 134) : randRange(64, 112),
        roll: randRange(-0.55, 0.55),
        tile: isCrown ? randInt(0, 6) : randInt(6, 14),
        aspectY: isCrown ? randRange(0.95, 1.22) : randRange(0.78, 1.04),
        opacity: randRange(0.74, 0.92),
        pivotX: center[0],
        pivotY: center[1],
        pivotZ: center[2],
        swirlSpeed: 0.016,
        groundY,
      });
    }
    perFormation.push(list);
  }

  // 3. #3 Skywell Spiral Vortex Tunnel (270 puffs) — rising helical cloud funnel around [0, 415, 345], open sky tunnel r >= 135
  {
    const list: BillowSpec[] = [];
    const pivot: Vec3 = [0, 415, 345];
    for (let i = 0; i < 270; i++) {
      const u = i / 269;
      const theta = u * Math.PI * 6.5 + randRange(-0.22, 0.22);
      const funnelR = 195 + u * 135 + randRange(-28, 36);
      const py = 258 + u * 405 + randRange(-26, 26);
      const px = pivot[0] + Math.cos(theta) * funnelR;
      const pz = pivot[2] - u * 55 + Math.sin(theta) * funnelR;
      list.push({
        cx: px,
        cy: py,
        cz: pz,
        scale: randRange(66, 122),
        roll: randRange(-0.6, 0.6),
        tile: u > 0.72 ? randInt(0, 6) : randInt(4, 15),
        aspectY: randRange(0.78, 1.1),
        opacity: randRange(0.72, 0.92),
        pivotX: pivot[0],
        pivotY: pivot[1],
        pivotZ: pivot[2],
        swirlSpeed: -0.022,
        groundY: -1000,
      });
    }
    perFormation.push(list);
  }

  // 4. #6 Horizon Ring Cloud Cascade (340 puffs) — colossal diagonal cumulus avalanche pouring from 14km Horizon Ring mouth right of basalt mesa
  {
    const list: BillowSpec[] = [];
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1150, 3920, -7150),
      new THREE.Vector3(-40, 2740, -5950),
      new THREE.Vector3(760, 1500, -4750),
      new THREE.Vector3(1140, 460, -3650),
    ]);
    for (let i = 0; i < 340; i++) {
      const t = Math.min(Math.max(i / 339 + randRange(-0.02, 0.02), 0), 1);
      const pt = curve.getPoint(t);
      const spread = 500 + t * 210;
      const ang = randRange(0, Math.PI * 2);
      const rad = Math.sqrt(rng()) * spread;
      const cx = pt.x + Math.cos(ang) * rad * 1.15;
      const cz = pt.z + randRange(-250, 250);
      const scale = randRange(295, 575) * (1.14 - t * 0.22);
      const aspectY = randRange(0.82, 1.16);
      const groundY = sampleCloudFloorHeight(cx, cz, scale);
      const cy = Math.max(
        pt.y + Math.sin(ang) * rad * 0.65 + randRange(-85, 115),
        groundY + scale * aspectY * 0.42 + 12
      );
      list.push({
        cx,
        cy,
        cz,
        scale,
        roll: randRange(-0.5, 0.5),
        tile: t < 0.25 ? randInt(0, 8) : randInt(0, 14),
        aspectY,
        opacity: randRange(0.78, 0.96),
        pivotX: pt.x,
        pivotY: pt.y,
        pivotZ: pt.z,
        swirlSpeed: 0.004,
        groundY,
      });
    }
    perFormation.push(list);
  }

  // 5. #7 Crown Spire Mushroom & Halo Ring (250 puffs) — summit skirt + central stem + wide swirling halo ring
  {
    const list: BillowSpec[] = [];
    const base: Vec3 = [1850, 0, -1640];
    // Summit skirt (60)
    for (let i = 0; i < 60; i++) {
      const a = randRange(0, Math.PI * 2);
      const r = randRange(135, 225);
      list.push({
        cx: base[0] + Math.cos(a) * r,
        cy: randRange(335, 445),
        cz: base[2] + Math.sin(a) * r,
        scale: randRange(76, 124),
        roll: randRange(-0.4, 0.4),
        tile: randInt(6, 16),
        aspectY: randRange(0.72, 0.96),
        opacity: randRange(0.68, 0.9),
        pivotX: base[0],
        pivotY: 400,
        pivotZ: base[2],
        swirlSpeed: 0.01,
        groundY: -1000,
      });
    }
    // Central convective stem (70)
    for (let i = 0; i < 70; i++) {
      const u = i / 69;
      const a = randRange(0, Math.PI * 2);
      const r = randRange(35, 118) * (1.1 - u * 0.35);
      list.push({
        cx: base[0] + Math.cos(a) * r,
        cy: 445 + u * 285 + randRange(-18, 18),
        cz: base[2] + Math.sin(a) * r,
        scale: randRange(84, 138),
        roll: randRange(-0.35, 0.35),
        tile: randInt(0, 6),
        aspectY: randRange(0.95, 1.25),
        opacity: randRange(0.8, 0.95),
        pivotX: base[0],
        pivotY: 600,
        pivotZ: base[2],
        swirlSpeed: 0.015,
        groundY: -1000,
      });
    }
    // Horizontal halo ring (120)
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2 + randRange(-0.08, 0.08);
      const r = randRange(265, 455);
      list.push({
        cx: base[0] + Math.cos(a) * r,
        cy: randRange(760, 845),
        cz: base[2] + Math.sin(a) * r,
        scale: randRange(92, 152),
        roll: randRange(-0.5, 0.5),
        tile: randInt(2, 14),
        aspectY: randRange(0.68, 0.92),
        opacity: randRange(0.76, 0.94),
        pivotX: base[0],
        pivotY: 795,
        pivotZ: base[2],
        swirlSpeed: -0.016,
        groundY: -1000,
      });
    }
    perFormation.push(list);
  }

  // 6. #8 Aurora Citadel Updraft Plume (220 puffs) — central updraft pillar under saucer + crater rim spill + upper tufts
  {
    const list: BillowSpec[] = [];
    const base: Vec3 = [0, 0, -1600];
    for (let i = 0; i < 220; i++) {
      if (i < 110) {
        // Updraft pillar under saucer
        const a = randRange(0, Math.PI * 2);
        const r = randRange(85, 210);
        const cx = base[0] + Math.cos(a) * r;
        const cz = base[2] + Math.sin(a) * r;
        const scale = randRange(78, 132);
        const aspectY = randRange(0.86, 1.14);
        const groundY = sampleCloudFloorHeight(cx, cz, scale);
        const cy = Math.max(randRange(195, 345), groundY + scale * aspectY * 0.42 + 6);
        list.push({
          cx,
          cy,
          cz,
          scale,
          roll: randRange(-0.4, 0.4),
          tile: randInt(0, 10),
          aspectY,
          opacity: randRange(0.74, 0.92),
          pivotX: base[0],
          pivotY: 260,
          pivotZ: base[2],
          swirlSpeed: 0.022,
          groundY,
        });
      } else if (i < 185) {
        // Crater rim spill
        const a = randRange(0, Math.PI * 2);
        const r = randRange(215, 345);
        const cx = base[0] + Math.cos(a) * r;
        const cz = base[2] + Math.sin(a) * r;
        const scale = randRange(74, 126);
        const aspectY = randRange(0.72, 0.95);
        const groundY = sampleCloudFloorHeight(cx, cz, scale);
        const cy = Math.max(randRange(188, 255), groundY + scale * aspectY * 0.42 + 6);
        list.push({
          cx,
          cy,
          cz,
          scale,
          roll: randRange(-0.5, 0.5),
          tile: randInt(6, 16),
          aspectY,
          opacity: randRange(0.7, 0.9),
          pivotX: base[0],
          pivotY: 215,
          pivotZ: base[2],
          swirlSpeed: 0.014,
          groundY,
        });
      } else {
        // Upper rim tufts above saucer (keeping central spire visible)
        const a = randRange(0, Math.PI * 2);
        const r = randRange(110, 235);
        list.push({
          cx: base[0] + Math.cos(a) * r,
          cy: randRange(435, 495),
          cz: base[2] + Math.sin(a) * r,
          scale: randRange(58, 96),
          roll: randRange(-0.5, 0.5),
          tile: randInt(10, 16),
          aspectY: randRange(0.75, 0.98),
          opacity: randRange(0.65, 0.86),
          pivotX: base[0],
          pivotY: 460,
          pivotZ: base[2],
          swirlSpeed: -0.012,
          groundY: -1000,
        });
      }
    }
    perFormation.push(list);
  }

  // 7. #9 Cloud Sea Surging Wave (250 puffs) — sweeping curved cloud wave rolling down from upper overhang onto bay flank
  {
    const list: BillowSpec[] = [];
    const waveCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-2480, 275, -630),
      new THREE.Vector3(-2370, 180, -450),
      new THREE.Vector3(-2260, 108, -320),
      new THREE.Vector3(-2140, 58, -220),
    ]);
    for (let i = 0; i < 250; i++) {
      const t = Math.min(Math.max(i / 249 + randRange(-0.03, 0.03), 0), 1);
      const pt = waveCurve.getPoint(t);
      const arcAngle = randRange(-0.85, 0.95);
      const arcRad = randRange(22, 135);
      const cx = pt.x + Math.cos(arcAngle) * arcRad * 0.85;
      const cz = pt.z + Math.sin(arcAngle) * arcRad;
      const scale = randRange(52, 98);
      const aspectY = randRange(0.74, 1.02);
      const groundY = sampleCloudFloorHeight(cx, cz, scale);
      const cy = Math.max(pt.y + randRange(-16, 48), groundY + scale * aspectY * 0.44 + 6);
      list.push({
        cx,
        cy,
        cz,
        scale,
        roll: randRange(-0.55, 0.55),
        tile: t > 0.7 ? randInt(10, 16) : randInt(2, 13),
        aspectY,
        opacity: randRange(0.72, 0.9),
        pivotX: -2320,
        pivotY: 135,
        pivotZ: -390,
        swirlSpeed: 0.008,
        groundY,
      });
    }
    perFormation.push(list);
  }

  // 8. #11 Window Monolith Cloud Avalanche (200 puffs) — dense cumulus plume pouring down left flank keeping rock window clear
  {
    const list: BillowSpec[] = [];
    const avalCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1665, 390, -245),
      new THREE.Vector3(1612, 272, -210),
      new THREE.Vector3(1555, 172, -160),
      new THREE.Vector3(1495, 118, -98),
    ]);
    for (let i = 0; i < 200; i++) {
      const t = Math.min(Math.max(i / 199 + randRange(-0.03, 0.03), 0), 1);
      const pt = avalCurve.getPoint(t);
      const cx = pt.x + randRange(-54, 42);
      const cz = pt.z + randRange(-48, 48);
      const scale = randRange(46, 86);
      const aspectY = randRange(0.8, 1.08);
      const groundY = sampleCloudFloorHeight(cx, cz, scale);
      const cy = Math.max(pt.y + randRange(-22, 42), groundY + scale * aspectY * 0.44 + 6);
      list.push({
        cx,
        cy,
        cz,
        scale,
        roll: randRange(-0.5, 0.5),
        tile: t < 0.3 ? randInt(0, 8) : randInt(4, 16),
        aspectY,
        opacity: randRange(0.74, 0.92),
        pivotX: pt.x,
        pivotY: pt.y,
        pivotZ: pt.z,
        swirlSpeed: 0.006,
        groundY,
      });
    }
    perFormation.push(list);
  }

  // Deterministically shuffle within each formation before round-robin interleaving so
  // balanced/high/ultra presets all sample the full vertical/spatial span of every formation.
  for (const list of perFormation) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
  }

  // Round-robin interleave across all 8 formations so every quality preset keeps all 8 formations populated
  const interleaved: BillowSpec[] = [];
  const cursors = perFormation.map(() => 0);
  while (interleaved.length < MAX_CLOUD_INSTANCES) {
    let pushedAny = false;
    for (let f = 0; f < perFormation.length; f++) {
      const idx = cursors[f];
      if (idx < perFormation[f].length) {
        interleaved.push(perFormation[f][idx]);
        cursors[f] = idx + 1;
        pushedAny = true;
      }
    }
    if (!pushedAny) break;
  }
  return interleaved;
}

export interface VolumetricCloudSystem {
  readonly noise3DTexture: THREE.Data3DTexture;
  readonly formationsGroup: THREE.Group;
  readonly instancedMesh: THREE.InstancedMesh;
  readonly createCompositeNode: CloudCompositeBuilder;
  readonly update: (
    camera: THREE.PerspectiveCamera,
    time: number,
    sunDir: THREE.Vector3,
    skyPhase: number
  ) => void;
  readonly setQuality: (preset: QualityPreset) => void;
  readonly dispose: () => void;
}

export function createVolumetricCloudSystem(
  initialPreset: QualityPreset,
  atlasMaps?: LoadedCloudAtlasMaps
): VolumetricCloudSystem {
  const noise3DTexture = createNoise3DTexture(64);
  const ownsAtlasTextures = !atlasMaps;
  const resolvedAtlas: LoadedCloudAtlasMaps = atlasMaps ?? {
    lightA: createProceduralFallbackTexture('cloud_light', 128),
    lightB: createProceduralFallbackTexture('cloud_light', 128),
    alphaThickness: createProceduralFallbackTexture('cloud_alpha', 128),
  };

  const uTime = uniform(0);
  const uSunDir = uniform(new THREE.Vector3(0.3, 0.75, 0.5).normalize());
  const uLitColor = uniform(new THREE.Color(0xffffff));
  const uShadowColor = uniform(new THREE.Color(0x7c9ec7));
  const uSilverColor = uniform(new THREE.Color(0xfff5de));
  const uHazeColor = uniform(new THREE.Color(0x9ac6ed));

  const billows = buildAllFormationBillows();
  const quadGeom = new THREE.PlaneGeometry(2, 2);

  const centerArr = new Float32Array(billows.length * 4);
  const paramsArr = new Float32Array(billows.length * 4);
  const motionArr = new Float32Array(billows.length * 4);
  const groundArr = new Float32Array(billows.length);

  for (let i = 0; i < billows.length; i++) {
    const b = billows[i];
    const o = i * 4;
    centerArr[o] = b.cx;
    centerArr[o + 1] = b.cy;
    centerArr[o + 2] = b.cz;
    centerArr[o + 3] = b.scale;

    paramsArr[o] = b.roll;
    paramsArr[o + 1] = b.tile;
    paramsArr[o + 2] = b.aspectY;
    paramsArr[o + 3] = b.opacity;

    motionArr[o] = b.pivotX;
    motionArr[o + 1] = b.pivotY;
    motionArr[o + 2] = b.pivotZ;
    motionArr[o + 3] = b.swirlSpeed;

    groundArr[i] = b.groundY;
  }

  quadGeom.setAttribute('aCloudCenter', new THREE.InstancedBufferAttribute(centerArr, 4));
  quadGeom.setAttribute('aCloudParams', new THREE.InstancedBufferAttribute(paramsArr, 4));
  quadGeom.setAttribute('aCloudMotion', new THREE.InstancedBufferAttribute(motionArr, 4));
  quadGeom.setAttribute('aCloudGround', new THREE.InstancedBufferAttribute(groundArr, 1));

  const cloudMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.FrontSide,
  });

  // Explicit cameraWorldMatrix billboarding + InstancedBufferAttribute (WebGPU + WebGL2 safe)
  const centerAttr = attribute('aCloudCenter', 'vec4');
  const paramsAttr = attribute('aCloudParams', 'vec4');
  const motionAttr = attribute('aCloudMotion', 'vec4');
  const groundAttr = attribute('aCloudGround', 'float');

  const angle = uTime.mul(motionAttr.w);
  const ca = cos(angle);
  const sa = sin(angle);
  const rel = centerAttr.xyz.sub(motionAttr.xyz);
  const rotatedCenter = motionAttr.xyz.add(
    vec3(rel.x.mul(ca).sub(rel.z.mul(sa)), rel.y, rel.x.mul(sa).add(rel.z.mul(ca)))
  );

  const camRight = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz.normalize();
  const camUp = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz.normalize();
  const camFwd = cameraWorldMatrix.mul(vec4(0, 0, 1, 0)).xyz.normalize();
  const cr = cos(paramsAttr.x);
  const sr = sin(paramsAttr.x);
  const billboardRight = camRight.mul(cr).add(camUp.mul(sr));
  const billboardUp = camUp.mul(cr).sub(camRight.mul(sr));

  // Collapse behind-camera billboards to zero-area triangles before rasterization (50-65% overdraw savings)
  const toCenter = rotatedCenter.sub(cameraPosition);
  const viewZ = toCenter.dot(camFwd);
  const visibleScale = select(viewZ.greaterThan(centerAttr.w.mul(1.25)), float(0.0), float(1.0));

  const worldVert = rotatedCenter
    .add(billboardRight.mul(positionGeometry.x).mul(centerAttr.w).mul(visibleScale))
    .add(billboardUp.mul(positionGeometry.y).mul(centerAttr.w).mul(paramsAttr.z).mul(visibleScale));

  const macroSpan = centerAttr.w.mul(2.2).max(90.0);
  const vMacroHeight = worldVert.y.sub(motionAttr.y).div(macroSpan).toVarying('vCloudMacroHeight');
  const vWorldPos = worldVert.toVarying('vCloudWorldPos');
  const vBillboardRight = billboardRight.toVarying('vCloudRight');
  const vBillboardUp = billboardUp.toVarying('vCloudUp');
  const vBillboardFwd = camFwd.toVarying('vCloudFwd');
  const vGroundY = groundAttr.toVarying('vCloudGroundY');

  cloudMat.positionNode = worldVert;

  const cloudSample = Fn(() => {
    const atlasUv = spritesheetUV(vec2(4, 4), uv(), paramsAttr.y);
    const la = texture(resolvedAtlas.lightA, atlasUv).xyz;
    const lb = texture(resolvedAtlas.lightB, atlasUv).xyz;
    const alphaPack = texture(resolvedAtlas.alphaThickness, atlasUv);

    const rawAlpha = alphaPack.r;
    const thickness = alphaPack.g;
    const detail = alphaPack.b;

    // 3-octave world-space turbulent FBM erodes spherical fringes into ragged wispy cumulus filaments (0 extra fetches)
    const wp = vWorldPos.mul(0.012).add(vec3(uTime.mul(0.018), float(0.0), uTime.mul(0.008)));
    const n1 = sin(wp.x.mul(1.7).add(cos(wp.z.mul(1.4)).mul(1.2))).mul(
      cos(wp.y.mul(2.1).sub(sin(wp.x.mul(1.1))))
    );
    const wp2 = vWorldPos.mul(0.031);
    const n2 = sin(wp2.x.mul(2.3).sub(wp2.y.mul(1.9)).add(cos(wp2.z.mul(2.7)))).mul(0.5);
    const wp3 = vWorldPos.mul(0.068);
    const n3 = cos(wp3.x.add(wp3.z.mul(1.6)).sub(wp3.y.mul(2.2))).mul(0.25);
    const turb = n1.add(n2).add(n3).mul(0.28).add(0.5);

    const edgeMask = float(1.0).sub(thickness.mul(0.68));
    const wispyRawAlpha = rawAlpha.sub(edgeMask.mul(turb.sub(0.32).max(0.0)).mul(0.52)).max(0.0);

    // 6-point directional illumination against uSunDir blended with macro formation height gradient
    const sunX = uSunDir.dot(vBillboardRight);
    const sunY = uSunDir.dot(vBillboardUp);
    const sunZ = uSunDir.dot(vBillboardFwd);

    const lx = mix(la.g, la.r, smoothstep(-0.02, 0.02, sunX));
    const ly = mix(lb.r, la.b, smoothstep(-0.02, 0.02, sunY));
    const lz = mix(lb.b, lb.g, smoothstep(-0.02, 0.02, sunZ));

    const directLight = lx.mul(sunX.mul(sunX)).add(ly.mul(sunY.mul(sunY))).add(lz.mul(sunZ.mul(sunZ)));
    const macroTop = smoothstep(-0.85, 0.85, vMacroHeight);
    const multiScatter = directLight.mul(0.56).add(0.14);
    const crownLift = sunY.mul(0.5).add(0.5).mul(0.22);
    const topBias = smoothstep(
      0.18,
      0.92,
      multiScatter.add(macroTop.mul(0.34)).add(detail.mul(0.16)).add(crownLift.mul(0.55))
    );
    const litBase = mix(uShadowColor, uLitColor, topBias);

    // Henyey-Greenstein / Mie silver-lining forward scattering along wispy eroded edges
    const toCam = cameraPosition.sub(vWorldPos);
    const distToCam = toCam.length().max(0.001);
    const viewDir = toCam.div(distToCam);
    const forwardAlign = viewDir.negate().dot(uSunDir).max(0.0);
    const silverRim = forwardAlign.pow(6.0).mul(float(1.0).sub(thickness.mul(0.72))).mul(0.75);
    const shadedRgb = litBase.add(uSilverColor.mul(silverRim));

    // Aerial perspective blend integrating mid & distant cloud cascades seamlessly into alpine sky haze
    const hazeFactor = smoothstep(1600.0, 9200.0, distToCam).mul(0.52);
    const finalRgb = mix(shadedRgb, uHazeColor, hazeFactor);

    const camFade = smoothstep(8.0, 36.0, distToCam);
    const groundFade = smoothstep(vGroundY.sub(6.0), vGroundY.add(32.0), vWorldPos.y);
    const crispAlpha = smoothstep(0.05, 0.84, wispyRawAlpha);
    const finalAlpha = crispAlpha.mul(paramsAttr.w).mul(camFade).mul(groundFade).clamp(0.0, 0.92);

    return vec4(finalRgb, finalAlpha);
  });

  const sampled = cloudSample();
  cloudMat.colorNode = sampled.xyz;
  cloudMat.opacityNode = sampled.w;

  const instancedMesh = new THREE.InstancedMesh(quadGeom, cloudMat, MAX_CLOUD_INSTANCES);
  instancedMesh.name = 'AuroraVolumetricCloudBillows';
  instancedMesh.frustumCulled = false;
  instancedMesh.renderOrder = 4;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < MAX_CLOUD_INSTANCES; i++) {
    dummy.position.set(billows[i].cx, billows[i].cy, billows[i].cz);
    dummy.updateMatrix();
    instancedMesh.setMatrixAt(i, dummy.matrix);
  }
  instancedMesh.instanceMatrix.needsUpdate = true;
  instancedMesh.count = QUALITY_CLOUD_COUNTS[initialPreset] ?? QUALITY_CLOUD_COUNTS.high;

  const formationsGroup = new THREE.Group();
  formationsGroup.name = 'AuroraVolumetricCloudFormations';
  formationsGroup.add(instancedMesh);

  const createCompositeNode: CloudCompositeBuilder = (sceneColorNode, _sceneDepthNode) => {
    return vec4(sceneColorNode.sample(screenUV).xyz, float(1.0));
  };

  const dayLit = new THREE.Color(0xfffaf0).multiplyScalar(2.05);
  const duskLit = new THREE.Color(0xffcca0).multiplyScalar(1.90);
  const nightLit = new THREE.Color(0x183c50);

  const dayShadow = new THREE.Color(0x5d7ea8).multiplyScalar(0.96);
  const duskShadow = new THREE.Color(0x6d5878).multiplyScalar(1.05);
  const nightShadow = new THREE.Color(0x071320);

  const daySilver = new THREE.Color(0xfff3d8).multiplyScalar(2.2);
  const duskSilver = new THREE.Color(0xffaa55).multiplyScalar(2.1);
  const nightSilver = new THREE.Color(0x2cf2be);

  const dayHaze = new THREE.Color(0x98c4eb).multiplyScalar(1.12);
  const duskHaze = new THREE.Color(0xde916a).multiplyScalar(1.2);
  const nightHaze = new THREE.Color(0x0a1c2e);

  const update = (
    _camera: THREE.PerspectiveCamera,
    time: number,
    sunDir: THREE.Vector3,
    skyPhase: number
  ) => {
    const safeTime = Number.isFinite(time) ? time : 0;
    const safeSky = Number.isNaN(skyPhase) ? 0 : Math.min(Math.max(skyPhase, 0), 1);

    uTime.value = safeTime;
    if (Number.isFinite(sunDir.x) && Number.isFinite(sunDir.y) && Number.isFinite(sunDir.z)) {
      uSunDir.value.copy(sunDir);
    }

    const dusk = Math.sin(Math.min(safeSky * 1.45, 1) * Math.PI);
    const night = Math.min(Math.max((safeSky - 0.55) / 0.45, 0), 1);

    uLitColor.value.copy(dayLit).lerp(duskLit, dusk * 0.72).lerp(nightLit, night * 0.92);
    uShadowColor.value.copy(dayShadow).lerp(duskShadow, dusk * 0.7).lerp(nightShadow, night * 0.94);
    uSilverColor.value.copy(daySilver).lerp(duskSilver, dusk * 0.75).lerp(nightSilver, night * 0.92);
    uHazeColor.value.copy(dayHaze).lerp(duskHaze, dusk * 0.75).lerp(nightHaze, night * 0.94);

    // Keep M5 cloud shadow uniforms synchronized
    cloudShadowUniforms.uCloudTime.value = safeTime;
    if (Number.isFinite(sunDir.x) && Number.isFinite(sunDir.y) && Number.isFinite(sunDir.z)) {
      cloudShadowUniforms.uCloudSunDir.value.copy(sunDir);
    }
    cloudShadowUniforms.uCloudDriftOffset.value.set(safeTime * 9.5, safeTime * 4.2);
    cloudShadowUniforms.uCloudShadowStrength.value = 1.0 - night * 0.92;
  };

  const setQuality = (preset: QualityPreset) => {
    instancedMesh.count = QUALITY_CLOUD_COUNTS[preset] ?? QUALITY_CLOUD_COUNTS.high;
  };

  const dispose = () => {
    instancedMesh.dispose();
    quadGeom.dispose();
    cloudMat.dispose();
    noise3DTexture.dispose();
    if (ownsAtlasTextures) {
      resolvedAtlas.lightA.dispose();
      resolvedAtlas.lightB.dispose();
      resolvedAtlas.alphaThickness.dispose();
    }
  };

  return {
    noise3DTexture,
    formationsGroup,
    instancedMesh,
    createCompositeNode,
    update,
    setQuality,
    dispose,
  };
}
