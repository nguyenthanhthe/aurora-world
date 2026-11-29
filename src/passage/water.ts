import * as THREE from 'three/webgpu';
import {
  cameraPosition,
  cos,
  float,
  mix,
  positionLocal,
  positionWorld,
  reflector,
  screenUV,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { GERSTNER_WAVES } from './waves';

export interface PassageWaterHandle {
  group: THREE.Group;
  mesh: THREE.Mesh;
  reflectionTarget: THREE.Object3D;
  uniforms: {
    time: THREE.UniformNode<'float', number>;
    waveAmp: THREE.UniformNode<'float', number>;
    deepColor: THREE.UniformNode<'color', THREE.Color>;
    shallowColor: THREE.UniformNode<'color', THREE.Color>;
    reflectStrength: THREE.UniformNode<'float', number>;
    reflectTint: THREE.UniformNode<'color', THREE.Color>;
    reflectGain: THREE.UniformNode<'float', number>;
    specBoost: THREE.UniformNode<'float', number>;
    sunDir: THREE.UniformNode<'vec3', THREE.Vector3>;
    sunColor: THREE.UniformNode<'color', THREE.Color>;
    fogColor: THREE.UniformNode<'color', THREE.Color>;
    skyHorizon: THREE.UniformNode<'color', THREE.Color>;
    mieColor: THREE.UniformNode<'color', THREE.Color>;
    fogDensity: THREE.UniformNode<'float', number>;
    mieIntensity: THREE.UniformNode<'float', number>;
    vesselPos: THREE.UniformNode<'vec3', THREE.Vector3>;
    vesselForward: THREE.UniformNode<'vec3', THREE.Vector3>;
  };
  dispose: () => void;
}

function buildCorridorOceanGeometry(): THREE.BufferGeometry {
  const segX = 148;
  const segZ = 220;
  const geom = new THREE.PlaneGeometry(1, 1, segX, segZ);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) * 2.0;
    const v = pos.getZ(i) * 2.0;
    const wx = Math.sign(u) * (Math.abs(u) * 140.0 + Math.pow(Math.abs(u), 3.6) * 1260.0);
    const wz = -180.0 + Math.sign(v) * (Math.abs(v) * 440.0 + Math.pow(Math.abs(v), 3.2) * 1550.0);
    pos.setXYZ(i, wx, 0, wz);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Pass 4 Cinema Abyssal Fjord Ocean Shader (MeshBasicNodeMaterial):
 * - Eliminates Pass 3's MeshStandardNodeMaterial uncontrolled GGX bloom explosions (ZERO
 *   milky starboard bloom haze veiling the vessel!) and ZERO Rogaland brown HDRI bleed!
 * - Eliminates Pass 3's 2.78x dark-reflection amplifier (x/(x+0.45)*1.25 -> x/(x+1.15)*1.15),
 *   restoring deep ink-black Nordic troughs (#04090f) in Misty/Storm and pitch-black Arctic
 *   indigo + emerald reflections in Aurora Night!
 * - Seamless 100% exact horizon merge matching atmosphere.ts at rayDir.y = 0 (ZERO ruler line!)
 * - High-contrast cellular lacy bow wave, Kelvin V-wake, hull contact shadow & cliff surf foam!
 */
export function createPassageWater(
  waterNormalTex: THREE.Texture,
  isWebGPU: boolean
): PassageWaterHandle {
  const group = new THREE.Group();
  group.name = 'PassageOceanGroup';

  const uTime = uniform(0);
  const uWaveAmp = uniform(0.95);
  const uDeepColor = uniform(new THREE.Color(0x010407));
  const uShallowColor = uniform(new THREE.Color(0x040d14));
  const uReflectStrength = uniform(0.78);
  const uReflectTint = uniform(new THREE.Color(0x728ca2));
  const uReflectGain = uniform(0.36);
  const uSpecBoost = uniform(0.94);
  const uSunDir = uniform(new THREE.Vector3(-0.04, 0.20, -0.98).normalize());
  const uSunColor = uniform(new THREE.Color(0xdde8f0));
  const uFogColor = uniform(new THREE.Color(0x2b3742));
  const uSkyHorizon = uniform(new THREE.Color(0x8ea2b2));
  const uMieColor = uniform(new THREE.Color(0xe6eff6));
  const uFogDensity = uniform(0.00130);
  const uMieIntensity = uniform(1.48);
  const uVesselPos = uniform(new THREE.Vector3(0, 0, 22));
  const uVesselForward = uniform(new THREE.Vector3(0, 0, -1));

  // Real planar mirror reflection node
  const reflection = reflector({
    resolutionScale: isWebGPU ? 0.5 : 0.4,
    bounces: false,
  });
  reflection.target.rotateX(-Math.PI / 2);
  reflection.target.position.set(0, 0.0, 0);
  group.add(reflection.target);

  // Vertex stage: exact 6-octave Gerstner wave displacement matching CPU buoyancy
  const worldXZ = positionLocal.xz;
  let dispY: THREE.Node<'float'> = float(0.0);
  let dispX: THREE.Node<'float'> = float(0.0);
  let dispZ: THREE.Node<'float'> = float(0.0);
  const distFade = float(1.0).sub(smoothstep(420.0, 1450.0, worldXZ.length()));

  for (const w of GERSTNER_WAVES) {
    const k = (Math.PI * 2) / w.wavelength;
    const c = Math.sqrt(9.81 / k) * w.speed;
    const amp = float(w.amplitude).mul(uWaveAmp).mul(distFade);
    const phase = worldXZ.x
      .mul(w.dx * k)
      .add(worldXZ.y.mul(w.dz * k))
      .sub(uTime.mul(c * k));
    const sinP = sin(phase);
    const cosP = cos(phase);

    dispY = dispY.add(amp.mul(sinP));
    const horiz = amp.mul(w.steepness * 0.65).mul(cosP);
    dispX = dispX.add(horiz.mul(w.dx));
    dispZ = dispZ.add(horiz.mul(w.dz));
  }

  const displacedPos = vec3(
    positionLocal.x.add(dispX),
    positionLocal.y.add(dispY),
    positionLocal.z.add(dispZ)
  );

  // Fragment stage: crisp 4-octave high-frequency capillary ripple normals
  const pXZ = positionWorld.xz;
  const uvA = pXZ.mul(0.095).add(vec2(uTime.mul(0.028), uTime.mul(0.056)));
  const uvB = pXZ.mul(0.24).add(vec2(uTime.mul(-0.048), uTime.mul(0.082)));
  const uvC = pXZ.mul(0.58).add(vec2(uTime.mul(0.072), uTime.mul(-0.064)));
  const uvD = pXZ.mul(1.36).add(vec2(uTime.mul(-0.092), uTime.mul(-0.078)));

  const nA = texture(waterNormalTex, uvA).xyz.mul(2.0).sub(1.0);
  const nB = texture(waterNormalTex, uvB).xyz.mul(2.0).sub(1.0);
  const nC = texture(waterNormalTex, uvC).xyz.mul(2.0).sub(1.0);
  const nD = texture(waterNormalTex, uvD).xyz.mul(2.0).sub(1.0);

  const camVec = positionWorld.sub(cameraPosition);
  const camDist = camVec.length();
  const viewDir = camVec.div(camDist.max(0.001));
  const detailFade = mix(float(0.35), float(1.0), smoothstep(460.0, 26.0, camDist));
  const microFade = smoothstep(145.0, 10.0, camDist);

  const microNx = nA.x.mul(0.40).add(nB.x.mul(0.42)).add(nC.x.mul(0.36).mul(microFade)).add(nD.x.mul(0.28).mul(microFade)).mul(detailFade);
  const microNz = nA.y.mul(0.40).add(nB.y.mul(0.42)).add(nC.y.mul(0.36).mul(microFade)).add(nD.y.mul(0.28).mul(microFade)).mul(detailFade);

  // Analytic Gerstner swell slope
  let fragSlopeX: THREE.Node<'float'> = float(0.0);
  let fragSlopeZ: THREE.Node<'float'> = float(0.0);
  let fragCrest: THREE.Node<'float'> = float(0.0);
  for (const w of GERSTNER_WAVES) {
    const k = (Math.PI * 2) / w.wavelength;
    const c = Math.sqrt(9.81 / k) * w.speed;
    const amp = float(w.amplitude).mul(uWaveAmp);
    const phase = pXZ.x
      .mul(w.dx * k)
      .add(pXZ.y.mul(w.dz * k))
      .sub(uTime.mul(c * k));
    const s = amp.mul(k).mul(cos(phase));
    fragSlopeX = fragSlopeX.add(s.mul(w.dx));
    fragSlopeZ = fragSlopeZ.add(s.mul(w.dz));
    fragCrest = fragCrest.add(sin(phase).max(0.0).mul(w.steepness));
  }

  const waveWorldN = vec3(
    fragSlopeX.negate().mul(1.20).add(microNx.mul(0.95)),
    float(1.0),
    fragSlopeZ.negate().mul(1.20).add(microNz.mul(0.95))
  ).normalize();

  // Crisp choppy planar reflection UV perturbation
  const distortAmt = mix(float(0.072), float(0.022), smoothstep(18.0, 320.0, camDist));
  const reflUV = screenUV
    .flipX()
    .add(vec2(waveWorldN.x.mul(distortAmt), waveWorldN.z.mul(distortAmt.mul(1.45))))
    .clamp(vec2(0.002, 0.002), vec2(0.998, 0.998));
  reflection.uvNode = reflUV;

  // Strict Physical Schlick Fresnel (F0 = 0.02, pow 5.0 -> deep dark obsidian wave troughs!)
  const ndotV = waveWorldN.dot(viewDir.negate()).clamp(0.02, 1.0);
  const fresnel = float(0.02).add(float(0.98).mul(float(1.0).sub(ndotV).pow(5.0))).clamp(0.02, 0.86);

  const crestMask = smoothstep(0.65, 1.45, fragCrest.mul(uWaveAmp));
  const sunBack = viewDir.dot(uSunDir).clamp(0.0, 1.0);
  const waterBody = mix(uDeepColor, uShallowColor, crestMask.mul(0.32));

  // Physically faithful soft-knee reflection + subtle cold grazing skylight floor so storm wave slopes never crush to #000!
  const reflRaw = reflection.rgb.mul(uReflectTint).mul(uReflectGain);
  const reflSoft = reflRaw.div(reflRaw.add(1.15)).mul(1.15);
  const skyGlaze = uSkyHorizon.mul(0.16).mul(crestMask.mul(0.55).add(0.45));
  const reflCombined = reflSoft.max(skyGlaze);

  // Local vessel coordinates for hull contact shadow, bow-wave collar & Kelvin V-wake
  const relXZ = pXZ.sub(vec2(uVesselPos.x, uVesselPos.z));
  const fwdXZ = vec2(uVesselForward.x, uVesselForward.z).normalize();
  const rightXZ = vec2(fwdXZ.y.negate(), fwdXZ.x);
  const along = relXZ.dot(fwdXZ);
  const across = relXZ.dot(rightXZ).abs();

  // Subtle vessel contact AO shadow grounding the hull heavily in the swells
  const hullShadowAlong = float(1.0).sub(smoothstep(11.0, 18.0, along.abs()));
  const hullShadowAcross = float(1.0).sub(smoothstep(2.4, 6.2, across));
  const hullContactAO = float(1.0).sub(hullShadowAlong.mul(hullShadowAcross).mul(0.52));

  const reflectedWater = mix(
    waterBody,
    reflCombined,
    fresnel.mul(uReflectStrength).clamp(0.04, 0.84)
  ).mul(hullContactAO);

  // Needle-sharp photographic wave sparkles STRICTLY BELOW bloom threshold (<= 0.95 -> ZERO starboard bloom veil!)
  const halfVec = uSunDir.sub(viewDir).normalize();
  const ndotH = waveWorldN.dot(halfVec).clamp(0.0, 1.0);
  const needleGlint = ndotH
    .pow(580.0)
    .mul(1.05)
    .add(ndotH.pow(110.0).mul(0.14))
    .mul(uSpecBoost)
    .clamp(0.0, 0.95);
  const specContribution = uSunColor.mul(needleGlint).mul(hullContactAO);

  // Sharp cellular lacy foam breakup (NO smooth airbrushed clouds or floating polka dots!)
  const cellA = nB.z.mul(0.5).add(0.5);
  const cellB = nC.x.abs().mul(0.65).add(nD.y.abs().mul(0.55));
  const cellC = nA.x.abs().mul(0.5).add(nD.x.abs().mul(0.5));
  const cellularLace = smoothstep(0.32, 0.66, cellA.mul(cellB).mul(2.15));
  const crispFilaments = smoothstep(0.40, 0.76, cellB.mul(cellC).mul(2.65));

  const behindStern = along.add(12.2).negate().max(0.0);
  const wakeFade = float(1.0).sub(smoothstep(5.0, 92.0, behindStern)).mul(smoothstep(0.0, 2.2, behindStern));
  const kelvinArmDist = across.sub(float(2.1).add(behindStern.mul(0.31))).abs();
  const kelvinArm = float(1.0).sub(smoothstep(0.22, 2.4, kelvinArmDist)).mul(wakeFade);
  const propWash = float(1.0)
    .sub(smoothstep(0.55, 3.0, across))
    .mul(float(1.0).sub(smoothstep(0.0, 48.0, behindStern)))
    .mul(smoothstep(-1.5, 1.6, behindStern));

  // Crisp ocean-surface bow-wave & waterline breaking collar (replaces floating sprite dots completely!)
  const hullSpan = smoothstep(-14.5, -10.0, along).mul(float(1.0).sub(smoothstep(13.8, 16.4, along)));
  const hullBeamApprox = mix(float(3.6), float(0.65), smoothstep(3.5, 15.2, along));
  const distToHullEdge = across.sub(hullBeamApprox).abs();
  const bowSplashBoost = smoothstep(3.0, 14.5, along).mul(0.75).add(0.30);
  const bowCollar = float(1.0)
    .sub(smoothstep(0.08, 1.95, distToHullEdge))
    .mul(hullSpan)
    .mul(bowSplashBoost);
  // Swept divergent bow-wave shoulder foam curling off the stem
  const bowShoulderDist = across.sub(float(0.8).add(float(14.5).sub(along).max(0.0).mul(0.38))).abs();
  const bowShoulder = float(1.0)
    .sub(smoothstep(0.15, 1.85, bowShoulderDist))
    .mul(smoothstep(15.2, 11.5, along))
    .mul(smoothstep(-8.0, 4.0, along))
    .mul(0.72);

  // Boosted lacy cliff-base surging shoreline surf (dissolves foreground rock-water polygon seams!)
  const chCenterX = sin(pXZ.y.mul(0.0046)).mul(16.0).add(sin(pXZ.y.mul(0.011).add(0.6)).mul(5.0));
  const tz = pXZ.y.add(460.0).div(740.0).clamp(0.0, 1.0);
  const chHalfW = float(34.0).add(tz.pow(1.3).mul(18.0));
  const distToCliff = chHalfW.sub(pXZ.x.sub(chCenterX).abs()).max(0.0);
  const surgePulse = sin(pXZ.y.mul(0.14).add(uTime.mul(1.8))).mul(0.6).add(0.8);
  const shoreFoam = float(1.0)
    .sub(smoothstep(0.0, 4.8, distToCliff))
    .mul(smoothstep(-520.0, -440.0, pXZ.y))
    .mul(cellularLace.mul(0.72).add(crispFilaments.mul(0.55)))
    .mul(surgePulse)
    .mul(0.88);

  const whitecaps = smoothstep(1.04, 1.62, fragCrest.mul(uWaveAmp)).mul(crispFilaments).mul(0.52);

  const wakeShape = kelvinArm.mul(0.85).add(propWash.mul(0.95)).add(bowCollar.mul(1.10)).add(bowShoulder.mul(0.75)).clamp(0.0, 1.0);
  const vesselFoam = wakeShape.mul(cellularLace.mul(0.64).add(crispFilaments.mul(0.58))).clamp(0.0, 0.84);
  const totalFoam = vesselFoam.add(shoreFoam).add(whitecaps).clamp(0.0, 0.86);

  // Natural maritime silver-white foam (capped cleanly below bloom threshold!)
  const foamColor = mix(uFogColor.mul(0.68), uSunColor.mul(0.58), 0.45);
  const surfaceColor = mix(reflectedWater.add(specContribution), foamColor, totalFoam);

  // Seamless distance-gated atmospheric horizon merge matching atmosphere.ts EXACTLY at y = 0!
  const fogDist = camDist.sub(65.0).max(0.0);
  const expFog = float(1.0).sub(fogDist.mul(uFogDensity).negate().exp());
  const farHorizonMerge = smoothstep(320.0, 1180.0, camDist);
  const fogFactor = expFog.max(farHorizonMerge).clamp(0.0, 1.0);

  const farGate = smoothstep(130.0, 480.0, camDist);
  const mieGlow = sunBack.pow(6.0).mul(uMieIntensity).mul(farGate);
  const horizonExact = mix(uFogColor, uSkyHorizon, 0.55);
  const mistNear = mix(uFogColor, uMieColor, sunBack.pow(3.4).mul(0.52).mul(farGate).clamp(0.0, 0.78))
    .add(uMieColor.mul(mieGlow.mul(0.36)));
  const mistScatter = mix(mistNear, horizonExact, farHorizonMerge);

  // MeshBasicNodeMaterial: 100% deterministic HDR range, zero stray GGX bloom bombs or HDRI brown bleed!
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.positionNode = displacedPos;
  mat.colorNode = mix(surfaceColor, mistScatter, fogFactor);

  const geometry = buildCorridorOceanGeometry();
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = 'PassageOceanSurface';
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  group.add(mesh);

  const dispose = () => {
    geometry.dispose();
    mat.dispose();
    reflection.reflector.dispose();
  };

  return {
    group,
    mesh,
    reflectionTarget: reflection.target,
    uniforms: {
      time: uTime,
      waveAmp: uWaveAmp,
      deepColor: uDeepColor,
      shallowColor: uShallowColor,
      reflectStrength: uReflectStrength,
      reflectTint: uReflectTint,
      reflectGain: uReflectGain,
      specBoost: uSpecBoost,
      sunDir: uSunDir,
      sunColor: uSunColor,
      fogColor: uFogColor,
      skyHorizon: uSkyHorizon,
      mieColor: uMieColor,
      fogDensity: uFogDensity,
      mieIntensity: uMieIntensity,
      vesselPos: uVesselPos,
      vesselForward: uVesselForward,
    },
    dispose,
  };
}
