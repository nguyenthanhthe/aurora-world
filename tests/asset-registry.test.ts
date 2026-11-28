import { describe, expect, it } from 'vitest';
import { AssetRegistry, createProceduralFallbackTexture } from '../src/assets/registry';

describe('Aurora World hybrid AssetRegistry', () => {
  it('parses a valid manifest with PBR textures and optional GLB slots', async () => {
    const fakeFetch = async () =>
      new Response(
        JSON.stringify({
          textures: {
            rock: {
              albedo: 'assets/textures/rock_albedo.jpg',
              normal: 'assets/textures/rock_normal.jpg',
            },
            waterNormal: 'assets/textures/water_normal.jpg',
          },
          models: {
            palace_classical: null,
            citadel_ring: 'assets/models/citadel.glb',
          },
        }),
        { status: 200 }
      );

    const registry = new AssetRegistry({ fetchFn: fakeFetch });
    const manifest = await registry.loadManifest('assets/manifest.json');
    expect(manifest.textures.rock?.albedo).toBe('assets/textures/rock_albedo.jpg');
    expect(manifest.models.citadel_ring).toBe('assets/models/citadel.glb');
  });

  it('gracefully falls back to empty manifest on 404 or malformed JSON without throwing', async () => {
    const reg404 = new AssetRegistry({
      fetchFn: async () => new Response('not found', { status: 404 }),
    });
    const m1 = await reg404.loadManifest('assets/manifest.json');
    expect(m1.models).toEqual({});
    expect(m1.textures).toEqual({});

    const regBadJson = new AssetRegistry({
      fetchFn: async () => new Response('{corrupt-json', { status: 200 }),
    });
    const m2 = await regBadJson.loadManifest('assets/manifest.json');
    expect(m2.models).toEqual({});
  });

  it('produces valid procedural PBR fallback textures when external textures fail', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () => new Response('offline', { status: 503 }),
      loadTextureFn: async () => {
        throw new Error('simulated network failure');
      },
    });
    await registry.loadManifest('assets/manifest.json');
    const pack = await registry.loadPbrTextures();
    expect(pack.rock.albedo).toBeDefined();
    expect(pack.rock.normal).toBeDefined();
    expect(pack.grass.albedo).toBeDefined();
    expect(pack.snow.albedo).toBeDefined();
    expect(pack.waterNormal).toBeDefined();
  });

  it('invokes procedural hero model fallback when GLB slot is null or fails to load', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: { palace_classical: null, citadel_ring: 'assets/models/missing.glb' },
          }),
          { status: 200 }
        ),
      loadGltfFn: async () => {
        throw new Error('404 glb');
      },
    });
    await registry.loadManifest('assets/manifest.json');
    const palace = await registry.loadHeroModel('palace_classical', () => ({ kind: 'proc_palace' }));
    const citadel = await registry.loadHeroModel('citadel_ring', () => ({ kind: 'proc_citadel' }));
    expect((palace as { kind: string }).kind).toBe('proc_palace');
    expect((citadel as { kind: string }).kind).toBe('proc_citadel');

    const fallbackTex = createProceduralFallbackTexture('normal');
    expect(fallbackTex.image.width).toBeGreaterThanOrEqual(64);
  });
});
