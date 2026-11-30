import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  color,
  cos,
  dFdx,
  dFdy,
  float,
  min,
  mix,
  normalWorldGeometry,
  positionWorld,
  select,
  sin,
  smoothstep,
  texture,
  transformNormalByViewMatrix,
  vec2,
  vec3,
} from 'three/tsl';
import type { LoadedPbrMaps } from '../assets/registry';
import { sampleCloudShadow } from '../engine/clouds';

// Analytical contact darkening across hero architecture plinths, #8 citadel pylons & saucer ring,
// #6 basalt mesa talus apron, and foreground #10/#5 oak canopies (zero extra texture fetches)
export const sampleContactDarkening = Fn(([worldXZ]: [typeof positionWorld.xz]) => {
  // #1 Valley Palace stepped plinth (0, 2250), half-extents [128, 24] + 22m apron
  const palDx = abs(worldXZ.x).sub(128.0).max(0.0);
  const palDz = abs(worldXZ.y.sub(2250.0)).sub(24.0).max(0.0);
  const aoPalace = mix(float(0.60), float(1.0), smoothstep(0.0, 22.0, vec2(palDx, palDz).length()));

  // #10 Valley Castle (-45, -535), half-extents [18, 14] + 15m apron
  const casDx = abs(worldXZ.x.add(45.0)).sub(18.0).max(0.0);
  const casDz = abs(worldXZ.y.add(535.0)).sub(14.0).max(0.0);
  const aoCastle = mix(float(0.62), float(1.0), smoothstep(0.0, 15.0, vec2(casDx, casDz).length()));

  // #2 Cloudgate Temple (-1750, -1550), 108m wings
  const dCloudgate = worldXZ.distance(vec2(-1750.0, -1550.0));
  const aoCloudgate = mix(float(0.64), float(1.0), smoothstep(55.0, 118.0, dCloudgate));

  // #4 Titan Village (-1540, 1260), half-extents [175, 100] + 22m apron
  const vilDx = abs(worldXZ.x.add(1540.0)).sub(175.0).max(0.0);
  const vilDz = abs(worldXZ.y.sub(1260.0)).sub(100.0).max(0.0);
  const aoVillage = mix(float(0.68), float(1.0), smoothstep(0.0, 22.0, vec2(vilDx, vilDz).length()));

  // #8 Aurora Citadel 4 symmetric pylons at (0 +- 162.6, -1600 +- 162.6) + 600m saucer overhang
  const citRel = vec2(abs(worldXZ.x), abs(worldXZ.y.add(1600.0)));
  const dPylon = citRel.distance(vec2(162.6, 162.6));
  const aoPylons = mix(float(0.58), float(1.0), smoothstep(14.0, 44.0, dPylon));
  const dCitadel = worldXZ.distance(vec2(0.0, -1600.0));
  const saucerRing = smoothstep(125.0, 165.0, dCitadel).mul(
    float(1.0).sub(smoothstep(275.0, 325.0, dCitadel))
  );
  const aoCitadelRing = float(1.0).sub(saucerRing.mul(0.24));

  // #9 Bay Terrace City lower plaza (-1930, -330)
  const dBay = worldXZ.distance(vec2(-1930.0, -330.0));
  const aoBay = mix(float(0.68), float(1.0), smoothstep(22.0, 56.0, dBay));

  // #6 Basalt Mesa talus apron (-680, -2350), r in [155, 325]
  const dMesa = worldXZ.distance(vec2(-680.0, -2350.0));
  const mesaApron = smoothstep(155.0, 215.0, dMesa).mul(
    float(1.0).sub(smoothstep(245.0, 325.0, dMesa))
  );
  const aoMesa = float(1.0).sub(mesaApron.mul(0.26));

  // #10 foreground hero oaks dappled canopy footprints
  const dOak1 = worldXZ.distance(vec2(42.0, -165.0));
  const dOak2 = worldXZ.distance(vec2(138.0, -155.0));
  const dOak3 = worldXZ.distance(vec2(-72.0, -215.0));
  const dOak4 = worldXZ.distance(vec2(115.0, -310.0));
  const dOak5 = worldXZ.distance(vec2(-110.0, -390.0));
  const nearestOak = min(min(min(dOak1, dOak2), min(dOak3, dOak4)), dOak5);
  const aoOaks = mix(float(0.68), float(1.0), smoothstep(4.5, 16.5, nearestOak));

  // #5 Canopy Oculus & conifer grove understory dappled shade
  const dOculus = worldXZ.distance(vec2(1450.0, 580.0));
  const oculusBand = smoothstep(65.0, 120.0, dOculus).mul(
    float(1.0).sub(smoothstep(340.0, 425.0, dOculus))
  );
  const dapple = sin(worldXZ.x.mul(0.14)).mul(cos(worldXZ.y.mul(0.14))).mul(0.5).add(0.5);
  const aoCanopy = float(1.0).sub(oculusBand.mul(dapple.mul(0.16).add(0.08)));

  const structureMin = min(
    min(min(aoPalace, aoCastle), min(aoCloudgate, aoVillage)),
    min(min(aoPylons, aoBay), aoOaks)
  );
  return structureMin.mul(aoCitadelRing).mul(aoMesa).mul(aoCanopy).clamp(0.54, 1.0);
});

