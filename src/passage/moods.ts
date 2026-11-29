export type PassageMoodId = 'misty' | 'golden' | 'storm' | 'alpine' | 'aurora';

export interface PassageMoodPreset {
  id: PassageMoodId;
  label: string;
  subtitle: string;
  hdriKey: 'misty' | 'golden' | 'alpine' | 'aurora';
  envIntensity: number;
  exposure: number;
  sunDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyHorizon: number;
  mieColor: number;
  mieIntensity: number;
  waterDeep: number;
  waterShallow: number;
  waterReflectStrength: number;
  waterReflectTint: number;
  waterReflectGain: number;
  waterSpecBoost: number;
  waveAmp: number;
  rockTint: number;
  mossTint: number;
  mossStrength: number;
  wetBoost: number;
  vesselLightIntensity: number;
  searchlightIntensity: number;
  bloomStrength: number;
  bloomThreshold: number;
  mistOpacity: number;
  rainIntensity: number;
  lightningEnabled: boolean;
  auroraIntensity: number;
  starsIntensity: number;
}

export const PASSAGE_MOODS: Record<PassageMoodId, PassageMoodPreset> = {
  misty: {
    id: 'misty',
    label: 'Misty Passage',
    subtitle: 'Overcast fjord backlight & dark basalt reflections',
    hdriKey: 'misty',
    envIntensity: 0.44,
    exposure: 0.80,
    sunDir: [-0.04, 0.20, -0.98],
    sunColor: 0xdde8f0,
    sunIntensity: 3.0,
    hemiSky: 0x5c7082,
    hemiGround: 0x030508,
    hemiIntensity: 0.14,
    fogColor: 0x2b3742,
    fogDensity: 0.00130,
    skyTop: 0x1c2834,
    skyHorizon: 0x8ea2b2,
    mieColor: 0xe6eff6,
    mieIntensity: 1.48,
    waterDeep: 0x010407,
    waterShallow: 0x040d14,
    waterReflectStrength: 0.78,
    waterReflectTint: 0x728ca2,
    waterReflectGain: 0.36,
    waterSpecBoost: 0.94,
    waveAmp: 0.95,
    rockTint: 0x252d34,
    mossTint: 0x111e10,
    mossStrength: 0.22,
    wetBoost: 0.85,
    vesselLightIntensity: 0.85,
    searchlightIntensity: 0.26,
    bloomStrength: 0.12,
    bloomThreshold: 1.82,
    mistOpacity: 0.34,
    rainIntensity: 0.14,
    lightningEnabled: false,
    auroraIntensity: 0.0,
    starsIntensity: 0.0,
  },
  golden: {
    id: 'golden',
    label: 'Golden Karst',
    subtitle: 'Sunlit fjord cliffs & warm horizon glow',
    hdriKey: 'golden',
    envIntensity: 0.50,
    exposure: 0.82,
    sunDir: [-0.08, 0.22, -0.97],
    sunColor: 0xffc684,
    sunIntensity: 3.8,
    hemiSky: 0x5c7694,
    hemiGround: 0x080a08,
    hemiIntensity: 0.16,
    fogColor: 0x2d241d,
    fogDensity: 0.00112,
    skyTop: 0x112036,
    skyHorizon: 0xd0965e,
    mieColor: 0xffdaa2,
    mieIntensity: 1.58,
    waterDeep: 0x01060b,
    waterShallow: 0x061920,
    waterReflectStrength: 0.76,
    waterReflectTint: 0xa29a8e,
    waterReflectGain: 0.44,
    waterSpecBoost: 0.98,
    waveAmp: 0.84,
    rockTint: 0x312f2b,
    mossTint: 0x152c10,
    mossStrength: 0.72,
    wetBoost: 0.68,
    vesselLightIntensity: 0.62,
    searchlightIntensity: 0.04,
    bloomStrength: 0.14,
    bloomThreshold: 1.80,
    mistOpacity: 0.28,
    rainIntensity: 0.0,
    lightningEnabled: false,
    auroraIntensity: 0.0,
    starsIntensity: 0.0,
  },
  storm: {
    id: 'storm',
    label: 'Storm Surge',
    subtitle: 'Nordic squall, lightning flashes & heavy swells',
    hdriKey: 'misty',
    envIntensity: 0.22,
    exposure: 0.78,
    sunDir: [-0.06, 0.15, -0.98],
    sunColor: 0x708ba3,
    sunIntensity: 1.55,
    hemiSky: 0x1c2834,
    hemiGround: 0x020305,
    hemiIntensity: 0.09,
    fogColor: 0x0c131b,
    fogDensity: 0.00168,
    skyTop: 0x050a10,
    skyHorizon: 0x1b2936,
    mieColor: 0x67839a,
    mieIntensity: 0.86,
    waterDeep: 0x02060b,
    waterShallow: 0x081a26,
    waterReflectStrength: 0.80,
    waterReflectTint: 0x6c869c,
    waterReflectGain: 0.56,
    waterSpecBoost: 1.12,
    waveAmp: 1.42,
    rockTint: 0x1a2128,
    mossTint: 0x0b140c,
    mossStrength: 0.16,
    wetBoost: 1.10,
    vesselLightIntensity: 1.15,
    searchlightIntensity: 1.10,
    bloomStrength: 0.18,
    bloomThreshold: 1.58,
    mistOpacity: 0.42,
    rainIntensity: 0.60,
    lightningEnabled: true,
    auroraIntensity: 0.0,
    starsIntensity: 0.0,
  },
  alpine: {
    id: 'alpine',
    label: 'Alpine Noon',
    subtitle: 'Crisp high-contrast cobalt sky & glacial waters',
    hdriKey: 'alpine',
    envIntensity: 0.56,
    exposure: 0.82,
    sunDir: [0.22, 0.50, -0.84],
    sunColor: 0xfff0d8,
    sunIntensity: 3.7,
    hemiSky: 0x4e82bc,
    hemiGround: 0x080e0a,
    hemiIntensity: 0.18,
    fogColor: 0x1d344c,
    fogDensity: 0.00088,
    skyTop: 0x092c5c,
    skyHorizon: 0x7cb5de,
    mieColor: 0xe2f2ff,
    mieIntensity: 1.02,
    waterDeep: 0x010a14,
    waterShallow: 0x052534,
    waterReflectStrength: 0.76,
    waterReflectTint: 0x8ebad8,
    waterReflectGain: 0.54,
    waterSpecBoost: 0.90,
    waveAmp: 0.78,
    rockTint: 0x333638,
    mossTint: 0x173412,
    mossStrength: 0.84,
    wetBoost: 0.58,
    vesselLightIntensity: 0.36,
    searchlightIntensity: 0.0,
    bloomStrength: 0.12,
    bloomThreshold: 1.90,
    mistOpacity: 0.18,
    rainIntensity: 0.0,
    lightningEnabled: false,
    auroraIntensity: 0.0,
    starsIntensity: 0.0,
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Night',
    subtitle: 'Starlit northern lights reflected across dark Arctic swells',
    hdriKey: 'aurora',
    envIntensity: 0.14,
    exposure: 0.86,
    sunDir: [-0.05, 0.30, -0.95],
    sunColor: 0x4e8ec4,
    sunIntensity: 1.0,
    hemiSky: 0x0b1f33,
    hemiGround: 0x010308,
    hemiIntensity: 0.07,
    fogColor: 0x02070e,
    fogDensity: 0.00090,
    skyTop: 0x010308,
    skyHorizon: 0x04101c,
    mieColor: 0x0c2c3c,
    mieIntensity: 0.26,
    waterDeep: 0x010308,
    waterShallow: 0x020d16,
    waterReflectStrength: 0.92,
    waterReflectTint: 0x48c6b8,
    waterReflectGain: 0.58,
    waterSpecBoost: 0.86,
    waveAmp: 0.72,
    rockTint: 0x0e1c2c,
    mossTint: 0x061512,
    mossStrength: 0.22,
    wetBoost: 0.95,
    vesselLightIntensity: 1.25,
    searchlightIntensity: 1.20,
    bloomStrength: 0.22,
    bloomThreshold: 1.42,
    mistOpacity: 0.15,
    rainIntensity: 0.0,
    lightningEnabled: false,
    auroraIntensity: 1.55,
    starsIntensity: 1.50,
  },
};

export const MOOD_ORDER: PassageMoodId[] = ['misty', 'golden', 'storm', 'alpine', 'aurora'];

export function resolveMoodId(raw: string | null | undefined): PassageMoodId {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'misty' || s === 'golden' || s === 'storm' || s === 'alpine' || s === 'aurora') {
    return s;
  }
  return 'misty';
}
