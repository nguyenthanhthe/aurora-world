import * as THREE from 'three/webgpu';
import {
  attribute,
  color,
  float,
  mix,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  texture,
  triplanarTextures,
} from 'three/tsl';
import type { LoadedPbrMaps } from '../assets/registry';

// Fast 5-fetch TSL PBR terrain shader (3.6x fewer texture samples than 18-fetch dual triplanar!)
// Rock uses true triplanarTextures (3 fetches) for zero cliff stretching; grass & snow use XZ planar (1 fetch each)
// Source: https://github.com/mrdoob/three.js/blob/dev/docs/pages/TSL.html
export function createTerrainNodeMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.86,
    metalness: 0.02,
  });

  const rockTex = texture(pbrMaps.rock.albedo);
  const rockCol = triplanarTextures(rockTex, rockTex, rockTex, float(0.022), positionWorld, normalWorld)
    .xyz.mul(color(0xd8d4c8));

  // Real CC0 Poly Haven grass albedo already encodes natural green in sRGB; tint with bright sunlit alpine hues (no dark double-multiply!)
  const grassCol = texture(pbrMaps.grass.albedo, positionWorld.xz.mul(0.032))
    .xyz.mul(float(1.38));

  const snowCol = texture(pbrMaps.snow.albedo, positionWorld.xz.mul(0.025))
    .xyz.mul(color(0xf0f5ff));

  // Procedural multi-scale alpine forest & limestone strata richness (zero extra texture fetches)
  const macroWave = sin(positionWorld.x.mul(0.0045).add(sin(positionWorld.z.mul(0.004)).mul(2.1)))
    .mul(0.5)
    .add(0.5);
  const forestNoise = sin(positionWorld.x.mul(0.09).add(positionWorld.z.mul(0.07)))
    .mul(sin(positionWorld.y.mul(0.11).sub(positionWorld.x.mul(0.05))))
    .mul(0.14)
    .add(0.96);
  const strataBand = sin(positionWorld.y.mul(0.18).add(macroWave.mul(2.6))).mul(0.12).add(0.94);

  // Lush alpine emerald forest/moss carpets valley meadows & curved ring flanks; weathered cliff rock shows on steep overhangs
  const slopeUp = normalWorld.y;
  const grassMask = smoothstep(-0.06, 0.34, slopeUp).mul(
    float(1.0).sub(smoothstep(245.0, 325.0, positionWorld.y))
  );
  const snowMask = smoothstep(255.0, 355.0, positionWorld.y).mul(smoothstep(0.32, 0.68, slopeUp));

  // Vertex color: R = baked AO, G = wetness, B = subtle alpine meadow violet speckle
  const vData = attribute('color', 'vec3');
  const ao = vData.x.clamp(0.45, 1.0);
  const wetness = vData.y.clamp(0.0, 1.0);
  const flowerTint = vData.z.clamp(0.0, 1.0);

  const lushForest = grassCol.mul(forestNoise).mul(mix(color(0x9cd176), color(0xd8e890), macroWave));
  const meadow = mix(lushForest, color(0x6e78b8), flowerTint.mul(0.14));
  const rockStrata = rockCol.mul(strataBand);

  let surface = mix(rockStrata, meadow, grassMask);
  surface = mix(surface, snowCol, snowMask);
  surface = mix(surface, surface.mul(color(0x5a6860)), wetness.mul(0.45));
  surface = surface.mul(ao);

  const finalRough = mix(mix(float(0.84), float(0.9), grassMask), float(0.24), wetness.mul(0.72));

  mat.colorNode = surface;
  mat.roughnessNode = finalRough;
  return mat;
}

export function createLimestoneNodeMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.82,
    metalness: 0.03,
  });

  const rockTex = texture(pbrMaps.rock.albedo);
  const rockCol = triplanarTextures(rockTex, rockTex, rockTex, float(0.018), positionWorld, normalWorld)
    .xyz.mul(color(0xd8d7cc));
  const mossCol = texture(pbrMaps.grass.albedo, positionWorld.xz.mul(0.035))
    .xyz.mul(color(0xa2cf7c)).mul(float(1.25));

  const strata = sin(positionWorld.y.mul(0.24)).mul(0.1).add(0.93);
  const topMoss = smoothstep(0.36, 0.72, normalWorld.y);
  const vAo = attribute('color', 'vec3').x.clamp(0.45, 1.0);

  mat.colorNode = mix(rockCol.mul(strata), mossCol, topMoss).mul(vAo);
  return mat;
}

export function createHorizonRingMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.64,
    metalness: 0.12,
  });

  const baseTex = texture(pbrMaps.rock.albedo, positionWorld.xy.mul(0.0012)).xyz;
  // Subtle concentric architectural horizon bands along radial distance (no harsh zebra stripes)
  const radial = positionWorld.x.mul(positionWorld.x).add(positionWorld.y.mul(positionWorld.y)).sqrt();
  const ribPattern = sin(radial.mul(0.045)).mul(0.5).add(0.5);
  mat.colorNode = mix(color(0xc0c5bd), color(0xe8eae2), ribPattern).mul(baseTex.mul(0.22).add(0.84));
  return mat;
}
