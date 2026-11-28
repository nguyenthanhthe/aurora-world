import * as THREE from 'three';
import type { AssetManifest, PbrChannelSet } from '../types/world';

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

type FallbackKind =
  | 'rock_albedo'
  | 'grass_albedo'
  | 'snow_albedo'
  | 'normal'
  | 'roughness'
  | 'water_normal';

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

async function defaultLoadGltf(url: string): Promise<THREE.Object3D> {
  const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
  ]);
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
  loader.setDRACOLoader(draco);
  const gltf = await loader.loadAsync(url);
  draco.dispose();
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
      this.manifest = {
        textures: parsed?.textures && typeof parsed.textures === 'object' ? parsed.textures : {},
        models: parsed?.models && typeof parsed.models === 'object' ? parsed.models : {},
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

  async loadHeroModel<T>(key: string, fallback: () => T): Promise<T | THREE.Object3D> {
    const modelUrl = this.manifest.models[key];
    if (!modelUrl) {
      return fallback();
    }
    try {
      return await this.loadGltfFn(modelUrl);
    } catch {
      return fallback();
    }
  }
}
