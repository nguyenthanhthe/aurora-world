import type { Vec3 } from '../types/world';

export interface RiverSplineSpec {
  readonly id: 'main_spine' | 'east_tributary' | 'ne_tributary';
  readonly points: readonly Vec3[];
  readonly widthStart: number;
  readonly widthEnd: number;
}

export interface LakeBasinSpec {
  readonly id: string;
  readonly center: Vec3;
  readonly radius: number;
  readonly waterLevel: number;
  readonly bedDepth: number;
}

export interface WaterfallSpec {
  readonly id: string;
  readonly top: Vec3;
  readonly bottom: Vec3;
  readonly width: number;
}

export const RIVER_SPINES: readonly RiverSplineSpec[] = [
  {
    id: 'main_spine',
    points: [
      [0, 52, -1120],
      [-28, 46, -840],
      [18, 42, -550],
      [-22, 34, -240],
      [-10, 24, 90],
      [0, 18, 420],
      [-420, 15, 250],
      [-920, 10, 60],
      [-1420, 4, -120],
      [-1950, 0, -250],
    ],
    widthStart: 36,
    widthEnd: 78,
  },
  {
    id: 'east_tributary',
    points: [
      [1450, 46, 580],
      [1100, 40, 545],
      [740, 32, 495],
      [390, 24, 455],
      [120, 18, 420],
    ],
    widthStart: 22,
    widthEnd: 34,
  },
  {
    id: 'ne_tributary',
    points: [
      [1830, 55, -1220],
      [1380, 50, -1040],
      [880, 45, -830],
      [420, 41, -650],
      [20, 38, -480],
    ],
    widthStart: 24,
    widthEnd: 32,
  },
] as const;

export const LAKE_BASINS: readonly LakeBasinSpec[] = [
  {
    id: 'skywell_lake',
    center: [0, 18, 420],
    radius: 175,
    waterLevel: 18,
    bedDepth: 12,
  },
  {
    id: 'crown_lake',
    center: [1830, 55, -1220],
    radius: 150,
    waterLevel: 55,
    bedDepth: 10,
  },
  {
    id: 'citadel_crater_lake',
    center: [0, 148, -1600],
    radius: 210,
    waterLevel: 148,
    bedDepth: 10,
  },
  {
    id: 'cloud_sea_bay',
    center: [-2150, 0, -280],
    radius: 480,
    waterLevel: 0,
    bedDepth: 18,
  },
  {
    id: 'oculus_pool',
    center: [1450, 46, 580],
    radius: 85,
    waterLevel: 46,
    bedDepth: 6,
  },
] as const;

export const WATERFALL_DROPS: readonly WaterfallSpec[] = [
  {
    id: 'skywell_upper_tier',
    top: [0, 325, 200],
    bottom: [0, 212, 226],
    width: 18,
  },
  {
    id: 'skywell_main',
    top: [0, 212, 226],
    bottom: [0, 18, 255],
    width: 32,
  },
  {
    id: 'skywell_west',
    top: [-86, 192, 248],
    bottom: [-76, 18, 275],
    width: 16,
  },
  {
    id: 'skywell_east',
    top: [86, 192, 248],
    bottom: [76, 18, 275],
    width: 16,
  },
  {
    id: 'canopy_oculus_fall',
    top: [1455, 265, 560],
    bottom: [1455, 46, 568],
    width: 24,
  },
  {
    id: 'citadel_plateau_spill',
    top: [0, 148, -1255],
    bottom: [0, 52, -1120],
    width: 38,
  },
  {
    id: 'cloud_sea_cliff_1',
    top: [-2060, 185, -430],
    bottom: [-2035, 0, -372],
    width: 26,
  },
  {
    id: 'cloud_sea_cliff_2',
    top: [-2150, 182, -320],
    bottom: [-2105, 0, -288],
    width: 20,
  },
] as const;

