import type { Vec3 } from '../types/world';
import { LANDMARKS } from './landmarks';
import { LAKE_BASINS, WATERFALL_DROPS, queryRiverChannel } from './hydrology';

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return v > 0 ? hi : lo;
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash2D(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

function fbm2D(x: number, z: number, octaves: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise2D(x * freq, z * freq);
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return value / norm;
}

function ridgedFbm2D(x: number, z: number, octaves: number): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * freq, z * freq) * 2 - 1);
    value += amp * n * n;
    norm += amp;
    freq *= 2.07;
    amp *= 0.5;
  }
  return value / norm;
}

function gaussian(dx: number, dz: number, radius: number): number {
  const r2 = (dx * dx + dz * dz) / (radius * radius);
  return Math.exp(-r2);
}

export function getTerrainHeight(x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 24;
  // Base rolling alpine meadow undulation
  const macro = fbm2D(x * 0.00055 + 11.3, z * 0.00055 - 7.1, 4);
  const ridges = ridgedFbm2D(x * 0.0011 - 4.2, z * 0.0011 + 8.7, 3);
  const detail = fbm2D(x * 0.0045, z * 0.0045, 2) - 0.5;

  let h = 24 + macro * 42 + ridges * 28 + detail * 4.5;

  // Outer basin majestic mountain wall ring (frames the 6km valley naturally)
  const rOrigin = Math.hypot(x, z);
  const rimT = smoothstep(2350, 3050, rOrigin);
  // Keep western Bay mouth open toward Cloud Sea Bay (-1950, -250)
  const bayOpen = 1 - gaussian(x + 2150, z + 280, 680);
  h += rimT * (140 + ridges * 190) * bayOpen;

  // #1 Genesis Ring Valley corridor: lush flat valley floor framed by sweeping green canyon slopes
  if (z > 1050 && z < 2850) {
    const corrBlend = smoothstep(1050, 1300, z) * (1 - smoothstep(2700, 2900, z));
    const absX = Math.abs(x);
    const valleyFloor = 22 + fbm2D(x * 0.003, z * 0.003, 2) * 4;
    const flankRise = smoothstep(180, 560, absX) * (95 + ridges * 55);
    const corridorH = valleyFloor + flankRise;
    const corrMask = corrBlend * (1 - smoothstep(420, 760, absX));
    h = lerp(h, corridorH, corrMask);
  }

  // #2 Cloudgate Sanctuary: elevated green amphitheater sloping up to NW temple cliff
  const d2 = Math.hypot(x + 1750, z + 1550);
  if (d2 < 780) {
    const w2 = 1 - smoothstep(220, 780, d2);
    const ridgeBack = smoothstep(-1420, -1680, z) * 115;
    const bowlH = 128 + ridgeBack + smoothstep(130, 420, Math.abs(x + 1750)) * 55 + detail * 4;
    h = lerp(h, bowlH, w2);
  }

  // #3 Skywell Falls: dramatic northern terraced cliff amphitheater behind lake
  const d3 = Math.hypot(x, z - 420);
  if (d3 < 580) {
    const w3 = 1 - smoothstep(210, 580, d3);
    const angle = Math.atan2(z - 420, x); // +PI/2 is south (open to Vista #3), -PI/2 is north cliff
    const cliffArc = smoothstep(0.35, -0.55, Math.sin(angle));
    const ringWall = smoothstep(165, 290, d3) * (1 - smoothstep(380, 560, d3));
    const skywellH = 22 + cliffArc * ringWall * (205 + ridges * 40);
    h = lerp(h, skywellH, w3 * 0.9);
  }

  // #4 Perforated Titan Wall foothills & village meadow (keep foreground Vista #4 saddle clear)
  const d4 = Math.hypot(x + 1650, z - 1150);
  if (d4 < 680) {
    const w4 = 1 - smoothstep(200, 680, d4);
    h = lerp(h, 46 + smoothstep(1200, 920, z) * 35 + detail * 3, w4);
  }
  const d4Saddle = Math.hypot(x + 1275, z - 1440);
  if (d4Saddle < 190) {
    const w4Saddle = 1 - smoothstep(55, 190, d4Saddle);
    h = lerp(h, 45.5 + detail * 1.5, w4Saddle * 0.9);
  }

  // #5 Canopy Oculus forested glade (keep southern Vista #5 corridor open into cavern & waterfall)
  const d5 = Math.hypot(x - 1450, z - 580);
  if (d5 < 560) {
    const w5 = 1 - smoothstep(180, 560, d5);
    const angle5 = Math.atan2(z - 580, x - 1450);
    const arc5 = smoothstep(0.35, -0.45, Math.sin(angle5));
    const rim = arc5 * smoothstep(140, 320, d5) * (1 - smoothstep(380, 540, d5)) * 72;
    h = lerp(h, 48 + rim + detail * 3, w5);
  }

  // #6 Horizon Ring northern grassy plain & mesa base
  const d6 = Math.hypot(x + 680, z + 2350);
  if (d6 < 680) {
    const w6 = 1 - smoothstep(220, 680, d6);
    h = lerp(h, 40 + detail * 4, w6);
  }

  // #7 Crown Spire: forested lower mountain skirt so sculpted cliff_spire_ridge crags crown the summit
  const peak7 = gaussian(x - 1850, z + 1640, 360);
  h += peak7 * (215 + ridges * 45);
  // Subtle lower ridge sweep around #7
  h += gaussian(x - 1850, z + 1580, 620) * 55;

  // #8 Aurora Citadel: elevated circular flat cliff plateau (152m rim, crater lake at 148m)
  const d8 = Math.hypot(x, z + 1600);
  if (d8 < 580) {
    const plateauT = 1 - smoothstep(310, 540, d8);
    const plateauH = 152 + detail * 2.5;
    h = lerp(h, plateauH, plateauT);
  }

  // Grounded SE overlook ridge for Vista #8 (320, 198, -960)
  const overlook8 = gaussian(x - 320, z + 960, 210);
  h = lerp(h, 193 + detail * 2, overlook8);

  // #9 Cloud Sea Bay overhanging cliff terrace north/west of bay
  const terrace9 = gaussian(x + 2060, z + 520, 290);
  h = lerp(h, 182 + detail * 4, terrace9 * 0.92);

  // #10 Ribbed River Valley dramatic valley flanks
  if (z > -1050 && z < 80 && Math.abs(x) < 520) {
    const v10 = smoothstep(-1050, -820, z) * (1 - smoothstep(-120, 80, z));
    const flanks = smoothstep(95, 340, Math.abs(x)) * (105 + ridges * 40);
    const floor10 = 42 + flanks;
    h = lerp(h, floor10, v10 * (1 - smoothstep(280, 520, Math.abs(x))) * 0.72);
  }

  // #11 Window Monolith alpine shoulder
  const d11 = Math.hypot(x - 1800, z + 250);
  if (d11 < 540) {
    const w11 = 1 - smoothstep(140, 540, d11);
    h = lerp(h, 78 + gaussian(x - 1800, z + 250, 220) * 60 + detail * 4, w11);
  }

  // Carve strictly downhill river channels along all 3 river splines
  const river = queryRiverChannel(x, z);
  const bankWidth = river.halfWidth * 2.4;
  if (river.distance < bankWidth) {
    const channelT = 1 - smoothstep(river.halfWidth * 0.45, bankWidth, river.distance);
    const bedY = river.waterY - 4.2 * (1 - smoothstep(0, river.halfWidth, river.distance));
    h = lerp(h, bedY, channelT);
  }

  // Carve planar lake basins & Cloud Sea Bay
  for (let i = 0; i < LAKE_BASINS.length; i++) {
    const lake = LAKE_BASINS[i];
    const d = Math.hypot(x - lake.center[0], z - lake.center[2]);
    const outer = lake.radius * 1.42;
    if (d < outer) {
      const t = 1 - smoothstep(lake.radius * 0.65, outer, d);
      const bedY = lake.waterLevel - lake.bedDepth * (1 - smoothstep(0, lake.radius, d));
      h = lerp(h, bedY, t);
    }
  }

  // #9 Cloud Sea Bay coastal drop between Vista #9 bluff and eastern shoreline
  const d9Cove = Math.hypot(x + 1705, z - 5);
  if (d9Cove < 240) {
    const w9Cove = 1 - smoothstep(65, 240, d9Cove);
    h = lerp(h, 8 + detail * 2, w9Cove * 0.9);
  }

  // Smoothly ground every Vista viewpoint pad to exact eye height (vy - 1.75m) for zero post-warp drop
  for (let i = 0; i < LANDMARKS.length; i++) {
    const lm = LANDMARKS[i];
    const [vx, vy, vz] = lm.vistaPos;
    const padOuter = lm.id === 9 ? 34 : lm.id === 4 ? 62 : 130;
    const d = Math.hypot(x - vx, z - vz);
    if (d < padOuter) {
      const padT = 1 - smoothstep(10, padOuter, d);
      h = lerp(h, vy - 1.75, padT);
    }
  }

  return h;
}

export function getTerrainNormal(x: number, z: number): Vec3 {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return [0, 1, 0];
  const eps = 1.25;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export function getTerrainWetness(x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  let wetness = 0;

  for (let i = 0; i < LAKE_BASINS.length; i++) {
    const lake = LAKE_BASINS[i];
    const d = Math.hypot(x - lake.center[0], z - lake.center[2]);
    if (d < lake.radius + 45) {
      wetness = Math.max(wetness, 1 - smoothstep(lake.radius - 10, lake.radius + 45, d));
    }
  }

  const river = queryRiverChannel(x, z);
  if (river.distance < river.halfWidth + 28) {
    wetness = Math.max(
      wetness,
      1 - smoothstep(river.halfWidth * 0.6, river.halfWidth + 28, river.distance)
    );
  }

  for (let i = 0; i < WATERFALL_DROPS.length; i++) {
    const wf = WATERFALL_DROPS[i];
    const d = Math.hypot(x - wf.bottom[0], z - wf.bottom[2]);
    if (d < 95) {
      wetness = Math.max(wetness, 1 - smoothstep(20, 95, d));
    }
  }

  return clamp(wetness, 0, 1);
}
