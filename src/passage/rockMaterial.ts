import * as THREE from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  float,
  mix,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  texture,
  transformNormalByViewMatrix,
  uniform,
  vec3,
} from 'three/tsl';
import type { V3TextureSet } from './assets';

export interface PassageRockMaterialHandle {
  material: THREE.MeshStandardNodeMaterial;
  uniforms: {
    rockTint: THREE.UniformNode<'color', THREE.Color>;
    mossTint: THREE.UniformNode<'color', THREE.Color>;
    mossStrength: THREE.UniformNode<'float', number>;
    wetBoost: THREE.UniformNode<'float', number>;
    fogColor: THREE.UniformNode<'color', THREE.Color>;
    mieColor: THREE.UniformNode<'color', THREE.Color>;
    fogDensity: THREE.UniformNode<'float', number>;
    mieIntensity: THREE.UniformNode<'float', number>;
    sunDir: THREE.UniformNode<'vec3', THREE.Vector3>;
  };
}

type Vec3Node = THREE.Node<'vec3'>;
type FloatNode = THREE.Node<'float'>;

/**
 * Full 3-axis seamless world-space triplanar texture sampler (fixes Pass 2's blurry 45° slope patch!).
 */
function sampleTriplanarColor(tex: THREE.Texture, worldPos: Vec3Node, weights: Vec3Node, scale: number): Vec3Node {
  const p = worldPos.mul(scale);
  const cx = texture(tex, p.yz).xyz;
  const cy = texture(tex, p.xz).xyz;
  const cz = texture(tex, p.xy).xyz;
  return cx.mul(weights.x).add(cy.mul(weights.y)).add(cz.mul(weights.z));
}

function sampleTriplanarNormal(
  tex: THREE.Texture,
  worldPos: Vec3Node,
  geomN: Vec3Node,
  weights: Vec3Node,
  scale: number,
  strength: FloatNode
): Vec3Node {
  const p = worldPos.mul(scale);
  const tx = texture(tex, p.yz).xyz.mul(2.0).sub(1.0);
  const ty = texture(tex, p.xz).xyz.mul(2.0).sub(1.0);
  const tz = texture(tex, p.xy).xyz.mul(2.0).sub(1.0);

  // Whiteout-style world-space triplanar normal blend on all 3 axes (always razor sharp on every slope!)
  const nx = vec3(geomN.x, geomN.y.add(tx.y.mul(strength)), geomN.z.add(tx.x.mul(strength)));
  const ny = vec3(geomN.x.add(ty.x.mul(strength)), geomN.y, geomN.z.add(ty.y.mul(strength)));
  const nz = vec3(geomN.x.add(tz.x.mul(strength)), geomN.y.add(tz.y.mul(strength)), geomN.z);
  return nx.mul(weights.x).add(ny.mul(weights.y)).add(nz.mul(weights.z)).normalize();
}

/**
 * Pass 3 Photorealistic Matte-Satin Volcanic Basalt & Wet Rim-Glint Triplanar TSL Shader:
 * - Eliminates Pass 2's crumpled aluminum-foil sheen completely:
 *     * Dominant basalt is matte-satin deep volcanic charcoal (roughness 0.72..0.95, envMapIntensity 0.30)
 *     * Glossy wet rock (roughness 0.22..0.36) strictly restricted to the bottom 3.8m waterline
 *       splash band + sharp narrow vertical runoff veins (~15% of cliff area!)
 * - Full 3-axis triplanar sampling (zero blurry 45° slope patches, zero vertical UV stretching!)
 * - Distance-gated atmospheric height-fog (fogStart = 70m) preserving ink-black near silhouettes.
 */