function catmull1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export function sampleRiverSpine(
  spline: RiverSplineSpec,
  tInput: number
): { pos: Vec3; width: number; tangent: Vec3 } {
  const t = Number.isFinite(tInput) ? Math.min(Math.max(tInput, 0), 1) : 0;
  const pts = spline.points;
  const segCount = pts.length - 1;
  const scaled = t * segCount;
  const idx = Math.min(Math.floor(scaled), segCount - 1);
  const localT = scaled - idx;

  const p0 = pts[Math.max(0, idx - 1)];
  const p1 = pts[idx];
  const p2 = pts[idx + 1];
  const p3 = pts[Math.min(segCount, idx + 2)];

  // Smooth Catmull-Rom horizontally, strict piecewise linear vertically so rivers never overshoot uphill.
  const x = catmull1D(p0[0], p1[0], p2[0], p3[0], localT);
  const z = catmull1D(p0[2], p1[2], p2[2], p3[2], localT);
  const y = p1[1] + (p2[1] - p1[1]) * localT;

  const eps = 0.002;
  const tNext = Math.min(1, t + eps);
  const tPrev = Math.max(0, t - eps);
  const sNext = tNext * segCount;
  const iNext = Math.min(Math.floor(sNext), segCount - 1);
  const lNext = sNext - iNext;
  const nx = catmull1D(
    pts[Math.max(0, iNext - 1)][0],
    pts[iNext][0],
    pts[iNext + 1][0],
    pts[Math.min(segCount, iNext + 2)][0],
    lNext
  );
  const nz = catmull1D(
    pts[Math.max(0, iNext - 1)][2],
    pts[iNext][2],
    pts[iNext + 1][2],
    pts[Math.min(segCount, iNext + 2)][2],
    lNext
  );
  const ny = pts[iNext][1] + (pts[iNext + 1][1] - pts[iNext][1]) * lNext;

  const sPrev = tPrev * segCount;
  const iPrev = Math.min(Math.floor(sPrev), segCount - 1);
  const lPrev = sPrev - iPrev;
  const px = catmull1D(
    pts[Math.max(0, iPrev - 1)][0],
    pts[iPrev][0],
    pts[iPrev + 1][0],
    pts[Math.min(segCount, iPrev + 2)][0],
    lPrev
  );
  const pz = catmull1D(
    pts[Math.max(0, iPrev - 1)][2],
    pts[iPrev][2],
    pts[iPrev + 1][2],
    pts[Math.min(segCount, iPrev + 2)][2],
    lPrev
  );
  const py = pts[iPrev][1] + (pts[iPrev + 1][1] - pts[iPrev][1]) * lPrev;

  const dx = nx - px;
  const dy = ny - py;
  const dz = nz - pz;
  const len = Math.hypot(dx, dy, dz) || 1;

  return {
    pos: [x, y, z],
    width: spline.widthStart + (spline.widthEnd - spline.widthStart) * t,
    tangent: [dx / len, dy / len, dz / len],
  };
}

interface PrecomputedRiverSegment {
  ax: number;
  az: number;
  ay: number;
  bx: number;
  bz: number;
  by: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  width: number;
}

const PRECOMPUTED_RIVER_SEGMENTS: PrecomputedRiverSegment[] = [];
for (const spline of RIVER_SPINES) {
  const steps = 40;
  let prev = sampleRiverSpine(spline, 0);
  for (let i = 1; i <= steps; i++) {
    const cur = sampleRiverSpine(spline, i / steps);
    const width = (prev.width + cur.width) * 0.5;
    PRECOMPUTED_RIVER_SEGMENTS.push({
      ax: prev.pos[0],
      az: prev.pos[2],
      ay: prev.pos[1],
      bx: cur.pos[0],
      bz: cur.pos[2],
      by: cur.pos[1],
      minX: Math.min(prev.pos[0], cur.pos[0]),
      maxX: Math.max(prev.pos[0], cur.pos[0]),
      minZ: Math.min(prev.pos[2], cur.pos[2]),
      maxZ: Math.max(prev.pos[2], cur.pos[2]),
      width,
    });
    prev = cur;
  }
}

export function queryRiverChannel(x: number, z: number): {
  distance: number;
  halfWidth: number;
  waterY: number;
} {
  let bestDistSq = Infinity;
  let bestHalfWidth = 20;
  let bestY = 0;

  for (let i = 0; i < PRECOMPUTED_RIVER_SEGMENTS.length; i++) {
    const s = PRECOMPUTED_RIVER_SEGMENTS[i];
    // Fast AABB lower-bound reject skips >85% of segments with zero sqrt
    const dxBox = x < s.minX ? s.minX - x : x > s.maxX ? x - s.maxX : 0;
    const dzBox = z < s.minZ ? s.minZ - z : z > s.maxZ ? z - s.maxZ : 0;
    if (dxBox * dxBox + dzBox * dzBox >= bestDistSq) continue;

    const abx = s.bx - s.ax;
    const abz = s.bz - s.az;
    const abLenSq = abx * abx + abz * abz || 1;
    const proj = Math.min(Math.max(((x - s.ax) * abx + (z - s.az) * abz) / abLenSq, 0), 1);
    const cx = s.ax + abx * proj;
    const cz = s.az + abz * proj;
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestHalfWidth = s.width * 0.5;
      bestY = s.ay + (s.by - s.ay) * proj;
    }
  }

  return { distance: Math.sqrt(bestDistSq), halfWidth: bestHalfWidth, waterY: bestY };
}

export function getWaterSurfaceHeight(x: number, z: number): number | null {
  for (let i = 0; i < LAKE_BASINS.length; i++) {
    const lake = LAKE_BASINS[i];
    const d = Math.hypot(x - lake.center[0], z - lake.center[2]);
    if (d <= lake.radius) {
      return lake.waterLevel;
    }
  }

  const river = queryRiverChannel(x, z);
  if (river.distance <= river.halfWidth) {
    return river.waterY;
  }

  return null;
}

export function getNearestWaterDistance(x: number, z: number): number {
  let minDist = Infinity;
  for (let i = 0; i < LAKE_BASINS.length; i++) {
    const lake = LAKE_BASINS[i];
    const d = Math.max(0, Math.hypot(x - lake.center[0], z - lake.center[2]) - lake.radius);
    if (d < minDist) minDist = d;
  }

  const river = queryRiverChannel(x, z);
  const rDist = Math.max(0, river.distance - river.halfWidth);
  if (rDist < minDist) minDist = rDist;

  for (let i = 0; i < WATERFALL_DROPS.length; i++) {
    const wf = WATERFALL_DROPS[i];
    const d = Math.hypot(x - wf.bottom[0], z - wf.bottom[2]);
    if (d < minDist) minDist = d;
  }

  return minDist;
}