type Vec3Node = THREE.Node<'vec3'>;
type Vec2Node = THREE.Node<'vec2'>;
type FloatNode = THREE.Node<'float'>;
type BoolNode = THREE.Node<'bool'>;

export const BIPLANAR_AXIS_THRESHOLD = 0.42;

export function buildBiplanarBasis(worldPos: Vec3Node, worldNormalGeom: Vec3Node, scale: number) {
  const p = worldPos.mul(scale);
  const n = abs(worldNormalGeom);
  const dpdx = dFdx(p);
  const dpdy = dFdy(p);

  // Strict tie-broken major & secondary axes so the two taps are always distinct
  const xBest = n.x.greaterThanEqual(n.y).and(n.x.greaterThanEqual(n.z));
  const yBest = xBest.not().and(n.y.greaterThanEqual(n.z));
  const xWorst = xBest.not().and(n.x.lessThanEqual(n.y)).and(n.x.lessThanEqual(n.z));
  const yWorst = xWorst.not().and(yBest.not()).and(n.y.lessThanEqual(n.z));
  const xSec = xBest.not().and(xWorst.not());
  const ySec = yBest.not().and(yWorst.not());

  const uv0 = select(xBest, p.yz, select(yBest, p.xz, p.xy));
  const dx0 = select(xBest, dpdx.yz, select(yBest, dpdx.xz, dpdx.xy));
  const dy0 = select(xBest, dpdy.yz, select(yBest, dpdy.xz, dpdy.xy));
  const w0 = select(xBest, n.x, select(yBest, n.y, n.z));

  const uv1 = select(xSec, p.yz, select(ySec, p.xz, p.xy));
  const dx1 = select(xSec, dpdx.yz, select(ySec, dpdx.xz, dpdx.xy));
  const dy1 = select(xSec, dpdy.yz, select(ySec, dpdy.xz, dpdy.xy));
  const w1 = select(xSec, n.x, select(ySec, n.y, n.z));

  const wRaw0 = w0.sub(BIPLANAR_AXIS_THRESHOLD).max(0.0);
  const wRaw1 = w1.sub(BIPLANAR_AXIS_THRESHOLD).max(0.0);
  const wSum = wRaw0.add(wRaw1).max(0.0001);

  return {
    xBest,
    yBest,
    xSec,
    ySec,
    uv0,
    dx0,
    dy0,
    bw0: wRaw0.div(wSum),
    uv1,
    dx1,
    dy1,
    bw1: wRaw1.div(wSum),
  };
}

function sampleBiplanarScalar(
  tex: THREE.Texture,
  basis: ReturnType<typeof buildBiplanarBasis>
) {
  const s0 = texture(tex, basis.uv0).grad(basis.dx0, basis.dy0);
  const s1 = texture(tex, basis.uv1).grad(basis.dx1, basis.dy1);
  return s0.mul(basis.bw0).add(s1.mul(basis.bw1));
}

function swizzleOpenGLNormalAxis(
  geomNormal: Vec3Node,
  tangentSample: Vec3Node,
  isX: BoolNode,
  isY: BoolNode,
  strength: FloatNode
): Vec3Node {
  const t = tangentSample.mul(2.0).sub(1.0);
  const tx = t.x.mul(strength);
  const ty = t.y.mul(strength);
  const wx = select(isX, float(1.0), float(0.0));
  const wy = select(isY, float(1.0), float(0.0));
  const wz = float(1.0).sub(wx).sub(wy);
  const scaleN = vec3(
    mix(float(1.0), t.z, wx),
    mix(float(1.0), t.z, wy),
    mix(float(1.0), t.z, wz)
  );
  const deltaN = vec3(
    tx.mul(wy.add(wz)),
    tx.mul(wx).add(ty.mul(wz)),
    ty.mul(wx.add(wy))
  );
  return geomNormal.mul(scaleN).add(deltaN);
}

