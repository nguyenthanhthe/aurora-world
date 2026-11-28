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

// Three.js TSL triplanarTextures PBR terrain & megastructure material suite
// Source: https://github.com/mrdoob/three.js/blob/dev/docs/pages/TSL.html
export function createTerrainNodeMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.88,
    metalness: 0.02,
  });

  const rockTex = texture(pbrMaps.rock.albedo);
  const grassTex = texture(pbrMaps.grass.albedo);
  const snowTex = texture(pbrMaps.snow.albedo);
  const rockRough = texture(pbrMaps.rock.roughness);

  const macroScale = float(0.014);
  const detailScale = float(0.068);

  const rockMacro = triplanarTextures(rockTex, rockTex, rockTex, macroScale, positionWorld, normalWorld).xyz;
  const rockDetail = triplanarTextures(rockTex, rockTex, rockTex, detailScale, positionWorld, normalWorld).xyz;
  const rockCol = mix(rockMacro, rockDetail, 0.35).mul(color(0xc8c7be));

  const grassMacro = triplanarTextures(grassTex, grassTex, grassTex, float(0.02), positionWorld, normalWorld).xyz;
  const grassDetail = triplanarTextures(grassTex, grassTex, grassTex, float(0.09), positionWorld, normalWorld).xyz;
  // Lush alpine emerald color grading matching the 11 reference scenes
  const grassCol = mix(grassMacro, grassDetail, 0.32).mul(color(0x88b86a));

  const snowCol = triplanarTextures(snowTex, snowTex, snowTex, float(0.024), positionWorld, normalWorld)
    .xyz.mul(color(0xf4f8ff));

  // Macro organic non-repeating variation across kilometers
  const macroWave = sin(positionWorld.x.mul(0.0042).add(sin(positionWorld.z.mul(0.0038)).mul(2.1)))
    .mul(0.5)
    .add(0.5);
  const strataBand = sin(positionWorld.y.mul(0.16).add(macroWave.mul(3.0))).mul(0.08).add(0.95);

  const slopeUp = normalWorld.y.clamp(0.0, 1.0);
  const grassMask = smoothstep(0.62, 0.82, slopeUp).mul(
    float(1.0).sub(smoothstep(215.0, 290.0, positionWorld.y))
  );
  const snowMask = smoothstep(235.0, 345.0, positionWorld.y).mul(smoothstep(0.45, 0.72, slopeUp));

  // Baked vertex color encodes: R = AO, G = wetness, B = wildflower/tint warmth
  const vData = attribute('color', 'vec3');
  const ao = vData.x.clamp(0.35, 1.05);
  const wetness = vData.y.clamp(0.0, 1.0);
  const flowerTint = vData.z.clamp(0.0, 1.0);

  const meadowWithFlowers = mix(grassCol, color(0x6d79b8), flowerTint.mul(0.42));
  const rockStrata = rockCol.mul(strataBand);
  let surface = mix(rockStrata, meadowWithFlowers, grassMask);
  surface = mix(surface, snowCol, snowMask);

  // Damp darkened rock near rivers, lakes, and waterfall plunge pools
  surface = mix(surface, surface.mul(color(0x5d6760)), wetness.mul(0.48));
  surface = surface.mul(mix(float(0.88), float(1.08), macroWave)).mul(ao);

  const baseRough = triplanarTextures(rockRough, rockRough, rockRough, float(0.035), positionWorld, normalWorld).x;
  const finalRough = mix(
    mix(baseRough.mul(0.5).add(0.48), float(0.84), grassMask),
    float(0.24),
    wetness.mul(0.75)
  ).clamp(0.18, 0.96);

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
  const grassTex = texture(pbrMaps.grass.albedo);
  const rockCol = triplanarTextures(rockTex, rockTex, rockTex, float(0.018), positionWorld, normalWorld)
    .xyz.mul(color(0xe7e6dc));
  const mossCol = triplanarTextures(grassTex, grassTex, grassTex, float(0.03), positionWorld, normalWorld)
    .xyz.mul(color(0x6e9d55));

  const strata = sin(positionWorld.y.mul(0.24)).mul(0.09).add(0.94);
  const topMoss = smoothstep(0.66, 0.86, normalWorld.y);
  const vAo = attribute('color', 'vec3').x.clamp(0.4, 1.05);

  mat.colorNode = mix(rockCol.mul(strata), mossCol, topMoss).mul(vAo);
  return mat;
}

export function createHorizonRingMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.62,
    metalness: 0.14,
  });

  const rockTex = texture(pbrMaps.rock.albedo);
  const baseTex = triplanarTextures(rockTex, rockTex, rockTex, float(0.0025), positionWorld, normalWorld).xyz;
  const ribPattern = sin(positionWorld.x.mul(0.018).add(positionWorld.y.mul(0.012)))
    .mul(0.5)
    .add(0.5);
  const megaCol = mix(color(0x9ca4a0), color(0xe4e8e4), ribPattern).mul(baseTex.mul(0.45).add(0.65));
  mat.colorNode = megaCol;
  return mat;
}
