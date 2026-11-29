import { describe, expect, it } from 'vitest';
import {
  GERSTNER_WAVES,
  passageChannelCenterX,
  passageChannelHalfWidth,
  sampleGerstnerWave,
} from '../src/passage/waves';
import { MOOD_ORDER, PASSAGE_MOODS, resolveMoodId } from '../src/passage/moods';

interface NodeFs {
  readFile(path: URL, encoding: 'utf8'): Promise<string>;
  stat(path: URL): Promise<{ size: number }>;
}

async function getNodeFs(): Promise<NodeFs> {
  const spec = 'node:fs/promises';
  return (await import(/* @vite-ignore */ spec)) as NodeFs;
}

describe('Aurora Passage V3 Gerstner wave & canyon math', () => {
  it('computes unit-length, upward-pointing normals and bounded crests across the fjord', () => {
    expect(GERSTNER_WAVES.length).toBeGreaterThanOrEqual(4);
    for (let z = -300; z <= 200; z += 45) {
      for (let t = 0; t <= 10; t += 2.5) {
        const s = sampleGerstnerWave(12.5, z, t, 1.0);
        expect(Number.isFinite(s.height)).toBe(true);
        const nLen = Math.hypot(s.normalX, s.normalY, s.normalZ);
        expect(nLen).toBeCloseTo(1.0, 5);
        expect(s.normalY).toBeGreaterThan(0.35);
        expect(s.crestFactor).toBeGreaterThanOrEqual(0);
        expect(s.crestFactor).toBeLessThanOrEqual(1);
      }
    }
  });

  it('handles zero, negative, extreme, and non-finite inputs safely', () => {
    const flat = sampleGerstnerWave(10, -40, 5.2, 0);
    expect(flat.height).toBeCloseTo(0, 6);
    expect(flat.normalX).toBeCloseTo(0, 6);
    expect(flat.normalY).toBeCloseTo(1, 6);
    expect(flat.normalZ).toBeCloseTo(0, 6);
    expect(flat.crestFactor).toBe(0);

    const neg = sampleGerstnerWave(10, -40, 5.2, -5);
    expect(neg.height).toBe(0);

    const nanSafe = sampleGerstnerWave(Number.NaN, Number.POSITIVE_INFINITY, Number.NaN, Number.NaN);
    expect(Number.isFinite(nanSafe.height)).toBe(true);
    expect(Math.hypot(nanSafe.normalX, nanSafe.normalY, nanSafe.normalZ)).toBeCloseTo(1.0, 5);
  });

  it('keeps fjord navigable width positive and smooth across the entire voyage span', () => {
    for (let z = -460; z <= 280; z += 20) {
      const cx = passageChannelCenterX(z);
      const hw = passageChannelHalfWidth(z);
      expect(Number.isFinite(cx)).toBe(true);
      expect(Math.abs(cx)).toBeLessThan(30);
      expect(hw).toBeGreaterThanOrEqual(24);
      expect(hw).toBeLessThanOrEqual(60);
    }
    expect(Number.isFinite(passageChannelCenterX(Number.NaN))).toBe(true);
    expect(passageChannelHalfWidth(Number.NaN)).toBeGreaterThan(20);
  });
});

describe('Aurora Passage V3 mood presets', () => {
  it('defines all 5 cinema moods with valid exposure, bloom, and HDRI references', () => {
    expect(MOOD_ORDER).toEqual(['misty', 'golden', 'storm', 'alpine', 'aurora']);
    const validHdris = new Set(['misty', 'golden', 'alpine', 'aurora']);
    for (const id of MOOD_ORDER) {
      const preset = PASSAGE_MOODS[id];
      expect(preset.id).toBe(id);
      expect(validHdris.has(preset.hdriKey)).toBe(true);
      expect(preset.exposure).toBeGreaterThan(0.3);
      expect(preset.exposure).toBeLessThan(2.0);
      expect(preset.bloomThreshold).toBeGreaterThanOrEqual(1.2);
      expect(preset.bloomStrength).toBeGreaterThanOrEqual(0);
      expect(preset.bloomStrength).toBeLessThanOrEqual(0.45);
      expect(preset.waterReflectStrength).toBeGreaterThan(0.5);
      expect(preset.waterReflectStrength).toBeLessThanOrEqual(1.0);
    }
  });

  it('resolves mood query parameters case-insensitively and falls back to misty', () => {
    expect(resolveMoodId('AURORA')).toBe('aurora');
    expect(resolveMoodId('  Storm ')).toBe('storm');
    expect(resolveMoodId('golden')).toBe('golden');
    expect(resolveMoodId('alpine')).toBe('alpine');
    expect(resolveMoodId('unknown')).toBe('misty');
    expect(resolveMoodId(null)).toBe('misty');
    expect(resolveMoodId(undefined)).toBe('misty');
  });
});

describe('Aurora Passage V3 local asset manifest integrity', () => {
  it('uses only relative local paths (zero CDN URLs) and every referenced asset exists on disk', async () => {
    const fs = await getNodeFs();
    const manifestUrl = new URL('../public/assets/v3/manifest.json', import.meta.url);
    const raw = await fs.readFile(manifestUrl, 'utf8');
    const manifest = JSON.parse(raw) as {
      version: string;
      hdris: Record<string, string>;
      textures: {
        basalt: Record<string, string>;
        karst: Record<string, string>;
        moss: Record<string, string>;
        waterNormal: string;
      };
      models: Record<string, string>;
    };

    const allPaths: string[] = [
      ...Object.values(manifest.hdris),
      ...Object.values(manifest.textures.basalt),
      ...Object.values(manifest.textures.karst),
      ...Object.values(manifest.textures.moss),
      manifest.textures.waterNormal,
      ...Object.values(manifest.models),
    ];

    expect(allPaths.length).toBeGreaterThanOrEqual(16);
    for (const rel of allPaths) {
      expect(rel.startsWith('/'), `Path must be relative for GitHub Pages: ${rel}`).toBe(false);
      expect(/^https?:\/\//i.test(rel), `External CDN URL forbidden: ${rel}`).toBe(false);
      const fileUrl = new URL(`../public/${rel}`, import.meta.url);
      const st = await fs.stat(fileUrl);
      expect(st.size, `Asset should be non-empty: ${rel}`).toBeGreaterThan(1024);
    }
  });
});
