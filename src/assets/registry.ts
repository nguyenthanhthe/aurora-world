import * as THREE from 'three';
import type { AssetManifest, CloudAtlasTextures, PbrChannelSet } from '../types/world';

export interface LoadedPbrMaterialMaps {
  readonly albedo: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly roughness: THREE.Texture;
}

export interface LoadedPbrMaps {
  readonly rock: LoadedPbrMaterialMaps;
  readonly grass: LoadedPbrMaterialMaps;
  readonly snow: LoadedPbrMaterialMaps;
  readonly waterNormal: THREE.Texture;
}

export interface LoadedCloudAtlasMaps {
  readonly lightA: THREE.Texture;
  readonly lightB: THREE.Texture;
  readonly alphaThickness: THREE.Texture;
}

type FallbackKind =
  | 'rock_albedo'
  | 'grass_albedo'
  | 'snow_albedo'
  | 'normal'
  | 'roughness'
  | 'water_normal'
  | 'cloud_light'
  | 'cloud_alpha';

export interface AssetRegistryDeps {
  readonly fetchFn?: typeof fetch;
  readonly loadTextureFn?: (url: string, isColor: boolean) => Promise<THREE.Texture>;
  readonly loadGltfFn?: (url: string) => Promise<THREE.Object3D>;
}

const EMPTY_MANIFEST: AssetManifest = { textures: {}, models: {} };

function hashTile(x: number, y: number, period: number, seed: number): number {
  const tx = ((x % period) + period) % period;
  const ty = ((y % period) + period) % period;
  let n = Math.imul(tx, 374761393) + Math.imul(ty, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hashTile(ix, iy, period, seed);
  const b = hashTile(ix + 1, iy, period, seed);
  const c = hashTile(ix, iy + 1, period, seed);
  const d = hashTile(ix + 1, iy + 1, period, seed);
  return a + (b - a) * ux + (c - a + (a - b - c + d) * ux) * uy;
}

function tileFbm(u: number, v: number, basePeriod: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let p = basePeriod;
  let norm = 0;
  for (let i = 0; i < 4; i++) {
    sum += amp * tileNoise(u, v, p, seed + i * 19);
    norm += amp;
    p *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

export function createProceduralFallbackTexture(kind: FallbackKind, size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const isColor = kind === 'rock_albedo' || kind === 'grass_albedo' || kind === 'snow_albedo';
  const isCloudAtlas = kind === 'cloud_light' || kind === 'cloud_alpha';

  if (isCloudAtlas) {
    const grid = 4;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      const gy = Math.min(Math.floor(v * grid), grid - 1);
      const lv = v * grid - gy;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const gx = Math.min(Math.floor(u * grid), grid - 1);
        const lu = u * grid - gx;
        const idx = (y * size + x) * 4;

        const dx = (lu - 0.5) * 2.0;
        const dy = (lv - 0.5) * 2.0;
        const r = Math.hypot(dx, dy);
        const radial = Math.max(0, Math.min(1, 1.0 - Math.max(0, (r - 0.18) / 0.68)));
        const smoothRadial = radial * radial * (3 - 2 * radial);
        const n = tileFbm(lu, lv, 4, 31 + gx * 11 + gy * 23);
        const detail = tileFbm(lu, lv, 8, 97 + gx * 5 + gy * 13);
        const alpha = Math.max(0, Math.min(1, smoothRadial * (0.58 + 0.42 * n)));
        const thickness = Math.max(0, Math.min(1, alpha * (0.72 + 0.28 * detail)));

        if (kind === 'cloud_alpha') {
          const aByte = Math.round(alpha * 255);
          data[idx] = aByte;
          data[idx + 1] = Math.round(thickness * 255);
          data[idx + 2] = Math.round(detail * 255);
          data[idx + 3] = aByte;
        } else {
          const posX = Math.max(0.22, Math.min(1, 0.58 + dx * 0.35 + (n - 0.5) * 0.2));
          const negX = Math.max(0.22, Math.min(1, 0.58 - dx * 0.35 + (n - 0.5) * 0.2));
          const posY = Math.max(0.25, Math.min(1, 0.64 + dy * 0.32 + thickness * 0.18));
          data[idx] = Math.round(posX * 255);
          data[idx + 1] = Math.round(negX * 255);
          data[idx + 2] = Math.round(posY * 255);
          data[idx + 3] = 255;
        }
      }
    }

    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.colorSpace = THREE.NoColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  }

  const heightField = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      if (kind === 'water_normal') {
        const w1 = Math.sin((u * 4 + v * 2) * Math.PI * 2) * 0.35;
        const w2 = Math.cos((u * 6 - v * 5) * Math.PI * 2) * 0.25;
        heightField[y * size + x] = 0.5 + w1 + w2 + (tileFbm(u, v, 8, 77) - 0.5) * 0.55;
      } else {
        const strata = kind === 'rock_albedo' ? Math.sin(v * Math.PI * 16 + tileFbm(u, v, 4, 3) * 3) * 0.14 : 0;
        heightField[y * size + x] = tileFbm(u, v, 6, kind === 'grass_albedo' ? 17 : 5) + strata;
      }
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const h = Math.min(Math.max(heightField[y * size + x], 0), 1);

      if (kind === 'normal' || kind === 'water_normal') {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const ym = (y - 1 + size) % size;
        const yp = (y + 1) % size;
        const strength = kind === 'water_normal' ? 2.4 : 3.2;
        const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
        const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;
        const dz = 1.0;
        const len = Math.hypot(dx, dy, dz) || 1;
        data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round(((dz / len) * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      } else if (kind === 'roughness') {
        const r = Math.round((0.68 + h * 0.26) * 255);
        data[idx] = r;
        data[idx + 1] = r;
        data[idx + 2] = r;
        data[idx + 3] = 255;
      } else if (kind === 'rock_albedo') {
        data[idx] = Math.round((0.46 + h * 0.24) * 255);
        data[idx + 1] = Math.round((0.45 + h * 0.23) * 255);
        data[idx + 2] = Math.round((0.42 + h * 0.21) * 255);
        data[idx + 3] = 255;
      } else if (kind === 'grass_albedo') {
        data[idx] = Math.round((0.18 + h * 0.16) * 255);
        data[idx + 1] = Math.round((0.34 + h * 0.22) * 255);
        data[idx + 2] = Math.round((0.12 + h * 0.1) * 255);
        data[idx + 3] = 255;
      } else {
        // snow_albedo
        const s = 0.86 + h * 0.12;
        data[idx] = Math.round(s * 246);
        data[idx + 1] = Math.round(s * 250);
        data[idx + 2] = Math.round(s * 255);
        data[idx + 3] = 255;
      }
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

async function defaultLoadTexture(url: string, isColor: boolean): Promise<THREE.Texture> {
  const loader = new THREE.TextureLoader();
  const texture = await loader.loadAsync(url);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

let cachedGltfLoaderPromise: Promise<
  import('three/addons/loaders/GLTFLoader.js').GLTFLoader
> | null = null;

async function getGltfLoader() {
  if (!cachedGltfLoaderPromise) {
    cachedGltfLoaderPromise = Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
    ]).then(([{ GLTFLoader }, { MeshoptDecoder }]) => {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
      return loader;
    });
  }
  return cachedGltfLoaderPromise;
}

async function defaultLoadGltf(url: string): Promise<THREE.Object3D> {
  const loader = await getGltfLoader();
  const gltf = await loader.loadAsync(url);
  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std) continue;
      for (const tex of [std.map, std.normalMap, std.roughnessMap, std.aoMap, std.metalnessMap, std.emissiveMap]) {
        if (tex) {
          tex.anisotropy = 8;
        }
      }
    }
  });
  return gltf.scene;
}

