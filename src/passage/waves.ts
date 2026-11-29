/**
 * Exact shared 6-component directional Gerstner wave bank used on BOTH CPU (vessel buoyancy)
 * and GPU (Three.js TSL ocean displacement + analytic normals) so the expedition ship pitches,
 * rolls, and heaves in exact phase lock with the rendered fjord swells.
 */

export interface GerstnerComponent {
  /** Normalized propagation direction in XZ */
  dx: number;
  dz: number;
  /** Wavelength in meters */
  wavelength: number;
  /** Base amplitude in meters (scaled by mood waveAmp) */
  amplitude: number;
  /** Steepness Q in [0..0.45] */
  steepness: number;
  /** Phase speed multiplier */
  speed: number;
}

export const GERSTNER_WAVES: readonly GerstnerComponent[] = [
  // Primary canyon swells rolling down the fjord axis (+Z toward vessel bow)
  { dx: 0.14, dz: 0.99, wavelength: 46.0, amplitude: 0.72, steepness: 0.34, speed: 1.05 },
  { dx: -0.26, dz: 0.965, wavelength: 29.0, amplitude: 0.44, steepness: 0.32, speed: 1.18 },
  // Cross-canyon cliff reflection swells
  { dx: 0.78, dz: 0.625, wavelength: 19.5, amplitude: 0.24, steepness: 0.28, speed: 1.25 },
  { dx: -0.72, dz: 0.694, wavelength: 13.8, amplitude: 0.17, steepness: 0.26, speed: 1.32 },
  // Medium chop creating crisp grazing Fresnel facets
  { dx: 0.42, dz: -0.907, wavelength: 8.4, amplitude: 0.095, steepness: 0.24, speed: 1.45 },
  { dx: -0.88, dz: -0.475, wavelength: 5.6, amplitude: 0.062, steepness: 0.22, speed: 1.60 },
];

export interface WaveSample {
  height: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  crestFactor: number;
}

const TWO_PI = Math.PI * 2;
const GRAVITY = 9.81;

/**
 * Evaluates the exact Gerstner wave height & surface normal at world (x, z) and time t.
 * Guards against non-finite inputs cleanly.
 */
export function sampleGerstnerWave(
  x: number,
  z: number,
  time: number,
  ampScale = 1.0
): WaveSample {
  const sx = Number.isFinite(x) ? x : 0;
  const sz = Number.isFinite(z) ? z : 0;
  const st = Number.isFinite(time) ? time : 0;
  const sa = Number.isFinite(ampScale) ? Math.max(0, Math.min(3.0, ampScale)) : 1.0;

  let h = 0;
  let dHx = 0;
  let dHz = 0;
  let crest = 0;

  for (let i = 0; i < GERSTNER_WAVES.length; i++) {
    const w = GERSTNER_WAVES[i];
    const k = TWO_PI / w.wavelength;
    const c = Math.sqrt(GRAVITY / k) * w.speed;
    const a = w.amplitude * sa;
    const phase = k * (w.dx * sx + w.dz * sz) - c * k * st;
    const sinP = Math.sin(phase);
    const cosP = Math.cos(phase);

    h += a * sinP;
    const slope = a * k * cosP;
    dHx += w.dx * slope;
    dHz += w.dz * slope;
    crest += Math.max(0, sinP) * w.steepness;
  }

  const nx = -dHx;
  const ny = 1.0;
  const nz = -dHz;
  const invLen = 1.0 / Math.hypot(nx, ny, nz);

  return {
    height: h,
    normalX: nx * invLen,
    normalY: ny * invLen,
    normalZ: nz * invLen,
    crestFactor: Math.max(0, Math.min(1, crest * 0.85 * sa)),
  };
}

/** Exact canyon centerline X matching scripts/v3/build_passage_cliffs.py (Pass 2) */
export function passageChannelCenterX(z: number): number {
  const sz = Number.isFinite(z) ? z : 0;
  return Math.sin(sz * 0.0046) * 16.0 + Math.sin(sz * 0.011 + 0.6) * 5.0;
}

/** Exact canyon half-width matching scripts/v3/build_passage_cliffs.py (Pass 2) */
export function passageChannelHalfWidth(z: number): number {
  const sz = Number.isFinite(z) ? z : 0;
  const t = Math.max(0, Math.min(1, (sz + 460.0) / 740.0));
  const base = 34.0 + 18.0 * Math.pow(t, 1.3);
  const pinch =
    -4.5 * Math.exp(-Math.pow((sz + 170.0) / 95.0, 2)) -
    3.5 * Math.exp(-Math.pow((sz + 340.0) / 90.0, 2));
  return base + pinch;
}