function sampleBiplanarWorldNormal(
  tex: THREE.Texture,
  geomNormal: Vec3Node,
  basis: ReturnType<typeof buildBiplanarBasis>,
  strength: FloatNode
): Vec3Node {
  const n0Sample = texture(tex, basis.uv0).grad(basis.dx0, basis.dy0).xyz;
  const n1Sample = texture(tex, basis.uv1).grad(basis.dx1, basis.dy1).xyz;
  const wn0 = swizzleOpenGLNormalAxis(geomNormal, n0Sample, basis.xBest, basis.yBest, strength);
  const wn1 = swizzleOpenGLNormalAxis(geomNormal, n1Sample, basis.xSec, basis.ySec, strength);
  return wn0.mul(basis.bw0).add(wn1.mul(basis.bw1)).normalize();
}

function samplePlanarXZWorldNormal(
  tex: THREE.Texture,
  geomNormal: Vec3Node,
  uvXZ: Vec2Node,
  strength: FloatNode
): Vec3Node {
  const t = texture(tex, uvXZ).xyz.mul(2.0).sub(1.0);
  return vec3(
    geomNormal.x.add(t.x.mul(strength)),
    geomNormal.y.mul(t.z),
    geomNormal.z.add(t.y.mul(strength))
  ).normalize();
}

// 12-fetch full TSL PBR terrain shader: 2-tap Biplanar Rock (6) + Planar XZ Grass (3) + Planar XZ Snow (3)
export function createTerrainNodeMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.86,
    metalness: 0.02,
  });

  const geomN = normalWorldGeometry.normalize();
  const camDist = cameraPosition.sub(positionWorld).length();
  const detailFade = mix(float(0.38), float(1.0), smoothstep(420.0, 55.0, camDist));
  const closeFade = smoothstep(160.0, 22.0, camDist);

  // Rock: 6 fetches (albedo + normal + roughness via 2-tap Biplanar with explicit .grad())
  const rockBasis = buildBiplanarBasis(positionWorld, geomN, 0.022);
  const rockRaw = sampleBiplanarScalar(pbrMaps.rock.albedo, rockBasis).xyz;
  const rockWorldN = sampleBiplanarWorldNormal(
    pbrMaps.rock.normal,
    geomN,
    rockBasis,
    detailFade.mul(1.05)
  );
  const rockRough = sampleBiplanarScalar(pbrMaps.rock.roughness, rockBasis).x.clamp(0.68, 0.96);

  // Grass: 3 fetches (planar XZ albedo + normal + roughness)
  const grassUV = positionWorld.xz.mul(0.036);
  const grassCol = texture(pbrMaps.grass.albedo, grassUV).xyz.mul(float(1.42));
  const grassWorldN = samplePlanarXZWorldNormal(
    pbrMaps.grass.normal,
    geomN,
    grassUV,
    detailFade.mul(0.78)
  );
  const grassRough = texture(pbrMaps.grass.roughness, grassUV).x.clamp(0.84, 0.98);

  // Snow: 3 fetches (planar XZ albedo + normal + roughness)
  const snowUV = positionWorld.xz.mul(0.025);
  const snowCol = texture(pbrMaps.snow.albedo, snowUV).xyz.mul(color(0xedf3ff));
  const snowWorldN = samplePlanarXZWorldNormal(
    pbrMaps.snow.normal,
    geomN,
    snowUV,
    detailFade.mul(0.62)
  );
  const snowRough = texture(pbrMaps.snow.roughness, snowUV).x.clamp(0.48, 0.86);

  // Multi-octave macro/micro anti-tiling + limestone strata + cavity AO (0 extra fetches)
  const macroWave = sin(positionWorld.x.mul(0.0045).add(sin(positionWorld.z.mul(0.004)).mul(2.1)))
    .mul(0.5)
    .add(0.5);
  const macroHue = sin(positionWorld.x.mul(0.0028).add(cos(positionWorld.z.mul(0.0031)).mul(1.8)))
    .mul(0.5)
    .add(0.5);
  const macroPatch = sin(positionWorld.x.mul(0.011).sub(positionWorld.z.mul(0.009)))
    .mul(cos(positionWorld.y.mul(0.015)))
    .mul(0.11)
    .add(0.95);
  const forestNoise = sin(positionWorld.x.mul(0.09).add(positionWorld.z.mul(0.07)))
    .mul(sin(positionWorld.y.mul(0.11).sub(positionWorld.x.mul(0.05))))
    .mul(0.15)
    .add(0.95);
  const microGrain = sin(positionWorld.x.mul(0.24).add(positionWorld.y.mul(0.31)))
    .mul(cos(positionWorld.z.mul(0.27).sub(positionWorld.y.mul(0.19))))
    .mul(0.08)
    .mul(closeFade)
    .add(1.0);

  const strataBand = sin(positionWorld.y.mul(0.20).add(macroWave.mul(2.8))).mul(0.16).add(0.91);
  const rockCrevice = smoothstep(0.18, 0.64, rockRaw.r).mul(0.42).add(0.58);
  const rockCol = rockRaw
    .mul(mix(color(0xa8a499), color(0xd4cfc2), macroHue))
    .mul(macroPatch)
    .mul(microGrain)
    .mul(strataBand)
    .mul(rockCrevice);

  const slopeUp = geomN.y;
  const strataBreak = strataBand.sub(0.91).mul(0.52).add(macroPatch.sub(0.95).mul(0.45));
  const grassMask = smoothstep(0.56, 0.82, slopeUp.add(strataBreak)).mul(
    float(1.0).sub(smoothstep(235.0, 315.0, positionWorld.y))
  );
  const snowMask = smoothstep(255.0, 355.0, positionWorld.y).mul(smoothstep(0.32, 0.68, slopeUp));

  // Vertex color: R = baked AO, G = wetness, B = subtle alpine meadow violet speckle
  const vData = attribute('color', 'vec3');
  const ao = vData.x.clamp(0.45, 1.0);
  const wetness = vData.y.clamp(0.0, 1.0);
  const flowerTint = vData.z.clamp(0.0, 1.0);

  // Cliff-toe scree & concavity AO where steep rock transitions to meadow
  const cliffToe = smoothstep(0.42, 0.64, slopeUp).mul(
    float(1.0).sub(smoothstep(0.64, 0.88, slopeUp))
  );
  const cliffToeAo = float(1.0).sub(cliffToe.mul(0.18));

  const deepMoss = color(0x44602e);
  const sunlitMeadow = color(0x6f893f);
  const dryRidgeGrass = color(0x948d52);
  const grassTone = mix(mix(deepMoss, sunlitMeadow, macroWave), dryRidgeGrass, macroHue.mul(0.38));

  const lushForest = grassCol
    .mul(forestNoise)
    .mul(microGrain)
    .mul(grassTone)
    .mul(float(1.65));
  const screeBlended = mix(lushForest, rockRaw.mul(0.55).add(0.45).mul(color(0x6e695c)), cliffToe.mul(0.36));
  const meadow = mix(screeBlended, color(0x6872ad), flowerTint.mul(0.14));

  const cloudSun = sampleCloudShadow(positionWorld.xz);
  const contactAo = sampleContactDarkening(positionWorld.xz);

  let surface = mix(rockCol, meadow, grassMask);
  surface = mix(surface, snowCol, snowMask);
  surface = mix(surface, surface.mul(color(0x5a6860)), wetness.mul(0.45));
  surface = surface.mul(ao).mul(cliffToeAo).mul(contactAo).mul(cloudSun);

  const baseRough = mix(mix(rockRough, grassRough, grassMask), snowRough, snowMask);
  const finalRough = mix(baseRough, float(0.22), wetness.mul(0.80));
  const finalWorldNormal = mix(mix(rockWorldN, grassWorldN, grassMask), snowWorldN, snowMask).normalize();

  mat.colorNode = surface;
  mat.roughnessNode = finalRough;
  mat.normalNode = transformNormalByViewMatrix(finalWorldNormal, cameraViewMatrix);
  return mat;
}

