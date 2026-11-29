import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export interface V3TextureSet {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  arm: THREE.Texture;
}

export interface V3Manifest {
  version: string;
  hdris: {
    misty: string;
    alpine: string;
    golden: string;
    aurora: string;
  };
  textures: {
    basalt: { albedo: string; normal: string; arm: string };
    karst: { albedo: string; normal: string; arm: string };
    moss: { albedo: string; normal: string; arm: string };
    waterNormal: string;
  };
  models: {
    canyonLeft: string;
    canyonRight: string;
    headlands: string;
    vessel: string;
    shoreRocks: string;
  };
}

export interface LoadedV3Assets {
  manifest: V3Manifest;
  textures: {
    basalt: V3TextureSet;
    karst: V3TextureSet;
    moss: V3TextureSet;
    waterNormal: THREE.Texture;
  };
  models: {
    canyonLeft: GLTF;
    canyonRight: GLTF;
    headlands: GLTF;
    vessel: GLTF;
    shoreRocks: GLTF;
  };
  hdris: Partial<Record<keyof V3Manifest['hdris'], THREE.DataTexture>>;
  loadHdri: (key: keyof V3Manifest['hdris']) => Promise<THREE.DataTexture>;
  dispose: () => void;
}

function configureTilingTexture(tex: THREE.Texture, isColor: boolean): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export async function loadV3PassageAssets(
  initialHdriKey: keyof V3Manifest['hdris'],
  onProgress?: (stage: string, ratio: number) => void
): Promise<LoadedV3Assets> {
  onProgress?.('Reading Aurora Passage V3 Manifest', 0.06);
  const res = await fetch('assets/v3/manifest.json');
  if (!res.ok) {
    throw new Error(`Failed to fetch assets/v3/manifest.json: HTTP ${res.status}`);
  }
  const manifest = (await res.json()) as V3Manifest;

  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();
  const hdrLoader = new HDRLoader();

  const totalItems = 16; // 10 textures + 5 GLBs + 1 initial HDRI
  let loaded = 0;
  const bump = (label: string) => {
    loaded += 1;
    onProgress?.(label, 0.1 + 0.78 * Math.min(1, loaded / totalItems));
  };

  const loadTex = async (url: string, isColor: boolean, label: string): Promise<THREE.Texture> => {
    const tex = await texLoader.loadAsync(url);
    bump(label);
    return configureTilingTexture(tex, isColor);
  };

  const loadModel = async (url: string, label: string): Promise<GLTF> => {
    const gltf = await gltfLoader.loadAsync(url);
    bump(label);
    return gltf;
  };

  const hdriCache: Partial<Record<keyof V3Manifest['hdris'], THREE.DataTexture>> = {};
  const hdriPending = new Map<keyof V3Manifest['hdris'], Promise<THREE.DataTexture>>();

  const loadHdri = async (key: keyof V3Manifest['hdris']): Promise<THREE.DataTexture> => {
    const cached = hdriCache[key];
    if (cached) return cached;
    const inflight = hdriPending.get(key);
    if (inflight) return inflight;
    const p = hdrLoader.loadAsync(manifest.hdris[key]).then((hdr) => {
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      hdr.colorSpace = THREE.LinearSRGBColorSpace;
      hdr.needsUpdate = true;
      hdriCache[key] = hdr;
      hdriPending.delete(key);
      return hdr;
    });
    hdriPending.set(key, p);
    return p;
  };

  const [
    basaltAlbedo,
    basaltNormal,
    basaltArm,
    karstAlbedo,
    karstNormal,
    karstArm,
    mossAlbedo,
    mossNormal,
    mossArm,
    waterNormal,
    canyonLeft,
    canyonRight,
    headlands,
    vessel,
    shoreRocks,
    initialHdri,
  ] = await Promise.all([
    loadTex(manifest.textures.basalt.albedo, true, 'Loading 2K Basalt Rock PBR'),
    loadTex(manifest.textures.basalt.normal, false, 'Loading 2K Basalt Rock PBR'),
    loadTex(manifest.textures.basalt.arm, false, 'Loading 2K Basalt Rock PBR'),
    loadTex(manifest.textures.karst.albedo, true, 'Loading 2K Karst Strata PBR'),
    loadTex(manifest.textures.karst.normal, false, 'Loading 2K Karst Strata PBR'),
    loadTex(manifest.textures.karst.arm, false, 'Loading 2K Karst Strata PBR'),
    loadTex(manifest.textures.moss.albedo, true, 'Loading 2K Alpine Moss PBR'),
    loadTex(manifest.textures.moss.normal, false, 'Loading 2K Alpine Moss PBR'),
    loadTex(manifest.textures.moss.arm, false, 'Loading 2K Alpine Moss PBR'),
    loadTex(manifest.textures.waterNormal, false, 'Loading Wave Normal Map'),
    loadModel(manifest.models.canyonLeft, 'Streaming Sculpted Canyon Walls'),
    loadModel(manifest.models.canyonRight, 'Streaming Sculpted Canyon Walls'),
    loadModel(manifest.models.headlands, 'Streaming Fjord Headlands'),
    loadModel(manifest.models.vessel, 'Streaming Expedition Vessel'),
    loadModel(manifest.models.shoreRocks, 'Streaming Shoreline Photogrammetry'),
    loadHdri(initialHdriKey).then((h) => {
      bump('Calibrating 32-bit HDRI Lighting');
      return h;
    }),
  ]);

  hdriCache[initialHdriKey] = initialHdri;

  const dispose = () => {
    const allTextures: THREE.Texture[] = [
      basaltAlbedo,
      basaltNormal,
      basaltArm,
      karstAlbedo,
      karstNormal,
      karstArm,
      mossAlbedo,
      mossNormal,
      mossArm,
      waterNormal,
      ...Object.values(hdriCache).filter((x): x is THREE.DataTexture => Boolean(x)),
    ];
    for (const t of allTextures) t.dispose();
  };

  return {
    manifest,
    textures: {
      basalt: { albedo: basaltAlbedo, normal: basaltNormal, arm: basaltArm },
      karst: { albedo: karstAlbedo, normal: karstNormal, arm: karstArm },
      moss: { albedo: mossAlbedo, normal: mossNormal, arm: mossArm },
      waterNormal,
    },
    models: {
      canyonLeft,
      canyonRight,
      headlands,
      vessel,
      shoreRocks,
    },
    hdris: hdriCache,
    loadHdri,
    dispose,
  };
}
