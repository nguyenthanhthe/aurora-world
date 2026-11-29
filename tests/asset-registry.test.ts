import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AssetRegistry, createProceduralFallbackTexture } from '../src/assets/registry';

interface NodeFs {
  readFile(path: URL, encoding: 'utf8'): Promise<string>;
  stat(path: URL): Promise<{ size: number }>;
}

async function getNodeFs(): Promise<NodeFs> {
  const spec = 'node:fs/promises';
  return (await import(/* @vite-ignore */ spec)) as NodeFs;
}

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

  it('supports optional boulders, cliff_rings, and cloudAtlas manifest fields with safe string guards', async () => {
    const registry = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {
              cloudAtlas: {
                lightA: 'assets/textures/cloud_light_a.png',
                lightB: 'assets/textures/cloud_light_b.png',
                alphaThickness: 'assets/textures/cloud_alpha.png',
              },
            },
            models: {
              palace_classical: 'assets/models/palace_classical.glb',
              boulders: ['assets/models/boulder_01.glb'],
              cliff_rings: { genesis: 'assets/models/ring_01.glb' },
            },
          }),
          { status: 200 }
        ),
    });
    const manifest = await registry.loadManifest('assets/manifest.json');
    expect(manifest.textures.cloudAtlas?.lightA).toBe('assets/textures/cloud_light_a.png');
    expect(manifest.models.boulders).toEqual(['assets/models/boulder_01.glb']);
    expect(manifest.models.cliff_rings?.genesis).toBe('assets/models/ring_01.glb');

    const nonStringFallback = await registry.loadHeroModel('boulders', () => ({ kind: 'fallback' }));
    expect((nonStringFallback as { kind: string }).kind).toBe('fallback');

    // loadModelFromUrl and loadCliffModel contracts
    const customLoaded = { kind: 'loaded_cliff' };
    const cliffReg = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {},
            models: {
              boulders: ['assets/models/boulder_01.glb'],
              cliff_rings: { genesis_ring_a: 'assets/models/cliff_genesis_ring_a.glb', missing: null },
            },
          }),
          { status: 200 }
        ),
      loadGltfFn: async (url) => {
        if (url.includes('fail')) throw new Error('boom');
        return customLoaded as unknown as import('three').Object3D;
      },
    });
    await cliffReg.loadManifest('assets/manifest.json');
    expect(await cliffReg.loadCliffModel('genesis_ring_a')).toBe(customLoaded);
    expect(await cliffReg.loadCliffModel('missing')).toBeNull();
    expect(await cliffReg.loadModelFromUrl('assets/models/fail.glb', () => 'fb')).toBe('fb');
    expect(await cliffReg.loadModelFromUrl(null, () => 'fb')).toBe('fb');
  });

  it('sanitizes malformed cloudAtlas, boulders, and cliff_rings fields to undefined', async () => {
    const stringCloudReg = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: { cloudAtlas: 'invalid_string_not_object' },
            models: {
              boulders: 'not_an_array',
              cliff_rings: ['not_a_record_array'],
            },
          }),
          { status: 200 }
        ),
    });
    const m1 = await stringCloudReg.loadManifest('assets/manifest.json');
    expect(m1.textures.cloudAtlas).toBeUndefined();
    expect(m1.models.boulders).toBeUndefined();
    expect(m1.models.cliff_rings).toBeUndefined();

    const arrayCloudReg = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: { cloudAtlas: ['array_not_object'] },
            models: {
              boulders: 42,
              cliff_rings: 'primitive_not_record',
            },
          }),
          { status: 200 }
        ),
    });
    const m2 = await arrayCloudReg.loadManifest('assets/manifest.json');
    expect(m2.textures.cloudAtlas).toBeUndefined();
    expect(m2.models.boulders).toBeUndefined();
    expect(m2.models.cliff_rings).toBeUndefined();
  });

  it('has zero gstatic.com CDN references in src/ and valid relative paths in public/assets/manifest.json', async () => {
    const fs = await getNodeFs();
    const registrySrc = await fs.readFile(new URL('../src/assets/registry.ts', import.meta.url), 'utf8');
    expect(registrySrc).not.toContain('gstatic.com');
    expect(registrySrc).not.toContain('DRACOLoader');

    const manifestRaw = await fs.readFile(
      new URL('../public/assets/manifest.json', import.meta.url),
      'utf8'
    );
    const manifest = JSON.parse(manifestRaw) as {
      textures: Record<string, unknown>;
      models: {
        boulders?: string[];
        cliff_rings?: Record<string, string | null>;
        [key: string]: string | null | string[] | Record<string, string | null> | undefined;
      };
    };

    const collectStrings = (obj: unknown): string[] => {
      if (typeof obj === 'string') return [obj];
      if (Array.isArray(obj)) return obj.flatMap(collectStrings);
      if (obj && typeof obj === 'object') return Object.values(obj).flatMap(collectStrings);
      return [];
    };

    for (const relPath of collectStrings(manifest)) {
      expect(relPath.startsWith('/'), `Leading slash forbidden: ${relPath}`).toBe(false);
      expect(relPath.startsWith('http'), `External URL forbidden: ${relPath}`).toBe(false);
    }

    const expectedM1Models = [
      'palace_classical',
      'cloudgate_temple',
      'citadel_ring',
      'village_cluster',
      'bay_terrace_city',
      'valley_castle',
      'starship_scout',
      'starship_cruiser',
      'starship_carrier',
    ];
    for (const key of expectedM1Models) {
      const rel = manifest.models[key];
      expect(rel).toBe(`assets/models/${key}.glb`);
      const stat = await fs.stat(new URL(`../public/${rel as string}`, import.meta.url));
      expect(stat.size).toBeGreaterThan(10_000);
    }

    const expectedBoulders = [
      'boulder_01',
      'boulder_moss_01',
      'boulder_moss_02',
      'boulder_outcrop_01',
      'boulder_slate_01',
      'boulder_basalt_01',
    ];
    expect(manifest.models.boulders).toEqual(expectedBoulders.map((k) => `assets/models/${k}.glb`));
    for (const rel of manifest.models.boulders ?? []) {
      const stat = await fs.stat(new URL(`../public/${rel}`, import.meta.url));
      expect(stat.size).toBeGreaterThan(10_000);
    }

    const expectedCliffKeys = [
      'genesis_ring_a',
      'genesis_ring_b',
      'cloudgate_amphitheater',
      'skywell_tiers',
      'titan_wall',
      'oculus_cavern',
      'horizon_ring',
      'basalt_mesa',
      'spire_ridge',
      'plateau_rim',
      'bay_overhang',
      'valley_rib',
      'window_monolith',
    ];
    for (const key of expectedCliffKeys) {
      const rel = manifest.models.cliff_rings?.[key];
      expect(rel).toBe(`assets/models/cliff_${key}.glb`);
      const stat = await fs.stat(new URL(`../public/${rel!}`, import.meta.url));
      expect(stat.size).toBeGreaterThan(10_000);
    }

    const expectedTrees = ['tree_canopy', 'tree_pine', 'tree_cliff_canopy', 'tree_shrub'];
    for (const key of expectedTrees) {
      const rel = manifest.models[key];
      expect(rel).toBe(`assets/models/${key}.glb`);
      const stat = await fs.stat(new URL(`../public/${rel as string}`, import.meta.url));
      expect(stat.size).toBeGreaterThan(10_000);
    }

    const cloudAtlas = manifest.textures.cloudAtlas as
      | { lightA?: string; lightB?: string; alphaThickness?: string }
      | undefined;
    expect(cloudAtlas?.lightA).toBe('assets/textures/cloud_atlas_light_a.webp');
    expect(cloudAtlas?.lightB).toBe('assets/textures/cloud_atlas_light_b.webp');
    expect(cloudAtlas?.alphaThickness).toBe('assets/textures/cloud_atlas_alpha.webp');
    for (const rel of [cloudAtlas!.lightA!, cloudAtlas!.lightB!, cloudAtlas!.alphaThickness!]) {
      const stat = await fs.stat(new URL(`../public/${rel}`, import.meta.url));
      expect(stat.size).toBeGreaterThan(10_000);
    }
  });

  it('sanitizes non-string or empty cloudAtlas subfields and loads linear ClampToEdge atlas textures with fallback', async () => {
    const partialCloudReg = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {
              cloudAtlas: {
                lightA: 'assets/textures/cloud_atlas_light_a.webp',
                lightB: 123,
                alphaThickness: '   ',
              },
            },
            models: {},
          }),
          { status: 200 }
        ),
      loadTextureFn: async (url) => {
        if (url.includes('light_a')) {
          const tex = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat);
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.colorSpace = THREE.SRGBColorSpace;
          return tex;
        }
        throw new Error('simulated texture failure');
      },
    });
    const mPartial = await partialCloudReg.loadManifest('assets/manifest.json');
    expect(mPartial.textures.cloudAtlas).toEqual({
      lightA: 'assets/textures/cloud_atlas_light_a.webp',
    });

    const atlasMaps = await partialCloudReg.loadCloudAtlasTextures();
    for (const tex of [atlasMaps.lightA, atlasMaps.lightB, atlasMaps.alphaThickness]) {
      expect(tex.wrapS).toBe(THREE.ClampToEdgeWrapping);
      expect(tex.wrapT).toBe(THREE.ClampToEdgeWrapping);
      expect(tex.colorSpace).toBe(THREE.NoColorSpace);
    }

    const emptyCloudReg = new AssetRegistry({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            textures: {
              cloudAtlas: {
                lightA: null,
                lightB: false,
                alphaThickness: '',
              },
            },
            models: {},
          }),
          { status: 200 }
        ),
    });
    const mEmpty = await emptyCloudReg.loadManifest('assets/manifest.json');
    expect(mEmpty.textures.cloudAtlas).toBeUndefined();
  });
});