// 9-fetch TSL PBR limestone cliff & arch shader: 2-tap Biplanar Rock (6) + Planar XZ Moss (3)
export function createLimestoneNodeMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.86,
    metalness: 0.02,
  });

  const geomN = normalWorldGeometry.normalize();
  const camDist = cameraPosition.sub(positionWorld).length();
  const detailFade = mix(float(0.38), float(1.0), smoothstep(420.0, 55.0, camDist));
  const closeFade = smoothstep(160.0, 22.0, camDist);

  const rockBasis = buildBiplanarBasis(positionWorld, geomN, 0.018);
  const rockRaw = sampleBiplanarScalar(pbrMaps.rock.albedo, rockBasis).xyz;
  const rockWorldN = sampleBiplanarWorldNormal(
    pbrMaps.rock.normal,
    geomN,
    rockBasis,
    detailFade.mul(1.02)
  );
  const rockRough = sampleBiplanarScalar(pbrMaps.rock.roughness, rockBasis).x.clamp(0.72, 0.96);

  const mossUV = positionWorld.xz.mul(0.036);
  const mossTone = mix(
    color(0x4f6d34),
    color(0x6f8b42),
    sin(positionWorld.x.mul(0.012).add(positionWorld.z.mul(0.01))).mul(0.5).add(0.5)
  );
  const mossCol = texture(pbrMaps.grass.albedo, mossUV)
    .xyz.mul(mossTone)
    .mul(float(1.65));
  const mossWorldN = samplePlanarXZWorldNormal(
    pbrMaps.grass.normal,
    geomN,
    mossUV,
    detailFade.mul(0.72)
  );
  const mossRough = texture(pbrMaps.grass.roughness, mossUV).x.clamp(0.84, 0.98);

  const macroTone = sin(positionWorld.x.mul(0.006).add(positionWorld.z.mul(0.005)))
    .mul(0.11)
    .add(0.94);
  const microGrain = sin(positionWorld.x.mul(0.24).sub(positionWorld.z.mul(0.21)))
    .mul(0.07)
    .mul(closeFade)
    .add(1.0);
  const strata = sin(positionWorld.y.mul(0.24).add(positionWorld.x.mul(0.012))).mul(0.14).add(0.91);
  const streak = sin(positionWorld.x.mul(0.045).add(positionWorld.z.mul(0.038))).mul(0.07).add(0.96);
  const creviceAo = smoothstep(0.18, 0.66, rockRaw.r).mul(0.36).add(0.64);
  const baseLimestone = mix(color(0xc8c5b8), color(0xdedad0), macroTone.sub(0.83).mul(4.5).clamp(0.0, 1.0));
  const rockCol = rockRaw.mul(baseLimestone).mul(microGrain).mul(strata).mul(streak).mul(creviceAo);

  const topMoss = smoothstep(0.48, 0.78, geomN.y);
  const vAo = attribute('color', 'vec3').x.clamp(0.45, 1.0);
  const cloudSun = sampleCloudShadow(positionWorld.xz);
  const contactAo = sampleContactDarkening(positionWorld.xz);

  mat.colorNode = mix(rockCol, mossCol, topMoss).mul(vAo).mul(contactAo).mul(cloudSun);
  mat.roughnessNode = mix(rockRough, mossRough, topMoss);
  mat.normalNode = transformNormalByViewMatrix(
    mix(rockWorldN, mossWorldN, topMoss).normalize(),
    cameraViewMatrix
  );
  return mat;
}