export class AssetRegistry {
  private manifest: AssetManifest = EMPTY_MANIFEST;
  private readonly fetchFn: typeof fetch;
  private readonly loadTextureFn: (url: string, isColor: boolean) => Promise<THREE.Texture>;
  private readonly loadGltfFn: (url: string) => Promise<THREE.Object3D>;

  constructor(deps: AssetRegistryDeps = {}) {
    this.fetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));
    this.loadTextureFn = deps.loadTextureFn ?? defaultLoadTexture;
    this.loadGltfFn = deps.loadGltfFn ?? defaultLoadGltf;
  }

  getManifest(): AssetManifest {
    return this.manifest;
  }

  async loadManifest(url = 'assets/manifest.json'): Promise<AssetManifest> {
    try {
      const response = await this.fetchFn(url);
      if (!response.ok) {
        this.manifest = EMPTY_MANIFEST;
        return this.manifest;
      }
      const parsed = (await response.json()) as Partial<AssetManifest>;
      const rawTextures =
        parsed?.textures && typeof parsed.textures === 'object' && !Array.isArray(parsed.textures)
          ? (parsed.textures as Record<string, unknown>)
          : {};
      const rawModels =
        parsed?.models && typeof parsed.models === 'object' && !Array.isArray(parsed.models)
          ? (parsed.models as Record<string, unknown>)
          : {};

      const { cloudAtlas: rawCloudAtlas, ...restTextures } = rawTextures;
      let cloudAtlas: CloudAtlasTextures | undefined;
      if (rawCloudAtlas && typeof rawCloudAtlas === 'object' && !Array.isArray(rawCloudAtlas)) {
        const ca = rawCloudAtlas as Record<string, unknown>;
        const lightA =
          typeof ca.lightA === 'string' && ca.lightA.trim().length > 0 ? ca.lightA.trim() : undefined;
        const lightB =
          typeof ca.lightB === 'string' && ca.lightB.trim().length > 0 ? ca.lightB.trim() : undefined;
        const alphaThickness =
          typeof ca.alphaThickness === 'string' && ca.alphaThickness.trim().length > 0
            ? ca.alphaThickness.trim()
            : undefined;
        if (lightA || lightB || alphaThickness) {
          cloudAtlas = {
            ...(lightA ? { lightA } : {}),
            ...(lightB ? { lightB } : {}),
            ...(alphaThickness ? { alphaThickness } : {}),
          };
        }
      }

      const {
        boulders: rawBoulders,
        cliff_rings: rawCliffRings,
        ...restModels
      } = rawModels;
      const boulders = Array.isArray(rawBoulders)
        ? rawBoulders.filter((entry): entry is string => typeof entry === 'string')
        : undefined;
      const cliffRings =
        rawCliffRings && typeof rawCliffRings === 'object' && !Array.isArray(rawCliffRings)
          ? (Object.fromEntries(
              Object.entries(rawCliffRings as Record<string, unknown>).filter(
                ([, entry]) => typeof entry === 'string' || entry === null
              )
            ) as Readonly<Record<string, string | null>>)
          : undefined;

      this.manifest = {
        textures: {
          ...(restTextures as AssetManifest['textures']),
          ...(cloudAtlas ? { cloudAtlas } : {}),
        },
        models: {
          ...(restModels as AssetManifest['models']),
          ...(boulders ? { boulders } : {}),
          ...(cliffRings ? { cliff_rings: cliffRings } : {}),
        },
      };
      return this.manifest;
    } catch {
      this.manifest = EMPTY_MANIFEST;
      return this.manifest;
    }
  }

  private async loadTextureOrFallback(
    url: string | undefined,
    isColor: boolean,
    fallbackKind: FallbackKind
  ): Promise<THREE.Texture> {
    if (!url) {
      return createProceduralFallbackTexture(fallbackKind);
    }
    try {
      return await this.loadTextureFn(url, isColor);
    } catch {
      return createProceduralFallbackTexture(fallbackKind);
    }
  }

  private async loadMaterialSet(
    set: PbrChannelSet | undefined,
    albedoFallback: 'rock_albedo' | 'grass_albedo' | 'snow_albedo',
    onStep: () => void
  ): Promise<LoadedPbrMaterialMaps> {
    const [albedo, normal, roughness] = await Promise.all([
      this.loadTextureOrFallback(set?.albedo, true, albedoFallback).finally(onStep),
      this.loadTextureOrFallback(set?.normal, false, 'normal').finally(onStep),
      this.loadTextureOrFallback(set?.roughness, false, 'roughness').finally(onStep),
    ]);
    return { albedo, normal, roughness };
  }

  async loadPbrTextures(onProgress?: (ratio: number) => void): Promise<LoadedPbrMaps> {
    const total = 10;
    let done = 0;
    const tick = () => {
      done += 1;
      onProgress?.(Math.min(done / total, 1));
    };

    const [rock, grass, snow, waterNormal] = await Promise.all([
      this.loadMaterialSet(this.manifest.textures.rock, 'rock_albedo', tick),
      this.loadMaterialSet(this.manifest.textures.grass, 'grass_albedo', tick),
      this.loadMaterialSet(this.manifest.textures.snow, 'snow_albedo', tick),
      this.loadTextureOrFallback(this.manifest.textures.waterNormal, false, 'water_normal').finally(tick),
    ]);

    return { rock, grass, snow, waterNormal };
  }

  async loadCloudAtlasTextures(): Promise<LoadedCloudAtlasMaps> {
    const atlas = this.manifest.textures.cloudAtlas;
    const [lightA, lightB, alphaThickness] = await Promise.all([
      this.loadTextureOrFallback(atlas?.lightA, false, 'cloud_light'),
      this.loadTextureOrFallback(atlas?.lightB, false, 'cloud_light'),
      this.loadTextureOrFallback(atlas?.alphaThickness, false, 'cloud_alpha'),
    ]);
    for (const tex of [lightA, lightB, alphaThickness]) {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.colorSpace = THREE.NoColorSpace;
      tex.needsUpdate = true;
    }
    return { lightA, lightB, alphaThickness };
  }

  async loadModelFromUrl<T>(
    modelUrl: string | null | undefined,
    fallback: () => T
  ): Promise<T | THREE.Object3D> {
    if (typeof modelUrl !== 'string' || !modelUrl) {
      return fallback();
    }
    try {
      return await this.loadGltfFn(modelUrl);
    } catch {
      return fallback();
    }
  }

  async loadHeroModel<T>(key: string, fallback: () => T): Promise<T | THREE.Object3D> {
    const modelUrl = this.manifest.models[key];
    return this.loadModelFromUrl(typeof modelUrl === 'string' ? modelUrl : null, fallback);
  }

  async loadCliffModel(key: string): Promise<THREE.Object3D | null> {
    const modelUrl = this.manifest.models.cliff_rings?.[key];
    return this.loadModelFromUrl<null>(typeof modelUrl === 'string' ? modelUrl : null, () => null);
  }
}