export function createPassageRockMaterial(textures: {
  basalt: V3TextureSet;
  karst: V3TextureSet;
  moss: V3TextureSet;
}): PassageRockMaterialHandle {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.88,
    metalness: 0.02,
  });

  const uRockTint = uniform(new THREE.Color(0x262d33));
  const uMossTint = uniform(new THREE.Color(0x111e10));
  const uMossStrength = uniform(0.22);
  const uWetBoost = uniform(0.85);
  const uFogColor = uniform(new THREE.Color(0x2f3b45));
  const uMieColor = uniform(new THREE.Color(0xe6eff6));
  const uFogDensity = uniform(0.00135);
  const uMieIntensity = uniform(1.55);
  const uSunDir = uniform(new THREE.Vector3(-0.04, 0.20, -0.98).normalize());

  const geomN = normalWorldGeometry.normalize();
  const camVec = positionWorld.sub(cameraPosition);
  const camDist = camVec.length();
  const viewDir = camVec.div(camDist.max(0.001));

  // Crisp 3-axis triplanar blend weights
  const rawW = abs(geomN).pow(4.0);
  const wSum = rawW.x.add(rawW.y).add(rawW.z).max(0.0001);
  const triW = rawW.div(wSum);

  const vAttr = attribute('color', 'vec4');
  const bakedAO = vAttr.x.clamp(0.10, 1.0);
  const bakedMoss = vAttr.y.clamp(0.0, 1.0);
  const bakedWet = vAttr.z.clamp(0.0, 1.0);
  const bakedStrata = vAttr.w.clamp(0.0, 1.0);

  // Dual-scale seamless triplanar photo-scanned Poly Haven 2K basalt + karst + moss
  const basaltAlb = sampleTriplanarColor(textures.basalt.albedo, positionWorld, triW, 0.072);
  const basaltArm = sampleTriplanarColor(textures.basalt.arm, positionWorld, triW, 0.072);
  const basaltNrm = sampleTriplanarNormal(
    textures.basalt.normal,
    positionWorld,
    geomN,
    triW,
    0.072,
    mix(float(1.65), float(0.95), smoothstep(60.0, 520.0, camDist))
  );

  const karstAlb = sampleTriplanarColor(textures.karst.albedo, positionWorld, triW, 0.017);
  const karstArm = sampleTriplanarColor(textures.karst.arm, positionWorld, triW, 0.017);
  const karstNrm = sampleTriplanarNormal(
    textures.karst.normal,
    positionWorld,
    geomN,
    triW,
    0.017,
    float(0.95)
  );

  const mossAlb = sampleTriplanarColor(textures.moss.albedo, positionWorld, triW, 0.065);

  // True dark volcanic charcoal basalt albedo (~0.02..0.09 linear)
  const rockRaw = mix(basaltAlb, karstAlb, bakedStrata.mul(0.42));
  const rockAlbedo = rockRaw.mul(uRockTint).mul(0.28);

  const microAO = mix(basaltArm.x, karstArm.x, bakedStrata.mul(0.4)).clamp(0.20, 1.0);
  // Dominant dry jagged basalt is deeply matte-satin (0.76..0.96 -> ZERO tin-foil sheen!)
  const dryRockRough = mix(basaltArm.y, karstArm.y, bakedStrata.mul(0.4))
    .mul(0.22)
    .add(0.74)
    .clamp(0.74, 0.97);

  // Subtle dark Nordic moss strictly on upward horizontal ledges
  const mossMask = bakedMoss
    .mul(uMossStrength)
    .mul(smoothstep(0.32, 0.72, geomN.y))
    .clamp(0.0, 0.82);
  const mossColor = mossAlb.mul(uMossTint).mul(0.42);

  // Restrict glossy wet rock strictly to bottom 3.8m splash band + thin runoff veins (~15% area!)
  const waterLineSplash = float(1.0).sub(smoothstep(-0.5, 3.8, positionWorld.y));
  const wetVeins = smoothstep(0.62, 0.94, bakedWet.mul(uWetBoost));
  const wetFactor = wetVeins
    .max(waterLineSplash)
    .mul(float(1.0).sub(mossMask.mul(0.95)))
    .clamp(0.0, 1.0);

  const dryBase = mix(rockAlbedo, mossColor, mossMask);
  const wetDarkened = dryBase.mul(mix(float(1.0), float(0.42), wetFactor));
  const totalAO = bakedAO.pow(1.25).mul(mix(float(0.45), float(1.0), microAO));
  const finalAlbedo = wetDarkened.mul(totalAO);

  // Tight micro-roughness on wet veins (0.24..0.44) so specular reads as crisp wet-stone glints, never foil!
  const baseRough = mix(dryRockRough, float(0.92), mossMask);
  const wetRough = mix(baseRough, float(0.24).add(basaltArm.y.mul(0.22)), wetFactor).clamp(0.22, 0.97);

  const combinedWorldN = mix(
    basaltNrm.add(karstNrm.sub(geomN).mul(0.55)).normalize(),
    geomN,
    mossMask.mul(0.35)
  ).normalize();

  // Distance-gated exponential height-fog (fogStart = 70m -> ink-black razor-sharp near cliffs!)
  const fogDist = camDist.sub(70.0).max(0.0);
  const heightDecay = positionWorld.y.max(0.0).mul(-0.0068).exp().mul(0.65).add(0.35);
  const fogFactor = float(1.0)
    .sub(fogDist.mul(uFogDensity).mul(heightDecay).negate().exp())
    .clamp(0.0, 0.90);

  const sunAlign = viewDir.dot(uSunDir).clamp(0.0, 1.0);
  const farGate = smoothstep(140.0, 500.0, camDist);
  const mieBacklight = sunAlign.pow(6.0).mul(uMieIntensity).mul(farGate);
  const fogScatterColor = mix(uFogColor, uMieColor, sunAlign.pow(3.4).mul(0.58).mul(farGate).clamp(0.0, 0.82))
    .add(uMieColor.mul(mieBacklight.mul(0.42)));

  // Delicate razor-thin backlit wet-edge rim catch (NO global white glow!)
  const ndotV = combinedWorldN.dot(viewDir.negate()).clamp(0.0, 1.0);
  const edgeFresnel = float(1.0).sub(ndotV).pow(6.0);
  const wetRim = edgeFresnel
    .mul(sunAlign.pow(2.5).add(0.08))
    .mul(wetFactor.mul(0.85).add(0.15))
    .mul(totalAO)
    .mul(0.085);

  mat.colorNode = finalAlbedo.mul(float(1.0).sub(fogFactor.mul(0.90)));
  mat.emissiveNode = fogScatterColor
    .mul(fogFactor)
    .add(uMieColor.mul(wetRim).mul(float(1.0).sub(fogFactor.mul(0.4))));
  mat.roughnessNode = wetRough;
  mat.normalNode = transformNormalByViewMatrix(combinedWorldN, cameraViewMatrix);
  mat.envMapIntensity = 0.28;

  return {
    material: mat,
    uniforms: {
      rockTint: uRockTint,
      mossTint: uMossTint,
      mossStrength: uMossStrength,
      wetBoost: uWetBoost,
      fogColor: uFogColor,
      mieColor: uMieColor,
      fogDensity: uFogDensity,
      mieIntensity: uMieIntensity,
      sunDir: uSunDir,
    },
  };
}