// 6-fetch TSL PBR Horizon Ring shader: 2-tap Biplanar Rock (6) + multi-scale weathered basalt-granite ribs
export function createHorizonRingMaterial(pbrMaps: LoadedPbrMaps): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.82,
    metalness: 0.08,
  });

  const geomN = normalWorldGeometry.normalize();
  const camDist = cameraPosition.sub(positionWorld).length();
  const detailFade = mix(float(0.38), float(0.95), smoothstep(3200.0, 400.0, camDist));

  const rockBasis = buildBiplanarBasis(positionWorld, geomN, 0.0042);
  const baseTex = sampleBiplanarScalar(pbrMaps.rock.albedo, rockBasis).xyz;
  const rockWorldN = sampleBiplanarWorldNormal(pbrMaps.rock.normal, geomN, rockBasis, detailFade);
  const rockRough = sampleBiplanarScalar(pbrMaps.rock.roughness, rockBasis).x.clamp(0.68, 0.94);

  const radial = positionWorld.x.mul(positionWorld.x).add(positionWorld.y.mul(positionWorld.y)).sqrt();
  const primaryRib = sin(radial.mul(0.032)).mul(0.5).add(0.5);
  const fineJoint = sin(radial.mul(0.14)).mul(0.5).add(0.5);
  const crossSeam = sin(positionWorld.x.mul(0.011).add(positionWorld.y.mul(0.009))).mul(0.5).add(0.5);
  const weatheredBasalt = color(0x59626c);
  const sunlitGranite = color(0xbec4be);
  const strataStone = mix(weatheredBasalt, sunlitGranite, primaryRib.mul(0.62).add(fineJoint.mul(0.24)).add(crossSeam.mul(0.14)));

  const upperFrost = smoothstep(2600.0, 4600.0, positionWorld.y).mul(smoothstep(0.15, 0.65, geomN.y)).mul(0.42);
  const stoneSurface = mix(strataStone.mul(baseTex.mul(0.55).add(0.52)), color(0xdbe4ef), upperFrost);
  const horizonCloudSun = mix(float(0.68), float(1.0), sampleCloudShadow(positionWorld.xz));

  mat.colorNode = stoneSurface.mul(horizonCloudSun);
  mat.roughnessNode = rockRough;
  mat.normalNode = transformNormalByViewMatrix(rockWorldN, cameraViewMatrix);
  return mat;
}
